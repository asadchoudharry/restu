import type { RektrsDatabase } from '../seed.ts';

export interface MarginLeakItem {
  menuItemId: string;
  name: string;
  category: string;
  sellingPricePaisa: number;
  recipeCostPaisa: number;
  foodCostPct: number;
  recommendedPricePaisa: number;
  severity: 'CRITICAL' | 'WARNING' | 'HEALTHY';
}

export interface DemandForecastDay {
  dayLabel: string;
  dateIso: string;
  projectedOrders: number;
  projectedRevenuePaisa: number;
  recommendedStaffCount: number;
  demandLevel: 'PEAK' | 'HIGH' | 'NORMAL';
}

export interface BiAnomalyAlert {
  id: string;
  category: 'VOID_SPIKE' | 'DISCOUNT_LEAKAGE' | 'STOCK_CRITICAL' | 'MARGIN_EROSION' | 'SHIFT_OPEN';
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  title: string;
  detail: string;
  impactPaisa?: number;
}

export interface BiInsightsReport {
  generatedAt: string;
  currency: string;
  kpis: {
    totalOrders: number;
    completedOrders: number;
    voidedOrders: number;
    voidRatePct: number;
    grossSalesPaisa: number;
    totalDiscountPaisa: number;
    discountRatePct: number;
    avgTicketPaisa: number;
    cashSalesPaisa: number;
    digitalSalesPaisa: number;
  };
  topItems: Array<{ menuItemId: string; name: string; qtySold: number; revenuePaisa: number }>;
  marginLeaks: MarginLeakItem[];
  forecast7Days: DemandForecastDay[];
  forecastBasis: { paidOrders: number; activeDays: number; historyDays: number; note: string };
  anomalies: BiAnomalyAlert[];
  hourlyDemand: Array<{ hour: number; label: string; orders: number; revenuePaisa: number }>;
}

