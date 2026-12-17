import ExcelJS from 'exceljs';
import type { RektrsDatabase } from '../seed.ts';
import type { Ingredient, SubRecipeBatch } from '../../src/types/rektrs.ts';
import { DEFAULT_MENU_SECTIONS, ensureMenuSections } from '../../src/lib/menu-sections.ts';
import { buildDefaultWarehouses } from './warehouse-erp.ts';

export type DownloadMode = 'sample' | 'blank' | 'export_live';

export interface TemplateMetadata {
  key: string;
  sheetName: string;
  title: string;
  prdModule: string;
  upsertKey: string;
  description: string;
  dependencies: string[];
  readOnly?: boolean;
}

export const TEMPLATE_CATALOG: TemplateMetadata[] = [
  {
    key: 'branches_tables',
    sheetName: '01_Branches_Tables',
    title: 'Branches & Floor Tables',
    prdModule: 'CORE + M-02',
    upsertKey: 'branch_name + table_code',
    description: 'Branch metadata, floor zones, table seats, shapes, 4-digit QR PINs, and GPS geofence.',
    dependencies: [],
  },
  {
    key: 'ingredients',
    sheetName: '02_Ingredients_Master',
    title: 'Raw Ingredients Master',
    prdModule: 'M-04',
    upsertKey: 'ingredient_code',
    description: 'Auto-coded ING-001..999 raw ingredients, Urdu names, purchase rates (PKR), trim loss %, opening stock & reorder points.',
    dependencies: [],
  },
  {
    key: 'sub_recipes',
    sheetName: '03_SubRecipes_Batches',
    title: 'Sub-Recipes & Prep Batches',
    prdModule: 'M-04',
    upsertKey: 'sub_recipe_code + ingredient_code',
    description: 'Bulk prep batches (Karahi Gravy, Garlic Mayo, Marinades) with auto g/ml conversion & batch unit cost.',
    dependencies: ['ingredients'],
  },
  {
    key: 'menu_sections',
    sheetName: '04A_Menu_Sections',
    title: 'Menu Sections',
    prdModule: 'CORE-04',
    upsertKey: 'section_name',
    description: 'Menu sections (Barbecue, Pakistani, Turkish, Italian, Continental or your own), Urdu name, display order, default kitchen station and active on/off. Import before menu items; a new category on a menu item also creates its section.',
    dependencies: [],
  },
  {
    key: 'menu_items',
    sheetName: '04_Menu_Items_Master',
    title: 'Menu Items Master',
    prdModule: 'CORE-04',
    upsertKey: 'item_code',
    description: 'Dishes (SKU-001..999), English/Urdu names, menu section (category), PKR prices, Happy Hour, KDS station, prep mins, allergens, 86 flag.',
    dependencies: ['ingredients', 'menu_sections'],
  },
  {
    key: 'modifiers',
    sheetName: '05_Modifiers',
    title: 'Modifiers & Add-Ons',
    prdModule: 'CORE-02/04',
    upsertKey: 'group_code + option_label',
    description: 'Modifier groups, Urdu KDS badges, extra PKR pricing, and optional auto-depleting ingredient links.',
    dependencies: ['menu_items', 'ingredients'],
  },
  {
    key: 'recipes_bom',
    sheetName: '06_Recipe_BOM_Tagger',
    title: 'Smart Multi-Ingredient Recipe BOM Tagger',
    prdModule: 'M-04',
    upsertKey: 'item_code + ing_or_sub_code + channel_scope',
    description: 'Tag unlimited Raw Ingredients + [BATCH] Sub-Recipes per dish in g/ml/kg/ltr/pcs with trim loss % & channel scope.',
    dependencies: ['ingredients', 'sub_recipes', 'menu_items'],
  },
  {
    key: 'dish_costing_qa',
    sheetName: '07_Dish_Costing_QA',
    title: 'Dish Costing & Margin QA (Read-Only)',
    prdModule: 'M-04',
    upsertKey: 'Read-only QA',
    description: 'Live Dine-In vs Delivery COGS, gross profit, food cost %, and Missing Recipe alerts.',
    dependencies: ['recipes_bom'],
    readOnly: true,
  },
  {
    key: 'combos',
    sheetName: '08_Combo_Deals',
    title: 'Combo Deals & Choice Slots',
    prdModule: 'M-05',
    upsertKey: 'combo_code + slot_no + option_item_code',
    description: 'Bundle deals with multi-choice slots, min/max pick rules, and premium upcharges.',
    dependencies: ['menu_items'],
  },
  {
    key: 'expenses_mandi',
    sheetName: '09_Expenses_Mandi',
    title: 'Expenses, Mandi Purchases & Wastage',
    prdModule: 'CORE-06 + M-04',
    upsertKey: 'entry_date + receipt_ref_no',
    description: 'Operating expenses, Mandi buys (auto stock-in + weighted avg cost + Till Pay-Out), Wastage (5101), Staff Meals (5102).',
    dependencies: ['ingredients'],
  },
  {
    key: 'suppliers',
    sheetName: '10_Suppliers_Catalog',
    title: 'Suppliers & Vendor Rate Catalog',
    prdModule: 'M-04 + E-07',
    upsertKey: 'supplier_code + ingredient_code',
    description: 'Approved vendors, WhatsApp Auto-PO contacts, credit days, agreed ingredient rates & MOQs.',
    dependencies: ['ingredients'],
  },
  {
    key: 'staff_pins',
    sheetName: '11_Staff_PINs_Payroll',
    title: 'Staff, RBAC Roles, PINs & Payroll',
    prdModule: 'CORE + M-12',
    upsertKey: 'employee_code',
    description: 'Staff roster, RBAC roles, scrypt-hashed 4–6 digit PINs, base salaries, and opening peshgi.',
    dependencies: ['branches_tables'],
  },
  {
    key: 'customers_khata',
    sheetName: '12_Customers_Khata',
    title: 'Customers & Personal Khata (Udhaar)',
    prdModule: 'CORE-05 + E-07',
    upsertKey: 'phone',
    description: 'Customer directory, delivery zones, credit limits, opening due, loyalty cashback & Sendqon opt-in.',
    dependencies: [],
  },
  {
    key: 'corporate_khata',
    sheetName: '13_Corporate_Khata',
    title: 'Corporate B2B Khata Accounts',
    prdModule: 'M-07',
    upsertKey: 'company_code + employee_phone',
    description: 'Corporate accounts, NTN/STRN, billing cycle, WHT %, authorized staff & daily meal caps.',
    dependencies: [],
  },
  {
    key: 'aggregator_mappings',
    sheetName: '14_Aggregator_Mappings',
    title: 'Foodpanda / Yango / KraveMart SKU Map',
    prdModule: 'M-10 / P-08',
    upsertKey: 'platform + external_sku',
    description: 'Map external aggregator SKUs to internal POS items with live markup % checks.',
    dependencies: ['menu_items'],
  },
  {
    key: 'coa',
    sheetName: '15_Chart_of_Accounts',
    title: 'Chart of Accounts & Opening Trial Balance',
    prdModule: 'CORE-06',
    upsertKey: 'account_code',
    description: 'Custom COA accounts + balanced Opening Trial Balance (SUM(Debit) == SUM(Credit) enforced).',
    dependencies: [],
  },
  {
    key: 'delivery_zones_riders',
    sheetName: '16_Delivery_Zones_Riders',
    title: 'Delivery Zones & In-House Riders',
    prdModule: 'M-06',
    upsertKey: 'record_type + branch_name + name',
    description: 'Delivery radius fee slabs and in-house rider profiles with default opening cash floats.',
    dependencies: ['branches_tables'],
  },
  {
    key: 'stock_transfers',
    sheetName: '17_Stock_Transfers',
    title: 'Stock Transfers (Store Issue Notes)',
    prdModule: 'M-04',
    upsertKey: 'transfer_ref + ingredient_code',
    description: 'Warehouse-to-warehouse stock transfer lines grouped by transfer_ref. Import creates REQUESTED transfers only (issue/receive stay in Warehouse ERP); an existing transfer_ref is skipped, never overwritten.',
    dependencies: ['ingredients'],
  },
];

export function normalizeUsageUnitToBase(qty: number, usageUnit: string): number {
  const u = (usageUnit || '').trim().toLowerCase();
  if (u === 'g' || u === 'gm' || u === 'grams') return Number((qty / 1000).toFixed(6));
  if (u === 'ml') return Number((qty / 1000).toFixed(6));
  return Number(qty.toFixed(6));
}

export function extractCodePrefix(val: unknown): string {
  const raw = String(val ?? '').trim();
  if (!raw) return '';
  const cleaned = raw.replace(/^\[BATCH\]\s*/i, '').trim();
  if (cleaned.includes('|')) {
    return cleaned.split('|')[0].trim().toUpperCase();
  }
  return cleaned.toUpperCase();
}

export function computeSubRecipeUnitCostPaisa(sub: SubRecipeBatch, ingredients: Ingredient[]): number {
  const ingMap = new Map(ingredients.map((i) => [i.id, i]));
  let totalBatchCostPaisa = 0;
  for (const c of sub.components) {
    const ing = ingMap.get(c.ingredientId);
    if (!ing) continue;
    const trim = Math.min(60, Math.max(0, Number(c.trimLossPct ?? ing.defaultTrimLossPct ?? 0)));
    const yieldFactor = Math.max(0.4, (100 - trim) / 100);
    const effQty = c.qtyInBaseUnit / yieldFactor;
    totalBatchCostPaisa += effQty * ing.avgCostPaisa;
  }
  const outQty = Math.max(0.001, Number(sub.batchOutputQty || 1));
  return Math.round(totalBatchCostPaisa / outQty);
}

// Color Palette (Orion Daylight Light Mode)
const FILL_INDIGO: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4338CA' } };
const FILL_SKY: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0284C7' } };
const FILL_EMERALD: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF059669' } };
const FILL_SLATE: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF475569' } };
const FILL_SOFT_ZEBRA: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
const FILL_FORMULA_BG: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFECFDF5' } };

type ColKind = 'REQUIRED' | 'DROPDOWN' | 'FORMULA' | 'OPTIONAL';

interface ColDef {
  header: string;
  key: string;
  width: number;
  kind: ColKind;
  numFmt?: string;
}

function fillForKind(kind: ColKind): ExcelJS.Fill {
  if (kind === 'REQUIRED') return FILL_INDIGO;
  if (kind === 'DROPDOWN') return FILL_SKY;
  if (kind === 'FORMULA') return FILL_EMERALD;
  return FILL_SLATE;
}

function setupSheetHeaders(ws: ExcelJS.Worksheet, cols: ColDef[], freezeRows = 1): void {
  ws.columns = cols.map((c) => ({ header: c.header, key: c.key, width: c.width }));
  ws.views = [{ state: 'frozen', ySplit: freezeRows }];
  const headerRow = ws.getRow(1);
  headerRow.height = 28;
  cols.forEach((c, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.fill = fillForKind(c.kind);
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10, name: 'Calibri' };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      bottom: { style: 'medium', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
    };
  });
}

