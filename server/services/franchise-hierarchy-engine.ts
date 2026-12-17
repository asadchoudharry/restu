import crypto from 'node:crypto';
import { DurableTenantStore } from './durable-module-store.ts';
import type { FeatureModuleCode } from './feature-modules-engine.ts';
import {
  CANONICAL_OWNER_RATES_PAISA,
  assertNonNegativePaisa,
  resolveTenantEntitlements,
} from './unified-billing-entitlements.ts';
import {
  resolveUnifiedItemPrice,
  type PricingChannel,
  type ResolvedItemPriceResult,
} from './unified-franchise-pricing-engine.ts';

// ============================================================================
// Types
// ============================================================================

export type LegalEntityRole = 'FRANCHISOR_HQ' | 'FRANCHISEE';
export type TaxPayerStatus = 'FILER' | 'NON_FILER' | 'UNREGISTERED';
export type AgreementStatus = 'INVITED' | 'ACTIVE' | 'SUSPENDED' | 'TERMINATED' | 'TRANSFERRED';
export type HqReportingScope = 'NONE' | 'AGGREGATED_ONLY' | 'DELEGATED_DETAIL';
export type OutletType = 'COMPANY_BRANCH' | 'FRANCHISE_OUTLET' | 'CLOUD_KITCHEN';
export type OutletStatus = 'ACTIVE' | 'SUSPENDED' | 'TRANSFERRED' | 'CLOSED';
export type BillingMode = 'HQ_CONSOLIDATED' | 'FRANCHISEE_DIRECT' | 'HYBRID_SPLIT';
export type ModuleEnforcementLevel = 'MANDATORY' | 'OPTIONAL' | 'PROHIBITED';
export type RoyaltyBase = 'NET_SALES_EX_TAX' | 'GROSS_SALES';
export type RoyaltyTag = 'ROYALTYABLE' | 'EXEMPT';
export type RoyaltyLineType = 'SALE' | 'RETURN_REVERSAL' | 'ADJUSTMENT';
export type StatementStatus = 'DRAFT' | 'ISSUED' | 'DISPUTED' | 'RESOLVED' | 'SETTLED';

export const FRANCHISE_LIABILITY_ACCOUNTS = Object.freeze({
  ROYALTY_PAYABLE: '2320',
  MARKETING_FUND_LIABILITY: '2325',
  SAAS_SUBSCRIPTION_REVENUE: '4010',
});

