import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  FileWarning,
  RefreshCw,
  Scale,
  TrendingUp,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';

type SubTab = 'VENDOR_CONTRACTS' | 'MARGIN_RADAR' | 'REPRICING_SIM';

interface VendorRateContract {
  id: string;
  vendorName: string;
  ingredientId: string;
  ingredientName: string;
  unit: string;
  contractRatePaisa: number;
  tolerancePct: number;
  validUntil: string;
}

interface InvoiceRateAuditRecord {
  id: string;
  auditNumber: string;
  vendorName: string;
  ingredientName: string;
  unit: string;
  invoiceRef: string;
  contractRatePaisa: number;
  invoicedRatePaisa: number;
  invoicedQty: number;
  variancePct: number;
  totalOverchargePaisa: number;
  status: 'WITHIN_CONTRACT' | 'SPIKE_WARNING' | 'OVERCHARGE_HOLD' | 'DEBIT_NOTE_POSTED';
  journalId?: string;
}

interface MenuMarginRadarRow {
  menuItemId: string;
  menuItemName: string;
  category: string;
  pricePaisa: number;
  estimatedCostPaisa: number;
  foodCostPct: number;
  grossMarginPct: number;
  status: 'HEALTHY' | 'MARGIN_WARNING' | 'EROSION_CRITICAL';
}

interface RepricingSimulationResult {
  menuItemId: string;
  menuItemName: string;
  currentPricePaisa: number;
  projectedCostPaisa: number;
  targetFoodCostPct: number;
  currentFoodCostPct: number;
  projectedFoodCostPct: number;
  recommendedPricePaisa: number;
  priceDeltaPaisa: number;
  postRepriceMarginPct: number;
}

interface RepricingAuditLog {
  id: string;
  menuItemName: string;
  oldPricePaisa: number;
  newPricePaisa: number;
  reason: string;
  appliedBy: string;
  appliedAt: string;
}

interface MarginAuditOverviewPayload {
  ok: boolean;
  kpis: {
    activeContractsCount: number;
    overchargeHoldsCount: number;
    totalOverchargePaisa: number;
    debitNotesPostedPaisa: number;
    erosionAlertsCount: number;
    repricingAppliedCount: number;
  };
  contracts: VendorRateContract[];
  rateAudits: InvoiceRateAuditRecord[];
  marginRadar: MenuMarginRadarRow[];
  repricingLogs: RepricingAuditLog[];
}

