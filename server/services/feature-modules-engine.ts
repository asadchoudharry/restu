import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { getRequestScope } from '../context.ts';
import { isStrictProductionMode } from './runtime-mode.ts';

export type PricingPlanTier = 'STARTER' | 'GROWTH' | 'PRO' | 'ENTERPRISE';

export type FeatureModuleCode =
  | 'CORE_BRAND_OPS'
  | 'INVENTORY_SUPPLY_ERP'
  | 'KITCHEN_GUEST_FLOW'
  | 'CRM_LOYALTY_GROWTH'
  | 'HR_SHIFT_LOSS_PREV'
  | 'TREASURY_FINANCE_PRO'
  | 'EVENTS_CATERING_SUITE'
  | 'COMPLIANCE_AI_COPILOT'
  | 'MULTI_BRANCH'
  | 'FRANCHISE_HQ';

export interface ModuleFeatureItem {
  featureId: string; // Matches EnterpriseSuiteHubView HubTab ID
  name: string;
  description: string;
  apiPrefixes: string[];
  enabled: boolean;
  coreProtected?: boolean;
}

export interface CommercialModule {
  moduleCode: FeatureModuleCode;
  name: string;
  tagline: string;
  includedFromPlan: PricingPlanTier | 'ADD_ON_ONLY';
  addonPricePkr: number;
  enabled: boolean;
  features: ModuleFeatureItem[];
}

export interface FeatureSwitchAuditLog {
  id: string;
  scope: 'MODULE' | 'FEATURE' | 'PLAN_PRESET' | 'PRICING';
  targetId: string;
  previousValue: string;
  newValue: string;
  reason: string;
  createdAt: string;
}

export interface BranchPricingConfig {
  includedBranches: number;
  extraBranchPricePkr: number;
  franchiseOutletPricePkr: number;
  hardBranchLimit: boolean;
}

export interface TenantFeatureModulesState {
  activePlan: PricingPlanTier;
  modules: CommercialModule[];
  auditLogs: FeatureSwitchAuditLog[];
  branchPricing?: BranchPricingConfig;
  branchUsage?: { activeBranches: number; franchiseOutlets: number };
}

// Owner rates 2026-12-16: extra branch Rs 10,000/mo, franchise outlet
// Rs 10,000/mo, Franchise HQ add-on Rs 15,000/mo. All Super-Admin editable.
export const DEFAULT_BRANCH_PRICING: BranchPricingConfig = {
  includedBranches: 1,
  extraBranchPricePkr: 10_000,
  franchiseOutletPricePkr: 10_000,
  hardBranchLimit: false,
};
export const INCLUDED_BRANCHES_BY_PLAN: Record<PricingPlanTier, number> = {
  STARTER: 1, GROWTH: 1, PRO: 3, ENTERPRISE: 3,
};

export const PLAN_RANK: Record<PricingPlanTier, number> = {
  STARTER: 1,
  GROWTH: 2,
  PRO: 3,
  ENTERPRISE: 4,
};

// Canonical owner ruling 2026-12-16: Starter 6,000 / Growth 12,000 /
// Pro 24,000. ENTERPRISE is the internal top tier = Pro price.
export const PLAN_BASE_PRICE_PKR: Record<PricingPlanTier, number> = {
  STARTER: 6_000,
  GROWTH: 12_000,
  PRO: 24_000,
  ENTERPRISE: 24_000,
};

const tenantStates = new DurableTenantStore<TenantFeatureModulesState>('feature_modules');

