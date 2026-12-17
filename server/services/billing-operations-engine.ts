import crypto from 'crypto';
import { DurableTenantStore } from './durable-module-store.ts';
import { CANONICAL_OWNER_RATES_PAISA } from './unified-billing-entitlements.ts';
import { isSendqonEndpointUrl, normalizeE164Phone, normalizeSendqonBaseUrl } from './sendqon-client.ts';

export type SupportedBillingCurrency = 'PKR' | 'SAR' | 'AED' | 'USD' | 'GBP';
export type UsageMeterKey = 'WHATSAPP' | 'SMS' | 'AI' | 'OCR' | 'ONLINE_ORDERS';
export type RoundingMode = 'FLOOR' | 'HALF_UP';
export type BillingPaymentProvider = 'STRIPE_BILLING' | 'PAYFAST' | 'PAYTABS' | 'BANK_SLIP' | 'MANUAL';
export type ExternalPaymentProvider = 'STRIPE_BILLING' | 'PAYFAST' | 'PAYTABS';

export const SUPPORTED_BILLING_CURRENCIES: SupportedBillingCurrency[] = ['PKR', 'SAR', 'AED', 'USD', 'GBP'];
export const USAGE_METER_KEYS: UsageMeterKey[] = ['WHATSAPP', 'SMS', 'AI', 'OCR', 'ONLINE_ORDERS'];

export interface ProviderCapability {
  provider: ExternalPaymentProvider;
  displayName: string;
  supportedCurrencies: SupportedBillingCurrency[];
  supportsRecurring: boolean;
  supportsHostedCheckout: boolean;
  supportsSignedWebhooks: boolean;
  supportsRefunds: boolean;
  requiredConfigFields: string[];
  entitlementAuthority: false; // Invariant: provider is NEVER a second entitlement authority
}

export const PROVIDER_CAPABILITY_REGISTRY: Record<ExternalPaymentProvider, ProviderCapability> = {
  STRIPE_BILLING: {
    provider: 'STRIPE_BILLING',
    displayName: 'Stripe Billing',
    supportedCurrencies: ['USD', 'GBP', 'AED', 'SAR', 'PKR'],
    supportsRecurring: true,
    supportsHostedCheckout: true,
    supportsSignedWebhooks: true,
    supportsRefunds: true,
    requiredConfigFields: ['apiKeyRef', 'webhookSecretRef'],
    entitlementAuthority: false,
  },
  PAYFAST: {
    provider: 'PAYFAST',
    displayName: 'PayFast',
    supportedCurrencies: ['PKR'],
    supportsRecurring: true,
    supportsHostedCheckout: true,
    supportsSignedWebhooks: true,
    supportsRefunds: true,
    requiredConfigFields: ['merchantId', 'apiKeyRef', 'webhookSecretRef'],
    entitlementAuthority: false,
  },
  PAYTABS: {
    provider: 'PAYTABS',
    displayName: 'PayTabs',
    supportedCurrencies: ['SAR', 'AED', 'USD', 'GBP'],
    supportsRecurring: true,
    supportsHostedCheckout: true,
    supportsSignedWebhooks: true,
    supportsRefunds: true,
    requiredConfigFields: ['merchantId', 'apiKeyRef', 'webhookSecretRef'],
    entitlementAuthority: false,
  },
};

export interface RegionalPricebookVersion {
  id: string;
  currency: SupportedBillingCurrency;
  versionNumber: number;
  eligibleCountries: string[];
  starterMonthlyMinor: number | null;
  growthMonthlyMinor: number | null;
  proMonthlyMinor: number | null;
  extraBranchMinor: number | null;
  franchiseOutletMinor: number | null;
  franchiseHqMinor: number | null;
  meterRatesMinor: Partial<Record<UsageMeterKey, number | null>>;
  isPublished: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
  createdBy: string;
  createdAt: string;
}

export interface TenantCurrencyProfile {
  billingCountry: string;
  legalEntityId: string;
  activeCurrency: SupportedBillingCurrency;
  verifiedEvidenceRef: string | null;
  migrationHistory: Array<{
    fromCurrency: SupportedBillingCurrency;
    toCurrency: SupportedBillingCurrency;
    evidenceRef: string;
    approvedBy: string;
    migratedAt: string;
  }>;
}

export interface UsageWallet {
  id: string;
  currency: SupportedBillingCurrency;
  balanceMinor: number;
  reservedMinor: number;
  creditLimitMinor: number;
  autoTopupEnabled: boolean;
  status: 'ACTIVE' | 'FROZEN' | 'CLOSED';
  version: number;
  updatedAt: string;
}

export interface WalletLedgerEntry {
  id: string;
  walletId: string;
  idempotencyKey: string;
  entryType: 'TOPUP' | 'USAGE_DEBIT' | 'REFUND_CREDIT' | 'CHARGEBACK_DEBIT' | 'ADJUSTMENT' | 'EXPIRY';
  currency: SupportedBillingCurrency;
  deltaMinor: number;
  balanceAfterMinor: number;
  referenceType: string;
  referenceId: string;
  actorId: string;
  note?: string;
  createdAt: string;
}

