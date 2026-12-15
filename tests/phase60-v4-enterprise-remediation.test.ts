import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import express from 'express';
import {
  attachSessionUser,
  parseCookieHeader,
  type AuthedRequest,
} from '../src/middleware/auth.ts';
import {
  issueOfflineReplayToken,
  verifyOfflineReplayToken,
} from '../server/services/offline-auth.ts';
import {
  emitPushNotification,
  listNotificationsForAudience,
} from '../server/services/auth-security-and-push.ts';
import {
  createSecurityAndPushRouter,
  isTwoFactorEnabledForEmail,
  verifyTwoFactorCodeForEmail,
} from '../server/routes/auth-security-and-push.ts';
import {
  getTenantFeatureModulesState,
} from '../server/services/feature-modules-engine.ts';
import {
  getTenantPresence,
  registerSseClient,
} from '../src/lib/realtime-broker.ts';
import { createTenantPortalRouter } from '../server/routes/tenant-portal.ts';
import { createInitialDatabase } from '../server/seed.ts';

test('V4 SEC-004: parseCookieHeader safely handles malformed percent-encoding without throwing URIError', () => {
  const parsed = parseCookieHeader('good=hello%20world; bad=%E0%A4%A; another=ok');
  assert.equal(parsed.good, 'hello world');
  assert.equal(parsed.bad, undefined);
  assert.equal(parsed.another, 'ok');
});

test('V4 FIN-001: server-signed offline replay tokens enforce HMAC signature, tenant scope and expiry', () => {
  const grant = issueOfflineReplayToken({
    tenantId: 'tenant-alpha',
    terminalId: 'till-1',
    staffId: 'stf-1',
    staffRole: 'CASHIER',
  });
  assert.equal(verifyOfflineReplayToken(grant.token, 'tenant-alpha').ok, true);
  assert.equal(verifyOfflineReplayToken(grant.token, 'tenant-beta').ok, false);
  assert.equal(verifyOfflineReplayToken(`${grant.token}tampered`, 'tenant-alpha').ok, false);
  assert.equal(verifyOfflineReplayToken(undefined, 'tenant-alpha').ok, false);
});

test('V4 NOTIF-001: push notifications are strictly partitioned by tenantId and emit requires privileged role', async () => {
  const tA = `notif-tenant-a-${Date.now()}`;
  const tB = `notif-tenant-b-${Date.now()}`;
  emitPushNotification({ tenantId: tA, audience: 'ALL', title: 'Alpha Alert', body: 'Only for Alpha' });
  emitPushNotification({ tenantId: tB, audience: 'ALL', title: 'Beta Alert', body: 'Only for Beta' });

  const listA = listNotificationsForAudience('ALL', tA);
  const listB = listNotificationsForAudience('ALL', tB);
  assert.equal(listA.some((n) => n.title === 'Alpha Alert'), true);
  assert.equal(listA.some((n) => n.title === 'Beta Alert'), false);
  assert.equal(listB.some((n) => n.title === 'Beta Alert'), true);
  assert.equal(listB.some((n) => n.title === 'Alpha Alert'), false);

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as AuthedRequest).activeTenantId = tA;
    (req as AuthedRequest).sessionUser = {
      id: 'stf-waiter',
      name: 'Waiter One',
      role: 'WAITER',
      authMode: 'PIN',
      tenantId: tA,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
    next();
  });
  app.use('/sec', createSecurityAndPushRouter());
  const srv = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const port = (srv.address() as import('node:net').AddressInfo).port;
    const res = await fetch(`http://127.0.0.1:${port}/sec/notifications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Unauthorized', body: 'Should be 403' }),
    });
    assert.equal(res.status, 403);
  } finally {
    srv.close();
  }
});

test('V4 2FA-001: 2FA setup/disable enforces signed-in account binding and lockout after 5 bad attempts', async () => {
  const emailA = `owner-a-${Date.now()}@example.com`;
  const emailB = `owner-b-${Date.now()}@example.com`;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as AuthedRequest).sessionUser = {
      id: 'usr-a',
      name: 'Owner A',
      email: emailA,
      role: 'OWNER',
      authMode: 'OIDC',
      tenantId: 'tenant-a',
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
    next();
  });
  app.use('/sec', createSecurityAndPushRouter());
  const srv = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const port = (srv.address() as import('node:net').AddressInfo).port;
    // Cross-account 2FA setup must be blocked (403)
    const crossRes = await fetch(`http://127.0.0.1:${port}/sec/2fa/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: emailB }),
    });
    assert.equal(crossRes.status, 403);

    // Own account setup succeeds
    const setupRes = await fetch(`http://127.0.0.1:${port}/sec/2fa/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: emailA }),
    });
    assert.equal(setupRes.status, 200);
    const setupJson = (await setupRes.json()) as { recoveryCodes: string[] };
    assert.ok(setupJson.recoveryCodes.length >= 8);

    // Verify with one recovery code enables 2FA
    const verifyRes = await fetch(`http://127.0.0.1:${port}/sec/2fa/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: emailA, code: setupJson.recoveryCodes[0] }),
    });
    assert.equal(verifyRes.status, 200);
    assert.equal(isTwoFactorEnabledForEmail(emailA), true);

    // Login TOTP verifier rejects bad codes and locks on 5th bad attempt
    for (let i = 0; i < 4; i++) {
      const bad = verifyTwoFactorCodeForEmail(emailA, '000000');
      assert.equal(bad.ok, false);
      assert.equal(bad.error, 'INVALID_2FA_CODE');
    }
    const locked = verifyTwoFactorCodeForEmail(emailA, '000000');
    assert.equal(locked.ok, false);
    assert.equal(locked.error, 'TWO_FA_LOCKED');
  } finally {
    srv.close();
  }
});

