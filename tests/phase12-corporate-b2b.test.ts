import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  computeCorporateInvoiceBreakdown,
  computeCorporateOrderPerks,
} from '../server/services/corporate-b2b.ts';
import type { CorporateAccount } from '../src/types/rektrs.ts';

test('Phase 12: computeCorporateOrderPerks applies special discount %, free delivery, and service charge waiver for ACTIVE contracts', () => {
  const corp: CorporateAccount = {
    id: 'corp-1',
    companyName: 'Systems Limited',
    ntn: '42101-1234567-1',
    agreementType: 'POSTPAID_MONTHLY',
    creditLimitPaisa: 50000000,
    unbilledBalancePaisa: 0,
    whtPercent: 4.5,
    specialDiscountPct: 10,
    freeDelivery: true,
    waiveServiceCharge: true,
    status: 'ACTIVE',
    contractEndDate: '2099-12-31',
    employees: [],
  };

  const perks = computeCorporateOrderPerks({
    corporate: corp,
    subtotalPaisa: 200000, // Rs 2,000
    deliveryFeePaisa: 15000, // Rs 150
    serviceChargePaisa: 10000, // Rs 100
  });

  assert.equal(perks.eligible, true);
  assert.equal(perks.corporateDiscountPaisa, 20000); // 10% of Rs 2,000
  assert.equal(perks.deliveryFeeWaivedPaisa, 15000);
  assert.equal(perks.effectiveDeliveryFeePaisa, 0);
  assert.equal(perks.effectiveServiceChargePaisa, 0);
  assert.equal(perks.appliedPerks.length, 3);
});

test('Phase 12: computeCorporateOrderPerks blocks perks when corporate client is ON_HOLD or expired', () => {
  const onHoldCorp: CorporateAccount = {
    id: 'corp-2',
    companyName: 'Paused Corp',
    ntn: '42101-9999999-1',
    creditLimitPaisa: 10000000,
    unbilledBalancePaisa: 0,
    whtPercent: 4.5,
    specialDiscountPct: 15,
    freeDelivery: true,
    status: 'ON_HOLD',
    employees: [],
  };
  const res = computeCorporateOrderPerks({
    corporate: onHoldCorp,
    subtotalPaisa: 100000,
    deliveryFeePaisa: 10000,
  });
  assert.equal(res.eligible, false);
  assert.equal(res.corporateDiscountPaisa, 0);
  assert.equal(res.effectiveDeliveryFeePaisa, 10000);
});

test('Phase 12: computeCorporateInvoiceBreakdown computes exact integer-paisa WHT and net receivable', () => {
  const b = computeCorporateInvoiceBreakdown(10000000, 4.5); // Rs 100,000 @ 4.5% WHT
  assert.equal(b.grossPaisa, 10000000);
  assert.equal(b.whtPaisa, 450000); // Rs 4,500
  assert.equal(b.netReceivablePaisa, 9550000); // Rs 95,500
  assert.equal(b.whtPaisa + b.netReceivablePaisa, b.grossPaisa);
});

test('Phase 12: mounts /api/v1/corporate-b2b in server.ts and CorporateB2BConsole in DeliveryAndMandiView.tsx', () => {
  const srv = fs.readFileSync('server.ts', 'utf8');
  const dv = fs.readFileSync('src/components/DeliveryAndMandiView.tsx', 'utf8');
  assert.match(srv, /\/api\/v1\/corporate-b2b/);
  assert.match(srv, /computeCorporateOrderPerks/);
  assert.match(dv, /CorporateB2BConsole/);
});
