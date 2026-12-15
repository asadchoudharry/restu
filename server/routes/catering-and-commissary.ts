import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  advanceCommissaryStatus,
  buildEventKitchenPrepSheet,
  createCateringContract,
  createCommissaryDispatch,
  getTenantCateringState,
  recordContractPayment,
  type CommissaryDispatchOrder,
} from '../services/catering-and-commissary.ts';

export function createCateringAndCommissaryRouter(deps: {
  adminOnly: RequestHandler;
  financeReadRoles: RequestHandler;
}) {
  const router = express.Router();

  router.get('/overview', deps.financeReadRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantCateringState(scope.tenantId);
    const totalContractValuePaisa = state.contracts.reduce((s, c) => s + c.totalPaisa, 0);
    const totalCollectedPaisa = state.contracts.reduce((s, c) => s + c.paidPaisa, 0);
    const totalCommissaryBilledPaisa = state.commissaryDispatches
      .filter((d) => d.status === 'RECEIVED_BILLED')
      .reduce((s, d) => s + d.invoiceTotalPaisa, 0);

    res.json({
      ok: true,
      stats: {
        contractsCount: state.contracts.length,
        totalContractValuePaisa,
        totalCollectedPaisa,
        totalBalanceDuePaisa: Math.max(0, totalContractValuePaisa - totalCollectedPaisa),
        commissaryCount: state.commissaryDispatches.length,
        totalCommissaryBilledPaisa,
      },
      contracts: state.contracts.slice(0, 60),
      commissaryDispatches: state.commissaryDispatches.slice(0, 60),
    });
  });

  router.post('/contracts', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantCateringState(scope.tenantId);
    const result = createCateringContract(state, scope.db, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.post('/contracts/:id/payments', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantCateringState(scope.tenantId);
    const b = req.body || {};
    const result = recordContractPayment(state, {
      contractId: String(req.params.id || ''),
      amountPaisa: Number(b.amountPaisa || 0),
      method: b.method || 'IBFT',
      reference: b.reference,
      actor: scope.user?.name || 'Owner',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  router.get('/contracts/:id/prep-sheet', deps.financeReadRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantCateringState(scope.tenantId);
    const contract = state.contracts.find((c) => c.id === req.params.id);
    if (!contract) {
      res.status(404).json({ error: 'CONTRACT_NOT_FOUND', message: 'Catering contract not found.' });
      return;
    }
    const bufferPct = Number(req.query.bufferPct ?? 5);
    const prepSheet = buildEventKitchenPrepSheet(contract, scope.db, bufferPct);
    res.json({ ok: true, prepSheet });
  });

  router.post('/commissary/dispatches', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantCateringState(scope.tenantId);
    const b = req.body || {};
    const result = createCommissaryDispatch(state, {
      fromCentralKitchen: b.fromCentralKitchen,
      toBranchName: b.toBranchName,
      markupPct: b.markupPct,
      lines: b.lines,
      actor: scope.user?.name || 'Commissary Manager',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.patch('/commissary/dispatches/:id/status', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantCateringState(scope.tenantId);
    const allowed: CommissaryDispatchOrder['status'][] = ['REQUESTED', 'PRODUCED', 'DISPATCHED', 'RECEIVED_BILLED'];
    const status = String(req.body?.status || '').toUpperCase() as CommissaryDispatchOrder['status'];
    if (!allowed.includes(status)) {
      res.status(400).json({ error: 'INVALID_STATUS', message: 'Invalid commissary dispatch status.' });
      return;
    }
    const result = advanceCommissaryStatus(state, String(req.params.id || ''), status);
    if (!result.ok) {
      res.status(404).json(result);
      return;
    }
    res.json(result);
  });

  return router;
}
