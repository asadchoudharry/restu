import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileSearch,
  History,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Tag,
  WifiOff,
  XCircle,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';
import {
  fetchAndActivateOfflineBundle,
  readOfflineBundleState,
  reconcileOfflinePriceSnapshots,
} from '../utils/offlinePricingBundle.ts';

type PricingChannel =
  | 'ALL'
  | 'DINE_IN'
  | 'TAKEAWAY'
  | 'DELIVERY'
  | 'ONLINE_DIRECT'
  | 'AGGREGATOR'
  | 'FOODPANDA'
  | 'VIP_LOUNGE';

type PricingScopeType = 'HQ' | 'FRANCHISE' | 'BRANCH';
type PricingOverrideMode = 'INHERIT' | 'OVERRIDE' | 'PERCENT_ADJUST' | 'ABSOLUTE_ADJUST';

interface UnifiedPolicy {
  currencyCode: string;
  taxMode: 'TAX_EXCLUSIVE' | 'TAX_INCLUSIVE';
  defaultTaxRateBps: number;
  serviceChargeBps: number;
  serviceChargeChannels: PricingChannel[];
  roundingRule: 'NONE' | 'NEAREST_100' | 'NEAREST_500' | 'NEAREST_1000' | 'UP_100' | 'DOWN_100';
  defaultGuardrails: {
    minAdjustBps: number;
    maxAdjustBps: number;
    minPricePaisa?: number;
    maxPricePaisa?: number;
    allowOutOfBandWithApproval: boolean;
  };
  offlineBundleTtlMinutes: number;
}

interface UnifiedRule {
  id: string;
  scopeType: PricingScopeType;
  scopeId: string;
  channel: PricingChannel;
  targetType: 'ITEM' | 'VARIANT' | 'MODIFIER' | 'COMBO';
  targetId: string;
  overrideMode: PricingOverrideMode;
  overridePricePaisa?: number;
  adjustBps?: number;
  adjustPaisa?: number;
  effectiveFrom: string;
  effectiveTo?: string;
  priority: number;
  status: 'ACTIVE' | 'PENDING_APPROVAL' | 'REJECTED' | 'EXPIRED';
  outOfBandReason?: string;
  requestedBy: string;
  approvedBy?: string;
  rejectionReason?: string;
  notes?: string;
  updatedAt: string;
}

interface UnifiedPromotion {
  id: string;
  name: string;
  code?: string;
  scopeType: PricingScopeType;
  scopeId: string;
  channel: PricingChannel;
  level: 'ITEM' | 'ORDER';
  stackingMode: 'EXCLUSIVE' | 'STACKABLE';
  discountType: 'PERCENT_BPS' | 'FIXED_PAISA';
  discountValue: number;
  minOrderSubtotalPaisa?: number;
  effectiveFrom: string;
  effectiveTo?: string;
  priority: number;
  active: boolean;
}

interface TerminalAck {
  branchId: string;
  terminalId: string;
  bundleVersion: number;
  bundleChecksumSha256: string;
  status: string;
  expiresAt: string;
  updatedAt: string;
}

interface AuditEntry {
  id: string;
  actorName: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  scopeId?: string;
  reason?: string;
  createdAt: string;
}

interface UnifiedOverviewResponse {
  ok: true;
  version: number;
  policy: UnifiedPolicy;
  actorScope: {
    role: string;
    isHq: boolean;
    activeBranchId?: string;
    allowedBranchIds: string[];
    franchiseId?: string;
    branchSessionVersion: number;
  };
  kpis: {
    activeRulesCount: number;
    pendingApprovalCount: number;
    promotionsCount: number;
    snapshotsCount: number;
    auditEntriesCount: number;
    terminalAcksCount: number;
  };
  rules: UnifiedRule[];
  promotions: UnifiedPromotion[];
  terminalBundleAcks: TerminalAck[];
}

interface PriceTraceStep {
  stage: string;
  ruleId?: string;
  channel?: string;
  overrideMode?: string;
  inputPricePaisa: number;
  outputPricePaisa: number;
  note: string;
}

