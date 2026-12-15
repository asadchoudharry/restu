import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  buildCustomerChurnRadar,
  getTenantCrmChurnState,
  grantDirectLoyaltyBonus,
  launchWinBackCampaign,
  redeemWinBackVoucher,
  upsertLoyaltyTierRule,
} from '../server/services/crm-churn-loyalty-engine.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 36 Unit: Churn Radar, Dynamic Loyalty Tiers, Win-Back Campaign GL & Voucher ROI', () => {
  const db = createInitialDatabase();
  const state = getTenantCrmChurnState(`test-phase36-${Date.now()}`);

  // 1. Build initial churn radar
  const radar1 = buildCustomerChurnRadar(state, db);
  assert.ok(radar1.length > 0, 'Radar should include seeded customers');
  assert.ok(
    radar1.some((r) => r.riskLevel === 'CRITICAL_CHURN' || r.riskLevel === 'AT_RISK'),
    'Radar should surface at-risk or critical churn customers'
  );

  // 2. Update GOLD loyalty tier rule and confirm live recalculation
  const tierRes = upsertLoyaltyTierRule(state, {
    tierCode: 'GOLD',
    displayName: 'Gold Elite',
    minLifetimeSpendPaisa: 2_000_000, // PKR 20,000
    minVisits: 5,
    cashbackPct: 8,
    birthdayBonusPaisa: 120_000,
    priorityWaitlist: true,
  });
  assert.equal(tierRes.ok, true);
  if (!tierRes.ok) return;
  assert.equal(tierRes.rule.cashbackPct, 8);

  // 3. Launch WhatsApp win-back campaign with upfront cashback + balanced GL (Dr 6300 / Cr 2150)
  const journalsBefore = db.journals.length;
  const cmpRes = launchWinBackCampaign(state, db, {
    campaignName: 'Eid VIP Win-Back',
    targetSegment: 'ALL_AT_RISK',
    channel: 'WHATSAPP',
    incentivePaisa: 50_000, // PKR 500
    expiryDays: 10,
    creditCashbackNow: true,
  });
  assert.equal(cmpRes.ok, true);
  if (!cmpRes.ok) return;
  assert.ok(cmpRes.campaign.recipientsCount >= 1);
  assert.equal(db.journals.length, journalsBefore + 1);
  const jrn = db.journals[0]!;
  assert.equal(jrn.id, cmpRes.campaign.journalId);
  assert.equal(jrn.lines[0]!.accountCode, '6300');
  assert.equal(jrn.lines[1]!.accountCode, '2150');
  assert.equal(jrn.lines[0]!.debitPaisa, cmpRes.campaign.projectedCostPaisa);
  assert.equal(jrn.lines[1]!.creditPaisa, cmpRes.campaign.projectedCostPaisa);

  // 4. Redeem voucher & check ROI + duplicate redemption guard
  const firstRecipient = cmpRes.campaign.recipients[0]!;
  const red = redeemWinBackVoucher(
    state,
    db,
    cmpRes.campaign.id,
    firstRecipient.voucherCode,
    500_000 // PKR 5,000 recovered order
  );
  assert.equal(red.ok, true);
  if (red.ok) {
    assert.equal(red.campaign.redeemedCount, 1);
    assert.equal(red.campaign.recoveredRevenuePaisa, 500_000);
    assert.equal(red.recipient.status, 'REDEEMED');
  }

  const dup = redeemWinBackVoucher(
    state,
    db,
    cmpRes.campaign.id,
    firstRecipient.voucherCode,
    500_000
  );
  assert.equal(dup.ok, false);
  if (!dup.ok) {
    assert.equal(dup.code, 'ALREADY_REDEEMED');
  }

  // 5. Direct VIP retention bonus
  const targetCust = db.customers[0]!;
  const prevWallet = targetCust.loyaltyCashbackPaisa;
  const bon = grantDirectLoyaltyBonus(state, db, targetCust.id, 75_000, 'VIP Anniversary');
  assert.equal(bon.ok, true);
  if (bon.ok) {
    assert.equal(bon.newBalancePaisa, prevWallet + 75_000);
  }
});

