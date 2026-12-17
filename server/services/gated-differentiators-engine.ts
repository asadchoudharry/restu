/**
 * Phase 09 — Gated Competitive Differentiators Engine
 *
 * ALL 9 capabilities are strictly DEFAULT OFF / INERT until explicitly enabled
 * with required legal, privacy, consent, and licensed-provider gates:
 *   1. COGS_BENCHMARK — Consent-based anonymised city COGS benchmark (k>=5 suppression, zero raw disclosure)
 *   2. POOLED_BUYING — Opt-in pooled buying with approved suppliers & zero competitor price coordination
 *   3. VOICE_COPILOT — Urdu/Arabic/English voice-note copilot (validate-or-error, transcript review & write confirmation)
 *   4. CCTV_CLIPPER — Lawful-purpose micro-clipper (privacy notice, retention expiry, append-only audit, NO biometrics)
 *   5. SHARIAH_BNPL — Licensed partner & Shariah-approved supplier BNPL referral only (no lending, no fake approval)
 *   6. SPLIT_SETTLEMENT — Licensed payment partner multi-party split settlement (zero-sum conservation, no custody)
 *   7. KDS_DYNAMIC_MENU — KDS load-aware menu suggestions via existing pricing engine (never reprices accepted orders)
 *   8. SURPLUS_BAGS — Surplus bags with food-safety & allergen disclosure, optimistic stock lock, and expiry
 *   9. STAFF_BOUNTIES — Transparent staff micro-bounties with payroll/legal review, manager approval & no punitive surveillance
 */

import crypto from 'node:crypto';
import { DurableTenantStore } from './durable-module-store.ts';
import {
  resolveUnifiedItemPrice,
  type PricingChannel,
} from './unified-franchise-pricing-engine.ts';
import type { MenuItem } from '../../src/types/rektrs.ts';
import {
  persistClipAccessLogSql,
  persistFeatureApprovalSql,
} from './gated-differentiators-sql-repo.ts';

export type GatedFeatureKey =
  | 'COGS_BENCHMARK'
  | 'POOLED_BUYING'
  | 'VOICE_COPILOT'
  | 'CCTV_CLIPPER'
  | 'SHARIAH_BNPL'
  | 'SPLIT_SETTLEMENT'
  | 'KDS_DYNAMIC_MENU'
  | 'SURPLUS_BAGS'
  | 'STAFF_BOUNTIES';

export const ALL_GATED_FEATURES: GatedFeatureKey[] = [
  'COGS_BENCHMARK',
  'POOLED_BUYING',
  'VOICE_COPILOT',
  'CCTV_CLIPPER',
  'SHARIAH_BNPL',
  'SPLIT_SETTLEMENT',
  'KDS_DYNAMIC_MENU',
  'SURPLUS_BAGS',
  'STAFF_BOUNTIES',
];

export type SupportedCurrency = 'PKR' | 'SAR' | 'AED' | 'USD' | 'GBP';

export interface FeatureApprovalRecord {
  tenantId: string;
  featureKey: GatedFeatureKey;
  enabled: boolean;
  legalApproved: boolean;
  providerValidated: boolean;
  privacyNoticeApproved: boolean;
  jurisdiction: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  updatedAt: string;
}

export interface ConsentVersionRecord {
  id: string;
  tenantId: string;
  featureKey: GatedFeatureKey;
  version: string;
  status: 'OPTED_IN' | 'REVOKED';
  retentionDays: number | null;
  consentedBy: string;
  consentedAt: string;
  revokedBy: string | null;
  revokedAt: string | null;
}

export interface BenchmarkContribution {
  tenantId: string;
  city: string;
  category: string;
  localBusinessDate: string;
  cogsBps: number;
}

export interface BenchmarkCohortSummary {
  city: string;
  category: string;
  localBusinessDate: string;
  participantCount: number;
  minCohortSize: number;
  suppressed: boolean;
  suppressionReason: string | null;
  medianCogsBps: number | null;
  p25CogsBps: number | null;
  p75CogsBps: number | null;
  rawCompetitorDataIncluded: false;
}

export interface BuyingCampaignRecord {
  id: string;
  tenantId: string;
  supplierId: string;
  supplierName: string;
  supplierApproved: true;
  itemCategory: string;
  committedQty: number;
  noPriceCoordinationAck: true;
  status: 'INTEREST_RECORDED' | 'CONFIRMED' | 'WITHDRAWN' | 'CLOSED';
  createdBy: string;
  createdAt: string;
}

export interface VoiceJobRecord {
  id: string;
  tenantId: string;
  branchId: string;
  languageCode: 'ur' | 'ar' | 'en';
  providerName: string;
  transcriptText: string;
  intentAction: string;
  isWriteAction: boolean;
  transcriptReviewed: boolean;
  writeConfirmed: boolean;
  status: 'UNCONFIGURED' | 'TRANSCRIBED' | 'AWAITING_CONFIRMATION' | 'EXECUTED' | 'REJECTED' | 'FAILED';
  actorId: string;
  createdAt: string;
}

export interface ClipAccessLogRecord {
  id: string;
  tenantId: string;
  branchId: string;
  cameraId: string;
  lawfulPurpose: string;
  privacyNoticeVerified: true;
  biometricDisabled: true;
  retentionExpiresAt: string;
  providerName: string;
  actorId: string;
  status: 'UNCONFIGURED' | 'GRANTED' | 'EXPIRED' | 'DENIED';
  createdAt: string;
}

