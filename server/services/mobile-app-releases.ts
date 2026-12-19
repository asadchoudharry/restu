/**
 * Mobile app (ZillBill Go APK) releases — desktop pattern ka mirror.
 *
 * Assad order 2026-12-19 "ye sab set karo": APK update server se mile.
 * Storage: persistent folder (MOBILE_APP_RELEASE_DIR, production mein
 * host bind-mount /opt/restu-zillbill/mobile-releases ->
 * /app/mobile-releases, bilkul desktop-releases ki tarah). Har release
 * ek .apk + releases.json index. Upload sirf PLATFORM_ADMIN (master
 * admin) — APK sab tenants ko jata hai. Update-check / download har
 * authenticated tenant session ke liye; downloadUrl signed (1 ghanta)
 * hai taake APK ka browser ACTION_VIEW bina web cookie ke bhi khul jaye,
 * lekin bina session aur bina sahi signature download band hai.
 */
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

export interface MobileAppRelease {
  id: string;
  versionName: string;
  versionCode: number;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  notes: string;
  uploadedBy: string;
  uploadedAt: string;
}

export const MOBILE_APP_MAX_BYTES = 120 * 1024 * 1024;

export function mobileAppReleaseDir(): string {
  return process.env.MOBILE_APP_RELEASE_DIR || join(process.cwd(), 'mobile-releases');
}

export function isValidMobileVersionName(version: string): boolean {
  return /^\d+\.\d+\.\d+$/.test(String(version || '').trim());
}

export function isValidMobileVersionCode(code: unknown): boolean {
  const n = Number(code);
  return Number.isInteger(n) && n > 0 && n <= 2_100_000_000;
}

/** Sirf .apk, path traversal bilkul nahi. */
export function sanitizeMobileFileName(name: string): string | null {
  const base = basename(String(name || '').trim());
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\.apk$/i.test(base)) return null;
  if (base.includes('..')) return null;
  return base;
}

function indexPath(dir: string): string {
  return join(dir, 'releases.json');
}

export function listMobileAppReleases(dir = mobileAppReleaseDir()): MobileAppRelease[] {
  try {
    const raw = readFileSync(indexPath(dir), 'utf8');
    const parsed = JSON.parse(raw) as MobileAppRelease[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (r) =>
          r &&
          isValidMobileVersionName(r.versionName) &&
          isValidMobileVersionCode(r.versionCode) &&
          sanitizeMobileFileName(r.fileName) &&
          existsSync(join(dir, r.fileName))
      )
      .sort((a, b) => b.versionCode - a.versionCode || String(b.uploadedAt).localeCompare(String(a.uploadedAt)));
  } catch {
    return [];
  }
}

export function latestMobileAppRelease(dir = mobileAppReleaseDir()): MobileAppRelease | null {
  return listMobileAppReleases(dir)[0] || null;
}

export function findMobileAppRelease(id: string, dir = mobileAppReleaseDir()): MobileAppRelease | null {
  return listMobileAppReleases(dir).find((r) => r.id === id) || null;
}