test('Phase 36 Live HTTP E2E: Fail-Closed Auth, Churn Overview, Dynamic Tiers, Win-Back Launch, Redeem 409 Guard & Bonus', async () => {
  const port = 9400 + Math.floor(Math.random() * 400);
  const secret = 'phase36-live-e2e-signing-secret-32chars!!';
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
    assert.equal(ready, true, 'Server must boot cleanly for Phase 36 E2E');

    // 0. Fail-closed unauthenticated check
    const unauth = await fetch(`${base}/api/v1/crm-churn/overview`);
    assert.equal(unauth.status, 401);

    const cookie = signZillBillCookie(
      {
        uid: 'owner-phase36',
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
    const ovRes = await fetch(`${base}/api/v1/crm-churn/overview`, { headers });
    assert.equal(ovRes.status, 200);
    const ovJson = (await ovRes.json()) as {
      ok: boolean;
      kpis: { totalCustomers: number };
      churnRadar: Array<{ customerId: string }>;
      tierRules: Array<{ tierCode: string }>;
    };
    assert.equal(ovJson.ok, true);
    assert.ok(ovJson.kpis.totalCustomers >= 1);
    assert.equal(ovJson.tierRules.length, 4);

    // 2. PUT /tiers
    const tierRes = await fetch(`${base}/api/v1/crm-churn/tiers`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        tierCode: 'VIP_PLATINUM',
        displayName: 'Platinum Founders',
        minLifetimeSpendPaisa: 8_000_000,
        minVisits: 15,
        cashbackPct: 12,
        birthdayBonusPaisa: 250_000,
        priorityWaitlist: true,
      }),
    });
    assert.equal(tierRes.status, 200);
    const tierJson = (await tierRes.json()) as { ok: boolean; rule: { cashbackPct: number } };
    assert.equal(tierJson.ok, true);
    assert.equal(tierJson.rule.cashbackPct, 12);

    // 3. POST /campaigns/launch
    const cmpRes = await fetch(`${base}/api/v1/crm-churn/campaigns/launch`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        campaignName: 'Weekend Win-Back Blast',
        targetSegment: 'ALL_AT_RISK',
        channel: 'BOTH',
        incentivePaisa: 50_000,
        expiryDays: 14,
        creditCashbackNow: true,
      }),
    });
    assert.equal(cmpRes.status, 201);
    const cmpJson = (await cmpRes.json()) as {
      ok: boolean;
      campaign: { id: string; recipients: Array<{ voucherCode: string }> };
    };
    assert.equal(cmpJson.ok, true);
    const voucherCode = cmpJson.campaign.recipients[0]!.voucherCode;

    // 4. POST /campaigns/:id/redeem + 409 duplicate guard
    const red1 = await fetch(`${base}/api/v1/crm-churn/campaigns/${cmpJson.campaign.id}/redeem`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ voucherCode, orderTotalPaisa: 650_000 }),
    });
    assert.equal(red1.status, 200);

    const red2 = await fetch(`${base}/api/v1/crm-churn/campaigns/${cmpJson.campaign.id}/redeem`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ voucherCode, orderTotalPaisa: 650_000 }),
    });
    assert.equal(red2.status, 409);

    // 5. POST /customers/:id/bonus
    const firstCustId = ovJson.churnRadar[0]!.customerId;
    const bonRes = await fetch(`${base}/api/v1/crm-churn/customers/${firstCustId}/bonus`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ bonusPaisa: 40_000, reason: 'E2E VIP Save' }),
    });
    assert.equal(bonRes.status, 201);
    const bonJson = (await bonRes.json()) as { ok: boolean; log: { journalId: string } };
    assert.equal(bonJson.ok, true);
    assert.ok(bonJson.log.journalId.startsWith('jrn-vip-'));
  } finally {
    child.kill('SIGTERM');
  }
});
