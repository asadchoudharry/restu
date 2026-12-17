import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  CheckCircle2,
  CreditCard,
  Landmark,
  Printer,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';
import { printElementInIsolation } from '../utils/printDocument.ts';

type SubTab = 'BANK_RECON' | 'CIT_VAULT' | 'PNL_BUDGETS';

interface BankStatementLine {
  id: string;
  bankName: string;
  accountLast4: string;
  txnDate: string;
  reference: string;
  description: string;
  direction: 'CREDIT' | 'DEBIT';
  amountPaisa: number;
  status: 'UNMATCHED' | 'AUTO_MATCHED' | 'MANUAL_MATCHED';
  matchedJournalId?: string;
  matchedReason?: string;
  importedAt: string;
}

interface CashDepositSlipRecord {
  id: string;
  slipNumber: string;
  bankName: string;
  branchSafeLabel: string;
  cashAmountPaisa: number;
  sealNumber: string;
  courierName: string;
  status: 'PREPARED' | 'IN_TRANSIT' | 'DEPOSITED';
  journalId?: string;
  preparedBy: string;
  createdAt: string;
  inTransitAt?: string;
  depositedAt?: string;
}

type BudgetCategory =
  | 'FOOD_COGS'
  | 'STAFF_PAYROLL'
  | 'UTILITIES_ENERGY'
  | 'RENT_OVERHEAD'
  | 'MARKETING_PROMO'
  | 'REPAIR_MAINTENANCE';

interface PnlBudgetRow {
  id: string;
  periodLabel: string;
  category: BudgetCategory;
  budgetPaisa: number;
  actualPaisa: number;
  variancePaisa: number;
  variancePct: number;
  alertLevel: 'ON_TRACK' | 'WARNING' | 'CRITICAL';
  updatedAt: string;
}

interface TreasuryOverviewPayload {
  ok: boolean;
  kpis: {
    totalLines: number;
    unmatchedLinesCount: number;
    matchRatePct: number;
    cashInTransitPaisa: number;
    depositedCashPaisa: number;
    overBudgetAlertsCount: number;
  };
  statementLines: BankStatementLine[];
  depositSlips: CashDepositSlipRecord[];
  budgets: PnlBudgetRow[];
  varianceAlerts: PnlBudgetRow[];
}

const BUDGET_CATEGORY_LABELS: Record<BudgetCategory, string> = {
  FOOD_COGS: 'Food & Beverage COGS',
  STAFF_PAYROLL: 'Staff Payroll & Overtime',
  UTILITIES_ENERGY: 'Utilities, WAPDA & Generator Fuel',
  RENT_OVERHEAD: 'Rent & Branch Overheads',
  MARKETING_PROMO: 'Marketing & Promotions',
  REPAIR_MAINTENANCE: 'Equipment Repair & Maintenance',
};

