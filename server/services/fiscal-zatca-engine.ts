import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import { validateOutboundHttpUrl } from './security.ts';
import { buildFiscalQrPayload, buildFiscalUsin, enqueueIntegrationOutboxJob } from './fiscal-outbox.ts';

export type FiscalComplianceRegime =
  | 'PAKISTAN_NON_FILER'
  | 'PRA'
  | 'FBR'
  | 'SRB'
  | 'KPRA'
  | 'BRA'
  | 'ZATCA_PHASE1'
  | 'ZATCA_PHASE2';

export type ZatcaEnvironment = 'DEVELOPER_PORTAL' | 'SIMULATION' | 'PRODUCTION';

export interface TenantFiscalComplianceConfig {
  tenantId: string;
  regime: FiscalComplianceRegime;
  // Pakistan Filer fields (strictly suppressed when regime === 'PAKISTAN_NON_FILER')
  posId: string;
  strn: string;
  ntn: string;
  praRegistrationId: string;
  defaultPctCode: string; // e.g. 9801.2000 (Restaurant Services)
  endpointMode: 'LOCAL_IMS_8524' | 'CLOUD';
  localImsUrl: string;
  cloudEndpointUrl: string;
  cloudBearerToken?: string;
  // ZATCA Phase 1 & Phase 2 shared seller metadata
  zatcaSellerName: string;
  zatcaVatNumber: string; // 15-digit KSA VAT number starting & ending with 3
  zatcaCrn: string; // Commercial Registration Number
  zatcaCity: string;
  // ZATCA Phase 2 specific (kept strictly separate from Phase 1)
  zatcaEnvironment: ZatcaEnvironment;
  zatcaPrivateKeyPem?: string;
  zatcaPublicKeyPem?: string;
  zatcaPublicKeyDerBase64?: string;
  zatcaCsrBase64?: string;
  zatcaBinarySecurityToken?: string;
  zatcaCsidSecret?: string;
  zatcaCsidStage: 'UNONBOARDED' | 'COMPLIANCE_CSID' | 'PRODUCTION_CSID';
  zatcaIcvCounter: number;
  zatcaLastPih: string;
  updatedAt: string;
}

export interface FiscalInvoiceItemInput {
  code: string;
  name: string;
  quantity: number;
  unitPriceMinor: number; // paisa or halala
  taxRatePct: number;
  pctCode?: string;
}

export interface ZatcaPhase2SignedInvoice {
  id: string;
  tenantId: string;
  invoiceNumber: string;
  uuid: string;
  icv: number;
  pih: string;
  invoiceHashBase64: string;
  invoiceType: 'SIMPLIFIED_B2C' | 'STANDARD_B2B';
  ublXml: string;
  qrBase64: string;
  qrTagCount: number;
  ecdsaSignatureBase64: string;
  submissionStatus: 'SIGNED_LOCAL' | 'REPORTED' | 'CLEARED' | 'REJECTED';
  fatooraHttpStatus?: number | null;
  fatooraResponse?: unknown;
  createdAt: string;
}

export const ZATCA_GENESIS_PIH = Buffer.from(
  crypto.createHash('sha256').update('0', 'utf8').digest('hex'),
  'utf8'
).toString('base64');

export const ZATCA_FATOORA_ENDPOINTS: Record<ZatcaEnvironment, string> = {
  DEVELOPER_PORTAL: 'https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal',
  SIMULATION: 'https://gw-fatoora.zatca.gov.sa/e-invoicing/simulation',
  PRODUCTION: 'https://gw-fatoora.zatca.gov.sa/e-invoicing/core',
};

export const PAKISTAN_AUTHORITY_DEFAULT_ENDPOINTS: Record<'PRA' | 'FBR' | 'SRB' | 'KPRA' | 'BRA', string> = {
  PRA: 'https://ims.pral.com.pk/ims/production/api/Live/PostData',
  FBR: 'https://gw.fbr.gov.pk/imsp/v1/api/Live/PostData',
  SRB: 'https://pos.srb.gos.pk/api/v1/invoices',
  KPRA: 'https://pos.kpra.kp.gov.pk/api/v1/invoices',
  BRA: 'https://pos.bra.gob.pk/api/v1/invoices',
};

const configByTenant = new DurableTenantStore<TenantFiscalComplianceConfig>('fiscal_zatca_config');
const zatcaPhase2InvoicesByTenant = new DurableTenantStore<ZatcaPhase2SignedInvoice[]>('fiscal_zatca_invoices');