interface PreviewResponse {
  ok: true;
  resolved: {
    menuItemId: string;
    channel: string;
    legacyBasePricePaisa: number;
    resolvedBasePricePaisa: number;
    modifiersTotalPaisa: number;
    unitPricePaisa: number;
    appliedRuleIds: string[];
    resolutionTrace: PriceTraceStep[];
  };
}

const CHANNELS: PricingChannel[] = [
  'ALL',
  'DINE_IN',
  'TAKEAWAY',
  'DELIVERY',
  'ONLINE_DIRECT',
  'AGGREGATOR',
  'FOODPANDA',
  'VIP_LOUNGE',
];

export const UnifiedFranchisePricingPanel: React.FC<{ ctx: SystemContextPayload }> = ({ ctx }) => {
  const [section, setSection] = useState<'RULES' | 'APPROVALS' | 'PROMOS' | 'PREVIEW' | 'OFFLINE_AUDIT'>('RULES');
  const [overview, setOverview] = useState<UnifiedOverviewResponse | null>(null);
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorState, setErrorState] = useState<{ status?: number; message: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  // Rule form state
  const [ruleScopeType, setRuleScopeType] = useState<PricingScopeType>('HQ');
  const [ruleScopeId, setRuleScopeId] = useState('HQ');
  const [ruleChannel, setRuleChannel] = useState<PricingChannel>('ALL');
  const [ruleTargetId, setRuleTargetId] = useState(ctx.catalog[0]?.id || '');
  const [ruleMode, setRuleMode] = useState<PricingOverrideMode>('OVERRIDE');
  const [ruleValue, setRuleValue] = useState('');
  const [ruleEffectiveFrom, setRuleEffectiveFrom] = useState('');
  const [ruleEffectiveTo, setRuleEffectiveTo] = useState('');
  const [ruleNotes, setRuleNotes] = useState('');

  // Promo form state
  const [promoName, setPromoName] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [promoLevel, setPromoLevel] = useState<'ITEM' | 'ORDER'>('ORDER');
  const [promoStacking, setPromoStacking] = useState<'EXCLUSIVE' | 'STACKABLE'>('EXCLUSIVE');
  const [promoChannel, setPromoChannel] = useState<PricingChannel>('ALL');
  const [promoDiscountType, setPromoDiscountType] = useState<'PERCENT_BPS' | 'FIXED_PAISA'>('PERCENT_BPS');
  const [promoDiscountValue, setPromoDiscountValue] = useState('10');

  // Preview state
  const [previewItemId, setPreviewItemId] = useState(ctx.catalog[0]?.id || '');
  const [previewChannel, setPreviewChannel] = useState<PricingChannel>('DINE_IN');
  const [previewBranchId, setPreviewBranchId] = useState('');
  const [previewResult, setPreviewResult] = useState<PreviewResponse['resolved'] | null>(null);

  // Offline bundle status
  const [offlineStatus, setOfflineStatus] = useState(() => readOfflineBundleState());

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorState(null);
    try {
      const res = await fetch('/api/v1/unified-pricing/overview');
      if (res.status === 403) {
        setErrorState({ status: 403, message: 'You do not have permission to view pricing rules for this branch.' });
        setOverview(null);
        return;
      }
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setErrorState({ status: res.status, message: body.message || `Failed to load pricing overview (HTTP ${res.status}).` });
        return;
      }
      const data = (await res.json()) as UnifiedOverviewResponse;
      setOverview(data);

      if (!data.actorScope.isHq) {
        setRuleScopeType('BRANCH');
        setRuleScopeId(data.actorScope.activeBranchId || data.actorScope.allowedBranchIds[0] || '');
      }
      if (!previewBranchId && data.actorScope.activeBranchId) {
        setPreviewBranchId(data.actorScope.activeBranchId);
      }

      const auditRes = await fetch('/api/v1/unified-pricing/audit?limit=50');
      if (auditRes.ok) {
        const auditJson = (await auditRes.json()) as { entries?: AuditEntry[] };
        setAuditEntries(auditJson.entries || []);
      }
    } catch (err) {
      setErrorState({
        message: err instanceof Error ? err.message : 'Unable to reach the pricing service.',
      });
    } finally {
      setLoading(false);
    }
  }, [previewBranchId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const isHq = overview?.actorScope.isHq ?? false;
  const sessionHeaders = (): Record<string, string> => {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (overview?.actorScope.branchSessionVersion) {
      h['x-branch-session-version'] = String(overview.actorScope.branchSessionVersion);
    }
    if (overview?.actorScope.activeBranchId) {
      h['x-active-branch-id'] = overview.actorScope.activeBranchId;
    }
    return h;
  };

  const handleSubmitRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleTargetId) return;
    setSubmitting(true);
    setBanner(null);
    try {
      const selectedItem = ctx.catalog.find((c) => c.id === ruleTargetId);
      const numericVal = Number(ruleValue);
      const payload: Record<string, unknown> = {
        scopeType: isHq ? ruleScopeType : 'BRANCH',
        scopeId: isHq ? (ruleScopeType === 'HQ' ? 'HQ' : ruleScopeId.trim()) : overview?.actorScope.activeBranchId,
        channel: ruleChannel,
        targetType: 'ITEM',
        targetId: ruleTargetId,
        overrideMode: ruleMode,
        referenceBasePricePaisa: selectedItem?.pricePaisa,
        effectiveFrom: ruleEffectiveFrom ? new Date(ruleEffectiveFrom).toISOString() : undefined,
        effectiveTo: ruleEffectiveTo ? new Date(ruleEffectiveTo).toISOString() : undefined,
        notes: ruleNotes.trim() || undefined,
      };
      if (ruleMode === 'OVERRIDE') payload.overridePricePaisa = Math.round(numericVal * 100);
      else if (ruleMode === 'PERCENT_ADJUST') payload.adjustBps = Math.round(numericVal * 100);
      else if (ruleMode === 'ABSOLUTE_ADJUST') payload.adjustPaisa = Math.round(numericVal * 100);

      const res = await fetch('/api/v1/unified-pricing/rules', {
        method: 'POST',
        headers: sessionHeaders(),
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({ kind: 'err', text: json.message || `Could not save rule (HTTP ${res.status}).` });
        return;
      }
      if (json.requiresApproval) {
        setBanner({
          kind: 'warn',
          text: `Override submitted for Head Office approval: ${json.rule?.outOfBandReason || 'Outside branch guardrail band.'}`,
        });
      } else {
        setBanner({ kind: 'ok', text: 'Pricing rule saved and activated.' });
      }
      setRuleValue('');
      setRuleNotes('');
      await loadData();
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Network error saving rule.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleReviewApproval = async (ruleId: string, decision: 'APPROVE' | 'REJECT') => {
    setSubmitting(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/v1/unified-pricing/rules/${encodeURIComponent(ruleId)}/review`, {
        method: 'POST',
        headers: sessionHeaders(),
        body: JSON.stringify({
          decision,
          reason: decision === 'APPROVE' ? 'Approved by Head Office' : 'Outside pricing policy',
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({ kind: 'err', text: json.message || 'Could not process approval decision.' });
        return;
      }
      setBanner({
        kind: 'ok',
        text: decision === 'APPROVE' ? 'Override approved and activated.' : 'Override rejected.',
      });
      await loadData();
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Network error.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreatePromo = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setBanner(null);
    try {
      const valNum = Number(promoDiscountValue);
      const res = await fetch('/api/v1/unified-pricing/promotions', {
        method: 'POST',
        headers: sessionHeaders(),
        body: JSON.stringify({
          name: promoName.trim(),
          code: promoCode.trim() || undefined,
          scopeType: isHq ? 'HQ' : 'BRANCH',
          scopeId: isHq ? 'HQ' : overview?.actorScope.activeBranchId,
          channel: promoChannel,
          level: promoLevel,
          stackingMode: promoStacking,
          discountType: promoDiscountType,
          discountValue:
            promoDiscountType === 'PERCENT_BPS' ? Math.round(valNum * 100) : Math.round(valNum * 100),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({ kind: 'err', text: json.message || 'Could not create promotion.' });
        return;
      }
      setBanner({ kind: 'ok', text: `Promotion "${promoName.trim()}" saved.` });
      setPromoName('');
      setPromoCode('');
      await loadData();
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Network error.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handlePreviewPrice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!previewItemId) return;
    setSubmitting(true);
    setBanner(null);
    try {
      const res = await fetch('/api/v1/unified-pricing/resolve-item', {
        method: 'POST',
        headers: sessionHeaders(),
        body: JSON.stringify({
          menuItemId: previewItemId,
          channel: previewChannel,
          branchId: isHq ? previewBranchId.trim() || undefined : overview?.actorScope.activeBranchId,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({ kind: 'err', text: json.message || 'Could not resolve price preview.' });
        return;
      }
      setPreviewResult((json as PreviewResponse).resolved);
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Network error.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSyncOfflineBundle = async () => {
    const branchId = overview?.actorScope.activeBranchId || previewBranchId.trim() || 'MAIN';
    setSubmitting(true);
    setBanner(null);
    try {
      const result = await fetchAndActivateOfflineBundle({
        branchId,
        franchiseId: overview?.actorScope.franchiseId,
      });
      setOfflineStatus(readOfflineBundleState());
      const recon = await reconcileOfflinePriceSnapshots();
      if (result.ok) {
        setBanner({
          kind: 'ok',
          text: `Offline price bundle v${result.activeBundle?.bundleVersion} verified and activated for branch ${branchId}. Reconciled ${recon.reconciled} queued snapshot(s).`,
        });
      } else {
        setBanner({
          kind: 'warn',
          text: `Bundle check returned ${result.status} (${result.reason || 'verification issue'}). Last-known-good pricing preserved.`,
        });
      }
      await loadData();
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Offline bundle sync failed.' });
    } finally {
      setSubmitting(false);
    }
  };

  if (loading && !overview) {
    return (
      <div className="rounded-2xl bg-white border border-slate-200 p-8 text-center text-sm text-slate-600">
        <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-slate-500" />
        Loading unified pricing configuration...
      </div>
    );
  }

  if (errorState) {
    return (
      <div className="rounded-2xl bg-rose-50 border border-rose-200 p-6 space-y-3" role="alert">
        <div className="flex items-center gap-2 text-rose-800 font-bold text-sm">
          <AlertTriangle className="w-4 h-4" />
          {errorState.status === 403 ? 'Access Restricted' : 'Unable to Load Pricing Configuration'}
        </div>
        <p className="text-xs text-rose-700">{errorState.message}</p>
        <button
          type="button"
          onClick={() => void loadData()}
          className="px-3.5 py-2 rounded-lg bg-rose-700 text-white text-xs font-bold hover:bg-rose-800 cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  const pendingRules = (overview?.rules || []).filter((r) => r.status === 'PENDING_APPROVAL');
  const activeTaxPct = ((overview?.policy.defaultTaxRateBps ?? 0) / 100).toFixed(2);

  return (
    <div className="space-y-4">
      {/* Scope & Policy Summary Bar */}
      <div className="rounded-2xl bg-white border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-sm font-extrabold text-slate-900">
            Unified Franchise &amp; Branch Pricing
          </div>
          <div className="text-xs text-slate-600 mt-0.5">
            Scope: <strong>{isHq ? 'Head Office (All Branches)' : `Branch (${overview?.actorScope.activeBranchId || 'Assigned'})`}</strong>
            {' · '}Currency: <strong>{overview?.policy.currencyCode || 'PKR'}</strong>
            {' · '}Tax:{' '}
            <strong>
              {(overview?.policy.defaultTaxRateBps ?? 0) === 0
                ? '0% (No fiscal plugin configured)'
                : `${activeTaxPct}% (${overview?.policy.taxMode === 'TAX_INCLUSIVE' ? 'Inclusive' : 'Exclusive'})`}
            </strong>
            {' · '}Guardrail Band:{' '}
            <strong>
              {((overview?.policy.defaultGuardrails.minAdjustBps ?? -1500) / 100).toFixed(0)}% to +
              {((overview?.policy.defaultGuardrails.maxAdjustBps ?? 1500) / 100).toFixed(0)}%
            </strong>
          </div>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadData()}
          className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {banner && (
        <div
          role="status"
          className={`rounded-xl px-4 py-3 text-xs font-semibold border ${
            banner.kind === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : banner.kind === 'warn'
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Inner Navigation Tabs */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Unified Pricing Sections">
        {[
          { id: 'RULES', label: `Price Book & Overrides (${overview?.kpis.activeRulesCount ?? 0})`, icon: Sliders },
          { id: 'APPROVALS', label: `Approval Inbox (${pendingRules.length})`, icon: ShieldCheck },
          { id: 'PROMOS', label: `Promotions (${overview?.kpis.promotionsCount ?? 0})`, icon: Tag },
          { id: 'PREVIEW', label: 'Price Preview & Source', icon: FileSearch },
          { id: 'OFFLINE_AUDIT', label: 'Offline Bundles & Audit', icon: History },
        ].map((t) => {
          const Icon = t.icon;
          const active = section === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSection(t.id as typeof section)}
              className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 border cursor-pointer transition ${
                active
                  ? 'bg-indigo-700 text-white border-indigo-700'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {/* SECTION 1: PRICE BOOK & OVERRIDES */}
      {section === 'RULES' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form onSubmit={handleSubmitRule} className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">
              {isHq ? 'Create Master or Branch Price Rule' : 'Submit Branch Price Override'}
            </h3>

            {isHq && (
              <div className="grid grid-cols-2 gap-2">
                <label className="text-[11px] font-bold text-slate-600">
                  Scope
                  <select
                    value={ruleScopeType}
                    onChange={(e) => {
                      const next = e.target.value as PricingScopeType;
                      setRuleScopeType(next);
                      setRuleScopeId(next === 'HQ' ? 'HQ' : '');
                    }}
                    className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                  >
                    <option value="HQ">Head Office Master</option>
                    <option value="FRANCHISE">Franchise Group</option>
                    <option value="BRANCH">Specific Branch</option>
                  </select>
                </label>
                <label className="text-[11px] font-bold text-slate-600">
                  Scope ID
                  <input
                    disabled={ruleScopeType === 'HQ'}
                    value={ruleScopeId}
                    onChange={(e) => setRuleScopeId(e.target.value)}
                    placeholder="Branch or Franchise ID"
                    className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs disabled:bg-slate-100"
                  />
                </label>
              </div>
            )}

            <label className="block text-[11px] font-bold text-slate-600">
              Menu Item
              <select
                required
                value={ruleTargetId}
                onChange={(e) => setRuleTargetId(e.target.value)}
                className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              >
                {ctx.catalog.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} ({formatPKR(item.pricePaisa)})
                  </option>
                ))}
              </select>
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="text-[11px] font-bold text-slate-600">
                Channel
                <select
                  value={ruleChannel}
                  onChange={(e) => setRuleChannel(e.target.value as PricingChannel)}
                  className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                >
                  {CHANNELS.map((c) => (
                    <option key={c} value={c}>
                      {c.replace('_', ' ')}
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-[11px] font-bold text-slate-600">
                Rule Type
                <select
                  value={ruleMode}
                  onChange={(e) => setRuleMode(e.target.value as PricingOverrideMode)}
                  className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                >
                  <option value="OVERRIDE">Fixed Price</option>
                  <option value="PERCENT_ADJUST">Percentage (+/- %)</option>
                  <option value="ABSOLUTE_ADJUST">Fixed Delta (+/-)</option>
                  <option value="INHERIT">Inherit Parent Price</option>
                </select>
              </label>
            </div>

            {ruleMode !== 'INHERIT' && (
              <label className="block text-[11px] font-bold text-slate-600">
                {ruleMode === 'PERCENT_ADJUST' ? 'Adjustment (%)' : `Amount (${overview?.policy.currencyCode || 'PKR'})`}
                <input
                  required
                  type="number"
                  step="0.01"
                  value={ruleValue}
                  onChange={(e) => setRuleValue(e.target.value)}
                  placeholder={ruleMode === 'PERCENT_ADJUST' ? 'e.g., 10 or -5' : 'e.g., 1250'}
                  className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </label>
            )}

            <div className="grid grid-cols-2 gap-2">
              <label className="text-[11px] font-bold text-slate-600">
                Effective From (Optional)
                <input
                  type="datetime-local"
                  value={ruleEffectiveFrom}
                  onChange={(e) => setRuleEffectiveFrom(e.target.value)}
                  className="mt-1 w-full px-2 py-1.5 rounded-lg border border-slate-300 text-xs"
                />
              </label>
              <label className="text-[11px] font-bold text-slate-600">
                Effective To (Optional)
                <input
                  type="datetime-local"
                  value={ruleEffectiveTo}
                  onChange={(e) => setRuleEffectiveTo(e.target.value)}
                  className="mt-1 w-full px-2 py-1.5 rounded-lg border border-slate-300 text-xs"
                />
              </label>
            </div>

            <input
              value={ruleNotes}
              onChange={(e) => setRuleNotes(e.target.value)}
              placeholder="Business justification or notes"
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
            />

            <button
              type="submit"
              disabled={submitting || !ruleTargetId}
              className="w-full py-2.5 rounded-xl bg-indigo-700 text-white text-xs font-bold hover:bg-indigo-800 cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Saving...' : isHq ? 'Publish Pricing Rule' : 'Submit Branch Override'}
            </button>
          </form>

          <div className="lg:col-span-2 rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Active &amp; Scheduled Pricing Rules</h3>
            {(overview?.rules || []).length === 0 ? (
              <div className="text-xs text-slate-500 py-8 text-center">
                No unified pricing rules configured yet. All menu items currently resolve to standard catalog prices.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                      <th className="py-2 pr-3">Item</th>
                      <th className="py-2 pr-3">Scope</th>
                      <th className="py-2 pr-3">Channel</th>
                      <th className="py-2 pr-3">Adjustment</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(overview?.rules || []).map((r) => {
                      const itemName = ctx.catalog.find((c) => c.id === r.targetId)?.name || r.targetId;
                      return (
                        <tr key={r.id} className="border-b border-slate-100">
                          <td className="py-2.5 pr-3 font-semibold text-slate-900">{itemName}</td>
                          <td className="py-2.5 pr-3 text-slate-700">
                            {r.scopeType} ({r.scopeId})
                          </td>
                          <td className="py-2.5 pr-3 text-slate-600">{r.channel.replace('_', ' ')}</td>
                          <td className="py-2.5 pr-3 font-mono text-slate-800">
                            {r.overrideMode === 'OVERRIDE' && r.overridePricePaisa !== undefined
                              ? formatPKR(r.overridePricePaisa)
                              : r.overrideMode === 'PERCENT_ADJUST'
                                ? `${((r.adjustBps || 0) / 100).toFixed(2)}%`
                                : r.overrideMode === 'ABSOLUTE_ADJUST'
                                  ? formatPKR(r.adjustPaisa || 0)
                                  : 'Inherit'}
                          </td>
                          <td className="py-2.5">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                r.status === 'ACTIVE'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : r.status === 'PENDING_APPROVAL'
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-rose-100 text-rose-800'
                              }`}
                            >
                              {r.status.replace('_', ' ')}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SECTION 2: APPROVAL INBOX */}
      {section === 'APPROVALS' && (
        <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
          <h3 className="text-sm font-extrabold text-slate-900">Out-of-Band Override Approval Inbox</h3>
          {pendingRules.length === 0 ? (
            <div className="text-xs text-slate-500 py-8 text-center">
              No pending branch override requests awaiting Head Office approval.
            </div>
          ) : (
            <div className="space-y-3">
              {pendingRules.map((r) => {
                const itemName = ctx.catalog.find((c) => c.id === r.targetId)?.name || r.targetId;
                return (
                  <div
                    key={r.id}
                    className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="text-xs font-extrabold text-slate-900">
                        {itemName} — {r.scopeType} {r.scopeId} ({r.channel.replace('_', ' ')})
                      </div>
                      <div className="text-[11px] text-amber-900 flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" />
                        {r.outOfBandReason || 'Requires Head Office approval'}
                      </div>
                      <div className="text-[11px] text-slate-600">
                        Requested by <strong>{r.requestedBy}</strong>
                        {r.notes ? ` · "${r.notes}"` : ''}
                      </div>
                    </div>
                    {isHq ? (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void handleReviewApproval(r.id, 'APPROVE')}
                          className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold flex items-center gap-1 hover:bg-emerald-800 cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void handleReviewApproval(r.id, 'REJECT')}
                          className="px-3 py-1.5 rounded-lg bg-rose-700 text-white text-xs font-bold flex items-center gap-1 hover:bg-rose-800 cursor-pointer disabled:opacity-50"
                        >
                          <XCircle className="w-3.5 h-3.5" /> Reject
                        </button>
                      </div>
                    ) : (
                      <span className="text-[11px] font-bold text-amber-800">Awaiting Head Office Review</span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SECTION 3: PROMOTIONS */}
      {section === 'PROMOS' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form onSubmit={handleCreatePromo} className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Schedule Promotion</h3>
            <input
              required
              value={promoName}
              onChange={(e) => setPromoName(e.target.value)}
              placeholder="Promotion Name (e.g., Weekend Family 10%)"
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
            />
            <input
              value={promoCode}
              onChange={(e) => setPromoCode(e.target.value)}
              placeholder="Coupon Code (leave blank for auto-apply)"
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={promoLevel}
                onChange={(e) => setPromoLevel(e.target.value as 'ITEM' | 'ORDER')}
                className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              >
                <option value="ORDER">Order Level</option>
                <option value="ITEM">Item Level</option>
              </select>
              <select
                value={promoStacking}
                onChange={(e) => setPromoStacking(e.target.value as 'EXCLUSIVE' | 'STACKABLE')}
                className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              >
                <option value="EXCLUSIVE">Exclusive</option>
                <option value="STACKABLE">Stackable</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={promoDiscountType}
                onChange={(e) => setPromoDiscountType(e.target.value as 'PERCENT_BPS' | 'FIXED_PAISA')}
                className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              >
                <option value="PERCENT_BPS">Percentage (%)</option>
                <option value="FIXED_PAISA">Fixed Amount</option>
              </select>
              <input
                required
                type="number"
                step="0.01"
                value={promoDiscountValue}
                onChange={(e) => setPromoDiscountValue(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <select
              value={promoChannel}
              onChange={(e) => setPromoChannel(e.target.value as PricingChannel)}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
            >
              {CHANNELS.map((c) => (
                <option key={c} value={c}>
                  Channel: {c.replace('_', ' ')}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 rounded-xl bg-indigo-700 text-white text-xs font-bold hover:bg-indigo-800 cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Saving...' : 'Save Promotion'}
            </button>
          </form>

          <div className="lg:col-span-2 rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Configured Promotions</h3>
            {(overview?.promotions || []).length === 0 ? (
              <div className="text-xs text-slate-500 py-8 text-center">No unified promotions configured yet.</div>
            ) : (
              <div className="space-y-2">
                {(overview?.promotions || []).map((p) => (
                  <div
                    key={p.id}
                    className="rounded-xl border border-slate-200 p-3 flex items-center justify-between text-xs"
                  >
                    <div>
                      <div className="font-bold text-slate-900">
                        {p.name} {p.code ? <span className="font-mono text-indigo-700">({p.code})</span> : '(Auto-Applied)'}
                      </div>
                      <div className="text-[11px] text-slate-600">
                        {p.level} · {p.stackingMode} · {p.channel.replace('_', ' ')} ·{' '}
                        {p.discountType === 'PERCENT_BPS'
                          ? `${(p.discountValue / 100).toFixed(2)}% off`
                          : `${formatPKR(p.discountValue)} off`}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        p.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {p.active ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SECTION 4: PRICE PREVIEW & SOURCE EXPLANATION */}
      {section === 'PREVIEW' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <form onSubmit={handlePreviewPrice} className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Simulate Effective Price &amp; Trace Source</h3>
            <select
              value={previewItemId}
              onChange={(e) => setPreviewItemId(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
            >
              {ctx.catalog.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({formatPKR(c.pricePaisa)})
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={previewChannel}
                onChange={(e) => setPreviewChannel(e.target.value as PricingChannel)}
                className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              >
                {CHANNELS.filter((c) => c !== 'ALL').map((c) => (
                  <option key={c} value={c}>
                    {c.replace('_', ' ')}
                  </option>
                ))}
              </select>
              <input
                disabled={!isHq}
                value={previewBranchId}
                onChange={(e) => setPreviewBranchId(e.target.value)}
                placeholder="Branch ID (optional)"
                className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs disabled:bg-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={submitting || !previewItemId}
              className="w-full py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            >
              Calculate Effective Price
            </button>
          </form>

          <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Effective Price Breakdown</h3>
            {!previewResult ? (
              <div className="text-xs text-slate-500 py-8 text-center">
                Select an item and channel to inspect the exact pricing inheritance trace.
              </div>
            ) : (
              <div className="space-y-3">
                <div className="rounded-xl bg-indigo-50 border border-indigo-200 p-3 flex items-center justify-between">
                  <span className="text-xs font-bold text-indigo-900">Final Effective Unit Price</span>
                  <span className="text-lg font-black text-indigo-950">{formatPKR(previewResult.unitPricePaisa)}</span>
                </div>
                <ol className="space-y-2 text-xs">
                  {previewResult.resolutionTrace.map((step, idx) => (
                    <li key={idx} className="rounded-lg border border-slate-200 p-2.5 flex items-center justify-between">
                      <div>
                        <span className="font-bold text-slate-900">{step.stage}</span>
                        <span className="text-slate-600 ml-2">{step.note}</span>
                      </div>
                      <span className="font-mono font-bold text-slate-800">
                        {formatPKR(step.inputPricePaisa)} &rarr; {formatPKR(step.outputPricePaisa)}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SECTION 5: OFFLINE BUNDLES & AUDIT TRAIL */}
      {section === 'OFFLINE_AUDIT' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                <WifiOff className="w-4 h-4 text-indigo-700" /> Offline POS Price Bundle
              </h3>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleSyncOfflineBundle()}
                className="px-3 py-1.5 rounded-lg bg-indigo-700 text-white text-xs font-bold hover:bg-indigo-800 cursor-pointer disabled:opacity-50"
              >
                Sync &amp; Verify Bundle
              </button>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs space-y-1">
              <div>
                Local Terminal Status: <strong>{offlineStatus.lastStatus}</strong>
              </div>
              {offlineStatus.active && (
                <>
                  <div>
                    Active Bundle Version: <strong>v{offlineStatus.active.bundleVersion}</strong> ({offlineStatus.active.branchId})
                  </div>
                  <div>
                    Expires At: <strong>{new Date(offlineStatus.active.expiresAt).toLocaleString()}</strong>
                  </div>
                </>
              )}
            </div>
            <div className="text-xs font-bold text-slate-700 pt-2">Terminal Acknowledgements</div>
            {(overview?.terminalBundleAcks || []).length === 0 ? (
              <div className="text-xs text-slate-500">No terminal bundle acknowledgements recorded yet.</div>
            ) : (
              <div className="space-y-1.5">
                {(overview?.terminalBundleAcks || []).map((a) => (
                  <div key={`${a.branchId}:${a.terminalId}`} className="rounded-lg border border-slate-200 p-2.5 text-xs flex justify-between">
                    <span>
                      <strong>{a.terminalId}</strong> ({a.branchId}) · v{a.bundleVersion}
                    </span>
                    <span className="font-bold text-emerald-700">{a.status}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Pricing Audit Trail</h3>
            {auditEntries.length === 0 ? (
              <div className="text-xs text-slate-500 py-6 text-center">No pricing audit events recorded yet.</div>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {auditEntries.map((e) => (
                  <div key={e.id} className="rounded-lg border border-slate-200 p-2.5 text-xs">
                    <div className="flex justify-between">
                      <span className="font-bold text-slate-900">{e.action.replace(/_/g, ' ')}</span>
                      <span className="text-[10px] text-slate-500">{new Date(e.createdAt).toLocaleString()}</span>
                    </div>
                    <div className="text-[11px] text-slate-600 mt-0.5">
                      {e.actorName} ({e.actorRole}) · {e.entityType} {e.scopeId ? `· ${e.scopeId}` : ''}
                    </div>
                    {e.reason && <div className="text-[11px] text-slate-500 mt-0.5">{e.reason}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
