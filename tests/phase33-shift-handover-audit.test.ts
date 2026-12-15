import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  approveShiftHandover,
  computeDenominationPaisa,
  getTenantShiftAuditState,
  logLossPreventionAlert,
  queueWhatsAppLossPreventionDigest,
  resolveLossPreventionAlert,
  submitBlindShiftHandover,
} from '../server/services/shift-handover-audit-engine.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 33 Unit: Blind Denomination Count, Auto LP Alert, Balanced Over/Short GL & WhatsApp Digest', () => {
  const db = createInitialDatabase();
  const state = getTenantShiftAuditState(`test-phase33-${Date.now()}`);

  // 1. Exact denomination math
  const denom = computeDenominationPaisa({ n5000: 4, n1000: 3, n500: 1, n100: 5 });
  assert.equal(denom.totalPaisa, 2_400_000); // PKR 24,000

  // 2. Submit blind handover with PKR 1,500 shortage -> triggers AUDIT_REQUIRED + auto LP alert
  const sub = submitBlindShiftHandover(state, {
    branchCode: 'LHR-DHA',
    shiftLabel: 'EVENING',
    outgoingStaffName: 'Bilal',
    incomingStaffName: 'Usman',
    denominations: { n5000: 4, n1000: 3, n500: 1 }, // PKR 23,500 = 2,350,000 paisa
    expectedCashPaisa: 2_500_000, // PKR 25,000 -> shortage -150,000 paisa (-PKR 1,500)
  });
  assert.equal(sub.ok, true);
  if (!sub.ok) return;
  assert.equal(sub.handover.variancePaisa, -150_000);
  assert.equal(sub.handover.severity, 'AUDIT_REQUIRED');
  assert.ok(sub.autoAlert);
  assert.equal(sub.autoAlert.category, 'CASH_SHORTAGE');

  // 3. Approve handover -> posts balanced Dr 5420 / Cr 1000 GL journal
  const app = approveShiftHandover(state, db, sub.handover.id, { approvedBy: 'Branch Manager' });
  assert.equal(app.ok, true);
  if (app.ok) {
    assert.equal(app.handover.status, 'APPROVED');
    assert.ok(app.journalId);
    const jrn = db.journals[0]!;
    assert.equal(jrn.id, app.journalId);
    assert.equal(jrn.lines[0]!.accountCode, '5420');
    assert.equal(jrn.lines[1]!.accountCode, '1000');
    assert.equal(jrn.lines[0]!.debitPaisa, 150_000);
    assert.equal(jrn.lines[1]!.creditPaisa, 150_000);
  }

  // Double-approve blocked
  const dupApp = approveShiftHandover(state, db, sub.handover.id, { approvedBy: 'Owner' });
  assert.equal(dupApp.ok, false);

  // 4. Manual alert + resolve + double-resolve blocked
  const manAlert = logLossPreventionAlert(state, {
    branchCode: 'LHR-DHA',
    category: 'EXCESSIVE_VOIDS',
    severity: 'HIGH',
    staffName: 'Cashier 2',
    amountAtRiskPaisa: 320_000,
    detail: '4 post-KOT voids in 30 mins',
  });
  assert.equal(manAlert.ok, true);
  if (!manAlert.ok) return;

  const resAlert = resolveLossPreventionAlert(state, manAlert.alert.id, { resolvedBy: 'Owner' });
  assert.equal(resAlert.ok, true);
  const dupRes = resolveLossPreventionAlert(state, manAlert.alert.id, { resolvedBy: 'Owner' });
  assert.equal(dupRes.ok, false);

  // 5. WhatsApp digest dispatch + phone validation
  const badPhone = queueWhatsAppLossPreventionDigest(state, {
    recipientPhone: '123',
    brandName: 'Zill Bill Flagship',
    dispatchedBy: 'Owner',
  });
  assert.equal(badPhone.ok, false);

  const okDigest = queueWhatsAppLossPreventionDigest(state, {
    recipientPhone: '+923001234567',
    brandName: 'Zill Bill Flagship',
    dispatchedBy: 'Owner',
  });
  assert.equal(okDigest.ok, true);
  if (okDigest.ok) {
    assert.equal(okDigest.dispatch.status, 'QUEUED_FOR_SENDQON');
    assert.equal(okDigest.dispatch.openAlertsIncluded, 1); // autoAlert still open
  }
});

