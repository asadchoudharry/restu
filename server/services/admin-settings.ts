/**
 * Admin settings registry (2026-12-20, Assad standing rule): every business
 * value that used to be static in code gets a frontend setting in the
 * relevant workflow. This registry is the single source of defaults,
 * validation bounds and field metadata; the mobile owner app renders its
 * settings cards from it and the server stores owner-set values per tenant
 * in `db.adminSettings`. Defaults are exactly the previous static values,
 * so an untouched tenant behaves identically.
 *
 * Plan prices / included branches / branch-terminal fees, hard limits and
 * billing grace are deliberately NOT here: they are Super Admin (platform)
 * values (PUT /api/v1/branch-subscriptions/policy|rates, super-admin only),
 * not tenant-admin values. The platform SLA breach sample floor is likewise
 * a global platform metric, not a tenant setting.
 */

export type AdminSettingType = 'money' | 'int' | 'decimal' | 'bool' | 'select' | 'text';

export interface AdminSettingField {
  key: string;
  label: string;
  type: AdminSettingType;
  /** money = paisa, int/decimal = plain number, bool, select/text = string */
  default: number | boolean | string;
  min?: number;
  max?: number;
  options?: string[];
  help?: string;
}

export interface AdminSettingGroup {
  id: string;
  title: string;
  fields: AdminSettingField[];
}

