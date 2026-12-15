import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import { isSqlConfigured, sqlDb } from '../../src/db/index.ts';
import { DurableTenantStore } from './durable-module-store.ts';

export interface DistributedRateLimitResult {
  allowed: boolean;
  count: number;
  remaining: number;
  resetAtMs: number;
}

interface LocalRateBucket {
  count: number;
  resetAtMs: number;
}

interface LocalLeaseLock {
  ownerId: string;
  expiresAtMs: number;
}

export interface TenantDeltaEvent {
  seqId: number;
  tenantId: string;
  entityType: string;
  entityId: string;
  op: 'UPSERT' | 'DELETE';
  payload: unknown;
  createdAt: string;
}

interface LocalDeltaState {
  nextSeq: number;
  events: TenantDeltaEvent[];
}

const MAX_LOCAL_DELTA_EVENTS = 1000;
const localRateLimits = new DurableTenantStore<LocalRateBucket>('dist_rate_limits', 5000);
const localLeaseLocks = new DurableTenantStore<LocalLeaseLock>('dist_lease_locks', 2000);
const localDeltaEvents = new DurableTenantStore<LocalDeltaState>('tenant_delta_events', 1000);

/**
 * Atomic cross-instance rate limiter backed by PostgreSQL distributed_rate_limits
 * (with durable local fallback when SQL is unconfigured).
 */
export async function checkDistributedRateLimit(
  bucketKey: string,
  maxHits: number,
  windowMs: number
): Promise<DistributedRateLimitResult> {
  const now = Date.now();
  const nextResetMs = now + windowMs;

  if (!isSqlConfigured()) {
    const existing = localRateLimits.get(bucketKey);
    if (!existing || existing.resetAtMs <= now) {
      localRateLimits.set(bucketKey, { count: 1, resetAtMs: nextResetMs });
      return {
        allowed: 1 <= maxHits,
        count: 1,
        remaining: Math.max(0, maxHits - 1),
        resetAtMs: nextResetMs,
      };
    }
    const nextCount = existing.count + 1;
    localRateLimits.set(bucketKey, { count: nextCount, resetAtMs: existing.resetAtMs });
    return {
      allowed: nextCount <= maxHits,
      count: nextCount,
      remaining: Math.max(0, maxHits - nextCount),
      resetAtMs: existing.resetAtMs,
    };
  }

  const resetIso = new Date(nextResetMs).toISOString();
  const res = await sqlDb.execute(
    sql`INSERT INTO distributed_rate_limits (bucket_key, hit_count, window_reset_at, updated_at)
        VALUES (${bucketKey}, 1, ${resetIso}::timestamptz, NOW())
        ON CONFLICT (bucket_key) DO UPDATE SET
          hit_count = CASE
            WHEN distributed_rate_limits.window_reset_at <= NOW() THEN 1
            ELSE distributed_rate_limits.hit_count + 1
          END,
          window_reset_at = CASE
            WHEN distributed_rate_limits.window_reset_at <= NOW() THEN ${resetIso}::timestamptz
            ELSE distributed_rate_limits.window_reset_at
          END,
          updated_at = NOW()
        RETURNING hit_count, window_reset_at`
  );
  const rows = (res as unknown as { rows?: Array<{ hit_count: number; window_reset_at: string }> }).rows || [];
  const count = Number(rows[0]?.hit_count ?? 1);
  const resetAtMs = rows[0]?.window_reset_at ? new Date(rows[0].window_reset_at).getTime() : nextResetMs;
  return {
    allowed: count <= maxHits,
    count,
    remaining: Math.max(0, maxHits - count),
    resetAtMs,
  };
}

/**
 * Acquires a distributed lease lock across replicas.
 * Succeeds if the lock does not exist, is expired, or is already owned by `ownerId`.
 */
export async function acquireDistributedLock(
  lockKey: string,
  ownerId: string,
  ttlMs = 15_000
): Promise<boolean> {
  const now = Date.now();
  const expiresAtMs = now + Math.max(500, ttlMs);

  if (!isSqlConfigured()) {
    const existing = localLeaseLocks.get(lockKey);
    if (existing && existing.expiresAtMs > now && existing.ownerId !== ownerId) {
      return false;
    }
    localLeaseLocks.set(lockKey, { ownerId, expiresAtMs });
    return true;
  }

  const expiresIso = new Date(expiresAtMs).toISOString();
  const res = await sqlDb.execute(
    sql`INSERT INTO distributed_locks (lock_key, owner_id, expires_at, acquired_at)
        VALUES (${lockKey}, ${ownerId}, ${expiresIso}::timestamptz, NOW())
        ON CONFLICT (lock_key) DO UPDATE SET
          owner_id = EXCLUDED.owner_id,
          expires_at = EXCLUDED.expires_at,
          acquired_at = NOW()
        WHERE distributed_locks.expires_at <= NOW() OR distributed_locks.owner_id = EXCLUDED.owner_id
        RETURNING lock_key`
  );
  const rows = (res as unknown as { rows?: Array<{ lock_key: string }> }).rows || [];
  return rows.length > 0;
}

export async function releaseDistributedLock(lockKey: string, ownerId: string): Promise<boolean> {
  if (!isSqlConfigured()) {
    const existing = localLeaseLocks.get(lockKey);
    if (!existing || existing.ownerId !== ownerId) return false;
    localLeaseLocks.delete(lockKey);
    return true;
  }

  const res = await sqlDb.execute(
    sql`DELETE FROM distributed_locks WHERE lock_key = ${lockKey} AND owner_id = ${ownerId} RETURNING lock_key`
  );
  const rows = (res as unknown as { rows?: Array<{ lock_key: string }> }).rows || [];
  return rows.length > 0;
}

