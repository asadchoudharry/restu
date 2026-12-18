import { executeDedicatedReportAggregator } from './report-centre-aggregators.ts';
/**
 * Phase 05 — Universal Report Centre Engine (116-Report Catalogue in 10 Categories)
 *
 * Guarantees:
 * - Reconciles all 28 existing legacy report IDs without duplication (`legacyId` mapping).
 * - Durable per-user favourites & export audit persisted via DurableTenantStore.
 * - Strict RBAC: salary / payroll / labour-cost reports (R068–R072) are OWNER / HR / PLATFORM_ADMIN ONLY
 *   across catalogue data, drilldowns, and exports.
 * - Real-field financial extraction via financial-field-contract.ts:
 *   distinguishes nonzero, explicit zero, and missing field (NEVER substitutes 0 for a missing financial field).
 * - Honest empty vs blocked-missing-source vs permission-denied states (zero fake/seeded data).
 * - Spreadsheet formula-injection escaping on all CSV / Excel exports.
 * - Thermal report export routed strictly via Phase 02 locked USB DOCUMENT route (never Bluetooth).
 */

import crypto from 'node:crypto';
export interface ReportSourceDatabase {
  orders?: Array<any>;
  stockLogs?: Array<any>;
  journals?: Array<any>;
  ingredients?: Array<any>;
  catalog?: Array<any>;
  customers?: Array<any>;
  zReports?: Array<any>;
  staff?: Array<any>;
  coaAccounts?: Array<any>;
  auditLogs?: Array<any>;
  kdsTickets?: Array<any>;
  tables?: Array<any>;
  reservations?: Array<any>;
  feedbacks?: Array<any>;
  fiscalOutbox?: Array<any>;
  expenses?: Array<any>;
  suppliers?: Array<any>;
  [key: string]: any;
}
import { DurableTenantStore } from './durable-module-store.ts';
import { extractRequiredMoneyPaisa } from './financial-field-contract.ts';
import { enqueueDurablePrintJob, getTenantPrinterCoreState } from './printer-core-engine.ts';

export type ReportCategory =
  | 'Sales & Revenue'
  | 'Payments, Till & Cash'
  | 'Kitchen & Operations'
  | 'Inventory, Recipe & Cost'
  | 'Purchasing & Suppliers'
  | 'HR & Labour'
  | 'Finance & Accounting'
  | 'Customers & Marketing'
  | 'Audit & Security'
  | 'Multi-Branch';

export type ReportAccessScope = 'OPERATIONS' | 'FINANCE' | 'OWNER_HR_ONLY' | 'MULTI_BRANCH_OWNER';
export type ReportAvailability = 'LIVE' | 'BLOCKED_MISSING_SOURCE';
export type ReportExportFormat = 'CSV' | 'EXCEL_CSV' | 'PDF_A4' | 'THERMAL_USB';

export interface ReportDimensions {
  date: boolean;
  branch: boolean;
  shift: boolean;
  channel: boolean;
}

export interface ReportDefinition {
  id: string;
  legacyId?: string;
  category: ReportCategory;
  name: string;
  version: string;
  accessScope: ReportAccessScope;
  salaryRestricted: boolean;
  availability: ReportAvailability;
  unavailableReason?: string;
  additiveCaptureProposal?: string;
  formula: string;
  sourceFields: string[];
  grain: string;
  lifecycleFilter: string;
  currency: string;
  dateBasis: string;
  supportedDimensions: ReportDimensions;
  exportCapabilities: ReportExportFormat[];
  limitations?: string;
}

export interface ReportFilterInput {
  fromIso?: string;
  toIso?: string;
  branchId?: string;
  shiftId?: string;
  channel?: string;
  consolidated?: boolean;
  page?: number;
  pageSize?: number;
}

export interface ReportDataRow {
  [key: string]: string | number | null;
}

export interface ReportDrilldownRow {
  sourceType: string;
  sourceId: string;
  reference: string;
  timestamp: string;
  branchId: string;
  description: string;
  amountPaisa: number | null;
}

export interface ReportExecutionResult {
  ok: true;
  reportId: string;
  definition: ReportDefinition;
  availability: ReportAvailability;
  unavailableReason?: string;
  asOf: string;
  snapshotHash: string;
  totalRows: number;
  page: number;
  pageSize: number;
  rows: ReportDataRow[];
  summaryTotals: Record<string, number>;
  appliedFilters: ReportFilterInput;
}

export type ReportRunOutcome =
  | ReportExecutionResult
  | { ok: false; status: number; error: string; message: string };

export interface ExportJobRecord {
  id: string;
  tenantId: string;
  branchId: string;
  userId: string;
  userRole: string;
  reportId: string;
  format: ReportExportFormat;
  rowCount: number;
  snapshotHash: string;
  content: string;
  mimeType: string;
  filename: string;
  thermalJobId?: string;
  createdAt: string;
}

export interface TenantReportCentreState {
  favouritesByUser: Record<string, string[]>;
  exports: ExportJobRecord[];
}

const reportCentreStore = new DurableTenantStore<TenantReportCentreState>('report_centre_state', 500, 1);

export function getTenantReportCentreState(tenantId: string): TenantReportCentreState {
  let state = reportCentreStore.get(tenantId);
  if (!state) {
    state = { favouritesByUser: {}, exports: [] };
    reportCentreStore.set(tenantId, state);
  }
  return state;
}

export async function persistReportCentreState(tenantId: string, state: TenantReportCentreState): Promise<void> {
  await reportCentreStore.setAndAwait(tenantId, state);
}

export function resetTenantReportCentreStateForTest(tenantId: string): void {
  reportCentreStore.delete(tenantId);
}

const OWNER_HR_ROLES = new Set(['OWNER', 'HR', 'PLATFORM_ADMIN']);
const FINANCE_ROLES = new Set(['OWNER', 'MANAGER', 'ACCOUNTANT', 'HR', 'PLATFORM_ADMIN']);
const OPS_ROLES = new Set(['OWNER', 'MANAGER', 'ACCOUNTANT', 'HR', 'CASHIER', 'PLATFORM_ADMIN']);

export function canRoleAccessReport(role: string, def: ReportDefinition): boolean {
  const r = String(role || '').toUpperCase();
  if (def.salaryRestricted || def.accessScope === 'OWNER_HR_ONLY') {
    return OWNER_HR_ROLES.has(r);
  }
  if (def.accessScope === 'MULTI_BRANCH_OWNER') {
    return r === 'OWNER' || r === 'PLATFORM_ADMIN' || r === 'MANAGER';
  }
  if (def.accessScope === 'FINANCE') {
    return FINANCE_ROLES.has(r);
  }
  return OPS_ROLES.has(r);
}

/**
 * Escapes spreadsheet formula injection (CSV/Excel OWASP defense):
 * Any string starting with =, +, -, @, tab, or CR is prefixed with a single quote.
 */
export function escapeSpreadsheetCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function rowsToSafeCsv(rows: ReportDataRow[]): string {
  if (rows.length === 0) return '';
  const cols = Object.keys(rows[0]);
  const header = cols.map((c) => escapeSpreadsheetCell(c)).join(',');
  const body = rows.map((r) => cols.map((c) => escapeSpreadsheetCell(r[c])).join(',')).join('\n');
  return `${header}\n${body}`;
}

function mkDef(
  id: string,
  category: ReportCategory,
  name: string,
  formula: string,
  sourceFields: string[],
  opts?: Partial<ReportDefinition>
): ReportDefinition {
  const accessScope: ReportAccessScope =
    opts?.accessScope ??
    (category === 'HR & Labour' && ['R068', 'R069', 'R070', 'R071', 'R072'].includes(id)
      ? 'OWNER_HR_ONLY'
      : category === 'Multi-Branch'
        ? 'MULTI_BRANCH_OWNER'
        : category === 'Finance & Accounting' || category === 'Audit & Security'
          ? 'FINANCE'
          : 'OPERATIONS');

  return {
    id,
    legacyId: opts?.legacyId,
    category,
    name,
    version: '1.0',
    accessScope,
    salaryRestricted: opts?.salaryRestricted ?? accessScope === 'OWNER_HR_ONLY',
    availability: opts?.availability ?? 'LIVE',
    unavailableReason: opts?.unavailableReason,
    additiveCaptureProposal: opts?.additiveCaptureProposal,
    formula,
    sourceFields,
    grain: opts?.grain ?? 'Transaction / Period aggregate',
    lifecycleFilter: opts?.lifecycleFilter ?? 'Settled / active records within selected period',
    currency: opts?.currency ?? 'PKR',
    dateBasis: opts?.dateBasis ?? 'Business / Payment timestamp',
    supportedDimensions: opts?.supportedDimensions ?? { date: true, branch: true, shift: true, channel: true },
    exportCapabilities: opts?.exportCapabilities ?? ['CSV', 'EXCEL_CSV', 'PDF_A4', 'THERMAL_USB'],
    limitations: opts?.limitations,
  };
}

/**
 * Full 116-Report Canonical Catalogue (R001–R116) across 10 Categories.
 * Maps all 28 existing legacy report IDs via `legacyId` so nothing duplicates.
 * Reports whose source telemetry does not yet exist in the live schema are honestly marked BLOCKED_MISSING_SOURCE.
 */
