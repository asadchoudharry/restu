import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Flame,
  Printer,
  RefreshCw,
  ShieldCheck,
  Thermometer,
  Trash2,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { printElementInIsolation } from '../utils/printDocument.ts';

type EquipmentZone = 'FREEZER' | 'CHILLER' | 'HOT_HOLD' | 'COOK_CORE' | 'DELIVERY_BOX';
type AllergenCode = 'GLUTEN' | 'DAIRY' | 'NUTS' | 'PEANUTS' | 'EGGS' | 'SOY' | 'SHELLFISH' | 'SESAME';

const ALLERGEN_LIST: AllergenCode[] = ['GLUTEN', 'DAIRY', 'NUTS', 'PEANUTS', 'EGGS', 'SOY', 'SHELLFISH', 'SESAME'];

const DEFAULT_HYGIENE_CHECKS = [
  { code: 'HANDWASH', label: 'Handwashing stations stocked with soap & paper towels', passed: true },
  { code: 'UNIFORM', label: 'Kitchen staff wearing hairnets, aprons & food-safe gloves', passed: true },
  { code: 'BOARDS', label: 'Color-coded cutting boards separated (raw meat vs veg)', passed: true },
  { code: 'OIL', label: 'Fryer oil quality & TPM level within safe limit', passed: true },
  { code: 'SANITIZER', label: 'Surface sanitizer solution concentration verified (200 ppm)', passed: true },
  { code: 'PEST', label: 'Dry store & prep area clear of pest activity / seals intact', passed: true },
];

interface TemperatureLogRecord {
  id: string;
  equipmentName: string;
  zone: EquipmentZone;
  tempC: number;
  minSafeC: number;
  maxSafeC: number;
  isCompliant: boolean;
  status: 'COMPLIANT' | 'BREACH_OPEN' | 'CORRECTED';
  correctiveAction?: string;
  loggedBy: string;
  loggedAt: string;
}

interface PrepBatchLabelRecord {
  id: string;
  batchCode: string;
  itemName: string;
  prepStation: string;
  quantityLabel: string;
  shelfLifeHours: number;
  preparedAt: string;
  expiresAt: string;
  status: 'ACTIVE' | 'EXPIRED' | 'DISCARDED';
  discardReason?: string;
  preparedBy: string;
}

interface HygieneChecklistRecord {
  id: string;
  shiftType: 'OPENING' | 'MID_SHIFT' | 'CLOSING';
  checkDate: string;
  scorePct: number;
  passed: boolean;
  inspectorName: string;
  notes?: string;
}

interface AllergenNutritionEntry {
  menuItemId: string;
  menuItemName: string;
  allergens: AllergenCode[];
  caloriesKcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  halalCertified: boolean;
  spiceLevel: 'MILD' | 'MEDIUM' | 'HOT' | 'EXTRA_HOT';
}

interface HaccpOverviewPayload {
  stats: {
    tempCompliancePct: number;
    openBreachesCount: number;
    activeBatchesCount: number;
    expiredBatchesCount: number;
    hygieneChecklistsCount: number;
    taggedNutritionCount: number;
  };
  temperatureLogs: TemperatureLogRecord[];
  prepBatches: PrepBatchLabelRecord[];
  hygieneChecklists: HygieneChecklistRecord[];
  allergenMatrix: AllergenNutritionEntry[];
}

