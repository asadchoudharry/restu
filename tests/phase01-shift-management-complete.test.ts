import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  acquireDrawerLease,
  buildBlindSafeCurrentShiftPayload,
  buildBusinessDaySummary,
  buildFoodpandaSettlementJournalLines,
  buildOpeningFloatJournalLines,
  computeShiftFinancialSummary,
  createXReadSnapshot,
  evaluateBusinessDayAutoClose,
  getTenantShiftExtState,
  processOfflineShiftSyncBatch,
  reconcileShiftTender,
  recordBlindCountDeclaration,
  recordZReportReprint,
  releaseDrawerLease,
  resetTenantShiftExtState,
  resolveBusinessDate,
  sanitizeStaffForRole,
  verifyMakerCheckerApproval,
} from '../server/services/shift-management-engine.ts';
import { computeServiceChargePaisa } from '../src/utils/service-charge.ts';
import { computeDualTax } from '../src/utils/money.ts';
import { openOrdersPreCloseCheck } from '../server/services/core-extensions.ts';
import type { Order, ShiftState, StaffMember, ZReportSnapshot } from '../src/types/rektrs.ts';

function buildPlanFixtureOrder(): Order {
  // Exact fixture from 01-SHIFT-MANAGEMENT.md:
  // subtotal 1000, discount 100, server service charge 90 (10% of 900), tax 0, payable 990
  // cash 500 (received 1000 / change 500), card 200, Raast 190, Foodpanda 100; cash refund 50
  const subtotalPaisa = 100000;
  const discountPaisa = 10000;
  const serviceChargePaisa = computeServiceChargePaisa(
    subtotalPaisa - discountPaisa,
    { enabled: true, bps: 1000, applyDineIn: true, applyTakeaway: false, applyDelivery: false },
    'DINE_IN',
    false
  );
  assert.equal(serviceChargePaisa, 9000);
  const totalPaisa = subtotalPaisa - discountPaisa + serviceChargePaisa + 0;
  assert.equal(totalPaisa, 99000);

  return {
    id: 'ord-fixture-1',
    orderNumber: 'ORD-0001',
    idempotencyKey: 'idem-ord-1',
    shiftId: 'shift-1',
    channel: 'DINE_IN',
    deliveryFeePaisa: 0,
    status: 'PAID',
    items: [
      {
        lineId: 'ln-1',
        itemId: 'item-1',
        name: 'Mutton Karahi',
        station: 'Grill',
        prepMinutes: 15,
        qty: 1,
        unitPricePaisa: 100000,
        discountPaisa: 0,
        modifiers: [],
      },
    ],
    subtotalPaisa,
    discountPaisa,
    taxPaisa: 0,
    taxRateLabel: '',
    tipPaisa: 0,
    serviceChargePaisa,
    totalPaisa,
    tenders: [
      { id: 't-cash', method: 'CASH', amountPaisa: 100000 }, // received 1000
      { id: 't-card', method: 'CARD', amountPaisa: 20000 },
      { id: 't-raast', method: 'RAAST', amountPaisa: 19000 },
      { id: 't-fp', method: 'AGGREGATOR_RECEIVABLE', amountPaisa: 10000 },
    ],
    changeDuePaisa: 50000, // change 500 => cash applied 500
    refundedTotalPaisa: 5000, // cash refund 50
    refundMethod: 'CASH',
    createdAt: '2026-12-18T12:00:00.000Z',
    paidAt: '2026-12-18T12:05:00.000Z',
  };
}

function buildPlanFixtureShift(): ShiftState {
  return {
    id: 'shift-1',
    shiftNumber: 1,
    tillName: 'Counter Till 01',
    drawerName: 'Counter Drawer',
    cashierName: 'Ali Cashier',
    openedAt: '2026-12-18T11:00:00.000Z',
    openingFloatPaisa: 0,
    status: 'OPEN',
    hygieneChecklistDone: true,
    cashEvents: [
      { id: 'ce-1', type: 'PAY_IN', amountPaisa: 10000, reason: 'Change Replenishment', reasonCode: 'CHANGE_REPLENISHMENT', createdBy: 'Ali Cashier', createdAt: '2026-12-18T12:10:00.000Z' },
      { id: 'ce-2', type: 'PAY_OUT', amountPaisa: 2000, reason: 'Ice Blocks', reasonCode: 'ICE_AND_GAS', createdBy: 'Ali Cashier', createdAt: '2026-12-18T12:20:00.000Z' },
      { id: 'ce-3', type: 'SAFE_DROP', amountPaisa: 20000, reason: 'Mid-Shift Safe Drop', reasonCode: 'SAFE_DROP', createdBy: 'Ali Cashier', createdAt: '2026-12-18T12:30:00.000Z' },
      { id: 'ce-4', type: 'NO_SALE', amountPaisa: 0, reason: 'Make Change', reasonCode: 'MAKE_CHANGE', createdBy: 'Ali Cashier', createdAt: '2026-12-18T12:40:00.000Z' },
    ],
  };
}

