import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  applyMenuRepricing,
  auditVendorInvoiceRate,
  buildMarginErosionRadar,
  getTenantMarginAuditState,
  postOverchargeDebitNote,
  simulateMenuRepricing,
  upsertVendorRateContract,
} from '../services/margin-contract-audit-engine.ts';

export function createMarginContractAuditRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  router.get('/overview', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantMarginAuditState(scope.tenantId);
    const marginRadar = buildMarginErosionRadar(scope.db);

    const overchargeHoldsCount = state.rateAudits.filter((a) => a.status === 'OVERCHARGE_HOLD').length;
    const totalOverchargePaisa = state.rateAudits.reduce((sum, a) => sum + a.totalOverchargePaisa, 0);
    const debitNotesPostedPaisa = state.rateAudits
      .filter((a) => a.status === 'DEBIT_NOTE_POSTED')
      .reduce((sum, a) => sum + a.totalOverchargePaisa, 0);
    const erosionAlertsCount = marginRadar.filter((r) => r.status !== 'HEALTHY').length;

    res.json({
      ok: true,
      kpis: {
        activeContractsCount: state.contracts.length,
        overchargeHoldsCount,
        totalOverchargePaisa,
        debitNotesPostedPaisa,
        erosionAlertsCount,
        repricingAppliedCount: state.repricingLogs.length,
      },
      contracts: state.contracts,
      rateAudits: state.rateAudits,
      marginRadar,
      repricingLogs: state.repricingLogs,
    });
  });

  router.put('/contracts', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantMarginAuditState(scope.tenantId);
    const result = upsertVendorRateContract(state, scope.db, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/rate-audits', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantMarginAuditState(scope.tenantId);
    const result = auditVendorInvoiceRate(state, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.patch('/rate-audits/:id/debit-note', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantMarginAuditState(scope.tenantId);
    const result = postOverchargeDebitNote(state, scope.db, req.params.id);
    if (!result.ok) {
      const code = result.error === 'AUDIT_NOT_FOUND' ? 404 : result.error === 'ALREADY_POSTED' ? 409 : 400;
      res.status(code).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/repricing/simulate', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const result = simulateMenuRepricing(scope.db, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/repricing/apply', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantMarginAuditState(scope.tenantId);
    const result = applyMenuRepricing(state, scope.db, {
      ...req.body,
      appliedBy: scope.user?.name || 'Owner',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  return router;
}