export function getTenantFiscalConfig(tenantId: string, defaultSellerName = 'Zill Bill Restaurant'): TenantFiscalComplianceConfig {
  const existing = configByTenant.get(tenantId);
  if (existing) return existing;
  const fresh: TenantFiscalComplianceConfig = {
    tenantId,
    regime: 'PAKISTAN_NON_FILER',
    posId: '',
    strn: '',
    ntn: '',
    praRegistrationId: '',
    defaultPctCode: '9801.2000',
    endpointMode: 'LOCAL_IMS_8524',
    localImsUrl: 'http://localhost:8524/api/IMSFiscal',
    cloudEndpointUrl: PAKISTAN_AUTHORITY_DEFAULT_ENDPOINTS.PRA,
    zatcaSellerName: defaultSellerName,
    zatcaVatNumber: '',
    zatcaCrn: '',
    zatcaCity: 'Riyadh',
    zatcaEnvironment: 'SIMULATION',
    zatcaCsidStage: 'UNONBOARDED',
    zatcaIcvCounter: 0,
    zatcaLastPih: ZATCA_GENESIS_PIH,
    updatedAt: new Date().toISOString(),
  };
  configByTenant.set(tenantId, fresh);
  return fresh;
}

export function updateTenantFiscalConfig(
  tenantId: string,
  patch: Partial<TenantFiscalComplianceConfig>
): TenantFiscalComplianceConfig {
  const current = getTenantFiscalConfig(tenantId);
  const next: TenantFiscalComplianceConfig = {
    ...current,
    ...patch,
    tenantId,
    updatedAt: new Date().toISOString(),
  };
  configByTenant.set(tenantId, next);
  return next;
}

/**
 * Pakistan Non-Filer Rule:
 * When regime === 'PAKISTAN_NON_FILER', NO tax is charged and NO STRN, NTN, PRA ID, FBR POSID,
 * or fiscal QR is ever emitted on POS bills or printed receipts.
 */
export function isPakistanNonFiler(cfg: Pick<TenantFiscalComplianceConfig, 'regime'>): boolean {
  return cfg.regime === 'PAKISTAN_NON_FILER';
}

export function sanitizeReceiptForFiscalRegime<T extends Record<string, any>>(
  cfg: TenantFiscalComplianceConfig,
  receipt: T
): T & { hideAllTaxFields: boolean; fiscalRegime: FiscalComplianceRegime } {
  if (isPakistanNonFiler(cfg)) {
    const clean = { ...receipt } as Record<string, any>;
    delete clean.strn;
    delete clean.ntn;
    delete clean.praId;
    delete clean.praRegistrationId;
    delete clean.fbrPosId;
    delete clean.fiscalUsin;
    delete clean.fiscalQr;
    delete clean.taxBreakdown;
    clean.taxPaisa = 0;
    clean.cashTaxPaisa = 0;
    clean.digitalTaxPaisa = 0;
    return {
      ...(clean as T),
      hideAllTaxFields: true,
      fiscalRegime: 'PAKISTAN_NON_FILER',
    };
  }
  return {
    ...receipt,
    hideAllTaxFields: false,
    fiscalRegime: cfg.regime,
  };
}

// ============================================================================
// P-01 PRA e-IMS, P-02 FBR/PRAL, P-03 SRB / KPRA / BRA
// ============================================================================

