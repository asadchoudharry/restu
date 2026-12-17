import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Calendar,
  CheckCircle2,
  Clock,
  Fingerprint,
  Palmtree,
  Printer,
  RefreshCw,
  Users,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';
import { printElementInIsolation } from '../utils/printDocument.ts';

type ShiftType = 'MORNING' | 'EVENING' | 'NIGHT' | 'SPLIT' | 'OFF';
type AttendanceMethod = 'BIOMETRIC' | 'PIN_TERMINAL' | 'GEO_SELFIE' | 'SUPERVISOR_BULK' | 'MANAGER_ENTRY';
type DayStatus = 'PRESENT' | 'ABSENT' | 'LATE' | 'HALF_DAY';
type LeaveType = 'CASUAL' | 'SICK' | 'ANNUAL' | 'UNPAID';

interface LeaveRecord {
  id: string; staffId: string; staffName: string; role: string;
  leaveType: LeaveType; fromDate: string; toDate: string; halfDay: boolean;
  totalDays: number; reason?: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  decidedBy?: string;
}
interface LeavePolicy {
  casualQuotaDays: number; sickQuotaDays: number; annualQuotaDays: number;
  payrollDivisorDays: number; absentDeductionEnabled: boolean;
}
interface LeaveBalanceLine {
  staffId: string; staffName: string; year: number;
  casualUsed: number; casualRemaining: number;
  sickUsed: number; sickRemaining: number;
  annualUsed: number; annualRemaining: number; unpaidDays: number;
}

interface ShiftRosterEntry {
  id: string;
  staffId: string;
  staffName: string;
  role: string;
  branch: string;
  shiftDate: string;
  shiftType: ShiftType;
  startTime: string;
  endTime: string;
  assignedBy: string;
}

interface AttendanceLogRecord {
  id: string;
  staffId: string;
  staffName: string;
  role: string;
  workDate: string;
  method: AttendanceMethod;
  clockInAt: string;
  clockOutAt?: string;
  lateMinutes: number;
  workedMinutes: number;
  overtimeMinutes: number;
  latePenaltyPaisa: number;
  overtimePayPaisa: number;
  status: 'CLOCKED_IN' | 'CLOCKED_OUT';
  dayStatus?: DayStatus;
  markedBy?: string;
}

interface SalaryAdvanceRecord {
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
}

interface PayslipLine {
  staffId: string;
  staffName: string;
  role: string;
  branch: string;
  baseSalaryPaisa: number;
  overtimePaisa: number;
  tipPoolPaisa: number;
  lateFinesPaisa: number;
  peshgiDeductionPaisa: number;
  paidLeaveDays?: number;
  unpaidLeaveDays?: number;
  absentDays?: number;
  leaveDeductionPaisa?: number;
  grossPayPaisa: number;
  totalDeductionsPaisa: number;
  netPayablePaisa: number;
}

interface PayrollRunRecord {
  id: string;
  runNumber: string;
  periodMonth: string;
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
}

interface EmployeeRow {
  id: string; employeeCode: string | null; name: string; phone: string | null; cnic: string | null;
  department: string | null; designation: string | null; role: string; branch: string;
  employmentType: string; salaryType: string; baseSalaryPaisa: number; dailyRatePaisa: number;
  joiningDate: string | null; supervisorName: string | null; systemAccess: boolean;
  medicalCertificateRequired: boolean; documentsPending: boolean; hrStatus: string; status: string;
}
interface DesignationDef { designation: string; department: string; defaultSystemAccess: boolean; medicalCertificateRequired: boolean; }

interface HrOverviewPayload {
  directory?: {
    employees: EmployeeRow[];
    headcount: { total: number; withoutPin: number; withPin: number; kitchen: number; service: number; cleaning: number; documentsPending: number };
    departments: string[];
    designations: DesignationDef[];
  };
  stats: {
    activeStaffCount: number;
    clockedInCount: number;
    rostersCount: number;
    openAdvancesPaisa: number;
    latestPayrollNetPaisa: number;
    payrollRunsCount: number;
    pendingLeavesCount?: number;
    onLeaveTodayCount?: number;
  };
  leaves?: LeaveRecord[];
  leavePolicy?: LeavePolicy;
  leaveBalances?: LeaveBalanceLine[];
  rosters: ShiftRosterEntry[];
  attendance: AttendanceLogRecord[];
  advances: SalaryAdvanceRecord[];
  payrollRuns: PayrollRunRecord[];
}

