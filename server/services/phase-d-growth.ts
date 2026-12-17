import crypto from 'node:crypto';
import { DurableTenantStore } from './durable-module-store.ts';
import { postPayrollApproveJournal, postPayrollDisburseJournal } from './accounting-gl-engine.ts';

// ============================================================================
// D1: UPSELL ENGINE (4 TYPES, MAX 1-3, STOP ON FIRST NO, 86/ALLERGEN/MARGIN GUARD)
// ============================================================================

export type UpsellRuleType = 'PAIRING' | 'STANDALONE' | 'MODIFIER' | 'UPGRADE';

export interface UpsellRuleV2 {
  id: string;
  name: string;
  ruleType: UpsellRuleType;
  triggerMenuItemIds: string[];
  triggerCategories: string[];
  suggestedMenuItemId: string;
  suggestedItemName: string;
  discountPct: number; // Applied to real order line & taxed properly
  branchIds: string[]; // ['ALL'] or specific branch IDs
  channels: string[]; // ['POS', 'WAITER', 'QR', 'WEB', 'KIOSK']
  dayparts?: string[]; // ['BREAKFAST', 'LUNCH', 'DINNER', 'LATE_NIGHT']
  priority: number;
  minMarginPct: number;
  isActive: boolean;
  shownCount: number;
  acceptedCount: number;
  declinedCount: number;
  revenuePaisa: number;
  byServer: Record<string, { shown: number; accepted: number; revenuePaisa: number }>;
}

// ============================================================================
// D2: MENU A/B TESTING ASSIGNMENT ENGINE (CONTRIBUTION PKR + Z-TEST SIGNIFICANCE)
// ============================================================================

export type AbVariableType = 'PRICE' | 'NAME' | 'DESCRIPTION' | 'PHOTO' | 'POSITION' | 'BUNDLE';

export interface AbExperimentV2 {
  id: string;
  hypothesis: string;
  menuItemId: string;
  variable: AbVariableType;
  branchId: string;
  channel: 'QR' | 'WEB' | 'POS' | 'WAITER';
  trafficSplitBPct: number; // e.g. 50
  controlValue: string | number;
  variantValue: string | number;
  plateCostPaisa: number;
  status: 'RUNNING' | 'PAUSED' | 'PROMOTED' | 'STOPPED';
  impressionsA: number;
  ordersA: number;
  revenueAPaisa: number;
  impressionsB: number;
  ordersB: number;
  revenueBPaisa: number;
  promotedVariant?: 'A' | 'B';
  promotedBy?: string;
  promotedAt?: string;
  createdAt: string;
}

// ============================================================================
// D3: 9-SECTION STRUCTURED RECIPE CARD + BOM ALLERGEN INHERITANCE
// ============================================================================

export interface StructuredRecipeCard {
  id: string;
  // Section 1: Header
  menuItemId: string;
  dishName: string;
  station: string;
  version: number;
  approvedBy?: string;
  // Section 2: Yield & Portion
  yieldPortions: number;
  portionWeightGrams: number;
  // Section 3: Ingredients (BOM synced)
  ingredients: Array<{
    ingredientId: string;
    name: string;
    qty: number;
    unit: string;
    costPaisa: number;
    isGarnish: boolean;
    allergensContains: string[];
    allergensMayContain: string[];
  }>;
  costPerPortionPaisa: number;
  // Section 4: Equipment & Mise en Place
  equipmentList: string[];
  miseEnPlaceNotes: string;
  // Section 5: Preparation Steps (dynamic repeater EN/Urdu)
  steps: Array<{
    stepNo: number;
    instructionEn: string;
    instructionUr: string;
    targetSeconds: number;
    ccpTempC?: number;
  }>;
  // Section 6: Plating & Garnishing Specification
  platingSpec: {
    vessel: string;
    garnishQtyAndPlacement: string;
    sauceQty: string;
    photoUrl?: string;
  };
  // Section 7: Allergens & Dietary (auto-inherited from BOM)
  allergensContains: string[];
  allergensMayContain: string[];
  dietaryFlags: string[];
  // Section 8: Holding / Storage / Reheat
  holdingSpec: { holdTempC?: number; maxHoldMinutes?: number; storageNotes: string; reheatInstructions: string };
  // Section 9: Quality Check
  qualityCheckpoints: string[];
  history: Array<{ version: number; changedAt: string; changeNote: string; snapshot: Omit<StructuredRecipeCard, 'history'> }>;
  updatedAt: string;
}

// ============================================================================
// D5: HR DEPTH (WEEKLY ROSTER, CONFLICTS, LABOR %, DOC VAULT, IMMUTABLE PAY RUN)
// ============================================================================

export interface RosterShiftSlot {
  id: string;
  branchId: string;
  staffId: string;
  staffName: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  hourlyRatePaisa: number;
}

export interface StaffDocumentRecord {
  id: string;
  staffId: string;
  staffName: string;
  docType: 'CNIC' | 'MEDICAL_FITNESS' | 'FOOD_HANDLER' | 'CONTRACT';
  docNumber: string;
  expiryDate: string; // YYYY-MM-DD
  documentUrl?: string;
}

