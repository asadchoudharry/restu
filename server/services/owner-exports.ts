import type { RektrsDatabase } from '../seed.ts';
import type { BusinessBrandingProfile } from '../../src/types/rektrs.ts';

export type ExportDataset =
  | 'orders'
  | 'tax-ledger'
  | 'journals'
  | 'inventory'
  | 'payroll'
  | 'khata-aging';

export function resolveBusinessProfile(db: RektrsDatabase): BusinessBrandingProfile {
  const existing = (db as RektrsDatabase & { businessProfile?: BusinessBrandingProfile }).businessProfile;
  if (existing) {
    return {
      serviceChargeEnabled: false,
      serviceChargeBps: 1000,
      serviceChargeApplyDineIn: true,
      serviceChargeApplyTakeaway: false,
      serviceChargeApplyDelivery: false,
      ...existing,
    };
  }
  return {
    businessName: db.branchName,
    logoDataUrl: '',
    ntn: '42101-7845123-1',
    strn: '3277876123456',
    posRegistrationId: 'PRA-POS-LHR-88412',
    receiptFooter: 'Thank you for dining with us! Powered by Zill Bill.',
    invoicePrefix: 'ZB',
    bilingualUrdu: true,
    cashTaxBps: db.taxConfig?.cashTaxBps ?? 1600,
    digitalTaxBps: db.taxConfig?.digitalTaxBps ?? 500,
    taxAuthority: db.taxConfig?.taxAuthority ?? 'PRA Punjab',
    serviceChargeEnabled: false,
    serviceChargeBps: 1000,
    serviceChargeApplyDineIn: true,
    serviceChargeApplyTakeaway: false,
    serviceChargeApplyDelivery: false,
    updatedAt: new Date().toISOString(),
  };
}

function escapeCsvCell(val: unknown): string {
  const str = val === null || val === undefined ? '' : String(val);
  // Neutralize Excel formula injection (=, +, -, @ at start of cell)
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (safe.includes(',') || safe.includes('"') || safe.includes('\n') || safe.includes('\r')) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function rowsToCsv(headers: string[], rows: Array<Record<string, unknown>>): string {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => escapeCsvCell(row[h])).join(','));
  }
  return lines.join('\r\n');
}

