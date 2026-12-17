import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { createInitialDatabase, type RektrsDatabase } from '../server/seed.ts';
import {
  buildExcelWorkbookBuffer,
  TEMPLATE_CATALOG,
} from '../server/services/excel-template-builder.ts';
import { buildDefaultWarehouses } from '../server/services/warehouse-erp.ts';
import {
  commitValidatedImport,
  validateWorkbookBuffer,
} from '../server/routes/bulk-import.ts';
import {
  buildEscPosStockTransferChallan,
  buildPrintTemplatePreviews,
} from '../src/lib/hardware-hub.ts';
import {
  buildStockTransferA4Document,
  buildStockTransferChallanParams,
  printStockTransferA4,
  resolveWarehouseLabel,
} from '../src/utils/transferPrint.ts';
import type { JournalEntry, WarehouseTransferOrder } from '../src/types/rektrs.ts';

function makeHelpers(db: RektrsDatabase) {
  const addBalancedJournal = (
    ref: string,
    sourceModule: string,
    description: string,
    lines: JournalEntry['lines']
  ): JournalEntry => {
    const entry: JournalEntry = {
      id: `jrn-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      ref, sourceModule, description, lines, balanced: true,
      createdAt: new Date().toISOString(),
    };
    db.journals.unshift(entry);
    return entry;
  };
  const addAudit = (actor: string, role: string, action: string, detail: string) => {
    db.auditLogs.unshift({
      id: `aud-${Date.now()}`, actor, role, action, detail,
      severity: 'INFO', timestamp: new Date().toISOString(),
    });
  };
  return { addBalancedJournal, addAudit };
}

function commit(db: RektrsDatabase, validated: Awaited<ReturnType<typeof validateWorkbookBuffer>>) {
  return commitValidatedImport({
    validated, db,
    duplicateStrategy: 'UPSERT',
    postAccountingJournals: true,
    actorName: 'Owner', actorRole: 'OWNER',
    ...makeHelpers(db),
  });
}

const HEADERS = [
  'transfer_ref', 'transfer_kind', 'from_warehouse_code', 'to_warehouse_code',
  'ingredient_picker', 'requested_qty', 'unit', 'issued_qty', 'received_qty',
  'unit_cost_pkr', 'line_value_pkr', 'status', 'requested_by',
];

async function sheetBuffer(rows: Array<Array<string | number>>): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('17_Stock_Transfers');
  ws.addRow(HEADERS);
  rows.forEach((r) => ws.addRow(r));
  return Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}

function seedTransfer(db: RektrsDatabase, overrides: Partial<WarehouseTransferOrder> = {}): WarehouseTransferOrder {
  db.warehouses = buildDefaultWarehouses();
  const transfer: WarehouseTransferOrder = {
    id: 'trf-seed-1',
    transferNo: 'SIN-2001',
    fromWarehouseId: 'wh-main',
    toWarehouseId: 'wh-kitchen',
    kind: 'KITCHEN_REQUISITION',
    status: 'REQUESTED',
    lines: [
      {
        ingredientId: db.ingredients[0].id, ingredientName: db.ingredients[0].name,
        unit: db.ingredients[0].unit, requestedQty: 7.5, issuedQty: 0, receivedQty: 0,
        unitCostPaisa: db.ingredients[0].avgCostPaisa,
      },
      {
        ingredientId: db.ingredients[4].id, ingredientName: db.ingredients[4].name,
        unit: db.ingredients[4].unit, requestedQty: 3, issuedQty: 0, receivedQty: 0,
        unitCostPaisa: db.ingredients[4].avgCostPaisa,
      },
    ],
    totalValuePaisa: 0,
    transitVariancePaisa: 0,
    requestedBy: 'Kitchen Chef',
    createdAt: new Date().toISOString(),
    ...overrides,
  };
  transfer.totalValuePaisa = transfer.lines.reduce(
    (s, l) => s + Math.round(l.requestedQty * l.unitCostPaisa), 0
  );
  db.warehouseTransfers = [transfer];
  return transfer;
}

describe('Stock Transfers Excel (17_Stock_Transfers) + Challan Print', () => {
  it('catalog + builder: sample/blank/export_live sheet with dropdowns, formula and flattened lines', async () => {
    const meta = TEMPLATE_CATALOG.find((t) => t.key === 'stock_transfers');
    assert.ok(meta, 'stock_transfers must be in the template catalog');
    assert.equal(meta.sheetName, '17_Stock_Transfers');
    assert.equal(TEMPLATE_CATALOG.length, 18, 'sheet count text (18) must match the catalog');

    const db = createInitialDatabase();
    seedTransfer(db);

    for (const mode of ['sample', 'blank', 'export_live'] as const) {
      const { buffer } = await buildExcelWorkbookBuffer({ key: 'stock_transfers', mode, db, tenantSlug: 'rektrs' });
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buffer as unknown as ArrayBuffer);
      const ws = wb.getWorksheet('17_Stock_Transfers');
      assert.ok(ws, `17_Stock_Transfers missing in ${mode}`);
      assert.equal(String(ws.getCell('A1').value), 'transfer_ref');
      assert.equal(String(ws.getCell('C1').value), 'from_warehouse_code');
      assert.equal(ws.getCell('B2').dataValidation?.type, 'list', 'transfer_kind dropdown');
      assert.equal(ws.getCell('C2').dataValidation?.type, 'list', 'warehouse code dropdown');
      assert.equal(ws.getCell('L2').dataValidation?.type, 'list', 'status dropdown');
      const k2 = ws.getCell('K2').value as ExcelJS.CellFormulaValue;
      assert.ok(k2 && typeof k2 === 'object' && 'formula' in k2, 'line_value_pkr must be a formula');
      if (mode === 'sample') {
        assert.equal(String(ws.getCell('A2').value), 'TRF-SAMPLE-001');
        assert.equal(String(ws.getCell('A3').value), 'TRF-SAMPLE-001', 'lines grouped by transfer_ref');
        assert.equal(String(ws.getCell('C2').value), 'WH-MAIN');
        assert.equal(String(ws.getCell('D2').value), 'WH-KITCHEN');
      }
      if (mode === 'blank') {
        assert.ok(!ws.getCell('A2').value, 'blank template must have no data rows');
      }
      if (mode === 'export_live') {
        // One row per line, transfer header repeated (flattened).
        assert.equal(String(ws.getCell('A2').value), 'SIN-2001');
        assert.equal(String(ws.getCell('A3').value), 'SIN-2001');
        assert.equal(String(ws.getCell('C2').value), 'WH-MAIN', 'warehouse exported as code, not id');
        assert.equal(String(ws.getCell('D2').value), 'WH-KITCHEN');
        assert.equal(Number(ws.getCell('F2').value), 7.5);
        assert.equal(String(ws.getCell('L2').value), 'REQUESTED');
      }
    }

    const master = await buildExcelWorkbookBuffer({ key: 'master_all', mode: 'sample', db, tenantSlug: 'rektrs' });
    const wbMaster = new ExcelJS.Workbook();
    await wbMaster.xlsx.load(master.buffer as unknown as ArrayBuffer);
    assert.ok(wbMaster.getWorksheet('17_Stock_Transfers'), 'master workbook must include the transfer sheet');
  });

  it('sample import creates REQUESTED transfers grouped by transfer_ref and is idempotent on re-import', async () => {
    const db = createInitialDatabase();
    const { buffer, filename } = await buildExcelWorkbookBuffer({
      key: 'stock_transfers', mode: 'sample', db, tenantSlug: 'rektrs',
    });

    const val1 = await validateWorkbookBuffer({ buffer, fileName: filename, tenantId: 'rektrs', db });
    assert.equal(val1.canCommit, true, `sample must validate: ${JSON.stringify(val1.errors)}`);
    const summary = val1.sheets.find((s) => s.key === 'stock_transfers');
    assert.ok(summary);
    assert.equal(summary.totalRows, 3);
    assert.equal(summary.insertCount, 3);
    assert.equal(summary.updateCount, 0);

    const journalsBefore = db.journals.length;
    const batch1 = commit(db, val1);
    assert.equal(batch1.rowsInserted, 3);
    assert.equal(db.journals.length, journalsBefore, 'REQUESTED import moves no stock and posts no journal');

    const transfers = db.warehouseTransfers || [];
    assert.equal(transfers.length, 2);
    const first = transfers.find((t) => t.transferNo === 'TRF-SAMPLE-001')!;
    assert.equal(first.status, 'REQUESTED');
    assert.equal(first.fromWarehouseId, 'wh-main');
    assert.equal(first.toWarehouseId, 'wh-kitchen');
    assert.equal(first.lines.length, 2);
    assert.ok(first.lines.every((l) => l.issuedQty === 0 && l.receivedQty === 0));
    assert.equal(first.totalValuePaisa, 10 * 78000 + 5 * 14000);
    assert.equal(first.requestedBy, 'Storekeeper');
    const second = transfers.find((t) => t.transferNo === 'TRF-SAMPLE-002')!;
    assert.equal(second.kind, 'INTER_BRANCH');
    assert.equal(second.toWarehouseId, 'wh-barbecue');

    // Re-import the same file: existing transfer_refs skip, nothing duplicates or changes.
    const val2 = await validateWorkbookBuffer({ buffer, fileName: filename, tenantId: 'rektrs', db });
    assert.equal(val2.canCommit, true);
    assert.equal(val2.sheets.find((s) => s.key === 'stock_transfers')?.updateCount, 3);
    const batch2 = commit(db, val2);
    assert.equal(batch2.rowsInserted, 0);
    assert.equal(batch2.rowsSkipped, 3);
    assert.equal((db.warehouseTransfers || []).length, 2);
  });

  it('export_live round-trip: REQUESTED transfer imports into a fresh tenant; issued transfer only skips where it exists', async () => {
    const db1 = createInitialDatabase();
    const original = seedTransfer(db1);
    const { buffer, filename } = await buildExcelWorkbookBuffer({
      key: 'stock_transfers', mode: 'export_live', db: db1, tenantSlug: 'rektrs',
    });

    const db2 = createInitialDatabase();
    const val = await validateWorkbookBuffer({ buffer, fileName: filename, tenantId: 'rektrs', db: db2 });
    assert.equal(val.canCommit, true, `round-trip must validate: ${JSON.stringify(val.errors)}`);
    commit(db2, val);
    const imported = (db2.warehouseTransfers || []).find((t) => t.transferNo === 'SIN-2001')!;
    assert.ok(imported);
    assert.equal(imported.status, 'REQUESTED');
    assert.equal(imported.fromWarehouseId, 'wh-main');
    assert.equal(imported.toWarehouseId, 'wh-kitchen');
    assert.equal(imported.lines.length, 2);
    assert.equal(imported.lines[0].requestedQty, 7.5);
    assert.equal(imported.totalValuePaisa, original.totalValuePaisa);
    assert.equal(imported.requestedBy, 'Kitchen Chef');

    // An ISSUED_IN_TRANSIT export re-imported where it already exists is a
    // clean skip (never overwritten); into a fresh tenant it is rejected,
    // because import creates REQUESTED transfers only.
    const db3 = createInitialDatabase();
    const issued = seedTransfer(db3, { status: 'ISSUED_IN_TRANSIT', issuedBy: 'Storekeeper' });
    issued.lines.forEach((l) => { l.issuedQty = l.requestedQty; });
    const issuedExport = await buildExcelWorkbookBuffer({
      key: 'stock_transfers', mode: 'export_live', db: db3, tenantSlug: 'rektrs',
    });
    const valSame = await validateWorkbookBuffer({
      buffer: issuedExport.buffer, fileName: issuedExport.filename, tenantId: 'rektrs', db: db3,
    });
    assert.equal(valSame.canCommit, true, `existing issued transfer must skip cleanly: ${JSON.stringify(valSame.errors)}`);
    const batchSame = commit(db3, valSame);
    assert.equal(batchSame.rowsSkipped, 2);
    assert.equal(db3.warehouseTransfers![0].status, 'ISSUED_IN_TRANSIT', 'existing transfer untouched');

    const db4 = createInitialDatabase();
    const valFresh = await validateWorkbookBuffer({
      buffer: issuedExport.buffer, fileName: issuedExport.filename, tenantId: 'rektrs', db: db4,
    });
    assert.equal(valFresh.canCommit, false);
    assert.ok(valFresh.errors.some((e) => e.message.includes('Only REQUESTED transfers can be imported')));
  });

  it('validation rejects unknown warehouse/ingredient, same warehouse, qty<=0, duplicate line, inconsistent header, bad kind, issued qty', async () => {
    const db = createInitialDatabase();
    const base = ['TRF-1', 'KITCHEN_REQUISITION', 'WH-MAIN', 'WH-KITCHEN', 'ING-001 | Chicken (kg)', 5, 'kg', 0, 0, 780, '', 'REQUESTED', 'Chef'];
    const cases: Array<{ rows: Array<Array<string | number>>; fragment: string }> = [
      { rows: [[...base.slice(0, 2), 'WH-NOPE', ...base.slice(3)]], fragment: 'WH-NOPE' },
      { rows: [[...base.slice(0, 3), 'WH-MAIN', ...base.slice(4)]], fragment: 'must be different' },
      { rows: [[...base.slice(0, 4), 'ING-999 | Ghost (kg)', ...base.slice(5)]], fragment: 'ING-999' },
      { rows: [[...base.slice(0, 5), 0, ...base.slice(6)]], fragment: 'requested_qty must be > 0' },
      { rows: [base, base], fragment: 'Duplicate line' },
      {
        rows: [base, [...base.slice(0, 3), 'WH-BARBECUE', 'ING-005 | Oil (ltr)', ...base.slice(5)]],
        fragment: 'must share the same to_warehouse_code',
      },
      { rows: [[base[0], 'TELEPORT', ...base.slice(2)]], fragment: 'transfer_kind must be one of' },
      { rows: [[...base.slice(0, 7), 5, ...base.slice(8)]], fragment: 'issued_qty and received_qty must be blank or 0' },
      { rows: [['', ...base.slice(1)]], fragment: 'transfer_ref is required' },
    ];
    for (const c of cases) {
      const buffer = await sheetBuffer(c.rows);
      const val = await validateWorkbookBuffer({ buffer, fileName: 'transfers.xlsx', tenantId: 'rektrs', db });
      assert.equal(val.canCommit, false, `case "${c.fragment}" must not commit`);
      assert.ok(
        val.errors.some((e) => e.sheet === '17_Stock_Transfers' && e.message.includes(c.fragment)),
        `case "${c.fragment}" error missing: ${JSON.stringify(val.errors)}`
      );
    }
    assert.equal((db.warehouseTransfers || []).length, 0, 'validation never creates transfers');
  });

  it('thermal challan ESC/POS bytes, preview gallery entry and A4 document carry names, lines and total', () => {
    const db = createInitialDatabase();
    const transfer = seedTransfer(db, { status: 'ISSUED_IN_TRANSIT', issuedBy: 'Storekeeper' });
    transfer.lines[0].issuedQty = 7.5;
    const warehouses = db.warehouses!;

    assert.equal(resolveWarehouseLabel('wh-kitchen', warehouses), 'Kitchen Warehouse (WH-KITCHEN)');
    assert.equal(resolveWarehouseLabel('wh-unknown', warehouses), 'wh-unknown');

    const params = buildStockTransferChallanParams(transfer, warehouses, db.branchName);
    assert.equal(params.fromWarehouseLabel, 'Main Warehouse (WH-MAIN)');
    assert.equal(params.toWarehouseLabel, 'Kitchen Warehouse (WH-KITCHEN)');

    const { bytes, textPreview } = buildEscPosStockTransferChallan(params, '80mm', { businessName: 'Zill Bill' });
    assert.equal(bytes[0], 0x1b, 'ESC');
    assert.equal(bytes[1], 0x40, 'ESC @ initialize');
    assert.deepEqual(Array.from(bytes.slice(-4)), [0x1d, 0x56, 0x42, 0x00], 'GS V partial cut');
    for (const fragment of [
      'STOCK ISSUE NOTE', 'SIN-2001', 'Dispatched (In Transit)', 'STOCK OUT (Issued)',
      'Main Warehouse (WH-MAIN)', 'Kitchen Warehouse (WH-KITCHEN)',
      'TOTAL VALUE', 'Issued By', 'Received By',
    ]) {
      assert.ok(textPreview.includes(fragment), `challan preview missing "${fragment}"`);
    }
    assert.ok(Buffer.from(bytes).toString('utf-8').includes('SIN-2001'), 'transfer number in raw bytes');

    const narrow = buildEscPosStockTransferChallan(params, '58mm', { businessName: 'Zill Bill' });
    for (const line of narrow.textPreview.split('\n')) {
      assert.ok(line.length <= 32, `58mm line too wide (${line.length}): "${line}"`);
    }

    const previews = buildPrintTemplatePreviews({ businessName: 'Zill Bill' }, db.branchName, '80mm');
    const challanPreview = previews.find((p) => p.id === 'TRANSFER_CHALLAN');
    assert.ok(challanPreview, 'Print Centre previews must include the transfer challan');
    assert.ok(challanPreview.textPreview.includes('STOCK TRANSFER CHALLAN'));

    const doc = buildStockTransferA4Document(transfer, warehouses, db.branchName);
    assert.equal(doc.title, 'Stock Issue Note');
    assert.ok(doc.meta?.some(([k, v]) => k === 'From' && v === 'Main Warehouse (WH-MAIN)'));
    assert.ok(doc.meta?.some(([k, v]) => k === 'To' && v === 'Kitchen Warehouse (WH-KITCHEN)'));
    assert.equal(doc.rows.length, 2);
    assert.ok(doc.totals?.[0][1].includes('Rs'));
    assert.equal(printStockTransferA4(transfer, warehouses, db.branchName), false, 'no browser in tests');
  });

  it('UI wiring: console print buttons + resolved names, Enterprise ISSUED_IN_TRANSIT fix, sheet count text, direct thermal job kind', () => {
    const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf-8');

    const console_ = read('src/components/WarehouseErpConsole.tsx');
    assert.ok(console_.includes('Print A4') && console_.includes('Print Thermal'));
    assert.ok(console_.includes('resolveWarehouseLabel(trf.fromWarehouseId'));
    assert.ok(!console_.includes('{trf.fromWarehouseId} →'), 'raw warehouse ids must not render');

    const enterprise = read('src/components/EnterpriseSuiteHubView.tsx');
    assert.ok(enterprise.includes("t.status === 'ISSUED_IN_TRANSIT'"), 'receive button must use the real status');
    assert.ok(!enterprise.includes("t.status === 'IN_TRANSIT'"), 'stale IN_TRANSIT status check must be gone');
    assert.ok(enterprise.includes('printStockTransferA4') && enterprise.includes('printStockTransferThermal'));

    const hub = read('src/components/DataImportHubView.tsx');
    assert.ok(hub.includes('All 18 Sheets') && hub.includes('MASTER 18-SHEET WORKBOOK'));
    assert.ok(!hub.includes('15 PRD') && !hub.includes('15-SHEET'));

    const hardware = read('src/lib/hardware-hub.ts');
    assert.ok(hardware.includes("'TRANSFER_CHALLAN'"), 'job kind TRANSFER_CHALLAN');
    const methodStart = hardware.indexOf('public async printStockTransferChallan');
    assert.ok(methodStart > 0);
    const method = hardware.slice(methodStart, hardware.indexOf('public async kickCashDrawer', methodStart));
    assert.ok(method.includes('transmitRawEscPos'), 'thermal challan prints direct');
    assert.ok(!method.includes('printHtmlViaIframe') && !method.includes('window.print'), 'no print dialog');
  });
});
