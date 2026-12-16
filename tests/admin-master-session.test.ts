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

// SEC-001: Updated obsolete assertion — a cookie with master_admin=false must NOT be promoted by email string alone.
// Only a server-signed cookie with master_admin=true grants PLATFORM_ADMIN.
test('SEC-001: cookie with master_admin=false is never promoted by email allowlist; signed master_admin=true gets PLATFORM_ADMIN', async () => {
  const unpromoted = await attach(zbCookie('asadchoudhary@rektrs.com', false));
  assert.equal(unpromoted.sessionUser?.role, 'OWNER');
  const signedMaster = await attach(zbCookie('asadchoudhary@rektrs.com', true));
  assert.equal(signedMaster.sessionUser?.role, 'PLATFORM_ADMIN');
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
