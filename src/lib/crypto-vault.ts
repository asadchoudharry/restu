import crypto from 'crypto';

/**
 * Server-side AES-256-GCM encryption vault for external gateway credentials
 * (PRA, FBR, SRB, ZATCA, JazzCash, Easypaisa, Raast, Stripe, WhatsApp, NVR).
 */
const PERSISTENT_VAULT_CONFIGURED = Boolean(
  process.env['BYOC_ENCRYPTION_KEY']?.trim() || process.env['SESSION_SIGNING_SECRET']?.trim()
);

const RAW_KEY_SOURCE =
  process.env['BYOC_ENCRYPTION_KEY']?.trim() ||
  process.env['SESSION_SIGNING_SECRET']?.trim() ||
  crypto.randomBytes(32).toString('hex');

const MASTER_KEY = crypto.createHash('sha256').update(RAW_KEY_SOURCE).digest();

export function isVaultPersistentKeyConfigured(): boolean {
  return PERSISTENT_VAULT_CONFIGURED;
}

export interface EncryptedSecretEnvelope {
  alg: 'AES-256-GCM';
  iv: string;
  tag: string;
  ciphertext: string;
  encryptedAt: string;
}

export function encryptByocSecret(plaintext: string): EncryptedSecretEnvelope {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', MASTER_KEY, iv);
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
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    MASTER_KEY,
    Buffer.from(envelope.iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function maskSecret(secret: string): string {
  const clean = secret.trim();
  if (clean.length <= 4) return '••••';
  return `••••${clean.slice(-4)}`;
}