export interface FinancingReferralRecord {
  id: string;
  tenantId: string;
  partnerName: string;
  partnerLicenseNo: string | null;
  shariahCertificateRef: string | null;
  partnerLicensed: boolean;
  requestedAmountMinor: number;
  currency: SupportedCurrency;
  status: 'PARTNER_UNCONFIGURED' | 'REFERRED' | 'PARTNER_APPROVED' | 'PARTNER_REJECTED' | 'WITHDRAWN';
  actorId: string;
  createdAt: string;
}

export interface SettlementLeg {
  partyId: string;
  partyRole: 'MERCHANT' | 'FRANCHISOR' | 'AGGREGATOR' | 'PAYMENT_GATEWAY' | 'DELIVERY_PARTNER';
  amountMinor: number;
}

export interface SettlementInstructionRecord {
  id: string;
  tenantId: string;
  orderId: string;
  partnerName: string;
  partnerLicensed: boolean;
  currency: SupportedCurrency;
  totalMinor: number;
  legs: SettlementLeg[];
  legsSumMinor: number;
  custodyHeld: false;
  status: 'PARTNER_UNCONFIGURED' | 'PREVIEW' | 'SUBMITTED' | 'SETTLED' | 'FAILED';
  createdAt: string;
}

export interface KdsMenuSuggestion {
  id: string;
  branchId: string;
  itemId: string;
  itemName: string;
  kitchenLoadPct: number;
  currentPriceMinor: number;
  suggestedAction: 'PAUSE_ITEM' | 'EXTEND_PREP_ETA' | 'SUGGEST_PRICE_REVIEW';
  suggestedPriceMinor: number | null;
  requiresManagerApproval: true;
  neverRepricesAcceptedOrders: true;
  status: 'SUGGESTED' | 'APPROVED' | 'REJECTED';
  createdAt: string;
}

export interface SurplusOfferRecord {
  id: string;
  tenantId: string;
  branchId: string;
  title: string;
  allergens: string[];
  foodSafetyChecked: true;
  currency: SupportedCurrency;
  originalPriceMinor: number;
  surplusPriceMinor: number;
  quantityTotal: number;
  quantityReserved: number;
  expiresAt: string;
  version: number;
  status: 'ACTIVE' | 'SOLD_OUT' | 'EXPIRED' | 'WITHDRAWN';
  createdAt: string;
}

export interface BountyRuleRecord {
  id: string;
  tenantId: string;
  title: string;
  eligibilityCriteria: string;
  rewardMinor: number;
  currency: SupportedCurrency;
  payrollLegalReviewed: boolean;
  noPunitiveSurveillance: true;
  active: boolean;
  createdBy: string;
  createdAt: string;
}

export interface BountyAwardRecord {
  id: string;
  tenantId: string;
  ruleId: string;
  staffId: string;
  rewardMinor: number;
  currency: SupportedCurrency;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'PAID';
  approvedBy: string | null;
  notes: string;
  createdAt: string;
}

interface TenantGatedState {
  approvals: Record<GatedFeatureKey, FeatureApprovalRecord>;
  consents: ConsentVersionRecord[];
  buyingCampaigns: BuyingCampaignRecord[];
  voiceProvider: { configured: boolean; providerName: string | null };
  voiceJobs: VoiceJobRecord[];
  videoProvider: { configured: boolean; providerName: string | null; maxRetentionDays: number };
  clipLogs: ClipAccessLogRecord[];
  bnplPartner: {
    configured: boolean;
    partnerName: string | null;
    partnerLicensed: boolean;
    partnerLicenseNo: string | null;
    shariahCertificateRef: string | null;
  };
  financingReferrals: FinancingReferralRecord[];
  settlementPartner: {
    configured: boolean;
    partnerName: string | null;
    partnerLicensed: boolean;
  };
  settlementInstructions: SettlementInstructionRecord[];
  kdsSuggestions: KdsMenuSuggestion[];
  surplusOffers: SurplusOfferRecord[];
  bountyRules: BountyRuleRecord[];
  bountyAwards: BountyAwardRecord[];
}

// Cross-tenant anonymised benchmark pool (stores ONLY opted-in tenant COGS bps, never returned raw)
const benchmarkPool = new Map<string, BenchmarkContribution>();

function defaultApprovals(tenantId: string): Record<GatedFeatureKey, FeatureApprovalRecord> {
  const now = new Date().toISOString();
  const out = {} as Record<GatedFeatureKey, FeatureApprovalRecord>;
  for (const key of ALL_GATED_FEATURES) {
    out[key] = {
      tenantId,
      featureKey: key,
      enabled: false,
      legalApproved: false,
      providerValidated: false,
      privacyNoticeApproved: false,
      jurisdiction: null,
      approvedBy: null,
      approvedAt: null,
      updatedAt: now,
    };
  }
  return out;
}

function defaultTenantGatedState(tenantId: string): TenantGatedState {
  return {
    approvals: defaultApprovals(tenantId),
    consents: [],
    buyingCampaigns: [],
    voiceProvider: { configured: false, providerName: null },
    voiceJobs: [],
    videoProvider: { configured: false, providerName: null, maxRetentionDays: 14 },
    clipLogs: [],
    bnplPartner: {
      configured: false,
      partnerName: null,
      partnerLicensed: false,
      partnerLicenseNo: null,
      shariahCertificateRef: null,
    },
    financingReferrals: [],
    settlementPartner: {
      configured: false,
      partnerName: null,
      partnerLicensed: false,
    },
    settlementInstructions: [],
    kdsSuggestions: [],
    surplusOffers: [],
    bountyRules: [],
    bountyAwards: [],
  };
}

