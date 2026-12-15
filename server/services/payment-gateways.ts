import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import { verifyHmacSha256Signature, validateOutboundHttpUrl } from './security.ts';
import type { JournalLine } from '../../src/types/rektrs.ts';

export type PaymentGatewayProvider = 'JAZZCASH' | 'EASYPAISA' | 'PAYFAST' | 'RAAST';
export type PaymentInitiationMode =
  | 'DYNAMIC_QR'
  | 'MPIN_PUSH'
  | 'MWALLET'
  | 'OTC'
  | 'HOSTED_CHECKOUT'
  | 'RAAST_RTP';
export type GatewayEnvironment = 'SANDBOX' | 'PRODUCTION';

export interface PaymentGatewayCredentials {
  provider: PaymentGatewayProvider;
  environment: GatewayEnvironment;
  customBaseUrl?: string;
  // JazzCash (P-04)
  merchantId?: string;
  password?: string;
  integritySalt?: string;
  // Easypaisa (P-05)
  storeId?: string;
  username?: string;
  // PayFast (P-06a)
  securedKey?: string;
  // Raast PSP (P-06b)
  raastAlias?: string; // IBAN or Raast Merchant ID
  merchantName?: string;
  merchantCity?: string;
  apiKey?: string;
  // Shared webhook/IPN secret
  ipnSecret?: string;
}

export interface PaymentGatewayTxn {
  id: string;
  tenantId: string;
  orderId?: string;
  provider: PaymentGatewayProvider;
  mode: PaymentInitiationMode;
  environment: GatewayEnvironment;
  merchantTxnRef: string;
  amountPaisa: number;
  refundedPaisa: number;
  status: 'INITIATED' | 'PENDING' | 'SETTLED' | 'FAILED' | 'PARTIALLY_REFUNDED' | 'REFUNDED';
  qrPayload: string;
  qrCrcValid?: boolean;
  customerPhone?: string;
  customerEmail?: string;
  ipnVerified: boolean;
  ipnRawRef?: string;
  journalEntryId?: string;
  liveExecuted?: boolean;
  gatewayHttpStatus?: number | null;
  gatewayResponseCode?: string | null;
  gatewayResponseMessage?: string | null;
  gatewayRetrievalRef?: string | null;
  checkoutUrl?: string | null;
  checkoutFormFields?: Record<string, string> | null;
  createdAt: string;
  updatedAt: string;
}

export const OFFICIAL_GATEWAY_ENDPOINTS: Record<
  PaymentGatewayProvider,
  { sandbox: string; production: string }
> = {
  JAZZCASH: {
    sandbox: 'https://sandbox.jazzcash.com.pk/ApplicationAPI/API',
    production: 'https://payments.jazzcash.com.pk/ApplicationAPI/API',
  },
  EASYPAISA: {
    sandbox: 'https://easypaystg.easypaisa.com.pk/easypay-service/rest/v4',
    production: 'https://easypay.easypaisa.com.pk/easypay-service/rest/v4',
  },
  PAYFAST: {
    sandbox: 'https://ipguat.apps.net.pk/Ecommerce/api/Transaction',
    production: 'https://ipg1.apps.net.pk/Ecommerce/api/Transaction',
  },
  RAAST: {
    sandbox: 'https://sandbox.raast-psp.pk/v1',
    production: 'https://api.raast-psp.pk/v1',
  },
};

const txnsByTenant = new DurableTenantStore<PaymentGatewayTxn[]>('payment_gateway_txns');

export function normalizePaymentProvider(raw: string): PaymentGatewayProvider | null {
  const up = (raw || '').trim().toUpperCase();
  if (up === 'JAZZCASH' || up === 'P-04') return 'JAZZCASH';
  if (up === 'EASYPAISA' || up === 'P-05') return 'EASYPAISA';
  if (up === 'PAYFAST' || up === 'P-06A') return 'PAYFAST';
  if (up === 'RAAST' || up === 'RAAST_QR' || up === 'P-06' || up === 'P-06B') return 'RAAST';
  return null;
}

export function resolveGatewayBaseUrl(
  provider: PaymentGatewayProvider,
  environment: GatewayEnvironment,
  customBaseUrl?: string
): string {
  const trimmed = (customBaseUrl || '').trim().replace(/\/+$/, '');
  if (trimmed) return trimmed;
  return environment === 'PRODUCTION'
    ? OFFICIAL_GATEWAY_ENDPOINTS[provider].production
    : OFFICIAL_GATEWAY_ENDPOINTS[provider].sandbox;
}

