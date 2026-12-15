import React, { useEffect, useState } from 'react';
import {
  BookOpenCheck,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Plus,
  Flame,
  Clock,
  Languages,
  ShieldAlert,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';

type KitchenStation = 'GRILL' | 'KARAHI_WOK' | 'TANDOOR' | 'COLD_GARDE' | 'BEVERAGE_BAR' | 'DESSERT';
type AllergenCode = 'DAIRY' | 'NUTS' | 'GLUTEN' | 'EGG' | 'SHELLFISH' | 'SOY' | 'SESAME';

interface RecipePrepStep {
  stepNo: number;
  instructionEn: string;
  instructionUr: string;
  targetSeconds: number;
  criticalControlTempC?: number;
}

interface KdsRecipeGuide {
  id: string;
  dishName: string;
  station: KitchenStation;
  portionWeightGrams: number;
  targetPrepSec: number;
  platingSpec: string;
  allergens: AllergenCode[];
  dietaryFlags: string[];
  steps: RecipePrepStep[];
  version: number;
}

interface KdsAllergenAlert {
  id: string;
  orderRef: string;
  tableLabel: string;
  station: KitchenStation;
  dishName: string;
  allergen: AllergenCode;
  severity: 'CRITICAL' | 'WARNING';
  noteEn: string;
  noteUr: string;
  status: 'OPEN' | 'ACKNOWLEDGED';
  acknowledgedBy?: string;
}

interface OverviewPayload {
  kpis: {
    totalGuides: number;
    stationsCovered: number;
    activeAllergenAlerts: number;
    criticalAlertsOpen: number;
    avgPrepSeconds: number;
    bilingualCoveragePct: number;
  };
  guides: KdsRecipeGuide[];
  stationAlerts: KdsAllergenAlert[];
}

const ALL_STATIONS: KitchenStation[] = ['GRILL', 'KARAHI_WOK', 'TANDOOR', 'COLD_GARDE', 'BEVERAGE_BAR', 'DESSERT'];
const ALL_ALLERGENS: AllergenCode[] = ['DAIRY', 'NUTS', 'GLUTEN', 'EGG', 'SHELLFISH', 'SOY', 'SESAME'];

export const KdsRecipeGuidesHub: React.FC<{ ctx: SystemContextPayload }> = ({ ctx }) => {
  const menuDishOptions = Array.from(new Set([
    ...(ctx.catalog || []).map((m) => m.name),
    'Chicken Karahi Special',
    'Malai Chicken Boti Platter',
    'Mutton Shinwari Karahi',
    'Zinger Crunch Burger',
  ]));
  const [data, setData] = useState<OverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [subTab, setSubTab] = useState<'GUIDES' | 'ALERTS'>('GUIDES');
  const [lang, setLang] = useState<'BILINGUAL' | 'EN' | 'UR'>('BILINGUAL');
  const [stationFilter, setStationFilter] = useState<'ALL' | KitchenStation>('ALL');
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Add Recipe Guide form
  const [showGuideForm, setShowGuideForm] = useState(false);
  const [dishName, setDishName] = useState('');
  const [station, setStation] = useState<KitchenStation>('KARAHI_WOK');
  const [portionGrams, setPortionGrams] = useState(450);
  const [targetPrepSec, setTargetPrepSec] = useState(420);
  const [platingSpec, setPlatingSpec] = useState('');
  const [stepEn, setStepEn] = useState('');
  const [stepUr, setStepUr] = useState('');
  const [selectedAllergens, setSelectedAllergens] = useState<AllergenCode[]>(['DAIRY']);

  // Raise Station Allergen Alert form
  const [orderRef, setOrderRef] = useState('ORD-4599');
  const [tableLabel, setTableLabel] = useState('Table T-08');
  const [alertStation, setAlertStation] = useState<KitchenStation>('GRILL');
  const [alertDish, setAlertDish] = useState('Malai Chicken Boti Platter');
  const [alertAllergen, setAlertAllergen] = useState<AllergenCode>('NUTS');

  // Quick Conflict Check result
  const [conflictResult, setConflictResult] = useState<{
    guideId: string;
    safeToServe: boolean;
    warningEn: string;
    warningUr: string;
  } | null>(null);

  const fetchOverview = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/kds-recipe-guides/overview', { credentials: 'include' });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Failed to load KDS recipe guides');
      setData(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load KDS recipe guides');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchOverview();
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const toggleAllergenChip = (code: AllergenCode) => {
    setSelectedAllergens((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const handleSaveGuide = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await fetch('/api/v1/kds-recipe-guides/guides', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          dishName,
          station,
          portionWeightGrams: portionGrams,
          targetPrepSec,
          platingSpec,
          allergens: selectedAllergens,
          steps: [
            {
              instructionEn: stepEn,
              instructionUr: stepUr || stepEn,
              targetSeconds: targetPrepSec,
            },
          ],
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Failed to save guide');
      setShowGuideForm(false);
      setDishName('');
      setPlatingSpec('');
      setStepEn('');
      setStepUr('');
      showToast(`Recipe guide "${body.guide.dishName}" saved (v${body.guide.version}).`);
      await fetchOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save guide');
    }
  };

  const handleAllergenCheck = async (guideId: string, allergen: AllergenCode) => {
    try {
      const res = await fetch('/api/v1/kds-recipe-guides/allergen-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ guideId, restrictedAllergens: [allergen] }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Allergen check failed');
      setConflictResult(body);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Allergen check failed');
    }
  };

  const handleRaiseAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await fetch('/api/v1/kds-recipe-guides/alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          orderRef,
          tableLabel,
          station: alertStation,
          dishName: alertDish,
          allergen: alertAllergen,
          severity: 'CRITICAL',
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Failed to raise alert');
      showToast(`KDS Allergen Alert dispatched to ${alertStation} station.`);
      await fetchOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to raise alert');
    }
  };

  const handleAck = async (alertId: string) => {
    setError(null);
    try {
      const res = await fetch(`/api/v1/kds-recipe-guides/alerts/${alertId}/acknowledge`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ chefName: 'Station Chef' }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Acknowledge failed');
      showToast(`Alert acknowledged by ${body.alert.acknowledgedBy}.`);
      await fetchOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Acknowledge failed');
    }
  };

  if (loading && !data) {
    return (
      <div className="p-6 text-sm text-slate-500 flex items-center gap-2">
        <RefreshCw className="w-4 h-4 animate-spin" /> Loading KDS Digital Recipe Cards & Allergen Station Guides...
      </div>
    );
  }

  const filteredGuides = (data?.guides || []).filter(
    (g) => stationFilter === 'ALL' || g.station === stationFilter
  );

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <BookOpenCheck className="w-5 h-5 text-orange-600" />
            <h2 className="text-lg font-bold text-slate-900">
              KDS Digital Recipe Cards & Bilingual Allergen Alerts
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Station-level EN/Urdu prep steps, CCP target temperatures, plating specs & live cross-contact allergen banners.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs">
            <Languages className="w-3.5 h-3.5 text-slate-500 mx-2" />
            {(['BILINGUAL', 'EN', 'UR'] as const).map((mode) => (
              <button
                key={mode}
                onClick={() => setLang(mode)}
                className={`px-2.5 py-1 rounded-lg font-semibold ${
                  lang === mode ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
                }`}
              >
                {mode === 'UR' ? 'اردو' : mode}
              </button>
            ))}
          </div>
          <button
            onClick={() => setShowGuideForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-orange-600 text-white hover:bg-orange-700"
          >
            <Plus className="w-4 h-4" /> Add Recipe Card
          </button>
          <button
            onClick={() => void fetchOverview()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium">{error}</div>
      )}
      {toast && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-700 font-medium">{toast}</div>
      )}

      {/* 5-Card KPI Strip */}
      {data && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <div className="text-xs text-slate-500 font-medium">Digital Recipe Cards</div>
            <div className="text-lg font-bold text-slate-900 mt-1">{data.kpis.totalGuides}</div>
            <div className="text-[11px] text-slate-400 mt-0.5">Version-controlled</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <div className="text-xs text-slate-500 font-medium">Stations Covered</div>
            <div className="text-lg font-bold text-orange-600 mt-1">{data.kpis.stationsCovered} / 6</div>
            <div className="text-[11px] text-slate-400 mt-0.5">Active kitchen lines</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <div className="text-xs text-slate-500 font-medium">Open Allergen Alerts</div>
            <div className="text-lg font-bold text-rose-600 mt-1">{data.kpis.activeAllergenAlerts}</div>
            <div className="text-[11px] text-slate-400 mt-0.5">{data.kpis.criticalAlertsOpen} critical</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <div className="text-xs text-slate-500 font-medium">Avg Target Prep</div>
            <div className="text-lg font-bold text-slate-900 mt-1">
              {Math.round(data.kpis.avgPrepSeconds / 60)}m {data.kpis.avgPrepSeconds % 60}s
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">Standardized SLA</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <div className="text-xs text-slate-500 font-medium">EN + Urdu Coverage</div>
            <div className="text-lg font-bold text-emerald-700 mt-1">{data.kpis.bilingualCoveragePct}%</div>
            <div className="text-[11px] text-slate-400 mt-0.5">Staff-ready guides</div>
          </div>
        </div>
      )}

      {/* Add Recipe Card Form */}
      {showGuideForm && (
        <form onSubmit={handleSaveGuide} className="bg-white border border-orange-200 rounded-2xl p-5 space-y-3 shadow-sm">
          <div className="text-sm font-bold text-slate-900">Create / Update KDS Station Recipe Card</div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <select
              value={dishName || menuDishOptions[0] || ''}
              onChange={(e) => setDishName(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-xl bg-white font-semibold"
            >
              {menuDishOptions.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
            <select
              value={station}
              onChange={(e) => setStation(e.target.value as KitchenStation)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-xl"
            >
              {ALL_STATIONS.map((st) => (
                <option key={st} value={st}>{st}</option>
              ))}
            </select>
            <input
              type="number"
              min={50}
              placeholder="Portion (g)"
              value={portionGrams}
              onChange={(e) => setPortionGrams(Number(e.target.value))}
              className="px-3 py-2 text-xs border border-slate-200 rounded-xl"
            />
            <input
              type="number"
              min={30}
              placeholder="Prep Time (sec)"
              value={targetPrepSec}
              onChange={(e) => setTargetPrepSec(Number(e.target.value))}
              className="px-3 py-2 text-xs border border-slate-200 rounded-xl"
            />
          </div>
          <input
            placeholder="Plating & Garnish Specification"
            value={platingSpec}
            onChange={(e) => setPlatingSpec(e.target.value)}
            className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl"
          />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input
              required
              placeholder="Primary Prep Step (English)"
              value={stepEn}
              onChange={(e) => setStepEn(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-xl"
            />
            <input
              placeholder="Primary Prep Step (Urdu — اردو)"
              value={stepUr}
              onChange={(e) => setStepUr(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-xl text-right"
              dir="rtl"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-slate-500 mr-1">Allergens:</span>
            {ALL_ALLERGENS.map((a) => (
              <button
                type="button"
                key={a}
                onClick={() => toggleAllergenChip(a)}
                className={`px-2.5 py-1 text-[11px] font-semibold rounded-full border ${
                  selectedAllergens.includes(a)
                    ? 'bg-rose-600 text-white border-rose-600'
                    : 'bg-slate-50 text-slate-600 border-slate-200'
                }`}
              >
                {a}
              </button>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowGuideForm(false)}
              className="px-3 py-1.5 text-xs rounded-xl border border-slate-200 text-slate-600"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 text-xs font-semibold rounded-xl bg-orange-600 text-white hover:bg-orange-700"
            >
              Save Recipe Card
            </button>
          </div>
        </form>
      )}

      {/* Sub-Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
        <button
          onClick={() => setSubTab('GUIDES')}
          className={`px-4 py-2 text-xs font-semibold rounded-xl ${
            subTab === 'GUIDES' ? 'bg-orange-600 text-white' : 'bg-white text-slate-600 border border-slate-200'
          }`}
        >
          Station Recipe Cards ({data?.guides.length ?? 0})
        </button>
        <button
          onClick={() => setSubTab('ALERTS')}
          className={`px-4 py-2 text-xs font-semibold rounded-xl ${
            subTab === 'ALERTS' ? 'bg-rose-600 text-white' : 'bg-white text-slate-600 border border-slate-200'
          }`}
        >
          Live Station Allergen Alerts ({data?.kpis.activeAllergenAlerts ?? 0} Open)
        </button>
      </div>

      {/* Tab 1: Recipe Cards */}
      {subTab === 'GUIDES' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {(['ALL', ...ALL_STATIONS] as const).map((st) => (
              <button
                key={st}
                onClick={() => setStationFilter(st)}
                className={`px-3 py-1 text-xs font-semibold rounded-full border ${
                  stationFilter === st
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {filteredGuides.map((g) => (
              <div key={g.id} className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 text-[11px] font-bold rounded-md bg-orange-50 text-orange-700 border border-orange-200">
                        {g.station}
                      </span>
                      <span className="text-[11px] text-slate-400 font-mono">v{g.version}</span>
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 mt-1">{g.dishName}</h3>
                  </div>
                  <div className="text-right text-xs text-slate-600">
                    <div className="inline-flex items-center gap-1 font-semibold">
                      <Clock className="w-3.5 h-3.5 text-orange-500" /> {Math.round(g.targetPrepSec / 60)}m
                    </div>
                    <div className="text-[11px] text-slate-400">{g.portionWeightGrams}g portion</div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {g.allergens.map((a) => (
                    <span
                      key={a}
                      className="px-2 py-0.5 text-[11px] font-bold rounded-full bg-rose-50 text-rose-700 border border-rose-200"
                    >
                      ⚠ {a}
                    </span>
                  ))}
                  {g.dietaryFlags.map((f) => (
                    <span
                      key={f}
                      className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-emerald-50 text-emerald-700"
                    >
                      {f}
                    </span>
                  ))}
                </div>

                <div className="space-y-2 pt-1">
                  {g.steps.map((st) => (
                    <div key={st.stepNo} className="p-3 rounded-xl bg-slate-50 border border-slate-100 space-y-1">
                      <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
                        <span>STEP {st.stepNo} ({st.targetSeconds}s)</span>
                        {st.criticalControlTempC && (
                          <span className="inline-flex items-center gap-1 text-rose-600">
                            <Flame className="w-3 h-3" /> CCP ≥ {st.criticalControlTempC}°C
                          </span>
                        )}
                      </div>
                      {(lang === 'BILINGUAL' || lang === 'EN') && (
                        <p className="text-xs text-slate-800">{st.instructionEn}</p>
                      )}
                      {(lang === 'BILINGUAL' || lang === 'UR') && (
                        <p className="text-xs text-slate-700 text-right font-medium" dir="rtl">
                          {st.instructionUr}
                        </p>
                      )}
                    </div>
                  ))}
                </div>

                <div className="text-[11px] text-slate-500 border-t border-slate-100 pt-2 flex flex-wrap items-center justify-between gap-2">
                  <span><strong>Plating:</strong> {g.platingSpec}</span>
                  <div className="flex items-center gap-1">
                    <span className="text-slate-400">Test Allergy:</span>
                    {(['NUTS', 'DAIRY', 'GLUTEN'] as AllergenCode[]).map((a) => (
                      <button
                        key={a}
                        onClick={() => void handleAllergenCheck(g.id, a)}
                        className="px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold"
                      >
                        {a}
                      </button>
                    ))}
                  </div>
                </div>

                {conflictResult && conflictResult.guideId === g.id && (
                  <div
                    className={`p-2.5 rounded-xl text-xs border ${
                      conflictResult.safeToServe
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-rose-50 border-rose-200 text-rose-800'
                    }`}
                  >
                    <div className="font-semibold">{conflictResult.warningEn}</div>
                    <div className="text-right mt-1" dir="rtl">{conflictResult.warningUr}</div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tab 2: Station Allergen Alerts */}
      {subTab === 'ALERTS' && data && (
        <div className="space-y-4">
          <form onSubmit={handleRaiseAlert} className="bg-white border border-rose-200 rounded-2xl p-4 flex flex-wrap items-center gap-2 shadow-sm">
            <ShieldAlert className="w-4 h-4 text-rose-600" />
            <input
              required
              value={orderRef}
              onChange={(e) => setOrderRef(e.target.value)}
              placeholder="Order Ref"
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg w-28"
            />
            <input
              value={tableLabel}
              onChange={(e) => setTableLabel(e.target.value)}
              placeholder="Table"
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg w-28"
            />
            <select
              value={alertStation}
              onChange={(e) => setAlertStation(e.target.value as KitchenStation)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
            >
              {ALL_STATIONS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <select
              value={alertDish || menuDishOptions[0] || ''}
              onChange={(e) => setAlertDish(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white font-semibold flex-1 min-w-[160px]"
            >
              {menuDishOptions.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
            <select
              value={alertAllergen}
              onChange={(e) => setAlertAllergen(e.target.value as AllergenCode)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
            >
              {ALL_ALLERGENS.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
            <button
              type="submit"
              className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700"
            >
              Dispatch KDS Alert
            </button>
          </form>

          <div className="space-y-3">
            {data.stationAlerts.map((al) => (
              <div
                key={al.id}
                className={`rounded-2xl p-4 border shadow-sm flex flex-wrap items-center justify-between gap-3 ${
                  al.status === 'OPEN'
                    ? 'bg-rose-50/70 border-rose-300'
                    : 'bg-white border-slate-200 opacity-80'
                }`}
              >
                <div className="space-y-1 flex-1 min-w-[260px]">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className={`w-4 h-4 ${al.status === 'OPEN' ? 'text-rose-600' : 'text-slate-400'}`} />
                    <span className="text-xs font-bold text-slate-900">
                      {al.orderRef} • {al.tableLabel} • {al.station}
                    </span>
                    <span className="px-2 py-0.5 text-[11px] font-bold rounded-full bg-rose-600 text-white">
                      {al.allergen}
                    </span>
                  </div>
                  <div className="text-xs font-semibold text-slate-800">{al.dishName}</div>
                  <div className="text-xs text-slate-700">{al.noteEn}</div>
                  <div className="text-xs text-slate-700 font-medium" dir="rtl">{al.noteUr}</div>
                </div>
                <div>
                  {al.status === 'OPEN' ? (
                    <button
                      onClick={() => void handleAck(al.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-emerald-600 text-white hover:bg-emerald-700"
                    >
                      <CheckCircle2 className="w-4 h-4" /> Chef Acknowledge
                    </button>
                  ) : (
                    <span className="text-xs font-semibold text-emerald-700">
                      ✓ Ack by {al.acknowledgedBy}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
