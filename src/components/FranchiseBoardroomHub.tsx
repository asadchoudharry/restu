import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  Building2,
  CheckCircle2,
  FileSpreadsheet,
  Printer,
  Receipt,
  RefreshCw,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';
import { printElementInIsolation } from '../utils/printDocument.ts';
import { FranchiseHierarchyPanel } from './FranchiseHierarchyPanel.tsx';
import { BranchTerminalSubscriptionsPanel } from './BranchTerminalSubscriptionsPanel.tsx';

interface FranchiseInvoice {
  id: string;
  invoiceNumber: string;
  branchCode: string;
  branchName: string;
  franchiseeName: string;
  periodLabel: string;
  netSalesPaisa: number;
  royaltyPct: number;
  royaltyPaisa: number;
  marketingFundPct: number;
  marketingFundPaisa: number;
  commissarySupplyPaisa: number;
  subtotalPaisa: number;
  taxPct: number;
  taxPaisa: number;
  taxSuppressed: boolean;
  totalDuePaisa: number;
  paidPaisa: number;
  balancePaisa: number;
  status: 'ISSUED' | 'PARTIAL' | 'PAID';
  journalIds: string[];
  createdAt: string;
}

interface RebalanceRequest {
  id: string;
  transferCode: string;
  fromBranchCode: string;
  toBranchCode: string;
  ingredientName: string;
  unit: string;
  qty: number;
  unitCostPaisa: number;
  totalValuePaisa: number;
  reason: string;
  status: 'REQUESTED' | 'DISPATCHED' | 'RECEIVED';
  journalId?: string;
  requestedBy: string;
  createdAt: string;
}

interface BoardroomSnapshot {
  generatedAt: string;
  branchName: string;
  taxMode: string;
  orderCount: number;
  branchNetSalesPaisa: number;
  avgTicketPaisa: number;
  totalFranchiseBilledPaisa: number;
  totalFranchiseCollectedPaisa: number;
  openFranchiseReceivablesPaisa: number;
  completedRebalanceValuePaisa: number;
  inTransitRebalanceCount: number;
}

interface FranchiseOverview {
  boardroom: BoardroomSnapshot;
  invoices: FranchiseInvoice[];
  rebalanceRequests: RebalanceRequest[];
}

