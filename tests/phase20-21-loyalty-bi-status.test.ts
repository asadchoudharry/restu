import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  computeNpsSummary,
  creditCustomerWallet,
  debitCustomerWallet,
  earnLoyaltyPoints,
  getTenantLoyaltyState,
  placePublicDirectOrder,
  redeemLoyaltyPoints,
} from '../server/services/loyalty-and-ordering.ts';
import { answerBiQuestion, computeBiInsights } from '../server/services/ai-bi-engine.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 20 Unit: Loyalty earn/redeem caps, Digital Wallet guards, Direct Checkout (Non-Filer 0% tax) & NPS', () => {
  const db = createInitialDatabase();
  (db as typeof db & { businessProfile?: { businessName: string; taxMode: string } }).businessProfile = {
    businessName: 'Karachi Karahi House',
    taxMode: 'NONE',
  };

  const state = getTenantLoyaltyState(`test-phase20-${Date.now()}`, db);
  // Loyalty + storefront start disabled with no zones; tenant enables them.
  assert.equal(state.loyaltyConfig.enabled, false);
  assert.equal(state.storefront.enabled, false);
  assert.deepEqual(state.storefront.deliveryZones, []);
  state.loyaltyConfig.enabled = true;
  state.storefront.enabled = true;
  state.storefront.acceptsDelivery = true;
  state.storefront.deliveryZones = [
    { id: 'zone-test', name: 'Test Zone', feePaisa: 15000, etaMinutes: 30, active: true },
  ];
  state.feedback = [
    { id: 'fb-t1', customerName: 'A', phone: '', npsScore: 10, starRating: 5, tags: [], comment: '', createdAt: new Date().toISOString() },
    { id: 'fb-t2', customerName: 'B', phone: '', npsScore: 8, starRating: 4, tags: [], comment: '', createdAt: new Date().toISOString() },
  ];

  // 1. Earn points (Rs. 6,000 => 60 pts at Rs. 100/pt)
  const earned = earnLoyaltyPoints(state, {
    customerId: 'cust-101',
    customerName: 'Bilal Ahmed',
    phone: '+923001112233',
    orderTotalPaisa: 600000,
    actor: 'Cashier',
  });
  assert.equal(earned.pointsEarned, 60);
  assert.equal(earned.account.pointsBalance, 60);

  // 2. Redeem cap enforcement (max 50% of Rs. 100 bill = Rs. 50 => 50 pts allowed, 60 pts blocked)
  const blockedRedeem = redeemLoyaltyPoints(state, {
    customerId: 'cust-101',
    pointsToRedeem: 60,
    billTotalPaisa: 10000,
    actor: 'Cashier',
  });
  assert.equal(blockedRedeem.ok, false);

  const okRedeem = redeemLoyaltyPoints(state, {
    customerId: 'cust-101',
    pointsToRedeem: 50,
    billTotalPaisa: 20000,
    actor: 'Cashier',
  });
  assert.equal(okRedeem.ok, true);
  if (okRedeem.ok) {
    assert.equal(okRedeem.discountPaisa, 5000);
    assert.equal(okRedeem.account.pointsBalance, 10);
  }

  // 3. Digital Wallet top-up + debit + overdraft block
  creditCustomerWallet(state, {
    customerId: 'cust-101',
    customerName: 'Bilal Ahmed',
    phone: '+923001112233',
    amountPaisa: 100000,
    note: 'Cash top-up',
    actor: 'Cashier',
  });
  const overdraft = debitCustomerWallet(state, {
    customerId: 'cust-101',
    amountPaisa: 150000,
    note: 'Overdraft attempt',
    actor: 'Cashier',
  });
  assert.equal(overdraft.ok, false);
  const okDebit = debitCustomerWallet(state, {
    customerId: 'cust-101',
    amountPaisa: 40000,
    note: 'Order #1',
    actor: 'Cashier',
  });
  assert.equal(okDebit.ok, true);
  if (okDebit.ok) assert.equal(okDebit.account.walletBalancePaisa, 60000);

  // 4. Public Direct Checkout respects Pakistan Non-Filer (0% tax) & server-side menu pricing
  const item = db.catalog.find((m) => !m.soldOut86)!;
  const orderRes = placePublicDirectOrder(state, db, {
    fulfillmentType: 'DELIVERY',
    customerName: 'Zainab',
    customerPhone: '+923211234567',
    deliveryAddress: 'Model Town, Bahawalpur',
    zoneId: state.storefront.deliveryZones[0].id,
    paymentMethod: 'RAAST',
    items: [{ menuItemId: item.id, qty: 2 }],
  });
  assert.equal(orderRes.ok, true);
  if (orderRes.ok) {
    assert.equal(orderRes.order.taxPaisa, 0, 'Non-Filer taxMode=NONE must force 0% tax on direct orders');
    assert.equal(orderRes.order.subtotalPaisa, item.pricePaisa * 2);
  }

  // 5. NPS summary calculation
  const nps = computeNpsSummary(state.feedback);
  assert.equal(nps.totalResponses, 2);
  assert.equal(nps.promoters, 1);
  assert.equal(nps.npsScore, 50);
});

