import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  buildLicenseVaultOverview,
  getTenantLicenseVaultState,
  renewComplianceLicense,
  toggleInspectionChecklistItem,
  upsertComplianceLicense,
} from '../server/services/license-compliance-vault.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 48 Unit: License Expiry Classification, Balanced Renewal GL (6100/1010) & Readiness Score', () => {
  const db = createInitialDatabase();
  const state = getTenantLicenseVaultState(`unit-p48-${Date.now()}`, db);

  const initialOv = buildLicenseVaultOverview(state, db);
  assert.ok(initialOv.kpis.expiredCount >= 1);
  assert.ok(initialOv.kpis.expiringSoonCount >= 1);

  const expiredLic = initialOv.licenses.find((l) => l.status === 'EXPIRED')!;
  const renewed = renewComplianceLicense(state, db, expiredLic.id, {
    newExpiryDate: '2027-12-31',
    renewalFeePaisa: 1_800_000,
    paymentRef: 'CHQ-MCL-2026',
  });
  assert.equal(renewed.ok, true);
  if (!renewed.ok) return;

  const jrn = db.journals.find((j) => j.id === renewed.journalId);
  assert.ok(jrn);
  assert.equal(jrn.balanced, true);
  assert.equal(jrn.lines[0]!.debitPaisa, 1_800_000);
  assert.equal(jrn.lines[1]!.creditPaisa, 1_800_000);

  const added = upsertComplianceLicense(state, db, {
    authority: 'BOILER_GAS',
    licenseTitle: 'Industrial Gas Safety Certificate',
    licenseNumber: 'SNGPL-2026-991',
    expiryDate: '2027-06-30',
    renewalFeePaisa: 900_000,
  });
  assert.equal(added.ok, true);

  toggleInspectionChecklistItem(state, 'chk-4', true);
  const afterOv = buildLicenseVaultOverview(state, db);
  assert.ok(afterOv.kpis.inspectionReadinessPct > initialOv.kpis.inspectionReadinessPct);
});

test('Phase 48 Live HTTP E2E: License Vault, Renewal GL, Checklist & Modular ON/OFF Isolation', async () => {
  const port = 44548;
  const secret = 'phase48-test-signing-secret-32chars!!';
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
    assert.equal(ready, true, 'Server must boot cleanly for Phase 48 E2E');

    const unauth = await fetch(`${base}/api/v1/license-compliance/overview`);
    assert.equal(unauth.status, 401);

    const cookie = signZillBillCookie(
      {
        uid: 'owner-phase48',
        email: 'owner@zillbill.pk',
        name: 'Branch Owner',
        role: 'OWNER',
        tenantId: 'rektrs-flagship',
        iat: Date.now(),
        exp: Date.now() + 3600_000,
      },
      secret
    );
    const headers = {
      'Content-Type': 'application/json',
      Cookie: cookie,
      Origin: base,
    };

    const ovRes = await fetch(`${base}/api/v1/license-compliance/overview`, { headers });
    assert.equal(ovRes.status, 200);
    const ovBody = (await ovRes.json()) as { licenses: Array<{ id: string }> };
    assert.ok(ovBody.licenses.length >= 3);

    const renewRes = await fetch(
      `${base}/api/v1/license-compliance/licenses/${ovBody.licenses[0]!.id}/renew`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ newExpiryDate: '2027-12-31', renewalFeePaisa: 2_500_000 }),
      }
    );
    assert.equal(renewRes.status, 200);
    const renewBody = (await renewRes.json()) as { journalId: string };
    assert.ok(renewBody.journalId.startsWith('jrn-lic-'));

    // Phase 39 Modular ON/OFF Isolation
    const disableRes = await fetch(
      `${base}/api/v1/feature-modules/features/LICENSE_COMPLIANCE_VAULT/toggle`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ enabled: false }),
      }
    );
    assert.equal(disableRes.status, 200);

    const blockedRes = await fetch(`${base}/api/v1/license-compliance/overview`, { headers });
    assert.equal(blockedRes.status, 403);

    const enableRes = await fetch(
      `${base}/api/v1/feature-modules/features/LICENSE_COMPLIANCE_VAULT/toggle`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ enabled: true }),
      }
    );
    assert.equal(enableRes.status, 200);

    const restoredRes = await fetch(`${base}/api/v1/license-compliance/overview`, { headers });
    assert.equal(restoredRes.status, 200);
  } finally {
    child.kill('SIGTERM');
  }
});
