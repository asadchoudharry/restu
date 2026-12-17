import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import ExcelJS from 'exceljs';
import type { RektrsDatabase } from '../seed.ts';
import type {
  ImportBatchRecord,
  JournalEntry,
  MenuItem,
  RecipeChannelScope,
  RecipeComponent,
  RecipeUsageUnit,
  SubRecipeBatch,
  UserRole,
  WarehouseTransferOrder,
} from '../../src/types/rektrs.ts';
import { buildDefaultWarehouses } from '../services/warehouse-erp.ts';
import { hashStaffPin, verifyStaffPin } from '../../src/middleware/auth.ts';
import {
  buildErrorReportBuffer,
  buildExcelWorkbookBuffer,
  computeSubRecipeUnitCostPaisa,
  extractCodePrefix,
  normalizeUsageUnitToBase,
  TEMPLATE_CATALOG,
  type DownloadMode,
} from '../services/excel-template-builder.ts';
import { addMenuSectionIfMissing, ensureMenuSections, normalizeSectionName, sectionId } from '../../src/lib/menu-sections.ts';

export interface ValidationIssue {
  sheet: string;
  row: number;
  column: string;
  value: string;
  message: string;
}

export interface SheetValidationSummary {
  key: string;
  sheetName: string;
  totalRows: number;
  insertCount: number;
  updateCount: number;
  warningCount: number;
  errorCount: number;
}

export interface ValidatedWorkbookPayload {
  validationToken: string;
  tenantId: string;
  fileName: string;
  mode: 'FULL_WORKBOOK' | 'SINGLE_SHEET';
  canCommit: boolean;
  sheets: SheetValidationSummary[];
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  previewRows: Record<string, Record<string, unknown>[]>;
  parsedSheets: Record<string, Record<string, unknown>[]>;
  expiresAt: number;
}

const VALIDATION_TTL_MS = 15 * 60 * 1000;
const validationCache = new Map<string, ValidatedWorkbookPayload>();

function pruneValidationCache(): void {
  const now = Date.now();
  for (const [k, v] of validationCache.entries()) {
    if (v.expiresAt <= now) validationCache.delete(k);
  }
}

function readCellPrimitive(cell: ExcelJS.Cell): unknown {
  const v = cell.value;
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if ('result' in v && (v as ExcelJS.CellFormulaValue).result !== undefined) {
      const r = (v as ExcelJS.CellFormulaValue).result;
      if (r && typeof r === 'object' && 'error' in r) return '';
      return r;
    }
    if ('richText' in v && Array.isArray((v as ExcelJS.CellRichTextValue).richText)) {
      return (v as ExcelJS.CellRichTextValue).richText.map((t) => t.text).join('');
    }
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if ('text' in v) return (v as { text: string }).text;
    return '';
  }
  return v;
}

function toNum(v: unknown, fallback = 0): number {
  if (v === '' || v === null || v === undefined) return fallback;
  const cleaned = String(v).replace(/,/g, '').trim();
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

function pkrToPaisa(v: unknown): number {
  return Math.round(toNum(v, 0) * 100);
}

function normalizeHeaderKey(h: string): string {
  return h.trim().toLowerCase().replace(/\s+/g, '_');
}

function parseCsvLines(csvText: string): Record<string, unknown>[] {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const splitLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };
  const headers = splitLine(lines[0]).map(normalizeHeaderKey);
  const rows: Record<string, unknown>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = splitLine(lines[i]);
    const obj: Record<string, unknown> = { __rowNumber: i + 1 };
    let nonEmpty = false;
    headers.forEach((h, idx) => {
      const val = vals[idx] ?? '';
      if (val !== '') nonEmpty = true;
      obj[h] = val;
    });
    if (nonEmpty) rows.push(obj);
  }
  return rows;
}

const SHEET_NAME_TO_KEY: Record<string, string> = Object.fromEntries(
  TEMPLATE_CATALOG.map((t) => [t.sheetName.toLowerCase(), t.key])
);

const STRICT_EXECUTION_ORDER = [
  'branches_tables',
  'ingredients',
  'sub_recipes',
  'menu_sections',
  'menu_items',
  'modifiers',
  'recipes_bom',
  'combos',
  'expenses_mandi',
  'suppliers',
  'staff_pins',
  'customers_khata',
  'corporate_khata',
  'aggregator_mappings',
  'coa',
  'delivery_zones_riders',
  'stock_transfers',
];

function findExistingIngredient(db: RektrsDatabase, codeOrId: string) {
  const norm = codeOrId.trim().toUpperCase();
  return db.ingredients.find(
    (i, idx) =>
      i.id.toUpperCase() === norm ||
      (i.code || `ING-${String(idx + 1).padStart(3, '0')}`).toUpperCase() === norm
  );
}

function findExistingMenuItem(db: RektrsDatabase, codeOrId: string) {
  const norm = codeOrId.trim().toUpperCase();
  return db.catalog.find(
    (m, idx) =>
      m.id.toUpperCase() === norm ||
      (m.code || `SKU-${String(idx + 1).padStart(3, '0')}`).toUpperCase() === norm
  );
}

function findExistingSubRecipe(db: RektrsDatabase, codeOrId: string) {
  const norm = codeOrId.trim().toUpperCase();
  return (db.subRecipes || []).find(
    (s) => s.id.toUpperCase() === norm || s.code.toUpperCase() === norm
  );
}

const TRANSFER_KINDS = ['KITCHEN_REQUISITION', 'INTER_BRANCH', 'RETURN_TO_MAIN'] as const;
const TRANSFER_STATUSES = ['REQUESTED', 'APPROVED', 'ISSUED_IN_TRANSIT', 'RECEIVED', 'CANCELLED'] as const;

/** Warehouses resolve by code (sheet contract); id/name accepted as a forgiving fallback. */
function resolveWarehouseByCode(db: RektrsDatabase, raw: unknown) {
  const norm = String(raw ?? '').trim().toUpperCase();
  if (!norm) return undefined;
  const list = db.warehouses && db.warehouses.length > 0 ? db.warehouses : buildDefaultWarehouses();
  return list.find(
    (w) => w.code.toUpperCase() === norm || w.id.toUpperCase() === norm || w.name.toUpperCase() === norm
  );
}

function findExistingTransfer(db: RektrsDatabase, transferRef: string) {
  const norm = transferRef.trim().toUpperCase();
  return (db.warehouseTransfers || []).find((t) => t.transferNo.trim().toUpperCase() === norm);
}

