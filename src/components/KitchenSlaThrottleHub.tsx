import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Flame,
  Gauge,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Sliders,
  Timer,
  Zap,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';

type SubTab = 'LIVE_FORECAST' | 'DELIVERY_THROTTLE' | 'STATION_PROFILES';

interface StationSlaForecastRow {
  stationCode: string;
  stationName: string;
  activeTickets: number;
  maxConcurrentTickets: number;
  loadPct: number;
  targetPrepMinutes: number;
  forecastedPrepMinutes: number;
  slaCompliancePct: number;
  riskLevel: 'HEALTHY' | 'BOTTLENECK_WARNING' | 'OVERLOAD_CRITICAL';
  recommendedAction: string;
}

interface KitchenStationSlaProfile {
  stationCode: string;
  stationName: string;
  maxConcurrentTickets: number;
  targetPrepMinutes: number;
  warningLoadPct: number;
  criticalLoadPct: number;
  baseQueueTickets: number;
  avgActualPrepMinutes: number;
}

interface KitchenBottleneckAlert {
  id: string;
  stationCode: string;
  stationName: string;
  severity: 'WARNING' | 'CRITICAL';
  loadPct: number;
  forecastedPrepMinutes: number;
  message: string;
  status: 'ACTIVE' | 'MITIGATED';
  actionTaken?: string;
  createdAt: string;
}

interface DeliveryThrottleChannel {
  channelCode: 'DIRECT_DELIVERY' | 'FOODPANDA' | 'YANGO_FOOD' | 'KRAVE_MART';
  channelName: string;
  baseEtaMinutes: number;
  extraThrottleMinutes: number;
  currentEtaMinutes: number;
  throttleStatus: 'NORMAL' | 'EXTENDED_ETA' | 'PAUSED_BUSY';
  autoThrottleEnabled: boolean;
  lastUpdatedAt: string;
}

interface ThrottleAuditLog {
  id: string;
  channelCode: string;
  previousStatus: string;
  newStatus: string;
  extraThrottleMinutes: number;
  reason: string;
  mode: 'MANUAL' | 'AUTO_PEAK';
  createdAt: string;
}

interface KitchenSlaOverview {
  kpis: {
    avgPrepMinutes: number;
    recommendedDeliveryEtaMinutes: number;
    recommendedDineInWaitMinutes: number;
    slaCompliancePct: number;
    bottleneckStationsCount: number;
    activeAlertsCount: number;
    throttledChannelsCount: number;
  };
  stationForecasts: StationSlaForecastRow[];
  stationProfiles: KitchenStationSlaProfile[];
  bottleneckAlerts: KitchenBottleneckAlert[];
  throttleChannels: DeliveryThrottleChannel[];
  throttleLogs: ThrottleAuditLog[];
}

