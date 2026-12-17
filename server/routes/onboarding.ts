import { Router, type Response } from 'express';
import {
  createTenantInSql,
  listTenantsFromSql,
  saveTenantSnapshotToSql,
} from '../../src/db/repository.ts';
import {
  requireRoles,
  setSessionCookies,
  signSessionToken,
  type AuthedRequest,
} from '../../src/middleware/auth.ts';
import type { CurrencyCode, MenuItem, TenantSummary } from '../../src/types/rektrs.ts';
import type { RektrsDatabase } from '../seed.ts';
import {
  createCleanProductionDatabase,
  parseMenuCsv,
  type OnboardingMenuItemInput,
  type OnboardingStaffInput,
} from '../services/onboarding.ts';
import { replaceScopedDb, setScopedUser } from '../context.ts';
import { canAddBranch, getTenantFeatureModulesState } from '../services/feature-modules-engine.ts';

export interface OnboardingRouterDeps {
  tenantCache: Map<string, RektrsDatabase>;
  getTenantsDirectory: () => TenantSummary[];
  setTenantsDirectory: (list: TenantSummary[]) => void;
  ensureTenantLoadedForRequest: (tenantId: string) => Promise<{ db: RektrsDatabase; isSandbox: boolean }>;
  createSandboxSeed: () => RektrsDatabase;
  getPublicContext: () => unknown;
}

