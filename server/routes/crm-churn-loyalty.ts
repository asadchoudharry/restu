import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import { resolveAdminSettings } from '../services/admin-settings.ts';
import {
  buildCustomerChurnRadar,
  getTenantCrmChurnState,
  grantDirectLoyaltyBonus,
  launchWinBackCampaign,
  redeemWinBackVoucher,
  upsertLoyaltyTierRule,
} from '../services/crm-churn-loyalty-engine.ts';

export function createCrmChurnLoyaltyRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  router.get('/overview', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantCrmChurnState(scope.tenantId);
    const churnRadar = buildCustomerChurnRadar(
      state,
      scope.db,
      undefined,
      Number(resolveAdminSettings(scope.db.adminSettings || null).churnExpectedCycleDays) || 14
    );

    const criticalChurnCount = churnRadar.filter((r) => r.riskLevel === 'CRITICAL_CHURN').length;
    const atRiskCount = churnRadar.filter((r) => r.riskLevel === 'AT_RISK').length;
    const vipCount = churnRadar.filter(
      (r) => r.tierCode === 'VIP_PLATINUM' || r.tierCode === 'GOLD'
    ).length;
    const recoveredRevenuePaisa = state.campaigns.reduce((s, c) => s + c.recoveredRevenuePaisa, 0);
    const totalLoyaltyLiabilityPaisa = scope.db.customers.reduce(
      (s, c) => s + c.loyaltyCashbackPaisa,
      0
    );

    res.json({
      ok: true,
      kpis: {
        totalCustomers: churnRadar.length,
        criticalChurnCount,
        atRiskCount,
        vipCount,
        campaignsLaunched: state.campaigns.length,
        recoveredRevenuePaisa,
        totalLoyaltyLiabilityPaisa,
      },
      churnRadar,
      tierRules: state.tierRules,
      campaigns: state.campaigns,
      bonusLogs: state.bonusLogs,
    });
  });

  router.put('/tiers', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantCrmChurnState(scope.tenantId);
    const result = upsertLoyaltyTierRule(state, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/campaigns/launch', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantCrmChurnState(scope.tenantId);
    const result = launchWinBackCampaign(state, scope.db, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.post('/campaigns/:campaignId/redeem', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantCrmChurnState(scope.tenantId);
    const { voucherCode, orderTotalPaisa } = req.body || {};
    const result = redeemWinBackVoucher(
      state,
      scope.db,
      String(req.params.campaignId || ''),
      String(voucherCode || ''),
      Number(orderTotalPaisa)
    );
    if (!result.ok) {
      const status =
        result.code === 'ALREADY_REDEEMED' ? 409 : result.code === 'NOT_FOUND' ? 404 : 400;
      res.status(status).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/customers/:customerId/bonus', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantCrmChurnState(scope.tenantId);
    const { bonusPaisa, reason } = req.body || {};
    const result = grantDirectLoyaltyBonus(
      state,
      scope.db,
      String(req.params.customerId || ''),
      Number(bonusPaisa),
      typeof reason === 'string' ? reason : undefined
    );
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  return router;
}
