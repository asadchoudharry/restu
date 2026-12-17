import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  buildBanquetProposalsOverview,
  collectMilestonePayment,
  createBanquetProposal,
  getTenantBanquetProposalState,
  sendBanquetProposal,
  signBanquetProposal,
} from '../server/services/banquet-proposals-engine.ts';

function signSessionCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `${b64}.${sig}`;
}

test('Phase 44 Unit: Non-Filer 0% Tax Proposal, Exact Milestone Split, E-Sign 409 Guard & Balanced GL', () => {
  const db = createInitialDatabase();
  db.enterpriseProfile = {
    ...(db.enterpriseProfile || {}),
    taxMode: 'NONE',
  } as typeof db.enterpriseProfile;

  const state = getTenantBanquetProposalState(`unit-p44-${Date.now()}`);

  const created = createBanquetProposal(state, db, {
    clientName: 'Fauji Foods Corporate',
    clientPhone: '+923009988776',
    eventTitle: 'Q4 Leadership Summit Dinner',
    eventDate: '2026-12-30',
    venueName: 'Crystal Hall',
    guestCount: 100,
    taxRatePct: 16, // Must be suppressed to 0% in Non-Filer mode
    items: [
      { label: 'Executive Dinner Buffet', qty: 100, unitPricePaisa: 333_333 }, // odd total to verify exact paisa remainder
    ],
  });
  assert.equal(created.ok, true);
  if (!created.ok) return;

  assert.equal(created.proposal.taxSuppressed, true);
  assert.equal(created.proposal.taxPaisa, 0);
  assert.equal(created.proposal.grandTotalPaisa, 33_333_300);

  const msSum = created.milestones.reduce((s, m) => s + m.amountPaisa, 0);
  assert.equal(msSum, created.proposal.grandTotalPaisa);

  // Cannot collect before e-signature
  const preSignCollect = collectMilestonePayment(state, db, created.milestones[0].id, {
    amountPaisa: created.milestones[0].amountPaisa,
    paymentMethod: 'IBFT',
  });
  assert.equal(preSignCollect.ok, false);
  if (!preSignCollect.ok) {
    assert.equal(preSignCollect.status, 409);
    assert.equal(preSignCollect.code, 'PROPOSAL_NOT_SIGNED');
  }

  // Send & Sign
  const sent = sendBanquetProposal(state, created.proposal.id);
  assert.equal(sent.ok, true);

  const signed = signBanquetProposal(state, created.proposal.id, {
    signerName: 'Ahsan Malik',
    signerDesignation: 'Head of Admin',
  });
  assert.equal(signed.ok, true);
  if (!signed.ok) return;
  assert.equal(signed.proposal.status, 'SIGNED');
  assert.ok(signed.proposal.signatureHash && signed.proposal.signatureHash.length === 64);
  assert.equal(signed.issuedMilestone?.status, 'ISSUED');

  // Duplicate sign blocked with 409
  const dupSign = signBanquetProposal(state, created.proposal.id, { signerName: 'Other' });
  assert.equal(dupSign.ok, false);
  if (!dupSign.ok) assert.equal(dupSign.status, 409);

  // Overpayment blocked with 400
  const overpay = collectMilestonePayment(state, db, created.milestones[0].id, {
    amountPaisa: created.milestones[0].amountPaisa + 100,
    paymentMethod: 'IBFT',
  });
  assert.equal(overpay.ok, false);
  if (!overpay.ok) {
    assert.equal(overpay.status, 400);
    assert.equal(overpay.code, 'OVERPAYMENT_BLOCKED');
  }

  // Exact collection posts balanced GL journal
  const paid = collectMilestonePayment(state, db, created.milestones[0].id, {
    amountPaisa: created.milestones[0].amountPaisa,
    paymentMethod: 'IBFT',
    paymentRef: 'IBFT-P44-001',
  });
  assert.equal(paid.ok, true);
  if (!paid.ok) return;

  const jrn = db.journals.find((j) => j.id === paid.journalId);
  assert.ok(jrn);
  assert.equal(jrn.balanced, true);
  const dr = jrn.lines.reduce((s, l) => s + l.debitPaisa, 0);
  const cr = jrn.lines.reduce((s, l) => s + l.creditPaisa, 0);
  assert.equal(dr, cr);
  assert.equal(dr, created.milestones[0].amountPaisa);

  // Duplicate collect blocked with 409
  const dupPay = collectMilestonePayment(state, db, created.milestones[0].id, {
    amountPaisa: 100,
    paymentMethod: 'CASH',
  });
  assert.equal(dupPay.ok, false);
  if (!dupPay.ok) assert.equal(dupPay.status, 409);

  const overview = buildBanquetProposalsOverview(state, db);
  assert.equal(overview.kpis.signedProposals, 1, 'only the explicitly created proposal; no seeded proposals');
});

