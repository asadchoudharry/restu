import crypto from 'crypto';
import { DurableTenantStore } from './durable-module-store.ts';
import { isSendqonEndpointUrl, normalizeE164Phone, normalizeSendqonBaseUrl } from './sendqon-client.ts';
import type { SupportedBillingCurrency } from './billing-operations-engine.ts';

export type WorkspaceRole = 'OWNER' | 'CHEF' | 'AREA_MANAGER' | 'ACCOUNTANT';
export type DisclosureLevel = 'ESSENTIAL' | 'STANDARD' | 'ADVANCED';
export type BriefSlot = 'MORNING' | 'NIGHTLY';
export type IntegrationRegionCategory = 'PK' | 'GCC' | 'GLOBAL';

export interface WorkspaceRouteDef {
  routeKey: string;
  label: string;
  path: string;
  allowedRoles: WorkspaceRole[];
  requiredModule: string | null;
  minDisclosure: DisclosureLevel;
}

export const WORKSPACE_ROUTES: WorkspaceRouteDef[] = [
  {
    routeKey: 'POS_CHECKOUT',
    label: 'POS Checkout',
    path: '/pos',
    allowedRoles: ['OWNER', 'AREA_MANAGER'],
    requiredModule: null,
    minDisclosure: 'ESSENTIAL',
  },
  {
    routeKey: 'SIMPLE_ONBOARDING',
    label: 'Quick Setup & OCR Onboarding',
    path: '/workspaces/onboarding',
    allowedRoles: ['OWNER', 'AREA_MANAGER'],
    requiredModule: null,
    minDisclosure: 'ESSENTIAL',
  },
  {
    routeKey: 'UNIFIED_PRICING',
    label: 'Price Books & Branch Pricing',
    path: '/pricing',
    allowedRoles: ['OWNER', 'AREA_MANAGER'],
    requiredModule: 'MULTI_BRANCH',
    minDisclosure: 'STANDARD',
  },
  {
    routeKey: 'EXECUTIVE_BRIEFS',
    label: 'WhatsApp Executive Briefs',
    path: '/workspaces/briefs',
    allowedRoles: ['OWNER', 'AREA_MANAGER'],
    requiredModule: null,
    minDisclosure: 'ESSENTIAL',
  },
  {
    routeKey: 'KITCHEN_KDS',
    label: 'Kitchen Display & Prep',
    path: '/kds',
    allowedRoles: ['OWNER', 'CHEF', 'AREA_MANAGER'],
    requiredModule: 'KDS_PRO',
    minDisclosure: 'ESSENTIAL',
  },
  {
    routeKey: 'RECIPE_INVENTORY',
    label: 'Recipes & Kitchen Stock',
    path: '/inventory',
    allowedRoles: ['OWNER', 'CHEF', 'AREA_MANAGER'],
    requiredModule: 'INVENTORY_ERP',
    minDisclosure: 'STANDARD',
  },
  {
    routeKey: 'BRANCH_SCORECARDS',
    label: 'Multi-Branch Operations',
    path: '/branches',
    allowedRoles: ['OWNER', 'AREA_MANAGER'],
    requiredModule: 'MULTI_BRANCH',
    minDisclosure: 'STANDARD',
  },
  {
    routeKey: 'ACCOUNTING_GL',
    label: 'General Ledger & Journal',
    path: '/accounting',
    allowedRoles: ['OWNER', 'ACCOUNTANT'],
    requiredModule: 'ACCOUNTING_PRO',
    minDisclosure: 'ESSENTIAL',
  },
  {
    routeKey: 'TAX_RECONCILIATION',
    label: 'Invoices, Tax & Reconciliation',
    path: '/accounting/reconciliation',
    allowedRoles: ['OWNER', 'ACCOUNTANT'],
    requiredModule: 'ACCOUNTING_PRO',
    minDisclosure: 'STANDARD',
  },
  {
    routeKey: 'INTEGRATIONS_MARKETPLACE',
    label: 'Integrations Marketplace',
    path: '/workspaces/integrations',
    allowedRoles: ['OWNER', 'AREA_MANAGER'],
    requiredModule: null,
    minDisclosure: 'ADVANCED',
  },
];