export const FranchiseBoardroomHub: React.FC<{ ctx: SystemContextPayload }> = ({ ctx }) => {
  const [subTab, setSubTab] = useState<'HIERARCHY' | 'BRANCH_SUBS' | 'BILLING' | 'REBALANCE' | 'BOARDROOM'>('HIERARCHY');
  const [data, setData] = useState<FranchiseOverview | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const boardroomRef = useRef<HTMLDivElement | null>(null);

  // Invoice form
  const [branchCode, setBranchCode] = useState('');
  const [branchName, setBranchName] = useState('');
  const [franchiseeName, setFranchiseeName] = useState('');
  const [periodLabel, setPeriodLabel] = useState(new Date().toISOString().slice(0, 7));
  const [netSalesPkr, setNetSalesPkr] = useState('');
  const [royaltyPct, setRoyaltyPct] = useState('');
  const [marketingPct, setMarketingPct] = useState('');
  const [commissaryPkr, setCommissaryPkr] = useState('');

  // Payment inline form
  const [payingInvId, setPayingInvId] = useState<string | null>(null);
  const [payAmountPkr, setPayAmountPkr] = useState('');
  const [payRef, setPayRef] = useState('');

  // Rebalance form
  const [fromBranch, setFromBranch] = useState('');
  const [toBranch, setToBranch] = useState('');
  const [ingId, setIngId] = useState(ctx.ingredients[0]?.id || '');
  const [rebQty, setRebQty] = useState('');
  const [rebReason, setRebReason] = useState('');

  const notify = (kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => setToast(null), 5000);
  };

  const loadOverview = useCallback(async () => {
    try {
      const r = await fetch('/api/v1/franchise-boardroom/overview');
      if (r.ok) {
        setData((await r.json()) as FranchiseOverview);
      }
    } catch {
      notify('err', 'Failed to load Franchise & Boardroom overview.');
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await fetch('/api/v1/franchise-boardroom/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          branchCode,
          branchName,
          franchiseeName,
          periodLabel,
          netSalesPaisa: Math.round((Number(netSalesPkr) || 0) * 100),
          royaltyPct: Number(royaltyPct) || 0,
          marketingFundPct: Number(marketingPct) || 0,
          commissarySupplyPaisa: Math.round((Number(commissaryPkr) || 0) * 100),
        }),
      });
      const json = await r.json();
      if (!r.ok) {
        notify('err', json.message || 'Could not generate franchise invoice.');
      } else {
        notify(
          'ok',
          `Invoice ${json.invoice.invoiceNumber} issued (${formatPKR(json.invoice.totalDuePaisa)})${
            json.invoice.taxSuppressed ? ' [Non-Filer 0% Tax]' : ''
          }.`
        );
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRecordPayment = async (invoiceId: string) => {
    setBusy(true);
    try {
      const r = await fetch(`/api/v1/franchise-boardroom/invoices/${invoiceId}/pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amountPaisa: Math.round((Number(payAmountPkr) || 0) * 100),
          referenceNote: payRef,
        }),
      });
      const json = await r.json();
      if (!r.ok) {
        notify('err', json.message || 'Payment failed.');
      } else {
        notify('ok', `Payment recorded & GL Journal ${json.journalId} posted.`);
        setPayingInvId(null);
        setPayAmountPkr('');
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCreateRebalance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ingId) return;
    setBusy(true);
    try {
      const r = await fetch('/api/v1/franchise-boardroom/rebalance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromBranchCode: fromBranch,
          toBranchCode: toBranch,
          ingredientId: ingId,
          qty: Number(rebQty) || 0,
          reason: rebReason,
        }),
      });
      const json = await r.json();
      if (!r.ok) {
        notify('err', json.message || 'Could not create stock rebalance request.');
      } else {
        notify('ok', `Transfer ${json.request.transferCode} requested (${formatPKR(json.request.totalValuePaisa)}).`);
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAdvanceRebalance = async (id: string) => {
    setBusy(true);
    try {
      const r = await fetch(`/api/v1/franchise-boardroom/rebalance/${id}/advance`, { method: 'PATCH' });
      const json = await r.json();
      if (!r.ok) {
        notify('err', json.message || 'Could not advance transfer.');
      } else {
        notify(
          'ok',
          json.journalId
            ? `Transfer RECEIVED & GL Journal ${json.journalId} posted.`
            : `Transfer status updated to ${json.request.status}.`
        );
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePrintBoardroom = () => {
    if (!boardroomRef.current) return;
    printElementInIsolation(boardroomRef.current, {
      title: `${ctx.branchName} — Executive Boardroom Pack`,
      pageSize: 'A4',
    });
  };

  const br = data?.boardroom;

  return (
    <div className="space-y-5">
      {/* Header & KPI Bar */}
      <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
              <Building2 className="w-5 h-5 text-emerald-600" />
              Franchise Royalty & Supply Billing, Inter-Branch Balancing & Executive Boardroom Pack
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Automate franchisee royalty + commissary invoices with GL posting, rebalance stock between branches, and print A4 executive packs.
            </p>
          </div>
          <button
            onClick={() => void loadOverview()}
            className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>

        {toast && (
          <div
            className={`mb-4 px-3.5 py-2.5 rounded-xl text-xs font-semibold border ${
              toast.kind === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {toast.text}
          </div>
        )}

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5">
            <div className="text-[11px] font-bold uppercase text-slate-500">Franchise Billed</div>
            <div className="text-xl font-black text-slate-900 mt-1">
              {formatPKR(br?.totalFranchiseBilledPaisa ?? 0)}
            </div>
            <div className="text-[11px] text-emerald-700 font-semibold mt-0.5">
              Collected: {formatPKR(br?.totalFranchiseCollectedPaisa ?? 0)}
            </div>
          </div>
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5">
            <div className="text-[11px] font-bold uppercase text-amber-800">Open Receivables (1210)</div>
            <div className="text-xl font-black text-amber-900 mt-1">
              {formatPKR(br?.openFranchiseReceivablesPaisa ?? 0)}
            </div>
            <div className="text-[11px] text-amber-700 font-semibold mt-0.5">
              {data?.invoices.filter((i) => i.status !== 'PAID').length ?? 0} Unpaid Invoices
            </div>
          </div>
          <div className="rounded-xl bg-indigo-50 border border-indigo-200 p-3.5">
            <div className="text-[11px] font-bold uppercase text-indigo-800">Inter-Branch Transfers</div>
            <div className="text-xl font-black text-indigo-900 mt-1">
              {formatPKR(br?.completedRebalanceValuePaisa ?? 0)}
            </div>
            <div className="text-[11px] text-indigo-700 font-semibold mt-0.5">
              {br?.inTransitRebalanceCount ?? 0} Pending / In-Transit
            </div>
          </div>
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5">
            <div className="text-[11px] font-bold uppercase text-emerald-800">Branch Sales Snapshot</div>
            <div className="text-xl font-black text-emerald-900 mt-1">
              {formatPKR(br?.branchNetSalesPaisa ?? 0)}
            </div>
            <div className="text-[11px] text-emerald-700 font-semibold mt-0.5">
              {br?.orderCount ?? 0} Orders · Mode: {br?.taxMode || 'STD'}
            </div>
          </div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'HIERARCHY', label: 'Legal Hierarchy & Governance', icon: Building2 },
          { id: 'BRANCH_SUBS', label: 'Branch & Terminal Subscriptions', icon: Building2 },
          { id: 'BILLING', label: 'Franchise Royalty & Supply Billing', icon: Receipt },
          { id: 'REBALANCE', label: 'Inter-Branch Stock Balancing', icon: ArrowRightLeft },
          { id: 'BOARDROOM', label: 'Executive Boardroom Pack (A4)', icon: FileSpreadsheet },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id as typeof subTab)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 border cursor-pointer transition ${
                active
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {/* SUB-TAB 1: FRANCHISE BILLING */}
      {subTab === 'HIERARCHY' && <FranchiseHierarchyPanel />}
      {subTab === 'BRANCH_SUBS' && <BranchTerminalSubscriptionsPanel />}

      {subTab === 'BILLING' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form onSubmit={handleCreateInvoice} className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Generate Franchise Monthly Invoice</h3>
            <div className="grid grid-cols-2 gap-2">
              <input
                required
                value={branchCode}
                onChange={(e) => setBranchCode(e.target.value)}
                placeholder="Branch Code"
                className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-mono uppercase"
              />
              <input
                required
                value={periodLabel}
                onChange={(e) => setPeriodLabel(e.target.value)}
                placeholder="YYYY-MM"
                className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <input
              required
              value={branchName}
              onChange={(e) => setBranchName(e.target.value)}
              placeholder="Branch Name"
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
            />
            <input
              required
              value={franchiseeName}
              onChange={(e) => setFranchiseeName(e.target.value)}
              placeholder="Franchisee Legal Entity"
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
            />
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[10px] font-bold text-slate-500">Net Sales (PKR)</label>
                <input
                  type="number"
                  min={0}
                  value={netSalesPkr}
                  onChange={(e) => setNetSalesPkr(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500">Royalty %</label>
                <input
                  type="number"
                  step="0.5"
                  value={royaltyPct}
                  onChange={(e) => setRoyaltyPct(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500">Mktg %</label>
                <input
                  type="number"
                  step="0.5"
                  value={marketingPct}
                  onChange={(e) => setMarketingPct(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-lg border border-slate-300 text-xs"
                />
              </div>
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-500">Commissary Supplies Billed (PKR)</label>
              <input
                type="number"
                min={0}
                value={commissaryPkr}
                onChange={(e) => setCommissaryPkr(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <button
              disabled={busy}
              type="submit"
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer"
            >
              + Issue Invoice & Post AR Journal
            </button>
          </form>

          <div className="lg:col-span-2 rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Franchise Invoices & Collections</h3>
            {!data || data.invoices.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">No franchise invoices issued yet.</p>
            ) : (
              <div className="space-y-3">
                {data.invoices.map((inv) => (
                  <div key={inv.id} className="rounded-xl border border-slate-200 p-3.5 bg-slate-50/60">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono text-xs font-extrabold text-slate-900">{inv.invoiceNumber}</span> ·{' '}
                        <span className="text-xs font-bold text-slate-700">
                          {inv.branchName} ({inv.franchiseeName})
                        </span>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          inv.status === 'PAID'
                            ? 'bg-emerald-100 text-emerald-800'
                            : inv.status === 'PARTIAL'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-indigo-100 text-indigo-800'
                        }`}
                      >
                        {inv.status}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 mt-1.5">
                      Royalty ({inv.royaltyPct}%): {formatPKR(inv.royaltyPaisa)} · Marketing ({inv.marketingFundPct}%):{' '}
                      {formatPKR(inv.marketingFundPaisa)} · Commissary: {formatPKR(inv.commissarySupplyPaisa)}
                      {!inv.taxSuppressed && inv.taxPaisa > 0 ? ` · Tax: ${formatPKR(inv.taxPaisa)}` : ''}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-black text-slate-900">
                        Total: {formatPKR(inv.totalDuePaisa)} · Balance: {formatPKR(inv.balancePaisa)}
                      </span>
                      {inv.status !== 'PAID' &&
                        (payingInvId === inv.id ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min={1}
                              value={payAmountPkr}
                              onChange={(e) => setPayAmountPkr(e.target.value)}
                              placeholder="Amount PKR"
                              className="w-28 px-2 py-1 rounded border border-slate-300 text-xs bg-white"
                            />
                            <input
                              value={payRef}
                              onChange={(e) => setPayRef(e.target.value)}
                              placeholder="IBFT Ref"
                              className="w-28 px-2 py-1 rounded border border-slate-300 text-xs bg-white"
                            />
                            <button
                              disabled={busy}
                              onClick={() => void handleRecordPayment(inv.id)}
                              className="px-2.5 py-1 rounded bg-emerald-600 text-white text-[11px] font-bold cursor-pointer"
                            >
                              Post Receipt
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => {
                              setPayingInvId(inv.id);
                              setPayAmountPkr(String((inv.balancePaisa / 100).toFixed(0)));
                            }}
                            className="px-3 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-bold cursor-pointer"
                          >
                            Record Payment
                          </button>
                        ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 2: INTER-BRANCH STOCK BALANCING */}
      {subTab === 'REBALANCE' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form onSubmit={handleCreateRebalance} className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Request Inter-Branch Stock Transfer</h3>
            <div className="grid grid-cols-2 gap-2">
              <input
                required
                value={fromBranch}
                onChange={(e) => setFromBranch(e.target.value)}
                placeholder="From Branch"
                className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-mono uppercase"
              />
              <input
                required
                value={toBranch}
                onChange={(e) => setToBranch(e.target.value)}
                placeholder="To Branch"
                className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-mono uppercase"
              />
            </div>
            <select
              value={ingId}
              onChange={(e) => setIngId(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
            >
              {ctx.ingredients.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} ({i.unit})
                </option>
              ))}
            </select>
            <input
              type="number"
              step="0.5"
              min={0.5}
              value={rebQty}
              onChange={(e) => setRebQty(e.target.value)}
              placeholder="Quantity"
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
            />
            <input
              value={rebReason}
              onChange={(e) => setRebReason(e.target.value)}
              placeholder="Balancing reason"
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
            />
            <button
              disabled={busy}
              type="submit"
              className="w-full py-2.5 rounded-xl bg-indigo-600 text-white text-xs font-extrabold cursor-pointer"
            >
              + Request Rebalance Transfer
            </button>
          </form>

          <div className="lg:col-span-2 rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Inter-Branch Transfer Pipeline</h3>
            {!data || data.rebalanceRequests.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">No inter-branch stock transfers yet.</p>
            ) : (
              <div className="space-y-2.5">
                {data.rebalanceRequests.map((r) => (
                  <div
                    key={r.id}
                    className="rounded-xl border border-slate-200 p-3.5 bg-slate-50/60 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <div className="text-xs font-extrabold text-slate-900">
                        {r.transferCode} · {r.fromBranchCode} → {r.toBranchCode}
                      </div>
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        {r.qty} {r.unit} <strong>{r.ingredientName}</strong> ({formatPKR(r.totalValuePaisa)}) · {r.reason}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          r.status === 'RECEIVED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : r.status === 'DISPATCHED'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-200 text-slate-800'
                        }`}
                      >
                        {r.status}
                      </span>
                      {r.status !== 'RECEIVED' ? (
                        <button
                          disabled={busy}
                          onClick={() => void handleAdvanceRebalance(r.id)}
                          className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-bold cursor-pointer"
                        >
                          {r.status === 'REQUESTED' ? 'Mark Dispatched' : 'Mark Received & Post GL'}
                        </button>
                      ) : (
                        <span className="text-[11px] text-emerald-700 font-bold flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" /> {r.journalId}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: EXECUTIVE BOARDROOM PACK (A4) */}
      {subTab === 'BOARDROOM' && (
        <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-slate-900">Executive Boardroom Summary Pack</h3>
            <button
              onClick={handlePrintBoardroom}
              className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" /> Print Executive Boardroom Pack (A4)
            </button>
          </div>

          <div ref={boardroomRef} className="space-y-4 p-4 rounded-xl border border-slate-200 bg-slate-50/40">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <div className="text-base font-black text-slate-900">{ctx.branchName}</div>
                <div className="text-xs text-slate-500">Executive Franchise & Operations Boardroom Pack</div>
              </div>
              <div className="text-right text-[11px] text-slate-500">
                <div>Generated: {br?.generatedAt.slice(0, 16).replace('T', ' ')}</div>
                <div>Tax Regime: {br?.taxMode}</div>
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-white border border-slate-200">
                <div className="text-slate-500">Branch Net Sales</div>
                <div className="text-lg font-black text-slate-900">{formatPKR(br?.branchNetSalesPaisa ?? 0)}</div>
              </div>
              <div className="p-3 rounded-lg bg-white border border-slate-200">
                <div className="text-slate-500">Average Order Ticket</div>
                <div className="text-lg font-black text-slate-900">{formatPKR(br?.avgTicketPaisa ?? 0)}</div>
              </div>
              <div className="p-3 rounded-lg bg-white border border-slate-200">
                <div className="text-slate-500">Franchise Collected</div>
                <div className="text-lg font-black text-emerald-700">
                  {formatPKR(br?.totalFranchiseCollectedPaisa ?? 0)}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-white border border-slate-200">
                <div className="text-slate-500">Open Franchise AR</div>
                <div className="text-lg font-black text-amber-700">
                  {formatPKR(br?.openFranchiseReceivablesPaisa ?? 0)}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-white border border-slate-200">
                <div className="text-slate-500">Rebalanced Stock Value</div>
                <div className="text-lg font-black text-indigo-700">
                  {formatPKR(br?.completedRebalanceValuePaisa ?? 0)}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-white border border-slate-200">
                <div className="text-slate-500">Active Orders Processed</div>
                <div className="text-lg font-black text-slate-900">{br?.orderCount ?? 0}</div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
