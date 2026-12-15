import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  HeartHandshake,
  Leaf,
  Recycle,
  RefreshCw,
  Scale,
  Trash2,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';

type SubTab = 'WASTE_AUDIT' | 'SURPLUS_RECOVERY' | 'CARBON_BUDGET';

interface FoodWasteRecord {
  id: string;
  auditRef: string;
  ingredientId: string;
  ingredientName: string;
  unit: string;
  qty: number;
  unitCostPaisa: number;
  totalLossPaisa: number;
  reasonCode: 'EXPIRED_SPOILAGE' | 'PREP_TRIM' | 'BURNT_MISTAKE' | 'PLATE_WASTE' | 'COLD_CHAIN_FAILURE';
  stationName: string;
  co2eKg: number;
  status: 'LOGGED' | 'GL_POSTED';
  journalId?: string;
  notes: string;
  createdAt: string;
}

interface SurplusRecoveryRecord {
  id: string;
  recoveryRef: string;
  destinationType: 'CHARITY_DONATION' | 'STAFF_MEAL' | 'DISCOUNT_SURPLUS_BOX';
  partnerOrRecipient: string;
  itemSummary: string;
  portionsCount: number;
  estimatedWeightKg: number;
  recoveredValuePaisa: number;
  co2eAvoidedKg: number;
  status: 'DISPATCHED' | 'VERIFIED';
  verifiedAt?: string;
  createdAt: string;
}

interface WasteOverview {
  kpis: {
    totalWasteLossPaisa: number;
    wasteGlPostedPaisa: number;
    totalWasteCo2eKg: number;
    totalRecoveredValuePaisa: number;
    totalPortionsSaved: number;
    totalCo2eAvoidedKg: number;
    netCarbonFootprintKg: number;
    wasteDiversionRatePct: number;
    monthlyWasteCapPaisa: number;
    capUtilizationPct: number;
  };
  reasonBreakdown: Array<{
    reasonCode: string;
    count: number;
    totalLossPaisa: number;
    co2eKg: number;
  }>;
  wasteRecords: FoodWasteRecord[];
  recoveryRecords: SurplusRecoveryRecord[];
  ingredients: Array<{
    id: string;
    name: string;
    unit: string;
    stockQty: number;
    avgCostPaisa: number;
  }>;
}