test('Phase 01 exact PKR money-math fixture: subtotal 1000 - discount 100 + service 90 + tax 0 = 990; expected drawer 330, variance 0 / shortage 10', () => {
  const shift = buildPlanFixtureShift();
  const order = buildPlanFixtureOrder();
  const summary = computeShiftFinancialSummary({ shift, orders: [order] });

  assert.equal(summary.openingFloatPaisa, 0);
  assert.equal(summary.subtotalPaisa, 100000);
  assert.equal(summary.discountsPaisa, 10000);
  assert.equal(summary.serviceChargePaisa, 9000);
  assert.equal(summary.taxPaisa, 0);
  assert.equal(summary.grossSalesBeforeRefundPaisa, 99000); // Rs 990
  assert.equal(summary.refundsTotalPaisa, 5000); // Rs 50
  assert.equal(summary.cashRefundsPaisa, 5000);
  assert.equal(summary.netSalesAfterRefundPaisa, 94000); // Rs 940
  assert.equal(summary.tenders.cashReceivedPaisa, 100000);
  assert.equal(summary.tenders.cashChangePaisa, 50000);
  assert.equal(summary.tenders.cashAppliedPaisa, 50000); // Rs 500
  assert.equal(summary.tenders.cardPaisa, 20000); // Rs 200
  assert.equal(summary.tenders.raastPaisa, 19000); // Rs 190
  assert.equal(summary.tenders.foodpandaPaisa, 10000); // Rs 100
  assert.equal(summary.payInPaisa, 10000); // Rs 100
  assert.equal(summary.payOutPaisa, 2000); // Rs 20
  assert.equal(summary.safeDropPaisa, 20000); // Rs 200
  assert.equal(summary.noSaleCount, 1);

  // Expected drawer = 0 + 500 - 50 + 100 - 20 - 200 = 330 (33000 paisa)
  assert.equal(summary.expectedCashPaisa, 33000);

  // Denomination count 300 + 20 + 10 = 330 => variance 0
  const countExact = 30000 + 2000 + 1000;
  assert.equal(countExact - summary.expectedCashPaisa, 0);

  // Count 320 => shortage 10 (-1000 paisa)
  const countShort = 32000;
  assert.equal(countShort - summary.expectedCashPaisa, -1000);
});

test('Phase 01: Foodpanda commission 15 & net settlement 85 clear receivable with balanced journal and zero new revenue', () => {
  const jrn = buildFoodpandaSettlementJournalLines({
    grossPaisa: 10000,
    commissionPaisa: 1500,
    netSettlementPaisa: 8500,
  });
  assert.equal(jrn.ok, true);
  if (jrn.ok) {
    const dr = jrn.lines.reduce((s, l) => s + l.debitPaisa, 0);
    const cr = jrn.lines.reduce((s, l) => s + l.creditPaisa, 0);
    assert.equal(dr, 10000);
    assert.equal(cr, 10000);
    // Must not credit any 4xxx revenue account
    assert.equal(jrn.lines.some((l) => l.accountCode.startsWith('4')), false);
    assert.ok(jrn.lines.some((l) => l.accountCode === '1205' && l.creditPaisa === 10000));
    assert.ok(jrn.lines.some((l) => l.accountCode === '5201' && l.debitPaisa === 1500));
    assert.ok(jrn.lines.some((l) => l.accountCode === '1020' && l.debitPaisa === 8500));
  }

  // Opening float zero posts nothing; retain in counter posts no duplicate float; SAFE posts balanced Dr 1001 / Cr 1002
  const zeroFloat = buildOpeningFloatJournalLines({ openingFloatPaisa: 0 });
  assert.equal(zeroFloat.ok, true);
  if (zeroFloat.ok) assert.equal(zeroFloat.lines.length, 0);
  const retained = buildOpeningFloatJournalLines({ openingFloatPaisa: 33000, fundingSource: 'RETAINED_COUNTER' });
  assert.equal(retained.ok, true);
  if (retained.ok) assert.equal(retained.lines.length, 0);
  const unfunded = buildOpeningFloatJournalLines({ openingFloatPaisa: 33000 });
  assert.equal(unfunded.ok, false);
});

