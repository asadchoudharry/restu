import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  createPrepBatchLabel,
  discardPrepBatch,
  getTenantHaccpState,
  logEquipmentTemperature,
  recordTemperatureCorrectiveAction,
  submitHygieneChecklist,
  upsertAllergenNutrition,
} from '../server/services/haccp-food-safety-engine.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 27 Unit: HACCP Breach Detection & Corrective Action, Prep Shelf-Life, Hygiene Score & Allergen Matrix', () => {
  const db = createInitialDatabase();
  const state = getTenantHaccpState(`test-phase27-${Date.now()}`);

  // 1. Chiller breach (9.5°C > 4°C safe max) -> BREACH_OPEN -> CORRECTED
  const t1 = logEquipmentTemperature(state, {
    equipmentName: 'Walk-in Chiller #1',
    zone: 'CHILLER',
    tempC: 9.5,
    loggedBy: 'Chef Tariq',
  });
  assert.equal(t1.ok, true);
  if (!t1.ok) return;
  assert.equal(t1.log.isCompliant, false);
  assert.equal(t1.log.status, 'BREACH_OPEN');

  const corr = recordTemperatureCorrectiveAction(state, t1.log.id, 'Moved dairy to Chiller #2 and called HVAC tech', 'Manager');
  assert.equal(corr.ok, true);
  if (corr.ok) assert.equal(corr.log.status, 'CORRECTED');

  // 2. Prep batch shelf life + discard
  const b = createPrepBatchLabel(state, {
    itemName: 'Tikka Marinade',
    prepStation: 'BBQ Station',
    shelfLifeHours: 24,
    preparedBy: 'Chef',
  });
  assert.equal(b.ok, true);
  if (!b.ok) return;
  assert.equal(b.batch.status, 'ACTIVE');

  const disc = discardPrepBatch(state, b.batch.id, 'End of shelf life');
  assert.equal(disc.ok, true);
  if (disc.ok) assert.equal(disc.batch.status, 'DISCARDED');

  // 3. Hygiene checklist scoring (5/6 = 83% -> FAIL, 6/6 = 100% -> PASS)
  const chkFail = submitHygieneChecklist(state, {
    shiftType: 'OPENING',
    items: [
      { code: 'A', label: 'A', passed: true },
      { code: 'B', label: 'B', passed: true },
      { code: 'C', label: 'C', passed: false },
    ],
    inspectorName: 'Supervisor',
  });
  assert.equal(chkFail.ok, true);
  if (chkFail.ok) assert.equal(chkFail.checklist.passed, false);

  // 4. Allergen & calorie matrix
  const item = db.catalog[0]!;
  const nut = upsertAllergenNutrition(state, db, item.id, {
    allergens: ['DAIRY', 'GLUTEN'],
    caloriesKcal: 640,
    proteinG: 36,
    carbsG: 50,
    fatG: 22,
    halalCertified: true,
    spiceLevel: 'HOT',
  });
  assert.equal(nut.ok, true);
  if (nut.ok) {
    assert.equal(nut.entry.caloriesKcal, 640);
    assert.deepEqual(nut.entry.allergens, ['DAIRY', 'GLUTEN']);
  }
});

test('Phase 27 Live HTTP E2E: Fail-Closed Auth, HACCP Temp Breach/Correction, Prep Batch, Hygiene & Allergen Matrix', async () => {
  const port = 5800 + Math.floor(Math.random() * 400);
  const secret = 'phase27-live-e2e-signing-secret-32chars!!';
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
        const r = await fetch(`${base}/api/health`);
        if (r.ok) {
          ready = true;
          break;
        }
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.ok(ready, 'Express server must boot cleanly for Phase 27 E2E');

    const unauth = await fetch(`${base}/api/v1/haccp-safety/overview`);
    assert.equal(unauth.status, 401, 'Unauthenticated /haccp-safety/overview must return 401');

    const ownerCookie = signZillBillCookie(
      {
        uid: 'owner-e2e-27',
        email: 'owner@restaurant.pk',
        name: 'QA Owner',
        master_admin: false,
        exp: Date.now() + 3600_000,
      },
      secret
    );

    const ctxRes = await fetch(`${base}/api/v1/session/context`, { headers: { Cookie: ownerCookie } });
    const ctxJson = (await ctxRes.json()) as { catalog: Array<{ id: string }> };
    const menuItemId = ctxJson.catalog[0]?.id;
    assert.ok(menuItemId);

    // 1. Log temperature breach & correct it
    const tRes = await fetch(`${base}/api/v1/haccp-safety/temperature-logs`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ equipmentName: 'Freezer #1', zone: 'FREEZER', tempC: -10 }),
    });
    assert.equal(tRes.status, 201);
    const tJson = (await tRes.json()) as { log: { id: string; status: string } };
    assert.equal(tJson.log.status, 'BREACH_OPEN');

    const cRes = await fetch(`${base}/api/v1/haccp-safety/temperature-logs/${tJson.log.id}/correct`, {
      method: 'PATCH',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ correctiveAction: 'Reset compressor and verified -20C' }),
    });
    assert.equal(cRes.status, 200);

    // 2. Create & discard prep batch
    const bRes = await fetch(`${base}/api/v1/haccp-safety/prep-batches`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ itemName: 'Mint Chutney', shelfLifeHours: 12 }),
    });
    assert.equal(bRes.status, 201);
    const bJson = (await bRes.json()) as { batch: { id: string } };

    const dRes = await fetch(`${base}/api/v1/haccp-safety/prep-batches/${bJson.batch.id}/discard`, {
      method: 'PATCH',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ reason: 'End of day disposal' }),
    });
    assert.equal(dRes.status, 200);

    // 3. Submit hygiene checklist
    const hRes = await fetch(`${base}/api/v1/haccp-safety/hygiene-checklists`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({
        shiftType: 'OPENING',
        items: [{ code: 'HANDWASH', label: 'Soap stocked', passed: true }],
      }),
    });
    assert.equal(hRes.status, 201);

    // 4. Save allergen/calorie matrix
    const nRes = await fetch(`${base}/api/v1/haccp-safety/allergen-matrix/${menuItemId}`, {
      method: 'PUT',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ allergens: ['NUTS', 'DAIRY'], caloriesKcal: 550, proteinG: 28, carbsG: 44, fatG: 19 }),
    });
    assert.equal(nRes.status, 200);

    // 5. Verify overview
    const ovRes = await fetch(`${base}/api/v1/haccp-safety/overview`, { headers: { Cookie: ownerCookie } });
    assert.equal(ovRes.status, 200);
    const ovJson = (await ovRes.json()) as { stats: { openBreachesCount: number; taggedNutritionCount: number } };
    assert.equal(ovJson.stats.openBreachesCount, 0);
    assert.equal(ovJson.stats.taggedNutritionCount, 1);
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
  }
});
