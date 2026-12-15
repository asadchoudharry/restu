import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  advanceDepositSlipStatus,
  createCashDepositSlip,
  getTenantTreasuryState,
  importBankStatementLine,
  manualMatchStatementLine,
  upsertPnlBudgetRow,
} from '../server/services/treasury-reconciliation-engine.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 32 Unit: Bank Statement Auto-Match, Bank Fee GL Adjustment, CIT Deposit Lifecycle & P&L Variance Alerts', () => {
  const db = createInitialDatabase();
  const state = getTenantTreasuryState(`test-phase32-${Date.now()}`);

  // Seed a balanced bank inflow journal to verify exact integer-paisa auto-matching
  db.journals.unshift({
    id: 'jrn-pos-card-991',
    ref: 'SETTLE-991',
    sourceModule: 'POS_SETTLEMENT',
    createdAt: new Date().toISOString(),
    description: 'Card Terminal Batch Settlement',
    balanced: true,
    lines: [
      { accountCode: '1010', accountName: 'Bank Operating Account', debitPaisa: 1_250_000, creditPaisa: 0 },
      { accountCode: '1100', accountName: 'Card Clearing Receivable', debitPaisa: 0, creditPaisa: 1_250_000 },
    ],
  });

  // 1. Exact integer-paisa CREDIT should auto-match
  const autoRes = importBankStatementLine(state, db, {
    bankName: 'Meezan Bank',
    accountLast4: '4401',
    reference: 'SETTLE-991',
    description: 'POS Card Batch',
    direction: 'CREDIT',
    amountPaisa: 1_250_000,
  });
  assert.equal(autoRes.ok, true);
  if (!autoRes.ok) return;
  assert.equal(autoRes.line.status, 'AUTO_MATCHED');
  assert.equal(autoRes.line.matchedJournalId, 'jrn-pos-card-991');

  // 2. Unmatched DEBIT bank fee -> postBankFee creates balanced Dr 5410 / Cr 1010 journal
  const feeImport = importBankStatementLine(state, db, {
    bankName: 'Meezan Bank',
    description: 'Monthly Merchant MDR Fee',
    direction: 'DEBIT',
    amountPaisa: 185_000,
  });
  assert.equal(feeImport.ok, true);
  if (!feeImport.ok) return;
  assert.equal(feeImport.line.status, 'UNMATCHED');

  const feeMatch = manualMatchStatementLine(state, db, feeImport.line.id, { postBankFee: true });
  assert.equal(feeMatch.ok, true);
  if (feeMatch.ok) {
    assert.equal(feeMatch.line.status, 'MANUAL_MATCHED');
    const jrn = db.journals[0]!;
    assert.equal(jrn.id, feeMatch.journalId);
    assert.equal(jrn.balanced, true);
    assert.equal(jrn.lines.reduce((s, l) => s + l.debitPaisa, 0), 185_000);
    assert.equal(jrn.lines.reduce((s, l) => s + l.creditPaisa, 0), 185_000);
  }

  // Duplicate match blocked
  const dupMatch = manualMatchStatementLine(state, db, feeImport.line.id, { postBankFee: true });
  assert.equal(dupMatch.ok, false);

  // 3. CIT Deposit Slip: PREPARED -> IN_TRANSIT -> DEPOSITED (posts Dr 1010 / Cr 1000)
  const slipRes = createCashDepositSlip(state, {
    bankName: 'HBL Corporate',
    cashAmountPaisa: 15_000_000,
    preparedBy: 'Branch Manager',
  });
  assert.equal(slipRes.ok, true);
  if (!slipRes.ok) return;
  assert.equal(slipRes.slip.status, 'PREPARED');

  const step1 = advanceDepositSlipStatus(state, db, slipRes.slip.id);
  assert.equal(step1.ok, true);
  if (step1.ok) assert.equal(step1.slip.status, 'IN_TRANSIT');

  const step2 = advanceDepositSlipStatus(state, db, slipRes.slip.id);
  assert.equal(step2.ok, true);
  if (step2.ok) {
    assert.equal(step2.slip.status, 'DEPOSITED');
    assert.ok(step2.journalId);
    const jrn = db.journals[0]!;
    assert.equal(jrn.id, step2.journalId);
    assert.equal(jrn.lines[0]!.accountCode, '1010');
    assert.equal(jrn.lines[1]!.accountCode, '1000');
    assert.equal(jrn.lines[0]!.debitPaisa, 15_000_000);
    assert.equal(jrn.lines[1]!.creditPaisa, 15_000_000);
  }

  // Re-advancing DEPOSITED blocked
  const step3 = advanceDepositSlipStatus(state, db, slipRes.slip.id);
  assert.equal(step3.ok, false);

  // 4. Monthly P&L Budget vs Actual variance levels
  const onTrack = upsertPnlBudgetRow(state, {
    periodLabel: '2026-12',
    category: 'RENT_OVERHEAD',
    budgetPaisa: 20_000_000,
    actualPaisa: 19_500_000,
  });
  assert.equal(onTrack.ok, true);
  if (onTrack.ok) assert.equal(onTrack.row.alertLevel, 'ON_TRACK');

  const critical = upsertPnlBudgetRow(state, {
    periodLabel: '2026-12',
    category: 'FOOD_COGS',
    budgetPaisa: 40_000_000,
    actualPaisa: 46_000_000, // +15%
  });
  assert.equal(critical.ok, true);
  if (critical.ok) {
    assert.equal(critical.row.alertLevel, 'CRITICAL');
    assert.equal(critical.row.variancePct, 15);
  }
});

