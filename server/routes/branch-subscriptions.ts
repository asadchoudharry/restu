import { Router, type Request, type Response } from 'express';
import { getRequestScopeOrNull } from '../context.ts';
import { canAddBranch, getTenantFeatureModulesState } from '../services/feature-modules-engine.ts';
import {
  calculateVolumeSlabTotal,
  evaluateOverdueBillingPosture,
  getTenantBranchSubscriptionState,
  getTenantUsageAndLimitsSummary,
  hibernateBranchSubscription,
  previewMidCycleProrata,
  provisionBranchSubscription,
  publishResourceRateVersion,
  quoteBranchProvision,
  reassignTerminalDevice,
  registerTerminalDevice,
  resumeHibernatedBranch,
  setBranchModuleActivation,
  setTenantOverdueDays,
  setVolumeSlabs,
  updateTenantSubscriptionPolicy,
  type BranchArchetypeCode,
  type DeviceRole,
  type ResourceRateCategory,
  type VolumePricingMethod,
} from '../services/branch-terminal-subscription-engine.ts';

function resolveSessionContext(req: Request): {
  tenantId: string;
  actorId: string;
  isSuperAdmin: boolean;
  isAdmin: boolean;
} {
  const scope = getRequestScopeOrNull();
  const sessionUser = (req as unknown as { sessionUser?: { id?: string; email?: string; role?: string; tenantId?: string } }).sessionUser;
  const user = scope?.user || sessionUser;
  const tenantId = user ? scope?.tenantId || sessionUser?.tenantId || '' : '';
  const role = String(user?.role || '').toUpperCase();
  const isSuperAdmin = role === 'PLATFORM_ADMIN' || role === 'SUPER_ADMIN' || role === 'MASTER_ADMIN';
  const isAdmin = isSuperAdmin || role === 'OWNER' || role === 'MANAGER';
  const actorId = user?.email || user?.id || 'session_user';
  return { tenantId, actorId, isSuperAdmin, isAdmin };
}

function sendTypedError(res: Response, err: unknown) {
  const e = err as Error & { statusCode?: number; details?: unknown };
  const status = e.statusCode || 400;
  return res.status(status).json({
    ok: false,
    error: e.message || 'REQUEST_FAILED',
    details: e.details,
  });
}