export interface UsageReservation {
  id: string;
  walletId: string;
  idempotencyKey: string;
  meterKey: UsageMeterKey;
  quantity: number;
  unitRateMinor: number;
  reservedMinor: number;
  committedMinor: number;
  releasedMinor: number;
  status: 'RESERVED' | 'COMMITTED' | 'RELEASED' | 'EXPIRED';
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface MeteredUsageEvent {
  id: string;
  branchId: string | null;
  reservationId: string | null;
  idempotencyKey: string;
  meterKey: UsageMeterKey;
  quantity: number;
  unitRateMinor: number;
  totalMinor: number;
  currency: SupportedBillingCurrency;
  providerChannel: string | null;
  status: 'COMMITTED' | 'RELEASED' | 'FAILED';
  occurredAt: string;
}

export interface BillingInvoiceLine {
  id: string;
  lineType:
    | 'SUBSCRIPTION'
    | 'EXTRA_BRANCH'
    | 'FRANCHISE_OUTLET'
    | 'FRANCHISE_HQ'
    | 'TERMINAL'
    | 'USAGE_TOPUP'
    | 'USAGE_OVERAGE'
    | 'CREDIT_ADJUSTMENT';
  description: string;
  quantity: number;
  unitAmountMinor: number;
  lineTotalMinor: number;
}

export interface BillingInvoice {
  id: string;
  invoiceNumber: string;
  legalEntityId: string;
  billingCountry: string;
  currency: SupportedBillingCurrency;
  pricebookVersionId: string | null;
  fiscalPluginCode: string | null;
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  paidMinor: number;
  creditedMinor: number;
  balanceDueMinor: number;
  status: 'DRAFT' | 'OPEN' | 'PARTIALLY_PAID' | 'PAID' | 'VOID' | 'UNCOLLECTIBLE';
  lines: BillingInvoiceLine[];
  issuedAt: string;
  dueAt: string;
  paidAt: string | null;
}

export interface BillingPayment {
  id: string;
  idempotencyKey: string;
  provider: BillingPaymentProvider;
  providerPaymentRef: string | null;
  currency: SupportedBillingCurrency;
  amountMinor: number;
  refundedMinor: number;
  chargebackMinor: number;
  status:
    | 'INITIATED'
    | 'PENDING'
    | 'UNKNOWN_TIMEOUT'
    | 'SETTLED'
    | 'FAILED'
    | 'PARTIALLY_REFUNDED'
    | 'REFUNDED'
    | 'CHARGEBACK';
  targetInvoiceId: string | null;
  topupWalletId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  reconciledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentAllocation {
  id: string;
  paymentId: string;
  invoiceId: string;
  allocatedMinor: number;
  reversedMinor: number;
  createdBy: string;
  createdAt: string;
}

export interface BankSlipReview {
  id: string;
  invoiceId: string;
  idempotencyKey: string;
  currency: SupportedBillingCurrency;
  claimedAmountMinor: number;
  bankReference: string;
  privateStorageKey: string;
  receiptSha256: string;
  retentionUntil: string;
  submittedBy: string;
  reviewedBy: string | null;
  approvedBy: string | null;
  decisionNote: string | null;
  status: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED';
  paymentId: string | null;
  version: number;
  submittedAt: string;
  decidedAt: string | null;
}

export interface DunningPolicy {
  id: string;
  enabled: boolean;
  scheduleDays: number[];
  channels: Array<'SENDQON_WHATSAPP' | 'SENDQON_SMS' | 'EMAIL'>;
  softDegradationDay: number;
  posCheckoutLockedMidShift: false;
  updatedBy: string;
  updatedAt: string;
}

export interface CollectionAttempt {
  id: string;
  invoiceId: string;
  idempotencyKey: string;
  dunningStageDay: number;
  channel: 'SENDQON_WHATSAPP' | 'SENDQON_SMS' | 'EMAIL' | 'PROVIDER_RETRY';
  provider: string;
  status: 'QUEUED' | 'SENT' | 'FAILED' | 'UNCONFIGURED' | 'SKIPPED';
  externalRef: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  attemptedAt: string;
}

export interface ProviderWebhookEvent {
  id: string;
  provider: ExternalPaymentProvider | 'SENDQON';
  providerEventId: string;
  eventType: string;
  signatureValid: boolean;
  payloadSha256: string;
  processedStatus: 'ACCEPTED' | 'DUPLICATE' | 'REJECTED_SIGNATURE' | 'FAILED';
  relatedPaymentId: string | null;
  receivedAt: string;
}

export interface BillingOutboxRecord {
  id: string;
  idempotencyKey: string;
  topic: 'SENDQON_DUNNING' | 'PROVIDER_RECONCILE' | 'INVOICE_RECEIPT' | 'BANK_SLIP_DECISION';
  payload: Record<string, unknown>;
  status: 'PENDING' | 'DISPATCHED' | 'FAILED' | 'DEAD_LETTER';
  retryCount: number;
  maxRetries: number;
  nextRetryAt: string;
  lastError: string | null;
  createdAt: string;
}

export interface ProviderAdapterConfig {
  provider: ExternalPaymentProvider;
  enabled: boolean;
  environment: 'SANDBOX' | 'PRODUCTION';
  merchantId: string | null;
  apiKeyConfigured: boolean;
  webhookSecretConfigured: boolean;
  webhookSecretHash: string | null;
  endpointUrl: string | null;
  updatedBy: string;
  updatedAt: string;
}

export interface SendqonDunningConfig {
  enabled: boolean;
  baseUrl: string;
  channel: 'whatsapp' | 'sms';
  apiKeyConfigured: boolean;
  recipientPhoneE164: string | null;
  updatedBy: string;
  updatedAt: string;
}

export interface TenantBillingOperationsState {
  tenantId: string;
  currencyProfile: TenantCurrencyProfile;
  pricebooks: RegionalPricebookVersion[];
  wallets: UsageWallet[];
  walletEntries: WalletLedgerEntry[];
  reservations: UsageReservation[];
  usageEvents: MeteredUsageEvent[];
  invoices: BillingInvoice[];
  payments: BillingPayment[];
  allocations: PaymentAllocation[];
  bankSlips: BankSlipReview[];
  dunningPolicy: DunningPolicy;
  collectionAttempts: CollectionAttempt[];
  providerEvents: ProviderWebhookEvent[];
  outbox: BillingOutboxRecord[];
  providerConfigs: Record<ExternalPaymentProvider, ProviderAdapterConfig>;
  sendqonConfig: SendqonDunningConfig;
}

// In-memory runtime-only secret store (never serialized into API responses or logs)
const runtimeWebhookSecrets = new Map<string, string>();

const billingOpsStore = new DurableTenantStore<TenantBillingOperationsState>('phase05_billing_operations');

class BillingOpsError extends Error {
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

function assertNonNegInt(val: number, field: string): number {
  if (!Number.isSafeInteger(val) || val < 0) {
    throw new BillingOpsError(400, 'INVALID_MINOR_AMOUNT', `${field} must be a non-negative integer in minor units.`);
  }
  return val;
}

function assertPosInt(val: number, field: string): number {
  if (!Number.isSafeInteger(val) || val <= 0) {
    throw new BillingOpsError(400, 'INVALID_MINOR_AMOUNT', `${field} must be a positive integer in minor units.`);
  }
  return val;
}

/**
 * Exact integer minor-unit rounding for basis-point / ratio math (never uses floats for money storage).
 */
export function roundMinorUnits(numerator: number, denominator: number, mode: RoundingMode = 'HALF_UP'): number {
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator <= 0) {
    throw new BillingOpsError(400, 'INVALID_ROUNDING_INPUT', 'Numerator and positive denominator must be safe integers.');
  }
  if (numerator === 0) return 0;
  const sign = numerator < 0 ? -1 : 1;
  const absNum = Math.abs(numerator);
  const quotient = Math.floor(absNum / denominator);
  const remainder = absNum % denominator;
  if (mode === 'FLOOR') {
    return sign < 0 && remainder > 0 ? -(quotient + 1) : sign * quotient;
  }
  // HALF_UP
  return sign * (remainder * 2 >= denominator ? quotient + 1 : quotient);
}

function createInitialState(tenantId: string): TenantBillingOperationsState {
  const ts = nowIso();
  const defaultPkrPricebook: RegionalPricebookVersion = {
    id: `rpb_pkr_v1`,
    currency: 'PKR',
    versionNumber: 1,
    eligibleCountries: ['PK'],
    starterMonthlyMinor: CANONICAL_OWNER_RATES_PAISA.starter,
    growthMonthlyMinor: CANONICAL_OWNER_RATES_PAISA.growth,
    proMonthlyMinor: CANONICAL_OWNER_RATES_PAISA.pro,
    extraBranchMinor: CANONICAL_OWNER_RATES_PAISA.extraBranch,
    franchiseOutletMinor: CANONICAL_OWNER_RATES_PAISA.franchiseOutlet,
    franchiseHqMinor: CANONICAL_OWNER_RATES_PAISA.franchiseHq,
    meterRatesMinor: {
      WHATSAPP: null,
      SMS: null,
      AI: null,
      OCR: null,
      ONLINE_ORDERS: null,
    },
    isPublished: true,
    effectiveFrom: ts,
    effectiveTo: null,
    createdBy: 'system_seed',
    createdAt: ts,
  };

  // International pricebooks exist as unconfigured placeholders — NEVER invented rates.
  const intlPlaceholders: RegionalPricebookVersion[] = (['SAR', 'AED', 'USD', 'GBP'] as SupportedBillingCurrency[]).map(
    (curr) => ({
      id: `rpb_${curr.toLowerCase()}_v1`,
      currency: curr,
      versionNumber: 1,
      eligibleCountries: curr === 'SAR' ? ['SA'] : curr === 'AED' ? ['AE'] : curr === 'USD' ? ['US'] : ['GB'],
      starterMonthlyMinor: null,
      growthMonthlyMinor: null,
      proMonthlyMinor: null,
      extraBranchMinor: null,
      franchiseOutletMinor: null,
      franchiseHqMinor: null,
      meterRatesMinor: {},
      isPublished: false,
      effectiveFrom: ts,
      effectiveTo: null,
      createdBy: 'system_seed',
      createdAt: ts,
    })
  );

  const defaultWallet: UsageWallet = {
    id: `wal_${tenantId.slice(0, 8)}_pkr`,
    currency: 'PKR',
    balanceMinor: 0,
    reservedMinor: 0,
    creditLimitMinor: 0,
    autoTopupEnabled: false,
    status: 'ACTIVE',
    version: 1,
    updatedAt: ts,
  };

  const makeProviderConfig = (provider: ExternalPaymentProvider): ProviderAdapterConfig => ({
    provider,
    enabled: false,
    environment: 'SANDBOX',
    merchantId: null,
    apiKeyConfigured: false,
    webhookSecretConfigured: false,
    webhookSecretHash: null,
    endpointUrl: null,
    updatedBy: 'system_seed',
    updatedAt: ts,
  });

  return {
    tenantId,
    currencyProfile: {
      billingCountry: 'PK',
      legalEntityId: `le_${tenantId}`,
      activeCurrency: 'PKR',
      verifiedEvidenceRef: 'default_pk_onboarding',
      migrationHistory: [],
    },
    pricebooks: [defaultPkrPricebook, ...intlPlaceholders],
    wallets: [defaultWallet],
    walletEntries: [],
    reservations: [],
    usageEvents: [],
    invoices: [],
    payments: [],
    allocations: [],
    bankSlips: [],
    dunningPolicy: {
      id: `dun_${tenantId.slice(0, 8)}`,
      enabled: true,
      scheduleDays: [1, 3, 7, 14],
      channels: ['SENDQON_WHATSAPP', 'SENDQON_SMS'],
      softDegradationDay: 7,
      posCheckoutLockedMidShift: false,
      updatedBy: 'system_seed',
      updatedAt: ts,
    },
    collectionAttempts: [],
    providerEvents: [],
    outbox: [],
    providerConfigs: {
      STRIPE_BILLING: makeProviderConfig('STRIPE_BILLING'),
      PAYFAST: makeProviderConfig('PAYFAST'),
      PAYTABS: makeProviderConfig('PAYTABS'),
    },
    sendqonConfig: {
      enabled: false,
      baseUrl: normalizeSendqonBaseUrl(),
      channel: 'whatsapp',
      apiKeyConfigured: false,
      recipientPhoneE164: null,
      updatedBy: 'system_seed',
      updatedAt: ts,
    },
  };
}

export function getTenantBillingOperationsState(tenantId: string): TenantBillingOperationsState {
  let state = billingOpsStore.get(tenantId);
  if (!state) {
    state = createInitialState(tenantId);
    billingOpsStore.set(tenantId, state);
  }
  return state;
}

function saveState(tenantId: string, state: TenantBillingOperationsState): void {
  billingOpsStore.set(tenantId, state);
}

// ============================================================================
// 1. Multi-Currency Regional Pricebooks & Anti-Arbitrage
// ============================================================================

export function getActiveRegionalPricebook(
  tenantId: string,
  currency: SupportedBillingCurrency
): RegionalPricebookVersion | null {
  const state = getTenantBillingOperationsState(tenantId);
  const published = state.pricebooks
    .filter((p) => p.currency === currency && p.isPublished)
    .sort((a, b) => b.versionNumber - a.versionNumber);
  return published[0] ?? null;
}

export function publishRegionalPricebookVersion(
  tenantId: string,
  input: {
    currency: SupportedBillingCurrency;
    eligibleCountries?: string[];
    starterMonthlyMinor: number;
    growthMonthlyMinor: number;
    proMonthlyMinor: number;
    extraBranchMinor: number;
    franchiseOutletMinor: number;
    franchiseHqMinor: number;
    meterRatesMinor?: Partial<Record<UsageMeterKey, number | null>>;
    actorId: string;
    isSuperAdmin: boolean;
  }
): RegionalPricebookVersion {
  if (!input.isSuperAdmin) {
    throw new BillingOpsError(403, 'SUPER_ADMIN_REQUIRED', 'Only Super-Admin can publish regional pricebooks.');
  }
  if (!SUPPORTED_BILLING_CURRENCIES.includes(input.currency)) {
    throw new BillingOpsError(400, 'UNSUPPORTED_CURRENCY', `Currency ${input.currency} is not supported.`);
  }
  const starterMonthlyMinor = assertNonNegInt(input.starterMonthlyMinor, 'starterMonthlyMinor');
  const growthMonthlyMinor = assertNonNegInt(input.growthMonthlyMinor, 'growthMonthlyMinor');
  const proMonthlyMinor = assertNonNegInt(input.proMonthlyMinor, 'proMonthlyMinor');
  const extraBranchMinor = assertNonNegInt(input.extraBranchMinor, 'extraBranchMinor');
  const franchiseOutletMinor = assertNonNegInt(input.franchiseOutletMinor, 'franchiseOutletMinor');
  const franchiseHqMinor = assertNonNegInt(input.franchiseHqMinor, 'franchiseHqMinor');

  const meterRatesMinor: Partial<Record<UsageMeterKey, number | null>> = {};
  if (input.meterRatesMinor) {
    for (const k of USAGE_METER_KEYS) {
      const v = input.meterRatesMinor[k];
      if (v === undefined) continue;
      meterRatesMinor[k] = v === null ? null : assertNonNegInt(v, `meterRatesMinor.${k}`);
    }
  }

  const state = getTenantBillingOperationsState(tenantId);
  const existingForCurr = state.pricebooks.filter((p) => p.currency === input.currency);
  const nextVersion = existingForCurr.reduce((m, p) => Math.max(m, p.versionNumber), 0) + 1;
  const ts = nowIso();

  for (const prev of existingForCurr) {
    if (prev.isPublished) {
      prev.effectiveTo = ts;
    }
  }

  const defaultCountries =
    input.eligibleCountries && input.eligibleCountries.length > 0
      ? input.eligibleCountries.map((c) => c.trim().toUpperCase())
      : existingForCurr[0]?.eligibleCountries || [input.currency.slice(0, 2)];

  const created: RegionalPricebookVersion = {
    id: `rpb_${input.currency.toLowerCase()}_v${nextVersion}`,
    currency: input.currency,
    versionNumber: nextVersion,
    eligibleCountries: defaultCountries,
    starterMonthlyMinor,
    growthMonthlyMinor,
    proMonthlyMinor,
    extraBranchMinor,
    franchiseOutletMinor,
    franchiseHqMinor,
    meterRatesMinor,
    isPublished: true,
    effectiveFrom: ts,
    effectiveTo: null,
    createdBy: input.actorId,
    createdAt: ts,
  };
  state.pricebooks.push(created);
  saveState(tenantId, state);
  return created;
}

export function verifyRegionalPricebookEligibility(
  tenantId: string,
  params: { billingCountry: string; legalEntityId: string; requestedCurrency: SupportedBillingCurrency }
): { eligible: boolean; reason?: string; pricebook?: RegionalPricebookVersion } {
  const country = (params.billingCountry || '').trim().toUpperCase();
  const legalEntity = (params.legalEntityId || '').trim();
  if (!country || !legalEntity) {
    return {
      eligible: false,
      reason: 'VERIFIED_BILLING_COUNTRY_AND_LEGAL_ENTITY_REQUIRED',
    };
  }
  const pb = getActiveRegionalPricebook(tenantId, params.requestedCurrency);
  if (!pb) {
    return {
      eligible: false,
      reason: `PRICEBOOK_UNCONFIGURED_FOR_${params.requestedCurrency}`,
    };
  }
  if (!pb.eligibleCountries.includes(country)) {
    return {
      eligible: false,
      reason: `ANTI_ARBITRAGE_COUNTRY_MISMATCH: ${country} is not eligible for ${params.requestedCurrency} pricebook.`,
    };
  }
  return { eligible: true, pricebook: pb };
}

export function migrateTenantBillingCurrency(
  tenantId: string,
  input: {
    targetCurrency: SupportedBillingCurrency;
    billingCountry: string;
    legalEntityId: string;
    evidenceRef: string;
    actorId: string;
    isSuperAdmin: boolean;
  }
): TenantCurrencyProfile {
  if (!input.isSuperAdmin) {
    throw new BillingOpsError(403, 'SUPER_ADMIN_REQUIRED', 'Controlled currency migration requires Super-Admin approval.');
  }
  if (!input.evidenceRef || !input.evidenceRef.trim()) {
    throw new BillingOpsError(400, 'EVIDENCE_REQUIRED', 'Verified legal/billing country evidence reference is required.');
  }
  const check = verifyRegionalPricebookEligibility(tenantId, {
    billingCountry: input.billingCountry,
    legalEntityId: input.legalEntityId,
    requestedCurrency: input.targetCurrency,
  });
  if (!check.eligible) {
    throw new BillingOpsError(403, 'REGIONAL_PRICEBOOK_INELIGIBLE', check.reason || 'Currency not eligible.');
  }
  const state = getTenantBillingOperationsState(tenantId);
  const openInOld = state.invoices.some(
    (inv) =>
      inv.currency === state.currencyProfile.activeCurrency &&
      (inv.status === 'OPEN' || inv.status === 'PARTIALLY_PAID') &&
      inv.balanceDueMinor > 0
  );
  if (openInOld) {
    throw new BillingOpsError(
      409,
      'CURRENCY_MIGRATION_BLOCKED_OPEN_INVOICES',
      'Settle or void open invoices in the current currency before migrating.'
    );
  }
  const fromCurrency = state.currencyProfile.activeCurrency;
  state.currencyProfile = {
    billingCountry: input.billingCountry.trim().toUpperCase(),
    legalEntityId: input.legalEntityId.trim(),
    activeCurrency: input.targetCurrency,
    verifiedEvidenceRef: input.evidenceRef.trim(),
    migrationHistory: [
      ...state.currencyProfile.migrationHistory,
      {
        fromCurrency,
        toCurrency: input.targetCurrency,
        evidenceRef: input.evidenceRef.trim(),
        approvedBy: input.actorId,
        migratedAt: nowIso(),
      },
    ],
  };

  // Ensure wallet exists for target currency
  if (!state.wallets.some((w) => w.currency === input.targetCurrency)) {
    state.wallets.push({
      id: `wal_${tenantId.slice(0, 8)}_${input.targetCurrency.toLowerCase()}`,
      currency: input.targetCurrency,
      balanceMinor: 0,
      reservedMinor: 0,
      creditLimitMinor: 0,
      autoTopupEnabled: false,
      status: 'ACTIVE',
      version: 1,
      updatedAt: nowIso(),
    });
  }
  saveState(tenantId, state);
  return state.currencyProfile;
}

// ============================================================================
// 2. Metered Usage Wallets (Reserve -> Commit / Release, Deduplicated Ledger)
// ============================================================================

function getOrCreateWallet(state: TenantBillingOperationsState, currency: SupportedBillingCurrency): UsageWallet {
  let wallet = state.wallets.find((w) => w.currency === currency);
  if (!wallet) {
    wallet = {
      id: `wal_${state.tenantId.slice(0, 8)}_${currency.toLowerCase()}`,
      currency,
      balanceMinor: 0,
      reservedMinor: 0,
      creditLimitMinor: 0,
      autoTopupEnabled: false,
      status: 'ACTIVE',
      version: 1,
      updatedAt: nowIso(),
    };
    state.wallets.push(wallet);
  }
  return wallet;
}

export function setWalletCreditLimit(
  tenantId: string,
  input: { currency: SupportedBillingCurrency; creditLimitMinor: number; isSuperAdmin: boolean }
): UsageWallet {
  if (!input.isSuperAdmin) {
    throw new BillingOpsError(403, 'SUPER_ADMIN_REQUIRED', 'Only Super-Admin can approve wallet credit limits.');
  }
  const limit = assertNonNegInt(input.creditLimitMinor, 'creditLimitMinor');
  const state = getTenantBillingOperationsState(tenantId);
  const wallet = getOrCreateWallet(state, input.currency);
  wallet.creditLimitMinor = limit;
  wallet.version += 1;
  wallet.updatedAt = nowIso();
  saveState(tenantId, state);
  return wallet;
}

export function topupUsageWallet(
  tenantId: string,
  input: {
    currency: SupportedBillingCurrency;
    amountMinor: number;
    idempotencyKey: string;
    referenceType: string;
    referenceId: string;
    actorId: string;
    note?: string;
  }
): { wallet: UsageWallet; entry: WalletLedgerEntry; deduplicated: boolean } {
  const amount = assertPosInt(input.amountMinor, 'amountMinor');
  if (!input.idempotencyKey?.trim()) {
    throw new BillingOpsError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'idempotencyKey is required for wallet topup.');
  }
  const state = getTenantBillingOperationsState(tenantId);
  const existing = state.walletEntries.find((e) => e.idempotencyKey === input.idempotencyKey);
  if (existing) {
    const w = getOrCreateWallet(state, existing.currency);
    return { wallet: w, entry: existing, deduplicated: true };
  }
  const wallet = getOrCreateWallet(state, input.currency);
  wallet.balanceMinor += amount;
  wallet.version += 1;
  wallet.updatedAt = nowIso();
  const entry: WalletLedgerEntry = {
    id: `we_${crypto.randomUUID().slice(0, 12)}`,
    walletId: wallet.id,
    idempotencyKey: input.idempotencyKey,
    entryType: 'TOPUP',
    currency: input.currency,
    deltaMinor: amount,
    balanceAfterMinor: wallet.balanceMinor,
    referenceType: input.referenceType,
    referenceId: input.referenceId,
    actorId: input.actorId,
    note: input.note,
    createdAt: nowIso(),
  };
  state.walletEntries.push(entry);
  saveState(tenantId, state);
  return { wallet, entry, deduplicated: false };
}

export function reserveMeteredUsage(
  tenantId: string,
  input: {
    meterKey: UsageMeterKey;
    quantity: number;
    idempotencyKey: string;
    currency?: SupportedBillingCurrency;
    ttlSeconds?: number;
  }
): { reservation: UsageReservation; wallet: UsageWallet; deduplicated: boolean } {
  if (!USAGE_METER_KEYS.includes(input.meterKey)) {
    throw new BillingOpsError(400, 'INVALID_METER_KEY', `Unsupported meter key: ${input.meterKey}`);
  }
  const qty = assertPosInt(input.quantity, 'quantity');
  if (!input.idempotencyKey?.trim()) {
    throw new BillingOpsError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'idempotencyKey is required for usage reservation.');
  }