export function WasteSustainabilityHub({ ctx }: { ctx: SystemContextPayload }) {
  const [subTab, setSubTab] = useState<SubTab>('WASTE_AUDIT');
  const [data, setData] = useState<WasteOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);

  // Waste form
  const [ingredientId, setIngredientId] = useState('');
  const [wasteQty, setWasteQty] = useState('1.5');
  const [reasonCode, setReasonCode] = useState<FoodWasteRecord['reasonCode']>('EXPIRED_SPOILAGE');
  const [stationName, setStationName] = useState('Prep & Cold Storage');
  const [wasteNotes, setWasteNotes] = useState('');

  // Recovery form
  const [destinationType, setDestinationType] =
    useState<SurplusRecoveryRecord['destinationType']>('CHARITY_DONATION');
  const [partnerOrRecipient, setPartnerOrRecipient] = useState('Robin Hood Army / Edhi Kitchen');
  const [itemSummary, setItemSummary] = useState('Surplus Chicken Biryani & Naan Trays');
  const [portionsCount, setPortionsCount] = useState('25');
  const [estimatedWeightKg, setEstimatedWeightKg] = useState('9.5');
  const [recoveredValuePkr, setRecoveredValuePkr] = useState('8500');

  // Cap form
  const [capPkr, setCapPkr] = useState('75000');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/v1/waste-sustainability/overview', { credentials: 'include' });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Failed to load waste & sustainability data.' });
      } else {
        setData(json);
        if (!ingredientId && json.ingredients?.length > 0) {
          setIngredientId(json.ingredients[0].id);
        }
        setCapPkr(String(Math.round((json.kpis?.monthlyWasteCapPaisa || 7_500_000) / 100)));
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

  const handleLogWaste = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      const res = await fetch('/api/v1/waste-sustainability/waste', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ingredientId,
          qty: Number(wasteQty),
          reasonCode,
          stationName,
          notes: wasteNotes,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Failed to log waste event.' });
        return;
      }
      setBanner({
        kind: 'ok',
        msg: `Logged ${json.record.auditRef}: ${json.record.ingredientName} (${formatPKR(json.record.totalLossPaisa)}, ${json.record.co2eKg} kg CO2e).`,
      });
      setWasteNotes('');
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handlePostWasteGl = async (wasteId: string) => {
    setBanner(null);
    try {
      const res = await fetch(
        `/api/v1/waste-sustainability/waste/${encodeURIComponent(wasteId)}/post-gl`,
        {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
        }
      );
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'GL posting failed.' });
        return;
      }
      setBanner({
        kind: 'ok',
        msg: `Posted balanced Spoilage GL ${json.journalId} (Dr 5150 / Cr 1200).`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleLogRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      const res = await fetch('/api/v1/waste-sustainability/recoveries', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          destinationType,
          partnerOrRecipient,
          itemSummary,
          portionsCount: Number(portionsCount),
          estimatedWeightKg: Number(estimatedWeightKg),
          recoveredValuePaisa: Math.round(Number(recoveredValuePkr) * 100),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Failed to log surplus recovery.' });
        return;
      }
      setBanner({
        kind: 'ok',
        msg: `Recorded ${json.recovery.recoveryRef}: ${json.recovery.portionsCount} portions saved (${json.recovery.co2eAvoidedKg} kg CO2e avoided).`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleVerifyRecovery = async (recoveryId: string) => {
    setBanner(null);
    try {
      const res = await fetch(
        `/api/v1/waste-sustainability/recoveries/${encodeURIComponent(recoveryId)}/verify`,
        {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
        }
      );
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Verification failed.' });
        return;
      }
      setBanner({ kind: 'ok', msg: `Verified surplus handover ${json.recovery.recoveryRef}.` });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleSaveCap = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      const res = await fetch('/api/v1/waste-sustainability/target', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ monthlyWasteCapPaisa: Math.round(Number(capPkr) * 100) }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Failed to save monthly cap.' });
        return;
      }
      setBanner({
        kind: 'ok',
        msg: `Updated monthly waste budget cap to ${formatPKR(json.monthlyWasteCapPaisa)}.`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-400">
            <Leaf className="h-4 w-4" />
            Phase 38 • Food Waste Audit & Sustainability ESG
          </div>
          <h2 className="mt-1 text-xl font-bold text-white">
            Food Waste & Spoilage Audit, Surplus Recovery & Carbon-Cost Tracker
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Branch: <span className="text-slate-200">{ctx.branchName}</span> • Stock-linked spoilage write-offs (Dr 5150 / Cr 1200), charity/staff meal diversion, and CO2e impact accounting.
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
        <div className="rounded-xl border border-rose-900/50 bg-rose-950/20 p-4">
          <div className="flex items-center justify-between text-xs text-rose-300">
            <span>Spoilage Loss</span>
            <Trash2 className="h-4 w-4 text-rose-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-rose-300">
            {formatPKR(data?.kpis.totalWasteLossPaisa ?? 0)}
          </div>
          <div className="mt-0.5 text-[11px] text-rose-300/70">
            {data?.kpis.capUtilizationPct ?? 0}% of monthly cap
          </div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>GL Write-Off Posted</span>
            <Scale className="h-4 w-4 text-sky-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {formatPKR(data?.kpis.wasteGlPostedPaisa ?? 0)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">Dr 5150 / Cr 1200</div>
        </div>
        <div className="rounded-xl border border-emerald-900/50 bg-emerald-950/20 p-4">
          <div className="flex items-center justify-between text-xs text-emerald-300">
            <span>Surplus Recovered</span>
            <HeartHandshake className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-300">
            {formatPKR(data?.kpis.totalRecoveredValuePaisa ?? 0)}
          </div>
          <div className="mt-0.5 text-[11px] text-emerald-300/70">
            {data?.kpis.totalPortionsSaved ?? 0} portions saved
          </div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Waste vs Avoided CO2e</span>
            <Leaf className="h-4 w-4 text-teal-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {data?.kpis.totalWasteCo2eKg ?? 0} kg
          </div>
          <div className="mt-0.5 text-[11px] text-teal-300">
            Avoided: {data?.kpis.totalCo2eAvoidedKg ?? 0} kg CO2e
          </div>
        </div>
        <div className="rounded-xl border border-amber-900/50 bg-amber-950/20 p-4">
          <div className="flex items-center justify-between text-xs text-amber-300">
            <span>Diversion Rate</span>
            <Recycle className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-amber-300">
            {data?.kpis.wasteDiversionRatePct ?? 0}%
          </div>
          <div className="mt-0.5 text-[11px] text-amber-300/70">Surplus saved vs total waste</div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3">
        {(
          [
            { id: 'WASTE_AUDIT', label: 'Spoilage & Waste Audit Log', icon: Trash2 },
            { id: 'SURPLUS_RECOVERY', label: 'Donation & Staff-Meal Recovery', icon: HeartHandshake },
            { id: 'CARBON_BUDGET', label: 'Carbon-Cost Breakdown & Cap', icon: Leaf },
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
                  : 'border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: WASTE AUDIT */}
      {subTab === 'WASTE_AUDIT' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form
            onSubmit={handleLogWaste}
            className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-4"
          >
            <h3 className="text-sm font-bold text-white">Log Food Waste / Spoilage</h3>
            <div>
              <label className="block text-[11px] text-slate-400">Ingredient</label>
              <select
                value={ingredientId}
                onChange={(e) => setIngredientId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              >
                {(data?.ingredients || []).map((ing) => (
                  <option key={ing.id} value={ing.id}>
                    {ing.name} ({ing.stockQty} {ing.unit} • {formatPKR(ing.avgCostPaisa)}/{ing.unit})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-400">Quantity</label>
                <input
                  type="number"
                  step="0.1"
                  min="0.1"
                  value={wasteQty}
                  onChange={(e) => setWasteQty(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400">Reason Code</label>
                <select
                  value={reasonCode}
                  onChange={(e) => setReasonCode(e.target.value as FoodWasteRecord['reasonCode'])}
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                >
                  <option value="EXPIRED_SPOILAGE">Expired / Spoilage</option>
                  <option value="PREP_TRIM">Prep Trim Loss</option>
                  <option value="BURNT_MISTAKE">Burnt / Kitchen Mistake</option>
                  <option value="PLATE_WASTE">Plate Waste</option>
                  <option value="COLD_CHAIN_FAILURE">Cold Chain Failure</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400">Station</label>
              <input
                value={stationName}
                onChange={(e) => setStationName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400">Notes</label>
              <input
                value={wasteNotes}
                onChange={(e) => setWasteNotes(e.target.value)}
                placeholder="Batch details or root cause..."
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-xl bg-rose-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-rose-500"
            >
              Record Waste & Deduct Stock
            </button>
          </form>

          <div className="space-y-3 lg:col-span-8">
            {(data?.wasteRecords || []).length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
                No waste events logged yet. Record spoilage on the left to deduct stock and track CO2e impact.
              </div>
            ) : (
              (data?.wasteRecords || []).map((rec) => (
                <div
                  key={rec.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 text-xs"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] text-rose-300">{rec.auditRef}</span>
                      <span className="font-bold text-white">
                        {rec.ingredientName} × {rec.qty} {rec.unit}
                      </span>
                      <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300">
                        {rec.reasonCode.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-400">
                      Loss: <span className="font-semibold text-rose-300">{formatPKR(rec.totalLossPaisa)}</span>{' '}
                      • {rec.co2eKg} kg CO2e • {rec.stationName}
                    </div>
                  </div>
                  {rec.status === 'GL_POSTED' ? (
                    <span className="rounded-full bg-emerald-500/20 px-3 py-1 text-[11px] font-semibold text-emerald-300">
                      GL Posted ({rec.journalId})
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handlePostWasteGl(rec.id)}
                      className="rounded-lg bg-sky-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-sky-500"
                    >
                      Post Spoilage GL (5150/1200)
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 2: SURPLUS RECOVERY */}
      {subTab === 'SURPLUS_RECOVERY' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form
            onSubmit={handleLogRecovery}
            className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-4"
          >
            <h3 className="text-sm font-bold text-white">Log Surplus Recovery / Donation</h3>
            <div>
              <label className="block text-[11px] text-slate-400">Destination Type</label>
              <select
                value={destinationType}
                onChange={(e) =>
                  setDestinationType(e.target.value as SurplusRecoveryRecord['destinationType'])
                }
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              >
                <option value="CHARITY_DONATION">Charity / NGO Donation</option>
                <option value="STAFF_MEAL">Staff Meal Program</option>
                <option value="DISCOUNT_SURPLUS_BOX">Closing-Hour Surplus Box</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400">Partner / Recipient</label>
              <input
                value={partnerOrRecipient}
                onChange={(e) => setPartnerOrRecipient(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400">Items Summary</label>
              <input
                value={itemSummary}
                onChange={(e) => setItemSummary(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                required
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] text-slate-400">Portions</label>
                <input
                  type="number"
                  min={1}
                  value={portionsCount}
                  onChange={(e) => setPortionsCount(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400">Weight (kg)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  value={estimatedWeightKg}
                  onChange={(e) => setEstimatedWeightKg(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400">Value (PKR)</label>
                <input
                  type="number"
                  min={0}
                  value={recoveredValuePkr}
                  onChange={(e) => setRecoveredValuePkr(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
                  required
                />
              </div>
            </div>
            <button
              type="submit"
              className="w-full rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-emerald-400"
            >
              Record Surplus Recovery
            </button>
          </form>

          <div className="space-y-3 lg:col-span-8">
            {(data?.recoveryRecords || []).length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
                No surplus donations or staff-meal recoveries logged yet.
              </div>
            ) : (
              (data?.recoveryRecords || []).map((rec) => (
                <div
                  key={rec.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 text-xs"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] text-emerald-300">{rec.recoveryRef}</span>
                      <span className="font-bold text-white">{rec.partnerOrRecipient}</span>
                      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">
                        {rec.destinationType.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-400">
                      {rec.itemSummary} • {rec.portionsCount} portions ({rec.estimatedWeightKg} kg) •
                      Value {formatPKR(rec.recoveredValuePaisa)} •{' '}
                      <span className="text-teal-300">{rec.co2eAvoidedKg} kg CO2e avoided</span>
                    </div>
                  </div>
                  {rec.status === 'VERIFIED' ? (
                    <span className="rounded-full bg-emerald-500/20 px-3 py-1 text-[11px] font-semibold text-emerald-300">
                      Verified Handover
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleVerifyRecovery(rec.id)}
                      className="rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500"
                    >
                      Verify Handover
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 3: CARBON-COST BREAKDOWN & CAP */}
      {subTab === 'CARBON_BUDGET' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-7">
            <h3 className="text-sm font-bold text-white">Waste & CO2e Breakdown by Root Cause</h3>
            {(data?.reasonBreakdown || []).length === 0 ? (
              <div className="py-6 text-xs text-slate-500">
                Log waste events to view cost and carbon attribution by root cause.
              </div>
            ) : (
              (data?.reasonBreakdown || []).map((row) => (
                <div
                  key={row.reasonCode}
                  className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3 text-xs"
                >
                  <div>
                    <div className="font-semibold text-white">
                      {row.reasonCode.replace(/_/g, ' ')}
                    </div>
                    <div className="text-[11px] text-slate-400">{row.count} event(s)</div>
                  </div>
                  <div className="text-right">
                    <div className="font-bold text-rose-300">{formatPKR(row.totalLossPaisa)}</div>
                    <div className="text-[11px] text-teal-300">{row.co2eKg} kg CO2e</div>
                  </div>
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={handleSaveCap}
            className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-5"
          >
            <h3 className="text-sm font-bold text-white">Monthly Waste Budget Cap</h3>
            <p className="text-xs text-slate-400">
              Set the branch-level monthly food waste threshold to trigger sustainability alerts.
            </p>
            <div>
              <label className="block text-[11px] text-slate-400">Monthly Cap (PKR)</label>
              <input
                type="number"
                min={1000}
                step={1000}
                value={capPkr}
                onChange={(e) => setCapPkr(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                required
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-emerald-400"
            >
              Update Monthly Waste Cap
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
