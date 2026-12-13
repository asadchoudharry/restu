import type { Ingredient, MenuItem, RecipeComponent } from '../types/rektrs.ts';

export type RecipeYieldUnit = NonNullable<MenuItem['recipeYieldUnit']>;

export interface RecipeLineBreakdown {
  ingredientId: string;
  name: string;
  unit: Ingredient['unit'];
  /** Base recipe usable quantity (for baseYieldQty) */
  rawQty: number;
  /** Applied trimming / peeling / prep loss % (0..60). 0 when includeTrimWastage is false. */
  trimLossPct: number;
  /** Edible prep/trim yield % = 100 - trimLossPct (40..100) */
  yieldPct: number;
  /** Base recipe stock pull qty after trimming loss */
  effectiveQty: number;
  /** Base recipe qty lost to trimming/wastage (effectiveQty - rawQty) */
  trimLossQty: number;
  /** Proportionally scaled usable qty for targetBatchQty */
  scaledRawQty: number;
  /** Proportionally scaled stock pull qty (accounting for trim/wastage %) for targetBatchQty */
  scaledEffectiveQty: number;
  /** Proportionally scaled qty lost to trimming for targetBatchQty */
  scaledTrimLossQty: number;
  unitCostPaisa: number;
  previousUnitCostPaisa: number;
  spotUnitCostPaisa: number;
  /** Zero-loss base cost (for baseYieldQty) */
  baseLineCostPaisa: number;
  /** Net cost including trimming loss (for baseYieldQty) */
  lineCostPaisa: number;
  previousLineCostPaisa: number;
  spotLineCostPaisa: number;
  /** Base cost for a single menu unit (without trimming loss) */
  perPortionBaseLineCostPaisa: number;
  /** Net cost for a single menu unit (reflecting trimming loss) */
  perPortionLineCostPaisa: number;
  /** Extra cost per single unit caused by trimming loss */
  perPortionTrimLossCostPaisa: number;
  /** Proportionally scaled zero-loss base cost for targetBatchQty */
  scaledBaseLineCostPaisa: number;
  /** Proportionally scaled net cost for targetBatchQty */
  scaledLineCostPaisa: number;
  /** Proportionally scaled trimming loss cost for targetBatchQty */
  scaledTrimLossCostPaisa: number;
  scaledPreviousLineCostPaisa: number;
  /** Delta on a single portion vs previous Mandi rate */
  lineDeltaPaisa: number;
  /** Delta on the scaled batch vs previous Mandi rate */
  scaledLineDeltaPaisa: number;
  costSharePct: number;
  /** Current Mandi inventory stock on hand */
  stockOnHand: number;
  /** Quantity short if scaledEffectiveQty exceeds stockOnHand */
  stockShortageQty: number;
  hasEnoughStock: boolean;
  prepNote?: string;
  fromComboSlot?: string;
}