function createDefaultModules(): CommercialModule[] {
  return [
    {
      moduleCode: 'CORE_BRAND_OPS',
      name: 'Core Tax, Receipts & Offline Ops',
      tagline: 'Pakistan Non-Filer / Tax branding, offline LAN sync, period lock & hardware controls.',
      includedFromPlan: 'STARTER',
      addonPricePkr: 0,
      enabled: true,
      features: [
        {
          featureId: 'BRANDING',
          name: 'Tax / Without-Tax & Receipts',
          description: 'Business profile, Non-Filer 0% tax mode, thermal & A4 receipt branding.',
          apiPrefixes: ['/api/v1/enterprise/business-profile'],
          enabled: true,
          coreProtected: true,
        },
        {
          featureId: 'LAN_SYNC',
          name: 'Offline LAN Sync',
          description: 'Local-first offline queue deduplication and LAN terminal sync.',
          apiPrefixes: ['/api/v1/sync/lan-status', '/api/v1/sync/lan-batch', '/api/v1/sync/delta'],
          enabled: true,
        },
        {
          featureId: 'OPS_CONTROLS',
          name: 'Ops Controls: Lock, FEFO & Hardware',
          description: 'Accounting period lock, FEFO batch controls, and print spooler diagnostics.',
          apiPrefixes: ['/api/v1/enterprise/ops-controls'],
          enabled: true,
        },
      ],
    },
    {
      moduleCode: 'INVENTORY_SUPPLY_ERP',
      name: 'Inventory, Procurement & Margin ERP',
      tagline: 'Multi-warehouse ERP, 3-way AP match, vendor rate-spike audit & food waste ESG.',
      includedFromPlan: 'GROWTH',
      addonPricePkr: 4_500,
      enabled: true,
      features: [
        {
          featureId: 'WAREHOUSE',
          name: 'Warehouse ERP & Fraud',
          description: 'Main-to-kitchen transfers, central kitchen production & variance radar.',
          apiPrefixes: ['/api/v1/warehouse-ops'],
          enabled: true,
        },
        {
          featureId: 'PROCUREMENT_AP',
          name: 'Purchase Orders, 3-Way Match & AP',
          description: 'Automated reorder POs, GRN 3-way matching holds & vendor AP aging.',
          apiPrefixes: ['/api/v1/procurement-ap'],
          enabled: true,
        },
        {
          featureId: 'MARGIN_AUDIT',
          name: 'Vendor Rate Audit & Re-Pricing',
          description: 'Contract price-spike audit, debit note GL & 1-click Rs-10 menu re-pricing.',
          apiPrefixes: ['/api/v1/margin-audit'],
          enabled: true,
        },
        {
          featureId: 'WASTE_SUSTAINABILITY',
          name: 'Food Waste & ESG Carbon',
          description: 'Spoilage stock write-offs (GL 5150/1200), donations & CO2e carbon tracker.',
          apiPrefixes: ['/api/v1/waste-sustainability'],
          enabled: true,
        },
        {
          featureId: 'SUPPLIER_RFQ_PORTAL',
          name: 'Supplier Portal & Bid RFQ Comparison',
          description: 'Multi-vendor RFQ bidding, weighted price/lead/quality scoring & 1-click PO award.',
          apiPrefixes: ['/api/v1/supplier-rfq'],
          enabled: true,
        },
      ],
    },
    {
      moduleCode: 'KITCHEN_GUEST_FLOW',
      name: 'Table QR, Kitchen SLA & Guest Flow',
      tagline: 'Self-ordering Table QR, reservations/waitlist & peak-hour kitchen ETA throttling.',
      includedFromPlan: 'GROWTH',
      addonPricePkr: 3_500,
      enabled: true,
      features: [
        {
          featureId: 'TABLE_QR_EXPO',
          name: 'Table QR & Expo',
          description: 'Contactless QR ordering, waiter calls & expo handover.',
          apiPrefixes: ['/api/v1/table-qr-expo'],
          enabled: true,
        },
        {
          featureId: 'RESERVATIONS_WAITLIST',
          name: 'Reservations, Waitlist & Deposits',
          description: 'Table overlap guard, deposit policies, no-show forfeiture & SMS waitlist.',
          apiPrefixes: ['/api/v1/reservations-waitlist'],
          enabled: true,
        },
        {
          featureId: 'KITCHEN_SLA',
          name: 'Kitchen SLA & ETA Throttle',
          description: 'Station load forecasting, peak bottlenecks & dynamic Foodpanda/Yango ETA.',
          apiPrefixes: ['/api/v1/kitchen-sla'],
          enabled: true,
        },
        {
          featureId: 'KDS_RECIPE_ALLERGEN_GUIDES',
          name: 'KDS Recipe Cards & Allergen Alerts',
          description: 'Bilingual EN/Urdu station prep steps, CCP target temps & live allergen banners.',
          apiPrefixes: ['/api/v1/kds-recipe-guides'],
          enabled: true,
        },
      ],
    },
    {
      moduleCode: 'CRM_LOYALTY_GROWTH',
      name: 'CRM, Promos, Gift Cards & Win-Back',
      tagline: 'Dynamic price-books, gift cards, guest recovery & AI churn win-back campaigns.',
      includedFromPlan: 'PRO',
      addonPricePkr: 4_000,
      enabled: true,
      features: [
        {
          featureId: 'GIFT_CARDS',
          name: 'Gift Cards & Liability',
          description: 'Branded digital gift cards, balance ledger & deferred liability tracking.',
          apiPrefixes: ['/api/v1/gift-cards'],
          enabled: true,
        },
        {
          featureId: 'PRICEBOOK_PROMOS',
          name: 'Price-Books, Happy-Hour & Combos',
          description: 'Channel markups, time-windowed happy hours & combo savings guard.',
          apiPrefixes: ['/api/v1/pricebook-promo', '/api/v1/catalog/happy-hour', '/api/v1/coupons'],
          enabled: true,
        },
        {
          featureId: 'GUEST_EXPERIENCE_TIPS',
          name: 'Guest Recovery, Audits & Tip-Pool',
          description: 'Detractor recovery vouchers, mystery audits & exact paisa tip-pool GL.',
          apiPrefixes: ['/api/v1/guest-experience'],
          enabled: true,
        },
        {
          featureId: 'CRM_CHURN',
          name: 'Churn Radar & VIP Loyalty',
          description: 'RFM churn prediction, WhatsApp/SMS win-back ROI & dynamic loyalty tiers.',
          apiPrefixes: ['/api/v1/crm-churn'],
          enabled: true,
        },
        {
          featureId: 'LOYALTY_ORDERING',
          name: 'Loyalty Points & Direct Ordering',
          description: 'Customer loyalty accounts, direct web storefront and guest feedback inbox.',
          apiPrefixes: ['/api/v1/loyalty-ordering'],
          enabled: true,
        },
        {
          featureId: 'SENDQON_AUTOMATIONS',
          name: 'WhatsApp & SMS Automations',
          description: 'Sendqon automation workflows, message outbox and campaign triggers.',
          apiPrefixes: ['/api/v1/automations', '/api/v1/sendqon', '/api/v1/comms/sendqon'],
          enabled: true,
        },
        {
          featureId: 'MENU_AB_UPSELL',
          name: 'Menu A/B Testing',
          description: 'Live menu A/B experiments with real assignment, contribution PKR & z-test significance.',
          apiPrefixes: ['/api/v1/menu-ab-upsell', '/api/v1/growth/ab'],
          enabled: true,
        },
        {
          featureId: 'UPSELL_RULES',
          name: 'Dynamic Upsell Rules',
          description: 'POS, Waiter, QR, Web & Kiosk upsell prompts with attach-rate reporting.',
          apiPrefixes: ['/api/v1/growth/upsell'],
          enabled: true,
        },
        {
          featureId: 'ONLINE_ORDERING_PUBLIC',
          name: 'Public Web Store & QR Guest App',
          description: 'Tenant-branded storefront, phone-OTP account & unified order pipeline.',
          apiPrefixes: ['/api/v1/pipeline/storefront', '/api/v1/pipeline/public/orders'],
          enabled: true,
        },
        {
          featureId: 'SENDQON_INBOX',
          name: 'Sendqon Messages Inbox',
          description: 'Two-pane webhook-fed WhatsApp inbox with opt-out & WABA 24h window.',
          apiPrefixes: ['/api/v1/pipeline/inbox'],
          enabled: true,
        },
        {
          featureId: 'REVIEW_CENTRE_GBP',
          name: 'Review Centre & Google Business Profile',
          description: 'Unified WhatsApp/QR/Google reviews, Mystery Shopper & manager-approved replies.',
          apiPrefixes: ['/api/v1/consolidation/reviews', '/api/v1/intelligence/gbp'],
          enabled: true,
        },
        {
          featureId: 'TV_DIGITAL_MENU',
          name: 'Digital TV Menu & Media Library',
          description: 'Paired kiosk TV screens, video/GIF heroes & daypart playlists.',
          apiPrefixes: ['/api/v1/growth/tv'],
          enabled: true,
        },
      ],
    },
    {
      moduleCode: 'HR_SHIFT_LOSS_PREV',
      name: 'HR Payroll, Shift Audit & Staff KPIs',
      tagline: 'Roster/payroll, blind cash handover loss-prevention & staff upsell scorecards.',
      includedFromPlan: 'PRO',
      addonPricePkr: 4_500,
      enabled: true,
      features: [
        {
          featureId: 'HR_PAYROLL',
          name: 'HR, Roster, Attendance & Payroll',
          description: 'Shift conflict guard, late/OT attendance, peshgi caps & monthly payroll.',
          apiPrefixes: ['/api/v1/hr-payroll'],
          enabled: true,
        },
        {
          featureId: 'SHIFT_AUDIT',
          name: 'Shift Handover & Loss-Prevention',
          description: 'Blind cash drawer denomination count, Over/Short GL & WhatsApp LP digest.',
          apiPrefixes: ['/api/v1/shift-audit'],
          enabled: true,
        },
        {
          featureId: 'STAFF_PERFORMANCE',
          name: 'Staff Scorecards & Labor Ratio',
          description: 'Waiter/cashier scorecards, upsell commission GL & labor-to-sales ratio.',
          apiPrefixes: ['/api/v1/staff-performance'],
          enabled: true,
        },
        {
          featureId: 'STAFF_TRAINING_SOP',
          name: 'Staff Training, Certs & SOP Checklists',
          description: 'Food-safety certification expiry radar, shift SOP checklists & manager sign-off compliance.',
          apiPrefixes: ['/api/v1/staff-training-sop'],
          enabled: true,
        },
      ],
    },
    {
      moduleCode: 'TREASURY_FINANCE_PRO',
      name: 'Treasury & Bank Recon',
      tagline: 'Bank statement matching, CIT vault slips & P&L variance.',
      includedFromPlan: 'ENTERPRISE',
      addonPricePkr: 6_000,
      enabled: true,
      features: [
        {
          featureId: 'TREASURY_RECON',
          name: 'Bank Recon, CIT Vault & P&L Budgets',
          description: 'Auto bank reconciliation, cash-in-transit slips & monthly P&L alerts.',
          apiPrefixes: ['/api/v1/treasury-recon'],
          enabled: true,
        },
        {
          featureId: 'CASHFLOW_PAYMENTS',
          name: 'Cash Flow Forecast & IBFT Batches',
          description: '14-day rolling liquidity forecast, daily vendor payment queue & cheque/IBFT batch GL.',
          apiPrefixes: ['/api/v1/cashflow-payments'],
          enabled: true,
        },
      ],
    },
    {
      moduleCode: 'EVENTS_CATERING_SUITE',
      name: 'Events, Banquets & Central Commissary',
      tagline: 'Banquet hall bookings, B2B catering contracts, BOM prep sheets & commissary billing.',
      includedFromPlan: 'ADD_ON_ONLY',
      addonPricePkr: 5_000,
      enabled: true,
      features: [
        {
          featureId: 'EVENTS',
          name: 'Events & Banquets',
          description: 'Venue overlap protection, event packages & advance deposit GL.',
          apiPrefixes: ['/api/v1/enterprise/events'],
          enabled: true,
        },
        {
          featureId: 'CATERING_COMMISSARY',
          name: 'Catering Contracts & Commissary',
          description: 'Catering contracts, BOM batch prep sheets & inter-branch commissary billing.',
          apiPrefixes: ['/api/v1/catering-commissary'],
          enabled: true,
        },
        {
          featureId: 'BANQUET_PROPOSALS_MILESTONES',
          name: 'Banquet Proposals, E-Sign & Milestones',
          description: 'Tamper-evident SHA-256 client e-signatures, 30/40/30 milestone invoicing & balanced GL.',
          apiPrefixes: ['/api/v1/banquet-proposals'],
          enabled: true,
        },
      ],
    },
    {
      moduleCode: 'COMPLIANCE_AI_COPILOT',
      name: 'HACCP Safety, Maintenance & AI Copilot',
      tagline: 'Food safety logs, kitchen equipment maintenance & bilingual AI Business Intelligence.',
      includedFromPlan: 'ADD_ON_ONLY',
      addonPricePkr: 5_500,
      enabled: true,
      features: [
        {
          featureId: 'HACCP_SAFETY',
          name: 'HACCP Food Safety & Allergens',
          description: 'Chiller temp breach alerts, shelf-life prep labels & allergen matrix.',
          apiPrefixes: ['/api/v1/haccp-safety'],
          enabled: true,
        },
        {
          featureId: 'EQUIPMENT_UTILITY',
          name: 'Equipment Maintenance & Utilities',
          description: 'Preventive kitchen asset alerts, breakdown GL & electricity/gas meters.',
          apiPrefixes: ['/api/v1/equipment-utility'],
          enabled: true,
        },
        {
          featureId: 'AI_BI',
          name: 'AI Business Intelligence & Copilot',
          description: '7-day sales forecasting, menu margin diagnostics & bilingual executive Q&A.',
          apiPrefixes: ['/api/v1/ai-bi'],
          enabled: true,
        },
        {
          featureId: 'PRODUCTION_READINESS_AUDIT',
          name: 'Bank Accounts & Registry',
          description: 'Registered bank accounts for reconciliation, cash deposits and IBFT payouts.',
          apiPrefixes: ['/api/v1/production-readiness'],
          enabled: true,
        },
        {
          featureId: 'LICENSE_COMPLIANCE_VAULT',
          name: 'License & Compliance Renewal Vault',
          description: 'Multi-authority (PFA, PRA/FBR, Fire NOC, Municipal, Gas) renewal tracking & inspection readiness score.',
          apiPrefixes: ['/api/v1/license-compliance'],
          enabled: true,
        },
      ],
    },
    {
      moduleCode: 'MULTI_BRANCH',
      name: 'Multi-Branch Operations',
      tagline: 'Branch registry, consolidated rollup & inter-branch transfers.',
      includedFromPlan: 'PRO',
      addonPricePkr: 4_000,
      enabled: true,
      features: [
        {
          featureId: 'BRANCH_REGISTRY',
          name: 'Branch Registry & Switcher',
          description: 'Add and manage company branches with per-branch oversight.',
          apiPrefixes: ['/api/v1/enterprise/branches', '/api/v1/branch-subscriptions'],
          enabled: true,
        },
        {
          featureId: 'BRANCH_ROLLUP',
          name: 'Consolidated Branch Rollup',
          description: 'Consolidated sales and P&L across all branches.',
          apiPrefixes: ['/api/v1/table-qr-expo/franchise'],
          enabled: true,
        },
        {
          featureId: 'INTER_BRANCH',
          name: 'Inter-Branch Transfers',
          description: 'Stock transfers and rebalance between branches.',
          apiPrefixes: ['/api/v1/warehouses/transfers'],
          enabled: true,
        },
      ],
    },
    {
      moduleCode: 'FRANCHISE_HQ',
      name: 'Franchise HQ',
      tagline: 'Franchisee registry, royalty rules, royalty billing & boardroom pack.',
      includedFromPlan: 'ADD_ON_ONLY',
      addonPricePkr: 15_000,
      enabled: true,
      features: [
        {
          featureId: 'FRANCHISE',
          name: 'Franchise & Branches',
          description: 'Franchisee registry, royalty rules & centralized oversight.',
          apiPrefixes: ['/api/v1/enterprise/franchise', '/api/v1/franchise-hierarchy'],
          enabled: true,
        },
        {
          featureId: 'FRANCHISE_BOARDROOM',
          name: 'Franchise Billing & Boardroom Pack',
          description: 'Royalty billing, marketing fund & boardroom pack.',
          apiPrefixes: ['/api/v1/franchise-boardroom'],
          enabled: true,
        },
      ],
    },
  ];
}

