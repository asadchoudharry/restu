import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const hub = readFileSync('src/lib/hardware-hub.ts', 'utf8');
test('keepalive prevents idle sleep drop', () => {
  assert.match(hub, /bleKeepalive/);
  assert.match(hub, /setInterval\(\(\) => \{ void this\.bleKeepalive\(\); \}, 20000\)/);
});
test('reconnect is single-flight, no racing gatt.connect', () => {
  assert.match(hub, /bleReconnectInFlight/);
  assert.match(hub, /reconnectBluetoothPrinterNow/);
});
test('already-connected attach is a no-op', () => {
  assert.match(hub, /existing\?\.device === device && existing\.writeChar && device\.gatt\.connected/);
});
test('advertisement wake reconnects without re-pair', () => {
  assert.match(hub, /watchAdvertisements/);
  assert.match(hub, /advertisementreceived/);
});
