import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { WorkflowDiscountType } from './sendqon-workflow-catalog.ts';

export interface DynamicCouponRecord {
  id: string;
  tenantId: string;
  code: string;
  workflowId: string;
  workflowKey: string;
  customerPhone: string; // normalized 923xxxxxxxxx
  discountType: Exclude<WorkflowDiscountType, 'NONE'>;
  discountValue: number;
  maxDiscountPaisa: number;
  minOrderPaisa: number;
  status: 'ACTIVE' | 'REDEEMED' | 'EXPIRED' | 'REVOKED';
  expiresAt: string;
  redeemedAt?: string | null;
  redeemedOrderId?: string | null;
  createdAt: string;
}

export interface CouponRedemptionRecord {
  id: string;
  tenantId: string;
  couponId: string;
  couponCode: string;
  workflowId: string;
  orderId: string;
  customerPhone: string;
  orderSubtotalPaisa: number;
  discountAppliedPaisa: number;
  redeemedAt: string;
}

const couponsByTenant = new DurableTenantStore<DynamicCouponRecord[]>('coupons_registry');
const redemptionsByTenant = new DurableTenantStore<CouponRedemptionRecord[]>('coupons_redemptions');
// In-process redemption lock set to guarantee single-use atomic redemption under concurrency
const redeemingCouponLocks = new Set<string>();

/**
 * Normalizes Pakistani / international phone numbers to digits-only canonical form (e.g. 923001234567).
 */
export function normalizePkPhone(raw: string): string {
  const digits = (raw || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('0092')) return digits.slice(2);
  if (digits.startsWith('92') && digits.length >= 12) return digits;
  if (digits.startsWith('03') && digits.length === 11) return `92${digits.slice(1)}`;
  if (digits.startsWith('3') && digits.length === 10) return `92${digits}`;
  return digits;
}

export function generateCouponCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const pick = (n: number) => {
    const bytes = crypto.randomBytes(n);
    let out = '';
    for (let i = 0; i < n; i++) out += chars[bytes[i] % chars.length];
    return out;
  };
  return `REK-${pick(4)}-${pick(4)}`;
}

export function generateDynamicCoupon(params: {
  tenantId: string;
  workflowId: string;
  workflowKey: string;
  customerPhone: string;
  discountType: Exclude<WorkflowDiscountType, 'NONE'>;
  discountValue: number;
  maxDiscountPaisa: number;
  minOrderPaisa: number;
  validityDays: number;
  nowMs?: number;
}): DynamicCouponRecord {
  const nowMs = params.nowMs ?? Date.now();
  const safeMaxCap = Math.max(100, Math.round(params.maxDiscountPaisa));
  const safeMinOrder = Math.max(0, Math.round(params.minOrderPaisa));
  const safeDays = Math.max(1, Math.min(90, Math.round(params.validityDays || 7)));
  const normalizedPhone = normalizePkPhone(params.customerPhone);
  if (!normalizedPhone) {
    throw new Error('VALID_CUSTOMER_PHONE_REQUIRED');
  }

  const coupon: DynamicCouponRecord = {
    id: `cpn_${crypto.randomBytes(5).toString('hex')}`,
    tenantId: params.tenantId,
    code: generateCouponCode(),
    workflowId: params.workflowId,
    workflowKey: params.workflowKey,
    customerPhone: normalizedPhone,
    discountType: params.discountType,
    discountValue: Math.max(1, Math.round(params.discountValue)),
    maxDiscountPaisa: safeMaxCap,
    minOrderPaisa: safeMinOrder,
    status: 'ACTIVE',
    expiresAt: new Date(nowMs + safeDays * 86_400_000).toISOString(),
    redeemedAt: null,
    redeemedOrderId: null,
    createdAt: new Date(nowMs).toISOString(),
  };

  const list = couponsByTenant.get(params.tenantId) || [];
  list.unshift(coupon);
  couponsByTenant.set(params.tenantId, list.slice(0, 500));
  return coupon;
}

export function listDynamicCoupons(tenantId: string): DynamicCouponRecord[] {
  return couponsByTenant.get(tenantId) || [];
}

export function listCouponRedemptions(tenantId: string): CouponRedemptionRecord[] {
  return redemptionsByTenant.get(tenantId) || [];
}

export function revokeDynamicCoupon(tenantId: string, couponIdOrCode: string): DynamicCouponRecord | null {
  const list = couponsByTenant.get(tenantId) || [];
  const clean = couponIdOrCode.trim().toUpperCase();
  const target = list.find((c) => c.id === couponIdOrCode || c.code.toUpperCase() === clean);
  if (!target) return null;
  if (target.status === 'ACTIVE') {
    target.status = 'REVOKED';
  }
  return target;
}

export interface CouponValidationResult {
  valid: boolean;
  error?:
    | 'COUPON_NOT_FOUND'
    | 'COUPON_ALREADY_REDEEMED'
    | 'COUPON_REVOKED'
    | 'COUPON_EXPIRED'
    | 'PHONE_MISMATCH'
    | 'DOUBLE_DISCOUNT_FORBIDDEN'
    | 'MIN_ORDER_NOT_MET';
  message?: string;
  coupon?: DynamicCouponRecord;
  discountPaisa: number;
}

/**
 * Pure deterministic coupon validator enforcing:
 * - Phone-locked single-use ownership
 * - Guardrail #1: No Double Discounting (blocks if existingDiscountPaisa > 0 or happyHourActive)
 * - Guardrail #3: Mandatory maxDiscountPaisa cap in exact integer paisa
 * - Minimum order threshold & expiry
 */
