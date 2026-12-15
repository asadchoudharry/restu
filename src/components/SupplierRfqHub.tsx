import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ClipboardList,
  FileSpreadsheet,
  RefreshCw,
  Scale,
  TrendingDown,
  Truck,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';

interface SupplierBid {
  id: string;
  vendorName: string;
  vendorPhone: string;
  unitRatePaisa: number;
  totalAmountPaisa: number;
  deliveryLeadDays: number;
  paymentTerms: 'COD' | 'NET_7' | 'NET_15' | 'NET_30';
  qualityRating: number;
  score: number;
  notes: string;
  submittedAt: string;
}

interface SupplierRfq {
  id: string;
  rfqNumber: string;
  title: string;
  ingredientId: string;
  ingredientName: string;
  unit: string;
  requiredQty: number;
  targetUnitRatePaisa: number;
  deadlineDate: string;
  status: 'OPEN' | 'AWARDED' | 'CLOSED';
  awardedBidId?: string;
  awardedVendorName?: string;
  awardedUnitRatePaisa?: number;
  savingsPaisa: number;
  bids: SupplierBid[];
  createdAt: string;
}

interface AwardedRfqPoSummary {
  id: string;
  poNumber: string;
  rfqNumber: string;
  vendorName: string;
  ingredientName: string;
  qty: number;
  unit: string;
  unitRatePaisa: number;
  totalPaisa: number;
  paymentTerms: string;
  createdAt: string;
}

interface SupplierRfqOverview {
  kpis: {
    openRfqsCount: number;
    awardedRfqsCount: number;
    totalBidsReceived: number;
    totalProcurementSavingsPaisa: number;
    avgBidsPerRfq: number;
  };
  rfqs: SupplierRfq[];
  awardedPos: AwardedRfqPoSummary[];
  ingredients: Array<{ id: string; name: string; unit: string; avgCostPaisa: number }>;
}

