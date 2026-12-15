import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  acknowledgeStationAllergenAlert,
  buildKdsRecipeGuidesOverview,
  checkDishAllergenConflict,
  getTenantKdsRecipeGuideState,
  raiseStationAllergenAlert,
  upsertKdsRecipeGuide,
} from '../services/kds-recipe-guides-engine.ts';

export function createKdsRecipeGuidesRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  router.get('/overview', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantKdsRecipeGuideState(scope.tenantId);
    res.json({
      ok: true,
      ...buildKdsRecipeGuidesOverview(state, scope.db),
    });
  });

  router.put('/guides', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantKdsRecipeGuideState(scope.tenantId);
    const result = upsertKdsRecipeGuide(state, req.body || {});
    if (!result.ok) {
      res.status(result.status).json({ ok: false, code: result.code, error: result.error });
      return;
    }
    res.status(result.created ? 201 : 200).json(result);
  });

  router.post('/allergen-check', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantKdsRecipeGuideState(scope.tenantId);
    const result = checkDishAllergenConflict(state, req.body || {});
    if (!result.ok) {
      res.status(result.status).json({ ok: false, code: result.code, error: result.error });
      return;
    }
    res.json(result);
  });

  router.post('/alerts', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantKdsRecipeGuideState(scope.tenantId);
    const result = raiseStationAllergenAlert(state, req.body || {});
    if (!result.ok) {
      res.status(result.status).json({ ok: false, code: result.code, error: result.error });
      return;
    }
    res.status(201).json(result);
  });

  router.patch('/alerts/:alertId/acknowledge', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantKdsRecipeGuideState(scope.tenantId);
    const result = acknowledgeStationAllergenAlert(state, req.params.alertId, req.body || {});
    if (!result.ok) {
      res.status(result.status).json({ ok: false, code: result.code, error: result.error });
      return;
    }
    res.json(result);
  });

  return router;
}
