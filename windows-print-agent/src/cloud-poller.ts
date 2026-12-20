/**
 * Windows Print Agent — Outbound Cloud Poller, Heartbeat Mirror & Queue Drainer
 * Publisher: Rektrs (Private) Limited
 *
 * Outbound HTTPS ONLY (never requires inbound router port-forwarding):
 * - Mirrors live owner-assigned printer slot connection state to the web app via /api/v1/agents/heartbeat.
 * - Claims pending cloud jobs via /api/v1/agents/jobs/claim only for connected printers.
 * - Drains durable disk queue (CLOUD, LOCAL_LAN and Edge Hub KOT jobs)
 *   without burning attempts while no printer is available. Printer
 *   Fallback (default ON): owner slot first, then another available
 *   printer; the job record and log show the actual printer and whether
 *   fallback was used. A possibly-partial (UNKNOWN) write is never
 *   resent in full to another printer.
 * - Syncs offline LOCAL_LAN printed KOTs via /api/v1/agents/jobs/sync-local upon internet reconnect
 *   so cloud dedupe guarantees a KOT never prints twice.
 */

import { DurableDiskQueue } from './disk-queue.js';
import type { AgentDocumentType } from './routing-policy.js';
import { PrinterTransportManager, PrintWriteError } from './transports.js';

