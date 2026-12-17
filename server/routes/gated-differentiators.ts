/**
 * Phase 09 — Gated Competitive Differentiators API Router
 * Mounted at /api/v1/gated-features
 *
 * All capabilities are default OFF / inert until legal, privacy, consent,
 * and licensed-partner gates are explicitly approved.
 */

import { Router, type Request, type Response } from 'express';
import {
  accessCctvClip,
  awardStaffBounty,
  createBnplPartnerReferral,
  createBountyRule,
  createSplitSettlementInstruction,
  createSurplusOffer,
  executeVoiceCopilotJob,
  generateKdsDynamicMenuSuggestion,
  getAnonymisedCityBenchmark,
  getGatedDifferentiatorsOverview,
  listFeatureApprovals,
  recordFeatureConsent,
  recordPooledBuyingInterest,
  requestAuthorisedCctvClip,
  reserveSurplusOffer,
  revokeFeatureConsent,
  submitBenchmarkContribution,
  submitVoiceCopilotJob,
  updateFeatureApprovalGate,
  type GatedFeatureKey,
  type SettlementLeg,
  type SupportedCurrency,
} from '../services/gated-differentiators-engine.ts';
import type { PricingChannel } from '../services/unified-franchise-pricing-engine.ts';
import type { MenuItem } from '../../src/types/rektrs.ts';
import { getRequestScopeOrNull } from '../context.ts';

function resolveSession(req: Request): {
  tenantId: string;
  actorId: string;
  isAdmin: boolean;
  isOwnerWide: boolean;
  branchId: string;
} {
  const scope = getRequestScopeOrNull();
  const sessionUser = (req as unknown as { sessionUser?: { id?: string; email?: string; role?: string; tenantId?: string; master_admin?: boolean; branchId?: string } }).sessionUser;
  const user = scope?.user || sessionUser;
  const tenantId = user ? scope?.tenantId || sessionUser?.tenantId || '' : '';
  const role = String(user?.role || '').toUpperCase();
  const isPlatform = Boolean((user as { master_admin?: boolean } | undefined)?.master_admin) || role === 'PLATFORM_ADMIN' || role === 'SUPER_ADMIN' || role === 'MASTER_ADMIN';
  const isAdmin = isPlatform || role === 'OWNER' || role === 'MANAGER';
  return {
    tenantId,
    actorId: user?.email || user?.id || 'session_user',
    isAdmin,
    isOwnerWide: isPlatform || role === 'OWNER',
    branchId: user?.branchId || 'main-branch',
  };
}

function sendTypedError(res: Response, err: unknown) {
  const e = err as Error & { statusCode?: number; code?: string };
  return res.status(e.statusCode || 400).json({
    ok: false,
    code: e.code || 'GATED_FEATURE_ERROR',
    error: e.message || 'Gated capability request failed.',
  });
}

