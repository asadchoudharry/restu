import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  RefreshCw,
  ShoppingBag,
  Sparkles,
  TrendingUp,
  Trophy,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';

type SubTab = 'AB_TESTS' | 'UPSELL_RULES';

interface MenuAbExperimentView {
  id: string;
  experimentCode: string;
  menuItemId: string;
  menuItemName: string;
  variantALabel: string;
  variantAPricePaisa: number;
  variantBLabel: string;
  variantBPricePaisa: number;
  impressionsA: number;
  ordersA: number;
  impressionsB: number;
  ordersB: number;
  status: 'RUNNING' | 'WINNER_APPLIED' | 'PAUSED';
  winnerVariant?: 'A' | 'B';
  convRateAPct: number;
  convRateBPct: number;
  revenueLiftPct: number;
}

interface UpsellRuleView {
  id: string;
  ruleCode: string;
  triggerMenuItemId: string;
  triggerMenuItemName: string;
  suggestedMenuItemId: string;
  suggestedMenuItemName: string;
  suggestedPricePaisa: number;
  bundleDiscountPaisa: number;
  promptText: string;
  active: boolean;
  shownCount: number;
  acceptedCount: number;
  incrementalRevenuePaisa: number;
  attachRatePct: number;
}

interface MenuAbUpsellOverview {
  kpis: {
    runningExperimentsCount: number;
    winnersAppliedCount: number;
    activeUpsellRulesCount: number;
    overallAttachRatePct: number;
    totalIncrementalRevenuePaisa: number;
    avgBasketLiftPaisa: number;
  };
  experiments: MenuAbExperimentView[];
  upsellRules: UpsellRuleView[];
  catalogItems: Array<{ id: string; name: string; category: string; pricePaisa: number }>;
}

