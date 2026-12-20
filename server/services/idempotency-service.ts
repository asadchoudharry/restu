import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { sql } from 'drizzle-orm';
import { isSqlConfigured, sqlDb } from '../../src/db/index.ts';
import { DurableTenantStore } from './durable-module-store.ts';

export interface IdempotencyRecord {
  idempotencyKey: string;
  requestHash: string;
  responseStatus: number;
  responseJson: unknown;
  createdAt: string;
  expiresAt: string;
}

const TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const localIdempotencyStore = new DurableTenantStore<Record<string, IdempotencyRecord>>('api_idempotency_keys', 500);
const inFlightKeys = new Set<string>();
/** Tenants seen by the no-SQL fallback in this process (cleanup enumeration). */
const knownLocalTenants = new Set<string>();

/**
 * Slow-fix lane B (2026-12-21): live `api_idempotency_keys` had grown to
 * ~50 MB across only 100 rows (97 already expired, ~47 MB in
 * `response_json`). Two causes, both fixed here:
 *  1. Nothing ever deleted expired rows (reads filtered `expires_at > NOW()`
 *     but the rows — and their huge snapshots — stayed forever, and a reused
 *     key could never replace its expired row because the insert was
 *     `ON CONFLICT DO NOTHING`).
 *  2. The full response body was snapshotted, including the top-level
 *     `context` full-state payload (catalog/orders/customers/…), i.e.
 *     ~470 KB per row. `context` is volatile state, not part of the
 *     operation result: it is no longer stored, and on replay a FRESH
 *     context is attached by the caller-supplied refresher (fresher than
 *     the stale snapshot ever was). Any remaining oversized body is
 *     reduced to a bounded summary that keeps the entity identity
 *     (order id/number/status/totals) clients need to recognise the
 *     already-applied operation.
 */

export const IDEMPOTENCY_CONTEXT_STRIPPED_KEY = '__idempotencyContextStripped';
export const IDEMPOTENCY_SNAPSHOT_TRUNCATED_KEY = '__idempotencySnapshotTruncated';

function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = Number(process.env[name]);
  if (!Number.isFinite(raw) || raw <= 0) return fallback;
  return Math.min(max, Math.max(min, Math.floor(raw)));
}

/** Hard cap on one stored response snapshot (bytes of JSON). */
export function idempotencySnapshotMaxBytes(): number {
  return envInt('IDEMPOTENCY_SNAPSHOT_MAX_BYTES', 32 * 1024, 1024, 256 * 1024);
}

