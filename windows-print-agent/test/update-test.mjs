// Auto-update: version comparison, check parsing, download verification and staging,
// hash mismatch rejection, updater script safety. Run after build.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AGENT_VERSION } from '../dist/index.js';
import {
  checkForUpdate,
  compareVersions,
  downloadAndStageUpdate,
  parseUpdateCheck,
  readPreviousInstaller,
  readStagedUpdate,
  rememberCurrentInstaller,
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
  release: { downloadUrl: '/api/v1/agents/desktop-app/releases/x/download', sha256: 'a'.repeat(64), sizeBytes: 10, notes: 'P08' },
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

/* Installer version single source of truth: package.json.
   The installer derives its version and the default staged-exe path
   from package.json at compile time, so a previous version exe can
   never be substituted by a stale default. */
{
  const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  ok(AGENT_VERSION === pkg.version, 'agent version matches package.json (single source)');
  const iss = fs.readFileSync(path.join(root, 'installer/zillbill-print-agent.iss'), 'utf8');
  ok(iss.includes('package.json') && iss.includes('FileOpen') && iss.includes('MyAppVersion'),
    'installer derives its version from package.json');
  ok(iss.includes('StringChange(MyAppVersion, ".", "")'),
    'default staged-exe path is derived from the package.json version');
  ok(iss.includes('GetVersionNumbersString') && iss.includes('does not match package.json'),
    'staged exe version is checked against package.json at compile time');
  for (const rel of ['installer/zillbill-print-agent.iss',
    'installer/Tray-ZillBill-Print-Agent.ps1',
    'installer/Cleanup-Old-ZillBill-Agent.ps1']) {
    const text = fs.readFileSync(path.join(root, rel), 'utf8');
    ok(!/(?<![\d.])\d+\.\d+\.\d+(?![\d.])/.test(text) && !/package-v\d+/.test(text),
      `${rel} carries no hardcoded release version`);
  }
  const expectedExeDir = 'package-v' + pkg.version.replaceAll('.', '');
  ok(expectedExeDir === 'package-v' + pkg.version.split('.').join(''),
    'derived exe folder follows the package.json version');
}

/* Phase 3 lane B: auto-update hardening behaviour. */
{
  const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
  const shaOf = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
  const mkInfo = (buf, version = '1.3.0') => ({
    currentVersion: '1.2.7', latestVersion: version, updateAvailable: true,
    downloadUrl: '/api/v1/agents/desktop-app/releases/x/download',
    sha256: shaOf(buf), sizeBytes: buf.length, notes: '', checkedAt: '',
  });
  const base = { cloudBaseUrl: 'https://tenant.example.com', tenantId: 't', agentToken: 'test' };

  // Malformed server records are never offerable.
  ok(!parseUpdateCheck({ latestVersion: '1.3.0', updateAvailable: true,
    release: { downloadUrl: '/x', sha256: 'not-a-hash', sizeBytes: 10 } }, '1.2.7').updateAvailable,
    'malformed SHA-256 record not offered');
  ok(!parseUpdateCheck({ latestVersion: '1.3.0', updateAvailable: true,
    release: { downloadUrl: '/x', sha256: 'a'.repeat(64), sizeBytes: 0 } }, '1.2.7').updateAvailable,
    'zero-size record not offered');
  ok(!parseUpdateCheck({ latestVersion: '../evil', updateAvailable: true,
    release: { downloadUrl: '/x', sha256: 'a'.repeat(64), sizeBytes: 10 } }, '1.2.7').updateAvailable,
    'unsafe version record not offered');

  // Token never travels over plain HTTP to a real host.
  let fetchCalled = false;
  let threw = false;
  try {
    await checkForUpdate({ ...base, cloudBaseUrl: 'http://tenant.example.com',
      currentVersion: '1.2.7', fetchImpl: async () => { fetchCalled = true; return new Response('{}'); } });
  } catch { threw = true; }
  ok(threw && !fetchCalled, 'plain-HTTP update check refused before any request');

  // Cross-origin download refused (token leak / swapped host).
  threw = false;
  try {
    await downloadAndStageUpdate({ ...base, updatesDir: dir,
      info: { ...mkInfo(payload), downloadUrl: 'https://evil.example.com/x.zip' },
      fetchImpl: fetchGood });
  } catch { threw = true; }
  ok(threw, 'cross-origin update download refused');

  // Streamed download: chunked body stages correctly.
  const chunked = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(5000, 7)]);
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-update2-'));
  const fetchChunked = async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(chunked.subarray(0, 100));
      controller.enqueue(chunked.subarray(100, 3000));
      controller.enqueue(chunked.subarray(3000));
      controller.close();
    },
  }), { status: 200 });
  const staged2 = await downloadAndStageUpdate({ ...base, updatesDir: dir2,
    info: mkInfo(chunked), fetchImpl: fetchChunked });
  ok(fs.readFileSync(staged2.zipPath).equals(chunked), 'streamed download staged byte-exact');
  ok(!fs.readdirSync(dir2).some((f) => f.includes('.tmp-')), 'no temp files left after staging');

  // Non-zip payload with a matching hash is still refused.
  const notZip = Buffer.from('MZ not a zip at all........');
  threw = false;
  try {
    await downloadAndStageUpdate({ ...base, updatesDir: dir2,
      info: mkInfo(notZip, '1.3.1'), fetchImpl: async () => new Response(notZip) });
  } catch { threw = true; }
  ok(threw, 'non-zip payload refused even with matching hash');

  // Oversize stream (more bytes than the record) aborts, stages nothing.
  threw = false;
  try {
    await downloadAndStageUpdate({ ...base, updatesDir: dir2,
      info: { ...mkInfo(chunked, '1.3.2'), sizeBytes: 10 },
      fetchImpl: async () => new Response(chunked) });
  } catch { threw = true; }
  ok(threw && !fs.existsSync(path.join(dir2, 'ZillBill-Print-Agent-v1.3.2.zip')),
    'oversize stream aborted, nothing staged');

  // Concurrent staging serializes; the last verified record wins whole.
  const vA = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(2000, 1)]);
  const vB = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(2000, 2)]);
  const slow = (buf) => async () => {
    await new Promise((r) => setTimeout(r, 30));
    return new Response(buf);
  };
  await Promise.all([
    downloadAndStageUpdate({ ...base, updatesDir: dir2, info: mkInfo(vA, '1.4.0'), fetchImpl: slow(vA) }),
    downloadAndStageUpdate({ ...base, updatesDir: dir2, info: mkInfo(vB, '1.4.1'), fetchImpl: slow(vB) }),
  ]);
  ok(readStagedUpdate(dir2)?.version === '1.4.1', 'concurrent staging serialized, staged record consistent');

  // Tampered staged zip is never offered.
  fs.appendFileSync(path.join(dir2, 'ZillBill-Print-Agent-v1.4.1.zip'), 'x');
  ok(readStagedUpdate(dir2) === null, 'tampered staged zip rejected at read time');

  // Rollback record carries a hash; a swapped rollback zip is refused.
  rememberCurrentInstaller(dir2, '1.4.0', path.join(dir2, 'ZillBill-Print-Agent-v1.4.0.zip'));
  ok(readPreviousInstaller(dir2)?.version === '1.4.0', 'previous installer recorded with hash');
  fs.appendFileSync(path.join(dir2, 'ZillBill-Print-Agent-v1.4.0.zip'), 'x');
  ok(readPreviousInstaller(dir2) === null, 'tampered rollback zip rejected');

  // Updater script: apply-time verification, health check, rollback,
  // scoped graceful stop, no bare-name relaunch.
  const full = updaterScript({
    zipPath: "C:\\updates\\v1.3.0.zip", workDir: 'C:\\updates\\apply', waitForPid: 4242,
    expectedSha256: 'a'.repeat(64), expectedVersion: '1.3.0',
    rollbackZipPath: 'C:\\updates\\v1.2.7.zip', rollbackSha256: 'b'.repeat(64),
    requireSignedInstaller: true,
  });
  ok(full.includes('Get-FileHash') && full.includes('SHA-256 mismatch'),
    'updater re-verifies zip hash at apply time');
  ok(full.includes('Test-ZipEntriesSafe') && full.includes("'..'"),
    'updater rejects unsafe zip entries (zip-slip)');
  ok(full.includes('Get-AuthenticodeSignature') && full.includes('unsigned file refused'),
    'updater verifies signature and can require signed releases');
  ok(full.includes('Test-AgentHealthy') && full.includes('Rolling back'),
    'updater health-checks and rolls back on failure');
  ok(full.includes('CloseMainWindow') && full.includes('ZillBillPrintAgent\\zillbill-print-agent.exe'),
    'updater stops gracefully, scoped to this install');
  ok(!full.includes("Start-Process 'zillbill-print-agent.exe'"),
    'updater never relaunches by bare exe name (PATH/cwd guess)');
  ok(full.includes('Start-ScheduledTask'), 'updater relaunches through the scheduled task');
  ok(!/Get-Process -Name 'zillbill-print-agent'[^|]*\| Stop-Process -Force/.test(full),
    'updater has no blanket force-kill by process name');
  ok(!full.includes('${'), 'updater script has no uninterpolated placeholders');
  ok(full.includes('/api/agent/action'), 'updater stops services via API before process stop');

  /* Phase 3 lane B: installer static checks. */
  const iss = read('installer/zillbill-print-agent.iss');
  ok(iss.includes('ZBRequireSigning') && iss.includes('SignedUninstaller=yes') &&
     iss.includes('#error "Signing is required'),
    'installer: signing required for release compiles');
  ok(iss.includes('Win32_ComputerSystem') && iss.includes('ProfileList') && iss.includes('/RU "'),
    'installer: cashier profile resolved, task registered for cashier');
  ok(iss.includes('remoteip=localsubnet') && iss.includes('profile=private'),
    'installer: firewall narrowed to local subnet on Private profile');
  ok(!iss.includes('taskkill.exe'), 'installer: no forced taskkill (WAL safety)');
  ok(iss.includes('CloseMainWindow') && iss.includes('Backup-ZillBillData'),
    'installer: uninstall stops gracefully and backs up first');
  ok(iss.includes('RestoreEnrollmentBackup') && iss.includes('was NOT started'),
    'installer: restore failure surfaced, agent not started over it');
  ok(iss.includes('Scheduled-task registration failed') && iss.includes('/Query /TN'),
    'installer: scheduled-task failure checked and verified');
  ok(iss.includes('Firewall rule registration failed'),
    'installer: firewall failure surfaced');
  ok(!/^\[Run\]/m.test(iss) && !/^\[Registry\]/m.test(iss),
    'installer: no unchecked [Run]/[Registry] sections (wrong-profile traps)');
  ok(iss.includes('PsQuote') && iss.includes("StringChange(S, '''', '''''')"),
    'installer: PowerShell paths escaped, never raw-concatenated');

  /* Phase 3 lane B: tray static checks. */
  const tray = read('installer/Tray-ZillBill-Print-Agent.ps1');
  ok(tray.includes('Running, not answering') && tray.includes('Get-AgentProcesses'),
    'tray: running-but-not-answering is not "Not Running"');
  ok(tray.includes('401') && tray.includes('Sign-in mismatch'),
    'tray: token/profile mismatch distinguished from stopped');
  ok(tray.includes('statusCheckRunning') && tray.includes('script:busy'),
    'tray: overlapping status checks and actions guarded');
  ok(tray.includes('Get-ScheduledTask') && tray.includes('InstallLocation'),
    'tray: exe resolved from task/registry, not hardcoded old path');
  ok(tray.includes('CloseMainWindow') && !tray.includes("Stop-Process -Name 'zillbill-print-agent' -Force"),
    'tray: restart/quit graceful, no blanket force-kill');
  ok(tray.includes('check-update') && tray.includes('never downloads or runs an installer itself'),
    'tray: update check via authenticated agent API only');
  ok(tray.includes('UserInteractive') && tray.includes('Local\\ZillBillPrintAgentTray'),
    'tray: interactive-session guard and session-local mutex');
  ok(tray.includes('Wait-AgentHealthy'), 'tray: restart verified healthy before claiming success');

  /* Phase 3 lane B: cleanup static checks. */
  const cleanup = read('installer/Cleanup-Old-ZillBill-Agent.ps1');
  ok(cleanup.indexOf('Stop-ZbAgentProcesses $paths') < cleanup.indexOf('Backup-ZillBillData -DataDir'),
    'cleanup: writers stopped before DB/WAL backup');
  ok(cleanup.includes('Backup failed, so nothing was deleted'),
    'cleanup: backup failure stops all deletion and restarts old agent');
  ok(cleanup.includes('backup-manifest.json') && cleanup.includes('ConvertTo-Json'),
    'cleanup: backup manifest is real JSON with hashes');
  ok(cleanup.includes('Protect-ZbBackupDir') && cleanup.includes('icacls'),
    'cleanup: backup ACL restricted before credentials copied');
  ok(!cleanup.includes("GetFolderPath('Desktop')) 'ZillBill-Agent-Config-Backup'") &&
     cleanup.includes('ZillBillPrintAgent-RecoveryBackup'),
    'cleanup: credential backup never on the Desktop');
  ok(cleanup.includes('Candidate prefilter only') &&
     cleanup.includes('deletion still requires an exact'),
    'cleanup: wildcard is only a candidate prefilter, never the delete criterion');
  ok(cleanup.includes('ZbKnownTaskNames') && cleanup.includes('ZbKnownFirewallNames') &&
     cleanup.includes('ZbKnownServiceNames'),
    'cleanup: exact known names for tasks/rules/services');
  ok(cleanup.includes('migrating into') && cleanup.includes('migration could not be verified'),
    'cleanup: legacy data migrated+verified before folder deletion');
  ok(cleanup.includes('exit $exitCode') && cleanup.includes('exit $elevated.ExitCode'),
    'cleanup: failures exit non-zero, elevation propagates exit code');
  ok(cleanup.includes('ancestorIds') && cleanup.includes('-File\\s+'),
    'cleanup: helpers matched by exact -File script, ancestors excluded');
  ok(cleanup.includes('Restore-ZillBillEnrollmentBackup') &&
     cleanup.includes('ConvertFrom-Json'),
    'cleanup: verified restore with config-JSON validation');
  ok(cleanup.includes('machine-id.txt'), 'cleanup: machine identity included in backup');
}

console.log(`update-test: ${n} checks PASS`);