test('Phase 01: positive tax fixture (10% on 990 => tax 99, payable 1089)', () => {
  const tax = computeDualTax(99000, [{ id: 't1', method: 'CASH', amountPaisa: 108900 }], true, false, false, {
    cashTaxBps: 1000,
    digitalTaxBps: 1000,
  });
  assert.equal(tax.taxPaisa, 9900);
  assert.equal(99000 + tax.taxPaisa, 108900);
});

test('Phase 01: blind close hides expected cash/variance from cashier until count declared; recount v2 requires supervisor approval; maker-checker blocks self-approval', () => {
  const tid = 'test-p01-blind';
  resetTenantShiftExtState(tid);
  const ext = getTenantShiftExtState(tid);
  const shift = buildPlanFixtureShift();
  const summary = computeShiftFinancialSummary({ shift, orders: [buildPlanFixtureOrder()] });

  // Before count declaration: cashier payload MUST NOT contain expectedCashPaisa or variancePaisa
  const beforePayload = buildBlindSafeCurrentShiftPayload({
    shift,
    actorRole: 'CASHIER',
    actorName: 'Ali Cashier',
    extState: ext,
    summary,
  });
  assert.equal(beforePayload.blindMode, true);
  assert.equal('expectedCashPaisa' in beforePayload, false);
  assert.equal('variancePaisa' in beforePayload, false);
  assert.equal('summary' in beforePayload, false);

  // v1 declaration succeeds for cashier
  const d1 = recordBlindCountDeclaration(ext, {
    shiftId: shift.id,
    denominations: { '100': 3, '20': 1, '10': 1 },
    countedCashPaisa: 33000,
    declaredBy: 'Ali Cashier',
    declaredByRole: 'CASHIER',
  });
  assert.equal(d1.ok, true);

  // After declaration: cashier sees expected & variance
  const afterPayload = buildBlindSafeCurrentShiftPayload({
    shift,
    actorRole: 'CASHIER',
    actorName: 'Ali Cashier',
    extState: ext,
    summary,
  });
  assert.equal(afterPayload.expectedCashPaisa, 33000);
  assert.equal(afterPayload.variancePaisa, 0);

  // v2 recount without supervisor approval is rejected
  const d2Blocked = recordBlindCountDeclaration(ext, {
    shiftId: shift.id,
    denominations: { '100': 3, '20': 1 },
    countedCashPaisa: 32000,
    declaredBy: 'Ali Cashier',
    declaredByRole: 'CASHIER',
  });
  assert.equal(d2Blocked.ok, false);
  if (!d2Blocked.ok) assert.equal(d2Blocked.error, 'RECOUNT_APPROVAL_REQUIRED');

  // Maker-checker self-approval denied
  const selfApprove = verifyMakerCheckerApproval({
    makerCheckerEnabled: true,
    requesterId: 'mgr-1',
    approverId: 'mgr-1',
    approverRole: 'MANAGER',
  });
  assert.equal(selfApprove.ok, false);
  if (!selfApprove.ok) assert.equal(selfApprove.error, 'SELF_APPROVAL_DENIED');

  // Different supervisor succeeds
  const otherApprove = verifyMakerCheckerApproval({
    makerCheckerEnabled: true,
    requesterId: 'cashier-1',
    approverId: 'mgr-1',
    approverRole: 'MANAGER',
  });
  assert.equal(otherApprove.ok, true);
});

