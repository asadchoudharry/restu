import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  attachSessionUser,
  getUnifiedSessionSecret,
  type AuthedRequest,
} from '../src/middleware/auth.ts';

function zbCookie(email: string, masterAdmin: boolean): string {
  const body = Buffer.from(
    JSON.stringify({ email, name: 'Test', master_admin: masterAdmin, exp: Date.now() + 3600_000 })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', getUnifiedSessionSecret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

async function attach(cookie: string, path = '/super-admin/plans') {
  const req = {
    path,
    method: 'GET',
    headers: { cookie: `zillbill_session=${cookie}` },
    query: {},
  } as unknown as AuthedRequest;
  await new Promise<void>((resolve) =>
    attachSessionUser(req, {} as never, () => resolve())
  );
  return req;
}

test('SEC-001: unprivileged cookie (master_admin=false) must NOT escalate to PLATFORM_ADMIN by email string', async () => {
  const req = await attach(zbCookie('asadchoudhary@rektrs.com', false));
  assert.equal(req.sessionUser?.role, 'OWNER');
});

test('SEC-001: signed master cookie (master_admin=true) receives PLATFORM_ADMIN', async () => {
  const req = await attach(zbCookie('asadchoudhary@rektrs.com', true));
  assert.equal(req.sessionUser?.role, 'PLATFORM_ADMIN');
});

test('non-master owner cookie stays OWNER', async () => {
  const req = await attach(zbCookie('owner@example.com', false));
  assert.equal(req.sessionUser?.role, 'OWNER');
});

test('portal paths are exempt from tenant-status guard in server.ts', () => {
  const server = fs.readFileSync('server.ts', 'utf8');
  assert.match(server, /isTenantExemptPublicPath = isPortalPath/);
  assert.match(server, /crossTenantBlocked && !isPortalPath/);
});

test('reset-password page is routed', () => {
  const app = fs.readFileSync('src/zb-site/App.tsx', 'utf8');
  assert.equal((app.match(/path="\/reset-password"/g) || []).length, 2);
});
