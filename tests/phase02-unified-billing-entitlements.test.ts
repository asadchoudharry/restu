import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Request, Response } from 'express';

import { requestScopeStorage, type RequestScope } from '../server/context.ts';
import {
  applyPricingPlanPreset,
  createFeatureGateMiddleware,
  getTenantFeatureModulesState,
  registerCanonicalEntitlementChecker,
  toggleModuleSwitch,
} from '../server/services/feature-modules-engine.ts';
import {
  activateAddonItem,
  addEntitlementOverride,
  applySubscriptionChange,
  CANONICAL_OWNER_RATES_PAISA,
  convertTrialToPaidAddon,
  expireDueTrials,
  getActivePlanVersion,
  getTenantBillingState,
  isModuleEntitledForTenant,
  previewSubscriptionChange,
  publishAddonVersion,
  publishPlanVersion,
  reconcileLegacyTenantEntitlements,
  resolveTenantEntitlements,
  shadowCompareEntitlements,
  startInPlanTrial,
} from '../server/services/unified-billing-entitlements.ts';
import {
  compareBillingJsonbVsSqlParity,
  isBillingSqlWriteThroughEnabled,
  persistTenantBillingToSql,
} from '../server/services/unified-billing-sql-repo.ts';

function sha256File(relPath: string): string {
  const full = path.resolve(process.cwd(), relPath);
  return crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
}

