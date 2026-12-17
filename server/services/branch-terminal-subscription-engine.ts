import crypto from 'node:crypto';
import { DurableTenantStore } from './durable-module-store.ts';
import {
  CANONICAL_OWNER_RATES_PAISA,
  assertNonNegativePaisa,
} from './unified-billing-entitlements.ts';

// ============================================================================
// Types
// ============================================================================

export type ResourceRateCategory =
  | 'EXTRA_BRANCH'
  | 'FRANCHISE_OUTLET'
  | 'FRANCHISE_HQ'
  | 'TERMINAL_DEVICE'
  | 'HIBERNATION_FEE';

export type VolumePricingMethod = 'GRADUATED' | 'ALL_UNITS';

export type BranchArchetypeCode = 'DINE_IN' | 'CLOUD_KITCHEN' | 'KIOSK' | 'COMMISSARY';

export type BranchChargeCategory =
  | 'INCLUDED_BRANCH'
  | 'EXTRA_BRANCH'
  | 'FRANCHISE_OUTLET'
  | 'HIBERNATED_BRANCH';

export type TerminalChargeCategory =
  | 'INCLUDED_TERMINAL'
  | 'EXTRA_TERMINAL'
  | 'WAIVED_TERMINAL';

export type BranchSubStatus =
  | 'ACTIVE'
  | 'HIBERNATION_SCHEDULED'
  | 'HIBERNATED'
  | 'SUSPENDED'
  | 'CLOSED';

export type DeviceRole = 'POS_TILL' | 'KDS' | 'WAITER' | 'KIOSK' | 'EXPO';
export type DeviceStatus = 'ACTIVE' | 'REASSIGNED' | 'DECOMMISSIONED';
export type BranchModuleStatus = 'ACTIVE' | 'DISABLED' | 'HIBERNATED';
export type ProrataRoundingMode = 'FLOOR' | 'HALF_UP';

export interface ResourceRateVersion {
  id: string;
  resourceCategory: ResourceRateCategory;
  versionNumber: number;
  monthlyPricePaisa: number;
  currency: 'PKR';
  effectiveFrom: string;
  effectiveTo: string | null;
  createdBy: string;
  createdAt: string;
}

export interface VolumeSlab {
  id: string;
  resourceCategory: 'EXTRA_BRANCH' | 'FRANCHISE_OUTLET' | 'TERMINAL_DEVICE';
  pricingMethod: VolumePricingMethod;
  minUnits: number;
  maxUnits: number | null;
  unitPricePaisa: number;
  discountBps: number;
  active: boolean;
}

export interface BranchArchetypeConfig {
  id: string;
  archetypeCode: BranchArchetypeCode;
  displayName: string;
  monthlyBasePaisa: number;
  includedTerminals: number;
  hibernateMonthlyPaisa: number;
  defaultModules: string[];
  active: boolean;
  updatedAt: string;
}

export interface BranchModuleActivation {
  tenantId: string;
  branchId: string;
  moduleKey: string;
  status: BranchModuleStatus;
  monthlyPricePaisa: number;
  dataRetained: boolean;
  activatedAt: string | null;
  disabledAt: string | null;
  updatedBy: string;
  updatedAt: string;
}

