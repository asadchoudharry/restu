/**
 * Windows Print Agent — Durable Disk Queue with Shared Cloud/LAN Deduplication
 * Publisher: Rektrs (Private) Limited
 *
 * Crash-safety guarantees:
 * - Atomic temp-file write + rename prevents partial JSON corruption.
 * - On restart:
 *   - Any job stuck in SENDING WITH sendIntentAt -> UNKNOWN (never auto-reprinted).
 *   - Any job stuck in CLAIMED/SENDING WITHOUT sendIntentAt -> QUEUED (safe retry).
 * - Deduplication index by idempotencyKey ensures a KOT printed over local Wi-Fi
 *   while internet is off will NEVER print a second time when cloud reconnects.
 * - Printer Fallback outcome is recorded on the job (preferred slot, actual
 *   printed slot/printer, fallback used, per-printer attempts). A provably
 *   NOT_SENT failure requeues with backoff; a possibly-partial UNKNOWN
 *   outcome never auto-reprints on any printer.
 * - Disk-full (ENOSPC) returns clean error without corrupting existing state.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentDocumentType } from './routing-policy.js';

export type LocalJobState = 'QUEUED' | 'SENDING' | 'ACKED' | 'FAILED' | 'UNKNOWN';
export type LocalJobOrigin = 'CLOUD' | 'LOCAL_LAN';

export interface PrintAttemptRecord {
  slot: string;
  printerLabel: string;
  isFallback: boolean;
  outcome: 'PRINTED' | 'NOT_SENT' | 'UNKNOWN';
  error?: string;
  at: string;
}

export interface LocalDurablePrintJob {
  id: string;
  cloudJobId?: string;
  cloudLeaseToken?: string;
  tenantId: string;
  branchId: string;
  origin: LocalJobOrigin;
  documentType: AgentDocumentType;
  sourceId: string;
  sourceRevision: number;
  kitchenId?: string;
  kitchenName?: string;
  idempotencyKey: string;
  payloadHash: string;
  payloadBase64: string;
  copyNumber: number;
  state: LocalJobState;
  attempts: number;
  /** Owner-assigned slot the job belongs to (BILL / KOT1 / KOT2). */
  preferredSlot?: string;
  /** Slot/printer that actually printed (differs when fallback was used). */
  printedSlot?: string;
  printedPrinter?: string;
  fallbackUsed?: boolean;
  printAttempts?: PrintAttemptRecord[];
  /** Earliest retry time after a NOT_SENT failure (backoff). */
  nextAttemptAt?: string;
  sendIntentAt?: string;
  ackedAt?: string;
  syncedToCloud: boolean;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

interface DiskQueueSnapshot {
  version: 1;
  savedAt: string;
  jobs: LocalDurablePrintJob[];
}

export function computeIdempotencyKey(params: {
  tenantId: string;
  branchId: string;
  documentType: AgentDocumentType;
  sourceId: string;
  sourceRevision?: number;
  kitchenId?: string;
  copyNumber?: number;
}): string {
  return [
    params.tenantId,
    params.branchId,
    params.documentType,
    params.sourceId,
    String(params.sourceRevision ?? 1),
    params.kitchenId || 'default',
    String(params.copyNumber ?? 1),
  ].join(':');
}