test('Phase 01: simultaneous drawer opening conflict, X-read non-sealing repeatability, Z-reprint audit, and cashier salary redaction', () => {
  const tid = 'test-p01-lease';
  resetTenantShiftExtState(tid);
  const ext = getTenantShiftExtState(tid);

  const l1 = acquireDrawerLease(ext, {
    tenantId: tid,
    branchId: 'branch-a',
    drawerName: 'Counter Drawer',
    cashierId: 'c1',
    cashierName: 'Cashier One',
    terminalId: 'POS-1',
    shiftId: 'shift-1',
  });
  assert.equal(l1.ok, true);

  // Competing cashier on same drawer -> 409 DRAWER_ALREADY_ASSIGNED
  const l2 = acquireDrawerLease(ext, {
    tenantId: tid,
    branchId: 'branch-a',
    drawerName: 'Counter Drawer',
    cashierId: 'c2',
    cashierName: 'Cashier Two',
    terminalId: 'POS-2',
  });
  assert.equal(l2.ok, false);
  if (!l2.ok) assert.equal(l2.error, 'DRAWER_ALREADY_ASSIGNED');

  // Same cashier attempting second drawer -> 409 CASHIER_ALREADY_ASSIGNED
  const l3 = acquireDrawerLease(ext, {
    tenantId: tid,
    branchId: 'branch-a',
    drawerName: 'Bar Drawer',
    cashierId: 'c1',
    cashierName: 'Cashier One',
    terminalId: 'POS-1',
  });
  assert.equal(l3.ok, false);
  if (!l3.ok) assert.equal(l3.error, 'CASHIER_ALREADY_ASSIGNED');

  // Release lease allows new cashier
  releaseDrawerLease(ext, { shiftId: 'shift-1' });
  const l4 = acquireDrawerLease(ext, {
    tenantId: tid,
    branchId: 'branch-a',
    drawerName: 'Counter Drawer',
    cashierId: 'c2',
    cashierName: 'Cashier Two',
    terminalId: 'POS-2',
  });
  assert.equal(l4.ok, true);

  // Repeatable non-sealing X-read
  const shift = buildPlanFixtureShift();
  const x1 = createXReadSnapshot(ext, { shift, branchId: 'branch-a', orders: [buildPlanFixtureOrder()], generatedBy: 'Mgr', generatedRole: 'MANAGER' });
  const x2 = createXReadSnapshot(ext, { shift, branchId: 'branch-a', orders: [buildPlanFixtureOrder()], generatedBy: 'Mgr', generatedRole: 'MANAGER' });
  assert.equal(x1.readNumber, 1);
  assert.equal(x2.readNumber, 2);
  assert.equal(x2.nonSealing, true);
  assert.equal(shift.status, 'OPEN');

  // Audited Z-reprint never creates new seal and locks USB/COM
  const rp1 = recordZReportReprint(ext, { shiftId: 'shift-1', reprintedBy: 'Mgr', reprintedRole: 'MANAGER', reason: 'Paper jam' });
  const rp2 = recordZReportReprint(ext, { shiftId: 'shift-1', reprintedBy: 'Owner', reprintedRole: 'OWNER', reason: 'Audit copy' });
  assert.equal(rp1.copyNumber, 1);
  assert.equal(rp2.copyNumber, 2);
  assert.equal(rp2.printerRoute, 'USB_COM_ONLY');

  // Cashier cannot see salary or CNIC
  const staffSample: StaffMember[] = [{
    id: 's1',
    name: 'Manager A',
    role: 'MANAGER',
    pinAttempts: 0,
    branch: 'main',
    baseSalaryPaisa: 12000000,
    overtimePaisa: 500000,
    tipPoolPaisa: 0,
    lateFinesPaisa: 0,
    peshgiPaisa: 100000,
    shiftBlock: 'Morning',
    cnic: '35202-0000000-1',
  }];
  const cashierView = sanitizeStaffForRole(staffSample, 'CASHIER');
  assert.equal(cashierView[0].baseSalaryPaisa, undefined);
  assert.equal(cashierView[0].overtimePaisa, undefined);
  assert.equal(cashierView[0].cnic, undefined);
  const ownerView = sanitizeStaffForRole(staffSample, 'OWNER');
  assert.equal(ownerView[0].baseSalaryPaisa, 12000000);
});

