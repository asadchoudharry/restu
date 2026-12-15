import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';

export type KitchenStation =
  | 'GRILL'
  | 'KARAHI_WOK'
  | 'TANDOOR'
  | 'COLD_GARDE'
  | 'BEVERAGE_BAR'
  | 'DESSERT';

export type AllergenCode =
  | 'DAIRY'
  | 'NUTS'
  | 'GLUTEN'
  | 'EGG'
  | 'SHELLFISH'
  | 'SOY'
  | 'SESAME';

export type DietaryFlag =
  | 'HALAL'
  | 'SPICY'
  | 'VEGETARIAN'
  | 'GLUTEN_FREE'
  | 'KETO';

export interface RecipePrepStep {
  stepNo: number;
  instructionEn: string;
  instructionUr: string;
  targetSeconds: number;
  criticalControlTempC?: number;
}

export interface KdsRecipeGuide {
  id: string;
  menuItemId?: string;
  dishName: string;
  station: KitchenStation;
  portionWeightGrams: number;
  targetPrepSec: number;
  platingSpec: string;
  allergens: AllergenCode[];
  dietaryFlags: DietaryFlag[];
  steps: RecipePrepStep[];
  version: number;
  updatedAt: string;
}

export interface KdsAllergenAlert {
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
  createdAt: string;
  acknowledgedBy?: string;
  acknowledgedAt?: string;
}

export interface TenantKdsRecipeGuideState {
  guides: KdsRecipeGuide[];
  stationAlerts: KdsAllergenAlert[];
}

const VALID_STATIONS = new Set<KitchenStation>([
  'GRILL',
  'KARAHI_WOK',
  'TANDOOR',
  'COLD_GARDE',
  'BEVERAGE_BAR',
  'DESSERT',
]);

const VALID_ALLERGENS = new Set<AllergenCode>([
  'DAIRY',
  'NUTS',
  'GLUTEN',
  'EGG',
  'SHELLFISH',
  'SOY',
  'SESAME',
]);

const ALLERGEN_LABELS_UR: Record<AllergenCode, string> = {
  DAIRY: 'دودھ / ڈیری (Dairy)',
  NUTS: 'خشک میوہ جات (Nuts)',
  GLUTEN: 'گلوٹین / گندم (Gluten)',
  EGG: 'انڈا (Egg)',
  SHELLFISH: 'شیل فش / جھینگا (Shellfish)',
  SOY: 'سویا (Soy)',
  SESAME: 'تل (Sesame)',
};

const tenantStates = new DurableTenantStore<TenantKdsRecipeGuideState>('kds_recipe_guides');

