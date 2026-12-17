import React, { useMemo, useState } from 'react';
import { BarChart3, PieChart, TrendingUp } from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';

interface OrionAnalyticsChartsProps {
  ctx: SystemContextPayload;
}

// Orders that actually brought in revenue. HELD/FIRED are not paid yet,
// VOIDED/REFUNDED/PARTNER_COMPENSATION_CLAIM must not count as sales.
const REVENUE_STATUSES = new Set(['PAID', 'SETTLED_EXTERNAL', 'HANDED_TO_PARTNER']);

const hourLabel = (hour: number): string => {
  if (hour === 0) return '12a';
  if (hour === 12) return '12p';
  return hour < 12 ? `${hour}a` : `${hour - 12}p`;
};

const hourRangeLabel = (hour: number): string => {
  const fmt = (h: number) => {
    const hr = h % 24;
    const suffix = hr < 12 ? 'AM' : 'PM';
    const twelve = hr % 12 === 0 ? 12 : hr % 12;
    return `${twelve}:00 ${suffix}`;
  };
  return `${fmt(hour)} – ${fmt(hour + 1)}`;
};

export const OrionAnalyticsCharts: React.FC<OrionAnalyticsChartsProps> = ({ ctx }) => {
  const [hoveredHour, setHoveredHour] = useState<number | null>(null);
  const [metricView, setMetricView] = useState<'REVENUE' | 'ORDERS'>('REVENUE');

  const revenueOrders = useMemo(
    () => ctx.orders.filter((o) => REVENUE_STATUSES.has(o.status)),
    [ctx.orders]
  );

  // Hourly sales from actual paid orders, bucketed by local hour of day
  // (paidAt when present, otherwise createdAt). Hours between the first and
  // last active hour with no orders stay at an honest zero.
  const hourlySeries = useMemo(() => {
    const buckets = new Map<number, { hour: number; label: string; revenuePaisa: number; orders: number }>();
    for (const o of revenueOrders) {
      const ts = new Date(o.paidAt || o.createdAt);
      if (Number.isNaN(ts.getTime())) continue;
      const hour = ts.getHours();
      const cur = buckets.get(hour) || { hour, label: hourLabel(hour), revenuePaisa: 0, orders: 0 };
      cur.revenuePaisa += o.totalPaisa;
      cur.orders += 1;
      buckets.set(hour, cur);
    }
    if (buckets.size === 0) return [];
    const hours = Array.from(buckets.keys());
    const series = [];
    for (let h = Math.min(...hours); h <= Math.max(...hours); h++) {
      series.push(buckets.get(h) || { hour: h, label: hourLabel(h), revenuePaisa: 0, orders: 0 });
    }
    return series;
  }, [revenueOrders]);

  const maxMetric = useMemo(() => {
    const vals = hourlySeries.map((h) =>
      metricView === 'REVENUE' ? h.revenuePaisa : h.orders
    );
    return Math.max(0, ...vals);
  }, [hourlySeries, metricView]);

  const peakHour = useMemo(() => {
    if (hourlySeries.length === 0 || maxMetric === 0) return null;
    return (
      hourlySeries.find(
        (h) => (metricView === 'REVENUE' ? h.revenuePaisa : h.orders) === maxMetric
      ) || null
    );
  }, [hourlySeries, maxMetric, metricView]);

  // Channel mix from actual paid orders only — every bucket starts at zero.
  const channelMix = useMemo(() => {
    let dineIn = 0;
    let takeaway = 0;
    let delivery = 0;
    let aggregators = 0;

    for (const o of revenueOrders) {
      if (o.channel === 'DINE_IN' || o.channel === 'QR_GUEST') dineIn += o.totalPaisa;
      else if (o.channel === 'TAKEAWAY') takeaway += o.totalPaisa;
      else if (o.channel === 'DELIVERY' || o.channel === 'WEBSTORE') delivery += o.totalPaisa;
      else aggregators += o.totalPaisa;
    }

    const total = dineIn + takeaway + delivery + aggregators;
    const pct = (amount: number) => (total > 0 ? Math.round((amount / total) * 100) : 0);
    return [
      { id: 'DINE_IN', label: 'Dine-In & QR', amountPaisa: dineIn, pct: pct(dineIn), color: '#059669' },
      { id: 'AGGREGATORS', label: 'Aggregators', amountPaisa: aggregators, pct: pct(aggregators), color: '#2563EB' },
      { id: 'TAKEAWAY', label: 'Takeaway Till', amountPaisa: takeaway, pct: pct(takeaway), color: '#0F172A' },
      { id: 'DELIVERY', label: 'Direct Delivery', amountPaisa: delivery, pct: pct(delivery), color: '#D97706' },
    ];
  }, [revenueOrders]);

  const totalMixPaisa = channelMix.reduce((s, c) => s + c.amountPaisa, 0);

  // Top-selling dishes from actual paid order lines only.
  const topDishes = useMemo(() => {
    const map = new Map<string, { id: string; name: string; imageUrl?: string; qty: number; revPaisa: number }>();
    for (const ord of revenueOrders) {
      for (const ln of ord.items) {
        const cat = ctx.catalog.find((c) => c.id === ln.itemId);
        const cur = map.get(ln.itemId) || {
          id: ln.itemId,
          name: ln.name,
          imageUrl: cat?.imageUrl,
          qty: 0,
          revPaisa: 0,
        };
        const modifiersPaisa = (ln.modifiers || []).reduce((s, m) => s + m.pricePaisa, 0);
        cur.qty += ln.qty;
        cur.revPaisa += ln.qty * (ln.unitPricePaisa + modifiersPaisa) - (ln.discountPaisa || 0);
        map.set(ln.itemId, cur);
      }
    }
    return Array.from(map.values())
      .filter((d) => d.qty > 0)
      .sort((a, b) => b.revPaisa - a.revPaisa)
      .slice(0, 5);
  }, [ctx.catalog, revenueOrders]);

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
                <span>Hourly Sales Velocity</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Paid orders by hour of day · Hover any bar for detail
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
          {hourlySeries.length === 0 ? (
            <div className="h-52 flex flex-col items-center justify-center gap-1 text-center">
              <p className="text-sm font-semibold text-slate-700">No paid orders yet</p>
              <p className="text-xs text-slate-500">
                Hourly sales will appear here once orders are paid.
              </p>
            </div>
          ) : (
            <div className="pt-2">
              <div className="h-52 flex items-end justify-between gap-2 sm:gap-3 px-1">
                {hourlySeries.map((pt, idx) => {
                  const val = metricView === 'REVENUE' ? pt.revenuePaisa : pt.orders;
                  const pct = val === 0 || maxMetric === 0 ? 0 : Math.max(4, Math.round((val / maxMetric) * 100));
                  const isPeak = maxMetric > 0 && val === maxMetric;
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
                  Peak Hour:{' '}
                  <strong className="text-slate-900 font-mono-tabular">
                    {peakHour ? hourRangeLabel(peakHour.hour) : '—'}
                  </strong>
                </span>
                <span className="text-emerald-700 font-semibold font-mono-tabular">
                  Total Paid: {formatPKR(hourlySeries.reduce((s, h) => s + h.revenuePaisa, 0))} ·{' '}
                  {hourlySeries.reduce((s, h) => s + h.orders, 0)} orders
                </span>
              </div>
            </div>
          )}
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
                {totalMixPaisa > 0 &&
                  channelMix
                    .filter((seg) => seg.amountPaisa > 0)
                    .map((seg) => {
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
            {totalMixPaisa === 0 && (
              <p className="text-xs text-slate-500 text-center pb-1">
                No paid orders yet — channel mix is zero.
              </p>
            )}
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
              Ranked by paid-order revenue contribution across all channels
            </p>
          </div>
          <span className="text-xs font-mono-tabular text-slate-500">
            {topDishes.length > 0 ? `Top ${topDishes.length} Dishes · Paid Orders` : 'Paid Orders'}
          </span>
        </div>

        {topDishes.length === 0 ? (
          <div className="py-8 flex flex-col items-center justify-center gap-1 text-center">
            <p className="text-sm font-semibold text-slate-700">No dishes sold yet</p>
            <p className="text-xs text-slate-500">
              Top items will appear here once orders are paid.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
            {topDishes.map((dish, idx) => {
              const barPct = Math.round((dish.revPaisa / maxDishRev) * 100);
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
        )}
      </div>
    </div>
  );
};
