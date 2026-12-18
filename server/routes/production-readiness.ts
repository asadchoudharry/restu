import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  addRegisteredBankAccount,
  addRegisteredSafe,
  buildDropdownCatalog,
} from '../services/production-readiness-audit.ts';

export function createProductionReadinessRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  // Internal infrastructure audit details are not exposed to restaurant
  // tenants. Bank accounts and dropdown catalog remain available below.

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

  router.post('/safes', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const result = addRegisteredSafe(scope.tenantId, req.body || {});
    if (!result.ok) {
      res.status(result.status).json({ ok: false, code: result.code, error: result.error });
      return;
    }
    res.status(201).json(result);
  });

  return router;
}