const gatedStore = new DurableTenantStore<TenantGatedState>('gated-differentiators-p09');

function getState(tenantId: string): TenantGatedState {
  const existing = gatedStore.get(tenantId);
  if (existing) return existing;
  const fresh = defaultTenantGatedState(tenantId);
  gatedStore.set(tenantId, fresh);
  return fresh;
}

function saveState(tenantId: string, state: TenantGatedState): void {
  gatedStore.set(tenantId, state);
}

export function __resetGatedDifferentiatorsForTests(tenantId?: string): void {
  if (tenantId) {
    gatedStore.delete(tenantId);
    for (const [k, v] of benchmarkPool.entries()) {
      if (v.tenantId === tenantId) benchmarkPool.delete(k);
    }
    return;
  }
  gatedStore.clear();
  benchmarkPool.clear();
}

function makeTypedError(
  code: string,
  message: string,
  statusCode = 400
): Error & { code: string; statusCode: number } {
  const err = new Error(message) as Error & { code: string; statusCode: number };
  err.code = code;
  err.statusCode = statusCode;
  return err;
}

function assertPositiveInt(val: number, field: string): number {
  if (!Number.isInteger(val) || val <= 0) {
    throw makeTypedError('INVALID_INTEGER', `${field} must be a positive integer.`, 400);
  }
  return val;
}

// ============================================================================
// Feature Registry, Gates & Explicit Consent
// ============================================================================
export function listFeatureApprovals(tenantId: string): FeatureApprovalRecord[] {
  const state = getState(tenantId);
  return ALL_GATED_FEATURES.map((k) => ({ ...state.approvals[k] }));
}

export function updateFeatureApprovalGate(
  tenantId: string,
  params: {
    featureKey: GatedFeatureKey;
    enabled: boolean;
    legalApproved: boolean;
    providerValidated?: boolean;
    privacyNoticeApproved?: boolean;
    jurisdiction?: string;
    actorId: string;
  }
): FeatureApprovalRecord {
  if (params.enabled && !params.legalApproved) {
    throw makeTypedError(
      'LEGAL_APPROVAL_REQUIRED',
      `Feature ${params.featureKey} cannot be enabled without explicit legal/compliance approval.`,
      403
    );
  }
  const state = getState(tenantId);
  const now = new Date().toISOString();
  const prev = state.approvals[params.featureKey];
  const updated: FeatureApprovalRecord = {
    tenantId,
    featureKey: params.featureKey,
    enabled: params.enabled,
    legalApproved: params.legalApproved,
    providerValidated: params.providerValidated ?? prev.providerValidated,
    privacyNoticeApproved: params.privacyNoticeApproved ?? prev.privacyNoticeApproved,
    jurisdiction: params.jurisdiction ?? prev.jurisdiction,
    approvedBy: params.actorId,
    approvedAt: params.enabled ? now : prev.approvedAt,
    updatedAt: now,
  };
  state.approvals[params.featureKey] = updated;
  saveState(tenantId, state);

  void persistFeatureApprovalSql({
    tenantId,
    featureKey: updated.featureKey,
    enabled: updated.enabled,
    legalApproved: updated.legalApproved,
    providerValidated: updated.providerValidated,
    privacyNoticeApproved: updated.privacyNoticeApproved,
    jurisdiction: updated.jurisdiction,
    approvedBy: updated.approvedBy,
  }).catch(() => undefined);

  return updated;
}

function assertFeatureEnabled(tenantId: string, featureKey: GatedFeatureKey): FeatureApprovalRecord {
  const state = getState(tenantId);
  const gate = state.approvals[featureKey];
  if (!gate || !gate.enabled || !gate.legalApproved) {
    throw makeTypedError(
      'FEATURE_DISABLED',
      `Capability ${featureKey} is disabled by default until approved and enabled.`,
      403
    );
  }
  return gate;
}

export function recordFeatureConsent(
  tenantId: string,
  params: {
    featureKey: GatedFeatureKey;
    version: string;
    retentionDays?: number | null;
    actorId: string;
  }
): ConsentVersionRecord {
  const state = getState(tenantId);
  const now = new Date().toISOString();
  const record: ConsentVersionRecord = {
    id: `cns_${crypto.randomUUID().slice(0, 8)}`,
    tenantId,
    featureKey: params.featureKey,
    version: params.version.trim() || 'v1',
    status: 'OPTED_IN',
    retentionDays: params.retentionDays ?? null,
    consentedBy: params.actorId,
    consentedAt: now,
    revokedBy: null,
    revokedAt: null,
  };
  state.consents.push(record);
  saveState(tenantId, state);
  return record;
}

