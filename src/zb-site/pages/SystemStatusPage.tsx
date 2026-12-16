import React, { useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, RefreshCw, ShieldCheck } from 'lucide-react';

interface PublicStatusPayload {
  overallStatus: 'OPERATIONAL' | 'DEGRADED_PERFORMANCE' | 'PARTIAL_OUTAGE';
  updatedAt: string;
  slaTargetPct: number;
  uptimePct: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  components: Array<{
    id: string;
    name: string;
    region: string;
    status: string;
    uptimePct: number | null;
  }>;
  incidents: Array<{
    id: string;
    severity: string;
    title: string;
    status: string;
    detectedAt: string;
    resolvedAt?: string;
  }>;
}

export const SystemStatusPage: React.FC = () => {
  const [status, setStatus] = useState<PublicStatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function loadStatus() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/sla-ops/public-status', { credentials: 'include' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.message || 'Unable to fetch system status');
      setStatus(json);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Status check failed');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadStatus();
    const timer = setInterval(() => void loadStatus(), 30000);
    return () => clearInterval(timer);
  }, []);

  const isHealthy = status?.overallStatus === 'OPERATIONAL';

  return (
    <div className="mx-auto max-w-4xl px-4 py-12 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
            <Activity className="h-3.5 w-3.5" /> Rektrs & Zill Bill Live Telemetry
          </span>
          <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900">System Status</h1>
          <p className="text-sm text-slate-600">
            Measured health for the Zill Bill core service. External providers are listed honestly as not monitored here.
          </p>
        </div>
        <button
          onClick={() => void loadStatus()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">{error}</div>
      )}

      {status && (
        <>
          <div
            className={`flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-5 ${
              isHealthy ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'
            }`}
          >
            <div className="flex items-center gap-3">
              {isHealthy ? (
                <CheckCircle2 className="h-7 w-7 text-emerald-600" />
              ) : (
                <AlertTriangle className="h-7 w-7 text-amber-600" />
              )}
              <div>
                <div className="text-lg font-bold text-slate-900">
                  {isHealthy ? 'Core Service Operational' : 'Degraded Performance Detected'}
                </div>
                <div className="text-xs text-slate-600">
                  Last checked: {new Date(status.updatedAt).toLocaleString()}
                </div>
              </div>
            </div>
            <div className="flex gap-4 text-right">
              <div>
                <div className="text-xs text-slate-500">Live Uptime</div>
                <div className="text-lg font-extrabold text-emerald-700">{status.uptimePct}%</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">P95 Latency</div>
                <div className="text-lg font-extrabold text-slate-900">{status.p95LatencyMs} ms</div>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100">
            {status.components.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 p-4">
                <div>
                  <div className="font-semibold text-slate-900">{c.name}</div>
                  <div className="text-xs text-slate-500">{c.region}{c.uptimePct != null ? ` · Measured uptime ${c.uptimePct}%` : ''}</div>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700">
                  <ShieldCheck className="h-3.5 w-3.5" /> {c.status}
                </span>
              </div>
            ))}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">Recent Incident History</h2>
            {status.incidents.length === 0 ? (
              <p className="text-xs text-slate-500">No service incidents reported in the current telemetry window.</p>
            ) : (
              <div className="space-y-2">
                {status.incidents.map((inc) => (
                  <div key={inc.id} className="rounded-xl border border-slate-200 p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900">{inc.title}</span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 font-semibold text-slate-700">{inc.status}</span>
                    </div>
                    <div className="mt-1 text-slate-500">Detected: {new Date(inc.detectedAt).toLocaleString()}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
