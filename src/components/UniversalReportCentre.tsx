import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { computeRecipeCosting } from '../lib/recipe-costing.ts';

type Row = Record<string, string | number>;
interface SupplierRow {
  id: string;
  name: string;
  company?: string;
  totals?: {
    purchasedPaisa: number;
    returnedPaisa: number;
    paidPaisa: number;
    openBills: number;
    balanceDuePaisa: number;
  };
}
interface LegacyReportDef {
  id: string;
  cat: string;
  name: string;
  def: string;
  run: (c: SystemContextPayload, from: number, to: number, suppliers: SupplierRow[]) => Row[];
}

interface CatalogueReportItem {
  id: string;
  legacyId?: string;
  category: string;
  name: string;
  formula: string;
  sourceFields: string[];
  supportedDimensions: Array<'date' | 'branch' | 'shift' | 'channel'>;
  roleScope: 'STANDARD' | 'FINANCE' | 'OWNER_HR_ONLY' | 'OWNER_ADMIN_ONLY';
  availability: 'LIVE' | 'BLOCKED_MISSING_SOURCE';
  blockedReason?: string;
  supportsDrilldown: boolean;
  supportsThermalExport: boolean;
  permittedForRole: boolean;
  isFavourite: boolean;
}

interface ReportDataResponse {
  reportId: string;
  name: string;
  category: string;
  formula: string;
  sourceFields: string[];
  status: 'OK' | 'EMPTY' | 'BLOCKED_MISSING_SOURCE' | 'DATA_INTEGRITY_BLOCKED';
  blockedReason?: string;
  missingFields?: string[];
  rows: Array<Record<string, string | number | null>>;
  summary?: Record<string, string | number>;
  appliedFilters: {
    fromIso: string;
    toIso: string;
    branchId: string;
    shiftId?: string;
    channel?: string;
  };
}

interface DrilldownResponse {
  reportId: string;
  filterKey?: string;
  totalRecords: number;
  records: Array<Record<string, string | number | null>>;
}

const DIMENSION_KEYS = ['date', 'branch', 'shift', 'channel'] as const;
type DimensionKey = (typeof DIMENSION_KEYS)[number];

// Server catalogue sends supportedDimensions as an object map
// ({ date: true, branch: true, shift: false, channel: false }) while this
// screen works with an array. Accept both shapes (and missing/garbage
// values) so the Reports screen can never crash on `.includes`.
export const normalizeSupportedDimensions = (raw: unknown): DimensionKey[] => {
  if (Array.isArray(raw)) {
    return DIMENSION_KEYS.filter((k) => raw.includes(k));
  }
  if (raw && typeof raw === 'object') {
    const map = raw as Record<string, unknown>;
    return DIMENSION_KEYS.filter((k) => map[k] === true);
  }
  return ['date', 'branch'];
};

export const dimensionSupported = (
  item: { supportedDimensions?: unknown } | null | undefined,
  key: DimensionKey
): boolean => normalizeSupportedDimensions(item?.supportedDimensions).includes(key);

const normalizeCatalogueItem = (raw: any): CatalogueReportItem => ({
  id: String(raw?.id ?? ''),
  legacyId: raw?.legacyId,
  category: String(raw?.category ?? 'Reports'),
  name: String(raw?.name ?? raw?.id ?? 'Report'),
  formula: String(raw?.formula ?? ''),
  sourceFields: Array.isArray(raw?.sourceFields) ? raw.sourceFields.map(String) : [],
  supportedDimensions: normalizeSupportedDimensions(raw?.supportedDimensions),
  roleScope:
    raw?.roleScope ??
    (raw?.salaryRestricted || raw?.accessScope === 'OWNER_HR_ONLY'
      ? 'OWNER_HR_ONLY'
      : raw?.accessScope === 'OWNER_ADMIN_ONLY'
        ? 'OWNER_ADMIN_ONLY'
        : 'STANDARD'),
  availability: raw?.availability === 'BLOCKED_MISSING_SOURCE' ? 'BLOCKED_MISSING_SOURCE' : 'LIVE',
  blockedReason: raw?.blockedReason ?? raw?.unavailableReason,
  supportsDrilldown: raw?.supportsDrilldown ?? true,
  supportsThermalExport:
    raw?.supportsThermalExport ??
    (Array.isArray(raw?.exportCapabilities) ? raw.exportCapabilities.includes('THERMAL_USB') : true),
  permittedForRole: raw?.permittedForRole ?? true,
  isFavourite: raw?.isFavourite ?? false,
});

const rs = (p: number) => Math.round((p || 0) / 100);
const inRange = (iso: string | undefined, from: number, to: number) => {
  const t = Date.parse(iso || '');
  return Number.isFinite(t) && t >= from && t <= to;
};
const paid = (c: SystemContextPayload, f: number, t: number) =>
  c.orders.filter((o) => o.status === 'PAID' && inRange(o.paidAt || o.createdAt, f, t));
const group = (rows: Array<[string, number, number]>) =>
  rows
    .map(([name, count, amount]) => ({ Name: name, Count: count, 'Amount (Rs)': rs(amount) }))
    .sort((a, b) => Number(b['Amount (Rs)']) - Number(a['Amount (Rs)']));