export function idempotencyCleanupIntervalMs(): number {
  return envInt('IDEMPOTENCY_CLEANUP_INTERVAL_MS', 60 * 60 * 1000, 60 * 1000, 24 * 60 * 60 * 1000);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function jsonBytes(value: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8');
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function isScalar(value: unknown): boolean {
  return value === null || ['string', 'number', 'boolean'].includes(typeof value);
}

/** Keep scalar fields of an entity plus a slimmed `items` list, if present. */
function slimEntity(value: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (isScalar(entry)) {
      out[key] = entry;
    } else if (key === 'items' && Array.isArray(entry)) {
      out[key] = entry.slice(0, 100).map((item) => {
        if (!isPlainObject(item)) return item;
        const slim: Record<string, unknown> = {};
        for (const [itemKey, itemValue] of Object.entries(item)) {
          if (isScalar(itemValue)) slim[itemKey] = itemValue;
        }
        return slim;
      });
    }
  }
  return out;
}

/**
 * Reduce a response body to what is safe and useful to persist for replay:
 *  - top-level `context` (full volatile state) is never stored; a marker
 *    records that a fresh context must be attached on replay;
 *  - if the remainder still exceeds the snapshot cap, oversized values are
 *    replaced by slim entity summaries / omission markers so the stored
 *    JSON is always within the cap.
 * Small bodies without `context` are returned unchanged.
 */
export function compactIdempotencyResponse(body: unknown, maxBytes = idempotencySnapshotMaxBytes()): unknown {
  if (!isPlainObject(body)) {
    return jsonBytes(body) <= maxBytes
      ? body
      : { ok: true, [IDEMPOTENCY_SNAPSHOT_TRUNCATED_KEY]: true };
  }

  const hadContext = 'context' in body && body.context !== undefined;
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (key !== 'context') rest[key] = value;
  }
  if (hadContext) rest[IDEMPOTENCY_CONTEXT_STRIPPED_KEY] = true;

  if (jsonBytes(rest) <= maxBytes) return rest;

  // Oversized even without context: keep small fields verbatim, slim
  // entity objects (order/zReport/receipt…), mark the rest omitted.
  const summary: Record<string, unknown> = { [IDEMPOTENCY_SNAPSHOT_TRUNCATED_KEY]: true };
  if (hadContext) summary[IDEMPOTENCY_CONTEXT_STRIPPED_KEY] = true;
  for (const [key, value] of Object.entries(rest)) {
    if (key === IDEMPOTENCY_CONTEXT_STRIPPED_KEY) continue;
    if (jsonBytes(value) <= 4096) {
      summary[key] = value;
    } else if (isPlainObject(value)) {
      summary[key] = slimEntity(value);
    } else {
      summary[key] = { omittedFromIdempotencySnapshot: true, bytes: jsonBytes(value) };
    }
  }

  // Still too big (e.g. a huge items list): drop the largest non-essential
  // values first; the order identity is the last thing to go.
  const essential = new Set(['ok', 'message', 'order', IDEMPOTENCY_CONTEXT_STRIPPED_KEY, IDEMPOTENCY_SNAPSHOT_TRUNCATED_KEY]);
  while (jsonBytes(summary) > maxBytes) {
    const candidates = Object.keys(summary)
      .filter(
        (key) =>
          !essential.has(key) &&
          !(isPlainObject(summary[key]) && summary[key].omittedFromIdempotencySnapshot === true)
      )
      .sort((a, b) => jsonBytes(summary[b]) - jsonBytes(summary[a]));
    if (candidates.length === 0) break;
    const dropKey = candidates[0];
    summary[dropKey] = { omittedFromIdempotencySnapshot: true, bytes: jsonBytes(summary[dropKey]) };
  }
  if (jsonBytes(summary) > maxBytes && isPlainObject(summary.order)) {
    const order = summary.order as Record<string, unknown>;
    summary.order = {
      id: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      channel: order.channel,
      tableName: order.tableName,
      totalPaisa: order.totalPaisa,
      createdAt: order.createdAt,
    };
  }
  if (jsonBytes(summary) > maxBytes) {
    // Last resort: identity-only summary, always within the cap.
    const order = isPlainObject(rest.order) ? rest.order : null;
    return {
      ok: rest.ok ?? true,
      ...(order
        ? { order: { id: order.id, orderNumber: order.orderNumber, status: order.status, totalPaisa: order.totalPaisa } }
        : {}),
      [IDEMPOTENCY_SNAPSHOT_TRUNCATED_KEY]: true,
      ...(hadContext ? { [IDEMPOTENCY_CONTEXT_STRIPPED_KEY]: true } : {}),
    };
  }
  return summary;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

export function computeIdempotencyRequestHash(method: string, path: string, body: unknown): string {
  return crypto
    .createHash('sha256')
    .update(`${method.toUpperCase()}:${path}:${stableStringify(body ?? {})}`)
    .digest('hex');
}

export async function getIdempotencyRecord(
  tenantId: string,
  idempotencyKey: string
): Promise<IdempotencyRecord | null> {
  const nowIso = new Date().toISOString();
  if (!isSqlConfigured()) {
    knownLocalTenants.add(tenantId);
    const bucket = localIdempotencyStore.get(tenantId);
    const rec = bucket?.[idempotencyKey];
    if (!rec) return null;
    if (rec.expiresAt <= nowIso) {
      // Opportunistic single-row cleanup; the scheduler sweeps the rest.
      if (bucket) delete bucket[idempotencyKey];
      return null;
    }
    return rec;
  }

  return sqlDb.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`);
    await tx.execute(sql`SELECT set_config('app.bypass_tenant_rls', '', true)`);
    const res = await tx.execute(
      sql`SELECT idempotency_key, request_hash, response_status, response_json, created_at, expires_at
          FROM api_idempotency_keys
          WHERE tenant_id = ${tenantId} AND idempotency_key = ${idempotencyKey} AND expires_at > NOW()
          LIMIT 1`
    );
    const rows = (res as unknown as {
      rows?: Array<{
        idempotency_key: string;
        request_hash: string;
        response_status: number;
        response_json: unknown;
        created_at: string;
        expires_at: string;
      }>;
    }).rows || [];
    if (rows.length === 0) return null;
    const r = rows[0];
    return {
      idempotencyKey: r.idempotency_key,
      requestHash: r.request_hash,
      responseStatus: Number(r.response_status),
      responseJson: r.response_json,
      createdAt: String(r.created_at),
      expiresAt: String(r.expires_at),
    };
  });
}

export async function saveIdempotencyRecord(
  tenantId: string,
  record: IdempotencyRecord
): Promise<void> {
  // Defence in depth: compact at the storage boundary so no caller can
  // persist a full-state snapshot again, whatever it passes in.
  const compactRecord: IdempotencyRecord = {
    ...record,
    responseJson: compactIdempotencyResponse(record.responseJson),
  };

  if (!isSqlConfigured()) {
    knownLocalTenants.add(tenantId);
    let bucket = localIdempotencyStore.get(tenantId);
    if (!bucket) {
      localIdempotencyStore.set(tenantId, {});
      bucket = localIdempotencyStore.get(tenantId)!;
    }
    const nowIso = new Date().toISOString();
    for (const [key, existing] of Object.entries(bucket)) {
      if (existing.expiresAt <= nowIso) delete bucket[key];
    }
    bucket[compactRecord.idempotencyKey] = compactRecord;
    // Bound the fallback bucket even if the scheduler never runs.
    const keys = Object.keys(bucket);
    if (keys.length > 1000) {
      keys
        .sort((a, b) => String(bucket[a].expiresAt).localeCompare(String(bucket[b].expiresAt)))
        .slice(0, keys.length - 1000)
        .forEach((key) => delete bucket[key]);
    }
    return;
  }

  await sqlDb.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`);
    await tx.execute(sql`SELECT set_config('app.bypass_tenant_rls', '', true)`);
    const payload = JSON.stringify(compactRecord.responseJson ?? {});
    // A live row wins (first writer); an EXPIRED row is replaced so a key
    // reused after its TTL stores the new result instead of leaving the
    // expired snapshot in place forever.
    await tx.execute(
      sql`INSERT INTO api_idempotency_keys (tenant_id, idempotency_key, request_hash, response_status, response_json, expires_at)
          VALUES (${tenantId}, ${compactRecord.idempotencyKey}, ${compactRecord.requestHash}, ${compactRecord.responseStatus}, ${payload}::jsonb, ${compactRecord.expiresAt}::timestamptz)
          ON CONFLICT (tenant_id, idempotency_key) DO UPDATE
            SET request_hash = EXCLUDED.request_hash,
                response_status = EXCLUDED.response_status,
                response_json = EXCLUDED.response_json,
                expires_at = EXCLUDED.expires_at,
                created_at = NOW()
            WHERE api_idempotency_keys.expires_at <= NOW()`
    );
  });
}

