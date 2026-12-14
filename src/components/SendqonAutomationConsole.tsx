import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  Clock,
  Pencil,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Tag,
  Ticket,
  Trash2,
  X,
} from 'lucide-react';
import { KeyRound } from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs';
import { SendqonApiSetupPanel } from './SendqonApiSetupPanel';

interface WorkflowItem {
  id: string;
  key: string;
  category: string;
  name: string;
  description: string;
  triggerEvent: string;
  isTransactional: boolean;
  enabled: boolean;
  languageMode: 'EN' | 'UR' | 'BILINGUAL';
  templateEn: string;
  templateUr: string;
  discountType: 'NONE' | 'PERCENT' | 'FIXED_PAISA' | 'FREE_ITEM';
  discountValue: number;
  maxDiscountPaisa: number;
  minOrderPaisa: number;
  validityDays: number;
  monthlyBudgetCapPaisa: number;
  spentThisMonthPaisa: number;
  updatedAt: string;
}

interface AutomationAnalytics {
  totalWorkflows: number;
  enabledWorkflows: number;
  messagesSent: number;
  deferredQuietHours: number;
  skippedGuardrails: number;
  couponsIssued: number;
  couponsRedeemed: number;
  redemptionRatePct: number;
  incrementalRevenuePaisa: number;
  totalDiscountCostPaisa: number;
  roiMultiple: number;
  monthlyBudgetCapTotalPaisa: number;
  monthlyBudgetSpentTotalPaisa: number;
  optedOutCustomersCount: number;
}

interface CouponItem {
  id: string;
  code: string;
  workflowKey: string;
  customerPhone: string;
  discountType: string;
  discountValue: number;
  maxDiscountPaisa: number;
  minOrderPaisa: number;
  status: 'ACTIVE' | 'REDEEMED' | 'EXPIRED' | 'REVOKED';
  expiresAt: string;
  createdAt: string;
}

interface RunItem {
  id: string;
  workflowName: string;
  customerPhone: string;
  customerName?: string;
  status: string;
  guardrailReason?: string | null;
  couponCode?: string | null;
  scheduledFor?: string | null;
  createdAt: string;
}

interface OptOutItem {
  customerPhone: string;
  sourceKeyword: string;
  updatedAt: string;
}

const CATEGORY_TABS: Array<{ id: string; label: string }> = [
  { id: 'ALL', label: 'All 50 Workflows' },
  { id: 'ACQUISITION_WELCOME', label: 'Acquisition' },
  { id: 'CHURN_WINBACK', label: 'Churn Win-Back' },
  { id: 'VIP_LOYALTY', label: 'VIP & Loyalty' },
  { id: 'FEEDBACK_REPUTATION', label: 'Feedback' },
  { id: 'ORDER_LIFECYCLE', label: 'Order Lifecycle' },
  { id: 'SLOW_HOUR_TRAFFIC', label: 'Slow Hours' },
  { id: 'MENU_UPSELL_CROSS_SELL', label: 'Menu Upsell' },
  { id: 'BIRTHDAY_FESTIVAL_PAKISTAN', label: 'Festivals PK' },
  { id: 'KHATA_CORPORATE_B2B', label: 'Khata & B2B' },
  { id: 'DELIVERY_DIRECT_CONVERSION', label: 'Direct Switch' },
];

