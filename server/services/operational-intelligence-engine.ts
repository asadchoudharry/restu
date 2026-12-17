/**
 * Phase 08 — Restaurant Operational Intelligence Engine
 *
 * Implements:
 *  1. Live Prime Cost Gauge = (COGS + Labour) / Net Sales from real branch data
 *     with freshness watermarks, period coverage, and honest EMPTY/UNKNOWN/PARTIAL/STALE states.
 *  2. Multi-Branch Exception Leaderboard strictly scoped to authorized branches
 *     with normalized cross-branch comparisons (bps of sales & per-100-orders).
 *  3. Live-Priced Menu Engineering using the existing unified-franchise-pricing-engine
 *     effective price resolver, recipe costs, and real sales mix with documented thresholds.
 *  4. Three-Way Cashflow & Aggregator Reconciliation (POS sales vs Aggregator settlements
 *     vs Bank/Cash receipts), handling fees, partial refunds, timing differences,
 *     SHA-256 duplicate-settlement prevention, unmatched queue, and append-only manual approvals.
 *  5. Loss-Prevention Anomaly Feed (discounts, voids, comps, no-sale drawer opens, refund clusters)
 *     with explainable signals and mandatory human review — zero automatic accusation.
 *
 * Money policy: integer minor units (paisa for PKR) and basis points (10000 bps = 100.00%).
 * No fake metrics: when data is absent, returns honest EMPTY / UNKNOWN state.
 */

import crypto from 'node:crypto';
import { DurableTenantStore } from './durable-module-store.ts';
import {
  resolveUnifiedItemPrice,
  type PricingChannel,
} from './unified-franchise-pricing-engine.ts';
import type { MenuItem } from '../../src/types/rektrs.ts';
import {
  persistAnomalyReviewActionSql,
  persistMetricSnapshotSql,
  persistReconciliationDecisionSql,
} from './operational-intelligence-sql-repo.ts';

export type SupportedCurrency = 'PKR' | 'SAR' | 'AED' | 'USD' | 'GBP';

export type SourceWatermarkKey =
  | 'POS_SALES'
  | 'RECIPE_COGS'
  | 'LABOUR_PAYROLL'
  | 'AGGREGATOR_SETTLEMENT'
  | 'BANK_RECEIPT'
  | 'POS_ANOMALY_EVENTS';

export type DataStatus = 'COMPLETE' | 'PARTIAL' | 'UNKNOWN' | 'EMPTY' | 'STALE';

export interface SourceWatermarkRecord {
  tenantId: string;
  branchId: string;
  sourceKey: SourceWatermarkKey;
  lastSyncedAt: string;
  lastRecordAt: string | null;
  recordCount: number;
  watermarkRef: string | null;
  updatedAt: string;
}

export interface BranchFinancialPeriodInput {
  branchId: string;
  branchName: string;
  localBusinessDate: string; // YYYY-MM-DD
  periodStart: string; // ISO UTC
  periodEnd: string; // ISO UTC
  currency: SupportedCurrency;
  netSalesMinor: number | null;
  cogsMinor: number | null;
  labourMinor: number | null;
  orderCount: number;
  discountMinor?: number;
  voidMinor?: number;
  compMinor?: number;
  noSaleCount?: number;
  recordedAt?: string;
}

export interface PrimeCostGaugeResult {
  tenantId: string;
  branchId: string;
  branchName: string | null;
  localBusinessDate: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  currency: SupportedCurrency;
  dataStatus: DataStatus;
  unknownReason: string | null;
  netSalesMinor: number | null;
  cogsMinor: number | null;
  labourMinor: number | null;
  primeCostMinor: number | null;
  cogsBps: number | null;
  labourBps: number | null;
  primeCostBps: number | null;
  targetPrimeCostBps: number;
  varianceVsTargetBps: number | null;
  freshnessSeconds: number | null;
  staleThresholdSeconds: number;
  isStale: boolean;
  sourceCoverage: {
    posSales: boolean;
    recipeCogs: boolean;
    labourPayroll: boolean;
    missingSources: SourceWatermarkKey[];
  };
  computedAt: string;
}

export interface BranchExceptionRow {
  branchId: string;
  branchName: string;
  localBusinessDate: string;
  currency: SupportedCurrency;
  orderCount: number;
  netSalesMinor: number;
  primeCostBps: number | null;
  primeCostVarianceBps: number | null;
  discountRateBps: number;
  voidRateBps: number;
  compRateBps: number;
  noSalesPer100Orders: number;
  unmatchedReconVarianceMinor: number;
  openAnomalyCount: number;
  exceptionScore: number;
  flags: string[];
  dataStatus: DataStatus;
}

export interface BranchExceptionLeaderboardResult {
  tenantId: string;
  authorizedBranchCount: number;
  evaluatedBranchCount: number;
  isEmpty: boolean;
  normalizationBasis: string;
  thresholds: {
    targetPrimeCostBps: number;
    maxDiscountRateBps: number;
    maxVoidRateBps: number;
    maxCompRateBps: number;
    maxNoSalesPer100Orders: number;
  };
  rows: BranchExceptionRow[];
  computedAt: string;
}

export interface MenuEngineeringItemInput {
  item: MenuItem;
  unitsSold: number;
  recipeCostMinor: number | null;
  franchiseId?: string;
  variantId?: string;
  variantBasePricePaisa?: number;
  isCombo?: boolean;
  comboId?: string;
}

export type MenuEngineeringQuadrant = 'STAR' | 'PLOWHORSE' | 'PUZZLE' | 'DOG' | 'UNCOSTED';

export interface MenuEngineeringItemEvaluation {
  itemId: string;
  itemName: string;
  category: string;
  channel: PricingChannel;
  effectivePriceMinor: number;
  pricingSourceSummary: string;
  recipeCostMinor: number | null;
  unitContributionMinor: number | null;
  foodCostBps: number | null;
  unitsSold: number;
  totalRevenueMinor: number;
  totalContributionMinor: number | null;
  popularityShareBps: number;
  quadrant: MenuEngineeringQuadrant;
  recommendedAction: string;
}

export interface MenuEngineeringMatrixResult {
  tenantId: string;
  branchId: string;
  branchName: string;
  channel: PricingChannel;
  currency: SupportedCurrency;
  evaluatedAt: string;
  isEmpty: boolean;
  thresholds: {
    popularityThresholdBps: number;
    weightedAvgContributionMinor: number | null;
    popularityRule: string;
    marginRule: string;
  };
  summary: {
    totalItems: number;
    totalUnitsSold: number;
    totalRevenueMinor: number;
    stars: number;
    plowhorses: number;
    puzzles: number;
    dogs: number;
    uncosted: number;
  };
  items: MenuEngineeringItemEvaluation[];
}

export type ReconSourceChannel = 'POS' | 'AGGREGATOR' | 'BANK_CASH';
export type ReconLeg = 'POS_SALE' | 'AGGREGATOR_SETTLEMENT' | 'BANK_CASH_RECEIPT';
export type ReconMatchStatus =
  | 'UNMATCHED'
  | 'CANDIDATE'
  | 'PARTIAL_MATCH'
  | 'MATCHED'
  | 'MANUAL_APPROVED'
  | 'DISPUTED';

export interface ReconBatchRecord {
  id: string;
  tenantId: string;
  branchId: string;
  sourceChannel: ReconSourceChannel;
  providerName: string;
  periodStart: string;
  periodEnd: string;
  currency: SupportedCurrency;
  importSha256: string;
  status: 'IMPORTED' | 'MATCHING' | 'PARTIAL' | 'RECONCILED' | 'CLOSED';
  totalGrossMinor: number;
  totalFeesMinor: number;
  totalRefundsMinor: number;
  totalNetMinor: number;
  itemCount: number;
  importedBy: string;
  createdAt: string;
}