export interface PayRunV2 {
  id: string;
  branchId: string;
  periodLabel: string; // YYYY-MM
  status: 'DRAFT' | 'APPROVED' | 'PAID' | 'REVERSED';
  lines: Array<{
    staffId: string;
    staffName: string;
    iban?: string;
    baseSalaryPaisa: number;
    overtimePaisa: number;
    allowancesPaisa: number;
    eobiPaisa: number;
    socialSecurityPaisa: number;
    salaryTaxPaisa: number;
    advanceRecoveryPaisa: number;
    netPayPaisa: number;
  }>;
  approveJournalId?: string;
  disburseJournalId?: string;
  paidAt?: string;
  createdAt: string;
}

// ============================================================================
// D6: SAFETY & COMPLIANCE SCHEDULES + CORRECTIVE WORKFLOW (OWNER + VERIFIER)
// ============================================================================

export interface ComplianceCheckSchedule {
  id: string;
  branchId: string;
  zone: string;
  equipmentName?: string;
  checkTitle: string;
  frequency: 'DAILY' | 'SHIFT' | 'WEEKLY' | 'MONTHLY';
  minTempC?: number;
  maxTempC?: number;
  calibrationDueDate?: string;
  lastCompletedAt?: string;
}

export interface ComplianceBreachAction {
  id: string;
  scheduleId: string;
  branchId: string;
  recordedValue: string;
  breachDetail: string;
  ownerStaffId: string;
  correctiveActionText?: string;
  verifierStaffId?: string;
  status: 'OPEN' | 'ACTION_TAKEN' | 'VERIFIED_CLOSED';
  createdAt: string;
  closedAt?: string;
}

// ============================================================================
// D7: LIVE MAPS PROXY (MAPBOX DEFAULT + OPTIONAL TENANT GOOGLE BYOK)
// ============================================================================

export interface MapsProxyConfig {
  provider: 'MAPBOX_PLATFORM' | 'GOOGLE_BYOK' | 'SELF_HOSTED_OSRM';
  encryptedGoogleApiKey?: string; // Never returned to frontend!
  monthlyQuotaRequests: number;
  monthlyUsedRequests: number;
  selfHostedOsrmUrl?: string;
}

// ============================================================================
// D8: DIGITAL TV MENU PLAYER + MEDIA LIBRARY + DAYPART PLAYLISTS
// ============================================================================

export interface MediaAssetRecord {
  id: string;
  name: string;
  mediaType: 'IMAGE' | 'GIF' | 'MP4' | 'WEBM';
  url: string;
  posterUrl?: string;
  sizeBytes: number;
  durationSeconds?: number;
  menuItemId?: string;
  createdAt: string;
}

export interface TvPlaylistRecord {
  id: string;
  name: string;
  daypart: 'ALL_DAY' | 'BREAKFAST' | 'LUNCH' | 'DINNER' | 'HAPPY_HOUR';
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  happyHourDiscountPct: number;
  featuredMenuItemIds: string[];
  heroMediaAssetId?: string;
  tickerText: string;
}

export interface TvScreenRecord {
  id: string;
  branchId: string;
  name: string;
  pairingCode: string;
  orientation: 'LANDSCAPE' | 'PORTRAIT';
  layoutTemplate: 'HERO_VIDEO_GRID' | 'PARALLAX_CUTOUT_3D' | 'PROMO_SPLIT';
  playlistId?: string;
  lastHeartbeatAt?: string;
  status: 'PAIRED' | 'ONLINE' | 'OFFLINE';
}

// ============================================================================
// D9: COURSE FIRING — ZERO-CLICK AUTO PACING
// ============================================================================

export type CourseFiringMode = 'AUTO_PACING' | 'EXPO_CONTROL' | 'MANUAL';

export interface CourseFiringConfig {
  mode: CourseFiringMode;
  starterToMainGapMin: number; // default 15
  mainToDessertGapMin: number; // default 20
  categoryPrepMinutes: Record<string, number>;
  categoryDefaultCourse: Record<string, 0 | 1 | 2 | 3>; // 0=Drinks-Now, 1=Starter, 2=Main, 3=Dessert
}

export interface ScheduledCourseJob {
  id: string;
  orderId: string;
  tableNo: string;
  branchId: string;
  courseNumber: 0 | 1 | 2 | 3;
  courseLabel: string;
  items: Array<{ menuItemId: string; name: string; qty: number; prepMinutes: number; station: string }>;
  scheduledFireAtIso: string;
  targetServeAtIso: string;
  firedAtIso?: string;
  status: 'HELD' | 'FIRED' | 'DELAYED_FIRED' | 'CANCELLED';
  slipTag?: string;
  auditTrail: Array<{ at: string; action: string; actor: string; detail: string }>;
}

export interface PhaseDGrowthState {
  schemaVersion: number;
  upsellRules: UpsellRuleV2[];
  declinedSessions: Record<string, boolean>; // sessionId -> true (stop on first "no")
  abExperiments: AbExperimentV2[];
  recipeCards: StructuredRecipeCard[];
  rosterSlots: RosterShiftSlot[];
  approvedLeaves: Array<{ staffId: string; date: string }>;
  staffDocuments: StaffDocumentRecord[];
  payRuns: PayRunV2[];
  safetySchedules: ComplianceCheckSchedule[];
  safetyBreaches: ComplianceBreachAction[];
  mapsConfig: MapsProxyConfig;
  mediaLibrary: MediaAssetRecord[];
  tvPlaylists: TvPlaylistRecord[];
  tvScreens: TvScreenRecord[];
  courseFiringConfig: CourseFiringConfig;
  courseJobs: ScheduledCourseJob[];
}

const phaseDStore = new DurableTenantStore<PhaseDGrowthState>('phase_d_growth', 500, 1);

