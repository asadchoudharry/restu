import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  buildStaffTrainingSopOverview,
  getTenantStaffTrainingSopState,
  signOffSopChecklistRun,
  startSopChecklistRun,
  toggleSopChecklistItem,
  upsertStaffCertification,
} from '../server/services/staff-training-sop-engine.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 43 Unit: Staff Cert Expiry Classification, Critical SOP Sign-Off Gate & Duplicate 409 Guard', () => {
  const db = createInitialDatabase();
  const state = getTenantStaffTrainingSopState(`test-phase43-${Date.now()}`);
  const member = db.staff[0]!;

  // 1. Expired cert & expiring-soon cert classification
  const yesterday = new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const in10Days = new Date(Date.now() + 10 * 24 * 3600 * 1000).toISOString().slice(0, 10);

  upsertStaffCertification(state, db, {
    staffId: member.id,
    certType: 'FOOD_HANDLER_PFA',
    expiryDate: yesterday,
  });
  upsertStaffCertification(state, db, {
    staffId: member.id,
    certType: 'FIRE_SAFETY',
    expiryDate: in10Days,
  });

  const ov = buildStaffTrainingSopOverview(state, db);
  assert.equal(ov.kpis.expiredCertsCount, 1);
  assert.equal(ov.kpis.expiringSoonCount, 1);

  // 2. Start SOP run -> sign-off fails if critical items unchecked
  const runRes = startSopChecklistRun(state, db, {
    templateCode: 'OPENING_KITCHEN',
    assignedStaffId: member.id,
  });
  assert.equal(runRes.ok, true);
  if (!runRes.ok) return;

  const earlySign = signOffSopChecklistRun(state, runRes.run.id, 'Manager');
  assert.equal(earlySign.ok, false);
  if (!earlySign.ok) assert.equal(earlySign.code, 'CRITICAL_ITEMS_INCOMPLETE');

  // Check all critical items -> sign-off succeeds, duplicate blocked
  for (const it of runRes.run.items) {
    if (it.critical) toggleSopChecklistItem(state, runRes.run.id, it.id, true);
  }
  const okSign = signOffSopChecklistRun(state, runRes.run.id, 'Branch Owner');
  assert.equal(okSign.ok, true);

  const dupSign = signOffSopChecklistRun(state, runRes.run.id, 'Branch Owner');
  assert.equal(dupSign.ok, false);
  if (!dupSign.ok) assert.equal(dupSign.code, 'ALREADY_SIGNED_OFF');
});

test('Phase 43 Live HTTP E2E: Certifications, Critical SOP Sign-Off Gate, 409 Guard & Modular ON/OFF Isolation', async () => {
  const port = 9400 + Math.floor(Math.random() * 400);
  const secret = 'phase43-live-e2e-signing-secret-32chars!!';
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
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch(`${base}/api/health`);
        if (res.ok) {
          ready = true;
          break;
        }
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(ready, true, 'Server must boot cleanly for Phase 43 E2E');

    const unauth = await fetch(`${base}/api/v1/staff-training-sop/overview`);
    assert.equal(unauth.status, 401);

    const cookie = signZillBillCookie(
      {
        uid: 'owner-phase43',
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

    // 1. GET /overview
    const ov = await fetch(`${base}/api/v1/staff-training-sop/overview`, { headers });
    assert.equal(ov.status, 200);
    const ovJson = (await ov.json()) as { ok: boolean; staffList: Array<{ id: string }> };
    assert.ok(ovJson.staffList.length >= 1);
    const staffId = ovJson.staffList[0]!.id;

    // 2. PUT /certifications
    const cRes = await fetch(`${base}/api/v1/staff-training-sop/certifications`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        staffId,
        certType: 'HYGIENE_HACCP',
        expiryDate: '2027-06-30',
      }),
    });
    assert.equal(cRes.status, 200);

    // 3. POST /sop-runs -> sign-off blocked (400) until critical items checked -> 200 -> duplicate 409
    const rRes = await fetch(`${base}/api/v1/staff-training-sop/sop-runs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ templateCode: 'MID_SHIFT_HYGIENE', assignedStaffId: staffId }),
    });
    assert.equal(rRes.status, 201);
    const rJson = (await rRes.json()) as {
      ok: boolean;
      run: { id: string; items: Array<{ id: string; critical: boolean }> };
    };

    const failSign = await fetch(
      `${base}/api/v1/staff-training-sop/sop-runs/${rJson.run.id}/sign-off`,
      { method: 'PATCH', headers, body: JSON.stringify({ managerName: 'Owner' }) }
    );
    assert.equal(failSign.status, 400);

    for (const it of rJson.run.items) {
      if (it.critical) {
        const chk = await fetch(
          `${base}/api/v1/staff-training-sop/sop-runs/${rJson.run.id}/items/${it.id}`,
          { method: 'PATCH', headers, body: JSON.stringify({ checked: true }) }
        );
        assert.equal(chk.status, 200);
      }
    }

    const okSign = await fetch(
      `${base}/api/v1/staff-training-sop/sop-runs/${rJson.run.id}/sign-off`,
      { method: 'PATCH', headers, body: JSON.stringify({ managerName: 'Owner' }) }
    );
    assert.equal(okSign.status, 200);

    const dupSign = await fetch(
      `${base}/api/v1/staff-training-sop/sop-runs/${rJson.run.id}/sign-off`,
      { method: 'PATCH', headers, body: JSON.stringify({ managerName: 'Owner' }) }
    );
    assert.equal(dupSign.status, 409);

    // 4. Verify Phase 39 Modular ON/OFF Kill-Switch isolates STAFF_TRAINING_SOP cleanly
    const offRes = await fetch(
      `${base}/api/v1/feature-modules/features/STAFF_TRAINING_SOP/toggle`,
      { method: 'PATCH', headers, body: JSON.stringify({ enabled: false }) }
    );
    assert.equal(offRes.status, 200);

    const blocked = await fetch(`${base}/api/v1/staff-training-sop/overview`, { headers });
    assert.equal(blocked.status, 403);

    const onRes = await fetch(
      `${base}/api/v1/feature-modules/features/STAFF_TRAINING_SOP/toggle`,
      { method: 'PATCH', headers, body: JSON.stringify({ enabled: true }) }
    );
    assert.equal(onRes.status, 200);

    const restored = await fetch(`${base}/api/v1/staff-training-sop/overview`, { headers });
    assert.equal(restored.status, 200);
  } finally {
    child.kill('SIGTERM');
  }
});