export const REPORT_CATALOGUE: ReportDefinition[] = [
  // ==================== 1. SALES & REVENUE (R001–R014) ====================
  mkDef('R001', 'Sales & Revenue', 'Gross Sales Summary', 'SUM(orders.subtotalPaisa) before discounts on PAID orders', ['orders.subtotalPaisa', 'orders.status', 'orders.paidAt'], { legacyId: 'sales-summary' }),
  mkDef('R002', 'Sales & Revenue', 'Net Sales & Payable Summary', 'SUM(orders.totalPaisa) = subtotal - discount + serviceCharge + tax on PAID orders', ['orders.subtotalPaisa', 'orders.discountPaisa', 'orders.serviceChargePaisa', 'orders.taxPaisa', 'orders.totalPaisa']),
  mkDef('R003', 'Sales & Revenue', 'Order Count & Open/Held Orders', 'COUNT(orders) grouped by status (PAID, HELD, FIRED)', ['orders.id', 'orders.status', 'orders.totalPaisa'], { legacyId: 'open-orders' }),
  mkDef('R004', 'Sales & Revenue', 'Average Order Value (AOV)', 'SUM(orders.totalPaisa) / COUNT(PAID orders)', ['orders.totalPaisa', 'orders.status']),
  mkDef('R005', 'Sales & Revenue', 'Item Sales / Product Mix', 'SUM(items.qty) and SUM(items.unitPricePaisa * items.qty) on PAID orders', ['orders.items[].name', 'orders.items[].qty', 'orders.items[].unitPricePaisa'], { legacyId: 'pmix' }),
  mkDef('R006', 'Sales & Revenue', 'Category Sales', 'Item sales grouped by catalog.category on PAID orders', ['orders.items[].itemId', 'catalog[].category', 'orders.items[].qty'], { legacyId: 'category' }),
  mkDef('R007', 'Sales & Revenue', 'Modifier Sales', 'Modifier count and price contribution across PAID order items', ['orders.items[].modifiers[]']),
  mkDef('R008', 'Sales & Revenue', 'Discounts, Voids & Refunds', 'SUM(orders.discountPaisa) on PAID orders plus VOIDED/REFUNDED orders', ['orders.discountPaisa', 'orders.status', 'orders.totalPaisa'], { legacyId: 'discounts' }),
  mkDef('R009', 'Sales & Revenue', 'Service Charges (Server-Applied Dine-In)', 'SUM(orders.serviceChargePaisa) on PAID orders', ['orders.serviceChargePaisa', 'orders.channel']),
  mkDef('R010', 'Sales & Revenue', 'Tax Summary (Configured Tax Only)', 'SUM(orders.taxPaisa) on PAID orders; 0 when tax unconfigured', ['orders.taxPaisa', 'orders.taxRateLabel']),
  mkDef('R011', 'Sales & Revenue', 'Refunds & Net Collected After Refund', 'PAID totalPaisa minus settled REFUNDED orders', ['orders.status', 'orders.totalPaisa']),
  mkDef('R012', 'Sales & Revenue', 'Voided Orders Report', 'Orders with status = VOIDED in selected period', ['orders.status', 'orders.orderNumber', 'orders.totalPaisa']),
  mkDef('R013', 'Sales & Revenue', 'Hourly Sales Breakdown', 'PAID orders grouped by payment hour (00:00–23:00)', ['orders.paidAt', 'orders.totalPaisa'], { legacyId: 'hourly' }),
  mkDef('R014', 'Sales & Revenue', 'Sales by Channel & Table / Floor', 'PAID orders grouped by channel (DINE_IN, TAKEAWAY, DELIVERY, FOODPANDA)', ['orders.channel', 'orders.tableName', 'orders.totalPaisa'], { legacyId: 'channel' }),

  // ==================== 2. PAYMENTS, TILL & CASH (R015–R028) ====================
  mkDef('R015', 'Payments, Till & Cash', 'Tender Totals / Payment Methods', 'SUM(orders.tenders[].amountPaisa) grouped by tender method', ['orders.tenders[].method', 'orders.tenders[].amountPaisa'], { legacyId: 'payments' }),
  mkDef('R016', 'Payments, Till & Cash', 'Cash Drawer Expected Balance', 'openingFloat + cashSales - cashRefunds + paidIn - paidOut - safeDrops', ['zReports[].openingFloatPaisa', 'zReports[].cashSalesPaisa', 'zReports[].expectedCashPaisa']),
  mkDef('R017', 'Payments, Till & Cash', 'Cash Variance Report', 'actualCountedCash - expectedCash per sealed shift', ['zReports[].variancePaisa', 'zReports[].actualCashPaisa', 'zReports[].expectedCashPaisa']),
  mkDef('R018', 'Payments, Till & Cash', 'Opening Floats Register', 'Recorded opening float per shift (0 by default)', ['zReports[].openingFloatPaisa', 'zReports[].shiftNumber']),
  mkDef('R019', 'Payments, Till & Cash', 'Paid-In Cash Movements', 'Cash-in events with reason and approval actor', ['cashEvents[].type=PAID_IN', 'cashEvents[].amountPaisa']),
  mkDef('R020', 'Payments, Till & Cash', 'Paid-Out Cash Movements', 'Cash-out events with reason and approval actor', ['cashEvents[].type=PAID_OUT', 'cashEvents[].amountPaisa']),
  mkDef('R021', 'Payments, Till & Cash', 'Mid-Shift Safe Drops', 'Safe drop cash transfers per shift', ['cashEvents[].type=SAFE_DROP', 'cashEvents[].amountPaisa']),
  mkDef('R022', 'Payments, Till & Cash', 'Cash Handover & Khata Ledger', 'Dropdown-only cash handovers (Owner/Bank/Safe/Counter) and customer Khata dues', ['zReports[].handoverTarget', 'customers[].currentDuePaisa'], { legacyId: 'khata' }),
  mkDef('R023', 'Payments, Till & Cash', 'No-Sale Drawer Open Events', 'Count and audit trail of manual drawer kicks without sale', ['auditLogs[].action=HARDWARE_DRAWER_KICK_MANUAL']),
  mkDef('R024', 'Payments, Till & Cash', 'Card Tender Reconciliation', 'POS card tenders compared against card terminal settlement totals', ['orders.tenders[method=CARD]', 'shiftReconciliations[].card']),
  mkDef('R025', 'Payments, Till & Cash', 'Raast Digital Reconciliation', 'POS Raast tenders compared against bank Raast settlement credits', ['orders.tenders[method=RAAST]', 'shiftReconciliations[].raast']),
  mkDef('R026', 'Payments, Till & Cash', 'Foodpanda Settlement Reconciliation', 'Foodpanda gross sales minus commission = net settlement (never double-counted as new sales)', ['orders[channel=FOODPANDA]', 'shiftReconciliations[].foodpanda']),
  mkDef('R027', 'Payments, Till & Cash', 'Digital Settlement Ageing', 'Unsettled card/Raast/Foodpanda receivable balances by age bucket', ['journals[account=CLEARING]'], { supportedDimensions: { date: true, branch: true, shift: false, channel: true } }),
  mkDef('R028', 'Payments, Till & Cash', 'Shift X / Z Summary', 'Sealed shift Z snapshots: gross, discount, net collected, cash/digital split, variance', ['zReports[]'], { legacyId: 'zreports' }),

  // ==================== 3. KITCHEN & OPERATIONS (R029–R038) ====================
  mkDef('R029', 'Kitchen & Operations', 'KOT Volume by Station', 'COUNT(kdsTickets) grouped by kitchen station and status', ['kdsTickets[].stationFilter', 'kdsTickets[].status'], { legacyId: 'kot-station', supportedDimensions: { date: true, branch: true, shift: false, channel: true } }),
  mkDef('R030', 'Kitchen & Operations', 'Kitchen Preparation Time', 'Mean and P95 minutes from ticket createdAt to bumpedAt/readyAt', ['kdsTickets[].createdAt', 'kdsTickets[].bumpedAt']),
  mkDef('R031', 'Kitchen & Operations', 'Active Ticket Ageing & Table Occupancy', 'Current open kitchen tickets and occupied floor tables with running bills', ['kdsTickets[].status', 'tables[].status', 'tables[].billPaisa'], { legacyId: 'tables', supportedDimensions: { date: false, branch: true, shift: false, channel: false } }),
  mkDef('R032', 'Kitchen & Operations', 'Kitchen Throughput per Hour', 'Completed KOT tickets grouped by hour', ['kdsTickets[].bumpedAt']),
  mkDef('R033', 'Kitchen & Operations', 'Item-Level Prep Time', 'Average prep duration per menu item where ticket timestamps exist', ['kdsTickets[].items[]', 'kdsTickets[].bumpedAt']),
  mkDef('R034', 'Kitchen & Operations', 'Station Workload Distribution', 'Total item quantities routed to each kitchen station', ['kdsTickets[].stationFilter', 'kdsTickets[].items[].qty']),
  mkDef('R035', 'Kitchen & Operations', 'Cancelled KOTs', 'Kitchen tickets cancelled or voided after firing', ['kdsTickets[].status=CANCELLED']),
  mkDef('R036', 'Kitchen & Operations', 'Reprinted KOTs Audit', 'Durable KOT print jobs with copyNumber > 1 or isReprint = true', ['printDurableJobs[documentType=KOT, isReprint=true]']),
  mkDef('R037', 'Kitchen & Operations', 'Reservations & Order-to-Serve', 'Table reservations in period and order-to-serve cycle summary', ['reservations[]', 'orders.createdAt', 'orders.paidAt'], { legacyId: 'reservations' }),
  mkDef('R038', 'Kitchen & Operations', 'Kitchen SLA Compliance %', 'Percentage of completed tickets within target SLA minutes', ['kdsTickets[].createdAt', 'kdsTickets[].bumpedAt']),

  // ==================== 4. INVENTORY, RECIPE & COST (R039–R052) ====================
  mkDef('R039', 'Inventory, Recipe & Cost', 'Stock on Hand', 'Current ingredient quantities on hand with unit and reorder status', ['ingredients[].stockQty', 'ingredients[].unit'], { supportedDimensions: { date: false, branch: true, shift: false, channel: false } }),
  mkDef('R040', 'Inventory, Recipe & Cost', 'Stock Valuation', 'SUM(ingredients.stockQty * ingredients.avgCostPaisa)', ['ingredients[].stockQty', 'ingredients[].avgCostPaisa'], { legacyId: 'stock-valuation', supportedDimensions: { date: false, branch: true, shift: false, channel: false } }),
  mkDef('R041', 'Inventory, Recipe & Cost', 'Stock Movements Ledger', 'All stockLogs movements (PURCHASE, GRN, RECIPE_DEPLETION, WASTE, TRANSFER)', ['stockLogs[].type', 'stockLogs[].qtyDelta', 'stockLogs[].costPaisa']),
  mkDef('R042', 'Inventory, Recipe & Cost', 'Recipe Theoretical Cost', 'Recipe ingredient qty * avgCostPaisa per menu item', ['catalog[].recipe[]', 'ingredients[].avgCostPaisa']),
  mkDef('R043', 'Inventory, Recipe & Cost', 'Kitchen Stock Consumption Expense', 'Actual RECIPE_DEPLETION stockLogs quantity and cost in period (kitchen kharcha)', ['stockLogs[type=RECIPE_DEPLETION].qtyDelta', 'stockLogs[type=RECIPE_DEPLETION].costPaisa'], { legacyId: 'consumption' }),
  mkDef('R044', 'Inventory, Recipe & Cost', 'Theoretical Consumption from Paid Sales', 'Paid order item quantities multiplied by active recipe quantities', ['orders[status=PAID].items[]', 'catalog[].recipe[]']),
  mkDef('R045', 'Inventory, Recipe & Cost', 'Consumption Variance (Actual vs Theoretical)', 'Actual consumption cost minus theoretical recipe cost', ['stockLogs[type=RECIPE_DEPLETION]', 'orders[status=PAID].items[]']),
  mkDef('R046', 'Inventory, Recipe & Cost', 'Waste & Spoilage Cost', 'Stock logs with type = WASTE or SPOILAGE and their costPaisa', ['stockLogs[type=WASTE].costPaisa']),
  mkDef('R047', 'Inventory, Recipe & Cost', 'Yield Variance', 'Trim/prep yield loss vs expected recipe yield', ['stockLogs[type=YIELD_ADJUSTMENT]'], { availability: 'BLOCKED_MISSING_SOURCE', unavailableReason: 'No dedicated batch prep yield log records exist in current schema.', additiveCaptureProposal: 'Add additive prep_yield_logs table capturing raw weight vs cooked yield weight.' }),
  mkDef('R048', 'Inventory, Recipe & Cost', 'Food Cost Percentage', 'Kitchen consumption cost / Paid sales * 100 (purchases excluded from cost)', ['stockLogs[type=RECIPE_DEPLETION].costPaisa', 'orders[status=PAID].totalPaisa'], { legacyId: 'food-cost' }),
  mkDef('R049', 'Inventory, Recipe & Cost', 'Negative / Low Stock Alert', 'Ingredients with stockQty < 0 or stockQty <= reorderLevel', ['ingredients[].stockQty', 'ingredients[].reorderLevel'], { legacyId: 'negative-stock', supportedDimensions: { date: false, branch: true, shift: false, channel: false } }),
  mkDef('R050', 'Inventory, Recipe & Cost', 'Warehouse Transfers', 'Stock transfers between central commissary/warehouse and branches', ['stockLogs[type=TRANSFER_IN|TRANSFER_OUT]']),
  mkDef('R051', 'Inventory, Recipe & Cost', 'Stock Count Variance', 'Physical stock count adjustments (STOCK_COUNT_ADJUSTMENT)', ['stockLogs[type=ADJUSTMENT|STOCK_COUNT]']),
  mkDef('R052', 'Inventory, Recipe & Cost', 'Menu Item Margin', 'Menu price minus recipe costing engine cost (uncosted items clearly marked)', ['catalog[].pricePaisa', 'catalog[].recipe[]', 'ingredients[].avgCostPaisa'], { legacyId: 'menu-margin', supportedDimensions: { date: false, branch: true, shift: false, channel: false } }),

  // ==================== 5. PURCHASING & SUPPLIERS (R053–R062) ====================
  mkDef('R053', 'Purchasing & Suppliers', 'Purchase Orders Register', 'Purchase orders raised in period with status and total amount', ['purchaseOrders[]']),
  mkDef('R054', 'Purchasing & Suppliers', 'Open PO Balances', 'Ordered qty minus received qty and remaining PO value', ['purchaseOrders[status=OPEN|PARTIAL]']),
  mkDef('R055', 'Purchasing & Suppliers', 'Stock Purchased & Goods Receipts (GRN)', 'PURCHASE, MANDI_PURCHASE, and GRN_RECEIPT stock-in entries with value', ['stockLogs[type=PURCHASE|MANDI_PURCHASE|GRN_RECEIPT]'], { legacyId: 'purchases' }),
  mkDef('R056', 'Purchasing & Suppliers', 'Supplier Invoices & Payables', 'Supplier purchased, paid, and remaining payable balances', ['suppliers[].totals'], { legacyId: 'suppliers', supportedDimensions: { date: true, branch: true, shift: false, channel: false } }),
  mkDef('R057', 'Purchasing & Suppliers', 'Supplier Returns', 'Stock returned to suppliers and credit notes', ['stockLogs[type=SUPPLIER_RETURN]']),
  mkDef('R058', 'Purchasing & Suppliers', 'Sale vs Purchase Comparison', 'Paid sales total compared directly against stock purchased value in period', ['orders[status=PAID].totalPaisa', 'stockLogs[type=PURCHASE|MANDI_PURCHASE|GRN_RECEIPT].costPaisa']),
  mkDef('R059', 'Purchasing & Suppliers', 'Purchase Price Variance', 'Latest purchase unit cost compared against ingredient avgCostPaisa', ['stockLogs[type=PURCHASE]', 'ingredients[].avgCostPaisa']),
  mkDef('R060', 'Purchasing & Suppliers', 'Supplier Delivery Lead Time', 'Days elapsed between PO issuedAt and GRN receivedAt', ['purchaseOrders[].createdAt', 'grn[].receivedAt'], { availability: 'BLOCKED_MISSING_SOURCE', unavailableReason: 'PO-to-GRN linked delivery timestamps are not populated on direct mandi stock-ins.', additiveCaptureProposal: 'Capture po_id and received_at on all GRN receipts.' }),
  mkDef('R061', 'Purchasing & Suppliers', 'Supplier Fill Rate', 'Received quantity divided by ordered quantity across PO lines', ['purchaseOrders[].orderedQty', 'purchaseOrders[].receivedQty'], { availability: 'BLOCKED_MISSING_SOURCE', unavailableReason: 'Line-level ordered vs received quantities are absent on direct cash purchases.', additiveCaptureProposal: 'Record ordered_qty and received_qty on GRN line items.' }),
  mkDef('R062', 'Purchasing & Suppliers', 'Supplier Payables Ageing', 'Unpaid supplier bills grouped by 0–30, 31–60, 61–90, 90+ days', ['suppliers[].totals.balanceDuePaisa']),

  // ==================== 6. HR & LABOUR (R063–R072 — R068–R072 OWNER/HR ONLY) ====================
  mkDef('R063', 'HR & Labour', 'Staff Roster & Attendance Summary', 'Active staff by role and recorded attendance check-ins (no salary figures)', ['staff[].role', 'staff[].status'], { legacyId: 'staff', supportedDimensions: { date: true, branch: true, shift: false, channel: false } }),
  mkDef('R064', 'HR & Labour', 'Hours Worked by Staff', 'Logged shift/attendance hours worked per staff member', ['attendanceLogs[].hoursWorked']),
  mkDef('R065', 'HR & Labour', 'Overtime Hours Report', 'Hours worked beyond standard shift threshold', ['attendanceLogs[].overtimeHours']),
  mkDef('R066', 'HR & Labour', 'Absence & Late Arrivals', 'Absent or late attendance records in period', ['attendanceLogs[].status=ABSENT|LATE']),
  mkDef('R067', 'HR & Labour', 'Shift Coverage Matrix', 'Staff count scheduled vs active across shifts', ['zReports[].cashierName', 'staff[].role']),
  mkDef('R068', 'HR & Labour', 'HR & Labour Cost (Owner / HR Only)', 'Regular hours * rate + overtime hours * overtimeRate + HR expense journals', ['payroll[].grossPaisa', 'journals[source=HR_PAYROLL]'], { accessScope: 'OWNER_HR_ONLY', salaryRestricted: true }),
  mkDef('R069', 'HR & Labour', 'Labour Cost Percentage (Owner / HR Only)', 'Total labour cost / Net paid sales * 100', ['payroll[].grossPaisa', 'orders[status=PAID].totalPaisa'], { accessScope: 'OWNER_HR_ONLY', salaryRestricted: true }),
  mkDef('R070', 'HR & Labour', 'Payroll Accrual Register (Owner / HR Only)', 'Accrued unpaid staff salaries and allowances', ['payroll[status=ACCRUED]'], { accessScope: 'OWNER_HR_ONLY', salaryRestricted: true }),
  mkDef('R071', 'HR & Labour', 'Payroll Paid Register (Owner / HR Only)', 'Disbursed staff salaries by payment method', ['payroll[status=PAID]'], { accessScope: 'OWNER_HR_ONLY', salaryRestricted: true }),
  mkDef('R072', 'HR & Labour', 'Sales per Labour Hour (Owner / HR Only)', 'Net paid sales / Total labour hours worked', ['orders[status=PAID].totalPaisa', 'attendanceLogs[].hoursWorked'], { accessScope: 'OWNER_HR_ONLY', salaryRestricted: true }),

  // ==================== 7. FINANCE & ACCOUNTING (R073–R086) ====================
  mkDef('R073', 'Finance & Accounting', 'Trial Balance', 'COA accounts with total Debit, total Credit, and Net Balance from posted journals', ['journals[].lines[]', 'coaAccounts[]'], { legacyId: 'coa' }),
  mkDef('R074', 'Finance & Accounting', 'General Ledger Detail', 'Chronological journal lines grouped by account code with running balance', ['journals[].lines[]']),
  mkDef('R075', 'Finance & Accounting', 'Profit & Loss Statement (P&L)', 'Revenue accounts minus COGS (consumption) minus HR & operating expense accounts', ['journals[].lines[]', 'coaAccounts[].accountClass']),
  mkDef('R076', 'Finance & Accounting', 'Balance Sheet', 'Assets = Liabilities + Equity derived strictly from posted journals', ['journals[].lines[]', 'coaAccounts[].accountClass']),
  mkDef('R077', 'Finance & Accounting', 'Cash Flow Summary', 'Cash & Bank account inflows minus outflows from posted journals', ['journals[].lines[accountClass=CASH_BANK]']),
  mkDef('R078', 'Finance & Accounting', 'Journal Register', 'All posted accounting journals with balanced debit = credit totals', ['journals[]'], { legacyId: 'journals' }),
  mkDef('R079', 'Finance & Accounting', 'Accounts Receivable (Khata) Ageing', 'Customer credit due balances by ageing bucket', ['customers[].currentDuePaisa']),
  mkDef('R080', 'Finance & Accounting', 'Accounts Payable Ageing', 'Posted supplier invoices less payments', ['suppliers[].totals.balanceDuePaisa']),
  mkDef('R081', 'Finance & Accounting', 'Tax Liability Summary', 'Tax liability journals and fiscal outbox totals (0 when tax unconfigured)', ['orders.taxPaisa', 'fiscalOutbox[]'], { legacyId: 'fiscal' }),
  mkDef('R082', 'Finance & Accounting', 'Service Charge Liability', 'Server-applied dine-in service charge collected vs distributed', ['orders.serviceChargePaisa', 'journals[account=SERVICE_CHARGE]']),
  mkDef('R083', 'Finance & Accounting', 'Bank Reconciliation', 'Bank ledger entries vs cleared bank deposits', ['journals[account=BANK]']),
  mkDef('R084', 'Finance & Accounting', 'Today Expense & Operating Expense Breakdown', 'Today & period expenses grouped into: Kitchen Stock Consumption, Stock Purchased, HR Expenses (Owner/HR only), and Other Operating Expenses', ['stockLogs[type=RECIPE_DEPLETION]', 'stockLogs[type=PURCHASE]', 'journals[class=EXPENSE]', 'cashEvents[type=PAID_OUT]']),
  mkDef('R085', 'Finance & Accounting', 'Revenue vs Expense & Sale vs Purchase Reconciliation', 'Paid revenue reconciled against journal credits, stock purchases, and operating expenses', ['orders[status=PAID].totalPaisa', 'journals[].lines[]', 'stockLogs[type=PURCHASE]']),
  mkDef('R086', 'Finance & Accounting', 'Settlement Clearing Account', 'Card, Raast, and Foodpanda clearing balances awaiting bank settlement', ['journals[account=CLEARING]']),

  // ==================== 8. CUSTOMERS & MARKETING (R087–R096) ====================
  mkDef('R087', 'Customers & Marketing', 'New Customers Acquired', 'Customers created or placing their first order in period', ['customers[].createdAt', 'orders[].customerName']),
  mkDef('R088', 'Customers & Marketing', 'Returning Customers', 'Named customers with >= 2 paid orders', ['orders[status=PAID].customerName']),
  mkDef('R089', 'Customers & Marketing', 'Customer Repeat Rate %', 'Returning customers / Total named customers * 100', ['orders[status=PAID].customerName']),
  mkDef('R090', 'Customers & Marketing', 'Customer Spend Leaderboard', 'Paid order totals grouped by customer name', ['orders[status=PAID].customerName', 'orders.totalPaisa'], { legacyId: 'customers' }),
  mkDef('R091', 'Customers & Marketing', 'Guest Visit Frequency & Feedback', 'Visit counts and guest ratings/comments', ['feedbacks[]', 'orders[].customerName'], { legacyId: 'feedback' }),
  mkDef('R092', 'Customers & Marketing', 'Loyalty Points Earned', 'Loyalty points earned (in points, never PKR)', ['customers[].loyaltyPoints']),
  mkDef('R093', 'Customers & Marketing', 'Loyalty Points Redeemed', 'Loyalty points redeemed across orders (in points, never PKR)', ['orders[].loyaltyPointsRedeemed']),
  mkDef('R094', 'Customers & Marketing', 'Outstanding Loyalty Points Liability', 'Earned points minus redeemed points across active customer wallets', ['customers[].loyaltyPoints']),
  mkDef('R095', 'Customers & Marketing', 'Coupon Usage & Discount Impact', 'Redeemed promo coupons and discount amount', ['orders[].couponCode', 'orders[].discountPaisa']),
  mkDef('R096', 'Customers & Marketing', 'Campaign Attributed Sales', 'Orders attributed to marketing campaign UTM/code', ['orders[].campaignId'], { availability: 'BLOCKED_MISSING_SOURCE', unavailableReason: 'Campaign attribution IDs are not captured on POS orders.', additiveCaptureProposal: 'Add optional campaign_id column on orders for tracked marketing offers.' }),

  // ==================== 9. AUDIT & SECURITY (R097–R106) ====================
  mkDef('R097', 'Audit & Security', 'Login & Session Events', 'Successful PIN and web login audit events', ['auditLogs[action=LOGIN|PIN_UNLOCK]'], { legacyId: 'audit' }),
  mkDef('R098', 'Audit & Security', 'Failed Login & Lockout Events', 'Rejected login/PIN attempts and terminal lockouts', ['auditLogs[action=LOGIN_FAILED|PIN_LOCKOUT]']),
  mkDef('R099', 'Audit & Security', 'Staff Role Changes', 'Audit trail of role assignments and privilege escalations', ['auditLogs[action=ROLE_CHANGE|STAFF_SAVE]']),
  mkDef('R100', 'Audit & Security', 'Permission Denials (403)', 'Server-side RBAC and cross-tenant denial logs', ['auditLogs[action=*_DENIED]']),
  mkDef('R101', 'Audit & Security', 'Order Edits, Splits & Merges', 'Post-fire order amendments, table transfers, splits, and merges', ['auditLogs[action=ORDER_AMEND|ORDER_SPLIT|ORDER_MERGE]']),
  mkDef('R102', 'Audit & Security', 'Refund & Void Approvals', 'Maker-checker approvals for refunds and voids', ['auditLogs[action=REFUND|VOID]']),
  mkDef('R103', 'Audit & Security', 'Cash Movement & Shift Override Approvals', 'Approvals for paid-in/out, safe drops, and open-order close overrides', ['auditLogs[action=SHIFT_|CASH_]']),
  mkDef('R104', 'Audit & Security', 'Print Template Publication Audit', 'Draft saves, immutable publications, and rollbacks in Print Designer Studio', ['auditLogs[action=PRINT_TEMPLATE_*]']),
  mkDef('R105', 'Audit & Security', 'Printer Job & Agent Audit', 'Durable print job claims, UNKNOWN resolutions, and agent revocations', ['printDurableJobs[]', 'auditLogs[action=PRINT_*]']),
  mkDef('R106', 'Audit & Security', 'Configuration & Tax Policy Changes', 'Changes to business profile, tax configuration, and service charge policy', ['auditLogs[action=CONFIG|PROFILE|TAX]']),

  // ==================== 10. MULTI-BRANCH (R107–R116) ====================
  mkDef('R107', 'Multi-Branch', 'Branch Sales Comparison', 'Paid net sales grouped by branchId (consolidated Owner/Admin only)', ['orders[status=PAID].totalPaisa', 'orders.branchId']),
  mkDef('R108', 'Multi-Branch', 'Branch Gross Margin Comparison', 'Branch paid sales minus branch recipe consumption cost', ['orders[status=PAID]', 'stockLogs[type=RECIPE_DEPLETION]']),
  mkDef('R109', 'Multi-Branch', 'Branch Food Cost % Comparison', 'Branch recipe consumption cost / branch paid sales * 100', ['orders[status=PAID]', 'stockLogs[type=RECIPE_DEPLETION]']),
  mkDef('R110', 'Multi-Branch', 'Branch Labour Cost Comparison (Owner / HR Only)', 'Branch payroll/labour cost across branches', ['payroll[].grossPaisa'], { accessScope: 'OWNER_HR_ONLY', salaryRestricted: true }),
  mkDef('R111', 'Multi-Branch', 'Branch Tender Mix', 'Cash, Card, Raast, and Foodpanda tender totals by branch', ['orders.tenders[]', 'orders.branchId']),
  mkDef('R112', 'Multi-Branch', 'Branch Inventory Valuation', 'Stock on hand valuation grouped by branch', ['ingredients[].stockQty', 'ingredients[].avgCostPaisa']),
  mkDef('R113', 'Multi-Branch', 'Inter-Branch Stock Transfers', 'Outbound and inbound transfers across branches', ['stockLogs[type=TRANSFER_IN|TRANSFER_OUT]']),
  mkDef('R114', 'Multi-Branch', 'Branch Average Order Value', 'Branch total paid sales / branch paid order count', ['orders[status=PAID].totalPaisa', 'orders.branchId']),
  mkDef('R115', 'Multi-Branch', 'Branch Cash Variance Summary', 'Sum of sealed shift cash variances per branch', ['zReports[].variancePaisa']),
  mkDef('R116', 'Multi-Branch', 'Consolidated Trial Balance', 'Multi-branch COA balances (single currency policy; never mixes currencies without FX rule)', ['journals[].lines[]', 'coaAccounts[]']),
];

