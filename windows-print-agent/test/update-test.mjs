// P08 auto-update: version compare, check parse, download verify/stage,
// hash mismatch rejection, updater script safety. Run after build.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  compareVersions,
  downloadAndStageUpdate,
  parseUpdateCheck,
  readStagedUpdate,
  updaterScript,
} from '../dist/auto-update.js';

let n = 0;
const ok = (cond, label) => { assert.ok(cond, label); n += 1; console.log('ok -', label); };

ok(compareVersions('1.3.0', '1.2.9') === 1, '1.3.0 > 1.2.9');
ok(compareVersions('1.2.10', '1.2.9') === 1, 'numeric compare 1.2.10 > 1.2.9');
ok(compareVersions('1.3.0', '1.3.0') === 0, 'same version equal');

const info = parseUpdateCheck({
  latestVersion: '1.3.0',
  updateAvailable: true,
  release: { downloadUrl: '/api/v1/agents/desktop-app/releases/x/download', sha256: 'abc', sizeBytes: 10, notes: 'P08' },
}, '1.2.7');
ok(info.updateAvailable && info.latestVersion === '1.3.0', 'update check parse');
ok(!parseUpdateCheck({ latestVersion: '1.2.7', updateAvailable: true, release: {} }, '1.3.0').updateAvailable,
  'older latest never offered as update');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-update-'));
const payload = Buffer.from('PK\x03\x04 fake installer zip bytes');
const sha = crypto.createHash('sha256').update(payload).digest('hex');
const goodInfo = { ...info, sha256: sha, sizeBytes: payload.length };
const fetchGood = async () => new Response(payload, { status: 200 });
const staged = await downloadAndStageUpdate({
  cloudBaseUrl: 'https://sarayenawab.zillbill.com', tenantId: 'sarayenawab',
  agentToken: 'test', info: goodInfo, updatesDir: dir, fetchImpl: fetchGood,
});
ok(staged.version === '1.3.0' && fs.existsSync(staged.zipPath), 'download verified and staged');
ok(readStagedUpdate(dir)?.version === '1.3.0', 'staged record readable');

let rejected = false;
try {
  await downloadAndStageUpdate({
    cloudBaseUrl: 'https://sarayenawab.zillbill.com', tenantId: 'sarayenawab',
    agentToken: 'test', info: { ...goodInfo, sha256: '0'.repeat(64) },
    updatesDir: dir, fetchImpl: fetchGood,
  });
} catch { rejected = true; }
ok(rejected, 'SHA-256 mismatch rejected, nothing applied');

const script = updaterScript({ zipPath: "C:\\updates\\v1.3.0.zip", workDir: 'C:\\updates\\apply', waitForPid: 4242 });
ok(script.includes('Wait-Process -Id 4242'), 'updater waits for old process (lock fix)');
ok(script.includes('-Silent'), 'updater runs installer silently');
ok(script.includes('Expand-Archive'), 'updater extracts staged zip');

console.log(`update-test: ${n} checks PASS`);
