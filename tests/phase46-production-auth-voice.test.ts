import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  findStaffByPasswordLogin,
  getTenantAuthPolicyState,
  setStaffPasswordCredential,
  updateTenantAuthPolicy,
} from '../server/services/tenant-auth-policy.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 46 Unit: Dual-Mode Auth Policy Guard, Scrypt Password Hashing & Duplicate Username 409', () => {
  const db = createInitialDatabase();
  const tid = `unit-p46-${Date.now()}`;
  const st1 = db.staff[0]!;
  const st2 = db.staff[1]!;

  // Cannot disable both PIN and Password simultaneously
  const bothOff = updateTenantAuthPolicy(tid, { pinLoginEnabled: false, passwordLoginEnabled: false });
  assert.equal(bothOff.ok, false);
  if (!bothOff.ok) {
    assert.equal(bothOff.status, 400);
    assert.equal(bothOff.code, 'AT_LEAST_ONE_AUTH_METHOD_REQUIRED');
  }

  // Assign credentials
  const set1 = setStaffPasswordCredential(tid, db, st1.id, {
    username: 'ali.cashier',
    password: 'StrongPassword#46',
  });
  assert.equal(set1.ok, true);

  // Duplicate username blocked with 409
  const dup = setStaffPasswordCredential(tid, db, st2.id, {
    username: 'ali.cashier',
    password: 'AnotherPassword#46',
  });
  assert.equal(dup.ok, false);
  if (!dup.ok) {
    assert.equal(dup.status, 409);
    assert.equal(dup.code, 'USERNAME_TAKEN');
  }

  // Verify scrypt login
  const matched = findStaffByPasswordLogin(tid, db, 'ali.cashier', 'StrongPassword#46');
  assert.ok(matched);
  assert.equal(matched.id, st1.id);

  const wrong = findStaffByPasswordLogin(tid, db, 'ali.cashier', 'WrongPass');
  assert.equal(wrong, null);

  const state = getTenantAuthPolicyState(tid);
  assert.equal(state.policy.pinLoginEnabled, true);
});

test('Phase 46 Live HTTP E2E: Branch Policy, Staff Password Login & PIN/Password ON/OFF Isolation', async () => {
  const port = 44546;
  const secret = 'phase46-test-signing-secret-32chars!!';
  const base = `http://127.0.0.1:${port}`;

  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'test',
      SESSION_SIGNING_SECRET: secret,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    let ready = false;
    for (let i = 0; i < 60; i++) {
      try {
        const h = await fetch(`${base}/api/health`);
        if (h.ok) {
          ready = true;
          break;
        }
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(ready, true, 'Server must boot cleanly for Phase 46 E2E');

    // 1. Public policy + branch dropdown endpoint
    const polRes = await fetch(`${base}/api/v1/auth/policy`);
    assert.equal(polRes.status, 200);
    const polBody = (await polRes.json()) as {
      ok: boolean;
      policy: { pinLoginEnabled: boolean; passwordLoginEnabled: boolean };
      branches: Array<{ id: string; branchName: string }>;
    };
    assert.equal(polBody.ok, true);
    assert.ok(polBody.branches.length >= 1);

    const cookie = signZillBillCookie(
      {
        uid: 'owner-phase46',
        email: 'owner@zillbill.pk',
        name: 'Branch Owner',
        role: 'OWNER',
        tenantId: 'rektrs-flagship',
        iat: Date.now(),
        exp: Date.now() + 3600_000,
      },
      secret
    );
    const adminHeaders = {
      'Content-Type': 'application/json',
      Cookie: cookie,
      Origin: base,
    };

    // 2. Get staff list via /api/v1/context or set credential on seeded cashier 'st-cashier-1'
    const ctxRes = await fetch(`${base}/api/v1/staff-training-sop/overview`, { headers: adminHeaders });
    const ctxJson = (await ctxRes.json()) as { staffList: Array<{ id: string; role: string }> };
    const cashier = ctxJson.staffList.find((s) => s.role === 'CASHIER') || ctxJson.staffList[0]!;

    const credRes = await fetch(`${base}/api/v1/staff/${cashier.id}/credentials`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ username: 'cashier.prod', password: 'ProdPass#2026' }),
    });
    assert.equal(credRes.status, 200);

    // 3. Staff Password Login succeeds
    const loginRes = await fetch(`${base}/api/v1/auth/staff-password-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({
        username: 'cashier.prod',
        password: 'ProdPass#2026',
        branchId: polBody.branches[0]!.id,
      }),
    });
    assert.equal(loginRes.status, 200);
    const loginJson = (await loginRes.json()) as { user: { id: string }; sessionToken: string };
    assert.equal(loginJson.user.id, cashier.id);
    assert.ok(loginJson.sessionToken);

    // 4. Turn Password Login OFF -> 403 PASSWORD_LOGIN_DISABLED
    const offPwdRes = await fetch(`${base}/api/v1/auth/policy`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ pinLoginEnabled: true, passwordLoginEnabled: false }),
    });
    assert.equal(offPwdRes.status, 200);

    const blockedPwd = await fetch(`${base}/api/v1/auth/staff-password-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ username: 'cashier.prod', password: 'ProdPass#2026' }),
    });
    assert.equal(blockedPwd.status, 403);

    // 5. Turn PIN OFF and Password ON -> PIN blocked with 403, Password allowed
    const pinOffRes = await fetch(`${base}/api/v1/auth/policy`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ pinLoginEnabled: false, passwordLoginEnabled: true }),
    });
    assert.equal(pinOffRes.status, 200);

    const blockedPin = await fetch(`${base}/api/v1/auth/pin-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ pin: '1111' }),
    });
    assert.equal(blockedPin.status, 403);

    // 6. Trying to turn BOTH OFF -> 400
    const bothOffRes = await fetch(`${base}/api/v1/auth/policy`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ pinLoginEnabled: false, passwordLoginEnabled: false }),
    });
    assert.equal(bothOffRes.status, 400);

    // Restore both ON
    await fetch(`${base}/api/v1/auth/policy`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ pinLoginEnabled: true, passwordLoginEnabled: true }),
    });
  } finally {
    child.kill('SIGTERM');
  }
});
