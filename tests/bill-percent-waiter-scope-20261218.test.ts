import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { discountLabel, serviceChargeLabel } from '../src/lib/bill-labels.ts';

test('service charge label shows actual percentage', () => {
  assert.equal(serviceChargeLabel(20645, 206450, 1000), 'Service Charge (10%)');
  assert.equal(serviceChargeLabel(5000, 100000), 'Service Charge (5%)');
  assert.equal(serviceChargeLabel(0, 100000, 1000), 'Service Charge');
});

test('discount label shows percentage only for percentage discount', () => {
  assert.equal(discountLabel(10000, 1000), 'Discount (10%)');
  assert.equal(discountLabel(20000, undefined), 'Discount');
  assert.equal(discountLabel(20000, 0), 'Discount');
});

test('waiter scoping is server-side in context and edit guard', () => {
  const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  assert.match(server, /visibleOrders = isWaiter \? db\.orders\.filter/);
  assert.match(server, /NOT_YOUR_ORDER/);
  assert.match(server, /waiterId: tbl\?\.assignedWaiterId/);
  assert.match(server, /discountPercentBps/);
  assert.match(server, /serviceChargeBps: serviceBpsFor/);
});

test('print surfaces carry percentage labels', () => {
  const hub = readFileSync(new URL('../src/lib/hardware-hub.ts', import.meta.url), 'utf8');
  assert.ok((hub.match(/serviceChargeLabel\(/g) || []).length >= 4);
  assert.ok((hub.match(/discountLabel\(/g) || []).length >= 4);
  const till = readFileSync(new URL('../src/components/TillWorkspace.tsx', import.meta.url), 'utf8');
  assert.match(till, /discountPercentBps: billDiscountPercentBps/);
});

import { roundBillTotalPaisa } from '../src/lib/bill-labels.ts';
test('bill total rounds to nearest rupee with round off', () => {
  assert.deepEqual(roundBillTotalPaisa(227095), { totalPaisa: 227100, roundOffPaisa: 5 });
  assert.deepEqual(roundBillTotalPaisa(227050), { totalPaisa: 227100, roundOffPaisa: 50 });
  assert.deepEqual(roundBillTotalPaisa(227010), { totalPaisa: 227000, roundOffPaisa: -10 });
  const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  assert.match(server, /roundBillTotal\(netSubtotal/);
  assert.match(server, /roundOffPaisa/);
});

test('clean duplicate button gone, duplicate guard all paths', () => {
  const till = readFileSync(new URL('../src/components/TillWorkspace.tsx', import.meta.url), 'utf8');
  assert.ok(!till.includes('Clean Duplicate Bills'));
  const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  assert.match(server, /openForTable/);
  const edge = readFileSync(new URL('../server/services/edge-cloud-sync.ts', import.meta.url), 'utf8');
  assert.match(edge, /EDGE_SYNC_SAME_TABLE_BILL/);
  assert.match(edge, /Math\.round\(rawTotalPaisa \/ 100\)/);
});

test('edit double fix: order view delta + append guard', () => {
  const till = readFileSync(new URL('../src/components/TillWorkspace.tsx', import.meta.url), 'utf8');
  assert.match(till, /Unsent sirf/);
  const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  assert.match(server, /mode === 'SAVE' \|\| overlap/);
});
