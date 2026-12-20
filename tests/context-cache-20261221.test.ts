import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  SessionContextCache,
  bumpContextGeneration,
  etagForContext,
  getContextGeneration,
  ifNoneMatchMatches,
} from '../server/services/context-cache.ts';

const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');

test('unchanged poll is a cache hit: snapshot body is built once', () => {
  let now = 1_000_000;
  const cache = new SessionContextCache({ ttlMs: 30_000, now: () => now });
  let builds = 0;
  const poll = (key: string) => {
    const hit = cache.getFresh(key);
    if (hit) return hit;
    builds += 1;
    return cache.set(key, JSON.stringify({ orders: [1, 2, 3], builds }));
  };
  const key = 'tenant-a\x1fgen:1\x1fuser:u1';
  const first = poll(key);
  now += 10_000; // next 10s visibility poll, nothing changed
  const second = poll(key);
  now += 10_000;
  const third = poll(key);
  assert.equal(builds, 1);
  assert.equal(second.body, first.body);
  assert.equal(third.etag, first.etag);
  assert.equal(cache.stats().hits, 2);
});

test('mutation generation bump makes the next poll rebuild with fresh data', () => {
  const cache = new SessionContextCache({ ttlMs: 30_000 });
  const tid = 'tenant-fresh';
  const keyFor = () => `${tid}\x1fgen:${getContextGeneration(tid)}`;
  cache.set(keyFor(), JSON.stringify({ total: 100 }));
  assert.ok(cache.getFresh(keyFor()));
  bumpContextGeneration(tid); // what saveDb/saveDbAsync do synchronously
  assert.equal(cache.getFresh(keyFor()), undefined);
  const rebuilt = cache.set(keyFor(), JSON.stringify({ total: 250 }));
  assert.match(rebuilt.body, /250/);
});

test('TTL expiry revalidates: same body keeps ETag (304), changed body changes ETag', () => {
  let now = 0;
  const cache = new SessionContextCache({ ttlMs: 30_000, now: () => now });
  const key = 'tenant-a\x1fgen:1';
  const first = cache.set(key, '{"v":1}');
  now += 31_000;
  assert.equal(cache.getFresh(key), undefined, 'expired entry must not be served');
  const revalidatedSame = cache.set(key, '{"v":1}');
  assert.equal(revalidatedSame.etag, first.etag, 'unchanged body keeps ETag so poll stays 304');
  now += 31_000;
  assert.equal(cache.getFresh(key), undefined);
  const revalidatedChanged = cache.set(key, '{"v":2}');
  assert.notEqual(
    revalidatedChanged.etag,
    first.etag,
    'a volatile change missed by the key must still change the ETag after TTL revalidation'
  );
});

test('different users/tenants never share a cached body', () => {
  const cache = new SessionContextCache({ ttlMs: 30_000 });
  cache.set('tenant-a\x1fuser:waiter-1', '{"orders":["own"]}');
  assert.equal(cache.getFresh('tenant-a\x1fuser:waiter-2'), undefined);
  assert.equal(cache.getFresh('tenant-b\x1fuser:waiter-1'), undefined);
  assert.ok(cache.getFresh('tenant-a\x1fuser:waiter-1'));
});

test('LRU bounds entries and bytes; oversized body is served uncached', () => {
  const cache = new SessionContextCache({ ttlMs: 30_000, maxEntries: 2, maxBytes: 100 });
  cache.set('t\x1fa', 'x'.repeat(40));
  cache.set('t\x1fb', 'y'.repeat(40));
  assert.ok(cache.getFresh('t\x1fa')); // touch a -> b is now oldest
  cache.set('t\x1fc', 'z'.repeat(40));
  assert.equal(cache.getFresh('t\x1fb'), undefined, 'oldest entry evicted');
  assert.ok(cache.getFresh('t\x1fa'));
  assert.ok(cache.stats().bytes <= 100);
  const big = cache.set('t\x1fbig', 'q'.repeat(500));
  assert.ok(big.etag.startsWith('W/"ctx-'));
  assert.equal(cache.getFresh('t\x1fbig'), undefined, 'body larger than budget is not stored');
});

test('invalidateTenant drops only that tenant', () => {
  const cache = new SessionContextCache({ ttlMs: 30_000 });
  cache.set('tenant-a\x1fuser:1', '{}');
  cache.set('tenant-a\x1fuser:2', '{}');
  cache.set('tenant-b\x1fuser:1', '{}');
  assert.equal(cache.invalidateTenant('tenant-a'), 2);
  assert.ok(cache.getFresh('tenant-b\x1fuser:1'));
});

test('If-None-Match matching: exact, weak, list and star', () => {
  const etag = etagForContext('k', 'body');
  assert.equal(ifNoneMatchMatches(etag, etag), true);
  assert.equal(ifNoneMatchMatches(etag.replace('W/', ''), etag), true);
  assert.equal(ifNoneMatchMatches(`"other", ${etag}`, etag), true);
  assert.equal(ifNoneMatchMatches('*', etag), true);
  assert.equal(ifNoneMatchMatches('"nope"', etag), false);
  assert.equal(ifNoneMatchMatches(undefined, etag), false);
  assert.notEqual(etagForContext('k', 'body-2'), etag);
  assert.notEqual(etagForContext('k2', 'body'), etag);
});

test('server wiring: cache is checked before building the snapshot', () => {
  const endpoint = server.slice(server.indexOf("app.get('/api/v1/session/context'"));
  const hitCheck = endpoint.indexOf('sessionContextCache.getFresh(key)');
  const build = endpoint.indexOf('const ctx = getPublicContext()');
  assert.ok(hitCheck >= 0 && build >= 0 && hitCheck < build, 'ETag/cache check must precede getPublicContext()');
  assert.match(endpoint, /X-Context-Cache/);
  assert.match(endpoint, /ifNoneMatchMatches\(req\.headers\['if-none-match'\]/);
});

test('server wiring: saveDb and saveDbAsync bump the generation synchronously', () => {
  const saveDbAsync = server.slice(server.indexOf('async function saveDbAsync'));
  assert.ok(
    saveDbAsync.indexOf('bumpContextGeneration(tid)') < saveDbAsync.indexOf('saveTenantSnapshotToSql'),
    'generation bump must precede the async persist'
  );
  const saveDb = server.slice(server.indexOf('function saveDb(eventReason'));
  assert.ok(saveDb.indexOf('bumpContextGeneration(tid)') < saveDb.indexOf('saveTenantSnapshotToSql'));
  assert.match(server, /function sessionContextCacheKey\(\)/);
  // Volatile inputs that live outside the snapshot are in the key.
  for (const part of ['gen:', 'snap:', 'fm:', 'hub:', 'devsess:', 'int:', 'gl:', 'sq:', 'wh:', 'dir:']) {
    assert.ok(server.includes(part), `cache key must include ${part}`);
  }
});