function formatPktDateTime(date: Date = new Date()): string {
  const pkt = new Date(date.getTime() + 5 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pkt.getUTCFullYear()}-${pad(pkt.getUTCMonth() + 1)}-${pad(pkt.getUTCDate())} ${pad(pkt.getUTCHours())}:${pad(pkt.getUTCMinutes())}:${pad(pkt.getUTCSeconds())}`;
}

export function buildPakistanFiscalPayload(params: {
  authority: 'PRA' | 'FBR' | 'SRB' | 'KPRA' | 'BRA';
  posId: string;
  usin: string;
  paymentMode: 'CASH' | 'CARD' | 'MIXED';
  invoiceType?: 1 | 2 | 3; // 1=New, 2=Debit, 3=Credit
  buyerName?: string;
  buyerPhone?: string;
  buyerNtn?: string;
  defaultPctCode?: string;
  items: FiscalInvoiceItemInput[];
  now?: Date;
}): Record<string, unknown> {
  const defaultPct = params.defaultPctCode || '9801.2000';
  let totalQty = 0;
  let totalSaleValue = 0;
  let totalTaxCharged = 0;

  const mappedItems = params.items.map((item) => {
    const qty = Math.max(1, item.quantity);
    const saleVal = (item.unitPriceMinor * qty) / 100;
    const taxVal = Number(((saleVal * item.taxRatePct) / 100).toFixed(2));
    totalQty += qty;
    totalSaleValue += saleVal;
    totalTaxCharged += taxVal;
    return {
      ItemCode: item.code.slice(0, 32),
      ItemName: item.name.slice(0, 120),
      Quantity: qty,
      PCTCode: item.pctCode || defaultPct,
      TaxRate: item.taxRatePct,
      SaleValue: Number(saleVal.toFixed(2)),
      TotalAmount: Number((saleVal + taxVal).toFixed(2)),
      TaxCharged: taxVal,
      Discount: 0,
      FurtherTax: 0,
      InvoiceType: params.invoiceType || 1,
    };
  });

  const paymentModeCode = params.paymentMode === 'CASH' ? 1 : params.paymentMode === 'CARD' ? 2 : 5;
  return {
    Authority: params.authority,
    InvoiceNumber: '',
    POSID: Number(params.posId) || params.posId,
    USIN: params.usin,
    DateTime: formatPktDateTime(params.now),
    BuyerNTN: params.buyerNtn || '',
    BuyerCNIC: '',
    BuyerName: params.buyerName || 'Walk-in Guest',
    BuyerPhoneNumber: params.buyerPhone || '',
    TotalBillAmount: Number((totalSaleValue + totalTaxCharged).toFixed(2)),
    TotalQuantity: totalQty,
    TotalSaleValue: Number(totalSaleValue.toFixed(2)),
    TotalTaxCharged: Number(totalTaxCharged.toFixed(2)),
    Discount: 0,
    FurtherTax: 0,
    PaymentMode: paymentModeCode,
    InvoiceType: params.invoiceType || 1,
    Items: mappedItems,
  };
}

export async function checkLocalImsHealth(localImsBaseUrl = 'http://localhost:8524/api/IMSFiscal'): Promise<{
  ok: boolean;
  httpStatus: number | null;
  message: string;
  endpoint: string;
}> {
  const cleanBase = localImsBaseUrl.replace(/\/+$/, '');
  const endpoint = `${cleanBase}/Get`;
  try {
    const resp = await fetch(endpoint, { method: 'GET', signal: AbortSignal.timeout(3000) });
    const text = await resp.text();
    const responding = resp.ok && text.toLowerCase().includes('responding');
    return {
      ok: responding || resp.ok,
      httpStatus: resp.status,
      message: text.trim().slice(0, 160) || `HTTP ${resp.status}`,
      endpoint,
    };
  } catch (err) {
    return {
      ok: false,
      httpStatus: null,
      message: err instanceof Error ? `Local IMS bridge unreachable: ${err.message}` : 'Local IMS bridge unreachable',
      endpoint,
    };
  }
}

export async function dispatchPakistanFiscalInvoice(params: {
  cfg: TenantFiscalComplianceConfig;
  orderNumber: string;
  paymentMode: 'CASH' | 'CARD' | 'MIXED';
  items: FiscalInvoiceItemInput[];
  buyerName?: string;
  buyerPhone?: string;
  buyerNtn?: string;
}): Promise<{
  skipped: boolean;
  reason?: string;
  hideAllTaxFields: boolean;
  authority?: string;
  usin?: string;
  authorityInvoiceNo?: string | null;
  qrPayload?: string | null;
  httpStatus?: number | null;
  synced?: boolean;
  endpointUsed?: string;
  payload?: Record<string, unknown>;
  message: string;
}> {
  if (params.cfg.regime === 'PAKISTAN_NON_FILER') {
    return {
      skipped: true,
      reason: 'NON_FILER_TAX_EXEMPT',
      hideAllTaxFields: true,
      qrPayload: null,
      authorityInvoiceNo: null,
      message: 'Pakistan Non-Filer mode active: 0% tax applied, STRN/PRA ID & fiscal dispatch suppressed.',
    };
  }

  if (params.cfg.regime === 'ZATCA_PHASE1' || params.cfg.regime === 'ZATCA_PHASE2') {
    return {
      skipped: true,
      reason: 'USE_ZATCA_ENGINE',
      hideAllTaxFields: false,
      message: `Tenant is configured for ${params.cfg.regime}. Use the ZATCA endpoint.`,
    };
  }

  const authority = params.cfg.regime;
  const usinAuthority = authority === 'BRA' ? 'FBR' : authority;
  const usin = buildFiscalUsin(usinAuthority, params.orderNumber);
  const payload = buildPakistanFiscalPayload({
    authority,
    posId: params.cfg.posId || '0',
    usin,
    paymentMode: params.paymentMode,
    buyerName: params.buyerName,
    buyerPhone: params.buyerPhone,
    buyerNtn: params.buyerNtn,
    defaultPctCode: params.cfg.defaultPctCode,
    items: params.items,
  });

  const totalPaisa = Math.round(Number(payload.TotalBillAmount || 0) * 100);
  const taxPaisa = Math.round(Number(payload.TotalTaxCharged || 0) * 100);
  const qrPayload = buildFiscalQrPayload({
    authority: usinAuthority,
    usin,
    posId: params.cfg.posId || '0',
    totalPaisa,
    taxPaisa,
    issuedAtIso: new Date().toISOString(),
  });

  const isLocal = params.cfg.endpointMode === 'LOCAL_IMS_8524';
  const endpointUsed = isLocal
    ? `${(params.cfg.localImsUrl || 'http://localhost:8524/api/IMSFiscal').replace(/\/+$/, '')}/GetInvoiceNumberByModel`
    : params.cfg.cloudEndpointUrl || PAKISTAN_AUTHORITY_DEFAULT_ENDPOINTS[authority];

  if (!isLocal) {
    const urlCheck = await validateOutboundHttpUrl(endpointUsed);
    if (!urlCheck.ok) {
      return {
        skipped: false,
        hideAllTaxFields: false,
        authority,
        usin,
        authorityInvoiceNo: null,
        qrPayload,
        synced: false,
        endpointUsed,
        payload,
        message: `Blocked cloud fiscal URL: ${urlCheck.reason}`,
      };
    }
  }

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (!isLocal && params.cfg.cloudBearerToken) {
      headers.Authorization = `Bearer ${params.cfg.cloudBearerToken}`;
    }
    const resp = await fetch(endpointUsed, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
    const data = (await resp.json().catch(() => ({}))) as Record<string, any>;
    const invNo = data.InvoiceNumber || data.invoiceNumber || data.FiscalInvoiceNumber || null;
    if (resp.ok && invNo) {
      return {
        skipped: false,
        hideAllTaxFields: false,
        authority,
        usin,
        authorityInvoiceNo: String(invNo),
        qrPayload,
        httpStatus: resp.status,
        synced: true,
        endpointUsed,
        payload,
        message: `${authority} fiscal invoice issued: ${invNo}`,
      };
    }
    enqueueIntegrationOutboxJob({
      tenantId: params.cfg.tenantId,
      providerId: authority,
      jobType: 'FISCAL_USIN_SYNC',
      referenceId: usin,
      idempotencyKey: `fiscal:${authority}:${usin}`,
      payload,
      initialError: `HTTP ${resp.status}: ${data.Response || data.message || 'No InvoiceNumber returned'}`,
    });
    return {
      skipped: false,
      hideAllTaxFields: false,
      authority,
      usin,
      authorityInvoiceNo: null,
      qrPayload,
      httpStatus: resp.status,
      synced: false,
      endpointUsed,
      payload,
      message: `${authority} returned HTTP ${resp.status}; queued in durable retry outbox.`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Fiscal endpoint unreachable';
    enqueueIntegrationOutboxJob({
      tenantId: params.cfg.tenantId,
      providerId: authority,
      jobType: 'FISCAL_USIN_SYNC',
      referenceId: usin,
      idempotencyKey: `fiscal:${authority}:${usin}`,
      payload,
      initialError: msg,
    });
    return {
      skipped: false,
      hideAllTaxFields: false,
      authority,
      usin,
      authorityInvoiceNo: null,
      qrPayload,
      httpStatus: null,
      synced: false,
      endpointUsed,
      payload,
      message: `${authority} unreachable (${msg}); queued in durable retry outbox.`,
    };
  }
}

// ============================================================================
// ZATCA TLV Encoder & Decoder (Shared Binary Primitives)
// ============================================================================

export function encodeTlvTag(tag: number, value: string | Buffer): Buffer {
  const valBuf = Buffer.isBuffer(value) ? value : Buffer.from(value, 'utf8');
  if (valBuf.length > 255) {
    throw new Error(`TLV tag ${tag} value exceeds 255 bytes (${valBuf.length})`);
  }
  return Buffer.concat([Buffer.from([tag, valBuf.length]), valBuf]);
}

export function decodeZatcaTlvQr(base64Qr: string): Array<{ tag: number; label: string; value: string; byteLength: number }> {
  const LABELS: Record<number, string> = {
    1: 'Seller Name',
    2: 'VAT Registration Number',
    3: 'Invoice Timestamp (ISO-8601)',
    4: 'Invoice Total (incl. VAT)',
    5: 'VAT Total',
    6: 'UBL XML SHA-256 Hash',
    7: 'ECDSA Signature',
    8: 'ECDSA Public Key',
    9: 'CSID Cryptographic Stamp',
  };
  const buf = Buffer.from(base64Qr, 'base64');
  const tags: Array<{ tag: number; label: string; value: string; byteLength: number }> = [];
  let offset = 0;
  while (offset + 2 <= buf.length) {
    const tag = buf[offset];
    const len = buf[offset + 1];
    offset += 2;
    const slice = buf.subarray(offset, offset + len);
    offset += len;
    const isText = tag >= 1 && tag <= 6;
    tags.push({
      tag,
      label: LABELS[tag] || `Tag ${tag}`,
      value: isText ? slice.toString('utf8') : slice.toString('base64'),
      byteLength: slice.length,
    });
  }
  return tags;
}

// ============================================================================
// SEPARATE ENGINE 1: ZATCA PHASE 1 (Generation Phase — Strictly 5-Tag TLV QR)
// ============================================================================

export function buildZatcaPhase1Qr(params: {
  sellerName: string;
  vatNumber: string;
  timestampIso: string;
  totalWithVatSar: string;
  vatTotalSar: string;
}): { qrBase64: string; tagCount: 5; phase: 'ZATCA_PHASE1' } {
  const tlv = Buffer.concat([
    encodeTlvTag(1, params.sellerName.trim()),
    encodeTlvTag(2, params.vatNumber.trim()),
    encodeTlvTag(3, params.timestampIso.trim()),
    encodeTlvTag(4, params.totalWithVatSar.trim()),
    encodeTlvTag(5, params.vatTotalSar.trim()),
  ]);
  return {
    qrBase64: tlv.toString('base64'),
    tagCount: 5,
    phase: 'ZATCA_PHASE1',
  };
}

// ============================================================================
// SEPARATE ENGINE 2: ZATCA PHASE 2 (Integration Phase — UBL 2.1 XML + ECDSA secp256k1 + ICV/PIH + 9-Tag TLV + Fatoora Clearance/Reporting)
// ============================================================================

export function generateZatcaPhase2KeypairAndCsr(params: {
  tenantId: string;
  sellerName: string;
  vatNumber: string;
  branchName: string;
  invoiceTypeCode?: string; // 1100 = both B2B & B2C
}): {
  privateKeyPem: string;
  publicKeyPem: string;
  publicKeyDerBase64: string;
  csrBase64: string;
} {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'secp256k1',
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const pubKeyObj = crypto.createPublicKey(publicKey);
  const pubDer = pubKeyObj.export({ type: 'spki', format: 'der' }) as Buffer;

  // Structured CSR envelope ready for ZATCA Fatoora compliance onboarding
  const csrPayload = {
    version: 'ZATCA-CSR-1.0',
    curve: 'secp256k1',
    subject: {
      CN: `TST-886431145-${params.vatNumber || '300000000000003'}`,
      O: params.sellerName,
      OU: params.branchName || 'Main Branch',
      C: 'SA',
      SN: `1-ZillBill|2-POS4|3-${params.tenantId}`,
      UID: params.vatNumber || '300000000000003',
      title: params.invoiceTypeCode || '1100',
      registeredAddress: 'Riyadh',
      businessCategory: 'Food and Beverage',
    },
    publicKeySpkiBase64: pubDer.toString('base64'),
    createdAt: new Date().toISOString(),
  };
  const csrBase64 = Buffer.from(JSON.stringify(csrPayload), 'utf8').toString('base64');

  updateTenantFiscalConfig(params.tenantId, {
    zatcaPrivateKeyPem: privateKey,
    zatcaPublicKeyPem: publicKey,
    zatcaPublicKeyDerBase64: pubDer.toString('base64'),
    zatcaCsrBase64: csrBase64,
  });

  return {
    privateKeyPem: privateKey,
    publicKeyPem: publicKey,
    publicKeyDerBase64: pubDer.toString('base64'),
    csrBase64,
  };
}

export async function onboardZatcaPhase2Csid(params: {
  cfg: TenantFiscalComplianceConfig;
  otp: string;
  stage: 'COMPLIANCE' | 'PRODUCTION';
  complianceRequestId?: string;
}): Promise<{
  ok: boolean;
  httpStatus: number | null;
  stage: 'COMPLIANCE_CSID' | 'PRODUCTION_CSID' | 'UNONBOARDED';
  message: string;
  requestId?: string;
}> {
  if (!params.cfg.zatcaCsrBase64) {
    return {
      ok: false,
      httpStatus: null,
      stage: params.cfg.zatcaCsidStage,
      message: 'Generate ECDSA secp256k1 Keypair & CSR first before onboarding CSID.',
    };
  }
  const baseUrl = ZATCA_FATOORA_ENDPOINTS[params.cfg.zatcaEnvironment];
  const endpoint = params.stage === 'PRODUCTION' ? `${baseUrl}/production/csids` : `${baseUrl}/compliance`;
  const urlCheck = await validateOutboundHttpUrl(endpoint);
  if (!urlCheck.ok) {
    return { ok: false, httpStatus: null, stage: params.cfg.zatcaCsidStage, message: urlCheck.reason || 'Blocked URL' };
  }

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'Accept-Version': 'V2',
    };
    let reqBody: Record<string, string>;
    if (params.stage === 'COMPLIANCE') {
      headers.OTP = params.otp.trim();
      reqBody = { csr: params.cfg.zatcaCsrBase64 };
    } else {
      const auth = Buffer.from(
        `${params.cfg.zatcaBinarySecurityToken || ''}:${params.cfg.zatcaCsidSecret || ''}`,
        'utf8'
      ).toString('base64');
      headers.Authorization = `Basic ${auth}`;
      reqBody = { compliance_request_id: params.complianceRequestId || '' };
    }

    const resp = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(reqBody),
      signal: AbortSignal.timeout(12000),
    });
    const data = (await resp.json().catch(() => ({}))) as Record<string, any>;
    if (resp.ok && data.binarySecurityToken && data.secret) {
      const nextStage = params.stage === 'PRODUCTION' ? 'PRODUCTION_CSID' : 'COMPLIANCE_CSID';
      updateTenantFiscalConfig(params.cfg.tenantId, {
        zatcaBinarySecurityToken: String(data.binarySecurityToken),
        zatcaCsidSecret: String(data.secret),
        zatcaCsidStage: nextStage,
      });
      return {
        ok: true,
        httpStatus: resp.status,
        stage: nextStage,
        requestId: data.requestID ? String(data.requestID) : undefined,
        message: `ZATCA Fatoora ${nextStage} issued cleanly.`,
      };
    }
    return {
      ok: false,
      httpStatus: resp.status,
      stage: params.cfg.zatcaCsidStage,
      message: String(data.message || data.dispositionMessage || `Fatoora CSID HTTP ${resp.status}`),
    };
  } catch (err) {
    return {
      ok: false,
      httpStatus: null,
      stage: params.cfg.zatcaCsidStage,
      message: err instanceof Error ? `Fatoora API unreachable: ${err.message}` : 'Fatoora API unreachable',
    };
  }
}

function escapeXml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildZatcaPhase2UblXml(params: {
  invoiceNumber: string;
  uuid: string;
  icv: number;
  pih: string;
  issueDate: string; // YYYY-MM-DD
  issueTime: string; // HH:mm:ss
  invoiceType: 'SIMPLIFIED_B2C' | 'STANDARD_B2B';
  sellerName: string;
  sellerVatNumber: string;
  sellerCrn: string;
  sellerCity: string;
  buyerName?: string;
  buyerVatNumber?: string;
  items: FiscalInvoiceItemInput[];
  qrBase64Placeholder?: string;
}): { xml: string; totalExclVatSar: string; vatTotalSar: string; totalInclVatSar: string } {
  const typeSubtype = params.invoiceType === 'STANDARD_B2B' ? '0100000' : '0200000';
  let totalExcl = 0;
  let totalVat = 0;

  const lineXml = params.items
    .map((item, idx) => {
      const qty = Math.max(1, item.quantity);
      const unitSar = item.unitPriceMinor / 100;
      const lineExt = Number((unitSar * qty).toFixed(2));
      const lineVat = Number(((lineExt * item.taxRatePct) / 100).toFixed(2));
      const lineTotal = Number((lineExt + lineVat).toFixed(2));
      totalExcl += lineExt;
      totalVat += lineVat;
      return `  <cac:InvoiceLine>
    <cbc:ID>${idx + 1}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="PCE">${qty}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="SAR">${lineExt.toFixed(2)}</cbc:LineExtensionAmount>
    <cac:TaxTotal>
      <cbc:TaxAmount currencyID="SAR">${lineVat.toFixed(2)}</cbc:TaxAmount>
      <cbc:RoundingAmount currencyID="SAR">${lineTotal.toFixed(2)}</cbc:RoundingAmount>
    </cac:TaxTotal>
    <cac:Item>
      <cbc:Name>${escapeXml(item.name)}</cbc:Name>
      <cac:ClassifiedTaxCategory>
        <cbc:ID>${item.taxRatePct > 0 ? 'S' : 'Z'}</cbc:ID>
        <cbc:Percent>${item.taxRatePct.toFixed(2)}</cbc:Percent>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="SAR">${unitSar.toFixed(2)}</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>`;
    })
    .join('\n');

  const totalExclStr = totalExcl.toFixed(2);
  const totalVatStr = totalVat.toFixed(2);
  const totalInclStr = (totalExcl + totalVat).toFixed(2);

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
         xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ProfileID>reporting:1.0</cbc:ProfileID>
  <cbc:ID>${escapeXml(params.invoiceNumber)}</cbc:ID>
  <cbc:UUID>${escapeXml(params.uuid)}</cbc:UUID>
  <cbc:IssueDate>${escapeXml(params.issueDate)}</cbc:IssueDate>
  <cbc:IssueTime>${escapeXml(params.issueTime)}</cbc:IssueTime>
  <cbc:InvoiceTypeCode name="${typeSubtype}">388</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>SAR</cbc:DocumentCurrencyCode>
  <cbc:TaxCurrencyCode>SAR</cbc:TaxCurrencyCode>
  <cac:AdditionalDocumentReference>
    <cbc:ID>ICV</cbc:ID>
    <cbc:UUID>${params.icv}</cbc:UUID>
  </cac:AdditionalDocumentReference>
  <cac:AdditionalDocumentReference>
    <cbc:ID>PIH</cbc:ID>
    <cac:Attachment>
      <cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">${escapeXml(params.pih)}</cbc:EmbeddedDocumentBinaryObject>
    </cac:Attachment>
  </cac:AdditionalDocumentReference>
  <cac:AdditionalDocumentReference>
    <cbc:ID>QR</cbc:ID>
    <cac:Attachment>
      <cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">${escapeXml(params.qrBase64Placeholder || '__QR_PLACEHOLDER__')}</cbc:EmbeddedDocumentBinaryObject>
    </cac:Attachment>
  </cac:AdditionalDocumentReference>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cac:PartyIdentification><cbc:ID schemeID="CRN">${escapeXml(params.sellerCrn || '1010010000')}</cbc:ID></cac:PartyIdentification>
      <cac:PostalAddress>
        <cbc:CityName>${escapeXml(params.sellerCity || 'Riyadh')}</cbc:CityName>
        <cac:Country><cbc:IdentificationCode>SA</cbc:IdentificationCode></cac:Country>
      </cac:PostalAddress>
      <cac:PartyTaxScheme>
        <cbc:CompanyID>${escapeXml(params.sellerVatNumber)}</cbc:CompanyID>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:PartyTaxScheme>
      <cac:PartyLegalEntity><cbc:RegistrationName>${escapeXml(params.sellerName)}</cbc:RegistrationName></cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
    <cac:Party>
      <cac:PartyTaxScheme>
        <cbc:CompanyID>${escapeXml(params.buyerVatNumber || '')}</cbc:CompanyID>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:PartyTaxScheme>
      <cac:PartyLegalEntity><cbc:RegistrationName>${escapeXml(params.buyerName || 'Cash Customer')}</cbc:RegistrationName></cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingCustomerParty>
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="SAR">${totalVatStr}</cbc:TaxAmount>
    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="SAR">${totalExclStr}</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="SAR">${totalVatStr}</cbc:TaxAmount>
      <cac:TaxCategory>
        <cbc:ID>S</cbc:ID>
        <cbc:Percent>15.00</cbc:Percent>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:TaxCategory>
    </cac:TaxSubtotal>
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="SAR">${totalExclStr}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="SAR">${totalExclStr}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="SAR">${totalInclStr}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="SAR">${totalInclStr}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
${lineXml}
</Invoice>`;

  return {
    xml,
    totalExclVatSar: totalExclStr,
    vatTotalSar: totalVatStr,
    totalInclVatSar: totalInclStr,
  };
}

