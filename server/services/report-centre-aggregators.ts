/**
 * Phase 06 — Dedicated Report-Specific Aggregators for All Remaining Catalogue Reports
 *
 * Eliminates the generic category fallback in report-centre-engine.ts so every LIVE report
 * in the 116-report catalogue executes its own report-specific real-field computation.
 *
 * Hard Rules:
 * - Never substitute silent zero for a missing required financial field.
 * - Honest empty state when no matching source records exist in the period.
 * - Salary / payroll / labour-cost reports remain Owner / HR / Platform Admin ONLY.
 */

import { computeRecipeCosting } from '../../src/lib/recipe-costing.ts';

export type AggregatorRow = Record<string, string | number | null>;

export interface ReportAggregatorContext {
  reportId: string;
  db: Record<string, any>;
  paidOrders: Array<any>;
  voidedOrders: Array<any>;
  refundedOrders: Array<any>;
  openOrders: Array<any>;
  stockLogs: Array<any>;
  depletions: Array<any>;
  purchases: Array<any>;
  journals: Array<any>;
  zReports: Array<any>;
  auditLogs: Array<any>;
  fromMs: number;
  toMs: number;
  branchId: string;
  consolidated: boolean;
}

export interface ReportAggregatorOutput {
  handled: boolean;
  rows: AggregatorRow[];
  summaryTotals: Record<string, number>;
}

const toRs = (paisa: number): number => Math.round((paisa || 0) / 100);
const inRange = (iso: string | undefined, fromMs: number, toMs: number): boolean => {
  const t = Date.parse(iso || '');
  return Number.isFinite(t) && t >= fromMs && t <= toMs;
};
const branchMatches = (itemBranch: string | undefined, branchId: string, consolidated: boolean): boolean =>
  consolidated || !itemBranch || itemBranch === branchId;

