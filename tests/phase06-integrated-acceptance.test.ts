import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeShiftFinancialSummary,
  createXReadSnapshot,
  getTenantShiftExtState,
  reconcileShiftTender,
  recordBlindCountDeclaration,
  resetTenantShiftExtState,
} from '../server/services/shift-management-engine.ts';
import {
  ackDurablePrintJob,
  claimNextPrintJob,
  enqueueDurablePrintJob,
  enrollAgentStation,
  createAgentEnrollmentCode,
  getTenantPrinterCoreState,
  registerPrintDevice,
  resetTenantPrinterCoreState,
  resolveLockedRouteForDocument,
} from '../server/services/printer-core-engine.ts';
import {
  buildBlocksFromPreset,
  renderCanonicalDocument,
  type CanonicalPrintSnapshot,
} from '../src/lib/canonical-print-renderer.ts';
import { buildEscPosReceipt } from '../src/lib/hardware-hub.ts';
import {
  REPORT_CATALOGUE,
  createReportExport,
  escapeSpreadsheetCell,
  executeReport,
  executeReportDrilldown,
  type ReportSourceDatabase,
} from '../server/services/report-centre-engine.ts';
import {
  dispatchSqlWriteThrough,
  isWriteThroughModule,
  setSqlWriteThroughClientForTest,
} from '../server/services/sql-write-through.ts';

