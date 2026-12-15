import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';

export type StationRiskLevel = 'HEALTHY' | 'BOTTLENECK_WARNING' | 'OVERLOAD_CRITICAL';
export type ThrottleStatus = 'NORMAL' | 'EXTENDED_ETA' | 'PAUSED_BUSY';
export type DeliveryChannelCode = 'DIRECT_DELIVERY' | 'FOODPANDA' | 'YANGO_FOOD' | 'KRAVE_MART';

export interface KitchenStationSlaProfile {
  stationCode: string;
  stationName: string;
  maxConcurrentTickets: number;
  targetPrepMinutes: number;
  warningLoadPct: number;
  criticalLoadPct: number;
  baseQueueTickets: number;
  avgActualPrepMinutes: number;
  updatedAt: string;
}

export interface StationSlaForecastRow {
  stationCode: string;
  stationName: string;
  activeTickets: number;
  maxConcurrentTickets: number;
  loadPct: number;
  targetPrepMinutes: number;
  forecastedPrepMinutes: number;
  slaCompliancePct: number;
  riskLevel: StationRiskLevel;
  recommendedAction: string;
}

export interface KitchenBottleneckAlert {
  id: string;
  stationCode: string;
  stationName: string;
  severity: 'WARNING' | 'CRITICAL';
  loadPct: number;
  forecastedPrepMinutes: number;
  message: string;
  status: 'ACTIVE' | 'MITIGATED';
  actionTaken?: string;
  mitigatedAt?: string;
  createdAt: string;
}

export interface DeliveryThrottleChannel {
  channelCode: DeliveryChannelCode;
  channelName: string;
  baseEtaMinutes: number;
  extraThrottleMinutes: number;
  currentEtaMinutes: number;
  throttleStatus: ThrottleStatus;
  autoThrottleEnabled: boolean;
  lastUpdatedAt: string;
}

export interface ThrottleAuditLog {
  id: string;
  channelCode: DeliveryChannelCode;
  previousStatus: ThrottleStatus;
  newStatus: ThrottleStatus;
  extraThrottleMinutes: number;
  reason: string;
  mode: 'MANUAL' | 'AUTO_PEAK';
  createdAt: string;
}

export interface TenantKitchenSlaState {
  stations: KitchenStationSlaProfile[];
  alerts: KitchenBottleneckAlert[];
  channels: DeliveryThrottleChannel[];
  throttleLogs: ThrottleAuditLog[];
}

const tenantStates = new DurableTenantStore<TenantKitchenSlaState>('kitchen_sla_throttle');

function createDefaultStations(): KitchenStationSlaProfile[] {
  const now = new Date().toISOString();
  return [
    {
      stationCode: 'GRILL_BBQ',
      stationName: 'Live Charcoal BBQ & Grill',
      maxConcurrentTickets: 10,
      targetPrepMinutes: 18,
      warningLoadPct: 75,
      criticalLoadPct: 95,
      baseQueueTickets: 10, // Peak overload sample
      avgActualPrepMinutes: 23,
      updatedAt: now,
    },
    {
      stationCode: 'KARAHI_WOK',
      stationName: 'Karahi & Handi Burners',
      maxConcurrentTickets: 12,
      targetPrepMinutes: 20,
      warningLoadPct: 75,
      criticalLoadPct: 95,
      baseQueueTickets: 9, // Warning load (75%)
      avgActualPrepMinutes: 22,
      updatedAt: now,
    },
    {
      stationCode: 'TANDOOR',
      stationName: 'Clay Tandoor & Naan Oven',
      maxConcurrentTickets: 16,
      targetPrepMinutes: 10,
      warningLoadPct: 80,
      criticalLoadPct: 95,
      baseQueueTickets: 8,
      avgActualPrepMinutes: 9,
      updatedAt: now,
    },
    {
      stationCode: 'FRYER_FAST',
      stationName: 'Fryer & Burger Line',
      maxConcurrentTickets: 14,
      targetPrepMinutes: 12,
      warningLoadPct: 75,
      criticalLoadPct: 95,
      baseQueueTickets: 6,
      avgActualPrepMinutes: 11,
      updatedAt: now,
    },
    {
      stationCode: 'BEVERAGE_DESSERT',
      stationName: 'Bar, Shakes & Desserts',
      maxConcurrentTickets: 15,
      targetPrepMinutes: 8,
      warningLoadPct: 80,
      criticalLoadPct: 95,
      baseQueueTickets: 5,
      avgActualPrepMinutes: 7,
      updatedAt: now,
    },
  ];
}

