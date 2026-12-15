import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';

export type PaymentTermCode = 'COD' | 'NET_7' | 'NET_15' | 'NET_30';

export interface SupplierBid {
  id: string;
  vendorName: string;
  vendorPhone: string;
  unitRatePaisa: number;
  totalAmountPaisa: number;
  deliveryLeadDays: number;
  paymentTerms: PaymentTermCode;
  qualityRating: number; // 1..5
  score: number; // 0..100 weighted comparison score
  notes: string;
  submittedAt: string;
}

export interface SupplierRfq {
  id: string;
  rfqNumber: string;
  title: string;
  ingredientId: string;
  ingredientName: string;
  unit: string;
  requiredQty: number;
  targetUnitRatePaisa: number;
  deadlineDate: string;
  status: 'OPEN' | 'AWARDED' | 'CLOSED';
  awardedBidId?: string;
  awardedVendorName?: string;
  awardedUnitRatePaisa?: number;
  savingsPaisa: number;
  bids: SupplierBid[];
  createdAt: string;
  awardedAt?: string;
}

export interface AwardedRfqPoSummary {
  id: string;
  poNumber: string;
  rfqNumber: string;
  vendorName: string;
  ingredientName: string;
  qty: number;
  unit: string;
  unitRatePaisa: number;
  subtotalPaisa: number;
  taxPaisa: number;
  totalPaisa: number;
  taxMode: string;
  paymentTerms: PaymentTermCode;
  createdAt: string;
}

export interface TenantSupplierRfqState {
  rfqs: SupplierRfq[];
  awardedPos: AwardedRfqPoSummary[];
}

const tenantStates = new DurableTenantStore<TenantSupplierRfqState>('supplier_rfq');

export function getTenantSupplierRfqState(tenantId: string): TenantSupplierRfqState {
  let state = tenantStates.get(tenantId);
  if (!state) {
    state = {
      rfqs: [],
      awardedPos: [],
    };
    tenantStates.set(tenantId, state);
    state = tenantStates.get(tenantId)!;
  }
  return state;
}

function recomputeBidScores(rfq: SupplierRfq): void {
  if (rfq.bids.length === 0) return;
  const minRate = Math.min(...rfq.bids.map((b) => b.unitRatePaisa));
  const minLead = Math.min(...rfq.bids.map((b) => b.deliveryLeadDays));

  for (const bid of rfq.bids) {
    const priceScore = minRate > 0 ? Math.min(60, Math.round((minRate / bid.unitRatePaisa) * 60)) : 60;
    const leadScore =
      bid.deliveryLeadDays <= 0
        ? 20
        : Math.min(20, Math.round((Math.max(1, minLead) / Math.max(1, bid.deliveryLeadDays)) * 20));
    const qualityScore = Math.round((Math.min(5, Math.max(1, bid.qualityRating)) / 5) * 20);
    bid.score = Math.min(100, priceScore + leadScore + qualityScore);
  }

  rfq.bids.sort((a, b) => b.score - a.score || a.unitRatePaisa - b.unitRatePaisa);
}

