import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  createUpsellCommissionPayout,
  disburseUpsellCommission,
  getTenantStaffPerformanceState,
  recordShiftLaborRatio,
  upsertStaffScorecard,
} from '../server/services/staff-performance-labor-engine.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 34 Unit: Staff Scorecard Tiering, Upsell Commission Balanced GL & Shift Labor Ratio Alerts', () => {
  const db = createInitialDatabase();
  const state = getTenantStaffPerformanceState(`test-phase34-${Date.now()}`);

  // 1. Top Performer scorecard
  const sc = upsertStaffScorecard(state, {
    branchCode: 'LHR-DHA',
    periodLabel: '2026-12',
    staffName: 'Ali Raza',
    roleLabel: 'Senior Waiter',
    ordersHandled: 150,
    totalSalesPaisa: 45_000_000,
    upsellSalesPaisa: 12_000_000,
    voidCount: 0,
    avgGuestRating: 4.9,
  });
  assert.equal(sc.ok, true);
  if (!sc.ok) return;
  assert.equal(sc.scorecard.tier, 'TOP_PERFORMER');
  assert.equal(sc.scorecard.avgTicketPaisa, 300_000);

  // 2. Upsell commission creation + disbursement GL (Dr 5210 / Cr 1000) + double-disburse guard
  const cm = createUpsellCommissionPayout(state, {
    branchCode: 'LHR-DHA',
    periodLabel: '2026-12',
    staffName: 'Ali Raza',
    upsellSalesPaisa: 10_000_000, // PKR 100,000
    commissionRatePct: 5, // 500,000 paisa
    bonusPaisa: 150_000, // PKR 1,500 -> total 650,000
    createdBy: 'Manager',
  });
  assert.equal(cm.ok, true);
  if (!cm.ok) return;
  assert.equal(cm.payout.totalPayoutPaisa, 650_000);

  const disb = disburseUpsellCommission(state, db, cm.payout.id, 'Owner');
  assert.equal(disb.ok, true);
  if (disb.ok) {
    assert.equal(disb.payout.status, 'DISBURSED');
    const jrn = db.journals[0]!;
    assert.equal(jrn.id, disb.journalId);
    assert.equal(jrn.lines[0]!.accountCode, '5210');
    assert.equal(jrn.lines[1]!.accountCode, '1000');
    assert.equal(jrn.lines[0]!.debitPaisa, 650_000);
    assert.equal(jrn.lines[1]!.creditPaisa, 650_000);
  }

  const dupDisb = disburseUpsellCommission(state, db, cm.payout.id, 'Owner');
  assert.equal(dupDisb.ok, false);

  // 3. Shift Labor Ratio: OPTIMAL vs OVERSTAFFED_ALERT
  const opt = recordShiftLaborRatio(state, {
    branchCode: 'LHR-DHA',
    shiftLabel: 'MORNING',
    staffOnDutyCount: 8,
    laborCostPaisa: 1_800_000,
    netSalesPaisa: 10_000_000, // 18% <= 22%
    targetRatioPct: 22,
  });
  assert.equal(opt.ok, true);
  if (opt.ok) assert.equal(opt.entry.status, 'OPTIMAL');

  const over = recordShiftLaborRatio(state, {
    branchCode: 'LHR-DHA',
    shiftLabel: 'EVENING',
    staffOnDutyCount: 16,
    laborCostPaisa: 3_500_000,
    netSalesPaisa: 10_000_000, // 35% > 27%
    targetRatioPct: 22,
  });
  assert.equal(over.ok, true);
  if (over.ok) assert.equal(over.entry.status, 'OVERSTAFFED_ALERT');
});

test('Phase 34 Live HTTP E2E: Fail-Closed Auth, Scorecards, Commission Disbursement 409 Guard & Labor Ratio', async () => {
  const port = 8600 + Math.floor(Math.random() * 400);
  const secret = 'phase34-live-e2e-signing-secret-32chars!!';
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
    assert.equal(ready, true, 'Server must boot cleanly for Phase 34 E2E');

    const unauth = await fetch(`${base}/api/v1/staff-performance/overview`);
    assert.equal(unauth.status, 401);

    const cookie = signZillBillCookie(
      {
        uid: 'owner-phase34',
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

    // 1. Upsert scorecard
    const scRes = await fetch(`${base}/api/v1/staff-performance/scorecards`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        branchCode: 'KHI-CLF',
        periodLabel: '2026-12',
        staffName: 'Zainab Khan',
        ordersHandled: 120,
        totalSalesPaisa: 36_000_000,
        upsellSalesPaisa: 9_000_000,
        voidCount: 0,
        avgGuestRating: 4.9,
      }),
    });
    assert.equal(scRes.status, 200);
    assert.equal((await scRes.json()).scorecard.tier, 'TOP_PERFORMER');

    // 2. Create & disburse commission -> 201 -> 200 -> 409
    const cmRes = await fetch(`${base}/api/v1/staff-performance/commissions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        branchCode: 'KHI-CLF',
        periodLabel: '2026-12',
        staffName: 'Zainab Khan',
        upsellSalesPaisa: 9_000_000,
        commissionRatePct: 5,
        bonusPaisa: 100_000,
      }),
    });
    assert.equal(cmRes.status, 201);
    const cmBody = await cmRes.json();
    assert.equal(cmBody.payout.totalPayoutPaisa, 550_000);

    const disbRes = await fetch(`${base}/api/v1/staff-performance/commissions/${cmBody.payout.id}/disburse`, {
      method: 'PATCH',
      headers,
    });
    assert.equal(disbRes.status, 200);
    assert.ok((await disbRes.json()).journalId);

    const dupDisb = await fetch(`${base}/api/v1/staff-performance/commissions/${cmBody.payout.id}/disburse`, {
      method: 'PATCH',
      headers,
    });
    assert.equal(dupDisb.status, 409);

    // 3. Log overstaffed labor ratio + invalid 400 check
    const badLb = await fetch(`${base}/api/v1/staff-performance/labor-ratios`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ branchCode: 'KHI-CLF', staffOnDutyCount: 0, laborCostPaisa: 0, netSalesPaisa: 100 }),
    });
    assert.equal(badLb.status, 400);

    const lbRes = await fetch(`${base}/api/v1/staff-performance/labor-ratios`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        branchCode: 'KHI-CLF',
        shiftLabel: 'NIGHT',
        staffOnDutyCount: 12,
        laborCostPaisa: 3_200_000,
        netSalesPaisa: 10_000_000,
        targetRatioPct: 22,
      }),
    });
    assert.equal(lbRes.status, 201);
    assert.equal((await lbRes.json()).entry.status, 'OVERSTAFFED_ALERT');

    // 4. Overview KPI verification
    const ov = await (await fetch(`${base}/api/v1/staff-performance/overview`, { headers })).json();
    assert.equal(ov.kpis.totalScorecards, 1);
    assert.equal(ov.kpis.topPerformersCount, 1);
    assert.equal(ov.kpis.disbursedCommissionsPaisa, 550_000);
    assert.equal(ov.kpis.overstaffedShiftsCount, 1);
  } finally {
    child.kill('SIGTERM');
  }
});
