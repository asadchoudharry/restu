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
    for (let i = 0; i < 160; i++) {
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
    // 5b. Verify public plans & broadcasts endpoints + Super Admin /plans + KDS intercom ACK preserves context
    const pubPlansRes = await fetch(`${base}/api/v1/super-admin/plans/public`);
    assert.equal(pubPlansRes.status, 200, 'Public /plans/public must return 200');
    const pubBcRes = await fetch(`${base}/api/v1/super-admin/broadcasts/public`);
    assert.equal(pubBcRes.status, 200, 'Public /broadcasts/public must return 200');

    const adminPlansRes = await fetch(`${base}/api/v1/super-admin/plans`, { headers: { Cookie: adminCookie } });
    assert.equal(adminPlansRes.status, 200, 'Super Admin /plans must return 200');

    // KDS Intercom send + ACK must return valid context.currentUser (never wipe session!)
    const icCreate = await fetch(`${base}/api/v1/kds/intercom`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ fromStation: 'Expo', toStation: 'Grill', message: 'Check burger #4', priority: 'URGENT' }),
    });
    assert.equal(icCreate.status, 200, 'KDS intercom send must return 200');
    const icData = (await icCreate.json()) as { ping?: { id: string }; context?: { user?: { id: string } } };
    assert.ok(icData.ping?.id, 'Intercom create must return ping.id');
    assert.ok(icData.context?.user?.id, 'Intercom create must preserve context.currentUser');

    const icAck = await fetch(`${base}/api/v1/kds/intercom/${icData.ping!.id}/ack`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, Origin: base },
    });
    assert.equal(icAck.status, 200, 'KDS intercom ACK must return 200');
    const ackData = (await icAck.json()) as { ping?: { acknowledged: boolean }; context?: { user?: { id: string } } };
    assert.equal(ackData.ping?.acknowledged, true, 'Intercom ping must be marked acknowledged');
    assert.ok(ackData.context?.user?.id, 'KDS ACK must preserve context.currentUser (no login screen kick!)');

    // 5c. Regression: Both app-host & unified-host in src/zb-site/App.tsx must register all /admin/* routes
    const fsMod = await import('node:fs');
    const appTsx = fsMod.readFileSync('src/zb-site/App.tsx', 'utf8');
    for (const r of ['/admin/comms', '/admin/crm', '/admin/sla-reports', '/admin/plans']) {
      const cnt = appTsx.split(`path="${r}"`).length - 1;
      assert.equal(cnt, 2, `Route ${r} must exist in BOTH app-host and unified-host blocks in App.tsx (found ${cnt})`);
    }

    // 5d. Regression: Stale/invalid POS rektrs_session cookie alongside valid zillbill_session must NOT break /admin/plans
    const dualCookieRes = await fetch(`${base}/api/v1/super-admin/plans`, {
      headers: { Cookie: `rektrs_session=stale.invalid; ${adminCookie}` },
    });
    assert.equal(dualCookieRes.status, 200, 'Valid zillbill_session must win over stale POS cookie on /super-admin/plans');

    // 5e. Regression: Brand Kit logo saved via PUT /api/v1/business/profile syncs to BOTH businessProfile & enterpriseProfile
    const sampleLogo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const bpRes = await fetch(`${base}/api/v1/business/profile`, {
      method: 'PUT',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ businessName: 'Lahore Spice Grill', logoDataUrl: sampleLogo }),
    });
    assert.equal(bpRes.status, 200, 'PUT /api/v1/business/profile must return 200');
    const bpJson = (await bpRes.json()) as {
      context?: { businessProfile?: { logoDataUrl?: string }; enterpriseProfile?: { logoUrl?: string } };
    };
    assert.equal(bpJson.context?.businessProfile?.logoDataUrl, sampleLogo, 'businessProfile.logoDataUrl must persist');
    assert.equal(bpJson.context?.enterpriseProfile?.logoUrl, sampleLogo, 'enterpriseProfile.logoUrl must stay synced');

  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
  }
});