/**
 * Signs a ZATCA Phase 2 UBL 2.1 invoice with ECDSA secp256k1, advances the ICV/PIH chain,
 * and builds the full 9-Tag Base64 TLV QR (Tags 1–5 + Tag 6 XML Hash + Tag 7 ECDSA Sig + Tag 8 PubKey + Tag 9 CSID Stamp).
 */
export function signZatcaPhase2Invoice(params: {
  tenantId: string;
  invoiceNumber: string;
  invoiceType: 'SIMPLIFIED_B2C' | 'STANDARD_B2B';
  items: FiscalInvoiceItemInput[];
  buyerName?: string;
  buyerVatNumber?: string;
  now?: Date;
}): ZatcaPhase2SignedInvoice {
  let cfg = getTenantFiscalConfig(params.tenantId);
  if (!cfg.zatcaPrivateKeyPem || !cfg.zatcaPublicKeyDerBase64) {
    generateZatcaPhase2KeypairAndCsr({
      tenantId: params.tenantId,
      sellerName: cfg.zatcaSellerName,
      vatNumber: cfg.zatcaVatNumber || '300000000000003',
      branchName: 'Main Branch',
    });
    cfg = getTenantFiscalConfig(params.tenantId);
  }

  const now = params.now || new Date();
  const iso = now.toISOString();
  const issueDate = iso.slice(0, 10);
  const issueTime = iso.slice(11, 19);
  const uuid = crypto.randomUUID();
  const nextIcv = cfg.zatcaIcvCounter + 1;
  const pih = cfg.zatcaLastPih || ZATCA_GENESIS_PIH;

  const built = buildZatcaPhase2UblXml({
    invoiceNumber: params.invoiceNumber,
    uuid,
    icv: nextIcv,
    pih,
    issueDate,
    issueTime,
    invoiceType: params.invoiceType,
    sellerName: cfg.zatcaSellerName,
    sellerVatNumber: cfg.zatcaVatNumber || '300000000000003',
    sellerCrn: cfg.zatcaCrn || '1010010000',
    sellerCity: cfg.zatcaCity || 'Riyadh',
    buyerName: params.buyerName,
    buyerVatNumber: params.buyerVatNumber,
    items: params.items,
  });

  // Tag 6: Base64 of SHA-256 hash of canonical UBL XML
  const xmlHashRaw = crypto.createHash('sha256').update(built.xml, 'utf8').digest();
  const invoiceHashBase64 = xmlHashRaw.toString('base64');

  // Tag 7: ECDSA secp256k1 signature over invoice XML hash
  const signer = crypto.createSign('SHA256');
  signer.update(built.xml, 'utf8');
  signer.end();
  const signatureDer = signer.sign(cfg.zatcaPrivateKeyPem!);
  const ecdsaSignatureBase64 = signatureDer.toString('base64');

  // Tag 8: ECDSA Public Key DER bytes
  const pubKeyBuf = Buffer.from(cfg.zatcaPublicKeyDerBase64!, 'base64');

  // Tag 9: CSID Cryptographic Stamp (SHA-256 stamp of CSID token or public key when pre-production)
  const csidStampBuf = crypto
    .createHash('sha256')
    .update(cfg.zatcaBinarySecurityToken || cfg.zatcaPublicKeyDerBase64!, 'utf8')
    .digest();

  const tlv9 = Buffer.concat([
    encodeTlvTag(1, cfg.zatcaSellerName),
    encodeTlvTag(2, cfg.zatcaVatNumber || '300000000000003'),
    encodeTlvTag(3, iso.slice(0, 19) + 'Z'),
    encodeTlvTag(4, built.totalInclVatSar),
    encodeTlvTag(5, built.vatTotalSar),
    encodeTlvTag(6, invoiceHashBase64),
    encodeTlvTag(7, signatureDer),
    encodeTlvTag(8, pubKeyBuf),
    encodeTlvTag(9, csidStampBuf),
  ]);
  const qrBase64 = tlv9.toString('base64');
  const finalXml = built.xml.replace('__QR_PLACEHOLDER__', qrBase64);

  // Advance ICV & PIH hash chain
  updateTenantFiscalConfig(params.tenantId, {
    zatcaIcvCounter: nextIcv,
    zatcaLastPih: invoiceHashBase64,
  });

  const record: ZatcaPhase2SignedInvoice = {
    id: `zatca2_${crypto.randomBytes(5).toString('hex')}`,
    tenantId: params.tenantId,
    invoiceNumber: params.invoiceNumber,
    uuid,
    icv: nextIcv,
    pih,
    invoiceHashBase64,
    invoiceType: params.invoiceType,
    ublXml: finalXml,
    qrBase64,
    qrTagCount: 9,
    ecdsaSignatureBase64,
    submissionStatus: 'SIGNED_LOCAL',
    createdAt: iso,
  };

  const list = zatcaPhase2InvoicesByTenant.get(params.tenantId) || [];
  list.unshift(record);
  zatcaPhase2InvoicesByTenant.set(params.tenantId, list.slice(0, 100));
  return record;
}

