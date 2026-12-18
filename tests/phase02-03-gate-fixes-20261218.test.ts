import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  getTenantPrinterCoreState,
  registerPrintDevice,
  resetTenantPrinterCoreState,
} from '../server/services/printer-core-engine.ts';

test('gate fix: existing KOT device cannot be renamed to JP80M_02DC via update', () => {
  const tenantId = `gate-fix-${Date.now()}`;
  const state = getTenantPrinterCoreState(tenantId);
  const ok = registerPrintDevice(state, {
    tenantId,
    branchId: 'branch-main',
    stableHardwareId: 'bt-kitchen-1',
    displayName: 'Kitchen KOT',
    transport: 'BLUETOOTH',
    purpose: 'KOT_KITCHEN',
    bluetoothName: 'JP80M_A6CF',
  });
  assert.equal(ok.ok, true);
  // Smuggle attempt: same hardware id, different purpose, forbidden name.
  const smuggle = registerPrintDevice(state, {
    tenantId,
    branchId: 'branch-main',
    stableHardwareId: 'bt-kitchen-1',
    displayName: 'Kitchen KOT',
    transport: 'BLUETOOTH',
    purpose: 'AUXILIARY',
    bluetoothName: 'JP80M_02DC',
  });
  // AUXILIARY update is allowed only if it does not leave a KOT device named
  // JP80M_02DC; purpose changes to AUXILIARY so it can never print KOT.
  const dev = state.devices.find((d) => d.stableHardwareId === 'bt-kitchen-1');
  assert.ok(dev);
  assert.ok(!(dev.purpose === 'KOT_KITCHEN' && dev.bluetoothName === 'JP80M_02DC'));
  if (smuggle.ok) assert.equal(dev.purpose, 'AUXILIARY');
  resetTenantPrinterCoreState(tenantId);
});

test('printer change: KOT registration requires a saved Bluetooth name, any admin-chosen name works', () => {
  const tenantId = `gate-fix2-${Date.now()}`;
  const state = getTenantPrinterCoreState(tenantId);
  const noName = registerPrintDevice(state, {
    tenantId,
    branchId: 'branch-main',
    stableHardwareId: 'bt-x',
    displayName: 'Kitchen',
    transport: 'BLUETOOTH',
    purpose: 'KOT_KITCHEN',
  });
  assert.equal(noName.ok, false);
  const wrong = registerPrintDevice(state, {
    tenantId,
    branchId: 'branch-main',
    stableHardwareId: 'bt-y',
    displayName: 'Kitchen',
    transport: 'BLUETOOTH',
    purpose: 'KOT_KITCHEN',
    bluetoothName: 'JP80M_02DC',
  });
  assert.equal(wrong.ok, true, 'admin-saved name JP80M_02DC bhi chalega agar admin ne wahi save kiya');
  resetTenantPrinterCoreState(tenantId);
});

test('gate fix: agent endpoints allowlisted in BOTH auth middlewares', () => {
  const server = fs.readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  const occurrences = server.split("'/agents/enroll'").length - 1;
  assert.ok(occurrences >= 2, `expected /agents/enroll in both middlewares, found ${occurrences}`);
  assert.ok(server.includes("p.startsWith('/agents/jobs/')"));
});

test('gate fix: printer-core router role-guards read/enqueue/station routes', () => {
  const router = fs.readFileSync(new URL('../server/routes/printer-core.ts', import.meta.url), 'utf8');
  assert.ok((router.match(/requireActorRole\(deps/g) || []).length >= 8);
});

test('gate fix: printer core state is durable-backed, not a bare Map', () => {
  const engine = fs.readFileSync(new URL('../server/services/printer-core-engine.ts', import.meta.url), 'utf8');
  assert.ok(engine.includes("new DurableTenantStore<TenantPrinterCoreState>('printer_core')"));
});

test('gate fix: windows agent has an enroll CLI', () => {
  const index = fs.readFileSync(new URL('../windows-print-agent/src/index.ts', import.meta.url), 'utf8');
  assert.ok(index.includes("process.argv[2] === 'enroll'"));
  assert.ok(index.includes('/api/v1/agents/enroll'));
});