  const state = getTenantBillingOperationsState(tenantId);
  const existing = state.reservations.find((r) => r.idempotencyKey === input.idempotencyKey);
  if (existing) {
    const w = state.wallets.find((x) => x.id === existing.walletId) || getOrCreateWallet(state, state.currencyProfile.activeCurrency);
    return { reservation: existing, wallet: w, deduplicated: true };
  }

  const currency = input.currency || state.currencyProfile.activeCurrency;
  const pb = getActiveRegionalPricebook(tenantId, currency);
  const unitRate = pb?.meterRatesMinor?.[input.meterKey];
  if (unitRate === null || unitRate === undefined) {
    throw new BillingOpsError(
      412,
      'METER_RATE_NOT_CONFIGURED',
      `Super-Admin has not configured a ${input.meterKey} meter rate for ${currency}.`
    );
  }
  const totalMinor = unitRate * qty;
  const wallet = getOrCreateWallet(state, currency);
  const available = wallet.balanceMinor - wallet.reservedMinor + wallet.creditLimitMinor;
  if (totalMinor > available) {
    throw new BillingOpsError(402, 'INSUFFICIENT_WALLET_FUNDS', 'Insufficient wallet balance for requested usage.', {
      requiredMinor: totalMinor,
      availableMinor: available,
      creditLimitMinor: wallet.creditLimitMinor,
      currency,
    });
  }