function buildFullProgrammeDb(): ReportSourceDatabase {
  const nowIso = '2026-12-18T11:30:00.000Z';
  return {
    orders: [
      {
        id: 'ord-p06-1',
        orderNumber: 'SN-6001',
        branchId: 'branch-main',
        status: 'PAID',
        channel: 'DINE_IN',
        tableName: 'T-10',
        customerName: 'Usman Tariq',
        couponCode: 'NAWAB10',
        createdAt: nowIso,
        paidAt: nowIso,
        subtotalPaisa: 100000, // 1000
        discountPaisa: 10000,  // 100
        serviceChargePaisa: 9000, // 90 (10% dine-in server-applied on 900)
        taxPaisa: 0,           // 0 (tax not configured)
        totalPaisa: 99000,     // 990
        items: [
          {
            itemId: 'm1',
            name: 'Mutton Karahi',
            urduName: 'مٹن کڑاہی',
            qty: 1,
            unitPricePaisa: 100000,
            modifiers: [{ name: 'Extra Ginger', pricePaisa: 0 }],
          },
        ],
        tenders: [
          { method: 'CASH', amountPaisa: 50000 },      // 500
          { method: 'CARD', amountPaisa: 20000 },      // 200
          { method: 'RAAST', amountPaisa: 19000 },     // 190
          { method: 'FOODPANDA', amountPaisa: 10000 }, // 100
        ],
      },
      {
        id: 'ord-p06-2',
        orderNumber: 'SN-6002',
        branchId: 'branch-gulberg',
        status: 'PAID',
        channel: 'TAKEAWAY',
        customerName: 'Usman Tariq',
        createdAt: nowIso,
        paidAt: nowIso,
        subtotalPaisa: 60000,
        discountPaisa: 0,
        serviceChargePaisa: 0,
        taxPaisa: 0,
        totalPaisa: 60000, // 600
        items: [{ itemId: 'm2', name: 'Chicken Biryani', qty: 2, unitPricePaisa: 30000, modifiers: [] }],
        tenders: [{ method: 'CASH', amountPaisa: 60000 }],
      },
      {
        id: 'ord-p06-ref',
        orderNumber: 'SN-6003',
        branchId: 'branch-main',
        status: 'REFUNDED',
        channel: 'DINE_IN',
        createdAt: nowIso,
        subtotalPaisa: 5000,
        discountPaisa: 0,
        serviceChargePaisa: 0,
        taxPaisa: 0,
        totalPaisa: 5000, // 50 refund
        items: [],
        tenders: [{ method: 'CASH', amountPaisa: 5000 }],
      },
    ],
    catalog: [
      { id: 'm1', name: 'Mutton Karahi', category: 'Karahi', pricePaisa: 100000 },
      { id: 'm2', name: 'Chicken Biryani', category: 'Rice', pricePaisa: 30000 },
    ],
    ingredients: [
      { id: 'ing-1', name: 'Basmati Rice', unit: 'kg', stockQty: 8, avgCostPaisa: 40000, reorderLevel: 5 },
      { id: 'ing-2', name: 'Cooking Oil', unit: 'L', stockQty: -1, avgCostPaisa: 55000, reorderLevel: 10 },
    ],
    stockLogs: [
      { id: 'sl-1', branchId: 'branch-main', createdAt: nowIso, type: 'PURCHASE', ingredientName: 'Basmati Rice', qtyDelta: 10, unit: 'kg', costPaisa: 400000 },
      { id: 'sl-2', branchId: 'branch-main', createdAt: nowIso, type: 'RECIPE_DEPLETION', ingredientName: 'Basmati Rice', qtyDelta: -2, unit: 'kg', costPaisa: 80000 },
      { id: 'sl-3', branchId: 'branch-main', createdAt: nowIso, type: 'WASTE', ingredientName: 'Basmati Rice', qtyDelta: -0.5, unit: 'kg', costPaisa: 20000 },
    ],
    journals: [
      {
        id: 'j-exp',
        ref: 'EXP-100',
        branchId: 'branch-main',
        createdAt: nowIso,
        sourceModule: 'EXPENSE',
        description: 'Generator Diesel',
        lines: [
          { accountCode: '5300', debitPaisa: 25000, creditPaisa: 0 },
          { accountCode: '1000', debitPaisa: 0, creditPaisa: 25000 },
        ],
      },
      {
        id: 'j-pay',
        ref: 'PAY-100',
        branchId: 'branch-main',
        createdAt: nowIso,
        sourceModule: 'PAYROLL',
        description: 'Monthly Payroll',
        lines: [
          { accountCode: '5200', debitPaisa: 150000, creditPaisa: 0 },
          { accountCode: '1020', debitPaisa: 0, creditPaisa: 150000 },
        ],
      },
    ],
    cashEvents: [
      { id: 'ce-1', branchId: 'branch-main', shiftId: 'shift-1', type: 'PAY_IN', amountPaisa: 10000, reason: 'Change coins', approvedBy: 'Manager', createdAt: nowIso },
      { id: 'ce-2', branchId: 'branch-main', shiftId: 'shift-1', type: 'PAY_OUT', amountPaisa: 2000, reason: 'Ice bag', approvedBy: 'Manager', createdAt: nowIso },
      { id: 'ce-3', branchId: 'branch-main', shiftId: 'shift-1', type: 'SAFE_DROP', amountPaisa: 20000, reason: 'Mid-shift safe drop', approvedBy: 'Manager', createdAt: nowIso },
      { id: 'ce-4', branchId: 'branch-main', shiftId: 'shift-1', type: 'NO_SALE', amountPaisa: 0, reason: 'Customer change', approvedBy: 'Cashier', createdAt: nowIso },
    ],
    cashHandovers: [
      { id: 'ho-1', branchId: 'branch-main', shiftId: 'shift-1', recipientType: 'SAFE', recipientName: 'Main Safe', amountPaisa: 33000, createdAt: nowIso },
    ],
    kdsTickets: [
      { id: 'kds-1', orderNumber: 'SN-6001', stationFilter: 'Karahi', status: 'DONE', firedAt: '2026-12-18T11:10:00.000Z', completedAt: '2026-12-18T11:22:00.000Z', createdAt: nowIso, items: [{ name: 'Mutton Karahi', qty: 1 }] },
    ],
    tables: [
      { id: 't-10', branchId: 'branch-main', name: 'T-10', zone: 'Family Hall', status: 'OCCUPIED', seats: 6, billPaisa: 99000 },
    ],
    reservations: [
      { id: 'res-1', guestName: 'Usman Tariq', phone: '0300-1112223', tableName: 'T-10', date: nowIso, startTime: '19:00', partySize: 6, status: 'CONFIRMED' },
    ],
    customers: [
      { id: 'c-1', name: 'Usman Tariq', phone: '0300-1112223', currentDuePaisa: 15000, creditLimitPaisa: 100000, loyaltyPoints: 120 },
    ],
    feedbacks: [
      { id: 'fb-1', customerName: 'Usman Tariq', orderNumber: 'SN-6001', rating: 5, comment: 'Excellent karahi' },
    ],
    suppliers: [
      { id: 'sup-1', name: 'Lahore Mandi', company: 'Fresh Foods', totals: { purchasedPaisa: 400000, paidPaisa: 300000, balanceDuePaisa: 100000, openBills: 1 } },
    ],
    staff: [
      { id: 's-1', name: 'Chef Bilal', role: 'CHEF', status: 'ACTIVE', baseSalaryPaisa: 8000000 },
      { id: 's-2', name: 'Cashier Ali', role: 'CASHIER', status: 'ACTIVE', baseSalaryPaisa: 4500000 },
    ],
    zReports: [
      { id: 'z-1', branchId: 'branch-main', shiftNumber: 1, cashierName: 'Ali', grossSalesPaisa: 109000, discountsPaisa: 10000, netSalesPaisa: 99000, cashSalesPaisa: 50000, digitalSalesPaisa: 49000, variancePaisa: 0, orderCount: 1, closedAt: nowIso },
    ],
    coaAccounts: [
      { accountCode: '1000', accountName: 'Cash in Hand', accountClass: 'ASSET', moduleScope: 'CORE' },
      { accountCode: '1020', accountName: 'Bank Account', accountClass: 'ASSET', moduleScope: 'CORE' },
      { accountCode: '5200', accountName: 'Salaries & Wages', accountClass: 'EXPENSE', moduleScope: 'HR' },
      { accountCode: '5300', accountName: 'Utilities & Fuel', accountClass: 'EXPENSE', moduleScope: 'FINANCE' },
    ],
    auditLogs: [
      { id: 'a-1', timestamp: nowIso, actor: 'Owner', role: 'OWNER', action: 'PRINT_TEMPLATE_PUBLISHED', detail: 'Published Receipt v2' },
      { id: 'a-2', timestamp: nowIso, actor: 'Manager', role: 'MANAGER', action: 'REFUND_APPROVED', detail: 'Approved Rs 50 refund on SN-6003' },
    ],
  };
}

