/**
 * P08 — waiter phone queue when BOTH cloud and the Cashier PC Edge Hub
 * are unreachable. The order is saved on the phone with its original
 * UUID and retried automatically; the same UUID on every route means
 * the retry can never create a duplicate order or KOT.
 */
export interface PendingWaiterOrder {
  uuid: string;
  tableId: string;
  tableName: string;
  items: unknown[];
  waiterName: string;
  queuedAt: string;
  attempts: number;
}

const KEY = 'zillbill.waiterPendingOrders.v1';

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function listPendingWaiterOrders(): PendingWaiterOrder[] {
  const raw = storage()?.getItem(KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as PendingWaiterOrder[];
    return Array.isArray(parsed) ? parsed.filter((o) => o && o.uuid && Array.isArray(o.items)) : [];
  } catch {
    return [];
  }
}

function saveAll(orders: PendingWaiterOrder[]): void {
  try {
    storage()?.setItem(KEY, JSON.stringify(orders));
  } catch {
    /* storage full/blocked — cart stays on the pad as before */
  }
}

/** Queue once per UUID; re-queueing the same order never duplicates. */
export function queuePendingWaiterOrder(
  order: Omit<PendingWaiterOrder, 'queuedAt' | 'attempts'>
): PendingWaiterOrder[] {
  const existing = listPendingWaiterOrders();
  if (existing.some((o) => o.uuid === order.uuid)) return existing;
  const next = [...existing, { ...order, queuedAt: new Date().toISOString(), attempts: 0 }];
  saveAll(next);
  return next;
}

export function removePendingWaiterOrder(uuid: string): PendingWaiterOrder[] {
  const next = listPendingWaiterOrders().filter((o) => o.uuid !== uuid);
  saveAll(next);
  return next;
}

export function notePendingAttempt(uuid: string): void {
  const next = listPendingWaiterOrders().map((o) =>
    o.uuid === uuid ? { ...o, attempts: o.attempts + 1 } : o
  );
  saveAll(next);
}
