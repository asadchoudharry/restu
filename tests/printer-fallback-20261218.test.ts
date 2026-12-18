import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  isPrinterFallbackEnabled,
  kitchenWithPrinter,
  resolveKotPrinter,
  resolvePrintRouting,
  resolveReceiptPrinter,
  resolveZReportPrinter,
} from '../src/lib/hardware-hub.ts';
import {
  claimNextPrintJob,
  enqueueDurablePrintJob,
  failDurablePrintJob,
  getTenantPrinterCoreState,
  isDeviceAuthorizedForDocument,
  recordPrintSendIntent,
  registerPrintDevice,
  resetTenantPrinterCoreState,
  setPrinterFallbackEnabled,
} from '../server/services/printer-core-engine.ts';
import { PrinterTransportManager } from '../windows-print-agent/src/transports.ts';
import type { KitchenProfile, PrinterProfile } from '../src/types/rektrs.ts';

const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const printers: PrinterProfile[] = [
  { id: 'p-usb', name: 'POS Receipt Printer', kind: 'RECEIPT', transport: 'USB', enabled: true },
  { id: 'p-bt', name: 'Kitchen 1 KOT Printer', kind: 'KOT', transport: 'BLUETOOTH', bluetoothPrinterName: 'KITCHEN-BT', enabled: true },
  { id: 'p-lan', name: 'Bar LAN Printer', kind: 'ANY', transport: 'LAN', ip: '192.168.1.50', port: 9100, enabled: true },
];
const kitchen: KitchenProfile = {
  id: 'kitchen-1', name: 'Kitchen 1', stations: ['Grill'], output: 'KOT',
  kotTransport: 'BLUETOOTH', printerId: 'p-bt', bluetoothPrinterName: 'KITCHEN-BT', enabled: true,
};

test('fallback setting default ON, resolvePrintRouting mein save hoti hai', () => {
  assert.equal(isPrinterFallbackEnabled(undefined), true);
  assert.equal(resolvePrintRouting(null, printers).printerFallbackEnabled, true);
  assert.equal(resolvePrintRouting({ printerFallbackEnabled: false }, printers).printerFallbackEnabled, false);
});

test('web primary: owner-set printer pehle, transport jo bhi ho', () => {
  assert.equal(resolveReceiptPrinter(printers, { receiptPrinterId: 'p-bt' }, [kitchen])?.id, 'p-bt');
  assert.equal(resolveZReportPrinter(printers, { zReportPrinterId: 'p-lan' }, [kitchen])?.id, 'p-lan');
  const usbKitchen = { ...kitchen, printerId: 'p-usb', kotTransport: 'USB' as const };
  assert.equal(resolveKotPrinter(printers, {}, [usbKitchen], usbKitchen)?.id, 'p-usb');
  assert.equal(kitchenWithPrinter(usbKitchen, printers).kotTransport, 'USB');
  // Fallback OFF: purana sakht rule wapas.
  assert.equal(resolveKotPrinter(printers, { printerFallbackEnabled: false }, [usbKitchen], usbKitchen), null);
  assert.equal(resolveZReportPrinter(printers, { zReportPrinterId: 'p-bt', printerFallbackEnabled: false }, [kitchen])?.id, 'p-usb');
});

function serverState(suffix: string) {
  const tenantId = `fallback-${suffix}-${Date.now()}`;
  resetTenantPrinterCoreState(tenantId);
  return { tenantId, state: getTenantPrinterCoreState(tenantId) };
}

function addDevice(
  state: ReturnType<typeof getTenantPrinterCoreState>,
  tenantId: string,
  params: Parameters<typeof registerPrintDevice>[1]
) {
  const res = registerPrintDevice(state, params);
  assert.equal(res.ok, true, JSON.stringify(res));
  if (!res.ok) throw new Error('register failed');
  res.device.transportConnected = true;
  res.device.lastHeartbeatAt = new Date().toISOString();
  res.device.lastConnectedAt = res.device.lastHeartbeatAt;
  return res.device;
}