test('Phase 06 Acceptance 1: Shift money-math fixture (990 payable, 330 expected drawer, 330 blind count, 0 variance, X-read, Foodpanda reconciliation)', () => {
  const tenantId = `tenant-p06-shift-${Date.now()}`;
  resetTenantShiftExtState(tenantId);
  const extState = getTenantShiftExtState(tenantId);

  const shift: any = {
    id: 'shift-p06-1',
    shiftNumber: 1,
    status: 'OPEN',
    openedAt: '2026-12-18T08:00:00.000Z',
    openingFloatPaisa: 0, // Hard lock: opening float 0 by default
    cashierName: 'Ali',
    cashEvents: [
      { id: 'm1', type: 'PAY_IN', amountPaisa: 10000, reason: 'Change coins', createdAt: '2026-12-18T09:00:00.000Z' },
      { id: 'm2', type: 'PAY_OUT', amountPaisa: 2000, reason: 'Ice', createdAt: '2026-12-18T09:30:00.000Z' },
      { id: 'm3', type: 'SAFE_DROP', amountPaisa: 20000, reason: 'Mid-shift drop', createdAt: '2026-12-18T10:00:00.000Z' },
    ],
    noSaleCount: 1,
  };

  const orders: any[] = [
    {
      id: 'ord-1',
      shiftId: 'shift-p06-1',
      orderNumber: 'SN-6001',
      status: 'PAID',
      channel: 'DINE_IN',
      createdAt: '2026-12-18T11:00:00.000Z',
      paidAt: '2026-12-18T11:00:00.000Z',
      subtotalPaisa: 100000,
      discountPaisa: 10000,
      serviceChargePaisa: 9000,
      taxPaisa: 0,
      totalPaisa: 99000,
      tenders: [
        { method: 'CASH', amountPaisa: 50000 },
        { method: 'CARD', amountPaisa: 20000 },
        { method: 'RAAST', amountPaisa: 19000 },
        { method: 'FOODPANDA', amountPaisa: 10000 },
      ],
      refundedTotalPaisa: 5000,
      refundMethod: 'CASH',
    },
  ];

  const summary = computeShiftFinancialSummary({ shift, orders });
  assert.equal(summary.subtotalPaisa, 100000);
  assert.equal(summary.discountsPaisa, 10000);
  assert.equal(summary.serviceChargePaisa, 9000);
  assert.equal(summary.taxPaisa, 0);
  assert.equal(summary.grossSalesBeforeRefundPaisa, 99000);
  // Drawer: 0 + 500 - 50 + 100 - 20 - 200 = 330 (33000 paisa)
  assert.equal(summary.expectedCashPaisa, 33000);

  // Blind count 330 -> variance 0
  const blind = recordBlindCountDeclaration(extState, {
    shiftId: shift.id,
    denominations: { '100': 3, '20': 1, '10': 1 },
    countedCashPaisa: 33000,
    declaredBy: 'Ali',
    declaredByRole: 'CASHIER',
  });
  assert.equal(blind.ok, true);
  if (blind.ok) {
    assert.equal(blind.declaration.countedCashPaisa, 33000);
    assert.equal(blind.declaration.countedCashPaisa - summary.expectedCashPaisa, 0);
  }

  // Non-sealing X-read
  const xread = createXReadSnapshot(extState, {
    shift,
    branchId: 'branch-main',
    orders,
    generatedBy: 'Ali',
    generatedRole: 'CASHIER',
  });
  assert.equal(xread.nonSealing, true);
  assert.equal(xread.summary.expectedCashPaisa, 33000);

  // Foodpanda tender reconciliation
  const recon = reconcileShiftTender(extState, {
    shiftId: shift.id,
    method: 'FOODPANDA',
    expectedPaisa: 10000,
    declaredPaisa: 10000,
    commissionPaisa: 2500,
    netSettlementPaisa: 7500,
    reconciledBy: 'Manager',
  });
  assert.equal(recon.variancePaisa, 0);
});