export interface ReconItemRecord {
  id: string;
  tenantId: string;
  batchId: string;
  branchId: string;
  leg: ReconLeg;
  externalRef: string;
  orderRef: string | null;
  localBusinessDate: string;
  currency: SupportedCurrency;
  grossMinor: number;
  feeMinor: number;
  refundMinor: number;
  netMinor: number;
  timingDiffDays: number;
  matchStatus: ReconMatchStatus;
  createdAt: string;
}

export interface MatchCandidateRecord {
  id: string;
  tenantId: string;
  branchId: string;
  posItemId: string | null;
  aggregatorItemId: string | null;
  bankItemId: string | null;
  matchType: 'EXACT_3WAY' | 'PARTIAL_REFUND' | 'FEE_VARIANCE' | 'TIMING_DIFF' | 'MANUAL';
  varianceMinor: number;
  confidenceBps: number;
  explanation: string;
  status: 'PROPOSED' | 'APPROVED' | 'REJECTED';
  createdAt: string;
}

export interface ReconDecisionRecord {
  id: string;
  tenantId: string;
  branchId: string;
  candidateId: string | null;
  itemId: string | null;
  decision:
    | 'APPROVE_MATCH'
    | 'APPROVE_VARIANCE'
    | 'REJECT_MATCH'
    | 'MANUAL_ADJUSTMENT'
    | 'ESCALATE_DISPUTE';
  reason: string;
  varianceMinor: number;
  actorId: string;
  createdAt: string;
}

export type AnomalyEventType =
  | 'DISCOUNT_SPIKE'
  | 'VOID_AFTER_PRINT'
  | 'EXCESSIVE_COMP'
  | 'NO_SALE_DRAWER_OPEN'
  | 'REFUND_CLUSTER';

export type AnomalySeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type AnomalyStatus =
  | 'OPEN'
  | 'UNDER_REVIEW'
  | 'CONFIRMED_ISSUE'
  | 'FALSE_POSITIVE'
  | 'DISMISSED';

export interface AnomalyEventRecord {
  id: string;
  tenantId: string;
  branchId: string;
  eventType: AnomalyEventType;
  severity: AnomalySeverity;
  localBusinessDate: string;
  currency: SupportedCurrency;
  impactMinor: number;
  baselineBps: number;
  observedBps: number;
  evidence: Record<string, unknown>;
  explanation: string;
  requiresHumanReview: true;
  autoAccusation: false;
  status: AnomalyStatus;
  dedupeKey: string;
  detectedAt: string;
}

export interface AnomalyReviewActionRecord {
  id: string;
  tenantId: string;
  anomalyEventId: string;
  action: 'ACKNOWLEDGE' | 'MARK_FALSE_POSITIVE' | 'CONFIRM_ISSUE' | 'DISMISS' | 'ADD_NOTE';
  reviewerId: string;
  notes: string;
  createdAt: string;
}

export interface OpsIntelPolicyConfig {
  targetPrimeCostBps: number; // default 6000 (60.00%)
  staleThresholdSeconds: number; // default 3600 (1 hour)
  maxDiscountRateBps: number; // default 500 (5.00%)
  maxVoidRateBps: number; // default 200 (2.00%)
  maxCompRateBps: number; // default 150 (1.50%)
  maxNoSalesPer100Orders: number; // default 5
  reconTimingToleranceDays: number; // default 3
}

interface TenantOpsIntelState {
  policy: OpsIntelPolicyConfig;
  branchFinancials: Record<string, BranchFinancialPeriodInput>; // keyed by `${branchId}::${localBusinessDate}`
  watermarks: Record<string, SourceWatermarkRecord>; // keyed by `${branchId}::${sourceKey}`
  menuEngineeringCache: Record<string, MenuEngineeringMatrixResult>;
  reconBatches: ReconBatchRecord[];
  reconItems: ReconItemRecord[];
  matchCandidates: MatchCandidateRecord[];
  reconDecisions: ReconDecisionRecord[];
  anomalyEvents: AnomalyEventRecord[];
  reviewActions: AnomalyReviewActionRecord[];
}

function defaultPolicy(): OpsIntelPolicyConfig {
  return {
    targetPrimeCostBps: 6000,
    staleThresholdSeconds: 3600,
    maxDiscountRateBps: 500,
    maxVoidRateBps: 200,
    maxCompRateBps: 150,
    maxNoSalesPer100Orders: 5,
    reconTimingToleranceDays: 3,
  };
}

function defaultTenantOpsIntelState(): TenantOpsIntelState {
  return {
    policy: defaultPolicy(),
    branchFinancials: {},
    watermarks: {},
    menuEngineeringCache: {},
    reconBatches: [],
    reconItems: [],
    matchCandidates: [],
    reconDecisions: [],
    anomalyEvents: [],
    reviewActions: [],
  };
}

const opsIntelStore = new DurableTenantStore<TenantOpsIntelState>('operational-intelligence-p08');

function getState(tenantId: string): TenantOpsIntelState {
  const existing = opsIntelStore.get(tenantId);
  if (existing) return existing;
  const fresh = defaultTenantOpsIntelState();
  opsIntelStore.set(tenantId, fresh);
  return fresh;
}

function saveState(tenantId: string, state: TenantOpsIntelState): void {
  opsIntelStore.set(tenantId, state);
}

export function __resetOperationalIntelligenceForTests(tenantId?: string): void {
  if (tenantId) {
    opsIntelStore.delete(tenantId);
    return;
  }
  opsIntelStore.clear();
}

function makeTypedError(code: string, message: string, statusCode = 400): Error & { code: string; statusCode: number } {
  const err = new Error(message) as Error & { code: string; statusCode: number };
  err.code = code;
  err.statusCode = statusCode;
  return err;
}

function assertNonNegativeInt(val: number, fieldName: string): number {
  if (!Number.isInteger(val) || val < 0) {
    throw makeTypedError('INVALID_MINOR_UNIT', `${fieldName} must be a non-negative integer in minor units.`, 400);
  }
  return val;
}

function ratioToBps(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Math.round((numerator * 10000) / denominator);
}

export function assertAuthorizedBranch(
  branchId: string,
  authorizedBranchIds: string[] | null
): void {
  // null means tenant-wide owner/HQ scope with access to all branches
  if (authorizedBranchIds === null) return;
  if (!authorizedBranchIds.includes(branchId)) {
    throw makeTypedError(
      'BRANCH_ACCESS_DENIED',
      `Branch ${branchId} is outside the caller's authorized branch scope.`,
      403
    );
  }
}

export function updateOpsIntelPolicy(
  tenantId: string,
  patch: Partial<OpsIntelPolicyConfig>
): OpsIntelPolicyConfig {
  const state = getState(tenantId);
  state.policy = {
    ...state.policy,
    ...patch,
  };
  saveState(tenantId, state);
  return { ...state.policy };
}

export function recordSourceWatermark(
  tenantId: string,
  params: {
    branchId: string;
    sourceKey: SourceWatermarkKey;
    lastSyncedAt: string;
    lastRecordAt?: string | null;
    recordCount: number;
    watermarkRef?: string | null;
  }
): SourceWatermarkRecord {
  const state = getState(tenantId);
  const now = new Date().toISOString();
  const record: SourceWatermarkRecord = {
    tenantId,
    branchId: params.branchId,
    sourceKey: params.sourceKey,
    lastSyncedAt: params.lastSyncedAt,
    lastRecordAt: params.lastRecordAt ?? params.lastSyncedAt,
    recordCount: Math.max(0, Math.trunc(params.recordCount)),
    watermarkRef: params.watermarkRef ?? null,
    updatedAt: now,
  };
  state.watermarks[`${params.branchId}::${params.sourceKey}`] = record;
  saveState(tenantId, state);
  return record;
}

