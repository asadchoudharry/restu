import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';

export type PriceBookChannel = 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY' | 'AGGREGATOR' | 'VIP_LOUNGE';
export type PromoDiscountType = 'PERCENT' | 'FLAT_PAISA';

export interface PriceBookRecord {
  id: string;
  code: string;
  name: string;
  channel: PriceBookChannel;
  branchCodes: string[];
  adjustmentPct: number; // e.g., +15 for aggregator markup, -5 for takeaway discount
  overrides: Record<string, number>; // menuItemId -> exact integer paisa
  active: boolean;
  lastSyncedAt?: string;
  createdBy: string;
  createdAt: string;
}

export interface BranchSyncLogRecord {
  id: string;
  priceBookId: string;
  priceBookName: string;
  branchCodes: string[];
  itemsPublished: number;
  syncedBy: string;
  syncedAt: string;
}

export interface PromoScheduleRecord {
  id: string;
  code: string;
  name: string;
  discountType: PromoDiscountType;
  discountValue: number; // 1..60 for PERCENT, or integer paisa for FLAT_PAISA
  maxDiscountPaisa: number;
  daysOfWeek: number[]; // 0=Sun .. 6=Sat
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  validFrom: string; // YYYY-MM-DD
  validTo: string; // YYYY-MM-DD
  applicableCategory: string; // 'ALL' or category name
  active: boolean;
  createdBy: string;
  createdAt: string;
}

export interface ComboBundleItem {
  menuItemId: string;
  menuItemName: string;
  qty: number;
  unitPricePaisa: number;
}

export interface ComboBundleRecord {
  id: string;
  code: string;
  name: string;
  items: ComboBundleItem[];
  regularTotalPaisa: number;
  comboPricePaisa: number;
  savingsPaisa: number;
  savingsPct: number;
  active: boolean;
  createdBy: string;
  createdAt: string;
}

export interface TenantPriceBookPromoState {
  priceBooks: PriceBookRecord[];
  syncLogs: BranchSyncLogRecord[];
  schedules: PromoScheduleRecord[];
  combos: ComboBundleRecord[];
}

const stores = new DurableTenantStore<TenantPriceBookPromoState>('pricebook_promo');

export function getTenantPriceBookPromoState(tenantId: string): TenantPriceBookPromoState {
  let state = stores.get(tenantId);
  if (!state) {
    state = {
      priceBooks: [],
      syncLogs: [],
      schedules: [],
      combos: [],
    };
    stores.set(tenantId, state);
    state = stores.get(tenantId)!;
  }
  return state;
}

export function createPriceBook(
  state: TenantPriceBookPromoState,
  payload: {
    name: string;
    channel: PriceBookChannel;
    branchCodes?: string[];
    adjustmentPct?: number;
    overrides?: Record<string, number>;
    createdBy: string;
  }
): { ok: true; priceBook: PriceBookRecord } | { ok: false; error: string; message: string } {
  const name = String(payload.name || '').trim();
  const validChannels: PriceBookChannel[] = ['DINE_IN', 'TAKEAWAY', 'DELIVERY', 'AGGREGATOR', 'VIP_LOUNGE'];
  if (!name || !validChannels.includes(payload.channel)) {
    return { ok: false, error: 'INVALID_PRICEBOOK', message: 'Valid price-book name and channel are required.' };
  }

  const adjustmentPct = Math.max(-50, Math.min(100, Number(payload.adjustmentPct) || 0));
  const branchCodes = Array.isArray(payload.branchCodes) && payload.branchCodes.length > 0
    ? payload.branchCodes.map((c) => String(c).trim().toUpperCase()).filter(Boolean)
    : ['MAIN-HQ'];

  const sanitizedOverrides: Record<string, number> = {};
  if (payload.overrides && typeof payload.overrides === 'object') {
    for (const [k, v] of Object.entries(payload.overrides)) {
      const p = Math.round(Number(v));
      if (Number.isFinite(p) && p > 0) sanitizedOverrides[k] = p;
    }
  }

  const priceBook: PriceBookRecord = {
    id: `pb-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    code: `PB-${String(state.priceBooks.length + 101)}`,
    name,
    channel: payload.channel,
    branchCodes,
    adjustmentPct,
    overrides: sanitizedOverrides,
    active: true,
    createdBy: payload.createdBy || 'Owner',
    createdAt: new Date().toISOString(),
  };

  state.priceBooks.unshift(priceBook);
  return { ok: true, priceBook };
}

export function syncPriceBookToBranches(
  state: TenantPriceBookPromoState,
  db: RektrsDatabase,
  priceBookId: string,
  syncedBy: string
): { ok: true; syncLog: BranchSyncLogRecord; priceBook: PriceBookRecord } | { ok: false; error: string; message: string } {
  const pb = state.priceBooks.find((p) => p.id === priceBookId);
  if (!pb) return { ok: false, error: 'PRICEBOOK_NOT_FOUND', message: 'Price book not found.' };

  const nowIso = new Date().toISOString();
  pb.lastSyncedAt = nowIso;

  const syncLog: BranchSyncLogRecord = {
    id: `syn-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    priceBookId: pb.id,
    priceBookName: pb.name,
    branchCodes: [...pb.branchCodes],
    itemsPublished: db.catalog.length,
    syncedBy: syncedBy || 'Owner',
    syncedAt: nowIso,
  };

  state.syncLogs.unshift(syncLog);
  return { ok: true, syncLog, priceBook: pb };
}