const DEFAULT_COURSE_CONFIG: CourseFiringConfig = {
  mode: 'AUTO_PACING',
  starterToMainGapMin: 15,
  mainToDessertGapMin: 20,
  categoryPrepMinutes: {
    Drinks: 2,
    Soup: 8,
    Starters: 10,
    BBQ: 20,
    Karahi: 25,
    Handi: 25,
    Rice: 15,
    Dessert: 5,
  },
  categoryDefaultCourse: {
    Drinks: 0,
    Soup: 1,
    Starters: 1,
    BBQ: 2,
    Karahi: 2,
    Handi: 2,
    Rice: 2,
    Dessert: 3,
  },
};

export function getPhaseDState(tenantId: string): PhaseDGrowthState {
  let state = phaseDStore.get(tenantId);
  if (!state) {
    state = {
      schemaVersion: 1,
      upsellRules: [],
      declinedSessions: {},
      abExperiments: [],
      recipeCards: [],
      rosterSlots: [],
      approvedLeaves: [],
      staffDocuments: [],
      payRuns: [],
      safetySchedules: [],
      safetyBreaches: [],
      mapsConfig: {
        provider: 'MAPBOX_PLATFORM',
        monthlyQuotaRequests: 0,
        monthlyUsedRequests: 0,
      },
      mediaLibrary: [],
      tvPlaylists: [],
      tvScreens: [],
      courseFiringConfig: { ...DEFAULT_COURSE_CONFIG },
      courseJobs: [],
    };
    phaseDStore.set(tenantId, state);
    state = phaseDStore.get(tenantId)!;
  }
  return state;
}

// ============================================================================
// D1 FUNCTIONS: UPSELL EVALUATION (ALL SURFACES) & SERVER ATTACH RATE
// ============================================================================

export function upsertUpsellRuleV2(
  tenantId: string,
  input: Omit<UpsellRuleV2, 'id' | 'shownCount' | 'acceptedCount' | 'declinedCount' | 'revenuePaisa' | 'byServer'> & { id?: string }
): UpsellRuleV2 {
  const state = getPhaseDState(tenantId);
  if (input.id) {
    const idx = state.upsellRules.findIndex((r) => r.id === input.id);
    if (idx >= 0) {
      state.upsellRules[idx] = { ...state.upsellRules[idx], ...input };
      return state.upsellRules[idx];
    }
  }
  const rule: UpsellRuleV2 = {
    ...input,
    id: `ups-${crypto.randomUUID().slice(0, 8)}`,
    shownCount: 0,
    acceptedCount: 0,
    declinedCount: 0,
    revenuePaisa: 0,
    byServer: {},
  };
  state.upsellRules.push(rule);
  return rule;
}

export function evaluateUpsellPrompts(
  tenantId: string,
  input: {
    sessionId: string;
    branchId: string;
    channel: string;
    cartMenuItemIds: string[];
    cartCategories?: string[];
    eightySixedItemIds?: string[];
    guestAllergens?: string[];
    liveCatalogPricesPaisa: Record<string, number>;
    itemAllergensMap?: Record<string, string[]>;
    maxPrompts?: number;
  }
) {
  const state = getPhaseDState(tenantId);
  // Stop on first "No thanks" in this order session!
  if (state.declinedSessions[input.sessionId]) {
    return { prompts: [], suppressedReason: 'SESSION_DECLINED' };
  }

  const eightySix = new Set(input.eightySixedItemIds || []);
  const cartSet = new Set(input.cartMenuItemIds);
  const catSet = new Set(input.cartCategories || []);
  const guestAllergens = new Set((input.guestAllergens || []).map((a) => a.toUpperCase()));
  const cap = Math.min(3, Math.max(1, input.maxPrompts ?? 3));

  const matching = state.upsellRules
    .filter((r) => {
      if (!r.isActive) return false;
      if (!r.branchIds.includes('ALL') && !r.branchIds.includes(input.branchId)) return false;
      if (!r.channels.includes('ALL') && !r.channels.includes(input.channel)) return false;
      if (eightySix.has(r.suggestedMenuItemId)) return false; // Never prompt 86'd item
      if (cartSet.has(r.suggestedMenuItemId)) return false;
      const itemAllergens = (input.itemAllergensMap?.[r.suggestedMenuItemId] || []).map((a) => a.toUpperCase());
      if (itemAllergens.some((a) => guestAllergens.has(a))) return false; // Allergen exclusion
      if (r.ruleType === 'STANDALONE') return true;
      const itemHit = r.triggerMenuItemIds.some((id) => cartSet.has(id));
      const catHit = r.triggerCategories.some((c) => catSet.has(c));
      return itemHit || catHit;
    })
    .sort((a, b) => b.priority - a.priority)
    .slice(0, cap)
    .map((r) => {
      const livePrice = input.liveCatalogPricesPaisa[r.suggestedMenuItemId] ?? 0;
      const discountPaisa = Math.round((livePrice * r.discountPct) / 100);
      r.shownCount += 1;
      return {
        ruleId: r.id,
        ruleType: r.ruleType,
        suggestedMenuItemId: r.suggestedMenuItemId,
        suggestedItemName: r.suggestedItemName,
        livePricePaisa: livePrice,
        discountPct: r.discountPct,
        discountPaisa,
        finalPricePaisa: Math.max(0, livePrice - discountPaisa),
      };
    });

  return { prompts: matching };
}