export function recordBranchFinancialPeriod(
  tenantId: string,
  input: BranchFinancialPeriodInput
): BranchFinancialPeriodInput {
  if (!input.branchId.trim()) {
    throw makeTypedError('INVALID_BRANCH_ID', 'branchId is required.', 400);
  }
  if (input.netSalesMinor !== null) assertNonNegativeInt(input.netSalesMinor, 'netSalesMinor');
  if (input.cogsMinor !== null) assertNonNegativeInt(input.cogsMinor, 'cogsMinor');
  if (input.labourMinor !== null) assertNonNegativeInt(input.labourMinor, 'labourMinor');
  assertNonNegativeInt(input.orderCount, 'orderCount');
  if (input.discountMinor !== undefined) assertNonNegativeInt(input.discountMinor, 'discountMinor');
  if (input.voidMinor !== undefined) assertNonNegativeInt(input.voidMinor, 'voidMinor');
  if (input.compMinor !== undefined) assertNonNegativeInt(input.compMinor, 'compMinor');
  if (input.noSaleCount !== undefined) assertNonNegativeInt(input.noSaleCount, 'noSaleCount');

  const state = getState(tenantId);
  const syncedAt = input.recordedAt || new Date().toISOString();
  const normalized: BranchFinancialPeriodInput = {
    ...input,
    recordedAt: syncedAt,
  };
  state.branchFinancials[`${input.branchId}::${input.localBusinessDate}`] = normalized;

  if (input.netSalesMinor !== null) {
    state.watermarks[`${input.branchId}::POS_SALES`] = {
      tenantId,
      branchId: input.branchId,
      sourceKey: 'POS_SALES',
      lastSyncedAt: syncedAt,
      lastRecordAt: input.periodEnd,
      recordCount: input.orderCount,
      watermarkRef: input.localBusinessDate,
      updatedAt: syncedAt,
    };
  }
  if (input.cogsMinor !== null) {
    state.watermarks[`${input.branchId}::RECIPE_COGS`] = {
      tenantId,
      branchId: input.branchId,
      sourceKey: 'RECIPE_COGS',
      lastSyncedAt: syncedAt,
      lastRecordAt: input.periodEnd,
      recordCount: input.orderCount,
      watermarkRef: input.localBusinessDate,
      updatedAt: syncedAt,
    };
  }
  if (input.labourMinor !== null) {
    state.watermarks[`${input.branchId}::LABOUR_PAYROLL`] = {
      tenantId,
      branchId: input.branchId,
      sourceKey: 'LABOUR_PAYROLL',
      lastSyncedAt: syncedAt,
      lastRecordAt: input.periodEnd,
      recordCount: 1,
      watermarkRef: input.localBusinessDate,
      updatedAt: syncedAt,
    };
  }

  saveState(tenantId, state);
  return normalized;
}

// ============================================================================
// 1. Live Prime Cost Gauge = (COGS + Labour) / Net Sales
// ============================================================================
export function computeLivePrimeCost(
  tenantId: string,
  params: {
    branchId: string;
    localBusinessDate?: string;
    authorizedBranchIds: string[] | null;
    nowIso?: string;
  }
): PrimeCostGaugeResult {
  assertAuthorizedBranch(params.branchId, params.authorizedBranchIds);
  const state = getState(tenantId);
  const nowIso = params.nowIso || new Date().toISOString();
  const nowMs = Date.parse(nowIso);

  const branchEntries = Object.values(state.branchFinancials)
    .filter((e) => e.branchId === params.branchId)
    .sort((a, b) => b.localBusinessDate.localeCompare(a.localBusinessDate));

  const record = params.localBusinessDate
    ? branchEntries.find((e) => e.localBusinessDate === params.localBusinessDate) || null
    : branchEntries[0] || null;

  if (!record) {
    return {
      tenantId,
      branchId: params.branchId,
      branchName: null,
      localBusinessDate: params.localBusinessDate || null,
      periodStart: null,
      periodEnd: null,
      currency: 'PKR',
      dataStatus: 'EMPTY',
      unknownReason: 'NO_OPERATIONAL_DATA',
      netSalesMinor: null,
      cogsMinor: null,
      labourMinor: null,
      primeCostMinor: null,
      cogsBps: null,
      labourBps: null,
      primeCostBps: null,
      targetPrimeCostBps: state.policy.targetPrimeCostBps,
      varianceVsTargetBps: null,
      freshnessSeconds: null,
      staleThresholdSeconds: state.policy.staleThresholdSeconds,
      isStale: false,
      sourceCoverage: {
        posSales: false,
        recipeCogs: false,
        labourPayroll: false,
        missingSources: ['POS_SALES', 'RECIPE_COGS', 'LABOUR_PAYROLL'],
      },
      computedAt: nowIso,
    };
  }

  const posSales = record.netSalesMinor !== null;
  const recipeCogs = record.cogsMinor !== null;
  const labourPayroll = record.labourMinor !== null;
  const missingSources: SourceWatermarkKey[] = [];
  if (!posSales) missingSources.push('POS_SALES');
  if (!recipeCogs) missingSources.push('RECIPE_COGS');
  if (!labourPayroll) missingSources.push('LABOUR_PAYROLL');

  // Freshness from the oldest available source watermark for this branch
  const wmKeys: SourceWatermarkKey[] = ['POS_SALES', 'RECIPE_COGS', 'LABOUR_PAYROLL'];
  const syncedTimestamps = wmKeys
    .map((k) => state.watermarks[`${params.branchId}::${k}`]?.lastSyncedAt)
    .filter((ts): ts is string => Boolean(ts))
    .map((ts) => Date.parse(ts))
    .filter((ms) => Number.isFinite(ms));

  const oldestSyncedMs = syncedTimestamps.length > 0 ? Math.min(...syncedTimestamps) : null;
  const freshnessSeconds =
    oldestSyncedMs !== null ? Math.max(0, Math.floor((nowMs - oldestSyncedMs) / 1000)) : null;
  const isStale =
    freshnessSeconds !== null && freshnessSeconds > state.policy.staleThresholdSeconds;

  let dataStatus: DataStatus = 'COMPLETE';
  let unknownReason: string | null = null;
  let cogsBps: number | null = null;
  let labourBps: number | null = null;
  let primeCostMinor: number | null = null;
  let primeCostBps: number | null = null;
  let varianceVsTargetBps: number | null = null;

  if (!posSales) {
    dataStatus = 'UNKNOWN';
    unknownReason = 'MISSING_POS_SALES_DATA';
  } else if (record.netSalesMinor === 0) {
    dataStatus = 'UNKNOWN';
    unknownReason = 'ZERO_NET_SALES';
  } else {
    const sales = record.netSalesMinor!;
    if (recipeCogs) cogsBps = ratioToBps(record.cogsMinor!, sales);
    if (labourPayroll) labourBps = ratioToBps(record.labourMinor!, sales);

    if (!recipeCogs || !labourPayroll) {
      dataStatus = 'PARTIAL';
      unknownReason = !labourPayroll && !recipeCogs
        ? 'MISSING_COGS_AND_LABOUR_DATA'
        : !labourPayroll
          ? 'MISSING_LABOUR_DATA'
          : 'MISSING_COGS_DATA';
    } else {
      primeCostMinor = record.cogsMinor! + record.labourMinor!;
      primeCostBps = ratioToBps(primeCostMinor, sales);
      varianceVsTargetBps = primeCostBps - state.policy.targetPrimeCostBps;
      if (isStale) {
        dataStatus = 'STALE';
        unknownReason = 'SOURCE_WATERMARK_STALE';
      }
    }
  }

  const result: PrimeCostGaugeResult = {
    tenantId,
    branchId: record.branchId,
    branchName: record.branchName,
    localBusinessDate: record.localBusinessDate,
    periodStart: record.periodStart,
    periodEnd: record.periodEnd,
    currency: record.currency,
    dataStatus,
    unknownReason,
    netSalesMinor: record.netSalesMinor,
    cogsMinor: record.cogsMinor,
    labourMinor: record.labourMinor,
    primeCostMinor,
    cogsBps,
    labourBps,
    primeCostBps,
    targetPrimeCostBps: state.policy.targetPrimeCostBps,
    varianceVsTargetBps,
    freshnessSeconds,
    staleThresholdSeconds: state.policy.staleThresholdSeconds,
    isStale,
    sourceCoverage: {
      posSales,
      recipeCogs,
      labourPayroll,
      missingSources,
    },
    computedAt: nowIso,
  };

  // Safe background SQL write-through when enabled
  void persistMetricSnapshotSql({
    tenantId,
    id: `snap_pc_${record.branchId}_${record.localBusinessDate}`,
    branchId: record.branchId,
    metricKey: 'PRIME_COST',
    localBusinessDate: record.localBusinessDate,
    periodStart: record.periodStart,
    periodEnd: record.periodEnd,
    currency: record.currency,
    netSalesMinor: record.netSalesMinor ?? 0,
    cogsMinor: record.cogsMinor,
    labourMinor: record.labourMinor,
    primeCostBps,
    dataStatus,
    sourceCoverage: result.sourceCoverage,
    payload: { unknownReason, cogsBps, labourBps, varianceVsTargetBps },
    freshnessSeconds: freshnessSeconds ?? 0,
    isStale,
  }).catch(() => undefined);

  return result;
}

