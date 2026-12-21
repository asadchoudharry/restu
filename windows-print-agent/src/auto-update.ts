/**
 * Desktop application auto-update.
 *
 * The enrolled agent asks the server (its own agent token, no browser
 * login) whether a newer installer is in the admin panel, downloads it
 * in the background, verifies SHA-256 against the server record, and
 * stages it atomically. Applying runs the staged installer silently:
 * the updater re-verifies the zip hash at apply time, rejects unsafe
 * zip entries, checks the Authenticode signature of anything signed
 * (an invalid signature aborts; unsigned stays a logged warning until
 * the signing certificate exists), stops only this install's process
 * gracefully first, then health-checks the new agent and rolls back
 * to the retained previous installer when one was supplied and the
 * new version does not come up healthy.
 *
 * Unsigned limit stays: the installer is not code-signed yet, so
 * SmartScreen may warn on first manual install. Certificate
 * procurement is a business decision; Smart App Control must never be
 * turned off. Once releases are signed, callers pass
 * requireSignedInstaller so an unsigned update is refused outright.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  downloadUrl: string | null;
  sha256: string | null;
  sizeBytes: number | null;
  notes: string;
  checkedAt: string;
}

export interface StagedUpdate {
  version: string;
  zipPath: string;
  sha256: string;
  stagedAt: string;
}

export const MAX_UPDATE_BYTES = 200 * 1024 * 1024;

export function compareVersions(a: string, b: string): number {
  const clean = (v: string) => String(v || '0').trim().replace(/^v/i, '').split('-')[0];
  const pa = clean(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = clean(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

/** Version strings become file names; only plain dotted numbers pass. */
export function isSafeVersion(v: string): boolean {
  return /^\d+(\.\d+){0,3}$/.test(String(v || '').trim());
}

export function isSha256Hex(v: unknown): v is string {
  return typeof v === 'string' && /^[0-9a-f]{64}$/i.test(v.trim());
}

/**
 * The agent token must never travel over plain HTTP to a real host.
 * Loopback HTTP stays allowed for local development servers only.
 */
export function assertSecureCloudUrl(cloudBaseUrl: string): URL {
  let url: URL;
  try {
    url = new URL(cloudBaseUrl);
  } catch {
    throw new Error('Update server address is not valid. Nothing was downloaded.');
  }
  const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '::1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('Update server address is not secure (HTTPS required). Nothing was downloaded.');
  }
  return url;
}

export function parseUpdateCheck(body: unknown, currentVersion: string): UpdateInfo {
  const b = (body || {}) as Record<string, unknown>;
  const release = (b.release || null) as Record<string, unknown> | null;
  const latestVersion = typeof b.latestVersion === 'string' ? b.latestVersion : null;
  const downloadUrl = release && typeof release.downloadUrl === 'string' ? release.downloadUrl : null;
  const sha256 = release && isSha256Hex(release.sha256) ? release.sha256.trim().toLowerCase() : null;
  const sizeBytes =
    release && typeof release.sizeBytes === 'number' && Number.isInteger(release.sizeBytes) &&
    release.sizeBytes > 0 && release.sizeBytes <= MAX_UPDATE_BYTES
      ? release.sizeBytes
      : null;
  // An update is only offerable when every field needed to verify it
  // is present and well-formed; a malformed record is "no update",
  // never a download attempt.
  const offerable = Boolean(
    b.updateAvailable && latestVersion && isSafeVersion(latestVersion) &&
    compareVersions(latestVersion, currentVersion) > 0 &&
    downloadUrl && sha256 && sizeBytes
  );
  return {
    currentVersion,
    latestVersion,
    updateAvailable: offerable,
    downloadUrl,
    sha256,
    sizeBytes,
    notes: release && typeof release.notes === 'string' ? release.notes : '',
    checkedAt: new Date().toISOString(),
  };
}