export interface BranchResourceSubscription {
  id: string;
  tenantId: string;
  resourceType: 'BRANCH';
  branchId: string;
  branchName: string;
  archetypeCode: BranchArchetypeCode;
  chargeCategory: BranchChargeCategory;
  status: BranchSubStatus;
  monthlyRatePaisa: number;
  currency: 'PKR';
  cycleStart: string;
  cycleEnd: string;
  hibernateScheduledAt: string | null;
  hibernatedAt: string | null;
  resumedAt: string | null;
  preHibernateModules: string[];
  retainedRecordsCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface TerminalDeviceAssignment {
  id: string;
  tenantId: string;
  deviceFingerprint: string;
  terminalName: string;
  deviceRole: DeviceRole;
  branchId: string;
  chargeCategory: TerminalChargeCategory;
  status: DeviceStatus;
  feeWaived: boolean;
  waiverReason: string | null;
  monthlyFeePaisa: number;
  assignedAt: string;
  reassignedAt: string | null;
  updatedAt: string;
}

export interface SubscriptionLifecycleEvent {
  id: string;
  tenantId: string;
  resourceType: 'BRANCH' | 'TERMINAL' | 'SUBSCRIPTION' | 'CREDIT_NOTE';
  resourceId: string;
  eventType: string;
  actorId: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface LimitReservation {
  id: string;
  tenantId: string;
  resourceType: 'BRANCH' | 'TERMINAL';
  idempotencyKey: string;
  status: 'RESERVED' | 'COMMITTED' | 'RELEASED' | 'EXPIRED';
  expiresAt: string;
  createdAt: string;
}

export interface CreditNote {
  id: string;
  tenantId: string;
  creditNoteNumber: string;
  resourceSubscriptionId: string;
  reason: string;
  amountPaisa: number;
  currency: 'PKR';
  periodStart: string;
  periodEnd: string;
  status: 'ISSUED' | 'APPLIED' | 'VOIDED';
  createdBy: string;
  createdAt: string;
}

export interface TenantSubscriptionPolicy {
  includedBranches: number;
  maxBranchesHardLimit: number;
  maxTerminalsHardLimit: number;
  terminalWaiverMinActiveBranches: number;
  gracePeriodDays: number;
  hardDegradationDays: number;
  prorataRoundingMode: ProrataRoundingMode;
}

export interface OverdueBillingPosture {
  tenantId: string;
  overdueDays: number;
  posture: 'NORMAL' | 'GRACE_WARNING' | 'SOFT_DEGRADED';
  canCreateNewBranch: boolean;
  canRegisterNewTerminal: boolean;
  canActivateNewPaidAddons: boolean;
  posCheckoutAllowed: true;
  offlineContinuityAllowed: true;
  midShiftLockForbidden: true;
  activeShiftOpen: boolean;
  isOffline: boolean;
  bannerMessage: string | null;
}

export interface TenantBranchSubscriptionState {
  tenantId: string;
  policy: TenantSubscriptionPolicy;
  rateVersions: ResourceRateVersion[];
  volumeSlabs: VolumeSlab[];
  archetypes: BranchArchetypeConfig[];
  branchSubscriptions: BranchResourceSubscription[];
  branchModules: BranchModuleActivation[];
  terminals: TerminalDeviceAssignment[];
  reservations: LimitReservation[];
  creditNotes: CreditNote[];
  lifecycleEvents: SubscriptionLifecycleEvent[];
  overdueDays: number;
  updatedAt: string;
}

// ============================================================================
// Defaults & Durable Store
// ============================================================================

export const DEFAULT_TERMINAL_DEVICE_FEE_PAISA = 150_000; // Rs 1,500 / month
export const DEFAULT_HIBERNATION_FEE_PAISA = 200_000; // Rs 2,000 / month

function defaultRateVersions(nowIso: string): ResourceRateVersion[] {
  return [
    {
      id: 'rrv-extra-branch-v1',
      resourceCategory: 'EXTRA_BRANCH',
      versionNumber: 1,
      monthlyPricePaisa: CANONICAL_OWNER_RATES_PAISA.extraBranch, // 1_000_000
      currency: 'PKR',
      effectiveFrom: nowIso,
      effectiveTo: null,
      createdBy: 'system_seed',
      createdAt: nowIso,
    },
    {
      id: 'rrv-franchise-outlet-v1',
      resourceCategory: 'FRANCHISE_OUTLET',
      versionNumber: 1,
      monthlyPricePaisa: CANONICAL_OWNER_RATES_PAISA.franchiseOutlet, // 1_000_000
      currency: 'PKR',
      effectiveFrom: nowIso,
      effectiveTo: null,
      createdBy: 'system_seed',
      createdAt: nowIso,
    },
    {
      id: 'rrv-franchise-hq-v1',
      resourceCategory: 'FRANCHISE_HQ',
      versionNumber: 1,
      monthlyPricePaisa: CANONICAL_OWNER_RATES_PAISA.franchiseHq, // 1_500_000
      currency: 'PKR',
      effectiveFrom: nowIso,
      effectiveTo: null,
      createdBy: 'system_seed',
      createdAt: nowIso,
    },
    {
      id: 'rrv-terminal-device-v1',
      resourceCategory: 'TERMINAL_DEVICE',
      versionNumber: 1,
      monthlyPricePaisa: DEFAULT_TERMINAL_DEVICE_FEE_PAISA,
      currency: 'PKR',
      effectiveFrom: nowIso,
      effectiveTo: null,
      createdBy: 'system_seed',
      createdAt: nowIso,
    },
    {
      id: 'rrv-hibernation-fee-v1',
      resourceCategory: 'HIBERNATION_FEE',
      versionNumber: 1,
      monthlyPricePaisa: DEFAULT_HIBERNATION_FEE_PAISA,
      currency: 'PKR',
      effectiveFrom: nowIso,
      effectiveTo: null,
      createdBy: 'system_seed',
      createdAt: nowIso,
    },
  ];
}

function defaultVolumeSlabs(): VolumeSlab[] {
  return [
    {
      id: 'slab-branch-1-5',
      resourceCategory: 'EXTRA_BRANCH',
      pricingMethod: 'GRADUATED',
      minUnits: 1,
      maxUnits: 5,
      unitPricePaisa: CANONICAL_OWNER_RATES_PAISA.extraBranch, // Rs 10,000
      discountBps: 0,
      active: true,
    },
    {
      id: 'slab-branch-6-15',
      resourceCategory: 'EXTRA_BRANCH',
      pricingMethod: 'GRADUATED',
      minUnits: 6,
      maxUnits: 15,
      unitPricePaisa: 900_000, // Rs 9,000
      discountBps: 1000,
      active: true,
    },
    {
      id: 'slab-branch-16-plus',
      resourceCategory: 'EXTRA_BRANCH',
      pricingMethod: 'GRADUATED',
      minUnits: 16,
      maxUnits: null,
      unitPricePaisa: 800_000, // Rs 8,000
      discountBps: 2000,
      active: true,
    },
  ];
}

function defaultArchetypes(nowIso: string): BranchArchetypeConfig[] {
  return [
    {
      id: 'arch-dine-in',
      archetypeCode: 'DINE_IN',
      displayName: 'Full-Service Dine-In',
      monthlyBasePaisa: CANONICAL_OWNER_RATES_PAISA.extraBranch,
      includedTerminals: 3,
      hibernateMonthlyPaisa: 200_000,
      defaultModules: ['CORE_POS', 'KDS_KITCHEN', 'FLOOR_TABLES'],
      active: true,
      updatedAt: nowIso,
    },
    {
      id: 'arch-cloud-kitchen',
      archetypeCode: 'CLOUD_KITCHEN',
      displayName: 'Cloud / Dark Kitchen',
      monthlyBasePaisa: 750_000,
      includedTerminals: 2,
      hibernateMonthlyPaisa: 150_000,
      defaultModules: ['CORE_POS', 'KDS_KITCHEN', 'DELIVERY_AGGREGATORS'],
      active: true,
      updatedAt: nowIso,
    },
    {
      id: 'arch-kiosk',
      archetypeCode: 'KIOSK',
      displayName: 'Express Counter / Kiosk',
      monthlyBasePaisa: 500_000,
      includedTerminals: 1,
      hibernateMonthlyPaisa: 100_000,
      defaultModules: ['CORE_POS'],
      active: true,
      updatedAt: nowIso,
    },
    {
      id: 'arch-commissary',
      archetypeCode: 'COMMISSARY',
      displayName: 'Central Commissary / Prep Hub',
      monthlyBasePaisa: 850_000,
      includedTerminals: 2,
      hibernateMonthlyPaisa: 175_000,
      defaultModules: ['CORE_POS', 'INVENTORY_SUPPLY_ERP'],
      active: true,
      updatedAt: nowIso,
    },
  ];
}

function createInitialState(tenantId: string): TenantBranchSubscriptionState {
  const nowIso = new Date().toISOString();
  return {
    tenantId,
    policy: {
      includedBranches: 1,
      maxBranchesHardLimit: 10,
      maxTerminalsHardLimit: 30,
      terminalWaiverMinActiveBranches: 5,
      gracePeriodDays: 7,
      hardDegradationDays: 14,
      prorataRoundingMode: 'HALF_UP',
    },
    rateVersions: defaultRateVersions(nowIso),
    volumeSlabs: defaultVolumeSlabs(),
    archetypes: defaultArchetypes(nowIso),
    branchSubscriptions: [],
    branchModules: [],
    terminals: [],
    reservations: [],
    creditNotes: [],
    lifecycleEvents: [],
    overdueDays: 0,
    updatedAt: nowIso,
  };
}

const store = new DurableTenantStore<TenantBranchSubscriptionState>(
  'branch_terminal_subscriptions_v1'
);

// Per-tenant synchronous atomic reservation lock map to prevent concurrent cap bypass
const activeReservationCounts = new Map<string, number>();

export function getTenantBranchSubscriptionState(tenantId: string): TenantBranchSubscriptionState {
  let state = store.get(tenantId);
  if (!state) {
    state = createInitialState(tenantId);
    store.set(tenantId, state);
  }
  return state;
}

function persistState(tenantId: string, state: TenantBranchSubscriptionState): void {
  state.updatedAt = new Date().toISOString();
  store.set(tenantId, state);
}

function appendLifecycleEvent(
  state: TenantBranchSubscriptionState,
  input: Omit<SubscriptionLifecycleEvent, 'id' | 'tenantId' | 'createdAt'>
): SubscriptionLifecycleEvent {
  const evt: SubscriptionLifecycleEvent = {
    id: `lce_${crypto.randomUUID().slice(0, 12)}`,
    tenantId: state.tenantId,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    eventType: input.eventType,
    actorId: input.actorId,
    payload: input.payload,
    createdAt: new Date().toISOString(),
  };
  state.lifecycleEvents.push(evt);
  return evt;
}

// ============================================================================
// 1. Versioned Rates & Policy Configuration (Super Admin Settable)
// ============================================================================

export function getActiveRatePaisa(
  state: TenantBranchSubscriptionState,
  category: ResourceRateCategory
): number {
  const matching = state.rateVersions
    .filter((r) => r.resourceCategory === category && r.effectiveTo === null)
    .sort((a, b) => b.versionNumber - a.versionNumber);
  if (matching.length > 0) return matching[0].monthlyPricePaisa;
  if (category === 'EXTRA_BRANCH') return CANONICAL_OWNER_RATES_PAISA.extraBranch;
  if (category === 'FRANCHISE_OUTLET') return CANONICAL_OWNER_RATES_PAISA.franchiseOutlet;
  if (category === 'FRANCHISE_HQ') return CANONICAL_OWNER_RATES_PAISA.franchiseHq;
  if (category === 'TERMINAL_DEVICE') return DEFAULT_TERMINAL_DEVICE_FEE_PAISA;
  return DEFAULT_HIBERNATION_FEE_PAISA;
}

export function publishResourceRateVersion(
  tenantId: string,
  input: {
    resourceCategory: ResourceRateCategory;
    monthlyPricePaisa: number;
    actorId: string;
    isSuperAdmin: boolean;
  }
): ResourceRateVersion {
  if (!input.isSuperAdmin) {
    throw Object.assign(new Error('SUPER_ADMIN_REQUIRED'), { statusCode: 403 });
  }
  assertNonNegativePaisa(input.monthlyPricePaisa, 'monthlyPricePaisa');
  const state = getTenantBranchSubscriptionState(tenantId);
  const nowIso = new Date().toISOString();
  const prev = state.rateVersions
    .filter((r) => r.resourceCategory === input.resourceCategory)
    .sort((a, b) => b.versionNumber - a.versionNumber);
  const nextVersion = prev.length > 0 ? prev[0].versionNumber + 1 : 1;
  for (const r of prev) {
    if (r.effectiveTo === null) r.effectiveTo = nowIso;
  }
  const created: ResourceRateVersion = {
    id: `rrv_${crypto.randomUUID().slice(0, 10)}`,
    resourceCategory: input.resourceCategory,
    versionNumber: nextVersion,
    monthlyPricePaisa: input.monthlyPricePaisa,
    currency: 'PKR',
    effectiveFrom: nowIso,
    effectiveTo: null,
    createdBy: input.actorId,
    createdAt: nowIso,
  };
  state.rateVersions.push(created);
  if (input.resourceCategory === 'EXTRA_BRANCH') {
    const ratios: Record<string, number> = { DINE_IN: 1, CLOUD_KITCHEN: 0.75, KIOSK: 0.5, COMMISSARY: 0.85 };
    for (const a of state.archetypes) { a.monthlyBasePaisa = Math.round(input.monthlyPricePaisa * (ratios[a.archetypeCode] ?? 1)); a.updatedAt = nowIso; }
    for (const slab of state.volumeSlabs) if (slab.resourceCategory === 'EXTRA_BRANCH') slab.unitPricePaisa = Math.round(input.monthlyPricePaisa * (1 - slab.discountBps / 10000));
  }
  appendLifecycleEvent(state, {
    resourceType: 'SUBSCRIPTION',
    resourceId: created.id,
    eventType: 'RATE_VERSION_PUBLISHED',
    actorId: input.actorId,
    payload: {
      resourceCategory: input.resourceCategory,
      versionNumber: nextVersion,
      monthlyPricePaisa: input.monthlyPricePaisa,
    },
  });
  persistState(tenantId, state);
  return created;
}

export function updateTenantSubscriptionPolicy(
  tenantId: string,
  patch: Partial<TenantSubscriptionPolicy>,
  actorId: string
): TenantSubscriptionPolicy {
  const state = getTenantBranchSubscriptionState(tenantId);
  state.policy = {
    ...state.policy,
    ...patch,
  };
  appendLifecycleEvent(state, {
    resourceType: 'SUBSCRIPTION',
    resourceId: tenantId,
    eventType: 'POLICY_UPDATED',
    actorId,
    payload: patch as Record<string, unknown>,
  });
  persistState(tenantId, state);
  return state.policy;
}

// ============================================================================
// 2. Volume Slabs (GRADUATED vs ALL_UNITS) — Exact Integer-Paisa Arithmetic
// ============================================================================

export function setVolumeSlabs(
  tenantId: string,
  slabs: Array<Omit<VolumeSlab, 'id'> & { id?: string }>,
  input: { actorId: string; isSuperAdmin: boolean }
): VolumeSlab[] {
  if (!input.isSuperAdmin) {
    throw Object.assign(new Error('SUPER_ADMIN_REQUIRED'), { statusCode: 403 });
  }
  for (const s of slabs) {
    assertNonNegativePaisa(s.unitPricePaisa, 'unitPricePaisa');
    if (!Number.isSafeInteger(s.minUnits) || s.minUnits < 1) {
      throw Object.assign(new Error('INVALID_SLAB_BOUNDS'), { statusCode: 400 });
    }
    if (s.maxUnits !== null && (!Number.isSafeInteger(s.maxUnits) || s.maxUnits < s.minUnits)) {
      throw Object.assign(new Error('INVALID_SLAB_BOUNDS'), { statusCode: 400 });
    }
  }
  const state = getTenantBranchSubscriptionState(tenantId);
  state.volumeSlabs = slabs.map((s, idx) => ({
    id: s.id || `slab_${idx + 1}_${crypto.randomUUID().slice(0, 6)}`,
    resourceCategory: s.resourceCategory,
    pricingMethod: s.pricingMethod,
    minUnits: s.minUnits,
    maxUnits: s.maxUnits,
    unitPricePaisa: s.unitPricePaisa,
    discountBps: s.discountBps,
    active: s.active,
  }));
  appendLifecycleEvent(state, {
    resourceType: 'SUBSCRIPTION',
    resourceId: tenantId,
    eventType: 'VOLUME_SLABS_UPDATED',
    actorId: input.actorId,
    payload: { count: state.volumeSlabs.length },
  });
  persistState(tenantId, state);
  return state.volumeSlabs;
}

export interface VolumeSlabCalculationResult {
  units: number;
  method: VolumePricingMethod;
  totalPaisa: number;
  effectiveUnitPaisa: number;
  breakdown: Array<{
    slabId: string;
    unitsInSlab: number;
    unitPricePaisa: number;
    subtotalPaisa: number;
  }>;
}

export function calculateVolumeSlabTotal(params: {
  units: number;
  slabs: VolumeSlab[];
  method: VolumePricingMethod;
  fallbackUnitPricePaisa: number;
}): VolumeSlabCalculationResult {
  if (!Number.isSafeInteger(params.units) || params.units < 0) {
    throw Object.assign(new Error('INVALID_UNIT_COUNT'), { statusCode: 400 });
  }
  if (params.units === 0) {
    return { units: 0, method: params.method, totalPaisa: 0, effectiveUnitPaisa: 0, breakdown: [] };
  }
  const active = params.slabs
    .filter((s) => s.active)
    .sort((a, b) => a.minUnits - b.minUnits);

  if (active.length === 0) {
    const totalPaisa = params.units * params.fallbackUnitPricePaisa;
    return {
      units: params.units,
      method: params.method,
      totalPaisa,
      effectiveUnitPaisa: params.fallbackUnitPricePaisa,
      breakdown: [
        {
          slabId: 'default-rate',
          unitsInSlab: params.units,
          unitPricePaisa: params.fallbackUnitPricePaisa,
          subtotalPaisa: totalPaisa,
        },
      ],
    };
  }

  if (params.method === 'ALL_UNITS') {
    const matched =
      active.find((s) => params.units >= s.minUnits && (s.maxUnits === null || params.units <= s.maxUnits)) ||
      active[active.length - 1];
    const totalPaisa = params.units * matched.unitPricePaisa;
    return {
      units: params.units,
      method: 'ALL_UNITS',
      totalPaisa,
      effectiveUnitPaisa: matched.unitPricePaisa,
      breakdown: [
        {
          slabId: matched.id,
          unitsInSlab: params.units,
          unitPricePaisa: matched.unitPricePaisa,
          subtotalPaisa: totalPaisa,
        },
      ],
    };
  }

  // GRADUATED: marginal band-by-band pricing
  const breakdown: VolumeSlabCalculationResult['breakdown'] = [];
  let remaining = params.units;
  let totalPaisa = 0;

  for (const slab of active) {
    if (remaining <= 0) break;
    const bandCapacity = slab.maxUnits === null ? remaining : slab.maxUnits - slab.minUnits + 1;
    const unitsInSlab = Math.min(remaining, bandCapacity);
    if (unitsInSlab > 0) {
      const subtotalPaisa = unitsInSlab * slab.unitPricePaisa;
      breakdown.push({
        slabId: slab.id,
        unitsInSlab,
        unitPricePaisa: slab.unitPricePaisa,
        subtotalPaisa,
      });
      totalPaisa += subtotalPaisa;
      remaining -= unitsInSlab;
    }
  }
  if (remaining > 0) {
    const fallbackRate = active[active.length - 1].unitPricePaisa;
    const subtotalPaisa = remaining * fallbackRate;
    breakdown.push({
      slabId: active[active.length - 1].id,
      unitsInSlab: remaining,
      unitPricePaisa: fallbackRate,
      subtotalPaisa,
    });
    totalPaisa += subtotalPaisa;
  }

  return {
    units: params.units,
    method: 'GRADUATED',
    totalPaisa,
    effectiveUnitPaisa: Math.floor(totalPaisa / params.units),
    breakdown,
  };
}

// ============================================================================
// 3. Mid-Cycle Pro-Rata & Immutable Credit Notes
// ============================================================================

export interface ProrataPreviewResult {
  fullPeriodPaisa: number;
  totalCycleDays: number;
  usedDays: number;
  remainingDays: number;
  proratedChargePaisa: number;
  unusedCreditPaisa: number;
  roundingMode: ProrataRoundingMode;
}

const MS_PER_DAY = 86_400_000;

export function previewMidCycleProrata(input: {
  fullPeriodPaisa: number;
  cycleStartIso: string;
  cycleEndIso: string;
  changeAtIso: string;
  roundingMode?: ProrataRoundingMode;
}): ProrataPreviewResult {
  assertNonNegativePaisa(input.fullPeriodPaisa, 'fullPeriodPaisa');
  const startMs = Date.parse(input.cycleStartIso);
  const endMs = Date.parse(input.cycleEndIso);
  const changeMs = Date.parse(input.changeAtIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || !Number.isFinite(changeMs) || endMs <= startMs) {
    throw Object.assign(new Error('INVALID_CYCLE_DATES'), { statusCode: 400 });
  }
  const totalCycleDays = Math.max(1, Math.round((endMs - startMs) / MS_PER_DAY));
  const clampedChangeMs = Math.min(Math.max(changeMs, startMs), endMs);
  const usedDays = Math.max(0, Math.min(totalCycleDays, Math.floor((clampedChangeMs - startMs) / MS_PER_DAY)));
  const remainingDays = totalCycleDays - usedDays;
  const roundingMode = input.roundingMode || 'HALF_UP';

  const numerator = input.fullPeriodPaisa * remainingDays;
  const proratedChargePaisa =
    roundingMode === 'FLOOR'
      ? Math.floor(numerator / totalCycleDays)
      : Math.floor((numerator + Math.floor(totalCycleDays / 2)) / totalCycleDays);

  return {
    fullPeriodPaisa: input.fullPeriodPaisa,
    totalCycleDays,
    usedDays,
    remainingDays,
    proratedChargePaisa,
    unusedCreditPaisa: proratedChargePaisa,
    roundingMode,
  };
}

export function issueSubscriptionCreditNote(
  tenantId: string,
  input: {
    resourceSubscriptionId: string;
    reason: string;
    amountPaisa: number;
    periodStart: string;
    periodEnd: string;
    actorId: string;
  }
): CreditNote {
  assertNonNegativePaisa(input.amountPaisa, 'amountPaisa');
  const state = getTenantBranchSubscriptionState(tenantId);
  const seq = String(state.creditNotes.length + 1).padStart(4, '0');
  const ym = new Date().toISOString().slice(0, 7).replace('-', '');
  const cn: CreditNote = {
    id: `cn_${crypto.randomUUID().slice(0, 10)}`,
    tenantId,
    creditNoteNumber: `CN-${ym}-${seq}`,
    resourceSubscriptionId: input.resourceSubscriptionId,
    reason: input.reason,
    amountPaisa: input.amountPaisa,
    currency: 'PKR',
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    status: 'ISSUED',
    createdBy: input.actorId,
    createdAt: new Date().toISOString(),
  };
  state.creditNotes.push(cn);
  appendLifecycleEvent(state, {
    resourceType: 'CREDIT_NOTE',
    resourceId: cn.id,
    eventType: 'CREDIT_NOTE_ISSUED',
    actorId: input.actorId,
    payload: {
      creditNoteNumber: cn.creditNoteNumber,
      amountPaisa: cn.amountPaisa,
      reason: cn.reason,
    },
  });
  persistState(tenantId, state);
  return cn;
}

// ============================================================================
// 4. Overdue Soft Degradation & Mid-Shift POS Continuity Invariant
// ============================================================================

export function setTenantOverdueDays(tenantId: string, overdueDays: number, actorId: string): OverdueBillingPosture {
  if (!Number.isSafeInteger(overdueDays) || overdueDays < 0) {
    throw Object.assign(new Error('INVALID_OVERDUE_DAYS'), { statusCode: 400 });
  }
  const state = getTenantBranchSubscriptionState(tenantId);
  state.overdueDays = overdueDays;
  appendLifecycleEvent(state, {
    resourceType: 'SUBSCRIPTION',
    resourceId: tenantId,
    eventType: overdueDays > state.policy.gracePeriodDays ? 'OVERDUE_DEGRADED' : 'OVERDUE_CLEARED',
    actorId,
    payload: { overdueDays },
  });
  persistState(tenantId, state);
  return evaluateOverdueBillingPosture(tenantId, { activeShiftOpen: false, isOffline: false });
}

export function evaluateOverdueBillingPosture(
  tenantId: string,
  ctx: { activeShiftOpen: boolean; isOffline: boolean }
): OverdueBillingPosture {
  const state = getTenantBranchSubscriptionState(tenantId);
  const d = state.overdueDays;
  const grace = state.policy.gracePeriodDays;

  if (d === 0) {
    return {
      tenantId,
      overdueDays: 0,
      posture: 'NORMAL',
      canCreateNewBranch: true,
      canRegisterNewTerminal: true,
      canActivateNewPaidAddons: true,
      posCheckoutAllowed: true,
      offlineContinuityAllowed: true,
      midShiftLockForbidden: true,
      activeShiftOpen: ctx.activeShiftOpen,
      isOffline: ctx.isOffline,
      bannerMessage: null,
    };
  }

  if (d <= grace) {
    return {
      tenantId,
      overdueDays: d,
      posture: 'GRACE_WARNING',
      canCreateNewBranch: true,
      canRegisterNewTerminal: true,
      canActivateNewPaidAddons: true,
      posCheckoutAllowed: true,
      offlineContinuityAllowed: true,
      midShiftLockForbidden: true,
      activeShiftOpen: ctx.activeShiftOpen,
      isOffline: ctx.isOffline,
      bannerMessage: `Invoice is ${d} day(s) overdue (within ${grace}-day grace window). Active POS shifts remain uninterrupted.`,
    };
  }

  // Soft degradation: block net-new branch/terminal/add-on expansion,
  // NEVER interrupt POS checkout mid-shift or offline continuity!
  return {
    tenantId,
    overdueDays: d,
    posture: 'SOFT_DEGRADED',
    canCreateNewBranch: false,
    canRegisterNewTerminal: false,
    canActivateNewPaidAddons: false,
    posCheckoutAllowed: true,
    offlineContinuityAllowed: true,
    midShiftLockForbidden: true,
    activeShiftOpen: ctx.activeShiftOpen,
    isOffline: ctx.isOffline,
    bannerMessage: `Account is ${d} day(s) overdue. New branch and terminal provisioning are paused until payment clears. Active POS checkout and offline continuity remain enabled.`,
  };
}

// ============================================================================
// 5. Atomic Limit Reservation, Branch Quote, Provision, Modules & Hibernation
// ============================================================================

export function reserveResourceLimit(
  tenantId: string,
  input: {
    resourceType: 'BRANCH' | 'TERMINAL';
    idempotencyKey: string;
    ttlSeconds?: number;
  }
): { reservation: LimitReservation; replayed: boolean } {
  const state = getTenantBranchSubscriptionState(tenantId);
  const nowMs = Date.now();

  // Expire stale reservations
  for (const r of state.reservations) {
    if (r.status === 'RESERVED' && Date.parse(r.expiresAt) <= nowMs) {
      r.status = 'EXPIRED';
    }
  }

  const existing = state.reservations.find(
    (r) => r.resourceType === input.resourceType && r.idempotencyKey === input.idempotencyKey
  );
  if (existing) {
    return { reservation: existing, replayed: true };
  }

  // Check overdue soft degradation before allowing new branch/terminal reservation
  const posture = evaluateOverdueBillingPosture(tenantId, { activeShiftOpen: false, isOffline: false });
  if (input.resourceType === 'BRANCH' && !posture.canCreateNewBranch) {
    throw Object.assign(new Error('OVERDUE_SOFT_DEGRADATION_BLOCKS_NEW_BRANCH'), { statusCode: 402 });
  }
  if (input.resourceType === 'TERMINAL' && !posture.canRegisterNewTerminal) {
    throw Object.assign(new Error('OVERDUE_SOFT_DEGRADATION_BLOCKS_NEW_TERMINAL'), { statusCode: 402 });
  }

  const lockKey = `${tenantId}:${input.resourceType}`;
  const inFlight = activeReservationCounts.get(lockKey) || 0;
  const activeReservations = state.reservations.filter(
    (r) => r.resourceType === input.resourceType && r.status === 'RESERVED'
  ).length;

  const currentCount =
    input.resourceType === 'BRANCH'
      ? state.branchSubscriptions.filter((b) => b.status !== 'CLOSED').length
      : state.terminals.filter((t) => t.status === 'ACTIVE').length;

  const hardLimit =
    input.resourceType === 'BRANCH'
      ? state.policy.maxBranchesHardLimit
      : state.policy.maxTerminalsHardLimit;

  if (currentCount + activeReservations + inFlight >= hardLimit) {
    throw Object.assign(new Error('LIMIT_EXCEEDED'), {
      statusCode: 409,
      details: { resourceType: input.resourceType, currentCount, activeReservations, hardLimit },
    });
  }

  activeReservationCounts.set(lockKey, inFlight + 1);
  try {
    const ttlMs = Math.max(5_000, (input.ttlSeconds || 60) * 1000);
    const res: LimitReservation = {
      id: `lres_${crypto.randomUUID().slice(0, 10)}`,
      tenantId,
      resourceType: input.resourceType,
      idempotencyKey: input.idempotencyKey,
      status: 'RESERVED',
      expiresAt: new Date(nowMs + ttlMs).toISOString(),
      createdAt: new Date(nowMs).toISOString(),
    };
    state.reservations.push(res);
    persistState(tenantId, state);
    return { reservation: res, replayed: false };
  } finally {
    const next = Math.max(0, (activeReservationCounts.get(lockKey) || 1) - 1);
    if (next === 0) activeReservationCounts.delete(lockKey);
    else activeReservationCounts.set(lockKey, next);
  }
}

export function quoteBranchProvision(
  tenantId: string,
  input: {
    archetypeCode: BranchArchetypeCode;
    isFranchiseOutlet: boolean;
    pricingMethod?: VolumePricingMethod;
  }
): {
  chargeCategory: BranchChargeCategory;
  monthlyRatePaisa: number;
  duplicateFeePrevented: boolean;
  archetype: BranchArchetypeConfig;
  slabSummary: VolumeSlabCalculationResult | null;
} {
  const state = getTenantBranchSubscriptionState(tenantId);
  const archetype = state.archetypes.find((a) => a.archetypeCode === input.archetypeCode);
  if (!archetype) {
    throw Object.assign(new Error('ARCHETYPE_NOT_FOUND'), { statusCode: 404 });
  }

  const activeBranches = state.branchSubscriptions.filter((b) => b.status !== 'CLOSED');

  // Mutually exclusive charge categories: Franchise Outlet NEVER incurs Extra Branch fee too
  if (input.isFranchiseOutlet) {
    const franchiseRate = getActiveRatePaisa(state, 'FRANCHISE_OUTLET');
    return {
      chargeCategory: 'FRANCHISE_OUTLET',
      monthlyRatePaisa: franchiseRate,
      duplicateFeePrevented: true,
      archetype,
      slabSummary: null,
    };
  }

  const companyBranchesCount = activeBranches.filter(
    (b) => b.chargeCategory === 'INCLUDED_BRANCH' || b.chargeCategory === 'EXTRA_BRANCH'
  ).length;

  if (companyBranchesCount < state.policy.includedBranches) {
    return {
      chargeCategory: 'INCLUDED_BRANCH',
      monthlyRatePaisa: 0,
      duplicateFeePrevented: true,
      archetype,
      slabSummary: null,
    };
  }

  const nextExtraBranchIndex = companyBranchesCount - state.policy.includedBranches + 1;
  const branchSlabs = state.volumeSlabs.filter((s) => s.resourceCategory === 'EXTRA_BRANCH' && s.active);
  const method = input.pricingMethod || branchSlabs[0]?.pricingMethod || 'GRADUATED';
  const fallbackRate = Math.min(archetype.monthlyBasePaisa, getActiveRatePaisa(state, 'EXTRA_BRANCH'));
  const slabCalc = calculateVolumeSlabTotal({
    units: nextExtraBranchIndex,
    slabs: branchSlabs,
    method,
    fallbackUnitPricePaisa: fallbackRate,
  });

  // For non-DINE_IN archetypes with lower base price, honor archetype discount when lower than slab unit
  const marginalRate =
    nextExtraBranchIndex === 1
      ? Math.min(archetype.monthlyBasePaisa, slabCalc.effectiveUnitPaisa)
      : Math.min(archetype.monthlyBasePaisa, slabCalc.breakdown[slabCalc.breakdown.length - 1]?.unitPricePaisa ?? fallbackRate);

  return {
    chargeCategory: 'EXTRA_BRANCH',
    monthlyRatePaisa: marginalRate,
    duplicateFeePrevented: true,
    archetype,
    slabSummary: slabCalc,
  };
}

export function provisionBranchSubscription(
  tenantId: string,
  input: {
    branchId: string;
    branchName: string;
    archetypeCode: BranchArchetypeCode;
    isFranchiseOutlet: boolean;
    idempotencyKey: string;
    actorId: string;
    cycleStartIso?: string;
    cycleEndIso?: string;
  }
): {
  subscription: BranchResourceSubscription;
  activatedModules: BranchModuleActivation[];
  reservationId: string;
  replayed: boolean;
} {
  const state = getTenantBranchSubscriptionState(tenantId);
  const existingBranch = state.branchSubscriptions.find((b) => b.branchId === input.branchId);
  if (existingBranch) {
    const mods = state.branchModules.filter((m) => m.branchId === input.branchId);
    const res = state.reservations.find((r) => r.idempotencyKey === input.idempotencyKey);
    return {
      subscription: existingBranch,
      activatedModules: mods,
      reservationId: res?.id || 'existing',
      replayed: true,
    };
  }

  const { reservation } = reserveResourceLimit(tenantId, {
    resourceType: 'BRANCH',
    idempotencyKey: input.idempotencyKey,
  });

  const quote = quoteBranchProvision(tenantId, {
    archetypeCode: input.archetypeCode,
    isFranchiseOutlet: input.isFranchiseOutlet,
  });

  const nowIso = new Date().toISOString();
  const cycleStart = input.cycleStartIso || nowIso;
  const cycleEnd = input.cycleEndIso || new Date(Date.parse(cycleStart) + 30 * MS_PER_DAY).toISOString();

  const sub: BranchResourceSubscription = {
    id: `bsub_${crypto.randomUUID().slice(0, 10)}`,
    tenantId,
    resourceType: 'BRANCH',
    branchId: input.branchId,
    branchName: input.branchName,
    archetypeCode: input.archetypeCode,
    chargeCategory: quote.chargeCategory,
    status: 'ACTIVE',
    monthlyRatePaisa: quote.monthlyRatePaisa,
    currency: 'PKR',
    cycleStart,
    cycleEnd,
    hibernateScheduledAt: null,
    hibernatedAt: null,
    resumedAt: null,
    preHibernateModules: [],
    retainedRecordsCount: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const latestState = getTenantBranchSubscriptionState(tenantId);
  latestState.branchSubscriptions.push(sub);

  const activatedModules: BranchModuleActivation[] = quote.archetype.defaultModules.map((moduleKey) => ({
    tenantId,
    branchId: input.branchId,
    moduleKey,
    status: 'ACTIVE',
    monthlyPricePaisa: 0,
    dataRetained: true,
    activatedAt: nowIso,
    disabledAt: null,
    updatedBy: input.actorId,
    updatedAt: nowIso,
  }));
  latestState.branchModules.push(...activatedModules);

  const resRecord = latestState.reservations.find((r) => r.id === reservation.id);
  if (resRecord) resRecord.status = 'COMMITTED';

  appendLifecycleEvent(latestState, {
    resourceType: 'BRANCH',
    resourceId: input.branchId,
    eventType: 'PROVISIONED',
    actorId: input.actorId,
    payload: {
      archetypeCode: input.archetypeCode,
      chargeCategory: quote.chargeCategory,
      monthlyRatePaisa: quote.monthlyRatePaisa,
      defaultModules: quote.archetype.defaultModules,
    },
  });

  persistState(tenantId, latestState);
  return { subscription: sub, activatedModules, reservationId: reservation.id, replayed: false };
}

export function setBranchModuleActivation(
  tenantId: string,
  input: {
    branchId: string;
    moduleKey: string;
    enabled: boolean;
    monthlyPricePaisa?: number;
    actorId: string;
    changeAtIso?: string;
  }
): {
  module: BranchModuleActivation;
  prorata: ProrataPreviewResult | null;
} {
  const state = getTenantBranchSubscriptionState(tenantId);
  const sub = state.branchSubscriptions.find((b) => b.branchId === input.branchId);
  if (!sub) {
    throw Object.assign(new Error('BRANCH_SUBSCRIPTION_NOT_FOUND'), { statusCode: 404 });
  }
  if (input.enabled && (input.monthlyPricePaisa || 0) > 0) {
    const posture = evaluateOverdueBillingPosture(tenantId, { activeShiftOpen: false, isOffline: false });
    if (!posture.canActivateNewPaidAddons) {
      throw Object.assign(new Error('OVERDUE_SOFT_DEGRADATION_BLOCKS_PAID_ADDON'), { statusCode: 402 });
    }
  }

  const nowIso = input.changeAtIso || new Date().toISOString();
  const pricePaisa = input.monthlyPricePaisa ?? 0;
  assertNonNegativePaisa(pricePaisa, 'monthlyPricePaisa');

  let mod = state.branchModules.find(
    (m) => m.tenantId === tenantId && m.branchId === input.branchId && m.moduleKey === input.moduleKey
  );
  if (!mod) {
    mod = {
      tenantId,
      branchId: input.branchId,
      moduleKey: input.moduleKey,
      status: input.enabled ? 'ACTIVE' : 'DISABLED',
      monthlyPricePaisa: pricePaisa,
      dataRetained: true,
      activatedAt: input.enabled ? nowIso : null,
      disabledAt: input.enabled ? null : nowIso,
      updatedBy: input.actorId,
      updatedAt: nowIso,
    };
    state.branchModules.push(mod);
  } else {
    mod.status = input.enabled ? 'ACTIVE' : 'DISABLED';
    mod.monthlyPricePaisa = pricePaisa;
    mod.dataRetained = true;
    if (input.enabled) {
      mod.activatedAt = nowIso;
      mod.disabledAt = null;
    } else {
      mod.disabledAt = nowIso;
    }
    mod.updatedBy = input.actorId;
    mod.updatedAt = nowIso;
  }

  const prorata =
    pricePaisa > 0
      ? previewMidCycleProrata({
          fullPeriodPaisa: pricePaisa,
          cycleStartIso: sub.cycleStart,
          cycleEndIso: sub.cycleEnd,
          changeAtIso: nowIso,
          roundingMode: state.policy.prorataRoundingMode,
        })
      : null;

  appendLifecycleEvent(state, {
    resourceType: 'BRANCH',
    resourceId: input.branchId,
    eventType: input.enabled ? 'MODULE_ACTIVATED' : 'MODULE_DISABLED',
    actorId: input.actorId,
    payload: {
      moduleKey: input.moduleKey,
      monthlyPricePaisa: pricePaisa,
      dataRetained: true,
      prorataChargePaisa: prorata?.proratedChargePaisa ?? 0,
    },
  });

  persistState(tenantId, state);
  return { module: mod, prorata };
}

export function hibernateBranchSubscription(
  tenantId: string,
  input: {
    branchId: string;
    actorId: string;
    effectiveAtIso?: string;
    reason?: string;
  }
): {
  subscription: BranchResourceSubscription;
  creditNote: CreditNote | null;
  prorata: ProrataPreviewResult | null;
} {
  const state = getTenantBranchSubscriptionState(tenantId);
  const sub = state.branchSubscriptions.find((b) => b.branchId === input.branchId);
  if (!sub) {
    throw Object.assign(new Error('BRANCH_SUBSCRIPTION_NOT_FOUND'), { statusCode: 404 });
  }
  if (sub.status === 'HIBERNATED') {
    return { subscription: sub, creditNote: null, prorata: null };
  }

  const nowIso = new Date().toISOString();
  const effectiveIso = input.effectiveAtIso || nowIso;
  const isFuture = Date.parse(effectiveIso) > Date.parse(nowIso) + 60_000;

  if (isFuture) {
    sub.status = 'HIBERNATION_SCHEDULED';
    sub.hibernateScheduledAt = effectiveIso;
    sub.updatedAt = nowIso;
    appendLifecycleEvent(state, {
      resourceType: 'BRANCH',
      resourceId: input.branchId,
      eventType: 'HIBERNATE_SCHEDULED',
      actorId: input.actorId,
      payload: { effectiveAtIso: effectiveIso, reason: input.reason || 'Seasonal hibernation' },
    });
    persistState(tenantId, state);
    return { subscription: sub, creditNote: null, prorata: null };
  }

  const archetype = state.archetypes.find((a) => a.archetypeCode === sub.archetypeCode);
  const hibernateFee = archetype?.hibernateMonthlyPaisa ?? getActiveRatePaisa(state, 'HIBERNATION_FEE');
  const activeRateBefore = sub.monthlyRatePaisa;

  // Snapshot active modules so resume restores them losslessly
  const activeMods = state.branchModules.filter((m) => m.branchId === input.branchId && m.status === 'ACTIVE');
  sub.preHibernateModules = activeMods.map((m) => m.moduleKey);
  for (const m of activeMods) {
    m.status = 'HIBERNATED';
    m.dataRetained = true;
    m.updatedBy = input.actorId;
    m.updatedAt = effectiveIso;
  }

  let prorata: ProrataPreviewResult | null = null;
  let creditNote: CreditNote | null = null;
  const reducibleDelta = Math.max(0, activeRateBefore - hibernateFee);
  if (reducibleDelta > 0) {
    prorata = previewMidCycleProrata({
      fullPeriodPaisa: reducibleDelta,
      cycleStartIso: sub.cycleStart,
      cycleEndIso: sub.cycleEnd,
      changeAtIso: effectiveIso,
      roundingMode: state.policy.prorataRoundingMode,
    });
    if (prorata.unusedCreditPaisa > 0) {
      creditNote = issueSubscriptionCreditNote(tenantId, {
        resourceSubscriptionId: sub.id,
        reason: input.reason || `Seasonal hibernation mid-cycle credit (${sub.branchName})`,
        amountPaisa: prorata.unusedCreditPaisa,
        periodStart: effectiveIso,
        periodEnd: sub.cycleEnd,
        actorId: input.actorId,
      });
    }
  }

  const latest = getTenantBranchSubscriptionState(tenantId);
  const targetSub = latest.branchSubscriptions.find((b) => b.branchId === input.branchId)!;
  targetSub.status = 'HIBERNATED';
  targetSub.chargeCategory = 'HIBERNATED_BRANCH';
  targetSub.monthlyRatePaisa = hibernateFee;
  targetSub.hibernatedAt = effectiveIso;
  targetSub.hibernateScheduledAt = null;
  targetSub.updatedAt = nowIso;

  appendLifecycleEvent(latest, {
    resourceType: 'BRANCH',
    resourceId: input.branchId,
    eventType: 'HIBERNATED',
    actorId: input.actorId,
    payload: {
      previousRatePaisa: activeRateBefore,
      hibernateFeePaisa: hibernateFee,
      creditNoteId: creditNote?.id || null,
      preservedModules: targetSub.preHibernateModules,
    },
  });
  persistState(tenantId, latest);
  return { subscription: targetSub, creditNote, prorata };
}

export function resumeHibernatedBranch(
  tenantId: string,
  input: {
    branchId: string;
    isFranchiseOutlet?: boolean;
    actorId: string;
    resumeAtIso?: string;
  }
): {
  subscription: BranchResourceSubscription;
  restoredModules: string[];
  prorataResumeCharge: ProrataPreviewResult | null;
} {
  const state = getTenantBranchSubscriptionState(tenantId);
  const sub = state.branchSubscriptions.find((b) => b.branchId === input.branchId);
  if (!sub) {
    throw Object.assign(new Error('BRANCH_SUBSCRIPTION_NOT_FOUND'), { statusCode: 404 });
  }
  const nowIso = input.resumeAtIso || new Date().toISOString();
  const hibernateFeeBefore = sub.monthlyRatePaisa;

  const quote = quoteBranchProvision(tenantId, {
    archetypeCode: sub.archetypeCode,
    isFranchiseOutlet: Boolean(input.isFranchiseOutlet),
  });

  sub.status = 'ACTIVE';
  sub.chargeCategory = quote.chargeCategory;
  sub.monthlyRatePaisa = quote.monthlyRatePaisa;
  sub.resumedAt = nowIso;
  sub.updatedAt = nowIso;

  const restoredModules: string[] = [];
  for (const m of state.branchModules) {
    if (m.branchId === input.branchId && (m.status === 'HIBERNATED' || sub.preHibernateModules.includes(m.moduleKey))) {
      m.status = 'ACTIVE';
      m.dataRetained = true;
      m.updatedBy = input.actorId;
      m.updatedAt = nowIso;
      restoredModules.push(m.moduleKey);
    }
  }

  const incrementalDelta = Math.max(0, sub.monthlyRatePaisa - hibernateFeeBefore);
  const prorataResumeCharge =
    incrementalDelta > 0
      ? previewMidCycleProrata({
          fullPeriodPaisa: incrementalDelta,
          cycleStartIso: sub.cycleStart,
          cycleEndIso: sub.cycleEnd,
          changeAtIso: nowIso,
          roundingMode: state.policy.prorataRoundingMode,
        })
      : null;

  appendLifecycleEvent(state, {
    resourceType: 'BRANCH',
    resourceId: input.branchId,
    eventType: 'RESUMED',
    actorId: input.actorId,
    payload: {
      restoredModules,
      newMonthlyRatePaisa: sub.monthlyRatePaisa,
      prorataResumeChargePaisa: prorataResumeCharge?.proratedChargePaisa ?? 0,
    },
  });
  persistState(tenantId, state);
  return { subscription: sub, restoredModules, prorataResumeCharge };
}

// ============================================================================
// 6. Terminal Registry, Volume Waiver & Reassignment
// ============================================================================

export function registerTerminalDevice(
  tenantId: string,
  input: {
    deviceFingerprint: string;
    terminalName: string;
    deviceRole: DeviceRole;
    branchId: string;
    idempotencyKey: string;
    actorId: string;
  }
): {
  terminal: TerminalDeviceAssignment;
  replayed: boolean;
} {
  const state = getTenantBranchSubscriptionState(tenantId);
  const existing = state.terminals.find((t) => t.deviceFingerprint === input.deviceFingerprint);
  if (existing) {
    return { terminal: existing, replayed: true };
  }

  const branchSub = state.branchSubscriptions.find((b) => b.branchId === input.branchId);
  if (!branchSub) {
    throw Object.assign(new Error('BRANCH_SUBSCRIPTION_NOT_FOUND'), { statusCode: 404 });
  }

  const { reservation } = reserveResourceLimit(tenantId, {
    resourceType: 'TERMINAL',
    idempotencyKey: input.idempotencyKey,
  });

  const latest = getTenantBranchSubscriptionState(tenantId);
  const archetype = latest.archetypes.find((a) => a.archetypeCode === branchSub.archetypeCode);
  const includedForBranch = archetype?.includedTerminals ?? 1;
  const activeOnBranch = latest.terminals.filter(
    (t) => t.branchId === input.branchId && t.status === 'ACTIVE'
  ).length;
  const activeBranchesCount = latest.branchSubscriptions.filter((b) => b.status === 'ACTIVE').length;

  let chargeCategory: TerminalChargeCategory;
  let feeWaived = false;
  let waiverReason: string | null = null;
  let monthlyFeePaisa = 0;

  if (activeOnBranch < includedForBranch) {
    chargeCategory = 'INCLUDED_TERMINAL';
    feeWaived = false;
    monthlyFeePaisa = 0;
  } else if (activeBranchesCount >= latest.policy.terminalWaiverMinActiveBranches) {
    chargeCategory = 'WAIVED_TERMINAL';
    feeWaived = true;
    waiverReason = `Volume waiver: ${activeBranchesCount} active branches (threshold ${latest.policy.terminalWaiverMinActiveBranches})`;
    monthlyFeePaisa = 0;
  } else {
    chargeCategory = 'EXTRA_TERMINAL';
    feeWaived = false;
    monthlyFeePaisa = getActiveRatePaisa(latest, 'TERMINAL_DEVICE');
  }

  const nowIso = new Date().toISOString();
  const terminal: TerminalDeviceAssignment = {
    id: `term_${crypto.randomUUID().slice(0, 10)}`,
    tenantId,
    deviceFingerprint: input.deviceFingerprint,
    terminalName: input.terminalName,
    deviceRole: input.deviceRole,
    branchId: input.branchId,
    chargeCategory,
    status: 'ACTIVE',
    feeWaived,
    waiverReason,
    monthlyFeePaisa,
    assignedAt: nowIso,
    reassignedAt: null,
    updatedAt: nowIso,
  };
  latest.terminals.push(terminal);

  const resRec = latest.reservations.find((r) => r.id === reservation.id);
  if (resRec) resRec.status = 'COMMITTED';

  appendLifecycleEvent(latest, {
    resourceType: 'TERMINAL',
    resourceId: terminal.id,
    eventType: 'TERMINAL_REGISTERED',
    actorId: input.actorId,
    payload: {
      branchId: input.branchId,
      deviceRole: input.deviceRole,
      chargeCategory,
      feeWaived,
      waiverReason,
      monthlyFeePaisa,
    },
  });
  persistState(tenantId, latest);
  return { terminal, replayed: false };
}

export function reassignTerminalDevice(
  tenantId: string,
  input: {
    deviceId: string;
    targetBranchId: string;
    actorId: string;
  }
): TerminalDeviceAssignment {
  const state = getTenantBranchSubscriptionState(tenantId);
  const terminal = state.terminals.find((t) => t.id === input.deviceId && t.status === 'ACTIVE');
  if (!terminal) {
    throw Object.assign(new Error('TERMINAL_NOT_FOUND'), { statusCode: 404 });
  }
  const targetBranch = state.branchSubscriptions.find((b) => b.branchId === input.targetBranchId && b.status !== 'CLOSED');
  if (!targetBranch) {
    throw Object.assign(new Error('TARGET_BRANCH_NOT_FOUND'), { statusCode: 404 });
  }
  const previousBranchId = terminal.branchId;
  const nowIso = new Date().toISOString();
  terminal.branchId = input.targetBranchId;
  terminal.reassignedAt = nowIso;
  terminal.updatedAt = nowIso;

  appendLifecycleEvent(state, {
    resourceType: 'TERMINAL',
    resourceId: terminal.id,
    eventType: 'TERMINAL_REASSIGNED',
    actorId: input.actorId,
    payload: {
      previousBranchId,
      targetBranchId: input.targetBranchId,
      duplicateFeeCreated: false,
    },
  });
  persistState(tenantId, state);
  return terminal;
}

export function getTenantUsageAndLimitsSummary(tenantId: string) {
  const state = getTenantBranchSubscriptionState(tenantId);
  const activeBranches = state.branchSubscriptions.filter((b) => b.status === 'ACTIVE').length;
  const hibernatedBranches = state.branchSubscriptions.filter((b) => b.status === 'HIBERNATED').length;
  const totalNonClosedBranches = state.branchSubscriptions.filter((b) => b.status !== 'CLOSED').length;
  const activeTerminals = state.terminals.filter((t) => t.status === 'ACTIVE').length;
  const waivedTerminals = state.terminals.filter((t) => t.status === 'ACTIVE' && t.feeWaived).length;
  const totalBranchMonthlyPaisa = state.branchSubscriptions
    .filter((b) => b.status !== 'CLOSED')
    .reduce((acc, b) => acc + b.monthlyRatePaisa, 0);
  const totalTerminalMonthlyPaisa = state.terminals
    .filter((t) => t.status === 'ACTIVE')
    .reduce((acc, t) => acc + t.monthlyFeePaisa, 0);

  return {
    tenantId,
    activeBranches,
    hibernatedBranches,
    totalNonClosedBranches,
    maxBranchesHardLimit: state.policy.maxBranchesHardLimit,
    activeTerminals,
    waivedTerminals,
    maxTerminalsHardLimit: state.policy.maxTerminalsHardLimit,
    terminalVolumeWaiverActive: activeBranches >= state.policy.terminalWaiverMinActiveBranches,
    terminalWaiverMinActiveBranches: state.policy.terminalWaiverMinActiveBranches,
    totalBranchMonthlyPaisa,
    totalTerminalMonthlyPaisa,
    totalMonthlyPaisa: totalBranchMonthlyPaisa + totalTerminalMonthlyPaisa,
    overduePosture: evaluateOverdueBillingPosture(tenantId, { activeShiftOpen: false, isOffline: false }),
  };
}