/**
 * Serializes/parses structured provider credentials stored inside the encrypted BYOC vault.
 */
export function serializeGatewaySecret(creds: Partial<PaymentGatewayCredentials>): string {
  return JSON.stringify(creds);
}

export function parseGatewaySecret(raw: string | null | undefined): Partial<PaymentGatewayCredentials> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return parsed as Partial<PaymentGatewayCredentials>;
    }
  } catch {
    // Legacy plain secret string stored before Phase 17 — treat as ipnSecret + integritySalt/apiKey
    return { ipnSecret: raw, integritySalt: raw, apiKey: raw, securedKey: raw };
  }
  return {};
}

// ============================================================================
// EMVCo CRC-16/CCITT-FALSE & SBP Raast Dynamic QR Specification (P-06)
// ============================================================================

/**
 * Computes EMVCo Merchant-Presented QR CRC-16/CCITT-FALSE checksum:
 * Polynomial 0x1021, initial value 0xFFFF, no reflection, no final XOR.
 */
export function computeEmvCoCrc16(input: string): string {
  let crc = 0xffff;
  const bytes = Buffer.from(input, 'utf8');
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function emvTag(id: string, value: string): string {
  const clean = value ?? '';
  const len = Buffer.byteLength(clean, 'utf8');
  return `${id}${String(len).padStart(2, '0')}${clean}`;
}

export function verifyEmvCoQrCrc(qrPayload: string): boolean {
  if (!qrPayload || qrPayload.length < 8) return false;
  const crcIndex = qrPayload.lastIndexOf('6304');
  if (crcIndex === -1 || crcIndex + 8 !== qrPayload.length) return false;
  const bodyWithHeader = qrPayload.slice(0, crcIndex + 4);
  const providedCrc = qrPayload.slice(crcIndex + 4).toUpperCase();
  return computeEmvCoCrc16(bodyWithHeader) === providedCrc;
}

/**
 * Builds an EMVCo / SBP Raast-compliant dynamic QR string with mandatory Tag 63 CRC-16/CCITT-FALSE.
 */
export function buildDynamicPaymentQrPayload(params: {
  provider: PaymentGatewayProvider;
  merchantId: string;
  merchantTxnRef: string;
  amountPaisa: number;
  merchantName?: string;
  merchantCity?: string;
}): string {
  const pkr = (Math.max(0, Math.round(params.amountPaisa)) / 100).toFixed(2);
  const mid = (params.merchantId || 'ZB-MERCHANT').replace(/[^A-Z0-9_.-]/gi, '').slice(0, 34);
  if (params.provider === 'RAAST') {
    const merchantAccountInfo = emvTag('00', 'pk.org.raast') + emvTag('01', mid);
    const additionalData = emvTag('05', params.merchantTxnRef.slice(0, 25));
    const mName = (params.merchantName || 'ZILL BILL RESTAURANT').replace(/[^A-Z0-9 .-]/gi, '').slice(0, 25) || 'MERCHANT';
    const mCity = (params.merchantCity || 'LAHORE').replace(/[^A-Z0-9 .-]/gi, '').slice(0, 15) || 'LAHORE';
    const withoutCrc =
      emvTag('00', '01') +
      emvTag('01', '12') + // Dynamic QR
      emvTag('26', merchantAccountInfo) +
      emvTag('52', '5812') + // MCC 5812: Eating Places & Restaurants
      emvTag('53', '586') + // ISO 4217 PKR
      emvTag('54', pkr) +
      emvTag('58', 'PK') +
      emvTag('59', mName) +
      emvTag('60', mCity) +
      emvTag('62', additionalData) +
      '6304';
    return `${withoutCrc}${computeEmvCoCrc16(withoutCrc)}`;
  }
  return `${params.provider.toLowerCase()}://pay?merchant=${encodeURIComponent(mid)}&ref=${encodeURIComponent(params.merchantTxnRef)}&amount=${pkr}&ccy=PKR`;
}

// ============================================================================
// P-04 JazzCash Official MWallet REST API v2.0 (HMAC-SHA256 pp_SecureHash)
// ============================================================================

/**
 * Formats a Date into JazzCash PKT (UTC+5) timestamp: yyyyMMddHHmmss
 */
export function formatPktTimestamp(date: Date = new Date()): string {
  const pktMs = date.getTime() + 5 * 60 * 60 * 1000;
  const d = new Date(pktMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`
  );
}

/**
 * Exact JazzCash pp_SecureHash algorithm:
 * 1. Exclude pp_SecureHash and any empty values.
 * 2. Sort remaining pp_* keys alphabetically by ASCII.
 * 3. Prepend Integrity Salt and join values with '&'.
 * 4. Compute HMAC-SHA256 using Integrity Salt as key, output uppercase hex.
 */
export function computeJazzCashSecureHash(
  fields: Record<string, string | number | undefined | null>,
  integritySalt: string
): string {
  const keys = Object.keys(fields)
    .filter((k) => k !== 'pp_SecureHash')
    .filter((k) => {
      const v = fields[k];
      return v !== undefined && v !== null && String(v).trim() !== '';
    })
    .sort();
  const parts = [integritySalt, ...keys.map((k) => String(fields[k]).trim())];
  const canonical = parts.join('&');
  return crypto.createHmac('sha256', integritySalt).update(canonical, 'utf8').digest('hex').toUpperCase();
}

export function verifyJazzCashSecureHash(
  fields: Record<string, string | number | undefined | null>,
  integritySalt: string
): boolean {
  const provided = String(fields.pp_SecureHash || '').trim().toUpperCase();
  if (!provided || !integritySalt) return false;
  const expected = computeJazzCashSecureHash(fields, integritySalt);
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function buildJazzCashMWalletPayload(params: {
  merchantId: string;
  password: string;
  integritySalt: string;
  merchantTxnRef: string;
  amountPaisa: number;
  billReference: string;
  description: string;
  mobileNumber: string;
  cnicLast6: string;
  now?: Date;
}): Record<string, string> {
  const now = params.now || new Date();
  const expiry = new Date(now.getTime() + 60 * 60 * 1000);
  const cleanPhone = params.mobileNumber.replace(/[^\d]/g, '').replace(/^92/, '0').slice(0, 11);
  const cleanCnic = params.cnicLast6.replace(/[^\d]/g, '').slice(-6);
  const fields: Record<string, string> = {
    pp_Amount: String(Math.max(100, Math.round(params.amountPaisa))),
    pp_BillReference: params.billReference.slice(0, 20),
    pp_CNIC: cleanCnic,
    pp_Description: params.description.slice(0, 120),
    pp_Language: 'EN',
    pp_MerchantID: params.merchantId,
    pp_MobileNumber: cleanPhone,
    pp_Password: params.password,
    pp_TxnCurrency: 'PKR',
    pp_TxnDateTime: formatPktTimestamp(now),
    pp_TxnExpiryDateTime: formatPktTimestamp(expiry),
    pp_TxnRefNo: params.merchantTxnRef.slice(0, 20),
  };
  fields.pp_SecureHash = computeJazzCashSecureHash(fields, params.integritySalt);
  return fields;
}

export async function executeJazzCashMWallet(params: {
  creds: PaymentGatewayCredentials;
  merchantTxnRef: string;
  amountPaisa: number;
  billReference: string;
  description: string;
  mobileNumber: string;
  cnicLast6: string;
}): Promise<{
  ok: boolean;
  settled: boolean;
  pending: boolean;
  httpStatus: number | null;
  responseCode: string;
  responseMessage: string;
  retrievalRef?: string;
  requestPayload?: Record<string, string>;
}> {
  if (!params.creds.merchantId || !params.creds.password || !params.creds.integritySalt) {
    return {
      ok: false,
      settled: false,
      pending: false,
      httpStatus: null,
      responseCode: 'CREDENTIALS_MISSING',
      responseMessage: 'JazzCash requires Merchant ID, Password, and Integrity Salt.',
    };
  }
  const baseUrl = resolveGatewayBaseUrl('JAZZCASH', params.creds.environment, params.creds.customBaseUrl);
  const endpoint = `${baseUrl}/2.0/Purchase/DoMWalletTransaction`;
  const urlCheck = await validateOutboundHttpUrl(endpoint);
  if (!urlCheck.ok) {
    return {
      ok: false,
      settled: false,
      pending: false,
      httpStatus: null,
      responseCode: 'BLOCKED_URL',
      responseMessage: `Blocked JazzCash URL: ${urlCheck.reason}`,
    };
  }

  const payload = buildJazzCashMWalletPayload({
    merchantId: params.creds.merchantId,
    password: params.creds.password,
    integritySalt: params.creds.integritySalt,
    merchantTxnRef: params.merchantTxnRef,
    amountPaisa: params.amountPaisa,
    billReference: params.billReference,
    description: params.description,
    mobileNumber: params.mobileNumber,
    cnicLast6: params.cnicLast6,
  });

  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12000),
    });
    const data = (await resp.json().catch(() => ({}))) as Record<string, any>;
    const code = String(data.pp_ResponseCode || resp.status);
    const msg = String(data.pp_ResponseMessage || `HTTP ${resp.status}`);
    const settled = resp.ok && code === '000';
    const pending = resp.ok && (code === '124' || code === '157');
    return {
      ok: settled || pending,
      settled,
      pending,
      httpStatus: resp.status,
      responseCode: code,
      responseMessage: msg,
      retrievalRef: data.pp_RetreivalReferenceNo ? String(data.pp_RetreivalReferenceNo) : undefined,
      requestPayload: { ...payload, pp_Password: '***' },
    };
  } catch (err) {
    return {
      ok: false,
      settled: false,
      pending: false,
      httpStatus: null,
      responseCode: 'NETWORK_ERROR',
      responseMessage: err instanceof Error ? err.message : 'JazzCash API unreachable',
    };
  }
}

export async function inquireJazzCashTxn(params: {
  creds: PaymentGatewayCredentials;
  merchantTxnRef: string;
}): Promise<{
  ok: boolean;
  settled: boolean;
  httpStatus: number | null;
  responseCode: string;
  responseMessage: string;
  retrievalRef?: string;
}> {
  if (!params.creds.merchantId || !params.creds.password || !params.creds.integritySalt) {
    return {
      ok: false,
      settled: false,
      httpStatus: null,
      responseCode: 'CREDENTIALS_MISSING',
      responseMessage: 'JazzCash Merchant ID, Password, and Integrity Salt are required for inquiry.',
    };
  }
  const baseUrl = resolveGatewayBaseUrl('JAZZCASH', params.creds.environment, params.creds.customBaseUrl);
  const endpoint = `${baseUrl}/PaymentInquiry/Inquire`;
  const urlCheck = await validateOutboundHttpUrl(endpoint);
  if (!urlCheck.ok) {
    return { ok: false, settled: false, httpStatus: null, responseCode: 'BLOCKED_URL', responseMessage: urlCheck.reason || 'Blocked URL' };
  }

  const fields: Record<string, string> = {
    pp_MerchantID: params.creds.merchantId,
    pp_Password: params.creds.password,
    pp_TxnRefNo: params.merchantTxnRef,
  };
  fields.pp_SecureHash = computeJazzCashSecureHash(fields, params.creds.integritySalt);

  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(fields),
      signal: AbortSignal.timeout(10000),
    });
    const data = (await resp.json().catch(() => ({}))) as Record<string, any>;
    const code = String(data.pp_PaymentResponseCode || data.pp_ResponseCode || resp.status);
    const settled = resp.ok && code === '000';
    return {
      ok: resp.ok,
      settled,
      httpStatus: resp.status,
      responseCode: code,
      responseMessage: String(data.pp_PaymentResponseMessage || data.pp_ResponseMessage || `HTTP ${resp.status}`),
      retrievalRef: data.pp_RetrievalReferenceNo ? String(data.pp_RetrievalReferenceNo) : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      settled: false,
      httpStatus: null,
      responseCode: 'NETWORK_ERROR',
      responseMessage: err instanceof Error ? err.message : 'JazzCash Inquiry unreachable',
    };
  }
}

export async function refundJazzCashTxn(params: {
  creds: PaymentGatewayCredentials;
  merchantTxnRef: string;
  amountPaisa: number;
  mpin?: string;
}): Promise<{
  ok: boolean;
  httpStatus: number | null;
  responseCode: string;
  responseMessage: string;
}> {
  if (!params.creds.merchantId || !params.creds.password || !params.creds.integritySalt) {
    return {
      ok: false,
      httpStatus: null,
      responseCode: 'CREDENTIALS_MISSING',
      responseMessage: 'JazzCash credentials missing for live refund.',
    };
  }
  const baseUrl = resolveGatewayBaseUrl('JAZZCASH', params.creds.environment, params.creds.customBaseUrl);
  const endpoint = `${baseUrl}/authorize/Refund`;
  const urlCheck = await validateOutboundHttpUrl(endpoint);
  if (!urlCheck.ok) {
    return { ok: false, httpStatus: null, responseCode: 'BLOCKED_URL', responseMessage: urlCheck.reason || 'Blocked URL' };
  }

  const fields: Record<string, string> = {
    pp_Amount: String(Math.round(params.amountPaisa)),
    pp_MerchantID: params.creds.merchantId,
    pp_MerchantMPIN: params.mpin || '',
    pp_Password: params.creds.password,
    pp_TxnCurrency: 'PKR',
    pp_TxnRefNo: params.merchantTxnRef,
  };
  fields.pp_SecureHash = computeJazzCashSecureHash(fields, params.creds.integritySalt);

  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(fields),
      signal: AbortSignal.timeout(10000),
    });
    const data = (await resp.json().catch(() => ({}))) as Record<string, any>;
    const code = String(data.pp_ResponseCode || resp.status);
    return {
      ok: resp.ok && code === '000',
      httpStatus: resp.status,
      responseCode: code,
      responseMessage: String(data.pp_ResponseMessage || `HTTP ${resp.status}`),
    };
  } catch (err) {
    return {
      ok: false,
      httpStatus: null,
      responseCode: 'NETWORK_ERROR',
      responseMessage: err instanceof Error ? err.message : 'JazzCash Refund unreachable',
    };
  }
}

// ============================================================================
// P-05 Easypaisa EasyPay REST API v4 (MA / OTC / Inquire)
// ============================================================================

export function buildEasypaisaCredentialsHeader(username: string, password: string): string {
  return Buffer.from(`${username}:${password}`, 'utf8').toString('base64');
}

export async function executeEasypaisaTransaction(params: {
  creds: PaymentGatewayCredentials;
  orderId: string;
  amountPaisa: number;
  transactionType: 'MA' | 'OTC';
  mobileAccountNo: string;
  emailAddress: string;
}): Promise<{
  ok: boolean;
  settled: boolean;
  pending: boolean;
  httpStatus: number | null;
  responseCode: string;
  responseMessage: string;
  retrievalRef?: string;
}> {
  if (!params.creds.storeId || !params.creds.username || !params.creds.password) {
    return {
      ok: false,
      settled: false,
      pending: false,
      httpStatus: null,
      responseCode: 'CREDENTIALS_MISSING',
      responseMessage: 'Easypaisa requires Store ID, Username, and Password.',
    };
  }
  const baseUrl = resolveGatewayBaseUrl('EASYPAISA', params.creds.environment, params.creds.customBaseUrl);
  const path = params.transactionType === 'OTC' ? '/initiate-otc-transaction' : '/initiate-ma-transaction';
  const endpoint = `${baseUrl}${path}`;
  const urlCheck = await validateOutboundHttpUrl(endpoint);
  if (!urlCheck.ok) {
    return { ok: false, settled: false, pending: false, httpStatus: null, responseCode: 'BLOCKED_URL', responseMessage: urlCheck.reason || 'Blocked URL' };
  }

  const cleanPhone = params.mobileAccountNo.replace(/[^\d]/g, '').replace(/^92/, '0').slice(0, 11);
  const payload = {
    orderId: params.orderId,
    storeId: params.creds.storeId,
    transactionAmount: (Math.max(100, Math.round(params.amountPaisa)) / 100).toFixed(2),
    transactionType: params.transactionType,
    mobileAccountNo: cleanPhone,
    emailAddress: params.emailAddress || 'receipts@zillbill.com',
  };

  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Credentials: buildEasypaisaCredentialsHeader(params.creds.username, params.creds.password),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12000),
    });
    const data = (await resp.json().catch(() => ({}))) as Record<string, any>;
    const code = String(data.responseCode || resp.status);
    const settled = resp.ok && code === '0000' && params.transactionType === 'MA';
    const pending = resp.ok && code === '0000' && params.transactionType === 'OTC';
    return {
      ok: resp.ok && code === '0000',
      settled,
      pending,
      httpStatus: resp.status,
      responseCode: code,
      responseMessage: String(data.responseDesc || `HTTP ${resp.status}`),
      retrievalRef: data.transactionId || data.paymentToken ? String(data.transactionId || data.paymentToken) : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      settled: false,
      pending: false,
      httpStatus: null,
      responseCode: 'NETWORK_ERROR',
      responseMessage: err instanceof Error ? err.message : 'Easypaisa EasyPay API unreachable',
    };
  }
}

export async function inquireEasypaisaTransaction(params: {
  creds: PaymentGatewayCredentials;
  orderId: string;
}): Promise<{
  ok: boolean;
  settled: boolean;
  httpStatus: number | null;
  responseCode: string;
  responseMessage: string;
  retrievalRef?: string;
}> {
  if (!params.creds.storeId || !params.creds.username || !params.creds.password) {
    return {
      ok: false,
      settled: false,
      httpStatus: null,
      responseCode: 'CREDENTIALS_MISSING',
      responseMessage: 'Easypaisa Store ID, Username, and Password are required for inquiry.',
    };
  }
  const baseUrl = resolveGatewayBaseUrl('EASYPAISA', params.creds.environment, params.creds.customBaseUrl);
  const endpoint = `${baseUrl}/inquire-transaction`;
  const urlCheck = await validateOutboundHttpUrl(endpoint);
  if (!urlCheck.ok) {
    return { ok: false, settled: false, httpStatus: null, responseCode: 'BLOCKED_URL', responseMessage: urlCheck.reason || 'Blocked URL' };
  }

  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Credentials: buildEasypaisaCredentialsHeader(params.creds.username, params.creds.password),
      },
      body: JSON.stringify({ orderId: params.orderId, storeId: params.creds.storeId }),
      signal: AbortSignal.timeout(10000),
    });
    const data = (await resp.json().catch(() => ({}))) as Record<string, any>;
    const code = String(data.responseCode || resp.status);
    const statusStr = String(data.transactionStatus || '').toUpperCase();
    const settled = resp.ok && code === '0000' && (statusStr === 'PAID' || statusStr === 'SUCCESS');
    return {
      ok: resp.ok,
      settled,
      httpStatus: resp.status,
      responseCode: code,
      responseMessage: String(data.responseDesc || statusStr || `HTTP ${resp.status}`),
      retrievalRef: data.transactionId ? String(data.transactionId) : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      settled: false,
      httpStatus: null,
      responseCode: 'NETWORK_ERROR',
      responseMessage: err instanceof Error ? err.message : 'Easypaisa Inquiry unreachable',
    };
  }
}

// ============================================================================
// P-06a PayFast Pakistan (GetAccessToken + Hosted Checkout + Validation Hash)
// ============================================================================

export function computePayFastValidationHash(params: {
  basketId: string;
  securedKey: string;
  merchantId: string;
  errCode: string;
}): string {
  const canonical = `${params.basketId}|${params.securedKey}|${params.merchantId}|${params.errCode}`;
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function verifyPayFastValidationHash(params: {
  basketId: string;
  securedKey: string;
  merchantId: string;
  errCode: string;
  providedHash: string;
}): boolean {
  if (!params.providedHash || !params.securedKey) return false;
  const expected = computePayFastValidationHash(params);
  const a = Buffer.from(params.providedHash.trim().toLowerCase(), 'utf8');
  const b = Buffer.from(expected.toLowerCase(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function requestPayFastAccessToken(params: {
  creds: PaymentGatewayCredentials;
  basketId: string;
  amountPaisa: number;
  customerEmail?: string;
  customerPhone?: string;
  returnBaseUrl?: string;
}): Promise<{
  ok: boolean;
  httpStatus: number | null;
  accessToken?: string;
  checkoutUrl?: string;
  checkoutFormFields?: Record<string, string>;
  responseCode: string;
  responseMessage: string;
}> {
  if (!params.creds.merchantId || !params.creds.securedKey) {
    return {
      ok: false,
      httpStatus: null,
      responseCode: 'CREDENTIALS_MISSING',
      responseMessage: 'PayFast requires Merchant ID and Secured Key.',
    };
  }
  const baseUrl = resolveGatewayBaseUrl('PAYFAST', params.creds.environment, params.creds.customBaseUrl);
  const tokenEndpoint = `${baseUrl}/GetAccessToken`;
  const urlCheck = await validateOutboundHttpUrl(tokenEndpoint);
  if (!urlCheck.ok) {
    return { ok: false, httpStatus: null, responseCode: 'BLOCKED_URL', responseMessage: urlCheck.reason || 'Blocked URL' };
  }

  const amountPkr = (Math.max(100, Math.round(params.amountPaisa)) / 100).toFixed(2);
  const formBody = new URLSearchParams({
    MERCHANT_ID: params.creds.merchantId,
    SECURED_KEY: params.creds.securedKey,
    BASKET_ID: params.basketId,
    TXNAMT: amountPkr,
    CURRENCY_CODE: 'PKR',
  });

  try {
    const resp = await fetch(tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: formBody.toString(),
      signal: AbortSignal.timeout(12000),
    });
    const data = (await resp.json().catch(() => ({}))) as Record<string, any>;
    const token = data.ACCESS_TOKEN ? String(data.ACCESS_TOKEN) : undefined;
    if (!resp.ok || !token) {
      return {
        ok: false,
        httpStatus: resp.status,
        responseCode: String(data.CODE || resp.status),
        responseMessage: String(data.MESSAGE || `PayFast GetAccessToken failed (HTTP ${resp.status})`),
      };
    }
    const checkoutUrl = `${baseUrl}/PostTransaction`;
    const returnBase = (params.returnBaseUrl || 'https://app.zillbill.com').replace(/\/+$/, '');
    const checkoutFormFields: Record<string, string> = {
      MERCHANT_ID: params.creds.merchantId,
      MERCHANT_NAME: params.creds.merchantName || 'Zill Bill Restaurant',
      TOKEN: token,
      PROCCODE: '00',
      TXNAMT: amountPkr,
      CURRENCY_CODE: 'PKR',
      BASKET_ID: params.basketId,
      ORDER_DATE: new Date().toISOString().slice(0, 19).replace('T', ' '),
      SUCCESS_URL: `${returnBase}/payments/success`,
      FAILURE_URL: `${returnBase}/payments/failed`,
      CHECKOUT_URL: `${returnBase}/api/v1/webhooks/payments/PAYFAST/ipn`,
      CUSTOMER_EMAIL_ADDRESS: params.customerEmail || 'guest@zillbill.com',
      CUSTOMER_MOBILE_NO: params.customerPhone || '',
      SIGNATURE: `ZB-${params.basketId}`,
      VERSION: 'MERCHANT-CART-0.1',
      TXNDESC: `POS Order ${params.basketId}`,
    };
    return {
      ok: true,
      httpStatus: resp.status,
      accessToken: token,
      checkoutUrl,
      checkoutFormFields,
      responseCode: '00',
      responseMessage: 'PayFast access token issued.',
    };
  } catch (err) {
    return {
      ok: false,
      httpStatus: null,
      responseCode: 'NETWORK_ERROR',
      responseMessage: err instanceof Error ? err.message : 'PayFast API unreachable',
    };
  }
}

// ============================================================================
// P-06b Raast PSP Dynamic QR / Request-to-Pay (RTP) Client
// ============================================================================

export async function executeRaastPspRequest(params: {
  creds: PaymentGatewayCredentials;
  merchantTxnRef: string;
  amountPaisa: number;
  mode: 'DYNAMIC_QR' | 'RAAST_RTP';
  customerAlias?: string;
}): Promise<{
  ok: boolean;
  httpStatus: number | null;
  qrPayload?: string;
  retrievalRef?: string;
  responseCode: string;
  responseMessage: string;
}> {
  if (!params.creds.apiKey || !params.creds.raastAlias) {
    return {
      ok: false,
      httpStatus: null,
      responseCode: 'CREDENTIALS_MISSING',
      responseMessage: 'Raast PSP requires Raast Merchant Alias/IBAN and PSP API Key.',
    };
  }
  const baseUrl = resolveGatewayBaseUrl('RAAST', params.creds.environment, params.creds.customBaseUrl);
  const endpoint = params.mode === 'RAAST_RTP' ? `${baseUrl}/rtp` : `${baseUrl}/qr/dynamic`;
  const urlCheck = await validateOutboundHttpUrl(endpoint);
  if (!urlCheck.ok) {
    return { ok: false, httpStatus: null, responseCode: 'BLOCKED_URL', responseMessage: urlCheck.reason || 'Blocked URL' };
  }

  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${params.creds.apiKey}`,
      },
      body: JSON.stringify({
        merchantAlias: params.creds.raastAlias,
        merchantTxnRef: params.merchantTxnRef,
        amountPkr: (Math.max(100, Math.round(params.amountPaisa)) / 100).toFixed(2),
        currency: 'PKR',
        customerAlias: params.customerAlias,
      }),
      signal: AbortSignal.timeout(12000),
    });
    const data = (await resp.json().catch(() => ({}))) as Record<string, any>;
    return {
      ok: resp.ok,
      httpStatus: resp.status,
      qrPayload: data.qrPayload ? String(data.qrPayload) : undefined,
      retrievalRef: data.raastTxnId || data.referenceId ? String(data.raastTxnId || data.referenceId) : undefined,
      responseCode: String(data.code || resp.status),
      responseMessage: String(data.message || `Raast PSP HTTP ${resp.status}`),
    };
  } catch (err) {
    return {
      ok: false,
      httpStatus: null,
      responseCode: 'NETWORK_ERROR',
      responseMessage: err instanceof Error ? err.message : 'Raast PSP unreachable',
    };
  }
}

