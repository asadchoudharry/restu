import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChefHat,
  Camera,
  Download,
  FlaskConical,
  Plus,
  Save,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  RecipeChannelScope,
  RecipeComponent,
  RecipeUsageUnit,
  SubRecipeBatch,
  SystemContextPayload,
} from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';

interface SmartRecipeBomTaggerProps {
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
}

interface DraftBomLine {
  sourceType: 'RAW' | 'SUB_RECIPE';
  targetId: string;
  displayQty: number;
  usageUnit: RecipeUsageUnit;
  trimLossPct: number;
  channelScope: RecipeChannelScope;
  prepNote: string;
}

function toBaseQty(qty: number, unit: RecipeUsageUnit): number {
  if (unit === 'g' || unit === 'ml') return qty / 1000;
  return qty;
}

export const SmartRecipeBomTagger: React.FC<SmartRecipeBomTaggerProps> = ({ ctx, onRefresh }) => {
  const [subTab, setSubTab] = useState<'BOM_TAGGER' | 'SUB_RECIPES'>('BOM_TAGGER');
  const [missingOnly, setMissingOnly] = useState(false);
  const [dishSearch, setDishSearch] = useState('');
  const [selectedDishId, setSelectedDishId] = useState<string>(ctx.catalog[0]?.id || '');
  const [pickerSearch, setPickerSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const subRecipes: SubRecipeBatch[] = ctx.subRecipes || [];

  const notify = (kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => setToast(null), 5000);
  };

  const handleUploadRecipeImage = async (targetType: 'MENU_ITEM' | 'SUB_RECIPE', targetId: string, file: File | null) => {
    if (!file) return;
    if (file.size > 2.5 * 1024 * 1024) {
      notify('err', 'Photo must be under 2.5 MB (PNG/JPEG/WEBP).');
      return;
    }
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('targetType', targetType);
      form.append('targetId', targetId);
      const res = await fetch('/api/v1/media/upload', { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) {
        notify('err', data.message || data.error || 'Image upload failed.');
        return;
      }
      if (data.context) onRefresh(data.context);
      notify('ok', targetType === 'MENU_ITEM' ? 'Dish photo uploaded & live across POS/Waiter/Recipes.' : 'Sub-recipe photo uploaded.');
    } finally {
      setBusy(false);
    }
  };

  const selectedDish = useMemo(
    () => ctx.catalog.find((m) => m.id === selectedDishId) || ctx.catalog[0],
    [ctx.catalog, selectedDishId]
  );

  const buildDraftFromDish = (recipe: RecipeComponent[] = []): DraftBomLine[] =>
    recipe.map((rc) => {
      const isSub = rc.sourceType === 'SUB_RECIPE' || Boolean(rc.subRecipeId);
      const ing = ctx.ingredients.find((i) => i.id === rc.ingredientId);
      const defaultUnit: RecipeUsageUnit = rc.usageUnit || (ing?.unit === 'kg' ? 'g' : ing?.unit === 'ltr' ? 'ml' : 'pcs');
      const displayQty =
        rc.displayQty !== undefined
          ? rc.displayQty
          : defaultUnit === 'g' || defaultUnit === 'ml'
            ? Number((rc.qtyPerUnit * 1000).toFixed(2))
            : rc.qtyPerUnit;
      return {
        sourceType: isSub ? 'SUB_RECIPE' : 'RAW',
        targetId: isSub ? (rc.subRecipeId || rc.ingredientId) : rc.ingredientId,
        displayQty,
        usageUnit: defaultUnit,
        trimLossPct: rc.trimLossPct ?? (rc.yieldPct ? Math.max(0, 100 - rc.yieldPct) : 0),
        channelScope: rc.channelScope || 'ALL',
        prepNote: rc.prepNote || '',
      };
    });

  const [draftLines, setDraftLines] = useState<DraftBomLine[]>(() =>
    buildDraftFromDish(selectedDish?.recipe || [])
  );

  const handleSelectDish = (dishId: string) => {
    setSelectedDishId(dishId);
    const found = ctx.catalog.find((m) => m.id === dishId);
    setDraftLines(buildDraftFromDish(found?.recipe || []));
  };

  const missingRecipeCount = useMemo(
    () => ctx.catalog.filter((m) => !m.recipe || m.recipe.length === 0).length,
    [ctx.catalog]
  );

  const filteredDishes = useMemo(() => {
    const q = dishSearch.trim().toLowerCase();
    return ctx.catalog.filter((m) => {
      if (missingOnly && m.recipe && m.recipe.length > 0) return false;
      if (!q) return true;
      return m.name.toLowerCase().includes(q) || (m.code || '').toLowerCase().includes(q) || m.category.toLowerCase().includes(q);
    });
  }, [ctx.catalog, missingOnly, dishSearch]);

  const unifiedPickerOptions = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    const rawOpts = ctx.ingredients.map((i, idx) => ({
      sourceType: 'RAW' as const,
      id: i.id,
      code: i.code || `ING-${String(idx + 1).padStart(3, '0')}`,
      label: `${i.code || `ING-${String(idx + 1).padStart(3, '0')}`} | ${i.name} (${i.unit})`,
      unit: i.unit,
      costPaisa: i.avgCostPaisa,
      defaultTrim: i.defaultTrimLossPct ?? 0,
    }));
    const subOpts = subRecipes.map((s) => ({
      sourceType: 'SUB_RECIPE' as const,
      id: s.id,
      code: s.code,
      label: `[BATCH] ${s.code} | ${s.name} (${s.batchUnit})`,
      unit: s.batchUnit,
      costPaisa: s.computedUnitCostPaisa,
      defaultTrim: 0,
    }));
    return [...subOpts, ...rawOpts].filter((o) => !q || o.label.toLowerCase().includes(q));
  }, [ctx.ingredients, subRecipes, pickerSearch]);

  const addDraftLine = (opt: (typeof unifiedPickerOptions)[number]) => {
    const defaultUnit: RecipeUsageUnit = opt.unit === 'kg' ? 'g' : opt.unit === 'ltr' ? 'ml' : 'pcs';
    setDraftLines((prev) => [
      ...prev,
      {
        sourceType: opt.sourceType,
        targetId: opt.id,
        displayQty: defaultUnit === 'pcs' ? 1 : 100,
        usageUnit: defaultUnit,
        trimLossPct: opt.defaultTrim,
        channelScope: 'ALL',
        prepNote: '',
      },
    ]);
  };

  const cogsMetrics = useMemo(() => {
    const ingMap = new Map(ctx.ingredients.map((i) => [i.id, i]));
    const subMap = new Map(subRecipes.map((s) => [s.id, s]));
    let dineInPaisa = 0;
    let deliveryPaisa = 0;

    for (const line of draftLines) {
      const baseQty = toBaseQty(line.displayQty, line.usageUnit);
      const yieldFactor = Math.max(0.4, (100 - Math.min(60, Math.max(0, line.trimLossPct))) / 100);
      const effQty = baseQty / yieldFactor;
      const unitCostPaisa =
        line.sourceType === 'SUB_RECIPE'
          ? (subMap.get(line.targetId)?.computedUnitCostPaisa ?? 0)
          : (ingMap.get(line.targetId)?.avgCostPaisa ?? 0);
      const lineCost = Math.round(effQty * unitCostPaisa);

      if (line.channelScope === 'ALL' || line.channelScope === 'DINE_IN_ONLY') dineInPaisa += lineCost;
      if (line.channelScope === 'ALL' || line.channelScope === 'TAKEAWAY_DELIVERY' || line.channelScope === 'DELIVERY_ONLY') {
        deliveryPaisa += lineCost;
      }
    }
    const price = selectedDish?.pricePaisa || 1;
    return {
      dineInPaisa,
      deliveryPaisa,
      dineInPct: Number(((dineInPaisa / price) * 100).toFixed(1)),
      deliveryPct: Number(((deliveryPaisa / price) * 100).toFixed(1)),
    };
  }, [draftLines, ctx.ingredients, subRecipes, selectedDish]);

  const handleSaveBom = async () => {
    if (!selectedDish) return;
    setBusy(true);
    try {
      const r = await fetch('/api/v1/recipes/bom-save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itemId: selectedDish.id,
          recipe: draftLines.map((l) => ({
            ingredientId: l.targetId,
            subRecipeId: l.sourceType === 'SUB_RECIPE' ? l.targetId : undefined,
            sourceType: l.sourceType,
            usageUnit: l.usageUnit,
            displayQty: l.displayQty,
            qtyPerUnit: toBaseQty(l.displayQty, l.usageUnit),
            trimLossPct: l.trimLossPct,
            channelScope: l.channelScope,
            prepNote: l.prepNote,
          })),
        }),
      });
      const data = await r.json();
      if (!r.ok) notify('err', data.message || data.error || 'Failed to save recipe BOM.');
      else {
        if (data.context) onRefresh(data.context as SystemContextPayload);
        notify('ok', `Saved ${draftLines.length} recipe BOM line(s) for ${selectedDish.name}.`);
      }
    } finally {
      setBusy(false);
    }
  };

  // --- Sub-Recipe Batch Creator State ---
  const [subCode, setSubCode] = useState(`SUB-${String(subRecipes.length + 1).padStart(3, '0')}`);
  const [subName, setSubName] = useState('');
  const [subOutputQty, setSubOutputQty] = useState('5');
  const [subOutputUnit, setSubOutputUnit] = useState<'kg' | 'ltr' | 'pcs'>('kg');
  const [subComponents, setSubComponents] = useState<
    Array<{ ingredientId: string; displayQty: number; usageUnit: RecipeUsageUnit; trimLossPct: number }>
  >(() =>
    ctx.ingredients[0]
      ? [{ ingredientId: ctx.ingredients[0].id, displayQty: 1000, usageUnit: 'g', trimLossPct: 5 }]
      : []
  );

  const handleSaveSubRecipe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subName.trim()) return;
    setBusy(true);
    try {
      const r = await fetch('/api/v1/recipes/sub-recipes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: subCode,
          name: subName,
          batchOutputQty: Number(subOutputQty) || 1,
          batchUnit: subOutputUnit,
          components: subComponents,
        }),
      });
      const data = await r.json();
      if (!r.ok) notify('err', data.message || data.error || 'Could not save sub-recipe.');
      else {
        if (data.context) onRefresh(data.context as SystemContextPayload);
        notify('ok', `Saved Sub-Recipe ${data.subRecipe.code} (${formatPKR(data.subRecipe.computedUnitCostPaisa)}/${data.subRecipe.batchUnit}).`);
        setSubName('');
        setSubCode(`SUB-${String((data.context?.subRecipes?.length || subRecipes.length + 1) + 1).padStart(3, '0')}`);
      }
    } finally {
      setBusy(false);
    }
  };

  // Direct Excel Upload shortcut wired to /api/v1/import
  const handleQuickUploadRecipeExcel = async (file: File) => {
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const valRes = await fetch('/api/v1/import/validate', { method: 'POST', body: fd });
      const valData = await valRes.json();
      if (!valRes.ok || !valData.canCommit) {
        notify('err', valData.errors?.[0]?.message || valData.message || 'Excel file has validation errors. Open Excel Import Hub for full details.');
        return;
      }
      const comRes = await fetch('/api/v1/import/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ validationToken: valData.validationToken, duplicateStrategy: 'UPSERT', postAccountingJournals: true }),
      });
      const comData = await comRes.json();
      if (!comRes.ok) {
        notify('err', comData.message || 'Could not commit recipe Excel.');
        return;
      }
      const ctxRes = await fetch('/api/v1/session/context');
      if (ctxRes.ok) onRefresh((await ctxRes.json()) as SystemContextPayload);
      notify('ok', `Uploaded & committed ${comData.batch?.rowsInserted ?? 0} new / ${comData.batch?.rowsUpdated ?? 0} updated recipe rows.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-[#E5E7EB] p-4 sm:p-5 space-y-4">
      {/* Top Bar with Sub-Tabs + Direct Excel Shortcuts */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-200">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('BOM_TAGGER')}
            className={`min-h-[40px] px-3.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer ${
              subTab === 'BOM_TAGGER' ? 'bg-[#4338CA] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <ChefHat className="w-4 h-4" /> Multi-Ingredient Recipe BOM Tagger
          </button>
          <button
            type="button"
            onClick={() => setSubTab('SUB_RECIPES')}
            className={`min-h-[40px] px-3.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer ${
              subTab === 'SUB_RECIPES' ? 'bg-[#4338CA] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <FlaskConical className="w-4 h-4" /> Sub-Recipes / Prep Batches ({subRecipes.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/api/v1/import/templates/recipes_bundle/download?mode=export_live"
            className="min-h-[40px] px-3.5 rounded-xl bg-[#C8F546] hover:brightness-95 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" /> Download Recipe Excel
          </a>
          <label className="min-h-[40px] px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer">
            <Upload className="w-3.5 h-3.5" /> Upload Updated Recipe Excel
            <input
              type="file"
              accept=".xlsx,.csv"
              className="hidden"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleQuickUploadRecipeExcel(f);
                e.target.value = '';
              }}
            />
          </label>
        </div>
      </div>

      {toast && (
        <div
          className={`px-3.5 py-2.5 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
            toast.kind === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {toast.kind === 'ok' ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <AlertTriangle className="w-4 h-4 text-rose-600" />}
          <span>{toast.text}</span>
        </div>
      )}

      {subTab === 'BOM_TAGGER' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Dish Selector + Missing Recipe Filter Chip */}
          <div className="lg:col-span-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={dishSearch}
                  onChange={(e) => setDishSearch(e.target.value)}
                  placeholder="Search menu dish..."
                  className="w-full h-9 pl-8 pr-3 rounded-xl border border-slate-300 text-xs"
                />
              </div>
              <button
                type="button"
                onClick={() => setMissingOnly((v) => !v)}
                className={`h-9 px-2.5 rounded-xl text-[11px] font-extrabold border cursor-pointer shrink-0 ${
                  missingOnly
                    ? 'bg-rose-600 text-white border-rose-600'
                    : 'bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100'
                }`}
              >
                Missing Recipe ({missingRecipeCount})
              </button>
            </div>

            <div className="space-y-1.5 max-h-[420px] overflow-y-auto pr-1">
              {filteredDishes.map((dish) => {
                const active = dish.id === selectedDish?.id;
                const count = dish.recipe?.length || 0;
                return (
                  <button
                    key={dish.id}
                    type="button"
                    onClick={() => handleSelectDish(dish.id)}
                    className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer ${
                      active ? 'bg-indigo-50 border-[#4338CA]' : 'bg-[#F8F9FB] border-[#E5E7EB] hover:bg-slate-100'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-slate-900 truncate">{dish.name}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                          count === 0 ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {count === 0 ? 'MISSING' : `${count} items`}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {dish.category} · {formatPKR(dish.pricePaisa)}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right: Unlimited BOM Tagger + Live Dine-In vs Delivery COGS Meter */}
          <div className="lg:col-span-8 space-y-4">
            {selectedDish && (
              <>
                <div className="p-4 rounded-xl bg-[#F8F9FB] border border-[#E5E7EB] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="relative group shrink-0">
                      {selectedDish.imageUrl ? (
                        <img
                          src={selectedDish.imageUrl}
                          alt={selectedDish.name}
                          className="w-14 h-14 rounded-xl object-cover border border-slate-200 bg-white"
                        />
                      ) : (
                        <div className="w-14 h-14 rounded-xl bg-white border border-dashed border-slate-300 flex items-center justify-center text-slate-400">
                          <Camera className="w-5 h-5" />
                        </div>
                      )}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm font-extrabold text-slate-900">{selectedDish.name}</h3>
                        <label className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-300 hover:bg-slate-100 text-[10px] font-bold text-slate-700 cursor-pointer">
                          <Camera className="w-3 h-3 text-emerald-600" />
                          <span>Upload Dish Photo</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            className="hidden"
                            disabled={busy}
                            onChange={(e) => {
                              void handleUploadRecipeImage('MENU_ITEM', selectedDish.id, e.target.files?.[0] || null);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Selling Price: <strong className="text-slate-900">{formatPKR(selectedDish.pricePaisa)}</strong> · Tagged Lines: <strong>{draftLines.length}</strong>
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
                    <div className="px-3 py-1.5 rounded-lg bg-white border border-slate-200">
                      <p className="text-[10px] text-slate-500 uppercase font-sans font-bold">Dine-In COGS</p>
                      <p className={`font-extrabold ${cogsMetrics.dineInPct > 42 ? 'text-rose-700' : 'text-emerald-700'}`}>
                        {formatPKR(cogsMetrics.dineInPaisa)} ({cogsMetrics.dineInPct}%)
                      </p>
                    </div>
                    <div className="px-3 py-1.5 rounded-lg bg-white border border-slate-200">
                      <p className="text-[10px] text-slate-500 uppercase font-sans font-bold">Delivery COGS</p>
                      <p className={`font-extrabold ${cogsMetrics.deliveryPct > 42 ? 'text-rose-700' : 'text-indigo-700'}`}>
                        {formatPKR(cogsMetrics.deliveryPaisa)} ({cogsMetrics.deliveryPct}%)
                      </p>
                    </div>
                  </div>
                </div>

                {/* Quick Add Raw or [BATCH] Sub-Recipe */}
                <div className="space-y-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      value={pickerSearch}
                      onChange={(e) => setPickerSearch(e.target.value)}
                      placeholder="Search & click to add Raw Ingredient or [BATCH] Sub-Recipe..."
                      className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-300 text-xs"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                    {unifiedPickerOptions.slice(0, 12).map((opt) => (
                      <button
                        key={`${opt.sourceType}-${opt.id}`}
                        type="button"
                        onClick={() => addDraftLine(opt)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border inline-flex items-center gap-1 cursor-pointer ${
                          opt.sourceType === 'SUB_RECIPE'
                            ? 'bg-indigo-50 border-indigo-200 text-[#4338CA] hover:bg-indigo-100'
                            : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-50'
                        }`}
                      >
                        <Plus className="w-3 h-3" /> {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Tagged Recipe Lines Table */}
                <div className="overflow-x-auto border border-[#E5E7EB] rounded-xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F8F9FB] text-slate-600 font-bold uppercase text-[10px]">
                      <tr>
                        <th className="px-2.5 py-2">Ingredient / Batch</th>
                        <th className="px-2.5 py-2 w-24">Qty</th>
                        <th className="px-2.5 py-2 w-24">Unit</th>
                        <th className="px-2.5 py-2 w-20">Trim %</th>
                        <th className="px-2.5 py-2 w-36">Channel Scope</th>
                        <th className="px-2.5 py-2 w-10"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {draftLines.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                            No ingredients tagged yet. Click any ingredient or [BATCH] sub-recipe pill above to add.
                          </td>
                        </tr>
                      ) : (
                        draftLines.map((line, idx) => {
                          const label =
                            line.sourceType === 'SUB_RECIPE'
                              ? `[BATCH] ${subRecipes.find((s) => s.id === line.targetId)?.name || line.targetId}`
                              : ctx.ingredients.find((i) => i.id === line.targetId)?.name || line.targetId;
                          return (
                            <tr key={`${line.targetId}-${idx}`}>
                              <td className="px-2.5 py-2 font-semibold text-slate-900">{label}</td>
                              <td className="px-2.5 py-2">
                                <input
                                  type="number"
                                  step="0.5"
                                  min="0.01"
                                  value={line.displayQty}
                                  onChange={(e) =>
                                    setDraftLines((prev) =>
                                      prev.map((p, i) => (i === idx ? { ...p, displayQty: Number(e.target.value) || 0 } : p))
                                    )
                                  }
                                  className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-xs font-mono"
                                />
                              </td>
                              <td className="px-2.5 py-2">
                                <select
                                  value={line.usageUnit}
                                  onChange={(e) =>
                                    setDraftLines((prev) =>
                                      prev.map((p, i) => (i === idx ? { ...p, usageUnit: e.target.value as RecipeUsageUnit } : p))
                                    )
                                  }
                                  className="rounded-lg border border-slate-300 px-2 py-1 text-xs bg-white"
                                >
                                  <option value="g">g</option>
                                  <option value="kg">kg</option>
                                  <option value="ml">ml</option>
                                  <option value="ltr">ltr</option>
                                  <option value="pcs">pcs</option>
                                </select>
                              </td>
                              <td className="px-2.5 py-2">
                                <input
                                  type="number"
                                  min="0"
                                  max="60"
                                  value={line.trimLossPct}
                                  onChange={(e) =>
                                    setDraftLines((prev) =>
                                      prev.map((p, i) => (i === idx ? { ...p, trimLossPct: Number(e.target.value) || 0 } : p))
                                    )
                                  }
                                  className="w-16 rounded-lg border border-slate-300 px-2 py-1 text-xs font-mono"
                                />
                              </td>
                              <td className="px-2.5 py-2">
                                <select
                                  value={line.channelScope}
                                  onChange={(e) =>
                                    setDraftLines((prev) =>
                                      prev.map((p, i) => (i === idx ? { ...p, channelScope: e.target.value as RecipeChannelScope } : p))
                                    )
                                  }
                                  className="rounded-lg border border-slate-300 px-2 py-1 text-[11px] bg-white"
                                >
                                  <option value="ALL">ALL</option>
                                  <option value="DINE_IN_ONLY">DINE_IN_ONLY</option>
                                  <option value="TAKEAWAY_DELIVERY">TAKEAWAY_DELIVERY</option>
                                  <option value="DELIVERY_ONLY">DELIVERY_ONLY</option>
                                </select>
                              </td>
                              <td className="px-2.5 py-2 text-right">
                                <button
                                  type="button"
                                  onClick={() => setDraftLines((prev) => prev.filter((_, i) => i !== idx))}
                                  className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSaveBom()}
                    className="min-h-[44px] px-5 rounded-xl bg-[#4338CA] hover:bg-indigo-800 text-white text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Save className="w-4 h-4" /> Save Recipe BOM for {selectedDish.name}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
        /* SUB-RECIPES / PREP BATCHES SUB-TAB */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form onSubmit={handleSaveSubRecipe} className="lg:col-span-6 p-4 rounded-xl border border-[#E5E7EB] bg-[#F8F9FB] space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Create / Update Prep Batch (Sub-Recipe)</h3>
            <div className="grid grid-cols-3 gap-2">
              <input value={subCode} onChange={(e) => setSubCode(e.target.value)} placeholder="SUB-001" required className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs font-mono bg-white" />
              <input value={subName} onChange={(e) => setSubName(e.target.value)} placeholder="e.g. Karahi Masala Gravy" required className="col-span-2 rounded-lg border border-slate-300 px-2.5 py-2 text-xs bg-white" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs font-semibold text-slate-700">
                Batch Yield Output Qty
                <input type="number" step="0.5" min="0.1" value={subOutputQty} onChange={(e) => setSubOutputQty(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white" />
              </label>
              <label className="text-xs font-semibold text-slate-700">
                Batch Unit
                <select value={subOutputUnit} onChange={(e) => setSubOutputUnit(e.target.value as 'kg' | 'ltr' | 'pcs')} className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white">
                  <option value="kg">kg</option>
                  <option value="ltr">ltr</option>
                  <option value="pcs">pcs</option>
                </select>
              </label>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700">Raw Ingredients in Batch</span>
                <button
                  type="button"
                  onClick={() =>
                    ctx.ingredients[0] &&
                    setSubComponents((prev) => [...prev, { ingredientId: ctx.ingredients[0].id, displayQty: 500, usageUnit: 'g', trimLossPct: 0 }])
                  }
                  className="text-xs font-bold text-[#4338CA] hover:underline cursor-pointer"
                >
                  + Add Row
                </button>
              </div>
              {subComponents.map((c, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                  <select
                    value={c.ingredientId}
                    onChange={(e) => setSubComponents((prev) => prev.map((p, i) => (i === idx ? { ...p, ingredientId: e.target.value } : p)))}
                    className="col-span-6 rounded-lg border border-slate-300 px-2 py-1.5 text-xs bg-white"
                  >
                    {ctx.ingredients.map((ing) => (
                      <option key={ing.id} value={ing.id}>{ing.name} ({ing.unit})</option>
                    ))}
                  </select>
                  <input
                    type="number"
                    value={c.displayQty}
                    onChange={(e) => setSubComponents((prev) => prev.map((p, i) => (i === idx ? { ...p, displayQty: Number(e.target.value) || 0 } : p)))}
                    className="col-span-3 rounded-lg border border-slate-300 px-2 py-1.5 text-xs bg-white font-mono"
                  />
                  <select
                    value={c.usageUnit}
                    onChange={(e) => setSubComponents((prev) => prev.map((p, i) => (i === idx ? { ...p, usageUnit: e.target.value as RecipeUsageUnit } : p)))}
                    className="col-span-2 rounded-lg border border-slate-300 px-1.5 py-1.5 text-xs bg-white"
                  >
                    <option value="g">g</option>
                    <option value="kg">kg</option>
                    <option value="ml">ml</option>
                    <option value="ltr">ltr</option>
                    <option value="pcs">pcs</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => setSubComponents((prev) => prev.filter((_, i) => i !== idx))}
                    className="col-span-1 text-rose-600 cursor-pointer flex justify-center"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
            <button disabled={busy} type="submit" className="w-full min-h-[44px] rounded-xl bg-[#4338CA] text-white text-xs font-extrabold cursor-pointer">
              Save Prep Batch &amp; Compute Unit Cost
            </button>
          </form>

          <div className="lg:col-span-6 space-y-2.5">
            <h3 className="text-sm font-extrabold text-slate-900">Saved Sub-Recipes / Prep Batches</h3>
            {subRecipes.length === 0 ? (
              <p className="text-xs text-slate-500">No prep batches created yet. Create Karahi Masala or Garlic Mayo on the left, or import Sheet 03 via Excel.</p>
            ) : (
              subRecipes.map((sr) => (
                <div key={sr.id} className="p-3.5 rounded-xl border border-[#E5E7EB] bg-white flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-extrabold text-slate-900">
                      <span className="font-mono text-[#4338CA] mr-1.5">{sr.code}</span>
                      {sr.name}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Yield: {sr.batchOutputQty} {sr.batchUnit} · {sr.components.length} raw ingredient(s)
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono text-xs font-extrabold">
                    {formatPKR(sr.computedUnitCostPaisa)} / {sr.batchUnit}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