export function getTenantFeatureModulesState(tenantId: string): TenantFeatureModulesState {
  let state = tenantStates.get(tenantId);
  if (!state) {
    // SaaS-001: Fail closed to STARTER in production or when RESTU_FAIL_CLOSED_ENTITLEMENTS=true
    const failClosed =
      process.env.RESTU_FAIL_CLOSED_ENTITLEMENTS === 'true' ||
      isStrictProductionMode();
    const defaultPlan: PricingPlanTier = failClosed ? 'STARTER' : 'ENTERPRISE';
    const modules = createDefaultModules();
    if (failClosed) {
      const starterRank = PLAN_RANK.STARTER;
      for (const mod of modules) {
        const included = mod.includedFromPlan !== 'ADD_ON_ONLY' && PLAN_RANK[mod.includedFromPlan] <= starterRank;
        mod.enabled = included;
        for (const feat of mod.features) {
          feat.enabled = Boolean(feat.coreProtected) || included;
        }
      }
    }
    state = {
      activePlan: defaultPlan,
      modules,
      auditLogs: [],
    };
    tenantStates.set(tenantId, state);
    state = tenantStates.get(tenantId)!;
  }
  reconcileCatalog(state);
  if (state.auditLogs.length > 200) state.auditLogs.length = 200;
  return state;
}

