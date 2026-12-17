import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { recomputeOrderItemsServerSide } from '../server/services/order-validation.ts';

const catalog = [{ id: 'karahi', name: 'Chicken Karahi', station: 'Karahi', prepMinutes: 20, pricePaisa: 200000, modifierGroups: [] }] as never[];

test('half quantity 0.5 accepted, price prorata', () => {
  const r = recomputeOrderItemsServerSide({ items: [{ itemId: 'karahi', qty: 0.5 }] as never[], catalog, branchName: 'Main' } as never);
  assert.equal(r.ok, true);
  if (r.ok) { assert.equal(r.sanitizedItems[0].qty, 0.5); assert.equal(r.subtotalPaisa, 100000); }
});
test('1.5 quantity prorata, zero rejected', () => {
  const r = recomputeOrderItemsServerSide({ items: [{ itemId: 'karahi', qty: 1.5 }] as never[], catalog, branchName: 'Main' } as never);
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.subtotalPaisa, 300000);
  const z = recomputeOrderItemsServerSide({ items: [{ itemId: 'karahi', qty: 0 }] as never[], catalog, branchName: 'Main' } as never);
  assert.equal(z.ok, false);
});
test('POS + waiter half button and decimal input wired', () => {
  const till = readFileSync(new URL('../src/components/TillWorkspace.tsx', import.meta.url), 'utf8');
  const waiter = readFileSync(new URL('../src/components/WaiterHandheldWorkspace.tsx', import.meta.url), 'utf8');
  const hub = readFileSync(new URL('../src/lib/hardware-hub.ts', import.meta.url), 'utf8');
  assert.match(till, /½ Half/); assert.match(till, /step="0\.5"/);
  assert.match(waiter, /½/); assert.match(waiter, /step="0\.5"/);
  assert.match(hub, /\(Half\)/);
});
