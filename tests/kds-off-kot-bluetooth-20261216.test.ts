import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hardwareHub, buildEscPosKot, BLE_PRINTER_SERVICES } from '../src/lib/hardware-hub.ts';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('KDS off forces auto KOT print; KDS on respects operator choice', () => {
  hardwareHub.setKdsDisplayEnabled(true);
  hardwareHub.setAutoPrintKot(false);
  assert.equal(hardwareHub.shouldAutoPrintKot(true), false, 'KDS on + auto off = no KOT');
  assert.equal(hardwareHub.shouldAutoPrintKot(false), true, 'KDS module off = KOT must print');
  hardwareHub.setKdsDisplayEnabled(false);
  assert.equal(hardwareHub.getState().autoPrintKot, true, 'KDS display off forces auto KOT on');
  assert.equal(hardwareHub.shouldAutoPrintKot(true), true, 'KDS display off = KOT must print');
  hardwareHub.setKdsDisplayEnabled(true);
});

test('KOT ESC/POS payload is built for Bluetooth/LAN/OS transports', () => {
  const { bytes, textPreview } = buildEscPosKot(
    {
      orderNumber: '#1042',
      channel: 'DINE_IN',
      tableName: 'Table 5',
      waiterOrCashier: 'Order Taker',
      items: [
        {
          itemId: 'i1',
          name: 'Chicken Karahi',
          qty: 2,
          unitPricePaisa: 120000,
          station: 'KARAHI',
          modifiers: [],
        } as never,
      ],
    },
    'Demo Branch',
    '80mm'
  );
  assert.ok(bytes.length > 50);
  assert.match(textPreview, /KITCHEN ORDER TICKET \(KOT\)/);
  assert.match(textPreview, /2x Chicken Karahi/);
  assert.ok(BLE_PRINTER_SERVICES.length >= 4, 'known BLE printer services registered');
});

test('POS: Send Kitchen/Print KOT not disabled by KDS module; offline + internet-down queue and print KOT', () => {
  const till = read('src/components/TillWorkspace.tsx');
  assert.doesNotMatch(till, /disabled=\{cart\.length === 0 \|\| !kdsActive\}/);
  assert.match(till, /Print KOT/);
  assert.match(till, /queueOfflineAndPrintKot/);
  assert.match(till, /Internet unreachable: order queued locally, KOT printed/);
  assert.match(till, /shouldAutoPrintKot\(kdsActive\)/);
});

test('Waiter order auto-prints KOT when no KDS; App hides KDS surface when display off', () => {
  const waiter = read('src/components/WaiterHandheldWorkspace.tsx');
  assert.match(waiter, /shouldAutoPrintKot\(kdsModuleActive\)/);
  assert.match(waiter, /printKitchenKot/);
  const app = read('src/App.tsx');
  assert.match(app, /hardwareState\.kdsDisplayEnabled/);
});

test('Hardware settings expose KDS toggle, Bluetooth pairing and failed-KOT retry recording', () => {
  const view = read('src/components/HardwareHubView.tsx');
  assert.match(view, /Kitchen Display Screen \(KDS\)/);
  assert.match(view, /Pair Bluetooth Kitchen Printer/);
  assert.match(view, /Retry KOT Printing/);
  const hub = read('src/lib/hardware-hub.ts');
  assert.match(hub, /failedKotQueue/);
  assert.match(hub, /QUEUED_RETRY/);
  assert.match(hub, /connectBluetoothPrinter/);
});
