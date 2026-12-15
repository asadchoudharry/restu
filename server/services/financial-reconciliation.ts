/**
 * Phase 6 — Financial Integrity, Honest Provider Verification & Reconciliation
 *
 * Enforces:
 * 1. Honest provider status reporting: NEVER reports VERIFIED_LIVE / PAID / SYNCED
 *    without real non-placeholder credentials AND authoritative provider evidence.
 * 2. Strict payment settlement & refund guards (signed IPN / inquiry proof + integer paisa).
 * 3. Automated Trial Balance (Dr === Cr), Account 1020 Digital Clearing,
 *    Account 1205 Aggregator Receivable, and Fiscal Outbox reconciliation.
 * 4. Durable tenant-scoped persistence (PostgreSQL RLS + DurableTenantStore fallback).
 */
import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import { isSqlConfigured, sqlDb } from '../../src/db/index.ts';
import { DurableTenantStore } from './durable-module-store.ts';
import type {
  GatewayEnvironment,
  PaymentGatewayCredentials,
  PaymentGatewayProvider,
  PaymentGatewayTxn,
} from './payment-gateways.ts';
import type { TenantFiscalComplianceConfig } from './fiscal-zatca-engine.ts';
import { isPakistanNonFiler } from './fiscal-zatca-engine.ts';

export type ProviderCategory = 'PAYMENT' | 'FISCAL' | 'AGGREGATOR' | 'MESSAGING';
export type ProviderVerificationStatus =
  | 'CONFIG_MISSING'
  | 'UNVERIFIED'
  | 'VERIFIED_SANDBOX'
  | 'VERIFIED_LIVE'
  | 'FAILED';

export interface ProviderVerificationRecord {
  id: string;
  tenantId: string;
  providerCategory: ProviderCategory;
  providerCode: string;
  environment: GatewayEnvironment;
  verificationStatus: ProviderVerificationStatus;
  credentialFingerprintSha256?: string;
  authoritativeReceiptRef?: string;
  missingFields: string[];
  failureReason?: string;
  verifiedBy?: string;
  verifiedAt?: string;
  updatedAt: string;
}

export interface ReconciliationFinding {
  code: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  message: string;
  referenceId?: string;
  variancePaisa?: number;
}

export interface FinancialReconciliationRun {
  runId: string;
  tenantId: string;
  periodStart?: string;
  periodEnd?: string;
  trialBalanceDebitPaisa: number;
  trialBalanceCreditPaisa: number;
  trialBalanceBalanced: boolean;
  unbalancedJournalCount: number;
  clearing1020ExpectedPaisa: number;
  clearing1020SettledPaisa: number;
  clearing1020VariancePaisa: number;
  aggregator1205ExpectedPaisa: number;
  aggregator1205SettledPaisa: number;
  aggregator1205VariancePaisa: number;
  fiscalVerifiedCount: number;
  fiscalPendingCount: number;
  fiscalDeadLetterCount: number;
  provisionalFiscalOrderCount: number;
  status: 'BALANCED' | 'VARIANCE_DETECTED' | 'UNBALANCED_LEDGER';
  findings: ReconciliationFinding[];
  createdBy: string;
  createdAt: string;
}

export class UnverifiedSettlementError extends Error {
  public readonly code = 'UNVERIFIED_SETTLEMENT_REJECTED';
  public readonly statusCode = 422;
  constructor(message: string) {
    super(message);
    this.name = 'UnverifiedSettlementError';
  }
}

interface ReconStoreState {
  runs: FinancialReconciliationRun[];
  providerEvidence: Record<string, ProviderVerificationRecord>;
}

const reconStore = new DurableTenantStore<ReconStoreState>('financial-reconciliation');

function getOrCreateReconState(tenantId: string): ReconStoreState {
  const existing = reconStore.get(tenantId);
  if (existing) return existing;
  reconStore.set(tenantId, { runs: [], providerEvidence: {} });
  return reconStore.get(tenantId)!;
}

