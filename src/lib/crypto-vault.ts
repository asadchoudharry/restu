import crypto from 'crypto';

const ALGO = 'aes-256-gcm';
const IV_BYTES = 12;
const VERSION_PREFIX = 'v1';

export interface EncryptedSecretEnvelope {
  alg: 'AES-256-GCM';
  iv: string;
  tag: string;
  ciphertext: string;
  encryptedAt: string;
  keyVersion?: string;
}

let devFallbackKey: Buffer | null = null;
let devWarningLogged = false;

function getRawVaultEnvKey(): string {
  // Strictly read dedicated BYOC vault keys (never fall back to session signing secret)
  return (process.env.BYOC_ENCRYPTION_KEY || process.env.REKTRS_VAULT_KEY || '').trim();
}

export function assertVaultKeyReadyForProduction(): void {
  if (process.env.NODE_ENV === 'production') {
    const raw = getRawVaultEnvKey();
    if (raw.length < 32) {
      throw new Error(
        '[FATAL SECURITY] BYOC_ENCRYPTION_KEY (or REKTRS_VAULT_KEY) must be configured (>= 32 chars) in production. Refusing to boot with an ephemeral vault key.'
      );
    }
  }
}

function resolveKey(): Buffer {
  const raw = getRawVaultEnvKey();
  if (raw.length >= 32) {
    return crypto.createHash('sha256').update(raw, 'utf8').digest();
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      '[FATAL SECURITY] Missing or weak BYOC_ENCRYPTION_KEY/REKTRS_VAULT_KEY in production (>= 32 chars required).'
    );
  }
  if (!devFallbackKey) {
    devFallbackKey = crypto.randomBytes(32);
    if (!devWarningLogged) {
      devWarningLogged = true;
      console.warn(
        '[SECURITY WARNING] BYOC_ENCRYPTION_KEY / REKTRS_VAULT_KEY not set (dev mode). Using ephemeral in-memory vault key — configure a persistent 32+ char key before production.'
      );
    }
  }
  return devFallbackKey;
}

export function isVaultPersistentKeyConfigured(): boolean {
  return getRawVaultEnvKey().length >= 32;
}

export function encryptByocSecret(plaintext: string): EncryptedSecretEnvelope {
  const key = resolveKey();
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
    keyVersion: VERSION_PREFIX,
  };
}

export function decryptByocSecret(envelope: EncryptedSecretEnvelope): string {
  if (!envelope || envelope.alg !== 'AES-256-GCM') {
    throw new Error('Unsupported BYOC secret envelope algorithm.');
  }
  const key = resolveKey();
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  const data = Buffer.from(envelope.ciphertext, 'base64');
  const decipher = crypto.createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

export function encryptSecret(plaintext: string): string {
  const trimmed = plaintext.trim();
  if (!trimmed) return '';
  const env = encryptByocSecret(trimmed);
  return `${VERSION_PREFIX}:${env.iv}:${env.tag}:${env.ciphertext}`;
}

export function decryptSecret(ciphertext: string | null | undefined): string {
  if (!ciphertext) return '';
  const parts = ciphertext.split(':');
  if (parts.length !== 4 || parts[0] !== VERSION_PREFIX) return '';
  try {
    return decryptByocSecret({
      alg: 'AES-256-GCM',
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