export const HaccpFoodSafetyHub: React.FC<{ ctx: SystemContextPayload }> = ({ ctx }) => {
  const [subTab, setSubTab] = useState<'TEMP' | 'BATCHES' | 'HYGIENE' | 'NUTRITION'>('TEMP');
  const [overview, setOverview] = useState<HaccpOverviewPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Temp log form
  const [equipmentName, setEquipmentName] = useState('Walk-in Chiller #1');
  const [zone, setZone] = useState<EquipmentZone>('CHILLER');
  const [tempC, setTempC] = useState('2.5');
  const [correctingLogId, setCorrectingLogId] = useState<string | null>(null);
  const [correctiveText, setCorrectiveText] = useState('');

  // Prep batch form
  const [batchItemName, setBatchItemName] = useState('');
  const [prepStation, setPrepStation] = useState('BBQ & Marinade Station');
  const [quantityLabel, setQuantityLabel] = useState('15 kg Tub');
  const [shelfLifeHours, setShelfLifeHours] = useState('24');

  // Hygiene checklist form
  const [shiftType, setShiftType] = useState<'OPENING' | 'MID_SHIFT' | 'CLOSING'>('OPENING');
  const [hygieneItems, setHygieneItems] = useState(DEFAULT_HYGIENE_CHECKS);
  const [hygieneNotes, setHygieneNotes] = useState('');

  // Allergen & nutrition form
  const catalog = ctx.catalog || [];
  const [selectedMenuId, setSelectedMenuId] = useState(catalog[0]?.id || '');
  const [selectedAllergens, setSelectedAllergens] = useState<AllergenCode[]>([]);
  const [caloriesKcal, setCaloriesKcal] = useState('520');
  const [proteinG, setProteinG] = useState('32');
  const [carbsG, setCarbsG] = useState('45');
  const [fatG, setFatG] = useState('18');
  const [halalCertified, setHalalCertified] = useState(true);
  const [spiceLevel, setSpiceLevel] = useState<'MILD' | 'MEDIUM' | 'HOT' | 'EXTRA_HOT'>('MEDIUM');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/haccp-safety/overview', { credentials: 'include' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Failed to load HACCP safety data.');
      setOverview(data as HaccpOverviewPayload);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load HACCP hub.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleLogTemp = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch('/api/v1/haccp-safety/temperature-logs', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ equipmentName, zone, tempC: Number(tempC) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Temperature log failed.');
      setToast(
        data.log.isCompliant
          ? `Logged ${data.log.tempC}°C on ${data.log.equipmentName} (COMPLIANT).`
          : `ALERT: ${data.log.tempC}°C breach on ${data.log.equipmentName} (Safe: ${data.log.minSafeC}°C to ${data.log.maxSafeC}°C).`
      );
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Log failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCorrectBreach = async (logId: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/haccp-safety/temperature-logs/${encodeURIComponent(logId)}/correct`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ correctiveAction: correctiveText }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Corrective action failed.');
      setToast(`Breach marked CORRECTED for ${data.log.equipmentName}.`);
      setCorrectingLogId(null);
      setCorrectiveText('');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Correction failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch('/api/v1/haccp-safety/prep-batches', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itemName: batchItemName,
          prepStation,
          quantityLabel,
          shelfLifeHours: Number(shelfLifeHours || 24),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Batch creation failed.');
      setToast(`Prep batch ${data.batch.batchCode} created (${data.batch.shelfLifeHours}h shelf life).`);
      setBatchItemName('');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Batch creation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDiscardBatch = async (batchId: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/haccp-safety/prep-batches/${encodeURIComponent(batchId)}/discard`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'End of shelf-life / HACCP disposal' }),
      });
      if (!res.ok) throw new Error('Discard failed.');
      setToast('Batch marked DISCARDED in HACCP audit log.');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Discard failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitHygiene = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch('/api/v1/haccp-safety/hygiene-checklists', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shiftType, items: hygieneItems, notes: hygieneNotes }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Checklist submission failed.');
      setToast(`${data.checklist.shiftType} hygiene checklist logged: ${data.checklist.scorePct}% (${data.checklist.passed ? 'PASSED' : 'FAILED'}).`);
      setHygieneNotes('');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checklist error.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveNutrition = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetId = selectedMenuId || catalog[0]?.id;
    if (!targetId) return;
    setBusy(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch(`/api/v1/haccp-safety/allergen-matrix/${encodeURIComponent(targetId)}`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          allergens: selectedAllergens,
          caloriesKcal: Number(caloriesKcal || 0),
          proteinG: Number(proteinG || 0),
          carbsG: Number(carbsG || 0),
          fatG: Number(fatG || 0),
          halalCertified,
          spiceLevel,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Nutrition save failed.');
      setToast(`Saved allergen & calorie profile for ${data.entry.menuItemName}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setBusy(false);
    }
  };

  const stats = overview?.stats;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-600" />
            Food Safety, HACCP Temperature Logs, Prep Timers &amp; Allergen Matrix
          </h2>
          <p className="text-xs text-slate-500">
            PFA / SFDA / Municipality audit-ready cold-chain logs, prep shelf-life labels, shift hygiene inspections, and calorie/allergen nutrition tags.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {stats && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5">
            <div className="text-[11px] font-bold uppercase text-emerald-700">HACCP Temp Compliance</div>
            <div className="text-xl font-black text-emerald-900 mt-1">{stats.tempCompliancePct}%</div>
            <div className="text-xs text-emerald-700 mt-0.5">{stats.openBreachesCount} open breach(es)</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] font-bold uppercase text-slate-500">Active Prep Batches</div>
            <div className="text-xl font-black text-slate-900 mt-1">{stats.activeBatchesCount}</div>
            <div className="text-xs text-rose-700 mt-0.5">{stats.expiredBatchesCount} expired pending disposal</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] font-bold uppercase text-slate-500">Hygiene Inspections</div>
            <div className="text-xl font-black text-slate-900 mt-1">{stats.hygieneChecklistsCount}</div>
            <div className="text-xs text-slate-500 mt-0.5">Shift checklists logged</div>
          </div>
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5">
            <div className="text-[11px] font-bold uppercase text-indigo-700">Nutrition Tagged Items</div>
            <div className="text-xl font-black text-indigo-900 mt-1">{stats.taggedNutritionCount}</div>
            <div className="text-xs text-indigo-700 mt-0.5">Allergens &amp; Kcal published</div>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}
      {toast && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {toast}
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'TEMP' as const, label: '1. HACCP Temperature Logs', icon: Thermometer },
          { id: 'BATCHES' as const, label: '2. Prep Timers & Shelf-Life Labels', icon: Clock },
          { id: 'HYGIENE' as const, label: '3. Shift Hygiene Checklists', icon: ClipboardCheck },
          { id: 'NUTRITION' as const, label: '4. Allergen & Calorie Matrix', icon: Flame },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer ${
                active ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* SUB-TAB 1: HACCP TEMPERATURE LOGS */}
      {subTab === 'TEMP' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <form onSubmit={handleLogTemp} className="xl:col-span-4 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Record Temperature Reading</h3>
            <input
              required
              value={equipmentName}
              onChange={(e) => setEquipmentName(e.target.value)}
              placeholder="Equipment Name (e.g. Walk-in Chiller #1)"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            <select
              value={zone}
              onChange={(e) => setZone(e.target.value as EquipmentZone)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
            >
              <option value="CHILLER">Walk-in Chiller (0°C to 4°C)</option>
              <option value="FREEZER">Deep Freezer (-25°C to -18°C)</option>
              <option value="HOT_HOLD">Hot Holding / Bain-Marie (63°C–95°C)</option>
              <option value="COOK_CORE">Cooked Core Temp (≥75°C)</option>
              <option value="DELIVERY_BOX">Hot Delivery Box (≥60°C)</option>
            </select>
            <input
              type="number"
              step="0.1"
              required
              value={tempC}
              onChange={(e) => setTempC(e.target.value)}
              placeholder="Measured Temperature (°C)"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            <button
              disabled={busy}
              type="submit"
              className="w-full py-2.5 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            >
              Log HACCP Reading
            </button>
          </form>

          <div id="haccp-temp-log-print" className="xl:col-span-8 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-slate-900">Cold-Chain &amp; Cooking Audit Log</h3>
              <button
                type="button"
                onClick={() => {
                  const el = document.getElementById('haccp-temp-log-print');
                  if (el) printElementInIsolation(el, { title: 'HACCP Temperature Compliance Log', pageSize: 'A4' });
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" /> Print A4 Audit Sheet
              </button>
            </div>
            {(overview?.temperatureLogs || []).length === 0 ? (
              <div className="text-xs text-slate-500 py-8 text-center">No temperature readings logged yet.</div>
            ) : (
              <div className="space-y-2">
                {(overview?.temperatureLogs || []).map((t) => (
                  <div key={t.id} className="rounded-lg border border-slate-200 p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-xs font-bold text-slate-900">{t.equipmentName}</span>{' '}
                        <span className="text-[11px] text-slate-500">
                          ({t.zone} · Safe {t.minSafeC}°C to {t.maxSafeC}°C)
                        </span>
                        <div className="text-[11px] text-slate-500">
                          Logged by {t.loggedBy} at {new Date(t.loggedAt).toLocaleString()}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-black text-slate-900">{t.tempC}°C</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            t.status === 'COMPLIANT'
                              ? 'bg-emerald-100 text-emerald-800'
                              : t.status === 'CORRECTED'
                              ? 'bg-indigo-100 text-indigo-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {t.status}
                        </span>
                      </div>
                    </div>
                    {t.correctiveAction && (
                      <div className="text-[11px] text-indigo-800 bg-indigo-50 rounded px-2.5 py-1">
                        <strong>Corrective Action:</strong> {t.correctiveAction}
                      </div>
                    )}
                    {t.status === 'BREACH_OPEN' && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {correctingLogId === t.id ? (
                          <>
                            <input
                              value={correctiveText}
                              onChange={(e) => setCorrectiveText(e.target.value)}
                              placeholder="Describe corrective action (e.g. moved stock to Chiller #2)"
                              className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                            />
                            <button
                              disabled={busy}
                              type="button"
                              onClick={() => void handleCorrectBreach(t.id)}
                              className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer"
                            >
                              Save Action
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setCorrectingLogId(t.id)}
                            className="px-3 py-1 rounded-lg bg-rose-600 text-white text-xs font-bold cursor-pointer"
                          >
                            Log Corrective Action
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 2: PREP BATCH TIMERS & LABELS */}
      {subTab === 'BATCHES' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <form onSubmit={handleCreateBatch} className="xl:col-span-4 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">New Prep Batch &amp; Shelf-Life Label</h3>
            <input
              required
              value={batchItemName}
              onChange={(e) => setBatchItemName(e.target.value)}
              placeholder="Prep Item (e.g. Chicken Tikka Marinade)"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            <input
              value={prepStation}
              onChange={(e) => setPrepStation(e.target.value)}
              placeholder="Kitchen Station"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                value={quantityLabel}
                onChange={(e) => setQuantityLabel(e.target.value)}
                placeholder="Qty / Container"
                className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
              />
              <input
                type="number"
                min={1}
                max={720}
                value={shelfLifeHours}
                onChange={(e) => setShelfLifeHours(e.target.value)}
                placeholder="Shelf Life (hrs)"
                className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
              />
            </div>
            <button
              disabled={busy}
              type="submit"
              className="w-full py-2.5 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            >
              Start Shelf-Life Timer &amp; Create Label
            </button>
          </form>

          <div className="xl:col-span-8 space-y-2.5">
            {(overview?.prepBatches || []).length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-xs text-slate-500">
                No prep batch timers active.
              </div>
            ) : (
              (overview?.prepBatches || []).map((b) => (
                <div key={b.id} id={`prep-label-${b.id}`} className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-black text-slate-900">{b.batchCode}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          b.status === 'ACTIVE'
                            ? 'bg-emerald-100 text-emerald-800'
                            : b.status === 'EXPIRED'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {b.status}
                      </span>
                      <span className="text-xs font-bold text-slate-900">{b.itemName}</span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {b.prepStation} · {b.quantityLabel} · Prepared by {b.preparedBy}
                    </div>
                    <div className="text-[11px] font-mono text-slate-700 mt-0.5">
                      Use By: <strong>{new Date(b.expiresAt).toLocaleString()}</strong> ({b.shelfLifeHours}h)
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const el = document.getElementById(`prep-label-${b.id}`);
                        if (el) printElementInIsolation(el, { title: `Prep Label ${b.batchCode}`, pageSize: '80mm' });
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" /> 80mm Label
                    </button>
                    {b.status !== 'DISCARDED' && (
                      <button
                        disabled={busy}
                        type="button"
                        onClick={() => void handleDiscardBatch(b.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Discard
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: SHIFT HYGIENE CHECKLISTS */}
      {subTab === 'HYGIENE' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <form onSubmit={handleSubmitHygiene} className="xl:col-span-6 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-slate-900">Shift Hygiene Inspection</h3>
              <select
                value={shiftType}
                onChange={(e) => setShiftType(e.target.value as 'OPENING' | 'MID_SHIFT' | 'CLOSING')}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
              >
                <option value="OPENING">Opening Shift</option>
                <option value="MID_SHIFT">Mid-Shift Audit</option>
                <option value="CLOSING">Closing Sanitation</option>
              </select>
            </div>
            <div className="space-y-2">
              {hygieneItems.map((it, idx) => (
                <label key={it.code} className="flex items-center gap-2.5 text-xs text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={it.passed}
                    onChange={(e) =>
                      setHygieneItems((prev) => prev.map((x, i) => (i === idx ? { ...x, passed: e.target.checked } : x)))
                    }
                    className="rounded border-slate-300"
                  />
                  {it.label}
                </label>
              ))}
            </div>
            <input
              value={hygieneNotes}
              onChange={(e) => setHygieneNotes(e.target.value)}
              placeholder="Supervisor inspection notes (optional)"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            <button
              disabled={busy}
              type="submit"
              className="w-full py-2.5 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            >
              Submit Hygiene Inspection
            </button>
          </form>

          <div className="xl:col-span-6 space-y-2.5">
            {(overview?.hygieneChecklists || []).length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-xs text-slate-500">
                No hygiene checklists submitted yet.
              </div>
            ) : (
              (overview?.hygieneChecklists || []).map((c) => (
                <div key={c.id} className="rounded-xl border border-slate-200 bg-white p-3.5 flex items-center justify-between">
                  <div>
                    <div className="text-xs font-bold text-slate-900">
                      {c.shiftType} · {c.checkDate}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Inspector: {c.inspectorName} {c.notes ? `· ${c.notes}` : ''}
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-full text-xs font-black ${
                      c.passed ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                    }`}
                  >
                    {c.scorePct}% ({c.passed ? 'PASS' : 'FAIL'})
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 4: ALLERGEN & CALORIE MATRIX */}
      {subTab === 'NUTRITION' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <form onSubmit={handleSaveNutrition} className="xl:col-span-5 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Tag Menu Allergens &amp; Calories</h3>
            <select
              value={selectedMenuId}
              onChange={(e) => setSelectedMenuId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
            >
              {catalog.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <div>
              <div className="text-[11px] font-bold uppercase text-slate-500 mb-1.5">Contains Allergens</div>
              <div className="flex flex-wrap gap-1.5">
                {ALLERGEN_LIST.map((code) => {
                  const active = selectedAllergens.includes(code);
                  return (
                    <button
                      key={code}
                      type="button"
                      onClick={() =>
                        setSelectedAllergens((prev) =>
                          prev.includes(code) ? prev.filter((x) => x !== code) : [...prev, code]
                        )
                      }
                      className={`px-2.5 py-1 rounded-full text-[11px] font-bold cursor-pointer ${
                        active ? 'bg-rose-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {code}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="grid grid-cols-4 gap-2">
              <div>
                <label className="block text-[10px] font-bold text-slate-500">Kcal</label>
                <input
                  type="number"
                  value={caloriesKcal}
                  onChange={(e) => setCaloriesKcal(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500">Protein (g)</label>
                <input
                  type="number"
                  step="0.1"
                  value={proteinG}
                  onChange={(e) => setProteinG(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500">Carbs (g)</label>
                <input
                  type="number"
                  step="0.1"
                  value={carbsG}
                  onChange={(e) => setCarbsG(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500">Fat (g)</label>
                <input
                  type="number"
                  step="0.1"
                  value={fatG}
                  onChange={(e) => setFatG(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                />
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs font-bold text-emerald-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={halalCertified}
                  onChange={(e) => setHalalCertified(e.target.checked)}
                />
                100% Halal Certified
              </label>
              <select
                value={spiceLevel}
                onChange={(e) => setSpiceLevel(e.target.value as 'MILD' | 'MEDIUM' | 'HOT' | 'EXTRA_HOT')}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
              >
                <option value="MILD">Mild</option>
                <option value="MEDIUM">Medium</option>
                <option value="HOT">Hot</option>
                <option value="EXTRA_HOT">Extra Hot</option>
              </select>
            </div>
            <button
              disabled={busy}
              type="submit"
              className="w-full py-2.5 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            >
              Save Allergen &amp; Nutrition Profile
            </button>
          </form>

          <div className="xl:col-span-7 space-y-2.5">
            {(overview?.allergenMatrix || []).length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-xs text-slate-500">
                No menu items tagged yet. Select an item on the left to publish SFDA/PFA calorie &amp; allergen info.
              </div>
            ) : (
              (overview?.allergenMatrix || []).map((n) => (
                <div key={n.menuItemId} className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-slate-900">{n.menuItemName}</span>
                    <span className="font-mono text-xs font-black text-indigo-800">{n.caloriesKcal} kcal</span>
                  </div>
                  <div className="text-xs text-slate-600">
                    P: {n.proteinG}g · C: {n.carbsG}g · F: {n.fatG}g · Spice: {n.spiceLevel} ·{' '}
                    {n.halalCertified ? 'Halal Certified' : 'Standard'}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {n.allergens.length === 0 ? (
                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-bold">
                        Allergen-Free
                      </span>
                    ) : (
                      n.allergens.map((a) => (
                        <span key={a} className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-bold">
                          {a}
                        </span>
                      ))
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
