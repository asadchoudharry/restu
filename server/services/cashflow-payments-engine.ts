import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';

export type PayoutCategory = 'VENDOR_AP' | 'RENT_UTILITY' | 'PAYROLL' | 'TAX_REGULATORY' | 'OTHER';
export type PayoutMethod = 'IBFT' | 'CHEQUE' | 'RAAST' | 'CASH_VAULT';
export type PayoutStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'BATCH_DISBURSED' | 'REJECTED';

export interface VendorPaymentQueueItem {
  id: string;
  paymentRef: string;
  payeeName: string;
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
  minSafetyBufferPaisa: number;
  dailyExpectedInflowPaisa: number;
  queue: VendorPaymentQueueItem[];
  batches: PaymentDisbursementBatch[];
}

const tenantStates = new DurableTenantStore<TenantCashflowPaymentsState>('cashflow_payments');

export function getTenantCashflowPaymentsState(tenantId: string): TenantCashflowPaymentsState {
  let state = tenantStates.get(tenantId);
  if (!state) {
    state = {
      openingCashAndBankPaisa: 245_000_000, // PKR 2,450,000
      minSafetyBufferPaisa: 50_000_000, // PKR 500,000 safety floor
      dailyExpectedInflowPaisa: 18_500_000, // PKR 185,000/day baseline
      queue: [],
      batches: [],
    };
    tenantStates.set(tenantId, state);
    state = tenantStates.get(tenantId)!;
  }
  return state;
}

export function updateLiquidityConfig(
  state: TenantCashflowPaymentsState,
  input: {
    openingCashAndBankPaisa?: number;
    minSafetyBufferPaisa?: number;
    dailyExpectedInflowPaisa?: number;
  }
): { ok: true; state: TenantCashflowPaymentsState } | { ok: false; error: string } {
  if (input.openingCashAndBankPaisa !== undefined) {
    const v = Math.round(Number(input.openingCashAndBankPaisa));
    if (!Number.isFinite(v) || v < 0) return { ok: false, error: 'openingCashAndBankPaisa must be >= 0.' };
    state.openingCashAndBankPaisa = v;
  }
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
    category?: PayoutCategory;
    paymentMethod?: PayoutMethod;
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

  const now = new Date();
  const dueDate = String(input.dueDate || now.toISOString().slice(0, 10)).slice(0, 10);
  const paymentRef = `PAY-${now.toISOString().slice(2, 10).replace(/-/g, '')}-${String(
    state.queue.length + 1
  ).padStart(3, '0')}`;

  const item: VendorPaymentQueueItem = {
    id: `pay-${crypto.randomUUID().slice(0, 8)}`,
    paymentRef,
    payeeName,
    category,
    paymentMethod,
    ibanOrChequeNo: String(input.ibanOrChequeNo || 'PK00MEZN0000000000000000').trim(),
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
  | { ok: true; batch: PaymentDisbursementBatch; remainingLiquidityPaisa: number }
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

  const totalAmountPaisa = eligible.reduce((s, q) => s + q.amountPaisa, 0);
  if (totalAmountPaisa > state.openingCashAndBankPaisa) {
    return {
      ok: false,
      code: 'INSUFFICIENT_LIQUIDITY',
      error: 'Approved batch exceeds available Cash & Bank liquidity.',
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
      {
        accountCode: '1010',
        accountName: 'Bank / Treasury Operating Account',
        debitPaisa: 0,
        creditPaisa: totalAmountPaisa,
      },
    ],
  });

  state.openingCashAndBankPaisa -= totalAmountPaisa;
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

  return { ok: true, batch, remainingLiquidityPaisa: state.openingCashAndBankPaisa };
}

export function buildCashflowPaymentsOverview(
  state: TenantCashflowPaymentsState,
  db: RektrsDatabase
) {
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
  };
}