function createDefaultChannels(): DeliveryThrottleChannel[] {
  const now = new Date().toISOString();
  return [
    {
      channelCode: 'DIRECT_DELIVERY',
      channelName: 'Direct Website / WhatsApp Delivery',
      baseEtaMinutes: 35,
      extraThrottleMinutes: 0,
      currentEtaMinutes: 35,
      throttleStatus: 'NORMAL',
      autoThrottleEnabled: true,
      lastUpdatedAt: now,
    },
    {
      channelCode: 'FOODPANDA',
      channelName: 'Foodpanda Delivery',
      baseEtaMinutes: 35,
      extraThrottleMinutes: 0,
      currentEtaMinutes: 35,
      throttleStatus: 'NORMAL',
      autoThrottleEnabled: true,
      lastUpdatedAt: now,
    },
    {
      channelCode: 'YANGO_FOOD',
      channelName: 'Yango Food',
      baseEtaMinutes: 35,
      extraThrottleMinutes: 0,
      currentEtaMinutes: 35,
      throttleStatus: 'NORMAL',
      autoThrottleEnabled: true,
      lastUpdatedAt: now,
    },
    {
      channelCode: 'KRAVE_MART',
      channelName: 'Krave Mart Express',
      baseEtaMinutes: 30,
      extraThrottleMinutes: 0,
      currentEtaMinutes: 30,
      throttleStatus: 'NORMAL',
      autoThrottleEnabled: true,
      lastUpdatedAt: now,
    },
  ];
}

export function getTenantKitchenSlaState(tenantId: string): TenantKitchenSlaState {
  let state = tenantStates.get(tenantId);
  if (!state) {
    state = {
      stations: createDefaultStations(),
      alerts: [],
      channels: createDefaultChannels(),
      throttleLogs: [],
    };
    tenantStates.set(tenantId, state);
    state = tenantStates.get(tenantId)!;
  }
  return state;
}

export function buildKitchenSlaForecast(
  state: TenantKitchenSlaState,
  db: RektrsDatabase
): {
  stationForecasts: StationSlaForecastRow[];
  avgPrepMinutes: number;
  recommendedDeliveryEtaMinutes: number;
  recommendedDineInWaitMinutes: number;
  slaCompliancePct: number;
  bottleneckStationsCount: number;
} {
  const activeKds = db.kdsTickets.filter(
    (t) => t.status === 'ACTIVE' || t.status === 'HOLD_FOR_RIDER'
  );

  const stationForecasts: StationSlaForecastRow[] = state.stations.map((st) => {
    const liveMatches = activeKds.filter((t) => {
      const f = (t.stationFilter || '').toUpperCase();
      return f === 'ALL' || f.includes(st.stationCode.split('_')[0] || st.stationCode);
    }).length;

    const activeTickets = st.baseQueueTickets + liveMatches;
    const loadPct = Math.round((activeTickets / Math.max(1, st.maxConcurrentTickets)) * 100);
    const overflowTickets = Math.max(0, activeTickets - Math.floor(st.maxConcurrentTickets * 0.7));
    const queueDelayMinutes = Math.round(overflowTickets * 2.5);
    const forecastedPrepMinutes = Math.max(
      st.targetPrepMinutes,
      Math.round((st.avgActualPrepMinutes + st.targetPrepMinutes) / 2) + queueDelayMinutes
    );

    let riskLevel: StationRiskLevel = 'HEALTHY';
    let recommendedAction = 'Operating within target SLA window.';
    if (loadPct >= st.criticalLoadPct) {
      riskLevel = 'OVERLOAD_CRITICAL';
      recommendedAction = 'Extend delivery ETA +15m or pause low-margin aggregator intake.';
    } else if (loadPct >= st.warningLoadPct) {
      riskLevel = 'BOTTLENECK_WARNING';
      recommendedAction = 'Reassign prep helper & add +10m delivery ETA buffer.';
    }

    const overRatio = Math.max(0, (forecastedPrepMinutes - st.targetPrepMinutes) / Math.max(1, st.targetPrepMinutes));
    const slaCompliancePct = Math.max(40, Math.min(100, Math.round(100 - overRatio * 45)));

    return {
      stationCode: st.stationCode,
      stationName: st.stationName,
      activeTickets,
      maxConcurrentTickets: st.maxConcurrentTickets,
      loadPct,
      targetPrepMinutes: st.targetPrepMinutes,
      forecastedPrepMinutes,
      slaCompliancePct,
      riskLevel,
      recommendedAction,
    };
  });

  const avgPrepMinutes =
    stationForecasts.length > 0
      ? Math.round(
          stationForecasts.reduce((s, r) => s + r.forecastedPrepMinutes, 0) / stationForecasts.length
        )
      : 15;
  const maxPrepMinutes =
    stationForecasts.length > 0
      ? Math.max(...stationForecasts.map((r) => r.forecastedPrepMinutes))
      : 15;
  const slaCompliancePct =
    stationForecasts.length > 0
      ? Math.round(
          stationForecasts.reduce((s, r) => s + r.slaCompliancePct, 0) / stationForecasts.length
        )
      : 100;
  const bottleneckStationsCount = stationForecasts.filter((r) => r.riskLevel !== 'HEALTHY').length;

  const recommendedDeliveryEtaMinutes = Math.ceil((maxPrepMinutes + 20) / 5) * 5;
  const recommendedDineInWaitMinutes = Math.ceil(maxPrepMinutes / 5) * 5;

  return {
    stationForecasts,
    avgPrepMinutes,
    recommendedDeliveryEtaMinutes,
    recommendedDineInWaitMinutes,
    slaCompliancePct,
    bottleneckStationsCount,
  };
}

