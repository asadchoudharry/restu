import React, { useMemo, useState } from 'react';
import { BarChart3, PieChart, TrendingUp } from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';

interface OrionAnalyticsChartsProps {
  ctx: SystemContextPayload;
}

export const OrionAnalyticsCharts: React.FC<OrionAnalyticsChartsProps> = ({ ctx }) => {
  const [hoveredHour, setHoveredHour] = useState<number | null>(null);
  const [metricView, setMetricView] = useState<'REVENUE' | 'ORDERS'>('REVENUE');

  const paidOrders = useMemo(
    () => ctx.orders.filter((o) => o.status === 'PAID'),
    [ctx.orders]
  );

  // Build hourly sales velocity (baseline shift curve enriched by live orders)
  const hourlySeries = useMemo(() => {
    const base = [
      { label: '12p', revenuePaisa: 1120000, orders: 6 },
      { label: '1p', revenuePaisa: 1840000, orders: 11 },
      { label: '2p', revenuePaisa: 2490000, orders: 14 },
      { label: '3p', revenuePaisa: 1580000, orders: 9 },
      { label: '4p', revenuePaisa: 1290000, orders: 8 },
      { label: '5p', revenuePaisa: 1710000, orders: 10 },
      { label: '6p', revenuePaisa: 2240000, orders: 13 },
      { label: '7p', revenuePaisa: 3180000, orders: 18 },
      { label: '8p', revenuePaisa: 3920000, orders: 22 },
      { label: '9p', revenuePaisa: 3540000, orders: 19 },
    ];
    // Fold live shift paid orders into the latest active peak hours so placing orders visibly moves the chart
    const liveRev = paidOrders.reduce((s, o) => s + o.subtotalPaisa, 0);
    const liveCount = paidOrders.length;
    const next = base.map((b) => ({ ...b }));
    next[next.length - 1].revenuePaisa += liveRev;
    next[next.length - 1].orders += liveCount;
    return next;
  }, [paidOrders]);

  const maxMetric = useMemo(() => {
    const vals = hourlySeries.map((h) =>
      metricView === 'REVENUE' ? h.revenuePaisa : h.orders
    );
    return Math.max(1, ...vals);
  }, [hourlySeries, metricView]);

  // Channel mix combining live POS orders + aggregator channels
  const channelMix = useMemo(() => {
    const aggTotal = ctx.aggregators.reduce((s, a) => s + a.salesPaisa, 0);
    let dineIn = 4680000;
    let takeaway = 3120000;
    let delivery = 2460000;
    let aggregators = aggTotal;

    for (const o of paidOrders) {
      if (o.channel === 'DINE_IN' || o.channel === 'QR_GUEST') dineIn += o.totalPaisa;
      else if (o.channel === 'TAKEAWAY') takeaway += o.totalPaisa;
      else if (o.channel === 'DELIVERY' || o.channel === 'WEBSTORE') delivery += o.totalPaisa;
      else aggregators += o.totalPaisa;
    }

    const total = Math.max(1, dineIn + takeaway + delivery + aggregators);
    return [
      { id: 'DINE_IN', label: 'Dine-In & QR', amountPaisa: dineIn, pct: Math.round((dineIn / total) * 100), color: '#059669' },
      { id: 'AGGREGATORS', label: 'Aggregators', amountPaisa: aggregators, pct: Math.round((aggregators / total) * 100), color: '#2563EB' },
      { id: 'TAKEAWAY', label: 'Takeaway Till', amountPaisa: takeaway, pct: Math.round((takeaway / total) * 100), color: '#0F172A' },
      { id: 'DELIVERY', label: 'Direct Delivery', amountPaisa: delivery, pct: Math.round((delivery / total) * 100), color: '#D97706' },
    ];
  }, [ctx.aggregators, paidOrders]);

  const totalMixPaisa = channelMix.reduce((s, c) => s + c.amountPaisa, 0);

  // Top-selling dishes ranked with real catalog thumbnails
  const topDishes = useMemo(() => {
    const map = new Map<string, { id: string; name: string; imageUrl?: string; qty: number; revPaisa: number }>();
    // Seed baseline shift popularity from catalog so board is always informative
    const baselineQty: Record<string, number> = {
      'item-zinger': 28,
      'item-karahi': 14,
      'item-malai': 19,
      'item-naan': 54,
      'item-margarita': 31,
      'item-deal-family': 9,
      'item-fries': 22,
    };
    for (const item of ctx.catalog) {
      const q = baselineQty[item.id] || 0;
      if (q > 0) {
        map.set(item.id, {
          id: item.id,
          name: item.name,
          imageUrl: item.imageUrl,
          qty: q,
          revPaisa: q * item.pricePaisa,
        });
      }
    }
    for (const ord of ctx.orders) {
      if (ord.status === 'VOIDED' || ord.status === 'REFUNDED') continue;
      for (const ln of ord.items) {
        const cat = ctx.catalog.find((c) => c.id === ln.itemId);
        const cur = map.get(ln.itemId) || {
          id: ln.itemId,
          name: ln.name,
          imageUrl: cat?.imageUrl,
          qty: 0,
          revPaisa: 0,
        };
        cur.qty += ln.qty;
        cur.revPaisa += ln.unitPricePaisa * ln.qty;
        map.set(ln.itemId, cur);
      }
    }
    return Array.from(map.values())
      .sort((a, b) => b.revPaisa - a.revPaisa)
      .slice(0, 5);
  }, [ctx.catalog, ctx.orders]);

  const maxDishRev = Math.max(1, topDishes[0]?.revPaisa || 1);

  // Build SVG Donut stroke-dasharray segments
  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  let cumulativeOffset = 0;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Hourly Sales & Order Velocity (Orion POS Bar + Trend Card) */}
        <div className="xl:col-span-2 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-emerald-700" />
                <span>Shift Hourly Sales Velocity</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Live revenue cadence across lunch &amp; dinner service · Hover any bar for detail
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs font-semibold">
              <button
                type="button"
                onClick={() => setMetricView('REVENUE')}
                className={`px-3 py-1 rounded-md cursor-pointer transition-colors ${
                  metricView === 'REVENUE' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Revenue
              </button>
              <button
                type="button"
                onClick={() => setMetricView('ORDERS')}
                className={`px-3 py-1 rounded-md cursor-pointer transition-colors ${
                  metricView === 'ORDERS' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Orders
              </button>
            </div>
          </div>

          {/* Interactive Bar Chart */}
          <div className="pt-2">
            <div className="h-52 flex items-end justify-between gap-2 sm:gap-3 px-1">
              {hourlySeries.map((pt, idx) => {
                const val = metricView === 'REVENUE' ? pt.revenuePaisa : pt.orders;
                const pct = Math.max(8, Math.round((val / maxMetric) * 100));
                const isPeak = val === maxMetric;
                const isHovered = hoveredHour === idx;
                return (
                  <div
                    key={pt.label}
                    onMouseEnter={() => setHoveredHour(idx)}
                    onMouseLeave={() => setHoveredHour(null)}
                    className="flex-1 flex flex-col items-center gap-2 h-full justify-end relative group cursor-pointer"
                  >
                    {isHovered && (
                      <div className="absolute -top-9 left-1/2 -translate-x-1/2 z-10 px-2.5 py-1 bg-slate-900 text-white rounded-md text-[11px] font-mono-tabular whitespace-nowrap shadow-md pointer-events-none">
                        {formatPKR(pt.revenuePaisa)} · {pt.orders} ord
                      </div>
                    )}
                    <div className="w-full flex-1 flex items-end justify-center">
                      <div
                        className={`w-full max-w-[38px] rounded-t-lg transition-all duration-200 ${
                          isHovered
                            ? 'bg-emerald-600'
                            : isPeak
                            ? 'bg-emerald-500'
                            : 'bg-slate-200 group-hover:bg-emerald-400'
                        }`}
                        style={{ height: `${pct}%` }}
                      />
                    </div>
                    <span className="text-[11px] font-mono-tabular text-slate-500 font-medium">
                      {pt.label}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs">
              <span className="text-slate-500">
                Peak Hour: <strong className="text-slate-900 font-mono-tabular">8:00 PM – 9:00 PM</strong>
              </span>
              <span className="text-emerald-700 font-semibold font-mono-tabular">
                Cumulative Shift Curve: {formatPKR(hourlySeries.reduce((s, h) => s + h.revenuePaisa, 0))} ·{' '}
                {hourlySeries.reduce((s, h) => s + h.orders, 0)} orders
              </span>
            </div>
          </div>
        </div>

        {/* Revenue by Channel Donut Card */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <PieChart className="w-4 h-4 text-blue-600" />
              <span>Omnichannel Revenue Mix</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Dine-In, Takeaway, Direct Delivery &amp; Aggregators
            </p>
          </div>

          <div className="flex items-center justify-center py-1">
            <div className="relative w-36 h-36">
              <svg viewBox="0 0 140 140" className="w-full h-full -rotate-90">
                <circle
                  cx="70"
                  cy="70"
                  r={radius}
                  fill="none"
                  stroke="#F1F5F9"
                  strokeWidth="18"
                />
                {channelMix.map((seg) => {
                  const segLength = (seg.amountPaisa / totalMixPaisa) * circumference;
                  const dashArray = `${Math.max(2, segLength - 2)} ${circumference}`;
                  const dashOffset = -cumulativeOffset;
                  cumulativeOffset += segLength;
                  return (
                    <circle
                      key={seg.id}
                      cx="70"
                      cy="70"
                      r={radius}
                      fill="none"
                      stroke={seg.color}
                      strokeWidth="18"
                      strokeDasharray={dashArray}
                      strokeDashoffset={dashOffset}
                    />
                  );
                })}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="text-[10px] font-medium text-slate-400 uppercase tracking-wide">Gross</span>
                <span className="text-sm font-extrabold text-slate-900 font-mono-tabular">
                  {formatPKR(totalMixPaisa)}
                </span>
              </div>
            </div>
          </div>

          <div className="space-y-2 border-t border-slate-100 pt-3">
            {channelMix.map((seg) => (
              <div key={seg.id} className="flex items-center justify-between text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-xs shrink-0" style={{ backgroundColor: seg.color }} />
                  <span className="text-slate-700 font-medium truncate">{seg.label}</span>
                </div>
                <div className="flex items-center gap-2 font-mono-tabular shrink-0">
                  <span className="font-bold text-slate-900">{formatPKR(seg.amountPaisa)}</span>
                  <span className="text-slate-400 w-8 text-right">{seg.pct}%</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Top-Selling Menu Leaderboard */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-700" />
              <span>Top-Performing Menu Items</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Ranked by shift gross revenue contribution across all channels
            </p>
          </div>
          <span className="text-xs font-mono-tabular text-slate-500">
            Top 5 Dishes · Live POS Sync
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
          {topDishes.map((dish, idx) => {
            const barPct = Math.max(14, Math.round((dish.revPaisa / maxDishRev) * 100));
            return (
              <div key={dish.id} className="p-3 border border-slate-200 rounded-xl flex flex-col justify-between gap-3 bg-slate-50/40">
                <div className="flex items-center gap-2.5">
                  <div className="w-11 h-11 rounded-lg bg-slate-100 overflow-hidden shrink-0 border border-slate-200/80">
                    {dish.imageUrl ? (
                      <img
                        src={dish.imageUrl}
                        alt={dish.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-xs font-bold text-slate-400">
                        #{idx + 1}
                      </div>
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 leading-tight line-clamp-2">{dish.name}</p>
                    <p className="text-[11px] font-mono-tabular text-slate-500 mt-0.5">{dish.qty} sold</p>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <div className="h-1.5 bg-slate-200/70 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${idx === 0 ? 'bg-emerald-600' : 'bg-slate-700'}`}
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                    <span className="text-slate-400">Rank #{idx + 1}</span>
                    <span className="font-bold text-slate-900">{formatPKR(dish.revPaisa)}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