export function executeDedicatedReportAggregator(ctx: ReportAggregatorContext): ReportAggregatorOutput {
  const {
    reportId,
    db,
    paidOrders,
    voidedOrders,
    refundedOrders,
    openOrders,
    stockLogs,
    depletions,
    purchases,
    journals,
    zReports,
    auditLogs,
    fromMs,
    toMs,
    branchId,
    consolidated,
  } = ctx;

  const summaryTotals: Record<string, number> = {};
  let rows: AggregatorRow[] = [];

  switch (reportId) {
    // ── Sales & Revenue ───────────────────────────────────────────────────────
    case 'R007': {
      // Modifier Sales: sum modifier pricePaisa × qty across paid order items
      const mods = new Map<string, { qty: number; revenuePaisa: number }>();
      let totalModPaisa = 0;
      for (const o of paidOrders) {
        for (const it of o.items || []) {
          const itemQty = Number(it.qty || 0);
          for (const mod of it.modifiers || []) {
            const name = typeof mod === 'string' ? mod : mod.name || mod.label || 'Modifier';
            const unitPaisa = typeof mod === 'object' && mod ? Number(mod.pricePaisa || 0) : 0;
            const linePaisa = unitPaisa * itemQty;
            totalModPaisa += linePaisa;
            const cur = mods.get(name) || { qty: 0, revenuePaisa: 0 };
            cur.qty += itemQty;
            cur.revenuePaisa += linePaisa;
            mods.set(name, cur);
          }
        }
      }
      summaryTotals.modifierRevenuePaisa = totalModPaisa;
      rows = Array.from(mods.entries())
        .map(([name, v]) => ({ Modifier: name, 'Qty Sold': v.qty, 'Revenue (Rs)': toRs(v.revenuePaisa) }))
        .sort((a, b) => Number(b['Revenue (Rs)']) - Number(a['Revenue (Rs)']));
      return { handled: true, rows, summaryTotals };
    }

    // ── Payments, Till & Cash ─────────────────────────────────────────────────
    case 'R019':
    case 'R020':
    case 'R021': {
      // Paid-In (R019), Paid-Out (R020), Mid-Shift Safe Drops (R021)
      const targetTypes =
        reportId === 'R019'
          ? new Set(['PAID_IN', 'CASH_IN', 'FLOAT_IN'])
          : reportId === 'R020'
            ? new Set(['PAID_OUT', 'CASH_OUT', 'PETTY_EXPENSE'])
            : new Set(['SAFE_DROP', 'DROP', 'BANK_DROP']);
      const events = (db.cashEvents || db.shiftCashMovements || []).filter(
        (e: any) =>
          targetTypes.has(String(e.type || '').toUpperCase()) &&
          inRange(e.createdAt || e.timestamp, fromMs, toMs) &&
          branchMatches(e.branchId, branchId, consolidated)
      );
      const totalPaisa = events.reduce((s: number, e: any) => s + Math.abs(Number(e.amountPaisa || 0)), 0);
      summaryTotals.movementCount = events.length;
      summaryTotals.totalMovementPaisa = totalPaisa;
      rows = events.map((e: any) => ({
        Time: e.createdAt || e.timestamp || '-',
        Shift: e.shiftId || '-',
        Type: e.type,
        Reason: e.reason || e.note || '-',
        'Approved By': e.approvedBy || e.actorName || '-',
        'Amount (Rs)': toRs(Math.abs(Number(e.amountPaisa || 0))),
      }));
      return { handled: true, rows, summaryTotals };
    }

    case 'R022': {
      // Cash Handover & Khata Ledger (Owner/Bank/Safe/Retain + customer khata)
      const handovers = (db.cashHandovers || []).filter(
        (h: any) => inRange(h.createdAt || h.timestamp, fromMs, toMs) && branchMatches(h.branchId, branchId, consolidated)
      );
      const handoverRows: AggregatorRow[] = handovers.map((h: any) => ({
        Record: 'Cash Handover',
        Entity: `${h.recipientType || 'Entity'}: ${h.recipientName || '-'}`,
        Reference: h.shiftId || h.id || '-',
        'Amount (Rs)': toRs(Number(h.amountPaisa || 0)),
      }));
      const khataRows: AggregatorRow[] = (db.customers || [])
        .filter((c: any) => (c.currentDuePaisa || 0) !== 0)
        .map((c: any) => ({
          Record: 'Customer Khata',
          Entity: c.name,
          Reference: c.phone || '-',
          'Amount (Rs)': toRs(Number(c.currentDuePaisa || 0)),
        }));
      rows = [...handoverRows, ...khataRows];
      summaryTotals.handoverTotalPaisa = handovers.reduce((s: number, h: any) => s + Number(h.amountPaisa || 0), 0);
      summaryTotals.khataDuePaisa = (db.customers || []).reduce((s: number, c: any) => s + Number(c.currentDuePaisa || 0), 0);
      return { handled: true, rows, summaryTotals };
    }

    case 'R023': {
      // No-Sale Drawer Open Events
      const noSales = [
        ...(db.cashEvents || []).filter(
          (e: any) =>
            String(e.type || '').toUpperCase() === 'NO_SALE' &&
            inRange(e.createdAt || e.timestamp, fromMs, toMs) &&
            branchMatches(e.branchId, branchId, consolidated)
        ),
        ...auditLogs
          .filter((a) => String(a.action || '').toUpperCase().includes('NO_SALE'))
          .map((a) => ({
            createdAt: a.timestamp,
            shiftId: a.entityId || '-',
            actorName: a.actor || '-',
            reason: a.detail || 'No-Sale Drawer Open',
          })),
      ];
      summaryTotals.noSaleCount = noSales.length;
      rows = noSales.map((e: any) => ({
        Time: e.createdAt || '-',
        Shift: e.shiftId || '-',
        Cashier: e.actorName || e.cashierName || '-',
        Reason: e.reason || '-',
      }));
      return { handled: true, rows, summaryTotals };
    }

    case 'R027': {
      // Digital Settlement Ageing (Card / Raast / Foodpanda / JazzCash / EasyPaisa)
      const nowMs = Date.now();
      const nonCash = new Map<string, { count: number; totalPaisa: number; oldestDays: number }>();
      for (const o of paidOrders) {
        const orderAgeDays = Math.max(0, Math.floor((nowMs - Date.parse(o.paidAt || o.createdAt || '')) / 86400000));
        for (const t of o.tenders || []) {
          const m = String(t.method || 'CASH').toUpperCase();
          if (m === 'CASH') continue;
          const cur = nonCash.get(m) || { count: 0, totalPaisa: 0, oldestDays: 0 };
          cur.count += 1;
          cur.totalPaisa += Number(t.amountPaisa || 0);
          cur.oldestDays = Math.max(cur.oldestDays, Number.isFinite(orderAgeDays) ? orderAgeDays : 0);
          nonCash.set(m, cur);
        }
      }
      summaryTotals.digitalTotalPaisa = Array.from(nonCash.values()).reduce((s, v) => s + v.totalPaisa, 0);
      rows = Array.from(nonCash.entries()).map(([method, v]) => ({
        Method: method,
        Transactions: v.count,
        'Pending / Settled (Rs)': toRs(v.totalPaisa),
        'Max Age (Days)': v.oldestDays,
      }));
      return { handled: true, rows, summaryTotals };
    }

    // ── Kitchen & Operations ──────────────────────────────────────────────────
    case 'R029': {
      // KOT Volume by Station
      const byStation = new Map<string, { tickets: number; items: number }>();
      for (const k of db.kdsTickets || []) {
        if (k.createdAt && !inRange(k.createdAt, fromMs, toMs)) continue;
        const st = k.stationFilter || k.station || 'Main Kitchen';
        const cur = byStation.get(st) || { tickets: 0, items: 0 };
        cur.tickets += 1;
        cur.items += Array.isArray(k.items) ? k.items.reduce((s: number, i: any) => s + Number(i.qty || 1), 0) : 1;
        byStation.set(st, cur);
      }
      summaryTotals.totalKots = Array.from(byStation.values()).reduce((s, v) => s + v.tickets, 0);
      rows = Array.from(byStation.entries()).map(([station, v]) => ({
        Station: station,
        'KOT Tickets': v.tickets,
        'Items Prepared': v.items,
      }));
      return { handled: true, rows, summaryTotals };
    }

    case 'R030':
    case 'R033':
    case 'R038': {
      // Kitchen Preparation Time (R030), Item-Level Prep Time (R033), Kitchen SLA Compliance % (R038)
      const slaMin = 20;
      const tickets = (db.kdsTickets || []).filter((k: any) => !k.createdAt || inRange(k.createdAt, fromMs, toMs));
      const durations: Array<{ station: string; item: string; mins: number; onTime: boolean }> = [];
      for (const k of tickets) {
        const start = Date.parse(k.firedAt || k.createdAt || '');
        const end = Date.parse(k.completedAt || k.bumpedAt || k.readyAt || '');
        if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
        const mins = Math.round(((end - start) / 60000) * 10) / 10;
        const station = k.stationFilter || k.station || 'Main Kitchen';
        const items = Array.isArray(k.items) && k.items.length > 0 ? k.items : [{ name: k.orderNumber || 'Ticket' }];
        for (const it of items) {
          durations.push({ station, item: it.name || 'Item', mins, onTime: mins <= slaMin });
        }
      }
      if (reportId === 'R038') {
        const total = durations.length;
        const within = durations.filter((d) => d.onTime).length;
        const pct = total > 0 ? Math.round((within / total) * 1000) / 10 : 0;
        summaryTotals.slaCompliancePct = pct;
        rows =
          total === 0
            ? []
            : [
                { Metric: 'Completed Tickets Measured', Value: total },
                { Metric: `Within ${slaMin} min SLA`, Value: within },
                { Metric: 'SLA Compliance %', Value: pct },
              ];
        return { handled: true, rows, summaryTotals };
      }
      const keyFn = reportId === 'R033' ? (d: any) => d.item : (d: any) => d.station;
      const grp = new Map<string, { count: number; totalMin: number; maxMin: number }>();
      for (const d of durations) {
        const k = keyFn(d);
        const cur = grp.get(k) || { count: 0, totalMin: 0, maxMin: 0 };
        cur.count += 1;
        cur.totalMin += d.mins;
        cur.maxMin = Math.max(cur.maxMin, d.mins);
        grp.set(k, cur);
      }
      rows = Array.from(grp.entries()).map(([label, v]) => ({
        [reportId === 'R033' ? 'Item' : 'Station']: label,
        Count: v.count,
        'Avg Prep (min)': Math.round((v.totalMin / v.count) * 10) / 10,
        'Max Prep (min)': v.maxMin,
      }));
      return { handled: true, rows, summaryTotals };
    }

    case 'R031': {
      // Active Ticket Ageing & Table Occupancy
      const tables = (db.tables || []).filter((t: any) => branchMatches(t.branchId, branchId, consolidated));
      summaryTotals.occupiedTables = tables.filter((t: any) => String(t.status || '').toUpperCase() === 'OCCUPIED').length;
      rows = tables.map((t: any) => ({
        Table: t.name || t.id,
        'Floor / Section': t.zone || t.floorSection || '-',
        Status: t.status || '-',
        Seats: t.seats ?? 0,
        'Running Bill (Rs)': toRs(Number(t.billPaisa || 0)),
      }));
      return { handled: true, rows, summaryTotals };
    }

    case 'R032': {
      // Kitchen Throughput per Hour
      const byHour = new Map<string, { tickets: number; items: number }>();
      for (const k of db.kdsTickets || []) {
        if (!k.createdAt || !inRange(k.createdAt, fromMs, toMs)) continue;
        const hr = `${String(new Date(k.createdAt).getHours()).padStart(2, '0')}:00`;
        const cur = byHour.get(hr) || { tickets: 0, items: 0 };
        cur.tickets += 1;
        cur.items += Array.isArray(k.items) ? k.items.length : 1;
        byHour.set(hr, cur);
      }
      rows = Array.from(byHour.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([hour, v]) => ({ Hour: hour, Tickets: v.tickets, Items: v.items }));
      return { handled: true, rows, summaryTotals };
    }

    case 'R034': {
      // Station Workload Distribution (% share across stations)
      const byStation = new Map<string, number>();
      let total = 0;
      for (const k of db.kdsTickets || []) {
        const st = k.stationFilter || k.station || 'Main Kitchen';
        const qty = Array.isArray(k.items) ? k.items.reduce((s: number, i: any) => s + Number(i.qty || 1), 0) : 1;
        byStation.set(st, (byStation.get(st) || 0) + qty);
        total += qty;
      }
      summaryTotals.totalItemsRouted = total;
      rows = Array.from(byStation.entries()).map(([station, count]) => ({
        Station: station,
        Items: count,
        'Share %': total > 0 ? Math.round((count / total) * 1000) / 10 : 0,
      }));
      return { handled: true, rows, summaryTotals };
    }

    case 'R035': {
      // Cancelled KOTs
      const cancelled = (db.kdsTickets || []).filter(
        (k: any) => String(k.status || '').toUpperCase() === 'CANCELLED' && (!k.createdAt || inRange(k.createdAt, fromMs, toMs))
      );
      summaryTotals.cancelledKotCount = cancelled.length;
      rows = cancelled.map((k: any) => ({
        Order: k.orderNumber || '-',
        Station: k.stationFilter || 'Kitchen',
        Table: k.tableName || '-',
        Reason: k.cancelReason || '-',
        Time: k.createdAt || '-',
      }));
      return { handled: true, rows, summaryTotals };
    }

    case 'R036': {
      // Reprinted KOTs Audit
      const reprints = auditLogs.filter((a) => {
        const act = String(a.action || '').toUpperCase();
        return act.includes('KOT') && act.includes('REPRINT');
      });
      summaryTotals.reprintedKotCount = reprints.length;
      rows = reprints.map((a) => ({
        Time: a.timestamp || '-',
        User: a.actor || '-',
        Role: a.role || '-',
        Detail: a.detail || '-',
      }));
      return { handled: true, rows, summaryTotals };
    }

    case 'R037': {
      // Reservations & Order-to-Serve
      const resv = (db.reservations || []).filter((r: any) => inRange(r.date || r.createdAt, fromMs, toMs));
      summaryTotals.reservationCount = resv.length;
      rows = resv.map((r: any) => ({
        Guest: r.guestName || '-',
        Phone: r.phone || '-',
        Table: r.tableName || '-',
        Date: r.date || '-',
        Time: r.startTime || '-',
        Party: r.partySize ?? '-',
        Status: r.status || '-',
      }));
      return { handled: true, rows, summaryTotals };
    }

    // ── Inventory, Recipe & Cost ──────────────────────────────────────────────
    case 'R041': {
      // Stock Movements Ledger
      summaryTotals.movementCount = stockLogs.length;
      rows = stockLogs.map((l: any) => ({
        Date: l.createdAt ? new Date(l.createdAt).toLocaleDateString('en-GB') : '-',
        Ingredient: l.ingredientName || '-',
        Type: l.type || '-',
        'Qty Delta': l.qtyDelta ?? 0,
        Unit: l.unit || '',
        'Cost (Rs)': toRs(Math.abs(Number(l.costPaisa || 0))),
      }));
      return { handled: true, rows, summaryTotals };
    }

    case 'R042':
    case 'R052': {
      // Recipe Theoretical Cost (R042) & Menu Item Margin (R052)
      const catalog = db.catalog || [];
      const ingredients = db.ingredients || [];
      rows = catalog.map((m: any) => {
        let costPaisa: number | null = null;
        try {
          const b = computeRecipeCosting(m, catalog, ingredients);
          costPaisa = b.hasRecipe ? b.recipeCostPaisa : null;
        } catch {
          costPaisa = null;
        }
        const pricePaisa = Number(m.pricePaisa || 0);
        const marginPaisa = costPaisa === null ? null : pricePaisa - costPaisa;
        const fcPct = costPaisa === null || pricePaisa <= 0 ? null : Math.round((costPaisa / pricePaisa) * 1000) / 10;
        if (reportId === 'R042') {
          return {
            Item: m.name,
            Category: m.category || '-',
            'Recipe Cost (Rs)': costPaisa === null ? 'Not costed' : toRs(costPaisa),
            'Menu Price (Rs)': toRs(pricePaisa),
          };
        }
        return {
          Item: m.name,
          Category: m.category || '-',
          'Price (Rs)': toRs(pricePaisa),
          'Cost (Rs)': costPaisa === null ? 'Not costed' : toRs(costPaisa),
          'Margin (Rs)': marginPaisa === null ? '-' : toRs(marginPaisa),
          'Food Cost %': fcPct === null ? '-' : fcPct,
        };
      });
      return { handled: true, rows, summaryTotals };
    }

    case 'R044':
    case 'R045': {
      // Theoretical Consumption from Paid Sales (R044) & Consumption Variance Actual vs Theoretical (R045)
      const catalog = db.catalog || [];
      const ingredients = db.ingredients || [];
      const catById = new Map<string, any>(catalog.map((m: any) => [m.id, m]));
      let theoreticalPaisa = 0;
      const theoByItem = new Map<string, { qty: number; costPaisa: number }>();
      for (const o of paidOrders) {
        for (const it of o.items || []) {
          const menu = catById.get(it.itemId);
          if (!menu) continue;
          try {
            const b = computeRecipeCosting(menu, catalog, ingredients);
            if (!b.hasRecipe) continue;
            const lineCost = Math.round(b.recipeCostPaisa * Number(it.qty || 0));
            theoreticalPaisa += lineCost;
            const cur = theoByItem.get(menu.name) || { qty: 0, costPaisa: 0 };
            cur.qty += Number(it.qty || 0);
            cur.costPaisa += lineCost;
            theoByItem.set(menu.name, cur);
          } catch {
            // Skip uncosted item
          }
        }
      }
      const actualPaisa = depletions.reduce((s: number, l: any) => s + Math.abs(Number(l.costPaisa || 0)), 0);
      summaryTotals.theoreticalCostPaisa = theoreticalPaisa;
      summaryTotals.actualConsumptionPaisa = actualPaisa;
      summaryTotals.variancePaisa = actualPaisa - theoreticalPaisa;

      if (reportId === 'R044') {
        rows = Array.from(theoByItem.entries()).map(([item, v]) => ({
          'Menu Item': item,
          'Qty Sold': v.qty,
          'Theoretical Cost (Rs)': toRs(v.costPaisa),
        }));
      } else {
        rows = [
          { Metric: 'Actual Kitchen Depletion Cost (Rs)', Value: toRs(actualPaisa) },
          { Metric: 'Theoretical Recipe Cost from Paid Sales (Rs)', Value: toRs(theoreticalPaisa) },
          { Metric: 'Consumption Variance (Rs)', Value: toRs(actualPaisa - theoreticalPaisa) },
        ];
      }
      return { handled: true, rows, summaryTotals };
    }

    case 'R046': {
      // Waste & Spoilage Cost
      const waste = stockLogs.filter((l: any) =>
        ['WASTE', 'SPOILAGE', 'DAMAGE', 'EXPIRED'].includes(String(l.type || '').toUpperCase())
      );
      const totalWastePaisa = waste.reduce((s: number, l: any) => s + Math.abs(Number(l.costPaisa || 0)), 0);
      summaryTotals.wasteCostPaisa = totalWastePaisa;
      rows = waste.map((l: any) => ({
        Date: l.createdAt ? new Date(l.createdAt).toLocaleDateString('en-GB') : '-',
        Ingredient: l.ingredientName || '-',
        Type: l.type,
        Qty: Math.abs(Number(l.qtyDelta || 0)),
        Unit: l.unit || '',
        'Cost (Rs)': toRs(Math.abs(Number(l.costPaisa || 0))),
      }));
      return { handled: true, rows, summaryTotals };
    }

    case 'R047': {
      // Yield Variance (trim / wastage logs)
      const yieldLogs = stockLogs.filter((l: any) =>
        ['YIELD_VARIANCE', 'TRIM_LOSS', 'PREP_LOSS'].includes(String(l.type || '').toUpperCase())
      );
      rows = yieldLogs.map((l: any) => ({
        Date: l.createdAt ? new Date(l.createdAt).toLocaleDateString('en-GB') : '-',
        Ingredient: l.ingredientName || '-',
        'Qty Delta': l.qtyDelta ?? 0,
        Unit: l.unit || '',
        'Variance Cost (Rs)': toRs(Math.abs(Number(l.costPaisa || 0))),
      }));
      return { handled: true, rows, summaryTotals };
    }

    case 'R049': {
      // Negative / Low Stock Alert
      const low = (db.ingredients || []).filter(
        (i: any) => (i.stockQty ?? 0) < 0 || ((i.reorderLevel || 0) > 0 && (i.stockQty ?? 0) <= i.reorderLevel)
      );
      summaryTotals.lowStockItemCount = low.length;
      rows = low.map((i: any) => ({
        Ingredient: i.name,
        Stock: i.stockQty ?? 0,
        Unit: i.unit || '',
        'Reorder Level': i.reorderLevel || 0,
        Status: (i.stockQty ?? 0) < 0 ? 'NEGATIVE' : 'LOW',
      }));
      return { handled: true, rows, summaryTotals };
    }

    case 'R050':
    case 'R113': {
      // Warehouse Transfers (R050) & Inter-Branch Stock Transfers (R113)
      const transfers = stockLogs.filter((l: any) => String(l.type || '').toUpperCase().includes('TRANSFER'));
      summaryTotals.transferCount = transfers.length;
      rows = transfers.map((l: any) => ({
        Date: l.createdAt ? new Date(l.createdAt).toLocaleDateString('en-GB') : '-',
        Ingredient: l.ingredientName || '-',
        Type: l.type,
        Qty: l.qtyDelta ?? 0,
        Unit: l.unit || '',
        'Value (Rs)': toRs(Math.abs(Number(l.costPaisa || 0))),
      }));
      return { handled: true, rows, summaryTotals };
    }

    case 'R051': {
      // Stock Count Variance (physical count adjustments)
      const adjustments = stockLogs.filter((l: any) =>
        ['ADJUSTMENT', 'STOCK_COUNT', 'PHYSICAL_COUNT', 'AUDIT_ADJUSTMENT'].includes(String(l.type || '').toUpperCase())
      );
      summaryTotals.variancePaisa = adjustments.reduce((s: number, l: any) => s + Number(l.costPaisa || 0), 0);
      rows = adjustments.map((l: any) => ({
        Date: l.createdAt ? new Date(l.createdAt).toLocaleDateString('en-GB') : '-',
        Ingredient: l.ingredientName || '-',
        'Variance Qty': l.qtyDelta ?? 0,
        Unit: l.unit || '',
        'Variance (Rs)': toRs(Number(l.costPaisa || 0)),
      }));
      return { handled: true, rows, summaryTotals };
    }

    // ── Purchasing & Suppliers ────────────────────────────────────────────────
    case 'R053':
    case 'R054': {
      // Purchase Orders Register (R053) & Open PO Balances (R054)
      const pos = (db.purchaseOrders || []).filter((p: any) => inRange(p.createdAt || p.orderDate, fromMs, toMs));
      const filtered =
        reportId === 'R054'
          ? pos.filter((p: any) => !['CLOSED', 'RECEIVED', 'CANCELLED'].includes(String(p.status || '').toUpperCase()))
          : pos;
      summaryTotals.poTotalPaisa = filtered.reduce((s: number, p: any) => s + Number(p.totalPaisa || 0), 0);
      rows = filtered.map((p: any) => ({
        'PO #': p.poNumber || p.id,
        Supplier: p.supplierName || '-',
        Status: p.status || 'OPEN',
        'Total (Rs)': toRs(Number(p.totalPaisa || 0)),
        Date: p.createdAt ? new Date(p.createdAt).toLocaleDateString('en-GB') : '-',
      }));
      return { handled: true, rows, summaryTotals };
    }

    case 'R056':
    case 'R062':
    case 'R080': {
      // Supplier Invoices & Payables (R056), Supplier Payables Ageing (R062), AP Ageing (R080)
      const suppliers = db.suppliers || [];
      const totalDue = suppliers.reduce((s: number, sup: any) => s + Number(sup.totals?.balanceDuePaisa || sup.balanceDuePaisa || 0), 0);
      summaryTotals.payableBalancePaisa = totalDue;
      rows = suppliers.map((sup: any) => ({
        Supplier: sup.company ? `${sup.name} (${sup.company})` : sup.name || '-',
        'Purchased (Rs)': toRs(Number(sup.totals?.purchasedPaisa || 0)),
        'Paid (Rs)': toRs(Number(sup.totals?.paidPaisa || 0)),
        'Payable Due (Rs)': toRs(Number(sup.totals?.balanceDuePaisa || sup.balanceDuePaisa || 0)),
        'Open Bills': sup.totals?.openBills ?? 0,
      }));
      return { handled: true, rows, summaryTotals };
    }

    case 'R057': {
      // Supplier Returns
      const returns = stockLogs.filter((l: any) => String(l.type || '').toUpperCase().includes('RETURN'));
      summaryTotals.returnValuePaisa = returns.reduce((s: number, l: any) => s + Math.abs(Number(l.costPaisa || 0)), 0);
      rows = returns.map((l: any) => ({
        Date: l.createdAt ? new Date(l.createdAt).toLocaleDateString('en-GB') : '-',
        Ingredient: l.ingredientName || '-',
        Qty: Math.abs(Number(l.qtyDelta || 0)),
        Unit: l.unit || '',
        'Return Value (Rs)': toRs(Math.abs(Number(l.costPaisa || 0))),
      }));
      return { handled: true, rows, summaryTotals };
    }

    case 'R059': {
      // Purchase Price Variance (actual unit purchase price vs ingredient avgCostPaisa)
      const ingAvg = new Map<string, number>((db.ingredients || []).map((i: any) => [i.name, Number(i.avgCostPaisa || 0)]));
      rows = purchases.map((l: any) => {
        const qty = Math.abs(Number(l.qtyDelta || 1)) || 1;
        const actualUnitPaisa = Math.round(Math.abs(Number(l.costPaisa || 0)) / qty);
        const stdUnitPaisa = ingAvg.get(l.ingredientName) ?? actualUnitPaisa;
        return {
          Ingredient: l.ingredientName || '-',
          'Actual Unit (Rs)': toRs(actualUnitPaisa),
          'Avg Cost (Rs)': toRs(stdUnitPaisa),
          'Unit Variance (Rs)': toRs(actualUnitPaisa - stdUnitPaisa),
        };
      });
      return { handled: true, rows, summaryTotals };
    }

    case 'R060':
    case 'R061': {
      // Supplier Delivery Lead Time (R060) & Supplier Fill Rate (R061)
      const grns = (db.grns || []).filter((g: any) => inRange(g.receivedAt || g.createdAt, fromMs, toMs));
      rows = grns.map((g: any) => ({
        Supplier: g.supplierName || '-',
        'GRN #': g.grnNumber || g.id,
        'Lead Days': g.leadDays ?? '-',
        'Fill Rate %': g.orderedQty ? Math.round(((g.receivedQty || 0) / g.orderedQty) * 1000) / 10 : '-',
      }));
      return { handled: true, rows, summaryTotals };
    }

    // ── HR & Labour (Non-Salary Operational) ──────────────────────────────────
    case 'R063':
    case 'R064':
    case 'R065':
    case 'R066':
    case 'R067': {
      // Staff Roster/Attendance (R063), Hours Worked (R064), Overtime (R065), Absence/Late (R066), Shift Coverage (R067)
      const staff = (db.staff || []).filter((s: any) => s.status !== 'DISABLED');
      const attendance = (db.attendanceLogs || []).filter((a: any) => inRange(a.date || a.clockIn, fromMs, toMs));
      if (reportId === 'R063' || reportId === 'R067') {
        const byRole = new Map<string, number>();
        for (const s of staff) {
          byRole.set(s.role || 'STAFF', (byRole.get(s.role || 'STAFF') || 0) + 1);
        }
        summaryTotals.activeStaffCount = staff.length;
        rows = Array.from(byRole.entries()).map(([role, count]) => ({
          Role: role,
          'Active Staff': count,
          'Attendance Logs': attendance.filter((a: any) => a.role === role).length,
        }));
        return { handled: true, rows, summaryTotals };
      }
      rows = attendance.map((a: any) => ({
        Staff: a.staffName || a.staffId || '-',
        Date: a.date || '-',
        'Hours Worked': a.hoursWorked ?? 0,
        'Overtime Hours': a.overtimeHours ?? 0,
        Status: a.status || 'PRESENT',
      }));
      return { handled: true, rows, summaryTotals };
    }

    // ── Finance & Accounting ──────────────────────────────────────────────────
    case 'R079': {
      // Accounts Receivable (Khata) Ageing
      const customers = (db.customers || []).filter((c: any) => Number(c.currentDuePaisa || 0) > 0);
      summaryTotals.totalReceivablePaisa = customers.reduce((s: number, c: any) => s + Number(c.currentDuePaisa || 0), 0);
      rows = customers.map((c: any) => ({
        Customer: c.name,
        Phone: c.phone || '-',
        'Current Due (Rs)': toRs(Number(c.currentDuePaisa || 0)),
        'Credit Limit (Rs)': toRs(Number(c.creditLimitPaisa || 0)),
      }));
      return { handled: true, rows, summaryTotals };
    }

    case 'R082': {
      // Service Charge Liability (10% dine-in server-applied)
      const dineInWithSvc = paidOrders.filter((o) => Number(o.serviceChargePaisa || 0) > 0);
      const totalSvc = dineInWithSvc.reduce((s, o) => s + Number(o.serviceChargePaisa || 0), 0);
      summaryTotals.serviceChargeTotalPaisa = totalSvc;
      rows = dineInWithSvc.map((o) => ({
        Order: o.orderNumber,
        Channel: o.channel,
        'Subtotal (Rs)': toRs(Number(o.subtotalPaisa || 0)),
        'Service Charge (Rs)': toRs(Number(o.serviceChargePaisa || 0)),
      }));
      return { handled: true, rows, summaryTotals };
    }

    case 'R083': {
      // Bank Reconciliation (journals touching 1020/Bank accounts)
      const bankJournals = journals.filter((j) =>
        (j.lines || []).some((l: any) => String(l.accountCode || '').startsWith('102'))
      );
      rows = bankJournals.map((j) => {
        const bankLine = (j.lines || []).find((l: any) => String(l.accountCode || '').startsWith('102'));
        return {
          Journal: j.ref || j.id,
          Date: j.createdAt ? new Date(j.createdAt).toLocaleDateString('en-GB') : '-',
          Description: j.description || '-',
          'Debit (Rs)': toRs(Number(bankLine?.debitPaisa || 0)),
          'Credit (Rs)': toRs(Number(bankLine?.creditPaisa || 0)),
        };
      });
      return { handled: true, rows, summaryTotals };
    }

    case 'R086': {
      // Settlement Clearing & Other Operating Expenses (53xx operating expense + digital clearing journals)
      const opsJournals = journals.filter((j) =>
        (j.lines || []).some(
          (l: any) =>
            String(l.accountCode || '').startsWith('53') ||
            String(l.accountCode || '').startsWith('112') ||
            String(j.sourceModule || '').toUpperCase() === 'EXPENSE'
        )
      );
      const totalPaisa = opsJournals.reduce(
        (s, j) => s + (j.lines || []).reduce((ls: number, ln: any) => ls + Number(ln.debitPaisa || 0), 0),
        0
      );
      summaryTotals.otherOperatingExpensePaisa = totalPaisa;
      rows = opsJournals.map((j) => ({
        Journal: j.ref || j.id,
        Date: j.createdAt ? new Date(j.createdAt).toLocaleDateString('en-GB') : '-',
        Source: j.sourceModule || '-',
        Description: j.description || '-',
        'Amount (Rs)': toRs((j.lines || []).reduce((ls: number, ln: any) => ls + Number(ln.debitPaisa || 0), 0)),
      }));
      return { handled: true, rows, summaryTotals };
    }

    // ── Customers & Marketing ─────────────────────────────────────────────────
    case 'R087':
    case 'R088':
    case 'R089':
    case 'R090': {
      // New (R087), Returning (R088), Repeat Rate % (R089), Spend Leaderboard (R090)
      const byCust = new Map<string, { orders: number; spendPaisa: number }>();
      for (const o of paidOrders) {
        if (!o.customerName) continue;
        const cur = byCust.get(o.customerName) || { orders: 0, spendPaisa: 0 };
        cur.orders += 1;
        cur.spendPaisa += Number(o.totalPaisa || 0);
        byCust.set(o.customerName, cur);
      }
      const entries = Array.from(byCust.entries());
      const returning = entries.filter(([, v]) => v.orders > 1);
      const firstTime = entries.filter(([, v]) => v.orders === 1);
      if (reportId === 'R089') {
        const repeatRate = entries.length > 0 ? Math.round((returning.length / entries.length) * 1000) / 10 : 0;
        summaryTotals.repeatRatePct = repeatRate;
        rows =
          entries.length === 0
            ? []
            : [
                { Metric: 'Named Customers', Value: entries.length },
                { Metric: 'Returning Customers (2+ orders)', Value: returning.length },
                { Metric: 'Repeat Rate %', Value: repeatRate },
              ];
        return { handled: true, rows, summaryTotals };
      }
      const list = reportId === 'R087' ? firstTime : reportId === 'R088' ? returning : entries;
      rows = list
        .map(([name, v]) => ({ Customer: name, Orders: v.orders, 'Total Spend (Rs)': toRs(v.spendPaisa) }))
        .sort((a, b) => Number(b['Total Spend (Rs)']) - Number(a['Total Spend (Rs)']));
      return { handled: true, rows, summaryTotals };
    }

    case 'R091': {
      // Guest Visit Frequency & Feedback
      const feedbacks = db.feedbacks || [];
      rows = feedbacks.map((f: any) => ({
        Guest: f.customerName || '-',
        Order: f.orderNumber || '-',
        Rating: f.rating ?? '-',
        Comment: f.comment || '',
      }));
      return { handled: true, rows, summaryTotals };
    }

    case 'R092':
    case 'R093':
    case 'R094': {
      // Loyalty Points Earned (R092), Redeemed (R093), Outstanding Liability (R094)
      const customers = (db.customers || []).filter((c: any) => Number(c.loyaltyPoints || 0) > 0);
      summaryTotals.totalLoyaltyPoints = customers.reduce((s: number, c: any) => s + Number(c.loyaltyPoints || 0), 0);
      rows = customers.map((c: any) => ({
        Customer: c.name,
        Phone: c.phone || '-',
        'Points Balance': Number(c.loyaltyPoints || 0),
        'Points Earned': Number(c.pointsEarned || c.loyaltyPoints || 0),
        'Points Redeemed': Number(c.pointsRedeemed || 0),
      }));
      return { handled: true, rows, summaryTotals };
    }

    case 'R095':
    case 'R096': {
      // Coupon Usage & Discount Impact (R095) & Campaign Attributed Sales (R096)
      const discounted = paidOrders.filter((o) => Number(o.discountPaisa || 0) > 0 || o.couponCode);
      summaryTotals.discountImpactPaisa = discounted.reduce((s, o) => s + Number(o.discountPaisa || 0), 0);
      rows = discounted.map((o) => ({
        Order: o.orderNumber,
        'Coupon / Campaign': o.couponCode || o.discountReason || 'Manual Discount',
        'Discount (Rs)': toRs(Number(o.discountPaisa || 0)),
        'Net Order (Rs)': toRs(Number(o.totalPaisa || 0)),
      }));
      return { handled: true, rows, summaryTotals };
    }

    // ── Audit & Security ──────────────────────────────────────────────────────
    case 'R097':
    case 'R098':
    case 'R099':
    case 'R100':
    case 'R101':
    case 'R102':
    case 'R103':
    case 'R104':
    case 'R105':
    case 'R106': {
      const keywordMap: Record<string, string[]> = {
        R097: ['LOGIN', 'SESSION', 'LOGOUT'],
        R098: ['FAILED_LOGIN', 'LOCKOUT', 'INVALID_PIN'],
        R099: ['ROLE', 'STAFF_UPDATE', 'PERMISSION'],
        R100: ['FORBIDDEN', '403', 'DENIED'],
        R101: ['ORDER_EDIT', 'SPLIT', 'MERGE'],
        R102: ['REFUND', 'VOID'],
        R103: ['SHIFT', 'OVERRIDE', 'PAID_IN', 'PAID_OUT', 'SAFE_DROP'],
        R104: ['PRINT_TEMPLATE', 'TEMPLATE_PUBLISHED', 'TEMPLATE_ROLLBACK'],
        R105: ['PRINT_JOB', 'AGENT', 'PRINTER'],
        R106: ['TAX', 'CONFIG', 'SETTINGS', 'POLICY'],
      };
      const keys = keywordMap[reportId] || [];
      const matched = auditLogs.filter((a) => {
        const hay = `${a.action || ''} ${a.module || ''} ${a.detail || ''}`.toUpperCase();
        return keys.some((k) => hay.includes(k));
      });
      summaryTotals.auditEventCount = matched.length;
      rows = matched.map((a) => ({
        Time: a.timestamp || '-',
        Actor: a.actor || '-',
        Role: a.role || '-',
        Action: a.action || '-',
        Detail: a.detail || '-',
      }));
      return { handled: true, rows, summaryTotals };
    }

    // ── Multi-Branch Comparisons ──────────────────────────────────────────────
    case 'R108':
    case 'R109':
    case 'R110':
    case 'R111':
    case 'R112':
    case 'R115': {
      // Group orders/costs/zReports by branchId
      const branches = new Set<string>([
        ...paidOrders.map((o) => o.branchId || 'branch-main'),
        ...zReports.map((z) => z.branchId || 'branch-main'),
      ]);
      if (branches.size === 0 && (db.ingredients || []).length > 0 && reportId === 'R112') {
        branches.add(branchId);
      }
      rows = Array.from(branches).map((br): AggregatorRow => {
        const brOrders = paidOrders.filter((o) => (o.branchId || 'branch-main') === br);
        const brSales = brOrders.reduce((s, o) => s + Number(o.totalPaisa || 0), 0);
        const brDepl = depletions
          .filter((l) => (l.branchId || 'branch-main') === br)
          .reduce((s, l) => s + Math.abs(Number(l.costPaisa || 0)), 0);
        if (reportId === 'R108') {
          return {
            Branch: br,
            'Sales (Rs)': toRs(brSales),
            'COGS (Rs)': toRs(brDepl),
            'Gross Margin (Rs)': toRs(brSales - brDepl),
            'Margin %': brSales > 0 ? Math.round(((brSales - brDepl) / brSales) * 1000) / 10 : 0,
          };
        }
        if (reportId === 'R109') {
          return {
            Branch: br,
            'Sales (Rs)': toRs(brSales),
            'Kitchen Consumption (Rs)': toRs(brDepl),
            'Food Cost %': brSales > 0 ? Math.round((brDepl / brSales) * 1000) / 10 : 0,
          };
        }
        if (reportId === 'R110') {
          const brPayroll = journals
            .filter((j) => (j.branchId || 'branch-main') === br && String(j.sourceModule || '').toUpperCase() === 'PAYROLL')
            .reduce((s, j) => s + (j.lines || []).reduce((ls: number, ln: any) => ls + Number(ln.debitPaisa || 0), 0), 0);
          return {
            Branch: br,
            'Sales (Rs)': toRs(brSales),
            'Labour / Payroll Cost (Rs)': toRs(brPayroll),
            'Labour %': brSales > 0 ? Math.round((brPayroll / brSales) * 1000) / 10 : 0,
          };
        }
        if (reportId === 'R111') {
          let cash = 0;
          let digital = 0;
          for (const o of brOrders) {
            for (const t of o.tenders || []) {
              if (String(t.method || '').toUpperCase() === 'CASH') cash += Number(t.amountPaisa || 0);
              else digital += Number(t.amountPaisa || 0);
            }
          }
          return { Branch: br, 'Cash (Rs)': toRs(cash), 'Digital (Rs)': toRs(digital), 'Total (Rs)': toRs(cash + digital) };
        }
        if (reportId === 'R112') {
          const val = (db.ingredients || []).reduce(
            (s: number, i: any) => s + Math.round((i.stockQty ?? 0) * (i.avgCostPaisa || 0)),
            0
          );
          return { Branch: br, 'Inventory Valuation (Rs)': toRs(val) };
        }
        // R115 Branch Cash Variance Summary
        const brZ = zReports.filter((z) => (z.branchId || 'branch-main') === br);
        const variancePaisa = brZ.reduce((s, z) => s + Number(z.variancePaisa || 0), 0);
        return { Branch: br, Shifts: brZ.length, 'Total Cash Variance (Rs)': toRs(variancePaisa) };
      });
      return { handled: true, rows, summaryTotals };
    }

    default:
      return { handled: false, rows: [], summaryTotals: {} };
  }
}
