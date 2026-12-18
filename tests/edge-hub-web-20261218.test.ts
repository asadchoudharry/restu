import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildMenuSnapshot,
  edgeOffNumber,
  isEdgeOrder,
  mapEdgeOrderToOrder,
  mergeHeldOrders,
  resolveEdgeHubBaseUrl,
} from '../src/lib/edge-hub.ts';
import type { Order, SystemContextPayload } from '../src/types/rektrs.ts';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('hub address comes from Router/LAN setting, Edge port forced to 18181', () => {
  assert.equal(resolveEdgeHubBaseUrl('192.168.1.50'), 'http://192.168.1.50:18181');
  assert.equal(resolveEdgeHubBaseUrl('http://192.168.1.50'), 'http://192.168.1.50:18181');
  // Old placeholder port in the settings example must not send orders there.
  assert.equal(resolveEdgeHubBaseUrl('http://192.168.1.50:9123'), 'http://192.168.1.50:18181');
  assert.equal(resolveEdgeHubBaseUrl('http://192.168.1.50:18181/'), 'http://192.168.1.50:18181');
  assert.equal(resolveEdgeHubBaseUrl(''), '');
  assert.equal(resolveEdgeHubBaseUrl(undefined), '');
});

test('edge order maps to Till Order with OFF number and tax-zero when agent sends none', () => {
  const ord = mapEdgeOrderToOrder({
    uuid: '11111111-2222-3333-4444-555555555555',
    tableId: 't1',
    tableName: 'Table 4',
    waiterName: 'Ali',
    orderType: 'DINE_IN',
    status: 'FIRED',
    items: [
      { itemId: 'm1', name: 'Chicken Karahi', urduName: 'چکن کڑاہی', station: 'Karahi', qty: 2, unitPricePaisa: 150000 },
    ],
  });
  assert.equal(ord.id, 'edge:11111111-2222-3333-4444-555555555555');
  assert.equal(ord.idempotencyKey, '11111111-2222-3333-4444-555555555555');
  assert.match(ord.orderNumber, /^OFF-/);
  assert.equal(ord.taxPaisa, 0);
  assert.equal(ord.serviceChargePaisa, 0);
  assert.equal(ord.subtotalPaisa, 300000);
  assert.equal(ord.totalPaisa, 300000);
  assert.equal(isEdgeOrder(ord), true);
  assert.equal(edgeOffNumber({ uuid: 'x', offNumber: 'OFF-101' }), 'OFF-101');
  assert.equal(edgeOffNumber({ uuid: 'x', localNumber: '101' }), 'OFF-101');
});

test('agent totals (tax/service) are honoured, never recomputed away', () => {
  const ord = mapEdgeOrderToOrder({
    uuid: 'u2',
    status: 'HELD',
    items: [{ itemId: 'm1', name: 'Naan', qty: 1, unitPricePaisa: 10000 }],
    subtotalPaisa: 10000,
    taxPaisa: 500,
    serviceChargePaisa: 500,
    totalPaisa: 11000,
  });
  assert.equal(ord.status, 'HELD');
  assert.equal(ord.taxPaisa, 500);
  assert.equal(ord.totalPaisa, 11000);
});

test('merge dedupes a synced edge order by uuid, keeps unsynced local first', () => {
  const cloud = [
    { id: 'ord-9', idempotencyKey: 'uuid-synced', orderNumber: '1042', status: 'FIRED', items: [] },
  ] as unknown as Order[];
  const edge = [
    mapEdgeOrderToOrder({ uuid: 'uuid-synced', status: 'FIRED', items: [] }),
    mapEdgeOrderToOrder({ uuid: 'uuid-local', status: 'HELD', items: [] }),
  ];
  const merged = mergeHeldOrders(cloud, edge);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, 'edge:uuid-local');
  assert.equal(merged[1].orderNumber, '1042');
});

