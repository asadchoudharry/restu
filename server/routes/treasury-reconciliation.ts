import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import { postJournal as postNormalizedGlJournal, recordGlPostingFailure } from '../services/accounting-gl-engine.ts';
import {
  advanceDepositSlipStatus,
  createCashDepositSlip,
  getTenantTreasuryState,
  importBankStatementCsv,
  importBankStatementLine,
  manualMatchStatementLine,
  upsertPnlBudgetRow,
} from '../services/treasury-reconciliation-engine.ts';

export function createTreasuryReconciliationRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  router.get('/overview', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantTreasuryState(scope.tenantId);

    const totalLines = state.statementLines.length;
    const matchedLines = state.statementLines.filter((l) => l.status !== 'UNMATCHED').length;
    const unmatchedLinesCount = totalLines - matchedLines;
    const matchRatePct = totalLines > 0 ? Math.round((matchedLines / totalLines) * 100) : 100;

    const cashInTransitPaisa = state.depositSlips
      .filter((s) => s.status !== 'DEPOSITED')
      .reduce((sum, s) => sum + s.cashAmountPaisa, 0);
    const depositedCashPaisa = state.depositSlips
      .filter((s) => s.status === 'DEPOSITED')
      .reduce((sum, s) => sum + s.cashAmountPaisa, 0);

    const varianceAlerts = state.budgets.filter((b) => b.alertLevel !== 'ON_TRACK');

    res.json({
      ok: true,
      kpis: {
        totalLines,
        unmatchedLinesCount,
        matchRatePct,
        cashInTransitPaisa,
        depositedCashPaisa,
        overBudgetAlertsCount: varianceAlerts.length,
      },
      statementLines: state.statementLines,
      depositSlips: state.depositSlips,
      budgets: state.budgets,
      varianceAlerts,
    });
  });

  router.post('/statement-lines/import-csv', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantTreasuryState(scope.tenantId);
    const result = importBankStatementCsv(state, scope.db, req.body || {});
    if (!result.ok) { res.status(400).json(result); return; }
    res.status(201).json(result);
  });

  router.post('/statement-lines', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantTreasuryState(scope.tenantId);
    const result = importBankStatementLine(state, scope.db, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.patch('/statement-lines/:id/match', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantTreasuryState(scope.tenantId);
    const result = manualMatchStatementLine(state, scope.db, req.params.id, req.body || {});
    if (!result.ok) {
      const code = result.error === 'LINE_NOT_FOUND' ? 404 : result.error === 'ALREADY_MATCHED' ? 409 : 400;
      res.status(code).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/deposit-slips', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantTreasuryState(scope.tenantId);
    const result = createCashDepositSlip(state, {
      ...req.body,
      preparedBy: scope.user?.name || 'Manager',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.patch('/deposit-slips/:id/advance', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantTreasuryState(scope.tenantId);
    const result = advanceDepositSlipStatus(state, scope.db, req.params.id);
    if (!result.ok) {
      const code = result.error === 'SLIP_NOT_FOUND' ? 404 : 409;
      res.status(code).json(result);
      return;
    }
    try {
      const slip = (result as { slip?: { id?: string; slipNumber?: string; status?: string; amountPaisa?: number } }).slip;
      if (slip && (slip.status === 'DEPOSITED' || slip.status === 'BANK_CREDITED' || slip.status === 'CLEARED') && Number(slip.amountPaisa || 0) > 0) {
        postNormalizedGlJournal(scope.tenantId, {
          ref: slip.slipNumber || `DEP-${slip.id}`,
          branchId: scope.db?.branchName || 'HQ',
          sourceModule: 'TreasuryDepositSlip',
          sourceDocId: slip.id || String(req.params.id),
          description: `Safe-to-Bank CIT deposit cleared (${slip.slipNumber || slip.id})`,
          createdBy: scope.user?.name || 'Manager',
          lines: [
            { accountCode: '1010', debitPaisa: Math.round(Number(slip.amountPaisa)), creditPaisa: 0 },
            { accountCode: '1002', debitPaisa: 0, creditPaisa: Math.round(Number(slip.amountPaisa)) },
          ],
        });
      }
    } catch (glErr) {
      recordGlPostingFailure(scope.tenantId, { ref: String(req.params.id), sourceModule: 'TreasuryDepositSlip', sourceDocId: String(req.params.id), errorMessage: glErr instanceof Error ? glErr.message : String(glErr) });
    }
    res.json(result);
  });

  router.put('/budgets', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantTreasuryState(scope.tenantId);
    const result = upsertPnlBudgetRow(state, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  return router;
}