export function saveMobileAppRelease(input: {
  versionName: string;
  versionCode: number;
  fileName: string;
  notes?: string;
  uploadedBy: string;
  buffer: Buffer;
  dir?: string;
}): MobileAppRelease {
  const dir = input.dir || mobileAppReleaseDir();
  const versionName = String(input.versionName || '').trim();
  if (!isValidMobileVersionName(versionName)) throw new Error('INVALID_VERSION_NAME');
  const versionCode = Number(input.versionCode);
  if (!isValidMobileVersionCode(versionCode)) throw new Error('INVALID_VERSION_CODE');
  const fileName = sanitizeMobileFileName(input.fileName);
  if (!fileName) throw new Error('INVALID_FILE_NAME');
  if (!input.buffer || input.buffer.length === 0) throw new Error('EMPTY_FILE');
  if (input.buffer.length > MOBILE_APP_MAX_BYTES) throw new Error('FILE_TOO_LARGE');
  // APK ek zip hai — PK magic lazmi, galat file APK ban kar na jaye.
  if (!(input.buffer[0] === 0x50 && input.buffer[1] === 0x4b)) throw new Error('NOT_AN_APK');

  mkdirSync(dir, { recursive: true });
  const sha256 = createHash('sha256').update(input.buffer).digest('hex');
  const storedName = `ZillBill-Go-v${versionName}-${versionCode}-${sha256.slice(0, 8)}.apk`;
  const tmpPath = join(dir, `.upload-${randomUUID()}.tmp`);
  writeFileSync(tmpPath, input.buffer);
  renameSync(tmpPath, join(dir, storedName));

  const release: MobileAppRelease = {
    id: randomUUID(),
    versionName,
    versionCode,
    fileName: storedName,
    sizeBytes: statSync(join(dir, storedName)).size,
    sha256,
    notes: String(input.notes || '').slice(0, 1000),
    uploadedBy: input.uploadedBy,
    uploadedAt: new Date().toISOString(),
  };
  // Wahi versionCode dobara upload ho to purani entry + file hata do.
  const existing = listMobileAppReleases(dir);
  for (const old of existing) {
    if (old.versionCode === versionCode && old.fileName !== storedName) {
      try { unlinkSync(join(dir, old.fileName)); } catch { /* already gone */ }
    }
  }
  const next = [release, ...existing.filter((r) => r.versionCode !== versionCode)];
  writeFileSync(indexPath(dir), JSON.stringify(next, null, 2));
  return release;
}

export function mobileAppReleaseFilePath(release: MobileAppRelease, dir = mobileAppReleaseDir()): string {
  const safe = sanitizeMobileFileName(release.fileName);
  if (!safe) throw new Error('INVALID_FILE_NAME');
  return join(dir, safe);
}

// ---------------------------------------------------------------------------
// Signed download URL (APK browser ACTION_VIEW ke liye, 1 ghanta valid).
// Bina session ke sirf sahi signature chalega; signature release id +
// expiry + sha256 par bandha hai, purani file ka link nayi par nahi chalega.
// ---------------------------------------------------------------------------

function downloadSecret(): string {
  return (
    process.env.MOBILE_APP_DOWNLOAD_SECRET ||
    process.env.SESSION_SIGNING_SECRET ||
    process.env.ZILLBILL_SESSION_SECRET ||
    ''
  );
}

export function signMobileDownload(release: MobileAppRelease, nowMs = Date.now()): { exp: number; sig: string } | null {
  const secret = downloadSecret();
  if (!secret) return null;
  const exp = Math.floor(nowMs / 1000) + 3600;
  const sig = createHmac('sha256', secret)
    .update(`mobile-app-download:${release.id}:${exp}:${release.sha256}`)
    .digest('hex');
  return { exp, sig };
}

export function verifyMobileDownloadSignature(
  release: MobileAppRelease,
  expRaw: unknown,
  sigRaw: unknown,
  nowMs = Date.now()
): boolean {
  const secret = downloadSecret();
  if (!secret) return false;
  const exp = Number(expRaw);
  const sig = String(sigRaw || '');
  if (!Number.isInteger(exp) || exp < Math.floor(nowMs / 1000)) return false;
  if (!/^[a-f0-9]{64}$/.test(sig)) return false;
  const expected = createHmac('sha256', secret)
    .update(`mobile-app-download:${release.id}:${exp}:${release.sha256}`)
    .digest('hex');
  return timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expected, 'hex'));
}

/** APK update-check contract — top-level shape bilkul wahi jo APK parhti hai. */
export function mobileAppLatestPayload(release: MobileAppRelease, downloadUrl: string) {
  return {
    ok: true,
    id: release.id,
    versionName: release.versionName,
    versionCode: release.versionCode,
    sizeBytes: release.sizeBytes,
    sha256: release.sha256,
    downloadUrl,
    notes: release.notes,
    fileName: release.fileName,
    uploadedAt: release.uploadedAt,
  };
}