function buildSeedState(): TenantKdsRecipeGuideState {
  const nowIso = new Date().toISOString();
  const guides: KdsRecipeGuide[] = [
    {
      id: 'kds-guide-1',
      dishName: 'Special Mutton Karahi (Full)',
      station: 'KARAHI_WOK',
      portionWeightGrams: 950,
      targetPrepSec: 720,
      platingSpec: 'Serve sizzling in iron karahi with julienned ginger, green chillies & fresh coriander.',
      allergens: ['DAIRY'],
      dietaryFlags: ['HALAL', 'SPICY', 'GLUTEN_FREE'],
      version: 2,
      updatedAt: nowIso,
      steps: [
        {
          stepNo: 1,
          instructionEn: 'Heat 80ml oil in seasoned wok, sear pre-tenderized mutton 90s on high flame.',
          instructionUr: 'کڑاہی میں 80 ملی لیٹر تیل گرم کریں اور گوشت کو تیز آنچ پر 90 سیکنڈ بھونیں۔',
          targetSeconds: 120,
        },
        {
          stepNo: 2,
          instructionEn: 'Add peeled vine tomatoes, crushed black pepper & ginger-garlic; reduce until oil separates.',
          instructionUr: 'ٹماٹر، کالی مرچ اور ادرک لہسن ڈال کر تیل الگ ہونے تک پکائیں۔',
          targetSeconds: 420,
          criticalControlTempC: 75,
        },
        {
          stepNo: 3,
          instructionEn: 'Finish with 30g desi butter (omit for dairy-free), garnish & pass to Expo.',
          instructionUr: '30 گرام مکھن شامل کریں (ڈیری فری آرڈر میں مکھن نہ ڈالیں) اور گارنش کر کے ایکسپو پر بھیجیں۔',
          targetSeconds: 180,
        },
      ],
    },
    {
      id: 'kds-guide-2',
      dishName: 'Malai Chicken Boti Platter',
      station: 'GRILL',
      portionWeightGrams: 340,
      targetPrepSec: 480,
      platingSpec: '6 skewers on preheated sizzler bed with onion rings & mint raita cup on side.',
      allergens: ['DAIRY', 'NUTS'],
      dietaryFlags: ['HALAL', 'GLUTEN_FREE', 'KETO'],
      version: 1,
      updatedAt: nowIso,
      steps: [
        {
          stepNo: 1,
          instructionEn: 'Skewer 8 marinated boneless cubes evenly (check cashew-cream marinade batch date).',
          instructionUr: '8 میرینیٹڈ بون لیس بوٹیاں سیخ پر لگائیں (کاجو کریم میرینیشن کی تاریخ چیک کریں)۔',
          targetSeconds: 90,
        },
        {
          stepNo: 2,
          instructionEn: 'Charcoal grill 6 min turning every 90s until core temperature reaches 74°C.',
          instructionUr: 'کوئلوں پر 6 منٹ گرل کریں، ہر 90 سیکنڈ بعد پلٹیں یہاں تک کہ اندرونی درجہ حرارت 74°C ہو جائے۔',
          targetSeconds: 360,
          criticalControlTempC: 74,
        },
        {
          stepNo: 3,
          instructionEn: 'Brush light ghee glaze, plate on sizzler with clean tongs.',
          instructionUr: 'ہلکا گھی لگائیں اور صاف چمٹے سے سزلر پر پیش کریں۔',
          targetSeconds: 30,
        },
      ],
    },
    {
      id: 'kds-guide-3',
      dishName: 'Garlic Butter Naan',
      station: 'TANDOOR',
      portionWeightGrams: 165,
      targetPrepSec: 180,
      platingSpec: 'Cut into 4 wedges inside parchment-lined basket.',
      allergens: ['GLUTEN', 'DAIRY', 'SESAME'],
      dietaryFlags: ['HALAL', 'VEGETARIAN'],
      version: 1,
      updatedAt: nowIso,
      steps: [
        {
          stepNo: 1,
          instructionEn: 'Stretch 165g proofed dough ball, press minced garlic & sesame evenly.',
          instructionUr: '165 گرام خمیری پیڑا بیل کر لہسن اور تل برابر لگائیں۔',
          targetSeconds: 45,
        },
        {
          stepNo: 2,
          instructionEn: 'Bake on 320°C tandoor wall for 95 seconds until blistered golden.',
          instructionUr: '320°C تندور میں 95 سیکنڈ تک سنہری ہونے تک پکائیں۔',
          targetSeconds: 95,
        },
        {
          stepNo: 3,
          instructionEn: 'Brush melted butter, slice into 4 quarters & serve hot.',
          instructionUr: 'پگھلا ہوا مکھن لگائیں، 4 ٹکڑوں میں کاٹ کر گرم پیش کریں۔',
          targetSeconds: 40,
        },
      ],
    },
  ];

  const stationAlerts: KdsAllergenAlert[] = [
    {
      id: 'kds-alrt-1',
      orderRef: 'ORD-4501',
      tableLabel: 'Table T-04',
      station: 'GRILL',
      dishName: 'Malai Chicken Boti Platter',
      allergen: 'NUTS',
      severity: 'CRITICAL',
      noteEn: 'Severe nut allergy — use dedicated nut-free marinade & sanitized grill grate.',
      noteUr: 'شدید نٹس الرجی — کاجو کے بغیر الگ میرینیشن اور صاف گرل استعمال کریں۔',
      status: 'OPEN',
      createdAt: nowIso,
    },
  ];

  return { guides, stationAlerts };
}

export function getTenantKdsRecipeGuideState(tenantId: string): TenantKdsRecipeGuideState {
  const existing = tenantStates.get(tenantId);
  if (existing) return existing;
  const fresh = buildSeedState();
  tenantStates.set(tenantId, fresh);
  return tenantStates.get(tenantId)!;
}

