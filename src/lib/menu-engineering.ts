import type { Ingredient, MenuItem, Order } from '../types/rektrs.ts';

export type BcgQuadrant = 'STAR' | 'PLOWHORSE' | 'PUZZLE' | 'DOG';

export interface MenuEngineeringItemMetric {
  itemId: string;
  name: string;
  category: MenuItem['category'];
  station: MenuItem['station'];
  sellingPricePaisa: number;
  recipeCostPaisa: number;
  hasRecipe: boolean;
  unitMarginPaisa: number;
  foodCostPct: number;
  grossMarginPct: number;
  unitsSold: number;
  popularitySharePct: number;
  totalRevenuePaisa: number;
  totalCogsPaisa: number;
  totalContributionPaisa: number;
  quadrant: BcgQuadrant;
  soldOut86: boolean;
}

export interface MenuEngineeringReport {
  items: MenuEngineeringItemMetric[];
  totalUnitsSold: number;
  totalMenuRevenuePaisa: number;
  totalMenuCogsPaisa: number;
  totalContributionPaisa: number;
  weightedFoodCostPct: number;
  avgContributionMarginPaisa: number;
  popularityBenchmarkPct: number;
  quadrantCounts: Record<BcgQuadrant, number>;
  starRevenueSharePct: number;
  missingRecipeCount: number;
}

function computeRecipeCostForItem(
  item: MenuItem,
  catalog: MenuItem[],
  ingredients: Ingredient[],
  visited = new Set<string>()
): { costPaisa: number; hasRecipe: boolean } {
  if (visited.has(item.id)) return { costPaisa: 0, hasRecipe: false };
  visited.add(item.id);

  let costPaisa = 0;
  let hasRecipe = false;

  if (item.recipe && item.recipe.length > 0) {
    hasRecipe = true;
    for (const rc of item.recipe) {
      const ing = ingredients.find((i) => i.id === rc.ingredientId);
      if (ing) {
        costPaisa += Math.round(rc.qtyPerUnit * ing.avgCostPaisa);
      }
    }
  }

  // Include default first option from each combo slot when evaluating bundle COGS
  if (item.isCombo && item.comboSlots && item.comboSlots.length > 0) {
    for (const slot of item.comboSlots) {
      const firstOpt = slot.options[0];
      if (!firstOpt) continue;
      const subItem = catalog.find((c) => c.id === firstOpt.itemId);
      if (subItem) {
        const sub = computeRecipeCostForItem(subItem, catalog, ingredients, visited);
        if (sub.hasRecipe) {
          hasRecipe = true;
          costPaisa += sub.costPaisa;
        }
      }
    }
  }

  return { costPaisa, hasRecipe };
}

