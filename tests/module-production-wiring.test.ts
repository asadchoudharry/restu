import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyPlanSelection,
  ensureFeatureModulesProvisioned,
  getFeatureModuleCatalog,
  getTenantFeatureModulesState,
  planTierFromPackageTier,
} from '../server/services/feature-modules-engine.ts';

test('package tier maps to feature plan tier', () => {
  assert.equal(planTierFromPackageTier('STARTER'), 'STARTER');
  assert.equal(planTierFromPackageTier('GROWTH'), 'GROWTH');
  assert.equal(planTierFromPackageTier('SCALE'), 'ENTERPRISE');
  assert.equal(planTierFromPackageTier('ENTERPRISE'), 'ENTERPRISE');
  assert.equal(planTierFromPackageTier(undefined), 'STARTER');
});

test('ensureFeatureModulesProvisioned gives ENTERPRISE tenant all 10 modules incl add-ons', () => {
  const tenantId = `audit-ent-${Date.now()}`;
  ensureFeatureModulesProvisioned(tenantId, 'ENTERPRISE');
  const state = getTenantFeatureModulesState(tenantId);
  assert.equal(state.activePlan, 'ENTERPRISE');
  assert.equal(state.modules.filter((m) => m.enabled).length, 10);
});

test('ensureFeatureModulesProvisioned paid plan is source of truth both ways (Growth hides New Branch)', () => {
  const tenantId = `audit-manual-${Date.now()}`;
  ensureFeatureModulesProvisioned(tenantId, 'STARTER');
  ensureFeatureModulesProvisioned(tenantId, 'ENTERPRISE');
  assert.equal(getTenantFeatureModulesState(tenantId).activePlan, 'ENTERPRISE');
  ensureFeatureModulesProvisioned(tenantId, 'GROWTH');
  const st = getTenantFeatureModulesState(tenantId);
  assert.equal(st.activePlan, 'GROWTH');
  assert.equal(st.modules.find((m) => m.moduleCode === 'MULTI_BRANCH')?.enabled, false);
});

test('applyPlanSelection: selecting a module alone keeps all its features on', () => {
  const tenantId = `audit-sel-${Date.now()}`;
  const state = getTenantFeatureModulesState(tenantId);
  const catalog = getFeatureModuleCatalog();
  const inv = catalog.find((m) => m.moduleCode === 'INVENTORY_SUPPLY_ERP')!;
  applyPlanSelection(state, ['INVENTORY_SUPPLY_ERP'], []);
  const mod = state.modules.find((m) => m.moduleCode === 'INVENTORY_SUPPLY_ERP')!;
  assert.equal(mod.enabled, true);
  assert.equal(mod.features.every((f) => f.enabled), true);
});

test('gate prefixes match real mounted routes (no dead prefixes)', () => {
  const prefixes = getTenantFeatureModulesState(`audit-prefix-${Date.now()}`).modules.flatMap((m) => m.features.flatMap((f) => f.apiPrefixes));
  for (const dead of [
    '/api/v1/enterprise/profile',
    '/api/v1/enterprise/lan-sync',
    '/api/v1/ops-controls',
    '/api/v1/warehouse',
    '/api/v1/enterprise/gift-cards',
    '/api/v1/pricebook-promos',
    '/api/v1/treasury',
  ]) {
    assert.equal(prefixes.includes(dead), false, `dead prefix still present: ${dead}`);
  }
  for (const live of ['/api/v1/warehouse-ops', '/api/v1/pricebook-promo', '/api/v1/treasury-recon', '/api/v1/gift-cards']) {
    assert.equal(prefixes.includes(live), true, `live prefix missing: ${live}`);
  }
});
