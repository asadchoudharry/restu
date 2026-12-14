import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { KdsTicket, MenuItem, Order } from '../src/types/rektrs.ts';
import { recomputeOrderItemsServerSide } from '../server/services/order-validation.ts';
import {
  buildCashEventJournalLines,
  computeAllDayPrepTotals,
  computeDenominationTotalPaisa,
  computeKdsTicketUrgency,
  recordReceiptReprint,
  resolveMenuItemBasePricePaisa,
  validateCloseZAuthorization,
} from '../server/services/enterprise-ops.ts';

const SAMPLE_CATALOG: MenuItem[] = [
  {
    id: 'item-burger',
    name: 'Smash Burger',
    category: 'Burgers',
    pricePaisa: 85_000,
    priceLevels: {
      DINE_IN: 85_000,
      TAKEAWAY: 80_000,
      DELIVERY: 95_000,
      VIP: 75_000,
    },
    station: 'Grill',
    barcode: '896100000001',
    soldOut86: false,
    recipe: [],
    prepMinutes: 8,
    portionSpec: '180g double beef patty, toasted brioche bun',
    prepSopSteps: ['Sear patties 90s/side', 'Melt cheddar', 'Rest 30s', 'Plate with fries'],
    modifierGroups: [
      {
        id: 'grp-addons',
        name: 'Add-Ons',
        minSelect: 0,
        maxSelect: 3,
        options: [{ id: 'mod-cheese', label: 'Extra Cheese', pricePaisa: 12_000 }],
      },
    ],
  },
  {
    id: 'item-karahi-86',
    name: 'Mutton Karahi',
    category: 'Karahi',
    pricePaisa: 120_000,
    station: 'Karahi',
    prepMinutes: 12,
    barcode: '896100000002',
    soldOut86: true,
    modifierGroups: [],
    recipe: [],
  },
];

// =========================================================================
// A. POINT OF SALE (POS)
// =========================================================================
test('POS: server rejects 86 sold-out items with 409 ITEM_SOLD_OUT_86', () => {
  const res = recomputeOrderItemsServerSide({
    items: [
      {
        lineId: 'oi-1',
        prepMinutes: 12,
        discountPaisa: 0,
        itemId: 'item-karahi-86',
        name: 'Mutton Karahi',
        qty: 1,
        unitPricePaisa: 120_000,
        station: 'Karahi',
        modifiers: [],
      },
    ],
    catalog: SAMPLE_CATALOG,
    branchName: 'Lahore Flagship',
    happyHourActive: false,
  });

  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.status, 409);
    assert.equal(res.error, 'ITEM_SOLD_OUT_86');
  }
});

test('POS: server resolves multi-tier priceLevels (DELIVERY / VIP) ignoring tampered client prices', () => {
  const deliveryRes = recomputeOrderItemsServerSide({
    items: [
      {
        lineId: 'oi-2',
        prepMinutes: 8,
        discountPaisa: 0,
        itemId: 'item-burger',
        name: 'Smash Burger',
        qty: 2,
        unitPricePaisa: 100, // tampered client price
        station: 'Grill',
        modifiers: [{ groupId: 'grp-addons', optionId: 'mod-cheese', label: 'Extra Cheese', pricePaisa: 0 }],
      },
    ],
    catalog: SAMPLE_CATALOG,
    branchName: 'Lahore Flagship',
    happyHourActive: false,
    priceLevel: 'DELIVERY',
  });

  assert.equal(deliveryRes.ok, true);
  if (deliveryRes.ok) {
    // (95,000 + 12,000) * 2 = 214,000
    assert.equal(deliveryRes.subtotalPaisa, 214_000);
    assert.equal(deliveryRes.sanitizedItems[0].unitPricePaisa, 107_000);
  }

  const vipBase = resolveMenuItemBasePricePaisa({
    item: SAMPLE_CATALOG[0],
    branchName: 'Lahore Flagship',
    happyHourActive: false,
    priceLevel: 'VIP',
  });
  assert.equal(vipBase, 75_000);
});