test('V4 RT-001: SSE cleanup is identity-safe and never evicts a newer reconnected client', () => {
  const tid = `sse-tenant-${Date.now()}`;
  const makeFakeRes = () =>
    ({
      writableEnded: false,
      destroyed: false,
      status: () => ({}),
      setHeader: () => {},
      flushHeaders: () => {},
      write: () => true,
    }) as unknown as import('express').Response;

  const cleanupOld = registerSseClient({
    tenantId: tid,
    clientId: 'term-1',
    surface: 'POS',
    role: 'CASHIER',
    userName: 'Ali',
    res: makeFakeRes(),
  });
  const cleanupNew = registerSseClient({
    tenantId: tid,
    clientId: 'term-1',
    surface: 'POS',
    role: 'CASHIER',
    userName: 'Ali',
    res: makeFakeRes(),
  });

  // Closing the OLD socket must NOT remove the NEW registration
  cleanupOld();
  assert.equal(getTenantPresence(tid).count, 1);

  // Closing the NEW socket cleanly removes it
  cleanupNew();
  assert.equal(getTenantPresence(tid).count, 0);
});

test('V4 SaaS-001: unprovisioned tenants fail closed to STARTER in production mode', () => {
  const prevEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    const state = getTenantFeatureModulesState(`prod-new-tenant-${Date.now()}`);
    assert.equal(state.activePlan, 'STARTER');
    const enterpriseMod = state.modules.find((m) => m.includedFromPlan === 'ENTERPRISE');
    assert.ok(enterpriseMod);
    assert.equal(enterpriseMod.enabled, false);
  } finally {
    process.env.NODE_ENV = prevEnv;
  }
});

test('V4 API-001: tenant-portal service-catalog reports measured statuses and checkedAt timestamp instead of static LIVE', async () => {
  const db = createInitialDatabase();
  const app = express();
  app.use((req, _res, next) => {
    (req as AuthedRequest).sessionUser = {
      id: 'own-1',
      name: 'Owner',
      role: 'OWNER',
      authMode: 'OIDC',
      tenantId: 'cat-test',
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
    next();
  });
  app.use(
    '/tp',
    createTenantPortalRouter({
      getDb: () => db,
      getActiveTenantSlug: () => 'cat-test',
      getCurrentUser: () => ({ name: 'Owner', role: 'OWNER' }),
      saveDb: () => {},
      addAudit: () => {},
    })
  );
  const srv = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const port = (srv.address() as import('node:net').AddressInfo).port;
    const res = await fetch(`http://127.0.0.1:${port}/tp/service-catalog`);
    assert.equal(res.status, 200);
    const data = (await res.json()) as { checkedAt?: string; services: Array<{ status: string; checkedAt?: string }> };
    assert.ok(data.checkedAt);
    assert.equal(data.services.some((s) => s.status === 'LIVE'), false);
    assert.equal(data.services.every((s) => Boolean(s.checkedAt)), true);
  } finally {
    srv.close();
  }
});

test('V4 Hardening Gate: PWA-001, OFF-002/003, DR-001, CI-001, DEP-001, RLS-001 & SEC-003 invariants verified in source', () => {
  const viteCfg = fs.readFileSync('vite.config.ts', 'utf8');
  assert.match(viteCfg, /handler:\s*'NetworkOnly'/);

  const appTsx = fs.readFileSync('src/App.tsx', 'utf8');
  assert.match(appTsx, /CONFLICT_PENDING_RECONCILIATION/);
  assert.match(appTsx, /\/api\/v1\/offline\/authorize/);

  const backupSh = fs.readFileSync('scripts/backup-db.sh', 'utf8');
  assert.match(backupSh, /openssl dgst -sha256 -hmac/);

  const ciYml = fs.readFileSync('.github/workflows/ci.yml', 'utf8');
  assert.match(ciYml, /aquasecurity\/trivy-action@0\.30\.0/);
  assert.doesNotMatch(ciYml, /trivy-action@0\.28\.0/);

  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8')) as { dependencies: Record<string, string> };
  assert.ok(pkg.dependencies.tsx, 'DEP-001: tsx must be in production dependencies');

  const mig018 = fs.readFileSync('migrations/018_composite_tenant_fks_and_hardening.sql', 'utf8');
  assert.match(mig018, /FOREIGN KEY \(tenant_id, warehouse_id\) REFERENCES warehouses\(tenant_id, id\)/);
  assert.match(mig018, /normalized_sync_outbox/);

  const serverSrc = fs.readFileSync('server.ts', 'utf8');
  assert.match(serverSrc, /function getTrustedClientIp/);
  assert.doesNotMatch(serverSrc, /req\.headers\['x-forwarded-for'\]/);
});
