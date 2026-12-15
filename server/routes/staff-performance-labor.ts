import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  createUpsellCommissionPayout,
  disburseUpsellCommission,
  getTenantStaffPerformanceState,
  recordShiftLaborRatio,
  upsertStaffScorecard,
} from '../services/staff-performance-labor-engine.ts';

export function createStaffPerformanceLaborRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  router.get('/overview', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantStaffPerformanceState(scope.tenantId);

    const topPerformersCount = state.scorecards.filter((s) => s.tier === 'TOP_PERFORMER').length;
    const pendingCommissionsPaisa = state.commissions
      .filter((c) => c.status === 'PENDING')
      .reduce((sum, c) => sum + c.totalPayoutPaisa, 0);
    const disbursedCommissionsPaisa = state.commissions
      .filter((c) => c.status === 'DISBURSED')
      .reduce((sum, c) => sum + c.totalPayoutPaisa, 0);
    const overstaffedShiftsCount = state.laborRatios.filter((r) => r.status === 'OVERSTAFFED_ALERT').length;
    const avgLaborRatioPct = state.laborRatios.length
      ? Number(
          (state.laborRatios.reduce((sum, r) => sum + r.laborRatioPct, 0) / state.laborRatios.length).toFixed(1)
        )
      : 0;

    res.json({
      ok: true,
      kpis: {
        totalScorecards: state.scorecards.length,
        topPerformersCount,
        pendingCommissionsPaisa,
        disbursedCommissionsPaisa,
        avgLaborRatioPct,
        overstaffedShiftsCount,
      },
      scorecards: state.scorecards,
      commissions: state.commissions,
      laborRatios: state.laborRatios,
    });
  });

  router.put('/scorecards', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantStaffPerformanceState(scope.tenantId);
    const result = upsertStaffScorecard(state, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/commissions', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantStaffPerformanceState(scope.tenantId);
    const result = createUpsellCommissionPayout(state, {
      ...req.body,
      createdBy: scope.user?.name || 'Manager',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.patch('/commissions/:id/disburse', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantStaffPerformanceState(scope.tenantId);
    const result = disburseUpsellCommission(state, scope.db, req.params.id, scope.user?.name || 'Owner');
    if (!result.ok) {
      const code = result.error === 'PAYOUT_NOT_FOUND' ? 404 : 409;
      res.status(code).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/labor-ratios', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantStaffPerformanceState(scope.tenantId);
    const result = recordShiftLaborRatio(state, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  return router;
}
