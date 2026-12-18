import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const hub = readFileSync(new URL('../src/lib/hardware-hub.ts', import.meta.url), 'utf8');
const runner = readFileSync(new URL('../src/components/PrintStationRunner.tsx', import.meta.url), 'utf8');
const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
test('COM serial printer auto-reconnects from granted ports (no picker)', () => {
  assert.ok(hub.includes('reconnectSerialPrinter'));
  assert.ok(hub.includes('nav.serial.getPorts()'));
  assert.ok(hub.includes("usbConnectionType: 'SERIAL'"));
  assert.ok(hub.includes('usbConnectionType: this.state.usbConnectionType'));
});
test('routed USB reconnects on routing load and manual print opens picker', () => {
  assert.ok(hub.includes('usbRouted'));
  assert.ok(hub.includes('opts?.interactivePairing'));
  assert.ok(hub.includes('connectSerialPrinter()'));
  assert.ok(hub.includes('writeUsbBytes'));
});
test('Z report routed to Z printer, interactive', () => {
  assert.ok(hub.includes('routedZReportPrinter() || this.routedReceiptPrinter()'));
});
test('print station kicks BT+USB reconnect and reports usbReady', () => {
  assert.ok(runner.includes('reconnectAllBluetoothPrinters()'));
  assert.ok(runner.includes('reconnectUsbPrinter()'));
  assert.ok(runner.includes('usbReady: hwRef.current.usbPrinterConnected'));
});
test('server does not claim receipt job while USB disconnected', () => {
  assert.ok(server.includes("j.kind === 'RECEIPT' && usbReady === false"));
  assert.ok(server.includes('waitingUsb'));
});