export function createPromoSchedule(
  state: TenantPriceBookPromoState,
  payload: {
    name: string;
    code?: string;
    discountType: PromoDiscountType;
    discountValue: number;
    maxDiscountPaisa?: number;
    daysOfWeek?: number[];
    startTime: string;
    endTime: string;
    validFrom: string;
    validTo: string;
    applicableCategory?: string;
    createdBy: string;
  }
): { ok: true; schedule: PromoScheduleRecord } | { ok: false; error: string; message: string } {
  const name = String(payload.name || '').trim();
  const discountType: PromoDiscountType = payload.discountType === 'FLAT_PAISA' ? 'FLAT_PAISA' : 'PERCENT';
  const discountValue = Math.round(Number(payload.discountValue) || 0);

  if (!name || discountValue <= 0) {
    return { ok: false, error: 'INVALID_PROMO', message: 'Promo name and positive discountValue are required.' };
  }
  if (discountType === 'PERCENT' && discountValue > 60) {
    return { ok: false, error: 'DISCOUNT_CAP_EXCEEDED', message: 'Percent promo cannot exceed 60%.' };
  }

  const timeRe = /^\d{2}:\d{2}$/;
  if (!timeRe.test(payload.startTime || '') || !timeRe.test(payload.endTime || '')) {
    return { ok: false, error: 'INVALID_TIME_WINDOW', message: 'startTime and endTime must be HH:MM.' };
  }

  const days = Array.isArray(payload.daysOfWeek) && payload.daysOfWeek.length > 0
    ? payload.daysOfWeek.map((d) => Math.max(0, Math.min(6, Math.round(Number(d)))))
    : [0, 1, 2, 3, 4, 5, 6];

  const schedule: PromoScheduleRecord = {
    id: `prm-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    code: String(payload.code || `HH-${crypto.randomBytes(2).toString('hex').toUpperCase()}`).trim().toUpperCase(),
    name,
    discountType,
    discountValue,
    maxDiscountPaisa: Math.max(0, Math.round(Number(payload.maxDiscountPaisa) || 200000)),
    daysOfWeek: Array.from(new Set(days)).sort(),
    startTime: payload.startTime,
    endTime: payload.endTime,
    validFrom: String(payload.validFrom || new Date().toISOString().slice(0, 10)).slice(0, 10),
    validTo: String(payload.validTo || new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)).slice(0, 10),
    applicableCategory: String(payload.applicableCategory || 'ALL').trim(),
    active: true,
    createdBy: payload.createdBy || 'Owner',
    createdAt: new Date().toISOString(),
  };

  state.schedules.unshift(schedule);
  return { ok: true, schedule };
}

export function togglePromoSchedule(
  state: TenantPriceBookPromoState,
  scheduleId: string
): { ok: true; schedule: PromoScheduleRecord } | { ok: false; error: string; message: string } {
  const s = state.schedules.find((p) => p.id === scheduleId);
  if (!s) return { ok: false, error: 'PROMO_NOT_FOUND', message: 'Promo schedule not found.' };
  s.active = !s.active;
  return { ok: true, schedule: s };
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function evaluateActivePromos(
  state: TenantPriceBookPromoState,
  atIso: string = new Date().toISOString()
): PromoScheduleRecord[] {
  const dt = new Date(atIso);
  if (Number.isNaN(dt.getTime())) return [];

  const dateStr = dt.toISOString().slice(0, 10);
  const dow = dt.getUTCDay();
  const mins = dt.getUTCHours() * 60 + dt.getUTCMinutes();

  return state.schedules.filter((s) => {
    if (!s.active) return false;
    if (dateStr < s.validFrom || dateStr > s.validTo) return false;
    if (!s.daysOfWeek.includes(dow)) return false;

    const startM = toMinutes(s.startTime);
    const endM = toMinutes(s.endTime);
    if (startM <= endM) {
      return mins >= startM && mins <= endM;
    }
    // Overnight window (e.g., 22:00 -> 02:00)
    return mins >= startM || mins <= endM;
  });
}

export function resolveEffectiveItemPrice(
  state: TenantPriceBookPromoState,
  db: RektrsDatabase,
  params: { menuItemId: string; priceBookId?: string; atIso?: string }
):
  | {
      ok: true;
      menuItemId: string;
      menuItemName: string;
      basePricePaisa: number;
      priceBookPricePaisa: number;
      promoDiscountPaisa: number;
      effectivePricePaisa: number;
      appliedPriceBook?: string;
      appliedPromo?: string;
    }
  | { ok: false; error: string; message: string } {
  const item = db.catalog.find((c) => c.id === params.menuItemId);
  if (!item) return { ok: false, error: 'ITEM_NOT_FOUND', message: 'Menu item not found in catalog.' };

  const basePricePaisa = item.pricePaisa;
  let priceBookPricePaisa = basePricePaisa;
  let appliedPriceBook: string | undefined;

  if (params.priceBookId) {
    const pb = state.priceBooks.find((p) => p.id === params.priceBookId && p.active);
    if (pb) {
      appliedPriceBook = pb.name;
      if (typeof pb.overrides[item.id] === 'number') {
        priceBookPricePaisa = pb.overrides[item.id]!;
      } else if (pb.adjustmentPct !== 0) {
        priceBookPricePaisa = Math.max(100, Math.round(basePricePaisa * (1 + pb.adjustmentPct / 100)));
      }
    }
  }

  const activePromos = evaluateActivePromos(state, params.atIso);
  let bestDiscountPaisa = 0;
  let appliedPromo: string | undefined;

  for (const promo of activePromos) {
    if (promo.applicableCategory !== 'ALL' && promo.applicableCategory.toLowerCase() !== item.category.toLowerCase()) {
      continue;
    }
    let disc =
      promo.discountType === 'PERCENT'
        ? Math.round((priceBookPricePaisa * promo.discountValue) / 100)
        : promo.discountValue;
    if (promo.maxDiscountPaisa > 0) {
      disc = Math.min(disc, promo.maxDiscountPaisa);
    }
    disc = Math.min(disc, priceBookPricePaisa);
    if (disc > bestDiscountPaisa) {
      bestDiscountPaisa = disc;
      appliedPromo = `${promo.code} (${promo.name})`;
    }
  }

  return {
    ok: true,
    menuItemId: item.id,
    menuItemName: item.name,
    basePricePaisa,
    priceBookPricePaisa,
    promoDiscountPaisa: bestDiscountPaisa,
    effectivePricePaisa: Math.max(0, priceBookPricePaisa - bestDiscountPaisa),
    appliedPriceBook,
    appliedPromo,
  };
}

export function createComboBundle(
  state: TenantPriceBookPromoState,
  db: RektrsDatabase,
  payload: {
    name: string;
    items: { menuItemId: string; qty: number }[];
    comboPricePaisa: number;
    createdBy: string;
  }
): { ok: true; combo: ComboBundleRecord } | { ok: false; error: string; message: string } {
  const name = String(payload.name || '').trim();
  const comboPricePaisa = Math.round(Number(payload.comboPricePaisa) || 0);
  if (!name || !Array.isArray(payload.items) || payload.items.length === 0 || comboPricePaisa <= 0) {
    return { ok: false, error: 'INVALID_COMBO', message: 'Combo name, items, and positive comboPricePaisa are required.' };
  }

  const resolvedItems: ComboBundleItem[] = [];
  let regularTotalPaisa = 0;

  for (const entry of payload.items) {
    const cat = db.catalog.find((c) => c.id === entry.menuItemId);
    const qty = Math.max(1, Math.round(Number(entry.qty) || 1));
    if (!cat) {
      return { ok: false, error: 'CATALOG_ITEM_NOT_FOUND', message: `Menu item ${entry.menuItemId} not found.` };
    }
    resolvedItems.push({
      menuItemId: cat.id,
      menuItemName: cat.name,
      qty,
      unitPricePaisa: cat.pricePaisa,
    });
    regularTotalPaisa += cat.pricePaisa * qty;
  }

  if (comboPricePaisa >= regularTotalPaisa) {
    return {
      ok: false,
      error: 'COMBO_NOT_DISCOUNTED',
      message: 'Combo price must be lower than the combined regular item total.',
    };
  }

  const savingsPaisa = regularTotalPaisa - comboPricePaisa;
  const savingsPct = Math.round((savingsPaisa / regularTotalPaisa) * 100);

  const combo: ComboBundleRecord = {
    id: `cmb-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    code: `CMB-${String(state.combos.length + 101)}`,
    name,
    items: resolvedItems,
    regularTotalPaisa,
    comboPricePaisa,
    savingsPaisa,
    savingsPct,
    active: true,
    createdBy: payload.createdBy || 'Owner',
    createdAt: new Date().toISOString(),
  };

  state.combos.unshift(combo);
  return { ok: true, combo };
}
