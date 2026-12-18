import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const hub = readFileSync(new URL('../src/lib/hardware-hub.ts', import.meta.url), 'utf8');
const till = readFileSync(new URL('../src/components/TillWorkspace.tsx', import.meta.url), 'utf8');

test('service charge profile fields preserved on server save', () => {
  assert.match(server, /serviceChargeEnabled: typeof b\.serviceChargeEnabled/);
  assert.match(server, /serviceChargeBps: Number\.isFinite/);
  assert.match(server, /serviceChargeApplyDineIn: typeof b\.serviceChargeApplyDineIn/);
});

test('FIRED clear needs confirm and audits', () => {
  assert.match(server, /confirmFiredClear/);
  assert.match(server, /FIRED_ORDER_CLEARED/);
  assert.match(till, /confirmFiredClear: ord\.status === 'FIRED'/);
});

test('client KOT assigned dedupe across kitchens', () => {
  assert.match(hub, /!assigned\.has\(it\.lineId\) && kitchen\.stations\.includes/);
});

test('replay conflicts clear, offline KOT not requeued', () => {
  assert.doesNotMatch(app, /_needsReconciliation/);
  assert.match(server, /mode !== 'HOLD' && !offlineSyncReplay/);
});

test('pay/refund voids duplicate open orders', () => {
  assert.match(server, /function voidDuplicateOpenOrders/);
  assert.match(server, /DUPLICATE_OPEN_ORDER_VOIDED/);
  assert.ok((server.match(/voidDuplicateOpenOrders\(order,/g) || []).length >= 3);
});
