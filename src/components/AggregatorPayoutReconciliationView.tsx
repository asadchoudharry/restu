import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BellRing,
  CheckCircle2,
  FileSpreadsheet,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Send,
  ShieldAlert,
  Truck,
  Upload,
  XCircle,
} from 'lucide-react';
import type {
  AggregatorPayoutBatch,
  AggregatorPlatform,
  Order,
  SystemContextPayload,
} from '../types/rektrs';
import { formatPKR } from '../utils/money';

interface AggregatorPayoutReconciliationViewProps {
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
  notify: (msg: string) => void;
}

const PLATFORM_META: Record<
  AggregatorPlatform,
  { label: string; badgeClass: string; slug: string; defaultComm: number }
> = {
  FOODPANDA: {
    label: 'Foodpanda',
    badgeClass: 'bg-[#D70F64] text-white',
    slug: 'foodpanda',
    defaultComm: 22,
  },
  YANGO_FOOD: {
    label: 'Yango Food',
    badgeClass: 'bg-[#FACC15] text-slate-950',
    slug: 'yango_food',
    defaultComm: 20,
  },
  KRAVE_MART: {
    label: 'Krave Mart',
    badgeClass: 'bg-[#7C3AED] text-white',
    slug: 'krave_mart',
    defaultComm: 18,
  },
};

