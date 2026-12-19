import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { classifyOfflinePayment, clockSkew, computeProvisionalZ } from '../src/lib/offline-money.ts';

test('P07 offline sirf cash PAID banta hai', () => {
  assert.equal(classifyOfflinePayment({ tenders: [{ method: 'CASH', amountPaisa: 100000 }] }).state, 'CASH_PAID');
  assert.equal(classifyOfflinePayment({ tenders: [] }).state, 'CASH_PAID'); // complimentary Rs0
});

test('P07 offline card/digital bina reference band, reference ke sath pending', () => {
  assert.equal(classifyOfflinePayment({ tenders: [{ method: 'CARD', amountPaisa: 100000 }] }).state, 'BLOCKED');
  assert.equal(classifyOfflinePayment({ tenders: [{ method: 'JAZZCASH', amountPaisa: 100000 }] }).state, 'BLOCKED');
  const pending = classifyOfflinePayment({ tenders: [{ method: 'CARD', amountPaisa: 100000, reference: 'RRN123' }] });
  assert.equal(pending.state, 'PENDING_RECONCILE');
  assert.deepEqual(pending.pendingMethods, ['CARD']);
  // Cash + digital mix bhi pending hai, poora PAID nahi.
  assert.equal(classifyOfflinePayment({
    tenders: [{ method: 'CASH', amountPaisa: 50000 }, { method: 'RAAST', amountPaisa: 50000, reference: 'TXN9' }],
  }).state, 'PENDING_RECONCILE');
});

test('P07 gift/loyalty/wallet/coupon offline band, wajah saaf', () => {
  assert.equal(classifyOfflinePayment({ tenders: [{ method: 'GIFT_CARD', amountPaisa: 1000, reference: 'ZB-GC-1' }] }).state, 'BLOCKED');
  assert.equal(classifyOfflinePayment({ tenders: [{ method: 'CASH', amountPaisa: 1000 }], loyaltyRedeemPaisa: 500 }).state, 'BLOCKED');
  assert.equal(classifyOfflinePayment({ tenders: [{ method: 'CASH', amountPaisa: 1000 }], couponCode: 'EID10' }).state, 'BLOCKED');
  assert.match(classifyOfflinePayment({ tenders: [{ method: 'GIFT_CARD', amountPaisa: 1000 }] }).reason || '', /not available offline/);
});

test('P07 provisional Z final se milne wala hisaab', () => {
  const prov = computeProvisionalZ({
    shiftNumber: 7,
    openingFloatPaisa: 50000,
    paidOrders: [
      { tenders: [{ method: 'CASH', amountPaisa: 200000 }] },
      { tenders: [{ method: 'CARD', amountPaisa: 150000, reference: 'R1' }] },
    ],
    offlineQueue: [
      { mode: 'PAY', paymentState: 'CASH_PAID', tenders: [{ method: 'CASH', amountPaisa: 80000 }] },
      { mode: 'PAY', paymentState: 'PENDING_RECONCILE', tenders: [{ method: 'JAZZCASH', amountPaisa: 60000, reference: 'J1' }] },
      { mode: 'FIRE', tenders: [] },
    ],
    cashEvents: [
      { type: 'PAY_IN', amountPaisa: 10000 },
      { type: 'PAY_OUT', amountPaisa: 30000 },
      { type: 'NO_SALE', amountPaisa: 0 },
    ],
    countedCashPaisa: 310000,
  });
  assert.equal(prov.provisional, true);
  assert.equal(prov.cashSalesPaisa, 200000);
  assert.equal(prov.offlineCashPendingPaisa, 80000);
  assert.equal(prov.pendingDigitalPaisa, 60000);
  assert.equal(prov.expectedCashPaisa, 50000 + 200000 + 80000 + 10000 - 30000);
  assert.equal(prov.variancePaisa, 0);
  assert.equal(prov.pendingSyncCount, 3);
});

test('P07 clock skew >5 minute warning', () => {
  const server = new Date('2026-12-19T13:00:00Z').toISOString();
  assert.equal(clockSkew(server, Date.parse(server) + 2 * 60000).warning, false);
  assert.equal(clockSkew(server, Date.parse(server) + 20 * 60000).warning, true);
  assert.equal(clockSkew(undefined, Date.now()).warning, false);
});

test('P07 wiring: Till guard har offline raste par, server reference sakhti', () => {
  const till = readFileSync(new URL('../src/components/TillWorkspace.tsx', import.meta.url), 'utf8');
  assert.match(till, /classifyOfflinePayment/);
  assert.match(till, /PENDING_RECONCILE/);
  assert.match(till, /computeProvisionalZ/);
  assert.match(till, /Provisional Z saved offline/);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /mode === 'CLOSE_Z'/);
  assert.match(app, /clockSkewWarning/);
  const sync = readFileSync(new URL('../server/services/edge-cloud-sync.ts', import.meta.url), 'utf8');
  assert.match(sync, /OFFLINE_REFERENCE_REQUIRED/);
  assert.match(sync, /paymentReconcileState = 'PENDING_RECONCILE'/);
});
