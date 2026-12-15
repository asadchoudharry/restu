import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';

export interface FranchiseBillingInvoice {
  id: string;
  invoiceNumber: string;
  branchCode: string;
  branchName: string;
  franchiseeName: string;
  periodLabel: string;
  netSalesPaisa: number;
  royaltyPct: number;
  royaltyPaisa: number;
  marketingFundPct: number;
  marketingFundPaisa: number;
  commissarySupplyPaisa: number;
  subtotalPaisa: number;
  taxPct: number;
  taxPaisa: number;
  taxSuppressed: boolean;
  totalDuePaisa: number;
  paidPaisa: number;
  balancePaisa: number;
  status: 'ISSUED' | 'PARTIAL' | 'PAID';
  journalIds: string[];
  createdBy: string;
  createdAt: string;
}

export type RebalanceStatus = 'REQUESTED' | 'DISPATCHED' | 'RECEIVED';

export interface InterBranchRebalanceRequest {
  id: string;
  transferCode: string;
  fromBranchCode: string;
  toBranchCode: string;
  ingredientId: string;
  ingredientName: string;
  unit: string;
  qty: number;
  unitCostPaisa: number;
  totalValuePaisa: number;
  reason: string;
  status: RebalanceStatus;
  journalId?: string;
  requestedBy: string;
  createdAt: string;
  dispatchedAt?: string;
  receivedAt?: string;
}

export interface TenantFranchiseBoardroomState {
  invoices: FranchiseBillingInvoice[];
  rebalanceRequests: InterBranchRebalanceRequest[];
}

const stores = new DurableTenantStore<TenantFranchiseBoardroomState>('franchise_boardroom');

export function getTenantFranchiseBoardroomState(tenantId: string): TenantFranchiseBoardroomState {
  let state = stores.get(tenantId);
  if (!state) {
    state = {
      invoices: [],
      rebalanceRequests: [],
    };
    stores.set(tenantId, state);
    state = stores.get(tenantId)!;
  }
  return state;
}

export function isDatabaseTaxFree(db: RektrsDatabase): boolean {
  return db.enterpriseProfile?.taxMode === 'NONE';
}

export function createFranchiseBillingInvoice(
  state: TenantFranchiseBoardroomState,
  db: RektrsDatabase,
  payload: {
    branchCode: string;
    branchName: string;
    franchiseeName: string;
    periodLabel: string;
    netSalesPaisa: number;
    royaltyPct: number;
    marketingFundPct: number;
    commissarySupplyPaisa?: number;
    taxPct?: number;
    createdBy: string;
  }
): { ok: true; invoice: FranchiseBillingInvoice } | { ok: false; error: string; message: string } {
  const branchCode = String(payload.branchCode || '').trim().toUpperCase();
  const branchName = String(payload.branchName || '').trim();
  const franchiseeName = String(payload.franchiseeName || '').trim();
  const periodLabel = String(payload.periodLabel || '').trim();
  const netSalesPaisa = Math.max(0, Math.round(Number(payload.netSalesPaisa) || 0));
  const royaltyPct = Math.max(0, Math.min(30, Number(payload.royaltyPct) || 0));
  const marketingFundPct = Math.max(0, Math.min(20, Number(payload.marketingFundPct) || 0));
  const commissarySupplyPaisa = Math.max(0, Math.round(Number(payload.commissarySupplyPaisa) || 0));

  if (!branchCode || !branchName || !franchiseeName || !periodLabel || (netSalesPaisa <= 0 && commissarySupplyPaisa <= 0)) {
    return {
      ok: false,
      error: 'INVALID_FRANCHISE_INVOICE',
      message: 'Branch, franchisee, period, and positive net sales or commissary supply are required.',
    };
  }

  const royaltyPaisa = Math.round((netSalesPaisa * royaltyPct) / 100);
  const marketingFundPaisa = Math.round((netSalesPaisa * marketingFundPct) / 100);
  const subtotalPaisa = royaltyPaisa + marketingFundPaisa + commissarySupplyPaisa;

  // Strictly enforce Pakistan Non-Filer Zero-Tax Mode
  const taxSuppressed = isDatabaseTaxFree(db);
  const taxPct = taxSuppressed ? 0 : Math.max(0, Math.min(25, Number(payload.taxPct ?? 16)));
  const taxPaisa = taxSuppressed ? 0 : Math.round(((royaltyPaisa + marketingFundPaisa) * taxPct) / 100);
  const totalDuePaisa = subtotalPaisa + taxPaisa;

  const invoiceNumber = `FRN-${periodLabel.replace(/[^0-9A-Z]/gi, '')}-${String(state.invoices.length + 101)}`;
  const journalId = `jrn-frn-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;

  const lines = [
    {
      accountCode: '1210',
      accountName: 'Franchise Receivables',
      debitPaisa: totalDuePaisa,
      creditPaisa: 0,
    },
    {
      accountCode: '4200',
      accountName: 'Franchise Royalty & Supply Revenue',
      debitPaisa: 0,
      creditPaisa: subtotalPaisa,
    },
  ];
  if (taxPaisa > 0) {
    lines.push({
      accountCode: '2200',
      accountName: 'Sales Tax Payable (Royalty)',
      debitPaisa: 0,
      creditPaisa: taxPaisa,
    });
  }

  db.journals.unshift({
    id: journalId,
    ref: invoiceNumber,
    sourceModule: 'FRANCHISE_BILLING',
    createdAt: new Date().toISOString(),
    description: `Franchise Invoice ${invoiceNumber} (${branchCode} - ${franchiseeName})`,
    balanced: true,
    lines,
  });

  const invoice: FranchiseBillingInvoice = {
    id: `finv-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    invoiceNumber,
    branchCode,
    branchName,
    franchiseeName,
    periodLabel,
    netSalesPaisa,
    royaltyPct,
    royaltyPaisa,
    marketingFundPct,
    marketingFundPaisa,
    commissarySupplyPaisa,
    subtotalPaisa,
    taxPct,
    taxPaisa,
    taxSuppressed,
    totalDuePaisa,
    paidPaisa: 0,
    balancePaisa: totalDuePaisa,
    status: 'ISSUED',
    journalIds: [journalId],
    createdBy: payload.createdBy || 'Owner',
    createdAt: new Date().toISOString(),
  };

  state.invoices.unshift(invoice);
  return { ok: true, invoice };
}

