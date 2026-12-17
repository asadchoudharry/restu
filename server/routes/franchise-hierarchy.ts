import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  acceptFranchiseInvitation,
  createFranchiseNetwork,
  createLegalEntity,
  disputeRoyaltyStatement,
  generateRoyaltyFundStatement,
  getHqDelegatedReport,
  getTenantFranchiseHierarchyState,
  inviteFranchisee,
  previewBillingModeAllocation,
  publishFranchiseModulePolicy,
  publishPayerAllocationVersion,
  publishRoyaltyRuleVersion,
  recordRoyaltyReturnReversal,
  recordRoyaltySaleOrder,
  registerOutlet,
  resolveFranchiseEffectiveModules,
  transferOutletOwnership,
  updateFranchiseNetworkRates,
} from '../services/franchise-hierarchy-engine.ts';

function getSessionActor() {
  const scope = getRequestScope();
  const user = scope.user;
  return {
    tenantId: scope.tenantId,
    actorId: user?.email || user?.id || 'authenticated-user',
    actorRole: String(user?.role || 'STAFF').toUpperCase(),
  };
}

function isPlatformAdmin(role: string): boolean {
  return role === 'PLATFORM_ADMIN' || role === 'MASTER_ADMIN' || role === 'SUPER_ADMIN';
}

function handleError(res: Response, err: unknown): void {
  const e = err as Error & { statusCode?: number; code?: string };
  const msg = e?.message || 'Franchise hierarchy operation failed.';
  const status =
    e?.statusCode ||
    (msg.includes('NOT_FOUND')
      ? 404
      : msg.includes('EXISTS')
      ? 409
      : msg.includes('MANDATORY_FRANCHISE') || msg.includes('DENIED') || msg.includes('NOT_DELEGATED')
      ? 403
      : msg.startsWith('INVALID_') || msg.includes('REQUIRED')
      ? 400
      : 500);
  res.status(status).json({
    ok: false,
    code: e?.code || msg.split(':')[0] || 'FRANCHISE_HIERARCHY_ERROR',
    error: msg,
  });
}