interface Props {
  ctx: SystemContextPayload;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

function fmtPkr(paisa: number): string {
  return `Rs ${Math.round((paisa || 0) / 100).toLocaleString()}`;
}

export const SendqonAutomationConsole: React.FC<Props> = ({ ctx, onNotify }) => {
  const [activeTab, setActiveTab] = useState<'API_SETUP' | 'WORKFLOWS' | 'COUPONS' | 'RUNS'>('API_SETUP');
  const [sendqonLiveReady, setSendqonLiveReady] = useState(false);
  const [sendqonLiveChannel, setSendqonLiveChannel] = useState('whatsapp');
  const [workflows, setWorkflows] = useState<WorkflowItem[]>([]);
  const [analytics, setAnalytics] = useState<AutomationAnalytics | null>(null);
  const [coupons, setCoupons] = useState<CouponItem[]>([]);
  const [runs, setRuns] = useState<RunItem[]>([]);
  const [optOuts, setOptOuts] = useState<OptOutItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const [editingWf, setEditingWf] = useState<WorkflowItem | null>(null);
  const [editSaving, setEditSaving] = useState(false);

  const [testWf, setTestWf] = useState<WorkflowItem | null>(null);
  const [testPhone, setTestPhone] = useState('03001234567');
  const [testName, setTestName] = useState('Amina Khan');
  const [testRunning, setTestRunning] = useState(false);

  const [confirmRevokeCoupon, setConfirmRevokeCoupon] = useState<CouponItem | null>(null);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [wfRes, anRes, cpRes, rnRes, sqRes] = await Promise.all([
        fetch('/api/v1/automations/workflows'),
        fetch('/api/v1/automations/analytics'),
        fetch('/api/v1/coupons'),
        fetch('/api/v1/automations/runs'),
        fetch('/api/v1/integrations/sendqon/config'),
      ]);
      if (sqRes.ok) {
        const sqData = await sqRes.json();
        setSendqonLiveReady(Boolean(sqData?.config?.enabled && sqData?.config?.apiKeyConfigured));
        setSendqonLiveChannel(sqData?.config?.channel || 'whatsapp');
      }
      if (wfRes.ok) {
        const d = await wfRes.json();
        setWorkflows(d.workflows || []);
      }
      if (anRes.ok) {
        const d = await anRes.json();
        setAnalytics(d.analytics || null);
      }
      if (cpRes.ok) {
        const d = await cpRes.json();
        setCoupons(d.coupons || []);
      }
      if (rnRes.ok) {
        const d = await rnRes.json();
        setRuns(d.runs || []);
        setOptOuts(d.optOuts || []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [ctx.tenantId]);

  const filteredWorkflows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return workflows.filter((w) => {
      if (categoryFilter !== 'ALL' && w.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        w.name.toLowerCase().includes(q) ||
        w.description.toLowerCase().includes(q) ||
        w.key.toLowerCase().includes(q)
      );
    });
  }, [workflows, categoryFilter, searchQuery]);

