import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Cpu,
  Globe,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';

interface PlatformOpsOverview {
  state: {
    healthSignals: Array<{
      id: string;
      tenantId: string;
      score0To100: number;
      riskBand: 'HEALTHY' | 'WATCH' | 'AT_RISK';
      signals: Array<{ code: string; label: string; penalty: number }>;
      computedAt: string;
    }>;
    supportSessions: Array<{
      id: string;
      tenantId: string;
      actorEmail: string;
      reason: string;
      ticketRef: string;
      accessMode: string;
      ttlMinutes: number;
      status: string;
      expiresAt: string;
    }>;
    deviceReleases: Array<{
      id: string;
      versionTag: string;
      status: string;
      remoteWipeEnabled: boolean;
      approvedBy: string | null;
    }>;
    rolloutRings: Array<{
      id: string;
      ringName: string;
      targetPercent: number;
      maxErrorRateBps: number;
      maxCrashRateBps: number;
      activeReleaseId: string | null;
      status: string;
    }>;
    fiscalStatuses: Array<{
      id: string;
      tenantId: string;
      authority: string;
      adapterConfigured: boolean;
      status: string;
      lastError: string | null;
    }>;
    resellerAgreements: Array<{
      id: string;
      resellerId: string;
      resellerName: string;
      commissionBps: number;
      currency: string;
      status: string;
    }>;
    integrations: Record<
      'CRM' | 'SUPPORT_DESK' | 'SENTRY' | 'GRAFANA',
      {
        providerKey: string;
        enabled: boolean;
        endpointUrl: string | null;
        lastValidationStatus: string;
        lastError: string | null;
      }
    >;
  };
}

