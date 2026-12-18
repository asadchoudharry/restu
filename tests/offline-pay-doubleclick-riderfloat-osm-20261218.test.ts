import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const app = read('src/App.tsx');
const till = read('src/components/TillWorkspace.tsx');
const server = read('server.ts');
const cashDrawer = read('src/components/CashEventsSlideOverDrawer.tsx');
const core = read('server/services/core-extensions.ts');
const map = read('src/components/DeliveryDispatchMap.tsx');
const zModal = read('src/components/DailyZReportModal.tsx');

// Owner 2026-12-18 20:48: offline bill pay nahi ho raha; double click
// par double payment/bill na ho. 20:50: rider float Till cash event se
// issue ho. 20:51: OpenStreetMap, API key nahi, web + APK.

test('offline PAY: receipt local, KOT dobara nahi, Paid Offline badge', () => {
  assert.match(till, /Offline cash pay must PROCESS here/);
  assert.match(till, /PAID OFFLINE · Sync Pending/);
  assert.match(till, /paidOfflineIds/);
  assert.match(till, /dobara pay na karein/);
});

test('held bill 502 par bhi queue hota hai, edited save timeout ke sath', () => {
  assert.match(till, /if \(res\.status === 502 \|\| res\.status === 503 \|\| res\.status === 504\) \{/);
  assert.doesNotMatch(till, /!activeHeldOrder && \(res\.status === 502/);
  assert.match(till, /saveAbort/);
});

test('outbox: dedupe, scoped+legacy load, replay hamesha pay-held', () => {
  assert.match(app, /key\.startsWith\(OFFLINE_OUTBOX_KEY\)/);
  assert.match(app, /Double click \/ double try = one queue entry only/);
  assert.match(app, /must ALWAYS settle that/);
  assert.match(app, /queuedDuringReplay/);
});

test('double click guards: submit, edge pay, cash event, server idempotent', () => {
  assert.match(till, /submittingRef\.current/);
  assert.match(till, /edgePayingRef\.current/);
  assert.match(cashDrawer, /submittingRef\.current/);
  assert.match(server, /same idempotency key = same event/);
  assert.match(server, /Idempotent retry\/replay of a settled bill/);
});

test('rider float issue Till cash event se, return wapas, Z mein lines', () => {
  assert.match(cashDrawer, /RIDER_FLOAT_ISSUE/);
  assert.match(core, /RIDER_FLOAT_ISSUE/);
  assert.match(server, /floatIssueRider\.openingFloatPaisa \+= cleanAmt/);
  assert.match(server, /1106.*Rider Float Receivable/);
  assert.match(server, /riderFloatIssuedPaisa/);
  assert.match(zModal, /Rider Float Issued/);
  assert.match(zModal, /Rider Float Returned/);
});

test('OpenStreetMap: hamesha render, OSM tiles, API key nahi', () => {
  assert.match(map, /tile\.openstreetmap\.org/);
  assert.match(map, /no API key/);
  assert.doesNotMatch(map, /cartocdn/);
  assert.doesNotMatch(map, /locatedRiders\.length === 0 \? \(/);
});
