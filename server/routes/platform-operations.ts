import { Router, type Request, type Response } from 'express';
import { getRequestScopeOrNull } from '../context.ts';
import { verifyTwoFactorCodeForEmail } from './auth-security-and-push.ts';
import {
  attributeTenantToReseller,
  computeModuleAttachRates,
  computeReceivablesAgingByCurrency,
  computeRevenueMetricsFromRecords,
  configureAndValidatePlatformIntegration,
  createResellerAgreement,
  evaluateCanaryHealthAndAutoRollback,
  evaluateTenantHealthSignal,
  executeAuditedSupportAction,
  getPlatformOperationsState,
  getResellerScopedPortfolio,
  listTenantVisibleSupportHistory,
  recordFiscalAdapterStatus,
  registerAndApproveDeviceRelease,
  revokeSupportSession,
  startCanaryRollout,
  startSupportSession,
  type FiscalAuthorityCode,
  type PlatformIntegrationKey,
  type RolloutRingName,
} from '../services/platform-operations-engine.ts';

function resolveSessionContext(req: Request): {
  tenantId: string;
  actorEmail: string;
  isSuperAdmin: boolean;
} {
  const scope = getRequestScopeOrNull();
  const sessionUser = (req as unknown as { sessionUser?: { id?: string; email?: string; role?: string; tenantId?: string } }).sessionUser;
  const user = scope?.user || sessionUser;
  const tenantId = user ? scope?.tenantId || sessionUser?.tenantId || '' : '';
  const role = String(user?.role || '').toUpperCase();
  const isSuperAdmin = role === 'PLATFORM_ADMIN' || role === 'SUPER_ADMIN' || role === 'MASTER_ADMIN';
  const actorEmail = user?.email || user?.id || 'session_user';
  return { tenantId, actorEmail, isSuperAdmin };
}

function sendTypedError(res: Response, err: unknown) {
  const e = err as Error & { statusCode?: number; code?: string; details?: unknown };
  return res.status(e.statusCode || 400).json({
    ok: false,
    code: e.code || 'PLATFORM_OPS_ERROR',
    error: e.message || 'Request failed.',
    details: e.details,
  });
}