export function KitchenSlaThrottleHub({ ctx }: { ctx: SystemContextPayload }) {
  const [subTab, setSubTab] = useState<SubTab>('LIVE_FORECAST');
  const [data, setData] = useState<KitchenSlaOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);
  const [stationDrafts, setStationDrafts] = useState<Record<string, KitchenStationSlaProfile>>({});

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/v1/kitchen-sla/overview', { credentials: 'include' });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Failed to load kitchen SLA overview.' });
      } else {
        setData(json);
        const drafts: Record<string, KitchenStationSlaProfile> = {};
        for (const st of json.stationProfiles || []) {
          drafts[st.stationCode] = { ...st };
        }
        setStationDrafts(drafts);
      }
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleScanBottlenecks = async () => {
    setBanner(null);
    try {
      const res = await fetch('/api/v1/kitchen-sla/alerts/scan', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Bottleneck scan failed.' });
        return;
      }
      setBanner({
        kind: 'ok',
        msg: `Scan complete: ${json.newAlerts.length} new alert(s) logged, ${json.activeAlerts.length} active bottleneck alert(s).`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleMitigateAlert = async (alertId: string) => {
    setBanner(null);
    try {
      const res = await fetch(`/api/v1/kitchen-sla/alerts/${encodeURIComponent(alertId)}/mitigate`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actionTaken: 'Marked mitigated from the Kitchen SLA hub',
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Failed to mitigate alert.' });
        return;
      }
      setBanner({ kind: 'ok', msg: `Bottleneck alert for ${json.alert.stationName} marked mitigated.` });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleApplyThrottle = async (
    channelCode: DeliveryThrottleChannel['channelCode'],
    throttleStatus: DeliveryThrottleChannel['throttleStatus'],
    extraThrottleMinutes: number,
    reason: string
  ) => {
    setBanner(null);
    try {
      const res = await fetch('/api/v1/kitchen-sla/throttle/apply', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelCode,
          throttleStatus,
          extraThrottleMinutes,
          reason,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Failed to update delivery throttle.' });
        return;
      }
      setBanner({
        kind: 'ok',
        msg: `${json.channel.channelName} set to ${json.channel.throttleStatus} (ETA ${json.channel.currentEtaMinutes}m).`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleAutoBalance = async () => {
    setBanner(null);
    try {
      const res = await fetch('/api/v1/kitchen-sla/throttle/auto-balance', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Auto-balance failed.' });
        return;
      }
      setBanner({
        kind: 'ok',
        msg: `Auto-Balance applied (${json.modeApplied}) across ${json.updatedChannels.length} delivery channel(s).`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleSaveStation = async (stationCode: string) => {
    const draft = stationDrafts[stationCode];
    if (!draft) return;
    setBanner(null);
    try {
      const res = await fetch('/api/v1/kitchen-sla/stations', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Failed to update station profile.' });
        return;
      }
      setBanner({ kind: 'ok', msg: `Updated SLA profile for ${json.station.stationName}.` });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-orange-400">
            <Flame className="h-4 w-4" />
            Kitchen Operations • Prep Times & Delivery
          </div>
          <h2 className="mt-1 text-xl font-bold text-white">
            Prep-Time SLA Radar, Peak Bottlenecks & Dynamic ETA Throttling
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Branch: <span className="text-slate-200">{ctx.branchName}</span> • Real-time station load forecasting, bottleneck alerts, and 1-click Foodpanda/Yango/Direct ETA throttling.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleAutoBalance()}
            className="inline-flex items-center gap-2 rounded-xl bg-orange-500 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-orange-400"
          >
            <Zap className="h-3.5 w-3.5" />
            Auto-Balance Peak ETA
          </button>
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
            <span>Avg Forecast Prep</span>
            <Timer className="h-4 w-4 text-sky-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {data ? `${data.kpis.avgPrepMinutes}m` : '—'}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            SLA Compliance: {data ? `${data.kpis.slaCompliancePct}%` : 'not loaded yet'}
          </div>
        </div>
        <div className="rounded-xl border border-orange-900/50 bg-orange-950/20 p-4">
          <div className="flex items-center justify-between text-xs text-orange-300">
            <span>Recommended Delivery ETA</span>
            <Clock className="h-4 w-4 text-orange-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-orange-300">
            {data ? `${data.kpis.recommendedDeliveryEtaMinutes}m` : '—'}
          </div>
          <div className="mt-0.5 text-[11px] text-orange-300/70">
            Dine-In Wait: {data ? `${data.kpis.recommendedDineInWaitMinutes}m` : '—'}
          </div>
        </div>
        <div className="rounded-xl border border-rose-900/50 bg-rose-950/20 p-4">
          <div className="flex items-center justify-between text-xs text-rose-300">
            <span>Bottleneck Stations</span>
            <Flame className="h-4 w-4 text-rose-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-rose-300">
            {data ? data.kpis.bottleneckStationsCount : '—'}
          </div>
          <div className="mt-0.5 text-[11px] text-rose-300/70">Warning or Critical load</div>
        </div>
        <div className="rounded-xl border border-amber-900/50 bg-amber-950/20 p-4">
          <div className="flex items-center justify-between text-xs text-amber-300">
            <span>Active Alerts</span>
            <AlertTriangle className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-amber-300">
            {data ? data.kpis.activeAlertsCount : '—'}
          </div>
          <div className="mt-0.5 text-[11px] text-amber-300/70">Pending kitchen mitigation</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Throttled Channels</span>
            <Gauge className="h-4 w-4 text-indigo-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {data ? data.kpis.throttledChannelsCount : '—'}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">Extended ETA or Busy-Paused</div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3">
        {(
          [
            { id: 'LIVE_FORECAST', label: 'Live Station SLA & Bottlenecks', icon: Activity },
            { id: 'DELIVERY_THROTTLE', label: 'Dynamic Delivery ETA & Throttling', icon: Gauge },
            { id: 'STATION_PROFILES', label: 'Station Capacity & SLA Rules', icon: Sliders },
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
                  ? 'bg-orange-500 text-slate-950 shadow-sm'
                  : 'border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: LIVE FORECAST & BOTTLENECKS */}
      {subTab === 'LIVE_FORECAST' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-7">
            {data && data.stationForecasts.length === 0 && (
              <div className="rounded-2xl border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
                No kitchen stations configured yet. Add stations and menu items so live station
                load can be measured from real KDS tickets.
              </div>
            )}
            {(data?.stationForecasts || []).map((st) => (
              <div
                key={st.stationCode}
                className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-white">{st.stationName}</div>
                    <div className="text-[11px] text-slate-400">
                      Queue: {st.activeTickets}/{st.maxConcurrentTickets} tickets • SLA Target:{' '}
                      {st.targetPrepMinutes}m • Forecast:{' '}
                      <span className="font-semibold text-white">{st.forecastedPrepMinutes}m</span>
                    </div>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                      st.riskLevel === 'OVERLOAD_CRITICAL'
                        ? 'bg-rose-500/20 text-rose-300'
                        : st.riskLevel === 'BOTTLENECK_WARNING'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-emerald-500/20 text-emerald-300'
                    }`}
                  >
                    {st.loadPct}% LOAD • {st.riskLevel.replace(/_/g, ' ')}
                  </span>
                </div>
                <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full transition-all ${
                      st.riskLevel === 'OVERLOAD_CRITICAL'
                        ? 'bg-rose-500'
                        : st.riskLevel === 'BOTTLENECK_WARNING'
                          ? 'bg-amber-500'
                          : 'bg-emerald-500'
                    }`}
                    style={{ width: `${Math.min(100, st.loadPct)}%` }}
                  />
                </div>
                <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
                  <span>{st.recommendedAction}</span>
                  <span className="font-mono text-slate-300">SLA {st.slaCompliancePct}%</span>
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-4 lg:col-span-5">
            <div className="flex items-center justify-between rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
              <div>
                <h3 className="text-sm font-bold text-white">Peak Bottleneck Alerts</h3>
                <p className="text-[11px] text-slate-400">
                  Scan active KDS stations and track mitigation actions.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleScanBottlenecks()}
                className="rounded-xl bg-amber-500 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400"
              >
                Scan Now
              </button>
            </div>

            {(data?.bottleneckAlerts || []).length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
                No bottleneck alerts logged yet. Click &ldquo;Scan Now&rdquo; to evaluate peak stations.
              </div>
            ) : (
              (data?.bottleneckAlerts || []).map((al) => (
                <div
                  key={al.id}
                  className="space-y-2 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        al.severity === 'CRITICAL'
                          ? 'bg-rose-500/20 text-rose-300'
                          : 'bg-amber-500/20 text-amber-300'
                      }`}
                    >
                      {al.severity} • {al.stationCode}
                    </span>
                    <span
                      className={`text-[11px] font-semibold ${
                        al.status === 'MITIGATED' ? 'text-emerald-400' : 'text-amber-300'
                      }`}
                    >
                      {al.status}
                    </span>
                  </div>
                  <p className="text-slate-300">{al.message}</p>
                  {al.status === 'ACTIVE' ? (
                    <button
                      type="button"
                      onClick={() => void handleMitigateAlert(al.id)}
                      className="rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500"
                    >
                      Mark Mitigated
                    </button>
                  ) : (
                    <div className="text-[11px] text-emerald-300/80">Action: {al.actionTaken}</div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 2: DELIVERY THROTTLING */}
      {subTab === 'DELIVERY_THROTTLE' && (
        <div className="space-y-6">
          {data && data.throttleChannels.length === 0 && (
            <div className="rounded-2xl border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
              No delivery channels configured yet. Connect direct delivery or an aggregator to
              manage ETA throttling here.
            </div>
          )}
          <div className="grid gap-4 md:grid-cols-2">
            {(data?.throttleChannels || []).map((ch) => (
              <div
                key={ch.channelCode}
                className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-5"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-sm font-bold text-white">{ch.channelName}</div>
                    <div className="text-[11px] text-slate-400">
                      Base ETA: {ch.baseEtaMinutes}m • Live ETA:{' '}
                      <span className="font-semibold text-orange-300">{ch.currentEtaMinutes}m</span>
                    </div>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                      ch.throttleStatus === 'PAUSED_BUSY'
                        ? 'bg-rose-500/20 text-rose-300'
                        : ch.throttleStatus === 'EXTENDED_ETA'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-emerald-500/20 text-emerald-300'
                    }`}
                  >
                    {ch.throttleStatus.replace(/_/g, ' ')}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void handleApplyThrottle(ch.channelCode, 'NORMAL', 0, 'Kitchen queue cleared')
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-700/50 bg-emerald-950/40 px-3 py-1.5 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-900/50"
                  >
                    <PlayCircle className="h-3.5 w-3.5" />
                    Normal ({ch.baseEtaMinutes}m)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleApplyThrottle(
                        ch.channelCode,
                        'EXTENDED_ETA',
                        15,
                        'Manual +15m peak dinner buffer'
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-700/50 bg-amber-950/40 px-3 py-1.5 text-[11px] font-semibold text-amber-300 hover:bg-amber-900/50"
                  >
                    <Clock className="h-3.5 w-3.5" />
                    +15m Buffer
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleApplyThrottle(
                        ch.channelCode,
                        'PAUSED_BUSY',
                        30,
                        'Kitchen overload busy-mode pause'
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-700/50 bg-rose-950/40 px-3 py-1.5 text-[11px] font-semibold text-rose-300 hover:bg-rose-900/50"
                  >
                    <PauseCircle className="h-3.5 w-3.5" />
                    Pause Busy
                  </button>
                </div>
              </div>
            ))}
          </div>

          {data && data.throttleLogs.length === 0 && data.throttleChannels.length > 0 && (
            <p className="text-xs text-slate-500">
              No throttle changes recorded yet — the audit trail fills in when an ETA buffer or
              busy-pause is applied.
            </p>
          )}
          {(data?.throttleLogs || []).length > 0 && (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
              <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-400">
                Throttle Audit Trail
              </h3>
              <div className="space-y-2 text-xs">
                {(data?.throttleLogs || []).slice(0, 8).map((log) => (
                  <div
                    key={log.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2"
                  >
                    <div>
                      <span className="font-semibold text-white">{log.channelCode}</span>:{' '}
                      <span className="text-slate-400">{log.previousStatus}</span> →{' '}
                      <span className="font-semibold text-orange-300">{log.newStatus}</span> (+
                      {log.extraThrottleMinutes}m)
                    </div>
                    <div className="text-[11px] text-slate-400">
                      [{log.mode}] {log.reason}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: STATION CAPACITY PROFILES */}
      {subTab === 'STATION_PROFILES' && (
        <div className="grid gap-4 md:grid-cols-2">
          {data && data.stationProfiles.length === 0 && (
            <div className="rounded-2xl border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500 md:col-span-2">
              No station SLA profiles yet. Profiles appear once kitchen stations are set up for
              this branch.
            </div>
          )}
          {(data?.stationProfiles || []).map((st) => {
            const draft = stationDrafts[st.stationCode] || st;
            const updateDraft = (patch: Partial<KitchenStationSlaProfile>) =>
              setStationDrafts((prev) => ({
                ...prev,
                [st.stationCode]: { ...draft, ...patch },
              }));
            return (
              <div
                key={st.stationCode}
                className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-white">{st.stationName}</span>
                  <span className="font-mono text-[11px] text-slate-400">{st.stationCode}</span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-slate-400">Max Concurrent Tickets</label>
                    <input
                      type="number"
                      min={1}
                      value={draft.maxConcurrentTickets}
                      onChange={(e) => updateDraft({ maxConcurrentTickets: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400">Target Prep SLA (min)</label>
                    <input
                      type="number"
                      min={2}
                      value={draft.targetPrepMinutes}
                      onChange={(e) => updateDraft({ targetPrepMinutes: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400">Warning Load %</label>
                    <input
                      type="number"
                      min={30}
                      max={100}
                      value={draft.warningLoadPct}
                      onChange={(e) => updateDraft({ warningLoadPct: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400">Critical Load %</label>
                    <input
                      type="number"
                      min={50}
                      max={150}
                      value={draft.criticalLoadPct}
                      onChange={(e) => updateDraft({ criticalLoadPct: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
                    />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSaveStation(st.stationCode)}
                  className="w-full rounded-xl border border-orange-500/40 bg-orange-500/15 py-2 text-xs font-semibold text-orange-200 hover:bg-orange-500/25"
                >
                  Save {st.stationCode} SLA Profile
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