  wallet.reservedMinor += totalMinor;
  wallet.version += 1;
  wallet.updatedAt = nowIso();

  const ttlMs = Math.max(60, input.ttlSeconds ?? 900) * 1000;
  const ts = nowIso();
  const reservation: UsageReservation = {
    id: `ures_${crypto.randomUUID().slice(0, 12)}`,
    walletId: wallet.id,
    idempotencyKey: input.idempotencyKey,
    meterKey: input.meterKey,
    quantity: qty,
    unitRateMinor: unitRate,
    reservedMinor: totalMinor,
    committedMinor: 0,
    releasedMinor: 0,
    status: 'RESERVED',
    expiresAt: new Date(Date.now() + ttlMs).toISOString(),
    createdAt: ts,
    updatedAt: ts,
  };
  state.reservations.push(reservation);
  saveState(tenantId, state);
  return { reservation, wallet, deduplicated: false };
}

export function commitUsageReservation(
  tenantId: string,
  input: {
    reservationId: string;
    actualQuantity?: number;
    branchId?: string | null;
    providerChannel?: string | null;
    actorId: string;
  }
): { reservation: UsageReservation; event: MeteredUsageEvent; entry: WalletLedgerEntry | null; deduplicated: boolean } {
  const state = getTenantBillingOperationsState(tenantId);
  const reservation = state.reservations.find((r) => r.id === input.reservationId);
  if (!reservation) {
    throw new BillingOpsError(404, 'RESERVATION_NOT_FOUND', `Usage reservation ${input.reservationId} not found.`);
  }
  if (reservation.status === 'COMMITTED') {
    const ev = state.usageEvents.find((e) => e.reservationId === reservation.id)!;
    const en = state.walletEntries.find((e) => e.referenceId === reservation.id) || null;
    return { reservation, event: ev, entry: en, deduplicated: true };
  }
  if (reservation.status !== 'RESERVED') {
    throw new BillingOpsError(409, 'RESERVATION_NOT_ACTIVE', `Reservation is already ${reservation.status}.`);
  }

  const wallet = state.wallets.find((w) => w.id === reservation.walletId)!;
  const finalQty = input.actualQuantity !== undefined ? assertPosInt(input.actualQuantity, 'actualQuantity') : reservation.quantity;
  const finalMinor = Math.min(reservation.reservedMinor, finalQty * reservation.unitRateMinor);
  const releasedMinor = reservation.reservedMinor - finalMinor;

  wallet.reservedMinor = Math.max(0, wallet.reservedMinor - reservation.reservedMinor);
  wallet.balanceMinor -= finalMinor;
  wallet.version += 1;
  wallet.updatedAt = nowIso();

  reservation.committedMinor = finalMinor;
  reservation.releasedMinor = releasedMinor;
  reservation.status = 'COMMITTED';
  reservation.updatedAt = nowIso();

  let entry: WalletLedgerEntry | null = null;
  if (finalMinor > 0) {
    entry = {
      id: `we_${crypto.randomUUID().slice(0, 12)}`,
      walletId: wallet.id,
      idempotencyKey: `commit:${reservation.id}`,
      entryType: 'USAGE_DEBIT',
      currency: wallet.currency,
      deltaMinor: -finalMinor,
      balanceAfterMinor: wallet.balanceMinor,
      referenceType: 'USAGE_RESERVATION',
      referenceId: reservation.id,
      actorId: input.actorId,
      note: `${reservation.meterKey} x${finalQty}`,
      createdAt: nowIso(),
    };
    state.walletEntries.push(entry);
  }

  const event: MeteredUsageEvent = {
    id: `uev_${crypto.randomUUID().slice(0, 12)}`,
    branchId: input.branchId ?? null,
    reservationId: reservation.id,
    idempotencyKey: `event:${reservation.idempotencyKey}`,
    meterKey: reservation.meterKey,
    quantity: finalQty,
    unitRateMinor: reservation.unitRateMinor,
    totalMinor: finalMinor,
    currency: wallet.currency,
    providerChannel: input.providerChannel ?? null,
    status: 'COMMITTED',
    occurredAt: nowIso(),
  };
  state.usageEvents.push(event);
  saveState(tenantId, state);
  return { reservation, event, entry, deduplicated: false };
}

