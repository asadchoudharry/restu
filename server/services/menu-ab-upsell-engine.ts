import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';

export interface MenuAbExperiment {
  id: string;
  experimentCode: string;
  menuItemId: string;
  menuItemName: string;
  variantALabel: string;
  variantAPricePaisa: number;
  variantBLabel: string;
  variantBPricePaisa: number;
  impressionsA: number;
  ordersA: number;
  impressionsB: number;
  ordersB: number;
  status: 'RUNNING' | 'WINNER_APPLIED' | 'PAUSED';
  winnerVariant?: 'A' | 'B';
  appliedAt?: string;
  createdAt: string;
}

export interface UpsellCrossSellRule {
  id: string;
  ruleCode: string;
  triggerMenuItemId: string;
  triggerMenuItemName: string;
  suggestedMenuItemId: string;
  suggestedMenuItemName: string;
  suggestedPricePaisa: number;
  bundleDiscountPaisa: number;
  promptText: string;
  active: boolean;
  shownCount: number;
  acceptedCount: number;
  incrementalRevenuePaisa: number;
  createdAt: string;
}

export interface TenantMenuAbUpsellState {
  experiments: MenuAbExperiment[];
  upsellRules: UpsellCrossSellRule[];
}

const tenantStates = new DurableTenantStore<TenantMenuAbUpsellState>('menu_ab_upsell');

export function getTenantMenuAbUpsellState(tenantId: string): TenantMenuAbUpsellState {
  let state = tenantStates.get(tenantId);
  if (!state) {
    state = {
      experiments: [],
      upsellRules: [],
    };
    tenantStates.set(tenantId, state);
    state = tenantStates.get(tenantId)!;
  }
  return state;
}

export function createMenuAbExperiment(
  state: TenantMenuAbUpsellState,
  db: RektrsDatabase,
  input: {
    menuItemId?: string;
    variantALabel?: string;
    variantAPricePaisa?: number;
    variantBLabel?: string;
    variantBPricePaisa?: number;
  }
): { ok: true; experiment: MenuAbExperiment } | { ok: false; error: string } {
  const dish = db.catalog.find((m) => m.id === input.menuItemId);
  if (!dish) {
    return { ok: false, error: 'Menu item not found in catalog.' };
  }

  const priceA = Math.round(Number(input.variantAPricePaisa ?? dish.pricePaisa));
  const priceB = Math.round(Number(input.variantBPricePaisa));
  if (!Number.isFinite(priceA) || priceA <= 0 || !Number.isFinite(priceB) || priceB <= 0) {
    return { ok: false, error: 'Both variantAPricePaisa and variantBPricePaisa must be positive.' };
  }

  const now = new Date();
  const experimentCode = `AB-${now.toISOString().slice(2, 10).replace(/-/g, '')}-${String(
    state.experiments.length + 1
  ).padStart(2, '0')}`;

  const experiment: MenuAbExperiment = {
    id: `abx-${crypto.randomUUID().slice(0, 8)}`,
    experimentCode,
    menuItemId: dish.id,
    menuItemName: dish.name,
    variantALabel: String(input.variantALabel || 'Control (Current Menu)').trim(),
    variantAPricePaisa: priceA,
    variantBLabel: String(input.variantBLabel || 'Challenger (New Price / Copy)').trim(),
    variantBPricePaisa: priceB,
    impressionsA: 0,
    ordersA: 0,
    impressionsB: 0,
    ordersB: 0,
    status: 'RUNNING',
    createdAt: now.toISOString(),
  };

  state.experiments.unshift(experiment);
  return { ok: true, experiment };
}

export function recordAbExperimentEvent(
  state: TenantMenuAbUpsellState,
  experimentId: string,
  variant: 'A' | 'B',
  eventType: 'IMPRESSION' | 'ORDER',
  count = 1
): { ok: true; experiment: MenuAbExperiment } | { ok: false; error: string } {
  const exp = state.experiments.find((e) => e.id === experimentId);
  if (!exp) {
    return { ok: false, error: 'Experiment not found.' };
  }
  if (exp.status !== 'RUNNING') {
    return { ok: false, error: 'Experiment is not currently RUNNING.' };
  }
  const n = Math.max(1, Math.round(Number(count) || 1));
  if (variant === 'A') {
    if (eventType === 'IMPRESSION') exp.impressionsA += n;
    else {
      exp.ordersA += n;
      if (exp.impressionsA < exp.ordersA) exp.impressionsA = exp.ordersA;
    }
  } else if (variant === 'B') {
    if (eventType === 'IMPRESSION') exp.impressionsB += n;
    else {
      exp.ordersB += n;
      if (exp.impressionsB < exp.ordersB) exp.impressionsB = exp.ordersB;
    }
  } else {
    return { ok: false, error: 'variant must be A or B.' };
  }
  return { ok: true, experiment: exp };
}

