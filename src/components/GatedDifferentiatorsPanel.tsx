import React, { useCallback, useEffect, useState } from 'react';
import { Lock, RefreshCw, ShieldCheck } from 'lucide-react';

interface FeatureApproval {
  featureKey: string;
  enabled: boolean;
  legalApproved: boolean;
  providerValidated: boolean;
  privacyNoticeApproved: boolean;
  jurisdiction: string | null;
}

interface ConsentRecord {
  id: string;
  featureKey: string;
  version: string;
  status: string;
}

const FEATURE_META: Record<
  string,
  { title: string; gateNote: string; requiresConsent: boolean }
> = {
  COGS_BENCHMARK: {
    title: 'Anonymised City COGS Benchmark',
    gateNote: 'Requires competition-law approval, explicit opt-in consent, and minimum 5-participant cohort.',
    requiresConsent: true,
  },
  POOLED_BUYING: {
    title: 'Pooled Supplier Buying',
    gateNote: 'Requires procurement policy approval, pre-approved suppliers, and opt-in consent.',
    requiresConsent: true,
  },
  VOICE_COPILOT: {
    title: 'Urdu & Arabic Voice Copilot',
    gateNote: 'Requires configured voice provider, retention consent, transcript review, and write confirmation.',
    requiresConsent: true,
  },
  CCTV_CLIPPER: {
    title: 'Privacy-Controlled CCTV Micro-Clipper',
    gateNote: 'Requires workplace privacy notice, lawful purpose, retention expiry, and approved video provider (no biometrics).',
    requiresConsent: false,
  },
  SHARIAH_BNPL: {
    title: 'Licensed Shariah Supplier BNPL Referral',
    gateNote: 'Requires licensed financial partner and Shariah board certificate; no direct lending.',
    requiresConsent: false,
  },
  SPLIT_SETTLEMENT: {
    title: 'Multi-Party Split Settlement',
    gateNote: 'Requires licensed payment settlement partner; zero unlicensed custody.',
    requiresConsent: false,
  },
  KDS_DYNAMIC_MENU: {
    title: 'Kitchen Load-Aware Menu Suggestions',
    gateNote: 'Requires manager approval; never reprices already-accepted orders.',
    requiresConsent: false,
  },
  SURPLUS_BAGS: {
    title: 'Surplus Food Bags',
    gateNote: 'Requires food-safety verification, allergen disclosure, and expiry enforcement.',
    requiresConsent: false,
  },
  STAFF_BOUNTIES: {
    title: 'Transparent Staff Micro-Bounties',
    gateNote: 'Requires payroll and labour-law review; strictly non-punitive.',
    requiresConsent: false,
  },
};

export const GatedDifferentiatorsPanel: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [approvals, setApprovals] = useState<FeatureApproval[]>([]);
  const [consents, setConsents] = useState<ConsentRecord[]>([]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setForbidden(false);
    try {
      const res = await fetch('/api/v1/gated-features/overview', { credentials: 'include' });
      if (res.status === 403) {
        setForbidden(true);
        setLoading(false);
        return;
      }
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setError(data.error || 'Unable to load optional capability gates.');
      } else {
        setApprovals(data.approvals || []);
        setConsents(data.activeConsents || []);
      }
    } catch {
      setError('Network error while loading optional capability gates.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleConsent = async (featureKey: string, action: 'opt-in' | 'revoke') => {
    setBusyKey(featureKey);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/gated-features/consent/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ featureKey, version: 'v1' }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setNotice(data.error || 'Consent update failed.');
      } else {
        setNotice(
          action === 'opt-in'
            ? 'Opt-in consent recorded.'
            : 'Consent revoked and associated benchmark data excluded.'
        );
        await load();
      }
    } finally {
      setBusyKey(null);
    }
  };

  if (forbidden) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
        Optional capability controls require administrator permissions.
      </div>
    );
  }

  const activeConsentSet = new Set(consents.map((c) => c.featureKey));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Optional Gated Capabilities</h2>
          <p className="text-xs text-slate-500">
            All capabilities remain disabled and inert by default until legal, privacy, consent, and licensed-partner requirements are explicitly approved.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {notice && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-medium text-slate-800">
          {notice}
        </div>
      )}

      {error && (
        <div className="flex items-center justify-between rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded border border-rose-300 bg-white px-2.5 py-1 font-semibold text-rose-700"
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-xs text-slate-500">
          Loading optional capability activation gates...
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {approvals.map((item) => {
            const meta = FEATURE_META[item.featureKey] || {
              title: item.featureKey,
              gateNote: 'Controlled by legal and provider activation gate.',
              requiresConsent: false,
            };
            const consented = activeConsentSet.has(item.featureKey);

            return (
              <div
                key={item.featureKey}
                className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {item.enabled ? (
                      <ShieldCheck className="h-4 w-4 text-emerald-600" />
                    ) : (
                      <Lock className="h-4 w-4 text-slate-400" />
                    )}
                    <h3 className="text-sm font-bold text-slate-900">{meta.title}</h3>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      item.enabled
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {item.enabled ? 'Enabled' : 'Disabled (Default Off)'}
                  </span>
                </div>

                <p className="text-xs text-slate-600">{meta.gateNote}</p>

                {!item.enabled ? (
                  <p className="text-[11px] text-slate-500">
                    Unavailable: module actions are hidden and API endpoints remain blocked until approved.
                  </p>
                ) : (
                  meta.requiresConsent && (
                    <div className="flex items-center gap-2 pt-1">
                      <span className="text-[11px] font-medium text-slate-700">
                        Consent: {consented ? 'Opted In' : 'Not Opted In'}
                      </span>
                      {consented ? (
                        <button
                          type="button"
                          disabled={busyKey === item.featureKey}
                          onClick={() => void handleConsent(item.featureKey, 'revoke')}
                          className="rounded border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50"
                        >
                          Revoke Consent
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyKey === item.featureKey}
                          onClick={() => void handleConsent(item.featureKey, 'opt-in')}
                          className="rounded bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700"
                        >
                          Record Opt-In Consent
                        </button>
                      )}
                    </div>
                  )
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