export function upsertKdsRecipeGuide(
  state: TenantKdsRecipeGuideState,
  payload: {
    id?: string;
    menuItemId?: string;
    dishName?: string;
    station?: KitchenStation;
    portionWeightGrams?: number;
    targetPrepSec?: number;
    platingSpec?: string;
    allergens?: AllergenCode[];
    dietaryFlags?: DietaryFlag[];
    steps?: Array<{
      instructionEn: string;
      instructionUr?: string;
      targetSeconds?: number;
      criticalControlTempC?: number;
    }>;
  }
): { ok: true; guide: KdsRecipeGuide; created: boolean } | { ok: false; status: number; code: string; error: string } {
  const dishName = String(payload.dishName || '').trim();
  const station = payload.station as KitchenStation;
  if (!dishName) {
    return { ok: false, status: 400, code: 'DISH_NAME_REQUIRED', error: 'Dish name is required.' };
  }
  if (!VALID_STATIONS.has(station)) {
    return { ok: false, status: 400, code: 'INVALID_STATION', error: 'Valid kitchen station is required.' };
  }
  const targetPrepSec = Math.round(Number(payload.targetPrepSec) || 0);
  if (targetPrepSec <= 0) {
    return { ok: false, status: 400, code: 'INVALID_PREP_TIME', error: 'Target prep time (seconds) must be > 0.' };
  }

  const rawSteps = Array.isArray(payload.steps) ? payload.steps : [];
  if (rawSteps.length === 0) {
    return { ok: false, status: 400, code: 'STEPS_REQUIRED', error: 'At least one station prep step is required.' };
  }

  const steps: RecipePrepStep[] = rawSteps.map((st, idx) => ({
    stepNo: idx + 1,
    instructionEn: String(st.instructionEn || '').trim() || `Step ${idx + 1}`,
    instructionUr: String(st.instructionUr || st.instructionEn || '').trim(),
    targetSeconds: Math.max(10, Math.round(Number(st.targetSeconds) || 60)),
    criticalControlTempC:
      st.criticalControlTempC !== undefined && Number.isFinite(Number(st.criticalControlTempC))
        ? Number(st.criticalControlTempC)
        : undefined,
  }));

  const allergens = (Array.isArray(payload.allergens) ? payload.allergens : []).filter((a): a is AllergenCode =>
    VALID_ALLERGENS.has(a)
  );
  const dietaryFlags: DietaryFlag[] = Array.isArray(payload.dietaryFlags) ? payload.dietaryFlags : ['HALAL'];
  const portionWeightGrams = Math.max(10, Math.round(Number(payload.portionWeightGrams) || 250));
  const platingSpec = String(payload.platingSpec || 'Follow standard house plating guide.').trim();

  const existing = payload.id
    ? state.guides.find((g) => g.id === payload.id)
    : state.guides.find((g) => g.dishName.toLowerCase() === dishName.toLowerCase() && g.station === station);

  if (existing) {
    existing.dishName = dishName;
    existing.station = station;
    existing.portionWeightGrams = portionWeightGrams;
    existing.targetPrepSec = targetPrepSec;
    existing.platingSpec = platingSpec;
    existing.allergens = allergens;
    existing.dietaryFlags = dietaryFlags;
    existing.steps = steps;
    existing.version += 1;
    existing.updatedAt = new Date().toISOString();
    return { ok: true, guide: existing, created: false };
  }

  const guide: KdsRecipeGuide = {
    id: `kds-guide-${crypto.randomUUID().slice(0, 8)}`,
    menuItemId: payload.menuItemId,
    dishName,
    station,
    portionWeightGrams,
    targetPrepSec,
    platingSpec,
    allergens,
    dietaryFlags,
    steps,
    version: 1,
    updatedAt: new Date().toISOString(),
  };
  state.guides.unshift(guide);
  return { ok: true, guide, created: true };
}

export function checkDishAllergenConflict(
  state: TenantKdsRecipeGuideState,
  payload: { guideId?: string; restrictedAllergens?: AllergenCode[] }
):
  | {
      ok: true;
      guideId: string;
      dishName: string;
      safeToServe: boolean;
      conflictingAllergens: AllergenCode[];
      warningEn: string;
      warningUr: string;
    }
  | { ok: false; status: number; code: string; error: string } {
  const guide = state.guides.find((g) => g.id === payload.guideId);
  if (!guide) {
    return { ok: false, status: 404, code: 'GUIDE_NOT_FOUND', error: 'Recipe guide not found.' };
  }
  const restricted = (Array.isArray(payload.restrictedAllergens) ? payload.restrictedAllergens : []).filter(
    (a): a is AllergenCode => VALID_ALLERGENS.has(a)
  );
  const conflictingAllergens = guide.allergens.filter((a) => restricted.includes(a));
  const safeToServe = conflictingAllergens.length === 0;

  const warningEn = safeToServe
    ? `${guide.dishName} has no listed conflict with the selected allergens. Still observe clean-utensil protocol.`
    : `ALLERGEN CONFLICT: ${guide.dishName} contains ${conflictingAllergens.join(', ')}. Do NOT serve without chef-approved substitution.`;

  const urList = conflictingAllergens.map((a) => ALLERGEN_LABELS_UR[a]).join('، ');
  const warningUr = safeToServe
    ? `${guide.dishName} میں منتخب کردہ الرجن شامل نہیں ہیں۔ پھر بھی صاف برتن استعمال کریں۔`
    : `الرجن انتباہ: ${guide.dishName} میں ${urList} شامل ہیں۔ شیف کی منظوری اور متبادل کے بغیر ہرگز پیش نہ کریں۔`;

  return {
    ok: true,
    guideId: guide.id,
    dishName: guide.dishName,
    safeToServe,
    conflictingAllergens,
    warningEn,
    warningUr,
  };
}

