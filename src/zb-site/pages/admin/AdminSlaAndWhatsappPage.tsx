import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  MessageSquare,
  RefreshCw,
  Save,
  Send,
  ShieldAlert,
  Zap,
} from 'lucide-react';
import { AdminLayout } from './AdminLayout';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';

interface SlaMetrics {
  totalRequests: number;
  error5xxCount: number;
  error4xxCount: number;
  uptimePct: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  p99LatencyMs: number;
  slaTargetPct: number;
  maxP95LatencyMs: number;
  minSamplesForBreach: number;
  breachReasons: string[];
  slaBreached: boolean;
  status: 'HEALTHY' | 'DEGRADED' | 'COLLECTING';
}

interface SlaConfig {
  targetSlaPct: number;
  maxP95LatencyMs: number;
  ownerWhatsappPhone: string;
  superAdminWhatsappPhone: string;
  dailyReportEnabled: boolean;
  dailyReportTimePkt: string;
  includeSalesBreakdown: boolean;
  includeCashVsDigital: boolean;
  includeLowStockAlerts: boolean;
  includeCloseZVariance: boolean;
  autoAlertOn5xxError: boolean;
  autoAlertOnVoidSpike: boolean;
  autoAlertOnStockout: boolean;
}

interface DetectedIncident {
  id: string;
  source: string;
  severity: 'WARNING' | 'CRITICAL';
  code: string;
  message: string;
  route?: string;
  whatsappAlertSent: boolean;
  status: 'OPEN' | 'RESOLVED';
  detectedAt: string;
}

interface WhatsappReportLog {
  id: string;
  reportType: 'DAILY_DIGEST' | 'CRITICAL_ALERT';
  recipientPhone: string;
  messagePreview: string;
  status: string;
  sentAt: string;
}