export function createOnboardingRouter(deps: OnboardingRouterDeps): Router {
  const router = Router();

  // Per-IP rate limiter for self-service lock-screen onboarding (max 5 new branches / 15 min)
  const onboardingAttempts = new Map<string, { count: number; resetAt: number }>();

  // Guided clean production branch onboarding wizard endpoint
  router.post('/provision-branch', async (req: AuthedRequest, res: Response) => {
    // If already signed in, enforce strict role + sandbox isolation
    if (req.sessionUser) {
      if (req.sessionUser.isSandboxSession || req.sessionUser.tenantId === 'rektrs-sandbox') {
        res.status(403).json({
          error: 'SANDBOX_SESSION_ISOLATED',
          message: 'Exit Sandbox Training Mode to the lock screen before provisioning a production branch.',
        });
        return;
      }
      if (req.sessionUser.role !== 'OWNER' && req.sessionUser.role !== 'PLATFORM_ADMIN') {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Only branch Owners or Platform Admins can provision a new production branch.',
        });
        return;
      }
      // Plan gating (server-side): an existing tenant may add a branch
      // only on an entitled plan / Multi-Branch add-on. Growth
      // (Rs 12,000, single branch) is blocked; Platform Admin exempt.
      // Lock-screen self-service signup (no session) is a new tenant,
      // not a branch add, and stays open below.
      if (
        req.sessionUser.role !== 'PLATFORM_ADMIN' &&
        req.sessionUser.tenantId &&
        !canAddBranch(getTenantFeatureModulesState(req.sessionUser.tenantId))
      ) {
        res.status(403).json({
          error: 'BRANCH_NOT_ENTITLED',
          message: 'Adding a branch is not included in your current plan. Upgrade to Pro or activate the Multi-Branch add-on to add branches.',
        });
        return;
      }
    } else {
      const ipKey = (req.ip || req.socket.remoteAddress || 'unknown').trim();
      const now = Date.now();
      const rec = onboardingAttempts.get(ipKey);
      if (rec && rec.resetAt > now && rec.count >= 5) {
        res.status(429).json({
          error: 'RATE_LIMITED',
          message: 'Too many branch setup attempts. Please wait a few minutes and try again.',
        });
        return;
      }
      if (!rec || rec.resetAt <= now) {
        onboardingAttempts.set(ipKey, { count: 1, resetAt: now + 15 * 60_000 });
      } else {
        rec.count += 1;
      }
    }

    const body = req.body as {
      restaurantName?: string;
      tenantName?: string;
      branchName?: string;
      currency?: CurrencyCode;
      taxRegime?: 'PRA_PK' | 'FBR_PK' | 'ZATCA_SA' | 'VAT_GCC' | 'NONE';
      packageTier?: 'STARTER' | 'GROWTH' | 'SCALE' | 'ENTERPRISE';
      ownerName?: string;
      ownerEmail?: string;
      ownerPin?: string;
      staff?: Array<{ name?: string; role?: string; pin?: string }>;
      menuItems?: OnboardingMenuItemInput[];
      menuCsv?: string;
      printerIp?: string;
      printerHost?: string;
    };

    const restaurantName = (body.restaurantName || body.tenantName || '').trim();
    const branchName = (body.branchName || '').trim() || 'Main Branch';
    const ownerName = (body.ownerName || req.sessionUser?.name || '').trim() || 'Owner';
    const ownerPin = (body.ownerPin || '').trim();

    // Business details only: branch, tables and staff PINs are set up later
    // from inside the workspace, so provisioning never asks for them.
    if (!restaurantName) {
      res.status(400).json({
        error: 'INVALID_BUSINESS_INFO',
        message: 'Restaurant name is required.',
      });
      return;
    }
    if (ownerPin && !/^\d{4,6}$/.test(ownerPin)) {
      res.status(400).json({
        error: 'INVALID_OWNER_PIN',
        message: 'Owner PIN must be 4 to 6 numeric digits.',
      });
      return;
    }

    const normalizeRole = (raw?: string): OnboardingStaffInput['role'] => {
      const r = (raw || 'CASHIER').toUpperCase();
      if (r === 'CHEF' || r === 'KITCHEN') return 'KITCHEN';
      if (r === 'OWNER' || r === 'MANAGER' || r === 'CASHIER' || r === 'WAITER') return r;
      return 'CASHIER';
    };

    const rawStaff = Array.isArray(body.staff) ? body.staff : [];
    const staffList: OnboardingStaffInput[] = [];
    for (const s of rawStaff) {
      const name = (s.name || '').trim();
      const pin = (s.pin || '').trim();
      if (!name || !/^\d{4,6}$/.test(pin)) continue;
      staffList.push({ name, role: normalizeRole(s.role), pin });
    }

    const parsedCsv = body.menuCsv?.trim() ? parseMenuCsv(body.menuCsv) : [];
    const manualMenu: OnboardingMenuItemInput[] = Array.isArray(body.menuItems)
      ? body.menuItems
          .filter((m) => m.name?.trim() && Number(m.pricePaisa) > 0)
          .map((m) => ({
            name: m.name.trim(),
            category: (m.category || 'Burgers') as MenuItem['category'],
            pricePaisa: Math.round(Number(m.pricePaisa)),
            station: m.station || 'Grill',
            prepMinutes: m.prepMinutes || 10,
          }))
      : [];
    const combinedMenu = [...manualMenu, ...parsedCsv];

    const cleanDb = createCleanProductionDatabase({
      restaurantName,
      branchName,
      currency: body.currency || 'PKR',
      taxRegime: body.taxRegime || 'PRA_PK',
      packageTier: body.packageTier || 'GROWTH',
      ownerName,
      ownerEmail: body.ownerEmail || req.sessionUser?.email,
      ownerPin: ownerPin || undefined,
      staff: staffList,
      menuItems: combinedMenu,
      printerIp: (body.printerIp || body.printerHost || '').trim() || undefined,
    });

      try {
        const created = await createTenantInSql({
          name: restaurantName,
          branchName,
          currency: body.currency || 'PKR',
          packageTier: body.packageTier || 'GROWTH',
          isSandbox: false,
          onboarded: true,
          seedState: cleanDb,
        });

        deps.tenantCache.set(created.id, cleanDb);
        const updatedDirectory = await listTenantsFromSql();
        deps.setTenantsDirectory(updatedDirectory);

        replaceScopedDb(cleanDb, created.id, false);
        const ownerUser = {
          id: cleanDb.staff[0].id,
          name: ownerName,
          role: 'OWNER' as const,
          authMode: req.sessionUser?.authMode || ('OIDC' as const),
          email: body.ownerEmail || req.sessionUser?.email,
        };
        setScopedUser(ownerUser);

        const sessionToken = signSessionToken({
          ...ownerUser,
          tenantId: created.id,
          isSandboxSession: false,
        });
        setSessionCookies(req, res, sessionToken, created.id);

        res.json({
          tenant: created,
          sessionToken,
          importedMenuCount: combinedMenu.length,
          context: deps.getPublicContext(),
        });
      } catch (err) {
        res.status(500).json({
          error: 'ONBOARDING_FAILED',
          message: err instanceof Error ? err.message : 'Failed to provision branch.',
        });
      }
    }
  );


  // Hidden demo: master-admin only, installed/opened from Super Admin console.
  router.post('/hidden-demo/install', requireRoles('PLATFORM_ADMIN'), async (req: AuthedRequest, res: Response) => {
    const reset = Boolean((req.body || {}).reset);
    let db = deps.tenantCache.get('rektrs-sandbox');
    if (reset || !db) {
      db = deps.createSandboxSeed();
      deps.tenantCache.set('rektrs-sandbox', db);
      await saveTenantSnapshotToSql('rektrs-sandbox', db);
    }
    replaceScopedDb(db, 'rektrs-sandbox', true);
    const current = req.sessionUser;
    const sessionToken = signSessionToken({
      id: current?.id || 'hidden-demo-owner', name: current?.name || 'Master Admin',
      role: 'OWNER', authMode: 'OIDC', tenantId: 'rektrs-sandbox',
      email: current?.email, isSandboxSession: true,
    });
    setSessionCookies(req, res, sessionToken, 'rektrs-sandbox');
    res.json({ installed: true, reset, tenantId: 'rektrs-sandbox', link: '/t/rektrs-sandbox/pos', sessionToken });
  });

  // Explicit Sandbox / Training Mode switch (strictly isolated from production books)
  router.post(
    '/switch-sandbox',
    requireRoles('PLATFORM_ADMIN'),
    async (req: AuthedRequest, res: Response) => {
      const { enableSandbox, returnTenantId } = (req.body || {}) as {
        enableSandbox?: boolean;
        returnTenantId?: string;
      };
      const current = req.sessionUser;

      // Critical isolation rule: a session created inside Sandbox can NEVER transfer its auth token into a production branch!
      if (!enableSandbox && (current?.isSandboxSession || current?.tenantId === 'rektrs-sandbox')) {
        res.status(403).json({
          error: 'SANDBOX_SESSION_ISOLATED',
          message: 'Lock the terminal and sign in with production credentials to leave Sandbox Training Mode.',
        });
        return;
      }

      const directory = await listTenantsFromSql();
      deps.setTenantsDirectory(directory);

      const targetTenant = enableSandbox
        ? directory.find((t) => t.isSandbox || t.id === 'rektrs-sandbox')
        : directory.find((t) => t.id === (current?.role === 'PLATFORM_ADMIN' ? returnTenantId : current?.tenantId) && !t.isSandbox);

      if (!targetTenant) {
        res.status(404).json({
          error: 'TARGET_WORKSPACE_NOT_FOUND',
          message: enableSandbox
            ? 'Sandbox training branch is not available.'
            : 'No authorized production branch found to return to.',
        });
        return;
      }

      const loaded = await deps.ensureTenantLoadedForRequest(targetTenant.id);
      replaceScopedDb(loaded.db, targetTenant.id, Boolean(targetTenant.isSandbox));

      // Entering sandbox downgrades role ceiling away from PLATFORM_ADMIN and tags session as sandbox-only
      const sandboxRole =
        targetTenant.isSandbox && current?.role === 'PLATFORM_ADMIN' ? ('OWNER' as const) : current?.role;
      const nextSessionUser = current
        ? {
            id: current.id,
            name: current.name,
            role: sandboxRole || current.role,
            authMode: current.authMode,
            tenantId: targetTenant.id,
            email: current.email,
            isSandboxSession: Boolean(targetTenant.isSandbox),
          }
        : undefined;

      const sessionToken = nextSessionUser ? signSessionToken(nextSessionUser) : undefined;
      if (sessionToken) {
        setSessionCookies(req, res, sessionToken, targetTenant.id);
      }

      res.json({
        isSandbox: Boolean(targetTenant.isSandbox),
        tenantId: targetTenant.id,
        sessionToken,
        context: deps.getPublicContext(),
      });
    }
  );

  // Reset ONLY the isolated Sandbox training branch (never wipes live production branches)
  router.post(
    '/reset-sandbox',
    requireRoles('PLATFORM_ADMIN'),
    async (_req: AuthedRequest, res: Response) => {
      const freshSandbox = deps.createSandboxSeed();
      deps.tenantCache.set('rektrs-sandbox', freshSandbox);
      await saveTenantSnapshotToSql('rektrs-sandbox', freshSandbox);
      replaceScopedDb(freshSandbox, 'rektrs-sandbox', true);
      res.json({
        reset: true,
        context: deps.getPublicContext(),
      });
    }
  );

  return router;
}
