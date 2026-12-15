import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  advanceCommissaryStatus,
  buildEventKitchenPrepSheet,
  createCateringContract,
  createCommissaryDispatch,
  getTenantCateringState,
  recordContractPayment,
} from '../server/services/catering-and-commissary.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 23 Unit: Catering Contract (Non-Filer 0% Tax), Payment Overpayment Guard, BOM Prep Sheet & Commissary Auto-Billing', () => {
  const db = createInitialDatabase();
  (db as typeof db & { businessProfile?: { taxMode: string } }).businessProfile = { taxMode: 'NONE' };
  const state = getTenantCateringState(`test-phase23-${Date.now()}`);

  const itemWithRecipe = db.catalog.find((m) => (m.recipe || []).length > 0) || db.catalog[0]!;
  const created = createCateringContract(state, db, {
    clientName: 'Malik Banquet Family',
    clientPhone: '03001234567',
    eventType: 'WEDDING',
    eventDate: '2026-12-28',
    venue: 'Royal Palm Marquee',
    guestCount: 200,
    items: [{ menuItemId: itemWithRecipe.id, servingsPerGuest: 1 }],
  });

  assert.equal(created.ok, true);
  if (!created.ok) return;

  assert.equal(created.contract.taxPaisa, 0, 'Non-Filer taxMode=NONE must enforce 0% tax on catering contracts');
  assert.equal(created.contract.totalPaisa, itemWithRecipe.pricePaisa * 200);
  assert.equal(created.contract.status, 'DRAFT');

  // Overpayment must be blocked
  const over = recordContractPayment(state, {
    contractId: created.contract.id,
    amountPaisa: created.contract.totalPaisa + 100,
    method: 'IBFT',
    actor: 'Owner',
  });
  assert.equal(over.ok, false);

  // Valid advance auto-confirms contract
  const half = Math.floor(created.contract.totalPaisa / 2);
  const paid = recordContractPayment(state, {
    contractId: created.contract.id,
    amountPaisa: half,
    method: 'RAAST',
    reference: 'RAAST-9988',
    actor: 'Owner',
  });
  assert.equal(paid.ok, true);
  if (paid.ok) {
    assert.equal(paid.contract.status, 'CONFIRMED');
    assert.equal(paid.contract.paidPaisa, half);
    assert.equal(paid.contract.balanceDuePaisa, created.contract.totalPaisa - half);
  }

  // Event Kitchen Prep Sheet scales BOM by guestCount * (1 + bufferPct/100)
  const prep = buildEventKitchenPrepSheet(created.contract, db, 10);
  assert.equal(prep.guestCount, 200);
  assert.equal(prep.bufferPct, 10);
  if ((itemWithRecipe.recipe || []).length > 0) {
    assert.ok(prep.requirements.length > 0, 'Prep sheet must compute BOM ingredient requirements');
  }

  // Central Kitchen Commissary Dispatch & Auto-Billing
  const disp = createCommissaryDispatch(state, {
    fromCentralKitchen: 'Lahore Central Commissary',
    toBranchName: 'Gulberg Branch',
    markupPct: 12,
    lines: [{ itemName: 'Seekh Kabab Mix', unit: 'kg', qty: 30, unitTransferPricePaisa: 100_000 }],
    actor: 'Commissary Lead',
  });
  assert.equal(disp.ok, true);
  if (!disp.ok) return;
  assert.equal(disp.dispatch.subtotalPaisa, 3_000_000);
  assert.equal(disp.dispatch.markupPaisa, 360_000);
  assert.equal(disp.dispatch.invoiceTotalPaisa, 3_360_000);

  const billed = advanceCommissaryStatus(state, disp.dispatch.id, 'RECEIVED_BILLED');
  assert.equal(billed.ok, true);
  if (billed.ok) {
    assert.equal(billed.dispatch.status, 'RECEIVED_BILLED');
    assert.ok(billed.dispatch.billedInvoiceNumber?.startsWith('CKINV-'));
  }
});

