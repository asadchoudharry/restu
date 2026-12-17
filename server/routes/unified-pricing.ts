import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope, setScopedUser, type RequestScope } from '../context.ts';
import { setSessionCookies, signSessionToken } from '../../src/middleware/auth.ts';
import {
  buildOfflineLanPriceBookBundle,
  calculateUnifiedOrderPricing,
  configureUnifiedPricingPolicy,
  createOrderPriceSnapshot,
  getOrderPriceSnapshot,
  getPricingAuditTrail,
  getTenantUnifiedPricingState,
  isHqPricingRole,
  listTerminalBundleAcks,
  recordTerminalBundleAck,
  resolveUnifiedItemPrice,
  reviewPricingRuleApproval,
  setBranchGuardrailPolicy,
  upsertPricingRule,
  upsertPromotionRule,
  type PricingActorContext,
  type PricingChannel,
} from '../services/unified-franchise-pricing-engine.ts';

export interface ResolvedSessionBranchContext {
  actor: PricingActorContext;
  branchSessionVersion: number;
  activeBranchId?: string;
  allowedBranchIds: string[];
  isHq: boolean;
}

/**
 * Derives actor identity, role, and permitted branch/franchise scope EXCLUSIVELY
 * from the authenticated session + server-side staff membership (never req.body).
 */
export function resolveAuthenticatedActorScope(scope: RequestScope): ResolvedSessionBranchContext {
  const user = scope.user;
  const role = String(user?.role || 'UNKNOWN');
  const isHq = isHqPricingRole(role);

  const staffRecord = user?.id
    ? (scope.db.staff || []).find((s) => s.id === user.id || (user.email && s.email === user.email))
    : undefined;

  const branchSet = new Set<string>();
  if (user?.branchId) branchSet.add(user.branchId);
  for (const bid of user?.allowedBranchIds || []) {
    if (bid) branchSet.add(bid);
  }
  for (const bid of staffRecord?.assignedBranchIds || []) {
    if (bid) branchSet.add(bid);
  }
  if (staffRecord?.branch) branchSet.add(staffRecord.branch);

  const allowedBranchIds = Array.from(branchSet);
  const activeBranchId = user?.branchId || allowedBranchIds[0] || undefined;
  const branchSessionVersion = Number(user?.branchSessionVersion || 1);

  return {
    actor: {
      actorId: String(user?.id || 'unknown'),
      actorName: String(user?.name || 'Unknown'),
      role,
      branchId: activeBranchId,
      franchiseId: user?.franchiseId,
      allowedBranchIds,
    },
    branchSessionVersion,
    activeBranchId,
    allowedBranchIds,
    isHq,
  };
}

/**
 * Rejects requests carrying stale branch session versions or mismatched active branch headers
 * after a branch switch so stale terminal tabs cannot write into the wrong branch.
 */
export function validateBranchContextFreshness(
  req: Request,
  ctx: ResolvedSessionBranchContext
): { ok: true } | { ok: false; status: number; error: string; message: string } {
  const headerVersionRaw = req.headers['x-branch-session-version'];
  if (headerVersionRaw !== undefined && String(headerVersionRaw).trim() !== '') {
    const clientVer = Number(headerVersionRaw);
    if (!Number.isFinite(clientVer) || clientVer < ctx.branchSessionVersion) {
      return {
        ok: false,
        status: 409,
        error: 'STALE_BRANCH_CONTEXT',
        message: `Branch session version ${headerVersionRaw} is stale (current version: ${ctx.branchSessionVersion}). Refresh branch context before retrying.`,
      };
    }
  }

  const headerBranchRaw = req.headers['x-active-branch-id'];
  if (headerBranchRaw !== undefined && String(headerBranchRaw).trim() !== '') {
    const clientBranch = String(headerBranchRaw).trim();
    if (ctx.activeBranchId && clientBranch !== ctx.activeBranchId) {
      return {
        ok: false,
        status: 409,
        error: 'STALE_BRANCH_CONTEXT',
        message: `Active branch header "${clientBranch}" does not match authenticated session branch "${ctx.activeBranchId}".`,
      };
    }
  }

  return { ok: true };
}

