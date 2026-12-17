import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('Server queues one KOT job per kitchen when Print Station enabled', () => {
  const server = read('server.ts');
  assert.match(server, /function enqueueKotPrintJobs/);
  assert.match(server, /printStationEnabled/);
  assert.match(server, /dedupeKey/);
  assert.match(server, /kot-print:queued/);
  // Wired into order fire/pay, course fire, call center and aggregator.
  assert.ok((server.match(/enqueueKotPrintJobs\(/g) || []).length >= 5);
});

test('Claim/ACK/retry endpoints with stale-claim requeue', () => {
  const server = read('server.ts');
  assert.match(server, /print-station\/claim/);
  assert.match(server, /print-station\/jobs\/:id\/ack/);
  assert.match(server, /print-station\/jobs\/:id\/retry/);
  assert.match(server, /90_000/);
  assert.match(server, /attempts >= 5 \? 'FAILED' : 'QUEUED'/);
});

test('Waiter/till do not print locally when station queue owns printing', async () => {
  const { hardwareHub } = await import('../src/lib/hardware-hub.ts');
  const jobs = await hardwareHub.printOrderKots(
    {
      orderNumber: '#1',
      channel: 'DINE_IN',
      waiterOrCashier: 'Waiter',
      items: [
        {
          lineId: 'l1', itemId: 'i1', name: 'Karahi', qty: 1, unitPricePaisa: 100,
          discountPaisa: 0, station: 'Karahi', prepMinutes: 10, modifiers: [],
        } as never,
      ],
    },
    'Demo',
    undefined,
    true,
    true
  );
  assert.equal(jobs.length, 0);
  const waiter = read('src/components/WaiterHandheldWorkspace.tsx');
  assert.match(waiter, /printStationEnabled/);
});

test('Station runner claims, prints per kitchen without OS/PDF fallback, ACKs', () => {
  const runner = read('src/components/PrintStationRunner.tsx');
  assert.match(runner, /print-station\/claim/);
  assert.match(runner, /noOsFallback: true/);
  assert.match(runner, /\/ack/);
  assert.match(runner, /3000/);
  const app = read('src/App.tsx');
  assert.match(app, /PrintStationRunner/);
  const hw = read('src/components/HardwareHubView.tsx');
  assert.match(hw, /Cashier Print Station/);
  assert.match(hw, /This terminal is the Print Station/);
});
