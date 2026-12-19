import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syncEdgeOrders } from '../server/services/edge-cloud-sync.ts';

// P01 ek pehchan, merge sync (owner contract 2026-12-19):
// replace nahi merge, version check, conflict queue, ack saboot.

function fakeDb() {
  return {
    branchName: 'Main',
    happyHourActive: false,
    currency: 'PKR',
    nextOrderSeq: 2000,
    currentShift: { id: 'shift-1', status: 'OPEN' },
    catalog: [
      { id: 'MENU-1', name: 'Karahi', urduName: '', station: 'Karahi', prepMinutes: 10, pricePaisa: 100000 },
      { id: 'MENU-2', name: 'Naan', urduName: '', station: 'Tandoor', prepMinutes: 2, pricePaisa: 10000 },
      { id: 'MENU-3', name: 'Raita', urduName: '', station: 'Salad & Raita', prepMinutes: 1, pricePaisa: 5000 },
    ],
    tables: [{ id: 'tbl-1', name: 'Table 1', status: 'FREE' }],
    customers: [],
    orders: [] as any[],
    journals: [] as any[],
    taxConfig: { cashTaxBps: 0, digitalTaxBps: 0, dualTaxEnabled: false, taxAuthority: 'NONE' },
    enterpriseProfile: undefined,
  } as any;
}

function deps(db: any, audits: string[] = []) {
  return {
    tenantId: 'demo',
    agent: { stationId: 'st-1', stationName: 'Cashier PC', branchId: 'main' },
    isModuleActive: () => false,
    configuredServiceChargePaisa: () => null,
    addBalancedJournal: (ref: string, _m: string, _d: string, lines: any[]) => {
      db.journals.push({ ref, lines });
    },
    addAudit: (_a: string, _r: string, action: string, detail: string) => {
      audits.push(`${action}: ${detail}`);
    },
    depleteOrderInventory: () => [],
  } as any;
}

const item = (itemId: string, qty: number, unitPricePaisa: number) => ({ itemId, qty, unitPricePaisa });

test('P01 cloud edit + offline edit merge, item ghayab nahi', () => {
  const db = fakeDb();
  const d = deps(db);
  // Offline order pehle sync: Karahi x1
  let out = syncEdgeOrders(db, [{ uuid: 'u-1', status: 'FIRED', tableId: 'tbl-1', revision: 100, items: [item('MENU-1', 1, 100000)] }], d);
  assert.equal(out.created.length, 1);
  // Cloud par cashier ne Naan add kiya
  db.orders[0].items.push({ lineId: 'cloud-1', itemId: 'MENU-2', name: 'Naan', station: 'Tandoor', prepMinutes: 2, qty: 2, unitPricePaisa: 10000, discountPaisa: 0, modifiers: [] });
  // Offline edit sync: Karahi x2 + Raita (Naan snapshot mein nahi)
  out = syncEdgeOrders(db, [{ uuid: 'u-1', status: 'FIRED', tableId: 'tbl-1', revision: 200, items: [item('MENU-1', 2, 100000), item('MENU-3', 1, 5000)] }], d);
  const order = db.orders[0];
  assert.equal(db.orders.length, 1, 'ek hi order');
  const byId = Object.fromEntries(order.items.map((i: any) => [i.itemId, i.qty]));
  assert.deepEqual(byId, { 'MENU-1': 2, 'MENU-2': 2, 'MENU-3': 1 }, 'teeno items merge');
  assert.equal(order.totalPaisa, 225000);
  assert.equal(out.results[0].conflict, true, 'cloud-only line conflict queue mein');
  assert.ok(order.edgeConflicts.length >= 1);
});

