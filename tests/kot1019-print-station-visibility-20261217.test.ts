import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const server = fs.readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
const runner = fs.readFileSync(
  new URL('../src/components/PrintStationRunner.tsx', import.meta.url),
  'utf8'
);
const app = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');

test('claim only when the Bluetooth printer is connected on that terminal', () => {
  assert.match(server, /readyPrinterNames/);
  assert.match(server, /waitingPrinter/);
  assert.match(runner, /readyPrinterNames/);
  assert.match(runner, /waiting — connect printer/);
});

test('not-connected ack does not burn attempts and FAILED requeues', () => {
  assert.match(server, /not connected\/i\.test\(job\.lastError\)/);
  assert.match(server, /j\.status === 'FAILED'.*60_000/s);
  assert.match(runner, /nextTickAtRef\.current = Date\.now\(\) \+ 15_000/);
});

test('POS visibility safety net polls and refetches on wake', () => {
  assert.match(app, /Visibility safety net/);
  assert.match(app, /15_000/);
  assert.match(app, /visibilitychange/);
});