export interface IdempotencyCleanupResult {
  deleted: number;
  batches: number;
  mode: 'sql' | 'local';
}

/**
 * Delete expired idempotency rows in bounded batches (indexed on
 * `expires_at`), so a large backlog never turns into one long DELETE
 * holding locks on a live table. Safe to run from every process: the
 * DELETE only ever matches `expires_at <= NOW()` rows, which reads
 * already ignore.
 */
export async function cleanupExpiredIdempotencyKeys(
  options: { batchSize?: number; maxBatches?: number; tenantIds?: string[] } = {}
): Promise<IdempotencyCleanupResult> {
  const batchSize = Math.min(5000, Math.max(1, Math.floor(options.batchSize ?? 500)));
  const maxBatches = Math.min(200, Math.max(1, Math.floor(options.maxBatches ?? 40)));

  if (!isSqlConfigured()) {
    const nowIso = new Date().toISOString();
    let deleted = 0;
    const tenants = new Set([...knownLocalTenants, ...(options.tenantIds ?? [])]);
    for (const tenantId of tenants) {
      const bucket = localIdempotencyStore.get(tenantId);
      if (!bucket) continue;
      for (const [key, rec] of Object.entries(bucket)) {
        if (rec.expiresAt <= nowIso) {
          delete bucket[key];
          deleted += 1;
        }
      }
    }
    return { deleted, batches: tenants.size > 0 ? 1 : 0, mode: 'local' };
  }

  let deleted = 0;
  let batches = 0;
  // The table's RLS policy (migration 013) recognises bypass = 'on'; the
  // canonical platform sentinel elsewhere is 'platform_admin'. Sweep with
  // both (second pass is an indexed no-op when the first already worked)
  // so cleanup cannot silently delete 0 rows behind RLS.
  for (const bypassValue of ['on', 'platform_admin']) {
    while (batches < maxBatches) {
      const removed = await sqlDb.transaction(async (tx) => {
        await tx.execute(sql`SELECT set_config('app.current_tenant_id', '', true)`);
        await tx.execute(sql`SELECT set_config('app.bypass_tenant_rls', ${bypassValue}, true)`);
        const res = await tx.execute(
          sql`DELETE FROM api_idempotency_keys
              WHERE (tenant_id, idempotency_key) IN (
                SELECT tenant_id, idempotency_key
                FROM api_idempotency_keys
                WHERE expires_at <= NOW()
                ORDER BY expires_at
                LIMIT ${batchSize}
              )`
        );
        const shaped = res as unknown as { rowCount?: number | null; rows?: unknown[] };
        return shaped.rowCount ?? shaped.rows?.length ?? 0;
      });
      batches += 1;
      deleted += removed;
      if (removed < batchSize) break;
    }
    if (batches >= maxBatches) break;
  }
  return { deleted, batches, mode: 'sql' };
}

