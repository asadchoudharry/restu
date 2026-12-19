/**
 * Edge Hub cloud sync (Cashier PC local hub -> cloud), owner-approved
 * 2026-12-18. The enrolled desktop agent records orders locally while the
 * internet is down (Held/Open/Paid, KOT already printed on LAN) and pushes
 * them here when connectivity returns.
 *
 * Contract (all money in paisa):
 *   POST /api/v1/edge/sync/orders   (Bearer enrolled-agent token,
 *                                    x-rektrs-tenant = agent's tenant)
 *   body: { orders: [ {
 *     uuid,                 // local order UUID, idempotency identity
 *     localNumber?,         // e.g. "OFF-101"
 *     status,               // HELD | FIRED (Open) | PAID
 *     channel?,             // DINE_IN | TAKEAWAY | DELIVERY | QR_GUEST
 *     tableId? | tableName?,
 *     customerId? | customerName?, guestsCount?, orderNote?,
 *     items: [ { itemId, qty, unitPricePaisa?, name?, note?, seatNo?,
 *                courseNo?, discountPaisa?, modifiers? } ],
 *     discountPaisa?, serviceChargePaisa?, serviceChargeWaived?,
 *     deliveryFeePaisa?, tipPaisa?,
 *     payments?: [ { method: CASH|CARD|JAZZCASH|EASYPAISA|RAAST,
 *                    amountPaisa, reference? } ],   // tenders[] also read
 *     createdAt?, paidAt?
 *   } ] }
 *   -> { ok, results: [ { uuid, cloudOrderId, cloudNumber, status,
 *                         duplicate, totalPaisa, taxPaisa,
 *                         serviceChargePaisa, error?, message? } ],
 *        created, updated, duplicates, rejected }
 *
 * Rules:
 * - Tenant/branch come from the enrolled agent station, never the body.
 * - One local UUID = one cloud order, forever. Re-sync returns the same
 *   cloud order; a confirmed PAID (or VOIDED/REFUNDED) order is never
 *   overwritten. HELD -> FIRED -> PAID progression of the SAME local
 *   order settles in place, journal posted exactly once on payment.
 * - Item unit prices are the offline snapshot the guest was billed at
 *   (research rule: an offline bill syncs at the price it was made);
 *   a missing price falls back to the current catalog price. Price
 *   variance vs today's catalog is audit-logged, never silently repriced.
 * - Tax and configured service charge follow the existing cloud rules
 *   (computeDualTax / isOrderTaxChargeable / configured service charge);
 *   a No-Tax tenant charges exactly 0 tax.
 * - Cash/manual-reference tenders only. Udhaar/gift-card/corporate need
 *   live balance checks and are rejected per-order, never fabricated.
 * - No KDS ticket and no KOT print job is created here: the kitchen was
 *   already served locally; re-firing on sync would double-cook.
 */

import type { RektrsDatabase } from '../seed.ts';
import type {
  JournalEntry,
  ModuleId,
  Order,
  OrderChannel,
  OrderItem,
  TenderLine,
  TenderMethod,
} from '../../src/types/rektrs.ts';
import { computeDualTax } from '../../src/utils/money.ts';
import { isOrderTaxChargeable } from './order-validation.ts';
import { resolveMenuItemBasePricePaisa } from './enterprise-ops.ts';
import { buildDefaultBusinessProfile } from './enterprise-suite.ts';

export const EDGE_IDEMPOTENCY_PREFIX = 'edge:';
export const EDGE_MAX_ORDERS_PER_BATCH = 200;
export const EDGE_MAX_ITEMS_PER_ORDER = 200;

export interface EdgeAgentIdentity {
  stationId: string;
  stationName: string;
  branchId: string;
}

export interface EdgeSyncDeps {
  tenantId: string;
  agent: EdgeAgentIdentity;
  isModuleActive: (moduleId: ModuleId) => boolean;
  /** Existing server rule; null = not configured for this channel. */
  configuredServiceChargePaisa: (netSubtotalPaisa: number, channel?: string | null) => number | null;
  /** Existing balanced-journal path (dual-posts into the GL engine). */
  addBalancedJournal: (
    ref: string,
    sourceModule: string,
    description: string,
    lines: JournalEntry['lines']
  ) => unknown;
  addAudit: (actor: string, role: string, action: string, detail: string, severity?: 'INFO' | 'WARNING' | 'CRITICAL') => void;
  depleteOrderInventory?: (items: OrderItem[], channel: OrderChannel, orderNumber: string, isOfflineReplay: boolean) => string[];
  postOrderRecipeCogsToGl?: (orderNumber: string, channel: string, items: OrderItem[]) => unknown;
  resolveFiscalStamp?: (seqLabel: string | number) => { fiscalInvoiceNo?: string; fiscalProvider?: string; fiscalModuleId?: ModuleId };
  enqueueFiscalSync?: (order: Order, moduleId?: ModuleId) => void;
  now?: () => Date;
}

export interface EdgeSyncAck {
  order: boolean;
  payment: boolean;
  stock: boolean;
  gl: boolean;
  normalized: boolean;
  complete: boolean;
}

export interface EdgeSyncResult {
  uuid: string;
  cloudOrderId: string | null;
  cloudNumber: string | null;
  status: string;
  duplicate: boolean;
  totalPaisa?: number;
  taxPaisa?: number;
  serviceChargePaisa?: number;
  revision?: number;
  conflict?: boolean;
  conflicts?: string[];
  ack?: EdgeSyncAck;
  error?: string;
  message?: string;
}

export interface EdgeSyncOutcome {
  results: EdgeSyncResult[];
  created: Order[];
  updated: Order[];
  duplicates: number;
  rejected: number;
}

type Raw = Record<string, unknown>;

const CHANNELS = new Set<string>(['DINE_IN', 'TAKEAWAY', 'DELIVERY', 'QR_GUEST', 'WEBSTORE']);
const OFFLINE_TENDERS = new Set<string>(['CASH', 'CARD', 'JAZZCASH', 'EASYPAISA', 'RAAST', 'MANUAL']);

function asRaw(v: unknown): Raw {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {};
}
function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}
function paisa(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
}
function validIso(v: unknown, now: Date): string | null {
  const s = str(v);
  if (!s) return null;
  const t = Date.parse(s);
  if (!Number.isFinite(t)) return null;
  // Clock skew guard: a local clock far in the future must not mint
  // future-dated sales; clamp to sync time.
  if (t > now.getTime() + 24 * 3600 * 1000) return now.toISOString();
  return new Date(t).toISOString();
}

export function edgeLocalUuid(input: Raw): string {
  return (
    str(input.uuid) ||
    str(input.localUuid) ||
    str(input.localOrderUuid) ||
    str(input.clientOrderId) ||
    str(input.localId) ||
    str(input.idempotencyKey) ||
    str(input.id)
  ).slice(0, 128);
}

