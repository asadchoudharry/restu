import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  buildVendorApAgingReport,
  computeAutoReorderSuggestions,
  createPurchaseOrder,
  getTenantProcurementState,
  receiveGrnAndMatchInvoice,
  recordVendorApPayment,
} from '../server/services/procurement-ap-engine.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 25 Unit: Low-Stock Auto-Reorder, Non-Filer 0% Tax PO, 3-Way Match Hold & AP Aging Buckets', () => {
  const db = createInitialDatabase();
  (db as typeof db & { businessProfile?: { taxMode: string } }).businessProfile = { taxMode: 'NONE' };
  const state = getTenantProcurementState(`test-phase25-${Date.now()}`);

  const ing = db.ingredients[0]!;
  ing.stockQty = 2;
  ing.reorderLevel = 10;

  const suggestions = computeAutoReorderSuggestions(db);
  assert.ok(suggestions.some((s) => s.ingredientId === ing.id), 'Low-stock ingredient must appear in reorder suggestions');

  const poRes = createPurchaseOrder(state, db, {
    supplierName: 'Al-Fatah Wholesale',
    expectedDate: '2026-12-18',
    paymentTermsDays: 15,
    lines: [{ ingredientId: ing.id, orderedQty: 20, unitPricePaisa: 50_000 }],
    actor: 'Buyer',
  });
  assert.equal(poRes.ok, true);
  if (!poRes.ok) return;
  assert.equal(poRes.po.taxPaisa, 0, 'Non-Filer taxMode=NONE must enforce 0% tax on PO');
  assert.equal(poRes.po.totalPaisa, 1_000_000);

  // Receive GRN with 10% overbilled vendor invoice -> DISCREPANCY_HOLD + stock incremented by 20
  const rx = receiveGrnAndMatchInvoice(state, db, {
    poId: poRes.po.id,
    vendorInvoiceNumber: 'VINV-771',
    vendorInvoiceTotalPaisa: 1_100_000, // +10% variance
    receivedLines: [{ ingredientId: ing.id, receivedQty: 20 }],
    issueDate: '2026-10-01', // makes dueDate 2026-10-16 -> overdue > 30 days on 2026-12-15
    actor: 'Storekeeper',
  });
  assert.equal(rx.ok, true);
  if (!rx.ok) return;
  assert.equal(ing.stockQty, 22, 'GRN must increment live ingredient stockQty');
  assert.equal(rx.match.matchStatus, 'DISCREPANCY_HOLD');
  assert.equal(rx.apBill.status, 'ON_HOLD');

  // Aging buckets as of 2026-12-15 (due 2026-10-16 = 60 days overdue -> days31to60Paisa)
  const aging = buildVendorApAgingReport(state, '2026-12-15');
  assert.equal(aging.days31to60Paisa, 1_100_000);

  // Overpayment guard
  const over = recordVendorApPayment(state, {
    billId: rx.apBill.id,
    amountPaisa: 2_000_000,
    method: 'IBFT',
    actor: 'Accountant',
  });
  assert.equal(over.ok, false);

  // Partial payment
  const pay = recordVendorApPayment(state, {
    billId: rx.apBill.id,
    amountPaisa: 500_000,
    method: 'IBFT',
    reference: 'IBFT-AP-1',
    actor: 'Accountant',
  });
  assert.equal(pay.ok, true);
  if (pay.ok) {
    assert.equal(pay.bill.status, 'PARTIALLY_PAID');
    assert.equal(pay.bill.balanceDuePaisa, 600_000);
  }
});

test('Phase 25 Live HTTP E2E: Fail-Closed Auth, PO Lifecycle, GRN 3-Way Match & Vendor AP Payment', async () => {
  const port = 5000 + Math.floor(Math.random() * 400);
  const secret = 'phase25-live-e2e-signing-secret-32chars!!';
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
    assert.ok(ready, 'Express server must boot cleanly for Phase 25 E2E');

    const unauth = await fetch(`${base}/api/v1/procurement-ap/overview`);
    assert.equal(unauth.status, 401, 'Unauthenticated /procurement-ap/overview must return 401');

    const ownerCookie = signZillBillCookie(
      {
        uid: 'owner-e2e-25',
        email: 'owner@restaurant.pk',
        name: 'Procurement Owner',
        master_admin: false,
        exp: Date.now() + 3600_000,
      },
      secret
    );

    const ctxRes = await fetch(`${base}/api/v1/session/context`, { headers: { Cookie: ownerCookie } });
    assert.equal(ctxRes.status, 200);
    const ctxJson = (await ctxRes.json()) as { ingredients: Array<{ id: string }> };
    // Production default tenant may hide ingredients behind the inventory
    // module gate in session context; procurement overview suggestions are
    // computed from the tenant ingredient ledger directly.
    let ingredientId = ctxJson.ingredients[0]?.id;
    if (!ingredientId) {
      const ovRes = await fetch(`${base}/api/v1/procurement-ap/overview`, { headers: { Cookie: ownerCookie } });
      assert.equal(ovRes.status, 200);
      const ovJson = (await ovRes.json()) as { reorderSuggestions: Array<{ ingredientId: string }> };
      ingredientId = ovJson.reorderSuggestions[0]?.ingredientId;
    }
    assert.ok(ingredientId, 'Ingredients list must be non-empty');

    // 1. Create PO
    const poRes = await fetch(`${base}/api/v1/procurement-ap/purchase-orders`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({
        supplierName: 'Metro Wholesale PK',
        expectedDate: '2026-12-20',
        paymentTermsDays: 15,
        lines: [{ ingredientId, orderedQty: 10, unitPricePaisa: 40_000 }],
      }),
    });
    assert.equal(poRes.status, 201);
    const poJson = (await poRes.json()) as { po: { id: string; totalPaisa: number } };

    // 2. Mark PO SENT
    const sentRes = await fetch(`${base}/api/v1/procurement-ap/purchase-orders/${poJson.po.id}/status`, {
      method: 'PATCH',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ status: 'SENT' }),
    });
    assert.equal(sentRes.status, 200);

    // 3. Receive GRN & Exact 3-Way Match
    const rxRes = await fetch(`${base}/api/v1/procurement-ap/purchase-orders/${poJson.po.id}/receive-match`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({
        vendorInvoiceNumber: 'MET-9001',
        vendorInvoiceTotalPaisa: poJson.po.totalPaisa,
        receivedLines: [{ ingredientId, receivedQty: 10 }],
      }),
    });
    assert.equal(rxRes.status, 201);
    const rxJson = (await rxRes.json()) as { match: { matchStatus: string }; apBill: { id: string; totalPaisa: number } };
    assert.equal(rxJson.match.matchStatus, 'MATCHED');

    // 4. Settle AP Bill in full
    const payRes = await fetch(`${base}/api/v1/procurement-ap/ap-bills/${rxJson.apBill.id}/payments`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ amountPaisa: rxJson.apBill.totalPaisa, method: 'RAAST', reference: 'RAAST-9001' }),
    });
    assert.equal(payRes.status, 200);
    const payJson = (await payRes.json()) as { bill: { status: string } };
    assert.equal(payJson.bill.status, 'PAID');

    // 5. Verify Overview
    const ovRes = await fetch(`${base}/api/v1/procurement-ap/overview`, { headers: { Cookie: ownerCookie } });
    assert.equal(ovRes.status, 200);
    const ovJson = (await ovRes.json()) as { stats: { totalApPayablePaisa: number }; purchaseOrders: unknown[] };
    assert.equal(ovJson.stats.totalApPayablePaisa, 0);
    assert.equal(ovJson.purchaseOrders.length, 1);
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
  }
});
