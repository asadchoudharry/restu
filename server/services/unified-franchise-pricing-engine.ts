import crypto from 'node:crypto';
import type { MenuItem, PriceLevel } from '../../src/types/rektrs.ts';
import { DurableTenantStore } from './durable-module-store.ts';
import { resolveMenuItemBasePricePaisa } from './enterprise-ops.ts';
import {
  VALID_BUNDLE_ACK_STATUSES,
  validatePricingPolicyEnums,
  validatePricingRuleEnums,
  validatePromotionEnums,
  type TerminalBundleAckRecord,
} from './unified-pricing-sql-repo.ts';

// ---------------------------------------------------------------------------
// Types & Enums
// ---------------------------------------------------------------------------

export type PricingScopeType = 'HQ' | 'FRANCHISE' | 'BRANCH';

export type PricingChannel =
  | 'ALL'
  | 'DINE_IN'
  | 'TAKEAWAY'
  | 'DELIVERY'
  | 'ONLINE_DIRECT'
  | 'AGGREGATOR'
  | 'FOODPANDA'
  | 'VIP_LOUNGE';

export type PricingTargetType = 'ITEM' | 'VARIANT' | 'MODIFIER' | 'COMBO';

export type PricingOverrideMode =
  | 'INHERIT'
  | 'OVERRIDE'
  | 'PERCENT_ADJUST'
  | 'ABSOLUTE_ADJUST';

export type PricingRuleStatus =
  | 'ACTIVE'
  | 'PENDING_APPROVAL'
  | 'REJECTED'
  | 'EXPIRED';

export type TaxMode = 'TAX_EXCLUSIVE' | 'TAX_INCLUSIVE';

export type CurrencyRoundingRule =
  | 'NONE'
  | 'NEAREST_100'
  | 'NEAREST_500'
  | 'NEAREST_1000'
  | 'UP_100'
  | 'DOWN_100';

export type PromoStackingMode = 'EXCLUSIVE' | 'STACKABLE';
export type PromoScopeLevel = 'ITEM' | 'ORDER';
export type PromoDiscountType = 'PERCENT_BPS' | 'FIXED_PAISA';

export type PricingActorRole =
  | 'SUPER_ADMIN'
  | 'OWNER'
  | 'ADMIN'
  | 'HQ_PRICING_ADMIN'
  | 'FRANCHISE_MANAGER'
  | 'BRANCH_MANAGER'
  | 'CASHIER'
  | 'MANAGER';

export interface PricingActorContext {
  actorId: string;
  actorName: string;
  role: PricingActorRole | string;
  franchiseId?: string;
  branchId?: string;
  allowedBranchIds?: string[];
}

export interface BranchGuardrailConfig {
  minAdjustBps: number; // e.g., -1500 (-15%)
  maxAdjustBps: number; // e.g., +1500 (+15%)
  minPricePaisa?: number;
  maxPricePaisa?: number;
  allowOutOfBandWithApproval: boolean;
}

export interface UnifiedPricingPolicy {
  tenantId: string;
  currencyCode: string; // e.g., 'PKR', 'SAR', 'AED', 'GBP', 'KWD', 'BHD'
  minorUnitScale: number; // 100 for PKR/SAR/AED/GBP, 1000 for KWD/BHD
  taxMode: TaxMode;
  defaultTaxRateBps: number; // e.g., 1600 = 16.00%
  channelTaxRateBps: Partial<Record<PricingChannel, number>>;
  serviceChargeBps: number; // e.g., 500 = 5.00%
  serviceChargeChannels: PricingChannel[];
  serviceChargeTaxable: boolean;
  defaultDeliveryFeePaisa: number;
  freeDeliveryThresholdPaisa?: number;
  deliveryFeeTaxable: boolean;
  roundingRule: CurrencyRoundingRule;
  defaultGuardrails: BranchGuardrailConfig;
  branchGuardrails: Record<string, BranchGuardrailConfig>;
  offlineBundleTtlMinutes: number;
  updatedAt: string;
  updatedBy: string;
}

