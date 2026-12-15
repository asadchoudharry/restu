import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { ModuleId } from '../../src/types/rektrs.ts';
import { isSqlConfigured, withPlatformTransaction, withTenantTransaction } from '../../src/db/index.ts';
import type { ProviderLifecycleStatus } from './foodpanda-auth.ts';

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
  idempotencyKey?: string;
  payload: Record<string, unknown>;
  status: OutboxJobStatus;
  providerState: ProviderLifecycleStatus;
  attempts: number;
  maxAttempts: number;
  nextRetryAt: string;
  lockedBy?: string | null;
  leaseExpiresAt?: string | null;
  heartbeatAt?: string | null;
  deadLetteredAt?: string | null;
  deadLetterReason?: string | null;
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
const outboxByTenant = new DurableTenantStore<IntegrationOutboxJob[]>('fiscal_outbox_jobs');
const fiscalUsinByTenant = new DurableTenantStore<FiscalUsinReceiptRecord[]>('fiscal_usin_receipts');

function isDurableSqlStoreEnabled(): boolean {
  return isSqlConfigured() && !process.env['NODE_TEST_CONTEXT'];
}

export function computeNextBackoffMs(attemptNumber: number): number {
  const idx = Math.max(0, Math.min(BACKOFF_SECONDS.length - 1, attemptNumber - 1));
  return BACKOFF_SECONDS[idx] * 1000;
}

export function buildFiscalUsin(authority: 'FBR' | 'PRA' | 'SRB' | 'KPRA', orderNumber: string): string {
  const cleanNum = orderNumber.replace(/[^A-Z0-9]/gi, '').slice(-8) || Date.now().toString().slice(-6);
  const hash = crypto
    .createHash('sha256')
    .update(`${authority}:${orderNumber}:${Date.now()}`)
    .digest('hex')
    .slice(0, 6)
    .toUpperCase();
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
  idempotencyKey?: string;
  payload: Record<string, unknown>;
  maxAttempts?: number;
  initialError?: string;
}): IntegrationOutboxJob {
  const list = outboxByTenant.get(params.tenantId) || [];
  if (params.idempotencyKey) {
    const duplicate = list.find((j) => j.idempotencyKey === params.idempotencyKey);
    if (duplicate) return duplicate;
  }

  const now = new Date();
  const job: IntegrationOutboxJob = {
    id: `out_${crypto.randomBytes(6).toString('hex')}`,
    tenantId: params.tenantId,
    providerId: params.providerId,
    jobType: params.jobType,
    referenceId: params.referenceId,
    idempotencyKey: params.idempotencyKey,
    payload: params.payload,
    status: params.initialError ? 'RETRYING' : 'PENDING',
    providerState: params.initialError ? 'FAILED' : 'JOB_QUEUED',
    attempts: params.initialError ? 1 : 0,
    maxAttempts: params.maxAttempts ?? 6,
    nextRetryAt: new Date(now.getTime() + (params.initialError ? computeNextBackoffMs(1) : 0)).toISOString(),
    lockedBy: null,
    leaseExpiresAt: null,
    heartbeatAt: null,
    deadLetteredAt: null,
    deadLetterReason: null,
    lastHttpStatus: null,
    lastError: params.initialError || null,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };

  list.unshift(job);
  outboxByTenant.set(params.tenantId, list.slice(0, 150));

  if (isDurableSqlStoreEnabled()) {
    void withTenantTransaction(job.tenantId, (client) =>
      client.query(
        `INSERT INTO integration_outbox_jobs
         (id, tenant_id, provider_id, job_type, reference_id, idempotency_key, payload_json,
          status, provider_state, attempts, max_attempts, next_retry_at, last_http_status, last_error, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12,$13,$14,$15,$16)
         ON CONFLICT DO NOTHING`,
        [
          job.id,
          job.tenantId,
          job.providerId,
          job.jobType,
          job.referenceId,
          job.idempotencyKey || null,
          JSON.stringify(job.payload),
          job.status,
          job.providerState,
          job.attempts,
          job.maxAttempts,
          job.nextRetryAt,
          job.lastHttpStatus,
          job.lastError,
          job.createdAt,
          job.updatedAt,
        ]
      )
    ).catch(() => {});
  }

  return job;
}

