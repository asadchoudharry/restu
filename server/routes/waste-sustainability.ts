import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  buildWasteSustainabilityOverview,
  getTenantWasteSustainabilityState,
  logFoodWasteEvent,
  logSurplusRecovery,
  postWasteSpoilageGl,
  updateMonthlyWasteCap,
  verifySurplusRecovery,
} from '../services/waste-sustainability-engine.ts';

export function createWasteSustainabilityRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  router.get('/overview', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantWasteSustainabilityState(scope.tenantId);
    res.json({
      ok: true,
      ...buildWasteSustainabilityOverview(state, scope.db),
    });
  });

  router.post('/waste', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantWasteSustainabilityState(scope.tenantId);
    const result = logFoodWasteEvent(state, scope.db, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.patch('/waste/:wasteId/post-gl', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantWasteSustainabilityState(scope.tenantId);
    const result = postWasteSpoilageGl(state, scope.db, String(req.params.wasteId || ''));
    if (!result.ok) {
      res.status(result.code === 'ALREADY_POSTED' ? 409 : 404).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/recoveries', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantWasteSustainabilityState(scope.tenantId);
    const result = logSurplusRecovery(state, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.patch('/recoveries/:recoveryId/verify', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantWasteSustainabilityState(scope.tenantId);
    const result = verifySurplusRecovery(state, String(req.params.recoveryId || ''));
    if (!result.ok) {
      res.status(result.code === 'ALREADY_VERIFIED' ? 409 : 404).json(result);
      return;
    }
    res.json(result);
  });

  router.put('/target', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantWasteSustainabilityState(scope.tenantId);
    const result = updateMonthlyWasteCap(state, Number(req.body?.monthlyWasteCapPaisa));
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  return router;
}
