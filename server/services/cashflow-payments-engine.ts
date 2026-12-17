import { getRequestScopeOrNull } from '../context.ts';
import { DurableTenantStore } from './durable-module-store.ts';
import { postJournal as postNormalizedGlJournal, recordGlPostingFailure } from './accounting-gl-engine.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';

export type PayoutCategory = 'VENDOR_AP' | 'RENT_UTILITY' | 'PAYROLL' | 'TAX_REGULATORY' | 'OTHER';
export type PayoutMethod = 'IBFT' | 'CHEQUE' | 'RAAST' | 'CASH_VAULT';
export type PayoutStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'BATCH_DISBURSED' | 'REJECTED';

export type PayoutSourceType = 'CASH_IN_HAND' | 'BANK';

export interface VendorPaymentQueueItem {
  id: string;
  paymentRef: string;
  payeeName: string;
  contactId?: string;
  contactKind?: 'SUPPLIER' | 'CUSTOMER' | 'UTILITY' | 'OTHER';
  sourceType: PayoutSourceType;
  sourceAccountId?: string;
  sourceAccountLabel: string;
  destinationBankName?: string;
  destinationAccountTitle?: string;
  destinationIban?: string;
  ledgerAllocatedPaisa?: number;
  ledgerUnallocatedPaisa?: number;
  category: PayoutCategory;
  paymentMethod: PayoutMethod;
  ibanOrChequeNo: string;
  amountPaisa: number;
  dueDate: string;
  status: PayoutStatus;
  batchId?: string;
  journalId?: string;
  notes: string;
  createdAt: string;
  approvedAt?: string;
  disbursedAt?: string;
}

export interface PaymentDisbursementBatch {
  id: string;
  batchNumber: string;
  channel: PayoutMethod | 'MIXED';
  itemCount: number;
  totalAmountPaisa: number;
  journalId: string;
  paymentIds: string[];
  createdAt: string;
}

export interface CashflowDayProjection {
  date: string;
  openingPaisa: number;
  projectedInflowPaisa: number;
  scheduledOutflowPaisa: number;
  closingPaisa: number;
  status: 'HEALTHY' | 'LIQUIDITY_ALERT';
}

export interface TenantCashflowPaymentsState {
  openingCashAndBankPaisa: number;
  cashInHandPaisa?: number;
  cashInBankPaisa?: number;
  minSafetyBufferPaisa: number;
  dailyExpectedInflowPaisa: number;
  queue: VendorPaymentQueueItem[];
  batches: PaymentDisbursementBatch[];
}

const tenantStates = new DurableTenantStore<TenantCashflowPaymentsState>('cashflow_payments');

export function getTenantCashflowPaymentsState(tenantId: string): TenantCashflowPaymentsState {
  let state = tenantStates.get(tenantId);
  if (
    state &&
    state.openingCashAndBankPaisa === 245_000_000 &&
    state.cashInBankPaisa === 245_000_000 &&
    state.queue.length === 0 &&
    state.batches.length === 0
  ) {
    // Untouched seeded balance from before the Phase A trust fix.
    state.openingCashAndBankPaisa = 0;
    state.cashInBankPaisa = 0;
    state.minSafetyBufferPaisa = 0;
    state.dailyExpectedInflowPaisa = 0;
    tenantStates.set(tenantId, state);
  }
  if (!state) {
    // Phase A trust fix: balances start at zero until the owner enters
    // real opening balances; no invented cash, buffer or daily inflow.
    state = {
      openingCashAndBankPaisa: 0,
      cashInHandPaisa: 0,
      cashInBankPaisa: 0,
      minSafetyBufferPaisa: 0,
      dailyExpectedInflowPaisa: 0,
      queue: [],
      batches: [],
    };
    tenantStates.set(tenantId, state);
    state = tenantStates.get(tenantId)!;
  }
  return state;
}

/** Cash in Hand (1000) and Cash in Bank (1010) are tracked separately, as in standard accounting. */
export function normalizeCashBalances(state: TenantCashflowPaymentsState) {
  if (state.cashInHandPaisa === undefined && state.cashInBankPaisa === undefined) {
    state.cashInHandPaisa = 0;
    state.cashInBankPaisa = state.openingCashAndBankPaisa;
  }
  state.cashInHandPaisa = Math.max(0, Math.round(state.cashInHandPaisa || 0));
  state.cashInBankPaisa = Math.max(0, Math.round(state.cashInBankPaisa || 0));
  state.openingCashAndBankPaisa = state.cashInHandPaisa + state.cashInBankPaisa;
  return state;
}

