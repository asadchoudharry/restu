import crypto from 'crypto';
import type { DeviceSessionRecord, UserRole } from '../../src/types/rektrs.ts';

const LOCKOUT_MAX_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes (R-35)

interface LockoutSlot {
  lockKey: string;
  tenantId: string;
  staffId?: string;
  ipAddress: string;
  failedAttempts: number;
  lockedUntilMs: number | null;
  updatedAt: string;
}

const deviceSessionsMap = new Map<string, DeviceSessionRecord>();
const revokedSessionIds = new Set<string>();
const lockoutMap = new Map<string, LockoutSlot>();

function pruneExpiredSessions() {
  const now = Date.now();
  for (const [id, rec] of deviceSessionsMap.entries()) {
    const expMs = new Date(rec.expiresAt).getTime();
    if (Number.isFinite(expMs) && expMs + 24 * 3600 * 1000 < now) {
      deviceSessionsMap.delete(id);
      revokedSessionIds.delete(id);
    }
  }
}

export function registerDeviceSession(params: {
  sessionId?: string;
  tenantId: string;
  staffId: string;
  staffName: string;
  role: UserRole;
  surface: string;
  deviceLabel?: string;
  ipAddress?: string;
  userAgent?: string;
  ttlSeconds?: number;
}): DeviceSessionRecord {
  pruneExpiredSessions();
  const now = new Date();
  const ttlSec = params.ttlSeconds ?? 12 * 3600;
  const id = params.sessionId || `ds_${crypto.randomBytes(10).toString('hex')}`;
  const ua = (params.userAgent || 'Browser Terminal').slice(0, 180);
  const inferredLabel =
    params.deviceLabel?.trim() ||
    (ua.includes('iPad')
      ? 'iPad Terminal'
      : ua.includes('Android')
      ? 'Android Handheld'
      : ua.includes('Windows')
      ? 'Windows POS Till'
      : ua.includes('Macintosh')
      ? 'Mac Workstation'
      : 'Web Terminal');

  const record: DeviceSessionRecord = {
    id,
    tenantId: params.tenantId,
    staffId: params.staffId,
    staffName: params.staffName,
    role: params.role,
    surface: (params.surface || 'pos').toUpperCase(),
    deviceLabel: inferredLabel,
    ipAddress: params.ipAddress || 'unknown',
    userAgent: ua,
    createdAt: now.toISOString(),
    lastSeenAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ttlSec * 1000).toISOString(),
    revokedAt: null,
    revokedBy: null,
  };
  deviceSessionsMap.set(id, record);
  revokedSessionIds.delete(id);
  return record;
}

export function touchDeviceSession(sessionId: string | undefined): void {
  if (!sessionId) return;
  const rec = deviceSessionsMap.get(sessionId);
  if (rec && !rec.revokedAt) {
    rec.lastSeenAt = new Date().toISOString();
  }
}

export function isDeviceSessionRevoked(sessionId: string | undefined): boolean {
  if (!sessionId) return false;
  if (revokedSessionIds.has(sessionId)) return true;
  const rec = deviceSessionsMap.get(sessionId);
  if (rec?.revokedAt) return true;
  return false;
}

export function listTenantDeviceSessions(tenantId: string, currentSessionId?: string): DeviceSessionRecord[] {
  pruneExpiredSessions();
  const now = Date.now();
  return Array.from(deviceSessionsMap.values())
    .filter((s) => s.tenantId === tenantId && !s.revokedAt && new Date(s.expiresAt).getTime() > now)
    .sort((a, b) => new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime())
    .map((s) => ({
      ...s,
      isCurrent: Boolean(currentSessionId && s.id === currentSessionId),
    }));
}

export function revokeDeviceSession(tenantId: string, sessionId: string, revokedBy: string): DeviceSessionRecord | null {
  const rec = deviceSessionsMap.get(sessionId);
  if (!rec || rec.tenantId !== tenantId) return null;
  rec.revokedAt = new Date().toISOString();
  rec.revokedBy = revokedBy;
  revokedSessionIds.add(sessionId);
  return rec;
}

export function revokeSessionsForStaff(tenantId: string, staffId: string, revokedBy: string): number {
  let count = 0;
  const nowIso = new Date().toISOString();
  for (const rec of deviceSessionsMap.values()) {
    if (rec.tenantId === tenantId && rec.staffId === staffId && !rec.revokedAt) {
      rec.revokedAt = nowIso;
      rec.revokedBy = revokedBy;
      revokedSessionIds.add(rec.id);
      count++;
    }
  }
  return count;
}

