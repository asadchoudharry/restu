import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';
import { isTenantTaxFree } from './loyalty-and-ordering.ts';

export interface ReorderSuggestion {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  stockQty: number;
  reorderLevel: number;
  suggestedOrderQty: number;
  unitCostPaisa: number;
  estimatedTotalPaisa: number;
}

export interface PurchaseOrderLine {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  orderedQty: number;
  receivedQty: number;
  unitPricePaisa: number;
  lineTotalPaisa: number;
}

export interface PurchaseOrderRecord {
  id: string;
  poNumber: string;
  supplierName: string;
  supplierPhone?: string;
  expectedDate: string; // YYYY-MM-DD
  paymentTermsDays: number;
  lines: PurchaseOrderLine[];
  subtotalPaisa: number;
  taxPaisa: number;
  totalPaisa: number;
  status: 'DRAFT' | 'SENT' | 'PARTIALLY_RECEIVED' | 'RECEIVED' | 'CANCELLED';
  notes?: string;
  createdBy: string;
  createdAt: string;
}

export interface ThreeWayMatchRecord {
  id: string;
  grnNumber: string;
  poId: string;
  poNumber: string;
  supplierName: string;
  vendorInvoiceNumber: string;
  poExpectedPaisa: number;
  grnReceivedPaisa: number;
  vendorInvoiceTotalPaisa: number;
  variancePaisa: number;
  variancePct: number;
  matchStatus: 'MATCHED' | 'MINOR_VARIANCE' | 'DISCREPANCY_HOLD';
  receivedBy: string;
  receivedAt: string;
}

export interface VendorPaymentEntry {
  id: string;
  amountPaisa: number;
  method: 'CASH' | 'IBFT' | 'CHEQUE' | 'RAAST';
  reference?: string;
  paidBy: string;
  paidAt: string;
}

export interface VendorApBillRecord {
  id: string;
  billNumber: string;
  vendorInvoiceNumber: string;
  poNumber: string;
  grnNumber: string;
  supplierName: string;
  issueDate: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
  totalPaisa: number;
  paidPaisa: number;
  balanceDuePaisa: number;
  status: 'OPEN' | 'ON_HOLD' | 'PARTIALLY_PAID' | 'PAID';
  payments: VendorPaymentEntry[];
}

export interface TenantProcurementApState {
  purchaseOrders: PurchaseOrderRecord[];
  threeWayMatches: ThreeWayMatchRecord[];
  apBills: VendorApBillRecord[];
}

const stores = new DurableTenantStore<TenantProcurementApState>('procurement_ap');

export function getTenantProcurementState(tenantId: string): TenantProcurementApState {
  let state = stores.get(tenantId);
  if (!state) {
    state = {
      purchaseOrders: [],
      threeWayMatches: [],
      apBills: [],
    };
    stores.set(tenantId, state);
    state = stores.get(tenantId)!;
  }
  return state;
}

export function computeAutoReorderSuggestions(db: RektrsDatabase): ReorderSuggestion[] {
  const suggestions: ReorderSuggestion[] = [];
  for (const ing of db.ingredients || []) {
    const stockQty = Number(ing.stockQty || 0);
    const reorderLevel = Number(ing.reorderLevel || 0);
    if (reorderLevel > 0 && stockQty <= reorderLevel) {
      const targetStock = reorderLevel * 2;
      const suggestedOrderQty = Math.max(1, Math.ceil(targetStock - stockQty));
      const unitCostPaisa = Math.max(100, Math.round(Number(ing.avgCostPaisa || 10_000)));
      suggestions.push({
        ingredientId: ing.id,
        ingredientName: ing.name,
        unit: ing.unit || 'kg',
        stockQty: Number(stockQty.toFixed(2)),
        reorderLevel: Number(reorderLevel.toFixed(2)),
        suggestedOrderQty,
        unitCostPaisa,
        estimatedTotalPaisa: Math.round(suggestedOrderQty * unitCostPaisa),
      });
    }
  }
  suggestions.sort((a, b) => a.stockQty / Math.max(1, a.reorderLevel) - b.stockQty / Math.max(1, b.reorderLevel));
  return suggestions;
}