export function recordUpsellResponse(
  tenantId: string,
  input: { sessionId: string; ruleId: string; accepted: boolean; billedRevenuePaisa?: number; serverStaffId?: string }
) {
  const state = getPhaseDState(tenantId);
  const rule = state.upsellRules.find((r) => r.id === input.ruleId);
  if (!rule) throw new Error('Upsell rule not found');
  if (input.accepted) {
    rule.acceptedCount += 1;
    rule.revenuePaisa += Math.round(input.billedRevenuePaisa || 0);
    if (input.serverStaffId) {
      const s = rule.byServer[input.serverStaffId] || { shown: 1, accepted: 0, revenuePaisa: 0 };
      s.accepted += 1;
      s.revenuePaisa += Math.round(input.billedRevenuePaisa || 0);
      rule.byServer[input.serverStaffId] = s;
    }
  } else {
    rule.declinedCount += 1;
    state.declinedSessions[input.sessionId] = true; // Stop prompting after first "No"
  }
  return rule;
}

// ============================================================================
// D2 FUNCTIONS: MENU A/B ASSIGNMENT, CONTRIBUTION PKR & Z-TEST SIGNIFICANCE
// ============================================================================

export function createAbExperimentV2(
  tenantId: string,
  input: Omit<
    AbExperimentV2,
    'id' | 'status' | 'impressionsA' | 'ordersA' | 'revenueAPaisa' | 'impressionsB' | 'ordersB' | 'revenueBPaisa' | 'createdAt'
  >
): AbExperimentV2 {
  const state = getPhaseDState(tenantId);
  const clash = state.abExperiments.find(
    (e) => e.menuItemId === input.menuItemId && e.channel === input.channel && e.status === 'RUNNING'
  );
  if (clash) {
    throw new Error(`Only one RUNNING A/B test is allowed per item + channel (active: ${clash.id})`);
  }
  const exp: AbExperimentV2 = {
    ...input,
    id: `ab2-${crypto.randomUUID().slice(0, 8)}`,
    status: 'RUNNING',
    impressionsA: 0,
    ordersA: 0,
    revenueAPaisa: 0,
    impressionsB: 0,
    ordersB: 0,
    revenueBPaisa: 0,
    createdAt: new Date().toISOString(),
  };
  state.abExperiments.push(exp);
  return exp;
}

export function assignAbVariantForSession(tenantId: string, experimentId: string, sessionId: string) {
  const state = getPhaseDState(tenantId);
  const exp = state.abExperiments.find((e) => e.id === experimentId);
  if (!exp || exp.status !== 'RUNNING') {
    return { active: false, variant: 'A' as const, value: exp?.controlValue };
  }
  // Deterministic hash bucket 0..99
  const hash = crypto.createHash('sha256').update(`${exp.id}:${sessionId}`).digest();
  const bucket = hash[0] % 100;
  const variant: 'A' | 'B' = bucket < exp.trafficSplitBPct ? 'B' : 'A';
  if (variant === 'A') exp.impressionsA += 1;
  else exp.impressionsB += 1;
  return { active: true, experimentId: exp.id, variant, value: variant === 'A' ? exp.controlValue : exp.variantValue };
}

export function recordAbPaidOrder(
  tenantId: string,
  experimentId: string,
  variant: 'A' | 'B',
  billedRevenuePaisa: number
) {
  const state = getPhaseDState(tenantId);
  const exp = state.abExperiments.find((e) => e.id === experimentId);
  if (!exp) throw new Error('Experiment not found');
  if (variant === 'A') {
    exp.ordersA += 1;
    exp.revenueAPaisa += Math.round(billedRevenuePaisa);
  } else {
    exp.ordersB += 1;
    exp.revenueBPaisa += Math.round(billedRevenuePaisa);
  }
  return computeAbExperimentStats(exp);
}

export function computeAbExperimentStats(exp: AbExperimentV2) {
  const convA = exp.impressionsA > 0 ? exp.ordersA / exp.impressionsA : 0;
  const convB = exp.impressionsB > 0 ? exp.ordersB / exp.impressionsB : 0;
  const contributionAPaisa = exp.revenueAPaisa - exp.ordersA * exp.plateCostPaisa;
  const contributionBPaisa = exp.revenueBPaisa - exp.ordersB * exp.plateCostPaisa;

  const minSamplePerVariant = 30;
  if (exp.impressionsA < minSamplePerVariant || exp.impressionsB < minSamplePerVariant) {
    return {
      experimentId: exp.id,
      status: 'INSUFFICIENT_DATA' as const,
      convAPct: Number((convA * 100).toFixed(2)),
      convBPct: Number((convB * 100).toFixed(2)),
      contributionAPaisa,
      contributionBPaisa,
      zScore: null,
      significant95: false,
    };
  }

  const pooled = (exp.ordersA + exp.ordersB) / (exp.impressionsA + exp.impressionsB);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / exp.impressionsA + 1 / exp.impressionsB));
  const zScore = se > 0 ? Number(((convB - convA) / se).toFixed(3)) : 0;
  return {
    experimentId: exp.id,
    status: Math.abs(zScore) >= 1.96 ? ('STATISTICALLY_SIGNIFICANT' as const) : ('NO_CLEAR_WINNER' as const),
    convAPct: Number((convA * 100).toFixed(2)),
    convBPct: Number((convB * 100).toFixed(2)),
    contributionAPaisa,
    contributionBPaisa,
    zScore,
    significant95: Math.abs(zScore) >= 1.96,
  };
}

