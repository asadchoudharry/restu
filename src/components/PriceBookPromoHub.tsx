import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CalendarClock,
  Layers,
  Package,
  Printer,
  RefreshCw,
  Send,
  Sparkles,
  Tag,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';
import { printElementInIsolation } from '../utils/printDocument.ts';
import { UnifiedFranchisePricingPanel } from './UnifiedFranchisePricingPanel.tsx';

type PriceBookChannel = 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY' | 'AGGREGATOR' | 'VIP_LOUNGE';

interface PriceBook {
  id: string;
  code: string;
  name: string;
  channel: PriceBookChannel;
  branchCodes: string[];
  adjustmentPct: number;
  overrides: Record<string, number>;
  active: boolean;
  lastSyncedAt?: string;
}

interface BranchSyncLog {
  id: string;
  priceBookName: string;
  branchCodes: string[];
  itemsPublished: number;
  syncedBy: string;
  syncedAt: string;
}

interface PromoSchedule {
  id: string;
  code: string;
  name: string;
  discountType: 'PERCENT' | 'FLAT_PAISA';
  discountValue: number;
  maxDiscountPaisa: number;
  daysOfWeek: number[];
  startTime: string;
  endTime: string;
  validFrom: string;
  validTo: string;
  applicableCategory: string;
  active: boolean;
}

interface ComboBundle {
  id: string;
  code: string;
  name: string;
  items: { menuItemId: string; menuItemName: string; qty: number; unitPricePaisa: number }[];
  regularTotalPaisa: number;
  comboPricePaisa: number;
  savingsPaisa: number;
  savingsPct: number;
  active: boolean;
}

interface PriceBookOverview {
  kpis: {
    priceBooksCount: number;
    activePromosNowCount: number;
    totalSchedulesCount: number;
    activeCombosCount: number;
    totalBranchSyncs: number;
  };
  activePromosNow: PromoSchedule[];
  priceBooks: PriceBook[];
  syncLogs: BranchSyncLog[];
  schedules: PromoSchedule[];
  combos: ComboBundle[];
}

