import type { DiscountApprovalLimitsSettings, UserRole } from '../../src/types/rektrs.ts';

export type TenantSurface = 'pos' | 'kitchen' | 'waiter' | 'pay' | 'owner' | 'menu' | 'track' | 'rider';

export interface SurfaceRoleValidationResult {
  allowed: boolean;
  status: number;
  error?: string;
  message?: string;
}

const PIN_PATTERN = /^\d{4,6}$/;

/**
 * Standard 4–6 digit numeric staff PIN validator used uniformly across
 * Onboarding, Tenant Gateway PIN unlock, Live POS PIN login, and Staff CRUD.
 */
export function isValidStaffPin(pin: unknown): pin is string {
  return typeof pin === 'string' && PIN_PATTERN.test(pin.trim());
}

/**
 * Enforces strict Surface-to-Role Authorization on staff PIN sign-in:
 * - `/owner` NEVER accepts staff PINs (403 OWNER_LOGIN_REQUIRED).
 * - `OWNER`, `MANAGER`, and `PLATFORM_ADMIN` PINs are strictly rejected on operational PIN pads (R-16).
 * - `ACCOUNTANT` has no operational PIN pad access (web account sign-in only, read-only).
 * - `KITCHEN` PIN can only access `/kitchen`.
 * - `WAITER` PIN can access `/waiter` (and `/pos` only if explicitly Cashier/Waiter floor).
 * - `CASHIER` PIN can access `/pos` and `/pay` (and `/waiter` for small single-terminal venues).
 * - RBAC 2026-12-20 (mobile app): `SUPERVISOR` PIN signs in on the floor /
 *   waiter surface (and rider coordination); `GM` PIN signs in like a
 *   manager-grade account on operational surfaces except `/pay` (the GM
 *   approves payments, never takes them directly — not a till role).
 *   Manager/Owner PIN-pad block (R-16) is unchanged.
 */
export function validateSurfaceRoleAccess(
  surface: string | undefined,
  role: UserRole
): SurfaceRoleValidationResult {
  const normalizedSurface = (surface || 'pos').trim().toLowerCase();

  if (normalizedSurface === 'owner') {
    return {
      allowed: false,
      status: 403,
      error: 'OWNER_LOGIN_REQUIRED',
      message: 'Owner Console cannot be unlocked with a Staff PIN. Sign in with your Owner or Manager account.',
    };
  }

  if (role === 'OWNER' || role === 'MANAGER' || role === 'PLATFORM_ADMIN') {
    return {
      allowed: false,
      status: 403,
      error: 'MANAGER_PIN_FORBIDDEN',
      message: 'Manager/Owner PINs are disabled on operational PIN pads (R-16). Sign in via the Owner account console.',
    };
  }

  if (role === 'ACCOUNTANT') {
    return {
      allowed: false,
      status: 403,
      error: 'ACCOUNTANT_PIN_FORBIDDEN',
      message: 'Accountant accounts are read-only web sessions and cannot unlock POS terminals.',
    };
  }

  const allowedRolesBySurface: Record<string, UserRole[]> = {
    kitchen: ['KITCHEN', 'SUPERVISOR', 'GM'],
    waiter: ['WAITER', 'CASHIER', 'SUPERVISOR', 'GM'],
    pos: ['CASHIER', 'SUPERVISOR', 'GM'],
    pay: ['CASHIER'],
    rider: ['WAITER', 'CASHIER', 'SUPERVISOR', 'GM'],
  };

  const allowedRoles = allowedRolesBySurface[normalizedSurface] || ['CASHIER'];
  if (!allowedRoles.includes(role)) {
    return {
      allowed: false,
      status: 403,
      error: 'SURFACE_ROLE_MISMATCH',
      message: `${role} PIN is not authorized for the /${normalizedSurface} surface.`,
    };
  }

  return { allowed: true, status: 200 };
}

export interface DualActorOverrideAudit {
  requestedById: string;
  requestedByName: string;
  requestedByRole: string;
  approvedById: string;
  approvedByName: string;
  approvedByRole: string;
  overrideType: string;
}

/**
 * Builds structured dual-actor forensic metadata whenever an operational staff
 * member triggers an action requiring Manager/Owner PIN or session approval.
 */
export function buildDualActorAuditMeta(params: {
  requester: { id?: string; name?: string; role?: string } | null | undefined;
  approver: { id?: string; name?: string; role?: string } | null | undefined;
  overrideType: string;
}): DualActorOverrideAudit {
  const reqId = params.requester?.id || 'terminal-operator';
  const reqName = params.requester?.name || 'Cashier';
  const reqRole = params.requester?.role || 'CASHIER';
  const appId = params.approver?.id || reqId;
  const appName = params.approver?.name || reqName;
  const appRole = params.approver?.role || reqRole;
  return {
    requestedById: reqId,
    requestedByName: reqName,
    requestedByRole: reqRole,
    approvedById: appId,
    approvedByName: appName,
    approvedByRole: appRole,
    overrideType: params.overrideType,
  };
}