export function updateLiquidityConfig(
  state: TenantCashflowPaymentsState,
  input: {
    openingCashAndBankPaisa?: number;
    cashInHandPaisa?: number;
    cashInBankPaisa?: number;
    minSafetyBufferPaisa?: number;
    dailyExpectedInflowPaisa?: number;
  }
): { ok: true; state: TenantCashflowPaymentsState } | { ok: false; error: string } {
  normalizeCashBalances(state);
  if (input.cashInHandPaisa !== undefined || input.cashInBankPaisa !== undefined) {
    const hand = input.cashInHandPaisa === undefined ? state.cashInHandPaisa! : Math.round(Number(input.cashInHandPaisa));
    const bank = input.cashInBankPaisa === undefined ? state.cashInBankPaisa! : Math.round(Number(input.cashInBankPaisa));
    if (!Number.isFinite(hand) || hand < 0 || !Number.isFinite(bank) || bank < 0) {
      return { ok: false, error: 'Cash in Hand and Cash in Bank must be >= 0.' };
    }
    state.cashInHandPaisa = hand;
    state.cashInBankPaisa = bank;
  } else if (input.openingCashAndBankPaisa !== undefined) {
    const v = Math.round(Number(input.openingCashAndBankPaisa));
    if (!Number.isFinite(v) || v < 0) return { ok: false, error: 'openingCashAndBankPaisa must be >= 0.' };
    state.cashInBankPaisa = v;
    state.cashInHandPaisa = 0;
  }
  normalizeCashBalances(state);
  if (input.minSafetyBufferPaisa !== undefined) {
    const v = Math.round(Number(input.minSafetyBufferPaisa));
    if (!Number.isFinite(v) || v < 0) return { ok: false, error: 'minSafetyBufferPaisa must be >= 0.' };
    state.minSafetyBufferPaisa = v;
  }
  if (input.dailyExpectedInflowPaisa !== undefined) {
    const v = Math.round(Number(input.dailyExpectedInflowPaisa));
    if (!Number.isFinite(v) || v < 0) return { ok: false, error: 'dailyExpectedInflowPaisa must be >= 0.' };
    state.dailyExpectedInflowPaisa = v;
  }
  return { ok: true, state };
}