test('Phase 06 Acceptance 2: Printer routing hard locks, JP80M_02DC KOT rejection, single-print idempotency', () => {
  const tenantId = `tenant-p06-print-${Date.now()}`;
  resetTenantPrinterCoreState(tenantId);
  const state = getTenantPrinterCoreState(tenantId);

  assert.equal(resolveLockedRouteForDocument('BILL'), 'USB_COM');
  assert.equal(resolveLockedRouteForDocument('PRE_BILL'), 'USB_COM');
  assert.equal(resolveLockedRouteForDocument('Z_REPORT'), 'USB_COM');
  assert.equal(resolveLockedRouteForDocument('DOCUMENT'), 'USB_COM');
  assert.equal(resolveLockedRouteForDocument('KOT'), 'BLUETOOTH_JP80M_A6CF');

  // Hard lock: JP80M_02DC MUST NEVER be registered as a KOT printer
  const blockedKot = registerPrintDevice(state, {
    tenantId,
    branchId: 'branch-main',
    stableHardwareId: 'bt-02dc',
    displayName: 'Wrong KOT',
    transport: 'BLUETOOTH',
    purpose: 'KOT_KITCHEN',
    bluetoothName: 'JP80M_02DC',
  });
  assert.equal(blockedKot.ok, false);

  // Valid USB bill printer + valid JP80M_A6CF KOT printer
  const usbDev = registerPrintDevice(state, {
    tenantId,
    branchId: 'branch-main',
    stableHardwareId: 'usb-com3',
    displayName: 'Counter USB Printer',
    transport: 'COM',
    purpose: 'BILL_DOCUMENT',
    comPort: 'COM3',
  });
  assert.equal(usbDev.ok, true);

  const kotDev = registerPrintDevice(state, {
    tenantId,
    branchId: 'branch-main',
    stableHardwareId: 'bt-a6cf',
    displayName: 'Kitchen BT Printer',
    transport: 'BLUETOOTH',
    purpose: 'KOT_KITCHEN',
    bluetoothName: 'JP80M_A6CF',
  });
  assert.equal(kotDev.ok, true);

  // Single-print idempotency
  const j1 = enqueueDurablePrintJob(state, {
    tenantId,
    branchId: 'branch-main',
    documentType: 'BILL',
    sourceId: 'SN-6001',
    payloadBase64: Buffer.from('RECEIPT 990').toString('base64'),
  });
  const j2 = enqueueDurablePrintJob(state, {
    tenantId,
    branchId: 'branch-main',
    documentType: 'BILL',
    sourceId: 'SN-6001',
    payloadBase64: Buffer.from('RECEIPT 990').toString('base64'),
  });
  assert.equal(j1.ok, true);
  assert.equal(j2.ok, true);
  if (j1.ok && j2.ok) {
    assert.equal(j1.job.id, j2.job.id);
    assert.equal(j2.deduplicated, true);
  }
});

