import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('POS side menu mein Printer option hai, cashier Admin jaye baghair pair kare', () => {
  const app = read('src/App.tsx');
  assert.ok(app.includes('PosPrinterPairPanel'), 'panel POS mein render hota hai');
  assert.ok(app.includes('setPrinterPanelOpen(true)'), 'side rail Printer button panel kholta hai');
  assert.ok(app.includes('>Printer</span>'), 'side menu label Printer');
});

test('Ek click Pair/Connect: picker foran, naam save (2026-12-19 hang fix)', () => {
  const panel = read('src/components/PosPrinterPairPanel.tsx');
  // Silent reconnect ka lamba await picker se pehle browser hang karta tha;
  // ab picker foran khulta hai, saved naam par filtered, Different par tamam.
  assert.ok(panel.includes('connectBluetoothPrinter(savedName, { change })'), 'picker foran, change flag ke sath');
  assert.ok(panel.includes('Different printer'), 'tamam devices wala rasta bhi hai');
  assert.ok(panel.includes('/api/v1/hardware/printer-pair-save'), 'naya naam server save hota hai');
  assert.ok(panel.includes('Connect All Printers'), 'ek button saare printers');
  assert.ok(panel.includes('Connect USB Serial (COM)'), 'USB COM rasta bhi cashier ke paas');
  assert.ok(panel.includes('reconnectAllBluetoothPrinters()'), 'panel khulte hi auto-connect koshish');
});

test('Cashier sirf printer naam save kar sakta hai, business profile admin-only barqarar', () => {
  const server = read('server.ts');
  assert.ok(server.includes("app.use('/api/v1/hardware/printer-pair-save', tillRoles)"), 'till role allowed');
  assert.ok(server.includes("app.use('/api/v1/enterprise/business-profile', adminOnly)"), 'baqi settings admin-only');
  assert.ok(server.includes('PRINTER_NOT_BLUETOOTH'), 'sirf Bluetooth slot');
  assert.ok(server.includes('PRINTER_PAIRED_FROM_POS'), 'audit entry banti hai');
});

test('Auto-reconnect hang nahi hota: har connect step par timeout', () => {
  const hub = read('src/lib/hardware-hub.ts');
  assert.ok(hub.includes('withPrinterTimeout'), 'timeout helper maujood');
  assert.ok(hub.includes("withPrinterTimeout(server.getPrimaryServices(), 8000"), 'service discovery timeout');
  assert.ok(hub.includes("withPrinterTimeout(nav.bluetooth.getDevices(), 5000"), 'getDevices timeout');
  assert.ok(hub.includes('usbReconnectInFlight'), 'USB reconnect single-flight');
  assert.ok(!hub.includes('Hardware mein ek dafa Pair/Change Printer'), 'cashier ko Admin/Hardware nahi bheja jata');
});

test('withPrinterTimeout hung promise ko settle karta hai taake agli retry chale', async () => {
  const { withPrinterTimeout } = await import('../src/lib/hardware-hub.ts');
  await assert.rejects(
    withPrinterTimeout(new Promise(() => {}), 30, 'Bluetooth connect'),
    /timeout/
  );
  assert.equal(await withPrinterTimeout(Promise.resolve(42), 1000, 'x'), 42);
});
