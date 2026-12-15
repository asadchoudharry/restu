import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  acknowledgeStationAllergenAlert,
  buildKdsRecipeGuidesOverview,
  checkDishAllergenConflict,
  getTenantKdsRecipeGuideState,
  raiseStationAllergenAlert,
  upsertKdsRecipeGuide,
} from '../server/services/kds-recipe-guides-engine.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 45 Unit: KDS Recipe Versioning, Bilingual Allergen Conflict Scanner & Duplicate Ack 409 Guard', () => {
  const db = createInitialDatabase();
  const state = getTenantKdsRecipeGuideState(`unit-p45-${Date.now()}`);

  const created = upsertKdsRecipeGuide(state, {
    dishName: 'Peshawari Namkeen Tikka',
    station: 'GRILL',
    portionWeightGrams: 400,
    targetPrepSec: 540,
    platingSpec: 'Serve on sizzling platter with lemon wedges.',
    allergens: ['DAIRY'],
    dietaryFlags: ['HALAL', 'GLUTEN_FREE'],
    steps: [
      {
        instructionEn: 'Season lamb cuts with rock salt & grill 8 minutes.',
        instructionUr: 'گوشت پر نمک لگا کر 8 منٹ گرل کریں۔',
        targetSeconds: 480,
        criticalControlTempC: 74,
      },
    ],
  });
  assert.equal(created.ok, true);
  if (!created.ok) return;
  assert.equal(created.created, true);
  assert.equal(created.guide.version, 1);

  // Update bumps version
  const updated = upsertKdsRecipeGuide(state, {
    id: created.guide.id,
    dishName: 'Peshawari Namkeen Tikka',
    station: 'GRILL',
    portionWeightGrams: 420,
    targetPrepSec: 540,
    allergens: ['DAIRY', 'SESAME'],
    steps: [
      {
        instructionEn: 'Season lamb cuts with rock salt & grill 8 minutes.',
        instructionUr: 'گوشت پر نمک لگا کر 8 منٹ گرل کریں۔',
        targetSeconds: 480,
      },
    ],
  });
  assert.equal(updated.ok, true);
  if (!updated.ok) return;
  assert.equal(updated.guide.version, 2);

  // Allergen conflict detected
  const conflict = checkDishAllergenConflict(state, {
    guideId: created.guide.id,
    restrictedAllergens: ['SESAME', 'NUTS'],
  });
  assert.equal(conflict.ok, true);
  if (!conflict.ok) return;
  assert.equal(conflict.safeToServe, false);
  assert.deepEqual(conflict.conflictingAllergens, ['SESAME']);
  assert.ok(conflict.warningUr.includes('الرجن انتباہ'));

  // Raise & Acknowledge KDS alert
  const raised = raiseStationAllergenAlert(state, {
    orderRef: 'ORD-4588',
    tableLabel: 'Table T-11',
    station: 'GRILL',
    dishName: 'Peshawari Namkeen Tikka',
    allergen: 'SESAME',
    severity: 'CRITICAL',
  });
  assert.equal(raised.ok, true);
  if (!raised.ok) return;

  const ack1 = acknowledgeStationAllergenAlert(state, raised.alert.id, { chefName: 'Ustad Rasheed' });
  assert.equal(ack1.ok, true);

  // Duplicate ack -> 409
  const ack2 = acknowledgeStationAllergenAlert(state, raised.alert.id, { chefName: 'Other' });
  assert.equal(ack2.ok, false);
  if (!ack2.ok) assert.equal(ack2.status, 409);

  const ov = buildKdsRecipeGuidesOverview(state, db);
  assert.ok(ov.kpis.totalGuides >= 4);
  assert.equal(ov.kpis.bilingualCoveragePct, 100);
});

test('Phase 45 Live HTTP E2E: Recipe Guides, Allergen Check, Alert Ack 409 & Modular ON/OFF Isolation', async () => {
  const port = 44545;
  const secret = 'phase45-test-signing-secret-32chars!!';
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
    assert.equal(ready, true, 'Server must boot cleanly for Phase 45 E2E');

    const unauth = await fetch(`${base}/api/v1/kds-recipe-guides/overview`);
    assert.equal(unauth.status, 401);

    const cookie = signZillBillCookie(
      {
        uid: 'owner-phase45',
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

    // 1. Overview
    const ovRes = await fetch(`${base}/api/v1/kds-recipe-guides/overview`, { headers });
    assert.equal(ovRes.status, 200);
    const ovBody = (await ovRes.json()) as { ok: boolean; guides: Array<{ id: string }> };
    assert.equal(ovBody.ok, true);
    assert.ok(ovBody.guides.length >= 3);

    // 2. Allergen check on seeded Malai Boti (contains NUTS + DAIRY)
    const chkRes = await fetch(`${base}/api/v1/kds-recipe-guides/allergen-check`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ guideId: 'kds-guide-2', restrictedAllergens: ['NUTS'] }),
    });
    assert.equal(chkRes.status, 200);
    const chkBody = (await chkRes.json()) as { safeToServe: boolean; conflictingAllergens: string[] };
    assert.equal(chkBody.safeToServe, false);
    assert.deepEqual(chkBody.conflictingAllergens, ['NUTS']);

    // 3. Raise alert & Ack & Duplicate Ack 409
    const raiseRes = await fetch(`${base}/api/v1/kds-recipe-guides/alerts`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        orderRef: 'ORD-4590',
        tableLabel: 'Table T-09',
        station: 'KARAHI_WOK',
        dishName: 'Special Mutton Karahi (Full)',
        allergen: 'DAIRY',
        severity: 'CRITICAL',
      }),
    });
    assert.equal(raiseRes.status, 201);
    const raised = (await raiseRes.json()) as { alert: { id: string } };

    const ackRes = await fetch(
      `${base}/api/v1/kds-recipe-guides/alerts/${raised.alert.id}/acknowledge`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ chefName: 'Chef Bilal' }),
      }
    );
    assert.equal(ackRes.status, 200);

    const dupAckRes = await fetch(
      `${base}/api/v1/kds-recipe-guides/alerts/${raised.alert.id}/acknowledge`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ chefName: 'Duplicate' }),
      }
    );
    assert.equal(dupAckRes.status, 409);

    // 4. Phase 39 Modular ON/OFF Isolation
    const disableRes = await fetch(
      `${base}/api/v1/feature-modules/features/KDS_RECIPE_ALLERGEN_GUIDES/toggle`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ enabled: false }),
      }
    );
    assert.equal(disableRes.status, 200);

    const blockedRes = await fetch(`${base}/api/v1/kds-recipe-guides/overview`, { headers });
    assert.equal(blockedRes.status, 403);
    const blockedBody = (await blockedRes.json()) as { code: string };
    assert.equal(blockedBody.code, 'FEATURE_MODULE_DISABLED');

    // Other modules stay 200 OK
    const otherRes = await fetch(`${base}/api/v1/banquet-proposals/overview`, { headers });
    assert.equal(otherRes.status, 200);

    // Re-enable -> 200 OK restored
    const enableRes = await fetch(
      `${base}/api/v1/feature-modules/features/KDS_RECIPE_ALLERGEN_GUIDES/toggle`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ enabled: true }),
      }
    );
    assert.equal(enableRes.status, 200);

    const restoredRes = await fetch(`${base}/api/v1/kds-recipe-guides/overview`, { headers });
    assert.equal(restoredRes.status, 200);
  } finally {
    child.kill('SIGTERM');
  }
});
