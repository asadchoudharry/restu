import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  applyPricingPlanPreset,
  buildFeatureModulesOverview,
  getTenantFeatureModulesState,
  toggleFeatureSwitch,
  toggleModuleSwitch,
  updateBranchPricingConfig,
  updateModulePricingConfig,
  type PricingPlanTier,
} from '../services/feature-modules-engine.ts';

export function createFeatureModulesRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  router.get('/overview', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantFeatureModulesState(scope.tenantId);
    res.json({
      ok: true,
      ...buildFeatureModulesOverview(state),
    });
  });

  router.patch('/modules/:moduleCode/toggle', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantFeatureModulesState(scope.tenantId);
    const result = toggleModuleSwitch(
      state,
      String(req.params.moduleCode || ''),
      Boolean(req.body?.enabled),
      typeof req.body?.reason === 'string' ? req.body.reason : undefined
    );
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json({ ok: true, module: result.module, overview: buildFeatureModulesOverview(state) });
  });

  router.patch('/features/:featureId/toggle', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantFeatureModulesState(scope.tenantId);
    const result = toggleFeatureSwitch(
      state,
      String(req.params.featureId || ''),
      Boolean(req.body?.enabled),
      typeof req.body?.reason === 'string' ? req.body.reason : undefined
    );
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json({
      ok: true,
      moduleCode: result.moduleCode,
      feature: result.feature,
      overview: buildFeatureModulesOverview(state),
    });
  });

  router.post('/plan/apply', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantFeatureModulesState(scope.tenantId);
    const plan = String(req.body?.plan || '').toUpperCase() as PricingPlanTier;
    const includeAddOns = Boolean(req.body?.includeAddOns);
    const result = applyPricingPlanPreset(state, plan, includeAddOns);
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json({ ...result, overview: buildFeatureModulesOverview(state) });
  });

  router.put('/modules/:moduleCode/pricing', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantFeatureModulesState(scope.tenantId);
    const result = updateModulePricingConfig(state, String(req.params.moduleCode || ''), req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json({ ok: true, module: result.module, overview: buildFeatureModulesOverview(state) });
  });

  router.put('/branch-pricing', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantFeatureModulesState(scope.tenantId);
    const result = updateBranchPricingConfig(state, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json({ ok: true, branchPricing: result.branchPricing, overview: buildFeatureModulesOverview(state) });
  });

  return router;
}