export function releaseUsageReservation(
  tenantId: string,
  reservationId: string
): { reservation: UsageReservation; wallet: UsageWallet; deduplicated: boolean } {
  const state = getTenantBillingOperationsState(tenantId);
  const reservation = state.reservations.find((r) => r.id === reservationId);
  if (!reservation) {
    throw new BillingOpsError(404, 'RESERVATION_NOT_FOUND', `Usage reservation ${reservationId} not found.`);
  }
  const wallet = state.wallets.find((w) => w.id === reservation.walletId)!;
  if (reservation.status === 'RELEASED') {
    return { reservation, wallet, deduplicated: true };
  }
  if (reservation.status !== 'RESERVED') {
    throw new BillingOpsError(409, 'RESERVATION_ALREADY_FINALIZED', `Cannot release ${reservation.status} reservation.`);
  }
  wallet.reservedMinor = Math.max(0, wallet.reservedMinor - reservation.reservedMinor);
  wallet.version += 1;
  wallet.updatedAt = nowIso();
  reservation.releasedMinor = reservation.reservedMinor;
  reservation.status = 'RELEASED';
  reservation.updatedAt = nowIso();
  saveState(tenantId, state);
  return { reservation, wallet, deduplicated: false };
}

export function verifyWalletLedgerConservation(tenantId: string, currency: SupportedBillingCurrency): {
  conserved: boolean;
  walletBalanceMinor: number;
  ledgerSumMinor: number;
  entryCount: number;
} {
  const state = getTenantBillingOperationsState(tenantId);
  const wallet = getOrCreateWallet(state, currency);
  const entries = state.walletEntries.filter((e) => e.walletId === wallet.id);
  const ledgerSumMinor = entries.reduce((acc, e) => acc + e.deltaMinor, 0);
  return {
    conserved: ledgerSumMinor === wallet.balanceMinor,
    walletBalanceMinor: wallet.balanceMinor,
    ledgerSumMinor,
    entryCount: entries.length,
  };
}

// ============================================================================
// 3. Invoice Ledger, Payment Allocation & Chargeback / Refund
// ============================================================================

export function createBillingInvoice(
  tenantId: string,
  input: {
    lines: Array<{
      lineType: BillingInvoiceLine['lineType'];
      description: string;
      quantity: number;
      unitAmountMinor: number;
    }>;
    currency?: SupportedBillingCurrency;
    dueDays?: number;
    fiscalPluginCode?: string | null;
    taxRateBps?: number;
    roundingMode?: RoundingMode;
  }
): BillingInvoice {
  if (!input.lines || input.lines.length === 0) {
    throw new BillingOpsError(400, 'INVOICE_LINES_REQUIRED', 'Invoice must contain at least one line item.');
  }
  const state = getTenantBillingOperationsState(tenantId);
  const currency = input.currency || state.currencyProfile.activeCurrency;
  const check = verifyRegionalPricebookEligibility(tenantId, {
    billingCountry: state.currencyProfile.billingCountry,
    legalEntityId: state.currencyProfile.legalEntityId,
    requestedCurrency: currency,
  });
  if (!check.eligible) {
    throw new BillingOpsError(403, 'REGIONAL_PRICEBOOK_INELIGIBLE', check.reason || 'Currency not eligible.');
  }

  const lines: BillingInvoiceLine[] = input.lines.map((l) => {
    const qty = assertPosInt(l.quantity, 'quantity');
    const unit = assertNonNegInt(l.unitAmountMinor, 'unitAmountMinor');
    return {
      id: `invl_${crypto.randomUUID().slice(0, 10)}`,
      lineType: l.lineType,
      description: l.description.trim() || l.lineType,
      quantity: qty,
      unitAmountMinor: unit,
      lineTotalMinor: qty * unit,
    };
  });

  const subtotalMinor = lines.reduce((sum, l) => sum + l.lineTotalMinor, 0);
  // Owner rule: tax is ALWAYS 0 unless an applicable fiscal plugin is explicitly configured.
  const fiscalPluginCode = input.fiscalPluginCode?.trim() || null;
  const taxRateBps = fiscalPluginCode && input.taxRateBps ? assertNonNegInt(input.taxRateBps, 'taxRateBps') : 0;
  const taxMinor = fiscalPluginCode && taxRateBps > 0
    ? roundMinorUnits(subtotalMinor * taxRateBps, 10000, input.roundingMode || 'HALF_UP')
    : 0;
  const totalMinor = subtotalMinor + taxMinor;

  const issuedAt = nowIso();
  const dueAt = new Date(Date.now() + Math.max(1, input.dueDays ?? 7) * 86400 * 1000).toISOString();
  const seq = state.invoices.length + 1;
  const inv: BillingInvoice = {
    id: `inv_${crypto.randomUUID().slice(0, 12)}`,
    invoiceNumber: `ZB-${currency}-${new Date().getUTCFullYear()}-${String(seq).padStart(5, '0')}`,
    legalEntityId: state.currencyProfile.legalEntityId,
    billingCountry: state.currencyProfile.billingCountry,
    currency,
    pricebookVersionId: check.pricebook?.id ?? null,
    fiscalPluginCode,
    subtotalMinor,
    taxMinor,
    totalMinor,
    paidMinor: 0,
    creditedMinor: 0,
    balanceDueMinor: totalMinor,
    status: totalMinor === 0 ? 'PAID' : 'OPEN',
    lines,
    issuedAt,
    dueAt,
    paidAt: totalMinor === 0 ? issuedAt : null,
  };
  state.invoices.push(inv);
  saveState(tenantId, state);
  return inv;
}

function recomputeInvoiceTotals(state: TenantBillingOperationsState, inv: BillingInvoice): void {
  const netAllocated = state.allocations
    .filter((a) => a.invoiceId === inv.id)
    .reduce((sum, a) => sum + (a.allocatedMinor - a.reversedMinor), 0);
  inv.paidMinor = Math.max(0, netAllocated);
  inv.balanceDueMinor = Math.max(0, inv.totalMinor - inv.paidMinor - inv.creditedMinor);
  if (inv.status !== 'VOID') {
    if (inv.balanceDueMinor === 0 && inv.totalMinor > 0) {
      inv.status = 'PAID';
      inv.paidAt = inv.paidAt || nowIso();
    } else if (inv.paidMinor > 0) {
      inv.status = 'PARTIALLY_PAID';
      inv.paidAt = null;
    } else {
      inv.status = 'OPEN';
      inv.paidAt = null;
    }
  }
}

export function allocatePaymentToInvoice(
  tenantId: string,
  input: { paymentId: string; invoiceId: string; amountMinor: number; actorId: string }
): { allocation: PaymentAllocation; invoice: BillingInvoice } {
  const amount = assertPosInt(input.amountMinor, 'amountMinor');
  const state = getTenantBillingOperationsState(tenantId);
  const payment = state.payments.find((p) => p.id === input.paymentId);
  if (!payment) throw new BillingOpsError(404, 'PAYMENT_NOT_FOUND', `Payment ${input.paymentId} not found.`);
  if (payment.status !== 'SETTLED') {
    throw new BillingOpsError(409, 'PAYMENT_NOT_SETTLED', `Cannot allocate payment in status ${payment.status}.`);
  }
  const invoice = state.invoices.find((i) => i.id === input.invoiceId);
  if (!invoice) throw new BillingOpsError(404, 'INVOICE_NOT_FOUND', `Invoice ${input.invoiceId} not found.`);
  if (invoice.currency !== payment.currency) {
    throw new BillingOpsError(400, 'CURRENCY_MISMATCH', 'Payment and invoice currencies must match.');
  }

  const alreadyAllocated = state.allocations
    .filter((a) => a.paymentId === payment.id)
    .reduce((sum, a) => sum + (a.allocatedMinor - a.reversedMinor), 0);
  const availablePayment = payment.amountMinor - payment.refundedMinor - payment.chargebackMinor - alreadyAllocated;
  if (amount > availablePayment) {
    throw new BillingOpsError(409, 'OVER_ALLOCATION', 'Allocation exceeds available settled payment balance.');
  }
  if (amount > invoice.balanceDueMinor) {
    throw new BillingOpsError(409, 'OVER_INVOICE_BALANCE', 'Allocation exceeds invoice balance due.');
  }

  const allocation: PaymentAllocation = {
    id: `alloc_${crypto.randomUUID().slice(0, 12)}`,
    paymentId: payment.id,
    invoiceId: invoice.id,
    allocatedMinor: amount,
    reversedMinor: 0,
    createdBy: input.actorId,
    createdAt: nowIso(),
  };
  state.allocations.push(allocation);
  recomputeInvoiceTotals(state, invoice);
  saveState(tenantId, state);
  return { allocation, invoice };
}