export function listIntegrationOutboxJobs(tenantId: string): IntegrationOutboxJob[] {
  return outboxByTenant.get(tenantId) || [];
}

/**
 * Claims due integration outbox jobs atomically using PostgreSQL `FOR UPDATE SKIP LOCKED`
 * with a bounded worker lease so concurrent replicas never double-dispatch the same job.
 */
export async function claimNextOutboxJobsFromSql(
  workerId: string,
  limit = 10,
  leaseSeconds = 60
): Promise<IntegrationOutboxJob[]> {
  if (!isDurableSqlStoreEnabled()) return [];
  const res = await withPlatformTransaction((client) => client.query<{
    id: string;
    tenant_id: string;
    provider_id: string;
    job_type: IntegrationOutboxJob['jobType'];
    reference_id: string;
    idempotency_key: string | null;
    payload_json: Record<string, unknown>;
    status: OutboxJobStatus;
    provider_state: ProviderLifecycleStatus;
    attempts: number;
    max_attempts: number;
    next_retry_at: Date;
    locked_by: string | null;
    lease_expires_at: Date | null;
    heartbeat_at: Date | null;
    dead_lettered_at: Date | null;
    dead_letter_reason: string | null;
    last_http_status: number | null;
    last_error: string | null;
    created_at: Date;
    updated_at: Date;
  }>(
    `WITH claimable AS (
       SELECT id
       FROM integration_outbox_jobs
       WHERE status IN ('PENDING', 'RETRYING')
         AND next_retry_at <= NOW()
         AND (lease_expires_at IS NULL OR lease_expires_at <= NOW())
       ORDER BY next_retry_at ASC
       LIMIT $2
       FOR UPDATE SKIP LOCKED
     )
     UPDATE integration_outbox_jobs j
     SET locked_by = $1,
         lease_expires_at = NOW() + ($3 || ' seconds')::interval,
         heartbeat_at = NOW(),
         provider_state = 'JOB_SUBMITTED',
         updated_at = NOW()
     FROM claimable
     WHERE j.id = claimable.id
     RETURNING j.*`,
    [workerId, Math.max(1, Math.min(100, limit)), String(Math.max(10, leaseSeconds))]
  ));

  return res.rows.map((r) => ({
    id: r.id,
    tenantId: r.tenant_id,
    providerId: r.provider_id,
    jobType: r.job_type,
    referenceId: r.reference_id,
    idempotencyKey: r.idempotency_key || undefined,
    payload: r.payload_json || {},
    status: r.status,
    providerState: r.provider_state || 'JOB_SUBMITTED',
    attempts: Number(r.attempts),
    maxAttempts: Number(r.max_attempts),
    nextRetryAt: new Date(r.next_retry_at).toISOString(),
    lockedBy: r.locked_by,
    leaseExpiresAt: r.lease_expires_at ? new Date(r.lease_expires_at).toISOString() : null,
    heartbeatAt: r.heartbeat_at ? new Date(r.heartbeat_at).toISOString() : null,
    deadLetteredAt: r.dead_lettered_at ? new Date(r.dead_lettered_at).toISOString() : null,
    deadLetterReason: r.dead_letter_reason,
    lastHttpStatus: r.last_http_status,
    lastError: r.last_error,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  }));
}

