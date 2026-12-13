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

  // Guided clean production branch onboarding wizard endpoint
  router.post(
    '/provision-branch',
    requireRoles('OWNER', 'PLATFORM_ADMIN'),
    async (req: AuthedRequest, res: Response) => {
      const body = req.body as {
        restaurantName?: string;
        branchName?: string;
        currency?: CurrencyCode;
        taxRegime?: 'PRA_PK' | 'FBR_PK' | 'ZATCA_SA' | 'VAT_GCC';
        packageTier?: 'STARTER' | 'GROWTH' | 'SCALE' | 'ENTERPRISE';
        ownerName?: string;
        ownerEmail?: string;
        ownerPin?: string;
        staff?: OnboardingStaffInput[];
        menuItems?: OnboardingMenuItemInput[];
        menuCsv?: string;
        printerIp?: string;
      };

      const restaurantName = (body.restaurantName || '').trim();
      const branchName = (body.branchName || '').trim();
      const ownerName = (body.ownerName || req.sessionUser?.name || '').trim();
      const ownerPin = (body.ownerPin || '').trim();

      if (!restaurantName || !branchName) {
        res.status(400).json({
          error: 'INVALID_BRANCH_INFO',
          message: 'Restaurant name and branch name are required.',
        });
        return;
      }
      if (!ownerName || !/^\d{4,6}$/.test(ownerPin)) {
        res.status(400).json({
          error: 'INVALID_OWNER_PIN',
          message: 'Owner name and a custom 4 to 6 digit override PIN are required.',
        });
        return;
      }

      const staffList = Array.isArray(body.staff) ? body.staff : [];
      for (const s of staffList) {
        if (s.name?.trim() && !/^\d{4,6}$/.test((s.pin || '').trim())) {
          res.status(400).json({
            error: 'INVALID_STAFF_PIN',
            message: `Staff member "${s.name}" needs a 4 to 6 digit numeric PIN.`,
          });
          return;
        }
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
        ownerPin,
        staff: staffList,
        menuItems: combinedMenu,
        printerIp: body.printerIp?.trim(),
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

  // Explicit Sandbox / Training Mode switch (isolated from production books)
  router.post(
    '/switch-sandbox',
    requireRoles('OWNER', 'MANAGER', 'PLATFORM_ADMIN', 'CASHIER', 'WAITER', 'KITCHEN'),
    async (req: AuthedRequest, res: Response) => {
      const { enableSandbox, returnTenantId } = (req.body || {}) as {
        enableSandbox?: boolean;
        returnTenantId?: string;
      };
      const directory = await listTenantsFromSql();
      deps.setTenantsDirectory(directory);

      const targetTenant = enableSandbox
        ? directory.find((t) => t.isSandbox || t.id === 'rektrs-sandbox')
        : directory.find((t) => t.id === returnTenantId && !t.isSandbox) ||
          directory.find((t) => !t.isSandbox);

      if (!targetTenant) {
        res.status(404).json({
          error: 'TARGET_WORKSPACE_NOT_FOUND',
          message: enableSandbox
            ? 'Sandbox training branch is not available.'
            : 'No production branch found to return to.',
        });
        return;
      }

      const loaded = await deps.ensureTenantLoadedForRequest(targetTenant.id);
      replaceScopedDb(loaded.db, targetTenant.id, Boolean(targetTenant.isSandbox));

      const current = req.sessionUser;
      const nextSessionUser = current
        ? {
            id: current.id,
            name: current.name,
            role: current.role,
            authMode: current.authMode,
            tenantId: targetTenant.id,
            email: current.email,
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
    requireRoles('OWNER', 'MANAGER', 'PLATFORM_ADMIN'),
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
