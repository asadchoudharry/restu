import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  awardSupplierRfqBid,
  buildSupplierRfqOverview,
  createSupplierRfq,
  getTenantSupplierRfqState,
  submitSupplierBid,
} from '../services/supplier-rfq-engine.ts';

export function createSupplierRfqRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  router.get('/overview', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantSupplierRfqState(scope.tenantId);
    res.json({
      ok: true,
      ...buildSupplierRfqOverview(state, scope.db),
    });
  });

  router.post('/rfqs', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantSupplierRfqState(scope.tenantId);
    const result = createSupplierRfq(state, scope.db, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.post('/rfqs/:rfqId/bids', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantSupplierRfqState(scope.tenantId);
    const result = submitSupplierBid(state, String(req.params.rfqId || ''), req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.patch('/rfqs/:rfqId/award', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantSupplierRfqState(scope.tenantId);
    const result = awardSupplierRfqBid(
      state,
      scope.db,
      String(req.params.rfqId || ''),
      String(req.body?.bidId || '')
    );
    if (!result.ok) {
      res.status(result.code === 'ALREADY_AWARDED' ? 409 : 404).json(result);
      return;
    }
    res.json(result);
  });

  return router;
}