export function promoteAbWinnerToMenu(
  state: TenantMenuAbUpsellState,
  db: RektrsDatabase,
  experimentId: string,
  winnerVariant: 'A' | 'B'
):
  | { ok: true; experiment: MenuAbExperiment; newMenuPricePaisa: number }
  | { ok: false; code: 'NOT_FOUND' | 'ALREADY_APPLIED' | 'INVALID_VARIANT' | 'INSUFFICIENT_DATA'; error: string } {
  const exp = state.experiments.find((e) => e.id === experimentId);
  if (!exp) {
    return { ok: false, code: 'NOT_FOUND', error: 'Experiment not found.' };
  }
  if (exp.status === 'WINNER_APPLIED') {
    return { ok: false, code: 'ALREADY_APPLIED', error: 'Winning variant has already been applied to menu.' };
  }
  if (winnerVariant !== 'A' && winnerVariant !== 'B') {
    return { ok: false, code: 'INVALID_VARIANT', error: 'winnerVariant must be A or B.' };
  }

  const winnerOrders = winnerVariant === 'A' ? exp.ordersA : exp.ordersB;
  if (winnerOrders <= 0) {
    return {
      ok: false,
      code: 'INSUFFICIENT_DATA',
      error: 'This variant has no recorded orders yet, so it cannot be promoted as a winner.',
    };
  }
  const winningPrice = winnerVariant === 'A' ? exp.variantAPricePaisa : exp.variantBPricePaisa;
  const dish = db.catalog.find((m) => m.id === exp.menuItemId);
  if (dish) {
    dish.pricePaisa = winningPrice;
  }

  exp.status = 'WINNER_APPLIED';
  exp.winnerVariant = winnerVariant;
  exp.appliedAt = new Date().toISOString();

  return { ok: true, experiment: exp, newMenuPricePaisa: winningPrice };
}

export function upsertUpsellRule(
  state: TenantMenuAbUpsellState,
  db: RektrsDatabase,
  input: {
    triggerMenuItemId?: string;
    suggestedMenuItemId?: string;
    bundleDiscountPaisa?: number;
    promptText?: string;
    active?: boolean;
  }
): { ok: true; rule: UpsellCrossSellRule } | { ok: false; error: string } {
  const trigger = db.catalog.find((m) => m.id === input.triggerMenuItemId);
  const suggested = db.catalog.find((m) => m.id === input.suggestedMenuItemId);
  if (!trigger || !suggested) {
    return { ok: false, error: 'Both triggerMenuItemId and suggestedMenuItemId must exist in catalog.' };
  }
  if (trigger.id === suggested.id) {
    return { ok: false, error: 'Trigger item and suggested upsell item must be different.' };
  }

  const bundleDiscountPaisa = Math.max(0, Math.round(Number(input.bundleDiscountPaisa ?? 0)));
  if (bundleDiscountPaisa >= suggested.pricePaisa) {
    return { ok: false, error: 'bundleDiscountPaisa must be less than suggested item price.' };
  }

  const existing = state.upsellRules.find(
    (r) => r.triggerMenuItemId === trigger.id && r.suggestedMenuItemId === suggested.id
  );
  const promptText =
    String(input.promptText || '').trim() ||
    `Pair your ${trigger.name} with ${suggested.name}${
      bundleDiscountPaisa > 0 ? ` (Save PKR ${Math.round(bundleDiscountPaisa / 100)}!)` : ''
    }`;

  if (existing) {
    existing.bundleDiscountPaisa = bundleDiscountPaisa;
    existing.suggestedPricePaisa = suggested.pricePaisa;
    existing.promptText = promptText;
    if (typeof input.active === 'boolean') existing.active = input.active;
    return { ok: true, rule: existing };
  }

  const rule: UpsellCrossSellRule = {
    id: `ups-${crypto.randomUUID().slice(0, 8)}`,
    ruleCode: `UPS-${String(state.upsellRules.length + 1).padStart(3, '0')}`,
    triggerMenuItemId: trigger.id,
    triggerMenuItemName: trigger.name,
    suggestedMenuItemId: suggested.id,
    suggestedMenuItemName: suggested.name,
    suggestedPricePaisa: suggested.pricePaisa,
    bundleDiscountPaisa,
    promptText,
    active: input.active ?? true,
    shownCount: 0,
    acceptedCount: 0,
    incrementalRevenuePaisa: 0,
    createdAt: new Date().toISOString(),
  };
  state.upsellRules.unshift(rule);
  return { ok: true, rule };
}