export interface CloudPollerConfig {
  cloudBaseUrl: string;
  tenantId: string;
  branchId: string;
  stationId: string;
  agentToken: string;
  agentVersion: string;
  lanEndpointUrl?: string;
  /** P06 stable local name + identity for DHCP reservation guidance. */
  lanLocalName?: string;
  macAddress?: string;
  dhcpEnabled?: boolean | null;
  fetchImpl?: typeof fetch;
  log?: (message: string) => void;
  /** Har heartbeat result runtime ko: status sach, jhooti flash nahi. */
  onHeartbeat?: (ok: boolean) => void;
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
    const baseFetch = config.fetchImpl ?? globalThis.fetch;
    // Har cloud call par timeout: atki hui request heartbeat/GUI status
    // ko hamesha ke liye hang na kare (2026-12-19: GUI Connected stale,
    // server heartbeat ruk gaya). Timeout par agli retry khud chalegi.
    this.fetchFn = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
      baseFetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(8000) })) as typeof fetch;
  }

  /** P06: router gave this PC a new IP — heartbeat must carry the new
   *  address so waiter terminals follow without owner copy-paste. */
  setLanIdentity(patch: { lanEndpointUrl?: string; lanLocalName?: string; macAddress?: string; dhcpEnabled?: boolean | null }): void {
    if (patch.lanEndpointUrl) this.config.lanEndpointUrl = patch.lanEndpointUrl;
    if (patch.lanLocalName) this.config.lanLocalName = patch.lanLocalName;
    if (patch.macAddress) this.config.macAddress = patch.macAddress;
    if (patch.dhcpEnabled !== undefined) this.config.dhcpEnabled = patch.dhcpEnabled;
  }

  private headers(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${this.config.agentToken}`,
      'x-rektrs-tenant': this.config.tenantId,
    };
  }

  /**
   * Sends current owner-assigned printer slot connection status to cloud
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
        slot: s.slot,
        connected: s.connected,
        disconnectReason: s.disconnectReason || undefined,
      }));

      const res = await this.fetchFn(`${this.config.cloudBaseUrl}/api/v1/agents/heartbeat`, {
        method: 'POST',
        signal: AbortSignal.timeout(4000),
        headers: this.headers(),
        body: JSON.stringify({
          lanEndpointUrl: this.config.lanEndpointUrl,
          lanLocalName: this.config.lanLocalName || undefined,
          macAddress: this.config.macAddress || undefined,
          dhcpEnabled: this.config.dhcpEnabled ?? undefined,
          agentVersion: this.config.agentVersion,
          printerFallbackEnabled: this.transports.isFallbackEnabled(),
          devices,
        }),
      });
      if (!res.ok) { this.config.onHeartbeat?.(false); return { ok: false, error: `HTTP_${res.status}` }; }
      this.config.onHeartbeat?.(true);
      return { ok: true };
    } catch (err) {
      this.config.onHeartbeat?.(false);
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
            preferredSlot: j.preferredSlot,
            printedSlot: j.printedSlot,
            printedPrinter: j.printedPrinter,
            fallbackUsed: j.fallbackUsed === true,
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
   * Polls cloud for 1 eligible job whose locked printer is currently connected,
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
   * Drains queued jobs on disk. Each job tries its owner-assigned slot
   * first; with Printer Fallback ON it then tries other available
   * printers (Bill on Bluetooth, KOT on USB included). Jobs with no
   * available printer are skipped WITHOUT burning attempts. A NOT_SENT
   * failure (nothing printed) requeues with backoff; an UNKNOWN
   * (possibly partial) failure is never resent to another printer.
   */
  async drainDiskQueue(): Promise<{ printed: number; skippedOffline: number; failed: number }> {
    if (this.draining) return { printed: 0, skippedOffline: 0, failed: 0 };
    this.draining = true;
    let printed = 0;
    let skippedOffline = 0;
    let failed = 0;
    const log = this.config.log ?? (() => undefined);
    let probedThisDrain = false;

    try {
      const queued = this.queue.getQueuedJobs();
      // v1.3.1: jobs for DIFFERENT owner slots drain in parallel lanes
      // (Bill Bluetooth 1 and Kitchen Bluetooth 2 print at the same
      // time); jobs for the same slot stay in order. The transport
      // manager additionally serializes per physical device, so a
      // fallback onto a busy printer waits instead of interleaving.
      const lanes = new Map<string, typeof queued>();
      for (const job of queued) {
        const laneKey = this.transports.resolvePrintRoute(
          job.documentType, job.kitchenId, job.kitchenName,
        ).preferredSlot;
        const lane = lanes.get(laneKey) ?? [];
        lane.push(job);
        lanes.set(laneKey, lane);
      }
      const processJob = async (job: (typeof queued)[number]): Promise<void> => {
        let route = this.transports.resolvePrintRoute(job.documentType, job.kitchenId, job.kitchenName);
        if (route.candidates.length === 0 && !probedThisDrain) {
          // One fresh probe per drain so a just-reconnected printer is
          // used immediately instead of waiting for the probe loop.
          probedThisDrain = true;
          await this.transports.probeAll();
          route = this.transports.resolvePrintRoute(job.documentType, job.kitchenId, job.kitchenName);
        }
        if (route.candidates.length === 0) {
          // Do NOT burn attempts while no printer can take the job!
          skippedOffline += 1;
          return;
        }

        const sending = this.queue.markSending(job.id);
        if (!sending) return;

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

        const jobLabel = `Print job ${job.id} (${job.documentType}, ${job.origin}, source ${job.sourceId})`;
        try {
          const rawBytes = Buffer.from(job.payloadBase64, 'base64');
          const result = await this.transports.printWithFallback(job.documentType, rawBytes, {
            kitchenId: job.kitchenId,
            kitchenName: job.kitchenName,
            onAttempt: (attempt, candidate) => {
              if (attempt.outcome === 'PRINTED') return;
              log(
                `${jobLabel}: ${attempt.printerLabel} ${attempt.isFallback ? '[FALLBACK] ' : '[owner slot] '}` +
                `did not print (${attempt.outcome}: ${attempt.error || 'no detail'})` +
                (attempt.outcome === 'NOT_SENT' && candidate.isFallback === false && this.transports.isFallbackEnabled()
                  ? ' — trying fallback printer.'
                  : '.')
              );
            },
          });
          this.queue.markAcked(job.id, {
            preferredSlot: result.preferredSlot,
            printedSlot: result.slot,
            printedPrinter: result.printerLabel,
            fallbackUsed: result.fallbackUsed,
            printAttempts: result.attempts,
          });
          printed += 1;
          log(
            `${jobLabel} printed on ${result.printerLabel}` +
            (result.fallbackUsed
              ? ` [FALLBACK — owner slot ${result.preferredSlot} unavailable/unmatched: ` +
                `${result.unavailable.map((u) => `${u.displayName}: ${u.reason}`).join('; ') || 'not connected'}].`
              : ' [owner slot, no fallback].')
          );

          if (job.cloudJobId && job.cloudLeaseToken) {
            await this.fetchFn(
              `${this.config.cloudBaseUrl}/api/v1/agents/jobs/${encodeURIComponent(job.cloudJobId)}/ack`,
              {
                method: 'POST',
                headers: this.headers(),
                body: JSON.stringify({
                  leaseToken: job.cloudLeaseToken,
                  deviceId: result.printer.stableHardwareId,
                  printedSlot: result.slot,
                  printedPrinter: result.printerLabel,
                  preferredSlot: result.preferredSlot,
                  fallbackUsed: result.fallbackUsed,
                }),
              }
            ).catch(() => null);
          }
        } catch (err) {
          const writeErr = err instanceof PrintWriteError ? err : null;
          const msg = (err as Error)?.message || 'Transport write failed';
          const outcome = writeErr?.outcome ?? 'UNKNOWN';
          this.queue.markFailedOrUnknown(job.id, msg, {
            outcome,
            preferredSlot: writeErr?.preferredSlot ?? route.preferredSlot,
            fallbackUsed: writeErr?.attempts.some((a) => a.isFallback) ?? false,
            printAttempts: writeErr?.attempts ?? [],
          });
          failed += 1;
          if (outcome === 'NOT_SENT') {
            log(
              `${jobLabel} not printed — no printer received it (${msg}). ` +
              `Job stays queued and will retry automatically` +
              (this.transports.isFallbackEnabled() ? ' (owner slot first, then fallback).' : ' on its owner slot (Printer Fallback OFF).')
            );
            // Nothing printed: keep the cloud lease and retry locally;
            // idempotency dedupe protects against a cloud reclaim.
          } else {
            log(
              `${jobLabel} outcome UNKNOWN (${msg}). It may have partially printed, ` +
              `so it was NOT resent to another printer. Verify the paper before reprinting.`
            );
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
      };
      await Promise.all(
        Array.from(lanes.values()).map(async (lane) => {
          for (const job of lane) await processJob(job);
        }),
      );
    } finally {
      this.draining = false;
    }

    return { printed, skippedOffline, failed };
  }

  start(options?: { heartbeatIntervalMs?: number; pollIntervalMs?: number }): void {
    this.stop();
    const hbMs = options?.heartbeatIntervalMs ?? 5_000;
    const pollMs = options?.pollIntervalMs ?? 2_000;
    // v1.3.2 heartbeat: kamyab ho to har 5s; fail ho to 1s, 2s, 4s
    // (cap 5s) par foran retry — asal disconnect 1-2s mein reconnect,
    // aur normal halat mein server par heartbeat kabhi purana nahi
    // hota ke status jhoota "Not Running" flash kare (pehle 10s
    // interval + 8s timeout = 18s tak ka gap ban jata tha).
    let failures = 0;
    const beat = async (): Promise<void> => {
      const hb = await this.sendHeartbeat();
      failures = hb.ok ? 0 : failures + 1;
      const delay = hb.ok ? hbMs : Math.min(1000 * 2 ** (failures - 1), 5000);
      this.heartbeatTimer = setTimeout(() => { void beat(); }, delay);
      this.heartbeatTimer.unref?.();
    };
    void beat();

    this.pollTimer = setInterval(() => {
      void (async () => {
        await this.pollCloudOnce();
        await this.drainDiskQueue();
      })();
    }, pollMs);
  }

  stop(): void {
    if (this.heartbeatTimer) {
      clearTimeout(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}
