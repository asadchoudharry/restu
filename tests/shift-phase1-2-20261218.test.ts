import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openOrdersPreCloseCheck, validateCashEventInput } from '../server/services/core-extensions.ts';

test('open-order gate blocks held/fired, passes when none', () => {
  const orders: any[] = [
    { status: 'HELD', orderNumber: '#1', totalPaisa: 10000 },
    { status: 'PAID', orderNumber: '#2', totalPaisa: 20000 },
  ];
  const b = openOrdersPreCloseCheck({ m06Active: false, riders: [], orders, shiftId: 's1' } as any);
  assert.equal(b.length, 1); assert.equal(b[0].code, 'OPEN_ORDERS_EXIST'); assert.equal(b[0].amountPaisa, 10000);
  assert.equal(openOrdersPreCloseCheck({ m06Active: false, riders: [], orders: [orders[1]], shiftId: 's1' } as any).length, 0);
});
test('safe drop validates, large drop needs manager pin for cashier', () => {
  assert.equal(validateCashEventInput({ type: 'SAFE_DROP', amountPaisa: 50000, actorRole: 'CASHIER', managerPinVerified: false }).ok, true);
  assert.equal(validateCashEventInput({ type: 'SAFE_DROP', amountPaisa: 500000, actorRole: 'CASHIER', managerPinVerified: false }).ok, false);
  assert.equal(validateCashEventInput({ type: 'SAFE_DROP', amountPaisa: 500000, actorRole: 'CASHIER', managerPinVerified: true }).ok, true);
});
test('blind count + drawer + sign-off wired in till UI, opening float zero preserved', () => {
  const ui = readFileSync(new URL('../src/components/TillWorkspace.tsx', import.meta.url), 'utf8');
  for (const m of ['Blind count — expected cash is hidden', 'Count-in sign-off', 'Count-out sign-off', 'Open-order gate', 'Safe Drop (mid-shift', 'Zero Opening Float', 'Retain in Counter']) assert.ok(ui.includes(m), m);
  const srv = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  for (const m of ['openOrdersOverrideReason', 'noSaleCount', 'safeDropMidShiftPaisa', 'xReportCount']) assert.ok(srv.includes(m), m);
});
