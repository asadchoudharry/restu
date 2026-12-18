/**
 * Windows Print Agent — Outbound Cloud Poller, Heartbeat Mirror & Queue Drainer
 * Publisher: Rektrs (Private) Limited
 *
 * Outbound HTTPS ONLY (never requires inbound router port-forwarding):
 * - Mirrors live Bluetooth and USB/COM connection state to the web app via /api/v1/agents/heartbeat;
 *   heartbeat response se printer fallback owner setting bhi sync hoti hai.
 * - Claims pending cloud jobs via /api/v1/agents/jobs/claim only for connected printers.
 * - Drains durable disk queue (both CLOUD and LOCAL_LAN jobs) without burning attempts while a printer is offline.
 * - Syncs offline LOCAL_LAN printed KOTs via /api/v1/agents/jobs/sync-local upon internet reconnect
 *   so cloud dedupe guarantees a KOT never prints twice.
 */

import { DurableDiskQueue } from './disk-queue.js';
import type { AgentDocumentType } from './routing-policy.js';
import { PrinterTransportManager } from './transports.js';

export interface CloudPollerConfig {
  cloudBaseUrl: string;
  tenantId: string;
  branchId: string;
  stationId: string;
  agentToken: string;
  agentVersion: string;
  lanEndpointUrl?: string;
  fetchImpl?: typeof fetch;
}

export class CloudRelayAndQueueWorker {
  private readonly config: CloudPollerConfig;
  private readonly queue: DurableDiskQueue;
  private readonly transports: PrinterTransportManager;
  private readonly fetchFn: typeof fetch;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private draining = false;

  constructor(config: CloudPollerConfig, queue: DurableDiskQueue, transports: PrinterTransportManager) {
    this.config = config;
    this.queue = queue;
    this.transports = transports;
    this.fetchFn = config.fetchImpl ?? globalThis.fetch;
  }