export function queueVendorPayment(
  state: TenantCashflowPaymentsState,
  input: {
    payeeName?: string;
    contactId?: string;
    contactKind?: VendorPaymentQueueItem['contactKind'];
    category?: PayoutCategory;
    paymentMethod?: PayoutMethod;
    sourceType?: PayoutSourceType;
    sourceAccountId?: string;
    sourceAccountLabel?: string;
    destinationBankName?: string;
    destinationAccountTitle?: string;
    destinationIban?: string;
    ibanOrChequeNo?: string;
    amountPaisa?: number;
    dueDate?: string;
    notes?: string;
  }
): { ok: true; item: VendorPaymentQueueItem } | { ok: false; error: string } {
  const payeeName = String(input.payeeName || '').trim();
  const amountPaisa = Math.round(Number(input.amountPaisa));
  if (!payeeName) return { ok: false, error: 'payeeName is required.' };
  if (!Number.isFinite(amountPaisa) || amountPaisa <= 0) {
    return { ok: false, error: 'amountPaisa must be positive.' };
  }

  const validCats: PayoutCategory[] = ['VENDOR_AP', 'RENT_UTILITY', 'PAYROLL', 'TAX_REGULATORY', 'OTHER'];
  const validMethods: PayoutMethod[] = ['IBFT', 'CHEQUE', 'RAAST', 'CASH_VAULT'];
  const category: PayoutCategory = validCats.includes(input.category as PayoutCategory)
    ? (input.category as PayoutCategory)
    : 'VENDOR_AP';
  const paymentMethod: PayoutMethod = validMethods.includes(input.paymentMethod as PayoutMethod)
    ? (input.paymentMethod as PayoutMethod)
    : 'IBFT';

  const sourceType: PayoutSourceType =
    paymentMethod === 'CASH_VAULT' ? 'CASH_IN_HAND' : input.sourceType === 'CASH_IN_HAND' ? 'CASH_IN_HAND' : 'BANK';
  const sourceAccountLabel =
    sourceType === 'CASH_IN_HAND'
      ? 'Cash in Hand'
      : String(input.sourceAccountLabel || '').trim();
  if (sourceType === 'BANK' && !sourceAccountLabel) {
    return { ok: false, error: 'Select the bank account this payment will be paid from.' };
  }
  const destinationIban = String(input.destinationIban || input.ibanOrChequeNo || '').replace(/\s+/g, '').toUpperCase();
  if ((paymentMethod === 'IBFT' || paymentMethod === 'RAAST') && !destinationIban) {
    return { ok: false, error: 'Destination IBAN / account number is required for IBFT/Raast.' };
  }

  const now = new Date();
  const dueDate = String(input.dueDate || now.toISOString().slice(0, 10)).slice(0, 10);
  const paymentRef = `PAY-${now.toISOString().slice(2, 10).replace(/-/g, '')}-${String(
    state.queue.length + 1
  ).padStart(3, '0')}`;

  const item: VendorPaymentQueueItem = {
    id: `pay-${crypto.randomUUID().slice(0, 8)}`,
    paymentRef,
    payeeName,
    contactId: String(input.contactId || '').trim() || undefined,
    contactKind: input.contactKind,
    category,
    paymentMethod,
    sourceType,
    sourceAccountId: sourceType === 'BANK' ? String(input.sourceAccountId || '').trim() || undefined : undefined,
    sourceAccountLabel,
    destinationBankName: String(input.destinationBankName || '').trim() || undefined,
    destinationAccountTitle: String(input.destinationAccountTitle || '').trim() || payeeName,
    destinationIban: destinationIban || undefined,
    ibanOrChequeNo: destinationIban || String(input.ibanOrChequeNo || '').trim(),
    amountPaisa,
    dueDate,
    status: 'PENDING_APPROVAL',
    notes: String(input.notes || '').trim(),
    createdAt: now.toISOString(),
  };

  state.queue.unshift(item);
  return { ok: true, item };
}

export function decideQueuedPayment(
  state: TenantCashflowPaymentsState,
  paymentId: string,
  decision: 'APPROVED' | 'REJECTED'
):
  | { ok: true; item: VendorPaymentQueueItem }
  | { ok: false; code: 'NOT_FOUND' | 'ALREADY_FINALIZED' | 'INVALID_DECISION'; error: string } {
  if (decision !== 'APPROVED' && decision !== 'REJECTED') {
    return { ok: false, code: 'INVALID_DECISION', error: 'decision must be APPROVED or REJECTED.' };
  }
  const item = state.queue.find((q) => q.id === paymentId);
  if (!item) return { ok: false, code: 'NOT_FOUND', error: 'Payment queue item not found.' };
  if (item.status === 'BATCH_DISBURSED' || item.status === 'REJECTED') {
    return { ok: false, code: 'ALREADY_FINALIZED', error: `Payment is already ${item.status}.` };
  }
  if (item.status === 'APPROVED' && decision === 'APPROVED') {
    return { ok: false, code: 'ALREADY_FINALIZED', error: 'Payment is already APPROVED.' };
  }

  item.status = decision;
  if (decision === 'APPROVED') {
    item.approvedAt = new Date().toISOString();
  }
  return { ok: true, item };
}

