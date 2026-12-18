/**
 * Durable local offline shift event queue (Phase 01).
 * Stores locally durable shift open, cash movement, no-sale, and provisional close
 * events with preallocated exclusive drawer lease tokens for server reconciliation.
 * Never fabricates a drawer lease when offline; blocks opening if no active lease exists.
 */

export interface LocalDrawerLease {
  leaseId: string;
  branchId: string;
  drawerName: string;
  cashierId: string;
  cashierName: string;
  terminalId: string;
  expiresAt: string;
}

export interface LocalOfflineShiftEvent {
  eventId: string;
  eventType: 'OFFLINE_SHIFT_OPEN' | 'OFFLINE_CASH_MOVEMENT' | 'OFFLINE_NO_SALE' | 'OFFLINE_PROVISIONAL_CLOSE';
  deviceId: string;
  branchId: string;
  leaseId: string;
  shiftId: string;
  occurredAt: string;
  payload: Record<string, unknown>;
}

const SHIFT_QUEUE_KEY = 'zillbill_offline_shift_events_v1';
const DRAWER_LEASE_KEY = 'zillbill_drawer_lease_v1';

export function getCachedDrawerLease(): LocalDrawerLease | null {
  try {
    const raw = window.localStorage.getItem(DRAWER_LEASE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LocalDrawerLease;
    if (!parsed?.leaseId || !parsed?.expiresAt) return null;
    if (new Date(parsed.expiresAt).getTime() <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveCachedDrawerLease(lease: LocalDrawerLease | null): void {
  try {
    if (!lease) window.localStorage.removeItem(DRAWER_LEASE_KEY);
    else window.localStorage.setItem(DRAWER_LEASE_KEY, JSON.stringify(lease));
  } catch {
    // ignore storage quota errors
  }
}

export function getOfflineShiftEvents(): LocalOfflineShiftEvent[] {
  try {
    const raw = window.localStorage.getItem(SHIFT_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LocalOfflineShiftEvent[]) : [];
  } catch {
    return [];
  }
}

export function enqueueOfflineShiftEvent(
  event: LocalOfflineShiftEvent
): { ok: true; events: LocalOfflineShiftEvent[] } | { ok: false; error: string; message: string } {
  const lease = getCachedDrawerLease();
  if (!lease || lease.leaseId !== event.leaseId || lease.branchId !== event.branchId) {
    return {
      ok: false,
      error: 'OFFLINE_LEASE_REQUIRED',
      message: 'No valid preallocated drawer lease for this branch. Connect online to obtain an exclusive drawer lease before opening offline.',
    };
  }
  const existing = getOfflineShiftEvents();
  if (!existing.some((e) => e.eventId === event.eventId)) {
    existing.push(event);
    try {
      window.localStorage.setItem(SHIFT_QUEUE_KEY, JSON.stringify(existing));
    } catch {
      // ignore storage quota errors
    }
  }
  return { ok: true, events: existing };
}

export async function syncOfflineShiftEventsToServer(): Promise<{
  ok: boolean;
  accepted: number;
  duplicates: number;
  conflicts: number;
  remaining: number;
  error?: string;
}> {
  const events = getOfflineShiftEvents();
  if (events.length === 0) {
    return { ok: true, accepted: 0, duplicates: 0, conflicts: 0, remaining: 0 };
  }
  try {
    const res = await fetch('/api/v1/shift-events/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return {
        ok: false,
        accepted: 0,
        duplicates: 0,
        conflicts: 0,
        remaining: events.length,
        error: data.message || `HTTP ${res.status}`,
      };
    }
    const data = await res.json();
    const settledIds = new Set<string>([
      ...((data.accepted || []).map((a: { eventId: string }) => a.eventId)),
      ...(data.duplicates || []),
    ]);
    const remainingEvents = events.filter((e) => !settledIds.has(e.eventId));
    try {
      window.localStorage.setItem(SHIFT_QUEUE_KEY, JSON.stringify(remainingEvents));
    } catch {
      // ignore
    }
    return {
      ok: true,
      accepted: (data.accepted || []).length,
      duplicates: (data.duplicates || []).length,
      conflicts: (data.conflicts || []).length,
      remaining: remainingEvents.length,
    };
  } catch (err) {
    return {
      ok: false,
      accepted: 0,
      duplicates: 0,
      conflicts: 0,
      remaining: events.length,
      error: err instanceof Error ? err.message : 'Server unreachable',
    };
  }
}
