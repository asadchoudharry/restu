import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  advanceRebalanceStatus,
  buildBoardroomPack,
  createFranchiseBillingInvoice,
  createInterBranchRebalance,
  getTenantFranchiseBoardroomState,
  recordFranchiseInvoicePayment,
} from '../server/services/franchise-boardroom-engine.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 31 Unit: Non-Filer 0% Tax Franchise Invoice, Overpayment Guard, Balanced GL & Inter-Branch Rebalance', () => {
  const db = createInitialDatabase();
  // Enforce Non-Filer taxMode === 'NONE'
  db.enterpriseProfile = {
    ...(db.enterpriseProfile || ({} as NonNullable<typeof db.enterpriseProfile>)),
    taxMode: 'NONE',
  };
  const state = getTenantFranchiseBoardroomState(`test-phase31-${Date.now()}`);

  // 1. Create franchise invoice -> 0% tax enforced
  const invRes = createFranchiseBillingInvoice(state, db, {
    branchCode: 'ISB-F7',
    branchName: 'Islamabad F-7',
    franchiseeName: 'Margalla Foods',
    periodLabel: '2026-12',
    netSalesPaisa: 10_000_000, // PKR 100,000
    royaltyPct: 6, // 600,000
    marketingFundPct: 2, // 200,000
    commissarySupplyPaisa: 500_000, // PKR 5,000
    createdBy: 'Owner',
  });
  assert.equal(invRes.ok, true);
  if (!invRes.ok) return;
  assert.equal(invRes.invoice.taxSuppressed, true);
  assert.equal(invRes.invoice.taxPaisa, 0);
  assert.equal(invRes.invoice.totalDuePaisa, 1_300_000);

  // 2. Overpayment blocked; valid payment posts balanced GL
  const overpay = recordFranchiseInvoicePayment(state, db, invRes.invoice.id, {
    amountPaisa: 1_500_000,
  });
  assert.equal(overpay.ok, false);

  const pay = recordFranchiseInvoicePayment(state, db, invRes.invoice.id, {
    amountPaisa: 1_300_000,
    referenceNote: 'IBFT-9988',
  });
  assert.equal(pay.ok, true);
  if (pay.ok) {
    assert.equal(pay.invoice.status, 'PAID');
    const jrn = db.journals[0]!;
    assert.equal(jrn.lines.reduce((s, l) => s + l.debitPaisa, 0), 1_300_000);
    assert.equal(jrn.lines.reduce((s, l) => s + l.creditPaisa, 0), 1_300_000);
  }

  // 3. Inter-branch rebalance: REQUESTED -> DISPATCHED -> RECEIVED (GL posted)
  const ing = db.ingredients[0]!;
  const reb = createInterBranchRebalance(state, db, {
    fromBranchCode: 'LHR-DHA',
    toBranchCode: 'ISB-F7',
    ingredientId: ing.id,
    qty: 5,
    requestedBy: 'Manager',
  });
  assert.equal(reb.ok, true);
  if (!reb.ok) return;

  const step1 = advanceRebalanceStatus(state, db, reb.request.id);
  assert.equal(step1.ok, true);
  if (step1.ok) assert.equal(step1.request.status, 'DISPATCHED');

  const step2 = advanceRebalanceStatus(state, db, reb.request.id);
  assert.equal(step2.ok, true);
  if (step2.ok) {
    assert.equal(step2.request.status, 'RECEIVED');
    assert.ok(step2.journalId);
  }

  const pack = buildBoardroomPack(state, db);
  assert.equal(pack.taxMode, 'NON_FILER_ZERO_TAX');
  assert.equal(pack.totalFranchiseCollectedPaisa, 1_300_000);
});