export function upsertStationSlaProfile(
  state: TenantKitchenSlaState,
  input: {
    stationCode?: string;
    stationName?: string;
    maxConcurrentTickets?: number;
    targetPrepMinutes?: number;
    warningLoadPct?: number;
    criticalLoadPct?: number;
    baseQueueTickets?: number;
  }
): { ok: true; station: KitchenStationSlaProfile } | { ok: false; error: string } {
  const code = String(input.stationCode || '').trim().toUpperCase();
  if (!code) {
    return { ok: false, error: 'stationCode is required.' };
  }

  const maxConcurrentTickets = Math.round(Number(input.maxConcurrentTickets));
  const targetPrepMinutes = Math.round(Number(input.targetPrepMinutes));
  const warningLoadPct = Math.round(Number(input.warningLoadPct ?? 75));
  const criticalLoadPct = Math.round(Number(input.criticalLoadPct ?? 95));

  if (!Number.isFinite(maxConcurrentTickets) || maxConcurrentTickets < 1) {
    return { ok: false, error: 'maxConcurrentTickets must be >= 1.' };
  }
  if (!Number.isFinite(targetPrepMinutes) || targetPrepMinutes < 2) {
    return { ok: false, error: 'targetPrepMinutes must be >= 2.' };
  }
  if (warningLoadPct < 30 || warningLoadPct >= criticalLoadPct || criticalLoadPct > 150) {
    return { ok: false, error: 'warningLoadPct must be >= 30 and less than criticalLoadPct.' };
  }

  const now = new Date().toISOString();
  const existing = state.stations.find((s) => s.stationCode === code);
  if (existing) {
    existing.stationName = String(input.stationName || existing.stationName).trim();
    existing.maxConcurrentTickets = maxConcurrentTickets;
    existing.targetPrepMinutes = targetPrepMinutes;
    existing.warningLoadPct = warningLoadPct;
    existing.criticalLoadPct = criticalLoadPct;
    if (input.baseQueueTickets !== undefined && Number.isFinite(Number(input.baseQueueTickets))) {
      existing.baseQueueTickets = Math.max(0, Math.round(Number(input.baseQueueTickets)));
    }
    existing.updatedAt = now;
    return { ok: true, station: existing };
  }

  const created: KitchenStationSlaProfile = {
    stationCode: code,
    stationName: String(input.stationName || code).trim(),
    maxConcurrentTickets,
    targetPrepMinutes,
    warningLoadPct,
    criticalLoadPct,
    baseQueueTickets: Math.max(0, Math.round(Number(input.baseQueueTickets ?? 0))),
    avgActualPrepMinutes: targetPrepMinutes,
    updatedAt: now,
  };
  state.stations.push(created);
  return { ok: true, station: created };
}

