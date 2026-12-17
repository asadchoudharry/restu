import crypto from 'node:crypto';
import { DurableTenantStore } from './durable-module-store.ts';
import {
  getTenantFeatureModulesState,
  getFeatureModuleCatalog,
  type FeatureModuleCode,
  type PricingPlanTier,
} from './feature-modules-engine.ts';
import type { PlanId, SubscriptionStatus } from '../types/zillbill.ts';
import { isStrictProductionMode } from './runtime-mode.ts';

// ============================================================================
// Canonical Types & Owner Rates (All Money in Integer Paisa — NEVER Floats)
// ============================================================================

export type CanonicalPlanId = 'starter' | 'growth' | 'pro';
export type CanonicalSubscriptionStatus =
  | 'TRIAL'
  | 'ACTIVE'
  | 'PAST_DUE'
  | 'EXPIRED'
  | 'SUSPENDED'
  | 'CANCELLED';
export type PlanVersionStatus = 'DRAFT' | 'ACTIVE' | 'SUPERSEDED' | 'ARCHIVED';
export type AddonType = 'MODULE' | 'EXTRA_BRANCH' | 'FRANCHISE_OUTLET' | 'FRANCHISE_HQ' | 'CUSTOM';
export type SubscriptionItemType = 'ADDON_MODULE' | 'EXTRA_BRANCH' | 'FRANCHISE_OUTLET' | 'FRANCHISE_HQ';
export type OverrideEffect = 'ALLOW' | 'DENY' | 'MANDATORY_FRANCHISE';
export type OverrideScopeType = 'TENANT' | 'BRANCH' | 'FRANCHISE';
export type TrialGrantType = 'PLAN_TRIAL' | 'MODULE_TRIAL' | 'ADDON_TRIAL';
export type TrialGrantStatus = 'ACTIVE' | 'CONVERTED' | 'EXPIRED' | 'CANCELLED';

export const CANONICAL_OWNER_RATES_PAISA = Object.freeze({
  starter: 600_000,           // Rs 6,000 / month
  growth: 1_200_000,          // Rs 12,000 / month
  pro: 2_400_000,             // Rs 24,000 / month
  trialDays: 3,               // Existing 3-day free trial unchanged
  extraBranch: 1_000_000,     // Rs 10,000 / month
  franchiseOutlet: 1_000_000, // Rs 10,000 / month
  franchiseHq: 1_500_000,     // Rs 15,000 / month
});

export const CANONICAL_PLAN_RANK: Record<CanonicalPlanId, number> = {
  starter: 1,
  growth: 2,
  pro: 3,
};

export interface BillingPlanVersion {
  id: string;
  planId: CanonicalPlanId;
  versionNumber: number;
  name: string;
  tagline: string;
  monthlyPaisa: number;
  currency: 'PKR';
  includedBranches: number;
  extraBranchPaisa: number;
  franchiseOutletPaisa: number;
  franchiseHqAddonPaisa: number;
  trialDays: number;
  includedModuleCodes: FeatureModuleCode[];
  status: PlanVersionStatus;
  effectiveFrom: string;
  effectiveTo: string | null;
  publishedBy: string;
  notes?: string;
  createdAt: string;
}

export interface BillingAddonVersion {
  id: string;
  addonCode: string;
  versionNumber: number;
  name: string;
  addonType: AddonType;
  moduleCode?: FeatureModuleCode;
  monthlyPaisa: number;
  currency: 'PKR';
  status: PlanVersionStatus;
  effectiveFrom: string;
  effectiveTo: string | null;
  createdBy: string;
  createdAt: string;
}

export interface CanonicalSubscriptionItem {
  id: string;
  subscriptionId: string;
  itemType: SubscriptionItemType;
  moduleCode?: FeatureModuleCode;
  addonVersionId?: string;
  quantity: number;
  unitPaisaSnapshot: number;
  status: 'ACTIVE' | 'PENDING_REMOVAL' | 'REMOVED';
  consentActorId: string;
  consentRecordedAt: string;
  idempotencyKey?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CanonicalSubscription {
  id: string;
  tenantId: string;
  planId: CanonicalPlanId;
  planVersionId: string;
  planVersionNumber: number;
  status: CanonicalSubscriptionStatus;
  currency: 'PKR';
  monthlySnapshotPaisa: number;
  includedBranchesSnapshot: number;
  extraBranchPaisaSnapshot: number;
  franchiseOutletPaisaSnapshot: number;
  franchiseHqPaisaSnapshot: number;
  includedModuleCodesSnapshot: FeatureModuleCode[];
  grandfathered: boolean;
  grandfatherReason?: string;
  grandfatheredModuleCodes: FeatureModuleCode[];
  grandfatheredFeatureIds: string[];
  trialStartsAt: string | null;
  trialEndsAt: string | null;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  revision: number;
  idempotencyKey?: string;
  createdAt: string;
  updatedAt: string;
}

export interface EntitlementOverride {
  id: string;
  scopeType: OverrideScopeType;
  scopeId: string;
  moduleCode: FeatureModuleCode;
  featureId?: string;
  effect: OverrideEffect;
  reason: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  createdBy: string;
  createdAt: string;
}

export interface TrialGrant {
  id: string;
  grantType: TrialGrantType;
  targetCode: string; // planId or FeatureModuleCode or addonCode
  status: TrialGrantStatus;
  startsAt: string;
  endsAt: string;
  autoConvert: false; // Explicit consent always required — no silent billing
  consentActorId?: string;
  consentRecordedAt?: string;
  convertedSubscriptionItemId?: string;
  idempotencyKey?: string;
  createdAt: string;
  updatedAt: string;
}

export interface EntitlementRevisionRecord {
  revisionNumber: number;
  subscriptionId: string;
  checksumSha256: string;
  reason: string;
  actorId: string;
  actorRole: string;
  enabledModuleCodes: FeatureModuleCode[];
  enabledFeatureIds: string[];
  totalMonthlyPaisa: number;
  createdAt: string;
}

export interface TenantBillingEntitlementState {
  subscription: CanonicalSubscription;
  items: CanonicalSubscriptionItem[];
  overrides: EntitlementOverride[];
  trials: TrialGrant[];
  revisions: EntitlementRevisionRecord[];
  processedIdempotencyKeys: Record<string, { action: string; resourceId: string; recordedAt: string }>;
  legacyReconciledAt?: string;
  legacySourceSummary?: string;
}

export interface PlatformBillingCatalogState {
  planVersions: BillingPlanVersion[];
  addonVersions: BillingAddonVersion[];
}

export interface ResolvedModuleEntitlement {
  moduleCode: FeatureModuleCode;
  name: string;
  enabled: boolean;
  source:
    | 'CORE_PROTECTED'
    | 'PLATFORM_SUSPENDED'
    | 'MANDATORY_FRANCHISE'
    | 'SCOPED_DENY'
    | 'PLAN_INCLUDED'
    | 'PAID_ADDON'
    | 'ACTIVE_TRIAL'
    | 'EXPLICIT_ALLOW'
    | 'GRANDFATHERED_LEGACY'
    | 'NOT_ENTITLED'
    | 'UNRESOLVED_CONFLICT_FAIL_CLOSED';
  trialEndsAt?: string | null;
  monthlyAddonPaisa: number;
  coreProtected: boolean;
  featureIds: string[];
}

export interface ResolvedTenantEntitlements {
  tenantId: string;
  resolvedAt: string;
  mode: 'shadow' | 'canonical';
  planId: CanonicalPlanId;
  planVersionId: string;
  planVersionNumber: number;
  subscriptionStatus: CanonicalSubscriptionStatus;
  revision: number;
  grandfathered: boolean;
  trialActive: boolean;
  trialEndsAt: string | null;
  modules: ResolvedModuleEntitlement[];
  enabledModuleCodes: FeatureModuleCode[];
  enabledFeatureIds: string[];
  billingSummary: {
    currency: 'PKR';
    planMonthlyPaisa: number;
    addonsMonthlyPaisa: number;
    extraBranchesCount: number;
    extraBranchesMonthlyPaisa: number;
    franchiseOutletsCount: number;
    franchiseOutletsMonthlyPaisa: number;
    franchiseHqMonthlyPaisa: number;
    totalMonthlyPaisa: number;
    includedBranches: number;
  };
  activeTrials: TrialGrant[];
  dataRetentionGuarantee: string;
}

// ============================================================================
// Storage & Feature Flag
// ============================================================================

const PLATFORM_CATALOG_TENANT_KEY = '__platform_billing_catalog__';
const catalogStore = new DurableTenantStore<PlatformBillingCatalogState>('billing_platform_catalog');
const tenantBillingStore = new DurableTenantStore<TenantBillingEntitlementState>('billing_entitlements');

export function getCanonicalEntitlementsMode(): 'shadow' | 'canonical' {
  return process.env.RESTU_CANONICAL_ENTITLEMENTS_MODE === 'canonical' ? 'canonical' : 'shadow';
}

// ============================================================================
// Integer Money Helpers (Strict Safe Integer Validation)
// ============================================================================

export function assertNonNegativePaisa(value: unknown, fieldName: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`INVALID_PAISA_AMOUNT: ${fieldName} must be a non-negative integer in paisa`);
  }
  return value;
}

