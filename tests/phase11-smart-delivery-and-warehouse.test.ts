import test from 'node:test';
import assert from 'node:assert/strict';
import { pickBestAvailableRider, assignRiderToOrder } from '../server/services/smart-delivery.ts';
import type { Order, Rider } from '../src/types/rektrs.ts';

test('Phase 11: pickBestAvailableRider picks AVAILABLE rider with lowest COD float and zone match, ignoring OFF_DUTY', () => {
  const riders: Rider[] = [
    {
      id: 'r-off',
      name: 'Off Duty Rider',
      phone: '0300-0000001',
      status: 'OFF_DUTY',
      openingFloatPaisa: 100000,
      codCollectedPaisa: 0,
      assignedOrderIds: [],
    },
    {
      id: 'r-busy',
      name: 'Busy Rider',
      phone: '0300-0000002',
      status: 'ON_DELIVERY',
      openingFloatPaisa: 100000,
      codCollectedPaisa: 50000,
      assignedOrderIds: ['ord-1'],
      zone: 'Gulberg',
    },
    {
      id: 'r-avail-high-cod',
      name: 'Available High COD',
      phone: '0300-0000003',
      status: 'AVAILABLE',
      openingFloatPaisa: 100000,
      codCollectedPaisa: 400000,
      assignedOrderIds: [],
      zone: 'DHA',
    },
    {
      id: 'r-avail-best',
      name: 'Available Gulberg Rider',
      phone: '0300-0000004',
      status: 'AVAILABLE',
      openingFloatPaisa: 100000,
      codCollectedPaisa: 20000,
      assignedOrderIds: [],
      zone: 'Gulberg',
      bikePlate: 'LHR-786',
    },
  ];

  const picked = pickBestAvailableRider(riders, { preferredZone: 'Gulberg III · 2.1 km' });
  assert.ok(picked);
  assert.equal(picked.rider.id, 'r-avail-best');
  assert.match(picked.reason, /Available now/);
  assert.match(picked.reason, /Zone match/);
});

test('Phase 11: assignRiderToOrder updates rider COD float and queues Sendqon WhatsApp alerts for rider and customer', () => {
  const rider: Rider = {
    id: 'r-1',
    name: 'Bilal Rider',
    phone: '0300-5551234',
    bikePlate: 'LEB-4421',
    status: 'AVAILABLE',
    openingFloatPaisa: 50000,
    codCollectedPaisa: 0,
    assignedOrderIds: [],
  };
  const order = {
    id: 'ord-999',
    orderNumber: '#999',
    channel: 'DELIVERY',
    customerName: 'Usman Tariq',
    deliveryZone: 'Gulberg III',
    totalPaisa: 245000,
    tenders: [{ method: 'CASH', amountPaisa: 245000 }],
  } as unknown as Order;

  const audits: string[] = [];
  const waMessages: Array<{ recipientPhone: string; eventType: string; messageBody: string }> = [];

  const result = assignRiderToOrder({
    order,
    rider,
    autoAssigned: true,
    etaMinutes: 25,
    actorName: 'POS Cashier',
    customerPhone: '0321-9988776',
    addAudit: (_a, _r, action, details) => audits.push(`${action}: ${details}`),
    queueSendqon: (p) => waMessages.push(p),
  });

  assert.equal(order.riderId, 'r-1');
  assert.equal(rider.status, 'ON_DELIVERY');
  assert.equal(rider.codCollectedPaisa, 245000);
  assert.ok(rider.assignedOrderIds.includes('ord-999'));
  assert.equal(result.customerNotified, true);
  assert.equal(waMessages.length, 2);
  assert.equal(waMessages[0].eventType, 'RIDER_DISPATCH');
  assert.equal(waMessages[1].eventType, 'CUSTOMER_DELIVERY_ETA');
  assert.match(waMessages[1].messageBody, /LEB-4421/);
  assert.match(audits[0], /RIDER_AUTO_DISPATCHED/);
});