test('POS: recordReceiptReprint increments duplicate copy count without mutating financials', () => {
  const order = {
    id: 'ord-1',
    orderNumber: 'ORD-1001',
    totalPaisa: 150_000,
  } as Order;

  const first = recordReceiptReprint(order, 'Ali Cashier');
  assert.equal(first.isDuplicate, true);
  assert.equal(first.copyNumber, 1);
  assert.equal(order.reprintCount, 1);
  assert.equal(order.totalPaisa, 150_000);

  const second = recordReceiptReprint(order, 'Sara Manager');
  assert.equal(second.copyNumber, 2);
  assert.equal(order.reprintCount, 2);
  assert.equal(order.lastReprintedBy, 'Sara Manager');
});

// =========================================================================
// B. CASH MANAGEMENT
// =========================================================================
test('Cash: computeDenominationTotalPaisa accurately sums denominations and rejects invalid counts', () => {
  const okRes = computeDenominationTotalPaisa({ '5000': 2, '1000': 3, '500': 1, '100': 4, '50': 0 });
  assert.equal(okRes.ok, true);
  if (okRes.ok) {
    // (10,000 + 3,000 + 500 + 400) * 100 = 1,390,000 paisa
    assert.equal(okRes.totalPaisa, 1_390_000);
    assert.deepEqual(okRes.normalized, { '5000': 2, '1000': 3, '500': 1, '100': 4 });
  }

  const badCount = computeDenominationTotalPaisa({ '1000': -2 });
  assert.equal(badCount.ok, false);
  if (!badCount.ok) {
    assert.equal(badCount.error, 'INVALID_DENOMINATION_COUNT');
  }
});

test('Cash: buildCashEventJournalLines produces balanced double-entry journals for PAY_IN and PAY_OUT', () => {
  for (const type of ['PAY_IN', 'PAY_OUT'] as const) {
    const lines = buildCashEventJournalLines(type, 250_000);
    assert.equal(lines.length, 2);
    const totalDebit = lines.reduce((s, l) => s + l.debitPaisa, 0);
    const totalCredit = lines.reduce((s, l) => s + l.creditPaisa, 0);
    assert.equal(totalDebit, 250_000);
    assert.equal(totalCredit, 250_000);
  }
});

test('Cash: validateCloseZAuthorization blocks unauthorized roles and enforces Manager PIN above variance threshold', () => {
  const waiterAttempt = validateCloseZAuthorization({
    actorRole: 'WAITER',
    variancePaisa: 0,
    managerPinVerified: false,
  });
  assert.equal(waiterAttempt.ok, false);
  if (!waiterAttempt.ok) {
    assert.equal(waiterAttempt.status, 403);
    assert.equal(waiterAttempt.error, 'SHIFT_CLOSE_FORBIDDEN');
  }

  const highVarianceCashier = validateCloseZAuthorization({
    actorRole: 'CASHIER',
    variancePaisa: -120_000, // Rs -1,200 exceeds Rs 500 default threshold
    managerPinVerified: false,
  });
  assert.equal(highVarianceCashier.ok, false);
  if (!highVarianceCashier.ok) {
    assert.equal(highVarianceCashier.status, 403);
    assert.equal(highVarianceCashier.error, 'MANAGER_APPROVAL_REQUIRED_FOR_VARIANCE');
  }

  const approvedCashier = validateCloseZAuthorization({
    actorRole: 'CASHIER',
    variancePaisa: -120_000,
    managerPinVerified: true,
  });
  assert.equal(approvedCashier.ok, true);
});

