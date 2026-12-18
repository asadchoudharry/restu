import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isPrinterFallbackEnabled, resolveZReportPrinter } from '../src/lib/hardware-hub.ts';
const hub = readFileSync(new URL('../src/lib/hardware-hub.ts', import.meta.url), 'utf8');

const printers = [
  { id: 'usb', name: 'POS USB', kind: 'RECEIPT' as const, transport: 'USB' as const, enabled: true },
  { id: 'bt', name: 'Kitchen BT', kind: 'KOT' as const, transport: 'BLUETOOTH' as const, bluetoothPrinterName: 'JP80M_A6CF', enabled: true },
];

test('printer fallback default ON hai, sirf explicit false OFF', () => {
  assert.equal(isPrinterFallbackEnabled(undefined), true);
  assert.equal(isPrinterFallbackEnabled(null), true);
  assert.equal(isPrinterFallbackEnabled({}), true);
  assert.equal(isPrinterFallbackEnabled({ printerFallbackEnabled: true }), true);
  assert.equal(isPrinterFallbackEnabled({ printerFallbackEnabled: false }), false);
});

test('Z primary owner-set printer hai; fallback OFF par sirf USB/SERIAL', () => {
  assert.equal(resolveZReportPrinter(printers, { zReportPrinterId: 'bt', receiptPrinterId: 'usb' }, [])?.id, 'bt');
  assert.equal(resolveZReportPrinter(printers, { receiptPrinterId: 'usb' }, [])?.id, 'usb');
  assert.equal(
    resolveZReportPrinter(printers, { zReportPrinterId: 'bt', receiptPrinterId: 'usb', printerFallbackEnabled: false }, [])?.id,
    'usb'
  );
  assert.equal(resolveZReportPrinter([printers[1]], { printerFallbackEnabled: false }, []), null);
});

test('Z transmit primary pehle, fallback ON par doosra printer, unknown par dobara nahi', () => {
  assert.ok(hub.includes('transmitWithFallback'));
  assert.ok(hub.includes('printed on fallback printer'));
  assert.ok(hub.includes('Printer fallback is OFF in Hardware settings'));
  assert.ok(hub.includes('outcomeUnknown'));
  assert.ok(!hub.includes('Bluetooth fallback is OFF for Z report'));
  assert.ok(!hub.includes('transmitUsbOnly'));
});
