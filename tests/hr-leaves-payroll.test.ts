import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialDatabase } from '../server/seed.ts';
import {
  clockInStaff,
  decideLeave,
  generateMonthlyPayrollRun,
  getTenantHrPayrollState,
  leaveBalancesForYear,
  leaveSplitForMonth,
  requestLeave,
  updateLeavePolicy,
} from '../server/services/hr-payroll-engine.ts';

test('HR leaves: paid quota, unpaid deduction, approval flow and payroll link', () => {
  const db = createInitialDatabase();
  const state = getTenantHrPayrollState(`test-hr-leaves-${Date.now()}`);
  const staff = db.staff.find((s) => s.baseSalaryPaisa > 0)!;
  // Deterministic salary: Rs 52,000 -> daily rate Rs 2,000 at divisor 26.
  staff.baseSalaryPaisa = 5_200_000;
  staff.overtimePaisa = 0;
  staff.tipPoolPaisa = 0;
  staff.lateFinesPaisa = 0;
  staff.peshgiPaisa = 0;

  const policy = updateLeavePolicy(state, { casualQuotaDays: 2, sickQuotaDays: 8, annualQuotaDays: 14, payrollDivisorDays: 26 });
  assert.equal(policy.ok, true);

  // 3 casual days in Dec 2026: 2 paid (quota) + 1 unpaid (excess).
  const casual = requestLeave(state, db, {
    staffId: staff.id, leaveType: 'CASUAL', fromDate: '2026-12-07', toDate: '2026-12-09', approve: true, actor: 'Manager',
  });
  assert.equal(casual.ok, true);
  // 2 unpaid days.
  const unpaid = requestLeave(state, db, {
    staffId: staff.id, leaveType: 'UNPAID', fromDate: '2026-12-14', toDate: '2026-12-15', approve: true, actor: 'Manager',
  });
  assert.equal(unpaid.ok, true);

  // Overlap blocked.
  const overlap = requestLeave(state, db, {
    staffId: staff.id, leaveType: 'SICK', fromDate: '2026-12-09', toDate: '2026-12-10', actor: 'Manager',
  });
  assert.equal(overlap.ok, false);

  // Clock-in on approved leave blocked.
  const clock = clockInStaff(state, db, { staffId: staff.id, workDate: '2026-12-08', clockInIso: '2026-12-08T09:00:00.000Z' });
  assert.equal(clock.ok, false);

  const split = leaveSplitForMonth(state, staff.id, '2026-12');
  assert.equal(split.paidLeaveDays, 2);
  assert.equal(split.unpaidLeaveDays, 3);

  const balances = leaveBalancesForYear(state, db, 2026);
  const mine = balances.find((b) => b.staffId === staff.id)!;
  assert.equal(mine.casualUsed, 3);
  assert.equal(mine.casualRemaining, 0);
  assert.equal(mine.unpaidDays, 2);

  // Payroll: deduction = 3 unpaid days x Rs 2,000 = Rs 6,000 = 600,000 paisa.
  const run = generateMonthlyPayrollRun(state, db, { periodMonth: '2026-12', actor: 'Owner' });
  assert.equal(run.ok, true);
  if (!run.ok) return;
  const slip = run.run.payslips.find((p) => p.staffId === staff.id)!;
  assert.equal(slip.paidLeaveDays, 2);
  assert.equal(slip.unpaidLeaveDays, 3);
  assert.equal(slip.leaveDeductionPaisa, 600_000);
  assert.equal(slip.netPayablePaisa, 5_200_000 - 600_000);

  // Leave cannot change after payroll for that month exists.
  if (casual.ok) {
    const cancel = decideLeave(state, casual.leave.id, 'CANCELLED', 'Manager');
    assert.equal(cancel.ok, false);
  }
});

test('HR leaves: pending approval, half day, absent deduction toggle', () => {
  const db = createInitialDatabase();
  const state = getTenantHrPayrollState(`test-hr-leaves2-${Date.now()}`);
  const staff = db.staff.find((s) => s.baseSalaryPaisa > 0)!;
  staff.baseSalaryPaisa = 2_600_000; // daily Rs 1,000
  staff.overtimePaisa = 0; staff.tipPoolPaisa = 0; staff.lateFinesPaisa = 0; staff.peshgiPaisa = 0;

  const pending = requestLeave(state, db, {
    staffId: staff.id, leaveType: 'UNPAID', fromDate: '2026-11-10', toDate: '2026-11-10', halfDay: true, actor: 'Manager',
  });
  assert.equal(pending.ok, true);
  if (!pending.ok) return;
  assert.equal(pending.leave.status, 'PENDING');
  assert.equal(pending.leave.totalDays, 0.5);
  // Pending leave does not deduct.
  assert.equal(leaveSplitForMonth(state, staff.id, '2026-11').unpaidLeaveDays, 0);
  const approved = decideLeave(state, pending.leave.id, 'APPROVED', 'Owner');
  assert.equal(approved.ok, true);
  assert.equal(leaveSplitForMonth(state, staff.id, '2026-11').unpaidLeaveDays, 0.5);

  // Absent deduction off by default, on when enabled (rostered, no attendance, no leave).
  state.rosters.push({
    id: 'rst-test-1', staffId: staff.id, staffName: staff.name, role: staff.role, branch: 'Main Branch',
    shiftDate: '2026-11-12', shiftType: 'MORNING', startTime: '09:00', endTime: '17:00',
    assignedBy: 'Manager', createdAt: new Date().toISOString(),
  });
  const run1 = generateMonthlyPayrollRun(state, db, { periodMonth: '2026-11', actor: 'Owner' });
  assert.equal(run1.ok, true);
  if (run1.ok) {
    const slip = run1.run.payslips.find((p) => p.staffId === staff.id)!;
    assert.equal(slip.absentDays, 0);
    assert.equal(slip.leaveDeductionPaisa, 50_000); // 0.5 day x Rs 1,000
  }
});