function mapStatus(input: Raw, hasPayment: boolean): 'HELD' | 'FIRED' | 'PAID' {
  const raw = (str(input.status) || str(input.state) || str(input.mode)).toUpperCase();
  if (['PAID', 'PAY', 'SETTLED', 'COMPLETED', 'CLOSED'].includes(raw)) return 'PAID';
  if (['HELD', 'HOLD', 'PARKED', 'PARK'].includes(raw)) return hasPayment ? 'PAID' : 'HELD';
  if (['FIRED', 'FIRE', 'OPEN', 'ACTIVE', 'KOT'].includes(raw)) return hasPayment ? 'PAID' : 'FIRED';
  return hasPayment ? 'PAID' : 'FIRED';
}

interface ParsedTender { method: TenderMethod; amountPaisa: number; reference?: string }

function parseTenders(input: Raw): { tenders: ParsedTender[]; error?: string } {
  const rawList: unknown[] = Array.isArray(input.payments)
    ? input.payments
    : Array.isArray(input.tenders)
      ? input.tenders
      : input.payment && typeof input.payment === 'object'
        ? [input.payment]
        : input.cashPayment && typeof input.cashPayment === 'object'
          ? [input.cashPayment]
          : [];
  const tenders: ParsedTender[] = [];
  for (const entry of rawList) {
    const t = asRaw(entry);
    const method = (str(t.method) || 'CASH').toUpperCase();
    const amount = paisa(t.amountPaisa ?? t.amount);
    if (amount === null || amount <= 0) {
      return { tenders: [], error: 'INVALID_PAYMENT_AMOUNT' };
    }
    if (!OFFLINE_TENDERS.has(method)) {
      return { tenders: [], error: `OFFLINE_TENDER_NOT_SUPPORTED:${method}` };
    }
    // P07: offline sirf cash PAID banta hai. Card/digital bina
    // reference (saboot) ke sync par PAID nahi banta — order agent
    // par queued rehta hai, wajah saaf milti hai.
    if (method !== 'CASH' && !str(t.reference)) {
      return { tenders: [], error: `OFFLINE_REFERENCE_REQUIRED:${method}` };
    }
    tenders.push({
      // MANUAL = manual-reference digital payment recorded offline; it
      // settles through the digital clearing account like CARD, with the
      // reference preserved for reconciliation.
      method: (method === 'MANUAL' ? 'CARD' : method) as TenderMethod,
      amountPaisa: amount,
      reference: str(t.reference) || undefined,
    });
  }
  if (tenders.length === 0) {
    const cash = paisa(input.cashPaidPaisa ?? input.paidPaisa);
    if (cash !== null && cash > 0) tenders.push({ method: 'CASH', amountPaisa: cash });
  }
  return { tenders };
}

interface ParsedOrder {
  uuid: string;
  localNumber?: string;
  status: 'HELD' | 'FIRED' | 'PAID';
  channel: OrderChannel;
  tableId?: string;
  tableName?: string;
  customerId?: string;
  customerName?: string;
  guestsCount?: number;
  orderNote?: string;
  waiterName?: string;
  items: OrderItem[];
  subtotalPaisa: number;
  discountPaisa: number;
  serviceChargePaisa: number;
  taxPaisa: number;
  cashTaxPaisa: number;
  digitalTaxPaisa: number;
  taxRateLabel: string;
  tenderTaxAllocations: Order['tenderTaxAllocations'];
  deliveryFeePaisa: number;
  tipPaisa: number;
  totalPaisa: number;
  roundOffPaisa?: number;
  tenders: TenderLine[];
  paidSum: number;
  revision?: number;
  updatedAt?: string;
  createdAt: string;
  paidAt?: string;
  priceVariances: string[];
}

