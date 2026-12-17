import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  activateAddonItem,
  addEntitlementOverride,
  applySubscriptionChange,
  CANONICAL_OWNER_RATES_PAISA,
  convertTrialToPaidAddon,
  expireDueTrials,
  getCanonicalEntitlementsMode,
  getPlatformBillingCatalog,
  getTenantBillingState,
  previewSubscriptionChange,
  publishAddonVersion,
  publishPlanVersion,
  reconcileLegacyTenantEntitlements,
  resolveTenantEntitlements,
  shadowCompareEntitlements,
  startInPlanTrial,
  type CanonicalPlanId,
} from '../services/unified-billing-entitlements.ts';
import { getFeatureModuleCatalog } from '../services/feature-modules-engine.ts';

function getSessionActor(): { actorId: string; actorRole: string; tenantId: string; branchId: string | null; franchiseId: string | null } {
  const scope = getRequestScope();
  const user = scope.user;
  return {
    actorId: user?.email || user?.id || 'authenticated-user',
    actorRole: String(user?.role || 'STAFF').toUpperCase(),
    tenantId: scope.tenantId,
    branchId: user?.branchId ?? null,
    franchiseId: user?.franchiseId ?? null,
  };
}

function isPlatformAdmin(role: string): boolean {
  return role === 'PLATFORM_ADMIN' || role === 'MASTER_ADMIN' || role === 'SUPER_ADMIN';
}

function handleDomainError(res: Response, err: unknown): void {
  const e = err as Error & { statusCode?: number; code?: string };
  const message = e?.message || 'Billing entitlement operation failed.';
  const status =
    e?.statusCode ||
    (message.startsWith('REVISION_CONFLICT') ||
    message.startsWith('DUPLICATE_ADDON_ACTIVE') ||
    message.startsWith('ALREADY_INCLUDED_IN_PLAN') ||
    message.startsWith('TRIAL_ALREADY_ACTIVE')
      ? 409
      : message.startsWith('INVALID_') ||
        message.startsWith('CONSENT_REQUIRED') ||
        message.startsWith('IDEMPOTENCY_KEY_REQUIRED') ||
        message.startsWith('ADDON_NOT_FOUND') ||
        message.startsWith('TRIAL_NOT_')
      ? 400
      : 500);
  res.status(status).json({
    ok: false,
    code: e?.code || message.split(':')[0] || 'BILLING_ENTITLEMENT_ERROR',
    error: message,
  });
}