export interface IntegrationCatalogTemplate {
  integrationKey: string;
  regionCategory: IntegrationRegionCategory;
  displayName: string;
  eligibleCountries: string[];
  description: string;
}

/**
 * Canonical regional integration catalog.
 * Invariant: EVERY integration option appears in EXACTLY ONE category (PK, GCC, or GLOBAL).
 */
export const CANONICAL_INTEGRATION_CATALOG: IntegrationCatalogTemplate[] = [
  // Pakistan (PK)
  {
    integrationKey: 'FBR_POS',
    regionCategory: 'PK',
    displayName: 'FBR POS Fiscal Reporting',
    eligibleCountries: ['PK'],
    description: 'Federal Board of Revenue real-time POS invoice reporting.',
  },
  {
    integrationKey: 'PRA_EIMS',
    regionCategory: 'PK',
    displayName: 'PRA e-IMS',
    eligibleCountries: ['PK'],
    description: 'Punjab Revenue Authority electronic invoice monitoring.',
  },
  {
    integrationKey: 'SRB_POS',
    regionCategory: 'PK',
    displayName: 'SRB POS Integration',
    eligibleCountries: ['PK'],
    description: 'Sindh Revenue Board POS fiscal reporting.',
  },
  {
    integrationKey: 'PAYFAST_PK',
    regionCategory: 'PK',
    displayName: 'PayFast Pakistan',
    eligibleCountries: ['PK'],
    description: 'PKR card and wallet payment acceptance.',
  },
  {
    integrationKey: 'RAAST_QR',
    regionCategory: 'PK',
    displayName: 'SBP Raast Dynamic QR',
    eligibleCountries: ['PK'],
    description: 'Instant bank-to-bank QR settlement in Pakistan.',
  },
  {
    integrationKey: 'FOODPANDA_PK',
    regionCategory: 'PK',
    displayName: 'Foodpanda Menu & Order Sync',
    eligibleCountries: ['PK'],
    description: 'Delivery aggregator order ingestion and menu sync.',
  },
  // GCC
  {
    integrationKey: 'ZATCA_PHASE2',
    regionCategory: 'GCC',
    displayName: 'ZATCA E-Invoicing',
    eligibleCountries: ['SA'],
    description: 'Saudi Arabia ZATCA cryptographic e-invoice clearance.',
  },
  {
    integrationKey: 'UAE_FTA_VAT',
    regionCategory: 'GCC',
    displayName: 'UAE FTA VAT Reporting',
    eligibleCountries: ['AE'],
    description: 'UAE Federal Tax Authority VAT audit file compliance.',
  },
  {
    integrationKey: 'PAYTABS_GCC',
    regionCategory: 'GCC',
    displayName: 'PayTabs GCC',
    eligibleCountries: ['SA', 'AE', 'BH', 'KW', 'OM', 'QA'],
    description: 'GCC multi-currency card and wallet processing.',
  },
  {
    integrationKey: 'TALABAT_GCC',
    regionCategory: 'GCC',
    displayName: 'Talabat Aggregator Sync',
    eligibleCountries: ['SA', 'AE', 'BH', 'KW', 'OM', 'QA'],
    description: 'GCC delivery aggregator order routing.',
  },
  // Global
  {
    integrationKey: 'SENDQON_MESSAGING',
    regionCategory: 'GLOBAL',
    displayName: 'Sendqon WhatsApp & SMS',
    eligibleCountries: ['*'],
    description: 'Executive briefs, receipts, and dunning via Sendqon API v1.',
  },
  {
    integrationKey: 'STRIPE_BILLING',
    regionCategory: 'GLOBAL',
    displayName: 'Stripe Billing',
    eligibleCountries: ['*'],
    description: 'International card and recurring subscription payments.',
  },
  {
    integrationKey: 'OCR_VISION',
    regionCategory: 'GLOBAL',
    displayName: 'Document & Menu OCR',
    eligibleCountries: ['*'],
    description: 'Photo-to-draft extraction for menus and supplier bills.',
  },
];