export function createUnifiedPricingRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  // Overview: policy, active/pending rules (scoped to authenticated role/branch), promotions, KPIs
  router.get('/overview', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const authCtx = resolveAuthenticatedActorScope(scope);
    const freshness = validateBranchContextFreshness(req, authCtx);
    if (!freshness.ok) {
      res.status(freshness.status).json(freshness);
      return;
    }

    const state = getTenantUnifiedPricingState(scope.tenantId);
    const visibleRules = authCtx.isHq
      ? state.rules
      : state.rules.filter(
          (r) =>
            r.scopeType === 'HQ' ||
            (r.scopeType === 'BRANCH' && authCtx.allowedBranchIds.includes(r.scopeId)) ||
            (r.scopeType === 'FRANCHISE' && authCtx.actor.franchiseId === r.scopeId)
        );
    const visiblePromos = authCtx.isHq
      ? state.promotions
      : state.promotions.filter(
          (p) =>
            p.scopeType === 'HQ' ||
            (p.scopeType === 'BRANCH' && authCtx.allowedBranchIds.includes(p.scopeId)) ||
            (p.scopeType === 'FRANCHISE' && authCtx.actor.franchiseId === p.scopeId)
        );

    const activeRules = visibleRules.filter((r) => r.status === 'ACTIVE');
    const pendingRules = visibleRules.filter((r) => r.status === 'PENDING_APPROVAL');
    const acks = listTerminalBundleAcks(
      scope.tenantId,
      authCtx.isHq ? undefined : authCtx.activeBranchId
    );

    res.json({
      ok: true,
      version: state.version,
      policy: state.policy,
      actorScope: {
        role: authCtx.actor.role,
        isHq: authCtx.isHq,
        activeBranchId: authCtx.activeBranchId,
        allowedBranchIds: authCtx.allowedBranchIds,
        franchiseId: authCtx.actor.franchiseId,
        branchSessionVersion: authCtx.branchSessionVersion,
      },
      kpis: {
        activeRulesCount: activeRules.length,
        pendingApprovalCount: pendingRules.length,
        promotionsCount: visiblePromos.filter((p) => p.active).length,
        snapshotsCount: Object.keys(state.snapshots).length,
        auditEntriesCount: state.auditLog.length,
        terminalAcksCount: acks.length,
      },
      rules: visibleRules,
      promotions: visiblePromos,
      terminalBundleAcks: acks,
    });
  });

  // Switch active branch within authenticated membership and invalidate stale branch state
  router.post('/session/switch-branch', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const user = scope.user;
    if (!user) {
      res.status(401).json({ ok: false, error: 'AUTH_REQUIRED', message: 'Authentication required.' });
      return;
    }

    const targetBranchId = String(req.body?.branchId || '').trim();
    if (!targetBranchId) {
      res.status(400).json({ ok: false, error: 'MISSING_BRANCH_ID', message: 'branchId is required.' });
      return;
    }

    const authCtx = resolveAuthenticatedActorScope(scope);
    if (!authCtx.isHq && !authCtx.allowedBranchIds.includes(targetBranchId)) {
      res.status(403).json({
        ok: false,
        error: 'FORBIDDEN_BRANCH_SWITCH',
        message: `User is not assigned to branch "${targetBranchId}".`,
      });
      return;
    }

    const nextVersion = authCtx.branchSessionVersion + 1;
    const updatedUser = {
      ...user,
      branchId: targetBranchId,
      allowedBranchIds: authCtx.allowedBranchIds.length > 0 ? authCtx.allowedBranchIds : [targetBranchId],
      branchSessionVersion: nextVersion,
    };
    setScopedUser(updatedUser);

    const sessionToken = signSessionToken({
      id: updatedUser.id,
      name: updatedUser.name,
      role: updatedUser.role,
      email: updatedUser.email,
      authMode: updatedUser.authMode || 'PIN',
      tenantId: scope.tenantId,
      branchId: targetBranchId,
      franchiseId: updatedUser.franchiseId,
      assignedBranchIds: updatedUser.allowedBranchIds,
      branchSessionVersion: nextVersion,
    });
    setSessionCookies(req, res, sessionToken, scope.tenantId);

    res.json({
      ok: true,
      branchId: targetBranchId,
      branchSessionVersion: nextVersion,
      sessionToken,
    });
  });

  // Update tenant pricing policy (HQ/Admin only)
  router.put('/policy', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const authCtx = resolveAuthenticatedActorScope(scope);
    const freshness = validateBranchContextFreshness(req, authCtx);
    if (!freshness.ok) {
      res.status(freshness.status).json(freshness);
      return;
    }
    const result = configureUnifiedPricingPolicy(scope.tenantId, authCtx.actor, req.body || {});
    if (!result.ok) {
      res.status(result.error.startsWith('FORBIDDEN') ? 403 : 400).json(result);
      return;
    }
    res.json(result);
  });

  // Configure branch-specific guardrail band (HQ/Admin only)
  router.put('/guardrails/:branchId', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const authCtx = resolveAuthenticatedActorScope(scope);
    const freshness = validateBranchContextFreshness(req, authCtx);
    if (!freshness.ok) {
      res.status(freshness.status).json(freshness);
      return;
    }
    const result = setBranchGuardrailPolicy(
      scope.tenantId,
      authCtx.actor,
      String(req.params.branchId || ''),
      req.body
    );
    if (!result.ok) {
      res.status(result.error.startsWith('FORBIDDEN') ? 403 : 400).json(result);
      return;
    }
    res.json(result);
  });

  // Create or update a pricing rule (HQ / Franchise / Branch scoped with guardrails)
  router.post('/rules', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const authCtx = resolveAuthenticatedActorScope(scope);
    const freshness = validateBranchContextFreshness(req, authCtx);
    if (!freshness.ok) {
      res.status(freshness.status).json(freshness);
      return;
    }
    const result = upsertPricingRule(scope.tenantId, authCtx.actor, req.body || {});
    if (!result.ok) {
      res.status(result.error.startsWith('FORBIDDEN') ? 403 : 400).json(result);
      return;
    }
    res.status(result.requiresApproval ? 202 : 201).json(result);
  });

  // HQ Approval / Rejection of out-of-band pricing rule
  router.post('/rules/:ruleId/review', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const authCtx = resolveAuthenticatedActorScope(scope);
    const freshness = validateBranchContextFreshness(req, authCtx);
    if (!freshness.ok) {
      res.status(freshness.status).json(freshness);
      return;
    }
    const decision = String(req.body?.decision || '').toUpperCase();
    if (decision !== 'APPROVE' && decision !== 'REJECT') {
      res.status(400).json({
        ok: false,
        error: 'INVALID_DECISION',
        message: 'decision must be APPROVE or REJECT.',
      });
      return;
    }
    const result = reviewPricingRuleApproval(scope.tenantId, authCtx.actor, {
      ruleId: String(req.params.ruleId || ''),
      decision,
      reason: req.body?.reason ? String(req.body.reason) : undefined,
    });
    if (!result.ok) {
      const status =
        result.error === 'RULE_NOT_FOUND'
          ? 404
          : result.error.startsWith('FORBIDDEN')
            ? 403
            : 400;
      res.status(status).json(result);
      return;
    }
    res.json(result);
  });

  // Upsert promotion rule
  router.post('/promotions', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const authCtx = resolveAuthenticatedActorScope(scope);
    const freshness = validateBranchContextFreshness(req, authCtx);
    if (!freshness.ok) {
      res.status(freshness.status).json(freshness);
      return;
    }
    const result = upsertPromotionRule(scope.tenantId, authCtx.actor, req.body || {});
    if (!result.ok) {
      res.status(result.error.startsWith('FORBIDDEN') ? 403 : 400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  // Resolve single item price with full resolution trace
  router.post('/resolve-item', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const authCtx = resolveAuthenticatedActorScope(scope);
    const menuItemId = String(req.body?.menuItemId || '');
    const item = scope.db.catalog.find((m) => m.id === menuItemId);
    if (!item) {
      res.status(404).json({
        ok: false,
        error: 'MENU_ITEM_NOT_FOUND',
        message: `Menu item "${menuItemId}" not found.`,
      });
      return;
    }
    const resolvedBranchId = authCtx.isHq
      ? req.body?.branchId
        ? String(req.body.branchId)
        : authCtx.activeBranchId
      : authCtx.activeBranchId;

    const resolved = resolveUnifiedItemPrice(scope.tenantId, {
      item,
      branchName: String(req.body?.branchName || 'Main Branch'),
      branchId: resolvedBranchId,
      franchiseId: req.body?.franchiseId ? String(req.body.franchiseId) : authCtx.actor.franchiseId,
      channel: (req.body?.channel || 'DINE_IN') as PricingChannel,
      happyHourActive: Boolean(req.body?.happyHourActive),
      priceLevel: req.body?.priceLevel,
      variantId: req.body?.variantId ? String(req.body.variantId) : undefined,
      variantBasePricePaisa: req.body?.variantBasePricePaisa,
      isCombo: Boolean(req.body?.isCombo),
      comboId: req.body?.comboId ? String(req.body.comboId) : undefined,
      modifiers: Array.isArray(req.body?.modifiers) ? req.body.modifiers : [],
      atIso: req.body?.atIso ? String(req.body.atIso) : undefined,
    });
    res.json({ ok: true, resolved });
  });

  // Calculate full order pricing (lines, promos, tax, service charge, delivery, rounding, GL)
  router.post('/calculate-order', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const authCtx = resolveAuthenticatedActorScope(scope);
    const rawLines = Array.isArray(req.body?.lines) ? req.body.lines : [];
    if (rawLines.length === 0) {
      res.status(400).json({ ok: false, error: 'EMPTY_LINES', message: 'Provide at least one order line.' });
      return;
    }
    const lines = [];
    for (const raw of rawLines) {
      const item = scope.db.catalog.find((m) => m.id === String(raw.menuItemId || raw.itemId || ''));
      if (!item) {
        res.status(404).json({
          ok: false,
          error: 'MENU_ITEM_NOT_FOUND',
          message: `Menu item "${raw.menuItemId || raw.itemId}" not found.`,
        });
        return;
      }
      lines.push({
        item,
        qty: Number(raw.qty || 1),
        variantId: raw.variantId ? String(raw.variantId) : undefined,
        variantBasePricePaisa: raw.variantBasePricePaisa,
        isCombo: Boolean(raw.isCombo),
        comboId: raw.comboId ? String(raw.comboId) : undefined,
        modifiers: Array.isArray(raw.modifiers) ? raw.modifiers : [],
        manualLineDiscountPaisa: raw.manualLineDiscountPaisa,
      });
    }

    const resolvedBranchId = authCtx.isHq
      ? req.body?.branchId
        ? String(req.body.branchId)
        : authCtx.activeBranchId
      : authCtx.activeBranchId;

    const pricing = calculateUnifiedOrderPricing(scope.tenantId, {
      lines,
      branchName: String(req.body?.branchName || 'Main Branch'),
      branchId: resolvedBranchId,
      franchiseId: req.body?.franchiseId ? String(req.body.franchiseId) : authCtx.actor.franchiseId,
      channel: (req.body?.channel || 'DINE_IN') as PricingChannel,
      happyHourActive: Boolean(req.body?.happyHourActive),
      priceLevel: req.body?.priceLevel,
      promoCodes: Array.isArray(req.body?.promoCodes) ? req.body.promoCodes : [],
      deliveryFeeOverridePaisa: req.body?.deliveryFeeOverridePaisa,
      atIso: req.body?.atIso ? String(req.body.atIso) : undefined,
    });
    res.json({ ok: true, pricing });
  });

  // Freeze immutable order/invoice price snapshot
  router.post('/snapshots', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const authCtx = resolveAuthenticatedActorScope(scope);
    const orderId = String(req.body?.orderId || '').trim();
    if (!orderId || !req.body?.pricing) {
      res.status(400).json({
        ok: false,
        error: 'INVALID_SNAPSHOT_REQUEST',
        message: 'orderId and pricing payload are required.',
      });
      return;
    }
    const result = createOrderPriceSnapshot(scope.tenantId, authCtx.actor, {
      orderId,
      invoiceNumber: req.body?.invoiceNumber ? String(req.body.invoiceNumber) : undefined,
      pricing: req.body.pricing,
    });
    res.status(result.alreadyExisted ? 200 : 201).json(result);
  });

  router.get('/snapshots/:orderId', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const snapshot = getOrderPriceSnapshot(scope.tenantId, String(req.params.orderId || ''));
    if (!snapshot) {
      res.status(404).json({ ok: false, error: 'SNAPSHOT_NOT_FOUND' });
      return;
    }
    res.json({ ok: true, snapshot });
  });

  // Signed offline/LAN price book bundle for a branch (branch-scoped)
  router.get('/offline-bundle/:branchId', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const authCtx = resolveAuthenticatedActorScope(scope);
    const branchId = String(req.params.branchId || '').trim();
    if (!authCtx.isHq && !authCtx.allowedBranchIds.includes(branchId)) {
      res.status(403).json({
        ok: false,
        error: 'FORBIDDEN_BRANCH',
        message: `Not authorized to fetch offline pricing bundle for branch "${branchId}".`,
      });
      return;
    }
    const bundle = buildOfflineLanPriceBookBundle(scope.tenantId, {
      branchId,
      franchiseId: req.query?.franchiseId ? String(req.query.franchiseId) : authCtx.actor.franchiseId,
    });
    res.json({ ok: true, bundle });
  });

  // Terminal acknowledgement of offline bundle activation / LKG fallback
  router.post('/offline-bundle/:branchId/ack', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const authCtx = resolveAuthenticatedActorScope(scope);
    const branchId = String(req.params.branchId || '').trim();
    if (!authCtx.isHq && !authCtx.allowedBranchIds.includes(branchId)) {
      res.status(403).json({
        ok: false,
        error: 'FORBIDDEN_BRANCH',
        message: `Not authorized to acknowledge offline bundle for branch "${branchId}".`,
      });
      return;
    }
    const result = recordTerminalBundleAck(scope.tenantId, {
      branchId,
      terminalId: String(req.body?.terminalId || scope.clientId || 'POS-DEFAULT'),
      franchiseId: req.body?.franchiseId ? String(req.body.franchiseId) : authCtx.actor.franchiseId,
      bundleVersion: Number(req.body?.bundleVersion || 1),
      bundleChecksumSha256: String(req.body?.bundleChecksumSha256 || ''),
      currency: String(req.body?.currency || 'PKR'),
      fiscalTaxRateBps: Math.max(0, Number(req.body?.fiscalTaxRateBps || 0)),
      effectiveFrom: String(req.body?.effectiveFrom || new Date().toISOString()),
      expiresAt: String(req.body?.expiresAt || new Date().toISOString()),
      status: req.body?.status,
      detailMessage: req.body?.detailMessage ? String(req.body.detailMessage) : undefined,
      activatedAt: String(req.body?.activatedAt || new Date().toISOString()),
      lastReconciledAt: req.body?.lastReconciledAt ? String(req.body.lastReconciledAt) : undefined,
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.get('/offline-bundle/:branchId/acks', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const authCtx = resolveAuthenticatedActorScope(scope);
    const branchId = String(req.params.branchId || '').trim();
    if (!authCtx.isHq && !authCtx.allowedBranchIds.includes(branchId)) {
      res.status(403).json({ ok: false, error: 'FORBIDDEN_BRANCH' });
      return;
    }
    res.json({ ok: true, acks: listTerminalBundleAcks(scope.tenantId, branchId) });
  });

  // Audit trail (branch users see only their branch + HQ audit entries)
  router.get('/audit', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const authCtx = resolveAuthenticatedActorScope(scope);
    const requestedScopeId = req.query?.scopeId ? String(req.query.scopeId) : undefined;
    const entries = getPricingAuditTrail(scope.tenantId, {
      entityType: req.query?.entityType
        ? (String(req.query.entityType) as 'POLICY' | 'GUARDRAIL' | 'RULE' | 'PROMO' | 'SNAPSHOT')
        : undefined,
      scopeId: authCtx.isHq ? requestedScopeId : authCtx.activeBranchId,
      limit: req.query?.limit ? Number(req.query.limit) : undefined,
    });
    res.json({ ok: true, entries });
  });

  return router;
}
