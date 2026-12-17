import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const hub = readFileSync('src/lib/hardware-hub.ts', 'utf8');
const view = readFileSync('src/components/HardwareHubView.tsx', 'utf8');
// Multi-printer saved list + per-device map
assert.match(hub, /bluetoothPrinters/);
assert.match(hub, /bleDevices = new Map/);
assert.match(hub, /reconnectAllBluetoothPrinters/);
assert.match(hub, /registerBluetoothPrinters/);
// Auto reconnect triggers
for (const ev of ["'online'", "'focus'", "'pageshow'", 'visibilitychange']) assert.ok(hub.includes(ev), ev);
// Exact-name match only, never grab another printer
assert.ok(!/reconnectBluetoothPrinter[\s\S]*?\|\| devices\[0\]/.test(hub.slice(hub.indexOf('reconnectBluetoothPrinter'), hub.indexOf('ensureBluetoothPrinterInteractive'))));
// No retry cap that gives up
assert.ok(!hub.includes('bleReconnectAttempts < 8'));
// Duplicate top pair section removed, registry pairing remains
assert.ok(!view.includes('Pair Bluetooth Kitchen Printer') || view.includes('Pair Bluetooth Kitchen Printer (KOT only)'));
assert.match(view, /Pair Bluetooth Printer/);
assert.match(view, /reconnects automatically/);
console.log('bluetooth auto-reconnect multi: PASS');