/**
 * Checks whether an authenticated Accountant session is attempting a mutating action.
 * Accountants have strict read-only access to financial reports, accounting journals, and exports.
 */
export function isAccountantReadOnlyBlocked(role: UserRole | undefined, method: string, path: string): boolean {
  if (role !== 'ACCOUNTANT') return false;
  const upper = method.toUpperCase();
  if (upper === 'GET' || upper === 'HEAD' || upper === 'OPTIONS') return false;
  // Allow locking/logging out own session
  if (path === '/api/v1/auth/lock' || path === '/api/v1/auth/logout') return false;
  return true;
}

/**
 * Checks whether a 15-minute Super Admin Support View impersonation session is attempting a write.
 */
export function isSupportReadOnlyBlocked(isSupportReadOnly: boolean | undefined, method: string, path: string): boolean {
  if (!isSupportReadOnly) return false;
  const upper = method.toUpperCase();
  if (upper === 'GET' || upper === 'HEAD' || upper === 'OPTIONS') return false;
  if (path === '/api/v1/auth/lock' || path === '/api/v1/auth/logout') return false;
  return true;
}

/**
 * RBAC 2026-12-20 — mobile discount approval policy.
 *
 * The mobile app (header `X-ZillBill-Client: mobile`) may only apply a bill
 * discount that a Supervisor / Manager / GM / Owner approved with their PIN,
 * inside that approver's limit (percent AND amount both apply). Web requests
 * carry no mobile header and keep the pre-existing discount behaviour —
 * this policy is never consulted for them.
 */
export const MOBILE_CLIENT_HEADER = 'x-zillbill-client';

export function isMobileClientHeader(value: unknown): boolean {
  return typeof value === 'string' && value.trim().toLowerCase() === 'mobile';
}

/** Roles whose PIN may approve a mobile discount (or a supervisor void). */
export const APPROVER_ROLES: UserRole[] = ['SUPERVISOR', 'MANAGER', 'GM', 'OWNER', 'PLATFORM_ADMIN'];

export interface DiscountApprovalLimit {
  maxPercentBps: number;
  maxPaisa: number;
}

/** `null` limit = unlimited (Owner / Platform Admin). */
export const DISCOUNT_APPROVAL_LIMITS: Partial<Record<UserRole, DiscountApprovalLimit | null>> = {
  SUPERVISOR: { maxPercentBps: 500, maxPaisa: 500_00 },
  MANAGER: { maxPercentBps: 1000, maxPaisa: 2000_00 },
  GM: { maxPercentBps: 2000, maxPaisa: 5000_00 },
  OWNER: null,
  PLATFORM_ADMIN: null,
};

/**
 * Owner-set limits (2026-12-20): the owner changes Supervisor/Manager/GM
 * percent + amount caps from the mobile app Admin settings. Stored values
 * are sanitised on every read so a malformed record can never widen or
 * break approvals; anything missing/invalid falls back to the defaults
 * above. Owner approval stays unlimited and is never stored.
 */
export const DISCOUNT_LIMIT_ROLES = ['SUPERVISOR', 'MANAGER', 'GM'] as const;
export type DiscountLimitRole = (typeof DISCOUNT_LIMIT_ROLES)[number];

function sanitiseLimit(value: unknown, fallback: DiscountApprovalLimit): DiscountApprovalLimit {
  const v = (value || {}) as { maxPercentBps?: unknown; maxPaisa?: unknown };
  const bps = Number(v.maxPercentBps);
  const paisa = Number(v.maxPaisa);
  return {
    maxPercentBps: Number.isFinite(bps) && bps >= 0 && bps <= 10000 ? Math.round(bps) : fallback.maxPercentBps,
    maxPaisa: Number.isFinite(paisa) && paisa >= 0 ? Math.round(paisa) : fallback.maxPaisa,
  };
}

/** Approval workflow cap defaults (0 = unlimited for manager caps). */
export const APPROVAL_CAP_DEFAULTS = {
  voidSupervisorPaisa: 500_00,
  voidManagerPaisa: 0,
  refundManagerPaisa: 0,
  paidOutManagerPaisa: 0,
  shiftVarianceThresholdPaisa: 500_00,
  voidGmPaisa: 0,
  refundGmPaisa: 0,
  khataOverrideManagerPaisa: 0,
  khataOverrideGmPaisa: 0,
  wastageManagerPaisa: 0,
  wastageGmPaisa: 0,
  stockCountManagerPaisa: 0,
  stockCountGmPaisa: 0,
  noSaleManagerPerShift: 0,
  noSaleGmPerShift: 0,
  xReportManagerPaisa: 0,
  xReportGmPaisa: 0,
} as const;

