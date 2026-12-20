import crypto from 'crypto';
import type { DeviceSessionRecord, UserRole } from '../../src/types/rektrs.ts';
import { createPool, isSqlConfigured } from '../../src/db/index.ts';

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
const lastTouchPersistMs = new Map<string, number>();

function isDurableSqlStoreEnabled(): boolean {
  return isSqlConfigured() && !process.env['NODE_TEST_CONTEXT'];
}

function runDurableSql(sqlText: string, params: unknown[]): void {
  if (!isDurableSqlStoreEnabled()) return;
  const pool = createPool();
  void pool.query(sqlText, params).catch((err) => {
    console.warn(
      '[device-sessions] Durable PostgreSQL persistence warning:',
      err instanceof Error ? err.message : String(err)
    );
  });
}

/**
 * Hydrates active device sessions, recent revocations, and active PIN lockouts
 * from PostgreSQL on server startup so security state survives restarts.
 */
export async function hydrateDeviceSessionsFromSql(): Promise<{
  sessionsLoaded: number;
  revocationsLoaded: number;
  lockoutsLoaded: number;
}> {
  if (!isDurableSqlStoreEnabled()) {
    return { sessionsLoaded: 0, revocationsLoaded: 0, lockoutsLoaded: 0 };
  }
  try {
    const pool = createPool();
    const sessRes = await pool.query<{
      id: string;
      tenant_id: string;
      staff_id: string;
      staff_name: string;
      role: string;
      surface: string;
      device_label: string;
      ip_address: string;
      user_agent: string;
      created_at: Date;
      last_seen_at: Date;
      expires_at: Date;
      revoked_at: Date | null;
      revoked_by: string | null;
    }>(
      `SELECT id, tenant_id, staff_id, staff_name, role, surface, device_label,
              ip_address, user_agent, created_at, last_seen_at, expires_at, revoked_at, revoked_by
       FROM device_sessions
       WHERE expires_at > NOW() - INTERVAL '24 hours'`
    );

    let sessionsLoaded = 0;
    let revocationsLoaded = 0;
    for (const row of sessRes.rows) {
      const rec: DeviceSessionRecord = {
        id: row.id,
        tenantId: row.tenant_id,
        staffId: row.staff_id,
        staffName: row.staff_name,
        role: row.role as UserRole,
        surface: row.surface,
        deviceLabel: row.device_label,
        ipAddress: row.ip_address,
        userAgent: row.user_agent,
        createdAt: new Date(row.created_at).toISOString(),
        lastSeenAt: new Date(row.last_seen_at).toISOString(),
        expiresAt: new Date(row.expires_at).toISOString(),
        revokedAt: row.revoked_at ? new Date(row.revoked_at).toISOString() : null,
        revokedBy: row.revoked_by || null,
      };
      deviceSessionsMap.set(rec.id, rec);
      if (rec.revokedAt) {
        revokedSessionIds.add(rec.id);
        revocationsLoaded++;
      } else {
        sessionsLoaded++;
      }
    }

    const lockRes = await pool.query<{
      lock_key: string;
      tenant_id: string;
      staff_id: string | null;
      ip_address: string;
      failed_attempts: number;
      locked_until: Date | null;
      updated_at: Date;
    }>(
      `SELECT lock_key, tenant_id, staff_id, ip_address, failed_attempts, locked_until, updated_at
       FROM staff_pin_lockouts
       WHERE (locked_until IS NULL AND updated_at > NOW() - INTERVAL '1 hour')
          OR locked_until > NOW()`
    );

    let lockoutsLoaded = 0;
    for (const row of lockRes.rows) {
      lockoutMap.set(row.lock_key, {
        lockKey: row.lock_key,
        tenantId: row.tenant_id,
        staffId: row.staff_id || undefined,
        ipAddress: row.ip_address,
        failedAttempts: Number(row.failed_attempts),
        lockedUntilMs: row.locked_until ? new Date(row.locked_until).getTime() : null,
        updatedAt: new Date(row.updated_at).toISOString(),
      });
      lockoutsLoaded++;
    }

    return { sessionsLoaded, revocationsLoaded, lockoutsLoaded };
  } catch {
    return { sessionsLoaded: 0, revocationsLoaded: 0, lockoutsLoaded: 0 };
  }
}