test('Phase 32 Live HTTP E2E: Fail-Closed Auth, Bank Recon + Fee GL, CIT Vault Advance, P&L Alerts & Role Guard', async () => {
  const port = 7800 + Math.floor(Math.random() * 400);
  const secret = 'phase32-live-e2e-signing-secret-32chars!!';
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
        // wait
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(ready, true, 'Server should boot and pass /api/health');

    // 1. Fail-closed unauthenticated check
    const unauth = await fetch(`${base}/api/v1/treasury-recon/overview`);
    assert.equal(unauth.status, 401);

    const adminCookie = signZillBillCookie(
      {
        uid: 'owner-phase32',
        email: 'owner@zillbill.pk',
        tenantId: 'rektrs-flagship',
        name: 'Owner Admin',
        role: 'OWNER',
        iat: Date.now(),
        exp: Date.now() + 3600_000,
      },
      secret
    );

    const cashierCookie = signZillBillCookie(
      {
        uid: 'cashier-phase32',
        email: 'cashier@zillbill.pk',
        tenantId: 'rektrs-flagship',
        name: 'POS Cashier',
        role: 'CASHIER',
        iat: Date.now(),
        exp: Date.now() + 3600_000,
      },
      secret
    );

    // 2. Import unmatched bank fee line & reconcile via postBankFee
    const impRes = await fetch(`${base}/api/v1/treasury-recon/statement-lines`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie, Origin: base },
      body: JSON.stringify({
        bankName: 'Meezan Bank',
        accountLast4: '8821',
        description: 'Merchant Card MDR Charges',
        direction: 'DEBIT',
        amountPaisa: 345_000,
      }),
    });
    assert.equal(impRes.status, 201);
    const impBody = await impRes.json();
    assert.equal(impBody.ok, true);
    assert.equal(impBody.line.status, 'UNMATCHED');

    const matchRes = await fetch(`${base}/api/v1/treasury-recon/statement-lines/${impBody.line.id}/match`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie, Origin: base },
      body: JSON.stringify({ postBankFee: true }),
    });
    assert.equal(matchRes.status, 200);
    const matchBody = await matchRes.json();
    assert.equal(matchBody.line.status, 'MANUAL_MATCHED');
    assert.ok(matchBody.journalId);

    // Duplicate match -> 409
    const dupRes = await fetch(`${base}/api/v1/treasury-recon/statement-lines/${impBody.line.id}/match`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie, Origin: base },
      body: JSON.stringify({ postBankFee: true }),
    });
    assert.equal(dupRes.status, 409);

    // 3. Cashier can prepare deposit slip (tillRoles), admin advances to DEPOSITED
    const slipRes = await fetch(`${base}/api/v1/treasury-recon/deposit-slips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cashierCookie, Origin: base },
      body: JSON.stringify({
        bankName: 'HBL Main Branch',
        branchSafeLabel: 'Counter Drop Safe #2',
        cashAmountPaisa: 12_500_000,
      }),
    });
    assert.equal(slipRes.status, 201);
    const slipBody = await slipRes.json();
    assert.equal(slipBody.slip.status, 'PREPARED');

    const adv1 = await fetch(`${base}/api/v1/treasury-recon/deposit-slips/${slipBody.slip.id}/advance`, {
      method: 'PATCH',
      headers: { Cookie: adminCookie, Origin: base },
    });
    assert.equal(adv1.status, 200);
    assert.equal((await adv1.json()).slip.status, 'IN_TRANSIT');

    const adv2 = await fetch(`${base}/api/v1/treasury-recon/deposit-slips/${slipBody.slip.id}/advance`, {
      method: 'PATCH',
      headers: { Cookie: adminCookie, Origin: base },
    });
    assert.equal(adv2.status, 200);
    const adv2Body = await adv2.json();
    assert.equal(adv2Body.slip.status, 'DEPOSITED');
    assert.ok(adv2Body.journalId);

    // 4. Invalid budget payload rejected with 400, and already-deposited slip re-advance returns 409
    const badBudget = await fetch(`${base}/api/v1/treasury-recon/budgets`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie, Origin: base },
      body: JSON.stringify({
        periodLabel: '2026-12',
        category: 'FOOD_COGS',
        budgetPaisa: 0,
        actualPaisa: 58_000_000,
      }),
    });
    assert.equal(badBudget.status, 400);

    const reAdv = await fetch(`${base}/api/v1/treasury-recon/deposit-slips/${slipBody.slip.id}/advance`, {
      method: 'PATCH',
      headers: { Cookie: adminCookie, Origin: base },
    });
    assert.equal(reAdv.status, 409);

    // Admin sets over-budget P&L row
    const adminBudget = await fetch(`${base}/api/v1/treasury-recon/budgets`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie, Origin: base },
      body: JSON.stringify({
        periodLabel: '2026-12',
        category: 'FOOD_COGS',
        budgetPaisa: 50_000_000,
        actualPaisa: 58_000_000,
      }),
    });
    assert.equal(adminBudget.status, 200);
    assert.equal((await adminBudget.json()).row.alertLevel, 'CRITICAL');

    // 5. Overview KPI verification
    const ovRes = await fetch(`${base}/api/v1/treasury-recon/overview`, {
      headers: { Cookie: adminCookie, Origin: base },
    });
    assert.equal(ovRes.status, 200);
    const ov = await ovRes.json();
    assert.equal(ov.kpis.matchRatePct, 100);
    assert.equal(ov.kpis.depositedCashPaisa, 12_500_000);
    assert.equal(ov.kpis.overBudgetAlertsCount, 1);
  } finally {
    child.kill('SIGTERM');
  }
});