export interface DishCostingBreakdown {
  itemId: string;
  itemName: string;
  category: MenuItem['category'];
  sellingPricePaisa: number;
  targetFoodCostPct: number;
  hasRecipe: boolean;
  /** Whether optional trim & wastage loss adjustments are active for net cost */
  includeTrimWastage: boolean;
  /** Optional dish-level prep/spoilage wastage buffer % (0..25) */
  wastageBufferPct: number;
  /** Base recipe yield (e.g. 1 portion, 4 servings, 10 plates) */
  baseYieldQty: number;
  yieldUnit: RecipeYieldUnit;
  /** Target batch quantity currently being scaled */
  targetBatchQty: number;
  /** Exact proportional multiplier = targetBatchQty / baseYieldQty */
  scaleFactor: number;
  lines: RecipeLineBreakdown[];
  /** Per-single-unit zero-loss base ingredient cost */
  baseRecipeCostPaisa: number;
  /** Per-single-unit extra cost from per-ingredient trimming losses */
  trimLossCostPaisa: number;
  /** Per-single-unit extra cost from optional dish-level kitchen wastage buffer */
  wastageBufferCostPaisa: number;
  /** Per-single-unit total loss cost (trimLossCostPaisa + wastageBufferCostPaisa) */
  totalLossCostPaisa: number;
  /** Effective % cost uplift caused by trimming & wastage over zero-loss base cost */
  effectiveLossPct: number;
  /** Per-single-unit (1 portion) NET COGS reflecting trimming & wastage losses */
  recipeCostPaisa: number;
  previousRecipeCostPaisa: number;
  spotRecipeCostPaisa: number;
  /** Total batch zero-loss base cost for targetBatchQty */
  batchBaseRecipeCostPaisa: number;
  /** Total batch trim loss cost for targetBatchQty */
  batchTrimLossCostPaisa: number;
  /** Total batch dish wastage buffer cost for targetBatchQty */
  batchWastageBufferCostPaisa: number;
  /** Total batch loss cost (trim + wastage buffer) */
  batchTotalLossCostPaisa: number;
  /** Total batch NET COGS for targetBatchQty */
  batchRecipeCostPaisa: number;
  batchPreviousRecipeCostPaisa: number;
  batchSpotRecipeCostPaisa: number;
  batchRevenuePaisa: number;
  batchGrossProfitPaisa: number;
  /** Per-portion delta vs prior Mandi price */
  costDeltaPaisa: number;
  costDeltaPct: number;
  /** Per-portion gross profit */
  grossProfitPaisa: number;
  foodCostPct: number;
  previousFoodCostPct: number;
  grossMarginPct: number;
  suggestedPricePaisa: number;
  fpNetMarginPct: number;
  overTarget: boolean;
  /** Maximum batch quantity producible from current Mandi stock on hand */
  maxProducibleQty: number | null;
  /** Count of recipe ingredients with insufficient stock for targetBatchQty */
  shortageCount: number;
}

export interface MandiFluctuationImpactRow {
  itemId: string;
  itemName: string;
  category: MenuItem['category'];
  sellingPricePaisa: number;
  oldCostPaisa: number;
  newCostPaisa: number;
  costDeltaPaisa: number;
  oldFoodCostPct: number;
  newFoodCostPct: number;
  foodCostDeltaPct: number;
  targetFoodCostPct: number;
  crossedOverTarget: boolean;
  suggestedPricePaisa: number;
}

export function clampYieldPct(yieldPct?: number): number {
  if (typeof yieldPct !== 'number' || !Number.isFinite(yieldPct) || yieldPct <= 0) return 100;
  return Math.max(40, Math.min(100, Math.round(yieldPct)));
}

export function clampTrimLossPct(trimLossPct?: number): number {
  if (typeof trimLossPct !== 'number' || !Number.isFinite(trimLossPct) || trimLossPct <= 0) return 0;
  return Math.max(0, Math.min(60, Number(trimLossPct.toFixed(1))));
}

export function clampWastageBufferPct(wastageBufferPct?: number): number {
  if (typeof wastageBufferPct !== 'number' || !Number.isFinite(wastageBufferPct) || wastageBufferPct <= 0) return 0;
  return Math.max(0, Math.min(25, Number(wastageBufferPct.toFixed(1))));
}

/**
 * Resolves the effective trim/wastage loss % for a recipe component, respecting
 * the dish-level `includeTrimWastage` toggle and falling back to yieldPct / ingredient default.
 */
export function resolveLineTrimLossPct(
  rc: Pick<RecipeComponent, 'trimLossPct' | 'yieldPct'>,
  ing?: Pick<Ingredient, 'defaultYieldPct'>,
  includeTrimWastage = true
): number {
  if (!includeTrimWastage) return 0;
  if (typeof rc.trimLossPct === 'number' && Number.isFinite(rc.trimLossPct)) {
    return clampTrimLossPct(rc.trimLossPct);
  }
  if (typeof rc.yieldPct === 'number' && Number.isFinite(rc.yieldPct)) {
    return clampTrimLossPct(100 - clampYieldPct(rc.yieldPct));
  }
  if (typeof ing?.defaultYieldPct === 'number' && Number.isFinite(ing.defaultYieldPct)) {
    return clampTrimLossPct(100 - clampYieldPct(ing.defaultYieldPct));
  }
  return 0;
}

