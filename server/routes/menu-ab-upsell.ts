import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  buildMenuAbUpsellOverview,
  createMenuAbExperiment,
  getTenantMenuAbUpsellState,
  getUpsellSuggestionsForCart,
  promoteAbWinnerToMenu,
  upsertUpsellRule,
} from '../services/menu-ab-upsell-engine.ts';

export function createMenuAbUpsellRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  router.get('/overview', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantMenuAbUpsellState(scope.tenantId);
    res.json({
      ok: true,
      ...buildMenuAbUpsellOverview(state, scope.db),
    });
  });

  router.post('/experiments', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantMenuAbUpsellState(scope.tenantId);
    const result = createMenuAbExperiment(state, scope.db, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  // Manual impression/order counters are disabled (Phase A trust fix):
  // experiment numbers must come from real guest ordering events only.
  router.post('/experiments/:id/event', deps.tillRoles, (_req: Request, res: Response) => {
    res.status(410).json({
      ok: false,
      error: 'MANUAL_COUNTER_DISABLED',
      message: 'Experiment views and orders are recorded automatically from real orders. Manual counters are disabled.',
    });
  });

  router.patch('/experiments/:id/promote', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantMenuAbUpsellState(scope.tenantId);
    const winnerVariant = String(req.body?.winnerVariant || '').toUpperCase() as 'A' | 'B';
    const result = promoteAbWinnerToMenu(state, scope.db, String(req.params.id || ''), winnerVariant);
    if (!result.ok) {
      const status =
        result.code === 'ALREADY_APPLIED' ? 409 : result.code === 'NOT_FOUND' ? 404 : 400;
      res.status(status).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/upsell-rules', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantMenuAbUpsellState(scope.tenantId);
    const result = upsertUpsellRule(state, scope.db, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  // Manual accepted/declined counters are disabled (Phase A trust fix):
  // attach rates must come from real prompts on POS/QR only.
  router.post('/upsell-rules/:id/conversion', deps.tillRoles, (_req: Request, res: Response) => {
    res.status(410).json({
      ok: false,
      error: 'MANUAL_COUNTER_DISABLED',
      message: 'Upsell results are recorded automatically from real prompts. Manual counters are disabled.',
    });
  });

  router.post('/cart-suggestions', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantMenuAbUpsellState(scope.tenantId);
    const cartIds = Array.isArray(req.body?.cartMenuItemIds)
      ? req.body.cartMenuItemIds.map(String)
      : [];
    res.json({
      ok: true,
      suggestions: getUpsellSuggestionsForCart(state, cartIds),
    });
  });

  return router;
}