export const ADMIN_SETTING_GROUPS: AdminSettingGroup[] = [
  {
    id: 'finance',
    title: 'Finance & Accounting Policy',
    fields: [
      { key: 'serviceChargePolicy', label: 'Service charge goes to', type: 'select', default: 'STAFF_POOL_LIABILITY', options: ['STAFF_POOL_LIABILITY', 'RESTAURANT_INCOME'], help: 'Staff pool (payable) or restaurant income.' },
      { key: 'tipsPolicy', label: 'Tips go to', type: 'select', default: 'STAFF_PAYABLE', options: ['STAFF_PAYABLE'], help: 'Tips are always staff payable in the accounting engine; restaurant-income tips are not available.' },
      { key: 'cogsMode', label: 'COGS mode', type: 'select', default: 'LIVE_RECIPE_PLUS_VARIANCE', options: ['LIVE_RECIPE_PLUS_VARIANCE'] },
      { key: 'fiscalYearStartMonth', label: 'Fiscal year starts (month 1-12)', type: 'int', default: 7, min: 1, max: 12, help: '7 = July (Pakistan standard).' },
      { key: 'giftCardExpiryPolicy', label: 'Gift card expiry', type: 'select', default: 'NO_EXPIRY', options: ['NO_EXPIRY', 'EXPIRES_MONTHS'] },
      { key: 'giftCardExpiryMonths', label: 'Gift card expiry (months, if expiry on)', type: 'int', default: 12, min: 1, max: 60 },
      { key: 'pettyFloatPaisa', label: 'Petty cash float (Rs)', type: 'money', default: 1_000_000, min: 0, max: 100_000_000 },
      { key: 'pettyVoucherLimitPaisa', label: 'Petty voucher limit (Rs)', type: 'money', default: 200_000, min: 0, max: 100_000_000 },
      { key: 'makerCheckerThresholdPaisa', label: 'Maker-checker threshold (Rs)', type: 'money', default: 2_500_000, min: 0, max: 1_000_000_000, help: 'Journals at or above this need a second approver.' },
      { key: 'coaCashCode', label: 'COA code: Cash', type: 'text', default: '1001' },
      { key: 'coaBankCode', label: 'COA code: Bank', type: 'text', default: '1010' },
      { key: 'coaKhataCode', label: 'COA code: Khata receivable', type: 'text', default: '1101' },
      { key: 'coaFoodSalesCode', label: 'COA code: Food sales', type: 'text', default: '4001' },
      { key: 'coaServiceChargeIncomeCode', label: 'COA code: Service charge income', type: 'text', default: '4004' },
      { key: 'coaServiceChargePayableCode', label: 'COA code: Service charge payable (staff pool)', type: 'text', default: '2121' },
      { key: 'coaTipsPayableCode', label: 'COA code: Tips payable', type: 'text', default: '2120' },
      { key: 'coaDiscountCode', label: 'COA code: Discount', type: 'text', default: '4101' },
      { key: 'coaFoodCogsCode', label: 'COA code: Food COGS', type: 'text', default: '5001' },
      { key: 'coaWastageCode', label: 'COA code: Wastage', type: 'text', default: '5010' },
      { key: 'coaPettyCashCode', label: 'COA code: Petty cash', type: 'text', default: '1003' },
      { key: 'coaGiftCardCode', label: 'COA code: Gift card liability', type: 'text', default: '2305' },
      { key: 'coaLoyaltyCode', label: 'COA code: Loyalty liability', type: 'text', default: '2130' },
    ],
  },
  {
    id: 'loyalty',
    title: 'Loyalty Program',
    fields: [
      { key: 'loyaltyEnabled', label: 'Loyalty program on', type: 'bool', default: false },
      { key: 'loyaltyEarnUnitPaisa', label: 'Spend for 1 point (Rs)', type: 'money', default: 10_000, min: 100, max: 10_000_000 },
      { key: 'loyaltyPointValuePaisa', label: 'Value of 1 point (Rs)', type: 'money', default: 100, min: 1, max: 1_000_000 },
      { key: 'loyaltyMinRedeemPoints', label: 'Minimum points to redeem', type: 'int', default: 50, min: 1, max: 100_000 },
      { key: 'loyaltyMaxRedeemPctOfBill', label: 'Max redeem (% of bill)', type: 'int', default: 50, min: 5, max: 100 },
      { key: 'loyaltyExpiryDays', label: 'Points expiry (days)', type: 'int', default: 365, min: 30, max: 3650 },
      { key: 'tierSilverMinPoints', label: 'Silver tier from (lifetime points)', type: 'int', default: 500, min: 0, max: 1_000_000 },
      { key: 'tierGoldMinPoints', label: 'Gold tier from (lifetime points)', type: 'int', default: 2000, min: 0, max: 1_000_000 },
      { key: 'tierVipMinPoints', label: 'VIP tier from (lifetime points)', type: 'int', default: 5000, min: 0, max: 1_000_000 },
      { key: 'tierBronzeMultiplier', label: 'Bronze earn multiplier', type: 'decimal', default: 1, min: 0, max: 10 },
      { key: 'tierSilverMultiplier', label: 'Silver earn multiplier', type: 'decimal', default: 1.25, min: 0, max: 10 },
      { key: 'tierGoldMultiplier', label: 'Gold earn multiplier', type: 'decimal', default: 1.5, min: 0, max: 10 },
      { key: 'tierVipMultiplier', label: 'VIP earn multiplier', type: 'decimal', default: 2, min: 0, max: 10 },
      { key: 'tierBronzeBirthdayPoints', label: 'Bronze birthday bonus points', type: 'int', default: 50, min: 0, max: 100_000, help: 'Stored on the tier; automatic birthday award is not available yet.' },
      { key: 'tierSilverBirthdayPoints', label: 'Silver birthday bonus points', type: 'int', default: 150, min: 0, max: 100_000 },
      { key: 'tierGoldBirthdayPoints', label: 'Gold birthday bonus points', type: 'int', default: 300, min: 0, max: 100_000 },
      { key: 'tierVipBirthdayPoints', label: 'VIP birthday bonus points', type: 'int', default: 500, min: 0, max: 100_000 },
    ],
  },
  {
    id: 'kitchen',
    title: 'Kitchen SLA & Course Firing',
    fields: [
      { key: 'kitchenBaseEtaMinutes', label: 'Base delivery ETA (minutes)', type: 'int', default: 35, min: 5, max: 240 },
      { key: 'slaGrillMinutes', label: 'SLA target: Grill (minutes)', type: 'int', default: 18, min: 2, max: 180 },
      { key: 'slaTandoorMinutes', label: 'SLA target: Tandoor (minutes)', type: 'int', default: 10, min: 2, max: 180 },
      { key: 'slaFryerMinutes', label: 'SLA target: Fryer (minutes)', type: 'int', default: 12, min: 2, max: 180 },
      { key: 'slaKarahiMinutes', label: 'SLA target: Karahi (minutes)', type: 'int', default: 20, min: 2, max: 180 },
      { key: 'slaDrinksMinutes', label: 'SLA target: Drinks (minutes)', type: 'int', default: 8, min: 2, max: 180 },
      { key: 'courseFiringEnabled', label: 'Course firing on', type: 'bool', default: true, help: 'Later courses stay held until fired.' },
      { key: 'courseGapMinutes', label: 'Course gap suggestion (minutes)', type: 'int', default: 15, min: 0, max: 120 },
    ],
  },
  {
    id: 'operations',
    title: 'Business Day & Alerts',
    fields: [
      { key: 'businessDayCutoffHour', label: 'Business day cutoff (hour 0-23)', type: 'int', default: 4, min: 0, max: 23, help: '4 = business day rolls over at 04:00.' },
      { key: 'businessTimezone', label: 'Timezone', type: 'text', default: 'Asia/Karachi' },
      { key: 'autoClosePolicy', label: 'Auto-close policy', type: 'select', default: 'REVIEW_ON_BLOCKER', options: ['REVIEW_ON_BLOCKER', 'MANUAL_ONLY'] },
      { key: 'churnExpectedCycleDays', label: 'Customer churn expected cycle (days)', type: 'int', default: 14, min: 1, max: 365 },
      { key: 'inventoryExpiryWarningDays', label: 'Inventory expiry warning (days)', type: 'int', default: 5, min: 0, max: 90 },
    ],
  },
  {
    id: 'security',
    title: 'Security & Sign-in',
    fields: [
      { key: 'pinLockoutAttempts', label: 'PIN lockout after attempts', type: 'int', default: 5, min: 3, max: 10 },
      { key: 'pinLockoutMinutes', label: 'PIN lockout duration (minutes)', type: 'int', default: 15, min: 1, max: 120 },
      { key: 'enrollmentCodeMinutes', label: 'Desktop enrollment code validity (minutes)', type: 'int', default: 15, min: 5, max: 60 },
    ],
  },
  {
    id: 'offline',
    title: 'Offline & Sync',
    fields: [
      { key: 'offlineCreditBufferCapPaisa', label: 'Offline khata credit buffer cap (Rs)', type: 'money', default: 500_000, min: 0, max: 100_000_000 },
    ],
  },
  {
    id: 'aggregators',
    title: 'Aggregators',
    fields: [
      { key: 'foodpandaCommissionPct', label: 'Foodpanda commission (%)', type: 'decimal', default: 0, min: 0, max: 60, help: '0 = not set yet. Saving a value applies it to the Foodpanda aggregator; a per-aggregator rate set afterwards wins.' },
      { key: 'aggregatorDefaultCommissionPct', label: 'Default aggregator commission (%)', type: 'decimal', default: 0, min: 0, max: 60, help: 'Saving a value applies it to every non-Foodpanda aggregator; per-aggregator rates set afterwards win.' },
    ],
  },
];