export interface IdempotencyCleanupScheduler {
  stop: () => void;
  runNow: () => Promise<IdempotencyCleanupResult | null>;
}

let activeScheduler: IdempotencyCleanupScheduler | null = null;

/**
 * Startup + periodic expired-row cleanup. The first sweep runs shortly
 * after boot (clearing whatever expired while the process was down),
 * then on an interval (default hourly, `IDEMPOTENCY_CLEANUP_INTERVAL_MS`).
 * Timers are unref'd and overlapping runs are skipped; starting twice
 * returns the existing scheduler instead of stacking intervals.
 */
export function startIdempotencyCleanupScheduler(
  options: {
    intervalMs?: number;
    initialDelayMs?: number;
    runCleanup?: () => Promise<IdempotencyCleanupResult>;
    onResult?: (result: IdempotencyCleanupResult) => void;
    onError?: (error: unknown) => void;
  } = {}
): IdempotencyCleanupScheduler {
  if (activeScheduler) return activeScheduler;

  const intervalMs = Math.max(10, Math.floor(options.intervalMs ?? idempotencyCleanupIntervalMs()));
  const initialDelayMs = Math.max(
    0,
    Math.floor(options.initialDelayMs ?? envInt('IDEMPOTENCY_CLEANUP_INITIAL_DELAY_MS', 5000, 0, 10 * 60 * 1000))
  );
  const runCleanup = options.runCleanup ?? (() => cleanupExpiredIdempotencyKeys());
  let running: Promise<IdempotencyCleanupResult | null> | null = null;
  let stopped = false;

  const runNow = (): Promise<IdempotencyCleanupResult | null> => {
    if (running) return running;
    running = (async () => {
      try {
        const result = await runCleanup();
        if (!stopped) options.onResult?.(result);
        return result;
      } catch (error) {
        options.onError?.(error);
        return null;
      } finally {
        running = null;
      }
    })();
    return running;
  };

  const initialTimer = setTimeout(() => void runNow(), initialDelayMs);
  initialTimer.unref?.();
  const intervalTimer = setInterval(() => void runNow(), intervalMs);
  intervalTimer.unref?.();

  const scheduler: IdempotencyCleanupScheduler = {
    runNow,
    stop: () => {
      stopped = true;
      clearTimeout(initialTimer);
      clearInterval(intervalTimer);
      if (activeScheduler === scheduler) activeScheduler = null;
    },
  };
  activeScheduler = scheduler;
  return scheduler;
}