function styleDataRows(ws: ExcelJS.Worksheet, cols: ColDef[], startRow: number, endRow: number): void {
  for (let r = startRow; r <= endRow; r++) {
    const row = ws.getRow(r);
    cols.forEach((c, idx) => {
      const cell = row.getCell(idx + 1);
      if (c.numFmt) cell.numFmt = c.numFmt;
      if (c.kind === 'FORMULA') {
        cell.fill = FILL_FORMULA_BG;
      } else if (r % 2 === 0) {
        cell.fill = FILL_SOFT_ZEBRA;
      }
      cell.border = {
        top: { style: 'hair', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'hair', color: { argb: 'FFE2E8F0' } },
        left: { style: 'hair', color: { argb: 'FFE2E8F0' } },
        right: { style: 'hair', color: { argb: 'FFE2E8F0' } },
      };
    });
  }
}

// 28 realistic Pakistani restaurant raw ingredients for mode=sample
const SAMPLE_INGREDIENTS = [
  ['ING-001', 'Chicken Boneless Breast', 'چکن بون لیس', 'Poultry', 'kg', 780, 12, 25, 8],
  ['ING-002', 'Chicken Karahi Cut (Bone-in)', 'چکن کڑاہی کٹ', 'Poultry', 'kg', 620, 8, 40, 12],
  ['ING-003', 'Mutton Leg & Shoulder', 'مٹن گوشت', 'Meat', 'kg', 2150, 15, 20, 6],
  ['ING-004', 'Beef Undercut Qeema', 'بیف قیمہ', 'Meat', 'kg', 1350, 10, 18, 5],
  ['ING-005', 'Fresh Tomatoes (Mandi)', 'تازہ ٹماٹر', 'Produce', 'kg', 140, 8, 35, 10],
  ['ING-006', 'Red Onions (Mandi)', 'پیاز', 'Produce', 'kg', 120, 12, 45, 15],
  ['ING-007', 'Ginger Paste (Fresh)', 'ادرک پیسٹ', 'Produce', 'kg', 580, 5, 8, 2],
  ['ING-008', 'Garlic Paste (Fresh)', 'لہسن پیسٹ', 'Produce', 'kg', 520, 5, 8, 2],
  ['ING-009', 'Green Chilies', 'ہری مرچ', 'Produce', 'kg', 260, 10, 6, 2],
  ['ING-010', 'Fresh Mint & Coriander', 'پودینہ دھنیا', 'Produce', 'kg', 220, 20, 5, 1.5],
  ['ING-011', 'Cooking Oil (Canola)', 'کوکنگ آئل', 'Pantry', 'ltr', 540, 0, 60, 15],
  ['ING-012', 'Desi Ghee (Pure)', 'دیسی گھی', 'Dairy', 'kg', 2400, 0, 10, 3],
  ['ING-013', 'Fresh Yogurt (Dahi)', 'دہی', 'Dairy', 'kg', 240, 2, 25, 8],
  ['ING-014', 'Dairy Cream (Tetra)', 'فریش کریم', 'Dairy', 'ltr', 760, 0, 15, 4],
  ['ING-015', 'Cheddar Cheese Slices', 'چیڈر چیز', 'Dairy', 'kg', 1950, 0, 8, 2],
  ['ING-016', 'Fine White Flour (Maida)', 'میدہ', 'Bakery', 'kg', 175, 2, 80, 20],
  ['ING-017', 'Brioche Burger Buns', 'برگر بن', 'Bakery', 'pcs', 55, 0, 150, 40],
  ['ING-018', 'Potatoes (French Fries Cut)', 'آلو فرائز', 'Produce', 'kg', 150, 15, 50, 15],
  ['ING-019', 'Mayonnaise Commercial', 'مایونیز', 'Sauces', 'kg', 680, 0, 15, 4],
  ['ING-020', 'Tomato Ketchup Bulk', 'کیچپ', 'Sauces', 'kg', 420, 0, 15, 4],
  ['ING-021', 'Kashmiri Red Chili Powder', 'لال مرچ', 'Spices', 'kg', 1450, 0, 6, 1.5],
  ['ING-022', 'Crushed Coriander & Cumin', 'دھنیا زیرہ', 'Spices', 'kg', 1600, 0, 6, 1.5],
  ['ING-023', 'Black Pepper & Garam Masala', 'کالی مرچ مصالحہ', 'Spices', 'kg', 2800, 0, 4, 1],
  ['ING-024', 'Lemon Juice Fresh', 'لیموں رس', 'Produce', 'ltr', 450, 5, 10, 3],
  ['ING-025', 'Sugar Fine', 'چینی', 'Pantry', 'kg', 165, 0, 25, 8],
  ['ING-026', 'Carbonated Soda Water (1.5L)', 'سوڈا واٹر', 'Beverages', 'ltr', 140, 0, 45, 12],
  ['ING-027', 'Kraft Takeaway Box + Foil', 'ٹیک اوے باکس', 'Packaging', 'pcs', 48, 0, 400, 100],
  ['ING-028', 'Tamper-Evident Delivery Bag', 'ڈیلیوری بیگ', 'Packaging', 'pcs', 22, 0, 500, 120],
] as const;

const SAMPLE_SUB_RECIPES = [
  ['SUB-001', 'Lahori Karahi Masala Gravy', 'کڑاہی مصالحہ گریوی', 5, 'kg', 'ING-005 | Fresh Tomatoes (Mandi) (kg)', 3000, 'g', 8],
  ['SUB-001', 'Lahori Karahi Masala Gravy', 'کڑاہی مصالحہ گریوی', 5, 'kg', 'ING-006 | Red Onions (Mandi) (kg)', 1200, 'g', 12],
  ['SUB-001', 'Lahori Karahi Masala Gravy', 'کڑاہی مصالحہ گریوی', 5, 'kg', 'ING-011 | Cooking Oil (Canola) (ltr)', 600, 'ml', 0],
  ['SUB-001', 'Lahori Karahi Masala Gravy', 'کڑاہی مصالحہ گریوی', 5, 'kg', 'ING-007 | Ginger Paste (Fresh) (kg)', 250, 'g', 5],
  ['SUB-001', 'Lahori Karahi Masala Gravy', 'کڑاہی مصالحہ گریوی', 5, 'kg', 'ING-022 | Crushed Coriander & Cumin (kg)', 150, 'g', 0],
  ['SUB-002', 'House Garlic Mayo Sauce', 'گارلک مایو ساس', 2, 'kg', 'ING-019 | Mayonnaise Commercial (kg)', 1500, 'g', 0],
  ['SUB-002', 'House Garlic Mayo Sauce', 'گارلک مایو ساس', 2, 'kg', 'ING-008 | Garlic Paste (Fresh) (kg)', 200, 'g', 5],
  ['SUB-002', 'House Garlic Mayo Sauce', 'گارلک مایو ساس', 2, 'kg', 'ING-014 | Dairy Cream (Tetra) (ltr)', 300, 'ml', 0],
  ['SUB-003', 'BBQ Malai Boti Marinade', 'ملائی بوٹی میرینیشن', 3, 'kg', 'ING-013 | Fresh Yogurt (Dahi) (kg)', 1500, 'g', 2],
  ['SUB-003', 'BBQ Malai Boti Marinade', 'ملائی بوٹی میرینیشن', 3, 'kg', 'ING-014 | Dairy Cream (Tetra) (ltr)', 1000, 'ml', 0],
  ['SUB-003', 'BBQ Malai Boti Marinade', 'ملائی بوٹی میرینیشن', 3, 'kg', 'ING-023 | Black Pepper & Garam Masala (kg)', 120, 'g', 0],
  ['SUB-004', 'Fresh Mint Chutney Base', 'پودینہ چٹنی', 2, 'ltr', 'ING-010 | Fresh Mint & Coriander (kg)', 600, 'g', 20],
  ['SUB-004', 'Fresh Mint Chutney Base', 'پودینہ چٹنی', 2, 'ltr', 'ING-013 | Fresh Yogurt (Dahi) (kg)', 1400, 'g', 2],
] as const;

const SAMPLE_MENU_ITEMS = [
  ['SKU-001', 'Crispy Zinger Burger', 'کرسپی زنگر برگر', 'Burgers', 550, 480, 'Fryer', 8, '896100000101', 'Gluten,Dairy', 'ING-027', 'YES', 'NO'],
  ['SKU-002', 'Lahori Chicken Karahi (Full)', 'لاہوری چکن کڑاہی', 'Karahi', 1850, 1650, 'Karahi', 18, '896100000102', 'None', 'ING-027', 'YES', 'NO'],
  ['SKU-003', 'Chicken Malai Boti Platter', 'چکن ملائی بوٹی', 'BBQ', 920, 850, 'Grill', 14, '896100000103', 'Dairy', 'ING-027', 'YES', 'NO'],
  ['SKU-004', 'Garlic Roghni Naan', 'گارلک روغنی نان', 'Sides', 110, 0, 'Tandoor', 4, '896100000104', 'Gluten', 'ING-028', 'YES', 'NO'],
  ['SKU-005', 'Masala Loaded Fries', 'مصالحہ لوڈڈ فرائز', 'Sides', 320, 280, 'Fryer', 6, '896100000105', 'Dairy', 'ING-027', 'NO', 'NO'],
  ['SKU-006', 'Fresh Mint Margarita', 'فریش منٹ مارگریٹا', 'Drinks', 260, 220, 'Drinks', 3, '896100000106', 'None', 'ING-028', 'YES', 'NO'],
] as const;