export function createPurchaseOrder(
  state: TenantProcurementApState,
  db: RektrsDatabase,
  payload: {
    supplierName: string;
    supplierPhone?: string;
    expectedDate: string;
    paymentTermsDays?: number;
    lines: Array<{ ingredientId: string; orderedQty: number; unitPricePaisa: number }>;
    notes?: string;
    actor: string;
  }
): { ok: true; po: PurchaseOrderRecord } | { ok: false; error: string; message: string } {
  const supplierName = String(payload.supplierName || '').trim();
  const expectedDate = String(payload.expectedDate || '').trim();
  if (!supplierName || !expectedDate) {
    return { ok: false, error: 'MISSING_FIELDS', message: 'Supplier name and expected delivery date are required.' };
  }
  if (!Array.isArray(payload.lines) || payload.lines.length === 0) {
    return { ok: false, error: 'EMPTY_LINES', message: 'At least one purchase order line is required.' };
  }

  const resolvedLines: PurchaseOrderLine[] = [];
  let subtotalPaisa = 0;

  for (const l of payload.lines) {
    const ing = (db.ingredients || []).find((i) => i.id === l.ingredientId);
    const orderedQty = Number(l.orderedQty || 0);
    const unitPricePaisa = Math.round(Number(l.unitPricePaisa || 0));
    if (!ing) {
      return { ok: false, error: 'INGREDIENT_NOT_FOUND', message: `Ingredient ${l.ingredientId} not found.` };
    }
    if (orderedQty <= 0 || unitPricePaisa <= 0) {
      return { ok: false, error: 'INVALID_LINE', message: 'Each PO line requires positive quantity and unit price.' };
    }
    const lineTotalPaisa = Math.round(orderedQty * unitPricePaisa);
    subtotalPaisa += lineTotalPaisa;
    resolvedLines.push({
      ingredientId: ing.id,
      ingredientName: ing.name,
      unit: ing.unit || 'kg',
      orderedQty,
      receivedQty: 0,
      unitPricePaisa,
      lineTotalPaisa,
    });
  }

  const isTaxFree = isTenantTaxFree(db);
  const taxPaisa = isTaxFree ? 0 : Math.round((subtotalPaisa * (db.taxConfig?.cashTaxBps ?? 1600)) / 10000);
  const totalPaisa = subtotalPaisa + taxPaisa;
  const paymentTermsDays = Math.max(0, Math.min(120, Math.floor(Number(payload.paymentTermsDays ?? 15))));

  const po: PurchaseOrderRecord = {
    id: `po-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    poNumber: `PO-${new Date().getFullYear()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    supplierName,
    supplierPhone: payload.supplierPhone ? String(payload.supplierPhone).trim() : undefined,
    expectedDate,
    paymentTermsDays,
    lines: resolvedLines,
    subtotalPaisa,
    taxPaisa,
    totalPaisa,
    status: 'DRAFT',
    notes: payload.notes ? String(payload.notes).trim().slice(0, 250) : undefined,
    createdBy: payload.actor,
    createdAt: new Date().toISOString(),
  };

  state.purchaseOrders.unshift(po);
  return { ok: true, po };
}

export function receiveGrnAndMatchInvoice(
  state: TenantProcurementApState,
  db: RektrsDatabase,
  payload: {
    poId: string;
    vendorInvoiceNumber: string;
    vendorInvoiceTotalPaisa: number;
    receivedLines: Array<{ ingredientId: string; receivedQty: number }>;
    issueDate?: string;
    actor: string;
  }
):
  | { ok: true; po: PurchaseOrderRecord; match: ThreeWayMatchRecord; apBill: VendorApBillRecord }
  | { ok: false; error: string; message: string } {
  const po = state.purchaseOrders.find((p) => p.id === payload.poId);
  if (!po) {
    return { ok: false, error: 'PO_NOT_FOUND', message: 'Purchase order not found.' };
  }
  if (po.status === 'CANCELLED') {
    return { ok: false, error: 'PO_CANCELLED', message: 'Cannot receive goods against a cancelled PO.' };
  }
  const vendorInvoiceNumber = String(payload.vendorInvoiceNumber || '').trim();
  const vendorInvoiceTotalPaisa = Math.round(Number(payload.vendorInvoiceTotalPaisa || 0));
  if (!vendorInvoiceNumber || vendorInvoiceTotalPaisa <= 0) {
    return { ok: false, error: 'INVALID_INVOICE', message: 'Vendor invoice number and positive total are required.' };
  }

  const rxMap = new Map((payload.receivedLines || []).map((r) => [r.ingredientId, Number(r.receivedQty || 0)]));
  let grnReceivedSubtotal = 0;

  for (const line of po.lines) {
    const qty = rxMap.has(line.ingredientId) ? Math.max(0, rxMap.get(line.ingredientId)!) : line.orderedQty;
    line.receivedQty += qty;
    grnReceivedSubtotal += Math.round(qty * line.unitPricePaisa);

    // Update live stockQty and weighted average cost in db.ingredients
    const ing = (db.ingredients || []).find((i) => i.id === line.ingredientId);
    if (ing && qty > 0) {
      const oldQty = Math.max(0, Number(ing.stockQty || 0));
      const oldCost = Math.max(0, Number(ing.avgCostPaisa || line.unitPricePaisa));
      const newQty = oldQty + qty;
      ing.avgCostPaisa = Math.round((oldQty * oldCost + qty * line.unitPricePaisa) / Math.max(1, newQty));
      ing.stockQty = Number(newQty.toFixed(2));
    }
  }

  const allReceived = po.lines.every((l) => l.receivedQty >= l.orderedQty);
  po.status = allReceived ? 'RECEIVED' : 'PARTIALLY_RECEIVED';

  const isTaxFree = isTenantTaxFree(db);
  const grnTax = isTaxFree ? 0 : Math.round((grnReceivedSubtotal * (db.taxConfig?.cashTaxBps ?? 1600)) / 10000);
  const grnReceivedPaisa = grnReceivedSubtotal + grnTax;

  const variancePaisa = vendorInvoiceTotalPaisa - grnReceivedPaisa;
  const variancePct =
    grnReceivedPaisa > 0 ? Number(((Math.abs(variancePaisa) / grnReceivedPaisa) * 100).toFixed(2)) : 100;
  const matchStatus: ThreeWayMatchRecord['matchStatus'] =
    variancePaisa === 0 ? 'MATCHED' : variancePct <= 2 ? 'MINOR_VARIANCE' : 'DISCREPANCY_HOLD';

  const grnNumber = `GRN-${new Date().getFullYear()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const match: ThreeWayMatchRecord = {
    id: `m3w-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    grnNumber,
    poId: po.id,
    poNumber: po.poNumber,
    supplierName: po.supplierName,
    vendorInvoiceNumber,
    poExpectedPaisa: po.totalPaisa,
    grnReceivedPaisa,
    vendorInvoiceTotalPaisa,
    variancePaisa,
    variancePct,
    matchStatus,
    receivedBy: payload.actor,
    receivedAt: new Date().toISOString(),
  };

  const issueDateStr = payload.issueDate || new Date().toISOString().slice(0, 10);
  const dueDateObj = new Date(`${issueDateStr}T00:00:00Z`);
  dueDateObj.setUTCDate(dueDateObj.getUTCDate() + po.paymentTermsDays);
  const dueDateStr = dueDateObj.toISOString().slice(0, 10);

  const apBill: VendorApBillRecord = {
    id: `apb-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    billNumber: `AP-${new Date().getFullYear()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    vendorInvoiceNumber,
    poNumber: po.poNumber,
    grnNumber,
    supplierName: po.supplierName,
    issueDate: issueDateStr,
    dueDate: dueDateStr,
    totalPaisa: vendorInvoiceTotalPaisa,
    paidPaisa: 0,
    balanceDuePaisa: vendorInvoiceTotalPaisa,
    status: matchStatus === 'DISCREPANCY_HOLD' ? 'ON_HOLD' : 'OPEN',
    payments: [],
  };

  state.threeWayMatches.unshift(match);
  state.apBills.unshift(apBill);

  return { ok: true, po, match, apBill };
}

export function recordVendorApPayment(
  state: TenantProcurementApState,
  payload: {
    billId: string;
    amountPaisa: number;
    method: VendorPaymentEntry['method'];
    reference?: string;
    actor: string;
  }
): { ok: true; bill: VendorApBillRecord } | { ok: false; error: string; message: string } {
  const bill = state.apBills.find((b) => b.id === payload.billId);
  if (!bill) {
    return { ok: false, error: 'BILL_NOT_FOUND', message: 'AP bill not found.' };
  }
  const amountPaisa = Math.round(Number(payload.amountPaisa || 0));
  if (!Number.isSafeInteger(amountPaisa) || amountPaisa <= 0) {
    return { ok: false, error: 'INVALID_AMOUNT', message: 'Payment amount must be a positive integer.' };
  }
  if (amountPaisa > bill.balanceDuePaisa) {
    return {
      ok: false,
      error: 'OVERPAYMENT_BLOCKED',
      message: `Payment exceeds AP bill balance due (${(bill.balanceDuePaisa / 100).toFixed(2)}).`,
    };
  }

  bill.payments.unshift({
    id: `apay-${crypto.randomBytes(3).toString('hex')}`,
    amountPaisa,
    method: payload.method || 'IBFT',
    reference: payload.reference ? String(payload.reference).trim().slice(0, 80) : undefined,
    paidBy: payload.actor,
    paidAt: new Date().toISOString(),
  });
  bill.paidPaisa += amountPaisa;
  bill.balanceDuePaisa = Math.max(0, bill.totalPaisa - bill.paidPaisa);
  bill.status = bill.balanceDuePaisa === 0 ? 'PAID' : 'PARTIALLY_PAID';

  return { ok: true, bill };
}

export function buildVendorApAgingReport(state: TenantProcurementApState, asOfDateStr?: string) {
  const asOfMs = new Date(`${asOfDateStr || new Date().toISOString().slice(0, 10)}T00:00:00Z`).getTime();
  const buckets = {
    currentPaisa: 0,
    days1to30Paisa: 0,
    days31to60Paisa: 0,
    days61to90Paisa: 0,
    days90PlusPaisa: 0,
    totalPayablePaisa: 0,
  };

  for (const b of state.apBills) {
    if (b.balanceDuePaisa <= 0) continue;
    buckets.totalPayablePaisa += b.balanceDuePaisa;
    const dueMs = new Date(`${b.dueDate}T00:00:00Z`).getTime();
    const overdueDays = Math.floor((asOfMs - dueMs) / 86400_000);
    if (overdueDays <= 0) buckets.currentPaisa += b.balanceDuePaisa;
    else if (overdueDays <= 30) buckets.days1to30Paisa += b.balanceDuePaisa;
    else if (overdueDays <= 60) buckets.days31to60Paisa += b.balanceDuePaisa;
    else if (overdueDays <= 90) buckets.days61to90Paisa += b.balanceDuePaisa;
    else buckets.days90PlusPaisa += b.balanceDuePaisa;
  }

  return buckets;
}