export function pkrToPaisaStrict(pkr: number, fieldName: string): number {
  if (typeof pkr !== 'number' || !Number.isFinite(pkr) || pkr < 0) {
    throw new Error(`INVALID_PKR_AMOUNT: ${fieldName} must be a non-negative finite number`);
  }
  const paisa = Math.round(pkr * 100);
  if (!Number.isSafeInteger(paisa)) {
    throw new Error(`INVALID_PAISA_AMOUNT: ${fieldName} exceeds safe integer bounds`);
  }
  return paisa;
}

// ============================================================================
// Legacy Plan & Module Mapping (Zero Sudden Revocation)
// ============================================================================

export const LEGACY_CONTROL_PLANE_MODULE_MAP: Record<string, FeatureModuleCode> = {
  'P-01': 'CORE_BRAND_OPS',
  'P-04': 'CORE_BRAND_OPS',
  'P-05': 'CORE_BRAND_OPS',
  'P-06': 'CORE_BRAND_OPS',
  'P-07': 'CORE_BRAND_OPS',
  'P-08': 'CORE_BRAND_OPS',
  'M-01': 'KITCHEN_GUEST_FLOW',
  'M-02': 'KITCHEN_GUEST_FLOW',
  'M-03': 'KITCHEN_GUEST_FLOW',
  'M-04': 'KITCHEN_GUEST_FLOW',
  'M-05': 'INVENTORY_SUPPLY_ERP',
  'M-06': 'INVENTORY_SUPPLY_ERP',
  'M-07': 'INVENTORY_SUPPLY_ERP',
  'M-08': 'INVENTORY_SUPPLY_ERP',
  'M-09': 'CRM_LOYALTY_GROWTH',
  'M-10': 'CRM_LOYALTY_GROWTH',
  'M-11': 'HR_SHIFT_LOSS_PREV',
  'M-12': 'TREASURY_FINANCE_PRO',
  'M-13': 'COMPLIANCE_AI_COPILOT',
  'M-14': 'CORE_BRAND_OPS',
  'E-01': 'MULTI_BRANCH',
  'E-02': 'MULTI_BRANCH',
  'E-03': 'CRM_LOYALTY_GROWTH',
  'E-04': 'CRM_LOYALTY_GROWTH',
  'E-05': 'HR_SHIFT_LOSS_PREV',
  'E-06': 'CRM_LOYALTY_GROWTH',
  'E-07': 'CRM_LOYALTY_GROWTH',
  'E-08': 'TREASURY_FINANCE_PRO',
};

export function normalizeLegacyPlanToCanonical(
  plan: string | undefined | null
): { planId: CanonicalPlanId; wasLegacyEnterprise: boolean } {
  const raw = String(plan || '').trim().toLowerCase();
  if (raw === 'enterprise' || raw === 'scale' || raw.includes('enterprise')) {
    return { planId: 'pro', wasLegacyEnterprise: true };
  }
  if (raw === 'pro' || raw.includes('pro')) {
    return { planId: 'pro', wasLegacyEnterprise: false };
  }
  if (raw === 'growth' || raw.includes('growth')) {
    return { planId: 'growth', wasLegacyEnterprise: false };
  }
  return { planId: 'starter', wasLegacyEnterprise: false };
}

export function normalizeLegacySubscriptionStatus(
  status: SubscriptionStatus | string | undefined | null
): CanonicalSubscriptionStatus {
  const raw = String(status || '').trim().toUpperCase();
  if (raw === 'TRIAL') return 'TRIAL';
  if (raw === 'ACTIVE') return 'ACTIVE';
  if (raw === 'PAST_DUE') return 'PAST_DUE';
  if (raw === 'EXPIRED') return 'EXPIRED';
  if (raw === 'SUSPENDED') return 'SUSPENDED';
  if (raw === 'CANCELLED' || raw === 'CANCELED') return 'CANCELLED';
  return 'ACTIVE';
}

// ============================================================================
// Platform Billing Catalog (Immutable Versioned Plans & Add-ons)
// ============================================================================

function buildDefaultPlatformCatalog(): PlatformBillingCatalogState {
  const seedTs = '2026-12-16T00:00:00.000Z';
  const planVersions: BillingPlanVersion[] = [
    {
      id: 'pv-starter-v1',
      planId: 'starter',
      versionNumber: 1,
      name: 'Starter',
      tagline: 'Single-branch POS till, receipts, shifts, and offline continuity',
      monthlyPaisa: CANONICAL_OWNER_RATES_PAISA.starter,
      currency: 'PKR',
      includedBranches: 1,
      extraBranchPaisa: CANONICAL_OWNER_RATES_PAISA.extraBranch,
      franchiseOutletPaisa: CANONICAL_OWNER_RATES_PAISA.franchiseOutlet,
      franchiseHqAddonPaisa: CANONICAL_OWNER_RATES_PAISA.franchiseHq,
      trialDays: CANONICAL_OWNER_RATES_PAISA.trialDays,
      includedModuleCodes: ['CORE_BRAND_OPS'],
      status: 'ACTIVE',
      effectiveFrom: seedTs,
      effectiveTo: null,
      publishedBy: 'system_seed',
      notes: 'Canonical owner rate: Rs 6,000/mo, 3-day free trial',
      createdAt: seedTs,
    },
    {
      id: 'pv-growth-v1',
      planId: 'growth',
      versionNumber: 1,
      name: 'Growth',
      tagline: 'Full restaurant operations: POS, KDS, floor, inventory, procurement, and accounting',
      monthlyPaisa: CANONICAL_OWNER_RATES_PAISA.growth,
      currency: 'PKR',
      includedBranches: 1,
      extraBranchPaisa: CANONICAL_OWNER_RATES_PAISA.extraBranch,
      franchiseOutletPaisa: CANONICAL_OWNER_RATES_PAISA.franchiseOutlet,
      franchiseHqAddonPaisa: CANONICAL_OWNER_RATES_PAISA.franchiseHq,
      trialDays: CANONICAL_OWNER_RATES_PAISA.trialDays,
      includedModuleCodes: ['CORE_BRAND_OPS', 'INVENTORY_SUPPLY_ERP', 'KITCHEN_GUEST_FLOW'],
      status: 'ACTIVE',
      effectiveFrom: seedTs,
      effectiveTo: null,
      publishedBy: 'system_seed',
      notes: 'Canonical owner rate: Rs 12,000/mo, 3-day free trial',
      createdAt: seedTs,
    },
    {
      id: 'pv-pro-v1',
      planId: 'pro',
      versionNumber: 1,
      name: 'Pro',
      tagline: 'Multi-branch operations, CRM loyalty, HR payroll, treasury, and unified pricing',
      monthlyPaisa: CANONICAL_OWNER_RATES_PAISA.pro,
      currency: 'PKR',
      includedBranches: 1,
      extraBranchPaisa: CANONICAL_OWNER_RATES_PAISA.extraBranch,
      franchiseOutletPaisa: CANONICAL_OWNER_RATES_PAISA.franchiseOutlet,
      franchiseHqAddonPaisa: CANONICAL_OWNER_RATES_PAISA.franchiseHq,
      trialDays: CANONICAL_OWNER_RATES_PAISA.trialDays,
      includedModuleCodes: [
        'CORE_BRAND_OPS',
        'INVENTORY_SUPPLY_ERP',
        'KITCHEN_GUEST_FLOW',
        'CRM_LOYALTY_GROWTH',
        'HR_SHIFT_LOSS_PREV',
        'MULTI_BRANCH',
        'TREASURY_FINANCE_PRO',
      ],
      status: 'ACTIVE',
      effectiveFrom: seedTs,
      effectiveTo: null,
      publishedBy: 'system_seed',
      notes: 'Canonical owner rate: Rs 24,000/mo, 3-day free trial',
      createdAt: seedTs,
    },
  ];

  const addonVersions: BillingAddonVersion[] = [
    {
      id: 'av-extra-branch-v1',
      addonCode: 'EXTRA_BRANCH',
      versionNumber: 1,
      name: 'Extra Branch',
      addonType: 'EXTRA_BRANCH',
      monthlyPaisa: CANONICAL_OWNER_RATES_PAISA.extraBranch,
      currency: 'PKR',
      status: 'ACTIVE',
      effectiveFrom: seedTs,
      effectiveTo: null,
      createdBy: 'system_seed',
      createdAt: seedTs,
    },
    {
      id: 'av-franchise-outlet-v1',
      addonCode: 'FRANCHISE_OUTLET',
      versionNumber: 1,
      name: 'Franchise Outlet',
      addonType: 'FRANCHISE_OUTLET',
      monthlyPaisa: CANONICAL_OWNER_RATES_PAISA.franchiseOutlet,
      currency: 'PKR',
      status: 'ACTIVE',
      effectiveFrom: seedTs,
      effectiveTo: null,
      createdBy: 'system_seed',
      createdAt: seedTs,
    },
    {
      id: 'av-franchise-hq-v1',
      addonCode: 'FRANCHISE_HQ',
      versionNumber: 1,
      name: 'Franchise HQ',
      addonType: 'FRANCHISE_HQ',
      moduleCode: 'FRANCHISE_HQ',
      monthlyPaisa: CANONICAL_OWNER_RATES_PAISA.franchiseHq,
      currency: 'PKR',
      status: 'ACTIVE',
      effectiveFrom: seedTs,
      effectiveTo: null,
      createdBy: 'system_seed',
      createdAt: seedTs,
    },
    {
      id: 'av-events-catering-v1',
      addonCode: 'EVENTS_CATERING_SUITE',
      versionNumber: 1,
      name: 'Events, Banquets & Central Commissary',
      addonType: 'MODULE',
      moduleCode: 'EVENTS_CATERING_SUITE',
      monthlyPaisa: 500_000,
      currency: 'PKR',
      status: 'ACTIVE',
      effectiveFrom: seedTs,
      effectiveTo: null,
      createdBy: 'system_seed',
      createdAt: seedTs,
    },
    {
      id: 'av-compliance-ai-v1',
      addonCode: 'COMPLIANCE_AI_COPILOT',
      versionNumber: 1,
      name: 'Food Safety, Maintenance & Business Copilot',
      addonType: 'MODULE',
      moduleCode: 'COMPLIANCE_AI_COPILOT',
      monthlyPaisa: 550_000,
      currency: 'PKR',
      status: 'ACTIVE',
      effectiveFrom: seedTs,
      effectiveTo: null,
      createdBy: 'system_seed',
      createdAt: seedTs,
    },
    {
      id: 'av-inventory-supply-v1',
      addonCode: 'INVENTORY_SUPPLY_ERP',
      versionNumber: 1,
      name: 'Inventory, Procurement & Margin ERP',
      addonType: 'MODULE',
      moduleCode: 'INVENTORY_SUPPLY_ERP',
      monthlyPaisa: 450_000,
      currency: 'PKR',
      status: 'ACTIVE',
      effectiveFrom: seedTs,
      effectiveTo: null,
      createdBy: 'system_seed',
      createdAt: seedTs,
    },
    {
      id: 'av-kitchen-guest-v1',
      addonCode: 'KITCHEN_GUEST_FLOW',
      versionNumber: 1,
      name: 'Table QR, Kitchen Display & Guest Flow',
      addonType: 'MODULE',
      moduleCode: 'KITCHEN_GUEST_FLOW',
      monthlyPaisa: 350_000,
      currency: 'PKR',
      status: 'ACTIVE',
      effectiveFrom: seedTs,
      effectiveTo: null,
      createdBy: 'system_seed',
      createdAt: seedTs,
    },
    {
      id: 'av-crm-loyalty-v1',
      addonCode: 'CRM_LOYALTY_GROWTH',
      versionNumber: 1,
      name: 'CRM, Promotions, Gift Cards & Loyalty',
      addonType: 'MODULE',
      moduleCode: 'CRM_LOYALTY_GROWTH',
      monthlyPaisa: 400_000,
      currency: 'PKR',
      status: 'ACTIVE',
      effectiveFrom: seedTs,
      effectiveTo: null,
      createdBy: 'system_seed',
      createdAt: seedTs,
    },
    {
      id: 'av-hr-shift-v1',
      addonCode: 'HR_SHIFT_LOSS_PREV',
      versionNumber: 1,
      name: 'HR Payroll, Shift Audit & Staff KPIs',
      addonType: 'MODULE',
      moduleCode: 'HR_SHIFT_LOSS_PREV',
      monthlyPaisa: 450_000,
      currency: 'PKR',
      status: 'ACTIVE',
      effectiveFrom: seedTs,
      effectiveTo: null,
      createdBy: 'system_seed',
      createdAt: seedTs,
    },
    {
      id: 'av-multi-branch-v1',
      addonCode: 'MULTI_BRANCH',
      versionNumber: 1,
      name: 'Multi-Branch Operations',
      addonType: 'MODULE',
      moduleCode: 'MULTI_BRANCH',
      monthlyPaisa: 400_000,
      currency: 'PKR',
      status: 'ACTIVE',
      effectiveFrom: seedTs,
      effectiveTo: null,
      createdBy: 'system_seed',
      createdAt: seedTs,
    },
    {
      id: 'av-treasury-v1',
      addonCode: 'TREASURY_FINANCE_PRO',
      versionNumber: 1,
      name: 'Treasury & Bank Reconciliation',
      addonType: 'MODULE',
      moduleCode: 'TREASURY_FINANCE_PRO',
      monthlyPaisa: 600_000,
      currency: 'PKR',
      status: 'ACTIVE',
      effectiveFrom: seedTs,
      effectiveTo: null,
      createdBy: 'system_seed',
      createdAt: seedTs,
    },
  ];

  return { planVersions, addonVersions };
}