export type AdminSettingsValues = Record<string, number | boolean | string>;

export interface AdminSettingsRecord {
  values: AdminSettingsValues;
  updatedAt?: string;
  updatedByName?: string;
  updatedByRole?: string;
}

const FIELD_BY_KEY = new Map<string, AdminSettingField>();
for (const group of ADMIN_SETTING_GROUPS) {
  for (const field of group.fields) FIELD_BY_KEY.set(field.key, field);
}

export function adminSettingField(key: string): AdminSettingField | undefined {
  return FIELD_BY_KEY.get(key);
}

function sanitiseValue(field: AdminSettingField, raw: unknown): number | boolean | string {
  if (field.type === 'bool') return typeof raw === 'boolean' ? raw : (field.default as boolean);
  if (field.type === 'select') {
    return typeof raw === 'string' && (field.options || []).includes(raw) ? raw : (field.default as string);
  }
  if (field.type === 'text') {
    const v = typeof raw === 'string' ? raw.trim().slice(0, 80) : '';
    return v || (field.default as string);
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) return field.default as number;
  const rounded = field.type === 'decimal' ? Math.round(n * 100) / 100 : Math.round(n);
  const min = field.min ?? Number.NEGATIVE_INFINITY;
  const max = field.max ?? Number.POSITIVE_INFINITY;
  return Math.max(min, Math.min(max, rounded));
}