const PLACEHOLDER_TOKENS = [
  'demo',
  'test_placeholder',
  'changeme',
  'replace_me',
  'placeholder',
  'your_key',
  'your_secret',
  'xxxx',
  '000000',
  'dummy',
  'fake',
];

export function isNonPlaceholderSecret(value: unknown, minLen = 4): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length < minLen) return false;
  const lower = trimmed.toLowerCase();
  return !PLACEHOLDER_TOKENS.some((tok) => lower === tok || lower.includes(tok));
}

function fingerprintCredentials(obj: Record<string, unknown>): string {
  const canonical = JSON.stringify(
    Object.keys(obj)
      .sort()
      .reduce<Record<string, string>>((acc, k) => {
        const v = obj[k];
        if (v !== undefined && v !== null && String(v).trim() !== '') {
          acc[k] = String(v).trim();
        }
        return acc;
      }, {}),
  );
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function providerScopeKey(category: ProviderCategory, code: string, env: GatewayEnvironment): string {
  return `${category}:${code.toUpperCase()}:${env}`;
}

export function evaluatePaymentProviderReadiness(params: {
  tenantId: string;
  provider: PaymentGatewayProvider;
  environment: GatewayEnvironment;
  credentials: Partial<PaymentGatewayCredentials> | null | undefined;
}): ProviderVerificationRecord {
  const creds = params.credentials || {};
  const missing: string[] = [];

  if (params.provider === 'JAZZCASH') {
    if (!isNonPlaceholderSecret(creds.merchantId, 3)) missing.push('merchantId');
    if (!isNonPlaceholderSecret(creds.password, 4)) missing.push('password');
    if (!isNonPlaceholderSecret(creds.integritySalt, 6)) missing.push('integritySalt');
  } else if (params.provider === 'EASYPAISA') {
    if (!isNonPlaceholderSecret(creds.storeId, 2)) missing.push('storeId');
    if (!isNonPlaceholderSecret(creds.username, 2)) missing.push('username');
    if (!isNonPlaceholderSecret(creds.password, 4)) missing.push('password');
  } else if (params.provider === 'PAYFAST') {
    if (!isNonPlaceholderSecret(creds.merchantId, 2)) missing.push('merchantId');
    if (!isNonPlaceholderSecret(creds.securedKey, 6)) missing.push('securedKey');
  } else if (params.provider === 'RAAST') {
    if (!isNonPlaceholderSecret(creds.customBaseUrl, 8)) missing.push('customBaseUrl');
    if (!isNonPlaceholderSecret(creds.apiKey, 8)) missing.push('apiKey');
    if (!isNonPlaceholderSecret(creds.raastAlias, 10)) missing.push('raastAlias');
  }

  const now = new Date().toISOString();
  const state = getOrCreateReconState(params.tenantId);
  const scopeKey = providerScopeKey('PAYMENT', params.provider, params.environment);
  const prior = state.providerEvidence[scopeKey];
  const fp = missing.length === 0 ? fingerprintCredentials(creds as Record<string, unknown>) : undefined;

  if (missing.length > 0) {
    return {
      id: prior?.id || `pv-${crypto.randomUUID()}`,
      tenantId: params.tenantId,
      providerCategory: 'PAYMENT',
      providerCode: params.provider,
      environment: params.environment,
      verificationStatus: 'CONFIG_MISSING',
      missingFields: missing,
      failureReason: `Missing or placeholder credentials: ${missing.join(', ')}`,
      updatedAt: now,
    };
  }

  if (
    prior &&
    prior.credentialFingerprintSha256 === fp &&
    prior.authoritativeReceiptRef &&
    (prior.verificationStatus === 'VERIFIED_LIVE' || prior.verificationStatus === 'VERIFIED_SANDBOX')
  ) {
    return { ...prior, missingFields: [] };
  }

  return {
    id: prior?.id || `pv-${crypto.randomUUID()}`,
    tenantId: params.tenantId,
    providerCategory: 'PAYMENT',
    providerCode: params.provider,
    environment: params.environment,
    verificationStatus: 'UNVERIFIED',
    credentialFingerprintSha256: fp,
    missingFields: [],
    failureReason: 'Credentials configured, but live provider handshake/receipt has not been verified yet.',
    updatedAt: now,
  };
}

export function evaluateFiscalProviderReadiness(params: {
  tenantId: string;
  config: TenantFiscalComplianceConfig;
}): ProviderVerificationRecord {
  const now = new Date().toISOString();
  const cfg = params.config;
  const env: GatewayEnvironment =
    cfg.zatcaEnvironment === 'PRODUCTION' ||
    ['PRA', 'FBR', 'SRB', 'KPRA', 'BRA'].includes(cfg.regime)
      ? 'PRODUCTION'
      : 'SANDBOX';
  const state = getOrCreateReconState(params.tenantId);
  const scopeKey = providerScopeKey('FISCAL', cfg.regime, env);
  const prior = state.providerEvidence[scopeKey];

  if (isPakistanNonFiler(cfg)) {
    return {
      id: prior?.id || `pv-${crypto.randomUUID()}`,
      tenantId: params.tenantId,
      providerCategory: 'FISCAL',
      providerCode: 'PAKISTAN_NON_FILER',
      environment: 'PRODUCTION',
      verificationStatus: 'UNVERIFIED',
      missingFields: [],
      failureReason: 'Non-Filer mode active: tax is strictly 0% and fiscal authority reporting is disabled.',
      updatedAt: now,
    };
  }

  const missing: string[] = [];
  if (cfg.regime === 'ZATCA_PHASE2') {
    if (!isNonPlaceholderSecret(cfg.zatcaVatNumber, 15)) missing.push('zatcaVatNumber');
    if (!isNonPlaceholderSecret(cfg.zatcaBinarySecurityToken, 16)) missing.push('zatcaBinarySecurityToken');
    if (!isNonPlaceholderSecret(cfg.zatcaCsidSecret, 8)) missing.push('zatcaCsidSecret');
    if (!isNonPlaceholderSecret(cfg.zatcaPrivateKeyPem, 32)) missing.push('zatcaPrivateKeyPem');
  } else if (cfg.regime === 'ZATCA_PHASE1') {
    if (!isNonPlaceholderSecret(cfg.zatcaSellerName, 2)) missing.push('zatcaSellerName');
    if (!isNonPlaceholderSecret(cfg.zatcaVatNumber, 15)) missing.push('zatcaVatNumber');
  } else {
    // Pakistan PRA / FBR / SRB / KPRA / BRA
    if (!isNonPlaceholderSecret(cfg.posId, 3)) missing.push('posId');
    if (!isNonPlaceholderSecret(cfg.cloudEndpointUrl || cfg.localImsUrl, 8)) missing.push('cloudEndpointUrl');
    if (cfg.endpointMode === 'CLOUD' && !isNonPlaceholderSecret(cfg.cloudBearerToken, 8)) {
      missing.push('cloudBearerToken');
    }
  }

  if (missing.length > 0) {
    return {
      id: prior?.id || `pv-${crypto.randomUUID()}`,
      tenantId: params.tenantId,
      providerCategory: 'FISCAL',
      providerCode: cfg.regime,
      environment: env,
      verificationStatus: 'CONFIG_MISSING',
      missingFields: missing,
      failureReason: `Missing or placeholder fiscal credentials: ${missing.join(', ')}`,
      updatedAt: now,
    };
  }

  const fp = fingerprintCredentials({
    regime: cfg.regime,
    posId: cfg.posId,
    endpointUrl: cfg.cloudEndpointUrl || cfg.localImsUrl,
    vatNumber: cfg.zatcaVatNumber,
    hasToken: Boolean(cfg.cloudBearerToken || cfg.zatcaBinarySecurityToken),
  });

  if (
    prior &&
    prior.credentialFingerprintSha256 === fp &&
    prior.authoritativeReceiptRef &&
    (prior.verificationStatus === 'VERIFIED_LIVE' || prior.verificationStatus === 'VERIFIED_SANDBOX')
  ) {
    return { ...prior, missingFields: [] };
  }

  return {
    id: prior?.id || `pv-${crypto.randomUUID()}`,
    tenantId: params.tenantId,
    providerCategory: 'FISCAL',
    providerCode: cfg.regime,
    environment: env,
    verificationStatus: 'UNVERIFIED',
    credentialFingerprintSha256: fp,
    missingFields: [],
    failureReason: 'Fiscal credentials configured; awaiting authoritative authority response receipt.',
    updatedAt: now,
  };
}

export async function recordProviderVerificationEvidence(params: {
  tenantId: string;
  providerCategory: ProviderCategory;
  providerCode: string;
  environment: GatewayEnvironment;
  credentialFingerprintSha256: string;
  authoritativeReceiptRef: string;
  verifiedBy: string;
}): Promise<ProviderVerificationRecord> {
  const receipt = String(params.authoritativeReceiptRef || '').trim();
  if (!receipt || receipt.length < 4) {
    throw new UnverifiedSettlementError('Cannot mark provider verified without an authoritative provider receipt reference.');
  }

  const status: ProviderVerificationStatus =
    params.environment === 'PRODUCTION' ? 'VERIFIED_LIVE' : 'VERIFIED_SANDBOX';
  const now = new Date().toISOString();
  const state = getOrCreateReconState(params.tenantId);
  const scopeKey = providerScopeKey(params.providerCategory, params.providerCode, params.environment);

  const record: ProviderVerificationRecord = {
    id: state.providerEvidence[scopeKey]?.id || `pv-${crypto.randomUUID()}`,
    tenantId: params.tenantId,
    providerCategory: params.providerCategory,
    providerCode: params.providerCode.toUpperCase(),
    environment: params.environment,
    verificationStatus: status,
    credentialFingerprintSha256: params.credentialFingerprintSha256,
    authoritativeReceiptRef: receipt,
    missingFields: [],
    verifiedBy: params.verifiedBy,
    verifiedAt: now,
    updatedAt: now,
  };

  state.providerEvidence[scopeKey] = record;

  if (isSqlConfigured() && sqlDb) {
    try {
      await sqlDb.transaction(async (tx) => {
        await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${params.tenantId}, true)`);
        await tx.execute(sql`
          INSERT INTO provider_verification_evidence
            (id, tenant_id, provider_category, provider_code, environment, verification_status,
             credential_fingerprint_sha256, authoritative_receipt_ref, missing_fields_json,
             verified_by, verified_at, updated_at)
          VALUES (${record.id}, ${record.tenantId}, ${record.providerCategory}, ${record.providerCode},
                  ${record.environment}, ${record.verificationStatus}, ${record.credentialFingerprintSha256},
                  ${record.authoritativeReceiptRef}, '[]'::jsonb, ${record.verifiedBy}, ${record.verifiedAt}, ${record.updatedAt})
          ON CONFLICT (tenant_id, provider_category, provider_code, environment)
          DO UPDATE SET
            verification_status = EXCLUDED.verification_status,
            credential_fingerprint_sha256 = EXCLUDED.credential_fingerprint_sha256,
            authoritative_receipt_ref = EXCLUDED.authoritative_receipt_ref,
            missing_fields_json = '[]'::jsonb,
            failure_reason = NULL,
            verified_by = EXCLUDED.verified_by,
            verified_at = EXCLUDED.verified_at,
            updated_at = EXCLUDED.updated_at
        `);
      });
    } catch {
      // DurableTenantStore fallback already persisted
    }
  }

  return record;
}

export function listProviderVerificationEvidence(tenantId: string): ProviderVerificationRecord[] {
  const state = getOrCreateReconState(tenantId);
  return Object.values(state.providerEvidence).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * Enforces that a payment gateway transaction cannot be marked SETTLED/PAID
 * without cryptographic IPN or authoritative gateway inquiry verification.
 */
export function assertHonestSettlementTransition(params: {
  targetStatus: 'SETTLED' | 'PAID' | 'REFUNDED';
  signatureVerified: boolean;
  providerTxnId?: string;
  amountPaisa: number;
  alreadyRefundedPaisa?: number;
  settledAmountPaisa?: number;
}): void {
  if (!Number.isSafeInteger(params.amountPaisa) || params.amountPaisa <= 0) {
    throw new UnverifiedSettlementError('Payment amount must be a positive safe integer in paisa.');
  }
  if (params.targetStatus === 'SETTLED' || params.targetStatus === 'PAID') {
    if (!params.signatureVerified) {
      throw new UnverifiedSettlementError('Cannot mark transaction PAID/SETTLED without verified provider signature or inquiry proof.');
    }
    if (!params.providerTxnId || params.providerTxnId.trim().length < 3) {
      throw new UnverifiedSettlementError('Cannot mark transaction PAID/SETTLED without an authoritative providerTxnId.');
    }
  }
  if (params.targetStatus === 'REFUNDED') {
    const settled = params.settledAmountPaisa ?? 0;
    const prevRefunded = params.alreadyRefundedPaisa ?? 0;
    if (settled <= 0) {
      throw new UnverifiedSettlementError('Cannot refund an unsettled transaction.');
    }
    if (prevRefunded + params.amountPaisa > settled) {
      throw new UnverifiedSettlementError(
        `Refund ceiling exceeded: requested ${params.amountPaisa} + previous ${prevRefunded} > settled ${settled} paisa.`,
      );
    }
  }
}

export interface ReconciliationGatewayTxnInput {
  merchantTxnRef: string;
  status: PaymentGatewayTxn['status'];
  amountPaisa: number;
  refundedPaisa: number;
  ipnVerified?: boolean;
  ipnRawRef?: string | null;
  gatewayRetrievalRef?: string | null;
}

export interface ReconciliationInput {
  tenantId: string;
  createdBy: string;
  periodStart?: string;
  periodEnd?: string;
  journalEntries: Array<{
    id: string;
    lines: Array<{ accountCode: string; debitPaisa?: number; creditPaisa?: number }>;
  }>;
  paymentGatewayTxns: ReconciliationGatewayTxnInput[];
  aggregatorOrders?: Array<{ id: string; expectedNetPayoutPaisa: number; settledPayoutPaisa: number }>;
  fiscalOutbox?: Array<{ orderId?: string; invoiceNo?: string; status: string }>;
  orders?: Array<{ id: string; fiscalInvoiceNo?: string; status?: string }>;
}

export async function runTenantFinancialReconciliation(
  input: ReconciliationInput,
): Promise<FinancialReconciliationRun> {
  const findings: ReconciliationFinding[] = [];
  let totalDebit = 0;
  let totalCredit = 0;
  let unbalancedJournalCount = 0;
  let ledger1020Debit = 0;
  let ledger1020Credit = 0;
  let ledger1205Debit = 0;
  let ledger1205Credit = 0;

  for (const je of input.journalEntries || []) {
    let jeDr = 0;
    let jeCr = 0;
    for (const line of je.lines || []) {
      const dr = Math.trunc(Number(line.debitPaisa || 0));
      const cr = Math.trunc(Number(line.creditPaisa || 0));
      jeDr += dr;
      jeCr += cr;
      if (line.accountCode === '1020') {
        ledger1020Debit += dr;
        ledger1020Credit += cr;
      } else if (line.accountCode === '1205') {
        ledger1205Debit += dr;
        ledger1205Credit += cr;
      }
    }
    totalDebit += jeDr;
    totalCredit += jeCr;
    if (jeDr !== jeCr) {
      unbalancedJournalCount += 1;
      findings.push({
        code: 'UNBALANCED_JOURNAL_ENTRY',
        severity: 'CRITICAL',
        referenceId: je.id,
        variancePaisa: jeDr - jeCr,
        message: `Journal entry ${je.id} is out of balance (Dr ${jeDr} != Cr ${jeCr}).`,
      });
    }
  }

  const trialBalanceBalanced = totalDebit === totalCredit && unbalancedJournalCount === 0;

  let clearingExpected = 0;
  let clearingSettled = 0;
  for (const txn of input.paymentGatewayTxns || []) {
    const netAmount = Math.trunc(txn.amountPaisa || 0) - Math.trunc(txn.refundedPaisa || 0);
    if (txn.status === 'SETTLED') {
      clearingExpected += netAmount;
      clearingSettled += netAmount;
      const providerRef = txn.ipnRawRef || txn.gatewayRetrievalRef;
      if (!providerRef && !txn.ipnVerified) {
        findings.push({
          code: 'SETTLED_TXN_MISSING_PROVIDER_REF',
          severity: 'CRITICAL',
          referenceId: txn.merchantTxnRef,
          message: `Gateway txn ${txn.merchantTxnRef} marked SETTLED without verified IPN or provider retrieval ref.`,
        });
      }
    } else if (txn.status === 'INITIATED' || txn.status === 'PENDING') {
      clearingExpected += Math.trunc(txn.amountPaisa || 0);
    }
  }

  const gl1020Net = ledger1020Debit - ledger1020Credit;
  const clearingVariance = clearingExpected - clearingSettled;
  if (clearingVariance !== 0) {
    findings.push({
      code: 'CLEARING_1020_UNSETTLED_VARIANCE',
      severity: 'WARNING',
      variancePaisa: clearingVariance,
      message: `Digital payment clearing has ${clearingVariance} paisa pending settlement.`,
    });
  }
  if (gl1020Net !== 0 && clearingSettled > 0 && gl1020Net !== clearingSettled) {
    findings.push({
      code: 'CLEARING_1020_GL_MISMATCH',
      severity: 'WARNING',
      variancePaisa: gl1020Net - clearingSettled,
      message: `GL Account 1020 net (${gl1020Net}) differs from gateway settled net (${clearingSettled}).`,
    });
  }

  let aggExpected = 0;
  let aggSettled = 0;
  for (const ao of input.aggregatorOrders || []) {
    aggExpected += Math.trunc(ao.expectedNetPayoutPaisa || 0);
    aggSettled += Math.trunc(ao.settledPayoutPaisa || 0);
  }
  const aggVariance = aggExpected - aggSettled;
  if (aggVariance !== 0) {
    findings.push({
      code: 'AGGREGATOR_1205_RECEIVABLE_VARIANCE',
      severity: 'WARNING',
      variancePaisa: aggVariance,
      message: `Aggregator receivable Account 1205 has ${aggVariance} paisa unsettled (GL 1205 net: ${ledger1205Debit - ledger1205Credit}).`,
    });
  }

  let fiscalVerifiedCount = 0;
  let fiscalPendingCount = 0;
  let fiscalDeadLetterCount = 0;
  for (const f of input.fiscalOutbox || []) {
    const st = String(f.status || '').toUpperCase();
    if (st === 'SUCCEEDED' || st === 'SYNCED' || st === 'VERIFIED') {
      fiscalVerifiedCount += 1;
    } else if (st === 'DEAD_LETTER' || st === 'FAILED') {
      fiscalDeadLetterCount += 1;
    } else {
      fiscalPendingCount += 1;
    }
  }
  if (fiscalDeadLetterCount > 0) {
    findings.push({
      code: 'FISCAL_DEAD_LETTER_BACKLOG',
      severity: 'CRITICAL',
      message: `${fiscalDeadLetterCount} fiscal invoice(s) are in FAILED/DEAD_LETTER state and require recovery.`,
    });
  }

  let provisionalFiscalOrderCount = 0;
  for (const ord of input.orders || []) {
    if (typeof ord.fiscalInvoiceNo === 'string' && ord.fiscalInvoiceNo.startsWith('PROVISIONAL-')) {
      provisionalFiscalOrderCount += 1;
    }
  }
  if (provisionalFiscalOrderCount > 0) {
    findings.push({
      code: 'PROVISIONAL_FISCAL_INVOICES_PENDING',
      severity: 'WARNING',
      message: `${provisionalFiscalOrderCount} order(s) still hold PROVISIONAL-* fiscal numbers awaiting authority confirmation.`,
    });
  }

  const status: FinancialReconciliationRun['status'] = !trialBalanceBalanced
    ? 'UNBALANCED_LEDGER'
    : findings.some((f) => f.severity === 'CRITICAL' || f.severity === 'WARNING')
      ? 'VARIANCE_DETECTED'
      : 'BALANCED';

  const run: FinancialReconciliationRun = {
    runId: `recon-${crypto.randomUUID()}`,
    tenantId: input.tenantId,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    trialBalanceDebitPaisa: totalDebit,
    trialBalanceCreditPaisa: totalCredit,
    trialBalanceBalanced,
    unbalancedJournalCount,
    clearing1020ExpectedPaisa: clearingExpected,
    clearing1020SettledPaisa: clearingSettled,
    clearing1020VariancePaisa: clearingVariance,
    aggregator1205ExpectedPaisa: aggExpected,
    aggregator1205SettledPaisa: aggSettled,
    aggregator1205VariancePaisa: aggVariance,
    fiscalVerifiedCount,
    fiscalPendingCount,
    fiscalDeadLetterCount,
    provisionalFiscalOrderCount,
    status,
    findings,
    createdBy: input.createdBy,
    createdAt: new Date().toISOString(),
  };

  const state = getOrCreateReconState(input.tenantId);
  state.runs.unshift(run);
  if (state.runs.length > 200) state.runs.length = 200;

  if (isSqlConfigured() && sqlDb) {
    try {
      await sqlDb.transaction(async (tx) => {
        await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${input.tenantId}, true)`);
        await tx.execute(sql`
          INSERT INTO financial_reconciliation_runs
            (run_id, tenant_id, period_start, period_end,
             trial_balance_debit_paisa, trial_balance_credit_paisa, trial_balance_balanced,
             clearing_1020_expected_paisa, clearing_1020_settled_paisa, clearing_1020_variance_paisa,
             aggregator_1205_expected_paisa, aggregator_1205_settled_paisa, aggregator_1205_variance_paisa,
             fiscal_verified_count, fiscal_pending_count, fiscal_dead_letter_count,
             status, findings_json, created_by, created_at)
          VALUES (${run.runId}, ${run.tenantId}, ${run.periodStart || null}, ${run.periodEnd || null},
                  ${run.trialBalanceDebitPaisa}, ${run.trialBalanceCreditPaisa}, ${run.trialBalanceBalanced},
                  ${run.clearing1020ExpectedPaisa}, ${run.clearing1020SettledPaisa}, ${run.clearing1020VariancePaisa},
                  ${run.aggregator1205ExpectedPaisa}, ${run.aggregator1205SettledPaisa}, ${run.aggregator1205VariancePaisa},
                  ${run.fiscalVerifiedCount}, ${run.fiscalPendingCount}, ${run.fiscalDeadLetterCount},
                  ${run.status}, ${JSON.stringify(run.findings)}::jsonb, ${run.createdBy}, ${run.createdAt})
        `);
      });
    } catch {
      // DurableTenantStore fallback already persisted
    }
  }

  return run;
}

export function listFinancialReconciliationRuns(tenantId: string, limit = 25): FinancialReconciliationRun[] {
  const state = getOrCreateReconState(tenantId);
  return state.runs.slice(0, Math.max(1, Math.min(200, limit)));
}

export function requeueDeadLetterFiscalEntries<
  T extends { status: string; attempts?: number; lastError?: string; updatedAt?: string },
>(entries: T[]): { requeuedCount: number; skippedCount: number } {
  let requeuedCount = 0;
  let skippedCount = 0;
  const now = new Date().toISOString();
  for (const entry of entries || []) {
    const st = String(entry.status || '').toUpperCase();
    if (st === 'DEAD_LETTER' || st === 'FAILED') {
      entry.status = 'PENDING_LOCAL_IMS';
      entry.attempts = 0;
      entry.lastError = 'Re-queued for fiscal recovery by operator';
      entry.updatedAt = now;
      requeuedCount += 1;
    } else {
      skippedCount += 1;
    }
  }
  return { requeuedCount, skippedCount };
}

export function __resetFinancialReconciliationForTests(): void {
  reconStore.clear();
}