export function recordPaymentRefundOrChargeback(
  tenantId: string,
  input: {
    paymentId: string;
    kind: 'REFUND' | 'CHARGEBACK';
    amountMinor: number;
    idempotencyKey: string;
    actorId: string;
    reason?: string;
  }
): { payment: BillingPayment; affectedInvoices: BillingInvoice[]; walletEntry: WalletLedgerEntry | null } {
  const amount = assertPosInt(input.amountMinor, 'amountMinor');
  const state = getTenantBillingOperationsState(tenantId);
  const payment = state.payments.find((p) => p.id === input.paymentId);
  if (!payment) throw new BillingOpsError(404, 'PAYMENT_NOT_FOUND', `Payment ${input.paymentId} not found.`);
  const remaining = payment.amountMinor - payment.refundedMinor - payment.chargebackMinor;
  if (amount > remaining) {
    throw new BillingOpsError(409, 'REFUND_EXCEEDS_SETTLED', 'Refund/chargeback exceeds remaining payment amount.');
  }

  if (input.kind === 'REFUND') {
    payment.refundedMinor += amount;
    payment.status =
      payment.refundedMinor + payment.chargebackMinor >= payment.amountMinor ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
  } else {
    payment.chargebackMinor += amount;
    payment.status = 'CHARGEBACK';
  }
  payment.updatedAt = nowIso();

  // Reverse allocations proportionally/FIFO up to `amount`
  let toReverse = amount;
  const affectedInvoices: BillingInvoice[] = [];
  for (const alloc of state.allocations.filter((a) => a.paymentId === payment.id)) {
    if (toReverse <= 0) break;
    const revAvail = alloc.allocatedMinor - alloc.reversedMinor;
    if (revAvail <= 0) continue;
    const delta = Math.min(revAvail, toReverse);
    alloc.reversedMinor += delta;
    toReverse -= delta;
    const inv = state.invoices.find((i) => i.id === alloc.invoiceId);
    if (inv) {
      recomputeInvoiceTotals(state, inv);
      if (!affectedInvoices.includes(inv)) affectedInvoices.push(inv);
    }
  }

  // If payment funded a wallet top-up, record exact reversing debit entry
  let walletEntry: WalletLedgerEntry | null = null;
  if (payment.topupWalletId) {
    const wallet = state.wallets.find((w) => w.id === payment.topupWalletId);
    if (wallet) {
      wallet.balanceMinor -= amount;
      wallet.version += 1;
      wallet.updatedAt = nowIso();
      walletEntry = {
        id: `we_${crypto.randomUUID().slice(0, 12)}`,
        walletId: wallet.id,
        idempotencyKey: input.idempotencyKey,
        entryType: input.kind === 'CHARGEBACK' ? 'CHARGEBACK_DEBIT' : 'ADJUSTMENT',
        currency: wallet.currency,
        deltaMinor: -amount,
        balanceAfterMinor: wallet.balanceMinor,
        referenceType: input.kind,
        referenceId: payment.id,
        actorId: input.actorId,
        note: input.reason || `${input.kind} on ${payment.id}`,
        createdAt: nowIso(),
      };
      state.walletEntries.push(walletEntry);
    }
  }

  saveState(tenantId, state);
  return { payment, affectedInvoices, walletEntry };
}

// ============================================================================
// 4. Bank-Slip Verification Queue (Private Storage, Maker-Checker, No Auto-Credit)
// ============================================================================

export function submitBankSlipReview(
  tenantId: string,
  input: {
    invoiceId: string;
    claimedAmountMinor: number;
    bankReference: string;
    privateStorageKey: string;
    receiptSha256: string;
    idempotencyKey: string;
    submittedBy: string;
    retentionDays?: number;
  }
): { slip: BankSlipReview; deduplicated: boolean } {
  const claimed = assertPosInt(input.claimedAmountMinor, 'claimedAmountMinor');
  if (!input.bankReference?.trim()) throw new BillingOpsError(400, 'BANK_REFERENCE_REQUIRED', 'Bank reference is required.');
  if (!input.privateStorageKey?.trim() || input.privateStorageKey.startsWith('http')) {
    throw new BillingOpsError(400, 'PRIVATE_STORAGE_KEY_REQUIRED', 'Bank slip must use private object storage key (never public URL).');
  }
  if (!input.receiptSha256 || !/^[a-f0-9]{64}$/i.test(input.receiptSha256)) {
    throw new BillingOpsError(400, 'VALID_SHA256_REQUIRED', 'Receipt SHA-256 checksum is required.');
  }
  const state = getTenantBillingOperationsState(tenantId);
  const existing = state.bankSlips.find((s) => s.idempotencyKey === input.idempotencyKey);
  if (existing) return { slip: existing, deduplicated: true };

  const inv = state.invoices.find((i) => i.id === input.invoiceId);
  if (!inv) throw new BillingOpsError(404, 'INVOICE_NOT_FOUND', `Invoice ${input.invoiceId} not found.`);

  const retentionDays = Math.max(365, input.retentionDays ?? 2555); // default 7 years
  const slip: BankSlipReview = {
    id: `slip_${crypto.randomUUID().slice(0, 12)}`,
    invoiceId: inv.id,
    idempotencyKey: input.idempotencyKey,
    currency: inv.currency,
    claimedAmountMinor: claimed,
    bankReference: input.bankReference.trim(),
    privateStorageKey: input.privateStorageKey.trim(),
    receiptSha256: input.receiptSha256.toLowerCase(),
    retentionUntil: new Date(Date.now() + retentionDays * 86400 * 1000).toISOString(),
    submittedBy: input.submittedBy,
    reviewedBy: null,
    approvedBy: null,
    decisionNote: null,
    status: 'PENDING_REVIEW', // Invariant: NEVER auto-credits on upload
    paymentId: null,
    version: 1,
    submittedAt: nowIso(),
    decidedAt: null,
  };
  state.bankSlips.push(slip);
  saveState(tenantId, state);
  return { slip, deduplicated: false };
}

export function decideBankSlipReview(
  tenantId: string,
  input: {
    slipId: string;
    decision: 'APPROVE' | 'REJECT';
    expectedVersion: number;
    actorId: string;
    isAdmin: boolean;
    note?: string;
  }
): { slip: BankSlipReview; payment: BillingPayment | null; invoice: BillingInvoice } {
  if (!input.isAdmin) {
    throw new BillingOpsError(403, 'ADMIN_REVIEWER_REQUIRED', 'Finance admin privileges are required to review bank slips.');
  }
  const state = getTenantBillingOperationsState(tenantId);
  const slip = state.bankSlips.find((s) => s.id === input.slipId);
  if (!slip) throw new BillingOpsError(404, 'BANK_SLIP_NOT_FOUND', `Bank slip ${input.slipId} not found.`);
  if (slip.version !== input.expectedVersion || slip.status !== 'PENDING_REVIEW') {
    throw new BillingOpsError(
      409,
      'CONCURRENT_SLIP_DECISION',
      `Bank slip ${slip.id} has already been processed or version changed (current v${slip.version}, status ${slip.status}).`
    );
  }
  if (input.decision === 'APPROVE' && slip.submittedBy === input.actorId) {
    throw new BillingOpsError(
      403,
      'MAKER_CHECKER_VIOLATION',
      'Maker-checker policy prohibits approving a bank slip you submitted.'
    );
  }

  const inv = state.invoices.find((i) => i.id === slip.invoiceId)!;
  const ts = nowIso();
  slip.version += 1;
  slip.reviewedBy = input.actorId;
  slip.decisionNote = input.note || null;
  slip.decidedAt = ts;

  let payment: BillingPayment | null = null;
  if (input.decision === 'REJECT') {
    slip.status = 'REJECTED';
  } else {
    slip.status = 'APPROVED';
    slip.approvedBy = input.actorId;
    const allocAmount = Math.min(slip.claimedAmountMinor, inv.balanceDueMinor);
    payment = {
      id: `pay_${crypto.randomUUID().slice(0, 12)}`,
      idempotencyKey: `bank_slip:${slip.id}`,
      provider: 'BANK_SLIP',
      providerPaymentRef: slip.bankReference,
      currency: slip.currency,
      amountMinor: slip.claimedAmountMinor,
      refundedMinor: 0,
      chargebackMinor: 0,
      status: 'SETTLED',
      targetInvoiceId: inv.id,
      topupWalletId: null,
      errorCode: null,
      errorMessage: null,
      reconciledAt: ts,
      createdAt: ts,
      updatedAt: ts,
    };
    state.payments.push(payment);
    slip.paymentId = payment.id;

    if (allocAmount > 0) {
      state.allocations.push({
        id: `alloc_${crypto.randomUUID().slice(0, 12)}`,
        paymentId: payment.id,
        invoiceId: inv.id,
        allocatedMinor: allocAmount,
        reversedMinor: 0,
        createdBy: input.actorId,
        createdAt: ts,
      });
      recomputeInvoiceTotals(state, inv);
    }
  }

  state.outbox.push({
    id: `obx_${crypto.randomUUID().slice(0, 12)}`,
    idempotencyKey: `slip_decision:${slip.id}:${slip.version}`,
    topic: 'BANK_SLIP_DECISION',
    payload: { slipId: slip.id, status: slip.status, invoiceId: inv.id, paymentId: payment?.id ?? null },
    status: 'PENDING',
    retryCount: 0,
    maxRetries: 5,
    nextRetryAt: ts,
    lastError: null,
    createdAt: ts,
  });

  saveState(tenantId, state);
  return { slip, payment, invoice: inv };
}