export function createBranchSubscriptionsRouter(): Router {
  const router = Router();

  router.get('/overview', (req, res) => {
    const { tenantId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_ROLE_REQUIRED' });
    const state = getTenantBranchSubscriptionState(tenantId);
    const limits = getTenantUsageAndLimitsSummary(tenantId);
    return res.json({ ok: true, state, limits });
  });

  router.get('/limits', (req, res) => {
    const { tenantId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_ROLE_REQUIRED' });
    return res.json({ ok: true, limits: getTenantUsageAndLimitsSummary(tenantId) });
  });

  router.put('/rates', (req, res) => {
    const { tenantId, actorId, isSuperAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const rate = publishResourceRateVersion(tenantId, {
        resourceCategory: String(req.body?.resourceCategory || '') as ResourceRateCategory,
        monthlyPricePaisa: Number(req.body?.monthlyPricePaisa),
        actorId,
        isSuperAdmin,
      });
      return res.json({ ok: true, rate });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.put('/slabs', (req, res) => {
    const { tenantId, actorId, isSuperAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const slabs = setVolumeSlabs(tenantId, Array.isArray(req.body?.slabs) ? req.body.slabs : [], {
        actorId,
        isSuperAdmin,
      });
      return res.json({ ok: true, slabs });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.put('/policy', (req, res) => {
    const { tenantId, actorId, isSuperAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isSuperAdmin) return res.status(403).json({ ok: false, error: 'SUPER_ADMIN_REQUIRED' });
    try {
      const policy = updateTenantSubscriptionPolicy(tenantId, req.body || {}, actorId);
      return res.json({ ok: true, policy });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/branches/quote', (req, res) => {
    const { tenantId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_ROLE_REQUIRED' });
    try {
      const quote = quoteBranchProvision(tenantId, {
        archetypeCode: (req.body?.archetypeCode || 'DINE_IN') as BranchArchetypeCode,
        isFranchiseOutlet: Boolean(req.body?.isFranchiseOutlet),
        pricingMethod: req.body?.pricingMethod as VolumePricingMethod | undefined,
      });
      return res.json({ ok: true, quote });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/branches/provision', (req, res) => {
    const { tenantId, actorId, isAdmin, isSuperAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_ROLE_REQUIRED' });
    // Plan gating (server-side): provisioning an ADDITIONAL branch needs
    // the Multi-Branch entitlement (Pro / add-on). First branch setup and
    // Super Admin provisioning stay open. Growth (Rs 12,000) is blocked.
    if (!isSuperAdmin && !canAddBranch(getTenantFeatureModulesState(tenantId))) {
      const existing = getTenantBranchSubscriptionState(tenantId).branchSubscriptions
        .filter((b) => b.status !== 'HIBERNATED' && b.status !== 'CLOSED');
      const requestedId = String(req.body?.branchId || '').trim();
      const isReplay = requestedId && existing.some((b) => b.branchId === requestedId);
      if (existing.length >= 1 && !isReplay) {
        return res.status(403).json({
          ok: false,
          error: 'BRANCH_NOT_ENTITLED',
          message: 'Adding a branch is not included in your current plan. Upgrade to Pro or activate the Multi-Branch add-on to add branches.',
        });
      }
    }
    try {
      const idempotencyKey =
        String(req.headers['idempotency-key'] || req.body?.idempotencyKey || '').trim() ||
        `prov-${String(req.body?.branchId || Date.now())}`;
      const result = provisionBranchSubscription(tenantId, {
        branchId: String(req.body?.branchId || '').trim(),
        branchName: String(req.body?.branchName || '').trim() || 'New Branch',
        archetypeCode: (req.body?.archetypeCode || 'DINE_IN') as BranchArchetypeCode,
        isFranchiseOutlet: Boolean(req.body?.isFranchiseOutlet),
        idempotencyKey,
        actorId,
        cycleStartIso: req.body?.cycleStartIso,
        cycleEndIso: req.body?.cycleEndIso,
      });
      return res.status(result.replayed ? 200 : 201).json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/branches/:branchId/modules', (req, res) => {
    const { tenantId, actorId, isAdmin, isSuperAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_ROLE_REQUIRED' });
    if (Number(req.body?.monthlyPricePaisa || 0) > 0 && !isSuperAdmin) return res.status(403).json({ ok: false, error: 'SUPER_ADMIN_REQUIRED_FOR_PAID_MODULE_PRICE' });
    try {
      const result = setBranchModuleActivation(tenantId, {
        branchId: req.params.branchId,
        moduleKey: String(req.body?.moduleKey || '').trim(),
        enabled: Boolean(req.body?.enabled),
        monthlyPricePaisa: req.body?.monthlyPricePaisa !== undefined ? Number(req.body.monthlyPricePaisa) : 0,
        actorId,
        changeAtIso: req.body?.changeAtIso,
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/branches/:branchId/hibernate', (req, res) => {
    const { tenantId, actorId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_ROLE_REQUIRED' });
    try {
      const result = hibernateBranchSubscription(tenantId, {
        branchId: req.params.branchId,
        actorId,
        effectiveAtIso: req.body?.effectiveAtIso,
        reason: req.body?.reason,
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/branches/:branchId/resume', (req, res) => {
    const { tenantId, actorId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_ROLE_REQUIRED' });
    try {
      const result = resumeHibernatedBranch(tenantId, {
        branchId: req.params.branchId,
        isFranchiseOutlet: Boolean(req.body?.isFranchiseOutlet),
        actorId,
        resumeAtIso: req.body?.resumeAtIso,
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/terminals/register', (req, res) => {
    const { tenantId, actorId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_ROLE_REQUIRED' });
    try {
      const idempotencyKey =
        String(req.headers['idempotency-key'] || req.body?.idempotencyKey || '').trim() ||
        `term-${String(req.body?.deviceFingerprint || Date.now())}`;
      const result = registerTerminalDevice(tenantId, {
        deviceFingerprint: String(req.body?.deviceFingerprint || '').trim(),
        terminalName: String(req.body?.terminalName || '').trim() || 'POS Terminal',
        deviceRole: (req.body?.deviceRole || 'POS_TILL') as DeviceRole,
        branchId: String(req.body?.branchId || '').trim(),
        idempotencyKey,
        actorId,
      });
      return res.status(result.replayed ? 200 : 201).json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/terminals/:deviceId/reassign', (req, res) => {
    const { tenantId, actorId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_ROLE_REQUIRED' });
    try {
      const terminal = reassignTerminalDevice(tenantId, {
        deviceId: req.params.deviceId,
        targetBranchId: String(req.body?.targetBranchId || '').trim(),
        actorId,
      });
      return res.json({ ok: true, terminal });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/prorata/preview', (req, res) => {
    const { tenantId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_ROLE_REQUIRED' });
    try {
      const preview = previewMidCycleProrata({
        fullPeriodPaisa: Number(req.body?.fullPeriodPaisa || 0),
        cycleStartIso: String(req.body?.cycleStartIso || ''),
        cycleEndIso: String(req.body?.cycleEndIso || ''),
        changeAtIso: String(req.body?.changeAtIso || new Date().toISOString()),
        roundingMode: req.body?.roundingMode,
      });
      return res.json({ ok: true, preview });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/slabs/preview', (req, res) => {
    const { tenantId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_ROLE_REQUIRED' });
    try {
      const state = getTenantBranchSubscriptionState(tenantId);
      const calculation = calculateVolumeSlabTotal({
        units: Number(req.body?.units || 0),
        slabs: state.volumeSlabs.filter((s) => s.resourceCategory === (req.body?.resourceCategory || 'EXTRA_BRANCH')),
        method: (req.body?.pricingMethod || 'GRADUATED') as VolumePricingMethod,
        fallbackUnitPricePaisa: 1_000_000,
      });
      return res.json({ ok: true, calculation });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/overdue/evaluate', (req, res) => {
    const { tenantId, actorId, isSuperAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      if (req.body?.setOverdueDays !== undefined && isSuperAdmin) {
        setTenantOverdueDays(tenantId, Number(req.body.setOverdueDays), actorId);
      }
      const posture = evaluateOverdueBillingPosture(tenantId, {
        activeShiftOpen: Boolean(req.body?.activeShiftOpen),
        isOffline: Boolean(req.body?.isOffline),
      });
      return res.json({ ok: true, posture });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  return router;
}
