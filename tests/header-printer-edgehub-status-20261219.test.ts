import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');

test('header shows Printer Connected / Not Connected from live terminal state', () => {
  assert.match(app, /Printer Connected/);
  assert.match(app, /Printer Not Connected/);
  assert.match(app, /hardwareState\.bluetoothPrinters\.some\(\(b\) => b\.connected\)/);
  assert.match(app, /hardwareState\.usbPrinterConnected/);
});

test('header shows Edge Hub Running / Not Running from server heartbeat status', () => {
  assert.match(app, /Edge Hub Running/);
  assert.match(app, /Edge Hub Not Running/);
  assert.match(app, /edgeHubStatus\?\.running === true/);
  assert.match(server, /edgeHubStatus/);
  assert.match(server, /ageSec <= Math\.max\(30, Number\(station\.heartbeatTtlSec\)/);
});

test('badges render in tenant bar, terminal header and main header', () => {
  assert.equal((app.match(/\{headerStatusBadges\}/g) || []).length, 3);
});