export function normalizeRecipeYieldQty(qty?: number): number {
  if (typeof qty !== 'number' || !Number.isFinite(qty) || qty <= 0) return 1;
  return Number(Math.max(0.1, Math.min(10000, qty)).toFixed(2));
}

/**
 * Proportionally rescales every ingredient component's quantity when a recipe's
 * batch yield changes from `fromYieldQty` to `toYieldQty`.
 */
export function rescaleRecipeComponents(
  recipe: RecipeComponent[],
  fromYieldQty: number,
  toYieldQty: number
): RecipeComponent[] {
  const safeFrom = normalizeRecipeYieldQty(fromYieldQty);
  const safeTo = normalizeRecipeYieldQty(toYieldQty);
  const factor = safeTo / safeFrom;
  return recipe.map((rc) => ({
    ...rc,
    qtyPerUnit: Number(Math.max(0.0001, rc.qtyPerUnit * factor).toFixed(4)),
  }));
}

/**
 * Computes effective net kitchen cost for a recipe line accounting for edible yield %
 * (or equivalently, trim/wastage loss % where yieldPct = 100 - trimLossPct).
 * Example: 0.25 kg usable chicken at Rs 800/kg with 20% trim loss (80% yield)
 * requires 0.25 / 0.80 = 0.3125 kg purchased => Rs 250 net cost (Rs 200 base + Rs 50 trim loss).
 */
export function computeLineCostPaisa(qtyPerUnit: number, unitRatePaisa: number, yieldPct = 100): number {
  const safeYield = Math.max(40, Math.min(100, Number.isFinite(yieldPct) && yieldPct > 0 ? yieldPct : 100));
  if (qtyPerUnit <= 0 || unitRatePaisa <= 0) return 0;
  const effectiveQty = qtyPerUnit / (safeYield / 100);
  return Math.round(effectiveQty * unitRatePaisa);
}

/**
 * Computes suggested selling price rounded cleanly to the nearest Rs 10 (1,000 paisa)
 * to meet the desired target Food Cost %.
 */
export function computeSuggestedPricePaisa(recipeCostPaisa: number, targetFoodCostPct = 32): number {
  const safeTarget = Math.max(10, Math.min(80, targetFoodCostPct || 32));
  if (recipeCostPaisa <= 0) return 0;
  const raw = recipeCostPaisa / (safeTarget / 100);
  return Math.ceil(raw / 1000) * 1000;
}

/**
 * Recursively collects recipe lines for a menu item, normalizing combo sub-item lines
 * by their own recipeYieldQty so bundled items scale accurately per single combo unit.
 */
function flattenRecipeComponents(
  item: MenuItem,
  catalog: MenuItem[],
  recipeOverride?: RecipeComponent[],
  baseYieldOverride?: number,
  visited = new Set<string>(),
  comboSlotLabel?: string
): Array<RecipeComponent & { fromComboSlot?: string; componentDivisor: number }> {
  if (visited.has(item.id)) return [];
  visited.add(item.id);

  const collected: Array<RecipeComponent & { fromComboSlot?: string; componentDivisor: number }> = [];
  const sourceRecipe = recipeOverride ?? item.recipe ?? [];
  const ownDivisor = normalizeRecipeYieldQty(baseYieldOverride ?? item.recipeYieldQty ?? 1);

  for (const rc of sourceRecipe) {
    collected.push({ ...rc, fromComboSlot: comboSlotLabel, componentDivisor: ownDivisor });
  }

  if (!recipeOverride && item.isCombo && item.comboSlots && item.comboSlots.length > 0) {
    for (const slot of item.comboSlots) {
      const firstOpt = slot.options[0];
      if (!firstOpt) continue;
      const subItem = catalog.find((c) => c.id === firstOpt.itemId);
      if (subItem) {
        collected.push(
          ...flattenRecipeComponents(subItem, catalog, undefined, undefined, visited, `${slot.title}: ${subItem.name}`)
        );
      }
    }
  }

  return collected;
}