export interface WorkspacePreference {
  userId: string;
  roleWorkspace: WorkspaceRole;
  disclosureLevel: DisclosureLevel;
  pinnedWidgets: string[];
  updatedAt: string;
}

export interface SimpleOnboardingJob {
  id: string;
  restaurantName: string;
  branchName: string;
  tablesCount: number;
  staffPinRequired: false;
  defaultPinCreated: false;
  status: 'CREATED' | 'IN_PROGRESS' | 'COMPLETED';
  createdBy: string;
  createdAt: string;
}

export interface OcrExtractedLineItem {
  name: string;
  unit: string | null;
  unitPriceMinor: number | null;
  confidenceBps: number;
}

export interface OcrExtractionDraft {
  id: string;
  onboardingJobId: string | null;
  uploadSha256: string;
  sourceType: 'MENU_PHOTO' | 'SUPPLIER_BILL';
  currency: SupportedBillingCurrency;
  items: OcrExtractedLineItem[];
  minConfidenceBps: number;
  requiresManualReview: boolean;
  humanConfirmed: boolean;
  confirmedBy: string | null;
  confirmedAt: string | null;
  publishedAt: string | null;
  status: 'DRAFT' | 'CONFIRMED' | 'PUBLISHED' | 'REJECTED';
  createdAt: string;
}

export interface ConsentRecord {
  id: string;
  recipientPhoneE164: string;
  channel: 'SENDQON_WHATSAPP' | 'SENDQON_SMS';
  status: 'OPTED_IN' | 'OPTED_OUT';
  consentSource: string;
  updatedBy: string;
  updatedAt: string;
}

export interface BriefSchedule {
  id: string;
  briefSlot: BriefSlot;
  localTimeHhmm: string;
  timezone: string;
  templateCode: string;
  recipientPhoneE164: string;
  enabled: boolean;
  sendqonOnly: true;
  updatedBy: string;
  updatedAt: string;
}

