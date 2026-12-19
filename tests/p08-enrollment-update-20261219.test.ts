import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  compareReleaseVersions,
  desktopAppUpdateCheck,
  saveDesktopAppRelease,
} from '../server/services/desktop-app-releases.ts';
import {
  createAgentEnrollmentCode,
  enrollAgentStation,
  getTenantPrinterCoreState,
} from '../server/services/printer-core-engine.ts';

test('P08 version compare numeric hai, 1.2.10 > 1.2.9', () => {
  assert.equal(compareReleaseVersions('1.2.10', '1.2.9'), 1);
  assert.equal(compareReleaseVersions('1.3.0', '1.2.9'), 1);
  assert.equal(compareReleaseVersions('1.2.9', '1.2.9'), 0);
  assert.equal(compareReleaseVersions('1.2.7', '1.3.0'), -1);
});

test('P08 update-check sirf naye version par updateAvailable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'zb-releases-'));
  saveDesktopAppRelease({
    version: '1.3.0',
    fileName: 'installer.zip',
    notes: 'P08',
    uploadedBy: 'test',
    buffer: Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64)]),
    dir,
  });
  const older = desktopAppUpdateCheck('1.2.7', dir);
  assert.equal(older.updateAvailable, true);
  assert.equal(older.latestVersion, '1.3.0');
  assert.match(older.release?.downloadUrl || '', /\/download$/);
  assert.equal(desktopAppUpdateCheck('1.3.0', dir).updateAvailable, false);
  assert.equal(desktopAppUpdateCheck('garbage', dir).updateAvailable, false);
});

test('P08 wahi PC dobara enroll = wahi station, duplicate nahi', () => {
  const state = getTenantPrinterCoreState('p08-test-tenant');
  state.stations.length = 0;
  state.enrollmentCodes.length = 0;
  const first = createAgentEnrollmentCode(state, {
    tenantId: 'p08-test-tenant', branchId: 'main', stationName: 'Cashier Counter PC', createdBy: 'test',
  });
  const r1 = enrollAgentStation(state, {
    enrollmentCode: first.code, agentVersion: '1.2.7', machineId: 'machine-abc', hostname: 'CASHIER-PC',
  });
  assert.equal(r1.ok, true);
  if (!r1.ok) return;
  assert.equal(r1.reEnrolled, false);
  const second = createAgentEnrollmentCode(state, {
    tenantId: 'p08-test-tenant', branchId: 'main', stationName: 'Cashier Counter PC', createdBy: 'test',
  });
  const r2 = enrollAgentStation(state, {
    enrollmentCode: second.code, agentVersion: '1.3.0', machineId: 'machine-abc', hostname: 'CASHIER-PC',
  });
  assert.equal(r2.ok, true);
  if (!r2.ok) return;
  assert.equal(r2.reEnrolled, true);
  assert.equal(r2.station.id, r1.station.id);
  assert.equal(state.stations.length, 1);
  assert.equal(r2.station.agentVersion, '1.3.0');
  // Purana token mar gaya, naya chalta hai.
  assert.notEqual(r2.agentToken, r1.agentToken);
});

test('P08 code errors alag alag saaf wajah ke sath', () => {
  const state = getTenantPrinterCoreState('p08-test-tenant-2');
  state.stations.length = 0;
  state.enrollmentCodes.length = 0;
  const unknown = enrollAgentStation(state, { enrollmentCode: 'ZB-00000000' });
  assert.equal(unknown.ok, false);
  if (!unknown.ok) assert.equal(unknown.error, 'INVALID_ENROLLMENT_CODE');
  const created = createAgentEnrollmentCode(state, {
    tenantId: 'p08-test-tenant-2', branchId: 'main', stationName: 'PC', createdBy: 'test',
  });
  assert.equal(enrollAgentStation(state, { enrollmentCode: created.code }).ok, true);
  const reused = enrollAgentStation(state, { enrollmentCode: created.code });
  assert.equal(reused.ok, false);
  if (!reused.ok) assert.equal(reused.error, 'ENROLLMENT_CODE_USED');
  const expired = createAgentEnrollmentCode(state, {
    tenantId: 'p08-test-tenant-2', branchId: 'main', stationName: 'PC', createdBy: 'test', ttlMinutes: -1,
  });
  const exp = enrollAgentStation(state, { enrollmentCode: expired.code });
  assert.equal(exp.ok, false);
  if (!exp.ok) assert.equal(exp.error, 'ENROLLMENT_CODE_EXPIRED');
});

test('P08 routes: agent update-check + download agent token se, setup gate jawab mein', () => {
  const routes = readFileSync(new URL('../server/routes/printer-core.ts', import.meta.url), 'utf8');
  assert.match(routes, /\/agents\/desktop-app\/update-check/);
  assert.match(routes, /authenticateAgentStation\(state, extractBearerToken\(req\)\)/);
  assert.match(routes, /testPrintRequired: true/);
  assert.match(routes, /machineId: body\.machineId/);
});

test('P08 waiter phone queue: hub band ho to order phone par, UUID wahi', () => {
  const waiter = readFileSync(new URL('../src/components/WaiterHandheldWorkspace.tsx', import.meta.url), 'utf8');
  assert.match(waiter, /queuePendingWaiterOrder/);
  assert.match(waiter, /order saved on this phone and will send automatically/);
  assert.match(waiter, /queued on this phone/);
  const lib = readFileSync(new URL('../src/lib/waiter-pending-queue.ts', import.meta.url), 'utf8');
  assert.match(lib, /existing\.some\(\(o\) => o\.uuid === order\.uuid\)/);
  writeFileSync(join(tmpdir(), 'p08-marker.txt'), 'ok');
});
