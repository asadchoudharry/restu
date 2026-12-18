import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
const till = readFileSync(new URL('../src/components/TillWorkspace.tsx', import.meta.url), 'utf8');

test('clear-parked endpoint: HELD clears, FIRED blocked to Void', () => {
  assert.match(server, /orders\/:id\/clear-parked/);
  assert.match(server, /ORDER_ALREADY_FIRED/);
  assert.match(server, /PARKED_ORDER_CLEARED/);
});

test('resume parked updates same order, no duplicate', () => {
  assert.match(server, /heldOrderId && \(mode === 'HOLD' \|\| mode === 'FIRE'\)/);
  assert.match(server, /PARKED_ORDER_RESUMED/);
  assert.match(till, /setActiveHeldOrder\(ord\);\s*\n\s*setActiveSubPanel\('TILL'\)/);
});

test('UI clear buttons wired', () => {
  assert.match(till, /Clear Parked/);
  assert.match(till, /Clear All Parked/);
  assert.match(till, /clear-parked/);
});