test('server claim: bill Bluetooth fallback par, KOT USB fallback par, naam record', () => {
  const { tenantId, state } = serverState('claim');
  const bt = addDevice(state, tenantId, {
    tenantId, branchId: 'branch-main', stableHardwareId: 'bt-1', displayName: 'Kitchen BT',
    transport: 'BLUETOOTH', purpose: 'KOT_KITCHEN', kitchenId: 'kitchen-1', bluetoothName: 'KITCHEN-BT',
  });
  const bill = enqueueDurablePrintJob(state, {
    tenantId, branchId: 'branch-main', documentType: 'BILL', sourceId: 'ORD-1',
    payloadBase64: Buffer.from('BILL').toString('base64'),
  });
  assert.equal(bill.ok, true);
  const claimedBill = claimNextPrintJob(state, {
    branchId: 'branch-main', stationId: 'cashier', connectedDeviceIds: [bt.id],
  });
  assert.equal(claimedBill.job?.targetDeviceId, bt.id);
  assert.equal(claimedBill.job?.usedFallback, true);
  assert.equal(claimedBill.job?.printedOnPrinterName, 'Kitchen BT');
  assert.equal(claimedBill.job?.printedOnTransport, 'BLUETOOTH');

  const { tenantId: t2, state: s2 } = serverState('kot-usb');
  const usb = addDevice(s2, t2, {
    tenantId: t2, branchId: 'branch-main', stableHardwareId: 'usb-1', displayName: 'POS USB',
    transport: 'USB', purpose: 'BILL_DOCUMENT',
  });
  enqueueDurablePrintJob(s2, {
    tenantId: t2, branchId: 'branch-main', documentType: 'KOT', sourceId: 'ORD-2',
    kitchenId: 'kitchen-1', payloadBase64: Buffer.from('KOT').toString('base64'),
  });
  const claimedKot = claimNextPrintJob(s2, {
    branchId: 'branch-main', stationId: 'cashier', connectedDeviceIds: [usb.id],
  });
  assert.equal(claimedKot.job?.targetDeviceId, usb.id);
  assert.equal(claimedKot.job?.usedFallback, true);
  assert.equal(claimedKot.job?.printedOnTransport, 'USB');
  resetTenantPrinterCoreState(tenantId);
  resetTenantPrinterCoreState(t2);
});

test('server claim: primary connected ho to fallback kabhi nahi; OFF ho to queue', () => {
  const { tenantId, state } = serverState('primary');
  const usb = addDevice(state, tenantId, {
    tenantId, branchId: 'branch-main', stableHardwareId: 'usb-1', displayName: 'POS USB',
    transport: 'USB', purpose: 'BILL_DOCUMENT',
  });
  const bt = addDevice(state, tenantId, {
    tenantId, branchId: 'branch-main', stableHardwareId: 'bt-1', displayName: 'Kitchen BT',
    transport: 'BLUETOOTH', purpose: 'KOT_KITCHEN', bluetoothName: 'KITCHEN-BT',
  });
  enqueueDurablePrintJob(state, {
    tenantId, branchId: 'branch-main', documentType: 'Z_REPORT', sourceId: 'Z-1',
    payloadBase64: Buffer.from('Z').toString('base64'),
  });
  const claimed = claimNextPrintJob(state, {
    branchId: 'branch-main', stationId: 'cashier', connectedDeviceIds: [bt.id, usb.id],
  });
  assert.equal(claimed.job?.targetDeviceId, usb.id);
  assert.equal(claimed.job?.usedFallback, false);

  // OFF: bill sirf USB, KOT sirf kitchen Bluetooth.
  setPrinterFallbackEnabled(state, false);
  enqueueDurablePrintJob(state, {
    tenantId, branchId: 'branch-main', documentType: 'BILL', sourceId: 'ORD-OFF',
    payloadBase64: Buffer.from('BILL').toString('base64'),
  });
  const offClaim = claimNextPrintJob(state, {
    branchId: 'branch-main', stationId: 'cashier', connectedDeviceIds: [bt.id],
  });
  assert.equal(offClaim.job, null);
  assert.match(offClaim.waitingReason || '', /fallback is OFF/);
  assert.equal(isDeviceAuthorizedForDocument(bt, 'BILL', { fallbackEnabled: false }).ok, false);
  assert.equal(isDeviceAuthorizedForDocument(bt, 'BILL').ok, true);
  resetTenantPrinterCoreState(tenantId);
});

test('server register: ON mein bill BT/LAN aur KOT USB, OFF mein sakht lock', () => {
  const { tenantId, state } = serverState('register');
  assert.equal(registerPrintDevice(state, {
    tenantId, branchId: 'branch-main', stableHardwareId: 'bt-bill', displayName: 'Receipt BT',
    transport: 'BLUETOOTH', purpose: 'BILL_DOCUMENT', bluetoothName: 'RECEIPT-BT',
  }).ok, true);
  assert.equal(registerPrintDevice(state, {
    tenantId, branchId: 'branch-main', stableHardwareId: 'usb-kot', displayName: 'Kitchen USB',
    transport: 'USB', purpose: 'KOT_KITCHEN', kitchenId: 'kitchen-1',
  }).ok, true);
  assert.equal(registerPrintDevice(state, {
    tenantId, branchId: 'branch-main', stableHardwareId: 'lan-bill', displayName: 'Receipt LAN',
    transport: 'LAN_9100', purpose: 'BILL_DOCUMENT', lanHost: '192.168.1.60', lanPort: 9100,
  }).ok, true);
  const off = registerPrintDevice(state, {
    tenantId, branchId: 'branch-main', stableHardwareId: 'bt-bill-2', displayName: 'Receipt BT 2',
    transport: 'BLUETOOTH', purpose: 'BILL_DOCUMENT', bluetoothName: 'RECEIPT-BT-2', fallbackEnabled: false,
  });
  assert.equal(off.ok, false);
  resetTenantPrinterCoreState(tenantId);
});

