import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { resolveAuthorizedTenantId } from '../src/middleware/auth.ts';

test('PLATFORM_ADMIN is never cross-tenant blocked (modules page)', () => {
  const r = resolveAuthorizedTenantId(
    { tenantId: 'rektrs', role: 'PLATFORM_ADMIN' } as never,
    'some-other-tenant'
  );
  assert.equal(r.crossTenantBlocked, false);
  assert.equal(r.tenantId, 'some-other-tenant');
});

test('master portal cookie wins over stale tenant POS session, sandbox stays isolated', () => {
  const src = fs.readFileSync(path.resolve(import.meta.dirname, '../src/middleware/auth.ts'), 'utf8');
  assert.match(src, /zb\.master_admin && \(!req\.sessionUser\?\.isSandboxSession \|\| isPortalApi\)/);
  assert.match(src, /if \(!req\.sessionUser \|\| isPortalApi \|\| masterWins\)/);
});

test('master cookie opens feature-modules even with stale sandbox POS session', async () => {
  process.env.SESSION_SIGNING_SECRET = 'test-session-secret-at-least-32-characters-long';
  const crypto = await import('node:crypto');
  const { attachSessionUser, signSessionToken } = await import('../src/middleware/auth.ts');
  const sandboxToken = signSessionToken({
    id: 'sandbox-owner', name: 'Sandbox Owner', role: 'OWNER', authMode: 'OIDC',
    tenantId: 'rektrs-sandbox', email: 'asadchoudhary@rektrs.com', isSandboxSession: true,
  });
  const body = Buffer.from(JSON.stringify({
    email: 'asadchoudhary@rektrs.com', name: 'Asad Ahmad', master_admin: true,
    exp: Date.now() + 60 * 60 * 1000,
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', process.env.SESSION_SIGNING_SECRET).update(body).digest('base64url');
  const req: any = {
    path: '/feature-modules/overview',
    method: 'GET',
    headers: {
      cookie: `rektrs_session=${encodeURIComponent(sandboxToken)}; zillbill_session=${body}.${sig}; rektrs_tenant=rektrs`,
    },
    query: {},
  };
  const res: any = { setHeader() {}, status() { return this; }, json() { return this; } };
  await new Promise<void>((resolve) => { void attachSessionUser(req, res, () => resolve()); });
  assert.equal(req.sessionUser.role, 'PLATFORM_ADMIN');
  assert.equal(req.crossTenantBlocked, false);
  assert.equal(req.activeTenantId, 'rektrs');
});

test('master portal falls back from stale archived tenant cookie to default tenant', async () => {
  const { shouldFallbackMasterPortalTenant } = await import('../src/middleware/auth.ts');
  const base = {
    role: 'PLATFORM_ADMIN',
    isPortalPath: true,
    tenantStatus: 'ARCHIVED',
    explicitTenantSelection: false,
    requestedTenantId: 'rektrs-flagship',
    defaultTenantId: 'rektrs',
  };
  assert.equal(shouldFallbackMasterPortalTenant(base), true);
  assert.equal(shouldFallbackMasterPortalTenant({ ...base, tenantStatus: 'SUSPENDED' }), true);
  assert.equal(shouldFallbackMasterPortalTenant({ ...base, explicitTenantSelection: true }), false);
  assert.equal(shouldFallbackMasterPortalTenant({ ...base, role: 'OWNER' }), false);
  assert.equal(shouldFallbackMasterPortalTenant({ ...base, isPortalPath: false }), false);
  assert.equal(shouldFallbackMasterPortalTenant({ ...base, requestedTenantId: 'rektrs' }), false);
});

test('feature-modules is a portal path and master is tenant-status exempt in server.ts', () => {
  const server = fs.readFileSync(path.resolve(import.meta.dirname, '../server.ts'), 'utf8');
  assert.match(server, /req\.path\.startsWith\('\/feature-modules\/'\)/);
  assert.match(server, /shouldFallbackMasterPortalTenant\(/);
  assert.match(server, /!isMasterAdmin && !req\.path\.startsWith\('\/platform\/'\)/);
  assert.match(server, /rektrs_tenant=\$\{encodeURIComponent\(loaded\.tenantId\)\}/);
});