// =========================================================================
// C & D. KDS PRIORITY, TIMERS, ALL-DAY PREP & ROUTE WIRING VERIFICATION
// =========================================================================
test('KDS: computeKdsTicketUrgency classifies ON_TIME/WARNING/DELAYED and prioritizes RUSH tickets', () => {
  const now = Date.parse('2026-12-14T12:15:00.000Z');
  const normalTicket: KdsTicket = {
    id: 'kds-1',
    orderId: 'o-1',
    orderNumber: 'ORD-1',
    channel: 'DINE_IN',
    status: 'ACTIVE',
    priority: 'NORMAL',
    targetPrepMinutes: 10,
    createdAt: '2026-12-14T12:03:00.000Z', // 12m elapsed -> DELAYED
    waiterOrCashier: 'Ali',
    stationFilter: 'Grill',
    elapsedSecondsOffset: 0,
    items: [{ lineId: 'i1', itemId: 'item-burger', name: 'Smash Burger', qty: 2, unitPricePaisa: 85_000, discountPaisa: 0, station: 'Grill', prepMinutes: 8, modifiers: [] }],
  };
  const rushTicket: KdsTicket = {
    id: 'kds-2',
    orderId: 'o-2',
    orderNumber: 'ORD-2',
    channel: 'TAKEAWAY',
    status: 'ACTIVE',
    priority: 'RUSH',
    targetPrepMinutes: 10,
    createdAt: '2026-12-14T12:12:00.000Z', // 3m elapsed -> ON_TIME but RUSH
    waiterOrCashier: 'Ali',
    stationFilter: 'Grill',
    elapsedSecondsOffset: 0,
    items: [{ lineId: 'i2', itemId: 'item-burger', name: 'Smash Burger', qty: 1, unitPricePaisa: 85_000, discountPaisa: 0, station: 'Grill', prepMinutes: 8, modifiers: [] }],
  };

  const uNormal = computeKdsTicketUrgency(normalTicket, now);
  const uRush = computeKdsTicketUrgency(rushTicket, now);

  assert.equal(uNormal.alertLevel, 'DELAYED');
  assert.equal(uNormal.overdueSeconds, 120);
  assert.equal(uRush.alertLevel, 'ON_TIME');
  assert.ok(uRush.sortWeight > uNormal.sortWeight, 'RUSH tickets must sort above delayed normal tickets');

  const totals = computeAllDayPrepTotals([normalTicket, rushTicket], 'Grill');
  assert.equal(totals.length, 1);
  assert.equal(totals[0].totalQty, 3);
  assert.equal(totals[0].ticketCount, 2);
  assert.equal(totals[0].rushQty, 1);
});

test('Server route contract: POS reprint, Cash Close-Z idempotency, Floor actions/NO_SHOW, and KDS priority/hold/summary are mounted', () => {
  const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf-8');
  assert.ok(serverSrc.includes("app.post('/api/v1/orders/:id/reprint'"));
  assert.ok(serverSrc.includes("app.use('/api/v1/orders/:id/reprint', tillRoles)"));
  assert.ok(serverSrc.includes('buildCashEventJournalLines(type, cleanAmt)'));
  assert.ok(serverSrc.includes('computeDenominationTotalPaisa(denominations)'));
  assert.ok(serverSrc.includes('validateCloseZAuthorization({'));
  assert.ok(serverSrc.includes("action === 'ASSIGN_WAITER'"));
  assert.ok(serverSrc.includes("action === 'REQUEST_BILL'"));
  assert.ok(serverSrc.includes("action === 'SEAT_WALKIN'"));
  assert.ok(serverSrc.includes("action === 'NO_SHOW'"));
  assert.ok(serverSrc.includes("broadcastTenantEvent(getActiveTenantId(), 'floor:table_updated'"));
  assert.ok(serverSrc.includes("app.post('/api/v1/kds/tickets/:id/priority'"));
  assert.ok(serverSrc.includes("app.post('/api/v1/kds/tickets/:id/hold'"));
  assert.ok(serverSrc.includes("app.get('/api/v1/kds/summary'"));
});