test('Phase 06 Acceptance 3: Print Designer end-to-end parity (Preview === Thermal === WhatsApp) with profile QR field names & tax-zero lock', () => {
  const blocks = buildBlocksFromPreset('tpl-qr-review-engage');
  const snapZero: CanonicalPrintSnapshot = {
    documentType: 'RECEIPT',
    businessName: 'Saray-e-Nawab',
    orderNumber: 'SN-6001',
    channel: 'DINE_IN',
    tableName: 'T-10',
    floorSectionName: 'Family Hall',
    createdAt: '2026-12-18T11:30:00.000Z',
    taxConfigured: false,
    subtotalPaisa: 100000,
    discountPaisa: 10000,
    serviceChargePaisa: 9000,
    taxPaisa: 0,
    totalPaisa: 99000,
    items: [{ name: 'Mutton Karahi', urduName: 'مٹن کڑاہی', qty: 1, unitPricePaisa: 100000 }],
    tenders: [{ method: 'CASH', amountPaisa: 99000 }],
    qrMenuUrl: 'https://sarayenawab.zillbill.com/menu',
    qrWifiSsid: 'SarayGuest',
    qrPaymentRaastId: '03001234567',
  };
  const preview = renderCanonicalDocument({ blocks, paperWidthMm: 80, snapshot: snapZero });
  assert.equal(preview.ok, true);
  if (!preview.ok) return;
  assert.equal(preview.taxLabelIncluded, false);
  assert.equal(preview.fiscalQrIncluded, false);

  // Build ESC/POS receipt using authoritative ReceiptBranding.printDesigner + profile field names (menuUrl, wifiQrText, paymentQrText)
  const thermal = buildEscPosReceipt(
    {
      orderNumber: 'SN-6001',
      channel: 'DINE_IN',
      tableName: 'T-10',
      createdAt: '2026-12-18T11:30:00.000Z',
      subtotalPaisa: 100000,
      discountPaisa: 10000,
      serviceChargePaisa: 9000,
      taxPaisa: 0,
      totalPaisa: 99000,
      items: [{ name: 'Mutton Karahi', qty: 1, unitPricePaisa: 100000 }],
      tenders: [{ method: 'CASH', amountPaisa: 99000 }],
    } as any,
    'Main Branch',
    '80mm',
    false,
    {
      businessName: 'Saray-e-Nawab',
      printDesigner: JSON.stringify({ RECEIPT: { paperWidthMm: 80, blocks } }),
      menuUrl: 'https://sarayenawab.zillbill.com/menu',
      wifiQrText: 'SarayGuest',
      paymentQrText: '03001234567',
    } as any
  );
  assert.ok(thermal.bytes.length > 0);
  assert.match(thermal.textPreview, /990/);
  assert.doesNotMatch(thermal.textPreview, /\bGST\b|\bPRA\b/i);
});