function parseOrder(
  db: RektrsDatabase,
  input: Raw,
  deps: EdgeSyncDeps,
  now: Date
): { ok: true; parsed: ParsedOrder } | { ok: false; uuid: string; error: string; message: string } {
  const uuid = edgeLocalUuid(input);
  const fail = (error: string, message: string) => ({ ok: false as const, uuid, error, message });
  if (!uuid) return fail('MISSING_LOCAL_UUID', 'Each local order needs its UUID.');

  const rawItems = Array.isArray(input.items) ? input.items : [];
  if (rawItems.length === 0) return fail('EMPTY_ORDER', 'Local order has no items.');
  if (rawItems.length > EDGE_MAX_ITEMS_PER_ORDER) {
    return fail('TOO_MANY_ITEMS', `Local order exceeds ${EDGE_MAX_ITEMS_PER_ORDER} item lines.`);
  }

  const { tenders: parsedTenders, error: tenderError } = parseTenders(input);
  if (tenderError) {
    return fail(
      tenderError.startsWith('OFFLINE_REFERENCE') ? 'OFFLINE_REFERENCE_REQUIRED'
        : tenderError.startsWith('OFFLINE_TENDER') ? 'OFFLINE_TENDER_NOT_SUPPORTED' : tenderError,
      tenderError.startsWith('OFFLINE_REFERENCE')
        ? 'Offline card/digital payment has no transaction reference, so it cannot settle as PAID. Add the reference on the cashier PC or take cash; the order stays queued.'
        : tenderError.startsWith('OFFLINE_TENDER')
        ? 'Only cash and manual-reference payments can sync from offline; udhaar/gift-card/corporate need a live balance check.'
        : 'Payment amount is invalid.'
    );
  }
  const status = mapStatus(input, parsedTenders.length > 0);

  const channelRaw = (str(input.channel) || str(input.orderType) || '').toUpperCase();
  const tableIdIn = str(input.tableId);
  const tableNameIn = str(input.tableName);
  const channel = (CHANNELS.has(channelRaw)
    ? channelRaw
    : tableIdIn || tableNameIn
      ? 'DINE_IN'
      : 'TAKEAWAY') as OrderChannel;

  const items: OrderItem[] = [];
  const priceVariances: string[] = [];
  let subtotalPaisa = 0;
  for (let idx = 0; idx < rawItems.length; idx++) {
    const line = asRaw(rawItems[idx]);
    const itemId = str(line.itemId) || str(line.menuItemId) || str(line.id);
    if (!itemId) return fail('MISSING_ITEM_ID', `Item line ${idx + 1} has no menu item id.`);
    const qty = Math.round(Number(line.qty ?? line.quantity) * 100) / 100;
    if (!Number.isFinite(qty) || qty <= 0 || qty > 500) {
      return fail('INVALID_QUANTITY', `Invalid quantity on item line ${idx + 1}.`);
    }
    const cat = db.catalog.find((c) => c.id === itemId);
    const snapshotPrice = paisa(line.unitPricePaisa ?? line.pricePaisa);
    let unitPricePaisa: number;
    if (snapshotPrice !== null) {
      if (snapshotPrice < 0) return fail('INVALID_ITEM_PRICE', `Negative price on item line ${idx + 1}.`);
      unitPricePaisa = snapshotPrice;
      if (cat) {
        const catalogPrice = resolveMenuItemBasePricePaisa({
          item: cat,
          branchName: db.branchName,
          happyHourActive: db.happyHourActive && deps.isModuleActive('M-05'),
        });
        const modifierSum = (Array.isArray(line.modifiers) ? line.modifiers : [])
          .reduce((s, m) => s + Math.max(0, paisa(asRaw(m).pricePaisa) || 0), 0);
        if (catalogPrice + modifierSum !== unitPricePaisa) {
          priceVariances.push(
            `${cat.name}: billed ${unitPricePaisa} paisa offline, catalog now ${catalogPrice + modifierSum} paisa`
          );
        }
      }
    } else if (cat) {
      const modifierSum = (Array.isArray(line.modifiers) ? line.modifiers : [])
        .reduce((s, m) => s + Math.max(0, paisa(asRaw(m).pricePaisa) || 0), 0);
      unitPricePaisa =
        resolveMenuItemBasePricePaisa({
          item: cat,
          branchName: db.branchName,
          happyHourActive: db.happyHourActive && deps.isModuleActive('M-05'),
        }) + modifierSum;
    } else {
      return fail('UNKNOWN_MENU_ITEM', `Menu item "${itemId}" is not in the catalog and carries no offline price snapshot.`);
    }
    const lineDiscount = Math.max(0, paisa(line.discountPaisa) || 0);
    if (lineDiscount > Math.round(unitPricePaisa * qty)) {
      return fail('INVALID_LINE_DISCOUNT', `Line discount exceeds line total on item line ${idx + 1}.`);
    }
    subtotalPaisa += Math.round(unitPricePaisa * qty) - lineDiscount;
    const courseNo = Number(line.courseNo);
    items.push({
      lineId: str(line.lineId) || `edge-${uuid}-${idx + 1}`,
      itemId,
      name: cat?.name || str(line.name) || itemId,
      urduName: cat?.urduName || str(line.urduName) || undefined,
      station: cat?.station || ((str(line.station) || 'Grill') as OrderItem['station']),
      prepMinutes: cat?.prepMinutes ?? Math.max(0, Math.round(Number(line.prepMinutes) || 0)),
      qty,
      unitPricePaisa,
      discountPaisa: lineDiscount,
      seatNo: Number(line.seatNo) > 0 ? Math.round(Number(line.seatNo)) : undefined,
      courseNo: courseNo === 2 || courseNo === 3 ? (courseNo as 2 | 3) : 1,
      note: str(line.note) || undefined,
      modifiers: (Array.isArray(line.modifiers) ? line.modifiers : []).map((m, mi) => {
        const mod = asRaw(m);
        return {
          groupId: str(mod.groupId) || `edge-mod-${mi + 1}`,
          optionId: str(mod.optionId) || `edge-opt-${mi + 1}`,
          label: str(mod.label) || 'Modifier',
          urduLabel: str(mod.urduLabel) || undefined,
          pricePaisa: Math.max(0, paisa(mod.pricePaisa) || 0),
        };
      }),
      comboItemIds: Array.isArray(line.comboItemIds)
        ? line.comboItemIds.map((v) => str(v)).filter(Boolean)
        : undefined,
    });
  }

  const discountPaisa = Math.min(subtotalPaisa, Math.max(0, paisa(input.discountPaisa) || 0));
  if (subtotalPaisa > 0 && discountPaisa > Math.round(subtotalPaisa * 0.2)) {
    // Historical offline discount is recorded as billed, but flagged:
    // the cloud path would have demanded Manager authorization.
    priceVariances.push(
      `offline discount ${discountPaisa} paisa exceeds 20% of subtotal ${subtotalPaisa} paisa`
    );
  }
  const netSubtotal = Math.max(0, subtotalPaisa - discountPaisa);
  const configuredSvc = deps.configuredServiceChargePaisa(netSubtotal, channel);
  const serviceChargePaisa =
    netSubtotal === 0 || input.serviceChargeWaived === true
      ? 0
      : configuredSvc !== null
        ? configuredSvc
        : Math.min(netSubtotal, Math.max(0, paisa(input.serviceChargePaisa) || 0));
  const deliveryFeePaisa = Math.max(0, paisa(input.deliveryFeePaisa) || 0);
  const tipPaisa = Math.max(0, paisa(input.tipPaisa) || 0);

  // Tax: identical rule set to the cloud order/pay paths. No configured
  // tax (No-Tax business) => exactly 0, whatever the local snapshot said.
  const zatcaEnabled = deps.isModuleActive('P-09');
  const dualTaxEnabled = deps.isModuleActive('P-01') || deps.isModuleActive('P-02') || deps.isModuleActive('P-03');
  const taxCfg = db.taxConfig || { cashTaxBps: 0, digitalTaxBps: 0, dualTaxEnabled: false, taxAuthority: 'NONE' };
  const profile = db.enterpriseProfile || buildDefaultBusinessProfile(db.branchName);
  const taxChargeable = isOrderTaxChargeable({ taxConfig: taxCfg, profile, dualTaxEnabled, zatcaEnabled });
  const flatVatBps =
    profile.taxMode === 'VAT_FLAT'
      ? Math.round(Math.max(0, Math.min(30, Number(profile.flatTaxRatePct ?? 15))) * 100)
      : null;
  const tenderLines: TenderLine[] = parsedTenders.map((t, i) => ({
    id: `edge-tender-${uuid}-${i + 1}`,
    method: t.method,
    amountPaisa: t.amountPaisa,
    reference: t.reference,
  }));
  const tax = computeDualTax(
    netSubtotal,
    tenderLines,
    dualTaxEnabled && taxChargeable,
    zatcaEnabled && taxChargeable,
    false,
    {
      cashTaxBps: flatVatBps !== null ? flatVatBps : taxCfg.cashTaxBps,
      digitalTaxBps: flatVatBps !== null ? flatVatBps : taxCfg.digitalTaxBps,
    }
  );
  const taxPaisa = taxChargeable ? tax.taxPaisa : 0;
  const rawTotalPaisa = netSubtotal + taxPaisa + serviceChargePaisa + deliveryFeePaisa + tipPaisa;
  const totalPaisa = Math.round(rawTotalPaisa / 100) * 100; // bill round figure
  const roundOffPaisa = totalPaisa - rawTotalPaisa;
  const paidSum = tenderLines.reduce((s, t) => s + t.amountPaisa, 0);

  if (status === 'PAID') {
    if (totalPaisa > 0 && tenderLines.length === 0) {
      return fail('PAYMENT_REQUIRED', 'A paid local order must carry its cash/manual payment; refusing to fabricate a settlement.');
    }
    if (paidSum < totalPaisa) {
      return fail(
        'UNDERPAID',
        `Payment ${paidSum} paisa is below the cloud-computed total ${totalPaisa} paisa (tax/service rules applied). Order stays queued on the agent.`
      );
    }
  }

  const tbl =
    (tableIdIn && db.tables.find((t) => t.id === tableIdIn)) ||
    (tableNameIn &&
      db.tables.find((t) => t.name.trim().toLowerCase() === tableNameIn.toLowerCase())) ||
    undefined;
  const customerIdIn = str(input.customerId);
  const cust = customerIdIn ? db.customers.find((c) => c.id === customerIdIn) : undefined;

  return {
    ok: true,
    parsed: {
      uuid,
      localNumber: str(input.localNumber) || str(input.offNumber) || str(input.localOrderNumber) || undefined,
      status,
      channel,
      tableId: tbl?.id,
      tableName: tbl?.name || tableNameIn || undefined,
      customerId: cust?.id,
      customerName: cust?.name || str(input.customerName) || undefined,
      guestsCount: Number(input.guestsCount) > 0 ? Math.round(Number(input.guestsCount)) : undefined,
      orderNote: str(input.orderNote) || str(input.note) || undefined,
      waiterName: str(input.waiterName) || undefined,
      items,
      subtotalPaisa,
      discountPaisa,
      serviceChargePaisa,
      taxPaisa,
      cashTaxPaisa: taxChargeable ? tax.cashTaxPaisa : 0,
      digitalTaxPaisa: taxChargeable ? tax.digitalTaxPaisa : 0,
      taxRateLabel: taxChargeable ? tax.taxRateLabel : '',
      tenderTaxAllocations: taxChargeable ? tax.allocations : [],
      deliveryFeePaisa,
      tipPaisa,
      totalPaisa,
      roundOffPaisa: roundOffPaisa || undefined,
      tenders: tenderLines.map((t, idx) => {
        const alloc = tax.allocations.find((a) => a.tenderLineId === t.id) || tax.allocations[idx];
        return alloc && taxChargeable
          ? { ...t, taxRateBps: alloc.taxRateBps, taxableBasePaisa: alloc.taxableBasePaisa, taxPaisa: alloc.taxPaisa, taxLiabilityAccount: alloc.taxLiabilityAccount }
          : t;
      }),
      paidSum,
      revision: (() => {
        const raw = Number(input.revision ?? input.syncRevision ?? input.version);
        if (Number.isFinite(raw) && raw > 0) return Math.round(raw);
        const upd = Date.parse(str(input.updatedAt));
        return Number.isFinite(upd) ? upd : undefined;
      })(),
      updatedAt: validIso(input.updatedAt, now) || undefined,
      createdAt: validIso(input.createdAt ?? input.placedAt, now) || now.toISOString(),
      paidAt: validIso(input.paidAt, now) || undefined,
      priceVariances,
    },
  };
}

