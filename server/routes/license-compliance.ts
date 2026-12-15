import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  buildLicenseVaultOverview,
  getTenantLicenseVaultState,
  renewComplianceLicense,
  toggleInspectionChecklistItem,
  upsertComplianceLicense,
} from '../services/license-compliance-vault.ts';

export function createLicenseComplianceRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  router.get('/overview', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantLicenseVaultState(scope.tenantId, scope.db);
    res.json({
      ok: true,
      ...buildLicenseVaultOverview(state, scope.db),
    });
  });

  router.put('/licenses', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantLicenseVaultState(scope.tenantId, scope.db);
    const result = upsertComplianceLicense(state, scope.db, req.body || {});
    if (!result.ok) {
      res.status(result.status).json({ ok: false, code: result.code, error: result.error });
      return;
    }
    res.status(result.created ? 201 : 200).json(result);
  });

  router.post('/licenses/:id/renew', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantLicenseVaultState(scope.tenantId, scope.db);
    const result = renewComplianceLicense(state, scope.db, req.params.id, req.body || {});
    if (!result.ok) {
      res.status(result.status).json({ ok: false, code: result.code, error: result.error });
      return;
    }
    res.json(result);
  });

  router.patch('/checklist/:itemId', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantLicenseVaultState(scope.tenantId, scope.db);
    const result = toggleInspectionChecklistItem(state, req.params.itemId, Boolean(req.body?.completed));
    if (!result.ok) {
      res.status(result.status).json({ ok: false, code: result.code, error: result.error });
      return;
    }
    res.json(result);
  });

  return router;
}
