import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  kitchenWithPrinter,
  newKitchen,
  newPrinter,
  printersForKind,
  resolvePrintRouting,
  resolvePrinters,
} from '../src/lib/hardware-hub.ts';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('dynamic kitchens: add unlimited, unique ids', () => {
  const kitchens = [newKitchen([]), newKitchen([newKitchen([])]), newKitchen([newKitchen([]), newKitchen([])])];
  assert.equal(new Set(kitchens.map((k) => k.id)).size, 3);
  assert.ok(kitchens.every((k) => k.enabled));
});

test('printer registry defaults from kitchens and routing picks by kind', () => {
  const printers = resolvePrinters(null, [
    { id: 'k1', name: 'Barbecue', stations: ['Grill'], output: 'KOT', kotTransport: 'LAN', kotPrinterIp: '192.168.1.50', enabled: true },
  ]);
  assert.ok(printers.some((p) => p.kind === 'RECEIPT'));
  assert.ok(printers.some((p) => p.name.includes('Barbecue') && p.ip === '192.168.1.50'));
  const routing = resolvePrintRouting(null, printers);
  assert.equal(printers.find((p) => p.id === routing.receiptPrinterId)?.kind, 'RECEIPT');
  assert.equal(printers.find((p) => p.id === routing.defaultKotPrinterId)?.kind, 'KOT');
  assert.equal(printersForKind(printers, 'LABEL').length, 0); // label default disabled
});

test('kitchen assigned printer syncs transport and IP', () => {
  const printer = { ...newPrinter([]), id: 'p-lan', transport: 'LAN' as const, ip: '10.0.0.9' };
  const kitchen = { ...newKitchen([]), printerId: 'p-lan' };
  const synced = kitchenWithPrinter(kitchen, [printer]);
  assert.equal(synced.kotTransport, 'LAN');
  assert.equal(synced.kotPrinterIp, '10.0.0.9');
});

test('hardware UI has add kitchen/printer, no routing dropdowns (owner removed), no dialog print', () => {
  const ui = read('src/components/HardwareHubView.tsx');
  for (const label of ['Add Kitchen', 'Add Printer', 'Kitchen printer', 'Add Station', 'Change Printer']) {
    assert.ok(ui.includes(label), label);
  }
  for (const removed of ['Default KOT Printer', 'Label Printer']) {
    assert.ok(!ui.includes(removed), removed);
  }
  assert.ok(!ui.includes('window.print'));
});

import { assignStationToKitchen, migrateLegacyPrinterSettings, stationRoutingRows } from '../src/lib/hardware-hub.ts';

test('station routing rows: Grill/Tandoor/Fryer/Drinks/Karahi map kitchen->printer', () => {
  const kitchens = [
    { id: 'k-bbq', name: 'Barbecue Kitchen', stations: ['Grill', 'Tandoor'], output: 'KOT' as const, kotTransport: 'LAN' as const, enabled: true, printerId: 'p-bbq' },
    { id: 'k-main', name: 'Main Kitchen', stations: ['Karahi', 'Fryer'], output: 'KOT' as const, kotTransport: 'BLUETOOTH' as const, enabled: true, printerId: 'p-main' },
  ];
  const printers = [
    { id: 'p-bbq', name: 'BBQ Printer', kind: 'KOT' as const, transport: 'LAN' as const, ip: '10.0.0.5', enabled: true },
    { id: 'p-main', name: 'Main Printer', kind: 'KOT' as const, transport: 'BLUETOOTH' as const, enabled: true },
  ];
  const rows = stationRoutingRows(kitchens, printers, { defaultKotPrinterId: 'p-main' });
  assert.deepEqual(rows.map((r) => r.station), ['Grill', 'BBQ', 'Tandoor', 'Fryer', 'Karahi', 'Chinese', 'Rice & Biryani', 'Fast Food', 'Continental', 'Soup', 'Salad & Raita', 'Drinks', 'Dessert', 'Tea & Juice']);
  assert.equal(rows.find((r) => r.station === 'Grill')?.printerName, 'BBQ Printer');
  assert.equal(rows.find((r) => r.station === 'Karahi')?.kitchenName, 'Main Kitchen');
  assert.equal(rows.find((r) => r.station === 'Drinks')?.kitchenName, 'Not assigned');
  const moved = assignStationToKitchen(kitchens, 'Grill', 'k-main');
  assert.ok(!moved[0].stations.includes('Grill') && moved[1].stations.includes('Grill'));
});

test('legacy IPs migrate into registry and kitchens get explicit printer', () => {
  const kitchens = [{ id: 'kitchen-1', name: 'Kitchen 1', stations: ['Grill'], output: 'KOT' as const, kotTransport: 'BLUETOOTH' as const, enabled: true }];
  const printers = resolvePrinters(null, kitchens);
  const migrated = migrateLegacyPrinterSettings(printers, kitchens, { receiptIp: '192.168.1.10', kotIp: '192.168.1.11' });
  assert.equal(migrated.printers.find((p) => p.kind === 'RECEIPT')?.ip, '192.168.1.10');
  assert.equal(migrated.printers.find((p) => p.kind === 'KOT')?.ip, '192.168.1.11');
  assert.equal(migrated.kitchens[0].printerId, 'printer-kitchen-1');
});

test('hardware UI is one unified setup: no duplicate legacy routing section', () => {
  const ui = read('src/components/HardwareHubView.tsx');
  assert.ok(ui.includes('Station Routing — which station prints where'));
  assert.ok(ui.includes('Menu Section Station'));
  assert.ok(!ui.includes('Receipt Printer IP'));
  assert.ok(!ui.includes('Kitchen KOT IP (Optional)'));
  assert.ok(!ui.includes('Transport Selector'));
});