export function getPlatformBillingCatalog(): PlatformBillingCatalogState {
  let catalog = catalogStore.get(PLATFORM_CATALOG_TENANT_KEY);
  if (!catalog) {
    catalog = buildDefaultPlatformCatalog();
    catalogStore.set(PLATFORM_CATALOG_TENANT_KEY, catalog);
    catalog = catalogStore.get(PLATFORM_CATALOG_TENANT_KEY)!;
  }
  return catalog;
}

export function getActivePlanVersion(planId: CanonicalPlanId, asOfIso?: string): BillingPlanVersion {
  const catalog = getPlatformBillingCatalog();
  const asOfMs = asOfIso ? Date.parse(asOfIso) : Date.now();
  const candidates = catalog.planVersions
    .filter((v) => v.planId === planId && v.status === 'ACTIVE')
    .filter((v) => Date.parse(v.effectiveFrom) <= asOfMs && (!v.effectiveTo || Date.parse(v.effectiveTo) > asOfMs))
    .sort((a, b) => b.versionNumber - a.versionNumber);
  if (candidates[0]) return candidates[0];
  const fallback = catalog.planVersions
    .filter((v) => v.planId === planId && v.status === 'ACTIVE')
    .sort((a, b) => b.versionNumber - a.versionNumber)[0];
  if (!fallback) {
    throw new Error(`PLAN_VERSION_NOT_FOUND: No active version for plan ${planId}`);
  }
  return fallback;
}

export function getActiveAddonVersion(addonCode: string, asOfIso?: string): BillingAddonVersion | null {
  const catalog = getPlatformBillingCatalog();
  const asOfMs = asOfIso ? Date.parse(asOfIso) : Date.now();
  const active = catalog.addonVersions
    .filter((v) => v.addonCode === addonCode && v.status === 'ACTIVE')
    .filter((v) => Date.parse(v.effectiveFrom) <= asOfMs && (!v.effectiveTo || Date.parse(v.effectiveTo) > asOfMs))
    .sort((a, b) => b.versionNumber - a.versionNumber);
  if (active[0]) return active[0];
  return (
    catalog.addonVersions
      .filter((v) => v.addonCode === addonCode && v.status === 'ACTIVE')
      .sort((a, b) => b.versionNumber - a.versionNumber)[0] ?? null
  );
}

/**
 * Super Admin publishes a brand-new immutable plan version.
 * Existing versions are NEVER mutated in place — prior active version is marked SUPERSEDED,
 * and existing tenant subscriptions retain their locked monthlySnapshotPaisa & rate snapshots.
 */
export function publishPlanVersion(input: {
  planId: CanonicalPlanId;
  monthlyPaisa: number;
  includedBranches?: number;
  extraBranchPaisa?: number;
  franchiseOutletPaisa?: number;
  franchiseHqAddonPaisa?: number;
  trialDays?: number;
  includedModuleCodes?: FeatureModuleCode[];
  effectiveFrom?: string;
  notes?: string;
  publishedBy: string;
}): BillingPlanVersion {
  if (!CANONICAL_PLAN_RANK[input.planId]) {
    throw new Error(`INVALID_PLAN_ID: ${String(input.planId)}`);
  }
  const monthlyPaisa = assertNonNegativePaisa(input.monthlyPaisa, 'monthlyPaisa');
  const catalog = getPlatformBillingCatalog();
  const existing = catalog.planVersions
    .filter((v) => v.planId === input.planId)
    .sort((a, b) => b.versionNumber - a.versionNumber);
  const latest = existing[0];
  const nextVersionNumber = (latest?.versionNumber ?? 0) + 1;
  const nowIso = new Date().toISOString();
  const effectiveFrom = input.effectiveFrom && Number.isFinite(Date.parse(input.effectiveFrom))
    ? new Date(input.effectiveFrom).toISOString()
    : nowIso;

  const extraBranchPaisa =
    input.extraBranchPaisa !== undefined
      ? assertNonNegativePaisa(input.extraBranchPaisa, 'extraBranchPaisa')
      : latest?.extraBranchPaisa ?? CANONICAL_OWNER_RATES_PAISA.extraBranch;
  const franchiseOutletPaisa =
    input.franchiseOutletPaisa !== undefined
      ? assertNonNegativePaisa(input.franchiseOutletPaisa, 'franchiseOutletPaisa')
      : latest?.franchiseOutletPaisa ?? CANONICAL_OWNER_RATES_PAISA.franchiseOutlet;
  const franchiseHqAddonPaisa =
    input.franchiseHqAddonPaisa !== undefined
      ? assertNonNegativePaisa(input.franchiseHqAddonPaisa, 'franchiseHqAddonPaisa')
      : latest?.franchiseHqAddonPaisa ?? CANONICAL_OWNER_RATES_PAISA.franchiseHq;
  const includedBranches =
    input.includedBranches !== undefined
      ? Math.max(1, Math.round(Number(input.includedBranches)))
      : latest?.includedBranches ?? 1;
  const trialDays =
    input.trialDays !== undefined
      ? Math.max(0, Math.round(Number(input.trialDays)))
      : latest?.trialDays ?? CANONICAL_OWNER_RATES_PAISA.trialDays;

  const validModules = new Set(getFeatureModuleCatalog().map((m) => m.moduleCode));
  const includedModuleCodes: FeatureModuleCode[] = input.includedModuleCodes
    ? [...new Set<FeatureModuleCode>(['CORE_BRAND_OPS', ...input.includedModuleCodes.filter((m) => validModules.has(m))])]
    : latest?.includedModuleCodes ?? ['CORE_BRAND_OPS'];

  for (const prev of existing) {
    if (prev.status === 'ACTIVE') {
      prev.status = 'SUPERSEDED';
      prev.effectiveTo = effectiveFrom;
    }
  }

  const nextVersion: BillingPlanVersion = {
    id: `pv-${input.planId}-v${nextVersionNumber}`,
    planId: input.planId,
    versionNumber: nextVersionNumber,
    name: latest?.name ?? input.planId.toUpperCase(),
    tagline: latest?.tagline ?? '',
    monthlyPaisa,
    currency: 'PKR',
    includedBranches,
    extraBranchPaisa,
    franchiseOutletPaisa,
    franchiseHqAddonPaisa,
    trialDays,
    includedModuleCodes,
    status: 'ACTIVE',
    effectiveFrom,
    effectiveTo: null,
    publishedBy: input.publishedBy,
    notes: input.notes,
    createdAt: nowIso,
  };

  catalog.planVersions.push(nextVersion);
  catalogStore.set(PLATFORM_CATALOG_TENANT_KEY, catalog);
  return nextVersion;
}

