/**
 * P08 — desktop app auto-update.
 *
 * The enrolled agent asks the server (its own agent token, no browser
 * login) whether a newer installer is in the admin panel, downloads it
 * in the background, verifies SHA-256 against the server record, and
 * stages it. Applying runs the staged installer silently: the old
 * process is stopped first (the ERROR CODE 1 file-lock class), the
 * enrollment config is preserved by the installer, and the previous
 * installer zip is kept for one-click rollback.
 *
 * Unsigned limit stays: the installer is not code-signed, SmartScreen
 * may warn on first manual install. Certificate is the owner's call;
 * Smart App Control must never be turned off.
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

export function compareVersions(a: string, b: string): number {
  const pa = String(a || '0').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

export function parseUpdateCheck(body: unknown, currentVersion: string): UpdateInfo {
  const b = (body || {}) as Record<string, unknown>;
  const release = (b.release || null) as Record<string, unknown> | null;
  const latestVersion = typeof b.latestVersion === 'string' ? b.latestVersion : null;
  return {
    currentVersion,
    latestVersion,
    updateAvailable: Boolean(
      b.updateAvailable && latestVersion && compareVersions(latestVersion, currentVersion) > 0
    ),
    downloadUrl: release && typeof release.downloadUrl === 'string' ? release.downloadUrl : null,
    sha256: release && typeof release.sha256 === 'string' ? release.sha256 : null,
    sizeBytes: release && typeof release.sizeBytes === 'number' ? release.sizeBytes : null,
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
  const doFetch = params.fetchImpl || fetch;
  const url = `${params.cloudBaseUrl.replace(/\/$/, '')}/api/v1/agents/desktop-app/update-check?current=${encodeURIComponent(params.currentVersion)}`;
  const res = await doFetch(url, {
    headers: { Authorization: `Bearer ${params.agentToken}`, 'x-rektrs-tenant': params.tenantId },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Update check failed (server ${res.status}).`);
  return parseUpdateCheck(await res.json().catch(() => ({})), params.currentVersion);
}

export function sha256Hex(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/**
 * Download + verify + stage. A hash mismatch deletes the file and
 * throws — a corrupted or swapped installer is never applied.
 */
export async function downloadAndStageUpdate(params: {
  cloudBaseUrl: string;
  tenantId: string;
  agentToken: string;
  info: UpdateInfo;
  updatesDir: string;
  fetchImpl?: typeof fetch;
}): Promise<StagedUpdate> {
  const { info } = params;
  if (!info.updateAvailable || !info.latestVersion || !info.downloadUrl || !info.sha256) {
    throw new Error('No update is available to download.');
  }
  const doFetch = params.fetchImpl || fetch;
  const url = info.downloadUrl.startsWith('http')
    ? info.downloadUrl
    : `${params.cloudBaseUrl.replace(/\/$/, '')}${info.downloadUrl}`;
  const res = await doFetch(url, {
    headers: { Authorization: `Bearer ${params.agentToken}`, 'x-rektrs-tenant': params.tenantId },
    signal: AbortSignal.timeout(180000),
  });
  if (!res.ok) throw new Error(`Update download failed (server ${res.status}).`);
  const buffer = Buffer.from(await res.arrayBuffer());
  if (info.sizeBytes && buffer.length !== info.sizeBytes) {
    throw new Error('Update download is incomplete (size mismatch). Nothing was staged; try again.');
  }
  const digest = sha256Hex(buffer);
  if (digest.toLowerCase() !== info.sha256.toLowerCase()) {
    throw new Error('Update download failed its integrity check (SHA-256 mismatch). Nothing was staged.');
  }
  fs.mkdirSync(params.updatesDir, { recursive: true });
  const zipPath = path.join(params.updatesDir, `ZillBill-Print-Agent-v${info.latestVersion}.zip`);
  const tmpPath = `${zipPath}.tmp`;
  fs.writeFileSync(tmpPath, buffer);
  fs.renameSync(tmpPath, zipPath);
  const staged: StagedUpdate = {
    version: info.latestVersion,
    zipPath,
    sha256: digest,
    stagedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(params.updatesDir, 'staged.json'), JSON.stringify(staged, null, 2));
  return staged;
}

export function readStagedUpdate(updatesDir: string): StagedUpdate | null {
  try {
    const parsed = JSON.parse(
      fs.readFileSync(path.join(updatesDir, 'staged.json'), 'utf8')
    ) as StagedUpdate;
    if (!parsed.version || !parsed.zipPath || !fs.existsSync(parsed.zipPath)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Keep the installer that produced the running version, for rollback. */
export function rememberCurrentInstaller(updatesDir: string, version: string, zipPath: string): void {
  try {
    fs.mkdirSync(updatesDir, { recursive: true });
    fs.writeFileSync(
      path.join(updatesDir, 'previous.json'),
      JSON.stringify({ version, zipPath, savedAt: new Date().toISOString() }, null, 2)
    );
  } catch {
    /* rollback record is best-effort */
  }
}

export function readPreviousInstaller(updatesDir: string): { version: string; zipPath: string } | null {
  try {
    const parsed = JSON.parse(
      fs.readFileSync(path.join(updatesDir, 'previous.json'), 'utf8')
    ) as { version: string; zipPath: string };
    if (!parsed.version || !parsed.zipPath || !fs.existsSync(parsed.zipPath)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * PowerShell updater: wait for this process to exit (file lock gone),
 * extract the staged zip, run the installer silently, log everything.
 * The installer itself stops any remaining old process and preserves
 * the enrollment config.
 */
export function updaterScript(params: {
  zipPath: string;
  workDir: string;
  waitForPid: number;
}): string {
  const zip = params.zipPath.replace(/'/g, "''");
  const work = params.workDir.replace(/'/g, "''");
  return [
    "$ErrorActionPreference = 'Continue'",
    `$log = Join-Path '${work}' 'update-log.txt'`,
    `function Log($m) { Add-Content -Path $log -Value ((Get-Date -Format o) + ' ' + $m) }`,
    `Log 'Updater started; waiting for agent pid ${params.waitForPid} to exit.'`,
    `try { Wait-Process -Id ${params.waitForPid} -Timeout 30 -ErrorAction SilentlyContinue } catch { }`,
    "Get-Process -Name 'zillbill-print-agent' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue",
    'Start-Sleep -Seconds 2',
    `$extract = Join-Path '${work}' 'extracted'`,
    'if (Test-Path $extract) { Remove-Item $extract -Recurse -Force -ErrorAction SilentlyContinue }',
    `Expand-Archive -Path '${zip}' -DestinationPath $extract -Force`,
    "Log 'Extracted. Running installer silently.'",
    "$installer = Join-Path $extract 'Install-ZillBill-Print-Agent.ps1'",
    "Start-Process powershell.exe -Verb RunAs -Wait -ArgumentList \"-NoProfile -ExecutionPolicy Bypass -File `\"$installer`\" -Silent\"",
    "Log 'Installer finished.'",
    '',
  ].join('\r\n');
}
