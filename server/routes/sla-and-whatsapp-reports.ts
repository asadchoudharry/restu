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
      restaurantName: 'Zill Bill Flagship Restaurant',
      dateLabel: new Date().toISOString().slice(0, 10),
      totalOrders: 48,
      grossSalesPaisa: 18450000,
      cashSalesPaisa: 9600000,
      digitalSalesPaisa: 8850000,
      lowStockItems: ['Chicken Boneless', 'Cooking Oil'],
      closeZVariancePaisa: 0,
      uptimePct: metrics.uptimePct,
      openIncidentsCount: listIncidents().filter((i) => i.status === 'OPEN').length,
    };
  };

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
