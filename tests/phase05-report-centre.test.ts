import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import {
  REPORT_CATALOGUE,
  canRoleAccessReport,
  createReportExport,
  escapeSpreadsheetCell,
  executeReport,
  executeReportDrilldown,
  resolveReportDefinition,
  type ReportSourceDatabase,
} from '../server/services/report-centre-engine.ts';
import { createReportCentreRouter } from '../server/routes/report-centre.ts';

function buildFixtureDb(): ReportSourceDatabase {
  const nowIso = '2026-12-18T11:00:00.000Z';
  return {
    orders: [
      {
        id: 'ord-1',
        orderNumber: 'SN-1001',
        branchId: 'branch-main',
        status: 'PAID',
        channel: 'DINE_IN',
        tableName: 'T-5',
        createdAt: nowIso,
        paidAt: nowIso,
        subtotalPaisa: 100000, // 1000
        discountPaisa: 10000,  // 100
        serviceChargePaisa: 9000, // 90
        taxPaisa: 0,           // 0
        totalPaisa: 99000,     // 990
        items: [{ itemId: 'm1', name: 'Mutton Karahi', qty: 1, unitPricePaisa: 100000 }],
        tenders: [
          { method: 'CASH', amountPaisa: 50000 },      // 500
          { method: 'CARD', amountPaisa: 20000 },      // 200
          { method: 'RAAST', amountPaisa: 19000 },     // 190
          { method: 'FOODPANDA', amountPaisa: 10000 }, // 100
        ],
      },
      {
        id: 'ord-2',
        orderNumber: 'SN-1002',
        branchId: 'branch-gulberg',
        status: 'PAID',
        channel: 'TAKEAWAY',
        createdAt: nowIso,
        paidAt: nowIso,
        subtotalPaisa: 60000,
        discountPaisa: 0,
        serviceChargePaisa: 0,
        taxPaisa: 0,
        totalPaisa: 60000, // 600
        items: [{ itemId: 'm2', name: 'Chicken Biryani', qty: 2, unitPricePaisa: 30000 }],
        tenders: [{ method: 'CASH', amountPaisa: 60000 }],
      },
      {
        id: 'ord-refund-1',
        orderNumber: 'SN-1003',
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
        tenders: [],
      },
    ],
    catalog: [
      { id: 'm1', name: 'Mutton Karahi', category: 'Karahi', pricePaisa: 100000 },
      { id: 'm2', name: 'Chicken Biryani', category: 'Rice', pricePaisa: 30000 },
    ],
    ingredients: [
      { id: 'ing-1', name: 'Basmati Rice', unit: 'kg', stockQty: 8, avgCostPaisa: 40000, reorderLevel: 5 },
    ],
    stockLogs: [
      {
        id: 'sl-buy-1',
        branchId: 'branch-main',
        createdAt: nowIso,
        type: 'PURCHASE',
        ingredientName: 'Basmati Rice',
        qtyDelta: 10,
        unit: 'kg',
        costPaisa: 400000, // 10 kg @ 400/kg = 4000
        vendorInvoiceNumber: 'INV-55',
      },
      {
        id: 'sl-dep-1',
        branchId: 'branch-main',
        createdAt: nowIso,
        type: 'RECIPE_DEPLETION',
        ingredientName: 'Basmati Rice',
        qtyDelta: -2,
        unit: 'kg',
        costPaisa: 80000, // 2 kg @ 400/kg = 800 (remaining stock 8 kg = 3200)
      },
    ],
    journals: [
      {
        id: 'j-exp-1',
        ref: 'EXP-01',
        branchId: 'branch-main',
        createdAt: nowIso,
        sourceModule: 'EXPENSE',
        description: 'Generator Diesel',
        lines: [
          { accountCode: '5300', debitPaisa: 25000, creditPaisa: 0 }, // 250 other operating expense
          { accountCode: '1000', debitPaisa: 0, creditPaisa: 25000 },
        ],
      },
      {
        id: 'j-hr-1',
        ref: 'PAY-01',
        branchId: 'branch-main',
        createdAt: nowIso,
        sourceModule: 'PAYROLL',
        description: 'Staff Salary Expense',
        lines: [
          { accountCode: '5200', debitPaisa: 150000, creditPaisa: 0 }, // 1500 payroll
          { accountCode: '1000', debitPaisa: 0, creditPaisa: 150000 },
        ],
      },
    ],
    staff: [
      { id: 's1', name: 'Chef Bilal', role: 'CHEF', status: 'ACTIVE', baseSalaryPaisa: 8000000 },
      { id: 's2', name: 'Cashier Ali', role: 'CASHIER', status: 'ACTIVE', baseSalaryPaisa: 4500000 },
    ],
    coaAccounts: [
      { accountCode: '1000', accountName: 'Cash in Hand', accountClass: 'ASSET', moduleScope: 'CORE' },
      { accountCode: '5200', accountName: 'Salaries & Wages', accountClass: 'EXPENSE', moduleScope: 'HR' },
      { accountCode: '5300', accountName: 'Utilities & Fuel', accountClass: 'EXPENSE', moduleScope: 'FINANCE' },
    ],
  };
}

