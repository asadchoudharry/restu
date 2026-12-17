import express, { type Request, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  addCustomAccount,
  approveDraftJournal,
  approvePettyCashVoucher,
  listGlPostingFailures,
  resolveGlPostingFailure,
  voidPettyCashVoucher,
  closeFiscalYear,
  createPettyCashFund,
  createPettyCashVoucher,
  deactivateAccount,
  getAccountantExportPack,
  getAccountingState,
  getAccountLedger,
  getAgingReport,
  getBalanceSheet,
  getBankReconciliationProof,
  getBudgetVsActual,
  getCashFlowForecastFromHistory,
  getCashFlowStatement,
  getPettyFundBalance,
  getProfitAndLoss,
  getTaxMovementReport,
  getTrialBalance,
  importBankStatementLines,
  importOpeningBalances,
  matchBankStatementLine,
  performPettyCashCount,
  postJournal,
  postTaxRemittanceJournal,
  postTreasuryCategoryPayoutJournal,
  registerBankAccount,
  registerFixedAsset,
  rejectPettyCashVoucher,
  replenishPettyCashFund,
  reverseJournal,
  runMonthlyDepreciation,
  setAccountBudget,
  unmatchBankStatementLine,
  updateAccountingPolicy,
  updatePeriodChecklistAndLock,
} from '../services/accounting-gl-engine.ts';

function getTenantId(): string {
  return getRequestScope()?.tenantId || 'default-tenant';
}

function getActor(req: Request): string {
  const user = (req as Request & { user?: { name?: string; email?: string; id?: string } }).user;
  return user?.name || user?.email || user?.id || 'finance-admin';
}

