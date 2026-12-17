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
  supplierId?: string;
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
  supplierId?: string;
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
  supplierId?: string;
  supplierName: string;
  issueDate: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
  totalPaisa: number;
  paidPaisa: number;
  balanceDuePaisa: number;
  status: 'OPEN' | 'ON_HOLD' | 'PARTIALLY_PAID' | 'PAID';
  payments: VendorPaymentEntry[];
}

export interface SupplierRecord {
  id: string; name: string; company?: string; contactPerson?: string;
  phone?: string; whatsapp?: string; email?: string; address?: string; city?: string;
  ntn?: string; category?: string; paymentTermsDays: number;
  bankName?: string; accountTitle?: string; iban?: string;
  openingBalancePaisa: number; notes?: string; active: boolean;
  createdAt: string; updatedAt: string;
}
export interface PurchaseReturnLine { ingredientId: string; ingredientName: string; unit: string; qty: number; unitPricePaisa: number; lineTotalPaisa: number; }
export interface PurchaseReturnRecord {
  id: string; returnNumber: string; supplierId: string; supplierName: string;
  billId?: string; billNumber?: string; lines: PurchaseReturnLine[]; totalPaisa: number;
  reason?: string; settlement: 'CREDIT_TO_LEDGER' | 'CASH_REFUND';
  createdBy: string; createdAt: string;
}
export interface TenantProcurementApState {
  purchaseOrders: PurchaseOrderRecord[];
  threeWayMatches: ThreeWayMatchRecord[];
  apBills: VendorApBillRecord[];
  suppliers: SupplierRecord[];
  purchaseReturns: PurchaseReturnRecord[];
}

const stores = new DurableTenantStore<TenantProcurementApState>('procurement_ap');

