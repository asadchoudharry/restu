import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  createTipPoolBatch,
  distributeTipPoolBatch,
  getTenantGuestExperienceState,
  issueServiceRecoveryVoucher,
  logGuestFeedback,
  recordMysteryAudit,
  redeemRecoveryVoucher,
} from '../services/guest-experience-tips-engine.ts';

export function createGuestExperienceTipsRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
  onSendRecoveryAlert?: (phone: string, guestName: string, messageBody: string) => void;
}) {
  const router = express.Router();

  router.get('/overview', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantGuestExperienceState(scope.tenantId);

    const totalFb = state.feedbacks.length;
    const avgRating =
      totalFb > 0
        ? Number((state.feedbacks.reduce((s, f) => s + f.overallRating, 0) / totalFb).toFixed(2))
        : 0;
    const promoters = state.feedbacks.filter((f) => f.sentiment === 'PROMOTER').length;
    const detractors = state.feedbacks.filter((f) => f.sentiment === 'DETRACTOR').length;
    const npsScore = totalFb > 0 ? Math.round(((promoters - detractors) / totalFb) * 100) : 0;
    const openDetractors = state.feedbacks.filter((f) => f.sentiment === 'DETRACTOR' && f.status !== 'RESOLVED').length;
    const activeVouchersCount = state.recoveryVouchers.filter((v) => v.status === 'ACTIVE').length;
    const avgAuditScorePct =
      state.audits.length > 0
        ? Math.round(state.audits.reduce((s, a) => s + a.scorePct, 0) / state.audits.length)
        : 0;
    const totalTipsDistributedPaisa = state.tipBatches
      .filter((b) => b.status === 'DISTRIBUTED')
      .reduce((s, b) => s + b.totalPoolPaisa, 0);

    res.json({
      ok: true,
      kpis: {
        totalFeedbacks: totalFb,
        avgRating,
        npsScore,
        openDetractors,
        activeVouchersCount,
        avgAuditScorePct,
        totalTipsDistributedPaisa,
      },
      feedbacks: state.feedbacks,
      recoveryVouchers: state.recoveryVouchers,
      audits: state.audits,
      tipBatches: state.tipBatches,
    });
  });

  router.post('/feedback', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantGuestExperienceState(scope.tenantId);
    const result = logGuestFeedback(state, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.post('/feedback/:id/recover', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantGuestExperienceState(scope.tenantId);
    const result = issueServiceRecoveryVoucher(state, req.params.id, {
      amountPaisa: Number(req.body?.amountPaisa || 0),
      resolutionNotes: String(req.body?.resolutionNotes || ''),
      issuedBy: scope.user?.name || 'Manager',
    });
    if (!result.ok) {
      const code = result.error === 'FEEDBACK_NOT_FOUND' ? 404 : result.error === 'VOUCHER_ALREADY_ISSUED' ? 409 : 400;
      res.status(code).json(result);
      return;
    }

    if (deps.onSendRecoveryAlert && result.voucher.customerPhone) {
      const pkr = (result.voucher.amountPaisa / 100).toFixed(0);
      deps.onSendRecoveryAlert(
        result.voucher.customerPhone,
        result.voucher.customerName,
        `Dear ${result.voucher.customerName}, thank you for your feedback at ${scope.db.branchName}. Please accept our apology and a PKR ${pkr} recovery voucher: ${result.voucher.code}.`
      );
    }

    res.status(201).json(result);
  });

  router.post('/vouchers/redeem', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantGuestExperienceState(scope.tenantId);
    const result = redeemRecoveryVoucher(state, req.body?.code, req.body?.orderRef);
    if (!result.ok) {
      const code = result.error === 'VOUCHER_NOT_FOUND' ? 404 : 409;
      res.status(code).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/audits', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantGuestExperienceState(scope.tenantId);
    const result = recordMysteryAudit(state, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.post('/tip-pools', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantGuestExperienceState(scope.tenantId);
    const result = createTipPoolBatch(state, scope.db, {
      periodLabel: String(req.body?.periodLabel || ''),
      totalPoolPaisa: Number(req.body?.totalPoolPaisa || 0),
      rule: req.body?.rule === 'ROLE_WEIGHTED' ? 'ROLE_WEIGHTED' : 'EQUAL',
      staffIds: Array.isArray(req.body?.staffIds) ? req.body.staffIds : undefined,
      createdBy: scope.user?.name || 'Manager',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.patch('/tip-pools/:id/distribute', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantGuestExperienceState(scope.tenantId);
    const result = distributeTipPoolBatch(state, scope.db, req.params.id);
    if (!result.ok) {
      const code = result.error === 'BATCH_NOT_FOUND' ? 404 : 409;
      res.status(code).json(result);
      return;
    }
    res.json(result);
  });

  return router;
}