export function recordFranchiseInvoicePayment(
  state: TenantFranchiseBoardroomState,
  db: RektrsDatabase,
  invoiceId: string,
  payload: { amountPaisa: number; referenceNote?: string }
): { ok: true; invoice: FranchiseBillingInvoice; journalId: string } | { ok: false; error: string; message: string } {
  const inv = state.invoices.find((i) => i.id === invoiceId);
  if (!inv) return { ok: false, error: 'INVOICE_NOT_FOUND', message: 'Franchise invoice not found.' };
  if (inv.status === 'PAID' || inv.balancePaisa <= 0) {
    return { ok: false, error: 'ALREADY_PAID', message: 'Franchise invoice is already fully paid.' };
  }

  const amountPaisa = Math.round(Number(payload.amountPaisa) || 0);
  if (amountPaisa <= 0 || amountPaisa > inv.balancePaisa) {
    return {
      ok: false,
      error: 'INVALID_PAYMENT_AMOUNT',
      message: `Payment must be between 1 paisa and remaining balance (${inv.balancePaisa} paisa).`,
    };
  }

  const journalId = `jrn-frnpay-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  db.journals.unshift({
    id: journalId,
    ref: inv.invoiceNumber,
    sourceModule: 'FRANCHISE_RECEIPT',
    createdAt: new Date().toISOString(),
    description: `Franchise Payment ${inv.invoiceNumber} (${payload.referenceNote || 'IBFT/Bank'})`,
    balanced: true,
    lines: [
      {
        accountCode: '1000',
        accountName: 'Cash & Bank',
        debitPaisa: amountPaisa,
        creditPaisa: 0,
      },
      {
        accountCode: '1210',
        accountName: 'Franchise Receivables',
        debitPaisa: 0,
        creditPaisa: amountPaisa,
      },
    ],
  });

  inv.paidPaisa += amountPaisa;
  inv.balancePaisa = Math.max(0, inv.totalDuePaisa - inv.paidPaisa);
  inv.status = inv.balancePaisa === 0 ? 'PAID' : 'PARTIAL';
  inv.journalIds.push(journalId);
  return { ok: true, invoice: inv, journalId };
}

export function createInterBranchRebalance(
  state: TenantFranchiseBoardroomState,
  db: RektrsDatabase,
  payload: {
    fromBranchCode: string;
    toBranchCode: string;
    ingredientId: string;
    qty: number;
    reason?: string;
    requestedBy: string;
  }
): { ok: true; request: InterBranchRebalanceRequest } | { ok: false; error: string; message: string } {
  const fromBranchCode = String(payload.fromBranchCode || '').trim().toUpperCase();
  const toBranchCode = String(payload.toBranchCode || '').trim().toUpperCase();
  const qty = Number(payload.qty);

  if (!fromBranchCode || !toBranchCode || fromBranchCode === toBranchCode || !Number.isFinite(qty) || qty <= 0) {
    return {
      ok: false,
      error: 'INVALID_REBALANCE',
      message: 'Distinct source/destination branches and positive quantity are required.',
    };
  }

  const ing = db.ingredients.find((i) => i.id === payload.ingredientId);
  if (!ing) {
    return { ok: false, error: 'INGREDIENT_NOT_FOUND', message: 'Ingredient not found in inventory.' };
  }

  const unitCostPaisa = ing.avgCostPaisa || 10000;
  const totalValuePaisa = Math.round(qty * unitCostPaisa);

  const request: InterBranchRebalanceRequest = {
    id: `reb-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    transferCode: `IBT-${String(state.rebalanceRequests.length + 101)}`,
    fromBranchCode,
    toBranchCode,
    ingredientId: ing.id,
    ingredientName: ing.name,
    unit: ing.unit,
    qty: Number(qty.toFixed(2)),
    unitCostPaisa,
    totalValuePaisa,
    reason: String(payload.reason || 'Branch stock shortage balancing').trim(),
    status: 'REQUESTED',
    requestedBy: payload.requestedBy || 'Manager',
    createdAt: new Date().toISOString(),
  };

  state.rebalanceRequests.unshift(request);
  return { ok: true, request };
}