  const toggleWorkflow = async (wf: WorkflowItem) => {
    const res = await fetch(`/api/v1/automations/workflows/${wf.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !wf.enabled }),
    });
    const data = await res.json();
    if (!res.ok) {
      onNotify(data.message || data.error || 'Failed to update workflow.', 'error');
      return;
    }
    await loadAll();
    onNotify(`${wf.name} ${!wf.enabled ? 'enabled' : 'paused'}.`, 'success');
  };

  const saveEditWorkflow = async () => {
    if (!editingWf) return;
    setEditSaving(true);
    try {
      const res = await fetch(`/api/v1/automations/workflows/${editingWf.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: editingWf.enabled,
          languageMode: editingWf.languageMode,
          templateEn: editingWf.templateEn,
          templateUr: editingWf.templateUr,
          discountType: editingWf.discountType,
          discountValue: editingWf.discountValue,
          maxDiscountPaisa: editingWf.maxDiscountPaisa,
          minOrderPaisa: editingWf.minOrderPaisa,
          validityDays: editingWf.validityDays,
          monthlyBudgetCapPaisa: editingWf.monthlyBudgetCapPaisa,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.message || data.error || 'Validation failed — check mandatory max discount cap.', 'error');
        return;
      }
      setEditingWf(null);
      await loadAll();
      onNotify(`Saved ${editingWf.name} with profit guardrails enforced.`, 'success');
    } finally {
      setEditSaving(false);
    }
  };

  const handleTestTrigger = async () => {
    if (!testWf) return;
    setTestRunning(true);
    try {
      const res = await fetch('/api/v1/automations/test-trigger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workflowId: testWf.id,
          customerPhone: testPhone.trim(),
          customerName: testName.trim() || 'Guest',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.message || data.error || 'Test trigger failed.', 'error');
        return;
      }
      setTestWf(null);
      await loadAll();
      const run = data.run as RunItem | undefined;
      onNotify(
        run?.couponCode
          ? `Dispatched! Issued single-use coupon ${run.couponCode} (locked to ${run.customerPhone}).`
          : `Test run result: ${run?.status || 'DONE'}${run?.guardrailReason ? ` — ${run.guardrailReason}` : ''}`,
        run?.status === 'SENT' ? 'success' : 'info'
      );
    } finally {
      setTestRunning(false);
    }
  };

  const handleRevokeCoupon = async (coupon: CouponItem) => {
    const res = await fetch(`/api/v1/coupons/${coupon.id}/revoke`, { method: 'POST' });
    if (res.ok) {
      setConfirmRevokeCoupon(null);
      await loadAll();
      onNotify(`Coupon ${coupon.code} revoked.`, 'success');
    } else {
      onNotify('Failed to revoke coupon.', 'error');
    }
  };

  return (
    <div className="h-full overflow-y-auto p-6 bg-[#F8F9FB] space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-emerald-600" />
            <h2 className="text-lg font-bold text-slate-950 tracking-tight">
              Sendqon Growth Automation &amp; Dynamic Coupon Engine
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            50 owner-controlled WhatsApp/SMS workflows across 10 categories with 6 automatic profit-protection guardrails &amp; phone-locked single-use coupons.
          </p>
        </div>
        <div className="flex items-center gap-2 self-start">
          <button
            type="button"
            onClick={() => setActiveTab('API_SETUP')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-lg border cursor-pointer ${
              sendqonLiveReady
                ? 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                : 'bg-amber-50 border-amber-300 text-amber-800 hover:bg-amber-100'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            {sendqonLiveReady ? `Sendqon Live (${sendqonLiveChannel.toUpperCase()})` : 'Connect Sendqon API Key'}
          </button>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* 6 Mandatory Guardrails Status Banner */}
      <div className="bg-slate-950 text-white rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 font-bold text-[#C8F546]">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>6 Profit-Protection Guardrails Active</span>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-300">
          <span>1. No Double Discounting</span>
          <span>2. Monthly Budget Caps</span>
          <span>3. Mandatory Max Discount Cap</span>
          <span>4. 7-Day Promo Cooldown</span>
          <span>5. Quiet Hours 11PM–10AM PKT</span>
          <span>6. STOP Opt-Out Compliance ({analytics?.optedOutCustomersCount ?? 0})</span>
        </div>
      </div>

      {/* ROI Analytics KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Active Workflows</div>
          <div className="text-xl font-bold text-slate-950 mt-1 tabular-nums">
            {analytics?.enabledWorkflows ?? 0} / {analytics?.totalWorkflows ?? 50}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">{analytics?.messagesSent ?? 0} dispatches sent</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Dynamic Coupons</div>
          <div className="text-xl font-bold text-slate-950 mt-1 tabular-nums">
            {analytics?.couponsRedeemed ?? 0} / {analytics?.couponsIssued ?? 0}
          </div>
          <div className="text-[11px] text-emerald-700 font-semibold mt-0.5 tabular-nums">
            {analytics?.redemptionRatePct ?? 0}% redeemed
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Incremental Revenue</div>
          <div className="text-xl font-bold text-slate-950 mt-1 tabular-nums">
            {fmtPkr(analytics?.incrementalRevenuePaisa ?? 0)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
            Discount Cost: {fmtPkr(analytics?.totalDiscountCostPaisa ?? 0)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Campaign ROI</div>
          <div className="text-xl font-bold text-emerald-700 mt-1 tabular-nums">
            {(analytics?.roiMultiple ?? 0).toFixed(1)}x
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Revenue / discount spent</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Guardrails Blocked</div>
          <div className="text-xl font-bold text-slate-950 mt-1 tabular-nums">
            {(analytics?.skippedGuardrails ?? 0) + (analytics?.deferredQuietHours ?? 0)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {analytics?.deferredQuietHours ?? 0} deferred (quiet hrs)
          </div>
        </div>
      </div>

      {/* Top View Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        {[
          { id: 'API_SETUP' as const, label: 'Sendqon API Key & Live Setup', icon: KeyRound },
          { id: 'WORKFLOWS' as const, label: `50 Workflows (${workflows.length})`, icon: Sparkles },
          { id: 'COUPONS' as const, label: `Dynamic Coupons (${coupons.length})`, icon: Ticket },
          { id: 'RUNS' as const, label: `Audit Runs & Opt-Outs (${runs.length})`, icon: BarChart3 },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border cursor-pointer ${
                activeTab === t.id
                  ? 'bg-slate-950 text-white border-slate-950'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 0: SENDQON LIVE API KEY & CONNECTION SETUP */}
      {activeTab === 'API_SETUP' && (
        <SendqonApiSetupPanel
          tenantId={ctx.tenantId}
          onNotify={onNotify}
          onStatusChanged={(ready, ch) => {
            setSendqonLiveReady(ready);
            setSendqonLiveChannel(ch);
          }}
        />
      )}

      {/* TAB 1: 50 WORKFLOWS */}
      {activeTab === 'WORKFLOWS' && (
        <div className="space-y-4">
          <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {CATEGORY_TABS.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategoryFilter(cat.id)}
                  className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-md border whitespace-nowrap cursor-pointer ${
                    categoryFilter === cat.id
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>
            <div className="relative min-w-[220px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search 50 workflows..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            {filteredWorkflows.map((wf) => (
              <div
                key={wf.id}
                className={`bg-white border rounded-xl p-4 flex flex-col justify-between gap-3 ${
                  wf.enabled ? 'border-emerald-300' : 'border-slate-200'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-1.5 flex-wrap mb-1">
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold uppercase tracking-wider">
                          {wf.category.replace(/_/g, ' ')}
                        </span>
                        {wf.isTransactional && (
                          <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-bold uppercase">
                            Transactional
                          </span>
                        )}
                        <span className="px-1.5 py-0.5 rounded bg-slate-50 text-slate-500 border border-slate-200 text-[10px] font-mono">
                          {wf.languageMode}
                        </span>
                      </div>
                      <h3 className="text-sm font-bold text-slate-950">{wf.name}</h3>
                      <p className="text-xs text-slate-500 mt-0.5">{wf.description}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void toggleWorkflow(wf)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold uppercase shrink-0 cursor-pointer border ${
                        wf.enabled
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                          : 'bg-slate-100 text-slate-600 border-slate-300 hover:bg-slate-200'
                      }`}
                    >
                      {wf.enabled ? 'Active' : 'Paused'}
                    </button>
                  </div>

                  {wf.discountType !== 'NONE' && (
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 font-mono tabular-nums">
                      <Tag className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>
                        {wf.discountType === 'PERCENT'
                          ? `${wf.discountValue}% OFF`
                          : `${fmtPkr(wf.discountValue)} OFF`}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span>Max Cap: {fmtPkr(wf.maxDiscountPaisa)}</span>
                      <span className="text-slate-400">·</span>
                      <span>Min Order: {fmtPkr(wf.minOrderPaisa)}</span>
                      <span className="text-slate-400">·</span>
                      <span>
                        Budget: {fmtPkr(wf.spentThisMonthPaisa)} / {fmtPkr(wf.monthlyBudgetCapPaisa)}
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setTestWf(wf)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Play className="w-3 h-3" />
                    Test Trigger
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingWf({ ...wf })}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-slate-950 text-white hover:bg-slate-800 cursor-pointer"
                  >
                    <Pencil className="w-3 h-3" />
                    Customize
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 2: DYNAMIC COUPONS */}
      {activeTab === 'COUPONS' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {coupons.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No dynamic single-use coupons issued yet. Use <strong>Test Trigger</strong> on any discount workflow to generate a phone-locked <span className="font-mono">REK-XXXX-XXXX</span> code.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5">Code</th>
                    <th className="px-4 py-2.5">Locked Phone</th>
                    <th className="px-4 py-2.5">Workflow</th>
                    <th className="px-4 py-2.5">Offer &amp; Max Cap</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Expires</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {coupons.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-mono font-bold text-slate-950">{c.code}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-700">{c.customerPhone}</td>
                      <td className="px-4 py-2.5 text-slate-600">{c.workflowKey}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-800">
                        {c.discountType === 'PERCENT' ? `${c.discountValue}%` : fmtPkr(c.discountValue)} (cap{' '}
                        {fmtPkr(c.maxDiscountPaisa)})
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            c.status === 'ACTIVE'
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : c.status === 'REDEEMED'
                                ? 'bg-blue-50 text-blue-800 border border-blue-200'
                                : 'bg-slate-100 text-slate-600 border border-slate-200'
                          }`}
                        >
                          {c.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-500 tabular-nums">
                        {new Date(c.expiresAt).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {c.status === 'ACTIVE' && (
                          <button
                            type="button"
                            onClick={() => setConfirmRevokeCoupon(c)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            Revoke
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: AUDIT RUNS & OPT-OUTS */}
      {activeTab === 'RUNS' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase tracking-wider text-slate-800">
              Automation Execution &amp; Guardrail Audit Log ({runs.length})
            </div>
            {runs.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">No workflow executions logged yet.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2">Workflow</th>
                      <th className="px-4 py-2">Phone</th>
                      <th className="px-4 py-2">Status</th>
                      <th className="px-4 py-2">Coupon / Guardrail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {runs.slice(0, 30).map((r) => (
                      <tr key={r.id}>
                        <td className="px-4 py-2 font-semibold text-slate-900">{r.workflowName}</td>
                        <td className="px-4 py-2 font-mono text-slate-600">{r.customerPhone}</td>
                        <td className="px-4 py-2">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                              r.status === 'SENT'
                                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                : r.status === 'DEFERRED_QUIET_HOURS'
                                  ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                  : 'bg-rose-50 text-rose-800 border border-rose-200'
                            }`}
                          >
                            {r.status === 'SENT' ? (
                              <CheckCircle2 className="w-3 h-3" />
                            ) : r.status === 'DEFERRED_QUIET_HOURS' ? (
                              <Clock className="w-3 h-3" />
                            ) : (
                              <ShieldAlert className="w-3 h-3" />
                            )}
                            {r.status}
                          </span>
                        </td>
                        <td className="px-4 py-2 text-[11px] text-slate-600">
                          {r.couponCode ? (
                            <span className="font-mono font-bold text-slate-900">{r.couponCode}</span>
                          ) : (
                            r.guardrailReason || '—'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase tracking-wider text-slate-800">
              STOP Opt-Out Registry ({optOuts.length})
            </div>
            {optOuts.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No customers have replied STOP / بند yet. Opted-out numbers are strictly blocked from all marketing campaigns.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 text-xs">
                {optOuts.map((o) => (
                  <li key={o.customerPhone} className="px-4 py-2.5 flex items-center justify-between">
                    <span className="font-mono font-semibold text-slate-900">{o.customerPhone}</span>
                    <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 font-bold text-[10px]">
                      {o.sourceKeyword}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Customize Workflow Modal */}
      {editingWf && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-xl max-h-[90vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-950">{editingWf.name}</h3>
                <p className="text-[11px] font-mono text-slate-500">{editingWf.key}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingWf(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Language Mode</label>
                <select
                  value={editingWf.languageMode}
                  onChange={(e) =>
                    setEditingWf({ ...editingWf, languageMode: e.target.value as 'EN' | 'UR' | 'BILINGUAL' })
                  }
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="BILINGUAL">Bilingual (English + Urdu)</option>
                  <option value="EN">English Only</option>
                  <option value="UR">Urdu Only</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Discount Type</label>
                <select
                  value={editingWf.discountType}
                  onChange={(e) =>
                    setEditingWf({
                      ...editingWf,
                      discountType: e.target.value as WorkflowItem['discountType'],
                    })
                  }
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="NONE">No Discount (Message Only)</option>
                  <option value="PERCENT">Percentage Off (%)</option>
                  <option value="FIXED_PAISA">Fixed PKR Off</option>
                </select>
              </div>

              {editingWf.discountType !== 'NONE' && (
                <>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {editingWf.discountType === 'PERCENT' ? 'Discount %' : 'Fixed Discount (PKR)'}
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={
                        editingWf.discountType === 'PERCENT'
                          ? editingWf.discountValue
                          : Math.round(editingWf.discountValue / 100)
                      }
                      onChange={(e) => {
                        const v = Math.max(1, Number(e.target.value) || 0);
                        setEditingWf({
                          ...editingWf,
                          discountValue: editingWf.discountType === 'PERCENT' ? Math.min(50, v) : v * 100,
                        });
                      }}
                      className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Mandatory Max Discount Cap (PKR) *
                    </label>
                    <input
                      type="number"
                      min={10}
                      value={Math.round(editingWf.maxDiscountPaisa / 100)}
                      onChange={(e) =>
                        setEditingWf({
                          ...editingWf,
                          maxDiscountPaisa: Math.max(0, Number(e.target.value) || 0) * 100,
                        })
                      }
                      className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Min Order Value (PKR)</label>
                    <input
                      type="number"
                      min={0}
                      value={Math.round(editingWf.minOrderPaisa / 100)}
                      onChange={(e) =>
                        setEditingWf({
                          ...editingWf,
                          minOrderPaisa: Math.max(0, Number(e.target.value) || 0) * 100,
                        })
                      }
                      className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Monthly Budget Cap (PKR)</label>
                    <input
                      type="number"
                      min={0}
                      value={Math.round(editingWf.monthlyBudgetCapPaisa / 100)}
                      onChange={(e) =>
                        setEditingWf({
                          ...editingWf,
                          monthlyBudgetCapPaisa: Math.max(0, Number(e.target.value) || 0) * 100,
                        })
                      }
                      className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono tabular-nums"
                    />
                  </div>
                </>
              )}
            </div>

            <div className="space-y-2 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">English Template</label>
                <textarea
                  rows={2}
                  value={editingWf.templateEn}
                  onChange={(e) => setEditingWf({ ...editingWf, templateEn: e.target.value })}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Urdu Template</label>
                <textarea
                  rows={2}
                  dir="rtl"
                  value={editingWf.templateUr}
                  onChange={(e) => setEditingWf({ ...editingWf, templateUr: e.target.value })}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setEditingWf(null)}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={editSaving}
                onClick={() => void saveEditWorkflow()}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-950 text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                {editSaving ? 'Saving...' : 'Save Workflow'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Test Trigger Modal */}
      {testWf && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-bold text-slate-950">Test Trigger: {testWf.name}</h3>
              <button type="button" onClick={() => setTestWf(null)} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Test Customer Phone (PK)</label>
                <input
                  type="text"
                  value={testPhone}
                  onChange={(e) => setTestPhone(e.target.value)}
                  placeholder="03001234567"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Test Guest Name</label>
                <input
                  type="text"
                  value={testName}
                  onChange={(e) => setTestName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <p className="text-[11px] text-slate-500">
                Runs all 6 profit guardrails live (Opt-Out, 7-day Cooldown, PKT Quiet Hours, Monthly Budget Cap) and issues a real phone-locked single-use coupon if eligible.
              </p>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setTestWf(null)}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={testRunning || !testPhone.trim()}
                onClick={() => void handleTestTrigger()}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-950 text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                {testRunning ? 'Triggering...' : 'Run Trigger'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Coupon Revoke Modal */}
      {confirmRevokeCoupon && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-sm p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-950">Revoke Coupon {confirmRevokeCoupon.code}?</h3>
            <p className="text-xs text-slate-600">
              This will immediately invalidate single-use code <span className="font-mono font-bold">{confirmRevokeCoupon.code}</span> locked to{' '}
              <span className="font-mono">{confirmRevokeCoupon.customerPhone}</span>. This action cannot be undone.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmRevokeCoupon(null)}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleRevokeCoupon(confirmRevokeCoupon)}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700 cursor-pointer"
              >
                Confirm Revoke
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
