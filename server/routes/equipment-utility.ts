import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  completeMaintenanceTicket,
  computePreventiveAlerts,
  createMaintenanceTicket,
  getTenantEquipmentUtilityState,
  logUtilityMeterReading,
  registerKitchenAsset,
  updateKitchenAssetStatus,
  UTILITY_LABELS,
  type UtilityType,
} from '../services/equipment-utility-engine.ts';

export function createEquipmentUtilityRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  router.get('/overview', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantEquipmentUtilityState(scope.tenantId);
    const alerts = computePreventiveAlerts(state);

    const openTicketsCount = state.tickets.filter((t) => t.status !== 'COMPLETED').length;
    const totalMaintenanceSpendPaisa = state.tickets
      .filter((t) => t.status === 'COMPLETED')
      .reduce((acc, t) => acc + t.costPaisa, 0);
    const totalUtilitySpendPaisa = state.utilityReadings.reduce((acc, r) => acc + r.totalCostPaisa, 0);

    const costByUtility: Record<UtilityType, { units: number; costPaisa: number }> = {
      ELECTRICITY_KWH: { units: 0, costPaisa: 0 },
      GAS_MMBTU_KG: { units: 0, costPaisa: 0 },
      DIESEL_LITERS: { units: 0, costPaisa: 0 },
      WATER_UNITS: { units: 0, costPaisa: 0 },
    };
    for (const r of state.utilityReadings) {
      costByUtility[r.utilityType].units = Number((costByUtility[r.utilityType].units + r.consumedUnits).toFixed(2));
      costByUtility[r.utilityType].costPaisa += r.totalCostPaisa;
    }

    const totalNetSalesPaisa = scope.db.orders
      .filter((o) => o.status !== 'VOIDED')
      .reduce((acc, o) => acc + (o.totalPaisa || 0), 0);
    const energyPctOfSales =
      totalNetSalesPaisa > 0
        ? Number(((totalUtilitySpendPaisa / totalNetSalesPaisa) * 100).toFixed(2))
        : 0;

    res.json({
      ok: true,
      utilityLabels: UTILITY_LABELS,
      kpis: {
        totalAssets: state.assets.length,
        operationalAssets: state.assets.filter((a) => a.status === 'OPERATIONAL').length,
        alertsCount: alerts.length,
        overdueCount: alerts.filter((a) => a.alertType === 'SERVICE_OVERDUE' || a.alertType === 'OUT_OF_ORDER').length,
        openTicketsCount,
        totalMaintenanceSpendPaisa,
        totalUtilitySpendPaisa,
        energyPctOfSales,
      },
      costByUtility,
      alerts,
      assets: state.assets,
      tickets: state.tickets,
      utilityReadings: state.utilityReadings,
    });
  });

  router.post('/assets', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantEquipmentUtilityState(scope.tenantId);
    const result = registerKitchenAsset(state, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.patch('/assets/:id/status', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantEquipmentUtilityState(scope.tenantId);
    const result = updateKitchenAssetStatus(state, req.params.id, req.body?.status);
    if (!result.ok) {
      res.status(result.error === 'ASSET_NOT_FOUND' ? 404 : 400).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/tickets', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantEquipmentUtilityState(scope.tenantId);
    const result = createMaintenanceTicket(state, {
      ...req.body,
      createdBy: req.body?.createdBy || scope.user?.name || 'Manager',
    });
    if (!result.ok) {
      res.status(result.error === 'ASSET_NOT_FOUND' ? 404 : 400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.patch('/tickets/:id/complete', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantEquipmentUtilityState(scope.tenantId);
    const result = completeMaintenanceTicket(state, scope.db, req.params.id, {
      costPaisa: Number(req.body?.costPaisa || 0),
      downtimeMinutes: Number(req.body?.downtimeMinutes || 0),
      resolutionNotes: String(req.body?.resolutionNotes || ''),
      paymentSource: req.body?.paymentSource === 'AP' ? 'AP' : 'CASH',
      completedBy: scope.user?.name || 'Manager',
    });
    if (!result.ok) {
      const code = result.error === 'TICKET_NOT_FOUND' ? 404 : result.error === 'ALREADY_COMPLETED' ? 409 : 400;
      res.status(code).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/utility-readings', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantEquipmentUtilityState(scope.tenantId);
    const result = logUtilityMeterReading(state, {
      ...req.body,
      loggedBy: req.body?.loggedBy || scope.user?.name || 'Supervisor',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  return router;
}