export interface BriefDelivery {
  id: string;
  scheduleId: string;
  localBusinessDate: string;
  recipientPhoneE164: string;
  provider: 'SENDQON';
  status: 'QUEUED' | 'SENT' | 'UNCONFIGURED' | 'OPTED_OUT' | 'FAILED';
  externalRef: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface IntegrationCatalogState {
  integrationKey: string;
  regionCategory: IntegrationRegionCategory;
  displayName: string;
  eligibleCountries: string[];
  enabled: boolean;
  credentialsConfigured: boolean;
  validationStatus: 'UNCONFIGURED' | 'VALIDATED' | 'FAILED';
  lastError: string | null;
  updatedBy: string;
  updatedAt: string;
}

export interface TenantWorkspacesState {
  tenantId: string;
  billingCountry: string;
  preferences: Record<string, WorkspacePreference>;
  onboardingJobs: SimpleOnboardingJob[];
  ocrProviderConfigured: boolean;
  ocrProviderName: string | null;
  extractionDrafts: OcrExtractionDraft[];
  sendqonBaseUrl: string;
  sendqonApiKeyConfigured: boolean;
  consents: ConsentRecord[];
  briefSchedules: BriefSchedule[];
  briefDeliveries: BriefDelivery[];
  integrations: Record<string, IntegrationCatalogState>;
}

const workspacesStore = new DurableTenantStore<TenantWorkspacesState>('phase07_tenant_workspaces');

class WorkspaceOpsError extends Error {
  statusCode: number;
  code: string;
  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

const DISCLOSURE_RANK: Record<DisclosureLevel, number> = {
  ESSENTIAL: 1,
  STANDARD: 2,
  ADVANCED: 3,
};

function createInitialWorkspaceState(tenantId: string): TenantWorkspacesState {
  const ts = nowIso();
  const integrations: Record<string, IntegrationCatalogState> = {};
  for (const item of CANONICAL_INTEGRATION_CATALOG) {
    integrations[item.integrationKey] = {
      integrationKey: item.integrationKey,
      regionCategory: item.regionCategory,
      displayName: item.displayName,
      eligibleCountries: item.eligibleCountries,
      enabled: false,
      credentialsConfigured: false,
      validationStatus: 'UNCONFIGURED',
      lastError: null,
      updatedBy: 'system_seed',
      updatedAt: ts,
    };
  }
  return {
    tenantId,
    billingCountry: 'PK',
    preferences: {},
    onboardingJobs: [],
    ocrProviderConfigured: false,
    ocrProviderName: null,
    extractionDrafts: [],
    sendqonBaseUrl: normalizeSendqonBaseUrl(),
    sendqonApiKeyConfigured: false,
    consents: [],
    briefSchedules: [],
    briefDeliveries: [],
    integrations,
  };
}

export function getTenantWorkspacesState(tenantId: string): TenantWorkspacesState {
  let state = workspacesStore.get(tenantId);
  if (!state) {
    state = createInitialWorkspaceState(tenantId);
    workspacesStore.set(tenantId, state);
  }
  return state;
}

function saveState(tenantId: string, state: TenantWorkspacesState): void {
  workspacesStore.set(tenantId, state);
}

// ============================================================================
// 1. Role Workspaces, Progressive Disclosure & Module-Off Direct URL Denial
// ============================================================================

export function resolveRoleWorkspace(
  tenantId: string,
  input: {
    userId: string;
    role: WorkspaceRole;
    enabledModules: string[];
    disclosureLevel?: DisclosureLevel;
  }
): {
  role: WorkspaceRole;
  disclosureLevel: DisclosureLevel;
  visibleRoutes: WorkspaceRouteDef[];
  hiddenRouteKeys: string[];
} {
  const state = getTenantWorkspacesState(tenantId);
  const pref = state.preferences[input.userId];
  const disclosureLevel = input.disclosureLevel || pref?.disclosureLevel || 'ESSENTIAL';
  const enabledSet = new Set(input.enabledModules);

  const visibleRoutes: WorkspaceRouteDef[] = [];
  const hiddenRouteKeys: string[] = [];

  for (const r of WORKSPACE_ROUTES) {
    const roleOk = r.allowedRoles.includes(input.role);
    const modOk = r.requiredModule === null || enabledSet.has(r.requiredModule);
    const discOk = DISCLOSURE_RANK[disclosureLevel] >= DISCLOSURE_RANK[r.minDisclosure];
    if (roleOk && modOk && discOk) {
      visibleRoutes.push(r);
    } else {
      hiddenRouteKeys.push(r.routeKey);
    }
  }

  state.preferences[input.userId] = {
    userId: input.userId,
    roleWorkspace: input.role,
    disclosureLevel,
    pinnedWidgets: pref?.pinnedWidgets || [],
    updatedAt: nowIso(),
  };
  saveState(tenantId, state);
  return { role: input.role, disclosureLevel, visibleRoutes, hiddenRouteKeys };
}

export function assertWorkspaceRouteAccess(input: {
  role: WorkspaceRole;
  routeKey: string;
  enabledModules: string[];
}): WorkspaceRouteDef {
  const route = WORKSPACE_ROUTES.find((r) => r.routeKey === input.routeKey);
  if (!route) throw new WorkspaceOpsError(404, 'WORKSPACE_ROUTE_NOT_FOUND', `Unknown workspace route ${input.routeKey}`);
  if (!route.allowedRoles.includes(input.role)) {
    throw new WorkspaceOpsError(403, 'ROLE_FORBIDDEN', `Role ${input.role} is not permitted to access ${route.label}.`);
  }
  if (route.requiredModule && !input.enabledModules.includes(route.requiredModule)) {
    throw new WorkspaceOpsError(
      403,
      'MODULE_DISABLED',
      `Module ${route.requiredModule} is disabled for this tenant; direct access is denied.`
    );
  }
  return route;
}

// ============================================================================
// 2. Simple Onboarding (Restaurant Name Only Required; Main Branch; Tables 0; No Staff PIN)
// ============================================================================

export function createSimpleOnboardingJob(
  tenantId: string,
  input: {
    restaurantName: string;
    branchName?: string;
    tablesCount?: number;
    staffPin?: unknown;
    defaultPin?: unknown;
    actorId: string;
  }
): SimpleOnboardingJob {
  if (input.staffPin !== undefined || input.defaultPin !== undefined) {
    throw new WorkspaceOpsError(
      400,
      'DEFAULT_PIN_PROHIBITED',
      'Staff PINs are never requested or auto-created during onboarding.'
    );
  }
  const restaurantName = (input.restaurantName || '').trim();
  if (!restaurantName) {
    throw new WorkspaceOpsError(400, 'RESTAURANT_NAME_REQUIRED', 'Restaurant name is required.');
  }
  const branchName = (input.branchName || '').trim() || 'Main Branch';
  const tablesCount =
    input.tablesCount !== undefined ? Math.max(0, Math.trunc(Number(input.tablesCount))) : 0;

  const job: SimpleOnboardingJob = {
    id: `onb_${crypto.randomUUID().slice(0, 12)}`,
    restaurantName,
    branchName,
    tablesCount,
    staffPinRequired: false,
    defaultPinCreated: false,
    status: 'CREATED',
    createdBy: input.actorId,
    createdAt: nowIso(),
  };

  const state = getTenantWorkspacesState(tenantId);
  state.onboardingJobs.unshift(job);
  saveState(tenantId, state);
  return job;
}

// ============================================================================
// 3. Zero-Touch OCR Onboarding (Validate-or-Error, Confidence, Human Confirmation)
// ============================================================================

export function configureOcrProvider(
  tenantId: string,
  input: { providerName: string; apiKeyProvided: boolean; enabled: boolean }
): { ocrProviderConfigured: boolean; ocrProviderName: string | null } {
  if (input.enabled && (!input.providerName?.trim() || !input.apiKeyProvided)) {
    throw new WorkspaceOpsError(
      400,
      'OCR_CONFIGURATION_INVALID',
      'OCR provider name and valid API credentials are required to enable OCR.'
    );
  }
  const state = getTenantWorkspacesState(tenantId);
  state.ocrProviderConfigured = input.enabled && input.apiKeyProvided;
  state.ocrProviderName = input.enabled ? input.providerName.trim() : null;
  saveState(tenantId, state);
  return { ocrProviderConfigured: state.ocrProviderConfigured, ocrProviderName: state.ocrProviderName };
}

export function submitOcrExtractionDraft(
  tenantId: string,
  input: {
    onboardingJobId?: string | null;
    uploadSha256: string;
    sourceType: 'MENU_PHOTO' | 'SUPPLIER_BILL';
    currency: SupportedBillingCurrency;
    rawExtractedItems: Array<{
      name?: string;
      unit?: string | null;
      unitPriceMinor?: number | null;
      confidenceBps?: number;
    }>;
  }
): { draft: OcrExtractionDraft; deduplicated: boolean } {
  const state = getTenantWorkspacesState(tenantId);
  if (!state.ocrProviderConfigured) {
    throw new WorkspaceOpsError(
      503,
      'OCR_PROVIDER_NOT_CONFIGURED',
      'OCR provider is not configured. Configure valid OCR credentials before extracting photos.'
    );
  }
  if (!input.uploadSha256 || !/^[a-f0-9]{64}$/i.test(input.uploadSha256)) {
    throw new WorkspaceOpsError(400, 'MALFORMED_OCR_PAYLOAD', 'Valid 64-character SHA-256 upload checksum is required.');
  }
  const sha = input.uploadSha256.toLowerCase();
  const existing = state.extractionDrafts.find((d) => d.uploadSha256 === sha);
  if (existing) {
    return { draft: existing, deduplicated: true };
  }
  if (!Array.isArray(input.rawExtractedItems) || input.rawExtractedItems.length === 0) {
    throw new WorkspaceOpsError(400, 'MALFORMED_OCR_PAYLOAD', 'No structured items were extracted from the upload.');
  }

  // Never hallucinate missing fields: preserve null when OCR did not detect unit or price.
  const items: OcrExtractedLineItem[] = input.rawExtractedItems.map((it) => {
    const name = (it.name || '').trim();
    if (!name) {
      throw new WorkspaceOpsError(400, 'MALFORMED_OCR_PAYLOAD', 'Extracted item is missing a readable name.');
    }
    const conf = Number.isFinite(Number(it.confidenceBps))
      ? Math.max(0, Math.min(10000, Math.trunc(Number(it.confidenceBps))))
      : 0;
    const price =
      it.unitPriceMinor === null || it.unitPriceMinor === undefined
        ? null
        : Number.isSafeInteger(it.unitPriceMinor) && it.unitPriceMinor >= 0
          ? it.unitPriceMinor
          : null;
    return {
      name,
      unit: it.unit ? String(it.unit).trim() : null,
      unitPriceMinor: price,
      confidenceBps: conf,
    };
  });

  const minConfidenceBps = items.reduce((m, i) => Math.min(m, i.confidenceBps), 10000);
  const hasMissingFields = items.some((i) => i.unitPriceMinor === null || i.unit === null);
  const draft: OcrExtractionDraft = {
    id: `ocrd_${crypto.randomUUID().slice(0, 12)}`,
    onboardingJobId: input.onboardingJobId ?? null,
    uploadSha256: sha,
    sourceType: input.sourceType,
    currency: input.currency,
    items,
    minConfidenceBps,
    requiresManualReview: minConfidenceBps < 8000 || hasMissingFields,
    humanConfirmed: false, // Invariant: NEVER auto-publishes or posts without human confirmation
    confirmedBy: null,
    confirmedAt: null,
    publishedAt: null,
    status: 'DRAFT',
    createdAt: nowIso(),
  };

  state.extractionDrafts.unshift(draft);
  saveState(tenantId, state);
  return { draft, deduplicated: false };
}

export function confirmAndPublishOcrDraft(
  tenantId: string,
  input: {
    draftId: string;
    humanConfirmed: boolean;
    correctedItems?: OcrExtractedLineItem[];
    actorId: string;
  }
): OcrExtractionDraft {
  if (!input.humanConfirmed) {
    throw new WorkspaceOpsError(
      400,
      'HUMAN_CONFIRMATION_REQUIRED',
      'Explicit human review and confirmation is mandatory before publishing extracted menu or bill records.'
    );
  }
  const state = getTenantWorkspacesState(tenantId);
  const draft = state.extractionDrafts.find((d) => d.id === input.draftId);
  if (!draft) throw new WorkspaceOpsError(404, 'OCR_DRAFT_NOT_FOUND', `Draft ${input.draftId} not found.`);
  if (input.correctedItems && input.correctedItems.length > 0) {
    draft.items = input.correctedItems;
  }
  const ts = nowIso();
  draft.humanConfirmed = true;
  draft.confirmedBy = input.actorId;
  draft.confirmedAt = ts;
  draft.publishedAt = ts;
  draft.status = 'PUBLISHED';
  saveState(tenantId, state);
  return draft;
}

// ============================================================================
// 4. WhatsApp Executive Briefs via Sendqon Only (Consent, Local-Date Dedupe, Never Fake SENT)
// ============================================================================

export function configureBriefSendqon(
  tenantId: string,
  input: { baseUrl?: string; apiKeyConfigured: boolean }
): { sendqonBaseUrl: string; sendqonApiKeyConfigured: boolean } {
  const normalized = normalizeSendqonBaseUrl(input.baseUrl);
  if (!isSendqonEndpointUrl(normalized)) {
    throw new WorkspaceOpsError(400, 'SENDQON_ONLY_POLICY', 'Executive briefs must use Sendqon API v1 exclusively.');
  }
  const state = getTenantWorkspacesState(tenantId);
  state.sendqonBaseUrl = normalized;
  state.sendqonApiKeyConfigured = input.apiKeyConfigured;
  saveState(tenantId, state);
  return { sendqonBaseUrl: state.sendqonBaseUrl, sendqonApiKeyConfigured: state.sendqonApiKeyConfigured };
}

export function recordBriefConsent(
  tenantId: string,
  input: {
    recipientPhone: string;
    channel?: 'SENDQON_WHATSAPP' | 'SENDQON_SMS';
    status: 'OPTED_IN' | 'OPTED_OUT';
    consentSource: string;
    actorId: string;
  }
): ConsentRecord {
  const phone = normalizeE164Phone(input.recipientPhone);
  if (!phone) throw new WorkspaceOpsError(400, 'INVALID_PHONE', 'Valid recipient phone number is required.');
  const channel = input.channel || 'SENDQON_WHATSAPP';
  const state = getTenantWorkspacesState(tenantId);
  const existing = state.consents.find((c) => c.recipientPhoneE164 === phone && c.channel === channel);
  const ts = nowIso();
  if (existing) {
    existing.status = input.status;
    existing.consentSource = input.consentSource;
    existing.updatedBy = input.actorId;
    existing.updatedAt = ts;
    saveState(tenantId, state);
    return existing;
  }
  const rec: ConsentRecord = {
    id: `cons_${crypto.randomUUID().slice(0, 12)}`,
    recipientPhoneE164: phone,
    channel,
    status: input.status,
    consentSource: input.consentSource,
    updatedBy: input.actorId,
    updatedAt: ts,
  };
  state.consents.unshift(rec);
  saveState(tenantId, state);
  return rec;
}

export function upsertBriefSchedule(
  tenantId: string,
  input: {
    briefSlot: BriefSlot;
    localTimeHhmm: string;
    timezone?: string;
    templateCode: string;
    recipientPhone: string;
    enabled: boolean;
    actorId: string;
  }
): BriefSchedule {
  if (!/^[0-2][0-9]:[0-5][0-9]$/.test(input.localTimeHhmm)) {
    throw new WorkspaceOpsError(400, 'INVALID_LOCAL_TIME', 'Local time must be formatted as HH:MM.');
  }
  const phone = normalizeE164Phone(input.recipientPhone);
  if (!phone) throw new WorkspaceOpsError(400, 'INVALID_PHONE', 'Valid recipient phone is required.');
  const state = getTenantWorkspacesState(tenantId);
  const existing = state.briefSchedules.find((s) => s.briefSlot === input.briefSlot);
  const ts = nowIso();
  if (existing) {
    existing.localTimeHhmm = input.localTimeHhmm;
    existing.timezone = input.timezone || existing.timezone;
    existing.templateCode = input.templateCode.trim();
    existing.recipientPhoneE164 = phone;
    existing.enabled = input.enabled;
    existing.updatedBy = input.actorId;
    existing.updatedAt = ts;
    saveState(tenantId, state);
    return existing;
  }
  const sched: BriefSchedule = {
    id: `bsched_${crypto.randomUUID().slice(0, 12)}`,
    briefSlot: input.briefSlot,
    localTimeHhmm: input.localTimeHhmm,
    timezone: input.timezone || 'Asia/Karachi',
    templateCode: input.templateCode.trim(),
    recipientPhoneE164: phone,
    enabled: input.enabled,
    sendqonOnly: true,
    updatedBy: input.actorId,
    updatedAt: ts,
  };
  state.briefSchedules.push(sched);
  saveState(tenantId, state);
  return sched;
}

export function dispatchScheduledExecutiveBrief(
  tenantId: string,
  input: { scheduleId: string; localBusinessDate: string }
): { delivery: BriefDelivery; deduplicated: boolean } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.localBusinessDate)) {
    throw new WorkspaceOpsError(400, 'INVALID_LOCAL_DATE', 'localBusinessDate must be YYYY-MM-DD.');
  }
  const state = getTenantWorkspacesState(tenantId);
  const sched = state.briefSchedules.find((s) => s.id === input.scheduleId);
  if (!sched) throw new WorkspaceOpsError(404, 'BRIEF_SCHEDULE_NOT_FOUND', 'Brief schedule not found.');

  // Local business-date deduplication
  const existing = state.briefDeliveries.find(
    (d) => d.scheduleId === sched.id && d.localBusinessDate === input.localBusinessDate
  );
  if (existing) return { delivery: existing, deduplicated: true };

  // Consent / opt-out check
  const consent = state.consents.find(
    (c) => c.recipientPhoneE164 === sched.recipientPhoneE164 && c.channel === 'SENDQON_WHATSAPP'
  );
  let status: BriefDelivery['status'];
  let errorCode: string | null = null;
  let errorMessage: string | null = null;

  if (!consent || consent.status !== 'OPTED_IN') {
    status = 'OPTED_OUT';
    errorCode = 'CONSENT_REQUIRED';
    errorMessage = 'Recipient has not opted in or has opted out of WhatsApp executive briefs.';
  } else if (!state.sendqonApiKeyConfigured) {
    // NEVER fake SENT when Sendqon is unconfigured!
    status = 'UNCONFIGURED';
    errorCode = 'SENDQON_NOT_CONFIGURED';
    errorMessage = 'Sendqon API key is not configured; executive brief was not sent.';
  } else {
    status = 'QUEUED';
  }

  const delivery: BriefDelivery = {
    id: `bdel_${crypto.randomUUID().slice(0, 12)}`,
    scheduleId: sched.id,
    localBusinessDate: input.localBusinessDate,
    recipientPhoneE164: sched.recipientPhoneE164,
    provider: 'SENDQON',
    status,
    externalRef: null,
    errorCode,
    errorMessage,
    createdAt: nowIso(),
  };
  state.briefDeliveries.unshift(delivery);
  saveState(tenantId, state);
  return { delivery, deduplicated: false };
}

