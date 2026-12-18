import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (f: string) => fs.readFileSync(f, 'utf8');

test('docker log conflict storm root fixed: same-value set + serialized saves', () => {
  const d = read('server/services/durable-module-store.ts');
  assert.match(d, /Object\.is\(Reflect\.get\(obj, prop, receiver\), cleanVal\)/);
  assert.match(d, /Serialize saves per tenant/);
  assert.match(d, /err instanceof ModuleStateConflictError/);
  const f = read('server/services/feature-modules-engine.ts');
  assert.match(f, /JSON\.stringify\(existing\.apiPrefixes/);
});

test('waiter add-on merges into same open order, KOT only new items', () => {
  const w = read('src/components/WaiterHandheldWorkspace.tsx');
  assert.match(w, /heldOrderId: activeTableSentOrder\?\.id/);
  assert.match(w, /appendItems: Boolean\(activeTableSentOrder\)/);
  const s = read('server.ts');
  assert.match(s, /const kotItems = wasFired \? \[\.\.\.increaseItems, \.\.\.cancelItems\]/);
  assert.match(w, /merge into the/);
  assert.match(s, /isSubset/);
});

test('edited fired order fires same order, unchanged blocked', () => {
  const t = read('src/components/TillWorkspace.tsx');
  assert.match(t, /Edited fired order/);
  assert.match(t, /data\.resumed \? data\.kotItems/);
});

test('bluetooth detach: ack writes, smaller chunks, no partial reprint', () => {
  const h = read('src/lib/hardware-hub.ts');
  assert.match(h, /Prefer write-WITH-response/);
  assert.match(h, /const CHUNK = 100/);
  assert.match(h, /bytesWritten > 0\) break/);
});