function pruneExpiredSessions() {
  const now = Date.now();
  for (const [id, rec] of deviceSessionsMap.entries()) {
    const expMs = new Date(rec.expiresAt).getTime();
    if (Number.isFinite(expMs) && expMs + 24 * 3600 * 1000 < now) {
      deviceSessionsMap.delete(id);
      revokedSessionIds.delete(id);
      lastTouchPersistMs.delete(id);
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

  runDurableSql(
    `INSERT INTO device_sessions (
       id, tenant_id, staff_id, staff_name, role, surface, device_label,
       ip_address, user_agent, created_at, last_seen_at, expires_at, revoked_at, revoked_by
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NULL,NULL)
     ON CONFLICT (id) DO UPDATE SET
       last_seen_at = EXCLUDED.last_seen_at,
       expires_at = EXCLUDED.expires_at,
       revoked_at = NULL,
       revoked_by = NULL`,
    [
      record.id,
      record.tenantId,
      record.staffId,
      record.staffName,
      record.role,
      record.surface,
      record.deviceLabel,
      record.ipAddress,
      record.userAgent,
      record.createdAt,
      record.lastSeenAt,
      record.expiresAt,
    ]
  );

  return record;
}

export function touchDeviceSession(sessionId: string | undefined): void {
  if (!sessionId) return;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const rec = deviceSessionsMap.get(sessionId);
  if (rec && !rec.revokedAt) {
    rec.lastSeenAt = nowIso;
  }
  // Throttle DB heartbeat updates to once per 60s per session to avoid write amplification
  const lastPersist = lastTouchPersistMs.get(sessionId) || 0;
  if (nowMs - lastPersist >= 60_000) {
    lastTouchPersistMs.set(sessionId, nowMs);
    runDurableSql(
      `UPDATE device_sessions SET last_seen_at = $2 WHERE id = $1 AND revoked_at IS NULL`,
      [sessionId, nowIso]
    );
  }
}

export function isDeviceSessionRevoked(sessionId: string | undefined): boolean {
  if (!sessionId) return false;
  if (revokedSessionIds.has(sessionId)) return true;
  const rec = deviceSessionsMap.get(sessionId);
  if (rec?.revokedAt) return true;
  return false;
}

/**
 * Authoritative async revocation check consulting PostgreSQL when configured
 * so revocations issued on replica A are immediately honored on replica B.
 */
export async function isDeviceSessionRevokedDurable(sessionId: string | undefined): Promise<boolean> {
  if (!sessionId) return false;
  if (isDeviceSessionRevoked(sessionId)) return true;
  if (!isDurableSqlStoreEnabled()) return false;
  try {
    const pool = createPool();
    const res = await pool.query<{ revoked_at: Date | null }>(
      `SELECT revoked_at FROM device_sessions WHERE id = $1 LIMIT 1`,
      [sessionId]
    );
    const row = res.rows[0];
    if (row?.revoked_at) {
      revokedSessionIds.add(sessionId);
      const cached = deviceSessionsMap.get(sessionId);
      if (cached) cached.revokedAt = new Date(row.revoked_at).toISOString();
      return true;
    }
    return false;
  } catch {
    return isDeviceSessionRevoked(sessionId);
  }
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
  const nowIso = new Date().toISOString();
  const rec = deviceSessionsMap.get(sessionId);
  if (!rec || rec.tenantId !== tenantId) return null;
  rec.revokedAt = nowIso;
  rec.revokedBy = revokedBy;
  revokedSessionIds.add(sessionId);

  runDurableSql(
    `UPDATE device_sessions SET revoked_at = $3, revoked_by = $4 WHERE id = $1 AND tenant_id = $2`,
    [sessionId, tenantId, nowIso, revokedBy]
  );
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
  runDurableSql(
    `UPDATE device_sessions SET revoked_at = $3, revoked_by = $4
     WHERE tenant_id = $1 AND staff_id = $2 AND revoked_at IS NULL`,
    [tenantId, staffId, nowIso, revokedBy]
  );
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
  runDurableSql(
    exceptSessionId
      ? `UPDATE device_sessions SET revoked_at = $3, revoked_by = $4
         WHERE tenant_id = $1 AND id <> $2 AND revoked_at IS NULL`
      : `UPDATE device_sessions SET revoked_at = $2, revoked_by = $3
         WHERE tenant_id = $1 AND revoked_at IS NULL`,
    exceptSessionId ? [tenantId, exceptSessionId, nowIso, revokedBy] : [tenantId, nowIso, revokedBy]
  );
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
  /** Owner-set lockout policy (admin settings); defaults 5 attempts. */
  maxAttempts?: number;
}): { locked: boolean; lockedUntil: string | null; remainingAttempts: number } {
  const maxAllowed = Math.max(3, Math.min(10, Math.round(Number(params.maxAttempts) || LOCKOUT_MAX_ATTEMPTS)));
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
      lockoutMap.delete(key);
      runDurableSql(`DELETE FROM staff_pin_lockouts WHERE lock_key = $1`, [key]);
      continue;
    }
    maxAttempts = Math.max(maxAttempts, slot.failedAttempts);
  }

  return {
    locked: false,
    lockedUntil: null,
    remainingAttempts: Math.max(0, maxAllowed - maxAttempts),
  };
}

