import crypto from 'crypto';
import { DurableTenantStore } from './durable-module-store.ts';
import type { RektrsDatabase } from '../seed.ts';

export interface TenantAuthPolicy {
  pinLoginEnabled: boolean;
  passwordLoginEnabled: boolean;
  requireBranchOnLogin: boolean;
  productionStrictNoSandbox: boolean;
  updatedAt: string;
}

export interface StaffPasswordCredential {
  staffId: string;
  username: string; // lowercase normalized
  passwordHash: string; // salt:scryptHex
  updatedAt: string;
}

interface TenantAuthPolicyState {
  policy: TenantAuthPolicy;
  credentials: Map<string, StaffPasswordCredential>; // keyed by staffId
}

interface PersistedAuthPolicyRecord {
  policy: TenantAuthPolicy;
  credentials: Record<string, StaffPasswordCredential>;
}
export const durableAuthPolicyStore = new DurableTenantStore<PersistedAuthPolicyRecord>('tenant_auth_policy');
const tenantAuthStates = new Map<string, TenantAuthPolicyState>();

export function persistTenantAuthState(tenantId: string, state: TenantAuthPolicyState): void {
  durableAuthPolicyStore.set(tenantId, {
    policy: state.policy,
    credentials: Object.fromEntries(state.credentials.entries()),
  });
}

export function clearTenantAuthMemoryCache(): void {
  tenantAuthStates.clear();
  durableAuthPolicyStore.clearMemoryCacheOnly();
}

export function hashStaffPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyStaffPassword(password: string, storedHash: string): boolean {
  const parts = String(storedHash || '').split(':');
  if (parts.length !== 2) return false;
  const [salt, hex] = parts;
  if (!salt || !hex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function getTenantAuthPolicyState(tenantId: string): TenantAuthPolicyState {
  const existing = tenantAuthStates.get(tenantId);
  if (existing) return existing;

  const persisted = durableAuthPolicyStore.get(tenantId);
  if (persisted) {
    const hydrated: TenantAuthPolicyState = {
      policy: persisted.policy,
      credentials: new Map(Object.entries(persisted.credentials || {})),
    };
    tenantAuthStates.set(tenantId, hydrated);
    return hydrated;
  }

  const isProd = process.env.NODE_ENV === 'production';
  const fresh: TenantAuthPolicyState = {
    policy: {
      pinLoginEnabled: true,
      passwordLoginEnabled: true,
      requireBranchOnLogin: true,
      productionStrictNoSandbox: isProd,
      updatedAt: new Date().toISOString(),
    },
    credentials: new Map(),
  };
  tenantAuthStates.set(tenantId, fresh);
  return fresh;
}

export function updateTenantAuthPolicy(
  tenantId: string,
  patch: Partial<{
    pinLoginEnabled: boolean;
    passwordLoginEnabled: boolean;
    requireBranchOnLogin: boolean;
    productionStrictNoSandbox: boolean;
  }>
): { ok: true; policy: TenantAuthPolicy } | { ok: false; status: number; code: string; error: string } {
  const state = getTenantAuthPolicyState(tenantId);
  const nextPin =
    typeof patch.pinLoginEnabled === 'boolean' ? patch.pinLoginEnabled : state.policy.pinLoginEnabled;
  const nextPassword =
    typeof patch.passwordLoginEnabled === 'boolean'
      ? patch.passwordLoginEnabled
      : state.policy.passwordLoginEnabled;

  if (!nextPin && !nextPassword) {
    return {
      ok: false,
      status: 400,
      code: 'AT_LEAST_ONE_AUTH_METHOD_REQUIRED',
      error: 'At least one login method (PIN or Username & Password) must remain enabled.',
    };
  }

  state.policy = {
    pinLoginEnabled: nextPin,
    passwordLoginEnabled: nextPassword,
    requireBranchOnLogin:
      typeof patch.requireBranchOnLogin === 'boolean'
        ? patch.requireBranchOnLogin
        : state.policy.requireBranchOnLogin,
    productionStrictNoSandbox:
      typeof patch.productionStrictNoSandbox === 'boolean'
        ? patch.productionStrictNoSandbox
        : state.policy.productionStrictNoSandbox,
    updatedAt: new Date().toISOString(),
  };

  persistTenantAuthState(tenantId, state);
  return { ok: true, policy: state.policy };
}

export function setStaffPasswordCredential(
  tenantId: string,
  db: RektrsDatabase,
  staffId: string,
  payload: { username?: string; password?: string }
): { ok: true; staffId: string; username: string } | { ok: false; status: number; code: string; error: string } {
  const member = db.staff.find((s) => s.id === staffId);
  if (!member) {
    return { ok: false, status: 404, code: 'STAFF_NOT_FOUND', error: 'Staff member not found.' };
  }
  const username = String(payload.username || '').trim().toLowerCase();
  const password = String(payload.password || '');

  if (username.length < 3 || !/^[a-z0-9._-]+$/.test(username)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_USERNAME',
      error: 'Username must be at least 3 characters (letters, numbers, dot, underscore, hyphen).',
    };
  }
  if (password.length < 6) {
    return {
      ok: false,
      status: 400,
      code: 'WEAK_PASSWORD',
      error: 'Password must be at least 6 characters.',
    };
  }

  const state = getTenantAuthPolicyState(tenantId);
  for (const [otherId, cred] of state.credentials.entries()) {
    if (otherId !== staffId && cred.username === username) {
      return {
        ok: false,
        status: 409,
        code: 'USERNAME_TAKEN',
        error: `Username "${username}" is already assigned to another staff member.`,
      };
    }
  }

  state.credentials.set(staffId, {
    staffId,
    username,
    passwordHash: hashStaffPassword(password),
    updatedAt: new Date().toISOString(),
  });
  persistTenantAuthState(tenantId, state);

  return { ok: true, staffId, username };
}

export function findStaffByPasswordLogin(
  tenantId: string,
  db: RektrsDatabase,
  username: string,
  password: string
) {
  const state = getTenantAuthPolicyState(tenantId);
  const cleanUser = String(username || '').trim().toLowerCase();
  if (!cleanUser || !password) return null;

  for (const cred of state.credentials.values()) {
    if (cred.username === cleanUser && verifyStaffPassword(password, cred.passwordHash)) {
      const member = db.staff.find((s) => s.id === cred.staffId && s.status !== 'DISABLED');
      if (member) return member;
    }
  }
  return null;
}

export function listStaffUsernames(tenantId: string): Record<string, string> {
  const state = getTenantAuthPolicyState(tenantId);
  const map: Record<string, string> = {};
  for (const [staffId, cred] of state.credentials.entries()) {
    map[staffId] = cred.username;
  }
  return map;
}