export function revokeFeatureConsent(
  tenantId: string,
  params: { featureKey: GatedFeatureKey; actorId: string }
): { revokedCount: number; benchmarkEntriesPurged: number } {
  const state = getState(tenantId);
  const now = new Date().toISOString();
  let revokedCount = 0;
  for (const c of state.consents) {
    if (c.featureKey === params.featureKey && c.status === 'OPTED_IN') {
      c.status = 'REVOKED';
      c.revokedBy = params.actorId;
      c.revokedAt = now;
      revokedCount += 1;
    }
  }
  let benchmarkEntriesPurged = 0;
  if (params.featureKey === 'COGS_BENCHMARK') {
    for (const [k, v] of benchmarkPool.entries()) {
      if (v.tenantId === tenantId) {
        benchmarkPool.delete(k);
        benchmarkEntriesPurged += 1;
      }
    }
  }
  saveState(tenantId, state);
  return { revokedCount, benchmarkEntriesPurged };
}

function hasActiveConsent(tenantId: string, featureKey: GatedFeatureKey): boolean {
  const state = getState(tenantId);
  const latest = [...state.consents]
    .filter((c) => c.featureKey === featureKey)
    .sort((a, b) => b.consentedAt.localeCompare(a.consentedAt))[0];
  return Boolean(latest && latest.status === 'OPTED_IN');
}

function assertActiveConsent(tenantId: string, featureKey: GatedFeatureKey): void {
  if (!hasActiveConsent(tenantId, featureKey)) {
    throw makeTypedError(
      'CONSENT_REQUIRED',
      `Active opt-in consent is required for ${featureKey}.`,
      403
    );
  }
}

// ============================================================================
// 1. Consent-Based Anonymised City COGS Benchmark (k >= 5 suppression)
// ============================================================================
export function submitBenchmarkContribution(
  tenantId: string,
  params: { city: string; category: string; localBusinessDate: string; cogsBps: number }
): { accepted: boolean } {
  assertFeatureEnabled(tenantId, 'COGS_BENCHMARK');
  assertActiveConsent(tenantId, 'COGS_BENCHMARK');
  if (!Number.isInteger(params.cogsBps) || params.cogsBps < 0 || params.cogsBps > 10000) {
    throw makeTypedError('INVALID_COGS_BPS', 'cogsBps must be an integer between 0 and 10000.', 400);
  }
  const key = `${tenantId}::${params.city.trim().toLowerCase()}::${params.category.trim().toLowerCase()}::${params.localBusinessDate}`;
  benchmarkPool.set(key, {
    tenantId,
    city: params.city.trim(),
    category: params.category.trim(),
    localBusinessDate: params.localBusinessDate,
    cogsBps: params.cogsBps,
  });
  return { accepted: true };
}

export function getAnonymisedCityBenchmark(
  tenantId: string,
  params: { city: string; category: string; localBusinessDate: string; minCohortSize?: number }
): BenchmarkCohortSummary {
  assertFeatureEnabled(tenantId, 'COGS_BENCHMARK');
  assertActiveConsent(tenantId, 'COGS_BENCHMARK');

  const minCohortSize = Math.max(5, Math.trunc(params.minCohortSize ?? 5));
  const cityNorm = params.city.trim().toLowerCase();
  const catNorm = params.category.trim().toLowerCase();

  // Only include tenants who STILL hold active consent
  const values: number[] = [];
  for (const contrib of benchmarkPool.values()) {
    if (
      contrib.city.toLowerCase() === cityNorm &&
      contrib.category.toLowerCase() === catNorm &&
      contrib.localBusinessDate === params.localBusinessDate &&
      hasActiveConsent(contrib.tenantId, 'COGS_BENCHMARK')
    ) {
      values.push(contrib.cogsBps);
    }
  }

  values.sort((a, b) => a - b);
  if (values.length < minCohortSize) {
    return {
      city: params.city,
      category: params.category,
      localBusinessDate: params.localBusinessDate,
      participantCount: values.length,
      minCohortSize,
      suppressed: true,
      suppressionReason: `Cohort suppressed: ${values.length} opted-in participant(s) is below minimum privacy threshold (${minCohortSize}).`,
      medianCogsBps: null,
      p25CogsBps: null,
      p75CogsBps: null,
      rawCompetitorDataIncluded: false,
    };
  }

  const pct = (p: number) => {
    const idx = Math.floor((values.length - 1) * p);
    return values[idx];
  };

  return {
    city: params.city,
    category: params.category,
    localBusinessDate: params.localBusinessDate,
    participantCount: values.length,
    minCohortSize,
    suppressed: false,
    suppressionReason: null,
    medianCogsBps: pct(0.5),
    p25CogsBps: pct(0.25),
    p75CogsBps: pct(0.75),
    rawCompetitorDataIncluded: false,
  };
}

// ============================================================================
// 2. Pooled Buying Opt-In (Approved Suppliers, No Price Coordination)
// ============================================================================
export function recordPooledBuyingInterest(
  tenantId: string,
  params: {
    supplierId: string;
    supplierName: string;
    supplierApproved: boolean;
    itemCategory: string;
    committedQty: number;
    noPriceCoordinationAck: boolean;
    actorId: string;
  }
): BuyingCampaignRecord {
  assertFeatureEnabled(tenantId, 'POOLED_BUYING');
  assertActiveConsent(tenantId, 'POOLED_BUYING');
  if (!params.supplierApproved) {
    throw makeTypedError('UNAPPROVED_SUPPLIER', 'Pooled buying is restricted to pre-approved suppliers.', 403);
  }
  if (!params.noPriceCoordinationAck) {
    throw makeTypedError(
      'COMPETITION_POLICY_REQUIRED',
      'Explicit acknowledgement of non-coordination antitrust rules is required.',
      400
    );
  }
  assertPositiveInt(params.committedQty, 'committedQty');

  const state = getState(tenantId);
  const record: BuyingCampaignRecord = {
    id: `buy_${crypto.randomUUID().slice(0, 8)}`,
    tenantId,
    supplierId: params.supplierId,
    supplierName: params.supplierName,
    supplierApproved: true,
    itemCategory: params.itemCategory,
    committedQty: params.committedQty,
    noPriceCoordinationAck: true,
    status: 'INTEREST_RECORDED',
    createdBy: params.actorId,
    createdAt: new Date().toISOString(),
  };
  state.buyingCampaigns.push(record);
  saveState(tenantId, state);
  return record;
}

