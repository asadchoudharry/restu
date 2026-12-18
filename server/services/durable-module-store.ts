import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { isSqlConfigured, sqlDb } from '../../src/db/index.ts';

export class ModuleStateConflictError extends Error {
  public readonly code = 'MODULE_STATE_CONFLICT';
  constructor(tenantId: string, moduleKey: string, expectedVersion: number) {
    super(`Optimistic concurrency conflict on ${moduleKey} for tenant ${tenantId} (expected version ${expectedVersion}).`);
    this.name = 'ModuleStateConflictError';
  }
}

interface StoredRecord<T> {
  version: number;
  schemaVersion?: number;
  data: T;
  updatedAt: string;
}

export interface DurablePersistFailure {
  tenantId: string;
  moduleKey: string;
  error: string;
  failedAt: string;
  attempts: number;
}

const RAW_TARGET = Symbol('durable_raw_target');

function unwrapRaw<T>(value: T): T {
  if (value && typeof value === 'object' && RAW_TARGET in (value as Record<PropertyKey, unknown>)) {
    return (value as Record<PropertyKey, unknown>)[RAW_TARGET] as T;
  }
  return value;
}

function isTrackableObject(value: unknown): value is Record<PropertyKey, unknown> {
  if (!value || typeof value !== 'object') return false;
  if (value instanceof Date || value instanceof RegExp || value instanceof Map || value instanceof Set) return false;
  if (Buffer.isBuffer(value) || ArrayBuffer.isView(value)) return false;
  return true;
}

function createTrackedProxy<T>(root: T, onMutate: () => void): T {
  if (!isTrackableObject(root)) return root;
  const proxyCache = new WeakMap<object, object>();

  const wrap = <V>(target: V): V => {
    if (!isTrackableObject(target)) return target;
    const raw = unwrapRaw(target);
    const existing = proxyCache.get(raw as object);
    if (existing) return existing as V;

    const proxy = new Proxy(raw as Record<PropertyKey, unknown>, {
      get(obj, prop, receiver) {
        if (prop === RAW_TARGET) return obj;
        const val = Reflect.get(obj, prop, receiver);
        if (typeof val === 'function') {
          return val;
        }
        return isTrackableObject(val) ? wrap(val) : val;
      },
      set(obj, prop, value, receiver) {
        const cleanVal = unwrapRaw(value);
        // Same-value assignment (catalog reconcile on every read) is not a
        // mutation — persisting it caused version churn + concurrency
        // conflicts on every poll (feature_modules version >10000).
        if (Object.is(Reflect.get(obj, prop, receiver), cleanVal)) return true;
        const ok = Reflect.set(obj, prop, cleanVal, receiver);
        if (ok) onMutate();
        return ok;
      },
      deleteProperty(obj, prop) {
        const ok = Reflect.deleteProperty(obj, prop);
        if (ok) onMutate();
        return ok;
      },
    });

    proxyCache.set(raw as object, proxy);
    return proxy as unknown as V;
  };

  return wrap(root);
}

function getLocalModuleDir(): string {
  const explicit = process.env.REKTRS_LOCAL_DATA_DIR;
  const isTest = Boolean(process.env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT || process.env.VITEST);
  const base = explicit
    ? explicit
    : isTest
      ? path.join(os.tmpdir(), 'rektrs-durable-modules', `test-${process.pid}`)
      : path.join(os.tmpdir(), 'rektrs-durable-modules');
  fs.mkdirSync(base, { recursive: true });
  return base;
}

function localFilePath(tenantId: string, moduleKey: string): string {
  const safeTenant = tenantId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeMod = moduleKey.replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(getLocalModuleDir(), `${safeTenant}__${safeMod}.json`);
}

function readLocalSync<T>(tenantId: string, moduleKey: string): StoredRecord<T> | null {
  const fp = localFilePath(tenantId, moduleKey);
  if (!fs.existsSync(fp)) return null;
  try {
    return JSON.parse(fs.readFileSync(fp, 'utf8')) as StoredRecord<T>;
  } catch {
    return null;
  }
}

