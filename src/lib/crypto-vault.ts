import crypto from 'crypto';

export interface EncryptedSecretEnvelope {
  alg: 'AES-256-GCM';
  iv: string;
  tag: string;
  ciphertext: string;
  encryptedAt: string;
}

export interface VaultHealthStatus {
  configured: boolean;
  source: 'BYOC_ENCRYPTION_KEY' | 'REKTRS_VAULT_KEY' | 'SESSION_SIGNING_SECRET_FALLBACK' | 'EPHEMERAL';
  ephemeralWarning: boolean;
  productionBlocked: boolean;
  message?: string;
}

let cachedEphemeralKey: Buffer | null = null;
let warnedEphemeral = false;

function isProductionEnv(): boolean {
  return process.env.NODE_ENV === 'production';
}

function readConfiguredVaultSecret(): {
  raw: string | null;
  source: VaultHealthStatus['source'];
} {
  const byoc = (process.env.BYOC_ENCRYPTION_KEY || '').trim();
  if (byoc) return { raw: byoc, source: 'BYOC_ENCRYPTION_KEY' };

  const rektrs = (process.env.REKTRS_VAULT_KEY || '').trim();
  if (rektrs) return { raw: rektrs, source: 'REKTRS_VAULT_KEY' };

  // In non-production only, allow fallback to SESSION_SIGNING_SECRET if explicitly set
  const sessionFallback = (process.env.SESSION_SIGNING_SECRET || '').trim();
  if (sessionFallback && !isProductionEnv()) {
    return { raw: sessionFallback, source: 'SESSION_SIGNING_SECRET_FALLBACK' };
  }

  return { raw: null, source: 'EPHEMERAL' };
}

export function isVaultPersistentKeyConfigured(): boolean {
  return Boolean((process.env.BYOC_ENCRYPTION_KEY || process.env.REKTRS_VAULT_KEY || '').trim());
}

export function getVaultHealthStatus(): VaultHealthStatus {
  const { raw, source } = readConfiguredVaultSecret();
  const hasDedicatedKey = source === 'BYOC_ENCRYPTION_KEY' || source === 'REKTRS_VAULT_KEY';
  const prod = isProductionEnv();

  if (hasDedicatedKey && raw) {
    return {
      configured: true,
      source,
      ephemeralWarning: false,
      productionBlocked: false,
    };
  }

  if (prod) {
    return {
      configured: false,
      source: 'EPHEMERAL',
      ephemeralWarning: true,
      productionBlocked: true,
      message:
        'BYOC_ENCRYPTION_KEY or REKTRS_VAULT_KEY is required in production. Credential encryption is locked (fail-closed).',
    };
  }

  return {
    configured: Boolean(raw),
    source,
    ephemeralWarning: !hasDedicatedKey,
    productionBlocked: false,
    message:
      'Preview Security Warning: Set BYOC_ENCRYPTION_KEY or REKTRS_VAULT_KEY so encrypted BYOC credentials persist across restarts.',
  };
}

export function assertProductionVaultReady(): void {
  const status = getVaultHealthStatus();
  if (status.productionBlocked) {
    throw new Error(
      status.message || 'BYOC_ENCRYPTION_KEY or REKTRS_VAULT_KEY must be configured in production.'
    );
  }
}

export function resetVaultKeyCacheForTests(): void {
  cachedEphemeralKey = null;
  warnedEphemeral = false;
}

function resolveVaultKey(): Buffer {
  const { raw, source } = readConfiguredVaultSecret();
  if (raw) {
    return crypto.createHash('sha256').update(raw, 'utf8').digest();
  }

  if (isProductionEnv()) {
    throw new Error(
      'VAULT_KEY_MISSING_IN_PRODUCTION: Set BYOC_ENCRYPTION_KEY or REKTRS_VAULT_KEY before encrypting or decrypting BYOC secrets.'
    );
  }

  if (!cachedEphemeralKey) {
    cachedEphemeralKey = crypto.randomBytes(32);
  }
  if (!warnedEphemeral) {
    warnedEphemeral = true;
    console.warn(
      `[crypto-vault] WARNING: Neither BYOC_ENCRYPTION_KEY nor REKTRS_VAULT_KEY is set (source=${source}). Using an ephemeral in-memory key for preview/dev; stored BYOC secrets will require re-entry after restart.`
    );
  }
  return cachedEphemeralKey;
}

export function encryptByocSecret(plaintext: string): EncryptedSecretEnvelope {
  const key = resolveVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    alg: 'AES-256-GCM',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    encryptedAt: new Date().toISOString(),
  };
}

export function decryptByocSecret(envelope: EncryptedSecretEnvelope): string {
  const key = resolveVaultKey();
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function maskSecret(raw: string): string {
  const clean = raw.trim();
  if (!clean) return '••••';
  if (clean.length <= 4) return '••••';
  return `••••${clean.slice(-4)}`;
}

/**
 * Hashes a staff PIN with a unique 16-byte salt using Node's native scryptSync.
 * Format: scrypt:<saltHex>:<derivedHex>
 */
export function hashStaffPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 32).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyStaffPin(pin: string, storedHash: string): boolean {
  if (!storedHash) return false;
  let salt = '';
  let expectedHex = '';
  if (storedHash.startsWith('scrypt:')) {
    const parts = storedHash.split(':');
    if (parts.length !== 3) return false;
    [, salt, expectedHex] = parts;
  } else if (storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 3) return false;
    [, salt, expectedHex] = parts;
  } else if (storedHash.includes(':')) {
    const parts = storedHash.split(':');
    if (parts.length !== 2) return false;
    [salt, expectedHex] = parts;
  } else {
    return false;
  }
  if (!salt || !expectedHex || expectedHex.length % 2 !== 0) return false;
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (expectedBuf.length === 0) return false;
  const actualBuf = crypto.scryptSync(pin, salt, expectedBuf.length);
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}
