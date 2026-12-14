import crypto from 'crypto';
import { verifyHmacSha256Signature } from './security.ts';
import type { JournalLine } from '../../src/types/rektrs.ts';

export type PaymentGatewayProvider = 'JAZZCASH' | 'EASYPAISA' | 'RAAST';
export type PaymentInitiationMode = 'DYNAMIC_QR' | 'MPIN_PUSH';

export interface PaymentGatewayTxn {
  id: string;
  tenantId: string;
  orderId?: string;
  provider: PaymentGatewayProvider;
  mode: PaymentInitiationMode;
  merchantTxnRef: string;
  amountPaisa: number;
  refundedPaisa: number;
  status: 'INITIATED' | 'SETTLED' | 'FAILED' | 'PARTIALLY_REFUNDED' | 'REFUNDED';
  qrPayload: string;
  customerPhone?: string;
  ipnVerified: boolean;
  ipnRawRef?: string;
  journalEntryId?: string;
  createdAt: string;
  updatedAt: string;
}

const txnsByTenant = new Map<string, PaymentGatewayTxn[]>();

export function normalizePaymentProvider(raw: string): PaymentGatewayProvider | null {
  const up = (raw || '').trim().toUpperCase();
  if (up === 'JAZZCASH' || up === 'P-04') return 'JAZZCASH';
  if (up === 'EASYPAISA' || up === 'P-05') return 'EASYPAISA';
  if (up === 'RAAST' || up === 'RAAST_QR' || up === 'P-06') return 'RAAST';
  return null;
}

/**
 * Builds an EMVCo / Pakistan Raast-compatible dynamic QR string for Customer Pole Display.
 */
export function buildDynamicPaymentQrPayload(params: {
  provider: PaymentGatewayProvider;
  merchantId: string;
  merchantTxnRef: string;
  amountPaisa: number;
}): string {
  const pkr = (Math.max(0, Math.round(params.amountPaisa)) / 100).toFixed(2);
  const mid = (params.merchantId || 'ZB-MERCHANT').replace(/[^A-Z0-9_-]/gi, '').slice(0, 24);
  if (params.provider === 'RAAST') {
    return `00020101021226340012pk.org.raast0114${mid}520458125303586540${String(pkr.length).padStart(2, '0')}${pkr}5802PK62200516${params.merchantTxnRef}`;
  }
  return `${params.provider.toLowerCase()}://pay?merchant=${encodeURIComponent(mid)}&ref=${encodeURIComponent(params.merchantTxnRef)}&amount=${pkr}&ccy=PKR`;
}