type EdgeOrder = Order & {
  edgeUuid?: string;
  edgeLocalUuid?: string;
  waiterName?: string;
  edgeLocalNumber?: string;
  edgeStationId?: string;
  edgeSyncedAt?: string;
  edgeDepletedQty?: Record<string, number>;
  appliedOpUuids?: string[];
  edgeRevision?: number;
  edgeConflicts?: Array<{ uuid: string; at: string; detail: string; resolved?: boolean }>;
};

function findExisting(db: RektrsDatabase, uuid: string): EdgeOrder | undefined {
  // The local UUID IS the cloud idempotency key (web merge contract: a
  // synced order drops out of the local Held/Open list by this key).
  return db.orders.find(
    (o) =>
      o.idempotencyKey === uuid ||
      o.idempotencyKey === `${EDGE_IDEMPOTENCY_PREFIX}${uuid}` ||
      (o as EdgeOrder).edgeUuid === uuid ||
      (o as EdgeOrder).edgeLocalUuid === uuid ||
      ((o as EdgeOrder).appliedOpUuids || []).includes(uuid)
  ) as EdgeOrder | undefined;
}

function ackProof(db: RektrsDatabase, order: EdgeOrder): EdgeSyncAck {
  const paidSum = (order.tenders || []).reduce((sum, t) => sum + t.amountPaisa, 0);
  const payment = order.status !== 'PAID' || order.totalPaisa === 0 || paidSum >= order.totalPaisa;
  const depleted = order.edgeDepletedQty || {};
  const stock =
    order.status === 'HELD' ||
    order.items.every((it) => (depleted[it.itemId] || 0) >= it.qty);
  const gl =
    order.status !== 'PAID' ||
    order.totalPaisa === 0 ||
    db.journals.some((j) => j.ref === `ORD-${order.orderNumber}`);
  return { order: true, payment, stock, gl, normalized: false, complete: false };
}

function resultFor(
  db: RektrsDatabase,
  order: Order,
  uuid: string,
  duplicate: boolean,
  extra?: Partial<EdgeSyncResult>
): EdgeSyncResult {
  return {
    uuid,
    cloudOrderId: order.id,
    cloudNumber: order.orderNumber,
    status: order.status,
    duplicate,
    totalPaisa: order.totalPaisa,
    taxPaisa: order.taxPaisa,
    serviceChargePaisa: order.serviceChargePaisa || 0,
    revision: (order as EdgeOrder).edgeRevision,
    ack: ackProof(db, order as EdgeOrder),
    ...extra,
  };
}

const lineKey = (it: OrderItem) =>
  [
    it.itemId,
    it.courseNo || 1,
    it.seatNo || 0,
    it.note || '',
    it.unitPricePaisa,
    (it.modifiers || []).map((m) => `${m.groupId}:${m.optionId}`).sort().join(','),
  ].join('|');

/**
 * P01 merge (owner contract 2026-12-19): replace nahi, merge.
 * - snapshot (same local order progressing): union of cloud + edge lines,
 *   qty = max; a line only on one side is kept, never silently dropped.
 *   Qty decrease / cloud-only line = conflict note for the manager queue.
 * - append (add-on delta onto the table's open bill): qty sums.
 */
function mergeItems(
  existing: OrderItem[],
  incoming: OrderItem[],
  mode: 'snapshot' | 'append'
): { items: OrderItem[]; conflicts: string[] } {
  const conflicts: string[] = [];
  const merged = existing.map((it) => ({ ...it }));
  const byKey = new Map<string, OrderItem>();
  for (const it of merged) byKey.set(lineKey(it), it);
  const incomingKeys = new Set<string>();
  for (const inc of incoming) {
    const k = lineKey(inc);
    incomingKeys.add(k);
    const ex = byKey.get(k);
    if (!ex) {
      const copy = { ...inc };
      merged.push(copy);
      byKey.set(k, copy);
      continue;
    }
    if (mode === 'append') {
      ex.qty = Math.round((ex.qty + inc.qty) * 100) / 100;
    } else if (inc.qty > ex.qty) {
      ex.qty = inc.qty;
    } else if (inc.qty < ex.qty) {
      conflicts.push(
        `${inc.name}: offline qty ${inc.qty} cloud qty ${ex.qty} se kam hai — cloud qty rakhi, manager check kare.`
      );
    }
  }
  if (mode === 'snapshot') {
    for (const ex of existing) {
      if (!incomingKeys.has(lineKey(ex))) {
        conflicts.push(
          `${ex.name}: sirf cloud bill par hai, offline snapshot mein nahi — item rakha gaya, manager check kare.`
        );
      }
    }
  }
  return { items: merged, conflicts };
}

