import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildProvisionedPosDatabase } from '../server/services/zillbill-control-plane.ts';

test('onboarding without tables, menu or PIN provisions an empty workspace with no default PIN', () => {
  const db = buildProvisionedPosDatabase({
    slug: 'new-restaurant',
    restaurantName: 'New Restaurant',
    branchName: 'Main Branch',
    ownerName: 'Owner',
    ownerEmail: 'owner@example.com',
    plan: 'growth',
    tablesCount: 0,
    menuItems: [],
  });
  assert.equal(db.tables.length, 0);
  assert.equal(db.catalog.length, 0);
  assert.equal(db.staff.length, 1);
  assert.equal(db.staff[0].role, 'OWNER');
  assert.equal(db.staff[0].pinHash, undefined);
});

test('explicit PIN from an admin flow seeds only the owner PIN (no invented staff)', () => {
  const db = buildProvisionedPosDatabase({
    slug: 'admin-made',
    restaurantName: 'Admin Made',
    branchName: 'Main Branch',
    ownerName: 'Owner',
    ownerEmail: 'owner@example.com',
    plan: 'growth',
    tablesCount: 4,
    menuItems: [{ name: 'Karahi', price_paisa: 240000 }],
    staffPin: '2468',
  });
  assert.equal(db.tables.length, 4);
  assert.equal(db.catalog.length, 1);
  assert.equal(db.staff.length, 1);
  assert.ok(db.staff.every((s) => Boolean(s.pinHash)));
});

test('onboarding page asks only plan and business details', () => {
  const page = readFileSync(new URL('../src/zb-site/pages/app/OnboardingPage.tsx', import.meta.url), 'utf8');
  assert.match(page, /'Choose Plan', 'Business Details'/);
  assert.doesNotMatch(page, /Dining Tables|Staff PIN|Starter Menu|tables_count|staff_pin/);
  const gateway = readFileSync(new URL('../server/routes/zillbill-gateway.ts', import.meta.url), 'utf8');
  assert.match(gateway, /staff_pin_set: Boolean\(staffPin\)/);
});
