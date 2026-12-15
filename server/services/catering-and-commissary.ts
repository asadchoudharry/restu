import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';
import { isTenantTaxFree } from './loyalty-and-ordering.ts';

export type CateringEventType = 'WEDDING' | 'CORPORATE' | 'BIRTHDAY' | 'HI_TEA' | 'IFTAR' | 'OUTDOOR_CATERING';

export interface CateringMenuPackageLine {
  menuItemId: string;
  name: string;
  servingsPerGuest: number; // e.g., 1
  unitPricePaisa: number;
  lineTotalPaisa: number;
}

export interface CateringPaymentRecord {
  id: string;
  amountPaisa: number;
  method: 'CASH' | 'IBFT' | 'RAAST' | 'CHEQUE' | 'CARD';
  reference?: string;
  recordedBy: string;
  recordedAt: string;
}

export interface CateringContractRecord {
  id: string;
  contractNumber: string;
  clientName: string;
  clientPhone: string;
  eventType: CateringEventType;
  eventDate: string; // YYYY-MM-DD
  venue: string;
  guestCount: number;
  items: CateringMenuPackageLine[];
  subtotalPaisa: number;
  taxPaisa: number;
  totalPaisa: number;
  paidPaisa: number;
  balanceDuePaisa: number;
  status: 'DRAFT' | 'CONFIRMED' | 'PREP_READY' | 'COMPLETED' | 'CANCELLED';
  payments: CateringPaymentRecord[];
  notes?: string;
  createdAt: string;
}

export interface EventPrepIngredientRequirement {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  requiredQty: number;
  stockOnHand: number;
  shortageQty: number;
  estimatedCostPaisa: number;
}

export interface CommissaryDispatchLine {
  sku: string;
  itemName: string;
  unit: string;
  qty: number;
  unitTransferPricePaisa: number;
  lineTotalPaisa: number;
}

export interface CommissaryDispatchOrder {
  id: string;
  dispatchNumber: string;
  fromCentralKitchen: string;
  toBranchName: string;
  lines: CommissaryDispatchLine[];
  subtotalPaisa: number;
  markupPct: number;
  markupPaisa: number;
  invoiceTotalPaisa: number;
  status: 'REQUESTED' | 'PRODUCED' | 'DISPATCHED' | 'RECEIVED_BILLED';
  billedInvoiceNumber?: string;
  createdBy: string;
  createdAt: string;
  billedAt?: string;
}

export interface TenantCateringCommissaryState {
  contracts: CateringContractRecord[];
  commissaryDispatches: CommissaryDispatchOrder[];
}

const stores = new DurableTenantStore<TenantCateringCommissaryState>('catering_commissary');

export function getTenantCateringState(tenantId: string): TenantCateringCommissaryState {
  let state = stores.get(tenantId);
  if (!state) {
    state = {
      contracts: [],
      commissaryDispatches: [],
    };
    stores.set(tenantId, state);
    state = stores.get(tenantId)!;
  }
  return state;
}

export function createCateringContract(
  state: TenantCateringCommissaryState,
  db: RektrsDatabase,
  payload: {
    clientName: string;
    clientPhone: string;
    eventType?: CateringEventType;
    eventDate: string;
    venue: string;
    guestCount: number;
    items: Array<{ menuItemId: string; servingsPerGuest?: number }>;
    notes?: string;
  }
): { ok: true; contract: CateringContractRecord } | { ok: false; error: string; message: string } {
  const clientName = String(payload.clientName || '').trim();
  const clientPhone = String(payload.clientPhone || '').trim();
  const eventDate = String(payload.eventDate || '').trim();
  const venue = String(payload.venue || '').trim();
  const guestCount = Math.floor(Number(payload.guestCount || 0));

  if (!clientName || !clientPhone || !eventDate || !venue) {
    return { ok: false, error: 'MISSING_FIELDS', message: 'Client name, phone, event date, and venue are required.' };
  }
  if (guestCount < 10 || guestCount > 10000) {
    return { ok: false, error: 'INVALID_GUEST_COUNT', message: 'Guest count must be between 10 and 10,000.' };
  }
  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    return { ok: false, error: 'EMPTY_MENU', message: 'Select at least one menu item for the catering package.' };
  }

  const resolvedItems: CateringMenuPackageLine[] = [];
  let subtotalPaisa = 0;

  for (const line of payload.items) {
    const item = (db.catalog || []).find((m) => m.id === line.menuItemId);
    if (!item) {
      return { ok: false, error: 'ITEM_NOT_FOUND', message: `Menu item ${line.menuItemId} not found.` };
    }
    const servingsPerGuest = Math.max(0.25, Math.min(5, Number(line.servingsPerGuest || 1)));
    const lineTotalPaisa = Math.round(item.pricePaisa * servingsPerGuest * guestCount);
    subtotalPaisa += lineTotalPaisa;
    resolvedItems.push({
      menuItemId: item.id,
      name: item.name,
      servingsPerGuest,
      unitPricePaisa: item.pricePaisa,
      lineTotalPaisa,
    });
  }

  const isTaxFree = isTenantTaxFree(db);
  const taxBps = isTaxFree ? 0 : (db.taxConfig?.cashTaxBps ?? 1600);
  const taxPaisa = isTaxFree ? 0 : Math.round((subtotalPaisa * taxBps) / 10000);
  const totalPaisa = subtotalPaisa + taxPaisa;

  const contract: CateringContractRecord = {
    id: `cat-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    contractNumber: `CTR-${new Date().getFullYear()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    clientName,
    clientPhone,
    eventType: payload.eventType || 'WEDDING',
    eventDate,
    venue,
    guestCount,
    items: resolvedItems,
    subtotalPaisa,
    taxPaisa,
    totalPaisa,
    paidPaisa: 0,
    balanceDuePaisa: totalPaisa,
    status: 'DRAFT',
    payments: [],
    notes: payload.notes ? String(payload.notes).trim().slice(0, 300) : undefined,
    createdAt: new Date().toISOString(),
  };

  state.contracts.unshift(contract);
  return { ok: true, contract };
}

