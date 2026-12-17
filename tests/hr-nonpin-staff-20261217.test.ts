import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bulkMarkAttendance,
  createEmployee,
  employeeDirectory,
  generateMonthlyPayrollRun,
  importEmployees,
  requestLeave,
  updateEmployee,
  DEFAULT_LEAVE_POLICY,
  type TenantHrPayrollState,
} from '../server/services/hr-payroll-engine.ts';
import type { RektrsDatabase } from '../server/seed.ts';

function makeDb(): RektrsDatabase {
  return {
    branchName: 'Main Branch',
    staff: [
      {
        id: 'owner-1', name: 'Owner', role: 'OWNER', status: 'ACTIVE', pinHash: 'x', systemAccess: true,
        pinAttempts: 0, branch: 'Main Branch', baseSalaryPaisa: 0, overtimePaisa: 0, tipPoolPaisa: 0,
        lateFinesPaisa: 0, peshgiPaisa: 0, shiftBlock: 'General',
      },
    ],
  } as unknown as RektrsDatabase;
}
function makeState(): TenantHrPayrollState {
  return { rosters: [], attendance: [], advances: [], payrollRuns: [], leaves: [], leavePolicy: { ...DEFAULT_LEAVE_POLICY } };
}

test('cleaner added without PIN: HR record only, no login fields', () => {
  const db = makeDb();
  const r = createEmployee(db, { name: 'Ali Raza', phone: '03001234567', designation: 'Cleaner', baseSalaryPaisa: 4_000_000 });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.employee.systemAccess, false);
  assert.equal(r.employee.pinHash, undefined);
  assert.equal(r.employee.pin, undefined);
  assert.equal(r.employee.role, 'STAFF');
  assert.equal(r.employee.department, 'Cleaning & Housekeeping');
  assert.equal(r.employee.employeeCode, 'EMP-001');
  assert.ok(r.warnings.some((w) => w.includes('Documents Pending')));
  const dir = employeeDirectory(db);
  assert.equal(dir.headcount.withoutPin, 1);
  assert.equal(dir.headcount.cleaning, 1);
});

test('kitchen helper requires medical certificate; duplicate phone warned', () => {
  const db = makeDb();
  createEmployee(db, { name: 'A', phone: '03001111111', designation: 'Kitchen Helper', baseSalaryPaisa: 3_500_000 });
  const r = createEmployee(db, { name: 'B', phone: '03001111111', designation: 'Kitchen Helper', baseSalaryPaisa: 3_500_000, cnic: '35202-1234567-1' });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.employee.medicalCertificateRequired, true);
  assert.ok(r.warnings.some((w) => w.includes('Medical Fitness')));
  assert.ok(r.warnings.some((w) => w.includes('phone')));
});

test('bulk attendance + unpaid leave feed monthly payroll deduction', () => {
  const db = makeDb(); const state = makeState();
  const r = createEmployee(db, { name: 'Janitor Ramzan', phone: '03002222222', designation: 'Janitor', baseSalaryPaisa: 5_200_000, cnic: '35202-7654321-1' });
  assert.equal(r.ok, true); if (!r.ok) return;
  const id = r.employee.id;
  const bulk = bulkMarkAttendance(state, db, {
    workDate: '2026-12-10', actor: 'Supervisor',
    entries: [{ staffId: id, status: 'ABSENT' }],
  });
  assert.equal(bulk.ok, true);
  // Re-mark same day replaces, does not duplicate.
  bulkMarkAttendance(state, db, { workDate: '2026-12-10', actor: 'Supervisor', entries: [{ staffId: id, status: 'PRESENT' }] });
  assert.equal(state.attendance.filter((a) => a.staffId === id).length, 1);
  bulkMarkAttendance(state, db, { workDate: '2026-12-10', actor: 'Supervisor', entries: [{ staffId: id, status: 'ABSENT' }] });
  const leave = requestLeave(state, db, { staffId: id, leaveType: 'UNPAID', fromDate: '2026-12-12', toDate: '2026-12-12', approve: true, actor: 'Owner' });
  assert.equal(leave.ok, true);
  const run = generateMonthlyPayrollRun(state, db, { periodMonth: '2026-12', actor: 'Owner' });
  assert.equal(run.ok, true); if (!run.ok) return;
  const slip = run.run.payslips.find((p) => p.staffId === id)!;
  // Rs 52,000 / 26 = Rs 2,000/day; 1 absent + 1 unpaid leave = Rs 4,000 deduction.
  assert.equal(slip.absentDays, 1);
  assert.equal(slip.unpaidLeaveDays, 1);
  assert.equal(slip.leaveDeductionPaisa, 400_000);
  assert.equal(slip.netPayablePaisa, 5_200_000 - 400_000);
});

test('daily-wage helper paid present days x rate, half day counts half', () => {
  const db = makeDb(); const state = makeState();
  const r = createEmployee(db, { name: 'Helper', phone: '03003333333', designation: 'Kitchen Helper', employmentType: 'DAILY_WAGE', dailyRatePaisa: 150_000, cnic: '35202-1111111-1' });
  assert.equal(r.ok, true); if (!r.ok) return;
  const id = r.employee.id;
  for (const [d, st] of [['2026-12-01', 'PRESENT'], ['2026-12-02', 'PRESENT'], ['2026-12-03', 'HALF_DAY'], ['2026-12-04', 'ABSENT']] as const) {
    bulkMarkAttendance(state, db, { workDate: d, actor: 'Supervisor', entries: [{ staffId: id, status: st }] });
  }
  const run = generateMonthlyPayrollRun(state, db, { periodMonth: '2026-12', actor: 'Owner' });
  assert.equal(run.ok, true); if (!run.ok) return;
  const slip = run.run.payslips.find((p) => p.staffId === id)!;
  assert.equal(slip.presentDays, 2.5);
  assert.equal(slip.netPayablePaisa, 375_000); // 2.5 x Rs 1,500
});

test('mark left archives record, closes login, excluded from payroll; import works', () => {
  const db = makeDb(); const state = makeState();
  const imp = importEmployees(db, [
    { name: 'Cleaner One', phone: '03004444444', designation: 'Cleaner', baseSalaryPaisa: 4_000_000 },
    { name: '', phone: '03005555555', designation: 'Cleaner' },
  ]);
  assert.equal(imp.created, 1);
  assert.equal(imp.skipped.length, 1);
  const emp = db.staff.find((s) => s.name === 'Cleaner One')!;
  bulkMarkAttendance(state, db, { workDate: '2026-12-05', actor: 'Supervisor', entries: [{ staffId: emp.id, status: 'PRESENT' }] });
  const left = updateEmployee(state, db, emp.id, { hrStatus: 'LEFT', lastWorkingDay: '2026-12-15' });
  assert.equal(left.ok, true); if (!left.ok) return;
  assert.equal(left.employee.status, 'DISABLED');
  assert.equal(left.employee.systemAccess, false);
  assert.ok(left.settlement);
  const run = generateMonthlyPayrollRun(state, db, { periodMonth: '2026-12', actor: 'Owner' });
  assert.equal(run.ok, true); if (!run.ok) return;
  assert.equal(run.run.payslips.some((p) => p.staffId === emp.id), false);
  // Archived, not deleted.
  assert.ok(db.staff.some((s) => s.id === emp.id));
});