export function raiseStationAllergenAlert(
  state: TenantKdsRecipeGuideState,
  payload: {
    orderRef?: string;
    tableLabel?: string;
    station?: KitchenStation;
    dishName?: string;
    allergen?: AllergenCode;
    severity?: 'CRITICAL' | 'WARNING';
    noteEn?: string;
    noteUr?: string;
  }
): { ok: true; alert: KdsAllergenAlert } | { ok: false; status: number; code: string; error: string } {
  const orderRef = String(payload.orderRef || '').trim();
  const dishName = String(payload.dishName || '').trim();
  const station = payload.station as KitchenStation;
  const allergen = payload.allergen as AllergenCode;

  if (!orderRef || !dishName) {
    return { ok: false, status: 400, code: 'ORDER_AND_DISH_REQUIRED', error: 'orderRef and dishName are required.' };
  }
  if (!VALID_STATIONS.has(station)) {
    return { ok: false, status: 400, code: 'INVALID_STATION', error: 'Valid kitchen station is required.' };
  }
  if (!VALID_ALLERGENS.has(allergen)) {
    return { ok: false, status: 400, code: 'INVALID_ALLERGEN', error: 'Valid allergen code is required.' };
  }

  const severity = payload.severity === 'WARNING' ? 'WARNING' : 'CRITICAL';
  const alert: KdsAllergenAlert = {
    id: `kds-alrt-${crypto.randomUUID().slice(0, 8)}`,
    orderRef,
    tableLabel: String(payload.tableLabel || 'Takeaway / Counter').trim(),
    station,
    dishName,
    allergen,
    severity,
    noteEn:
      String(payload.noteEn || '').trim() ||
      `Guest allergic to ${allergen}. Use sanitized prep board & dedicated utensils.`,
    noteUr:
      String(payload.noteUr || '').trim() ||
      `مہمان کو ${ALLERGEN_LABELS_UR[allergen]} سے الرجی ہے۔ الگ صاف بورڈ اور برتن استعمال کریں۔`,
    status: 'OPEN',
    createdAt: new Date().toISOString(),
  };

  state.stationAlerts.unshift(alert);
  return { ok: true, alert };
}

export function acknowledgeStationAllergenAlert(
  state: TenantKdsRecipeGuideState,
  alertId: string,
  payload: { chefName?: string }
): { ok: true; alert: KdsAllergenAlert } | { ok: false; status: number; code: string; error: string } {
  const alert = state.stationAlerts.find((a) => a.id === alertId);
  if (!alert) {
    return { ok: false, status: 404, code: 'ALERT_NOT_FOUND', error: 'Station allergen alert not found.' };
  }
  if (alert.status === 'ACKNOWLEDGED') {
    return { ok: false, status: 409, code: 'ALREADY_ACKNOWLEDGED', error: 'This allergen alert has already been acknowledged.' };
  }
  alert.status = 'ACKNOWLEDGED';
  alert.acknowledgedBy = String(payload.chefName || 'Head Chef on Duty').trim();
  alert.acknowledgedAt = new Date().toISOString();
  return { ok: true, alert };
}

export function buildKdsRecipeGuidesOverview(state: TenantKdsRecipeGuideState, _db: RektrsDatabase) {
  const totalGuides = state.guides.length;
  const stationsCovered = new Set(state.guides.map((g) => g.station)).size;
  const activeAllergenAlerts = state.stationAlerts.filter((a) => a.status === 'OPEN').length;
  const criticalAlertsOpen = state.stationAlerts.filter(
    (a) => a.status === 'OPEN' && a.severity === 'CRITICAL'
  ).length;
  const avgPrepSeconds =
    totalGuides > 0
      ? Math.round(state.guides.reduce((s, g) => s + g.targetPrepSec, 0) / totalGuides)
      : 0;
  const bilingualGuides = state.guides.filter((g) =>
    g.steps.every((st) => st.instructionEn.length > 0 && st.instructionUr.length > 0)
  ).length;
  const bilingualCoveragePct = totalGuides > 0 ? Math.round((bilingualGuides / totalGuides) * 100) : 0;

  return {
    kpis: {
      totalGuides,
      stationsCovered,
      activeAllergenAlerts,
      criticalAlertsOpen,
      avgPrepSeconds,
      bilingualCoveragePct,
    },
    guides: state.guides,
    stationAlerts: state.stationAlerts,
  };
}
