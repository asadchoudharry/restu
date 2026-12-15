import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  buildCashflowPaymentsOverview,
  decideQueuedPayment,
  disburseApprovedPaymentBatch,
  getTenantCashflowPaymentsState,
  queueVendorPayment,
  updateLiquidityConfig,
} from '../server/services/cashflow-payments-engine.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 42 Unit: Payment Queue Approval, Liquidity Guard, Balanced Batch GL (2000/1010) & 14-Day Forecast', () => {
  const db = createInitialDatabase();
  const state = getTenantCashflowPaymentsState(`test-phase42-${Date.now()}`);

  updateLiquidityConfig(state, {
    openingCashAndBankPaisa: 10_000_000, // PKR 100,000
    minSafetyBufferPaisa: 5_000_000, // PKR 50,000
  });

  // 1. Queue 2 payments & approve both
  const p1 = queueVendorPayment(state, {
    payeeName: 'Al-Madina Poultry',
    category: 'VENDOR_AP',
    paymentMethod: 'IBFT',
    amountPaisa: 4_000_000, // PKR 40,000
  });
  const p2 = queueVendorPayment(state, {
    payeeName: 'LESCO Electricity',
    category: 'RENT_UTILITY',
    paymentMethod: 'IBFT',
    amountPaisa: 2_500_000, // PKR 25,000
  });
  assert.equal(p1.ok, true);
  assert.equal(p2.ok, true);
  if (!p1.ok || !p2.ok) return;

  assert.equal(decideQueuedPayment(state, p1.item.id, 'APPROVED').ok, true);
  assert.equal(decideQueuedPayment(state, p2.item.id, 'APPROVED').ok, true);
  // Duplicate approve blocked
  const dup = decideQueuedPayment(state, p1.item.id, 'APPROVED');
  assert.equal(dup.ok, false);

  // 2. Disburse approved batch (PKR 65,000) -> balanced GL (Dr 2000 / Cr 1010) + liquidity deducted to PKR 35,000
  const bRes = disburseApprovedPaymentBatch(state, db);
  assert.equal(bRes.ok, true);
  if (bRes.ok) {
    assert.equal(bRes.batch.itemCount, 2);
    assert.equal(bRes.batch.totalAmountPaisa, 6_500_000);
    assert.equal(bRes.remainingLiquidityPaisa, 3_500_000);
    const jrn = db.journals[0]!;
    assert.equal(jrn.id, bRes.batch.journalId);
    assert.equal(jrn.lines[0]!.accountCode, '2000');
    assert.equal(jrn.lines[1]!.accountCode, '1010');
    assert.equal(jrn.lines[0]!.debitPaisa, 6_500_000);
    assert.equal(jrn.lines[1]!.creditPaisa, 6_500_000);
  }

  // 3. Over-liquidity payout blocked with INSUFFICIENT_LIQUIDITY
  const p3 = queueVendorPayment(state, {
    payeeName: 'Huge Equipment Vendor',
    amountPaisa: 9_000_000, // PKR 90,000 > remaining PKR 35,000
  });
  assert.equal(p3.ok, true);
  if (p3.ok) {
    decideQueuedPayment(state, p3.item.id, 'APPROVED');
    const over = disburseApprovedPaymentBatch(state, db);
    assert.equal(over.ok, false);
    if (!over.ok) assert.equal(over.code, 'INSUFFICIENT_LIQUIDITY');
  }

  const ov = buildCashflowPaymentsOverview(state, db);
  assert.equal(ov.forecast.length, 14);
});

test('Phase 42 Live HTTP E2E: Queue, Approve 409 Guard, Batch Disburse & Modular ON/OFF Kill-Switch Isolation', async () => {
  const port = 9400 + Math.floor(Math.random() * 400);
  const secret = 'phase42-live-e2e-signing-secret-32chars!!';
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
    assert.equal(ready, true, 'Server must boot cleanly for Phase 42 E2E');

    const unauth = await fetch(`${base}/api/v1/cashflow-payments/overview`);
    assert.equal(unauth.status, 401);

    const cookie = signZillBillCookie(
      {
        uid: 'owner-phase42',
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
    const ov = await fetch(`${base}/api/v1/cashflow-payments/overview`, { headers });
    assert.equal(ov.status, 200);
    const ovJson = (await ov.json()) as { ok: boolean; forecast: unknown[] };
    assert.equal(ovJson.forecast.length, 14);

    // 2. POST /queue -> PATCH /decision (+ 409 duplicate guard) -> POST /batches/disburse
    const qRes = await fetch(`${base}/api/v1/cashflow-payments/queue`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        payeeName: 'Sui Gas Utility',
        category: 'RENT_UTILITY',
        paymentMethod: 'IBFT',
        amountPaisa: 3_500_000,
      }),
    });
    assert.equal(qRes.status, 201);
    const qJson = (await qRes.json()) as { ok: boolean; item: { id: string } };

    const ap1 = await fetch(`${base}/api/v1/cashflow-payments/queue/${qJson.item.id}/decision`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ decision: 'APPROVED' }),
    });
    assert.equal(ap1.status, 200);

    const ap2 = await fetch(`${base}/api/v1/cashflow-payments/queue/${qJson.item.id}/decision`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ decision: 'APPROVED' }),
    });
    assert.equal(ap2.status, 409);

    const bRes = await fetch(`${base}/api/v1/cashflow-payments/batches/disburse`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    assert.equal(bRes.status, 201);

    // 3. Verify Phase 39 Modular ON/OFF Kill-Switch isolates CASHFLOW_PAYMENTS cleanly
    const offRes = await fetch(
      `${base}/api/v1/feature-modules/features/CASHFLOW_PAYMENTS/toggle`,
      { method: 'PATCH', headers, body: JSON.stringify({ enabled: false }) }
    );
    assert.equal(offRes.status, 200);

    const blocked = await fetch(`${base}/api/v1/cashflow-payments/overview`, { headers });
    assert.equal(blocked.status, 403);

    const onRes = await fetch(
      `${base}/api/v1/feature-modules/features/CASHFLOW_PAYMENTS/toggle`,
      { method: 'PATCH', headers, body: JSON.stringify({ enabled: true }) }
    );
    assert.equal(onRes.status, 200);

    const restored = await fetch(`${base}/api/v1/cashflow-payments/overview`, { headers });
    assert.equal(restored.status, 200);
  } finally {
    child.kill('SIGTERM');
  }
});
