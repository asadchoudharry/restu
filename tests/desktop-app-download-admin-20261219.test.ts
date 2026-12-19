import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  isValidReleaseVersion,
  listDesktopAppReleases,
  sanitizeReleaseFileName,
  saveDesktopAppRelease,
} from '../server/services/desktop-app-releases.ts';

const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);

test('desktop app release save/list, latest pehle, wahi version replace', () => {
  const dir = mkdtempSync(join(tmpdir(), 'desktop-releases-'));
  const a = saveDesktopAppRelease({ version: '1.2.6', fileName: 'installer.zip', uploadedBy: 'Assad', buffer: zip, dir });
  assert.equal(a.version, '1.2.6');
  assert.equal(a.sizeBytes, zip.length);
  assert.match(a.sha256, /^[a-f0-9]{64}$/);
  const b = saveDesktopAppRelease({ version: '1.2.7', fileName: 'installer.zip', notes: 'fix', uploadedBy: 'Assad', buffer: zip, dir });
  assert.equal(listDesktopAppReleases(dir)[0].id, b.id);
  const c = saveDesktopAppRelease({ version: '1.2.7', fileName: 'installer2.zip', uploadedBy: 'Assad', buffer: Buffer.from([0x50, 0x4b, 9]), dir });
  const list = listDesktopAppReleases(dir);
  assert.equal(list.filter((r) => r.version === '1.2.7').length, 1);
  assert.equal(list[0].id, c.id);
});

test('galat version / file / non-zip reject', () => {
  const dir = mkdtempSync(join(tmpdir(), 'desktop-releases-'));
  assert.equal(isValidReleaseVersion('1.2.6'), true);
  assert.equal(isValidReleaseVersion('v1.2'), false);
  assert.equal(sanitizeReleaseFileName('../../evil.zip'), 'evil.zip');
  assert.equal(sanitizeReleaseFileName('setup.exe'), null);
  assert.throws(() => saveDesktopAppRelease({ version: 'x', fileName: 'a.zip', uploadedBy: 'A', buffer: zip, dir }), /INVALID_VERSION/);
  assert.throws(() => saveDesktopAppRelease({ version: '1.0.0', fileName: 'a.zip', uploadedBy: 'A', buffer: Buffer.from('nope'), dir }), /NOT_A_ZIP/);
});

test('routes: upload sirf master admin, download admin, panel mein jagah', () => {
  const routes = readFileSync(new URL('../server/routes/printer-core.ts', import.meta.url), 'utf8');
  assert.match(routes, /\/agents\/desktop-app\/releases/);
  assert.match(routes, /actor\.role !== 'PLATFORM_ADMIN'/);
  const panel = readFileSync(new URL('../src/components/PrintAgentStatusPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /Desktop App Download \/ Update/);
  assert.match(panel, /Download Installer/);
  assert.match(panel, /Naya Update Upload Karein/);
  const compose = readFileSync(new URL('../deploy/docker-compose.vps.yml', import.meta.url), 'utf8');
  assert.match(compose, /desktop-releases:\/app\/desktop-releases/);
});
