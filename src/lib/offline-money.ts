// P07 — paisa rule ek jagah: offline sirf cash PAID banta hai.
// Card/digital reference ke sath PENDING_RECONCILE (PAID nahi), bina
// reference band. Gift card / loyalty / wallet / coupon offline band —
// in ka balance live check ke baghair sabit nahi hota.

export type OfflinePaymentState = 'CASH_PAID' | 'PENDING_RECONCILE' | 'BLOCKED';

export interface OfflineTenderLike {
  method?: string;
  amountPaisa?: number;
  reference?: string;
}

const DIGITAL_METHODS = new Set(['CARD', 'RAAST', 'JAZZCASH', 'EASYPAISA', 'BANK_TRANSFER', 'MANUAL']);
const LIVE_BALANCE_METHODS = new Set(['GIFT_CARD', 'WALLET', 'CORPORATE_KHATA', 'LOYALTY']);

export function classifyOfflinePayment(input: {
  tenders?: OfflineTenderLike[];
  loyaltyRedeemPaisa?: number;
  couponCode?: string;
}): { state: OfflinePaymentState; reason?: string; pendingMethods: string[] } {
  const tenders = (input.tenders || []).filter((t) => Number(t.amountPaisa || 0) > 0);
  if (Number(input.loyaltyRedeemPaisa || 0) > 0) {
    return { state: 'BLOCKED', reason: 'Loyalty/cashback redemption is not available offline. Remove it or take cash.', pendingMethods: [] };
  }
  if (input.couponCode) {
    return { state: 'BLOCKED', reason: 'Coupon redemption is not available offline. Remove the coupon or wait for internet.', pendingMethods: [] };
  }
  const pendingMethods: string[] = [];
  for (const t of tenders) {
    const method = String(t.method || 'CASH').toUpperCase();
    if (method === 'CASH') continue;
    if (LIVE_BALANCE_METHODS.has(method)) {
      return {
        state: 'BLOCKED',
        reason: `${method.replace(/_/g, ' ')} is not available offline — its balance cannot be verified. Take cash instead.`,
        pendingMethods: [],
      };
    }
    if (DIGITAL_METHODS.has(method)) {
      if (!String(t.reference || '').trim()) {
        return {
          state: 'BLOCKED',
          reason: `Offline ${method.replace(/_/g, ' ')} needs the transaction reference (RRN/auth code). Without proof it cannot be recorded — enter the reference or take cash.`,
          pendingMethods: [],
        };
      }
      pendingMethods.push(method);
      continue;
    }
    // UDHAAR (credit within the existing offline cap) is not cash in
    // hand — pending, never shown as paid cash.
    pendingMethods.push(method);
  }
  if (pendingMethods.length > 0) return { state: 'PENDING_RECONCILE', pendingMethods };
  return { state: 'CASH_PAID', pendingMethods: [] };
}

/** Clock skew: terminal clock vs server time. >5 min = warning. */
export function clockSkew(serverIso: string | undefined, clientMs: number): { skewMs: number; warning: boolean } {
  const serverMs = serverIso ? Date.parse(serverIso) : NaN;
  if (!Number.isFinite(serverMs)) return { skewMs: 0, warning: false };
  const skewMs = clientMs - serverMs;
  return { skewMs, warning: Math.abs(skewMs) > 5 * 60 * 1000 };
}

export interface ProvisionalZ {
  provisional: true;
  shiftNumber?: number;
  openingFloatPaisa: number;
  cashSalesPaisa: number;
  offlineCashPendingPaisa: number;
  pendingDigitalPaisa: number;
  cashInPaisa: number;
  cashOutPaisa: number;
  expectedCashPaisa: number;
  countedCashPaisa: number;
  variancePaisa: number;
  pendingSyncCount: number;
}

/**
 * Provisional Z jab shift offline close ho: final Z internet par
 * server se banta hai; ye sirf cashier ki ginti ka record hai jo
 * queue mein ja kar final se milaya jata hai.
 */
export function computeProvisionalZ(input: {
  shiftNumber?: number;
  openingFloatPaisa: number;
  paidOrders: Array<{ tenders?: OfflineTenderLike[] }>;
  offlineQueue: Array<{ mode?: string; tenders?: OfflineTenderLike[]; paymentState?: string }>;
  cashEvents?: Array<{ type?: string; amountPaisa?: number }>;
  countedCashPaisa: number;
}): ProvisionalZ {
  const cashOf = (tenders?: OfflineTenderLike[]) =>
    (tenders || []).filter((t) => String(t.method || '').toUpperCase() === 'CASH')
      .reduce((s, t) => s + Number(t.amountPaisa || 0), 0);
  const cashSalesPaisa = input.paidOrders.reduce((s, o) => s + cashOf(o.tenders), 0);
  let offlineCashPendingPaisa = 0;
  let pendingDigitalPaisa = 0;
  for (const e of input.offlineQueue) {
    if (e.mode !== 'PAY') continue;
    offlineCashPendingPaisa += cashOf(e.tenders);
    pendingDigitalPaisa += (e.tenders || [])
      .filter((t) => String(t.method || '').toUpperCase() !== 'CASH')
      .reduce((s, t) => s + Number(t.amountPaisa || 0), 0);
  }
  let cashInPaisa = 0;
  let cashOutPaisa = 0;
  for (const ev of input.cashEvents || []) {
    const amt = Math.abs(Number(ev.amountPaisa || 0));
    const type = String(ev.type || '').toUpperCase();
    if (type === 'PAY_IN') cashInPaisa += amt;
    else if (type !== 'NO_SALE') cashOutPaisa += amt;
  }
  const expectedCashPaisa =
    input.openingFloatPaisa + cashSalesPaisa + offlineCashPendingPaisa + cashInPaisa - cashOutPaisa;
  return {
    provisional: true,
    shiftNumber: input.shiftNumber,
    openingFloatPaisa: input.openingFloatPaisa,
    cashSalesPaisa,
    offlineCashPendingPaisa,
    pendingDigitalPaisa,
    cashInPaisa,
    cashOutPaisa,
    expectedCashPaisa,
    countedCashPaisa: input.countedCashPaisa,
    variancePaisa: input.countedCashPaisa - expectedCashPaisa,
    pendingSyncCount: input.offlineQueue.length,
  };
}