export async function validateWorkbookBuffer(params: {
  buffer: Buffer;
  fileName: string;
  tenantId: string;
  db: RektrsDatabase;
  csvSheetKey?: string;
}): Promise<ValidatedWorkbookPayload> {
  pruneValidationCache();
  const { buffer, fileName, tenantId, db, csvSheetKey } = params;
  const isCsv = fileName.toLowerCase().endsWith('.csv');

  const rawSheets: Record<string, Record<string, unknown>[]> = {};

  if (isCsv) {
    const key = csvSheetKey || 'ingredients';
    rawSheets[key] = parseCsvLines(buffer.toString('utf-8'));
  } else {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    wb.eachSheet((ws) => {
      const lowerName = ws.name.trim().toLowerCase();
      if (
        lowerName.startsWith('00_readme') ||
        lowerName.startsWith('07_dish_costing_qa') ||
        lowerName.startsWith('99_unified_lookup')
      ) {
        return;
      }
      const key = SHEET_NAME_TO_KEY[lowerName];
      if (!key) return;

      const headerRow = ws.getRow(1);
      const headers: string[] = [];
      headerRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        headers[colNumber] = normalizeHeaderKey(String(readCellPrimitive(cell) ?? ''));
      });

      const rows: Record<string, unknown>[] = [];
      ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        if (rowNumber === 1) return;
        const obj: Record<string, unknown> = { __rowNumber: rowNumber };
        let hasData = false;
        headers.forEach((h, colIdx) => {
          if (!h) return;
          const val = readCellPrimitive(row.getCell(colIdx));
          // Ignore formula-only blank helper rows
          if (val !== '' && val !== null && val !== undefined && val !== 0) {
            if (!['dropdown_label', 'menu_dropdown_label', 'base_qty_auto', 'line_cost_pkr', 'batch_unit_cost_pkr', 'item_code_auto', 'ing_or_sub_code_auto', 'source_type_auto', 'eff_qty_with_waste', 'unit_cost_pkr', 'line_value_pkr', 'pos_base_price_pkr', 'markup_%_auto'].includes(h)) {
              hasData = true;
            }
          }
          obj[h] = val;
        });
        // Skip COA bottom TRIAL_CHECK summary row
        if (String(obj.account_code || '').toUpperCase() === 'TRIAL_CHECK') return;
        if (hasData) rows.push(obj);
      });
      if (rows.length > 0) {
        rawSheets[key] = rows;
      }
    });
  }

  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const summaries: SheetValidationSummary[] = [];
  const previewRows: Record<string, Record<string, unknown>[]> = {};

  // Track known codes (existing DB + earlier sheets in same workbook)
  const knownIngredients = new Set<string>();
  db.ingredients.forEach((i, idx) => {
    knownIngredients.add(i.id.toUpperCase());
    knownIngredients.add((i.code || `ING-${String(idx + 1).padStart(3, '0')}`).toUpperCase());
  });
  const knownSubRecipes = new Set<string>();
  (db.subRecipes || []).forEach((s) => {
    knownSubRecipes.add(s.id.toUpperCase());
    knownSubRecipes.add(s.code.toUpperCase());
  });
  const knownMenuItems = new Set<string>();
  db.catalog.forEach((m, idx) => {
    knownMenuItems.add(m.id.toUpperCase());
    knownMenuItems.add((m.code || `SKU-${String(idx + 1).padStart(3, '0')}`).toUpperCase());
  });

  const orderedKeys = STRICT_EXECUTION_ORDER.filter((k) => rawSheets[k] && rawSheets[k].length > 0);

  for (const key of orderedKeys) {
    const meta = TEMPLATE_CATALOG.find((t) => t.key === key);
    const sheetName = meta?.sheetName || key;
    const rows = rawSheets[key];
    let insertCount = 0;
    let updateCount = 0;
    const beforeErr = errors.length;
    const beforeWarn = warnings.length;

    if (key === 'branches_tables') {
      for (const r of rows) {
        const rn = Number(r.__rowNumber || 0);
        const tableCode = String(r.table_code || '').trim();
        const seats = toNum(r.seats, 0);
        if (!tableCode) {
          errors.push({ sheet: sheetName, row: rn, column: 'table_code', value: '', message: 'table_code is required.' });
          continue;
        }
        if (seats <= 0) {
          errors.push({ sheet: sheetName, row: rn, column: 'seats', value: String(r.seats ?? ''), message: 'seats must be positive.' });
          continue;
        }
        const exists = db.tables.some((t) => t.name.toLowerCase() === tableCode.toLowerCase());
        if (exists) updateCount++;
        else insertCount++;
      }
    } else if (key === 'ingredients') {
      for (const r of rows) {
        const rn = Number(r.__rowNumber || 0);
        const code = String(r.ingredient_code || '').trim().toUpperCase();
        const name = String(r.ingredient_name || '').trim();
        const unit = String(r.base_unit || 'kg').trim().toLowerCase();
        const costPkr = toNum(r.purchase_cost_pkr, -1);
        if (!code || !name) {
          errors.push({ sheet: sheetName, row: rn, column: 'ingredient_code', value: code, message: 'ingredient_code and ingredient_name are required.' });
          continue;
        }
        if (!['kg', 'ltr', 'pcs'].includes(unit)) {
          errors.push({ sheet: sheetName, row: rn, column: 'base_unit', value: unit, message: 'base_unit must be kg, ltr, or pcs.' });
          continue;
        }
        if (costPkr < 0) {
          errors.push({ sheet: sheetName, row: rn, column: 'purchase_cost_pkr', value: String(r.purchase_cost_pkr ?? ''), message: 'purchase_cost_pkr must be >= 0.' });
          continue;
        }
        knownIngredients.add(code);
        if (findExistingIngredient(db, code)) updateCount++;
        else insertCount++;
      }
    } else if (key === 'sub_recipes') {
      const seenSubCodes = new Set<string>();
      for (const r of rows) {
        const rn = Number(r.__rowNumber || 0);
        const subCode = String(r.sub_recipe_code || '').trim().toUpperCase();
        const name = String(r.batch_name || '').trim();
        const ingCode = extractCodePrefix(r.raw_ingredient_picker || r.ingredient_code);
        const usageQty = toNum(r.usage_qty, 0);
        if (!subCode || !name) {
          errors.push({ sheet: sheetName, row: rn, column: 'sub_recipe_code', value: subCode, message: 'sub_recipe_code and batch_name are required.' });
          continue;
        }
        if (!ingCode || !knownIngredients.has(ingCode)) {
          errors.push({ sheet: sheetName, row: rn, column: 'raw_ingredient_picker', value: ingCode, message: `Ingredient code "${ingCode}" not found in Sheet 02 or database.` });
          continue;
        }
        if (usageQty <= 0) {
          errors.push({ sheet: sheetName, row: rn, column: 'usage_qty', value: String(r.usage_qty ?? ''), message: 'usage_qty must be > 0.' });
          continue;
        }
        knownSubRecipes.add(subCode);
        if (!seenSubCodes.has(subCode)) {
          seenSubCodes.add(subCode);
          if (findExistingSubRecipe(db, subCode)) updateCount++;
          else insertCount++;
        }
      }
    } else if (key === 'menu_sections') {
      const seen = new Set<string>();
      for (const r of rows) {
        const rn = Number(r.__rowNumber || 0);
        const name = normalizeSectionName(r.section_name || r.name || r.category);
        if (!name) { errors.push({ sheet: sheetName, row: rn, column: 'section_name', value: '', message: 'section_name is required.' }); continue; }
        if (seen.has(name.toLowerCase())) { errors.push({ sheet: sheetName, row: rn, column: 'section_name', value: name, message: `Duplicate menu section "${name}".` }); continue; }
        seen.add(name.toLowerCase());
        if ((db.menuSections || []).some((s) => s.name.toLowerCase() === name.toLowerCase())) updateCount++; else insertCount++;
      }
    } else if (key === 'menu_items') {
      for (const r of rows) {
        const rn = Number(r.__rowNumber || 0);
        const code = String(r.item_code || '').trim().toUpperCase();
        const name = String(r.item_name || '').trim();
        const pricePkr = toNum(r.base_price_pkr, -1);
        if (!code || !name) {
          errors.push({ sheet: sheetName, row: rn, column: 'item_code', value: code, message: 'item_code and item_name are required.' });
          continue;
        }
        if (pricePkr <= 0) {
          errors.push({ sheet: sheetName, row: rn, column: 'base_price_pkr', value: String(r.base_price_pkr ?? ''), message: 'base_price_pkr must be > 0.' });
          continue;
        }
        knownMenuItems.add(code);
        if (findExistingMenuItem(db, code)) updateCount++;
        else insertCount++;
      }
    } else if (key === 'recipes_bom') {
      const taggedDishes = new Set<string>();
      for (const r of rows) {
        const rn = Number(r.__rowNumber || 0);
        const dishCode = extractCodePrefix(r.menu_dish_picker || r.item_code_auto || r.item_code);
        const rawPicker = String(r.ingredient_or_subrecipe_picker || r.ing_or_sub_code_auto || r.ing_or_sub_code || '').trim();
        const ingOrSubCode = extractCodePrefix(rawPicker);
        const usageQty = toNum(r.usage_qty, 0);
        const usageUnit = String(r.usage_unit || 'g').trim().toLowerCase();
        const channelScope = String(r.channel_scope || 'ALL').trim().toUpperCase();

        if (!dishCode || !knownMenuItems.has(dishCode)) {
          errors.push({ sheet: sheetName, row: rn, column: 'menu_dish_picker', value: dishCode, message: `Menu item "${dishCode}" not found in Sheet 04 or database.` });
          continue;
        }
        const isSub = rawPicker.toUpperCase().includes('[BATCH]') || ingOrSubCode.startsWith('SUB-') || knownSubRecipes.has(ingOrSubCode);
        if (!ingOrSubCode || (!knownIngredients.has(ingOrSubCode) && !knownSubRecipes.has(ingOrSubCode))) {
          errors.push({ sheet: sheetName, row: rn, column: 'ing_or_sub_code', value: ingOrSubCode, message: `Ingredient or Sub-Recipe code "${ingOrSubCode}" not found in Sheet 02/03 or database.` });
          continue;
        }
        if (usageQty <= 0) {
          errors.push({ sheet: sheetName, row: rn, column: 'usage_qty', value: String(r.usage_qty ?? ''), message: 'usage_qty must be > 0.' });
          continue;
        }
        if (!['g', 'kg', 'ml', 'ltr', 'pcs'].includes(usageUnit)) {
          errors.push({ sheet: sheetName, row: rn, column: 'usage_unit', value: usageUnit, message: 'usage_unit must be g, kg, ml, ltr, or pcs.' });
          continue;
        }
        if (!['ALL', 'DINE_IN_ONLY', 'TAKEAWAY_DELIVERY', 'DELIVERY_ONLY'].includes(channelScope)) {
          errors.push({ sheet: sheetName, row: rn, column: 'channel_scope', value: channelScope, message: 'Invalid channel_scope.' });
          continue;
        }
        // Attach server-side normalized fields for commit
        r.__parsedDishCode = dishCode;
        r.__parsedIngOrSubCode = ingOrSubCode;
        r.__parsedSourceType = isSub ? 'SUB_RECIPE' : 'RAW';
        r.__parsedBaseQty = normalizeUsageUnitToBase(usageQty, usageUnit);
        taggedDishes.add(dishCode);
        const existingMenu = findExistingMenuItem(db, dishCode);
        if (existingMenu && existingMenu.recipe.length > 0) updateCount++;
        else insertCount++;
      }
      // Emit warning for menu items uploaded in Sheet 04 that have 0 BOM rows
      if (rawSheets.menu_items) {
        rawSheets.menu_items.forEach((m) => {
          const code = String(m.item_code || '').trim().toUpperCase();
          if (code && !taggedDishes.has(code)) {
            warnings.push({ sheet: '04_Menu_Items_Master', row: Number(m.__rowNumber || 0), column: 'item_code', value: code, message: `${code} has 0 tagged recipe ingredients.` });
          }
        });
      }
    } else if (key === 'expenses_mandi') {
      for (const r of rows) {
        const rn = Number(r.__rowNumber || 0);
        const dateStr = String(r.entry_date || '').trim();
        const ref = String(r.receipt_ref_no || '').trim();
        const eType = String(r.entry_type || '').trim().toUpperCase();
        const amountPkr = toNum(r.amount_pkr, 0);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
          errors.push({ sheet: sheetName, row: rn, column: 'entry_date', value: dateStr, message: 'entry_date must be YYYY-MM-DD.' });
          continue;
        }
        if (!ref) {
          errors.push({ sheet: sheetName, row: rn, column: 'receipt_ref_no', value: '', message: 'receipt_ref_no is required.' });
          continue;
        }
        if (!['OPERATING_EXPENSE', 'MANDI_PURCHASE', 'WASTAGE', 'STAFF_MEAL'].includes(eType)) {
          errors.push({ sheet: sheetName, row: rn, column: 'entry_type', value: eType, message: 'Invalid entry_type.' });
          continue;
        }
        if (amountPkr <= 0) {
          errors.push({ sheet: sheetName, row: rn, column: 'amount_pkr', value: String(r.amount_pkr ?? ''), message: 'amount_pkr must be > 0.' });
          continue;
        }
        if (eType === 'MANDI_PURCHASE') {
          const ingCode = extractCodePrefix(r.ingredient_code);
          if (!ingCode || !knownIngredients.has(ingCode)) {
            errors.push({ sheet: sheetName, row: rn, column: 'ingredient_code', value: ingCode, message: `MANDI_PURCHASE requires a valid ingredient_code ("${ingCode}" not found).` });
            continue;
          }
        }
        insertCount++;
      }
    } else if (key === 'staff_pins') {
      const seenPinsInSheet = new Set<string>();
      for (const r of rows) {
        const rn = Number(r.__rowNumber || 0);
        const empCode = String(r.employee_code || '').trim().toUpperCase();
        const fullName = String(r.full_name || '').trim();
        const role = String(r.role || 'CASHIER').trim().toUpperCase();
        const pin = String(r.pin_4_to_6_digits ?? '').trim();
        if (!empCode || !fullName) {
          errors.push({ sheet: sheetName, row: rn, column: 'employee_code', value: empCode, message: 'employee_code and full_name are required.' });
          continue;
        }
        if (!['CASHIER', 'WAITER', 'KITCHEN', 'RIDER', 'MANAGER', 'OWNER'].includes(role)) {
          errors.push({ sheet: sheetName, row: rn, column: 'role', value: role, message: 'Invalid RBAC role.' });
          continue;
        }
        if (pin) {
          if (!/^\d{4,6}$/.test(pin)) {
            errors.push({ sheet: sheetName, row: rn, column: 'pin_4_to_6_digits', value: '****', message: 'PIN must be 4 to 6 digits.' });
            continue;
          }
          if (seenPinsInSheet.has(pin)) {
            errors.push({ sheet: sheetName, row: rn, column: 'pin_4_to_6_digits', value: '****', message: 'DUPLICATE_PIN: Two staff rows share the same PIN in this upload.' });
            continue;
          }
          const dupInDb = db.staff.find(
            (s) => s.id.toUpperCase() !== empCode && s.name.toLowerCase() !== fullName.toLowerCase() && s.pinHash && verifyStaffPin(pin, s.pinHash)
          );
          if (dupInDb) {
            errors.push({ sheet: sheetName, row: rn, column: 'pin_4_to_6_digits', value: '****', message: `DUPLICATE_PIN: PIN already assigned to another staff member (${dupInDb.name}).` });
            continue;
          }
          seenPinsInSheet.add(pin);
        }
        const exists = db.staff.some((s) => s.id.toUpperCase() === empCode || s.name.toLowerCase() === fullName.toLowerCase());
        if (exists) updateCount++;
        else insertCount++;
      }
    } else if (key === 'coa') {
      let totalDebitPaisa = 0;
      let totalCreditPaisa = 0;
      for (const r of rows) {
        const rn = Number(r.__rowNumber || 0);
        const code = String(r.account_code || '').trim();
        const name = String(r.account_name || '').trim();
        const dr = pkrToPaisa(r.opening_debit_pkr);
        const cr = pkrToPaisa(r.opening_credit_pkr);
        if (!code || !name) {
          errors.push({ sheet: sheetName, row: rn, column: 'account_code', value: code, message: 'account_code and account_name are required.' });
          continue;
        }
        totalDebitPaisa += dr;
        totalCreditPaisa += cr;
        const exists = (db.chartOfAccounts || []).some((a) => a.code === code);
        if (exists) updateCount++;
        else insertCount++;
      }
      if (totalDebitPaisa !== totalCreditPaisa) {
        errors.push({
          sheet: sheetName,
          row: rows.length + 1,
          column: 'opening_debit_pkr / opening_credit_pkr',
          value: `Dr ${(totalDebitPaisa / 100).toFixed(2)} vs Cr ${(totalCreditPaisa / 100).toFixed(2)}`,
          message: 'Unbalanced Opening Trial Balance: SUM(Debit) must equal SUM(Credit).',
        });
      }
    } else if (key === 'customers_khata') {
      for (const r of rows) {
        const rn = Number(r.__rowNumber || 0);
        const phone = String(r.phone || '').trim();
        const name = String(r.full_name || '').trim();
        if (!phone || !name) {
          errors.push({ sheet: sheetName, row: rn, column: 'phone', value: phone, message: 'phone and full_name are required.' });
          continue;
        }
        const exists = db.customers.some((c) => c.phone === phone);
        if (exists) updateCount++;
        else insertCount++;
      }
    } else if (key === 'stock_transfers') {
      // Lines grouped by transfer_ref; header fields must agree on every
      // line of a group, an ingredient may appear once per transfer, and
      // only REQUESTED transfers are created (existing refs skip on commit).
      const groups = new Map<string, {
        kind: string; fromId: string; toId: string; requestedBy: string; status: string;
        ingredientCodes: Set<string>; lineCount: number;
      }>();
      for (const r of rows) {
        const rn = Number(r.__rowNumber || 0);
        const transferRef = String(r.transfer_ref || '').trim();
        const kind = String(r.transfer_kind || 'KITCHEN_REQUISITION').trim().toUpperCase() || 'KITCHEN_REQUISITION';
        const status = String(r.status || 'REQUESTED').trim().toUpperCase() || 'REQUESTED';
        const requestedBy = String(r.requested_by || '').trim();
        const ingCode = extractCodePrefix(r.ingredient_picker || r.ingredient_code);
        const requestedQty = toNum(r.requested_qty, 0);
        const issuedQty = toNum(r.issued_qty, 0);
        const receivedQty = toNum(r.received_qty, 0);
        const unit = String(r.unit || '').trim().toLowerCase();
        const fromWh = resolveWarehouseByCode(db, r.from_warehouse_code);
        const toWh = resolveWarehouseByCode(db, r.to_warehouse_code);
        const existing = transferRef ? findExistingTransfer(db, transferRef) : undefined;
        const fail = (column: string, value: string, message: string) =>
          errors.push({ sheet: sheetName, row: rn, column, value, message });

        if (!transferRef) { fail('transfer_ref', '', 'transfer_ref is required (it becomes the transfer number).'); continue; }
        if (transferRef.length > 60) { fail('transfer_ref', transferRef, 'transfer_ref must be 60 characters or fewer.'); continue; }
        if (!(TRANSFER_KINDS as readonly string[]).includes(kind)) {
          fail('transfer_kind', kind, `transfer_kind must be one of ${TRANSFER_KINDS.join(', ')}.`);
          continue;
        }
        if (!(TRANSFER_STATUSES as readonly string[]).includes(status)) {
          fail('status', status, `status must be one of ${TRANSFER_STATUSES.join(', ')}.`);
          continue;
        }
        if (!fromWh) {
          fail('from_warehouse_code', String(r.from_warehouse_code || ''), `Warehouse code "${String(r.from_warehouse_code || '').trim()}" not found. Use a warehouse code from Warehouse ERP (e.g. WH-MAIN).`);
          continue;
        }
        if (!toWh) {
          fail('to_warehouse_code', String(r.to_warehouse_code || ''), `Warehouse code "${String(r.to_warehouse_code || '').trim()}" not found. Use a warehouse code from Warehouse ERP (e.g. WH-KITCHEN).`);
          continue;
        }
        if (fromWh.id === toWh.id) {
          fail('to_warehouse_code', toWh.code, 'Source and destination warehouses must be different.');
          continue;
        }
        if (!ingCode || !knownIngredients.has(ingCode)) {
          fail('ingredient_picker', ingCode, `Ingredient code "${ingCode}" not found in Sheet 02 or database.`);
          continue;
        }
        if (!(requestedQty > 0)) {
          fail('requested_qty', String(r.requested_qty ?? ''), 'requested_qty must be > 0.');
          continue;
        }
        if (unit && !['kg', 'ltr', 'pcs'].includes(unit)) {
          fail('unit', unit, 'unit must be kg, ltr, or pcs.');
          continue;
        }
        if (issuedQty < 0 || receivedQty < 0) {
          fail(issuedQty < 0 ? 'issued_qty' : 'received_qty', String(issuedQty < 0 ? r.issued_qty : r.received_qty), 'issued_qty and received_qty cannot be negative.');
          continue;
        }
        if (r.unit_cost_pkr !== '' && r.unit_cost_pkr !== undefined && toNum(r.unit_cost_pkr, -1) < 0) {
          fail('unit_cost_pkr', String(r.unit_cost_pkr), 'unit_cost_pkr must be >= 0.');
          continue;
        }
        if (!existing && status !== 'REQUESTED') {
          fail('status', status, `Only REQUESTED transfers can be imported ("${transferRef}" is ${status}). Issue/receive happens in Warehouse ERP; an already-existing transfer_ref is skipped instead.`);
          continue;
        }
        if (!existing && (issuedQty > 0 || receivedQty > 0)) {
          fail(issuedQty > 0 ? 'issued_qty' : 'received_qty', String(issuedQty > 0 ? r.issued_qty : r.received_qty), 'New imported transfers start as REQUESTED, so issued_qty and received_qty must be blank or 0.');
          continue;
        }

        const groupKey = transferRef.toUpperCase();
        const group = groups.get(groupKey);
        if (group) {
          const mismatch =
            group.kind !== kind ? 'transfer_kind'
            : group.fromId !== fromWh.id ? 'from_warehouse_code'
            : group.toId !== toWh.id ? 'to_warehouse_code'
            : group.status !== status ? 'status'
            : group.requestedBy.toLowerCase() !== requestedBy.toLowerCase() ? 'requested_by'
            : '';
          if (mismatch) {
            fail(mismatch, String(r[mismatch] ?? ''), `All lines of transfer "${transferRef}" must share the same ${mismatch}.`);
            continue;
          }
          if (group.ingredientCodes.has(ingCode)) {
            fail('ingredient_picker', ingCode, `Duplicate line: ingredient "${ingCode}" appears more than once in transfer "${transferRef}". Combine the quantities into one line.`);
            continue;
          }
          group.ingredientCodes.add(ingCode);
          group.lineCount++;
        } else {
          groups.set(groupKey, {
            kind, fromId: fromWh.id, toId: toWh.id, requestedBy, status,
            ingredientCodes: new Set([ingCode]), lineCount: 1,
          });
        }
        r.__parsedTransferRef = transferRef;
        r.__parsedTransferKind = kind;
        r.__parsedFromWarehouseId = fromWh.id;
        r.__parsedToWarehouseId = toWh.id;
        r.__parsedIngredientCode = ingCode;
      }
      for (const [groupKey, group] of groups.entries()) {
        if (findExistingTransfer(db, groupKey)) updateCount += group.lineCount;
        else insertCount += group.lineCount;
      }
    } else {
      // Other sheets (modifiers, combos, suppliers, corporate_khata, aggregator_mappings, delivery_zones_riders)
      insertCount = rows.length;
    }

    summaries.push({
      key,
      sheetName,
      totalRows: rows.length,
      insertCount,
      updateCount,
      warningCount: warnings.length - beforeWarn,
      errorCount: errors.length - beforeErr,
    });
    previewRows[key] = rows.slice(0, 8).map((r) => {
      const clean = { ...r };
      if ('pin_4_to_6_digits' in clean && clean.pin_4_to_6_digits) clean.pin_4_to_6_digits = '••••';
      return clean;
    });
  }

  if (orderedKeys.length === 0) {
    errors.push({
      sheet: 'Workbook',
      row: 1,
      column: 'File',
      value: fileName,
      message: 'No recognizable Zill Bill data rows found in uploaded file.',
    });
  }

  const validationToken = `imp_val_${crypto.randomBytes(12).toString('hex')}`;
  const payload: ValidatedWorkbookPayload = {
    validationToken,
    tenantId,
    fileName,
    mode: orderedKeys.length > 1 ? 'FULL_WORKBOOK' : 'SINGLE_SHEET',
    canCommit: errors.length === 0 && orderedKeys.length > 0,
    sheets: summaries,
    errors,
    warnings,
    previewRows,
    parsedSheets: rawSheets,
    expiresAt: Date.now() + VALIDATION_TTL_MS,
  };
  validationCache.set(validationToken, payload);
  return payload;
}

