/**
 * ZillBill Print Agent — Separate Status States With Hysteresis
 * Publisher: Rektrs (Private) Limited
 *
 * Cloud, Edge Hub (local), printers and sync are four different facts
 * and are reported separately. One slow heartbeat or one failed printer
 * probe must not flash the screen offline, and a real disconnect must
 * still be reported as offline once it is sustained:
 *
 * - Cloud: CONNECTED while the last successful heartbeat is fresh,
 *   even if the latest beat failed (one slow beat). RECONNECTING once
 *   contact is stale but the failure is not yet sustained. OFFLINE
 *   only after sustained failure. CHECKING before the first result,
 *   so startup never flashes offline.
 * - Printer: CONNECTED, RECONNECTING (was connected, or a connect
 *   attempt is in progress, inside the grace window), NOT_CONNECTED
 *   after sustained failure, OFF when the slot is turned off.
 * - Edge Hub local: RUNNING / NOT_RUNNING / NOT_SET_UP, independent
 *   of the cloud. Local orders keep working while the cloud is down.
 * - Sync: SYNCED / SYNCING / WAITING_FOR_CLOUD / EDGE_OFF, derived
 *   from the pending count and the cloud state, never merged into
 *   the cloud or Edge Hub state.
 */

export type CloudState = 'CONNECTED' | 'RECONNECTING' | 'OFFLINE' | 'CHECKING';
export type PrinterConnectionState = 'CONNECTED' | 'RECONNECTING' | 'NOT_CONNECTED' | 'OFF';
export type EdgeLocalState = 'RUNNING' | 'NOT_RUNNING' | 'NOT_SET_UP';
export type SyncState = 'SYNCED' | 'SYNCING' | 'WAITING_FOR_CLOUD' | 'EDGE_OFF';

/** A heartbeat is sent every 5s and may take up to 10s on a slow
 *  server, so contact up to 20 s old still counts as connected. */
export const CLOUD_CONNECTED_GRACE_MS = 20_000;
/** Sustained failure for this long is a real disconnect, not a
 *  transient failure. */
export const CLOUD_OFFLINE_AFTER_MS = 30_000;
/** A printer probe runs every 5s; one or two failed probes while a
 *  reconnect is in progress must not flash Not Connected. */
export const PRINTER_RECONNECTING_GRACE_MS = 15_000;

export interface CloudStatusSnapshot {
  state: CloudState;
  /** true only when CONNECTED, false only when OFFLINE, else null. */
  connected: boolean | null;
  heartbeatAgeSec: number | null;
  consecutiveFailures: number;
  lastSuccessAt: number | null;
}

export class CloudStatusTracker {
  private lastSuccessAt: number | null = null;
  private firstFailureAt: number | null = null;
  private consecutiveFailures = 0;
  private sawResult = false;

  constructor(
    private readonly connectedGraceMs = CLOUD_CONNECTED_GRACE_MS,
    private readonly offlineAfterMs = CLOUD_OFFLINE_AFTER_MS,
  ) {}

  reset(): void {
    this.lastSuccessAt = null;
    this.firstFailureAt = null;
    this.consecutiveFailures = 0;
    this.sawResult = false;
  }

  note(ok: boolean, now = Date.now()): CloudStatusSnapshot {
    this.sawResult = true;
    if (ok) {
      this.lastSuccessAt = now;
      this.firstFailureAt = null;
      this.consecutiveFailures = 0;
    } else {
      if (this.firstFailureAt === null) this.firstFailureAt = now;
      this.consecutiveFailures += 1;
    }
    return this.snapshot(now);
  }

  snapshot(now = Date.now()): CloudStatusSnapshot {
    const heartbeatAgeSec = this.lastSuccessAt === null
      ? null
      : Math.max(0, Math.round((now - this.lastSuccessAt) / 1000));
    let state: CloudState;
    if (!this.sawResult) {
      state = 'CHECKING';
    } else if (
      this.lastSuccessAt !== null
      && now - this.lastSuccessAt <= this.connectedGraceMs
    ) {
      // Fresh contact wins over a single failed or slow beat.
      state = 'CONNECTED';
    } else {
      // Sustained failure is measured from the first failure, or
      // from the last success when the heartbeat loop itself stalls
      // and no failure is ever reported.
      const failingSince = this.firstFailureAt
        ?? (this.lastSuccessAt === null ? now : this.lastSuccessAt);
      state = now - failingSince >= this.offlineAfterMs ? 'OFFLINE' : 'RECONNECTING';
    }
    return {
      state,
      connected: state === 'CONNECTED' ? true : state === 'OFFLINE' ? false : null,
      heartbeatAgeSec,
      consecutiveFailures: this.consecutiveFailures,
      lastSuccessAt: this.lastSuccessAt,
    };
  }
}

export interface PrinterStatusSnapshot {
  state: PrinterConnectionState;
  /** Raw probe state. */
  connected: boolean;
  /** Anti-flap value for mirrors that only understand a boolean:
   *  true while CONNECTED or briefly RECONNECTING. The state field
   *  always carries the exact state alongside it. */
  displayConnected: boolean;
}

export class PrinterConnectionTracker {
  private wasConnected = false;
  private failingSince: number | null = null;

  constructor(private readonly graceMs = PRINTER_RECONNECTING_GRACE_MS) {}

  reset(): void {
    this.wasConnected = false;
    this.failingSince = null;
  }