function recordConflicts(order: EdgeOrder, uuid: string, conflicts: string[], deps: EdgeSyncDeps, now: Date): void {
  if (conflicts.length === 0) return;
  order.edgeConflicts = [
    ...(order.edgeConflicts || []),
    ...conflicts.map((detail) => ({ uuid, at: now.toISOString(), detail })),
  ].slice(-50);
  for (const detail of conflicts) {
    deps.addAudit(
      deps.agent.stationName,
      'EDGE_AGENT',
      'EDGE_SYNC_CONFLICT',
      `Order ${order.orderNumber}: ${detail}`,
      'WARNING'
    );
  }
}

/** Deplete only the quantity delta not yet depleted for this order. */
function depleteDelta(db: RektrsDatabase, order: EdgeOrder, deps: EdgeSyncDeps): void {
  if (!deps.depleteOrderInventory) return;
  const already = order.edgeDepletedQty || {};
  const deltaItems: OrderItem[] = [];
  const next: Record<string, number> = { ...already };
  for (const item of order.items) {
    const prev = already[item.itemId] || 0;
    const delta = Math.round((item.qty - prev) * 100) / 100;
    if (delta > 0) deltaItems.push({ ...item, qty: delta });
    next[item.itemId] = Math.max(prev, item.qty);
  }
  if (deltaItems.length > 0) {
    deps.depleteOrderInventory(deltaItems, order.channel, order.orderNumber, true);
  }
  order.edgeDepletedQty = next;
  void db;
}

/**
 * Apply a parsed edge order onto a cloud order by MERGE, never replace
 * (P01). Totals recompute from the merged lines with the same tax /
 * service rules as parseOrder; a No-Tax tenant stays exactly 0.
 * Returns conflict notes for the manager queue.
 */
function applyParsed(
  db: RektrsDatabase,
  order: EdgeOrder,
  p: ParsedOrder,
  deps: EdgeSyncDeps,
  now: Date,
  mode: 'snapshot' | 'append' | 'new' = 'snapshot'
): string[] {
  const prevSubtotal = order.subtotalPaisa || 0;
  const prevDiscount = order.discountPaisa || 0;
  const prevService = order.serviceChargePaisa || 0;
  const { items, conflicts } =
    mode === 'new'
      ? { items: p.items, conflicts: [] as string[] }
      : mergeItems(order.items || [], p.items, mode);

  order.channel = p.channel;
  order.tableId = p.tableId || order.tableId;
  order.tableName = p.tableName || order.tableName;
  order.customerId = p.customerId || order.customerId;
  order.customerName = p.customerName || order.customerName;
  order.guestsCount = p.guestsCount || order.guestsCount;
  order.orderNote = p.orderNote || order.orderNote;
  order.waiterName = p.waiterName || order.waiterName;
  order.items = items;
  order.subtotalPaisa = items.reduce(
    (sum, it) => sum + Math.round(it.unitPricePaisa * it.qty) - (it.discountPaisa || 0),
    0
  );
  order.discountPaisa = Math.min(
    order.subtotalPaisa,
    mode === 'append' ? prevDiscount : Math.max(prevDiscount, p.discountPaisa)
  );
  const netSubtotal = Math.max(0, order.subtotalPaisa - order.discountPaisa);
  const configuredSvc = deps.configuredServiceChargePaisa(netSubtotal, p.channel);
  const prevNet = Math.max(0, prevSubtotal - prevDiscount);
  order.serviceChargePaisa =
    netSubtotal === 0
      ? undefined
      : configuredSvc !== null
        ? configuredSvc || undefined
        : mode === 'new'
          ? p.serviceChargePaisa || undefined
          : prevNet > 0 && prevService > 0
            ? Math.round((netSubtotal * prevService) / prevNet) || undefined
            : p.serviceChargePaisa || undefined;

  const zatcaEnabled = deps.isModuleActive('P-09');
  const dualTaxEnabled = deps.isModuleActive('P-01') || deps.isModuleActive('P-02') || deps.isModuleActive('P-03');
  const taxCfg = db.taxConfig || { cashTaxBps: 0, digitalTaxBps: 0, dualTaxEnabled: false, taxAuthority: 'NONE' };
  const profile = db.enterpriseProfile || buildDefaultBusinessProfile(db.branchName);
  const taxChargeable = isOrderTaxChargeable({ taxConfig: taxCfg, profile, dualTaxEnabled, zatcaEnabled });
  const flatVatBps =
    profile.taxMode === 'VAT_FLAT'
      ? Math.round(Math.max(0, Math.min(30, Number(profile.flatTaxRatePct ?? 15))) * 100)
      : null;
  const tax = computeDualTax(
    netSubtotal,
    p.tenders,
    dualTaxEnabled && taxChargeable,
    zatcaEnabled && taxChargeable,
    false,
    {
      cashTaxBps: flatVatBps !== null ? flatVatBps : taxCfg.cashTaxBps,
      digitalTaxBps: flatVatBps !== null ? flatVatBps : taxCfg.digitalTaxBps,
    }
  );
  order.taxPaisa = taxChargeable ? tax.taxPaisa : 0;
  order.cashTaxPaisa = taxChargeable ? tax.cashTaxPaisa : 0;
  order.digitalTaxPaisa = taxChargeable ? tax.digitalTaxPaisa : 0;
  order.tenderTaxAllocations = taxChargeable ? tax.allocations : [];
  order.taxRateLabel = taxChargeable ? tax.taxRateLabel : '';
  order.deliveryFeePaisa = Math.max(order.deliveryFeePaisa || 0, p.deliveryFeePaisa);
  order.tipPaisa = Math.max(order.tipPaisa || 0, p.tipPaisa);
  const rawTotal =
    netSubtotal + order.taxPaisa + (order.serviceChargePaisa || 0) + order.deliveryFeePaisa + order.tipPaisa;
  order.totalPaisa = Math.round(rawTotal / 100) * 100;
  order.roundOffPaisa = order.totalPaisa - rawTotal || undefined;

  // Keep the parsed snapshot in step with the merged bill so settlePaid
  // journals the merged total, never the pre-merge offline total.
  p.items = items;
  p.subtotalPaisa = order.subtotalPaisa;
  p.discountPaisa = order.discountPaisa;
  p.serviceChargePaisa = order.serviceChargePaisa || 0;
  p.taxPaisa = order.taxPaisa;
  p.cashTaxPaisa = order.cashTaxPaisa;
  p.digitalTaxPaisa = order.digitalTaxPaisa;
  p.taxRateLabel = order.taxRateLabel;
  p.deliveryFeePaisa = order.deliveryFeePaisa;
  p.tipPaisa = order.tipPaisa;
  p.totalPaisa = order.totalPaisa;
  p.roundOffPaisa = order.roundOffPaisa;

  if (mode !== 'append') {
    order.edgeUuid = p.uuid;
    order.edgeLocalUuid = p.uuid;
  }
  order.appliedOpUuids = Array.from(new Set([...(order.appliedOpUuids || []), p.uuid])).slice(-100);
  if (p.revision) order.edgeRevision = Math.max(order.edgeRevision || 0, p.revision);
  order.edgeLocalNumber = p.localNumber || order.edgeLocalNumber;
  order.edgeStationId = deps.agent.stationId;
  order.edgeSyncedAt = now.toISOString();
  recordConflicts(order, p.uuid, conflicts, deps, now);
  return conflicts;
}