export function computeBiInsights(db: RektrsDatabase, targetFoodCostPct = 35): BiInsightsReport {
  const orders = db.orders || [];
  // Sales KPIs and forecast use PAID orders only. Open/held/fired orders
  // are not sales yet and must never inflate AI Business numbers.
  const completed = orders.filter((o) => ['PAID','SETTLED_EXTERNAL','HANDED_TO_PARTNER'].includes(o.status));
  const voided = orders.filter((o) => o.status === 'VOIDED' || o.status === 'REFUNDED');

  let grossSalesPaisa = 0;
  let totalDiscountPaisa = 0;
  let cashSalesPaisa = 0;
  let digitalSalesPaisa = 0;

  const itemStats = new Map<string, { menuItemId: string; name: string; qtySold: number; revenuePaisa: number }>();
  const hourlyMap = new Map<number, { orders: number; revenuePaisa: number }>();

  for (const o of completed) {
    const total = Number(o.totalPaisa || 0);
    grossSalesPaisa += total;
    totalDiscountPaisa += Number(o.discountPaisa || 0);
    const hasDigital = (o.tenders || []).some((t) => t.method !== 'CASH');
    if (!hasDigital) cashSalesPaisa += total;
    else digitalSalesPaisa += total;

    const dt = o.createdAt ? new Date(o.createdAt) : new Date();
    const hr = Number.isNaN(dt.getTime()) ? 19 : dt.getHours();
    const hBucket = hourlyMap.get(hr) || { orders: 0, revenuePaisa: 0 };
    hBucket.orders += 1;
    hBucket.revenuePaisa += total;
    hourlyMap.set(hr, hBucket);

    for (const line of o.items || []) {
      const id = line.itemId || line.name;
      const cur = itemStats.get(id) || { menuItemId: id, name: line.name, qtySold: 0, revenuePaisa: 0 };
      const qty = Number(line.qty || 1);
      const rev = Number(line.unitPricePaisa || 0) * qty;
      cur.qtySold += qty;
      cur.revenuePaisa += rev;
      itemStats.set(id, cur);
    }
  }

  const totalOrders = orders.length;
  const completedOrders = completed.length;
  const voidedOrders = voided.length;
  const voidRatePct = totalOrders > 0 ? Number(((voidedOrders / totalOrders) * 100).toFixed(2)) : 0;
  const discountRatePct = grossSalesPaisa > 0 ? Number(((totalDiscountPaisa / (grossSalesPaisa + totalDiscountPaisa)) * 100).toFixed(2)) : 0;
  const avgTicketPaisa = completedOrders > 0 ? Math.round(grossSalesPaisa / completedOrders) : 0;

  const topItems = Array.from(itemStats.values())
    .sort((a, b) => b.revenuePaisa - a.revenuePaisa)
    .slice(0, 8);

  // Recipe food-cost analysis from real inventory prices
  const invCostById = new Map<string, number>();
  for (const inv of db.ingredients || []) {
    invCostById.set(inv.id, Number(inv.avgCostPaisa || 0));
  }

  const marginLeaks: MarginLeakItem[] = [];
  for (const m of db.catalog || []) {
    const recipe = m.recipe || [];
    let recipeCostPaisa = 0;
    for (const r of recipe) {
      const unitCost = invCostById.get(r.ingredientId) || 0;
      recipeCostPaisa += Math.round(unitCost * Number(r.qtyPerUnit || 0));
    }
    if (recipeCostPaisa <= 0 && m.pricePaisa > 0) {
      // Skip items without recipe BOM rather than inventing fake costs
      continue;
    }
    const foodCostPct = m.pricePaisa > 0 ? Number(((recipeCostPaisa / m.pricePaisa) * 100).toFixed(1)) : 0;
    const recommendedPricePaisa =
      targetFoodCostPct > 0
        ? Math.ceil(recipeCostPaisa / (targetFoodCostPct / 100) / 500) * 500 // round up to nearest Rs. 5
        : m.pricePaisa;
    const severity: MarginLeakItem['severity'] =
      foodCostPct > targetFoodCostPct + 10 ? 'CRITICAL' : foodCostPct > targetFoodCostPct ? 'WARNING' : 'HEALTHY';
    marginLeaks.push({
      menuItemId: m.id,
      name: m.name,
      category: m.category,
      sellingPricePaisa: m.pricePaisa,
      recipeCostPaisa,
      foodCostPct,
      recommendedPricePaisa,
      severity,
    });
  }
  marginLeaks.sort((a, b) => b.foodCostPct - a.foodCostPct);

  // 7-Day Demand Forecast from ACTUAL paid-order history only.
  // No invented minimums: no floor on daily orders, no assumed ticket,
  // no made-up day-of-week multipliers, no invented staff count.
  const dayTotals = new Map<string, { orders: number; revenuePaisa: number; dow: number }>();
  for (const o of completed) {
    const dt = o.paidAt || o.createdAt ? new Date(o.paidAt || o.createdAt) : null;
    if (!dt || Number.isNaN(dt.getTime())) continue;
    const key = dt.toISOString().slice(0, 10);
    const cur = dayTotals.get(key) || { orders: 0, revenuePaisa: 0, dow: dt.getDay() };
    cur.orders += 1;
    cur.revenuePaisa += Number(o.totalPaisa || 0);
    dayTotals.set(key, cur);
  }
  const activeDays = dayTotals.size;
  const dowTotals = new Map<number, { days: number; orders: number; revenuePaisa: number }>();
  for (const d of dayTotals.values()) {
    const cur = dowTotals.get(d.dow) || { days: 0, orders: 0, revenuePaisa: 0 };
    cur.days += 1; cur.orders += d.orders; cur.revenuePaisa += d.revenuePaisa;
    dowTotals.set(d.dow, cur);
  }
  const avgDailyOrders = activeDays > 0 ? completedOrders / activeDays : 0;
  const avgDailyRevenue = activeDays > 0 ? grossSalesPaisa / activeDays : 0;
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const forecast7Days: DemandForecastDay[] = [];
  const today = new Date();
  for (let i = 0; i < 7; i++) {
    const d = new Date(today.getTime() + i * 86400000);
    const dow = d.getDay();
    const dowStat = dowTotals.get(dow);
    // Same-weekday average only when that weekday has real history;
    // otherwise the overall actual daily average. Zero history = zero.
    const projOrders = dowStat ? Math.round(dowStat.orders / dowStat.days) : Math.round(avgDailyOrders);
    const projRev = dowStat ? Math.round(dowStat.revenuePaisa / dowStat.days) : Math.round(avgDailyRevenue);
    const ratio = avgDailyOrders > 0 ? projOrders / avgDailyOrders : 0;
    forecast7Days.push({
      dayLabel: `${dayNames[dow]} ${d.getDate()}/${d.getMonth() + 1}`,
      dateIso: d.toISOString().slice(0, 10),
      projectedOrders: projOrders,
      projectedRevenuePaisa: projRev,
      recommendedStaffCount: 0,
      demandLevel: ratio >= 1.25 ? 'PEAK' : ratio >= 1.05 ? 'HIGH' : 'NORMAL',
    });
  }
  const forecastBasis = {
    paidOrders: completedOrders,
    activeDays,
    historyDays: activeDays,
    note: activeDays === 0
      ? 'No paid orders yet, so no forecast is shown.'
      : `Based on ${completedOrders} paid orders across ${activeDays} trading day(s). Same-weekday average where history exists, otherwise your actual daily average.`,
  };

  // Real operational anomaly detection
  const anomalies: BiAnomalyAlert[] = [];
  if (voidRatePct >= 5 && voidedOrders > 0) {
    const voidImpact = voided.reduce((s, o) => s + Number(o.totalPaisa || 0), 0);
    anomalies.push({
      id: 'anom-void-spike',
      category: 'VOID_SPIKE',
      severity: voidRatePct >= 10 ? 'HIGH' : 'MEDIUM',
      title: `Elevated Void Rate (${voidRatePct}%)`,
      detail: `${voidedOrders} of ${totalOrders} orders were voided/cancelled. Review cashier void logs & kitchen accuracy.`,
      impactPaisa: voidImpact,
    });
  }
  if (discountRatePct >= 10 && totalDiscountPaisa > 0) {
    anomalies.push({
      id: 'anom-discount-leak',
      category: 'DISCOUNT_LEAKAGE',
      severity: 'MEDIUM',
      title: `High Discount Leakage (${discountRatePct}%)`,
      detail: `Total discounts reached ${(totalDiscountPaisa / 100).toFixed(0)}. Verify Manager PIN overrides.`,
      impactPaisa: totalDiscountPaisa,
    });
  }
  const criticalStock = (db.ingredients || []).filter((i) => i.reorderLevel > 0 && i.stockQty <= i.reorderLevel);
  if (criticalStock.length > 0) {
    anomalies.push({
      id: 'anom-low-stock',
      category: 'STOCK_CRITICAL',
      severity: criticalStock.some((i) => i.stockQty <= 0) ? 'HIGH' : 'MEDIUM',
      title: `${criticalStock.length} Ingredient(s) At or Below Reorder Level`,
      detail: `Priority restock: ${criticalStock.slice(0, 4).map((i) => `${i.name} (${i.stockQty} ${i.unit})`).join(', ')}.`,
    });
  }
  const criticalMargins = marginLeaks.filter((m) => m.severity === 'CRITICAL');
  if (criticalMargins.length > 0) {
    anomalies.push({
      id: 'anom-margin-erosion',
      category: 'MARGIN_EROSION',
      severity: 'HIGH',
      title: `${criticalMargins.length} Dish(es) Exceed ${targetFoodCostPct + 10}% Food Cost`,
      detail: `Reprice or check portion yield on: ${criticalMargins.slice(0, 3).map((m) => `${m.name} (${m.foodCostPct}%)`).join(', ')}.`,
    });
  }

  const hourlyDemand = Array.from({ length: 24 }, (_, hour) => {
    const b = hourlyMap.get(hour) || { orders: 0, revenuePaisa: 0 };
    return {
      hour,
      label: `${String(hour).padStart(2, '0')}:00`,
      orders: b.orders,
      revenuePaisa: b.revenuePaisa,
    };
  }).filter((h) => h.orders > 0 || (h.hour >= 12 && h.hour <= 23));

  return {
    generatedAt: new Date().toISOString(),
    currency: db.currency || 'PKR',
    kpis: {
      totalOrders,
      completedOrders,
      voidedOrders,
      voidRatePct,
      grossSalesPaisa,
      totalDiscountPaisa,
      discountRatePct,
      avgTicketPaisa,
      cashSalesPaisa,
      digitalSalesPaisa,
    },
    topItems,
    marginLeaks,
    forecast7Days,
    forecastBasis,
    anomalies,
    hourlyDemand,
  };
}