// ============================================================================
// 2. Multi-Branch Exception Leaderboard (Normalized & Branch-Scoped)
// ============================================================================
export function computeBranchExceptionLeaderboard(
  tenantId: string,
  params: {
    authorizedBranchIds: string[] | null;
    localBusinessDate?: string;
    nowIso?: string;
  }
): BranchExceptionLeaderboardResult {
  const state = getState(tenantId);
  const nowIso = params.nowIso || new Date().toISOString();

  // Deduplicate latest period per branch (or exact date if supplied)
  const latestByBranch = new Map<string, BranchFinancialPeriodInput>();
  for (const entry of Object.values(state.branchFinancials)) {
    if (params.authorizedBranchIds !== null && !params.authorizedBranchIds.includes(entry.branchId)) {
      continue;
    }
    if (params.localBusinessDate && entry.localBusinessDate !== params.localBusinessDate) {
      continue;
    }
    const prev = latestByBranch.get(entry.branchId);
    if (!prev || entry.localBusinessDate > prev.localBusinessDate) {
      latestByBranch.set(entry.branchId, entry);
    }
  }

  const rows: BranchExceptionRow[] = [];
  for (const entry of latestByBranch.values()) {
    const pc = computeLivePrimeCost(tenantId, {
      branchId: entry.branchId,
      localBusinessDate: entry.localBusinessDate,
      authorizedBranchIds: params.authorizedBranchIds,
      nowIso,
    });
    const sales = entry.netSalesMinor ?? 0;
    const discountRateBps = ratioToBps(entry.discountMinor ?? 0, sales);
    const voidRateBps = ratioToBps(entry.voidMinor ?? 0, sales);
    const compRateBps = ratioToBps(entry.compMinor ?? 0, sales);
    const noSalesPer100Orders =
      entry.orderCount > 0
        ? Math.round(((entry.noSaleCount ?? 0) * 100) / entry.orderCount)
        : 0;

    const unmatchedReconVarianceMinor = state.reconItems
      .filter((i) => i.branchId === entry.branchId && i.matchStatus === 'UNMATCHED')
      .reduce((sum, i) => sum + Math.abs(i.netMinor), 0);

    const openAnomalyCount = state.anomalyEvents.filter(
      (a) => a.branchId === entry.branchId && (a.status === 'OPEN' || a.status === 'UNDER_REVIEW')
    ).length;

    const flags: string[] = [];
    let score = 0;

    if (pc.varianceVsTargetBps !== null && pc.varianceVsTargetBps > 0) {
      flags.push(`Prime Cost +${(pc.varianceVsTargetBps / 100).toFixed(2)}% over target`);
      score += Math.round(pc.varianceVsTargetBps / 50);
    }
    if (discountRateBps > state.policy.maxDiscountRateBps) {
      flags.push(`Discount rate ${(discountRateBps / 100).toFixed(2)}% exceeds threshold`);
      score += Math.round((discountRateBps - state.policy.maxDiscountRateBps) / 25);
    }
    if (voidRateBps > state.policy.maxVoidRateBps) {
      flags.push(`Void rate ${(voidRateBps / 100).toFixed(2)}% exceeds threshold`);
      score += Math.round((voidRateBps - state.policy.maxVoidRateBps) / 20);
    }
    if (compRateBps > state.policy.maxCompRateBps) {
      flags.push(`Comp rate ${(compRateBps / 100).toFixed(2)}% exceeds threshold`);
      score += Math.round((compRateBps - state.policy.maxCompRateBps) / 20);
    }
    if (noSalesPer100Orders > state.policy.maxNoSalesPer100Orders) {
      flags.push(`No-sale drawer opens ${noSalesPer100Orders}/100 orders`);
      score += (noSalesPer100Orders - state.policy.maxNoSalesPer100Orders) * 5;
    }
    if (unmatchedReconVarianceMinor > 0) {
      flags.push('Unmatched cashflow/aggregator items pending');
      score += 10;
    }
    if (openAnomalyCount > 0) {
      flags.push(`${openAnomalyCount} open anomaly event(s) awaiting review`);
      score += openAnomalyCount * 8;
    }

    rows.push({
      branchId: entry.branchId,
      branchName: entry.branchName,
      localBusinessDate: entry.localBusinessDate,
      currency: entry.currency,
      orderCount: entry.orderCount,
      netSalesMinor: sales,
      primeCostBps: pc.primeCostBps,
      primeCostVarianceBps: pc.varianceVsTargetBps,
      discountRateBps,
      voidRateBps,
      compRateBps,
      noSalesPer100Orders,
      unmatchedReconVarianceMinor,
      openAnomalyCount,
      exceptionScore: score,
      flags,
      dataStatus: pc.dataStatus,
    });
  }

  rows.sort((a, b) => b.exceptionScore - a.exceptionScore || a.branchName.localeCompare(b.branchName));

  return {
    tenantId,
    authorizedBranchCount: params.authorizedBranchIds === null ? rows.length : params.authorizedBranchIds.length,
    evaluatedBranchCount: rows.length,
    isEmpty: rows.length === 0,
    normalizationBasis: 'Basis points (100 bps = 1.00%) of branch net sales and events per 100 orders',
    thresholds: {
      targetPrimeCostBps: state.policy.targetPrimeCostBps,
      maxDiscountRateBps: state.policy.maxDiscountRateBps,
      maxVoidRateBps: state.policy.maxVoidRateBps,
      maxCompRateBps: state.policy.maxCompRateBps,
      maxNoSalesPer100Orders: state.policy.maxNoSalesPer100Orders,
    },
    rows,
    computedAt: nowIso,
  };
}

