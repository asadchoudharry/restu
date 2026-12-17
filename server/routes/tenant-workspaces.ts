import { Router, type Request, type Response } from 'express';
import {
  assertWorkspaceRouteAccess,
  configureBriefSendqon,
  configureOcrProvider,
  confirmAndPublishOcrDraft,
  createSimpleOnboardingJob,
  dispatchScheduledExecutiveBrief,
  getTenantWorkspacesState,
  listIntegrationsByCategory,
  recordBriefConsent,
  resolveRoleWorkspace,
  submitOcrExtractionDraft,
  upsertBriefSchedule,
  validateCatalogIntegration,
  type BriefSlot,
  type DisclosureLevel,
  type WorkspaceRole,
} from '../services/tenant-workspaces-onboarding-engine.ts';
import { getTenantFeatureModulesState } from '../services/feature-modules-engine.ts';
import { getRequestScopeOrNull } from '../context.ts';

function resolveSessionContext(req: Request): {
  tenantId: string;
  userId: string;
  actorId: string;
  workspaceRole: WorkspaceRole | null;
  isAdmin: boolean;
} {
  const scope = getRequestScopeOrNull();
  const sessionUser = (req as unknown as { sessionUser?: { id?: string; email?: string; role?: string; tenantId?: string; master_admin?: boolean } }).sessionUser;
  const user = scope?.user || sessionUser;
  const tenantId = user ? scope?.tenantId || sessionUser?.tenantId || '' : '';
  const role = String(user?.role || '').toUpperCase();
  const isAdmin =
    Boolean((user as { master_admin?: boolean } | undefined)?.master_admin) ||
    role === 'PLATFORM_ADMIN' ||
    role === 'SUPER_ADMIN' ||
    role === 'OWNER' ||
    role === 'MANAGER';
  let workspaceRole: WorkspaceRole | null = null;
  if (role === 'OWNER' || role === 'MANAGER' || role === 'PLATFORM_ADMIN' || role === 'SUPER_ADMIN' || role === 'MASTER_ADMIN') workspaceRole = 'OWNER';
  else if (role === 'CHEF' || role === 'KITCHEN') workspaceRole = 'CHEF';
  else if (role === 'AREA_MANAGER') workspaceRole = 'AREA_MANAGER';
  else if (role === 'ACCOUNTANT' || role === 'FINANCE') workspaceRole = 'ACCOUNTANT';
  const userId = user?.id || user?.email || 'session_user';
  const actorId = user?.email || userId;
  return { tenantId, userId, actorId, workspaceRole, isAdmin };
}

function sendTypedError(res: Response, err: unknown) {
  const e = err as Error & { statusCode?: number; code?: string };
  return res.status(e.statusCode || 400).json({
    ok: false,
    code: e.code || 'WORKSPACE_ERROR',
    error: e.message || 'Request failed.',
  });
}

