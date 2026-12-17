import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (r: string) => fs.readFileSync(path.join(root, r), 'utf8');

test('internal database/security audit is not shown in restaurant dashboard', () => {
  const hub = read('src/components/EnterpriseSuiteHubView.tsx');
  const app = read('src/App.tsx');
  const bank = read('src/components/ProductionReadinessHub.tsx');
  assert.doesNotMatch(hub, /Production Security|PRODUCTION_READINESS_AUDIT/);
  assert.doesNotMatch(app, /PRODUCTION_READINESS_AUDIT/);
  assert.match(hub, /label: 'Bank Accounts'/);
  assert.doesNotMatch(bank, /PostgreSQL|Cloud SQL|TLS|RLS|HMAC|production-readiness\/audit/);
  assert.match(bank, /production-readiness\/dropdown-catalog/);
});

test('tenant API does not expose internal audit endpoint', () => {
  const route = read('server/routes/production-readiness.ts');
  assert.doesNotMatch(route, /router\.get\('\/audit'/);
  assert.doesNotMatch(route, /runProductionReadinessAudit/);
  assert.match(route, /router\.get\('\/dropdown-catalog'/);
  assert.match(route, /router\.post\('\/bank-accounts'/);
});

test('module catalogue uses business wording only', () => {
  const engine = read('server/services/feature-modules-engine.ts');
  assert.doesNotMatch(engine, /Production DB, Security|PostgreSQL\/TLS/);
  assert.match(engine, /name: 'Bank Accounts & Registry'/);
});