export async function withDistributedLock<T>(
  lockKey: string,
  ttlMs: number,
  fn: () => Promise<T>
): Promise<{ acquired: true; result: T } | { acquired: false }> {
  const ownerId = `owner_${process.pid}_${crypto.randomBytes(5).toString('hex')}`;
  const acquired = await acquireDistributedLock(lockKey, ownerId, ttlMs);
  if (!acquired) return { acquired: false };
  try {
    const result = await fn();
    return { acquired: true, result };
  } finally {
    await releaseDistributedLock(lockKey, ownerId);
  }
}

/**
 * Appends an incremental delta event for a tenant so POS/KDS/Waiter terminals can sync
 * O(changed entities) via GET /api/v1/sync/delta?sinceSeq=<n> instead of full snapshots.
 */
export async function appendTenantDeltaEvent(params: {
  tenantId: string;
  entityType: string;
  entityId: string;
  op: 'UPSERT' | 'DELETE';
  payload: unknown;
}): Promise<TenantDeltaEvent> {
  const createdAt = new Date().toISOString();

  if (!isSqlConfigured()) {
    let st = localDeltaEvents.get(params.tenantId);
    if (!st) {
      localDeltaEvents.set(params.tenantId, { nextSeq: 1, events: [] });
      st = localDeltaEvents.get(params.tenantId)!;
    }
    const ev: TenantDeltaEvent = {
      seqId: st.nextSeq++,
      tenantId: params.tenantId,
      entityType: params.entityType,
      entityId: params.entityId,
      op: params.op,
      payload: params.payload,
      createdAt,
    };
    st.events.push(ev);
    if (st.events.length > MAX_LOCAL_DELTA_EVENTS) {
      st.events.splice(0, st.events.length - MAX_LOCAL_DELTA_EVENTS);
    }
    return ev;
  }

  return sqlDb.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${params.tenantId}, true)`);
    await tx.execute(sql`SELECT set_config('app.bypass_tenant_rls', '', true)`);
    const payloadJson = JSON.stringify(params.payload ?? {});
    const res = await tx.execute(
      sql`INSERT INTO tenant_delta_events (tenant_id, entity_type, entity_id, op, payload_json)
          VALUES (${params.tenantId}, ${params.entityType}, ${params.entityId}, ${params.op}, ${payloadJson}::jsonb)
          RETURNING seq_id, created_at`
    );
    const rows = (res as unknown as { rows?: Array<{ seq_id: number; created_at: string }> }).rows || [];
    return {
      seqId: Number(rows[0]?.seq_id ?? 1),
      tenantId: params.tenantId,
      entityType: params.entityType,
      entityId: params.entityId,
      op: params.op,
      payload: params.payload,
      createdAt: String(rows[0]?.created_at ?? createdAt),
    };
  });
}

export async function queryTenantDeltaEvents(
  tenantId: string,
  sinceSeq = 0,
  limit = 100
): Promise<{
  tenantId: string;
  sinceSeq: number;
  latestSeq: number;
  hasMore: boolean;
  events: TenantDeltaEvent[];
}> {
  const safeSince = Math.max(0, Math.floor(Number(sinceSeq) || 0));
  const safeLimit = Math.max(1, Math.min(500, Math.floor(Number(limit) || 100)));

  if (!isSqlConfigured()) {
    const st = localDeltaEvents.get(tenantId);
    if (!st) {
      return { tenantId, sinceSeq: safeSince, latestSeq: safeSince, hasMore: false, events: [] };
    }
    const matching = st.events.filter((e) => e.seqId > safeSince);
    const slice = matching.slice(0, safeLimit);
    const latestSeq = slice.length > 0 ? slice[slice.length - 1].seqId : safeSince;
    return {
      tenantId,
      sinceSeq: safeSince,
      latestSeq,
      hasMore: matching.length > safeLimit,
      events: slice,
    };
  }

  return sqlDb.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`);
    await tx.execute(sql`SELECT set_config('app.bypass_tenant_rls', '', true)`);
    const res = await tx.execute(
      sql`SELECT seq_id, entity_type, entity_id, op, payload_json, created_at
          FROM tenant_delta_events
          WHERE tenant_id = ${tenantId} AND seq_id > ${safeSince}
          ORDER BY seq_id ASC
          LIMIT ${safeLimit + 1}`
    );
    const rows = (res as unknown as {
      rows?: Array<{
        seq_id: number;
        entity_type: string;
        entity_id: string;
        op: 'UPSERT' | 'DELETE';
        payload_json: unknown;
        created_at: string;
      }>;
    }).rows || [];
    const hasMore = rows.length > safeLimit;
    const events: TenantDeltaEvent[] = rows.slice(0, safeLimit).map((r) => ({
      seqId: Number(r.seq_id),
      tenantId,
      entityType: r.entity_type,
      entityId: r.entity_id,
      op: r.op,
      payload: r.payload_json,
      createdAt: String(r.created_at),
    }));
    const latestSeq = events.length > 0 ? events[events.length - 1].seqId : safeSince;
    return { tenantId, sinceSeq: safeSince, latestSeq, hasMore, events };
  });
}
