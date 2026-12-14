import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import {
  assertProductionVaultReady,
  decryptByocSecret,
  encryptByocSecret,
  getVaultHealthStatus,
  resetVaultKeyCacheForTests,
} from '../src/lib/crypto-vault.ts';
import {
  assertProductionSessionSecretReady,
  attachSessionUser,
  registerDeviceSessionChecker,
  requireRoles,
  resetSessionSecretCacheForTests,
  signSessionToken,
  verifySessionToken,
} from '../src/middleware/auth.ts';
import { csrfOriginGuard } from '../server/services/security.ts';
import { createZillBillGateway, type ZillBillPosBridge } from '../server/routes/zillbill-gateway.ts';
import { createAggregatorHubRouter } from '../server/routes/aggregator-hub.ts';
import { createInitialDatabase } from '../server/seed.ts';
import {
  checkDeviceSessionActiveInSql,
  clearPinLockout,
  createDeviceSessionInSql,
  getPinLockoutState,
  recordFailedPinAttempt,
  resetDeviceAndLockoutCachesForTests,
  revokeDeviceSessionInSql,
} from '../src/db/repository.ts';

async function withServer(
  app: express.Express,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('Phase 1 Security: POST /api/v1/tenant/pin blocks surface=owner with 403 OWNER_LOGIN_REQUIRED', async () => {
  const mockBridge: ZillBillPosBridge = {
    async provisionLiveTenant() {},
    async syncTenantStatus() {},
    async issuePosSessionForTenant(_req, _res, params) {
      return { sessionToken: `tok-${params.slug}-${params.role}` };
    },
    async authenticateStaffPinForTenant(_req, _res, params) {
      return {
        ok: true,
        sessionToken: `tok-${params.slug}-CASHIER`,
        staffId: 'staff-cashier',
        name: 'Ali Raza',
        role: 'CASHIER',
        assignedBranchIds: ['Gulberg III Flagship'],
        deviceSessionId: 'dev-1',
      };
    },
  };

  const app = express();
  app.use(express.json());
  app.use(createZillBillGateway(mockBridge));

  await withServer(app, async (baseUrl) => {
    const ownerPinRes = await fetch(`${baseUrl}/api/v1/tenant/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: 'rektrs', pin: '1111', surface: 'owner' }),
    });
    assert.equal(ownerPinRes.status, 403);
    const body = (await ownerPinRes.json()) as { error?: string };
    assert.equal(body.error, 'OWNER_LOGIN_REQUIRED');
    assert.equal(ownerPinRes.headers.get('set-cookie'), null);

    // Operational surface ('pos') delegates to individual employee PIN authentication
    const posPinRes = await fetch(`${baseUrl}/api/v1/tenant/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: 'rektrs', pin: '1111', surface: 'pos' }),
    });
    assert.equal(posPinRes.status, 200);
    const posBody = (await posPinRes.json()) as {
      authenticated?: boolean;
      role?: string;
      deviceSessionId?: string;
    };
    assert.equal(posBody.authenticated, true);
    assert.equal(posBody.role, 'CASHIER');
    assert.equal(posBody.deviceSessionId, 'dev-1');
  });
});

test('Phase 1 Security: Crypto Vault aligns BYOC_ENCRYPTION_KEY and REKTRS_VAULT_KEY and fails closed in production', () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevByoc = process.env.BYOC_ENCRYPTION_KEY;
  const prevRektrs = process.env.REKTRS_VAULT_KEY;
  const prevSession = process.env.SESSION_SIGNING_SECRET;

  try {
    // 1. REKTRS_VAULT_KEY works seamlessly for AES-256-GCM round-trip
    process.env.NODE_ENV = 'test';
    delete process.env.BYOC_ENCRYPTION_KEY;
    delete process.env.SESSION_SIGNING_SECRET;
    process.env.REKTRS_VAULT_KEY = 'rektrs-test-vault-key-32bytes-minimum-secret';
    resetVaultKeyCacheForTests();

    const env1 = encryptByocSecret('super-secret-api-token');
    assert.equal(decryptByocSecret(env1), 'super-secret-api-token');
    const health1 = getVaultHealthStatus();
    assert.equal(health1.source, 'REKTRS_VAULT_KEY');
    assert.equal(health1.ephemeralWarning, false);
    assert.equal(health1.productionBlocked, false);
    assert.equal(health1.configured, true);

    // 2. BYOC_ENCRYPTION_KEY takes precedence when set
    process.env.BYOC_ENCRYPTION_KEY = 'byoc-primary-vault-key-32bytes-minimum-secret';
    resetVaultKeyCacheForTests();
    const env2 = encryptByocSecret('byoc-token-xyz');
    assert.equal(decryptByocSecret(env2), 'byoc-token-xyz');
    assert.equal(getVaultHealthStatus().source, 'BYOC_ENCRYPTION_KEY');

    // 3. Unset in preview/test shows ephemeral warning
    delete process.env.BYOC_ENCRYPTION_KEY;
    delete process.env.REKTRS_VAULT_KEY;
    resetVaultKeyCacheForTests();
    const previewHealth = getVaultHealthStatus();
    assert.equal(previewHealth.ephemeralWarning, true);
    assert.equal(previewHealth.source, 'EPHEMERAL');
    assert.equal(previewHealth.productionBlocked, false);

    // 4. Unset in production fails closed!
    process.env.NODE_ENV = 'production';
    resetVaultKeyCacheForTests();
    const prodHealth = getVaultHealthStatus();
    assert.equal(prodHealth.productionBlocked, true);
    assert.equal(prodHealth.configured, false);
    assert.throws(() => assertProductionVaultReady(), /BYOC_ENCRYPTION_KEY/);
    assert.throws(() => encryptByocSecret('must-not-encrypt'), /BYOC_ENCRYPTION_KEY/);
  } finally {
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevByoc === undefined) delete process.env.BYOC_ENCRYPTION_KEY;
    else process.env.BYOC_ENCRYPTION_KEY = prevByoc;
    if (prevRektrs === undefined) delete process.env.REKTRS_VAULT_KEY;
    else process.env.REKTRS_VAULT_KEY = prevRektrs;
    if (prevSession === undefined) delete process.env.SESSION_SIGNING_SECRET;
    else process.env.SESSION_SIGNING_SECRET = prevSession;
    resetVaultKeyCacheForTests();
  }
});