// ============================================================================
// 3. Urdu / Arabic Voice-Note Copilot (Validate-or-Error + Write Confirmation)
// ============================================================================
export function configureVoiceCopilotProvider(
  tenantId: string,
  params: { configured: boolean; providerName: string | null }
): void {
  const state = getState(tenantId);
  state.voiceProvider = {
    configured: params.configured && Boolean(params.providerName),
    providerName: params.providerName,
  };
  saveState(tenantId, state);
}

export function submitVoiceCopilotJob(
  tenantId: string,
  params: {
    branchId: string;
    languageCode: 'ur' | 'ar' | 'en';
    transcriptText: string;
    intentAction: string;
    isWriteAction: boolean;
    actorId: string;
  }
): VoiceJobRecord {
  assertFeatureEnabled(tenantId, 'VOICE_COPILOT');
  assertActiveConsent(tenantId, 'VOICE_COPILOT');
  const state = getState(tenantId);
  if (!state.voiceProvider.configured || !state.voiceProvider.providerName) {
    throw makeTypedError(
      'VOICE_PROVIDER_UNCONFIGURED',
      'Voice copilot provider is not configured; cannot process audio or fake transcription.',
      503
    );
  }
  const job: VoiceJobRecord = {
    id: `vj_${crypto.randomUUID().slice(0, 8)}`,
    tenantId,
    branchId: params.branchId,
    languageCode: params.languageCode,
    providerName: state.voiceProvider.providerName,
    transcriptText: params.transcriptText,
    intentAction: params.intentAction,
    isWriteAction: params.isWriteAction,
    transcriptReviewed: false,
    writeConfirmed: false,
    status: params.isWriteAction ? 'AWAITING_CONFIRMATION' : 'TRANSCRIBED',
    actorId: params.actorId,
    createdAt: new Date().toISOString(),
  };
  state.voiceJobs.push(job);
  saveState(tenantId, state);
  return job;
}

export function executeVoiceCopilotJob(
  tenantId: string,
  params: {
    jobId: string;
    transcriptReviewed: boolean;
    writeConfirmed: boolean;
  }
): VoiceJobRecord {
  assertFeatureEnabled(tenantId, 'VOICE_COPILOT');
  const state = getState(tenantId);
  const job = state.voiceJobs.find((j) => j.id === params.jobId);
  if (!job) throw makeTypedError('VOICE_JOB_NOT_FOUND', `Voice job ${params.jobId} not found.`, 404);

  job.transcriptReviewed = params.transcriptReviewed;
  job.writeConfirmed = params.writeConfirmed;

  if (job.isWriteAction && (!params.transcriptReviewed || !params.writeConfirmed)) {
    throw makeTypedError(
      'CONFIRMATION_REQUIRED',
      'Write actions from voice notes require both transcript review and explicit human confirmation.',
      409
    );
  }
  job.status = 'EXECUTED';
  saveState(tenantId, state);
  return job;
}

// ============================================================================
// 4. CCTV Micro-Clipper (Lawful Purpose, Privacy Notice, Retention, No Biometrics)
// ============================================================================
export function configureVideoClipProvider(
  tenantId: string,
  params: { configured: boolean; providerName: string | null; maxRetentionDays?: number }
): void {
  const state = getState(tenantId);
  state.videoProvider = {
    configured: params.configured && Boolean(params.providerName),
    providerName: params.providerName,
    maxRetentionDays: Math.min(30, Math.max(1, Math.trunc(params.maxRetentionDays ?? 14))),
  };
  saveState(tenantId, state);
}