export function createPlatformOperationsRouter(): Router {
  const router = Router();

  /**
   * Tenant-visible support impersonation history.
   * Strictly scoped to the authenticated caller's own tenantId — never exposes platform data.
   */
  router.get('/tenant-support-history', (req, res) => {
    const { tenantId } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    const history = listTenantVisibleSupportHistory(tenantId);
    return res.json({ ok: true, tenantId, ...history });
  });

  // Strict Super-Admin boundary for all remaining platform operations routes
  router.use((req, res, next) => {
    const { isSuperAdmin } = resolveSessionContext(req);
    if (!isSuperAdmin) {
      return res.status(403).json({
        ok: false,
        code: 'SUPER_ADMIN_ONLY',
        error: 'Platform operations are restricted to Super-Admin accounts.',
      });
    }
    next();
  });

  router.get('/overview', (_req, res) => {
    const state = getPlatformOperationsState();
    return res.json({ ok: true, state });
  });

  router.post('/metrics/revenue', (req, res) => {
    try {
      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      const result = computeRevenueMetricsFromRecords(items, req.body?.fxTable);
      return res.json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/metrics/attach-rate', (req, res) => {
    const tenants = Array.isArray(req.body?.tenants) ? req.body.tenants : [];
    const moduleCodes = Array.isArray(req.body?.moduleCodes) ? req.body.moduleCodes : [];
    return res.json({ ok: true, metrics: computeModuleAttachRates(tenants, moduleCodes) });
  });

  router.post('/metrics/aging', (req, res) => {
    const invoices = Array.isArray(req.body?.invoices) ? req.body.invoices : [];
    return res.json({ ok: true, aging: computeReceivablesAgingByCurrency(invoices) });
  });

  router.post('/health/evaluate', (req, res) => {
    try {
      const signal = evaluateTenantHealthSignal({
        tenantId: String(req.body?.tenantId || ''),
        overdueInvoiceCount: Number(req.body?.overdueInvoiceCount ?? 0),
        walletDepleted: Boolean(req.body?.walletDepleted),
        fiscalErrorCount: Number(req.body?.fiscalErrorCount ?? 0),
        inactiveDays: Number(req.body?.inactiveDays ?? 0),
      });
      return res.json({ ok: true, signal });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/support-sessions', (req, res) => {
    const { actorEmail, isSuperAdmin } = resolveSessionContext(req);
    const mfaCode = String(req.body?.mfaCode || req.body?.totpCode || '').trim();
    const mfaCheck = mfaCode ? verifyTwoFactorCodeForEmail(actorEmail, mfaCode) : { ok: false, error: 'TWO_FA_CODE_REQUIRED' };
    if (!mfaCheck.ok) {
      return res.status(403).json({ ok: false, code: mfaCheck.error || 'MFA_REQUIRED', error: 'A valid authenticator code is required to start a support session.' });
    }
    try {
      const session = startSupportSession({
        targetTenantId: String(req.body?.targetTenantId || ''),
        actorEmail,
        isSuperAdmin,
        mfaVerified: true, // server-verified TOTP above; client claim ignored
        reason: String(req.body?.reason || ''),
        ticketRef: String(req.body?.ticketRef || ''),
        ttlMinutes: Number(req.body?.ttlMinutes ?? 15),
        accessMode: req.body?.accessMode === 'APPROVED_WRITE' ? 'APPROVED_WRITE' : 'READ_ONLY',
        writeApprovalRef: req.body?.writeApprovalRef ? String(req.body.writeApprovalRef) : null,
      });
      return res.json({ ok: true, session });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/support-sessions/:sessionId/action', (req, res) => {
    try {
      const entry = executeAuditedSupportAction({
        sessionId: req.params.sessionId,
        actionType: String(req.body?.actionType || 'INSPECT'),
        targetResource: String(req.body?.targetResource || '/'),
        isMutating: Boolean(req.body?.isMutating),
      });
      return res.json({ ok: true, entry });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/support-sessions/:sessionId/revoke', (req, res) => {
    const { actorEmail, isSuperAdmin } = resolveSessionContext(req);
    try {
      const session = revokeSupportSession({
        sessionId: req.params.sessionId,
        actorEmail,
        isSuperAdmin,
      });
      return res.json({ ok: true, session });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/fleet/releases', (req, res) => {
    const { actorEmail, isSuperAdmin } = resolveSessionContext(req);
    try {
      const release = registerAndApproveDeviceRelease({
        versionTag: String(req.body?.versionTag || ''),
        artifactSha256: String(req.body?.artifactSha256 || ''),
        signatureHex: String(req.body?.signatureHex || ''),
        signingKey: String(process.env.POS_RELEASE_SIGNING_KEY || ''), // env/vault only, never client-supplied
        minCompatibleVersion: String(req.body?.minCompatibleVersion || '1.0.0'),
        actorEmail,
        isSuperAdmin,
      });
      return res.json({ ok: true, release });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/fleet/rollouts/start', (req, res) => {
    const { actorEmail, isSuperAdmin } = resolveSessionContext(req);
    try {
      const result = startCanaryRollout({
        ringName: String(req.body?.ringName || 'CANARY') as RolloutRingName,
        releaseId: String(req.body?.releaseId || ''),
        actorEmail,
        isSuperAdmin,
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/fleet/rollouts/evaluate', (req, res) => {
    const { actorEmail, isSuperAdmin } = resolveSessionContext(req);
    try {
      const result = evaluateCanaryHealthAndAutoRollback({
        ringName: String(req.body?.ringName || 'CANARY') as RolloutRingName,
        observedErrorRateBps: Number(req.body?.observedErrorRateBps ?? 0),
        observedCrashRateBps: Number(req.body?.observedCrashRateBps ?? 0),
        actorEmail,
        isSuperAdmin,
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/fiscal/status', (req, res) => {
    const { isSuperAdmin } = resolveSessionContext(req);
    try {
      const record = recordFiscalAdapterStatus({
        tenantId: String(req.body?.tenantId || ''),
        authority: String(req.body?.authority || '') as FiscalAuthorityCode,
        adapterConfigured: Boolean(req.body?.adapterConfigured),
        liveCheckSucceeded: req.body?.liveCheckSucceeded,
        errorMessage: req.body?.errorMessage ? String(req.body.errorMessage) : null,
        isSuperAdmin,
      });
      return res.json({ ok: true, record });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/resellers/agreements', (req, res) => {
    const { actorEmail, isSuperAdmin } = resolveSessionContext(req);
    try {
      const agreement = createResellerAgreement({
        resellerId: String(req.body?.resellerId || ''),
        resellerName: String(req.body?.resellerName || ''),
        commissionBps: Number(req.body?.commissionBps ?? 0),
        currency: (req.body?.currency || 'PKR'),
        actorEmail,
        isSuperAdmin,
      });
      return res.json({ ok: true, agreement });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/resellers/attribute', (req, res) => {
    const { actorEmail, isSuperAdmin } = resolveSessionContext(req);
    try {
      const attribution = attributeTenantToReseller({
        resellerId: String(req.body?.resellerId || ''),
        tenantId: String(req.body?.tenantId || ''),
        agreementId: String(req.body?.agreementId || ''),
        actorEmail,
        isSuperAdmin,
      });
      return res.json({ ok: true, attribution });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/resellers/:resellerId/portfolio', (req, res) => {
    const portfolio = getResellerScopedPortfolio(
      req.params.resellerId,
      req.body?.tenantMrrByTenantId || {}
    );
    return res.json({ ok: true, portfolio });
  });

  router.put('/integrations/:providerKey', (req, res) => {
    const { actorEmail, isSuperAdmin } = resolveSessionContext(req);
    try {
      const config = configureAndValidatePlatformIntegration({
        providerKey: String(req.params.providerKey || '').toUpperCase() as PlatformIntegrationKey,
        enabled: Boolean(req.body?.enabled),
        endpointUrl: req.body?.endpointUrl ? String(req.body.endpointUrl) : null,
        credentialsProvided: Boolean(req.body?.credentialsProvided),
        actorEmail,
        isSuperAdmin,
      });
      return res.json({ ok: true, config });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  return router;
}