export const MarginContractAuditHub: React.FC<{ ctx: SystemContextPayload }> = ({ ctx }) => {
  const [subTab, setSubTab] = useState<SubTab>('VENDOR_CONTRACTS');
  const [data, setData] = useState<MarginAuditOverviewPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Contract Form
  const [vendorName, setVendorName] = useState('Al-Madina Poultry & Meats');
  const [ingredientId, setIngredientId] = useState(ctx.ingredients[0]?.id || '');
  const [contractRatePkr, setContractRatePkr] = useState('680');
  const [tolerancePct, setTolerancePct] = useState('3');

  // Invoice Rate Audit Form
  const [auditContractId, setAuditContractId] = useState('');
  const [invoiceRef, setInvoiceRef] = useState('INV-8841');
  const [invoicedRatePkr, setInvoicedRatePkr] = useState('820');
  const [invoicedQty, setInvoicedQty] = useState('50');

  // Re-Pricing Simulator Form
  const [simMenuId, setSimMenuId] = useState(ctx.catalog[0]?.id || '');
  const [simProjectedCostPkr, setSimProjectedCostPkr] = useState('480');
  const [simTargetFoodCostPct, setSimTargetFoodCostPct] = useState('30');
  const [simResult, setSimResult] = useState<RepricingSimulationResult | null>(null);

  const notify = (kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => setToast(null), 5000);
  };

  const loadOverview = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/margin-audit/overview', { credentials: 'include' });
      const json = await res.json();
      if (res.ok && json.ok) {
        setData(json);
        if (!auditContractId && json.contracts?.length) {
          setAuditContractId(json.contracts[0].id);
        }
      } else {
        notify('err', json.message || 'Failed to load margin & contract audit overview.');
      }
    } catch {
      notify('err', 'Network error while loading margin audit overview.');
    }
  }, [auditContractId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleSaveContract = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/v1/margin-audit/contracts', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          vendorName,
          ingredientId,
          contractRatePaisa: Math.round(Number(contractRatePkr) * 100),
          tolerancePct: Number(tolerancePct) || 3,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        notify('err', json.message || 'Could not save vendor contract.');
      } else {
        notify('ok', `Contract saved for ${json.contract.vendorName} (${json.contract.ingredientName}).`);
        setAuditContractId(json.contract.id);
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRunAudit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auditContractId) {
      notify('err', 'Save or select a vendor contract first.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/v1/margin-audit/rate-audits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          contractId: auditContractId,
          invoiceRef,
          invoicedRatePaisa: Math.round(Number(invoicedRatePkr) * 100),
          invoicedQty: Number(invoicedQty) || 1,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        notify('err', json.message || 'Could not audit vendor invoice.');
      } else {
        notify('ok', `${json.audit.auditNumber}: ${json.audit.status} (${json.audit.variancePct > 0 ? '+' : ''}${json.audit.variancePct}%)`);
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePostDebitNote = async (auditId: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/margin-audit/rate-audits/${encodeURIComponent(auditId)}/debit-note`, {
        method: 'PATCH',
        credentials: 'include',
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        notify('err', json.message || 'Failed to post debit note.');
      } else {
        notify('ok', `Debit Note GL ${json.journalId} posted (Dr 2000 / Cr 1200).`);
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSimulate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/v1/margin-audit/repricing/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          menuItemId: simMenuId,
          projectedCostPaisa: Math.round(Number(simProjectedCostPkr) * 100),
          targetFoodCostPct: Number(simTargetFoodCostPct) || 30,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        notify('err', json.message || 'Could not run re-pricing simulation.');
      } else {
        setSimResult(json.simulation);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleApplyReprice = async () => {
    if (!simResult) return;
    setBusy(true);
    try {
      const res = await fetch('/api/v1/margin-audit/repricing/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          menuItemId: simResult.menuItemId,
          newPricePaisa: simResult.recommendedPricePaisa,
          reason: `Target ${simResult.targetFoodCostPct}% food cost margin protection`,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        notify('err', json.message || 'Could not apply menu price update.');
      } else {
        notify('ok', `Live price updated for ${json.log.menuItemName}: ${formatPKR(json.log.oldPricePaisa)} → ${formatPKR(json.log.newPricePaisa)}`);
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
            <Scale className="h-5 w-5 text-emerald-600" />
            Vendor Price-Spike &amp; Contract Rate Audit, Margin Erosion Radar &amp; Menu Re-Pricing
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Catch mandi/supplier overcharges against contract rates, post AP debit notes (Dr 2000 / Cr 1200), and protect dish margins with 1-click Rs-10-rounded re-pricing.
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
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Rate Contracts</div>
          <div className="mt-1 text-xl font-bold text-slate-900">{kpis?.activeContractsCount ?? 0}</div>
          <div className="text-[11px] text-slate-500">Active supplier locks</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Overcharge Holds</div>
          <div className={`mt-1 text-xl font-bold ${(kpis?.overchargeHoldsCount ?? 0) > 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
            {kpis?.overchargeHoldsCount ?? 0}
          </div>
          <div className="text-[11px] text-slate-500">Pending debit claim</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Overcharge Flagged</div>
          <div className="mt-1 text-xl font-bold text-rose-700">{formatPKR(kpis?.totalOverchargePaisa ?? 0)}</div>
          <div className="text-[11px] text-slate-500">Total detected spikes</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Debit Notes Posted</div>
          <div className="mt-1 text-xl font-bold text-emerald-700">{formatPKR(kpis?.debitNotesPostedPaisa ?? 0)}</div>
          <div className="text-[11px] text-slate-500">Credited Dr 2000 / Cr 1200</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Margin Alerts</div>
          <div className={`mt-1 text-xl font-bold ${(kpis?.erosionAlertsCount ?? 0) > 0 ? 'text-amber-600' : 'text-emerald-700'}`}>
            {kpis?.erosionAlertsCount ?? 0}
          </div>
          <div className="text-[11px] text-slate-500">{kpis?.repricingAppliedCount ?? 0} live reprices applied</div>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'VENDOR_CONTRACTS' as SubTab, label: 'Vendor Contracts & Price-Spike Audit', icon: FileWarning },
          { id: 'MARGIN_RADAR' as SubTab, label: 'Recipe Margin Erosion Radar', icon: TrendingUp },
          { id: 'REPRICING_SIM' as SubTab, label: '1-Click Menu Re-Pricing Simulator', icon: Calculator },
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

      {/* SUB-TAB 1: VENDOR CONTRACTS & RATE AUDIT */}
      {subTab === 'VENDOR_CONTRACTS' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <div className="space-y-4">
            <form onSubmit={handleSaveContract} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900">1. Lock Vendor Contract Rate</h3>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Vendor Name</label>
                <input value={vendorName} onChange={(e) => setVendorName(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" required />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Ingredient</label>
                <select value={ingredientId} onChange={(e) => setIngredientId(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs">
                  {ctx.ingredients.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} ({i.unit})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600">Agreed Rate (PKR)</label>
                  <input type="number" min="1" value={contractRatePkr} onChange={(e) => setContractRatePkr(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" required />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600">Tolerance (%)</label>
                  <input type="number" min="0" max="25" value={tolerancePct} onChange={(e) => setTolerancePct(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" />
                </div>
              </div>
              <button type="submit" disabled={busy} className="w-full rounded-lg bg-slate-900 py-2 text-xs font-semibold text-white hover:bg-slate-800">
                Save Contract Rate
              </button>
            </form>

            <form onSubmit={handleRunAudit} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900">2. Audit Incoming Vendor Invoice</h3>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Contract</label>
                <select value={auditContractId} onChange={(e) => setAuditContractId(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs">
                  <option value="">Select Contract...</option>
                  {(data?.contracts || []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.vendorName} — {c.ingredientName} ({formatPKR(c.contractRatePaisa)}/{c.unit})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600">Inv Ref</label>
                  <input value={invoiceRef} onChange={(e) => setInvoiceRef(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" required />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600">Billed PKR</label>
                  <input type="number" min="1" value={invoicedRatePkr} onChange={(e) => setInvoicedRatePkr(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" required />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600">Qty</label>
                  <input type="number" min="1" value={invoicedQty} onChange={(e) => setInvoicedQty(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" required />
                </div>
              </div>
              <button type="submit" disabled={busy} className="w-full rounded-lg bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-700">
                Run Price-Spike Audit
              </button>
            </form>
          </div>

          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="text-sm font-bold text-slate-900 mb-3">Vendor Invoice Rate Audit Log</h3>
            {!data?.rateAudits.length ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
                No vendor invoice rate audits yet. Lock a contract rate and audit an incoming invoice on the left.
              </div>
            ) : (
              <div className="space-y-2.5">
                {data.rateAudits.map((a) => (
                  <div key={a.id} className="rounded-lg border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold text-slate-900 flex items-center gap-2">
                        <span>{a.auditNumber}</span>
                        <span>· {a.vendorName} ({a.invoiceRef})</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            a.status === 'OVERCHARGE_HOLD'
                              ? 'bg-rose-100 text-rose-800'
                              : a.status === 'SPIKE_WARNING'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {a.status}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        {a.ingredientName}: Contract {formatPKR(a.contractRatePaisa)} vs Billed {formatPKR(a.invoicedRatePaisa)} × {a.invoicedQty} {a.unit} ({a.variancePct > 0 ? '+' : ''}{a.variancePct}%)
                      </div>
                      {a.journalId && <div className="text-[11px] text-emerald-700">Debit Note GL: {a.journalId}</div>}
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="text-right mr-1">
                        <div className="text-xs font-bold text-rose-700">Overcharge: {formatPKR(a.totalOverchargePaisa)}</div>
                      </div>
                      {a.totalOverchargePaisa > 0 && a.status !== 'DEBIT_NOTE_POSTED' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handlePostDebitNote(a.id)}
                          className="rounded-lg bg-rose-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-rose-700"
                        >
                          Post Debit Note GL
                        </button>
                      )}
                      {a.status === 'DEBIT_NOTE_POSTED' && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Claimed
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

      {/* SUB-TAB 2: RECIPE MARGIN EROSION RADAR */}
      {subTab === 'MARGIN_RADAR' && (
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h3 className="text-sm font-bold text-slate-900 mb-3">Live Menu Margin Erosion Radar</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Dish</th>
                  <th className="py-2 pr-3 text-right">Menu Price</th>
                  <th className="py-2 pr-3 text-right">Est. Food Cost</th>
                  <th className="py-2 pr-3 text-right">Food Cost %</th>
                  <th className="py-2 pr-3 text-right">Gross Margin</th>
                  <th className="py-2 pr-3 text-right">Status</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.marginRadar || []).map((row) => (
                  <tr key={row.menuItemId}>
                    <td className="py-2.5 pr-3">
                      <div className="font-bold text-slate-900">{row.menuItemName}</div>
                      <div className="text-[11px] text-slate-500">{row.category}</div>
                    </td>
                    <td className="py-2.5 pr-3 text-right font-semibold">{formatPKR(row.pricePaisa)}</td>
                    <td className="py-2.5 pr-3 text-right">{formatPKR(row.estimatedCostPaisa)}</td>
                    <td className="py-2.5 pr-3 text-right font-bold">{row.foodCostPct}%</td>
                    <td className="py-2.5 pr-3 text-right text-emerald-700 font-semibold">{row.grossMarginPct}%</td>
                    <td className="py-2.5 pr-3 text-right">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          row.status === 'EROSION_CRITICAL'
                            ? 'bg-rose-100 text-rose-800'
                            : row.status === 'MARGIN_WARNING'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {row.status}
                      </span>
                    </td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setSimMenuId(row.menuItemId);
                          setSimProjectedCostPkr(String(Math.round((row.estimatedCostPaisa * 1.15) / 100)));
                          setSubTab('REPRICING_SIM');
                        }}
                        className="rounded border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Simulate Re-Price
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 3: 1-CLICK MENU RE-PRICING SIMULATOR */}
      {subTab === 'REPRICING_SIM' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
            <form onSubmit={handleSimulate} className="space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Simulate Ingredient Cost Shock &amp; Target Margin</h3>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Menu Dish</label>
                <select value={simMenuId} onChange={(e) => setSimMenuId(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs">
                  {ctx.catalog.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} (Current {formatPKR(m.pricePaisa)})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600">Projected Dish Cost (PKR)</label>
                  <input type="number" min="1" value={simProjectedCostPkr} onChange={(e) => setSimProjectedCostPkr(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" required />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600">Target Food Cost (%)</label>
                  <input type="number" min="10" max="70" value={simTargetFoodCostPct} onChange={(e) => setSimTargetFoodCostPct(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" required />
                </div>
              </div>
              <button type="submit" disabled={busy} className="w-full rounded-lg bg-slate-900 py-2 text-xs font-semibold text-white hover:bg-slate-800">
                Calculate Recommended Rs-10-Rounded Price
              </button>
            </form>

            {simResult && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold text-slate-900">{simResult.menuItemName}</div>
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                    Post-Reprice Margin: {simResult.postRepriceMarginPct}%
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>Current Price: <strong>{formatPKR(simResult.currentPricePaisa)}</strong></div>
                  <div>Projected Food Cost: <strong>{simResult.projectedFoodCostPct}%</strong></div>
                  <div>Recommended Price: <strong className="text-emerald-700">{formatPKR(simResult.recommendedPricePaisa)}</strong></div>
                  <div>Price Delta: <strong>{simResult.priceDeltaPaisa >= 0 ? '+' : ''}{formatPKR(simResult.priceDeltaPaisa)}</strong></div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleApplyReprice()}
                  className="w-full rounded-lg bg-emerald-600 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                >
                  1-Click Apply Live Price ({formatPKR(simResult.recommendedPricePaisa)}) to Menu
                </button>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="text-sm font-bold text-slate-900 mb-3">Live Re-Pricing Audit Trail</h3>
            {!data?.repricingLogs.length ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
                No live menu re-pricing changes applied yet.
              </div>
            ) : (
              <div className="space-y-2">
                {data.repricingLogs.map((log) => (
                  <div key={log.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                    <div className="flex items-center justify-between font-bold text-slate-900">
                      <span>{log.menuItemName}</span>
                      <span className="text-emerald-700">
                        {formatPKR(log.oldPricePaisa)} → {formatPKR(log.newPricePaisa)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {log.reason} · Applied by {log.appliedBy}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
