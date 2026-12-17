import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'http';
import crypto from 'crypto';
import {
  buildDualActorAuditMeta,
  isAccountantReadOnlyBlocked,
  isSupportReadOnlyBlocked,
  isValidStaffPin,
  validateSurfaceRoleAccess,
} from '../server/services/rbac-policy.ts';
import {
  __resetDeviceSessionStoresForTests,
  checkPinLockout,
  clearPinLockout,
  isDeviceSessionRevoked,
  listTenantDeviceSessions,
  recordFailedPinAttempt,
  registerDeviceSession,
  revokeAllTenantSessions,
  revokeDeviceSession,
  revokeSessionsForStaff,
} from '../server/services/device-sessions.ts';
import { verifyAggregatorInboundAuth, verifyHs512Jwt } from '../server/routes/aggregator-hub.ts';
import { buildProvisionedPosDatabase } from '../server/services/zillbill-control-plane.ts';
import {
  hashStaffPin,
  signSessionToken,
  verifySignedSessionToken,
  verifyStaffPin,
  type AuthedRequest,
} from '../src/middleware/auth.ts';
import { csrfOriginGuard, isPrivateOrReservedIp, validateOutboundHttpUrl } from '../server/services/security.ts';
import { createZillBillGateway } from '../server/routes/zillbill-gateway.ts';

function startTestApp(app: express.Express): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test('Phase 1 P0: 4–6 digit Staff PIN format and strict Surface-to-Role Authorization', () => {
  assert.equal(isValidStaffPin('1234'), true);
  assert.equal(isValidStaffPin('12345'), true);
  assert.equal(isValidStaffPin('123456'), true);
  assert.equal(isValidStaffPin('123'), false);
  assert.equal(isValidStaffPin('1234567'), false);
  assert.equal(isValidStaffPin('12ab'), false);

  // /owner NEVER allows Staff PIN
  assert.equal(validateSurfaceRoleAccess('owner', 'CASHIER').allowed, false);
  assert.equal(validateSurfaceRoleAccess('owner', 'CASHIER').error, 'OWNER_LOGIN_REQUIRED');
  assert.equal(validateSurfaceRoleAccess('owner', 'OWNER').error, 'OWNER_LOGIN_REQUIRED');

  // R-16: OWNER / MANAGER / ACCOUNTANT cannot unlock operational PIN pads
  assert.equal(validateSurfaceRoleAccess('pos', 'OWNER').error, 'MANAGER_PIN_FORBIDDEN');
  assert.equal(validateSurfaceRoleAccess('pos', 'MANAGER').error, 'MANAGER_PIN_FORBIDDEN');
  assert.equal(validateSurfaceRoleAccess('pos', 'ACCOUNTANT').error, 'ACCOUNTANT_PIN_FORBIDDEN');

  // Strict surface-role boundaries
  assert.equal(validateSurfaceRoleAccess('kitchen', 'KITCHEN').allowed, true);
  assert.equal(validateSurfaceRoleAccess('pos', 'KITCHEN').allowed, false);
  assert.equal(validateSurfaceRoleAccess('pos', 'KITCHEN').error, 'SURFACE_ROLE_MISMATCH');
  assert.equal(validateSurfaceRoleAccess('waiter', 'WAITER').allowed, true);
  assert.equal(validateSurfaceRoleAccess('pos', 'WAITER').allowed, false);
  assert.equal(validateSurfaceRoleAccess('pos', 'CASHIER').allowed, true);
  assert.equal(validateSurfaceRoleAccess('pay', 'CASHIER').allowed, true);
});

test('Phase 1 P0: Provisioned tenant is owner-only; supplied PIN is the owner PIN, no invented staff or override', () => {
  const db = buildProvisionedPosDatabase({
    slug: 'lahore-grill',
    restaurantName: 'Lahore Grill',
    branchName: 'DHA Phase 5',
    ownerName: 'Usman Khan',
    ownerEmail: 'usman@lahoregrill.pk',
    plan: 'growth',
    staffPin: '24680',
    tablesCount: 10,
    menuItems: [{ name: 'Chicken Karahi', price_paisa: 185000 }],
  });

  assert.equal(db.staff.length, 1, 'no invented cashier/kitchen/waiter staff');
  const owner = db.staff[0];
  assert.equal(owner.role, 'OWNER');
  assert.equal(owner.status, 'ACTIVE');
  assert.equal(verifyStaffPin('24680', owner.pinHash), true, 'supplied PIN belongs to the owner');
  assert.equal(verifyStaffPin('9999', owner.pinHash), false, 'no invented override PIN');
});

