import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  CreditCard,
  Lock,
  Power,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Sparkles,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';

type PricingPlanTier = 'STARTER' | 'GROWTH' | 'PRO' | 'ENTERPRISE';

interface ModuleFeatureView {
  featureId: string;
  name: string;
  description: string;
  apiPrefixes: string[];
  enabled: boolean;
  effectiveEnabled: boolean;
  coreProtected?: boolean;
}

type ModuleSegment = 'SINGLE_BRANCH' | 'MULTI_BRANCH_ADDON' | 'FRANCHISE';

const MODULE_SEGMENTS: Array<{ id: ModuleSegment | 'ALL'; label: string; hint: string }> = [
  { id: 'ALL', label: 'All Modules', hint: 'Every suite in one place' },
  { id: 'SINGLE_BRANCH', label: 'Single-Branch', hint: 'Core suites for one restaurant branch' },
  { id: 'MULTI_BRANCH_ADDON', label: 'Multi-Branch Add-Ons', hint: 'Central kitchen, warehouse & events across branches' },
  { id: 'FRANCHISE', label: 'Franchise', hint: 'Franchise HQ, royalty & boardroom controls' },
];

interface CommercialModuleView {
  moduleCode: string;
  segment?: ModuleSegment;
  name: string;
  tagline: string;
  includedFromPlan: PricingPlanTier | 'ADD_ON_ONLY';
  addonPricePkr: number;
  enabled: boolean;
  includedInCurrentPlan: boolean;
  billableAddonPkr: number;
  features: ModuleFeatureView[];
}

interface FeatureSwitchAuditLog {
  id: string;
  scope: string;
  targetId: string;
  previousValue: string;
  newValue: string;
  reason: string;
  createdAt: string;
}

interface FeatureModulesOverview {
  activePlan: PricingPlanTier;
  billingSummary: {
    planBasePricePkr: number;
    activeAddonsPkr: number;
    totalMonthlyPkr: number;
    enabledModulesCount: number;
    totalModulesCount: number;
    enabledFeaturesCount: number;
    totalFeaturesCount: number;
  };
  enabledFeatureIds: string[];
  modules: CommercialModuleView[];
  auditLogs: FeatureSwitchAuditLog[];
}

