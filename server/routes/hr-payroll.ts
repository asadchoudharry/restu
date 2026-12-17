import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  postJournal as postNormalizedGlJournal,
  postPayrollApproveJournal,
  postPayrollDisburseJournal,
  recordGlPostingFailure,
} from '../services/accounting-gl-engine.ts';
import {
  advancePayrollRunStatus,
  assignShiftRoster,
  bulkMarkAttendance,
  clockInStaff,
  clockOutStaff,
  createEmployee,
  decideLeave,
  employeeDirectory,
  generateMonthlyPayrollRun,
  getTenantHrPayrollState,
  importEmployees,
  issueSalaryAdvance,
  leaveBalancesForYear,
  requestLeave,
  updateEmployee,
  updateLeavePolicy,
  type PayrollRunRecord,
} from '../services/hr-payroll-engine.ts';

export function createHrPayrollRouter(deps: {
  adminOnly: RequestHandler;
  financeReadRoles: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  router.get('/overview', deps.financeReadRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantHrPayrollState(scope.tenantId);
    const activeStaff = (scope.db.staff || []).filter((s) => s.status !== 'DISABLED');
    const clockedInCount = state.attendance.filter((a) => a.status === 'CLOCKED_IN').length;
    const openAdvancesPaisa = state.advances
      .filter((a) => a.status === 'ACTIVE')
      .reduce((sum, a) => sum + a.remainingPaisa, 0);
    const latestRun = state.payrollRuns[0] || null;

    res.json({
      ok: true,
      stats: {
        activeStaffCount: activeStaff.length,
        clockedInCount,
        rostersCount: state.rosters.length,
        openAdvancesPaisa,
        latestPayrollNetPaisa: latestRun ? latestRun.totalNetPayablePaisa : 0,
        payrollRunsCount: state.payrollRuns.length,
        pendingLeavesCount: state.leaves.filter((l) => l.status === 'PENDING').length,
        onLeaveTodayCount: state.leaves.filter(
          (l) => l.status === 'APPROVED' && l.fromDate <= new Date().toISOString().slice(0, 10) && new Date().toISOString().slice(0, 10) <= l.toDate
        ).length,
      },
      directory: employeeDirectory(scope.db),
      leaves: state.leaves.slice(0, 200),
      leavePolicy: state.leavePolicy,
      leaveBalances: leaveBalancesForYear(state, scope.db, new Date().getFullYear()),
      rosters: state.rosters.slice(0, 100),
      attendance: state.attendance.slice(0, 100),
      advances: state.advances.slice(0, 100),
      payrollRuns: state.payrollRuns.slice(0, 24),
    });
  });

  // Employee Master: HR-only staff (cleaning, janitor, kitchen helper) are
  // added here without any PIN; system access is granted separately.
  router.post('/employees', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const result = createEmployee(scope.db, req.body || {});
    if (!result.ok) { res.status(400).json(result); return; }
    const { pin, pinHash, ...safe } = result.employee as unknown as Record<string, unknown>;
    res.status(201).json({ ok: true, employee: safe, warnings: result.warnings });
  });

  router.post('/employees/import', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    if (rows.length === 0) { res.status(400).json({ error: 'NO_ROWS', message: 'No employee rows to import.' }); return; }
    res.status(201).json({ ok: true, ...importEmployees(scope.db, rows) });
  });

  router.patch('/employees/:id', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantHrPayrollState(scope.tenantId);
    const result = updateEmployee(state, scope.db, String(req.params.id || ''), req.body || {});
    if (!result.ok) { res.status(404).json(result); return; }
    const { pin, pinHash, ...safe } = result.employee as unknown as Record<string, unknown>;
    res.json({ ok: true, employee: safe, warnings: result.warnings, settlement: result.settlement });
  });

  router.post('/attendance/bulk', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantHrPayrollState(scope.tenantId);
    const result = bulkMarkAttendance(state, scope.db, {
      workDate: String(req.body?.workDate || ''),
      entries: Array.isArray(req.body?.entries) ? req.body.entries : [],
      actor: scope.user?.name || 'Supervisor',
      reason: req.body?.reason,
    });
    if (!result.ok) { res.status(400).json(result); return; }
    res.status(201).json(result);
  });

  router.post('/roster', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantHrPayrollState(scope.tenantId);
    const b = req.body || {};
    const result = assignShiftRoster(state, scope.db, {
      staffId: String(b.staffId || ''),
      shiftDate: String(b.shiftDate || ''),
      shiftType: b.shiftType || 'MORNING',
      startTime: b.startTime,
      endTime: b.endTime,
      branch: b.branch,
      actor: scope.user?.name || 'Manager',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.post('/attendance/clock-in', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantHrPayrollState(scope.tenantId);
    const b = req.body || {};
    const result = clockInStaff(state, scope.db, {
      staffId: String(b.staffId || ''),
      method: b.method || 'BIOMETRIC',
      workDate: b.workDate,
      clockInIso: b.clockInIso,
      scheduledStartTime: b.scheduledStartTime,
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.post('/attendance/:id/clock-out', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantHrPayrollState(scope.tenantId);
    const result = clockOutStaff(state, scope.db, {
      attendanceId: String(req.params.id || ''),
      clockOutIso: req.body?.clockOutIso,
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/leaves', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantHrPayrollState(scope.tenantId);
    const b = req.body || {};
    const result = requestLeave(state, scope.db, {
      staffId: String(b.staffId || ''),
      leaveType: b.leaveType || 'CASUAL',
      fromDate: String(b.fromDate || ''),
      toDate: String(b.toDate || b.fromDate || ''),
      halfDay: Boolean(b.halfDay),
      reason: b.reason,
      approve: Boolean(b.approve),
      actor: scope.user?.name || 'Manager',
    });
    if (!result.ok) { res.status(400).json(result); return; }
    res.status(201).json(result);
  });

  router.patch('/leaves/:id/status', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantHrPayrollState(scope.tenantId);
    const status = String(req.body?.status || '').toUpperCase();
    if (!['APPROVED', 'REJECTED', 'CANCELLED'].includes(status)) {
      res.status(400).json({ error: 'INVALID_STATUS', message: 'Invalid leave status.' });
      return;
    }
    const result = decideLeave(state, String(req.params.id || ''), status as 'APPROVED' | 'REJECTED' | 'CANCELLED', scope.user?.name || 'Manager');
    if (!result.ok) { res.status(400).json(result); return; }
    res.json(result);
  });

  router.put('/leave-policy', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantHrPayrollState(scope.tenantId);
    const result = updateLeavePolicy(state, req.body || {});
    if (!result.ok) { res.status(400).json(result); return; }
    res.json(result);
  });

  router.post('/advances', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantHrPayrollState(scope.tenantId);
    const b = req.body || {};
    const result = issueSalaryAdvance(state, scope.db, {
      staffId: String(b.staffId || ''),
      kind: b.kind || 'PESHGI',
      principalPaisa: Number(b.principalPaisa || 0),
      installmentsTotal: b.installmentsTotal,
      reason: b.reason,
      actor: scope.user?.name || 'Owner',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    try {
      const amt = Math.round(Number(b.principalPaisa || 0));
      const advId = (result as { advance?: { id?: string } }).advance?.id || `adv-${Date.now()}`;
      if (amt > 0) {
        postNormalizedGlJournal(scope.tenantId, {
          ref: `PSH-${advId.slice(-6)}`,
          branchId: scope.db?.branchName || 'HQ',
          sourceModule: 'HrPayrollAdvance',
          sourceDocId: advId,
          description: `Staff salary advance (Peshgi) to ${String(b.staffId || 'staff')}`,
          createdBy: scope.user?.name || 'Owner',
          lines: [
            { accountCode: '1405', debitPaisa: amt, creditPaisa: 0, partyType: 'STAFF', partyId: String(b.staffId || '') },
            { accountCode: '1010', debitPaisa: 0, creditPaisa: amt },
          ],
        });
      }
    } catch (glErr) {
      recordGlPostingFailure(scope.tenantId, { ref: String(b.staffId || 'ADV'), sourceModule: 'HrPayrollAdvance', errorMessage: glErr instanceof Error ? glErr.message : String(glErr) });
    }
    res.status(201).json(result);
  });

  router.post('/payroll/run', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantHrPayrollState(scope.tenantId);
    const result = generateMonthlyPayrollRun(state, scope.db, {
      periodMonth: String(req.body?.periodMonth || ''),
      actor: scope.user?.name || 'Owner',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.patch('/payroll/:id/status', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantHrPayrollState(scope.tenantId);
    const allowed: PayrollRunRecord['status'][] = ['DRAFT', 'APPROVED', 'DISBURSED'];
    const status = String(req.body?.status || '').toUpperCase() as PayrollRunRecord['status'];
    if (!allowed.includes(status)) {
      res.status(400).json({ error: 'INVALID_STATUS', message: 'Invalid payroll run status.' });
      return;
    }
    const prevStatus = state.payrollRuns.find((r) => r.id === String(req.params.id || ''))?.status;
    const result = advancePayrollRunStatus(state, String(req.params.id || ''), status);
    if (!result.ok) {
      res.status(404).json(result);
      return;
    }
    try {
      // Ledger connection: use the run's real journalSummary fields.
      // (Previously read non-existent totalNetPaisa/totalAdvance… fields,
      // so the disburse journal never posted and approve overstated the
      // salary payable by ignoring deductions/advance recovery.)
      const run = result.run;
      const runId = run.id;
      const postApprove = () => {
        const expense = Math.round(Number(run.journalSummary?.debitSalariesExpensePaisa || 0));
        const advRecovery = Math.round(Number(run.journalSummary?.creditAdvancesRecoveredPaisa || 0));
        if (expense > 0) {
          postPayrollApproveJournal(scope.tenantId, {
            payRunId: runId,
            periodLabel: run.periodMonth || new Date().toISOString().slice(0, 7),
            // debitSalariesExpense = gross - non-advance deductions, so
            // net payable = expense - advance recovery = totalNetPayable.
            baseSalariesPaisa: expense,
            advanceRecoveryPaisa: advRecovery,
            branchId: scope.db?.branchName || 'HQ',
            actor: scope.user?.name || 'Owner',
          });
        }
      };
      if (status === 'APPROVED' && prevStatus !== 'APPROVED' && prevStatus !== 'DISBURSED') {
        postApprove();
      } else if (status === 'DISBURSED' && prevStatus !== 'DISBURSED') {
        // DRAFT -> DISBURSED must still book the approval accrual first
        // (idempotency keys make a repeat approve a no-op).
        if (prevStatus === 'DRAFT') postApprove();
        const net = Math.round(Number(run.totalNetPayablePaisa || 0));
        if (net > 0) {
          postPayrollDisburseJournal(scope.tenantId, {
            payRunId: runId,
            netAmountPaisa: net,
            bankAccountCode: '1010',
            branchId: scope.db?.branchName || 'HQ',
            actor: scope.user?.name || 'Owner',
          });
        }
      }
    } catch (glErr) {
      recordGlPostingFailure(scope.tenantId, { ref: String(req.params.id || ''), sourceModule: 'HrPayroll', sourceDocId: String(req.params.id || ''), errorMessage: glErr instanceof Error ? glErr.message : String(glErr) });
    }
    res.json(result);
  });

  return router;
}
