import { AsyncLocalStorage } from 'async_hooks';
import type { RektrsDatabase } from './seed.ts';
import type { UserRole } from '../src/types/rektrs.ts';

export interface ScopedSessionUser {
  id: string;
  name: string;
  role: UserRole;
  authMode?: 'PIN' | 'OIDC' | 'FIREBASE' | 'FIREBASE_GOOGLE' | 'SUPPORT_VIEW';
  email?: string;
  tenantId?: string;
  branchId?: string;
  franchiseId?: string;
  allowedBranchIds?: string[];
  branchSessionVersion?: number;
}

export interface RequestScope {
  requestId: string;
  tenantId: string;
  db: RektrsDatabase;
  user: ScopedSessionUser | null;
  clientId?: string;
  action: string;
  isSandbox: boolean;
}

export const requestScopeStorage = new AsyncLocalStorage<RequestScope>();

/**
 * Per-tenant async mutex so concurrent financial writes within the same branch
 * execute sequentially without interleaving mutations.
 */
const tenantLocks = new Map<string, Promise<void>>();

export async function withTenantLock<T>(tenantId: string, fn: () => Promise<T>): Promise<T> {
  const prev = tenantLocks.get(tenantId) || Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => next);
  tenantLocks.set(tenantId, chained);

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (tenantLocks.get(tenantId) === chained) {
      tenantLocks.delete(tenantId);
    }
  }
}

export function getRequestScope(): RequestScope {
  const scope = requestScopeStorage.getStore();
  if (!scope) {
    throw new Error('Request scope accessed outside an active HTTP request context.');
  }
  return scope;
}

export function getRequestScopeOrNull(): RequestScope | null {
  return requestScopeStorage.getStore() ?? null;
}

export function setScopedUser(user: ScopedSessionUser | null): void {
  const scope = requestScopeStorage.getStore();
  if (scope) {
    scope.user = user;
  }
}

export function replaceScopedDb(nextDb: RektrsDatabase, nextTenantId?: string, nextIsSandbox?: boolean): void {
  const scope = requestScopeStorage.getStore();
  if (scope) {
    scope.db = nextDb;
    if (nextTenantId) scope.tenantId = nextTenantId;
    if (typeof nextIsSandbox === 'boolean') scope.isSandbox = nextIsSandbox;
  }
}

/**
 * Transparent request-scoped Proxy backed by AsyncLocalStorage.
 * Guarantees two concurrent requests for different branches can NEVER read or write
 * each other's in-memory database state.
 */
export function createScopedDbProxy(fallbackDb: RektrsDatabase): RektrsDatabase {
  return new Proxy({} as RektrsDatabase, {
    get(_target, prop) {
      const target = requestScopeStorage.getStore()?.db ?? fallbackDb;
      return Reflect.get(target, prop, target);
    },
    set(_target, prop, value) {
      const target = requestScopeStorage.getStore()?.db ?? fallbackDb;
      return Reflect.set(target, prop, value, target);
    },
    has(_target, prop) {
      const target = requestScopeStorage.getStore()?.db ?? fallbackDb;
      return Reflect.has(target, prop);
    },
    ownKeys() {
      const target = requestScopeStorage.getStore()?.db ?? fallbackDb;
      return Reflect.ownKeys(target);
    },
    getOwnPropertyDescriptor(_target, prop) {
      const target = requestScopeStorage.getStore()?.db ?? fallbackDb;
      return Reflect.getOwnPropertyDescriptor(target, prop);
    },
  });
}