export function requestAuthorisedCctvClip(
  tenantId: string,
  params: {
    branchId: string;
    cameraId: string;
    lawfulPurpose: string;
    privacyNoticeVerified: boolean;
    biometricRequested?: boolean;
    retentionDays: number;
    actorId: string;
    nowIso?: string;
  }
): ClipAccessLogRecord {
  const gate = assertFeatureEnabled(tenantId, 'CCTV_CLIPPER');
  if (!gate.privacyNoticeApproved || !params.privacyNoticeVerified) {
    throw makeTypedError(
      'PRIVACY_NOTICE_REQUIRED',
      'Verified workplace privacy notice is mandatory before accessing CCTV clips.',
      403
    );
  }
  if (params.biometricRequested) {
    throw makeTypedError(
      'BIOMETRIC_PROHIBITED',
      'Biometric or facial identification on CCTV clips is strictly prohibited.',
      403
    );
  }
  const state = getState(tenantId);
  if (!state.videoProvider.configured || !state.videoProvider.providerName) {
    throw makeTypedError(
      'VIDEO_PROVIDER_UNCONFIGURED',
      'Approved video provider is not configured.',
      503
    );
  }
  const retentionDays = Math.min(state.videoProvider.maxRetentionDays, assertPositiveInt(params.retentionDays, 'retentionDays'));
  const nowMs = Date.parse(params.nowIso || new Date().toISOString());
  const retentionExpiresAt = new Date(nowMs + retentionDays * 86_400_000).toISOString();

  const log: ClipAccessLogRecord = {
    id: `clip_${crypto.randomUUID().slice(0, 8)}`,
    tenantId,
    branchId: params.branchId,
    cameraId: params.cameraId,
    lawfulPurpose: params.lawfulPurpose.trim(),
    privacyNoticeVerified: true,
    biometricDisabled: true,
    retentionExpiresAt,
    providerName: state.videoProvider.providerName,
    actorId: params.actorId,
    status: 'GRANTED',
    createdAt: new Date(nowMs).toISOString(),
  };
  state.clipLogs.push(log);
  saveState(tenantId, state);

  void persistClipAccessLogSql({
    tenantId,
    id: log.id,
    branchId: log.branchId,
    cameraId: log.cameraId,
    lawfulPurpose: log.lawfulPurpose,
    retentionExpiresAt: log.retentionExpiresAt,
    providerName: log.providerName,
    actorId: log.actorId,
    status: log.status,
  }).catch(() => undefined);

  return log;
}

export function accessCctvClip(
  tenantId: string,
  params: { clipId: string; nowIso?: string }
): ClipAccessLogRecord {
  assertFeatureEnabled(tenantId, 'CCTV_CLIPPER');
  const state = getState(tenantId);
  const clip = state.clipLogs.find((c) => c.id === params.clipId);
  if (!clip) throw makeTypedError('CLIP_NOT_FOUND', `Clip ${params.clipId} not found.`, 404);
  const nowMs = Date.parse(params.nowIso || new Date().toISOString());
  if (nowMs > Date.parse(clip.retentionExpiresAt)) {
    throw makeTypedError('CLIP_EXPIRED', `Clip ${clip.id} has passed its retention expiry window.`, 410);
  }
  return clip;
}

// ============================================================================
// 5. Shariah Supplier BNPL (Licensed Partner Only — No Lending / Fake Approval)
// ============================================================================
export function configureBnplPartner(
  tenantId: string,
  params: {
    configured: boolean;
    partnerName: string | null;
    partnerLicensed: boolean;
    partnerLicenseNo: string | null;
    shariahCertificateRef: string | null;
  }
): void {
  const state = getState(tenantId);
  state.bnplPartner = { ...params };
  saveState(tenantId, state);
}

export function createBnplPartnerReferral(
  tenantId: string,
  params: {
    requestedAmountMinor: number;
    currency: SupportedCurrency;
    actorId: string;
    simulatePartnerRejection?: boolean;
  }
): FinancingReferralRecord {
  assertFeatureEnabled(tenantId, 'SHARIAH_BNPL');
  assertPositiveInt(params.requestedAmountMinor, 'requestedAmountMinor');

  const state = getState(tenantId);
  const partner = state.bnplPartner;
  if (!partner.configured || !partner.partnerName) {
    throw makeTypedError(
      'BNPL_PARTNER_UNCONFIGURED',
      'No licensed Shariah BNPL partner is configured; platform does not originate loans directly.',
      503
    );
  }
  if (!partner.partnerLicensed || !partner.partnerLicenseNo || !partner.shariahCertificateRef) {
    throw makeTypedError(
      'UNLICENSED_BNPL_PROHIBITED',
      'Supplier BNPL requires a verified financial license and Shariah board certificate.',
      403
    );
  }

  const record: FinancingReferralRecord = {
    id: `bnpl_${crypto.randomUUID().slice(0, 8)}`,
    tenantId,
    partnerName: partner.partnerName,
    partnerLicenseNo: partner.partnerLicenseNo,
    shariahCertificateRef: partner.shariahCertificateRef,
    partnerLicensed: true,
    requestedAmountMinor: params.requestedAmountMinor,
    currency: params.currency,
    status: params.simulatePartnerRejection ? 'PARTNER_REJECTED' : 'REFERRED',
    actorId: params.actorId,
    createdAt: new Date().toISOString(),
  };
  state.financingReferrals.push(record);
  saveState(tenantId, state);
  return record;
}

// ============================================================================
// 6. Multi-Party Split Settlement (Licensed Partner, Zero-Sum Conservation)
// ============================================================================
export function configureSplitSettlementPartner(
  tenantId: string,
  params: { configured: boolean; partnerName: string | null; partnerLicensed: boolean }
): void {
  const state = getState(tenantId);
  state.settlementPartner = { ...params };
  saveState(tenantId, state);
}

