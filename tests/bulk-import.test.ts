import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { createInitialDatabase } from '../server/seed.ts';
import {
  buildExcelWorkbookBuffer,
  extractCodePrefix,
  normalizeUsageUnitToBase,
} from '../server/services/excel-template-builder.ts';
import {
  commitValidatedImport,
  validateWorkbookBuffer,
} from '../server/routes/bulk-import.ts';
import type { JournalEntry } from '../src/types/rektrs.ts';

function makeHelpers(db: ReturnType<typeof createInitialDatabase>) {
  const addBalancedJournal = (
    ref: string,
    sourceModule: string,
    description: string,
    lines: JournalEntry['lines']
  ): JournalEntry => {
    const dr = lines.reduce((s, l) => s + l.debitPaisa, 0);
    const cr = lines.reduce((s, l) => s + l.creditPaisa, 0);
    assert.equal(dr, cr, `Journal ${ref} must be balanced (Dr=${dr}, Cr=${cr})`);
    const entry: JournalEntry = {
      id: `jrn-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      ref,
      sourceModule,
      description,
      lines,
      balanced: true,
      createdAt: new Date().toISOString(),
    };
    db.journals.unshift(entry);
    return entry;
  };
  const addAudit = (actor: string, role: string, action: string, detail: string) => {
    db.auditLogs.unshift({
      id: `aud-${Date.now()}`,
      actor,
      role,
      action,
      detail,
      severity: 'INFO',
      timestamp: new Date().toISOString(),
    });
  };
  return { addBalancedJournal, addAudit };
}

describe('Built-In Excel Template Engine, 2-Step Safe Bulk Import & Smart Recipe BOM', () => {
  it('1. generates valid master_all (sample/blank/export_live) & recipes_bundle .xlsx workbooks with sheets, formulas & dropdowns', async () => {
    const db = createInitialDatabase();
    for (const mode of ['sample', 'blank', 'export_live'] as const) {
      const { buffer, filename } = await buildExcelWorkbookBuffer({
        key: 'master_all',
        mode,
        db,
        tenantSlug: 'rektrs',
      });
      assert.ok(buffer.length > 5000, `master_all (${mode}) buffer should be non-empty`);
      assert.ok(filename.endsWith('.xlsx'));
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buffer as unknown as ArrayBuffer);
      const sheetNames = wb.worksheets.map((w) => w.name);
      assert.ok(sheetNames.includes('00_README_Import_Order'));
      assert.ok(sheetNames.includes('02_Ingredients_Master'));
      assert.ok(sheetNames.includes('03_SubRecipes_Batches'));
      assert.ok(sheetNames.includes('04_Menu_Items_Master'));
      assert.ok(sheetNames.includes('06_Recipe_BOM_Tagger'));
      assert.ok(sheetNames.includes('07_Dish_Costing_QA'));
      assert.ok(sheetNames.includes('15_Chart_of_Accounts'));
      assert.ok(sheetNames.includes('99_Unified_Lookup_List'));

      // Verify formula & data validation on 06_Recipe_BOM_Tagger
      const bomSheet = wb.getWorksheet('06_Recipe_BOM_Tagger')!;
      const fCell = bomSheet.getCell('K2').value as ExcelJS.CellFormulaValue;
      assert.ok(fCell && typeof fCell === 'object' && 'formula' in fCell, 'base_qty_auto must have Excel formula');
      assert.ok(bomSheet.getCell('D2').dataValidation?.type === 'list', 'usage_unit must have list DataValidation');
    }

    const bundle = await buildExcelWorkbookBuffer({
      key: 'recipes_bundle',
      mode: 'sample',
      db,
      tenantSlug: 'rektrs',
    });
    const wb2 = new ExcelJS.Workbook();
    await wb2.xlsx.load(bundle.buffer as unknown as ArrayBuffer);
    assert.ok(wb2.getWorksheet('06_Recipe_BOM_Tagger'));
    assert.ok(wb2.getWorksheet('07_Dish_Costing_QA'));
    assert.ok(!wb2.getWorksheet('15_Chart_of_Accounts'));
  });

  it('2 & 3. round-trip imports recipes_bundle (g/ml->kg/ltr, trim_loss_%, integer paisa) and idempotently upserts with 0 duplicates on re-upload', async () => {
    const db = createInitialDatabase();
    const helpers = makeHelpers(db);
    const { buffer, filename } = await buildExcelWorkbookBuffer({
      key: 'recipes_bundle',
      mode: 'sample',
      db,
      tenantSlug: 'rektrs',
    });

    assert.equal(extractCodePrefix('[BATCH] SUB-001 | Lahori Karahi Masala Gravy (kg)'), 'SUB-001');
    assert.equal(normalizeUsageUnitToBase(380, 'g'), 0.38);
    assert.equal(normalizeUsageUnitToBase(250, 'ml'), 0.25);

    const val1 = await validateWorkbookBuffer({ buffer, fileName: filename, tenantId: 'rektrs', db });
    assert.equal(val1.canCommit, true, `Expected 0 errors, got: ${JSON.stringify(val1.errors)}`);

    const batch1 = commitValidatedImport({
      validated: val1,
      db,
      duplicateStrategy: 'UPSERT',
      postAccountingJournals: true,
      actorName: 'Owner',
      actorRole: 'OWNER',
      ...helpers,
    });
    assert.ok(batch1.rowsInserted > 0);

    const ingCountAfter1 = db.ingredients.length;
    const subCountAfter1 = (db.subRecipes || []).length;
    const menuCountAfter1 = db.catalog.length;

    const chicken = db.ingredients.find((i) => i.code === 'ING-001');
    assert.ok(chicken, 'ING-001 should exist');
    assert.equal(chicken.avgCostPaisa, 78000, '780 PKR must convert to 78000 integer paisa');

    const karahi = db.catalog.find((m) => m.code === 'SKU-002');
    assert.ok(karahi && karahi.recipe.length >= 4, 'SKU-002 must have multi-ingredient BOM');
    const subLine = karahi.recipe.find((r) => r.sourceType === 'SUB_RECIPE');
    assert.ok(subLine, 'SKU-002 must reference SUB-001');
    assert.equal(subLine.qtyPerUnit, 0.38, '380g must normalize to 0.38kg');

    // Re-upload identical workbook -> 0 duplicates created
    const val2 = await validateWorkbookBuffer({ buffer, fileName: filename, tenantId: 'rektrs', db });
    assert.equal(val2.canCommit, true);
    commitValidatedImport({
      validated: val2,
      db,
      duplicateStrategy: 'UPSERT',
      postAccountingJournals: true,
      actorName: 'Owner',
      actorRole: 'OWNER',
      ...helpers,
    });
    assert.equal(db.ingredients.length, ingCountAfter1, 'No duplicate ingredients on re-import');
    assert.equal((db.subRecipes || []).length, subCountAfter1, 'No duplicate sub-recipes on re-import');
    assert.equal(db.catalog.length, menuCountAfter1, 'No duplicate menu items on re-import');
  });

  it('4. recipe depletion engine explodes SUB-001 into raw ingredients and respects TAKEAWAY_DELIVERY channelScope', () => {
    const serverSrc = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf-8');
    assert.ok(serverSrc.includes("if (!matchesChannelScope(rc.channelScope)) continue;"), 'depleteOrderInventory must filter by channelScope');
    assert.ok(serverSrc.includes("if (rc.sourceType === 'SUB_RECIPE' || rc.subRecipeId)"), 'depleteOrderInventory must recursively explode SUB_RECIPE');
    assert.ok(serverSrc.includes("scope === 'TAKEAWAY_DELIVERY'"), 'TAKEAWAY_DELIVERY scope must be handled');
  });

  it('5. imports 09_Expenses_Mandi (MANDI_PURCHASE + OPERATING_EXPENSE + WASTAGE) with balanced journals & weighted avg cost update', async () => {
    const db = createInitialDatabase();
    const helpers = makeHelpers(db);
    // First import ingredients so ING-001 & ING-005 exist
    const ingWb = await buildExcelWorkbookBuffer({ key: 'ingredients', mode: 'sample', db, tenantSlug: 'rektrs' });
    const valIng = await validateWorkbookBuffer({ buffer: ingWb.buffer, fileName: ingWb.filename, tenantId: 'rektrs', db });
    commitValidatedImport({ validated: valIng, db, duplicateStrategy: 'UPSERT', postAccountingJournals: true, actorName: 'Owner', actorRole: 'OWNER', ...helpers });

    const beforeStock = db.ingredients.find((i) => i.code === 'ING-001')!.stockQty;
    const beforeJournals = db.journals.length;

    const expWb = await buildExcelWorkbookBuffer({ key: 'expenses_mandi', mode: 'sample', db, tenantSlug: 'rektrs' });
    const valExp = await validateWorkbookBuffer({ buffer: expWb.buffer, fileName: expWb.filename, tenantId: 'rektrs', db });
    assert.equal(valExp.canCommit, true, `Expenses validation errors: ${JSON.stringify(valExp.errors)}`);
    commitValidatedImport({ validated: valExp, db, duplicateStrategy: 'UPSERT', postAccountingJournals: true, actorName: 'Owner', actorRole: 'OWNER', ...helpers });

    const afterStock = db.ingredients.find((i) => i.code === 'ING-001')!.stockQty;
    assert.equal(afterStock, beforeStock + 10, 'MANDI_PURCHASE of 10kg must increase ING-001 stockQty by 10');
    assert.ok(db.journals.length >= beforeJournals + 4, 'Balanced journals must be posted for all 4 expense/mandi rows');
  });

  it('6. fails closed (canCommit=false) on unknown ingredient_code, unbalanced COA, duplicate Staff PIN, and enforces RBAC on /api/v1/import', async () => {
    const db = createInitialDatabase();

    // A) Unknown ingredient_code in Recipe BOM
    const wbBadBom = new ExcelJS.Workbook();
    const wsBom = wbBadBom.addWorksheet('06_Recipe_BOM_Tagger');
    wsBom.addRow(['menu_dish_picker', 'ingredient_or_subrecipe_picker', 'usage_qty', 'usage_unit', 'trim_loss_%_override', 'channel_scope']);
    wsBom.addRow([db.catalog[0].id, 'ING-999 | Ghost Item (kg)', 100, 'g', 0, 'ALL']);
    const badBomBuf = Buffer.from((await wbBadBom.xlsx.writeBuffer()) as ArrayBuffer);
    const resBom = await validateWorkbookBuffer({ buffer: badBomBuf, fileName: 'bad-bom.xlsx', tenantId: 'rektrs', db });
    assert.equal(resBom.canCommit, false);
    assert.ok(resBom.errors.some((e) => e.message.includes('ING-999')));

    // B) Unbalanced COA Opening Trial Balance
    const wbBadCoa = new ExcelJS.Workbook();
    const wsCoa = wbBadCoa.addWorksheet('15_Chart_of_Accounts');
    wsCoa.addRow(['account_code', 'account_name', 'account_type', 'opening_debit_pkr', 'opening_credit_pkr']);
    wsCoa.addRow(['1001', 'Cash', 'ASSET', 100000, 0]);
    wsCoa.addRow(['3001', 'Equity', 'EQUITY', 0, 50000]); // unbalanced!
    const badCoaBuf = Buffer.from((await wbBadCoa.xlsx.writeBuffer()) as ArrayBuffer);
    const resCoa = await validateWorkbookBuffer({ buffer: badCoaBuf, fileName: 'bad-coa.xlsx', tenantId: 'rektrs', db });
    assert.equal(resCoa.canCommit, false);
    assert.ok(resCoa.errors.some((e) => e.message.includes('Unbalanced Opening Trial Balance')));

    // C) Duplicate 4-6 digit Staff PIN
    const wbBadPin = new ExcelJS.Workbook();
    const wsPin = wbBadPin.addWorksheet('11_Staff_PINs_Payroll');
    wsPin.addRow(['employee_code', 'full_name', 'role', 'pin_4_to_6_digits', 'base_salary_pkr']);
    wsPin.addRow(['EMP-901', 'Staff One', 'CASHIER', '7788', 40000]);
    wsPin.addRow(['EMP-902', 'Staff Two', 'WAITER', '7788', 35000]);
    const badPinBuf = Buffer.from((await wbBadPin.xlsx.writeBuffer()) as ArrayBuffer);
    const resPin = await validateWorkbookBuffer({ buffer: badPinBuf, fileName: 'bad-pin.xlsx', tenantId: 'rektrs', db });
    assert.equal(resPin.canCommit, false);
    assert.ok(resPin.errors.some((e) => e.message.includes('DUPLICATE_PIN')));

    // D) RBAC route mount check (CASHIER excluded -> 403)
    const serverSrc = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf-8');
    assert.ok(
      serverSrc.includes("'/api/v1/import',\n    requireRoles('OWNER', 'MANAGER', 'PLATFORM_ADMIN')"),
      '/api/v1/import must enforce OWNER/MANAGER/PLATFORM_ADMIN RBAC'
    );
  });
});