test('Phase 23 Live HTTP E2E: Fail-Closed Auth, Contract Lifecycle, Prep Sheet & Commissary Auto-Billing', async () => {
  const port = 4200 + Math.floor(Math.random() * 400);
  const secret = 'phase23-live-e2e-signing-secret-32chars!!';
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
    assert.ok(ready, 'Express server must boot cleanly for Phase 23 E2E');

    // 1. Fail-closed check
    const unauth = await fetch(`${base}/api/v1/catering-commissary/overview`);
    assert.equal(unauth.status, 401, 'Unauthenticated /catering-commissary/overview must return 401');

    const ownerCookie = signZillBillCookie(
      {
        uid: 'owner-e2e-23',
        email: 'owner@restaurant.pk',
        name: 'Banquet Owner',
        master_admin: false,
        exp: Date.now() + 3600_000,
      },
      secret
    );

    // 2. Get a real menu item from authenticated context
    const ctxRes = await fetch(`${base}/api/v1/session/context`, { headers: { Cookie: ownerCookie } });
    assert.equal(ctxRes.status, 200);
    const ctxJson = (await ctxRes.json()) as { catalog: Array<{ id: string }> };
    const menuItemId = ctxJson.catalog[0]?.id;
    assert.ok(menuItemId, 'Catalog must contain at least one menu item');

    // 3. Create Catering Contract
    const createRes = await fetch(`${base}/api/v1/catering-commissary/contracts`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({
        clientName: 'Saeed Corporate Dinner',
        clientPhone: '03219876543',
        eventType: 'CORPORATE',
        eventDate: '2026-12-30',
        venue: 'PC Hotel Hall B',
        guestCount: 100,
        items: [{ menuItemId, servingsPerGuest: 1 }],
      }),
    });
    assert.equal(createRes.status, 201, `Create contract must return 201 (got ${createRes.status})`);
    const createJson = (await createRes.json()) as { contract: { id: string; totalPaisa: number } };

    // 4. Record Installment Payment
    const payRes = await fetch(`${base}/api/v1/catering-commissary/contracts/${createJson.contract.id}/payments`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({
        amountPaisa: Math.floor(createJson.contract.totalPaisa / 2),
        method: 'IBFT',
        reference: 'IBFT-5544',
      }),
    });
    assert.equal(payRes.status, 200, 'Contract payment must return 200');
    const payJson = (await payRes.json()) as { contract: { status: string } };
    assert.equal(payJson.contract.status, 'CONFIRMED');

    // 5. Fetch Event Kitchen Prep Sheet
    const prepRes = await fetch(
      `${base}/api/v1/catering-commissary/contracts/${createJson.contract.id}/prep-sheet?bufferPct=8`,
      { headers: { Cookie: ownerCookie } }
    );
    assert.equal(prepRes.status, 200, 'Prep sheet must return 200');

    // 6. Create & Auto-Bill Commissary Dispatch
    const dispRes = await fetch(`${base}/api/v1/catering-commissary/commissary/dispatches`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({
        fromCentralKitchen: 'Central Kitchen #1',
        toBranchName: 'DHA Branch',
        markupPct: 10,
        lines: [{ itemName: 'Biryani Masala Base', unit: 'kg', qty: 20, unitTransferPricePaisa: 80_000 }],
      }),
    });
    assert.equal(dispRes.status, 201, 'Create commissary dispatch must return 201');
    const dispJson = (await dispRes.json()) as { dispatch: { id: string } };

    const billRes = await fetch(
      `${base}/api/v1/catering-commissary/commissary/dispatches/${dispJson.dispatch.id}/status`,
      {
        method: 'PATCH',
        headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
        body: JSON.stringify({ status: 'RECEIVED_BILLED' }),
      }
    );
    assert.equal(billRes.status, 200, 'Auto-bill dispatch must return 200');
    const billJson = (await billRes.json()) as { dispatch: { billedInvoiceNumber?: string } };
    assert.ok(billJson.dispatch.billedInvoiceNumber?.startsWith('CKINV-'));

    // 7. Verify Overview Rollup
    const ovRes = await fetch(`${base}/api/v1/catering-commissary/overview`, { headers: { Cookie: ownerCookie } });
    assert.equal(ovRes.status, 200);
    const ovJson = (await ovRes.json()) as { stats: { contractsCount: number; commissaryCount: number; totalCommissaryBilledPaisa: number } };
    assert.equal(ovJson.stats.contractsCount, 1);
    assert.equal(ovJson.stats.commissaryCount, 1);
    assert.ok(ovJson.stats.totalCommissaryBilledPaisa > 0);
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
  }
});