export function createSplitSettlementInstruction(
  tenantId: string,
  params: {
    orderId: string;
    currency: SupportedCurrency;
    totalMinor: number;
    legs: SettlementLeg[];
  }
): SettlementInstructionRecord {
  assertFeatureEnabled(tenantId, 'SPLIT_SETTLEMENT');
  assertPositiveInt(params.totalMinor, 'totalMinor');
  if (params.legs.length < 2) {
    throw makeTypedError('INVALID_SPLIT_LEGS', 'Split settlement requires at least 2 legs.', 400);
  }
  const state = getState(tenantId);
  if (!state.settlementPartner.configured || !state.settlementPartner.partnerName || !state.settlementPartner.partnerLicensed) {
    throw makeTypedError(
      'SETTLEMENT_PARTNER_UNCONFIGURED',
      'Licensed payment settlement partner is required; platform holds zero unlicensed custody.',
      503
    );
  }

  let legsSumMinor = 0;
  for (const leg of params.legs) {
    legsSumMinor += assertPositiveInt(leg.amountMinor, `leg(${leg.partyId})`);
  }
  if (legsSumMinor !== params.totalMinor) {
    throw makeTypedError(
      'SETTLEMENT_CONSERVATION_ERROR',
      `Split legs sum (${legsSumMinor}) does not equal order total (${params.totalMinor}).`,
      400
    );
  }

  const record: SettlementInstructionRecord = {
    id: `stl_${crypto.randomUUID().slice(0, 8)}`,
    tenantId,
    orderId: params.orderId,
    partnerName: state.settlementPartner.partnerName,
    partnerLicensed: true,
    currency: params.currency,
    totalMinor: params.totalMinor,
    legs: params.legs,
    legsSumMinor,
    custodyHeld: false,
    status: 'PREVIEW',
    createdAt: new Date().toISOString(),
  };
  state.settlementInstructions.push(record);
  saveState(tenantId, state);
  return record;
}

// ============================================================================
// 7. KDS Load-Aware Dynamic Menu Suggestions (Never Reprices Accepted Orders)
// ============================================================================
export function generateKdsDynamicMenuSuggestion(
  tenantId: string,
  params: {
    branchId: string;
    branchName: string;
    channel: PricingChannel;
    item: MenuItem;
    kitchenLoadPct: number;
    targetOrderStatus?: 'DRAFT' | 'ACCEPTED' | 'PREPARING';
  }
): KdsMenuSuggestion {
  assertFeatureEnabled(tenantId, 'KDS_DYNAMIC_MENU');
  if (params.targetOrderStatus === 'ACCEPTED' || params.targetOrderStatus === 'PREPARING') {
    throw makeTypedError(
      'ACCEPTED_ORDER_IMMUTABLE',
      'KDS dynamic menu policies can never reprice or alter already-accepted orders.',
      409
    );
  }

  const resolved = resolveUnifiedItemPrice(tenantId, {
    item: params.item,
    branchName: params.branchName,
    branchId: params.branchId,
    channel: params.channel,
  });

  const suggestedAction: KdsMenuSuggestion['suggestedAction'] =
    params.kitchenLoadPct >= 95
      ? 'PAUSE_ITEM'
      : params.kitchenLoadPct >= 80
        ? 'EXTEND_PREP_ETA'
        : 'SUGGEST_PRICE_REVIEW';

  const suggestion: KdsMenuSuggestion = {
    id: `kds_${crypto.randomUUID().slice(0, 8)}`,
    branchId: params.branchId,
    itemId: params.item.id,
    itemName: params.item.name,
    kitchenLoadPct: params.kitchenLoadPct,
    currentPriceMinor: resolved.unitPricePaisa,
    suggestedAction,
    suggestedPriceMinor: null, // suggestions never silently alter live price without manager approval
    requiresManagerApproval: true,
    neverRepricesAcceptedOrders: true,
    status: 'SUGGESTED',
    createdAt: new Date().toISOString(),
  };

  const state = getState(tenantId);
  state.kdsSuggestions.push(suggestion);
  saveState(tenantId, state);
  return suggestion;
}

// ============================================================================
// 8. Surplus Bags (Food Safety + Allergens + Stock Race & Expiry Guards)
// ============================================================================
export function createSurplusOffer(
  tenantId: string,
  params: {
    branchId: string;
    title: string;
    allergens: string[];
    foodSafetyChecked: boolean;
    currency: SupportedCurrency;
    originalPriceMinor: number;
    surplusPriceMinor: number;
    quantityTotal: number;
    expiresAt: string;
  }
): SurplusOfferRecord {
  assertFeatureEnabled(tenantId, 'SURPLUS_BAGS');
  if (!params.foodSafetyChecked) {
    throw makeTypedError('FOOD_SAFETY_CHECK_REQUIRED', 'Food safety checklist verification is mandatory for surplus bags.', 400);
  }
  if (!Array.isArray(params.allergens) || params.allergens.length === 0) {
    throw makeTypedError('ALLERGEN_DISCLOSURE_REQUIRED', 'Explicit allergen disclosure (or ["NONE_DECLARED"]) is required.', 400);
  }
  assertPositiveInt(params.originalPriceMinor, 'originalPriceMinor');
  assertPositiveInt(params.surplusPriceMinor, 'surplusPriceMinor');
  if (params.surplusPriceMinor > params.originalPriceMinor) {
    throw makeTypedError('INVALID_SURPLUS_PRICE', 'Surplus price cannot exceed original price.', 400);
  }
  assertPositiveInt(params.quantityTotal, 'quantityTotal');

  const state = getState(tenantId);
  const offer: SurplusOfferRecord = {
    id: `surp_${crypto.randomUUID().slice(0, 8)}`,
    tenantId,
    branchId: params.branchId,
    title: params.title.trim(),
    allergens: params.allergens,
    foodSafetyChecked: true,
    currency: params.currency,
    originalPriceMinor: params.originalPriceMinor,
    surplusPriceMinor: params.surplusPriceMinor,
    quantityTotal: params.quantityTotal,
    quantityReserved: 0,
    expiresAt: params.expiresAt,
    version: 1,
    status: 'ACTIVE',
    createdAt: new Date().toISOString(),
  };
  state.surplusOffers.push(offer);
  saveState(tenantId, state);
  return offer;
}

