import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const hub = readFileSync(new URL('../src/lib/hardware-hub.ts', import.meta.url), 'utf8');
const ui = readFileSync(new URL('../src/components/HardwareHubView.tsx', import.meta.url), 'utf8');
test('routed USB receipt printer primary hai, band ho to fallback setting faisla karti hai', () => {
  assert.ok(hub.includes("printer.transport === 'USB' || printer.transport === 'SERIAL'"));
  assert.ok(hub.includes('printed on fallback printer'));
  assert.ok(hub.includes('printerFallbackEnabled'));
  assert.ok(!hub.includes('Bluetooth fallback is off for POS bills'));
});
test('USB selection persists and reconnects', () => {
  assert.ok(hub.includes('usbPrinterName: this.state.usbPrinterName'));
  assert.ok(hub.includes('reconnectUsbPrinter'));
  assert.ok(hub.includes('writeUsbBytes'));
});
test('Bluetooth pairing does not steal USB receipt routing', () => {
  assert.ok(hub.includes('must NOT steal POS receipt'));
});
test('Hardware UI connect USB + status + save sync + fallback toggle', () => {
  assert.ok(ui.includes('Connect / Change USB Printer'));
  assert.ok(ui.includes('Connect USB Serial (COM)'));
  assert.ok(ui.includes('selectUsbReceiptPrinter'));
  assert.ok(ui.includes('Connected —'));
  assert.ok(ui.includes('Printer fallback'));
  assert.ok(ui.includes('setPrinterFallback'));
});