/** Merge newly shipped catalog modules/features into persisted tenant state. */
function reconcileCatalog(state: TenantFeatureModulesState): void {
  // Migration 2026-12-17: FRANCHISE/FRANCHISE_BOARDROOM moved from
  // TREASURY_FINANCE_PRO to FRANCHISE_HQ. Preserve prior enablement so no
  // running tenant loses a feature it had.
  const legacyTreasury = state.modules.find((m) => m.moduleCode === 'TREASURY_FINANCE_PRO');
  let legacyFranchiseEnabled: boolean | undefined;
  if (legacyTreasury) {
    const legacy = legacyTreasury.features.filter((f) => f.featureId === 'FRANCHISE' || f.featureId === 'FRANCHISE_BOARDROOM');
    if (legacy.length) {
      legacyFranchiseEnabled = legacyTreasury.enabled && legacy.some((f) => f.enabled);
      legacyTreasury.features = legacyTreasury.features.filter((f) => f.featureId !== 'FRANCHISE' && f.featureId !== 'FRANCHISE_BOARDROOM');
      legacyTreasury.name = 'Treasury & Bank Recon';
    }
  }
  if (!state.branchPricing) {
    state.branchPricing = { ...DEFAULT_BRANCH_PRICING, includedBranches: INCLUDED_BRANCHES_BY_PLAN[state.activePlan] ?? 1 };
  }
  const catalog = createDefaultModules();
  for (const catMod of catalog) {
    let mod = state.modules.find((m) => m.moduleCode === catMod.moduleCode);
    if (!mod) {
      const covered = isModuleIncludedInPlan(catMod, state.activePlan);
      mod = { ...catMod, enabled: covered || catMod.features.some((f) => f.coreProtected) };
      for (const f of mod.features) f.enabled = mod.enabled || Boolean(f.coreProtected);
      state.modules.push(mod);
      continue;
    }
    for (const catFeat of catMod.features) {
      const existing = mod.features.find((f) => f.featureId === catFeat.featureId);
      if (!existing) {
        mod.features.push({ ...catFeat, enabled: mod.enabled || Boolean(catFeat.coreProtected) });
      } else if (JSON.stringify(existing.apiPrefixes || []) !== JSON.stringify(catFeat.apiPrefixes || [])) {
        existing.apiPrefixes = catFeat.apiPrefixes;
      }
    }
  }
  const franchiseHq = state.modules.find((m) => m.moduleCode === 'FRANCHISE_HQ');
  if (franchiseHq && legacyFranchiseEnabled !== undefined && !state.auditLogs.some((a) => a.targetId === 'FRANCHISE_HQ_MIGRATION')) {
    franchiseHq.enabled = legacyFranchiseEnabled;
    for (const f of franchiseHq.features) f.enabled = legacyFranchiseEnabled;
    state.auditLogs.unshift({
      id: `fsw-${crypto.randomUUID().slice(0, 8)}`, scope: 'MODULE', targetId: 'FRANCHISE_HQ_MIGRATION',
      previousValue: 'TREASURY_FINANCE_PRO', newValue: String(legacyFranchiseEnabled),
      reason: 'Franchise features moved to Franchise HQ module; prior enablement preserved',
      createdAt: new Date().toISOString(),
    });
  }
  enforceModuleDependency(state);
}