function settlePaid(db: RektrsDatabase, order: EdgeOrder, p: ParsedOrder, deps: EdgeSyncDeps, now: Date): void {
  order.tenders = p.tenders;
  // P07: reference wala offline digital settle hota hai lekin
  // reconcile pending rehta hai jab tak bank/wallet se milan na ho.
  if (p.tenders.some((t) => t.method !== 'CASH')) {
    order.paymentReconcileState = 'PENDING_RECONCILE';
  }
  order.changeDuePaisa = Math.max(0, p.paidSum - p.totalPaisa);
  order.status = 'PAID';
  order.paidAt = p.paidAt || now.toISOString();

  const fiscal = deps.resolveFiscalStamp
    ? deps.resolveFiscalStamp(order.orderNumber.replace('#', ''))
    : {};
  order.fiscalInvoiceNo = fiscal.fiscalInvoiceNo;
  order.fiscalProvider = fiscal.fiscalProvider;
  deps.enqueueFiscalSync?.(order, fiscal.fiscalModuleId);

  depleteDelta(db, order, deps);

  if (order.tableId) {
    const tbl = db.tables.find((t) => t.id === order.tableId);
    if (tbl && tbl.activeOrderId === order.id) {
      tbl.status = 'FREE';
      tbl.activeOrderId = undefined;
      tbl.billPaisa = undefined;
      tbl.guestsCount = undefined;
      tbl.occupiedSeatNos = undefined;
      tbl.seatedMinutes = undefined;
      tbl.qrApprovalPending = false;
    }
  }

  // Journal exactly once, same lines as the cloud pay-held path. The ref
  // check is the belt on top of the PAID-transition guard: a partial
  // earlier attempt that already posted can never post again.
  const journalRef = `ORD-${order.orderNumber}`;
  if (p.totalPaisa > 0 && !db.journals.some((j) => j.ref === journalRef)) {
    const lines: JournalEntry['lines'] = [];
    let remaining = p.totalPaisa;
    for (const t of p.tenders) {
      const applied = Math.min(t.amountPaisa, remaining);
      if (applied <= 0) continue;
      remaining -= applied;
      if (t.method === 'CASH') {
        lines.push({ accountCode: '1001', accountName: 'Cash in Till Drawer', debitPaisa: applied, creditPaisa: 0 });
      } else {
        lines.push({ accountCode: '1020', accountName: `${t.method} Clearing`, debitPaisa: applied, creditPaisa: 0 });
      }
    }
    const netSubtotal = Math.max(0, p.subtotalPaisa - p.discountPaisa);
    lines.push({
      accountCode: '4001',
      accountName: 'Food & Beverage Revenue',
      debitPaisa: 0,
      creditPaisa: netSubtotal + p.serviceChargePaisa + p.deliveryFeePaisa + p.tipPaisa,
    });
    if (deps.isModuleActive('P-09') && p.taxPaisa > 0) {
      lines.push({ accountCode: '2201', accountName: 'ZATCA Output Tax Payable', debitPaisa: 0, creditPaisa: p.taxPaisa });
    } else {
      if (p.cashTaxPaisa > 0) {
        lines.push({ accountCode: '2210-CASH', accountName: 'Output Tax Payable (Cash)', debitPaisa: 0, creditPaisa: p.cashTaxPaisa });
      }
      if (p.digitalTaxPaisa > 0) {
        lines.push({ accountCode: '2210-DIGITAL', accountName: 'Output Tax Payable (Digital)', debitPaisa: 0, creditPaisa: p.digitalTaxPaisa });
      }
    }
    deps.addBalancedJournal(
      journalRef,
      'Core POS Settlement',
      `Settled ${order.orderNumber} via Edge Hub sync${p.localNumber ? ` (local ${p.localNumber})` : ''} (${p.taxRateLabel})`,
      lines
    );
  }
  deps.postOrderRecipeCogsToGl?.(order.orderNumber, order.channel, order.items);
}

function occupyTable(db: RektrsDatabase, order: EdgeOrder, deps: EdgeSyncDeps): void {
  if (!order.tableId) return;
  const tbl = db.tables.find((t) => t.id === order.tableId);
  if (!tbl) return;
  if (tbl.activeOrderId && tbl.activeOrderId !== order.id && tbl.status !== 'FREE') {
    // Another live order owns the table in the cloud; the synced order
    // still lands in Held/Open, but the table is never stolen.
    deps.addAudit(
      deps.agent.stationName,
      'EDGE_AGENT',
      'EDGE_SYNC_TABLE_CONFLICT',
      `Synced order ${order.orderNumber} is for table ${tbl.name}, which already has open order ${tbl.activeOrderId}; table left untouched.`,
      'WARNING'
    );
    return;
  }
  tbl.status = 'OCCUPIED';
  tbl.activeOrderId = order.id;
  tbl.billPaisa = order.totalPaisa;
  if (order.guestsCount) tbl.guestsCount = order.guestsCount;
}

/**
 * Sync one batch of local orders into the tenant state. Pure with respect
 * to persistence: the caller saves the tenant snapshot (and records the
 * normalized transaction) under the tenant lock.
 */
