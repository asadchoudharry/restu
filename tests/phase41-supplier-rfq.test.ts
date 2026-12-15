import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  awardSupplierRfqBid,
  buildSupplierRfqOverview,
  createSupplierRfq,
  getTenantSupplierRfqState,
  submitSupplierBid,
} from '../server/services/supplier-rfq-engine.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 41 Unit: RFQ Multi-Vendor Weighted Scoring, Savings Calculation, Non-Filer PO & Duplicate Award Guard', () => {
  const db = createInitialDatabase();
  const state = getTenantSupplierRfqState(`test-phase41-${Date.now()}`);
  const ing = db.ingredients[0]!;

  const rfqRes = createSupplierRfq(state, db, {
    ingredientId: ing.id,
    requiredQty: 50,
    targetUnitRatePaisa: 65_000, // PKR 650
  });
  assert.equal(rfqRes.ok, true);
  if (!rfqRes.ok) return;

  // Submit 2 competing bids -> cheaper & faster bid should auto-rank #1
  const b1 = submitSupplierBid(state, rfqRes.rfq.id, {
    vendorName: 'Expensive Traders',
    unitRatePaisa: 68_000,
    deliveryLeadDays: 3,
    paymentTerms: 'COD',
    qualityRating: 4,
  });
  const b2 = submitSupplierBid(state, rfqRes.rfq.id, {
    vendorName: 'Bismillah Wholesale',
    unitRatePaisa: 60_000,
    deliveryLeadDays: 1,
    paymentTerms: 'NET_15',
    qualityRating: 5,
  });
  assert.equal(b1.ok, true);
  assert.equal(b2.ok, true);
  if (!b2.ok) return;

  assert.equal(rfqRes.rfq.bids[0]!.vendorName, 'Bismillah Wholesale');
  assert.ok(rfqRes.rfq.bids[0]!.score > rfqRes.rfq.bids[1]!.score);

  // Award #1 bid -> saves (650 - 600) * 50 = PKR 2,500 (250,000 paisa) + updates lastMandiRatePaisa
  const aw1 = awardSupplierRfqBid(state, db, rfqRes.rfq.id, b2.bid.id);
  assert.equal(aw1.ok, true);
  if (aw1.ok) {
    assert.equal(aw1.rfq.savingsPaisa, 250_000);
    assert.equal(aw1.po.taxPaisa, 0);
    assert.equal(ing.lastMandiRatePaisa, 60_000);
  }

  // Duplicate award blocked
  const aw2 = awardSupplierRfqBid(state, db, rfqRes.rfq.id, b2.bid.id);
  assert.equal(aw2.ok, false);
  if (!aw2.ok) assert.equal(aw2.code, 'ALREADY_AWARDED');

  const ov = buildSupplierRfqOverview(state, db);
  assert.equal(ov.kpis.awardedRfqsCount, 1);
  assert.equal(ov.kpis.totalProcurementSavingsPaisa, 250_000);
});

test('Phase 41 Live HTTP E2E: RFQ Lifecycle, Award 409 Guard & Modular ON/OFF Kill-Switch Isolation', async () => {
  const port = 9400 + Math.floor(Math.random() * 400);
  const secret = 'phase41-live-e2e-signing-secret-32chars!!';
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
    assert.equal(ready, true, 'Server must boot cleanly for Phase 41 E2E');

    const unauth = await fetch(`${base}/api/v1/supplier-rfq/overview`);
    assert.equal(unauth.status, 401);

    const cookie = signZillBillCookie(
      {
        uid: 'owner-phase41',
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
    const ov = await fetch(`${base}/api/v1/supplier-rfq/overview`, { headers });
    assert.equal(ov.status, 200);
    const ovJson = (await ov.json()) as { ok: boolean; ingredients: Array<{ id: string }> };
    assert.ok(ovJson.ingredients.length >= 1);

    // 2. POST /rfqs -> POST /bids -> PATCH /award (+ 409 guard)
    const rfqRes = await fetch(`${base}/api/v1/supplier-rfq/rfqs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ingredientId: ovJson.ingredients[0]!.id,
        requiredQty: 40,
        targetUnitRatePaisa: 70_000,
      }),
    });
    assert.equal(rfqRes.status, 201);
    const rfqJson = (await rfqRes.json()) as { ok: boolean; rfq: { id: string } };

    const bidRes = await fetch(`${base}/api/v1/supplier-rfq/rfqs/${rfqJson.rfq.id}/bids`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        vendorName: 'Al-Karam Mandi',
        unitRatePaisa: 62_000,
        deliveryLeadDays: 1,
        paymentTerms: 'NET_7',
        qualityRating: 5,
      }),
    });
    assert.equal(bidRes.status, 201);
    const bidJson = (await bidRes.json()) as { ok: boolean; bid: { id: string } };

    const aw1 = await fetch(`${base}/api/v1/supplier-rfq/rfqs/${rfqJson.rfq.id}/award`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ bidId: bidJson.bid.id }),
    });
    assert.equal(aw1.status, 200);

    const aw2 = await fetch(`${base}/api/v1/supplier-rfq/rfqs/${rfqJson.rfq.id}/award`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ bidId: bidJson.bid.id }),
    });
    assert.equal(aw2.status, 409);

    // 3. Verify Phase 39 Modular ON/OFF Kill-Switch isolates SUPPLIER_RFQ_PORTAL cleanly
    const offRes = await fetch(
      `${base}/api/v1/feature-modules/features/SUPPLIER_RFQ_PORTAL/toggle`,
      { method: 'PATCH', headers, body: JSON.stringify({ enabled: false }) }
    );
    assert.equal(offRes.status, 200);

    const blocked = await fetch(`${base}/api/v1/supplier-rfq/overview`, { headers });
    assert.equal(blocked.status, 403);

    const onRes = await fetch(
      `${base}/api/v1/feature-modules/features/SUPPLIER_RFQ_PORTAL/toggle`,
      { method: 'PATCH', headers, body: JSON.stringify({ enabled: true }) }
    );
    assert.equal(onRes.status, 200);

    const restored = await fetch(`${base}/api/v1/supplier-rfq/overview`, { headers });
    assert.equal(restored.status, 200);
  } finally {
    child.kill('SIGTERM');
  }
});
