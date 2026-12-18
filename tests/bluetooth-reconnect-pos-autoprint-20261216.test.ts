import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('Bluetooth transport refresh ke baad restore hota hai (unconnected bug)', () => {
  const hub = read('src/lib/hardware-hub.ts');
  assert.ok(hub.includes("saved.printerTransport === 'BLUETOOTH' && saved.bluetoothPrinterName"));
  assert.ok(hub.includes('reconnectAllBluetoothPrinters'), 'load par silent reconnect');
});

test('POS receipt auto-print default ON, sirf explicit OFF band karta hai', () => {
  const hub = read('src/lib/hardware-hub.ts');
  assert.ok(hub.includes('autoPrintReceipt: saved.autoPrintReceipt !== false'));
  const till = read('src/components/TillWorkspace.tsx');
  assert.ok(till.includes('setReceiptPrintState'), 'modal printed/failed state dikhata hai');
  assert.ok(till.includes("job.printStatus === 'PRINTED'"), 'toast honest hai, fake ok nahi');
});

test('Bluetooth disconnect par auto-reconnect + write retry + serialized writes', () => {
  const hub = read('src/lib/hardware-hub.ts');
  assert.ok(hub.includes('scheduleBleReconnect'));
  assert.ok(hub.includes('bleListenerDevices'), 'disconnect listener duplicate nahi lagta');
  assert.ok(hub.includes('maxAttempts = 3'), 'write default 3 attempts retry');
  assert.ok(hub.includes('bleWriteQueue'), 'receipt+KOT writes interleave nahi hote');
});

test('Manual Print tap direct print: silent reconnect, warna one-time pairing, dialog kabhi nahi', () => {
  const hub = read('src/lib/hardware-hub.ts');
  assert.ok(hub.includes('ensureBluetoothPrinterInteractive'));
  assert.ok(!hub.includes('win.print'));
  const till = read('src/components/TillWorkspace.tsx');
  assert.ok((till.match(/interactivePairing: true/g) || []).length >= 2, 'receipt + KOT dono direct');
  const hw = read('src/components/HardwareHubView.tsx');
  assert.ok(hw.includes('reconnects automatically'), 'registry status auto-reconnect');
});