export async function checkForUpdate(params: {
  cloudBaseUrl: string;
  tenantId: string;
  agentToken: string;
  currentVersion: string;
  fetchImpl?: typeof fetch;
}): Promise<UpdateInfo> {
  const base = assertSecureCloudUrl(params.cloudBaseUrl);
  const doFetch = params.fetchImpl || fetch;
  const url = `${base.toString().replace(/\/$/, '')}/api/v1/agents/desktop-app/update-check?current=${encodeURIComponent(params.currentVersion)}`;
  const res = await doFetch(url, {
    headers: { Authorization: `Bearer ${params.agentToken}`, 'x-rektrs-tenant': params.tenantId },
    signal: AbortSignal.timeout(15000),
    redirect: 'error',
  });
  if (!res.ok) throw new Error(`Update check failed (server ${res.status}).`);
  return parseUpdateCheck(await res.json().catch(() => ({})), params.currentVersion);
}

export function sha256Hex(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const chunk = Buffer.alloc(1024 * 1024);
    let read = 0;
    do {
      read = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (read > 0) hash.update(chunk.subarray(0, read));
    } while (read > 0);
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

/** Write + fsync + rename: readers only ever see the complete file. */
function writeFileAtomic(filePath: string, data: string): void {
  const tmp = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeSync(fd, data, null, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, filePath);
}

// One staging operation per updates directory at a time, so two
// overlapping downloads cannot interleave zip and staged.json.
const stagingLocks = new Map<string, Promise<unknown>>();
function withStagingLock<T>(updatesDir: string, run: () => Promise<T>): Promise<T> {
  const key = path.resolve(updatesDir);
  const previous = stagingLocks.get(key) || Promise.resolve();
  const next = previous.catch(() => undefined).then(run);
  stagingLocks.set(key, next);
  void next.catch(() => undefined).finally(() => {
    if (stagingLocks.get(key) === next) stagingLocks.delete(key);
  });
  return next;
}

/**
 * Download + verify + stage. The body is streamed to a unique temp
 * file with a running hash and a hard size cap (never buffered whole
 * in memory); only a size- and hash-verified zip is renamed into
 * place, and staged.json is written atomically after it. A mismatch
 * deletes the temp file and throws — a corrupted or swapped
 * installer is never applied.
 */
export async function downloadAndStageUpdate(params: {
  cloudBaseUrl: string;
  tenantId: string;
  agentToken: string;
  info: UpdateInfo;
  updatesDir: string;
  fetchImpl?: typeof fetch;
}): Promise<StagedUpdate> {
  return withStagingLock(params.updatesDir, () => downloadAndStageLocked(params));
}

async function downloadAndStageLocked(params: {
  cloudBaseUrl: string;
  tenantId: string;
  agentToken: string;
  info: UpdateInfo;
  updatesDir: string;
  fetchImpl?: typeof fetch;
}): Promise<StagedUpdate> {
  const { info } = params;
  if (!info.updateAvailable || !info.latestVersion || !info.downloadUrl || !info.sha256 || !info.sizeBytes) {
    throw new Error('No update is available to download.');
  }
  if (!isSafeVersion(info.latestVersion)) {
    throw new Error('Update version from the server is not valid. Nothing was staged.');
  }
  if (!isSha256Hex(info.sha256)) {
    throw new Error('Update integrity record from the server is not valid. Nothing was staged.');
  }
  if (info.sizeBytes > MAX_UPDATE_BYTES) {
    throw new Error('Update download is unexpectedly large. Nothing was staged.');
  }
  const doFetch = params.fetchImpl || fetch;
  // Same-origin only: the request carries the agent token, so an
  // absolute downloadUrl from a compromised or faulty server response
  // must never send that token (or fetch an installer) from another
  // host. Redirects are refused for the same reason.
  const base = assertSecureCloudUrl(params.cloudBaseUrl);
  const resolved = new URL(info.downloadUrl, base);
  if (resolved.origin !== base.origin) {
    throw new Error('Update download address is not on this tenant server. Nothing was staged.');
  }
  const res = await doFetch(resolved.toString(), {
    headers: { Authorization: `Bearer ${params.agentToken}`, 'x-rektrs-tenant': params.tenantId },
    signal: AbortSignal.timeout(180000),
    redirect: 'error',
  });
  if (!res.ok) throw new Error(`Update download failed (server ${res.status}).`);
  const declared = Number(res.headers?.get?.('content-length') || 0);
  if (declared > MAX_UPDATE_BYTES || (declared > 0 && declared !== info.sizeBytes)) {
    throw new Error('Update download size does not match the server record. Nothing was staged.');
  }

  fs.mkdirSync(params.updatesDir, { recursive: true });
  const zipPath = path.join(params.updatesDir, `ZillBill-Print-Agent-v${info.latestVersion}.zip`);
  const tmpPath = `${zipPath}.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
  const hash = crypto.createHash('sha256');
  let total = 0;
  let head = Buffer.alloc(0);
  const fd = fs.openSync(tmpPath, 'w');
  try {
    const writeChunk = (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_UPDATE_BYTES || total > info.sizeBytes!) {
        throw new Error('Update download is larger than the server record. Nothing was staged.');
      }
      if (head.length < 4) head = Buffer.concat([head, chunk]).subarray(0, 4);
      hash.update(chunk);
      fs.writeSync(fd, chunk);
    };
    if (res.body && typeof (res.body as ReadableStream).getReader === 'function') {
      const reader = (res.body as ReadableStream<Uint8Array>).getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.length) writeChunk(Buffer.from(value));
      }
    } else {
      writeChunk(Buffer.from(await res.arrayBuffer()));
    }
    fs.fsyncSync(fd);
  } catch (err) {
    try { fs.closeSync(fd); } catch { /* already closed */ }
    try { fs.unlinkSync(tmpPath); } catch { /* temp already gone */ }
    throw err;
  }
  fs.closeSync(fd);

  const fail = (message: string): never => {
    try { fs.unlinkSync(tmpPath); } catch { /* temp already gone */ }
    throw new Error(message);
  };
  if (total !== info.sizeBytes) {
    fail('Update download is incomplete (size mismatch). Nothing was staged; try again.');
  }
  // A zip starts with the local-file-header signature PK\x03\x04.
  if (!(head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04)) {
    fail('Update download is not an installer package. Nothing was staged.');
  }
  const digest = hash.digest('hex');
  if (digest.toLowerCase() !== info.sha256.toLowerCase()) {
    fail('Update download failed its integrity check (SHA-256 mismatch). Nothing was staged.');
  }
  fs.renameSync(tmpPath, zipPath);
  const staged: StagedUpdate = {
    version: info.latestVersion,
    zipPath,
    sha256: digest,
    stagedAt: new Date().toISOString(),
  };
  writeFileAtomic(path.join(params.updatesDir, 'staged.json'), JSON.stringify(staged, null, 2));
  return staged;
}

function insideDir(filePath: string, dir: string): boolean {
  const resolved = path.resolve(filePath);
  const root = path.resolve(dir);
  return resolved.startsWith(root + path.sep);
}

export function readStagedUpdate(updatesDir: string, currentVersion?: string): StagedUpdate | null {
  try {
    const parsed = JSON.parse(
      fs.readFileSync(path.join(updatesDir, 'staged.json'), 'utf8')
    ) as StagedUpdate;
    if (!parsed.version || !isSafeVersion(parsed.version) || !parsed.zipPath || !fs.existsSync(parsed.zipPath)) return null;
    // The zip must live inside the updates directory; staged.json must
    // not be usable to reference arbitrary paths.
    if (!insideDir(parsed.zipPath, updatesDir)) return null;
    // Never offer a downgrade/same-version "update" from a stale record.
    if (currentVersion && compareVersions(parsed.version, currentVersion) <= 0) return null;
    // Re-verify at read/install time: the staged zip could have been
    // swapped or corrupted on disk after staging.
    if (!isSha256Hex(parsed.sha256) || sha256File(parsed.zipPath).toLowerCase() !== parsed.sha256.toLowerCase()) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Retained installer zip for a version already in the updates dir. */
export function findInstallerZip(updatesDir: string, version: string): string | null {
  if (!isSafeVersion(version)) return null;
  const candidate = path.join(updatesDir, `ZillBill-Print-Agent-v${version}.zip`);
  return fs.existsSync(candidate) ? candidate : null;
}

/** Keep the installer that produced the running version, for rollback. */
export function rememberCurrentInstaller(updatesDir: string, version: string, zipPath: string): void {
  try {
    if (!isSafeVersion(version) || !insideDir(zipPath, updatesDir) || !fs.existsSync(zipPath)) return;
    fs.mkdirSync(updatesDir, { recursive: true });
    writeFileAtomic(
      path.join(updatesDir, 'previous.json'),
      JSON.stringify(
        { version, zipPath, sha256: sha256File(zipPath), savedAt: new Date().toISOString() },
        null,
        2
      )
    );
  } catch {
    /* rollback record is best-effort */
  }
}

export function readPreviousInstaller(
  updatesDir: string
): { version: string; zipPath: string; sha256?: string } | null {
  try {
    const parsed = JSON.parse(
      fs.readFileSync(path.join(updatesDir, 'previous.json'), 'utf8')
    ) as { version: string; zipPath: string; sha256?: string };
    if (!parsed.version || !isSafeVersion(parsed.version) || !parsed.zipPath || !fs.existsSync(parsed.zipPath)) return null;
    if (!insideDir(parsed.zipPath, updatesDir)) return null;
    // Rollback is held to the same integrity bar as an update: when a
    // hash was recorded, a swapped or corrupted zip is never run.
    // Records written before hashes existed carry none and are the
    // only ones accepted without one.
    if (parsed.sha256 !== undefined &&
        (!isSha256Hex(parsed.sha256) || sha256File(parsed.zipPath).toLowerCase() !== parsed.sha256.toLowerCase())) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

const psQuote = (value: string) => `'${String(value).replace(/'/g, "''")}'`;