/**
 * Super Admin publishes a new immutable add-on version (Extra Branch, Franchise Outlet,
 * Franchise HQ, or any composable module add-on). Existing subscriptions keep snapshots.
 */
export function publishAddonVersion(input: {
  addonCode: string;
  name?: string;
  addonType?: AddonType;
  moduleCode?: FeatureModuleCode;
  monthlyPaisa: number;
  effectiveFrom?: string;
  createdBy: string;
}): BillingAddonVersion {
  const addonCode = String(input.addonCode || '').trim().toUpperCase();
  if (!addonCode) throw new Error('INVALID_ADDON_CODE: addonCode is required');
  const monthlyPaisa = assertNonNegativePaisa(input.monthlyPaisa, 'monthlyPaisa');
  const catalog = getPlatformBillingCatalog();
  const existing = catalog.addonVersions
    .filter((v) => v.addonCode === addonCode)
    .sort((a, b) => b.versionNumber - a.versionNumber);
  const latest = existing[0];
  const nextVersionNumber = (latest?.versionNumber ?? 0) + 1;
  const nowIso = new Date().toISOString();
  const effectiveFrom = input.effectiveFrom && Number.isFinite(Date.parse(input.effectiveFrom))
    ? new Date(input.effectiveFrom).toISOString()
    : nowIso;

  for (const prev of existing) {
    if (prev.status === 'ACTIVE') {
      prev.status = 'SUPERSEDED';
      prev.effectiveTo = effectiveFrom;
    }
  }

  const nextVersion: BillingAddonVersion = {
    id: `av-${addonCode.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-v${nextVersionNumber}`,
    addonCode,
    versionNumber: nextVersionNumber,
    name: input.name?.trim() || latest?.name || addonCode,
    addonType: input.addonType || latest?.addonType || 'MODULE',
    moduleCode: input.moduleCode ?? latest?.moduleCode,
    monthlyPaisa,
    currency: 'PKR',
    status: 'ACTIVE',
    effectiveFrom,
    effectiveTo: null,
    createdBy: input.createdBy,
    createdAt: nowIso,
  };

  catalog.addonVersions.push(nextVersion);
  catalogStore.set(PLATFORM_CATALOG_TENANT_KEY, catalog);
  return nextVersion;
}

// ============================================================================
// Tenant Billing State Initialization & Legacy Reconciliation (Safe Grandfathering)
// ============================================================================

export interface LegacyReconciliationInput {
  controlPlanePlanId?: PlanId | string | null;
  controlPlaneStatus?: SubscriptionStatus | string | null;
  controlPlaneMonthlyPaisa?: number | null;
  controlPlaneTrialEndsAt?: string | null;
  controlPlanePeriodEnd?: string | null;
  controlPlaneModuleIds?: string[] | null;
  enterpriseOverrides?: {
    custom_branches_limit?: number;
    custom_monthly_paisa?: number;
    module_overrides?: Record<string, boolean>;
  } | null;
  actorId?: string;
  actorRole?: string;
}

function buildRevisionRecord(
  tenantId: string,
  state: TenantBillingEntitlementState,
  reason: string,
  actorId: string,
  actorRole: string
): EntitlementRevisionRecord {
  const resolved = resolveTenantEntitlementsFromState(tenantId, state);
  const revisionNumber = (state.revisions[0]?.revisionNumber ?? 0) + 1;
  const payload = JSON.stringify({
    planId: resolved.planId,
    planVersionId: resolved.planVersionId,
    subscriptionStatus: resolved.subscriptionStatus,
    enabledModuleCodes: resolved.enabledModuleCodes,
    enabledFeatureIds: resolved.enabledFeatureIds,
    totalMonthlyPaisa: resolved.billingSummary.totalMonthlyPaisa,
  });
  const checksumSha256 = crypto.createHash('sha256').update(payload).digest('hex');
  const rec: EntitlementRevisionRecord = {
    revisionNumber,
    subscriptionId: state.subscription.id,
    checksumSha256,
    reason,
    actorId,
    actorRole,
    enabledModuleCodes: resolved.enabledModuleCodes,
    enabledFeatureIds: resolved.enabledFeatureIds,
    totalMonthlyPaisa: resolved.billingSummary.totalMonthlyPaisa,
    createdAt: new Date().toISOString(),
  };
  state.revisions.unshift(rec);
  if (state.revisions.length > 100) state.revisions.length = 100;
  return rec;
}

/**
 * Reconciles a tenant from BOTH legacy systems (`feature-modules-engine` + `zillbill-control-plane`)
 * into the canonical subscription model with strict grandfathering so NO tenant loses access suddenly.
 */
