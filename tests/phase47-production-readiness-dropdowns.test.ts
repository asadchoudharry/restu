import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  addRegisteredBankAccount,
  buildDropdownCatalog,
  runProductionReadinessAudit,
} from '../server/services/production-readiness-audit.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 47 Unit: Production Readiness Audit, GL Integrity & Traceable Bank Dropdown Registry', () => {
  const db = createInitialDatabase();
  const tid = `unit-p47-${Date.now()}`;

  const audit = runProductionReadinessAudit(tid, db);
  assert.ok(audit.totalChecks >= 9);
  assert.ok(audit.dropdownCatalog.bankAccounts.length >= 3);
  assert.ok(audit.dropdownCatalog.coaAccounts.length >= 10);

  // Register new bank account -> appears in dropdown catalog
  const added = addRegisteredBankAccount(tid, {
    bankName: 'UBL Ameen',
    accountTitle: 'Lahore DHA Escrow',
    accountLast4: '7741',
    branchName: 'DHA Phase 6',
  });
  assert.equal(added.ok, true);

  // Duplicate bank account blocked with 409
  const dup = addRegisteredBankAccount(tid, {
    bankName: 'UBL Ameen',
    accountTitle: 'Duplicate',
    accountLast4: '7741',
  });
  assert.equal(dup.ok, false);
  if (!dup.ok) assert.equal(dup.status, 409);

  const catalog = buildDropdownCatalog(tid, db);
  assert.ok(catalog.bankAccounts.some((b) => b.bankName === 'UBL Ameen' && b.accountLast4 === '7741'));
});

test('Phase 47 Live HTTP E2E: Readiness Audit, Bank Registry 409 & Modular ON/OFF Isolation', async () => {
  const port = 44547;
  const secret = 'phase47-test-signing-secret-32chars!!';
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
    assert.equal(ready, true, 'Server must boot cleanly for Phase 47 E2E');

    const unauth = await fetch(`${base}/api/v1/production-readiness/audit`);
    assert.equal(unauth.status, 401);

    const cookie = signZillBillCookie(
      {
        uid: 'owner-phase47',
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

    const auditRes = await fetch(`${base}/api/v1/production-readiness/audit`, { headers });
    assert.equal(auditRes.status, 200);
    const auditBody = (await auditRes.json()) as { ok: boolean; scorePct: number; checks: Array<{ id: string }> };
    assert.equal(auditBody.ok, true);
    assert.ok(auditBody.checks.length >= 9);

    // Add Bank Account -> 201, Duplicate -> 409
    const addRes = await fetch(`${base}/api/v1/production-readiness/bank-accounts`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        bankName: 'Faysal Bank',
        accountTitle: 'Main Branch Clearing',
        accountLast4: '9102',
      }),
    });
    assert.equal(addRes.status, 201);

    const dupRes = await fetch(`${base}/api/v1/production-readiness/bank-accounts`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        bankName: 'Faysal Bank',
        accountTitle: 'Duplicate',
        accountLast4: '9102',
      }),
    });
    assert.equal(dupRes.status, 409);

    // Dropdown catalog returns registered banks
    const catRes = await fetch(`${base}/api/v1/production-readiness/dropdown-catalog`, { headers });
    assert.equal(catRes.status, 200);
    const catBody = (await catRes.json()) as { bankAccounts: Array<{ bankName: string }> };
    assert.ok(catBody.bankAccounts.some((b) => b.bankName === 'Faysal Bank'));

    // Phase 39 Modular ON/OFF Isolation
    const disableRes = await fetch(
      `${base}/api/v1/feature-modules/features/PRODUCTION_READINESS_AUDIT/toggle`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ enabled: false }),
      }
    );
    assert.equal(disableRes.status, 200);

    const blockedRes = await fetch(`${base}/api/v1/production-readiness/audit`, { headers });
    assert.equal(blockedRes.status, 403);

    // Restore
    const enableRes = await fetch(
      `${base}/api/v1/feature-modules/features/PRODUCTION_READINESS_AUDIT/toggle`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ enabled: true }),
      }
    );
    assert.equal(enableRes.status, 200);
  } finally {
    child.kill('SIGTERM');
  }
});