export function validateDynamicCoupon(params: {
  tenantId: string;
  code: string;
  customerPhone: string;
  subtotalPaisa: number;
  existingDiscountPaisa?: number;
  happyHourActive?: boolean;
  nowMs?: number;
}): CouponValidationResult {
  const cleanCode = (params.code || '').trim().toUpperCase();
  const list = couponsByTenant.get(params.tenantId) || [];
  const coupon = list.find((c) => c.code.toUpperCase() === cleanCode);
  if (!coupon) {
    return { valid: false, error: 'COUPON_NOT_FOUND', message: 'Coupon code not found for this branch.', discountPaisa: 0 };
  }

  // Guardrail #1: No Double Discounting
  if ((params.existingDiscountPaisa || 0) > 0 || params.happyHourActive) {
    return {
      valid: false,
      error: 'DOUBLE_DISCOUNT_FORBIDDEN',
      message: 'Dynamic coupons cannot be stacked with Happy Hour or manual discounts.',
      coupon,
      discountPaisa: 0,
    };
  }

  if (coupon.status === 'REDEEMED') {
    return { valid: false, error: 'COUPON_ALREADY_REDEEMED', message: 'This single-use coupon has already been redeemed.', coupon, discountPaisa: 0 };
  }
  if (coupon.status === 'REVOKED') {
    return { valid: false, error: 'COUPON_REVOKED', message: 'This coupon was revoked by the restaurant.', coupon, discountPaisa: 0 };
  }

  const nowMs = params.nowMs ?? Date.now();
  if (coupon.status === 'EXPIRED' || new Date(coupon.expiresAt).getTime() < nowMs) {
    coupon.status = 'EXPIRED';
    return { valid: false, error: 'COUPON_EXPIRED', message: 'This coupon has expired.', coupon, discountPaisa: 0 };
  }

  // Phone-locked ownership check
  const providedPhone = normalizePkPhone(params.customerPhone);
  if (!providedPhone || providedPhone !== coupon.customerPhone) {
    return {
      valid: false,
      error: 'PHONE_MISMATCH',
      message: 'This personal coupon is locked to a different customer phone number.',
      coupon,
      discountPaisa: 0,
    };
  }

  const subtotalPaisa = Math.max(0, Math.round(params.subtotalPaisa));
  if (subtotalPaisa < coupon.minOrderPaisa) {
    return {
      valid: false,
      error: 'MIN_ORDER_NOT_MET',
      message: `Minimum order of Rs ${(coupon.minOrderPaisa / 100).toFixed(0)} is required for this coupon.`,
      coupon,
      discountPaisa: 0,
    };
  }

  // Guardrail #3: Exact integer paisa calculation strictly clamped to mandatory maxDiscountPaisa
  let rawDiscount = 0;
  if (coupon.discountType === 'PERCENT') {
    rawDiscount = Math.round((subtotalPaisa * coupon.discountValue) / 100);
  } else {
    rawDiscount = Math.round(coupon.discountValue);
  }
  const cappedDiscount = Math.max(0, Math.min(rawDiscount, coupon.maxDiscountPaisa, subtotalPaisa));

  return {
    valid: true,
    coupon,
    discountPaisa: cappedDiscount,
  };
}

/**
 * Atomic single-use coupon redemption preventing concurrent double-spend.
 */
export function redeemDynamicCouponAtomic(params: {
  tenantId: string;
  code: string;
  customerPhone: string;
  orderId: string;
  subtotalPaisa: number;
  existingDiscountPaisa?: number;
  happyHourActive?: boolean;
  nowMs?: number;
}): CouponValidationResult & { redemption?: CouponRedemptionRecord } {
  const lockKey = `${params.tenantId}:${(params.code || '').trim().toUpperCase()}`;
  if (redeemingCouponLocks.has(lockKey)) {
    return {
      valid: false,
      error: 'COUPON_ALREADY_REDEEMED',
      message: 'Coupon redemption already in progress.',
      discountPaisa: 0,
    };
  }

  redeemingCouponLocks.add(lockKey);
  try {
    const check = validateDynamicCoupon(params);
    if (!check.valid || !check.coupon) {
      return check;
    }

    const nowIso = new Date(params.nowMs ?? Date.now()).toISOString();
    check.coupon.status = 'REDEEMED';
    check.coupon.redeemedAt = nowIso;
    check.coupon.redeemedOrderId = params.orderId;

    const redemption: CouponRedemptionRecord = {
      id: `red_${crypto.randomBytes(5).toString('hex')}`,
      tenantId: params.tenantId,
      couponId: check.coupon.id,
      couponCode: check.coupon.code,
      workflowId: check.coupon.workflowId,
      orderId: params.orderId,
      customerPhone: check.coupon.customerPhone,
      orderSubtotalPaisa: Math.round(params.subtotalPaisa),
      discountAppliedPaisa: check.discountPaisa,
      redeemedAt: nowIso,
    };

    const redList = redemptionsByTenant.get(params.tenantId) || [];
    redList.unshift(redemption);
    redemptionsByTenant.set(params.tenantId, redList.slice(0, 500));

    return {
      ...check,
      redemption,
    };
  } finally {
    redeemingCouponLocks.delete(lockKey);
  }
}

export function __resetCouponsForTests(): void {
  couponsByTenant.clear();
  redemptionsByTenant.clear();
  redeemingCouponLocks.clear();
}
