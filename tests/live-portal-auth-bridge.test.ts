import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import { spawn } from 'child_process';

const TEST_SIGNING_SECRET = 'test-unified-session-secret-0123456789abcdef';

function makeZbCookie(payload: { email: string; name: string; master_admin: boolean; exp?: number }): string {
  const full = {
    ...payload,
    exp: payload.exp ?? Math.floor(Date.now() / 1000) + 3600,
  };
  const body = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', TEST_SIGNING_SECRET).update(body).digest('base64url');
  return `zillbill_session=${body}.${sig}`;
}

test('Live HTTP E2E: zillbill_session cookie bridges Super Admin, Tenant Portal, Security/2FA, SLA, Fiscal & Payments cleanly', async () => {
  const port = 3810 + Math.floor(Math.random() * 150);
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      SESSION_SIGNING_SECRET: TEST_SIGNING_SECRET,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    let healthy = false;
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch(`${base}/api/health`);
        if (res.ok) {
          healthy = true;
          break;
        }
      } catch {
        // waiting for server bind
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    assert.equal(healthy, true, 'Express server must boot cleanly on /api/health');

    const adminCookie = makeZbCookie({ email: 'rektrs.ksa@gmail.com', name: 'Master Admin', master_admin: true });
    const ownerCookie = makeZbCookie({ email: 'owner@biryani.pk', name: 'Branch Owner', master_admin: false });

    // 1. Public endpoints must work WITHOUT any cookie (never 401)
    const pubPricing = await fetch(`${base}/api/v1/super-admin/pricing/public`);
    assert.equal(pubPricing.status, 200, 'Public pricing must return 200 without auth');

    const forgotRes = await fetch(`${base}/api/v1/security-push/forgot-password/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@biryani.pk' }),
    });
    assert.equal(forgotRes.status, 200, 'Forgot password OTP request must return 200 without auth');

    // 2. Protected endpoint WITHOUT cookie must still fail closed with 401
    const unauthSmtp = await fetch(`${base}/api/v1/super-admin/smtp`);
    assert.equal(unauthSmtp.status, 401, 'Protected endpoint without cookie must return 401');

    // 3. Super Admin with ONLY zillbill_session cookie must succeed (200) across all Super Admin + SLA + Payments + Fiscal endpoints
    const adminEndpoints = [
      '/api/v1/super-admin/smtp',
      '/api/v1/super-admin/email-templates',
      '/api/v1/super-admin/crm/leads',
      '/api/v1/sla-ops/summary',
      '/api/v1/security-push/notifications?audience=SUPER_ADMIN',
      '/api/v1/payments/config',
      '/api/v1/fiscal-compliance/config',
    ];
    for (const ep of adminEndpoints) {
      const r = await fetch(`${base}${ep}`, { headers: { Cookie: adminCookie } });
      assert.equal(r.status, 200, `Super Admin with zillbill_session must get 200 on ${ep} (got ${r.status})`);
    }

    // 4. Tenant Owner with ONLY zillbill_session cookie must succeed (200) across Tenant Portal, 2FA, Push, Fiscal & Payments
    const ownerEndpoints = [
      '/api/v1/tenant-portal/domains',
      '/api/v1/tenant-portal/api-keys',
      '/api/v1/security-push/2fa/status?email=owner@biryani.pk',
      '/api/v1/security-push/notifications?audience=TENANT',
      '/api/v1/fiscal-compliance/config',
      '/api/v1/payments/config',
    ];
    for (const ep of ownerEndpoints) {
      const r = await fetch(`${base}${ep}`, { headers: { Cookie: ownerCookie } });
      assert.equal(r.status, 200, `Tenant Owner with zillbill_session must get 200 on ${ep} (got ${r.status})`);
    }

    // 5. Verify SLA telemetry middleware actually captured traffic (> 0 requests)
    const slaRes = await fetch(`${base}/api/v1/sla-ops/summary`, { headers: { Cookie: adminCookie } });
    const slaJson = (await slaRes.json()) as { metrics?: { totalRequests?: number } };
    assert.ok(
      (slaJson.metrics?.totalRequests || 0) >= 5,
      `SLA middleware must capture live requests (got ${slaJson.metrics?.totalRequests})`
    );
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
  }
});