export interface UnifiedPricingRule {
  id: string;
  tenantId: string;
  scopeType: PricingScopeType;
  scopeId: string; // 'HQ' for HQ, franchiseId for FRANCHISE, branchId for BRANCH
  channel: PricingChannel;
  targetType: PricingTargetType;
  targetId: string; // menuItemId, variantId, modifierId, or comboId
  overrideMode: PricingOverrideMode;
  overridePricePaisa?: number;
  adjustBps?: number; // e.g., +1000 = +10%, -500 = -5%
  adjustPaisa?: number; // signed integer paisa
  effectiveFrom: string; // ISO-8601
  effectiveTo?: string; // ISO-8601
  priority: number;
  status: PricingRuleStatus;
  guardrailChecked: boolean;
  outOfBandReason?: string;
  requestedBy: string;
  requestedByRole: string;
  approvedBy?: string;
  approvedAt?: string;
  rejectedBy?: string;
  rejectedAt?: string;
  rejectionReason?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UnifiedPromotionRule {
  id: string;
  tenantId: string;
  name: string;
  code?: string; // optional promo code; if omitted, auto-applied when eligible
  scopeType: PricingScopeType;
  scopeId: string; // 'HQ' | franchiseId | branchId
  channel: PricingChannel;
  level: PromoScopeLevel;
  stackingMode: PromoStackingMode;
  discountType: PromoDiscountType;
  discountValue: number; // bps if PERCENT_BPS, paisa if FIXED_PAISA
  targetItemIds?: string[]; // for ITEM level; if empty/omitted applies to all items
  minOrderSubtotalPaisa?: number;
  maxDiscountPaisa?: number;
  effectiveFrom: string;
  effectiveTo?: string;
  priority: number;
  active: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface PriceResolutionStep {
  stage: 'LEGACY_BASE' | 'HQ' | 'FRANCHISE' | 'BRANCH';
  ruleId?: string;
  channel?: PricingChannel;
  overrideMode?: PricingOverrideMode;
  inputPricePaisa: number;
  outputPricePaisa: number;
  note: string;
}

export interface ResolvedModifierPrice {
  modifierId: string;
  label: string;
  catalogPricePaisa: number;
  resolvedPricePaisa: number;
  ruleId?: string;
}

export interface ResolvedItemPriceResult {
  menuItemId: string;
  variantId?: string;
  isCombo: boolean;
  channel: PricingChannel;
  atIso: string;
  legacyBasePricePaisa: number;
  resolvedBasePricePaisa: number;
  modifiersTotalPaisa: number;
  resolvedModifiers: ResolvedModifierPrice[];
  unitPricePaisa: number;
  appliedRuleIds: string[];
  resolutionTrace: PriceResolutionStep[];
}

export interface OrderPricingLineInput {
  item: MenuItem;
  qty: number;
  variantId?: string;
  variantBasePricePaisa?: number;
  isCombo?: boolean;
  comboId?: string;
  modifiers?: Array<{
    optionId?: string;
    label: string;
    pricePaisa?: number;
  }>;
  manualLineDiscountPaisa?: number;
}

export interface AppliedPromoSummary {
  promoId: string;
  name: string;
  code?: string;
  level: PromoScopeLevel;
  stackingMode: PromoStackingMode;
  discountPaisa: number;
  targetMenuItemId?: string;
}

export interface CalculatedOrderLine {
  menuItemId: string;
  name: string;
  qty: number;
  variantId?: string;
  unitPricePaisa: number;
  modifiersTotalPaisa: number;
  resolvedModifiers: ResolvedModifierPrice[];
  lineGrossPaisa: number;
  itemPromoDiscountPaisa: number;
  manualLineDiscountPaisa: number;
  lineNetPaisa: number;
  appliedRuleIds: string[];
  resolutionTrace: PriceResolutionStep[];
}

export interface OrderGlPostingSummary {
  grossSalesPaisa: number;
  itemDiscountsPaisa: number;
  orderDiscountsPaisa: number;
  totalDiscountsPaisa: number;
  netSalesExTaxPaisa: number;
  serviceChargePaisa: number;
  deliveryFeePaisa: number;
  taxLiabilityPaisa: number;
  roundingAdjustmentPaisa: number;
  grandTotalPaisa: number;
  balanced: boolean;
}

export interface CalculatedOrderPricing {
  tenantId: string;
  franchiseId?: string;
  branchId?: string;
  branchName: string;
  channel: PricingChannel;
  atIso: string;
  currencyCode: string;
  taxMode: TaxMode;
  taxRateBps: number;
  serviceChargeBps: number;
  roundingRule: CurrencyRoundingRule;
  lines: CalculatedOrderLine[];
  grossSubtotalPaisa: number;
  itemDiscountsPaisa: number;
  orderDiscountsPaisa: number;
  totalDiscountsPaisa: number;
  netSubtotalPaisa: number;
  serviceChargePaisa: number;
  deliveryFeePaisa: number;
  taxableBasePaisa: number;
  taxPaisa: number;
  preRoundingTotalPaisa: number;
  roundingAdjustmentPaisa: number;
  grandTotalPaisa: number;
  appliedPromos: AppliedPromoSummary[];
  glSummary: OrderGlPostingSummary;
}

export interface OrderPriceSnapshot {
  snapshotId: string;
  tenantId: string;
  orderId: string;
  invoiceNumber?: string;
  branchId?: string;
  franchiseId?: string;
  channel: PricingChannel;
  pricedAt: string;
  frozenAt: string;
  frozenBy: string;
  policyVersion: string;
  snapshotHash: string;
  pricing: CalculatedOrderPricing;
}

export interface UnifiedPricingAuditEntry {
  id: string;
  tenantId: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  action:
    | 'POLICY_UPDATED'
    | 'GUARDRAIL_UPDATED'
    | 'RULE_CREATED'
    | 'RULE_UPDATED'
    | 'RULE_PENDING_APPROVAL'
    | 'RULE_APPROVED'
    | 'RULE_REJECTED'
    | 'PROMO_UPSERTED'
    | 'SNAPSHOT_FROZEN';
  entityType: 'POLICY' | 'GUARDRAIL' | 'RULE' | 'PROMO' | 'SNAPSHOT';
  entityId: string;
  scopeType?: PricingScopeType;
  scopeId?: string;
  before?: unknown;
  after?: unknown;
  reason?: string;
  createdAt: string;
}

export interface OfflineLanPriceBookBundle {
  bundleVersion: number;
  tenantId: string;
  branchId: string;
  franchiseId?: string;
  generatedAt: string;
  expiresAt: string;
  policy: UnifiedPricingPolicy;
  currencyCode: string;
  fiscalTaxConfigured: boolean;
  fiscalTaxRateBps: number;
  rules: UnifiedPricingRule[];
  promotions: UnifiedPromotionRule[];
  signatureSha256: string;
  checksumSha256: string;
}

export interface TenantUnifiedPricingState {
  version: number;
  policy: UnifiedPricingPolicy;
  rules: UnifiedPricingRule[];
  promotions: UnifiedPromotionRule[];
  snapshots: Record<string, OrderPriceSnapshot>; // keyed by orderId
  auditLog: UnifiedPricingAuditEntry[];
  terminalBundleAcks?: Record<string, TerminalBundleAckRecord>; // keyed by `${branchId}:${terminalId}`
}

// ---------------------------------------------------------------------------
// Store & Defaults
// ---------------------------------------------------------------------------

const HQ_ROLES = new Set(['PLATFORM_ADMIN', 'SUPER_ADMIN', 'OWNER', 'ADMIN', 'HQ_PRICING_ADMIN']);

function defaultPolicy(tenantId: string): UnifiedPricingPolicy {
  return {
    tenantId,
    currencyCode: 'PKR',
    minorUnitScale: 100,
    taxMode: 'TAX_EXCLUSIVE',
    defaultTaxRateBps: 0, // No fiscal plugin configured = tax 0; rate comes from tenant fiscal settings
    channelTaxRateBps: {},
    serviceChargeBps: 0,
    serviceChargeChannels: ['DINE_IN', 'VIP_LOUNGE'],
    serviceChargeTaxable: false,
    defaultDeliveryFeePaisa: 0,
    freeDeliveryThresholdPaisa: undefined,
    deliveryFeeTaxable: false,
    roundingRule: 'NONE',
    defaultGuardrails: {
      minAdjustBps: -1500, // -15%
      maxAdjustBps: 1500, // +15%
      allowOutOfBandWithApproval: true,
    },
    branchGuardrails: {},
    offlineBundleTtlMinutes: 24 * 60, // 24 hours
    updatedAt: new Date().toISOString(),
    updatedBy: 'system',
  };
}

const tenantStore = new DurableTenantStore<TenantUnifiedPricingState>(
  'unified_franchise_pricing'
);

export function getTenantUnifiedPricingState(tenantId: string): TenantUnifiedPricingState {
  let state = tenantStore.get(tenantId);
  if (!state) {
    state = {
      version: 1,
      policy: defaultPolicy(tenantId),
      rules: [],
      promotions: [],
      snapshots: {},
      auditLog: [],
    };
    tenantStore.set(tenantId, state);
    state = tenantStore.get(tenantId)!;
  }
  return state;
}

export function __resetUnifiedPricingForTests(tenantId?: string): void {
  if (tenantId) {
    tenantStore.delete(tenantId);
  } else {
    tenantStore.clear();
  }
}

export function hasUnifiedPricingRules(tenantId: string): boolean {
  if (!tenantId) return false;
  const state = getTenantUnifiedPricingState(tenantId);
  return state.rules.some((r) => r.status === 'ACTIVE');
}

// ---------------------------------------------------------------------------
// Helpers: Hashing, Permission Scoping, Rounding, Time Windows
// ---------------------------------------------------------------------------

function clonePlain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function sha256Hex(payload: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function appendAudit(
  state: TenantUnifiedPricingState,
  tenantId: string,
  actor: PricingActorContext,
  entry: Omit<UnifiedPricingAuditEntry, 'id' | 'tenantId' | 'actorId' | 'actorName' | 'actorRole' | 'createdAt'>
): UnifiedPricingAuditEntry {
  const full: UnifiedPricingAuditEntry = {
    id: `paud-${crypto.randomUUID()}`,
    tenantId,
    actorId: actor.actorId || 'unknown',
    actorName: actor.actorName || 'Unknown',
    actorRole: String(actor.role || 'UNKNOWN'),
    ...entry,
    createdAt: new Date().toISOString(),
  };
  state.auditLog.push(full);
  return full;
}

export function isHqPricingRole(role: string): boolean {
  return HQ_ROLES.has(String(role || '').toUpperCase());
}

export function authorizeScopeMutation(
  actor: PricingActorContext,
  scopeType: PricingScopeType,
  scopeId: string
): { ok: true } | { ok: false; error: string; message: string } {
  const role = String(actor.role || '').toUpperCase();
  if (isHqPricingRole(role)) {
    return { ok: true };
  }
  if (role === 'FRANCHISE_MANAGER') {
    if (scopeType === 'HQ') {
      return {
        ok: false,
        error: 'FORBIDDEN_SCOPE',
        message: 'Franchise managers cannot modify HQ master price book rules.',
      };
    }
    if (scopeType === 'FRANCHISE') {
      if (!actor.franchiseId || actor.franchiseId !== scopeId) {
        return {
          ok: false,
          error: 'FORBIDDEN_FRANCHISE',
          message: `Franchise manager is not authorized for franchise "${scopeId}".`,
        };
      }
      return { ok: true };
    }
    if (scopeType === 'BRANCH') {
      const allowed = actor.allowedBranchIds || [];
      if (!allowed.includes(scopeId)) {
        return {
          ok: false,
          error: 'FORBIDDEN_BRANCH',
          message: `Franchise manager is not authorized for branch "${scopeId}".`,
        };
      }
      return { ok: true };
    }
  }
  if (role === 'BRANCH_MANAGER' || role === 'MANAGER') {
    if (scopeType !== 'BRANCH') {
      return {
        ok: false,
        error: 'FORBIDDEN_SCOPE',
        message: 'Branch managers can only submit overrides for their own branch.',
      };
    }
    if (!actor.branchId || actor.branchId !== scopeId) {
      return {
        ok: false,
        error: 'FORBIDDEN_BRANCH',
        message: `Branch manager is not authorized for branch "${scopeId}".`,
      };
    }
    return { ok: true };
  }

  return {
    ok: false,
    error: 'FORBIDDEN_ROLE',
    message: `Role "${role}" is not permitted to modify pricing rules.`,
  };
}

export function applyCurrencyRounding(
  amountPaisa: number,
  rule: CurrencyRoundingRule
): { roundedPaisa: number; adjustmentPaisa: number } {
  const base = Math.round(amountPaisa);
  let rounded = base;
  switch (rule) {
    case 'NONE':
      rounded = base;
      break;
    case 'NEAREST_100':
      rounded = Math.round(base / 100) * 100;
      break;
    case 'NEAREST_500':
      rounded = Math.round(base / 500) * 500;
      break;
    case 'NEAREST_1000':
      rounded = Math.round(base / 1000) * 1000;
      break;
    case 'UP_100':
      rounded = Math.ceil(base / 100) * 100;
      break;
    case 'DOWN_100':
      rounded = Math.floor(base / 100) * 100;
      break;
    default:
      rounded = base;
  }
  return {
    roundedPaisa: rounded,
    adjustmentPaisa: rounded - base,
  };
}

function isWithinEffectiveWindow(
  atMs: number,
  effectiveFrom: string,
  effectiveTo?: string
): boolean {
  const fromMs = Date.parse(effectiveFrom);
  if (!Number.isFinite(fromMs) || atMs < fromMs) return false;
  if (effectiveTo) {
    const toMs = Date.parse(effectiveTo);
    if (Number.isFinite(toMs) && atMs > toMs) return false;
  }
  return true;
}

function applyRuleTransform(inputPricePaisa: number, rule: UnifiedPricingRule): number {
  switch (rule.overrideMode) {
    case 'INHERIT':
      return inputPricePaisa;
    case 'OVERRIDE':
      return Math.max(0, Math.round(rule.overridePricePaisa ?? inputPricePaisa));
    case 'PERCENT_ADJUST': {
      const bps = Math.round(rule.adjustBps ?? 0);
      return Math.max(0, Math.round((inputPricePaisa * (10000 + bps)) / 10000));
    }
    case 'ABSOLUTE_ADJUST': {
      const delta = Math.round(rule.adjustPaisa ?? 0);
      return Math.max(0, inputPricePaisa + delta);
    }
    default:
      return inputPricePaisa;
  }
}

function selectWinningRule(
  rules: UnifiedPricingRule[],
  params: {
    scopeType: PricingScopeType;
    scopeId: string;
    targetType: PricingTargetType;
    targetId: string;
    channel: PricingChannel;
    atMs: number;
  }
): UnifiedPricingRule | undefined {
  const candidates = rules.filter((r) => {
    if (r.status !== 'ACTIVE') return false;
    if (r.scopeType !== params.scopeType) return false;
    if (r.scopeId !== params.scopeId) return false;
    if (r.targetType !== params.targetType) return false;
    if (r.targetId !== params.targetId) return false;
    if (r.channel !== 'ALL' && r.channel !== params.channel) return false;
    return isWithinEffectiveWindow(params.atMs, r.effectiveFrom, r.effectiveTo);
  });

  if (candidates.length === 0) return undefined;

  // Deterministic tie-break:
  // 1. Exact channel match beats 'ALL'
  // 2. Higher priority beats lower priority
  // 3. Later effectiveFrom beats earlier
  // 4. Later updatedAt beats earlier
  candidates.sort((a, b) => {
    const aExact = a.channel === params.channel && a.channel !== 'ALL' ? 1 : 0;
    const bExact = b.channel === params.channel && b.channel !== 'ALL' ? 1 : 0;
    if (aExact !== bExact) return bExact - aExact;
    if (a.priority !== b.priority) return b.priority - a.priority;
    const fromDiff = Date.parse(b.effectiveFrom) - Date.parse(a.effectiveFrom);
    if (fromDiff !== 0) return fromDiff;
    return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
  });

  return candidates[0];
}

// ---------------------------------------------------------------------------
// Policy & Guardrail Management
// ---------------------------------------------------------------------------

export function configureUnifiedPricingPolicy(
  tenantId: string,
  actor: PricingActorContext,
  patch: Partial<
    Omit<UnifiedPricingPolicy, 'tenantId' | 'updatedAt' | 'updatedBy'>
  >
): { ok: true; policy: UnifiedPricingPolicy } | { ok: false; error: string; message: string } {
  if (!isHqPricingRole(actor.role)) {
    return {
      ok: false,
      error: 'FORBIDDEN_ROLE',
      message: 'Only HQ pricing administrators or owners can update tenant pricing policy.',
    };
  }
  const enumCheck = validatePricingPolicyEnums(patch);
  if (!enumCheck.ok) return enumCheck;
  const state = getTenantUnifiedPricingState(tenantId);
  const before = clonePlain(state.policy);
  state.policy = {
    ...state.policy,
    ...patch,
    tenantId,
    updatedAt: new Date().toISOString(),
    updatedBy: actor.actorName || actor.actorId,
  };
  state.version += 1;
  appendAudit(state, tenantId, actor, {
    action: 'POLICY_UPDATED',
    entityType: 'POLICY',
    entityId: tenantId,
    scopeType: 'HQ',
    scopeId: 'HQ',
    before,
    after: clonePlain(state.policy),
  });
  return { ok: true, policy: clonePlain(state.policy) };
}

export function setBranchGuardrailPolicy(
  tenantId: string,
  actor: PricingActorContext,
  branchId: string,
  guardrail: BranchGuardrailConfig
): { ok: true; guardrail: BranchGuardrailConfig } | { ok: false; error: string; message: string } {
  if (!isHqPricingRole(actor.role)) {
    return {
      ok: false,
      error: 'FORBIDDEN_ROLE',
      message: 'Only HQ pricing administrators or owners can configure branch guardrails.',
    };
  }
  if (guardrail.minAdjustBps > guardrail.maxAdjustBps) {
    return {
      ok: false,
      error: 'INVALID_GUARDRAIL',
      message: 'minAdjustBps cannot exceed maxAdjustBps.',
    };
  }
  const state = getTenantUnifiedPricingState(tenantId);
  const before = state.policy.branchGuardrails[branchId]
    ? clonePlain(state.policy.branchGuardrails[branchId])
    : undefined;
  state.policy.branchGuardrails[branchId] = { ...guardrail };
  state.version += 1;
  appendAudit(state, tenantId, actor, {
    action: 'GUARDRAIL_UPDATED',
    entityType: 'GUARDRAIL',
    entityId: branchId,
    scopeType: 'BRANCH',
    scopeId: branchId,
    before,
    after: { ...guardrail },
  });
  return { ok: true, guardrail: { ...guardrail } };
}

// ---------------------------------------------------------------------------
// Rule Upsert + Guardrail Check + Approval Workflow
// ---------------------------------------------------------------------------

export interface UpsertPricingRuleInput {
  id?: string;
  scopeType: PricingScopeType;
  scopeId?: string; // defaults to 'HQ' for HQ
  channel?: PricingChannel;
  targetType?: PricingTargetType;
  targetId: string;
  overrideMode: PricingOverrideMode;
  overridePricePaisa?: number;
  adjustBps?: number;
  adjustPaisa?: number;
  referenceBasePricePaisa?: number; // used for guardrail check on OVERRIDE / ABSOLUTE_ADJUST
  effectiveFrom?: string;
  effectiveTo?: string;
  priority?: number;
  notes?: string;
}

function evaluateGuardrailViolation(
  policy: UnifiedPricingPolicy,
  ruleInput: {
    scopeType: PricingScopeType;
    scopeId: string;
    overrideMode: PricingOverrideMode;
    overridePricePaisa?: number;
    adjustBps?: number;
    adjustPaisa?: number;
    referenceBasePricePaisa?: number;
  }
): { inBand: boolean; reason?: string } {
  if (ruleInput.scopeType === 'HQ' || ruleInput.overrideMode === 'INHERIT') {
    return { inBand: true };
  }
  const guardrail =
    policy.branchGuardrails[ruleInput.scopeId] || policy.defaultGuardrails;

  if (ruleInput.overrideMode === 'PERCENT_ADJUST') {
    const bps = Math.round(ruleInput.adjustBps ?? 0);
    if (bps < guardrail.minAdjustBps || bps > guardrail.maxAdjustBps) {
      return {
        inBand: false,
        reason: `Percentage adjustment ${bps} bps exceeds guardrail band [${guardrail.minAdjustBps}, ${guardrail.maxAdjustBps}] bps.`,
      };
    }
    if (
      ruleInput.referenceBasePricePaisa !== undefined &&
      ruleInput.referenceBasePricePaisa > 0
    ) {
      const projected = Math.round(
        (ruleInput.referenceBasePricePaisa * (10000 + bps)) / 10000
      );
      if (guardrail.minPricePaisa !== undefined && projected < guardrail.minPricePaisa) {
        return {
          inBand: false,
          reason: `Projected price ${projected} paisa is below minimum floor ${guardrail.minPricePaisa} paisa.`,
        };
      }
      if (guardrail.maxPricePaisa !== undefined && projected > guardrail.maxPricePaisa) {
        return {
          inBand: false,
          reason: `Projected price ${projected} paisa exceeds maximum ceiling ${guardrail.maxPricePaisa} paisa.`,
        };
      }
    }
    return { inBand: true };
  }

  if (ruleInput.overrideMode === 'OVERRIDE') {
    const price = Math.round(ruleInput.overridePricePaisa ?? 0);
    if (guardrail.minPricePaisa !== undefined && price < guardrail.minPricePaisa) {
      return {
        inBand: false,
        reason: `Override price ${price} paisa is below minimum floor ${guardrail.minPricePaisa} paisa.`,
      };
    }
    if (guardrail.maxPricePaisa !== undefined && price > guardrail.maxPricePaisa) {
      return {
        inBand: false,
        reason: `Override price ${price} paisa exceeds maximum ceiling ${guardrail.maxPricePaisa} paisa.`,
      };
    }
    if (
      ruleInput.referenceBasePricePaisa !== undefined &&
      ruleInput.referenceBasePricePaisa > 0
    ) {
      const effectiveBps = Math.round(
        ((price - ruleInput.referenceBasePricePaisa) / ruleInput.referenceBasePricePaisa) *
          10000
      );
      if (effectiveBps < guardrail.minAdjustBps || effectiveBps > guardrail.maxAdjustBps) {
        return {
          inBand: false,
          reason: `Override price ${price} paisa implies ${effectiveBps} bps variance from HQ base ${ruleInput.referenceBasePricePaisa} paisa, outside [${guardrail.minAdjustBps}, ${guardrail.maxAdjustBps}] bps.`,
        };
      }
    }
    return { inBand: true };
  }

  if (ruleInput.overrideMode === 'ABSOLUTE_ADJUST') {
    const delta = Math.round(ruleInput.adjustPaisa ?? 0);
    if (
      ruleInput.referenceBasePricePaisa !== undefined &&
      ruleInput.referenceBasePricePaisa > 0
    ) {
      const projected = Math.max(0, ruleInput.referenceBasePricePaisa + delta);
      const effectiveBps = Math.round((delta / ruleInput.referenceBasePricePaisa) * 10000);
      if (effectiveBps < guardrail.minAdjustBps || effectiveBps > guardrail.maxAdjustBps) {
        return {
          inBand: false,
          reason: `Absolute adjustment ${delta} paisa implies ${effectiveBps} bps variance, outside [${guardrail.minAdjustBps}, ${guardrail.maxAdjustBps}] bps.`,
        };
      }
      if (guardrail.minPricePaisa !== undefined && projected < guardrail.minPricePaisa) {
        return {
          inBand: false,
          reason: `Projected price ${projected} paisa is below minimum floor ${guardrail.minPricePaisa} paisa.`,
        };
      }
      if (guardrail.maxPricePaisa !== undefined && projected > guardrail.maxPricePaisa) {
        return {
          inBand: false,
          reason: `Projected price ${projected} paisa exceeds maximum ceiling ${guardrail.maxPricePaisa} paisa.`,
        };
      }
    }
    return { inBand: true };
  }

  return { inBand: true };
}

export function upsertPricingRule(
  tenantId: string,
  actor: PricingActorContext,
  input: UpsertPricingRuleInput
):
  | { ok: true; rule: UnifiedPricingRule; requiresApproval: boolean }
  | { ok: false; error: string; message: string } {
  const enumCheck = validatePricingRuleEnums({
    scopeType: input.scopeType,
    channel: input.channel || 'ALL',
    targetType: input.targetType || 'ITEM',
    overrideMode: input.overrideMode,
  });
  if (!enumCheck.ok) return enumCheck;

  const scopeId = input.scopeType === 'HQ' ? 'HQ' : String(input.scopeId || '').trim();
  if (!scopeId) {
    return {
      ok: false,
      error: 'MISSING_SCOPE_ID',
      message: `scopeId is required for scopeType "${input.scopeType}".`,
    };
  }
  if (!input.targetId || !String(input.targetId).trim()) {
    return { ok: false, error: 'MISSING_TARGET_ID', message: 'targetId is required.' };
  }

  const auth = authorizeScopeMutation(actor, input.scopeType, scopeId);
  if (!auth.ok) return auth;

  if (input.overrideMode === 'OVERRIDE') {
    if (
      input.overridePricePaisa === undefined ||
      !Number.isFinite(input.overridePricePaisa) ||
      input.overridePricePaisa < 0
    ) {
      return {
        ok: false,
        error: 'INVALID_OVERRIDE_PRICE',
        message: 'overridePricePaisa must be a non-negative integer for OVERRIDE mode.',
      };
    }
  }
  if (input.overrideMode === 'PERCENT_ADJUST') {
    if (input.adjustBps === undefined || !Number.isFinite(input.adjustBps)) {
      return {
        ok: false,
        error: 'INVALID_ADJUST_BPS',
        message: 'adjustBps is required for PERCENT_ADJUST mode.',
      };
    }
  }
  if (input.overrideMode === 'ABSOLUTE_ADJUST') {
    if (input.adjustPaisa === undefined || !Number.isFinite(input.adjustPaisa)) {
      return {
        ok: false,
        error: 'INVALID_ADJUST_PAISA',
        message: 'adjustPaisa is required for ABSOLUTE_ADJUST mode.',
      };
    }
  }

  const effectiveFrom = input.effectiveFrom || new Date(0).toISOString();
  if (input.effectiveTo && Date.parse(input.effectiveTo) < Date.parse(effectiveFrom)) {
    return {
      ok: false,
      error: 'INVALID_EFFECTIVE_WINDOW',
      message: 'effectiveTo cannot be earlier than effectiveFrom.',
    };
  }

  const state = getTenantUnifiedPricingState(tenantId);
  const guardrailResult = evaluateGuardrailViolation(state.policy, {
    scopeType: input.scopeType,
    scopeId,
    overrideMode: input.overrideMode,
    overridePricePaisa: input.overridePricePaisa,
    adjustBps: input.adjustBps,
    adjustPaisa: input.adjustPaisa,
    referenceBasePricePaisa: input.referenceBasePricePaisa,
  });

  const actorIsHq = isHqPricingRole(actor.role);
  const guardrailConfig =
    state.policy.branchGuardrails[scopeId] || state.policy.defaultGuardrails;

  let status: PricingRuleStatus = 'ACTIVE';
  let requiresApproval = false;
  if (!guardrailResult.inBand && !actorIsHq) {
    if (!guardrailConfig.allowOutOfBandWithApproval) {
      return {
        ok: false,
        error: 'GUARDRAIL_VIOLATION',
        message: guardrailResult.reason || 'Price change violates branch guardrails.',
      };
    }
    status = 'PENDING_APPROVAL';
    requiresApproval = true;
  }

  const now = new Date().toISOString();
  const existingIdx = input.id ? state.rules.findIndex((r) => r.id === input.id) : -1;
  const before = existingIdx >= 0 ? clonePlain(state.rules[existingIdx]) : undefined;

  const rule: UnifiedPricingRule = {
    id: input.id || `prule-${crypto.randomUUID()}`,
    tenantId,
    scopeType: input.scopeType,
    scopeId,
    channel: input.channel || 'ALL',
    targetType: input.targetType || 'ITEM',
    targetId: String(input.targetId).trim(),
    overrideMode: input.overrideMode,
    overridePricePaisa:
      input.overridePricePaisa !== undefined ? Math.round(input.overridePricePaisa) : undefined,
    adjustBps: input.adjustBps !== undefined ? Math.round(input.adjustBps) : undefined,
    adjustPaisa: input.adjustPaisa !== undefined ? Math.round(input.adjustPaisa) : undefined,
    effectiveFrom,
    effectiveTo: input.effectiveTo,
    priority: Math.round(input.priority ?? 100),
    status,
    guardrailChecked: true,
    outOfBandReason: guardrailResult.inBand ? undefined : guardrailResult.reason,
    requestedBy: actor.actorName || actor.actorId,
    requestedByRole: String(actor.role),
    approvedBy: status === 'ACTIVE' && actorIsHq ? actor.actorName || actor.actorId : undefined,
    approvedAt: status === 'ACTIVE' && actorIsHq ? now : undefined,
    notes: input.notes,
    createdAt: before ? before.createdAt : now,
    updatedAt: now,
  };

  if (existingIdx >= 0) {
    state.rules[existingIdx] = rule;
  } else {
    state.rules.push(rule);
  }
  state.version += 1;

  appendAudit(state, tenantId, actor, {
    action: requiresApproval
      ? 'RULE_PENDING_APPROVAL'
      : existingIdx >= 0
        ? 'RULE_UPDATED'
        : 'RULE_CREATED',
    entityType: 'RULE',
    entityId: rule.id,
    scopeType: rule.scopeType,
    scopeId: rule.scopeId,
    before,
    after: clonePlain(rule),
    reason: rule.outOfBandReason || rule.notes,
  });

  return { ok: true, rule: clonePlain(rule), requiresApproval };
}

export function reviewPricingRuleApproval(
  tenantId: string,
  actor: PricingActorContext,
  params: {
    ruleId: string;
    decision: 'APPROVE' | 'REJECT';
    reason?: string;
  }
): { ok: true; rule: UnifiedPricingRule } | { ok: false; error: string; message: string } {
  if (!isHqPricingRole(actor.role)) {
    return {
      ok: false,
      error: 'FORBIDDEN_APPROVAL',
      message: 'Only HQ pricing administrators or owners can approve or reject out-of-band pricing rules.',
    };
  }
  const state = getTenantUnifiedPricingState(tenantId);
  const rule = state.rules.find((r) => r.id === params.ruleId);
  if (!rule) {
    return { ok: false, error: 'RULE_NOT_FOUND', message: `Pricing rule "${params.ruleId}" not found.` };
  }
  if (rule.status !== 'PENDING_APPROVAL') {
    return {
      ok: false,
      error: 'INVALID_RULE_STATUS',
      message: `Rule "${rule.id}" is "${rule.status}", not PENDING_APPROVAL.`,
    };
  }

  const before = clonePlain(rule);
  const now = new Date().toISOString();
  if (params.decision === 'APPROVE') {
    rule.status = 'ACTIVE';
    rule.approvedBy = actor.actorName || actor.actorId;
    rule.approvedAt = now;
  } else {
    rule.status = 'REJECTED';
    rule.rejectedBy = actor.actorName || actor.actorId;
    rule.rejectedAt = now;
    rule.rejectionReason = params.reason || 'Rejected by HQ';
  }
  rule.updatedAt = now;
  state.version += 1;

  appendAudit(state, tenantId, actor, {
    action: params.decision === 'APPROVE' ? 'RULE_APPROVED' : 'RULE_REJECTED',
    entityType: 'RULE',
    entityId: rule.id,
    scopeType: rule.scopeType,
    scopeId: rule.scopeId,
    before,
    after: clonePlain(rule),
    reason: params.reason,
  });

  return { ok: true, rule: clonePlain(rule) };
}

// ---------------------------------------------------------------------------
// Promotions Management
// ---------------------------------------------------------------------------

export interface UpsertPromotionInput {
  id?: string;
  name: string;
  code?: string;
  scopeType: PricingScopeType;
  scopeId?: string;
  channel?: PricingChannel;
  level: PromoScopeLevel;
  stackingMode?: PromoStackingMode;
  discountType: PromoDiscountType;
  discountValue: number;
  targetItemIds?: string[];
  minOrderSubtotalPaisa?: number;
  maxDiscountPaisa?: number;
  effectiveFrom?: string;
  effectiveTo?: string;
  priority?: number;
  active?: boolean;
}

export function upsertPromotionRule(
  tenantId: string,
  actor: PricingActorContext,
  input: UpsertPromotionInput
): { ok: true; promotion: UnifiedPromotionRule } | { ok: false; error: string; message: string } {
  const scopeId = input.scopeType === 'HQ' ? 'HQ' : String(input.scopeId || '').trim();
  if (!scopeId) {
    return { ok: false, error: 'MISSING_SCOPE_ID', message: 'scopeId is required.' };
  }
  const auth = authorizeScopeMutation(actor, input.scopeType, scopeId);
  if (!auth.ok) return auth;

  const promoEnumCheck = validatePromotionEnums({
    scopeType: input.scopeType,
    channel: input.channel || 'ALL',
    level: input.level,
    stackingMode: input.stackingMode || 'EXCLUSIVE',
    discountType: input.discountType,
  });
  if (!promoEnumCheck.ok) return promoEnumCheck;

  if (!input.name?.trim()) {
    return { ok: false, error: 'MISSING_PROMO_NAME', message: 'Promotion name is required.' };
  }
  if (!Number.isFinite(input.discountValue) || input.discountValue <= 0) {
    return {
      ok: false,
      error: 'INVALID_DISCOUNT_VALUE',
      message: 'discountValue must be a positive number.',
    };
  }
  if (input.discountType === 'PERCENT_BPS' && input.discountValue > 10000) {
    return {
      ok: false,
      error: 'INVALID_DISCOUNT_BPS',
      message: 'Percentage discount cannot exceed 10000 bps (100%).',
    };
  }

  const state = getTenantUnifiedPricingState(tenantId);
  const now = new Date().toISOString();
  const existingIdx = input.id ? state.promotions.findIndex((p) => p.id === input.id) : -1;
  const before = existingIdx >= 0 ? clonePlain(state.promotions[existingIdx]) : undefined;

  const promo: UnifiedPromotionRule = {
    id: input.id || `ppromo-${crypto.randomUUID()}`,
    tenantId,
    name: input.name.trim(),
    code: input.code ? input.code.trim().toUpperCase() : undefined,
    scopeType: input.scopeType,
    scopeId,
    channel: input.channel || 'ALL',
    level: input.level,
    stackingMode: input.stackingMode || 'EXCLUSIVE',
    discountType: input.discountType,
    discountValue: Math.round(input.discountValue),
    targetItemIds: input.targetItemIds ? [...input.targetItemIds] : undefined,
    minOrderSubtotalPaisa:
      input.minOrderSubtotalPaisa !== undefined
        ? Math.max(0, Math.round(input.minOrderSubtotalPaisa))
        : undefined,
    maxDiscountPaisa:
      input.maxDiscountPaisa !== undefined
        ? Math.max(0, Math.round(input.maxDiscountPaisa))
        : undefined,
    effectiveFrom: input.effectiveFrom || new Date(0).toISOString(),
    effectiveTo: input.effectiveTo,
    priority: Math.round(input.priority ?? 100),
    active: input.active ?? true,
    createdBy: actor.actorName || actor.actorId,
    createdAt: before ? before.createdAt : now,
    updatedAt: now,
  };

  if (existingIdx >= 0) {
    state.promotions[existingIdx] = promo;
  } else {
    state.promotions.push(promo);
  }
  state.version += 1;

  appendAudit(state, tenantId, actor, {
    action: 'PROMO_UPSERTED',
    entityType: 'PROMO',
    entityId: promo.id,
    scopeType: promo.scopeType,
    scopeId: promo.scopeId,
    before,
    after: clonePlain(promo),
  });

  return { ok: true, promotion: clonePlain(promo) };
}

// ---------------------------------------------------------------------------
// Pure Resolution Engine (Used both Online and Offline/LAN)
// ---------------------------------------------------------------------------

function resolveTargetPriceFromRules(params: {
  rules: UnifiedPricingRule[];
  targetType: PricingTargetType;
  targetId: string;
  startingPricePaisa: number;
  channel: PricingChannel;
  franchiseId?: string;
  branchId?: string;
  atMs: number;
}): {
  pricePaisa: number;
  appliedRuleIds: string[];
  trace: PriceResolutionStep[];
} {
  let current = Math.max(0, Math.round(params.startingPricePaisa));
  const appliedRuleIds: string[] = [];
  const trace: PriceResolutionStep[] = [
    {
      stage: 'LEGACY_BASE',
      inputPricePaisa: current,
      outputPricePaisa: current,
      note: `Starting catalog/legacy baseline for ${params.targetType}:${params.targetId}`,
    },
  ];

  // Stage 1: HQ Master Rule
  const hqRule = selectWinningRule(params.rules, {
    scopeType: 'HQ',
    scopeId: 'HQ',
    targetType: params.targetType,
    targetId: params.targetId,
    channel: params.channel,
    atMs: params.atMs,
  });
  if (hqRule) {
    const next = applyRuleTransform(current, hqRule);
    trace.push({
      stage: 'HQ',
      ruleId: hqRule.id,
      channel: hqRule.channel,
      overrideMode: hqRule.overrideMode,
      inputPricePaisa: current,
      outputPricePaisa: next,
      note: `HQ ${hqRule.overrideMode} (${hqRule.channel})`,
    });
    current = next;
    appliedRuleIds.push(hqRule.id);
  }

  // Stage 2: Franchise Rule
  if (params.franchiseId) {
    const franRule = selectWinningRule(params.rules, {
      scopeType: 'FRANCHISE',
      scopeId: params.franchiseId,
      targetType: params.targetType,
      targetId: params.targetId,
      channel: params.channel,
      atMs: params.atMs,
    });
    if (franRule) {
      const next = applyRuleTransform(current, franRule);
      trace.push({
        stage: 'FRANCHISE',
        ruleId: franRule.id,
        channel: franRule.channel,
        overrideMode: franRule.overrideMode,
        inputPricePaisa: current,
        outputPricePaisa: next,
        note: `Franchise(${params.franchiseId}) ${franRule.overrideMode} (${franRule.channel})`,
      });
      current = next;
      appliedRuleIds.push(franRule.id);
    }
  }

  // Stage 3: Branch Rule
  if (params.branchId) {
    const branchRule = selectWinningRule(params.rules, {
      scopeType: 'BRANCH',
      scopeId: params.branchId,
      targetType: params.targetType,
      targetId: params.targetId,
      channel: params.channel,
      atMs: params.atMs,
    });
    if (branchRule) {
      const next = applyRuleTransform(current, branchRule);
      trace.push({
        stage: 'BRANCH',
        ruleId: branchRule.id,
        channel: branchRule.channel,
        overrideMode: branchRule.overrideMode,
        inputPricePaisa: current,
        outputPricePaisa: next,
        note: `Branch(${params.branchId}) ${branchRule.overrideMode} (${branchRule.channel})`,
      });
      current = next;
      appliedRuleIds.push(branchRule.id);
    }
  }

  return { pricePaisa: current, appliedRuleIds, trace };
}

export function resolveUnifiedItemPriceFromRules(params: {
  rules: UnifiedPricingRule[];
  item: MenuItem;
  branchName: string;
  branchId?: string;
  franchiseId?: string;
  channel: PricingChannel;
  happyHourActive?: boolean;
  priceLevel?: PriceLevel;
  variantId?: string;
  variantBasePricePaisa?: number;
  isCombo?: boolean;
  comboId?: string;
  modifiers?: Array<{ optionId?: string; label: string; pricePaisa?: number }>;
  atIso?: string;
}): ResolvedItemPriceResult {
  const atIso = params.atIso || new Date().toISOString();
  const atMs = Date.parse(atIso);

  const legacyBase = resolveMenuItemBasePricePaisa({
    item: params.item,
    branchName: params.branchName,
    happyHourActive: Boolean(params.happyHourActive),
    priceLevel: params.priceLevel,
  });

  const isCombo = Boolean(params.isCombo || params.item.isCombo);
  const primaryTargetType: PricingTargetType = isCombo ? 'COMBO' : 'ITEM';
  const primaryTargetId = isCombo && params.comboId ? params.comboId : params.item.id;

  const baseResolution = resolveTargetPriceFromRules({
    rules: params.rules,
    targetType: primaryTargetType,
    targetId: primaryTargetId,
    startingPricePaisa: legacyBase,
    channel: params.channel,
    franchiseId: params.franchiseId,
    branchId: params.branchId,
    atMs,
  });

  let resolvedBase = baseResolution.pricePaisa;
  const appliedRuleIds = [...baseResolution.appliedRuleIds];
  const resolutionTrace = [...baseResolution.trace];

  // Optional variant resolution
  if (params.variantId) {
    const variantStart =
      params.variantBasePricePaisa !== undefined
        ? Math.max(0, Math.round(params.variantBasePricePaisa))
        : resolvedBase;
    const varRes = resolveTargetPriceFromRules({
      rules: params.rules,
      targetType: 'VARIANT',
      targetId: params.variantId,
      startingPricePaisa: variantStart,
      channel: params.channel,
      franchiseId: params.franchiseId,
      branchId: params.branchId,
      atMs,
    });
    resolvedBase = varRes.pricePaisa;
    appliedRuleIds.push(...varRes.appliedRuleIds);
    resolutionTrace.push(...varRes.trace);
  }

  // Server-verified modifiers + optional unified modifier price overrides
  const catalogModOptions = (params.item.modifierGroups || []).flatMap((g) => g.options || []);
  const resolvedModifiers: ResolvedModifierPrice[] = (params.modifiers || []).map((m) => {
    const matchedOpt = catalogModOptions.find(
      (opt) =>
        (m.optionId && opt.id === m.optionId) ||
        opt.label.trim().toLowerCase() === (m.label || '').trim().toLowerCase()
    );
    const catalogPrice = matchedOpt ? Math.max(0, Math.round(matchedOpt.pricePaisa)) : 0;
    const modId = matchedOpt?.id || m.optionId || m.label;
    const modRes = resolveTargetPriceFromRules({
      rules: params.rules,
      targetType: 'MODIFIER',
      targetId: modId,
      startingPricePaisa: catalogPrice,
      channel: params.channel,
      franchiseId: params.franchiseId,
      branchId: params.branchId,
      atMs,
    });
    appliedRuleIds.push(...modRes.appliedRuleIds);
    return {
      modifierId: modId,
      label: matchedOpt?.label || m.label,
      catalogPricePaisa: catalogPrice,
      resolvedPricePaisa: modRes.pricePaisa,
      ruleId: modRes.appliedRuleIds[modRes.appliedRuleIds.length - 1],
    };
  });

  const modifiersTotalPaisa = resolvedModifiers.reduce(
    (sum, m) => sum + m.resolvedPricePaisa,
    0
  );

  return {
    menuItemId: params.item.id,
    variantId: params.variantId,
    isCombo,
    channel: params.channel,
    atIso,
    legacyBasePricePaisa: legacyBase,
    resolvedBasePricePaisa: resolvedBase,
    modifiersTotalPaisa,
    resolvedModifiers,
    unitPricePaisa: resolvedBase + modifiersTotalPaisa,
    appliedRuleIds,
    resolutionTrace,
  };
}

export function resolveUnifiedItemPrice(
  tenantId: string,
  params: Omit<Parameters<typeof resolveUnifiedItemPriceFromRules>[0], 'rules'>
): ResolvedItemPriceResult {
  const state = getTenantUnifiedPricingState(tenantId);
  return resolveUnifiedItemPriceFromRules({
    ...params,
    rules: state.rules,
  });
}

// ---------------------------------------------------------------------------
// Order Pricing Calculation (Promos, Tax Inc/Exc, Service Charge, Rounding, GL)
// ---------------------------------------------------------------------------

function filterEligiblePromos(params: {
  promotions: UnifiedPromotionRule[];
  level: PromoScopeLevel;
  channel: PricingChannel;
  franchiseId?: string;
  branchId?: string;
  promoCodes?: string[];
  atMs: number;
}): UnifiedPromotionRule[] {
  const normalizedCodes = new Set(
    (params.promoCodes || []).map((c) => c.trim().toUpperCase()).filter(Boolean)
  );

  const eligible = params.promotions.filter((p) => {
    if (!p.active) return false;
    if (p.level !== params.level) return false;
    if (p.channel !== 'ALL' && p.channel !== params.channel) return false;
    if (!isWithinEffectiveWindow(params.atMs, p.effectiveFrom, p.effectiveTo)) return false;
    if (p.scopeType === 'FRANCHISE' && p.scopeId !== params.franchiseId) return false;
    if (p.scopeType === 'BRANCH' && p.scopeId !== params.branchId) return false;
    if (p.code && !normalizedCodes.has(p.code.toUpperCase())) return false;
    return true;
  });

  // Sort: higher priority first, then narrower scope (BRANCH > FRANCHISE > HQ), then id ASC
  const scopeWeight = (s: PricingScopeType) => (s === 'BRANCH' ? 3 : s === 'FRANCHISE' ? 2 : 1);
  eligible.sort((a, b) => {
    if (a.priority !== b.priority) return b.priority - a.priority;
    const sw = scopeWeight(b.scopeType) - scopeWeight(a.scopeType);
    if (sw !== 0) return sw;
    return a.id.localeCompare(b.id);
  });

  return eligible;
}

function computePromoDiscount(basePaisa: number, promo: UnifiedPromotionRule): number {
  if (basePaisa <= 0) return 0;
  let disc =
    promo.discountType === 'PERCENT_BPS'
      ? Math.round((basePaisa * promo.discountValue) / 10000)
      : Math.round(promo.discountValue);
  if (promo.maxDiscountPaisa !== undefined) {
    disc = Math.min(disc, promo.maxDiscountPaisa);
  }
  return Math.max(0, Math.min(basePaisa, disc));
}

export function calculateUnifiedOrderPricingFromConfig(params: {
  tenantId: string;
  policy: UnifiedPricingPolicy;
  rules: UnifiedPricingRule[];
  promotions: UnifiedPromotionRule[];
  lines: OrderPricingLineInput[];
  branchName: string;
  branchId?: string;
  franchiseId?: string;
  channel: PricingChannel;
  happyHourActive?: boolean;
  priceLevel?: PriceLevel;
  promoCodes?: string[];
  deliveryFeeOverridePaisa?: number;
  atIso?: string;
}): CalculatedOrderPricing {
  const atIso = params.atIso || new Date().toISOString();
  const atMs = Date.parse(atIso);
  const { policy } = params;

  const itemPromos = filterEligiblePromos({
    promotions: params.promotions,
    level: 'ITEM',
    channel: params.channel,
    franchiseId: params.franchiseId,
    branchId: params.branchId,
    promoCodes: params.promoCodes,
    atMs,
  });

  const appliedPromos: AppliedPromoSummary[] = [];
  const calculatedLines: CalculatedOrderLine[] = [];

  let grossSubtotalPaisa = 0;
  let itemDiscountsPaisa = 0;

  for (const lineInput of params.lines) {
    const qty = Math.max(1, Math.round(lineInput.qty));
    const resolved = resolveUnifiedItemPriceFromRules({
      rules: params.rules,
      item: lineInput.item,
      branchName: params.branchName,
      branchId: params.branchId,
      franchiseId: params.franchiseId,
      channel: params.channel,
      happyHourActive: params.happyHourActive,
      priceLevel: params.priceLevel,
      variantId: lineInput.variantId,
      variantBasePricePaisa: lineInput.variantBasePricePaisa,
      isCombo: lineInput.isCombo,
      comboId: lineInput.comboId,
      modifiers: lineInput.modifiers,
      atIso,
    });

    const lineGrossPaisa = resolved.unitPricePaisa * qty;
    let remainingForItemPromo = lineGrossPaisa;
    let itemPromoDiscountPaisa = 0;

    for (const promo of itemPromos) {
      if (
        promo.targetItemIds &&
        promo.targetItemIds.length > 0 &&
        !promo.targetItemIds.includes(lineInput.item.id)
      ) {
        continue;
      }
      if (itemPromoDiscountPaisa > 0 && promo.stackingMode === 'EXCLUSIVE') {
        continue;
      }
      const disc = computePromoDiscount(remainingForItemPromo, promo);
      if (disc > 0) {
        itemPromoDiscountPaisa += disc;
        remainingForItemPromo -= disc;
        appliedPromos.push({
          promoId: promo.id,
          name: promo.name,
          code: promo.code,
          level: 'ITEM',
          stackingMode: promo.stackingMode,
          discountPaisa: disc,
          targetMenuItemId: lineInput.item.id,
        });
        if (promo.stackingMode === 'EXCLUSIVE') {
          break;
        }
      }
    }

    const manualLineDiscountPaisa = Math.min(
      remainingForItemPromo,
      Math.max(0, Math.round(lineInput.manualLineDiscountPaisa || 0))
    );
    const totalLineDiscount = itemPromoDiscountPaisa + manualLineDiscountPaisa;
    const lineNetPaisa = lineGrossPaisa - totalLineDiscount;

    grossSubtotalPaisa += lineGrossPaisa;
    itemDiscountsPaisa += totalLineDiscount;

    calculatedLines.push({
      menuItemId: lineInput.item.id,
      name: lineInput.item.name,
      qty,
      variantId: lineInput.variantId,
      unitPricePaisa: resolved.unitPricePaisa,
      modifiersTotalPaisa: resolved.modifiersTotalPaisa,
      resolvedModifiers: resolved.resolvedModifiers,
      lineGrossPaisa,
      itemPromoDiscountPaisa,
      manualLineDiscountPaisa,
      lineNetPaisa,
      appliedRuleIds: resolved.appliedRuleIds,
      resolutionTrace: resolved.resolutionTrace,
    });
  }

  // Order-level promotions
  const afterItemDiscountsPaisa = grossSubtotalPaisa - itemDiscountsPaisa;
  const orderPromos = filterEligiblePromos({
    promotions: params.promotions,
    level: 'ORDER',
    channel: params.channel,
    franchiseId: params.franchiseId,
    branchId: params.branchId,
    promoCodes: params.promoCodes,
    atMs,
  });

  let remainingForOrderPromo = afterItemDiscountsPaisa;
  let orderDiscountsPaisa = 0;

  for (const promo of orderPromos) {
    if (
      promo.minOrderSubtotalPaisa !== undefined &&
      afterItemDiscountsPaisa < promo.minOrderSubtotalPaisa
    ) {
      continue;
    }
    if (orderDiscountsPaisa > 0 && promo.stackingMode === 'EXCLUSIVE') {
      continue;
    }
    const disc = computePromoDiscount(remainingForOrderPromo, promo);
    if (disc > 0) {
      orderDiscountsPaisa += disc;
      remainingForOrderPromo -= disc;
      appliedPromos.push({
        promoId: promo.id,
        name: promo.name,
        code: promo.code,
        level: 'ORDER',
        stackingMode: promo.stackingMode,
        discountPaisa: disc,
      });
      if (promo.stackingMode === 'EXCLUSIVE') {
        break;
      }
    }
  }

  const totalDiscountsPaisa = itemDiscountsPaisa + orderDiscountsPaisa;
  const netSubtotalPaisa = grossSubtotalPaisa - totalDiscountsPaisa;

  // Service charge (channel-scoped)
  const serviceChargeApplicable =
    policy.serviceChargeBps > 0 && policy.serviceChargeChannels.includes(params.channel);
  const serviceChargePaisa = serviceChargeApplicable
    ? Math.round((netSubtotalPaisa * policy.serviceChargeBps) / 10000)
    : 0;

  // Delivery fee (for DELIVERY channel)
  let deliveryFeePaisa = 0;
  if (params.channel === 'DELIVERY') {
    const baseFee =
      params.deliveryFeeOverridePaisa !== undefined
        ? Math.max(0, Math.round(params.deliveryFeeOverridePaisa))
        : Math.max(0, Math.round(policy.defaultDeliveryFeePaisa));
    if (
      policy.freeDeliveryThresholdPaisa !== undefined &&
      netSubtotalPaisa >= policy.freeDeliveryThresholdPaisa
    ) {
      deliveryFeePaisa = 0;
    } else {
      deliveryFeePaisa = baseFee;
    }
  }

  // Tax calculation (TAX_EXCLUSIVE vs TAX_INCLUSIVE)
  const taxRateBps =
    policy.channelTaxRateBps[params.channel] !== undefined
      ? policy.channelTaxRateBps[params.channel]!
      : policy.defaultTaxRateBps;

  const taxableBasePaisa =
    netSubtotalPaisa +
    (policy.serviceChargeTaxable ? serviceChargePaisa : 0) +
    (policy.deliveryFeeTaxable ? deliveryFeePaisa : 0);

  let taxPaisa = 0;
  let preRoundingTotalPaisa = 0;
  let netSalesExTaxPaisa = 0;

  if (policy.taxMode === 'TAX_INCLUSIVE') {
    // Tax is extracted from taxableBasePaisa: tax = round(base * r / (10000 + r))
    taxPaisa =
      taxRateBps > 0
        ? Math.round((taxableBasePaisa * taxRateBps) / (10000 + taxRateBps))
        : 0;
    preRoundingTotalPaisa = netSubtotalPaisa + serviceChargePaisa + deliveryFeePaisa;
    netSalesExTaxPaisa =
      preRoundingTotalPaisa - serviceChargePaisa - deliveryFeePaisa - taxPaisa;
  } else {
    // TAX_EXCLUSIVE: tax is added on top of taxableBasePaisa
    taxPaisa = taxRateBps > 0 ? Math.round((taxableBasePaisa * taxRateBps) / 10000) : 0;
    preRoundingTotalPaisa =
      netSubtotalPaisa + serviceChargePaisa + deliveryFeePaisa + taxPaisa;
    netSalesExTaxPaisa = netSubtotalPaisa;
  }

  // Currency rounding
  const { roundedPaisa: grandTotalPaisa, adjustmentPaisa: roundingAdjustmentPaisa } =
    applyCurrencyRounding(preRoundingTotalPaisa, policy.roundingRule);

  // GL reconciliation check:
  // Credits (netSalesExTax + serviceCharge + deliveryFee + taxLiability + roundingAdjustment) === Debits (grandTotal)
  const glCreditSum =
    netSalesExTaxPaisa +
    serviceChargePaisa +
    deliveryFeePaisa +
    taxPaisa +
    roundingAdjustmentPaisa;

  const glSummary: OrderGlPostingSummary = {
    grossSalesPaisa: grossSubtotalPaisa,
    itemDiscountsPaisa,
    orderDiscountsPaisa,
    totalDiscountsPaisa,
    netSalesExTaxPaisa,
    serviceChargePaisa,
    deliveryFeePaisa,
    taxLiabilityPaisa: taxPaisa,
    roundingAdjustmentPaisa,
    grandTotalPaisa,
    balanced: glCreditSum === grandTotalPaisa,
  };

  return {
    tenantId: params.tenantId,
    franchiseId: params.franchiseId,
    branchId: params.branchId,
    branchName: params.branchName,
    channel: params.channel,
    atIso,
    currencyCode: policy.currencyCode,
    taxMode: policy.taxMode,
    taxRateBps,
    serviceChargeBps: serviceChargeApplicable ? policy.serviceChargeBps : 0,
    roundingRule: policy.roundingRule,
    lines: calculatedLines,
    grossSubtotalPaisa,
    itemDiscountsPaisa,
    orderDiscountsPaisa,
    totalDiscountsPaisa,
    netSubtotalPaisa,
    serviceChargePaisa,
    deliveryFeePaisa,
    taxableBasePaisa,
    taxPaisa,
    preRoundingTotalPaisa,
    roundingAdjustmentPaisa,
    grandTotalPaisa,
    appliedPromos,
    glSummary,
  };
}

export function calculateUnifiedOrderPricing(
  tenantId: string,
  params: Omit<
    Parameters<typeof calculateUnifiedOrderPricingFromConfig>[0],
    'tenantId' | 'policy' | 'rules' | 'promotions'
  >
): CalculatedOrderPricing {
  const state = getTenantUnifiedPricingState(tenantId);
  return calculateUnifiedOrderPricingFromConfig({
    ...params,
    tenantId,
    policy: state.policy,
    rules: state.rules,
    promotions: state.promotions,
  });
}

// ---------------------------------------------------------------------------
// Immutable Order / Invoice Price Snapshots
// ---------------------------------------------------------------------------

export function createOrderPriceSnapshot(
  tenantId: string,
  actor: PricingActorContext,
  params: {
    orderId: string;
    invoiceNumber?: string;
    pricing: CalculatedOrderPricing;
  }
): {
  ok: true;
  snapshot: OrderPriceSnapshot;
  alreadyExisted: boolean;
} {
  const state = getTenantUnifiedPricingState(tenantId);
  const existing = state.snapshots[params.orderId];
  if (existing) {
    // Strictly immutable: return frozen original snapshot without modifying it
    return {
      ok: true,
      snapshot: clonePlain(existing),
      alreadyExisted: true,
    };
  }

  const frozenAt = new Date().toISOString();
  const pricingClone = clonePlain(params.pricing);
  const hashPayload = {
    tenantId,
    orderId: params.orderId,
    invoiceNumber: params.invoiceNumber || null,
    branchId: pricingClone.branchId || null,
    franchiseId: pricingClone.franchiseId || null,
    channel: pricingClone.channel,
    pricedAt: pricingClone.atIso,
    grandTotalPaisa: pricingClone.grandTotalPaisa,
    taxPaisa: pricingClone.taxPaisa,
    lines: pricingClone.lines.map((l) => ({
      menuItemId: l.menuItemId,
      qty: l.qty,
      unitPricePaisa: l.unitPricePaisa,
      lineNetPaisa: l.lineNetPaisa,
    })),
  };

  const snapshot: OrderPriceSnapshot = {
    snapshotId: `psnap-${crypto.randomUUID()}`,
    tenantId,
    orderId: params.orderId,
    invoiceNumber: params.invoiceNumber,
    branchId: pricingClone.branchId,
    franchiseId: pricingClone.franchiseId,
    channel: pricingClone.channel,
    pricedAt: pricingClone.atIso,
    frozenAt,
    frozenBy: actor.actorName || actor.actorId,
    policyVersion: `v${state.version}`,
    snapshotHash: sha256Hex(hashPayload),
    pricing: pricingClone,
  };

  state.snapshots[params.orderId] = snapshot;
  appendAudit(state, tenantId, actor, {
    action: 'SNAPSHOT_FROZEN',
    entityType: 'SNAPSHOT',
    entityId: snapshot.snapshotId,
    scopeType: snapshot.branchId ? 'BRANCH' : 'HQ',
    scopeId: snapshot.branchId || 'HQ',
    after: {
      orderId: snapshot.orderId,
      grandTotalPaisa: snapshot.pricing.grandTotalPaisa,
      snapshotHash: snapshot.snapshotHash,
    },
  });

  return {
    ok: true,
    snapshot: clonePlain(snapshot),
    alreadyExisted: false,
  };
}

export function getOrderPriceSnapshot(
  tenantId: string,
  orderId: string
): OrderPriceSnapshot | undefined {
  const state = getTenantUnifiedPricingState(tenantId);
  const snap = state.snapshots[orderId];
  return snap ? clonePlain(snap) : undefined;
}

export function getPricingAuditTrail(
  tenantId: string,
  filters?: {
    entityType?: UnifiedPricingAuditEntry['entityType'];
    scopeId?: string;
    limit?: number;
  }
): UnifiedPricingAuditEntry[] {
  const state = getTenantUnifiedPricingState(tenantId);
  let items = state.auditLog;
  if (filters?.entityType) {
    items = items.filter((e) => e.entityType === filters.entityType);
  }
  if (filters?.scopeId) {
    items = items.filter((e) => e.scopeId === filters.scopeId);
  }
  const limit = filters?.limit ? Math.max(1, Math.min(500, filters.limit)) : 200;
  return clonePlain(items.slice(-limit).reverse());
}

// ---------------------------------------------------------------------------
// Offline / LAN Price Book Bundle Export & Deterministic Offline Resolution
// ---------------------------------------------------------------------------

export function buildOfflineLanPriceBookBundle(
  tenantId: string,
  params: {
    branchId: string;
    franchiseId?: string;
    nowIso?: string;
  }
): OfflineLanPriceBookBundle {
  const state = getTenantUnifiedPricingState(tenantId);
  const generatedAt = params.nowIso || new Date().toISOString();
  const expiresAt = new Date(
    Date.parse(generatedAt) + state.policy.offlineBundleTtlMinutes * 60 * 1000
  ).toISOString();

  // Scope isolation: include ONLY HQ + this branch's franchise + this branch's ACTIVE rules
  const scopedRules = state.rules.filter((r) => {
    if (r.status !== 'ACTIVE') return false;
    if (r.scopeType === 'HQ') return true;
    if (r.scopeType === 'FRANCHISE') return Boolean(params.franchiseId && r.scopeId === params.franchiseId);
    if (r.scopeType === 'BRANCH') return r.scopeId === params.branchId;
    return false;
  });

  const scopedPromos = state.promotions.filter((p) => {
    if (!p.active) return false;
    if (p.scopeType === 'HQ') return true;
    if (p.scopeType === 'FRANCHISE') return Boolean(params.franchiseId && p.scopeId === params.franchiseId);
    if (p.scopeType === 'BRANCH') return p.scopeId === params.branchId;
    return false;
  });

  const policyClone = clonePlain(state.policy);
  // Strip other branches' guardrails for strict branch isolation
  const branchGuardrail = policyClone.branchGuardrails[params.branchId];
  policyClone.branchGuardrails = branchGuardrail ? { [params.branchId]: branchGuardrail } : {};

  const fiscalTaxRateBps = Math.max(0, Math.round(policyClone.defaultTaxRateBps || 0));
  const unsigned = {
    bundleVersion: state.version,
    tenantId,
    branchId: params.branchId,
    franchiseId: params.franchiseId,
    generatedAt,
    expiresAt,
    currencyCode: policyClone.currencyCode,
    fiscalTaxConfigured: fiscalTaxRateBps > 0,
    fiscalTaxRateBps,
    policy: policyClone,
    rules: clonePlain(scopedRules),
    promotions: clonePlain(scopedPromos),
  };

  const digest = sha256Hex(unsigned);
  return {
    ...unsigned,
    signatureSha256: digest,
    checksumSha256: digest,
  };
}

export function verifyOfflineLanPriceBookBundle(
  bundle: OfflineLanPriceBookBundle,
  atIso?: string
): { valid: boolean; reason?: string } {
  const { signatureSha256, checksumSha256, ...unsigned } = bundle;
  const expected = sha256Hex(unsigned);
  if (expected !== signatureSha256 || (checksumSha256 && expected !== checksumSha256)) {
    return { valid: false, reason: 'SIGNATURE_MISMATCH' };
  }
  const checkMs = Date.parse(atIso || new Date().toISOString());
  const expiresMs = Date.parse(bundle.expiresAt);
  if (Number.isFinite(checkMs) && Number.isFinite(expiresMs) && checkMs > expiresMs) {
    return { valid: false, reason: 'BUNDLE_EXPIRED' };
  }
  return { valid: true };
}

export function resolvePriceFromOfflineBundle(
  bundle: OfflineLanPriceBookBundle,
  params: {
    lines: OrderPricingLineInput[];
    branchName: string;
    channel: PricingChannel;
    happyHourActive?: boolean;
    priceLevel?: PriceLevel;
    promoCodes?: string[];
    deliveryFeeOverridePaisa?: number;
    atIso?: string;
  }
):
  | { ok: true; pricing: CalculatedOrderPricing }
  | { ok: false; error: string } {
  const check = verifyOfflineLanPriceBookBundle(bundle, params.atIso);
  if (!check.valid) {
    return { ok: false, error: check.reason || 'INVALID_BUNDLE' };
  }
  const pricing = calculateUnifiedOrderPricingFromConfig({
    tenantId: bundle.tenantId,
    policy: bundle.policy,
    rules: bundle.rules,
    promotions: bundle.promotions,
    lines: params.lines,
    branchName: params.branchName,
    branchId: bundle.branchId,
    franchiseId: bundle.franchiseId,
    channel: params.channel,
    happyHourActive: params.happyHourActive,
    priceLevel: params.priceLevel,
    promoCodes: params.promoCodes,
    deliveryFeeOverridePaisa: params.deliveryFeeOverridePaisa,
    atIso: params.atIso,
  });
  return { ok: true, pricing };
}

export function recordTerminalBundleAck(
  tenantId: string,
  input: Omit<TerminalBundleAckRecord, 'tenantId' | 'updatedAt'>
): { ok: true; ack: TerminalBundleAckRecord } | { ok: false; error: string; message: string } {
  if (!input.branchId?.trim() || !input.terminalId?.trim()) {
    return { ok: false, error: 'INVALID_ACK', message: 'branchId and terminalId are required.' };
  }
  if (!VALID_BUNDLE_ACK_STATUSES.has(input.status)) {
    return { ok: false, error: 'INVALID_PRICING_ENUM', message: `Invalid bundle ack status "${input.status}".` };
  }
  const state = getTenantUnifiedPricingState(tenantId);
  if (!state.terminalBundleAcks) state.terminalBundleAcks = {};
  const record: TerminalBundleAckRecord = {
    ...input,
    tenantId,
    updatedAt: new Date().toISOString(),
  };
  state.terminalBundleAcks[`${input.branchId}:${input.terminalId}`] = record;
  return { ok: true, ack: clonePlain(record) };
}

export function listTerminalBundleAcks(
  tenantId: string,
  branchId?: string
): TerminalBundleAckRecord[] {
  const state = getTenantUnifiedPricingState(tenantId);
  const all = Object.values(state.terminalBundleAcks || {});
  const filtered = branchId ? all.filter((a) => a.branchId === branchId) : all;
  return clonePlain(filtered);
}
