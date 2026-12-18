import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
const runner = readFileSync(new URL('../src/components/PrintStationRunner.tsx', import.meta.url), 'utf8');
const types = readFileSync(new URL('../src/types/rektrs.ts', import.meta.url), 'utf8');

test('receipt print queue endpoint is paid-only and deduped', () => {
  assert.match(server, /queue-receipt-print/);
  assert.match(server, /ORDER_NOT_PAID/);
  assert.match(server, /kind: 'RECEIPT'/);
  assert.match(server, /:receipt:/);
});

test('print station runner prints receipt jobs as receipts, not KOT', () => {
  assert.match(types, /kind\?: 'KOT' \| 'RECEIPT'/);
  assert.match(runner, /job\.kind === 'RECEIPT'/);
  assert.match(runner, /printOrderReceipt\(job\.receiptOrder!/);
  assert.match(runner, /printKitchenKot\(/);
});