function writeLocalSync<T>(tenantId: string, moduleKey: string, data: T, expectedVersion?: number): number {
  const fp = localFilePath(tenantId, moduleKey);
  const existing = readLocalSync<T>(tenantId, moduleKey);
  if (expectedVersion !== undefined && existing && existing.version !== expectedVersion) {
    throw new ModuleStateConflictError(tenantId, moduleKey, expectedVersion);
  }
  const nextVersion = existing ? existing.version + 1 : 1;
  const record: StoredRecord<T> = {
    version: nextVersion,
    schemaVersion: 1,
    data: unwrapRaw(data),
    updatedAt: new Date().toISOString(),
  };
  const tmp = `${fp}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}`;
  fs.writeFileSync(tmp, JSON.stringify(record), 'utf8');
  fs.renameSync(tmp, fp);
  return nextVersion;
}

function deleteLocalSync(tenantId: string, moduleKey: string): void {
  const fp = localFilePath(tenantId, moduleKey);
  if (fs.existsSync(fp)) {
    try {
      fs.unlinkSync(fp);
    } catch {
      // ignore race
    }
  }
}

export async function loadDurableModuleState<T>(
  tenantId: string,
  moduleKey: string
): Promise<{ version: number; data: T } | null> {
  if (!isSqlConfigured()) {
    const rec = readLocalSync<T>(tenantId, moduleKey);
    return rec ? { version: rec.version, data: rec.data } : null;
  }
  return sqlDb.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`);
    await tx.execute(sql`SELECT set_config('app.bypass_tenant_rls', '', true)`);
    const result = await tx.execute(
      sql`SELECT version, state_json FROM tenant_module_states WHERE tenant_id = ${tenantId} AND module_key = ${moduleKey} LIMIT 1`
    );
    const rows = (result as unknown as { rows?: Array<{ version: number; state_json: T }> }).rows || [];
    if (rows.length === 0) return null;
    return { version: Number(rows[0].version), data: rows[0].state_json };
  });
}

export async function saveDurableModuleState<T>(
  tenantId: string,
  moduleKey: string,
  data: T,
  expectedVersion?: number
): Promise<{ version: number }> {
  const cleanData = unwrapRaw(data);
  if (!isSqlConfigured()) {
    const version = writeLocalSync(tenantId, moduleKey, cleanData, expectedVersion);
    return { version };
  }
  const result = await sqlDb.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`);
    await tx.execute(sql`SELECT set_config('app.bypass_tenant_rls', '', true)`);
    const jsonPayload = JSON.stringify(cleanData);
    if (expectedVersion !== undefined) {
      const updated = await tx.execute(
        sql`UPDATE tenant_module_states
            SET version = version + 1, state_json = ${jsonPayload}::jsonb, updated_at = NOW()
            WHERE tenant_id = ${tenantId} AND module_key = ${moduleKey} AND version = ${expectedVersion}
            RETURNING version`
      );
      const rows = (updated as unknown as { rows?: Array<{ version: number }> }).rows || [];
      if (rows.length === 0) {
        throw new ModuleStateConflictError(tenantId, moduleKey, expectedVersion);
      }
      return { version: Number(rows[0].version) };
    }
    const upserted = await tx.execute(
      sql`INSERT INTO tenant_module_states (tenant_id, module_key, version, state_json, updated_at)
          VALUES (${tenantId}, ${moduleKey}, 1, ${jsonPayload}::jsonb, NOW())
          ON CONFLICT (tenant_id, module_key)
          DO UPDATE SET version = tenant_module_states.version + 1, state_json = EXCLUDED.state_json, updated_at = NOW()
          RETURNING version`
    );
    const rows = (upserted as unknown as { rows?: Array<{ version: number }> }).rows || [];
    return { version: Number(rows[0]?.version ?? 1) };
  });
  // SQL write-through (flag-gated per phase; JSONB above stays governing).
  // Dynamic import avoids store -> engine -> store cycles. Never throws.
  try {
    const { dispatchSqlWriteThrough } = await import('./sql-write-through.ts');
    await dispatchSqlWriteThrough(tenantId, moduleKey, cleanData);
  } catch (err) {
    console.error(`[DurableTenantStore:${moduleKey}] write-through dispatch failed for ${tenantId}:`, err);
  }
  return result;
}

