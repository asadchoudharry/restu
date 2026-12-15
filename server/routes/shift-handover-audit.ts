import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  approveShiftHandover,
  buildWhatsAppLossPreventionDigest,
  getTenantShiftAuditState,
  logLossPreventionAlert,
  queueWhatsAppLossPreventionDigest,
  resolveLossPreventionAlert,
  submitBlindShiftHandover,
} from '../services/shift-handover-audit-engine.ts';

export function createShiftHandoverAuditRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  router.get('/overview', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantShiftAuditState(scope.tenantId);
    const brandName = scope.db.branchName || 'Zill Bill Restaurant';
    const digestPreview = buildWhatsAppLossPreventionDigest(state, brandName);

    const pendingSignOffs = state.handovers.filter((h) => h.status === 'PENDING_SIGNOFF').length;

    res.json({
      ok: true,
      kpis: {
        totalHandovers: state.handovers.length,
        pendingSignOffs,
        netVariancePaisa: digestPreview.netVariancePaisa,
        openAlertsCount: digestPreview.openAlertsCount,
        totalRiskPaisa: digestPreview.totalRiskPaisa,
        digestsSentCount: state.digests.length,
      },
      handovers: state.handovers,
      alerts: state.alerts,
      digests: state.digests,
      digestPreview: digestPreview.text,
    });
  });

  router.post('/handovers', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantShiftAuditState(scope.tenantId);
    const result = submitBlindShiftHandover(state, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.patch('/handovers/:id/approve', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantShiftAuditState(scope.tenantId);
    const result = approveShiftHandover(state, scope.db, req.params.id, {
      approvedBy: scope.user?.name || 'Manager',
      resolutionNote: req.body?.resolutionNote,
    });
    if (!result.ok) {
      const code = result.error === 'HANDOVER_NOT_FOUND' ? 404 : 409;
      res.status(code).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/alerts', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantShiftAuditState(scope.tenantId);
    const result = logLossPreventionAlert(state, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.patch('/alerts/:id/resolve', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantShiftAuditState(scope.tenantId);
    const result = resolveLossPreventionAlert(state, req.params.id, {
      resolvedBy: scope.user?.name || 'Owner',
      resolutionAction: req.body?.resolutionAction,
    });
    if (!result.ok) {
      const code = result.error === 'ALERT_NOT_FOUND' ? 404 : 409;
      res.status(code).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/whatsapp-digest/send', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantShiftAuditState(scope.tenantId);
    const result = queueWhatsAppLossPreventionDigest(state, {
      recipientPhone: req.body?.recipientPhone,
      brandName: scope.db.branchName || 'Zill Bill Restaurant',
      dispatchedBy: scope.user?.name || 'Owner',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  return router;
}
