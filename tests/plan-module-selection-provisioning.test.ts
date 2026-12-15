import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  applyPlanSelection,
  getFeatureModuleCatalog,
  getTenantFeatureModulesState,
  provisionPlanSelectionToTenants,
  validatePlanSelection,
} from '../server/services/feature-modules-engine.ts';

test('Plan modules/features are selectable from catalog, not typed', () => {
  const catalog = getFeatureModuleCatalog();
  assert.ok(catalog.length >= 8);
  assert.ok(catalog.every((m) => m.features.length > 0));
  const ui = readFileSync(new URL('../src/zb-site/pages/admin/AdminPlansPage.tsx', import.meta.url), 'utf8');
  assert.match(ui, /ModuleFeatureSelector/);
  assert.match(ui, /type="checkbox"/);
  assert.doesNotMatch(ui, /Features \(1 per line\)/);
});

test('Selection validates and provisions tenants in real time', () => {
  assert.equal(validatePlanSelection(['NOPE'], []).ok, false);
  const state = getTenantFeatureModulesState('plan-selection-test-tenant');
  state.activePlan = 'GROWTH';
  const n = provisionPlanSelectionToTenants('GROWTH', ['INVENTORY_SUPPLY_ERP'], ['WAREHOUSE']);
  assert.ok(n >= 1);
  const inv = state.modules.find((m) => m.moduleCode === 'INVENTORY_SUPPLY_ERP');
  assert.equal(inv?.enabled, true);
  assert.equal(inv?.features.find((f) => f.featureId === 'WAREHOUSE')?.enabled, true);
  assert.equal(inv?.features.find((f) => f.featureId === 'PROCUREMENT_AP')?.enabled, false);
  const result = applyPlanSelection(state, [], []);
  assert.ok(result.enabledModulesCount >= 1); // core protected stays on
});
