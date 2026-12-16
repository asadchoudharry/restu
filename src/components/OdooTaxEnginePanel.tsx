import React, { useEffect, useState } from 'react';
import {
  Calculator,
  Plus,
  Receipt,
  RefreshCw,
  Scale,
  ShoppingBag,
  ShoppingCart,
  Trash2,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';

interface OdooTaxRule {
  id: string;
  code: string;
  name: string;
  scope: 'SALES' | 'PURCHASE' | 'BOTH';
  computation: 'PERCENTAGE' | 'FIXED_PAISA';
  rateBps: number;
  fixedAmountPaisa?: number;
  priceIncluded: boolean;
  channels: string[];
  paymentModes: string[];
  glAccountCode: string;
  active: boolean;
  description?: string;
}

interface OdooTaxSummary {
  outputSalesBasePaisa: number;
  outputSalesTaxPaisa: number;
  inputPurchaseBasePaisa: number;
  inputPurchaseTaxPaisa: number;
  netTaxPayablePaisa: number;
}

interface OdooTaxLedgerRow {
  id: string;
  date: string;
  direction: 'SALES_OUTPUT' | 'PURCHASE_INPUT';
  taxRuleCode: string;
  taxRuleName: string;
  refId: string;
  partyName: string;
  taxableBasePaisa: number;
  taxAmountPaisa: number;
  grossTotalPaisa: number;
  glAccountCode: string;
}

interface Props {
  tenantId: string;
  isReadOnly?: boolean;
  onRefresh: (next: SystemContextPayload) => void;
  notify: (msg: string) => void;
}

export const OdooTaxEnginePanel: React.FC<Props> = ({ tenantId, isReadOnly, onRefresh, notify }) => {
  const [scopeTab, setScopeTab] = useState<'SALES' | 'PURCHASE' | 'LEDGER'>('SALES');
  const [rules, setRules] = useState<OdooTaxRule[]>([]);
  const [summary, setSummary] = useState<OdooTaxSummary | null>(null);
  const [ledger, setLedger] = useState<OdooTaxLedgerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [appliedRuleCode, setAppliedRuleCode] = useState<string>('');

  // Add / Edit Rule Form
  const [showAddForm, setShowAddForm] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [scope, setScope] = useState<'SALES' | 'PURCHASE' | 'BOTH'>('SALES');
  const [ratePct, setRatePct] = useState('16');
  const [priceIncluded, setPriceIncluded] = useState(false);
  const [glAccountCode, setGlAccountCode] = useState('2100');
  const [description, setDescription] = useState('');
  const [savingRule, setSavingRule] = useState(false);

  // Live Simulator
  const [simRuleId, setSimRuleId] = useState('');
  const [simAmountPkr, setSimAmountPkr] = useState('5000');
  const [simResult, setSimResult] = useState<{
    taxableBasePaisa: number;
    taxAmountPaisa: number;
    grossTotalPaisa: number;
    rule: OdooTaxRule;
  } | null>(null);

  // Record Purchase Input Tax
  const [pRuleId, setPRuleId] = useState('');
  const [pSupplier, setPSupplier] = useState('');
  const [pInvoiceRef, setPInvoiceRef] = useState('');
  const [pAmountPkr, setPAmountPkr] = useState('');
  const [pPaidByCash, setPPaidByCash] = useState(false);
  const [recordingPurchase, setRecordingPurchase] = useState(false);

  const loadTaxEngine = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/v1/tax-engine/rules');
      if (res.ok) {
        const data = await res.json();
        const loadedRules: OdooTaxRule[] = data.rules || [];
        setRules(loadedRules);
        setSummary(data.summary || null);
        setLedger(data.recentLedger || []);
        setAppliedRuleCode(data.taxConfig?.appliedRuleCode || '');
        if (!simRuleId && loadedRules[0]) setSimRuleId(loadedRules[0].id);
        const firstBuy = loadedRules.find((r) => r.scope === 'PURCHASE' || r.scope === 'BOTH');
        if (!pRuleId && firstBuy) setPRuleId(firstBuy.id);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTaxEngine();
  }, [tenantId]);

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnly) return;
    setSavingRule(true);
    try {
      const res = await fetch('/api/v1/tax-engine/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          name,
          scope,
          computation: 'PERCENTAGE',
          ratePct: Number(ratePct),
          priceIncluded,
          glAccountCode,
          description,
          active: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.message || data.error || 'Could not save tax rule.');
        return;
      }
      setCode('');
      setName('');
      setDescription('');
      setShowAddForm(false);
      if (data.context) onRefresh(data.context);
      notify(scope === 'PURCHASE' ? `Saved ${scope} tax rule (${data.rule?.code}).` : `Saved & applied ${data.rule?.code} to Business Settings and POS.`);
      await loadTaxEngine();
    } finally {
      setSavingRule(false);
    }
  };

  const handleApplyRule = async (rule: OdooTaxRule) => {
    if (isReadOnly) return;
    const res = await fetch(`/api/v1/tax-engine/rules/${encodeURIComponent(rule.id)}/apply`, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify(data.message || data.error || 'Could not apply tax rule.');
      return;
    }
    if (data.context) onRefresh(data.context);
    notify(`Applied ${rule.code} (${rule.name}) to Business Settings and POS.`);
    await loadTaxEngine();
  };

  const handleToggleRule = async (rule: OdooTaxRule) => {
    if (isReadOnly) return;
    const res = await fetch('/api/v1/tax-engine/rules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...rule, active: !rule.active }),
    });
    if (res.ok) {
      notify(`${rule.code} ${!rule.active ? 'activated' : 'disabled'}.`);
      await loadTaxEngine();
    }
  };

  const handleDeleteRule = async (id: string) => {
    if (isReadOnly) return;
    const res = await fetch(`/api/v1/tax-engine/rules/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.ok) {
      notify('Tax rule removed.');
      await loadTaxEngine();
    }
  };

  const handleSimulate = async () => {
    if (!simRuleId) return;
    const res = await fetch('/api/v1/tax-engine/simulate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ruleId: simRuleId, amountPkr: Number(simAmountPkr || 0) }),
    });
    if (res.ok) {
      const data = await res.json();
      setSimResult(data);
    }
  };

  const handleRecordPurchaseTax = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnly) return;
    setRecordingPurchase(true);
    try {
      const res = await fetch('/api/v1/tax-engine/record-purchase-tax', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ruleId: pRuleId,
          supplierName: pSupplier,
          invoiceRef: pInvoiceRef,
          amountPkr: Number(pAmountPkr || 0),
          paidByCash: pPaidByCash,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.message || data.error || 'Could not record purchase input tax.');
        return;
      }
      setPSupplier('');
      setPInvoiceRef('');
      setPAmountPkr('');
      if (data.context) onRefresh(data.context);
      notify('Purchase Input Tax recorded & balanced double-entry GL posted.');
      await loadTaxEngine();
    } finally {
      setRecordingPurchase(false);
    }
  };

  const salesRules = rules.filter((r) => r.scope === 'SALES' || r.scope === 'BOTH');
  const purchaseRules = rules.filter((r) => r.scope === 'PURCHASE' || r.scope === 'BOTH');
  const visibleRules = scopeTab === 'SALES' ? salesRules : purchaseRules;

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Scale className="w-5 h-5 text-emerald-700" />
            <span>Odoo-Style Buy &amp; Sell Tax Engine (Output vs Input GST)</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure separate Sales Taxes (Output GL 2100) and Purchase Taxes (Input GST GL 1150 / Vendor WHT GL 2110), inclusive or exclusive pricing, with automatic Net Tax Payable calculation.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {!isReadOnly && (
            <button
              type="button"
              onClick={() => {
                setScope(scopeTab === 'PURCHASE' ? 'PURCHASE' : 'SALES');
                setGlAccountCode(scopeTab === 'PURCHASE' ? '1150' : '2100');
                setShowAddForm((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Buy/Sell Tax Rule</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadTaxEngine()}
            className="p-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Live Output vs Input Net Tax KPI Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Sales Output Tax (GL 2100)</div>
          <div className="text-xl font-extrabold text-slate-950 font-mono-tabular mt-1">
            {formatPKR(summary?.outputSalesTaxPaisa ?? 0)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Taxable Sales Base: {formatPKR(summary?.outputSalesBasePaisa ?? 0)}
          </div>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4">
          <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">Purchase Input Tax Credit (GL 1150)</div>
          <div className="text-xl font-extrabold text-emerald-900 font-mono-tabular mt-1">
            {formatPKR(summary?.inputPurchaseTaxPaisa ?? 0)}
          </div>
          <div className="text-[11px] text-emerald-700 mt-0.5">
            Taxable Purchases Base: {formatPKR(summary?.inputPurchaseBasePaisa ?? 0)}
          </div>
        </div>
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-4">
          <div className="text-[11px] font-bold uppercase tracking-wider text-indigo-700">Net Tax Payable (Output − Input)</div>
          <div className="text-xl font-extrabold text-indigo-950 font-mono-tabular mt-1">
            {formatPKR(summary?.netTaxPayablePaisa ?? 0)}
          </div>
          <div className="text-[11px] text-indigo-700 mt-0.5">
            {(summary?.netTaxPayablePaisa ?? 0) >= 0 ? 'Payable to PRA / FBR' : 'Carry-Forward Input Tax Credit'}
          </div>
        </div>
      </div>

      {/* Add Tax Rule Form */}
      {showAddForm && !isReadOnly && (
        <form onSubmit={handleSaveRule} className="rounded-xl border border-slate-300 bg-slate-50 p-4 space-y-3">
          <div className="text-xs font-bold text-slate-900">Create New Odoo-Style Tax Rule</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Tax Code</label>
              <input
                required
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="e.g. FBR-BUY-18 or SRB-SELL-13"
                className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Rule Name</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Purchase GST 18% Beverages"
                className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Tax Scope (Buy / Sell)</label>
              <select
                value={scope}
                onChange={(e) => {
                  const s = e.target.value as 'SALES' | 'PURCHASE' | 'BOTH';
                  setScope(s);
                  setGlAccountCode(s === 'PURCHASE' ? '1150' : '2100');
                }}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs"
              >
                <option value="SALES">Sales Tax (Sell / POS Output)</option>
                <option value="PURCHASE">Purchase Tax (Buy / Supplier Input)</option>
                <option value="BOTH">Both (Sales &amp; Purchase)</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Tax Rate (%)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                max="50"
                required
                value={ratePct}
                onChange={(e) => setRatePct(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">GL Account Code</label>
              <input
                required
                value={glAccountCode}
                onChange={(e) => setGlAccountCode(e.target.value)}
                placeholder="2100 (Output) / 1150 (Input)"
                className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs font-mono"
              />
            </div>
            <div className="flex items-end pb-1">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={priceIncluded}
                  onChange={(e) => setPriceIncluded(e.target.checked)}
                  className="w-4 h-4 accent-emerald-600"
                />
                <span>Included in Price (Tax-Inclusive)</span>
              </label>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingRule}
              className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
            >
              {savingRule ? 'Saving...' : 'Save Tax Rule'}
            </button>
          </div>
        </form>
      )}

      {/* Scope Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        {[
          { id: 'SALES' as const, label: `Sales Taxes / Sell (${salesRules.length})`, icon: ShoppingBag },
          { id: 'PURCHASE' as const, label: `Purchase Taxes / Buy (${purchaseRules.length})`, icon: ShoppingCart },
          { id: 'LEDGER' as const, label: `Live Tax Return Ledger (${ledger.length})`, icon: Receipt },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setScopeTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                scopeTab === t.id
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Rules Table or Ledger */}
      {scopeTab !== 'LEDGER' ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                <th className="py-2 pr-3">Code</th>
                <th className="py-2 pr-3">Tax Name</th>
                <th className="py-2 pr-3">Rate</th>
                <th className="py-2 pr-3">Mode</th>
                <th className="py-2 pr-3">GL Acct</th>
                <th className="py-2 pr-3">Status</th>
                {!isReadOnly && <th className="py-2 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleRules.map((rule) => (
                <tr key={rule.id} className="hover:bg-slate-50">
                  <td className="py-2.5 pr-3 font-mono font-bold text-slate-900">{rule.code}</td>
                  <td className="py-2.5 pr-3">
                    <div className="font-semibold text-slate-900">{rule.name}</div>
                    {rule.description && <div className="text-[11px] text-slate-500">{rule.description}</div>}
                  </td>
                  <td className="py-2.5 pr-3 font-mono font-bold text-emerald-700">
                    {(rule.rateBps / 100).toFixed(2)}%
                  </td>
                  <td className="py-2.5 pr-3">
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      rule.priceIncluded ? 'bg-amber-100 text-amber-800' : 'bg-sky-100 text-sky-800'
                    }`}>
                      {rule.priceIncluded ? 'Inclusive' : 'Exclusive'}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-slate-700">{rule.glAccountCode}</td>
                  <td className="py-2.5 pr-3">
                    <button
                      type="button"
                      disabled={isReadOnly}
                      onClick={() => void handleToggleRule(rule)}
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold cursor-pointer ${
                        rule.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {rule.active ? 'ACTIVE' : 'PAUSED'}
                    </button>
                  </td>
                  {!isReadOnly && (
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => void handleDeleteRule(rule.id)}
                        className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                        title="Delete Rule"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto max-h-72 overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                <th className="py-2 pr-3">Direction</th>
                <th className="py-2 pr-3">Ref</th>
                <th className="py-2 pr-3">Party</th>
                <th className="py-2 pr-3">Tax Rule</th>
                <th className="py-2 pr-3 text-right">Base</th>
                <th className="py-2 pr-3 text-right">Tax</th>
                <th className="py-2 text-right">Gross</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ledger.map((row) => (
                <tr key={row.id}>
                  <td className="py-2 pr-3">
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      row.direction === 'SALES_OUTPUT' ? 'bg-indigo-100 text-indigo-800' : 'bg-emerald-100 text-emerald-800'
                    }`}>
                      {row.direction === 'SALES_OUTPUT' ? 'SELL OUTPUT' : 'BUY INPUT'}
                    </span>
                  </td>
                  <td className="py-2 pr-3 font-mono">{row.refId}</td>
                  <td className="py-2 pr-3">{row.partyName}</td>
                  <td className="py-2 pr-3 font-mono text-[11px]">{row.taxRuleCode}</td>
                  <td className="py-2 pr-3 text-right font-mono">{formatPKR(row.taxableBasePaisa)}</td>
                  <td className="py-2 pr-3 text-right font-mono font-bold">{formatPKR(row.taxAmountPaisa)}</td>
                  <td className="py-2 text-right font-mono">{formatPKR(row.grossTotalPaisa)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Bottom 2-Column Utility: Live Tax Simulator + Record Purchase Input Tax */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
          <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
            <Calculator className="w-4 h-4 text-emerald-600" />
            <span>Live Buy / Sell Tax Simulator</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <select
              value={simRuleId}
              onChange={(e) => setSimRuleId(e.target.value)}
              className="flex-1 min-w-[160px] h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
            >
              {rules.map((r) => (
                <option key={r.id} value={r.id}>
                  [{r.scope}] {r.code} ({(r.rateBps / 100).toFixed(1)}% {r.priceIncluded ? 'Incl' : 'Excl'})
                </option>
              ))}
            </select>
            <input
              type="number"
              value={simAmountPkr}
              onChange={(e) => setSimAmountPkr(e.target.value)}
              placeholder="PKR"
              className="w-28 h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono"
            />
            <button
              type="button"
              onClick={() => void handleSimulate()}
              className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer"
            >
              Calculate
            </button>
          </div>
          {simResult && (
            <div className="grid grid-cols-3 gap-2 text-[11px] bg-white border border-slate-200 rounded-lg p-2.5 font-mono">
              <div>
                <div className="text-slate-500 font-sans">Taxable Base</div>
                <div className="font-bold text-slate-900">{formatPKR(simResult.taxableBasePaisa)}</div>
              </div>
              <div>
                <div className="text-slate-500 font-sans">Tax (GL {simResult.rule.glAccountCode})</div>
                <div className="font-bold text-emerald-700">{formatPKR(simResult.taxAmountPaisa)}</div>
              </div>
              <div>
                <div className="text-slate-500 font-sans">Gross Total</div>
                <div className="font-bold text-slate-950">{formatPKR(simResult.grossTotalPaisa)}</div>
              </div>
            </div>
          )}
        </div>

        {!isReadOnly && (
          <form onSubmit={handleRecordPurchaseTax} className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
            <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
              <ShoppingCart className="w-4 h-4 text-emerald-600" />
              <span>Record Supplier Purchase Input Tax (Posts GL 1150)</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={pRuleId}
                onChange={(e) => setPRuleId(e.target.value)}
                className="col-span-2 h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
              >
                {purchaseRules.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.code} — {r.name} ({(r.rateBps / 100).toFixed(1)}%)
                  </option>
                ))}
              </select>
              <input
                required
                value={pSupplier}
                onChange={(e) => setPSupplier(e.target.value)}
                placeholder="Supplier Name"
                className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
              />
              <input
                value={pInvoiceRef}
                onChange={(e) => setPInvoiceRef(e.target.value)}
                placeholder="Bill / Invoice # (optional)"
                className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono"
              />
              <input
                required
                type="number"
                min="1"
                step="0.01"
                value={pAmountPkr}
                onChange={(e) => setPAmountPkr(e.target.value)}
                placeholder="Amount (PKR)"
                className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono"
              />
              <label className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={pPaidByCash}
                  onChange={(e) => setPPaidByCash(e.target.checked)}
                  className="accent-emerald-600"
                />
                <span>Paid Cash (else AP)</span>
              </label>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={recordingPurchase}
                className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
              >
                {recordingPurchase ? 'Posting GL...' : 'Post Purchase Input Tax'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
