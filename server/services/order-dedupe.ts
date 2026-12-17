export interface DedupeItem { itemId?: string; name?: string; qty?: number; courseNo?: number; seatNo?: number; note?: string; modifiers?: unknown[] }
export function orderItemsFingerprint(items: DedupeItem[] = []): string {
  return items.map((i) => [i.itemId || i.name || '', Number(i.qty || 0), i.courseNo || 1, i.seatNo || 1, (i.note || '').trim(), JSON.stringify(i.modifiers || [])].join(':')).sort().join('|');
}
export function findRecentDuplicateOrder<T extends { channel?: string; tableId?: string; status?: string; createdAt?: string; items?: DedupeItem[] }>(
  orders: T[], candidate: { channel?: string; tableId?: string; mode?: string; items?: DedupeItem[] }, now = Date.now(), windowMs = 90000,
): T | undefined {
  if (!candidate.tableId || candidate.mode !== 'FIRE') return undefined;
  const fp = orderItemsFingerprint(candidate.items);
  if (!fp) return undefined;
  return orders.find((o) => o.tableId === candidate.tableId && o.channel === candidate.channel && o.status === 'FIRED'
    && now - new Date(o.createdAt || 0).getTime() <= windowMs && orderItemsFingerprint(o.items) === fp);
}
/** Items in `next` beyond quantities already sent in `previous` (new/changed only). */
export function deltaOrderItems<T extends DedupeItem>(previous: DedupeItem[] = [], next: T[] = []): T[] {
  const sent = new Map<string, number>();
  for (const i of previous) { const k = orderItemsFingerprint([{ ...i, qty: 1 }]); sent.set(k, (sent.get(k) || 0) + Number(i.qty || 0)); }
  const out: T[] = [];
  for (const i of next) {
    const k = orderItemsFingerprint([{ ...i, qty: 1 }]); const already = sent.get(k) || 0; const qty = Number(i.qty || 0);
    if (qty > already) out.push({ ...i, qty: qty - already });
    sent.set(k, Math.max(0, already - qty));
  }
  return out;
}