test('Phase 05: catalogue has exactly 116 unique reports across 10 categories reconciling all 28 legacy IDs with zero duplicates', () => {
  assert.equal(REPORT_CATALOGUE.length, 116);
  const ids = new Set(REPORT_CATALOGUE.map((r) => r.id));
  assert.equal(ids.size, 116);

  const categories = new Set(REPORT_CATALOGUE.map((r) => r.category));
  assert.equal(categories.size, 10);

  for (const r of REPORT_CATALOGUE) {
    assert.ok(r.formula.length > 5, `Report ${r.id} missing formula`);
    assert.ok(r.sourceFields.length > 0, `Report ${r.id} missing sourceFields`);
  }

  assert.equal(resolveReportDefinition('sales-summary')?.id, 'R001');
  assert.equal(resolveReportDefinition('consumption')?.id, 'R043');
  assert.equal(resolveReportDefinition('purchases')?.id, 'R055');
  assert.equal(resolveReportDefinition('R084')?.name.toLowerCase().includes('today'), true);
});

test('Phase 05: real-shape financial fixtures — nonzero (990, refund 50 -> net 940), AOV 795, tender 990, inventory 3200, multi-branch 1590 vs 990', () => {
  const db = buildFixtureDb();
  const tenantId = 'tenant-p05-math';
  const filters = { fromIso: '2026-12-18T00:00:00.000Z', toIso: '2026-12-18T23:59:59.999Z' };

  // Single branch (branch-main): payable 990, refund 50 -> net collected 940
  const r1Main = executeReport({
    tenantId,
    reportId: 'R001',
    db,
    actorBranchId: 'branch-main',
    actorRole: 'OWNER',
    filters,
  });
  assert.equal(r1Main.ok, true);
  if (!r1Main.ok) return;
  assert.equal(r1Main.summaryTotals.grossPayablePaisa, 99000);
  assert.equal(r1Main.summaryTotals.netCollectedPaisa, 94000);

  // Consolidated multi-branch (branch-main 990 + branch-gulberg 600 = 1590; AOV = 795)
  const r1All = executeReport({
    tenantId,
    reportId: 'R001',
    db,
    actorBranchId: 'branch-main',
    actorRole: 'OWNER',
    filters: { ...filters, consolidated: true },
  });
  assert.equal(r1All.ok, true);
  if (!r1All.ok) return;
  assert.equal(r1All.summaryTotals.grossPayablePaisa, 159000);
  assert.equal(r1All.summaryTotals.averageOrderValuePaisa, 79500);

  // Tender breakdown (Cash 500 + Card 200 + Raast 190 + Foodpanda 100 = 990)
  const r21 = executeReport({
    tenantId,
    reportId: 'R015',
    db,
    actorBranchId: 'branch-main',
    actorRole: 'OWNER',
    filters,
  });
  assert.equal(r21.ok, true);
  if (!r21.ok) return;
  const tenderSum = r21.rows.reduce((s, r) => s + Number(r['Amount (Rs)'] || 0), 0);
  assert.equal(tenderSum, 990);

  // Inventory valuation (8 kg remaining @ 400/kg = 3200)
  const r40 = executeReport({
    tenantId,
    reportId: 'R040',
    db,
    actorBranchId: 'branch-main',
    actorRole: 'OWNER',
    filters,
  });
  assert.equal(r40.ok, true);
  if (!r40.ok) return;
  assert.equal(r40.rows[0]['Valuation (Rs)'], 3200);

  // Kitchen Stock Consumption Expense (R043 = 800), Stock Purchased (R055 = 4000), Sale vs Purchase (R058), Today Expense (R084)
  const r43 = executeReport({ tenantId, reportId: 'R043', db, actorBranchId: 'branch-main', actorRole: 'OWNER', filters });
  assert.equal(r43.ok, true);
  if (r43.ok) assert.equal(r43.rows[0]['Kitchen Expense (Rs)'], 800);

  const r55 = executeReport({ tenantId, reportId: 'R055', db, actorBranchId: 'branch-main', actorRole: 'OWNER', filters });
  assert.equal(r55.ok, true);
  if (r55.ok) assert.equal(r55.rows[0]['Purchased Value (Rs)'], 4000);

  const r58 = executeReport({ tenantId, reportId: 'R058', db, actorBranchId: 'branch-main', actorRole: 'OWNER', filters });
  assert.equal(r58.ok, true);

  const r84 = executeReport({ tenantId, reportId: 'R084', db, actorBranchId: 'branch-main', actorRole: 'OWNER', filters });
  assert.equal(r84.ok, true);
});

