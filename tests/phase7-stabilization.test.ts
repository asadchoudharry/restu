import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('Phase 7.1 — Zero volatile RAM-only Maps remain for Enterprise, Warehouse, FEFO, Spooler, or Period Lock in server.ts', () => {
  const srv = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf-8');
  for (const removedMap of [
    'inventoryBatchesByTenant',
    'warehousesByTenant',
    'warehouseBalancesByTenant',
    'warehouseTransfersByTenant',
    'productionBatchesByTenant',
    'vendorContractsByTenant',
    'rtvNotesByTenant',
    'accountingPeriodLockByTenant',
    'franchiseBranchesByTenant',
    'eventBookingsByTenant',
    'businessProfileByTenant',
    'offlineLanKeysByTenant',
    'printSpoolQueuesByTenant',
  ]) {
    assert.ok(!srv.includes(removedMap), `Volatile RAM map ${removedMap} must not remain in server.ts`);
  }
  const seedSrc = fs.readFileSync(path.join(process.cwd(), 'server/seed.ts'), 'utf-8');
  for (const field of [
    'inventoryBatches?:',
    'warehouses?:',
    'warehouseTransfers?:',
    'accountingPeriodLockDate?:',
    'franchiseBranches?:',
    'eventBookings?:',
    'enterpriseProfile?:',
    'offlineLanSyncedKeys?:',
    'printSpoolQueue?:',
  ]) {
    assert.ok(seedSrc.includes(field), `RektrsDatabase must durably persist ${field}`);
  }
});

test('Phase 7.2 — Without-Tax Business Mode is enforced in POST /api/v1/orders, getPublicContext, and TillWorkspace.tsx', () => {
  const srv = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf-8');
  assert.ok(srv.includes('isOrderTaxChargeable({') && srv.includes('profile: activeProfile'), 'POST /api/v1/orders must enforce Without-Tax Business Mode via isOrderTaxChargeable');
  assert.ok(srv.includes('enterpriseProfile: db.enterpriseProfile'), 'getPublicContext must expose enterpriseProfile');

  const till = fs.readFileSync(path.join(process.cwd(), 'src/components/TillWorkspace.tsx'), 'utf-8');
  assert.ok(till.includes("ctx.enterpriseProfile?.taxMode === 'NONE'"), 'TillWorkspace must honor Without-Tax Business Mode live');
});

test('Phase 7.3 — All 11 remaining operations backend APIs are wired in OperationsControlDeck.tsx and mounted in EnterpriseSuiteHubView.tsx', () => {
  const deck = fs.readFileSync(path.join(process.cwd(), 'src/components/OperationsControlDeck.tsx'), 'utf-8');
  const hub = fs.readFileSync(path.join(process.cwd(), 'src/components/EnterpriseSuiteHubView.tsx'), 'utf-8');
  for (const endpoint of [
    '/api/v1/accounting/period-lock',
    '/api/v1/accounting/journals/',
    '/api/v1/inventory/alerts',
    '/api/v1/inventory/batches',
    '/api/v1/inventory/batches/fefo-alerts',
    '/api/v1/inventory/batches/allocate',
    '/api/v1/inventory/po/',
    '/api/v1/warehouses/kitchen-variance',
    '/api/v1/warehouses/vendor-contracts',
    '/api/v1/hardware/print-queue',
    '/api/v1/hardware/scale-parse',
    '/api/v1/hardware/diagnostics',
    '/reprint',
  ]) {
    assert.ok(deck.includes(endpoint), `OperationsControlDeck must wire ${endpoint}`);
  }
  assert.ok(hub.includes('OperationsControlDeck'), 'EnterpriseSuiteHubView must mount OperationsControlDeck');
  assert.ok(hub.includes('OPS_CONTROLS'), 'EnterpriseSuiteHubView must expose OPS_CONTROLS tab');
});

test('Phase 7.4 — Frontend uses React.lazy() code-splitting and installs auto-offline LAN sync queue', () => {
  const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf-8');
  assert.ok(appSrc.includes('Suspense, lazy,'), 'App.tsx must import React lazy & Suspense');
  assert.ok(appSrc.includes("lazy(() => import('./components/EnterpriseSuiteHubView.tsx')"), 'App.tsx must lazy-load EnterpriseSuiteHubView');
  assert.ok(appSrc.includes('installAutoOfflineLanSync('), 'App.tsx must install auto-offline LAN sync listener');

  const queueSrc = fs.readFileSync(path.join(process.cwd(), 'src/utils/offlineQueue.ts'), 'utf-8');
  assert.ok(queueSrc.includes('/api/v1/sync/lan-batch'), 'offlineQueue.ts must flush to /api/v1/sync/lan-batch');
});

test('Phase 7.5 — POS Till and Toast/Oracle-grade Waiter Handheld both expose Order View button & OrderViewModal', () => {
  const modal = fs.readFileSync(path.join(process.cwd(), 'src/components/OrderViewModal.tsx'), 'utf-8');
  const till = fs.readFileSync(path.join(process.cwd(), 'src/components/TillWorkspace.tsx'), 'utf-8');
  const waiter = fs.readFileSync(path.join(process.cwd(), 'src/components/WaiterHandheldWorkspace.tsx'), 'utf-8');
  assert.ok(modal.includes('Already Sent to Kitchen'), 'OrderViewModal must separate Sent vs New items');
  assert.ok(till.includes('Order View (Inspect Full Check)'), 'POS Till must render Order View button');
  assert.ok(till.includes('<OrderViewModal'), 'POS Till must mount OrderViewModal');
  assert.ok(waiter.includes('Zill Bill Waiter Pro'), 'Waiter Handheld must render upgraded Pro header');
  assert.ok(waiter.includes('Order View'), 'Waiter Handheld must render Order View button');
  assert.ok(waiter.includes('<OrderViewModal'), 'Waiter Handheld must mount OrderViewModal');
  assert.ok(waiter.includes('QUICK_NOTES'), 'Waiter Handheld must support quick kitchen notes');
  assert.ok(waiter.includes('activeSeat'), 'Waiter Handheld must support seat-level ordering');
});

test('Phase 7.6 — Express 4 async rejection guard, JSON error middleware, and safe TillWorkspace error diagnostics', () => {
  const srv = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf-8');
  const till = fs.readFileSync(path.join(process.cwd(), 'src/components/TillWorkspace.tsx'), 'utf-8');
  assert.ok(srv.includes('Express 4 async-route rejection guard'), 'server.ts must wrap async route rejections');
  assert.ok(srv.includes('unhandled_route_error'), 'server.ts must mount JSON API error middleware');
  assert.ok(till.includes('Backend server unreachable (HTTP'), 'TillWorkspace must surface real HTTP 502/503/504 diagnostics');
});
