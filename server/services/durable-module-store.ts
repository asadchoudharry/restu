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
  data: T;
  updatedAt: string;
}

function getLocalModuleDir(): string {
  const base = process.env.REKTRS_LOCAL_DATA_DIR || path.join(os.tmpdir(), 'rektrs-durable-modules');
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
    data,
    updatedAt: new Date().toISOString(),
  };
  const tmp = `${fp}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(record), 'utf8');
  fs.renameSync(tmp, fp);
  return nextVersion;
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
  if (!isSqlConfigured()) {
    const version = writeLocalSync(tenantId, moduleKey, data, expectedVersion);
    return { version };
  }
  return sqlDb.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`);
    await tx.execute(sql`SELECT set_config('app.bypass_tenant_rls', '', true)`);
    const jsonPayload = JSON.stringify(data);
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
}

/**
 * Bounded LRU + Durable Tenant-Scoped Store wrapper.
 * Hydrates transparently from durable storage on cold read (survives process restarts)
 * and persists mutations asynchronously to PostgreSQL (or atomic local durable store in dev).
 */
export class DurableTenantStore<T> {
  private readonly cache = new Map<string, T>();
  private readonly maxEntries: number;
  private readonly moduleKey: string;

  constructor(moduleKey: string, maxEntries = 500) {
    this.moduleKey = moduleKey;
    this.maxEntries = maxEntries;
  }

  get(tenantId: string): T | undefined {
    const cached = this.cache.get(tenantId);
    if (cached !== undefined) {
      // LRU refresh
      this.cache.delete(tenantId);
      this.cache.set(tenantId, cached);
      return cached;
    }
    // Cold read: hydrate synchronously from local durable store when SQL is not configured
    if (!isSqlConfigured()) {
      const rec = readLocalSync<T>(tenantId, this.moduleKey);
      if (rec) {
        this.putCache(tenantId, rec.data);
        return rec.data;
      }
    }
    return undefined;
  }

  set(tenantId: string, value: T): void {
    this.putCache(tenantId, value);
    if (!isSqlConfigured()) {
      writeLocalSync(tenantId, this.moduleKey, value);
    } else {
      void saveDurableModuleState(tenantId, this.moduleKey, value).catch((err) => {
        console.error(`[DurableTenantStore:${this.moduleKey}] Async SQL persist failed for ${tenantId}:`, err);
      });
    }
  }

  delete(tenantId: string): boolean {
    const existed = this.cache.delete(tenantId);
    if (!isSqlConfigured()) {
      const fp = localFilePath(tenantId, this.moduleKey);
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    }
    return existed;
  }

  /** Clears only the in-process RAM cache (used to simulate process restarts in tests). */
  clearMemoryCacheOnly(): void {
    this.cache.clear();
  }

  get cacheSize(): number {
    return this.cache.size;
  }

  private putCache(tenantId: string, value: T): void {
    if (this.cache.has(tenantId)) {
      this.cache.delete(tenantId);
    } else if (this.cache.size >= this.maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(tenantId, value);
  }
}
