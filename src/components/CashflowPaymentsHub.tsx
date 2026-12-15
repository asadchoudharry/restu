import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Calendar,
  CheckCircle2,
  Landmark,
  RefreshCw,
  Send,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';

type SubTab = 'PAYMENT_QUEUE' | 'CASHFLOW_FORECAST';

interface VendorPaymentQueueItem {
  id: string;
  paymentRef: string;
  payeeName: string;
  category: 'VENDOR_AP' | 'RENT_UTILITY' | 'PAYROLL' | 'TAX_REGULATORY' | 'OTHER';
  paymentMethod: 'IBFT' | 'CHEQUE' | 'RAAST' | 'CASH_VAULT';
  ibanOrChequeNo: string;
  amountPaisa: number;
  dueDate: string;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'BATCH_DISBURSED' | 'REJECTED';
  batchId?: string;
  journalId?: string;
  notes: string;
}

interface PaymentDisbursementBatch {
  id: string;
  batchNumber: string;
  channel: string;
  itemCount: number;
  totalAmountPaisa: number;
  journalId: string;
  createdAt: string;
}

interface CashflowDayProjection {
  date: string;
  openingPaisa: number;
  projectedInflowPaisa: number;
  scheduledOutflowPaisa: number;
  closingPaisa: number;
  status: 'HEALTHY' | 'LIQUIDITY_ALERT';
}

interface CashflowOverview {
  kpis: {
    openingCashAndBankPaisa: number;
    minSafetyBufferPaisa: number;
    projected14DayClosingPaisa: number;
    pendingApprovalPaisa: number;
    approvedReadyPaisa: number;
    liquidityAlertDays: number;
    batchesDisbursedCount: number;
  };
  forecast: CashflowDayProjection[];
  queue: VendorPaymentQueueItem[];
  batches: PaymentDisbursementBatch[];
}