test('P02-1: Migrations 019-023 remain byte-identical and Migration 024 is additive, idempotent, RLS-hardened, and seeds canonical owner rates', () => {
  assert.equal(
    sha256File('migrations/019_accounting_gl_petty_and_master_roadmap.sql'),
    'd781162f5a67ba33e0602f98c9333098a2880b16df7168ae95e8d7ae1610de17'
  );
  assert.equal(
    sha256File('migrations/020_gl_posting_failures_and_aging_due_date.sql'),
    'e1f7e8ff0ef36927b4f488908527539559dce2f4f4a4b24a20249c015d5c9b67'
  );
  assert.equal(
    sha256File('migrations/021_pg_safety_f01_f08_forward_fixes.sql'),
    'c85e2bb10525f9832452736e2bdf70509f681a7e6ecae80de77ac0891b51a0ed'
  );
  assert.equal(
    sha256File('migrations/022_unified_franchise_pricing_engine.sql'),
    'b1f0d5b5ef1916b8dccd74890a75aa234d93e5fbb961121d4b8bbf143edb75ca'
  );
  assert.equal(
    sha256File('migrations/023_pricing_integration_closure.sql'),
    '7437b3c780759d77713a91fba452cbbabe8f507997de5b2708bc62b0b019b7c8'
  );

  const sql024 = fs.readFileSync(
    path.resolve(process.cwd(), 'migrations/024_unified_billing_and_entitlements.sql'),
    'utf8'
  );

  // Additive & idempotent checks
  assert.ok(!/\bDROP\s+TABLE\b/i.test(sql024), '024 must not DROP TABLE');
  assert.ok(!/\bTRUNCATE\s+TABLE\b/i.test(sql024), '024 must not TRUNCATE user data');
  for (const tbl of [
    'billing_plans',
    'billing_plan_versions',
    'billing_module_catalog',
    'billing_plan_version_modules',
    'billing_addon_versions',
    'billing_legacy_mappings',
    'billing_subscriptions',
    'billing_subscription_items',
    'billing_entitlement_overrides',
    'billing_trial_grants',
    'billing_entitlement_revisions',
  ]) {
    assert.ok(sql024.includes(`CREATE TABLE IF NOT EXISTS ${tbl}`), `Missing table ${tbl}`);
  }

  // Canonical owner rates in integer paisa
  assert.equal(CANONICAL_OWNER_RATES_PAISA.starter, 600_000);
  assert.equal(CANONICAL_OWNER_RATES_PAISA.growth, 1_200_000);
  assert.equal(CANONICAL_OWNER_RATES_PAISA.pro, 2_400_000);
  assert.equal(CANONICAL_OWNER_RATES_PAISA.trialDays, 3);
  assert.equal(CANONICAL_OWNER_RATES_PAISA.extraBranch, 1_000_000);
  assert.equal(CANONICAL_OWNER_RATES_PAISA.franchiseOutlet, 1_000_000);
  assert.equal(CANONICAL_OWNER_RATES_PAISA.franchiseHq, 1_500_000);

  // RLS + append-only trigger + TRUNCATE revoke
  assert.ok(sql024.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(sql024.includes("app.current_tenant_id"));
  assert.ok(sql024.includes("WITH CHECK"));
  assert.ok(sql024.includes('BEFORE TRUNCATE ON billing_entitlement_revisions'));
  assert.ok(sql024.includes('REVOKE TRUNCATE ON'));
});

test('P02-2: Legacy reconciliation of both systems preserves grandfathered access with zero shadow discrepancies', () => {
  const tenantId = `p02-legacy-${Date.now()}`;
  const fme = getTenantFeatureModulesState(tenantId);
  applyPricingPlanPreset(fme, 'GROWTH', false);
  // Tenant previously had Events & Catering enabled manually
  toggleModuleSwitch(fme, 'EVENTS_CATERING_SUITE', true, 'Legacy manual grant');

  const reconciled = reconcileLegacyTenantEntitlements(tenantId, {
    controlPlanePlanId: 'growth',
    controlPlaneStatus: 'active',
    controlPlaneMonthlyPaisa: 1_200_000,
    controlPlaneModuleIds: ['P-01', 'M-01', 'M-05'],
    enterpriseOverrides: {
      custom_branches_limit: 3,
    },
    actorId: 'test-reconciler',
    actorRole: 'PLATFORM_ADMIN',
  });

  assert.equal(reconciled.subscription.planId, 'growth');
  assert.equal(reconciled.subscription.grandfathered, true);
  assert.equal(reconciled.subscription.includedBranchesSnapshot, 3);
  assert.ok(reconciled.subscription.grandfatheredModuleCodes.includes('EVENTS_CATERING_SUITE'));

  const resolved = resolveTenantEntitlements(tenantId);
  const eventsMod = resolved.modules.find((m) => m.moduleCode === 'EVENTS_CATERING_SUITE');
  assert.equal(eventsMod?.enabled, true);
  assert.equal(eventsMod?.source, 'GRANDFATHERED_LEGACY');

  const shadow = shadowCompareEntitlements(tenantId);
  assert.equal(shadow.matched, true, `Expected 0 shadow discrepancies, got ${JSON.stringify(shadow)}`);
  assert.equal(shadow.discrepancyCount, 0);
});

test('P02-3: Plan version immutability — Super Admin future rate changes do not mutate existing tenant snapshots', () => {
  const existingTenant = `p02-existing-${Date.now()}`;
  const fmeExisting = getTenantFeatureModulesState(existingTenant);
  applyPricingPlanPreset(fmeExisting, 'STARTER', false);
  reconcileLegacyTenantEntitlements(existingTenant, {
    controlPlanePlanId: 'starter',
    controlPlaneStatus: 'active',
    controlPlaneMonthlyPaisa: 600_000,
  });

  const before = resolveTenantEntitlements(existingTenant);
  assert.equal(before.billingSummary.planMonthlyPaisa, 600_000);
  const v1Number = before.planVersionNumber;

  // Super Admin publishes new version with updated future rates
  const vNext = publishPlanVersion({
    planId: 'starter',
    monthlyPaisa: 750_000, // Rs 7,500
    extraBranchPaisa: 1_200_000, // Rs 12,000
    franchiseOutletPaisa: 1_200_000,
    franchiseHqAddonPaisa: 1_800_000,
    publishedBy: 'asadchoudhary@rektrs.com',
    notes: 'Future Q1 rate adjustment',
  });
  assert.equal(vNext.versionNumber, v1Number + 1);
  assert.equal(vNext.monthlyPaisa, 750_000);

  // Existing tenant retains locked Rs 6,000 snapshot
  const afterExisting = resolveTenantEntitlements(existingTenant);
  assert.equal(afterExisting.billingSummary.planMonthlyPaisa, 600_000);
  assert.equal(afterExisting.planVersionNumber, v1Number);

  // New tenant gets the newly published vNext rate
  const newTenant = `p02-new-${Date.now()}`;
  const fmeNew = getTenantFeatureModulesState(newTenant);
  applyPricingPlanPreset(fmeNew, 'STARTER', false);
  reconcileLegacyTenantEntitlements(newTenant, { controlPlanePlanId: 'starter', controlPlaneStatus: 'active' });
  const newResolved = resolveTenantEntitlements(newTenant);
  assert.equal(newResolved.planVersionNumber, vNext.versionNumber);
  assert.equal(newResolved.billingSummary.planMonthlyPaisa, 750_000);

  // Restore canonical Rs 6,000 version for downstream tests
  publishPlanVersion({
    planId: 'starter',
    monthlyPaisa: 600_000,
    extraBranchPaisa: 1_000_000,
    franchiseOutletPaisa: 1_000_000,
    franchiseHqAddonPaisa: 1_500_000,
    publishedBy: 'asadchoudhary@rektrs.com',
    notes: 'Restore canonical rate',
  });

  // Also test add-on version publishing
  const addonV2 = publishAddonVersion({
    addonCode: 'FRANCHISE_HQ',
    monthlyPaisa: 1_650_000,
    createdBy: 'asadchoudhary@rektrs.com',
  });
  assert.ok(addonV2.versionNumber >= 2);
  publishAddonVersion({
    addonCode: 'FRANCHISE_HQ',
    monthlyPaisa: 1_500_000,
    createdBy: 'asadchoudhary@rektrs.com',
  });
});

test('P02-4: Trial expiry exact boundary and explicit-consent conversion without duplicate billing', () => {
  const tenantId = `p02-trial-${Date.now()}`;
  const fme = getTenantFeatureModulesState(tenantId);
  applyPricingPlanPreset(fme, 'STARTER', false);
  reconcileLegacyTenantEntitlements(tenantId, { controlPlanePlanId: 'starter', controlPlaneStatus: 'active' });

  const startIso = '2026-12-17T00:00:00.000Z';
  const started = startInPlanTrial(tenantId, {
    grantType: 'MODULE_TRIAL',
    targetCode: 'EVENTS_CATERING_SUITE',
    durationDays: 3,
    startsAt: startIso,
    actorId: 'owner@demo.pk',
    actorRole: 'OWNER',
  });
  assert.equal(started.trial.endsAt, '2026-12-20T00:00:00.000Z');
  assert.equal(started.trial.autoConvert, false);

  // 1 millisecond before expiry => still entitled via ACTIVE_TRIAL
  const justBefore = resolveTenantEntitlements(tenantId, { asOfIso: '2026-12-19T23:59:59.999Z' });
  assert.equal(
    justBefore.modules.find((m) => m.moduleCode === 'EVENTS_CATERING_SUITE')?.source,
    'ACTIVE_TRIAL'
  );

  // Exact expiry boundary => NOT_ENTITLED (and zero automatic charge)
  const atBoundary = resolveTenantEntitlements(tenantId, { asOfIso: '2026-12-20T00:00:00.000Z' });
  assert.equal(
    atBoundary.modules.find((m) => m.moduleCode === 'EVENTS_CATERING_SUITE')?.enabled,
    false
  );
  assert.equal(atBoundary.billingSummary.addonsMonthlyPaisa, 0);

  // Sweep expires the trial cleanly
  const swept = expireDueTrials(tenantId, { asOfIso: '2026-12-20T00:00:00.000Z' });
  assert.equal(swept.expiredCount, 1);

  // Start a fresh trial and convert with explicit consent
  const trial2 = startInPlanTrial(tenantId, {
    grantType: 'MODULE_TRIAL',
    targetCode: 'COMPLIANCE_AI_COPILOT',
    durationDays: 3,
    actorId: 'owner@demo.pk',
    actorRole: 'OWNER',
  });

  assert.throws(
    () =>
      convertTrialToPaidAddon(tenantId, {
        trialId: trial2.trial.id,
        consentAccepted: false,
        idempotencyKey: 'conv-no-consent',
        actorId: 'owner@demo.pk',
        actorRole: 'OWNER',
      }),
    /CONSENT_REQUIRED/
  );

  const conv1 = convertTrialToPaidAddon(tenantId, {
    trialId: trial2.trial.id,
    consentAccepted: true,
    idempotencyKey: 'conv-ok-1',
    actorId: 'owner@demo.pk',
    actorRole: 'OWNER',
  });
  assert.equal(conv1.ok, true);
  assert.equal(conv1.entitlements.billingSummary.addonsMonthlyPaisa, 550_000);

  // Idempotent replay of conversion does not double-charge
  const conv2 = convertTrialToPaidAddon(tenantId, {
    trialId: trial2.trial.id,
    consentAccepted: true,
    idempotencyKey: 'conv-ok-1',
    actorId: 'owner@demo.pk',
    actorRole: 'OWNER',
  });
  assert.equal(conv2.idempotentReplay, true);
  assert.equal(conv2.entitlements.billingSummary.addonsMonthlyPaisa, 550_000);
});

test('P02-5: Concurrent activation revision conflict (409), duplicate add-on block, idempotency replay, and downgrade data retention', () => {
  const tenantId = `p02-conc-${Date.now()}`;
  const fme = getTenantFeatureModulesState(tenantId);
  applyPricingPlanPreset(fme, 'PRO', false);
  reconcileLegacyTenantEntitlements(tenantId, { controlPlanePlanId: 'pro', controlPlaneStatus: 'active' });

  const initial = getTenantBillingState(tenantId);
  const rev = initial.subscription.revision;

  // Activate Franchise HQ add-on once (Rs 15,000 = 1,500,000 paisa)
  const act1 = activateAddonItem(tenantId, {
    addonCode: 'FRANCHISE_HQ',
    expectedRevision: rev,
    idempotencyKey: 'fhq-key-1',
    consentAccepted: true,
    actorId: 'owner@demo.pk',
    actorRole: 'OWNER',
  });
  assert.equal(act1.idempotentReplay, false);
  assert.equal(act1.entitlements.billingSummary.franchiseHqMonthlyPaisa, 1_500_000);

  // Replay same idempotencyKey => safe replay, zero double charge
  const actReplay = activateAddonItem(tenantId, {
    addonCode: 'FRANCHISE_HQ',
    expectedRevision: rev,
    idempotencyKey: 'fhq-key-1',
    consentAccepted: true,
    actorId: 'owner@demo.pk',
    actorRole: 'OWNER',
  });
  assert.equal(actReplay.idempotentReplay, true);
  assert.equal(actReplay.entitlements.billingSummary.franchiseHqMonthlyPaisa, 1_500_000);

  // Concurrent second activation with stale revision => 409 REVISION_CONFLICT
  assert.throws(
    () =>
      activateAddonItem(tenantId, {
        addonCode: 'EVENTS_CATERING_SUITE',
        expectedRevision: rev, // stale!
        idempotencyKey: 'events-stale-key',
        consentAccepted: true,
        actorId: 'owner@demo.pk',
        actorRole: 'OWNER',
      }),
    (err: unknown) => (err as { statusCode?: number; code?: string })?.statusCode === 409
  );

  // Duplicate active add-on with fresh revision & new key => 409 DUPLICATE_ADDON_ACTIVE
  const latestRev = getTenantBillingState(tenantId).subscription.revision;
  assert.throws(
    () =>
      activateAddonItem(tenantId, {
        addonCode: 'FRANCHISE_HQ',
        expectedRevision: latestRev,
        idempotencyKey: 'fhq-key-2',
        consentAccepted: true,
        actorId: 'owner@demo.pk',
        actorRole: 'OWNER',
      }),
    /DUPLICATE_ADDON_ACTIVE/
  );

  // Downgrade preview & apply retains all tenant data
  const prev = previewSubscriptionChange(tenantId, { targetPlanId: 'starter' });
  assert.equal(prev.isDowngrade, true);
  assert.equal(prev.dataRetained, true);

  const downgraded = applySubscriptionChange(tenantId, {
    targetPlanId: 'starter',
    expectedRevision: latestRev,
    idempotencyKey: 'down-starter-1',
    consentAccepted: true,
    actorId: 'owner@demo.pk',
    actorRole: 'OWNER',
  });
  assert.equal(downgraded.dataRetained, true);
  assert.equal(downgraded.entitlements.planId, 'starter');
  assert.equal(downgraded.entitlements.billingSummary.planMonthlyPaisa, 600_000);
});

test('P02-6: Resolver precedence, conflict fail-closed, and disabled-module API 403 enforcement in canonical mode', () => {
  const tenantId = `p02-gate-${Date.now()}`;
  const fme = getTenantFeatureModulesState(tenantId);
  applyPricingPlanPreset(fme, 'STARTER', false);
  reconcileLegacyTenantEntitlements(tenantId, { controlPlanePlanId: 'starter', controlPlaneStatus: 'active' });

  // Conflicting ALLOW + DENY on same module fails closed
  addEntitlementOverride(tenantId, {
    scopeType: 'TENANT',
    moduleCode: 'INVENTORY_SUPPLY_ERP',
    effect: 'ALLOW',
    reason: 'Grant test',
    actorId: 'asadchoudhary@rektrs.com',
    actorRole: 'PLATFORM_ADMIN',
  });
  addEntitlementOverride(tenantId, {
    scopeType: 'TENANT',
    moduleCode: 'INVENTORY_SUPPLY_ERP',
    effect: 'DENY',
    reason: 'Conflict test',
    actorId: 'asadchoudhary@rektrs.com',
    actorRole: 'PLATFORM_ADMIN',
  });
  const conflictVerdict = resolveTenantEntitlements(tenantId).modules.find(
    (m) => m.moduleCode === 'INVENTORY_SUPPLY_ERP'
  );
  assert.equal(conflictVerdict?.enabled, false);
  assert.equal(conflictVerdict?.source, 'UNRESOLVED_CONFLICT_FAIL_CLOSED');

  // MANDATORY_FRANCHISE overrides DENY when introduced
  addEntitlementOverride(tenantId, {
    scopeType: 'TENANT',
    moduleCode: 'KITCHEN_GUEST_FLOW',
    effect: 'MANDATORY_FRANCHISE',
    reason: 'Franchise SLA mandate',
    actorId: 'asadchoudhary@rektrs.com',
    actorRole: 'PLATFORM_ADMIN',
  });
  assert.equal(
    resolveTenantEntitlements(tenantId).modules.find((m) => m.moduleCode === 'KITCHEN_GUEST_FLOW')?.source,
    'MANDATORY_FRANCHISE'
  );

  // Runtime feature gate middleware in canonical mode blocks disabled module with 403
  const prevMode = process.env.RESTU_CANONICAL_ENTITLEMENTS_MODE;
  process.env.RESTU_CANONICAL_ENTITLEMENTS_MODE = 'canonical';
  registerCanonicalEntitlementChecker(isModuleEntitledForTenant);
  try {
    const mw = createFeatureGateMiddleware();
    let statusCode = 200;
    let body: Record<string, unknown> = {};
    let nextCalled = false;

    const fakeRes = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: Record<string, unknown>) {
        body = payload;
        return this;
      },
    } as unknown as Response;

    const mockScope = { requestId: 'req-1', tenantId, db: {} as RequestScope['db'], user: { id: 's1', name: 'Owner', role: 'OWNER' }, action: 'test', isSandbox: true } as RequestScope;
    requestScopeStorage.run(mockScope, () => {
      mw({ path: '/api/v1/warehouse-ops/transfers' } as Request, fakeRes, () => {
        nextCalled = true;
      });
    });

    assert.equal(nextCalled, false);
    assert.equal(statusCode, 403);
    assert.equal(body.code, 'FEATURE_MODULE_DISABLED');

    // /api/v1/billing-entitlements is always exempt so tenant can upgrade
    let billingNext = false;
    requestScopeStorage.run(mockScope, () => {
      mw({ path: '/api/v1/billing-entitlements/entitlements' } as Request, fakeRes, () => {
        billingNext = true;
      });
    });
    assert.equal(billingNext, true);
  } finally {
    if (prevMode === undefined) delete process.env.RESTU_CANONICAL_ENTITLEMENTS_MODE;
    else process.env.RESTU_CANONICAL_ENTITLEMENTS_MODE = prevMode;
  }
});

