import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';

export type WasteReasonCode =
  | 'EXPIRED_SPOILAGE'
  | 'PREP_TRIM'
  | 'BURNT_MISTAKE'
  | 'PLATE_WASTE'
  | 'COLD_CHAIN_FAILURE';

export type RecoveryDestinationType = 'CHARITY_DONATION' | 'STAFF_MEAL' | 'DISCOUNT_SURPLUS_BOX';

export interface FoodWasteRecord {
  id: string;
  auditRef: string;
  ingredientId: string;
  ingredientName: string;
  unit: string;
  qty: number;
  unitCostPaisa: number;
  totalLossPaisa: number;
  reasonCode: WasteReasonCode;
  stationName: string;
  co2eKg: number;
  status: 'LOGGED' | 'GL_POSTED';
  journalId?: string;
  notes: string;
  createdAt: string;
}

export interface SurplusRecoveryRecord {
  id: string;
  recoveryRef: string;
  destinationType: RecoveryDestinationType;
  partnerOrRecipient: string;
  itemSummary: string;
  portionsCount: number;
  estimatedWeightKg: number;
  recoveredValuePaisa: number;
  co2eAvoidedKg: number;
  status: 'DISPATCHED' | 'VERIFIED';
  verifiedAt?: string;
  createdAt: string;
}

export interface TenantWasteSustainabilityState {
  monthlyWasteCapPaisa: number;
  wasteRecords: FoodWasteRecord[];
  recoveryRecords: SurplusRecoveryRecord[];
}

const tenantStates = new DurableTenantStore<TenantWasteSustainabilityState>('waste_sustainability');

export function getTenantWasteSustainabilityState(
  tenantId: string
): TenantWasteSustainabilityState {
  let state = tenantStates.get(tenantId);
  if (!state) {
    state = {
      monthlyWasteCapPaisa: 7_500_000, // PKR 75,000 monthly waste budget cap
      wasteRecords: [],
      recoveryRecords: [],
    };
    tenantStates.set(tenantId, state);
    state = tenantStates.get(tenantId)!;
  }
  return state;
}

export function estimateCo2eFactorPerUnit(ingredientName: string, category?: string): number {
  const text = `${ingredientName} ${category || ''}`.toLowerCase();
  if (/(beef|mutton|lamb|gosht|steak)/.test(text)) return 22.0;
  if (/(chicken|poultry|fish|prawn|seafood)/.test(text)) return 6.5;
  if (/(cheese|butter|cream|milk|ghee|oil|dairy)/.test(text)) return 4.5;
  if (/(rice|flour|wheat|bread|naan|bun|potato|tomato|onion|veg)/.test(text)) return 1.8;
  return 3.0;
}

export function logFoodWasteEvent(
  state: TenantWasteSustainabilityState,
  db: RektrsDatabase,
  input: {
    ingredientId?: string;
    qty?: number;
    reasonCode?: WasteReasonCode;
    stationName?: string;
    notes?: string;
  }
): { ok: true; record: FoodWasteRecord } | { ok: false; error: string } {
  const ing = db.ingredients.find((i) => i.id === input.ingredientId);
  if (!ing) {
    return { ok: false, error: 'Ingredient not found.' };
  }

  const qty = Number(input.qty);
  if (!Number.isFinite(qty) || qty <= 0) {
    return { ok: false, error: 'qty must be a positive number.' };
  }

  const validReasons: WasteReasonCode[] = [
    'EXPIRED_SPOILAGE',
    'PREP_TRIM',
    'BURNT_MISTAKE',
    'PLATE_WASTE',
    'COLD_CHAIN_FAILURE',
  ];
  const reasonCode: WasteReasonCode = validReasons.includes(input.reasonCode as WasteReasonCode)
    ? (input.reasonCode as WasteReasonCode)
    : 'EXPIRED_SPOILAGE';

  const unitCostPaisa = Math.max(0, Math.round(ing.avgCostPaisa));
  const totalLossPaisa = Math.round(qty * unitCostPaisa);
  const co2eFactor = estimateCo2eFactorPerUnit(ing.name, ing.category);
  const co2eKg = Math.round(qty * co2eFactor * 100) / 100;

  // Safely deduct stock without going below zero
  ing.stockQty = Math.max(0, Math.round((ing.stockQty - qty) * 1000) / 1000);

  const now = new Date();
  const auditRef = `WST-${now.toISOString().slice(2, 10).replace(/-/g, '')}-${String(
    state.wasteRecords.length + 1
  ).padStart(3, '0')}`;

  const record: FoodWasteRecord = {
    id: `wst-${crypto.randomUUID().slice(0, 8)}`,
    auditRef,
    ingredientId: ing.id,
    ingredientName: ing.name,
    unit: ing.unit,
    qty,
    unitCostPaisa,
    totalLossPaisa,
    reasonCode,
    stationName: String(input.stationName || 'Main Kitchen').trim(),
    co2eKg,
    status: 'LOGGED',
    notes: String(input.notes || '').trim(),
    createdAt: now.toISOString(),
  };

  state.wasteRecords.unshift(record);
  return { ok: true, record };
}

