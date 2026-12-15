import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  createTipPoolBatch,
  distributeTipPoolBatch,
  getTenantGuestExperienceState,
  issueServiceRecoveryVoucher,
  logGuestFeedback,
  recordMysteryAudit,
  redeemRecoveryVoucher,
} from '../server/services/guest-experience-tips-engine.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 29 Unit: Detractor Recovery Voucher Single-Use, Mystery Audit Grade & Exact Paisa Tip-Pool GL', () => {
  const db = createInitialDatabase();
  const state = getTenantGuestExperienceState(`test-phase29-${Date.now()}`);

  // 1. Detractor feedback -> issue recovery voucher -> redeem once -> block 2nd redeem
  const fb = logGuestFeedback(state, {
    customerName: 'Bilal Ahmed',
    customerPhone: '+923001112233',
    orderRef: 'ORD-501',
    foodRating: 2,
    serviceRating: 2,
    ambienceRating: 3,
    comment: 'Food arrived cold',
  });
  assert.equal(fb.ok, true);
  if (!fb.ok) return;
  assert.equal(fb.feedback.sentiment, 'DETRACTOR');

  const rec = issueServiceRecoveryVoucher(state, fb.feedback.id, {
    amountPaisa: 150000, // PKR 1,500
    resolutionNotes: 'Apologized and issued voucher',
    issuedBy: 'Manager',
  });
  assert.equal(rec.ok, true);
  if (!rec.ok) return;

  const r1 = redeemRecoveryVoucher(state, rec.voucher.code, 'ORD-599');
  assert.equal(r1.ok, true);
  const r2 = redeemRecoveryVoucher(state, rec.voucher.code, 'ORD-600');
  assert.equal(r2.ok, false);

  // 2. Mystery Shopper Audit grading
  const aud = recordMysteryAudit(state, {
    auditorAlias: 'Mystery-01',
    sections: [
      { section: 'Greeting', maxScore: 50, score: 46 },
      { section: 'Food', maxScore: 50, score: 45 },
    ],
  });
  assert.equal(aud.ok, true);
  if (aud.ok) {
    assert.equal(aud.audit.scorePct, 91);
    assert.equal(aud.audit.grade, 'A');
  }

  // 3. Exact integer-paisa Tip-Pool conservation (odd paisa 100001) + balanced GL journal
  const pool = createTipPoolBatch(state, db, {
    periodLabel: 'Friday Dinner',
    totalPoolPaisa: 100001,
    rule: 'ROLE_WEIGHTED',
    createdBy: 'Owner',
  });
  assert.equal(pool.ok, true);
  if (!pool.ok) return;
  const allocatedSum = pool.batch.allocations.reduce((s, a) => s + a.sharePaisa, 0);
  assert.equal(allocatedSum, 100001, 'Tip pool must conserve exact integer paisa');

  const journalsBefore = db.journals.length;
  const dist = distributeTipPoolBatch(state, db, pool.batch.id);
  assert.equal(dist.ok, true);
  if (dist.ok) {
    assert.equal(db.journals.length, journalsBefore + 1);
    const jrn = db.journals[0]!;
    assert.equal(jrn.lines.reduce((s, l) => s + l.debitPaisa, 0), 100001);
    assert.equal(jrn.lines.reduce((s, l) => s + l.creditPaisa, 0), 100001);
  }
});

test('Phase 29 Live HTTP E2E: Fail-Closed Auth, Recovery Voucher Double-Redeem 409, Mystery Audit & Tip-Pool GL', async () => {
  const port = 6600 + Math.floor(Math.random() * 400);
  const secret = 'phase29-live-e2e-signing-secret-32chars!!';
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
    assert.ok(ready, 'Express server must boot cleanly for Phase 29 E2E');

    // 1. Fail-closed unauthenticated check
    const unauth = await fetch(`${base}/api/v1/guest-experience/overview`);
    assert.equal(unauth.status, 401, 'Unauthenticated /guest-experience/overview must return 401');

    const cookie = signZillBillCookie(
      {
        uid: 'owner-phase29',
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

    // 2. Log detractor feedback & issue recovery voucher
    const fbRes = await fetch(`${base}/api/v1/guest-experience/feedback`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        customerName: 'Usman Raza',
        customerPhone: '+923009998877',
        foodRating: 2,
        serviceRating: 1,
        ambienceRating: 3,
        comment: 'Slow service',
      }),
    });
    assert.equal(fbRes.status, 201);
    const fbJson = (await fbRes.json()) as { feedback: { id: string } };

    const recRes = await fetch(`${base}/api/v1/guest-experience/feedback/${fbJson.feedback.id}/recover`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ amountPaisa: 100000, resolutionNotes: 'Called & apologized' }),
    });
    assert.equal(recRes.status, 201);
    const recJson = (await recRes.json()) as { voucher: { code: string } };

    // Redeem once -> 200; redeem second time -> 409
    const red1 = await fetch(`${base}/api/v1/guest-experience/vouchers/redeem`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ code: recJson.voucher.code, orderRef: 'POS-999' }),
    });
    assert.equal(red1.status, 200);

    const red2 = await fetch(`${base}/api/v1/guest-experience/vouchers/redeem`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ code: recJson.voucher.code, orderRef: 'POS-1000' }),
    });
    assert.equal(red2.status, 409, 'Double redemption must be blocked with 409');

    // 3. Mystery Audit
    const audRes = await fetch(`${base}/api/v1/guest-experience/audits`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        auditorAlias: 'Audit-X',
        sections: [{ section: 'Overall', maxScore: 100, score: 86 }],
      }),
    });
    assert.equal(audRes.status, 201);

    // 4. Tip Pool Create & Distribute
    const tpRes = await fetch(`${base}/api/v1/guest-experience/tip-pools`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        periodLabel: 'Weekend Pool',
        totalPoolPaisa: 500000,
        rule: 'EQUAL',
      }),
    });
    assert.equal(tpRes.status, 201);
    const tpJson = (await tpRes.json()) as { batch: { id: string } };

    const distRes = await fetch(`${base}/api/v1/guest-experience/tip-pools/${tpJson.batch.id}/distribute`, {
      method: 'PATCH',
      headers,
    });
    assert.equal(distRes.status, 200);
    const distJson = (await distRes.json()) as { journalId?: string };
    assert.ok(distJson.journalId, 'Distributing tip pool must post GL journal');

    // 5. Verify overview KPIs
    const ovRes = await fetch(`${base}/api/v1/guest-experience/overview`, { headers });
    assert.equal(ovRes.status, 200);
    const ovJson = (await ovRes.json()) as {
      kpis: { totalFeedbacks: number; avgAuditScorePct: number; totalTipsDistributedPaisa: number };
    };
    assert.equal(ovJson.kpis.totalFeedbacks, 1);
    assert.equal(ovJson.kpis.avgAuditScorePct, 86);
    assert.equal(ovJson.kpis.totalTipsDistributedPaisa, 500000);
  } finally {
    child.kill('SIGTERM');
  }
});
