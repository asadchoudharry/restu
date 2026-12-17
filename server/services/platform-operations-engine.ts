import crypto from 'crypto';
import { DurableTenantStore } from './durable-module-store.ts';
import { roundMinorUnits, type SupportedBillingCurrency } from './billing-operations-engine.ts';

export type RevenueLineCategory = 'RECURRING' | 'ONE_TIME' | 'TAX' | 'PASS_THROUGH_ROYALTY';
export type FiscalAuthorityCode = 'FBR' | 'PRA' | 'SRB' | 'ZATCA' | 'UAE_FTA';
export type FiscalAdapterStatus = 'UNKNOWN' | 'UNCONFIGURED' | 'VERIFIED' | 'DEGRADED' | 'FAILED';
export type PlatformIntegrationKey = 'CRM' | 'SUPPORT_DESK' | 'SENTRY' | 'GRAFANA';
export type RolloutRingName = 'CANARY' | 'EARLY_ADOPTER' | 'GENERAL';

export const FISCAL_AUTHORITIES: FiscalAuthorityCode[] = ['FBR', 'PRA', 'SRB', 'ZATCA', 'UAE_FTA'];
export const PLATFORM_INTEGRATION_KEYS: PlatformIntegrationKey[] = ['CRM', 'SUPPORT_DESK', 'SENTRY', 'GRAFANA'];

export interface RecurringRevenueInputItem {
  tenantId: string;
  currency: SupportedBillingCurrency;
  category: RevenueLineCategory;
  openingMrrMinor: number;
  newMrrMinor: number;
  expansionMrrMinor: number;
  contractionMrrMinor: number;
  churnMrrMinor: number;
}

export interface CurrencyRevenueMetrics {
  currency: SupportedBillingCurrency;
  openingMrrMinor: number;
  newMrrMinor: number;
  expansionMrrMinor: number;
  contractionMrrMinor: number;
  churnMrrMinor: number;
  closingMrrMinor: number;
  arrMinor: number;
  /** Basis points (e.g. 9500 = 95.00%). Null when openingMrrMinor === 0 (zero-denominator safe). */
  grrBps: number | null;
  /** Basis points (e.g. 11200 = 112.00%). Null when openingMrrMinor === 0 (zero-denominator safe). */
  nrrBps: number | null;
  excludedNonRecurringCount: number;
}

export interface FxRateTable {
  baseCurrency: SupportedBillingCurrency;
  asOfDate: string;
  policyNote: string;
  /** Multiplier in 10,000 bps (e.g., 1 USD = 278.50 PKR => 2785000). */
  ratesToBasePer10000: Partial<Record<SupportedBillingCurrency, number>>;
}

export interface ModuleAttachMetric {
  moduleCode: string;
  activeTenantCount: number;
  totalTenantCount: number;
  attachRateBps: number | null;
}

export interface ReceivablesAgingBucket {
  currency: SupportedBillingCurrency;
  currentMinor: number;
  days1To30Minor: number;
  days31To60Minor: number;
  days61To90Minor: number;
  days90PlusMinor: number;
  totalOpenMinor: number;
  openInvoiceCount: number;
}

export interface TenantHealthSignal {
  id: string;
  tenantId: string;
  score0To100: number;
  riskBand: 'HEALTHY' | 'WATCH' | 'AT_RISK';
  signals: Array<{
    code: string;
    label: string;
    penalty: number;
    observedValue: number | boolean;
  }>;
  computedAt: string;
}

export interface SupportSession {
  id: string;
  tenantId: string;
  actorEmail: string;
  mfaVerifiedAt: string;
  reason: string;
  ticketRef: string;
  accessMode: 'READ_ONLY' | 'APPROVED_WRITE';
  writeApprovalRef: string | null;
  ttlMinutes: number;
  startedAt: string;
  expiresAt: string;
  revokedAt: string | null;
  revokedBy: string | null;
  status: 'ACTIVE' | 'EXPIRED' | 'REVOKED';
  tenantVisible: true;
}

export interface SupportAuditEntry {
  id: string;
  tenantId: string;
  sessionId: string;
  actorEmail: string;
  actionType: string;
  targetResource: string;
  wasMutating: boolean;
  outcome: 'ALLOWED' | 'BLOCKED_READ_ONLY' | 'BLOCKED_EXPIRED' | 'BLOCKED_REVOKED';
  createdAt: string;
}

export interface DeviceRelease {
  id: string;
  versionTag: string;
  artifactSha256: string;
  signatureHex: string;
  minCompatibleVersion: string;
  remoteWipeEnabled: false; // Invariant: never remote wipe by default
  status: 'DRAFT' | 'APPROVED' | 'ROLLED_OUT' | 'ROLLED_BACK';
  approvedBy: string | null;
  approvedAt: string | null;
  createdBy: string;
  createdAt: string;
}