export function postWasteSpoilageGl(
  state: TenantWasteSustainabilityState,
  db: RektrsDatabase,
  wasteId: string
):
  | { ok: true; record: FoodWasteRecord; journalId: string }
  | { ok: false; code: 'NOT_FOUND' | 'ALREADY_POSTED'; error: string } {
  const record = state.wasteRecords.find((r) => r.id === wasteId);
  if (!record) {
    return { ok: false, code: 'NOT_FOUND', error: 'Waste audit record not found.' };
  }
  if (record.status === 'GL_POSTED') {
    return { ok: false, code: 'ALREADY_POSTED', error: 'Spoilage GL has already been posted.' };
  }

  const journalId = `jrn-wst-${crypto.randomUUID().slice(0, 8)}`;
  db.journals.unshift({
    id: journalId,
    ref: record.auditRef,
    sourceModule: 'WASTE_SPOILAGE_AUDIT',
    description: `Food Waste & Spoilage Write-Off (${record.ingredientName} × ${record.qty} ${record.unit}, ${record.reasonCode})`,
    createdAt: new Date().toISOString(),
    balanced: true,
    lines: [
      {
        accountCode: '5150',
        accountName: 'Food Waste & Spoilage Expense',
        debitPaisa: record.totalLossPaisa,
        creditPaisa: 0,
      },
      {
        accountCode: '1200',
        accountName: 'Inventory Asset',
        debitPaisa: 0,
        creditPaisa: record.totalLossPaisa,
      },
    ],
  });

  record.status = 'GL_POSTED';
  record.journalId = journalId;
  return { ok: true, record, journalId };
}

export function logSurplusRecovery(
  state: TenantWasteSustainabilityState,
  input: {
    destinationType?: RecoveryDestinationType;
    partnerOrRecipient?: string;
    itemSummary?: string;
    portionsCount?: number;
    estimatedWeightKg?: number;
    recoveredValuePaisa?: number;
  }
): { ok: true; recovery: SurplusRecoveryRecord } | { ok: false; error: string } {
  const validTypes: RecoveryDestinationType[] = [
    'CHARITY_DONATION',
    'STAFF_MEAL',
    'DISCOUNT_SURPLUS_BOX',
  ];
  const destinationType: RecoveryDestinationType = validTypes.includes(
    input.destinationType as RecoveryDestinationType
  )
    ? (input.destinationType as RecoveryDestinationType)
    : 'CHARITY_DONATION';

  const partnerOrRecipient = String(input.partnerOrRecipient || '').trim();
  const itemSummary = String(input.itemSummary || '').trim();
  const portionsCount = Math.round(Number(input.portionsCount ?? 0));
  const estimatedWeightKg = Number(input.estimatedWeightKg ?? 0);
  const recoveredValuePaisa = Math.round(Number(input.recoveredValuePaisa ?? 0));

  if (!partnerOrRecipient || !itemSummary) {
    return { ok: false, error: 'partnerOrRecipient and itemSummary are required.' };
  }
  if (!Number.isFinite(portionsCount) || portionsCount <= 0) {
    return { ok: false, error: 'portionsCount must be a positive integer.' };
  }
  if (!Number.isFinite(estimatedWeightKg) || estimatedWeightKg <= 0) {
    return { ok: false, error: 'estimatedWeightKg must be positive.' };
  }
  if (!Number.isFinite(recoveredValuePaisa) || recoveredValuePaisa < 0) {
    return { ok: false, error: 'recoveredValuePaisa must be non-negative.' };
  }

  const now = new Date();
  const recoveryRef = `REC-${now.toISOString().slice(2, 10).replace(/-/g, '')}-${String(
    state.recoveryRecords.length + 1
  ).padStart(3, '0')}`;
  const co2eAvoidedKg = Math.round(estimatedWeightKg * 2.8 * 100) / 100;

  const recovery: SurplusRecoveryRecord = {
    id: `rec-${crypto.randomUUID().slice(0, 8)}`,
    recoveryRef,
    destinationType,
    partnerOrRecipient,
    itemSummary,
    portionsCount,
    estimatedWeightKg,
    recoveredValuePaisa,
    co2eAvoidedKg,
    status: 'DISPATCHED',
    createdAt: now.toISOString(),
  };

  state.recoveryRecords.unshift(recovery);
  return { ok: true, recovery };
}

