import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  kitchenWithPrinter,
  resolveKotPrinter,
} from '../src/lib/hardware-hub.ts';
import {
  claimNextPrintJob,
  enqueueDurablePrintJob,
  getTenantPrinterCoreState,
  registerPrintDevice,
  resetTenantPrinterCoreState,
} from '../server/services/printer-core-engine.ts';
import type { KitchenProfile, PrinterProfile } from '../src/types/rektrs.ts';

const printers: PrinterProfile[] = [
  { id: 'p-usb', name: 'POS Receipt Printer', kind: 'RECEIPT', transport: 'USB', enabled: true },
  { id: 'p-k1', name: 'Kitchen 1 KOT Printer', kind: 'KOT', transport: 'BLUETOOTH', bluetoothPrinterName: 'KITCHEN-ONE-BT', enabled: true },
  { id: 'p-k2', name: 'Kitchen 2 KOT Printer', kind: 'KOT', transport: 'BLUETOOTH', bluetoothPrinterName: 'KITCHEN-TWO-BT', enabled: true },
];
const kitchen1: KitchenProfile = { id: 'kitchen-1', name: 'Kitchen 1', stations: ['Grill'], output: 'KOT', kotTransport: 'BLUETOOTH', printerId: 'p-k1', bluetoothPrinterName: 'OLD-CEMENTED', enabled: true };
const kitchen2: KitchenProfile = { id: 'kitchen-2', name: 'Kitchen 2', stations: ['Karahi'], output: 'KOT', kotTransport: 'BLUETOOTH', printerId: 'p-k2', enabled: true };

test('printer change: har kitchen ka KOT sirf usi ke admin-saved printer par', () => {
  assert.equal(resolveKotPrinter(printers, {}, [kitchen1, kitchen2], kitchen1)?.bluetoothPrinterName, 'KITCHEN-ONE-BT');
  assert.equal(resolveKotPrinter(printers, {}, [kitchen1, kitchen2], kitchen2)?.bluetoothPrinterName, 'KITCHEN-TWO-BT');
  // Owner ne kitchen printer USB set kiya ho to wahi primary hai
  // (fallback default ON). Fallback OFF ho to purana sakht rule: null.
  const broken = printers.map((p) => (p.id === 'p-k1' ? { ...p, transport: 'USB' as const } : p));
  assert.equal(resolveKotPrinter(broken, {}, [kitchen1, kitchen2], kitchen1)?.id, 'p-k1');
  assert.equal(resolveKotPrinter(broken, { printerFallbackEnabled: false }, [kitchen1, kitchen2], kitchen1), null);
});

test('printer change: kitchenWithPrinter purana naam wapas nahi lata', () => {
  const synced = kitchenWithPrinter(kitchen1, printers);
  assert.equal(synced.bluetoothPrinterName, 'KITCHEN-ONE-BT');
  const cleared = kitchenWithPrinter(kitchen1, printers.map((p) => (p.id === 'p-k1' ? { ...p, bluetoothPrinterName: undefined } : p)));
  assert.equal(cleared.bluetoothPrinterName, undefined);
});

