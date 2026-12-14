import crypto from 'crypto';
import { isStrictProductionMode } from '../../server/services/runtime-mode.ts';

const ALGO = 'aes-256-gcm';
const IV_BYTES = 12;
const DEFAULT_KEY_VERSION = 'v1';

export interface EncryptedSecretEnvelope {
  alg: 'AES-256-GCM';
  iv: string;
  tag: string;
  ciphertext: string;
  encryptedAt: string;
  keyVersion?: string;
}

export interface VaultKeyRing {
  activeVersion: string;
  keys: Map<string, Buffer>;
}

let devFallbackKey: Buffer | null = null;
let devWarningLogged = false;

function deriveAes256Key(rawSecret: string): Buffer {
  return crypto.createHash('sha256').update(rawSecret, 'utf8').digest();
}

function getRawLegacyVaultEnvKey(): string {
  // Strictly read dedicated BYOC vault keys (never fall back to session signing secret)
  return (process.env.BYOC_ENCRYPTION_KEY || process.env.REKTRS_VAULT_KEY || '').trim();
}

/**
 * Parses BYOC_ENCRYPTION_KEYS="v2=<secret2>,v1=<secret1>" plus legacy BYOC_ENCRYPTION_KEY/REKTRS_VAULT_KEY.
 * Supports zero-downtime encryption key rotation without invalidating previously encrypted records.
 */
export function resolveVaultKeyRing(): VaultKeyRing {
  const keys = new Map<string, Buffer>();
  const ringRaw = (process.env.BYOC_ENCRYPTION_KEYS || '').trim();
  const explicitActive = (process.env.BYOC_ACTIVE_KEY_VERSION || '').trim();
  let firstParsedVersion: string | null = null;

  if (ringRaw) {
    for (const segment of ringRaw.split(',')) {
      const trimmed = segment.trim();
      if (!trimmed) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const ver = trimmed.slice(0, eqIdx).trim();
      const secret = trimmed.slice(eqIdx + 1).trim();
      if (/^v\d+$/i.test(ver) && secret.length >= 32) {
        const normVer = ver.toLowerCase();
        keys.set(normVer, deriveAes256Key(secret));
        if (!firstParsedVersion) firstParsedVersion = normVer;
      }
    }
  }

  const legacyRaw = getRawLegacyVaultEnvKey();
  if (legacyRaw.length >= 32 && !keys.has(DEFAULT_KEY_VERSION)) {
    keys.set(DEFAULT_KEY_VERSION, deriveAes256Key(legacyRaw));
  }

  if (keys.size > 0) {
    let activeVersion = explicitActive.toLowerCase();
    if (!activeVersion || !keys.has(activeVersion)) {
      activeVersion = firstParsedVersion || Array.from(keys.keys())[0];
    }
    return { activeVersion, keys };
  }

  if (isStrictProductionMode()) {
    throw new Error(
      '[FATAL SECURITY] Missing or weak BYOC_ENCRYPTION_KEY / BYOC_ENCRYPTION_KEYS in production (>= 32 chars required).'
    );
  }

  if (!devFallbackKey) {
    devFallbackKey = crypto.randomBytes(32);
    if (!devWarningLogged) {
      devWarningLogged = true;
      console.warn(
        '[SECURITY WARNING] BYOC_ENCRYPTION_KEY / BYOC_ENCRYPTION_KEYS not set (dev mode). Using ephemeral in-memory vault key — configure a persistent 32+ char key before production.'
      );
    }
  }
  keys.set(DEFAULT_KEY_VERSION, devFallbackKey);
  return { activeVersion: DEFAULT_KEY_VERSION, keys };
}

export function assertVaultKeyReadyForProduction(): void {
  if (isStrictProductionMode()) {
    // Throws loudly if no valid >= 32-char key is configured in ring or legacy env var
    const ring = resolveVaultKeyRing();
    if (!ring.keys.has(ring.activeVersion)) {
      throw new Error(
        '[FATAL SECURITY] BYOC_ENCRYPTION_KEY or BYOC_ENCRYPTION_KEYS must be configured (>= 32 chars) in production.'
      );
    }
  }
}

