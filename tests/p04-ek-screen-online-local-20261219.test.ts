import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  SNAPSHOT_STALE_AFTER_SEC,
  formatSnapshotAge,
  screenMode,
  snapshotAgeSec,
  snapshotIsStale,
} from '../src/lib/screen-mode.ts';

const NOW = Date.parse('2026-12-19T12:00:00.000Z');

test('P04 ek screen: badge sirf Online/Local badalta hai', () => {
  assert.equal(screenMode(false), 'ONLINE');
  assert.equal(screenMode(true), 'LOCAL');
});

test('P04 snapshot umar: age hamesha, warning sirf 24h ke baad, order rukta nahi', () => {
  assert.equal(snapshotAgeSec(null, NOW), null);
  assert.equal(snapshotAgeSec('not-a-date', NOW), null);
  assert.equal(snapshotAgeSec(new Date(NOW - 5 * 60_000).toISOString(), NOW), 300);
  assert.equal(snapshotIsStale(300), false);
  assert.equal(snapshotIsStale(SNAPSHOT_STALE_AFTER_SEC), false);
  assert.equal(snapshotIsStale(SNAPSHOT_STALE_AFTER_SEC + 1), true);
  assert.equal(snapshotIsStale(null), false);
  assert.equal(formatSnapshotAge(30), 'just now');
  assert.equal(formatSnapshotAge(12 * 60), '12 min ago');
  assert.equal(formatSnapshotAge(3 * 3600), '3h ago');
  assert.equal(formatSnapshotAge(2 * 86400), '2d ago');
  assert.equal(formatSnapshotAge(null), 'unknown age');
});

test('P04 web header par mode badge har surface par (headerStatusBadges)', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /screenMode\(offlineMode\)/);
  assert.match(app, /mode === 'ONLINE' \? 'Online' : `Local/);
  // Ek hi badge component cashier/waiter/tenant teeno jagah istemal hota hai.
  assert.ok((app.match(/\{headerStatusBadges\}/g) || []).length >= 3);
});
