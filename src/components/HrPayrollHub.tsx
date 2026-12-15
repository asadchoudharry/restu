import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Calendar,
  CheckCircle2,
  Clock,
  Fingerprint,
  Printer,
  RefreshCw,
  Users,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';
import { printElementInIsolation } from '../utils/printDocument.ts';

type ShiftType = 'MORNING' | 'EVENING' | 'NIGHT' | 'SPLIT' | 'OFF';
type AttendanceMethod = 'BIOMETRIC' | 'PIN_TERMINAL' | 'GEO_SELFIE';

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

interface HrOverviewPayload {
  stats: {
    activeStaffCount: number;
    clockedInCount: number;
    rostersCount: number;
    openAdvancesPaisa: number;
    latestPayrollNetPaisa: number;
    payrollRunsCount: number;
  };
  rosters: ShiftRosterEntry[];
  attendance: AttendanceLogRecord[];
  advances: SalaryAdvanceRecord[];
  payrollRuns: PayrollRunRecord[];
}

export const HrPayrollHub: React.FC<{ ctx: SystemContextPayload }> = ({ ctx }) => {
  const [subTab, setSubTab] = useState<'ROSTER' | 'ATTENDANCE' | 'ADVANCES' | 'PAYROLL'>('ROSTER');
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

  // Payroll form
  const [periodMonth, setPeriodMonth] = useState(() => new Date().toISOString().slice(0, 7));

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
            Weekly shift scheduling with conflict detection, Biometric/PIN/Geo attendance with OT &amp; late fines, Peshgi/Loan deductions, and printable A4 payslips.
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
          { id: 'ROSTER' as const, label: '1. Shift Roster', icon: Calendar },
          { id: 'ATTENDANCE' as const, label: '2. Biometric / PIN Attendance', icon: Fingerprint },
          { id: 'ADVANCES' as const, label: '3. Peshgi & Staff Loans', icon: Banknote },
          { id: 'PAYROLL' as const, label: '4. Monthly Payroll & Payslips', icon: Clock },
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
                        {a.status}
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

      {/* SUB-TAB 3: PESHGI & LOANS */}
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

      {/* SUB-TAB 4: MONTHLY PAYROLL & PAYSLIPS */}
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
