import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

// Owner order 2026-12-16: demo-restaurant ke ilawa sab tenants clean.
// Clean permanent rehna chahiye — restart par koi tenant wapas na bane.

test('strict production never reseeds sandbox or sample tenants', () => {
  const repo = read('src/db/repository.ts');
  assert.match(repo, /Strict production: never \(re\)create the sandbox tenant/);
  assert.match(repo, /if \(isStrictProductionMode\(\)\) return;/);
  assert.match(repo, /const seedDefaults = isStrictProductionMode\(\) \? \[\] : defaults;/);
});

test('production gateway demo seeds stay off', () => {
  const gw = read('server/routes/zillbill-gateway.ts');
  assert.match(gw, /NODE_ENV === 'production' && process\.env\.ALLOW_DEMO_SEEDS !== 'true'/);
});

test('module engine plan prices are canonical 6000/12000/24000', async () => {
  const { PLAN_BASE_PRICE_PKR } = await import('../server/services/feature-modules-engine.ts');
  assert.deepEqual(PLAN_BASE_PRICE_PKR, { STARTER: 6000, GROWTH: 12000, PRO: 24000, ENTERPRISE: 24000 });
});