export function isVaultPersistentKeyConfigured(): boolean {
  if (getRawLegacyVaultEnvKey().length >= 32) return true;
  const ringRaw = (process.env.BYOC_ENCRYPTION_KEYS || '').trim();
  if (!ringRaw) return false;
  return ringRaw.split(',').some((seg) => {
    const idx = seg.indexOf('=');
    return idx > 0 && seg.slice(idx + 1).trim().length >= 32;
  });
}

export function getActiveVaultKeyVersion(): string {
  return resolveVaultKeyRing().activeVersion;
}

export function encryptByocSecret(plaintext: string): EncryptedSecretEnvelope {
  const ring = resolveVaultKeyRing();
  const key = ring.keys.get(ring.activeVersion)!;
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    alg: 'AES-256-GCM',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    encryptedAt: new Date().toISOString(),
    keyVersion: ring.activeVersion,
  };
}

function decryptWithKey(envelope: EncryptedSecretEnvelope, key: Buffer): string {
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  const data = Buffer.from(envelope.ciphertext, 'base64');
  const decipher = crypto.createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

export function decryptByocSecret(envelope: EncryptedSecretEnvelope): string {
  if (!envelope || envelope.alg !== 'AES-256-GCM') {
    throw new Error('Unsupported BYOC secret envelope algorithm.');
  }
  const ring = resolveVaultKeyRing();
  const preferredVersion = (envelope.keyVersion || DEFAULT_KEY_VERSION).toLowerCase();
  const preferredKey = ring.keys.get(preferredVersion);
  if (preferredKey) {
    try {
      return decryptWithKey(envelope, preferredKey);
    } catch {
      // Fall through to remaining ring keys in case keyVersion tag was omitted/migrated
    }
  }
  for (const [ver, key] of ring.keys.entries()) {
    if (ver === preferredVersion) continue;
    try {
      return decryptWithKey(envelope, key);
    } catch {
      // Try next key in ring
    }
  }
  throw new Error(`Unable to decrypt BYOC secret envelope (keyVersion=${preferredVersion}).`);
}

export function needsKeyRotation(envelope: EncryptedSecretEnvelope | null | undefined): boolean {
  if (!envelope) return false;
  const active = getActiveVaultKeyVersion();
  const current = (envelope.keyVersion || DEFAULT_KEY_VERSION).toLowerCase();
  return current !== active;
}

/**
 * Re-encrypts an existing secret envelope under the currently active key version
 * if it was encrypted with an older key version.
 */
export function rotateEncryptedEnvelope(envelope: EncryptedSecretEnvelope): {
  envelope: EncryptedSecretEnvelope;
  rotated: boolean;
  fromVersion: string;
  toVersion: string;
} {
  const fromVersion = (envelope.keyVersion || DEFAULT_KEY_VERSION).toLowerCase();
  const toVersion = getActiveVaultKeyVersion();
  if (fromVersion === toVersion) {
    return { envelope, rotated: false, fromVersion, toVersion };
  }
  const plaintext = decryptByocSecret(envelope);
  const rotatedEnvelope = encryptByocSecret(plaintext);
  return {
    envelope: rotatedEnvelope,
    rotated: true,
    fromVersion,
    toVersion: rotatedEnvelope.keyVersion || toVersion,
  };
}

export function encryptSecret(plaintext: string): string {
  const trimmed = plaintext.trim();
  if (!trimmed) return '';
  const env = encryptByocSecret(trimmed);
  const ver = env.keyVersion || DEFAULT_KEY_VERSION;
  return `${ver}:${env.iv}:${env.tag}:${env.ciphertext}`;
}

export function decryptSecret(ciphertext: string | null | undefined): string {
  if (!ciphertext) return '';
  const parts = ciphertext.split(':');
  if (parts.length !== 4 || !/^v\d+$/i.test(parts[0])) return '';
  try {
    return decryptByocSecret({
      alg: 'AES-256-GCM',
      keyVersion: parts[0].toLowerCase(),
      iv: parts[1],
      tag: parts[2],
      ciphertext: parts[3],
      encryptedAt: '',
    });
  } catch {
    return '';
  }
}

export function maskSecret(plaintext: string | null | undefined): string {
  const s = (plaintext || '').trim();
  if (!s) return '';
  if (s.length <= 4) return '••••';
  return `••••${s.slice(-4)}`;
}
