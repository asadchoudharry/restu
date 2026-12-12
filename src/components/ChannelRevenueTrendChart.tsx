import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart2, TrendingUp } from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR, getActiveCurrency, getCurrencyPrefix } from '../utils/money.ts';

interface ChannelRevenueTrendChartProps {
  ctx: SystemContextPayload;
}

type HorizonMode = 'HOURLY' | 'WEEKLY';
type ChartType = 'AREA' | 'BAR';
type ChannelKey = 'dineIn' | 'delivery' | 'aggregators';

interface TrendDatum {
  period: string;
  dineIn: number; // major currency units for clean chart scaling
  delivery: number;
  aggregators: number;
  dineInPaisa: number;
  deliveryPaisa: number;
  aggregatorsPaisa: number;
  totalPaisa: number;
}

const CHANNEL_META: Record<
  ChannelKey,
  { label: string; color: string; stroke: string; lightBg: string; border: string }
> = {
  dineIn: {
    label: 'Dine-In',
    color: '#059669',
    stroke: '#059669',
    lightBg: 'bg-emerald-50/70',
    border: 'border-emerald-200',
  },
  delivery: {
    label: 'Delivery',
    color: '#D97706',
    stroke: '#D97706',
    lightBg: 'bg-amber-50/70',
    border: 'border-amber-200',
  },
  aggregators: {
    label: 'Aggregators',
    color: '#2563EB',
    stroke: '#2563EB',
    lightBg: 'bg-blue-50/70',
    border: 'border-blue-200',
  },
};

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function minorFactor(): number {
  return getActiveCurrency() === 'KWD' ? 1000 : 100;
}

function formatCompactAxis(value: number): string {
  const prefix = getCurrencyPrefix();
  if (value >= 1_000_000) return `${prefix} ${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${prefix} ${Math.round(value / 1_000)}k`;
  return `${prefix} ${Math.round(value)}`;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{
    dataKey?: string;
    value?: number;
    color?: string;
    payload?: TrendDatum;
  }>;
  label?: string;
  visible: Record<ChannelKey, boolean>;
}

