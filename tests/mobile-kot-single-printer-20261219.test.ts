import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getTenantPrinterCoreState } from '../server/services/printer-core-engine.ts';
import {
  desktopPrintReady,
  enqueueDesktopOwnerJob,
  settleMobilePrintedKotJobs,
} from '../server/services/print-owner.ts';

// Assad 2026-12-19: sirf ek Bluetooth printer connected hai, saari KOT
// aur receipt usi par, teen slots usi par, fallback ON. Live saboot:
// desktop heartbeat purana, sirf Bill slot SLOT_OFF registered, Kitchen
// slot nahi — 28 KOT QUEUED atke rahe. Desktop ready ka matlab hai
// agent chal raha ho AUR ek printer connected ho; warna mobile KOT
// nikaale aur server par printed mark ho, duplicate na bane.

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
    agentVersion: '1.3.0',
    osPlatform: 'win32',
    heartbeatTtlSec: 90,
    lastHeartbeatAt: new Date(Date.now() - heartbeatAgeSec * 1000).toISOString(),
    enrolledAt: new Date().toISOString(),
  } as any);
  return state;
}

function seedDevice(state: any, tenantId: string, connected: boolean) {
  state.devices.push({
    id: `dev-${tenantId}`,
    tenantId,
    branchId: 'branch-main',
    stationId: `st-${tenantId}`,
    stableHardwareId: 'slot-bill',
    displayName: 'Bill Printer',
    transport: 'COM',
    purpose: 'BILL_DOCUMENT',
    active: true,
    transportConnected: connected,
    lastDisconnectReason: connected ? null : 'SLOT_OFF',
    lastHeartbeatAt: new Date().toISOString(),
    lastConnectedAt: connected ? new Date().toISOString() : null,
    heartbeatTtlSec: 90,
  } as any);
}

test('desktop ready nahi jab agent band ho (heartbeat purana)', () => {
  const state = seedStation('mkot-stale', 600);
  seedDevice(state, 'mkot-stale', true);
  assert.equal(desktopPrintReady('mkot-stale'), false);
});

test('desktop ready nahi jab agent chal raha ho lekin slot SLOT_OFF / koi printer connected na ho', () => {
  const state = seedStation('mkot-slot-off', 5);
  seedDevice(state, 'mkot-slot-off', false);
  assert.equal(desktopPrintReady('mkot-slot-off'), false);
});

test('desktop ready hai jab agent taaza ho aur ek printer connected ho (single printer, fallback)', () => {
  const state = seedStation('mkot-ready', 5);
  seedDevice(state, 'mkot-ready', true);
  assert.equal(desktopPrintReady('mkot-ready'), true);
});

test('mobile KOT printed mark: QUEUED durable job ACKED, CLAIMED ko haath nahi, doosra order mehfooz', () => {
  const tenantId = 'mkot-settle';
  const state = seedStation(tenantId, 600);
  enqueueDesktopOwnerJob({ tenantId, documentType: 'KOT', sourceId: 'ord-1:kitchen-1:#1', kitchenId: 'kitchen-1', payload: new Uint8Array([27, 64]) });
  enqueueDesktopOwnerJob({ tenantId, documentType: 'KOT', sourceId: 'ord-2:kitchen-1:#2', kitchenId: 'kitchen-1', payload: new Uint8Array([27, 64]) });
  enqueueDesktopOwnerJob({ tenantId, documentType: 'KOT', sourceId: 'ord-1:kitchen-1:#1:reprint-9', kitchenId: 'kitchen-1', payload: new Uint8Array([27, 64]) });
  state.jobs[2].state = 'CLAIMED';
  const settled = settleMobilePrintedKotJobs(tenantId, 'ord-1');
  assert.equal(settled, 1);
  assert.equal(state.jobs[0].state, 'ACKED');
  assert.equal(state.jobs[0].resolvedBy, 'MOBILE_PRINTER');
  assert.equal(state.jobs[1].state, 'QUEUED');
  assert.equal(state.jobs[2].state, 'CLAIMED');
});