interface PricePreviewResult {
  menuItemName: string;
  basePricePaisa: number;
  priceBookPricePaisa: number;
  promoDiscountPaisa: number;
  effectivePricePaisa: number;
  appliedPriceBook?: string;
  appliedPromo?: string;
}

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const PriceBookPromoHub: React.FC<{ ctx: SystemContextPayload }> = ({ ctx }) => {
  const [subTab, setSubTab] = useState<'UNIFIED' | 'PRICEBOOKS' | 'PROMOS' | 'COMBOS' | 'SHEET'>('UNIFIED');
  const [data, setData] = useState<PriceBookOverview | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const sheetPrintRef = useRef<HTMLDivElement | null>(null);

  // Price Book form
  const [pbName, setPbName] = useState('');
  const [pbChannel, setPbChannel] = useState<PriceBookChannel>('AGGREGATOR');
  const [pbBranches, setPbBranches] = useState('');
  const [pbAdjPct, setPbAdjPct] = useState('');

  // Price Preview simulator
  const [simItemId, setSimItemId] = useState(ctx.catalog[0]?.id || '');
  const [simPbId, setSimPbId] = useState('');
  const [simResult, setSimResult] = useState<PricePreviewResult | null>(null);

  // Promo Schedule form
  const [promoName, setPromoName] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [promoType, setPromoType] = useState<'PERCENT' | 'FLAT_PAISA'>('PERCENT');
  const [promoVal, setPromoVal] = useState('');
  const [promoMaxPkr, setPromoMaxPkr] = useState('');
  const [promoDays, setPromoDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [promoStart, setPromoStart] = useState('15:00');
  const [promoEnd, setPromoEnd] = useState('18:00');
  const [promoFrom, setPromoFrom] = useState(new Date().toISOString().slice(0, 10));
  const [promoTo, setPromoTo] = useState(new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10));
  const [promoCat, setPromoCat] = useState('ALL');

  // Combo Builder form
  const [comboName, setComboName] = useState('');
  const [comboItem1, setComboItem1] = useState(ctx.catalog[0]?.id || '');
  const [comboItem2, setComboItem2] = useState(ctx.catalog[1]?.id || ctx.catalog[0]?.id || '');
  const [comboPricePkr, setComboPricePkr] = useState('');

  // Effective sheet selector
  const [sheetPbId, setSheetPbId] = useState('');

  const notify = (kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => setToast(null), 5000);
  };

  const loadOverview = useCallback(async () => {
    try {
      const r = await fetch('/api/v1/pricebook-promo/overview');
      if (r.ok) {
        const json = (await r.json()) as PriceBookOverview;
        setData(json);
        if (!simPbId && json.priceBooks[0]?.id) setSimPbId(json.priceBooks[0].id);
        if (!sheetPbId && json.priceBooks[0]?.id) setSheetPbId(json.priceBooks[0].id);
      }
    } catch {
      notify('err', 'Failed to load Price-Book & Promo overview.');
    }
  }, [simPbId, sheetPbId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleCreatePriceBook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pbName.trim()) return;
    setBusy(true);
    try {
      const r = await fetch('/api/v1/pricebook-promo/price-books', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: pbName,
          channel: pbChannel,
          branchCodes: pbBranches.split(',').map((s) => s.trim()).filter(Boolean),
          adjustmentPct: Number(pbAdjPct) || 0,
        }),
      });
      const json = await r.json();
      if (!r.ok) {
        notify('err', json.message || 'Could not create price book.');
      } else {
        notify('ok', `Price Book ${json.priceBook.code} created.`);
        setPbName('');
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSyncPriceBook = async (id: string) => {
    setBusy(true);
    try {
      const r = await fetch(`/api/v1/pricebook-promo/price-books/${id}/sync`, { method: 'POST' });
      const json = await r.json();
      if (r.ok) {
        notify(
          'ok',
          `Synced ${json.syncLog.itemsPublished} menu items to ${json.syncLog.branchCodes.join(', ')}.`
        );
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewPrice = async () => {
    if (!simItemId) return;
    setBusy(true);
    try {
      const r = await fetch('/api/v1/pricebook-promo/price-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ menuItemId: simItemId, priceBookId: simPbId || undefined }),
      });
      if (r.ok) {
        setSimResult((await r.json()) as PricePreviewResult);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promoName.trim()) return;
    setBusy(true);
    try {
      const r = await fetch('/api/v1/pricebook-promo/schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: promoName,
          code: promoCode,
          discountType: promoType,
          discountValue: promoType === 'FLAT_PAISA' ? Math.round((Number(promoVal) || 0) * 100) : Number(promoVal),
          maxDiscountPaisa: Math.round((Number(promoMaxPkr) || 0) * 100),
          daysOfWeek: promoDays,
          startTime: promoStart,
          endTime: promoEnd,
          validFrom: promoFrom,
          validTo: promoTo,
          applicableCategory: promoCat,
        }),
      });
      const json = await r.json();
      if (!r.ok) {
        notify('err', json.message || 'Could not create promo schedule.');
      } else {
        notify('ok', `Promo Schedule ${json.schedule.code} created.`);
        setPromoName('');
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleToggleSchedule = async (id: string) => {
    setBusy(true);
    try {
      const r = await fetch(`/api/v1/pricebook-promo/schedules/${id}/toggle`, { method: 'PATCH' });
      if (r.ok) {
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCombo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!comboName.trim() || !comboItem1) return;
    setBusy(true);
    try {
      const items = [{ menuItemId: comboItem1, qty: 1 }];
      if (comboItem2) items.push({ menuItemId: comboItem2, qty: 1 });
      const r = await fetch('/api/v1/pricebook-promo/combos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: comboName,
          items,
          comboPricePaisa: Math.round((Number(comboPricePkr) || 0) * 100),
        }),
      });
      const json = await r.json();
      if (!r.ok) {
        notify('err', json.message || 'Could not create combo.');
      } else {
        notify('ok', `Combo ${json.combo.code} created (Saves ${json.combo.savingsPct}%).`);
        setComboName('');
        setComboPricePkr('');
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePrintSheet = () => {
    if (!sheetPrintRef.current) return;
    printElementInIsolation(sheetPrintRef.current, {
      title: `${ctx.branchName} — Effective Menu Price-Book Sheet`,
      pageSize: 'A4',
    });
  };

  const c1 = ctx.catalog.find((i) => i.id === comboItem1);
  const c2 = ctx.catalog.find((i) => i.id === comboItem2);
  const regularComboPaisa = (c1?.pricePaisa || 0) + (c2?.pricePaisa || 0);
  const selectedSheetPb = data?.priceBooks.find((p) => p.id === sheetPbId);

  return (
    <div className="space-y-5">
      {/* Header & KPIs */}
      <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
              <Tag className="w-5 h-5 text-emerald-600" />
              Branch Price Books, Happy Hour & Combo Deals
            </h2>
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
            <div className="text-[11px] font-bold uppercase text-slate-500">Branch Price Books</div>
            <div className="text-2xl font-black text-slate-900 mt-1">{data?.kpis.priceBooksCount ?? 0}</div>
            <div className="text-[11px] text-slate-600 font-semibold mt-0.5">
              {data?.kpis.totalBranchSyncs ?? 0} Branch Syncs Published
            </div>
          </div>
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5">
            <div className="text-[11px] font-bold uppercase text-emerald-800">Active Promos Now</div>
            <div className="text-2xl font-black text-emerald-900 mt-1">{data?.kpis.activePromosNowCount ?? 0}</div>
            <div className="text-[11px] text-emerald-700 font-semibold mt-0.5">
              {data?.kpis.totalSchedulesCount ?? 0} Total Scheduled
            </div>
          </div>
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5">
            <div className="text-[11px] font-bold uppercase text-amber-800">Active Combo Deals</div>
            <div className="text-2xl font-black text-amber-900 mt-1">{data?.kpis.activeCombosCount ?? 0}</div>
            <div className="text-[11px] text-amber-700 font-semibold mt-0.5">Auto-Savings Verified</div>
          </div>
          <div className="rounded-xl bg-indigo-50 border border-indigo-200 p-3.5">
            <div className="text-[11px] font-bold uppercase text-indigo-800">Catalog Items</div>
            <div className="text-2xl font-black text-indigo-900 mt-1">{ctx.catalog.length}</div>
            <div className="text-[11px] text-indigo-700 font-semibold mt-0.5">In price books</div>
          </div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'UNIFIED', label: 'Unified Pricing & Approvals', icon: Sparkles },
          { id: 'PRICEBOOKS', label: 'Branch Price Books', icon: Layers },
          { id: 'PROMOS', label: 'Happy Hour & Promos', icon: CalendarClock },
          { id: 'COMBOS', label: 'Combo Deals', icon: Package },
          { id: 'SHEET', label: 'Printable Price Sheet', icon: Printer },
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

      {/* SUB-TAB 0: UNIFIED FRANCHISE & BRANCH PRICING */}
      {subTab === 'UNIFIED' && <UnifiedFranchisePricingPanel ctx={ctx} />}

      {/* SUB-TAB 1: PRICE BOOKS & SYNC */}
      {subTab === 'PRICEBOOKS' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="space-y-4">
            <form onSubmit={handleCreatePriceBook} className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
              <h3 className="text-sm font-extrabold text-slate-900">Create Channel / Branch Price-Book</h3>
              <input
                required
                value={pbName}
                onChange={(e) => setPbName(e.target.value)}
                placeholder="e.g., Foodpanda +15% Aggregator Tier"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={pbChannel}
                  onChange={(e) => setPbChannel(e.target.value as PriceBookChannel)}
                  className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                >
                  <option value="AGGREGATOR">Aggregator</option>
                  <option value="DINE_IN">Dine-In</option>
                  <option value="TAKEAWAY">Takeaway</option>
                  <option value="DELIVERY">Direct Delivery</option>
                  <option value="VIP_LOUNGE">VIP Lounge</option>
                </select>
                <input
                  type="number"
                  min={-50}
                  max={100}
                  value={pbAdjPct}
                  onChange={(e) => setPbAdjPct(e.target.value)}
                  placeholder="Markup/Disc %"
                  className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <input
                value={pbBranches}
                onChange={(e) => setPbBranches(e.target.value)}
                placeholder="Target Branch Codes (comma-separated)"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
              />
              <button
                disabled={busy}
                type="submit"
                className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer"
              >
                + Save Price-Book
              </button>
            </form>

            {/* Live Price Simulator */}
            <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
              <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-indigo-600" /> Live Effective Price Simulator
              </h3>
              <select
                value={simItemId}
                onChange={(e) => setSimItemId(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              >
                {ctx.catalog.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({formatPKR(c.pricePaisa)})
                  </option>
                ))}
              </select>
              <select
                value={simPbId}
                onChange={(e) => setSimPbId(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              >
                <option value="">Base Catalog Price</option>
                {(data?.priceBooks || []).map((pb) => (
                  <option key={pb.id} value={pb.id}>
                    {pb.name} ({pb.adjustmentPct >= 0 ? `+${pb.adjustmentPct}%` : `${pb.adjustmentPct}%`})
                  </option>
                ))}
              </select>
              <button
                disabled={busy}
                onClick={() => void handlePreviewPrice()}
                className="w-full py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold cursor-pointer"
              >
                Simulate Effective Price
              </button>
              {simResult && (
                <div className="rounded-xl bg-indigo-50 border border-indigo-200 p-3 text-xs space-y-1">
                  <div className="font-bold text-slate-900">{simResult.menuItemName}</div>
                  <div>Base: {formatPKR(simResult.basePricePaisa)} → Book: {formatPKR(simResult.priceBookPricePaisa)}</div>
                  {simResult.promoDiscountPaisa > 0 && (
                    <div className="text-emerald-700 font-semibold">
                      Promo ({simResult.appliedPromo}): -{formatPKR(simResult.promoDiscountPaisa)}
                    </div>
                  )}
                  <div className="text-sm font-black text-indigo-900">
                    Final: {formatPKR(simResult.effectivePricePaisa)}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="lg:col-span-2 space-y-4">
            <div className="rounded-2xl bg-white border border-slate-200 p-5">
              <h3 className="text-sm font-extrabold text-slate-900 mb-3">Active Price-Books</h3>
              {!data || data.priceBooks.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">No price-books created yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {data.priceBooks.map((pb) => (
                    <div
                      key={pb.id}
                      className="rounded-xl border border-slate-200 p-3.5 bg-slate-50/60 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div>
                        <div className="text-xs font-extrabold text-slate-900">
                          {pb.code} · {pb.name}
                        </div>
                        <div className="text-[11px] text-slate-600 mt-0.5">
                          Channel: <strong>{pb.channel}</strong> · Adjustment:{' '}
                          <strong>{pb.adjustmentPct >= 0 ? `+${pb.adjustmentPct}%` : `${pb.adjustmentPct}%`}</strong> ·
                          Branches: {pb.branchCodes.join(', ')}
                        </div>
                      </div>
                      <button
                        disabled={busy}
                        onClick={() => void handleSyncPriceBook(pb.id)}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Send className="w-3 h-3" /> Sync to Branches
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {data && data.syncLogs.length > 0 && (
              <div className="rounded-2xl bg-white border border-slate-200 p-5">
                <h3 className="text-sm font-extrabold text-slate-900 mb-2">Recent Branch Sync Audit Log</h3>
                <div className="space-y-1.5 text-xs">
                  {data.syncLogs.slice(0, 6).map((s) => (
                    <div key={s.id} className="flex items-center justify-between border-b border-slate-100 py-1.5">
                      <span>
                        <strong>{s.priceBookName}</strong> → {s.branchCodes.join(', ')} ({s.itemsPublished} items)
                      </span>
                      <span className="text-[11px] text-slate-500">{s.syncedAt.slice(0, 16).replace('T', ' ')}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 2: HAPPY-HOUR & SEASONAL PROMOS */}
      {subTab === 'PROMOS' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form onSubmit={handleCreateSchedule} className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Schedule Happy-Hour / Seasonal Promo</h3>
            <div className="grid grid-cols-2 gap-2">
              <input
                required
                value={promoName}
                onChange={(e) => setPromoName(e.target.value)}
                placeholder="Promo Name"
                className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              />
              <input
                value={promoCode}
                onChange={(e) => setPromoCode(e.target.value)}
                placeholder="Code"
                className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-mono uppercase"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <select
                value={promoType}
                onChange={(e) => setPromoType(e.target.value as 'PERCENT' | 'FLAT_PAISA')}
                className="px-2 py-2 rounded-lg border border-slate-300 text-xs"
              >
                <option value="PERCENT">% Off</option>
                <option value="FLAT_PAISA">Flat PKR</option>
              </select>
              <input
                type="number"
                min={1}
                value={promoVal}
                onChange={(e) => setPromoVal(e.target.value)}
                placeholder="Value"
                className="px-2 py-2 rounded-lg border border-slate-300 text-xs"
              />
              <input
                type="number"
                min={0}
                value={promoMaxPkr}
                onChange={(e) => setPromoMaxPkr(e.target.value)}
                placeholder="Max Cap PKR"
                className="px-2 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div className="flex flex-wrap gap-1">
              {DAY_LABELS.map((lbl, idx) => {
                const on = promoDays.includes(idx);
                return (
                  <button
                    key={lbl}
                    type="button"
                    onClick={() =>
                      setPromoDays((prev) => (on ? prev.filter((d) => d !== idx) : [...prev, idx].sort()))
                    }
                    className={`px-2 py-1 rounded text-[10px] font-bold border cursor-pointer ${
                      on ? 'bg-slate-900 text-white border-slate-900' : 'bg-slate-50 text-slate-600 border-slate-200'
                    }`}
                  >
                    {lbl}
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="time"
                value={promoStart}
                onChange={(e) => setPromoStart(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              />
              <input
                type="time"
                value={promoEnd}
                onChange={(e) => setPromoEnd(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="date"
                value={promoFrom}
                onChange={(e) => setPromoFrom(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              />
              <input
                type="date"
                value={promoTo}
                onChange={(e) => setPromoTo(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <input
              value={promoCat}
              onChange={(e) => setPromoCat(e.target.value)}
              placeholder="Category (ALL or Burgers, BBQ...)"
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
            />
            <button
              disabled={busy}
              type="submit"
              className="w-full py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-extrabold cursor-pointer"
            >
              + Schedule Promo
            </button>
          </form>

          <div className="lg:col-span-2 rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Promo Calendar & Active Rules</h3>
            {!data || data.schedules.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">No promo schedules created yet.</p>
            ) : (
              <div className="space-y-2.5">
                {data.schedules.map((s) => (
                  <div key={s.id} className="rounded-xl border border-slate-200 p-3.5 bg-slate-50/60 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-extrabold text-slate-900">
                        {s.code} · {s.name}
                      </div>
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        {s.discountType === 'PERCENT' ? `${s.discountValue}% Off` : formatPKR(s.discountValue)} (Cap{' '}
                        {formatPKR(s.maxDiscountPaisa)}) · {s.startTime}–{s.endTime} · {s.validFrom} to {s.validTo} · Cat:{' '}
                        {s.applicableCategory}
                      </div>
                    </div>
                    <button
                      disabled={busy}
                      onClick={() => void handleToggleSchedule(s.id)}
                      className={`px-3 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                        s.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {s.active ? 'ACTIVE (Pause)' : 'PAUSED (Activate)'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: COMBO MEAL BUILDER */}
      {subTab === 'COMBOS' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form onSubmit={handleCreateCombo} className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Build Discounted Combo Meal</h3>
            <input
              required
              value={comboName}
              onChange={(e) => setComboName(e.target.value)}
              placeholder="e.g., Family BBQ Platter Deal"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
            />
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Item #1</label>
              <select
                value={comboItem1}
                onChange={(e) => setComboItem1(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              >
                {ctx.catalog.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({formatPKR(c.pricePaisa)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Item #2</label>
              <select
                value={comboItem2}
                onChange={(e) => setComboItem2(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              >
                {ctx.catalog.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({formatPKR(c.pricePaisa)})
                  </option>
                ))}
              </select>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 text-xs flex justify-between">
              <span className="text-slate-600">Regular Combined Price:</span>
              <strong className="text-slate-900">{formatPKR(regularComboPaisa)}</strong>
            </div>
            <input
              required
              type="number"
              min={1}
              value={comboPricePkr}
              onChange={(e) => setComboPricePkr(e.target.value)}
              placeholder="Discounted Combo Price (PKR)"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
            />
            <button
              disabled={busy}
              type="submit"
              className="w-full py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold cursor-pointer"
            >
              + Publish Combo Bundle
            </button>
          </form>

          <div className="lg:col-span-2 rounded-2xl bg-white border border-slate-200 p-5">
            <h3 className="text-sm font-extrabold text-slate-900 mb-3">Active Combo Deals</h3>
            {!data || data.combos.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">No combo bundles published yet.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {data.combos.map((cmb) => (
                  <div key={cmb.id} className="rounded-xl border border-amber-200 bg-amber-50/40 p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-extrabold text-slate-900">
                        {cmb.code} · {cmb.name}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-black">
                        SAVE {cmb.savingsPct}%
                      </span>
                    </div>
                    <ul className="text-[11px] text-slate-600 mt-1.5 space-y-0.5">
                      {cmb.items.map((it, idx) => (
                        <li key={idx}>
                          • {it.qty}x {it.menuItemName}
                        </li>
                      ))}
                    </ul>
                    <div className="mt-2 pt-2 border-t border-amber-200/70 flex items-center justify-between text-xs">
                      <span className="line-through text-slate-400">{formatPKR(cmb.regularTotalPaisa)}</span>
                      <span className="font-black text-amber-900">{formatPKR(cmb.comboPricePaisa)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 4: PRINTABLE A4 PRICE SHEET */}
      {subTab === 'SHEET' && (
        <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-700">Compare with Price-Book:</span>
              <select
                value={sheetPbId}
                onChange={(e) => setSheetPbId(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
              >
                <option value="">Base Catalog Only</option>
                {(data?.priceBooks || []).map((pb) => (
                  <option key={pb.id} value={pb.id}>
                    {pb.name} ({pb.adjustmentPct >= 0 ? `+${pb.adjustmentPct}%` : `${pb.adjustmentPct}%`})
                  </option>
                ))}
              </select>
            </div>
            <button
              onClick={handlePrintSheet}
              className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" /> Print A4 Price Sheet
            </button>
          </div>

          <div ref={sheetPrintRef}>
            <h3 className="text-sm font-extrabold text-slate-900 mb-2">
              {ctx.branchName} — Menu Price-Book Sheet {selectedSheetPb ? `(${selectedSheetPb.name})` : ''}
            </h3>
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] text-slate-500 uppercase">
                  <th className="py-2">Menu Item</th>
                  <th className="py-2">Menu Section</th>
                  <th className="py-2 text-right">Base Price</th>
                  <th className="py-2 text-right">Effective Book Price</th>
                </tr>
              </thead>
              <tbody>
                {[...ctx.catalog].sort((a,b)=>((ctx.menuSections||[]).find(s=>s.name===a.category)?.sortOrder??999)-((ctx.menuSections||[]).find(s=>s.name===b.category)?.sortOrder??999)||a.name.localeCompare(b.name)).map((item) => {
                  const bookPrice = selectedSheetPb
                    ? selectedSheetPb.overrides[item.id] ??
                      Math.max(100, Math.round(item.pricePaisa * (1 + selectedSheetPb.adjustmentPct / 100)))
                    : item.pricePaisa;
                  return (
                    <tr key={item.id} className="border-b border-slate-100">
                      <td className="py-1.5 font-semibold text-slate-800">{item.name}</td>
                      <td className="py-1.5 text-slate-500">{item.category}</td>
                      <td className="py-1.5 text-right">{formatPKR(item.pricePaisa)}</td>
                      <td className="py-1.5 text-right font-bold text-emerald-700">{formatPKR(bookPrice)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