/** Franchise HQ needs Multi-Branch: turning Franchise on auto-enables it. */
export function enforceModuleDependency(state: TenantFeatureModulesState): void {
  const franchise = state.modules.find((m) => m.moduleCode === 'FRANCHISE_HQ');
  const multi = state.modules.find((m) => m.moduleCode === 'MULTI_BRANCH');
  if (franchise?.enabled && multi && !multi.enabled) {
    multi.enabled = true;
    for (const f of multi.features) f.enabled = true;
  }
}

export function planTierFromPackageTier(packageTier: string | undefined | null): PricingPlanTier {
  const t = String(packageTier || '').toUpperCase();
  if (t.includes('ENTERPRISE') || t.includes('SCALE')) return 'ENTERPRISE';
  if (t.includes('PRO')) return 'PRO';
  if (t.includes('GROWTH')) return 'GROWTH';
  return 'STARTER';
}

/**
 * Provision feature-module state from the tenant's real plan.
 * Only creates state when none exists (post-hydration), so manual
 * super-admin toggles are never overwritten on restart.
 */
export function ensureFeatureModulesProvisioned(tenantId: string, packageTier: string | undefined | null): void {
  const tier = planTierFromPackageTier(packageTier);
  if (tenantStates.has(tenantId)) {
    // Reconcile tenants stuck below their paid plan (old STARTER default):
    // upgrade-only, manual toggles above plan are never downgraded.
    const existing = getTenantFeatureModulesState(tenantId);
    // Paid plan is source of truth both ways: a tenant grandfathered to
    // ENTERPRISE defaults must not keep Pro-only options (e.g. New Branch
    // Setup) on a Growth Rs 12,000 plan. Downgrade preset re-applies plan
    // entitlements; add-ons are re-enabled only via Super Admin purchase.
    if (PLAN_RANK[existing.activePlan] !== PLAN_RANK[tier]) {
      applyPricingPlanPreset(existing, tier, tier === 'ENTERPRISE');
    }
    return;
  }
  const state = getTenantFeatureModulesState(tenantId);
  applyPricingPlanPreset(state, tier, tier === 'ENTERPRISE');
}

/** Force-apply a plan preset (plan change / new tenant provisioning). */
export function provisionFeatureModulesForPlan(tenantId: string, plan: string): void {
  const tier = planTierFromPackageTier(plan);
  const state = getTenantFeatureModulesState(tenantId);
  applyPricingPlanPreset(state, tier, tier === 'ENTERPRISE');
}

export function getFeatureModuleCatalog() {
  return createDefaultModules().map((m) => ({
    moduleCode: m.moduleCode,
    name: m.name,
    tagline: m.tagline,
    includedFromPlan: m.includedFromPlan,
    addonPricePkr: m.addonPricePkr,
    features: m.features.map((f) => ({ featureId: f.featureId, name: f.name, description: f.description, coreProtected: Boolean(f.coreProtected) })),
  }));
}

export function validatePlanSelection(moduleCodes: unknown, featureIds: unknown) {
  const catalog = getFeatureModuleCatalog();
  const validModules = new Set(catalog.map((m) => m.moduleCode));
  const validFeatures = new Set(catalog.flatMap((m) => m.features.map((f) => f.featureId)));
  const modules = Array.isArray(moduleCodes) ? [...new Set(moduleCodes.map(String))] : [];
  const features = Array.isArray(featureIds) ? [...new Set(featureIds.map(String))] : [];
  const bad = [...modules.filter((m) => !validModules.has(m as FeatureModuleCode)), ...features.filter((f) => !validFeatures.has(f))];
  return { ok: bad.length === 0, bad, moduleCodes: modules, featureIds: features };
}

export function applyPlanSelection(
  state: TenantFeatureModulesState,
  moduleCodes: string[],
  featureIds: string[],
  reason = 'Plan module/feature selection provisioned'
) {
  const selectedModules = new Set(moduleCodes);
  const selectedFeatures = new Set(featureIds);
  for (const mod of state.modules) {
    const core = mod.features.some((f) => f.coreProtected);
    mod.enabled = selectedModules.has(mod.moduleCode) || core || mod.features.some((f) => selectedFeatures.has(f.featureId));
    for (const feat of mod.features) {
      feat.enabled = Boolean(feat.coreProtected) || selectedFeatures.has(feat.featureId) || (selectedModules.has(mod.moduleCode) && featureIds.length === 0);
    }
  }
  state.auditLogs.unshift({
    id: `fsw-${crypto.randomUUID().slice(0, 8)}`,
    scope: 'PLAN_PRESET',
    targetId: 'PLAN_SELECTION',
    previousValue: '',
    newValue: `${moduleCodes.length} modules / ${featureIds.length} features`,
    reason,
    createdAt: new Date().toISOString(),
  });
  return {
    enabledModulesCount: state.modules.filter((m) => m.enabled).length,
    enabledFeaturesCount: state.modules.flatMap((m) => m.features).filter((f) => f.enabled).length,
  };
}