export function recordUpsellConversion(
  state: TenantMenuAbUpsellState,
  ruleId: string,
  accepted: boolean
): { ok: true; rule: UpsellCrossSellRule } | { ok: false; error: string } {
  const rule = state.upsellRules.find((r) => r.id === ruleId);
  if (!rule) {
    return { ok: false, error: 'Upsell rule not found.' };
  }
  rule.shownCount += 1;
  if (accepted) {
    rule.acceptedCount += 1;
    rule.incrementalRevenuePaisa += Math.max(0, rule.suggestedPricePaisa - rule.bundleDiscountPaisa);
  }
  return { ok: true, rule };
}

export function getUpsellSuggestionsForCart(
  state: TenantMenuAbUpsellState,
  cartMenuItemIds: string[]
): UpsellCrossSellRule[] {
  const cartSet = new Set(cartMenuItemIds);
  return state.upsellRules.filter(
    (r) => r.active && cartSet.has(r.triggerMenuItemId) && !cartSet.has(r.suggestedMenuItemId)
  );
}

export function buildMenuAbUpsellOverview(state: TenantMenuAbUpsellState, db: RektrsDatabase) {
  const experiments = state.experiments.map((e) => {
    const convRateAPct =
      e.impressionsA > 0 ? Math.round((e.ordersA / e.impressionsA) * 1000) / 10 : 0;
    const convRateBPct =
      e.impressionsB > 0 ? Math.round((e.ordersB / e.impressionsB) * 1000) / 10 : 0;
    const revPer100A =
      e.impressionsA > 0 ? Math.round((e.ordersA * e.variantAPricePaisa * 100) / e.impressionsA) : 0;
    const revPer100B =
      e.impressionsB > 0 ? Math.round((e.ordersB * e.variantBPricePaisa * 100) / e.impressionsB) : 0;
    const revenueLiftPct =
      revPer100A > 0 ? Math.round(((revPer100B - revPer100A) / revPer100A) * 1000) / 10 : 0;
    return {
      ...e,
      convRateAPct,
      convRateBPct,
      revPer100A,
      revPer100B,
      revenueLiftPct,
    };
  });

  const upsellRules = state.upsellRules.map((r) => ({
    ...r,
    attachRatePct:
      r.shownCount > 0 ? Math.round((r.acceptedCount / r.shownCount) * 1000) / 10 : 0,
  }));

  const totalShown = state.upsellRules.reduce((s, r) => s + r.shownCount, 0);
  const totalAccepted = state.upsellRules.reduce((s, r) => s + r.acceptedCount, 0);
  const totalIncrementalRevenuePaisa = state.upsellRules.reduce(
    (s, r) => s + r.incrementalRevenuePaisa,
    0
  );

  return {
    kpis: {
      runningExperimentsCount: state.experiments.filter((e) => e.status === 'RUNNING').length,
      winnersAppliedCount: state.experiments.filter((e) => e.status === 'WINNER_APPLIED').length,
      activeUpsellRulesCount: state.upsellRules.filter((r) => r.active).length,
      overallAttachRatePct:
        totalShown > 0 ? Math.round((totalAccepted / totalShown) * 1000) / 10 : 0,
      totalIncrementalRevenuePaisa,
      avgBasketLiftPaisa:
        totalAccepted > 0 ? Math.round(totalIncrementalRevenuePaisa / totalAccepted) : 0,
    },
    experiments,
    upsellRules,
    catalogItems: db.catalog.map((m) => ({
      id: m.id,
      name: m.name,
      category: m.category,
      pricePaisa: m.pricePaisa,
    })),
  };
}