  note(input: {
    enabled: boolean;
    connected: boolean;
    disconnectReason?: string | null;
    now?: number;
  }): PrinterStatusSnapshot {
    const now = input.now ?? Date.now();
    if (!input.enabled) {
      this.reset();
      return { state: 'OFF', connected: false, displayConnected: false };
    }
    if (input.connected) {
      this.wasConnected = true;
      this.failingSince = null;
      return { state: 'CONNECTED', connected: true, displayConnected: true };
    }
    if (this.failingSince === null) this.failingSince = now;
    const connecting = input.disconnectReason === 'CONNECTING'
      || input.disconnectReason === 'INITIALIZING';
    const withinGrace = now - this.failingSince < this.graceMs;
    // Reconnecting only when there is something to reconnect from:
    // the printer was connected, or a connect attempt is running.
    // A printer that was never connected reports Not Connected at
    // once, and sustained failure always ends at Not Connected.
    const state: PrinterConnectionState = withinGrace && (this.wasConnected || connecting)
      ? 'RECONNECTING'
      : 'NOT_CONNECTED';
    if (state === 'NOT_CONNECTED') this.wasConnected = false;
    return { state, connected: false, displayConnected: state === 'RECONNECTING' };
  }
}

export function deriveEdgeLocalState(input: {
  enrolled: boolean;
  available: boolean;
}): EdgeLocalState {
  if (!input.enrolled) return 'NOT_SET_UP';
  return input.available ? 'RUNNING' : 'NOT_RUNNING';
}

export function deriveSyncState(input: {
  edge: EdgeLocalState;
  cloud: CloudState;
  pendingSync: number;
}): SyncState {
  if (input.edge !== 'RUNNING') return 'EDGE_OFF';
  if (input.pendingSync <= 0) return 'SYNCED';
  return input.cloud === 'CONNECTED' ? 'SYNCING' : 'WAITING_FOR_CLOUD';
}

export interface SeparateStatusStates {
  cloud: CloudState;
  edge: EdgeLocalState;
  sync: SyncState;
  printers: {
    connected: number;
    reconnecting: number;
    notConnected: number;
    enabled: number;
  };
}

export interface StatusSummary {
  tone: 'ok' | 'warn' | 'bad' | 'neutral';
  title: string;
  detail: string;
  states: SeparateStatusStates;
}

/**
 * One overall headline, built from the separate states without
 * merging them: the detail always names cloud, Edge Hub, printers
 * and sync individually, so a cloud outage never reads as a printer
 * fault and a missing printer never reads as a cloud outage.
 */
export function deriveStatusSummary(input: {
  enrolled: boolean;
  running: boolean;
  cloud: CloudState;
  edge: EdgeLocalState;
  pendingSync: number;
  printerStates: PrinterConnectionState[];
}): StatusSummary {
  const printers = {
    connected: input.printerStates.filter((s) => s === 'CONNECTED').length,
    reconnecting: input.printerStates.filter((s) => s === 'RECONNECTING').length,
    notConnected: input.printerStates.filter((s) => s === 'NOT_CONNECTED').length,
    enabled: input.printerStates.filter((s) => s !== 'OFF').length,
  };
  const sync = deriveSyncState({ edge: input.edge, cloud: input.cloud, pendingSync: input.pendingSync });
  const states: SeparateStatusStates = { cloud: input.cloud, edge: input.edge, sync, printers };

  const cloudText = {
    CONNECTED: 'Cloud connected',
    RECONNECTING: 'Cloud reconnecting',
    OFFLINE: 'Cloud offline',
    CHECKING: 'Cloud checking',
  }[input.cloud];
  const edgeText = {
    RUNNING: 'Edge Hub running on this computer',
    NOT_RUNNING: 'Edge Hub not running',
    NOT_SET_UP: 'Edge Hub not set up',
  }[input.edge];
  const printerText = printers.enabled === 0
    ? 'No printer slot is on'
    : `Printers ${printers.connected}/${printers.enabled} connected`
      + (printers.reconnecting ? `, ${printers.reconnecting} reconnecting` : '');
  const syncText = {
    SYNCED: 'Sync up to date',
    SYNCING: `${input.pendingSync} order(s) syncing to cloud`,
    WAITING_FOR_CLOUD: `${input.pendingSync} order(s) waiting to sync`,
    EDGE_OFF: 'Sync unavailable while Edge Hub is off',
  }[sync];
  const detail = `${cloudText}. ${edgeText}. ${printerText}. ${syncText}.`;

  if (!input.enrolled) {
    return { tone: 'warn', title: 'Setup incomplete', detail, states };
  }
  if (!input.running) {
    return { tone: 'bad', title: 'Agent stopped', detail, states };
  }
  const allPrintersConnected = printers.enabled > 0 && printers.connected === printers.enabled;
  if (input.cloud === 'CONNECTED' && input.edge === 'RUNNING' && allPrintersConnected) {
    return { tone: 'ok', title: 'Connected', detail, states };
  }
  if (printers.notConnected > 0) {
    return { tone: 'warn', title: 'Check printer', detail, states };
  }
  if (printers.reconnecting > 0) {
    return { tone: 'warn', title: 'Printer reconnecting', detail, states };
  }
  if (input.edge !== 'RUNNING') {
    return { tone: 'warn', title: 'Edge Hub not running', detail, states };
  }
  if (input.cloud === 'OFFLINE') {
    return { tone: 'warn', title: 'Running locally — cloud offline', detail, states };
  }
  if (input.cloud === 'RECONNECTING') {
    return { tone: 'warn', title: 'Cloud reconnecting', detail, states };
  }
  if (input.cloud === 'CHECKING') {
    return { tone: 'neutral', title: 'Checking connection', detail, states };
  }
  return { tone: 'warn', title: 'Check printer', detail, states };
}
