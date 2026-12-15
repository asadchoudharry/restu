import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  acknowledgeBottleneckAlert,
  applyDynamicDeliveryThrottle,
  autoApplyPeakThrottling,
  buildKitchenSlaForecast,
  getTenantKitchenSlaState,
  scanAndLogBottleneckAlerts,
  upsertStationSlaProfile,
} from '../services/kitchen-sla-throttle-engine.ts';

export function createKitchenSlaThrottleRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  router.get('/overview', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantKitchenSlaState(scope.tenantId);
    const forecast = buildKitchenSlaForecast(state, scope.db);
    const activeAlertsCount = state.alerts.filter((a) => a.status === 'ACTIVE').length;
    const throttledChannelsCount = state.channels.filter((c) => c.throttleStatus !== 'NORMAL').length;

    res.json({
      ok: true,
      kpis: {
        avgPrepMinutes: forecast.avgPrepMinutes,
        recommendedDeliveryEtaMinutes: forecast.recommendedDeliveryEtaMinutes,
        recommendedDineInWaitMinutes: forecast.recommendedDineInWaitMinutes,
        slaCompliancePct: forecast.slaCompliancePct,
        bottleneckStationsCount: forecast.bottleneckStationsCount,
        activeAlertsCount,
        throttledChannelsCount,
      },
      stationForecasts: forecast.stationForecasts,
      stationProfiles: state.stations,
      bottleneckAlerts: state.alerts,
      throttleChannels: state.channels,
      throttleLogs: state.throttleLogs,
    });
  });

  router.put('/stations', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantKitchenSlaState(scope.tenantId);
    const result = upsertStationSlaProfile(state, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/alerts/scan', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantKitchenSlaState(scope.tenantId);
    const result = scanAndLogBottleneckAlerts(state, scope.db);
    res.json({ ok: true, ...result });
  });

  router.patch('/alerts/:alertId/mitigate', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantKitchenSlaState(scope.tenantId);
    const result = acknowledgeBottleneckAlert(
      state,
      String(req.params.alertId || ''),
      typeof req.body?.actionTaken === 'string' ? req.body.actionTaken : undefined
    );
    if (!result.ok) {
      res.status(result.code === 'ALREADY_MITIGATED' ? 409 : 404).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/throttle/apply', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantKitchenSlaState(scope.tenantId);
    const result = applyDynamicDeliveryThrottle(state, scope.db, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/throttle/auto-balance', deps.adminOnly, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantKitchenSlaState(scope.tenantId);
    const result = autoApplyPeakThrottling(state, scope.db);
    res.json({ ok: true, ...result });
  });

  return router;
}