test('Phase 01: business-day cut-off across midnight, auto-close review task (no fabricated count), and multi-shift day summary (990 + 600 = 1590 gross, 1540 net)', () => {
  const tid = 'test-p01-day';
  resetTenantShiftExtState(tid);
  const ext = getTenantShiftExtState(tid);

  // Cutoff across midnight: 01:30 AM PKT (2026-12-19T01:30:00+05:00) with 04:00 cutoff => business date 2026-12-18
  assert.equal(resolveBusinessDate('2026-12-19T01:30:00+05:00', 'Asia/Karachi', '04:00'), '2026-12-18');
  assert.equal(resolveBusinessDate('2026-12-19T04:05:00+05:00', 'Asia/Karachi', '04:00'), '2026-12-19');

  // Auto-close past cutoff with open-order blocker & missing blind count => creates review task, never fabricates count
  const openShift = buildPlanFixtureShift();
  openShift.openedAt = '2026-12-18T11:00:00+05:00';
  const blockers = openOrdersPreCloseCheck({
    m06Active: false,
    riders: [],
    orders: [{ status: 'HELD', orderNumber: '#99', totalPaisa: 5000 } as Order],
    shiftId: openShift.id,
  });
  const autoRes = evaluateBusinessDayAutoClose(ext, {
    branchId: 'main',
    currentShift: openShift,
    nowIso: '2026-12-19T04:15:00+05:00',
    blockers,
    hasSupervisorApproval: false,
  });
  assert.equal(autoRes.action, 'REVIEW_TASK_CREATED');
  assert.ok(autoRes.task);
  assert.equal(autoRes.task!.status, 'NEEDS_REVIEW');
  assert.ok(autoRes.task!.reasons.some((r) => r.includes('OPEN_ORDERS_EXIST')));
  assert.ok(autoRes.task!.reasons.some((r) => r.includes('MISSING_BLIND_COUNT')));

  // Multi-shift day summary: Shift 1 gross 990 / net 940 + Shift 2 gross 600 / net 600 => combined gross 1590, net 1540
  const z1: ZReportSnapshot = {
    id: 'z-1',
    shiftNumber: 1,
    tillName: 'Counter Till 01',
    cashierName: 'Ali',
    openedAt: '2026-12-18T11:00:00+05:00',
    closedAt: '2026-12-18T18:00:00+05:00',
    grossSalesPaisa: 99000,
    grossSalesBeforeRefundPaisa: 99000,
    refundsTotalPaisa: 5000,
    netSalesAfterRefundPaisa: 94000,
    serviceChargePaisa: 9000,
    discountsPaisa: 10000,
    taxPaisa: 0,
    netSalesPaisa: 94000,
    cashSalesPaisa: 50000,
    digitalSalesPaisa: 49000,
    udhaarSalesPaisa: 0,
    cogsPaisa: 0,
    openingFloatPaisa: 0,
    payInPaisa: 10000,
    payOutPaisa: 2000,
    expectedCashPaisa: 33000,
    countedCashPaisa: 33000,
    variancePaisa: 0,
    orderCount: 1,
    businessDate: '2026-12-18',
    journalId: 'j-1',
  };
  const z2: ZReportSnapshot = {
    ...z1,
    id: 'z-2',
    shiftNumber: 2,
    cashierName: 'Bilal',
    openedAt: '2026-12-18T18:30:00+05:00',
    closedAt: '2026-12-19T02:00:00+05:00',
    grossSalesPaisa: 60000,
    grossSalesBeforeRefundPaisa: 60000,
    refundsTotalPaisa: 0,
    netSalesAfterRefundPaisa: 60000,
    serviceChargePaisa: 0,
    discountsPaisa: 0,
    netSalesPaisa: 60000,
    cashSalesPaisa: 60000,
    digitalSalesPaisa: 0,
    journalId: 'j-2',
  };
  const openShift3: ShiftState = { ...buildPlanFixtureShift(), id: 'shift-3', shiftNumber: 3, openedAt: '2026-12-19T02:30:00+05:00' };
  const day = buildBusinessDaySummary({
    businessDate: '2026-12-18',
    branchId: 'main',
    zReports: [z1, z2],
    openShifts: [openShift3],
    extState: ext,
  });
  assert.equal(day.sealedShiftCount, 2);
  assert.equal(day.combinedSealedTotals.grossSalesBeforeRefundPaisa, 159000); // Rs 1590
  assert.equal(day.combinedSealedTotals.netSalesAfterRefundPaisa, 154000); // Rs 1540
  assert.equal(day.openShiftsDisclosedSeparately.length, 1);
  assert.equal(day.openShiftsDisclosedSeparately[0].shiftNumber, 3);
});