export async function deleteDurableModuleState(tenantId: string, moduleKey: string): Promise<void> {
  if (!isSqlConfigured()) {
    deleteLocalSync(tenantId, moduleKey);
    return;
  }
  await sqlDb.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`);
    await tx.execute(sql`SELECT set_config('app.bypass_tenant_rls', '', true)`);
    await tx.execute(
      sql`DELETE FROM tenant_module_states WHERE tenant_id = ${tenantId} AND module_key = ${moduleKey}`
    );
  });
}

// Global registry of all DurableTenantStore instances for observability, restart simulation, and hydration
const DURABLE_STORE_REGISTRY = new Map<string, DurableTenantStore<unknown>>();

export function listRegisteredDurableModules(): string[] {
  return Array.from(DURABLE_STORE_REGISTRY.keys()).sort();
}

export function getDurableStoreMetrics(): Array<{ moduleKey: string; cacheSize: number; maxEntries: number }> {
  return Array.from(DURABLE_STORE_REGISTRY.values()).map((store) => ({
    moduleKey: store.moduleName,
    cacheSize: store.cacheSize,
    maxEntries: store.capacity,
  }));
}

export function clearAllDurableStoreMemoryCaches(): void {
  for (const store of DURABLE_STORE_REGISTRY.values()) {
    store.clearMemoryCacheOnly();
  }
}

export async function hydrateTenantAcrossAllModules(tenantId: string): Promise<number> {
  let hydratedCount = 0;
  for (const store of DURABLE_STORE_REGISTRY.values()) {
    const data = await store.hydrate(tenantId);
    if (data !== undefined) hydratedCount++;
  }
  return hydratedCount;
}

export async function flushAllDurableStores(): Promise<void> {
  await Promise.all(Array.from(DURABLE_STORE_REGISTRY.values()).map((s) => s.flush()));
}

/**
 * Bounded LRU + Auto-Persisting Durable Tenant-Scoped Store.
 * Drop-in Map<string, T> replacement that:
 *  - Hydrates transparently from durable storage on cold read (survives process restarts)
 *  - Tracks deep in-place mutations via Proxy and persists them automatically
 *  - Enforces bounded LRU RAM eviction to prevent unbounded heap growth
 *  - Persists to PostgreSQL tenant_module_states with FORCE ROW LEVEL SECURITY when DATABASE_URL is configured
 */
export class DurableTenantStore<T> {
  private readonly cache = new Map<string, T>();
  private readonly versions = new Map<string, number>();
  private readonly pendingSqlWrites = new Map<string, Promise<void>>();
  private readonly dirtySqlKeys = new Set<string>();
  private readonly hydratedTenants = new Set<string>();
  private readonly retryQueue = new Map<string, DurablePersistFailure>();
  private readonly maxEntries: number;
  private readonly moduleKey: string;
  private readonly schemaVersion: number;

  constructor(moduleKey: string, maxEntries = 500, schemaVersion = 1) {
    this.moduleKey = moduleKey;
    this.maxEntries = maxEntries;
    this.schemaVersion = schemaVersion;
    DURABLE_STORE_REGISTRY.set(moduleKey, this as unknown as DurableTenantStore<unknown>);
  }

  getVersion(tenantId: string): number {
    return this.versions.get(tenantId) ?? 0;
  }

  getSchemaVersion(): number {
    return this.schemaVersion;
  }

  getFailedWrites(): DurablePersistFailure[] {
    return Array.from(this.retryQueue.values());
  }

  /**
   * Phase 0 Durability & CAS: Awaits durable commit with optional optimistic concurrency version check.
   * Throws ModuleStateConflictError on CAS mismatch instead of silent lost-update overwrite.
   */
  async setAndAwait(tenantId: string, value: T, expectedVersion?: number): Promise<{ version: number; schemaVersion: number }> {
    const raw = unwrapRaw(value);
    const { version } = await saveDurableModuleState(tenantId, this.moduleKey, raw, expectedVersion);
    this.putCache(tenantId, raw);
    this.versions.set(tenantId, version);
    this.retryQueue.delete(tenantId);
    return { version, schemaVersion: this.schemaVersion };
  }

  async retryFailedWrites(): Promise<{ retried: number; succeeded: number; remaining: number }> {
    let retried = 0;
    let succeeded = 0;
    for (const [tenantId, fail] of Array.from(this.retryQueue.entries())) {
      const latest = this.cache.get(tenantId);
      if (!latest) {
        this.retryQueue.delete(tenantId);
        continue;
      }
      retried++;
      try {
        const { version } = await saveDurableModuleState(tenantId, this.moduleKey, latest);
        this.versions.set(tenantId, version);
        this.retryQueue.delete(tenantId);
        succeeded++;
      } catch (err) {
        this.retryQueue.set(tenantId, {
          ...fail,
          attempts: fail.attempts + 1,
          error: err instanceof Error ? err.message : String(err),
          failedAt: new Date().toISOString(),
        });
      }
    }
    return { retried, succeeded, remaining: this.retryQueue.size };
  }

  get moduleName(): string {
    return this.moduleKey;
  }

  get capacity(): number {
    return this.maxEntries;
  }

  get size(): number {
    return this.cache.size;
  }

  get cacheSize(): number {
    return this.cache.size;
  }

  has(tenantId: string): boolean {
    if (this.cache.has(tenantId)) return true;
    if (!isSqlConfigured()) {
      const rec = readLocalSync<T>(tenantId, this.moduleKey);
      if (rec) {
        this.putCache(tenantId, rec.data);
        return true;
      }
    }
    return false;
  }

  get(tenantId: string): T | undefined {
    const cached = this.cache.get(tenantId);
    if (cached !== undefined) {
      // LRU refresh
      this.cache.delete(tenantId);
      this.cache.set(tenantId, cached);
      return this.wrapForTenant(tenantId, cached);
    }
    // Cold read: hydrate synchronously from local durable store when SQL is not configured
    if (!isSqlConfigured()) {
      const rec = readLocalSync<T>(tenantId, this.moduleKey);
      if (rec) {
        this.putCache(tenantId, rec.data);
        this.versions.set(tenantId, rec.version);
        return this.wrapForTenant(tenantId, rec.data);
      }
    }
    return undefined;
  }

  set(tenantId: string, value: T): this {
    const raw = unwrapRaw(value);
    this.putCache(tenantId, raw);
    this.persistNow(tenantId, raw);
    return this;
  }

  delete(tenantId: string): boolean {
    const existed = this.cache.delete(tenantId);
    if (!isSqlConfigured()) {
      deleteLocalSync(tenantId, this.moduleKey);
    } else {
      const p = deleteDurableModuleState(tenantId, this.moduleKey).catch((err) => {
        console.error(`[DurableTenantStore:${this.moduleKey}] Async SQL delete failed for ${tenantId}:`, err);
      });
      this.pendingSqlWrites.set(tenantId, p);
    }
    return existed;
  }

  clear(): void {
    const keys = Array.from(this.cache.keys());
    this.cache.clear();
    for (const k of keys) {
      if (!isSqlConfigured()) {
        deleteLocalSync(k, this.moduleKey);
      } else {
        void deleteDurableModuleState(k, this.moduleKey).catch(() => {});
      }
    }
  }

  /** Clears only the in-process RAM cache (used to simulate process restarts in tests). */
  clearMemoryCacheOnly(): void {
    this.cache.clear();
    this.hydratedTenants.clear();
  }

  isHydrated(tenantId: string): boolean {
    return this.hydratedTenants.has(tenantId);
  }

  /** Explicitly hydrates a tenant's module state from PostgreSQL (or local durable store). */
  async hydrate(tenantId: string): Promise<T | undefined> {
    if (this.cache.has(tenantId)) {
      this.hydratedTenants.add(tenantId);
      return this.wrapForTenant(tenantId, this.cache.get(tenantId)!);
    }
    const loaded = await loadDurableModuleState<T>(tenantId, this.moduleKey);
    this.hydratedTenants.add(tenantId);
    if (!loaded) return undefined;
    this.putCache(tenantId, loaded.data);
    this.versions.set(tenantId, loaded.version);
    return this.wrapForTenant(tenantId, loaded.data);
  }

  /** Awaits all pending async SQL writes for a tenant (or all tenants in this store). */
  async flush(tenantId?: string): Promise<void> {
    if (tenantId) {
      const pending = this.pendingSqlWrites.get(tenantId);
      if (pending) await pending;
      return;
    }
    await Promise.all(Array.from(this.pendingSqlWrites.values()));
  }

  keys(): IterableIterator<string> {
    return this.cache.keys();
  }

  *values(): IterableIterator<T> {
    for (const [k, v] of this.cache.entries()) {
      yield this.wrapForTenant(k, v);
    }
  }

  *entries(): IterableIterator<[string, T]> {
    for (const [k, v] of this.cache.entries()) {
      yield [k, this.wrapForTenant(k, v)];
    }
  }

  [Symbol.iterator](): IterableIterator<[string, T]> {
    return this.entries();
  }

  private wrapForTenant(tenantId: string, raw: T): T {
    return createTrackedProxy(raw, () => {
      this.persistNow(tenantId, raw);
    });
  }

  private persistNow(tenantId: string, raw: T): void {
    if (!isSqlConfigured()) {
      const nextVer = writeLocalSync(tenantId, this.moduleKey, raw);
      this.versions.set(tenantId, nextVer);
      return;
    }
    // Serialize saves per tenant: parallel saves with the same expected
    // version were the ModuleStateConflictError storm in docker logs.
    // Mutations during an in-flight save just mark dirty and loop once more.
    if (this.dirtySqlKeys.has(tenantId)) return;
    this.dirtySqlKeys.add(tenantId);
    const prev = this.pendingSqlWrites.get(tenantId) || Promise.resolve();
    const p = prev.then(async () => {
      try {
        while (this.dirtySqlKeys.has(tenantId)) {
          this.dirtySqlKeys.delete(tenantId);
          const latest = this.cache.get(tenantId) ?? raw;
          try {
            const expected = this.versions.get(tenantId);
            const { version } = await saveDurableModuleState(tenantId, this.moduleKey, latest, expected);
            this.versions.set(tenantId, version);
            this.retryQueue.delete(tenantId);
          } catch (err) {
            if (err instanceof ModuleStateConflictError) {
              // External writer moved the version: reload it and save the
              // latest in-memory state once, no error storm.
              const loaded = await loadDurableModuleState<T>(tenantId, this.moduleKey).catch(() => null);
              if (loaded) {
                const { version } = await saveDurableModuleState(tenantId, this.moduleKey, latest, loaded.version);
                this.versions.set(tenantId, version);
                this.retryQueue.delete(tenantId);
                continue;
              }
            }
            throw err;
          }
        }
      } catch (err) {
        const prevFail = this.retryQueue.get(tenantId);
        this.retryQueue.set(tenantId, {
          tenantId,
          moduleKey: this.moduleKey,
          error: err instanceof Error ? err.message : String(err),
          failedAt: new Date().toISOString(),
          attempts: (prevFail?.attempts ?? 0) + 1,
        });
        console.error(`[DurableTenantStore:${this.moduleKey}] Persist failed for ${tenantId} (queued for retry): ${err instanceof Error ? err.message : String(err)}`);
      }
    });
    this.pendingSqlWrites.set(tenantId, p);
  }

  private putCache(tenantId: string, value: T): void {
    if (this.cache.has(tenantId)) {
      this.cache.delete(tenantId);
    } else if (this.cache.size >= this.maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) { this.cache.delete(oldest); this.hydratedTenants.delete(oldest); }
    }
    this.cache.set(tenantId, value);
  }
}