export function computeMenuEngineeringReport(
  catalog: MenuItem[],
  ingredients: Ingredient[],
  orders: Order[],
  branchName: string
): MenuEngineeringReport {
  const unitsByItem = new Map<string, number>();

  for (const ord of orders) {
    if (ord.status === 'VOIDED' || ord.status === 'REFUNDED') continue;
    for (const line of ord.items) {
      unitsByItem.set(line.itemId, (unitsByItem.get(line.itemId) || 0) + line.qty);
    }
  }

  // Compute raw economics per catalog item
  const raw = catalog.map((item) => {
    const sellingPricePaisa = item.branchPrices?.[branchName] ?? item.pricePaisa;
    const { costPaisa, hasRecipe } = computeRecipeCostForItem(item, catalog, ingredients);
    // If no explicit recipe is mapped yet, flag hasRecipe=false and estimate 34% COGS transparently
    const effectiveCostPaisa = hasRecipe ? costPaisa : Math.round(sellingPricePaisa * 0.34);
    const unitMarginPaisa = Math.max(0, sellingPricePaisa - effectiveCostPaisa);
    const foodCostPct =
      sellingPricePaisa > 0 ? Number(((effectiveCostPaisa / sellingPricePaisa) * 100).toFixed(1)) : 0;
    const grossMarginPct =
      sellingPricePaisa > 0 ? Number(((unitMarginPaisa / sellingPricePaisa) * 100).toFixed(1)) : 0;

    // Seed deterministic baseline velocity only when shift has zero orders at all, else use live orders
    const unitsSold = unitsByItem.get(item.id) || 0;
    const totalRevenuePaisa = sellingPricePaisa * unitsSold;
    const totalCogsPaisa = effectiveCostPaisa * unitsSold;
    const totalContributionPaisa = unitMarginPaisa * unitsSold;

    return {
      itemId: item.id,
      name: item.name,
      category: item.category,
      station: item.station,
      sellingPricePaisa,
      recipeCostPaisa: effectiveCostPaisa,
      hasRecipe,
      unitMarginPaisa,
      foodCostPct,
      grossMarginPct,
      unitsSold,
      totalRevenuePaisa,
      totalCogsPaisa,
      totalContributionPaisa,
      soldOut86: item.soldOut86,
    };
  });

  const totalUnitsSold = raw.reduce((s, r) => s + r.unitsSold, 0);
  const totalMenuRevenuePaisa = raw.reduce((s, r) => s + r.totalRevenuePaisa, 0);
  const totalMenuCogsPaisa = raw.reduce((s, r) => s + r.totalCogsPaisa, 0);
  const totalContributionPaisa = raw.reduce((s, r) => s + r.totalContributionPaisa, 0);

  // Classic Kasavana & Smith (BCG Hospitality) benchmarks:
  // 1) Popularity benchmark = (1 / N) * 70%
  // 2) Profitability benchmark = Weighted avg unit contribution margin (or simple mean if 0 orders yet)
  const itemCount = Math.max(1, raw.length);
  const popularityBenchmarkPct = Number(((100 / itemCount) * 0.7).toFixed(1));
  const avgContributionMarginPaisa =
    totalUnitsSold > 0
      ? Math.round(totalContributionPaisa / totalUnitsSold)
      : Math.round(raw.reduce((s, r) => s + r.unitMarginPaisa, 0) / itemCount);

  const weightedFoodCostPct =
    totalMenuRevenuePaisa > 0
      ? Number(((totalMenuCogsPaisa / totalMenuRevenuePaisa) * 100).toFixed(1))
      : raw.length > 0
      ? Number((raw.reduce((s, r) => s + r.foodCostPct, 0) / raw.length).toFixed(1))
      : 0;

  const quadrantCounts: Record<BcgQuadrant, number> = {
    STAR: 0,
    PLOWHORSE: 0,
    PUZZLE: 0,
    DOG: 0,
  };

  let starRevenuePaisa = 0;
  let missingRecipeCount = 0;

  const items: MenuEngineeringItemMetric[] = raw.map((r) => {
    if (!r.hasRecipe) missingRecipeCount++;
    const popularitySharePct =
      totalUnitsSold > 0 ? Number(((r.unitsSold / totalUnitsSold) * 100).toFixed(1)) : 0;
    const highPopularity = popularitySharePct >= popularityBenchmarkPct;
    const highProfit = r.unitMarginPaisa >= avgContributionMarginPaisa;

    let quadrant: BcgQuadrant;
    if (highProfit && highPopularity) quadrant = 'STAR';
    else if (!highProfit && highPopularity) quadrant = 'PLOWHORSE';
    else if (highProfit && !highPopularity) quadrant = 'PUZZLE';
    else quadrant = 'DOG';

    quadrantCounts[quadrant]++;
    if (quadrant === 'STAR') starRevenuePaisa += r.totalRevenuePaisa;

    return {
      ...r,
      popularitySharePct,
      quadrant,
    };
  });

  const starRevenueSharePct =
    totalMenuRevenuePaisa > 0
      ? Number(((starRevenuePaisa / totalMenuRevenuePaisa) * 100).toFixed(1))
      : 0;

  return {
    items,
    totalUnitsSold,
    totalMenuRevenuePaisa,
    totalMenuCogsPaisa,
    totalContributionPaisa,
    weightedFoodCostPct,
    avgContributionMarginPaisa,
    popularityBenchmarkPct,
    quadrantCounts,
    starRevenueSharePct,
    missingRecipeCount,
  };
}
