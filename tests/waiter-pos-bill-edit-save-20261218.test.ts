import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const server = read('server.ts');
const waiter = read('src/components/WaiterHandheldWorkspace.tsx');
const till = read('src/components/TillWorkspace.tsx');
const modal = read('src/components/OrderViewModal.tsx');

// Owner 2026-12-18 19:23: waiter ke paas bill edit nahi hota.
// Owner 19:24: POS edit ke baad save ka option nahi aata, wo pay karta
// hai ya dobara KOT nikalta hai. KOT sirf nayi cheez ka nikle.

test('server SAVE mode: status barqarar, pay lazmi nahi, paid bill edit band', () => {
  assert.match(server, /mode\?: 'PAY' \| 'FIRE' \| 'HOLD' \| 'SAVE'/);
  assert.match(server, /resolvedHeldOrderId && \(mode === 'HOLD' \|\| mode === 'FIRE' \|\| mode === 'SAVE'\)/);
  assert.match(server, /held\.status = mode === 'FIRE' \? 'FIRED' : held\.status/);
  assert.match(server, /paid bills cannot be edited/);
});

test('KOT sirf naye/changed items ka, removed par CANCEL line, dedupe nahi rokta', () => {
  assert.match(server, /const increaseItems/);
  assert.match(server, /CANCEL: \$\{it\.name\}/);
  assert.match(server, /const kotItems = wasFired \? \[\.\.\.increaseItems, \.\.\.cancelItems\]/);
  assert.match(server, /enqueueKotPrintJobs\(\{ orderId: held\.id[^}]*\}, printItems, true\)/);
});

test('inventory delta: added deplete, removed restore, pehli fire poora ek dafa', () => {
  assert.match(server, /if \(increaseItems\.length > 0\) depleteOrderInventory\(increaseItems/);
  assert.match(server, /restoreOrderInventory\(/);
  assert.match(server, /if \(firingNow\) \{\s*\n\s*depleteOrderInventory\(finalItems/);
});

test('waiter discount/tax-exempt nahi badal sakta, totals poore bill par', () => {
  assert.match(server, /const preserveDiscount = appendItems \|\| actorRole === 'WAITER'/);
  assert.match(server, /const fullNetSubtotal = Math\.max\(0, held\.subtotalPaisa - held\.discountPaisa\)/);
  assert.match(server, /held\.totalPaisa = fullNetSubtotal \+ fullTax\.taxPaisa \+ fullServiceChargePaisa/);
});

test('waiter UI: Checks mein Edit Bill, sent items qty/remove, Save Bill', () => {
  assert.match(waiter, /Edit Bill/);
  assert.match(waiter, /const saveEditedBill/);
  assert.match(waiter, /mode: 'SAVE'/);
  assert.match(waiter, /onAdjustSentQty=\{activeTableSentOrder \? adjustSentQty/);
  assert.match(modal, /Save Bill/);
  assert.match(modal, /onAdjustSentQty/);
});

test('POS UI: edit par saaf Save Bill button, Pay edited bill link nahi torta', () => {
  assert.match(till, /Save Bill \{activeHeldOrder\.orderNumber\}/);
  assert.match(till, /submitOrder\('SAVE'\)/);
  assert.match(till, /mode === 'SAVE' \|\| \(mode === 'PAY'/);
  // Pay button onClick must not clear activeHeldOrder anymore.
  const payBtn = till.slice(till.indexOf('Open Checkout & Multi-Tender'));
  assert.doesNotMatch(payBtn.slice(0, 600), /setActiveHeldOrder\(null\)/);
});

test('duplicate guard: table ka open bill hi edit hota hai, naya order nahi', () => {
  assert.match(server, /Duplicate guard \(owner 2026-12-18 19:27\)/);
  assert.match(server, /resolvedHeldOrderId = openForTable\.id/);
  assert.match(till, /ka bill \$\{openBill\.orderNumber\} load ho gaya/);
});
