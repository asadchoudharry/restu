/**
 * Phase 08 — Restaurant Operational Intelligence API Router
 * Mounted at /api/v1/ops-intel
 *
 * Scope is strictly derived from authenticated session membership;
 * client-supplied branch IDs are validated against authorizedBranchIds.
 */

import { Router, type Request, type Response } from 'express';
import {
  computeBranchExceptionLeaderboard,
  computeLivePrimeCost,
  evaluateLivePricedMenuEngineering,
  getCachedMenuEngineering,
  getReconciliationWorkbench,
  importReconciliationBatch,
  ingestLossPreventionAnomaly,
  listAnomalyFeed,
  recordBranchFinancialPeriod,
  recordManualReconciliationDecision,
  reviewAnomalyEvent,
  runThreeWayReconciliation,
  type AnomalyEventType,
  type AnomalyReviewActionRecord,
  type BranchFinancialPeriodInput,
  type MenuEngineeringItemInput,
  type ReconDecisionRecord,
  type ReconImportLineInput,
  type ReconSourceChannel,
  type SupportedCurrency,
} from '../services/operational-intelligence-engine.ts';
import type { PricingChannel } from '../services/unified-franchise-pricing-engine.ts';
import { getRequestScopeOrNull } from '../context.ts';

interface ScopedOpsIntelSession {
  tenantId: string;
  actorId: string;
  role: string;
  defaultBranchId: string;
  authorizedBranchIds: string[] | null; // null = tenant-wide HQ/owner scope
  canApproveRecon: boolean;
  canReviewAnomalies: boolean;
  canView: boolean;
}

function resolveOpsIntelSession(req: Request): ScopedOpsIntelSession {
  const scope = getRequestScopeOrNull();
  const sessionUser = (req as unknown as { sessionUser?: { id?: string; email?: string; role?: string; tenantId?: string; master_admin?: boolean; branchId?: string; allowedBranchIds?: string[] } }).sessionUser;
  const user = scope?.user || sessionUser;
  const tenantId = user ? scope?.tenantId || sessionUser?.tenantId || '' : '';
  const role = String(user?.role || '').toUpperCase();
  const isPlatform = Boolean((user as { master_admin?: boolean } | undefined)?.master_admin) || role === 'PLATFORM_ADMIN' || role === 'SUPER_ADMIN' || role === 'MASTER_ADMIN';
  const isTenantWide = isPlatform || role === 'OWNER' || role === 'FINANCE' || role === 'ACCOUNTANT';
  const canView = isTenantWide || role === 'MANAGER' || role === 'AREA_MANAGER' || role === 'CHEF';
  const defaultBranchId = user?.branchId || 'main-branch';
  const allowed = (user as { allowedBranchIds?: string[] } | undefined)?.allowedBranchIds;
  const authorizedBranchIds: string[] | null = isTenantWide ? null : Array.isArray(allowed) && allowed.length > 0 ? allowed : [defaultBranchId];
  const canApproveRecon = isTenantWide || role === 'AREA_MANAGER' || role === 'MANAGER';
  return { tenantId, actorId: user?.email || user?.id || 'session_user', role: role || 'STAFF', defaultBranchId, authorizedBranchIds, canApproveRecon, canReviewAnomalies: canApproveRecon, canView };
}

function sendTypedError(res: Response, err: unknown) {
  const e = err as Error & { statusCode?: number; code?: string };
  return res.status(e.statusCode || 400).json({
    ok: false,
    code: e.code || 'OPS_INTEL_ERROR',
    error: e.message || 'Operational intelligence request failed.',
  });
}