export function syncEdgeOrders(
  db: RektrsDatabase,
  inputs: unknown[],
  deps: EdgeSyncDeps
): EdgeSyncOutcome {
  const now = deps.now ? deps.now() : new Date();
  const outcome: EdgeSyncOutcome = { results: [], created: [], updated: [], duplicates: 0, rejected: 0 };

  for (const rawInput of inputs) {
    const input = asRaw(rawInput);
    const uuid = edgeLocalUuid(input);
    const existing = uuid ? findExisting(db, uuid) : undefined;

    // Confirmed orders are immutable: return as-is, never overwrite,
    // never re-post. This is the idempotent re-sync path.
    if (existing && (existing.status === 'PAID' || existing.status === 'VOIDED' || existing.status === 'REFUNDED')) {
      outcome.duplicates += 1;
      outcome.results.push(resultFor(db, existing, uuid, true));
      continue;
    }

    const parsedRes = parseOrder(db, input, deps, now);
    if (!parsedRes.ok) {
      outcome.rejected += 1;
      outcome.results.push({
        uuid: parsedRes.uuid || uuid,
        cloudOrderId: existing?.id ?? null,
        cloudNumber: existing?.orderNumber ?? null,
        status: existing?.status ?? 'REJECTED',
        duplicate: Boolean(existing),
        error: parsedRes.error,
        message: parsedRes.message,
      });
      continue;
    }
    const p = parsedRes.parsed;
    for (const variance of p.priceVariances) {
      deps.addAudit(deps.agent.stationName, 'EDGE_AGENT', 'EDGE_SYNC_PRICE_VARIANCE', `${p.localNumber || p.uuid}: ${variance}. Offline billed price kept.`, 'WARNING');
    }

    if (existing) {
      // Operation UUID already applied to a DIFFERENT bill (waiter add-on
      // that reached cloud, then timed out and fell back to Edge): the
      // delta is already on that bill — duplicate, never append twice.
      const isOwnOrder =
        existing.idempotencyKey === uuid ||
        existing.idempotencyKey === `${EDGE_IDEMPOTENCY_PREFIX}${uuid}` ||
        existing.edgeUuid === uuid ||
        existing.edgeLocalUuid === uuid;
      if (!isOwnOrder) {
        outcome.duplicates += 1;
        outcome.results.push(resultFor(db, existing, uuid, true));
        continue;
      }
      // Version check (P01): an older snapshot never overwrites a newer
      // synced state. It is already superseded, so ack it as duplicate.
      if (p.revision && existing.edgeRevision && p.revision < existing.edgeRevision) {
        outcome.duplicates += 1;
        outcome.results.push(
          resultFor(db, existing, uuid, true, {
            conflict: true,
            conflicts: [`Stale offline revision ${p.revision} ignored; cloud revision ${existing.edgeRevision} is newer.`],
          })
        );
        continue;
      }
      // Same local order progressing (HELD -> FIRED -> PAID) or an exact
      // re-sync of an open order. No downgrade of a fired order.
      const rank = { HELD: 1, FIRED: 2, PAID: 3 } as const;
      const existingRank = existing.status === 'HELD' ? 1 : 2;
      if (rank[p.status] < existingRank) {
        outcome.duplicates += 1;
        outcome.results.push(resultFor(db, existing, uuid, true));
        continue;
      }
      const beforeTotal = existing.totalPaisa;
      const beforeItems = JSON.stringify(existing.items.map((it) => [lineKey(it), it.qty]));
      const conflicts = applyParsed(db, existing, p, deps, now, 'snapshot');
      // Merged bill exceeds the offline payment: do NOT settle short.
      // Bill stays open, conflict queue + ack incomplete, local copy kept.
      if (p.status === 'PAID' && p.paidSum < existing.totalPaisa) {
        const detail = `Merged total ${existing.totalPaisa} paisa offline payment ${p.paidSum} paisa se zyada hai — bill open rakha, manager reconcile kare.`;
        recordConflicts(existing, uuid, [detail], deps, now);
        existing.status = 'FIRED';
        depleteDelta(db, existing, deps);
        occupyTable(db, existing, deps);
        outcome.updated.push(existing);
        outcome.results.push(
          resultFor(db, existing, uuid, false, {
            conflict: true,
            conflicts: [...conflicts, detail],
            error: 'SYNC_CONFLICT',
            message: detail,
          })
        );
        continue;
      }
      if (p.status === 'PAID') {
        settlePaid(db, existing, p, deps, now);
      } else {
        existing.status = p.status;
        if (p.status === 'FIRED') depleteDelta(db, existing, deps);
        occupyTable(db, existing, deps);
      }
      const changed =
        rank[p.status] > existingRank ||
        beforeTotal !== existing.totalPaisa ||
        beforeItems !== JSON.stringify(existing.items.map((it) => [lineKey(it), it.qty])) ||
        conflicts.length > 0;
      if (changed) {
        outcome.updated.push(existing);
        deps.addAudit(
          deps.agent.stationName,
          'EDGE_AGENT',
          'EDGE_ORDER_SYNC_UPDATED',
          `Local order ${p.localNumber || p.uuid} synced as ${existing.orderNumber} (${existing.status}, Rs ${(existing.totalPaisa / 100).toFixed(2)}).`
        );
      } else {
        outcome.duplicates += 1;
      }
      outcome.results.push(
        resultFor(db, existing, uuid, !changed, {
          conflict: conflicts.length > 0,
          conflicts: conflicts.length ? conflicts : undefined,
        })
      );
      continue;
    }

    // Ek table, ek bill (owner 2026-12-18): table par open bill ho to
    // offline sync usi bill par lage, same order number, duplicate nahi.
    const openForTable = p.tableId
      ? db.orders.find((o) => o.tableId === p.tableId && (o.status === 'HELD' || o.status === 'FIRED'))
      : undefined;
    if (openForTable) {
      // Add-on delta onto the table's open bill: APPEND merge (qty sums),
      // never replace the cloud bill with only the offline delta (P01).
      const conflicts = applyParsed(db, openForTable as EdgeOrder, p, deps, now, 'append');
      if (p.status === 'PAID' && p.paidSum < openForTable.totalPaisa) {
        const detail = `Merged total ${openForTable.totalPaisa} paisa offline payment ${p.paidSum} paisa se zyada hai — bill open rakha, manager reconcile kare.`;
        recordConflicts(openForTable as EdgeOrder, uuid, [detail], deps, now);
        if (openForTable.status !== 'FIRED') openForTable.status = 'FIRED';
        depleteDelta(db, openForTable as EdgeOrder, deps);
        occupyTable(db, openForTable as EdgeOrder, deps);
        outcome.updated.push(openForTable);
        outcome.results.push(
          resultFor(db, openForTable, uuid, false, {
            conflict: true,
            conflicts: [...conflicts, detail],
            error: 'SYNC_CONFLICT',
            message: detail,
          })
        );
        continue;
      }
      if (p.status === 'PAID') {
        settlePaid(db, openForTable as EdgeOrder, p, deps, now);
      } else {
        if (openForTable.status !== 'FIRED') openForTable.status = p.status;
        if (p.status === 'FIRED') depleteDelta(db, openForTable as EdgeOrder, deps);
        occupyTable(db, openForTable as EdgeOrder, deps);
      }
      outcome.updated.push(openForTable);
      deps.addAudit(deps.agent.stationName, 'EDGE_AGENT', 'EDGE_SYNC_SAME_TABLE_BILL',
        `Local order ${p.localNumber || p.uuid} table ke open bill ${openForTable.orderNumber} par merge laga, duplicate nahi bana.`);
      outcome.results.push(
        resultFor(db, openForTable, uuid, false, {
          conflict: conflicts.length > 0,
          conflicts: conflicts.length ? conflicts : undefined,
        })
      );
      continue;
    }

    // New cloud order with a real cloud number.
    let seq = Math.max(1, Math.round(Number(db.nextOrderSeq) || 1));
    while (db.orders.some((o) => o.id === `ord-${seq}`)) seq += 1;
    db.nextOrderSeq = seq + 1;
    const order: EdgeOrder = {
      id: `ord-${seq}`,
      orderNumber: `#${seq}`,
      idempotencyKey: p.uuid,
      shiftId: db.currentShift?.status === 'OPEN' ? db.currentShift.id : str(input.shiftId) || str(input.localShiftId) || db.currentShift?.id || 'EDGE-OFFLINE',
      channel: p.channel,
      deliveryFeePaisa: p.deliveryFeePaisa,
      status: p.status,
      items: p.items,
      subtotalPaisa: p.subtotalPaisa,
      discountPaisa: p.discountPaisa,
      taxPaisa: p.taxPaisa,
      taxRateLabel: p.taxRateLabel,
      tipPaisa: p.tipPaisa,
      totalPaisa: p.totalPaisa,
      tenders: [],
      changeDuePaisa: 0,
      createdAt: p.createdAt,
    };
    applyParsed(db, order, p, deps, now, 'new');
    db.orders.unshift(order);
    if (p.status === 'PAID') {
      settlePaid(db, order, p, deps, now);
    } else if (p.status === 'FIRED') {
      depleteDelta(db, order, deps);
      occupyTable(db, order, deps);
    } else {
      occupyTable(db, order, deps);
    }
    outcome.created.push(order);
    deps.addAudit(
      deps.agent.stationName,
      'EDGE_AGENT',
      'EDGE_ORDER_SYNCED',
      `Local order ${p.localNumber || p.uuid} synced as ${order.orderNumber} (${order.status}, Rs ${(order.totalPaisa / 100).toFixed(2)}${p.status === 'PAID' ? `, paid ${p.tenders.map((t) => t.method).join('+')}` : ''}).`
    );
    outcome.results.push(resultFor(db, order, uuid, false));
  }

  return outcome;
}

