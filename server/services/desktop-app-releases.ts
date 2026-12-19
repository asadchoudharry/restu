/**
 * Desktop Print Agent releases — admin panel download/update jagah.
 *
 * Assad order 2026-12-19: desktop app admin panel ke andar rakho;
 * jo bhi update ho wahi upload ho, wahi se download karke install ho.
 *
 * Storage: server ke persistent folder (DESKTOP_APP_RELEASE_DIR,
 * production mein host bind-mount /opt/restu-zillbill/desktop-releases
 * -> /app/desktop-releases). Har release ek zip + releases.json index.
 * Upload sirf PLATFORM_ADMIN (master admin) — executable sab tenants ko
 * jata hai, tenant owner upload nahi kar sakta. Download admin roles.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

export interface DesktopAppRelease {
  id: string;
  version: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  notes: string;
  uploadedBy: string;
  uploadedAt: string;
}

export const DESKTOP_APP_MAX_BYTES = 80 * 1024 * 1024; // installer ~35MB

export function desktopAppReleaseDir(): string {
  return process.env.DESKTOP_APP_RELEASE_DIR || join(process.cwd(), 'desktop-releases');
}

export function isValidReleaseVersion(version: string): boolean {
  return /^\d+\.\d+\.\d+$/.test(String(version || '').trim());
}

/** Sirf .zip installer, path traversal bilkul nahi. */
export function sanitizeReleaseFileName(name: string): string | null {
  const base = basename(String(name || '').trim());
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\.zip$/i.test(base)) return null;
  if (base.includes('..')) return null;
  return base;
}

function indexPath(dir: string): string {
  return join(dir, 'releases.json');
}

export function listDesktopAppReleases(dir = desktopAppReleaseDir()): DesktopAppRelease[] {
  try {
    const raw = readFileSync(indexPath(dir), 'utf8');
    const parsed = JSON.parse(raw) as DesktopAppRelease[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r) => r && sanitizeReleaseFileName(r.fileName) && existsSync(join(dir, r.fileName)))
      .sort((a, b) => String(b.uploadedAt).localeCompare(String(a.uploadedAt)));
  } catch {
    return [];
  }
}

export function latestDesktopAppRelease(dir = desktopAppReleaseDir()): DesktopAppRelease | null {
  return listDesktopAppReleases(dir)[0] || null;
}

export function findDesktopAppRelease(id: string, dir = desktopAppReleaseDir()): DesktopAppRelease | null {
  return listDesktopAppReleases(dir).find((r) => r.id === id) || null;
}

export function saveDesktopAppRelease(input: {
  version: string;
  fileName: string;
  notes?: string;
  uploadedBy: string;
  buffer: Buffer;
  dir?: string;
}): DesktopAppRelease {
  const dir = input.dir || desktopAppReleaseDir();
  const version = String(input.version || '').trim();
  if (!isValidReleaseVersion(version)) throw new Error('INVALID_VERSION');
  const fileName = sanitizeReleaseFileName(input.fileName);
  if (!fileName) throw new Error('INVALID_FILE_NAME');
  if (!input.buffer || input.buffer.length === 0) throw new Error('EMPTY_FILE');
  if (input.buffer.length > DESKTOP_APP_MAX_BYTES) throw new Error('FILE_TOO_LARGE');
  // Zip magic PK\x03\x04 — galat file installer ban kar na jaye.
  if (!(input.buffer[0] === 0x50 && input.buffer[1] === 0x4b)) throw new Error('NOT_A_ZIP');

  mkdirSync(dir, { recursive: true });
  const sha256 = createHash('sha256').update(input.buffer).digest('hex');
  const storedName = `ZillBill-Print-Agent-v${version}-${sha256.slice(0, 8)}.zip`;
  const tmpPath = join(dir, `.upload-${randomUUID()}.tmp`);
  writeFileSync(tmpPath, input.buffer);
  renameSync(tmpPath, join(dir, storedName));

  const release: DesktopAppRelease = {
    id: randomUUID(),
    version,
    fileName: storedName,
    sizeBytes: statSync(join(dir, storedName)).size,
    sha256,
    notes: String(input.notes || '').slice(0, 500),
    uploadedBy: input.uploadedBy,
    uploadedAt: new Date().toISOString(),
  };
  // Wahi version dobara upload ho to purani entry + file hata do.
  const existing = listDesktopAppReleases(dir);
  for (const old of existing) {
    if (old.version === version && old.fileName !== storedName) {
      try { unlinkSync(join(dir, old.fileName)); } catch { /* already gone */ }
    }
  }
  const next = [release, ...existing.filter((r) => r.version !== version)];
  writeFileSync(indexPath(dir), JSON.stringify(next, null, 2));
  return release;
}

export function desktopAppReleaseFilePath(release: DesktopAppRelease, dir = desktopAppReleaseDir()): string {
  const safe = sanitizeReleaseFileName(release.fileName);
  if (!safe) throw new Error('INVALID_FILE_NAME');
  return join(dir, safe);
}

/** P08 auto-update: numeric semver compare (1.2.10 > 1.2.9). */
export function compareReleaseVersions(a: string, b: string): number {
  const pa = String(a || '0').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

export interface DesktopAppUpdateCheck {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  release: (DesktopAppRelease & { downloadUrl: string }) | null;
  checkedAt: string;
}

/** P08: enrolled agent asks the server whether a newer installer exists. */
export function desktopAppUpdateCheck(
  currentVersion: string,
  dir = desktopAppReleaseDir()
): DesktopAppUpdateCheck {
  const current = String(currentVersion || '').trim();
  const latest = latestDesktopAppRelease(dir);
  const updateAvailable = Boolean(
    latest && isValidReleaseVersion(current) && compareReleaseVersions(latest.version, current) > 0
  );
  return {
    currentVersion: current,
    latestVersion: latest?.version || null,
    updateAvailable,
    release: latest
      ? { ...latest, downloadUrl: `/api/v1/agents/desktop-app/releases/${latest.id}/download` }
      : null,
    checkedAt: new Date().toISOString(),
  };
}