export const TreasuryReconciliationHub: React.FC<{ ctx: SystemContextPayload }> = ({ ctx }) => {
  const [subTab, setSubTab] = useState<SubTab>('BANK_RECON');
  const [data, setData] = useState<TreasuryOverviewPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Bank Statement Import Form
  const [registeredBanks, setRegisteredBanks] = useState<Array<{ id: string; bankName: string; accountLast4: string; accountTitle: string }>>([]);
  const [bankName, setBankName] = useState('Meezan Bank');
  const [accountLast4, setAccountLast4] = useState('4401');
  const [txnDate, setTxnDate] = useState(new Date().toISOString().slice(0, 10));
  const [reference, setReference] = useState('');
  const [description, setDescription] = useState('POS Card Settlement / Merchant MDR');
  const [direction, setDirection] = useState<'CREDIT' | 'DEBIT'>('DEBIT');
  const [amountPkr, setAmountPkr] = useState('2450');
  const [manualJournalInputs, setManualJournalInputs] = useState<Record<string, string>>({});
  const [csvText, setCsvText] = useState('');
  const [cashBalances, setCashBalances] = useState<{ hand: number; bank: number } | null>(null);

  // CIT Deposit Slip Form
  const [citBank, setCitBank] = useState('HBL Corporate Branch');
  const [citSafe, setCitSafe] = useState('Main POS Drop Safe #1');
  const [citAmountPkr, setCitAmountPkr] = useState('150000');
  const [citSeal, setCitSeal] = useState('');
  const [citCourier, setCitCourier] = useState('Brinks / Branch Manager');
  const [printSlip, setPrintSlip] = useState<CashDepositSlipRecord | null>(null);
  const printSlipRef = useRef<HTMLDivElement | null>(null);

  // P&L Budget Form
  const [budgetPeriod, setBudgetPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [budgetCategory, setBudgetCategory] = useState<BudgetCategory>('FOOD_COGS');
  const [budgetPkr, setBudgetPkr] = useState('450000');
  const [actualPkr, setActualPkr] = useState('515000');

  const notify = (kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => setToast(null), 5000);
  };

  const loadOverview = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/treasury-recon/overview', { credentials: 'include' });
      const json = await res.json();
      if (res.ok && json.ok) {
        setData(json);
      } else {
        notify('err', json.message || 'Failed to load treasury overview.');
      }
    } catch {
      notify('err', 'Network error while loading treasury overview.');
    }
  }, []);

  useEffect(() => {
    void loadOverview();
    void fetch('/api/v1/production-readiness/dropdown-catalog', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.ok && Array.isArray(d.bankAccounts) && d.bankAccounts.length > 0) {
          setRegisteredBanks(d.bankAccounts);
        }
      })
      .catch(() => {});
    void fetch('/api/v1/cashflow-payments/overview', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.ok) setCashBalances({ hand: d.kpis?.cashInHandPaisa || 0, bank: d.kpis?.cashInBankPaisa ?? d.kpis?.openingCashAndBankPaisa ?? 0 });
      })
      .catch(() => {});
  }, [loadOverview]);

  const handleImportCsv = async () => {
    if (!csvText.trim()) { notify('err', 'Paste statement CSV rows first.'); return; }
    setBusy(true);
    try {
      const res = await fetch('/api/v1/treasury-recon/statement-lines/import-csv', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bankName, accountLast4, csv: csvText }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) { notify('err', json.message || 'CSV import failed.'); return; }
      notify('ok', `Imported ${json.imported} lines (${json.matched} auto-matched, ${json.duplicates} duplicates skipped, ${json.invalid} invalid).`);
      setCsvText('');
      await loadOverview();
    } catch { notify('err', 'Network error during CSV import.'); }
    finally { setBusy(false); }
  };

  const handleImportLine = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountPaisa = Math.round(Number(amountPkr) * 100);
    if (!bankName.trim() || !description.trim() || amountPaisa <= 0) {
      notify('err', 'Enter bank name, description, and positive PKR amount.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/v1/treasury-recon/statement-lines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          bankName: bankName.trim(),
          accountLast4: accountLast4.trim(),
          txnDate,
          reference: reference.trim() || undefined,
          description: description.trim(),
          direction,
          amountPaisa,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        notify('err', json.message || 'Could not import statement line.');
      } else {
        notify(
          'ok',
          json.line.status === 'AUTO_MATCHED'
            ? `Imported & auto-matched to ${json.line.matchedJournalId}`
            : `Imported as UNMATCHED (${json.line.reference})`
        );
        setReference('');
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleMatchLine = async (lineId: string, postBankFee: boolean) => {
    const journalId = (manualJournalInputs[lineId] || '').trim();
    if (!postBankFee && !journalId) {
      notify('err', 'Enter a Journal ID or use "Post Bank Fee GL".');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/treasury-recon/statement-lines/${encodeURIComponent(lineId)}/match`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(postBankFee ? { postBankFee: true } : { journalId }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        notify('err', json.message || 'Failed to reconcile statement line.');
      } else {
        notify('ok', `Reconciled with GL journal ${json.journalId}`);
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCreateSlip = async (e: React.FormEvent) => {
    e.preventDefault();
    const cashAmountPaisa = Math.round(Number(citAmountPkr) * 100);
    if (!citBank.trim() || cashAmountPaisa <= 0) {
      notify('err', 'Enter bank name and positive cash amount.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/v1/treasury-recon/deposit-slips', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          bankName: citBank.trim(),
          branchSafeLabel: citSafe.trim(),
          cashAmountPaisa,
          sealNumber: citSeal.trim() || undefined,
          courierName: citCourier.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        notify('err', json.message || 'Could not create deposit slip.');
      } else {
        notify('ok', `Deposit slip ${json.slip.slipNumber} prepared (Seal ${json.slip.sealNumber}).`);
        setCitSeal('');
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAdvanceSlip = async (slipId: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/treasury-recon/deposit-slips/${encodeURIComponent(slipId)}/advance`, {
        method: 'PATCH',
        credentials: 'include',
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        notify('err', json.message || 'Could not advance deposit slip.');
      } else {
        notify(
          'ok',
          json.slip.status === 'DEPOSITED'
            ? `Deposit ${json.slip.slipNumber} confirmed — GL ${json.journalId} posted (Dr 1010 / Cr 1000).`
            : `Deposit ${json.slip.slipNumber} marked IN TRANSIT.`
        );
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePrintSlip = (slip: CashDepositSlipRecord) => {
    setPrintSlip(slip);
    window.setTimeout(() => {
      if (printSlipRef.current) {
        printElementInIsolation(printSlipRef.current, {
          title: `CIT Deposit Slip ${slip.slipNumber}`,
          pageSize: 'A4',
        });
      }
    }, 60);
  };

  const handleUpsertBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    const budgetPaisa = Math.round(Number(budgetPkr) * 100);
    const actualPaisa = Math.max(0, Math.round(Number(actualPkr) * 100));
    if (!budgetPeriod.trim() || budgetPaisa <= 0) {
      notify('err', 'Enter valid period (YYYY-MM) and positive budget amount.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/v1/treasury-recon/budgets', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          periodLabel: budgetPeriod.trim(),
          category: budgetCategory,
          budgetPaisa,
          actualPaisa,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        notify('err', json.message || 'Failed to save P&L budget row.');
      } else {
        notify(
          'ok',
          `Saved ${BUDGET_CATEGORY_LABELS[json.row.category as BudgetCategory]} (${json.row.alertLevel}, ${json.row.variancePct > 0 ? '+' : ''}${json.row.variancePct}%)`
        );
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const kpis = data?.kpis;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div>
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Landmark className="h-5 w-5 text-emerald-600" />
            Bank Reconciliation, CIT Vault Deposits &amp; Monthly P&amp;L Variance Alerts
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Integer-paisa bank statement auto-matching, tamper-sealed safe-to-bank CIT deposit slips, and real-time expense budget variance radar.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {toast && (
        <div
          className={`rounded-lg border px-4 py-2.5 text-xs font-medium ${
            toast.kind === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Cash in Hand</div>
          <div className="mt-1 text-xl font-bold text-slate-900">{formatPKR(cashBalances?.hand ?? 0)}</div>
          <div className="text-[11px] text-slate-500">Till / vault cash</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Cash in Bank</div>
          <div className="mt-1 text-xl font-bold text-slate-900">{formatPKR(cashBalances?.bank ?? 0)}</div>
          <div className="text-[11px] text-slate-500">All bank accounts</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Match Rate</div>
          <div className="mt-1 text-xl font-bold text-emerald-700">{kpis?.matchRatePct ?? 100}%</div>
          <div className="text-[11px] text-slate-500">{kpis?.totalLines ?? 0} imported lines</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Unmatched Bank Lines</div>
          <div className={`mt-1 text-xl font-bold ${(kpis?.unmatchedLinesCount ?? 0) > 0 ? 'text-amber-600' : 'text-slate-900'}`}>
            {kpis?.unmatchedLinesCount ?? 0}
          </div>
          <div className="text-[11px] text-slate-500">Pending GL review</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Cash in Transit</div>
          <div className="mt-1 text-xl font-bold text-indigo-700">{formatPKR(kpis?.cashInTransitPaisa ?? 0)}</div>
          <div className="text-[11px] text-slate-500">Prepared / In-Transit</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Deposited to Bank</div>
          <div className="mt-1 text-xl font-bold text-emerald-700">{formatPKR(kpis?.depositedCashPaisa ?? 0)}</div>
          <div className="text-[11px] text-slate-500">Posted Dr 1010 / Cr 1000</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">P&amp;L Variance Alerts</div>
          <div className={`mt-1 text-xl font-bold ${(kpis?.overBudgetAlertsCount ?? 0) > 0 ? 'text-rose-600' : 'text-slate-900'}`}>
            {kpis?.overBudgetAlertsCount ?? 0}
          </div>
          <div className="text-[11px] text-slate-500">Warning / Critical</div>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'BANK_RECON' as SubTab, label: 'Bank Statement Reconciliation', icon: CreditCard },
          { id: 'CIT_VAULT' as SubTab, label: 'CIT & Vault Deposit Slips', icon: Banknote },
          { id: 'PNL_BUDGETS' as SubTab, label: 'Monthly P&L Budget & Variance Alerts', icon: TrendingUp },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                active
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* SUB-TAB 1: BANK STATEMENT RECONCILIATION */}
      {subTab === 'BANK_RECON' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <form onSubmit={handleImportLine} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Import Bank Statement Line</h3>
            <p className="text-[11px] text-slate-500">
              Auto-matches exact integer-paisa amounts against Cash/Bank GL journals (1000/1010/1020).
            </p>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Registered Bank Account</label>
                {registeredBanks.length > 0 ? (
                  <select
                    value={`${bankName}|${accountLast4}`}
                    onChange={(e) => {
                      const [bn, l4] = e.target.value.split('|');
                      setBankName(bn || '');
                      setAccountLast4(l4 || '');
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs bg-white font-semibold"
                  >
                    {registeredBanks.map((b) => (
                      <option key={b.id} value={`${b.bankName}|${b.accountLast4}`}>
                        {b.bankName} (****{b.accountLast4})
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                    required
                  />
                )}
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Acct Last 4</label>
                <input
                  value={accountLast4}
                  onChange={(e) => setAccountLast4(e.target.value)}
                  maxLength={4}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Txn Date</label>
                <input
                  type="date"
                  value={txnDate}
                  onChange={(e) => setTxnDate(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Direction</label>
                <select
                  value={direction}
                  onChange={(e) => setDirection(e.target.value as 'CREDIT' | 'DEBIT')}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                >
                  <option value="CREDIT">CREDIT (Inflow)</option>
                  <option value="DEBIT">DEBIT (Fee / Outflow)</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Amount (PKR)</label>
                <input
                  type="number"
                  min="1"
                  step="0.01"
                  value={amountPkr}
                  onChange={(e) => setAmountPkr(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Bank Ref (optional)</label>
                <input
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder="IBFT / RAAST Ref"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600">Description</label>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                required
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              Import &amp; Run Auto-Match
            </button>
            <div className="border-t border-slate-100 pt-3 space-y-2">
              <label className="block text-[11px] font-semibold text-slate-600">
                Bulk Import Statement (CSV)
              </label>
              <p className="text-[11px] text-slate-500">
                One row per transaction: date, description, debit, credit, reference.
                Duplicates are skipped automatically.
              </p>
              <textarea
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                rows={5}
                placeholder={'2026-12-01,Electricity bill,45000,,LESCO-123\n2026-12-02,Card settlement,,125000,POS-456'}
                className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-mono"
              />
              <input
                type="file"
                accept=".csv,text/csv"
                className="text-xs"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void file.text().then(setCsvText);
                }}
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleImportCsv()}
                className="w-full rounded-lg bg-slate-800 py-2 text-xs font-semibold text-white hover:bg-slate-900 disabled:opacity-50"
              >
                Import CSV &amp; Auto-Match
              </button>
            </div>
          </form>

          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="text-sm font-bold text-slate-900 mb-3">Imported Bank Statement Ledger</h3>
            {!data?.statementLines.length ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
                No bank statement lines imported yet. Import a line on the left to test auto-matching or 1-click bank fee GL posting.
              </div>
            ) : (
              <div className="space-y-2.5">
                {data.statementLines.map((line) => (
                  <div key={line.id} className="rounded-lg border border-slate-200 p-3 flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-slate-900">
                          {line.bankName} (••••{line.accountLast4}) · {line.reference}
                        </div>
                        <div className="text-[11px] text-slate-600">
                          {line.txnDate} — {line.description}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className={`text-sm font-bold ${line.direction === 'CREDIT' ? 'text-emerald-700' : 'text-rose-700'}`}>
                          {line.direction === 'CREDIT' ? '+' : '-'}
                          {formatPKR(line.amountPaisa)}
                        </div>
                        <span
                          className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            line.status === 'UNMATCHED'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {line.status}
                        </span>
                      </div>
                    </div>

                    {line.status === 'UNMATCHED' ? (
                      <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
                        <input
                          value={manualJournalInputs[line.id] || ''}
                          onChange={(e) =>
                            setManualJournalInputs((prev) => ({ ...prev, [line.id]: e.target.value }))
                          }
                          placeholder="Existing Journal ID..."
                          className="flex-1 min-w-[140px] rounded border border-slate-200 px-2 py-1 text-xs"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleMatchLine(line.id, false)}
                          className="rounded bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-900"
                        >
                          Manual Match
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleMatchLine(line.id, true)}
                          className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                        >
                          Post Bank Fee / GL Adj
                        </button>
                      </div>
                    ) : (
                      <div className="text-[11px] text-emerald-700 flex items-center gap-1.5 pt-1 border-t border-slate-100">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>
                          {line.matchedReason} {line.matchedJournalId ? `(${line.matchedJournalId})` : ''}
                        </span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 2: CASH-IN-TRANSIT (CIT) & VAULT DEPOSIT SLIPS */}
      {subTab === 'CIT_VAULT' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <form onSubmit={handleCreateSlip} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Prepare Vault / CIT Deposit Slip</h3>
            <p className="text-[11px] text-slate-500">
              Track sealed cash bags from branch safe to bank. Confirming deposit auto-posts Dr 1010 / Cr 1000.
            </p>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600">Destination Bank</label>
              <input
                value={citBank}
                onChange={(e) => setCitBank(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600">Branch Safe / Drawer</label>
              <input
                value={citSafe}
                onChange={(e) => setCitSafe(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Cash Amount (PKR)</label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={citAmountPkr}
                  onChange={(e) => setCitAmountPkr(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Bag Seal # (optional)</label>
                <input
                  value={citSeal}
                  onChange={(e) => setCitSeal(e.target.value)}
                  placeholder="Auto-generated"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600">CIT Courier / Manager</label>
              <input
                value={citCourier}
                onChange={(e) => setCitCourier(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              Create Sealed Deposit Slip
            </button>
          </form>

          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="text-sm font-bold text-slate-900 mb-3">Cash-in-Transit Deposit Register</h3>
            {!data?.depositSlips.length ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
                No vault deposit slips yet. Create a deposit slip to track tamper-sealed cash handoff.
              </div>
            ) : (
              <div className="space-y-2.5">
                {data.depositSlips.map((slip) => (
                  <div key={slip.id} className="rounded-lg border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold text-slate-900 flex items-center gap-2">
                        <span>{slip.slipNumber}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            slip.status === 'DEPOSITED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : slip.status === 'IN_TRANSIT'
                                ? 'bg-indigo-100 text-indigo-800'
                                : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {slip.status}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        {slip.bankName} · Safe: {slip.branchSafeLabel} · Seal: <span className="font-mono">{slip.sealNumber}</span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Courier: {slip.courierName} · Prepared by {slip.preparedBy}
                        {slip.journalId ? ` · GL: ${slip.journalId}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="text-sm font-bold text-slate-900 mr-2">{formatPKR(slip.cashAmountPaisa)}</div>
                      <button
                        type="button"
                        onClick={() => handlePrintSlip(slip)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        A4 Slip
                      </button>
                      {slip.status !== 'DEPOSITED' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleAdvanceSlip(slip.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                        >
                          {slip.status === 'PREPARED' ? 'Dispatch CIT' : 'Confirm Deposit'}
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: MONTHLY P&L BUDGET VS ACTUAL & VARIANCE ALERTS */}
      {subTab === 'PNL_BUDGETS' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <form onSubmit={handleUpsertBudget} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Set Monthly P&amp;L Budget vs Actual</h3>
            <p className="text-[11px] text-slate-500">
              Flags WARNING (&gt;0% over budget) and CRITICAL (&gt;10% over budget) automatically.
            </p>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600">Period (YYYY-MM)</label>
              <input
                value={budgetPeriod}
                onChange={(e) => setBudgetPeriod(e.target.value)}
                placeholder="2026-12"
                className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600">Expense Category</label>
              <select
                value={budgetCategory}
                onChange={(e) => setBudgetCategory(e.target.value as BudgetCategory)}
                className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
              >
                {(Object.keys(BUDGET_CATEGORY_LABELS) as BudgetCategory[]).map((cat) => (
                  <option key={cat} value={cat}>
                    {BUDGET_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Monthly Budget (PKR)</label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={budgetPkr}
                  onChange={(e) => setBudgetPkr(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Actual Spend (PKR)</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={actualPkr}
                  onChange={(e) => setActualPkr(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                  required
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              Save Budget &amp; Recalculate Variance
            </button>
          </form>

          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">P&amp;L Variance Monitor</h3>
            {data && data.varianceAlerts.length > 0 && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">{data.varianceAlerts.length} over-budget alert(s) active:</span>{' '}
                  {data.varianceAlerts
                    .map((a) => `${BUDGET_CATEGORY_LABELS[a.category]} (+${a.variancePct}%)`)
                    .join(', ')}
                </div>
              </div>
            )}

            {!data?.budgets.length ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
                No P&amp;L budget targets recorded yet. Add a monthly category budget on the left.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Period</th>
                      <th className="py-2 pr-3">Category</th>
                      <th className="py-2 pr-3 text-right">Budget</th>
                      <th className="py-2 pr-3 text-right">Actual</th>
                      <th className="py-2 pr-3 text-right">Variance</th>
                      <th className="py-2 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.budgets.map((row) => (
                      <tr key={row.id}>
                        <td className="py-2.5 pr-3 font-mono text-slate-600">{row.periodLabel}</td>
                        <td className="py-2.5 pr-3 font-semibold text-slate-900">
                          {BUDGET_CATEGORY_LABELS[row.category]}
                        </td>
                        <td className="py-2.5 pr-3 text-right">{formatPKR(row.budgetPaisa)}</td>
                        <td className="py-2.5 pr-3 text-right font-semibold">{formatPKR(row.actualPaisa)}</td>
                        <td
                          className={`py-2.5 pr-3 text-right font-semibold ${
                            row.variancePaisa > 0 ? 'text-rose-600' : 'text-emerald-700'
                          }`}
                        >
                          {row.variancePaisa > 0 ? '+' : ''}
                          {formatPKR(row.variancePaisa)} ({row.variancePct > 0 ? '+' : ''}
                          {row.variancePct}%)
                        </td>
                        <td className="py-2.5 text-right">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              row.alertLevel === 'CRITICAL'
                                ? 'bg-rose-100 text-rose-800'
                                : row.alertLevel === 'WARNING'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {row.alertLevel === 'ON_TRACK' && <ShieldCheck className="h-3 w-3" />}
                            {row.alertLevel}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Hidden A4 Printable CIT Deposit Slip */}
      <div className="hidden">
        <div ref={printSlipRef} className="p-8 font-sans text-slate-900">
          {printSlip && (
            <div className="space-y-4">
              <div className="border-b-2 border-slate-900 pb-3 flex justify-between items-start">
                <div>
                  <h1 className="text-xl font-bold">{ctx.branchName || 'Zill Bill Restaurant'}</h1>
                  <p className="text-xs text-slate-600">Cash-in-Transit (CIT) &amp; Bank Vault Deposit Slip</p>
                </div>
                <div className="text-right text-xs">
                  <div className="font-bold text-sm">{printSlip.slipNumber}</div>
                  <div>Status: {printSlip.status}</div>
                  <div>Date: {new Date(printSlip.createdAt).toLocaleDateString()}</div>
                </div>
              </div>
              <table className="w-full text-sm border border-slate-300">
                <tbody>
                  <tr className="border-b border-slate-200">
                    <td className="p-2 font-semibold bg-slate-50 w-1/3">Destination Bank</td>
                    <td className="p-2">{printSlip.bankName}</td>
                  </tr>
                  <tr className="border-b border-slate-200">
                    <td className="p-2 font-semibold bg-slate-50">Source Branch Safe</td>
                    <td className="p-2">{printSlip.branchSafeLabel}</td>
                  </tr>
                  <tr className="border-b border-slate-200">
                    <td className="p-2 font-semibold bg-slate-50">Tamper-Evident Seal #</td>
                    <td className="p-2 font-mono font-bold">{printSlip.sealNumber}</td>
                  </tr>
                  <tr className="border-b border-slate-200">
                    <td className="p-2 font-semibold bg-slate-50">Courier / Custodian</td>
                    <td className="p-2">{printSlip.courierName}</td>
                  </tr>
                  <tr className="border-b border-slate-200">
                    <td className="p-2 font-semibold bg-slate-50">Cash Deposit Amount</td>
                    <td className="p-2 text-lg font-bold">{formatPKR(printSlip.cashAmountPaisa)}</td>
                  </tr>
                  <tr>
                    <td className="p-2 font-semibold bg-slate-50">GL Journal Reference</td>
                    <td className="p-2 font-mono">{printSlip.journalId || 'Pending Bank Confirmation'}</td>
                  </tr>
                </tbody>
              </table>
              <div className="grid grid-cols-3 gap-6 pt-10 text-xs text-center">
                <div className="border-t border-slate-400 pt-1">Prepared By ({printSlip.preparedBy})</div>
                <div className="border-t border-slate-400 pt-1">CIT Courier Signature</div>
                <div className="border-t border-slate-400 pt-1">Bank Teller Stamp &amp; Sign</div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