export function reconcileLegacyTenantEntitlements(
  tenantId: string,
  legacyInput?: LegacyReconciliationInput
): TenantBillingEntitlementState {
  const legacyFme = getTenantFeatureModulesState(tenantId);
  const fromControlPlane = legacyInput?.controlPlanePlanId
    ? normalizeLegacyPlanToCanonical(legacyInput.controlPlanePlanId)
    : null;
  const fromFme = normalizeLegacyPlanToCanonical(legacyFme.activePlan);

  // Choose higher plan rank if both systems exist and disagree, so reconciliation never silently downgrades
  const chosenPlanId: CanonicalPlanId =
    fromControlPlane && CANONICAL_PLAN_RANK[fromControlPlane.planId] >= CANONICAL_PLAN_RANK[fromFme.planId]
      ? fromControlPlane.planId
      : fromFme.planId;

  const activeVersion = getActivePlanVersion(chosenPlanId);
  const planIncludedSet = new Set<FeatureModuleCode>(activeVersion.includedModuleCodes);

  // Collect every module/feature currently enabled in legacy FME or legacy Control Plane
  const grandfatheredModules = new Set<FeatureModuleCode>();
  const grandfatheredFeatures = new Set<string>();

  for (const mod of legacyFme.modules) {
    if (mod.enabled && !planIncludedSet.has(mod.moduleCode)) {
      grandfatheredModules.add(mod.moduleCode);
    }
    for (const feat of mod.features) {
      if (mod.enabled && feat.enabled && !planIncludedSet.has(mod.moduleCode)) {
        grandfatheredFeatures.add(feat.featureId);
      }
    }
  }

  if (Array.isArray(legacyInput?.controlPlaneModuleIds)) {
    for (const legacyCode of legacyInput.controlPlaneModuleIds) {
      const mapped = LEGACY_CONTROL_PLANE_MODULE_MAP[legacyCode];
      if (mapped && !planIncludedSet.has(mapped)) {
        grandfatheredModules.add(mapped);
      }
    }
  }

  if (legacyInput?.enterpriseOverrides?.module_overrides) {
    for (const [k, enabled] of Object.entries(legacyInput.enterpriseOverrides.module_overrides)) {
      if (!enabled) continue;
      const mapped = LEGACY_CONTROL_PLANE_MODULE_MAP[k] || (k as FeatureModuleCode);
      const valid = getFeatureModuleCatalog().some((m) => m.moduleCode === mapped);
      if (valid && !planIncludedSet.has(mapped)) {
        grandfatheredModules.add(mapped);
      }
    }
  }

  // Preserve grandfathered includedBranches (e.g., existing Pro/Enterprise tenants with 3 included branches)
  const legacyIncludedBranches =
    legacyInput?.enterpriseOverrides?.custom_branches_limit ??
    legacyFme.branchPricing?.includedBranches ??
    activeVersion.includedBranches;
  const includedBranchesSnapshot = Math.max(activeVersion.includedBranches, legacyIncludedBranches);

  const legacyMonthlyPaisa =
    legacyInput?.enterpriseOverrides?.custom_monthly_paisa ??
    legacyInput?.controlPlaneMonthlyPaisa ??
    activeVersion.monthlyPaisa;

  const grandfathered =
    fromFme.wasLegacyEnterprise ||
    grandfatheredModules.size > 0 ||
    includedBranchesSnapshot > activeVersion.includedBranches ||
    legacyMonthlyPaisa !== activeVersion.monthlyPaisa;

  const nowIso = new Date().toISOString();
  const status = normalizeLegacySubscriptionStatus(legacyInput?.controlPlaneStatus ?? 'ACTIVE');
  const trialEndsAt =
    status === 'TRIAL'
      ? legacyInput?.controlPlaneTrialEndsAt ||
        new Date(Date.now() + activeVersion.trialDays * 86_400_000).toISOString()
      : legacyInput?.controlPlaneTrialEndsAt ?? null;
  const currentPeriodEnd =
    legacyInput?.controlPlanePeriodEnd ||
    new Date(Date.now() + 30 * 86_400_000).toISOString();

  const existing = tenantBillingStore.get(tenantId);
  const subId = existing?.subscription.id || `sub-${tenantId}-${crypto.randomUUID().slice(0, 8)}`;

  const subscription: CanonicalSubscription = {
    id: subId,
    tenantId,
    planId: chosenPlanId,
    planVersionId: activeVersion.id,
    planVersionNumber: activeVersion.versionNumber,
    status,
    currency: 'PKR',
    monthlySnapshotPaisa: Number.isSafeInteger(legacyMonthlyPaisa) && legacyMonthlyPaisa >= 0
      ? legacyMonthlyPaisa
      : activeVersion.monthlyPaisa,
    includedBranchesSnapshot,
    extraBranchPaisaSnapshot:
      legacyFme.branchPricing?.extraBranchPricePkr !== undefined
        ? pkrToPaisaStrict(legacyFme.branchPricing.extraBranchPricePkr, 'extraBranchPricePkr')
        : activeVersion.extraBranchPaisa,
    franchiseOutletPaisaSnapshot:
      legacyFme.branchPricing?.franchiseOutletPricePkr !== undefined
        ? pkrToPaisaStrict(legacyFme.branchPricing.franchiseOutletPricePkr, 'franchiseOutletPricePkr')
        : activeVersion.franchiseOutletPaisa,
    franchiseHqPaisaSnapshot: activeVersion.franchiseHqAddonPaisa,
    includedModuleCodesSnapshot: [...activeVersion.includedModuleCodes],
    grandfathered,
    grandfatherReason: grandfathered
      ? `Grandfathered on legacy reconciliation (FME=${legacyFme.activePlan}${legacyInput?.controlPlanePlanId ? `, CP=${legacyInput.controlPlanePlanId}` : ''})`
      : undefined,
    grandfatheredModuleCodes: [...grandfatheredModules],
    grandfatheredFeatureIds: [...grandfatheredFeatures],
    trialStartsAt: status === 'TRIAL' ? nowIso : null,
    trialEndsAt,
    currentPeriodStart: nowIso,
    currentPeriodEnd,
    revision: (existing?.subscription.revision ?? 0) + 1,
    createdAt: existing?.subscription.createdAt ?? nowIso,
    updatedAt: nowIso,
  };

  const state: TenantBillingEntitlementState = {
    subscription,
    items: existing?.items ?? [],
    overrides: existing?.overrides ?? [],
    trials: existing?.trials ?? [],
    revisions: existing?.revisions ?? [],
    processedIdempotencyKeys: existing?.processedIdempotencyKeys ?? {},
    legacyReconciledAt: nowIso,
    legacySourceSummary: `fme:${legacyFme.activePlan}${legacyInput?.controlPlanePlanId ? `|cp:${legacyInput.controlPlanePlanId}` : ''}`,
  };

  buildRevisionRecord(
    tenantId,
    state,
    'Legacy subscription & feature modules reconciled with grandfathering',
    legacyInput?.actorId || 'system_reconciler',
    legacyInput?.actorRole || 'SYSTEM'
  );

  tenantBillingStore.set(tenantId, state);
  return tenantBillingStore.get(tenantId)!;
}

export function getTenantBillingState(tenantId: string): TenantBillingEntitlementState {
  const existing = tenantBillingStore.get(tenantId);
  if (existing) return existing;
  return reconcileLegacyTenantEntitlements(tenantId);
}

// ============================================================================
// Single Authoritative Entitlement Resolver (Explicit Precedence Order)
// ============================================================================

function isIntervalActive(effectiveFrom: string, effectiveTo: string | null, nowMs: number): boolean {
  const fromMs = Date.parse(effectiveFrom);
  if (Number.isFinite(fromMs) && nowMs < fromMs) return false;
  if (effectiveTo) {
    const toMs = Date.parse(effectiveTo);
    if (Number.isFinite(toMs) && nowMs >= toMs) return false;
  }
  return true;
}