export function recordFailedPinAttempt(params: {
  tenantId: string;
  ipAddress: string;
  terminalId?: string;
  staffId?: string;
  /** Owner-set lockout policy (admin settings); defaults 5 / 15 minutes. */
  maxAttempts?: number;
  lockoutMinutes?: number;
}): { locked: boolean; attempts: number; remainingAttempts: number; lockedUntil: string | null } {
  const maxAllowed = Math.max(3, Math.min(10, Math.round(Number(params.maxAttempts) || LOCKOUT_MAX_ATTEMPTS)));
  const lockoutMs = Math.max(1, Math.min(120, Math.round(Number(params.lockoutMinutes) || 15))) * 60 * 1000;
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
    const lockUntil = nextAttempts >= maxAllowed ? now + lockoutMs : null;
    lockoutMap.set(key, {
      lockKey: key,
      tenantId: params.tenantId,
      staffId: params.staffId,
      ipAddress: params.ipAddress,
      failedAttempts: nextAttempts,
      lockedUntilMs: lockUntil,
      updatedAt: nowIso,
    });
    runDurableSql(
      `INSERT INTO staff_pin_lockouts (lock_key, tenant_id, staff_id, ip_address, failed_attempts, locked_until, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (lock_key) DO UPDATE SET
         failed_attempts = EXCLUDED.failed_attempts,
         locked_until = EXCLUDED.locked_until,
         updated_at = EXCLUDED.updated_at`,
      [
        key,
        params.tenantId,
        params.staffId || null,
        params.ipAddress || 'unknown',
        nextAttempts,
        lockUntil ? new Date(lockUntil).toISOString() : null,
        nowIso,
      ]
    );
    if (nextAttempts > highestAttempts) highestAttempts = nextAttempts;
    if (lockUntil && (!lockedUntilMs || lockUntil > lockedUntilMs)) lockedUntilMs = lockUntil;
  }

  return {
    locked: Boolean(lockedUntilMs),
    attempts: highestAttempts,
    remainingAttempts: Math.max(0, maxAllowed - highestAttempts),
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
    const k = makeIpLockKey(params.tenantId, params.ipAddress, params.terminalId);
    lockoutMap.delete(k);
    runDurableSql(`DELETE FROM staff_pin_lockouts WHERE lock_key = $1`, [k]);
  }
  if (params.staffId) {
    const k = makeStaffLockKey(params.tenantId, params.staffId);
    lockoutMap.delete(k);
    runDurableSql(`DELETE FROM staff_pin_lockouts WHERE lock_key = $1`, [k]);
  }
  if (params.staffId && !params.ipAddress) {
    for (const [key, slot] of lockoutMap.entries()) {
      if (slot.tenantId === params.tenantId && (slot.staffId === params.staffId || key.startsWith(`ip:${params.tenantId}:`))) {
        lockoutMap.delete(key);
      }
    }
    runDurableSql(
      `DELETE FROM staff_pin_lockouts WHERE tenant_id = $1 AND (staff_id = $2 OR lock_key LIKE $3)`,
      [params.tenantId, params.staffId, `ip:${params.tenantId}:%`]
    );
  }
}

export function __resetDeviceSessionStoresForTests(): void {
  deviceSessionsMap.clear();
  revokedSessionIds.clear();
  lockoutMap.clear();
  lastTouchPersistMs.clear();
}