export function reserveSurplusOffer(
  tenantId: string,
  params: {
    offerId: string;
    quantity: number;
    expectedVersion?: number;
    nowIso?: string;
  }
): SurplusOfferRecord {
  assertFeatureEnabled(tenantId, 'SURPLUS_BAGS');
  const qty = assertPositiveInt(params.quantity, 'quantity');
  const state = getState(tenantId);
  const offer = state.surplusOffers.find((o) => o.id === params.offerId);
  if (!offer) throw makeTypedError('SURPLUS_OFFER_NOT_FOUND', `Surplus offer ${params.offerId} not found.`, 404);

  const nowMs = Date.parse(params.nowIso || new Date().toISOString());
  if (nowMs > Date.parse(offer.expiresAt)) {
    offer.status = 'EXPIRED';
    saveState(tenantId, state);
    throw makeTypedError('SURPLUS_OFFER_EXPIRED', 'This surplus bag offer has expired for food safety.', 410);
  }
  if (params.expectedVersion !== undefined && params.expectedVersion !== offer.version) {
    throw makeTypedError('VERSION_CONFLICT', 'Concurrent surplus bag reservation conflict; please refresh.', 409);
  }
  if (offer.quantityReserved + qty > offer.quantityTotal) {
    throw makeTypedError('SURPLUS_STOCK_EXHAUSTED', 'Requested quantity exceeds remaining surplus stock.', 409);
  }

  offer.quantityReserved += qty;
  offer.version += 1;
  if (offer.quantityReserved === offer.quantityTotal) {
    offer.status = 'SOLD_OUT';
  }
  saveState(tenantId, state);
  return offer;
}

// ============================================================================
// 9. Staff Micro-Bounties (Transparent Eligibility, Payroll/Legal Review, No Punitive Surveillance)
// ============================================================================
export function createBountyRule(
  tenantId: string,
  params: {
    title: string;
    eligibilityCriteria: string;
    rewardMinor: number;
    currency: SupportedCurrency;
    payrollLegalReviewed: boolean;
    actorId: string;
  }
): BountyRuleRecord {
  assertFeatureEnabled(tenantId, 'STAFF_BOUNTIES');
  assertPositiveInt(params.rewardMinor, 'rewardMinor');
  if (!params.payrollLegalReviewed) {
    throw makeTypedError(
      'PAYROLL_LEGAL_REVIEW_REQUIRED',
      'Staff bounty rules require payroll and labour-law review before activation.',
      403
    );
  }
  if (/\b(penalty|deduct|fine|surveillance|punish)\b/i.test(params.eligibilityCriteria)) {
    throw makeTypedError(
      'PUNITIVE_SURVEILLANCE_PROHIBITED',
      'Staff bounties must be positive and transparent; punitive or surveillance criteria are prohibited.',
      403
    );
  }

  const state = getState(tenantId);
  const rule: BountyRuleRecord = {
    id: `bnt_${crypto.randomUUID().slice(0, 8)}`,
    tenantId,
    title: params.title.trim(),
    eligibilityCriteria: params.eligibilityCriteria.trim(),
    rewardMinor: params.rewardMinor,
    currency: params.currency,
    payrollLegalReviewed: true,
    noPunitiveSurveillance: true,
    active: true,
    createdBy: params.actorId,
    createdAt: new Date().toISOString(),
  };
  state.bountyRules.push(rule);
  saveState(tenantId, state);
  return rule;
}

export function awardStaffBounty(
  tenantId: string,
  params: {
    ruleId: string;
    staffId: string;
    managerApproved: boolean;
    approverId: string;
    notes: string;
  }
): BountyAwardRecord {
  assertFeatureEnabled(tenantId, 'STAFF_BOUNTIES');
  const state = getState(tenantId);
  const rule = state.bountyRules.find((r) => r.id === params.ruleId && r.active);
  if (!rule) throw makeTypedError('BOUNTY_RULE_NOT_FOUND', `Active bounty rule ${params.ruleId} not found.`, 404);

  const award: BountyAwardRecord = {
    id: `awd_${crypto.randomUUID().slice(0, 8)}`,
    tenantId,
    ruleId: rule.id,
    staffId: params.staffId,
    rewardMinor: rule.rewardMinor,
    currency: rule.currency,
    status: params.managerApproved ? 'APPROVED' : 'PENDING_APPROVAL',
    approvedBy: params.managerApproved ? params.approverId : null,
    notes: params.notes.trim(),
    createdAt: new Date().toISOString(),
  };
  state.bountyAwards.push(award);
  saveState(tenantId, state);
  return award;
}

export function getGatedDifferentiatorsOverview(tenantId: string) {
  const state = getState(tenantId);
  return {
    approvals: listFeatureApprovals(tenantId),
    activeConsents: state.consents.filter((c) => c.status === 'OPTED_IN'),
    buyingCampaigns: state.buyingCampaigns,
    voiceJobs: state.voiceJobs,
    clipLogs: state.clipLogs,
    financingReferrals: state.financingReferrals,
    settlementInstructions: state.settlementInstructions,
    kdsSuggestions: state.kdsSuggestions,
    surplusOffers: state.surplusOffers,
    bountyRules: state.bountyRules,
    bountyAwards: state.bountyAwards,
  };
}
