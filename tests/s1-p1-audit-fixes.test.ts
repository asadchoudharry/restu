import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('AUD-FE-001: no default flagship tenant header is sent', () => {
  const src = read('src/lib/firebase.ts');
  assert.match(src, /let memoryTenantId: string = '';/);
  assert.doesNotMatch(src, /memoryTenantId[^=]*= 'rektrs-flagship'/);
  assert.match(src, /if \(memoryTenantId && !headers\.has\('X-Rektrs-Tenant'\)\)/);
  assert.match(src, /memoryTenantId = '';\s+memorySessionToken = null;/);
});

test('AUD-UX-001/002/003: POS, KDS and modules layout fixes present', () => {
  const till = read('src/components/TillWorkspace.tsx');
  assert.match(till, /min-h-\[236px\]/);
  assert.match(till, /px-3 py-2\.5 shrink-0 border-t/);
  const kds = read('src/components/KdsWorkspace.tsx');
  assert.match(kds, /overflow-y-auto overflow-x-hidden/);
  assert.match(kds, /grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3/);
  assert.match(kds, /new Map\(activeTickets\.map/);
  const hub = read('src/components/FeatureModulesHub.tsx');
  assert.match(hub, /bg-\[#101820\][^"]*p-4/);
  assert.match(hub, /truncate text-xl font-bold tracking-tight text-white/);
  assert.doesNotMatch(hub, /bg-emerald-950\/20|bg-indigo-950\/20/);
});

test('AUD-RT-002 + SEC-003: reconnect catch-up and trusted-proxy IP', () => {
  const rt = read('src/lib/useRealtimeSync.ts');
  assert.match(rt, /if \(hasConnectedOnceRef\.current\) \{/);
  assert.doesNotMatch(rt, /serverSeq > lastSeqRef\.current/);
  const server = read('server.ts');
  assert.match(server, /const clientIp = \(req\.ip \|\| req\.socket\?\.remoteAddress/);
  assert.doesNotMatch(server, /headers\[['"]x-forwarded-for['"]\]/);
});

test('AUD-ENV-001: lockfile carries win32 native optional bindings', () => {
  const lock = read('package-lock.json');
  for (const name of [
    '@typescript/typescript-win32-x64',
    '@rolldown/binding-win32-x64-msvc',
    '@rollup/rollup-win32-x64-msvc',
  ]) {
    assert.match(lock, new RegExp(`"node_modules/${name.replace('/', '\\/')}"`), name);
  }
});
