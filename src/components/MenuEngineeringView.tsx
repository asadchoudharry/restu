import { sectionTabNames } from '../lib/menu-sections.ts';
import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  DollarSign,
  Loader2,
  Percent,
  Sparkles,
  Star,
  TrendingUp,
  Layers,
  Scissors,
  RefreshCw,
} from 'lucide-react';
import {
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import type { MenuItem, SystemContextPayload } from '../types/rektrs.ts';
import {
  computeMenuEngineeringReport,
  type BcgQuadrant,
  type MenuEngineeringItemMetric,
} from '../lib/menu-engineering.ts';
import type { MenuEngineeringAdviceResult } from '../lib/gemini-server.ts';
import { formatPKR } from '../utils/money.ts';

interface MenuEngineeringViewProps {
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
}

const QUADRANT_META: Record<
  BcgQuadrant,
  { label: string; short: string; color: string; dotClass: string; textClass: string; guidance: string }
> = {
  STAR: {
    label: 'Stars',
    short: 'High Profit · High Volume',
    color: '#10B981',
    dotClass: 'bg-emerald-500',
    textClass: 'text-emerald-700',
    guidance: 'Protect recipe consistency & spotlight prominently',
  },
  PLOWHORSE: {
    label: 'Plowhorses',
    short: 'Low Profit · High Volume',
    color: '#F59E0B',
    dotClass: 'bg-amber-500',
    textClass: 'text-amber-700',
    guidance: 'Test +5–10% price lift or pair with high-margin sides',
  },
  PUZZLE: {
    label: 'Puzzles',
    short: 'High Profit · Low Volume',
    color: '#2563EB',
    dotClass: 'bg-blue-600',
    textClass: 'text-blue-700',
    guidance: 'Promote via waiter upsells, menu TV & combo bundles',
  },
  DOG: {
    label: 'Dogs',
    short: 'Low Profit · Low Volume',
    color: '#E11D48',
    dotClass: 'bg-rose-600',
    textClass: 'text-rose-700',
    guidance: 'Re-engineer recipe cost, reposition, or prune',
  },
};

export const MenuEngineeringView: React.FC<MenuEngineeringViewProps> = ({ ctx, onRefresh }) => {
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [quadrantFilter, setQuadrantFilter] = useState<'ALL' | BcgQuadrant>('ALL');
  const [sortBy, setSortBy] = useState<'contribution' | 'margin' | 'foodCost' | 'units'>('contribution');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);

  // Live Gemini AI Advisor state
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [advice, setAdvice] = useState<MenuEngineeringAdviceResult | null>(null);
  const [applyingItemId, setApplyingItemId] = useState<string | null>(null);
  const [appliedIds, setAppliedIds] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<string | null>(null);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  const report = useMemo(
    () => computeMenuEngineeringReport(ctx.catalog, ctx.ingredients, ctx.orders, ctx.branchName),
    [ctx.catalog, ctx.ingredients, ctx.orders, ctx.branchName]
  );

  const visibleItems = useMemo(() => {
    const filtered = report.items.filter((item) => {
      if (categoryFilter !== 'All' && item.category !== categoryFilter) return false;
      if (quadrantFilter !== 'ALL' && item.quadrant !== quadrantFilter) return false;
      return true;
    });
    return [...filtered].sort((a, b) => {
      if (sortBy === 'margin') return b.unitMarginPaisa - a.unitMarginPaisa;
      if (sortBy === 'foodCost') return b.foodCostPct - a.foodCostPct;
      if (sortBy === 'units') return b.unitsSold - a.unitsSold;
      return b.totalContributionPaisa - a.totalContributionPaisa;
    });
  }, [report.items, categoryFilter, quadrantFilter, sortBy]);

  const scatterData = useMemo(
    () =>
      visibleItems.filter((item) => item.hasRecipe).map((item) => ({
        ...item,
        xPopularity: item.popularitySharePct,
        yMarginMajor: Math.round(item.unitMarginPaisa / 100),
        zUnits: Math.max(4, item.unitsSold * 4),
      })),
    [visibleItems]
  );

  const avgMarginMajor = Math.round(report.avgContributionMarginPaisa / 100);

  const runGeminiAdvisor = async () => {
    setAiLoading(true);
    setAiError(null);
    try {
      const res = await fetch('/api/v1/analytics/menu-engineering/advise', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json();
      if (!res.ok) {
        setAiError(data.message || 'Could not generate Gemini AI Menu Engineering recommendations.');
        return;
      }
      setAdvice(data.advice as MenuEngineeringAdviceResult);
      if (data.context) onRefresh(data.context);
      notify('Gemini AI Menu Advisor completed branch profitability audit.');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Network error calling Gemini AI advisor.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleApplyRecommendedPrice = async (
    itemId: string,
    dishName: string,
    suggestedPriceMajor: number,
    rationale: string
  ) => {
    setApplyingItemId(itemId);
    try {
      const res = await fetch('/api/v1/analytics/menu-engineering/apply-price', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itemId,
          newPricePaisa: Math.round(suggestedPriceMajor * 100),
          reason: rationale,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.message || 'Failed to update menu price.');
        return;
      }
      if (data.context) onRefresh(data.context);
      setAppliedIds((prev) => ({ ...prev, [itemId]: true }));
      notify(`Updated ${dishName} to ${formatPKR(suggestedPriceMajor * 100)} — synced to all Till terminals.`);
    } finally {
      setApplyingItemId(null);
    }
  };

  const currencyLabel = ctx.currency || 'PKR';

  return (
    <div className="h-full overflow-y-auto bg-[#F8FAFC] p-6">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-3 bg-emerald-900 text-white text-xs font-semibold rounded-lg shadow-lg flex items-center gap-2">
          <Check className="w-4 h-4 text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}

      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-900 tracking-tight">
              Menu Engineering &amp; BCG Profitability Matrix
            </h2>
            <p className="text-sm text-slate-500 mt-0.5">
              Recipe-driven unit economics for {ctx.branchName} · Kasavana &amp; Smith 70% popularity benchmark
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto">
              {['All', ...sectionTabNames(ctx.catalog, ctx.menuSections, { onlyWithItems: true })].map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                    categoryFilter === cat ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>
        </div>

        {ctx.catalog.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center space-y-2">
            <p className="text-sm font-bold text-slate-900">No menu items yet</p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Add your menu in Menu Studio — dish name, price, category and recipe — and Menu
              Intelligence will rank profitability from your actual items and sales. Nothing is
              shown here until real menu data exists.
            </p>
          </div>
        ) : (
          <>
        {report.totalUnitsSold === 0 && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
            No dish sales recorded yet, so popularity is zero for every item. Margins below come
            from your real menu prices and recipes; quadrants settle once orders come in.
          </p>
        )}
        {report.missingRecipeCount > 0 && (
          <p className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
            {report.missingRecipeCount} of {report.items.length} dishes have no recipe set, so
            their food cost is unknown — they are excluded from margin figures instead of being
            estimated. Add recipes in Menu Studio to cost them.
          </p>
        )}

        {/* Top 4-KPI Summary Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Weighted Food Cost</p>
              <Percent className="w-4 h-4 text-slate-400" />
            </div>
            <p
              className={`text-2xl font-bold font-mono-tabular mt-2 ${
                report.weightedFoodCostPct > 35 ? 'text-amber-700' : 'text-slate-900'
              }`}
            >
              {report.weightedFoodCostPct > 0 ? `${report.weightedFoodCostPct}%` : '—'}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {report.weightedFoodCostPct > 0
                ? 'From costed dishes actually sold'
                : 'Needs recipe-costed dishes with sales'}
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Avg Unit Margin</p>
              <DollarSign className="w-4 h-4 text-emerald-600" />
            </div>
            <p className="text-2xl font-bold text-slate-900 font-mono-tabular mt-2">
              {formatPKR(report.avgContributionMarginPaisa)}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Benchmark Y-axis threshold
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Star Revenue Share</p>
              <Star className="w-4 h-4 text-emerald-600" />
            </div>
            <p className="text-2xl font-bold text-emerald-700 font-mono-tabular mt-2">
              {report.starRevenueSharePct}%
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {report.quadrantCounts.STAR} Stars · {report.quadrantCounts.PUZZLE} Puzzles
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Actionable Dogs</p>
              <AlertTriangle className="w-4 h-4 text-rose-500" />
            </div>
            <p className="text-2xl font-bold text-rose-700 font-mono-tabular mt-2">
              {report.quadrantCounts.DOG} Dishes
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {report.quadrantCounts.PLOWHORSE} Plowhorses · {report.missingRecipeCount} without recipe
            </p>
          </div>
        </div>

        {/* 60/40 Main Stage: Recharts BCG Quadrant Matrix + Live Gemini AI Advisor */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          {/* Left 7 cols: BCG Scatter Quadrant Chart */}
          <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">BCG Profitability vs. Popularity Matrix</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Dashed lines mark {report.popularityBenchmarkPct}% popularity &amp; {formatPKR(report.avgContributionMarginPaisa)} avg contribution margin
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                {(['STAR', 'PLOWHORSE', 'PUZZLE', 'DOG'] as BcgQuadrant[]).map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => setQuadrantFilter((prev) => (prev === q ? 'ALL' : q))}
                    className={`inline-flex items-center gap-1.5 font-semibold cursor-pointer transition-opacity ${
                      quadrantFilter !== 'ALL' && quadrantFilter !== q ? 'opacity-40' : 'opacity-100'
                    }`}
                  >
                    <span className={`w-2.5 h-2.5 rounded-full ${QUADRANT_META[q].dotClass}`} />
                    <span className="text-slate-700">
                      {QUADRANT_META[q].label} ({report.quadrantCounts[q]})
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="relative h-[360px] w-full">
              {/* Subtle corner quadrant markers */}
              <span className="pointer-events-none absolute top-2 left-14 z-10 text-[10px] font-bold uppercase tracking-wider text-blue-600/80">
                Puzzles · High Margin / Low Mix
              </span>
              <span className="pointer-events-none absolute top-2 right-4 z-10 text-[10px] font-bold uppercase tracking-wider text-emerald-700/90">
                Stars · High Margin / High Mix
              </span>
              <span className="pointer-events-none absolute bottom-10 left-14 z-10 text-[10px] font-bold uppercase tracking-wider text-rose-600/80">
                Dogs · Low Margin / Low Mix
              </span>
              <span className="pointer-events-none absolute bottom-10 right-4 z-10 text-[10px] font-bold uppercase tracking-wider text-amber-700/90">
                Plowhorses · Low Margin / High Mix
              </span>

              <ResponsiveContainer width="100%" height="100%">
                <ScatterChart margin={{ top: 24, right: 20, bottom: 20, left: 6 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis
                    type="number"
                    dataKey="xPopularity"
                    name="Popularity"
                    unit="%"
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    tickLine={false}
                    axisLine={{ stroke: '#CBD5E1' }}
                    label={{
                      value: 'Menu Sales Mix (%)',
                      position: 'insideBottom',
                      offset: -10,
                      style: { fontSize: 11, fill: '#64748B', fontWeight: 600 },
                    }}
                  />
                  <YAxis
                    type="number"
                    dataKey="yMarginMajor"
                    name="Unit Margin"
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    tickLine={false}
                    axisLine={{ stroke: '#CBD5E1' }}
                    tickFormatter={(v: number) => `${v}`}
                    label={{
                      value: `Unit Margin (${currencyLabel})`,
                      angle: -90,
                      position: 'insideLeft',
                      offset: 8,
                      style: { fontSize: 11, fill: '#64748B', fontWeight: 600 },
                    }}
                  />
                  <ZAxis type="number" dataKey="zUnits" range={[80, 460]} />
                  <ReferenceLine
                    x={report.popularityBenchmarkPct}
                    stroke="#94A3B8"
                    strokeDasharray="5 4"
                    strokeWidth={1.5}
                  />
                  <ReferenceLine
                    y={avgMarginMajor}
                    stroke="#94A3B8"
                    strokeDasharray="5 4"
                    strokeWidth={1.5}
                  />
                  <Tooltip
                    cursor={{ strokeDasharray: '3 3' }}
                    content={({ active, payload }) => {
                      if (!active || !payload || !payload[0]) return null;
                      const d = payload[0].payload as MenuEngineeringItemMetric;
                      const meta = QUADRANT_META[d.quadrant];
                      return (
                        <div className="bg-slate-900 text-white rounded-lg p-3 shadow-lg border border-slate-700 text-xs min-w-[210px] space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-sm">{d.name}</span>
                            <span className="font-bold" style={{ color: meta.color }}>
                              {meta.label}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono-tabular text-[11px] pt-1 border-t border-slate-700/80">
                            <span className="text-slate-400">Price</span>
                            <span className="text-right font-semibold">{formatPKR(d.sellingPricePaisa)}</span>
                            <span className="text-slate-400">Recipe COGS</span>
                            <span className="text-right">{formatPKR(d.recipeCostPaisa)}</span>
                            <span className="text-slate-400">Unit Margin</span>
                            <span className="text-right text-emerald-400 font-bold">{formatPKR(d.unitMarginPaisa)}</span>
                            <span className="text-slate-400">Food Cost %</span>
                            <span className="text-right">{d.foodCostPct}%</span>
                            <span className="text-slate-400">Units / Mix</span>
                            <span className="text-right">{d.unitsSold} ({d.popularitySharePct}%)</span>
                          </div>
                        </div>
                      );
                    }}
                  />
                  <Scatter
                    name="Menu Items"
                    data={scatterData}
                    onClick={(point) => {
                      const item = point as unknown as MenuEngineeringItemMetric;
                      if (item?.itemId) setSelectedItemId(item.itemId);
                    }}
                    className="cursor-pointer"
                  >
                    {scatterData.map((entry) => (
                      <Cell
                        key={entry.itemId}
                        fill={QUADRANT_META[entry.quadrant].color}
                        fillOpacity={selectedItemId && selectedItemId !== entry.itemId ? 0.35 : 0.88}
                        stroke={selectedItemId === entry.itemId ? '#0F172A' : '#FFFFFF'}
                        strokeWidth={selectedItemId === entry.itemId ? 2.5 : 1.5}
                      />
                    ))}
                  </Scatter>
                </ScatterChart>
              </ResponsiveContainer>
            </div>

            {/* Compact Quadrant Playbook Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-4 pt-4 border-t border-slate-100">
              {(['STAR', 'PLOWHORSE', 'PUZZLE', 'DOG'] as BcgQuadrant[]).map((q) => (
                <div key={q} className="text-xs">
                  <div className="flex items-center gap-1.5 font-bold text-slate-900">
                    <span className={`w-2 h-2 rounded-full ${QUADRANT_META[q].dotClass}`} />
                    <span>{QUADRANT_META[q].label}</span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{QUADRANT_META[q].guidance}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Right 5 cols: Live Gemini AI Menu Advisor */}
          <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-100">
              <div>
                <div className="flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-emerald-600" />
                  <h3 className="text-sm font-bold text-slate-900">Gemini AI Menu Advisor</h3>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Analyzes live recipe COGS, contribution margins &amp; velocity to propose concrete repricing &amp; bundles
                </p>
              </div>
              <button
                type="button"
                disabled={aiLoading}
                onClick={() => void runGeminiAdvisor()}
                className="h-9 px-3.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
              >
                {aiLoading ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Analyzing...</span>
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 text-emerald-400" />
                    <span>{advice ? 'Refresh Audit' : 'Run AI Audit'}</span>
                  </>
                )}
              </button>
            </div>

            {aiError && (
              <div className="mt-4 p-3.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <div>
                  <p className="font-semibold">Gemini AI Analysis Unavailable</p>
                  <p className="mt-0.5 text-rose-700">{aiError}</p>
                </div>
              </div>
            )}

            {!advice && !aiLoading && !aiError && (
              <div className="flex-1 flex flex-col items-center justify-center text-center py-10 px-4">
                <div className="w-11 h-11 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center mb-3">
                  <TrendingUp className="w-5 h-5 text-emerald-700" />
                </div>
                <p className="text-sm font-bold text-slate-900">Ready to Audit {report.items.length} Menu Dishes</p>
                <p className="text-xs text-slate-500 mt-1 max-w-xs leading-relaxed">
                  Click <strong>Run AI Audit</strong> to generate branch-specific repricing recommendations (with 1-click Till price apply), ingredient cost-downs, and high-margin Star+Puzzle combo bundles.
                </p>
              </div>
            )}

            {aiLoading && !advice && (
              <div className="flex-1 flex flex-col items-center justify-center py-12 text-center space-y-2">
                <Loader2 className="w-6 h-6 text-emerald-600 animate-spin" />
                <p className="text-xs font-semibold text-slate-700">
                  Evaluating {report.items.length} recipes &amp; {ctx.ingredients.length} Mandi ingredient rates...
                </p>
              </div>
            )}

            {advice && (
              <div className="flex-1 overflow-y-auto mt-4 space-y-4 pr-1 max-h-[410px]">
                {/* Executive Verdict */}
                <div className="p-3.5 bg-slate-900 text-white rounded-lg space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                      Strategic Verdict
                    </span>
                    <span className="text-xs font-mono-tabular font-bold text-emerald-300">
                      +{formatPKR(advice.projectedMonthlyProfitUpliftMajor * 100)}/mo est.
                    </span>
                  </div>
                  <p className="text-xs text-slate-200 leading-relaxed">{advice.executiveHeadline}</p>
                </div>

                {/* Pricing Actions with 1-Click Apply */}
                {advice.pricingActions.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                      <ArrowUpRight className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Repricing Actions</span>
                    </p>
                    {advice.pricingActions.map((act) => {
                      const isApplied = Boolean(appliedIds[act.itemId]);
                      const diff = act.suggestedPriceMajor - act.currentPriceMajor;
                      return (
                        <div
                          key={`${act.itemId}-${act.suggestedPriceMajor}`}
                          className="p-3 border border-slate-200 rounded-lg bg-slate-50/70 flex items-start justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900 truncate">
                              {act.dishName}{' '}
                              <span className={`font-semibold ${QUADRANT_META[act.quadrant]?.textClass || 'text-slate-600'}`}>
                                · {act.quadrant}
                              </span>
                            </p>
                            <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">{act.rationale}</p>
                            <p className="text-[11px] font-mono-tabular font-semibold text-slate-800 mt-1">
                              {currencyLabel} {act.currentPriceMajor} →{' '}
                              <span className="text-emerald-700">{currencyLabel} {act.suggestedPriceMajor}</span>{' '}
                              <span className="text-slate-500">
                                ({diff >= 0 ? `+${diff}` : diff})
                              </span>
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={isApplied || applyingItemId === act.itemId}
                            onClick={() =>
                              void handleApplyRecommendedPrice(
                                act.itemId,
                                act.dishName,
                                act.suggestedPriceMajor,
                                act.rationale
                              )
                            }
                            className={`px-2.5 py-1.5 rounded-md text-[11px] font-semibold shrink-0 cursor-pointer transition-colors ${
                              isApplied
                                ? 'bg-emerald-100 text-emerald-800 cursor-default'
                                : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                            }`}
                          >
                            {isApplied ? 'Applied' : applyingItemId === act.itemId ? 'Saving...' : 'Apply Price'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Combo Opportunities */}
                {advice.comboOpportunities.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-blue-600" />
                      <span>High-Margin Combo Bundles</span>
                    </p>
                    {advice.comboOpportunities.map((combo, idx) => (
                      <div key={idx} className="p-3 border border-slate-200 rounded-lg bg-white space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900">{combo.comboTitle}</span>
                          <span className="text-xs font-mono-tabular font-bold text-blue-700">
                            {currencyLabel} {combo.suggestedPriceMajor}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-700 font-medium">
                          {combo.itemsIncluded.join(' + ')}
                        </p>
                        <p className="text-[11px] text-slate-500">{combo.strategicGoal}</p>
                      </div>
                    ))}
                  </div>
                )}

                {/* Recipe Cost-Down & Prune/Reposition */}
                {(advice.recipeCostActions.length > 0 || advice.pruneOrReposition.length > 0) && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                      <Scissors className="w-3.5 h-3.5 text-amber-600" />
                      <span>Cost-Down &amp; Menu Pruning</span>
                    </p>
                    {advice.recipeCostActions.map((rc, idx) => (
                      <div key={`rc-${idx}`} className="p-2.5 border border-slate-200 rounded-lg bg-white text-xs">
                        <div className="flex items-center justify-between font-semibold text-slate-900">
                          <span>{rc.dishName} · {rc.targetIngredient}</span>
                          <span className="font-mono-tabular text-emerald-700">-{rc.estimatedSavingPct}% COGS</span>
                        </div>
                        <p className="text-[11px] text-slate-600 mt-0.5">{rc.actionPlan}</p>
                      </div>
                    ))}
                    {advice.pruneOrReposition.map((pr, idx) => (
                      <div key={`pr-${idx}`} className="p-2.5 border border-slate-200 rounded-lg bg-white text-xs">
                        <div className="flex items-center justify-between font-semibold text-slate-900">
                          <span>{pr.dishName}</span>
                          <span className="text-[10px] font-bold uppercase tracking-wider text-rose-700">{pr.verdict}</span>
                        </div>
                        <p className="text-[11px] text-slate-600 mt-0.5">{pr.reason}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Full Dish Economics Ledger */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <h3 className="text-sm font-bold text-slate-900">
                Dish Contribution Ledger ({visibleItems.length})
              </h3>
              {quadrantFilter !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setQuadrantFilter('ALL')}
                  className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                >
                  Clear {QUADRANT_META[quadrantFilter].label} filter
                </button>
              )}
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500 font-medium">Sort by:</span>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                className="h-8 px-2.5 border border-slate-200 rounded-md text-xs font-semibold text-slate-700 bg-white"
              >
                <option value="contribution">Total Profit Contribution</option>
                <option value="margin">Unit Margin</option>
                <option value="foodCost">Highest Food Cost %</option>
                <option value="units">Units Sold</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-5 py-3 font-semibold">Dish</th>
                  <th className="text-left px-4 py-3 font-semibold">Quadrant</th>
                  <th className="text-right px-4 py-3 font-semibold">Price</th>
                  <th className="text-right px-4 py-3 font-semibold">Recipe COGS</th>
                  <th className="text-right px-4 py-3 font-semibold">Unit Margin</th>
                  <th className="text-right px-4 py-3 font-semibold">Food Cost %</th>
                  <th className="text-right px-4 py-3 font-semibold">Units / Mix</th>
                  <th className="text-right px-5 py-3 font-semibold">Total Contribution</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleItems.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-5 py-6 text-center text-xs text-slate-500">
                      No dishes match this filter.
                    </td>
                  </tr>
                )}
                {visibleItems.map((row) => {
                  const qMeta = QUADRANT_META[row.quadrant];
                  const isHighlighted = selectedItemId === row.itemId;
                  return (
                    <tr
                      key={row.itemId}
                      onClick={() => setSelectedItemId(isHighlighted ? null : row.itemId)}
                      className={`cursor-pointer transition-colors ${
                        isHighlighted ? 'bg-emerald-50/70' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="px-5 py-3">
                        <p className="font-semibold text-slate-900">
                          {row.name}
                          {row.soldOut86 && <span className="ml-2 text-[11px] font-bold text-rose-600">86&apos;d</span>}
                        </p>
                        <p className="text-xs text-slate-500">
                          {row.category} · {row.station}
                          {!row.hasRecipe && <span className="text-amber-700"> · Recipe not set</span>}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        {row.hasRecipe ? (
                          <span className={`inline-flex items-center gap-1.5 text-xs font-bold ${qMeta.textClass}`}>
                            <span className={`w-2 h-2 rounded-full ${qMeta.dotClass}`} />
                            {qMeta.label}
                          </span>
                        ) : (
                          <span className="text-xs font-semibold text-slate-400">Uncosted</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-tabular font-semibold text-slate-900">
                        {formatPKR(row.sellingPricePaisa)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-tabular text-slate-600">
                        {row.hasRecipe ? formatPKR(row.recipeCostPaisa) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-tabular font-bold text-emerald-700">
                        {row.hasRecipe ? formatPKR(row.unitMarginPaisa) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-tabular">
                        {row.hasRecipe ? (
                          <span className={`font-semibold ${row.foodCostPct > 38 ? 'text-rose-700' : 'text-slate-700'}`}>
                            {row.foodCostPct}%
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-tabular text-slate-700">
                        {row.unitsSold} <span className="text-slate-400">({row.popularitySharePct}%)</span>
                      </td>
                      <td className="px-5 py-3 text-right font-mono-tabular font-bold text-slate-900">
                        {row.hasRecipe ? formatPKR(row.totalContributionPaisa) : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
          </>
        )}
      </div>
    </div>
  );
};
