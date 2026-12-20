import crypto from 'node:crypto';

/**
 * Session-context snapshot cache (Restu slow-fix lane A, 2026-12-21).
 *
 * Problem: GET /api/v1/session/context built the FULL public context
 * (orders, journals, staff, catalog, ...) on every poll and only then
 * compared the ETag, so even a 304 cost a whole snapshot build
 * (observed 3.6-15s per poll). The ETag also only carried
 * snapshotVersion + user + hub bucket, so changes that do not bump the
 * persisted snapshot version (GL postings, canonical feature-module
 * switches, integrations/sendqon/webhook caches, device-session count,
 * hub LAN address) could hide behind a 304 indefinitely.
 *
 * Design:
 * - A per-tenant generation counter is bumped SYNCHRONOUSLY by saveDb /
 *   saveDbAsync (and the other in-memory cache refreshers), so a mutation
 *   is visible to the very next poll even while the async snapshot
 *   persist (which bumps snapshotVersion) is still in flight.
 * - The endpoint builds a cheap cache key from generation +
 *   snapshotVersion + user + fingerprints of the volatile inputs that
 *   live outside the tenant snapshot. On a fresh cache hit it answers
 *   304 / cached body WITHOUT building the snapshot at all.
 * - The cached value is the serialized JSON body, so a hit also skips
 *   JSON.stringify of the ~1.6MB payload.
 * - The ETag is a hash of (key + body). If a volatile input was missed
 *   by the key fingerprints, the TTL revalidation rebuild produces a
 *   different body and therefore a different ETag, so the client can
 *   never be pinned to stale data by a matching ETag.
 * - Entries expire after ttlMs (default 30s, poll interval is 10s):
 *   worst-case staleness for any input not covered by the key is one
 *   TTL, and the rebuild cost is paid at most once per TTL per
 *   (tenant, user) instead of once per poll per terminal.
 * - Bounded LRU by entries and total bytes; a body larger than the byte
 *   budget is served but never stored.
 */

export interface ContextCacheEntry {
  etag: string;
  body: string;
  storedAtMs: number;
  bytes: number;
}

export interface ContextCacheStats {
  hits: number;
  misses: number;
  sets: number;
  evictions: number;
  entries: number;
  bytes: number;
}

export interface ContextCacheOptions {
  maxEntries?: number;
  maxBytes?: number;
  ttlMs?: number;
  now?: () => number;
}

function envInt(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : fallback;
}

export function hashContextPart(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 24);
}

/** ETag binds the cache key AND the exact body bytes. */
export function etagForContext(key: string, body: string): string {
  const digest = crypto
    .createHash('sha256')
    .update(key)
    .update('\x1f')
    .update(body)
    .digest('hex')
    .slice(0, 32);
  return `W/"ctx-${digest}"`;
}

/** RFC 9110 If-None-Match: comma list, weak comparison, `*` matches any. */
export function ifNoneMatchMatches(
  header: string | string[] | undefined,
  etag: string
): boolean {
  if (!header) return false;
  const raw = Array.isArray(header) ? header.join(',') : header;
  const stripWeak = (v: string) => v.trim().replace(/^W\//i, '');
  const target = stripWeak(etag);
  return raw
    .split(',')
    .some((candidate) => {
      const c = candidate.trim();
      return c === '*' || stripWeak(c) === target;
    });
}

// --- Per-tenant mutation generation -------------------------------------
// Bumped synchronously on every saveDb/saveDbAsync and in-memory cache
// refresh, i.e. before the async snapshot persist bumps snapshotVersion.
const contextGenerations = new Map<string, number>();

export function bumpContextGeneration(tenantId: string): number {
  const next = (contextGenerations.get(tenantId) || 0) + 1;
  contextGenerations.set(tenantId, next);
  return next;
}

export function getContextGeneration(tenantId: string): number {
  return contextGenerations.get(tenantId) || 0;
}

// --- Serialized-body LRU cache ------------------------------------------
export class SessionContextCache {
  private readonly entries = new Map<string, ContextCacheEntry>();
  private totalBytes = 0;
  private hits = 0;
  private misses = 0;
  private sets = 0;
  private evictions = 0;
  readonly maxEntries: number;
  readonly maxBytes: number;
  readonly ttlMs: number;
  private readonly now: () => number;

  constructor(options: ContextCacheOptions = {}) {
    this.maxEntries = options.maxEntries ?? envInt('RESTU_CONTEXT_CACHE_MAX_ENTRIES', 48);
    this.maxBytes = options.maxBytes ?? envInt('RESTU_CONTEXT_CACHE_MAX_BYTES', 32 * 1024 * 1024);
    this.ttlMs = options.ttlMs ?? envInt('RESTU_CONTEXT_CACHE_TTL_MS', 30_000);
    this.now = options.now ?? Date.now;
  }

  /** Fresh entry or undefined. A hit refreshes LRU position. */
  getFresh(key: string): ContextCacheEntry | undefined {
    const entry = this.entries.get(key);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }
    if (this.ttlMs <= 0 || this.now() - entry.storedAtMs >= this.ttlMs) {
      this.deleteKey(key);
      this.misses += 1;
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    this.hits += 1;
    return entry;
  }

  /**
   * Store the serialized body under key and return its entry. Bodies
   * larger than the whole byte budget are returned uncached (etag still
   * computed) so the endpoint can answer normally.
   */
  set(key: string, body: string): ContextCacheEntry {
    const entry: ContextCacheEntry = {
      etag: etagForContext(key, body),
      body,
      storedAtMs: this.now(),
      bytes: Buffer.byteLength(body, 'utf8'),
    };
    this.sets += 1;
    if (entry.bytes > this.maxBytes || this.maxEntries <= 0) return entry;
    this.deleteKey(key);
    this.entries.set(key, entry);
    this.totalBytes += entry.bytes;
    while (this.entries.size > this.maxEntries || this.totalBytes > this.maxBytes) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.deleteKey(oldest);
      this.evictions += 1;
    }
    return entry;
  }

  /** Drop every entry for one tenant (keys are prefixed `tenantId\x1f`). */
  invalidateTenant(tenantId: string): number {
    const prefix = `${tenantId}\x1f`;
    let removed = 0;
    for (const key of Array.from(this.entries.keys())) {
      if (key.startsWith(prefix)) {
        this.deleteKey(key);
        removed += 1;
      }
    }
    return removed;
  }

  stats(): ContextCacheStats {
    return {
      hits: this.hits,
      misses: this.misses,
      sets: this.sets,
      evictions: this.evictions,
      entries: this.entries.size,
      bytes: this.totalBytes,
    };
  }

  private deleteKey(key: string): void {
    const existing = this.entries.get(key);
    if (existing) {
      this.entries.delete(key);
      this.totalBytes -= existing.bytes;
    }
  }
}

export const sessionContextCache = new SessionContextCache();