test('Phase 44 Live HTTP E2E: Proposal Lifecycle, E-Sign 409, Milestone GL & Modular ON/OFF Isolation', async () => {
  const port = 44544;
  const secret = 'phase44-test-signing-secret-32chars!!';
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
    // Wait for server health
    let ready = false;
    for (let i = 0; i < 60; i++) {
      try {
        const h = await fetch(`${base}/api/health`);
        if (h.ok) {
          ready = true;
          break;
        }
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(ready, true, 'Server failed to become healthy');

    // 1. Fail-closed unauthenticated check
    const unauth = await fetch(`${base}/api/v1/banquet-proposals/overview`);
    assert.equal(unauth.status, 401);

    const cookie = signSessionCookie(
      {
        uid: 'owner-phase44',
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
      Cookie: `zillbill_session=${cookie}`,
      Origin: base,
    };

    // 2. Overview OK
    const ovRes = await fetch(`${base}/api/v1/banquet-proposals/overview`, { headers });
    assert.equal(ovRes.status, 200);
    const ovBody = (await ovRes.json()) as { ok: boolean; proposals: Array<{ id: string }> };
    assert.equal(ovBody.ok, true);
    assert.ok(ovBody.proposals.length >= 2);

    // 3. Create -> Send -> Sign -> Duplicate Sign 409 -> Collect Milestone #1
    const createRes = await fetch(`${base}/api/v1/banquet-proposals/proposals`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        clientName: 'Packages Group Lahore',
        clientPhone: '+923001234567',
        eventTitle: 'Executive Townhall Dinner',
        eventDate: '2026-12-28',
        venueName: 'Grand Ballroom',
        guestCount: 80,
        items: [{ label: 'Corporate Plated Dinner', qty: 80, unitPricePaisa: 350_000 }],
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as {
      proposal: { id: string };
      milestones: Array<{ id: string; amountPaisa: number }>;
    };

    const sendRes = await fetch(`${base}/api/v1/banquet-proposals/proposals/${created.proposal.id}/send`, {
      method: 'POST',
      headers,
    });
    assert.equal(sendRes.status, 200);

    const signRes = await fetch(`${base}/api/v1/banquet-proposals/proposals/${created.proposal.id}/sign`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ signerName: 'Kamran Siddiqui', signerDesignation: 'Director HR' }),
    });
    assert.equal(signRes.status, 200);

    const dupSignRes = await fetch(`${base}/api/v1/banquet-proposals/proposals/${created.proposal.id}/sign`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ signerName: 'Duplicate' }),
    });
    assert.equal(dupSignRes.status, 409);

    const collectRes = await fetch(
      `${base}/api/v1/banquet-proposals/milestones/${created.milestones[0].id}/collect`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          amountPaisa: created.milestones[0].amountPaisa,
          paymentMethod: 'IBFT',
          paymentRef: 'IBFT-E2E-44',
        }),
      }
    );
    assert.equal(collectRes.status, 200);
    const collectBody = (await collectRes.json()) as { ok: boolean; journalId: string };
    assert.ok(collectBody.journalId.startsWith('jrn-bqt-'));

    // 4. Phase 39 Modular ON/OFF Isolation Test
    const disableRes = await fetch(
      `${base}/api/v1/feature-modules/features/BANQUET_PROPOSALS_MILESTONES/toggle`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ enabled: false }),
      }
    );
    assert.equal(disableRes.status, 200);

    // Blocked with 403 FEATURE_MODULE_DISABLED
    const blockedRes = await fetch(`${base}/api/v1/banquet-proposals/overview`, { headers });
    assert.equal(blockedRes.status, 403);
    const blockedBody = (await blockedRes.json()) as { code: string };
    assert.equal(blockedBody.code, 'FEATURE_MODULE_DISABLED');

    // Other modules & core remain 200 OK
    const otherRes = await fetch(`${base}/api/v1/staff-training-sop/overview`, { headers });
    assert.equal(otherRes.status, 200);

    // Re-enable -> 200 OK restored
    const enableRes = await fetch(
      `${base}/api/v1/feature-modules/features/BANQUET_PROPOSALS_MILESTONES/toggle`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ enabled: true }),
      }
    );
    assert.equal(enableRes.status, 200);

    const restoredRes = await fetch(`${base}/api/v1/banquet-proposals/overview`, { headers });
    assert.equal(restoredRes.status, 200);
  } finally {
    child.kill('SIGTERM');
  }
});