export async function heartbeatOutboxJobLease(
  workerId: string,
  jobId: string,
  leaseSeconds = 60
): Promise<boolean> {
  if (!isDurableSqlStoreEnabled()) return false;
  const res = await withPlatformTransaction((client) => client.query(
    `UPDATE integration_outbox_jobs
     SET heartbeat_at = NOW(),
         lease_expires_at = NOW() + ($3 || ' seconds')::interval,
         updated_at = NOW()
     WHERE id = $1 AND locked_by = $2 AND status IN ('PENDING', 'RETRYING')`,
    [jobId, workerId, String(Math.max(10, leaseSeconds))]
  ));
  return (res.rowCount || 0) > 0;
}

export function markOutboxJobAttempt(
  tenantId: string,
  jobId: string,
  result: {
    ok: boolean;
    httpStatus?: number | null;
    error?: string | null;
    providerState?: ProviderLifecycleStatus;
  }
): IntegrationOutboxJob | null {
  const list = outboxByTenant.get(tenantId) || [];
  const job = list.find((j) => j.id === jobId);
  if (!job) return null;
  const nowIso = new Date().toISOString();
  job.attempts += 1;
  job.lastHttpStatus = result.httpStatus ?? null;
  job.lockedBy = null;
  job.leaseExpiresAt = null;
  job.updatedAt = nowIso;

  if (result.ok) {
    job.status = 'SUCCEEDED';
    job.providerState = result.providerState || 'PROVIDER_COMPLETED';
    job.lastError = null;
  } else if (job.attempts >= job.maxAttempts) {
    job.status = 'DEAD_LETTER';
    job.providerState = 'FAILED';
    job.deadLetteredAt = nowIso;
    job.deadLetterReason = result.error || 'Max retry attempts exhausted';
    job.lastError = job.deadLetterReason;
  } else {
    job.status = 'RETRYING';
    job.providerState = 'FAILED';
    job.lastError = result.error || 'Transient delivery failure';
    job.nextRetryAt = new Date(Date.now() + computeNextBackoffMs(job.attempts)).toISOString();
  }

  if (isDurableSqlStoreEnabled()) {
    void withTenantTransaction(job.tenantId, (client) =>
      client.query(
        `UPDATE integration_outbox_jobs
         SET status = $3,
             provider_state = $4,
             attempts = $5,
             next_retry_at = $6,
             last_http_status = $7,
             last_error = $8,
             dead_lettered_at = $9,
             dead_letter_reason = $10,
             locked_by = NULL,
             lease_expires_at = NULL,
             updated_at = $11
         WHERE id = $1 AND tenant_id = $2`,
        [
          job.id,
          job.tenantId,
          job.status,
          job.providerState,
          job.attempts,
          job.nextRetryAt,
          job.lastHttpStatus,
          job.lastError,
          job.deadLetteredAt,
          job.deadLetterReason,
          job.updatedAt,
        ]
      )
    ).catch(() => {});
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

  if (isDurableSqlStoreEnabled()) {
    void withTenantTransaction(record.tenantId, (client) =>
      client.query(
        `INSERT INTO fiscal_usin_records
         (id, tenant_id, order_id, order_number, authority, module_id, usin, authority_invoice_no,
          endpoint_mode, status, taxable_paisa, cash_tax_paisa, digital_tax_paisa, total_paisa,
          qr_payload, retry_count, last_error, synced_at, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
        [
          record.id,
          record.tenantId,
          record.orderId,
          record.orderNumber,
          record.authority,
          record.moduleId,
          record.usin,
          record.authorityInvoiceNo,
          record.endpointMode,
          record.status,
          record.taxablePaisa,
          record.cashTaxPaisa,
          record.digitalTaxPaisa,
          record.totalPaisa,
          record.qrPayload,
          record.retryCount,
          record.lastError,
          record.syncedAt,
          record.createdAt,
        ]
      )
    ).catch(() => {});
  }

  const outboxJob = enqueueIntegrationOutboxJob({
    tenantId: params.tenantId,
    providerId: params.authority,
    jobType: 'FISCAL_USIN_SYNC',
    referenceId: usin,
    idempotencyKey: `fiscal:${params.orderId}:${params.authority}`,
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
