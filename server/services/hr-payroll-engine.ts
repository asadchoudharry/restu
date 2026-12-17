import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';

export type ShiftType = 'MORNING' | 'EVENING' | 'NIGHT' | 'SPLIT' | 'OFF';
export type AttendanceMethod = 'BIOMETRIC' | 'PIN_TERMINAL' | 'GEO_SELFIE' | 'SUPERVISOR_BULK' | 'MANAGER_ENTRY';
export type DayAttendanceStatus = 'PRESENT' | 'ABSENT' | 'LATE' | 'HALF_DAY';
export type LeaveType = 'CASUAL' | 'SICK' | 'ANNUAL' | 'UNPAID';
export type LeaveStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface LeavePolicy {
  casualQuotaDays: number;
  sickQuotaDays: number;
  annualQuotaDays: number;
  /** Daily rate divisor for unpaid-leave / absent deduction (base salary / divisor). */
  payrollDivisorDays: number;
  /** When on, a rostered working day with no attendance and no approved leave is deducted as absent. */
  absentDeductionEnabled: boolean;
}

export const DEFAULT_LEAVE_POLICY: LeavePolicy = {
  casualQuotaDays: 10,
  sickQuotaDays: 8,
  annualQuotaDays: 14,
  payrollDivisorDays: 26,
  absentDeductionEnabled: false,
};

export interface LeaveRecord {
  id: string;
  staffId: string;
  staffName: string;
  role: string;
  leaveType: LeaveType;
  fromDate: string; // YYYY-MM-DD
  toDate: string; // YYYY-MM-DD
  halfDay: boolean;
  totalDays: number;
  reason?: string;
  status: LeaveStatus;
  requestedBy: string;
  decidedBy?: string;
  decidedAt?: string;
  createdAt: string;
}

export interface LeaveBalanceLine {
  staffId: string;
  staffName: string;
  year: number;
  casualUsed: number;
  casualRemaining: number;
  sickUsed: number;
  sickRemaining: number;
  annualUsed: number;
  annualRemaining: number;
  unpaidDays: number;
}

export interface ShiftRosterEntry {
  id: string;
  staffId: string;
  staffName: string;
  role: string;
  branch: string;
  shiftDate: string; // YYYY-MM-DD
  shiftType: ShiftType;
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  assignedBy: string;
  createdAt: string;
}

export interface AttendanceLogRecord {
  id: string;
  staffId: string;
  staffName: string;
  role: string;
  workDate: string; // YYYY-MM-DD
  method: AttendanceMethod;
  clockInAt: string;
  clockOutAt?: string;
  lateMinutes: number;
  workedMinutes: number;
  overtimeMinutes: number;
  latePenaltyPaisa: number;
  overtimePayPaisa: number;
  status: 'CLOCKED_IN' | 'CLOCKED_OUT';
  /** Supervisor bulk-mark day status for staff without PIN/biometric. */
  dayStatus?: DayAttendanceStatus;
  markedBy?: string;
  note?: string;
}

export interface SalaryAdvanceRecord {
  id: string;
  advanceNumber: string;
  staffId: string;
  staffName: string;
  kind: 'PESHGI' | 'LOAN';
  principalPaisa: number;
  installmentsTotal: number;
  installmentPaisa: number;
  remainingPaisa: number;
  reason?: string;
  status: 'ACTIVE' | 'SETTLED';
  approvedBy: string;
  createdAt: string;
}

export interface PayslipLine {
  staffId: string;
  staffName: string;
  role: string;
  branch: string;
  baseSalaryPaisa: number;
  overtimePaisa: number;
  tipPoolPaisa: number;
  lateFinesPaisa: number;
  peshgiDeductionPaisa: number;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  absentDays: number;
  presentDays?: number;
  salaryType?: 'MONTHLY' | 'DAILY' | 'HOURLY';
  designation?: string;
  department?: string;
  leaveDeductionPaisa: number;
  grossPayPaisa: number;
  totalDeductionsPaisa: number;
  netPayablePaisa: number;
}

export interface PayrollRunRecord {
  id: string;
  runNumber: string;
  periodMonth: string; // YYYY-MM
  status: 'DRAFT' | 'APPROVED' | 'DISBURSED';
  payslips: PayslipLine[];
  totalGrossPaisa: number;
  totalDeductionsPaisa: number;
  totalNetPayablePaisa: number;
  journalSummary: {
    debitSalariesExpensePaisa: number;
    creditAdvancesRecoveredPaisa: number;
    creditCashBankPayablePaisa: number;
  };
  disbursementRef?: string;
  createdBy: string;
  createdAt: string;
  disbursedAt?: string;
}

export interface TenantHrPayrollState {
  rosters: ShiftRosterEntry[];
  attendance: AttendanceLogRecord[];
  advances: SalaryAdvanceRecord[];
  payrollRuns: PayrollRunRecord[];
  leaves: LeaveRecord[];
  leavePolicy: LeavePolicy;
}

const stores = new DurableTenantStore<TenantHrPayrollState>('hr_payroll');

