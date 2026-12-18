import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  FINANCIAL_FIELD_SOURCE_CONTRACTS,
  extractOptionalMoneyPaisa,
  extractRequiredMoneyPaisa,
  extractTaxAmountPaisa,
  validateAggregatorSettlement,
  validateInventoryValuation,
  validateJournalEntryBalance,
  validateLoyaltyRecord,
  validateOrderFinancialSnapshot,
  validatePayrollRecord,
  validatePrinterJobAck,
  validateProcurementAp,
} from '../server/services/financial-field-contract.ts';
import { computeDualTax } from '../src/utils/money.ts';

test('Phase 00: all 13 financial field families have complete source contracts', () => {
  assert.equal(FINANCIAL_FIELD_SOURCE_CONTRACTS.length, 13);
  for (const c of FINANCIAL_FIELD_SOURCE_CONTRACTS) {
    assert.ok(c.family.length > 0);
    assert.ok(c.sourceFile.length > 0);
    assert.ok(c.symbol.length > 0);
    assert.ok(c.jsonPath.length > 0);
    assert.ok(c.sqlTable.length > 0);
    assert.ok(c.sqlColumn.length > 0);
    assert.ok(c.units.length > 0);
    assert.ok(c.lifecycleRule.length > 0);
    assert.ok(Object.keys(c.sampleSanitizedShape).length > 0);
  }
});

test('Phase 00: required money extractor distinguishes nonzero, explicit zero, missing, null, numeric string, and malformed values', () => {
  // Nonzero sentinel
  assert.deepEqual(extractRequiredMoneyPaisa(99000, 'totalPaisa', 'Order'), { ok: true, value: 99000 });
  // Explicit zero
  assert.deepEqual(extractRequiredMoneyPaisa(0, 'discountPaisa', 'Order'), { ok: true, value: 0 });
  // Missing -> typed failure, NEVER 0
  const missing = extractRequiredMoneyPaisa(undefined, 'subtotalPaisa', 'Order');
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.issues[0].code, 'MISSING_REQUIRED_FINANCIAL_FIELD');
  // Null -> typed failure, NEVER 0
  const nul = extractRequiredMoneyPaisa(null, 'subtotalPaisa', 'Order');
  assert.equal(nul.ok, false);
  if (!nul.ok) assert.equal(nul.issues[0].code, 'NULL_REQUIRED_FINANCIAL_FIELD');
  // Numeric string when allowed vs disallowed
  assert.deepEqual(
    extractRequiredMoneyPaisa('50000', 'amountPaisa', 'TenderLine', { allowNumericString: true }),
    { ok: true, value: 50000 }
  );
  assert.equal(extractRequiredMoneyPaisa('50000', 'amountPaisa', 'TenderLine').ok, false);
  assert.equal(extractRequiredMoneyPaisa('12.50', 'amountPaisa', 'TenderLine', { allowNumericString: true }).ok, false);
  assert.equal(extractRequiredMoneyPaisa('abc', 'amountPaisa', 'TenderLine', { allowNumericString: true }).ok, false);
  assert.equal(extractRequiredMoneyPaisa('', 'amountPaisa', 'TenderLine', { allowNumericString: true }).ok, false);
  // Malformed values: NaN, Infinity, float, boolean, object, negative
  for (const bad of [NaN, Infinity, -Infinity, 12.34, true, {}, [], -500]) {
    assert.equal(extractRequiredMoneyPaisa(bad, 'totalPaisa', 'Order').ok, false, `Expected failure for ${String(bad)}`);
  }
  // Negative allowed when explicitly enabled (e.g. variance)
  assert.deepEqual(extractRequiredMoneyPaisa(-1000, 'variancePaisa', 'ZReport', { allowNegative: true }), { ok: true, value: -1000 });
});

test('Phase 00: optional legacy JSONB field defaults only when undefined, still rejects null/malformed', () => {
  assert.deepEqual(extractOptionalMoneyPaisa(undefined, 'serviceChargePaisa', 'Order', 0), { ok: true, value: 0 });
  assert.deepEqual(extractOptionalMoneyPaisa(9000, 'serviceChargePaisa', 'Order', 0), { ok: true, value: 9000 });
  assert.equal(extractOptionalMoneyPaisa(null, 'serviceChargePaisa', 'Order', 0).ok, false);
  assert.equal(extractOptionalMoneyPaisa('bad', 'serviceChargePaisa', 'Order', 0).ok, false);
});