export function CashflowPaymentsHub({ ctx }: { ctx: SystemContextPayload }) {
  const [subTab, setSubTab] = useState<SubTab>('PAYMENT_QUEUE');
  const [data, setData] = useState<CashflowOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);

  // Queue form
  const [payeeName, setPayeeName] = useState('Al-Madina Poultry & Meats');
  const [category, setCategory] = useState<VendorPaymentQueueItem['category']>('VENDOR_AP');
  const [paymentMethod, setPaymentMethod] =
    useState<VendorPaymentQueueItem['paymentMethod']>('IBFT');
  const [ibanOrChequeNo, setIbanOrChequeNo] = useState('PK36MEZN0002140104455667');
  const [amountPkr, setAmountPkr] = useState('85000');
  const [dueDate, setDueDate] = useState(new Date().toISOString().slice(0, 10));

  // Liquidity form
  const [openingPkr, setOpeningPkr] = useState('2450000');
  const [bufferPkr, setBufferPkr] = useState('500000');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/v1/cashflow-payments/overview', { credentials: 'include' });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || json.message || 'Failed to load cash flow overview.' });
      } else {
        setData(json);
        setOpeningPkr(String(Math.round((json.kpis?.openingCashAndBankPaisa || 0) / 100)));
        setBufferPkr(String(Math.round((json.kpis?.minSafetyBufferPaisa || 0) / 100)));
      }
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleQueuePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      const res = await fetch('/api/v1/cashflow-payments/queue', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payeeName,
          category,
          paymentMethod,
          ibanOrChequeNo,
          amountPaisa: Math.round(Number(amountPkr) * 100),
          dueDate,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Failed to queue payout.' });
        return;
      }
      setBanner({
        kind: 'ok',
        msg: `Queued ${json.item.paymentRef} for ${json.item.payeeName} (${formatPKR(json.item.amountPaisa)}).`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleDecision = async (id: string, decision: 'APPROVED' | 'REJECTED') => {
    setBanner(null);
    try {
      const res = await fetch(`/api/v1/cashflow-payments/queue/${encodeURIComponent(id)}/decision`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Decision failed.' });
        return;
      }
      setBanner({ kind: 'ok', msg: `Payment ${json.item.paymentRef} marked ${decision}.` });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleDisburseBatch = async () => {
    setBanner(null);
    try {
      const res = await fetch('/api/v1/cashflow-payments/batches/disburse', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Batch disbursement failed.' });
        return;
      }
      setBanner({
        kind: 'ok',
        msg: `Disbursed ${json.batch.batchNumber} (${json.batch.itemCount} payouts, ${formatPKR(json.batch.totalAmountPaisa)}, GL ${json.batch.journalId}).`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleSaveLiquidity = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      const res = await fetch('/api/v1/cashflow-payments/liquidity', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          openingCashAndBankPaisa: Math.round(Number(openingPkr) * 100),
          minSafetyBufferPaisa: Math.round(Number(bufferPkr) * 100),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Could not update liquidity.' });
        return;
      }
      setBanner({ kind: 'ok', msg: 'Updated Cash & Bank liquidity and safety buffer.' });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-400">
            <Landmark className="h-4 w-4" />
            Phase 42 • Treasury & Finance Pro Module • Cash Flow & IBFT Batches
          </div>
          <h2 className="mt-1 text-xl font-bold text-white">
            14-Day Cash Flow Forecast, Vendor Payment Queue & IBFT/Cheque Batches
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Branch: <span className="text-slate-200">{ctx.branchName}</span> • Dual-step payout approvals, liquidity floor alerts, and 1-click batch disbursement GL (Dr 2000 / Cr 1010).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleDisburseBatch()}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400"
          >
            <Send className="h-3.5 w-3.5" />
            Disburse Approved Batch
          </button>
          <button
            type="button"
            onClick={() => void loadOverview()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            banner.kind === 'ok'
              ? 'border-emerald-700/60 bg-emerald-950/60 text-emerald-200'
              : 'border-rose-700/60 bg-rose-950/60 text-rose-200'
          }`}
        >
          {banner.kind === 'ok' ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
          <span>{banner.msg}</span>
        </div>
      )}

      {/* 5-Card KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Cash & Bank Liquidity</span>
            <Landmark className="h-4 w-4 text-sky-400" />
          </div>
          <div className="mt-2 text-xl font-bold text-white">
            {formatPKR(data?.kpis.openingCashAndBankPaisa ?? 0)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            Buffer: {formatPKR(data?.kpis.minSafetyBufferPaisa ?? 0)}
          </div>
        </div>
        <div className="rounded-xl border border-emerald-900/50 bg-emerald-950/20 p-4">
          <div className="flex items-center justify-between text-xs text-emerald-300">
            <span>14-Day Closing</span>
            <TrendingUp className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-xl font-bold text-emerald-300">
            {formatPKR(data?.kpis.projected14DayClosingPaisa ?? 0)}
          </div>
          <div className="mt-0.5 text-[11px] text-emerald-300/70">Projected net cash</div>
        </div>
        <div className="rounded-xl border border-amber-900/50 bg-amber-950/20 p-4">
          <div className="flex items-center justify-between text-xs text-amber-300">
            <span>Pending Approvals</span>
            <Banknote className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 text-xl font-bold text-amber-300">
            {formatPKR(data?.kpis.pendingApprovalPaisa ?? 0)}
          </div>
          <div className="mt-0.5 text-[11px] text-amber-300/70">Awaiting owner sign-off</div>
        </div>
        <div className="rounded-xl border border-sky-900/50 bg-sky-950/20 p-4">
          <div className="flex items-center justify-between text-xs text-sky-300">
            <span>Approved for Batch</span>
            <Send className="h-4 w-4 text-sky-400" />
          </div>
          <div className="mt-2 text-xl font-bold text-sky-300">
            {formatPKR(data?.kpis.approvedReadyPaisa ?? 0)}
          </div>
          <div className="mt-0.5 text-[11px] text-sky-300/70">
            {data?.kpis.batchesDisbursedCount ?? 0} batches posted
          </div>
        </div>
        <div className="rounded-xl border border-rose-900/50 bg-rose-950/20 p-4">
          <div className="flex items-center justify-between text-xs text-rose-300">
            <span>Liquidity Alert Days</span>
            <ShieldAlert className="h-4 w-4 text-rose-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-rose-300">
            {data?.kpis.liquidityAlertDays ?? 0}
          </div>
          <div className="mt-0.5 text-[11px] text-rose-300/70">Days below safety buffer</div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3">
        {(
          [
            { id: 'PAYMENT_QUEUE', label: 'Daily Payment Queue & IBFT Batches', icon: Banknote },
            { id: 'CASHFLOW_FORECAST', label: '14-Day Rolling Cash Flow Forecast', icon: Calendar },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition ${
                active
                  ? 'bg-sky-500 text-slate-950 shadow-sm'
                  : 'border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: PAYMENT QUEUE */}
      {subTab === 'PAYMENT_QUEUE' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form
            onSubmit={handleQueuePayment}
            className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-4"
          >
            <h3 className="text-sm font-bold text-white">Queue Vendor / Utility Payout</h3>
            <div>
              <label className="block text-[11px] text-slate-400">Payee Name</label>
              <input
                value={payeeName}
                onChange={(e) => setPayeeName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-slate-400">Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as typeof category)}
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
                >
                  <option value="VENDOR_AP">Vendor AP</option>
                  <option value="RENT_UTILITY">Rent / Utility</option>
                  <option value="PAYROLL">Payroll</option>
                  <option value="TAX_REGULATORY">Tax / Regulatory</option>
                  <option value="OTHER">Other</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-400">Method</label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)}
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
                >
                  <option value="IBFT">IBFT</option>
                  <option value="CHEQUE">Cheque</option>
                  <option value="RAAST">Raast</option>
                  <option value="CASH_VAULT">Cash Vault</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400">IBAN / Cheque #</label>
              <input
                value={ibanOrChequeNo}
                onChange={(e) => setIbanOrChequeNo(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-slate-400">Amount (PKR)</label>
                <input
                  type="number"
                  min={100}
                  value={amountPkr}
                  onChange={(e) => setAmountPkr(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400">Due Date</label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
                />
              </div>
            </div>
            <button
              type="submit"
              className="w-full rounded-xl bg-sky-500 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-sky-400"
            >
              Add to Daily Payment Queue
            </button>
          </form>

          <div className="space-y-3 lg:col-span-8">
            {(data?.queue || []).length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
                No vendor or utility payouts queued yet. Add one on the left to approve & disburse in batches.
              </div>
            ) : (
              (data?.queue || []).map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 text-xs"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] text-sky-300">{item.paymentRef}</span>
                      <span className="font-bold text-white">{item.payeeName}</span>
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300">
                        {item.paymentMethod} • {item.category}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-400">
                      Amount: <strong className="text-white">{formatPKR(item.amountPaisa)}</strong> •
                      Due {item.dueDate} • {item.ibanOrChequeNo}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {item.status === 'PENDING_APPROVAL' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleDecision(item.id, 'APPROVED')}
                          className="rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDecision(item.id, 'REJECTED')}
                          className="rounded-lg bg-rose-900/60 px-3 py-1.5 text-[11px] font-semibold text-rose-200 hover:bg-rose-800"
                        >
                          Reject
                        </button>
                      </>
                    ) : (
                      <span
                        className={`rounded-full px-3 py-1 text-[11px] font-bold ${
                          item.status === 'BATCH_DISBURSED'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : item.status === 'APPROVED'
                              ? 'bg-sky-500/20 text-sky-300'
                              : 'bg-rose-500/20 text-rose-300'
                        }`}
                      >
                        {item.status.replace(/_/g, ' ')}
                      </span>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 2: 14-DAY FORECAST */}
      {subTab === 'CASHFLOW_FORECAST' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70 lg:col-span-8">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase text-slate-400">
                <tr>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Opening</th>
                  <th className="px-4 py-3">Inflows</th>
                  <th className="px-4 py-3">Scheduled Outflows</th>
                  <th className="px-4 py-3">Closing</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {(data?.forecast || []).map((row) => (
                  <tr key={row.date} className="hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 font-mono text-slate-200">{row.date}</td>
                    <td className="px-4 py-2.5 text-slate-300">{formatPKR(row.openingPaisa)}</td>
                    <td className="px-4 py-2.5 text-emerald-300">
                      +{formatPKR(row.projectedInflowPaisa)}
                    </td>
                    <td className="px-4 py-2.5 text-rose-300">
                      -{formatPKR(row.scheduledOutflowPaisa)}
                    </td>
                    <td className="px-4 py-2.5 font-bold text-white">
                      {formatPKR(row.closingPaisa)}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          row.status === 'LIQUIDITY_ALERT'
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-emerald-500/20 text-emerald-300'
                        }`}
                      >
                        {row.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <form
            onSubmit={handleSaveLiquidity}
            className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-4"
          >
            <h3 className="text-sm font-bold text-white">Liquidity & Safety Buffer</h3>
            <div>
              <label className="block text-[11px] text-slate-400">Opening Cash & Bank (PKR)</label>
              <input
                type="number"
                min={0}
                value={openingPkr}
                onChange={(e) => setOpeningPkr(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400">Min Safety Buffer (PKR)</label>
              <input
                type="number"
                min={0}
                value={bufferPkr}
                onChange={(e) => setBufferPkr(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-xl bg-sky-500 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-sky-400"
            >
              Update Treasury Parameters
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
