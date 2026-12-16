import express, { type Request, type Response } from 'express';
import {
  computeSlaMetrics,
  dispatchDailyWhatsappDigest,
  formatDailyWhatsappDigest,
  getSlaConfig,
  listIncidents,
  listWhatsappReportLogs,
  recordDetectedError,
  resolveIncident,
  updateSlaConfig,
  type DailyReportSnapshot,
  type SlaConfig,
} from '../services/sla-and-whatsapp-reports.ts';

export function createSlaAndWhatsappRouter(deps?: {
  buildLiveSnapshot?: () => DailyReportSnapshot;
}) {
  const router = express.Router();

  const getSnapshot = (): DailyReportSnapshot => {
    if (deps?.buildLiveSnapshot) return deps.buildLiveSnapshot();
    const metrics = computeSlaMetrics();
    return {
      restaurantName: 'Zill Bill',
      dateLabel: new Date().toISOString().slice(0, 10),
      totalOrders: 0,
      grossSalesPaisa: 0,
      cashSalesPaisa: 0,
      digitalSalesPaisa: 0,
      lowStockItems: [],
      closeZVariancePaisa: 0,
      uptimePct: metrics.uptimePct,
      openIncidentsCount: listIncidents().filter((i) => i.status === 'OPEN').length,
    };
  };

  // Public System Status Page feed (PRD 5.1 #20 — sanitized, no internal stacks or tenant PII)
  router.get('/public-status', (_req: Request, res: Response) => {
    const metrics = computeSlaMetrics();
    const recentIncidents = listIncidents().slice(0, 10).map((inc) => ({
      id: inc.id,
      severity: inc.severity,
      title: inc.message,
      status: inc.status,
      detectedAt: inc.detectedAt,
      resolvedAt: inc.resolvedAt,
    }));
    const overallStatus =
      metrics.uptimePct >= 99.5
        ? 'OPERATIONAL'
        : metrics.uptimePct >= 95
        ? 'DEGRADED_PERFORMANCE'
        : 'PARTIAL_OUTAGE';

    res.json({
      overallStatus,
      updatedAt: new Date().toISOString(),
      slaTargetPct: metrics.slaTargetPct,
      uptimePct: metrics.uptimePct,
      avgLatencyMs: metrics.avgLatencyMs,
      p95LatencyMs: metrics.p95LatencyMs,
      components: [
        { id: 'pos-api', name: 'POS & KDS Core API', region: 'Measured on this service', status: overallStatus, uptimePct: metrics.uptimePct },
        { id: 'saas-portal', name: 'Zill Bill SaaS Portal', region: 'Not independently monitored', status: 'NOT_MONITORED', uptimePct: null },
        { id: 'payments', name: 'Payment Gateways', region: 'Provider status not monitored here', status: 'NOT_MONITORED', uptimePct: null },
        { id: 'fiscal', name: 'Fiscal Compliance Providers', region: 'Provider status not monitored here', status: 'NOT_MONITORED', uptimePct: null },
        { id: 'aggregators', name: 'Aggregator Middleware', region: 'Provider status not monitored here', status: 'NOT_MONITORED', uptimePct: null },
        { id: 'sendqon', name: 'Sendqon Notifications', region: 'Provider status not monitored here', status: 'NOT_MONITORED', uptimePct: null },
      ],
      incidents: recentIncidents,
    });
  });

  router.use((req: Request, res: Response, next) => {
    const role = (req as Request & { sessionUser?: { role?: string } }).sessionUser?.role;
    if (role !== 'PLATFORM_ADMIN') { res.status(403).json({ error: 'MASTER_ADMIN_REQUIRED', message: 'Master admin sign-in is required for this page.' }); return; }
    next();
  });

  router.get('/summary', (_req: Request, res: Response) => {
    const metrics = computeSlaMetrics();
    const snap = getSnapshot();
    res.json({
      metrics,
      config: getSlaConfig(),
      incidents: listIncidents(),
      reportLogs: listWhatsappReportLogs(),
      dailyReportPreview: formatDailyWhatsappDigest(snap),
    });
  });

  router.put('/config', (req: Request, res: Response) => {
    const updated = updateSlaConfig((req.body || {}) as Partial<SlaConfig>);
    res.json({ ok: true, config: updated });
  });

  router.post('/incidents/simulate-error', (req: Request, res: Response) => {
    if (process.env.NODE_ENV === 'production' && process.env.ALLOW_SANDBOX_SIMULATORS !== 'true') {
      res.status(403).json({ error: 'SIMULATOR_DISABLED_IN_PRODUCTION', message: 'Incident simulation is disabled in production.' });
      return;
    }
    const body = (req.body || {}) as {
      source?: 'HTTP_5XX' | 'VOID_SPIKE' | 'CLOSE_Z_VARIANCE' | 'STOCKOUT';
      message?: string;
    };
    const source = body.source || 'HTTP_5XX';
    const incident = recordDetectedError({
      source,
      severity: 'CRITICAL',
      code: `${source}_DETECTED`,
      message:
        body.message?.trim() ||
        (source === 'VOID_SPIKE'
          ? 'Unusual POS void spike detected (4 post-cook voids in 15 mins).'
          : source === 'CLOSE_Z_VARIANCE'
            ? 'Blind Close-Z cash drawer variance exceeded Rs 2,500 threshold.'
            : 'Simulated 500 server exception on /api/v1/orders for auto-alert verification.'),
      route: '/api/v1/orders',
    });
    res.status(201).json({ incident, incidents: listIncidents(), reportLogs: listWhatsappReportLogs() });
  });

  router.post('/incidents/:id/resolve', (req: Request, res: Response) => {
    const inc = resolveIncident(req.params.id);
    if (!inc) {
      res.status(404).json({ error: 'INCIDENT_NOT_FOUND' });
      return;
    }
    res.json({ incident: inc, incidents: listIncidents() });
  });

  router.post('/reports/send-daily-now', (req: Request, res: Response) => {
    const { phone } = (req.body || {}) as { phone?: string };
    const snap = getSnapshot();
    const log = dispatchDailyWhatsappDigest(snap, phone);
    res.status(201).json({ log, reportLogs: listWhatsappReportLogs() });
  });

  return router;
}
