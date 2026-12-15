import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  buildWasteSustainabilityOverview,
  getTenantWasteSustainabilityState,
  logFoodWasteEvent,
  logSurplusRecovery,
  postWasteSpoilageGl,
  updateMonthlyWasteCap,
  verifySurplusRecovery,
} from '../server/services/waste-sustainability-engine.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 38 Unit: Food Waste Stock Deduction, Balanced Spoilage GL (5150/1200), Surplus Recovery & CO2e Tracker', () => {
  const db = createInitialDatabase();
  const state = getTenantWasteSustainabilityState(`test-phase38-${Date.now()}`);
  const ing = db.ingredients[0]!;
  const initialStock = ing.stockQty;

  // 1. Log waste event & verify stock deduction + CO2e calculation
  const wRes = logFoodWasteEvent(state, db, {
    ingredientId: ing.id,
    qty: 2,
    reasonCode: 'COLD_CHAIN_FAILURE',
    stationName: 'Walk-in Chiller',
    notes: 'Power dip overnight',
  });
  assert.equal(wRes.ok, true);
  if (!wRes.ok) return;
  assert.equal(ing.stockQty, Math.max(0, Math.round((initialStock - 2) * 1000) / 1000));
  assert.equal(wRes.record.totalLossPaisa, Math.round(2 * ing.avgCostPaisa));
  assert.ok(wRes.record.co2eKg > 0);

  // 2. Post balanced spoilage GL (Dr 5150 / Cr 1200) + duplicate guard
  const gl1 = postWasteSpoilageGl(state, db, wRes.record.id);
  assert.equal(gl1.ok, true);
  if (gl1.ok) {
    const jrn = db.journals[0]!;
    assert.equal(jrn.id, gl1.journalId);
    assert.equal(jrn.lines[0]!.accountCode, '5150');
    assert.equal(jrn.lines[1]!.accountCode, '1200');
    assert.equal(jrn.lines[0]!.debitPaisa, wRes.record.totalLossPaisa);
    assert.equal(jrn.lines[1]!.creditPaisa, wRes.record.totalLossPaisa);
  }
  const gl2 = postWasteSpoilageGl(state, db, wRes.record.id);
  assert.equal(gl2.ok, false);
  if (!gl2.ok) assert.equal(gl2.code, 'ALREADY_POSTED');

  // 3. Log surplus recovery + verify handover + duplicate guard
  const rec = logSurplusRecovery(state, {
    destinationType: 'CHARITY_DONATION',
    partnerOrRecipient: 'Edhi Foundation Kitchen',
    itemSummary: '20 Biryani Boxes',
    portionsCount: 20,
    estimatedWeightKg: 8,
    recoveredValuePaisa: 600_000,
  });
  assert.equal(rec.ok, true);
  if (!rec.ok) return;
  assert.equal(rec.recovery.co2eAvoidedKg, 22.4);

  const ver1 = verifySurplusRecovery(state, rec.recovery.id);
  assert.equal(ver1.ok, true);
  const ver2 = verifySurplusRecovery(state, rec.recovery.id);
  assert.equal(ver2.ok, false);
  if (!ver2.ok) assert.equal(ver2.code, 'ALREADY_VERIFIED');

  // 4. Update monthly cap & check overview KPIs
  const cap = updateMonthlyWasteCap(state, 5_000_000);
  assert.equal(cap.ok, true);
  const ov = buildWasteSustainabilityOverview(state, db);
  assert.equal(ov.kpis.totalPortionsSaved, 20);
  assert.equal(ov.kpis.monthlyWasteCapPaisa, 5_000_000);
  assert.ok(ov.kpis.wasteDiversionRatePct > 0);
});

test('Phase 38 Live HTTP E2E: Fail-Closed Auth, Waste Log + GL 409 Guard, Recovery Verify 409 Guard & Target Cap', async () => {
  const port = 9400 + Math.floor(Math.random() * 400);
  const secret = 'phase38-live-e2e-signing-secret-32chars!!';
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
    assert.equal(ready, true, 'Server must boot cleanly for Phase 38 E2E');

    const unauth = await fetch(`${base}/api/v1/waste-sustainability/overview`);
    assert.equal(unauth.status, 401);

    const cookie = signZillBillCookie(
      {
        uid: 'owner-phase38',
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
    const ovRes = await fetch(`${base}/api/v1/waste-sustainability/overview`, { headers });
    assert.equal(ovRes.status, 200);
    const ovJson = (await ovRes.json()) as {
      ok: boolean;
      ingredients: Array<{ id: string }>;
    };
    assert.equal(ovJson.ok, true);
    assert.ok(ovJson.ingredients.length >= 1);

    // 2. POST /waste + PATCH /waste/:id/post-gl (+ 409 duplicate guard)
    const wRes = await fetch(`${base}/api/v1/waste-sustainability/waste`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ingredientId: ovJson.ingredients[0]!.id,
        qty: 1.5,
        reasonCode: 'PREP_TRIM',
        stationName: 'Butchery',
      }),
    });
    assert.equal(wRes.status, 201);
    const wJson = (await wRes.json()) as { ok: boolean; record: { id: string } };

    const gl1 = await fetch(`${base}/api/v1/waste-sustainability/waste/${wJson.record.id}/post-gl`, {
      method: 'PATCH',
      headers,
    });
    assert.equal(gl1.status, 200);

    const gl2 = await fetch(`${base}/api/v1/waste-sustainability/waste/${wJson.record.id}/post-gl`, {
      method: 'PATCH',
      headers,
    });
    assert.equal(gl2.status, 409);

    // 3. POST /recoveries + PATCH /recoveries/:id/verify (+ 409 duplicate guard)
    const recRes = await fetch(`${base}/api/v1/waste-sustainability/recoveries`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        destinationType: 'STAFF_MEAL',
        partnerOrRecipient: 'Evening Shift Crew',
        itemSummary: 'Surplus Karahi & Roti',
        portionsCount: 15,
        estimatedWeightKg: 6,
        recoveredValuePaisa: 450_000,
      }),
    });
    assert.equal(recRes.status, 201);
    const recJson = (await recRes.json()) as { ok: boolean; recovery: { id: string } };

    const ver1 = await fetch(
      `${base}/api/v1/waste-sustainability/recoveries/${recJson.recovery.id}/verify`,
      { method: 'PATCH', headers }
    );
    assert.equal(ver1.status, 200);

    const ver2 = await fetch(
      `${base}/api/v1/waste-sustainability/recoveries/${recJson.recovery.id}/verify`,
      { method: 'PATCH', headers }
    );
    assert.equal(ver2.status, 409);

    // 4. PUT /target
    const capRes = await fetch(`${base}/api/v1/waste-sustainability/target`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ monthlyWasteCapPaisa: 6_000_000 }),
    });
    assert.equal(capRes.status, 200);
  } finally {
    child.kill('SIGTERM');
  }
});