export const HrPayrollHub: React.FC<{ ctx: SystemContextPayload }> = ({ ctx }) => {
  const [subTab, setSubTab] = useState<'EMPLOYEES' | 'ROSTER' | 'ATTENDANCE' | 'LEAVES' | 'ADVANCES' | 'PAYROLL'>('EMPLOYEES');
  const [overview, setOverview] = useState<HrOverviewPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const staffList = ctx.staff || [];
  const defaultStaffId = staffList[0]?.id || '';

  // Shift Roster form
  const [rosterStaffId, setRosterStaffId] = useState(defaultStaffId);
  const [shiftDate, setShiftDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [shiftType, setShiftType] = useState<ShiftType>('MORNING');
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('17:00');

  // Attendance form
  const [attStaffId, setAttStaffId] = useState(defaultStaffId);
  const [attMethod, setAttMethod] = useState<AttendanceMethod>('BIOMETRIC');

  // Advance / Peshgi form
  const [advStaffId, setAdvStaffId] = useState(defaultStaffId);
  const [advKind, setAdvKind] = useState<'PESHGI' | 'LOAN'>('PESHGI');
  const [advAmountPkr, setAdvAmountPkr] = useState('5000');
  const [advInstallments, setAdvInstallments] = useState('1');
  const [advReason, setAdvReason] = useState('');

  // Leave form
  const [leaveStaffId, setLeaveStaffId] = useState(defaultStaffId);
  const [leaveType, setLeaveType] = useState<LeaveType>('CASUAL');
  const [leaveFrom, setLeaveFrom] = useState(() => new Date().toISOString().slice(0, 10));
  const [leaveTo, setLeaveTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [leaveHalfDay, setLeaveHalfDay] = useState(false);
  const [leaveApproveNow, setLeaveApproveNow] = useState(true);
  const [leaveReason, setLeaveReason] = useState('');
  const [policyDraft, setPolicyDraft] = useState<LeavePolicy | null>(null);

  // Payroll form
  const [periodMonth, setPeriodMonth] = useState(() => new Date().toISOString().slice(0, 7));


  // Employee Master (HR-only staff without PIN)
  const [empName, setEmpName] = useState('');
  const [empPhone, setEmpPhone] = useState('');
  const [empDesignation, setEmpDesignation] = useState('Cleaner');
  const [empEmploymentType, setEmpEmploymentType] = useState('FULL_TIME');
  const [empSalaryPkr, setEmpSalaryPkr] = useState('40000');
  const [empCnic, setEmpCnic] = useState('');
  const [empSupervisor, setEmpSupervisor] = useState('');
  const [empSearch, setEmpSearch] = useState('');
  const [empFilter, setEmpFilter] = useState<'ALL' | 'WITHOUT_PIN' | 'WITH_PIN' | 'LEFT'>('ALL');
  const [empImportText, setEmpImportText] = useState('');
  const [pinGrant, setPinGrant] = useState<Record<string, { role: string; pin: string }>>({});
  const [salaryEdit, setSalaryEdit] = useState<Record<string, string>>({});
  const [bulkDate, setBulkDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [bulkMarks, setBulkMarks] = useState<Record<string, DayStatus>>({});

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/hr-payroll/overview', { credentials: 'include' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Failed to load HR & Payroll overview.');
      setOverview(data as HrOverviewPayload);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load HR & Payroll data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleAssignShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch('/api/v1/hr-payroll/roster', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          staffId: rosterStaffId || defaultStaffId,
          shiftDate,
          shiftType,
          startTime,
          endTime,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Failed to assign shift.');
      setToast(`Shift ${data.entry.shiftType} assigned to ${data.entry.staffName} on ${data.entry.shiftDate}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Shift assignment failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleClockIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch('/api/v1/hr-payroll/attendance/clock-in', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          staffId: attStaffId || defaultStaffId,
          method: attMethod,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Clock-in failed.');
      setToast(`${data.log.staffName} clocked in via ${data.log.method}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Clock-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleClockOut = async (attendanceId: string) => {
    setBusy(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch(`/api/v1/hr-payroll/attendance/${encodeURIComponent(attendanceId)}/clock-out`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Clock-out failed.');
      setToast(`${data.log.staffName} clocked out (${data.log.workedMinutes} mins worked).`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Clock-out failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleIssueAdvance = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setToast(null);
    try {
      const principalPaisa = Math.round(Number(advAmountPkr || 0) * 100);
      const res = await fetch('/api/v1/hr-payroll/advances', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          staffId: advStaffId || defaultStaffId,
          kind: advKind,
          principalPaisa,
          installmentsTotal: Number(advInstallments || 1),
          reason: advReason,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Failed to issue advance.');
      setToast(`${data.advance.kind} ${data.advance.advanceNumber} issued to ${data.advance.staffName}.`);
      setAdvReason('');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Advance creation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRequestLeave = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null); setToast(null);
    try {
      const res = await fetch('/api/v1/hr-payroll/leaves', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          staffId: leaveStaffId || defaultStaffId, leaveType,
          fromDate: leaveFrom, toDate: leaveHalfDay ? leaveFrom : leaveTo,
          halfDay: leaveHalfDay, reason: leaveReason, approve: leaveApproveNow,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Leave request failed.');
      setToast(`${data.leave.leaveType} leave ${data.leave.status.toLowerCase()} for ${data.leave.staffName} (${data.leave.totalDays} day(s)).`);
      setLeaveReason('');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Leave request failed.');
    } finally { setBusy(false); }
  };

  const handleDecideLeave = async (leaveId: string, status: 'APPROVED' | 'REJECTED' | 'CANCELLED') => {
    setBusy(true); setError(null); setToast(null);
    try {
      const res = await fetch(`/api/v1/hr-payroll/leaves/${encodeURIComponent(leaveId)}/status`, {
        method: 'PATCH', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Leave update failed.');
      setToast(`Leave ${data.leave.status.toLowerCase()} for ${data.leave.staffName}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Leave update failed.');
    } finally { setBusy(false); }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    const policy = policyDraft || overview?.leavePolicy;
    if (!policy) return;
    setBusy(true); setError(null); setToast(null);
    try {
      const res = await fetch('/api/v1/hr-payroll/leave-policy', {
        method: 'PUT', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(policy),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Leave policy save failed.');
      setToast('Leave policy saved.');
      setPolicyDraft(null);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Leave policy save failed.');
    } finally { setBusy(false); }
  };

  const handleRunPayroll = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch('/api/v1/hr-payroll/payroll/run', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ periodMonth }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Payroll run failed.');
      setToast(`Payroll ${data.run.runNumber} generated for ${data.run.periodMonth} (${formatPKR(data.run.totalNetPayablePaisa)}).`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payroll run failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleAdvancePayroll = async (runId: string, nextStatus: PayrollRunRecord['status']) => {
    setBusy(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch(`/api/v1/hr-payroll/payroll/${encodeURIComponent(runId)}/status`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Payroll status update failed.');
      const refStr = data.run.disbursementRef ? ` · Ref ${data.run.disbursementRef}` : '';
      setToast(`Payroll ${data.run.runNumber} moved to ${data.run.status}${refStr}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Status update failed.');
    } finally {
      setBusy(false);
    }
  };


  const handleAddEmployee = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null); setToast(null);
    try {
      const daily = empEmploymentType === 'DAILY_WAGE';
      const res = await fetch('/api/v1/hr-payroll/employees', {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: empName, phone: empPhone, designation: empDesignation,
          employmentType: empEmploymentType, salaryType: daily ? 'DAILY' : 'MONTHLY',
          baseSalaryPaisa: daily ? 0 : Math.round(Number(empSalaryPkr || 0) * 100),
          dailyRatePaisa: daily ? Math.round(Number(empSalaryPkr || 0) * 100) : 0,
          cnic: empCnic || undefined, supervisorName: empSupervisor || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Failed to add employee.');
      setToast(`${data.employee.name} added as ${data.employee.designation} (${data.employee.employeeCode}) — no PIN, HR record only.${data.warnings?.length ? ' ' + data.warnings.join(' ') : ''}`);
      setEmpName(''); setEmpPhone(''); setEmpCnic('');
      await loadOverview();
    } catch (err) { setError(err instanceof Error ? err.message : 'Add employee failed.'); }
    finally { setBusy(false); }
  };

  const handleImportEmployees = async () => {
    const rows = empImportText.split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
      const [name, phone, designation, salary, joiningDate] = line.split(',').map((c) => (c || '').trim());
      const daily = /daily/i.test(designation || '');
      return { name, phone, designation: designation || 'Kitchen Helper', employmentType: daily ? 'DAILY_WAGE' : 'FULL_TIME',
        salaryType: daily ? 'DAILY' : 'MONTHLY', baseSalaryPaisa: daily ? 0 : Math.round(Number(salary || 0) * 100),
        dailyRatePaisa: daily ? Math.round(Number(salary || 0) * 100) : 0, joiningDate: joiningDate || undefined };
    });
    if (!rows.length) { setError('Paste CSV rows first: Name, Phone, Designation, Salary PKR, Joining Date'); return; }
    setBusy(true); setError(null); setToast(null);
    try {
      const res = await fetch('/api/v1/hr-payroll/employees/import', {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Import failed.');
      setToast(`Imported ${data.created} employee(s)${data.skipped?.length ? `, skipped ${data.skipped.length}` : ''}.`);
      setEmpImportText('');
      await loadOverview();
    } catch (err) { setError(err instanceof Error ? err.message : 'Import failed.'); }
    finally { setBusy(false); }
  };

  const handleEmployeeLeft = async (emp: EmployeeRow) => {
    setBusy(true); setError(null); setToast(null);
    try {
      const res = await fetch(`/api/v1/hr-payroll/employees/${encodeURIComponent(emp.id)}`, {
        method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hrStatus: 'LEFT' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Update failed.');
      const st = data.settlement;
      setToast(`${emp.name} marked Left — record archived, login closed.${st ? ` Final settlement estimate: ${formatPKR(st.estimatedPayablePaisa)} (${st.presentDaysThisMonth} present day(s), advances ${formatPKR(st.openAdvancesPaisa)}).` : ''}`);
      await loadOverview();
    } catch (err) { setError(err instanceof Error ? err.message : 'Update failed.'); }
    finally { setBusy(false); }
  };

  const handleSaveSalary = async (emp: EmployeeRow) => {
    const raw = salaryEdit[emp.id];
    if (raw === undefined || raw.trim() === '') { setError('Enter salary amount first.'); return; }
    setBusy(true); setError(null); setToast(null);
    try {
      const paisa = Math.round(Number(raw || 0) * 100);
      const res = await fetch(`/api/v1/hr-payroll/employees/${encodeURIComponent(emp.id)}`, {
        method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(emp.salaryType === 'DAILY' ? { dailyRatePaisa: paisa } : { baseSalaryPaisa: paisa }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Salary update failed.');
      setToast(`Salary updated for ${emp.name}.`);
      await loadOverview();
    } catch (err) { setError(err instanceof Error ? err.message : 'Salary update failed.'); }
    finally { setBusy(false); }
  };

  const handleGrantPin = async (emp: EmployeeRow) => {
    const grant = pinGrant[emp.id] || { role: 'WAITER', pin: '' };
    if (!/^\d{4,6}$/.test(grant.pin)) { setError('PIN must be 4 to 6 digits.'); return; }
    setBusy(true); setError(null); setToast(null);
    try {
      const res = await fetch('/api/v1/staff/save', {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: emp.id, name: emp.name, role: grant.role, pin: grant.pin, baseSalaryPaisa: emp.baseSalaryPaisa }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || data.error || 'PIN grant failed.');
      setToast(`${emp.name} now has PIN access as ${grant.role}. HR history stays on the same record.`);
      await loadOverview();
    } catch (err) { setError(err instanceof Error ? err.message : 'PIN grant failed.'); }
    finally { setBusy(false); }
  };

  const handleBulkAttendance = async () => {
    const entries = Object.entries(bulkMarks).map(([staffId, status]) => ({ staffId, status }));
    if (!entries.length) { setError('Mark at least one employee first.'); return; }
    setBusy(true); setError(null); setToast(null);
    try {
      const res = await fetch('/api/v1/hr-payroll/attendance/bulk', {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workDate: bulkDate, entries }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Bulk attendance failed.');
      setToast(`Attendance marked for ${data.marked} employee(s) on ${bulkDate}.`);
      setBulkMarks({});
      await loadOverview();
    } catch (err) { setError(err instanceof Error ? err.message : 'Bulk attendance failed.'); }
    finally { setBusy(false); }
  };

  const stats = overview?.stats;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
            <Users className="w-5 h-5 text-emerald-600" />
            Enterprise HR, Shift Roster, Attendance &amp; Automated Payroll
          </h2>
          <p className="text-xs text-slate-500">
            Shift scheduling, attendance, paid and unpaid leave with approval and balances, advances, and monthly payroll with printable payslips.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {stats && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] font-bold uppercase text-slate-500">Active Staff</div>
            <div className="text-xl font-black text-slate-900 mt-1">{stats.activeStaffCount}</div>
            <div className="text-xs text-emerald-700 mt-0.5">{stats.clockedInCount} currently clocked in</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] font-bold uppercase text-slate-500">Scheduled Shifts</div>
            <div className="text-xl font-black text-slate-900 mt-1">{stats.rostersCount}</div>
            <div className="text-xs text-slate-500 mt-0.5">Conflict-checked roster</div>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5">
            <div className="text-[11px] font-bold uppercase text-amber-700">Open Peshgi / Loans</div>
            <div className="text-xl font-black text-amber-900 mt-1">{formatPKR(stats.openAdvancesPaisa)}</div>
            <div className="text-xs text-amber-700 mt-0.5">Auto-deducted on disbursement</div>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5">
            <div className="text-[11px] font-bold uppercase text-emerald-700">Latest Net Payroll</div>
            <div className="text-xl font-black text-emerald-900 mt-1">{formatPKR(stats.latestPayrollNetPaisa)}</div>
            <div className="text-xs text-emerald-700 mt-0.5">{stats.payrollRunsCount} run(s) recorded</div>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}
      {toast && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {toast}
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'EMPLOYEES' as const, label: '1. Employees', icon: Users },
          { id: 'ROSTER' as const, label: '2. Shift Roster', icon: Calendar },
          { id: 'ATTENDANCE' as const, label: '3. Attendance', icon: Fingerprint },
          { id: 'LEAVES' as const, label: '4. Leaves', icon: Palmtree },
          { id: 'ADVANCES' as const, label: '5. Peshgi & Staff Loans', icon: Banknote },
          { id: 'PAYROLL' as const, label: '6. Monthly Payroll & Payslips', icon: Clock },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition ${
                active ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>


      {/* SUB-TAB: EMPLOYEES (HR-only staff without PIN) */}
      {subTab === 'EMPLOYEES' && (
        <div className="space-y-5">
          {overview?.directory && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {[
                { label: 'Total Employees', value: overview.directory.headcount.total, sub: `${overview.directory.headcount.withPin} with PIN login` },
                { label: 'Without PIN (HR Only)', value: overview.directory.headcount.withoutPin, sub: 'Cleaning, kitchen, service support' },
                { label: 'Kitchen / Service / Cleaning', value: `${overview.directory.headcount.kitchen} / ${overview.directory.headcount.service} / ${overview.directory.headcount.cleaning}`, sub: 'Department headcount' },
                { label: 'Documents Pending', value: overview.directory.headcount.documentsPending, sub: 'CNIC not recorded yet' },
              ].map((c) => (
                <div key={c.label} className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="text-[11px] font-bold uppercase text-slate-500">{c.label}</div>
                  <div className="text-xl font-black text-slate-900 mt-1">{c.value}</div>
                  <div className="text-xs text-slate-500 mt-0.5">{c.sub}</div>
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            <form onSubmit={handleAddEmployee} className="xl:col-span-4 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="text-sm font-extrabold text-slate-900">Add Employee</h3>
              <p className="text-xs text-slate-500">Cleaning, janitor, kitchen helper and other support staff are added here with a full HR record and no PIN. They will not appear on POS login. PIN access can be given later from the list.</p>
              <input required value={empName} onChange={(e) => setEmpName(e.target.value)} placeholder="Full name" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
              <input required value={empPhone} onChange={(e) => setEmpPhone(e.target.value)} placeholder="Mobile number" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
              <select value={empDesignation} onChange={(e) => setEmpDesignation(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white">
                {(overview?.directory?.designations || [{ designation: 'Cleaner', department: 'Cleaning & Housekeeping' }]).map((d) => (
                  <option key={d.designation} value={d.designation}>{d.designation} — {d.department}</option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <select value={empEmploymentType} onChange={(e) => setEmpEmploymentType(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs bg-white">
                  <option value="FULL_TIME">Full-time</option>
                  <option value="PART_TIME">Part-time</option>
                  <option value="DAILY_WAGE">Daily-wage</option>
                  <option value="CONTRACT">Contract</option>
                  <option value="OUTSOURCED">Outsourced</option>
                </select>
                <input value={empSalaryPkr} onChange={(e) => setEmpSalaryPkr(e.target.value)} inputMode="numeric"
                  placeholder={empEmploymentType === 'DAILY_WAGE' ? 'Daily rate PKR' : 'Monthly salary PKR'}
                  className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs" />
              </div>
              <input value={empCnic} onChange={(e) => setEmpCnic(e.target.value)} placeholder="CNIC (optional — Documents Pending until added)" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
              <input value={empSupervisor} onChange={(e) => setEmpSupervisor(e.target.value)} placeholder="Supervisor (optional)" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
              <button disabled={busy} type="submit" className="w-full py-2.5 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 cursor-pointer disabled:opacity-50">
                Add Employee (No PIN)
              </button>
              <div className="border-t border-slate-100 pt-3 space-y-2">
                <div className="text-[11px] font-bold uppercase text-slate-500">Bulk Import (CSV paste)</div>
                <textarea value={empImportText} onChange={(e) => setEmpImportText(e.target.value)} rows={3}
                  placeholder={'Name, Phone, Designation, Salary PKR, Joining Date\nAli Raza, 03001234567, Cleaner, 40000, 2026-12-01'}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs font-mono" />
                <button disabled={busy} type="button" onClick={() => void handleImportEmployees()} className="w-full py-2 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 cursor-pointer disabled:opacity-50">
                  Import Employees
                </button>
              </div>
            </form>

            <div className="xl:col-span-8 rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-center gap-2 mb-3">
                <h3 className="text-sm font-extrabold text-slate-900 mr-auto">Employee Directory</h3>
                <input value={empSearch} onChange={(e) => setEmpSearch(e.target.value)} placeholder="Search name or phone" className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs" />
                <select value={empFilter} onChange={(e) => setEmpFilter(e.target.value as typeof empFilter)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white">
                  <option value="ALL">All active</option>
                  <option value="WITHOUT_PIN">Without PIN</option>
                  <option value="WITH_PIN">With PIN</option>
                  <option value="LEFT">Left / Archived</option>
                </select>
              </div>
              <div className="space-y-2">
                {(overview?.directory?.employees || [])
                  .filter((e) => empFilter === 'LEFT' ? (e.hrStatus === 'LEFT' || e.hrStatus === 'TERMINATED') : (e.hrStatus !== 'LEFT' && e.hrStatus !== 'TERMINATED'))
                  .filter((e) => empFilter === 'WITHOUT_PIN' ? !e.systemAccess : empFilter === 'WITH_PIN' ? e.systemAccess : true)
                  .filter((e) => !empSearch || e.name.toLowerCase().includes(empSearch.toLowerCase()) || (e.phone || '').includes(empSearch))
                  .map((e) => (
                    <div key={e.id} className="rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-slate-900">{e.name}</span>
                        {e.employeeCode && <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-bold">{e.employeeCode}</span>}
                        <span className="text-xs text-slate-600">{e.designation || e.role}{e.department ? ` · ${e.department}` : ''}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${e.systemAccess ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'}`}>
                          {e.systemAccess ? 'PIN LOGIN' : 'NO PIN — HR ONLY'}
                        </span>
                        {e.documentsPending && e.hrStatus === 'ACTIVE' && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">DOCUMENTS PENDING</span>
                        )}
                        {e.medicalCertificateRequired && e.hrStatus === 'ACTIVE' && (
                          <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 text-[10px] font-bold">MEDICAL CERT REQUIRED</span>
                        )}
                        <span className="ml-auto text-xs font-semibold text-slate-700">
                          {e.salaryType === 'DAILY' ? `${formatPKR(e.dailyRatePaisa)} / day` : `${formatPKR(e.baseSalaryPaisa)} / month`}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {e.phone || 'No phone'}{e.joiningDate ? ` · Joined ${e.joiningDate}` : ''}{e.supervisorName ? ` · Supervisor ${e.supervisorName}` : ''} · {e.employmentType.replace('_', ' ')}
                      </div>
                      {e.hrStatus === 'ACTIVE' && (
                        <div className="flex flex-wrap items-center gap-1.5 mt-2">
                          {!e.systemAccess && (
                            <>
                              <select value={(pinGrant[e.id]?.role) || 'WAITER'}
                                onChange={(ev) => setPinGrant((g) => ({ ...g, [e.id]: { role: ev.target.value, pin: g[e.id]?.pin || '' } }))}
                                className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs bg-white">
                                <option value="WAITER">Waiter</option>
                                <option value="CASHIER">Cashier</option>
                                <option value="KITCHEN">Kitchen</option>
                                <option value="MANAGER">Manager</option>
                              </select>
                              <input value={pinGrant[e.id]?.pin || ''} inputMode="numeric" maxLength={6} placeholder="New PIN"
                                onChange={(ev) => setPinGrant((g) => ({ ...g, [e.id]: { role: g[e.id]?.role || 'WAITER', pin: ev.target.value.replace(/\D/g, '') } }))}
                                className="w-24 rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
                              <button disabled={busy} type="button" onClick={() => void handleGrantPin(e)} className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer disabled:opacity-50">Give PIN Access</button>
                            </>
                          )}
                          <input value={salaryEdit[e.id] ?? String(Math.round((e.salaryType === 'DAILY' ? e.dailyRatePaisa : e.baseSalaryPaisa) / 100))} inputMode="numeric" placeholder={e.salaryType === 'DAILY' ? 'Daily rate PKR' : 'Monthly salary PKR'}
                            onChange={(ev) => setSalaryEdit((g) => ({ ...g, [e.id]: ev.target.value }))}
                            className="w-36 rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
                          <button disabled={busy} type="button" onClick={() => void handleSaveSalary(e)} className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer disabled:opacity-50">Save Salary</button>
                          <button disabled={busy} type="button" onClick={() => void handleEmployeeLeft(e)} className="px-2.5 py-1.5 rounded-lg border border-rose-200 bg-white text-xs font-bold text-rose-700 cursor-pointer disabled:opacity-50">Mark Left</button>
                        </div>
                      )}
                    </div>
                  ))}
                {(overview?.directory?.employees || []).length === 0 && (
                  <div className="text-xs text-slate-500 py-8 text-center">No employees yet. Add cleaning, kitchen and support staff from the form.</div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 1: SHIFT ROSTER */}
      {subTab === 'ROSTER' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <form onSubmit={handleAssignShift} className="xl:col-span-4 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Assign Staff Shift</h3>
            <select
              value={rosterStaffId}
              onChange={(e) => setRosterStaffId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
            >
              {staffList.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.role})
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="date"
                required
                value={shiftDate}
                onChange={(e) => setShiftDate(e.target.value)}
                className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
              />
              <select
                value={shiftType}
                onChange={(e) => setShiftType(e.target.value as ShiftType)}
                className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs bg-white"
              >
                <option value="MORNING">Morning Shift</option>
                <option value="EVENING">Evening Shift</option>
                <option value="NIGHT">Night Shift</option>
                <option value="SPLIT">Split Shift</option>
                <option value="OFF">Weekly Off</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
              />
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
              />
            </div>
            <button
              disabled={busy}
              type="submit"
              className="w-full py-2.5 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            >
              Assign Shift
            </button>
          </form>

          <div className="xl:col-span-8 rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="text-sm font-extrabold text-slate-900 mb-3">Scheduled Roster</h3>
            {(overview?.rosters || []).length === 0 ? (
              <div className="text-xs text-slate-500 py-8 text-center">No shifts assigned yet.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                      <th className="py-2 pr-3">Date</th>
                      <th className="py-2 px-3">Staff</th>
                      <th className="py-2 px-3">Shift</th>
                      <th className="py-2 px-3">Hours</th>
                      <th className="py-2 pl-3">Branch</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(overview?.rosters || []).map((r) => (
                      <tr key={r.id}>
                        <td className="py-2 pr-3 font-mono font-bold">{r.shiftDate}</td>
                        <td className="py-2 px-3 font-semibold text-slate-900">
                          {r.staffName} <span className="text-slate-500">({r.role})</span>
                        </td>
                        <td className="py-2 px-3">
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-800 font-bold text-[10px]">
                            {r.shiftType}
                          </span>
                        </td>
                        <td className="py-2 px-3 font-mono">
                          {r.startTime}–{r.endTime}
                        </td>
                        <td className="py-2 pl-3 text-slate-600">{r.branch}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 2: ATTENDANCE */}
      {subTab === 'ATTENDANCE' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <div className="xl:col-span-12 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <h3 className="text-sm font-extrabold text-slate-900 mr-auto">Supervisor Bulk Attendance</h3>
              <input type="date" value={bulkDate} onChange={(e) => setBulkDate(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs" />
              <button disabled={busy} type="button" onClick={() => void handleBulkAttendance()} className="px-3.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer disabled:opacity-50">
                Save Attendance ({Object.keys(bulkMarks).length})
              </button>
            </div>
            <p className="text-xs text-slate-500 mb-3">For staff without PIN or biometric: tick the whole team Present, Absent, Late or Half Day. This feeds leaves and payroll automatically.</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {(overview?.directory?.employees || [])
                .filter((e) => e.hrStatus !== 'LEFT' && e.hrStatus !== 'TERMINATED')
                .map((e) => (
                  <div key={e.id} className="flex items-center gap-2 rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2">
                    <div className="min-w-0 mr-auto">
                      <div className="text-xs font-bold text-slate-900 truncate">{e.name}</div>
                      <div className="text-[11px] text-slate-500 truncate">{e.designation || e.role}{e.systemAccess ? '' : ' · No PIN'}</div>
                    </div>
                    {(['PRESENT', 'ABSENT', 'LATE', 'HALF_DAY'] as DayStatus[]).map((st) => (
                      <button key={st} type="button"
                        onClick={() => setBulkMarks((m) => ({ ...m, [e.id]: st }))}
                        className={`px-2 py-1 rounded-md text-[10px] font-bold cursor-pointer ${bulkMarks[e.id] === st ? (st === 'ABSENT' ? 'bg-rose-600 text-white' : 'bg-slate-900 text-white') : 'bg-slate-200 text-slate-700'}`}>
                        {st === 'HALF_DAY' ? 'HALF' : st}
                      </button>
                    ))}
                  </div>
                ))}
            </div>
          </div>

          <form onSubmit={handleClockIn} className="xl:col-span-4 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Live Attendance Clock-In</h3>
            <select
              value={attStaffId}
              onChange={(e) => setAttStaffId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
            >
              {staffList.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.role})
                </option>
              ))}
            </select>
            <select
              value={attMethod}
              onChange={(e) => setAttMethod(e.target.value as AttendanceMethod)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
            >
              <option value="BIOMETRIC">Biometric Fingerprint / Face</option>
              <option value="PIN_TERMINAL">POS Staff PIN Terminal</option>
              <option value="GEO_SELFIE">Geo-Fenced Mobile Selfie</option>
            </select>
            <button
              disabled={busy}
              type="submit"
              className="w-full py-2.5 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
            >
              Clock In Staff
            </button>
          </form>

          <div className="xl:col-span-8 space-y-2.5">
            {(overview?.attendance || []).length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-xs text-slate-500">
                No attendance punches logged yet.
              </div>
            ) : (
              (overview?.attendance || []).map((a) => (
                <div key={a.id} className="rounded-xl border border-slate-200 bg-white p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">{a.staffName}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          a.status === 'CLOCKED_IN' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {a.dayStatus || a.status}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-bold">
                        {a.method}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      Date: {a.workDate} · In: {new Date(a.clockInAt).toLocaleTimeString()}
                      {a.clockOutAt ? ` · Out: ${new Date(a.clockOutAt).toLocaleTimeString()} (${a.workedMinutes}m)` : ''}
                    </div>
                    <div className="text-[11px] mt-1 flex flex-wrap gap-3">
                      {a.lateMinutes > 0 && (
                        <span className="text-rose-700 font-bold">
                          Late: {a.lateMinutes}m (-{formatPKR(a.latePenaltyPaisa)})
                        </span>
                      )}
                      {a.overtimeMinutes > 0 && (
                        <span className="text-emerald-700 font-bold">
                          OT: {a.overtimeMinutes}m (+{formatPKR(a.overtimePayPaisa)})
                        </span>
                      )}
                    </div>
                  </div>
                  {a.status === 'CLOCKED_IN' && (
                    <button
                      disabled={busy}
                      type="button"
                      onClick={() => void handleClockOut(a.id)}
                      className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer"
                    >
                      Clock Out
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}


      {/* SUB-TAB 3: LEAVES */}
      {subTab === 'LEAVES' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            <form onSubmit={handleRequestLeave} className="xl:col-span-4 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="text-sm font-extrabold text-slate-900">Add Leave</h3>
              <select value={leaveStaffId} onChange={(e) => setLeaveStaffId(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white">
                {staffList.map((s) => (<option key={s.id} value={s.id}>{s.name} ({s.role})</option>))}
              </select>
              <select value={leaveType} onChange={(e) => setLeaveType(e.target.value as LeaveType)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white">
                <option value="CASUAL">Casual Leave (Paid)</option>
                <option value="SICK">Sick Leave (Paid)</option>
                <option value="ANNUAL">Annual Leave (Paid)</option>
                <option value="UNPAID">Unpaid Leave</option>
              </select>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">From</label>
                  <input type="date" required value={leaveFrom} onChange={(e) => setLeaveFrom(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs" />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">To</label>
                  <input type="date" required disabled={leaveHalfDay} value={leaveHalfDay ? leaveFrom : leaveTo} onChange={(e) => setLeaveTo(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs disabled:bg-slate-100" />
                </div>
              </div>
              <input value={leaveReason} onChange={(e) => setLeaveReason(e.target.value)} placeholder="Reason (optional)" className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs" />
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                <input type="checkbox" checked={leaveHalfDay} onChange={(e) => setLeaveHalfDay(e.target.checked)} /> Half Day
              </label>
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                <input type="checkbox" checked={leaveApproveNow} onChange={(e) => setLeaveApproveNow(e.target.checked)} /> Approve Immediately
              </label>
              <button disabled={busy} type="submit" className="w-full py-2.5 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 cursor-pointer disabled:opacity-50">
                Save Leave
              </button>
            </form>

            <div className="xl:col-span-8 space-y-2.5">
              {(overview?.leaves || []).length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-xs text-slate-500">No leave records yet.</div>
              ) : (
                (overview?.leaves || []).map((lv) => (
                  <div key={lv.id} className="rounded-xl border border-slate-200 bg-white p-3.5 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-900">{lv.staffName}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${lv.status === 'APPROVED' ? 'bg-emerald-100 text-emerald-800' : lv.status === 'PENDING' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'}`}>{lv.status}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${lv.leaveType === 'UNPAID' ? 'bg-rose-100 text-rose-800' : 'bg-sky-100 text-sky-800'}`}>{lv.leaveType}{lv.leaveType === 'UNPAID' ? '' : ' · PAID'}</span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {lv.fromDate}{lv.toDate !== lv.fromDate ? ` to ${lv.toDate}` : ''} · {lv.totalDays} day(s){lv.halfDay ? ' · Half day' : ''}{lv.reason ? ` · ${lv.reason}` : ''}{lv.decidedBy ? ` · ${lv.decidedBy}` : ''}
                      </div>
                    </div>
                    <div className="flex gap-1.5">
                      {lv.status === 'PENDING' && (
                        <>
                          <button disabled={busy} type="button" onClick={() => void handleDecideLeave(lv.id, 'APPROVED')} className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer disabled:opacity-50">Approve</button>
                          <button disabled={busy} type="button" onClick={() => void handleDecideLeave(lv.id, 'REJECTED')} className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold cursor-pointer disabled:opacity-50">Reject</button>
                        </>
                      )}
                      {(lv.status === 'PENDING' || lv.status === 'APPROVED') && (
                        <button disabled={busy} type="button" onClick={() => void handleDecideLeave(lv.id, 'CANCELLED')} className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 cursor-pointer disabled:opacity-50">Cancel</button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            <div className="xl:col-span-8 rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="text-sm font-extrabold text-slate-900 mb-3">Leave Balances ({new Date().getFullYear()})</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                    <th className="py-2 pr-3">Staff</th><th className="py-2 px-2 text-right">Casual Left</th>
                    <th className="py-2 px-2 text-right">Sick Left</th><th className="py-2 px-2 text-right">Annual Left</th>
                    <th className="py-2 pl-2 text-right">Unpaid Taken</th>
                  </tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {(overview?.leaveBalances || []).map((b) => (
                      <tr key={b.staffId}>
                        <td className="py-2 pr-3 font-bold text-slate-900">{b.staffName}</td>
                        <td className="py-2 px-2 text-right font-mono">{b.casualRemaining} <span className="text-slate-400">({b.casualUsed} used)</span></td>
                        <td className="py-2 px-2 text-right font-mono">{b.sickRemaining} <span className="text-slate-400">({b.sickUsed} used)</span></td>
                        <td className="py-2 px-2 text-right font-mono">{b.annualRemaining} <span className="text-slate-400">({b.annualUsed} used)</span></td>
                        <td className="py-2 pl-2 text-right font-mono text-rose-700">{b.unpaidDays}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <form onSubmit={handleSavePolicy} className="xl:col-span-4 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="text-sm font-extrabold text-slate-900">Leave Policy</h3>
              {(() => {
                const policy = policyDraft || overview?.leavePolicy;
                if (!policy) return null;
                const set = (patch: Partial<LeavePolicy>) => setPolicyDraft({ ...policy, ...patch });
                const numField = (label: string, key: 'casualQuotaDays' | 'sickQuotaDays' | 'annualQuotaDays' | 'payrollDivisorDays') => (
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">{label}</label>
                    <input type="number" min={0} max={60} step={key === 'payrollDivisorDays' ? 1 : 0.5} value={policy[key]}
                      onChange={(e) => set({ [key]: Number(e.target.value) } as Partial<LeavePolicy>)}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs" />
                  </div>
                );
                return (
                  <>
                    <div className="grid grid-cols-3 gap-2">
                      {numField('Casual / Year', 'casualQuotaDays')}
                      {numField('Sick / Year', 'sickQuotaDays')}
                      {numField('Annual / Year', 'annualQuotaDays')}
                    </div>
                    {numField('Payroll Days in Month', 'payrollDivisorDays')}
                    <label className="flex items-start gap-2 text-xs font-semibold text-slate-700">
                      <input type="checkbox" className="mt-0.5" checked={policy.absentDeductionEnabled}
                        onChange={(e) => set({ absentDeductionEnabled: e.target.checked })} />
                      Deduct absent days (rostered day with no attendance and no approved leave)
                    </label>
                    <button disabled={busy} type="submit" className="w-full py-2.5 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 cursor-pointer disabled:opacity-50">Save Policy</button>
                  </>
                );
              })()}
            </form>
          </div>
        </div>
      )}

      {/* SUB-TAB 4: PESHGI & LOANS */}
      {subTab === 'ADVANCES' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <form onSubmit={handleIssueAdvance} className="xl:col-span-4 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Issue Peshgi / Staff Loan</h3>
            <select
              value={advStaffId}
              onChange={(e) => setAdvStaffId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
            >
              {staffList.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} (Base {formatPKR(s.baseSalaryPaisa)})
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={advKind}
                onChange={(e) => setAdvKind(e.target.value as 'PESHGI' | 'LOAN')}
                className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs bg-white"
              >
                <option value="PESHGI">Peshgi (Salary Advance)</option>
                <option value="LOAN">Multi-Month Loan</option>
              </select>
              <input
                type="number"
                min={100}
                required
                value={advAmountPkr}
                onChange={(e) => setAdvAmountPkr(e.target.value)}
                placeholder="Amount (PKR)"
                className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                min={1}
                max={24}
                value={advInstallments}
                onChange={(e) => setAdvInstallments(e.target.value)}
                placeholder="Installments"
                className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
              />
              <input
                value={advReason}
                onChange={(e) => setAdvReason(e.target.value)}
                placeholder="Reason (optional)"
                className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
              />
            </div>
            <button
              disabled={busy}
              type="submit"
              className="w-full py-2.5 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            >
              Approve &amp; Issue Advance
            </button>
          </form>

          <div className="xl:col-span-8 space-y-2.5">
            {(overview?.advances || []).length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-xs text-slate-500">
                No Peshgi advances or staff loans recorded.
              </div>
            ) : (
              (overview?.advances || []).map((adv) => (
                <div key={adv.id} className="rounded-xl border border-slate-200 bg-white p-3.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-black text-slate-900">{adv.advanceNumber}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          adv.status === 'SETTLED' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {adv.status}
                      </span>
                      <span className="text-xs font-bold text-slate-800">{adv.staffName}</span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {adv.kind} · {adv.installmentsTotal} installment(s) of {formatPKR(adv.installmentPaisa)}
                      {adv.reason ? ` · ${adv.reason}` : ''}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-sm font-black text-slate-900">Principal: {formatPKR(adv.principalPaisa)}</div>
                    <div className="text-xs font-bold text-amber-700">Remaining: {formatPKR(adv.remainingPaisa)}</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 5: MONTHLY PAYROLL & PAYSLIPS */}
      {subTab === 'PAYROLL' && (
        <div className="space-y-4">
          <form onSubmit={handleRunPayroll} className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Payroll Month (YYYY-MM)</label>
              <input
                type="month"
                required
                value={periodMonth}
                onChange={(e) => setPeriodMonth(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <button
              disabled={busy}
              type="submit"
              className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            >
              Generate Monthly Payroll Run
            </button>
          </form>

          {(overview?.payrollRuns || []).length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-xs text-slate-500">
              No payroll runs generated yet. Select a month above to calculate automated payslips.
            </div>
          ) : (
            (overview?.payrollRuns || []).map((run) => (
              <div key={run.id} id={`payroll-run-${run.id}`} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-black text-slate-900">{run.runNumber}</span>
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-xs font-bold text-slate-800">
                        {run.periodMonth}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          run.status === 'DISBURSED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : run.status === 'APPROVED'
                            ? 'bg-indigo-100 text-indigo-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {run.status}
                      </span>
                      {run.disbursementRef && (
                        <span className="font-mono text-[11px] font-bold text-emerald-700">{run.disbursementRef}</span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      Gross: {formatPKR(run.totalGrossPaisa)} · Deductions: {formatPKR(run.totalDeductionsPaisa)} ·{' '}
                      <strong className="text-slate-900">Net Payable: {formatPKR(run.totalNetPayablePaisa)}</strong>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {run.status === 'DRAFT' && (
                      <button
                        disabled={busy}
                        type="button"
                        onClick={() => void handleAdvancePayroll(run.id, 'APPROVED')}
                        className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold cursor-pointer"
                      >
                        Approve Payroll
                      </button>
                    )}
                    {run.status !== 'DISBURSED' && (
                      <button
                        disabled={busy}
                        type="button"
                        onClick={() => void handleAdvancePayroll(run.id, 'DISBURSED')}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                      >
                        Disburse &amp; Deduct Advances
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const el = document.getElementById(`payroll-run-${run.id}`);
                        if (el) printElementInIsolation(el, { title: `Payroll ${run.runNumber}`, pageSize: 'A4' });
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" /> Print A4 Sheet
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead>
                      <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                        <th className="py-2 pr-3">Staff</th>
                        <th className="py-2 px-2 text-right">Base</th>
                        <th className="py-2 px-2 text-right">OT + Tips</th>
                        <th className="py-2 px-2 text-right">Late Fines</th>
                        <th className="py-2 px-2 text-right">Peshgi / Loan</th>
                        <th className="py-2 px-2 text-right">Leave / Absent</th>
                        <th className="py-2 pl-2 text-right">Net Payable</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {run.payslips.map((p) => (
                        <tr key={p.staffId}>
                          <td className="py-2 pr-3 font-bold text-slate-900">
                            {p.staffName} <span className="text-slate-500 font-normal">({p.role})</span>
                          </td>
                          <td className="py-2 px-2 text-right font-mono">{formatPKR(p.baseSalaryPaisa)}</td>
                          <td className="py-2 px-2 text-right font-mono text-emerald-700">
                            +{formatPKR(p.overtimePaisa + p.tipPoolPaisa)}
                          </td>
                          <td className="py-2 px-2 text-right font-mono text-rose-700">-{formatPKR(p.lateFinesPaisa)}</td>
                          <td className="py-2 px-2 text-right font-mono text-amber-700">
                            -{formatPKR(p.peshgiDeductionPaisa)}
                          </td>
                          <td className="py-2 px-2 text-right font-mono text-rose-700">
                            -{formatPKR(p.leaveDeductionPaisa || 0)}
                            <div className="text-[10px] text-slate-500 font-sans">
                              Paid {p.paidLeaveDays || 0}d · Unpaid {p.unpaidLeaveDays || 0}d{(p.absentDays || 0) > 0 ? ` · Absent ${p.absentDays}d` : ''}
                            </div>
                          </td>
                          <td className="py-2 pl-2 text-right font-mono font-black text-slate-900">
                            {formatPKR(p.netPayablePaisa)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
