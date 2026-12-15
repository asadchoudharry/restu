import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';

export type EquipmentZone = 'FREEZER' | 'CHILLER' | 'HOT_HOLD' | 'COOK_CORE' | 'DELIVERY_BOX';
export type AllergenCode = 'GLUTEN' | 'DAIRY' | 'NUTS' | 'PEANUTS' | 'EGGS' | 'SOY' | 'SHELLFISH' | 'SESAME';

export const ZONE_THRESHOLDS: Record<EquipmentZone, { minC: number; maxC: number; label: string }> = {
  FREEZER: { minC: -25, maxC: -18, label: 'Deep Freezer (-25°C to -18°C)' },
  CHILLER: { minC: 0, maxC: 4, label: 'Walk-in Chiller (0°C to 4°C)' },
  HOT_HOLD: { minC: 63, maxC: 95, label: 'Hot Holding / Bain-Marie (63°C–95°C)' },
  COOK_CORE: { minC: 75, maxC: 120, label: 'Cooked Core Temp (≥75°C)' },
  DELIVERY_BOX: { minC: 60, maxC: 90, label: 'Hot Delivery Box (≥60°C)' },
};

export interface TemperatureLogRecord {
  id: string;
  equipmentName: string;
  zone: EquipmentZone;
  tempC: number;
  minSafeC: number;
  maxSafeC: number;
  isCompliant: boolean;
  status: 'COMPLIANT' | 'BREACH_OPEN' | 'CORRECTED';
  correctiveAction?: string;
  correctedBy?: string;
  correctedAt?: string;
  loggedBy: string;
  loggedAt: string;
}

export interface PrepBatchLabelRecord {
  id: string;
  batchCode: string;
  itemName: string;
  prepStation: string;
  quantityLabel: string;
  shelfLifeHours: number;
  preparedAt: string;
  expiresAt: string;
  status: 'ACTIVE' | 'EXPIRED' | 'DISCARDED';
  discardReason?: string;
  preparedBy: string;
}

export interface HygieneChecklistItem {
  code: string;
  label: string;
  passed: boolean;
}

export interface HygieneChecklistRecord {
  id: string;
  shiftType: 'OPENING' | 'MID_SHIFT' | 'CLOSING';
  checkDate: string;
  items: HygieneChecklistItem[];
  scorePct: number;
  passed: boolean;
  inspectorName: string;
  notes?: string;
  createdAt: string;
}

export interface AllergenNutritionEntry {
  menuItemId: string;
  menuItemName: string;
  allergens: AllergenCode[];
  caloriesKcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  halalCertified: boolean;
  spiceLevel: 'MILD' | 'MEDIUM' | 'HOT' | 'EXTRA_HOT';
  updatedAt: string;
}

export interface TenantHaccpState {
  temperatureLogs: TemperatureLogRecord[];
  prepBatches: PrepBatchLabelRecord[];
  hygieneChecklists: HygieneChecklistRecord[];
  allergenMatrix: Record<string, AllergenNutritionEntry>;
}

const stores = new DurableTenantStore<TenantHaccpState>('haccp_food_safety');

export function getTenantHaccpState(tenantId: string): TenantHaccpState {
  let state = stores.get(tenantId);
  if (!state) {
    state = {
      temperatureLogs: [],
      prepBatches: [],
      hygieneChecklists: [],
      allergenMatrix: {},
    };
    stores.set(tenantId, state);
    state = stores.get(tenantId)!;
  }
  return state;
}