export function advanceRebalanceStatus(
  state: TenantFranchiseBoardroomState,
  db: RektrsDatabase,
  requestId: string
): { ok: true; request: InterBranchRebalanceRequest; journalId?: string } | { ok: false; error: string; message: string } {
  const reqItem = state.rebalanceRequests.find((r) => r.id === requestId);
  if (!reqItem) return { ok: false, error: 'REBALANCE_NOT_FOUND', message: 'Rebalance request not found.' };
  if (reqItem.status === 'RECEIVED') {
    return { ok: false, error: 'ALREADY_RECEIVED', message: 'Inter-branch transfer is already completed.' };
  }

  if (reqItem.status === 'REQUESTED') {
    reqItem.status = 'DISPATCHED';
    reqItem.dispatchedAt = new Date().toISOString();
    return { ok: true, request: reqItem };
  }

  // DISPATCHED -> RECEIVED (posts balanced inter-branch transfer GL journal)
  const journalId = `jrn-ibt-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  db.journals.unshift({
    id: journalId,
    ref: reqItem.transferCode,
    sourceModule: 'INTER_BRANCH_REBALANCE',
    createdAt: new Date().toISOString(),
    description: `Inter-Branch Stock Rebalance ${reqItem.fromBranchCode} -> ${reqItem.toBranchCode} (${reqItem.qty} ${reqItem.unit} ${reqItem.ingredientName})`,
    balanced: true,
    lines: [
      {
        accountCode: '1310',
        accountName: `Inventory — Branch ${reqItem.toBranchCode}`,
        debitPaisa: reqItem.totalValuePaisa,
        creditPaisa: 0,
      },
      {
        accountCode: '1300',
        accountName: `Inventory — Branch ${reqItem.fromBranchCode}`,
        debitPaisa: 0,
        creditPaisa: reqItem.totalValuePaisa,
      },
    ],
  });

  reqItem.status = 'RECEIVED';
  reqItem.receivedAt = new Date().toISOString();
  reqItem.journalId = journalId;
  return { ok: true, request: reqItem, journalId };
}

export function buildBoardroomPack(state: TenantFranchiseBoardroomState, db: RektrsDatabase) {
  const activeOrders = db.orders.filter((o) => o.status !== 'VOIDED');
  const branchNetSalesPaisa = activeOrders.reduce((s, o) => s + (o.totalPaisa || 0), 0);
  const avgTicketPaisa = activeOrders.length > 0 ? Math.round(branchNetSalesPaisa / activeOrders.length) : 0;

  const totalFranchiseBilledPaisa = state.invoices.reduce((s, i) => s + i.totalDuePaisa, 0);
  const totalFranchiseCollectedPaisa = state.invoices.reduce((s, i) => s + i.paidPaisa, 0);
  const openFranchiseReceivablesPaisa = state.invoices.reduce((s, i) => s + i.balancePaisa, 0);

  const completedRebalanceValuePaisa = state.rebalanceRequests
    .filter((r) => r.status === 'RECEIVED')
    .reduce((s, r) => s + r.totalValuePaisa, 0);
  const inTransitRebalanceCount = state.rebalanceRequests.filter((r) => r.status !== 'RECEIVED').length;

  return {
    generatedAt: new Date().toISOString(),
    branchName: db.branchName,
    taxMode: isDatabaseTaxFree(db) ? 'NON_FILER_ZERO_TAX' : db.enterpriseProfile?.taxMode || 'GST_DUAL',
    orderCount: activeOrders.length,
    branchNetSalesPaisa,
    avgTicketPaisa,
    totalFranchiseBilledPaisa,
    totalFranchiseCollectedPaisa,
    openFranchiseReceivablesPaisa,
    completedRebalanceValuePaisa,
    inTransitRebalanceCount,
  };
}