test('Phase 33 Live HTTP E2E: Fail-Closed Auth, Blind Handover + GL Sign-Off, LP Resolve & WhatsApp Digest', async () => {
  const port = 8200 + Math.floor(Math.random() * 400);
  const secret = 'phase33-live-e2e-signing-secret-32chars!!';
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
    assert.equal(ready, true, 'Server must boot cleanly for Phase 33 E2E');

    // 1. Fail-closed unauthenticated check
    const unauth = await fetch(`${base}/api/v1/shift-audit/overview`);
    assert.equal(unauth.status, 401);

    const cookie = signZillBillCookie(
      {
        uid: 'owner-phase33',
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

    // 2. Submit blind handover with PKR 2,000 shortage -> auto LP alert
    const subRes = await fetch(`${base}/api/v1/shift-audit/handovers`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        branchCode: 'ISB-F7',
        shiftLabel: 'NIGHT',
        outgoingStaffName: 'Hamza',
        incomingStaffName: 'Salman',
        denominations: { n5000: 3, n1000: 3 }, // PKR 18,000
        expectedCashPaisa: 2_000_000, // PKR 20,000 -> -200,000 paisa shortage
      }),
    });
    assert.equal(subRes.status, 201);
    const subBody = await subRes.json();
    assert.equal(subBody.handover.severity, 'AUDIT_REQUIRED');
    assert.ok(subBody.autoAlert?.id);

    // 3. Approve handover -> 200 + GL journalId; duplicate approve -> 409
    const appRes = await fetch(`${base}/api/v1/shift-audit/handovers/${subBody.handover.id}/approve`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ resolutionNote: 'Verified short count' }),
    });
    assert.equal(appRes.status, 200);
    assert.ok((await appRes.json()).journalId);

    const dupApp = await fetch(`${base}/api/v1/shift-audit/handovers/${subBody.handover.id}/approve`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({}),
    });
    assert.equal(dupApp.status, 409);

    // 4. Resolve auto LP alert -> 200; duplicate resolve -> 409
    const resAlert = await fetch(`${base}/api/v1/shift-audit/alerts/${subBody.autoAlert.id}/resolve`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ resolutionAction: 'Deduction logged with HR' }),
    });
    assert.equal(resAlert.status, 200);

    const dupResolve = await fetch(`${base}/api/v1/shift-audit/alerts/${subBody.autoAlert.id}/resolve`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({}),
    });
    assert.equal(dupResolve.status, 409);

    // 5. WhatsApp digest: invalid phone -> 400, valid -> 201
    const badWa = await fetch(`${base}/api/v1/shift-audit/whatsapp-digest/send`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ recipientPhone: 'bad' }),
    });
    assert.equal(badWa.status, 400);

    const okWa = await fetch(`${base}/api/v1/shift-audit/whatsapp-digest/send`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ recipientPhone: '+923009876543' }),
    });
    assert.equal(okWa.status, 201);

    // 6. Overview KPI verification
    const ov = await (await fetch(`${base}/api/v1/shift-audit/overview`, { headers })).json();
    assert.equal(ov.kpis.totalHandovers, 1);
    assert.equal(ov.kpis.pendingSignOffs, 0);
    assert.equal(ov.kpis.netVariancePaisa, -200_000);
    assert.equal(ov.kpis.openAlertsCount, 0);
    assert.equal(ov.kpis.digestsSentCount, 1);
  } finally {
    child.kill('SIGTERM');
  }
});
