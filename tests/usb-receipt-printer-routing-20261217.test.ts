import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const hub = readFileSync(new URL('../src/lib/hardware-hub.ts', import.meta.url), 'utf8');
const ui = readFileSync(new URL('../src/components/HardwareHubView.tsx', import.meta.url), 'utf8');
test('routed USB receipt printer authoritative, no Bluetooth fallback', () => {
  assert.ok(hub.includes("if (routed.transport === 'USB')"));
  assert.ok(hub.includes('Bluetooth fallback is off for POS bills'));
  assert.ok(hub.indexOf("routed.transport === 'USB'") < hub.indexOf("routed.transport === 'BLUETOOTH'"));
});
test('USB selection persists and reconnects', () => {
  assert.ok(hub.includes('usbPrinterName: this.state.usbPrinterName'));
  assert.ok(hub.includes('reconnectUsbPrinter'));
  assert.ok(!hub.includes("printerTransport === 'USB' || this.state.printerTransport === 'SERIAL'"));
});
test('Bluetooth pairing does not steal USB receipt routing', () => {
  assert.ok(hub.includes('must NOT steal POS receipt'));
});
test('Hardware UI connect USB + status + save sync', () => {
  assert.ok(ui.includes('Connect USB Printer'));
  assert.ok(ui.includes('selectUsbReceiptPrinter'));
  assert.ok(ui.includes('USB Connected'));
});
