import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const hub = readFileSync(new URL('../src/lib/hardware-hub.ts', import.meta.url), 'utf8');

test('Z report resolver only returns USB/SERIAL printers', () => {
  const fn = hub.slice(hub.indexOf('export function resolveZReportPrinter'), hub.indexOf('export function resolveKotPrinter'));
  assert.ok(fn.includes("x.transport === 'USB' || x.transport === 'SERIAL'"));
  assert.ok(!fn.includes('resolveReceiptPrinter(printers'));
});

test('Z transmit bypasses routing and Bluetooth fallback (USB-only lock)', () => {
  const tx = hub.slice(hub.indexOf('private async transmitRawEscPos'));
  const lock = tx.indexOf('Z-REPORT USB-ONLY LOCK');
  const btFallback = tx.indexOf('Direct-to-paired-Bluetooth first');
  assert.ok(lock > -1 && btFallback > lock);
  assert.ok(tx.slice(lock, btFallback).includes('return this.transmitUsbOnly'));
  assert.ok(hub.includes('Bluetooth fallback is OFF for Z report'));
});