const TrendTooltip: React.FC<CustomTooltipProps> = ({ active, payload, label, visible }) => {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  if (!row) return null;

  const allEntries: { key: ChannelKey; paisa: number }[] = [
    { key: 'dineIn', paisa: row.dineInPaisa },
    { key: 'delivery', paisa: row.deliveryPaisa },
    { key: 'aggregators', paisa: row.aggregatorsPaisa },
  ];
  const entries = allEntries.filter((e) => visible[e.key]);

  const visibleTotal = entries.reduce((sum, e) => sum + e.paisa, 0);

  return (
    <div className="bg-slate-950 text-white rounded-lg border border-slate-800 shadow-xl px-3.5 py-2.5 min-w-[215px]">
      <div className="flex items-center justify-between gap-4 pb-1.5 mb-2 border-b border-slate-800">
        <span className="text-xs font-semibold text-slate-200">{label}</span>
        <span className="text-xs font-bold font-mono-tabular text-white">
          {formatPKR(visibleTotal)}
        </span>
      </div>
      <div className="space-y-1.5">
        {entries.map((entry) => {
          const meta = CHANNEL_META[entry.key];
          const share = visibleTotal > 0 ? Math.round((entry.paisa / visibleTotal) * 100) : 0;
          return (
            <div key={entry.key} className="flex items-center justify-between gap-4 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-2 h-2 rounded-xs shrink-0"
                  style={{ backgroundColor: meta.color }}
                />
                <span className="text-slate-300 truncate">{meta.label}</span>
              </div>
              <div className="flex items-center gap-2 font-mono-tabular shrink-0">
                <span className="font-semibold text-white">{formatPKR(entry.paisa)}</span>
                <span className="text-slate-400 w-8 text-right">{share}%</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const ChannelRevenueTrendChart: React.FC<ChannelRevenueTrendChartProps> = ({ ctx }) => {
  const [horizon, setHorizon] = useState<HorizonMode>('HOURLY');
  const [chartType, setChartType] = useState<ChartType>('AREA');
  const [visible, setVisible] = useState<Record<ChannelKey, boolean>>({
    dineIn: true,
    delivery: true,
    aggregators: true,
  });

  const toggleChannel = (key: ChannelKey) => {
    setVisible((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      // Prevent turning off all three channels simultaneously
      if (!next.dineIn && !next.delivery && !next.aggregators) {
        return prev;
      }
      return next;
    });
  };

  // Compute live branch totals from actual tenant orders & aggregators
  const liveChannelStats = useMemo(() => {
    let dineInOrdersPaisa = 0;
    let dineInCount = 0;
    let deliveryOrdersPaisa = 0;
    let deliveryCount = 0;
    let aggregatorOrdersPaisa = 0;
    let aggregatorOrderCount = 0;

    for (const ord of ctx.orders) {
      if (ord.status === 'VOIDED' || ord.status === 'REFUNDED') continue;
      if (ord.channel === 'DINE_IN' || ord.channel === 'QR_GUEST') {
        dineInOrdersPaisa += ord.totalPaisa;
        dineInCount += 1;
      } else if (ord.channel === 'DELIVERY' || ord.channel === 'WEBSTORE') {
        deliveryOrdersPaisa += ord.totalPaisa;
        deliveryCount += 1;
      } else if (ord.channel === 'FOODPANDA') {
        aggregatorOrdersPaisa += ord.totalPaisa;
        aggregatorOrderCount += 1;
      }
    }

    const aggregatorPlatformPaisa = ctx.aggregators.reduce((sum, a) => sum + a.salesPaisa, 0);
    const aggregatorPlatformOrders = ctx.aggregators.reduce((sum, a) => sum + a.ordersToday, 0);
    const weightedCommissionPct =
      aggregatorPlatformPaisa > 0
        ? ctx.aggregators.reduce((sum, a) => sum + a.salesPaisa * a.commissionPct, 0) /
          aggregatorPlatformPaisa
        : 22;

    return {
      dineInOrdersPaisa,
      dineInCount,
      deliveryOrdersPaisa,
      deliveryCount,
      aggregatorPaisa: aggregatorOrdersPaisa + aggregatorPlatformPaisa,
      aggregatorCount: aggregatorOrderCount + aggregatorPlatformOrders,
      weightedCommissionPct,
      activePlatforms: ctx.aggregators.filter((a) => !a.paused).length,
    };
  }, [ctx.orders, ctx.aggregators]);

  // Build deterministic branch-scoped Recharts series enriched with live orders & aggregators
  const series = useMemo<TrendDatum[]>(() => {
    const seed = hashSeed(`${ctx.tenantId}:${ctx.branchName}`);
    const branchScale = 0.85 + (seed % 35) / 100; // deterministic 0.85x–1.19x per tenant branch
    const currScale = ctx.currency === 'PKR' ? 1 : ctx.currency === 'KWD' ? 0.015 : 0.05;
    const factor = minorFactor();

    const toDatum = (
      period: string,
      dineInPaisa: number,
      deliveryPaisa: number,
      aggregatorsPaisa: number
    ): TrendDatum => ({
      period,
      dineIn: Number((dineInPaisa / factor).toFixed(2)),
      delivery: Number((deliveryPaisa / factor).toFixed(2)),
      aggregators: Number((aggregatorsPaisa / factor).toFixed(2)),
      dineInPaisa,
      deliveryPaisa,
      aggregatorsPaisa,
      totalPaisa: dineInPaisa + deliveryPaisa + aggregatorsPaisa,
    });

    if (horizon === 'HOURLY') {
      // Hourly service curve (12 PM – 10 PM)
      const weights = [
        { period: '12 PM', d: 0.06, del: 0.07, agg: 0.09 },
        { period: '1 PM', d: 0.11, del: 0.09, agg: 0.11 },
        { period: '2 PM', d: 0.13, del: 0.10, agg: 0.10 },
        { period: '3 PM', d: 0.07, del: 0.07, agg: 0.08 },
        { period: '4 PM', d: 0.05, del: 0.06, agg: 0.07 },
        { period: '5 PM', d: 0.07, del: 0.08, agg: 0.08 },
        { period: '6 PM', d: 0.09, del: 0.10, agg: 0.09 },
        { period: '7 PM', d: 0.13, del: 0.13, agg: 0.12 },
        { period: '8 PM', d: 0.16, del: 0.16, agg: 0.14 },
        { period: '9 PM', d: 0.13, del: 0.14, agg: 0.12 },
      ];

      const baseDineInTotal = Math.round(4850000 * branchScale * currScale);
      const baseDeliveryTotal = Math.round(2580000 * branchScale * currScale);
      const baseAggTotal = Math.round(3150000 * branchScale * currScale);

      // Fold live shift orders into the evening peak slots so placing new orders visibly updates the trend
      const totalAggShift = Math.max(baseAggTotal, liveChannelStats.aggregatorPaisa);

      return weights.map((w, idx) => {
        const jitter = 0.94 + ((seed + idx * 17) % 13) / 100;
        let dineInPaisa = Math.round(baseDineInTotal * w.d * jitter);
        let deliveryPaisa = Math.round(baseDeliveryTotal * w.del * jitter);
        let aggregatorsPaisa = Math.round(totalAggShift * w.agg * jitter);

        if (idx === weights.length - 1) {
          dineInPaisa += Math.round(liveChannelStats.dineInOrdersPaisa * 0.65);
          deliveryPaisa += Math.round(liveChannelStats.deliveryOrdersPaisa * 0.65);
        } else if (idx === weights.length - 2) {
          dineInPaisa += Math.round(liveChannelStats.dineInOrdersPaisa * 0.35);
          deliveryPaisa += Math.round(liveChannelStats.deliveryOrdersPaisa * 0.35);
        }

        return toDatum(w.period, dineInPaisa, deliveryPaisa, aggregatorsPaisa);
      });
    }

    // 7-Day Trend (Mon–Sun), with Today reflecting live branch activity
    const days = [
      { period: 'Mon', d: 0.78, del: 0.82, agg: 0.86 },
      { period: 'Tue', d: 0.84, del: 0.88, agg: 0.91 },
      { period: 'Wed', d: 0.91, del: 0.93, agg: 0.95 },
      { period: 'Thu', d: 1.02, del: 1.05, agg: 1.04 },
      { period: 'Fri', d: 1.28, del: 1.18, agg: 1.24 },
      { period: 'Sat', d: 1.38, del: 1.25, agg: 1.32 },
      { period: 'Today', d: 1.0, del: 1.0, agg: 1.0 },
    ];

    const dailyDineIn = Math.round(5200000 * branchScale * currScale);
    const dailyDelivery = Math.round(2800000 * branchScale * currScale);
    const dailyAgg = Math.round(3400000 * branchScale * currScale);

    return days.map((day, idx) => {
      const jitter = 0.95 + ((seed + idx * 29) % 11) / 100;
      if (day.period === 'Today') {
        const dToday = Math.round(dailyDineIn * 0.92) + liveChannelStats.dineInOrdersPaisa;
        const delToday = Math.round(dailyDelivery * 0.92) + liveChannelStats.deliveryOrdersPaisa;
        const aggToday = Math.max(Math.round(dailyAgg * 0.92), liveChannelStats.aggregatorPaisa);
        return toDatum('Today', dToday, delToday, aggToday);
      }
      return toDatum(
        day.period,
        Math.round(dailyDineIn * day.d * jitter),
        Math.round(dailyDelivery * day.del * jitter),
        Math.round(dailyAgg * day.agg * jitter)
      );
    });
  }, [ctx.tenantId, ctx.branchName, ctx.currency, horizon, liveChannelStats]);

  const totals = useMemo(() => {
    const dineIn = series.reduce((s, d) => s + d.dineInPaisa, 0);
    const delivery = series.reduce((s, d) => s + d.deliveryPaisa, 0);
    const aggregators = series.reduce((s, d) => s + d.aggregatorsPaisa, 0);
    const grand = Math.max(1, dineIn + delivery + aggregators);

    const channelTotals: { key: ChannelKey; label: string; paisa: number }[] = [
      { key: 'dineIn', label: 'Dine-In', paisa: dineIn },
      { key: 'delivery', label: 'Delivery', paisa: delivery },
      { key: 'aggregators', label: 'Aggregators', paisa: aggregators },
    ];
    const ranked = [...channelTotals].sort((a, b) => b.paisa - a.paisa);

    const peakSlot = [...series].sort((a, b) => b.totalPaisa - a.totalPaisa)[0];
    const estAggCommission = Math.round(
      aggregators * (liveChannelStats.weightedCommissionPct / 100)
    );

    return {
      dineIn,
      delivery,
      aggregators,
      grand,
      dineInPct: Math.round((dineIn / grand) * 100),
      deliveryPct: Math.round((delivery / grand) * 100),
      aggregatorsPct: Math.round((aggregators / grand) * 100),
      leader: ranked[0],
      peakSlot,
      estAggCommission,
    };
  }, [series, liveChannelStats.weightedCommissionPct]);

  return (
    <section
      aria-label="Channel Revenue Trends"
      className="bg-white border border-slate-200 rounded-xl p-5 space-y-5"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-700 shrink-0" />
            <h3 className="text-base font-bold text-slate-900">
              Channel Revenue Trends
            </h3>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {ctx.tenantName} · {ctx.branchName} · Comparing Dine-In, Direct Delivery, and Aggregators ({ctx.currency})
          </p>
        </div>

        {/* Interactive Controls: Time Horizon & Chart View */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div
            role="group"
            aria-label="Time horizon"
            className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs font-semibold"
          >
            <button
              type="button"
              onClick={() => setHorizon('HOURLY')}
              className={`px-3 py-1.5 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                horizon === 'HOURLY'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Shift Hourly
            </button>
            <button
              type="button"
              onClick={() => setHorizon('WEEKLY')}
              className={`px-3 py-1.5 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                horizon === 'WEEKLY'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              7-Day Trend
            </button>
          </div>

          <div
            role="group"
            aria-label="Chart visualization style"
            className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs font-semibold"
          >
            <button
              type="button"
              onClick={() => setChartType('AREA')}
              className={`px-2.5 py-1.5 rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                chartType === 'AREA'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <TrendingUp className="w-3.5 h-3.5" />
              <span>Trends</span>
            </button>
            <button
              type="button"
              onClick={() => setChartType('BAR')}
              className={`px-2.5 py-1.5 rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                chartType === 'BAR'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BarChart2 className="w-3.5 h-3.5" />
              <span>Stacked</span>
            </button>
          </div>
        </div>
      </div>

      {/* Interactive Channel Comparison & Series Toggles */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {(
          [
            {
              key: 'dineIn' as const,
              amountPaisa: totals.dineIn,
              pct: totals.dineInPct,
              detail: `${liveChannelStats.dineInCount} live table & QR bills · 0% commission`,
            },
            {
              key: 'delivery' as const,
              amountPaisa: totals.delivery,
              pct: totals.deliveryPct,
              detail: `${liveChannelStats.deliveryCount} direct dispatch & web orders · 0% commission`,
            },
            {
              key: 'aggregators' as const,
              amountPaisa: totals.aggregators,
              pct: totals.aggregatorsPct,
              detail: `${liveChannelStats.activePlatforms}/${ctx.aggregators.length} platforms live · ~${Math.round(liveChannelStats.weightedCommissionPct)}% avg fee`,
            },
          ] as const
        ).map((item) => {
          const meta = CHANNEL_META[item.key];
          const isActive = visible[item.key];
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => toggleChannel(item.key)}
              aria-pressed={isActive}
              className={`text-left px-4 py-3 rounded-lg border transition-colors cursor-pointer ${
                isActive
                  ? `${meta.lightBg} ${meta.border}`
                  : 'bg-slate-50 border-slate-200 opacity-55 hover:opacity-80'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800">
                  <span
                    className="w-2.5 h-2.5 rounded-xs shrink-0"
                    style={{ backgroundColor: meta.color }}
                  />
                  <span>{meta.label}</span>
                </span>
                <span className="text-xs font-bold font-mono-tabular text-slate-700">
                  {item.pct}%
                </span>
              </div>
              <p className="text-lg font-bold text-slate-900 font-mono-tabular mt-1">
                {formatPKR(item.amountPaisa)}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5 truncate">{item.detail}</p>
            </button>
          );
        })}
      </div>

      {/* Recharts Canvas */}
      <div className="w-full h-[300px] pt-1">
        <ResponsiveContainer width="100%" height="100%">
          {chartType === 'AREA' ? (
            <AreaChart data={series} margin={{ top: 10, right: 12, left: 4, bottom: 2 }}>
              <defs>
                <linearGradient id="rektrsDineInGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#059669" stopOpacity={0.22} />
                  <stop offset="95%" stopColor="#059669" stopOpacity={0.01} />
                </linearGradient>
                <linearGradient id="rektrsDeliveryGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#D97706" stopOpacity={0.2} />
                  <stop offset="95%" stopColor="#D97706" stopOpacity={0.01} />
                </linearGradient>
                <linearGradient id="rektrsAggGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#2563EB" stopOpacity={0.2} />
                  <stop offset="95%" stopColor="#2563EB" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
              <XAxis
                dataKey="period"
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'JetBrains Mono, monospace' }}
                dy={6}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                width={70}
                tickFormatter={formatCompactAxis}
                tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'JetBrains Mono, monospace' }}
              />
              <Tooltip content={<TrendTooltip visible={visible} />} />
              {visible.dineIn && (
                <Area
                  type="monotone"
                  dataKey="dineIn"
                  name="Dine-In"
                  stroke="#059669"
                  strokeWidth={2.25}
                  fill="url(#rektrsDineInGrad)"
                  activeDot={{ r: 4.5, strokeWidth: 2, stroke: '#FFFFFF' }}
                />
              )}
              {visible.aggregators && (
                <Area
                  type="monotone"
                  dataKey="aggregators"
                  name="Aggregators"
                  stroke="#2563EB"
                  strokeWidth={2.25}
                  fill="url(#rektrsAggGrad)"
                  activeDot={{ r: 4.5, strokeWidth: 2, stroke: '#FFFFFF' }}
                />
              )}
              {visible.delivery && (
                <Area
                  type="monotone"
                  dataKey="delivery"
                  name="Delivery"
                  stroke="#D97706"
                  strokeWidth={2.25}
                  fill="url(#rektrsDeliveryGrad)"
                  activeDot={{ r: 4.5, strokeWidth: 2, stroke: '#FFFFFF' }}
                />
              )}
            </AreaChart>
          ) : (
            <BarChart data={series} margin={{ top: 10, right: 12, left: 4, bottom: 2 }} barCategoryGap="24%">
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
              <XAxis
                dataKey="period"
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'JetBrains Mono, monospace' }}
                dy={6}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                width={70}
                tickFormatter={formatCompactAxis}
                tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'JetBrains Mono, monospace' }}
              />
              <Tooltip
                cursor={{ fill: 'rgba(15, 23, 42, 0.04)' }}
                content={<TrendTooltip visible={visible} />}
              />
              {visible.dineIn && (
                <Bar
                  dataKey="dineIn"
                  name="Dine-In"
                  stackId="rev"
                  fill="#059669"
                  radius={!visible.delivery && !visible.aggregators ? [4, 4, 0, 0] : [0, 0, 0, 0]}
                />
              )}
              {visible.delivery && (
                <Bar
                  dataKey="delivery"
                  name="Delivery"
                  stackId="rev"
                  fill="#D97706"
                  radius={!visible.aggregators ? [4, 4, 0, 0] : [0, 0, 0, 0]}
                />
              )}
              {visible.aggregators && (
                <Bar
                  dataKey="aggregators"
                  name="Aggregators"
                  stackId="rev"
                  fill="#2563EB"
                  radius={[4, 4, 0, 0]}
                />
              )}
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>

      {/* Footer Financial Summary Strip */}
      <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>
            Leading Channel:{' '}
            <strong className="text-slate-900">{totals.leader.label}</strong>{' '}
            <span className="font-mono-tabular text-slate-500">
              ({formatPKR(totals.leader.paisa)})
            </span>
          </span>
          <span aria-hidden="true" className="text-slate-300">
            ·
          </span>
          <span>
            Peak Window:{' '}
            <strong className="text-slate-900 font-mono-tabular">
              {totals.peakSlot?.period ?? '—'}
            </strong>{' '}
            <span className="font-mono-tabular text-slate-500">
              ({formatPKR(totals.peakSlot?.totalPaisa ?? 0)})
            </span>
          </span>
        </div>
        <div className="font-mono-tabular text-slate-600">
          Est. Aggregator Commission:{' '}
          <strong className="text-slate-900">{formatPKR(totals.estAggCommission)}</strong>
        </div>
      </div>
    </section>
  );
};