test('duplicate guard: send-intent ke baad fail = UNKNOWN, fallback claim kabhi nahi', () => {
  const { tenantId, state } = serverState('unknown');
  const usb = addDevice(state, tenantId, {
    tenantId, branchId: 'branch-main', stableHardwareId: 'usb-1', displayName: 'POS USB',
    transport: 'USB', purpose: 'BILL_DOCUMENT',
  });
  const bt = addDevice(state, tenantId, {
    tenantId, branchId: 'branch-main', stableHardwareId: 'bt-1', displayName: 'Kitchen BT',
    transport: 'BLUETOOTH', purpose: 'KOT_KITCHEN', bluetoothName: 'KITCHEN-BT',
  });
  enqueueDurablePrintJob(state, {
    tenantId, branchId: 'branch-main', documentType: 'BILL', sourceId: 'ORD-UNK',
    payloadBase64: Buffer.from('BILL').toString('base64'),
  });
  const claimed = claimNextPrintJob(state, {
    branchId: 'branch-main', stationId: 'cashier', connectedDeviceIds: [usb.id, bt.id],
  });
  assert.ok(claimed.job?.leaseToken);
  const intent = recordPrintSendIntent(state, {
    jobId: claimed.job!.id, leaseToken: claimed.job!.leaseToken!, stationId: 'cashier',
  });
  assert.equal(intent.ok, true);
  const failed = failDurablePrintJob(state, {
    jobId: claimed.job!.id, leaseToken: claimed.job!.leaseToken!, stationId: 'cashier',
    error: 'disconnect mid-print',
  });
  assert.equal(failed.ok, true);
  if (failed.ok) assert.equal(failed.job.state, 'UNKNOWN');
  const reclaim = claimNextPrintJob(state, {
    branchId: 'branch-main', stationId: 'cashier', connectedDeviceIds: [usb.id, bt.id],
  });
  assert.equal(reclaim.job, null, 'UNKNOWN job fallback par dobara nahi jana chahiye');
  resetTenantPrinterCoreState(tenantId);
});

test('windows agent transports: primary pehle, fallback ON par doosra, OFF par sirf primary', async () => {
  const connected = new Set(['bt-1']);
  const manager = new PrinterTransportManager({
    driver: {
      async probe(printer) {
        return connected.has(printer.stableHardwareId)
          ? { connected: true }
          : { connected: false, reason: 'OFF' };
      },
      async write() {},
    },
  });
  manager.registerPrinter({
    stableHardwareId: 'usb-1', displayName: 'POS USB', transport: 'USB', purpose: 'BILL_DOCUMENT', comPort: 'COM3',
  });
  manager.registerPrinter({
    stableHardwareId: 'bt-1', displayName: 'Kitchen BT', transport: 'BLUETOOTH', purpose: 'KOT_KITCHEN', bluetoothName: 'KITCHEN-BT', comPort: 'COM6',
  });
  await manager.probeAll();
  assert.equal(manager.findConnectedAuthorizedPrinter('BILL')?.stableHardwareId, 'bt-1');
  connected.add('usb-1');
  await manager.probeAll();
  assert.equal(manager.findConnectedAuthorizedPrinter('BILL')?.stableHardwareId, 'usb-1', 'primary pehle');
  assert.equal(manager.findConnectedAuthorizedPrinter('KOT')?.stableHardwareId, 'bt-1');
  manager.setPrinterFallbackEnabled(false);
  connected.delete('usb-1');
  await manager.probeAll();
  assert.equal(manager.findConnectedAuthorizedPrinter('BILL'), null);
});

test('setting server profile mein save, UI toggle, panel aur print-station wiring', () => {
  const view = read('src/components/HardwareHubView.tsx');
  assert.ok(view.includes('Printer fallback'));
  assert.ok(view.includes("fetch('/api/v1/enterprise/business-profile'"));
  assert.ok(view.includes('printerFallbackEnabled: next'));
  const server = read('server.ts');
  assert.ok(server.includes('printerFallbackEnabled: updated.printRouting.printerFallbackEnabled !== false'));
  assert.ok(server.includes('getPrinterFallbackEnabled: () => db.enterpriseProfile?.printRouting?.printerFallbackEnabled !== false'));
  assert.ok(server.includes('fallbackReady'));
  assert.ok(server.includes('printedOnPrinter'));
  const runner = read('src/components/PrintStationRunner.tsx');
  assert.ok(runner.includes('fallbackReady'));
  assert.ok(runner.includes('outcomeUnknown'));
  const panel = read('src/components/PrintAgentStatusPanel.tsx');
  assert.ok(panel.includes('Fallback ON'));
  assert.ok(!panel.includes('No Bluetooth or browser print fallback'));
  const router = read('server/routes/printer-core.ts');
  assert.ok(router.includes('crossFallbackAllowed: enabled'));
  const hub = read('src/lib/hardware-hub.ts');
  assert.ok(hub.includes('printed on fallback printer'));
  assert.ok(hub.includes('bytesWritten > 0'));
});