export function createFranchiseHierarchyRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  // 1. Full Hierarchy Overview (scoped strictly to authenticated tenantId)
  router.get('/overview', deps.adminOnly, (_req: Request, res: Response) => {
    const actor = getSessionActor();
    const state = getTenantFranchiseHierarchyState(actor.tenantId);
    res.json({
      ok: true,
      tenantId: actor.tenantId,
      legalEntities: state.legalEntities,
      networks: state.networks,
      agreements: state.agreements,
      outlets: state.outlets,
      payerAllocations: state.payerAllocations,
      modulePolicies: state.modulePolicies,
      royaltyRules: state.royaltyRules,
      statements: state.statements,
    });
  });

  // 2. Legal Entities
  router.post('/legal-entities', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    try {
      const entity = createLegalEntity(actor.tenantId, req.body || {});
      res.status(201).json({ ok: true, legalEntity: entity });
    } catch (err) {
      handleError(res, err);
    }
  });

  // 3. Franchise Networks
  router.post('/networks', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    try {
      const body = { ...(req.body || {}) };
      if (!isPlatformAdmin(actor.actorRole)) {
        delete body.franchiseHqMonthlyPaisa;
        delete body.outletMonthlyPaisa;
      }
      const network = createFranchiseNetwork(actor.tenantId, body);
      res.status(201).json({ ok: true, network });
    } catch (err) {
      handleError(res, err);
    }
  });

  // 4. Super Admin: Update Franchise HQ (Rs 15,000 default) & Outlet (Rs 10,000 default) Rates
  router.put('/networks/:networkId/rates', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    if (!isPlatformAdmin(actor.actorRole)) {
      res.status(403).json({
        ok: false,
        code: 'PLATFORM_ADMIN_REQUIRED',
        error: 'Only Platform Super Admin can update franchise network fee rates.',
      });
      return;
    }
    try {
      const network = updateFranchiseNetworkRates(actor.tenantId, {
        networkId: String(req.params.networkId || ''),
        franchiseHqMonthlyPaisa:
          req.body?.franchiseHqMonthlyPaisa !== undefined ? Number(req.body.franchiseHqMonthlyPaisa) : undefined,
        outletMonthlyPaisa:
          req.body?.outletMonthlyPaisa !== undefined ? Number(req.body.outletMonthlyPaisa) : undefined,
      });
      res.json({ ok: true, network });
    } catch (err) {
      handleError(res, err);
    }
  });

  // 5. Franchisee Invitations & Acceptance
  router.post('/agreements/invite', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    try {
      const agreement = inviteFranchisee(actor.tenantId, req.body || {});
      res.status(201).json({ ok: true, agreement });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/agreements/:agreementId/accept', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    try {
      const agreement = acceptFranchiseInvitation(actor.tenantId, {
        agreementId: String(req.params.agreementId || ''),
        acceptedBy: actor.actorId,
      });
      res.json({ ok: true, agreement });
    } catch (err) {
      handleError(res, err);
    }
  });

  // 6. Outlet / Branch / Cloud Kitchen Management & Ownership Transfer (Retains History)
  router.post('/outlets', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    try {
      const outlet = registerOutlet(actor.tenantId, req.body || {});
      res.status(201).json({ ok: true, outlet });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/outlets/:outletId/transfer', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    try {
      const outlet = transferOutletOwnership(actor.tenantId, {
        outletId: String(req.params.outletId || ''),
        toLegalEntityId: String(req.body?.toLegalEntityId || ''),
        toAgreementId: req.body?.toAgreementId ?? null,
        reason: String(req.body?.reason || ''),
        actorId: actor.actorId,
      });
      res.json({ ok: true, outlet });
    } catch (err) {
      handleError(res, err);
    }
  });

  // 7. Billing Modes & Effective-Dated Payer Allocation
  router.post('/agreements/:agreementId/payer-allocation', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    try {
      const allocation = publishPayerAllocationVersion(actor.tenantId, {
        agreementId: String(req.params.agreementId || ''),
        billingMode: req.body?.billingMode,
        hqShareBps: req.body?.hqShareBps !== undefined ? Number(req.body.hqShareBps) : undefined,
        franchiseeShareBps:
          req.body?.franchiseeShareBps !== undefined ? Number(req.body.franchiseeShareBps) : undefined,
        franchiseHqFeePaisa:
          isPlatformAdmin(actor.actorRole) && req.body?.franchiseHqFeePaisa !== undefined
            ? Number(req.body.franchiseHqFeePaisa)
            : undefined,
        outletFeePaisa:
          isPlatformAdmin(actor.actorRole) && req.body?.outletFeePaisa !== undefined
            ? Number(req.body.outletFeePaisa)
            : undefined,
        effectiveFrom: req.body?.effectiveFrom,
        publishedBy: actor.actorId,
      });
      res.status(201).json({ ok: true, allocation });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/agreements/:agreementId/billing-preview', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    try {
      const preview = previewBillingModeAllocation(actor.tenantId, {
        agreementId: String(req.params.agreementId || ''),
        outletCount: req.body?.outletCount !== undefined ? Number(req.body.outletCount) : undefined,
        includeHqPlatformFee: Boolean(req.body?.includeHqPlatformFee),
      });
      res.json({ ok: true, preview });
    } catch (err) {
      handleError(res, err);
    }
  });

  // 8. 3-Level Module Policy & Resolution Preview
  router.post('/networks/:networkId/module-policies', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    try {
      const policy = publishFranchiseModulePolicy(actor.tenantId, {
        networkId: String(req.params.networkId || ''),
        moduleCode: req.body?.moduleCode,
        enforcementLevel: req.body?.enforcementLevel,
        allowLocalMenuOverride: req.body?.allowLocalMenuOverride,
        publishedBy: actor.actorId,
      });
      res.status(201).json({ ok: true, policy });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/networks/:networkId/module-policies/preview', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    try {
      const resolution = resolveFranchiseEffectiveModules(actor.tenantId, {
        networkId: String(req.params.networkId || ''),
        franchiseeTenantId: String(req.body?.franchiseeTenantId || actor.tenantId),
        localOverrides: req.body?.localOverrides,
      });
      res.json({ ok: true, resolution });
    } catch (err) {
      handleError(res, err);
    }
  });

  // 9. Royalty & Marketing Fund Rules, Sales, Return Reversals, Statements & Disputes
  router.post('/agreements/:agreementId/royalty-rules', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    try {
      const rule = publishRoyaltyRuleVersion(actor.tenantId, {
        agreementId: String(req.params.agreementId || ''),
        royaltyBase: req.body?.royaltyBase,
        royaltyRateBps: Number(req.body?.royaltyRateBps),
        marketingFundRateBps: Number(req.body?.marketingFundRateBps),
        exemptTags: Array.isArray(req.body?.exemptTags) ? req.body.exemptTags : undefined,
        effectiveFrom: req.body?.effectiveFrom,
        publishedBy: actor.actorId,
      });
      res.status(201).json({ ok: true, rule });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/agreements/:agreementId/royalty-lines/sale', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    try {
      const result = recordRoyaltySaleOrder(actor.tenantId, {
        agreementId: String(req.params.agreementId || ''),
        outletId: String(req.body?.outletId || ''),
        orderId: String(req.body?.orderId || ''),
        idempotencyKey: String(req.body?.idempotencyKey || req.headers['idempotency-key'] || '') || undefined,
        lines: Array.isArray(req.body?.lines) ? req.body.lines : [],
      });
      res.status(result.idempotentReplay ? 200 : 201).json({ ok: true, ...result });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/agreements/:agreementId/royalty-lines/return', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    try {
      const line = recordRoyaltyReturnReversal(actor.tenantId, {
        agreementId: String(req.params.agreementId || ''),
        outletId: String(req.body?.outletId || ''),
        orderId: String(req.body?.orderId || ''),
        returnAmountPaisa: Number(req.body?.returnAmountPaisa),
        royaltyTag: req.body?.royaltyTag || 'ROYALTYABLE',
        idempotencyKey: String(req.body?.idempotencyKey || req.headers['idempotency-key'] || '') || undefined,
        notes: req.body?.notes,
      });
      res.status(201).json({ ok: true, line });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/agreements/:agreementId/statements', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    try {
      const statement = generateRoyaltyFundStatement(actor.tenantId, {
        agreementId: String(req.params.agreementId || ''),
        periodStart: String(req.body?.periodStart || new Date().toISOString().slice(0, 10)),
        periodEnd: String(req.body?.periodEnd || new Date().toISOString().slice(0, 10)),
        saasSubscriptionFeesPaisa:
          req.body?.saasSubscriptionFeesPaisa !== undefined
            ? Number(req.body.saasSubscriptionFeesPaisa)
            : 0,
      });
      res.status(201).json({ ok: true, statement });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/statements/:statementId/dispute', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    try {
      const statement = disputeRoyaltyStatement(actor.tenantId, {
        statementId: String(req.params.statementId || ''),
        reason: String(req.body?.reason || ''),
        actorId: actor.actorId,
      });
      res.json({ ok: true, statement });
    } catch (err) {
      handleError(res, err);
    }
  });

  // 10. Strict Delegated HQ Reporting
  router.get('/agreements/:agreementId/hq-report', deps.adminOnly, (req: Request, res: Response) => {
    const actor = getSessionActor();
    try {
      const report = getHqDelegatedReport(actor.tenantId, {
        agreementId: String(req.params.agreementId || ''),
        requestingTenantId: actor.tenantId,
      });
      res.json({ ok: true, report });
    } catch (err) {
      handleError(res, err);
    }
  });

  return router;
}
