import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createPettyCashFund, createPettyCashVoucher, approvePettyCashVoucher, voidPettyCashVoucher, getPettyFundBalance, performPettyCashCount, getAccountingState } from '../server/services/accounting-gl-engine.ts';

test('petty approved void posts reversal and pending reserves cash', () => {
  const tid = `walk-${Date.now()}`;
  const { fund } = createPettyCashFund(tid, { branchId: 'HQ', name: 'Box', custodianStaffId: 'c1', custodianName: 'Custodian', floatPaisa: 100000, perVoucherLimitPaisa: 100000, receiptRequiredAbovePaisa: 99999999, actor: 'owner' });
  const v = createPettyCashVoucher(tid, { fundId: fund.id, categoryCode: 'MISC', amountPaisa: 60000, paidTo: 'Shop', reason: 'Supplies', takenByStaffId: 'c1' });
  assert.throws(() => createPettyCashVoucher(tid, { fundId: fund.id, categoryCode: 'MISC', amountPaisa: 50000, paidTo: 'Shop', reason: 'More', takenByStaffId: 'c1' }), /Insufficient/);
  approvePettyCashVoucher(tid, v.id, 'mgr');
  const before = getAccountingState(tid).journalSequence;
  voidPettyCashVoucher(tid, v.id, 'Duplicate', 'mgr');
  assert.equal(getAccountingState(tid).journalSequence, before + 1);
  assert.equal(getPettyFundBalance(tid, fund.id).cashInBoxPaisa, 100000);
});

test('petty count does not double post same shortage', () => {
  const tid = `walk2-${Date.now()}`;
  const { fund } = createPettyCashFund(tid, { branchId: 'HQ', name: 'Box', custodianStaffId: 'c1', custodianName: 'Custodian', floatPaisa: 100000, actor: 'owner' });
  const first = performPettyCashCount(tid, fund.id, 90000, 'mgr');
  assert.equal(first.variancePaisa, -10000);
  const second = performPettyCashCount(tid, fund.id, 90000, 'mgr');
  assert.equal(second.variancePaisa, 0);
  assert.equal(second.journal, null);
});

test('mandi UI has supplier warehouse payment history and petty UI voucher flow', () => {
  const mandi = readFileSync(new URL('../src/components/DeliveryAndMandiView.tsx', import.meta.url), 'utf8');
  for (const marker of ['Supplier / Shop', 'Receive in Warehouse', 'Paid From', 'Recent Mandi Purchases', 'Rate (PKR per unit)']) assert.ok(mandi.includes(marker), marker);
  const petty = readFileSync(new URL('../src/components/AccountingEngineHub.tsx', import.meta.url), 'utf8');
  for (const marker of ['Issue Petty Cash Voucher', 'Replenish from Safe', 'Record Count', 'Issue from Cash in Safe']) assert.ok(petty.includes(marker), marker);
});