function sanitiseCap(value: unknown, fallback: number): number {
  const n = Number(value);
  return value !== undefined && value !== null && Number.isFinite(n) && n >= 0 ? Math.round(n) : fallback;
}

export function resolveDiscountApprovalLimits(
  stored?: DiscountApprovalLimitsSettings | null
): DiscountApprovalLimitsSettings {
  return {
    SUPERVISOR: sanitiseLimit(stored?.SUPERVISOR, DISCOUNT_APPROVAL_LIMITS.SUPERVISOR as DiscountApprovalLimit),
    MANAGER: sanitiseLimit(stored?.MANAGER, DISCOUNT_APPROVAL_LIMITS.MANAGER as DiscountApprovalLimit),
    GM: sanitiseLimit(stored?.GM, DISCOUNT_APPROVAL_LIMITS.GM as DiscountApprovalLimit),
    voidSupervisorPaisa: sanitiseCap(stored?.voidSupervisorPaisa, APPROVAL_CAP_DEFAULTS.voidSupervisorPaisa),
    voidManagerPaisa: sanitiseCap(stored?.voidManagerPaisa, APPROVAL_CAP_DEFAULTS.voidManagerPaisa),
    refundManagerPaisa: sanitiseCap(stored?.refundManagerPaisa, APPROVAL_CAP_DEFAULTS.refundManagerPaisa),
    paidOutManagerPaisa: sanitiseCap(stored?.paidOutManagerPaisa, APPROVAL_CAP_DEFAULTS.paidOutManagerPaisa),
    shiftVarianceThresholdPaisa: sanitiseCap(
      stored?.shiftVarianceThresholdPaisa,
      APPROVAL_CAP_DEFAULTS.shiftVarianceThresholdPaisa
    ),
    voidGmPaisa: sanitiseCap(stored?.voidGmPaisa, APPROVAL_CAP_DEFAULTS.voidGmPaisa),
    refundGmPaisa: sanitiseCap(stored?.refundGmPaisa, APPROVAL_CAP_DEFAULTS.refundGmPaisa),
    khataOverrideManagerPaisa: sanitiseCap(stored?.khataOverrideManagerPaisa, APPROVAL_CAP_DEFAULTS.khataOverrideManagerPaisa),
    khataOverrideGmPaisa: sanitiseCap(stored?.khataOverrideGmPaisa, APPROVAL_CAP_DEFAULTS.khataOverrideGmPaisa),
    wastageManagerPaisa: sanitiseCap(stored?.wastageManagerPaisa, APPROVAL_CAP_DEFAULTS.wastageManagerPaisa),
    wastageGmPaisa: sanitiseCap(stored?.wastageGmPaisa, APPROVAL_CAP_DEFAULTS.wastageGmPaisa),
    stockCountManagerPaisa: sanitiseCap(stored?.stockCountManagerPaisa, APPROVAL_CAP_DEFAULTS.stockCountManagerPaisa),
    stockCountGmPaisa: sanitiseCap(stored?.stockCountGmPaisa, APPROVAL_CAP_DEFAULTS.stockCountGmPaisa),
    noSaleManagerPerShift: sanitiseCap(stored?.noSaleManagerPerShift, APPROVAL_CAP_DEFAULTS.noSaleManagerPerShift),
    noSaleGmPerShift: sanitiseCap(stored?.noSaleGmPerShift, APPROVAL_CAP_DEFAULTS.noSaleGmPerShift),
    xReportManagerPaisa: sanitiseCap(stored?.xReportManagerPaisa, APPROVAL_CAP_DEFAULTS.xReportManagerPaisa),
    xReportGmPaisa: sanitiseCap(stored?.xReportGmPaisa, APPROVAL_CAP_DEFAULTS.xReportGmPaisa),
    updatedAt: stored?.updatedAt,
    updatedByName: stored?.updatedByName,
    updatedByRole: stored?.updatedByRole,
  };
}

export type DiscountLimitsValidation =
  | { ok: true; limits: DiscountApprovalLimitsSettings }
  | { ok: false; error: string; message: string };

