import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  evaluateStationStatus,
  formatHeartbeatAge,
  stationStatusState,
} from '../server/services/system-status.ts';

const NOW = Date.parse('2026-12-19T12:00:00.000Z');
const ago = (sec: number) => new Date(NOW - sec * 1000).toISOString();

test('P03 thresholds: RUNNING <=20s, STALE <=40s, NOT_RUNNING after', () => {
  assert.equal(stationStatusState(true, 0), 'RUNNING');
  assert.equal(stationStatusState(true, 20), 'RUNNING');
  assert.equal(stationStatusState(true, 21), 'STALE');
  assert.equal(stationStatusState(true, 40), 'STALE');
  assert.equal(stationStatusState(true, 41), 'NOT_RUNNING');
  assert.equal(stationStatusState(true, null), 'NOT_RUNNING');
  assert.equal(stationStatusState(false, 0), 'NOT_ENROLLED');
});

test('P03 purana green kabhi nahi: stale heartbeat running=false', () => {
  const stale = evaluateStationStatus({ enrolled: true, lastHeartbeatAt: ago(35), nowMs: NOW });
  assert.equal(stale.state, 'STALE');
  assert.equal(stale.running, false);
  assert.equal(stale.heartbeatAgeSec, 35);
  const dead = evaluateStationStatus({ enrolled: true, lastHeartbeatAt: ago(600), nowMs: NOW });
  assert.equal(dead.state, 'NOT_RUNNING');
  assert.equal(dead.running, false);
});

test('P03 printer truth sirf fresh heartbeat par', () => {
  const fresh = evaluateStationStatus({
    enrolled: true, lastHeartbeatAt: ago(5), printersConnected: 2, printersTotal: 3, nowMs: NOW,
  });
  assert.equal(fresh.printerConnected, true);
  assert.equal(fresh.printersConnected, 2);
  const staleReport = evaluateStationStatus({
    enrolled: true, lastHeartbeatAt: ago(90), printersConnected: 2, printersTotal: 3, nowMs: NOW,
  });
  assert.equal(staleReport.printerConnected, false);
  assert.equal(staleReport.printersConnected, 0);
  assert.equal(staleReport.printersTotal, 3);
});

test('P03 not enrolled / never heartbeat honest hai', () => {
  const none = evaluateStationStatus({ enrolled: false, nowMs: NOW });
  assert.equal(none.state, 'NOT_ENROLLED');
  assert.equal(none.running, false);
  assert.equal(none.heartbeatAgeSec, null);
  const never = evaluateStationStatus({ enrolled: true, lastHeartbeatAt: null, nowMs: NOW });
  assert.equal(never.state, 'NOT_RUNNING');
  assert.equal(formatHeartbeatAge(null), 'never');
  assert.equal(formatHeartbeatAge(5), '5s ago');
  assert.equal(formatHeartbeatAge(180), '3m ago');
  assert.equal(formatHeartbeatAge(7200), '2h ago');
});
