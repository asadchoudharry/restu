/**
 * P03 — Status ka ek sach (owner 2026-12-19).
 *
 * ONE heartbeat truth for every surface: cashier header badge, waiter
 * screen, admin stations list, print-owner gate and the desktop GUI
 * all derive from the enrolled station's lastHeartbeatAt with the
 * SAME thresholds. Agent heartbeat is every 10s, so:
 *   age <= 20s  RUNNING     (green)
 *   age <= 40s  STALE       (amber — purana green kabhi nahi)
 *   age >  40s  NOT_RUNNING (red, "last seen … ago")
 * No enrolled station = NOT_ENROLLED. Never a fake Online.
 */
export const HEARTBEAT_RUNNING_MAX_AGE_SEC = 20;
export const HEARTBEAT_STALE_MAX_AGE_SEC = 40;

export type StationStatusState = 'RUNNING' | 'STALE' | 'NOT_RUNNING' | 'NOT_ENROLLED';

export interface StationStatus {
  enrolled: boolean;
  /** Back-compat: true only when RUNNING (fresh heartbeat). */
  running: boolean;
  state: StationStatusState;
  lastHeartbeatAt: string | null;
  heartbeatAgeSec: number | null;
  stationName: string | null;
  /** Any owner-set printer device of this station actually connected
   *  (desktop app report, fresh heartbeat) — server truth, not the
   *  browser's own Bluetooth state. */
  printerConnected: boolean;
  printersConnected: number;
  printersTotal: number;
  serverTime: string;
}

export function heartbeatAgeSec(lastHeartbeatAt: string | null | undefined, nowMs = Date.now()): number | null {
  if (!lastHeartbeatAt) return null;
  const t = Date.parse(lastHeartbeatAt);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.round((nowMs - t) / 1000));
}

export function stationStatusState(enrolled: boolean, ageSec: number | null): StationStatusState {
  if (!enrolled) return 'NOT_ENROLLED';
  if (ageSec === null) return 'NOT_RUNNING';
  if (ageSec <= HEARTBEAT_RUNNING_MAX_AGE_SEC) return 'RUNNING';
  if (ageSec <= HEARTBEAT_STALE_MAX_AGE_SEC) return 'STALE';
  return 'NOT_RUNNING';
}

export function evaluateStationStatus(input: {
  enrolled: boolean;
  lastHeartbeatAt?: string | null;
  stationName?: string | null;
  printersConnected?: number;
  printersTotal?: number;
  nowMs?: number;
}): StationStatus {
  const nowMs = input.nowMs ?? Date.now();
  const ageSec = heartbeatAgeSec(input.lastHeartbeatAt, nowMs);
  const state = stationStatusState(input.enrolled, ageSec);
  const printersConnected = Math.max(0, input.printersConnected ?? 0);
  return {
    enrolled: input.enrolled,
    running: state === 'RUNNING',
    state,
    lastHeartbeatAt: input.lastHeartbeatAt || null,
    heartbeatAgeSec: ageSec,
    stationName: input.stationName || null,
    // Printer can only be "connected" while the agent heartbeat that
    // reported it is fresh; a stale report is not truth.
    printerConnected: state === 'RUNNING' && printersConnected > 0,
    printersConnected: state === 'RUNNING' ? printersConnected : 0,
    printersTotal: Math.max(0, input.printersTotal ?? 0),
    serverTime: new Date(nowMs).toISOString(),
  };
}

/** Human "kitni dair pehle" — shared wording for every surface. */
export function formatHeartbeatAge(ageSec: number | null): string {
  if (ageSec === null) return 'never';
  if (ageSec < 60) return `${ageSec}s ago`;
  const mins = Math.floor(ageSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}
