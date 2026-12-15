import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  advancePayrollRunStatus,
  assignShiftRoster,
  clockInStaff,
  clockOutStaff,
  generateMonthlyPayrollRun,
  getTenantHrPayrollState,
  issueSalaryAdvance,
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
      },
      rosters: state.rosters.slice(0, 100),
      attendance: state.attendance.slice(0, 100),
      advances: state.advances.slice(0, 100),
      payrollRuns: state.payrollRuns.slice(0, 24),
    });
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
    const result = advancePayrollRunStatus(state, String(req.params.id || ''), status);
    if (!result.ok) {
      res.status(404).json(result);
      return;
    }
    res.json(result);
  });

  return router;
}
