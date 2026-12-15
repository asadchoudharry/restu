import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { buildTenantBackupEnvelope, verifyTenantBackupEnvelope } from '../server/services/enterprise-suite.ts';

function signZbCookie(payload: object, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

async function waitForHealth(base: string, timeoutMs = 15000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${base}/api/health`);
      if (r.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Server at ${base} did not become healthy in ${timeoutMs}ms`);
}

test('Phase 1 P0-03 Unit: Backup envelope includes HMAC signature and blocks cross-tenant restore & tampering', () => {
  const env = buildTenantBackupEnvelope({
    tenantId: 'tenant-alpha',
    branchName: 'Alpha Main',
    snapshot: { catalog: [{ id: 'm1', name: 'Karahi' }], orders: [] },
  });
  assert.ok(env.signatureHmac && env.signatureHmac.length === 64, 'HMAC signature must be present');

  const okRes = verifyTenantBackupEnvelope(env, 'tenant-alpha');
  assert.equal(okRes.ok, true);

  const crossRes = verifyTenantBackupEnvelope(env, 'tenant-beta');
  assert.equal(crossRes.ok, false);
  if (!crossRes.ok) assert.equal(crossRes.error, 'CROSS_TENANT_BACKUP_FORBIDDEN');

  const badHmac = verifyTenantBackupEnvelope({ ...env, signatureHmac: '0'.repeat(64) }, 'tenant-alpha');
  assert.equal(badHmac.ok, false);
  if (!badHmac.ok) assert.equal(badHmac.error, 'INVALID_BACKUP_SIGNATURE');
});

test('Phase 1 P0 Live HTTP E2E: Default-deny auth, staff takeover, tenant-portal, backup, P&L, self-reg master_admin, Zill Bill tenant binding & demo enter-owner all fail closed', async () => {
  const port = 44550;
  const secret = 'phase50-p0-security-signing-secret-32chars!!';
  const base = `http://127.0.0.1:${port}`;

  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'test',
      ALLOW_DEMO_SEEDS: 'false',
      SESSION_SIGNING_SECRET: secret,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await waitForHealth(base);

    // P0-01: Anonymous staff creation fails closed (401)
    const staffRes = await fetch(`${base}/api/v1/staff/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-rektrs-tenant': 'rektrs' },
      body: JSON.stringify({ name: 'Attacker', role: 'OWNER', pin: '9999', baseSalaryPaisa: 0 }),
    });
    assert.equal(staffRes.status, 401, 'Anonymous POST /api/v1/staff/save must return 401');

    // P0-02: Anonymous tenant-portal domains & API keys fail closed (401)
    const domRes = await fetch(`${base}/api/v1/tenant-portal/domains`);
    assert.equal(domRes.status, 401, 'Anonymous GET /api/v1/tenant-portal/domains must return 401');

    const keysRes = await fetch(`${base}/api/v1/tenant-portal/api-keys`);
    assert.equal(keysRes.status, 401, 'Anonymous GET /api/v1/tenant-portal/api-keys must return 401');

    // P0-03: Anonymous backup export fails closed (401)
    const bakRes = await fetch(`${base}/api/v1/enterprise/backup/export`);
    assert.equal(bakRes.status, 401, 'Anonymous GET /api/v1/enterprise/backup/export must return 401');

    // P0-04: Anonymous & non-PLATFORM_ADMIN consolidated P&L fail closed (401 / 403)
    const pnlAnon = await fetch(`${base}/api/v1/analytics/consolidated-pnl`);
    assert.equal(pnlAnon.status, 401, 'Anonymous GET /api/v1/analytics/consolidated-pnl must return 401');

    const ownerCookie = signZbCookie(
      { email: 'owner-alpha@example.com', name: 'Alpha Owner', master_admin: false, tenant_slug: 'tenant-alpha', exp: Date.now() + 3600_000 },
      secret
    );
    const pnlOwner = await fetch(`${base}/api/v1/analytics/consolidated-pnl`, {
      headers: { Cookie: `zillbill_session=${ownerCookie}` },
    });
    assert.equal(pnlOwner.status, 403, 'Tenant OWNER must get 403 on consolidated-pnl');

    // P0-05: Self-registration NEVER grants master_admin
    const uniqueEmail = `p0-test-${crypto.randomBytes(4).toString('hex')}@example.com`;
    const regRes = await fetch(`${base}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: uniqueEmail, password: 'StrongPassword@123', name: 'Test User' }),
    });
    assert.equal(regRes.status, 201);
    const regBody = (await regRes.json()) as { user: { master_admin: boolean } };
    assert.equal(regBody.user.master_admin, false, 'Self-registration must never grant master_admin');

    // P0-07: Forging rektrs_tenant=victim-tenant cookie on a non-master Zill Bill session is blocked with 403 CROSS_TENANT_FORBIDDEN
    const alphaCookie = signZbCookie(
      { email: 'owner-alpha@example.com', name: 'Alpha Owner', master_admin: false, tenant_slug: 'tenant-alpha', exp: Date.now() + 3600_000 },
      secret
    );
    const spoofRes = await fetch(`${base}/api/v1/tenant-portal/domains`, {
      headers: { Cookie: `zillbill_session=${alphaCookie}; rektrs_tenant=victim-tenant` },
    });
    assert.equal(spoofRes.status, 403, 'Forged rektrs_tenant cookie on signed Zill Bill session must return 403 CROSS_TENANT_FORBIDDEN');

    // P0-08: Unauthenticated enter-owner on rektrs fails closed (401)
    const enterRes = await fetch(`${base}/api/v1/tenant/rektrs/enter-owner`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ surface: 'pos' }),
    });
    assert.equal(enterRes.status, 401, 'Unauthenticated enter-owner on demo tenant must return 401');
  } finally {
    child.kill('SIGTERM');
  }
});