test('Phase 21 Unit: AI Business Intelligence computes live KPIs, 7-day forecast, margins & bilingual Q&A', () => {
  const db = createInitialDatabase();
  const report = computeBiInsights(db, 35);
  assert.equal(report.forecast7Days.length, 7);
  assert.ok(report.kpis.totalOrders >= 0);

  const salesAns = answerBiQuestion(db, 'Aaj ki sales summary kya hai?');
  assert.equal(salesAns.intent, 'EXECUTIVE_SALES_SUMMARY');
  assert.ok(salesAns.highlights.length >= 2);

  const stockAns = answerBiQuestion(db, 'Low stock inventory dikhao');
  assert.equal(stockAns.intent, 'INVENTORY_HEALTH');

  const forecastAns = answerBiQuestion(db, 'Next week demand forecast');
  assert.equal(forecastAns.intent, 'DEMAND_FORECAST');
});

test('Phase 20 & 21 Live HTTP E2E: Public Status, Public Direct Storefront, Fail-Closed Auth & Owner Loyalty/AI BI', async () => {
  const port = 3400 + Math.floor(Math.random() * 400);
  const secret = 'phase20-21-live-e2e-signing-secret-32chars!!';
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
    // Wait for server boot
    let ready = false;
    for (let i = 0; i < 160; i++) {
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
    assert.ok(ready, 'Express server must boot cleanly for Phase 20/21 E2E');

    // 1. Public Status Page API (no auth required)
    const statusRes = await fetch(`${base}/api/v1/sla-ops/public-status`);
    assert.equal(statusRes.status, 200, 'GET /api/v1/sla-ops/public-status must be public (200)');
    const statusJson = (await statusRes.json()) as { overallStatus: string; components: unknown[] };
    assert.ok(statusJson.overallStatus);
    assert.equal(statusJson.components.length, 6);

    // 2. Public Direct Storefront API (no auth required)
    const sfRes = await fetch(`${base}/api/v1/loyalty-ordering/public/storefront`);
    assert.equal(sfRes.status, 200, 'GET /api/v1/loyalty-ordering/public/storefront must be public (200)');
    const sfJson = (await sfRes.json()) as { menu: Array<{ id: string }> };
    assert.ok(sfJson.menu.length > 0, 'Public storefront must expose active menu items');

    // Storefront starts disabled; owner explicitly enables pickup first.
    const ownerCookie = signZillBillCookie(
      {
        uid: 'owner-e2e-20',
        email: 'owner@restaurant.pk',
        name: 'Restaurant Owner',
        master_admin: false,
        exp: Date.now() + 3600_000,
      },
      secret
    );
    const enableRes = await fetch(`${base}/api/v1/loyalty-ordering/storefront/config`, {
      method: 'PUT',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ enabled: true, acceptsPickup: true, acceptsDelivery: false }),
    });
    assert.equal(enableRes.status, 200, 'Owner must be able to enable the storefront');

    // 3. Public Direct Checkout (no auth required)
    const coRes = await fetch(`${base}/api/v1/loyalty-ordering/public/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({
        fulfillmentType: 'PICKUP',
        customerName: 'E2E Guest',
        customerPhone: '+923009998877',
        paymentMethod: 'CASH',
        items: [{ menuItemId: sfJson.menu[0].id, qty: 2 }],
      }),
    });
    assert.equal(coRes.status, 201, `Public checkout must return 201 (got ${coRes.status})`);

    // 4. Protected endpoints fail closed (401) without session
    for (const ep of ['/api/v1/loyalty-ordering/overview', '/api/v1/ai-bi/insights']) {
      const r = await fetch(`${base}${ep}`);
      assert.equal(r.status, 401, `Unauthenticated ${ep} must fail closed with 401`);
    }

    // 5. Authenticated Owner via zillbill_session cookie accesses Loyalty, Wallet & AI BI

    const ovRes = await fetch(`${base}/api/v1/loyalty-ordering/overview`, {
      headers: { Cookie: ownerCookie },
    });
    assert.equal(ovRes.status, 200, 'Owner overview must return 200');

    const biRes = await fetch(`${base}/api/v1/ai-bi/insights`, {
      headers: { Cookie: ownerCookie },
    });
    assert.equal(biRes.status, 200, 'Owner AI BI insights must return 200');

    const askRes = await fetch(`${base}/api/v1/ai-bi/ask`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ question: 'Aaj ki sales aur top items batao' }),
    });
    assert.equal(askRes.status, 200, 'Owner AI BI ask must return 200');
    const askJson = (await askRes.json()) as { ok: boolean; answer: string };
    assert.equal(askJson.ok, true);
    assert.ok(askJson.answer.length > 10);
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
  }
});