export function sha256Hex(data: string | Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export class DurableDiskQueue {
  private readonly filePath: string;
  private jobs: LocalDurablePrintJob[] = [];
  private readonly maxDiskBytes: number;

  constructor(queueDir: string, options?: { maxDiskBytes?: number }) {
    fs.mkdirSync(queueDir, { recursive: true });
    this.filePath = path.join(queueDir, 'print-queue-state.json');
    this.maxDiskBytes = options?.maxDiskBytes ?? 25 * 1024 * 1024; // 25 MB safety cap
    this.loadAndRecover();
  }

  private loadAndRecover(): void {
    if (!fs.existsSync(this.filePath)) {
      this.jobs = [];
      return;
    }
    const raw = fs.readFileSync(this.filePath, 'utf8');
    const parsed = JSON.parse(raw) as DiskQueueSnapshot;
    const nowIso = new Date().toISOString();
    let mutated = false;
    this.jobs = (Array.isArray(parsed.jobs) ? parsed.jobs : []).map((job) => {
      if (job.state === 'SENDING') {
        mutated = true;
        if (job.sendIntentAt) {
          // Physical write may have completed before crash — NEVER auto-reprint
          return {
            ...job,
            state: 'UNKNOWN' as LocalJobState,
            lastError: 'Agent restarted after send intent; operator must verify physical paper output.',
            updatedAt: nowIso,
          };
        }
        return {
          ...job,
          state: 'QUEUED' as LocalJobState,
          updatedAt: nowIso,
        };
      }
      return job;
    });
    if (mutated) this.persist();
  }

  private persist(): void {
    const snapshot: DiskQueueSnapshot = {
      version: 1,
      savedAt: new Date().toISOString(),
      jobs: this.jobs,
    };
    const serialized = JSON.stringify(snapshot, null, 2);
    if (Buffer.byteLength(serialized, 'utf8') > this.maxDiskBytes) {
      const err = new Error('Print queue storage limit reached (ENOSPC simulated/guarded).') as NodeJS.ErrnoException;
      err.code = 'ENOSPC';
      throw err;
    }
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, this.filePath);
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup failure
      }
      throw err;
    }
  }

  enqueue(input: {
    cloudJobId?: string;
    cloudLeaseToken?: string;
    tenantId: string;
    branchId: string;
    origin: LocalJobOrigin;
    documentType: AgentDocumentType;
    sourceId: string;
    sourceRevision?: number;
    kitchenId?: string;
    kitchenName?: string;
    idempotencyKey?: string;
    payloadBase64: string;
    copyNumber?: number;
  }): { ok: true; job: LocalDurablePrintJob; deduplicated: boolean } | { ok: false; error: string; message: string } {
    const idempotencyKey =
      input.idempotencyKey ||
      computeIdempotencyKey({
        tenantId: input.tenantId,
        branchId: input.branchId,
        documentType: input.documentType,
        sourceId: input.sourceId,
        sourceRevision: input.sourceRevision,
        kitchenId: input.kitchenId,
        copyNumber: input.copyNumber,
      });

    const existing = this.jobs.find((j) => j.idempotencyKey === idempotencyKey);
    if (existing) {
      return { ok: true, job: existing, deduplicated: true };
    }

    const nowIso = new Date().toISOString();
    const job: LocalDurablePrintJob = {
      id: `lj-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      cloudJobId: input.cloudJobId,
      cloudLeaseToken: input.cloudLeaseToken,
      tenantId: input.tenantId,
      branchId: input.branchId,
      origin: input.origin,
      documentType: input.documentType,
      sourceId: input.sourceId,
      sourceRevision: input.sourceRevision ?? 1,
      kitchenId: input.kitchenId,
      kitchenName: input.kitchenName,
      idempotencyKey,
      payloadHash: sha256Hex(Buffer.from(input.payloadBase64, 'base64')),
      payloadBase64: input.payloadBase64,
      copyNumber: input.copyNumber ?? 1,
      state: 'QUEUED',
      attempts: 0,
      syncedToCloud: input.origin === 'CLOUD',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const previousLength = this.jobs.length;
    this.jobs.push(job);
    try {
      this.persist();
    } catch (err) {
      // Roll back in-memory push if disk write fails (e.g. ENOSPC)
      this.jobs.length = previousLength;
      const code = (err as NodeJS.ErrnoException)?.code || 'DISK_WRITE_FAILED';
      return {
        ok: false,
        error: code === 'ENOSPC' ? 'DISK_FULL' : 'DISK_WRITE_FAILED',
        message: (err as Error)?.message || 'Failed to persist print job to disk.',
      };
    }

    return { ok: true, job, deduplicated: false };
  }

  listJobs(): LocalDurablePrintJob[] {
    return [...this.jobs];
  }

  getQueuedJobs(): LocalDurablePrintJob[] {
    const now = Date.now();
    return this.jobs.filter(
      (j) => j.state === 'QUEUED' && (!j.nextAttemptAt || Date.parse(j.nextAttemptAt) <= now)
    );
  }

  getUnsyncedLocalAckedJobs(): LocalDurablePrintJob[] {
    return this.jobs.filter((j) => j.origin === 'LOCAL_LAN' && j.state === 'ACKED' && !j.syncedToCloud);
  }

  markSending(jobId: string): LocalDurablePrintJob | null {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job || job.state !== 'QUEUED') return null;
    job.state = 'SENDING';
    job.attempts += 1;
    job.updatedAt = new Date().toISOString();
    this.persist();
    return job;
  }

  markSendIntent(jobId: string): LocalDurablePrintJob | null {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job || job.state !== 'SENDING') return null;
    job.sendIntentAt = new Date().toISOString();
    job.updatedAt = job.sendIntentAt;
    this.persist();
    return job;
  }

  markAcked(
    jobId: string,
    outcome?: {
      preferredSlot?: string;
      printedSlot?: string;
      printedPrinter?: string;
      fallbackUsed?: boolean;
      printAttempts?: PrintAttemptRecord[];
    }
  ): LocalDurablePrintJob | null {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job) return null;
    job.state = 'ACKED';
    job.ackedAt = new Date().toISOString();
    job.updatedAt = job.ackedAt;
    if (outcome) {
      job.preferredSlot = outcome.preferredSlot;
      job.printedSlot = outcome.printedSlot;
      job.printedPrinter = outcome.printedPrinter;
      job.fallbackUsed = outcome.fallbackUsed === true;
      job.printAttempts = outcome.printAttempts;
    }
    job.nextAttemptAt = undefined;
    job.lastError = undefined;
    this.persist();
    return job;
  }

  /**
   * Records a failed print attempt.
   * - outcome NOT_SENT (provably nothing printed): job returns to QUEUED
   *   with a short backoff and send intent cleared, so a restart or the
   *   next drain may safely retry (owner slot first, fallback if ON).
   * - outcome UNKNOWN (possibly partial print): job stays UNKNOWN and is
   *   never auto-reprinted on any printer; operator verifies the paper.
   * Without an explicit outcome the previous behaviour is kept
   * (send intent recorded -> UNKNOWN, otherwise QUEUED).
   */
  markFailedOrUnknown(
    jobId: string,
    errorMessage: string,
    outcome?: {
      outcome?: 'NOT_SENT' | 'UNKNOWN';
      preferredSlot?: string;
      fallbackUsed?: boolean;
      printAttempts?: PrintAttemptRecord[];
      retryBackoffMs?: number;
    }
  ): LocalDurablePrintJob | null {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job) return null;
    job.lastError = errorMessage;
    if (outcome?.preferredSlot) job.preferredSlot = outcome.preferredSlot;
    if (outcome?.printAttempts) job.printAttempts = outcome.printAttempts;
    if (outcome?.fallbackUsed !== undefined) job.fallbackUsed = outcome.fallbackUsed;
    const result = outcome?.outcome ?? (job.sendIntentAt ? 'UNKNOWN' : 'NOT_SENT');
    if (result === 'NOT_SENT') {
      job.state = 'QUEUED';
      job.sendIntentAt = undefined;
      const backoffMs = outcome?.retryBackoffMs ?? 5_000;
      job.nextAttemptAt = new Date(Date.now() + backoffMs).toISOString();
    } else {
      job.state = 'UNKNOWN';
      job.nextAttemptAt = undefined;
    }
    job.updatedAt = new Date().toISOString();
    this.persist();
    return job;
  }

  markSyncedToCloud(jobId: string): void {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job) return;
    job.syncedToCloud = true;
    job.updatedAt = new Date().toISOString();
    this.persist();
  }
}
