/**
 * Windows Print Agent — Durable Disk Queue with Shared Cloud/LAN Deduplication
 * Publisher: Rektrs (Private) Limited
 *
 * Crash-safety guarantees:
 * - Atomic temp-file write + fsync + rename, with the previous snapshot
 *   kept as .bak: a corrupt/missing main file recovers the last
 *   known-good state instead of an empty queue.
 * - Claim/lease/receipt state machine: QUEUED -> SENDING (claim token
 *   + lease) -> ACKED receipt / QUEUED retry / UNKNOWN / FAILED.
 *   Terminal receipts can never flip back to QUEUED; UNKNOWN needs an
 *   explicit operator confirmation to ack.
 * - On restart or lease expiry: SENDING WITH sendIntentAt -> UNKNOWN
 *   (never auto-reprinted); SENDING without intent -> QUEUED.
 * - Deduplication by idempotencyKey, including tombstones left behind
 *   when printed jobs are pruned for retention, ensures a KOT printed
 *   over local Wi-Fi while internet is off will NEVER print a second
 *   time when cloud reconnects.
 * - Printer Fallback outcome is recorded on the job (preferred slot,
 *   actual printed slot/printer + MAC device identity, fallback used,
 *   per-printer attempts). A provably NOT_SENT failure requeues with
 *   backoff up to an attempt cap, then terminally FAILEDs instead of
 *   retrying a poison job forever.
 * - Retention limits (job count, payload size, ACKED/FAILED/tombstone
 *   windows) and disk-full (ENOSPC) return clean errors without
 *   corrupting existing state.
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
  /** MAC-bound device identity that was attempted (BT:<MAC>), when known. */
  deviceKey?: string;
  /** Connection endpoint that was attempted (COM5 / LAN host:port). */
  endpointKey?: string;
  bluetoothAddress?: string;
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
  /**
   * Claim/lease: set when a worker takes the job (markSending). Only
   * the holder of this token may record send intent, the printed
   * receipt or a failure for that attempt, so a stale worker whose
   * lease expired and was reclaimed cannot ack/requeue a job another
   * worker now owns. Cleared when the attempt ends.
   */
  claimToken?: string;
  claimedAt?: string;
  leaseExpiresAt?: string;
  /** Owner-assigned slot the job belongs to (BILL / KOT1 / KOT2). */
  preferredSlot?: string;
  /** Slot/printer that actually printed (differs when fallback was used). */
  printedSlot?: string;
  printedPrinter?: string;
  /** MAC-bound identity of the printer that printed (BT:<MAC>), when known. */
  printedDeviceKey?: string;
  printedBluetoothAddress?: string;
  fallbackUsed?: boolean;
  printAttempts?: PrintAttemptRecord[];
  /** Earliest retry time after a NOT_SENT failure (backoff). */
  nextAttemptAt?: string;
  sendIntentAt?: string;
  /** Printed receipt time: set only by markAcked after a real print. */
  ackedAt?: string;
  syncedToCloud: boolean;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Deduplication tombstone: what remains after a printed job is pruned
 * for retention. Without it, pruning the ACKED record also deletes
 * the only proof the job already printed, and a cloud reclaim after
 * the retention window would print the same bill/KOT a second time.
 */
export interface PrintJobTombstone {
  id: string;
  idempotencyKey: string;
  payloadHash: string;
  state: 'ACKED' | 'FAILED';
  ackedAt?: string;
  printedSlot?: string;
  printedPrinter?: string;
  printedDeviceKey?: string;
  fallbackUsed?: boolean;
  prunedAt: string;
}

interface DiskQueueSnapshot {
  version: 1;
  savedAt: string;
  jobs: LocalDurablePrintJob[];
  tombstones?: PrintJobTombstone[];
}

