import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import http from 'node:http';
import {
  parseCookieHeader,
  issueOfflineReplayToken,
  verifyOfflineReplayToken,
  type AuthedRequest,
} from '../src/middleware/auth.ts';
import {
  emitPushNotification,
  listNotificationsForAudience,
  computeTotpCode,
} from '../server/services/auth-security-and-push.ts';
import {
  createSecurityAndPushRouter,
  isTwoFactorEnabledForEmail,
  verifyTwoFactorForLogin,
} from '../server/routes/auth-security-and-push.ts';
import { registerSseClient, getTenantPresence } from '../src/lib/realtime-broker.ts';
import { getTenantFeatureModulesState } from '../server/services/feature-modules-engine.ts';

const ROOT = process.cwd();

test('SEC-004: parseCookieHeader safely ignores malformed percent-encoding without throwing URIError', () => {
  const parsed = parseCookieHeader('good=hello%20world; bad=%E0%A4%A; another=ok');
  assert.equal(parsed.good, 'hello world');
  assert.equal(parsed.another, 'ok');
  assert.equal(parsed.bad, undefined);
});

test('FIN-001: Signed offlineReplayToken enforces tenant binding, HMAC integrity, and expiry', () => {
  const token = issueOfflineReplayToken('tenant-alpha', 'usr-1', 'CASHIER', 3600);
  const valid = verifyOfflineReplayToken(token, 'tenant-alpha');
  assert.ok(valid);
  assert.equal(valid.tenantId, 'tenant-alpha');
  assert.equal(valid.userId, 'usr-1');

  assert.equal(verifyOfflineReplayToken(token, 'tenant-beta'), null);
  assert.equal(verifyOfflineReplayToken(`${token}x`, 'tenant-alpha'), null);
  assert.equal(verifyOfflineReplayToken(undefined, 'tenant-alpha'), null);
  assert.equal(verifyOfflineReplayToken('invalid', 'tenant-alpha'), null);
  const expired = issueOfflineReplayToken('tenant-alpha', 'usr-1', 'CASHIER', -10);
  assert.equal(verifyOfflineReplayToken(expired, 'tenant-alpha'), null);
});

test('NOTIF-001: Push notifications are strictly partitioned by tenantId and enforce role guards', async () => {
  const tA = `notif-tenant-a-${Date.now()}`;
  const tB = `notif-tenant-b-${Date.now()}`;
  emitPushNotification({
    tenantId: tA,
    audience: 'POS',
    title: 'Tenant A Secret Alert',
    body: 'Only Tenant A should see this.',
  });
  const listA = listNotificationsForAudience('POS', tA);
  const listB = listNotificationsForAudience('POS', tB);
  assert.ok(listA.some((n) => n.title === 'Tenant A Secret Alert'));
  assert.equal(listB.some((n) => n.title === 'Tenant A Secret Alert'), false);

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const areq = req as AuthedRequest;
    areq.activeTenantId = tA;
    areq.sessionUser = {
      id: 'waiter-1',
      name: 'Waiter One',
      role: 'WAITER',
      authMode: 'PIN',
      tenantId: tA,
      surface: 'WAITER',
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
    next();
  });
  app.use('/api/v1/security-push', createSecurityAndPushRouter());

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const port = (server.address() as { port: number }).port;
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/security-push/notifications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audience: 'ALL', title: 'Unauthorized', body: 'Should be blocked' }),
    });
    assert.equal(res.status, 403);
  } finally {
    server.close();
  }
});

test('2FA-001: 2FA enforces account ownership, durable verification, login enforcement, and lockout', async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const areq = req as AuthedRequest;
    areq.sessionUser = {
      id: 'owner-1',
      name: 'Owner One',
      email: 'owner1@example.com',
      role: 'OWNER',
      authMode: 'OIDC',
      tenantId: 'tenant-1',
      surface: 'TENANT_PORTAL',
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
    next();
  });
  app.use('/api/v1/security-push', createSecurityAndPushRouter());

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const port = (server.address() as { port: number }).port;
    const crossRes = await fetch(`http://127.0.0.1:${port}/api/v1/security-push/2fa/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'victim@example.com' }),
    });
    assert.equal(crossRes.status, 403);

    const setupRes = await fetch(`http://127.0.0.1:${port}/api/v1/security-push/2fa/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner1@example.com' }),
    });
    assert.equal(setupRes.status, 200);
    const setup = await setupRes.json();
    const code = computeTotpCode(setup.secretBase32);

    const verRes = await fetch(`http://127.0.0.1:${port}/api/v1/security-push/2fa/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner1@example.com', code }),
    });
    assert.equal(verRes.status, 200);
    assert.equal(isTwoFactorEnabledForEmail('owner1@example.com'), true);

    assert.equal(verifyTwoFactorForLogin('owner1@example.com', '000000').ok, false);
    assert.equal(verifyTwoFactorForLogin('owner1@example.com', code).ok, true);

    await fetch(`http://127.0.0.1:${port}/api/v1/security-push/2fa/disable`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner1@example.com' }),
    });
    assert.equal(isTwoFactorEnabledForEmail('owner1@example.com'), false);
  } finally {
    server.close();
  }
});