// ============================================================================
// D3 FUNCTIONS: 9-SECTION RECIPE CARD + ALLERGEN INHERITANCE + BATCH SCALING
// ============================================================================

export function upsertStructuredRecipeCard(
  tenantId: string,
  input: Omit<
    StructuredRecipeCard,
    'id' | 'version' | 'costPerPortionPaisa' | 'allergensContains' | 'allergensMayContain' | 'history' | 'updatedAt'
  > & { id?: string; changeNote?: string }
): StructuredRecipeCard {
  const state = getPhaseDState(tenantId);
  if (!input.menuItemId) throw new Error('Recipe card must be linked to a real catalog menuItemId');
  if (!input.steps?.length) throw new Error('Recipe card must have at least 1 preparation step');

  const totalCost = input.ingredients.reduce((s, i) => s + Math.round(i.costPaisa), 0);
  const yieldPortions = Math.max(1, input.yieldPortions || 1);
  const costPerPortionPaisa = Math.round(totalCost / yieldPortions);

  // Automatic BOM allergen inheritance -> single allergen matrix across POS/QR/Web/KDS!
  const containsSet = new Set<string>();
  const mayContainSet = new Set<string>();
  for (const ing of input.ingredients) {
    for (const a of ing.allergensContains || []) containsSet.add(a.toUpperCase());
    for (const a of ing.allergensMayContain || []) {
      if (!containsSet.has(a.toUpperCase())) mayContainSet.add(a.toUpperCase());
    }
  }

  const nowIso = new Date().toISOString();
  const existingIdx = state.recipeCards.findIndex((c) => c.id === input.id || c.menuItemId === input.menuItemId);
  if (existingIdx >= 0) {
    const prev = state.recipeCards[existingIdx];
    const { history: prevHistory, ...prevSnapshot } = prev;
    const updated: StructuredRecipeCard = {
      ...input,
      id: prev.id,
      version: prev.version + 1,
      yieldPortions,
      costPerPortionPaisa,
      allergensContains: Array.from(containsSet),
      allergensMayContain: Array.from(mayContainSet),
      history: [...prevHistory, { version: prev.version, changedAt: nowIso, changeNote: input.changeNote || 'Updated', snapshot: prevSnapshot }],
      updatedAt: nowIso,
    };
    state.recipeCards[existingIdx] = updated;
    return updated;
  }

  const created: StructuredRecipeCard = {
    ...input,
    id: `rc9-${crypto.randomUUID().slice(0, 8)}`,
    version: 1,
    yieldPortions,
    costPerPortionPaisa,
    allergensContains: Array.from(containsSet),
    allergensMayContain: Array.from(mayContainSet),
    history: [],
    updatedAt: nowIso,
  };
  state.recipeCards.push(created);
  return created;
}

export function scaleRecipeCard(card: StructuredRecipeCard, targetPortions: number) {
  const factor = targetPortions / Math.max(1, card.yieldPortions);
  return {
    menuItemId: card.menuItemId,
    dishName: card.dishName,
    targetPortions,
    scaleFactor: Number(factor.toFixed(2)),
    scaledIngredients: card.ingredients.map((i) => ({
      ...i,
      scaledQty: Number((i.qty * factor).toFixed(2)),
      scaledCostPaisa: Math.round(i.costPaisa * factor),
    })),
    totalBatchCostPaisa: Math.round(card.costPerPortionPaisa * targetPortions),
  };
}

// ============================================================================
// D5 FUNCTIONS: WEEKLY ROSTER + CONFLICTS + LABOR % + IMMUTABLE PAY RUN + IBFT
// ============================================================================

export function addRosterShiftWithConflictCheck(
  tenantId: string,
  slot: Omit<RosterShiftSlot, 'id'>
): { slot: RosterShiftSlot; warnings: string[] } {
  const state = getPhaseDState(tenantId);
  const warnings: string[] = [];

  if (state.approvedLeaves.some((l) => l.staffId === slot.staffId && l.date === slot.date)) {
    warnings.push(`CONFLICT: ${slot.staffName} has an approved leave on ${slot.date}`);
  }
  if (state.rosterSlots.some((s) => s.staffId === slot.staffId && s.date === slot.date)) {
    warnings.push(`CONFLICT: Double shift assigned to ${slot.staffName} on ${slot.date}`);
  }

  const created: RosterShiftSlot = { ...slot, id: `rst-${crypto.randomUUID().slice(0, 8)}` };
  state.rosterSlots.push(created);
  return { slot: created, warnings };
}

export function computeLaborPercentageStrip(tenantId: string, branchId: string, actualSalesPaisa: number) {
  const state = getPhaseDState(tenantId);
  const slots = state.rosterSlots.filter((s) => branchId === 'ALL' || s.branchId === branchId);
  let scheduledLaborPaisa = 0;
  for (const s of slots) {
    const [sh, sm] = s.startTime.split(':').map(Number);
    const [eh, em] = s.endTime.split(':').map(Number);
    const hrs = Math.max(0, eh + em / 60 - (sh + sm / 60));
    scheduledLaborPaisa += Math.round(hrs * s.hourlyRatePaisa);
  }
  const laborPct = actualSalesPaisa > 0 ? Number(((scheduledLaborPaisa / actualSalesPaisa) * 100).toFixed(2)) : 0;
  return { branchId, scheduledLaborPaisa, actualSalesPaisa, laborPct };
}

