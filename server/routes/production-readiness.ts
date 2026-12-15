import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  addRegisteredBankAccount,
  buildDropdownCatalog,
  runProductionReadinessAudit,
} from '../services/production-readiness-audit.ts';

export function createProductionReadinessRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  router.get('/audit', deps.adminOnly, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    res.json({
      ok: true,
      ...runProductionReadinessAudit(scope.tenantId, scope.db),
    });
  });

  router.get('/dropdown-catalog', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    res.json({
      ok: true,
      ...buildDropdownCatalog(scope.tenantId, scope.db),
    });
  });

  router.post('/bank-accounts', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const result = addRegisteredBankAccount(scope.tenantId, req.body || {});
    if (!result.ok) {
      res.status(result.status).json({ ok: false, code: result.code, error: result.error });
      return;
    }
    res.status(201).json(result);
  });

  return router;
}
