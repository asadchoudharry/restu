import type { Ingredient, MenuItem, Order } from '../types/rektrs.ts';
import { computeRecipeCosting } from './recipe-costing.ts';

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
  ingredients: Ingredient[]
): { costPaisa: number; hasRecipe: boolean } {
  const breakdown = computeRecipeCosting(item, catalog, ingredients);
  return { costPaisa: breakdown.recipeCostPaisa, hasRecipe: breakdown.hasRecipe };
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
    // No recipe mapped = cost unknown. Never estimate a COGS percentage:
    // uncosted items carry zero cost/margin here and are excluded from every
    // margin aggregate below; the UI shows them as "recipe not set".
    const effectiveCostPaisa = hasRecipe ? costPaisa : 0;
    const unitMarginPaisa = hasRecipe ? sellingPricePaisa - effectiveCostPaisa : 0;
    const foodCostPct =
      sellingPricePaisa > 0 ? Number(((effectiveCostPaisa / sellingPricePaisa) * 100).toFixed(1)) : 0;
    const grossMarginPct =
      sellingPricePaisa > 0 ? Number(((unitMarginPaisa / sellingPricePaisa) * 100).toFixed(1)) : 0;

    // Units sold come only from actual orders; zero stays zero.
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

  const costed = raw.filter((r) => r.hasRecipe);
  const totalUnitsSold = raw.reduce((s, r) => s + r.unitsSold, 0);
  const totalMenuRevenuePaisa = raw.reduce((s, r) => s + r.totalRevenuePaisa, 0);
  const costedRevenuePaisa = costed.reduce((s, r) => s + r.totalRevenuePaisa, 0);
  const totalMenuCogsPaisa = costed.reduce((s, r) => s + r.totalCogsPaisa, 0);
  const totalContributionPaisa = costed.reduce((s, r) => s + r.totalContributionPaisa, 0);
  const costedUnitsSold = costed.reduce((s, r) => s + r.unitsSold, 0);

  // Classic Kasavana & Smith (BCG Hospitality) benchmarks:
  // 1) Popularity benchmark = (1 / N) * 70%
  // 2) Profitability benchmark = Weighted avg unit contribution margin (or simple mean if 0 orders yet)
  const itemCount = Math.max(1, raw.length);
  const popularityBenchmarkPct = Number(((100 / itemCount) * 0.7).toFixed(1));
  const avgContributionMarginPaisa =
    costedUnitsSold > 0
      ? Math.round(totalContributionPaisa / costedUnitsSold)
      : costed.length > 0
        ? Math.round(costed.reduce((s, r) => s + r.unitMarginPaisa, 0) / costed.length)
        : 0;

  // Weighted over costed items only; 0 means "not measurable yet", and the
  // UI renders that as an empty state rather than a food-cost claim.
  const weightedFoodCostPct =
    costedRevenuePaisa > 0
      ? Number(((totalMenuCogsPaisa / costedRevenuePaisa) * 100).toFixed(1))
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

    if (r.hasRecipe) {
      quadrantCounts[quadrant]++;
      if (quadrant === 'STAR') starRevenuePaisa += r.totalRevenuePaisa;
    }

    return {
      ...r,
      popularitySharePct,
      quadrant,
    };
  });

  const starRevenueSharePct =
    costedRevenuePaisa > 0
      ? Number(((starRevenuePaisa / costedRevenuePaisa) * 100).toFixed(1))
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