export function FeatureModulesHub({
  ctx,
  mode = 'RESTAURANT_ADMIN',
  onModulesChanged,
}: {
  ctx?: SystemContextPayload;
  mode?: 'TENANT' | 'SUPER_ADMIN' | 'RESTAURANT_ADMIN';
  onModulesChanged?: (enabledFeatureIds: string[]) => void;
}) {
  const [data, setData] = useState<FeatureModulesOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);
  const [editingPricing, setEditingPricing] = useState<string | null>(null);
  const [pricingPlanDraft, setPricingPlanDraft] = useState<string>('GROWTH');
  const [pricingPkrDraft, setPricingPkrDraft] = useState<string>('0');
  const [segmentFilter, setSegmentFilter] = useState<ModuleSegment | 'ALL'>('ALL');
  // Owner rule: modules that are OFF stay hidden from the tenant-facing
  // operational view; only Super Admin sees (and can switch) everything.
  const isSuperAdminMode = mode === 'SUPER_ADMIN';
  const visibleModules = (data?.modules || []).filter(
    (m) =>
      (segmentFilter === 'ALL' || (m.segment || 'SINGLE_BRANCH') === segmentFilter) &&
      (isSuperAdminMode || m.enabled)
  );
  const hiddenOffCount = isSuperAdminMode
    ? 0
    : (data?.modules || []).filter((m) => !m.enabled).length;

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/v1/feature-modules/overview', { credentials: 'include' });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || json.message || 'Failed to load modules configuration. Sign in as Super Admin and retry.' });
      } else {
        setData(json);
        onModulesChanged?.(json.enabledFeatureIds || []);
      }
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    } finally {
      setLoading(false);
    }
  }, [onModulesChanged]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleToggleModule = async (mod: CommercialModuleView) => {
    setBanner(null);
    const nextEnabled = !mod.enabled;
    try {
      const res = await fetch(
        `/api/v1/feature-modules/modules/${encodeURIComponent(mod.moduleCode)}/toggle`,
        {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            enabled: nextEnabled,
            reason: nextEnabled ? 'Enabled via Modules Hub' : 'Disabled via Modules Hub',
          }),
        }
      );
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Could not toggle module.' });
        return;
      }
      setData(json.overview);
      onModulesChanged?.(json.overview.enabledFeatureIds || []);
      setBanner({
        kind: 'ok',
        msg: `${mod.name} turned ${nextEnabled ? 'ON' : 'OFF'} safely — all other modules unaffected.`,
      });
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleToggleFeature = async (feat: ModuleFeatureView) => {
    setBanner(null);
    const nextEnabled = !feat.effectiveEnabled;
    try {
      const res = await fetch(
        `/api/v1/feature-modules/features/${encodeURIComponent(feat.featureId)}/toggle`,
        {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            enabled: nextEnabled,
            reason: nextEnabled ? 'Feature turned ON' : 'Feature turned OFF',
          }),
        }
      );
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Could not toggle feature.' });
        return;
      }
      setData(json.overview);
      onModulesChanged?.(json.overview.enabledFeatureIds || []);
      setBanner({
        kind: 'ok',
        msg: `${feat.name} is now ${nextEnabled ? 'ON' : 'OFF'} (API route & UI tab synced live).`,
      });
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleApplyPlan = async (plan: PricingPlanTier) => {
    setBanner(null);
    try {
      const res = await fetch('/api/v1/feature-modules/plan/apply', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan, includeAddOns: false }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Failed to apply plan preset.' });
        return;
      }
      setData(json.overview);
      onModulesChanged?.(json.overview.enabledFeatureIds || []);
      setBanner({
        kind: 'ok',
        msg: `Applied ${plan} plan preset (${json.overview.billingSummary.enabledModulesCount}/${json.overview.billingSummary.totalModulesCount} modules active).`,
      });
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleSavePricing = async (moduleCode: string) => {
    setBanner(null);
    try {
      const res = await fetch(
        `/api/v1/feature-modules/modules/${encodeURIComponent(moduleCode)}/pricing`,
        {
          method: 'PUT',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            includedFromPlan: pricingPlanDraft,
            addonPricePkr: Number(pricingPkrDraft),
          }),
        }
      );
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Failed to save pricing.' });
        return;
      }
      setData(json.overview);
      setEditingPricing(null);
      setBanner({ kind: 'ok', msg: `Updated pricing & plan coverage for ${json.module.name}.` });
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#101820] bg-[#101820] p-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#C8F546]">
            <Boxes className="h-4 w-4" />
            Modular Feature Control Plane & Pricing Entitlements
          </div>
          <h2 className="mt-1 text-xl font-bold text-white">
            Modules, ON/OFF Feature Switches & Plan Coverage Manager
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Branch: <span className="text-slate-200">{ctx?.branchName || (mode === 'SUPER_ADMIN' ? 'Global Plan & Module Pricing' : 'Tenant Workspace')}</span> • Safely toggle any module or individual feature ON/OFF at runtime. Disabled features hide their UI tab & fail-closed (403) without affecting core POS or other modules.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Sync Modules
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
          {banner.kind === 'ok' ? (
            <CheckCircle2 className="h-4 w-4" />
          ) : (
            <AlertTriangle className="h-4 w-4" />
          )}
          <span>{banner.msg}</span>
          {banner.kind === 'err' && (
            <button type="button" onClick={() => void loadOverview()} className="ml-auto shrink-0 rounded-lg bg-[#C8F546] px-3 py-1 font-bold text-[#101820]">Retry</button>
          )}
        </div>
      )}

      {/* 5-Card KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="min-w-0 rounded-xl border border-[#101820] bg-[#101820] p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[#C8F546]">
            <span>Active Plan</span>
            <Sparkles className="h-4 w-4 text-emerald-300 shrink-0" />
          </div>
          <div className="mt-2 truncate text-xl font-bold tracking-tight text-white" title={data?.activePlan ?? 'ENTERPRISE'}>
            {data?.activePlan ?? 'ENTERPRISE'}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-300">
            Base PKR {(data?.billingSummary.planBasePricePkr ?? 0).toLocaleString('en-PK')}/mo
          </div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Active Modules</span>
            <Boxes className="h-4 w-4 text-sky-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {data?.billingSummary.enabledModulesCount ?? 0} /{' '}
            {data?.billingSummary.totalModulesCount ?? 8}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">Commercial suites ON</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Active Features</span>
            <Power className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {data?.billingSummary.enabledFeaturesCount ?? 0} /{' '}
            {data?.billingSummary.totalFeaturesCount ?? 25}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">Granular switches ON</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Paid Add-Ons</span>
            <CreditCard className="h-4 w-4 text-indigo-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            PKR {(data?.billingSummary.activeAddonsPkr ?? 0).toLocaleString('en-PK')}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">Outside current plan</div>
        </div>
        <div className="min-w-0 rounded-xl border border-[#101820] bg-[#101820] p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[#C8F546]">
            <span>Total Monthly Bill</span>
            <ShieldCheck className="h-4 w-4 text-indigo-300 shrink-0" />
          </div>
          <div className="mt-2 truncate text-xl font-bold text-white">
            PKR {(data?.billingSummary.totalMonthlyPkr ?? 0).toLocaleString('en-PK')}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-300">Plan + active add-ons</div>
        </div>
      </div>

      {/* Pricing Plan Quick Presets */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-white">1-Click Pricing Plan Preset</h3>
            <p className="text-[11px] text-slate-400">
              Switch tenant plan tier — automatically turns ON included modules and cleanly isolates higher-tier / add-on modules.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {(
              [
                { plan: 'STARTER', price: 'PKR 6,000' },
                { plan: 'GROWTH', price: 'PKR 12,000' },
                { plan: 'PRO', price: 'PKR 24,000' },
              ] as const
            ).map((item) => {
              const active = data?.activePlan === item.plan;
              return (
                <button
                  key={item.plan}
                  type="button"
                  onClick={() => void handleApplyPlan(item.plan)}
                  className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                    active
                      ? 'bg-emerald-500 text-slate-950 shadow'
                      : 'border border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {item.plan} <span className="opacity-75">({item.price})</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Segment tabs: Single-Branch / Multi-Branch Add-Ons / Franchise */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Module segments">
        {MODULE_SEGMENTS.map((seg) => {
          const count = (data?.modules || []).filter(
            (m) => (seg.id === 'ALL' || (m.segment || 'SINGLE_BRANCH') === seg.id) && (isSuperAdminMode || m.enabled)
          ).length;
          return (
            <button
              key={seg.id}
              type="button"
              role="tab"
              aria-selected={segmentFilter === seg.id}
              title={seg.hint}
              onClick={() => setSegmentFilter(seg.id)}
              className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                segmentFilter === seg.id
                  ? 'bg-[#C8F546] text-[#101820]'
                  : 'border border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800'
              }`}
            >
              {seg.label} <span className="opacity-70">({count})</span>
            </button>
          );
        })}
      </div>
      {hiddenOffCount > 0 && (
        <p className="text-[11px] text-slate-400">
          {hiddenOffCount} module{hiddenOffCount === 1 ? ' is' : 's are'} turned OFF for this workspace and hidden here.
          Ask Zill Bill support or your Super Admin to enable {hiddenOffCount === 1 ? 'it' : 'them'}.
        </p>
      )}
      {visibleModules.length === 0 && data && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-6 text-center text-xs text-slate-400">
          No active modules in this segment yet.
        </div>
      )}

      {/* Modular Feature Suites Grid */}
      <div className="grid gap-4 lg:grid-cols-2">
        {visibleModules.map((mod) => {
          const isEditing = editingPricing === mod.moduleCode;
          return (
            <div
              key={mod.moduleCode}
              className={`space-y-4 rounded-2xl border p-5 transition ${
                mod.enabled
                  ? 'border-slate-700 bg-slate-900/90'
                  : 'border-slate-800/80 bg-slate-950/70 opacity-80'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-bold text-white">{mod.name}</h3>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        mod.includedInCurrentPlan
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-amber-500/20 text-amber-300'
                      }`}
                    >
                      {mod.includedFromPlan === 'ADD_ON_ONLY'
                        ? `ADD-ON • PKR ${mod.addonPricePkr.toLocaleString('en-PK')}/mo`
                        : mod.includedInCurrentPlan
                          ? `INCLUDED IN ${data?.activePlan}`
                          : `FROM ${mod.includedFromPlan} (+PKR ${mod.addonPricePkr.toLocaleString('en-PK')}/mo)`}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">{mod.tagline}</p>
                </div>

                {/* Master Module Switch */}
                <button
                  type="button"
                  onClick={() => void handleToggleModule(mod)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                    mod.enabled
                      ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                      : 'border border-slate-700 bg-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  <Power className="h-3.5 w-3.5" />
                  {mod.enabled ? 'ON' : 'OFF'}
                </button>
              </div>

              {/* Pricing Editor Toggle */}
              <div className="flex items-center justify-between border-y border-slate-800 py-2 text-[11px]">
                <span className="text-slate-400">
                  Monthly Add-On Impact:{' '}
                  <strong className="text-slate-200">
                    PKR {mod.billableAddonPkr.toLocaleString('en-PK')}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (isEditing) {
                      setEditingPricing(null);
                    } else {
                      setEditingPricing(mod.moduleCode);
                      setPricingPlanDraft(mod.includedFromPlan);
                      setPricingPkrDraft(String(mod.addonPricePkr));
                    }
                  }}
                  className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300"
                >
                  <Sliders className="h-3 w-3" />
                  {isEditing ? 'Cancel' : 'Edit Plan / Price'}
                </button>
              </div>

              {isEditing && (
                <div className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs">
                  <div className="flex-1 min-w-[130px]">
                    <label className="block text-[10px] text-slate-400">Included From Plan</label>
                    <select
                      value={pricingPlanDraft}
                      onChange={(e) => setPricingPlanDraft(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-white"
                    >
                      <option value="STARTER">STARTER</option>
                      <option value="GROWTH">GROWTH</option>
                      <option value="PRO">PRO</option>
                      <option value="ENTERPRISE">ENTERPRISE</option>
                      <option value="ADD_ON_ONLY">ADD_ON_ONLY</option>
                    </select>
                  </div>
                  <div className="w-28">
                    <label className="block text-[10px] text-slate-400">Add-On (PKR)</label>
                    <input
                      type="number"
                      min={0}
                      step={500}
                      value={pricingPkrDraft}
                      onChange={(e) => setPricingPkrDraft(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-white"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSavePricing(mod.moduleCode)}
                    className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
                  >
                    Save
                  </button>
                </div>
              )}

              {/* Child Features with Individual ON/OFF Switches */}
              <div className="space-y-2">
                {mod.features.filter((feat) => isSuperAdminMode || feat.effectiveEnabled).map((feat) => (
                  <div
                    key={feat.featureId}
                    className="flex items-center justify-between gap-3 rounded-xl border border-slate-800/90 bg-slate-950/70 px-3 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-semibold text-slate-100">
                        <span className="truncate">{feat.name}</span>
                        {feat.coreProtected && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-slate-800 px-1.5 py-0.5 text-[9px] text-slate-300">
                            <Lock className="h-2.5 w-2.5" /> CORE
                          </span>
                        )}
                      </div>
                      <div className="truncate text-[11px] text-slate-400">{feat.description}</div>
                    </div>
                    <button
                      type="button"
                      disabled={Boolean(feat.coreProtected)}
                      onClick={() => void handleToggleFeature(feat)}
                      className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-bold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                        feat.effectiveEnabled
                          ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                          : 'bg-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      {feat.effectiveEnabled ? 'ON' : 'OFF'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