test('printer change: server par do KOT printer alag naam, claim kitchen-wise', () => {
  const tenantId = `printer-change-${Date.now()}`;
  resetTenantPrinterCoreState(tenantId);
  const state = getTenantPrinterCoreState(tenantId);
  const base = { tenantId, branchId: 'branch-main', transport: 'BLUETOOTH' as const, purpose: 'KOT_KITCHEN' as const };
  const d1 = registerPrintDevice(state, { ...base, stableHardwareId: 'bt-k1', displayName: 'Kitchen 1', kitchenId: 'kitchen-1', bluetoothName: 'KITCHEN-ONE-BT' });
  const d2 = registerPrintDevice(state, { ...base, stableHardwareId: 'bt-k2', displayName: 'Kitchen 2', kitchenId: 'kitchen-2', bluetoothName: 'KITCHEN-TWO-BT' });
  assert.equal(d1.ok, true);
  assert.equal(d2.ok, true);
  if (!d1.ok || !d2.ok) return;
  for (const d of [d1.device, d2.device]) {
    d.transportConnected = true;
    d.lastHeartbeatAt = new Date().toISOString();
  }
  // Admin naam change karke save kare to wahi rehta hai.
  const changed = registerPrintDevice(state, { ...base, stableHardwareId: 'bt-k1', displayName: 'Kitchen 1', kitchenId: 'kitchen-1', bluetoothName: 'NEW-KITCHEN-PRINTER' });
  assert.equal(changed.ok, true);
  if (changed.ok) assert.equal(changed.device.bluetoothName, 'NEW-KITCHEN-PRINTER');

  const job = enqueueDurablePrintJob(state, {
    tenantId, branchId: 'branch-main', documentType: 'KOT', sourceId: 'ORD-K2',
    kitchenId: 'kitchen-2', payloadBase64: Buffer.from('KOT').toString('base64'),
  });
  assert.equal(job.ok, true);
  const claimed = claimNextPrintJob(state, {
    branchId: 'branch-main', stationId: 'cashier',
    connectedDeviceIds: [d1.device.id, d2.device.id],
  });
  assert.equal(claimed.job?.targetDeviceId, d2.device.id, 'Kitchen 2 ka KOT Kitchen 1 ke printer par nahi jana chahiye');
  resetTenantPrinterCoreState(tenantId);
});

test('printer change: ek device bill+KOT dono par fallback ON mein chal sakta hai, OFF mein 409', () => {
  const tenantId = `printer-conflict-${Date.now()}`;
  resetTenantPrinterCoreState(tenantId);
  const state = getTenantPrinterCoreState(tenantId);
  const kot = registerPrintDevice(state, {
    tenantId, branchId: 'branch-main', stableHardwareId: 'bt-shared', displayName: 'Kitchen',
    transport: 'BLUETOOTH', purpose: 'KOT_KITCHEN', bluetoothName: 'SHARED-BT',
  });
  assert.equal(kot.ok, true);
  const bill = registerPrintDevice(state, {
    tenantId, branchId: 'branch-main', stableHardwareId: 'bt-shared-2', displayName: 'Receipt BT',
    transport: 'BLUETOOTH', purpose: 'BILL_DOCUMENT', bluetoothName: 'SHARED-BT',
  });
  assert.equal(bill.ok, true, 'fallback default ON: ek device bill aur KOT dono par lag sakta hai');
  const billOff = registerPrintDevice(state, {
    tenantId, branchId: 'branch-main', stableHardwareId: 'bt-shared-3', displayName: 'Receipt BT 2',
    transport: 'BLUETOOTH', purpose: 'BILL_DOCUMENT', bluetoothName: 'SHARED-BT', fallbackEnabled: false,
  });
  assert.equal(billOff.ok, false);
  if (!billOff.ok) assert.equal(billOff.error, 'DEVICE_PURPOSE_CONFLICT');
  resetTenantPrinterCoreState(tenantId);
});

test('printer change: UI mein Change Printer tamam devices dikhata aur save karta hai', () => {
  const hub = fs.readFileSync(new URL('../src/lib/hardware-hub.ts', import.meta.url), 'utf8');
  const view = fs.readFileSync(new URL('../src/components/HardwareHubView.tsx', import.meta.url), 'utf8');
  assert.ok(hub.includes('acceptAllDevices: true'), 'change mode mein tamam Bluetooth devices');
  assert.ok(view.includes('Change Printer'));
  assert.ok(view.includes('pairPrinter(printer, true)'));
  assert.ok(view.includes('saveKitchens(kitchens, nextPrinters)'), 'pair/change ke baad server save');
  assert.ok(view.includes('duplicateBtNames'), 'ek device do jagah warning');
});