export function getTenantProcurementState(tenantId: string): TenantProcurementApState {
  let state = stores.get(tenantId);
  if (!state) {
    state = { purchaseOrders: [], threeWayMatches: [], apBills: [], suppliers: [], purchaseReturns: [] };
    stores.set(tenantId, state);
    state = stores.get(tenantId)!;
  }
  if (!Array.isArray(state.suppliers)) state.suppliers = [];
  if (!Array.isArray(state.purchaseReturns)) state.purchaseReturns = [];
  for (const po of state.purchaseOrders) if (!po.supplierId && po.supplierName) po.supplierId = ensureSupplier(state, po.supplierName, po.supplierPhone).id;
  for (const b of state.apBills) if (!b.supplierId && b.supplierName) b.supplierId = ensureSupplier(state, b.supplierName).id;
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

  const supplier = ensureSupplier(state, supplierName, payload.supplierPhone);
  const po: PurchaseOrderRecord = {
    supplierId: supplier.id,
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
    supplierId: po.supplierId,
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
    supplierId: po.supplierId,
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

// ---- Buyer Centre: supplier master, direct purchase, returns, ledger, contacts ----
const normName = (n: string) => n.trim().toLowerCase().replace(/\s+/g, ' ');

export function ensureSupplier(state: TenantProcurementApState, name: string, phone?: string): SupplierRecord {
  if (!Array.isArray(state.suppliers)) state.suppliers = [];
  const key = normName(name);
  let sup = state.suppliers.find((x) => normName(x.name) === key || (x.company && normName(x.company) === key));
  if (!sup) {
    const now = new Date().toISOString();
    sup = { id: `sup-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`, name: name.trim(), phone: phone?.trim() || undefined, paymentTermsDays: 15, openingBalancePaisa: 0, active: true, createdAt: now, updatedAt: now };
    state.suppliers.unshift(sup);
  } else if (phone && !sup.phone) sup.phone = phone.trim();
  return sup;
}

export function upsertSupplier(state: TenantProcurementApState, payload: Record<string, unknown>) {
  const name = String(payload.name || '').trim();
  if (!name) return { ok: false as const, error: 'MISSING_NAME', message: 'Supplier name is required.' };
  const existing = payload.id ? state.suppliers.find((x) => x.id === payload.id) : state.suppliers.find((x) => normName(x.name) === normName(name));
  const fields = {
    name, company: String(payload.company || '').trim() || undefined,
    contactPerson: String(payload.contactPerson || '').trim() || undefined,
    phone: String(payload.phone || '').trim() || undefined,
    whatsapp: String(payload.whatsapp || '').trim() || undefined,
    email: String(payload.email || '').trim() || undefined,
    address: String(payload.address || '').trim() || undefined,
    city: String(payload.city || '').trim() || undefined,
    ntn: String(payload.ntn || '').trim() || undefined,
    category: String(payload.category || '').trim() || undefined,
    bankName: String(payload.bankName || '').trim() || undefined,
    accountTitle: String(payload.accountTitle || '').trim() || undefined,
    iban: String(payload.iban || '').replace(/\s+/g, '').toUpperCase() || undefined,
    paymentTermsDays: Math.max(0, Math.min(120, Math.floor(Number(payload.paymentTermsDays ?? 15)))),
    openingBalancePaisa: Math.round(Number(payload.openingBalancePaisa || 0)),
    notes: String(payload.notes || '').trim().slice(0, 300) || undefined,
    active: payload.active === undefined ? true : Boolean(payload.active),
    updatedAt: new Date().toISOString(),
  };
  if (existing) { Object.assign(existing, fields); return { ok: true as const, supplier: existing }; }
  const sup: SupplierRecord = { id: `sup-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`, ...fields, createdAt: new Date().toISOString() };
  state.suppliers.unshift(sup);
  return { ok: true as const, supplier: sup };
}

export interface SupplierLedgerEntry { date: string; type: 'OPENING' | 'PURCHASE' | 'RETURN' | 'PAYMENT'; reference: string; description: string; debitPaisa: number; creditPaisa: number; runningBalancePaisa: number; }
export function buildSupplierLedger(state: TenantProcurementApState, supplierId: string) {
  const supplier = state.suppliers.find((x) => x.id === supplierId);
  if (!supplier) return null;
  const bills = state.apBills.filter((b) => b.supplierId === supplierId || normName(b.supplierName) === normName(supplier.name));
  const returns = (state.purchaseReturns || []).filter((r) => r.supplierId === supplierId);
  const raw: Array<Omit<SupplierLedgerEntry, 'runningBalancePaisa'>> = [];
  if (supplier.openingBalancePaisa) raw.push({ date: supplier.createdAt, type: 'OPENING', reference: 'OPENING', description: 'Opening balance', debitPaisa: Math.max(0, supplier.openingBalancePaisa), creditPaisa: Math.max(0, -supplier.openingBalancePaisa) });
  for (const b of bills) {
    raw.push({ date: b.issueDate, type: 'PURCHASE', reference: b.vendorInvoiceNumber || b.billNumber, description: `Purchase bill ${b.billNumber}${b.poNumber ? ` · ${b.poNumber}` : ''}`, debitPaisa: b.totalPaisa, creditPaisa: 0 });
    for (const pay of b.payments) raw.push({ date: pay.paidAt, type: 'PAYMENT', reference: pay.reference || b.billNumber, description: `Payment (${pay.method}) against ${b.billNumber}`, debitPaisa: 0, creditPaisa: pay.amountPaisa });
  }
  for (const r of returns) raw.push({ date: r.createdAt, type: 'RETURN', reference: r.returnNumber, description: `Purchase return${r.reason ? ` · ${r.reason}` : ''}`, debitPaisa: 0, creditPaisa: r.totalPaisa });
  raw.sort((a, b) => a.date.localeCompare(b.date));
  let bal = 0;
  const entries: SupplierLedgerEntry[] = raw.map((e) => { bal += e.debitPaisa - e.creditPaisa; return { ...e, runningBalancePaisa: bal }; });
  const totals = {
    purchasedPaisa: bills.reduce((s, b) => s + b.totalPaisa, 0),
    returnedPaisa: returns.reduce((s, r) => s + r.totalPaisa, 0),
    paidPaisa: bills.reduce((s, b) => s + b.paidPaisa, 0),
    openBills: bills.filter((b) => b.balanceDuePaisa > 0).length,
    balanceDuePaisa: bal,
  };
  return { supplier, entries, totals, bills, returns };
}

export function supplierSummaries(state: TenantProcurementApState) {
  return state.suppliers.map((s) => { const l = buildSupplierLedger(state, s.id)!; return { ...s, totals: l.totals }; });
}

/** Direct purchase (no PO): stock in + AP bill + optional immediate payment. Coke-distributor case. */
export function createDirectPurchase(state: TenantProcurementApState, db: RektrsDatabase, payload: {
  supplierId: string; vendorInvoiceNumber?: string; issueDate?: string;
  lines: Array<{ ingredientId: string; qty: number; unitPricePaisa: number }>;
  paidPaisa?: number; paymentMethod?: VendorPaymentEntry['method']; paymentReference?: string; actor: string;
}) {
  const supplier = state.suppliers.find((x) => x.id === payload.supplierId);
  if (!supplier) return { ok: false as const, error: 'SUPPLIER_NOT_FOUND', message: 'Supplier not found. Add the supplier first.' };
  if (!Array.isArray(payload.lines) || !payload.lines.length) return { ok: false as const, error: 'EMPTY_LINES', message: 'At least one purchase line is required.' };
  let subtotal = 0; const lines: PurchaseOrderLine[] = [];
  for (const l of payload.lines) {
    const ing = (db.ingredients || []).find((i) => i.id === l.ingredientId);
    const qty = Number(l.qty || 0); const price = Math.round(Number(l.unitPricePaisa || 0));
    if (!ing) return { ok: false as const, error: 'INGREDIENT_NOT_FOUND', message: `Ingredient ${l.ingredientId} not found.` };
    if (qty <= 0 || price <= 0) return { ok: false as const, error: 'INVALID_LINE', message: 'Each line needs positive qty and price.' };
    subtotal += Math.round(qty * price);
    lines.push({ ingredientId: ing.id, ingredientName: ing.name, unit: ing.unit || 'pcs', orderedQty: qty, receivedQty: qty, unitPricePaisa: price, lineTotalPaisa: Math.round(qty * price) });
  }
  for (const l of lines) {
    const ing = (db.ingredients || []).find((i) => i.id === l.ingredientId)!;
    const oldQty = Math.max(0, Number(ing.stockQty || 0)); const oldCost = Math.max(0, Number(ing.avgCostPaisa || l.unitPricePaisa));
    ing.avgCostPaisa = Math.round((oldQty * oldCost + l.orderedQty * l.unitPricePaisa) / Math.max(1, oldQty + l.orderedQty));
    ing.stockQty = Number((oldQty + l.orderedQty).toFixed(2));
  }
  const tax = isTenantTaxFree(db) ? 0 : Math.round((subtotal * (db.taxConfig?.cashTaxBps ?? 1600)) / 10000);
  const total = subtotal + tax;
  const issueDate = payload.issueDate || new Date().toISOString().slice(0, 10);
  const due = new Date(`${issueDate}T00:00:00Z`); due.setUTCDate(due.getUTCDate() + supplier.paymentTermsDays);
  const bill: VendorApBillRecord = {
    id: `apb-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    billNumber: `AP-${new Date().getFullYear()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    vendorInvoiceNumber: String(payload.vendorInvoiceNumber || '').trim() || 'DIRECT',
    poNumber: '', grnNumber: '', supplierId: supplier.id, supplierName: supplier.name,
    issueDate, dueDate: due.toISOString().slice(0, 10), totalPaisa: total, paidPaisa: 0, balanceDuePaisa: total, status: 'OPEN', payments: [],
  };
  state.apBills.unshift(bill);
  const paid = Math.min(total, Math.max(0, Math.round(Number(payload.paidPaisa || 0))));
  if (paid > 0) recordVendorApPayment(state, { billId: bill.id, amountPaisa: paid, method: payload.paymentMethod || 'CASH', reference: payload.paymentReference, actor: payload.actor });
  return { ok: true as const, bill, lines, subtotalPaisa: subtotal, taxPaisa: tax };
}

export function createPurchaseReturn(state: TenantProcurementApState, db: RektrsDatabase, payload: {
  supplierId: string; billId?: string; reason?: string; settlement?: PurchaseReturnRecord['settlement'];
  lines: Array<{ ingredientId: string; qty: number; unitPricePaisa: number }>; actor: string;
}) {
  const supplier = state.suppliers.find((x) => x.id === payload.supplierId);
  if (!supplier) return { ok: false as const, error: 'SUPPLIER_NOT_FOUND', message: 'Supplier not found.' };
  if (!Array.isArray(payload.lines) || !payload.lines.length) return { ok: false as const, error: 'EMPTY_LINES', message: 'At least one return line is required.' };
  const lines: PurchaseReturnLine[] = []; let total = 0;
  for (const l of payload.lines) {
    const ing = (db.ingredients || []).find((i) => i.id === l.ingredientId);
    const qty = Number(l.qty || 0); const price = Math.round(Number(l.unitPricePaisa || 0));
    if (!ing) return { ok: false as const, error: 'INGREDIENT_NOT_FOUND', message: `Ingredient ${l.ingredientId} not found.` };
    if (qty <= 0 || price <= 0) return { ok: false as const, error: 'INVALID_LINE', message: 'Each line needs positive qty and price.' };
    if (qty > Number(ing.stockQty || 0)) return { ok: false as const, error: 'RETURN_EXCEEDS_STOCK', message: `Return qty exceeds stock for ${ing.name}.` };
    total += Math.round(qty * price);
    lines.push({ ingredientId: ing.id, ingredientName: ing.name, unit: ing.unit || 'pcs', qty, unitPricePaisa: price, lineTotalPaisa: Math.round(qty * price) });
  }
  for (const l of lines) { const ing = (db.ingredients || []).find((i) => i.id === l.ingredientId)!; ing.stockQty = Number((Number(ing.stockQty || 0) - l.qty).toFixed(2)); }
  const bill = payload.billId ? state.apBills.find((b) => b.id === payload.billId) : undefined;
  const rec: PurchaseReturnRecord = {
    id: `prt-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    returnNumber: `PR-${new Date().getFullYear()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    supplierId: supplier.id, supplierName: supplier.name, billId: bill?.id, billNumber: bill?.billNumber,
    lines, totalPaisa: total, reason: String(payload.reason || '').trim().slice(0, 200) || undefined,
    settlement: payload.settlement === 'CASH_REFUND' ? 'CASH_REFUND' : 'CREDIT_TO_LEDGER',
    createdBy: payload.actor, createdAt: new Date().toISOString(),
  };
  if (!Array.isArray(state.purchaseReturns)) state.purchaseReturns = [];
  state.purchaseReturns.unshift(rec);
  return { ok: true as const, purchaseReturn: rec };
}

/** Pay a supplier lump sum, allocated FIFO to oldest open bills. */
export function paySupplierFifo(state: TenantProcurementApState, payload: { supplierId: string; amountPaisa: number; method: VendorPaymentEntry['method']; reference?: string; actor: string }) {
  const supplier = state.suppliers.find((x) => x.id === payload.supplierId);
  if (!supplier) return { ok: false as const, error: 'SUPPLIER_NOT_FOUND', message: 'Supplier not found.' };
  let remaining = Math.round(Number(payload.amountPaisa || 0));
  if (remaining <= 0) return { ok: false as const, error: 'INVALID_AMOUNT', message: 'Payment amount must be positive.' };
  const open = state.apBills.filter((b) => (b.supplierId === supplier.id || normName(b.supplierName) === normName(supplier.name)) && b.balanceDuePaisa > 0)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const totalDue = open.reduce((s, b) => s + b.balanceDuePaisa, 0);
  if (remaining > totalDue) return { ok: false as const, error: 'OVERPAYMENT_BLOCKED', message: `Payment exceeds total due (${(totalDue / 100).toFixed(2)}).` };
  const allocations: Array<{ billNumber: string; amountPaisa: number }> = [];
  for (const b of open) {
    if (remaining <= 0) break;
    const amt = Math.min(remaining, b.balanceDuePaisa);
    recordVendorApPayment(state, { billId: b.id, amountPaisa: amt, method: payload.method || 'CASH', reference: payload.reference, actor: payload.actor });
    allocations.push({ billNumber: b.billNumber, amountPaisa: amt }); remaining -= amt;
  }
  return { ok: true as const, allocations };
}

export function buildContacts(state: TenantProcurementApState, db: RektrsDatabase) {
  const suppliers = supplierSummaries(state).map((s) => ({
    id: s.id, kind: 'SUPPLIER' as const, name: s.name, company: s.company || '', contactPerson: s.contactPerson || '',
    phone: s.phone || '', whatsapp: s.whatsapp || '', email: s.email || '', address: s.address || '', city: s.city || '',
    balancePaisa: s.totals.balanceDuePaisa, balanceLabel: s.totals.balanceDuePaisa > 0 ? 'We owe' : 'Clear',
    bankName: s.bankName || '', accountTitle: s.accountTitle || '', iban: s.iban || '',
  }));
  const customers = ((db as unknown as { customers?: Array<Record<string, unknown>> }).customers || []).map((c) => ({
    id: String(c.id), kind: 'CUSTOMER' as const, name: String(c.name || ''), company: '', contactPerson: '',
    phone: String(c.phone || ''), whatsapp: '', email: String(c.email || ''), address: String(c.address || ''), city: '',
    balancePaisa: Number(c.currentDuePaisa || 0), balanceLabel: Number(c.currentDuePaisa || 0) > 0 ? 'Owes us' : 'Clear',
    bankName: '', accountTitle: '', iban: '',
  }));
  return [...suppliers, ...customers].sort((a, b) => a.name.localeCompare(b.name));
}

/** One-click WhatsApp PO: builds wa.me link with full PO text; marks PO SENT. */
export function buildPoWhatsApp(state: TenantProcurementApState, poId: string, businessName = 'Restaurant') {
  const po = state.purchaseOrders.find((p) => p.id === poId);
  if (!po) return { ok: false as const, error: 'PO_NOT_FOUND', message: 'Purchase order not found.' };
  const supplier = (po.supplierId ? state.suppliers.find((s) => s.id === po.supplierId) : undefined) || ensureSupplier(state, po.supplierName, po.supplierPhone);
  po.supplierId = supplier.id;
  const rawPhone = String(supplier.whatsapp || supplier.phone || po.supplierPhone || '').replace(/\D/g, '');
  if (!rawPhone) return { ok: false as const, error: 'NO_WHATSAPP_NUMBER', message: `Add WhatsApp number for ${supplier.name} in Buyer Centre first.` };
  const intl = rawPhone.startsWith('0') ? `92${rawPhone.slice(1)}` : rawPhone;
  const lines = po.lines.map((l, i) => `${i + 1}. ${l.ingredientName} — ${l.orderedQty} ${l.unit} @ Rs ${(l.unitPricePaisa / 100).toLocaleString('en-PK')} = Rs ${(l.lineTotalPaisa / 100).toLocaleString('en-PK')}`).join('\n');
  const text = `Assalam-o-Alaikum ${supplier.contactPerson || supplier.name},\n\nPurchase Order ${po.poNumber} from ${businessName}\nDelivery date: ${po.expectedDate}\n\n${lines}\n\nTotal: Rs ${(po.totalPaisa / 100).toLocaleString('en-PK')}\nPayment terms: ${po.paymentTermsDays} days\n\nPlease confirm availability and delivery time. JazakAllah.`;
  if (po.status === 'DRAFT') po.status = 'SENT';
  return { ok: true as const, po, whatsappUrl: `https://wa.me/${intl}?text=${encodeURIComponent(text)}`, text };
}