export interface DurableDiskQueueOptions {
  maxDiskBytes?: number;
  /** NOT_SENT attempts before a job is terminally FAILED (poison job). */
  maxAttempts?: number;
  /** Largest single print payload accepted, decoded bytes. */
  maxPayloadBytes?: number;
  /** Hard cap on retained job records; oldest finished jobs prune first. */
  maxJobs?: number;
  ackedRetentionMs?: number;
  failedRetentionMs?: number;
  tombstoneRetentionMs?: number;
  maxTombstones?: number;
  /** Default claim lease length for markSending. */
  leaseMs?: number;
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

const JOB_STATES: ReadonlySet<string> = new Set(['QUEUED', 'SENDING', 'ACKED', 'FAILED', 'UNKNOWN']);
const DOCUMENT_TYPES: ReadonlySet<string> = new Set(['BILL', 'PRE_BILL', 'Z_REPORT', 'DOCUMENT', 'KOT']);

function isValidJobRecord(job: unknown): job is LocalDurablePrintJob {
  if (!job || typeof job !== 'object') return false;
  const j = job as Record<string, unknown>;
  return typeof j.id === 'string' && j.id.length > 0
    && typeof j.idempotencyKey === 'string' && j.idempotencyKey.length > 0
    && typeof j.payloadBase64 === 'string'
    && typeof j.payloadHash === 'string'
    && JOB_STATES.has(String(j.state));
}

export class DurableDiskQueue {
  private readonly filePath: string;
  private readonly backupPath: string;
  private jobs: LocalDurablePrintJob[] = [];
  private tombstones: PrintJobTombstone[] = [];
  private readonly maxDiskBytes: number;
  private readonly maxAttempts: number;
  private readonly maxPayloadBytes: number;
  private readonly maxJobs: number;
  private readonly ackedRetentionMs: number;
  private readonly failedRetentionMs: number;
  private readonly tombstoneRetentionMs: number;
  private readonly maxTombstones: number;
  private readonly leaseMs: number;
  /** How the queue file was recovered at startup (operator/audit visibility). */
  readonly recovery: { source: 'main' | 'backup' | 'empty' | 'quarantined'; droppedMalformedJobs: number };

  constructor(queueDir: string, options?: DurableDiskQueueOptions) {
    fs.mkdirSync(queueDir, { recursive: true });
    this.filePath = path.join(queueDir, 'print-queue-state.json');
    this.backupPath = `${this.filePath}.bak`;
    this.maxDiskBytes = options?.maxDiskBytes ?? 25 * 1024 * 1024; // 25 MB safety cap
    this.maxAttempts = Math.max(1, options?.maxAttempts ?? 20);
    this.maxPayloadBytes = Math.max(1, options?.maxPayloadBytes ?? 4 * 1024 * 1024);
    this.maxJobs = Math.max(1, options?.maxJobs ?? 2000);
    this.ackedRetentionMs = options?.ackedRetentionMs ?? 7 * 24 * 60 * 60 * 1000;
    this.failedRetentionMs = options?.failedRetentionMs ?? 30 * 24 * 60 * 60 * 1000;
    this.tombstoneRetentionMs = options?.tombstoneRetentionMs ?? 30 * 24 * 60 * 60 * 1000;
    this.maxTombstones = Math.max(0, options?.maxTombstones ?? 5000);
    this.leaseMs = Math.max(1000, options?.leaseMs ?? 120_000);
    this.recovery = this.loadAndRecover();
  }