export interface RolloutRing {
  id: string;
  ringName: RolloutRingName;
  targetPercent: number;
  maxErrorRateBps: number;
  maxCrashRateBps: number;
  activeReleaseId: string | null;
  previousStableReleaseId: string | null;
  status: 'IDLE' | 'ROLLING_OUT' | 'PAUSED' | 'ROLLED_BACK' | 'COMPLETED';
  updatedAt: string;
}

export interface RolloutEvent {
  id: string;
  ringId: string;
  releaseId: string;
  eventType:
    | 'ROLLOUT_STARTED'
    | 'HEALTH_PASS'
    | 'HEALTH_FAIL_AUTO_ROLLBACK'
    | 'PAUSED'
    | 'MANUAL_ROLLBACK'
    | 'COMPLETED';
  observedErrorRateBps: number;
  observedCrashRateBps: number;
  rollbackToReleaseId: string | null;
  actorEmail: string;
  createdAt: string;
}

export interface FiscalStatusRecord {
  id: string;
  tenantId: string;
  authority: FiscalAuthorityCode;
  adapterConfigured: boolean;
  status: FiscalAdapterStatus;
  lastError: string | null;
  checkedAt: string;
}

export interface ResellerAgreement {
  id: string;
  resellerId: string;
  resellerName: string;
  commissionBps: number;
  currency: SupportedBillingCurrency;
  status: 'ACTIVE' | 'PAUSED' | 'TERMINATED';
  effectiveFrom: string;
  createdBy: string;
  createdAt: string;
}

export interface ResellerAttribution {
  resellerId: string;
  tenantId: string;
  agreementId: string;
  attributedBy: string;
  attributedAt: string;
}

export interface PlatformIntegrationConfig {
  providerKey: PlatformIntegrationKey;
  enabled: boolean;
  endpointUrl: string | null;
  credentialsConfigured: boolean;
  lastValidationStatus: 'UNCONFIGURED' | 'VALIDATED' | 'FAILED';
  lastError: string | null;
  updatedBy: string;
  updatedAt: string;
}

export interface PlatformOperationsState {
  healthSignals: TenantHealthSignal[];
  supportSessions: SupportSession[];
  supportAudits: SupportAuditEntry[];
  deviceReleases: DeviceRelease[];
  rolloutRings: RolloutRing[];
  rolloutEvents: RolloutEvent[];
  fiscalStatuses: FiscalStatusRecord[];
  resellerAgreements: ResellerAgreement[];
  resellerAttributions: ResellerAttribution[];
  integrations: Record<PlatformIntegrationKey, PlatformIntegrationConfig>;
}

const PLATFORM_SCOPE_KEY = 'platform_global';
const platformOpsStore = new DurableTenantStore<PlatformOperationsState>('phase06_platform_operations');