export function scanAndLogBottleneckAlerts(
  state: TenantKitchenSlaState,
  db: RektrsDatabase
): { newAlerts: KitchenBottleneckAlert[]; activeAlerts: KitchenBottleneckAlert[] } {
  const { stationForecasts } = buildKitchenSlaForecast(state, db);
  const newAlerts: KitchenBottleneckAlert[] = [];
  const now = new Date().toISOString();

  for (const row of stationForecasts) {
    if (row.riskLevel === 'HEALTHY') continue;
    const alreadyActive = state.alerts.find(
      (a) => a.stationCode === row.stationCode && a.status === 'ACTIVE'
    );
    if (alreadyActive) {
      alreadyActive.loadPct = row.loadPct;
      alreadyActive.forecastedPrepMinutes = row.forecastedPrepMinutes;
      alreadyActive.severity = row.riskLevel === 'OVERLOAD_CRITICAL' ? 'CRITICAL' : 'WARNING';
      continue;
    }

    const alert: KitchenBottleneckAlert = {
      id: `kba-${crypto.randomUUID().slice(0, 8)}`,
      stationCode: row.stationCode,
      stationName: row.stationName,
      severity: row.riskLevel === 'OVERLOAD_CRITICAL' ? 'CRITICAL' : 'WARNING',
      loadPct: row.loadPct,
      forecastedPrepMinutes: row.forecastedPrepMinutes,
      message: `${row.stationName} at ${row.loadPct}% load (${row.forecastedPrepMinutes}m forecast vs ${row.targetPrepMinutes}m SLA). ${row.recommendedAction}`,
      status: 'ACTIVE',
      createdAt: now,
    };
    state.alerts.unshift(alert);
    newAlerts.push(alert);
  }

  return {
    newAlerts,
    activeAlerts: state.alerts.filter((a) => a.status === 'ACTIVE'),
  };
}

export function acknowledgeBottleneckAlert(
  state: TenantKitchenSlaState,
  alertId: string,
  actionTaken?: string
):
  | { ok: true; alert: KitchenBottleneckAlert }
  | { ok: false; code: 'NOT_FOUND' | 'ALREADY_MITIGATED'; error: string } {
  const alert = state.alerts.find((a) => a.id === alertId);
  if (!alert) {
    return { ok: false, code: 'NOT_FOUND', error: 'Bottleneck alert not found.' };
  }
  if (alert.status === 'MITIGATED') {
    return { ok: false, code: 'ALREADY_MITIGATED', error: 'Alert has already been mitigated.' };
  }

  alert.status = 'MITIGATED';
  alert.actionTaken = String(actionTaken || 'Rebalanced station prep crew & adjusted delivery ETA').trim();
  alert.mitigatedAt = new Date().toISOString();
  return { ok: true, alert };
}