export interface LegalEntityRecord {
  id: string;
  tenantId: string;
  entityRole: LegalEntityRole;
  legalName: string;
  taxRegistrationNo?: string;
  strnNo?: string;
  jurisdictionCode: string;
  taxPayerStatus: TaxPayerStatus;
  invoiceEmail: string;
  billingAddress: string;
  currency: 'PKR';
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface FranchiseNetworkRecord {
  id: string;
  tenantId: string;
  hqLegalEntityId: string;
  networkCode: string;
  networkName: string;
  franchiseHqMonthlyPaisa: number; // Default 1,500,000 (Rs 15,000), Super-Admin settable
  outletMonthlyPaisa: number;      // Default 1,000,000 (Rs 10,000), Super-Admin settable
  currency: 'PKR';
  status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  createdAt: string;
  updatedAt: string;
}

export interface TransferHistoryEntry {
  id: string;
  fromLegalEntityId: string;
  toLegalEntityId: string;
  fromAgreementId?: string | null;
  toAgreementId?: string | null;
  reason: string;
  actorId: string;
  transferredAt: string;
}

export interface FranchiseAgreementRecord {
  id: string;
  tenantId: string;
  networkId: string;
  franchiseeTenantId: string;
  franchiseeLegalEntityId: string;
  agreementCode: string;
  status: AgreementStatus;
  hqReportingScope: HqReportingScope;
  effectiveFrom: string;
  effectiveTo: string | null;
  acceptedAt: string | null;
  acceptedBy: string | null;
  transferHistory: TransferHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface OutletRelationshipRecord {
  id: string;
  tenantId: string;
  networkId: string;
  agreementId: string | null;
  outletTenantId: string;
  outletCode: string;
  outletName: string;
  outletType: OutletType;
  legalEntityId: string;
  status: OutletStatus;
  transferHistory: TransferHistoryEntry[];
  effectiveFrom: string;
  effectiveTo: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PayerAllocationVersion {
  id: string;
  tenantId: string;
  agreementId: string;
  versionNumber: number;
  billingMode: BillingMode;
  hqShareBps: number;
  franchiseeShareBps: number;
  franchiseHqFeePaisa: number;
  outletFeePaisa: number;
  status: 'DRAFT' | 'ACTIVE' | 'SUPERSEDED';
  effectiveFrom: string;
  effectiveTo: string | null;
  publishedBy: string;
  createdAt: string;
}

export interface FranchiseModulePolicy {
  id: string;
  tenantId: string;
  networkId: string;
  moduleCode: FeatureModuleCode;
  enforcementLevel: ModuleEnforcementLevel;
  allowLocalMenuOverride: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
  publishedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface RoyaltyRuleVersion {
  id: string;
  tenantId: string;
  agreementId: string;
  versionNumber: number;
  royaltyBase: RoyaltyBase;
  royaltyRateBps: number;
  marketingFundRateBps: number;
  exemptTags: string[];
  status: 'DRAFT' | 'ACTIVE' | 'SUPERSEDED';
  effectiveFrom: string;
  effectiveTo: string | null;
  publishedBy: string;
  createdAt: string;
}

export interface RoyaltyLedgerLine {
  id: string;
  tenantId: string;
  agreementId: string;
  outletId: string;
  orderId: string;
  lineType: RoyaltyLineType;
  royaltyTag: RoyaltyTag;
  saleAmountPaisa: number;
  royaltyPaisa: number;
  marketingFundPaisa: number;
  royaltyLiabilityAccount: string;
  fundLiabilityAccount: string;
  idempotencyKey?: string;
  notes?: string;
  createdAt: string;
}

export interface RoyaltyFundStatement {
  id: string;
  tenantId: string;
  agreementId: string;
  periodStart: string;
  periodEnd: string;
  royaltyableSalesPaisa: number;
  exemptSalesPaisa: number;
  returnsReversalPaisa: number;
  netRoyaltyDuePaisa: number;
  netMarketingFundDuePaisa: number;
  saasRevenueExcludedPaisa: number;
  royaltyLiabilityAccount: string;
  fundLiabilityAccount: string;
  status: StatementStatus;
  disputeReason?: string;
  disputeOpenedBy?: string;
  disputeOpenedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TenantFranchiseHierarchyState {
  legalEntities: LegalEntityRecord[];
  networks: FranchiseNetworkRecord[];
  agreements: FranchiseAgreementRecord[];
  outlets: OutletRelationshipRecord[];
  payerAllocations: PayerAllocationVersion[];
  modulePolicies: FranchiseModulePolicy[];
  royaltyRules: RoyaltyRuleVersion[];
  royaltyLines: RoyaltyLedgerLine[];
  statements: RoyaltyFundStatement[];
  processedIdempotencyKeys: Record<string, string>;
}

const hierarchyStore = new DurableTenantStore<TenantFranchiseHierarchyState>('franchise_hierarchy');

export function getTenantFranchiseHierarchyState(tenantId: string): TenantFranchiseHierarchyState {
  let state = hierarchyStore.get(tenantId);
  if (!state) {
    state = {
      legalEntities: [],
      networks: [],
      agreements: [],
      outlets: [],
      payerAllocations: [],
      modulePolicies: [],
      royaltyRules: [],
      royaltyLines: [],
      statements: [],
      processedIdempotencyKeys: {},
    };
    hierarchyStore.set(tenantId, state);
    state = hierarchyStore.get(tenantId)!;
  }
  return state;
}

function saveState(tenantId: string, state: TenantFranchiseHierarchyState): void {
  hierarchyStore.set(tenantId, state);
}

// ============================================================================
// Integer Arithmetic Helper (Deterministic Half-Up BPS)
// ============================================================================

export function computeBpsPaisa(amountPaisa: number, bps: number): number {
  if (!Number.isSafeInteger(amountPaisa)) {
    throw new Error('INVALID_PAISA_AMOUNT: amountPaisa must be a safe integer');
  }
  if (!Number.isSafeInteger(bps) || bps < 0 || bps > 10_000) {
    throw new Error('INVALID_BPS: bps must be an integer between 0 and 10000');
  }
  const sign = amountPaisa < 0 ? -1 : 1;
  const abs = Math.abs(amountPaisa);
  const rounded = Math.floor((abs * bps + 5_000) / 10_000);
  return sign * rounded;
}

// ============================================================================
// Strict Isolation Cache Key Builder
// ============================================================================

export function buildIsolatedCacheKey(params: {
  tenantId: string;
  legalEntityId?: string | null;
  branchId?: string | null;
  resource: string;
}): string {
  const t = String(params.tenantId || '').trim();
  if (!t) throw new Error('TENANT_SCOPE_REQUIRED');
  const le = String(params.legalEntityId || 'ALL_ENTITIES').trim();
  const br = String(params.branchId || 'ALL_BRANCHES').trim();
  const res = String(params.resource || '').trim();
  return `zillbill:v1:t=${t}:le=${le}:br=${br}:res=${res}`;
}

// ============================================================================
// 1. Legal Entity & Franchise Network Hierarchy
// ============================================================================

export function createLegalEntity(
  tenantId: string,
  input: {
    entityRole: LegalEntityRole;
    legalName: string;
    taxRegistrationNo?: string;
    strnNo?: string;
    jurisdictionCode?: string;
    taxPayerStatus?: TaxPayerStatus;
    invoiceEmail: string;
    billingAddress?: string;
  }
): LegalEntityRecord {
  const legalName = String(input.legalName || '').trim();
  const invoiceEmail = String(input.invoiceEmail || '').trim();
  if (!legalName) throw new Error('INVALID_LEGAL_NAME: legalName is required');
  if (!invoiceEmail || !invoiceEmail.includes('@')) {
    throw new Error('INVALID_INVOICE_EMAIL: Valid invoiceEmail is required');
  }
  const nowIso = new Date().toISOString();
  const rec: LegalEntityRecord = {
    id: `le-${crypto.randomUUID().slice(0, 10)}`,
    tenantId,
    entityRole: input.entityRole,
    legalName,
    taxRegistrationNo: input.taxRegistrationNo?.trim() || undefined,
    strnNo: input.strnNo?.trim() || undefined,
    jurisdictionCode: (input.jurisdictionCode || 'PK').trim().toUpperCase(),
    taxPayerStatus: input.taxPayerStatus || 'UNREGISTERED',
    invoiceEmail,
    billingAddress: String(input.billingAddress || '').trim(),
    currency: 'PKR',
    active: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  const state = getTenantFranchiseHierarchyState(tenantId);
  state.legalEntities.push(rec);
  saveState(tenantId, state);
  return rec;
}

export function createFranchiseNetwork(
  tenantId: string,
  input: {
    hqLegalEntityId: string;
    networkCode: string;
    networkName: string;
    franchiseHqMonthlyPaisa?: number;
    outletMonthlyPaisa?: number;
  }
): FranchiseNetworkRecord {
  const state = getTenantFranchiseHierarchyState(tenantId);
  const hqEntity = state.legalEntities.find(
    (e) => e.id === input.hqLegalEntityId && e.entityRole === 'FRANCHISOR_HQ'
  );
  if (!hqEntity) {
    throw new Error('HQ_LEGAL_ENTITY_NOT_FOUND: Valid FRANCHISOR_HQ legal entity is required');
  }
  const networkCode = String(input.networkCode || '').trim().toUpperCase();
  const networkName = String(input.networkName || '').trim();
  if (!networkCode || !networkName) {
    throw new Error('INVALID_NETWORK: networkCode and networkName are required');
  }
  if (state.networks.some((n) => n.networkCode === networkCode)) {
    const err = new Error(`NETWORK_EXISTS: Network ${networkCode} already exists`) as Error & { statusCode?: number };
    err.statusCode = 409;
    throw err;
  }
  const hqFee =
    input.franchiseHqMonthlyPaisa !== undefined
      ? assertNonNegativePaisa(input.franchiseHqMonthlyPaisa, 'franchiseHqMonthlyPaisa')
      : CANONICAL_OWNER_RATES_PAISA.franchiseHq;
  const outletFee =
    input.outletMonthlyPaisa !== undefined
      ? assertNonNegativePaisa(input.outletMonthlyPaisa, 'outletMonthlyPaisa')
      : CANONICAL_OWNER_RATES_PAISA.franchiseOutlet;

  const nowIso = new Date().toISOString();
  const net: FranchiseNetworkRecord = {
    id: `fnet-${crypto.randomUUID().slice(0, 10)}`,
    tenantId,
    hqLegalEntityId: hqEntity.id,
    networkCode,
    networkName,
    franchiseHqMonthlyPaisa: hqFee,
    outletMonthlyPaisa: outletFee,
    currency: 'PKR',
    status: 'ACTIVE',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  state.networks.push(net);
  saveState(tenantId, state);
  return net;
}

export function updateFranchiseNetworkRates(
  tenantId: string,
  input: {
    networkId: string;
    franchiseHqMonthlyPaisa?: number;
    outletMonthlyPaisa?: number;
  }
): FranchiseNetworkRecord {
  const state = getTenantFranchiseHierarchyState(tenantId);
  const net = state.networks.find((n) => n.id === input.networkId);
  if (!net) throw new Error('NETWORK_NOT_FOUND');
  if (input.franchiseHqMonthlyPaisa !== undefined) {
    net.franchiseHqMonthlyPaisa = assertNonNegativePaisa(input.franchiseHqMonthlyPaisa, 'franchiseHqMonthlyPaisa');
  }
  if (input.outletMonthlyPaisa !== undefined) {
    net.outletMonthlyPaisa = assertNonNegativePaisa(input.outletMonthlyPaisa, 'outletMonthlyPaisa');
  }
  net.updatedAt = new Date().toISOString();
  saveState(tenantId, state);
  return net;
}

export function inviteFranchisee(
  tenantId: string,
  input: {
    networkId: string;
    franchiseeTenantId: string;
    franchiseeLegalEntityId: string;
    agreementCode: string;
    hqReportingScope?: HqReportingScope;
    effectiveFrom?: string;
  }
): FranchiseAgreementRecord {
  const state = getTenantFranchiseHierarchyState(tenantId);
  const net = state.networks.find((n) => n.id === input.networkId);
  if (!net) throw new Error('NETWORK_NOT_FOUND');
  const franchiseeEntity = state.legalEntities.find(
    (e) => e.id === input.franchiseeLegalEntityId && e.entityRole === 'FRANCHISEE'
  );
  if (!franchiseeEntity) {
    throw new Error('FRANCHISEE_ENTITY_NOT_FOUND: Independent FRANCHISEE legal entity is required');
  }
  const agreementCode = String(input.agreementCode || '').trim().toUpperCase();
  if (!agreementCode) throw new Error('INVALID_AGREEMENT_CODE');
  if (state.agreements.some((a) => a.agreementCode === agreementCode)) {
    const err = new Error(`AGREEMENT_EXISTS: ${agreementCode}`) as Error & { statusCode?: number };
    err.statusCode = 409;
    throw err;
  }

  const nowIso = new Date().toISOString();
  const ag: FranchiseAgreementRecord = {
    id: `fag-${crypto.randomUUID().slice(0, 10)}`,
    tenantId,
    networkId: net.id,
    franchiseeTenantId: String(input.franchiseeTenantId || '').trim(),
    franchiseeLegalEntityId: franchiseeEntity.id,
    agreementCode,
    status: 'INVITED',
    hqReportingScope: input.hqReportingScope || 'AGGREGATED_ONLY',
    effectiveFrom: input.effectiveFrom || nowIso,
    effectiveTo: null,
    acceptedAt: null,
    acceptedBy: null,
    transferHistory: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  state.agreements.push(ag);
  saveState(tenantId, state);
  return ag;
}

export function acceptFranchiseInvitation(
  tenantId: string,
  input: { agreementId: string; acceptedBy: string }
): FranchiseAgreementRecord {
  const state = getTenantFranchiseHierarchyState(tenantId);
  const ag = state.agreements.find((a) => a.id === input.agreementId);
  if (!ag) throw new Error('AGREEMENT_NOT_FOUND');
  if (ag.status === 'ACTIVE') return ag;
  if (ag.status !== 'INVITED') {
    throw new Error(`INVALID_AGREEMENT_STATE: Cannot accept agreement in status ${ag.status}`);
  }
  const nowIso = new Date().toISOString();
  ag.status = 'ACTIVE';
  ag.acceptedAt = nowIso;
  ag.acceptedBy = input.acceptedBy;
  ag.updatedAt = nowIso;
  saveState(tenantId, state);
  return ag;
}

export function registerOutlet(
  tenantId: string,
  input: {
    networkId: string;
    agreementId?: string | null;
    outletTenantId: string;
    outletCode: string;
    outletName: string;
    outletType: OutletType;
    legalEntityId: string;
  }
): OutletRelationshipRecord {
  const state = getTenantFranchiseHierarchyState(tenantId);
  const net = state.networks.find((n) => n.id === input.networkId);
  if (!net) throw new Error('NETWORK_NOT_FOUND');
  const entity = state.legalEntities.find((e) => e.id === input.legalEntityId);
  if (!entity) throw new Error('LEGAL_ENTITY_NOT_FOUND');
  const outletCode = String(input.outletCode || '').trim().toUpperCase();
  if (!outletCode || !input.outletName?.trim()) throw new Error('INVALID_OUTLET');
  if (state.outlets.some((o) => o.networkId === net.id && o.outletCode === outletCode)) {
    const err = new Error(`OUTLET_CODE_EXISTS: ${outletCode}`) as Error & { statusCode?: number };
    err.statusCode = 409;
    throw err;
  }
  const nowIso = new Date().toISOString();
  const outlet: OutletRelationshipRecord = {
    id: `fout-${crypto.randomUUID().slice(0, 10)}`,
    tenantId,
    networkId: net.id,
    agreementId: input.agreementId ?? null,
    outletTenantId: String(input.outletTenantId || tenantId).trim(),
    outletCode,
    outletName: input.outletName.trim(),
    outletType: input.outletType,
    legalEntityId: entity.id,
    status: 'ACTIVE',
    transferHistory: [],
    effectiveFrom: nowIso,
    effectiveTo: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  state.outlets.push(outlet);
  saveState(tenantId, state);
  return outlet;
}

/**
 * Transfers an outlet to a new legal entity / agreement while retaining full immutable transfer history.
 */
export function transferOutletOwnership(
  tenantId: string,
  input: {
    outletId: string;
    toLegalEntityId: string;
    toAgreementId?: string | null;
    reason: string;
    actorId: string;
  }
): OutletRelationshipRecord {
  const state = getTenantFranchiseHierarchyState(tenantId);
  const outlet = state.outlets.find((o) => o.id === input.outletId);
  if (!outlet) throw new Error('OUTLET_NOT_FOUND');
  const targetEntity = state.legalEntities.find((e) => e.id === input.toLegalEntityId);
  if (!targetEntity) throw new Error('TARGET_LEGAL_ENTITY_NOT_FOUND');

  const nowIso = new Date().toISOString();
  outlet.transferHistory.push({
    id: `xfer-${crypto.randomUUID().slice(0, 8)}`,
    fromLegalEntityId: outlet.legalEntityId,
    toLegalEntityId: targetEntity.id,
    fromAgreementId: outlet.agreementId,
    toAgreementId: input.toAgreementId ?? null,
    reason: String(input.reason || 'Ownership transfer').trim(),
    actorId: input.actorId,
    transferredAt: nowIso,
  });
  outlet.legalEntityId = targetEntity.id;
  outlet.agreementId = input.toAgreementId ?? null;
  outlet.updatedAt = nowIso;
  saveState(tenantId, state);
  return outlet;
}

// ============================================================================
// 2. Billing Modes & Effective-Dated Payer Allocation (Zero Duplicate Charges)
// ============================================================================

export function publishPayerAllocationVersion(
  tenantId: string,
  input: {
    agreementId: string;
    billingMode: BillingMode;
    hqShareBps?: number;
    franchiseeShareBps?: number;
    franchiseHqFeePaisa?: number;
    outletFeePaisa?: number;
    effectiveFrom?: string;
    publishedBy: string;
  }
): PayerAllocationVersion {
  const state = getTenantFranchiseHierarchyState(tenantId);
  const ag = state.agreements.find((a) => a.id === input.agreementId);
  if (!ag) throw new Error('AGREEMENT_NOT_FOUND');
  const net = state.networks.find((n) => n.id === ag.networkId);
  if (!net) throw new Error('NETWORK_NOT_FOUND');

  let hqShareBps: number;
  let franchiseeShareBps: number;
  if (input.billingMode === 'HQ_CONSOLIDATED') {
    hqShareBps = 10_000;
    franchiseeShareBps = 0;
  } else if (input.billingMode === 'FRANCHISEE_DIRECT') {
    hqShareBps = 0;
    franchiseeShareBps = 10_000;
  } else if (input.billingMode === 'HYBRID_SPLIT') {
    hqShareBps = Math.round(Number(input.hqShareBps ?? 5_000));
    franchiseeShareBps = Math.round(Number(input.franchiseeShareBps ?? 10_000 - hqShareBps));
    if (hqShareBps < 0 || franchiseeShareBps < 0 || hqShareBps + franchiseeShareBps !== 10_000) {
      throw new Error('INVALID_SPLIT_BPS: hqShareBps + franchiseeShareBps must equal 10000');
    }
  } else {
    throw new Error(`INVALID_BILLING_MODE: ${String(input.billingMode)}`);
  }

  const hqFee =
    input.franchiseHqFeePaisa !== undefined
      ? assertNonNegativePaisa(input.franchiseHqFeePaisa, 'franchiseHqFeePaisa')
      : net.franchiseHqMonthlyPaisa;
  const outletFee =
    input.outletFeePaisa !== undefined
      ? assertNonNegativePaisa(input.outletFeePaisa, 'outletFeePaisa')
      : net.outletMonthlyPaisa;

  const existing = state.payerAllocations
    .filter((p) => p.agreementId === ag.id)
    .sort((a, b) => b.versionNumber - a.versionNumber);
  const nextVersion = (existing[0]?.versionNumber ?? 0) + 1;
  const nowIso = new Date().toISOString();
  const effectiveFrom = input.effectiveFrom || nowIso;

  for (const prev of existing) {
    if (prev.status === 'ACTIVE') {
      prev.status = 'SUPERSEDED';
      prev.effectiveTo = effectiveFrom;
    }
  }

  const alloc: PayerAllocationVersion = {
    id: `palloc-${crypto.randomUUID().slice(0, 10)}`,
    tenantId,
    agreementId: ag.id,
    versionNumber: nextVersion,
    billingMode: input.billingMode,
    hqShareBps,
    franchiseeShareBps,
    franchiseHqFeePaisa: hqFee,
    outletFeePaisa: outletFee,
    status: 'ACTIVE',
    effectiveFrom,
    effectiveTo: null,
    publishedBy: input.publishedBy,
    createdAt: nowIso,
  };
  state.payerAllocations.push(alloc);
  saveState(tenantId, state);
  return alloc;
}

/**
 * Computes exact integer-paisa billing allocation across HQ and Franchisee legal entities.
 * Guarantees: hqPayablePaisa + franchiseePayablePaisa === grossBillablePaisa (zero duplicate charge).
 */
export function previewBillingModeAllocation(
  tenantId: string,
  input: {
    agreementId: string;
    outletCount?: number;
    includeHqPlatformFee?: boolean;
  }
) {
  const state = getTenantFranchiseHierarchyState(tenantId);
  const ag = state.agreements.find((a) => a.id === input.agreementId);
  if (!ag) throw new Error('AGREEMENT_NOT_FOUND');
  const net = state.networks.find((n) => n.id === ag.networkId)!;
  const hqEntity = state.legalEntities.find((e) => e.id === net.hqLegalEntityId)!;
  const franchiseeEntity = state.legalEntities.find((e) => e.id === ag.franchiseeLegalEntityId)!;

  const activeAlloc = state.payerAllocations
    .filter((p) => p.agreementId === ag.id && p.status === 'ACTIVE')
    .sort((a, b) => b.versionNumber - a.versionNumber)[0];

  const mode: BillingMode = activeAlloc?.billingMode || 'HQ_CONSOLIDATED';
  const hqShareBps = activeAlloc?.hqShareBps ?? 10_000;
  const franchiseeShareBps = activeAlloc?.franchiseeShareBps ?? 0;
  const hqFeePaisa = activeAlloc?.franchiseHqFeePaisa ?? net.franchiseHqMonthlyPaisa;
  const outletFeePaisa = activeAlloc?.outletFeePaisa ?? net.outletMonthlyPaisa;

  const activeOutlets =
    input.outletCount !== undefined
      ? Math.max(0, Math.round(input.outletCount))
      : state.outlets.filter((o) => o.agreementId === ag.id && o.status === 'ACTIVE').length;

  const outletsSubtotalPaisa = activeOutlets * outletFeePaisa;
  const hqPlatformSubtotalPaisa = input.includeHqPlatformFee ? hqFeePaisa : 0;
  const grossBillablePaisa = outletsSubtotalPaisa + hqPlatformSubtotalPaisa;

  // Deterministic split with zero rounding drift: franchisee gets rounded share, HQ absorbs exact remainder
  const franchiseePayablePaisa = computeBpsPaisa(grossBillablePaisa, franchiseeShareBps);
  const hqPayablePaisa = grossBillablePaisa - franchiseePayablePaisa;

  return {
    agreementId: ag.id,
    billingMode: mode,
    allocationVersion: activeAlloc?.versionNumber ?? 0,
    hqShareBps,
    franchiseeShareBps,
    activeOutlets,
    outletFeePaisa,
    hqFeePaisa,
    grossBillablePaisa,
    hqRecipient: {
      legalEntityId: hqEntity.id,
      legalName: hqEntity.legalName,
      taxRegistrationNo: hqEntity.taxRegistrationNo ?? null,
      invoiceEmail: hqEntity.invoiceEmail,
      payablePaisa: hqPayablePaisa,
    },
    franchiseeRecipient: {
      legalEntityId: franchiseeEntity.id,
      legalName: franchiseeEntity.legalName,
      taxRegistrationNo: franchiseeEntity.taxRegistrationNo ?? null,
      invoiceEmail: franchiseeEntity.invoiceEmail,
      payablePaisa: franchiseePayablePaisa,
    },
    balanced: hqPayablePaisa + franchiseePayablePaisa === grossBillablePaisa,
    duplicateChargePrevented: true,
    currency: 'PKR' as const,
  };
}

// ============================================================================
// 3. 3-Level Module & Menu Inheritance (Mandatory Rules Cannot Be Weakened)
// ============================================================================

export function publishFranchiseModulePolicy(
  tenantId: string,
  input: {
    networkId: string;
    moduleCode: FeatureModuleCode;
    enforcementLevel: ModuleEnforcementLevel;
    allowLocalMenuOverride?: boolean;
    publishedBy: string;
  }
): FranchiseModulePolicy {
  const state = getTenantFranchiseHierarchyState(tenantId);
  const net = state.networks.find((n) => n.id === input.networkId);
  if (!net) throw new Error('NETWORK_NOT_FOUND');

  const nowIso = new Date().toISOString();
  const existing = state.modulePolicies.find(
    (p) => p.networkId === net.id && p.moduleCode === input.moduleCode
  );
  if (existing) {
    existing.enforcementLevel = input.enforcementLevel;
    if (input.allowLocalMenuOverride !== undefined) {
      existing.allowLocalMenuOverride = Boolean(input.allowLocalMenuOverride);
    }
    existing.publishedBy = input.publishedBy;
    existing.updatedAt = nowIso;
    saveState(tenantId, state);
    return existing;
  }

  const pol: FranchiseModulePolicy = {
    id: `fmp-${crypto.randomUUID().slice(0, 10)}`,
    tenantId,
    networkId: net.id,
    moduleCode: input.moduleCode,
    enforcementLevel: input.enforcementLevel,
    allowLocalMenuOverride: input.allowLocalMenuOverride !== false,
    effectiveFrom: nowIso,
    effectiveTo: null,
    publishedBy: input.publishedBy,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  state.modulePolicies.push(pol);
  saveState(tenantId, state);
  return pol;
}

/**
 * Evaluates 3-level inheritance: Platform Eligibility -> Franchisor Mandatory -> Franchisee/Branch Override.
 * Attempting to weaken/disable a MANDATORY franchisor module throws 403 MANDATORY_FRANCHISE_RULE_VIOLATION.
 */
export function resolveFranchiseEffectiveModules(
  tenantId: string,
  input: {
    networkId: string;
    franchiseeTenantId: string;
    localOverrides?: Partial<Record<FeatureModuleCode, boolean>>;
  }
) {
  const state = getTenantFranchiseHierarchyState(tenantId);
  const policies = state.modulePolicies.filter((p) => p.networkId === input.networkId);
  const platformEntitlements = resolveTenantEntitlements(input.franchiseeTenantId);
  const localOverrides = input.localOverrides || {};

  // Reject any attempt to weaken a MANDATORY or PROHIBITED franchisor policy
  for (const pol of policies) {
    if (pol.enforcementLevel === 'MANDATORY' && localOverrides[pol.moduleCode] === false) {
      const err = new Error(
        `MANDATORY_FRANCHISE_RULE_VIOLATION: Module ${pol.moduleCode} is mandatory for this franchise network and cannot be disabled locally`
      ) as Error & { statusCode?: number; code?: string };
      err.statusCode = 403;
      err.code = 'MANDATORY_FRANCHISE_RULE_VIOLATION';
      throw err;
    }
    if (pol.enforcementLevel === 'PROHIBITED' && localOverrides[pol.moduleCode] === true) {
      const err = new Error(
        `MANDATORY_FRANCHISE_RULE_VIOLATION: Module ${pol.moduleCode} is prohibited by franchisor network policy`
      ) as Error & { statusCode?: number; code?: string };
      err.statusCode = 403;
      err.code = 'MANDATORY_FRANCHISE_RULE_VIOLATION';
      throw err;
    }
  }

  const policyMap = new Map(policies.map((p) => [p.moduleCode, p]));
  const effective = platformEntitlements.modules.map((mod) => {
    const pol = policyMap.get(mod.moduleCode);
    if (pol?.enforcementLevel === 'MANDATORY') {
      return { moduleCode: mod.moduleCode, enabled: true, source: 'FRANCHISOR_MANDATORY' as const };
    }
    if (pol?.enforcementLevel === 'PROHIBITED') {
      return { moduleCode: mod.moduleCode, enabled: false, source: 'FRANCHISOR_PROHIBITED' as const };
    }
    if (localOverrides[mod.moduleCode] !== undefined) {
      return {
        moduleCode: mod.moduleCode,
        enabled: Boolean(localOverrides[mod.moduleCode]),
        source: 'FRANCHISEE_OVERRIDE' as const,
      };
    }
    return {
      moduleCode: mod.moduleCode,
      enabled: mod.enabled,
      source: 'PLATFORM_ENTITLEMENT' as const,
    };
  });

  return {
    networkId: input.networkId,
    franchiseeTenantId: input.franchiseeTenantId,
    effective,
  };
}

/**
 * Reuses the existing Unified Franchise Pricing Engine (no rebuild!) for 3-level HQ -> Franchise -> Branch menu pricing.
 */
export function resolveFranchiseMenuPrice(
  tenantId: string,
  input: Parameters<typeof resolveUnifiedItemPrice>[1]
): ResolvedItemPriceResult {
  return resolveUnifiedItemPrice(tenantId, input);
}

// ============================================================================
// 4. Royalty & Marketing Fund Rules, Ledger Lines, Returns & Statements
// ============================================================================

export function publishRoyaltyRuleVersion(
  tenantId: string,
  input: {
    agreementId: string;
    royaltyBase?: RoyaltyBase;
    royaltyRateBps: number;
    marketingFundRateBps: number;
    exemptTags?: string[];
    effectiveFrom?: string;
    publishedBy: string;
  }
): RoyaltyRuleVersion {
  const state = getTenantFranchiseHierarchyState(tenantId);
  const ag = state.agreements.find((a) => a.id === input.agreementId);
  if (!ag) throw new Error('AGREEMENT_NOT_FOUND');

  if (!Number.isSafeInteger(input.royaltyRateBps) || input.royaltyRateBps < 0 || input.royaltyRateBps > 10_000) {
    throw new Error('INVALID_ROYALTY_BPS');
  }
  if (
    !Number.isSafeInteger(input.marketingFundRateBps) ||
    input.marketingFundRateBps < 0 ||
    input.marketingFundRateBps > 10_000
  ) {
    throw new Error('INVALID_MARKETING_FUND_BPS');
  }

  const existing = state.royaltyRules
    .filter((r) => r.agreementId === ag.id)
    .sort((a, b) => b.versionNumber - a.versionNumber);
  const nextVersion = (existing[0]?.versionNumber ?? 0) + 1;
  const nowIso = new Date().toISOString();
  const effectiveFrom = input.effectiveFrom || nowIso;

  for (const prev of existing) {
    if (prev.status === 'ACTIVE') {
      prev.status = 'SUPERSEDED';
      prev.effectiveTo = effectiveFrom;
    }
  }

  const rule: RoyaltyRuleVersion = {
    id: `rrv-${crypto.randomUUID().slice(0, 10)}`,
    tenantId,
    agreementId: ag.id,
    versionNumber: nextVersion,
    royaltyBase: input.royaltyBase || 'NET_SALES_EX_TAX',
    royaltyRateBps: input.royaltyRateBps,
    marketingFundRateBps: input.marketingFundRateBps,
    exemptTags: input.exemptTags?.length ? input.exemptTags : ['EXEMPT'],
    status: 'ACTIVE',
    effectiveFrom,
    effectiveTo: null,
    publishedBy: input.publishedBy,
    createdAt: nowIso,
  };
  state.royaltyRules.push(rule);
  saveState(tenantId, state);
  return rule;
}

export function recordRoyaltySaleOrder(
  tenantId: string,
  input: {
    agreementId: string;
    outletId: string;
    orderId: string;
    idempotencyKey?: string;
    lines: Array<{
      amountPaisa: number;
      royaltyTag: RoyaltyTag;
      notes?: string;
    }>;
  }
): { idempotentReplay: boolean; lines: RoyaltyLedgerLine[] } {
  const state = getTenantFranchiseHierarchyState(tenantId);
  if (input.idempotencyKey && state.processedIdempotencyKeys[input.idempotencyKey]) {
    const existingLines = state.royaltyLines.filter((l) => l.orderId === input.orderId && l.lineType === 'SALE');
    return { idempotentReplay: true, lines: existingLines };
  }

  const rule = state.royaltyRules
    .filter((r) => r.agreementId === input.agreementId && r.status === 'ACTIVE')
    .sort((a, b) => b.versionNumber - a.versionNumber)[0];
  if (!rule) throw new Error('ROYALTY_RULE_NOT_FOUND');

  const nowIso = new Date().toISOString();
  const created: RoyaltyLedgerLine[] = [];

  for (const item of input.lines) {
    const saleAmountPaisa = assertNonNegativePaisa(item.amountPaisa, 'amountPaisa');
    const isExempt = item.royaltyTag === 'EXEMPT';
    const royaltyPaisa = isExempt ? 0 : computeBpsPaisa(saleAmountPaisa, rule.royaltyRateBps);
    const marketingFundPaisa = isExempt ? 0 : computeBpsPaisa(saleAmountPaisa, rule.marketingFundRateBps);

    const rec: RoyaltyLedgerLine = {
      id: `rline-${crypto.randomUUID().slice(0, 10)}`,
      tenantId,
      agreementId: input.agreementId,
      outletId: input.outletId,
      orderId: input.orderId,
      lineType: 'SALE',
      royaltyTag: item.royaltyTag,
      saleAmountPaisa,
      royaltyPaisa,
      marketingFundPaisa,
      royaltyLiabilityAccount: FRANCHISE_LIABILITY_ACCOUNTS.ROYALTY_PAYABLE,
      fundLiabilityAccount: FRANCHISE_LIABILITY_ACCOUNTS.MARKETING_FUND_LIABILITY,
      idempotencyKey: input.idempotencyKey ? `${input.idempotencyKey}:${created.length}` : undefined,
      notes: item.notes,
      createdAt: nowIso,
    };
    state.royaltyLines.push(rec);
    created.push(rec);
  }

  if (input.idempotencyKey) {
    state.processedIdempotencyKeys[input.idempotencyKey] = nowIso;
  }
  saveState(tenantId, state);
  return { idempotentReplay: false, lines: created };
}

/**
 * Reverses royalty and marketing fund liabilities on returned/refunded orders by appending
 * exact negative RETURN_REVERSAL lines (original SALE lines remain immutable).
 */
export function recordRoyaltyReturnReversal(
  tenantId: string,
  input: {
    agreementId: string;
    outletId: string;
    orderId: string;
    returnAmountPaisa: number;
    royaltyTag: RoyaltyTag;
    idempotencyKey?: string;
    notes?: string;
  }
): RoyaltyLedgerLine {
  const state = getTenantFranchiseHierarchyState(tenantId);
  if (input.idempotencyKey && state.processedIdempotencyKeys[input.idempotencyKey]) {
    const existing = state.royaltyLines.find((l) => l.idempotencyKey === input.idempotencyKey);
    if (existing) return existing;
  }
  const rule = state.royaltyRules
    .filter((r) => r.agreementId === input.agreementId && r.status === 'ACTIVE')
    .sort((a, b) => b.versionNumber - a.versionNumber)[0];
  if (!rule) throw new Error('ROYALTY_RULE_NOT_FOUND');

  const absReturn = assertNonNegativePaisa(input.returnAmountPaisa, 'returnAmountPaisa');
  const isExempt = input.royaltyTag === 'EXEMPT';
  const revRoyalty = isExempt ? 0 : -computeBpsPaisa(absReturn, rule.royaltyRateBps);
  const revFund = isExempt ? 0 : -computeBpsPaisa(absReturn, rule.marketingFundRateBps);

  const nowIso = new Date().toISOString();
  const line: RoyaltyLedgerLine = {
    id: `rrev-${crypto.randomUUID().slice(0, 10)}`,
    tenantId,
    agreementId: input.agreementId,
    outletId: input.outletId,
    orderId: input.orderId,
    lineType: 'RETURN_REVERSAL',
    royaltyTag: input.royaltyTag,
    saleAmountPaisa: -absReturn,
    royaltyPaisa: revRoyalty,
    marketingFundPaisa: revFund,
    royaltyLiabilityAccount: FRANCHISE_LIABILITY_ACCOUNTS.ROYALTY_PAYABLE,
    fundLiabilityAccount: FRANCHISE_LIABILITY_ACCOUNTS.MARKETING_FUND_LIABILITY,
    idempotencyKey: input.idempotencyKey,
    notes: input.notes || 'Order return royalty reversal',
    createdAt: nowIso,
  };
  state.royaltyLines.push(line);
  if (input.idempotencyKey) state.processedIdempotencyKeys[input.idempotencyKey] = nowIso;
  saveState(tenantId, state);
  return line;
}

export function generateRoyaltyFundStatement(
  tenantId: string,
  input: {
    agreementId: string;
    periodStart: string;
    periodEnd: string;
    saasSubscriptionFeesPaisa?: number;
  }
): RoyaltyFundStatement {
  const state = getTenantFranchiseHierarchyState(tenantId);
  const ag = state.agreements.find((a) => a.id === input.agreementId);
  if (!ag) throw new Error('AGREEMENT_NOT_FOUND');

  const lines = state.royaltyLines.filter((l) => l.agreementId === ag.id);
  let royaltyableSalesPaisa = 0;
  let exemptSalesPaisa = 0;
  let returnsReversalPaisa = 0;
  let netRoyaltyDuePaisa = 0;
  let netMarketingFundDuePaisa = 0;

  for (const l of lines) {
    if (l.lineType === 'SALE') {
      if (l.royaltyTag === 'EXEMPT') exemptSalesPaisa += l.saleAmountPaisa;
      else royaltyableSalesPaisa += l.saleAmountPaisa;
    } else if (l.lineType === 'RETURN_REVERSAL') {
      returnsReversalPaisa += Math.abs(l.saleAmountPaisa);
    }
    netRoyaltyDuePaisa += l.royaltyPaisa;
    netMarketingFundDuePaisa += l.marketingFundPaisa;
  }

  const saasRevenueExcludedPaisa =
    input.saasSubscriptionFeesPaisa !== undefined
      ? assertNonNegativePaisa(input.saasSubscriptionFeesPaisa, 'saasSubscriptionFeesPaisa')
      : 0;

  const nowIso = new Date().toISOString();
  const stmt: RoyaltyFundStatement = {
    id: `fstmt-${crypto.randomUUID().slice(0, 10)}`,
    tenantId,
    agreementId: ag.id,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    royaltyableSalesPaisa,
    exemptSalesPaisa,
    returnsReversalPaisa,
    netRoyaltyDuePaisa,
    netMarketingFundDuePaisa,
    saasRevenueExcludedPaisa,
    royaltyLiabilityAccount: FRANCHISE_LIABILITY_ACCOUNTS.ROYALTY_PAYABLE,
    fundLiabilityAccount: FRANCHISE_LIABILITY_ACCOUNTS.MARKETING_FUND_LIABILITY,
    status: 'ISSUED',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  state.statements.unshift(stmt);
  saveState(tenantId, state);
  return stmt;
}

export function disputeRoyaltyStatement(
  tenantId: string,
  input: { statementId: string; reason: string; actorId: string }
): RoyaltyFundStatement {
  const state = getTenantFranchiseHierarchyState(tenantId);
  const stmt = state.statements.find((s) => s.id === input.statementId);
  if (!stmt) throw new Error('STATEMENT_NOT_FOUND');
  if (!input.reason?.trim()) throw new Error('DISPUTE_REASON_REQUIRED');
  const nowIso = new Date().toISOString();
  stmt.status = 'DISPUTED';
  stmt.disputeReason = input.reason.trim();
  stmt.disputeOpenedBy = input.actorId;
  stmt.disputeOpenedAt = nowIso;
  stmt.updatedAt = nowIso;
  saveState(tenantId, state);
  return stmt;
}

// ============================================================================
// 5. Strict Delegated HQ Reporting (Tenant & Legal-Entity Isolation)
// ============================================================================

export function getHqDelegatedReport(
  tenantId: string,
  input: { agreementId: string; requestingTenantId: string }
) {
  if (input.requestingTenantId !== tenantId) {
    const err = new Error('CROSS_TENANT_REPORT_DENIED') as Error & { statusCode?: number; code?: string };
    err.statusCode = 403;
    err.code = 'CROSS_TENANT_REPORT_DENIED';
    throw err;
  }
  const state = getTenantFranchiseHierarchyState(tenantId);
  const ag = state.agreements.find((a) => a.id === input.agreementId);
  if (!ag) throw new Error('AGREEMENT_NOT_FOUND');

  if (ag.hqReportingScope === 'NONE') {
    const err = new Error(
      'HQ_REPORTING_NOT_DELEGATED: Franchisee has not granted HQ reporting access on this agreement'
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = 403;
    err.code = 'HQ_REPORTING_NOT_DELEGATED';
    throw err;
  }

  const lines = state.royaltyLines.filter((l) => l.agreementId === ag.id);
  const totalNetSalesPaisa = lines.reduce((s, l) => s + l.saleAmountPaisa, 0);
  const totalRoyaltyPaisa = lines.reduce((s, l) => s + l.royaltyPaisa, 0);
  const totalMarketingFundPaisa = lines.reduce((s, l) => s + l.marketingFundPaisa, 0);

  const cacheKey = buildIsolatedCacheKey({
    tenantId,
    legalEntityId: ag.franchiseeLegalEntityId,
    resource: `hq_report:${ag.id}:${ag.hqReportingScope}`,
  });

  if (ag.hqReportingScope === 'AGGREGATED_ONLY') {
    return {
      agreementId: ag.id,
      reportingScope: ag.hqReportingScope,
      cacheKey,
      aggregatedOnly: true,
      totals: {
        totalNetSalesPaisa,
        totalRoyaltyPaisa,
        totalMarketingFundPaisa,
        lineCount: lines.length,
      },
      orderLines: null, // Strictly withheld when AGGREGATED_ONLY
    };
  }

  return {
    agreementId: ag.id,
    reportingScope: ag.hqReportingScope,
    cacheKey,
    aggregatedOnly: false,
    totals: {
      totalNetSalesPaisa,
      totalRoyaltyPaisa,
      totalMarketingFundPaisa,
      lineCount: lines.length,
    },
    orderLines: lines.map((l) => ({
      id: l.id,
      outletId: l.outletId,
      orderId: l.orderId,
      lineType: l.lineType,
      royaltyTag: l.royaltyTag,
      saleAmountPaisa: l.saleAmountPaisa,
      royaltyPaisa: l.royaltyPaisa,
      marketingFundPaisa: l.marketingFundPaisa,
      createdAt: l.createdAt,
    })),
  };
}