test('Phase 1 Security: Session secret fails closed in production & device session revocation returns 401 SESSION_REVOKED', async () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevSessionSecret = process.env.SESSION_SIGNING_SECRET;

  try {
    // 1. Fails closed in production without SESSION_SIGNING_SECRET
    process.env.NODE_ENV = 'production';
    delete process.env.SESSION_SIGNING_SECRET;
    resetSessionSecretCacheForTests();
    assert.throws(() => assertProductionSessionSecretReady(), /SESSION_SIGNING_SECRET/);
    assert.throws(
      () =>
        signSessionToken({
          id: 'u1',
          name: 'Ali',
          role: 'CASHIER',
          tenantId: 'rektrs',
          authMode: 'PIN',
        }),
      /SESSION_SIGNING_SECRET/
    );

    // 2. Active device session succeeds, revoked device session immediately returns 401 SESSION_REVOKED
    process.env.NODE_ENV = 'test';
    process.env.SESSION_SIGNING_SECRET = 'phase1-test-signing-secret-at-least-32-chars';
    resetSessionSecretCacheForTests();
    resetDeviceAndLockoutCachesForTests();

    registerDeviceSessionChecker(checkDeviceSessionActiveInSql);

    const sessionId = `ds_test_${Date.now().toString(36)}`;
    const created = await createDeviceSessionInSql({
      id: sessionId,
      tenantId: 'rektrs',
      deviceId: 'term-front-till-1',
      deviceLabel: 'Front Till #1',
      surface: 'pos',
      staffId: 'staff-cashier',
      staffName: 'Ali Raza',
      role: 'CASHIER',
      ip: '127.0.0.1',
    });

    const token = signSessionToken({
      id: 'staff-cashier',
      name: 'Ali Raza',
      role: 'CASHIER',
      tenantId: 'rektrs',
      authMode: 'PIN',
      deviceSessionId: created.id,
      assignedBranchIds: ['Gulberg III Flagship'],
    });

    const decoded = verifySessionToken(token);
    assert.equal(decoded?.deviceSessionId, created.id);
    assert.deepEqual(decoded?.assignedBranchIds, ['Gulberg III Flagship']);

    const app = express();
    app.use(attachSessionUser);
    app.get('/protected', requireRoles('CASHIER'), (req, res) => {
      res.json({ ok: true, user: (req as { sessionUser?: unknown }).sessionUser });
    });

    await withServer(app, async (baseUrl) => {
      const okRes = await fetch(`${baseUrl}/protected`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(okRes.status, 200);

      // Revoke the device session remotely
      const revoked = await revokeDeviceSessionInSql('rektrs', created.id);
      assert.equal(revoked, true);

      const revokedRes = await fetch(`${baseUrl}/protected`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(revokedRes.status, 401);
      const revokedBody = (await revokedRes.json()) as { error?: string };
      assert.equal(revokedBody.error, 'SESSION_REVOKED');
    });
  } finally {
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevSessionSecret === undefined) delete process.env.SESSION_SIGNING_SECRET;
    else process.env.SESSION_SIGNING_SECRET = prevSessionSecret;
    resetSessionSecretCacheForTests();
    resetDeviceAndLockoutCachesForTests();
  }
});

