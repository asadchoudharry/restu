import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  createPrepBatchLabel,
  discardPrepBatch,
  getTenantHaccpState,
  logEquipmentTemperature,
  recordTemperatureCorrectiveAction,
  submitHygieneChecklist,
  upsertAllergenNutrition,
  ZONE_THRESHOLDS,
} from '../services/haccp-food-safety-engine.ts';

export function createHaccpFoodSafetyRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  router.get('/overview', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantHaccpState(scope.tenantId);

    // Refresh expired status on active prep batches dynamically
    const now = Date.now();
    for (const b of state.prepBatches) {
      if (b.status === 'ACTIVE' && new Date(b.expiresAt).getTime() <= now) {
        b.status = 'EXPIRED';
      }
    }

    const totalLogs = state.temperatureLogs.length;
    const compliantLogs = state.temperatureLogs.filter((t) => t.isCompliant || t.status === 'CORRECTED').length;
    const tempCompliancePct = totalLogs > 0 ? Math.round((compliantLogs / totalLogs) * 100) : 100;
    const openBreachesCount = state.temperatureLogs.filter((t) => t.status === 'BREACH_OPEN').length;
    const expiredBatchesCount = state.prepBatches.filter((b) => b.status === 'EXPIRED').length;
    const taggedNutritionCount = Object.keys(state.allergenMatrix).length;

    res.json({
      ok: true,
      stats: {
        tempCompliancePct,
        openBreachesCount,
        activeBatchesCount: state.prepBatches.filter((b) => b.status === 'ACTIVE').length,
        expiredBatchesCount,
        hygieneChecklistsCount: state.hygieneChecklists.length,
        taggedNutritionCount,
      },
      zoneThresholds: ZONE_THRESHOLDS,
      temperatureLogs: state.temperatureLogs.slice(0, 100),
      prepBatches: state.prepBatches.slice(0, 80),
      hygieneChecklists: state.hygieneChecklists.slice(0, 50),
      allergenMatrix: Object.values(state.allergenMatrix),
    });
  });

  router.post('/temperature-logs', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantHaccpState(scope.tenantId);
    const b = req.body || {};
    const result = logEquipmentTemperature(state, {
      equipmentName: b.equipmentName,
      zone: b.zone,
      tempC: Number(b.tempC),
      loggedBy: scope.user?.name || 'Kitchen Supervisor',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.patch('/temperature-logs/:id/correct', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantHaccpState(scope.tenantId);
    const result = recordTemperatureCorrectiveAction(
      state,
      String(req.params.id || ''),
      String(req.body?.correctiveAction || ''),
      scope.user?.name || 'Kitchen Manager'
    );
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/prep-batches', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantHaccpState(scope.tenantId);
    const b = req.body || {};
    const result = createPrepBatchLabel(state, {
      itemName: b.itemName,
      prepStation: b.prepStation,
      quantityLabel: b.quantityLabel,
      shelfLifeHours: Number(b.shelfLifeHours || 24),
      preparedAtIso: b.preparedAtIso,
      preparedBy: scope.user?.name || 'Chef',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.patch('/prep-batches/:id/discard', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantHaccpState(scope.tenantId);
    const result = discardPrepBatch(state, String(req.params.id || ''), String(req.body?.reason || 'Expired'));
    if (!result.ok) {
      res.status(404).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/hygiene-checklists', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantHaccpState(scope.tenantId);
    const b = req.body || {};
    const result = submitHygieneChecklist(state, {
      shiftType: b.shiftType || 'OPENING',
      items: b.items || [],
      inspectorName: scope.user?.name || 'Shift Supervisor',
      notes: b.notes,
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.put('/allergen-matrix/:menuItemId', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantHaccpState(scope.tenantId);
    const result = upsertAllergenNutrition(state, scope.db, String(req.params.menuItemId || ''), req.body || {});
    if (!result.ok) {
      res.status(404).json(result);
      return;
    }
    res.json(result);
  });

  return router;
}