// ============================================================================
// 5. Payment Provider Adapters (Stripe Billing / PayFast / PayTabs) — Validate-or-Error
// ============================================================================

export function configurePaymentProvider(
  tenantId: string,
  input: {
    provider: ExternalPaymentProvider;
    enabled: boolean;
    environment: 'SANDBOX' | 'PRODUCTION';
    merchantId?: string | null;
    apiKey?: string | null;
    webhookSecret?: string | null;
    endpointUrl?: string | null;
    actorId: string;
    isSuperAdmin: boolean;
  }
): ProviderAdapterConfig {
  if (!input.isSuperAdmin) {
    throw new BillingOpsError(403, 'SUPER_ADMIN_REQUIRED', 'Only Super-Admin can configure billing payment providers.');
  }
  const cap = PROVIDER_CAPABILITY_REGISTRY[input.provider];
  if (!cap) throw new BillingOpsError(400, 'UNSUPPORTED_PROVIDER', `Unknown payment provider: ${input.provider}`);

  const state = getTenantBillingOperationsState(tenantId);
  const existing = state.providerConfigs[input.provider];
  const apiKeyConfigured = input.apiKey ? input.apiKey.trim().length >= 8 : existing.apiKeyConfigured;
  const webhookSecretConfigured = input.webhookSecret ? input.webhookSecret.trim().length >= 8 : existing.webhookSecretConfigured;

  if (input.webhookSecret && input.webhookSecret.trim().length >= 8) {
    runtimeWebhookSecrets.set(`${tenantId}:${input.provider}`, input.webhookSecret.trim());
  }

  const updated: ProviderAdapterConfig = {
    provider: input.provider,
    enabled: input.enabled,
    environment: input.environment,
    merchantId: input.merchantId !== undefined ? input.merchantId : existing.merchantId,
    apiKeyConfigured,
    webhookSecretConfigured,
    webhookSecretHash:
      input.webhookSecret && input.webhookSecret.trim().length >= 8
        ? crypto.createHash('sha256').update(input.webhookSecret.trim()).digest('hex').slice(0, 16)
        : existing.webhookSecretHash,
    endpointUrl: input.endpointUrl !== undefined ? input.endpointUrl : existing.endpointUrl,
    updatedBy: input.actorId,
    updatedAt: nowIso(),
  };

  // Validate-or-error when enabling
  if (updated.enabled) {
    const missing: string[] = [];
    if (cap.requiredConfigFields.includes('merchantId') && !updated.merchantId) missing.push('merchantId');
    if (cap.requiredConfigFields.includes('apiKeyRef') && !updated.apiKeyConfigured) missing.push('apiKey');
    if (cap.requiredConfigFields.includes('webhookSecretRef') && !updated.webhookSecretConfigured) missing.push('webhookSecret');
    if (missing.length > 0) {
      throw new BillingOpsError(
        400,
        'PROVIDER_CONFIGURATION_INVALID',
        `Cannot enable ${cap.displayName}: missing required credentials (${missing.join(', ')}).`
      );
    }
  }

  state.providerConfigs[input.provider] = updated;
  saveState(tenantId, state);
  return updated;
}

export function createProviderPaymentIntent(
  tenantId: string,
  input: {
    provider: ExternalPaymentProvider;
    amountMinor: number;
    currency: SupportedBillingCurrency;
    idempotencyKey: string;
    invoiceId?: string | null;
    topupWallet?: boolean;
    /** Used only in isolated test runs to exercise timeout-unknown-outcome handling */
    simulatedTransportOutcome?: 'PENDING' | 'TIMEOUT_UNKNOWN';
  }
): { payment: BillingPayment; deduplicated: boolean } {
  const amount = assertPosInt(input.amountMinor, 'amountMinor');
  if (!input.idempotencyKey?.trim()) {
    throw new BillingOpsError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'idempotencyKey is required for payment intent.');
  }
  const state = getTenantBillingOperationsState(tenantId);
  const existing = state.payments.find((p) => p.idempotencyKey === input.idempotencyKey);
  if (existing) return { payment: existing, deduplicated: true };

  const cap = PROVIDER_CAPABILITY_REGISTRY[input.provider];
  if (!cap) throw new BillingOpsError(400, 'UNSUPPORTED_PROVIDER', `Unsupported provider ${input.provider}`);

  const cfg = state.providerConfigs[input.provider];
  if (!cfg.enabled || !cfg.apiKeyConfigured || !cfg.webhookSecretConfigured) {
    throw new BillingOpsError(
      503,
      'PROVIDER_NOT_CONFIGURED',
      `${cap.displayName} is not configured or disabled. No fallback or fake success permitted.`
    );
  }
  if (!cap.supportedCurrencies.includes(input.currency)) {
    throw new BillingOpsError(
      400,
      'PROVIDER_CURRENCY_UNSUPPORTED',
      `${cap.displayName} does not support ${input.currency}.`
    );
  }

  let topupWalletId: string | null = null;
  if (input.topupWallet) {
    topupWalletId = getOrCreateWallet(state, input.currency).id;
  }

  const ts = nowIso();
  const isTimeout = input.simulatedTransportOutcome === 'TIMEOUT_UNKNOWN';
  const payment: BillingPayment = {
    id: `pay_${crypto.randomUUID().slice(0, 12)}`,
    idempotencyKey: input.idempotencyKey,
    provider: input.provider,
    providerPaymentRef: isTimeout ? null : `${input.provider.toLowerCase()}_pi_${crypto.randomUUID().slice(0, 10)}`,
    currency: input.currency,
    amountMinor: amount,
    refundedMinor: 0,
    chargebackMinor: 0,
    status: isTimeout ? 'UNKNOWN_TIMEOUT' : 'PENDING',
    targetInvoiceId: input.invoiceId ?? null,
    topupWalletId,
    errorCode: isTimeout ? 'GATEWAY_TIMEOUT_UNKNOWN_OUTCOME' : null,
    errorMessage: isTimeout ? 'Provider timed out; awaiting webhook or reconciliation before retry.' : null,
    reconciledAt: null,
    createdAt: ts,
    updatedAt: ts,
  };
  state.payments.push(payment);

  if (isTimeout) {
    state.outbox.push({
      id: `obx_${crypto.randomUUID().slice(0, 12)}`,
      idempotencyKey: `reconcile:${payment.id}`,
      topic: 'PROVIDER_RECONCILE',
      payload: { paymentId: payment.id, provider: input.provider },
      status: 'PENDING',
      retryCount: 0,
      maxRetries: 5,
      nextRetryAt: ts,
      lastError: null,
      createdAt: ts,
    });
  }

  saveState(tenantId, state);
  return { payment, deduplicated: false };
}

export function computeProviderWebhookSignature(secret: string, rawPayload: string): string {
  return crypto.createHmac('sha256', secret).update(rawPayload, 'utf8').digest('hex');
}