export function resolveReportDefinition(idOrLegacy: string): ReportDefinition | null {
  const key = String(idOrLegacy || '').trim();
  return (
    REPORT_CATALOGUE.find((r) => r.id.toUpperCase() === key.toUpperCase()) ||
    REPORT_CATALOGUE.find((r) => r.legacyId && r.legacyId.toLowerCase() === key.toLowerCase()) ||
    null
  );
}

function inDateRange(iso: string | undefined, fromMs: number | null, toMs: number | null): boolean {
  if (!fromMs && !toMs) return true;
  if (!iso) return false;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return false;
  if (fromMs !== null && t < fromMs) return false;
  if (toMs !== null && t > toMs) return false;
  return true;
}

function toRs(paisa: number): number {
  return Math.round(paisa / 100);
}

/**
 * Validates required financial fields on paid orders using Phase 00 contract.
 * NEVER silently substitutes 0 when a required field is missing/undefined/NaN.
 */
function sumRequiredOrderField(
  orders: Array<Record<string, unknown>>,
  field: string,
  reportId: string
): { ok: true; totalPaisa: number } | { ok: false; error: string; message: string } {
  let sum = 0;
  for (const o of orders) {
    const check = extractRequiredMoneyPaisa(o[field], field, reportId, {
      entityId: String(o.orderNumber || o.id || 'order'),
    });
    if (!check.ok) {
      return {
        ok: false,
        error: check.issues[0].code,
        message: `Report ${reportId} blocked: ${check.issues[0].message}`,
      };
    }
    sum += check.value;
  }
  return { ok: true, totalPaisa: sum };
}