export function initiatePaymentGatewayTxn(params: {
  tenantId: string;
  orderId?: string;
  provider: PaymentGatewayProvider;
  mode: PaymentInitiationMode;
  amountPaisa: number;
  merchantId: string;
  customerPhone?: string;
}): PaymentGatewayTxn {
  const safeAmount = Math.max(100, Math.round(params.amountPaisa));
  const merchantTxnRef = `ZB${params.provider.slice(0, 2)}${Date.now().toString().slice(-8)}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const nowIso = new Date().toISOString();
  const txn: PaymentGatewayTxn = {
    id: `pgt_${crypto.randomBytes(5).toString('hex')}`,
    tenantId: params.tenantId,
    orderId: params.orderId,
    provider: params.provider,
    mode: params.mode,
    merchantTxnRef,
    amountPaisa: safeAmount,
    refundedPaisa: 0,
    status: 'INITIATED',
    qrPayload: buildDynamicPaymentQrPayload({
      provider: params.provider,
      merchantId: params.merchantId,
      merchantTxnRef,
      amountPaisa: safeAmount,
    }),
    customerPhone: params.customerPhone?.trim() || undefined,
    ipnVerified: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  const list = txnsByTenant.get(params.tenantId) || [];
  list.unshift(txn);
  txnsByTenant.set(params.tenantId, list.slice(0, 200));
  return txn;
}

export function listPaymentGatewayTxns(tenantId: string): PaymentGatewayTxn[] {
  return txnsByTenant.get(tenantId) || [];
}

export function findPaymentGatewayTxnByRef(tenantId: string, merchantTxnRef: string): PaymentGatewayTxn | null {
  return (txnsByTenant.get(tenantId) || []).find((t) => t.merchantTxnRef === merchantTxnRef) || null;
}

export function verifyPaymentIpnSignature(secret: string | null, rawBody: string, providedSig: string): boolean {
  if (!secret || !providedSig) return false;
  return verifyHmacSha256Signature(secret, rawBody, providedSig);
}

/**
 * Builds balanced double-entry journal lines for settled digital payment clearing via Account 1020.
 * DR 1020 Digital Clearing (JazzCash/Easypaisa/Raast) === CR 1100 POS Clearing / Sales Receivable.
 */
export function buildPaymentClearingJournalLines(params: {
  provider: PaymentGatewayProvider;
  amountPaisa: number;
  merchantTxnRef: string;
}): JournalLine[] {
  const amt = Math.max(0, Math.round(params.amountPaisa));
  return [
    {
      accountCode: '1020',
      accountName: `Digital Payment Clearing (${params.provider})`,
      debitPaisa: amt,
      creditPaisa: 0,
    },
    {
      accountCode: '1100',
      accountName: `POS Tender Receivable (${params.merchantTxnRef})`,
      debitPaisa: 0,
      creditPaisa: amt,
    },
  ];
}

/**
 * Enforces bounded gateway refunds: refund cannot exceed remaining settled balance.
 */
export function validateGatewayRefundAmount(
  txn: Pick<PaymentGatewayTxn, 'status' | 'amountPaisa' | 'refundedPaisa'>,
  requestedRefundPaisa: number
): { ok: boolean; error?: string; remainingPaisa: number } {
  const remainingPaisa = Math.max(0, txn.amountPaisa - txn.refundedPaisa);
  if (txn.status !== 'SETTLED' && txn.status !== 'PARTIALLY_REFUNDED') {
    return { ok: false, error: 'TXN_NOT_SETTLED', remainingPaisa };
  }
  const cleanReq = Math.round(requestedRefundPaisa);
  if (!Number.isFinite(cleanReq) || cleanReq <= 0) {
    return { ok: false, error: 'INVALID_REFUND_AMOUNT', remainingPaisa };
  }
  if (cleanReq > remainingPaisa) {
    return {
      ok: false,
      error: `REFUND_EXCEEDS_SETTLED_BALANCE (requested ${cleanReq} > remaining ${remainingPaisa})`,
      remainingPaisa,
    };
  }
  return { ok: true, remainingPaisa };
}

/**
 * Sendqon P-07 R-47 compliance: detects sms.canceled / delivery.failed events and renders
 * bilingual Urdu/English restaurant notifications.
 */
export function isSendqonCanceledEvent(eventType: string): boolean {
  const norm = (eventType || '').trim().toLowerCase();
  return norm === 'sms.canceled' || norm === 'message.canceled' || norm === 'whatsapp.canceled';
}

export function renderBilingualSendqonTemplate(params: {
  templateKey: 'ORDER_READY' | 'RECEIPT_LINK' | 'COUPON_DROP' | 'KHATA_REMINDER';
  language: 'EN' | 'UR' | 'BILINGUAL';
  restaurantName: string;
  customerName?: string;
  orderNumber?: string;
  amountPkr?: string;
  couponCode?: string;
}): string {
  const guest = params.customerName || 'Valued Guest';
  const templates: Record<typeof params.templateKey, { en: string; ur: string }> = {
    ORDER_READY: {
      en: `${params.restaurantName}: Hi ${guest}, your order ${params.orderNumber || ''} is hot & ready for pickup!`,
      ur: `${params.restaurantName}: اسلام علیکم ${guest}، آپ کا آرڈر ${params.orderNumber || ''} تیار ہے!`,
    },
    RECEIPT_LINK: {
      en: `${params.restaurantName}: Thank you ${guest}! Paid Rs ${params.amountPkr || '0'} for order ${params.orderNumber || ''}.`,
      ur: `${params.restaurantName}: شکریہ ${guest}! آرڈر ${params.orderNumber || ''} کی ادائیگی Rs ${params.amountPkr || '0'} موصول ہو گئی۔`,
    },
    COUPON_DROP: {
      en: `${params.restaurantName}: Hi ${guest}, enjoy your personal single-use code ${params.couponCode || ''} on your next visit! Reply STOP to opt out.`,
      ur: `${params.restaurantName}: ${guest}، اگلے آرڈر پر اپنا ذاتی کوڈ ${params.couponCode || ''} استعمال کریں! بند کرنے کیلئے STOP لکھیں۔`,
    },
    KHATA_REMINDER: {
      en: `${params.restaurantName}: Friendly reminder for ${guest} — current Khata balance is Rs ${params.amountPkr || '0'}.`,
      ur: `${params.restaurantName}: یاد دہانی — ${guest}، آپ کا کھاتہ بیلنس Rs ${params.amountPkr || '0'} ہے۔`,
    },
  };
  const pair = templates[params.templateKey];
  if (params.language === 'EN') return pair.en;
  if (params.language === 'UR') return pair.ur;
  return `${pair.en}\n${pair.ur}`;
}

export function __resetPaymentGatewaysForTests(): void {
  txnsByTenant.clear();
}