/** Validates an owner-submitted limits payload (percent 0–100, amount >= 0). */
export function validateDiscountApprovalLimitsInput(body: unknown): DiscountLimitsValidation {
  const input = (body || {}) as Record<string, { maxPercentBps?: unknown; maxPaisa?: unknown } | undefined>;
  const limits = {} as DiscountApprovalLimitsSettings;
  for (const role of DISCOUNT_LIMIT_ROLES) {
    const entry = input[role];
    if (!entry || typeof entry !== 'object') {
      return { ok: false, error: 'DISCOUNT_LIMITS_INVALID', message: `Limits for ${role} are required.` };
    }
    const bps = Number(entry.maxPercentBps);
    const paisa = Number(entry.maxPaisa);
    if (!Number.isFinite(bps) || bps < 0 || bps > 10000) {
      return { ok: false, error: 'DISCOUNT_LIMITS_INVALID', message: `${role} percent must be between 0 and 100.` };
    }
    if (!Number.isFinite(paisa) || paisa < 0) {
      return { ok: false, error: 'DISCOUNT_LIMITS_INVALID', message: `${role} amount limit must be zero or more.` };
    }
    limits[role] = { maxPercentBps: Math.round(bps), maxPaisa: Math.round(paisa) };
  }
  // Approval workflow caps are optional in the payload (older app builds);
  // when present they must be zero or more (0 = unlimited for manager caps).
  const capInput = input as unknown as Record<string, unknown>;
  for (const key of Object.keys(APPROVAL_CAP_DEFAULTS) as Array<keyof typeof APPROVAL_CAP_DEFAULTS>) {
    if (capInput[key] === undefined) {
      limits[key] = APPROVAL_CAP_DEFAULTS[key];
      continue;
    }
    const cap = Number(capInput[key]);
    if (!Number.isFinite(cap) || cap < 0) {
      return { ok: false, error: 'DISCOUNT_LIMITS_INVALID', message: `${key} must be zero or more.` };
    }
    limits[key] = Math.round(cap);
  }
  return { ok: true, limits };
}

export type DiscountApprovalEvaluation =
  | { ok: true; discountPercentBps: number; discountPaisa: number }
  | { ok: false; status: number; error: string; message: string };

/**
 * Resolves the requested discount to a concrete percent + amount and checks
 * it against the approver role's limit. Amount is `discountPaisa` when the
 * app sends it, otherwise subtotal * bps / 10000; percent is derived from
 * the amount when only the amount is sent.
 */
export function evaluateDiscountApproval(params: {
  approverRole: UserRole;
  discountPercentBps?: number;
  discountPaisa?: number;
  billSubtotalPaisa?: number;
  /** Owner-set limits; defaults apply when not supplied. */
  limits?: DiscountApprovalLimitsSettings | null;
}): DiscountApprovalEvaluation {
  const subtotal = Math.round(Number(params.billSubtotalPaisa) || 0);
  let bps = Math.round(Number(params.discountPercentBps) || 0);
  let paisa = Math.round(Number(params.discountPaisa) || 0);
  if (bps < 0 || paisa < 0 || bps > 10000 || (bps <= 0 && paisa <= 0)) {
    return { ok: false, status: 400, error: 'DISCOUNT_INVALID', message: 'A positive discount percent or amount is required.' };
  }
  if (subtotal <= 0) {
    return { ok: false, status: 400, error: 'DISCOUNT_INVALID', message: 'Bill subtotal is required to approve a discount.' };
  }
  if (paisa <= 0) paisa = Math.round((subtotal * bps) / 10000);
  if (bps <= 0) bps = Math.round((paisa / subtotal) * 10000);
  if (paisa <= 0) {
    return { ok: false, status: 400, error: 'DISCOUNT_INVALID', message: 'Discount amount resolves to zero.' };
  }
  const resolved = params.limits ? resolveDiscountApprovalLimits(params.limits) : null;
  const limit =
    resolved && (DISCOUNT_LIMIT_ROLES as readonly string[]).includes(params.approverRole)
      ? resolved[params.approverRole as DiscountLimitRole]
      : DISCOUNT_APPROVAL_LIMITS[params.approverRole];
  if (limit === undefined) {
    return { ok: false, status: 403, error: 'APPROVER_PIN_INVALID', message: 'This PIN cannot approve discounts.' };
  }
  if (limit !== null && (bps > limit.maxPercentBps || paisa > limit.maxPaisa)) {
    return {
      ok: false,
      status: 403,
      error: 'DISCOUNT_APPROVAL_LIMIT',
      message: `${params.approverRole} can approve up to ${limit.maxPercentBps / 100}% and Rs ${limit.maxPaisa / 100}. This discount needs a higher approver.`,
    };
  }
  return { ok: true, discountPercentBps: bps, discountPaisa: paisa };
}

/**
 * Supervisor sent-KOT void ceiling (RBAC 2026-12-20): a Supervisor PIN may
 * approve voiding an open (HELD/FIRED) order up to Rs 500. Manager/GM/Owner
 * void approval keeps its pre-existing behaviour (no new cap — web flow
 * must not change).
 */
export const SUPERVISOR_VOID_LIMIT_PAISA = 500_00;
