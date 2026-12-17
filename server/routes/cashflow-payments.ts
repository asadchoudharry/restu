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
import { getTenantProcurementState, paySupplierFifo } from '../services/procurement-ap-engine.ts';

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
    // Keep the supplier ledger complete: allocate disbursed supplier payouts
    // against their oldest open bills (FIFO), same as Buyer Centre payments.
    const procState = getTenantProcurementState(scope.tenantId);
    for (const item of result.items) {
      if (item.contactKind === 'SUPPLIER' && item.contactId) {
        const totalDue = procState.apBills
          .filter((b) => b.supplierId === item.contactId && b.balanceDuePaisa > 0)
          .reduce((s, b) => s + b.balanceDuePaisa, 0);
        const alloc = totalDue > 0 ? paySupplierFifo(procState, {
          supplierId: item.contactId,
          amountPaisa: Math.min(item.amountPaisa, totalDue),
          method: item.paymentMethod === 'CASH_VAULT' ? 'CASH' : item.paymentMethod === 'CHEQUE' ? 'CHEQUE' : 'IBFT',
          reference: item.paymentRef,
          actor: scope.user?.name || 'Accountant',
        }) : { ok: false as const, allocations: [] as Array<{ billNumber: string; amountPaisa: number }> };
        const allocated = alloc.ok ? alloc.allocations.reduce((s, a) => s + a.amountPaisa, 0) : 0;
        item.ledgerAllocatedPaisa = allocated;
        item.ledgerUnallocatedPaisa = item.amountPaisa - allocated;
      }
    }
    res.status(201).json(result);
  });

  return router;
}
