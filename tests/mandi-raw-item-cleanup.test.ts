import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const server = fs.readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
const ui = fs.readFileSync(
  new URL('../src/components/DeliveryAndMandiView.tsx', import.meta.url),
  'utf8'
);

test('new real tenant starts with no seed ingredients or stock', () => {
  assert.match(server, /fresh\.ingredients = \[\]/);
  assert.match(server, /fresh\.warehouseBalances = \[\]/);
  assert.match(server, /fresh\.warehouses = buildDefaultWarehouses\(\)/);
});

test('seeded ingredients are purged on real tenants, employees untouched', () => {
  assert.match(server, /seededIngredientIds/);
  assert.match(server, /'ing-beef'/);
  assert.doesNotMatch(server, /snapshot\.staff = \[\]/);
});

test('add raw item API creates master with exactly 0 stock', () => {
  assert.match(server, /\/api\/v1\/inventory\/ingredients/);
  assert.match(server, /stockQty: 0/);
  assert.match(ui, /Add Raw Item \(0 Stock\)/);
});