const SAMPLE_BOM_ROWS = [
  ['SKU-001 | Crispy Zinger Burger', 'ING-001 | Chicken Boneless Breast (kg)', 150, 'g', '', 'ALL', 'Crispy thigh/breast fillet'],
  ['SKU-001 | Crispy Zinger Burger', 'ING-017 | Brioche Burger Buns (pcs)', 1, 'pcs', '', 'ALL', 'Toasted bun'],
  ['SKU-001 | Crispy Zinger Burger', '[BATCH] SUB-002 | House Garlic Mayo Sauce (kg)', 35, 'g', 0, 'ALL', 'Signature sauce'],
  ['SKU-001 | Crispy Zinger Burger', 'ING-015 | Cheddar Cheese Slices (kg)', 25, 'g', 0, 'ALL', '1 cheese slice'],
  ['SKU-001 | Crispy Zinger Burger', 'ING-011 | Cooking Oil (Canola) (ltr)', 40, 'ml', 0, 'ALL', 'Frying oil absorption'],
  ['SKU-001 | Crispy Zinger Burger', 'ING-027 | Kraft Takeaway Box + Foil (pcs)', 1, 'pcs', 0, 'TAKEAWAY_DELIVERY', 'Delivery/Takeaway packaging only'],
  ['SKU-002 | Lahori Chicken Karahi (Full)', 'ING-002 | Chicken Karahi Cut (Bone-in) (kg)', 950, 'g', '', 'ALL', '1kg live cut'],
  ['SKU-002 | Lahori Chicken Karahi (Full)', '[BATCH] SUB-001 | Lahori Karahi Masala Gravy (kg)', 380, 'g', 0, 'ALL', 'Prepped gravy base'],
  ['SKU-002 | Lahori Chicken Karahi (Full)', 'ING-012 | Desi Ghee (Pure) (kg)', 45, 'g', 0, 'ALL', 'Final tarka'],
  ['SKU-002 | Lahori Chicken Karahi (Full)', 'ING-009 | Green Chilies (kg)', 30, 'g', '', 'ALL', 'Garnish'],
  ['SKU-002 | Lahori Chicken Karahi (Full)', 'ING-027 | Kraft Takeaway Box + Foil (pcs)', 2, 'pcs', 0, 'TAKEAWAY_DELIVERY', 'Dual foil containers'],
  ['SKU-003 | Chicken Malai Boti Platter', 'ING-001 | Chicken Boneless Breast (kg)', 350, 'g', '', 'ALL', '8 boneless cubes'],
  ['SKU-003 | Chicken Malai Boti Platter', '[BATCH] SUB-003 | BBQ Malai Boti Marinade (kg)', 140, 'g', 0, 'ALL', 'Overnight marinade'],
  ['SKU-003 | Chicken Malai Boti Platter', '[BATCH] SUB-004 | Fresh Mint Chutney Base (ltr)', 60, 'ml', 0, 'ALL', 'Side dip'],
  ['SKU-003 | Chicken Malai Boti Platter', 'ING-027 | Kraft Takeaway Box + Foil (pcs)', 1, 'pcs', 0, 'TAKEAWAY_DELIVERY', 'BBQ foil box'],
  ['SKU-004 | Garlic Roghni Naan', 'ING-016 | Fine White Flour (Maida) (kg)', 160, 'g', '', 'ALL', 'Dough ball'],
  ['SKU-004 | Garlic Roghni Naan', 'ING-012 | Desi Ghee (Pure) (kg)', 12, 'g', 0, 'ALL', 'Brushed ghee'],
  ['SKU-005 | Masala Loaded Fries', 'ING-018 | Potatoes (French Fries Cut) (kg)', 280, 'g', '', 'ALL', 'Skin-on cut'],
  ['SKU-005 | Masala Loaded Fries', '[BATCH] SUB-002 | House Garlic Mayo Sauce (kg)', 45, 'g', 0, 'ALL', 'Drizzle'],
  ['SKU-005 | Masala Loaded Fries', 'ING-027 | Kraft Takeaway Box + Foil (pcs)', 1, 'pcs', 0, 'TAKEAWAY_DELIVERY', 'Fries box'],
  ['SKU-006 | Fresh Mint Margarita', 'ING-010 | Fresh Mint & Coriander (kg)', 25, 'g', '', 'ALL', 'Fresh mint leaves'],
  ['SKU-006 | Fresh Mint Margarita', 'ING-024 | Lemon Juice Fresh (ltr)', 40, 'ml', '', 'ALL', 'Fresh squeeze'],
  ['SKU-006 | Fresh Mint Margarita', 'ING-026 | Carbonated Soda Water (1.5L) (ltr)', 250, 'ml', 0, 'ALL', 'Chilled soda'],
  ['SKU-006 | Fresh Mint Margarita', 'ING-025 | Sugar Fine (kg)', 20, 'g', 0, 'ALL', 'Simple syrup'],
] as const;

function buildReadmeSheet(wb: ExcelJS.Workbook, tenantSlug: string, mode: DownloadMode): void {
  const ws = wb.addWorksheet('00_README_Import_Order');
  ws.columns = [
    { header: 'Step / Order', key: 'step', width: 16 },
    { header: 'Sheet Name', key: 'sheet', width: 28 },
    { header: 'PRD Module', key: 'mod', width: 16 },
    { header: 'Upsert Key (Idempotent)', key: 'key', width: 34 },
    { header: 'Notes & Validation Rules', key: 'notes', width: 64 },
  ];
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  const hdr = ws.getRow(1);
  hdr.height = 28;
  hdr.eachCell((cell) => {
    cell.fill = FILL_INDIGO;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
  });

  ws.addRow({
    step: 'LEGEND',
    sheet: 'HEADER COLOR GUIDE',
    mod: `Mode: ${mode.toUpperCase()}`,
    key: `Tenant: ${tenantSlug}`,
    notes: 'INDIGO = Required Input | SKY BLUE = Dropdown Picker | EMERALD = Auto Formula (Do Not Overwrite) | SLATE = Optional',
  });
  ws.addRow({
    step: 'MONEY RULE',
    sheet: 'ALL PKR COLUMNS',
    mod: 'CORE',
    key: 'Enter PKR (e.g. 690 or 45.50)',
    notes: 'Backend converts PKR -> integer paisa (Math.round(pkr * 100)). Never type "Rs." inside numeric cells.',
  });

  TEMPLATE_CATALOG.forEach((t, idx) => {
    ws.addRow({
      step: String(idx + 1).padStart(2, '0'),
      sheet: t.sheetName,
      mod: t.prdModule,
      key: t.upsertKey,
      notes: t.description,
    });
  });
}

function buildUnifiedLookupSheet(
  wb: ExcelJS.Workbook,
  hasIngSheet: boolean,
  hasSubSheet: boolean,
  liveIngredients: { code: string; name: string; unit: string; costPkr: number; trimPct: number }[],
  liveSubRecipes: { code: string; name: string; unit: string; costPkr: number }[]
): void {
  const ws = wb.addWorksheet('99_Unified_Lookup_List');
  const cols: ColDef[] = [
    { header: 'lookup_label', key: 'label', width: 42, kind: 'FORMULA' },
    { header: 'code', key: 'code', width: 16, kind: 'FORMULA' },
    { header: 'source_type', key: 'sourceType', width: 14, kind: 'FORMULA' },
    { header: 'base_unit', key: 'baseUnit', width: 12, kind: 'FORMULA' },
    { header: 'unit_cost_pkr', key: 'unitCostPkr', width: 16, kind: 'FORMULA', numFmt: '#,##0.00' },
    { header: 'default_trim_pct', key: 'defaultTrimPct', width: 16, kind: 'FORMULA', numFmt: '0.0' },
  ];
  setupSheetHeaders(ws, cols);

  let rowIdx = 2;
  if (hasIngSheet) {
    // Reference rows 2..120 from 02_Ingredients_Master
    for (let i = 2; i <= 80; i++) {
      ws.getRow(rowIdx).values = [
        { formula: `IF('02_Ingredients_Master'!A${i}="","",'02_Ingredients_Master'!J${i})` },
        { formula: `IF('02_Ingredients_Master'!A${i}="","",'02_Ingredients_Master'!A${i})` },
        { formula: `IF('02_Ingredients_Master'!A${i}="","","RAW")` },
        { formula: `IF('02_Ingredients_Master'!A${i}="","",'02_Ingredients_Master'!E${i})` },
        { formula: `IF('02_Ingredients_Master'!A${i}="",0,'02_Ingredients_Master'!F${i})` },
        { formula: `IF('02_Ingredients_Master'!A${i}="",0,'02_Ingredients_Master'!G${i})` },
      ];
      rowIdx++;
    }
  } else {
    for (const ing of liveIngredients) {
      ws.getRow(rowIdx).values = [
        `${ing.code} | ${ing.name} (${ing.unit})`,
        ing.code,
        'RAW',
        ing.unit,
        ing.costPkr,
        ing.trimPct,
      ];
      rowIdx++;
    }
  }

  if (hasSubSheet) {
    for (let s = 2; s <= 40; s++) {
      ws.getRow(rowIdx).values = [
        { formula: `IF('03_SubRecipes_Batches'!A${s}="","","[BATCH] "&'03_SubRecipes_Batches'!A${s}&" | "&'03_SubRecipes_Batches'!B${s}&" ("&'03_SubRecipes_Batches'!E${s}&")")` },
        { formula: `IF('03_SubRecipes_Batches'!A${s}="","",'03_SubRecipes_Batches'!A${s})` },
        { formula: `IF('03_SubRecipes_Batches'!A${s}="","","SUB_RECIPE")` },
        { formula: `IF('03_SubRecipes_Batches'!A${s}="","",'03_SubRecipes_Batches'!E${s})` },
        { formula: `IF('03_SubRecipes_Batches'!A${s}="",0,'03_SubRecipes_Batches'!L${s})` },
        0,
      ];
      rowIdx++;
    }
  } else {
    for (const sub of liveSubRecipes) {
      ws.getRow(rowIdx).values = [
        `[BATCH] ${sub.code} | ${sub.name} (${sub.unit})`,
        sub.code,
        'SUB_RECIPE',
        sub.unit,
        sub.costPkr,
        0,
      ];
      rowIdx++;
    }
  }

  ws.state = 'hidden';
}

