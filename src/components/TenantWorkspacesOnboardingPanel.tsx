import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Globe,
  Layers,
  MessageSquare,
  RefreshCw,
  ScanLine,
} from 'lucide-react';

interface WorkspaceSummaryPayload {
  workspace: {
    role: 'OWNER' | 'CHEF' | 'AREA_MANAGER' | 'ACCOUNTANT';
    disclosureLevel: 'ESSENTIAL' | 'STANDARD' | 'ADVANCED';
    visibleRoutes: Array<{ routeKey: string; label: string; path: string; minDisclosure: string }>;
    hiddenRouteKeys: string[];
  };
  state: {
    onboardingJobs: Array<{
      id: string;
      restaurantName: string;
      branchName: string;
      tablesCount: number;
      status: string;
      createdAt: string;
    }>;
    ocrProviderConfigured: boolean;
    ocrProviderName: string | null;
    extractionDrafts: Array<{
      id: string;
      sourceType: string;
      currency: string;
      minConfidenceBps: number;
      requiresManualReview: boolean;
      humanConfirmed: boolean;
      status: string;
      items: Array<{ name: string; unit: string | null; unitPriceMinor: number | null; confidenceBps: number }>;
    }>;
    sendqonApiKeyConfigured: boolean;
    briefSchedules: Array<{
      id: string;
      briefSlot: string;
      localTimeHhmm: string;
      timezone: string;
      recipientPhoneE164: string;
      enabled: boolean;
    }>;
    briefDeliveries: Array<{
      id: string;
      localBusinessDate: string;
      status: string;
      errorCode: string | null;
      errorMessage: string | null;
    }>;
  };
  integrationsByRegion: Record<
    'PK' | 'GCC' | 'GLOBAL',
    Array<{
      integrationKey: string;
      displayName: string;
      regionEligible: boolean;
      enabled: boolean;
      validationStatus: string;
    }>
  >;
}