export interface IdempotencyMiddlewareOptions {
  /**
   * Builds a FRESH `context` for a replayed response whose stored
   * snapshot had the volatile context stripped. Runs inside the
   * request scope, so it can use the same ambient tenant/user state
   * the original handler used.
   */
  refreshContext?: (req: Request) => unknown | Promise<unknown>;
}

/**
 * Express middleware enforcing tenant-scoped Idempotency-Key replay & payload-mismatch protection.
 * Applies whenever a client sends `Idempotency-Key` header (or `req.body.idempotencyKey`).
 */
export function createIdempotencyMiddleware(
  resolveTenantId: (req: Request) => string,
  options: IdempotencyMiddlewareOptions = {}
) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'POST' && req.method !== 'PUT' && req.method !== 'PATCH') {
      next();
      return;
    }
    const headerKey = String(req.headers['idempotency-key'] || '').trim();
    const bodyKey =
      req.body && typeof req.body === 'object' && typeof (req.body as Record<string, unknown>).idempotencyKey === 'string'
        ? String((req.body as Record<string, unknown>).idempotencyKey).trim()
        : '';
    const rawKey = headerKey || bodyKey;
    if (!rawKey) {
      next();
      return;
    }

    const tenantId = resolveTenantId(req) || 'rektrs';
    const scopedKey = `${req.method}:${req.path}:${rawKey}`;
    const lockKey = `${tenantId}::${scopedKey}`;
    const requestHash = computeIdempotencyRequestHash(req.method, req.path, req.body);

    try {
      const existing = await getIdempotencyRecord(tenantId, scopedKey);
      if (existing) {
        if (existing.requestHash !== requestHash) {
          res.status(409).json({
            error: 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH',
            message: 'Idempotency-Key was already used with a different request payload.',
          });
          return;
        }
        let payload: unknown = existing.responseJson;
        if (isPlainObject(payload)) {
          const replay: Record<string, unknown> = { ...payload };
          const contextStripped = replay[IDEMPOTENCY_CONTEXT_STRIPPED_KEY] === true;
          const snapshotTruncated = replay[IDEMPOTENCY_SNAPSHOT_TRUNCATED_KEY] === true;
          delete replay[IDEMPOTENCY_CONTEXT_STRIPPED_KEY];
          delete replay[IDEMPOTENCY_SNAPSHOT_TRUNCATED_KEY];
          if (contextStripped || snapshotTruncated) {
            // Compacted snapshot: flag the replay so clients do not
            // re-print KOT/receipt for an already-applied operation.
            replay.idempotentHit = true;
          }
          if (contextStripped && options.refreshContext) {
            try {
              const freshContext = await options.refreshContext(req);
              if (freshContext !== undefined) replay.context = freshContext;
            } catch (err) {
              console.error('[Idempotency] Failed to refresh context for replay:', err);
            }
          }
          payload = replay;
        }
        res.setHeader('X-Idempotency-Replayed', 'true');
        res.status(existing.responseStatus).json(payload);
        return;
      }

      if (inFlightKeys.has(lockKey)) {
        res.status(409).json({
          error: 'IDEMPOTENCY_REQUEST_IN_FLIGHT',
          message: 'A request with this Idempotency-Key is currently being processed.',
        });
        return;
      }

      inFlightKeys.add(lockKey);
      const originalJson = res.json.bind(res);
      res.json = ((body: unknown) => {
        const statusCode = res.statusCode || 200;
        if (statusCode >= 200 && statusCode < 300) {
          const now = Date.now();
          void saveIdempotencyRecord(tenantId, {
            idempotencyKey: scopedKey,
            requestHash,
            responseStatus: statusCode,
            responseJson: body,
            createdAt: new Date(now).toISOString(),
            expiresAt: new Date(now + TTL_MS).toISOString(),
          }).catch((err) => {
            console.error('[Idempotency] Failed to save idempotency record:', err);
          });
        }
        inFlightKeys.delete(lockKey);
        return originalJson(body);
      }) as Response['json'];

      res.on('close', () => {
        inFlightKeys.delete(lockKey);
      });

      next();
    } catch (err) {
      inFlightKeys.delete(lockKey);
      next(err);
    }
  };
}