export async function buildExcelWorkbookBuffer(params: {
  key: string;
  mode: DownloadMode;
  db: RektrsDatabase;
  tenantSlug: string;
}): Promise<{ buffer: Buffer; filename: string }> {
  const { key, mode, db, tenantSlug } = params;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Zill Bill Restaurant OS (v3.1)';
  wb.created = new Date();

  const includeAll = key === 'master_all';
  const includeRecipesBundle = key === 'recipes_bundle';
  const want = (k: string) =>
    includeAll ||
    (includeRecipesBundle && ['ingredients', 'sub_recipes', 'menu_sections', 'menu_items', 'recipes_bom', 'dish_costing_qa'].includes(k)) ||
    key === k;

  // Prepare live ingredient & sub-recipe helpers for blank/export_live dropdowns
  const liveIngredients = db.ingredients.map((ing, idx) => ({
    id: ing.id,
    code: ing.code || `ING-${String(idx + 1).padStart(3, '0')}`,
    name: ing.name,
    urduName: ing.urduName || '',
    category: ing.category || 'Kitchen',
    unit: ing.unit,
    costPkr: Number((ing.avgCostPaisa / 100).toFixed(2)),
    trimPct: ing.defaultTrimLossPct ?? 0,
    stockQty: ing.stockQty,
    reorderLevel: ing.reorderLevel,
  }));

  const liveSubRecipes = (db.subRecipes || []).map((sr, idx) => ({
    id: sr.id,
    code: sr.code || `SUB-${String(idx + 1).padStart(3, '0')}`,
    name: sr.name,
    urduName: sr.urduName || '',
    unit: sr.batchUnit,
    batchOutputQty: sr.batchOutputQty,
    costPkr: Number((computeSubRecipeUnitCostPaisa(sr, db.ingredients) / 100).toFixed(2)),
    components: sr.components,
  }));

  const liveMenuItems = db.catalog.map((m, idx) => ({
    id: m.id,
    code: m.code || `SKU-${String(idx + 1).padStart(3, '0')}`,
    name: m.name,
    urduName: m.urduName || '',
    category: m.category,
    pricePkr: Number((m.pricePaisa / 100).toFixed(2)),
    happyHourPkr: m.happyHourPricePaisa ? Number((m.happyHourPricePaisa / 100).toFixed(2)) : 0,
    station: m.station,
    prepMinutes: m.prepMinutes,
    barcode: m.barcode,
    allergens: (m.allergens || []).join(','),
    deliveryPkg: m.deliveryPackagingIngredientId || 'ING-027',
    isQuickKey: m.isQuickKey ? 'YES' : 'NO',
    soldOut86: m.soldOut86 ? 'YES' : 'NO',
    recipe: m.recipe || [],
  }));

  buildReadmeSheet(wb, tenantSlug, mode);

  // 01_Branches_Tables
  if (want('branches_tables')) {
    const ws = wb.addWorksheet('01_Branches_Tables');
    const cols: ColDef[] = [
      { header: 'branch_name', key: 'branchName', width: 24, kind: 'REQUIRED' },
      { header: 'floor_zone', key: 'floorZone', width: 16, kind: 'REQUIRED' },
      { header: 'table_code', key: 'tableCode', width: 14, kind: 'REQUIRED' },
      { header: 'seats', key: 'seats', width: 10, kind: 'REQUIRED' },
      { header: 'shape', key: 'shape', width: 14, kind: 'DROPDOWN' },
      { header: 'qr_pin_4digit', key: 'qrPin', width: 14, kind: 'OPTIONAL' },
      { header: 'geo_lat', key: 'lat', width: 14, kind: 'OPTIONAL' },
      { header: 'geo_lng', key: 'lng', width: 14, kind: 'OPTIONAL' },
    ];
    setupSheetHeaders(ws, cols);
    if (mode === 'sample') {
      ws.addRow(['Gulberg Flagship Branch', 'Main Hall', 'T-01', 4, 'ROUND', '1042', 31.5112, 74.3511]);
      ws.addRow(['Gulberg Flagship Branch', 'Main Hall', 'T-02', 6, 'RECTANGLE', '2088', 31.5112, 74.3511]);
      ws.addRow(['Gulberg Flagship Branch', 'Family VIP', 'VIP-01', 10, 'RECTANGLE', '9911', 31.5112, 74.3511]);
    } else if (mode === 'export_live') {
      for (const t of db.tables) {
        ws.addRow([db.branchName, t.zone, t.name, t.seats, 'RECTANGLE', '1001', 31.5112, 74.3511]);
      }
    }
    const maxR = Math.max(ws.rowCount + 100, 105);
    for (let r = 2; r <= maxR; r++) {
      ws.getCell(`E${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"ROUND,RECTANGLE,BOOTH,OUTDOOR"'] };
    }
    styleDataRows(ws, cols, 2, Math.min(maxR, 120));
  }

  // 02_Ingredients_Master
  if (want('ingredients')) {
    const ws = wb.addWorksheet('02_Ingredients_Master');
    const cols: ColDef[] = [
      { header: 'ingredient_code', key: 'code', width: 16, kind: 'REQUIRED' },
      { header: 'ingredient_name', key: 'name', width: 28, kind: 'REQUIRED' },
      { header: 'urdu_name', key: 'urdu', width: 20, kind: 'OPTIONAL' },
      { header: 'category', key: 'category', width: 14, kind: 'DROPDOWN' },
      { header: 'base_unit', key: 'unit', width: 12, kind: 'DROPDOWN' },
      { header: 'purchase_cost_pkr', key: 'costPkr', width: 18, kind: 'REQUIRED', numFmt: '#,##0.00' },
      { header: 'default_trim_loss_%', key: 'trimPct', width: 18, kind: 'OPTIONAL', numFmt: '0.0' },
      { header: 'opening_stock_qty', key: 'stockQty', width: 18, kind: 'REQUIRED', numFmt: '#,##0.00' },
      { header: 'reorder_level', key: 'reorder', width: 14, kind: 'REQUIRED', numFmt: '#,##0.00' },
      { header: 'dropdown_label', key: 'label', width: 38, kind: 'FORMULA' },
    ];
    setupSheetHeaders(ws, cols);
    if (mode === 'sample') {
      SAMPLE_INGREDIENTS.forEach((row) => {
        const r = ws.addRow([...row, '']);
        r.getCell(10).value = { formula: `IF(A${r.number}="","",A${r.number}&" | "&B${r.number}&" ("&E${r.number}&")")`, result: `${row[0]} | ${row[1]} (${row[4]})` };
      });
    } else if (mode === 'export_live') {
      liveIngredients.forEach((ing) => {
        const r = ws.addRow([ing.code, ing.name, ing.urduName, ing.category, ing.unit, ing.costPkr, ing.trimPct, ing.stockQty, ing.reorderLevel, '']);
        r.getCell(10).value = { formula: `IF(A${r.number}="","",A${r.number}&" | "&B${r.number}&" ("&E${r.number}&")")`, result: `${ing.code} | ${ing.name} (${ing.unit})` };
      });
    }
    const startBlank = ws.rowCount + 1;
    const endRow = Math.max(startBlank + 99, 105);
    for (let r = startBlank; r <= endRow; r++) {
      ws.getCell(`J${r}`).value = { formula: `IF(A${r}="","",A${r}&" | "&B${r}&" ("&E${r}&")")` };
    }
    for (let r = 2; r <= endRow; r++) {
      ws.getCell(`D${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"Poultry,Meat,Produce,Dairy,Pantry,Bakery,Sauces,Spices,Beverages,Packaging,Kitchen"'] };
      ws.getCell(`E${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"kg,ltr,pcs"'] };
    }
    styleDataRows(ws, cols, 2, endRow);
  }

  // 03_SubRecipes_Batches
  if (want('sub_recipes')) {
    const ws = wb.addWorksheet('03_SubRecipes_Batches');
    const cols: ColDef[] = [
      { header: 'sub_recipe_code', key: 'code', width: 16, kind: 'REQUIRED' },
      { header: 'batch_name', key: 'name', width: 28, kind: 'REQUIRED' },
      { header: 'urdu_name', key: 'urdu', width: 20, kind: 'OPTIONAL' },
      { header: 'batch_output_qty', key: 'outQty', width: 16, kind: 'REQUIRED', numFmt: '#,##0.00' },
      { header: 'batch_unit', key: 'outUnit', width: 12, kind: 'DROPDOWN' },
      { header: 'raw_ingredient_picker', key: 'ingPicker', width: 36, kind: 'DROPDOWN' },
      { header: 'usage_qty', key: 'usageQty', width: 12, kind: 'REQUIRED', numFmt: '#,##0.###' },
      { header: 'usage_unit', key: 'usageUnit', width: 12, kind: 'DROPDOWN' },
      { header: 'trim_loss_%', key: 'trimPct', width: 12, kind: 'OPTIONAL', numFmt: '0.0' },
      { header: 'base_qty_auto', key: 'baseQty', width: 14, kind: 'FORMULA', numFmt: '#,##0.####' },
      { header: 'line_cost_pkr', key: 'lineCost', width: 14, kind: 'FORMULA', numFmt: '#,##0.00' },
      { header: 'batch_unit_cost_pkr', key: 'unitCost', width: 18, kind: 'FORMULA', numFmt: '#,##0.00' },
    ];
    setupSheetHeaders(ws, cols);
    if (mode === 'sample') {
      SAMPLE_SUB_RECIPES.forEach((row) => {
        const r = ws.addRow([...row, '', '', '']);
        const rn = r.number;
        r.getCell(10).value = { formula: `IF(G${rn}="",0,IF(OR(H${rn}="g",H${rn}="ml"),G${rn}/1000,G${rn}))` };
        r.getCell(11).value = { formula: `IF(F${rn}="",0,J${rn}/MAX(0.4,(100-N(I${rn}))/100)*IFERROR(VLOOKUP(LEFT(F${rn},FIND(" |",F${rn})-1),'02_Ingredients_Master'!$A$2:$F$120,6,FALSE),0))` };
        r.getCell(12).value = { formula: `IF(A${rn}="",0,SUMIF($A$2:$A$120,A${rn},$K$2:$K$120)/MAX(0.001,D${rn}))` };
      });
    } else if (mode === 'export_live') {
      const ingById = new Map(liveIngredients.map((i) => [i.id, i]));
      liveSubRecipes.forEach((sr) => {
        sr.components.forEach((c) => {
          const ing = ingById.get(c.ingredientId);
          const picker = ing ? `${ing.code} | ${ing.name} (${ing.unit})` : c.ingredientId;
          const uUnit = c.usageUnit || ing?.unit || 'kg';
          const uQty = c.displayQty ?? c.qtyInBaseUnit;
          const r = ws.addRow([sr.code, sr.name, sr.urduName, sr.batchOutputQty, sr.unit, picker, uQty, uUnit, c.trimLossPct ?? 0, '', '', '']);
          const rn = r.number;
          r.getCell(10).value = { formula: `IF(G${rn}="",0,IF(OR(H${rn}="g",H${rn}="ml"),G${rn}/1000,G${rn}))` };
          r.getCell(11).value = { formula: `IF(F${rn}="",0,J${rn}/MAX(0.4,(100-N(I${rn}))/100)*IFERROR(VLOOKUP(LEFT(F${rn},FIND(" |",F${rn})-1),'02_Ingredients_Master'!$A$2:$F$120,6,FALSE),0))` };
          r.getCell(12).value = { formula: `IF(A${rn}="",0,SUMIF($A$2:$A$120,A${rn},$K$2:$K$120)/MAX(0.001,D${rn}))` };
        });
      });
    }
    const existingRows = ws.rowCount;
    const endRow = Math.max(existingRows + 100, 110);
    for (let r = 2; r <= endRow; r++) {
      ws.getCell(`E${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"kg,ltr,pcs"'] };
      ws.getCell(`H${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"g,kg,ml,ltr,pcs"'] };
      if (want('ingredients')) {
        ws.getCell(`F${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ["='02_Ingredients_Master'!$J$2:$J$120"] };
      }
      if (r > existingRows) {
        ws.getCell(`J${r}`).value = { formula: `IF(G${r}="",0,IF(OR(H${r}="g",H${r}="ml"),G${r}/1000,G${r}))` };
        ws.getCell(`K${r}`).value = { formula: `IF(F${r}="",0,J${r}/MAX(0.4,(100-N(I${r}))/100)*IFERROR(VLOOKUP(LEFT(F${r},FIND(" |",F${r})-1),'02_Ingredients_Master'!$A$2:$F$120,6,FALSE),0))` };
        ws.getCell(`L${r}`).value = { formula: `IF(A${r}="",0,SUMIF($A$2:$A$120,A${r},$K$2:$K$120)/MAX(0.001,D${r}))` };
      }
    }
    styleDataRows(ws, cols, 2, endRow);
  }


  // 04A_Menu_Sections
  if (want('menu_sections')) {
    const ws = wb.addWorksheet('04A_Menu_Sections');
    const cols: ColDef[] = [
      { header: 'section_name', key: 'name', width: 24, kind: 'REQUIRED' },
      { header: 'urdu_name', key: 'urdu', width: 22, kind: 'OPTIONAL' },
      { header: 'sort_order', key: 'sortOrder', width: 14, kind: 'OPTIONAL' },
      { header: 'default_station', key: 'station', width: 16, kind: 'DROPDOWN' },
      { header: 'active', key: 'active', width: 12, kind: 'DROPDOWN' },
    ];
    setupSheetHeaders(ws, cols);
    const rows = mode === 'export_live' ? ensureMenuSections(db) : DEFAULT_MENU_SECTIONS;
    if (mode !== 'blank') rows.forEach((s) => ws.addRow([s.name, s.urduName || '', s.sortOrder, s.station || '', s.active ? 'YES' : 'NO']));
    const endRow = Math.max(ws.rowCount + 60, 70);
    for (let r = 2; r <= endRow; r++) {
      ws.getCell(`D${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"Grill,Tandoor,Fryer,Drinks,Karahi"'] };
      ws.getCell(`E${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"YES,NO"'] };
    }
    styleDataRows(ws, cols, 2, endRow);
  }

  // 04_Menu_Items_Master
  if (want('menu_items')) {
    const ws = wb.addWorksheet('04_Menu_Items_Master');
    const cols: ColDef[] = [
      { header: 'item_code', key: 'code', width: 14, kind: 'REQUIRED' },
      { header: 'item_name', key: 'name', width: 28, kind: 'REQUIRED' },
      { header: 'urdu_name', key: 'urdu', width: 22, kind: 'OPTIONAL' },
      { header: 'category', key: 'category', width: 14, kind: 'DROPDOWN' },
      { header: 'base_price_pkr', key: 'pricePkr', width: 16, kind: 'REQUIRED', numFmt: '#,##0.00' },
      { header: 'happy_hour_price_pkr', key: 'hhPkr', width: 18, kind: 'OPTIONAL', numFmt: '#,##0.00' },
      { header: 'kds_station', key: 'station', width: 14, kind: 'DROPDOWN' },
      { header: 'prep_minutes', key: 'prepMin', width: 14, kind: 'REQUIRED' },
      { header: 'barcode_ean', key: 'barcode', width: 16, kind: 'OPTIONAL' },
      { header: 'allergens', key: 'allergens', width: 18, kind: 'OPTIONAL' },
      { header: 'delivery_packaging_ing', key: 'pkgIng', width: 20, kind: 'OPTIONAL' },
      { header: 'is_quick_key', key: 'quickKey', width: 14, kind: 'DROPDOWN' },
      { header: 'sold_out_86', key: 'soldOut', width: 14, kind: 'DROPDOWN' },
      { header: 'menu_dropdown_label', key: 'label', width: 36, kind: 'FORMULA' },
    ];
    setupSheetHeaders(ws, cols);
    if (mode === 'sample') {
      SAMPLE_MENU_ITEMS.forEach((row) => {
        const r = ws.addRow([...row, '']);
        r.getCell(14).value = { formula: `IF(A${r.number}="","",A${r.number}&" | "&B${r.number})`, result: `${row[0]} | ${row[1]}` };
      });
    } else if (mode === 'export_live') {
      liveMenuItems.forEach((m) => {
        const r = ws.addRow([
          m.code, m.name, m.urduName, m.category, m.pricePkr, m.happyHourPkr,
          m.station, m.prepMinutes, m.barcode, m.allergens, m.deliveryPkg,
          m.isQuickKey, m.soldOut86, '',
        ]);
        r.getCell(14).value = { formula: `IF(A${r.number}="","",A${r.number}&" | "&B${r.number})`, result: `${m.code} | ${m.name}` };
      });
    }
    const existingRows = ws.rowCount;
    const endRow = Math.max(existingRows + 100, 108);
    for (let r = 2; r <= endRow; r++) {
      ws.getCell(`D${r}`).dataValidation = { type: 'list', allowBlank: true, showErrorMessage: false, formulae: [want('menu_sections') ? "='04A_Menu_Sections'!$A$2:$A$70" : `"${ensureMenuSections(db).map((s) => s.name.replace(/,/g, ' ')).join(',')}"`] };
      ws.getCell(`G${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"Grill,Tandoor,Fryer,Drinks,Karahi"'] };
      ws.getCell(`L${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"YES,NO"'] };
      ws.getCell(`M${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"YES,NO"'] };
      if (r > existingRows) {
        ws.getCell(`N${r}`).value = { formula: `IF(A${r}="","",A${r}&" | "&B${r})` };
      }
    }
    styleDataRows(ws, cols, 2, endRow);
  }

  // 05_Modifiers
  if (want('modifiers')) {
    const ws = wb.addWorksheet('05_Modifiers');
    const cols: ColDef[] = [
      { header: 'group_code', key: 'groupCode', width: 16, kind: 'REQUIRED' },
      { header: 'group_name', key: 'groupName', width: 22, kind: 'REQUIRED' },
      { header: 'apply_to_scope', key: 'scope', width: 22, kind: 'REQUIRED' },
      { header: 'min_select', key: 'minSel', width: 12, kind: 'REQUIRED' },
      { header: 'max_select', key: 'maxSel', width: 12, kind: 'REQUIRED' },
      { header: 'option_label', key: 'optLabel', width: 22, kind: 'REQUIRED' },
      { header: 'urdu_kds_badge', key: 'urduBadge', width: 18, kind: 'OPTIONAL' },
      { header: 'badge_color', key: 'color', width: 12, kind: 'DROPDOWN' },
      { header: 'extra_price_pkr', key: 'extraPkr', width: 16, kind: 'REQUIRED', numFmt: '#,##0.00' },
      { header: 'deplete_ingredient_code', key: 'depIng', width: 20, kind: 'OPTIONAL' },
      { header: 'deplete_qty', key: 'depQty', width: 12, kind: 'OPTIONAL' },
    ];
    setupSheetHeaders(ws, cols);
    if (mode === 'sample') {
      ws.addRow(['MOD-SPICE', 'Spice Level', 'CATEGORY:Karahi', 1, 1, 'Extra Spicy (Mirch Tez)', 'مرچ تیز', 'red', 0, '', 0]);
      ws.addRow(['MOD-ADDON', 'Burger Add-Ons', 'SKU-001', 0, 3, 'Extra Cheddar Slice', 'ایکسٹرا چیز', 'amber', 80, 'ING-015', 0.025]);
    }
    const endRow = Math.max(ws.rowCount + 100, 105);
    for (let r = 2; r <= endRow; r++) {
      ws.getCell(`H${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"red,amber,purple,emerald,slate"'] };
    }
    styleDataRows(ws, cols, 2, endRow);
  }

  // 06_Recipe_BOM_Tagger
  if (want('recipes_bom')) {
    const ws = wb.addWorksheet('06_Recipe_BOM_Tagger');
    const cols: ColDef[] = [
      { header: 'menu_dish_picker', key: 'dishPicker', width: 34, kind: 'DROPDOWN' },
      { header: 'ingredient_or_subrecipe_picker', key: 'ingPicker', width: 42, kind: 'DROPDOWN' },
      { header: 'usage_qty', key: 'usageQty', width: 12, kind: 'REQUIRED', numFmt: '#,##0.###' },
      { header: 'usage_unit', key: 'usageUnit', width: 12, kind: 'DROPDOWN' },
      { header: 'trim_loss_%_override', key: 'trimPct', width: 18, kind: 'OPTIONAL', numFmt: '0.0' },
      { header: 'channel_scope', key: 'channelScope', width: 20, kind: 'DROPDOWN' },
      { header: 'kitchen_note', key: 'note', width: 28, kind: 'OPTIONAL' },
      { header: 'item_code_auto', key: 'itemCode', width: 14, kind: 'FORMULA' },
      { header: 'ing_or_sub_code_auto', key: 'ingCode', width: 18, kind: 'FORMULA' },
      { header: 'source_type_auto', key: 'sourceType', width: 14, kind: 'FORMULA' },
      { header: 'base_qty_auto', key: 'baseQty', width: 14, kind: 'FORMULA', numFmt: '#,##0.####' },
      { header: 'eff_qty_with_waste', key: 'effQty', width: 18, kind: 'FORMULA', numFmt: '#,##0.####' },
      { header: 'unit_cost_pkr', key: 'unitCost', width: 14, kind: 'FORMULA', numFmt: '#,##0.00' },
      { header: 'line_cost_pkr', key: 'lineCost', width: 14, kind: 'FORMULA', numFmt: '#,##0.00' },
    ];
    setupSheetHeaders(ws, cols);

    const applyBomFormulas = (rn: number) => {
      ws.getCell(`H${rn}`).value = { formula: `IF(A${rn}="","",IFERROR(LEFT(A${rn},FIND(" |",A${rn})-1),A${rn}))` };
      ws.getCell(`I${rn}`).value = { formula: `IF(B${rn}="","",IFERROR(VLOOKUP(B${rn},'99_Unified_Lookup_List'!$A$2:$F$140,2,FALSE),""))` };
      ws.getCell(`J${rn}`).value = { formula: `IF(B${rn}="","",IFERROR(VLOOKUP(B${rn},'99_Unified_Lookup_List'!$A$2:$F$140,3,FALSE),"RAW"))` };
      ws.getCell(`K${rn}`).value = { formula: `IF(C${rn}="",0,IF(OR(D${rn}="g",D${rn}="ml"),C${rn}/1000,C${rn}))` };
      ws.getCell(`L${rn}`).value = { formula: `IF(K${rn}=0,0,K${rn}/MAX(0.4,(100-IF(E${rn}="",IFERROR(VLOOKUP(B${rn},'99_Unified_Lookup_List'!$A$2:$F$140,6,FALSE),0),E${rn}))/100))` };
      ws.getCell(`M${rn}`).value = { formula: `IF(B${rn}="",0,IFERROR(VLOOKUP(B${rn},'99_Unified_Lookup_List'!$A$2:$F$140,5,FALSE),0))` };
      ws.getCell(`N${rn}`).value = { formula: `ROUND(L${rn}*M${rn},2)` };
    };

    if (mode === 'sample') {
      SAMPLE_BOM_ROWS.forEach((row) => {
        const r = ws.addRow([...row, '', '', '', '', '', '', '']);
        applyBomFormulas(r.number);
      });
    } else if (mode === 'export_live') {
      const ingById = new Map(liveIngredients.map((i) => [i.id, i]));
      const subById = new Map(liveSubRecipes.map((s) => [s.id, s]));
      liveMenuItems.forEach((m) => {
        m.recipe.forEach((rc) => {
          let picker = rc.ingredientId;
          let uUnit = rc.usageUnit || 'kg';
          let uQty = rc.displayQty ?? rc.qtyPerUnit;
          if (rc.sourceType === 'SUB_RECIPE' && rc.subRecipeId) {
            const sub = subById.get(rc.subRecipeId);
            if (sub) {
              picker = `[BATCH] ${sub.code} | ${sub.name} (${sub.unit})`;
              if (!rc.usageUnit) uUnit = sub.unit;
            }
          } else {
            const ing = ingById.get(rc.ingredientId);
            if (ing) {
              picker = `${ing.code} | ${ing.name} (${ing.unit})`;
              if (!rc.usageUnit) uUnit = ing.unit;
            }
          }
          const r = ws.addRow([
            `${m.code} | ${m.name}`,
            picker,
            uQty,
            uUnit,
            rc.trimLossPct ?? '',
            rc.channelScope || 'ALL',
            rc.prepNote || '',
            '', '', '', '', '', '', '',
          ]);
          applyBomFormulas(r.number);
        });
      });
    }

    const existingRows = ws.rowCount;
    const endRow = Math.max(existingRows + 100, 120);
    for (let r = 2; r <= endRow; r++) {
      if (want('menu_items')) {
        ws.getCell(`A${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ["='04_Menu_Items_Master'!$N$2:$N$120"] };
      }
      ws.getCell(`B${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ["='99_Unified_Lookup_List'!$A$2:$A$140"] };
      ws.getCell(`D${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"g,kg,ml,ltr,pcs"'] };
      ws.getCell(`F${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"ALL,DINE_IN_ONLY,TAKEAWAY_DELIVERY,DELIVERY_ONLY"'] };
      if (r > existingRows) {
        applyBomFormulas(r);
      }
    }
    styleDataRows(ws, cols, 2, endRow);
  }

  // 07_Dish_Costing_QA (Read-Only QA Sheet)
  if (want('dish_costing_qa') && want('menu_items') && want('recipes_bom')) {
    const ws = wb.addWorksheet('07_Dish_Costing_QA');
    const cols: ColDef[] = [
      { header: 'item_code', key: 'code', width: 14, kind: 'FORMULA' },
      { header: 'dish_name', key: 'name', width: 28, kind: 'FORMULA' },
      { header: 'selling_price_pkr', key: 'price', width: 16, kind: 'FORMULA', numFmt: '#,##0.00' },
      { header: 'tagged_ingredients_count', key: 'cnt', width: 22, kind: 'FORMULA' },
      { header: 'dine_in_cogs_pkr', key: 'dineInCogs', width: 18, kind: 'FORMULA', numFmt: '#,##0.00' },
      { header: 'delivery_cogs_pkr', key: 'deliveryCogs', width: 18, kind: 'FORMULA', numFmt: '#,##0.00' },
      { header: 'gross_profit_pkr', key: 'gp', width: 16, kind: 'FORMULA', numFmt: '#,##0.00' },
      { header: 'food_cost_%', key: 'fcPct', width: 14, kind: 'FORMULA', numFmt: '0.0%' },
      { header: 'qa_status', key: 'status', width: 26, kind: 'FORMULA' },
    ];
    setupSheetHeaders(ws, cols);
    for (let r = 2; r <= 60; r++) {
      ws.getRow(r).values = [
        { formula: `IF('04_Menu_Items_Master'!A${r}="","",'04_Menu_Items_Master'!A${r})` },
        { formula: `IF(A${r}="","",'04_Menu_Items_Master'!B${r})` },
        { formula: `IF(A${r}="",0,'04_Menu_Items_Master'!E${r})` },
        { formula: `IF(A${r}="",0,COUNTIF('06_Recipe_BOM_Tagger'!$H$2:$H$250,A${r}))` },
        { formula: `IF(A${r}="",0,SUMIFS('06_Recipe_BOM_Tagger'!$N$2:$N$250,'06_Recipe_BOM_Tagger'!$H$2:$H$250,A${r},'06_Recipe_BOM_Tagger'!$F$2:$F$250,"ALL")+SUMIFS('06_Recipe_BOM_Tagger'!$N$2:$N$250,'06_Recipe_BOM_Tagger'!$H$2:$H$250,A${r},'06_Recipe_BOM_Tagger'!$F$2:$F$250,"DINE_IN_ONLY"))` },
        { formula: `IF(A${r}="",0,SUMIFS('06_Recipe_BOM_Tagger'!$N$2:$N$250,'06_Recipe_BOM_Tagger'!$H$2:$H$250,A${r},'06_Recipe_BOM_Tagger'!$F$2:$F$250,"ALL")+SUMIFS('06_Recipe_BOM_Tagger'!$N$2:$N$250,'06_Recipe_BOM_Tagger'!$H$2:$H$250,A${r},'06_Recipe_BOM_Tagger'!$F$2:$F$250,"TAKEAWAY_DELIVERY")+SUMIFS('06_Recipe_BOM_Tagger'!$N$2:$N$250,'06_Recipe_BOM_Tagger'!$H$2:$H$250,A${r},'06_Recipe_BOM_Tagger'!$F$2:$F$250,"DELIVERY_ONLY"))` },
        { formula: `IF(A${r}="",0,C${r}-E${r})` },
        { formula: `IF(C${r}<=0,0,E${r}/C${r})` },
        { formula: `IF(A${r}="","",IF(D${r}=0,"MISSING RECIPE - TAG NOW",IF(H${r}>0.42,"HIGH FOOD COST (>42%)","HEALTHY MARGIN")))` },
      ];
    }
    styleDataRows(ws, cols, 2, 60);
  }

  // 08_Combo_Deals
  if (want('combos')) {
    const ws = wb.addWorksheet('08_Combo_Deals');
    const cols: ColDef[] = [
      { header: 'combo_code', key: 'comboCode', width: 16, kind: 'REQUIRED' },
      { header: 'combo_title', key: 'title', width: 26, kind: 'REQUIRED' },
      { header: 'urdu_name', key: 'urdu', width: 20, kind: 'OPTIONAL' },
      { header: 'bundle_price_pkr', key: 'price', width: 16, kind: 'REQUIRED', numFmt: '#,##0.00' },
      { header: 'slot_no', key: 'slotNo', width: 10, kind: 'REQUIRED' },
      { header: 'min_pick', key: 'minPick', width: 10, kind: 'REQUIRED' },
      { header: 'max_pick', key: 'maxPick', width: 10, kind: 'REQUIRED' },
      { header: 'option_item_code', key: 'itemCode', width: 18, kind: 'REQUIRED' },
      { header: 'upcharge_pkr', key: 'upcharge', width: 14, kind: 'OPTIONAL', numFmt: '#,##0.00' },
    ];
    setupSheetHeaders(ws, cols);
    if (mode === 'sample') {
      ws.addRow(['CMB-001', 'Zinger Duo Deal', 'زنگر ڈو ڈیل', 1150, 1, 2, 2, 'SKU-001', 0]);
      ws.addRow(['CMB-001', 'Zinger Duo Deal', 'زنگر ڈو ڈیل', 1150, 2, 1, 1, 'SKU-005', 0]);
      ws.addRow(['CMB-001', 'Zinger Duo Deal', 'زنگر ڈو ڈیل', 1150, 3, 2, 2, 'SKU-006', 50]);
    }
    styleDataRows(ws, cols, 2, Math.max(ws.rowCount + 100, 105));
  }

  // 09_Expenses_Mandi
  if (want('expenses_mandi')) {
    const ws = wb.addWorksheet('09_Expenses_Mandi');
    const cols: ColDef[] = [
      { header: 'entry_date', key: 'date', width: 14, kind: 'REQUIRED' },
      { header: 'receipt_ref_no', key: 'ref', width: 18, kind: 'REQUIRED' },
      { header: 'entry_type', key: 'type', width: 20, kind: 'DROPDOWN' },
      { header: 'payment_source', key: 'paySource', width: 18, kind: 'DROPDOWN' },
      { header: 'ingredient_code', key: 'ingCode', width: 16, kind: 'OPTIONAL' },
      { header: 'qty', key: 'qty', width: 10, kind: 'OPTIONAL' },
      { header: 'amount_pkr', key: 'amountPkr', width: 16, kind: 'REQUIRED', numFmt: '#,##0.00' },
      { header: 'vendor_or_description', key: 'desc', width: 32, kind: 'REQUIRED' },
    ];
    setupSheetHeaders(ws, cols);
    if (mode === 'sample') {
      const today = new Date().toISOString().slice(0, 10);
      ws.addRow([today, 'MND-1001', 'MANDI_PURCHASE', 'TILL_CASH', 'ING-001', 10, 7800, 'Al-Makkah Poultry Morning Mandi']);
      ws.addRow([today, 'EXP-1002', 'OPERATING_EXPENSE', 'BANK_IBFT', '', 0, 12500, 'LESCO Commercial Electricity Bill']);
      ws.addRow([today, 'WST-1003', 'WASTAGE', 'PETTY_CASH', 'ING-005', 2, 280, 'Damaged tomatoes discarded']);
      ws.addRow([today, 'STF-1004', 'STAFF_MEAL', 'PETTY_CASH', 'ING-002', 1.5, 930, 'Kitchen team lunch']);
    }
    const endRow = Math.max(ws.rowCount + 100, 105);
    for (let r = 2; r <= endRow; r++) {
      ws.getCell(`C${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"OPERATING_EXPENSE,MANDI_PURCHASE,WASTAGE,STAFF_MEAL"'] };
      ws.getCell(`D${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"TILL_CASH,PETTY_CASH,BANK_IBFT,SUPPLIER_CREDIT"'] };
    }
    styleDataRows(ws, cols, 2, endRow);
  }

  // 10_Suppliers_Catalog
  if (want('suppliers')) {
    const ws = wb.addWorksheet('10_Suppliers_Catalog');
    const cols: ColDef[] = [
      { header: 'supplier_code', key: 'code', width: 16, kind: 'REQUIRED' },
      { header: 'supplier_name', key: 'name', width: 28, kind: 'REQUIRED' },
      { header: 'whatsapp_po_phone', key: 'phone', width: 18, kind: 'REQUIRED' },
      { header: 'credit_days', key: 'creditDays', width: 12, kind: 'OPTIONAL' },
      { header: 'opening_payable_pkr', key: 'payable', width: 18, kind: 'OPTIONAL', numFmt: '#,##0.00' },
      { header: 'ingredient_code', key: 'ingCode', width: 16, kind: 'REQUIRED' },
      { header: 'agreed_rate_pkr', key: 'ratePkr', width: 16, kind: 'REQUIRED', numFmt: '#,##0.00' },
      { header: 'moq_qty', key: 'moq', width: 10, kind: 'OPTIONAL' },
    ];
    setupSheetHeaders(ws, cols);
    if (mode === 'sample') {
      ws.addRow(['SUP-001', 'Al-Makkah Fresh Meat Traders', '03001234567', 7, 25000, 'ING-001', 775, 10]);
      ws.addRow(['SUP-002', 'Sabzi Mandi Wholesale Agro', '03017654321', 3, 8500, 'ING-005', 135, 20]);
    }
    styleDataRows(ws, cols, 2, Math.max(ws.rowCount + 100, 105));
  }

  // 11_Staff_PINs_Payroll
  if (want('staff_pins')) {
    const ws = wb.addWorksheet('11_Staff_PINs_Payroll');
    const cols: ColDef[] = [
      { header: 'employee_code', key: 'code', width: 16, kind: 'REQUIRED' },
      { header: 'full_name', key: 'name', width: 24, kind: 'REQUIRED' },
      { header: 'phone', key: 'phone', width: 16, kind: 'OPTIONAL' },
      { header: 'email', key: 'email', width: 24, kind: 'OPTIONAL' },
      { header: 'role', key: 'role', width: 14, kind: 'DROPDOWN' },
      { header: 'assigned_branch', key: 'branch', width: 22, kind: 'OPTIONAL' },
      { header: 'pin_4_to_6_digits', key: 'pin', width: 26, kind: 'OPTIONAL' },
      { header: 'manager_override_pin', key: 'override', width: 18, kind: 'DROPDOWN' },
      { header: 'shift_block', key: 'shift', width: 16, kind: 'OPTIONAL' },
      { header: 'base_salary_pkr', key: 'salary', width: 16, kind: 'REQUIRED', numFmt: '#,##0.00' },
      { header: 'opening_peshgi_pkr', key: 'peshgi', width: 18, kind: 'OPTIONAL', numFmt: '#,##0.00' },
      { header: 'status', key: 'status', width: 12, kind: 'DROPDOWN' },
    ];
    setupSheetHeaders(ws, cols);
    if (mode === 'sample') {
      ws.addRow(['EMP-001', 'Bilal Ahmed', '03004445566', 'bilal@branch.pk', 'MANAGER', db.branchName, '4821', 'YES', 'Morning', 85000, 0, 'ACTIVE']);
      ws.addRow(['EMP-002', 'Usman Tariq', '03214445577', 'usman@branch.pk', 'CASHIER', db.branchName, '5912', 'NO', 'Evening', 45000, 5000, 'ACTIVE']);
      ws.addRow(['EMP-003', 'Hamza Ali', '03334445588', '', 'WAITER', db.branchName, '6123', 'NO', 'Evening', 32000, 2000, 'ACTIVE']);
    } else if (mode === 'export_live') {
      db.staff.forEach((s, idx) => {
        ws.addRow([
          s.id || `EMP-${String(idx + 1).padStart(3, '0')}`,
          s.name,
          '',
          '',
          s.role,
          db.branchName,
          '', // leave blank to keep existing PIN
          s.role === 'MANAGER' || s.role === 'OWNER' ? 'YES' : 'NO',
          'Full Shift',
          Number((s.baseSalaryPaisa / 100).toFixed(2)),
          Number((s.peshgiPaisa / 100).toFixed(2)),
          'ACTIVE',
        ]);
      });
    }
    const endRow = Math.max(ws.rowCount + 100, 105);
    for (let r = 2; r <= endRow; r++) {
      ws.getCell(`E${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"CASHIER,WAITER,KITCHEN,RIDER,MANAGER"'] };
      ws.getCell(`H${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"YES,NO"'] };
      ws.getCell(`L${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"ACTIVE,INACTIVE"'] };
    }
    styleDataRows(ws, cols, 2, endRow);
  }

  // 12_Customers_Khata
  if (want('customers_khata')) {
    const ws = wb.addWorksheet('12_Customers_Khata');
    const cols: ColDef[] = [
      { header: 'phone', key: 'phone', width: 16, kind: 'REQUIRED' },
      { header: 'full_name', key: 'name', width: 24, kind: 'REQUIRED' },
      { header: 'address', key: 'address', width: 30, kind: 'OPTIONAL' },
      { header: 'delivery_zone', key: 'zone', width: 18, kind: 'OPTIONAL' },
      { header: 'credit_limit_pkr', key: 'limit', width: 16, kind: 'REQUIRED', numFmt: '#,##0.00' },
      { header: 'opening_due_pkr', key: 'due', width: 16, kind: 'OPTIONAL', numFmt: '#,##0.00' },
      { header: 'loyalty_cashback_pkr', key: 'loyalty', width: 18, kind: 'OPTIONAL', numFmt: '#,##0.00' },
      { header: 'birthday_yyyy_mm_dd', key: 'bday', width: 18, kind: 'OPTIONAL' },
      { header: 'marketing_opt_in', key: 'optIn', width: 16, kind: 'DROPDOWN' },
    ];
    setupSheetHeaders(ws, cols);
    if (mode === 'sample') {
      ws.addRow(['03009876543', 'Chaudhry Salman', '24-B Gulberg III, Lahore', 'Gulberg', 25000, 4200, 350, '1991-05-14', 'YES']);
    } else if (mode === 'export_live') {
      db.customers.forEach((c) => {
        ws.addRow([
          c.phone,
          c.name,
          '',
          'Main Zone',
          Number((c.creditLimitPaisa / 100).toFixed(2)),
          Number((c.currentDuePaisa / 100).toFixed(2)),
          Number((c.loyaltyCashbackPaisa / 100).toFixed(2)),
          '',
          'YES',
        ]);
      });
    }
    const endRow = Math.max(ws.rowCount + 100, 105);
    for (let r = 2; r <= endRow; r++) {
      ws.getCell(`I${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"YES,NO"'] };
    }
    styleDataRows(ws, cols, 2, endRow);
  }

  // 13_Corporate_Khata
  if (want('corporate_khata')) {
    const ws = wb.addWorksheet('13_Corporate_Khata');
    const cols: ColDef[] = [
      { header: 'company_code', key: 'code', width: 16, kind: 'REQUIRED' },
      { header: 'company_name', key: 'name', width: 26, kind: 'REQUIRED' },
      { header: 'ntn_strn', key: 'ntn', width: 18, kind: 'OPTIONAL' },
      { header: 'billing_cycle', key: 'cycle', width: 14, kind: 'DROPDOWN' },
      { header: 'credit_limit_pkr', key: 'limit', width: 16, kind: 'REQUIRED', numFmt: '#,##0.00' },
      { header: 'wht_%', key: 'wht', width: 10, kind: 'OPTIONAL' },
      { header: 'opening_unbilled_pkr', key: 'unbilled', width: 18, kind: 'OPTIONAL', numFmt: '#,##0.00' },
      { header: 'employee_name', key: 'empName', width: 22, kind: 'REQUIRED' },
      { header: 'employee_phone', key: 'empPhone', width: 16, kind: 'REQUIRED' },
      { header: 'daily_meal_cap_pkr', key: 'cap', width: 16, kind: 'OPTIONAL', numFmt: '#,##0.00' },
    ];
    setupSheetHeaders(ws, cols);
    if (mode === 'sample') {
      ws.addRow(['CORP-001', 'Systems Limited Lahore', '4123456-7', 'MONTHLY', 250000, 4, 18500, 'Saad Mahmood', '03001112233', 2500]);
    }
    const endRow = Math.max(ws.rowCount + 100, 105);
    for (let r = 2; r <= endRow; r++) {
      ws.getCell(`D${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"WEEKLY,FORTNIGHTLY,MONTHLY"'] };
    }
    styleDataRows(ws, cols, 2, endRow);
  }

  // 14_Aggregator_Mappings
  if (want('aggregator_mappings')) {
    const ws = wb.addWorksheet('14_Aggregator_Mappings');
    const cols: ColDef[] = [
      { header: 'platform', key: 'platform', width: 16, kind: 'DROPDOWN' },
      { header: 'external_sku', key: 'extSku', width: 20, kind: 'REQUIRED' },
      { header: 'item_code', key: 'itemCode', width: 16, kind: 'REQUIRED' },
      { header: 'pos_base_price_pkr', key: 'posPrice', width: 18, kind: 'FORMULA', numFmt: '#,##0.00' },
      { header: 'aggregator_gross_price_pkr', key: 'aggPrice', width: 24, kind: 'REQUIRED', numFmt: '#,##0.00' },
      { header: 'markup_%_auto', key: 'markup', width: 16, kind: 'FORMULA', numFmt: '0.0%' },
      { header: 'available_online', key: 'avail', width: 16, kind: 'DROPDOWN' },
    ];
    setupSheetHeaders(ws, cols);
    if (mode === 'sample') {
      const r1 = ws.addRow(['FOODPANDA', 'FP-ZINGER-01', 'SKU-001', '', 690, '', 'YES']);
      r1.getCell(4).value = { formula: `IFERROR(VLOOKUP(C${r1.number},'04_Menu_Items_Master'!$A$2:$E$120,5,FALSE),0)` };
      r1.getCell(6).value = { formula: `IF(D${r1.number}<=0,0,(E${r1.number}-D${r1.number})/D${r1.number})` };
      const r2 = ws.addRow(['YANGO_FOOD', 'YG-KARAHI-02', 'SKU-002', '', 2250, '', 'YES']);
      r2.getCell(4).value = { formula: `IFERROR(VLOOKUP(C${r2.number},'04_Menu_Items_Master'!$A$2:$E$120,5,FALSE),0)` };
      r2.getCell(6).value = { formula: `IF(D${r2.number}<=0,0,(E${r2.number}-D${r2.number})/D${r2.number})` };
    }
    const existingRows = ws.rowCount;
    const endRow = Math.max(existingRows + 100, 105);
    for (let r = 2; r <= endRow; r++) {
      ws.getCell(`A${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"FOODPANDA,YANGO_FOOD,KRAVE_MART"'] };
      ws.getCell(`G${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"YES,NO"'] };
      if (r > existingRows) {
        ws.getCell(`D${r}`).value = { formula: `IF(C${r}="",0,IFERROR(VLOOKUP(C${r},'04_Menu_Items_Master'!$A$2:$E$120,5,FALSE),0))` };
        ws.getCell(`F${r}`).value = { formula: `IF(D${r}<=0,0,(E${r}-D${r})/D${r})` };
      }
    }
    styleDataRows(ws, cols, 2, endRow);
  }

  // 15_Chart_of_Accounts
  if (want('coa')) {
    const ws = wb.addWorksheet('15_Chart_of_Accounts');
    const cols: ColDef[] = [
      { header: 'account_code', key: 'code', width: 16, kind: 'REQUIRED' },
      { header: 'account_name', key: 'name', width: 30, kind: 'REQUIRED' },
      { header: 'account_type', key: 'type', width: 16, kind: 'DROPDOWN' },
      { header: 'opening_debit_pkr', key: 'debit', width: 18, kind: 'REQUIRED', numFmt: '#,##0.00' },
      { header: 'opening_credit_pkr', key: 'credit', width: 18, kind: 'REQUIRED', numFmt: '#,##0.00' },
    ];
    setupSheetHeaders(ws, cols);
    if (mode === 'sample') {
      ws.addRow(['1001', 'Cash in Till Drawer', 'ASSET', 150000, 0]);
      ws.addRow(['1010', 'Meezan Bank Operating Account', 'ASSET', 850000, 0]);
      ws.addRow(['1301', 'Kitchen & Store Inventory Asset', 'ASSET', 200000, 0]);
      ws.addRow(['3001', 'Owner Opening Capital Equity', 'EQUITY', 0, 1200000]);
    } else if (mode === 'export_live') {
      (db.chartOfAccounts || []).forEach((a) => {
        ws.addRow([a.code, a.name, a.type, 0, 0]);
      });
    }
    const checkRowNum = Math.max(ws.rowCount + 2, 25);
    ws.getRow(checkRowNum).values = [
      'TRIAL_CHECK',
      'OPENING BALANCE CHECK (MUST BE 0)',
      'CHECK',
      { formula: `SUM(D2:D${checkRowNum - 1})` },
      { formula: `SUM(E2:E${checkRowNum - 1})` },
    ];
    ws.getRow(checkRowNum).font = { bold: true };
    for (let r = 2; r < checkRowNum; r++) {
      ws.getCell(`C${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"ASSET,LIABILITY,EQUITY,REVENUE,EXPENSE"'] };
    }
    styleDataRows(ws, cols, 2, checkRowNum);
  }

  // 16_Delivery_Zones_Riders
  if (want('delivery_zones_riders')) {
    const ws = wb.addWorksheet('16_Delivery_Zones_Riders');
    const cols: ColDef[] = [
      { header: 'record_type', key: 'recordType', width: 14, kind: 'DROPDOWN' },
      { header: 'branch_name', key: 'branchName', width: 24, kind: 'REQUIRED' },
      { header: 'name', key: 'name', width: 24, kind: 'REQUIRED' },
      { header: 'min_km', key: 'minKm', width: 10, kind: 'OPTIONAL' },
      { header: 'max_km', key: 'maxKm', width: 10, kind: 'OPTIONAL' },
      { header: 'delivery_fee_pkr', key: 'feePkr', width: 16, kind: 'OPTIONAL', numFmt: '#,##0.00' },
      { header: 'free_delivery_above_pkr', key: 'freeAbove', width: 22, kind: 'OPTIONAL', numFmt: '#,##0.00' },
      { header: 'rider_phone', key: 'phone', width: 16, kind: 'OPTIONAL' },
      { header: 'default_opening_float_pkr', key: 'floatPkr', width: 22, kind: 'OPTIONAL', numFmt: '#,##0.00' },
    ];
    setupSheetHeaders(ws, cols);
    if (mode === 'sample') {
      ws.addRow(['ZONE', db.branchName, 'Gulberg 0-3 KM', 0, 3, 120, 2500, '', 0]);
      ws.addRow(['ZONE', db.branchName, 'DHA / Model Town 3-7 KM', 3, 7, 220, 4000, '', 0]);
      ws.addRow(['RIDER', db.branchName, 'Kamran Rider #1', 0, 0, 0, 0, '03005551122', 3000]);
    }
    const endRow = Math.max(ws.rowCount + 100, 105);
    for (let r = 2; r <= endRow; r++) {
      ws.getCell(`A${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"ZONE,RIDER"'] };
    }
    styleDataRows(ws, cols, 2, endRow);
  }

  // 17_Stock_Transfers (one row per transfer line, header repeated per line)
  if (want('stock_transfers')) {
    const ws = wb.addWorksheet('17_Stock_Transfers');
    const cols: ColDef[] = [
      { header: 'transfer_ref', key: 'transferRef', width: 20, kind: 'REQUIRED' },
      { header: 'transfer_kind', key: 'transferKind', width: 20, kind: 'DROPDOWN' },
      { header: 'from_warehouse_code', key: 'fromWarehouse', width: 20, kind: 'REQUIRED' },
      { header: 'to_warehouse_code', key: 'toWarehouse', width: 20, kind: 'REQUIRED' },
      { header: 'ingredient_picker', key: 'ingPicker', width: 38, kind: 'DROPDOWN' },
      { header: 'requested_qty', key: 'requestedQty', width: 14, kind: 'REQUIRED', numFmt: '#,##0.###' },
      { header: 'unit', key: 'unit', width: 10, kind: 'DROPDOWN' },
      { header: 'issued_qty', key: 'issuedQty', width: 12, kind: 'OPTIONAL', numFmt: '#,##0.###' },
      { header: 'received_qty', key: 'receivedQty', width: 13, kind: 'OPTIONAL', numFmt: '#,##0.###' },
      { header: 'unit_cost_pkr', key: 'unitCostPkr', width: 14, kind: 'OPTIONAL', numFmt: '#,##0.00' },
      { header: 'line_value_pkr', key: 'lineValuePkr', width: 14, kind: 'FORMULA', numFmt: '#,##0.00' },
      { header: 'status', key: 'status', width: 18, kind: 'DROPDOWN' },
      { header: 'requested_by', key: 'requestedBy', width: 18, kind: 'OPTIONAL' },
    ];
    setupSheetHeaders(ws, cols);
    const warehouses = db.warehouses && db.warehouses.length > 0 ? db.warehouses : buildDefaultWarehouses();
    const warehouseCodeById = new Map(warehouses.map((w) => [w.id, w.code]));
    const addTransferRow = (row: Array<string | number>) => {
      const r = ws.addRow([...row.slice(0, 10), '', ...row.slice(10)]);
      r.getCell(11).value = { formula: `IF(F${r.number}="",0,F${r.number}*N(J${r.number}))` };
      return r;
    };
    if (mode === 'sample') {
      addTransferRow(['TRF-SAMPLE-001', 'KITCHEN_REQUISITION', 'WH-MAIN', 'WH-KITCHEN', 'ING-001 | Chicken Boneless Breast (kg)', 10, 'kg', 0, 0, 780, 'REQUESTED', 'Storekeeper']);
      addTransferRow(['TRF-SAMPLE-001', 'KITCHEN_REQUISITION', 'WH-MAIN', 'WH-KITCHEN', 'ING-005 | Fresh Tomatoes (Mandi) (kg)', 5, 'kg', 0, 0, 140, 'REQUESTED', 'Storekeeper']);
      addTransferRow(['TRF-SAMPLE-002', 'INTER_BRANCH', 'WH-MAIN', 'WH-BARBECUE', 'ING-002 | Chicken Karahi Cut (Bone-in) (kg)', 6, 'kg', 0, 0, 620, 'REQUESTED', 'Storekeeper']);
    } else if (mode === 'export_live') {
      const ingById = new Map(liveIngredients.map((i) => [i.id, i]));
      for (const trf of db.warehouseTransfers || []) {
        for (const line of trf.lines || []) {
          const ing = ingById.get(line.ingredientId);
          const picker = ing
            ? `${ing.code} | ${ing.name} (${ing.unit})`
            : `${line.ingredientId} | ${line.ingredientName} (${line.unit})`;
          addTransferRow([
            trf.transferNo,
            trf.kind,
            warehouseCodeById.get(trf.fromWarehouseId) || trf.fromWarehouseId,
            warehouseCodeById.get(trf.toWarehouseId) || trf.toWarehouseId,
            picker,
            line.requestedQty,
            line.unit,
            line.issuedQty || 0,
            line.receivedQty || 0,
            Number(((line.unitCostPaisa || 0) / 100).toFixed(2)),
            trf.status,
            trf.requestedBy || '',
          ]);
        }
      }
    }
    const existingRows = ws.rowCount;
    const endRow = Math.max(existingRows + 100, 105);
    const warehouseList = warehouses.map((w) => w.code.replace(/[",]/g, ' ').trim()).filter(Boolean).join(',');
    for (let r = 2; r <= endRow; r++) {
      ws.getCell(`B${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"KITCHEN_REQUISITION,INTER_BRANCH,RETURN_TO_MAIN"'] };
      if (warehouseList && warehouseList.length <= 240) {
        ws.getCell(`C${r}`).dataValidation = { type: 'list', allowBlank: true, showErrorMessage: false, formulae: [`"${warehouseList}"`] };
        ws.getCell(`D${r}`).dataValidation = { type: 'list', allowBlank: true, showErrorMessage: false, formulae: [`"${warehouseList}"`] };
      }
      if (want('ingredients')) {
        ws.getCell(`E${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ["='02_Ingredients_Master'!$J$2:$J$120"] };
      }
      ws.getCell(`G${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"kg,ltr,pcs"'] };
      ws.getCell(`L${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"REQUESTED,APPROVED,ISSUED_IN_TRANSIT,RECEIVED,CANCELLED"'] };
      if (r > existingRows) {
        ws.getCell(`K${r}`).value = { formula: `IF(F${r}="",0,F${r}*N(J${r}))` };
      }
    }
    styleDataRows(ws, cols, 2, endRow);
  }

  // 99_Unified_Lookup_List (always include when recipes_bom or master_all/recipes_bundle is generated)
  if (includeAll || includeRecipesBundle || want('recipes_bom')) {
    buildUnifiedLookupSheet(
      wb,
      want('ingredients'),
      want('sub_recipes'),
      liveIngredients.map((i) => ({ code: i.code, name: i.name, unit: i.unit, costPkr: i.costPkr, trimPct: i.trimPct })),
      liveSubRecipes.map((s) => ({ code: s.code, name: s.name, unit: s.unit, costPkr: s.costPkr }))
    );
  }

  const rawBuf = await wb.xlsx.writeBuffer();
  const buffer = Buffer.from(rawBuf as ArrayBuffer);
  const ymd = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const safeSlug = tenantSlug.replace(/[^a-zA-Z0-9_-]/g, '') || 'branch';
  const filename = `ZillBill_${safeSlug}_${key}_${mode}_${ymd}.xlsx`;
  return { buffer, filename };
}

export async function buildErrorReportBuffer(
  errors: Array<{ sheet: string; row: number; column: string; value: string; message: string }>
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Import_Validation_Errors');
  const cols: ColDef[] = [
    { header: 'Sheet', key: 'sheet', width: 26, kind: 'REQUIRED' },
    { header: 'Row #', key: 'row', width: 10, kind: 'REQUIRED' },
    { header: 'Column', key: 'column', width: 22, kind: 'REQUIRED' },
    { header: 'Submitted Value', key: 'value', width: 26, kind: 'OPTIONAL' },
    { header: 'Error_Reason', key: 'message', width: 58, kind: 'REQUIRED' },
  ];
  setupSheetHeaders(ws, cols);
  errors.forEach((e) => {
    const r = ws.addRow([e.sheet, e.row, e.column, e.value, e.message]);
    r.getCell(5).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
    r.getCell(5).font = { bold: true, color: { argb: 'FF991B1B' } };
  });
  const rawBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(rawBuf as ArrayBuffer);
}
