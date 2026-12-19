import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isChunkLoadError, loadChunkWithRecovery } from '../src/lib/chunk-recovery.ts';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('screenshot error is recognised as a chunk-load error', () => {
  assert.equal(isChunkLoadError(new Error("Cannot read properties of undefined (reading 'default')")), true);
  assert.equal(isChunkLoadError(new Error('Failed to load module script: Expected a JavaScript-or-Wasm module script but the server responded with a MIME type of "text/plain"')), true);
  assert.equal(isChunkLoadError(new Error('Failed to fetch dynamically imported module')), true);
  assert.equal(isChunkLoadError(new Error('some unrelated render bug')), false);
});

test('lazy chunk resolving undefined never reaches React (retries, then chunk error)', async () => {
  let calls = 0;
  await assert.rejects(
    loadChunkWithRecovery(async () => { calls += 1; return undefined as never; }),
    /Failed to fetch dynamically imported module/,
  );
  assert.equal(calls, 2);
});

test('lazy chunk without default export is a chunk error, valid module passes', async () => {
  await assert.rejects(loadChunkWithRecovery(async () => ({} as never)), /without a default export/);
  const ok = await loadChunkWithRecovery(async () => ({ default: () => null }));
  assert.equal(typeof ok.default, 'function');
});

test('preloadError is not preventDefault-ed (that resolved imports to undefined)', () => {
  const main = read('../src/main.tsx');
  assert.ok(!main.includes('event.preventDefault()'));
  assert.ok(main.includes('vite:preloadError'));
});

test('recovery unregisters the stale service worker instead of only updating it', () => {
  const rec = read('../src/lib/chunk-recovery.ts');
  assert.ok(rec.includes('.unregister()'));
  assert.ok(rec.includes('caches.delete'));
});

test('operational navigations bypass the precached shell', () => {
  const vite = read('../vite.config.ts');
  assert.ok(vite.includes('(pos|owner|waiter|kitchen|pay)'));
});

test('offline probe needs two consecutive failures and probes on mount', () => {
  const app = read('../src/App.tsx');
  assert.ok(app.includes('consecutiveFailures >= 2'));
  assert.ok(app.includes('void probeServer();'));
  assert.ok(app.includes("sseStatus === 'CONNECTED' && offlineModeRef.current"));
});

test('every lazy surface goes through safeLazy', () => {
  for (const rel of ['../src/App.tsx', '../src/zb-site/App.tsx', '../src/zb-site/pages/tenant/TenantHostRouter.tsx', '../src/components/BuyerCentreView.tsx']) {
    const src = read(rel);
    assert.ok(!/= lazy\(|React\.lazy\(/.test(src), rel);
    assert.ok(src.includes('safeLazy('), rel);
  }
});

test('SSE stream accepts the signed session token via query (EventSource has no header)', () => {
  const auth = read('../src/middleware/auth.ts');
  assert.ok(auth.includes("req.path === '/events/stream'"));
  assert.ok(auth.includes('req.query.token'));
});