export function recordContractPayment(
  state: TenantCateringCommissaryState,
  params: {
    contractId: string;
    amountPaisa: number;
    method: CateringPaymentRecord['method'];
    reference?: string;
    actor: string;
  }
): { ok: true; contract: CateringContractRecord } | { ok: false; error: string; message: string } {
  const contract = state.contracts.find((c) => c.id === params.contractId);
  if (!contract) {
    return { ok: false, error: 'CONTRACT_NOT_FOUND', message: 'Catering contract not found.' };
  }
  const amt = Math.round(Number(params.amountPaisa || 0));
  if (!Number.isSafeInteger(amt) || amt <= 0) {
    return { ok: false, error: 'INVALID_AMOUNT', message: 'Payment amount must be a positive integer.' };
  }
  if (amt > contract.balanceDuePaisa) {
    return {
      ok: false,
      error: 'OVERPAYMENT_BLOCKED',
      message: `Payment exceeds remaining balance due (${(contract.balanceDuePaisa / 100).toFixed(2)}).`,
    };
  }

  contract.payments.unshift({
    id: `cpay-${crypto.randomBytes(3).toString('hex')}`,
    amountPaisa: amt,
    method: params.method || 'IBFT',
    reference: params.reference ? String(params.reference).trim().slice(0, 80) : undefined,
    recordedBy: params.actor,
    recordedAt: new Date().toISOString(),
  });
  contract.paidPaisa += amt;
  contract.balanceDuePaisa = Math.max(0, contract.totalPaisa - contract.paidPaisa);
  if (contract.status === 'DRAFT' && contract.paidPaisa > 0) {
    contract.status = 'CONFIRMED';
  }
  return { ok: true, contract };
}

export function buildEventKitchenPrepSheet(
  contract: CateringContractRecord,
  db: RektrsDatabase,
  bufferPct = 5
): {
  contractNumber: string;
  eventDate: string;
  venue: string;
  guestCount: number;
  bufferPct: number;
  requirements: EventPrepIngredientRequirement[];
  totalEstimatedProcurementPaisa: number;
  shortageCount: number;
} {
  const safeBuffer = Math.max(0, Math.min(30, Number(bufferPct || 0)));
  const multiplier = 1 + safeBuffer / 100;
  const ingMap = new Map((db.ingredients || []).map((i) => [i.id, i]));
  const totals = new Map<string, number>();

  for (const line of contract.items) {
    const menuItem = (db.catalog || []).find((m) => m.id === line.menuItemId);
    const totalServings = line.servingsPerGuest * contract.guestCount;
    for (const r of menuItem?.recipe || []) {
      const qtyNeeded = Number(r.qtyPerUnit || 0) * totalServings * multiplier;
      totals.set(r.ingredientId, (totals.get(r.ingredientId) || 0) + qtyNeeded);
    }
  }

  const requirements: EventPrepIngredientRequirement[] = [];
  let totalEstimatedProcurementPaisa = 0;
  let shortageCount = 0;

  for (const [ingredientId, rawQty] of totals.entries()) {
    const ing = ingMap.get(ingredientId);
    const requiredQty = Number(rawQty.toFixed(2));
    const stockOnHand = Number((ing?.stockQty || 0).toFixed(2));
    const shortageQty = Number(Math.max(0, requiredQty - stockOnHand).toFixed(2));
    const estimatedCostPaisa = Math.round(requiredQty * Number(ing?.avgCostPaisa || 0));
    totalEstimatedProcurementPaisa += estimatedCostPaisa;
    if (shortageQty > 0) shortageCount += 1;
    requirements.push({
      ingredientId,
      ingredientName: ing?.name || ingredientId,
      unit: ing?.unit || 'kg',
      requiredQty,
      stockOnHand,
      shortageQty,
      estimatedCostPaisa,
    });
  }

  requirements.sort((a, b) => b.shortageQty - a.shortageQty);
  return {
    contractNumber: contract.contractNumber,
    eventDate: contract.eventDate,
    venue: contract.venue,
    guestCount: contract.guestCount,
    bufferPct: safeBuffer,
    requirements,
    totalEstimatedProcurementPaisa,
    shortageCount,
  };
}