export function provisionPlanSelectionToTenants(
  planTier: PricingPlanTier,
  moduleCodes: string[],
  featureIds: string[]
) {
  let provisioned = 0;
  for (const state of tenantStates.values()) {
    if (state.activePlan === planTier) {
      applyPlanSelection(state, moduleCodes, featureIds, `Real-time provisioning from ${planTier} plan selection`);
      provisioned += 1;
    }
  }
  return provisioned;
}

export function isModuleIncludedInPlan(
  module: CommercialModule,
  plan: PricingPlanTier
): boolean {
  if (module.includedFromPlan === 'ADD_ON_ONLY') return false;
  return PLAN_RANK[plan] >= PLAN_RANK[module.includedFromPlan];
}

/**
 * Legacy tenant module ids (db.modules M-/P-/E-) -> canonical
 * feature_modules module. feature_modules is the Super Admin canonical
 * switchboard: a legacy module is effectively active on the tenant side
 * only when its canonical module is enabled here AND the tenant toggle
 * is on. Unmapped legacy ids are not gated by feature_modules.
 * (Mirrors LEGACY_CONTROL_PLANE_MODULE_MAP in unified-billing-entitlements.)
 */
export const LEGACY_MODULE_CANONICAL_MAP: Record<string, FeatureModuleCode> = {
  'P-01': 'CORE_BRAND_OPS', 'P-04': 'CORE_BRAND_OPS', 'P-05': 'CORE_BRAND_OPS',
  'P-06': 'CORE_BRAND_OPS', 'P-07': 'CORE_BRAND_OPS', 'P-08': 'CORE_BRAND_OPS',
  'M-01': 'KITCHEN_GUEST_FLOW', 'M-02': 'KITCHEN_GUEST_FLOW',
  'M-03': 'KITCHEN_GUEST_FLOW', 'M-04': 'KITCHEN_GUEST_FLOW',
  'M-05': 'INVENTORY_SUPPLY_ERP', 'M-06': 'INVENTORY_SUPPLY_ERP',
  'M-07': 'INVENTORY_SUPPLY_ERP', 'M-08': 'INVENTORY_SUPPLY_ERP',
  'M-09': 'CRM_LOYALTY_GROWTH', 'M-10': 'CRM_LOYALTY_GROWTH',
  'M-11': 'HR_SHIFT_LOSS_PREV', 'M-12': 'TREASURY_FINANCE_PRO',
  'M-13': 'COMPLIANCE_AI_COPILOT', 'M-14': 'CORE_BRAND_OPS',
  'E-01': 'MULTI_BRANCH', 'E-02': 'MULTI_BRANCH',
  'E-03': 'CRM_LOYALTY_GROWTH', 'E-04': 'CRM_LOYALTY_GROWTH',
  'E-05': 'HR_SHIFT_LOSS_PREV', 'E-06': 'CRM_LOYALTY_GROWTH',
  'E-07': 'CRM_LOYALTY_GROWTH', 'E-08': 'TREASURY_FINANCE_PRO',
};

export function isLegacyModuleCanonicallyEnabled(
  state: TenantFeatureModulesState,
  legacyModuleId: string
): boolean {
  const code = LEGACY_MODULE_CANONICAL_MAP[legacyModuleId];
  if (!code) return true;
  const mod = state.modules.find((m) => m.moduleCode === code);
  return Boolean(mod?.enabled);
}

/** Branch add entitlement: Multi-Branch module on (entitled plan/add-on). */
export function canAddBranch(state: TenantFeatureModulesState): boolean {
  return isFeatureEffectivelyEnabled(state, 'BRANCH_REGISTRY');
}

export function isFeatureEffectivelyEnabled(
  state: TenantFeatureModulesState,
  featureId: string
): boolean {
  for (const mod of state.modules) {
    const feat = mod.features.find((f) => f.featureId === featureId);
    if (feat) {
      return mod.enabled && feat.enabled;
    }
  }
  return true;
}

export function toggleModuleSwitch(
  state: TenantFeatureModulesState,
  moduleCode: string,
  enabled: boolean,
  reason?: string
): { ok: true; module: CommercialModule } | { ok: false; error: string } {
  const mod = state.modules.find((m) => m.moduleCode === moduleCode);
  if (!mod) {
    return { ok: false, error: `Unknown moduleCode: ${moduleCode}` };
  }
  if (!enabled && mod.features.some((f) => f.coreProtected)) {
    return {
      ok: false,
      error: `${mod.name} contains core protected billing/tax branding and cannot be completely disabled. Toggle individual optional features inside it instead.`,
    };
  }

  const prev = mod.enabled;
  mod.enabled = Boolean(enabled);
  if (mod.enabled) for (const f of mod.features) f.enabled = true;
  if (mod.moduleCode === 'FRANCHISE_HQ' && mod.enabled) enforceModuleDependency(state);
  if (mod.moduleCode === 'MULTI_BRANCH' && !mod.enabled) {
    const franchise = state.modules.find((m) => m.moduleCode === 'FRANCHISE_HQ');
    if (franchise?.enabled) franchise.enabled = false;
  }
  state.auditLogs.unshift({
    id: `fsw-${crypto.randomUUID().slice(0, 8)}`,
    scope: 'MODULE',
    targetId: mod.moduleCode,
    previousValue: String(prev),
    newValue: String(mod.enabled),
    reason: String(reason || (mod.enabled ? 'Module enabled' : 'Module disabled')).trim(),
    createdAt: new Date().toISOString(),
  });
  return { ok: true, module: mod };
}