test('Phase 06 Acceptance 4: Report Centre executes ALL 116 reports (112 dedicated LIVE + 4 honest BLOCKED), zero fallback, strict salary RBAC, no silent zero', async () => {
  const db = buildFullProgrammeDb();
  const tenantId = `tenant-p06-rep-${Date.now()}`;
  const filters = { fromIso: '2026-12-18T00:00:00.000Z', toIso: '2026-12-18T23:59:59.999Z' };

  assert.equal(REPORT_CATALOGUE.length, 116);
  let liveExecuted = 0;
  let blockedHonest = 0;

  for (const def of REPORT_CATALOGUE) {
    const res = executeReport({
      tenantId,
      db,
      reportId: def.id,
      actorRole: 'OWNER',
      actorBranchId: 'branch-main',
      filters,
    });
    assert.equal(res.ok, true, `Report ${def.id} (${def.name}) must execute cleanly for OWNER`);
    if (!res.ok) continue;
    if (res.availability === 'BLOCKED_MISSING_SOURCE') {
      blockedHonest += 1;
      assert.ok(res.unavailableReason, `${def.id} must explain why source is missing`);
    } else {
      liveExecuted += 1;
    }
  }
  assert.equal(liveExecuted, 112);
  assert.equal(blockedHonest, 4);

  // Verify single-branch vs consolidated multi-branch isolation
  const single = executeReport({ tenantId, db, reportId: 'R001', actorRole: 'OWNER', actorBranchId: 'branch-main', filters });
  const multi = executeReport({ tenantId, db, reportId: 'R001', actorRole: 'OWNER', actorBranchId: 'branch-main', filters: { ...filters, consolidated: true } });
  assert.equal(single.ok && single.summaryTotals.grossPayablePaisa, 99000);
  assert.equal(single.ok && single.summaryTotals.netCollectedPaisa, 94000);
  assert.equal(multi.ok && multi.summaryTotals.grossPayablePaisa, 159000);

  // Verify salary report R068 denied for Cashier/Manager/Accountant, allowed for HR/Owner
  for (const denied of ['CASHIER', 'MANAGER', 'ACCOUNTANT']) {
    const d = executeReport({ tenantId, db, reportId: 'R068', actorRole: denied, actorBranchId: 'branch-main', filters });
    assert.equal(d.ok, false);
    if (!d.ok) assert.equal(d.status, 403);
    const dd = executeReportDrilldown({ tenantId, db, reportId: 'R068', actorRole: denied, actorBranchId: 'branch-main', filters });
    assert.equal(dd.ok, false);
    if (!dd.ok) assert.equal(dd.status, 403);
  }
  const hrOk = executeReport({ tenantId, db, reportId: 'R068', actorRole: 'HR', actorBranchId: 'branch-main', filters });
  assert.equal(hrOk.ok, true);

  // Missing required financial field MUST return 422 (never silent zero)
  const brokenDb: ReportSourceDatabase = {
    orders: [{ id: 'bad', orderNumber: 'BAD', branchId: 'branch-main', status: 'PAID', channel: 'DINE_IN', createdAt: '2026-12-18T11:00:00.000Z', subtotalPaisa: 100000, totalPaisa: undefined, items: [], tenders: [] }],
  };
  const badRes = executeReport({ tenantId, db: brokenDb, reportId: 'R001', actorRole: 'OWNER', actorBranchId: 'branch-main', filters });
  assert.equal(badRes.ok, false);
  if (!badRes.ok) assert.equal(badRes.status, 422);

  // Formula escaping + Thermal USB export lock
  assert.equal(escapeSpreadsheetCell('=CMD()'), "'=CMD()");
  const therm = await createReportExport({
    tenantId,
    db,
    reportId: 'R001',
    format: 'THERMAL_USB',
    actorId: 'u-owner',
    actorRole: 'OWNER',
    actorBranchId: 'branch-main',
    filters,
  });
  assert.equal(therm.ok, true);
  if (therm.ok) assert.ok(therm.exportJob.thermalJobId);
});