// ============================================================================
// Core Transaction Store, IPN Verification & Accounting Clearing
// ============================================================================

export function initiatePaymentGatewayTxn(params: {
  tenantId: string;
  orderId?: string;
  provider: PaymentGatewayProvider;
  mode: PaymentInitiationMode;
  amountPaisa: number;
  merchantId: string;
  merchantName?: string;
  merchantCity?: string;
  environment?: GatewayEnvironment;
  customerPhone?: string;
  customerEmail?: string;
}): PaymentGatewayTxn {
  const safeAmount = Math.max(100, Math.round(params.amountPaisa));
  const merchantTxnRef = `ZB${params.provider.slice(0, 2)}${Date.now().toString().slice(-8)}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const nowIso = new Date().toISOString();
  const qrPayload = buildDynamicPaymentQrPayload({
    provider: params.provider,
    merchantId: params.merchantId,
    merchantTxnRef,
    amountPaisa: safeAmount,
    merchantName: params.merchantName,
    merchantCity: params.merchantCity,
  });
  const txn: PaymentGatewayTxn = {
    id: `pgt_${crypto.randomBytes(5).toString('hex')}`,
    tenantId: params.tenantId,
    orderId: params.orderId,
    provider: params.provider,
    mode: params.mode,
    environment: params.environment || 'SANDBOX',
    merchantTxnRef,
    amountPaisa: safeAmount,
    refundedPaisa: 0,
    status: 'INITIATED',
    qrPayload,
    qrCrcValid: params.provider === 'RAAST' ? verifyEmvCoQrCrc(qrPayload) : undefined,
    customerPhone: params.customerPhone?.trim() || undefined,
    customerEmail: params.customerEmail?.trim() || undefined,
    ipnVerified: false,
    liveExecuted: false,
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
 * Verifies IPN authenticity across all 4 providers:
 * - JazzCash native `pp_SecureHash` (sorted HMAC-SHA256 with Integrity Salt)
 * - PayFast native `validation_hash` (SHA-256 of BASKET_ID|SECURED_KEY|MERCHANT_ID|err_code)
 * - Standard `x-webhook-signature` HMAC-SHA256 fallback (Easypaisa/Raast/custom PSP)
 */
export function verifyProviderIpn(params: {
  provider: PaymentGatewayProvider;
  creds: Partial<PaymentGatewayCredentials>;
  rawBody: string;
  body: Record<string, any>;
  headerSignature: string;
}): { valid: boolean; method: string } {
  if (params.provider === 'JAZZCASH' && params.body?.pp_SecureHash && params.creds.integritySalt) {
    const ok = verifyJazzCashSecureHash(params.body, params.creds.integritySalt);
    return { valid: ok, method: 'JAZZCASH_PP_SECURE_HASH' };
  }
  if (
    params.provider === 'PAYFAST' &&
    params.body?.validation_hash &&
    params.creds.securedKey &&
    params.creds.merchantId
  ) {
    const ok = verifyPayFastValidationHash({
      basketId: String(params.body.basket_id || params.body.BASKET_ID || ''),
      securedKey: params.creds.securedKey,
      merchantId: params.creds.merchantId,
      errCode: String(params.body.err_code ?? '000'),
      providedHash: String(params.body.validation_hash),
    });
    return { valid: ok, method: 'PAYFAST_VALIDATION_HASH' };
  }
  const secret =
    params.creds.ipnSecret ||
    params.creds.integritySalt ||
    params.creds.securedKey ||
    params.creds.apiKey ||
    null;
  if (secret && params.headerSignature) {
    return {
      valid: verifyPaymentIpnSignature(secret, params.rawBody, params.headerSignature),
      method: 'HMAC_SHA256_HEADER',
    };
  }
  return { valid: false, method: 'NONE' };
}

/**
 * Builds balanced double-entry journal lines for settled digital payment clearing via Account 1020.
 * DR 1020 Digital Clearing (JazzCash/Easypaisa/PayFast/Raast) === CR 1100 POS Clearing / Sales Receivable.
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