export function TenantWorkspacesOnboardingPanel() {
  const [data, setData] = useState<WorkspaceSummaryPayload | null>(null);
  const [disclosure, setDisclosure] = useState<'ESSENTIAL' | 'STANDARD' | 'ADVANCED'>('ESSENTIAL');
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);

  // Simple onboarding form — ONLY restaurant name is required
  const [restaurantName, setRestaurantName] = useState('');

  const loadSummary = useCallback(async (level: 'ESSENTIAL' | 'STANDARD' | 'ADVANCED') => {
    setLoading(true);
    setError(null);
    setForbidden(false);
    try {
      const res = await fetch(`/api/v1/workspaces/summary?disclosure=${encodeURIComponent(level)}`, {
        credentials: 'include',
      });
      if (res.status === 403) {
        setForbidden(true);
        setLoading(false);
        return;
      }
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error || 'Failed to load workspace summary.');
        setLoading(false);
        return;
      }
      setData(json as WorkspaceSummaryPayload);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary(disclosure);
  }, [disclosure, loadSummary]);

  const handleSimpleOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantName.trim()) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch('/api/v1/workspaces/onboarding/simple', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ restaurantName: restaurantName.trim() }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Onboarding setup failed.' });
      } else {
        setBanner({
          kind: 'ok',
          msg: `Created "${json.job.restaurantName}" with branch "${json.job.branchName}" and ${json.job.tablesCount} tables.`,
        });
        setRestaurantName('');
        await loadSummary(disclosure);
      }
    } catch (err) {
      setBanner({ kind: 'err', msg: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDraft = async (draftId: string) => {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/v1/workspaces/onboarding/ocr/${encodeURIComponent(draftId)}/confirm`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ humanConfirmed: true }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Confirmation failed.' });
      } else {
        setBanner({ kind: 'ok', msg: 'OCR draft confirmed and published.' });
        await loadSummary(disclosure);
      }
    } catch (err) {
      setBanner({ kind: 'err', msg: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
        <RefreshCw className="h-4 w-4 animate-spin" />
        Loading role workspace, onboarding, and executive brief settings...
      </div>
    );
  }

  if (forbidden) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
        <div className="flex items-center gap-2 font-bold">
          <AlertTriangle className="h-4 w-4" />
          Access Restricted
        </div>
        <p className="mt-1">Your account role does not have access to this workspace view.</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-900">
        <div className="font-bold">Unable to load Workspace</div>
        <p className="mt-1">{error || 'No workspace data returned.'}</p>
        <button
          type="button"
          onClick={() => void loadSummary(disclosure)}
          className="mt-3 rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#101820] bg-[#101820] p-5 text-white">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#C8F546]">
            <Layers className="h-4 w-4" />
            Role Workspace & Onboarding
          </div>
          <h3 className="mt-1 text-lg font-bold">
            Active Role: {data.workspace.role.replace('_', ' ')} • View Mode: {data.workspace.disclosureLevel}
          </h3>
          <p className="mt-0.5 text-xs text-slate-300">
            Disabled modules remain hidden automatically. Progressive disclosure keeps day-one operations focused.
          </p>
        </div>
        <div className="inline-flex rounded-xl border border-slate-700 bg-slate-900 p-1">
          {(['ESSENTIAL', 'STANDARD', 'ADVANCED'] as const).map((lvl) => (
            <button
              key={lvl}
              type="button"
              onClick={() => setDisclosure(lvl)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                disclosure === lvl ? 'bg-[#C8F546] text-[#101820]' : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              {lvl}
            </button>
          ))}
        </div>
      </div>

      {banner && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-medium ${
            banner.kind === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          {banner.msg}
        </div>
      )}

      {/* Role-scoped visible routes */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="text-sm font-bold text-slate-900">Available Workspace Tools</div>
        {data.workspace.visibleRoutes.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">No tools enabled for your current role and view mode.</p>
        ) : (
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {data.workspace.visibleRoutes.map((r) => (
              <div key={r.routeKey} className="rounded-xl border border-slate-200 p-3 text-xs">
                <div className="font-semibold text-slate-900">{r.label}</div>
                <div className="mt-0.5 text-slate-500">{r.path}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Simple Onboarding */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Building2 className="h-4 w-4 text-slate-600" />
          Quick Restaurant Setup
        </div>
        <p className="mt-1 text-xs text-slate-500">
          Only your restaurant name is required. Default branch is created as Main Branch with 0 tables — configure floors, menus, and staff later.
        </p>
        <form onSubmit={handleSimpleOnboarding} className="mt-3 flex flex-wrap gap-2">
          <input
            type="text"
            placeholder="Restaurant Name *"
            value={restaurantName}
            onChange={(e) => setRestaurantName(e.target.value)}
            className="min-w-[240px] flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
          />
          <button
            type="submit"
            disabled={busy || !restaurantName.trim()}
            className="rounded-lg bg-[#101820] px-4 py-1.5 text-xs font-semibold text-[#C8F546] disabled:opacity-50"
          >
            Create Workspace
          </button>
        </form>
      </div>

      {/* OCR Onboarding & Executive Briefs */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <ScanLine className="h-4 w-4 text-slate-600" />
            Menu & Bill OCR Drafts
          </div>
          <p className="mt-1 text-xs text-slate-500">
            OCR Provider: {data.state.ocrProviderConfigured ? data.state.ocrProviderName : 'Not configured'} • Human confirmation is required before publishing.
          </p>
          {data.state.extractionDrafts.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500">No OCR extraction drafts pending review.</p>
          ) : (
            <div className="mt-3 space-y-2">
              {data.state.extractionDrafts.map((d) => (
                <div key={d.id} className="flex items-center justify-between rounded-xl border border-slate-100 p-3 text-xs">
                  <div>
                    <div className="font-semibold text-slate-900">
                      {d.sourceType.replace('_', ' ')} ({d.items.length} items) • {d.status}
                    </div>
                    <div className="text-slate-500">
                      Min confidence: {(d.minConfidenceBps / 100).toFixed(1)}% {d.requiresManualReview ? '• Manual review flagged' : ''}
                    </div>
                  </div>
                  {d.status === 'DRAFT' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleConfirmDraft(d.id)}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Confirm & Publish
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <MessageSquare className="h-4 w-4 text-slate-600" />
            WhatsApp Executive Briefs (Sendqon)
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Sendqon Status: {data.state.sendqonApiKeyConfigured ? 'Configured' : 'Unconfigured'} • Requires recipient opt-in consent.
          </p>
          {data.state.briefDeliveries.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500">No scheduled brief deliveries recorded yet.</p>
          ) : (
            <div className="mt-3 space-y-2">
              {data.state.briefDeliveries.slice(0, 6).map((del) => (
                <div key={del.id} className="rounded-xl border border-slate-100 p-2.5 text-xs">
                  <div className="flex justify-between font-semibold">
                    <span>{del.localBusinessDate}</span>
                    <span>{del.status}</span>
                  </div>
                  {del.errorMessage && <div className="mt-0.5 text-rose-700">{del.errorMessage}</div>}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Regional Integration Marketplace (PK / GCC / Global — each option exactly once) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Globe className="h-4 w-4 text-slate-600" />
          Integrations Marketplace (Pakistan / GCC / Global)
        </div>
        <div className="mt-3 grid gap-4 md:grid-cols-3">
          {(['PK', 'GCC', 'GLOBAL'] as const).map((region) => (
            <div key={region} className="rounded-xl border border-slate-200 p-3">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-700">
                {region === 'PK' ? 'Pakistan' : region === 'GCC' ? 'GCC' : 'Global'}
              </div>
              <div className="mt-2 space-y-2">
                {data.integrationsByRegion[region].map((it) => (
                  <div key={it.integrationKey} className="rounded-lg border border-slate-100 p-2 text-xs">
                    <div className="font-semibold text-slate-900">{it.displayName}</div>
                    <div className="text-slate-500">
                      {it.regionEligible ? it.validationStatus : 'Region unavailable'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