export function toggleFeatureSwitch(
  state: TenantFeatureModulesState,
  featureId: string,
  enabled: boolean,
  reason?: string
):
  | { ok: true; moduleCode: FeatureModuleCode; feature: ModuleFeatureItem }
  | { ok: false; error: string } {
  for (const mod of state.modules) {
    const feat = mod.features.find((f) => f.featureId === featureId);
    if (!feat) continue;
    if (!enabled && feat.coreProtected) {
      return {
        ok: false,
        error: `${feat.name} is a core protected feature required for legal receipt/tax mode integrity.`,
      };
    }
    const prev = feat.enabled;
    feat.enabled = Boolean(enabled);
    if (feat.enabled && !mod.enabled) {
      mod.enabled = true;
    }
    state.auditLogs.unshift({
      id: `fsw-${crypto.randomUUID().slice(0, 8)}`,
      scope: 'FEATURE',
      targetId: feat.featureId,
      previousValue: String(prev),
      newValue: String(feat.enabled),
      reason: String(reason || (feat.enabled ? 'Feature turned ON' : 'Feature turned OFF')).trim(),
      createdAt: new Date().toISOString(),
    });
    return { ok: true, moduleCode: mod.moduleCode, feature: feat };
  }
  return { ok: false, error: `Unknown featureId: ${featureId}` };
}

export function applyPricingPlanPreset(
  state: TenantFeatureModulesState,
  plan: PricingPlanTier,
  includeAddOns = false
): { ok: true; activePlan: PricingPlanTier; enabledModulesCount: number } | { ok: false; error: string } {
  if (!PLAN_RANK[plan]) {
    return { ok: false, error: 'Invalid pricing plan tier.' };
  }
  const prevPlan = state.activePlan;
  state.activePlan = plan;

  for (const mod of state.modules) {
    const covered = isModuleIncludedInPlan(mod, plan);
    const shouldEnable = covered || (includeAddOns && mod.includedFromPlan === 'ADD_ON_ONLY');
    mod.enabled = shouldEnable || mod.features.some((f) => f.coreProtected);
    for (const feat of mod.features) {
      feat.enabled = mod.enabled || Boolean(feat.coreProtected);
    }
  }

  state.auditLogs.unshift({
    id: `fsw-${crypto.randomUUID().slice(0, 8)}`,
    scope: 'PLAN_PRESET',
    targetId: plan,
    previousValue: prevPlan,
    newValue: plan,
    reason: `Applied ${plan} pricing plan preset${includeAddOns ? ' (with add-ons)' : ''}`,
    createdAt: new Date().toISOString(),
  });

  return {
    ok: true,
    activePlan: plan,
    enabledModulesCount: state.modules.filter((m) => m.enabled).length,
  };
}

export function updateModulePricingConfig(
  state: TenantFeatureModulesState,
  moduleCode: string,
  input: { includedFromPlan?: PricingPlanTier | 'ADD_ON_ONLY'; addonPricePkr?: number }
): { ok: true; module: CommercialModule } | { ok: false; error: string } {
  const mod = state.modules.find((m) => m.moduleCode === moduleCode);
  if (!mod) {
    return { ok: false, error: `Unknown moduleCode: ${moduleCode}` };
  }
  const validPlans = ['STARTER', 'GROWTH', 'PRO', 'ENTERPRISE', 'ADD_ON_ONLY'];
  if (input.includedFromPlan !== undefined) {
    if (!validPlans.includes(input.includedFromPlan)) {
      return { ok: false, error: 'Invalid includedFromPlan value.' };
    }
    mod.includedFromPlan = input.includedFromPlan;
  }
  if (input.addonPricePkr !== undefined) {
    const p = Math.round(Number(input.addonPricePkr));
    if (!Number.isFinite(p) || p < 0) {
      return { ok: false, error: 'addonPricePkr must be a non-negative integer.' };
    }
    mod.addonPricePkr = p;
  }

  state.auditLogs.unshift({
    id: `fsw-${crypto.randomUUID().slice(0, 8)}`,
    scope: 'PRICING',
    targetId: mod.moduleCode,
    previousValue: 'updated',
    newValue: `${mod.includedFromPlan} / PKR ${mod.addonPricePkr}`,
    reason: 'Updated module pricing & plan entitlement',
    createdAt: new Date().toISOString(),
  });

  return { ok: true, module: mod };
}

export function updateBranchPricingConfig(
  state: TenantFeatureModulesState,
  input: Partial<BranchPricingConfig>
): { ok: true; branchPricing: BranchPricingConfig } | { ok: false; error: string } {
  const current = state.branchPricing ?? { ...DEFAULT_BRANCH_PRICING };
  const next = { ...current };
  for (const key of ['includedBranches', 'extraBranchPricePkr', 'franchiseOutletPricePkr'] as const) {
    if (input[key] !== undefined) {
      const v = Math.round(Number(input[key]));
      if (!Number.isFinite(v) || v < 0) return { ok: false, error: `${key} must be a non-negative integer.` };
      next[key] = v;
    }
  }
  if (input.hardBranchLimit !== undefined) next.hardBranchLimit = Boolean(input.hardBranchLimit);
  state.branchPricing = next;
  state.auditLogs.unshift({
    id: `fsw-${crypto.randomUUID().slice(0, 8)}`, scope: 'PRICING', targetId: 'BRANCH_PRICING',
    previousValue: JSON.stringify(current), newValue: JSON.stringify(next),
    reason: 'Updated branch / franchise outlet pricing', createdAt: new Date().toISOString(),
  });
  return { ok: true, branchPricing: next };
}

export function computeBranchBilling(state: TenantFeatureModulesState) {
  const pricing = state.branchPricing ?? { ...DEFAULT_BRANCH_PRICING, includedBranches: INCLUDED_BRANCHES_BY_PLAN[state.activePlan] ?? 1 };
  const usage = state.branchUsage ?? { activeBranches: 1, franchiseOutlets: 0 };
  const multiOn = isFeatureEffectivelyEnabled(state, 'BRANCH_REGISTRY');
  const franchiseOn = isFeatureEffectivelyEnabled(state, 'FRANCHISE');
  const extraBranches = multiOn ? Math.max(0, usage.activeBranches - pricing.includedBranches) : 0;
  const extraBranchChargePkr = extraBranches * pricing.extraBranchPricePkr;
  const franchiseOutletChargePkr = franchiseOn ? usage.franchiseOutlets * pricing.franchiseOutletPricePkr : 0;
  return {
    ...pricing,
    activeBranches: usage.activeBranches,
    franchiseOutlets: usage.franchiseOutlets,
    extraBranches,
    extraBranchChargePkr,
    franchiseOutletChargePkr,
    branchChargesPkr: extraBranchChargePkr + franchiseOutletChargePkr,
  };
}

