import crypto from 'crypto';
import type { ModuleId } from '../../src/types/rektrs.ts';

export type OutboxJobStatus = 'PENDING' | 'RETRYING' | 'SUCCEEDED' | 'DEAD_LETTER';

export interface IntegrationOutboxJob {
  id: string;
  tenantId: string;
  providerId: string;
  jobType:
    | 'FISCAL_USIN_SYNC'
    | 'AGGREGATOR_CATALOG_PUSH'
    | 'AGGREGATOR_86_SYNC'
    | 'AGGREGATOR_HOURS_SYNC'
    | 'PAYMENT_REFUND'
    | 'SENDQON_DISPATCH';
  referenceId: string;
  payload: Record<string, unknown>;
  status: OutboxJobStatus;
  attempts: number;
  maxAttempts: number;
  nextRetryAt: string;
  lastHttpStatus?: number | null;
  lastError?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FiscalUsinReceiptRecord {
  id: string;
  tenantId: string;
  orderId: string;
  orderNumber: string;
  authority: 'FBR' | 'PRA' | 'SRB' | 'KPRA';
  moduleId: ModuleId;
  usin: string;
  authorityInvoiceNo: string | null;
  endpointMode: 'CLOUD' | 'LOCAL_IMS_8524';
  status: 'SYNCED' | 'PENDING_LOCAL_IMS' | 'FAILED';
  taxablePaisa: number;
  cashTaxPaisa: number;
  digitalTaxPaisa: number;
  totalPaisa: number;
  qrPayload: string;
  retryCount: number;
  lastError?: string | null;
  createdAt: string;
  syncedAt?: string | null;
}

const BACKOFF_SECONDS = [30, 120, 600, 1800, 7200, 14400];
const outboxByTenant = new Map<string, IntegrationOutboxJob[]>();
const fiscalUsinByTenant = new Map<string, FiscalUsinReceiptRecord[]>();

export function computeNextBackoffMs(attemptNumber: number): number {
  const idx = Math.max(0, Math.min(BACKOFF_SECONDS.length - 1, attemptNumber - 1));
  return BACKOFF_SECONDS[idx] * 1000;
}

export function buildFiscalUsin(authority: 'FBR' | 'PRA' | 'SRB' | 'KPRA', orderNumber: string): string {
  const cleanNum = orderNumber.replace(/[^A-Z0-9]/gi, '').slice(-8) || Date.now().toString().slice(-6);
  const hash = crypto.createHash('sha256').update(`${authority}:${orderNumber}:${Date.now()}`).digest('hex').slice(0, 6).toUpperCase();
  return `${authority}-${cleanNum}-${hash}`;
}

/**
 * Generates thermal-printer-ready QR payload for FBR (P-01), PRA (P-02), SRB (P-03), or KPRA (P-09).
 */
export function buildFiscalQrPayload(params: {
  authority: 'FBR' | 'PRA' | 'SRB' | 'KPRA';
  usin: string;
  posId: string;
  totalPaisa: number;
  taxPaisa: number;
  issuedAtIso: string;
}): string {
  const totalPkr = (Math.max(0, Math.round(params.totalPaisa)) / 100).toFixed(2);
  const taxPkr = (Math.max(0, Math.round(params.taxPaisa)) / 100).toFixed(2);
  if (params.authority === 'PRA') {
    return `https://e.pra.punjab.gov.pk/IMS/VerifyInvoice?usin=${encodeURIComponent(params.usin)}&pos=${encodeURIComponent(params.posId)}&amt=${totalPkr}&tax=${taxPkr}`;
  }
  if (params.authority === 'SRB') {
    return `https://e.srb.gos.pk/pos/verify?usin=${encodeURIComponent(params.usin)}&pos=${encodeURIComponent(params.posId)}&amt=${totalPkr}`;
  }
  if (params.authority === 'KPRA') {
    return `https://kpra.kp.gov.pk/pos/verify?usin=${encodeURIComponent(params.usin)}&pos=${encodeURIComponent(params.posId)}&amt=${totalPkr}`;
  }
  return `https://iris.fbr.gov.pk/pos/verify?usin=${encodeURIComponent(params.usin)}&pos=${encodeURIComponent(params.posId)}&amt=${totalPkr}&tax=${taxPkr}&ts=${encodeURIComponent(params.issuedAtIso)}`;
}

/**
 * Resolves the PRA local IMS fallback URL (http://localhost:8524/api/IMSFiscal/GetInvoiceNumberByModel)
 * when cloud PRA endpoint is unreachable or configured for local POS bridge mode.
 */
export function resolvePraEndpointWithLocalFallback(configuredCloudUrl?: string): {
  primaryUrl: string;
  fallbackLocalImsUrl: string;
  endpointMode: 'CLOUD' | 'LOCAL_IMS_8524';
} {
  const fallbackLocalImsUrl = 'http://localhost:8524/api/IMSFiscal/GetInvoiceNumberByModel';
  const clean = (configuredCloudUrl || '').trim();
  if (!clean || clean.includes('localhost:8524') || clean.includes('127.0.0.1:8524')) {
    return {
      primaryUrl: fallbackLocalImsUrl,
      fallbackLocalImsUrl,
      endpointMode: 'LOCAL_IMS_8524',
    };
  }
  return {
    primaryUrl: clean,
    fallbackLocalImsUrl,
    endpointMode: 'CLOUD',
  };
}

export function enqueueIntegrationOutboxJob(params: {
  tenantId: string;
  providerId: string;
  jobType: IntegrationOutboxJob['jobType'];
  referenceId: string;
  payload: Record<string, unknown>;
  maxAttempts?: number;
  initialError?: string;
}): IntegrationOutboxJob {
  const now = new Date();
  const job: IntegrationOutboxJob = {
    id: `out_${crypto.randomBytes(6).toString('hex')}`,
    tenantId: params.tenantId,
    providerId: params.providerId,
    jobType: params.jobType,
    referenceId: params.referenceId,
    payload: params.payload,
    status: params.initialError ? 'RETRYING' : 'PENDING',
    attempts: params.initialError ? 1 : 0,
    maxAttempts: params.maxAttempts ?? 6,
    nextRetryAt: new Date(now.getTime() + (params.initialError ? computeNextBackoffMs(1) : 0)).toISOString(),
    lastHttpStatus: null,
    lastError: params.initialError || null,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
  const list = outboxByTenant.get(params.tenantId) || [];
  list.unshift(job);
  outboxByTenant.set(params.tenantId, list.slice(0, 150));
  return job;
}

export function listIntegrationOutboxJobs(tenantId: string): IntegrationOutboxJob[] {
  return outboxByTenant.get(tenantId) || [];
}

export function markOutboxJobAttempt(
  tenantId: string,
  jobId: string,
  result: { ok: boolean; httpStatus?: number | null; error?: string | null }
): IntegrationOutboxJob | null {
  const list = outboxByTenant.get(tenantId) || [];
  const job = list.find((j) => j.id === jobId);
  if (!job) return null;
  job.attempts += 1;
  job.lastHttpStatus = result.httpStatus ?? null;
  job.updatedAt = new Date().toISOString();
  if (result.ok) {
    job.status = 'SUCCEEDED';
    job.lastError = null;
  } else if (job.attempts >= job.maxAttempts) {
    job.status = 'DEAD_LETTER';
    job.lastError = result.error || 'Max retry attempts exhausted';
  } else {
    job.status = 'RETRYING';
    job.lastError = result.error || 'Transient delivery failure';
    job.nextRetryAt = new Date(Date.now() + computeNextBackoffMs(job.attempts)).toISOString();
  }
  return job;
}

export function recordFiscalUsinNonBlocking(params: {
  tenantId: string;
  orderId: string;
  orderNumber: string;
  authority: 'FBR' | 'PRA' | 'SRB' | 'KPRA';
  moduleId: ModuleId;
  posId: string;
  taxablePaisa: number;
  cashTaxPaisa: number;
  digitalTaxPaisa: number;
  totalPaisa: number;
  configuredCloudUrl?: string;
}): { record: FiscalUsinReceiptRecord; outboxJob: IntegrationOutboxJob } {
  const nowIso = new Date().toISOString();
  const usin = buildFiscalUsin(params.authority, params.orderNumber);
  const taxPaisa = Math.max(0, Math.round(params.cashTaxPaisa + params.digitalTaxPaisa));
  const endpointInfo =
    params.authority === 'PRA'
      ? resolvePraEndpointWithLocalFallback(params.configuredCloudUrl)
      : {
          primaryUrl: (params.configuredCloudUrl || '').trim() || 'https://gw.fbr.gov.pk/imsp/v1/api/Live/PostData',
          fallbackLocalImsUrl: '',
          endpointMode: 'CLOUD' as const,
        };

  const qrPayload = buildFiscalQrPayload({
    authority: params.authority,
    usin,
    posId: params.posId || 'POS-001',
    totalPaisa: params.totalPaisa,
    taxPaisa,
    issuedAtIso: nowIso,
  });

  const record: FiscalUsinReceiptRecord = {
    id: `fisc_${crypto.randomBytes(5).toString('hex')}`,
    tenantId: params.tenantId,
    orderId: params.orderId,
    orderNumber: params.orderNumber,
    authority: params.authority,
    moduleId: params.moduleId,
    usin,
    authorityInvoiceNo: null,
    endpointMode: endpointInfo.endpointMode,
    status: 'PENDING_LOCAL_IMS',
    taxablePaisa: Math.round(params.taxablePaisa),
    cashTaxPaisa: Math.round(params.cashTaxPaisa),
    digitalTaxPaisa: Math.round(params.digitalTaxPaisa),
    totalPaisa: Math.round(params.totalPaisa),
    qrPayload,
    retryCount: 0,
    lastError: null,
    createdAt: nowIso,
    syncedAt: null,
  };

  const list = fiscalUsinByTenant.get(params.tenantId) || [];
  list.unshift(record);
  fiscalUsinByTenant.set(params.tenantId, list.slice(0, 200));

  // Non-blocking outbox enqueue so POS checkout completes in <50ms even if tax authority API is offline
  const outboxJob = enqueueIntegrationOutboxJob({
    tenantId: params.tenantId,
    providerId: params.authority,
    jobType: 'FISCAL_USIN_SYNC',
    referenceId: usin,
    payload: {
      usin,
      orderId: params.orderId,
      orderNumber: params.orderNumber,
      primaryUrl: endpointInfo.primaryUrl,
      fallbackLocalImsUrl: endpointInfo.fallbackLocalImsUrl,
      cashTaxPaisa: record.cashTaxPaisa,
      digitalTaxPaisa: record.digitalTaxPaisa,
      totalPaisa: record.totalPaisa,
      qrPayload,
    },
  });

  return { record, outboxJob };
}

export function listFiscalUsinRecords(tenantId: string): FiscalUsinReceiptRecord[] {
  return fiscalUsinByTenant.get(tenantId) || [];
}

export function __resetFiscalOutboxForTests(): void {
  outboxByTenant.clear();
  fiscalUsinByTenant.clear();
}
