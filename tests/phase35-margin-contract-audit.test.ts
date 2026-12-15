import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  applyMenuRepricing,
  auditVendorInvoiceRate,
  getTenantMarginAuditState,
  postOverchargeDebitNote,
  simulateMenuRepricing,
  upsertVendorRateContract,
} from '../server/services/margin-contract-audit-engine.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 35 Unit: Vendor Contract Spike Audit, Debit Note Balanced GL & Rs-10-Rounded Menu Re-Pricing', () => {
  const db = createInitialDatabase();
  const state = getTenantMarginAuditState(`test-phase35-${Date.now()}`);
  const ing = db.ingredients[0]!;
  const dish = db.catalog[0]!;

  // 1. Lock vendor contract rate
  const ctr = upsertVendorRateContract(state, db, {
    vendorName: 'Al-Madina Poultry',
    ingredientId: ing.id,
    contractRatePaisa: 60_000, // PKR 600
    tolerancePct: 3,
  });
  assert.equal(ctr.ok, true);
  if (!ctr.ok) return;

  // 2. Audit invoice with +25% spike (PKR 750 vs PKR 600 × 20 = PKR 3,000 overcharge)
  const aud = auditVendorInvoiceRate(state, {
    contractId: ctr.contract.id,
    invoiceRef: 'INV-9001',
    invoicedRatePaisa: 75_000,
    invoicedQty: 20,
  });
  assert.equal(aud.ok, true);
  if (!aud.ok) return;
  assert.equal(aud.audit.status, 'OVERCHARGE_HOLD');
  assert.equal(aud.audit.totalOverchargePaisa, 300_000);

  // 3. Post balanced debit note GL (Dr 2000 / Cr 1200) + duplicate guard
  const dn = postOverchargeDebitNote(state, db, aud.audit.id);
  assert.equal(dn.ok, true);
  if (dn.ok) {
    assert.equal(dn.audit.status, 'DEBIT_NOTE_POSTED');
    const jrn = db.journals[0]!;
    assert.equal(jrn.id, dn.journalId);
    assert.equal(jrn.lines[0]!.accountCode, '2000');
    assert.equal(jrn.lines[1]!.accountCode, '1200');
    assert.equal(jrn.lines[0]!.debitPaisa, 300_000);
    assert.equal(jrn.lines[1]!.creditPaisa, 300_000);
  }
  const dupDn = postOverchargeDebitNote(state, db, aud.audit.id);
  assert.equal(dupDn.ok, false);

  // 4. Simulate cost shock -> Rs-10 rounded recommended price -> apply live to db.catalog
  const sim = simulateMenuRepricing(db, {
    menuItemId: dish.id,
    projectedCostPaisa: 52_000, // PKR 520 at 30% target -> raw 173,333 -> ceil to 174,000 (PKR 1,740)
    targetFoodCostPct: 30,
  });
  assert.equal(sim.ok, true);
  if (!sim.ok) return;
  assert.equal(sim.simulation.recommendedPricePaisa, 174_000);
  assert.equal(sim.simulation.recommendedPricePaisa % 1000, 0);

  const app = applyMenuRepricing(state, db, {
    menuItemId: dish.id,
    newPricePaisa: sim.simulation.recommendedPricePaisa,
    appliedBy: 'Owner',
  });
  assert.equal(app.ok, true);
  assert.equal(dish.pricePaisa, 174_000);
});

test('Phase 35 Live HTTP E2E: Fail-Closed Auth, Contract Spike Audit, Debit Note 409 Guard & Live Menu Re-Pricing', async () => {
  const port = 9000 + Math.floor(Math.random() * 400);
  const secret = 'phase35-live-e2e-signing-secret-32chars!!';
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
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(ready, true, 'Server must boot cleanly for Phase 35 E2E');

    const unauth = await fetch(`${base}/api/v1/margin-audit/overview`);
    assert.equal(unauth.status, 401);

    const cookie = signZillBillCookie(
      {
        uid: 'owner-phase35',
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

    // Session context hides ingredients when the inventory module is inactive
    // on the tenant (pilot hardening); the engine reads db directly, so take
    // seeded ids from the same seed the server boots with.
    const seedDb = createInitialDatabase();
    const ingId = seedDb.ingredients[0]!.id;
    const menuId = seedDb.catalog[0]!.id;

    // 1. Upsert vendor contract
    const ctrRes = await fetch(`${base}/api/v1/margin-audit/contracts`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        vendorName: 'Lahore Mandi Direct',
        ingredientId: ingId,
        contractRatePaisa: 50_000,
        tolerancePct: 3,
      }),
    });
    assert.equal(ctrRes.status, 200);
    const ctrBody = await ctrRes.json();

    // 2. Audit overcharged invoice -> 201 OVERCHARGE_HOLD
    const audRes = await fetch(`${base}/api/v1/margin-audit/rate-audits`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        contractId: ctrBody.contract.id,
        invoiceRef: 'MND-774',
        invoicedRatePaisa: 65_000,
        invoicedQty: 10,
      }),
    });
    assert.equal(audRes.status, 201);
    const audBody = await audRes.json();
    assert.equal(audBody.audit.status, 'OVERCHARGE_HOLD');
    assert.equal(audBody.audit.totalOverchargePaisa, 150_000);

    // 3. Post debit note GL -> 200; duplicate -> 409
    const dnRes = await fetch(`${base}/api/v1/margin-audit/rate-audits/${audBody.audit.id}/debit-note`, {
      method: 'PATCH',
      headers,
    });
    assert.equal(dnRes.status, 200);
    assert.ok((await dnRes.json()).journalId);

    const dupDn = await fetch(`${base}/api/v1/margin-audit/rate-audits/${audBody.audit.id}/debit-note`, {
      method: 'PATCH',
      headers,
    });
    assert.equal(dupDn.status, 409);

    // 4. Simulate & apply 1-click menu repricing
    const simRes = await fetch(`${base}/api/v1/margin-audit/repricing/simulate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        menuItemId: menuId,
        projectedCostPaisa: 45_000,
        targetFoodCostPct: 30,
      }),
    });
    assert.equal(simRes.status, 200);
    const simBody = await simRes.json();
    assert.equal(simBody.simulation.recommendedPricePaisa, 150_000);

    const appRes = await fetch(`${base}/api/v1/margin-audit/repricing/apply`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        menuItemId: menuId,
        newPricePaisa: simBody.simulation.recommendedPricePaisa,
      }),
    });
    assert.equal(appRes.status, 200);

    // 5. Verify overview KPIs
    const ov = await (await fetch(`${base}/api/v1/margin-audit/overview`, { headers })).json();
    assert.equal(ov.kpis.activeContractsCount, 1);
    assert.equal(ov.kpis.debitNotesPostedPaisa, 150_000);
    assert.equal(ov.kpis.repricingAppliedCount, 1);
  } finally {
    child.kill('SIGTERM');
  }
});