// ============================================================================
// 3. Live-Priced Menu Engineering (using Unified Franchise Pricing Engine)
// ============================================================================
export function evaluateLivePricedMenuEngineering(
  tenantId: string,
  params: {
    branchId: string;
    branchName: string;
    channel: PricingChannel;
    currency?: SupportedCurrency;
    atIso?: string;
    authorizedBranchIds: string[] | null;
    items: MenuEngineeringItemInput[];
  }
): MenuEngineeringMatrixResult {
  assertAuthorizedBranch(params.branchId, params.authorizedBranchIds);
  const state = getState(tenantId);
  const atIso = params.atIso || new Date().toISOString();
  const currency: SupportedCurrency = params.currency || 'PKR';

  if (params.items.length === 0) {
    const emptyRes: MenuEngineeringMatrixResult = {
      tenantId,
      branchId: params.branchId,
      branchName: params.branchName,
      channel: params.channel,
      currency,
      evaluatedAt: atIso,
      isEmpty: true,
      thresholds: {
        popularityThresholdBps: 0,
        weightedAvgContributionMinor: null,
        popularityRule: '70% of equal-share mix (Kasavana & Smith standard)',
        marginRule: 'Unit contribution >= weighted average contribution across costed items',
      },
      summary: {
        totalItems: 0,
        totalUnitsSold: 0,
        totalRevenueMinor: 0,
        stars: 0,
        plowhorses: 0,
        puzzles: 0,
        dogs: 0,
        uncosted: 0,
      },
      items: [],
    };
    state.menuEngineeringCache[`${params.branchId}::${params.channel}`] = emptyRes;
    saveState(tenantId, state);
    return emptyRes;
  }

  const totalUnitsSold = params.items.reduce((sum, x) => sum + Math.max(0, Math.trunc(x.unitsSold)), 0);
  // Kasavana & Smith popularity threshold = 70% of (1 / N)
  const popularityThresholdBps = Math.round((10000 / params.items.length) * 0.7);

  const prelim = params.items.map((entry) => {
    const units = assertNonNegativeInt(Math.trunc(entry.unitsSold), `unitsSold(${entry.item.id})`);
    if (entry.recipeCostMinor !== null) {
      assertNonNegativeInt(entry.recipeCostMinor, `recipeCostMinor(${entry.item.id})`);
    }
    const resolved = resolveUnifiedItemPrice(tenantId, {
      item: entry.item,
      branchName: params.branchName,
      branchId: params.branchId,
      franchiseId: entry.franchiseId,
      channel: params.channel,
      variantId: entry.variantId,
      variantBasePricePaisa: entry.variantBasePricePaisa,
      isCombo: entry.isCombo,
      comboId: entry.comboId,
      atIso,
    });
    const effectivePriceMinor = resolved.unitPricePaisa;
    const unitContributionMinor =
      entry.recipeCostMinor !== null ? effectivePriceMinor - entry.recipeCostMinor : null;
    const totalRevenueMinor = effectivePriceMinor * units;
    const totalContributionMinor =
      unitContributionMinor !== null ? unitContributionMinor * units : null;
    const foodCostBps =
      entry.recipeCostMinor !== null && effectivePriceMinor > 0
        ? ratioToBps(entry.recipeCostMinor, effectivePriceMinor)
        : null;
    const popularityShareBps = totalUnitsSold > 0 ? ratioToBps(units, totalUnitsSold) : 0;

    return {
      entry,
      units,
      effectivePriceMinor,
      pricingSourceSummary: (() => {
        const lastStep = resolved.resolutionTrace[resolved.resolutionTrace.length - 1];
        return lastStep ? `${lastStep.stage}: ${lastStep.note}` : 'BASE_MENU_PRICE';
      })(),
      unitContributionMinor,
      totalRevenueMinor,
      totalContributionMinor,
      foodCostBps,
      popularityShareBps,
    };
  });

  // Weighted average unit contribution across costed items with sales > 0 (or simple mean if zero sales)
  const costed = prelim.filter((p) => p.unitContributionMinor !== null);
  const costedUnits = costed.reduce((sum, p) => sum + p.units, 0);
  const weightedAvgContributionMinor =
    costed.length === 0
      ? null
      : costedUnits > 0
        ? Math.round(
            costed.reduce((sum, p) => sum + (p.totalContributionMinor ?? 0), 0) / costedUnits
          )
        : Math.round(
            costed.reduce((sum, p) => sum + (p.unitContributionMinor ?? 0), 0) / costed.length
          );

  const summary = {
    totalItems: prelim.length,
    totalUnitsSold,
    totalRevenueMinor: prelim.reduce((sum, p) => sum + p.totalRevenueMinor, 0),
    stars: 0,
    plowhorses: 0,
    puzzles: 0,
    dogs: 0,
    uncosted: 0,
  };

  const evaluated: MenuEngineeringItemEvaluation[] = prelim.map((p) => {
    let quadrant: MenuEngineeringQuadrant;
    let recommendedAction: string;

    if (p.unitContributionMinor === null || weightedAvgContributionMinor === null) {
      quadrant = 'UNCOSTED';
      recommendedAction = 'Link a verified recipe cost before classifying margin.';
      summary.uncosted += 1;
    } else {
      const highPop = totalUnitsSold > 0 && p.popularityShareBps >= popularityThresholdBps;
      const highMargin = p.unitContributionMinor >= weightedAvgContributionMinor;
      if (highPop && highMargin) {
        quadrant = 'STAR';
        recommendedAction = 'Protect recipe quality and maintain prominent menu placement.';
        summary.stars += 1;
      } else if (highPop && !highMargin) {
        quadrant = 'PLOWHORSE';
        recommendedAction = 'Review portion cost or test a modest price adjustment.';
        summary.plowhorses += 1;
      } else if (!highPop && highMargin) {
        quadrant = 'PUZZLE';
        recommendedAction = 'Increase visibility through staff prompts or featured placement.';
        summary.puzzles += 1;
      } else {
        quadrant = 'DOG';
        recommendedAction = 'Evaluate recipe simplification, repricing, or menu retirement.';
        summary.dogs += 1;
      }
    }

    return {
      itemId: p.entry.item.id,
      itemName: p.entry.item.name,
      category: p.entry.item.category || 'Uncategorized',
      channel: params.channel,
      effectivePriceMinor: p.effectivePriceMinor,
      pricingSourceSummary: p.pricingSourceSummary,
      recipeCostMinor: p.entry.recipeCostMinor,
      unitContributionMinor: p.unitContributionMinor,
      foodCostBps: p.foodCostBps,
      unitsSold: p.units,
      totalRevenueMinor: p.totalRevenueMinor,
      totalContributionMinor: p.totalContributionMinor,
      popularityShareBps: p.popularityShareBps,
      quadrant,
      recommendedAction,
    };
  });

  const result: MenuEngineeringMatrixResult = {
    tenantId,
    branchId: params.branchId,
    branchName: params.branchName,
    channel: params.channel,
    currency,
    evaluatedAt: atIso,
    isEmpty: false,
    thresholds: {
      popularityThresholdBps,
      weightedAvgContributionMinor,
      popularityRule: '70% of equal-share mix (Kasavana & Smith standard)',
      marginRule: 'Unit contribution >= weighted average contribution across costed items',
    },
    summary,
    items: evaluated,
  };

  state.menuEngineeringCache[`${params.branchId}::${params.channel}`] = result;
  saveState(tenantId, state);
  return result;
}

export function getCachedMenuEngineering(
  tenantId: string,
  branchId: string,
  channel: PricingChannel,
  authorizedBranchIds: string[] | null
): MenuEngineeringMatrixResult | null {
  assertAuthorizedBranch(branchId, authorizedBranchIds);
  const state = getState(tenantId);
  return state.menuEngineeringCache[`${branchId}::${channel}`] || null;
}

// ============================================================================
// 4. Three-Way Cashflow & Aggregator Reconciliation
// ============================================================================
export interface ReconImportLineInput {
  externalRef: string;
  orderRef?: string | null;
  localBusinessDate: string;
  grossMinor: number;
  feeMinor?: number;
  refundMinor?: number;
  netMinor?: number;
}