test('Phase 00: tax absent authorized zero rule vs configured-zero vs positive tax', () => {
  // Tax plugin absent: undefined or 0 -> authorized zero
  const absent = extractTaxAmountPaisa(undefined, false, 'ord-1');
  assert.equal(absent.ok, true);
  if (absent.ok) assert.deepEqual(absent.value, { taxPaisa: 0, taxAbsentAuthorized: true });

  // Tax plugin absent but nonzero tax present -> UNCONFIGURED_TAX_MISMATCH
  const unconfigMismatch = extractTaxAmountPaisa(9900, false, 'ord-2');
  assert.equal(unconfigMismatch.ok, false);
  if (!unconfigMismatch.ok) assert.equal(unconfigMismatch.issues[0].code, 'UNCONFIGURED_TAX_MISMATCH');

  // Tax plugin configured: explicit 0 is valid, missing is typed failure
  const configZero = extractTaxAmountPaisa(0, true, 'ord-3');
  assert.equal(configZero.ok, true);
  const configMissing = extractTaxAmountPaisa(undefined, true, 'ord-4');
  assert.equal(configMissing.ok, false);

  // Positive tax fixture: 10% on 990 (99000 paisa) => 99 (9900 paisa), payable 1089 (108900 paisa)
  const taxRes = computeDualTax(99000, [{ id: 't1', method: 'CASH', amountPaisa: 108900 }], true, false, false, {
    cashTaxBps: 1000,
    digitalTaxBps: 1000,
  });
  assert.equal(taxRes.taxPaisa, 9900);
  assert.equal(99000 + taxRes.taxPaisa, 108900);
});

test('Phase 00: real-shape nested Order snapshot validates items, modifiers, tenders (excluding FAILED/PENDING), and legacy JSONB', () => {
  const realOrder = {
    id: 'ord-1001',
    shiftId: 'shift-1',
    subtotalPaisa: 100000,
    discountPaisa: 10000,
    serviceChargePaisa: 9000,
    taxPaisa: 0,
    totalPaisa: 99000,
    changeDuePaisa: 50000,
    items: [
      { lineId: 'l1', qty: 2, unitPricePaisa: 50000, discountPaisa: 0, modifiers: [{ optionId: 'm1', pricePaisa: 0 }] },
    ],
    tenders: [
      { id: 't1', method: 'CASH', amountPaisa: 100000, status: 'CAPTURED' },
      { id: 't2', method: 'CARD', amountPaisa: 20000, status: 'CAPTURED' },
      { id: 't3', method: 'CARD', amountPaisa: 99900, status: 'FAILED' },
      { id: 't4', method: 'RAAST', amountPaisa: 19000, status: 'CAPTURED' },
      { id: 't5', method: 'AGGREGATOR_RECEIVABLE', amountPaisa: 10000, status: 'CAPTURED' },
    ],
  };
  const ok = validateOrderFinancialSnapshot(realOrder, { taxPluginConfigured: false });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.value.appliedCashPaisa, 50000); // 100000 received - 50000 change
    assert.equal(ok.value.nonCashAppliedPaisa, 49000); // 20000 + 19000 + 10000 (FAILED 99900 excluded!)
  }

  // Legacy order missing required subtotalPaisa fails cleanly (never silent 0)
  const missingSub = { ...realOrder, subtotalPaisa: undefined };
  assert.equal(validateOrderFinancialSnapshot(missingSub).ok, false);
});