test('Phase 01: tender reconciliation + offline shift sync idempotent replay, provisional close, and conflict review (never silently merges)', () => {
  const tid = 'test-p01-offline';
  resetTenantShiftExtState(tid);
  const ext = getTenantShiftExtState(tid);

  // Tender reconciliation for Card 200, Raast 190, Foodpanda 100
  const rCard = reconcileShiftTender(ext, { shiftId: 'shift-1', method: 'CARD', expectedPaisa: 20000, declaredPaisa: 20000, reconciledBy: 'Mgr' });
  const rRaast = reconcileShiftTender(ext, { shiftId: 'shift-1', method: 'RAAST', expectedPaisa: 19000, declaredPaisa: 19000, reconciledBy: 'Mgr' });
  const rFp = reconcileShiftTender(ext, { shiftId: 'shift-1', method: 'FOODPANDA', expectedPaisa: 10000, declaredPaisa: 10000, commissionPaisa: 1500, netSettlementPaisa: 8500, reconciledBy: 'Mgr' });
  assert.equal(rCard.variancePaisa, 0);
  assert.equal(rRaast.variancePaisa, 0);
  assert.equal(rFp.netSettlementPaisa, 8500);

  // Acquire exclusive drawer lease before offline operation
  const leaseRes = acquireDrawerLease(ext, {
    tenantId: tid,
    branchId: 'main',
    drawerName: 'Counter Drawer',
    cashierId: 'c1',
    cashierName: 'Ali',
    terminalId: 'POS-1',
    shiftId: 'shift-off-1',
  });
  assert.equal(leaseRes.ok, true);
  const leaseId = leaseRes.ok ? leaseRes.lease.leaseId : '';

  // Offline provisional close accepted
  const sync1 = processOfflineShiftSyncBatch(ext, {
    authorizedBranchId: 'main',
    events: [{
      eventId: 'ev-close-1',
      eventType: 'OFFLINE_PROVISIONAL_CLOSE',
      deviceId: 'POS-1',
      branchId: 'main',
      leaseId,
      shiftId: 'shift-off-1',
      occurredAt: '2026-12-18T22:00:00.000Z',
      payload: { countedCashPaisa: 33000 },
    }],
  });
  assert.equal(sync1.accepted.length, 1);
  assert.equal(sync1.accepted[0].status, 'PROVISIONAL_CLOSED');

  // Replay same eventId => idempotent duplicate
  const syncReplay = processOfflineShiftSyncBatch(ext, {
    authorizedBranchId: 'main',
    events: [{
      eventId: 'ev-close-1',
      eventType: 'OFFLINE_PROVISIONAL_CLOSE',
      deviceId: 'POS-1',
      branchId: 'main',
      leaseId,
      shiftId: 'shift-off-1',
      occurredAt: '2026-12-18T22:00:00.000Z',
      payload: { countedCashPaisa: 33000 },
    }],
  });
  assert.equal(syncReplay.duplicates.length, 1);
  assert.equal(syncReplay.accepted.length, 0);

  // Conflicting offline count on same shift => PENDING_REVIEW conflict, never silent merge
  const syncConflict = processOfflineShiftSyncBatch(ext, {
    authorizedBranchId: 'main',
    events: [{
      eventId: 'ev-close-2',
      eventType: 'OFFLINE_PROVISIONAL_CLOSE',
      deviceId: 'POS-2',
      branchId: 'main',
      leaseId,
      shiftId: 'shift-off-1',
      occurredAt: '2026-12-18T22:05:00.000Z',
      payload: { countedCashPaisa: 31000 },
    }],
  });
  assert.equal(syncConflict.conflicts.length, 1);
  assert.equal(syncConflict.conflicts[0].status, 'PENDING_REVIEW');

  // Wrong branch rejected
  const syncWrongBranch = processOfflineShiftSyncBatch(ext, {
    authorizedBranchId: 'main',
    events: [{
      eventId: 'ev-wrong-branch',
      eventType: 'OFFLINE_SHIFT_OPEN',
      deviceId: 'POS-3',
      branchId: 'other-branch',
      leaseId,
      shiftId: 'shift-off-2',
      occurredAt: '2026-12-18T22:10:00.000Z',
      payload: {},
    }],
  });
  assert.equal(syncWrongBranch.rejected.length, 1);
  assert.equal(syncWrongBranch.rejected[0].error, 'BRANCH_SCOPE_MISMATCH');

  // UI wiring check: business English, no Phase labels, audited Z-reprint wired
  const panelUi = readFileSync(new URL('../src/components/ShiftReconciliationAndDayPanel.tsx', import.meta.url), 'utf8');
  assert.ok(panelUi.includes('Non-Cash Tender Reconciliation'));
  assert.ok(panelUi.includes('Business-Day Summary'));
  assert.doesNotMatch(panelUi, /Phase\s*0?1|Rektrs/i);
  const zModal = readFileSync(new URL('../src/components/DailyZReportModal.tsx', import.meta.url), 'utf8');
  assert.ok(zModal.includes('Audited Reprint Copy'));
  assert.ok(zModal.includes('/z-reprint'));
});
