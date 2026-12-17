import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  buildStaffTrainingSopOverview,
  getCertificationDocument,
  getTenantStaffTrainingSopState,
  signOffSopChecklistRun,
  startSopChecklistRun,
  toggleSopChecklistItem,
  upsertStaffCertification,
} from '../services/staff-training-sop-engine.ts';

export function createStaffTrainingSopRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  router.get('/overview', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantStaffTrainingSopState(scope.tenantId);
    res.json({
      ok: true,
      ...buildStaffTrainingSopOverview(state, scope.db),
    });
  });

  router.put('/certifications', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantStaffTrainingSopState(scope.tenantId);
    const result = upsertStaffCertification(state, scope.db, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  router.get('/certifications/:id/document', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantStaffTrainingSopState(scope.tenantId);
    const result = getCertificationDocument(state, String(req.params.id || ''));
    if (!result.ok) {
      res.status(404).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/sop-runs', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantStaffTrainingSopState(scope.tenantId);
    const result = startSopChecklistRun(state, scope.db, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.patch('/sop-runs/:runId/items/:itemId', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantStaffTrainingSopState(scope.tenantId);
    const result = toggleSopChecklistItem(
      state,
      String(req.params.runId || ''),
      String(req.params.itemId || ''),
      Boolean(req.body?.checked)
    );
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  router.patch('/sop-runs/:runId/sign-off', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantStaffTrainingSopState(scope.tenantId);
    const result = signOffSopChecklistRun(
      state,
      String(req.params.runId || ''),
      typeof req.body?.managerName === 'string' ? req.body.managerName : undefined
    );
    if (!result.ok) {
      const status =
        result.code === 'ALREADY_SIGNED_OFF' ? 409 : result.code === 'NOT_FOUND' ? 404 : 400;
      res.status(status).json(result);
      return;
    }
    res.json(result);
  });

  return router;
}