export function createTenantWorkspacesRouter(): Router {
  const router = Router();

  router.get('/summary', (req, res) => {
    const { tenantId, userId, workspaceRole } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!workspaceRole) return res.status(403).json({ ok: false, error: 'ROLE_FORBIDDEN' });
    const fm = getTenantFeatureModulesState(tenantId);
    const enabledModules = fm.modules.filter((m) => m.enabled).map((m) => m.moduleCode);
    const requestedDisclosure = req.query.disclosure as DisclosureLevel | undefined;
    const workspace = resolveRoleWorkspace(tenantId, {
      userId,
      role: workspaceRole,
      enabledModules,
      disclosureLevel: requestedDisclosure,
    });
    const state = getTenantWorkspacesState(tenantId);
    const integrationsByRegion = listIntegrationsByCategory(tenantId);
    return res.json({ ok: true, workspace, state, integrationsByRegion });
  });

  router.post('/route-check', (req, res) => {
    const { tenantId, workspaceRole } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!workspaceRole) return res.status(403).json({ ok: false, error: 'ROLE_FORBIDDEN' });
    try {
      const fm = getTenantFeatureModulesState(tenantId);
      const enabledModules = fm.modules.filter((m) => m.enabled).map((m) => m.moduleCode);
      const route = assertWorkspaceRouteAccess({
        role: workspaceRole,
        routeKey: String(req.body?.routeKey || ''),
        enabledModules,
      });
      return res.json({ ok: true, route });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/onboarding/simple', (req, res) => {
    const { tenantId, actorId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_REQUIRED' });
    try {
      const job = createSimpleOnboardingJob(tenantId, {
        restaurantName: String(req.body?.restaurantName || ''),
        branchName: req.body?.branchName ? String(req.body.branchName) : undefined,
        tablesCount: req.body?.tablesCount !== undefined ? Number(req.body.tablesCount) : undefined,
        staffPin: req.body?.staffPin,
        defaultPin: req.body?.defaultPin,
        actorId,
      });
      return res.json({ ok: true, job });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.put('/onboarding/ocr/config', (req, res) => {
    const { tenantId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_REQUIRED' });
    try {
      const cfg = configureOcrProvider(tenantId, {
        providerName: String(req.body?.providerName || ''),
        apiKeyProvided: Boolean(req.body?.apiKeyProvided),
        enabled: Boolean(req.body?.enabled),
      });
      return res.json({ ok: true, ...cfg });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/onboarding/ocr/extract', (req, res) => {
    const { tenantId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_REQUIRED' });
    try {
      const result = submitOcrExtractionDraft(tenantId, {
        onboardingJobId: req.body?.onboardingJobId ? String(req.body.onboardingJobId) : null,
        uploadSha256: String(req.body?.uploadSha256 || ''),
        sourceType: req.body?.sourceType === 'SUPPLIER_BILL' ? 'SUPPLIER_BILL' : 'MENU_PHOTO',
        currency: req.body?.currency || 'PKR',
        rawExtractedItems: Array.isArray(req.body?.rawExtractedItems) ? req.body.rawExtractedItems : [],
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/onboarding/ocr/:draftId/confirm', (req, res) => {
    const { tenantId, actorId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_REQUIRED' });
    try {
      const draft = confirmAndPublishOcrDraft(tenantId, {
        draftId: req.params.draftId,
        humanConfirmed: Boolean(req.body?.humanConfirmed),
        correctedItems: Array.isArray(req.body?.correctedItems) ? req.body.correctedItems : undefined,
        actorId,
      });
      return res.json({ ok: true, draft });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.put('/briefs/sendqon', (req, res) => {
    const { tenantId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_REQUIRED' });
    try {
      const cfg = configureBriefSendqon(tenantId, {
        baseUrl: req.body?.baseUrl ? String(req.body.baseUrl) : undefined,
        apiKeyConfigured: Boolean(req.body?.apiKeyConfigured),
      });
      return res.json({ ok: true, ...cfg });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/briefs/consent', (req, res) => {
    const { tenantId, actorId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_REQUIRED' });
    try {
      const consent = recordBriefConsent(tenantId, {
        recipientPhone: String(req.body?.recipientPhone || ''),
        channel: req.body?.channel === 'SENDQON_SMS' ? 'SENDQON_SMS' : 'SENDQON_WHATSAPP',
        status: req.body?.status === 'OPTED_OUT' ? 'OPTED_OUT' : 'OPTED_IN',
        consentSource: String(req.body?.consentSource || 'tenant_workspace_ui'),
        actorId,
      });
      return res.json({ ok: true, consent });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.put('/briefs/schedule', (req, res) => {
    const { tenantId, actorId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_REQUIRED' });
    try {
      const schedule = upsertBriefSchedule(tenantId, {
        briefSlot: (req.body?.briefSlot === 'NIGHTLY' ? 'NIGHTLY' : 'MORNING') as BriefSlot,
        localTimeHhmm: String(req.body?.localTimeHhmm || '09:00'),
        timezone: req.body?.timezone ? String(req.body.timezone) : 'Asia/Karachi',
        templateCode: String(req.body?.templateCode || 'exec_daily_brief_v1'),
        recipientPhone: String(req.body?.recipientPhone || ''),
        enabled: Boolean(req.body?.enabled),
        actorId,
      });
      return res.json({ ok: true, schedule });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/briefs/dispatch', (req, res) => {
    const { tenantId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_REQUIRED' });
    try {
      const result = dispatchScheduledExecutiveBrief(tenantId, {
        scheduleId: String(req.body?.scheduleId || ''),
        localBusinessDate: String(req.body?.localBusinessDate || new Date().toISOString().slice(0, 10)),
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/integrations/:integrationKey/validate', (req, res) => {
    const { tenantId, actorId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_REQUIRED' });
    try {
      const entry = validateCatalogIntegration(tenantId, {
        integrationKey: req.params.integrationKey,
        billingCountry: req.body?.billingCountry ? String(req.body.billingCountry) : undefined,
        credentialsProvided: Boolean(req.body?.credentialsProvided),
        enabled: Boolean(req.body?.enabled),
        actorId,
      });
      return res.json({ ok: true, entry });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  return router;
}