export function buildFeatureModulesOverview(state: TenantFeatureModulesState) {
  const modules = state.modules.map((mod) => {
    const includedInCurrentPlan = isModuleIncludedInPlan(mod, state.activePlan);
    const billableAddonPkr = mod.enabled && !includedInCurrentPlan ? mod.addonPricePkr : 0;
    return {
      ...mod,
      includedInCurrentPlan,
      billableAddonPkr,
      features: mod.features.map((f) => ({
        ...f,
        effectiveEnabled: mod.enabled && f.enabled,
      })),
    };
  });

  const enabledFeatureIds = modules.flatMap((m) =>
    m.features.filter((f) => f.effectiveEnabled).map((f) => f.featureId)
  );
  const totalFeatures = modules.reduce((s, m) => s + m.features.length, 0);
  const planBasePricePkr = PLAN_BASE_PRICE_PKR[state.activePlan];
  const activeAddonsPkr = modules.reduce((s, m) => s + m.billableAddonPkr, 0);
  const branchBilling = computeBranchBilling(state);

  return {
    activePlan: state.activePlan,
    billingSummary: {
      planBasePricePkr,
      activeAddonsPkr,
      branchChargesPkr: branchBilling.branchChargesPkr,
      totalMonthlyPkr: planBasePricePkr + activeAddonsPkr + branchBilling.branchChargesPkr,
      enabledModulesCount: modules.filter((m) => m.enabled).length,
      totalModulesCount: modules.length,
      enabledFeaturesCount: enabledFeatureIds.length,
      totalFeaturesCount: totalFeatures,
    },
    enabledFeatureIds,
    branchPricing: branchBilling,
    modules,
    auditLogs: state.auditLogs.slice(0, 25),
  };
}

/**
 * Safe Runtime Feature-Gate Middleware:
 * Checks if an incoming API request targets a feature that has been switched OFF for the tenant.
 * Returns clean 403 FEATURE_MODULE_DISABLED without affecting any other module or core POS routes.
 */
export type CanonicalEntitlementChecker = (
  tenantId: string,
  moduleCode: FeatureModuleCode,
  options?: { branchId?: string | null; franchiseId?: string | null }
) => { entitled: boolean; reason: string };

let canonicalEntitlementChecker: CanonicalEntitlementChecker | null = null;

export function registerCanonicalEntitlementChecker(checker: CanonicalEntitlementChecker | null): void {
  canonicalEntitlementChecker = checker;
}

export function createFeatureGateMiddleware() {
  return (req: Request, res: Response, next: NextFunction): void => {
    const path = req.path || '';
    if (
      !path.startsWith('/api/v1/') ||
      path.startsWith('/api/v1/feature-modules') ||
      path.startsWith('/api/v1/billing-entitlements') ||
      path.startsWith('/api/v1/billing-operations') ||
      path.startsWith('/api/v1/platform-ops') ||
      path.startsWith('/api/v1/workspaces') ||
      path.startsWith('/api/v1/ops-intel') ||
      path.startsWith('/api/v1/gated-features')
    ) {
      next();
      return;
    }

    let tenantId = 'rektrs-flagship';
    let branchId: string | null = null;
    let franchiseId: string | null = null;
    try {
      const scope = getRequestScope();
      tenantId = scope.tenantId;
      branchId = scope.user?.branchId ?? null;
      franchiseId = scope.user?.franchiseId ?? null;
    } catch {
      next();
      return;
    }

    const state = getTenantFeatureModulesState(tenantId);
    // Longest matching prefix wins, so a specific feature gate
    // (e.g. branch rollup) is not shadowed by a broader module prefix.
    let best: { mod: CommercialModule; feat: ModuleFeatureItem; len: number } | null = null;
    for (const mod of state.modules) {
      for (const feat of mod.features) {
        for (const prefix of feat.apiPrefixes) {
          if (path === prefix || path.startsWith(`${prefix}/`)) {
            if (!best || prefix.length > best.len) best = { mod, feat, len: prefix.length };
          }
        }
      }
    }
    if (best) {
      const { mod, feat } = best;
      const canonicalMode = process.env.RESTU_CANONICAL_ENTITLEMENTS_MODE === 'canonical';
      if (canonicalMode && canonicalEntitlementChecker && !feat.coreProtected) {
        const verdict = canonicalEntitlementChecker(tenantId, mod.moduleCode, { branchId, franchiseId });
        if (!verdict.entitled) {
          res.status(403).json({
            ok: false,
            code: 'FEATURE_MODULE_DISABLED',
            moduleCode: mod.moduleCode,
            moduleName: mod.name,
            featureId: feat.featureId,
            featureName: feat.name,
            entitlementReason: verdict.reason,
            includedFromPlan: mod.includedFromPlan,
            addonPricePkr: mod.addonPricePkr,
            message: `${feat.name} (${mod.name}) is not enabled on your current subscription. Upgrade your plan or activate the add-on from Subscription & Modules.`,
          });
          return;
        }
      } else if (!mod.enabled || !feat.enabled) {
        res.status(403).json({
          ok: false,
          code: 'FEATURE_MODULE_DISABLED',
          moduleCode: mod.moduleCode,
          moduleName: mod.name,
          featureId: feat.featureId,
          featureName: feat.name,
          includedFromPlan: mod.includedFromPlan,
          addonPricePkr: mod.addonPricePkr,
          message: `${feat.name} (${mod.name}) is currently turned OFF for this tenant. Enable it from your tenant dashboard Modules tab to use this feature.`,
        });
        return;
      }
    }

    next();
  };
}
