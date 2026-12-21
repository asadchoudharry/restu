/**
 * Windows Print Agent — Outbound Cloud Polling, Heartbeat Reporting and Queue Drain
 * Publisher: Rektrs (Private) Limited
 *
 * Outbound HTTPS ONLY (never requires inbound router port-forwarding):
 * - Mirrors live owner-assigned printer slot connection state to the web app via /api/v1/agents/heartbeat.
 * - Claims pending cloud jobs via /api/v1/agents/jobs/claim only for connected printers.
 * - Drains durable disk queue (CLOUD, LOCAL_LAN and Edge Hub KOT jobs)
 *   without consuming retry attempts while no printer is available. Printer
 *   Fallback (default ON): owner slot first, then another available
 *   printer; the job record and log show the actual printer and whether
 *   fallback was used. A possibly-partial (UNKNOWN) write is never
 *   resent in full to another printer.
 * - Syncs offline LOCAL_LAN printed KOTs via /api/v1/agents/jobs/sync-local upon internet reconnect
 *   so cloud deduplication guarantees a KOT never prints twice.
 */

import { DurableDiskQueue } from './disk-queue.js';
import {
  PrinterConnectionTracker,
  type PrinterStatusSnapshot,
} from './status-state.js';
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
  /** Stable local name and identity for DHCP reservation guidance. */
  lanLocalName?: string;
  macAddress?: string;
  dhcpEnabled?: boolean | null;
  fetchImpl?: typeof fetch;
  log?: (message: string) => void;
  /** Every heartbeat result is reported to the runtime, which owns
   *  the cloud status state and its hysteresis. */
  onHeartbeat?: (ok: boolean) => void;
  /** Optional shared printer-state tracker from the runtime, so the
   *  heartbeat mirror and the application window report the same
   *  printer state. Without it the poller tracks state itself. */
  printerConnectionState?: (
    slot: string,
    connected: boolean,
    disconnectReason: string | null,
    enabled: boolean,
  ) => PrinterStatusSnapshot;
}

export class CloudRelayAndQueueWorker {
  private readonly config: CloudPollerConfig;
  private readonly queue: DurableDiskQueue;
  private readonly transports: PrinterTransportManager;
  private readonly fetchFn: typeof fetch;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private draining = false;
  private polling = false;
  /** Generation guard: stop()/start() invalidates in-flight loops so a
   *  stopped worker (settings save, re-enroll) never revives its
   *  heartbeat timer and keeps reporting Connected with old config. */
  private generation = 0;
  private heartbeatInFlight: Promise<{ ok: boolean; error?: string }> | null = null;
  private readonly ownPrinterTrackers = new Map<string, PrinterConnectionTracker>();

