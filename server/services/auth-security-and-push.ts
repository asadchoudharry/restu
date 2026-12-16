import crypto from 'node:crypto';
import type { Response } from 'express';
import { DurableTenantStore } from './durable-module-store.ts';

export type NotificationAudience =
  | 'ALL'
  | 'SUPER_ADMIN'
  | 'TENANT'
  | 'POS'
  | 'WAITER'
  | 'KDS'
  | 'RIDER';

export interface PushNotificationRecord {
  id: string;
  tenantId: string;
  audience: NotificationAudience;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  category: 'PRICE_CHANGE' | 'ORDER' | 'SLA_ERROR' | 'SYSTEM' | 'SECURITY' | 'DELIVERY';
  title: string;
  body: string;
  actionUrl?: string;
  read: boolean;
  createdAt: string;
}

export interface PasswordOtpRecord {
  email: string;
  phone?: string;
  otpHash: string;
  channel: 'EMAIL' | 'WHATSAPP' | 'BOTH';
  expiresAt: number;
  attempts: number;
  createdAt: string;
}

export interface TwoFactorRecord {
  email: string;
  secretBase32: string;
  enabled: boolean;
  recoveryCodeHashes: string[];
  enrolledAt: string;
  verifiedAt?: string;
  failedAttempts?: number;
  lockedUntil?: number;
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateTotpSecret(byteLength = 20): string {
  const bytes = crypto.randomBytes(byteLength);
  let bits = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  let out = '';
  for (let i = 0; i < bits.length; i += 5) {
    const chunk = bits.slice(i, i + 5).padEnd(5, '0');
    out += BASE32_ALPHABET[parseInt(chunk, 2)];
  }
  return out;
}

function decodeBase32(secret: string): Buffer {
  const clean = secret.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    bits += idx.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

/**
 * RFC 6238 TOTP (HMAC-SHA1, 6 digits, 30-second period)
 */
export function computeTotpCode(secretBase32: string, timestampMs = Date.now(), stepOffset = 0): string {
  const counter = Math.floor(timestampMs / 1000 / 30) + stepOffset;
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);

  const key = decodeBase32(secretBase32);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(secretBase32: string, code: string, timestampMs = Date.now()): boolean {
  const normalized = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalized)) return false;
  for (const offset of [-1, 0, 1]) {
    const expected = computeTotpCode(secretBase32, timestampMs, offset);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(normalized))) {
      return true;
    }
  }
  return false;
}

export function buildTotpOtpAuthUri(email: string, secretBase32: string, issuer = 'ZillBill'): string {
  const label = encodeURIComponent(`${issuer}:${email}`);
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secretBase32)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

export function generateRecoveryCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const partA = crypto.randomBytes(2).toString('hex').toUpperCase();
    const partB = crypto.randomBytes(2).toString('hex').toUpperCase();
    codes.push(`ZB-${partA}-${partB}`);
  }
  return codes;
}

export function hashSecretCode(code: string): string {
  return crypto.createHash('sha256').update(code.trim().toUpperCase()).digest('hex');
}

export function generateSixDigitOtp(): string {
  return String(crypto.randomInt(100000, 999999));
}

// --- NOTIF-001: Tenant-scoped Durable Push Notification Hub + Tenant-partitioned SSE ---
const notificationStore = new DurableTenantStore<PushNotificationRecord[]>('push_notifications');

interface SseClientEntry {
  res: Response;
  audience: NotificationAudience;
  tenantId: string;
}

const sseClients = new Set<SseClientEntry>();

function normalizeTenantKey(tenantId?: string): string {
  const clean = String(tenantId || 'default').trim().toLowerCase();
  return clean || 'default';
}

function getTenantNotifications(tenantId: string): PushNotificationRecord[] {
  const key = normalizeTenantKey(tenantId);
  const existing = notificationStore.get(key);
  return Array.isArray(existing) ? existing : [];
}

export function listNotificationsForAudience(
  audience: NotificationAudience,
  tenantId = 'default'
): PushNotificationRecord[] {
  const list = getTenantNotifications(tenantId);
  return list
    .filter((n) => audience === 'ALL' || n.audience === 'ALL' || n.audience === audience)
    .slice(0, 50);
}

export function emitPushNotification(input: {
  tenantId?: string;
  audience: NotificationAudience;
  severity?: PushNotificationRecord['severity'];
  category?: PushNotificationRecord['category'];
  title: string;
  body: string;
  actionUrl?: string;
}): PushNotificationRecord {
  const tenantId = normalizeTenantKey(input.tenantId);
  const rec: PushNotificationRecord = {
    id: `notif-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    tenantId,
    audience: input.audience,
    severity: input.severity || 'INFO',
    category: input.category || 'SYSTEM',
    title: input.title.trim(),
    body: input.body.trim(),
    actionUrl: input.actionUrl,
    read: false,
    createdAt: new Date().toISOString(),
  };

  const list = [rec, ...getTenantNotifications(tenantId)].slice(0, 250);
  notificationStore.set(tenantId, list);

  const payload = `event: notification\ndata: ${JSON.stringify(rec)}\n\n`;
  for (const client of sseClients) {
    // NOTIF-001: Strict tenant isolation on real-time notification fan-out
    if (client.tenantId !== tenantId) continue;
    if (client.audience === 'ALL' || rec.audience === 'ALL' || client.audience === rec.audience) {
      try {
        client.res.write(payload);
      } catch {
        sseClients.delete(client);
      }
    }
  }
  return rec;
}

export function markNotificationRead(id: string, tenantId = 'default'): boolean {
  const key = normalizeTenantKey(tenantId);
  const list = getTenantNotifications(key);
  const item = list.find((n) => n.id === id);
  if (!item) return false;
  item.read = true;
  notificationStore.set(key, list);
  return true;
}

export function markAllNotificationsRead(audience: NotificationAudience, tenantId = 'default'): number {
  const key = normalizeTenantKey(tenantId);
  const list = getTenantNotifications(key);
  let count = 0;
  for (const n of list) {
    if (!n.read && (audience === 'ALL' || n.audience === 'ALL' || n.audience === audience)) {
      n.read = true;
      count += 1;
    }
  }
  if (count > 0) {
    notificationStore.set(key, list);
  }
  return count;
}

export function registerNotificationSseClient(
  res: Response,
  audience: NotificationAudience,
  tenantId = 'default'
): () => void {
  const client: SseClientEntry = {
    res,
    audience,
    tenantId: normalizeTenantKey(tenantId),
  };
  sseClients.add(client);
  return () => {
    sseClients.delete(client);
  };
}
