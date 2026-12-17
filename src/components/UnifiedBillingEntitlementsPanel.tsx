import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CreditCard,
  Layers,
  Lock,
  PlusCircle,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';

type CanonicalPlanId = 'starter' | 'growth' | 'pro';

interface PlanVersionView {
  id: string;
  planId: CanonicalPlanId;
  versionNumber: number;
  name: string;
  tagline: string;
  monthlyPaisa: number;
  currency: 'PKR';
  includedBranches: number;
  extraBranchPaisa: number;
  franchiseOutletPaisa: number;
  franchiseHqAddonPaisa: number;
  trialDays: number;
  includedModuleCodes: string[];
  status: string;
  effectiveFrom: string;
}

interface AddonVersionView {
  id: string;
  addonCode: string;
  versionNumber: number;
  name: string;
  addonType: string;
  moduleCode?: string;
  monthlyPaisa: number;
  currency: 'PKR';
  status: string;
}

interface ResolvedModuleView {
  moduleCode: string;
  name: string;
  enabled: boolean;
  source: string;
  trialEndsAt?: string | null;
  monthlyAddonPaisa: number;
  coreProtected: boolean;
  featureIds: string[];
}

interface TrialGrantView {
  id: string;
  grantType: string;
  targetCode: string;
  status: string;
  startsAt: string;
  endsAt: string;
}

interface ResolvedEntitlementsView {
  tenantId: string;
  resolvedAt: string;
  mode: 'shadow' | 'canonical';
  planId: CanonicalPlanId;
  planVersionId: string;
  planVersionNumber: number;
  subscriptionStatus: string;
  revision: number;
  grandfathered: boolean;
  trialActive: boolean;
  trialEndsAt: string | null;
  modules: ResolvedModuleView[];
  enabledModuleCodes: string[];
  billingSummary: {
    currency: 'PKR';
    planMonthlyPaisa: number;
    addonsMonthlyPaisa: number;
    extraBranchesCount: number;
    extraBranchesMonthlyPaisa: number;
    franchiseOutletsCount: number;
    franchiseOutletsMonthlyPaisa: number;
    franchiseHqMonthlyPaisa: number;
    totalMonthlyPaisa: number;
    includedBranches: number;
  };
  activeTrials: TrialGrantView[];
  dataRetentionGuarantee: string;
}

interface SubscriptionPreviewView {
  currentPlanId: CanonicalPlanId;
  targetPlanId: CanonicalPlanId;
  targetPlanVersionNumber: number;
  baseMonthlyPaisa: number;
  projectedMonthlyPaisa: number;
  deltaMonthlyPaisa: number;
  isDowngrade: boolean;
  modulesGained: string[];
  modulesRemoved: string[];
  dataRetained: boolean;
  dataRetentionNotice: string;
}

interface ShadowCompareView {
  matched: boolean;
  discrepancyCount: number;
  legacyPlan: string;
  canonicalPlan: string;
  grandfathered: boolean;
  onlyInLegacy: string[];
  onlyInCanonical: string[];
}

function formatPkrFromPaisa(paisa: number): string {
  const whole = Math.round((paisa || 0) / 100);
  return `Rs ${whole.toLocaleString('en-PK')}`;
}

