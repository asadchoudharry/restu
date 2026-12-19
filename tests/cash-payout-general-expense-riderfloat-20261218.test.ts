import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STRUCTURED_CASH_REASONS, validateCashEventInput } from '../server/services/core-extensions.ts';

// Owner screenshot 2026-12-18 23:52 PKT: Cash Drawer Operations, Cash
// Pay-Out Rs 420, Reason "Delivery Charges", Save -> error "Select the
// rider receiving float cash." A general expense pay-out must save
// without a rider; only an explicit Rider Float Issue needs a rider.

test('general pay-out with free-text reason is NOT rider float (screenshot repro)', () => {
  const res = validateCashEventInput({
    type: 'PAY_OUT',
    amountPaisa: 42000,
    reason: 'Delivery Charges',
    actorRole: 'OWNER',
    managerPinVerified: false,
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.notEqual(res.reasonCode, 'RIDER_FLOAT_ISSUE');
    assert.equal(res.reasonCode, 'GENERAL_EXPENSE');
    assert.match(res.reasonLabel, /Delivery Charges/);
  }
});

test('explicit GENERAL_EXPENSE pay-out validates without rider', () => {
  const res = validateCashEventInput({
    type: 'PAY_OUT',
    amountPaisa: 42000,
    reasonCode: 'GENERAL_EXPENSE',
    reason: 'Delivery Charges',
    actorRole: 'CASHIER',
    managerPinVerified: false,
  });
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.reasonCode, 'GENERAL_EXPENSE');
});

test('explicit Rider Float Issue still resolves to rider float code (rider enforced at route)', () => {
  const res = validateCashEventInput({
    type: 'PAY_OUT',
    amountPaisa: 50000,
    reasonCode: 'RIDER_FLOAT_ISSUE',
    actorRole: 'OWNER',
    managerPinVerified: false,
  });
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.reasonCode, 'RIDER_FLOAT_ISSUE');
  const srv = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  assert.match(srv, /Select the rider receiving float cash\./);
});

test('free-text pay-in / no-sale fallbacks unchanged, never rider codes', () => {
  const payIn = validateCashEventInput({
    type: 'PAY_IN', amountPaisa: 10000, reason: 'Extra change', actorRole: 'OWNER', managerPinVerified: false,
  });
  assert.equal(payIn.ok, true);
  if (payIn.ok) assert.notEqual(payIn.reasonCode, 'RIDER_FLOAT_RETURN');
  const noSale = validateCashEventInput({
    type: 'NO_SALE', amountPaisa: 0, reason: 'Check drawer', actorRole: 'OWNER', managerPinVerified: false,
  });
  assert.equal(noSale.ok, true);
});

test('pay-out default (first structured reason) is general expense, not rider float', () => {
  assert.equal(STRUCTURED_CASH_REASONS.PAY_OUT[0].code, 'GENERAL_EXPENSE');
  assert.ok(STRUCTURED_CASH_REASONS.PAY_OUT.some((r) => r.code === 'RIDER_FLOAT_ISSUE'));
});

test('touch drawer pay-out chips default to general expense, rider float is opt-in', () => {
  const drawer = readFileSync(new URL('../src/components/CashEventsSlideOverDrawer.tsx', import.meta.url), 'utf8');
  const payOutChips = drawer.slice(drawer.indexOf('PAY_OUT: ['), drawer.indexOf('NO_SALE: ['));
  assert.ok(payOutChips.indexOf('GENERAL_EXPENSE') > -1, 'GENERAL_EXPENSE chip present');
  assert.ok(
    payOutChips.indexOf('GENERAL_EXPENSE') < payOutChips.indexOf('RIDER_FLOAT_ISSUE'),
    'general expense chip comes before rider float chip (tab-switch default)',
  );
});

test('till Cash Drawer Operations sends an explicit non-rider reason code', () => {
  const till = readFileSync(new URL('../src/components/TillWorkspace.tsx', import.meta.url), 'utf8');
  const form = till.slice(till.indexOf('Cash Drawer Operations'), till.indexOf('Drawer Events'));
  assert.match(form, /GENERAL_EXPENSE/);
  assert.doesNotMatch(form, /RIDER_FLOAT_ISSUE/);
});