export function resolveTenantEntitlementsFromState(
  tenantId: string,
  state: TenantBillingEntitlementState,
  options?: {
    asOfIso?: string;
    branchId?: string | null;
    franchiseId?: string | null;
    activeBranchesCount?: number;
    franchiseOutletsCount?: number;
  }
): ResolvedTenantEntitlements {
  const nowMs = options?.asOfIso ? Date.parse(options.asOfIso) : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const sub = state.subscription;
  const catalogModules = getFeatureModuleCatalog();
  const platformCatalog = getPlatformBillingCatalog();

  // Evaluate trial expiry at exact boundary (nowMs >= trialEndsAt => EXPIRED)
  let effectiveSubStatus: CanonicalSubscriptionStatus = sub.status;
  if (effectiveSubStatus === 'TRIAL' && sub.trialEndsAt) {
    const trialEndMs = Date.parse(sub.trialEndsAt);
    if (Number.isFinite(trialEndMs) && nowMs >= trialEndMs) {
      effectiveSubStatus = 'EXPIRED';
    }
  }

  const platformBlocked =
    effectiveSubStatus === 'SUSPENDED' ||
    effectiveSubStatus === 'EXPIRED' ||
    effectiveSubStatus === 'CANCELLED';

  const planIncludedSet = new Set<FeatureModuleCode>(sub.includedModuleCodesSnapshot);
  const grandfatheredSet = new Set<FeatureModuleCode>(sub.grandfatheredModuleCodes || []);
  const activeAddonModuleSet = new Set<FeatureModuleCode>(
    state.items
      .filter((it) => it.status === 'ACTIVE' && it.moduleCode)
      .map((it) => it.moduleCode as FeatureModuleCode)
  );

  // Active in-plan/module trials (strict boundary: nowMs < endsAt)
  const activeTrials = state.trials.filter(
    (tr) => tr.status === 'ACTIVE' && nowMs >= Date.parse(tr.startsAt) && nowMs < Date.parse(tr.endsAt)
  );
  const activeTrialModuleMap = new Map<FeatureModuleCode, TrialGrant>();
  for (const tr of activeTrials) {
    if (tr.grantType === 'MODULE_TRIAL' || tr.grantType === 'ADDON_TRIAL') {
      activeTrialModuleMap.set(tr.targetCode as FeatureModuleCode, tr);
    }
  }

  // Active overrides matching tenant / franchise / branch scope
  const activeOverrides = state.overrides.filter((ov) => {
    if (!isIntervalActive(ov.effectiveFrom, ov.effectiveTo, nowMs)) return false;
    if (ov.scopeType === 'TENANT') return true;
    if (ov.scopeType === 'BRANCH' && options?.branchId && ov.scopeId === options.branchId) return true;
    if (ov.scopeType === 'FRANCHISE' && options?.franchiseId && ov.scopeId === options.franchiseId) return true;
    return false;
  });

  const resolvedModules: ResolvedModuleEntitlement[] = [];
  const enabledModuleCodes: FeatureModuleCode[] = [];
  const enabledFeatureIds: string[] = [];

  for (const catMod of catalogModules) {
    const modCode = catMod.moduleCode;
    const isCoreProtected = catMod.features.some((f) => f.coreProtected);
    const addonVer = platformCatalog.addonVersions
      .filter((a) => a.moduleCode === modCode && a.status === 'ACTIVE')
      .sort((a, b) => b.versionNumber - a.versionNumber)[0];
    const monthlyAddonPaisa = addonVer?.monthlyPaisa ?? pkrToPaisaStrict(catMod.addonPricePkr, 'addonPricePkr');

    const modOverrides = activeOverrides.filter((ov) => ov.moduleCode === modCode && !ov.featureId);
    const hasMandatoryFranchise = modOverrides.some((ov) => ov.effect === 'MANDATORY_FRANCHISE');
    const hasScopedDeny = modOverrides.some((ov) => ov.effect === 'DENY');
    const hasExplicitAllow = modOverrides.some((ov) => ov.effect === 'ALLOW');

    let enabled = false;
    let source: ResolvedModuleEntitlement['source'] = 'NOT_ENTITLED';
    let trialEndsAt: string | null = null;

    // Explicit Resolver Precedence:
    // 1. Core POS continuity (never interrupts mid-shift POS checkout / receipts)
    if (isCoreProtected) {
      enabled = true;
      source = 'CORE_PROTECTED';
    }
    // 2. Platform eligibility (suspended/expired/cancelled blocks non-core modules)
    else if (platformBlocked) {
      enabled = false;
      source = 'PLATFORM_SUSPENDED';
    }
    // 3. Mandatory franchise rules
    else if (hasMandatoryFranchise) {
      enabled = true;
      source = 'MANDATORY_FRANCHISE';
    }
    // 4. Unresolved conflict (both explicit ALLOW and DENY active on same module -> fail closed)
    else if (hasScopedDeny && hasExplicitAllow) {
      enabled = false;
      source = 'UNRESOLVED_CONFLICT_FAIL_CLOSED';
    }
    // 5. Scoped deny
    else if (hasScopedDeny) {
      enabled = false;
      source = 'SCOPED_DENY';
    }
    // 6. Paid grant (plan included or active paid add-on) / active trial / explicit allow / grandfathered
    else if (planIncludedSet.has(modCode)) {
      enabled = true;
      source = 'PLAN_INCLUDED';
    } else if (activeAddonModuleSet.has(modCode)) {
      enabled = true;
      source = 'PAID_ADDON';
    } else if (activeTrialModuleMap.has(modCode)) {
      enabled = true;
      source = 'ACTIVE_TRIAL';
      trialEndsAt = activeTrialModuleMap.get(modCode)!.endsAt;
    } else if (hasExplicitAllow) {
      enabled = true;
      source = 'EXPLICIT_ALLOW';
    } else if (grandfatheredSet.has(modCode)) {
      enabled = true;
      source = 'GRANDFATHERED_LEGACY';
    } else {
      enabled = false;
      source = 'NOT_ENTITLED';
    }

    const modFeatureIds = enabled ? catMod.features.map((f) => f.featureId) : [];
    resolvedModules.push({
      moduleCode: modCode,
      name: catMod.name,
      enabled,
      source,
      trialEndsAt,
      monthlyAddonPaisa,
      coreProtected: isCoreProtected,
      featureIds: modFeatureIds,
    });

    if (enabled) {
      enabledModuleCodes.push(modCode);
      enabledFeatureIds.push(...modFeatureIds);
    }
  }

  // Exact integer-paisa monthly billing summary using immutable contract snapshots
  const activeBranchesCount = Math.max(1, options?.activeBranchesCount ?? 1);
  const franchiseOutletsCount = Math.max(0, options?.franchiseOutletsCount ?? 0);
  const extraBranchesCount = Math.max(0, activeBranchesCount - sub.includedBranchesSnapshot);

  let addonsMonthlyPaisa = 0;
  let franchiseHqMonthlyPaisa = 0;
  for (const item of state.items) {
    if (item.status !== 'ACTIVE') continue;
    const lineTotal = item.unitPaisaSnapshot * item.quantity;
    if (item.itemType === 'FRANCHISE_HQ') {
      franchiseHqMonthlyPaisa += lineTotal;
    } else if (item.itemType === 'ADDON_MODULE') {
      addonsMonthlyPaisa += lineTotal;
    }
  }

  const extraBranchesMonthlyPaisa = extraBranchesCount * sub.extraBranchPaisaSnapshot;
  const franchiseOutletsMonthlyPaisa = franchiseOutletsCount * sub.franchiseOutletPaisaSnapshot;
  const totalMonthlyPaisa =
    sub.monthlySnapshotPaisa +
    addonsMonthlyPaisa +
    extraBranchesMonthlyPaisa +
    franchiseOutletsMonthlyPaisa +
    franchiseHqMonthlyPaisa;

  return {
    tenantId,
    resolvedAt: nowIso,
    mode: getCanonicalEntitlementsMode(),
    planId: sub.planId,
    planVersionId: sub.planVersionId,
    planVersionNumber: sub.planVersionNumber,
    subscriptionStatus: effectiveSubStatus,
    revision: sub.revision,
    grandfathered: sub.grandfathered,
    trialActive: effectiveSubStatus === 'TRIAL',
    trialEndsAt: sub.trialEndsAt,
    modules: resolvedModules,
    enabledModuleCodes,
    enabledFeatureIds,
    billingSummary: {
      currency: 'PKR',
      planMonthlyPaisa: sub.monthlySnapshotPaisa,
      addonsMonthlyPaisa,
      extraBranchesCount,
      extraBranchesMonthlyPaisa,
      franchiseOutletsCount,
      franchiseOutletsMonthlyPaisa,
      franchiseHqMonthlyPaisa,
      totalMonthlyPaisa,
      includedBranches: sub.includedBranchesSnapshot,
    },
    activeTrials,
    dataRetentionGuarantee:
      'Disabling a module or downgrading a plan hides navigation and blocks APIs while retaining all historical tenant data.',
  };
}

export function resolveTenantEntitlements(
  tenantId: string,
  options?: {
    asOfIso?: string;
    branchId?: string | null;
    franchiseId?: string | null;
    activeBranchesCount?: number;
    franchiseOutletsCount?: number;
  }
): ResolvedTenantEntitlements {
  const state = getTenantBillingState(tenantId);
  return resolveTenantEntitlementsFromState(tenantId, state, options);
}

// ============================================================================
// Shadow Comparison (Legacy Feature-Modules Engine vs Canonical Resolver)
// ============================================================================

export function shadowCompareEntitlements(tenantId: string) {
  const legacyState = getTenantFeatureModulesState(tenantId);
  const canonical = resolveTenantEntitlements(tenantId);

  const legacyEnabledModules = new Set<FeatureModuleCode>(
    legacyState.modules.filter((m) => m.enabled).map((m) => m.moduleCode)
  );
  const canonicalEnabledModules = new Set<FeatureModuleCode>(canonical.enabledModuleCodes);

  const onlyInLegacy = [...legacyEnabledModules].filter((m) => !canonicalEnabledModules.has(m));
  const onlyInCanonical = [...canonicalEnabledModules].filter((m) => !legacyEnabledModules.has(m));

  return {
    tenantId,
    comparedAt: new Date().toISOString(),
    matched: onlyInLegacy.length === 0 && onlyInCanonical.length === 0,
    discrepancyCount: onlyInLegacy.length + onlyInCanonical.length,
    legacyPlan: legacyState.activePlan,
    canonicalPlan: canonical.planId,
    canonicalPlanVersionId: canonical.planVersionId,
    grandfathered: canonical.grandfathered,
    onlyInLegacy,
    onlyInCanonical,
  };
}

/**
 * Grandfather every legacy-enabled module the canonical plan does not include,
 * preserving current access and price before canonical cutover (owner order
 * 2026-12-17: canonical ON, koi access band na ho). Idempotent.
 */
export function grandfatherLegacyModules(tenantId: string) {
  const before = shadowCompareEntitlements(tenantId);
  if (before.onlyInLegacy.length === 0) return { tenantId, added: [] as string[], comparison: before };
  const state = getTenantBillingState(tenantId);
  const merged = [...new Set([...(state.subscription.grandfatheredModuleCodes ?? []), ...before.onlyInLegacy])];
  state.subscription.grandfatheredModuleCodes = merged as FeatureModuleCode[];
  state.subscription.grandfathered = true;
  state.subscription.grandfatherReason =
    state.subscription.grandfatherReason || 'Grandfathered before canonical cutover (legacy access preserved)';
  state.subscription.updatedAt = new Date().toISOString();
  tenantBillingStore.set(tenantId, state);
  return { tenantId, added: before.onlyInLegacy, comparison: shadowCompareEntitlements(tenantId) };
}

// ============================================================================
// Subscription Preview, Plan Change, Add-on Activation, Trials & Overrides
// ============================================================================