export function buildOwnerExportDataset(
  db: RektrsDatabase,
  dataset: ExportDataset,
  fromIso?: string,
  toIso?: string
): { headers: string[]; rows: Array<Record<string, unknown>>; filename: string } {
  const fromMs = fromIso ? new Date(fromIso).getTime() : 0;
  const toMs = toIso ? new Date(toIso).getTime() : Number.MAX_SAFE_INTEGER;
  const inRange = (iso: string) => {
    const t = new Date(iso).getTime();
    return !Number.isFinite(t) || (t >= fromMs && t <= toMs);
  };

  if (dataset === 'orders') {
    const rows = db.orders
      .filter((o) => inRange(o.createdAt))
      .map((o) => ({
        order_id: o.id,
        order_number: o.orderNumber,
        created_at: o.createdAt,
        channel: o.channel,
        status: o.status,
        subtotal_paisa: o.subtotalPaisa,
        discount_paisa: o.discountPaisa,
        tax_paisa: o.taxPaisa,
        total_paisa: o.totalPaisa,
        fiscal_invoice_no: o.fiscalInvoiceNo || '',
        cashier: o.customerName || o.channel || '',
      }));
    return {
      headers: [
        'order_id',
        'order_number',
        'created_at',
        'channel',
        'status',
        'subtotal_paisa',
        'discount_paisa',
        'tax_paisa',
        'total_paisa',
        'fiscal_invoice_no',
        'cashier',
      ],
      rows,
      filename: `zillbill-orders-${new Date().toISOString().slice(0, 10)}.csv`,
    };
  }

  if (dataset === 'tax-ledger') {
    const rows = db.orders
      .filter((o) => o.status === 'PAID' && inRange(o.createdAt))
      .map((o) => ({
        order_number: o.orderNumber,
        created_at: o.createdAt,
        fiscal_provider: o.fiscalProvider || db.taxConfig?.taxAuthority || 'PRA',
        fiscal_invoice_no: o.fiscalInvoiceNo || '',
        net_sales_paisa: Math.max(0, o.subtotalPaisa - o.discountPaisa),
        tax_rate_label: o.taxRateLabel || '',
        tax_paisa: o.taxPaisa,
        total_paisa: o.totalPaisa,
      }));
    return {
      headers: [
        'order_number',
        'created_at',
        'fiscal_provider',
        'fiscal_invoice_no',
        'net_sales_paisa',
        'tax_rate_label',
        'tax_paisa',
        'total_paisa',
      ],
      rows,
      filename: `zillbill-tax-ledger-${new Date().toISOString().slice(0, 10)}.csv`,
    };
  }

  if (dataset === 'journals') {
    const rows: Array<Record<string, unknown>> = [];
    for (const j of db.journals.filter((x) => inRange(x.createdAt))) {
      for (const line of j.lines) {
        rows.push({
          journal_id: j.id,
          ref: j.ref,
          created_at: j.createdAt,
          source_module: j.sourceModule,
          description: j.description,
          account_code: line.accountCode,
          account_name: line.accountName,
          debit_paisa: line.debitPaisa,
          credit_paisa: line.creditPaisa,
        });
      }
    }
    return {
      headers: [
        'journal_id',
        'ref',
        'created_at',
        'source_module',
        'description',
        'account_code',
        'account_name',
        'debit_paisa',
        'credit_paisa',
      ],
      rows,
      filename: `zillbill-journals-${new Date().toISOString().slice(0, 10)}.csv`,
    };
  }

  if (dataset === 'inventory') {
    const rows = db.ingredients.map((i) => ({
      ingredient_id: i.id,
      name: i.name,
      unit: i.unit,
      stock_qty: i.stockQty,
      reorder_level: i.reorderLevel,
      unit_cost_paisa: i.avgCostPaisa,
      valuation_paisa: Math.round(i.stockQty * i.avgCostPaisa),
    }));
    return {
      headers: [
        'ingredient_id',
        'name',
        'unit',
        'stock_qty',
        'reorder_level',
        'unit_cost_paisa',
        'valuation_paisa',
      ],
      rows,
      filename: `zillbill-inventory-${new Date().toISOString().slice(0, 10)}.csv`,
    };
  }

  if (dataset === 'payroll') {
    const rows = db.staff.map((s) => ({
      staff_id: s.id,
      name: s.name,
      role: s.role,
      status: s.status || 'ACTIVE',
      branch: s.branch,
      base_salary_paisa: s.baseSalaryPaisa,
      overtime_paisa: s.overtimePaisa,
      tip_pool_paisa: s.tipPoolPaisa,
      late_fines_paisa: s.lateFinesPaisa,
      peshgi_paisa: s.peshgiPaisa,
      net_payable_paisa: Math.max(
        0,
        s.baseSalaryPaisa + s.overtimePaisa + s.tipPoolPaisa - s.lateFinesPaisa - s.peshgiPaisa
      ),
    }));
    return {
      headers: [
        'staff_id',
        'name',
        'role',
        'status',
        'branch',
        'base_salary_paisa',
        'overtime_paisa',
        'tip_pool_paisa',
        'late_fines_paisa',
        'peshgi_paisa',
        'net_payable_paisa',
      ],
      rows,
      filename: `zillbill-payroll-${new Date().toISOString().slice(0, 10)}.csv`,
    };
  }

  // khata-aging
  const rows = db.customers.map((c) => ({
    customer_id: c.id,
    name: c.name,
    phone: c.phone,
    credit_limit_paisa: c.creditLimitPaisa,
    current_due_paisa: c.currentDuePaisa,
    available_credit_paisa: Math.max(0, c.creditLimitPaisa - c.currentDuePaisa),
    loyalty_cashback_paisa: c.loyaltyCashbackPaisa,
  }));
  return {
    headers: [
      'customer_id',
      'name',
      'phone',
      'credit_limit_paisa',
      'current_due_paisa',
      'available_credit_paisa',
      'loyalty_cashback_paisa',
    ],
    rows,
    filename: `zillbill-khata-aging-${new Date().toISOString().slice(0, 10)}.csv`,
  };
}
