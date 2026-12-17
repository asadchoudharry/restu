import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDemoResetAllowed, productionResetRefusal } from '../server/services/production-tenant-guard.ts';

test('demo reset allowed only for exact demo tenant ids', () => {
  assert.equal(isDemoResetAllowed('demo-restaurant'), true);
  assert.equal(isDemoResetAllowed('rektrs-sandbox'), true);
  assert.equal(isDemoResetAllowed('salagon-restaurant'), false);
  assert.equal(isDemoResetAllowed('demo-cafe-real-signup'), false);
  assert.equal(isDemoResetAllowed(''), false);
  assert.equal(isDemoResetAllowed(null), false);
  assert.equal(productionResetRefusal('salagon').error, 'PRODUCTION_TENANT_PROTECTED');
});

test('reset-demo route uses production guard, signup tenants are non-sandbox', () => {
  const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  const onboarding = readFileSync(new URL('../server/routes/onboarding.ts', import.meta.url), 'utf8');
  assert.match(server, /isDemoResetAllowed\(tid\)/);
  assert.match(onboarding, /isSandbox: false/);
  // No scheduled/auto demo reset anywhere in server code.
  assert.doesNotMatch(server, /setInterval\([^)]*reset/i);
  assert.doesNotMatch(onboarding, /setInterval/);
});

test('operational terminals never auto-refresh on service-worker update', () => {
  const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');
  assert.match(main, /tenantHost \|\| operationalPath/);
});

test('menu aligned: Buyer Centre, Contacts, Print Station in sidebar and mobile', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  for (const label of ['Buyer Centre (Suppliers)', 'Contacts', 'Print Station', 'Stock, Mandi & Waste', 'Hardware & Peripherals']) {
    assert.ok(app.split(label).length - 1 >= 2, `${label} in sidebar + mobile`);
  }
  assert.match(app, /initialInvTab="BUYER"/);
  assert.match(app, /initialInvTab="CONTACTS"/);
});