export function getTenantHrPayrollState(tenantId: string): TenantHrPayrollState {
  let state = stores.get(tenantId);
  if (!state) {
    state = {
      rosters: [],
      attendance: [],
      advances: [],
      payrollRuns: [],
      leaves: [],
      leavePolicy: { ...DEFAULT_LEAVE_POLICY },
    };
    stores.set(tenantId, state);
    state = stores.get(tenantId)!;
  }
  // Backfill for tenants stored before leaves existed.
  if (!Array.isArray(state.leaves)) state.leaves = [];
  state.leavePolicy = { ...DEFAULT_LEAVE_POLICY, ...(state.leavePolicy || {}) };
  return state;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function leaveDates(fromDate: string, toDate: string): string[] {
  const out: string[] = [];
  const cur = new Date(`${fromDate}T00:00:00Z`);
  const end = new Date(`${toDate}T00:00:00Z`);
  while (cur <= end && out.length <= 366) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

function quotaFor(policy: LeavePolicy, type: LeaveType): number {
  if (type === 'CASUAL') return policy.casualQuotaDays;
  if (type === 'SICK') return policy.sickQuotaDays;
  if (type === 'ANNUAL') return policy.annualQuotaDays;
  return 0;
}

/**
 * Paid/unpaid split of approved leave days falling in a payroll month.
 * Paid quota is consumed chronologically across the calendar year, so paid
 * leave taken earlier in the year counts first; days beyond quota are unpaid.
 */
export function leaveSplitForMonth(
  state: TenantHrPayrollState,
  staffId: string,
  periodMonth: string
): { paidLeaveDays: number; unpaidLeaveDays: number } {
  const policy = state.leavePolicy || DEFAULT_LEAVE_POLICY;
  const year = periodMonth.slice(0, 4);
  const consumed: Record<string, number> = { CASUAL: 0, SICK: 0, ANNUAL: 0 };
  let paidLeaveDays = 0;
  let unpaidLeaveDays = 0;
  const approved = state.leaves
    .filter((l) => l.staffId === staffId && l.status === 'APPROVED')
    .sort((a, b) => a.fromDate.localeCompare(b.fromDate));
  for (const leave of approved) {
    for (const date of leaveDates(leave.fromDate, leave.toDate)) {
      if (!date.startsWith(year)) continue;
      const portion = leave.halfDay ? 0.5 : 1;
      let paidPortion = 0;
      if (leave.leaveType !== 'UNPAID') {
        const remaining = Math.max(0, quotaFor(policy, leave.leaveType) - consumed[leave.leaveType]);
        paidPortion = Math.min(portion, remaining);
        consumed[leave.leaveType] += portion;
      }
      if (date.startsWith(periodMonth)) {
        paidLeaveDays += paidPortion;
        unpaidLeaveDays += portion - paidPortion;
      }
    }
  }
  return { paidLeaveDays, unpaidLeaveDays };
}

export function leaveBalancesForYear(
  state: TenantHrPayrollState,
  db: RektrsDatabase,
  year: number
): LeaveBalanceLine[] {
  const policy = state.leavePolicy || DEFAULT_LEAVE_POLICY;
  return (db.staff || [])
    .filter((s) => s.status !== 'DISABLED' && s.hrStatus !== 'LEFT' && s.hrStatus !== 'TERMINATED')
    .map((s) => {
      const used: Record<LeaveType, number> = { CASUAL: 0, SICK: 0, ANNUAL: 0, UNPAID: 0 };
      for (const leave of state.leaves) {
        if (leave.staffId !== s.id || leave.status !== 'APPROVED') continue;
        for (const date of leaveDates(leave.fromDate, leave.toDate)) {
          if (Number(date.slice(0, 4)) === year) used[leave.leaveType] += leave.halfDay ? 0.5 : 1;
        }
      }
      return {
        staffId: s.id,
        staffName: s.name,
        year,
        casualUsed: used.CASUAL,
        casualRemaining: Math.max(0, policy.casualQuotaDays - used.CASUAL),
        sickUsed: used.SICK,
        sickRemaining: Math.max(0, policy.sickQuotaDays - used.SICK),
        annualUsed: used.ANNUAL,
        annualRemaining: Math.max(0, policy.annualQuotaDays - used.ANNUAL),
        unpaidDays: used.UNPAID,
      };
    });
}

function payrollLockedForLeave(state: TenantHrPayrollState, leave: LeaveRecord): string | null {
  const months = new Set(leaveDates(leave.fromDate, leave.toDate).map((d) => d.slice(0, 7)));
  const run = state.payrollRuns.find((r) => months.has(r.periodMonth));
  return run ? run.periodMonth : null;
}

export function requestLeave(
  state: TenantHrPayrollState,
  db: RektrsDatabase,
  payload: {
    staffId: string;
    leaveType: LeaveType;
    fromDate: string;
    toDate: string;
    halfDay?: boolean;
    reason?: string;
    approve?: boolean;
    actor: string;
  }
): { ok: true; leave: LeaveRecord } | { ok: false; error: string; message: string } {
  const staff = (db.staff || []).find((s) => s.id === payload.staffId);
  if (!staff) return { ok: false, error: 'STAFF_NOT_FOUND', message: 'Staff member not found.' };
  const leaveType = payload.leaveType;
  if (!['CASUAL', 'SICK', 'ANNUAL', 'UNPAID'].includes(leaveType)) {
    return { ok: false, error: 'INVALID_LEAVE_TYPE', message: 'Leave type must be Casual, Sick, Annual or Unpaid.' };
  }
  const fromDate = String(payload.fromDate || '').trim();
  const toDate = String(payload.toDate || '').trim();
  if (!DATE_RE.test(fromDate) || !DATE_RE.test(toDate) || fromDate > toDate) {
    return { ok: false, error: 'INVALID_DATE_RANGE', message: 'Leave dates must be a valid from/to range.' };
  }
  const dates = leaveDates(fromDate, toDate);
  if (dates.length > 62) {
    return { ok: false, error: 'LEAVE_TOO_LONG', message: 'A single leave request cannot exceed 62 days.' };
  }
  const halfDay = Boolean(payload.halfDay);
  if (halfDay && dates.length !== 1) {
    return { ok: false, error: 'INVALID_HALF_DAY', message: 'Half-day leave applies to a single date only.' };
  }
  const overlap = state.leaves.find(
    (l) =>
      l.staffId === staff.id &&
      (l.status === 'PENDING' || l.status === 'APPROVED') &&
      l.fromDate <= toDate &&
      fromDate <= l.toDate
  );
  if (overlap) {
    return {
      ok: false,
      error: 'LEAVE_OVERLAP',
      message: `${staff.name} already has ${overlap.status.toLowerCase()} leave from ${overlap.fromDate} to ${overlap.toDate}.`,
    };
  }
  const attended = state.attendance.find((a) => a.staffId === staff.id && a.workDate >= fromDate && a.workDate <= toDate);
  if (attended) {
    return {
      ok: false,
      error: 'ATTENDANCE_EXISTS',
      message: `${staff.name} has attendance recorded on ${attended.workDate}; leave cannot cover a worked day.`,
    };
  }
  const leave: LeaveRecord = {
    id: `lv-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    staffId: staff.id,
    staffName: staff.name,
    role: staff.role,
    leaveType,
    fromDate,
    toDate,
    halfDay,
    totalDays: halfDay ? 0.5 : dates.length,
    reason: payload.reason ? String(payload.reason).trim().slice(0, 200) : undefined,
    status: payload.approve ? 'APPROVED' : 'PENDING',
    requestedBy: payload.actor,
    decidedBy: payload.approve ? payload.actor : undefined,
    decidedAt: payload.approve ? new Date().toISOString() : undefined,
    createdAt: new Date().toISOString(),
  };
  if (leave.status === 'APPROVED') {
    const locked = payrollLockedForLeave(state, leave);
    if (locked) {
      return { ok: false, error: 'PAYROLL_LOCKED', message: `Payroll for ${locked} is already generated; approved leave cannot be added for that month.` };
    }
  }
  state.leaves.unshift(leave);
  return { ok: true, leave };
}

export function decideLeave(
  state: TenantHrPayrollState,
  leaveId: string,
  nextStatus: LeaveStatus,
  actor: string
): { ok: true; leave: LeaveRecord } | { ok: false; error: string; message: string } {
  const leave = state.leaves.find((l) => l.id === leaveId);
  if (!leave) return { ok: false, error: 'LEAVE_NOT_FOUND', message: 'Leave request not found.' };
  const allowed: Record<LeaveStatus, LeaveStatus[]> = {
    PENDING: ['APPROVED', 'REJECTED', 'CANCELLED'],
    APPROVED: ['CANCELLED'],
    REJECTED: [],
    CANCELLED: [],
  };
  if (!allowed[leave.status].includes(nextStatus)) {
    return { ok: false, error: 'INVALID_TRANSITION', message: `Leave is ${leave.status}; it cannot move to ${nextStatus}.` };
  }
  if (nextStatus === 'APPROVED' || (nextStatus === 'CANCELLED' && leave.status === 'APPROVED')) {
    const locked = payrollLockedForLeave(state, leave);
    if (locked) {
      return { ok: false, error: 'PAYROLL_LOCKED', message: `Payroll for ${locked} is already generated; this leave can no longer change.` };
    }
  }
  leave.status = nextStatus;
  leave.decidedBy = actor;
  leave.decidedAt = new Date().toISOString();
  return { ok: true, leave };
}

export function updateLeavePolicy(
  state: TenantHrPayrollState,
  payload: Partial<LeavePolicy>
): { ok: true; policy: LeavePolicy } | { ok: false; error: string; message: string } {
  const next: LeavePolicy = { ...(state.leavePolicy || DEFAULT_LEAVE_POLICY) };
  const quotaKeys = ['casualQuotaDays', 'sickQuotaDays', 'annualQuotaDays'] as const;
  for (const key of quotaKeys) {
    if (payload[key] !== undefined) {
      const v = Number(payload[key]);
      if (!Number.isFinite(v) || v < 0 || v > 60) {
        return { ok: false, error: 'INVALID_QUOTA', message: 'Leave quota must be between 0 and 60 days.' };
      }
      next[key] = Math.round(v * 2) / 2;
    }
  }
  if (payload.payrollDivisorDays !== undefined) {
    const v = Math.round(Number(payload.payrollDivisorDays));
    if (!Number.isFinite(v) || v < 20 || v > 31) {
      return { ok: false, error: 'INVALID_DIVISOR', message: 'Payroll divisor must be between 20 and 31 days.' };
    }
    next.payrollDivisorDays = v;
  }
  if (payload.absentDeductionEnabled !== undefined) {
    next.absentDeductionEnabled = Boolean(payload.absentDeductionEnabled);
  }
  state.leavePolicy = next;
  return { ok: true, policy: next };
}

function parseTimeToMinutes(hhmm: string): number {
  const [h, m] = String(hhmm || '09:00').split(':').map((n) => Number(n));
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 9 * 60;
  return h * 60 + m;
}

export function assignShiftRoster(
  state: TenantHrPayrollState,
  db: RektrsDatabase,
  payload: {
    staffId: string;
    shiftDate: string;
    shiftType: ShiftType;
    startTime?: string;
    endTime?: string;
    branch?: string;
    actor: string;
  }
): { ok: true; entry: ShiftRosterEntry } | { ok: false; error: string; message: string } {
  const staff = (db.staff || []).find((s) => s.id === payload.staffId);
  if (!staff) {
    return { ok: false, error: 'STAFF_NOT_FOUND', message: 'Staff member not found.' };
  }
  const shiftDate = String(payload.shiftDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(shiftDate)) {
    return { ok: false, error: 'INVALID_DATE', message: 'Shift date must be YYYY-MM-DD.' };
  }
  const existing = state.rosters.find((r) => r.staffId === staff.id && r.shiftDate === shiftDate);
  if (existing) {
    return {
      ok: false,
      error: 'SHIFT_CONFLICT',
      message: `${staff.name} already has a ${existing.shiftType} shift assigned on ${shiftDate}.`,
    };
  }

  const defaults: Record<ShiftType, [string, string]> = {
    MORNING: ['08:00', '16:00'],
    EVENING: ['16:00', '23:59'],
    NIGHT: ['22:00', '06:00'],
    SPLIT: ['11:00', '22:00'],
    OFF: ['00:00', '00:00'],
  };
  const shiftType = payload.shiftType || 'MORNING';
  const [defStart, defEnd] = defaults[shiftType] || defaults.MORNING;

  const entry: ShiftRosterEntry = {
    id: `rst-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    staffId: staff.id,
    staffName: staff.name,
    role: staff.role,
    branch: String(payload.branch || staff.branch || 'Main Branch').trim(),
    shiftDate,
    shiftType,
    startTime: payload.startTime || defStart,
    endTime: payload.endTime || defEnd,
    assignedBy: payload.actor,
    createdAt: new Date().toISOString(),
  };

  state.rosters.unshift(entry);
  return { ok: true, entry };
}

export function clockInStaff(
  state: TenantHrPayrollState,
  db: RektrsDatabase,
  payload: {
    staffId: string;
    method?: AttendanceMethod;
    workDate?: string;
    clockInIso?: string;
    scheduledStartTime?: string;
  }
): { ok: true; log: AttendanceLogRecord } | { ok: false; error: string; message: string } {
  const staff = (db.staff || []).find((s) => s.id === payload.staffId);
  if (!staff) {
    return { ok: false, error: 'STAFF_NOT_FOUND', message: 'Staff member not found.' };
  }

  const clockInDateObj = payload.clockInIso ? new Date(payload.clockInIso) : new Date();
  const workDate = payload.workDate || clockInDateObj.toISOString().slice(0, 10);

  const openLog = state.attendance.find((a) => a.staffId === staff.id && a.status === 'CLOCKED_IN');
  if (openLog) {
    return { ok: false, error: 'ALREADY_CLOCKED_IN', message: `${staff.name} is already clocked in.` };
  }

  const onLeave = (state.leaves || []).find(
    (l) => l.staffId === staff.id && l.status === 'APPROVED' && !l.halfDay && l.fromDate <= workDate && workDate <= l.toDate
  );
  if (onLeave) {
    return { ok: false, error: 'ON_APPROVED_LEAVE', message: `${staff.name} is on approved ${onLeave.leaveType.toLowerCase()} leave on ${workDate}.` };
  }
  const roster = state.rosters.find((r) => r.staffId === staff.id && r.shiftDate === workDate);
  const scheduledStart = payload.scheduledStartTime || roster?.startTime || '09:00';
  const scheduledMins = parseTimeToMinutes(scheduledStart);
  const actualMins = clockInDateObj.getUTCHours() * 60 + clockInDateObj.getUTCMinutes();
  const rawLate = Math.max(0, actualMins - scheduledMins);
  const lateMinutes = rawLate > 10 ? rawLate : 0; // 10-min grace period
  // 10 PKR per late minute = 1000 paisa/min (capped at 50,000 paisa = 500 PKR/day)
  const latePenaltyPaisa = Math.min(50_000, lateMinutes * 1000);

  const log: AttendanceLogRecord = {
    id: `att-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    staffId: staff.id,
    staffName: staff.name,
    role: staff.role,
    workDate,
    method: payload.method || 'BIOMETRIC',
    clockInAt: clockInDateObj.toISOString(),
    lateMinutes,
    workedMinutes: 0,
    overtimeMinutes: 0,
    latePenaltyPaisa,
    overtimePayPaisa: 0,
    status: 'CLOCKED_IN',
  };

  state.attendance.unshift(log);
  return { ok: true, log };
}

export function clockOutStaff(
  state: TenantHrPayrollState,
  db: RektrsDatabase,
  payload: {
    attendanceId: string;
    clockOutIso?: string;
  }
): { ok: true; log: AttendanceLogRecord } | { ok: false; error: string; message: string } {
  const log = state.attendance.find((a) => a.id === payload.attendanceId);
  if (!log) {
    return { ok: false, error: 'ATTENDANCE_NOT_FOUND', message: 'Attendance log not found.' };
  }
  if (log.status === 'CLOCKED_OUT') {
    return { ok: false, error: 'ALREADY_CLOCKED_OUT', message: 'Staff member is already clocked out.' };
  }

  const outDate = payload.clockOutIso ? new Date(payload.clockOutIso) : new Date();
  const inMs = new Date(log.clockInAt).getTime();
  const workedMinutes = Math.max(1, Math.round((outDate.getTime() - inMs) / 60000));
  const overtimeMinutes = Math.max(0, workedMinutes - 480); // > 8 hours

  const staff = (db.staff || []).find((s) => s.id === log.staffId);
  // Hourly rate = baseSalaryPaisa / (26 days * 8 hours), OT at 1.5x
  const hourlyRatePaisa = staff && staff.baseSalaryPaisa > 0 ? Math.round(staff.baseSalaryPaisa / 208) : 25_000;
  const overtimePayPaisa = Math.round((overtimeMinutes / 60) * hourlyRatePaisa * 1.5);

  log.clockOutAt = outDate.toISOString();
  log.workedMinutes = workedMinutes;
  log.overtimeMinutes = overtimeMinutes;
  log.overtimePayPaisa = overtimePayPaisa;
  log.status = 'CLOCKED_OUT';

  return { ok: true, log };
}

export function issueSalaryAdvance(
  state: TenantHrPayrollState,
  db: RektrsDatabase,
  payload: {
    staffId: string;
    kind?: 'PESHGI' | 'LOAN';
    principalPaisa: number;
    installmentsTotal?: number;
    reason?: string;
    actor: string;
  }
): { ok: true; advance: SalaryAdvanceRecord } | { ok: false; error: string; message: string } {
  const staff = (db.staff || []).find((s) => s.id === payload.staffId);
  if (!staff) {
    return { ok: false, error: 'STAFF_NOT_FOUND', message: 'Staff member not found.' };
  }
  const principalPaisa = Math.round(Number(payload.principalPaisa || 0));
  if (!Number.isSafeInteger(principalPaisa) || principalPaisa <= 0) {
    return { ok: false, error: 'INVALID_AMOUNT', message: 'Advance amount must be a positive integer.' };
  }

  const kind = payload.kind || 'PESHGI';
  const maxAllowed = kind === 'PESHGI' ? Math.round(staff.baseSalaryPaisa * 0.75) : staff.baseSalaryPaisa * 3;
  if (staff.baseSalaryPaisa > 0 && principalPaisa > maxAllowed) {
    return {
      ok: false,
      error: 'ADVANCE_CAP_EXCEEDED',
      message: `${kind} exceeds policy cap (${(maxAllowed / 100).toFixed(0)} PKR) for ${staff.name}.`,
    };
  }

  const installmentsTotal = Math.max(1, Math.min(24, Math.floor(Number(payload.installmentsTotal || 1))));
  const installmentPaisa = Math.ceil(principalPaisa / installmentsTotal);

  const advance: SalaryAdvanceRecord = {
    id: `adv-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    advanceNumber: `ADV-${new Date().getFullYear()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    staffId: staff.id,
    staffName: staff.name,
    kind,
    principalPaisa,
    installmentsTotal,
    installmentPaisa,
    remainingPaisa: principalPaisa,
    reason: payload.reason ? String(payload.reason).trim().slice(0, 200) : undefined,
    status: 'ACTIVE',
    approvedBy: payload.actor,
    createdAt: new Date().toISOString(),
  };

  state.advances.unshift(advance);
  return { ok: true, advance };
}

export function generateMonthlyPayrollRun(
  state: TenantHrPayrollState,
  db: RektrsDatabase,
  payload: {
    periodMonth: string; // YYYY-MM
    actor: string;
  }
): { ok: true; run: PayrollRunRecord } | { ok: false; error: string; message: string } {
  const periodMonth = String(payload.periodMonth || '').trim();
  if (!/^\d{4}-\d{2}$/.test(periodMonth)) {
    return { ok: false, error: 'INVALID_PERIOD', message: 'Period month must be formatted as YYYY-MM.' };
  }

  const existing = state.payrollRuns.find((r) => r.periodMonth === periodMonth);
  if (existing) {
    return { ok: false, error: 'DUPLICATE_PAYROLL_PERIOD', message: `Payroll run for ${periodMonth} already exists.` };
  }

  const activeStaff = (db.staff || []).filter(
    (s) => s.status !== 'DISABLED' && s.hrStatus !== 'LEFT' && s.hrStatus !== 'TERMINATED'
  );
  const payslips: PayslipLine[] = [];

  let totalGrossPaisa = 0;
  let totalDeductionsPaisa = 0;
  let totalNetPayablePaisa = 0;
  let totalAdvancesRecoveredPaisa = 0;

  for (const s of activeStaff) {
    const monthLogs = state.attendance.filter((a) => a.staffId === s.id && a.workDate.startsWith(periodMonth));
    const logOtPaisa = monthLogs.reduce((sum, l) => sum + l.overtimePayPaisa, 0);
    const logLatePaisa = monthLogs.reduce((sum, l) => sum + l.latePenaltyPaisa, 0);

    const activeAdvs = state.advances.filter((a) => a.staffId === s.id && a.status === 'ACTIVE' && a.remainingPaisa > 0);
    const advInstallmentSum = activeAdvs.reduce((sum, a) => sum + Math.min(a.remainingPaisa, a.installmentPaisa), 0);

    // Daily-wage staff are paid for days actually present (bulk-marked or
    // clocked); half day counts 0.5, late counts a full day.
    const presentDays = monthLogs.reduce((sum, l) => {
      if (l.dayStatus === 'ABSENT') return sum;
      if (l.dayStatus === 'HALF_DAY') return sum + 0.5;
      return sum + 1;
    }, 0);
    const isDailyWage = s.salaryType === 'DAILY' || s.employmentType === 'DAILY_WAGE';
    const baseSalaryPaisa = isDailyWage
      ? Math.round(Math.max(0, s.dailyRatePaisa || 0) * presentDays)
      : Math.max(0, Math.round(s.baseSalaryPaisa || 0));
    const overtimePaisa = Math.max(0, Math.round((s.overtimePaisa || 0) + logOtPaisa));
    const tipPoolPaisa = Math.max(0, Math.round(s.tipPoolPaisa || 0));
    const lateFinesPaisa = Math.max(0, Math.round((s.lateFinesPaisa || 0) + logLatePaisa));
    const peshgiDeductionPaisa = Math.max(0, Math.round((s.peshgiPaisa || 0) + advInstallmentSum));

    const policy = state.leavePolicy || DEFAULT_LEAVE_POLICY;
    const { paidLeaveDays, unpaidLeaveDays } = leaveSplitForMonth(state, s.id, periodMonth);
    // Explicit supervisor-marked absent days always deduct for monthly staff;
    // daily-wage staff simply are not paid for absent days (no double count).
    let absentDays = isDailyWage ? 0 : monthLogs.filter((l) => l.dayStatus === 'ABSENT').length;
    if (policy.absentDeductionEnabled && !isDailyWage) {
      const attendedDates = new Set(monthLogs.map((l) => l.workDate));
      const leaveDatesSet = new Set<string>();
      for (const l of state.leaves) {
        if (l.staffId === s.id && l.status === 'APPROVED' && !l.halfDay) {
          for (const d of leaveDates(l.fromDate, l.toDate)) leaveDatesSet.add(d);
        }
      }
      absentDays += state.rosters.filter(
        (r) =>
          r.staffId === s.id &&
          r.shiftDate.startsWith(periodMonth) &&
          r.shiftType !== 'OFF' &&
          !attendedDates.has(r.shiftDate) &&
          !leaveDatesSet.has(r.shiftDate)
      ).length;
    }
    const dailyRatePaisa = policy.payrollDivisorDays > 0 ? baseSalaryPaisa / policy.payrollDivisorDays : 0;
    const leaveDeductionPaisa = isDailyWage ? 0 : Math.round(dailyRatePaisa * (unpaidLeaveDays + absentDays));

    const grossPayPaisa = baseSalaryPaisa + overtimePaisa + tipPoolPaisa;
    const cappedDeductions = Math.min(grossPayPaisa, lateFinesPaisa + peshgiDeductionPaisa + leaveDeductionPaisa);
    const netPayablePaisa = grossPayPaisa - cappedDeductions;

    totalGrossPaisa += grossPayPaisa;
    totalDeductionsPaisa += cappedDeductions;
    totalNetPayablePaisa += netPayablePaisa;
    totalAdvancesRecoveredPaisa += Math.min(peshgiDeductionPaisa, cappedDeductions);

    payslips.push({
      staffId: s.id,
      staffName: s.name,
      role: s.role,
      branch: s.branch || 'Main Branch',
      baseSalaryPaisa,
      overtimePaisa,
      tipPoolPaisa,
      lateFinesPaisa,
      peshgiDeductionPaisa,
      paidLeaveDays,
      unpaidLeaveDays,
      absentDays,
      presentDays,
      salaryType: s.salaryType || (isDailyWage ? 'DAILY' : 'MONTHLY'),
      designation: s.designation,
      department: s.department,
      leaveDeductionPaisa,
      grossPayPaisa,
      totalDeductionsPaisa: cappedDeductions,
      netPayablePaisa,
    });
  }

  const run: PayrollRunRecord = {
    id: `pr-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    runNumber: `PAY-${periodMonth.replace('-', '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    periodMonth,
    status: 'DRAFT',
    payslips,
    totalGrossPaisa,
    totalDeductionsPaisa,
    totalNetPayablePaisa,
    journalSummary: {
      debitSalariesExpensePaisa: totalGrossPaisa - (totalDeductionsPaisa - totalAdvancesRecoveredPaisa),
      creditAdvancesRecoveredPaisa: totalAdvancesRecoveredPaisa,
      creditCashBankPayablePaisa: totalNetPayablePaisa,
    },
    createdBy: payload.actor,
    createdAt: new Date().toISOString(),
  };

  state.payrollRuns.unshift(run);
  return { ok: true, run };
}

export function advancePayrollRunStatus(
  state: TenantHrPayrollState,
  runId: string,
  nextStatus: PayrollRunRecord['status']
): { ok: true; run: PayrollRunRecord } | { ok: false; error: string; message: string } {
  const run = state.payrollRuns.find((r) => r.id === runId);
  if (!run) {
    return { ok: false, error: 'PAYROLL_NOT_FOUND', message: 'Payroll run not found.' };
  }
  const prevStatus = run.status;
  run.status = nextStatus;

  if (nextStatus === 'DISBURSED' && prevStatus !== 'DISBURSED') {
    run.disbursementRef = `DISB-${run.periodMonth.replace('-', '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    run.disbursedAt = new Date().toISOString();

    // Automatically deduct active advance installments for staff included in this payroll run
    const staffIds = new Set(run.payslips.map((p) => p.staffId));
    for (const adv of state.advances) {
      if (adv.status === 'ACTIVE' && adv.remainingPaisa > 0 && staffIds.has(adv.staffId)) {
        const deduct = Math.min(adv.remainingPaisa, adv.installmentPaisa);
        adv.remainingPaisa -= deduct;
        if (adv.remainingPaisa <= 0) {
          adv.remainingPaisa = 0;
          adv.status = 'SETTLED';
        }
      }
    }
  }

  return { ok: true, run };
}

// ---------------------------------------------------------------------------
// Employee Master — HR-only staff without PIN (Phase 1)
// Employee record and system login are separate: cleaning, janitor, kitchen
// helper etc. get a full HR record (attendance, leaves, payroll, documents)
// with systemAccess=false and no PIN, so they can never log in to POS.
// ---------------------------------------------------------------------------

export interface DesignationDef {
  designation: string;
  department: string;
  /** Default: does this designation normally get a PIN login? */
  defaultSystemAccess: boolean;
  medicalCertificateRequired: boolean;
}

export const HR_DESIGNATIONS: DesignationDef[] = [
  { designation: 'Head Chef', department: 'Kitchen', defaultSystemAccess: true, medicalCertificateRequired: true },
  { designation: 'Sous Chef', department: 'Kitchen', defaultSystemAccess: false, medicalCertificateRequired: true },
  { designation: 'Cook', department: 'Kitchen', defaultSystemAccess: false, medicalCertificateRequired: true },
  { designation: 'Tandoor / BBQ Cook', department: 'Kitchen', defaultSystemAccess: false, medicalCertificateRequired: true },
  { designation: 'Kitchen Helper', department: 'Kitchen', defaultSystemAccess: false, medicalCertificateRequired: true },
  { designation: 'Dishwasher / Steward', department: 'Kitchen', defaultSystemAccess: false, medicalCertificateRequired: true },
  { designation: 'Captain', department: 'Service', defaultSystemAccess: true, medicalCertificateRequired: true },
  { designation: 'Waiter', department: 'Service', defaultSystemAccess: true, medicalCertificateRequired: true },
  { designation: 'Runner / Busser', department: 'Service', defaultSystemAccess: false, medicalCertificateRequired: true },
  { designation: 'Host / Greeter', department: 'Service', defaultSystemAccess: false, medicalCertificateRequired: true },
  { designation: 'Cleaner', department: 'Cleaning & Housekeeping', defaultSystemAccess: false, medicalCertificateRequired: false },
  { designation: 'Janitor', department: 'Cleaning & Housekeeping', defaultSystemAccess: false, medicalCertificateRequired: false },
  { designation: 'Washroom Attendant', department: 'Cleaning & Housekeeping', defaultSystemAccess: false, medicalCertificateRequired: false },
  { designation: 'Laundry Helper', department: 'Cleaning & Housekeeping', defaultSystemAccess: false, medicalCertificateRequired: false },
  { designation: 'Cashier', department: 'Operations', defaultSystemAccess: true, medicalCertificateRequired: false },
  { designation: 'Store Keeper', department: 'Operations', defaultSystemAccess: false, medicalCertificateRequired: false },
  { designation: 'Guard / Chowkidar', department: 'Operations', defaultSystemAccess: false, medicalCertificateRequired: false },
  { designation: 'Gardener', department: 'Operations', defaultSystemAccess: false, medicalCertificateRequired: false },
  { designation: 'Maintenance / Electrician', department: 'Operations', defaultSystemAccess: false, medicalCertificateRequired: false },
  { designation: 'Rider', department: 'Delivery', defaultSystemAccess: false, medicalCertificateRequired: true },
  { designation: 'Delivery Helper', department: 'Delivery', defaultSystemAccess: false, medicalCertificateRequired: true },
  { designation: 'Manager', department: 'Management / Admin', defaultSystemAccess: true, medicalCertificateRequired: false },
  { designation: 'Supervisor', department: 'Management / Admin', defaultSystemAccess: true, medicalCertificateRequired: false },
  { designation: 'Accountant', department: 'Management / Admin', defaultSystemAccess: true, medicalCertificateRequired: false },
  { designation: 'HR Officer', department: 'Management / Admin', defaultSystemAccess: false, medicalCertificateRequired: false },
];

export const HR_DEPARTMENTS = [...new Set(HR_DESIGNATIONS.map((d) => d.department))];

export function designationDef(designation?: string): DesignationDef | undefined {
  const key = String(designation || '').trim().toLowerCase();
  return HR_DESIGNATIONS.find((d) => d.designation.toLowerCase() === key);
}

export interface EmployeePayload {
  name: string;
  phone?: string;
  fatherName?: string;
  cnic?: string;
  emergencyContact?: string;
  department?: string;
  designation?: string;
  employmentType?: 'FULL_TIME' | 'PART_TIME' | 'DAILY_WAGE' | 'CONTRACT' | 'OUTSOURCED';
  salaryType?: 'MONTHLY' | 'DAILY' | 'HOURLY';
  baseSalaryPaisa?: number;
  dailyRatePaisa?: number;
  joiningDate?: string;
  supervisorName?: string;
  branch?: string;
  systemAccess?: boolean;
}

function nextEmployeeCode(db: RektrsDatabase): string {
  let max = 0;
  for (const s of db.staff || []) {
    const m = /^EMP-(\d+)$/.exec(s.employeeCode || '');
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `EMP-${String(max + 1).padStart(3, '0')}`;
}

export function employeeWarnings(db: RektrsDatabase, emp: { phone?: string; cnic?: string; id?: string }): string[] {
  const warnings: string[] = [];
  const phone = String(emp.phone || '').replace(/\D/g, '');
  if (phone && (db.staff || []).some((s) => s.id !== emp.id && String(s.phone || '').replace(/\D/g, '') === phone)) {
    warnings.push('Another employee already has this phone number.');
  }
  const cnic = String(emp.cnic || '').replace(/\D/g, '');
  if (cnic && (db.staff || []).some((s) => s.id !== emp.id && String(s.cnic || '').replace(/\D/g, '') === cnic)) {
    warnings.push('Another employee already has this CNIC.');
  }
  if (!cnic) warnings.push('Documents Pending: CNIC not recorded yet.');
  return warnings;
}

export function createEmployee(
  db: RektrsDatabase,
  payload: EmployeePayload
): { ok: true; employee: RektrsDatabase['staff'][number]; warnings: string[] } | { ok: false; error: string; message: string } {
  const name = String(payload.name || '').trim();
  const phone = String(payload.phone || '').trim();
  if (!name) return { ok: false, error: 'NAME_REQUIRED', message: 'Employee name is required.' };
  if (!phone) return { ok: false, error: 'PHONE_REQUIRED', message: 'Mobile number is required.' };
  const def = designationDef(payload.designation);
  const designation = String(payload.designation || def?.designation || 'Kitchen Helper').trim();
  const department = String(payload.department || def?.department || 'Operations').trim();
  const employmentType = payload.employmentType || 'FULL_TIME';
  const salaryType = payload.salaryType || (employmentType === 'DAILY_WAGE' ? 'DAILY' : 'MONTHLY');
  const joiningDate = DATE_RE.test(String(payload.joiningDate || '')) ? String(payload.joiningDate) : new Date().toISOString().slice(0, 10);
  const probation = new Date(`${joiningDate}T00:00:00Z`);
  probation.setUTCMonth(probation.getUTCMonth() + 3);
  const employee: RektrsDatabase['staff'][number] = {
    id: `emp-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    employeeCode: nextEmployeeCode(db),
    name,
    phone,
    fatherName: payload.fatherName ? String(payload.fatherName).trim() : undefined,
    cnic: payload.cnic ? String(payload.cnic).trim() : undefined,
    emergencyContact: payload.emergencyContact ? String(payload.emergencyContact).trim() : undefined,
    // HR-only by default for non-system designations; no PIN is ever seeded.
    role: 'STAFF',
    status: 'ACTIVE',
    hrStatus: 'ACTIVE',
    systemAccess: false,
    pinAttempts: 0,
    lockedUntil: null,
    branch: String(payload.branch || db.branchName || 'Main Branch').trim(),
    assignedBranchIds: [String(payload.branch || db.branchName || 'Main Branch').trim()],
    department,
    designation,
    employmentType,
    salaryType,
    baseSalaryPaisa: salaryType === 'DAILY' ? 0 : Math.max(0, Math.round(Number(payload.baseSalaryPaisa || 0))),
    dailyRatePaisa: salaryType === 'DAILY' ? Math.max(0, Math.round(Number(payload.dailyRatePaisa || 0))) : undefined,
    joiningDate,
    probationEndDate: probation.toISOString().slice(0, 10),
    supervisorName: payload.supervisorName ? String(payload.supervisorName).trim() : undefined,
    medicalCertificateRequired: def ? def.medicalCertificateRequired : department === 'Kitchen' || department === 'Service',
    overtimePaisa: 0,
    tipPoolPaisa: 0,
    lateFinesPaisa: 0,
    peshgiPaisa: 0,
    shiftBlock: 'General',
    geoVerified: false,
  };
  const warnings = employeeWarnings(db, employee);
  if (employee.medicalCertificateRequired) {
    warnings.push('Medical Fitness Certificate + PFA Food Handler Card required for this designation.');
  }
  db.staff.push(employee);
  return { ok: true, employee, warnings };
}

export function updateEmployee(
  state: TenantHrPayrollState,
  db: RektrsDatabase,
  employeeId: string,
  payload: Partial<EmployeePayload> & { hrStatus?: 'ACTIVE' | 'ON_LEAVE' | 'LEFT' | 'TERMINATED'; lastWorkingDay?: string }
): { ok: true; employee: RektrsDatabase['staff'][number]; warnings: string[]; settlement?: Record<string, number | string> } | { ok: false; error: string; message: string } {
  const emp = (db.staff || []).find((s) => s.id === employeeId);
  if (!emp) return { ok: false, error: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' };
  if (payload.name !== undefined && String(payload.name).trim()) emp.name = String(payload.name).trim();
  if (payload.phone !== undefined) emp.phone = String(payload.phone).trim() || undefined;
  if (payload.cnic !== undefined) emp.cnic = String(payload.cnic).trim() || undefined;
  if (payload.fatherName !== undefined) emp.fatherName = String(payload.fatherName).trim() || undefined;
  if (payload.emergencyContact !== undefined) emp.emergencyContact = String(payload.emergencyContact).trim() || undefined;
  if (payload.designation !== undefined) {
    emp.designation = String(payload.designation).trim();
    const def = designationDef(emp.designation);
    if (def && payload.department === undefined) emp.department = def.department;
    if (def) emp.medicalCertificateRequired = def.medicalCertificateRequired;
  }
  if (payload.department !== undefined) emp.department = String(payload.department).trim();
  if (payload.employmentType !== undefined) emp.employmentType = payload.employmentType;
  if (payload.salaryType !== undefined) emp.salaryType = payload.salaryType;
  if (payload.baseSalaryPaisa !== undefined) emp.baseSalaryPaisa = Math.max(0, Math.round(Number(payload.baseSalaryPaisa || 0)));
  if (payload.dailyRatePaisa !== undefined) emp.dailyRatePaisa = Math.max(0, Math.round(Number(payload.dailyRatePaisa || 0)));
  if (payload.supervisorName !== undefined) emp.supervisorName = String(payload.supervisorName).trim() || undefined;
  if (payload.joiningDate !== undefined && DATE_RE.test(String(payload.joiningDate))) emp.joiningDate = String(payload.joiningDate);

  let settlement: Record<string, number | string> | undefined;
  if (payload.hrStatus !== undefined) {
    emp.hrStatus = payload.hrStatus;
    if (payload.hrStatus === 'LEFT' || payload.hrStatus === 'TERMINATED') {
      // Record is archived, never deleted; login access ends immediately.
      emp.status = 'DISABLED';
      emp.systemAccess = false;
      delete emp.pin;
      delete emp.pinHash;
      emp.lastWorkingDay = DATE_RE.test(String(payload.lastWorkingDay || ''))
        ? String(payload.lastWorkingDay)
        : new Date().toISOString().slice(0, 10);
      const month = emp.lastWorkingDay.slice(0, 7);
      const presentDays = state.attendance
        .filter((a) => a.staffId === emp.id && a.workDate.startsWith(month) && a.dayStatus !== 'ABSENT')
        .reduce((sum, a) => sum + (a.dayStatus === 'HALF_DAY' ? 0.5 : 1), 0);
      const openAdvancesPaisa = state.advances
        .filter((a) => a.staffId === emp.id && a.status === 'ACTIVE')
        .reduce((sum, a) => sum + a.remainingPaisa, 0);
      const earnedPaisa =
        emp.salaryType === 'DAILY' || emp.employmentType === 'DAILY_WAGE'
          ? Math.round((emp.dailyRatePaisa || 0) * presentDays)
          : Math.round(((emp.baseSalaryPaisa || 0) / 26) * presentDays);
      settlement = {
        lastWorkingDay: emp.lastWorkingDay,
        presentDaysThisMonth: presentDays,
        earnedPaisa,
        openAdvancesPaisa,
        estimatedPayablePaisa: Math.max(0, earnedPaisa - openAdvancesPaisa),
      };
    } else {
      emp.status = 'ACTIVE';
      emp.lastWorkingDay = undefined;
    }
  }
  return { ok: true, employee: emp, warnings: employeeWarnings(db, emp), settlement };
}

export function importEmployees(
  db: RektrsDatabase,
  rows: EmployeePayload[]
): { created: number; skipped: Array<{ name: string; reason: string }>; warnings: string[] } {
  const skipped: Array<{ name: string; reason: string }> = [];
  const warnings: string[] = [];
  let created = 0;
  for (const row of rows.slice(0, 500)) {
    const result = createEmployee(db, row);
    if (!result.ok) {
      skipped.push({ name: String(row.name || '(no name)'), reason: result.message });
    } else {
      created += 1;
      for (const w of result.warnings) warnings.push(`${result.employee.name}: ${w}`);
    }
  }
  return { created, skipped, warnings };
}

/**
 * Supervisor bulk attendance: one screen, whole team ticked Present / Absent /
 * Late / Half-day. Re-marking the same day replaces the bulk record (audit
 * via markedBy + note); clock-in records are never overwritten.
 */
export function bulkMarkAttendance(
  state: TenantHrPayrollState,
  db: RektrsDatabase,
  payload: {
    workDate: string;
    entries: Array<{ staffId: string; status: DayAttendanceStatus; note?: string }>;
    actor: string;
    reason?: string;
  }
): { ok: true; marked: number; records: AttendanceLogRecord[] } | { ok: false; error: string; message: string } {
  const workDate = String(payload.workDate || '').trim();
  if (!DATE_RE.test(workDate)) return { ok: false, error: 'INVALID_DATE', message: 'Work date must be YYYY-MM-DD.' };
  if (!Array.isArray(payload.entries) || payload.entries.length === 0) {
    return { ok: false, error: 'NO_ENTRIES', message: 'Select at least one employee to mark.' };
  }
  const records: AttendanceLogRecord[] = [];
  for (const entry of payload.entries.slice(0, 500)) {
    const staff = (db.staff || []).find((s) => s.id === entry.staffId);
    if (!staff || staff.hrStatus === 'LEFT' || staff.hrStatus === 'TERMINATED') continue;
    const status: DayAttendanceStatus = ['PRESENT', 'ABSENT', 'LATE', 'HALF_DAY'].includes(entry.status) ? entry.status : 'PRESENT';
    const existingIdx = state.attendance.findIndex(
      (a) => a.staffId === staff.id && a.workDate === workDate && a.method === 'SUPERVISOR_BULK'
    );
    const record: AttendanceLogRecord = {
      id: existingIdx >= 0 ? state.attendance[existingIdx].id : `att-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
      staffId: staff.id,
      staffName: staff.name,
      role: staff.designation || staff.role,
      workDate,
      method: 'SUPERVISOR_BULK',
      clockInAt: `${workDate}T09:00:00.000Z`,
      clockOutAt: status === 'ABSENT' ? undefined : `${workDate}T17:00:00.000Z`,
      lateMinutes: status === 'LATE' ? 30 : 0,
      workedMinutes: status === 'ABSENT' ? 0 : status === 'HALF_DAY' ? 240 : 480,
      overtimeMinutes: 0,
      latePenaltyPaisa: 0,
      overtimePayPaisa: 0,
      status: 'CLOCKED_OUT',
      dayStatus: status,
      markedBy: payload.actor,
      note: [entry.note, payload.reason].filter(Boolean).join(' · ').slice(0, 200) || undefined,
    };
    if (existingIdx >= 0) state.attendance[existingIdx] = record;
    else state.attendance.unshift(record);
    records.push(record);
  }
  return { ok: true, marked: records.length, records };
}

export function employeeDirectory(db: RektrsDatabase) {
  const employees = (db.staff || []).map((s) => ({
    id: s.id,
    employeeCode: s.employeeCode || null,
    name: s.name,
    phone: s.phone || null,
    cnic: s.cnic || null,
    department: s.department || null,
    designation: s.designation || null,
    role: s.role,
    branch: s.branch,
    employmentType: s.employmentType || 'FULL_TIME',
    salaryType: s.salaryType || 'MONTHLY',
    baseSalaryPaisa: s.baseSalaryPaisa || 0,
    dailyRatePaisa: s.dailyRatePaisa || 0,
    joiningDate: s.joiningDate || null,
    supervisorName: s.supervisorName || null,
    systemAccess: Boolean(s.systemAccess || s.pinHash || s.pin),
    medicalCertificateRequired: Boolean(s.medicalCertificateRequired),
    documentsPending: !s.cnic,
    hrStatus: s.hrStatus || (s.status === 'DISABLED' ? 'LEFT' : 'ACTIVE'),
    status: s.status || 'ACTIVE',
  }));
  const active = employees.filter((e) => e.hrStatus !== 'LEFT' && e.hrStatus !== 'TERMINATED');
  return {
    employees,
    headcount: {
      total: active.length,
      withoutPin: active.filter((e) => !e.systemAccess).length,
      withPin: active.filter((e) => e.systemAccess).length,
      kitchen: active.filter((e) => e.department === 'Kitchen').length,
      service: active.filter((e) => e.department === 'Service').length,
      cleaning: active.filter((e) => e.department === 'Cleaning & Housekeeping').length,
      documentsPending: active.filter((e) => e.documentsPending).length,
    },
    departments: HR_DEPARTMENTS,
    designations: HR_DESIGNATIONS,
  };
}
