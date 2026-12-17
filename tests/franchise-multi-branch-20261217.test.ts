import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  applyPricingPlanPreset,
  buildFeatureModulesOverview,
  computeBranchBilling,
  getTenantFeatureModulesState,
  isFeatureEffectivelyEnabled,
  toggleModuleSwitch,
  updateBranchPricingConfig,
} from '../server/services/feature-modules-engine.ts';

test('Franchise HQ + Multi-Branch are separate modules with owner rates', () => {
  const state = getTenantFeatureModulesState(`test-franchise-${Date.now()}`);
  const multi = state.modules.find((m) => m.moduleCode === 'MULTI_BRANCH')!;
  const franchise = state.modules.find((m) => m.moduleCode === 'FRANCHISE_HQ')!;
  const treasury = state.modules.find((m) => m.moduleCode === 'TREASURY_FINANCE_PRO')!;
  assert.ok(multi && franchise);
  assert.equal(multi.includedFromPlan, 'PRO');
  assert.equal(multi.addonPricePkr, 4_000);
  assert.equal(franchise.includedFromPlan, 'ADD_ON_ONLY');
  assert.equal(franchise.addonPricePkr, 15_000);
  // Franchise features no longer live inside Treasury.
  assert.equal(treasury.features.some((f) => f.featureId === 'FRANCHISE'), false);
  assert.deepEqual(
    franchise.features.map((f) => f.featureId).sort(),
    ['FRANCHISE', 'FRANCHISE_BOARDROOM']
  );
  // Default branch pricing: extra branch + outlet Rs 10,000 each.
  assert.equal(state.branchPricing?.extraBranchPricePkr, 10_000);
  assert.equal(state.branchPricing?.franchiseOutletPricePkr, 10_000);
});

test('Branch billing: Pro included 3, extra branch and outlets charged, Super Admin editable', () => {
  const state = getTenantFeatureModulesState(`test-branch-billing-${Date.now()}`);
  applyPricingPlanPreset(state, 'PRO', false);
  toggleModuleSwitch(state, 'FRANCHISE_HQ', true);
  state.branchUsage = { activeBranches: 5, franchiseOutlets: 2 };
  let billing = computeBranchBilling(state);
  assert.equal(billing.includedBranches, 3);
  assert.equal(billing.extraBranches, 2);
  assert.equal(billing.extraBranchChargePkr, 20_000);
  assert.equal(billing.franchiseOutletChargePkr, 20_000);
  assert.equal(billing.branchChargesPkr, 40_000);
  const overview = buildFeatureModulesOverview(state);
  assert.equal(overview.billingSummary.branchChargesPkr, 40_000);
  // Pro base 24,000 + Franchise HQ add-on 15,000 + branch charges 40,000.
  assert.equal(overview.billingSummary.totalMonthlyPkr, 24_000 + 15_000 + 40_000);
  // Super Admin can change rates; billing follows, nothing hardcoded.
  const upd = updateBranchPricingConfig(state, { extraBranchPricePkr: 8_000, franchiseOutletPricePkr: 9_000, includedBranches: 4 });
  assert.equal(upd.ok, true);
  billing = computeBranchBilling(state);
  assert.equal(billing.extraBranchChargePkr, 8_000);
  assert.equal(billing.franchiseOutletChargePkr, 18_000);
  // Franchise off: outlet charge stops, data/usage preserved.
  toggleModuleSwitch(state, 'FRANCHISE_HQ', false);
  billing = computeBranchBilling(state);
  assert.equal(billing.franchiseOutletChargePkr, 0);
  assert.equal(billing.franchiseOutlets, 2);
});

test('Dependency: Franchise on auto-enables Multi-Branch; Multi-Branch off turns Franchise off', () => {
  const state = getTenantFeatureModulesState(`test-dependency-${Date.now()}`);
  applyPricingPlanPreset(state, 'STARTER', false);
  assert.equal(isFeatureEffectivelyEnabled(state, 'BRANCH_REGISTRY'), false);
  toggleModuleSwitch(state, 'FRANCHISE_HQ', true);
  assert.equal(isFeatureEffectivelyEnabled(state, 'FRANCHISE'), true);
  assert.equal(isFeatureEffectivelyEnabled(state, 'BRANCH_REGISTRY'), true);
  toggleModuleSwitch(state, 'MULTI_BRANCH', false);
  assert.equal(isFeatureEffectivelyEnabled(state, 'FRANCHISE'), false);
  assert.equal(isFeatureEffectivelyEnabled(state, 'BRANCH_REGISTRY'), false);
});

test('Menu gating + branch confirm wiring present in UI/server', () => {
  const app = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /multiBranchVisible/);
  assert.match(app, /branchesMenuVisible/);
  const server = fs.readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  assert.match(server, /BRANCH_ADDON_CONFIRM_REQUIRED/);
  assert.match(server, /confirmExtraCharge/);
  const hub = fs.readFileSync(new URL('../src/components/FeatureModulesHub.tsx', import.meta.url), 'utf8');
  assert.match(hub, /Branch & Franchise Outlet Pricing/);
  assert.match(hub, /branch-pricing/);
});