test('Phase 31 Live HTTP E2E: Fail-Closed Auth, Franchise Billing + Payment Guard, Rebalance Lifecycle & Boardroom Pack', async () => {
  const port = 7400 + Math.floor(Math.random() * 400);
  const secret = 'phase31-live-e2e-signing-secret-32chars!!';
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
    assert.ok(ready, 'Express server must boot cleanly for Phase 31 E2E');

    const unauth = await fetch(`${base}/api/v1/franchise-boardroom/overview`);
    assert.equal(unauth.status, 401, 'Unauthenticated /franchise-boardroom/overview must return 401');

    const cookie = signZillBillCookie(
      {
        uid: 'owner-phase31',
        email: 'owner@zillbill.pk',
        name: 'Branch Owner',
        role: 'OWNER',
        tenantId: 'rektrs-sandbox',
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

    // Session context hides ingredients when the inventory module is inactive
    // on the tenant; the rebalance engine reads db.ingredients directly, so
    // take a seeded ingredient id from the same seed the server boots with.
    const ingId = createInitialDatabase().ingredients[0]!.id;

    // 1. Issue Franchise Invoice
    const invRes = await fetch(`${base}/api/v1/franchise-boardroom/invoices`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        branchCode: 'KHI-CLF',
        branchName: 'Karachi Clifton',
        franchiseeName: 'Sindh Foods Ltd',
        periodLabel: '2026-12',
        netSalesPaisa: 5_000_000,
        royaltyPct: 5,
        marketingFundPct: 1,
        commissarySupplyPaisa: 100_000,
      }),
    });
    assert.equal(invRes.status, 201);
    const invJson = (await invRes.json()) as { invoice: { id: string; totalDuePaisa: number } };

    // Overpayment returns 400
    const badPay = await fetch(`${base}/api/v1/franchise-boardroom/invoices/${invJson.invoice.id}/pay`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ amountPaisa: invJson.invoice.totalDuePaisa + 500 }),
    });
    assert.equal(badPay.status, 400);

    // Valid payment returns 200 with GL journalId
    const okPay = await fetch(`${base}/api/v1/franchise-boardroom/invoices/${invJson.invoice.id}/pay`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ amountPaisa: invJson.invoice.totalDuePaisa, referenceNote: 'IBFT-01' }),
    });
    assert.equal(okPay.status, 200);
    const okPayJson = (await okPay.json()) as { journalId?: string };
    assert.ok(okPayJson.journalId);

    // 2. Inter-Branch Rebalance REQUESTED -> DISPATCHED -> RECEIVED
    const rebRes = await fetch(`${base}/api/v1/franchise-boardroom/rebalance`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        fromBranchCode: 'LHR-01',
        toBranchCode: 'KHI-CLF',
        ingredientId: ingId,
        qty: 4,
      }),
    });
    assert.equal(rebRes.status, 201);
    const rebJson = (await rebRes.json()) as { request: { id: string } };

    const adv1 = await fetch(`${base}/api/v1/franchise-boardroom/rebalance/${rebJson.request.id}/advance`, {
      method: 'PATCH',
      headers,
    });
    assert.equal(adv1.status, 200);

    const adv2 = await fetch(`${base}/api/v1/franchise-boardroom/rebalance/${rebJson.request.id}/advance`, {
      method: 'PATCH',
      headers,
    });
    assert.equal(adv2.status, 200);
    const adv2Json = (await adv2.json()) as { journalId?: string };
    assert.ok(adv2Json.journalId);

    // 3. Verify Boardroom Overview
    const ovRes = await fetch(`${base}/api/v1/franchise-boardroom/overview`, { headers });
    assert.equal(ovRes.status, 200);
    const ovJson = (await ovRes.json()) as {
      boardroom: { totalFranchiseCollectedPaisa: number; openFranchiseReceivablesPaisa: number };
    };
    assert.equal(ovJson.boardroom.totalFranchiseCollectedPaisa, invJson.invoice.totalDuePaisa);
    assert.equal(ovJson.boardroom.openFranchiseReceivablesPaisa, 0);
  } finally {
    child.kill('SIGTERM');
  }
});
