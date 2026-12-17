import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateAndPlanTenderMutations, validateOrderAuthorizations } from '../server/services/order-validation.ts';

const till = readFileSync(new URL('../src/components/TillWorkspace.tsx', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');

test('zero payable closes with no tender line', () => {
  const plan = validateAndPlanTenderMutations({
    tenders: [], totalPaisa: 0, appliedLoyalty: 0,
    customers: [], giftCards: [], corporates: [], m07Active: false,
  });
  assert.equal(plan.ok, true);
  if (plan.ok) assert.equal(plan.paidSum, 0);
});

test('100% discount: owner allowed, cashier needs manager', () => {
  assert.equal(validateOrderAuthorizations({ actorRole: 'OWNER', hasValidManagerPin: false, taxExempt: false, subtotalPaisa: 100000, discountPaisa: 100000, taxConfigured: false }).ok, true);
  assert.equal(validateOrderAuthorizations({ actorRole: 'CASHIER', hasValidManagerPin: false, taxExempt: false, subtotalPaisa: 100000, discountPaisa: 100000, taxConfigured: false }).ok, false);
});

test('checkout wiring: complimentary, pay-held discount, probe before offline queue', () => {
  assert.match(till, /Complete — Complimentary \(Rs 0\)/);
  assert.match(till, /discountPaisa: billDiscountPaisa,/);
  assert.match(till, /Stale offline flag/);
  assert.match(till, /zillbill:server-reachable/);
  assert.match(app, /server-reachable/);
  assert.match(server, /COMPLIMENTARY_ORDER/);
  assert.match(server, /checkoutDiscount/);
});

test('duplicate cleanup keeps one canonical paid bill', () => {
  assert.match(server, /dedupe-cleanup/);
  assert.match(server, /DUPLICATE_ORDER_VOIDED/);
  assert.match(till, /Clean Duplicate Bills/);
  assert.match(till, /heldOrderId: activeHeldOrder/);
});
