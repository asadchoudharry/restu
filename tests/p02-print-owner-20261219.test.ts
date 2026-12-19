import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getTenantPrinterCoreState, claimNextPrintJob } from '../server/services/printer-core-engine.ts';
import {
  buildKotEscPos,
  desktopAgentRunning,
  enqueueDesktopOwnerJob,
} from '../server/services/print-owner.ts';

// P02 print ka ek malik (owner contract 2026-12-19): sirf desktop app
// print karega, ek job ek record, UNKNOWN dobara poora print nahi.

function seedStation(tenantId: string, heartbeatAgeSec = 5) {
  const state = getTenantPrinterCoreState(tenantId);
  state.stations.push({
    id: `st-${tenantId}`,
    tenantId,
    branchId: 'branch-main',
    stationName: 'Cashier PC',
    tokenHash: 'x',
    lanSharedSecret: 'y',
    status: 'ENROLLED',
    agentVersion: '1.2.6',
    osPlatform: 'win32',
    heartbeatTtlSec: 90,
    lastHeartbeatAt: new Date(Date.now() - heartbeatAgeSec * 1000).toISOString(),
    enrolledAt: new Date().toISOString(),
  } as any);
  return state;
}

const kotItems = [
  { lineId: 'l1', itemId: 'MENU-1', name: 'Karahi', urduName: 'کڑاہی', qty: 2, unitPricePaisa: 100000, station: 'Karahi', modifiers: [] },
] as any[];

test('KOT payload: boxed qty, table, Urdu naam shamil', () => {
  const bytes = buildKotEscPos({
    orderNumber: '#2001', channel: 'DINE_IN', tableName: 'Table 1',
    waiterOrCashier: 'Waiter', kitchenName: 'Kitchen 1', items: kotItems, branchName: 'Main',
  });
  const text = new TextDecoder().decode(bytes);
  assert.match(text, /\[ 2 x\] Karahi/);
  assert.match(text, /Table Table 1/);
  assert.match(text, /کڑاہی/);
});

test('enrolled agent ho to durable job banta hai, dobara enqueue duplicate nahi', () => {
  const tenantId = 'p02-test-a';
  const state = seedStation(tenantId);
  const payload = buildKotEscPos({
    orderNumber: '#2002', channel: 'DINE_IN', waiterOrCashier: 'Waiter',
    kitchenName: 'Kitchen 1', items: kotItems, branchName: 'Main',
  });
  const first = enqueueDesktopOwnerJob({ tenantId, documentType: 'KOT', sourceId: 'ord1:kitchen-1:#2002', kitchenId: 'kitchen-1', kitchenName: 'Kitchen 1', payload });
  const second = enqueueDesktopOwnerJob({ tenantId, documentType: 'KOT', sourceId: 'ord1:kitchen-1:#2002', kitchenId: 'kitchen-1', kitchenName: 'Kitchen 1', payload });
  assert.equal(first.enqueued, true);
  assert.equal(second.deduplicated, true);
  assert.equal(state.jobs.length, 1);
  assert.equal(state.jobs[0].branchId, 'branch-main');
});

test('enrolled agent na ho to durable job nahi banta (legacy rasta mehfooz)', () => {
  const result = enqueueDesktopOwnerJob({
    tenantId: 'p02-test-none', documentType: 'KOT', sourceId: 'x',
    payload: new Uint8Array([1, 2, 3]),
  });
  assert.equal(result.enqueued, false);
  assert.equal(result.reason, 'NO_ENROLLED_AGENT');
});

test('agent running sirf taaza heartbeat par sach hai', () => {
  seedStation('p02-test-fresh', 5);
  seedStation('p02-test-stale', 600);
  assert.equal(desktopAgentRunning('p02-test-fresh'), true);
  assert.equal(desktopAgentRunning('p02-test-stale'), false);
  assert.equal(desktopAgentRunning('p02-test-none'), false);
});

test('UNKNOWN job kabhi auto claim nahi hota (aadha print dobara nahi)', () => {
  const tenantId = 'p02-test-unknown';
  const state = seedStation(tenantId);
  enqueueDesktopOwnerJob({
    tenantId, documentType: 'KOT', sourceId: 'ord9:kitchen-1:#2009',
    kitchenId: 'kitchen-1', payload: new Uint8Array([27, 64]),
  });
  state.jobs[0].state = 'UNKNOWN';
  const claim = claimNextPrintJob(state, {
    branchId: 'branch-main', stationId: `st-${tenantId}`, connectedDeviceIds: [],
  });
  assert.equal(claim.job, null);
});