export function createCommissaryDispatch(
  state: TenantCateringCommissaryState,
  payload: {
    fromCentralKitchen?: string;
    toBranchName: string;
    markupPct?: number;
    lines: Array<{ sku?: string; itemName: string; unit?: string; qty: number; unitTransferPricePaisa: number }>;
    actor: string;
  }
): { ok: true; dispatch: CommissaryDispatchOrder } | { ok: false; error: string; message: string } {
  const toBranchName = String(payload.toBranchName || '').trim();
  if (!toBranchName) {
    return { ok: false, error: 'MISSING_BRANCH', message: 'Destination branch name is required.' };
  }
  if (!Array.isArray(payload.lines) || payload.lines.length === 0) {
    return { ok: false, error: 'EMPTY_LINES', message: 'At least one commissary item line is required.' };
  }

  const resolvedLines: CommissaryDispatchLine[] = [];
  let subtotalPaisa = 0;

  for (const l of payload.lines) {
    const qty = Number(l.qty || 0);
    const unitPrice = Math.round(Number(l.unitTransferPricePaisa || 0));
    if (qty <= 0 || unitPrice <= 0) {
      return { ok: false, error: 'INVALID_LINE', message: 'Each commissary line requires positive qty and unit price.' };
    }
    const lineTotalPaisa = Math.round(qty * unitPrice);
    subtotalPaisa += lineTotalPaisa;
    resolvedLines.push({
      sku: String(l.sku || `CK-${crypto.randomBytes(2).toString('hex').toUpperCase()}`),
      itemName: String(l.itemName || 'Commissary Prep Item').trim(),
      unit: String(l.unit || 'kg').trim(),
      qty,
      unitTransferPricePaisa: unitPrice,
      lineTotalPaisa,
    });
  }

  const markupPct = Math.max(0, Math.min(50, Number(payload.markupPct ?? 10)));
  const markupPaisa = Math.round((subtotalPaisa * markupPct) / 100);
  const invoiceTotalPaisa = subtotalPaisa + markupPaisa;

  const dispatch: CommissaryDispatchOrder = {
    id: `ckd-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    dispatchNumber: `CK-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    fromCentralKitchen: String(payload.fromCentralKitchen || 'Central Commissary Kitchen').trim(),
    toBranchName,
    lines: resolvedLines,
    subtotalPaisa,
    markupPct,
    markupPaisa,
    invoiceTotalPaisa,
    status: 'REQUESTED',
    createdBy: payload.actor,
    createdAt: new Date().toISOString(),
  };

  state.commissaryDispatches.unshift(dispatch);
  return { ok: true, dispatch };
}

export function advanceCommissaryStatus(
  state: TenantCateringCommissaryState,
  dispatchId: string,
  nextStatus: CommissaryDispatchOrder['status']
): { ok: true; dispatch: CommissaryDispatchOrder } | { ok: false; error: string; message: string } {
  const dispatch = state.commissaryDispatches.find((d) => d.id === dispatchId);
  if (!dispatch) {
    return { ok: false, error: 'DISPATCH_NOT_FOUND', message: 'Commissary dispatch order not found.' };
  }
  dispatch.status = nextStatus;
  if (nextStatus === 'RECEIVED_BILLED' && !dispatch.billedInvoiceNumber) {
    dispatch.billedInvoiceNumber = `CKINV-${new Date().getFullYear()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    dispatch.billedAt = new Date().toISOString();
  }
  return { ok: true, dispatch };
}
