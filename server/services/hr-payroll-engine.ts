import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';

export type ShiftType = 'MORNING' | 'EVENING' | 'NIGHT' | 'SPLIT' | 'OFF';
export type AttendanceMethod = 'BIOMETRIC' | 'PIN_TERMINAL' | 'GEO_SELFIE';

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
    };
    stores.set(tenantId, state);
    state = stores.get(tenantId)!;
  }
  return state;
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

  const activeStaff = (db.staff || []).filter((s) => s.status !== 'DISABLED');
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

    const baseSalaryPaisa = Math.max(0, Math.round(s.baseSalaryPaisa || 0));
    const overtimePaisa = Math.max(0, Math.round((s.overtimePaisa || 0) + logOtPaisa));
    const tipPoolPaisa = Math.max(0, Math.round(s.tipPoolPaisa || 0));
    const lateFinesPaisa = Math.max(0, Math.round((s.lateFinesPaisa || 0) + logLatePaisa));
    const peshgiDeductionPaisa = Math.max(0, Math.round((s.peshgiPaisa || 0) + advInstallmentSum));

    const grossPayPaisa = baseSalaryPaisa + overtimePaisa + tipPoolPaisa;
    const cappedDeductions = Math.min(grossPayPaisa, lateFinesPaisa + peshgiDeductionPaisa);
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
