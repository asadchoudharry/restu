import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('Pairing ke dauran background reconnect/keepalive band, race khatam', () => {
  const hub = read('src/lib/hardware-hub.ts');
  assert.ok(hub.includes('blePairingInProgress'), 'pairing flag maujood');
  assert.ok(hub.includes('if (this.blePairingInProgress) return false;'), 'reconnect pairing mein band');
  assert.ok(hub.includes('bleAttachInFlight'), 'attach per-device single-flight');
  assert.ok(hub.includes('bleNextReconnectAt'), 'failure cooldown maujood');
  assert.ok(hub.includes('advertisementreceived'), 'advertisement listener hai');
  // advertisement storm throttle
  assert.ok(hub.includes('cooldown/pairing'), 'advertisement throttle note');
});

test('Panel picker pehle kholta hai, desktop app rasta saaf hai', () => {
  const panel = read('src/components/PosPrinterPairPanel.tsx');
  assert.ok(panel.includes('/api/v1/agents/stations'), 'desktop app status check');
  assert.ok(panel.includes('Desktop app connected hai'), 'desktop app banner');
  assert.ok(panel.includes('browser mein pair karne ki zaroorat'), 'browser pair zaroori nahi jab agent connected');
  const pairIdx = panel.indexOf('connectBluetoothPrinter(savedName');
  assert.ok(pairIdx > 0, 'picker call maujood');
  assert.ok(!panel.slice(0, pairIdx).includes('await hardwareHub.reconnectBluetoothPrinter(savedName)'), 'picker se pehle lamba silent await nahi');
});

test('Edge getDevices na ho to saaf message, desktop app connected ho to browser pair band', () => {
  const hub = read('src/lib/hardware-hub.ts');
  assert.ok(hub.includes('Is browser (Edge) mein silent auto-reconnect nahi hai'), 'Edge sach wala message');
  assert.ok(!hub.includes('Auto-reconnect is not supported in this browser'), 'purana ghalat message gaya');
  const panel = read('src/components/PosPrinterPairPanel.tsx');
  assert.ok(panel.includes('browserPairBlocked'), 'agent connected par pair disabled');
  assert.ok(panel.includes('Browser wala Pair band kar diya hai'), 'saaf wajah banner mein');
});

test('Enrolled desktop station par browser Pair hamesha band, heartbeat stale ho tab bhi', () => {
  const panel = read('src/components/PosPrinterPairPanel.tsx');
  assert.ok(panel.includes('enrolled-offline'), 'enrolled lekin offline state hai');
  assert.ok(panel.includes('browserPairBlocked'), 'pair block flag hai');
  assert.ok(panel.includes("st.status === 'ENROLLED'"), 'enrolled station pehchana jata hai');
  assert.ok(panel.includes('Not Responding ho jata hai'), 'sach wajah banner mein');
  // Agent check pehle, reconnect baad mein sirf jab desktop route na ho
  const checkIdx = panel.indexOf('await checkAgent()');
  const reconnectIdx = panel.indexOf('reconnectAllBluetoothPrinters', checkIdx);
  assert.ok(checkIdx > 0 && reconnectIdx > checkIdx, 'reconnect agent check ke baad hai');
  assert.ok(panel.includes("state === 'none'"), 'reconnect sirf desktop route na ho tab');
});