test('P01 add-on delta open bill par append, replace nahi, dobara duplicate nahi', () => {
  const db = fakeDb();
  const d = deps(db);
  syncEdgeOrders(db, [{ uuid: 'u-main', status: 'FIRED', tableId: 'tbl-1', revision: 100, items: [item('MENU-1', 1, 100000)] }], d);
  // Waiter add-on timeout fallback: sirf Naan delta Edge se aaya
  let out = syncEdgeOrders(db, [{ uuid: 'u-addon', status: 'FIRED', tableId: 'tbl-1', revision: 110, items: [item('MENU-2', 3, 10000)] }], d);
  assert.equal(db.orders.length, 1);
  assert.equal(db.orders[0].totalPaisa, 130000, 'Karahi + Naan dono');
  // Wahi add-on dobara sync: qty dobara nahi badhegi
  out = syncEdgeOrders(db, [{ uuid: 'u-addon', status: 'FIRED', tableId: 'tbl-1', revision: 110, items: [item('MENU-2', 3, 10000)] }], d);
  assert.equal(out.results[0].duplicate, true);
  assert.equal(db.orders[0].totalPaisa, 130000);
});

test('P01 stale revision purana snapshot overwrite nahi karta', () => {
  const db = fakeDb();
  const d = deps(db);
  syncEdgeOrders(db, [{ uuid: 'u-2', status: 'FIRED', revision: 500, items: [item('MENU-1', 2, 100000)] }], d);
  const out = syncEdgeOrders(db, [{ uuid: 'u-2', status: 'FIRED', revision: 400, items: [item('MENU-1', 1, 100000)] }], d);
  assert.equal(out.results[0].duplicate, true);
  assert.equal(db.orders[0].items[0].qty, 2);
  assert.equal(db.orders[0].totalPaisa, 200000);
});

test('P01 merged total payment se zyada ho to PAID nahi, conflict + ack incomplete', () => {
  const db = fakeDb();
  const d = deps(db);
  syncEdgeOrders(db, [{ uuid: 'u-3', status: 'FIRED', tableId: 'tbl-1', revision: 100, items: [item('MENU-1', 1, 100000)] }], d);
  db.orders[0].items.push({ lineId: 'cloud-2', itemId: 'MENU-2', name: 'Naan', station: 'Tandoor', prepMinutes: 2, qty: 2, unitPricePaisa: 10000, discountPaisa: 0, modifiers: [] });
  // Offline cashier ne purane total 100000 par pay kar diya
  const out = syncEdgeOrders(db, [{ uuid: 'u-3', status: 'PAID', tableId: 'tbl-1', revision: 200, items: [item('MENU-1', 1, 100000)], payments: [{ method: 'CASH', amountPaisa: 100000 }] }], d);
  assert.equal(db.orders[0].status, 'FIRED', 'short settle nahi hua');
  assert.equal(out.results[0].error, 'SYNC_CONFLICT');
  assert.equal(out.results[0].ack?.complete, false);
  assert.equal(db.journals.length, 0, 'journal nahi laga');
});

test('P01 paid sync ack saboot: order/payment/stock/GL, journal ek dafa', () => {
  const db = fakeDb();
  const d = deps(db);
  const payload = { uuid: 'u-4', status: 'PAID', revision: 100, items: [item('MENU-1', 1, 100000)], payments: [{ method: 'CASH', amountPaisa: 100000 }] };
  let out = syncEdgeOrders(db, [payload], d);
  assert.equal(db.orders[0].status, 'PAID');
  assert.equal(out.results[0].ack?.order, true);
  assert.equal(out.results[0].ack?.payment, true);
  assert.equal(out.results[0].ack?.stock, true);
  assert.equal(out.results[0].ack?.gl, true);
  assert.equal(db.journals.length, 1);
  // Dobara sync duplicate, journal dobara nahi
  out = syncEdgeOrders(db, [payload], d);
  assert.equal(out.results[0].duplicate, true);
  assert.equal(db.journals.length, 1);
  assert.equal(db.orders.length, 1);
});

test('P01 qty kam offline snapshot cloud qty nahi ghataata, conflict banta hai', () => {
  const db = fakeDb();
  const d = deps(db);
  syncEdgeOrders(db, [{ uuid: 'u-5', status: 'FIRED', revision: 100, items: [item('MENU-1', 3, 100000)] }], d);
  const out = syncEdgeOrders(db, [{ uuid: 'u-5', status: 'FIRED', revision: 200, items: [item('MENU-1', 1, 100000)] }], d);
  assert.equal(db.orders[0].items[0].qty, 3);
  assert.equal(out.results[0].conflict, true);
});
