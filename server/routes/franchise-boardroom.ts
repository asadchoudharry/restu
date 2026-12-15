import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  advanceRebalanceStatus,
  buildBoardroomPack,
  createFranchiseBillingInvoice,
  createInterBranchRebalance,
  getTenantFranchiseBoardroomState,
  recordFranchiseInvoicePayment,
} from '../services/franchise-boardroom-engine.ts';

export function createFranchiseBoardroomRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  router.get('/overview', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantFranchiseBoardroomState(scope.tenantId);
    const boardroom = buildBoardroomPack(state, scope.db);

    res.json({
      ok: true,
      boardroom,
      invoices: state.invoices,
      rebalanceRequests: state.rebalanceRequests,
    });
  });

  router.post('/invoices', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantFranchiseBoardroomState(scope.tenantId);
    const result = createFranchiseBillingInvoice(state, scope.db, {
      ...req.body,
      createdBy: scope.user?.name || 'Owner',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.post('/invoices/:id/pay', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantFranchiseBoardroomState(scope.tenantId);
    const result = recordFranchiseInvoicePayment(state, scope.db, req.params.id, {
      amountPaisa: Number(req.body?.amountPaisa || 0),
      referenceNote: req.body?.referenceNote ? String(req.body.referenceNote) : undefined,
    });
    if (!result.ok) {
      const code = result.error === 'INVOICE_NOT_FOUND' ? 404 : result.error === 'ALREADY_PAID' ? 409 : 400;
      res.status(code).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/rebalance', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantFranchiseBoardroomState(scope.tenantId);
    const result = createInterBranchRebalance(state, scope.db, {
      ...req.body,
      requestedBy: scope.user?.name || 'Manager',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.patch('/rebalance/:id/advance', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantFranchiseBoardroomState(scope.tenantId);
    const result = advanceRebalanceStatus(state, scope.db, req.params.id);
    if (!result.ok) {
      const code = result.error === 'REBALANCE_NOT_FOUND' ? 404 : 409;
      res.status(code).json(result);
      return;
    }
    res.json(result);
  });

  return router;
}