export function answerBiQuestion(
  db: RektrsDatabase,
  question: string
): { intent: string; answer: string; highlights: Array<{ label: string; value: string }> } {
  const q = question.trim().toLowerCase();
  const report = computeBiInsights(db);
  const ccy = report.currency;
  const fmt = (p: number) => `${ccy} ${(p / 100).toLocaleString('en-PK', { maximumFractionDigits: 0 })}`;

  if (/(void|cancel|fraud|leak|discount)/i.test(q)) {
    return {
      intent: 'LEAKAGE_AND_VOIDS',
      answer: `Total ${report.kpis.voidedOrders} voided orders (${report.kpis.voidRatePct}% void rate) aur ${fmt(report.kpis.totalDiscountPaisa)} total discounts (${report.kpis.discountRatePct}%). ${report.anomalies.length} active operational alerts detect huay hain.`,
      highlights: [
        { label: 'Void Rate', value: `${report.kpis.voidRatePct}%` },
        { label: 'Voided Orders', value: String(report.kpis.voidedOrders) },
        { label: 'Total Discounts', value: fmt(report.kpis.totalDiscountPaisa) },
      ],
    };
  }

  if (/(stock|inventory|low|mandi|reorder|khatam)/i.test(q)) {
    const low = (db.ingredients || []).filter((i) => i.reorderLevel > 0 && i.stockQty <= i.reorderLevel);
    return {
      intent: 'INVENTORY_HEALTH',
      answer:
        low.length > 0
          ? `${low.length} ingredients reorder level par ya us sy neechy hain: ${low.slice(0, 5).map((i) => `${i.name} (${i.stockQty} ${i.unit})`).join(', ')}.`
          : 'Sab inventory items healthy stock level par hain — koi item reorder point sy neechy nahi hai.',
      highlights: [
        { label: 'Low Stock Items', value: String(low.length) },
        { label: 'Total Tracked SKUs', value: String((db.ingredients || []).length) },
      ],
    };
  }

  if (/(margin|cost|recipe|profit|price|mehang)/i.test(q)) {
    const risky = report.marginLeaks.filter((m) => m.severity !== 'HEALTHY');
    return {
      intent: 'FOOD_COST_MARGINS',
      answer:
        risky.length > 0
          ? `${risky.length} menu items ka food cost 35% target sy upar hai. Sab sy zyada pressure "${risky[0].name}" (${risky[0].foodCostPct}% cost) par hai — suggested price ${fmt(risky[0].recommendedPricePaisa)}.`
          : 'Sab recipe-mapped dishes 35% target food cost ky andar healthy margin dy rahi hain.',
      highlights: [
        { label: 'Dishes Analyzed', value: String(report.marginLeaks.length) },
        { label: 'Margin Warnings', value: String(risky.length) },
      ],
    };
  }

  if (/(top|best|popular|selling|bik)/i.test(q)) {
    const best = report.topItems.slice(0, 3);
    return {
      intent: 'TOP_SELLING_ITEMS',
      answer:
        best.length > 0
          ? `Top selling items: ${best.map((b, idx) => `#${idx + 1} ${b.name} (${b.qtySold} sold, ${fmt(b.revenuePaisa)})`).join(' | ')}.`
          : 'Abhi tak koi completed order item record nahi hua.',
      highlights: best.map((b) => ({ label: b.name, value: `${b.qtySold} qty · ${fmt(b.revenuePaisa)}` })),
    };
  }

  if (/(forecast|next|kal|week|peak|staff)/i.test(q)) {
    const peak = [...report.forecast7Days].sort((a, b) => b.projectedRevenuePaisa - a.projectedRevenuePaisa)[0];
    const weeklyTotal = report.forecast7Days.reduce((s, d) => s + d.projectedRevenuePaisa, 0);
    if (report.forecastBasis.paidOrders === 0) {
      return { intent: 'DEMAND_FORECAST', answer: 'Abhi paid orders ki history nahi hai, is liye forecast nahi banaya gaya. Real orders ke baad forecast asal history se bane ga.', highlights: [] };
    }
    return {
      intent: 'DEMAND_FORECAST',
      answer: `Agly 7 dinon ka projected revenue ${fmt(weeklyTotal)} hai (${report.forecastBasis.note}) Sab sy busy din ${peak.dayLabel} expected hai (${peak.projectedOrders} orders).`,
      highlights: [
        { label: '7-Day Projected Sales', value: fmt(weeklyTotal) },
        { label: 'Peak Day', value: `${peak.dayLabel} (${peak.projectedOrders} orders)` },
      ],
    };
  }

  // Default: Executive Sales Summary
  return {
    intent: 'EXECUTIVE_SALES_SUMMARY',
    answer: `Live summary: ${report.kpis.completedOrders} completed orders sy ${fmt(report.kpis.grossSalesPaisa)} gross sales (Avg ticket ${fmt(report.kpis.avgTicketPaisa)}). Cash ${fmt(report.kpis.cashSalesPaisa)} vs Digital ${fmt(report.kpis.digitalSalesPaisa)}.`,
    highlights: [
      { label: 'Gross Sales', value: fmt(report.kpis.grossSalesPaisa) },
      { label: 'Completed Orders', value: String(report.kpis.completedOrders) },
      { label: 'Avg Ticket', value: fmt(report.kpis.avgTicketPaisa) },
      { label: 'Active Anomalies', value: String(report.anomalies.length) },
    ],
  };
}