export function applyDynamicDeliveryThrottle(
  state: TenantKitchenSlaState,
  db: RektrsDatabase,
  input: {
    channelCode?: DeliveryChannelCode;
    throttleStatus?: ThrottleStatus;
    extraThrottleMinutes?: number;
    autoThrottleEnabled?: boolean;
    reason?: string;
    mode?: 'MANUAL' | 'AUTO_PEAK';
  }
): { ok: true; channel: DeliveryThrottleChannel; log: ThrottleAuditLog } | { ok: false; error: string } {
  const channel = state.channels.find((c) => c.channelCode === input.channelCode);
  if (!channel) {
    return { ok: false, error: 'Invalid delivery channelCode.' };
  }

  const nextStatus: ThrottleStatus = input.throttleStatus || channel.throttleStatus;
  if (!['NORMAL', 'EXTENDED_ETA', 'PAUSED_BUSY'].includes(nextStatus)) {
    return { ok: false, error: 'Invalid throttleStatus.' };
  }

  const extraMins =
    nextStatus === 'NORMAL'
      ? 0
      : Math.max(0, Math.min(90, Math.round(Number(input.extraThrottleMinutes ?? 15))));

  const prevStatus = channel.throttleStatus;
  const now = new Date().toISOString();

  channel.throttleStatus = nextStatus;
  channel.extraThrottleMinutes = extraMins;
  channel.currentEtaMinutes = channel.baseEtaMinutes + extraMins;
  if (typeof input.autoThrottleEnabled === 'boolean') {
    channel.autoThrottleEnabled = input.autoThrottleEnabled;
  }
  channel.lastUpdatedAt = now;

  // Live sync with db.aggregators for aggregator channels
  const agg = db.aggregators.find((a) => a.id === channel.channelCode);
  if (agg) {
    agg.paused = nextStatus === 'PAUSED_BUSY';
  }

  const log: ThrottleAuditLog = {
    id: `thr-${crypto.randomUUID().slice(0, 8)}`,
    channelCode: channel.channelCode,
    previousStatus: prevStatus,
    newStatus: nextStatus,
    extraThrottleMinutes: extraMins,
    reason: String(input.reason || 'Peak kitchen load adjustment').trim(),
    mode: input.mode || 'MANUAL',
    createdAt: now,
  };
  state.throttleLogs.unshift(log);

  return { ok: true, channel, log };
}

export function autoApplyPeakThrottling(
  state: TenantKitchenSlaState,
  db: RektrsDatabase
): {
  modeApplied: 'CRITICAL_THROTTLE' | 'WARNING_BUFFER' | 'NORMAL_RESTORED';
  updatedChannels: DeliveryThrottleChannel[];
} {
  const { stationForecasts } = buildKitchenSlaForecast(state, db);
  const criticalCount = stationForecasts.filter((s) => s.riskLevel === 'OVERLOAD_CRITICAL').length;
  const warningCount = stationForecasts.filter((s) => s.riskLevel === 'BOTTLENECK_WARNING').length;

  const updatedChannels: DeliveryThrottleChannel[] = [];
  let modeApplied: 'CRITICAL_THROTTLE' | 'WARNING_BUFFER' | 'NORMAL_RESTORED' = 'NORMAL_RESTORED';

  if (criticalCount >= 1) {
    modeApplied = 'CRITICAL_THROTTLE';
    for (const ch of state.channels) {
      if (!ch.autoThrottleEnabled) continue;
      const shouldPause = criticalCount >= 2 && ch.channelCode !== 'DIRECT_DELIVERY';
      const res = applyDynamicDeliveryThrottle(state, db, {
        channelCode: ch.channelCode,
        throttleStatus: shouldPause ? 'PAUSED_BUSY' : 'EXTENDED_ETA',
        extraThrottleMinutes: shouldPause ? 30 : 15,
        reason: `Auto-Peak: ${criticalCount} critical kitchen station(s)`,
        mode: 'AUTO_PEAK',
      });
      if (res.ok) updatedChannels.push(res.channel);
    }
  } else if (warningCount >= 1) {
    modeApplied = 'WARNING_BUFFER';
    for (const ch of state.channels) {
      if (!ch.autoThrottleEnabled) continue;
      const res = applyDynamicDeliveryThrottle(state, db, {
        channelCode: ch.channelCode,
        throttleStatus: 'EXTENDED_ETA',
        extraThrottleMinutes: 10,
        reason: `Auto-Peak: ${warningCount} warning kitchen station(s)`,
        mode: 'AUTO_PEAK',
      });
      if (res.ok) updatedChannels.push(res.channel);
    }
  } else {
    modeApplied = 'NORMAL_RESTORED';
    for (const ch of state.channels) {
      if (!ch.autoThrottleEnabled) continue;
      const res = applyDynamicDeliveryThrottle(state, db, {
        channelCode: ch.channelCode,
        throttleStatus: 'NORMAL',
        extraThrottleMinutes: 0,
        reason: 'Auto-Peak: All kitchen stations healthy',
        mode: 'AUTO_PEAK',
      });
      if (res.ok) updatedChannels.push(res.channel);
    }
  }

  return { modeApplied, updatedChannels };
}