export function commitValidatedImport(params: {
  validated: ValidatedWorkbookPayload;
  db: RektrsDatabase;
  duplicateStrategy: 'UPSERT' | 'SKIP_EXISTING';
  postAccountingJournals: boolean;
  actorName: string;
  actorRole: string;
  addBalancedJournal: (ref: string, sourceModule: string, description: string, lines: JournalEntry['lines']) => JournalEntry;
  addAudit: (actor: string, role: string, action: string, detail: string, severity?: 'INFO' | 'WARNING' | 'CRITICAL') => void;
}): ImportBatchRecord {
  const { validated, db, duplicateStrategy, postAccountingJournals, actorName, actorRole, addBalancedJournal, addAudit } = params;
  if (!validated.canCommit || validated.errors.length > 0) {
    throw new Error('IMPORT_HAS_VALIDATION_ERRORS');
  }

  let rowsInserted = 0;
  let rowsUpdated = 0;
  let rowsSkipped = 0;
  const sheetsProcessed: string[] = [];

  if (!Array.isArray(db.subRecipes)) db.subRecipes = [];
  if (!Array.isArray(db.importBatches)) db.importBatches = [];

  const orderedKeys = STRICT_EXECUTION_ORDER.filter((k) => validated.parsedSheets[k]?.length);

  for (const key of orderedKeys) {
    const rows = validated.parsedSheets[key];
    sheetsProcessed.push(key);

    if (key === 'branches_tables') {
      for (const r of rows) {
        const tableCode = String(r.table_code || '').trim();
        const zone = String(r.floor_zone || 'Main Hall').trim();
        const seats = Math.max(1, Math.round(toNum(r.seats, 4)));
        const existing = db.tables.find((t) => t.name.toLowerCase() === tableCode.toLowerCase());
        if (existing) {
          if (duplicateStrategy === 'SKIP_EXISTING') { rowsSkipped++; continue; }
          existing.zone = (zone === 'Family Hall' || zone === 'Rooftop' ? zone : 'Ground Floor');
          existing.seats = seats;
          rowsUpdated++;
        } else {
          db.tables.push({
            id: `tbl-${tableCode.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36).slice(-3)}`,
            name: tableCode,
            zone: (zone === 'Family Hall' || zone === 'Rooftop' ? zone : 'Ground Floor'),
            seats,
            status: 'FREE',
            shape: 'rect',
            tablePin: String(r.qr_pin_4digit || '1001').slice(0, 4),
          });
          rowsInserted++;
        }
      }
    } else if (key === 'ingredients') {
      for (const r of rows) {
        const code = String(r.ingredient_code || '').trim().toUpperCase();
        const name = String(r.ingredient_name || '').trim();
        const unit = String(r.base_unit || 'kg').trim().toLowerCase() as 'kg' | 'ltr' | 'pcs';
        const costPaisa = pkrToPaisa(r.purchase_cost_pkr);
        const trimPct = Math.min(60, Math.max(0, toNum(r.default_trim_loss_pct ?? r['default_trim_loss_%'], 0)));
        const stockQty = Math.max(0, toNum(r.opening_stock_qty, 0));
        const reorderLevel = Math.max(0, toNum(r.reorder_level, 2));
        const existing = findExistingIngredient(db, code);
        if (existing) {
          if (duplicateStrategy === 'SKIP_EXISTING') { rowsSkipped++; continue; }
          existing.code = code;
          existing.name = name;
          existing.urduName = String(r.urdu_name || existing.urduName || '').trim();
          existing.category = String(r.category || existing.category || 'Kitchen').trim();
          existing.unit = unit;
          existing.avgCostPaisa = costPaisa;
          existing.defaultTrimLossPct = trimPct;
          existing.stockQty = stockQty;
          existing.reorderLevel = reorderLevel;
          rowsUpdated++;
        } else {
          db.ingredients.push({
            id: `ing-${code.toLowerCase()}`,
            code,
            name,
            urduName: String(r.urdu_name || '').trim(),
            category: String(r.category || 'Kitchen').trim(),
            unit,
            stockQty,
            reorderLevel,
            avgCostPaisa: costPaisa,
            defaultTrimLossPct: trimPct,
          });
          rowsInserted++;
        }
      }
    } else if (key === 'sub_recipes') {
      // Group rows by sub_recipe_code
      const grouped = new Map<string, Record<string, unknown>[]>();
      for (const r of rows) {
        const code = String(r.sub_recipe_code || '').trim().toUpperCase();
        const arr = grouped.get(code) || [];
        arr.push(r);
        grouped.set(code, arr);
      }
      for (const [code, groupRows] of grouped.entries()) {
        const first = groupRows[0];
        const batchUnit = (String(first.batch_unit || 'kg').trim().toLowerCase() as 'kg' | 'ltr' | 'pcs');
        const batchOutputQty = Math.max(0.01, toNum(first.batch_output_qty, 1));
        const components: SubRecipeBatch['components'] = [];
        for (const r of groupRows) {
          const ingCode = extractCodePrefix(r.raw_ingredient_picker || r.ingredient_code);
          const ing = findExistingIngredient(db, ingCode);
          if (!ing) continue;
          const uUnit = String(r.usage_unit || ing.unit).trim().toLowerCase() as RecipeUsageUnit;
          const uQty = toNum(r.usage_qty, 0);
          const qtyInBaseUnit = normalizeUsageUnitToBase(uQty, uUnit);
          const trimLossPct = r['trim_loss_%'] !== '' && r['trim_loss_%'] !== undefined ? toNum(r['trim_loss_%'], 0) : ing.defaultTrimLossPct ?? 0;
          components.push({
            ingredientId: ing.id,
            qtyInBaseUnit,
            usageUnit: uUnit,
            displayQty: uQty,
            trimLossPct,
          });
        }
        const existing = findExistingSubRecipe(db, code);
        const nowIso = new Date().toISOString();
        const nextBatch: SubRecipeBatch = {
          id: existing?.id || `sub-${code.toLowerCase()}`,
          code,
          name: String(first.batch_name || code).trim(),
          urduName: String(first.urdu_name || '').trim(),
          batchOutputQty,
          batchUnit,
          components,
          computedUnitCostPaisa: 0,
          updatedAt: nowIso,
        };
        nextBatch.computedUnitCostPaisa = computeSubRecipeUnitCostPaisa(nextBatch, db.ingredients);
        if (existing) {
          if (duplicateStrategy === 'SKIP_EXISTING') { rowsSkipped++; continue; }
          Object.assign(existing, nextBatch);
          rowsUpdated++;
        } else {
          db.subRecipes.push(nextBatch);
          rowsInserted++;
        }
      }
    } else if (key === 'menu_sections') {
      ensureMenuSections(db);
      for (const r of rows) {
        const name = normalizeSectionName(r.section_name || r.name || r.category);
        if (!name) { rowsSkipped++; continue; }
        const existing = (db.menuSections || []).find((s) => s.name.toLowerCase() === name.toLowerCase());
        const stationRaw = String(r.default_station || r.station || '').trim();
        const patch = { urduName: String(r.urdu_name || '').trim() || undefined, sortOrder: Math.round(toNum(r.sort_order, existing?.sortOrder ?? ((db.menuSections!.length + 1) * 10))), active: String(r.active || 'YES').toUpperCase() !== 'NO', station: (['Grill','BBQ','Tandoor','Fryer','Karahi','Chinese','Rice & Biryani','Fast Food','Continental','Soup','Salad & Raita','Drinks','Dessert','Tea & Juice'].includes(stationRaw) ? stationRaw : existing?.station) as never };
        if (existing) { if (duplicateStrategy === 'SKIP_EXISTING') { rowsSkipped++; continue; } Object.assign(existing, patch); rowsUpdated++; }
        else { db.menuSections!.push({ id: sectionId(name), name, ...patch }); rowsInserted++; }
      }
      ensureMenuSections(db);
    } else if (key === 'menu_items') {
      const validStations = new Set(['Grill', 'BBQ', 'Tandoor', 'Fryer', 'Karahi', 'Chinese', 'Rice & Biryani', 'Fast Food', 'Continental', 'Soup', 'Salad & Raita', 'Drinks', 'Dessert', 'Tea & Juice']);
      for (const r of rows) {
        const code = String(r.item_code || '').trim().toUpperCase();
        const name = String(r.item_name || '').trim();
        const catRaw = String(r.category || 'Burgers').trim();
        const category = addMenuSectionIfMissing(db, catRaw || 'Burgers');
        const stRaw = String(r.kds_station || 'Grill').trim();
        const station = (validStations.has(stRaw) ? stRaw : 'Grill') as MenuItem['station'];
        const pricePaisa = pkrToPaisa(r.base_price_pkr);
        const hhPaisa = pkrToPaisa(r.happy_hour_price_pkr);
        const prepMinutes = Math.max(1, Math.round(toNum(r.prep_minutes, 8)));
        const existing = findExistingMenuItem(db, code);
        if (existing) {
          if (duplicateStrategy === 'SKIP_EXISTING') { rowsSkipped++; continue; }
          existing.code = code;
          existing.name = name;
          existing.urduName = String(r.urdu_name || existing.urduName || '').trim();
          existing.category = category;
          existing.pricePaisa = pricePaisa;
          existing.happyHourPricePaisa = hhPaisa > 0 ? hhPaisa : undefined;
          existing.station = station;
          existing.prepMinutes = prepMinutes;
          if (r.barcode_ean) existing.barcode = String(r.barcode_ean).trim();
          existing.isQuickKey = String(r.is_quick_key || 'NO').toUpperCase() === 'YES';
          existing.soldOut86 = String(r.sold_out_86 || 'NO').toUpperCase() === 'YES';
          rowsUpdated++;
        } else {
          db.catalog.push({
            id: `item-${code.toLowerCase()}`,
            code,
            name,
            urduName: String(r.urdu_name || '').trim(),
            category,
            pricePaisa,
            happyHourPricePaisa: hhPaisa > 0 ? hhPaisa : undefined,
            prepMinutes,
            station,
            barcode: String(r.barcode_ean || `8961${Date.now().toString().slice(-8)}`).trim(),
            allergens: String(r.allergens || '')
              .split(',')
              .map((s) => s.trim())
              .filter((s) => s && s.toLowerCase() !== 'none'),
            deliveryPackagingIngredientId: String(r.delivery_packaging_ing || '').trim() || undefined,
            isQuickKey: String(r.is_quick_key || 'NO').toUpperCase() === 'YES',
            soldOut86: String(r.sold_out_86 || 'NO').toUpperCase() === 'YES',
            modifierGroups: [],
            recipe: [],
          });
          rowsInserted++;
        }
      }
    } else if (key === 'recipes_bom') {
      // Group BOM rows by dish code and replace/upsert recipe lines cleanly
      const byDish = new Map<string, Record<string, unknown>[]>();
      for (const r of rows) {
        const dishCode = String(r.__parsedDishCode || extractCodePrefix(r.menu_dish_picker || r.item_code));
        const arr = byDish.get(dishCode) || [];
        arr.push(r);
        byDish.set(dishCode, arr);
      }
      for (const [dishCode, bomRows] of byDish.entries()) {
        const dish = findExistingMenuItem(db, dishCode);
        if (!dish) continue;
        const hadRecipe = dish.recipe.length > 0;
        const newRecipe: RecipeComponent[] = [];
        for (const r of bomRows) {
          const code = String(r.__parsedIngOrSubCode || extractCodePrefix(r.ingredient_or_subrecipe_picker));
          const sourceType = (r.__parsedSourceType === 'SUB_RECIPE' ? 'SUB_RECIPE' : 'RAW') as 'RAW' | 'SUB_RECIPE';
          const uUnit = String(r.usage_unit || 'g').trim().toLowerCase() as RecipeUsageUnit;
          const uQty = toNum(r.usage_qty, 0);
          const baseQty = normalizeUsageUnitToBase(uQty, uUnit);
          const channelScope = String(r.channel_scope || 'ALL').trim().toUpperCase() as RecipeChannelScope;
          const prepNote = String(r.kitchen_note || '').trim() || undefined;

          if (sourceType === 'SUB_RECIPE') {
            const sub = findExistingSubRecipe(db, code);
            if (!sub) continue;
            const trim = Math.min(60, Math.max(0, toNum(r['trim_loss_%_override'], 0)));
            newRecipe.push({
              ingredientId: sub.id,
              subRecipeId: sub.id,
              sourceType: 'SUB_RECIPE',
              qtyPerUnit: baseQty,
              usageUnit: uUnit,
              displayQty: uQty,
              trimLossPct: trim,
              yieldPct: Math.max(40, 100 - trim),
              channelScope,
              prepNote,
            });
          } else {
            const ing = findExistingIngredient(db, code);
            if (!ing) continue;
            const rawTrim = r['trim_loss_%_override'];
            const trim = rawTrim !== '' && rawTrim !== undefined ? Math.min(60, Math.max(0, toNum(rawTrim, 0))) : (ing.defaultTrimLossPct ?? 0);
            newRecipe.push({
              ingredientId: ing.id,
              sourceType: 'RAW',
              qtyPerUnit: baseQty,
              usageUnit: uUnit,
              displayQty: uQty,
              trimLossPct: trim,
              yieldPct: Math.max(40, 100 - trim),
              channelScope,
              prepNote,
            });
          }
        }
        dish.recipe = newRecipe;
        if (hadRecipe) rowsUpdated += newRecipe.length;
        else rowsInserted += newRecipe.length;
      }
    } else if (key === 'expenses_mandi') {
      for (const r of rows) {
        const ref = String(r.receipt_ref_no || '').trim();
        const eType = String(r.entry_type || 'OPERATING_EXPENSE').trim().toUpperCase();
        const paySource = String(r.payment_source || 'TILL_CASH').trim().toUpperCase();
        const amountPaisa = pkrToPaisa(r.amount_pkr);
        const desc = String(r.vendor_or_description || `${eType} ${ref}`).trim();
        const ingCode = extractCodePrefix(r.ingredient_code);
        const qty = toNum(r.qty, 0);

        const creditAcct =
          paySource === 'TILL_CASH'
            ? { code: '1001', name: 'Cash in Till Drawer' }
            : paySource === 'BANK_IBFT'
              ? { code: '1010', name: 'Bank Operating Account' }
              : paySource === 'SUPPLIER_CREDIT'
                ? { code: '2001', name: 'Accounts Payable (Suppliers)' }
                : { code: '1005', name: 'Petty Cash Float' };

        if (eType === 'MANDI_PURCHASE' && ingCode) {
          const ing = findExistingIngredient(db, ingCode);
          if (ing && qty > 0) {
            const prevValue = ing.stockQty * ing.avgCostPaisa;
            const nextQty = Number((ing.stockQty + qty).toFixed(3));
            ing.avgCostPaisa = nextQty > 0 ? Math.round((prevValue + amountPaisa) / nextQty) : ing.avgCostPaisa;
            ing.stockQty = nextQty;
            db.stockLogs.unshift({
              id: `sl-imp-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
              type: 'MANDI_PURCHASE',
              ingredientName: ing.name,
              qtyDelta: qty,
              unit: ing.unit,
              costPaisa: amountPaisa,
              reason: `Bulk Import Mandi Buy (${ref})`,
              authorizedBy: actorName,
              createdAt: new Date().toISOString(),
            });
          }
          if (postAccountingJournals) {
            addBalancedJournal(`IMP-${ref}`, 'Bulk Import · Mandi', desc, [
              { accountCode: '1301', accountName: 'Inventory Asset (Mandi Purchase)', debitPaisa: amountPaisa, creditPaisa: 0 },
              { accountCode: creditAcct.code, accountName: creditAcct.name, debitPaisa: 0, creditPaisa: amountPaisa },
            ]);
          }
          if (paySource === 'TILL_CASH' && db.currentShift) {
            db.currentShift.cashEvents.unshift({
              id: `ce-imp-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
              type: 'PAY_OUT',
              amountPaisa,
              reason: `Mandi Purchase (${ref}) — ${desc}`,
              createdBy: actorName,
              authorizedBy: actorName,
              createdAt: new Date().toISOString(),
            });
          }
        } else if (eType === 'WASTAGE' || eType === 'STAFF_MEAL') {
          const expCode = eType === 'WASTAGE' ? '5101' : '5102';
          const expName = eType === 'WASTAGE' ? 'Kitchen Wastage & Spoilage Expense' : 'Staff Meals Expense';
          if (postAccountingJournals) {
            addBalancedJournal(`IMP-${ref}`, 'Bulk Import · Expense', desc, [
              { accountCode: expCode, accountName: expName, debitPaisa: amountPaisa, creditPaisa: 0 },
              { accountCode: '1301', accountName: 'Inventory Asset', debitPaisa: 0, creditPaisa: amountPaisa },
            ]);
          }
        } else {
          if (postAccountingJournals) {
            addBalancedJournal(`IMP-${ref}`, 'Bulk Import · Operating Expense', desc, [
              { accountCode: '5201', accountName: 'Operating Expenses', debitPaisa: amountPaisa, creditPaisa: 0 },
              { accountCode: creditAcct.code, accountName: creditAcct.name, debitPaisa: 0, creditPaisa: amountPaisa },
            ]);
          }
        }
        rowsInserted++;
      }
    } else if (key === 'staff_pins') {
      for (const r of rows) {
        const empCode = String(r.employee_code || '').trim().toUpperCase();
        const fullName = String(r.full_name || '').trim();
        const role = String(r.role || 'CASHIER').trim().toUpperCase() as UserRole;
        const pin = String(r.pin_4_to_6_digits ?? '').trim();
        const salaryPaisa = pkrToPaisa(r.base_salary_pkr);
        const peshgiPaisa = pkrToPaisa(r.opening_peshgi_pkr);
        const existing = db.staff.find((s) => s.id.toUpperCase() === empCode || s.name.toLowerCase() === fullName.toLowerCase());
        if (existing) {
          if (duplicateStrategy === 'SKIP_EXISTING') { rowsSkipped++; continue; }
          existing.name = fullName;
          existing.role = role;
          existing.baseSalaryPaisa = salaryPaisa;
          existing.peshgiPaisa = peshgiPaisa;
          if (pin) existing.pinHash = hashStaffPin(pin);
          rowsUpdated++;
        } else {
          db.staff.push({
            id: empCode,
            name: fullName,
            role,
            pinHash: pin ? hashStaffPin(pin) : hashStaffPin('9999'),
            baseSalaryPaisa: salaryPaisa,
            peshgiPaisa: peshgiPaisa,
            tipPoolPaisa: 0,
            pinAttempts: 0,
            branch: db.branchName,
            overtimePaisa: 0,
            lateFinesPaisa: 0,
            shiftBlock: String(r.shift_block || 'Full Shift'),
            clockedInAt: null,
          });
          rowsInserted++;
        }
      }
    } else if (key === 'customers_khata') {
      for (const r of rows) {
        const phone = String(r.phone || '').trim();
        const name = String(r.full_name || '').trim();
        const creditLimitPaisa = pkrToPaisa(r.credit_limit_pkr);
        const duePaisa = pkrToPaisa(r.opening_due_pkr);
        const loyaltyPaisa = pkrToPaisa(r.loyalty_cashback_pkr);
        const existing = db.customers.find((c) => c.phone === phone);
        if (existing) {
          if (duplicateStrategy === 'SKIP_EXISTING') { rowsSkipped++; continue; }
          existing.name = name;
          existing.creditLimitPaisa = creditLimitPaisa;
          existing.currentDuePaisa = duePaisa;
          existing.loyaltyCashbackPaisa = loyaltyPaisa;
          rowsUpdated++;
        } else {
          db.customers.push({
            id: `cust-${Date.now().toString(36)}-${Math.floor(Math.random() * 999)}`,
            name,
            phone,
            address: String(r.address || '').trim(),
            currentDuePaisa: duePaisa,
            creditLimitPaisa,
            loyaltyCashbackPaisa: loyaltyPaisa,
          });
          rowsInserted++;
        }
      }
    } else if (key === 'coa') {
      const openingLines: JournalEntry['lines'] = [];
      for (const r of rows) {
        const code = String(r.account_code || '').trim();
        const name = String(r.account_name || '').trim();
        const type = String(r.account_type || 'ASSET').trim().toUpperCase() as 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
        const dr = pkrToPaisa(r.opening_debit_pkr);
        const cr = pkrToPaisa(r.opening_credit_pkr);
        const existing = (db.chartOfAccounts || []).find((a) => a.code === code);
        if (existing) {
          existing.name = name;
          rowsUpdated++;
        } else {
          if (!db.chartOfAccounts) db.chartOfAccounts = [];
          db.chartOfAccounts.push({ code, name, type, balancePaisa: 0 });
          rowsInserted++;
        }
        if (dr > 0 || cr > 0) {
          openingLines.push({ accountCode: code, accountName: name, debitPaisa: dr, creditPaisa: cr });
        }
      }
      if (postAccountingJournals && openingLines.length > 0) {
        addBalancedJournal(
          `OPENING-TB-${Date.now().toString().slice(-5)}`,
          'Bulk Import · Opening Trial Balance',
          'Imported Balanced Opening Trial Balance',
          openingLines
        );
      }
    } else if (key === 'stock_transfers') {
      // Group lines by transfer_ref and create REQUESTED transfers only.
      // An existing transferNo is skipped untouched (idempotent re-import),
      // whatever its status and whatever the duplicate strategy is.
      if (!Array.isArray(db.warehouses) || db.warehouses.length === 0) db.warehouses = buildDefaultWarehouses();
      if (!Array.isArray(db.warehouseTransfers)) db.warehouseTransfers = [];
      const grouped = new Map<string, Record<string, unknown>[]>();
      for (const r of rows) {
        const ref = String(r.__parsedTransferRef || r.transfer_ref || '').trim();
        if (!ref) { rowsSkipped++; continue; }
        const arr = grouped.get(ref.toUpperCase()) || [];
        arr.push(r);
        grouped.set(ref.toUpperCase(), arr);
      }
      const created: WarehouseTransferOrder[] = [];
      for (const groupRows of grouped.values()) {
        const first = groupRows[0];
        const transferRef = String(first.__parsedTransferRef || first.transfer_ref).trim();
        if (findExistingTransfer(db, transferRef) || created.some((t) => t.transferNo.toUpperCase() === transferRef.toUpperCase())) {
          rowsSkipped += groupRows.length;
          continue;
        }
        const lines: WarehouseTransferOrder['lines'] = [];
        for (const r of groupRows) {
          const ingCode = String(r.__parsedIngredientCode || extractCodePrefix(r.ingredient_picker || r.ingredient_code));
          const ing = findExistingIngredient(db, ingCode);
          if (!ing) { rowsSkipped++; continue; }
          const requestedQty = Number(toNum(r.requested_qty, 0).toFixed(3));
          if (!(requestedQty > 0)) { rowsSkipped++; continue; }
          const sheetCostPaisa = pkrToPaisa(r.unit_cost_pkr);
          lines.push({
            ingredientId: ing.id,
            ingredientName: ing.name,
            unit: ing.unit,
            requestedQty,
            issuedQty: 0,
            receivedQty: 0,
            unitCostPaisa: sheetCostPaisa > 0 ? sheetCostPaisa : ing.avgCostPaisa,
          });
        }
        if (lines.length === 0) continue;
        const fromWarehouseId = String(first.__parsedFromWarehouseId || resolveWarehouseByCode(db, first.from_warehouse_code)?.id || '');
        const toWarehouseId = String(first.__parsedToWarehouseId || resolveWarehouseByCode(db, first.to_warehouse_code)?.id || '');
        if (!fromWarehouseId || !toWarehouseId || fromWarehouseId === toWarehouseId) {
          rowsSkipped += lines.length;
          continue;
        }
        const kindRaw = String(first.__parsedTransferKind || first.transfer_kind || 'KITCHEN_REQUISITION').toUpperCase();
        created.push({
          id: `trf-imp-${transferRef.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}-${Date.now().toString(36)}${created.length}`,
          transferNo: transferRef,
          fromWarehouseId,
          toWarehouseId,
          kind: ((TRANSFER_KINDS as readonly string[]).includes(kindRaw) ? kindRaw : 'KITCHEN_REQUISITION') as WarehouseTransferOrder['kind'],
          status: 'REQUESTED',
          lines,
          totalValuePaisa: lines.reduce((s, l) => s + Math.round(l.requestedQty * l.unitCostPaisa), 0),
          transitVariancePaisa: 0,
          requestedBy: String(first.requested_by || '').trim() || actorName,
          createdAt: new Date().toISOString(),
        });
        rowsInserted += lines.length;
      }
      if (created.length > 0) db.warehouseTransfers = [...created, ...db.warehouseTransfers];
    } else {
      rowsInserted += rows.length;
    }
  }

  const batch: ImportBatchRecord = {
    id: `imp-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    tenantId: validated.tenantId,
    actorName,
    actorRole,
    fileName: validated.fileName,
    mode: validated.mode,
    sheetsProcessed,
    rowsInserted,
    rowsUpdated,
    rowsSkipped,
    status: 'COMMITTED',
    summaryJson: { sheets: validated.sheets },
    createdAt: new Date().toISOString(),
  };
  db.importBatches.unshift(batch);
  if (db.importBatches.length > 50) db.importBatches.length = 50;

  addAudit(
    actorName,
    actorRole,
    'BULK_IMPORT_COMMITTED',
    `Committed ${validated.fileName} (${sheetsProcessed.join(', ')}): +${rowsInserted} inserted, ${rowsUpdated} updated, ${rowsSkipped} skipped.`
  );

  validationCache.delete(validated.validationToken);
  return batch;
}

export interface BulkImportRouterDeps {
  getDb: () => RektrsDatabase;
  getTenantId: () => string;
  getActor: () => { name: string; role: string };
  saveDbAsync: (reason?: string) => Promise<number>;
  addBalancedJournal: (ref: string, sourceModule: string, description: string, lines: JournalEntry['lines']) => JournalEntry;
  addAudit: (actor: string, role: string, action: string, detail: string, severity?: 'INFO' | 'WARNING' | 'CRITICAL') => void;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = file.originalname.toLowerCase();
    const okExt = ext.endsWith('.xlsx') || ext.endsWith('.csv');
    const okMime =
      file.mimetype === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
      file.mimetype === 'text/csv' ||
      file.mimetype === 'application/csv' ||
      file.mimetype === 'application/octet-stream' ||
      file.mimetype === 'text/plain';
    if (!okExt || !okMime) {
      cb(new Error('Only .xlsx and .csv files (max 10MB) are allowed.'));
      return;
    }
    cb(null, true);
  },
});

export function createBulkImportRouter(deps: BulkImportRouterDeps): express.Router {
  const router = express.Router();

  router.get('/templates', (_req, res) => {
    const db = deps.getDb();
    const counts: Record<string, number> = {
      branches_tables: db.tables.length,
      ingredients: db.ingredients.length,
      sub_recipes: (db.subRecipes || []).length,
      menu_sections: (db.menuSections || []).length,
      menu_items: db.catalog.length,
      modifiers: db.catalog.reduce((s, m) => s + (m.modifierGroups?.length || 0), 0),
      recipes_bom: db.catalog.reduce((s, m) => s + (m.recipe?.length || 0), 0),
      dish_costing_qa: db.catalog.length,
      combos: db.catalog.filter((m) => m.isCombo || m.category === 'Deals').length,
      expenses_mandi: db.journals.length,
      suppliers: (db.vendorContracts || []).length,
      staff_pins: db.staff.length,
      customers_khata: db.customers.length,
      corporate_khata: (db.corporates || []).length,
      aggregator_mappings: db.aggregators.length,
      coa: (db.chartOfAccounts || []).length,
      delivery_zones_riders: db.riders.length,
      stock_transfers: (db.warehouseTransfers || []).length,
    };

    res.json({
      featured: [
        {
          key: 'master_all',
          title: 'Complete Restaurant Setup Workbook (All 18 Sheets)',
          description: 'Full multi-sheet workbook in strict dependency order with live dropdowns, formulas, and Dish Costing QA.',
          downloadUrls: {
            sample: '/api/v1/import/templates/master_all/download?mode=sample',
            blank: '/api/v1/import/templates/master_all/download?mode=blank',
            export_live: '/api/v1/import/templates/master_all/download?mode=export_live',
          },
        },
        {
          key: 'recipes_bundle',
          title: 'Smart Recipes & Costing Bundle (Ingredients + Sub-Recipes + Menu + BOM + QA)',
          description: 'Tag unlimited Raw Ingredients + [BATCH] Sub-Recipes per dish in g/ml/kg/ltr/pcs with live Dine-In vs Delivery COGS.',
          downloadUrls: {
            sample: '/api/v1/import/templates/recipes_bundle/download?mode=sample',
            blank: '/api/v1/import/templates/recipes_bundle/download?mode=blank',
            export_live: '/api/v1/import/templates/recipes_bundle/download?mode=export_live',
          },
        },
      ],
      templates: TEMPLATE_CATALOG.map((t) => ({
        ...t,
        liveRecordCount: counts[t.key] ?? 0,
        downloadUrls: {
          sample: `/api/v1/import/templates/${t.key}/download?mode=sample`,
          blank: `/api/v1/import/templates/${t.key}/download?mode=blank`,
          export_live: `/api/v1/import/templates/${t.key}/download?mode=export_live`,
        },
      })),
    });
  });

  router.get('/templates/:key/download', async (req, res) => {
    const key = String(req.params.key || 'master_all').trim();
    const rawMode = String(req.query.mode || 'sample').trim().toLowerCase();
    const mode: DownloadMode = rawMode === 'blank' || rawMode === 'export_live' ? rawMode : 'sample';
    const validKey = key === 'master_all' || key === 'recipes_bundle' || TEMPLATE_CATALOG.some((t) => t.key === key);
    if (!validKey) {
      res.status(404).json({ error: 'TEMPLATE_NOT_FOUND', message: `Unknown template key: ${key}` });
      return;
    }
    const { buffer, filename } = await buildExcelWorkbookBuffer({
      key,
      mode,
      db: deps.getDb(),
      tenantSlug: deps.getTenantId(),
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  });

  router.post('/validate', upload.single('file'), async (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'FILE_REQUIRED', message: 'Please upload a .xlsx or .csv file.' });
      return;
    }
    const csvSheetKey = typeof req.body?.sheetKey === 'string' ? req.body.sheetKey : undefined;
    const result = await validateWorkbookBuffer({
      buffer: req.file.buffer,
      fileName: req.file.originalname,
      tenantId: deps.getTenantId(),
      db: deps.getDb(),
      csvSheetKey,
    });
    res.json({
      validationToken: result.validationToken,
      canCommit: result.canCommit,
      sheets: result.sheets,
      errors: result.errors,
      warnings: result.warnings,
      previewRows: result.previewRows,
    });
  });

  router.post('/errors-report', async (req, res) => {
    const body = req.body as { validationToken?: string; errors?: ValidationIssue[] };
    let errors = body.errors;
    if (!errors && body.validationToken) {
      const cached = validationCache.get(body.validationToken);
      if (cached && cached.tenantId === deps.getTenantId()) {
        errors = cached.errors;
      }
    }
    if (!errors || errors.length === 0) {
      res.status(400).json({ error: 'NO_ERRORS_TO_REPORT', message: 'No validation errors found for report.' });
      return;
    }
    const buffer = await buildErrorReportBuffer(errors);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="ZillBill_Import_Errors_Report.xlsx"');
    res.send(buffer);
  });

  router.post('/commit', async (req, res) => {
    const body = req.body as {
      validationToken?: string;
      duplicateStrategy?: 'UPSERT' | 'SKIP_EXISTING';
      postAccountingJournals?: boolean;
    };
    const token = String(body.validationToken || '').trim();
    const cached = validationCache.get(token);
    if (!cached || cached.tenantId !== deps.getTenantId() || cached.expiresAt <= Date.now()) {
      res.status(400).json({ error: 'INVALID_OR_EXPIRED_TOKEN', message: 'Validation token expired or invalid. Please re-validate your file.' });
      return;
    }
    if (!cached.canCommit || cached.errors.length > 0) {
      res.status(400).json({ error: 'VALIDATION_ERRORS_PRESENT', message: 'Cannot commit workbook while validation errors exist.' });
      return;
    }
    const actor = deps.getActor();
    const batch = commitValidatedImport({
      validated: cached,
      db: deps.getDb(),
      duplicateStrategy: body.duplicateStrategy === 'SKIP_EXISTING' ? 'SKIP_EXISTING' : 'UPSERT',
      postAccountingJournals: body.postAccountingJournals !== false,
      actorName: actor.name,
      actorRole: actor.role,
      addBalancedJournal: deps.addBalancedJournal,
      addAudit: deps.addAudit,
    });
    await deps.saveDbAsync('BULK_IMPORT_COMMITTED');
    res.json({ ok: true, batch });
  });

  router.get('/history', (_req, res) => {
    const db = deps.getDb();
    res.json({ batches: db.importBatches || [] });
  });

  return router;
}