export function createAccountingGlRouter() {
  const router = express.Router();

  // State, Policy & COA
  router.get('/state', (_req: Request, res: Response) => {
    const state = getAccountingState(getTenantId());
    res.json({
      policy: state.policy,
      coa: state.coa,
      entryCount: state.entries.length,
      periods: state.periods,
      pettyFunds: state.pettyFunds,
      bankAccounts: state.bankAccounts,
      fixedAssets: state.fixedAssets,
    });
  });

  router.patch('/policy', (req: Request, res: Response) => {
    try {
      res.json({ policy: updateAccountingPolicy(getTenantId(), req.body || {}) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update policy' });
    }
  });

  router.post('/coa', (req: Request, res: Response) => {
    try {
      res.status(201).json({ account: addCustomAccount(getTenantId(), req.body) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add account' });
    }
  });

  router.delete('/coa/:code', (req: Request, res: Response) => {
    try {
      deactivateAccount(getTenantId(), req.params.code);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Cannot deactivate account' });
    }
  });

  // Journals (post, approve draft, reverse, opening balances)
  router.get('/journals', (req: Request, res: Response) => {
    const state = getAccountingState(getTenantId());
    const fromDate = typeof req.query.fromDate === 'string' ? req.query.fromDate : undefined;
    const toDate = typeof req.query.toDate === 'string' ? req.query.toDate : undefined;
    const entries = state.entries.filter((e) => {
      if (fromDate && e.entryDate < fromDate) return false;
      if (toDate && e.entryDate > toDate) return false;
      return true;
    });
    res.json({ total: entries.length, entries });
  });

  router.post('/journals', (req: Request, res: Response) => {
    try {
      const entry = postJournal(getTenantId(), {
        ...req.body,
        sourceModule: req.body?.sourceModule || 'ManualJournal',
        createdBy: getActor(req),
      });
      res.status(201).json({ entry });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Journal post failed' });
    }
  });

  router.post('/journals/:id/approve', (req: Request, res: Response) => {
    try {
      const entry = approveDraftJournal(getTenantId(), req.params.id, req.body?.approverId || getActor(req));
      res.json({ entry });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Approval failed' });
    }
  });

  router.post('/journals/:id/reverse', (req: Request, res: Response) => {
    try {
      const entry = reverseJournal(
        getTenantId(),
        req.params.id,
        getActor(req),
        String(req.body?.reason || 'Manual reversal'),
        req.body?.reversalDate
      );
      res.status(201).json({ entry });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Reversal failed' });
    }
  });

  router.post('/opening-balances', (req: Request, res: Response) => {
    try {
      const entry = importOpeningBalances(getTenantId(), req.body.openingDate, req.body.lines, getActor(req));
      res.status(201).json({ entry });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Opening balance import failed' });
    }
  });

  // Operational postings: treasury category payout & tax remittance
  router.post('/treasury/payout', (req: Request, res: Response) => {
    try {
      const entry = postTreasuryCategoryPayoutJournal(getTenantId(), { ...req.body, actor: getActor(req) });
      res.status(201).json({ entry });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Payout failed' });
    }
  });

  router.post('/tax/remit', (req: Request, res: Response) => {
    try {
      const entry = postTaxRemittanceJournal(getTenantId(), { ...req.body, actor: getActor(req) });
      res.status(201).json({ entry });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Tax remittance failed' });
    }
  });

  // Petty Cash Imprest
  router.get('/petty-cash/funds', (_req: Request, res: Response) => {
    const tenantId = getTenantId();
    const state = getAccountingState(tenantId);
    const funds = state.pettyFunds.map((f) => ({ ...f, balance: getPettyFundBalance(tenantId, f.id) }));
    res.json({ funds, vouchers: state.pettyVouchers });
  });

  router.post('/petty-cash/funds', (req: Request, res: Response) => {
    try {
      res.status(201).json(createPettyCashFund(getTenantId(), { ...req.body, actor: getActor(req) }));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create petty fund' });
    }
  });

  router.post('/petty-cash/vouchers', (req: Request, res: Response) => {
    try {
      res.status(201).json({ voucher: createPettyCashVoucher(getTenantId(), { ...req.body, takenByStaffId: getActor(req) }) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create voucher' });
    }
  });

  router.post('/petty-cash/vouchers/:id/approve', (req: Request, res: Response) => {
    try {
      res.json(
        approvePettyCashVoucher(
          getTenantId(),
          req.params.id,
          getActor(req),
          false
        )
      );
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Voucher approval failed' });
    }
  });

  router.post('/petty-cash/funds/:id/replenish', (req: Request, res: Response) => {
    try {
      res.json(
        replenishPettyCashFund(getTenantId(), req.params.id, getActor(req), ['1002','1010'].includes(req.body?.sourceAccountCode) ? req.body.sourceAccountCode : '1002')
      );
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Replenishment failed' });
    }
  });

  router.post('/petty-cash/funds/:id/count', (req: Request, res: Response) => {
    try {
      res.json(
        performPettyCashCount(
          getTenantId(),
          req.params.id,
          Number(req.body?.countedCashPaisa || 0),
          getActor(req),
          req.body?.notes
        )
      );
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Petty count failed' });
    }
  });

  // Reports (F3)
  const extractFilter = (req: Request) => ({
    fromDate: typeof req.query.fromDate === 'string' ? req.query.fromDate : undefined,
    toDate: typeof req.query.toDate === 'string' ? req.query.toDate : undefined,
    branchId: typeof req.query.branchId === 'string' ? req.query.branchId : undefined,
  });

  router.get('/reports/trial-balance', (req: Request, res: Response) => {
    res.json(getTrialBalance(getTenantId(), extractFilter(req)));
  });

  router.get('/reports/account-ledger/:code', (req: Request, res: Response) => {
    try {
      res.json(getAccountLedger(getTenantId(), req.params.code, extractFilter(req)));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Account not found' });
    }
  });

  router.get('/reports/pnl', (req: Request, res: Response) => {
    res.json(getProfitAndLoss(getTenantId(), extractFilter(req)));
  });

  router.get('/reports/balance-sheet', (req: Request, res: Response) => {
    const f = extractFilter(req);
    res.json(getBalanceSheet(getTenantId(), f.toDate, f.branchId));
  });

  router.get('/reports/cash-flow', (req: Request, res: Response) => {
    res.json(getCashFlowStatement(getTenantId(), extractFilter(req)));
  });

  router.get('/reports/aging/:type', (req: Request, res: Response) => {
    const t = req.params.type.toUpperCase() === 'AR' ? 'AR' : 'AP';
    res.json(getAgingReport(getTenantId(), t, typeof req.query.asOfDate === 'string' ? req.query.asOfDate : undefined));
  });

  router.get('/reports/tax-movement', (req: Request, res: Response) => {
    res.json({ authorities: getTaxMovementReport(getTenantId(), extractFilter(req)) });
  });

  // Fixed Assets, Bank Recon & Period Close (F4)
  router.post('/fixed-assets', (req: Request, res: Response) => {
    try {
      res.status(201).json(registerFixedAsset(getTenantId(), { ...req.body, actor: getActor(req) }));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Asset registration failed' });
    }
  });

  router.post('/fixed-assets/depreciation', (req: Request, res: Response) => {
    try {
      res.json(runMonthlyDepreciation(getTenantId(), req.body.periodKey, getActor(req)));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Depreciation run failed' });
    }
  });

  router.post('/bank/accounts', (req: Request, res: Response) => {
    res.status(201).json({ bankAccount: registerBankAccount(getTenantId(), req.body) });
  });

  router.post('/bank/accounts/:id/statements', (req: Request, res: Response) => {
    res.status(201).json({ lines: importBankStatementLines(getTenantId(), req.params.id, req.body?.lines || []) });
  });

  router.post('/bank/statements/:id/match', (req: Request, res: Response) => {
    try {
      res.json({ line: matchBankStatementLine(getTenantId(), req.params.id, req.body.journalEntryId, getActor(req)) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Match failed' });
    }
  });

  router.post('/bank/statements/:id/unmatch', (req: Request, res: Response) => {
    try {
      res.json({ line: unmatchBankStatementLine(getTenantId(), req.params.id) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unmatch failed' });
    }
  });

  router.get('/bank/accounts/:id/reconciliation', (req: Request, res: Response) => {
    try {
      res.json(getBankReconciliationProof(getTenantId(), req.params.id));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Bank account not found' });
    }
  });

  router.post('/periods/:periodKey/close', (req: Request, res: Response) => {
    try {
      res.json({
        period: updatePeriodChecklistAndLock(
          getTenantId(),
          req.params.periodKey,
          req.body?.checklist || {},
          Boolean(req.body?.lock),
          getActor(req)
        ),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Period close failed' });
    }
  });

  router.post('/fiscal-year/close', (req: Request, res: Response) => {
    try {
      res.json(closeFiscalYear(getTenantId(), req.body.fiscalYearEndDate, getActor(req)));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Fiscal year close failed' });
    }
  });

  // Intelligence & Export Pack (F5)
  router.post('/budgets', (req: Request, res: Response) => {
    res.status(201).json({ budget: setAccountBudget(getTenantId(), req.body) });
  });

  router.get('/reports/budget-vs-actual', (req: Request, res: Response) => {
    const periodKey = String(req.query.periodKey || new Date().toISOString().slice(0, 7));
    const branchId = String(req.query.branchId || 'HQ');
    res.json({ rows: getBudgetVsActual(getTenantId(), periodKey, branchId) });
  });

  router.get('/reports/cash-flow-forecast', (req: Request, res: Response) => {
    const horizonDays = Number(req.query.horizonDays || 30);
    res.json(getCashFlowForecastFromHistory(getTenantId(), horizonDays));
  });

  router.get('/export-pack', (req: Request, res: Response) => {
    res.json(getAccountantExportPack(getTenantId(), extractFilter(req)));
  });

  // GL-1: Visible GL Posting Dead-Letter Queue
  router.get('/posting-failures', (req, res) => {
    try {
      const onlyUnresolved = String(req.query.all || '') !== 'true';
      res.json({ ok: true, failures: listGlPostingFailures(getTenantId(), onlyUnresolved) });
    } catch (e: unknown) {
      res.status(400).json({ ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  });

  router.post('/posting-failures/:id/resolve', (req, res) => {
    try {
      const b = req.body || {};
      const record = resolveGlPostingFailure(
        getTenantId(),
        String(req.params.id),
        String(b.resolvedBy || getActor(req)),
        String(b.resolutionNote || 'Resolved by accountant')
      );
      res.json({ ok: true, failure: record });
    } catch (e: unknown) {
      res.status(400).json({ ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  });

  // GL-3: Void un-replenished petty cash voucher
  router.post('/petty-cash/vouchers/:id/void', (req, res) => {
    try {
      const b = req.body || {};
      const voucher = voidPettyCashVoucher(
        getTenantId(),
        String(req.params.id),
        String(b.reason || ''),
        getActor(req)
      );
      res.json({ ok: true, voucher });
    } catch (e: unknown) {
      res.status(400).json({ ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  });

  router.post('/petty-cash/vouchers/:id/reject', (req, res) => {
    try {
      const voucher = rejectPettyCashVoucher(getTenantId(), String(req.params.id), String(req.body?.reason || ''), getActor(req));
      res.json({ ok: true, voucher });
    } catch (e: unknown) {
      res.status(400).json({ ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  });

  return router;
}