export function MenuAbUpsellHub({ ctx }: { ctx: SystemContextPayload }) {
  const [subTab, setSubTab] = useState<SubTab>('AB_TESTS');
  const [data, setData] = useState<MenuAbUpsellOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);

  // A/B form
  const [abDishId, setAbDishId] = useState('');
  const [variantBLabel, setVariantBLabel] = useState('Chef Special Price Test');
  const [variantBPricePkr, setVariantBPricePkr] = useState('1850');

  // Upsell form
  const [triggerId, setTriggerId] = useState('');
  const [suggestedId, setSuggestedId] = useState('');
  const [bundleDiscountPkr, setBundleDiscountPkr] = useState('50');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/v1/menu-ab-upsell/overview', { credentials: 'include' });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || json.message || 'Failed to load A/B & Upsell data.' });
      } else {
        setData(json);
        if (json.catalogItems?.length >= 2) {
          if (!abDishId) setAbDishId(json.catalogItems[0].id);
          if (!triggerId) setTriggerId(json.catalogItems[0].id);
          if (!suggestedId) setSuggestedId(json.catalogItems[1].id);
        }
      }
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    } finally {
      setLoading(false);
    }
  }, [abDishId, triggerId, suggestedId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleCreateAbTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      const res = await fetch('/api/v1/menu-ab-upsell/experiments', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          menuItemId: abDishId,
          variantBLabel,
          variantBPricePaisa: Math.round(Number(variantBPricePkr) * 100),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Failed to launch experiment.' });
        return;
      }
      setBanner({
        kind: 'ok',
        msg: `Launched A/B test ${json.experiment.experimentCode} for ${json.experiment.menuItemName}.`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleLogAbEvent = async (
    id: string,
    variant: 'A' | 'B',
    eventType: 'IMPRESSION' | 'ORDER',
    count: number
  ) => {
    setBanner(null);
    try {
      const res = await fetch(`/api/v1/menu-ab-upsell/experiments/${encodeURIComponent(id)}/event`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ variant, eventType, count }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Could not record event.' });
        return;
      }
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handlePromoteWinner = async (id: string, winnerVariant: 'A' | 'B') => {
    setBanner(null);
    try {
      const res = await fetch(`/api/v1/menu-ab-upsell/experiments/${encodeURIComponent(id)}/promote`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ winnerVariant }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Promotion failed.' });
        return;
      }
      setBanner({
        kind: 'ok',
        msg: `Promoted Variant ${winnerVariant} to live menu (${formatPKR(json.newMenuPricePaisa)})!`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleCreateUpsell = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      const res = await fetch('/api/v1/menu-ab-upsell/upsell-rules', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          triggerMenuItemId: triggerId,
          suggestedMenuItemId: suggestedId,
          bundleDiscountPaisa: Math.round(Number(bundleDiscountPkr) * 100),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Failed to save upsell rule.' });
        return;
      }
      setBanner({
        kind: 'ok',
        msg: `Saved upsell rule ${json.rule.ruleCode}: ${json.rule.triggerMenuItemName} → ${json.rule.suggestedMenuItemName}.`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleUpsellConversion = async (ruleId: string, accepted: boolean) => {
    setBanner(null);
    try {
      const res = await fetch(
        `/api/v1/menu-ab-upsell/upsell-rules/${encodeURIComponent(ruleId)}/conversion`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accepted }),
        }
      );
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Could not record conversion.' });
        return;
      }
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-violet-400">
            <FlaskConical className="h-4 w-4" />
            Phase 40 • CRM & Growth Module • Menu A/B Testing & Dynamic Upsell
          </div>
          <h2 className="mt-1 text-xl font-bold text-white">
            Menu A/B Price Experiments, Cross-Sell Engine & Basket-Size Lift
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Branch: <span className="text-slate-200">{ctx.branchName}</span> • Test menu price variants live, promote winners in 1 click, and track POS upsell attach rates.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {banner && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            banner.kind === 'ok'
              ? 'border-emerald-700/60 bg-emerald-950/60 text-emerald-200'
              : 'border-rose-700/60 bg-rose-950/60 text-rose-200'
          }`}
        >
          {banner.kind === 'ok' ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
          <span>{banner.msg}</span>
        </div>
      )}

      {/* 5-Card KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Running A/B Tests</span>
            <FlaskConical className="h-4 w-4 text-violet-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {data?.kpis.runningExperimentsCount ?? 0}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            {data?.kpis.winnersAppliedCount ?? 0} winners promoted
          </div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Active Upsell Rules</span>
            <Sparkles className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {data?.kpis.activeUpsellRulesCount ?? 0}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">POS & QR cart triggers</div>
        </div>
        <div className="rounded-xl border border-sky-900/50 bg-sky-950/20 p-4">
          <div className="flex items-center justify-between text-xs text-sky-300">
            <span>Upsell Attach Rate</span>
            <ShoppingBag className="h-4 w-4 text-sky-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-sky-300">
            {data?.kpis.overallAttachRatePct ?? 0}%
          </div>
          <div className="mt-0.5 text-[11px] text-sky-300/70">Accepted / shown prompts</div>
        </div>
        <div className="rounded-xl border border-emerald-900/50 bg-emerald-950/20 p-4">
          <div className="flex items-center justify-between text-xs text-emerald-300">
            <span>Incremental Revenue</span>
            <TrendingUp className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-300">
            {formatPKR(data?.kpis.totalIncrementalRevenuePaisa ?? 0)}
          </div>
          <div className="mt-0.5 text-[11px] text-emerald-300/70">Net upsell lift</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Avg Basket Lift</span>
            <Trophy className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {formatPKR(data?.kpis.avgBasketLiftPaisa ?? 0)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">Per accepted upsell</div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3">
        {(
          [
            { id: 'AB_TESTS', label: 'Menu A/B Price Experiments', icon: FlaskConical },
            { id: 'UPSELL_RULES', label: 'Dynamic Upsell & Cross-Sell Rules', icon: Sparkles },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition ${
                active
                  ? 'bg-violet-500 text-white shadow-sm'
                  : 'border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: A/B TESTS */}
      {subTab === 'AB_TESTS' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form
            onSubmit={handleCreateAbTest}
            className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-4"
          >
            <h3 className="text-sm font-bold text-white">Launch Menu A/B Test</h3>
            <div>
              <label className="block text-[11px] text-slate-400">Menu Dish</label>
              <select
                value={abDishId}
                onChange={(e) => setAbDishId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              >
                {(data?.catalogItems || []).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} ({formatPKR(item.pricePaisa)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400">Variant B Label</label>
              <input
                value={variantBLabel}
                onChange={(e) => setVariantBLabel(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400">Variant B Price (PKR)</label>
              <input
                type="number"
                min={50}
                step={10}
                value={variantBPricePkr}
                onChange={(e) => setVariantBPricePkr(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                required
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-xl bg-violet-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-violet-500"
            >
              Start A/B Experiment
            </button>
          </form>

          <div className="space-y-3 lg:col-span-8">
            {(data?.experiments || []).length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
                No A/B experiments running yet. Launch one on the left to compare price/copy conversion.
              </div>
            ) : (
              (data?.experiments || []).map((exp) => (
                <div
                  key={exp.id}
                  className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono text-[11px] text-violet-300">
                        {exp.experimentCode}
                      </span>{' '}
                      <span className="font-bold text-white">{exp.menuItemName}</span>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        exp.status === 'WINNER_APPLIED'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-violet-500/20 text-violet-300'
                      }`}
                    >
                      {exp.status === 'WINNER_APPLIED'
                        ? `WINNER ${exp.winnerVariant} LIVE`
                        : `LIFT ${exp.revenueLiftPct >= 0 ? '+' : ''}${exp.revenueLiftPct}%`}
                    </span>
                  </div>

                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                      <div className="font-semibold text-slate-200">
                        A: {exp.variantALabel} ({formatPKR(exp.variantAPricePaisa)})
                      </div>
                      <div className="mt-1 text-[11px] text-slate-400">
                        {exp.ordersA}/{exp.impressionsA} orders • Conv {exp.convRateAPct}%
                      </div>
                      {exp.status === 'RUNNING' && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleLogAbEvent(exp.id, 'A', 'IMPRESSION', 10)}
                            className="rounded bg-slate-800 px-2 py-1 text-[10px] text-slate-300 hover:bg-slate-700"
                          >
                            +10 Views
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleLogAbEvent(exp.id, 'A', 'ORDER', 2)}
                            className="rounded bg-slate-800 px-2 py-1 text-[10px] text-sky-300 hover:bg-slate-700"
                          >
                            +2 Orders
                          </button>
                          <button
                            type="button"
                            onClick={() => void handlePromoteWinner(exp.id, 'A')}
                            className="rounded bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-emerald-500"
                          >
                            Promote A
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                      <div className="font-semibold text-slate-200">
                        B: {exp.variantBLabel} ({formatPKR(exp.variantBPricePaisa)})
                      </div>
                      <div className="mt-1 text-[11px] text-slate-400">
                        {exp.ordersB}/{exp.impressionsB} orders • Conv {exp.convRateBPct}%
                      </div>
                      {exp.status === 'RUNNING' && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleLogAbEvent(exp.id, 'B', 'IMPRESSION', 10)}
                            className="rounded bg-slate-800 px-2 py-1 text-[10px] text-slate-300 hover:bg-slate-700"
                          >
                            +10 Views
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleLogAbEvent(exp.id, 'B', 'ORDER', 3)}
                            className="rounded bg-slate-800 px-2 py-1 text-[10px] text-sky-300 hover:bg-slate-700"
                          >
                            +3 Orders
                          </button>
                          <button
                            type="button"
                            onClick={() => void handlePromoteWinner(exp.id, 'B')}
                            className="rounded bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-emerald-500"
                          >
                            Promote B
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 2: UPSELL RULES */}
      {subTab === 'UPSELL_RULES' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form
            onSubmit={handleCreateUpsell}
            className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-4"
          >
            <h3 className="text-sm font-bold text-white">Create Cross-Sell / Upsell Rule</h3>
            <div>
              <label className="block text-[11px] text-slate-400">When Cart Contains (Trigger)</label>
              <select
                value={triggerId}
                onChange={(e) => setTriggerId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              >
                {(data?.catalogItems || []).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400">Suggest Add-On Item</label>
              <select
                value={suggestedId}
                onChange={(e) => setSuggestedId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              >
                {(data?.catalogItems || []).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} ({formatPKR(item.pricePaisa)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400">Bundle Discount (PKR)</label>
              <input
                type="number"
                min={0}
                step={10}
                value={bundleDiscountPkr}
                onChange={(e) => setBundleDiscountPkr(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-amber-400"
            >
              Save Upsell Rule
            </button>
          </form>

          <div className="space-y-3 lg:col-span-8">
            {(data?.upsellRules || []).length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
                No upsell rules configured yet. Pair popular mains with drinks or desserts on the left.
              </div>
            ) : (
              (data?.upsellRules || []).map((rule) => (
                <div
                  key={rule.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 text-xs"
                >
                  <div>
                    <div className="font-bold text-white">
                      <span className="font-mono text-[11px] text-amber-300">{rule.ruleCode}</span>{' '}
                      {rule.triggerMenuItemName} → {rule.suggestedMenuItemName}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-400">{rule.promptText}</div>
                    <div className="mt-1 text-[11px] text-emerald-300">
                      Attach Rate: {rule.attachRatePct}% ({rule.acceptedCount}/{rule.shownCount}) •
                      Lift: {formatPKR(rule.incrementalRevenuePaisa)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleUpsellConversion(rule.id, true)}
                      className="rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500"
                    >
                      +Accepted
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleUpsellConversion(rule.id, false)}
                      className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-[11px] text-slate-300 hover:bg-slate-700"
                    >
                      +Declined
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