// ============================================================================
// 5. Integration Categories (PK / GCC / GLOBAL — Each Option Exactly Once)
// ============================================================================

export function listIntegrationsByCategory(
  tenantId: string,
  billingCountry?: string
): Record<IntegrationRegionCategory, Array<IntegrationCatalogState & { regionEligible: boolean }>> {
  const state = getTenantWorkspacesState(tenantId);
  const country = (billingCountry || state.billingCountry || 'PK').trim().toUpperCase();
  const grouped: Record<IntegrationRegionCategory, Array<IntegrationCatalogState & { regionEligible: boolean }>> = {
    PK: [],
    GCC: [],
    GLOBAL: [],
  };
  for (const item of Object.values(state.integrations)) {
    const regionEligible = item.eligibleCountries.includes('*') || item.eligibleCountries.includes(country);
    grouped[item.regionCategory].push({ ...item, regionEligible });
  }
  return grouped;
}

export function validateCatalogIntegration(
  tenantId: string,
  input: {
    integrationKey: string;
    billingCountry?: string;
    credentialsProvided: boolean;
    enabled: boolean;
    actorId: string;
  }
): IntegrationCatalogState {
  const state = getTenantWorkspacesState(tenantId);
  const item = state.integrations[input.integrationKey];
  if (!item) throw new WorkspaceOpsError(404, 'INTEGRATION_NOT_FOUND', `Unknown integration ${input.integrationKey}`);

  const country = (input.billingCountry || state.billingCountry || 'PK').trim().toUpperCase();
  const regionEligible = item.eligibleCountries.includes('*') || item.eligibleCountries.includes(country);
  if (input.enabled && !regionEligible) {
    throw new WorkspaceOpsError(
      403,
      'INTEGRATION_REGION_INELIGIBLE',
      `${item.displayName} is not eligible for billing country ${country}.`
    );
  }
  if (input.enabled && !input.credentialsProvided) {
    item.enabled = false;
    item.credentialsConfigured = false;
    item.validationStatus = 'FAILED';
    item.lastError = `Missing required credentials for ${item.displayName}.`;
    item.updatedBy = input.actorId;
    item.updatedAt = nowIso();
    saveState(tenantId, state);
    throw new WorkspaceOpsError(400, 'INTEGRATION_CREDENTIALS_REQUIRED', item.lastError);
  }

  item.enabled = input.enabled;
  item.credentialsConfigured = input.credentialsProvided;
  item.validationStatus = input.enabled ? 'VALIDATED' : 'UNCONFIGURED';
  item.lastError = null;
  item.updatedBy = input.actorId;
  item.updatedAt = nowIso();
  saveState(tenantId, state);
  return item;
}
