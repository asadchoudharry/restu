import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  buildBanquetProposalsOverview,
  collectMilestonePayment,
  createBanquetProposal,
  getTenantBanquetProposalState,
  sendBanquetProposal,
  signBanquetProposal,
} from '../services/banquet-proposals-engine.ts';

export function createBanquetProposalsRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  router.get('/overview', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantBanquetProposalState(scope.tenantId);
    res.json({
      ok: true,
      ...buildBanquetProposalsOverview(state, scope.db),
    });
  });

  router.post('/proposals', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantBanquetProposalState(scope.tenantId);
    const result = createBanquetProposal(state, scope.db, req.body || {});
    if (!result.ok) {
      res.status(result.status).json({ ok: false, code: result.code, error: result.error });
      return;
    }
    res.status(201).json(result);
  });

  router.post('/proposals/:proposalId/send', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantBanquetProposalState(scope.tenantId);
    const result = sendBanquetProposal(state, req.params.proposalId);
    if (!result.ok) {
      res.status(result.status).json({ ok: false, code: result.code, error: result.error });
      return;
    }
    res.json(result);
  });

  router.post('/proposals/:proposalId/sign', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantBanquetProposalState(scope.tenantId);
    const result = signBanquetProposal(state, req.params.proposalId, req.body || {});
    if (!result.ok) {
      res.status(result.status).json({ ok: false, code: result.code, error: result.error });
      return;
    }
    res.json(result);
  });

  router.post('/milestones/:milestoneId/collect', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantBanquetProposalState(scope.tenantId);
    const result = collectMilestonePayment(state, scope.db, req.params.milestoneId, req.body || {});
    if (!result.ok) {
      res.status(result.status).json({ ok: false, code: result.code, error: result.error });
      return;
    }
    res.json(result);
  });

  return router;
}