export function verifySurplusRecovery(
  state: TenantWasteSustainabilityState,
  recoveryId: string
):
  | { ok: true; recovery: SurplusRecoveryRecord }
  | { ok: false; code: 'NOT_FOUND' | 'ALREADY_VERIFIED'; error: string } {
  const recovery = state.recoveryRecords.find((r) => r.id === recoveryId);
  if (!recovery) {
    return { ok: false, code: 'NOT_FOUND', error: 'Surplus recovery record not found.' };
  }
  if (recovery.status === 'VERIFIED') {
    return { ok: false, code: 'ALREADY_VERIFIED', error: 'Recovery handover is already verified.' };
  }

  recovery.status = 'VERIFIED';
  recovery.verifiedAt = new Date().toISOString();
  return { ok: true, recovery };
}

export function updateMonthlyWasteCap(
  state: TenantWasteSustainabilityState,
  monthlyWasteCapPaisa: number
): { ok: true; monthlyWasteCapPaisa: number } | { ok: false; error: string } {
  const cap = Math.round(Number(monthlyWasteCapPaisa));
  if (!Number.isFinite(cap) || cap <= 0) {
    return { ok: false, error: 'monthlyWasteCapPaisa must be a positive amount.' };
  }
  state.monthlyWasteCapPaisa = cap;
  return { ok: true, monthlyWasteCapPaisa: cap };
}

export function buildWasteSustainabilityOverview(
  state: TenantWasteSustainabilityState,
  db: RektrsDatabase
) {
  const totalWasteLossPaisa = state.wasteRecords.reduce((s, r) => s + r.totalLossPaisa, 0);
  const wasteGlPostedPaisa = state.wasteRecords
    .filter((r) => r.status === 'GL_POSTED')
    .reduce((s, r) => s + r.totalLossPaisa, 0);
  const totalWasteCo2eKg =
    Math.round(state.wasteRecords.reduce((s, r) => s + r.co2eKg, 0) * 100) / 100;

  const totalRecoveredValuePaisa = state.recoveryRecords.reduce(
    (s, r) => s + r.recoveredValuePaisa,
    0
  );
  const totalPortionsSaved = state.recoveryRecords.reduce((s, r) => s + r.portionsCount, 0);
  const totalCo2eAvoidedKg =
    Math.round(state.recoveryRecords.reduce((s, r) => s + r.co2eAvoidedKg, 0) * 100) / 100;

  const totalCombinedValuePaisa = totalWasteLossPaisa + totalRecoveredValuePaisa;
  const wasteDiversionRatePct =
    totalCombinedValuePaisa > 0
      ? Math.round((totalRecoveredValuePaisa / totalCombinedValuePaisa) * 1000) / 10
      : 0;
  const capUtilizationPct =
    state.monthlyWasteCapPaisa > 0
      ? Math.round((totalWasteLossPaisa / state.monthlyWasteCapPaisa) * 1000) / 10
      : 0;

  const reasonMap = new Map<WasteReasonCode, { reasonCode: WasteReasonCode; count: number; totalLossPaisa: number; co2eKg: number }>();
  for (const r of state.wasteRecords) {
    const prev = reasonMap.get(r.reasonCode) || {
      reasonCode: r.reasonCode,
      count: 0,
      totalLossPaisa: 0,
      co2eKg: 0,
    };
    prev.count += 1;
    prev.totalLossPaisa += r.totalLossPaisa;
    prev.co2eKg = Math.round((prev.co2eKg + r.co2eKg) * 100) / 100;
    reasonMap.set(r.reasonCode, prev);
  }

  return {
    kpis: {
      totalWasteLossPaisa,
      wasteGlPostedPaisa,
      totalWasteCo2eKg,
      totalRecoveredValuePaisa,
      totalPortionsSaved,
      totalCo2eAvoidedKg,
      netCarbonFootprintKg: Math.round((totalWasteCo2eKg - totalCo2eAvoidedKg) * 100) / 100,
      wasteDiversionRatePct,
      monthlyWasteCapPaisa: state.monthlyWasteCapPaisa,
      capUtilizationPct,
    },
    reasonBreakdown: Array.from(reasonMap.values()).sort(
      (a, b) => b.totalLossPaisa - a.totalLossPaisa
    ),
    wasteRecords: state.wasteRecords,
    recoveryRecords: state.recoveryRecords,
    ingredients: db.ingredients.map((i) => ({
      id: i.id,
      name: i.name,
      unit: i.unit,
      stockQty: i.stockQty,
      avgCostPaisa: i.avgCostPaisa,
    })),
  };
}