class PlatformOpsError extends Error {
  statusCode: number;
  code: string;
  details?: unknown;
  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

function assertSuperAdmin(isSuperAdmin: boolean): void {
  if (!isSuperAdmin) {
    throw new PlatformOpsError(403, 'SUPER_ADMIN_ONLY', 'Platform operations require Super-Admin privileges.');
  }
}

function createInitialPlatformState(): PlatformOperationsState {
  const ts = nowIso();
  const makeIntegration = (providerKey: PlatformIntegrationKey): PlatformIntegrationConfig => ({
    providerKey,
    enabled: false,
    endpointUrl: null,
    credentialsConfigured: false,
    lastValidationStatus: 'UNCONFIGURED',
    lastError: 'Not configured.',
    updatedBy: 'system_seed',
    updatedAt: ts,
  });

  return {
    healthSignals: [],
    supportSessions: [],
    supportAudits: [],
    deviceReleases: [],
    rolloutRings: [
      {
        id: 'ring_canary',
        ringName: 'CANARY',
        targetPercent: 5,
        maxErrorRateBps: 100,
        maxCrashRateBps: 50,
        activeReleaseId: null,
        previousStableReleaseId: null,
        status: 'IDLE',
        updatedAt: ts,
      },
      {
        id: 'ring_early_adopter',
        ringName: 'EARLY_ADOPTER',
        targetPercent: 25,
        maxErrorRateBps: 100,
        maxCrashRateBps: 50,
        activeReleaseId: null,
        previousStableReleaseId: null,
        status: 'IDLE',
        updatedAt: ts,
      },
      {
        id: 'ring_general',
        ringName: 'GENERAL',
        targetPercent: 100,
        maxErrorRateBps: 75,
        maxCrashRateBps: 25,
        activeReleaseId: null,
        previousStableReleaseId: null,
        status: 'IDLE',
        updatedAt: ts,
      },
    ],
    rolloutEvents: [],
    fiscalStatuses: [],
    resellerAgreements: [],
    resellerAttributions: [],
    integrations: {
      CRM: makeIntegration('CRM'),
      SUPPORT_DESK: makeIntegration('SUPPORT_DESK'),
      SENTRY: makeIntegration('SENTRY'),
      GRAFANA: makeIntegration('GRAFANA'),
    },
  };
}

export function getPlatformOperationsState(scopeKey: string = PLATFORM_SCOPE_KEY): PlatformOperationsState {
  let state = platformOpsStore.get(scopeKey);
  if (!state) {
    state = createInitialPlatformState();
    platformOpsStore.set(scopeKey, state);
  }
  return state;
}

function savePlatformState(state: PlatformOperationsState, scopeKey: string = PLATFORM_SCOPE_KEY): void {
  platformOpsStore.set(scopeKey, state);
}

// ============================================================================
// 1. Real-Data Revenue, Cohort Retention, Attach Rate, Aging & Health Radar
// ============================================================================

export function computeRevenueMetricsFromRecords(
  items: RecurringRevenueInputItem[],
  fxTable?: FxRateTable
): {
  byCurrency: Record<string, CurrencyRevenueMetrics>;
  normalizedTotal: {
    baseCurrency: SupportedBillingCurrency;
    asOfDate: string;
    policyNote: string;
    closingMrrMinor: number;
    arrMinor: number;
  } | null;
} {
  const buckets = new Map<SupportedBillingCurrency, CurrencyRevenueMetrics>();

  for (const item of items) {
    let b = buckets.get(item.currency);
    if (!b) {
      b = {
        currency: item.currency,
        openingMrrMinor: 0,
        newMrrMinor: 0,
        expansionMrrMinor: 0,
        contractionMrrMinor: 0,
        churnMrrMinor: 0,
        closingMrrMinor: 0,
        arrMinor: 0,
        grrBps: null,
        nrrBps: null,
        excludedNonRecurringCount: 0,
      };
      buckets.set(item.currency, b);
    }

    // Strictly exclude one-time fees, taxes, and pass-through royalties from MRR/ARR
    if (item.category !== 'RECURRING') {
      b.excludedNonRecurringCount += 1;
      continue;
    }

    b.openingMrrMinor += Math.max(0, Math.trunc(item.openingMrrMinor));
    b.newMrrMinor += Math.max(0, Math.trunc(item.newMrrMinor));
    b.expansionMrrMinor += Math.max(0, Math.trunc(item.expansionMrrMinor));
    b.contractionMrrMinor += Math.max(0, Math.trunc(item.contractionMrrMinor));
    b.churnMrrMinor += Math.max(0, Math.trunc(item.churnMrrMinor));
  }

  const byCurrency: Record<string, CurrencyRevenueMetrics> = {};
  for (const [curr, b] of buckets.entries()) {
    b.closingMrrMinor = Math.max(
      0,
      b.openingMrrMinor + b.newMrrMinor + b.expansionMrrMinor - b.contractionMrrMinor - b.churnMrrMinor
    );
    b.arrMinor = b.closingMrrMinor * 12;

    // Zero denominator handling: never produce NaN or Infinity
    if (b.openingMrrMinor === 0) {
      b.grrBps = null;
      b.nrrBps = null;
    } else {
      const retainedGross = Math.max(0, b.openingMrrMinor - b.contractionMrrMinor - b.churnMrrMinor);
      const retainedNet = Math.max(
        0,
        b.openingMrrMinor + b.expansionMrrMinor - b.contractionMrrMinor - b.churnMrrMinor
      );
      b.grrBps = Math.min(10000, roundMinorUnits(retainedGross * 10000, b.openingMrrMinor, 'HALF_UP'));
      b.nrrBps = roundMinorUnits(retainedNet * 10000, b.openingMrrMinor, 'HALF_UP');
    }
    byCurrency[curr] = b;
  }

  let normalizedTotal: {
    baseCurrency: SupportedBillingCurrency;
    asOfDate: string;
    policyNote: string;
    closingMrrMinor: number;
    arrMinor: number;
  } | null = null;

  if (fxTable) {
    if (!fxTable.asOfDate?.trim() || !fxTable.policyNote?.trim()) {
      throw new PlatformOpsError(400, 'FX_POLICY_REQUIRED', 'Dated FX table and disclosed policy note are required.');
    }
    let totalClosing = 0;
    for (const [curr, b] of buckets.entries()) {
      if (curr === fxTable.baseCurrency) {
        totalClosing += b.closingMrrMinor;
      } else {
        const rate = fxTable.ratesToBasePer10000[curr];
        if (!rate || rate <= 0) {
          throw new PlatformOpsError(
            400,
            'CROSS_CURRENCY_SUM_FORBIDDEN',
            `Missing dated FX rate for ${curr} -> ${fxTable.baseCurrency}; refusing silent cross-currency summation.`
          );
        }
        totalClosing += roundMinorUnits(b.closingMrrMinor * rate, 10000, 'HALF_UP');
      }
    }
    normalizedTotal = {
      baseCurrency: fxTable.baseCurrency,
      asOfDate: fxTable.asOfDate,
      policyNote: fxTable.policyNote,
      closingMrrMinor: totalClosing,
      arrMinor: totalClosing * 12,
    };
  }

  return { byCurrency, normalizedTotal };
}

export function computeModuleAttachRates(
  tenants: Array<{ tenantId: string; activeModules: string[] }>,
  moduleCodes: string[]
): ModuleAttachMetric[] {
  const total = tenants.length;
  return moduleCodes.map((code) => {
    const activeCount = tenants.filter((t) => t.activeModules.includes(code)).length;
    return {
      moduleCode: code,
      activeTenantCount: activeCount,
      totalTenantCount: total,
      attachRateBps: total === 0 ? null : roundMinorUnits(activeCount * 10000, total, 'HALF_UP'),
    };
  });
}

export function computeReceivablesAgingByCurrency(
  invoices: Array<{ currency: SupportedBillingCurrency; balanceDueMinor: number; dueAt: string; status: string }>,
  asOfMs: number = Date.now()
): Record<string, ReceivablesAgingBucket> {
  const out: Record<string, ReceivablesAgingBucket> = {};
  for (const inv of invoices) {
    if ((inv.status !== 'OPEN' && inv.status !== 'PARTIALLY_PAID') || inv.balanceDueMinor <= 0) continue;
    let bucket = out[inv.currency];
    if (!bucket) {
      bucket = {
        currency: inv.currency,
        currentMinor: 0,
        days1To30Minor: 0,
        days31To60Minor: 0,
        days61To90Minor: 0,
        days90PlusMinor: 0,
        totalOpenMinor: 0,
        openInvoiceCount: 0,
      };
      out[inv.currency] = bucket;
    }
    const overdueDays = Math.floor((asOfMs - Date.parse(inv.dueAt)) / 86400000);
    if (overdueDays <= 0) bucket.currentMinor += inv.balanceDueMinor;
    else if (overdueDays <= 30) bucket.days1To30Minor += inv.balanceDueMinor;
    else if (overdueDays <= 60) bucket.days31To60Minor += inv.balanceDueMinor;
    else if (overdueDays <= 90) bucket.days61To90Minor += inv.balanceDueMinor;
    else bucket.days90PlusMinor += inv.balanceDueMinor;
    bucket.totalOpenMinor += inv.balanceDueMinor;
    bucket.openInvoiceCount += 1;
  }
  return out;
}

export function evaluateTenantHealthSignal(
  input: {
    tenantId: string;
    overdueInvoiceCount: number;
    walletDepleted: boolean;
    fiscalErrorCount: number;
    inactiveDays: number;
  },
  scopeKey: string = PLATFORM_SCOPE_KEY
): TenantHealthSignal {
  const signals: TenantHealthSignal['signals'] = [];
  let score = 100;

  if (input.overdueInvoiceCount > 0) {
    const penalty = Math.min(40, input.overdueInvoiceCount * 20);
    score -= penalty;
    signals.push({
      code: 'OVERDUE_INVOICES',
      label: 'Open overdue subscription invoices',
      penalty,
      observedValue: input.overdueInvoiceCount,
    });
  }
  if (input.walletDepleted) {
    score -= 15;
    signals.push({
      code: 'WALLET_DEPLETED',
      label: 'Metered usage wallet balance depleted',
      penalty: 15,
      observedValue: true,
    });
  }
  if (input.fiscalErrorCount > 0) {
    const penalty = Math.min(25, input.fiscalErrorCount * 10);
    score -= penalty;
    signals.push({
      code: 'FISCAL_ERRORS',
      label: 'Recent fiscal reporting errors',
      penalty,
      observedValue: input.fiscalErrorCount,
    });
  }
  if (input.inactiveDays >= 7) {
    const penalty = Math.min(30, input.inactiveDays >= 21 ? 30 : 15);
    score -= penalty;
    signals.push({
      code: 'LOW_ACTIVITY',
      label: 'Extended days without POS activity',
      penalty,
      observedValue: input.inactiveDays,
    });
  }

  score = Math.max(0, Math.min(100, score));
  const riskBand: TenantHealthSignal['riskBand'] = score >= 75 ? 'HEALTHY' : score >= 45 ? 'WATCH' : 'AT_RISK';
  const rec: TenantHealthSignal = {
    id: `hsig_${crypto.randomUUID().slice(0, 12)}`,
    tenantId: input.tenantId,
    score0To100: score,
    riskBand,
    signals,
    computedAt: nowIso(),
  };

  const state = getPlatformOperationsState(scopeKey);
  state.healthSignals = [rec, ...state.healthSignals.filter((h) => h.tenantId !== input.tenantId)];
  savePlatformState(state, scopeKey);
  return rec;
}

// ============================================================================
// 2. Audited Time-Bound Impersonation (MFA, TTL, Read-Only Default, Tenant-Visible)
// ============================================================================

export function startSupportSession(
  input: {
    targetTenantId: string;
    actorEmail: string;
    isSuperAdmin: boolean;
    mfaVerified: boolean;
    reason: string;
    ticketRef: string;
    ttlMinutes: number;
    accessMode?: 'READ_ONLY' | 'APPROVED_WRITE';
    writeApprovalRef?: string | null;
  },
  scopeKey: string = PLATFORM_SCOPE_KEY
): SupportSession {
  assertSuperAdmin(input.isSuperAdmin);
  if (!input.mfaVerified) {
    throw new PlatformOpsError(403, 'MFA_REQUIRED', 'Step-up MFA verification is mandatory to start a support session.');
  }
  if (!input.reason?.trim() || !input.ticketRef?.trim()) {
    throw new PlatformOpsError(400, 'REASON_AND_TICKET_REQUIRED', 'Audit reason and support ticket reference are required.');
  }
  if (!Number.isSafeInteger(input.ttlMinutes) || input.ttlMinutes < 1 || input.ttlMinutes > 60) {
    throw new PlatformOpsError(400, 'INVALID_TTL_MINUTES', 'Support session TTL must be between 1 and 60 minutes.');
  }
  const accessMode = input.accessMode || 'READ_ONLY';
  if (accessMode === 'APPROVED_WRITE' && !input.writeApprovalRef?.trim()) {
    throw new PlatformOpsError(403, 'WRITE_APPROVAL_REQUIRED', 'Elevated write mode requires an explicit approval reference.');
  }

  const startedAtMs = Date.now();
  const session: SupportSession = {
    id: `supsess_${crypto.randomUUID().slice(0, 12)}`,
    tenantId: input.targetTenantId,
    actorEmail: input.actorEmail,
    mfaVerifiedAt: new Date(startedAtMs).toISOString(),
    reason: input.reason.trim(),
    ticketRef: input.ticketRef.trim(),
    accessMode,
    writeApprovalRef: accessMode === 'APPROVED_WRITE' ? input.writeApprovalRef!.trim() : null,
    ttlMinutes: input.ttlMinutes,
    startedAt: new Date(startedAtMs).toISOString(),
    expiresAt: new Date(startedAtMs + input.ttlMinutes * 60000).toISOString(),
    revokedAt: null,
    revokedBy: null,
    status: 'ACTIVE',
    tenantVisible: true,
  };

  const state = getPlatformOperationsState(scopeKey);
  state.supportSessions.unshift(session);
  savePlatformState(state, scopeKey);
  return session;
}

export function executeAuditedSupportAction(
  input: {
    sessionId: string;
    actionType: string;
    targetResource: string;
    isMutating: boolean;
    nowMs?: number;
  },
  scopeKey: string = PLATFORM_SCOPE_KEY
): SupportAuditEntry {
  const state = getPlatformOperationsState(scopeKey);
  const session = state.supportSessions.find((s) => s.id === input.sessionId);
  if (!session) throw new PlatformOpsError(404, 'SUPPORT_SESSION_NOT_FOUND', 'Support session not found.');

  const nowMs = input.nowMs ?? Date.now();
  let outcome: SupportAuditEntry['outcome'] = 'ALLOWED';

  if (session.status === 'REVOKED') {
    outcome = 'BLOCKED_REVOKED';
  } else if (nowMs > Date.parse(session.expiresAt)) {
    session.status = 'EXPIRED';
    outcome = 'BLOCKED_EXPIRED';
  } else if (input.isMutating && session.accessMode === 'READ_ONLY') {
    outcome = 'BLOCKED_READ_ONLY';
  }

  const entry: SupportAuditEntry = {
    id: `supaud_${crypto.randomUUID().slice(0, 12)}`,
    tenantId: session.tenantId,
    sessionId: session.id,
    actorEmail: session.actorEmail,
    actionType: input.actionType,
    targetResource: input.targetResource,
    wasMutating: input.isMutating,
    outcome,
    createdAt: new Date(nowMs).toISOString(),
  };
  state.supportAudits.unshift(entry);
  savePlatformState(state, scopeKey);

  if (outcome === 'BLOCKED_REVOKED') {
    throw new PlatformOpsError(403, 'SUPPORT_SESSION_REVOKED', 'Support session has been revoked.');
  }
  if (outcome === 'BLOCKED_EXPIRED') {
    throw new PlatformOpsError(401, 'SUPPORT_SESSION_EXPIRED', 'Support session TTL has expired.');
  }
  if (outcome === 'BLOCKED_READ_ONLY') {
    throw new PlatformOpsError(403, 'SUPPORT_SESSION_READ_ONLY', 'Support session is read-only; mutations are blocked.');
  }
  return entry;
}

export function revokeSupportSession(
  input: { sessionId: string; actorEmail: string; isSuperAdmin: boolean },
  scopeKey: string = PLATFORM_SCOPE_KEY
): SupportSession {
  assertSuperAdmin(input.isSuperAdmin);
  const state = getPlatformOperationsState(scopeKey);
  const session = state.supportSessions.find((s) => s.id === input.sessionId);
  if (!session) throw new PlatformOpsError(404, 'SUPPORT_SESSION_NOT_FOUND', 'Support session not found.');
  session.status = 'REVOKED';
  session.revokedAt = nowIso();
  session.revokedBy = input.actorEmail;
  savePlatformState(state, scopeKey);
  return session;
}

export function listTenantVisibleSupportHistory(
  tenantId: string,
  scopeKey: string = PLATFORM_SCOPE_KEY
): { sessions: SupportSession[]; audits: SupportAuditEntry[] } {
  const state = getPlatformOperationsState(scopeKey);
  return {
    sessions: state.supportSessions.filter((s) => s.tenantId === tenantId && s.tenantVisible),
    audits: state.supportAudits.filter((a) => a.tenantId === tenantId),
  };
}

// ============================================================================
// 3. POS Fleet MDM: Signed Releases, Canary Rings & Automatic Rollback
// ============================================================================

export function signReleaseManifest(signingKey: string, versionTag: string, artifactSha256: string): string {
  return crypto.createHmac('sha256', signingKey).update(`${versionTag}:${artifactSha256}`, 'utf8').digest('hex');
}

export function registerAndApproveDeviceRelease(
  input: {
    versionTag: string;
    artifactSha256: string;
    signatureHex: string;
    signingKey: string;
    minCompatibleVersion: string;
    actorEmail: string;
    isSuperAdmin: boolean;
  },
  scopeKey: string = PLATFORM_SCOPE_KEY
): DeviceRelease {
  assertSuperAdmin(input.isSuperAdmin);
  if (!/^[a-f0-9]{64}$/i.test(input.artifactSha256)) {
    throw new PlatformOpsError(400, 'INVALID_CHECKSUM', 'Release artifact SHA-256 must be a valid 64-char hex string.');
  }
  const expectedSig = signReleaseManifest(input.signingKey, input.versionTag, input.artifactSha256);
  const sigValid =
    /^[a-f0-9]{64}$/i.test(input.signatureHex) &&
    crypto.timingSafeEqual(Buffer.from(expectedSig, 'hex'), Buffer.from(input.signatureHex, 'hex'));
  if (!sigValid) {
    throw new PlatformOpsError(400, 'INVALID_RELEASE_SIGNATURE', 'Release signature verification failed; refusing unsigned or tampered build.');
  }

  const state = getPlatformOperationsState(scopeKey);
  const ts = nowIso();
  const rel: DeviceRelease = {
    id: `rel_${crypto.randomUUID().slice(0, 12)}`,
    versionTag: input.versionTag.trim(),
    artifactSha256: input.artifactSha256.toLowerCase(),
    signatureHex: input.signatureHex.toLowerCase(),
    minCompatibleVersion: input.minCompatibleVersion.trim(),
    remoteWipeEnabled: false,
    status: 'APPROVED',
    approvedBy: input.actorEmail,
    approvedAt: ts,
    createdBy: input.actorEmail,
    createdAt: ts,
  };
  state.deviceReleases.unshift(rel);
  savePlatformState(state, scopeKey);
  return rel;
}

export function startCanaryRollout(
  input: { ringName: RolloutRingName; releaseId: string; actorEmail: string; isSuperAdmin: boolean },
  scopeKey: string = PLATFORM_SCOPE_KEY
): { ring: RolloutRing; event: RolloutEvent } {
  assertSuperAdmin(input.isSuperAdmin);
  const state = getPlatformOperationsState(scopeKey);
  const ring = state.rolloutRings.find((r) => r.ringName === input.ringName);
  if (!ring) throw new PlatformOpsError(404, 'ROLLOUT_RING_NOT_FOUND', `Ring ${input.ringName} not found.`);
  const rel = state.deviceReleases.find((r) => r.id === input.releaseId);
  if (!rel || rel.status !== 'APPROVED') {
    throw new PlatformOpsError(409, 'RELEASE_NOT_APPROVED', 'Only approved signed releases can enter rollout.');
  }

  if (ring.activeReleaseId && ring.activeReleaseId !== rel.id) {
    ring.previousStableReleaseId = ring.activeReleaseId;
  }
  ring.activeReleaseId = rel.id;
  ring.status = 'ROLLING_OUT';
  ring.updatedAt = nowIso();
  rel.status = 'ROLLED_OUT';

  const event: RolloutEvent = {
    id: `re_${crypto.randomUUID().slice(0, 12)}`,
    ringId: ring.id,
    releaseId: rel.id,
    eventType: 'ROLLOUT_STARTED',
    observedErrorRateBps: 0,
    observedCrashRateBps: 0,
    rollbackToReleaseId: null,
    actorEmail: input.actorEmail,
    createdAt: nowIso(),
  };
  state.rolloutEvents.unshift(event);
  savePlatformState(state, scopeKey);
  return { ring, event };
}

export function evaluateCanaryHealthAndAutoRollback(
  input: {
    ringName: RolloutRingName;
    observedErrorRateBps: number;
    observedCrashRateBps: number;
    actorEmail: string;
    isSuperAdmin: boolean;
  },
  scopeKey: string = PLATFORM_SCOPE_KEY
): { ring: RolloutRing; event: RolloutEvent; autoRolledBack: boolean } {
  assertSuperAdmin(input.isSuperAdmin);
  const state = getPlatformOperationsState(scopeKey);
  const ring = state.rolloutRings.find((r) => r.ringName === input.ringName);
  if (!ring || !ring.activeReleaseId) {
    throw new PlatformOpsError(409, 'NO_ACTIVE_ROLLOUT', `No active rollout on ring ${input.ringName}.`);
  }

  const breached =
    input.observedErrorRateBps > ring.maxErrorRateBps || input.observedCrashRateBps > ring.maxCrashRateBps;
  const failedReleaseId = ring.activeReleaseId;

  if (breached) {
    const failedRel = state.deviceReleases.find((r) => r.id === failedReleaseId);
    if (failedRel) failedRel.status = 'ROLLED_BACK';
    const rollbackTarget = ring.previousStableReleaseId;
    ring.activeReleaseId = rollbackTarget;
    ring.status = 'ROLLED_BACK';
    ring.updatedAt = nowIso();

    const event: RolloutEvent = {
      id: `re_${crypto.randomUUID().slice(0, 12)}`,
      ringId: ring.id,
      releaseId: failedReleaseId,
      eventType: 'HEALTH_FAIL_AUTO_ROLLBACK',
      observedErrorRateBps: input.observedErrorRateBps,
      observedCrashRateBps: input.observedCrashRateBps,
      rollbackToReleaseId: rollbackTarget,
      actorEmail: input.actorEmail,
      createdAt: nowIso(),
    };
    state.rolloutEvents.unshift(event);
    savePlatformState(state, scopeKey);
    return { ring, event, autoRolledBack: true };
  }

  ring.status = 'COMPLETED';
  ring.updatedAt = nowIso();
  const event: RolloutEvent = {
    id: `re_${crypto.randomUUID().slice(0, 12)}`,
    ringId: ring.id,
    releaseId: failedReleaseId,
    eventType: 'HEALTH_PASS',
    observedErrorRateBps: input.observedErrorRateBps,
    observedCrashRateBps: input.observedCrashRateBps,
    rollbackToReleaseId: null,
    actorEmail: input.actorEmail,
    createdAt: nowIso(),
  };
  state.rolloutEvents.unshift(event);
  savePlatformState(state, scopeKey);
  return { ring, event, autoRolledBack: false };
}

// ============================================================================
// 4. Cross-Tenant Fiscal Monitor (FBR / PRA / SRB / ZATCA / UAE_FTA)
// ============================================================================

export function recordFiscalAdapterStatus(
  input: {
    tenantId: string;
    authority: FiscalAuthorityCode;
    adapterConfigured: boolean;
    liveCheckSucceeded?: boolean;
    errorMessage?: string | null;
    isSuperAdmin: boolean;
  },
  scopeKey: string = PLATFORM_SCOPE_KEY
): FiscalStatusRecord {
  assertSuperAdmin(input.isSuperAdmin);
  if (!FISCAL_AUTHORITIES.includes(input.authority)) {
    throw new PlatformOpsError(400, 'UNSUPPORTED_FISCAL_AUTHORITY', `Unsupported authority ${input.authority}`);
  }

  // Truthfulness rule: never claim VERIFIED unless a configured adapter actually passed check.
  let status: FiscalAdapterStatus;
  let lastError: string | null = input.errorMessage ?? null;
  if (!input.adapterConfigured) {
    status = 'UNCONFIGURED';
    lastError = lastError || `${input.authority} fiscal adapter credentials are not configured.`;
  } else if (input.liveCheckSucceeded === undefined) {
    status = 'UNKNOWN';
  } else if (input.liveCheckSucceeded) {
    status = 'VERIFIED';
    lastError = null;
  } else {
    status = 'FAILED';
    lastError = lastError || `${input.authority} live verification check failed.`;
  }

  const rec: FiscalStatusRecord = {
    id: `fstat_${crypto.randomUUID().slice(0, 12)}`,
    tenantId: input.tenantId,
    authority: input.authority,
    adapterConfigured: input.adapterConfigured,
    status,
    lastError,
    checkedAt: nowIso(),
  };
  const state = getPlatformOperationsState(scopeKey);
  state.fiscalStatuses = [
    rec,
    ...state.fiscalStatuses.filter((f) => !(f.tenantId === input.tenantId && f.authority === input.authority)),
  ];
  savePlatformState(state, scopeKey);
  return rec;
}

// ============================================================================
// 5. Reseller Portal & Strict Portfolio Isolation
// ============================================================================

export function createResellerAgreement(
  input: {
    resellerId: string;
    resellerName: string;
    commissionBps: number;
    currency: SupportedBillingCurrency;
    actorEmail: string;
    isSuperAdmin: boolean;
  },
  scopeKey: string = PLATFORM_SCOPE_KEY
): ResellerAgreement {
  assertSuperAdmin(input.isSuperAdmin);
  if (!Number.isSafeInteger(input.commissionBps) || input.commissionBps < 0 || input.commissionBps > 5000) {
    throw new PlatformOpsError(400, 'INVALID_COMMISSION_BPS', 'Commission bps must be between 0 and 5000.');
  }
  const ts = nowIso();
  const ag: ResellerAgreement = {
    id: `resag_${crypto.randomUUID().slice(0, 12)}`,
    resellerId: input.resellerId.trim(),
    resellerName: input.resellerName.trim(),
    commissionBps: input.commissionBps,
    currency: input.currency,
    status: 'ACTIVE',
    effectiveFrom: ts,
    createdBy: input.actorEmail,
    createdAt: ts,
  };
  const state = getPlatformOperationsState(scopeKey);
  state.resellerAgreements.unshift(ag);
  savePlatformState(state, scopeKey);
  return ag;
}

export function attributeTenantToReseller(
  input: {
    resellerId: string;
    tenantId: string;
    agreementId: string;
    actorEmail: string;
    isSuperAdmin: boolean;
  },
  scopeKey: string = PLATFORM_SCOPE_KEY
): ResellerAttribution {
  assertSuperAdmin(input.isSuperAdmin);
  const state = getPlatformOperationsState(scopeKey);
  const ag = state.resellerAgreements.find((a) => a.id === input.agreementId && a.resellerId === input.resellerId);
  if (!ag) throw new PlatformOpsError(404, 'RESELLER_AGREEMENT_NOT_FOUND', 'Reseller agreement not found.');
  const attr: ResellerAttribution = {
    resellerId: input.resellerId,
    tenantId: input.tenantId,
    agreementId: ag.id,
    attributedBy: input.actorEmail,
    attributedAt: nowIso(),
  };
  state.resellerAttributions = [
    attr,
    ...state.resellerAttributions.filter((x) => !(x.resellerId === input.resellerId && x.tenantId === input.tenantId)),
  ];
  savePlatformState(state, scopeKey);
  return attr;
}

export function getResellerScopedPortfolio(
  resellerId: string,
  tenantMrrByTenantId: Record<string, { currency: SupportedBillingCurrency; recurringMrrMinor: number }>,
  scopeKey: string = PLATFORM_SCOPE_KEY
): {
  resellerId: string;
  attributedTenants: Array<{
    tenantId: string;
    currency: SupportedBillingCurrency;
    recurringMrrMinor: number;
    commissionMinor: number;
  }>;
} {
  const state = getPlatformOperationsState(scopeKey);
  const attrs = state.resellerAttributions.filter((a) => a.resellerId === resellerId);
  const attributedTenants = attrs.map((a) => {
    const ag = state.resellerAgreements.find((x) => x.id === a.agreementId);
    const rev = tenantMrrByTenantId[a.tenantId] || { currency: ag?.currency || 'PKR', recurringMrrMinor: 0 };
    const commissionMinor = ag ? roundMinorUnits(rev.recurringMrrMinor * ag.commissionBps, 10000, 'HALF_UP') : 0;
    return {
      tenantId: a.tenantId,
      currency: rev.currency,
      recurringMrrMinor: rev.recurringMrrMinor,
      commissionMinor,
    };
  });
  return { resellerId, attributedTenants };
}

// ============================================================================
// 6. Platform Integrations Validate-or-Error (CRM / Support / Sentry / Grafana)
// ============================================================================

export function configureAndValidatePlatformIntegration(
  input: {
    providerKey: PlatformIntegrationKey;
    enabled: boolean;
    endpointUrl?: string | null;
    credentialsProvided: boolean;
    actorEmail: string;
    isSuperAdmin: boolean;
  },
  scopeKey: string = PLATFORM_SCOPE_KEY
): PlatformIntegrationConfig {
  assertSuperAdmin(input.isSuperAdmin);
  if (!PLATFORM_INTEGRATION_KEYS.includes(input.providerKey)) {
    throw new PlatformOpsError(400, 'UNSUPPORTED_INTEGRATION', `Unsupported integration ${input.providerKey}`);
  }
  const state = getPlatformOperationsState(scopeKey);
  const url = (input.endpointUrl || '').trim();
  const validUrl = /^https:\/\/[a-z0-9.-]+/i.test(url);

  if (input.enabled && (!validUrl || !input.credentialsProvided)) {
    const errMsg = !validUrl
      ? `${input.providerKey} requires a valid HTTPS endpoint URL.`
      : `${input.providerKey} requires configured API credentials.`;
    state.integrations[input.providerKey] = {
      providerKey: input.providerKey,
      enabled: false,
      endpointUrl: url || null,
      credentialsConfigured: input.credentialsProvided,
      lastValidationStatus: 'FAILED',
      lastError: errMsg,
      updatedBy: input.actorEmail,
      updatedAt: nowIso(),
    };
    savePlatformState(state, scopeKey);
    throw new PlatformOpsError(400, 'INTEGRATION_VALIDATION_FAILED', errMsg);
  }

  const updated: PlatformIntegrationConfig = {
    providerKey: input.providerKey,
    enabled: input.enabled,
    endpointUrl: url || null,
    credentialsConfigured: input.credentialsProvided,
    lastValidationStatus: input.enabled ? 'VALIDATED' : 'UNCONFIGURED',
    lastError: input.enabled ? null : 'Disabled / unconfigured.',
    updatedBy: input.actorEmail,
    updatedAt: nowIso(),
  };
  state.integrations[input.providerKey] = updated;
  savePlatformState(state, scopeKey);
  return updated;
}