export function previewSubscriptionChange(
  tenantId: string,
  input: {
    targetPlanId: CanonicalPlanId;
    activeBranchesCount?: number;
    franchiseOutletsCount?: number;
    includeFranchiseHq?: boolean;
  }
) {
  if (!CANONICAL_PLAN_RANK[input.targetPlanId]) {
    throw new Error(`INVALID_PLAN_ID: ${String(input.targetPlanId)}`);
  }
  const current = resolveTenantEntitlements(tenantId);
  const targetVersion = getActivePlanVersion(input.targetPlanId);

  const currentSet = new Set<FeatureModuleCode>(current.enabledModuleCodes);
  const targetSet = new Set<FeatureModuleCode>(targetVersion.includedModuleCodes);
  if (input.includeFranchiseHq) {
    targetSet.add('FRANCHISE_HQ');
    targetSet.add('MULTI_BRANCH');
  }

  const modulesGained = [...targetSet].filter((m) => !currentSet.has(m));
  const modulesRemoved = [...currentSet].filter((m) => !targetSet.has(m) && m !== 'CORE_BRAND_OPS');
  const isDowngrade = CANONICAL_PLAN_RANK[input.targetPlanId] < CANONICAL_PLAN_RANK[current.planId];

  const activeBranches = Math.max(1, input.activeBranchesCount ?? 1);
  const franchiseOutlets = Math.max(0, input.franchiseOutletsCount ?? 0);
  const extraBranches = Math.max(0, activeBranches - targetVersion.includedBranches);

  const extraBranchesPaisa = extraBranches * targetVersion.extraBranchPaisa;
  const franchiseOutletsPaisa = franchiseOutlets * targetVersion.franchiseOutletPaisa;
  const franchiseHqPaisa = input.includeFranchiseHq ? targetVersion.franchiseHqAddonPaisa : 0;
  const projectedMonthlyPaisa =
    targetVersion.monthlyPaisa + extraBranchesPaisa + franchiseOutletsPaisa + franchiseHqPaisa;

  return {
    tenantId,
    currentPlanId: current.planId,
    currentMonthlyPaisa: current.billingSummary.totalMonthlyPaisa,
    targetPlanId: targetVersion.planId,
    targetPlanVersionId: targetVersion.id,
    targetPlanVersionNumber: targetVersion.versionNumber,
    currency: 'PKR' as const,
    baseMonthlyPaisa: targetVersion.monthlyPaisa,
    includedBranches: targetVersion.includedBranches,
    extraBranches,
    extraBranchesPaisa,
    franchiseOutlets,
    franchiseOutletsPaisa,
    franchiseHqPaisa,
    projectedMonthlyPaisa,
    deltaMonthlyPaisa: projectedMonthlyPaisa - current.billingSummary.totalMonthlyPaisa,
    isDowngrade,
    modulesGained,
    modulesRemoved,
    dataRetained: true,
    dataRetentionNotice:
      'All historical orders, accounting entries, recipes, and customer records are retained when changing or downgrading plans.',
  };
}