/**
 * Menu/settings snapshot the agent caches for offline work. Secrets are
 * never included (no table PINs, no staff data, no credentials).
 */
export function buildEdgeMenuSnapshot(
  db: RektrsDatabase,
  deps: {
    tenantId: string;
    agent: EdgeAgentIdentity;
    isModuleActive: (moduleId: ModuleId) => boolean;
    businessProfile: {
      serviceChargeEnabled?: boolean;
      serviceChargeBps?: number;
      serviceChargeApplyDineIn?: boolean;
      serviceChargeApplyTakeaway?: boolean;
      serviceChargeApplyDelivery?: boolean;
    };
    now?: () => Date;
  }
) {
  const now = deps.now ? deps.now() : new Date();
  const zatcaEnabled = deps.isModuleActive('P-09');
  const dualTaxEnabled = deps.isModuleActive('P-01') || deps.isModuleActive('P-02') || deps.isModuleActive('P-03');
  const taxCfg = db.taxConfig || { cashTaxBps: 0, digitalTaxBps: 0, dualTaxEnabled: false, taxAuthority: 'NONE' };
  const profile = db.enterpriseProfile || buildDefaultBusinessProfile(db.branchName);
  const taxChargeable = isOrderTaxChargeable({ taxConfig: taxCfg, profile, dualTaxEnabled, zatcaEnabled });
  const bp = deps.businessProfile || {};
  const serviceChargeBps = bp.serviceChargeEnabled === true
    ? Math.max(0, Math.min(3000, Math.round(Number(bp.serviceChargeBps ?? 1000))))
    : 0;
  const serviceChargeApplyTo: string[] = [];
  if (serviceChargeBps > 0) {
    if (bp.serviceChargeApplyDineIn !== false) serviceChargeApplyTo.push('DINE_IN', 'QR_GUEST');
    if (bp.serviceChargeApplyTakeaway === true) serviceChargeApplyTo.push('TAKEAWAY', 'WEBSTORE');
    if (bp.serviceChargeApplyDelivery === true) serviceChargeApplyTo.push('DELIVERY');
  }
  const taxBps = taxChargeable
    ? profile.taxMode === 'VAT_FLAT'
      ? Math.round(Math.max(0, Math.min(30, Number(profile.flatTaxRatePct ?? 15))) * 100)
      : Math.max(0, Math.round(Number(taxCfg.cashTaxBps || 0)))
    : 0;
  return {
    tenantId: deps.tenantId,
    branchId: deps.agent.branchId,
    stationId: deps.agent.stationId,
    branchName: db.branchName,
    currency: db.currency,
    version: `cloud-${now.toISOString()}`,
    updatedAt: now.toISOString(),
    generatedAt: now.toISOString(),
    // Canonical agent contract (same shape web PUT sends): paisa items
    // below + bps rules. `settings` kept for older agents.
    rules: {
      serviceChargeBps,
      serviceChargeApplyTo,
      taxBps,
      taxConfigured: taxChargeable && taxBps > 0,
    },
    menuSections: (db.menuSections || []).map((s) => ({
      id: s.id,
      name: s.name,
      urduName: s.urduName,
      sortOrder: s.sortOrder,
      active: s.active,
      station: s.station,
    })),
    items: db.catalog.map((item) => ({
      id: item.id,
      code: item.code,
      name: item.name,
      urduName: item.urduName,
      category: item.category,
      pricePaisa: item.pricePaisa,
      happyHourPricePaisa: item.happyHourPricePaisa,
      priceLevels: item.priceLevels,
      station: item.station,
      prepMinutes: item.prepMinutes,
      soldOut86: item.soldOut86,
      isCombo: item.isCombo,
      modifierGroups: item.modifierGroups,
    })),
    tables: db.tables.map((t) => ({
      id: t.id,
      name: t.name,
      zone: t.zone,
      seats: t.seats,
      status: t.status,
      activeOrderId: t.activeOrderId,
    })),
    settings: {
      happyHourActive: Boolean(db.happyHourActive && deps.isModuleActive('M-05')),
      tax: {
        chargeable: taxChargeable,
        taxMode: profile.taxMode,
        taxRegistered: profile.taxRegistered,
        taxAuthority: taxChargeable ? taxCfg.taxAuthority : 'NONE',
        cashTaxBps: taxChargeable ? taxCfg.cashTaxBps : 0,
        digitalTaxBps: taxChargeable ? taxCfg.digitalTaxBps : 0,
        flatTaxRatePct: profile.taxMode === 'VAT_FLAT' ? profile.flatTaxRatePct : undefined,
        dualTaxEnabled: dualTaxEnabled && taxChargeable,
        zatcaEnabled: zatcaEnabled && taxChargeable,
      },
      serviceCharge: {
        enabled: bp.serviceChargeEnabled === true,
        bps: bp.serviceChargeEnabled === true ? Math.max(0, Math.min(3000, Math.round(Number(bp.serviceChargeBps ?? 1000)))) : 0,
        applyDineIn: bp.serviceChargeApplyDineIn !== false,
        applyTakeaway: bp.serviceChargeApplyTakeaway === true,
        applyDelivery: bp.serviceChargeApplyDelivery === true,
      },
    },
    shift: db.currentShift
      ? {
          id: db.currentShift.id,
          shiftNumber: db.currentShift.shiftNumber,
          status: db.currentShift.status,
          businessDate: db.currentShift.businessDate,
        }
      : null,
  };
}
