/**
 * P02 — Print ka ek malik: sirf desktop app.
 *
 * Har KOT/receipt jo server queue mein banta hai, usi waqt ek durable
 * print job bhi banta hai jise sirf enrolled desktop agent claim kar
 * sakta hai (payload server par render hota hai). Browser print station
 * tab hi legacy fallback hai jab desktop agent chal hi nahi raha —
 * agent running ho to browser claim band hai, taake ek hi KOT do
 * jagah se na nikle. UNKNOWN (aadha print) kabhi auto dobara nahi.
 */
import {
  enqueueDurablePrintJob,
  evaluateDeviceLiveStatus,
  getTenantPrinterCoreState,
  type EnrolledAgentStation,
} from './printer-core-engine.ts';
import {
  buildBlocksFromPreset,
  encodeCanonicalEscPosBytes,
  renderCanonicalDocument,
} from '../../src/lib/canonical-print-renderer.ts';
import type { Order, OrderItem } from '../../src/types/rektrs.ts';
import { HEARTBEAT_STALE_MAX_AGE_SEC, heartbeatAgeSec } from './system-status.ts';

export function enrolledAgentStations(tenantId: string): EnrolledAgentStation[] {
  try {
    return (getTenantPrinterCoreState(tenantId).stations || [])
      .filter((st) => st.status === 'ENROLLED' && st.tenantId === tenantId)
      .sort((a, b) =>
        String(b.lastHeartbeatAt || b.enrolledAt).localeCompare(String(a.lastHeartbeatAt || a.enrolledAt))
      );
  } catch {
    return [];
  }
}

export function desktopAgentRunning(tenantId: string, nowMs = Date.now()): boolean {
  const station = enrolledAgentStations(tenantId)[0];
  if (!station?.lastHeartbeatAt) return false;
  // P03 ek sach: same heartbeat thresholds as the badge. RUNNING or
  // STALE (<=40s) still owns print — browser claim stays blocked so a
  // KOT never prints twice; only NOT_RUNNING frees the legacy path.
  const ageSec = heartbeatAgeSec(station.lastHeartbeatAt, nowMs);
  return ageSec !== null && ageSec <= HEARTBEAT_STALE_MAX_AGE_SEC;
}

/**
 * Desktop print asal mein tayyar hai? Sirf heartbeat kaafi nahi — ek
 * CONNECTED printer device bhi chahiye. Live saboot 2026-12-19: station
 * enrolled tha lekin sirf Bill slot SLOT_OFF registered tha, Kitchen
 * slot tha hi nahi, is liye 28 KOT QUEUED pare rahe aur claim kabhi
 * nahi hua. Agent chal raha ho lekin koi printer connected na ho to
 * desktop ready NAHI hai — mobile ka ek Bluetooth printer KOT nikaal
 * sakta hai (single-printer setup, fallback ON).
 */
export function desktopPrintReady(tenantId: string, nowMs = Date.now()): boolean {
  if (!desktopAgentRunning(tenantId, nowMs)) return false;
  try {
    const state = getTenantPrinterCoreState(tenantId);
    return (state.devices || []).some(
      (d) => d.active && evaluateDeviceLiveStatus(d, nowMs).status === 'CONNECTED'
    );
  } catch {
    return false;
  }
}

/**
 * Mobile printer ne KOT nikaal diya — durable queue ke wahi QUEUED KOT
 * jobs ACKED kar do taake desktop app baad mein wahi KOT dobara na
 * nikaale. CLAIMED/SENDING job ko haath nahi lagta (desktop pehle hi
 * print kar raha ho sakta hai; duplicate guard).
 */
export function settleMobilePrintedKotJobs(tenantId: string, orderId: string): number {
  try {
    const state = getTenantPrinterCoreState(tenantId);
    const now = new Date().toISOString();
    let settled = 0;
    for (const job of state.jobs || []) {
      if (job.documentType !== 'KOT' || job.state !== 'QUEUED') continue;
      if (!String(job.sourceId || '').startsWith(`${orderId}:`)) continue;
      job.state = 'ACKED';
      job.ackedAt = now;
      job.resolvedBy = 'MOBILE_PRINTER';
      job.resolvedNote = 'KOT printed on the mobile Bluetooth/USB printer (single-printer setup).';
      job.updatedAt = now;
      settled += 1;
    }
    return settled;
  } catch {
    return 0;
  }
}

const ESC = 0x1b;
const GS = 0x1d;