export function applySubscriptionChange(
  tenantId: string,
  input: {
    targetPlanId: CanonicalPlanId;
    expectedRevision: number;
    idempotencyKey: string;
    consentAccepted: boolean;
    actorId: string;
    actorRole: string;
    preserveGrandfatheredModules?: boolean;
  }
): {
  ok: true;
  idempotentReplay: boolean;
  entitlements: ResolvedTenantEntitlements;
  dataRetained: true;
} {
  if (!input.consentAccepted) {
    throw new Error('CONSENT_REQUIRED: Explicit billing consent is required to change subscription plan');
  }
  const key = String(input.idempotencyKey || '').trim();
  if (!key) {
    throw new Error('IDEMPOTENCY_KEY_REQUIRED: idempotencyKey is required for subscription changes');
  }
  if (!CANONICAL_PLAN_RANK[input.targetPlanId]) {
    throw new Error(`INVALID_PLAN_ID: ${String(input.targetPlanId)}`);
  }

  const state = getTenantBillingState(tenantId);
  if (state.processedIdempotencyKeys[key]) {
    return {
      ok: true,
      idempotentReplay: true,
      entitlements: resolveTenantEntitlementsFromState(tenantId, state),
      dataRetained: true,
    };
  }

  if (state.subscription.revision !== input.expectedRevision) {
    const err = new Error(
      `REVISION_CONFLICT: Expected revision ${input.expectedRevision}, current revision is ${state.subscription.revision}`
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = 409;
    err.code = 'REVISION_CONFLICT';
    throw err;
  }

  const targetVersion = getActivePlanVersion(input.targetPlanId);
  const nowIso = new Date().toISOString();
  const prevPlan = state.subscription.planId;

  state.subscription.planId = targetVersion.planId;
  state.subscription.planVersionId = targetVersion.id;
  state.subscription.planVersionNumber = targetVersion.versionNumber;
  state.subscription.status = 'ACTIVE';
  state.subscription.monthlySnapshotPaisa = targetVersion.monthlyPaisa;
  state.subscription.includedBranchesSnapshot = targetVersion.includedBranches;
  state.subscription.extraBranchPaisaSnapshot = targetVersion.extraBranchPaisa;
  state.subscription.franchiseOutletPaisaSnapshot = targetVersion.franchiseOutletPaisa;
  state.subscription.franchiseHqPaisaSnapshot = targetVersion.franchiseHqAddonPaisa;
  state.subscription.includedModuleCodesSnapshot = [...targetVersion.includedModuleCodes];
  if (!input.preserveGrandfatheredModules) {
    state.subscription.grandfathered = false;
    state.subscription.grandfatheredModuleCodes = [];
    state.subscription.grandfatheredFeatureIds = [];
  }
  state.subscription.revision += 1;
  state.subscription.idempotencyKey = key;
  state.subscription.updatedAt = nowIso;

  state.processedIdempotencyKeys[key] = {
    action: 'SUBSCRIPTION_CHANGE',
    resourceId: state.subscription.id,
    recordedAt: nowIso,
  };

  buildRevisionRecord(
    tenantId,
    state,
    `Plan changed from ${prevPlan} to ${targetVersion.planId} (version ${targetVersion.versionNumber}); historical data retained`,
    input.actorId,
    input.actorRole
  );
  tenantBillingStore.set(tenantId, state);

  return {
    ok: true,
    idempotentReplay: false,
    entitlements: resolveTenantEntitlementsFromState(tenantId, state),
    dataRetained: true,
  };
}

export function activateAddonItem(
  tenantId: string,
  input: {
    addonCode: string;
    quantity?: number;
    expectedRevision?: number;
    idempotencyKey: string;
    consentAccepted: boolean;
    actorId: string;
    actorRole: string;
  }
): {
  ok: true;
  idempotentReplay: boolean;
  item: CanonicalSubscriptionItem;
  entitlements: ResolvedTenantEntitlements;
} {
  if (!input.consentAccepted) {
    throw new Error('CONSENT_REQUIRED: Explicit price consent is required to activate an add-on');
  }
  const key = String(input.idempotencyKey || '').trim();
  if (!key) {
    throw new Error('IDEMPOTENCY_KEY_REQUIRED: idempotencyKey is required for add-on activation');
  }
  const addonCode = String(input.addonCode || '').trim().toUpperCase();
  const addonVersion = getActiveAddonVersion(addonCode);
  if (!addonVersion) {
    throw new Error(`ADDON_NOT_FOUND: No active add-on found for ${addonCode}`);
  }

  const state = getTenantBillingState(tenantId);
  const existingReplay = state.processedIdempotencyKeys[key];
  if (existingReplay) {
    const existingItem = state.items.find((i) => i.id === existingReplay.resourceId);
    if (existingItem) {
      return {
        ok: true,
        idempotentReplay: true,
        item: existingItem,
        entitlements: resolveTenantEntitlementsFromState(tenantId, state),
      };
    }
  }

  if (input.expectedRevision !== undefined && state.subscription.revision !== input.expectedRevision) {
    const err = new Error(
      `REVISION_CONFLICT: Expected revision ${input.expectedRevision}, current revision is ${state.subscription.revision}`
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = 409;
    err.code = 'REVISION_CONFLICT';
    throw err;
  }

  // Prevent duplicate active billing of the same module/add-on
  const itemType: SubscriptionItemType =
    addonVersion.addonType === 'EXTRA_BRANCH'
      ? 'EXTRA_BRANCH'
      : addonVersion.addonType === 'FRANCHISE_OUTLET'
      ? 'FRANCHISE_OUTLET'
      : addonVersion.addonType === 'FRANCHISE_HQ'
      ? 'FRANCHISE_HQ'
      : 'ADDON_MODULE';

  const duplicate = state.items.find(
    (i) =>
      i.status === 'ACTIVE' &&
      i.itemType === itemType &&
      (i.moduleCode || '') === (addonVersion.moduleCode || '')
  );
  if (duplicate) {
    const err = new Error(
      `DUPLICATE_ADDON_ACTIVE: Add-on ${addonCode} is already active on this subscription (no duplicate billing allowed)`
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = 409;
    err.code = 'DUPLICATE_ADDON_ACTIVE';
    throw err;
  }

  // Also prevent billing an add-on for a module already included in the active plan
  if (addonVersion.moduleCode && state.subscription.includedModuleCodesSnapshot.includes(addonVersion.moduleCode)) {
    const err = new Error(
      `ALREADY_INCLUDED_IN_PLAN: Module ${addonVersion.moduleCode} is already included in plan ${state.subscription.planId}`
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = 409;
    err.code = 'ALREADY_INCLUDED_IN_PLAN';
    throw err;
  }

  const nowIso = new Date().toISOString();
  const qty = Math.max(1, Math.round(Number(input.quantity ?? 1)));
  const item: CanonicalSubscriptionItem = {
    id: `subitem-${crypto.randomUUID().slice(0, 10)}`,
    subscriptionId: state.subscription.id,
    itemType,
    moduleCode: addonVersion.moduleCode,
    addonVersionId: addonVersion.id,
    quantity: qty,
    unitPaisaSnapshot: addonVersion.monthlyPaisa,
    status: 'ACTIVE',
    consentActorId: input.actorId,
    consentRecordedAt: nowIso,
    idempotencyKey: key,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  state.items.push(item);
  state.subscription.revision += 1;
  state.subscription.updatedAt = nowIso;
  state.processedIdempotencyKeys[key] = {
    action: 'ADDON_ACTIVATE',
    resourceId: item.id,
    recordedAt: nowIso,
  };

  buildRevisionRecord(
    tenantId,
    state,
    `Activated add-on ${addonCode} (${addonVersion.monthlyPaisa} paisa/mo x ${qty}) with explicit consent`,
    input.actorId,
    input.actorRole
  );
  tenantBillingStore.set(tenantId, state);

  return {
    ok: true,
    idempotentReplay: false,
    item,
    entitlements: resolveTenantEntitlementsFromState(tenantId, state),
  };
}

export function startInPlanTrial(
  tenantId: string,
  input: {
    grantType: TrialGrantType;
    targetCode: string;
    durationDays?: number;
    startsAt?: string;
    idempotencyKey?: string;
    actorId: string;
    actorRole: string;
  }
): { ok: true; trial: TrialGrant; entitlements: ResolvedTenantEntitlements } {
  const targetCode = String(input.targetCode || '').trim().toUpperCase();
  if (!targetCode) throw new Error('INVALID_TRIAL_TARGET: targetCode is required');

  const state = getTenantBillingState(tenantId);
  const nowMs = input.startsAt ? Date.parse(input.startsAt) : Date.now();
  const startsAt = new Date(nowMs).toISOString();
  const durationDays = Math.max(1, Math.min(30, Math.round(Number(input.durationDays ?? CANONICAL_OWNER_RATES_PAISA.trialDays))));
  const endsAt = new Date(nowMs + durationDays * 86_400_000).toISOString();

  const existingActive = state.trials.find(
    (t) =>
      t.grantType === input.grantType &&
      t.targetCode === targetCode &&
      t.status === 'ACTIVE' &&
      Date.parse(t.endsAt) > nowMs
  );
  if (existingActive) {
    const err = new Error(
      `TRIAL_ALREADY_ACTIVE: An active trial already exists for ${targetCode}`
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = 409;
    err.code = 'TRIAL_ALREADY_ACTIVE';
    throw err;
  }

  const trial: TrialGrant = {
    id: `trial-${crypto.randomUUID().slice(0, 10)}`,
    grantType: input.grantType,
    targetCode,
    status: 'ACTIVE',
    startsAt,
    endsAt,
    autoConvert: false,
    consentActorId: input.actorId,
    consentRecordedAt: startsAt,
    idempotencyKey: input.idempotencyKey,
    createdAt: startsAt,
    updatedAt: startsAt,
  };

  state.trials.push(trial);
  state.subscription.revision += 1;
  state.subscription.updatedAt = startsAt;

  buildRevisionRecord(
    tenantId,
    state,
    `Started ${durationDays}-day ${input.grantType} for ${targetCode} (expires ${endsAt})`,
    input.actorId,
    input.actorRole
  );
  tenantBillingStore.set(tenantId, state);

  return {
    ok: true,
    trial,
    entitlements: resolveTenantEntitlementsFromState(tenantId, state, { asOfIso: startsAt }),
  };
}

export function expireDueTrials(
  tenantId: string,
  options?: { asOfIso?: string; actorId?: string; actorRole?: string }
): { expiredCount: number; expiredTrialIds: string[]; entitlements: ResolvedTenantEntitlements } {
  const state = getTenantBillingState(tenantId);
  const nowMs = options?.asOfIso ? Date.parse(options.asOfIso) : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiredTrialIds: string[] = [];

  for (const trial of state.trials) {
    if (trial.status === 'ACTIVE' && nowMs >= Date.parse(trial.endsAt)) {
      trial.status = 'EXPIRED';
      trial.updatedAt = nowIso;
      expiredTrialIds.push(trial.id);
    }
  }

  if (state.subscription.status === 'TRIAL' && state.subscription.trialEndsAt && nowMs >= Date.parse(state.subscription.trialEndsAt)) {
    state.subscription.status = 'EXPIRED';
    state.subscription.updatedAt = nowIso;
  }

  if (expiredTrialIds.length > 0) {
    state.subscription.revision += 1;
    buildRevisionRecord(
      tenantId,
      state,
      `Expired ${expiredTrialIds.length} due trial(s) at ${nowIso}`,
      options?.actorId || 'system_trial_sweeper',
      options?.actorRole || 'SYSTEM'
    );
    tenantBillingStore.set(tenantId, state);
  }

  return {
    expiredCount: expiredTrialIds.length,
    expiredTrialIds,
    entitlements: resolveTenantEntitlementsFromState(tenantId, state, { asOfIso: nowIso }),
  };
}

export function convertTrialToPaidAddon(
  tenantId: string,
  input: {
    trialId: string;
    consentAccepted: boolean;
    idempotencyKey: string;
    actorId: string;
    actorRole: string;
  }
) {
  if (!input.consentAccepted) {
    throw new Error('CONSENT_REQUIRED: Explicit billing consent is required to convert a trial to paid');
  }
  const state = getTenantBillingState(tenantId);
  const trial = state.trials.find((t) => t.id === input.trialId);
  if (!trial) throw new Error(`TRIAL_NOT_FOUND: ${input.trialId}`);
  if (trial.status === 'CONVERTED') {
    const existingItem = state.items.find((i) => i.id === trial.convertedSubscriptionItemId);
    return {
      ok: true,
      idempotentReplay: true,
      trial,
      item: existingItem,
      entitlements: resolveTenantEntitlementsFromState(tenantId, state),
    };
  }
  if (trial.status !== 'ACTIVE') {
    throw new Error(`TRIAL_NOT_ACTIVE: Trial ${trial.id} is ${trial.status}`);
  }

  const activated = activateAddonItem(tenantId, {
    addonCode: trial.targetCode,
    idempotencyKey: input.idempotencyKey,
    consentAccepted: true,
    actorId: input.actorId,
    actorRole: input.actorRole,
  });

  const refreshed = getTenantBillingState(tenantId);
  const refreshedTrial = refreshed.trials.find((t) => t.id === input.trialId)!;
  refreshedTrial.status = 'CONVERTED';
  refreshedTrial.convertedSubscriptionItemId = activated.item.id;
  refreshedTrial.updatedAt = new Date().toISOString();
  tenantBillingStore.set(tenantId, refreshed);

  return {
    ok: true,
    idempotentReplay: activated.idempotentReplay,
    trial: refreshedTrial,
    item: activated.item,
    entitlements: resolveTenantEntitlementsFromState(tenantId, refreshed),
  };
}

export function addEntitlementOverride(
  tenantId: string,
  input: {
    scopeType: OverrideScopeType;
    scopeId?: string;
    moduleCode: FeatureModuleCode;
    featureId?: string;
    effect: OverrideEffect;
    reason: string;
    effectiveFrom?: string;
    effectiveTo?: string | null;
    actorId: string;
    actorRole: string;
  }
): { ok: true; override: EntitlementOverride; entitlements: ResolvedTenantEntitlements } {
  const validModules = new Set(getFeatureModuleCatalog().map((m) => m.moduleCode));
  if (!validModules.has(input.moduleCode)) {
    throw new Error(`INVALID_MODULE_CODE: ${input.moduleCode}`);
  }
  const nowIso = new Date().toISOString();
  const override: EntitlementOverride = {
    id: `ov-${crypto.randomUUID().slice(0, 10)}`,
    scopeType: input.scopeType,
    scopeId: input.scopeType === 'TENANT' ? '*' : String(input.scopeId || '').trim() || '*',
    moduleCode: input.moduleCode,
    featureId: input.featureId,
    effect: input.effect,
    reason: String(input.reason || '').trim() || 'Super Admin override',
    effectiveFrom: input.effectiveFrom || nowIso,
    effectiveTo: input.effectiveTo ?? null,
    createdBy: input.actorId,
    createdAt: nowIso,
  };

  const state = getTenantBillingState(tenantId);
  state.overrides.push(override);
  state.subscription.revision += 1;
  state.subscription.updatedAt = nowIso;

  buildRevisionRecord(
    tenantId,
    state,
    `Added ${override.effect} override for ${override.moduleCode} (${override.scopeType}:${override.scopeId})`,
    input.actorId,
    input.actorRole
  );
  tenantBillingStore.set(tenantId, state);

  return {
    ok: true,
    override,
    entitlements: resolveTenantEntitlementsFromState(tenantId, state),
  };
}

/**
 * Helper used by runtime feature-gate middleware when canonical mode is enabled.
 * Strictly fails closed for disabled modules while never interrupting core POS routes.
 */
export function isModuleEntitledForTenant(
  tenantId: string,
  moduleCode: FeatureModuleCode,
  options?: { branchId?: string | null; franchiseId?: string | null }
): { entitled: boolean; reason: ResolvedModuleEntitlement['source'] } {
  const resolved = resolveTenantEntitlements(tenantId, options);
  const mod = resolved.modules.find((m) => m.moduleCode === moduleCode);
  if (!mod) {
    return {
      entitled: !isStrictProductionMode(),
      reason: 'UNRESOLVED_CONFLICT_FAIL_CLOSED',
    };
  }
  return { entitled: mod.enabled, reason: mod.source };
}