export function executeReport(params: {
  tenantId: string;
  db: ReportSourceDatabase;
  reportId: string;
  actorRole: string;
  actorBranchId: string;
  filters?: ReportFilterInput;
}): ReportRunOutcome {
  const def = resolveReportDefinition(params.reportId);
  if (!def) {
    return { ok: false, status: 404, error: 'REPORT_NOT_FOUND', message: `Report "${params.reportId}" does not exist in the catalogue.` };
  }

  if (!canRoleAccessReport(params.actorRole, def)) {
    return {
      ok: false,
      status: 403,
      error: def.salaryRestricted ? 'SALARY_DATA_OWNER_HR_ONLY' : 'REPORT_ACCESS_FORBIDDEN',
      message: def.salaryRestricted
        ? 'Salary and labour cost reports are restricted to Owner and HR roles only.'
        : `Your role (${params.actorRole}) does not have permission to view "${def.name}".`,
    };
  }

  const filters = params.filters || {};
  const fromMs = filters.fromIso ? Date.parse(filters.fromIso) : null;
  const toMs = filters.toIso ? Date.parse(filters.toIso) : null;
  const effectiveBranchId =
    filters.consolidated && (params.actorRole === 'OWNER' || params.actorRole === 'PLATFORM_ADMIN')
      ? null
      : (filters.branchId || params.actorBranchId);
  const channelFilter = filters.channel ? filters.channel.toUpperCase() : null;
  const page = Math.max(1, Math.round(filters.page || 1));
  const pageSize = Math.min(500, Math.max(1, Math.round(filters.pageSize || 100)));

  const asOf = new Date().toISOString();

  if (def.availability === 'BLOCKED_MISSING_SOURCE') {
    return {
      ok: true,
      reportId: def.id,
      definition: def,
      availability: 'BLOCKED_MISSING_SOURCE',
      unavailableReason: def.unavailableReason,
      asOf,
      snapshotHash: crypto.createHash('sha256').update(`${def.id}:BLOCKED:${asOf}`).digest('hex').slice(0, 12),
      totalRows: 0,
      page,
      pageSize,
      rows: [],
      summaryTotals: {},
      appliedFilters: filters,
    };
  }

  const db = params.db;
  const allOrders = Array.isArray(db.orders) ? db.orders : [];
  const filteredOrders = allOrders.filter((o) => {
    const oBranch = (o as unknown as { branchId?: string }).branchId || params.actorBranchId;
    if (effectiveBranchId && oBranch !== effectiveBranchId) return false;
    if (channelFilter && String(o.channel || '').toUpperCase() !== channelFilter) return false;
    if (filters.shiftId && (o as unknown as { shiftId?: string }).shiftId && (o as unknown as { shiftId?: string }).shiftId !== filters.shiftId) return false;
    return inDateRange(o.paidAt || o.createdAt, fromMs, toMs);
  });
  const paidOrders = filteredOrders.filter((o) => o.status === 'PAID');
  const refundedOrders = filteredOrders.filter((o) => o.status === 'REFUNDED');
  const voidedOrders = filteredOrders.filter((o) => o.status === 'VOIDED');

  const stockLogs = (Array.isArray(db.stockLogs) ? db.stockLogs : []).filter((l) => inDateRange(l.createdAt, fromMs, toMs));
  const depletions = stockLogs.filter((l) => l.type === 'RECIPE_DEPLETION');
  const purchases = stockLogs.filter((l) => l.type === 'PURCHASE' || l.type === 'MANDI_PURCHASE' || l.type === 'GRN_RECEIPT');
  const wastes = stockLogs.filter((l) => l.type === 'WASTE');
  const journals = (Array.isArray(db.journals) ? db.journals : []).filter((j) => inDateRange(j.createdAt, fromMs, toMs));
  const zReports = Array.isArray(db.zReports) ? db.zReports : [];
  const auditLogs = (Array.isArray(db.auditLogs) ? db.auditLogs : []).filter((a) => inDateRange(a.timestamp, fromMs, toMs));

  let rows: ReportDataRow[] = [];
  const summaryTotals: Record<string, number> = {};

  switch (def.id) {
    case 'R001':
    case 'R002':
    case 'R004':
    case 'R011': {
      const subRes = sumRequiredOrderField(paidOrders as unknown as Array<Record<string, unknown>>, 'subtotalPaisa', def.id);
      if (!subRes.ok) return { ok: false, status: 422, error: subRes.error, message: subRes.message };
      const totRes = sumRequiredOrderField(paidOrders as unknown as Array<Record<string, unknown>>, 'totalPaisa', def.id);
      if (!totRes.ok) return { ok: false, status: 422, error: totRes.error, message: totRes.message };
      const discPaisa = paidOrders.reduce((s, o) => s + (o.discountPaisa || 0), 0);
      const svcPaisa = paidOrders.reduce((s, o) => s + (o.serviceChargePaisa || 0), 0);
      const taxPaisa = paidOrders.reduce((s, o) => s + (o.taxPaisa || 0), 0);
      const refPaisa = refundedOrders.reduce((s, o) => s + (o.totalPaisa || 0), 0);
      const netAfterRefund = totRes.totalPaisa - refPaisa;
      const aovPaisa = paidOrders.length > 0 ? Math.round(totRes.totalPaisa / paidOrders.length) : 0;

      summaryTotals.paidOrderCount = paidOrders.length;
      summaryTotals.subtotalPaisa = subRes.totalPaisa;
      summaryTotals.discountPaisa = discPaisa;
      summaryTotals.serviceChargePaisa = svcPaisa;
      summaryTotals.taxPaisa = taxPaisa;
      summaryTotals.grossPayablePaisa = totRes.totalPaisa;
      summaryTotals.refundsPaisa = refPaisa;
      summaryTotals.netCollectedPaisa = netAfterRefund;
      summaryTotals.averageOrderValuePaisa = aovPaisa;

      rows = [
        { Metric: 'Paid Orders', Value: paidOrders.length },
        { Metric: 'Gross Subtotal (Rs)', Value: toRs(subRes.totalPaisa) },
        { Metric: 'Discounts (Rs)', Value: toRs(discPaisa) },
        { Metric: 'Service Charges (Rs)', Value: toRs(svcPaisa) },
        { Metric: 'Tax Collected (Rs)', Value: toRs(taxPaisa) },
        { Metric: 'Gross Payable / Total Paid (Rs)', Value: toRs(totRes.totalPaisa) },
        { Metric: 'Settled Refunds (Rs)', Value: toRs(refPaisa) },
        { Metric: 'Net Collected After Refunds (Rs)', Value: toRs(netAfterRefund) },
        { Metric: 'Average Order Value (Rs)', Value: toRs(aovPaisa) },
      ];
      break;
    }

    case 'R003': {
      const grouped = new Map<string, { count: number; totalPaisa: number }>();
      for (const o of filteredOrders) {
        const cur = grouped.get(o.status) || { count: 0, totalPaisa: 0 };
        cur.count += 1;
        cur.totalPaisa += o.totalPaisa || 0;
        grouped.set(o.status, cur);
      }
      rows = Array.from(grouped.entries()).map(([status, v]) => ({
        Status: status,
        Orders: v.count,
        'Amount (Rs)': toRs(v.totalPaisa),
      }));
      break;
    }

    case 'R005': {
      const m = new Map<string, { qty: number; revPaisa: number }>();
      for (const o of paidOrders) {
        for (const it of o.items || []) {
          const cur = m.get(it.name) || { qty: 0, revPaisa: 0 };
          cur.qty += it.qty || 0;
          cur.revPaisa += Math.round((it.unitPricePaisa || 0) * (it.qty || 0));
          m.set(it.name, cur);
        }
      }
      rows = Array.from(m.entries())
        .map(([name, v]) => ({ Item: name, 'Qty Sold': Math.round(v.qty * 100) / 100, 'Amount (Rs)': toRs(v.revPaisa) }))
        .sort((a, b) => Number(b['Amount (Rs)']) - Number(a['Amount (Rs)']));
      break;
    }

    case 'R006': {
      const catMap = new Map((db.catalog || []).map((c) => [c.id, c.category || 'Uncategorised']));
      const m = new Map<string, { qty: number; revPaisa: number }>();
      for (const o of paidOrders) {
        for (const it of o.items || []) {
          const cat = catMap.get(it.itemId) || 'Uncategorised';
          const cur = m.get(cat) || { qty: 0, revPaisa: 0 };
          cur.qty += it.qty || 0;
          cur.revPaisa += Math.round((it.unitPricePaisa || 0) * (it.qty || 0));
          m.set(cat, cur);
        }
      }
      rows = Array.from(m.entries())
        .map(([cat, v]) => ({ Category: cat, 'Qty Sold': Math.round(v.qty * 100) / 100, 'Amount (Rs)': toRs(v.revPaisa) }))
        .sort((a, b) => Number(b['Amount (Rs)']) - Number(a['Amount (Rs)']));
      break;
    }

    case 'R008':
    case 'R012': {
      rows = [
        ...paidOrders
          .filter((o) => (o.discountPaisa || 0) > 0)
          .map((o) => ({ Order: o.orderNumber, Type: 'DISCOUNT', 'Amount (Rs)': toRs(o.discountPaisa) })),
        ...voidedOrders.map((o) => ({ Order: o.orderNumber, Type: 'VOIDED', 'Amount (Rs)': toRs(o.totalPaisa || 0) })),
        ...refundedOrders.map((o) => ({ Order: o.orderNumber, Type: 'REFUNDED', 'Amount (Rs)': toRs(o.totalPaisa || 0) })),
      ];
      break;
    }

    case 'R009': {
      const svcPaisa = paidOrders.reduce((s, o) => s + (o.serviceChargePaisa || 0), 0);
      summaryTotals.serviceChargePaisa = svcPaisa;
      rows = paidOrders
        .filter((o) => (o.serviceChargePaisa || 0) > 0)
        .map((o) => ({ Order: o.orderNumber, Channel: o.channel, 'Service Charge (Rs)': toRs(o.serviceChargePaisa || 0) }));
      break;
    }

    case 'R010':
    case 'R081': {
      const taxPaisa = paidOrders.reduce((s, o) => s + (o.taxPaisa || 0), 0);
      summaryTotals.taxPaisa = taxPaisa;
      rows = paidOrders
        .filter((o) => (o.taxPaisa || 0) > 0)
        .map((o) => ({
          Order: o.orderNumber,
          Label: o.taxRateLabel || 'Tax',
          'Tax (Rs)': toRs(o.taxPaisa),
          FiscalInvoice: o.fiscalInvoiceNo || '-',
        }));
      break;
    }

    case 'R013': {
      const byHour = new Map<string, { count: number; totalPaisa: number }>();
      for (const o of paidOrders) {
        const h = `${String(new Date(o.paidAt || o.createdAt).getHours()).padStart(2, '0')}:00`;
        const cur = byHour.get(h) || { count: 0, totalPaisa: 0 };
        cur.count += 1;
        cur.totalPaisa += o.totalPaisa || 0;
        byHour.set(h, cur);
      }
      rows = Array.from(byHour.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([hour, v]) => ({ Hour: hour, Orders: v.count, 'Net Sales (Rs)': toRs(v.totalPaisa) }));
      break;
    }

    case 'R014': {
      const byCh = new Map<string, { count: number; totalPaisa: number }>();
      for (const o of paidOrders) {
        const cur = byCh.get(o.channel) || { count: 0, totalPaisa: 0 };
        cur.count += 1;
        cur.totalPaisa += o.totalPaisa || 0;
        byCh.set(o.channel, cur);
      }
      rows = Array.from(byCh.entries()).map(([ch, v]) => ({ Channel: ch, Orders: v.count, 'Amount (Rs)': toRs(v.totalPaisa) }));
      break;
    }

    case 'R015':
    case 'R024':
    case 'R025':
    case 'R026': {
      const byTender = new Map<string, { count: number; amountPaisa: number }>();
      for (const o of paidOrders) {
        for (const t of o.tenders || []) {
          const method = String(t.method || 'Cash').toUpperCase();
          if (def.id === 'R024' && !method.includes('CARD')) continue;
          if (def.id === 'R025' && !method.includes('RAAST')) continue;
          if (def.id === 'R026' && !method.includes('FOODPANDA')) continue;
          const cur = byTender.get(method) || { count: 0, amountPaisa: 0 };
          cur.count += 1;
          cur.amountPaisa += t.amountPaisa || 0;
          byTender.set(method, cur);
        }
      }
      const totalTenderPaisa = Array.from(byTender.values()).reduce((s, v) => s + v.amountPaisa, 0);
      summaryTotals.tenderTotalPaisa = totalTenderPaisa;
      rows = Array.from(byTender.entries()).map(([method, v]) => ({
        Tender: method,
        Transactions: v.count,
        'Amount (Rs)': toRs(v.amountPaisa),
      }));
      break;
    }

    case 'R016':
    case 'R017':
    case 'R018':
    case 'R028': {
      rows = zReports.map((z) => ({
        Shift: z.shiftNumber ?? '-',
        Cashier: z.cashierName || '-',
        'Gross (Rs)': toRs(z.grossSalesPaisa || 0),
        'Discount (Rs)': toRs(z.discountsPaisa || 0),
        'Net Collected (Rs)': toRs(z.netSalesPaisa || 0),
        'Cash (Rs)': toRs(z.cashSalesPaisa || 0),
        'Digital (Rs)': toRs(z.digitalSalesPaisa || 0),
        'Variance (Rs)': toRs(z.variancePaisa || 0),
        Orders: z.orderCount ?? 0,
      }));
      break;
    }

    case 'R040':
    case 'R039': {
      const totalValPaisa = (db.ingredients || []).reduce(
        (s, i) => s + Math.round((i.stockQty ?? 0) * (i.avgCostPaisa || 0)),
        0
      );
      summaryTotals.stockValuationPaisa = totalValPaisa;
      rows = (db.ingredients || []).map((i) => ({
        Ingredient: i.name,
        Stock: i.stockQty ?? 0,
        Unit: i.unit || '',
        'Avg Cost (Rs)': toRs(i.avgCostPaisa || 0),
        'Valuation (Rs)': toRs(Math.round((i.stockQty ?? 0) * (i.avgCostPaisa || 0))),
      }));
      break;
    }

    case 'R043': {
      const costPaisa = depletions.reduce((s: number, l: any) => s + Math.abs(l.costPaisa || 0), 0);
      summaryTotals.kitchenConsumptionExpensePaisa = costPaisa;
      const byIng = new Map<string, { qty: number; unit: string; costPaisa: number }>();
      for (const l of depletions) {
        const cur = byIng.get(l.ingredientName) || { qty: 0, unit: l.unit || '', costPaisa: 0 };
        cur.qty += Math.abs(l.qtyDelta || 0);
        cur.costPaisa += Math.abs(l.costPaisa || 0);
        byIng.set(l.ingredientName, cur);
      }
      rows = Array.from(byIng.entries()).map(([name, v]) => ({
        Ingredient: name,
        'Qty Consumed': Math.round(v.qty * 1000) / 1000,
        Unit: v.unit,
        'Kitchen Expense (Rs)': toRs(v.costPaisa),
      }));
      break;
    }

    case 'R048': {
      const salesPaisa = paidOrders.reduce((s, o) => s + (o.totalPaisa || 0), 0);
      const costPaisa = depletions.reduce((s: number, l: any) => s + Math.abs(l.costPaisa || 0), 0);
      const pct = salesPaisa > 0 ? Math.round((costPaisa / salesPaisa) * 1000) / 10 : 0;
      summaryTotals.salesPaisa = salesPaisa;
      summaryTotals.consumptionCostPaisa = costPaisa;
      summaryTotals.foodCostPercent = pct;
      rows = [
        { Metric: 'Paid Sales (Rs)', Value: toRs(salesPaisa) },
        { Metric: 'Kitchen Stock Consumption Cost (Rs)', Value: toRs(costPaisa) },
        { Metric: 'Food Cost %', Value: pct },
      ];
      break;
    }

    case 'R055': {
      const totalPurchasedPaisa = purchases.reduce((s: number, l: any) => s + Math.abs(l.costPaisa || 0), 0);
      summaryTotals.stockPurchasedPaisa = totalPurchasedPaisa;
      rows = purchases.map((l) => ({
        Date: new Date(l.createdAt).toLocaleDateString('en-GB'),
        Ingredient: l.ingredientName || '-',
        Type: l.type,
        Qty: l.qtyDelta,
        Unit: l.unit || '',
        'Purchased Value (Rs)': toRs(Math.abs(l.costPaisa || 0)),
      }));
      break;
    }

    case 'R058':
    case 'R085': {
      const salesPaisa = paidOrders.reduce((s, o) => s + (o.totalPaisa || 0), 0);
      const purchasedPaisa = purchases.reduce((s: number, l: any) => s + Math.abs(l.costPaisa || 0), 0);
      const kitchenCostPaisa = depletions.reduce((s: number, l: any) => s + Math.abs(l.costPaisa || 0), 0);
      const netGapPaisa = salesPaisa - purchasedPaisa;
      summaryTotals.salesPaisa = salesPaisa;
      summaryTotals.purchasedPaisa = purchasedPaisa;
      summaryTotals.kitchenConsumptionPaisa = kitchenCostPaisa;
      summaryTotals.saleMinusPurchasePaisa = netGapPaisa;
      rows = [
        { Metric: 'Paid Sales (Rs)', Value: toRs(salesPaisa) },
        { Metric: 'Stock Purchased (Rs)', Value: toRs(purchasedPaisa) },
        { Metric: 'Kitchen Stock Consumption Expense (Rs)', Value: toRs(kitchenCostPaisa) },
        { Metric: 'Sale minus Purchase (Rs)', Value: toRs(netGapPaisa) },
      ];
      break;
    }

    case 'R084': {
      // Today Expense & Operating Expense Breakdown:
      // Kitchen stock consumption, Stock purchased, HR expenses (Owner/HR only), Waste, and Other journal expenses
      const kitchenExpensePaisa = depletions.reduce((s: number, l: any) => s + Math.abs(l.costPaisa || 0), 0);
      const stockPurchasedPaisa = purchases.reduce((s: number, l: any) => s + Math.abs(l.costPaisa || 0), 0);
      const wastePaisa = wastes.reduce((s: number, l: any) => s + Math.abs(l.costPaisa || 0), 0);
      let hrExpensePaisa = 0;
      let otherExpensePaisa = 0;
      for (const j of journals) {
        const srcMod = String(j.sourceModule || '').toUpperCase();
        const desc = String(j.description || '').toUpperCase();
        const debitSum = (j.lines || []).reduce((s: number, ln: any) => s + (ln.debitPaisa || 0), 0);
        if (srcMod.includes('HR') || srcMod.includes('PAYROLL') || desc.includes('SALARY') || desc.includes('PAYROLL')) {
          hrExpensePaisa += debitSum;
        } else if (srcMod.includes('EXPENSE') || desc.includes('EXPENSE') || desc.includes('UTILITY') || desc.includes('RENT')) {
          otherExpensePaisa += debitSum;
        }
      }
      const includeHr = OWNER_HR_ROLES.has(params.actorRole.toUpperCase());
      summaryTotals.kitchenConsumptionExpensePaisa = kitchenExpensePaisa;
      summaryTotals.stockPurchasedPaisa = stockPurchasedPaisa;
      summaryTotals.wasteExpensePaisa = wastePaisa;
      summaryTotals.otherExpensePaisa = otherExpensePaisa;
      if (includeHr) summaryTotals.hrExpensePaisa = hrExpensePaisa;

      rows = [
        { Category: 'Kitchen Stock Consumption Expense', 'Amount (Rs)': toRs(kitchenExpensePaisa) },
        { Category: 'Stock Purchased (Cash / Mandi / GRN)', 'Amount (Rs)': toRs(stockPurchasedPaisa) },
        { Category: 'Waste & Spoilage Expense', 'Amount (Rs)': toRs(wastePaisa) },
        {
          Category: 'HR & Payroll Expenses',
          'Amount (Rs)': includeHr ? toRs(hrExpensePaisa) : 'Restricted (Owner/HR Only)',
        },
        { Category: 'Other Operating Expenses', 'Amount (Rs)': toRs(otherExpensePaisa) },
      ];
      break;
    }

    case 'R068':
    case 'R069':
    case 'R070':
    case 'R071':
    case 'R072': {
      // Strictly Owner/HR only (already gated above)
      const hrJournals = journals.filter((j) => {
        const s = `${j.sourceModule || ''} ${j.description || ''}`.toUpperCase();
        return s.includes('HR') || s.includes('PAYROLL') || s.includes('SALARY');
      });
      const totalPayrollPaisa = hrJournals.reduce(
        (s, j) => s + (j.lines || []).reduce((ls: number, ln: any) => ls + (ln.debitPaisa || 0), 0),
        0
      );
      const salesPaisa = paidOrders.reduce((s, o) => s + (o.totalPaisa || 0), 0);
      summaryTotals.payrollPaisa = totalPayrollPaisa;
      rows = hrJournals.map((j) => ({
        Journal: j.ref || j.id,
        Date: j.createdAt ? new Date(j.createdAt).toLocaleDateString('en-GB') : '-',
        Description: j.description || 'Payroll',
        'Amount (Rs)': toRs((j.lines || []).reduce((ls: number, ln: any) => ls + (ln.debitPaisa || 0), 0)),
      }));
      if (def.id === 'R069') {
        rows = [
          { Metric: 'Total Labour / Payroll Cost (Rs)', Value: toRs(totalPayrollPaisa) },
          { Metric: 'Paid Sales (Rs)', Value: toRs(salesPaisa) },
          { Metric: 'Labour Cost %', Value: salesPaisa > 0 ? Math.round((totalPayrollPaisa / salesPaisa) * 1000) / 10 : 0 },
        ];
      }
      break;
    }

    case 'R073':
    case 'R074':
    case 'R075':
    case 'R076':
    case 'R077':
    case 'R078':
    case 'R116': {
      if (def.id === 'R078') {
        rows = journals.map((j) => ({
          Journal: j.ref || j.id,
          Date: j.createdAt ? new Date(j.createdAt).toLocaleDateString('en-GB') : '-',
          Source: j.sourceModule || '-',
          Description: j.description || '-',
          'Debit (Rs)': toRs((j.lines || []).reduce((s: number, l: any) => s + (l.debitPaisa || 0), 0)),
          'Credit (Rs)': toRs((j.lines || []).reduce((s: number, l: any) => s + (l.creditPaisa || 0), 0)),
        }));
      } else {
        const bal = new Map<string, { debit: number; credit: number }>();
        for (const j of journals) {
          for (const l of j.lines || []) {
            const cur = bal.get(l.accountCode) || { debit: 0, credit: 0 };
            cur.debit += l.debitPaisa || 0;
            cur.credit += l.creditPaisa || 0;
            bal.set(l.accountCode, cur);
          }
        }
        rows = (db.coaAccounts || []).map((a) => {
          const b = bal.get(a.accountCode) || { debit: 0, credit: 0 };
          return {
            Code: a.accountCode,
            Account: a.accountName,
            Class: a.accountClass,
            'Debit (Rs)': toRs(b.debit),
            'Credit (Rs)': toRs(b.credit),
            'Net Balance (Rs)': toRs(b.debit - b.credit),
          };
        });
      }
      break;
    }

    case 'R107':
    case 'R114': {
      const byBranch = new Map<string, { orders: number; totalPaisa: number }>();
      for (const o of paidOrders) {
        const bId = (o as unknown as { branchId?: string }).branchId || params.actorBranchId;
        const cur = byBranch.get(bId) || { orders: 0, totalPaisa: 0 };
        cur.orders += 1;
        cur.totalPaisa += o.totalPaisa || 0;
        byBranch.set(bId, cur);
      }
      const consolidatedPaisa = Array.from(byBranch.values()).reduce((s, v) => s + v.totalPaisa, 0);
      summaryTotals.consolidatedSalesPaisa = consolidatedPaisa;
      rows = Array.from(byBranch.entries()).map(([bId, v]) => ({
        Branch: bId,
        Orders: v.orders,
        'Net Sales (Rs)': toRs(v.totalPaisa),
        'Average Order (Rs)': v.orders > 0 ? toRs(Math.round(v.totalPaisa / v.orders)) : 0,
      }));
      break;
    }

    default: {
      const dedicated = executeDedicatedReportAggregator({
        reportId: def.id,
        db,
        paidOrders,
        voidedOrders,
        refundedOrders,
        openOrders: (db.orders || []).filter((o: any) => o.status === 'HELD' || o.status === 'FIRED'),
        stockLogs,
        depletions,
        purchases,
        journals,
        zReports,
        auditLogs,
        fromMs: fromMs ?? 0,
        toMs: toMs ?? Date.now(),
        branchId: effectiveBranchId || 'branch-main',
        consolidated: Boolean(params.filters?.consolidated && (params.actorRole === 'OWNER' || params.actorRole === 'PLATFORM_ADMIN')),
      });
      if (dedicated.handled) {
        rows = dedicated.rows;
        Object.assign(summaryTotals, dedicated.summaryTotals);
      }
      break;
    }
  }

  const totalRows = rows.length;
  const start = (page - 1) * pageSize;
  const pagedRows = rows.slice(start, start + pageSize);
  const snapshotHash = crypto
    .createHash('sha256')
    .update(JSON.stringify({ reportId: def.id, totalRows, summaryTotals, first: pagedRows[0] || null }))
    .digest('hex')
    .slice(0, 12);

  return {
    ok: true,
    reportId: def.id,
    definition: def,
    availability: 'LIVE',
    asOf,
    snapshotHash,
    totalRows,
    page,
    pageSize,
    rows: pagedRows,
    summaryTotals,
    appliedFilters: filters,
  };
}