/** KOT payload: boxed qty, item, Urdu naam line, table + section. */
export function buildKotEscPos(params: {
  orderNumber: string;
  channel: string;
  tableName?: string;
  tableLocation?: string;
  waiterOrCashier: string;
  kitchenName: string;
  items: OrderItem[];
  orderNote?: string;
  branchName: string;
}): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [new Uint8Array([ESC, 0x40, ESC, 0x33, 36])];
  const line = (s = '') => chunks.push(enc.encode(`${s}\n`));
  const center = (on: boolean) => chunks.push(new Uint8Array([ESC, 0x61, on ? 1 : 0]));
  const bold = (on: boolean) => chunks.push(new Uint8Array([ESC, 0x45, on ? 1 : 0]));

  center(true);
  bold(true);
  line('KOT');
  bold(false);
  line(params.branchName);
  center(false);
  line('------------------------------------------------');
  bold(true);
  line(`Order ${params.orderNumber}  ${params.channel}`);
  if (params.tableName) line(`Table ${params.tableName}${params.tableLocation ? ` - ${params.tableLocation}` : ''}`);
  bold(false);
  line(`Kitchen: ${params.kitchenName}`);
  line(`By: ${params.waiterOrCashier}`);
  line('------------------------------------------------');
  for (const it of params.items) {
    bold(true);
    chunks.push(new Uint8Array([GS, 0x21, 0x01]));
    line(`[ ${it.qty} x] ${it.name}`);
    chunks.push(new Uint8Array([GS, 0x21, 0x00]));
    bold(false);
    const urdu = (it as { urduName?: string }).urduName;
    if (urdu) line(`    ${urdu}`);
    for (const m of it.modifiers || []) {
      const label = typeof m === 'string' ? m : (m as { label?: string; name?: string }).label || (m as { name?: string }).name;
      if (label) line(`    + ${label}`);
    }
    if (it.note) line(`    Note: ${it.note}`);
  }
  if (params.orderNote) line(`Order note: ${params.orderNote}`);
  line('------------------------------------------------');
  chunks.push(enc.encode('\n\n\n'), new Uint8Array([GS, 0x56, 0x42, 0x00]));
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

export function buildReceiptEscPos(order: Order, branchName: string, businessName: string): Uint8Array | null {
  const rendered = renderCanonicalDocument({
    blocks: buildBlocksFromPreset('tpl-classic-itemized'),
    snapshot: {
      documentType: 'RECEIPT',
      orderNumber: order.orderNumber,
      channel: order.channel,
      createdAt: order.paidAt || order.createdAt,
      tableName: order.tableName,
      businessName: businessName || branchName,
      taxConfigured: (order.taxPaisa || 0) > 0,
      subtotalPaisa: order.subtotalPaisa,
      discountPaisa: order.discountPaisa || 0,
      discountPercentBps: order.discountPercentBps,
      serviceChargePaisa: order.serviceChargePaisa || 0,
      serviceChargeBps: order.serviceChargeBps,
      roundOffPaisa: order.roundOffPaisa || 0,
      taxPaisa: order.taxPaisa || 0,
      tipPaisa: order.tipPaisa || 0,
      totalPaisa: order.totalPaisa,
      tenders: (order.tenders || []).map((t) => ({ method: t.method, amountPaisa: t.amountPaisa })),
      changeDuePaisa: order.changeDuePaisa || 0,
      items: (order.items || []).map((it) => ({
        itemId: it.itemId,
        lineId: it.lineId,
        name: it.name,
        urduName: (it as { urduName?: string }).urduName,
        qty: it.qty,
        unitPricePaisa: it.unitPricePaisa,
        station: it.station,
        note: it.note,
      })),
    },
    paperWidthMm: 80,
  });
  if (!rendered.ok) return null;
  return encodeCanonicalEscPosBytes(rendered);
}

/**
 * Desktop-owner durable job mirror. Enrolled station na ho to kuch
 * nahi banta (purana browser rasta waisa hi). sourceId = kot job ka
 * dedupeKey, taake ack par wahi record PRINTED ho aur duplicate na bane.
 */
export function enqueueDesktopOwnerJob(params: {
  tenantId: string;
  documentType: 'KOT' | 'BILL';
  sourceId: string;
  kitchenId?: string;
  kitchenName?: string;
  payload: Uint8Array;
  totalPaisa?: number;
}): { enqueued: boolean; deduplicated?: boolean; reason?: string } {
  const station = enrolledAgentStations(params.tenantId)[0];
  if (!station) return { enqueued: false, reason: 'NO_ENROLLED_AGENT' };
  const state = getTenantPrinterCoreState(params.tenantId);
  const result = enqueueDurablePrintJob(state, {
    tenantId: params.tenantId,
    branchId: station.branchId,
    documentType: params.documentType,
    sourceId: params.sourceId,
    kitchenId: params.kitchenId,
    kitchenName: params.kitchenName,
    payloadBase64: Buffer.from(params.payload).toString('base64'),
    financialCheck: params.documentType === 'BILL' ? { totalPaisa: params.totalPaisa } : undefined,
  });
  if (!result.ok) return { enqueued: false, reason: result.error };
  return { enqueued: true, deduplicated: result.deduplicated };
}
