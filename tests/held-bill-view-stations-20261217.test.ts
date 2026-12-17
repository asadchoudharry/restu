import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ALL_KITCHEN_STATIONS, resolveKitchens, stationRoutingRows } from '../src/lib/hardware-hub.ts';
import { CATEGORY_STATION, stationForCategory } from '../src/lib/menu-sections.ts';

test('stations expanded beyond the old five', () => {
  for (const s of ['BBQ', 'Chinese', 'Rice & Biryani', 'Fast Food', 'Continental', 'Soup', 'Salad & Raita', 'Dessert', 'Tea & Juice']) {
    assert.ok(ALL_KITCHEN_STATIONS.includes(s), s);
  }
  assert.equal(ALL_KITCHEN_STATIONS.length, 14);
});

test('old saved kitchens get new stations parked on first enabled kitchen', () => {
  const old = [{ id: 'kitchen-1', name: 'Kitchen 1', stations: ['Grill', 'Tandoor', 'Fryer', 'Drinks', 'Karahi'], output: 'AUTO' as const, kotTransport: 'BLUETOOTH' as const, enabled: true }];
  const resolved = resolveKitchens(old as never);
  assert.equal(resolved[0].stations.length, 14);
  const rows = stationRoutingRows(resolved as never, []);
  assert.equal(rows.length, 14);
  assert.ok(rows.every((r) => r.kitchenName === 'Kitchen 1'));
});

test('real menu categories map to relevant stations', () => {
  assert.equal(stationForCategory('BBQ & Grilled Items'), 'BBQ');
  assert.equal(stationForCategory('Chinese Cuisine'), 'Chinese');
  assert.equal(stationForCategory('Noodles'), 'Chinese');
  assert.equal(stationForCategory('Chinese Rice & Biryani'), 'Rice & Biryani');
  assert.equal(stationForCategory('Burgers & Sandwiches'), 'Fast Food');
  assert.equal(stationForCategory('Pasta'), 'Continental');
  assert.equal(stationForCategory('Soups'), 'Soup');
  assert.equal(stationForCategory('Salads & Raita'), 'Salad & Raita');
  assert.equal(stationForCategory('Steaks'), 'Grill');
  assert.equal(Object.keys(CATEGORY_STATION).length, 19);
});

test('held card has prominent Bill View and Print Pre-Bill with preview modal', () => {
  const till = readFileSync(new URL('../src/components/TillWorkspace.tsx', import.meta.url), 'utf8');
  assert.ok(till.includes('Bill View'));
  assert.ok(till.includes('Print Pre-Bill'));
  assert.ok(till.includes('Guest Check / Pre-Bill'));
  assert.ok(till.includes('printGuestPreBill'));
  assert.ok(till.indexOf('Bill View') < till.indexOf('>Amend Diff') || till.indexOf('Bill View') < till.lastIndexOf('Amend Diff'), 'Bill View before Amend');
});
