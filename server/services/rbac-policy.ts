import type { UserRole } from '../../src/types/rektrs.ts';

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
    kitchen: ['KITCHEN'],
    waiter: ['WAITER', 'CASHIER'],
    pos: ['CASHIER'],
    pay: ['CASHIER'],
    rider: ['WAITER', 'CASHIER'],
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