export function AdminSlaAndWhatsappPage() {
  const { toast } = useFeedback();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [metrics, setMetrics] = useState<SlaMetrics | null>(null);
  const [config, setConfig] = useState<SlaConfig | null>(null);
  const [incidents, setIncidents] = useState<DetectedIncident[]>([]);
  const [reportLogs, setReportLogs] = useState<WhatsappReportLog[]>([]);
  const [previewMsg, setPreviewMsg] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/v1/sla-ops/summary', {credentials: 'include' });
      if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.message || `SLA reports could not load (${res.status}). Sign in again as master admin.`); }
      setLoadError(null);
      if (res.ok) {
        const d = await res.json();
        setMetrics(d.metrics);
        setConfig(d.config);
        setIncidents(d.incidents || []);
        setReportLogs(d.reportLogs || []);
        setPreviewMsg(d.dailyReportPreview || '');
      }
    } catch (err) { setLoadError(err instanceof Error ? err.message : 'SLA reports could not load.'); } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const handleSaveConfig = async () => {
    if (!config) return;
    setSaving(true);
    try {
      const res = await fetch('/api/v1/sla-ops/config', {credentials: 'include', 
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      });
      if (!res.ok) throw new Error('Failed to save SLA config');
      toast.success('SLA thresholds & WhatsApp automation settings saved.');
      await loadSummary();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleSendDailyNow = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/v1/sla-ops/reports/send-daily-now', {credentials: 'include', 
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: config?.ownerWhatsappPhone }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.message || 'Failed to dispatch WhatsApp report');
      }
      toast.success('Daily Executive Report queued for WhatsApp via Sendqon.');
      await loadSummary();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Dispatch failed');
    } finally {
      setSaving(false);
    }
  };

  const handleSimulateError = async (source: 'HTTP_5XX' | 'VOID_SPIKE' | 'CLOSE_Z_VARIANCE') => {
    setSaving(true);
    try {
      const res = await fetch('/api/v1/sla-ops/incidents/simulate-error', {credentials: 'include', 
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source }),
      });
      if (!res.ok) throw new Error('Failed to preview alert');
      const d = await res.json().catch(() => ({}));
      toast.info(
        d.preview?.wouldAlertWhatsapp
          ? `Dry run only: a real ${source} alert would go to ${d.preview.recipientPhone}. Nothing was sent.`
          : `Dry run only: no WhatsApp number is configured, so a real ${source} alert would only be logged. Nothing was sent.`
      );
      await loadSummary();
    } finally {
      setSaving(false);
    }
  };

  const handleResolveIncident = async (id: string) => {
    const res = await fetch(`/api/v1/sla-ops/incidents/${id}/resolve`, {credentials: 'include',  method: 'POST' });
    if (res.ok) {
      toast.success('Incident marked resolved.');
      await loadSummary();
    }
  };

  return (
    <AdminLayout
      title="SLA Monitor, Auto-Error Detection & Daily WhatsApp Reports"
      subtitle="Track live API uptime & P95 latency, auto-detect 5xx/void/variance anomalies with instant WhatsApp alerts, and schedule Daily Executive Reports via Sendqon."
      action={
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSendDailyNow()}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] border border-[#101820]/15 rounded-lg cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Send Daily WhatsApp Report Now</span>
          </button>
          <button
            type="button"
            onClick={() => void loadSummary()}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#101820] bg-white hover:bg-[#F7F8F3] border border-[#101820]/15 rounded-lg cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>
      }
    >
      {loadError ? (
        <div className="rounded-2xl bg-white border border-red-200 p-8 text-center space-y-3"><p className="text-sm text-red-800">{loadError}</p><button type="button" onClick={() => void loadSummary()} className="px-4 py-2 rounded-lg bg-[#C8F546] font-semibold cursor-pointer">Retry</button></div>
      ) : loading || !metrics || !config ? (
        <div className="h-64 rounded-2xl bg-white border border-[#101820]/10 animate-pulse" />
      ) : (
        <div className="space-y-6">
          {/* Live SLA KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl bg-white border border-[#101820]/12 p-5">
              <div className="text-xs font-semibold text-[#64748B] flex items-center gap-1.5">
                <Activity className="w-4 h-4 text-emerald-600" /> Live SLA Uptime
              </div>
              <div className="text-2xl font-bold font-mono-tabular text-[#101820] mt-1">
                {metrics.uptimePct}%
              </div>
              <div className="text-[11px] text-[#64748B] mt-0.5">Target: {metrics.slaTargetPct}%</div>
            </div>
            <div className="rounded-2xl bg-white border border-[#101820]/12 p-5">
              <div className="text-xs font-semibold text-[#64748B] flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-blue-600" /> P95 API Latency
              </div>
              <div className="text-2xl font-bold font-mono-tabular text-[#101820] mt-1">
                {metrics.p95LatencyMs} ms
              </div>
              <div className="text-[11px] text-[#64748B] mt-0.5">Avg: {metrics.avgLatencyMs} ms · Budget: {metrics.maxP95LatencyMs} ms</div>
            </div>
            <div className="rounded-2xl bg-white border border-[#101820]/12 p-5">
              <div className="text-xs font-semibold text-[#64748B] flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-600" /> Detected 5xx Errors
              </div>
              <div className="text-2xl font-bold font-mono-tabular text-[#101820] mt-1">
                {metrics.error5xxCount}
              </div>
              <div className="text-[11px] text-[#64748B] mt-0.5">{metrics.totalRequests} sampled calls (last hour)</div>
            </div>
            <div
              className={`rounded-2xl p-5 border ${
                metrics.slaBreached
                  ? 'bg-red-600 text-white border-red-700'
                  : 'bg-[#101820] text-white border-[#101820]'
              }`}
            >
              <div className="text-xs font-semibold opacity-80 flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 text-[#C8F546]" /> SLA Compliance Status
              </div>
              <div className="text-2xl font-bold mt-1 text-[#C8F546]">
                {metrics.slaBreached
                  ? 'BREACH ALERT'
                  : metrics.status === 'COLLECTING'
                    ? 'COLLECTING DATA'
                    : 'MEETING SLA'}
              </div>
              <div className="text-[11px] opacity-80 mt-0.5">
                {metrics.slaBreached
                  ? metrics.breachReasons.join(' · ')
                  : metrics.status === 'COLLECTING'
                    ? `${metrics.totalRequests}/${metrics.minSamplesForBreach} sampled calls — breach is judged after ${metrics.minSamplesForBreach} calls`
                    : 'Auto-Error Guard Active'}
              </div>
            </div>
          </div>

          {/* Configuration + WhatsApp Preview */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 rounded-2xl bg-white border border-[#101820]/12 p-6 space-y-4">
              <h2 className="text-sm font-bold text-[#101820] flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-emerald-600" />
                <span>Automated Daily WhatsApp Reports & Auto-Alert Rules (Sendqon)</span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block font-semibold text-[#475569] mb-1">Owner WhatsApp (Daily Reports)</label>
                  <input
                    placeholder="Real WhatsApp number, e.g. +923xxxxxxxxx"
                    value={config.ownerWhatsappPhone}
                    onChange={(e) => setConfig({ ...config, ownerWhatsappPhone: e.target.value })}
                    className="w-full px-3 py-2 border border-[#101820]/15 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#475569] mb-1">Super Admin WhatsApp (5xx & SLA)</label>
                  <input
                    placeholder="Real WhatsApp number, e.g. +923xxxxxxxxx"
                    value={config.superAdminWhatsappPhone}
                    onChange={(e) => setConfig({ ...config, superAdminWhatsappPhone: e.target.value })}
                    className="w-full px-3 py-2 border border-[#101820]/15 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#475569] mb-1">Max P95 Latency Budget (ms)</label>
                  <input
                    type="number"
                    step="100"
                    min="50"
                    value={config.maxP95LatencyMs}
                    onChange={(e) => setConfig({ ...config, maxP95LatencyMs: Number(e.target.value) || 2000 })}
                    className="w-full px-3 py-2 border border-[#101820]/15 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#475569] mb-1">Daily Digest Time (PKT)</label>
                  <input
                    type="time"
                    value={config.dailyReportTimePkt}
                    onChange={(e) => setConfig({ ...config, dailyReportTimePkt: e.target.value })}
                    className="w-full px-3 py-2 border border-[#101820]/15 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#475569] mb-1">SLA Uptime Target (%)</label>
                  <input
                    type="number"
                    step="0.05"
                    value={config.targetSlaPct}
                    onChange={(e) => setConfig({ ...config, targetSlaPct: Number(e.target.value) || 99.9 })}
                    className="w-full px-3 py-2 border border-[#101820]/15 rounded-lg font-mono"
                  />
                </div>
              </div>

              {(!config.ownerWhatsappPhone || !config.superAdminWhatsappPhone) && (
                <p className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-800">
                  No real WhatsApp number is configured yet. Alerts and daily reports will not be sent
                  until you enter the real number(s) above and save.
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 text-xs text-[#475569]">
                {(
                  [
                    ['dailyReportEnabled', 'Enable Scheduled Daily WhatsApp Digest'],
                    ['includeSalesBreakdown', 'Include Sales & Order Summary'],
                    ['includeCashVsDigital', 'Include Cash vs Digital/Raast Split'],
                    ['includeLowStockAlerts', 'Include Low Stock & 86 Alerts'],
                    ['includeCloseZVariance', 'Include Blind Close-Z Variance'],
                    ['autoAlertOn5xxError', 'Instant WhatsApp Alert on 5xx Errors'],
                    ['autoAlertOnVoidSpike', 'Instant Alert on POS Void Spikes'],
                    ['autoAlertOnStockout', 'Instant Alert on Kitchen Stockouts'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="inline-flex items-center gap-2 cursor-pointer font-medium">
                    <input
                      type="checkbox"
                      checked={Boolean(config[key])}
                      onChange={(e) => setConfig({ ...config, [key]: e.target.checked })}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>

              <div className="pt-3 border-t border-[#101820]/10 flex justify-end">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveConfig()}
                  className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-[#101820] text-[#C8F546] rounded-lg cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save SLA & WhatsApp Rules</span>
                </button>
              </div>
            </div>

            <div className="lg:col-span-5 rounded-2xl bg-[#101820] text-white p-5 flex flex-col justify-between space-y-4">
              <div className="space-y-2">
                <div className="text-xs font-bold text-[#C8F546] uppercase tracking-wider">
                  Live WhatsApp Daily Report Preview
                </div>
                <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed bg-white/10 rounded-xl p-4 border border-white/10 text-slate-100">
                  {previewMsg}
                </pre>
              </div>
              <div className="space-y-2 pt-2 border-t border-white/10">
                <div className="text-[11px] font-semibold text-slate-300">Preview Auto-Error Alerts (dry run — no incident is created, nothing is sent):</div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSimulateError('HTTP_5XX')}
                    className="px-2.5 py-1.5 rounded-lg bg-red-500/20 text-red-200 border border-red-400/30 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Zap className="w-3 h-3" /> Preview 5xx Alert
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSimulateError('VOID_SPIKE')}
                    className="px-2.5 py-1.5 rounded-lg bg-amber-500/20 text-amber-200 border border-amber-400/30 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Zap className="w-3 h-3" /> Preview Void Spike
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSimulateError('CLOSE_Z_VARIANCE')}
                    className="px-2.5 py-1.5 rounded-lg bg-blue-500/20 text-blue-200 border border-blue-400/30 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Zap className="w-3 h-3" /> Preview Close-Z Variance
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Incidents & WhatsApp Delivery Logs */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-2xl bg-white border border-[#101820]/12 p-5 space-y-3">
              <h3 className="text-sm font-bold text-[#101820]">Auto-Detected Error & Anomaly Incidents ({incidents.length})</h3>
              {incidents.length === 0 ? (
                <p className="text-xs text-[#64748B]">Zero open anomalies detected. System operating cleanly.</p>
              ) : (
                <div className="space-y-2.5 max-h-80 overflow-y-auto">
                  {incidents.map((inc) => (
                    <div key={inc.id} className="p-3.5 rounded-xl bg-[#F7F8F3] border border-[#101820]/10 text-xs space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#101820]">{inc.code}</span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            inc.status === 'RESOLVED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-red-100 text-red-700'
                          }`}
                        >
                          {inc.status}
                        </span>
                      </div>
                      <p className="text-[#475569]">{inc.message}</p>
                      <div className="flex items-center justify-between pt-1 text-[11px] text-[#64748B]">
                        <span>{inc.whatsappAlertSent ? '✓ WhatsApp Alert Queued' : 'Logged (no WhatsApp number configured)'}</span>
                        {inc.status === 'OPEN' && (
                          <button
                            type="button"
                            onClick={() => void handleResolveIncident(inc.id)}
                            className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:underline cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" /> Mark Resolved
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl bg-white border border-[#101820]/12 p-5 space-y-3">
              <h3 className="text-sm font-bold text-[#101820]">WhatsApp Report & Critical Alert Dispatch Log ({reportLogs.length})</h3>
              {reportLogs.length === 0 ? (
                <p className="text-xs text-[#64748B]">No WhatsApp reports sent yet. Click "Send Daily WhatsApp Report Now" to test.</p>
              ) : (
                <div className="space-y-2.5 max-h-80 overflow-y-auto">
                  {reportLogs.map((log) => (
                    <div key={log.id} className="p-3.5 rounded-xl bg-[#F7F8F3] border border-[#101820]/10 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#101820]">{log.reportType} · {log.recipientPhone}</span>
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${log.status === 'NOT_CONFIGURED' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>
                          {log.status}
                        </span>
                      </div>
                      <p className="text-[#475569] whitespace-pre-line line-clamp-3">{log.messagePreview}</p>
                      <div className="text-[10px] text-[#64748B]">{new Date(log.sentAt).toLocaleString()}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