test('Phase 1 P0: Per-Staff & Per-IP R-35 Lockout + Active Device Session Revocation', () => {
  __resetDeviceSessionStoresForTests();

  const tid = 'tenant-sec-test';
  const ip = '198.51.100.14';
  const staffId = 'staff-cashier-1';

  for (let i = 1; i <= 4; i++) {
    const res = recordFailedPinAttempt({ tenantId: tid, ipAddress: ip, staffId });
    assert.equal(res.locked, false);
    assert.equal(res.remainingAttempts, 5 - i);
  }
  const fifth = recordFailedPinAttempt({ tenantId: tid, ipAddress: ip, staffId });
  assert.equal(fifth.locked, true);
  assert.equal(fifth.remainingAttempts, 0);
  assert.equal(checkPinLockout({ tenantId: tid, ipAddress: ip, staffId }).locked, true);

  // Manual Owner unlock clears lockout immediately
  clearPinLockout({ tenantId: tid, staffId });
  assert.equal(checkPinLockout({ tenantId: tid, ipAddress: ip, staffId }).locked, false);

  // Active device sessions + remote revocation
  const s1 = registerDeviceSession({
    tenantId: tid,
    staffId,
    staffName: 'Ali Cashier',
    role: 'CASHIER',
    surface: 'POS',
    ipAddress: ip,
  });
  const s2 = registerDeviceSession({
    tenantId: tid,
    staffId: 'staff-kitchen-1',
    staffName: 'Chef Bilal',
    role: 'KITCHEN',
    surface: 'KDS',
    ipAddress: ip,
  });

  assert.equal(listTenantDeviceSessions(tid, s1.id).length, 2);
  assert.equal(isDeviceSessionRevoked(s1.id), false);

  // Revoke by staffId (when employee is disabled or PIN rotated)
  const revokedCount = revokeSessionsForStaff(tid, staffId, 'Owner');
  assert.equal(revokedCount, 1);
  assert.equal(isDeviceSessionRevoked(s1.id), true);
  assert.equal(isDeviceSessionRevoked(s2.id), false);

  // Revoke single & revoke-all
  assert.ok(revokeDeviceSession(tid, s2.id, 'Owner'));
  assert.equal(isDeviceSessionRevoked(s2.id), true);
  assert.equal(listTenantDeviceSessions(tid).length, 0);

  const s3 = registerDeviceSession({ tenantId: tid, staffId: 's3', staffName: 'Waiter', role: 'WAITER', surface: 'WAITER' });
  const s4 = registerDeviceSession({ tenantId: tid, staffId: 's4', staffName: 'Owner', role: 'OWNER', surface: 'ADMIN' });
  assert.equal(revokeAllTenantSessions(tid, 'Owner', s4.id), 1);
  assert.equal(isDeviceSessionRevoked(s3.id), true);
  assert.equal(isDeviceSessionRevoked(s4.id), false);
});