test('P02-7: SQL write-through OFF by default, commits atomically with RLS GUC, rolls back on error, and UI obeys owner rules', async () => {
  assert.equal(isBillingSqlWriteThroughEnabled(), false);

  const tenantId = `p02-sql-${Date.now()}`;
  const state = getTenantBillingState(tenantId);
  const queries: string[] = [];

  const mockClient = {
    async query(sql: string) {
      queries.push(sql.trim());
      return { rows: [], rowCount: 1 };
    },
  };

  const res = await persistTenantBillingToSql(mockClient, tenantId, state);
  assert.equal(res.persisted, true);
  assert.equal(queries[0], 'BEGIN');
  assert.ok(queries[1].includes("set_config('app.current_tenant_id'"));
  assert.equal(queries[queries.length - 1], 'COMMIT');

  // Rollback on failure
  const failQueries: string[] = [];
  const failingClient = {
    async query(sql: string) {
      failQueries.push(sql.trim());
      if (sql.includes('INSERT INTO billing_subscriptions')) {
        throw new Error('simulated_pg_failure');
      }
      return { rows: [], rowCount: 1 };
    },
  };
  await assert.rejects(() => persistTenantBillingToSql(failingClient, tenantId, state), /simulated_pg_failure/);
  assert.equal(failQueries[failQueries.length - 1], 'ROLLBACK');

  // Parity verifier
  const parity = compareBillingJsonbVsSqlParity(state, {
    subscriptionId: state.subscription.id,
    planId: state.subscription.planId,
    planVersionId: state.subscription.planVersionId,
    monthlySnapshotPaisa: state.subscription.monthlySnapshotPaisa,
    revision: state.subscription.revision,
    activeItemsCount: state.items.filter((i) => i.status === 'ACTIVE').length,
  });
  assert.equal(parity.matched, true);

  // UI owner rules check: zero Rektrs, zero Phase labels, zero Roman Urdu, zero internal P-01/M-01/E-01 codes
  const uiSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/UnifiedBillingEntitlementsPanel.tsx'),
    'utf8'
  );
  assert.ok(!/Rektrs/i.test(uiSrc), 'UI must not expose Rektrs');
  assert.ok(!/\bPhase\s*\d+/i.test(uiSrc), 'UI must not expose Phase labels');
  assert.ok(!/\b[PME]-0[1-9]\b/.test(uiSrc), 'UI must not expose internal P/M/E codes');
  assert.equal(getActivePlanVersion('starter').monthlyPaisa, 600_000);
});
