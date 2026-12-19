import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeSupportedDimensions,
  dimensionSupported,
} from '../src/components/UniversalReportCentre.tsx';

test('server object-map shape normalizes to array (crash regression 2026-12-18)', () => {
  assert.deepEqual(
    normalizeSupportedDimensions({ date: true, branch: true, shift: false, channel: true }),
    ['date', 'branch', 'channel']
  );
  assert.deepEqual(
    normalizeSupportedDimensions({ date: false, branch: true, shift: false, channel: false }),
    ['branch']
  );
});

test('array shape passes through, unknown keys dropped', () => {
  assert.deepEqual(normalizeSupportedDimensions(['date', 'branch']), ['date', 'branch']);
  assert.deepEqual(normalizeSupportedDimensions(['date', 'bogus']), ['date']);
});

test('missing/garbage shape never throws', () => {
  assert.deepEqual(normalizeSupportedDimensions(undefined), ['date', 'branch']);
  assert.deepEqual(normalizeSupportedDimensions(null), ['date', 'branch']);
  assert.deepEqual(normalizeSupportedDimensions('branch'), ['date', 'branch']);
  assert.deepEqual(normalizeSupportedDimensions(42), ['date', 'branch']);
});

test('dimensionSupported works on raw server item', () => {
  const item = { supportedDimensions: { date: true, branch: true, shift: false, channel: false } };
  assert.equal(dimensionSupported(item as any, 'branch'), true);
  assert.equal(dimensionSupported(item as any, 'shift'), false);
  assert.equal(dimensionSupported(null, 'branch'), true);
});