test('menu snapshot is light: menu/tables/settings only, no orders or secrets', () => {
  const ctx = {
    tenantId: 't',
    branchName: 'Main',
    snapshotVersion: 7,
    currency: 'PKR',
    catalog: [
      { id: 'm1', name: 'Naan', urduName: 'نان', category: 'Breads', pricePaisa: 5000, station: 'Tandoor', soldOut86: false },
    ],
    menuSections: [{ id: 's1', name: 'Breads' }],
    tables: [{ id: 'tb1', name: 'Table 1', zone: 'Ground Floor', seats: 4, status: 'FREE' }],
    enterpriseProfile: { taxMode: 'NONE', taxRegistered: false, legalName: 'Test', receiptFooter: '' },
    businessProfile: { businessName: 'Test', serviceChargeEnabled: false, serviceChargeBps: 0 },
    orders: [{ id: 'secret-order' }],
  } as unknown as SystemContextPayload;
  const snap = buildMenuSnapshot(ctx);
  const text = JSON.stringify(snap);
  assert.ok(text.includes('Naan'));
  assert.ok(!text.includes('secret-order'));
  // Canonical contract: items pricePaisa + bps rules, No-Tax = 0.
  const items = snap.items as Array<Record<string, unknown>>;
  assert.equal(items[0].pricePaisa, 5000);
  assert.deepEqual(snap.rules, {
    serviceChargeBps: 0,
    serviceChargeApplyTo: [],
    taxBps: 0,
    taxConfigured: false,
  });
});

test('waiter: cloud fail falls back to Edge Hub with same UUID and clear toast', () => {
  const src = read('../src/components/WaiterHandheldWorkspace.tsx');
  assert.ok(src.includes('Cashier PC ko bhej diya (offline)'));
  assert.ok(src.includes('Connect to Restaurant Network'));
  assert.ok(src.includes('crypto.randomUUID()'));
  assert.ok(src.includes('idempotencyKey: orderUuid'));
  assert.ok(src.includes('uuid: orderUuid'));
  assert.ok(src.includes('navigator.onLine === false'));
  assert.ok(src.includes('res.status >= 502'));
  assert.ok(src.includes('pushMenuSnapshotThrottled(ctx)'));
});

test('till: Held/Open merges edge orders, OFF badge, local pay via Edge API', () => {
  const src = read('../src/components/TillWorkspace.tsx');
  assert.ok(src.includes('mergeHeldOrders(cloudHeldOrFiredOrders, edgeOrders)'));
  assert.ok(src.includes('OFF · Cashier PC'));
  assert.ok(src.includes('Cash Pay (Offline)'));
  assert.ok(src.includes('payEdgeHubOrder(ctx, uuid, method, ord.totalPaisa, reference)'));
  assert.ok(src.includes('setReceiptOrder(paidOrder)'));
  assert.ok(src.includes('pushMenuSnapshotThrottled(ctx)'));
  // Parked-clear must stay cloud-only.
  assert.ok(src.includes('const parkedOnlyOrders = cloudHeldOrFiredOrders'));
});

test('edge client speaks the contract endpoints with x-edge-token + LNA', () => {
  const src = read('../src/lib/edge-hub.ts');
  for (const needle of [
    "'/edge/orders'",
    "'/edge/orders?status=HELD,FIRED'",
    '/edge/orders/${encodeURIComponent(uuid)}/pay',
    "'/edge/health'",
    "'/edge/menu-snapshot'",
    "'x-edge-token'",
    "targetAddressSpace: 'local'",
    'local-network-access',
  ]) {
    assert.ok(src.includes(needle), needle);
  }
});

test('agent Held/Open paisa shape maps 1:1 (itemId/unitPricePaisa/totals)', () => {
  const ord = mapEdgeOrderToOrder({
    uuid: 'agent-uuid-1',
    localNumber: 'OFF-001',
    status: 'FIRED',
    tableId: 'tbl-3',
    tableName: 'T-03',
    waiterName: 'Ali',
    orderType: 'DINE_IN',
    items: [
      { itemId: 'm1', name: 'Karahi', urduName: 'کڑاہی', station: 'Kitchen 1', qty: 1, unitPricePaisa: 120000, discountPaisa: 0 },
      { itemId: 'm2', name: 'Naan', qty: 4, unitPricePaisa: 6000, discountPaisa: 0 },
    ],
    subtotalPaisa: 144000,
    discountPaisa: 0,
    serviceChargePaisa: 7200,
    taxPaisa: 0,
    totalPaisa: 151200,
  } as never);
  assert.equal(ord.orderNumber, 'OFF-001');
  assert.equal(ord.items[0].itemId, 'm1');
  assert.equal(ord.items[0].unitPricePaisa, 120000);
  assert.equal(ord.subtotalPaisa, 144000);
  assert.equal(ord.serviceChargePaisa, 7200);
  assert.equal(ord.taxPaisa, 0);
  assert.equal(ord.totalPaisa, 151200);
});