export function createUnifiedBillingRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  // 1. Platform Catalog (Active plan versions, add-on versions, module catalog, owner defaults)
  router.get('/catalog', deps.tillRoles, (_req: Request, res: Response) => {
    const catalog = getPlatformBillingCatalog();
    res.json({
      ok: true,
      mode: getCanonicalEntitlementsMode(),
      canonicalDefaultsPaisa: CANONICAL_OWNER_RATES_PAISA,
      activePlanVersions: catalog.planVersions.filter((v) => v.status === 'ACTIVE'),
      allPlanVersions: catalog.planVersions,
      activeAddonVersions: catalog.addonVersions.filter((v) => v.status === 'ACTIVE'),
      moduleCatalog: getFeatureModuleCatalog(),
    });
  });

  // 2. Super Admin: Publish new immutable plan version (future rates; existing tenants keep snapshots)
  router.post('/catalog/plan-versions', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    if (!isPlatformAdmin(actor.actorRole)) {
      res.status(403).json({
        ok: false,
        code: 'PLATFORM_ADMIN_REQUIRED',
        error: 'Only Platform Super Admin can publish new plan versions.',
      });
      return;
    }
    try {
      const body = req.body || {};
      const version = publishPlanVersion({
        planId: String(body.planId || '').toLowerCase() as CanonicalPlanId,
        monthlyPaisa: Number(body.monthlyPaisa),
        includedBranches: body.includedBranches !== undefined ? Number(body.includedBranches) : undefined,
        extraBranchPaisa: body.extraBranchPaisa !== undefined ? Number(body.extraBranchPaisa) : undefined,
        franchiseOutletPaisa: body.franchiseOutletPaisa !== undefined ? Number(body.franchiseOutletPaisa) : undefined,
        franchiseHqAddonPaisa: body.franchiseHqAddonPaisa !== undefined ? Number(body.franchiseHqAddonPaisa) : undefined,
        trialDays: body.trialDays !== undefined ? Number(body.trialDays) : undefined,
        includedModuleCodes: Array.isArray(body.includedModuleCodes) ? body.includedModuleCodes : undefined,
        effectiveFrom: typeof body.effectiveFrom === 'string' ? body.effectiveFrom : undefined,
        notes: typeof body.notes === 'string' ? body.notes : undefined,
        publishedBy: actor.actorId,
      });
      res.status(201).json({ ok: true, planVersion: version });
    } catch (err) {
      handleDomainError(res, err);
    }
  });

  // 3. Super Admin: Publish new immutable add-on version
  router.post('/catalog/addon-versions', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    if (!isPlatformAdmin(actor.actorRole)) {
      res.status(403).json({
        ok: false,
        code: 'PLATFORM_ADMIN_REQUIRED',
        error: 'Only Platform Super Admin can publish new add-on versions.',
      });
      return;
    }
    try {
      const body = req.body || {};
      const version = publishAddonVersion({
        addonCode: String(body.addonCode || ''),
        name: typeof body.name === 'string' ? body.name : undefined,
        addonType: body.addonType,
        moduleCode: body.moduleCode,
        monthlyPaisa: Number(body.monthlyPaisa),
        effectiveFrom: typeof body.effectiveFrom === 'string' ? body.effectiveFrom : undefined,
        createdBy: actor.actorId,
      });
      res.status(201).json({ ok: true, addonVersion: version });
    } catch (err) {
      handleDomainError(res, err);
    }
  });

  // 4. Resolve effective entitlements for the authenticated tenant (never trusts client tenantId)
  router.get('/entitlements', deps.tillRoles, (req: Request, res: Response) => {
    const actor = getSessionActor();
    const state = getTenantBillingState(actor.tenantId);
    const entitlements = resolveTenantEntitlements(actor.tenantId, {
      branchId: actor.branchId,
      franchiseId: actor.franchiseId,
    });
    const isAdmin = isPlatformAdmin(actor.actorRole);
    res.json({
      ok: true,
      entitlements: isAdmin
        ? entitlements
        : {
            ...entitlements,
            // Tenant UI sees effective enabled entitlements cleanly
            modules: entitlements.modules.filter((m) => m.enabled),
          },
      allModulesForUpgrade: entitlements.modules,
      subscription: state.subscription,
      activeItems: state.items.filter((i) => i.status === 'ACTIVE'),
      revisions: state.revisions.slice(0, 15),
    });
  });

  // 5. Shadow-compare legacy feature-modules-engine vs canonical resolver
  router.get('/entitlements/shadow-compare', deps.adminOnly, (_req: Request, res: Response) => {
    const actor = getSessionActor();
    const comparison = shadowCompareEntitlements(actor.tenantId);
    res.json({ ok: true, comparison });
  });

  // 6. Reconcile legacy tenant subscription/modules into canonical state with grandfathering
  router.post('/entitlements/reconcile-legacy', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    const body = req.body || {};
    const state = reconcileLegacyTenantEntitlements(actor.tenantId, {
      controlPlanePlanId: body.controlPlanePlanId,
      controlPlaneStatus: body.controlPlaneStatus,
      controlPlaneMonthlyPaisa:
        body.controlPlaneMonthlyPaisa !== undefined ? Number(body.controlPlaneMonthlyPaisa) : undefined,
      controlPlaneTrialEndsAt: body.controlPlaneTrialEndsAt,
      controlPlanePeriodEnd: body.controlPlanePeriodEnd,
      controlPlaneModuleIds: Array.isArray(body.controlPlaneModuleIds) ? body.controlPlaneModuleIds : undefined,
      enterpriseOverrides: body.enterpriseOverrides,
      actorId: actor.actorId,
      actorRole: actor.actorRole,
    });
    const entitlements = resolveTenantEntitlements(actor.tenantId);
    const comparison = shadowCompareEntitlements(actor.tenantId);
    res.json({ ok: true, subscription: state.subscription, entitlements, comparison });
  });

  // 7. Subscription change preview (exact integer-paisa delta + downgrade data-retention notice)
  router.post('/subscription/preview', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    try {
      const body = req.body || {};
      const preview = previewSubscriptionChange(actor.tenantId, {
        targetPlanId: String(body.targetPlanId || '').toLowerCase() as CanonicalPlanId,
        activeBranchesCount: body.activeBranchesCount !== undefined ? Number(body.activeBranchesCount) : undefined,
        franchiseOutletsCount: body.franchiseOutletsCount !== undefined ? Number(body.franchiseOutletsCount) : undefined,
        includeFranchiseHq: Boolean(body.includeFranchiseHq),
      });
      res.json({ ok: true, preview });
    } catch (err) {
      handleDomainError(res, err);
    }
  });

  // 8. Apply subscription plan change (idempotent + optimistic revision lock + explicit consent)
  router.post('/subscription/change', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    try {
      const body = req.body || {};
      const result = applySubscriptionChange(actor.tenantId, {
        targetPlanId: String(body.targetPlanId || '').toLowerCase() as CanonicalPlanId,
        expectedRevision: Number(body.expectedRevision),
        idempotencyKey: String(body.idempotencyKey || req.headers['idempotency-key'] || ''),
        consentAccepted: Boolean(body.consentAccepted),
        preserveGrandfatheredModules: Boolean(body.preserveGrandfatheredModules),
        actorId: actor.actorId,
        actorRole: actor.actorRole,
      });
      res.json(result);
    } catch (err) {
      handleDomainError(res, err);
    }
  });

  // 9. Activate composable add-on (explicit price consent + idempotency + no duplicate billing)
  router.post('/subscription/addons/activate', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    try {
      const body = req.body || {};
      const result = activateAddonItem(actor.tenantId, {
        addonCode: String(body.addonCode || ''),
        quantity: body.quantity !== undefined ? Number(body.quantity) : 1,
        expectedRevision: body.expectedRevision !== undefined ? Number(body.expectedRevision) : undefined,
        idempotencyKey: String(body.idempotencyKey || req.headers['idempotency-key'] || ''),
        consentAccepted: Boolean(body.consentAccepted),
        actorId: actor.actorId,
        actorRole: actor.actorRole,
      });
      res.status(result.idempotentReplay ? 200 : 201).json(result);
    } catch (err) {
      handleDomainError(res, err);
    }
  });

  // 10. Start in-plan module / add-on trial with explicit expiry
  router.post('/trials/start', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    try {
      const body = req.body || {};
      const result = startInPlanTrial(actor.tenantId, {
        grantType: body.grantType || 'MODULE_TRIAL',
        targetCode: String(body.targetCode || ''),
        durationDays: body.durationDays !== undefined ? Number(body.durationDays) : undefined,
        idempotencyKey: typeof body.idempotencyKey === 'string' ? body.idempotencyKey : undefined,
        actorId: actor.actorId,
        actorRole: actor.actorRole,
      });
      res.status(201).json(result);
    } catch (err) {
      handleDomainError(res, err);
    }
  });

  // 11. Expire due trials cleanly
  router.post('/trials/expire-due', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    const result = expireDueTrials(actor.tenantId, {
      asOfIso: typeof req.body?.asOfIso === 'string' ? req.body.asOfIso : undefined,
      actorId: actor.actorId,
      actorRole: actor.actorRole,
    });
    res.json({ ok: true, ...result });
  });

  // 12. Convert active trial to paid add-on with explicit consent (no double billing)
  router.post('/trials/:trialId/convert', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    try {
      const body = req.body || {};
      const result = convertTrialToPaidAddon(actor.tenantId, {
        trialId: String(req.params.trialId || ''),
        consentAccepted: Boolean(body.consentAccepted),
        idempotencyKey: String(body.idempotencyKey || req.headers['idempotency-key'] || ''),
        actorId: actor.actorId,
        actorRole: actor.actorRole,
      });
      res.json(result);
    } catch (err) {
      handleDomainError(res, err);
    }
  });

  // 13. Super Admin: Scoped entitlement override (ALLOW / DENY / MANDATORY_FRANCHISE)
  router.post('/overrides', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    if (!isPlatformAdmin(actor.actorRole)) {
      res.status(403).json({
        ok: false,
        code: 'PLATFORM_ADMIN_REQUIRED',
        error: 'Only Platform Super Admin can create entitlement overrides.',
      });
      return;
    }
    try {
      const body = req.body || {};
      const result = addEntitlementOverride(actor.tenantId, {
        scopeType: body.scopeType || 'TENANT',
        scopeId: body.scopeId,
        moduleCode: body.moduleCode,
        featureId: body.featureId,
        effect: body.effect,
        reason: String(body.reason || ''),
        effectiveFrom: body.effectiveFrom,
        effectiveTo: body.effectiveTo ?? null,
        actorId: actor.actorId,
        actorRole: actor.actorRole,
      });
      res.status(201).json(result);
    } catch (err) {
      handleDomainError(res, err);
    }
  });

  return router;
}