export function SupplierRfqHub({ ctx }: { ctx: SystemContextPayload }) {
  const [data, setData] = useState<SupplierRfqOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);

  // RFQ creation form
  const [ingredientId, setIngredientId] = useState('');
  const [requiredQty, setRequiredQty] = useState('50');
  const [targetRatePkr, setTargetRatePkr] = useState('650');

  // Bid submission state
  const [activeBidRfqId, setActiveBidRfqId] = useState<string | null>(null);
  const [vendorName, setVendorName] = useState('Bismillah Wholesale Mandi');
  const [bidRatePkr, setBidRatePkr] = useState('610');
  const [leadDays, setLeadDays] = useState('1');
  const [paymentTerms, setPaymentTerms] = useState<'COD' | 'NET_7' | 'NET_15' | 'NET_30'>('NET_7');
  const [qualityRating, setQualityRating] = useState('4.5');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/v1/supplier-rfq/overview', { credentials: 'include' });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || json.message || 'Failed to load Supplier RFQ data.' });
      } else {
        setData(json);
        if (!ingredientId && json.ingredients?.length > 0) {
          setIngredientId(json.ingredients[0].id);
          setTargetRatePkr(String(Math.round(json.ingredients[0].avgCostPaisa / 100)));
        }
      }
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    } finally {
      setLoading(false);
    }
  }, [ingredientId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleCreateRfq = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      const res = await fetch('/api/v1/supplier-rfq/rfqs', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ingredientId,
          requiredQty: Number(requiredQty),
          targetUnitRatePaisa: Math.round(Number(targetRatePkr) * 100),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Failed to create RFQ.' });
        return;
      }
      setBanner({ kind: 'ok', msg: `Created ${json.rfq.rfqNumber} for ${json.rfq.ingredientName}.` });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleSubmitBid = async (e: React.FormEvent, rfqId: string) => {
    e.preventDefault();
    setBanner(null);
    try {
      const res = await fetch(`/api/v1/supplier-rfq/rfqs/${encodeURIComponent(rfqId)}/bids`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vendorName,
          unitRatePaisa: Math.round(Number(bidRatePkr) * 100),
          deliveryLeadDays: Number(leadDays),
          paymentTerms,
          qualityRating: Number(qualityRating),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Failed to record bid.' });
        return;
      }
      setBanner({
        kind: 'ok',
        msg: `Bid from ${json.bid.vendorName} scored ${json.bid.score}/100 and ranked live.`,
      });
      setActiveBidRfqId(null);
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleAwardBid = async (rfqId: string, bidId: string) => {
    setBanner(null);
    try {
      const res = await fetch(`/api/v1/supplier-rfq/rfqs/${encodeURIComponent(rfqId)}/award`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bidId }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Could not award RFQ.' });
        return;
      }
      setBanner({
        kind: 'ok',
        msg: `Awarded ${json.rfq.rfqNumber} to ${json.po.vendorName} (${json.po.poNumber}, Saved ${formatPKR(json.rfq.savingsPaisa)}).`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-cyan-400">
            <Scale className="h-4 w-4" />
            Phase 41 • Inventory & Supply ERP Module • Supplier RFQ Portal
          </div>
          <h2 className="mt-1 text-xl font-bold text-white">
            Supplier Portal, Multi-Vendor Bid Comparison & 1-Click PO Award
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Branch: <span className="text-slate-200">{ctx.branchName}</span> • Auto-score supplier quotes on price (60%), lead time (20%), and quality (20%) to lock maximum procurement savings.
          </p>
        </div>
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
            <span>Open RFQs</span>
            <ClipboardList className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">{data?.kpis.openRfqsCount ?? 0}</div>
          <div className="mt-0.5 text-[11px] text-slate-400">Collecting vendor quotes</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Awarded RFQs</span>
            <Award className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {data?.kpis.awardedRfqsCount ?? 0}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">Converted to POs</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Vendor Bids</span>
            <FileSpreadsheet className="h-4 w-4 text-sky-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {data?.kpis.totalBidsReceived ?? 0}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            Avg {data?.kpis.avgBidsPerRfq ?? 0} bids/RFQ
          </div>
        </div>
        <div className="rounded-xl border border-emerald-900/50 bg-emerald-950/20 p-4 lg:col-span-2">
          <div className="flex items-center justify-between text-xs text-emerald-300">
            <span>Verified Procurement Savings</span>
            <TrendingDown className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-300">
            {formatPKR(data?.kpis.totalProcurementSavingsPaisa ?? 0)}
          </div>
          <div className="mt-0.5 text-[11px] text-emerald-300/70">
            Awarded bid savings vs target unit rates
          </div>
        </div>
      </div>

      {/* Main Grid */}
      <div className="grid gap-6 lg:grid-cols-12">
        <form
          onSubmit={handleCreateRfq}
          className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-4"
        >
          <h3 className="text-sm font-bold text-white">Issue New Bulk RFQ</h3>
          <div>
            <label className="block text-[11px] text-slate-400">Ingredient</label>
            <select
              value={ingredientId}
              onChange={(e) => {
                setIngredientId(e.target.value);
                const found = (data?.ingredients || []).find((i) => i.id === e.target.value);
                if (found) setTargetRatePkr(String(Math.round(found.avgCostPaisa / 100)));
              }}
              className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            >
              {(data?.ingredients || []).map((ing) => (
                <option key={ing.id} value={ing.id}>
                  {ing.name} ({formatPKR(ing.avgCostPaisa)}/{ing.unit})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-slate-400">Required Qty</label>
              <input
                type="number"
                min={1}
                value={requiredQty}
                onChange={(e) => setRequiredQty(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400">Target Rate (PKR)</label>
              <input
                type="number"
                min={1}
                value={targetRatePkr}
                onChange={(e) => setTargetRatePkr(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                required
              />
            </div>
          </div>
          <button
            type="submit"
            className="w-full rounded-xl bg-cyan-500 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-cyan-400"
          >
            Publish RFQ to Suppliers
          </button>

          {(data?.awardedPos || []).length > 0 && (
            <div className="border-t border-slate-800 pt-4">
              <h4 className="mb-2 flex items-center gap-1.5 text-xs font-bold text-slate-300">
                <Truck className="h-3.5 w-3.5 text-emerald-400" />
                Recent Awarded POs
              </h4>
              <div className="space-y-2 text-[11px]">
                {(data?.awardedPos || []).slice(0, 4).map((po) => (
                  <div
                    key={po.id}
                    className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5"
                  >
                    <div className="font-semibold text-white">
                      {po.poNumber} • {po.vendorName}
                    </div>
                    <div className="text-slate-400">
                      {po.ingredientName} ({po.qty} {po.unit}) • {formatPKR(po.totalPaisa)} •{' '}
                      {po.paymentTerms}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </form>

        <div className="space-y-4 lg:col-span-8">
          {(data?.rfqs || []).length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
              No RFQs issued yet. Publish an RFQ on the left to collect and compare vendor bids.
            </div>
          ) : (
            (data?.rfqs || []).map((rfq) => (
              <div
                key={rfq.id}
                className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono text-[11px] text-cyan-300">{rfq.rfqNumber}</span>{' '}
                    <span className="font-bold text-white">
                      {rfq.ingredientName} × {rfq.requiredQty} {rfq.unit}
                    </span>
                    <div className="text-[11px] text-slate-400">
                      Target Rate: {formatPKR(rfq.targetUnitRatePaisa)}/{rfq.unit} • Deadline:{' '}
                      {rfq.deadlineDate}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {rfq.status === 'OPEN' ? (
                      <button
                        type="button"
                        onClick={() =>
                          setActiveBidRfqId(activeBidRfqId === rfq.id ? null : rfq.id)
                        }
                        className="rounded-lg bg-slate-800 px-3 py-1.5 text-[11px] font-semibold text-cyan-300 hover:bg-slate-700"
                      >
                        + Add Vendor Bid
                      </button>
                    ) : (
                      <span className="rounded-full bg-emerald-500/20 px-3 py-1 text-[11px] font-bold text-emerald-300">
                        AWARDED: {rfq.awardedVendorName} (Saved {formatPKR(rfq.savingsPaisa)})
                      </span>
                    )}
                  </div>
                </div>

                {activeBidRfqId === rfq.id && (
                  <form
                    onSubmit={(e) => void handleSubmitBid(e, rfq.id)}
                    className="grid grid-cols-2 gap-2 rounded-xl border border-cyan-800/50 bg-slate-950 p-3 md:grid-cols-6"
                  >
                    <input
                      value={vendorName}
                      onChange={(e) => setVendorName(e.target.value)}
                      placeholder="Vendor Name"
                      className="col-span-2 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
                      required
                    />
                    <input
                      type="number"
                      value={bidRatePkr}
                      onChange={(e) => setBidRatePkr(e.target.value)}
                      placeholder="Rate PKR"
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
                      required
                    />
                    <input
                      type="number"
                      min={0}
                      value={leadDays}
                      onChange={(e) => setLeadDays(e.target.value)}
                      placeholder="Lead Days"
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
                    />
                    <select
                      value={paymentTerms}
                      onChange={(e) => setPaymentTerms(e.target.value as typeof paymentTerms)}
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-white"
                    >
                      <option value="COD">COD</option>
                      <option value="NET_7">NET_7</option>
                      <option value="NET_15">NET_15</option>
                      <option value="NET_30">NET_30</option>
                    </select>
                    <button
                      type="submit"
                      className="rounded-lg bg-cyan-500 px-3 py-1.5 font-bold text-slate-950 hover:bg-cyan-400"
                    >
                      Save Bid
                    </button>
                  </form>
                )}

                {rfq.bids.length > 0 && (
                  <div className="space-y-2">
                    {rfq.bids.map((bid, idx) => (
                      <div
                        key={bid.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5"
                      >
                        <div>
                          <span className="mr-2 rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300">
                            #{idx + 1} • {bid.score}/100
                          </span>
                          <span className="font-semibold text-white">{bid.vendorName}</span>
                          <span className="ml-2 text-slate-400">
                            {formatPKR(bid.unitRatePaisa)}/{rfq.unit} (Total{' '}
                            {formatPKR(bid.totalAmountPaisa)}) • {bid.deliveryLeadDays}d lead •{' '}
                            {bid.paymentTerms} • ★{bid.qualityRating}
                          </span>
                        </div>
                        {rfq.status === 'OPEN' && (
                          <button
                            type="button"
                            onClick={() => void handleAwardBid(rfq.id, bid.id)}
                            className="rounded-lg bg-emerald-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
                          >
                            Award & Issue PO
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