/** Stored values sanitised on every read; missing/invalid fall back to defaults. */
export function resolveAdminSettings(stored?: AdminSettingsRecord | null): AdminSettingsValues {
  const out: AdminSettingsValues = {};
  const values = (stored && typeof stored === 'object' ? stored.values : null) || {};
  for (const field of FIELD_BY_KEY.values()) {
    out[field.key] = sanitiseValue(field, (values as Record<string, unknown>)[field.key]);
  }
  return out;
}

export type AdminSettingsValidation =
  | { ok: true; values: AdminSettingsValues; changedKeys: string[] }
  | { ok: false; error: string; message: string };

/**
 * Validates an owner-submitted partial update. Unknown keys are rejected so
 * a typo can never silently store a dead value; out-of-bounds numbers are
 * rejected rather than clamped so the owner sees the mistake.
 */
export function validateAdminSettingsInput(
  body: unknown,
  current: AdminSettingsValues
): AdminSettingsValidation {
  const input = (body || {}) as Record<string, unknown>;
  const values: AdminSettingsValues = { ...current };
  const changedKeys: string[] = [];
  for (const [key, raw] of Object.entries(input)) {
    const field = FIELD_BY_KEY.get(key);
    if (!field) {
      return { ok: false, error: 'ADMIN_SETTINGS_UNKNOWN_KEY', message: `Unknown setting: ${key}` };
    }
    if (field.type === 'bool') {
      if (typeof raw !== 'boolean') {
        return { ok: false, error: 'ADMIN_SETTINGS_INVALID', message: `${field.label} must be on or off.` };
      }
      if (values[key] !== raw) changedKeys.push(key);
      values[key] = raw;
      continue;
    }
    if (field.type === 'select') {
      if (typeof raw !== 'string' || !(field.options || []).includes(raw)) {
        return { ok: false, error: 'ADMIN_SETTINGS_INVALID', message: `${field.label} must be one of: ${(field.options || []).join(', ')}.` };
      }
      if (values[key] !== raw) changedKeys.push(key);
      values[key] = raw;
      continue;
    }
    if (field.type === 'text') {
      if (typeof raw !== 'string' || !raw.trim()) {
        return { ok: false, error: 'ADMIN_SETTINGS_INVALID', message: `${field.label} cannot be empty.` };
      }
      const v = raw.trim().slice(0, 80);
      if (values[key] !== v) changedKeys.push(key);
      values[key] = v;
      continue;
    }
    const n = Number(raw);
    if (!Number.isFinite(n)) {
      return { ok: false, error: 'ADMIN_SETTINGS_INVALID', message: `${field.label} must be a number.` };
    }
    const rounded = field.type === 'decimal' ? Math.round(n * 100) / 100 : Math.round(n);
    if (field.min !== undefined && rounded < field.min) {
      return { ok: false, error: 'ADMIN_SETTINGS_INVALID', message: `${field.label} must be at least ${field.min}.` };
    }
    if (field.max !== undefined && rounded > field.max) {
      return { ok: false, error: 'ADMIN_SETTINGS_INVALID', message: `${field.label} must be at most ${field.max}.` };
    }
    if (values[key] !== rounded) changedKeys.push(key);
    values[key] = rounded;
  }
  return { ok: true, values, changedKeys };
}

export function adminSettingsPayload(stored?: AdminSettingsRecord | null) {
  return {
    groups: ADMIN_SETTING_GROUPS,
    values: resolveAdminSettings(stored),
    updatedAt: stored?.updatedAt,
    updatedByName: stored?.updatedByName,
    updatedByRole: stored?.updatedByRole,
  };
}