test('Phase 1 P0: POST /api/v1/tenant/pin blocks /owner privilege escalation with 403 OWNER_LOGIN_REQUIRED', async () => {
  __resetDeviceSessionStoresForTests();
  const app = express();
  app.use(express.json());
  app.use(createZillBillGateway());
  const { server, baseUrl } = await startTestApp(app);

  try {
    const ownerRes = await fetch(`${baseUrl}/api/v1/tenant/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: 'rektrs', surface: 'owner', pin: '1234' }),
    });
    assert.equal(ownerRes.status, 403);
    const ownerBody = (await ownerRes.json()) as { error?: string };
    assert.equal(ownerBody.error, 'OWNER_LOGIN_REQUIRED');
  } finally {
    server.close();
  }
});

test('Phase 1 P0: Fail-Closed Aggregator Webhooks & Foodpanda HS512 JWT Verification', () => {
  const makeReq = (headers: Record<string, string>, sessionUser?: AuthedRequest['sessionUser']): AuthedRequest =>
    ({
      sessionUser,
      header: (name: string) => headers[name.toLowerCase()],
    }) as unknown as AuthedRequest;

  // Unconfigured secret MUST fail closed (never ok: true)
  const unconfigured = verifyAggregatorInboundAuth(makeReq({}), '{}', null);
  assert.equal(unconfigured.ok, false);
  assert.equal(unconfigured.reason, 'WEBHOOK_SECRET_NOT_CONFIGURED');

  // Build valid HS512 JWT (Foodpanda Delivery Hero protocol)
  const secret = 'fp_whsec_super_secret_key_2026';
  const hdr = Buffer.from(JSON.stringify({ alg: 'HS512', typ: 'JWT' })).toString('base64url');
  const pay = Buffer.from(JSON.stringify({ sub: 'fp-vendor-01', exp: Math.floor(Date.now() / 1000) + 300 })).toString('base64url');
  const sig = crypto.createHmac('sha512', secret).update(`${hdr}.${pay}`).digest('base64url');
  const validJwt = `${hdr}.${pay}.${sig}`;

  assert.equal(verifyHs512Jwt(validJwt, secret).valid, true);
  assert.equal(verifyHs512Jwt(`${hdr}.${pay}.tampered`, secret).valid, false);

  const jwtCheck = verifyAggregatorInboundAuth(makeReq({ authorization: `Bearer ${validJwt}` }), '{}', secret);
  assert.equal(jwtCheck.ok, true);
  assert.equal(jwtCheck.verified, true);

  // Kitchen PIN session cannot bypass aggregator dispatch auth
  const kitchenReq = makeReq({}, {
    id: 'k1',
    name: 'Chef',
    role: 'KITCHEN',
    authMode: 'PIN',
    tenantId: 'rektrs',
    iat: 1,
    exp: 9999999999,
  });
  assert.equal(verifyAggregatorInboundAuth(kitchenReq, '{}', secret).ok, false);
});

test('Phase 1 P0: Hardened CSRF guard (missing Origin/Referer + cross-subdomain), SSRF IPv6 metadata, Dual-Actor & Read-Only Guards', async () => {
  // Missing Origin & Referer on cookie-authenticated POST must be blocked (403)
  let status = 200;
  let nextCalled = false;
  csrfOriginGuard(
    {
      method: 'POST',
      path: '/api/v1/orders',
      headers: { host: 'app.zillbill.com', cookie: 'zillbill_session=abc123' },
    } as unknown as express.Request,
    {
      status: (code: number) => {
        status = code;
        return { json: () => {} };
      },
    } as unknown as express.Response,
    () => {
      nextCalled = true;
    }
  );
  assert.equal(status, 403);
  assert.equal(nextCalled, false);

  // Cross-subdomain tenant -> app.zillbill.com must be blocked (403)
  status = 200;
  csrfOriginGuard(
    {
      method: 'POST',
      path: '/api/v1/admin/invoices/inv-1/mark-paid',
      headers: {
        host: 'app.zillbill.com',
        origin: 'https://evil-tenant.zillbill.com',
        cookie: 'zillbill_session=abc123',
      },
    } as unknown as express.Request,
    {
      status: (code: number) => {
        status = code;
        return { json: () => {} };
      },
    } as unknown as express.Response,
    () => {
      nextCalled = true;
    }
  );
  assert.equal(status, 403);

  // SSRF blocks IPv4-mapped IPv6 metadata & metadata.google.internal
  assert.equal(isPrivateOrReservedIp('::ffff:169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
  assert.equal((await validateOutboundHttpUrl('http://metadata.google.internal/computeMetadata/v1/', { skipDnsLookup: true })).ok, false);

  // Dual-actor audit helper & Read-Only session guards
  const dual = buildDualActorAuditMeta({
    requester: { id: 'c1', name: 'Ali Cashier', role: 'CASHIER' },
    approver: { id: 'm1', name: 'Zain Manager', role: 'MANAGER' },
    overrideType: 'ORDER_VOID',
  });
  assert.equal(dual.requestedByName, 'Ali Cashier');
  assert.equal(dual.approvedByName, 'Zain Manager');
  assert.equal(isAccountantReadOnlyBlocked('ACCOUNTANT', 'POST', '/api/v1/orders'), true);
  assert.equal(isAccountantReadOnlyBlocked('ACCOUNTANT', 'GET', '/api/v1/exports/journals'), false);
  assert.equal(isSupportReadOnlyBlocked(true, 'POST', '/api/v1/orders'), true);
  assert.equal(isSupportReadOnlyBlocked(true, 'GET', '/api/v1/session/context'), false);

  // Unified session token carries deviceSessionId & read-only flags
  const tok = signSessionToken({
    id: 'sup-1',
    name: 'Support View',
    role: 'OWNER',
    authMode: 'SUPPORT_VIEW',
    tenantId: 'rektrs',
    deviceSessionId: 'ds_test_1',
    isSupportReadOnly: true,
    supportReason: 'Ticket #401',
  });
  const decoded = verifySignedSessionToken(tok);
  assert.equal(decoded?.isSupportReadOnly, true);
  assert.equal(decoded?.deviceSessionId, 'ds_test_1');
  assert.equal(verifyStaffPin('567890', hashStaffPin('567890')), true);
});
