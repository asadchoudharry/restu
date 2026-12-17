/**
 * Recipe card printing — one shared path for the recipe screen.
 * Thermal goes direct to the POS/receipt printer selected in the Hardware
 * routing dropdowns (no print dialog; no reachable printer = queued job).
 * A4 goes through the tenant Print Centre A4 template.
 * Only real recipe data prints: no method/notes are invented when the dish
 * has none saved.
 */
import {
  hardwareHub,
  type EscPosJob,
  type RecipeCardParams,
} from '../lib/hardware-hub.ts';
import type { DishCostingBreakdown } from '../lib/recipe-costing.ts';
import type { MenuItem, PrinterProfile } from '../types/rektrs.ts';
import { formatPKR } from './money.ts';
import { printA4TableDocument, type A4TableDocument } from './printDocument.ts';

export function buildRecipeCardParams(
  item: MenuItem,
  breakdown: DishCostingBreakdown,
  branchName?: string
): RecipeCardParams {
  const baseYield = breakdown.baseYieldQty > 0 ? breakdown.baseYieldQty : 1;
  const notes: string[] = [];
  if (item.platingSpec?.garnishNotes?.trim()) notes.push(`Plating: ${item.platingSpec.garnishNotes.trim()}`);
  for (const step of item.platingSpec?.platingSteps || []) {
    if (step?.trim()) notes.push(step.trim());
  }
  return {
    branchName: branchName || '',
    dishName: item.name,
    category: item.category,
    station: item.station,
    yieldQty: breakdown.baseYieldQty,
    yieldUnit: breakdown.yieldUnit,
    lines: breakdown.lines.map((line) => ({
      ingredientName: line.name,
      // Breakdown rawQty is for the base yield; the card shows per portion.
      qtyPerPortion: Number((line.rawQty / baseYield).toFixed(4)),
      unit: line.unit,
      costPerPortionPaisa: line.perPortionLineCostPaisa || undefined,
      prepNote: line.prepNote,
    })),
    costPerPortionPaisa: breakdown.hasRecipe ? breakdown.recipeCostPaisa : undefined,
    sellingPricePaisa: breakdown.sellingPricePaisa || undefined,
    portionSpec: item.portionSpec?.trim() || undefined,
    methodSteps: (item.prepSopSteps || []).map((s) => s.trim()).filter(Boolean),
    notes,
    allergens: item.allergens?.length ? item.allergens : undefined,
  };
}

function formatQty(qty: number): string {
  return String(Number((Number(qty) || 0).toFixed(4)));
}

export function buildRecipeCardA4Document(
  item: MenuItem,
  breakdown: DishCostingBreakdown,
  branchName?: string
): A4TableDocument {
  const params = buildRecipeCardParams(item, breakdown, branchName);
  const noteParts: string[] = [];
  if (params.methodSteps?.length) {
    noteParts.push(
      ['Method:', ...params.methodSteps.map((step, idx) => `${idx + 1}. ${step}`)].join('\n')
    );
  }
  if (params.notes?.length) noteParts.push(params.notes.join('\n'));
  if (params.allergens?.length) noteParts.push(`Allergens: ${params.allergens.join(', ')}`);
  return {
    title: 'Recipe Card',
    subtitle: item.name,
    meta: [
      ['Dish', item.name],
      ['Category', item.category || ''],
      ['Station', item.station || ''],
      [
        'Base Yield',
        `${formatQty(breakdown.baseYieldQty)} ${breakdown.yieldUnit}`,
      ],
      ['Portion', params.portionSpec || ''],
      ['Branch', branchName || ''],
      ['Date', new Date().toLocaleString('en-PK')],
    ],
    columns: [
      { label: '#' },
      { label: 'Ingredient' },
      { label: 'Qty / Portion', align: 'right' },
      { label: 'Unit', align: 'center' },
      { label: 'Cost / Portion', align: 'right' },
    ],
    rows: params.lines.map((line, idx) => [
      idx + 1,
      line.prepNote ? `${line.ingredientName} — ${line.prepNote}` : line.ingredientName,
      formatQty(line.qtyPerPortion),
      line.unit,
      line.costPerPortionPaisa ? formatPKR(line.costPerPortionPaisa) : '—',
    ]),
    totals: [
      ...(params.costPerPortionPaisa
        ? [['Recipe Cost / Portion', formatPKR(params.costPerPortionPaisa)] as [string, string]]
        : []),
      ...(params.sellingPricePaisa
        ? [['Menu Price', formatPKR(params.sellingPricePaisa)] as [string, string]]
        : []),
    ],
    notes: noteParts.join('\n\n') || undefined,
    emptyText: 'No recipe ingredients mapped yet for this dish.',
  };
}

/** A4 recipe card through the tenant Print Centre A4 template. */
export function printRecipeCardA4(
  item: MenuItem,
  breakdown: DishCostingBreakdown,
  branchName?: string
): boolean {
  return printA4TableDocument(buildRecipeCardA4Document(item, breakdown, branchName));
}

/** Thermal recipe card direct on the selected POS/receipt printer — no dialog. */
export async function printRecipeCardThermal(
  item: MenuItem,
  breakdown: DishCostingBreakdown,
  branchName?: string,
  printer?: PrinterProfile | null
): Promise<EscPosJob> {
  return hardwareHub.printRecipeCard(buildRecipeCardParams(item, breakdown, branchName), {
    printer,
  });
}