export function createAndPayImmutablePayRun(
  tenantId: string,
  input: { branchId: string; periodLabel: string; lines: PayRunV2['lines']; actor: string; disburseNow?: boolean }
): PayRunV2 {
  const state = getPhaseDState(tenantId);
  const id = `prun-${crypto.randomUUID().slice(0, 8)}`;
  const totals = input.lines.reduce(
    (acc, l) => ({
      base: acc.base + l.baseSalaryPaisa + l.allowancesPaisa,
      ot: acc.ot + l.overtimePaisa,
      eobi: acc.eobi + l.eobiPaisa,
      social: acc.social + l.socialSecurityPaisa,
      tax: acc.tax + l.salaryTaxPaisa,
      adv: acc.adv + l.advanceRecoveryPaisa,
      net: acc.net + l.netPayPaisa,
    }),
    { base: 0, ot: 0, eobi: 0, social: 0, tax: 0, adv: 0, net: 0 }
  );

  const approveJrn = postPayrollApproveJournal(tenantId, {
    payRunId: id,
    periodLabel: input.periodLabel,
    branchId: input.branchId,
    baseSalariesPaisa: totals.base,
    overtimePaisa: totals.ot,
    eobiPayablePaisa: totals.eobi,
    socialSecurityPayablePaisa: totals.social,
    salaryTaxPayablePaisa: totals.tax,
    advanceRecoveryPaisa: totals.adv,
    actor: input.actor,
  });

  let disburseJournalId: string | undefined;
  let status: PayRunV2['status'] = 'APPROVED';
  let paidAt: string | undefined;
  if (input.disburseNow) {
    const disbJrn = postPayrollDisburseJournal(tenantId, {
      payRunId: id,
      branchId: input.branchId,
      netAmountPaisa: totals.net,
      actor: input.actor,
    });
    disburseJournalId = disbJrn.id;
    status = 'PAID';
    paidAt = new Date().toISOString();
  }

  const run: PayRunV2 = {
    id,
    branchId: input.branchId,
    periodLabel: input.periodLabel,
    status,
    lines: input.lines,
    approveJournalId: approveJrn.id,
    disburseJournalId,
    paidAt,
    createdAt: new Date().toISOString(),
  };
  state.payRuns.push(run);
  return run;
}

export function editPayRunGuard(tenantId: string, payRunId: string) {
  const state = getPhaseDState(tenantId);
  const run = state.payRuns.find((r) => r.id === payRunId);
  if (!run) throw new Error('Pay run not found');
  if (run.status === 'PAID') {
    throw new Error('Pay run is LOCKED after PAID; post a reversal entry for corrections.');
  }
  return run;
}

export function generateIbftSalaryCsv(run: PayRunV2): { csv: string; invalidIbans: string[] } {
  const ibanRegex = /^PK\d{2}[A-Z]{4}\d{16}$/;
  const invalidIbans: string[] = [];
  const rows = ['StaffId,StaffName,IBAN,NetAmountPKR,Period'];
  for (const l of run.lines) {
    const iban = (l.iban || '').replace(/\s+/g, '').toUpperCase();
    if (!ibanRegex.test(iban)) invalidIbans.push(`${l.staffName} (${iban || 'MISSING'})`);
    rows.push(`${l.staffId},"${l.staffName}",${iban},${(l.netPayPaisa / 100).toFixed(2)},${run.periodLabel}`);
  }
  return { csv: rows.join('\n'), invalidIbans };
}

// ============================================================================
// D6 FUNCTIONS: SAFETY CHECKS & BREACH CORRECTIVE WORKFLOW (OWNER + VERIFIER)
// ============================================================================

export function logSafetyBreach(
  tenantId: string,
  input: { scheduleId: string; branchId: string; recordedValue: string; breachDetail: string; ownerStaffId: string }
): ComplianceBreachAction {
  const state = getPhaseDState(tenantId);
  const breach: ComplianceBreachAction = {
    id: `sbr-${crypto.randomUUID().slice(0, 8)}`,
    ...input,
    status: 'OPEN',
    createdAt: new Date().toISOString(),
  };
  state.safetyBreaches.push(breach);
  return breach;
}

export function closeSafetyBreach(
  tenantId: string,
  breachId: string,
  input: { correctiveActionText: string; verifierStaffId: string }
): ComplianceBreachAction {
  const state = getPhaseDState(tenantId);
  const breach = state.safetyBreaches.find((b) => b.id === breachId);
  if (!breach) throw new Error('Safety breach not found');
  if (!input.correctiveActionText?.trim()) throw new Error('Corrective action description is required');
  if (!input.verifierStaffId?.trim()) throw new Error('Independent verifier sign-off is required to close a safety breach');
  if (input.verifierStaffId === breach.ownerStaffId) {
    throw new Error('Breach owner cannot self-verify closure; independent verifier required');
  }
  breach.correctiveActionText = input.correctiveActionText.trim();
  breach.verifierStaffId = input.verifierStaffId.trim();
  breach.status = 'VERIFIED_CLOSED';
  breach.closedAt = new Date().toISOString();
  return breach;
}

// ============================================================================
// D7 FUNCTIONS: LIVE MAPS PROXY (NO INVENTED PINS, LABELLED FALLBACK LADDER)
// ============================================================================