const agg = (pairs: Array<[string, number]>) => {
  const m = new Map<string, [number, number]>();
  pairs.forEach(([k, v]) => {
    const e = m.get(k) || [0, 0];
    e[0]++;
    e[1] += v;
    m.set(k, e);
  });
  return group([...m].map(([k, v]) => [k, v[0], v[1]] as [string, number, number]));
};
const aggQty = (triples: Array<[string, number, number]>) => {
  const m = new Map<string, [number, number]>();
  triples.forEach(([k, q, v]) => {
    const e = m.get(k) || [0, 0];
    e[0] += q;
    e[1] += v;
    m.set(k, e);
  });
  return group([...m].map(([k, v]) => [k, Math.round(v[0] * 100) / 100, v[1]] as [string, number, number]));
};
const depletion = (c: SystemContextPayload, f: number, t: number) =>
  (c.stockLogs || []).filter((l) => l.type === 'RECIPE_DEPLETION' && inRange(l.createdAt, f, t));

// Preserved backwards-compatible 28 legacy report definitions (reconciled 1:1 into R001–R116 server catalogue)
export const REPORTS: LegacyReportDef[] = [
  { id: 'sales-summary', cat: 'Sales & Revenue', name: 'Daily Sales Summary', def: 'Paid orders only. Gross = subtotal + service charge; Net collected = total paid.', run: (c, f, t) => { const o = paid(c, f, t); return [{ Metric: 'Paid orders', Value: o.length }, { Metric: 'Subtotal (Rs)', Value: rs(o.reduce((s, x) => s + x.subtotalPaisa, 0)) }, { Metric: 'Discount (Rs)', Value: rs(o.reduce((s, x) => s + x.discountPaisa, 0)) }, { Metric: 'Service charges (Rs)', Value: rs(o.reduce((s, x) => s + (x.serviceChargePaisa || 0), 0)) }, { Metric: 'Tax collected (Rs)', Value: rs(o.reduce((s, x) => s + x.taxPaisa, 0)) }, { Metric: 'Total collected (Rs)', Value: rs(o.reduce((s, x) => s + x.totalPaisa, 0)) }, { Metric: 'Average check (Rs)', Value: o.length ? rs(o.reduce((s, x) => s + x.totalPaisa, 0) / o.length) : 0 }]; } },
  { id: 'channel', cat: 'Sales & Revenue', name: 'Sales by Channel', def: 'Paid orders grouped by channel.', run: (c, f, t) => agg(paid(c, f, t).map((o) => [o.channel, o.totalPaisa])) },
  { id: 'pmix', cat: 'Sales & Revenue', name: 'Item Sales / Product Mix', def: 'Paid order items: Count = quantity sold, Amount = line value.', run: (c, f, t) => aggQty(paid(c, f, t).flatMap((o) => o.items.map((i) => [i.name, i.qty || 0, (i.unitPricePaisa || 0) * (i.qty || 0)] as [string, number, number]))) },
  { id: 'category', cat: 'Sales & Revenue', name: 'Sales by Category', def: 'Paid items grouped by menu category: Count = quantity sold.', run: (c, f, t) => { const cat = new Map(c.catalog.map((m) => [m.id, m.category || 'Uncategorised'])); return aggQty(paid(c, f, t).flatMap((o) => o.items.map((i) => [cat.get(i.itemId) || 'Uncategorised', i.qty || 0, (i.unitPricePaisa || 0) * (i.qty || 0)] as [string, number, number]))); } },
  { id: 'hourly', cat: 'Sales & Revenue', name: 'Hourly Sales', def: 'Paid orders by hour of payment.', run: (c, f, t) => agg(paid(c, f, t).map((o) => [`${new Date(o.paidAt || o.createdAt).getHours()}:00`, o.totalPaisa])) },
  { id: 'table-sales', cat: 'Sales & Revenue', name: 'Table / Floor Sales', def: 'Paid dine-in orders by table.', run: (c, f, t) => agg(paid(c, f, t).map((o) => [o.tableName || o.channel, o.totalPaisa])) },
  { id: 'discounts', cat: 'Sales & Revenue', name: 'Discounts, Voids & Refunds', def: 'Discount on paid orders; voided/refunded orders listed separately.', run: (c, f, t) => [...paid(c, f, t).filter((o) => o.discountPaisa > 0).map((o) => ({ Order: o.orderNumber, Type: 'Discount', 'Amount (Rs)': rs(o.discountPaisa) })), ...c.orders.filter((o) => (o.status === 'VOIDED' || o.status === 'REFUNDED') && inRange(o.createdAt, f, t)).map((o) => ({ Order: o.orderNumber, Type: o.status, 'Amount (Rs)': rs(o.totalPaisa) }))] },
  { id: 'open-orders', cat: 'Sales & Revenue', name: 'Open / Held Orders', def: 'Orders not yet paid or closed.', run: (c) => c.orders.filter((o) => o.status === 'HELD' || o.status === 'FIRED').map((o) => ({ Order: o.orderNumber, Table: o.tableName || '-', Status: o.status, 'Amount (Rs)': rs(o.totalPaisa) })) },
  { id: 'payments', cat: 'Payments, Till & Cash', name: 'Payment Method Summary', def: 'Tender lines on paid orders.', run: (c, f, t) => agg(paid(c, f, t).flatMap((o) => (o.tenders || []).map((x) => [x.method || 'Cash', x.amountPaisa || 0] as [string, number]))) },
  { id: 'zreports', cat: 'Payments, Till & Cash', name: 'Till X / Z Reports', def: 'Sealed shift Z snapshots: gross, discount, net collected, cash/digital split and variance.', run: (c) => (c.zReports || []).map((z) => ({ Shift: z.shiftNumber ?? '-', Cashier: z.cashierName || '-', 'Gross (Rs)': rs(z.grossSalesPaisa || 0), 'Discount (Rs)': rs(z.discountsPaisa || 0), 'Net Collected (Rs)': rs(z.netSalesPaisa || 0), 'Cash (Rs)': rs(z.cashSalesPaisa || 0), 'Digital (Rs)': rs(z.digitalSalesPaisa || 0), 'Variance (Rs)': rs(z.variancePaisa || 0), Orders: z.orderCount ?? '-', Closed: z.closedAt ? new Date(z.closedAt).toLocaleString('en-GB') : '-' })) },
  { id: 'khata', cat: 'Payments, Till & Cash', name: 'Khata Outstanding', def: 'Customer credit balances (current due).', run: (c) => (c.customers || []).filter((x) => (x.currentDuePaisa || 0) !== 0).map((x) => ({ Customer: x.name, Phone: x.phone || '-', 'Balance (Rs)': rs(x.currentDuePaisa || 0), 'Credit Limit (Rs)': rs(x.creditLimitPaisa || 0) })) },
  { id: 'kot-station', cat: 'Kitchen & Operations', name: 'KOT by Station / Kitchen', def: 'Kitchen tickets grouped by station/status.', run: (c) => agg((c.kdsTickets || []).map((k) => [`${k.stationFilter || 'Kitchen'} · ${k.status}`, 0])) },
  { id: 'tables', cat: 'Kitchen & Operations', name: 'Table Occupancy', def: 'Current table status by floor/section, with running bill where occupied.', run: (c) => (c.tables || []).map((x) => ({ Table: x.name || x.id, Floor: x.zone || '-', Status: x.status, Seats: x.seats || 0, 'Running Bill (Rs)': rs(x.billPaisa || 0) })) },
  { id: 'reservations', cat: 'Kitchen & Operations', name: 'Reservations', def: 'Table reservations in period.', run: (c, f, t) => (c.reservations || []).filter((r) => inRange(r.date, f, t)).map((r) => ({ Guest: r.guestName || '-', Phone: r.phone || '-', Table: r.tableName || '-', Date: r.date || '-', Time: r.startTime || '-', Party: r.partySize ?? '-', Status: r.status || '-' })) },
  { id: 'stock-valuation', cat: 'Inventory, Recipe & Cost', name: 'Stock on Hand & Valuation', def: 'Ingredient stock × average cost. Negative stock shown as-is.', run: (c) => (c.ingredients || []).map((i) => ({ Item: i.name, Stock: i.stockQty ?? 0, Unit: i.unit || '', 'Avg Cost (Rs)': rs(i.avgCostPaisa || 0), 'Value (Rs)': rs((i.stockQty ?? 0) * (i.avgCostPaisa || 0)) })).sort((a, b) => Number(b['Value (Rs)']) - Number(a['Value (Rs)'])) },
  { id: 'negative-stock', cat: 'Inventory, Recipe & Cost', name: 'Negative / Low Stock', def: 'Items below zero or reorder level.', run: (c) => (c.ingredients || []).filter((i) => (i.stockQty ?? 0) < 0 || ((i.reorderLevel || 0) > 0 && (i.stockQty ?? 0) <= i.reorderLevel)).map((i) => ({ Item: i.name, Stock: i.stockQty ?? 0, Unit: i.unit || '', 'Reorder Level': i.reorderLevel || 0 })) },
  { id: 'consumption', cat: 'Inventory, Recipe & Cost', name: 'Consumption by Ingredient', def: 'Recipe depletion in period (kitchen consumption): quantity consumed and its cost.', run: (c, f, t) => { const m = new Map<string, { qty: number; unit: string; cost: number }>(); depletion(c, f, t).forEach((l) => { const e = m.get(l.ingredientName) || { qty: 0, unit: l.unit || '', cost: 0 }; e.qty += Math.abs(l.qtyDelta || 0); e.cost += Math.abs(l.costPaisa || 0); m.set(l.ingredientName, e); }); return [...m].map(([name, v]) => ({ Item: name, 'Qty Used': Math.round(v.qty * 1000) / 1000, Unit: v.unit, 'Cost (Rs)': rs(v.cost) })).sort((a, b) => Number(b['Cost (Rs)']) - Number(a['Cost (Rs)'])); } },
  { id: 'food-cost', cat: 'Inventory, Recipe & Cost', name: 'Food Cost %', def: 'Recipe depletion cost ÷ paid sales in period (purchases are not counted as cost).', run: (c, f, t) => { const sales = paid(c, f, t).reduce((s, o) => s + o.totalPaisa, 0); const cost = depletion(c, f, t).reduce((s, l) => s + Math.abs(l.costPaisa || 0), 0); return [{ Metric: 'Paid sales (Rs)', Value: rs(sales) }, { Metric: 'Recipe cost (Rs)', Value: rs(cost) }, { Metric: 'Food cost %', Value: sales ? Math.round((cost / sales) * 1000) / 10 : 0 }]; } },
  { id: 'menu-margin', cat: 'Inventory, Recipe & Cost', name: 'Menu Item Margin', def: 'Menu price vs recipe cost from the costing engine (trim/wastage included); uncosted items marked.', run: (c) => (c.catalog || []).map((m) => { let cost: number | null = null; try { const b = computeRecipeCosting(m, c.catalog, c.ingredients || []); cost = b.hasRecipe ? b.recipeCostPaisa : null; } catch { cost = null; } return { Item: m.name, Category: m.category || '-', 'Price (Rs)': rs(m.pricePaisa || 0), 'Cost (Rs)': cost === null ? 'Not costed' : rs(cost), 'Margin (Rs)': cost === null ? '-' : rs((m.pricePaisa || 0) - cost), 'Food Cost %': cost === null || !m.pricePaisa ? '-' : Math.round((cost / m.pricePaisa) * 1000) / 10 }; }).sort((a, b) => Number(b['Price (Rs)']) - Number(a['Price (Rs)'])) },
  { id: 'suppliers', cat: 'Purchasing & Suppliers', name: 'Supplier Payable', def: 'Supplier ledger totals from Buyer Centre: purchased, paid and balance still payable.', run: (_c, _f, _t, suppliers) => (suppliers || []).map((s) => ({ Supplier: s.company ? `${s.name} (${s.company})` : s.name, 'Purchased (Rs)': rs(s.totals?.purchasedPaisa || 0), 'Paid (Rs)': rs(s.totals?.paidPaisa || 0), 'Payable (Rs)': rs(s.totals?.balanceDuePaisa || 0), 'Open Bills': s.totals?.openBills ?? 0 })).sort((a, b) => Number(b['Payable (Rs)']) - Number(a['Payable (Rs)'])) },
  { id: 'purchases', cat: 'Purchasing & Suppliers', name: 'Purchases', def: 'Purchase, mandi and GRN stock-in entries in period with their value.', run: (c, f, t) => (c.stockLogs || []).filter((l) => inRange(l.createdAt, f, t) && (l.type === 'PURCHASE' || l.type === 'MANDI_PURCHASE' || l.type === 'GRN_RECEIPT')).map((l) => ({ Date: new Date(l.createdAt).toLocaleDateString('en-GB'), Item: l.ingredientName || '-', Qty: l.qtyDelta, Unit: l.unit || '', Type: l.type, Reference: l.vendorInvoiceNumber || l.grnNumber || '-', 'Value (Rs)': rs(Math.abs(l.costPaisa || 0)) })) },
  { id: 'staff', cat: 'HR & Labour', name: 'Staff & Roles', def: 'Active staff by role. Salary detail stays in HR (owner/HR only).', run: (c) => agg((c.staff || []).filter((s) => s.status !== 'DISABLED').map((s) => [s.role, 0])) },
  { id: 'journals', cat: 'Finance & Accounting', name: 'Journal Register', def: 'Accounting journals in period. Amount = total debit of the journal lines.', run: (c, f, t) => (c.journals || []).filter((j) => inRange(j.createdAt, f, t)).map((j) => ({ Journal: j.ref || j.id || '-', Date: j.createdAt ? new Date(j.createdAt).toLocaleDateString('en-GB') : '-', Source: j.sourceModule || '-', Description: j.description || '-', 'Amount (Rs)': rs((j.lines || []).reduce((s, l) => s + (l.debitPaisa || 0), 0)) })) },
  { id: 'coa', cat: 'Finance & Accounting', name: 'Chart of Accounts', def: 'Pakistan COA. Balance = debit − credit posted from journals (negative means credit balance).', run: (c) => { const bal = new Map<string, number>(); (c.journals || []).forEach((j) => (j.lines || []).forEach((l) => bal.set(l.accountCode, (bal.get(l.accountCode) || 0) + (l.debitPaisa || 0) - (l.creditPaisa || 0)))); return (c.coaAccounts || []).map((a) => ({ Code: a.accountCode, Account: a.accountName, Class: a.accountClass, 'Balance (Rs)': rs(bal.get(a.accountCode) || 0) })); } },
  { id: 'customers', cat: 'Customers & Loyalty', name: 'Customer Sales', def: 'Paid orders by named customer.', run: (c, f, t) => agg(paid(c, f, t).filter((o) => o.customerName).map((o) => [o.customerName as string, o.totalPaisa])) },
  { id: 'feedback', cat: 'Customers & Loyalty', name: 'Feedback & Ratings', def: 'Guest feedback entries.', run: (c) => (c.feedbacks || []).map((x) => ({ Guest: x.customerName || '-', Order: x.orderNumber || '-', Rating: x.rating || '-', Comment: x.comment || '' })) },
  { id: 'audit', cat: 'Audit & Exceptions', name: 'Audit Log', def: 'Mutating actions in period.', run: (c, f, t) => (c.auditLogs || []).filter((a) => inRange(a.timestamp, f, t)).map((a) => ({ Time: a.timestamp ? new Date(a.timestamp).toLocaleString('en-GB') : '-', User: a.actor || '-', Role: a.role || '-', Action: a.action || '-', Detail: a.detail || '' })) },
  { id: 'fiscal', cat: 'Audit & Exceptions', name: 'Fiscal Outbox Status', def: 'Only when tax is configured; otherwise empty.', run: (c) => (c.fiscalOutbox || []).map((x) => ({ Order: x.orderNumber, Provider: x.provider, Status: x.status, 'Amount (Rs)': rs(x.totalPaisa || 0) })) },
];

