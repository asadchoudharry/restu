import { sectionTabNames } from '../lib/menu-sections.ts';
import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Calculator,
  Check,
  History,
  Minus,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Scale,
  Search,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type {
  Ingredient,
  MenuItem,
  RecipeComponent,
  SystemContextPayload,
} from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';
import { printRecipeCardA4, printRecipeCardThermal } from '../utils/recipePrint.ts';
import { receiptPrinterFor } from '../utils/transferPrint.ts';
import { SmartRecipeBomTagger } from './SmartRecipeBomTagger.tsx';
import {
  clampTrimLossPct,
  clampWastageBufferPct,
  clampYieldPct,
  computeMandiFluctuationImpact,
  computeRecipeCosting,
  normalizeRecipeYieldQty,
  rescaleRecipeComponents,
  resolveLineTrimLossPct,
  type DishCostingBreakdown,
  type RecipeYieldUnit,
} from '../lib/recipe-costing.ts';

interface RecipeCostingCalculatorProps {
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
  notify: (msg: string) => void;
}

const SEGMENT_COLORS = [
  'bg-emerald-600',
  'bg-slate-700',
  'bg-amber-500',
  'bg-sky-600',
  'bg-rose-500',
  'bg-slate-400',
];

const YIELD_UNITS: RecipeYieldUnit[] = ['portions', 'servings', 'plates', 'trays', 'kg', 'ltr'];

function formatQty(val: number): string {
  if (!Number.isFinite(val)) return '0';
  if (Number.isInteger(val)) return String(val);
  return Number(val.toFixed(3)).toString();
}

function printBatchPrepSheet(
  branchName: string,
  breakdown: DishCostingBreakdown
) {
  if (typeof document === 'undefined') return;
  const rowsHtml = breakdown.lines
    .map(
      (line) => `
      <tr>
        <td style="padding:8px 6px;border-bottom:1px solid #e2e8f0;font-weight:600;">
          ${line.name}${line.prepNote ? `<div style="font-size:11px;color:#64748b;font-weight:400;">${line.prepNote}</div>` : ''}${line.fromComboSlot ? `<div style="font-size:11px;color:#64748b;font-weight:400;">${line.fromComboSlot}</div>` : ''}
        </td>
        <td style="padding:8px 6px;border-bottom:1px solid #e2e8f0;text-align:right;font-family:monospace;">${formatQty(line.scaledRawQty)} ${line.unit}</td>
        <td style="padding:8px 6px;border-bottom:1px solid #e2e8f0;text-align:right;font-family:monospace;">${line.yieldPct}%</td>
        <td style="padding:8px 6px;border-bottom:1px solid #e2e8f0;text-align:right;font-family:monospace;font-weight:700;">${formatQty(line.scaledEffectiveQty)} ${line.unit}</td>
        <td style="padding:8px 6px;border-bottom:1px solid #e2e8f0;text-align:right;font-family:monospace;">${formatPKR(line.unitCostPaisa)}/${line.unit}</td>
        <td style="padding:8px 6px;border-bottom:1px solid #e2e8f0;text-align:right;font-family:monospace;font-weight:700;">${formatPKR(line.scaledLineCostPaisa)}</td>
        <td style="padding:8px 6px;border-bottom:1px solid #e2e8f0;text-align:right;font-family:monospace;color:${line.hasEnoughStock ? '#047857' : '#b45309'};">
          ${line.hasEnoughStock ? `OK (${formatQty(line.stockOnHand)} ${line.unit})` : `SHORT ${formatQty(line.stockShortageQty)} ${line.unit}`}
        </td>
      </tr>`
    )
    .join('');

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Batch Prep Sheet — ${breakdown.itemName}</title>
  <style>
    @page { size: A4; margin: 14mm; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0f172a; margin: 0; font-size: 13px; }
    .hdr { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 14px; }
    .meta { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 16px; background: #f8fafc; border: 1px solid #e2e8f0; padding: 10px 12px; border-radius: 6px; }
    .meta div span { display: block; font-size: 11px; color: #64748b; }
    .meta div strong { font-family: monospace; font-size: 15px; }
    table { width: 100%; border-collapse: collapse; }
    th { text-align: left; font-size: 11px; color: #475569; border-bottom: 2px solid #cbd5e1; padding: 7px 6px; }
    th.num { text-align: right; }
    .foot { margin-top: 16px; display: flex; justify-content: space-between; font-size: 11px; color: #64748b; }
  </style>
</head>
<body>
  <div class="hdr">
    <div>
      <div style="font-size:11px;color:#059669;font-weight:700;">KITCHEN BATCH PREP &amp; COSTING SHEET</div>
      <h1 style="margin:3px 0 2px;font-size:20px;">${breakdown.itemName}</h1>
      <div style="font-size:12px;color:#475569;">${branchName} · ${breakdown.category} · Printed ${new Date().toLocaleString()}</div>
    </div>
    <div style="text-align:right;font-family:monospace;">
      <div style="font-size:12px;color:#475569;">Base Recipe: ${formatQty(breakdown.baseYieldQty)} ${breakdown.yieldUnit}</div>
      <div style="font-size:18px;font-weight:700;">Target Batch: ${formatQty(breakdown.targetBatchQty)} ${breakdown.yieldUnit}</div>
      <div style="font-size:12px;color:#059669;font-weight:700;">Scale Factor: ${breakdown.scaleFactor}x</div>
    </div>
  </div>
  <div class="meta">
    <div><span>Total Batch COGS</span><strong>${formatPKR(breakdown.batchRecipeCostPaisa)}</strong></div>
    <div><span>Cost / Single Unit</span><strong>${formatPKR(breakdown.recipeCostPaisa)}</strong></div>
    <div><span>Food Cost % / Margin</span><strong>${breakdown.foodCostPct}% / ${breakdown.grossMarginPct}%</strong></div>
    <div><span>Batch Revenue</span><strong>${formatPKR(breakdown.batchRevenuePaisa)}</strong></div>
  </div>
  <table>
    <thead>
      <tr>
        <th>Ingredient</th>
        <th class="num">Scaled Recipe Qty</th>
        <th class="num">Prep Yield</th>
        <th class="num">Stock Pull Qty</th>
        <th class="num">Mandi Rate</th>
        <th class="num">Batch Cost</th>
        <th class="num">Mandi Stock</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <div class="foot">
    <span>Prepared by: ______________________</span>
    <span>Verified by Chef / Manager: ______________________</span>
  </div>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) {
    document.body.removeChild(iframe);
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();
  setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 1500);
    }
  }, 150);
}