export function importReconciliationBatch(
  tenantId: string,
  params: {
    branchId: string;
    sourceChannel: ReconSourceChannel;
    providerName: string;
    periodStart: string;
    periodEnd: string;
    currency: SupportedCurrency;
    importSha256?: string;
    actorId: string;
    authorizedBranchIds: string[] | null;
    lines: ReconImportLineInput[];
  }
): { batch: ReconBatchRecord; items: ReconItemRecord[]; duplicateBlocked: boolean } {
  assertAuthorizedBranch(params.branchId, params.authorizedBranchIds);
  if (params.lines.length === 0) {
    throw makeTypedError('EMPTY_RECON_BATCH', 'Reconciliation batch must include at least one line.', 400);
  }

  const state = getState(tenantId);
  const canonicalPayload = JSON.stringify({
    branchId: params.branchId,
    sourceChannel: params.sourceChannel,
    providerName: params.providerName,
    lines: params.lines,
  });
  const importSha256 =
    params.importSha256 ||
    crypto.createHash('sha256').update(canonicalPayload).digest('hex');

  const existingBatch = state.reconBatches.find(
    (b) => b.sourceChannel === params.sourceChannel && b.importSha256 === importSha256
  );
  if (existingBatch) {
    throw makeTypedError(
      'DUPLICATE_SETTLEMENT_IMPORT',
      `Settlement batch with checksum ${importSha256.slice(0, 12)} was already imported (${existingBatch.id}).`,
      409
    );
  }

  const leg: ReconLeg =
    params.sourceChannel === 'POS'
      ? 'POS_SALE'
      : params.sourceChannel === 'AGGREGATOR'
        ? 'AGGREGATOR_SETTLEMENT'
        : 'BANK_CASH_RECEIPT';

  // Reject duplicate externalRef within the same leg
  for (const line of params.lines) {
    if (state.reconItems.some((i) => i.leg === leg && i.externalRef === line.externalRef)) {
      throw makeTypedError(
        'DUPLICATE_SETTLEMENT_ITEM',
        `Reconciliation line ${line.externalRef} already exists for leg ${leg}.`,
        409
      );
    }
  }

  const now = new Date().toISOString();
  const batchId = `rcb_${crypto.randomUUID().slice(0, 8)}`;
  let totalGross = 0;
  let totalFees = 0;
  let totalRefunds = 0;
  let totalNet = 0;

  const createdItems: ReconItemRecord[] = params.lines.map((line) => {
    const gross = assertNonNegativeInt(line.grossMinor, `grossMinor(${line.externalRef})`);
    const fee = assertNonNegativeInt(line.feeMinor ?? 0, `feeMinor(${line.externalRef})`);
    const refund = assertNonNegativeInt(line.refundMinor ?? 0, `refundMinor(${line.externalRef})`);
    const net = line.netMinor !== undefined ? Math.trunc(line.netMinor) : gross - fee - refund;
    totalGross += gross;
    totalFees += fee;
    totalRefunds += refund;
    totalNet += net;

    return {
      id: `rci_${crypto.randomUUID().slice(0, 8)}`,
      tenantId,
      batchId,
      branchId: params.branchId,
      leg,
      externalRef: line.externalRef,
      orderRef: line.orderRef ?? null,
      localBusinessDate: line.localBusinessDate,
      currency: params.currency,
      grossMinor: gross,
      feeMinor: fee,
      refundMinor: refund,
      netMinor: net,
      timingDiffDays: 0,
      matchStatus: 'UNMATCHED',
      createdAt: now,
    };
  });

  const batch: ReconBatchRecord = {
    id: batchId,
    tenantId,
    branchId: params.branchId,
    sourceChannel: params.sourceChannel,
    providerName: params.providerName,
    periodStart: params.periodStart,
    periodEnd: params.periodEnd,
    currency: params.currency,
    importSha256,
    status: 'IMPORTED',
    totalGrossMinor: totalGross,
    totalFeesMinor: totalFees,
    totalRefundsMinor: totalRefunds,
    totalNetMinor: totalNet,
    itemCount: createdItems.length,
    importedBy: params.actorId,
    createdAt: now,
  };

  state.reconBatches.push(batch);
  state.reconItems.push(...createdItems);

  const wmKey: SourceWatermarkKey =
    params.sourceChannel === 'POS'
      ? 'POS_SALES'
      : params.sourceChannel === 'AGGREGATOR'
        ? 'AGGREGATOR_SETTLEMENT'
        : 'BANK_RECEIPT';
  state.watermarks[`${params.branchId}::${wmKey}`] = {
    tenantId,
    branchId: params.branchId,
    sourceKey: wmKey,
    lastSyncedAt: now,
    lastRecordAt: params.periodEnd,
    recordCount: createdItems.length,
    watermarkRef: batchId,
    updatedAt: now,
  };

  saveState(tenantId, state);
  return { batch, items: createdItems, duplicateBlocked: false };
}