export function createSupplierRfq(
  state: TenantSupplierRfqState,
  db: RektrsDatabase,
  input: {
    title?: string;
    ingredientId?: string;
    requiredQty?: number;
    targetUnitRatePaisa?: number;
    deadlineDate?: string;
  }
): { ok: true; rfq: SupplierRfq } | { ok: false; error: string } {
  const ing = db.ingredients.find((i) => i.id === input.ingredientId);
  if (!ing) {
    return { ok: false, error: 'Ingredient not found.' };
  }

  const requiredQty = Number(input.requiredQty);
  if (!Number.isFinite(requiredQty) || requiredQty <= 0) {
    return { ok: false, error: 'requiredQty must be positive.' };
  }

  const targetRate = Math.round(Number(input.targetUnitRatePaisa ?? ing.avgCostPaisa));
  if (!Number.isFinite(targetRate) || targetRate <= 0) {
    return { ok: false, error: 'targetUnitRatePaisa must be positive.' };
  }

  const now = new Date();
  const defaultDeadline = new Date(now.getTime() + 3 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const rfqNumber = `RFQ-${now.toISOString().slice(2, 10).replace(/-/g, '')}-${String(
    state.rfqs.length + 1
  ).padStart(3, '0')}`;

  const rfq: SupplierRfq = {
    id: `rfq-${crypto.randomUUID().slice(0, 8)}`,
    rfqNumber,
    title: String(input.title || `${ing.name} Bulk Supply Quote`).trim(),
    ingredientId: ing.id,
    ingredientName: ing.name,
    unit: ing.unit,
    requiredQty,
    targetUnitRatePaisa: targetRate,
    deadlineDate: String(input.deadlineDate || defaultDeadline).slice(0, 10),
    status: 'OPEN',
    savingsPaisa: 0,
    bids: [],
    createdAt: now.toISOString(),
  };

  state.rfqs.unshift(rfq);
  return { ok: true, rfq };
}

export function submitSupplierBid(
  state: TenantSupplierRfqState,
  rfqId: string,
  input: {
    vendorName?: string;
    vendorPhone?: string;
    unitRatePaisa?: number;
    deliveryLeadDays?: number;
    paymentTerms?: PaymentTermCode;
    qualityRating?: number;
    notes?: string;
  }
): { ok: true; rfq: SupplierRfq; bid: SupplierBid } | { ok: false; error: string } {
  const rfq = state.rfqs.find((r) => r.id === rfqId);
  if (!rfq) {
    return { ok: false, error: 'RFQ not found.' };
  }
  if (rfq.status !== 'OPEN') {
    return { ok: false, error: 'Cannot submit bids on a closed or already awarded RFQ.' };
  }

  const vendorName = String(input.vendorName || '').trim();
  const unitRatePaisa = Math.round(Number(input.unitRatePaisa));
  if (!vendorName) {
    return { ok: false, error: 'vendorName is required.' };
  }
  if (!Number.isFinite(unitRatePaisa) || unitRatePaisa <= 0) {
    return { ok: false, error: 'unitRatePaisa must be positive.' };
  }

  const validTerms: PaymentTermCode[] = ['COD', 'NET_7', 'NET_15', 'NET_30'];
  const paymentTerms: PaymentTermCode = validTerms.includes(input.paymentTerms as PaymentTermCode)
    ? (input.paymentTerms as PaymentTermCode)
    : 'NET_7';

  const bid: SupplierBid = {
    id: `bid-${crypto.randomUUID().slice(0, 8)}`,
    vendorName,
    vendorPhone: String(input.vendorPhone || '+92-300-0000000').trim(),
    unitRatePaisa,
    totalAmountPaisa: Math.round(rfq.requiredQty * unitRatePaisa),
    deliveryLeadDays: Math.max(0, Math.round(Number(input.deliveryLeadDays ?? 1))),
    paymentTerms,
    qualityRating: Math.min(5, Math.max(1, Number(input.qualityRating ?? 4))),
    score: 0,
    notes: String(input.notes || '').trim(),
    submittedAt: new Date().toISOString(),
  };

  rfq.bids.push(bid);
  recomputeBidScores(rfq);
  return { ok: true, rfq, bid };
}

export function awardSupplierRfqBid(
  state: TenantSupplierRfqState,
  db: RektrsDatabase,
  rfqId: string,
  bidId: string
):
  | { ok: true; rfq: SupplierRfq; po: AwardedRfqPoSummary }
  | { ok: false; code: 'NOT_FOUND' | 'ALREADY_AWARDED'; error: string } {
  const rfq = state.rfqs.find((r) => r.id === rfqId);
  if (!rfq) {
    return { ok: false, code: 'NOT_FOUND', error: 'RFQ not found.' };
  }
  if (rfq.status === 'AWARDED') {
    return { ok: false, code: 'ALREADY_AWARDED', error: 'This RFQ has already been awarded.' };
  }

  const bid = rfq.bids.find((b) => b.id === bidId);
  if (!bid) {
    return { ok: false, code: 'NOT_FOUND', error: 'Supplier bid not found in this RFQ.' };
  }

  const now = new Date();
  rfq.status = 'AWARDED';
  rfq.awardedBidId = bid.id;
  rfq.awardedVendorName = bid.vendorName;
  rfq.awardedUnitRatePaisa = bid.unitRatePaisa;
  rfq.savingsPaisa = Math.max(
    0,
    Math.round((rfq.targetUnitRatePaisa - bid.unitRatePaisa) * rfq.requiredQty)
  );
  rfq.awardedAt = now.toISOString();

  // Update ingredient lastMandiRatePaisa to reflect newly awarded supplier rate
  const ing = db.ingredients.find((i) => i.id === rfq.ingredientId);
  if (ing) {
    ing.lastMandiRatePaisa = bid.unitRatePaisa;
  }

  // Respect Pakistan Non-Filer Mode (taxMode === 'NONE' => strictly 0% tax)
  const taxMode = db.enterpriseProfile?.taxMode || 'NONE';
  const subtotalPaisa = bid.totalAmountPaisa;
  const taxPaisa = taxMode === 'NONE' ? 0 : 0; // Purchase RFQ commitment base

  const po: AwardedRfqPoSummary = {
    id: `rpo-${crypto.randomUUID().slice(0, 8)}`,
    poNumber: `PO-${rfq.rfqNumber.replace('RFQ-', '')}`,
    rfqNumber: rfq.rfqNumber,
    vendorName: bid.vendorName,
    ingredientName: rfq.ingredientName,
    qty: rfq.requiredQty,
    unit: rfq.unit,
    unitRatePaisa: bid.unitRatePaisa,
    subtotalPaisa,
    taxPaisa,
    totalPaisa: subtotalPaisa + taxPaisa,
    taxMode,
    paymentTerms: bid.paymentTerms,
    createdAt: now.toISOString(),
  };
  state.awardedPos.unshift(po);

  return { ok: true, rfq, po };
}

export function buildSupplierRfqOverview(state: TenantSupplierRfqState, db: RektrsDatabase) {
  const totalBidsReceived = state.rfqs.reduce((s, r) => s + r.bids.length, 0);
  const totalProcurementSavingsPaisa = state.rfqs.reduce((s, r) => s + r.savingsPaisa, 0);

  return {
    kpis: {
      openRfqsCount: state.rfqs.filter((r) => r.status === 'OPEN').length,
      awardedRfqsCount: state.rfqs.filter((r) => r.status === 'AWARDED').length,
      totalBidsReceived,
      totalProcurementSavingsPaisa,
      avgBidsPerRfq:
        state.rfqs.length > 0 ? Math.round((totalBidsReceived / state.rfqs.length) * 10) / 10 : 0,
    },
    rfqs: state.rfqs,
    awardedPos: state.awardedPos,
    ingredients: db.ingredients.map((i) => ({
      id: i.id,
      name: i.name,
      unit: i.unit,
      avgCostPaisa: i.avgCostPaisa,
    })),
  };
}