export function logEquipmentTemperature(
  state: TenantHaccpState,
  payload: {
    equipmentName: string;
    zone: EquipmentZone;
    tempC: number;
    loggedBy: string;
  }
): { ok: true; log: TemperatureLogRecord } | { ok: false; error: string; message: string } {
  const equipmentName = String(payload.equipmentName || '').trim();
  const zone = payload.zone;
  const tempC = Number(payload.tempC);
  if (!equipmentName || !ZONE_THRESHOLDS[zone] || !Number.isFinite(tempC)) {
    return { ok: false, error: 'INVALID_TEMP_LOG', message: 'Equipment name, valid zone, and numeric tempC are required.' };
  }

  const range = ZONE_THRESHOLDS[zone];
  const isCompliant = tempC >= range.minC && tempC <= range.maxC;

  const log: TemperatureLogRecord = {
    id: `tmp-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    equipmentName,
    zone,
    tempC: Number(tempC.toFixed(1)),
    minSafeC: range.minC,
    maxSafeC: range.maxC,
    isCompliant,
    status: isCompliant ? 'COMPLIANT' : 'BREACH_OPEN',
    loggedBy: payload.loggedBy,
    loggedAt: new Date().toISOString(),
  };

  state.temperatureLogs.unshift(log);
  return { ok: true, log };
}

export function recordTemperatureCorrectiveAction(
  state: TenantHaccpState,
  logId: string,
  correctiveAction: string,
  actor: string
): { ok: true; log: TemperatureLogRecord } | { ok: false; error: string; message: string } {
  const log = state.temperatureLogs.find((t) => t.id === logId);
  if (!log) {
    return { ok: false, error: 'LOG_NOT_FOUND', message: 'Temperature log not found.' };
  }
  const action = String(correctiveAction || '').trim();
  if (!action) {
    return { ok: false, error: 'MISSING_ACTION', message: 'Corrective action description is required.' };
  }
  log.correctiveAction = action.slice(0, 250);
  log.correctedBy = actor;
  log.correctedAt = new Date().toISOString();
  log.status = 'CORRECTED';
  return { ok: true, log };
}

export function createPrepBatchLabel(
  state: TenantHaccpState,
  payload: {
    itemName: string;
    prepStation?: string;
    quantityLabel?: string;
    shelfLifeHours: number;
    preparedAtIso?: string;
    preparedBy: string;
  }
): { ok: true; batch: PrepBatchLabelRecord } | { ok: false; error: string; message: string } {
  const itemName = String(payload.itemName || '').trim();
  const shelfLifeHours = Math.max(1, Math.min(720, Number(payload.shelfLifeHours || 24)));
  if (!itemName) {
    return { ok: false, error: 'MISSING_ITEM_NAME', message: 'Prepared item name is required.' };
  }

  const prepDate = payload.preparedAtIso ? new Date(payload.preparedAtIso) : new Date();
  const expiresDate = new Date(prepDate.getTime() + shelfLifeHours * 3600_000);
  const isExpired = expiresDate.getTime() <= Date.now();

  const batch: PrepBatchLabelRecord = {
    id: `bch-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    batchCode: `BCH-${new Date().getFullYear()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    itemName,
    prepStation: String(payload.prepStation || 'Main Prep Kitchen').trim(),
    quantityLabel: String(payload.quantityLabel || '1 Batch').trim(),
    shelfLifeHours,
    preparedAt: prepDate.toISOString(),
    expiresAt: expiresDate.toISOString(),
    status: isExpired ? 'EXPIRED' : 'ACTIVE',
    preparedBy: payload.preparedBy,
  };

  state.prepBatches.unshift(batch);
  return { ok: true, batch };
}

export function discardPrepBatch(
  state: TenantHaccpState,
  batchId: string,
  reason: string
): { ok: true; batch: PrepBatchLabelRecord } | { ok: false; error: string; message: string } {
  const batch = state.prepBatches.find((b) => b.id === batchId);
  if (!batch) {
    return { ok: false, error: 'BATCH_NOT_FOUND', message: 'Prep batch not found.' };
  }
  batch.status = 'DISCARDED';
  batch.discardReason = String(reason || 'Expired shelf-life').trim().slice(0, 150);
  return { ok: true, batch };
}

export function submitHygieneChecklist(
  state: TenantHaccpState,
  payload: {
    shiftType: 'OPENING' | 'MID_SHIFT' | 'CLOSING';
    items: HygieneChecklistItem[];
    inspectorName: string;
    notes?: string;
  }
): { ok: true; checklist: HygieneChecklistRecord } | { ok: false; error: string; message: string } {
  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    return { ok: false, error: 'EMPTY_CHECKLIST', message: 'Checklist items are required.' };
  }
  const passedCount = payload.items.filter((i) => Boolean(i.passed)).length;
  const scorePct = Math.round((passedCount / payload.items.length) * 100);
  const checklist: HygieneChecklistRecord = {
    id: `hyg-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    shiftType: payload.shiftType || 'OPENING',
    checkDate: new Date().toISOString().slice(0, 10),
    items: payload.items,
    scorePct,
    passed: scorePct >= 85,
    inspectorName: payload.inspectorName,
    notes: payload.notes ? String(payload.notes).trim().slice(0, 200) : undefined,
    createdAt: new Date().toISOString(),
  };

  state.hygieneChecklists.unshift(checklist);
  return { ok: true, checklist };
}

export function upsertAllergenNutrition(
  state: TenantHaccpState,
  db: RektrsDatabase,
  menuItemId: string,
  payload: {
    allergens?: AllergenCode[];
    caloriesKcal?: number;
    proteinG?: number;
    carbsG?: number;
    fatG?: number;
    halalCertified?: boolean;
    spiceLevel?: AllergenNutritionEntry['spiceLevel'];
  }
): { ok: true; entry: AllergenNutritionEntry } | { ok: false; error: string; message: string } {
  const item = (db.catalog || []).find((m) => m.id === menuItemId);
  if (!item) {
    return { ok: false, error: 'ITEM_NOT_FOUND', message: `Menu item ${menuItemId} not found.` };
  }
  const validAllergens: AllergenCode[] = ['GLUTEN', 'DAIRY', 'NUTS', 'PEANUTS', 'EGGS', 'SOY', 'SHELLFISH', 'SESAME'];
  const allergens = Array.from(
    new Set((payload.allergens || []).filter((a): a is AllergenCode => validAllergens.includes(a)))
  );

  const entry: AllergenNutritionEntry = {
    menuItemId: item.id,
    menuItemName: item.name,
    allergens,
    caloriesKcal: Math.max(0, Math.round(Number(payload.caloriesKcal || 0))),
    proteinG: Math.max(0, Number(Number(payload.proteinG || 0).toFixed(1))),
    carbsG: Math.max(0, Number(Number(payload.carbsG || 0).toFixed(1))),
    fatG: Math.max(0, Number(Number(payload.fatG || 0).toFixed(1))),
    halalCertified: payload.halalCertified !== false,
    spiceLevel: payload.spiceLevel || 'MEDIUM',
    updatedAt: new Date().toISOString(),
  };

  state.allergenMatrix[item.id] = entry;
  return { ok: true, entry };
}