export function createOperationalIntelligenceRouter(): Router {
  const router = Router();

  // Combined overview for the Operational Intelligence workspace
  router.get('/overview', (req, res) => {
    const sess = resolveOpsIntelSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!sess.canView) return res.status(403).json({ ok: false, code: 'ROLE_FORBIDDEN', error: 'Operational intelligence is available to owners, managers, finance, and chefs only.' });
    const branchId = String(req.query.branchId || sess.defaultBranchId);
    const channel = (String(req.query.channel || 'DINE_IN').toUpperCase() as PricingChannel);
    try {
      const primeCost = computeLivePrimeCost(sess.tenantId, {
        branchId,
        authorizedBranchIds: sess.authorizedBranchIds,
      });
      const exceptions = computeBranchExceptionLeaderboard(sess.tenantId, {
        authorizedBranchIds: sess.authorizedBranchIds,
      });
      const menuEngineering = getCachedMenuEngineering(
        sess.tenantId,
        branchId,
        channel,
        sess.authorizedBranchIds
      );
      const reconciliation = getReconciliationWorkbench(sess.tenantId, {
        branchId,
        authorizedBranchIds: sess.authorizedBranchIds,
      });
      const anomalies = listAnomalyFeed(sess.tenantId, {
        branchId,
        authorizedBranchIds: sess.authorizedBranchIds,
      });

      return res.json({
        ok: true,
        branchId,
        channel,
        primeCost,
        exceptions,
        menuEngineering,
        reconciliation,
        anomalies,
      });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  // Record real branch financial inputs (sales, COGS, labour, operational counters)
  router.post('/inputs/sales-costs', (req, res) => {
    const sess = resolveOpsIntelSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!sess.canView) return res.status(403).json({ ok: false, code: 'ROLE_FORBIDDEN', error: 'Operational intelligence is available to owners, managers, finance, and chefs only.' });
    if (!sess.canApproveRecon) {
      return res.status(403).json({
        ok: false,
        code: 'ROLE_FORBIDDEN',
        error: 'Only authorized managers, finance, or owners can record operational cost periods.',
      });
    }
    try {
      const body = req.body as BranchFinancialPeriodInput;
      const saved = recordBranchFinancialPeriod(sess.tenantId, {
        ...body,
        branchId: body.branchId || sess.defaultBranchId,
        currency: (body.currency || 'PKR') as SupportedCurrency,
      });
      return res.status(201).json({ ok: true, period: saved });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  // Live Prime Cost Gauge
  router.get('/prime-cost', (req, res) => {
    const sess = resolveOpsIntelSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!sess.canView) return res.status(403).json({ ok: false, code: 'ROLE_FORBIDDEN', error: 'Operational intelligence is available to owners, managers, finance, and chefs only.' });
    const branchId = String(req.query.branchId || sess.defaultBranchId);
    const localBusinessDate = req.query.date ? String(req.query.date) : undefined;
    try {
      const primeCost = computeLivePrimeCost(sess.tenantId, {
        branchId,
        localBusinessDate,
        authorizedBranchIds: sess.authorizedBranchIds,
      });
      return res.json({ ok: true, primeCost });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  // Multi-Branch Exception Leaderboard
  router.get('/exceptions', (req, res) => {
    const sess = resolveOpsIntelSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!sess.canView) return res.status(403).json({ ok: false, code: 'ROLE_FORBIDDEN', error: 'Operational intelligence is available to owners, managers, finance, and chefs only.' });
    const localBusinessDate = req.query.date ? String(req.query.date) : undefined;
    try {
      const exceptions = computeBranchExceptionLeaderboard(sess.tenantId, {
        authorizedBranchIds: sess.authorizedBranchIds,
        localBusinessDate,
      });
      return res.json({ ok: true, exceptions });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  // Live-Priced Menu Engineering
  router.get('/menu-engineering', (req, res) => {
    const sess = resolveOpsIntelSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!sess.canView) return res.status(403).json({ ok: false, code: 'ROLE_FORBIDDEN', error: 'Operational intelligence is available to owners, managers, finance, and chefs only.' });
    const branchId = String(req.query.branchId || sess.defaultBranchId);
    const channel = (String(req.query.channel || 'DINE_IN').toUpperCase() as PricingChannel);
    try {
      const matrix = getCachedMenuEngineering(
        sess.tenantId,
        branchId,
        channel,
        sess.authorizedBranchIds
      );
      return res.json({ ok: true, menuEngineering: matrix });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/menu-engineering/evaluate', (req, res) => {
    const sess = resolveOpsIntelSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!sess.canView) return res.status(403).json({ ok: false, code: 'ROLE_FORBIDDEN', error: 'Operational intelligence is available to owners, managers, finance, and chefs only.' });
    try {
      const body = req.body as {
        branchId?: string;
        branchName?: string;
        channel?: PricingChannel;
        currency?: SupportedCurrency;
        atIso?: string;
        items?: MenuEngineeringItemInput[];
      };
      const matrix = evaluateLivePricedMenuEngineering(sess.tenantId, {
        branchId: body.branchId || sess.defaultBranchId,
        branchName: body.branchName || 'Main Branch',
        channel: body.channel || 'DINE_IN',
        currency: body.currency || 'PKR',
        atIso: body.atIso,
        authorizedBranchIds: sess.authorizedBranchIds,
        items: Array.isArray(body.items) ? body.items : [],
      });
      return res.json({ ok: true, menuEngineering: matrix });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  // Three-Way Reconciliation: Import, Match, Unmatched Queue & Manual Decisions
  router.post('/reconciliation/import', (req, res) => {
    const sess = resolveOpsIntelSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!sess.canView) return res.status(403).json({ ok: false, code: 'ROLE_FORBIDDEN', error: 'Operational intelligence is available to owners, managers, finance, and chefs only.' });
    if (!sess.canApproveRecon) {
      return res.status(403).json({
        ok: false,
        code: 'ROLE_FORBIDDEN',
        error: 'Only authorized managers, finance, or owners can import settlement batches.',
      });
    }
    try {
      const body = req.body as {
        branchId?: string;
        sourceChannel: ReconSourceChannel;
        providerName: string;
        periodStart: string;
        periodEnd: string;
        currency?: SupportedCurrency;
        importSha256?: string;
        lines: ReconImportLineInput[];
      };
      const result = importReconciliationBatch(sess.tenantId, {
        branchId: body.branchId || sess.defaultBranchId,
        sourceChannel: body.sourceChannel,
        providerName: body.providerName || body.sourceChannel,
        periodStart: body.periodStart,
        periodEnd: body.periodEnd,
        currency: body.currency || 'PKR',
        importSha256: body.importSha256,
        actorId: sess.actorId,
        authorizedBranchIds: sess.authorizedBranchIds,
        lines: Array.isArray(body.lines) ? body.lines : [],
      });
      return res.status(201).json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/reconciliation/match', (req, res) => {
    const sess = resolveOpsIntelSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!sess.canView) return res.status(403).json({ ok: false, code: 'ROLE_FORBIDDEN', error: 'Operational intelligence is available to owners, managers, finance, and chefs only.' });
    if (!sess.canApproveRecon) {
      return res.status(403).json({
        ok: false,
        code: 'ROLE_FORBIDDEN',
        error: 'Only authorized managers, finance, or owners can run 3-way reconciliation.',
      });
    }
    try {
      const branchId = String(req.body?.branchId || sess.defaultBranchId);
      const summary = runThreeWayReconciliation(sess.tenantId, {
        branchId,
        authorizedBranchIds: sess.authorizedBranchIds,
      });
      return res.json({ ok: true, summary });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.get('/reconciliation/unmatched', (req, res) => {
    const sess = resolveOpsIntelSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!sess.canView) return res.status(403).json({ ok: false, code: 'ROLE_FORBIDDEN', error: 'Operational intelligence is available to owners, managers, finance, and chefs only.' });
    const branchId = String(req.query.branchId || sess.defaultBranchId);
    try {
      const workbench = getReconciliationWorkbench(sess.tenantId, {
        branchId,
        authorizedBranchIds: sess.authorizedBranchIds,
      });
      return res.json({ ok: true, workbench });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/reconciliation/decisions', (req, res) => {
    const sess = resolveOpsIntelSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!sess.canView) return res.status(403).json({ ok: false, code: 'ROLE_FORBIDDEN', error: 'Operational intelligence is available to owners, managers, finance, and chefs only.' });
    if (!sess.canApproveRecon) {
      return res.status(403).json({
        ok: false,
        code: 'ROLE_FORBIDDEN',
        error: 'Only authorized managers, finance, or owners can approve reconciliation adjustments.',
      });
    }
    try {
      const body = req.body as {
        branchId?: string;
        candidateId?: string | null;
        itemId?: string | null;
        decision: ReconDecisionRecord['decision'];
        reason: string;
        varianceMinor?: number;
      };
      const record = recordManualReconciliationDecision(sess.tenantId, {
        branchId: body.branchId || sess.defaultBranchId,
        candidateId: body.candidateId ?? null,
        itemId: body.itemId ?? null,
        decision: body.decision,
        reason: body.reason,
        varianceMinor: body.varianceMinor,
        actorId: sess.actorId,
        authorizedBranchIds: sess.authorizedBranchIds,
      });
      return res.status(201).json({ ok: true, decision: record });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  // Loss-Prevention Anomaly Feed & Human Review
  router.get('/anomalies', (req, res) => {
    const sess = resolveOpsIntelSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!sess.canView) return res.status(403).json({ ok: false, code: 'ROLE_FORBIDDEN', error: 'Operational intelligence is available to owners, managers, finance, and chefs only.' });
    const branchId = req.query.branchId ? String(req.query.branchId) : undefined;
    try {
      const feed = listAnomalyFeed(sess.tenantId, {
        branchId,
        authorizedBranchIds: sess.authorizedBranchIds,
      });
      return res.json({ ok: true, ...feed });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/anomalies/ingest', (req, res) => {
    const sess = resolveOpsIntelSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!sess.canView) return res.status(403).json({ ok: false, code: 'ROLE_FORBIDDEN', error: 'Operational intelligence is available to owners, managers, finance, and chefs only.' });
    try {
      const body = req.body as {
        branchId?: string;
        eventType: AnomalyEventType;
        localBusinessDate: string;
        currency?: SupportedCurrency;
        impactMinor: number;
        baselineBps: number;
        observedBps: number;
        evidence?: Record<string, unknown>;
        dedupeKey?: string;
      };
      const result = ingestLossPreventionAnomaly(sess.tenantId, {
        branchId: body.branchId || sess.defaultBranchId,
        eventType: body.eventType,
        localBusinessDate: body.localBusinessDate,
        currency: body.currency || 'PKR',
        impactMinor: body.impactMinor,
        baselineBps: body.baselineBps,
        observedBps: body.observedBps,
        evidence: body.evidence || {},
        dedupeKey: body.dedupeKey,
        authorizedBranchIds: sess.authorizedBranchIds,
      });
      return res.status(201).json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/anomalies/:id/review', (req, res) => {
    const sess = resolveOpsIntelSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!sess.canView) return res.status(403).json({ ok: false, code: 'ROLE_FORBIDDEN', error: 'Operational intelligence is available to owners, managers, finance, and chefs only.' });
    if (!sess.canReviewAnomalies) {
      return res.status(403).json({
        ok: false,
        code: 'ROLE_FORBIDDEN',
        error: 'Only authorized managers, finance, or owners can review anomaly events.',
      });
    }
    try {
      const body = req.body as {
        action: AnomalyReviewActionRecord['action'];
        notes: string;
      };
      const result = reviewAnomalyEvent(sess.tenantId, {
        anomalyEventId: req.params.id,
        action: body.action,
        reviewerId: sess.actorId,
        notes: body.notes,
        authorizedBranchIds: sess.authorizedBranchIds,
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  return router;
}
