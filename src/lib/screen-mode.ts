/**
 * P04 — Ek screen, Online / Local (owner order 2026-12-19).
 *
 * One application, one screen: the same POS/waiter screen runs from
 * the cloud and from the Cashier PC local link. The only difference
 * the staff should ever see is the mode badge — Online when the
 * cloud is reachable, Local when internet/cloud is down and orders
 * run on the Edge Hub. There is no separate "offline screen".
 *
 * Menu snapshot rule (brief tajweez, Assad confirm kare): snapshot
 * age is always shown on the local screen; a snapshot older than
 * 24 hours raises a warning but never blocks ordering — prices may
 * have changed, so staff confirm before billing.
 */

export type ScreenMode = 'ONLINE' | 'LOCAL';

/** Snapshot older than this (seconds) = warning, order still allowed. */
export const SNAPSHOT_STALE_AFTER_SEC = 24 * 60 * 60;

export function screenMode(offlineMode: boolean): ScreenMode {
  return offlineMode ? 'LOCAL' : 'ONLINE';
}

export function snapshotAgeSec(storedAt: string | null | undefined, nowMs: number): number | null {
  if (!storedAt) return null;
  const t = Date.parse(storedAt);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.round((nowMs - t) / 1000));
}

export function snapshotIsStale(ageSec: number | null): boolean {
  return ageSec !== null && ageSec > SNAPSHOT_STALE_AFTER_SEC;
}

export function formatSnapshotAge(ageSec: number | null): string {
  if (ageSec === null) return 'unknown age';
  if (ageSec < 60) return 'just now';
  if (ageSec < 3600) return `${Math.floor(ageSec / 60)} min ago`;
  if (ageSec < 86400) return `${Math.floor(ageSec / 3600)}h ago`;
  return `${Math.floor(ageSec / 86400)}d ago`;
}