const RANGES: Array<[string, number]> = [
  ['Today', 1],
  ['Last 7 days', 7],
  ['Last 30 days', 30],
  ['Last 90 days', 90],
  ['All time', 3650],
];

const CHANNELS = ['ALL', 'DINE_IN', 'TAKEAWAY', 'DELIVERY', 'AGGREGATOR', 'FOODPANDA'];

const fmtCell = (col: string, v: string | number | null | undefined) => {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'number' && (col.includes('(Rs)') || col.includes('Rs'))) {
    return v.toLocaleString('en-PK');
  }
  return String(v);
};

export const UniversalReportCentre: React.FC<{ ctx: SystemContextPayload }> = ({ ctx }) => {
  const [catalogue, setCatalogue] = useState<CatalogueReportItem[]>([]);
  const [selectedId, setSelectedId] = useState<string>('R001');
  const [days, setDays] = useState<number>(30);
  const [customFrom, setCustomFrom] = useState<string>('');
  const [customTo, setCustomTo] = useState<string>('');
  const [branchId, setBranchId] = useState<string>('CURRENT');
  const [shiftId, setShiftId] = useState<string>('');
  const [channel, setChannel] = useState<string>('ALL');
  const [search, setSearch] = useState<string>('');
  const [onlyFavourites, setOnlyFavourites] = useState<boolean>(false);
  const [onlyLive, setOnlyLive] = useState<boolean>(false);

  const [reportData, setReportData] = useState<ReportDataResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [accessDeniedMessage, setAccessDeniedMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [drilldown, setDrilldown] = useState<DrilldownResponse | null>(null);
  const [drilldownLoading, setDrilldownLoading] = useState<boolean>(false);

  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);

  // Load full 116-report server catalogue
  const loadCatalogue = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/reports/catalogue');
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.reports) && data.reports.length > 0) {
        setCatalogue(data.reports.map(normalizeCatalogueItem));
      }
    } catch {
      // Fallback to local REPORTS if offline
    }
  }, []);

  useEffect(() => {
    loadCatalogue();
    let live = true;
    fetch('/api/v1/procurement-ap/suppliers')
      .then((r) => (r.ok ? r.json() : { suppliers: [] }))
      .then((d) => {
        if (live) setSuppliers(d.suppliers || []);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [loadCatalogue]);

  const effectiveCatalogue: CatalogueReportItem[] = useMemo(() => {
    if (catalogue.length > 0) return catalogue;
    return REPORTS.map((r) => ({
      id: r.id,
      legacyId: r.id,
      category: r.cat,
      name: r.name,
      formula: r.def,
      sourceFields: ['orders', 'stockLogs', 'journals'],
      supportedDimensions: ['date', 'branch'],
      roleScope: 'STANDARD' as const,
      availability: 'LIVE' as const,
      supportsDrilldown: false,
      supportsThermalExport: true,
      permittedForRole: true,
      isFavourite: false,
    }));
  }, [catalogue]);

  const activeDef = useMemo(
    () => effectiveCatalogue.find((r) => r.id === selectedId) || effectiveCatalogue[0],
    [effectiveCatalogue, selectedId]
  );

  const { fromIso, toIso } = useMemo(() => {
    if (customFrom && customTo) {
      return {
        fromIso: new Date(`${customFrom}T00:00:00.000Z`).toISOString(),
        toIso: new Date(`${customTo}T23:59:59.999Z`).toISOString(),
      };
    }
    const now = Date.now();
    return {
      fromIso: new Date(now - days * 86400000).toISOString(),
      toIso: new Date(now).toISOString(),
    };
  }, [days, customFrom, customTo]);

  // Fetch live report data from server
  const fetchReport = useCallback(async () => {
    if (!activeDef) return;
    setLoading(true);
    setAccessDeniedMessage(null);
    setDrilldown(null);
    try {
      const params = new URLSearchParams({
        from: fromIso,
        to: toIso,
      });
      if (branchId === 'ALL') params.set('consolidated', 'true');
      else if (branchId && branchId !== 'CURRENT') params.set('branchId', branchId);
      if (shiftId && dimensionSupported(activeDef, 'shift')) params.set('shiftId', shiftId);
      if (channel && channel !== 'ALL' && dimensionSupported(activeDef, 'channel')) {
        params.set('channel', channel);
      }

      const res = await fetch(`/api/v1/reports/${encodeURIComponent(activeDef.id)}/data?${params.toString()}`);
      if (res.status === 403) {
        const err = await res.json().catch(() => ({}));
        setAccessDeniedMessage(err.message || 'This report is restricted to Owner / HR roles only.');
        setReportData(null);
        return;
      }
      if (res.status === 422) {
        const err = await res.json().catch(() => ({}));
        setReportData({
          reportId: activeDef.id,
          name: activeDef.name,
          category: activeDef.category,
          formula: activeDef.formula,
          sourceFields: activeDef.sourceFields,
          status: 'DATA_INTEGRITY_BLOCKED',
          blockedReason: err.message,
          rows: [],
          appliedFilters: { fromIso, toIso, branchId },
        });
        return;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const raw = await res.json();
      const mappedStatus: ReportDataResponse['status'] =
        raw.availability === 'BLOCKED_MISSING_SOURCE'
          ? 'BLOCKED_MISSING_SOURCE'
          : Array.isArray(raw.rows) && raw.rows.length > 0
            ? 'OK'
            : 'EMPTY';
      setReportData({
        reportId: raw.reportId || activeDef.id,
        name: raw.definition?.name || activeDef.name,
        category: raw.definition?.category || activeDef.category,
        formula: raw.definition?.formula || activeDef.formula,
        sourceFields: raw.definition?.sourceFields || activeDef.sourceFields,
        status: mappedStatus,
        blockedReason: raw.unavailableReason || raw.definition?.blockedReason,
        rows: Array.isArray(raw.rows) ? raw.rows : [],
        summary: raw.summaryTotals || undefined,
        appliedFilters: { fromIso, toIso, branchId },
      });
    } catch {
      // Offline / legacy fallback
      const legacy = REPORTS.find((r) => r.id === activeDef.legacyId || r.id === activeDef.id);
      if (legacy) {
        const rows = legacy.run(ctx, Date.parse(fromIso), Date.parse(toIso), suppliers);
        setReportData({
          reportId: activeDef.id,
          name: activeDef.name,
          category: activeDef.category,
          formula: activeDef.formula,
          sourceFields: activeDef.sourceFields,
          status: rows.length > 0 ? 'OK' : 'EMPTY',
          rows,
          appliedFilters: { fromIso, toIso, branchId },
        });
      } else {
        setReportData(null);
      }
    } finally {
      setLoading(false);
    }
  }, [activeDef, fromIso, toIso, branchId, shiftId, channel, ctx, suppliers]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  const toggleFavourite = async (reportId: string, currentlyFav: boolean) => {
    try {
      const res = await fetch('/api/v1/reports/favourites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reportId, favourite: !currentlyFav }),
      });
      if (res.ok) {
        setCatalogue((prev) =>
          prev.map((item) => (item.id === reportId ? { ...item, isFavourite: !currentlyFav } : item))
        );
      }
    } catch {
      // Ignore transient failure
    }
  };

  const openDrilldown = async (filterKey?: string) => {
    if (!activeDef) return;
    setDrilldownLoading(true);
    try {
      const params = new URLSearchParams({ from: fromIso, to: toIso });
      if (branchId && branchId !== 'CURRENT') params.set('branchId', branchId);
      if (shiftId) params.set('shiftId', shiftId);
      if (channel && channel !== 'ALL') params.set('channel', channel);
      if (filterKey) params.set('filterKey', filterKey);

      const res = await fetch(`/api/v1/reports/${encodeURIComponent(activeDef.id)}/drilldown?${params.toString()}`);
      if (res.status === 403) {
        setStatusMessage('Drill-down restricted to Owner / HR roles.');
        return;
      }
      if (res.ok) {
        const dd = await res.json();
        const records = Array.isArray(dd.rows) ? dd.rows : Array.isArray(dd.records) ? dd.records : [];
        setDrilldown({
          reportId: dd.reportId || activeDef.id,
          filterKey,
          totalRecords: records.length,
          records,
        });
      }
    } catch {
      setStatusMessage('Could not load source transaction drill-down.');
    } finally {
      setDrilldownLoading(false);
    }
  };

  const triggerExport = async (format: 'CSV' | 'EXCEL_CSV' | 'PDF_A4' | 'THERMAL_USB') => {
    if (!activeDef) return;
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/v1/reports/${encodeURIComponent(activeDef.id)}/exports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          format,
          from: fromIso,
          to: toIso,
          branchId: branchId === 'CURRENT' || branchId === 'ALL' ? undefined : branchId,
          consolidated: branchId === 'ALL',
          shiftId: shiftId || undefined,
          channel: channel === 'ALL' ? undefined : channel,
        }),
      });
      const raw = await res.json();
      if (!res.ok) {
        setStatusMessage(raw.message || `Export failed (${res.status})`);
        return;
      }
      const job = raw.exportJob || raw;

      if (format === 'THERMAL_USB') {
        setStatusMessage(
          job.thermalJobId
            ? `Queued on USB receipt/document printer (Job ${job.thermalJobId}, route locked to USB_COM).`
            : 'Queued for USB thermal printer.'
        );
        return;
      }

      if (format === 'PDF_A4' && job.payloadText) {
        const w = window.open('', '_blank', 'width=960,height=720');
        if (w) {
          w.document.open();
          w.document.write(job.payloadText);
          w.document.close();
          w.focus();
          w.print();
        }
        setStatusMessage('Opened A4 print / PDF preview.');
        return;
      }

      if (job.payloadText) {
        const blob = new Blob([job.payloadText], { type: job.mimeType || 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = job.filename || `${activeDef.id}.csv`;
        a.click();
        URL.revokeObjectURL(url);
        setStatusMessage(`Exported ${job.filename || `${activeDef.id}.csv`}.`);
      }
    } catch {
      setStatusMessage('Export request failed.');
    }
  };

  const filteredCatalogue = useMemo(() => {
    const q = search.trim().toLowerCase();
    return effectiveCatalogue.filter((item) => {
      if (onlyFavourites && !item.isFavourite) return false;
      if (onlyLive && item.availability !== 'LIVE') return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.formula.toLowerCase().includes(q)
      );
    });
  }, [effectiveCatalogue, search, onlyFavourites, onlyLive]);

  const categories = useMemo(
    () => Array.from(new Set(filteredCatalogue.map((r) => r.category))),
    [filteredCatalogue]
  );

  const liveCount = useMemo(
    () => effectiveCatalogue.filter((r) => r.availability === 'LIVE').length,
    [effectiveCatalogue]
  );

  const rows = reportData?.rows || [];
  const cols = rows.length > 0 ? Object.keys(rows[0]) : [];
  const branchSupported = activeDef ? dimensionSupported(activeDef, 'branch') : true;
  const shiftSupported = dimensionSupported(activeDef, 'shift');
  const channelSupported = dimensionSupported(activeDef, 'channel');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-black text-slate-900">Universal Report Centre</h2>
          <p className="text-xs text-slate-500">
            {effectiveCatalogue.length}-report catalogue across 10 categories ({liveCount} live from verified production
            data; unimplemented sources marked explicitly — never fabricated).
          </p>
        </div>
        {statusMessage && (
          <div className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200">
            {statusMessage}
          </div>
        )}
      </div>

      {/* Universal Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {RANGES.map(([label, d]) => (
            <button
              key={d}
              onClick={() => {
                setCustomFrom('');
                setCustomTo('');
                setDays(d);
              }}
              className={`h-8 px-3 rounded-lg text-xs font-bold ${
                !customFrom && days === d ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-700'
              }`}
            >
              {label}
            </button>
          ))}
          <input
            type="date"
            value={customFrom}
            onChange={(e) => setCustomFrom(e.target.value)}
            aria-label="From date"
            className="h-8 px-2 border border-slate-300 rounded-lg text-xs"
          />
          <span className="text-xs text-slate-400">to</span>
          <input
            type="date"
            value={customTo}
            onChange={(e) => setCustomTo(e.target.value)}
            aria-label="To date"
            className="h-8 px-2 border border-slate-300 rounded-lg text-xs"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search reports by name, ID (R001–R116), or metric…"
            className="h-8 px-3 border border-slate-300 rounded-lg text-xs flex-1 min-w-[200px]"
          />

          <select
            value={branchId}
            onChange={(e) => setBranchId(e.target.value)}
            disabled={!branchSupported}
            title={branchSupported ? 'Filter by branch' : 'Branch filter not applicable to this report'}
            className="h-8 px-2 border border-slate-300 rounded-lg text-xs disabled:bg-slate-100 disabled:text-slate-400"
          >
            <option value="CURRENT">Current Branch</option>
            <option value="ALL">All Branches (Owner/Admin)</option>
          </select>

          <select
            value={shiftId}
            onChange={(e) => setShiftId(e.target.value)}
            disabled={!shiftSupported}
            title={shiftSupported ? 'Filter by shift' : 'Shift filter not supported for this report'}
            className="h-8 px-2 border border-slate-300 rounded-lg text-xs disabled:bg-slate-100 disabled:text-slate-400"
          >
            <option value="">All Shifts</option>
            {(ctx.zReports || []).slice(0, 30).map((z) => (
              <option key={z.id} value={z.id}>
                Shift #{z.shiftNumber ?? z.id} ({z.cashierName || 'Cashier'})
              </option>
            ))}
          </select>

          <select
            value={channel}
            onChange={(e) => setChannel(e.target.value)}
            disabled={!channelSupported}
            title={channelSupported ? 'Filter by sales channel' : 'Channel filter not supported for this report'}
            className="h-8 px-2 border border-slate-300 rounded-lg text-xs disabled:bg-slate-100 disabled:text-slate-400"
          >
            {CHANNELS.map((ch) => (
              <option key={ch} value={ch}>
                {ch === 'ALL' ? 'All Channels' : ch.replace('_', ' ')}
              </option>
            ))}
          </select>

          <button
            onClick={() => setOnlyFavourites((v) => !v)}
            className={`h-8 px-3 rounded-lg text-xs font-bold border ${
              onlyFavourites ? 'bg-amber-50 border-amber-400 text-amber-800' : 'bg-white border-slate-300 text-slate-600'
            }`}
          >
            ★ Favourites
          </button>

          <button
            onClick={() => setOnlyLive((v) => !v)}
            className={`h-8 px-3 rounded-lg text-xs font-bold border ${
              onlyLive ? 'bg-emerald-50 border-emerald-400 text-emerald-800' : 'bg-white border-slate-300 text-slate-600'
            }`}
          >
            Live Only
          </button>
        </div>
      </div>

      {/* Main Split: 10-Category Catalogue + Report View */}
      <div className="grid md:grid-cols-[310px_1fr] gap-4 items-start">
        <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-3 max-h-[72vh] overflow-y-auto">
          {categories.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">No reports match your search.</p>
          ) : (
            categories.map((cat) => (
              <div key={cat} className="space-y-1">
                <p className="text-[11px] font-black uppercase tracking-wider text-slate-400 px-1">{cat}</p>
                {filteredCatalogue
                  .filter((r) => r.category === cat)
                  .map((r) => (
                    <div
                      key={r.id}
                      className={`flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs ${
                        activeDef?.id === r.id ? 'bg-emerald-50 text-emerald-900 font-bold' : 'hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleFavourite(r.id, r.isFavourite)}
                        title={r.isFavourite ? 'Remove from favourites' : 'Add to favourites'}
                        className={`text-sm leading-none ${r.isFavourite ? 'text-amber-500' : 'text-slate-300 hover:text-amber-400'}`}
                      >
                        ★
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedId(r.id)}
                        className="flex-1 text-left truncate"
                      >
                        <span className="font-mono text-[10px] text-slate-400 mr-1">{r.id}</span>
                        {r.name}
                      </button>
                      {!r.permittedForRole && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 font-bold" title="Owner / HR Only">
                          HR
                        </span>
                      )}
                      {r.availability === 'BLOCKED_MISSING_SOURCE' && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 font-bold" title={r.blockedReason}>
                          Src
                        </span>
                      )}
                    </div>
                  ))}
              </div>
            ))
          )}
        </div>

        {/* Report Detail Pane */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-bold">
                  {activeDef?.id}
                </span>
                <h3 className="font-black text-slate-900 text-base">{activeDef?.name}</h3>
                {activeDef?.roleScope === 'OWNER_HR_ONLY' && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-bold">
                    Owner / HR Only
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">{activeDef?.category}</p>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {activeDef?.supportsDrilldown && reportData?.status === 'OK' && (
                <button
                  onClick={() => openDrilldown()}
                  disabled={drilldownLoading}
                  className="h-8 px-3 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-xs font-bold"
                >
                  {drilldownLoading ? 'Loading…' : 'Drill-Down Source'}
                </button>
              )}
              <button
                onClick={() => triggerExport('CSV')}
                disabled={Boolean(accessDeniedMessage)}
                className="h-8 px-3 bg-slate-900 text-white rounded-lg text-xs font-bold disabled:opacity-40"
              >
                Export CSV
              </button>
              <button
                onClick={() => triggerExport('EXCEL_CSV')}
                disabled={Boolean(accessDeniedMessage)}
                className="h-8 px-3 border border-slate-300 rounded-lg text-xs font-bold text-slate-700 disabled:opacity-40"
              >
                Export Excel
              </button>
              <button
                onClick={() => triggerExport('PDF_A4')}
                disabled={Boolean(accessDeniedMessage)}
                className="h-8 px-3 border border-slate-300 rounded-lg text-xs font-bold text-slate-700 disabled:opacity-40"
              >
                Print / PDF A4
              </button>
              {activeDef?.supportsThermalExport && (
                <button
                  onClick={() => triggerExport('THERMAL_USB')}
                  disabled={Boolean(accessDeniedMessage)}
                  title="Prints strictly on the attached USB receipt/document printer (never Bluetooth KOT)"
                  className="h-8 px-3 border border-slate-300 rounded-lg text-xs font-bold text-slate-700 disabled:opacity-40"
                >
                  Thermal (USB)
                </button>
              )}
            </div>
          </div>

          {/* Summary KPI Strip */}
          {reportData?.summary && Object.keys(reportData.summary).length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {Object.entries(reportData.summary).map(([k, v]) => (
                <div key={k} className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{k}</div>
                  <div className="text-sm font-black text-slate-900 mt-0.5">{fmtCell(k, v)}</div>
                </div>
              ))}
            </div>
          )}

          {/* Report Body / Honest Empty / Blocked / Restricted States */}
          {loading ? (
            <p className="text-sm text-slate-400 py-10 text-center">Loading report data…</p>
          ) : accessDeniedMessage ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-5 text-center space-y-1">
              <p className="text-sm font-bold text-rose-800">Access Restricted</p>
              <p className="text-xs text-rose-700">{accessDeniedMessage}</p>
            </div>
          ) : reportData?.status === 'BLOCKED_MISSING_SOURCE' ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 space-y-1">
              <p className="text-sm font-bold text-amber-900">Source Data Not Yet Captured</p>
              <p className="text-xs text-amber-800">
                {reportData.blockedReason || 'Required source records are not yet captured in this deployment.'}
              </p>
              <p className="text-[11px] text-amber-700">
                Missing source: {(reportData.missingFields || activeDef?.sourceFields || []).join(', ')}
              </p>
            </div>
          ) : reportData?.status === 'DATA_INTEGRITY_BLOCKED' ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-5 space-y-1">
              <p className="text-sm font-bold text-rose-900">Financial Integrity Block</p>
              <p className="text-xs text-rose-800">
                {reportData.blockedReason ||
                  'One or more required financial fields were missing; silent zero substitution is disabled.'}
              </p>
            </div>
          ) : rows.length === 0 ? (
            <p className="text-sm text-slate-400 py-10 text-center">No data for this period.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr>
                    {cols.map((k) => (
                      <th key={k} className="text-left p-2 border-b font-black text-slate-500 whitespace-nowrap">
                        {k}
                      </th>
                    ))}
                    {activeDef?.supportsDrilldown && (
                      <th className="text-right p-2 border-b font-black text-slate-500">Source</th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 300).map((r, i) => (
                    <tr key={i} className="border-b border-slate-100 hover:bg-slate-50">
                      {cols.map((k) => (
                        <td key={k} className="p-2 whitespace-nowrap">
                          {fmtCell(k, r[k])}
                        </td>
                      ))}
                      {activeDef?.supportsDrilldown && (
                        <td className="p-2 text-right">
                          <button
                            type="button"
                            onClick={() => openDrilldown(String(r[cols[0]] ?? ''))}
                            className="text-[11px] font-bold text-emerald-700 hover:underline"
                          >
                            Inspect
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Source Transaction Drill-Down Panel */}
          {drilldown && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-black text-slate-800">
                  Source Transactions ({drilldown.totalRecords})
                  {drilldown.filterKey ? ` — Filter: ${drilldown.filterKey}` : ''}
                </p>
                <button
                  type="button"
                  onClick={() => setDrilldown(null)}
                  className="text-xs font-bold text-slate-500 hover:text-slate-800"
                >
                  Close
                </button>
              </div>
              {drilldown.records.length === 0 ? (
                <p className="text-xs text-slate-400 py-3 text-center">No matching source transactions.</p>
              ) : (
                <div className="overflow-x-auto max-h-60 overflow-y-auto bg-white rounded-lg border border-slate-200">
                  <table className="w-full text-[11px]">
                    <thead>
                      <tr>
                        {Object.keys(drilldown.records[0]).map((k) => (
                          <th key={k} className="text-left p-1.5 border-b font-bold text-slate-500">
                            {k}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {drilldown.records.slice(0, 100).map((rec, idx) => (
                        <tr key={idx} className="border-b border-slate-100">
                          {Object.keys(drilldown.records[0]).map((k) => (
                            <td key={k} className="p-1.5 whitespace-nowrap">
                              {fmtCell(k, rec[k])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Mandatory Definition Note with Formula & Source Fields */}
          {activeDef && (
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-[11px] text-slate-600 space-y-1">
              <div>
                <span className="font-bold text-slate-800">Formula & Definition:</span> {activeDef.formula}
              </div>
              <div>
                <span className="font-bold text-slate-800">Authoritative Source Fields:</span>{' '}
                <code className="font-mono text-[10px] bg-white px-1.5 py-0.5 rounded border border-slate-200">
                  {(activeDef.sourceFields || []).join(', ')}
                </code>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