test('Phase 00: families 7–13 validators enforce zero-silent-zero, balanced journals, HR access, and UNKNOWN print ack', () => {
  // Family 7: Aggregator settlement
  assert.equal(
    validateAggregatorSettlement({ grossPaisa: 10000, commissionPaisa: 1500, withholdingPaisa: 0, netSettlementPaisa: 8500 }).ok,
    true
  );
  assert.equal(
    validateAggregatorSettlement({ grossPaisa: 10000, commissionPaisa: 1500, netSettlementPaisa: 9000 }).ok,
    false
  );

  // Family 8: Inventory valuation — missing unit cost is MISSING_COST_BASIS, not 0
  const invOk = validateInventoryValuation({ stockQty: 10, avgCostPaisa: 40000 });
  assert.equal(invOk.ok, true);
  if (invOk.ok) assert.equal(invOk.value.valuationPaisa, 400000);
  const invMissing = validateInventoryValuation({ stockQty: 10 });
  assert.equal(invMissing.ok, false);
  if (!invMissing.ok) assert.equal(invMissing.issues[0].code, 'MISSING_COST_BASIS');

  // Family 9: Procurement & AP
  const po = validateProcurementAp({ orderedQty: 10, receivedQty: 6, unitPricePaisa: 10000, postedInvoicePaisa: 60000, paidPaisa: 20000 });
  assert.equal(po.ok, true);
  if (po.ok) {
    assert.equal(po.value.openQty, 4);
    assert.equal(po.value.openPoValuePaisa, 40000);
    assert.equal(po.value.apBalancePaisa, 40000);
  }

  // Family 10: HR/Payroll restricted access
  assert.equal(validatePayrollRecord({ accruedPaisa: 110000, paidPaisa: 0 }, 'CASHIER').ok, false);
  assert.equal(validatePayrollRecord({ accruedPaisa: 110000, paidPaisa: 0 }, 'OWNER').ok, true);

  // Family 11: Journal balance & POSTED status only
  assert.equal(
    validateJournalEntryBalance({
      status: 'POSTED',
      currency: 'PKR',
      lines: [
        { accountCode: '1001', debitPaisa: 99000, creditPaisa: 0 },
        { accountCode: '4001', debitPaisa: 0, creditPaisa: 90000 },
        { accountCode: '2150', debitPaisa: 0, creditPaisa: 9000 },
      ],
    }).ok,
    true
  );
  assert.equal(
    validateJournalEntryBalance({
      status: 'DRAFT',
      lines: [{ accountCode: '1001', debitPaisa: 100, creditPaisa: 100 }],
    }).ok,
    false
  );
  assert.equal(
    validateJournalEntryBalance({
      status: 'POSTED',
      lines: [{ accountCode: '1001', debitPaisa: 100, creditPaisa: 50 }],
    }).ok,
    false
  );

  // Family 12: Loyalty points (non-monetary)
  const loy = validateLoyaltyRecord({ pointsEarned: 100, pointsRedeemed: 30, couponDiscountPaisa: 10000 });
  assert.equal(loy.ok, true);
  if (loy.ok) assert.equal(loy.value.netPoints, 70);

  // Family 13: Printer job acknowledgement — missing status is UNKNOWN, never success
  const acked = validatePrinterJobAck({ jobId: 'pj-1', status: 'ACKED' });
  assert.equal(acked.ok, true);
  if (acked.ok) assert.equal(acked.value.physicalConfirmed, true);
  const queued = validatePrinterJobAck({ jobId: 'pj-2', status: 'QUEUED' });
  assert.equal(queued.ok, true);
  if (queued.ok) assert.equal(queued.value.physicalConfirmed, false);
  const missingAck = validatePrinterJobAck({ jobId: 'pj-3' });
  assert.equal(missingAck.ok, false);
  if (!missingAck.ok) assert.equal(missingAck.issues[0].code, 'PRINT_ACK_UNKNOWN');
});

test('Phase 00: baseline inventory of 28 live reports, hard locks, and migration 033 RLS integrity', () => {
  const reportCentre = readFileSync(new URL('../src/components/UniversalReportCentre.tsx', import.meta.url), 'utf8');
  const reportIds = [...reportCentre.matchAll(/\{\s*id:\s*'([^']+)'/g)].map((m) => m[1]);
  assert.ok(reportIds.length >= 28, `Expected 28 live reports in UniversalReportCentre.tsx, found ${reportIds.length}`);

  const serverSrc = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  assert.ok(serverSrc.includes('branchSessionVersion'), 'Session branchSessionVersion handling must be preserved');
  assert.ok(serverSrc.includes('HANDOVER_ENTITY_REQUIRED'), 'Dropdown-only handover guard must be preserved');

  const mig033 = readFileSync(new URL('../migrations/033_phase01_shift_reconciliation_and_business_days.sql', import.meta.url), 'utf8');
  assert.ok(mig033.includes('FORCE ROW LEVEL SECURITY'), 'Migration 033 must enforce FORCE RLS');
  assert.ok(mig033.includes('restu_app'), 'Migration 033 must include guarded restu_app grants');
  assert.ok(mig033.includes('uq_drawer_assignments_active_drawer'), 'Migration 033 must enforce active drawer uniqueness');
  assert.ok(mig033.includes('uq_drawer_assignments_active_cashier'), 'Migration 033 must enforce active cashier uniqueness');
});