export function disburseApprovedPaymentBatch(
  state: TenantCashflowPaymentsState,
  db: RektrsDatabase,
  input?: { paymentIds?: string[] }
):
  | { ok: true; batch: PaymentDisbursementBatch; items: VendorPaymentQueueItem[]; remainingLiquidityPaisa: number }
  | { ok: false; code: 'NO_APPROVED_ITEMS' | 'INSUFFICIENT_LIQUIDITY'; error: string } {
  const idFilter =
    Array.isArray(input?.paymentIds) && input!.paymentIds.length > 0
      ? new Set(input!.paymentIds)
      : null;

  const eligible = state.queue.filter(
    (q) => q.status === 'APPROVED' && (idFilter ? idFilter.has(q.id) : true)
  );
  if (eligible.length === 0) {
    return { ok: false, code: 'NO_APPROVED_ITEMS', error: 'No APPROVED payment items ready for batch disbursement.' };
  }

  normalizeCashBalances(state);
  const totalAmountPaisa = eligible.reduce((s, q) => s + q.amountPaisa, 0);
  const cashTotal = eligible.filter((q) => (q.sourceType || 'BANK') === 'CASH_IN_HAND').reduce((s, q) => s + q.amountPaisa, 0);
  const bankTotal = totalAmountPaisa - cashTotal;
  if (cashTotal > state.cashInHandPaisa! || bankTotal > state.cashInBankPaisa!) {
    return {
      ok: false,
      code: 'INSUFFICIENT_LIQUIDITY',
      error:
        cashTotal > state.cashInHandPaisa!
          ? 'Approved cash payouts exceed Cash in Hand balance.'
          : 'Approved bank payouts exceed Cash in Bank balance.',
    };
  }

  const now = new Date();
  const batchNumber = `BCH-${now.toISOString().slice(2, 10).replace(/-/g, '')}-${String(
    state.batches.length + 1
  ).padStart(2, '0')}`;
  const uniqueMethods = Array.from(new Set(eligible.map((e) => e.paymentMethod)));
  const channel: PayoutMethod | 'MIXED' = uniqueMethods.length === 1 ? uniqueMethods[0]! : 'MIXED';
  const journalId = `jrn-bch-${crypto.randomUUID().slice(0, 8)}`;

  db.journals.unshift({
    id: journalId,
    ref: batchNumber,
    sourceModule: 'TREASURY_PAYMENT_BATCH',
    description: `Treasury ${channel} Payment Batch (${eligible.length} payouts)`,
    createdAt: now.toISOString(),
    balanced: true,
    lines: [
      {
        accountCode: '2000',
        accountName: 'Accounts Payable / Accrued Liabilities',
        debitPaisa: totalAmountPaisa,
        creditPaisa: 0,
      },
      ...Array.from(
        eligible.reduce((map, q) => {
          const isCash = (q.sourceType || 'BANK') === 'CASH_IN_HAND';
          const label = isCash ? 'Cash in Hand' : q.sourceAccountLabel || 'Bank Account';
          const key = `${isCash ? '1000' : '1010'}|${label}`;
          map.set(key, (map.get(key) || 0) + q.amountPaisa);
          return map;
        }, new Map<string, number>())
      ).map(([key, amt]) => {
        const [code, label] = key.split('|');
        return {
          accountCode: code!,
          accountName: code === '1000' ? 'Cash in Hand' : `Cash in Bank — ${label}`,
          debitPaisa: 0,
          creditPaisa: amt,
        };
      }),
    ],
  });

  // GL-2: Post Treasury Disbursement Batch into normalized Accounting GL Engine
  try {
    const glLines: Array<{ accountCode: string; debitPaisa: number; creditPaisa: number }> = [
      { accountCode: '2001', debitPaisa: totalAmountPaisa, creditPaisa: 0 },
    ];
    if (cashTotal > 0) glLines.push({ accountCode: '1001', debitPaisa: 0, creditPaisa: cashTotal });
    if (bankTotal > 0) glLines.push({ accountCode: '1010', debitPaisa: 0, creditPaisa: bankTotal });
    const glTenantId = getRequestScopeOrNull()?.tenantId || 'default';
    postNormalizedGlJournal(glTenantId, {
      ref: batchNumber,
      branchId: db.branchName || 'HQ',
      sourceModule: 'TREASURY_PAYMENT_BATCH',
      sourceDocId: batchNumber,
      description: `Treasury ${channel} Payment Batch (${eligible.length} payouts)`,
      createdBy: 'TreasuryBatch',
      lines: glLines,
    });
  } catch (glErr) {
    recordGlPostingFailure(getRequestScopeOrNull()?.tenantId || 'default', {
      ref: batchNumber,
      sourceModule: 'TREASURY_PAYMENT_BATCH',
      sourceDocId: batchNumber,
      errorMessage: glErr instanceof Error ? glErr.message : String(glErr),
    });
  }
  state.cashInHandPaisa! -= cashTotal;
  state.cashInBankPaisa! -= bankTotal;
  normalizeCashBalances(state);
  const batchId = `bch-${crypto.randomUUID().slice(0, 8)}`;

  for (const item of eligible) {
    item.status = 'BATCH_DISBURSED';
    item.batchId = batchId;
    item.journalId = journalId;
    item.disbursedAt = now.toISOString();
  }

  const batch: PaymentDisbursementBatch = {
    id: batchId,
    batchNumber,
    channel,
    itemCount: eligible.length,
    totalAmountPaisa,
    journalId,
    paymentIds: eligible.map((e) => e.id),
    createdAt: now.toISOString(),
  };
  state.batches.unshift(batch);

  return { ok: true, batch, items: eligible, remainingLiquidityPaisa: state.openingCashAndBankPaisa };
}