  private headers(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${this.config.agentToken}`,
      'x-rektrs-tenant': this.config.tenantId,
    };
  }

  /**
   * Sends current Bluetooth (JP80M_A6CF) and USB/COM connection status to cloud
   * so connecting a printer in the Windows Agent immediately shows "Connected" in the web app.
   */
  async sendHeartbeat(): Promise<{ ok: boolean; error?: string }> {
    try {
      const devices = this.transports.getStatuses().map((s) => ({
        stableHardwareId: s.stableHardwareId,
        displayName: s.displayName,
        transport: s.transport,
        purpose: s.purpose,
        bluetoothName: s.bluetoothName,
        bluetoothAddress: s.bluetoothAddress,
        comPort: s.comPort,
        connected: s.connected,
        disconnectReason: s.disconnectReason || undefined,
      }));

      const res = await this.fetchFn(`${this.config.cloudBaseUrl}/api/v1/agents/heartbeat`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({
          lanEndpointUrl: this.config.lanEndpointUrl,
          agentVersion: this.config.agentVersion,
          devices,
        }),
      });
      if (!res.ok) return { ok: false, error: `HTTP_${res.status}` };
      const data = (await res.json().catch(() => null)) as {
        routingPolicy?: { printerFallbackEnabled?: boolean };
      } | null;
      if (typeof data?.routingPolicy?.printerFallbackEnabled === 'boolean') {
        this.transports.setPrinterFallbackEnabled(data.routingPolicy.printerFallbackEnabled);
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error)?.message || 'CLOUD_UNREACHABLE' };
    }
  }

  /**
   * Syncs locally printed offline LAN KOTs back to cloud so cloud marks them ACKED
   * with the same idempotencyKey and never prints them a second time.
   */
  async syncOfflineLocalCompletions(): Promise<{ synced: number }> {
    const unsynced = this.queue.getUnsyncedLocalAckedJobs();
    if (unsynced.length === 0) return { synced: 0 };

    try {
      const res = await this.fetchFn(`${this.config.cloudBaseUrl}/api/v1/agents/jobs/sync-local`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({
          completedJobs: unsynced.map((j) => ({
            documentType: j.documentType,
            sourceId: j.sourceId,
            sourceRevision: j.sourceRevision,
            kitchenId: j.kitchenId,
            kitchenName: j.kitchenName,
            payloadBase64: j.payloadBase64,
            copyNumber: j.copyNumber,
            printedAt: j.ackedAt,
          })),
        }),
      });
      if (!res.ok) return { synced: 0 };
      for (const j of unsynced) {
        this.queue.markSyncedToCloud(j.id);
      }
      return { synced: unsynced.length };
    } catch {
      return { synced: 0 };
    }
  }

  /**
   * Polls cloud for 1 eligible job whose primary (ya fallback) printer connected hai,
   * enqueues it into the durable disk queue (shared dedupe protects against double-print),
   * and immediately drains the local disk queue.
   */
  async pollCloudOnce(): Promise<{ claimed: boolean; deduplicated?: boolean }> {
    try {
      const res = await this.fetchFn(`${this.config.cloudBaseUrl}/api/v1/agents/jobs/claim`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({}),
      });
      if (!res.ok) return { claimed: false };
      const data = (await res.json()) as {
        job: null | {
          id: string;
          tenantId: string;
          branchId: string;
          documentType: AgentDocumentType;
          sourceId: string;
          sourceRevision: number;
          kitchenId?: string;
          kitchenName?: string;
          idempotencyKey: string;
          payloadBase64: string;
          copyNumber: number;
          leaseToken: string;
        };
      };
      if (!data.job) return { claimed: false };

      const enq = this.queue.enqueue({
        cloudJobId: data.job.id,
        cloudLeaseToken: data.job.leaseToken,
        tenantId: data.job.tenantId,
        branchId: data.job.branchId,
        origin: 'CLOUD',
        documentType: data.job.documentType,
        sourceId: data.job.sourceId,
        sourceRevision: data.job.sourceRevision,
        kitchenId: data.job.kitchenId,
        kitchenName: data.job.kitchenName,
        idempotencyKey: data.job.idempotencyKey,
        payloadBase64: data.job.payloadBase64,
        copyNumber: data.job.copyNumber,
      });

      if (enq.ok && enq.deduplicated && enq.job.state === 'ACKED') {
        // Already printed over local Wi-Fi while internet was down — ack cloud immediately WITHOUT printing again!
        await this.fetchFn(`${this.config.cloudBaseUrl}/api/v1/agents/jobs/${encodeURIComponent(data.job.id)}/ack`, {
          method: 'POST',
          headers: this.headers(),
          body: JSON.stringify({ leaseToken: data.job.leaseToken }),
        }).catch(() => null);
        return { claimed: true, deduplicated: true };
      }

      return { claimed: true, deduplicated: enq.ok ? enq.deduplicated : false };
    } catch {
      return { claimed: false };
    }
  }

  /**
   * Drains queued jobs on disk whose primary (ya fallback) printer connected hai.
   * Jobs whose printer is offline are skipped WITHOUT burning attempts!
   */
  async drainDiskQueue(): Promise<{ printed: number; skippedOffline: number; failed: number }> {
    if (this.draining) return { printed: 0, skippedOffline: 0, failed: 0 };
    this.draining = true;
    let printed = 0;
    let skippedOffline = 0;
    let failed = 0;

    try {
      const queued = this.queue.getQueuedJobs();
      for (const job of queued) {
        const printer = this.transports.findConnectedAuthorizedPrinter(job.documentType);
        if (!printer) {
          // Do NOT burn attempts while printer is disconnected!
          skippedOffline += 1;
          continue;
        }

        const sending = this.queue.markSending(job.id);
        if (!sending) continue;

        // Record send intent on disk & cloud BEFORE physical transport write
        this.queue.markSendIntent(job.id);
        if (job.cloudJobId && job.cloudLeaseToken) {
          await this.fetchFn(
            `${this.config.cloudBaseUrl}/api/v1/agents/jobs/${encodeURIComponent(job.cloudJobId)}/send-intent`,
            {
              method: 'POST',
              headers: this.headers(),
              body: JSON.stringify({ leaseToken: job.cloudLeaseToken }),
            }
          ).catch(() => null);
        }

        try {
          const rawBytes = Buffer.from(job.payloadBase64, 'base64');
          await this.transports.writeRaw(job.documentType, printer, rawBytes);
          this.queue.markAcked(job.id);
          printed += 1;

          if (job.cloudJobId && job.cloudLeaseToken) {
            await this.fetchFn(
              `${this.config.cloudBaseUrl}/api/v1/agents/jobs/${encodeURIComponent(job.cloudJobId)}/ack`,
              {
                method: 'POST',
                headers: this.headers(),
                body: JSON.stringify({ leaseToken: job.cloudLeaseToken, deviceId: printer.stableHardwareId }),
              }
            ).catch(() => null);
          }
        } catch (err) {
          const msg = (err as Error)?.message || 'Transport write failed';
          this.queue.markFailedOrUnknown(job.id, msg);
          failed += 1;

          if (job.cloudJobId && job.cloudLeaseToken) {
            await this.fetchFn(
              `${this.config.cloudBaseUrl}/api/v1/agents/jobs/${encodeURIComponent(job.cloudJobId)}/fail`,
              {
                method: 'POST',
                headers: this.headers(),
                body: JSON.stringify({
                  leaseToken: job.cloudLeaseToken,
                  errorMessage: msg,
                  transportUncertain: true,
                }),
              }
            ).catch(() => null);
          }
        }
      }
    } finally {
      this.draining = false;
    }

    return { printed, skippedOffline, failed };
  }

  start(options?: { heartbeatIntervalMs?: number; pollIntervalMs?: number }): void {
    this.stop();
    const hbMs = options?.heartbeatIntervalMs ?? 10_000;
    const pollMs = options?.pollIntervalMs ?? 2_000;

    this.heartbeatTimer = setInterval(() => {
      void this.sendHeartbeat();
      void this.syncOfflineLocalCompletions();
    }, hbMs);

    this.pollTimer = setInterval(() => {
      void (async () => {
        await this.pollCloudOnce();
        await this.drainDiskQueue();
      })();
    }, pollMs);
  }

  stop(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}