function daysBetweenDates(dateA: string, dateB: string): number {
  const a = Date.parse(`${dateA}T00:00:00Z`);
  const b = Date.parse(`${dateB}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round(Math.abs(b - a) / 86_400_000);
}

export function runThreeWayReconciliation(
  tenantId: string,
  params: {
    branchId: string;
    authorizedBranchIds: string[] | null;
  }
): {
  matchedExact: number;
  partialOrVarianceCandidates: number;
  unmatchedCount: number;
  candidates: MatchCandidateRecord[];
} {
  assertAuthorizedBranch(params.branchId, params.authorizedBranchIds);
  const state = getState(tenantId);
  const now = new Date().toISOString();

  const branchItems = state.reconItems.filter((i) => i.branchId === params.branchId);
  const posItems = branchItems.filter(
    (i) => i.leg === 'POS_SALE' && i.matchStatus === 'UNMATCHED'
  );
  const aggItems = branchItems.filter(
    (i) => i.leg === 'AGGREGATOR_SETTLEMENT' && i.matchStatus === 'UNMATCHED'
  );
  const bankItems = branchItems.filter(
    (i) => i.leg === 'BANK_CASH_RECEIPT' && i.matchStatus === 'UNMATCHED'
  );

  let matchedExact = 0;
  let partialOrVarianceCandidates = 0;
  const newCandidates: MatchCandidateRecord[] = [];
  const usedAgg = new Set<string>();
  const usedBank = new Set<string>();

  for (const pos of posItems) {
    const agg = aggItems.find(
      (a) =>
        !usedAgg.has(a.id) &&
        ((pos.orderRef && a.orderRef && pos.orderRef === a.orderRef) ||
          a.externalRef === pos.externalRef)
    );
    const expectedBankNet = agg ? agg.netMinor : pos.netMinor;
    const bank = bankItems.find(
      (b) =>
        !usedBank.has(b.id) &&
        ((pos.orderRef && b.orderRef && pos.orderRef === b.orderRef) ||
          (b.netMinor === expectedBankNet &&
            daysBetweenDates(pos.localBusinessDate, b.localBusinessDate) <=
              state.policy.reconTimingToleranceDays))
    );

    if (!agg && !bank) continue;

    const timingDiffDays = bank
      ? daysBetweenDates(pos.localBusinessDate, bank.localBusinessDate)
      : agg
        ? daysBetweenDates(pos.localBusinessDate, agg.localBusinessDate)
        : 0;

    if (agg) usedAgg.add(agg.id);
    if (bank) usedBank.add(bank.id);

    const hasRefund = (agg?.refundMinor ?? 0) > 0 || (pos.refundMinor ?? 0) > 0;
    const bankNet = bank ? bank.netMinor : null;
    const aggNet = agg ? agg.netMinor : pos.netMinor;
    const varianceMinor =
      bankNet !== null
        ? bankNet - aggNet
        : agg
          ? agg.grossMinor - agg.feeMinor - agg.refundMinor - pos.netMinor
          : 0;

    let matchType: MatchCandidateRecord['matchType'] = 'EXACT_3WAY';
    let confidenceBps = 10000;
    let explanation = 'Exact 3-way match across POS sale, aggregator settlement, and bank receipt.';

    if (agg && bank && varianceMinor === 0 && !hasRefund && timingDiffDays === 0) {
      matchType = 'EXACT_3WAY';
      pos.matchStatus = 'MATCHED';
      agg.matchStatus = 'MATCHED';
      bank.matchStatus = 'MATCHED';
      matchedExact += 1;
    } else if (hasRefund) {
      matchType = 'PARTIAL_REFUND';
      confidenceBps = bankNet !== null && varianceMinor === 0 ? 9200 : 7500;
      explanation = `Partial refund of ${agg?.refundMinor ?? pos.refundMinor} minor units detected; variance ${varianceMinor} minor units.`;
      pos.matchStatus = 'PARTIAL_MATCH';
      if (agg) agg.matchStatus = 'PARTIAL_MATCH';
      if (bank) bank.matchStatus = 'PARTIAL_MATCH';
      partialOrVarianceCandidates += 1;
    } else if (varianceMinor !== 0) {
      matchType = 'FEE_VARIANCE';
      confidenceBps = 7000;
      explanation = `Net settlement variance of ${varianceMinor} minor units (fees/commission difference); requires manual approval.`;
      pos.matchStatus = 'CANDIDATE';
      if (agg) agg.matchStatus = 'CANDIDATE';
      if (bank) bank.matchStatus = 'CANDIDATE';
      partialOrVarianceCandidates += 1;
    } else if (timingDiffDays > 0) {
      matchType = 'TIMING_DIFF';
      confidenceBps = 8800;
      explanation = `Settlement received ${timingDiffDays} day(s) after POS business date with zero net variance.`;
      pos.timingDiffDays = timingDiffDays;
      if (bank) bank.timingDiffDays = timingDiffDays;
      pos.matchStatus = agg && bank ? 'MATCHED' : 'PARTIAL_MATCH';
      if (agg) agg.matchStatus = bank ? 'MATCHED' : 'PARTIAL_MATCH';
      if (bank) bank.matchStatus = agg ? 'MATCHED' : 'PARTIAL_MATCH';
      if (agg && bank) matchedExact += 1;
      else partialOrVarianceCandidates += 1;
    } else {
      matchType = 'MANUAL';
      confidenceBps = 6500;
      explanation = 'Two-leg match awaiting missing third leg settlement.';
      pos.matchStatus = 'PARTIAL_MATCH';
      if (agg) agg.matchStatus = 'PARTIAL_MATCH';
      if (bank) bank.matchStatus = 'PARTIAL_MATCH';
      partialOrVarianceCandidates += 1;
    }

    const candidate: MatchCandidateRecord = {
      id: `mc_${crypto.randomUUID().slice(0, 8)}`,
      tenantId,
      branchId: params.branchId,
      posItemId: pos.id,
      aggregatorItemId: agg?.id ?? null,
      bankItemId: bank?.id ?? null,
      matchType,
      varianceMinor,
      confidenceBps,
      explanation,
      status: matchType === 'EXACT_3WAY' ? 'APPROVED' : 'PROPOSED',
      createdAt: now,
    };
    state.matchCandidates.push(candidate);
    newCandidates.push(candidate);
  }

  const unmatchedCount = state.reconItems.filter(
    (i) => i.branchId === params.branchId && i.matchStatus === 'UNMATCHED'
  ).length;

  saveState(tenantId, state);
  return {
    matchedExact,
    partialOrVarianceCandidates,
    unmatchedCount,
    candidates: newCandidates,
  };
}

export function recordManualReconciliationDecision(
  tenantId: string,
  params: {
    branchId: string;
    candidateId?: string | null;
    itemId?: string | null;
    decision: ReconDecisionRecord['decision'];
    reason: string;
    varianceMinor?: number;
    actorId: string;
    authorizedBranchIds: string[] | null;
  }
): ReconDecisionRecord {
  assertAuthorizedBranch(params.branchId, params.authorizedBranchIds);
  if (!params.reason || params.reason.trim().length < 3) {
    throw makeTypedError('REASON_REQUIRED', 'A human-readable reason (min 3 chars) is required for manual reconciliation decisions.', 400);
  }
  if (!params.candidateId && !params.itemId) {
    throw makeTypedError('TARGET_REQUIRED', 'Either candidateId or itemId is required.', 400);
  }

  const state = getState(tenantId);
  const now = new Date().toISOString();
  let resolvedVariance = params.varianceMinor ?? 0;

  if (params.candidateId) {
    const candidate = state.matchCandidates.find(
      (c) => c.id === params.candidateId && c.branchId === params.branchId
    );
    if (!candidate) {
      throw makeTypedError('CANDIDATE_NOT_FOUND', `Match candidate ${params.candidateId} not found in branch ${params.branchId}.`, 404);
    }
    resolvedVariance = params.varianceMinor ?? candidate.varianceMinor;
    candidate.status =
      params.decision === 'REJECT_MATCH' || params.decision === 'ESCALATE_DISPUTE'
        ? 'REJECTED'
        : 'APPROVED';

    const linkedIds = [candidate.posItemId, candidate.aggregatorItemId, candidate.bankItemId].filter(
      (id): id is string => Boolean(id)
    );
    for (const id of linkedIds) {
      const item = state.reconItems.find((i) => i.id === id);
      if (!item) continue;
      if (params.decision === 'APPROVE_MATCH' || params.decision === 'APPROVE_VARIANCE' || params.decision === 'MANUAL_ADJUSTMENT') {
        item.matchStatus = 'MANUAL_APPROVED';
      } else if (params.decision === 'ESCALATE_DISPUTE') {
        item.matchStatus = 'DISPUTED';
      } else if (params.decision === 'REJECT_MATCH') {
        item.matchStatus = 'UNMATCHED';
      }
    }
  } else if (params.itemId) {
    const item = state.reconItems.find(
      (i) => i.id === params.itemId && i.branchId === params.branchId
    );
    if (!item) {
      throw makeTypedError('RECON_ITEM_NOT_FOUND', `Reconciliation item ${params.itemId} not found in branch ${params.branchId}.`, 404);
    }
    item.matchStatus =
      params.decision === 'ESCALATE_DISPUTE' ? 'DISPUTED' : 'MANUAL_APPROVED';
  }

  const record: ReconDecisionRecord = {
    id: `rcd_${crypto.randomUUID().slice(0, 8)}`,
    tenantId,
    branchId: params.branchId,
    candidateId: params.candidateId ?? null,
    itemId: params.itemId ?? null,
    decision: params.decision,
    reason: params.reason.trim(),
    varianceMinor: Math.trunc(resolvedVariance),
    actorId: params.actorId,
    createdAt: now,
  };

  state.reconDecisions.push(record);
  saveState(tenantId, state);

  void persistReconciliationDecisionSql({
    tenantId,
    id: record.id,
    branchId: record.branchId,
    candidateId: record.candidateId,
    itemId: record.itemId,
    decision: record.decision,
    reason: record.reason,
    varianceMinor: record.varianceMinor,
    actorId: record.actorId,
  }).catch(() => undefined);

  return record;
}

export function getReconciliationWorkbench(
  tenantId: string,
  params: {
    branchId: string;
    authorizedBranchIds: string[] | null;
  }
): {
  isEmpty: boolean;
  batches: ReconBatchRecord[];
  unmatchedItems: ReconItemRecord[];
  candidates: MatchCandidateRecord[];
  decisions: ReconDecisionRecord[];
  totals: {
    totalItems: number;
    matchedCount: number;
    unmatchedCount: number;
    disputedCount: number;
    unmatchedNetMinor: number;
  };
} {
  assertAuthorizedBranch(params.branchId, params.authorizedBranchIds);
  const state = getState(tenantId);
  const batches = state.reconBatches.filter((b) => b.branchId === params.branchId);
  const items = state.reconItems.filter((i) => i.branchId === params.branchId);
  const unmatchedItems = items.filter((i) => i.matchStatus === 'UNMATCHED' || i.matchStatus === 'CANDIDATE' || i.matchStatus === 'PARTIAL_MATCH');
  const candidates = state.matchCandidates.filter((c) => c.branchId === params.branchId);
  const decisions = state.reconDecisions.filter((d) => d.branchId === params.branchId);

  return {
    isEmpty: items.length === 0,
    batches,
    unmatchedItems,
    candidates,
    decisions,
    totals: {
      totalItems: items.length,
      matchedCount: items.filter((i) => i.matchStatus === 'MATCHED' || i.matchStatus === 'MANUAL_APPROVED').length,
      unmatchedCount: items.filter((i) => i.matchStatus === 'UNMATCHED').length,
      disputedCount: items.filter((i) => i.matchStatus === 'DISPUTED').length,
      unmatchedNetMinor: items
        .filter((i) => i.matchStatus === 'UNMATCHED')
        .reduce((sum, i) => sum + i.netMinor, 0),
    },
  };
}

// ============================================================================
// 5. Loss-Prevention Anomaly Feed (Explainable, Human Review Required)
// ============================================================================
export interface AnomalySignalInput {
  branchId: string;
  eventType: AnomalyEventType;
  localBusinessDate: string;
  currency: SupportedCurrency;
  impactMinor: number;
  baselineBps: number;
  observedBps: number;
  evidence: Record<string, unknown>;
  dedupeKey?: string;
}

export function ingestLossPreventionAnomaly(
  tenantId: string,
  params: AnomalySignalInput & { authorizedBranchIds: string[] | null }
): { event: AnomalyEventRecord; deduplicated: boolean } {
  assertAuthorizedBranch(params.branchId, params.authorizedBranchIds);
  assertNonNegativeInt(params.impactMinor, 'impactMinor');
  assertNonNegativeInt(params.baselineBps, 'baselineBps');
  assertNonNegativeInt(params.observedBps, 'observedBps');

  const state = getState(tenantId);
  const dedupeKey =
    params.dedupeKey ||
    `${params.branchId}:${params.eventType}:${params.localBusinessDate}:${params.observedBps}`;

  const existing = state.anomalyEvents.find((e) => e.dedupeKey === dedupeKey);
  if (existing) {
    return { event: existing, deduplicated: true };
  }

  const ratioDelta = params.observedBps - params.baselineBps;
  let severity: AnomalySeverity = 'LOW';
  if (ratioDelta >= 500 || params.impactMinor >= 1_000_000) severity = 'CRITICAL';
  else if (ratioDelta >= 250 || params.impactMinor >= 500_000) severity = 'HIGH';
  else if (ratioDelta >= 100 || params.impactMinor >= 100_000) severity = 'MEDIUM';

  const labelMap: Record<AnomalyEventType, string> = {
    DISCOUNT_SPIKE: 'Discount rate rose above branch baseline',
    VOID_AFTER_PRINT: 'Post-print void activity exceeded branch baseline',
    EXCESSIVE_COMP: 'Complimentary item rate exceeded branch baseline',
    NO_SALE_DRAWER_OPEN: 'No-sale cash drawer opens exceeded shift baseline',
    REFUND_CLUSTER: 'Refund concentration exceeded branch baseline',
  };

  // Neutral, explainable signal wording — never accuses an employee automatically
  const explanation = `${labelMap[params.eventType]}: observed ${(params.observedBps / 100).toFixed(2)}% vs baseline ${(params.baselineBps / 100).toFixed(2)}% (${params.impactMinor} minor units). Flagged for human verification; not an automated misconduct finding.`;

  const now = new Date().toISOString();
  const event: AnomalyEventRecord = {
    id: `anom_${crypto.randomUUID().slice(0, 8)}`,
    tenantId,
    branchId: params.branchId,
    eventType: params.eventType,
    severity,
    localBusinessDate: params.localBusinessDate,
    currency: params.currency,
    impactMinor: params.impactMinor,
    baselineBps: params.baselineBps,
    observedBps: params.observedBps,
    evidence: params.evidence,
    explanation,
    requiresHumanReview: true,
    autoAccusation: false,
    status: 'OPEN',
    dedupeKey,
    detectedAt: now,
  };

  state.anomalyEvents.push(event);
  state.watermarks[`${params.branchId}::POS_ANOMALY_EVENTS`] = {
    tenantId,
    branchId: params.branchId,
    sourceKey: 'POS_ANOMALY_EVENTS',
    lastSyncedAt: now,
    lastRecordAt: now,
    recordCount: state.anomalyEvents.filter((e) => e.branchId === params.branchId).length,
    watermarkRef: event.id,
    updatedAt: now,
  };

  saveState(tenantId, state);
  return { event, deduplicated: false };
}

export function reviewAnomalyEvent(
  tenantId: string,
  params: {
    anomalyEventId: string;
    action: AnomalyReviewActionRecord['action'];
    reviewerId: string;
    notes: string;
    authorizedBranchIds: string[] | null;
  }
): { event: AnomalyEventRecord; reviewAction: AnomalyReviewActionRecord } {
  if (!params.notes || params.notes.trim().length < 3) {
    throw makeTypedError('REVIEW_NOTES_REQUIRED', 'Reviewer notes (min 3 chars) are required.', 400);
  }
  const state = getState(tenantId);
  const event = state.anomalyEvents.find((e) => e.id === params.anomalyEventId);
  if (!event) {
    throw makeTypedError('ANOMALY_NOT_FOUND', `Anomaly event ${params.anomalyEventId} not found.`, 404);
  }
  assertAuthorizedBranch(event.branchId, params.authorizedBranchIds);

  if (params.action === 'ACKNOWLEDGE') event.status = 'UNDER_REVIEW';
  else if (params.action === 'MARK_FALSE_POSITIVE') event.status = 'FALSE_POSITIVE';
  else if (params.action === 'CONFIRM_ISSUE') event.status = 'CONFIRMED_ISSUE';
  else if (params.action === 'DISMISS') event.status = 'DISMISSED';

  const reviewAction: AnomalyReviewActionRecord = {
    id: `rev_${crypto.randomUUID().slice(0, 8)}`,
    tenantId,
    anomalyEventId: event.id,
    action: params.action,
    reviewerId: params.reviewerId,
    notes: params.notes.trim(),
    createdAt: new Date().toISOString(),
  };

  state.reviewActions.push(reviewAction);
  saveState(tenantId, state);

  void persistAnomalyReviewActionSql({
    tenantId,
    id: reviewAction.id,
    anomalyEventId: reviewAction.anomalyEventId,
    action: reviewAction.action,
    reviewerId: reviewAction.reviewerId,
    notes: reviewAction.notes,
  }).catch(() => undefined);

  return { event, reviewAction };
}

export function listAnomalyFeed(
  tenantId: string,
  params: {
    branchId?: string;
    authorizedBranchIds: string[] | null;
  }
): {
  isEmpty: boolean;
  events: AnomalyEventRecord[];
  reviewActions: AnomalyReviewActionRecord[];
} {
  if (params.branchId) {
    assertAuthorizedBranch(params.branchId, params.authorizedBranchIds);
  }
  const state = getState(tenantId);
  const events = state.anomalyEvents
    .filter((e) => {
      if (params.branchId && e.branchId !== params.branchId) return false;
      if (params.authorizedBranchIds !== null && !params.authorizedBranchIds.includes(e.branchId)) {
        return false;
      }
      return true;
    })
    .sort((a, b) => b.detectedAt.localeCompare(a.detectedAt));

  const visibleEventIds = new Set(events.map((e) => e.id));
  const reviewActions = state.reviewActions.filter((r) => visibleEventIds.has(r.anomalyEventId));

  return {
    isEmpty: events.length === 0,
    events,
    reviewActions,
  };
}