  constructor(config: CloudPollerConfig, queue: DurableDiskQueue, transports: PrinterTransportManager) {
    this.config = config;
    this.queue = queue;
    this.transports = transports;
    const baseFetch = config.fetchImpl ?? globalThis.fetch;
    // Every cloud call has a timeout: a stuck request must never hang
    // the heartbeat or the status display (2026-12-19: stale Connected
    // badge while heartbeats had stopped). The next retry runs itself.
    this.fetchFn = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
      baseFetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(8000) })) as typeof fetch;
  }

  /** The router assigned this PC a new IP: the heartbeat must carry
   *  the new address so waiter terminals follow without manual
   *  reconfiguration. */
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
    // Concurrent callers (worker loop, GUI status, IP watch, reconnect)
    // share ONE request; out-of-order results must not flip the status.
    if (this.heartbeatInFlight) return this.heartbeatInFlight;
    this.heartbeatInFlight = this.sendHeartbeatOnce().finally(() => { this.heartbeatInFlight = null; });
    return this.heartbeatInFlight;
  }

  private async sendHeartbeatOnce(): Promise<{ ok: boolean; error?: string }> {
    try {
      const devices = this.transports.getStatuses().map((s) => {
        // Printer state carries hysteresis: one failed probe while a
        // reconnect is in progress reports RECONNECTING instead of
        // flashing the printer offline in the web app, and sustained
        // failure reports NOT_CONNECTED. The boolean stays true only
        // inside that short reconnecting grace; connectionState and
        // rawConnected always carry the exact state alongside it.
        const slotKey = s.slot || s.stableHardwareId;
        let snap: PrinterStatusSnapshot;
        if (this.config.printerConnectionState) {
          snap = this.config.printerConnectionState(
            slotKey, s.connected, s.disconnectReason, s.enabled !== false);
        } else {
          let tracker = this.ownPrinterTrackers.get(slotKey);
          if (!tracker) {
            tracker = new PrinterConnectionTracker();
            this.ownPrinterTrackers.set(slotKey, tracker);
          }
          snap = tracker.note({
            enabled: s.enabled !== false,
            connected: s.connected,
            disconnectReason: s.disconnectReason,
          });
        }
        return {
          stableHardwareId: s.stableHardwareId,
          displayName: s.displayName,
          transport: s.transport,
          purpose: s.purpose,
          bluetoothName: s.bluetoothName,
          bluetoothAddress: s.bluetoothAddress,
          comPort: s.comPort,
          slot: s.slot,
          connected: snap.displayConnected,
          rawConnected: s.connected,
          connectionState: snap.state,
          disconnectReason: s.disconnectReason || undefined,
        };
      });

      const res = await this.fetchFn(`${this.config.cloudBaseUrl}/api/v1/agents/heartbeat`, {
        method: 'POST',
        signal: AbortSignal.timeout(10000), // A slow server response (10-15 s) must not fail every heartbeat
      // at a short timeout.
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
      // Partial acceptance: if the server names which jobs it took,
      // only those are marked synced; the rest retry next cycle.
      // A bare 200 with no results list keeps the old all-synced rule.
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      const results = Array.isArray(data.results) ? (data.results as Record<string, unknown>[]) : null;
      let synced = 0;
      for (const j of unsynced) {
        if (results && !results.some((r) =>
          !r.error && (String(r.idempotencyKey || '') === j.idempotencyKey ||
                       String(r.sourceId || '') === j.sourceId))) continue;
        this.queue.markSyncedToCloud(j.id);
        synced += 1;
      }
      return { synced };
    } catch {
      return { synced: 0 };
    }
  }

  /**
   * Polls the cloud for one eligible job whose locked printer is
   * currently connected, enqueues it into the durable disk queue
   * (shared deduplication protects against double-printing),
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

      if (!enq.ok) {
        // Disk full / payload mismatch: do not claim success. The cloud
        // lease expires and the job is reclaimed; nothing is lost.
        (this.config.log ?? (() => undefined))(`Cloud job ${data.job.id} could not be queued locally (${enq.error}: ${enq.message}); cloud will offer it again.`);
        return { claimed: false };
      }
      if (enq.deduplicated && enq.job.state === 'UNKNOWN') {
        // Possibly-partial print already happened locally. Tell the
        // cloud, otherwise it reclaims and re-offers this job forever
        // and the operator never sees a terminal state.
        await this.fetchFn(`${this.config.cloudBaseUrl}/api/v1/agents/jobs/${encodeURIComponent(data.job.id)}/fail`, {
          method: 'POST',
          headers: this.headers(),
          body: JSON.stringify({ leaseToken: data.job.leaseToken, errorMessage: enq.job.lastError || 'Print outcome UNKNOWN; verify paper.', transportUncertain: true }),
        }).catch(() => null);
        return { claimed: true, deduplicated: true };
      }
      if (enq.deduplicated && enq.job.state === 'ACKED') {
        // Already printed over local Wi-Fi while the internet was down:
        // acknowledge to the cloud immediately without printing again.
        await this.fetchFn(`${this.config.cloudBaseUrl}/api/v1/agents/jobs/${encodeURIComponent(data.job.id)}/ack`, {
          method: 'POST',
          headers: this.headers(),
          body: JSON.stringify({ leaseToken: data.job.leaseToken }),
        }).catch(() => null);
        return { claimed: true, deduplicated: true };
      }

      return { claimed: true, deduplicated: enq.deduplicated };
    } catch {
      return { claimed: false };
    }
  }

  /**
   * Drains queued jobs on disk. Each job tries its owner-assigned slot
   * first; with Printer Fallback ON it then tries other available
   * printers (Bill on Bluetooth, KOT on USB included). Jobs with no
   * available printer are skipped without consuming retry attempts.
   * A NOT_SENT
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
    let probePromise: Promise<unknown> | null = null;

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
      const jobLabelSafe = (job: (typeof queued)[number]) =>
        `Print job ${job.id} (${job.documentType}, ${job.origin}, source ${job.sourceId})`;
      const processJob = async (job: (typeof queued)[number]): Promise<void> => {
        let route = this.transports.resolvePrintRoute(job.documentType, job.kitchenId, job.kitchenName);
        if (route.candidates.length === 0) {
          // One fresh probe per drain (shared across parallel lanes) so
          // a just-reconnected printer is used immediately.
          probePromise ??= this.transports.probeAll().catch(() => undefined);
          await probePromise;
          route = this.transports.resolvePrintRoute(job.documentType, job.kitchenId, job.kitchenName);
        }
        if (route.candidates.length === 0) {
          // Do not consume retry attempts while no printer can take the job.
          skippedOffline += 1;
          return;
        }

        let sending;
        try {
          sending = this.queue.markSending(job.id);
          if (!sending) return;
          // Record send intent on disk & cloud BEFORE physical transport
          // write. The claim token ties intent, receipt and failure to
          // THIS attempt: if the lease was lost and another worker now
          // owns the job, intent is refused and nothing prints here, so
          // the same job can never print twice from two drains.
          if (!this.queue.markSendIntent(job.id, sending.claimToken)) {
            log(`${jobLabelSafe(job)} claim was lost before printing; another worker owns it, nothing printed here.`);
            return;
          }
        } catch (err) {
          // Disk write failed before anything printed: job stays QUEUED
          // (queue transact rolls memory back); other lanes continue.
          failed += 1;
          log(`${jobLabelSafe(job)} could not be marked sending (${(err as Error)?.message || err}); nothing printed, will retry.`);
          return;
        }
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
          const acked = this.queue.markAcked(job.id, {
            claimToken: sending.claimToken,
            preferredSlot: result.preferredSlot,
            printedSlot: result.slot,
            printedPrinter: result.printerLabel,
            printedDeviceKey: result.printedDeviceKey,
            printedBluetoothAddress: result.printedBluetoothAddress,
            fallbackUsed: result.fallbackUsed,
            printAttempts: result.attempts,
          });
          if (!acked) {
            // Printed on paper but the receipt was refused (claim lost
            // mid-print): say so loudly instead of pretending the queue
            // record is settled; the cloud ack below still goes out so
            // the job is not re-offered for a second print.
            log(`${jobLabel} printed on ${result.printerLabel} but its queue receipt could not be recorded (claim lost). Verify the paper; do not reprint.`);
          }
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
          const recorded = this.queue.markFailedOrUnknown(job.id, msg, {
            claimToken: sending.claimToken,
            outcome,
            preferredSlot: writeErr?.preferredSlot ?? route.preferredSlot,
            fallbackUsed: writeErr?.attempts.some((a) => a.isFallback) ?? false,
            printAttempts: writeErr?.attempts ?? [],
          });
          if (!recorded) {
            log(`${jobLabel} failure could not be recorded (claim lost); the worker that owns the job now decides its state.`);
          }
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
    const gen = ++this.generation;
    const hbMs = options?.heartbeatIntervalMs ?? 5_000;
    const pollMs = options?.pollIntervalMs ?? 2_000;
    // Heartbeat period is measured from START of each beat, not from
    // its completion: 5s interval + up-to-4s timeout used to make a
    // 9s gap between successful heartbeats, and one slow beat pushed
    // the server past its freshness window -> "Not Running" flash for
    // 10-12s while the agent was fine. Failures retry at 1s/2s/4s
    // (cap 5s) so a real disconnect reconnects in 1-2s.
    let failures = 0;
    const beat = async (): Promise<void> => {
      if (gen !== this.generation) return;
      const startedAt = Date.now();
      const hb = await this.sendHeartbeat();
      if (gen !== this.generation) return;
      failures = hb.ok ? 0 : failures + 1;
      const wanted = hb.ok ? hbMs : Math.min(1000 * 2 ** (failures - 1), 5000);
      const delay = Math.max(250, wanted - (Date.now() - startedAt));
      this.heartbeatTimer = setTimeout(() => { void beat(); }, delay);
      this.heartbeatTimer.unref?.();
    };
    void beat();

    this.pollTimer = setInterval(() => {
      if (gen !== this.generation || this.polling) return;
      this.polling = true;
      void (async () => {
        try {
          await this.pollCloudOnce();
          await this.drainDiskQueue();
          // Offline-printed LOCAL_LAN jobs must reach the cloud or it
          // re-offers them; this was defined but never called.
          await this.syncOfflineLocalCompletions();
        } catch { /* next poll retries; heartbeat keeps status honest */ }
        finally { this.polling = false; }
      })();
    }, pollMs);
    this.pollTimer.unref?.();
  }

  stop(): void {
    this.generation += 1;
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