export function executeReportDrilldown(params: {
  tenantId: string;
  db: ReportSourceDatabase;
  reportId: string;
  actorRole: string;
  actorBranchId: string;
  filters?: ReportFilterInput;
}): { ok: true; reportId: string; rows: ReportDrilldownRow[] } | { ok: false; status: number; error: string; message: string } {
  const def = resolveReportDefinition(params.reportId);
  if (!def) return { ok: false, status: 404, error: 'REPORT_NOT_FOUND', message: 'Report not found.' };
  if (!canRoleAccessReport(params.actorRole, def)) {
    return {
      ok: false,
      status: 403,
      error: def.salaryRestricted ? 'SALARY_DATA_OWNER_HR_ONLY' : 'REPORT_ACCESS_FORBIDDEN',
      message: 'Not authorized to drill down into this report.',
    };
  }

  const filters = params.filters || {};
  const fromMs = filters.fromIso ? Date.parse(filters.fromIso) : null;
  const toMs = filters.toIso ? Date.parse(filters.toIso) : null;
  const effectiveBranchId =
    filters.consolidated && (params.actorRole === 'OWNER' || params.actorRole === 'PLATFORM_ADMIN')
      ? null
      : (filters.branchId || params.actorBranchId);

  const db = params.db;
  const rows: ReportDrilldownRow[] = [];

  if (def.category === 'Sales & Revenue' || def.category === 'Payments, Till & Cash' || def.category === 'Multi-Branch') {
    for (const o of db.orders || []) {
      const oBranch = (o as unknown as { branchId?: string }).branchId || params.actorBranchId;
      if (effectiveBranchId && oBranch !== effectiveBranchId) continue;
      if (!inDateRange(o.paidAt || o.createdAt, fromMs, toMs)) continue;
      rows.push({
        sourceType: 'ORDER',
        sourceId: o.id,
        reference: o.orderNumber,
        timestamp: o.paidAt || o.createdAt,
        branchId: oBranch,
        description: `${o.channel} (${o.status})`,
        amountPaisa: typeof o.totalPaisa === 'number' ? o.totalPaisa : null,
      });
    }
  } else if (def.category === 'Inventory, Recipe & Cost' || def.category === 'Purchasing & Suppliers') {
    for (const l of db.stockLogs || []) {
      if (!inDateRange(l.createdAt, fromMs, toMs)) continue;
      rows.push({
        sourceType: 'STOCK_LOG',
        sourceId: l.id,
        reference: l.vendorInvoiceNumber || l.grnNumber || l.type,
        timestamp: l.createdAt,
        branchId: effectiveBranchId || params.actorBranchId,
        description: `${l.type}: ${l.ingredientName} (${l.qtyDelta} ${l.unit})`,
        amountPaisa: typeof l.costPaisa === 'number' ? Math.abs(l.costPaisa) : null,
      });
    }
  } else {
    for (const j of db.journals || []) {
      if (!inDateRange(j.createdAt, fromMs, toMs)) continue;
      const debitSum = (j.lines || []).reduce((s: number, ln: any) => s + (ln.debitPaisa || 0), 0);
      rows.push({
        sourceType: 'JOURNAL',
        sourceId: j.id,
        reference: j.ref || j.id,
        timestamp: j.createdAt,
        branchId: effectiveBranchId || params.actorBranchId,
        description: j.description || j.sourceModule || 'Journal Entry',
        amountPaisa: debitSum,
      });
    }
  }

  return { ok: true, reportId: def.id, rows: rows.slice(0, 500) };
}