  private readSnapshot(file: string): DiskQueueSnapshot | null {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as DiskQueueSnapshot;
      if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.jobs)) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  private loadAndRecover(): DurableDiskQueue['recovery'] {
    let parsed = fs.existsSync(this.filePath) ? this.readSnapshot(this.filePath) : null;
    let source: DurableDiskQueue['recovery']['source'] = parsed ? 'main' : 'empty';
    if (!parsed && fs.existsSync(this.backupPath)) {
      // Main file missing/corrupt (power cut between the backup
      // rotation and the rename, disk error): the previous snapshot
      // is one persist behind, which is always the safe direction —
      // a job whose ACKED persist was lost comes back SENDING with
      // send intent and recovers as UNKNOWN, never as a reprint.
      parsed = this.readSnapshot(this.backupPath);
      if (parsed) source = 'backup';
    }
    if (!parsed) {
      if (fs.existsSync(this.filePath)) {
        // Corrupt queue file must not take the whole agent down:
        // quarantine it for operator recovery and start empty. Edge
        // Hub SQLite still holds its orders/KOT jobs and
        // reconcilePrintJobs re-mirrors queued ones; cloud jobs are
        // reclaimed after lease expiry (deduplication by key).
        try { fs.renameSync(this.filePath, `${this.filePath}.corrupt-${Date.now()}`); } catch { /* ignore */ }
        source = 'quarantined';
      }
      this.jobs = [];
      this.tombstones = [];
      return { source, droppedMalformedJobs: 0 };
    }
    if (source === 'backup' && fs.existsSync(this.filePath)) {
      try { fs.renameSync(this.filePath, `${this.filePath}.corrupt-${Date.now()}`); } catch { /* ignore */ }
    }
    const nowIso = new Date().toISOString();
    let mutated = source === 'backup';
    let droppedMalformedJobs = 0;
    this.jobs = [];
    for (const raw of parsed.jobs) {
      if (!isValidJobRecord(raw)) {
        // A malformed record can never print safely; dropping it (and
        // counting it for the operator) beats wedging the queue on a
        // record every drain trips over.
        droppedMalformedJobs += 1;
        mutated = true;
        continue;
      }
      const job = raw;
      if (job.state === 'SENDING') {
        // The previous process is gone, so its claim is dead whatever
        // the lease says.
        mutated = true;
        if (job.sendIntentAt) {
          // Physical write may have completed before crash — NEVER auto-reprint
          this.jobs.push({
            ...job,
            state: 'UNKNOWN',
            claimToken: undefined, claimedAt: undefined, leaseExpiresAt: undefined,
            lastError: 'Agent restarted after send intent; operator must verify physical paper output.',
            updatedAt: nowIso,
          });
        } else {
          this.jobs.push({
            ...job,
            state: 'QUEUED',
            claimToken: undefined, claimedAt: undefined, leaseExpiresAt: undefined,
            updatedAt: nowIso,
          });
        }
      } else {
        this.jobs.push(job);
      }
    }
    this.tombstones = (Array.isArray(parsed.tombstones) ? parsed.tombstones : [])
      .filter((t) => t && typeof t.idempotencyKey === 'string' && typeof t.payloadHash === 'string');
    if (mutated) {
      try { this.persist(); } catch { /* recovered state still usable in memory */ }
    }
    return { source, droppedMalformedJobs };
  }