export function computeRecipeCosting(
  item: MenuItem,
  catalog: MenuItem[],
  ingredients: Ingredient[],
  options?: {
    recipeOverride?: RecipeComponent[];
    sellingPriceOverridePaisa?: number;
    targetFoodCostOverridePct?: number;
    /** Optional override for whether trimming & wastage losses are included in net cost */
    includeTrimWastageOverride?: boolean;
    /** Optional override for dish-level prep/spoilage wastage buffer % (0..25) */
    wastageBufferPctOverride?: number;
    /** Base yield of the recipe (defaults to item.recipeYieldQty ?? 1) */
    baseYieldQtyOverride?: number;
    yieldUnitOverride?: RecipeYieldUnit;
    /** Target batch size to scale ingredients proportionally to (defaults to baseYieldQty) */
    targetBatchQty?: number;
    /** Optional What-If or prospective Mandi rate overrides keyed by ingredientId (in paisa per unit) */
    ingredientRateOverrides?: Record<string, number>;
    /** Commission rate for aggregator comparison (default 24% Foodpanda PK) */
    foodpandaCommissionPct?: number;
  }
): DishCostingBreakdown {
  const ingredientMap = new Map<string, Ingredient>();
  for (const ing of ingredients) {
    ingredientMap.set(ing.id, ing);
  }

  const overrides = options?.ingredientRateOverrides ?? {};
  const sellingPricePaisa = options?.sellingPriceOverridePaisa ?? item.pricePaisa;
  const targetFoodCostPct = options?.targetFoodCostOverridePct ?? item.targetFoodCostPct ?? 32;
  const includeTrimWastage = options?.includeTrimWastageOverride ?? item.includeTrimWastage ?? true;
  const rawBufferPct = clampWastageBufferPct(options?.wastageBufferPctOverride ?? item.wastageBufferPct ?? 0);
  const wastageBufferPct = includeTrimWastage ? rawBufferPct : 0;
  const baseYieldQty = normalizeRecipeYieldQty(options?.baseYieldQtyOverride ?? item.recipeYieldQty ?? 1);
  const yieldUnit: RecipeYieldUnit = options?.yieldUnitOverride ?? item.recipeYieldUnit ?? 'portions';
  const targetBatchQty = normalizeRecipeYieldQty(options?.targetBatchQty ?? baseYieldQty);
  const scaleFactor = Number((targetBatchQty / baseYieldQty).toFixed(6));
  const fpComm = (options?.foodpandaCommissionPct ?? 24) / 100;

  const flatComponents = flattenRecipeComponents(item, catalog, options?.recipeOverride, baseYieldQty);
  const hasRecipe = flatComponents.length > 0;

  // Aggregate per-ingredient required stock per single portion so maxProducibleQty handles duplicate ingredients cleanly
  const perPortionEffectiveByIng = new Map<string, number>();

  const rawLines = flatComponents.map((rc) => {
    const ing = ingredientMap.get(rc.ingredientId);
    const trimLossPct = resolveLineTrimLossPct(rc, ing, includeTrimWastage);
    const yieldPct = Number((100 - trimLossPct).toFixed(1));
    const effectiveQty = Number((rc.qtyPerUnit / (yieldPct / 100)).toFixed(4));
    const trimLossQty = Number(Math.max(0, effectiveQty - rc.qtyPerUnit).toFixed(4));

    const lineScale = rc.fromComboSlot
      ? targetBatchQty / rc.componentDivisor
      : scaleFactor;
    const perPortionFactor = 1 / rc.componentDivisor;

    const scaledRawQty = Number((rc.qtyPerUnit * lineScale).toFixed(4));
    const scaledEffectiveQty = Number((effectiveQty * lineScale).toFixed(4));
    const scaledTrimLossQty = Number(Math.max(0, scaledEffectiveQty - scaledRawQty).toFixed(4));

    const perPortionEff = effectiveQty * perPortionFactor * (1 + wastageBufferPct / 100);
    perPortionEffectiveByIng.set(
      rc.ingredientId,
      (perPortionEffectiveByIng.get(rc.ingredientId) || 0) + perPortionEff
    );

    const currentBaseRate = ing?.avgCostPaisa ?? 0;
    const unitCostPaisa = overrides[rc.ingredientId] !== undefined ? overrides[rc.ingredientId] : currentBaseRate;
    const previousUnitCostPaisa =
      overrides[rc.ingredientId] !== undefined
        ? currentBaseRate
        : (ing?.previousAvgCostPaisa ?? currentBaseRate);
    const spotUnitCostPaisa =
      overrides[rc.ingredientId] !== undefined
        ? overrides[rc.ingredientId]
        : (ing?.lastMandiRatePaisa ?? currentBaseRate);

    const baseLineCostPaisa = computeLineCostPaisa(rc.qtyPerUnit, unitCostPaisa, 100);
    const lineCostPaisa = computeLineCostPaisa(rc.qtyPerUnit, unitCostPaisa, yieldPct);
    const previousLineCostPaisa = computeLineCostPaisa(rc.qtyPerUnit, previousUnitCostPaisa, yieldPct);
    const spotLineCostPaisa = computeLineCostPaisa(rc.qtyPerUnit, spotUnitCostPaisa, yieldPct);

    const perPortionBaseLineCostPaisa = computeLineCostPaisa(rc.qtyPerUnit * perPortionFactor, unitCostPaisa, 100);
    const perPortionLineCostPaisa = computeLineCostPaisa(rc.qtyPerUnit * perPortionFactor, unitCostPaisa, yieldPct);
    const perPortionTrimLossCostPaisa = Math.max(0, perPortionLineCostPaisa - perPortionBaseLineCostPaisa);
    const perPortionPrevCostPaisa = computeLineCostPaisa(rc.qtyPerUnit * perPortionFactor, previousUnitCostPaisa, yieldPct);
    const perPortionSpotCostPaisa = computeLineCostPaisa(rc.qtyPerUnit * perPortionFactor, spotUnitCostPaisa, yieldPct);

    const scaledBaseLineCostPaisa = computeLineCostPaisa(rc.qtyPerUnit * lineScale, unitCostPaisa, 100);
    const scaledLineCostPaisa = computeLineCostPaisa(rc.qtyPerUnit * lineScale, unitCostPaisa, yieldPct);
    const scaledTrimLossCostPaisa = Math.max(0, scaledLineCostPaisa - scaledBaseLineCostPaisa);
    const scaledPreviousLineCostPaisa = computeLineCostPaisa(rc.qtyPerUnit * lineScale, previousUnitCostPaisa, yieldPct);
    const scaledSpotLineCostPaisa = computeLineCostPaisa(rc.qtyPerUnit * lineScale, spotUnitCostPaisa, yieldPct);

    const stockOnHand = ing?.stockQty ?? 0;
    const stockShortageQty = Math.max(0, Number((scaledEffectiveQty - stockOnHand).toFixed(4)));

    return {
      ingredientId: rc.ingredientId,
      name: ing?.name ?? rc.ingredientId,
      unit: ing?.unit ?? ('unit' as Ingredient['unit']),
      rawQty: rc.qtyPerUnit,
      trimLossPct,
      yieldPct,
      effectiveQty,
      trimLossQty,
      scaledRawQty,
      scaledEffectiveQty,
      scaledTrimLossQty,
      unitCostPaisa,
      previousUnitCostPaisa,
      spotUnitCostPaisa,
      baseLineCostPaisa,
      lineCostPaisa,
      previousLineCostPaisa,
      spotLineCostPaisa,
      perPortionBaseLineCostPaisa,
      perPortionLineCostPaisa,
      perPortionTrimLossCostPaisa,
      perPortionPrevCostPaisa,
      perPortionSpotCostPaisa,
      scaledBaseLineCostPaisa,
      scaledLineCostPaisa,
      scaledTrimLossCostPaisa,
      scaledPreviousLineCostPaisa,
      scaledSpotLineCostPaisa,
      lineDeltaPaisa: perPortionLineCostPaisa - perPortionPrevCostPaisa,
      scaledLineDeltaPaisa: scaledLineCostPaisa - scaledPreviousLineCostPaisa,
      costSharePct: 0,
      stockOnHand,
      stockShortageQty,
      hasEnoughStock: stockShortageQty === 0,
      prepNote: rc.prepNote,
      fromComboSlot: rc.fromComboSlot,
    };
  });

  // Per single selling unit totals (Base -> +Trim Loss -> +Optional Dish Wastage Buffer = Net COGS)
  const baseRecipeCostPaisa = rawLines.reduce((s, l) => s + l.perPortionBaseLineCostPaisa, 0);
  const trimmedRecipeCostPaisa = rawLines.reduce((s, l) => s + l.perPortionLineCostPaisa, 0);
  const trimLossCostPaisa = Math.max(0, trimmedRecipeCostPaisa - baseRecipeCostPaisa);
  const wastageBufferCostPaisa = Math.round(trimmedRecipeCostPaisa * (wastageBufferPct / 100));
  const totalLossCostPaisa = trimLossCostPaisa + wastageBufferCostPaisa;
  const recipeCostPaisa = trimmedRecipeCostPaisa + wastageBufferCostPaisa;

  const trimmedPrevPaisa = rawLines.reduce((s, l) => s + l.perPortionPrevCostPaisa, 0);
  const previousRecipeCostPaisa = trimmedPrevPaisa + Math.round(trimmedPrevPaisa * (wastageBufferPct / 100));
  const trimmedSpotPaisa = rawLines.reduce((s, l) => s + l.perPortionSpotCostPaisa, 0);
  const spotRecipeCostPaisa = trimmedSpotPaisa + Math.round(trimmedSpotPaisa * (wastageBufferPct / 100));

  const effectiveLossPct =
    baseRecipeCostPaisa > 0 ? Number(((totalLossCostPaisa / baseRecipeCostPaisa) * 100).toFixed(1)) : 0;

  // Scaled batch totals (for targetBatchQty)
  const batchBaseRecipeCostPaisa = rawLines.reduce((s, l) => s + l.scaledBaseLineCostPaisa, 0);
  const batchTrimmedPaisa = rawLines.reduce((s, l) => s + l.scaledLineCostPaisa, 0);
  const batchTrimLossCostPaisa = Math.max(0, batchTrimmedPaisa - batchBaseRecipeCostPaisa);
  const batchWastageBufferCostPaisa = Math.round(batchTrimmedPaisa * (wastageBufferPct / 100));
  const batchTotalLossCostPaisa = batchTrimLossCostPaisa + batchWastageBufferCostPaisa;
  const batchRecipeCostPaisa = batchTrimmedPaisa + batchWastageBufferCostPaisa;

  const batchTrimmedPrevPaisa = rawLines.reduce((s, l) => s + l.scaledPreviousLineCostPaisa, 0);
  const batchPreviousRecipeCostPaisa =
    batchTrimmedPrevPaisa + Math.round(batchTrimmedPrevPaisa * (wastageBufferPct / 100));
  const batchTrimmedSpotPaisa = rawLines.reduce((s, l) => s + l.scaledSpotLineCostPaisa, 0);
  const batchSpotRecipeCostPaisa =
    batchTrimmedSpotPaisa + Math.round(batchTrimmedSpotPaisa * (wastageBufferPct / 100));

  const batchRevenuePaisa = Math.round(sellingPricePaisa * targetBatchQty);
  const batchGrossProfitPaisa = batchRevenuePaisa - batchRecipeCostPaisa;

  const lines: RecipeLineBreakdown[] = rawLines.map((l) => ({
    ingredientId: l.ingredientId,
    name: l.name,
    unit: l.unit,
    rawQty: l.rawQty,
    trimLossPct: l.trimLossPct,
    yieldPct: l.yieldPct,
    effectiveQty: l.effectiveQty,
    trimLossQty: l.trimLossQty,
    scaledRawQty: l.scaledRawQty,
    scaledEffectiveQty: l.scaledEffectiveQty,
    scaledTrimLossQty: l.scaledTrimLossQty,
    unitCostPaisa: l.unitCostPaisa,
    previousUnitCostPaisa: l.previousUnitCostPaisa,
    spotUnitCostPaisa: l.spotUnitCostPaisa,
    baseLineCostPaisa: l.baseLineCostPaisa,
    lineCostPaisa: l.lineCostPaisa,
    previousLineCostPaisa: l.previousLineCostPaisa,
    spotLineCostPaisa: l.spotLineCostPaisa,
    perPortionBaseLineCostPaisa: l.perPortionBaseLineCostPaisa,
    perPortionLineCostPaisa: l.perPortionLineCostPaisa,
    perPortionTrimLossCostPaisa: l.perPortionTrimLossCostPaisa,
    scaledBaseLineCostPaisa: l.scaledBaseLineCostPaisa,
    scaledLineCostPaisa: l.scaledLineCostPaisa,
    scaledTrimLossCostPaisa: l.scaledTrimLossCostPaisa,
    scaledPreviousLineCostPaisa: l.scaledPreviousLineCostPaisa,
    lineDeltaPaisa: l.lineDeltaPaisa,
    scaledLineDeltaPaisa: l.scaledLineDeltaPaisa,
    costSharePct:
      trimmedRecipeCostPaisa > 0 ? Number(((l.perPortionLineCostPaisa / trimmedRecipeCostPaisa) * 100).toFixed(1)) : 0,
    stockOnHand: l.stockOnHand,
    stockShortageQty: l.stockShortageQty,
    hasEnoughStock: l.hasEnoughStock,
    prepNote: l.prepNote,
    fromComboSlot: l.fromComboSlot,
  }));

  // Compute maximum producible portions based on bottleneck ingredient in live Mandi stock
  let maxProducibleQty: number | null = null;
  if (hasRecipe && perPortionEffectiveByIng.size > 0) {
    let minCap = Number.POSITIVE_INFINITY;
    for (const [ingId, reqPerPortion] of perPortionEffectiveByIng.entries()) {
      if (reqPerPortion <= 0) continue;
      const stock = ingredientMap.get(ingId)?.stockQty ?? 0;
      const cap = Math.floor(stock / reqPerPortion);
      if (cap < minCap) minCap = cap;
    }
    maxProducibleQty = Number.isFinite(minCap) ? Math.max(0, minCap) : null;
  }

  const shortageCount = lines.filter((l) => !l.hasEnoughStock).length;

  const costDeltaPaisa = recipeCostPaisa - previousRecipeCostPaisa;
  const costDeltaPct =
    previousRecipeCostPaisa > 0 ? Number(((costDeltaPaisa / previousRecipeCostPaisa) * 100).toFixed(1)) : 0;

  const grossProfitPaisa = sellingPricePaisa - recipeCostPaisa;
  const foodCostPct =
    sellingPricePaisa > 0 ? Number(((recipeCostPaisa / sellingPricePaisa) * 100).toFixed(1)) : 0;
  const previousFoodCostPct =
    sellingPricePaisa > 0 ? Number(((previousRecipeCostPaisa / sellingPricePaisa) * 100).toFixed(1)) : 0;
  const grossMarginPct =
    sellingPricePaisa > 0 ? Number(((grossProfitPaisa / sellingPricePaisa) * 100).toFixed(1)) : 0;

  const fpPrice = item.channelPrices?.FOODPANDA ?? sellingPricePaisa;
  const fpNetAfterCommPaisa = Math.round(fpPrice * (1 - fpComm));
  const fpNetMarginPct =
    fpPrice > 0 ? Number((((fpNetAfterCommPaisa - recipeCostPaisa) / fpPrice) * 100).toFixed(1)) : 0;

  const suggestedPricePaisa = computeSuggestedPricePaisa(recipeCostPaisa, targetFoodCostPct);

  return {
    itemId: item.id,
    itemName: item.name,
    category: item.category,
    sellingPricePaisa,
    targetFoodCostPct,
    hasRecipe,
    includeTrimWastage,
    wastageBufferPct,
    baseYieldQty,
    yieldUnit,
    targetBatchQty,
    scaleFactor: Number(scaleFactor.toFixed(3)),
    lines,
    baseRecipeCostPaisa,
    trimLossCostPaisa,
    wastageBufferCostPaisa,
    totalLossCostPaisa,
    effectiveLossPct,
    recipeCostPaisa,
    previousRecipeCostPaisa,
    spotRecipeCostPaisa,
    batchBaseRecipeCostPaisa,
    batchTrimLossCostPaisa,
    batchWastageBufferCostPaisa,
    batchTotalLossCostPaisa,
    batchRecipeCostPaisa,
    batchPreviousRecipeCostPaisa,
    batchSpotRecipeCostPaisa,
    batchRevenuePaisa,
    batchGrossProfitPaisa,
    costDeltaPaisa,
    costDeltaPct,
    grossProfitPaisa,
    foodCostPct,
    previousFoodCostPct,
    grossMarginPct,
    suggestedPricePaisa,
    fpNetMarginPct,
    overTarget: hasRecipe && foodCostPct > targetFoodCostPct,
    maxProducibleQty,
    shortageCount,
  };
}