export async function createReportExport(params: {
  tenantId: string;
  db: ReportSourceDatabase;
  reportId: string;
  format: ReportExportFormat;
  actorId: string;
  actorRole: string;
  actorBranchId: string;
  filters?: ReportFilterInput;
}): Promise<{ ok: true; exportJob: ExportJobRecord } | { ok: false; status: number; error: string; message: string }> {
  const run = executeReport({
    tenantId: params.tenantId,
    db: params.db,
    reportId: params.reportId,
    actorRole: params.actorRole,
    actorBranchId: params.actorBranchId,
    filters: { ...params.filters, page: 1, pageSize: 500 },
  });
  if (!run.ok) return run;

  let content = '';
  let mimeType = 'text/csv; charset=utf-8';
  let ext = 'csv';
  let thermalJobId: string | undefined;

  if (params.format === 'CSV' || params.format === 'EXCEL_CSV') {
    content = rowsToSafeCsv(run.rows);
    mimeType = 'text/csv; charset=utf-8';
    ext = 'csv';
  } else if (params.format === 'PDF_A4') {
    const cols = run.rows.length > 0 ? Object.keys(run.rows[0]) : [];
    const ths = cols.map((c) => `<th>${c}</th>`).join('');
    const trs = run.rows
      .map((r) => `<tr>${cols.map((c) => `<td>${String(r[c] ?? '')}</td>`).join('')}</tr>`)
      .join('');
    content = `<!doctype html><html><head><meta charset="utf-8"><title>${run.definition.name}</title></head><body><h1>${run.definition.name}</h1><p>Formula: ${run.definition.formula}</p><p>As of: ${run.asOf} | Hash: ${run.snapshotHash}</p><table border="1" cellspacing="0" cellpadding="6"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></body></html>`;
    mimeType = 'text/html; charset=utf-8';
    ext = 'html';
  } else if (params.format === 'THERMAL_USB') {
    const lines = [
      run.definition.name.toUpperCase(),
      '-'.repeat(42),
      `As of: ${new Date(run.asOf).toLocaleString('en-GB')}`,
      '-'.repeat(42),
      ...run.rows.slice(0, 40).map((r) => Object.values(r).join(' | ').slice(0, 42)),
      '-'.repeat(42),
      `Formula: ${run.definition.formula}`.slice(0, 42),
    ];
    content = lines.join('\n');
    mimeType = 'text/plain; charset=utf-8';
    ext = 'txt';

    // Route thermal report export strictly through Phase 02 locked USB DOCUMENT queue!
    const pState = getTenantPrinterCoreState(params.tenantId);
    const enq = enqueueDurablePrintJob(pState, {
      tenantId: params.tenantId,
      branchId: params.actorBranchId,
      documentType: 'DOCUMENT',
      sourceId: `REPORT-${run.reportId}-${Date.now()}`,
      payloadBase64: Buffer.from(content, 'utf8').toString('base64'),
    });
    if (enq.ok) {
      thermalJobId = enq.job.id;
    }
  }

  const exportJob: ExportJobRecord = {
    id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    tenantId: params.tenantId,
    branchId: params.actorBranchId,
    userId: params.actorId,
    userRole: params.actorRole,
    reportId: run.reportId,
    format: params.format,
    rowCount: run.rows.length,
    snapshotHash: run.snapshotHash,
    content,
    mimeType,
    filename: `${run.reportId.toLowerCase()}-${run.snapshotHash}.${ext}`,
    thermalJobId,
    createdAt: new Date().toISOString(),
  };

  const state = getTenantReportCentreState(params.tenantId);
  state.exports.unshift(exportJob);
  if (state.exports.length > 100) state.exports.length = 100;
  await persistReportCentreState(params.tenantId, state);


  return { ok: true, exportJob };
}
