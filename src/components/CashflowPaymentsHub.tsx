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
import { PAKISTAN_BANK_CATALOG } from '../lib/pakistan-banks.ts';

type SubTab = 'PAYMENT_QUEUE' | 'CASHFLOW_FORECAST';

interface VendorPaymentQueueItem {
  id: string;
  paymentRef: string;
  payeeName: string;
  contactId?: string;
  contactKind?: string;
  sourceType?: 'CASH_IN_HAND' | 'BANK';
  sourceAccountLabel?: string;
  destinationBankName?: string;
  destinationAccountTitle?: string;
  destinationIban?: string;
  ledgerAllocatedPaisa?: number;
  ledgerUnallocatedPaisa?: number;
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

interface ContactOption {
  id: string; kind: 'SUPPLIER' | 'CUSTOMER'; name: string; company?: string;
  phone?: string; balancePaisa?: number; balanceLabel?: string;
  bankName?: string; accountTitle?: string; iban?: string;
}
interface BankOption { id: string; bankName: string; accountTitle: string; accountLast4: string; }
interface AccountLedgerEntry {
  id: string; date: string; paymentRef: string; payeeName: string; category: string; method: string;
  sourceAccountLabel: string; destinationBankName?: string; destinationAccountTitle?: string;
  destinationIban?: string; amountPaisa: number; journalId?: string;
  ledgerAllocatedPaisa?: number; ledgerUnallocatedPaisa?: number;
}

interface CashflowOverview {
  kpis: {
    openingCashAndBankPaisa: number;
    cashInHandPaisa?: number;
    cashInBankPaisa?: number;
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
  accountLedger?: AccountLedgerEntry[];
}

export function CashflowPaymentsHub({ ctx }: { ctx: SystemContextPayload }) {
  const [subTab, setSubTab] = useState<SubTab>('PAYMENT_QUEUE');
  const [data, setData] = useState<CashflowOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);

  const [contacts, setContacts] = useState<ContactOption[]>([]);
  const [banks, setBanks] = useState<BankOption[]>([]);
  const [contactKey, setContactKey] = useState('');

  // Queue form
  const [payeeName, setPayeeName] = useState('');
  const [category, setCategory] = useState<VendorPaymentQueueItem['category']>('VENDOR_AP');
  const [paymentMethod, setPaymentMethod] =
    useState<VendorPaymentQueueItem['paymentMethod']>('IBFT');
  const [sourceKey, setSourceKey] = useState('CASH_IN_HAND');
  const [destBank, setDestBank] = useState('');
  const [destTitle, setDestTitle] = useState('');
  const [ibanOrChequeNo, setIbanOrChequeNo] = useState('');
  const [notes, setNotes] = useState('');
  const [amountPkr, setAmountPkr] = useState('');
  const [dueDate, setDueDate] = useState(new Date().toISOString().slice(0, 10));