export function UnifiedBillingEntitlementsPanel({
  mode = 'TENANT',
  onEntitlementsUpdated,
}: {
  mode?: 'TENANT' | 'SUPER_ADMIN' | 'RESTAURANT_ADMIN';
  onEntitlementsUpdated?: () => void;
}) {
  const isSuperAdmin = mode === 'SUPER_ADMIN';
  const [loading, setLoading] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [plans, setPlans] = useState<PlanVersionView[]>([]);
  const [addons, setAddons] = useState<AddonVersionView[]>([]);
  const [entitlements, setEntitlements] = useState<ResolvedEntitlementsView | null>(null);
  const [shadowCompare, setShadowCompare] = useState<ShadowCompareView | null>(null);

  const [preview, setPreview] = useState<SubscriptionPreviewView | null>(null);
  const [planConsent, setPlanConsent] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Add-on explicit price & consent modal state
  const [pendingAddon, setPendingAddon] = useState<AddonVersionView | null>(null);
  const [addonConsent, setAddonConsent] = useState(false);

  // Super Admin Plan Version Editor state
  const [editPlanId, setEditPlanId] = useState<CanonicalPlanId>('starter');
  const [editMonthlyPkr, setEditMonthlyPkr] = useState('6000');
  const [editExtraBranchPkr, setEditExtraBranchPkr] = useState('10000');
  const [editFranchiseOutletPkr, setEditFranchiseOutletPkr] = useState('10000');
  const [editFranchiseHqPkr, setEditFranchiseHqPkr] = useState('15000');
  const [editTrialDays, setEditTrialDays] = useState('3');
  const [editNotes, setEditNotes] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    setForbidden(false);
    try {
      const [catRes, entRes] = await Promise.all([
        fetch('/api/v1/billing-entitlements/catalog', { credentials: 'include' }),
        fetch('/api/v1/billing-entitlements/entitlements', { credentials: 'include' }),
      ]);
      if (catRes.status === 403 || entRes.status === 403) {
        setForbidden(true);
        return;
      }
      const catJson = await catRes.json();
      const entJson = await entRes.json();
      if (!catRes.ok || !catJson.ok) {
        setError(catJson.error || 'Unable to load subscription catalog.');
        return;
      }
      if (!entRes.ok || !entJson.ok) {
        setError(entJson.error || 'Unable to load active entitlements.');
        return;
      }
      const activePlans: PlanVersionView[] = catJson.activePlanVersions || [];
      setPlans(activePlans);
      setAddons(catJson.activeAddonVersions || []);
      setEntitlements(entJson.entitlements || null);

      const firstPlan = activePlans.find((p) => p.planId === editPlanId) || activePlans[0];
      if (firstPlan) {
        setEditMonthlyPkr(String(Math.round(firstPlan.monthlyPaisa / 100)));
        setEditExtraBranchPkr(String(Math.round(firstPlan.extraBranchPaisa / 100)));
        setEditFranchiseOutletPkr(String(Math.round(firstPlan.franchiseOutletPaisa / 100)));
        setEditFranchiseHqPkr(String(Math.round(firstPlan.franchiseHqAddonPaisa / 100)));
        setEditTrialDays(String(firstPlan.trialDays));
      }

      if (isSuperAdmin) {
        const cmpRes = await fetch('/api/v1/billing-entitlements/entitlements/shadow-compare', {
          credentials: 'include',
        });
        if (cmpRes.ok) {
          const cmpJson = await cmpRes.json();
          if (cmpJson.ok) setShadowCompare(cmpJson.comparison);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error loading billing entitlements.');
    } finally {
      setLoading(false);
    }
  }, [editPlanId, isSuperAdmin]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handlePreviewPlan = async (targetPlanId: CanonicalPlanId) => {
    setBusyAction(`preview-${targetPlanId}`);
    setError(null);
    setNotice(null);
    setPlanConsent(false);
    try {
      const res = await fetch('/api/v1/billing-entitlements/subscription/preview', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPlanId }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error || 'Could not calculate subscription preview.');
        return;
      }
      setPreview(json.preview);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview request failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmPlanChange = async () => {
    if (!preview || !entitlements || !planConsent) return;
    setBusyAction('apply-plan');
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/v1/billing-entitlements/subscription/change', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetPlanId: preview.targetPlanId,
          expectedRevision: entitlements.revision,
          idempotencyKey: `plan-${preview.targetPlanId}-rev-${entitlements.revision}-${Date.now()}`,
          consentAccepted: true,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error || 'Subscription change failed.');
        return;
      }
      setPreview(null);
      setPlanConsent(false);
      setNotice(`Subscription updated to ${preview.targetPlanId.toUpperCase()}. Historical data retained.`);
      await loadAll();
      onEntitlementsUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update subscription.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleActivateAddon = async () => {
    if (!pendingAddon || !addonConsent || !entitlements) return;
    setBusyAction(`addon-${pendingAddon.addonCode}`);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/v1/billing-entitlements/subscription/addons/activate', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          addonCode: pendingAddon.addonCode,
          quantity: 1,
          expectedRevision: entitlements.revision,
          idempotencyKey: `addon-${pendingAddon.addonCode}-rev-${entitlements.revision}-${Date.now()}`,
          consentAccepted: true,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error || 'Could not activate add-on.');
        return;
      }
      setNotice(
        `${pendingAddon.name} activated at ${formatPkrFromPaisa(pendingAddon.monthlyPaisa)}/month.`
      );
      setPendingAddon(null);
      setAddonConsent(false);
      await loadAll();
      onEntitlementsUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Add-on activation failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleStartModuleTrial = async (moduleCode: string) => {
    setBusyAction(`trial-${moduleCode}`);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/v1/billing-entitlements/trials/start', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          grantType: 'MODULE_TRIAL',
          targetCode: moduleCode,
          durationDays: 3,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error || 'Could not start module trial.');
        return;
      }
      setNotice(`3-day trial started for ${moduleCode}. No automatic charge at expiry.`);
      await loadAll();
      onEntitlementsUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Trial request failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePublishPlanVersion = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('publish-version');
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/v1/billing-entitlements/catalog/plan-versions', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planId: editPlanId,
          monthlyPaisa: Math.round(Number(editMonthlyPkr) * 100),
          extraBranchPaisa: Math.round(Number(editExtraBranchPkr) * 100),
          franchiseOutletPaisa: Math.round(Number(editFranchiseOutletPkr) * 100),
          franchiseHqAddonPaisa: Math.round(Number(editFranchiseHqPkr) * 100),
          trialDays: Math.round(Number(editTrialDays)),
          notes: editNotes.trim() || 'Super Admin published updated rate version',
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error || 'Failed to publish plan version.');
        return;
      }
      setNotice(
        `Published ${editPlanId.toUpperCase()} version ${json.planVersion.versionNumber}. Existing tenant contracts retain their locked rate snapshots.`
      );
      setEditNotes('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Publish request failed.');
    } finally {
      setBusyAction(null);
    }
  };

  if (forbidden) {
    return (
      <div className="rounded-2xl border border-amber-700/50 bg-amber-950/30 p-6 text-sm text-amber-200">
        <div className="flex items-center gap-2 font-semibold">
          <Lock className="h-4 w-4" />
          Access Restricted
        </div>
        <p className="mt-1 text-xs text-amber-300/90">
          Your account role does not have permission to view subscription billing controls.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Status & Refresh Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#101820] bg-[#101820] p-5 text-white">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#C8F546]">
            <CreditCard className="h-4 w-4" />
            Subscription, Plans & Entitlements
          </div>
          <h3 className="mt-1 text-lg font-bold">
            Active Subscription & Add-On Management
          </h3>
          <p className="mt-0.5 text-xs text-slate-400">
            Versioned monthly pricing in PKR with immutable contract snapshots, explicit consent for add-ons, and zero data loss on plan changes.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-700/60 bg-rose-950/60 px-4 py-3 text-xs text-rose-200">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="ml-auto shrink-0 rounded-lg bg-[#C8F546] px-3 py-1 font-bold text-[#101820]"
          >
            Retry
          </button>
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-700/60 bg-emerald-950/60 px-4 py-3 text-xs text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Active Subscription & Trial Status Strip */}
      {entitlements && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-semibold uppercase text-slate-500">Current Plan</div>
            <div className="mt-1 text-xl font-bold text-slate-900">
              {entitlements.planId.toUpperCase()}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Version {entitlements.planVersionNumber}
              {entitlements.grandfathered ? ' · Rate Protected' : ''}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-semibold uppercase text-slate-500">Monthly Total</div>
            <div className="mt-1 text-xl font-bold text-slate-900">
              {formatPkrFromPaisa(entitlements.billingSummary.totalMonthlyPaisa)}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Base {formatPkrFromPaisa(entitlements.billingSummary.planMonthlyPaisa)} + Add-ons{' '}
              {formatPkrFromPaisa(
                entitlements.billingSummary.addonsMonthlyPaisa +
                  entitlements.billingSummary.franchiseHqMonthlyPaisa
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-semibold uppercase text-slate-500">Status & Trial</div>
            <div className="mt-1 flex items-center gap-1.5 text-lg font-bold text-slate-900">
              <Clock className="h-4 w-4 text-emerald-600" />
              {entitlements.subscriptionStatus}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              {entitlements.trialActive && entitlements.trialEndsAt
                ? `Trial ends ${new Date(entitlements.trialEndsAt).toLocaleDateString()}`
                : `${entitlements.activeTrials.length} active module trial(s)`}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-semibold uppercase text-slate-500">Active Entitlements</div>
            <div className="mt-1 text-xl font-bold text-slate-900">
              {entitlements.enabledModuleCodes.length} Modules
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Includes {entitlements.billingSummary.includedBranches} branch(es)
            </div>
          </div>
        </div>
      )}

      {/* Effective Entitlements (Tenant sees effective enabled entitlements only) */}
      {entitlements && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              Effective Active Entitlements
            </h4>
            <span className="text-xs text-slate-500">Revision #{entitlements.revision}</span>
          </div>
          {entitlements.modules.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500">No active modules resolved for this workspace.</p>
          ) : (
            <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2 lg:grid-cols-3">
              {entitlements.modules.map((mod) => (
                <div
                  key={mod.moduleCode}
                  className="rounded-xl border border-slate-200 bg-slate-50 p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">{mod.name}</span>
                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                      {mod.source.replace(/_/g, ' ')}
                    </span>
                  </div>
                  {mod.trialEndsAt && (
                    <div className="mt-1 text-[11px] text-amber-700">
                      Trial expires {new Date(mod.trialEndsAt).toLocaleString()}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Subscription Plan Comparison */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Sparkles className="h-4 w-4 text-indigo-600" />
          Subscription Plans (PKR / Month)
        </div>
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
          {plans.map((plan) => {
            const isCurrent = entitlements?.planId === plan.planId;
            return (
              <div
                key={plan.id}
                className={`flex flex-col justify-between rounded-xl border p-4 ${
                  isCurrent ? 'border-emerald-500 bg-emerald-50/40' : 'border-slate-200 bg-white'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-base font-bold text-slate-900">{plan.name}</span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                      {plan.trialDays}-day trial
                    </span>
                  </div>
                  <div className="mt-2 text-2xl font-extrabold text-slate-900">
                    {formatPkrFromPaisa(plan.monthlyPaisa)}
                    <span className="text-xs font-normal text-slate-500">/mo</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">{plan.tagline}</p>
                  <div className="mt-3 space-y-1 text-[11px] text-slate-600">
                    <div>Extra branch: {formatPkrFromPaisa(plan.extraBranchPaisa)}/mo</div>
                    <div>Franchise outlet: {formatPkrFromPaisa(plan.franchiseOutletPaisa)}/mo</div>
                    <div>Franchise HQ add-on: {formatPkrFromPaisa(plan.franchiseHqAddonPaisa)}/mo</div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isCurrent || busyAction !== null}
                  onClick={() => void handlePreviewPlan(plan.planId)}
                  className="mt-4 w-full rounded-xl bg-[#101820] px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {isCurrent
                    ? 'Current Plan'
                    : busyAction === `preview-${plan.planId}`
                    ? 'Calculating...'
                    : `Preview ${plan.name}`}
                </button>
              </div>
            );
          })}
        </div>

        {/* Plan Change Preview & Explicit Consent Box */}
        {preview && (
          <div className="mt-4 rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-xs text-slate-800">
            <div className="font-bold text-indigo-950">
              Plan Change Preview: {preview.currentPlanId.toUpperCase()} → {preview.targetPlanId.toUpperCase()}
            </div>
            <div className="mt-1">
              Projected Monthly Rate: <strong>{formatPkrFromPaisa(preview.projectedMonthlyPaisa)}/mo</strong> (
              {preview.deltaMonthlyPaisa >= 0 ? '+' : ''}
              {formatPkrFromPaisa(preview.deltaMonthlyPaisa)})
            </div>
            <p className="mt-1 text-slate-600">{preview.dataRetentionNotice}</p>
            <label className="mt-3 flex items-center gap-2 font-medium text-slate-800">
              <input
                type="checkbox"
                checked={planConsent}
                onChange={(e) => setPlanConsent(e.target.checked)}
              />
              I confirm this monthly rate and consent to updating the subscription plan.
            </label>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                disabled={!planConsent || busyAction !== null}
                onClick={() => void handleConfirmPlanChange()}
                className="rounded-lg bg-emerald-600 px-3.5 py-1.5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-45"
              >
                Confirm Plan Change
              </button>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 font-semibold text-slate-700"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Composable Add-Ons with Explicit Price & Consent */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Layers className="h-4 w-4 text-emerald-600" />
          Composable Add-Ons & Module Trials
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
          {addons.map((addon) => {
            const alreadyEntitled =
              addon.moduleCode && entitlements?.enabledModuleCodes.includes(addon.moduleCode);
            return (
              <div
                key={addon.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 p-3.5"
              >
                <div>
                  <div className="text-xs font-bold text-slate-900">{addon.name}</div>
                  <div className="mt-1 text-sm font-extrabold text-slate-900">
                    {formatPkrFromPaisa(addon.monthlyPaisa)}
                    <span className="text-xs font-normal text-slate-500">/mo</span>
                  </div>
                </div>
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    disabled={Boolean(alreadyEntitled) || busyAction !== null}
                    onClick={() => {
                      setPendingAddon(addon);
                      setAddonConsent(false);
                    }}
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#101820] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 disabled:opacity-45"
                  >
                    <PlusCircle className="h-3.5 w-3.5" />
                    {alreadyEntitled ? 'Active' : 'Activate'}
                  </button>
                  {addon.moduleCode && !alreadyEntitled && (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleStartModuleTrial(addon.moduleCode!)}
                      className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45"
                    >
                      3-Day Trial
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {pendingAddon && (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-slate-800">
            <div className="font-bold text-emerald-950">
              Confirm Add-On Activation: {pendingAddon.name}
            </div>
            <p className="mt-1">
              Monthly price: <strong>{formatPkrFromPaisa(pendingAddon.monthlyPaisa)}/month</strong> (billed once per cycle; duplicate activation is prevented automatically).
            </p>
            <label className="mt-2.5 flex items-center gap-2 font-medium">
              <input
                type="checkbox"
                checked={addonConsent}
                onChange={(e) => setAddonConsent(e.target.checked)}
              />
              I approve adding {pendingAddon.name} at {formatPkrFromPaisa(pendingAddon.monthlyPaisa)}/month.
            </label>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                disabled={!addonConsent || busyAction !== null}
                onClick={() => void handleActivateAddon()}
                className="rounded-lg bg-emerald-600 px-3.5 py-1.5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-45"
              >
                Confirm Activation
              </button>
              <button
                type="button"
                onClick={() => setPendingAddon(null)}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 font-semibold text-slate-700"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Super Admin Plan Version Editor & Shadow Reconciliation */}
      {isSuperAdmin && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <h4 className="text-sm font-bold text-slate-900">
            Super Admin: Publish New Plan Version (Future Rates)
          </h4>
          <p className="mt-0.5 text-xs text-slate-500">
            Publishing creates a new immutable version for future subscriptions. Existing tenant contracts retain their locked price snapshots.
          </p>
          <form onSubmit={handlePublishPlanVersion} className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
            <label className="text-xs font-medium text-slate-700">
              Plan Tier
              <select
                value={editPlanId}
                onChange={(e) => setEditPlanId(e.target.value as CanonicalPlanId)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              >
                <option value="starter">Starter</option>
                <option value="growth">Growth</option>
                <option value="pro">Pro</option>
              </select>
            </label>
            <label className="text-xs font-medium text-slate-700">
              Base Monthly Rate (PKR)
              <input
                type="number"
                min={0}
                value={editMonthlyPkr}
                onChange={(e) => setEditMonthlyPkr(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </label>
            <label className="text-xs font-medium text-slate-700">
              Trial Days
              <input
                type="number"
                min={0}
                value={editTrialDays}
                onChange={(e) => setEditTrialDays(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </label>
            <label className="text-xs font-medium text-slate-700">
              Extra Branch (PKR/mo)
              <input
                type="number"
                min={0}
                value={editExtraBranchPkr}
                onChange={(e) => setEditExtraBranchPkr(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </label>
            <label className="text-xs font-medium text-slate-700">
              Franchise Outlet (PKR/mo)
              <input
                type="number"
                min={0}
                value={editFranchiseOutletPkr}
                onChange={(e) => setEditFranchiseOutletPkr(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </label>
            <label className="text-xs font-medium text-slate-700">
              Franchise HQ Add-On (PKR/mo)
              <input
                type="number"
                min={0}
                value={editFranchiseHqPkr}
                onChange={(e) => setEditFranchiseHqPkr(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </label>
            <div className="md:col-span-3 flex flex-wrap items-center gap-3">
              <input
                type="text"
                placeholder="Version release note (optional)"
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
              <button
                type="submit"
                disabled={busyAction !== null}
                className="rounded-xl bg-[#101820] px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-45"
              >
                {busyAction === 'publish-version' ? 'Publishing...' : 'Publish New Version'}
              </button>
            </div>
          </form>

          {shadowCompare && (
            <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
              <div className="font-bold text-slate-900">
                Legacy vs Canonical Entitlement Shadow Check:{' '}
                <span className={shadowCompare.matched ? 'text-emerald-700' : 'text-amber-700'}>
                  {shadowCompare.matched ? 'MATCHED (0 Discrepancies)' : `${shadowCompare.discrepancyCount} Discrepancy(ies)`}
                </span>
              </div>
              <div className="mt-1">
                Legacy Plan: <strong>{shadowCompare.legacyPlan}</strong> · Canonical Plan:{' '}
                <strong>{shadowCompare.canonicalPlan}</strong>
                {shadowCompare.grandfathered ? ' · Grandfathered active' : ''}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