test('Phase 1 Security: csrfOriginGuard blocks cross-origin mutations on all 3 auth cookies', async () => {
  const app = express();
  app.use(express.json());
  app.use(csrfOriginGuard);
  app.post('/mutate', (_req, res) => res.json({ ok: true }));

  await withServer(app, async (baseUrl) => {
    for (const cookie of [
      'rektrs_session=abc',
      'zillbill_session=def',
      'zillbill_staff=ghi',
    ]) {
      const evilRes = await fetch(`${baseUrl}/mutate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookie,
          Origin: 'https://evil-attacker.example',
        },
        body: JSON.stringify({ test: true }),
      });
      assert.equal(evilRes.status, 403, `Expected 403 for cross-origin cookie ${cookie}`);

      const sameOriginRes = await fetch(`${baseUrl}/mutate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookie,
          Origin: baseUrl,
        },
        body: JSON.stringify({ test: true }),
      });
      assert.equal(sameOriginRes.status, 200, `Expected 200 for same-origin cookie ${cookie}`);
    }
  });
});

test('Phase 1 Security: Per-staff & per-terminal R-35 lockout isolates scopes and unlocks cleanly', async () => {
  resetDeviceAndLockoutCachesForTests();
  const scopeA = `staff:staff-cashier-${Date.now().toString(36)}`;
  const scopeB = `staff:staff-waiter-${Date.now().toString(36)}`;

  for (let i = 1; i <= 5; i += 1) {
    const st = await recordFailedPinAttempt('rektrs', scopeA, 5, 15 * 60_000);
    assert.equal(st.failedAttempts, i);
    if (i < 5) {
      assert.equal(st.isLocked, false);
    } else {
      assert.equal(st.isLocked, true);
      assert.ok((st.lockedUntilMs ?? 0) > Date.now());
    }
  }

  // Scope B (other staff member) must remain completely unaffected!
  const otherState = await getPinLockoutState('rektrs', scopeB);
  assert.equal(otherState.isLocked, false);
  assert.equal(otherState.failedAttempts, 0);

  // Manual unlock clears lockout immediately
  await clearPinLockout('rektrs', scopeA);
  const unlocked = await getPinLockoutState('rektrs', scopeA);
  assert.equal(unlocked.isLocked, false);
  assert.equal(unlocked.failedAttempts, 0);
});

test('Phase 1 Security: Aggregator webhooks fail closed without secret & aggregator mutations require RBAC', async () => {
  const db = createInitialDatabase();
  const prevEnvSecret = process.env.FOODPANDA_WEBHOOK_SECRET;
  delete process.env.FOODPANDA_WEBHOOK_SECRET;

  try {
    const app = express();
    app.use(express.json());
    app.use(attachSessionUser);
    app.use(
      '/api/v1',
      createAggregatorHubRouter({
        getDb: () => db,
        getActiveTenantId: () => 'rektrs',
        getCurrentUser: () => null,
        getPublicContext: () => ({}),
        isModuleActive: () => true,
        saveDb: () => {},
        addAudit: () => {},
        addBalancedJournal: () => ({
          id: 'j1',
          ref: 'REF',
          createdAt: new Date().toISOString(),
          sourceModule: 'M-10',
          description: 'test',
          lines: [],
          balanced: true,
        }),
        computeDualTax: () => ({ taxPaisa: 0, taxRateLabel: '0%' }),
        resolveFiscalStamp: () => ({}),
        enqueueFiscalSync: () => {},
        depleteOrderInventory: () => [],
        restoreOrderInventory: () => {},
        broadcastTenantEvent: () => {},
        getTenantIntegrations: () => [],
        loadTenantForWebhook: async () => db,
        persistTenantAfterWebhook: async () => {},
      })
    );

    await withServer(app, async (baseUrl) => {
      // 1. Public inbound webhook without configured tenant secret MUST fail closed (401)
      const webhookRes = await fetch(`${baseUrl}/api/v1/webhooks/aggregators/foodpanda/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: 'FP-TEST-001',
          token: 'FP-TOK-001',
          products: [{ name: 'Chicken Karahi', quantity: 1, unitPrice: '1850' }],
        }),
      });
      assert.equal(webhookRes.status, 401);
      const whBody = (await webhookRes.json()) as { error?: string };
      assert.equal(whBody.error, 'WEBHOOK_SECRET_REQUIRED');

      // 2. Unauthenticated mutation to start-cooking MUST be rejected (401)
      const cookRes = await fetch(`${baseUrl}/api/v1/aggregators/orders/ord-1/start-cooking`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(cookRes.status, 401);

      // 3. Unauthenticated payout journal post MUST be rejected (401)
      const payoutRes = await fetch(`${baseUrl}/api/v1/aggregators/payouts/post-journal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform: 'FOODPANDA', rows: [] }),
      });
      assert.equal(payoutRes.status, 401);
    });
  } finally {
    if (prevEnvSecret !== undefined) process.env.FOODPANDA_WEBHOOK_SECRET = prevEnvSecret;
  }
});