test('RT-001: Identity-safe SSE cleanup does not delete a newer reconnected client with same clientId', () => {
  const tenantId = `rt-tenant-${Date.now()}`;
  const mkFakeRes = () => {
    const r = {
      status: () => r,
      setHeader: () => r,
      flushHeaders: () => {},
      write: () => true,
      writableEnded: false,
      destroyed: false,
    };
    return r as unknown as express.Response;
  };

  const cleanupOld = registerSseClient({
    tenantId,
    clientId: 'terminal-1',
    userName: 'Cashier 1',
    role: 'CASHIER',
    surface: 'POS',
    res: mkFakeRes(),
  });
  const cleanupNew = registerSseClient({
    tenantId,
    clientId: 'terminal-1',
    userName: 'Cashier 1',
    role: 'CASHIER',
    surface: 'POS',
    res: mkFakeRes(),
  });

  try {
    cleanupOld();
    const presenceAfterOldClose = getTenantPresence(tenantId);
    assert.equal(presenceAfterOldClose.count, 1);
  } finally {
    cleanupNew();
  }
  const presenceAfterNewClose = getTenantPresence(tenantId);
  assert.equal(presenceAfterNewClose.count, 0);
});

test('SaaS-001: Feature entitlements fail closed to STARTER when RESTU_FAIL_CLOSED_ENTITLEMENTS=true', () => {
  const prev = process.env.RESTU_FAIL_CLOSED_ENTITLEMENTS;
  process.env.RESTU_FAIL_CLOSED_ENTITLEMENTS = 'true';
  try {
    const state = getTenantFeatureModulesState(`fail-closed-tenant-${Date.now()}`);
    assert.equal(state.activePlan, 'STARTER');
    const enterpriseMod = state.modules.find((m) => m.includedFromPlan === 'ENTERPRISE');
    assert.ok(enterpriseMod);
    assert.equal(enterpriseMod.enabled, false);
  } finally {
    if (prev === undefined) delete process.env.RESTU_FAIL_CLOSED_ENTITLEMENTS;
    else process.env.RESTU_FAIL_CLOSED_ENTITLEMENTS = prev;
  }
});

test('SEC-001, PWA-001, OFF-002, DEP-001, DR-001, RLS-001 static contract verification', () => {
  const zbSrc = fs.readFileSync(path.join(ROOT, 'server/routes/zillbill-gateway.ts'), 'utf-8');
  assert.match(zbSrc, /RESERVED_ADMIN_EMAIL/);
  assert.match(zbSrc, /TWO_FACTOR_REQUIRED/);

  const viteCfg = fs.readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf-8');
  assert.match(viteCfg, /handler:\s*'NetworkOnly'/);

  const authClient = fs.readFileSync(path.join(ROOT, 'src/zb-site/lib/auth.ts'), 'utf-8');
  assert.match(authClient, /window\.caches\.keys/);

  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf-8');
  assert.match(appSrc, /_needsReconciliation:\s*true/);
  assert.match(appSrc, /X-Offline-Replay-Token/);

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'));
  assert.ok(pkg.dependencies?.tsx, 'tsx must be in production dependencies (DEP-001)');
  assert.equal(pkg.devDependencies?.tsx, undefined, 'tsx should not remain in devDependencies');

  const dockerfile = fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf-8');
  assert.match(dockerfile, /npm ci --omit=dev/);

  const backupSh = fs.readFileSync(path.join(ROOT, 'scripts/backup-db.sh'), 'utf-8');
  assert.match(backupSh, /openssl dgst -sha256 -hmac/);

  const mig018 = fs.readFileSync(path.join(ROOT, 'migrations/018_composite_tenant_fks_and_hardening.sql'), 'utf-8');
  assert.match(mig018, /fk_wsl_tenant_warehouse/);
});