/**
 * PowerShell updater: re-verify the staged zip hash at apply time,
 * reject unsafe zip entries, wait for this process to exit (file lock
 * released; graceful close first, force only this install's process
 * as a last resort), extract, verify signatures, run the installer
 * silently, then health-check the new agent. If the installer fails
 * or the new agent does not answer healthy and a rollback zip was
 * supplied, the previous installer is run the same verified way;
 * otherwise the existing agent is relaunched through its scheduled
 * task so Edge Hub is never left down. Everything is logged.
 */
export function updaterScript(params: {
  zipPath: string;
  workDir: string;
  waitForPid: number;
  expectedSha256?: string | null;
  expectedVersion?: string | null;
  rollbackZipPath?: string | null;
  rollbackSha256?: string | null;
  agentExePath?: string | null;
  healthUrl?: string;
  healthTimeoutSec?: number;
  requireSignedInstaller?: boolean;
}): string {
  const zip = psQuote(params.zipPath);
  const work = psQuote(params.workDir);
  const expectedSha = params.expectedSha256 && isSha256Hex(params.expectedSha256)
    ? psQuote(params.expectedSha256.toLowerCase()) : '$null';
  const rollbackZip = params.rollbackZipPath ? psQuote(params.rollbackZipPath) : '$null';
  const rollbackSha = params.rollbackSha256 && isSha256Hex(params.rollbackSha256)
    ? psQuote(params.rollbackSha256.toLowerCase()) : '$null';
  const expectedVersion = params.expectedVersion && isSafeVersion(params.expectedVersion)
    ? psQuote(params.expectedVersion) : '$null';
  const agentExe = params.agentExePath ? psQuote(params.agentExePath) : '$null';
  const healthUrl = psQuote(params.healthUrl || 'http://127.0.0.1:18182/api/status');
  const healthTimeout = Math.min(300, Math.max(15, Math.floor(params.healthTimeoutSec || 90)));
  const requireSigned = params.requireSignedInstaller ? '$true' : '$false';
  const pid = Math.floor(params.waitForPid) || 0;

  return [
    "$ErrorActionPreference = 'Continue'",
    `$workDir = ${work}`,
    "$log = Join-Path $workDir 'update-log.txt'",
    'function Log($m) { try { Add-Content -Path $log -Value ((Get-Date -Format o) + \' \' + $m) } catch { } }',
    `Log 'Updater started; waiting for agent pid ${pid} to exit.'`,
    '',
    '# --- integrity + package safety helpers ---',
    'function Test-ZipHash($path, $expected) {',
    '  if (-not $expected) { Log "WARNING: no recorded SHA-256 for $path; hash check skipped."; return $true }',
    '  if (-not (Test-Path $path)) { Log "ERROR: package missing: $path"; return $false }',
    '  $actual = (Get-FileHash -Path $path -Algorithm SHA256).Hash.ToLower()',
    '  if ($actual -ne $expected.ToLower()) { Log "ERROR: SHA-256 mismatch for $path; refusing to run it."; return $false }',
    "  Log 'SHA-256 verified.'; return $true",
    '}',
    'function Test-ZipEntriesSafe($path) {',
    '  try {',
    '    Add-Type -AssemblyName System.IO.Compression.FileSystem',
    '    $archive = [System.IO.Compression.ZipFile]::OpenRead($path)',
    '    try {',
    '      $total = 0',
    '      foreach ($entry in $archive.Entries) {',
    '        $name = $entry.FullName.Replace(\'\\\', \'/\')',
    '        if ($name.StartsWith(\'/\') -or $name -match \'^[A-Za-z]:\' -or ($name -split \'/\') -contains \'..\') {',
    '          Log "ERROR: unsafe zip entry refused: $name"; return $false',
    '        }',
    '        $total += $entry.Length',
    '        if ($total -gt 1073741824) { Log \'ERROR: update package expands too large; refused.\'; return $false }',
    '      }',
    '      return $true',
    '    } finally { $archive.Dispose() }',
    '  } catch { Log ("ERROR: update package could not be read: " + $_.Exception.Message); return $false }',
    '}',
    'function Test-Signature($path, $requireSigned) {',
    '  if (-not (Test-Path $path)) { return $true }',
    '  try {',
    '    $sig = Get-AuthenticodeSignature -FilePath $path',
    '    if ($sig.Status -eq \'Valid\') { Log "Signature valid: $path"; return $true }',
    '    if ($sig.Status -eq \'NotSigned\') {',
    '      if ($requireSigned) { Log "ERROR: unsigned file refused (signed releases required): $path"; return $false }',
    '      Log "WARNING: file is not code-signed yet: $path"; return $true',
    '    }',
    '    Log "ERROR: signature status $($sig.Status) refused: $path"; return $false',
    '  } catch { Log ("WARNING: signature check unavailable for " + $path + ": " + $_.Exception.Message); return (-not $requireSigned) }',
    '}',
    '',
    '# --- stop only this install, gracefully first ---',
    'function Stop-AgentGracefully {',
    '  # Ask the agent API to stop services first (clean DB close);',
    '  # the token sits two folders above the apply work directory.',
    '  try {',
    '    $tokenPath = Join-Path (Split-Path (Split-Path $workDir -Parent) -Parent) \'gui-token.txt\'',
    '    if (Test-Path $tokenPath) {',
    '      $token = (Get-Content $tokenPath -Raw).Trim()',
    '      $null = Invoke-RestMethod -Uri \'http://127.0.0.1:18182/api/agent/action\' -Method Post -Headers @{ \'x-zb-gui-token\' = $token } -ContentType \'application/json\' -Body \'{"action":"stop"}\' -TimeoutSec 10',
    '      Log \'Agent services stopped through the local API.\'',
    '    }',
    '  } catch { }',
    `  try { Wait-Process -Id ${pid} -Timeout 20 -ErrorAction SilentlyContinue } catch { }`,
    '  $procs = @(Get-Process -Name \'zillbill-print-agent\' -ErrorAction SilentlyContinue | Where-Object {',
    '    try { $_.Path -and ($_.Path -like \'*\\ZillBillPrintAgent\\zillbill-print-agent.exe\') } catch { $false }',
    '  })',
    '  $windowClosed = $false',
    '  foreach ($p in $procs) { try { if ($p.CloseMainWindow()) { $windowClosed = $true } } catch { } }',
    '  $deadline = (Get-Date).AddSeconds($(if ($windowClosed) { 10 } else { 2 }))',
    '  while ((Get-Date) -lt $deadline -and @($procs | Where-Object { -not $_.HasExited }).Count -gt 0) { Start-Sleep -Milliseconds 500 }',
    '  foreach ($p in $procs) {',
    '    if (-not $p.HasExited) { Log "WARNING: agent pid $($p.Id) did not exit gracefully; forcing only that process."; Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }',
    '  }',
    '}',
    '',
    'function Start-ExistingAgent {',
    '  try { Start-ScheduledTask -TaskName \'ZillBill Print Agent\' -ErrorAction Stop; Log \'Existing agent relaunched through its scheduled task.\'; return } catch { }',
    `  $exe = ${agentExe}`,
    '  if ($exe -and (Test-Path $exe)) { Start-Process $exe -ArgumentList \'--service\' -WindowStyle Hidden; Log \'Existing agent relaunched directly.\'; return }',
    '  Log \'ERROR: could not relaunch the existing agent automatically; open ZillBill Print Agent from the desktop.\'',
    '}',
    '',
    'function Test-AgentHealthy($timeoutSec) {',
    '  $deadline = (Get-Date).AddSeconds($timeoutSec)',
    '  while ((Get-Date) -lt $deadline) {',
    '    try {',
    `      $r = Invoke-WebRequest -Uri ${healthUrl} -UseBasicParsing -TimeoutSec 4`,
    '      if ($r.StatusCode -ge 200 -and $r.StatusCode -lt 500) { return $true }',
    '    } catch {',
    '      # 401/403 still proves the new agent process is up and answering.',
    '      if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -lt 500) { return $true }',
    '    }',
    '    Start-Sleep -Seconds 3',
    '  }',
    '  return $false',
    '}',
    '',
    'function Invoke-InstallerPackage($packageZip, $packageSha, $label) {',
    '  if (-not (Test-ZipHash $packageZip $packageSha)) { return $false }',
    '  if (-not (Test-ZipEntriesSafe $packageZip)) { return $false }',
    '  $extract = Join-Path $workDir (\'extracted-\' + $label)',
    '  if (Test-Path $extract) { Remove-Item $extract -Recurse -Force -ErrorAction SilentlyContinue }',
    '  try { Expand-Archive -Path $packageZip -DestinationPath $extract -Force -ErrorAction Stop }',
    '  catch { Log ("ERROR: extract failed: " + $_.Exception.Message); return $false }',
    '  $installer = Join-Path $extract \'Install-ZillBill-Print-Agent.ps1\'',
    '  if (-not (Test-Path $installer)) { Log \'ERROR: installer script missing in update package.\'; return $false }',
    `  if (-not (Test-Signature $installer ${requireSigned})) { return $false }`,
    '  $exeInPackage = Get-ChildItem $extract -Filter \'zillbill-print-agent.exe\' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1',
    `  if ($exeInPackage -and -not (Test-Signature $exeInPackage.FullName ${requireSigned})) { return $false }`,
    `  if ($label -eq 'update' -and ${expectedVersion} -and $exeInPackage) {`,
    '    $fileVersion = $exeInPackage.VersionInfo.FileVersion',
    `    if ($fileVersion -and $fileVersion -ne ${expectedVersion} -and $fileVersion -ne (${expectedVersion} + '.0')) {`,
    `      Log "ERROR: package exe version $fileVersion does not match expected ${expectedVersion}; refused."; return $false`,
    '    }',
    '  }',
    "  Log 'Running installer silently.'",
    '  $proc = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$installer`" -Silent"',
    '  Log (\'Installer finished with exit code \' + $proc.ExitCode + \'.\')',
    '  return ($proc.ExitCode -eq 0)',
    '}',
    '',
    'Stop-AgentGracefully',
    'Start-Sleep -Seconds 1',
    `$installed = Invoke-InstallerPackage ${zip} ${expectedSha} 'update'`,
    'if ($installed) {',
    `  Log 'Installer reported success; waiting up to ${healthTimeout}s for the new agent to answer healthy.'`,
    `  if (Test-AgentHealthy ${healthTimeout}) { Log 'Update healthy. Done.'; exit 0 }`,
    '  Log \'ERROR: new agent did not become healthy in time.\'',
    '} else {',
    '  Log \'ERROR: update install failed.\'',
    '}',
    '',
    '# --- rollback / relaunch: never leave Edge Hub down ---',
    `if (${rollbackZip}) {`,
    "  Log 'Rolling back to the retained previous installer.'",
    '  Stop-AgentGracefully',
    `  if (Invoke-InstallerPackage ${rollbackZip} ${rollbackSha} 'rollback') {`,
    `    if (Test-AgentHealthy ${healthTimeout}) { Log 'Rollback healthy. The previous version is running again.'; exit 2 }`,
    '    Log \'ERROR: rollback installed but did not become healthy.\'',
    '  } else { Log \'ERROR: rollback installer failed.\' }',
    '}',
    'Start-ExistingAgent',
    'exit 1',
    '',
  ].join('\r\n');
}
