// Stale-chunk recovery (owner report 2026-12-18: mobile Chrome showed
// Terminal Recovery "Cannot read properties of undefined (reading
// 'default')" again and again after login, and the system showed OFFLINE).
//
// Root cause chain, proven against the live bundle:
// 1. After a deploy, an old service-worker precached shell (index.html +
//    index-*.js) can stay in control on a phone. Its lazy import points at
//    a chunk hash that no longer exists on the server (404 text/plain).
// 2. Vite's preload helper dispatches `vite:preloadError`; main.tsx called
//    event.preventDefault(), so Vite swallowed the failure and the dynamic
//    import RESOLVED to undefined instead of rejecting.
// 3. React.lazy then read `_result.default` on undefined -> the exact
//    screenshot error. That message did not match isChunkLoadError, so the
//    ErrorBoundary never ran recovery, and Retry Render re-read the same
//    cached undefined payload forever.
// 4. Even when recovery did run, it only called registration.update() and
//    deleted caches; the still-active SW kept serving the precached stale
//    shell via navigateFallback, and a 60s throttle blocked a second try.
const KEY = 'zillbill-chunk-reload-at';
const COUNT_KEY = 'zillbill-chunk-reload-count';

export function isChunkLoadError(error: unknown): boolean {
  const msg = String((error as Error)?.message || error || '');
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError|Loading chunk .* failed|Failed to load module script|Expected a JavaScript.*module script|MIME type .* is not a valid JavaScript|Unable to preload CSS|Cannot read properties of undefined \(reading 'default'\)|Minified React error #310|Rendered more hooks than during the previous render|Rendered fewer hooks than expected/i.test(msg);
}

/**
 * Load a lazy chunk and guarantee a real module with a default export.
 * A stale chunk that resolves undefined (swallowed preload error) or a
 * module without default is treated as a chunk-load failure: retry once
 * (transient mobile network), then trigger recovery and throw a proper
 * chunk error so the ErrorBoundary shows "Updating…" instead of the
 * cryptic reading-'default' crash.
 */
export async function loadChunkWithRecovery<T extends { default: unknown }>(
  loader: () => Promise<T>,
): Promise<T> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const mod = await loader();
      if (mod && typeof mod === 'object' && 'default' in mod && mod.default != null) {
        return mod;
      }
      lastError = new Error('Failed to fetch dynamically imported module: chunk resolved without a default export (stale shell after deploy)');
    } catch (err) {
      lastError = err;
    }
    if (attempt === 0) await new Promise((r) => setTimeout(r, 800));
  }
  if (typeof window !== 'undefined') void recoverFromStaleChunk();
  throw lastError instanceof Error ? lastError : new Error('Failed to fetch dynamically imported module');
}

export async function recoverFromStaleChunk(): Promise<boolean> {
  // Offline guard: with the internet down (LAN Edge Hub still up) the
  // cached shell IS the terminal. Purging the SW/caches here would
  // leave sarayenawab.zillbill.com/waiter|/pos unopenable until the
  // internet returns. Only recover when the cloud actually answers —
  // a stale chunk is a deploy problem, not an offline problem.
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 4000);
    try {
      const probe = await fetch('/api/v1/session/context', { signal: ctl.signal, cache: 'no-store' });
      if (!probe.ok && probe.status >= 502) return false;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return false;
  }
  // Allow up to 3 recovery reloads in 5 minutes (the old single 60s
  // throttle left the terminal stuck on the recovery screen), then stop
  // so a genuinely broken deploy cannot reload-loop forever.
  try {
    const now = Date.now();
    const last = Number(sessionStorage.getItem(KEY) || 0);
    const count = now - last < 5 * 60_000 ? Number(sessionStorage.getItem(COUNT_KEY) || 0) : 0;
    if (count >= 3) return false;
    sessionStorage.setItem(KEY, String(now));
    sessionStorage.setItem(COUNT_KEY, String(count + 1));
  } catch { /* storage unavailable: still reload below via location */ }
  try {
    if ('serviceWorker' in navigator) {
      // Unregister, not just update: the active SW serves the precached
      // stale shell through navigateFallback, so a plain reload lands on
      // the same old index.html and the same missing chunk. After
      // unregister + cache purge the reload fetches the fresh shell from
      // the network (index.html is served no-store), and the new SW
      // registers cleanly on that load.
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister().catch(() => undefined)));
    }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch { /* ignore */ }
  const url = new URL(window.location.href);
  url.searchParams.set('_v', Date.now().toString(36));
  window.location.replace(url.toString());
  return true;
}
