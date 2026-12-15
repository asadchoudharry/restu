import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  buildCashflowPaymentsOverview,
  decideQueuedPayment,
  disburseApprovedPaymentBatch,
  getTenantCashflowPaymentsState,
  queueVendorPayment,
  updateLiquidityConfig,
} from '../services/cashflow-payments-engine.ts';

export function createCashflowPaymentsRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  router.get('/overview', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantCashflowPaymentsState(scope.tenantId);
    res.json({
      ok: true,
      ...buildCashflowPaymentsOverview(state, scope.db),
    });
  });

  router.put('/liquidity', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantCashflowPaymentsState(scope.tenantId);
    const result = updateLiquidityConfig(state, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json({ ok: true, ...buildCashflowPaymentsOverview(state, scope.db) });
  });

  router.post('/queue', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantCashflowPaymentsState(scope.tenantId);
    const result = queueVendorPayment(state, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.patch('/queue/:id/decision', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantCashflowPaymentsState(scope.tenantId);
    const decision = String(req.body?.decision || '').toUpperCase() as 'APPROVED' | 'REJECTED';
    const result = decideQueuedPayment(state, String(req.params.id || ''), decision);
    if (!result.ok) {
      const status =
        result.code === 'ALREADY_FINALIZED' ? 409 : result.code === 'NOT_FOUND' ? 404 : 400;
      res.status(status).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/batches/disburse', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantCashflowPaymentsState(scope.tenantId);
    const result = disburseApprovedPaymentBatch(state, scope.db, req.body || {});
    if (!result.ok) {
      res.status(result.code === 'INSUFFICIENT_LIQUIDITY' ? 409 : 400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  return router;
}