export function createGatedDifferentiatorsRouter(): Router {
  const router = Router();
  router.use((req, res, next) => {
    const sess = resolveSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!sess.isAdmin) return res.status(403).json({ ok: false, code: 'ROLE_FORBIDDEN', error: 'Optional capabilities are available to owners and managers only.' });
    return next();
  });

  router.get('/overview', (req, res) => {
    const sess = resolveSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    return res.json({ ok: true, ...getGatedDifferentiatorsOverview(sess.tenantId) });
  });

  router.get('/approvals', (req, res) => {
    const sess = resolveSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    return res.json({ ok: true, approvals: listFeatureApprovals(sess.tenantId) });
  });

  router.post('/approvals', (req, res) => {
    const sess = resolveSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!sess.isAdmin) {
      return res.status(403).json({
        ok: false,
        code: 'ROLE_FORBIDDEN',
        error: 'Only owners or authorized administrators can update feature activation gates.',
      });
    }
    try {
      const body = req.body as {
        featureKey: GatedFeatureKey;
        enabled: boolean;
        legalApproved: boolean;
        providerValidated?: boolean;
        privacyNoticeApproved?: boolean;
        jurisdiction?: string;
      };
      const approval = updateFeatureApprovalGate(sess.tenantId, {
        ...body,
        actorId: sess.actorId,
      });
      return res.json({ ok: true, approval });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/consent/opt-in', (req, res) => {
    const sess = resolveSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const body = req.body as { featureKey: GatedFeatureKey; version?: string; retentionDays?: number };
      const consent = recordFeatureConsent(sess.tenantId, {
        featureKey: body.featureKey,
        version: body.version || 'v1',
        retentionDays: body.retentionDays ?? null,
        actorId: sess.actorId,
      });
      return res.status(201).json({ ok: true, consent });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/consent/revoke', (req, res) => {
    const sess = resolveSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const body = req.body as { featureKey: GatedFeatureKey };
      const result = revokeFeatureConsent(sess.tenantId, {
        featureKey: body.featureKey,
        actorId: sess.actorId,
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/benchmark/contribute', (req, res) => {
    const sess = resolveSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const result = submitBenchmarkContribution(sess.tenantId, req.body);
      return res.status(201).json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.get('/benchmark/aggregate', (req, res) => {
    const sess = resolveSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const cohort = getAnonymisedCityBenchmark(sess.tenantId, {
        city: String(req.query.city || ''),
        category: String(req.query.category || ''),
        localBusinessDate: String(req.query.date || new Date().toISOString().slice(0, 10)),
      });
      return res.json({ ok: true, cohort });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/buying/interest', (req, res) => {
    const sess = resolveSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const campaign = recordPooledBuyingInterest(sess.tenantId, {
        ...req.body,
        actorId: sess.actorId,
      });
      return res.status(201).json({ ok: true, campaign });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/voice/submit', (req, res) => {
    const sess = resolveSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const job = submitVoiceCopilotJob(sess.tenantId, {
        branchId: (sess.isOwnerWide ? req.body?.branchId : undefined) || sess.branchId,
        languageCode: req.body?.languageCode || 'ur',
        transcriptText: String(req.body?.transcriptText || ''),
        intentAction: String(req.body?.intentAction || ''),
        isWriteAction: Boolean(req.body?.isWriteAction),
        actorId: sess.actorId,
      });
      return res.status(201).json({ ok: true, job });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/voice/:id/execute', (req, res) => {
    const sess = resolveSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const job = executeVoiceCopilotJob(sess.tenantId, {
        jobId: req.params.id,
        transcriptReviewed: Boolean(req.body?.transcriptReviewed),
        writeConfirmed: Boolean(req.body?.writeConfirmed),
      });
      return res.json({ ok: true, job });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/cctv/clips', (req, res) => {
    const sess = resolveSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const clip = requestAuthorisedCctvClip(sess.tenantId, {
        ...req.body,
        branchId: (sess.isOwnerWide ? req.body?.branchId : undefined) || sess.branchId,
        actorId: sess.actorId,
      });
      return res.status(201).json({ ok: true, clip });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.get('/cctv/clips/:id', (req, res) => {
    const sess = resolveSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const clip = accessCctvClip(sess.tenantId, { clipId: req.params.id });
      return res.json({ ok: true, clip });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/bnpl/referrals', (req, res) => {
    const sess = resolveSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const referral = createBnplPartnerReferral(sess.tenantId, {
        requestedAmountMinor: req.body?.requestedAmountMinor,
        currency: (req.body?.currency || 'PKR') as SupportedCurrency,
        actorId: sess.actorId,
      });
      return res.status(201).json({ ok: true, referral });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/settlement/preview', (req, res) => {
    const sess = resolveSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const instruction = createSplitSettlementInstruction(sess.tenantId, {
        orderId: String(req.body?.orderId || ''),
        currency: (req.body?.currency || 'PKR') as SupportedCurrency,
        totalMinor: req.body?.totalMinor,
        legs: (req.body?.legs || []) as SettlementLeg[],
      });
      return res.status(201).json({ ok: true, instruction });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/kds/suggest', (req, res) => {
    const sess = resolveSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const suggestion = generateKdsDynamicMenuSuggestion(sess.tenantId, {
        branchId: (sess.isOwnerWide ? req.body?.branchId : undefined) || sess.branchId,
        branchName: req.body?.branchName || 'Main Branch',
        channel: (req.body?.channel || 'DINE_IN') as PricingChannel,
        item: req.body?.item as MenuItem,
        kitchenLoadPct: Number(req.body?.kitchenLoadPct || 0),
        targetOrderStatus: req.body?.targetOrderStatus,
      });
      return res.status(201).json({ ok: true, suggestion });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/surplus/offers', (req, res) => {
    const sess = resolveSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const offer = createSurplusOffer(sess.tenantId, {
        ...req.body,
        branchId: (sess.isOwnerWide ? req.body?.branchId : undefined) || sess.branchId,
        currency: (req.body?.currency || 'PKR') as SupportedCurrency,
      });
      return res.status(201).json({ ok: true, offer });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/surplus/offers/:id/reserve', (req, res) => {
    const sess = resolveSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const offer = reserveSurplusOffer(sess.tenantId, {
        offerId: req.params.id,
        quantity: req.body?.quantity,
        expectedVersion: req.body?.expectedVersion,
      });
      return res.json({ ok: true, offer });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/bounties/rules', (req, res) => {
    const sess = resolveSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const rule = createBountyRule(sess.tenantId, {
        ...req.body,
        currency: (req.body?.currency || 'PKR') as SupportedCurrency,
        actorId: sess.actorId,
      });
      return res.status(201).json({ ok: true, rule });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/bounties/awards', (req, res) => {
    const sess = resolveSession(req);
    if (!sess.tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const award = awardStaffBounty(sess.tenantId, {
        ...req.body,
        approverId: sess.actorId,
      });
      return res.status(201).json({ ok: true, award });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  return router;
}
