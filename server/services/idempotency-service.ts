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
    const bucket = localIdempotencyStore.get(tenantId);
    const rec = bucket?.[idempotencyKey];
    if (!rec) return null;
    if (rec.expiresAt < nowIso) return null;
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
  if (!isSqlConfigured()) {
    let bucket = localIdempotencyStore.get(tenantId);
    if (!bucket) {
      localIdempotencyStore.set(tenantId, {});
      bucket = localIdempotencyStore.get(tenantId)!;
    }
    bucket[record.idempotencyKey] = record;
    return;
  }

  await sqlDb.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`);
    await tx.execute(sql`SELECT set_config('app.bypass_tenant_rls', '', true)`);
    const payload = JSON.stringify(record.responseJson ?? {});
    await tx.execute(
      sql`INSERT INTO api_idempotency_keys (tenant_id, idempotency_key, request_hash, response_status, response_json, expires_at)
          VALUES (${tenantId}, ${record.idempotencyKey}, ${record.requestHash}, ${record.responseStatus}, ${payload}::jsonb, ${record.expiresAt}::timestamptz)
          ON CONFLICT (tenant_id, idempotency_key) DO NOTHING`
    );
  });
}

/**
 * Express middleware enforcing tenant-scoped Idempotency-Key replay & payload-mismatch protection.
 * Applies whenever a client sends `Idempotency-Key` header (or `req.body.idempotencyKey`).
 */
export function createIdempotencyMiddleware(resolveTenantId: (req: Request) => string) {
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
        res.setHeader('X-Idempotency-Replayed', 'true');
        res.status(existing.responseStatus).json(existing.responseJson);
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