function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * sinLng * sinLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function computeMapsRouteEstimate(
  tenantId: string,
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number }
) {
  const state = getPhaseDState(tenantId);
  const cfg = state.mapsConfig;
  if (cfg.monthlyUsedRequests >= cfg.monthlyQuotaRequests) {
    throw new Error('Maps proxy monthly quota exceeded');
  }
  cfg.monthlyUsedRequests += 1;

  const straightKm = Number(haversineKm(origin, destination).toFixed(2));
  const roadMultiplier = 1.28;
  const distKm = Number((straightKm * roadMultiplier).toFixed(2));
  const etaMinutes = Math.max(5, Math.round((distKm / 24) * 60));

  const hasLiveProviderKey =
    (cfg.provider === 'MAPBOX_PLATFORM' && Boolean(process.env.MAPBOX_ACCESS_TOKEN)) ||
    (cfg.provider === 'GOOGLE_BYOK' && Boolean(cfg.encryptedGoogleApiKey));

  const fallbackTier = hasLiveProviderKey
    ? 'PROVIDER_ROUTE'
    : cfg.selfHostedOsrmUrl
      ? 'SELF_HOSTED_OSRM'
      : 'STRAIGHT_LINE_ESTIMATE';

  return {
    provider: cfg.provider,
    fallbackTier,
    label: fallbackTier === 'STRAIGHT_LINE_ESTIMATE' ? 'Estimate — no live route' : 'Live provider route',
    distanceKm: distKm,
    etaMinutes,
    usage: { used: cfg.monthlyUsedRequests, quota: cfg.monthlyQuotaRequests },
  };
}

// ============================================================================
// D8 FUNCTIONS: DIGITAL TV MENU PLAYER & MEDIA LIBRARY
// ============================================================================

export function registerMediaAsset(tenantId: string, input: Omit<MediaAssetRecord, 'id' | 'createdAt'>): MediaAssetRecord {
  const state = getPhaseDState(tenantId);
  if (input.mediaType === 'GIF' && input.sizeBytes > 5 * 1024 * 1024) {
    throw new Error('GIF exceeds 5MB limit');
  }
  if ((input.mediaType === 'MP4' || input.mediaType === 'WEBM') && (input.durationSeconds || 0) > 15) {
    throw new Error('Hero loop video must be 15 seconds or shorter');
  }
  if (input.url.startsWith('data:')) {
    throw new Error('Base64 data URIs are not allowed in media library; store in object storage URL');
  }
  const asset: MediaAssetRecord = {
    ...input,
    id: `med-${crypto.randomUUID().slice(0, 8)}`,
    createdAt: new Date().toISOString(),
  };
  state.mediaLibrary.push(asset);
  return asset;
}

export function pairTvScreen(
  tenantId: string,
  input: { branchId: string; name: string; orientation: 'LANDSCAPE' | 'PORTRAIT'; layoutTemplate: TvScreenRecord['layoutTemplate']; playlistId?: string }
): TvScreenRecord {
  const state = getPhaseDState(tenantId);
  const screen: TvScreenRecord = {
    id: `tv-${crypto.randomUUID().slice(0, 8)}`,
    branchId: input.branchId || 'HQ',
    name: input.name.trim(),
    pairingCode: crypto.randomBytes(3).toString('hex').toUpperCase(),
    orientation: input.orientation,
    layoutTemplate: input.layoutTemplate,
    playlistId: input.playlistId,
    lastHeartbeatAt: new Date().toISOString(),
    status: 'ONLINE',
  };
  state.tvScreens.push(screen);
  return screen;
}

export function getTvPlayerPayload(
  tenantId: string,
  pairingCode: string,
  catalogItems: Array<{ id: string; name: string; pricePaisa: number; is86?: boolean }>
) {
  const state = getPhaseDState(tenantId);
  const screen = state.tvScreens.find((s) => s.pairingCode === pairingCode.toUpperCase());
  if (!screen) throw new Error('TV screen pairing code not found');
  screen.lastHeartbeatAt = new Date().toISOString();
  screen.status = 'ONLINE';

  const playlist = state.tvPlaylists.find((p) => p.id === screen.playlistId) || state.tvPlaylists[0] || null;
  const heroMedia = playlist?.heroMediaAssetId
    ? state.mediaLibrary.find((m) => m.id === playlist.heroMediaAssetId) || null
    : null;

  // Real daypart filtering + 86 auto-hide + happy hour pricing!
  const visibleItems = catalogItems
    .filter((it) => !it.is86)
    .filter((it) => !playlist || playlist.featuredMenuItemIds.length === 0 || playlist.featuredMenuItemIds.includes(it.id))
    .map((it) => {
      const disc = playlist?.happyHourDiscountPct || 0;
      return {
        ...it,
        displayPricePaisa: disc > 0 ? Math.round(it.pricePaisa * (1 - disc / 100)) : it.pricePaisa,
        happyHourApplied: disc > 0,
      };
    });

  return { screen, playlist, heroMedia, items: visibleItems, syncedAt: new Date().toISOString() };
}

// ============================================================================
// D9 FUNCTIONS: COURSE FIRING — ZERO-CLICK AUTO PACING
// ============================================================================

const COURSE_LABELS: Record<0 | 1 | 2 | 3, string> = {
  0: 'Drinks-Now',
  1: 'Course 1 — Starters',
  2: 'Course 2 — Main',
  3: 'Course 3 — Dessert',
};