  private persist(): void {
    const snapshot: DiskQueueSnapshot = {
      version: 1,
      savedAt: new Date().toISOString(),
      jobs: this.jobs,
      tombstones: this.tombstones,
    };
    const serialized = JSON.stringify(snapshot, null, 2);
    if (Buffer.byteLength(serialized, 'utf8') > this.maxDiskBytes) {
      const err = new Error('Print queue storage limit reached (ENOSPC simulated/guarded).') as NodeJS.ErrnoException;
      err.code = 'ENOSPC';
      throw err;
    }
    const tmpPath = `${this.filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    try {
      // fsync before rename: rename alone does not survive a power cut
      // (the renamed file can come back zero-length on Windows/NTFS).
      const fd = fs.openSync(tmpPath, 'w', 0o600);
      try { fs.writeSync(fd, serialized, null, 'utf8'); fs.fsyncSync(fd); }
      finally { fs.closeSync(fd); }
      // Rotate the previous snapshot to .bak before installing the new
      // one, so a crash/corruption of the main file recovers the last
      // known-good state instead of an empty queue (which would lose
      // deduplication and could reprint). A crash between the two
      // renames leaves main absent + .bak present; load handles that.
      if (fs.existsSync(this.filePath)) fs.renameSync(this.filePath, this.backupPath);
      fs.renameSync(tmpPath, this.filePath);
      // Best-effort directory fsync so the rename itself is durable;
      // Windows does not support it the same way, hence the catch.
      try {
        const dirFd = fs.openSync(path.dirname(this.filePath), 'r');
        try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
      } catch { /* ignore */ }
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup failure
      }
      throw err;
    }
  }

  /**
   * Retention: synced ACKED jobs prune after the ACKED retention
   * window (default 7 days) and FAILED jobs after theirs (default
   * 30 days); each leaves a deduplication tombstone (default 30
   * days, capped) so pruning never re-opens the duplicate-print
   * window. Without retention the queue file only grows, hits the
   * size cap, and EVERY new print job then fails DISK_FULL forever.
   * QUEUED/SENDING/UNKNOWN and unsynced ACKED jobs are never pruned
   * (UNKNOWN needs operator verification of the paper; unsynced
   * jobs must sync first).
   */
  private addTombstone(job: LocalDurablePrintJob): void {
    if (job.state !== 'ACKED' && job.state !== 'FAILED') return;
    this.tombstones = this.tombstones.filter((t) => t.idempotencyKey !== job.idempotencyKey);
    this.tombstones.push({
      id: job.id,
      idempotencyKey: job.idempotencyKey,
      payloadHash: job.payloadHash,
      state: job.state,
      ackedAt: job.ackedAt,
      printedSlot: job.printedSlot,
      printedPrinter: job.printedPrinter,
      printedDeviceKey: job.printedDeviceKey,
      fallbackUsed: job.fallbackUsed,
      prunedAt: new Date().toISOString(),
    });
    if (this.tombstones.length > this.maxTombstones) {
      this.tombstones.splice(0, this.tombstones.length - this.maxTombstones);
    }
  }

  pruneAcked(nowMs = Date.now()): number {
    const ackedCutoff = nowMs - this.ackedRetentionMs;
    const failedCutoff = nowMs - this.failedRetentionMs;
    const before = this.jobs.length;
    const kept: LocalDurablePrintJob[] = [];
    for (const j of this.jobs) {
      const prunable =
        (j.state === 'ACKED' && j.syncedToCloud &&
          Date.parse(j.ackedAt || j.updatedAt || '') < ackedCutoff) ||
        (j.state === 'FAILED' &&
          Date.parse(j.updatedAt || j.createdAt || '') < failedCutoff);
      if (prunable) this.addTombstone(j);
      else kept.push(j);
    }
    this.jobs = kept;
    // Tombstones themselves expire; after that window a re-offered job
    // is treated as new (documented retention limit, not silent loss
    // inside the window).
    const tombCutoff = nowMs - this.tombstoneRetentionMs;
    const tombBefore = this.tombstones.length;
    this.tombstones = this.tombstones.filter(
      (t) => !(Date.parse(t.prunedAt || '') < tombCutoff),
    );
    if (this.jobs.length !== before || this.tombstones.length !== tombBefore) this.persist();
    return before - this.jobs.length;
  }

  listTombstones(): PrintJobTombstone[] {
    return [...this.tombstones];
  }

  /** Mutation + persist as one step: disk failure rolls memory back too,
   *  so in-memory state never diverges from what a restart would see
   *  (a job stuck SENDING only in memory would never drain again). */
  private transact<T>(fn: () => T): T {
    const snapshot = JSON.stringify({ jobs: this.jobs, tombstones: this.tombstones });
    try {
      const out = fn();
      this.persist();
      return out;
    } catch (err) {
      const restored = JSON.parse(snapshot) as {
        jobs: LocalDurablePrintJob[]; tombstones: PrintJobTombstone[];
      };
      this.jobs = restored.jobs;
      this.tombstones = restored.tombstones;
      throw err;
    }
  }

  /** A caller presenting a claim token must hold the current claim. */
  private claimOk(job: LocalDurablePrintJob, claimToken?: string): boolean {
    return claimToken === undefined || (!!job.claimToken && job.claimToken === claimToken);
  }

  private clearClaim(job: LocalDurablePrintJob): void {
    job.claimToken = undefined;
    job.claimedAt = undefined;
    job.leaseExpiresAt = undefined;
  }

  /**
   * Reclaim jobs whose worker lease expired without a receipt:
   * SENDING with send intent may have printed -> UNKNOWN (never
   * auto-reprinted); SENDING without intent provably sent nothing
   * -> QUEUED for a fresh claim. Returns how many were recovered.
   */
  recoverExpiredLeases(nowMs = Date.now()): number {
    const expired = this.jobs.filter(
      (j) => j.state === 'SENDING' && j.leaseExpiresAt
        && Date.parse(j.leaseExpiresAt) <= nowMs,
    );
    if (expired.length === 0) return 0;
    const nowIso = new Date(nowMs).toISOString();
    this.transact(() => {
      for (const job of expired) {
        this.clearClaim(job);
        if (job.sendIntentAt) {
          job.state = 'UNKNOWN';
          job.lastError = 'Print lease expired after send intent; operator must verify physical paper output.';
          job.nextAttemptAt = undefined;
        } else {
          job.state = 'QUEUED';
          job.nextAttemptAt = undefined;
        }
        job.updatedAt = nowIso;
      }
    });
    return expired.length;
  }

  /** Cloud claim found a job we already hold (printed offline over LAN):
   *  attach the cloud ids so the eventual ack/fail reaches the cloud. */
  attachCloudJob(jobId: string, cloudJobId: string, cloudLeaseToken: string): void {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job || (job.cloudJobId === cloudJobId && job.cloudLeaseToken === cloudLeaseToken)) return;
    this.transact(() => { job.cloudJobId = cloudJobId; job.cloudLeaseToken = cloudLeaseToken; });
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
    // Endpoint/input validation: a malformed job must be refused at
    // intake, not discovered as a poison job that fails every drain.
    if (!input || typeof input !== 'object'
      || !DOCUMENT_TYPES.has(input.documentType)
      || (input.origin !== 'CLOUD' && input.origin !== 'LOCAL_LAN')
      || !String(input.sourceId || '').trim()) {
      return { ok: false, error: 'INVALID_JOB', message: 'Print job is missing its document type, origin or source.' };
    }
    if (typeof input.payloadBase64 !== 'string'
      || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.payloadBase64.replace(/\s/g, ''))) {
      return { ok: false, error: 'INVALID_PAYLOAD', message: 'Print payload is not valid base64.' };
    }
    const payload = Buffer.from(input.payloadBase64, 'base64');
    if (payload.length === 0) {
      return { ok: false, error: 'INVALID_PAYLOAD', message: 'Print payload is empty; nothing to print.' };
    }
    if (payload.length > this.maxPayloadBytes) {
      return { ok: false, error: 'PAYLOAD_TOO_LARGE', message: `Print payload is ${payload.length} bytes; the limit is ${this.maxPayloadBytes}.` };
    }
    const payloadHash = sha256Hex(payload);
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
      // Same key, different bytes = caller bug or tampering; silently
      // printing the old payload (or claiming deduplication) hides it.
      if (existing.payloadHash !== payloadHash) {
        return { ok: false, error: 'IDEMPOTENCY_PAYLOAD_MISMATCH', message: 'A job with this idempotency key but different payload already exists; refusing to guess which one to print.' };
      }
      if (input.cloudJobId && input.cloudLeaseToken) {
        try { this.attachCloudJob(existing.id, input.cloudJobId, input.cloudLeaseToken); } catch { /* deduplication still valid */ }
      }
      return { ok: true, job: existing, deduplicated: true };
    }
    // Printed-and-pruned: the tombstone still proves this exact job
    // already printed, so a late cloud reclaim deduplicates instead
    // of printing a second copy. A FAILED tombstone does not block a
    // fresh attempt (nothing ever printed).
    const tombstone = this.tombstones.find(
      (t) => t.idempotencyKey === idempotencyKey && t.state === 'ACKED',
    );
    if (tombstone) {
      if (tombstone.payloadHash !== payloadHash) {
        return { ok: false, error: 'IDEMPOTENCY_PAYLOAD_MISMATCH', message: 'A printed job with this idempotency key but different payload already exists; refusing to guess which one to print.' };
      }
      const receipt: LocalDurablePrintJob = {
        id: tombstone.id,
        tenantId: input.tenantId, branchId: input.branchId, origin: input.origin,
        documentType: input.documentType, sourceId: input.sourceId,
        sourceRevision: input.sourceRevision ?? 1,
        kitchenId: input.kitchenId, kitchenName: input.kitchenName,
        idempotencyKey, payloadHash, payloadBase64: input.payloadBase64,
        copyNumber: input.copyNumber ?? 1, state: 'ACKED', attempts: 1,
        printedSlot: tombstone.printedSlot, printedPrinter: tombstone.printedPrinter,
        printedDeviceKey: tombstone.printedDeviceKey, fallbackUsed: tombstone.fallbackUsed,
        ackedAt: tombstone.ackedAt, syncedToCloud: true,
        createdAt: tombstone.ackedAt || tombstone.prunedAt,
        updatedAt: tombstone.prunedAt,
      };
      return { ok: true, job: receipt, deduplicated: true };
    }
    try { this.pruneAcked(); } catch { /* pruning must not block intake */ }
    if (this.jobs.length >= this.maxJobs) {
      // Retention bound: make room from finished history first; if
      // the queue is full of live/UNKNOWN work, refuse intake loudly
      // instead of growing without limit.
      const droppable = this.jobs
        .filter((j) => (j.state === 'ACKED' && j.syncedToCloud) || j.state === 'FAILED')
        .sort((a, b) => String(a.ackedAt || a.createdAt).localeCompare(String(b.ackedAt || b.createdAt)));
      for (const old of droppable) {
        if (this.jobs.length < this.maxJobs) break;
        this.addTombstone(old);
        this.jobs = this.jobs.filter((j) => j.id !== old.id);
      }
      if (this.jobs.length >= this.maxJobs) {
        return { ok: false, error: 'QUEUE_FULL', message: `Print queue already holds ${this.jobs.length} jobs; resolve waiting/unknown jobs before adding more.` };
      }
    }

    const nowIso = new Date().toISOString();
    const job: LocalDurablePrintJob = {
      id: `lj-${crypto.randomUUID()}`,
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
      payloadHash,
      payloadBase64: input.payloadBase64,
      copyNumber: input.copyNumber ?? 1,
      state: 'QUEUED',
      attempts: 0,
      syncedToCloud: input.origin === 'CLOUD',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const snapshotJobs = this.jobs;
    const snapshotTombstones = this.tombstones;
    this.jobs = [...this.jobs, job];
    try {
      this.persist();
    } catch (firstErr) {
      // Cap reached with old ACKED history: drop oldest synced ACKED
      // jobs (leaving tombstones) and retry before declaring DISK_FULL.
      const droppable = this.jobs
        .filter((j) => j.state === 'ACKED' && j.syncedToCloud && j.id !== job.id)
        .sort((a, b) => String(a.ackedAt || a.createdAt).localeCompare(String(b.ackedAt || b.createdAt)));
      let recovered = false;
      for (const old of droppable) {
        this.addTombstone(old);
        this.jobs = this.jobs.filter((j) => j.id !== old.id);
        try { this.persist(); recovered = true; break; } catch { /* keep dropping */ }
      }
      if (recovered) return { ok: true, job, deduplicated: false };
      // Roll memory back to exactly what disk still holds.
      this.jobs = snapshotJobs;
      this.tombstones = snapshotTombstones;
      const code = (firstErr as NodeJS.ErrnoException)?.code || 'DISK_WRITE_FAILED';
      return {
        ok: false,
        error: code === 'ENOSPC' ? 'DISK_FULL' : 'DISK_WRITE_FAILED',
        message: (firstErr as Error)?.message || 'Failed to persist print job to disk.',
      };
    }

    return { ok: true, job, deduplicated: false };
  }

  listJobs(): LocalDurablePrintJob[] {
    return [...this.jobs];
  }

  getQueuedJobs(): LocalDurablePrintJob[] {
    // A worker that died mid-attempt must not wedge its job in
    // SENDING until the next agent restart.
    try { this.recoverExpiredLeases(); } catch { /* drain still proceeds */ }
    const now = Date.now();
    return this.jobs.filter(
      (j) => j.state === 'QUEUED' && (!j.nextAttemptAt || !(Date.parse(j.nextAttemptAt) > now))
    );
  }

  getUnsyncedLocalAckedJobs(): LocalDurablePrintJob[] {
    return this.jobs.filter((j) => j.origin === 'LOCAL_LAN' && j.state === 'ACKED' && !j.syncedToCloud);
  }

  /**
   * Claim a QUEUED job for one print attempt. The returned job
   * carries the claim token + lease expiry; a second claim while the
   * job is SENDING (or still in retry backoff) returns null, so two
   * drains can never print the same job at the same time.
   */
  markSending(
    jobId: string,
    options?: { leaseMs?: number; force?: boolean },
  ): LocalDurablePrintJob | null {
    try { this.recoverExpiredLeases(); } catch { /* claim check below still applies */ }
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job || job.state !== 'QUEUED') return null;
    if (!options?.force && job.nextAttemptAt && Date.parse(job.nextAttemptAt) > Date.now()) {
      return null;
    }
    return this.transact(() => {
      const now = Date.now();
      job.state = 'SENDING';
      job.attempts += 1;
      job.claimToken = crypto.randomUUID();
      job.claimedAt = new Date(now).toISOString();
      job.leaseExpiresAt = new Date(now + Math.max(1000, options?.leaseMs ?? this.leaseMs)).toISOString();
      job.updatedAt = job.claimedAt;
      return job;
    });
  }

  markSendIntent(jobId: string, claimToken?: string): LocalDurablePrintJob | null {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job || job.state !== 'SENDING' || !this.claimOk(job, claimToken)) return null;
    return this.transact(() => {
      job.sendIntentAt = new Date().toISOString();
      job.updatedAt = job.sendIntentAt;
      return job;
    });
  }

  /**
   * Record the printed receipt. Only a claimed SENDING job can be
   * acked (ACKED is idempotent-terminal); an UNKNOWN job can be
   * acked only when the operator explicitly confirms the paper
   * printed. QUEUED/FAILED jobs can never jump straight to ACKED,
   * which would fabricate a receipt for a job that never printed.
   */
  markAcked(
    jobId: string,
    outcome?: {
      preferredSlot?: string;
      printedSlot?: string;
      printedPrinter?: string;
      printedDeviceKey?: string;
      printedBluetoothAddress?: string;
      fallbackUsed?: boolean;
      printAttempts?: PrintAttemptRecord[];
      claimToken?: string;
      operatorConfirmed?: boolean;
    }
  ): LocalDurablePrintJob | null {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job) return null;
    if (job.state === 'ACKED') return job;
    if (job.state === 'UNKNOWN') {
      if (!outcome?.operatorConfirmed) return null;
    } else if (job.state !== 'SENDING' || !this.claimOk(job, outcome?.claimToken)) {
      return null;
    }
    return this.transact(() => {
      job.state = 'ACKED';
      job.ackedAt = new Date().toISOString();
      job.updatedAt = job.ackedAt;
      if (outcome) {
        job.preferredSlot = outcome.preferredSlot;
        job.printedSlot = outcome.printedSlot;
        job.printedPrinter = outcome.printedPrinter;
        job.printedDeviceKey = outcome.printedDeviceKey;
        job.printedBluetoothAddress = outcome.printedBluetoothAddress;
        job.fallbackUsed = outcome.fallbackUsed === true;
        job.printAttempts = outcome.printAttempts;
      }
      job.nextAttemptAt = undefined;
      job.lastError = undefined;
      this.clearClaim(job);
      return job;
    });
  }

  /**
   * Records a failed print attempt. Only the claimed SENDING job can
   * fail: an ACKED receipt can never be flipped back to QUEUED (that
   * would reprint a printed job) and an UNKNOWN job can never be
   * requeued by a late NOT_SENT report.
   * - outcome NOT_SENT (provably nothing printed): job returns to
   *   QUEUED with growing backoff and send intent cleared — until
   *   the attempt cap, where it becomes terminally FAILED instead of
   *   retrying a poison job forever.
   * - outcome UNKNOWN (possibly partial print): job stays UNKNOWN
   *   and is never auto-reprinted; operator verifies the paper.
   * Without an explicit outcome the previous behaviour is kept
   * (send intent recorded -> UNKNOWN, otherwise NOT_SENT).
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
      claimToken?: string;
    }
  ): LocalDurablePrintJob | null {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job || job.state !== 'SENDING' || !this.claimOk(job, outcome?.claimToken)) return null;
    return this.transact(() => {
      job.lastError = errorMessage;
      if (outcome?.preferredSlot) job.preferredSlot = outcome.preferredSlot;
      if (outcome?.printAttempts) job.printAttempts = outcome.printAttempts;
      if (outcome?.fallbackUsed !== undefined) job.fallbackUsed = outcome.fallbackUsed;
      const result = outcome?.outcome ?? (job.sendIntentAt ? 'UNKNOWN' : 'NOT_SENT');
      this.clearClaim(job);
      if (result === 'NOT_SENT' && job.attempts >= this.maxAttempts) {
        // Poison job: a printer claimed connected but provably
        // received nothing on every attempt. Terminal FAILED keeps
        // it visible for the operator instead of retrying forever
        // and head-of-line blocking its lane every backoff cycle.
        job.state = 'FAILED';
        job.sendIntentAt = undefined;
        job.nextAttemptAt = undefined;
        job.lastError = `MAX_ATTEMPTS (${this.maxAttempts}): ${errorMessage}`;
      } else if (result === 'NOT_SENT') {
        job.state = 'QUEUED';
        job.sendIntentAt = undefined;
        // Growing backoff (5s,10s,20s... cap 60s): a
        // connected-but-failing printer (COM busy, paper jam) must
        // not be retried every 5 s indefinitely.
        const backoffMs = outcome?.retryBackoffMs ??
          Math.min(60_000, 5_000 * 2 ** Math.max(0, Math.min(job.attempts - 1, 4)));
        job.nextAttemptAt = new Date(Date.now() + backoffMs).toISOString();
      } else {
        job.state = 'UNKNOWN';
        job.nextAttemptAt = undefined;
      }
      job.updatedAt = new Date().toISOString();
      return job;
    });
  }

  markSyncedToCloud(jobId: string): void {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job || job.syncedToCloud) return;
    this.transact(() => {
      job.syncedToCloud = true;
      job.updatedAt = new Date().toISOString();
    });
  }
}
