import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  advancePayrollRunStatus,
  assignShiftRoster,
  clockInStaff,
  clockOutStaff,
  generateMonthlyPayrollRun,
  getTenantHrPayrollState,
  issueSalaryAdvance,
} from '../server/services/hr-payroll-engine.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 24 Unit: Shift Conflict Guard, Late/OT Attendance, Peshgi Cap & Automated Payroll Disbursement', () => {
  const db = createInitialDatabase();
  const state = getTenantHrPayrollState(`test-phase24-${Date.now()}`);
  const staff = db.staff.find((s) => s.baseSalaryPaisa > 0)!;

  // 1. Shift roster + overlap conflict guard
  const r1 = assignShiftRoster(state, db, {
    staffId: staff.id,
    shiftDate: '2026-12-15',
    shiftType: 'MORNING',
    startTime: '09:00',
    endTime: '17:00',
    actor: 'Manager',
  });
  assert.equal(r1.ok, true);

  const rDup = assignShiftRoster(state, db, {
    staffId: staff.id,
    shiftDate: '2026-12-15',
    shiftType: 'EVENING',
    actor: 'Manager',
  });
  assert.equal(rDup.ok, false, 'Duplicate shift on same date must be blocked');

  // 2. Attendance: 30 mins late + 10 hours worked (2 hours OT)
  const cin = clockInStaff(state, db, {
    staffId: staff.id,
    method: 'BIOMETRIC',
    workDate: '2026-12-15',
    clockInIso: '2026-12-15T09:30:00.000Z',
    scheduledStartTime: '09:00',
  });
  assert.equal(cin.ok, true);
  if (!cin.ok) return;
  assert.equal(cin.log.lateMinutes, 30);
  assert.ok(cin.log.latePenaltyPaisa > 0);

  const cout = clockOutStaff(state, db, {
    attendanceId: cin.log.id,
    clockOutIso: '2026-12-15T19:30:00.000Z',
  });
  assert.equal(cout.ok, true);
  if (cout.ok) {
    assert.equal(cout.log.workedMinutes, 600);
    assert.equal(cout.log.overtimeMinutes, 120);
    assert.ok(cout.log.overtimePayPaisa > 0);
  }

  // 3. Peshgi cap guard + valid advance
  const overCap = issueSalaryAdvance(state, db, {
    staffId: staff.id,
    kind: 'PESHGI',
    principalPaisa: staff.baseSalaryPaisa, // > 75% cap
    actor: 'Owner',
  });
  assert.equal(overCap.ok, false, 'Peshgi above 75% of base salary must be blocked');

  const adv = issueSalaryAdvance(state, db, {
    staffId: staff.id,
    kind: 'PESHGI',
    principalPaisa: 500_000, // 5,000 PKR
    installmentsTotal: 1,
    actor: 'Owner',
  });
  assert.equal(adv.ok, true);

  // 4. Monthly Payroll Run + Disbursement auto-settles advance
  const run = generateMonthlyPayrollRun(state, db, { periodMonth: '2026-12', actor: 'Owner' });
  assert.equal(run.ok, true);
  if (!run.ok) return;
  assert.ok(run.run.payslips.length >= 1);
  assert.equal(
    run.run.journalSummary.debitSalariesExpensePaisa,
    run.run.journalSummary.creditAdvancesRecoveredPaisa + run.run.journalSummary.creditCashBankPayablePaisa,
    'Payroll double-entry journal summary must balance Dr === Cr'
  );

  const disb = advancePayrollRunStatus(state, run.run.id, 'DISBURSED');
  assert.equal(disb.ok, true);
  if (disb.ok) {
    assert.ok(disb.run.disbursementRef?.startsWith('DISB-202612-'));
    assert.equal(state.advances[0].status, 'SETTLED', 'Single-installment Peshgi must settle on disbursement');
    assert.equal(state.advances[0].remainingPaisa, 0);
  }
});

test('Phase 24 Live HTTP E2E: Fail-Closed Auth, Roster, Attendance, Peshgi & Monthly Payroll Disbursement', async () => {
  const port = 4600 + Math.floor(Math.random() * 400);
  const secret = 'phase24-live-e2e-signing-secret-32chars!!';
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
    assert.ok(ready, 'Express server must boot cleanly for Phase 24 E2E');

    // 1. Fail-closed check
    const unauth = await fetch(`${base}/api/v1/hr-payroll/overview`);
    assert.equal(unauth.status, 401, 'Unauthenticated /hr-payroll/overview must return 401');

    const ownerCookie = signZillBillCookie(
      {
        uid: 'owner-e2e-24',
        email: 'owner@restaurant.pk',
        name: 'HR Owner',
        master_admin: false,
        exp: Date.now() + 3600_000,
      },
      secret
    );

    const ctxRes = await fetch(`${base}/api/v1/session/context`, { headers: { Cookie: ownerCookie } });
    assert.equal(ctxRes.status, 200);
    const ctxJson = (await ctxRes.json()) as { staff: Array<{ id: string }> };
    const staffId = ctxJson.staff[0]?.id;
    assert.ok(staffId, 'Staff list must contain at least one member');

    // 2. Assign Shift Roster
    const rRes = await fetch(`${base}/api/v1/hr-payroll/roster`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ staffId, shiftDate: '2026-12-20', shiftType: 'EVENING' }),
    });
    assert.equal(rRes.status, 201, `Assign roster must return 201 (got ${rRes.status})`);

    // 3. Clock In & Clock Out
    const inRes = await fetch(`${base}/api/v1/hr-payroll/attendance/clock-in`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ staffId, method: 'PIN_TERMINAL', workDate: '2026-12-20' }),
    });
    assert.equal(inRes.status, 201);
    const inJson = (await inRes.json()) as { log: { id: string } };

    const outRes = await fetch(`${base}/api/v1/hr-payroll/attendance/${inJson.log.id}/clock-out`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({}),
    });
    assert.equal(outRes.status, 200);

    // 4. Issue Peshgi Advance
    const advRes = await fetch(`${base}/api/v1/hr-payroll/advances`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ staffId, kind: 'PESHGI', principalPaisa: 300_000, installmentsTotal: 1 }),
    });
    assert.equal(advRes.status, 201);

    // 5. Generate & Disburse Monthly Payroll
    const prRes = await fetch(`${base}/api/v1/hr-payroll/payroll/run`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ periodMonth: '2026-12' }),
    });
    assert.equal(prRes.status, 201);
    const prJson = (await prRes.json()) as { run: { id: string } };

    const disbRes = await fetch(`${base}/api/v1/hr-payroll/payroll/${prJson.run.id}/status`, {
      method: 'PATCH',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ status: 'DISBURSED' }),
    });
    assert.equal(disbRes.status, 200);
    const disbJson = (await disbRes.json()) as { run: { disbursementRef?: string } };
    assert.ok(disbJson.run.disbursementRef?.startsWith('DISB-202612-'));

    // 6. Verify Overview
    const ovRes = await fetch(`${base}/api/v1/hr-payroll/overview`, { headers: { Cookie: ownerCookie } });
    assert.equal(ovRes.status, 200);
    const ovJson = (await ovRes.json()) as { stats: { rostersCount: number; payrollRunsCount: number } };
    assert.equal(ovJson.stats.rostersCount, 1);
    assert.equal(ovJson.stats.payrollRunsCount, 1);
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
  }
});