  // Liquidity form
  const [cashHandPkr, setCashHandPkr] = useState('0');
  const [cashBankPkr, setCashBankPkr] = useState('0');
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
        setCashHandPkr(String(Math.round((json.kpis?.cashInHandPaisa || 0) / 100)));
        setCashBankPkr(String(Math.round((json.kpis?.cashInBankPaisa ?? json.kpis?.openingCashAndBankPaisa ?? 0) / 100)));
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
    void fetch('/api/v1/procurement-ap/contacts', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.ok && Array.isArray(d.contacts)) setContacts(d.contacts); })
      .catch(() => {});
    void fetch('/api/v1/production-readiness/dropdown-catalog', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.ok && Array.isArray(d.bankAccounts)) {
          setBanks(d.bankAccounts);
          if (d.bankAccounts.length > 0) setSourceKey((prev) => (prev === 'CASH_IN_HAND' ? `BANK:${d.bankAccounts[0].id}` : prev));
        }
      })
      .catch(() => {});
  }, [loadOverview]);

  const selectedContact = contacts.find((c) => `${c.kind}:${c.id}` === contactKey);
  const onContactChange = (key: string) => {
    setContactKey(key);
    const c = contacts.find((x) => `${x.kind}:${x.id}` === key);
    if (c) {
      setPayeeName(c.name);
      if (c.bankName) setDestBank(c.bankName);
      if (c.accountTitle) setDestTitle(c.accountTitle);
      if (c.iban) setIbanOrChequeNo(c.iban);
    }
  };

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
          contactId: selectedContact?.id,
          contactKind: selectedContact?.kind,
          category,
          paymentMethod,
          sourceType: sourceKey === 'CASH_IN_HAND' ? 'CASH_IN_HAND' : 'BANK',
          sourceAccountId: sourceKey.startsWith('BANK:') ? sourceKey.slice(5) : undefined,
          sourceAccountLabel:
            sourceKey === 'CASH_IN_HAND'
              ? 'Cash in Hand'
              : (() => { const b = banks.find((x) => `BANK:${x.id}` === sourceKey); return b ? `${b.bankName} ****${b.accountLast4} — ${b.accountTitle}` : ''; })(),
          destinationBankName: destBank,
          destinationAccountTitle: destTitle || payeeName,
          destinationIban: ibanOrChequeNo,
          ibanOrChequeNo,
          amountPaisa: Math.round(Number(amountPkr) * 100),
          dueDate,
          notes,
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
          cashInHandPaisa: Math.round(Number(cashHandPkr) * 100),
          cashInBankPaisa: Math.round(Number(cashBankPkr) * 100),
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
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white shadow-sm p-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-600">
            <Landmark className="h-4 w-4" />
            Finance & Treasury • Cash Flow & Payments
          </div>
          <h2 className="mt-1 text-xl font-bold text-slate-900">
            14-Day Cash Flow Forecast, Vendor Payment Queue & IBFT/Cheque Batches
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Branch: <span className="text-slate-700">{ctx.branchName}</span>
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
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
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
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {banner.kind === 'ok' ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
          <span>{banner.msg}</span>
        </div>
      )}

      {/* 5-Card KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Cash in Hand</span>
            <Banknote className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-xl font-bold text-slate-900">
            {formatPKR(data?.kpis.cashInHandPaisa ?? 0)}
          </div>
          <div className="mt-0.5 text-xs text-slate-400">Till / vault cash</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Cash in Bank</span>
            <Landmark className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-xl font-bold text-slate-900">
            {formatPKR(data?.kpis.cashInBankPaisa ?? data?.kpis.openingCashAndBankPaisa ?? 0)}
          </div>
          <div className="mt-0.5 text-xs text-slate-400">
            Buffer: {formatPKR(data?.kpis.minSafetyBufferPaisa ?? 0)}
          </div>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
          <div className="flex items-center justify-between text-xs text-emerald-700">
            <span>14-Day Closing</span>
            <TrendingUp className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-xl font-bold text-emerald-700">
            {formatPKR(data?.kpis.projected14DayClosingPaisa ?? 0)}
          </div>
          <div className="mt-0.5 text-xs text-emerald-700">Projected net cash</div>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          <div className="flex items-center justify-between text-xs text-amber-700">
            <span>Pending Approvals</span>
            <Banknote className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 text-xl font-bold text-amber-700">
            {formatPKR(data?.kpis.pendingApprovalPaisa ?? 0)}
          </div>
          <div className="mt-0.5 text-xs text-amber-700">Awaiting owner sign-off</div>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
          <div className="flex items-center justify-between text-xs text-emerald-700">
            <span>Approved for Batch</span>
            <Send className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-xl font-bold text-emerald-700">
            {formatPKR(data?.kpis.approvedReadyPaisa ?? 0)}
          </div>
          <div className="mt-0.5 text-xs text-emerald-700/70">
            {data?.kpis.batchesDisbursedCount ?? 0} batches posted
          </div>
        </div>
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4">
          <div className="flex items-center justify-between text-xs text-rose-700">
            <span>Liquidity Alert Days</span>
            <ShieldAlert className="h-4 w-4 text-rose-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-rose-700">
            {data?.kpis.liquidityAlertDays ?? 0}
          </div>
          <div className="mt-0.5 text-xs text-rose-700">Days below safety buffer</div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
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
                  ? 'bg-emerald-500 text-slate-950 shadow-sm'
                  : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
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
            className="space-y-3 rounded-2xl border border-slate-200 bg-white shadow-sm p-5 lg:col-span-4"
          >
            <h3 className="text-sm font-bold text-slate-900">Queue Vendor / Utility Payout</h3>
            <div>
              <label className="block text-xs text-slate-400">Vendor / Contact</label>
              <select
                value={contactKey}
                onChange={(e) => onContactChange(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              >
                <option value="">Select contact (or type payee below)</option>
                {contacts.map((c) => (
                  <option key={`${c.kind}:${c.id}`} value={`${c.kind}:${c.id}`}>
                    {c.name}{c.company ? ` — ${c.company}` : ''} ({c.kind === 'SUPPLIER' ? 'Supplier' : 'Customer'})
                    {c.balancePaisa ? ` · ${c.balanceLabel} ${formatPKR(c.balancePaisa)}` : ''}
                  </option>
                ))}
              </select>
              {selectedContact && (
                <p className="mt-1 text-[11px] text-slate-500">
                  Payment will be recorded in {selectedContact.name}&apos;s ledger on disbursement.
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs text-slate-400">Payee Name</label>
              <input
                value={payeeName}
                onChange={(e) => setPayeeName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs text-slate-400">Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as typeof category)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                >
                  <option value="VENDOR_AP">Vendor AP</option>
                  <option value="RENT_UTILITY">Rent / Utility</option>
                  <option value="PAYROLL">Payroll</option>
                  <option value="TAX_REGULATORY">Tax / Regulatory</option>
                  <option value="OTHER">Other</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400">Method</label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                >
                  <option value="IBFT">IBFT</option>
                  <option value="CHEQUE">Cheque</option>
                  <option value="RAAST">Raast</option>
                  <option value="CASH_VAULT">Cash</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs text-slate-400">Pay From (our account)</label>
              <select
                value={paymentMethod === 'CASH_VAULT' ? 'CASH_IN_HAND' : sourceKey}
                disabled={paymentMethod === 'CASH_VAULT'}
                onChange={(e) => setSourceKey(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:opacity-60"
              >
                <option value="CASH_IN_HAND">Cash in Hand</option>
                {banks.map((b) => (
                  <option key={b.id} value={`BANK:${b.id}`}>
                    {b.bankName} ****{b.accountLast4} — {b.accountTitle}
                  </option>
                ))}
              </select>
              {banks.length === 0 && (
                <p className="mt-1 text-[11px] text-amber-600">No bank account registered yet. Add one in Bank Accounts.</p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs text-slate-400">Destination Bank</label>
                <select className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900" value={destBank} onChange={(e) => setDestBank(e.target.value)}><option value="">Select bank / wallet</option>{[...new Set(PAKISTAN_BANK_CATALOG.map((b) => b.group))].map((group) => (<optgroup key={group} label={group}>{PAKISTAN_BANK_CATALOG.filter((b) => b.group === group).map((b) => (<option key={b.name} value={b.name}>{b.name}</option>))}</optgroup>))}</select>
              </div>
              <div>
                <label className="block text-xs text-slate-400">Account Title</label>
                <input value={destTitle} onChange={(e) => setDestTitle(e.target.value)} placeholder="Account holder name"
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900" />
              </div>
            </div>
            <div>
              <label className="block text-xs text-slate-400">Destination IBAN / Account # {paymentMethod === 'CHEQUE' ? '/ Cheque #' : ''}</label>
              <input
                value={ibanOrChequeNo}
                onChange={(e) => setIbanOrChequeNo(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs text-slate-400">Amount (PKR)</label>
                <input
                  type="number"
                  min={100}
                  value={amountPkr}
                  onChange={(e) => setAmountPkr(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                  required
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400">Due Date</label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs text-slate-400">Reference / Notes</label>
              <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Electricity bill June, invoice #"
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900" />
            </div>
            <button
              type="submit"
              className="w-full rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-sky-400"
            >
              Add to Daily Payment Queue
            </button>
          </form>

          <div className="space-y-3 lg:col-span-8">
            {(data?.queue || []).length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
                No vendor or utility payouts queued yet. Add one on the left to approve & disburse in batches.
              </div>
            ) : (
              (data?.queue || []).map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white shadow-sm p-4 text-xs"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs text-emerald-700">{item.paymentRef}</span>
                      <span className="font-bold text-slate-900">{item.payeeName}</span>
                      <span className="rounded bg-white px-2 py-0.5 text-[10px] text-slate-600">
                        {item.paymentMethod} • {item.category}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-slate-400">
                      Amount: <strong className="text-slate-900">{formatPKR(item.amountPaisa)}</strong> •
                      Due {item.dueDate}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      From: <strong className="text-slate-700">{item.sourceAccountLabel || 'Bank Account'}</strong>
                      {' → '}To: <strong className="text-slate-700">{item.destinationAccountTitle || item.payeeName}</strong>
                      {item.destinationBankName ? ` · ${item.destinationBankName}` : ''}
                      {item.destinationIban || item.ibanOrChequeNo ? ` · ${item.destinationIban || item.ibanOrChequeNo}` : ''}
                    </div>
                    {item.status === 'BATCH_DISBURSED' && item.ledgerAllocatedPaisa !== undefined && (
                      <div className="mt-0.5 text-[11px] text-emerald-700">
                        Supplier ledger: {formatPKR(item.ledgerAllocatedPaisa)} allocated to open bills
                        {(item.ledgerUnallocatedPaisa || 0) > 0 ? ` · ${formatPKR(item.ledgerUnallocatedPaisa!)} advance/unallocated` : ''}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {item.status === 'PENDING_APPROVAL' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleDecision(item.id, 'APPROVED')}
                          className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-emerald-500"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDecision(item.id, 'REJECTED')}
                          className="rounded-lg bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                        >
                          Reject
                        </button>
                      </>
                    ) : (
                      <span
                        className={`rounded-full px-3 py-1 text-xs font-bold ${
                          item.status === 'BATCH_DISBURSED'
                            ? 'bg-emerald-500/20 text-emerald-700'
                            : item.status === 'APPROVED'
                              ? 'bg-emerald-500/20 text-emerald-700'
                              : 'bg-rose-500/20 text-rose-700'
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

      {(data?.accountLedger || []).length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <h3 className="px-5 pt-4 text-sm font-bold text-slate-900">Account Ledger — Paid From / Paid To</h3>
          <table className="mt-2 w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-400">
              <tr><th className="px-4 py-2.5">Date / Ref</th><th className="px-4 py-2.5">Contact</th><th className="px-4 py-2.5">Paid From</th><th className="px-4 py-2.5">Paid To</th><th className="px-4 py-2.5">Amount</th><th className="px-4 py-2.5">Journal</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(data?.accountLedger || []).map((e) => (
                <tr key={e.id}>
                  <td className="px-4 py-2.5 text-slate-600">{e.date.slice(0, 10)}<br /><span className="font-mono text-emerald-700">{e.paymentRef}</span></td>
                  <td className="px-4 py-2.5 font-semibold text-slate-800">{e.payeeName}<br /><span className="font-normal text-slate-400">{e.category.replace(/_/g, ' ')} · {e.method}</span></td>
                  <td className="px-4 py-2.5 text-slate-600">{e.sourceAccountLabel}</td>
                  <td className="px-4 py-2.5 text-slate-600">{e.destinationAccountTitle || e.payeeName}{e.destinationBankName ? ` · ${e.destinationBankName}` : ''}{e.destinationIban ? <><br /><span className="font-mono">{e.destinationIban}</span></> : null}</td>
                  <td className="px-4 py-2.5 font-bold text-slate-900">{formatPKR(e.amountPaisa)}</td>
                  <td className="px-4 py-2.5 font-mono text-slate-500">{e.journalId || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 2: 14-DAY FORECAST */}
      {subTab === 'CASHFLOW_FORECAST' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm lg:col-span-8">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-400">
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
                  <tr key={row.date} className="hover:bg-slate-100/40">
                    <td className="px-4 py-2.5 font-mono text-slate-700">{row.date}</td>
                    <td className="px-4 py-2.5 text-slate-600">{formatPKR(row.openingPaisa)}</td>
                    <td className="px-4 py-2.5 text-emerald-700">
                      +{formatPKR(row.projectedInflowPaisa)}
                    </td>
                    <td className="px-4 py-2.5 text-rose-700">
                      -{formatPKR(row.scheduledOutflowPaisa)}
                    </td>
                    <td className="px-4 py-2.5 font-bold text-slate-900">
                      {formatPKR(row.closingPaisa)}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          row.status === 'LIQUIDITY_ALERT'
                            ? 'bg-rose-500/20 text-rose-700'
                            : 'bg-emerald-500/20 text-emerald-700'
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
            className="space-y-4 rounded-2xl border border-slate-200 bg-white shadow-sm p-5 lg:col-span-4"
          >
            <h3 className="text-sm font-bold text-slate-900">Liquidity & Safety Buffer</h3>
            <div>
              <label className="block text-xs text-slate-400">Cash in Hand (PKR)</label>
              <input
                type="number"
                min={0}
                value={cashHandPkr}
                onChange={(e) => setCashHandPkr(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400">Cash in Bank (PKR)</label>
              <input
                type="number"
                min={0}
                value={cashBankPkr}
                onChange={(e) => setCashBankPkr(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400">Min Safety Buffer (PKR)</label>
              <input
                type="number"
                min={0}
                value={bufferPkr}
                onChange={(e) => setBufferPkr(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-sky-400"
            >
              Update Treasury Parameters
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