export function revokeAllTenantSessions(tenantId: string, revokedBy: string, exceptSessionId?: string): number {
  let count = 0;
  const nowIso = new Date().toISOString();
  for (const rec of deviceSessionsMap.values()) {
    if (rec.tenantId === tenantId && !rec.revokedAt && rec.id !== exceptSessionId) {
      rec.revokedAt = nowIso;
      rec.revokedBy = revokedBy;
      revokedSessionIds.add(rec.id);
      count++;
    }
  }
  return count;
}

// ── R-35 Per-Staff & Per-Terminal/IP PIN Lockout Tracking ──

function makeIpLockKey(tenantId: string, ipAddress: string, terminalId?: string): string {
  return `ip:${tenantId}:${(ipAddress || 'unknown').trim()}:${(terminalId || 'default').trim()}`;
}

function makeStaffLockKey(tenantId: string, staffId: string): string {
  return `staff:${tenantId}:${staffId}`;
}

export function checkPinLockout(params: {
  tenantId: string;
  ipAddress: string;
  terminalId?: string;
  staffId?: string;
}): { locked: boolean; lockedUntil: string | null; remainingAttempts: number } {
  const now = Date.now();
  const keys = [makeIpLockKey(params.tenantId, params.ipAddress, params.terminalId)];
  if (params.staffId) {
    keys.push(makeStaffLockKey(params.tenantId, params.staffId));
  }

  let maxAttempts = 0;
  for (const key of keys) {
    const slot = lockoutMap.get(key);
    if (!slot) continue;
    if (slot.lockedUntilMs && slot.lockedUntilMs > now) {
      return {
        locked: true,
        lockedUntil: new Date(slot.lockedUntilMs).toISOString(),
        remainingAttempts: 0,
      };
    }
    if (slot.lockedUntilMs && slot.lockedUntilMs <= now) {
      // Expired lockout resets cleanly
      lockoutMap.delete(key);
      continue;
    }
    maxAttempts = Math.max(maxAttempts, slot.failedAttempts);
  }

  return {
    locked: false,
    lockedUntil: null,
    remainingAttempts: Math.max(0, LOCKOUT_MAX_ATTEMPTS - maxAttempts),
  };
}

export function recordFailedPinAttempt(params: {
  tenantId: string;
  ipAddress: string;
  terminalId?: string;
  staffId?: string;
}): { locked: boolean; attempts: number; remainingAttempts: number; lockedUntil: string | null } {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const keys = [makeIpLockKey(params.tenantId, params.ipAddress, params.terminalId)];
  if (params.staffId) {
    keys.push(makeStaffLockKey(params.tenantId, params.staffId));
  }

  let highestAttempts = 0;
  let lockedUntilMs: number | null = null;

  for (const key of keys) {
    const existing = lockoutMap.get(key);
    const nextAttempts =
      existing && (!existing.lockedUntilMs || existing.lockedUntilMs > now)
        ? existing.failedAttempts + 1
        : 1;
    const lockUntil = nextAttempts >= LOCKOUT_MAX_ATTEMPTS ? now + LOCKOUT_DURATION_MS : null;
    lockoutMap.set(key, {
      lockKey: key,
      tenantId: params.tenantId,
      staffId: params.staffId,
      ipAddress: params.ipAddress,
      failedAttempts: nextAttempts,
      lockedUntilMs: lockUntil,
      updatedAt: nowIso,
    });
    if (nextAttempts > highestAttempts) highestAttempts = nextAttempts;
    if (lockUntil && (!lockedUntilMs || lockUntil > lockedUntilMs)) lockedUntilMs = lockUntil;
  }

  return {
    locked: Boolean(lockedUntilMs),
    attempts: highestAttempts,
    remainingAttempts: Math.max(0, LOCKOUT_MAX_ATTEMPTS - highestAttempts),
    lockedUntil: lockedUntilMs ? new Date(lockedUntilMs).toISOString() : null,
  };
}

export function clearPinLockout(params: {
  tenantId: string;
  ipAddress?: string;
  terminalId?: string;
  staffId?: string;
}): void {
  if (params.ipAddress) {
    lockoutMap.delete(makeIpLockKey(params.tenantId, params.ipAddress, params.terminalId));
  }
  if (params.staffId) {
    lockoutMap.delete(makeStaffLockKey(params.tenantId, params.staffId));
  }
  // When an Owner/Manager explicitly unlocks a staff member, also clear terminal/IP lockouts for that tenant
  if (params.staffId && !params.ipAddress) {
    for (const [key, slot] of lockoutMap.entries()) {
      if (slot.tenantId === params.tenantId && (slot.staffId === params.staffId || key.startsWith(`ip:${params.tenantId}:`))) {
        lockoutMap.delete(key);
      }
    }
  }
}

export function __resetDeviceSessionStoresForTests(): void {
  deviceSessionsMap.clear();
  revokedSessionIds.clear();
  lockoutMap.clear();
}