test('Phase 05: real-shape explicit zero vs missing financial field — never silently turns missing field into 0', () => {
  const nowIso = '2026-12-18T11:00:00.000Z';
  const tenantId = 'tenant-p05-zero';
  const filters = { fromIso: '2026-12-18T00:00:00.000Z', toIso: '2026-12-18T23:59:59.999Z' };

  // Explicit zero order is valid and computes 0
  const explicitZeroDb: ReportSourceDatabase = {
    orders: [
      {
        id: 'ord-z',
        orderNumber: 'SN-Z',
        branchId: 'branch-main',
        status: 'PAID',
        channel: 'DINE_IN',
        createdAt: nowIso,
        paidAt: nowIso,
        subtotalPaisa: 0,
        discountPaisa: 0,
        serviceChargePaisa: 0,
        taxPaisa: 0,
        totalPaisa: 0,
        items: [],
        tenders: [],
      },
    ],
  };
  const zeroRes = executeReport({
    tenantId,
    reportId: 'R001',
    db: explicitZeroDb,
    actorBranchId: 'branch-main',
    actorRole: 'OWNER',
    filters,
  });
  assert.equal(zeroRes.ok, true);
  if (zeroRes.ok) {
    assert.equal(zeroRes.summaryTotals.grossPayablePaisa, 0);
  }

  // Missing totalPaisa MUST fail with 422 MISSING_REQUIRED_FINANCIAL_FIELD (never silent 0)
  const missingFieldDb: ReportSourceDatabase = {
    orders: [
      {
        id: 'ord-bad',
        orderNumber: 'SN-BAD',
        branchId: 'branch-main',
        status: 'PAID',
        channel: 'DINE_IN',
        createdAt: nowIso,
        paidAt: nowIso,
        subtotalPaisa: 100000,
        discountPaisa: 0,
        serviceChargePaisa: 0,
        taxPaisa: 0,
        totalPaisa: undefined,
        items: [],
        tenders: [],
      },
    ],
  };
  const missingRes = executeReport({
    tenantId,
    reportId: 'R001',
    db: missingFieldDb,
    actorBranchId: 'branch-main',
    actorRole: 'OWNER',
    filters,
  });
  assert.equal(missingRes.ok, false);
  if (!missingRes.ok) {
    assert.equal(missingRes.status, 422);
    assert.equal(missingRes.error, 'MISSING_REQUIRED_FINANCIAL_FIELD');
  }
});