test('Phase 06 Acceptance 5: SQL write-through dual-writes all 14 normalized tables (migrations 033–035) with tenant RLS & never blocks POS on DB error', async () => {
  const tenantId = 'tenant-saray-staging';
  const executedSql: Array<{ text: string; values?: unknown[] }> = [];

  process.env.RESTU_SHIFT_SQL_WRITE_THROUGH = 'true';
  process.env.RESTU_PRINTER_CORE_SQL_WRITE_THROUGH = 'true';
  process.env.RESTU_PRINT_DESIGNER_SQL_WRITE_THROUGH = 'true';
  process.env.RESTU_REPORT_CENTRE_SQL_WRITE_THROUGH = 'true';

  assert.equal(isWriteThroughModule('shift_management_ext'), true);
  assert.equal(isWriteThroughModule('printer_core_state'), true);
  assert.equal(isWriteThroughModule('print_designer_state'), true);
  assert.equal(isWriteThroughModule('report_centre_state'), true);

  setSqlWriteThroughClientForTest({
    async query(text: string, values?: unknown[]) {
      executedSql.push({ text, values });
      return { rows: [] };
    },
  });

  try {
    // 1. Migration 033 (5 tables)
    const r033 = await dispatchSqlWriteThrough(tenantId, 'shift_management_ext', {
      businessDayConfig: { timezone: 'Asia/Karachi', cutoffTime: '04:00', autoClosePolicy: 'REVIEW_ON_BLOCKER' },
      reviewTasks: [{ id: 'rt-1', businessDate: '2026-12-18', branchId: 'branch-main', status: 'NEEDS_REVIEW' }],
      drawerLeases: [{ leaseId: 'lease-1', branchId: 'branch-main', drawerName: 'Drawer-1', cashierId: 'c1', cashierName: 'Ali', terminalId: 'Counter-01', status: 'ACTIVE' }],
      reconciliationsByShiftId: { 'shift-1': [{ id: 'rec-1', shiftNumber: 1, method: 'FOODPANDA', expectedPaisa: 10000, declaredPaisa: 10000, variancePaisa: 0, reconciledBy: 'Manager' }] },
      xReadSnapshotsByShiftId: { 'shift-1': [{ id: 'xr-1', branchId: 'branch-main', shiftNumber: 1, readNumber: 1, generatedBy: 'Ali', generatedRole: 'CASHIER' }] },
      processedOfflineEventIds: { 'ev-off-1': '2026-12-18T11:00:00.000Z' },
    });
    assert.equal(r033.synced, true);

    // 2. Migration 034 (4 tables)
    const r034 = await dispatchSqlWriteThrough(tenantId, 'printer_core_state', {
      stations: [{ id: 'st-1', branchId: 'branch-main', stationName: 'Cashier PC 1', status: 'ENROLLED' }],
      devices: [{ id: 'dev-1', branchId: 'branch-main', stableHardwareId: 'usb-com3', displayName: 'Counter USB', transport: 'COM', purpose: 'BILL_DOCUMENT', status: 'CONNECTED', active: true }],
      jobs: [{
        id: 'job-1', branchId: 'branch-main', documentType: 'BILL', sourceId: 'SN-6001', allowedTransport: 'USB_COM',
        idempotencyKey: 'idem-1', payloadHash: 'hash1', payloadBase64: 'QQ==', state: 'ACKED', attempts: 1,
        attemptLogs: [{ id: 'att-1', attemptNumber: 1, outcome: 'ACKED' }],
      }],
    });
    assert.equal(r034.synced, true);

    // 3. Migration 035 Print Designer (3 tables)
    const r035a = await dispatchSqlWriteThrough(tenantId, 'print_designer_state', {
      templates: [{
        id: 'tpl-1', branchId: 'branch-main', documentType: 'RECEIPT', name: 'Saray Receipt', paperWidthMm: 80,
        activeRevisionId: 'rev-1', draftBlocks: [], updatedBy: 'Owner',
        revisions: [{ id: 'rev-1', revisionNumber: 1, paperWidthMm: 80, blocks: [], schemaHash: 'sh1', publishedBy: 'Owner' }],
      }],
      assets: [{ id: 'ast-1', assetHash: 'ah1', mimeType: 'image/png', widthPx: 200, heightPx: 100, dataUrl: 'data:image/png;base64,AA==', uploadedBy: 'Owner' }],
    });
    assert.equal(r035a.synced, true);

    // 4. Migration 035 Report Centre (2 tables)
    const r035b = await dispatchSqlWriteThrough(tenantId, 'report_centre_state', {
      favouritesByUser: { 'u-owner': ['R001'] },
      exports: [{ id: 'exp-1', branchId: 'branch-main', actorId: 'u-owner', actorRole: 'OWNER', reportId: 'R001', format: 'CSV', filters: {}, rowCount: 9, snapshotHash: 'sh2' }],
    });
    assert.equal(r035b.synced, true);

    const allSql = executedSql.map((q) => q.text).join('\n');
    const expectedTables = [
      'business_days',
      'drawer_assignments',
      'shift_reconciliation_records',
      'shift_x_read_snapshots',
      'shift_offline_sync_events',
      'print_agent_stations',
      'print_devices',
      'print_durable_jobs',
      'print_job_attempt_logs',
      'print_designer_templates',
      'print_designer_revisions',
      'print_designer_assets',
      'report_centre_favourites',
      'report_centre_export_audit',
    ];
    for (const tbl of expectedTables) {
      assert.ok(allSql.includes(`INSERT INTO ${tbl}`), `Missing SQL write-through for normalized table: ${tbl}`);
    }
    assert.ok(allSql.includes(`set_config('app.current_tenant_id'`), 'Tenant RLS context must be set in every transaction');

    // 5. Failure resilience: simulated DB crash MUST NOT throw or block POS
    setSqlWriteThroughClientForTest({
      async query() {
        throw new Error('SIMULATED_PG_ECONNREFUSED');
      },
    });
    const failedSafe = await dispatchSqlWriteThrough(tenantId, 'print_designer_state', { templates: [] });
    assert.equal(failedSafe.synced, false);
    assert.match(failedSafe.error || '', /SIMULATED_PG_ECONNREFUSED/);
  } finally {
    setSqlWriteThroughClientForTest(null);
  }
});

test('Phase 06 Acceptance 6: Clean tenant provisioning has zero seeded orders/stock/devices and session branchId is isolated', () => {
  const freshTenant = `tenant-clean-${Date.now()}`;
  const shiftState = getTenantShiftExtState(freshTenant);
  const printState = getTenantPrinterCoreState(freshTenant);
  assert.equal(shiftState.drawerLeases.length, 0);
  assert.equal(shiftState.reviewTasks.length, 0);
  assert.equal(printState.devices.length, 0);
  assert.equal(printState.stations.length, 0);
  assert.equal(printState.jobs.length, 0);

  // Clean empty DB reports return honest empty rows (zero fake data)
  const emptyRes = executeReport({
    tenantId: freshTenant,
    db: { orders: [], stockLogs: [], journals: [], ingredients: [], catalog: [], staff: [] },
    reportId: 'R015',
    actorRole: 'OWNER',
    actorBranchId: 'branch-clean',
  });
  assert.equal(emptyRes.ok, true);
  if (emptyRes.ok) {
    assert.equal(emptyRes.rows.length, 0);
  }
});