export function buildCashflowPaymentsOverview(
  state: TenantCashflowPaymentsState,
  db: RektrsDatabase
) {
  normalizeCashBalances(state);
  const today = new Date();
  const forecast: CashflowDayProjection[] = [];
  let running = state.openingCashAndBankPaisa;

  const livePaidRevenueToday = db.orders
    .filter((o) => o.status === 'PAID' || o.status === 'SETTLED_EXTERNAL')
    .reduce((s, o) => s + o.totalPaisa, 0);

  for (let d = 0; d < 14; d++) {
    const dt = new Date(today.getTime() + d * 24 * 3600 * 1000);
    const dateStr = dt.toISOString().slice(0, 10);
    const openingPaisa = running;
    const projectedInflowPaisa =
      d === 0 ? Math.max(state.dailyExpectedInflowPaisa, livePaidRevenueToday) : state.dailyExpectedInflowPaisa;

    const scheduledOutflowPaisa = state.queue
      .filter(
        (q) =>
          (q.status === 'PENDING_APPROVAL' || q.status === 'APPROVED') &&
          q.dueDate === dateStr
      )
      .reduce((s, q) => s + q.amountPaisa, 0);

    const closingPaisa = openingPaisa + projectedInflowPaisa - scheduledOutflowPaisa;
    running = closingPaisa;
    forecast.push({
      date: dateStr,
      openingPaisa,
      projectedInflowPaisa,
      scheduledOutflowPaisa,
      closingPaisa,
      status: closingPaisa < state.minSafetyBufferPaisa ? 'LIQUIDITY_ALERT' : 'HEALTHY',
    });
  }

  const pendingApprovalPaisa = state.queue
    .filter((q) => q.status === 'PENDING_APPROVAL')
    .reduce((s, q) => s + q.amountPaisa, 0);
  const approvedReadyPaisa = state.queue
    .filter((q) => q.status === 'APPROVED')
    .reduce((s, q) => s + q.amountPaisa, 0);

  return {
    kpis: {
      openingCashAndBankPaisa: state.openingCashAndBankPaisa,
      cashInHandPaisa: state.cashInHandPaisa!,
      cashInBankPaisa: state.cashInBankPaisa!,
      minSafetyBufferPaisa: state.minSafetyBufferPaisa,
      projected14DayClosingPaisa: forecast[forecast.length - 1]?.closingPaisa ?? state.openingCashAndBankPaisa,
      pendingApprovalPaisa,
      approvedReadyPaisa,
      liquidityAlertDays: forecast.filter((f) => f.status === 'LIQUIDITY_ALERT').length,
      batchesDisbursedCount: state.batches.length,
    },
    forecast,
    queue: state.queue,
    batches: state.batches,
    accountLedger: state.queue
      .filter((q) => q.status === 'BATCH_DISBURSED')
      .map((q) => ({
        id: q.id,
        date: q.disbursedAt || q.createdAt,
        paymentRef: q.paymentRef,
        contactId: q.contactId,
        payeeName: q.payeeName,
        category: q.category,
        method: q.paymentMethod,
        sourceType: q.sourceType || 'BANK',
        sourceAccountLabel: q.sourceAccountLabel || 'Bank Account',
        destinationBankName: q.destinationBankName,
        destinationAccountTitle: q.destinationAccountTitle,
        destinationIban: q.destinationIban || q.ibanOrChequeNo,
        amountPaisa: q.amountPaisa,
        journalId: q.journalId,
        ledgerAllocatedPaisa: q.ledgerAllocatedPaisa,
        ledgerUnallocatedPaisa: q.ledgerUnallocatedPaisa,
      })),
  };
}
