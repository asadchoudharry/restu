import React, { useEffect, useState } from 'react';
import { BookOpen, Calculator, CheckCircle2, Download, Landmark, Lock, Plus, RefreshCw, ShieldCheck, Wallet } from 'lucide-react';

interface TrialBalanceRow {
  accountCode: string;
  accountName: string;
  accountType: string;
  closingDebitPaisa: number;
  closingCreditPaisa: number;
}

interface PettyFundSummary {
  id: string;
  branchId: string;
  name: string;
  custodianName: string;
  floatPaisa: number;
  perVoucherLimitPaisa: number;
  balance: {
    cashInBoxPaisa: number;
    unreplenishedApprovedVouchersPaisa: number;
    imprestEquationBalanced: boolean;
  };
}

function fmtPkr(paisa: number): string {
  return `PKR ${(Number(paisa || 0) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function AccountingEngineHub() {
  const [tab, setTab] = useState<'TB' | 'PNL' | 'BS' | 'CF' | 'PETTY' | 'AGING' | 'EXPORT'>('TB');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tb, setTb] = useState<{ rows: TrialBalanceRow[]; totalClosingDebitPaisa: number; totalClosingCreditPaisa: number; balanced: boolean } | null>(null);
  const [pnl, setPnl] = useState<Record<string, number> | null>(null);
  const [bs, setBs] = useState<{ totalAssetsPaisa: number; totalLiabilitiesPaisa: number; totalEquityPaisa: number; balanced: boolean } | null>(null);
  const [cf, setCf] = useState<Record<string, number> | null>(null);
  const [pettyFunds, setPettyFunds] = useState<PettyFundSummary[]>([]);
  const [aging, setAging] = useState<{ type: string; agingTotalPaisa: number; glControlBalancePaisa: number; reconciled: boolean } | null>(null);
  const [fundName, setFundName] = useState('Main Branch Petty Box');
  const [custodianName, setCustodianName] = useState('');
  const [floatPkr, setFloatPkr] = useState('10000');
  const [pettyVouchers, setPettyVouchers] = useState<Array<Record<string, any>>>([]);
  const [voucherForm, setVoucherForm] = useState({ fundId: '', categoryCode: 'MISC', amountPkr: '', paidTo: '', reason: '', receiptUrl: '' });
  const [countPkr, setCountPkr] = useState<Record<string, string>>({});
  const [fundedFrom, setFundedFrom] = useState('1002');

  async function loadCurrentTab(activeTab = tab) {
    setLoading(true);
    setError('');
    try {
      if (activeTab === 'TB') {
        const res = await fetch('/api/v1/accounting-gl/reports/trial-balance');
        if (res.ok) setTb(await res.json());
      } else if (activeTab === 'PNL') {
        const res = await fetch('/api/v1/accounting-gl/reports/pnl');
        if (res.ok) setPnl(await res.json());
      } else if (activeTab === 'BS') {
        const res = await fetch('/api/v1/accounting-gl/reports/balance-sheet');
        if (res.ok) setBs(await res.json());
      } else if (activeTab === 'CF') {
        const res = await fetch('/api/v1/accounting-gl/reports/cash-flow');
        if (res.ok) setCf(await res.json());
      } else if (activeTab === 'PETTY') {
        const res = await fetch('/api/v1/accounting-gl/petty-cash/funds');
        if (res.ok) {
          const data = await res.json();
          setPettyFunds(data.funds || []); setPettyVouchers(data.vouchers || []);
        }
      } else if (activeTab === 'AGING') {
        const res = await fetch('/api/v1/accounting-gl/reports/aging/AP');
        if (res.ok) setAging(await res.json());
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load accounting data');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadCurrentTab(tab);
  }, [tab]);

  async function handleCreatePettyFund(e: React.FormEvent) {
    e.preventDefault();
    if (!custodianName.trim()) return;
    setError('');
    const res = await fetch('/api/v1/accounting-gl/petty-cash/funds', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        branchId: 'HQ',
        name: fundName,
        custodianStaffId: `staff-${Date.now()}`,
        custodianName: custodianName.trim(),
        floatPaisa: Math.round(Number(floatPkr || 10000) * 100), fundedFromAccountCode: fundedFrom,
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setError(err.error || 'Failed to create petty cash fund');
      return;
    }
    setCustodianName('');
    void loadCurrentTab('PETTY');
  }

  async function handleDownloadExportPack() {
    const res = await fetch('/api/v1/accounting-gl/export-pack');
    if (!res.ok) return;
    const pack = await res.json();
    const blob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `zillbill-accountant-pack-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function pettyAction(url: string, body: Record<string, unknown> = {}) {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) { const e = await res.json().catch(() => ({})); setError(e.error || 'Petty cash action failed'); return; }
    void loadCurrentTab('PETTY');
  }
  const tabs: Array<{ id: typeof tab; label: string; icon: React.ReactNode }> = [
    { id: 'TB', label: 'Trial Balance', icon: <BookOpen className="h-3.5 w-3.5" /> },
    { id: 'PNL', label: 'Profit & Loss', icon: <Calculator className="h-3.5 w-3.5" /> },
    { id: 'BS', label: 'Balance Sheet', icon: <Landmark className="h-3.5 w-3.5" /> },
    { id: 'CF', label: 'Cash Flow', icon: <ShieldCheck className="h-3.5 w-3.5" /> },
    { id: 'PETTY', label: 'Petty Cash Imprest', icon: <Wallet className="h-3.5 w-3.5" /> },
    { id: 'AGING', label: 'AP/AR Aging', icon: <Lock className="h-3.5 w-3.5" /> },
    { id: 'EXPORT', label: 'Accountant Pack', icon: <Download className="h-3.5 w-3.5" /> },
  ];

  return (
    <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">General Ledger, Financial Statements & Petty Cash Imprest</h2>
          <p className="text-xs text-slate-500">
            Normalized double-entry ledger (zero 500-entry cap, zero estimated COGS, period-locked & reversal-only).
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadCurrentTab(tab)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              tab === t.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}

      {tab === 'TB' && tb && (
        <div className="space-y-3">
          <div className="flex items-center justify-between rounded-xl bg-slate-50 p-3 text-xs">
            <span className="font-semibold text-slate-700">
              Total Debits: {fmtPkr(tb.totalClosingDebitPaisa)} · Total Credits: {fmtPkr(tb.totalClosingCreditPaisa)}
            </span>
            <span className={`inline-flex items-center gap-1 font-bold ${tb.balanced ? 'text-emerald-700' : 'text-rose-700'}`}>
              <CheckCircle2 className="h-4 w-4" />
              {tb.balanced ? 'Balanced (Dr = Cr)' : 'Out of Balance'}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2">Code</th>
                  <th className="py-2">Account</th>
                  <th className="py-2">Type</th>
                  <th className="py-2 text-right">Debit</th>
                  <th className="py-2 text-right">Credit</th>
                </tr>
              </thead>
              <tbody>
                {tb.rows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-slate-400">
                      No posted journal entries yet. Post a sale, purchase, petty voucher, or opening balance.
                    </td>
                  </tr>
                ) : (
                  tb.rows.map((r) => (
                    <tr key={r.accountCode} className="border-b border-slate-100">
                      <td className="py-2 font-mono text-slate-600">{r.accountCode}</td>
                      <td className="py-2 font-medium text-slate-900">{r.accountName}</td>
                      <td className="py-2 text-slate-500">{r.accountType}</td>
                      <td className="py-2 text-right font-mono">{r.closingDebitPaisa > 0 ? fmtPkr(r.closingDebitPaisa) : '—'}</td>
                      <td className="py-2 text-right font-mono">{r.closingCreditPaisa > 0 ? fmtPkr(r.closingCreditPaisa) : '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'PNL' && pnl && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 p-3">
            <div className="text-[11px] text-slate-500">Net Sales (Journal Lines)</div>
            <div className="mt-1 text-base font-bold text-slate-900">{fmtPkr(pnl.netSalesPaisa)}</div>
          </div>
          <div className="rounded-xl border border-slate-200 p-3">
            <div className="text-[11px] text-slate-500">COGS (Mapped Recipes)</div>
            <div className="mt-1 text-base font-bold text-amber-700">{fmtPkr(pnl.cogsPaisa)}</div>
          </div>
          <div className="rounded-xl border border-slate-200 p-3">
            <div className="text-[11px] text-slate-500">Gross Profit ({pnl.grossMarginPct}%)</div>
            <div className="mt-1 text-base font-bold text-emerald-700">{fmtPkr(pnl.grossProfitPaisa)}</div>
          </div>
          <div className="rounded-xl border border-slate-200 p-3">
            <div className="text-[11px] text-slate-500">Net Profit ({pnl.netMarginPct}%)</div>
            <div className="mt-1 text-base font-bold text-slate-900">{fmtPkr(pnl.netProfitPaisa)}</div>
          </div>
        </div>
      )}

      {tab === 'BS' && bs && (
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-200 p-3">
            <div className="text-[11px] text-slate-500">Total Assets</div>
            <div className="mt-1 text-base font-bold text-slate-900">{fmtPkr(bs.totalAssetsPaisa)}</div>
          </div>
          <div className="rounded-xl border border-slate-200 p-3">
            <div className="text-[11px] text-slate-500">Total Liabilities</div>
            <div className="mt-1 text-base font-bold text-slate-900">{fmtPkr(bs.totalLiabilitiesPaisa)}</div>
          </div>
          <div className="rounded-xl border border-slate-200 p-3">
            <div className="text-[11px] text-slate-500">Total Equity (incl. Live Profit)</div>
            <div className="mt-1 text-base font-bold text-emerald-700">
              {fmtPkr(bs.totalEquityPaisa)} · {bs.balanced ? 'Balanced' : 'Check'}
            </div>
          </div>
        </div>
      )}

      {tab === 'CF' && cf && (
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-200 p-3">
            <div className="text-[11px] text-slate-500">Operating Cash Flow</div>
            <div className="mt-1 text-base font-bold text-slate-900">{fmtPkr(cf.operatingCashFlowPaisa)}</div>
          </div>
          <div className="rounded-xl border border-slate-200 p-3">
            <div className="text-[11px] text-slate-500">Investing Cash Flow</div>
            <div className="mt-1 text-base font-bold text-slate-900">{fmtPkr(cf.investingCashFlowPaisa)}</div>
          </div>
          <div className="rounded-xl border border-slate-200 p-3">
            <div className="text-[11px] text-slate-500">Financing Cash Flow</div>
            <div className="mt-1 text-base font-bold text-slate-900">{fmtPkr(cf.financingCashFlowPaisa)}</div>
          </div>
        </div>
      )}

      {tab === 'PETTY' && (
        <div className="space-y-4">
          <form onSubmit={handleCreatePettyFund} className="grid gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-5">
            <input
              value={fundName}
              onChange={(e) => setFundName(e.target.value)}
              placeholder="Fund Name"
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              value={custodianName}
              onChange={(e) => setCustodianName(e.target.value)}
              placeholder="Custodian Staff Name"
              required
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              value={floatPkr}
              onChange={(e) => setFloatPkr(e.target.value)}
              type="number"
              placeholder="Float (PKR)"
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <select value={fundedFrom} onChange={(e) => setFundedFrom(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
              <option value="1002">Issue from Cash in Safe</option>
              <option value="1010">Issue from Bank</option>
              <option value="1001">Issue from Till Drawer</option>
            </select>
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Plus className="h-3.5 w-3.5" />
              Issue Imprest Fund
            </button>
          </form>

          <div className="grid gap-3 sm:grid-cols-2">
            {pettyFunds.map((f) => (
              <div key={f.id} className="rounded-xl border border-slate-200 p-3 text-xs">
                <div className="font-bold text-slate-900">{f.name}</div>
                <div className="text-slate-500">Custodian: {f.custodianName}</div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <div>Fixed Float: <strong>{fmtPkr(f.floatPaisa)}</strong></div>
                  <div>Cash in Box: <strong>{fmtPkr(f.balance.cashInBoxPaisa)}</strong></div>
                  <div>Approved Vouchers: <strong>{fmtPkr(f.balance.unreplenishedApprovedVouchersPaisa)}</strong></div>
                  <div className={f.balance.imprestEquationBalanced ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>
                    {f.balance.imprestEquationBalanced ? 'Cash + Vouchers = Float ✓' : 'Variance Detected'}
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="rounded-xl border border-slate-200 p-3 space-y-3">
            <div className="text-sm font-bold text-slate-900">Issue Petty Cash Voucher</div>
            <p className="text-xs text-slate-500">Petty cash is issued from the imprest fund above to its custodian. A voucher records each small payment; another person approves it, then replenishment restores the float from Safe/Bank.</p>
            <div className="grid gap-2 sm:grid-cols-3">
              <select value={voucherForm.fundId} onChange={(e) => setVoucherForm({ ...voucherForm, fundId: e.target.value })} className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs">
                <option value="">Select fund / custodian</option>
                {pettyFunds.map((f) => <option key={f.id} value={f.id}>{f.name} — {f.custodianName}</option>)}
              </select>
              <select value={voucherForm.categoryCode} onChange={(e) => setVoucherForm({ ...voucherForm, categoryCode: e.target.value })} className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs">
                {['MANDI_INVENTORY','UTILITIES','REPAIRS','TRANSPORT','CLEANING','MISC'].map((c) => <option key={c} value={c}>{c.replaceAll('_',' ')}</option>)}
              </select>
              <input type="number" placeholder="Amount PKR" value={voucherForm.amountPkr} onChange={(e) => setVoucherForm({ ...voucherForm, amountPkr: e.target.value })} className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs" />
              <input placeholder="Paid to" value={voucherForm.paidTo} onChange={(e) => setVoucherForm({ ...voucherForm, paidTo: e.target.value })} className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs" />
              <input placeholder="Reason" value={voucherForm.reason} onChange={(e) => setVoucherForm({ ...voucherForm, reason: e.target.value })} className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs" />
              <input placeholder="Receipt photo URL (Rs 500+)" value={voucherForm.receiptUrl} onChange={(e) => setVoucherForm({ ...voucherForm, receiptUrl: e.target.value })} className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs" />
            </div>
            <button type="button" onClick={() => void pettyAction('/api/v1/accounting-gl/petty-cash/vouchers', { fundId: voucherForm.fundId, categoryCode: voucherForm.categoryCode, amountPaisa: Math.round(Number(voucherForm.amountPkr || 0) * 100), paidTo: voucherForm.paidTo, reason: voucherForm.reason, receiptUrl: voucherForm.receiptUrl || undefined })} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white">Save Voucher (Pending Approval)</button>
            <div className="space-y-2">
              {pettyVouchers.length === 0 && <p className="text-xs text-slate-500">No petty vouchers yet.</p>}
              {pettyVouchers.map((v) => (
                <div key={v.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-100 p-2 text-xs">
                  <span className="font-bold">{v.voucherNumber}</span><span>{v.categoryCode}</span><span>{fmtPkr(v.amountPaisa)}</span>
                  <span className="text-slate-500">{v.paidTo} — {v.reason}</span><span className="font-semibold">{v.status}</span>
                  {v.status === 'PENDING' && <>
                    <button type="button" onClick={() => void pettyAction(`/api/v1/accounting-gl/petty-cash/vouchers/${v.id}/approve`)} className="rounded bg-emerald-600 px-2 py-1 font-semibold text-white">Approve</button>
                    <button type="button" onClick={() => void pettyAction(`/api/v1/accounting-gl/petty-cash/vouchers/${v.id}/reject`, { reason: 'Rejected in review' })} className="rounded bg-rose-600 px-2 py-1 font-semibold text-white">Reject</button>
                  </>}
                  {(v.status === 'PENDING' || v.status === 'APPROVED') && <button type="button" onClick={() => void pettyAction(`/api/v1/accounting-gl/petty-cash/vouchers/${v.id}/void`, { reason: 'Voided from petty cash screen' })} className="rounded bg-slate-700 px-2 py-1 font-semibold text-white">Void</button>}
                </div>
              ))}
            </div>
            {pettyFunds.map((f) => (
              <div key={`ops-${f.id}`} className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold">{f.name}:</span>
                <button type="button" onClick={() => void pettyAction(`/api/v1/accounting-gl/petty-cash/funds/${f.id}/replenish`, { sourceAccountCode: '1002' })} className="rounded bg-slate-900 px-2 py-1 font-semibold text-white">Replenish from Safe</button>
                <button type="button" onClick={() => void pettyAction(`/api/v1/accounting-gl/petty-cash/funds/${f.id}/replenish`, { sourceAccountCode: '1010' })} className="rounded bg-slate-700 px-2 py-1 font-semibold text-white">Replenish from Bank</button>
                <input type="number" placeholder="Counted cash PKR" value={countPkr[f.id] || ''} onChange={(e) => setCountPkr({ ...countPkr, [f.id]: e.target.value })} className="rounded-lg border border-slate-300 px-2 py-1" />
                <button type="button" onClick={() => void pettyAction(`/api/v1/accounting-gl/petty-cash/funds/${f.id}/count`, { countedCashPaisa: Math.round(Number(countPkr[f.id] || 0) * 100) })} className="rounded bg-amber-600 px-2 py-1 font-semibold text-white">Record Count</button>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'AGING' && aging && (
        <div className="rounded-xl border border-slate-200 p-4 text-xs">
          <div className="font-bold text-slate-900">AP Aging vs GL Control Account (2001)</div>
          <div className="mt-2 flex flex-wrap gap-6">
            <span>Aging Total: <strong>{fmtPkr(aging.agingTotalPaisa)}</strong></span>
            <span>GL 2001 Balance: <strong>{fmtPkr(aging.glControlBalancePaisa)}</strong></span>
            <span className={aging.reconciled ? 'font-bold text-emerald-700' : 'font-bold text-rose-700'}>
              {aging.reconciled ? 'Reconciled with GL ✓' : 'GL Mismatch Warning'}
            </span>
          </div>
        </div>
      )}

      {tab === 'EXPORT' && (
        <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 p-4">
          <div className="text-xs text-slate-700">
            <div className="font-bold text-slate-900">One-Click Accountant Export Pack</div>
            <div>Includes Trial Balance, Profit & Loss, Balance Sheet, Cash Flow, AP/AR Aging, Tax Movement & Full Day Book.</div>
          </div>
          <button
            type="button"
            onClick={() => void handleDownloadExportPack()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
          >
            <Download className="h-4 w-4" />
            Export Pack
          </button>
        </div>
      )}
    </div>
  );
}