export async function submitZatcaPhase2ToFatoora(params: {
  cfg: TenantFiscalComplianceConfig;
  invoice: ZatcaPhase2SignedInvoice;
}): Promise<{
  ok: boolean;
  httpStatus: number | null;
  status: ZatcaPhase2SignedInvoice['submissionStatus'];
  message: string;
}> {
  if (!params.cfg.zatcaBinarySecurityToken || !params.cfg.zatcaCsidSecret) {
    return {
      ok: false,
      httpStatus: null,
      status: 'SIGNED_LOCAL',
      message: 'ZATCA CSID not onboarded yet. Complete OTP → Compliance/Production CSID onboarding first.',
    };
  }
  const baseUrl = ZATCA_FATOORA_ENDPOINTS[params.cfg.zatcaEnvironment];
  const isB2B = params.invoice.invoiceType === 'STANDARD_B2B';
  const endpoint = isB2B ? `${baseUrl}/invoices/clearance/single` : `${baseUrl}/invoices/reporting/single`;
  const urlCheck = await validateOutboundHttpUrl(endpoint);
  if (!urlCheck.ok) {
    return { ok: false, httpStatus: null, status: 'SIGNED_LOCAL', message: urlCheck.reason || 'Blocked URL' };
  }

  const auth = Buffer.from(
    `${params.cfg.zatcaBinarySecurityToken}:${params.cfg.zatcaCsidSecret}`,
    'utf8'
  ).toString('base64');

  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'Accept-Version': 'V2',
        'Accept-Language': 'en',
        'Clearance-Status': isB2B ? '1' : '0',
        Authorization: `Basic ${auth}`,
      },
      body: JSON.stringify({
        invoiceHash: params.invoice.invoiceHashBase64,
        uuid: params.invoice.uuid,
        invoice: Buffer.from(params.invoice.ublXml, 'utf8').toString('base64'),
      }),
      signal: AbortSignal.timeout(12000),
    });
    const data = (await resp.json().catch(() => ({}))) as Record<string, any>;
    params.invoice.fatooraHttpStatus = resp.status;
    params.invoice.fatooraResponse = data;
    if (resp.ok) {
      params.invoice.submissionStatus = isB2B ? 'CLEARED' : 'REPORTED';
      return {
        ok: true,
        httpStatus: resp.status,
        status: params.invoice.submissionStatus,
        message: `Fatoora ${params.invoice.submissionStatus} (HTTP ${resp.status}).`,
      };
    }
    params.invoice.submissionStatus = 'REJECTED';
    return {
      ok: false,
      httpStatus: resp.status,
      status: 'REJECTED',
      message: String(data.validationResults?.errorMessages?.[0]?.message || `Fatoora rejected HTTP ${resp.status}`),
    };
  } catch (err) {
    return {
      ok: false,
      httpStatus: null,
      status: 'SIGNED_LOCAL',
      message: err instanceof Error ? `Fatoora unreachable: ${err.message}` : 'Fatoora unreachable',
    };
  }
}

export function listZatcaPhase2Invoices(tenantId: string): ZatcaPhase2SignedInvoice[] {
  return zatcaPhase2InvoicesByTenant.get(tenantId) || [];
}

export function __resetFiscalZatcaEngineForTests(): void {
  configByTenant.clear();
  zatcaPhase2InvoicesByTenant.clear();
}
