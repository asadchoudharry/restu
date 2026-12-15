import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  createComboBundle,
  createPriceBook,
  createPromoSchedule,
  evaluateActivePromos,
  getTenantPriceBookPromoState,
  resolveEffectiveItemPrice,
  syncPriceBookToBranches,
} from '../server/services/pricebook-promo-engine.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 30 Unit: Price-Book Markup/Override, Happy-Hour Time Window & Max Cap, and Combo Savings Guard', () => {
  const db = createInitialDatabase();
  const state = getTenantPriceBookPromoState(`test-phase30-${Date.now()}`);
  const item0 = db.catalog[0]!;
  const item1 = db.catalog[1]!;

  // 1. Price book with +20% markup
  const pb = createPriceBook(state, {
    name: 'Foodpanda +20%',
    channel: 'AGGREGATOR',
    branchCodes: ['LHR-01', 'ISB-02'],
    adjustmentPct: 20,
    createdBy: 'Owner',
  });
  assert.equal(pb.ok, true);
  if (!pb.ok) return;

  // 2. Happy Hour 15:00-18:00 UTC with 25% off capped at PKR 100 (10000 paisa)
  const promo = createPromoSchedule(state, {
    name: 'Afternoon Happy Hour',
    code: 'HH25',
    discountType: 'PERCENT',
    discountValue: 25,
    maxDiscountPaisa: 10000,
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    startTime: '15:00',
    endTime: '18:00',
    validFrom: '2026-01-01',
    validTo: '2026-12-31',
    applicableCategory: 'ALL',
    createdBy: 'Owner',
  });
  assert.equal(promo.ok, true);

  // Inside window (16:30 UTC)
  const activeIn = evaluateActivePromos(state, '2026-06-15T16:30:00Z');
  assert.equal(activeIn.length, 1);

  // Outside window (11:00 UTC)
  const activeOut = evaluateActivePromos(state, '2026-06-15T11:00:00Z');
  assert.equal(activeOut.length, 0);

  // Resolve effective price inside window: base * 1.20 - capped discount
  const res = resolveEffectiveItemPrice(state, db, {
    menuItemId: item0.id,
    priceBookId: pb.priceBook.id,
    atIso: '2026-06-15T16:30:00Z',
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    const expectedBook = Math.round(item0.pricePaisa * 1.2);
    const expectedDisc = Math.min(10000, Math.round(expectedBook * 0.25));
    assert.equal(res.priceBookPricePaisa, expectedBook);
    assert.equal(res.promoDiscountPaisa, expectedDisc);
    assert.equal(res.effectivePricePaisa, expectedBook - expectedDisc);
  }

  // 3. Combo guard blocks combo >= regular total, accepts discounted combo
  const regularTotal = item0.pricePaisa + item1.pricePaisa;
  const badCombo = createComboBundle(state, db, {
    name: 'Overpriced Combo',
    items: [
      { menuItemId: item0.id, qty: 1 },
      { menuItemId: item1.id, qty: 1 },
    ],
    comboPricePaisa: regularTotal + 1000,
    createdBy: 'Owner',
  });
  assert.equal(badCombo.ok, false);

  const okCombo = createComboBundle(state, db, {
    name: 'Value Duo',
    items: [
      { menuItemId: item0.id, qty: 1 },
      { menuItemId: item1.id, qty: 1 },
    ],
    comboPricePaisa: Math.max(100, regularTotal - 20000),
    createdBy: 'Owner',
  });
  assert.equal(okCombo.ok, true);

  // 4. Branch sync audit
  const sync = syncPriceBookToBranches(state, db, pb.priceBook.id, 'Owner');
  assert.equal(sync.ok, true);
  if (sync.ok) {
    assert.equal(sync.syncLog.itemsPublished, db.catalog.length);
  }
});

test('Phase 30 Live HTTP E2E: Fail-Closed Auth, Price-Book Sync, Promo Toggle, Combo & Price Preview', async () => {
  const port = 7000 + Math.floor(Math.random() * 400);
  const secret = 'phase30-live-e2e-signing-secret-32chars!!';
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
    assert.ok(ready, 'Express server must boot cleanly for Phase 30 E2E');

    const unauth = await fetch(`${base}/api/v1/pricebook-promo/overview`);
    assert.equal(unauth.status, 401, 'Unauthenticated /pricebook-promo/overview must return 401');

    const cookie = signZillBillCookie(
      {
        uid: 'owner-phase30',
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

    // Fetch catalog item IDs from session context
    const ctxRes = await fetch(`${base}/api/v1/session/context`, { headers });
    const ctxJson = (await ctxRes.json()) as { catalog: { id: string; pricePaisa: number }[] };
    const firstItem = ctxJson.catalog[0]!;
    const secondItem = ctxJson.catalog[1]!;

    // 1. Create Price-Book & Sync
    const pbRes = await fetch(`${base}/api/v1/pricebook-promo/price-books`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Takeaway -10%',
        channel: 'TAKEAWAY',
        branchCodes: ['MAIN-01'],
        adjustmentPct: -10,
      }),
    });
    assert.equal(pbRes.status, 201);
    const pbJson = (await pbRes.json()) as { priceBook: { id: string } };

    const syncRes = await fetch(`${base}/api/v1/pricebook-promo/price-books/${pbJson.priceBook.id}/sync`, {
      method: 'POST',
      headers,
    });
    assert.equal(syncRes.status, 201);

    // 2. Schedule Promo & Toggle
    const prmRes = await fetch(`${base}/api/v1/pricebook-promo/schedules`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Midnight Cravings',
        code: 'MID15',
        discountType: 'PERCENT',
        discountValue: 15,
        startTime: '00:00',
        endTime: '23:59',
        validFrom: '2025-01-01',
        validTo: '2027-12-31',
      }),
    });
    assert.equal(prmRes.status, 201);
    const prmJson = (await prmRes.json()) as { schedule: { id: string } };

    // 3. Price Preview
    const prevRes = await fetch(`${base}/api/v1/pricebook-promo/price-preview`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ menuItemId: firstItem.id, priceBookId: pbJson.priceBook.id }),
    });
    assert.equal(prevRes.status, 200);
    const prevJson = (await prevRes.json()) as { effectivePricePaisa: number };
    assert.ok(prevJson.effectivePricePaisa < firstItem.pricePaisa);

    // Toggle promo off
    const togRes = await fetch(`${base}/api/v1/pricebook-promo/schedules/${prmJson.schedule.id}/toggle`, {
      method: 'PATCH',
      headers,
    });
    assert.equal(togRes.status, 200);

    // 4. Create Combo
    const regularSum = firstItem.pricePaisa + secondItem.pricePaisa;
    const cmbRes = await fetch(`${base}/api/v1/pricebook-promo/combos`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Lunch Special Combo',
        items: [
          { menuItemId: firstItem.id, qty: 1 },
          { menuItemId: secondItem.id, qty: 1 },
        ],
        comboPricePaisa: Math.max(100, regularSum - 10000),
      }),
    });
    assert.equal(cmbRes.status, 201);

    // 5. Verify Overview KPIs
    const ovRes = await fetch(`${base}/api/v1/pricebook-promo/overview`, { headers });
    assert.equal(ovRes.status, 200);
    const ovJson = (await ovRes.json()) as {
      kpis: { priceBooksCount: number; totalBranchSyncs: number; activeCombosCount: number };
    };
    assert.equal(ovJson.kpis.priceBooksCount, 1);
    assert.equal(ovJson.kpis.totalBranchSyncs, 1);
    assert.equal(ovJson.kpis.activeCombosCount, 1);
  } finally {
    child.kill('SIGTERM');
  }
});