export function EnterprisePlatformOpsPanel() {
  const [data, setData] = useState<PlatformOpsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);

  const [impTenantId, setImpTenantId] = useState('');
  const [impReason, setImpReason] = useState('');
  const [impTicket, setImpTicket] = useState('');
  const [impTtl, setImpTtl] = useState('15');
  const [impMfaCode, setImpMfaCode] = useState('');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    setForbidden(false);
    try {
      const res = await fetch('/api/v1/platform-ops/overview', { credentials: 'include' });
      if (res.status === 403) {
        setForbidden(true);
        setLoading(false);
        return;
      }
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error || 'Failed to load platform operations.');
        setLoading(false);
        return;
      }
      setData(json as PlatformOpsOverview);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleStartSupportSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!impTenantId.trim() || !impReason.trim() || !impTicket.trim()) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch('/api/v1/platform-ops/support-sessions', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetTenantId: impTenantId.trim(),
          reason: impReason.trim(),
          ticketRef: impTicket.trim(),
          ttlMinutes: Number(impTtl),
          mfaCode: impMfaCode.trim(),
          accessMode: 'READ_ONLY',
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Unable to start support session.' });
      } else {
        setBanner({ kind: 'ok', msg: `Read-only audited support session started for ${impTenantId}.` });
        setImpReason('');
        setImpTicket('');
        await loadOverview();
      }
    } catch (err) {
      setBanner({ kind: 'err', msg: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/v1/platform-ops/support-sessions/${encodeURIComponent(sessionId)}/revoke`, {
        method: 'POST',
        credentials: 'include',
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Unable to revoke support session.' });
      } else {
        setBanner({ kind: 'ok', msg: 'Support session revoked immediately.' });
        await loadOverview();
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
        Loading enterprise platform operations...
      </div>
    );
  }

  if (forbidden) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
        <div className="flex items-center gap-2 font-bold">
          <AlertTriangle className="h-4 w-4" />
          Platform Administrator Access Required
        </div>
        <p className="mt-1">This console is restricted to authorized platform administrators.</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-900">
        <div className="font-bold">Unable to load Platform Operations</div>
        <p className="mt-1">{error || 'No platform operations payload returned.'}</p>
        <button
          type="button"
          onClick={() => void loadOverview()}
          className="mt-3 rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800"
        >
          Retry
        </button>
      </div>
    );
  }

  const { state } = data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#101820] bg-[#101820] p-5 text-white">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#C8F546]">
            <ShieldCheck className="h-4 w-4" />
            Enterprise Platform Operations
          </div>
          <h3 className="mt-1 text-lg font-bold">
            Tenant Health, Audited Support Access, POS Fleet MDM, Fiscal Monitor & Resellers
          </h3>
          <p className="mt-0.5 text-xs text-slate-300">
            All metrics derive strictly from live records. No synthetic figures or unverified compliance statuses are displayed.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={busy}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
          Refresh
        </button>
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

      {/* Audited Support Access */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <KeyRound className="h-4 w-4 text-slate-600" />
          Audited Support Impersonation (MFA + TTL + Read-Only Default + Tenant-Visible)
        </div>
        <form onSubmit={handleStartSupportSession} className="mt-3 grid gap-2 sm:grid-cols-6">
          <input
            type="text"
            placeholder="Target Tenant ID"
            value={impTenantId}
            onChange={(e) => setImpTenantId(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
          />
          <input
            type="text"
            placeholder="Support Ticket Ref"
            value={impTicket}
            onChange={(e) => setImpTicket(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
          />
          <input
            type="text"
            placeholder="Audit Reason"
            value={impReason}
            onChange={(e) => setImpReason(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
          />
          <input
            type="number"
            min={1}
            max={60}
            value={impTtl}
            onChange={(e) => setImpTtl(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
          />
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="Authenticator code"
            value={impMfaCode}
            onChange={(e) => setImpMfaCode(e.target.value)}
            className="w-36 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
          />
          <button
            type="submit"
            disabled={busy || !impTenantId || !impReason || !impTicket || !impMfaCode.trim()}
            className="rounded-lg bg-[#101820] px-3 py-1.5 text-xs font-semibold text-[#C8F546] disabled:opacity-50"
          >
            Start Read-Only
          </button>
        </form>
        {state.supportSessions.length === 0 ? (
          <p className="mt-3 text-xs text-slate-500">No support impersonation sessions recorded.</p>
        ) : (
          <div className="mt-3 space-y-2">
            {state.supportSessions.slice(0, 8).map((s) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 p-3 text-xs">
                <div>
                  <span className="font-semibold text-slate-900">{s.tenantId}</span> • {s.ticketRef} • {s.accessMode} • {s.status}
                  <div className="text-slate-500">{s.actorEmail} — {s.reason}</div>
                </div>
                {s.status === 'ACTIVE' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRevokeSession(s.id)}
                    className="rounded-lg bg-rose-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
                  >
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Fleet MDM Canary Rings & Fiscal Monitor */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Cpu className="h-4 w-4 text-slate-600" />
            POS Fleet MDM & Canary Rings
          </div>
          <div className="mt-3 space-y-2">
            {state.rolloutRings.map((ring) => (
              <div key={ring.id} className="rounded-xl border border-slate-100 p-3 text-xs">
                <div className="flex justify-between font-semibold text-slate-900">
                  <span>{ring.ringName} ({ring.targetPercent}%)</span>
                  <span>{ring.status}</span>
                </div>
                <div className="mt-0.5 text-slate-500">
                  Error Gate: {ring.maxErrorRateBps} bps • Crash Gate: {ring.maxCrashRateBps} bps • Active Release: {ring.activeReleaseId || 'None'}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Globe className="h-4 w-4 text-slate-600" />
            Cross-Tenant Fiscal Monitor (FBR / PRA / SRB / ZATCA / UAE FTA)
          </div>
          {state.fiscalStatuses.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500">No fiscal adapter checks recorded yet.</p>
          ) : (
            <div className="mt-3 space-y-2">
              {state.fiscalStatuses.slice(0, 8).map((f) => (
                <div key={f.id} className="rounded-xl border border-slate-100 p-3 text-xs">
                  <div className="flex justify-between font-semibold text-slate-900">
                    <span>{f.tenantId} • {f.authority}</span>
                    <span>{f.status}</span>
                  </div>
                  {f.lastError && <div className="mt-0.5 text-rose-700">{f.lastError}</div>}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Health Radar, Resellers & Platform Integrations */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Activity className="h-4 w-4 text-slate-600" />
            Tenant Health & Churn Radar
          </div>
          {state.healthSignals.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">No health signals evaluated yet.</p>
          ) : (
            <div className="mt-3 space-y-2">
              {state.healthSignals.slice(0, 6).map((h) => (
                <div key={h.id} className="rounded-xl border border-slate-100 p-2.5 text-xs">
                  <div className="flex justify-between font-semibold">
                    <span>{h.tenantId}</span>
                    <span>{h.score0To100}/100 ({h.riskBand})</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Users className="h-4 w-4 text-slate-600" />
            Reseller Agreements
          </div>
          {state.resellerAgreements.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">No reseller agreements configured.</p>
          ) : (
            <div className="mt-3 space-y-2">
              {state.resellerAgreements.map((r) => (
                <div key={r.id} className="rounded-xl border border-slate-100 p-2.5 text-xs">
                  <div className="font-semibold text-slate-900">{r.resellerName}</div>
                  <div className="text-slate-500">{(r.commissionBps / 100).toFixed(2)}% • {r.currency} • {r.status}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="text-sm font-bold text-slate-900">Platform Integrations (Validate-or-Error)</div>
          <div className="mt-3 space-y-2">
            {(['CRM', 'SUPPORT_DESK', 'SENTRY', 'GRAFANA'] as const).map((key) => {
              const cfg = state.integrations[key];
              return (
                <div key={key} className="rounded-xl border border-slate-100 p-2.5 text-xs">
                  <div className="flex justify-between font-semibold">
                    <span>{key.replace('_', ' ')}</span>
                    <span>{cfg.lastValidationStatus}</span>
                  </div>
                  {cfg.lastError && <div className="text-slate-500">{cfg.lastError}</div>}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
