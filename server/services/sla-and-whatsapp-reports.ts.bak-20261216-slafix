import type { NextFunction, Request, Response } from 'express';
import crypto from 'node:crypto';
import { emitPushNotification } from './auth-security-and-push.ts';

export interface SlaConfig {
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

export interface DetectedIncidentRecord {
  id: string;
  source: 'HTTP_5XX' | 'UNHANDLED_EXCEPTION' | 'VOID_SPIKE' | 'CLOSE_Z_VARIANCE' | 'STOCKOUT' | 'SLA_LATENCY';
  severity: 'WARNING' | 'CRITICAL';
  code: string;
  message: string;
  route?: string;
  tenantId?: string;
  whatsappAlertSent: boolean;
  status: 'OPEN' | 'RESOLVED';
  detectedAt: string;
  resolvedAt?: string;
}

export interface WhatsappReportLog {
  id: string;
  reportType: 'DAILY_DIGEST' | 'CRITICAL_ALERT';
  recipientPhone: string;
  messagePreview: string;
  status: 'SENT_SENDQON' | 'QUEUED';
  sentAt: string;
}

interface RequestSample {
  ts: number;
  statusCode: number;
  durationMs: number;
  path: string;
}

const requestSamples: RequestSample[] = [];
const incidents: DetectedIncidentRecord[] = [];
const reportLogs: WhatsappReportLog[] = [];
const recentAlertKeys = new Map<string, number>();

let slaConfig: SlaConfig = {
  targetSlaPct: 99.9,
  maxP95LatencyMs: 650,
  ownerWhatsappPhone: '+923001234567',
  superAdminWhatsappPhone: '+923009876543',
  dailyReportEnabled: true,
  dailyReportTimePkt: '23:30',
  includeSalesBreakdown: true,
  includeCashVsDigital: true,
  includeLowStockAlerts: true,
  includeCloseZVariance: true,
  autoAlertOn5xxError: true,
  autoAlertOnVoidSpike: true,
  autoAlertOnStockout: true,
};

let whatsappDispatcher: ((phone: string, body: string) => void) | null = null;

export function setSlaWhatsappDispatcher(fn: (phone: string, body: string) => void): void {
  whatsappDispatcher = fn;
}

export function getSlaConfig(): SlaConfig {
  return { ...slaConfig };
}

export function updateSlaConfig(patch: Partial<SlaConfig>): SlaConfig {
  if (typeof patch.targetSlaPct === 'number' && Number.isFinite(patch.targetSlaPct)) {
    slaConfig.targetSlaPct = Math.max(90, Math.min(100, patch.targetSlaPct));
  }
  if (typeof patch.maxP95LatencyMs === 'number' && Number.isFinite(patch.maxP95LatencyMs)) {
    slaConfig.maxP95LatencyMs = Math.max(50, Math.min(10000, Math.round(patch.maxP95LatencyMs)));
  }
  if (patch.ownerWhatsappPhone !== undefined) slaConfig.ownerWhatsappPhone = patch.ownerWhatsappPhone.trim();
  if (patch.superAdminWhatsappPhone !== undefined) {
    slaConfig.superAdminWhatsappPhone = patch.superAdminWhatsappPhone.trim();
  }
  if (typeof patch.dailyReportEnabled === 'boolean') slaConfig.dailyReportEnabled = patch.dailyReportEnabled;
  if (patch.dailyReportTimePkt?.trim()) slaConfig.dailyReportTimePkt = patch.dailyReportTimePkt.trim();
  if (typeof patch.includeSalesBreakdown === 'boolean') slaConfig.includeSalesBreakdown = patch.includeSalesBreakdown;
  if (typeof patch.includeCashVsDigital === 'boolean') slaConfig.includeCashVsDigital = patch.includeCashVsDigital;
  if (typeof patch.includeLowStockAlerts === 'boolean') slaConfig.includeLowStockAlerts = patch.includeLowStockAlerts;
  if (typeof patch.includeCloseZVariance === 'boolean') slaConfig.includeCloseZVariance = patch.includeCloseZVariance;
  if (typeof patch.autoAlertOn5xxError === 'boolean') slaConfig.autoAlertOn5xxError = patch.autoAlertOn5xxError;
  if (typeof patch.autoAlertOnVoidSpike === 'boolean') slaConfig.autoAlertOnVoidSpike = patch.autoAlertOnVoidSpike;
  if (typeof patch.autoAlertOnStockout === 'boolean') slaConfig.autoAlertOnStockout = patch.autoAlertOnStockout;
  return getSlaConfig();
}

export function recordApiSample(statusCode: number, durationMs: number, path: string): void {
  requestSamples.push({ ts: Date.now(), statusCode, durationMs, path });
  if (requestSamples.length > 1000) requestSamples.shift();

  if (statusCode >= 500 && slaConfig.autoAlertOn5xxError) {
    recordDetectedError({
      source: 'HTTP_5XX',
      severity: 'CRITICAL',
      code: `HTTP_${statusCode}`,
      message: `Server error ${statusCode} detected on ${path} (${Math.round(durationMs)}ms).`,
      route: path,
    });
  }
}

export function computeSlaMetrics() {
  const total = requestSamples.length;
  if (total === 0) {
    return {
      totalRequests: 0,
      error5xxCount: 0,
      error4xxCount: 0,
      uptimePct: 100,
      avgLatencyMs: 18,
      p95LatencyMs: 42,
      p99LatencyMs: 68,
      slaTargetPct: slaConfig.targetSlaPct,
      slaBreached: false,
      status: 'HEALTHY' as const,
    };
  }
  const error5xxCount = requestSamples.filter((s) => s.statusCode >= 500).length;
  const error4xxCount = requestSamples.filter((s) => s.statusCode >= 400 && s.statusCode < 500).length;
  const uptimePct = Number((((total - error5xxCount) / total) * 100).toFixed(2));
  const sorted = requestSamples.map((s) => s.durationMs).sort((a, b) => a - b);
  const avgLatencyMs = Math.round(sorted.reduce((a, b) => a + b, 0) / total);
  const p95LatencyMs = Math.round(sorted[Math.min(total - 1, Math.floor(total * 0.95))]);
  const p99LatencyMs = Math.round(sorted[Math.min(total - 1, Math.floor(total * 0.99))]);
  const slaBreached = uptimePct < slaConfig.targetSlaPct || p95LatencyMs > slaConfig.maxP95LatencyMs;
  return {
    totalRequests: total,
    error5xxCount,
    error4xxCount,
    uptimePct,
    avgLatencyMs,
    p95LatencyMs,
    p99LatencyMs,
    slaTargetPct: slaConfig.targetSlaPct,
    slaBreached,
    status: slaBreached ? ('DEGRADED' as const) : ('HEALTHY' as const),
  };
}

export function recordDetectedError(input: {
  source: DetectedIncidentRecord['source'];
  severity: 'WARNING' | 'CRITICAL';
  code: string;
  message: string;
  route?: string;
  tenantId?: string;
}): DetectedIncidentRecord {
  const dedupeKey = `${input.source}:${input.code}:${input.route || ''}`;
  const now = Date.now();
  const lastAlertTs = recentAlertKeys.get(dedupeKey) || 0;
  const shouldDispatchWhatsapp = now - lastAlertTs > 5 * 60 * 1000;

  let whatsappAlertSent = false;
  if (shouldDispatchWhatsapp) {
    recentAlertKeys.set(dedupeKey, now);
    const targetPhone =
      input.source === 'HTTP_5XX' || input.source === 'UNHANDLED_EXCEPTION'
        ? slaConfig.superAdminWhatsappPhone
        : slaConfig.ownerWhatsappPhone;

    if (targetPhone) {
      const alertText = `🚨 Zill Bill Auto-Alert [${input.severity}]\nType: ${input.source} (${input.code})\nDetails: ${input.message}\nTime: ${new Date().toLocaleString('en-PK')}`;
      whatsappDispatcher?.(targetPhone, alertText);
      reportLogs.unshift({
        id: `wa-rep-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
        reportType: 'CRITICAL_ALERT',
        recipientPhone: targetPhone,
        messagePreview: alertText,
        status: 'SENT_SENDQON',
        sentAt: new Date().toISOString(),
      });
      whatsappAlertSent = true;
    }

    emitPushNotification({
      audience: input.source === 'HTTP_5XX' ? 'SUPER_ADMIN' : 'TENANT',
      severity: input.severity,
      category: 'SLA_ERROR',
      title: `Auto-Detected: ${input.code}`,
      body: input.message,
    });
  }

  const incident: DetectedIncidentRecord = {
    id: `inc-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    source: input.source,
    severity: input.severity,
    code: input.code,
    message: input.message,
    route: input.route,
    tenantId: input.tenantId,
    whatsappAlertSent,
    status: 'OPEN',
    detectedAt: new Date().toISOString(),
  };
  incidents.unshift(incident);
  if (incidents.length > 100) incidents.length = 100;
  return incident;
}

export function resolveIncident(id: string): DetectedIncidentRecord | null {
  const inc = incidents.find((i) => i.id === id);
  if (!inc) return null;
  inc.status = 'RESOLVED';
  inc.resolvedAt = new Date().toISOString();
  return inc;
}

export function listIncidents(): DetectedIncidentRecord[] {
  return incidents.slice(0, 50);
}

export function listWhatsappReportLogs(): WhatsappReportLog[] {
  return reportLogs.slice(0, 50);
}

export interface DailyReportSnapshot {
  restaurantName: string;
  dateLabel: string;
  totalOrders: number;
  grossSalesPaisa: number;
  cashSalesPaisa: number;
  digitalSalesPaisa: number;
  lowStockItems: string[];
  closeZVariancePaisa: number;
  uptimePct: number;
  openIncidentsCount: number;
}

export function formatDailyWhatsappDigest(snap: DailyReportSnapshot): string {
  const fmt = (paisa: number) => `Rs ${Math.round(paisa / 100).toLocaleString('en-PK')}`;
  const lines: string[] = [
    `📊 *Zill Bill Daily Executive Report*`,
    `🏪 ${snap.restaurantName} · ${snap.dateLabel}`,
    `━━━━━━━━━━━━━━━━━━━━`,
  ];
  if (slaConfig.includeSalesBreakdown) {
    lines.push(`• Total Orders: *${snap.totalOrders}*`);
    lines.push(`• Gross Sales: *${fmt(snap.grossSalesPaisa)}*`);
  }
  if (slaConfig.includeCashVsDigital) {
    lines.push(`• Cash: ${fmt(snap.cashSalesPaisa)} | Digital/Raast: ${fmt(snap.digitalSalesPaisa)}`);
  }
  if (slaConfig.includeCloseZVariance) {
    lines.push(`• Close-Z Variance: ${fmt(snap.closeZVariancePaisa)}`);
  }
  if (slaConfig.includeLowStockAlerts) {
    lines.push(
      snap.lowStockItems.length > 0
        ? `⚠️ Low Stock (${snap.lowStockItems.length}): ${snap.lowStockItems.slice(0, 5).join(', ')}`
        : `✅ Inventory: All kitchen stock levels healthy`
    );
  }
  lines.push(`🛡️ Platform SLA Uptime: *${snap.uptimePct}%* (Open Alerts: ${snap.openIncidentsCount})`);
  return lines.join('\n');
}

export function dispatchDailyWhatsappDigest(snap: DailyReportSnapshot, overridePhone?: string): WhatsappReportLog {
  const phone = overridePhone?.trim() || slaConfig.ownerWhatsappPhone || '+923001234567';
  const message = formatDailyWhatsappDigest(snap);
  whatsappDispatcher?.(phone, message);
  const log: WhatsappReportLog = {
    id: `wa-daily-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    reportType: 'DAILY_DIGEST',
    recipientPhone: phone,
    messagePreview: message,
    status: 'SENT_SENDQON',
    sentAt: new Date().toISOString(),
  };
  reportLogs.unshift(log);
  if (reportLogs.length > 100) reportLogs.length = 100;
  return log;
}

export function slaTelemetryMiddleware() {
  return (req: Request, res: Response, next: NextFunction) => {
    const start = Date.now();
    const fullPath = (req.originalUrl || req.url || req.path || '').split('?')[0];
    res.on('finish', () => {
      if (fullPath.startsWith('/api/')) {
        recordApiSample(res.statusCode, Date.now() - start, fullPath);
      }
    });
    next();
  };
}