export const RecipeCostingCalculator: React.FC<RecipeCostingCalculatorProps> = ({
  ctx,
  onRefresh,
  notify,
}) => {
  // Filters
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'OVER_TARGET' | 'DRIFTED'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Live Mandi Rate Board & What-If / Commit state
  const [showMandiBoard, setShowMandiBoard] = useState(true);
  const [rateDraftPkr, setRateDraftPkr] = useState<Record<string, string>>({});
  const [rateMode, setRateMode] = useState<'SPOT_REVALUE' | 'PURCHASE_BLEND'>('SPOT_REVALUE');
  const [rateNote, setRateNote] = useState('');
  const [savingRates, setSavingRates] = useState(false);

  // Selected dish workbench state
  const [selectedItemId, setSelectedItemId] = useState<string>(ctx.catalog[0]?.id || '');
  const [draftRecipe, setDraftRecipe] = useState<RecipeComponent[]>([]);
  const [draftBaseYieldQty, setDraftBaseYieldQty] = useState<number>(1);
  const [draftYieldUnit, setDraftYieldUnit] = useState<RecipeYieldUnit>('portions');
  const [targetBatchInput, setTargetBatchInput] = useState<string>('1');
  const [draftIncludeTrimWastage, setDraftIncludeTrimWastage] = useState<boolean>(true);
  const [draftWastageBufferPct, setDraftWastageBufferPct] = useState<number>(0);
  const [draftPricePkr, setDraftPricePkr] = useState<string>('');
  const [draftTargetPct, setDraftTargetPct] = useState<number>(32);
  const [savingRecipe, setSavingRecipe] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  // Add ingredient form
  const [addIngId, setAddIngId] = useState<string>(ctx.ingredients[0]?.id || '');
  const [addQty, setAddQty] = useState<string>('0.20');
  const [addYield, setAddYield] = useState<string>(String(ctx.ingredients[0]?.defaultYieldPct ?? 100));
  const [addPrepNote, setAddPrepNote] = useState<string>('');

  // Ensure selected item stays valid when tenant/catalog changes
  const selectedItem = useMemo(
    () => ctx.catalog.find((c) => c.id === selectedItemId) ?? ctx.catalog[0] ?? null,
    [ctx.catalog, selectedItemId]
  );

  useEffect(() => {
    if (!selectedItem) return;
    const baseY = normalizeRecipeYieldQty(selectedItem.recipeYieldQty ?? 1);
    setSelectedItemId(selectedItem.id);
    setDraftRecipe(
      selectedItem.recipe.map((r) => {
        const ing = ctx.ingredients.find((i) => i.id === r.ingredientId);
        const effTrim = resolveLineTrimLossPct(r, ing);
        return {
          ingredientId: r.ingredientId,
          qtyPerUnit: r.qtyPerUnit,
          yieldPct: clampYieldPct(100 - effTrim),
          trimLossPct: effTrim,
          prepNote: r.prepNote ?? '',
        };
      })
    );
    setDraftBaseYieldQty(baseY);
    setDraftYieldUnit(selectedItem.recipeYieldUnit ?? 'portions');
    setTargetBatchInput(formatQty(baseY));
    setDraftIncludeTrimWastage(selectedItem.includeTrimWastage !== false);
    setDraftWastageBufferPct(clampWastageBufferPct(selectedItem.wastageBufferPct ?? 0));
    setDraftPricePkr((selectedItem.pricePaisa / 100).toFixed(0));
    setDraftTargetPct(selectedItem.targetFoodCostPct ?? 32);
  }, [
    selectedItem?.id,
    selectedItem?.pricePaisa,
    selectedItem?.targetFoodCostPct,
    selectedItem?.recipeYieldQty,
    selectedItem?.recipeYieldUnit,
    selectedItem?.includeTrimWastage,
    selectedItem?.wastageBufferPct,
    selectedItem?.recipe,
  ]);

  // Sync default yield when add-ingredient selector changes
  useEffect(() => {
    const ing = ctx.ingredients.find((i) => i.id === addIngId);
    if (ing) {
      setAddYield(String(ing.defaultYieldPct ?? 100));
    }
  }, [addIngId, ctx.ingredients]);

  const parsedTargetBatchQty = useMemo(() => {
    const num = Number(targetBatchInput);
    if (!Number.isFinite(num) || num <= 0) return draftBaseYieldQty;
    return normalizeRecipeYieldQty(num);
  }, [targetBatchInput, draftBaseYieldQty]);

  const scaleFactor = useMemo(
    () => parsedTargetBatchQty / normalizeRecipeYieldQty(draftBaseYieldQty),
    [parsedTargetBatchQty, draftBaseYieldQty]
  );

  const isScaledBatch = Math.abs(parsedTargetBatchQty - draftBaseYieldQty) > 0.0001;

  // Compute active uncommitted Mandi rate overrides (paisa) from rateDraftPkr
  const activeRateOverrides = useMemo(() => {
    const overrides: Record<string, number> = {};
    for (const ing of ctx.ingredients) {
      const raw = rateDraftPkr[ing.id];
      if (raw === undefined || raw.trim() === '') continue;
      const numPkr = Number(raw);
      if (!Number.isFinite(numPkr) || numPkr <= 0) continue;
      const spotPaisa = Math.round(numPkr * 100);
      const effectiveNext =
        rateMode === 'PURCHASE_BLEND'
          ? Math.round(ing.avgCostPaisa * 0.6 + spotPaisa * 0.4)
          : spotPaisa;
      if (effectiveNext !== ing.avgCostPaisa) {
        overrides[ing.id] = effectiveNext;
      }
    }
    return overrides;
  }, [ctx.ingredients, rateDraftPkr, rateMode]);

  const hasRatePreview = Object.keys(activeRateOverrides).length > 0;

  // Blast radius of uncommitted Mandi rate edits
  const previewImpact = useMemo(
    () =>
      hasRatePreview
        ? computeMandiFluctuationImpact(activeRateOverrides, ctx.catalog, ctx.ingredients)
        : [],
    [hasRatePreview, activeRateOverrides, ctx.catalog, ctx.ingredients]
  );

  // Full menu breakdown recalculated automatically from live Mandi prices (+ any preview overrides)
  const allDishBreakdowns = useMemo(() => {
    return ctx.catalog.map((item) => ({
      item,
      breakdown: computeRecipeCosting(item, ctx.catalog, ctx.ingredients, {
        ingredientRateOverrides: hasRatePreview ? activeRateOverrides : undefined,
      }),
    }));
  }, [ctx.catalog, ctx.ingredients, hasRatePreview, activeRateOverrides]);

  // Selected dish live workbench calculation with proportional batch yield scaling & optional trim/wastage
  const workbenchBreakdown: DishCostingBreakdown | null = useMemo(() => {
    if (!selectedItem) return null;
    const parsedPricePaisa = Math.max(0, Math.round((Number(draftPricePkr) || 0) * 100));
    return computeRecipeCosting(selectedItem, ctx.catalog, ctx.ingredients, {
      recipeOverride: draftRecipe,
      sellingPriceOverridePaisa: parsedPricePaisa > 0 ? parsedPricePaisa : selectedItem.pricePaisa,
      targetFoodCostOverridePct: draftTargetPct,
      baseYieldQtyOverride: draftBaseYieldQty,
      yieldUnitOverride: draftYieldUnit,
      targetBatchQty: parsedTargetBatchQty,
      includeTrimWastageOverride: draftIncludeTrimWastage,
      wastageBufferPctOverride: draftWastageBufferPct,
      ingredientRateOverrides: hasRatePreview ? activeRateOverrides : undefined,
    });
  }, [
    selectedItem,
    ctx.catalog,
    ctx.ingredients,
    draftRecipe,
    draftPricePkr,
    draftTargetPct,
    draftBaseYieldQty,
    draftYieldUnit,
    parsedTargetBatchQty,
    draftIncludeTrimWastage,
    draftWastageBufferPct,
    hasRatePreview,
    activeRateOverrides,
  ]);

  // Combo inherited components scaled proportionally to targetBatchQty
  const comboInheritedLines = useMemo(() => {
    if (!selectedItem || !selectedItem.isCombo || !selectedItem.comboSlots?.length) return [];
    const full = computeRecipeCosting(selectedItem, ctx.catalog, ctx.ingredients, {
      targetBatchQty: parsedTargetBatchQty,
      includeTrimWastageOverride: draftIncludeTrimWastage,
      wastageBufferPctOverride: draftWastageBufferPct,
      ingredientRateOverrides: hasRatePreview ? activeRateOverrides : undefined,
    });
    return full.lines.filter((l) => Boolean(l.fromComboSlot));
  }, [
    selectedItem,
    ctx.catalog,
    ctx.ingredients,
    parsedTargetBatchQty,
    draftIncludeTrimWastage,
    draftWastageBufferPct,
    hasRatePreview,
    activeRateOverrides,
  ]);

  // Is workbench dirty vs persisted item?
  const isWorkbenchDirty = useMemo(() => {
    if (!selectedItem) return false;
    const draftPaisa = Math.round((Number(draftPricePkr) || 0) * 100);
    if (draftPaisa !== selectedItem.pricePaisa) return true;
    if (draftTargetPct !== (selectedItem.targetFoodCostPct ?? 32)) return true;
    if (normalizeRecipeYieldQty(draftBaseYieldQty) !== normalizeRecipeYieldQty(selectedItem.recipeYieldQty ?? 1)) {
      return true;
    }
    if (draftYieldUnit !== (selectedItem.recipeYieldUnit ?? 'portions')) return true;
    if (draftIncludeTrimWastage !== (selectedItem.includeTrimWastage !== false)) return true;
    if (clampWastageBufferPct(draftWastageBufferPct) !== clampWastageBufferPct(selectedItem.wastageBufferPct ?? 0)) {
      return true;
    }
    if (draftRecipe.length !== selectedItem.recipe.length) return true;
    for (let i = 0; i < draftRecipe.length; i++) {
      const a = draftRecipe[i];
      const b = selectedItem.recipe[i];
      const ing = ctx.ingredients.find((x) => x.id === b.ingredientId);
      const bTrim = resolveLineTrimLossPct(b, ing);
      const aTrim = resolveLineTrimLossPct(a, ing);
      if (
        a.ingredientId !== b.ingredientId ||
        Number(a.qtyPerUnit) !== Number(b.qtyPerUnit) ||
        clampTrimLossPct(aTrim) !== clampTrimLossPct(bTrim) ||
        (a.prepNote || '').trim() !== (b.prepNote || '').trim()
      ) {
        return true;
      }
    }
    return false;
  }, [
    selectedItem,
    draftPricePkr,
    draftTargetPct,
    draftBaseYieldQty,
    draftYieldUnit,
    draftIncludeTrimWastage,
    draftWastageBufferPct,
    draftRecipe,
    ctx.ingredients,
  ]);

  // Summary KPIs
  const mappedRows = allDishBreakdowns.filter((r) => r.breakdown.hasRecipe);

  const handlePrintRecipeThermal = async (item: MenuItem, breakdown: DishCostingBreakdown) => {
    if (!breakdown.hasRecipe) {
      notify(`No recipe mapped for ${item.name} yet — add ingredients before printing a recipe card.`);
      return;
    }
    const job = await printRecipeCardThermal(item, breakdown, ctx.branchName, receiptPrinterFor(ctx));
    notify(job.statusMessage);
  };

  const handlePrintRecipeA4 = (item: MenuItem, breakdown: DishCostingBreakdown) => {
    if (!breakdown.hasRecipe) {
      notify(`No recipe mapped for ${item.name} yet — add ingredients before printing a recipe card.`);
      return;
    }
    printRecipeCardA4(item, breakdown, ctx.branchName);
  };
  const avgFoodCostPct =
    mappedRows.length > 0
      ? Number((mappedRows.reduce((s, r) => s + r.breakdown.foodCostPct, 0) / mappedRows.length).toFixed(1))
      : 0;
  const prevAvgFoodCostPct =
    mappedRows.length > 0
      ? Number((mappedRows.reduce((s, r) => s + r.breakdown.previousFoodCostPct, 0) / mappedRows.length).toFixed(1))
      : 0;
  const avgFoodCostShift = Number((avgFoodCostPct - prevAvgFoodCostPct).toFixed(1));

  const driftedDishes = mappedRows.filter((r) => r.breakdown.costDeltaPaisa !== 0);
  const avgDriftPaisa =
    driftedDishes.length > 0
      ? Math.round(driftedDishes.reduce((s, r) => s + r.breakdown.costDeltaPaisa, 0) / driftedDishes.length)
      : 0;

  const overTargetDishes = mappedRows.filter((r) => r.breakdown.overTarget);
  const bestMarginRow = [...mappedRows].sort(
    (a, b) => b.breakdown.grossMarginPct - a.breakdown.grossMarginPct
  )[0];

  // Filtered table rows
  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allDishBreakdowns.filter(({ item, breakdown }) => {
      if (categoryFilter !== 'All' && item.category !== categoryFilter) return false;
      if (statusFilter === 'OVER_TARGET' && !breakdown.overTarget) return false;
      if (statusFilter === 'DRIFTED' && breakdown.costDeltaPaisa === 0) return false;
      if (q) {
        const matchesName = item.name.toLowerCase().includes(q) || item.category.toLowerCase().includes(q);
        const matchesIng = breakdown.lines.some((l) => l.name.toLowerCase().includes(q));
        if (!matchesName && !matchesIng) return false;
      }
      return true;
    });
  }, [allDishBreakdowns, categoryFilter, statusFilter, searchQuery]);

  // Quick % shock helper for a single ingredient
  const applyIngredientShock = (ing: Ingredient, pctDelta: number) => {
    const basePaisa = activeRateOverrides[ing.id] ?? ing.avgCostPaisa;
    const nextPkr = Math.max(1, Math.round((basePaisa * (1 + pctDelta / 100)) / 100));
    setRateDraftPkr((prev) => ({ ...prev, [ing.id]: String(nextPkr) }));
  };

  // Commit Mandi rate updates to backend
  const handleCommitMandiRates = async () => {
    const updates: Array<{ ingredientId: string; unitRatePaisa: number }> = [];
    for (const ing of ctx.ingredients) {
      const raw = rateDraftPkr[ing.id];
      if (raw === undefined || raw.trim() === '') continue;
      const numPkr = Number(raw);
      if (!Number.isFinite(numPkr) || numPkr <= 0) continue;
      const unitRatePaisa = Math.round(numPkr * 100);
      if (unitRatePaisa !== ing.avgCostPaisa || rateMode === 'SPOT_REVALUE') {
        updates.push({ ingredientId: ing.id, unitRatePaisa });
      }
    }
    if (updates.length === 0) return;

    setSavingRates(true);
    try {
      const res = await fetch('/api/v1/inventory/mandi-rates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          updates,
          mode: rateMode,
          note: rateNote.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.message || 'Could not update Mandi rates');
        return;
      }
      onRefresh(data);
      setRateDraftPkr({});
      setRateNote('');
      const impacted = Array.isArray(data.affectedDishes) ? data.affectedDishes.length : 0;
      notify(
        `Saved ${data.updatedCount} Mandi rate(s) — automatically recalculated COGS on ${impacted} menu dish(es)`
      );
    } finally {
      setSavingRates(false);
    }
  };

  // Proportionally commit the currently scaled target batch into the recipe's new base yield
  const handleCommitBatchAsBase = () => {
    if (!isScaledBatch) return;
    const rescaled = rescaleRecipeComponents(draftRecipe, draftBaseYieldQty, parsedTargetBatchQty);
    setDraftRecipe(rescaled);
    setDraftBaseYieldQty(parsedTargetBatchQty);
    setTargetBatchInput(formatQty(parsedTargetBatchQty));
    notify(
      `Scaled recipe base yield to ${formatQty(parsedTargetBatchQty)} ${draftYieldUnit} — all ingredients scaled proportionally`
    );
  };

  // Save recipe + batch yield + target food cost + menu price
  const handleSaveWorkbench = async () => {
    if (!selectedItem) return;
    setSavingRecipe(true);
    try {
      const sellingPricePaisa = Math.round((Number(draftPricePkr) || 0) * 100);
      const res = await fetch('/api/v1/inventory/recipe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itemId: selectedItem.id,
          recipe: draftRecipe.map((r) => {
            const trimPct = clampTrimLossPct(r.trimLossPct ?? (100 - clampYieldPct(r.yieldPct)));
            return {
              ingredientId: r.ingredientId,
              qtyPerUnit: Number(r.qtyPerUnit),
              yieldPct: clampYieldPct(100 - trimPct),
              trimLossPct: trimPct,
              prepNote: r.prepNote?.trim() || undefined,
            };
          }),
          recipeYieldQty: normalizeRecipeYieldQty(draftBaseYieldQty),
          recipeYieldUnit: draftYieldUnit,
          includeTrimWastage: draftIncludeTrimWastage,
          wastageBufferPct: clampWastageBufferPct(draftWastageBufferPct),
          targetFoodCostPct: draftTargetPct,
          sellingPricePaisa: sellingPricePaisa > 0 ? sellingPricePaisa : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.message || 'Failed to save recipe costing');
        return;
      }
      onRefresh(data);
      notify(`Saved recipe (${formatQty(draftBaseYieldQty)} ${draftYieldUnit} yield) & costing for ${selectedItem.name}`);
    } finally {
      setSavingRecipe(false);
    }
  };

  const handleAddIngredientLine = () => {
    const typedQty = Number(addQty);
    const yld = clampYieldPct(Number(addYield));
    if (!addIngId || !Number.isFinite(typedQty) || typedQty <= 0) return;

    // Convert entered qty back into base-yield units if currently viewing a scaled batch
    const baseQty = Number((typedQty / scaleFactor).toFixed(4));

    setDraftRecipe((prev) => {
      const idx = prev.findIndex((p) => p.ingredientId === addIngId);
      if (idx >= 0) {
        return prev.map((p, i) =>
          i === idx
            ? {
                ...p,
                qtyPerUnit: Number((p.qtyPerUnit + baseQty).toFixed(4)),
                yieldPct: yld,
                prepNote: addPrepNote.trim() || p.prepNote,
              }
            : p
        );
      }
      return [
        ...prev,
        {
          ingredientId: addIngId,
          qtyPerUnit: baseQty,
          yieldPct: yld,
          prepNote: addPrepNote.trim() || undefined,
        },
      ];
    });
    setAddPrepNote('');
  };

  // Recent price history for ingredients used in selected dish
  const selectedDishHistory = useMemo(() => {
    if (!workbenchBreakdown) return [];
    const seen = new Set<string>();
    const entries: Array<{
      ingredientName: string;
      unit: string;
      ratePaisa: number;
      avgCostPaisa: number;
      source: string;
      recordedAt: string;
      note?: string;
    }> = [];
    for (const line of workbenchBreakdown.lines) {
      if (seen.has(line.ingredientId)) continue;
      seen.add(line.ingredientId);
      const ing = ctx.ingredients.find((i) => i.id === line.ingredientId);
      if (!ing?.priceHistory?.length) continue;
      for (const pt of ing.priceHistory) {
        entries.push({
          ingredientName: ing.name,
          unit: ing.unit,
          ...pt,
        });
      }
    }
    return entries
      .sort((a, b) => new Date(b.recordedAt).getTime() - new Date(a.recordedAt).getTime())
      .slice(0, 8);
  }, [workbenchBreakdown, ctx.ingredients]);

  return (
    <div className="space-y-6">
      {/* 0. Smart Multi-Ingredient Recipe BOM & Sub-Recipe Tagger + Excel Shortcuts */}
      <SmartRecipeBomTagger ctx={ctx} onRefresh={onRefresh} />

      {/* 1. Top 4-Column KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Average Menu Food Cost</p>
          <div className="flex items-baseline gap-2 mt-1">
            <p className="text-2xl font-bold text-slate-900 font-mono-tabular">{avgFoodCostPct}%</p>
            {avgFoodCostShift !== 0 && (
              <span
                className={`text-xs font-semibold font-mono-tabular inline-flex items-center ${
                  avgFoodCostShift > 0 ? 'text-amber-700' : 'text-emerald-700'
                }`}
              >
                {avgFoodCostShift > 0 ? (
                  <ArrowUpRight className="w-3.5 h-3.5" />
                ) : (
                  <ArrowDownRight className="w-3.5 h-3.5" />
                )}
                {avgFoodCostShift > 0 ? '+' : ''}
                {avgFoodCostShift} pts
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Target benchmark 28%–35% · {mappedRows.length}/{ctx.catalog.length} dishes mapped
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">
            {hasRatePreview ? 'Previewed Mandi Cost Impact' : 'Recent Mandi Price Drift'}
          </p>
          <div className="flex items-baseline gap-2 mt-1">
            <p
              className={`text-2xl font-bold font-mono-tabular ${
                avgDriftPaisa > 0
                  ? 'text-amber-700'
                  : avgDriftPaisa < 0
                  ? 'text-emerald-700'
                  : 'text-slate-900'
              }`}
            >
              {avgDriftPaisa === 0
                ? 'Rs 0'
                : `${avgDriftPaisa > 0 ? '+' : '-'}${formatPKR(Math.abs(avgDriftPaisa))}`}
            </p>
            <span className="text-xs text-slate-500 font-medium">/ dish avg</span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {driftedDishes.length} {driftedDishes.length === 1 ? 'dish' : 'dishes'} shifted from Mandi rate moves
          </p>
        </div>

        <button
          type="button"
          onClick={() =>
            setStatusFilter((prev) => (prev === 'OVER_TARGET' ? 'ALL' : 'OVER_TARGET'))
          }
          className={`text-left bg-white border rounded-xl p-4 transition-colors cursor-pointer ${
            statusFilter === 'OVER_TARGET'
              ? 'border-amber-500 bg-amber-50/30'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <p className="text-xs font-medium text-slate-500">Dishes Above Target Food Cost</p>
          <div className="flex items-baseline gap-2 mt-1">
            <p
              className={`text-2xl font-bold font-mono-tabular ${
                overTargetDishes.length > 0 ? 'text-amber-700' : 'text-emerald-700'
              }`}
            >
              {overTargetDishes.length}
            </p>
            <span className="text-xs text-slate-500 font-medium">
              {overTargetDishes.length > 0 ? 'Need reprice or yield fix' : 'All within target'}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {statusFilter === 'OVER_TARGET' ? 'Showing over-target dishes · Click to clear' : 'Click to filter flagged dishes'}
          </p>
        </button>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Top Margin Performer</p>
          <p className="text-2xl font-bold text-emerald-700 font-mono-tabular mt-1">
            {bestMarginRow ? `${bestMarginRow.breakdown.grossMarginPct}%` : '—'}
          </p>
          <p className="text-xs text-slate-600 mt-1 truncate">
            {bestMarginRow
              ? `${bestMarginRow.item.name} · +${formatPKR(bestMarginRow.breakdown.grossProfitPaisa)}/unit`
              : 'Map a recipe to track margins'}
          </p>
        </div>
      </div>

      {/* 2. Live Mandi Stock Price Board (Auto-Updates All Dish Recipes in Real Time) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Live Mandi Ingredient Prices &amp; Auto-Costing Board
            </h3>
            <p className="text-xs text-slate-500">
              Adjust any Mandi rate to preview dish COGS immediately, then apply to update every recipe &amp; margin across the system
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg text-xs">
              <button
                type="button"
                onClick={() => setRateMode('SPOT_REVALUE')}
                className={`px-2.5 py-1.5 rounded-md font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                  rateMode === 'SPOT_REVALUE'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Spot Rate Revalue
              </button>
              <button
                type="button"
                onClick={() => setRateMode('PURCHASE_BLEND')}
                className={`px-2.5 py-1.5 rounded-md font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                  rateMode === 'PURCHASE_BLEND'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Blend 60/40 Avg
              </button>
            </div>
            <button
              type="button"
              onClick={() => setShowMandiBoard((v) => !v)}
              className="px-3 py-1.5 border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>{showMandiBoard ? 'Hide Rate Board' : 'Show Rate Board'}</span>
            </button>
          </div>
        </div>

        {showMandiBoard && (
          <div className="p-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {ctx.ingredients.map((ing) => {
                const currentPkr = Math.round(ing.avgCostPaisa / 100);
                const prevPaisa = ing.previousAvgCostPaisa ?? ing.avgCostPaisa;
                const histDeltaPaisa = ing.avgCostPaisa - prevPaisa;
                const draftVal = rateDraftPkr[ing.id];
                const isEdited = activeRateOverrides[ing.id] !== undefined;
                const effectivePaisa = activeRateOverrides[ing.id] ?? ing.avgCostPaisa;
                const previewDeltaPaisa = effectivePaisa - ing.avgCostPaisa;
                const usedInCount = ctx.catalog.filter((c) =>
                  c.recipe.some((r) => r.ingredientId === ing.id)
                ).length;

                return (
                  <div
                    key={ing.id}
                    className={`p-3 border rounded-lg transition-colors ${
                      isEdited
                        ? 'border-emerald-500 bg-emerald-50/40'
                        : 'border-slate-200 bg-slate-50/40'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">{ing.name}</p>
                        <p className="text-[11px] text-slate-500 font-mono-tabular mt-0.5">
                          Stock {ing.stockQty} {ing.unit} · Yield {ing.defaultYieldPct ?? 100}% · {usedInCount} dishes
                        </p>
                      </div>
                      <div className="text-right font-mono-tabular shrink-0">
                        <p className="text-xs font-bold text-slate-900">
                          {formatPKR(effectivePaisa)}/{ing.unit}
                        </p>
                        {isEdited ? (
                          <p
                            className={`text-[11px] font-semibold ${
                              previewDeltaPaisa > 0 ? 'text-amber-700' : 'text-emerald-700'
                            }`}
                          >
                            {previewDeltaPaisa > 0 ? '+' : '-'}
                            {formatPKR(Math.abs(previewDeltaPaisa))} preview
                          </p>
                        ) : histDeltaPaisa !== 0 ? (
                          <p
                            className={`text-[11px] font-medium ${
                              histDeltaPaisa > 0 ? 'text-amber-700' : 'text-emerald-700'
                            }`}
                          >
                            {histDeltaPaisa > 0 ? '+' : '-'}
                            {formatPKR(Math.abs(histDeltaPaisa))} last move
                          </p>
                        ) : (
                          <p className="text-[11px] text-slate-400">Steady</p>
                        )}
                      </div>
                    </div>

                    <div className="mt-2.5 flex items-center gap-1.5">
                      <div className="relative flex-1">
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] text-slate-400 font-mono-tabular">
                          Rs
                        </span>
                        <input
                          type="number"
                          min="1"
                          step="5"
                          placeholder={String(currentPkr)}
                          value={draftVal ?? ''}
                          onChange={(e) =>
                            setRateDraftPkr((prev) => ({ ...prev, [ing.id]: e.target.value }))
                          }
                          aria-label={`Mandi rate for ${ing.name}`}
                          className="w-full h-8 pl-7 pr-2 bg-white border border-slate-300 rounded-md text-xs font-mono-tabular text-slate-900 focus:outline-none focus:border-emerald-600"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => applyIngredientShock(ing, -10)}
                        className="h-8 px-2 bg-white hover:bg-emerald-50 border border-slate-200 text-[11px] font-mono-tabular font-semibold text-emerald-700 rounded-md cursor-pointer whitespace-nowrap shrink-0"
                        title="Decrease rate by 10%"
                      >
                        -10%
                      </button>
                      <button
                        type="button"
                        onClick={() => applyIngredientShock(ing, 10)}
                        className="h-8 px-2 bg-white hover:bg-amber-50 border border-slate-200 text-[11px] font-mono-tabular font-semibold text-amber-700 rounded-md cursor-pointer whitespace-nowrap shrink-0"
                        title="Increase rate by 10%"
                      >
                        +10%
                      </button>
                      <button
                        type="button"
                        onClick={() => applyIngredientShock(ing, 20)}
                        className="h-8 px-2 bg-white hover:bg-red-50 border border-slate-200 text-[11px] font-mono-tabular font-semibold text-red-700 rounded-md cursor-pointer whitespace-nowrap shrink-0"
                        title="Increase rate by 20%"
                      >
                        +20%
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {hasRatePreview && (
              <div className="p-3.5 bg-slate-900 text-white rounded-lg flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <p className="text-xs font-semibold">
                    Live Mandi Fluctuation Preview · {Object.keys(activeRateOverrides).length} ingredient(s) adjusted ·{' '}
                    {previewImpact.length} menu dish(es) recalculated
                  </p>
                  <p className="text-xs text-slate-300 truncate">
                    {previewImpact.length > 0
                      ? previewImpact
                          .slice(0, 3)
                          .map(
                            (r) =>
                              `${r.itemName} (${r.costDeltaPaisa >= 0 ? '+' : '-'}${formatPKR(Math.abs(r.costDeltaPaisa))}, ${r.newFoodCostPct}%)`
                          )
                          .join(' · ')
                      : 'No menu recipes currently reference the edited ingredient(s).'}
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <input
                    type="text"
                    placeholder="Market note (e.g. Sunday Mandi surge)"
                    value={rateNote}
                    onChange={(e) => setRateNote(e.target.value)}
                    className="h-9 px-3 bg-slate-800 border border-slate-700 rounded-lg text-xs text-white placeholder:text-slate-400 w-56"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setRateDraftPkr({});
                      setRateNote('');
                    }}
                    className="h-9 px-3 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset</span>
                  </button>
                  <button
                    type="button"
                    disabled={savingRates}
                    onClick={handleCommitMandiRates}
                    className="h-9 px-4 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs font-bold rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{savingRates ? 'Applying...' : 'Apply & Save Mandi Rates'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 3. Master-Detail Recipe Costing Table & Batch-Scaled Ingredient Workbench */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Pane: Dish Costing Matrix */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search menu item or ingredient (e.g. Chicken, Tomato)..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full h-9 pl-9 pr-3 border border-slate-200 rounded-lg text-xs text-slate-900 focus:outline-none focus:border-emerald-600"
                />
              </div>
              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg text-xs">
                {[
                  { id: 'ALL' as const, label: 'All Dishes' },
                  { id: 'OVER_TARGET' as const, label: `Over Target (${overTargetDishes.length})` },
                  { id: 'DRIFTED' as const, label: `Shifted (${driftedDishes.length})` },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setStatusFilter(f.id)}
                    className={`px-2.5 py-1.5 rounded-md font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                      statusFilter === f.id
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              {['All', ...sectionTabNames(ctx.catalog, ctx.menuSections, { onlyWithItems: true })].map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-3 py-1 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                    categoryFilter === cat
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">Menu Item</th>
                  <th className="text-right px-3 py-3 font-semibold">Menu Price</th>
                  <th className="text-right px-3 py-3 font-semibold">COGS / Unit</th>
                  <th className="text-right px-3 py-3 font-semibold">Food Cost %</th>
                  <th className="text-right px-3 py-3 font-semibold">Direct Margin</th>
                  <th className="text-right px-3 py-3 font-semibold">Foodpanda Net</th>
                  <th className="text-right px-4 py-3 font-semibold">Recipe</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-500">
                      No dishes match your active filter. Clear search or status filter to view all menu items.
                    </td>
                  </tr>
                ) : (
                  filteredRows.map(({ item, breakdown }) => {
                    const isSelected = selectedItem?.id === item.id;
                    const barWidth = Math.min(100, Math.round((breakdown.foodCostPct / 60) * 100));
                    return (
                      <tr
                        key={item.id}
                        onClick={() => setSelectedItemId(item.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-emerald-50/70' : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <td className="px-4 py-3">
                          <p className="font-semibold text-slate-900 leading-tight">{item.name}</p>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {item.category} ·{' '}
                            {breakdown.lines.length > 0
                              ? `${breakdown.lines.length} ingredients`
                              : 'No recipe mapped'}
                            {breakdown.baseYieldQty !== 1
                              ? ` · Yield ${formatQty(breakdown.baseYieldQty)} ${breakdown.yieldUnit}`
                              : ''}
                          </p>
                        </td>
                        <td className="px-3 py-3 text-right font-mono-tabular font-semibold text-slate-900">
                          {formatPKR(breakdown.sellingPricePaisa)}
                        </td>
                        <td className="px-3 py-3 text-right font-mono-tabular">
                          <p className="font-semibold text-slate-900">
                            {breakdown.hasRecipe ? formatPKR(breakdown.recipeCostPaisa) : '—'}
                          </p>
                          {breakdown.costDeltaPaisa !== 0 && (
                            <p
                              className={`text-[11px] font-semibold ${
                                breakdown.costDeltaPaisa > 0 ? 'text-amber-700' : 'text-emerald-700'
                              }`}
                            >
                              {breakdown.costDeltaPaisa > 0 ? '+' : '-'}
                              {formatPKR(Math.abs(breakdown.costDeltaPaisa))}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right font-mono-tabular">
                          {breakdown.hasRecipe ? (
                            <div className="inline-flex flex-col items-end">
                              <span
                                className={`font-bold text-xs ${
                                  breakdown.overTarget ? 'text-amber-700' : 'text-slate-800'
                                }`}
                              >
                                {breakdown.foodCostPct}%
                                {breakdown.overTarget ? ' Over' : ''}
                              </span>
                              <div className="w-16 h-1.5 bg-slate-100 rounded-full overflow-hidden mt-1">
                                <div
                                  className={`h-full ${
                                    breakdown.overTarget ? 'bg-amber-500' : 'bg-emerald-600'
                                  }`}
                                  style={{ width: `${barWidth}%` }}
                                />
                              </div>
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">Unmapped</span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right font-mono-tabular">
                          {breakdown.hasRecipe ? (
                            <>
                              <p className="font-bold text-emerald-700">{breakdown.grossMarginPct}%</p>
                              <p className="text-[11px] text-slate-500">
                                {formatPKR(breakdown.grossProfitPaisa)}
                              </p>
                            </>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right font-mono-tabular">
                          {breakdown.hasRecipe ? (
                            <span
                              className={`font-semibold text-xs ${
                                breakdown.fpNetMarginPct < 20 ? 'text-red-700' : 'text-slate-700'
                              }`}
                            >
                              {breakdown.fpNetMarginPct}%
                            </span>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            disabled={!breakdown.hasRecipe}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handlePrintRecipeThermal(item, breakdown);
                            }}
                            className="h-8 px-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                            title={breakdown.hasRecipe ? `Print ${item.name} recipe card on the POS printer` : 'No recipe mapped yet'}
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>Print Recipe</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right Pane: Selected Dish Ingredient-Level Calculator Workbench with Batch Sizing */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden xl:sticky xl:top-6">
          {!selectedItem || !workbenchBreakdown ? (
            <div className="p-8 text-center text-sm text-slate-500">
              Select a menu item from the left table to calculate its ingredient-level recipe cost.
            </div>
          ) : (
            <>
              {/* Workbench Header */}
              <div className="px-5 py-4 border-b border-slate-200 space-y-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-emerald-700 flex items-center gap-1.5">
                      <Calculator className="w-3.5 h-3.5 shrink-0" />
                      <span>Ingredient-Level Costing Workbench</span>
                    </p>
                    <h3 className="text-lg font-bold text-slate-900 mt-0.5 truncate">
                      {selectedItem.name}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {selectedItem.category} · Station {selectedItem.station} · Prep {selectedItem.prepMinutes}m
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={workbenchBreakdown.lines.length === 0}
                    onClick={() => void handlePrintRecipeThermal(selectedItem, workbenchBreakdown)}
                    className="h-8 px-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    title="Print recipe card on the POS receipt printer (no dialog)"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print Recipe</span>
                  </button>
                  <button
                    type="button"
                    disabled={workbenchBreakdown.lines.length === 0}
                    onClick={() => handlePrintRecipeA4(selectedItem, workbenchBreakdown)}
                    className="h-8 px-2.5 border border-slate-200 hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    title="Print recipe card A4 (Print Centre template)"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Recipe A4</span>
                  </button>
                  <button
                    type="button"
                    disabled={workbenchBreakdown.lines.length === 0}
                    onClick={() => printBatchPrepSheet(ctx.branchName, workbenchBreakdown)}
                    className="h-8 px-2.5 border border-slate-200 hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                    title="Print scaled Kitchen Batch Prep Sheet"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Prep Sheet</span>
                  </button>
                  </div>
                </div>

                {/* Recipe Yield & Proportional Batch Sizing Panel */}
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 inline-flex items-center gap-1.5">
                      <Scale className="w-3.5 h-3.5 text-emerald-700" />
                      <span>Recipe Yield &amp; Batch Sizer</span>
                    </span>
                    <span className="text-xs font-mono-tabular font-semibold text-emerald-800">
                      Scale {workbenchBreakdown.scaleFactor}×
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {/* Base Recipe Yield */}
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Base Recipe Yield
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min="0.1"
                          step="1"
                          value={draftBaseYieldQty}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (Number.isFinite(val) && val > 0) {
                              const next = normalizeRecipeYieldQty(val);
                              setDraftBaseYieldQty(next);
                              if (!isScaledBatch) {
                                setTargetBatchInput(formatQty(next));
                              }
                            }
                          }}
                          aria-label="Base recipe yield quantity"
                          className="w-20 h-8 px-2 bg-white border border-slate-300 rounded-md text-xs font-mono-tabular font-semibold text-right text-slate-900"
                        />
                        <select
                          value={draftYieldUnit}
                          onChange={(e) => setDraftYieldUnit(e.target.value as RecipeYieldUnit)}
                          aria-label="Base recipe yield unit"
                          className="flex-1 h-8 px-2 bg-white border border-slate-300 rounded-md text-xs font-medium text-slate-800"
                        >
                          {YIELD_UNITS.map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* Target Batch Size Stepper */}
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Target Batch Qty ({draftYieldUnit})
                      </label>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            const step = parsedTargetBatchQty <= 1 ? 0.5 : parsedTargetBatchQty <= 10 ? 1 : 5;
                            const next = Math.max(0.5, Number((parsedTargetBatchQty - step).toFixed(2)));
                            setTargetBatchInput(formatQty(next));
                          }}
                          className="w-8 h-8 bg-white hover:bg-slate-100 border border-slate-300 rounded-md inline-flex items-center justify-center text-slate-700 cursor-pointer shrink-0"
                          aria-label="Decrease batch quantity"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="number"
                          min="0.1"
                          step="any"
                          value={targetBatchInput}
                          onChange={(e) => setTargetBatchInput(e.target.value)}
                          aria-label="Target batch quantity"
                          className="flex-1 min-w-0 h-8 px-2 bg-white border border-emerald-500 rounded-md text-xs font-mono-tabular font-bold text-center text-slate-900"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const step = parsedTargetBatchQty < 1 ? 0.5 : parsedTargetBatchQty < 10 ? 1 : 5;
                            const next = Number((parsedTargetBatchQty + step).toFixed(2));
                            setTargetBatchInput(formatQty(next));
                          }}
                          className="w-8 h-8 bg-white hover:bg-slate-100 border border-slate-300 rounded-md inline-flex items-center justify-center text-slate-700 cursor-pointer shrink-0"
                          aria-label="Increase batch quantity"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Proportional Scale Multiplier Presets */}
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1 flex-wrap">
                      {[0.5, 1, 2, 5, 10, 25].map((mult) => {
                        const targetForMult = Number((draftBaseYieldQty * mult).toFixed(2));
                        const active = Math.abs(parsedTargetBatchQty - targetForMult) < 0.001;
                        return (
                          <button
                            key={mult}
                            type="button"
                            onClick={() => setTargetBatchInput(formatQty(targetForMult))}
                            className={`px-2 py-1 rounded text-[11px] font-mono-tabular font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                              active
                                ? 'bg-slate-900 text-white'
                                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {mult}×
                          </button>
                        );
                      })}
                      {workbenchBreakdown.maxProducibleQty !== null && workbenchBreakdown.maxProducibleQty > 0 && (
                        <button
                          type="button"
                          onClick={() => setTargetBatchInput(String(workbenchBreakdown.maxProducibleQty))}
                          className="px-2 py-1 rounded text-[11px] font-semibold bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-50 cursor-pointer whitespace-nowrap shrink-0"
                          title="Scale to maximum batch producible from current Mandi stock"
                        >
                          Max ({workbenchBreakdown.maxProducibleQty})
                        </button>
                      )}
                    </div>

                    {isScaledBatch && (
                      <button
                        type="button"
                        onClick={handleCommitBatchAsBase}
                        className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold rounded cursor-pointer whitespace-nowrap shrink-0"
                        title="Proportionally rescale all stored recipe lines to this batch yield"
                      >
                        Set {formatQty(parsedTargetBatchQty)} as Base Yield
                      </button>
                    )}
                  </div>

                  {/* Live Kitchen Stock Readiness Readout */}
                  {workbenchBreakdown.hasRecipe && (
                    <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between gap-2 text-[11px]">
                      {workbenchBreakdown.shortageCount > 0 ? (
                        <span className="font-semibold text-amber-800">
                          Short on {workbenchBreakdown.shortageCount}{' '}
                          {workbenchBreakdown.shortageCount === 1 ? 'ingredient' : 'ingredients'} for{' '}
                          {formatQty(parsedTargetBatchQty)} {draftYieldUnit}
                        </span>
                      ) : (
                        <span className="font-semibold text-emerald-700">
                          Stock ready for {formatQty(parsedTargetBatchQty)} {draftYieldUnit}
                        </span>
                      )}
                      {workbenchBreakdown.maxProducibleQty !== null && (
                        <span className="font-mono-tabular text-slate-600">
                          Max stock capacity: {workbenchBreakdown.maxProducibleQty} {draftYieldUnit}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Optional Wastage & Trim Loss Factor Panel */}
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-900 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draftIncludeTrimWastage}
                        onChange={(e) => setDraftIncludeTrimWastage(e.target.checked)}
                        className="accent-emerald-600 w-3.5 h-3.5"
                      />
                      <span>Apply Trim &amp; Kitchen Wastage Factor</span>
                    </label>
                    <span
                      className={`text-[11px] font-mono-tabular font-semibold ${
                        draftIncludeTrimWastage && workbenchBreakdown.totalLossCostPaisa > 0
                          ? 'text-amber-700'
                          : 'text-slate-500'
                      }`}
                    >
                      {draftIncludeTrimWastage
                        ? `+${workbenchBreakdown.effectiveLossPct}% net loss`
                        : 'Raw base cost only'}
                    </span>
                  </div>

                  {draftIncludeTrimWastage && (
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <div className="flex items-center gap-2 text-[11px] text-slate-600">
                        <span className="font-semibold">Dish Wastage / Spillage Buffer:</span>
                        <input
                          type="number"
                          min="0"
                          max="25"
                          step="1"
                          value={draftWastageBufferPct}
                          onChange={(e) =>
                            setDraftWastageBufferPct(clampWastageBufferPct(Number(e.target.value)))
                          }
                          aria-label="Dish wastage buffer percentage"
                          className="w-16 h-7 px-2 bg-white border border-slate-300 rounded text-xs font-mono-tabular font-semibold text-right text-slate-900"
                        />
                        <span>%</span>
                      </div>
                      <div className="text-[11px] font-mono-tabular text-slate-600">
                        Base {formatPKR(workbenchBreakdown.batchBaseRecipeCostPaisa)} + Trim{' '}
                        {formatPKR(workbenchBreakdown.batchTrimLossCostPaisa)} + Buffer{' '}
                        {formatPKR(workbenchBreakdown.batchWastageBufferCostPaisa)}
                      </div>
                    </div>
                  )}
                </div>

                {/* Live Selling Price & Target Food Cost % Controls */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Selling Price / 1 Unit (PKR)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min="10"
                        step="10"
                        value={draftPricePkr}
                        onChange={(e) => setDraftPricePkr(e.target.value)}
                        className="w-full h-9 px-2.5 border border-slate-300 rounded-lg text-sm font-mono-tabular font-semibold text-slate-900"
                      />
                      {workbenchBreakdown.suggestedPricePaisa > 0 &&
                        workbenchBreakdown.suggestedPricePaisa !== workbenchBreakdown.sellingPricePaisa && (
                          <button
                            type="button"
                            onClick={() =>
                              setDraftPricePkr(String(Math.round(workbenchBreakdown.suggestedPricePaisa / 100)))
                            }
                            className="h-9 px-2.5 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-[11px] font-semibold rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                            title={`Set selling price to hit ${draftTargetPct}% target food cost`}
                          >
                            Use {formatPKR(workbenchBreakdown.suggestedPricePaisa)}
                          </button>
                        )}
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Target Food Cost Ceiling ({draftTargetPct}%)
                    </label>
                    <div className="flex items-center gap-2 h-9">
                      <input
                        type="range"
                        min={18}
                        max={50}
                        step={1}
                        value={draftTargetPct}
                        onChange={(e) => setDraftTargetPct(Number(e.target.value))}
                        className="flex-1 accent-emerald-600 cursor-pointer"
                      />
                      <span className="text-xs font-mono-tabular font-bold text-slate-800 w-9 text-right">
                        {draftTargetPct}%
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Live Costing Metrics Strip */}
              <div className="grid grid-cols-3 divide-x divide-slate-200 border-b border-slate-200 bg-slate-50/70 font-mono-tabular">
                <div className="p-3.5">
                  <p className="text-[11px] font-sans font-medium text-slate-500">
                    Net Batch COGS ({formatQty(parsedTargetBatchQty)} {draftYieldUnit})
                  </p>
                  <p className="text-base font-bold text-slate-900 mt-0.5">
                    {formatPKR(workbenchBreakdown.batchRecipeCostPaisa)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {formatPKR(workbenchBreakdown.recipeCostPaisa)}/u
                    {draftIncludeTrimWastage && workbenchBreakdown.totalLossCostPaisa > 0
                      ? ` (incl. +${formatPKR(workbenchBreakdown.totalLossCostPaisa)} loss)`
                      : ''}
                  </p>
                </div>

                <div className="p-3.5">
                  <p className="text-[11px] font-sans font-medium text-slate-500">
                    Batch Gross Profit
                  </p>
                  <p className="text-base font-bold text-emerald-700 mt-0.5">
                    {formatPKR(workbenchBreakdown.batchGrossProfitPaisa)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Margin {workbenchBreakdown.grossMarginPct}% · {formatPKR(workbenchBreakdown.grossProfitPaisa)}/u
                  </p>
                </div>

                <div className="p-3.5">
                  <p className="text-[11px] font-sans font-medium text-slate-500">Food Cost vs Target</p>
                  <p
                    className={`text-base font-bold mt-0.5 ${
                      workbenchBreakdown.overTarget ? 'text-amber-700' : 'text-slate-900'
                    }`}
                  >
                    {workbenchBreakdown.foodCostPct}%
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {workbenchBreakdown.overTarget
                      ? `Over ${draftTargetPct}% ceiling`
                      : `Within ${draftTargetPct}% ceiling`}
                  </p>
                </div>
              </div>

              {/* Cost Share Proportional Bar */}
              {workbenchBreakdown.lines.length > 0 && (
                <div className="px-5 py-3 border-b border-slate-200 space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span className="font-semibold text-slate-700">Ingredient Cost Share</span>
                    <span className="font-mono-tabular">
                      Suggested Price: {formatPKR(workbenchBreakdown.suggestedPricePaisa)}
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-slate-100">
                    {workbenchBreakdown.lines.map((line, idx) => (
                      <div
                        key={`${line.ingredientId}-${idx}`}
                        className={SEGMENT_COLORS[idx % SEGMENT_COLORS.length]}
                        style={{ width: `${Math.max(2, line.costSharePct)}%` }}
                        title={`${line.name}: ${line.costSharePct}% (${formatPKR(line.scaledLineCostPaisa)})`}
                      />
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-600">
                    {workbenchBreakdown.lines.slice(0, 5).map((line, idx) => (
                      <span key={`${line.ingredientId}-leg-${idx}`} className="inline-flex items-center gap-1.5">
                        <span
                          className={`w-2 h-2 rounded-xs ${SEGMENT_COLORS[idx % SEGMENT_COLORS.length]}`}
                        />
                        <span>
                          {line.name.split(' ')[0]} <strong className="font-mono-tabular">{line.costSharePct}%</strong>
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Editable Proportionally Scaled Ingredient Lines */}
              <div className="p-5 space-y-4 max-h-[420px] overflow-y-auto">
                {workbenchBreakdown.overTarget && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg flex items-start gap-2.5 text-xs text-amber-900">
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">
                        Food cost ({workbenchBreakdown.foodCostPct}%) exceeds {draftTargetPct}% target
                      </p>
                      <p className="text-amber-800 mt-0.5">
                        Raise selling price to <strong className="font-mono-tabular">{formatPKR(workbenchBreakdown.suggestedPricePaisa)}</strong> or tighten portion quantities / trim yield below.
                      </p>
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-slate-700">
                      Scaled Ingredients ({formatQty(parsedTargetBatchQty)} {draftYieldUnit} · {draftRecipe.length} lines)
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowHistory((v) => !v)}
                      className="text-xs font-semibold text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <History className="w-3.5 h-3.5" />
                      <span>{showHistory ? 'Hide Price Log' : 'Mandi Rate History'}</span>
                    </button>
                  </div>

                  {draftRecipe.length === 0 ? (
                    <div className="p-4 border border-dashed border-slate-300 rounded-lg text-center text-xs text-slate-500">
                      No direct ingredients mapped on this dish yet. Add raw Mandi ingredients below to activate proportional batch costing.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                      {draftRecipe.map((rc, index) => {
                        const ing = ctx.ingredients.find((i) => i.id === rc.ingredientId);
                        const calcLine = workbenchBreakdown.lines[index];
                        const scaledCost = calcLine?.scaledLineCostPaisa ?? 0;
                        const scaledDelta = calcLine?.scaledLineDeltaPaisa ?? 0;
                        const effYield = clampYieldPct(rc.yieldPct ?? ing?.defaultYieldPct ?? 100);
                        const displayScaledQty = calcLine ? calcLine.scaledRawQty : Number((rc.qtyPerUnit * scaleFactor).toFixed(4));

                        return (
                          <div
                            key={`${rc.ingredientId}-${index}`}
                            className={`p-3 space-y-2 ${
                              calcLine && !calcLine.hasEnoughStock ? 'bg-amber-50/40' : ''
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-slate-900 truncate">
                                  {ing?.name ?? rc.ingredientId}
                                </p>
                                <p className="text-[11px] text-slate-500 font-mono-tabular">
                                  {formatPKR(calcLine?.unitCostPaisa ?? ing?.avgCostPaisa ?? 0)}/{ing?.unit}
                                  {isScaledBatch ? ` · Base ${formatQty(rc.qtyPerUnit)} ${ing?.unit}` : ''}
                                  {effYield < 100 && calcLine
                                    ? ` · Pull ${formatQty(calcLine.scaledEffectiveQty)} ${ing?.unit}`
                                    : ''}
                                </p>
                              </div>
                              <div className="text-right font-mono-tabular shrink-0">
                                <p className="text-xs font-bold text-slate-900">{formatPKR(scaledCost)}</p>
                                <p className="text-[11px] text-slate-500">
                                  {calcLine?.costSharePct ?? 0}%
                                  {scaledDelta !== 0 && (
                                    <span
                                      className={`ml-1 font-semibold ${
                                        scaledDelta > 0 ? 'text-amber-700' : 'text-emerald-700'
                                      }`}
                                    >
                                      ({scaledDelta > 0 ? '+' : '-'}
                                      {formatPKR(Math.abs(scaledDelta))})
                                    </span>
                                  )}
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 flex-wrap">
                              <label className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                                <span>{isScaledBatch ? 'Batch Qty' : 'Qty'}</span>
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0.001"
                                  value={displayScaledQty}
                                  onChange={(e) => {
                                    const typedScaled = Math.max(0, Number(e.target.value));
                                    const nextBase = Number((typedScaled / scaleFactor).toFixed(4));
                                    setDraftRecipe((prev) =>
                                      prev.map((x, i) => (i === index ? { ...x, qtyPerUnit: nextBase } : x))
                                    );
                                  }}
                                  className="w-22 h-8 px-2 border border-slate-300 rounded text-xs font-mono-tabular font-semibold text-right text-slate-900 bg-white"
                                />
                                <span>{ing?.unit}</span>
                              </label>

                              <label className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                                <span>Trim</span>
                                <input
                                  type="number"
                                  step="1"
                                  min="0"
                                  max="60"
                                  disabled={!draftIncludeTrimWastage}
                                  value={clampTrimLossPct(rc.trimLossPct ?? (100 - effYield))}
                                  onChange={(e) => {
                                    const trimVal = clampTrimLossPct(Number(e.target.value));
                                    const nextYield = clampYieldPct(100 - trimVal);
                                    setDraftRecipe((prev) =>
                                      prev.map((x, i) =>
                                        i === index
                                          ? { ...x, trimLossPct: trimVal, yieldPct: nextYield }
                                          : x
                                      )
                                    );
                                  }}
                                  className="w-14 h-8 px-1.5 border border-slate-300 rounded text-xs font-mono-tabular text-right text-slate-900 bg-white disabled:opacity-45"
                                />
                                <span>%</span>
                              </label>

                              <label className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                                <span>Yield</span>
                                <input
                                  type="number"
                                  step="1"
                                  min="40"
                                  max="100"
                                  disabled={!draftIncludeTrimWastage}
                                  value={effYield}
                                  onChange={(e) => {
                                    const val = clampYieldPct(Number(e.target.value));
                                    const nextTrim = clampTrimLossPct(100 - val);
                                    setDraftRecipe((prev) =>
                                      prev.map((x, i) =>
                                        i === index
                                          ? { ...x, yieldPct: val, trimLossPct: nextTrim }
                                          : x
                                      )
                                    );
                                  }}
                                  className="w-14 h-8 px-1.5 border border-slate-300 rounded text-xs font-mono-tabular text-right text-slate-900 bg-white disabled:opacity-45"
                                />
                                <span>%</span>
                              </label>

                              <input
                                type="text"
                                placeholder="Prep note (optional)"
                                value={rc.prepNote || ''}
                                onChange={(e) => {
                                  const note = e.target.value;
                                  setDraftRecipe((prev) =>
                                    prev.map((x, i) => (i === index ? { ...x, prepNote: note } : x))
                                  );
                                }}
                                className="flex-1 min-w-[100px] h-8 px-2 border border-slate-200 rounded text-[11px] text-slate-700 bg-white"
                              />

                              <button
                                type="button"
                                onClick={() =>
                                  setDraftRecipe((prev) => prev.filter((_, i) => i !== index))
                                }
                                className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                                title="Remove ingredient line"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            {calcLine && (
                              <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                                <span
                                  className={
                                    calcLine.hasEnoughStock
                                      ? 'text-slate-500'
                                      : 'text-amber-800 font-semibold'
                                  }
                                >
                                  {calcLine.hasEnoughStock
                                    ? `Stock OK · On hand ${formatQty(calcLine.stockOnHand)} ${ing?.unit}`
                                    : `Short ${formatQty(calcLine.stockShortageQty)} ${ing?.unit} · On hand ${formatQty(calcLine.stockOnHand)} ${ing?.unit}`}
                                </span>
                                {isScaledBatch && (
                                  <span className="text-slate-500">
                                    {formatPKR(calcLine.perPortionLineCostPaisa)} / unit
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Combo Bundle Inherited Ingredients (Proportionally Scaled) */}
                {comboInheritedLines.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold text-slate-600">
                      Inherited Combo Slot Ingredients (Scaled for {formatQty(parsedTargetBatchQty)} {draftYieldUnit})
                    </p>
                    <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 bg-slate-50/50">
                      {comboInheritedLines.map((cl, i) => (
                        <div
                          key={`${cl.ingredientId}-combo-${i}`}
                          className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-slate-800 truncate">{cl.name}</p>
                            <p className="text-[11px] text-slate-500 font-mono-tabular">
                              {cl.fromComboSlot} · {formatQty(cl.scaledRawQty)} {cl.unit} @ {cl.yieldPct}% yield
                              {!cl.hasEnoughStock ? ` · Short ${formatQty(cl.stockShortageQty)} ${cl.unit}` : ''}
                            </p>
                          </div>
                          <span className="font-mono-tabular font-semibold text-slate-800 shrink-0">
                            {formatPKR(cl.scaledLineCostPaisa)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Add Ingredient Line */}
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                  <p className="text-[11px] font-semibold text-slate-700">
                    Add Mandi Ingredient{isScaledBatch ? ` (Qty for ${formatQty(parsedTargetBatchQty)} ${draftYieldUnit} batch)` : ''}
                  </p>
                  <div className="grid grid-cols-12 gap-2">
                    <select
                      value={addIngId}
                      onChange={(e) => setAddIngId(e.target.value)}
                      className="col-span-12 sm:col-span-7 h-9 px-2.5 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900"
                    >
                      {ctx.ingredients.map((ing) => (
                        <option key={ing.id} value={ing.id}>
                          {ing.name} ({formatPKR(activeRateOverrides[ing.id] ?? ing.avgCostPaisa)}/{ing.unit})
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      step="0.02"
                      min="0.005"
                      placeholder="Qty"
                      value={addQty}
                      onChange={(e) => setAddQty(e.target.value)}
                      className="col-span-5 sm:col-span-2 h-9 px-2 bg-white border border-slate-300 rounded-lg text-xs font-mono-tabular text-right"
                    />
                    <input
                      type="number"
                      step="1"
                      min="20"
                      max="100"
                      placeholder="Yield %"
                      value={addYield}
                      onChange={(e) => setAddYield(e.target.value)}
                      className="col-span-4 sm:col-span-2 h-9 px-2 bg-white border border-slate-300 rounded-lg text-xs font-mono-tabular text-right"
                      title="Edible yield %"
                    />
                    <button
                      type="button"
                      onClick={handleAddIngredientLine}
                      className="col-span-3 sm:col-span-1 h-9 bg-slate-900 hover:bg-slate-800 text-white rounded-lg inline-flex items-center justify-center cursor-pointer"
                      title="Add ingredient to recipe"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Ingredient Mandi Rate History Log */}
                {showHistory && (
                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-700">
                      Recent Mandi Fluctuations for This Dish&apos;s Ingredients
                    </div>
                    {selectedDishHistory.length === 0 ? (
                      <p className="p-3 text-xs text-slate-500">No historical rate entries recorded yet.</p>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {selectedDishHistory.map((h, idx) => (
                          <div key={idx} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-800 truncate">{h.ingredientName}</p>
                              <p className="text-[11px] text-slate-500 truncate">
                                {h.note || h.source} · {new Date(h.recordedAt).toLocaleDateString()}
                              </p>
                            </div>
                            <div className="text-right font-mono-tabular shrink-0">
                              <p className="font-semibold text-slate-900">
                                {formatPKR(h.avgCostPaisa)}/{h.unit}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                Spot {formatPKR(h.ratePaisa)}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Workbench Footer */}
              <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
                <span className="text-xs text-slate-500">
                  {isWorkbenchDirty ? 'Unsaved recipe, yield, or price edits' : 'Synced with live POS & Mandi stock'}
                </span>
                <div className="flex items-center gap-2">
                  {isWorkbenchDirty && (
                    <button
                      type="button"
                      onClick={() => {
                        const baseY = normalizeRecipeYieldQty(selectedItem.recipeYieldQty ?? 1);
                        setDraftRecipe(
                          selectedItem.recipe.map((r) => {
                            const ing = ctx.ingredients.find((i) => i.id === r.ingredientId);
                            const effTrim = resolveLineTrimLossPct(r, ing);
                            return {
                              ingredientId: r.ingredientId,
                              qtyPerUnit: r.qtyPerUnit,
                              yieldPct: clampYieldPct(100 - effTrim),
                              trimLossPct: effTrim,
                              prepNote: r.prepNote ?? '',
                            };
                          })
                        );
                        setDraftBaseYieldQty(baseY);
                        setDraftYieldUnit(selectedItem.recipeYieldUnit ?? 'portions');
                        setTargetBatchInput(formatQty(baseY));
                        setDraftIncludeTrimWastage(selectedItem.includeTrimWastage !== false);
                        setDraftWastageBufferPct(clampWastageBufferPct(selectedItem.wastageBufferPct ?? 0));
                        setDraftPricePkr((selectedItem.pricePaisa / 100).toFixed(0));
                        setDraftTargetPct(selectedItem.targetFoodCostPct ?? 32);
                      }}
                      className="h-9 px-3 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Discard
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={savingRecipe || !isWorkbenchDirty}
                    onClick={handleSaveWorkbench}
                    className="h-9 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingRecipe ? 'Saving...' : 'Save Recipe & Price'}</span>
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