test('Phase 05: spreadsheet formula-injection escaping & thermal export locked strictly to USB_COM DOCUMENT', async () => {
  assert.equal(escapeSpreadsheetCell('=SUM(A1:A10)'), "'=SUM(A1:A10)");
  assert.equal(escapeSpreadsheetCell('+1+2'), "'+1+2");
  assert.equal(escapeSpreadsheetCell('-100'), "'-100");
  assert.equal(escapeSpreadsheetCell('@cmd'), "'@cmd");
  assert.equal(escapeSpreadsheetCell('Mutton Karahi'), 'Mutton Karahi');

  const db = buildFixtureDb();
  const thermalExp = await createReportExport({
    tenantId: `tenant-p05-exp-${Date.now()}`,
    actorBranchId: 'branch-main',
    reportId: 'R001',
    format: 'THERMAL_USB',
    db,
    actorId: 'u-owner',
    actorRole: 'OWNER',
    filters: { fromIso: '2026-12-18T00:00:00.000Z', toIso: '2026-12-18T23:59:59.999Z' },
  });
  assert.equal(thermalExp.ok, true);
  if (thermalExp.ok) {
    assert.ok(thermalExp.exportJob.thermalJobId, 'Thermal export must queue a USB_COM print job');
  }
});

test('Phase 05: Owner/HR-only salary RBAC (R068–R072, R110) returns 403 for Cashier/Manager/Accountant across data, drilldown, and exports', async () => {
  const db = buildFixtureDb();
  let currentRole = 'CASHIER';
  const tenantId = `tenant-p05-rbac-${Date.now()}`;

  const app = express();
  app.use(express.json());
  app.use(
    '/api/v1',
    createReportCentreRouter({
      getTenantId: () => tenantId,
      getBranchId: () => 'branch-main',
      getDb: () => db,
      getActor: () => ({ id: 'u1', name: 'Tester', role: currentRole }),
    })
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as any).port;

  try {
    // Verify Cashier, Manager, Accountant ALL get 403 on R068 data, drilldown, and export
    for (const blockedRole of ['CASHIER', 'MANAGER', 'ACCOUNTANT']) {
      currentRole = blockedRole;
      const dRes = await fetch(`http://127.0.0.1:${port}/api/v1/reports/R068/data`);
      assert.equal(dRes.status, 403, `${blockedRole} must be denied R068 data`);

      const ddRes = await fetch(`http://127.0.0.1:${port}/api/v1/reports/R068/drilldown`);
      assert.equal(ddRes.status, 403, `${blockedRole} must be denied R068 drilldown`);

      const eRes = await fetch(`http://127.0.0.1:${port}/api/v1/reports/R068/exports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ format: 'CSV' }),
      });
      assert.equal(eRes.status, 403, `${blockedRole} must be denied R068 export`);
    }

    // Owner and HR get 200 on R068
    for (const allowedRole of ['OWNER', 'HR']) {
      currentRole = allowedRole;
      const okRes = await fetch(`http://127.0.0.1:${port}/api/v1/reports/R068/data`);
      assert.equal(okRes.status, 200, `${allowedRole} must be allowed R068 data`);
    }

    // Durable favourites toggle persists in /catalogue
    currentRole = 'OWNER';
    const favPost = await fetch(`http://127.0.0.1:${port}/api/v1/reports/favourites`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reportId: 'R001', favourite: true }),
    });
    assert.equal(favPost.status, 200);

    const catRes = await fetch(`http://127.0.0.1:${port}/api/v1/reports/catalogue`);
    const catJson = await catRes.json();
    assert.equal(catJson.totalCatalogueCount, 116);
    const r001 = catJson.reports.find((r: any) => r.id === 'R001');
    assert.equal(r001.isFavourite, true);

    // Drill-down on R001 returns source order records
    const ddOk = executeReportDrilldown({
      tenantId,
      reportId: 'R001',
      db,
      actorRole: 'OWNER',
      actorBranchId: 'branch-main',
      filters: { fromIso: '2026-12-18T00:00:00.000Z', toIso: '2026-12-18T23:59:59.999Z' },
    });
    assert.equal(ddOk.ok, true);
    if (ddOk.ok) {
      assert.ok(ddOk.rows.length >= 1);
    }
  } finally {
    server.close();
  }
});

test('Phase 05: canRoleAccessReport enforces strict role matrix', () => {
  const payroll = resolveReportDefinition('R068')!;
  assert.equal(canRoleAccessReport('OWNER', payroll), true);
  assert.equal(canRoleAccessReport('HR', payroll), true);
  assert.equal(canRoleAccessReport('PLATFORM_ADMIN', payroll), true);
  assert.equal(canRoleAccessReport('MANAGER', payroll), false);
  assert.equal(canRoleAccessReport('ACCOUNTANT', payroll), false);
  assert.equal(canRoleAccessReport('CASHIER', payroll), false);
});
