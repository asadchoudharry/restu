import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  createComboBundle,
  createPriceBook,
  createPromoSchedule,
  evaluateActivePromos,
  getTenantPriceBookPromoState,
  resolveEffectiveItemPrice,
  syncPriceBookToBranches,
  togglePromoSchedule,
} from '../services/pricebook-promo-engine.ts';

export function createPriceBookPromoRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  router.get('/overview', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantPriceBookPromoState(scope.tenantId);
    const activePromosNow = evaluateActivePromos(state);

    res.json({
      ok: true,
      kpis: {
        priceBooksCount: state.priceBooks.length,
        activePromosNowCount: activePromosNow.length,
        totalSchedulesCount: state.schedules.length,
        activeCombosCount: state.combos.filter((c) => c.active).length,
        totalBranchSyncs: state.syncLogs.length,
      },
      activePromosNow,
      priceBooks: state.priceBooks,
      syncLogs: state.syncLogs,
      schedules: state.schedules,
      combos: state.combos,
    });
  });

  router.post('/price-books', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantPriceBookPromoState(scope.tenantId);
    const result = createPriceBook(state, {
      ...req.body,
      createdBy: scope.user?.name || 'Owner',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.post('/price-books/:id/sync', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantPriceBookPromoState(scope.tenantId);
    const result = syncPriceBookToBranches(state, scope.db, req.params.id, scope.user?.name || 'Owner');
    if (!result.ok) {
      res.status(404).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.post('/price-preview', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantPriceBookPromoState(scope.tenantId);
    const result = resolveEffectiveItemPrice(state, scope.db, {
      menuItemId: String(req.body?.menuItemId || ''),
      priceBookId: req.body?.priceBookId ? String(req.body.priceBookId) : undefined,
      atIso: req.body?.atIso ? String(req.body.atIso) : undefined,
    });
    if (!result.ok) {
      res.status(404).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/schedules', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantPriceBookPromoState(scope.tenantId);
    const result = createPromoSchedule(state, {
      ...req.body,
      createdBy: scope.user?.name || 'Owner',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.patch('/schedules/:id/toggle', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantPriceBookPromoState(scope.tenantId);
    const result = togglePromoSchedule(state, req.params.id);
    if (!result.ok) {
      res.status(404).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/combos', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantPriceBookPromoState(scope.tenantId);
    const result = createComboBundle(state, scope.db, {
      ...req.body,
      createdBy: scope.user?.name || 'Owner',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  return router;
}