export function verifyAndProcessProviderWebhook(
  tenantId: string,
  input: {
    provider: ExternalPaymentProvider;
    providerEventId: string;
    eventType: 'PAYMENT_SETTLED' | 'PAYMENT_FAILED' | 'PAYMENT_REFUNDED' | 'PAYMENT_CHARGEBACK';
    paymentId: string;
    providerPaymentRef?: string;
    amountMinor?: number;
    rawPayload: string;
    signatureHex: string;
  }
): { event: ProviderWebhookEvent; payment: BillingPayment | null; deduplicated: boolean } {
  const state = getTenantBillingOperationsState(tenantId);
  const payloadSha256 = crypto.createHash('sha256').update(input.rawPayload, 'utf8').digest('hex');
  const secret = runtimeWebhookSecrets.get(`${tenantId}:${input.provider}`);

  // 1. Validate HMAC-SHA256 signature using constant-time compare
  let signatureValid = false;
  if (secret && input.signatureHex && /^[a-f0-9]{64}$/i.test(input.signatureHex)) {
    const expected = computeProviderWebhookSignature(secret, input.rawPayload);
    signatureValid = crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(input.signatureHex, 'hex'));
  }

  if (!signatureValid) {
    const rejected: ProviderWebhookEvent = {
      id: `pev_${crypto.randomUUID().slice(0, 12)}`,
      provider: input.provider,
      providerEventId: `${input.providerEventId}:rejected:${crypto.randomUUID().slice(0, 6)}`,
      eventType: input.eventType,
      signatureValid: false,
      payloadSha256,
      processedStatus: 'REJECTED_SIGNATURE',
      relatedPaymentId: input.paymentId,
      receivedAt: nowIso(),
    };
    state.providerEvents.push(rejected);
    saveState(tenantId, state);
    throw new BillingOpsError(401, 'INVALID_WEBHOOK_SIGNATURE', 'Webhook signature verification failed.');
  }

  // 2. Deduplicate by (provider, providerEventId)
  const existing = state.providerEvents.find(
    (e) => e.provider === input.provider && e.providerEventId === input.providerEventId
  );
  if (existing) {
    const pay = state.payments.find((p) => p.id === existing.relatedPaymentId) || null;
    return { event: existing, payment: pay, deduplicated: true };
  }

  const payment = state.payments.find((p) => p.id === input.paymentId) || null;
  const ts = nowIso();
  if (payment) {
    if (input.providerPaymentRef) payment.providerPaymentRef = input.providerPaymentRef;
    if (input.eventType === 'PAYMENT_SETTLED' && payment.status !== 'SETTLED') {
      payment.status = 'SETTLED';
      payment.errorCode = null;
      payment.errorMessage = null;
      payment.reconciledAt = ts;
      payment.updatedAt = ts;

      // Auto-allocate to target invoice or credit target wallet exactly once
      if (payment.targetInvoiceId) {
        const inv = state.invoices.find((i) => i.id === payment.targetInvoiceId);
        if (inv && inv.balanceDueMinor > 0) {
          const allocAmt = Math.min(payment.amountMinor, inv.balanceDueMinor);
          state.allocations.push({
            id: `alloc_${crypto.randomUUID().slice(0, 12)}`,
            paymentId: payment.id,
            invoiceId: inv.id,
            allocatedMinor: allocAmt,
            reversedMinor: 0,
            createdBy: `webhook:${input.provider}`,
            createdAt: ts,
          });
          recomputeInvoiceTotals(state, inv);
        }
      }
      if (payment.topupWalletId) {
        topupUsageWallet(tenantId, {
          currency: payment.currency,
          amountMinor: payment.amountMinor,
          idempotencyKey: `webhook_topup:${payment.id}`,
          referenceType: 'PAYMENT',
          referenceId: payment.id,
          actorId: `webhook:${input.provider}`,
          note: `${input.provider} settled wallet top-up`,
        });
      }
    } else if (input.eventType === 'PAYMENT_FAILED') {
      payment.status = 'FAILED';
      payment.reconciledAt = ts;
      payment.updatedAt = ts;
    } else if (input.eventType === 'PAYMENT_REFUNDED' || input.eventType === 'PAYMENT_CHARGEBACK') {
      recordPaymentRefundOrChargeback(tenantId, {
        paymentId: payment.id,
        kind: input.eventType === 'PAYMENT_CHARGEBACK' ? 'CHARGEBACK' : 'REFUND',
        amountMinor: input.amountMinor ?? payment.amountMinor,
        idempotencyKey: `webhook_rev:${input.providerEventId}`,
        actorId: `webhook:${input.provider}`,
      });
    }
  }

  const event: ProviderWebhookEvent = {
    id: `pev_${crypto.randomUUID().slice(0, 12)}`,
    provider: input.provider,
    providerEventId: input.providerEventId,
    eventType: input.eventType,
    signatureValid: true,
    payloadSha256,
    processedStatus: 'ACCEPTED',
    relatedPaymentId: payment?.id ?? null,
    receivedAt: ts,
  };
  state.providerEvents.push(event);
  saveState(tenantId, state);
  return { event, payment, deduplicated: false };
}

// ============================================================================
// 6. Automated Dunning (Sendqon Only — Never Fake Success) & POS Continuity
// ============================================================================

export function configureSendqonDunning(
  tenantId: string,
  input: {
    enabled: boolean;
    baseUrl?: string;
    channel?: 'whatsapp' | 'sms';
    apiKeyConfigured?: boolean;
    recipientPhone?: string | null;
    actorId: string;
    isAdmin: boolean;
  }
): SendqonDunningConfig {
  if (!input.isAdmin) {
    throw new BillingOpsError(403, 'ADMIN_REQUIRED', 'Admin permissions required to configure Sendqon dunning.');
  }
  const normalizedUrl = normalizeSendqonBaseUrl(input.baseUrl);
  if (!isSendqonEndpointUrl(normalizedUrl)) {
    throw new BillingOpsError(
      400,
      'SENDQON_ONLY_POLICY',
      'Only Sendqon API v1 endpoints are permitted for WhatsApp/SMS dunning (no direct Meta/Twilio bypass).'
    );
  }
  const state = getTenantBillingOperationsState(tenantId);
  state.sendqonConfig = {
    enabled: input.enabled,
    baseUrl: normalizedUrl,
    channel: input.channel || 'whatsapp',
    apiKeyConfigured: input.apiKeyConfigured ?? state.sendqonConfig.apiKeyConfigured,
    recipientPhoneE164: input.recipientPhone ? normalizeE164Phone(input.recipientPhone) : state.sendqonConfig.recipientPhoneE164,
    updatedBy: input.actorId,
    updatedAt: nowIso(),
  };
  saveState(tenantId, state);
  return state.sendqonConfig;
}

export function runAutomatedDunningForInvoice(
  tenantId: string,
  input: { invoiceId: string; daysOverdue: number; idempotencyKey: string }
): {
  attempt: CollectionAttempt;
  posCheckoutAllowedMidShift: true;
  softDegradationActive: boolean;
  deduplicated: boolean;
} {
  const state = getTenantBillingOperationsState(tenantId);
  const existing = state.collectionAttempts.find((a) => a.idempotencyKey === input.idempotencyKey);
  const softDegradationActive = input.daysOverdue >= state.dunningPolicy.softDegradationDay;
  if (existing) {
    return { attempt: existing, posCheckoutAllowedMidShift: true, softDegradationActive, deduplicated: true };
  }

  const inv = state.invoices.find((i) => i.id === input.invoiceId);
  if (!inv) throw new BillingOpsError(404, 'INVOICE_NOT_FOUND', `Invoice ${input.invoiceId} not found.`);

  const channel = state.sendqonConfig.channel === 'sms' ? 'SENDQON_SMS' : 'SENDQON_WHATSAPP';
  const ts = nowIso();
  const sendqonReady =
    state.sendqonConfig.enabled &&
    state.sendqonConfig.apiKeyConfigured &&
    Boolean(state.sendqonConfig.recipientPhoneE164);

  // Never fake success: if Sendqon is unconfigured, record UNCONFIGURED explicitly.
  const attempt: CollectionAttempt = {
    id: `col_${crypto.randomUUID().slice(0, 12)}`,
    invoiceId: inv.id,
    idempotencyKey: input.idempotencyKey,
    dunningStageDay: Math.max(0, Math.floor(input.daysOverdue)),
    channel,
    provider: 'SENDQON',
    status: sendqonReady ? 'QUEUED' : 'UNCONFIGURED',
    externalRef: null,
    errorCode: sendqonReady ? null : 'SENDQON_NOT_CONFIGURED',
    errorMessage: sendqonReady
      ? null
      : 'Sendqon API key or recipient phone is not configured; dunning dispatch was not sent.',
    attemptedAt: ts,
  };
  state.collectionAttempts.push(attempt);

  if (sendqonReady) {
    state.outbox.push({
      id: `obx_${crypto.randomUUID().slice(0, 12)}`,
      idempotencyKey: `dunning_outbox:${input.idempotencyKey}`,
      topic: 'SENDQON_DUNNING',
      payload: {
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        balanceDueMinor: inv.balanceDueMinor,
        currency: inv.currency,
        channel: state.sendqonConfig.channel,
        to: state.sendqonConfig.recipientPhoneE164,
        baseUrl: state.sendqonConfig.baseUrl,
      },
      status: 'PENDING',
      retryCount: 0,
      maxRetries: 5,
      nextRetryAt: ts,
      lastError: null,
      createdAt: ts,
    });
  }

  saveState(tenantId, state);
  return {
    attempt,
    posCheckoutAllowedMidShift: true, // Invariant: POS checkout is NEVER locked mid-shift
    softDegradationActive,
    deduplicated: false,
  };
}

export function evaluateBillingOpsPosContinuity(tenantId: string): {
  posCheckoutAllowedMidShift: true;
  offlineContinuityAllowed: true;
  openOverdueInvoices: number;
  softDegradationActive: boolean;
} {
  const state = getTenantBillingOperationsState(tenantId);
  const nowMs = Date.now();
  const overdue = state.invoices.filter(
    (i) => (i.status === 'OPEN' || i.status === 'PARTIALLY_PAID') && i.balanceDueMinor > 0 && Date.parse(i.dueAt) < nowMs
  );
  return {
    posCheckoutAllowedMidShift: true,
    offlineContinuityAllowed: true,
    openOverdueInvoices: overdue.length,
    softDegradationActive: overdue.length > 0,
  };
}