export const AggregatorPayoutReconciliationView: React.FC<AggregatorPayoutReconciliationViewProps> = ({
  ctx,
  onRefresh,
  notify,
}) => {
  const [activeTab, setActiveTab] = useState<'RECONCILIATION' | 'LIVE_ORDERS' | 'MAPPINGS'>('RECONCILIATION');
  const [platform, setPlatform] = useState<AggregatorPlatform>('FOODPANDA');
  const [statementRef, setStatementRef] = useState(
    () => `FP-WK-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`
  );
  const [csvText, setCsvText] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [preview, setPreview] = useState<AggregatorPayoutBatch | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [bulkTarget, setBulkTarget] = useState<'FOODPANDA' | 'KRAVE_MART' | 'YANGO'>('FOODPANDA');
  const isDemoTenant =
    ctx.isSandbox || /\bdemo\b|sandbox/i.test(`${ctx.tenantName} ${ctx.branchName} ${ctx.tenantId}`);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const aggregatorOrders = useMemo(
    () => ctx.orders.filter((o) => Boolean(o.aggregatorMeta)),
    [ctx.orders]
  );

  const platformOrders = useMemo(
    () => aggregatorOrders.filter((o) => o.aggregatorMeta?.platform === platform),
    [aggregatorOrders, platform]
  );

  const receivableBalancePaisa = useMemo(() => {
    return aggregatorOrders
      .filter((o) => o.aggregatorMeta?.settlementStatus !== 'REVERSED')
      .reduce((s, o) => s + (o.aggregatorMeta?.aggregatorGrossPaisa || o.totalPaisa), 0);
  }, [aggregatorOrders]);

  const claimsTotalPaisa = useMemo(() => {
    return aggregatorOrders
      .filter((o) => o.aggregatorMeta?.state === 'PARTNER_COMPENSATION_CLAIM')
      .reduce((s, o) => s + (o.aggregatorMeta?.compensationClaimPaisa || 0), 0);
  }, [aggregatorOrders]);

  const runPreview = async (rawCsv: string, selectedPlatform = platform, refCode = statementRef) => {
    if (!rawCsv.trim()) {
      setErrorMsg('Upload or paste a payout CSV statement first.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/v1/aggregators/payouts/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: selectedPlatform,
          statementReference: refCode,
          csvText: rawCsv,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.message || 'Could not parse payout CSV.');
        setPreview(null);
        return;
      }
      setPreview(data.preview as AggregatorPayoutBatch);
    } finally {
      setBusy(false);
    }
  };

  const handleFileSelected = async (file: File) => {
    const text = await file.text();
    setCsvText(text);
    const derivedRef = file.name.replace(/\.csv$/i, '').toUpperCase().slice(0, 28);
    if (derivedRef) setStatementRef(derivedRef);
    await runPreview(text, platform, derivedRef || statementRef);
  };

  const buildSampleStatementFromLiveOrders = async () => {
    if (!isDemoTenant) {
      setErrorMsg('Sample statements are only available on the demo tenant — upload the platform payout CSV instead.');
      return;
    }
    const commPct = ctx.aggregators.find((a) => a.id === platform)?.commissionPct ?? PLATFORM_META[platform].defaultComm;
    const rows: string[] = [
      'aggregator_order_id,gross_pkr,commission_pkr,promo_discount_pkr,wht_pkr,net_payout_pkr',
    ];

    if (platformOrders.length > 0) {
      platformOrders.forEach((ord, idx) => {
        const meta = ord.aggregatorMeta!;
        const grossPkr = meta.aggregatorGrossPaisa / 100;
        // Intentionally overcharge commission by 3% on 2nd order so user sees live discrepancy audit
        const effectiveCommPct = idx === 1 ? commPct + 3 : commPct;
        const commPkr = Number(((grossPkr * effectiveCommPct) / 100).toFixed(2));
        const promoPkr = idx === 0 ? 150 : 0;
        const whtPkr = Number(((grossPkr * 2) / 100).toFixed(2));
        const netPkr =
          meta.state === 'PARTNER_COMPENSATION_CLAIM'
            ? 0 // Show unpaid compensation claim discrepancy
            : Number(Math.max(0, grossPkr - commPkr - promoPkr - whtPkr).toFixed(2));
        rows.push(`${meta.aggregatorOrderId},${grossPkr},${commPkr},${promoPkr},${whtPkr},${netPkr}`);
      });
    } else {
      // Fallback realistic rows if no webhook orders have been dispatched yet
      const prefix = platform === 'FOODPANDA' ? 'FP' : platform === 'YANGO_FOOD' ? 'YF' : 'KM';
      rows.push(`${prefix}-8842,3200,704,150,64,2282`);
      rows.push(`${prefix}-8849,2450,612.5,0,49,1788.5`);
      rows.push(`${prefix}-8853,1890,415.8,100,37.8,1336.4`);
    }

    const csv = rows.join('\n');
    const nextRef = `${platform.slice(0, 2)}-WK-${Date.now().toString().slice(-5)}`;
    setCsvText(csv);
    setStatementRef(nextRef);
    await runPreview(csv, platform, nextRef);
  };

  const postBalancedJournal = async () => {
    if (!preview || !csvText.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/v1/aggregators/payouts/post-journal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: preview.platform,
          statementReference: preview.statementReference,
          csvText,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.message || 'Failed posting balanced payout journal.');
        return;
      }
      if (data.context) onRefresh(data.context);
      setPreview(data.batch);
      notify(`Posted balanced journal ${data.journal?.ref || preview.statementReference} to Ledger Account 1205.`);
    } finally {
      setBusy(false);
    }
  };

  const dispatchWebhookOrder = async (targetPlatform: AggregatorPlatform) => {
    if (!isDemoTenant) {
      setErrorMsg('Dispatch simulator is only available on the demo tenant — real aggregator orders arrive via webhook.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const codeSuffix = Math.floor(1000 + Math.random() * 8999);
      const prefix = targetPlatform === 'FOODPANDA' ? 'FP' : targetPlatform === 'YANGO_FOOD' ? 'YF' : 'KM';
      const externalCode = `${prefix}-${codeSuffix}`;
      const shortCode = `#${codeSuffix}`;
      const firstMapped = (ctx.aggregatorItemMappings || []).find(
        (m) => m.platform === targetPlatform && m.isAvailable
      );
      const pickupEta = new Date(Date.now() + 14 * 60000).toISOString();

      const res = await fetch(`/api/v1/webhooks/aggregators/${PLATFORM_META[targetPlatform].slug}/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: externalCode,
          shortCode,
          expeditionType: 'delivery',
          delivery: {
            riderPickupTime: pickupEta,
            address: { street: 'Sample delivery address', city: '' },
          },
          customer: { firstName: 'Hamza', lastName: 'Tariq' },
          products: [
            {
              remoteCode: firstMapped?.externalSku || ctx.catalog[0]?.id,
              name: firstMapped?.externalName || ctx.catalog[0]?.name || 'Zinger Burger',
              quantity: 2,
              unitPricePaisa: firstMapped?.aggregatorGrossPricePaisa,
              selectedToppings: [{ remoteCode: 'TOP-CHEESE', name: 'Extra Cheddar Slice', pricePaisa: 12000 }],
            },
          ],
          callbackUrls: {
            orderAcceptedUrl: '',
            orderRejectedUrl: '',
            orderPreparedUrl: '',
            orderPreparationTimeAdjustmentUrl: '',
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.message || 'Webhook dispatch failed.');
        return;
      }
      if (data.context) onRefresh(data.context);
      if (data.accepted === false) {
        notify(`${PLATFORM_META[targetPlatform].label} order ${externalCode} auto-rejected (${data.rejectReason}).`);
      } else {
        notify(
          `Dispatched ${PLATFORM_META[targetPlatform].label} ${shortCode} -> External Rider Bypass · Settled to Acct 1205 (Rs 0 Till Cash) & Fired to KDS.`
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const triggerOrderStatusWebhook = async (
    order: Order,
    statusEvent: 'COURIER_ARRIVED_AT_VENDOR' | 'SHOW_RIDER_WAITING_WARNING' | 'ORDER_PICKED_UP' | 'ORDER_CANCELLED',
    forceAfterCook = false
  ) => {
    if (!order.aggregatorMeta) return;
    setBusy(true);
    try {
      const slug = PLATFORM_META[order.aggregatorMeta.platform].slug;
      const res = await fetch(`/api/v1/webhooks/aggregators/${slug}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aggregatorOrderId: order.aggregatorMeta.aggregatorOrderId,
          status: statusEvent,
          forceAfterCook,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.message || 'Status webhook failed.');
        return;
      }
      if (data.context) onRefresh(data.context);
      notify(`${order.aggregatorMeta.shortPickupCode}: Processed ${statusEvent} (${data.state}).`);
    } finally {
      setBusy(false);
    }
  };

  const effectiveCommPct =
    preview && preview.grossSalesPaisa > 0
      ? ((preview.commissionPaisa / preview.grossSalesPaisa) * 100).toFixed(1)
      : String(ctx.aggregators.find((a) => a.id === platform)?.commissionPct ?? 22);

  return (
    <div className="h-full overflow-y-auto bg-[#F8FAFC] p-6">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header Bar */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="text-xl font-bold text-slate-900">
                3rd-Party Delivery Aggregator Hub
              </h2>
              <span className="px-2 py-0.5 rounded bg-slate-900 text-white text-[11px] font-semibold">
                Acct 1205 · Zero Till Cash
              </span>
            </div>
            <p className="text-sm text-slate-500 mt-1">
              Two-way Foodpanda, Yango Food &amp; Krave Mart webhooks, external-rider bypass, KDS sync, and weekly bank payout reconciliation.
            </p>
          </div>

          {isDemoTenant && (
          <div className="flex flex-wrap items-center gap-2">
            {(['FOODPANDA', 'YANGO_FOOD', 'KRAVE_MART'] as AggregatorPlatform[]).map((p) => (
              <button
                key={p}
                type="button"
                disabled={busy}
                onClick={() => void dispatchWebhookOrder(p)}
                className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${PLATFORM_META[p].badgeClass}`}
              >
                <Send className="w-3.5 h-3.5" />
                <span>Dispatch {PLATFORM_META[p].label}</span>
              </button>
            ))}
          </div>
          )}
        </div>

        {/* Top Operational Strip */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Acct 1205 Receivable</p>
            <p className="text-2xl font-bold text-slate-900 font-mono-tabular mt-1">
              {formatPKR(receivableBalancePaisa)}
            </p>
            <p className="text-xs text-emerald-700 mt-1">Rs 0 Cash Drawer Impact · Non-Blocking Z</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Aggregator Orders</p>
            <p className="text-2xl font-bold text-slate-900 font-mono-tabular mt-1">
              {aggregatorOrders.length}
            </p>
            <p className="text-xs text-slate-500 mt-1">External Riders Bypass In-House Dispatch</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Compensation Claims</p>
            <p className="text-2xl font-bold text-amber-700 font-mono-tabular mt-1">
              {formatPKR(claimsTotalPaisa)}
            </p>
            <p className="text-xs text-slate-500 mt-1">Post-Cook Cancelled Orders Tracked</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Posted Payout Batches</p>
            <p className="text-2xl font-bold text-slate-900 font-mono-tabular mt-1">
              {(ctx.aggregatorPayoutBatches || []).length}
            </p>
            <p className="text-xs text-slate-500 mt-1">Balanced Journals Cleared to Bank 1010</p>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-2 border-b border-slate-200">
          {[
            { id: 'RECONCILIATION' as const, label: 'Payout & Commission Reconciliation' },
            { id: 'LIVE_ORDERS' as const, label: `Two-Way Orders & Rider Webhooks (${aggregatorOrders.length})` },
            { id: 'MAPPINGS' as const, label: 'SKU Markups, Store Pause & 86 Sync' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
                activeTab === tab.id
                  ? 'border-emerald-600 text-emerald-700'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {errorMsg && (
          <div className="px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm font-medium flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* ===================================================================
            TAB 1: WEEKLY / BI-WEEKLY PAYOUT CSV RECONCILIATION SCREEN
           =================================================================== */}
        {activeTab === 'RECONCILIATION' && (
          <div className="space-y-6">
            {/* Upload / Statement Configuration Card */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Platform</label>
                    <select
                      value={platform}
                      onChange={(e) => {
                        const next = e.target.value as AggregatorPlatform;
                        setPlatform(next);
                        setPreview(null);
                      }}
                      className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-900"
                    >
                      <option value="FOODPANDA">Foodpanda (Delivery Hero)</option>
                      <option value="YANGO_FOOD">Yango Food</option>
                      <option value="KRAVE_MART">Krave Mart</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Statement Reference
                    </label>
                    <input
                      type="text"
                      value={statementRef}
                      onChange={(e) => setStatementRef(e.target.value)}
                      className="h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular text-slate-900 w-56"
                      placeholder="FP-WK-2026W50"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {isDemoTenant && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void buildSampleStatementFromLiveOrders()}
                    className="h-10 px-3.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                    <span>Load Statement From Current Orders</span>
                  </button>
                  )}
                  <button
                    type="button"
                    disabled={busy || !csvText.trim()}
                    onClick={() => void runPreview(csvText)}
                    className="h-10 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Reconcile CSV</span>
                  </button>
                </div>
              </div>

              {/* CSV Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) void handleFileSelected(file);
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`border-2 border-dashed rounded-xl p-6 text-center transition-colors cursor-pointer ${
                  dragActive
                    ? 'border-emerald-500 bg-emerald-50/70'
                    : 'border-slate-300 hover:border-emerald-500 bg-slate-50/70'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleFileSelected(file);
                  }}
                />
                <Upload className="w-7 h-7 text-slate-400 mx-auto mb-2" />
                <p className="text-sm font-semibold text-slate-800">
                  Drop Foodpanda / Yango / Krave Mart weekly payout CSV here, or click to browse
                </p>
                <p className="text-xs text-slate-500 mt-1 font-mono-tabular">
                  Columns: aggregator_order_id, gross_pkr, commission_pkr, promo_discount_pkr, wht_pkr, net_payout_pkr
                </p>
              </div>

              {csvText && (
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-1">
                    CSV Payload Preview (Editable)
                  </label>
                  <textarea
                    rows={4}
                    value={csvText}
                    onChange={(e) => setCsvText(e.target.value)}
                    className="w-full p-3 rounded-lg border border-slate-200 bg-slate-50 font-mono-tabular text-xs text-slate-800 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              )}
            </div>

            {/* Summary KPI Cards + Discrepancy Table + Balanced Journal Poster */}
            {preview && (
              <>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <div className="bg-white border border-slate-200 rounded-xl p-4">
                    <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                      Gross Aggregator Sales
                    </p>
                    <p className="text-2xl font-bold text-slate-900 font-mono-tabular mt-1">
                      {formatPKR(preview.grossSalesPaisa)}
                    </p>
                    <p className="text-xs text-slate-500 mt-1">Cr 1205 Receivable Clearing</p>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl p-4">
                    <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                      Commission ({effectiveCommPct}%)
                    </p>
                    <p className="text-2xl font-bold text-red-700 font-mono-tabular mt-1">
                      -{formatPKR(preview.commissionPaisa)}
                    </p>
                    <p className="text-xs text-slate-500 mt-1">Dr 5201 Commission Expense</p>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl p-4">
                    <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                      WHT + Promo Discounts
                    </p>
                    <p className="text-2xl font-bold text-amber-700 font-mono-tabular mt-1">
                      -{formatPKR(preview.whtPaisa + preview.promoDiscountPaisa)}
                    </p>
                    <p className="text-xs text-slate-500 mt-1 font-mono-tabular">
                      WHT {formatPKR(preview.whtPaisa)} · Promo {formatPKR(preview.promoDiscountPaisa)}
                    </p>
                  </div>

                  <div className="bg-emerald-950 text-white border border-emerald-800 rounded-xl p-4">
                    <p className="text-xs font-semibold text-emerald-300 uppercase tracking-wider">
                      Net Bank Transfer
                    </p>
                    <p className="text-2xl font-bold font-mono-tabular mt-1">
                      {formatPKR(preview.netBankPayoutPaisa)}
                    </p>
                    <p className="text-xs text-emerald-300 mt-1">Dr 1010 Bank Account</p>
                  </div>
                </div>

                {/* Discrepancy Audit Table */}
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        Order-Level Discrepancy Audit ({preview.lines.length} Orders)
                      </h3>
                      <p className="text-xs text-slate-500">
                        {preview.discrepancyCount === 0
                          ? 'All statement rows match POS Account 1205 records within tolerance.'
                          : `${preview.discrepancyCount} discrepancy row(s) flagged totaling ${formatPKR(preview.discrepancyTotalPaisa)}.`}
                      </p>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded text-xs font-bold ${
                        preview.discrepancyCount > 0
                          ? 'bg-red-50 text-red-700 border border-red-200'
                          : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      }`}
                    >
                      {preview.discrepancyCount > 0
                        ? `${preview.discrepancyCount} Mismatches Flagged`
                        : '100% Reconciled'}
                    </span>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="text-left px-4 py-2.5 font-semibold">Aggregator Order ID</th>
                          <th className="text-right px-3 py-2.5 font-semibold">CSV Gross</th>
                          <th className="text-right px-3 py-2.5 font-semibold">POS Gross</th>
                          <th className="text-right px-3 py-2.5 font-semibold">Commission</th>
                          <th className="text-right px-3 py-2.5 font-semibold">Promo</th>
                          <th className="text-right px-3 py-2.5 font-semibold">WHT</th>
                          <th className="text-right px-3 py-2.5 font-semibold">Net Payout</th>
                          <th className="text-left px-4 py-2.5 font-semibold">Audit Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono-tabular">
                        {preview.lines.map((line) => {
                          const isMismatch = line.discrepancyCode !== 'MATCHED';
                          return (
                            <tr
                              key={line.id}
                              className={isMismatch ? 'bg-red-50/60' : 'hover:bg-slate-50'}
                            >
                              <td className="px-4 py-2.5 font-bold text-slate-900">
                                {line.aggregatorOrderId}
                              </td>
                              <td className="px-3 py-2.5 text-right">{formatPKR(line.csvGrossPaisa)}</td>
                              <td className="px-3 py-2.5 text-right text-slate-600">
                                {formatPKR(line.posGrossPaisa)}
                              </td>
                              <td className="px-3 py-2.5 text-right text-red-700">
                                {formatPKR(line.commissionPaisa)}
                              </td>
                              <td className="px-3 py-2.5 text-right text-amber-700">
                                {formatPKR(line.promoDiscountPaisa)}
                              </td>
                              <td className="px-3 py-2.5 text-right text-slate-700">
                                {formatPKR(line.whtPaisa)}
                              </td>
                              <td className="px-3 py-2.5 text-right font-bold text-emerald-700">
                                {formatPKR(line.netPayoutPaisa)}
                              </td>
                              <td className="px-4 py-2.5 font-sans">
                                <span
                                  className={`inline-block px-2 py-0.5 rounded text-[11px] font-bold ${
                                    line.discrepancyCode === 'MATCHED'
                                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                      : line.discrepancyCode === 'LATE_CANCEL_CLAIM_UNPAID'
                                      ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                      : 'bg-red-100 text-red-800 border border-red-300'
                                  }`}
                                >
                                  {line.discrepancyCode.replace(/_/g, ' ')}
                                </span>
                                <p className="text-[11px] text-slate-600 mt-0.5">{line.discrepancyNote}</p>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Balanced Double-Entry Journal Preview + 1-Click Poster */}
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        Balanced Double-Entry Journal Entry Preview
                      </h3>
                      <p className="text-xs text-slate-500">
                        Clears Account 1205 Aggregator Receivable against Bank 1010, Commission 5201, Promo 5205 &amp; WHT 1402.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy || preview.status === 'POSTED'}
                      onClick={() => void postBalancedJournal()}
                      className="px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-bold flex items-center gap-2 cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {preview.status === 'POSTED'
                          ? `Journal Posted (${preview.journalEntryId || 'Done'})`
                          : 'Post Balanced Payout Journal'}
                      </span>
                    </button>
                  </div>

                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-500 border-y border-slate-200">
                      <tr>
                        <th className="text-left px-4 py-2 font-semibold">Account Code</th>
                        <th className="text-left px-4 py-2 font-semibold">Account Name</th>
                        <th className="text-right px-4 py-2 font-semibold">Debit (Dr)</th>
                        <th className="text-right px-4 py-2 font-semibold">Credit (Cr)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono-tabular">
                      {preview.journalPreview.map((line, idx) => (
                        <tr key={`${line.accountCode}-${idx}`}>
                          <td className="px-4 py-2.5 font-bold text-slate-900">{line.accountCode}</td>
                          <td className="px-4 py-2.5 font-sans text-slate-700">{line.accountName}</td>
                          <td className="px-4 py-2.5 text-right text-slate-900">
                            {line.debitPaisa > 0 ? formatPKR(line.debitPaisa) : '—'}
                          </td>
                          <td className="px-4 py-2.5 text-right text-emerald-700 font-bold">
                            {line.creditPaisa > 0 ? formatPKR(line.creditPaisa) : '—'}
                          </td>
                        </tr>
                      ))}
                      <tr className="bg-slate-50 font-bold">
                        <td colSpan={2} className="px-4 py-2.5 font-sans text-slate-900">
                          Balanced Journal Total (Dr === Cr)
                        </td>
                        <td className="px-4 py-2.5 text-right text-slate-900">
                          {formatPKR(preview.journalPreview.reduce((s, l) => s + l.debitPaisa, 0))}
                        </td>
                        <td className="px-4 py-2.5 text-right text-emerald-700">
                          {formatPKR(preview.journalPreview.reduce((s, l) => s + l.creditPaisa, 0))}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {/* Posted Batches History */}
            {(ctx.aggregatorPayoutBatches || []).length > 0 && (
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-3 border-b border-slate-200">
                  <h3 className="text-sm font-bold text-slate-900">Posted Payout Reconciliation History</h3>
                </div>
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="text-left px-4 py-2.5 font-semibold">Reference</th>
                      <th className="text-left px-3 py-2.5 font-semibold">Platform</th>
                      <th className="text-right px-3 py-2.5 font-semibold">Gross</th>
                      <th className="text-right px-3 py-2.5 font-semibold">Comm + Promo + WHT</th>
                      <th className="text-right px-3 py-2.5 font-semibold">Net Bank</th>
                      <th className="text-right px-4 py-2.5 font-semibold">Discrepancies</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono-tabular">
                    {(ctx.aggregatorPayoutBatches || []).map((b) => (
                      <tr key={b.id}>
                        <td className="px-4 py-2.5 font-bold text-slate-900">{b.statementReference}</td>
                        <td className="px-3 py-2.5 font-sans">{PLATFORM_META[b.platform].label}</td>
                        <td className="px-3 py-2.5 text-right">{formatPKR(b.grossSalesPaisa)}</td>
                        <td className="px-3 py-2.5 text-right text-red-700">
                          -{formatPKR(b.commissionPaisa + b.promoDiscountPaisa + b.whtPaisa)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold text-emerald-700">
                          {formatPKR(b.netBankPayoutPaisa)}
                        </td>
                        <td className="px-4 py-2.5 text-right">{b.discrepancyCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ===================================================================
            TAB 2: LIVE TWO-WAY ORDERS & RIDER / CANCELLATION WEBHOOK ENGINE
           =================================================================== */}
        {activeTab === 'LIVE_ORDERS' && (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Live Aggregator Orders — External Rider Bypass &amp; Webhook State Machine
                </h3>
                <p className="text-xs text-slate-500">
                  Trigger inbound Delivery Hero rider arrival, pickup handover, pre-cook void, or post-cook compensation claim events.
                </p>
              </div>
            </div>

            {aggregatorOrders.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No aggregator orders dispatched yet. Use the Dispatch buttons above to ingest a Foodpanda, Yango Food, or Krave Mart order.
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {aggregatorOrders.map((ord) => {
                  const meta = ord.aggregatorMeta!;
                  const brand = PLATFORM_META[meta.platform];
                  return (
                    <div key={ord.id} className="p-4 flex flex-wrap items-start justify-between gap-4">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${brand.badgeClass}`}>
                            {brand.label}
                          </span>
                          <span className="font-mono-tabular font-black text-slate-900 text-sm">
                            {meta.shortPickupCode}
                          </span>
                          <span className="font-mono-tabular text-xs text-slate-500">
                            {meta.aggregatorOrderId} · POS {ord.orderNumber}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                              meta.state === 'PARTNER_COMPENSATION_CLAIM'
                                ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                : meta.state === 'CANCELLED_PRE_COOK'
                                ? 'bg-red-100 text-red-800'
                                : meta.state === 'HANDED_TO_PARTNER' || meta.state === 'READY_FOR_PICKUP'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-slate-100 text-slate-800'
                            }`}
                          >
                            {meta.state}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-semibold">
                            Rider: {meta.riderState}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 font-mono-tabular">
                          <span>
                            Aggregator Gross: <strong className="text-slate-900">{formatPKR(meta.aggregatorGrossPaisa)}</strong>
                          </span>
                          <span>POS Base: {formatPKR(meta.posBaseGrossPaisa)}</span>
                          <span className="text-emerald-700 font-semibold">
                            Acct {meta.ledgerAccountCode} ({meta.settlementStatus}) · Rs 0 Cash
                          </span>
                          <span>
                            External Rider Bypass: <strong>{meta.externalRiderOnly ? 'YES' : 'NO'}</strong>
                          </span>
                          {meta.compensationClaimPaisa > 0 && (
                            <span className="text-amber-700 font-bold">
                              Claim: {formatPKR(meta.compensationClaimPaisa)}
                            </span>
                          )}
                        </div>

                        {meta.callbackLog.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            {meta.callbackLog.slice(0, 3).map((cb) => (
                              <span
                                key={cb.id}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-50 border border-slate-200 text-[10px] font-mono-tabular text-slate-600"
                              >
                                <ArrowUpRight className="w-3 h-3 text-emerald-600" />
                                {cb.eventType} ({cb.status})
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Live Webhook Lifecycle Test Buttons */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void triggerOrderStatusWebhook(ord, 'COURIER_ARRIVED_AT_VENDOR')}
                          className="px-2.5 py-1.5 rounded-lg bg-[#D70F64]/10 hover:bg-[#D70F64]/20 text-[#D70F64] border border-[#D70F64]/30 text-xs font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <BellRing className="w-3.5 h-3.5" />
                          <span>Rider At Door</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void triggerOrderStatusWebhook(ord, 'ORDER_PICKED_UP')}
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Truck className="w-3.5 h-3.5" />
                          <span>Picked Up</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy || meta.state === 'CANCELLED_PRE_COOK'}
                          onClick={() => void triggerOrderStatusWebhook(ord, 'ORDER_CANCELLED', false)}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Cancel (Pre-Cook)</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy || meta.state === 'PARTNER_COMPENSATION_CLAIM'}
                          onClick={() => void triggerOrderStatusWebhook(ord, 'ORDER_CANCELLED', true)}
                          className="px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-xs font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <ShieldAlert className="w-3.5 h-3.5" />
                          <span>Cancel After Cook (Claim)</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ===================================================================
            TAB 3: SKU MARKUP MAPPINGS, STORE PAUSE & GLOBAL 86 SYNC
           =================================================================== */}
        {activeTab === 'MAPPINGS' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {ctx.aggregators.map((agg) => {
                const commPaisa = Math.round((agg.salesPaisa * agg.commissionPct) / 100);
                return (
                  <div key={agg.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-base font-bold text-slate-900">{agg.name}</h3>
                      <span className="text-xs font-mono-tabular text-slate-500">
                        {agg.commissionPct}% Comm
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between font-mono-tabular">
                      <span className="text-xl font-bold text-slate-900">{formatPKR(agg.salesPaisa)}</span>
                      <span className="text-xs text-slate-500">{agg.ordersToday} orders today</span>
                    </div>
                    <div className="text-xs font-mono-tabular text-slate-600 flex justify-between border-t border-slate-100 pt-2">
                      <span>Est Comm: -{formatPKR(commPaisa)}</span>
                      <span className="font-bold text-emerald-700">
                        Net: {formatPKR(agg.salesPaisa - commPaisa)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await fetch('/api/v1/aggregators/toggle-pause', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ channelId: agg.id }),
                        });
                        if (res.ok) onRefresh(await res.json());
                      }}
                      className={`w-full py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                        agg.paused
                          ? 'bg-amber-100 text-amber-900 border border-amber-300'
                          : 'bg-slate-900 text-white'
                      }`}
                    >
                      {agg.paused ? <PlayCircle className="w-4 h-4" /> : <PauseCircle className="w-4 h-4" />}
                      <span>{agg.paused ? 'Store Paused — Resume Now' : 'Pause Store (Auto-Reject Orders)'}</span>
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-bold text-slate-900">Decoupled Aggregator Menu Markup Sync</p>
                <p className="text-xs text-slate-500">
                  Adjust commission-buffered aggregator prices without ever altering Dine-In POS base menu pricing.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={bulkTarget}
                  onChange={(e) => setBulkTarget(e.target.value as typeof bulkTarget)}
                  className="h-9 px-2.5 border border-slate-300 rounded-lg text-xs font-semibold"
                >
                  <option value="FOODPANDA">Foodpanda</option>
                  <option value="KRAVE_MART">Krave Mart</option>
                  <option value="YANGO">Yango Food</option>
                </select>
                {[
                  { label: '+5%', delta: 5 },
                  { label: '+10%', delta: 10 },
                  { label: 'Reset Std Markup', delta: 0 },
                ].map((btn) => (
                  <button
                    key={btn.label}
                    type="button"
                    onClick={async () => {
                      const res = await fetch('/api/v1/aggregators/bulk-price', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ target: bulkTarget, pctDelta: btn.delta }),
                      });
                      if (res.ok) {
                        onRefresh(await res.json());
                        notify(`Synced ${bulkTarget} markup prices (${btn.label}) — POS base menu untouched.`);
                      }
                    }}
                    className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    {btn.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="text-left px-5 py-3 font-semibold">Menu Item</th>
                      <th className="text-right px-4 py-3 font-semibold">POS Base Price</th>
                      <th className="text-right px-4 py-3 font-semibold">Foodpanda Gross</th>
                      <th className="text-right px-4 py-3 font-semibold">Yango Gross</th>
                      <th className="text-right px-4 py-3 font-semibold">Krave Mart Gross</th>
                      <th className="text-center px-4 py-3 font-semibold">Global 86 Sync</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono-tabular">
                    {ctx.catalog.map((item) => (
                      <tr key={item.id}>
                        <td className="px-5 py-3 font-sans font-semibold text-slate-900">{item.name}</td>
                        <td className="px-4 py-3 text-right">{formatPKR(item.pricePaisa)}</td>
                        <td className="px-4 py-3 text-right">
                          {formatPKR(item.channelPrices?.FOODPANDA || Math.round(item.pricePaisa * 1.22))}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {formatPKR(item.channelPrices?.YANGO || Math.round(item.pricePaisa * 1.18))}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {formatPKR(item.channelPrices?.KRAVE_MART || Math.round(item.pricePaisa * 1.15))}
                        </td>
                        <td className="px-4 py-3 text-center">
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await fetch('/api/v1/catalog/toggle-86', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ itemId: item.id }),
                              });
                              if (res.ok) onRefresh(await res.json());
                            }}
                            className={`px-3 py-1 rounded text-xs font-sans font-bold cursor-pointer ${
                              item.soldOut86 ? 'bg-red-600 text-white' : 'bg-emerald-50 text-emerald-800'
                            }`}
                          >
                            {item.soldOut86 ? '86 Synced (Auto-Rejects)' : 'In Stock'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
