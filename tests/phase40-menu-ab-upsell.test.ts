import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  buildMenuAbUpsellOverview,
  createMenuAbExperiment,
  getTenantMenuAbUpsellState,
  getUpsellSuggestionsForCart,
  promoteAbWinnerToMenu,
  recordAbExperimentEvent,
  recordUpsellConversion,
  upsertUpsellRule,
} from '../server/services/menu-ab-upsell-engine.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 40 Unit: Menu A/B Experiment Promotion, Duplicate 409 Guard & Dynamic Upsell Cart Lift', () => {
  const db = createInitialDatabase();
  const state = getTenantMenuAbUpsellState(`test-phase40-${Date.now()}`);
  const dishA = db.catalog[0]!;
  const dishB = db.catalog[1]!;

  // 1. Launch A/B test & record events
  const expRes = createMenuAbExperiment(state, db, {
    menuItemId: dishA.id,
    variantBLabel: 'Premium Platter Copy',
    variantBPricePaisa: dishA.pricePaisa + 20_000,
  });
  assert.equal(expRes.ok, true);
  if (!expRes.ok) return;

  recordAbExperimentEvent(state, expRes.experiment.id, 'A', 'IMPRESSION', 50);
  recordAbExperimentEvent(state, expRes.experiment.id, 'A', 'ORDER', 10);
  recordAbExperimentEvent(state, expRes.experiment.id, 'B', 'IMPRESSION', 50);
  recordAbExperimentEvent(state, expRes.experiment.id, 'B', 'ORDER', 15);

  // 2. Promote Variant B -> updates db.catalog live + duplicate guard
  const pro1 = promoteAbWinnerToMenu(state, db, expRes.experiment.id, 'B');
  assert.equal(pro1.ok, true);
  assert.equal(dishA.pricePaisa, expRes.experiment.variantBPricePaisa);

  const pro2 = promoteAbWinnerToMenu(state, db, expRes.experiment.id, 'B');
  assert.equal(pro2.ok, false);
  if (!pro2.ok) assert.equal(pro2.code, 'ALREADY_APPLIED');

  // 3. Upsell rule + cart suggestions + conversion lift
  const ruleRes = upsertUpsellRule(state, db, {
    triggerMenuItemId: dishA.id,
    suggestedMenuItemId: dishB.id,
    bundleDiscountPaisa: 5_000,
  });
  assert.equal(ruleRes.ok, true);
  if (!ruleRes.ok) return;

  const sugg = getUpsellSuggestionsForCart(state, [dishA.id]);
  assert.equal(sugg.length, 1);
  assert.equal(sugg[0]!.suggestedMenuItemId, dishB.id);
  // Already in cart -> excluded
  assert.equal(getUpsellSuggestionsForCart(state, [dishA.id, dishB.id]).length, 0);

  recordUpsellConversion(state, ruleRes.rule.id, true);
  recordUpsellConversion(state, ruleRes.rule.id, false);
  const ov = buildMenuAbUpsellOverview(state, db);
  assert.equal(ov.kpis.overallAttachRatePct, 50);
  assert.equal(ov.kpis.totalIncrementalRevenuePaisa, dishB.pricePaisa - 5_000);
});

test('Phase 40 Live HTTP E2E: A/B Promote 409 Guard, Upsell Suggestions & Modular ON/OFF Kill-Switch Integration', async () => {
  const port = 9400 + Math.floor(Math.random() * 400);
  const secret = 'phase40-live-e2e-signing-secret-32chars!!';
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
    assert.equal(ready, true, 'Server must boot cleanly for Phase 40 E2E');

    const unauth = await fetch(`${base}/api/v1/menu-ab-upsell/overview`);
    assert.equal(unauth.status, 401);

    const cookie = signZillBillCookie(
      {
        uid: 'owner-phase40',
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
    const ov = await fetch(`${base}/api/v1/menu-ab-upsell/overview`, { headers });
    assert.equal(ov.status, 200);
    const ovJson = (await ov.json()) as {
      ok: boolean;
      catalogItems: Array<{ id: string; pricePaisa: number }>;
    };
    assert.ok(ovJson.catalogItems.length >= 2);
    const [d1, d2] = ovJson.catalogItems;

    // 2. POST /experiments + promote (+ 409 duplicate guard)
    const expRes = await fetch(`${base}/api/v1/menu-ab-upsell/experiments`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        menuItemId: d1!.id,
        variantBLabel: 'E2E Variant B',
        variantBPricePaisa: d1!.pricePaisa + 10_000,
      }),
    });
    assert.equal(expRes.status, 201);
    const expJson = (await expRes.json()) as { ok: boolean; experiment: { id: string } };

    const pro1 = await fetch(
      `${base}/api/v1/menu-ab-upsell/experiments/${expJson.experiment.id}/promote`,
      { method: 'PATCH', headers, body: JSON.stringify({ winnerVariant: 'B' }) }
    );
    assert.equal(pro1.status, 200);

    const pro2 = await fetch(
      `${base}/api/v1/menu-ab-upsell/experiments/${expJson.experiment.id}/promote`,
      { method: 'PATCH', headers, body: JSON.stringify({ winnerVariant: 'B' }) }
    );
    assert.equal(pro2.status, 409);

    // 3. Upsell rule + cart suggestions
    const upRes = await fetch(`${base}/api/v1/menu-ab-upsell/upsell-rules`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        triggerMenuItemId: d1!.id,
        suggestedMenuItemId: d2!.id,
        bundleDiscountPaisa: 2_000,
      }),
    });
    assert.equal(upRes.status, 201);

    const cartRes = await fetch(`${base}/api/v1/menu-ab-upsell/cart-suggestions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ cartMenuItemIds: [d1!.id] }),
    });
    assert.equal(cartRes.status, 200);
    const cartJson = (await cartRes.json()) as { ok: boolean; suggestions: unknown[] };
    assert.equal(cartJson.suggestions.length, 1);

    // 4. Verify Phase 39 Modular Kill-Switch isolates MENU_AB_UPSELL cleanly (403 when OFF, 200 when ON)
    const offRes = await fetch(`${base}/api/v1/feature-modules/features/MENU_AB_UPSELL/toggle`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(offRes.status, 200);

    const blocked = await fetch(`${base}/api/v1/menu-ab-upsell/overview`, { headers });
    assert.equal(blocked.status, 403);

    const onRes = await fetch(`${base}/api/v1/feature-modules/features/MENU_AB_UPSELL/toggle`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(onRes.status, 200);

    const restored = await fetch(`${base}/api/v1/menu-ab-upsell/overview`, { headers });
    assert.equal(restored.status, 200);
  } finally {
    child.kill('SIGTERM');
  }
});