/**
 * Evaluates the exact blast radius of one or more Mandi ingredient price fluctuations
 * across the entire menu catalog.
 */
export function computeMandiFluctuationImpact(
  rateChangesPaisa: Record<string, number>,
  catalog: MenuItem[],
  ingredients: Ingredient[]
): MandiFluctuationImpactRow[] {
  const rows: MandiFluctuationImpactRow[] = [];

  for (const item of catalog) {
    const before = computeRecipeCosting(item, catalog, ingredients);
    const after = computeRecipeCosting(item, catalog, ingredients, {
      ingredientRateOverrides: rateChangesPaisa,
    });

    if (after.recipeCostPaisa === before.recipeCostPaisa) continue;

    rows.push({
      itemId: item.id,
      itemName: item.name,
      category: item.category,
      sellingPricePaisa: item.pricePaisa,
      oldCostPaisa: before.recipeCostPaisa,
      newCostPaisa: after.recipeCostPaisa,
      costDeltaPaisa: after.recipeCostPaisa - before.recipeCostPaisa,
      oldFoodCostPct: before.foodCostPct,
      newFoodCostPct: after.foodCostPct,
      foodCostDeltaPct: Number((after.foodCostPct - before.foodCostPct).toFixed(1)),
      targetFoodCostPct: after.targetFoodCostPct,
      crossedOverTarget: !before.overTarget && after.overTarget,
      suggestedPricePaisa: after.suggestedPricePaisa,
    });
  }

  return rows.sort((a, b) => Math.abs(b.costDeltaPaisa) - Math.abs(a.costDeltaPaisa));
}