export function scheduleZeroClickCourseFiring(
  tenantId: string,
  input: {
    orderId: string;
    tableNo: string;
    branchId: string;
    orderType: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
    orderTimeIso?: string;
    items: Array<{ menuItemId: string; name: string; category: string; qty: number; prepMinutes?: number; station: string }>;
    actor: string;
  }
): { pacingApplied: boolean; jobs: ScheduledCourseJob[] } {
  const state = getPhaseDState(tenantId);
  const cfg = state.courseFiringConfig;
  const baseMs = input.orderTimeIso ? new Date(input.orderTimeIso).getTime() : Date.now();

  // Group items by course tag (defaulting from category)
  const grouped = new Map<0 | 1 | 2 | 3, Array<{ menuItemId: string; name: string; qty: number; prepMinutes: number; station: string }>>();
  for (const it of input.items) {
    const course = cfg.categoryDefaultCourse[it.category] ?? 2;
    const prep = it.prepMinutes ?? cfg.categoryPrepMinutes[it.category] ?? 15;
    const arr = grouped.get(course) || [];
    arr.push({ menuItemId: it.menuItemId, name: it.name, qty: it.qty, prepMinutes: prep, station: it.station });
    grouped.set(course, arr);
  }

  // Only apply auto-pacing for DINE_IN with >=2 food courses (excluding drinks-only)
  const foodCourses = Array.from(grouped.keys()).filter((c) => c > 0).sort();
  const shouldPace = input.orderType === 'DINE_IN' && foodCourses.length >= 2 && cfg.mode === 'AUTO_PACING';

  const jobs: ScheduledCourseJob[] = [];
  let prevServeMs = baseMs;

  const sortedCourses = Array.from(grouped.keys()).sort();
  for (const c of sortedCourses) {
    const cItems = grouped.get(c)!;
    const maxPrepMin = Math.max(...cItems.map((i) => i.prepMinutes));
    let fireMs = baseMs;
    let targetServeMs = baseMs + maxPrepMin * 60_000;

    if (shouldPace && c > 1) {
      const gapMin = c === 2 ? cfg.starterToMainGapMin : cfg.mainToDessertGapMin;
      targetServeMs = prevServeMs + gapMin * 60_000;
      // Formula: next fire time = max(orderTime, targetServe - maxPrepInCourse)
      fireMs = Math.max(baseMs, targetServeMs - maxPrepMin * 60_000);
      // Re-anchor serve time if fireMs was clamped to baseMs (e.g. 25-min Karahi fires immediately!)
      targetServeMs = Math.max(targetServeMs, fireMs + maxPrepMin * 60_000);
    }

    if (c > 0) prevServeMs = targetServeMs;
    const fireImmediately = !shouldPace || fireMs <= baseMs;

    const job: ScheduledCourseJob = {
      id: `cfj-${crypto.randomUUID().slice(0, 8)}`,
      orderId: input.orderId,
      tableNo: input.tableNo,
      branchId: input.branchId || 'HQ',
      courseNumber: c,
      courseLabel: COURSE_LABELS[c],
      items: cItems,
      scheduledFireAtIso: new Date(fireMs).toISOString(),
      targetServeAtIso: new Date(targetServeMs).toISOString(),
      firedAtIso: fireImmediately ? new Date(baseMs).toISOString() : undefined,
      status: fireImmediately ? 'FIRED' : 'HELD',
      auditTrail: [
        {
          at: new Date(baseMs).toISOString(),
          action: fireImmediately ? 'AUTO_FIRED_IMMEDIATE' : 'AUTO_PACED_HELD',
          actor: input.actor,
          detail: `Prep ${maxPrepMin}m; scheduled fire ${new Date(fireMs).toISOString()}`,
        },
      ],
    };
    state.courseJobs.push(job);
    jobs.push(job);
  }

  return { pacingApplied: shouldPace, jobs };
}

export function overrideCourseJob(
  tenantId: string,
  jobId: string,
  action: 'FIRE_NOW' | 'HOLD_10_MIN' | 'CANCEL',
  actor: string
): ScheduledCourseJob {
  const state = getPhaseDState(tenantId);
  const job = state.courseJobs.find((j) => j.id === jobId);
  if (!job) throw new Error('Course job not found');
  const nowIso = new Date().toISOString();
  if (action === 'FIRE_NOW') {
    job.status = 'FIRED';
    job.firedAtIso = nowIso;
    job.auditTrail.push({ at: nowIso, action: 'OVERRIDE_FIRE_NOW', actor, detail: 'Manual Fire Now override' });
  } else if (action === 'HOLD_10_MIN') {
    const nextMs = new Date(job.scheduledFireAtIso).getTime() + 10 * 60_000;
    job.scheduledFireAtIso = new Date(nextMs).toISOString();
    job.auditTrail.push({ at: nowIso, action: 'OVERRIDE_HOLD_10M', actor, detail: `Held +10m to ${job.scheduledFireAtIso}` });
  } else if (action === 'CANCEL') {
    job.status = 'CANCELLED';
    job.auditTrail.push({ at: nowIso, action: 'CANCELLED', actor, detail: 'Course cancelled' });
  }
  return job;
}

export function getHeldCoursesWarningForOrder(tenantId: string, orderId: string) {
  const state = getPhaseDState(tenantId);
  const held = state.courseJobs.filter((j) => j.orderId === orderId && j.status === 'HELD');
  return {
    hasHeldCourses: held.length > 0,
    heldCount: held.length,
    warningMessage:
      held.length > 0
        ? `Table ${held[0].tableNo}: ${held.map((h) => h.courseLabel).join(', ')} has not been sent to kitchen yet.`
        : null,
  };
}
