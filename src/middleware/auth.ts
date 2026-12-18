import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { adminAuth } from '../lib/firebase-admin.ts';
import type { UserRole } from '../types/rektrs.ts';
import {
  isDeviceSessionRevokedDurable,
  touchDeviceSession,
} from '../../server/services/device-sessions.ts';
import { isAccountantReadOnlyBlocked, isSupportReadOnlyBlocked } from '../../server/services/rbac-policy.ts';
import { isTrustedHttpsRequest } from '../../server/services/security.ts';
import { isStrictProductionMode } from '../../server/services/runtime-mode.ts';

let devFallbackSessionSecret: string | null = null;
let devSessionWarningLogged = false;

export function getRawSessionSecretEnv(): string {
  return (
    process.env.SESSION_SIGNING_SECRET ||
    process.env.ZILLBILL_SESSION_SECRET ||
    process.env.REKTRS_SESSION_SECRET ||
    ''
  ).trim();
}

export function assertSessionSecretReadyForProduction(): void {
  if (process.env.NODE_ENV === 'production') {
    const raw = getRawSessionSecretEnv();
    if (raw.length < 32) {
      throw new Error(
        '[FATAL SECURITY] SESSION_SIGNING_SECRET (or ZILLBILL_SESSION_SECRET) must be configured (>= 32 chars) in production.'
      );
    }
  }
}

export function getUnifiedSessionSecret(): string {
  const raw = getRawSessionSecretEnv();
  if (raw.length >= 32) return raw;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('[FATAL SECURITY] Missing or weak SESSION_SIGNING_SECRET in production (>= 32 chars required).');
  }
  if (!devFallbackSessionSecret) {
    devFallbackSessionSecret = crypto.randomBytes(32).toString('hex');
    if (!devSessionWarningLogged) {
      devSessionWarningLogged = true;
      console.warn(
        '[SECURITY WARNING] SESSION_SIGNING_SECRET not set (dev mode). Using ephemeral in-memory secret — set a 32+ char secret before production.'
      );
    }
  }
  return devFallbackSessionSecret;
}

export function isPersistentSessionSecretConfigured(): boolean {
  return getRawSessionSecretEnv().length >= 32;
}

export function hashStaffPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin.trim(), salt, 32).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyStaffPin(pin: string, storedHash: string | undefined): boolean {
  if (!storedHash || !pin) return false;
  const sep = storedHash.includes(':') ? ':' : '$';
  const parts = storedHash.split(sep);
  if (parts.length === 3 && parts[0] === 'scrypt') {
    const [, salt, expectedHex] = parts;
    const derived = crypto.scryptSync(pin.trim(), salt, 32);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }
  if (parts.length === 2) {
    const [salt, expectedHex] = parts;
    const derived = crypto.scryptSync(pin.trim(), salt, 32);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }
  return false;
}

export interface SessionPayload {
  id: string;
  name: string;
  role: UserRole;
  email?: string;
  authMode: 'PIN' | 'OIDC' | 'FIREBASE' | 'FIREBASE_GOOGLE' | 'SUPPORT_VIEW';
  tenantId: string;
  deviceSessionId?: string;
  surface?: string;
  assignedBranchIds?: string[];
  branchId?: string;
  franchiseId?: string;
  branchSessionVersion?: number;
  isSandboxSession?: boolean;
  isSupportReadOnly?: boolean;
  supportReason?: string;
  supportAdminEmail?: string;
  iat: number;
  exp: number;
}

export interface AuthedRequest extends Request {
  requestId?: string;
  sessionUser?: SessionPayload;
  firebaseUser?: {
    uid: string;
    email?: string;
    name?: string;
  };
  activeTenantId?: string;
  crossTenantBlocked?: boolean;
  sessionRevoked?: boolean;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  const pad = input.length % 4 === 0 ? '' : '='.repeat(4 - (input.length % 4));
  return Buffer.from(input.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64').toString('utf8');
}

export function signSessionToken(payload: Omit<SessionPayload, 'iat' | 'exp'>, ttlSeconds = 24 * 3600): string {
  const now = Math.floor(Date.now() / 1000);
  const full: SessionPayload = {
    ...payload,
    iat: now,
    exp: now + ttlSeconds,
  };
  const body = base64UrlEncode(JSON.stringify(full));
  const sig = base64UrlEncode(
    crypto.createHmac('sha256', getUnifiedSessionSecret()).update(body).digest()
  );
  return `rek.${body}.${sig}`;
}

export function verifySignedSessionToken(token: string | undefined): SessionPayload | null {
  if (!token || !token.startsWith('rek.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, body, sig] = parts;
  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', getUnifiedSessionSecret()).update(body).digest()
  );
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(base64UrlDecode(body)) as SessionPayload;
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export const verifySessionToken = verifySignedSessionToken;

export interface ZillBillPortalCookiePayload {
  email: string;
  name: string;
  master_admin: boolean;
  admin_role?: string;
  tenant_slug?: string;
  exp: number;
}

/**
 * Verifies the Zill Bill Portal control-plane cookie (`zillbill_session`) signed with the same
 * unified HMAC-SHA256 secret so Super Admins and Tenant Owners logged into /admin or /dashboard
 * authenticate seamlessly on /api/v1/* endpoints.
 */
export function verifyZillBillSessionCookie(raw: string | undefined): ZillBillPortalCookiePayload | null {
  if (!raw || !raw.includes('.')) return null;
  const parts = raw.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', getUnifiedSessionSecret()).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as ZillBillPortalCookiePayload;
    if (!parsed?.email || !parsed?.exp) return null;
    const expMs = parsed.exp > 1e12 ? parsed.exp : parsed.exp * 1000;
    if (expMs < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function resolveAuthorizedTenantId(
  session: Pick<SessionPayload, 'tenantId' | 'role' | 'isSandboxSession'> | null | undefined,
  requestedTenantId: string | undefined,
  defaultTenantId = 'rektrs'
): { tenantId: string; crossTenantBlocked: boolean } {
  const cleanRequested = (requestedTenantId || '').trim();
  if (!session) {
    return {
      tenantId: cleanRequested || defaultTenantId,
      crossTenantBlocked: false,
    };
  }
  if (session.isSandboxSession) {
    const allowed = !cleanRequested || cleanRequested === session.tenantId;
    return {
      tenantId: session.tenantId,
      crossTenantBlocked: !allowed,
    };
  }
  if (session.role === 'PLATFORM_ADMIN') {
    return {
      tenantId: cleanRequested || session.tenantId || defaultTenantId,
      crossTenantBlocked: false,
    };
  }
  if (cleanRequested && cleanRequested !== session.tenantId) {
    return {
      tenantId: session.tenantId,
      crossTenantBlocked: true,
    };
  }
  return {
    tenantId: session.tenantId || defaultTenantId,
    crossTenantBlocked: false,
  };
}

export function shouldFallbackMasterPortalTenant(input: {
  role?: string;
  isPortalPath: boolean;
  tenantStatus?: string;
  explicitTenantSelection: boolean;
  requestedTenantId?: string;
  defaultTenantId: string;
}): boolean {
  return Boolean(
    input.role === 'PLATFORM_ADMIN' &&
      input.isPortalPath &&
      !input.explicitTenantSelection &&
      (input.tenantStatus === 'ARCHIVED' || input.tenantStatus === 'SUSPENDED') &&
      input.requestedTenantId &&
      input.requestedTenantId !== input.defaultTenantId
  );
}

/**
 * Portal/auth routes (Super Admin SMTP save, login, platform) must never
 * 404 with "workspace does not exist" just because the cookie/default
 * tenant was deleted (demo-only clean 2026-12-16 removed 'rektrs', the
 * hardcoded default). Pick an existing tenant to scope the request:
 * the default when it still exists, else the first ACTIVE tenant, else
 * the first tenant. Operational POS routes keep failing closed.
 */
export function pickPortalFallbackTenantId(
  directory: Array<{ id: string; slug?: string; status?: string }>,
  defaultTenantId: string
): string | null {
  if (!directory.length) return null;
  const byDefault = directory.find((t) => t.id === defaultTenantId || t.slug === defaultTenantId);
  if (byDefault) return byDefault.id;
  const active = directory.find((t) => !t.status || t.status === 'ACTIVE');
  return (active || directory[0]).id;
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        // SEC-004: Ignore malformed percent-encoding instead of throwing URIError
      }
    }
  }
  return out;
}

function getBearerOrCookieToken(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const t = authHeader.slice(7).trim();
    if (t) return t;
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  if (cookies['rektrs_session']) return cookies['rektrs_session'];
  // EventSource cannot set an Authorization header, and a session cookie
  // set on the zillbill.com apex login is host-only, so it never reaches
  // the tenant subdomain. The client already sends its signed session
  // token as ?token= for the SSE stream; accept it ONLY there (verified
  // exactly like a Bearer token below). Without this the stream 401s
  // forever after an apex login and the terminal shows Syncing/Offline
  // while heartbeat and session context are 200 (owner report 2026-12-18).
  if (req.path === '/events/stream' && typeof req.query.token === 'string' && req.query.token.trim()) {
    return req.query.token.trim();
  }
  return undefined;
}

export function setSessionCookies(req: Request, res: Response, token: string, tenantId: string) {
  const isSecure = isTrustedHttpsRequest(req) || isStrictProductionMode();
  const sameSiteMode = process.env.EMBEDDED_IFRAME_PREVIEW === 'true' && isSecure ? 'None' : 'Lax';
  const sameSite =
    sameSiteMode === 'None'
      ? 'SameSite=None; Secure; Partitioned'
      : isSecure
      ? 'SameSite=Lax; Secure'
      : 'SameSite=Lax';
  const maxAge = 24 * 3600;
  res.setHeader('Set-Cookie', [
    `rektrs_session=${encodeURIComponent(token)}; Path=/; HttpOnly; Max-Age=${maxAge}; ${sameSite}`,
    `rektrs_tenant=${encodeURIComponent(tenantId)}; Path=/; Max-Age=${maxAge}; ${sameSite}`,
  ]);
}

export function clearSessionCookies(req: Request, res: Response) {
  const isSecure = isTrustedHttpsRequest(req) || isStrictProductionMode();
  const sameSiteMode = process.env.EMBEDDED_IFRAME_PREVIEW === 'true' && isSecure ? 'None' : 'Lax';
  const sameSite =
    sameSiteMode === 'None'
      ? 'SameSite=None; Secure; Partitioned'
      : isSecure
      ? 'SameSite=Lax; Secure'
      : 'SameSite=Lax';
  res.setHeader('Set-Cookie', [
    `rektrs_session=; Path=/; HttpOnly; Max-Age=0; ${sameSite}`,
    `rektrs_tenant=; Path=/; Max-Age=0; ${sameSite}`,
  ]);
}

export async function verifyFirebaseIdToken(idToken: string): Promise<{
  uid: string;
  email?: string;
  name?: string;
} | null> {
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    return {
      uid: decoded.uid,
      email: decoded.email,
      name: decoded.name || decoded.email?.split('@')[0],
    };
  } catch {
    return null;
  }
}

export async function attachSessionUser(req: AuthedRequest, res: Response, next: NextFunction) {
  const token = getBearerOrCookieToken(req);
  if (token) {
    if (token.startsWith('rek.')) {
      const session = verifySignedSessionToken(token);
      if (session) {
        if (session.deviceSessionId && (await isDeviceSessionRevokedDurable(session.deviceSessionId))) {
          req.sessionRevoked = true;
          clearSessionCookies(req, res);
          if (
            req.path.startsWith('/api/v1/') &&
            !req.path.startsWith('/api/v1/auth/') &&
            !req.path.startsWith('/api/v1/tenant/pin') &&
            !req.path.startsWith('/api/v1/session/context')
          ) {
            res.status(401).json({
              error: 'SESSION_REVOKED',
              message: 'This terminal session was signed out remotely. Please unlock again.',
            });
            return;
          }
        } else {
          req.sessionUser = session;
          touchDeviceSession(session.deviceSessionId);
        }
      }
    } else {
      const fb = await verifyFirebaseIdToken(token);
      if (fb) {
        req.firebaseUser = fb;
      }
    }
  }

  // Resolve active tenant with strict cross-tenant isolation
  const cookies = parseCookieHeader(req.headers.cookie);

  // Bridge Zill Bill Portal cookie (zillbill_session): always prefer valid Super Admin / Portal cookie on portal routes or when no POS session is set
  const isPortalApi =
    req.path.startsWith('/super-admin') ||
    req.path.startsWith('/feature-modules') ||
    req.path.startsWith('/sla-ops') ||
    req.path.startsWith('/tenant-portal') ||
    req.path.startsWith('/security-push');
  if (cookies['zillbill_session']) {
    const zb = verifyZillBillSessionCookie(cookies['zillbill_session']);
    if (zb) {
      // SEC-001: Trust ONLY the HMAC-signed master_admin claim issued for verified
      // pre-provisioned platform administrators; never promote by raw email string.
      // A master-admin portal cookie always wins over a stale tenant-scoped
      // POS session (otherwise /admin/modules etc. hit CROSS_TENANT_FORBIDDEN
      // when the tenant cookie differs from the POS session tenant).
      // Sandbox POS sessions stay isolated on operational routes, but a
      // master-admin portal cookie must still open Super Admin surfaces
      // (e.g. /admin/modules -> /feature-modules) even when a stale hidden
      // demo/sandbox POS session is present in the same browser.
      const masterWins =
        zb.master_admin && (!req.sessionUser?.isSandboxSession || isPortalApi);
      if (!req.sessionUser || isPortalApi || masterWins) {
        // P0-07: Non-master portal sessions NEVER trust unsigned rektrs_tenant cookie; bind strictly to signed zb.tenant_slug (or default 'rektrs')
        const resolvedBridgeTenant = zb.master_admin
          ? (cookies['rektrs_tenant'] || zb.tenant_slug || 'rektrs')
          : (zb.tenant_slug || 'rektrs');
        const nowSec = Math.floor(Date.now() / 1000);
        req.sessionUser = {
          id: `${zb.master_admin ? 'zb-admin' : 'zb-owner'}-${zb.email.toLowerCase()}`,
          name: zb.name || zb.email,
          email: zb.email,
          role: zb.master_admin ? 'PLATFORM_ADMIN' : 'OWNER',
          authMode: 'OIDC',
          tenantId: resolvedBridgeTenant,
          surface: zb.master_admin ? 'SUPER_ADMIN' : 'TENANT_PORTAL',
          iat: nowSec,
          exp: zb.exp > 1e12 ? Math.floor(zb.exp / 1000) : zb.exp,
        };
      }
    }
  }
  const headerTenant =
    typeof req.headers['x-rektrs-tenant'] === 'string'
      ? req.headers['x-rektrs-tenant'].trim()
      : undefined;
  const queryTenant = typeof req.query.tenantId === 'string' ? req.query.tenantId.trim() : undefined;
  const requestedTenant = headerTenant || queryTenant || cookies['rektrs_tenant'];
  const tenantResolution = resolveAuthorizedTenantId(req.sessionUser, requestedTenant);
  req.activeTenantId = tenantResolution.tenantId;
  req.crossTenantBlocked = tenantResolution.crossTenantBlocked;

  // Enforce strict read-only boundary for Super Admin 15-min Support View impersonation
  if (req.sessionUser && isSupportReadOnlyBlocked(req.sessionUser.isSupportReadOnly, req.method, req.path)) {
    res.status(403).json({
      error: 'SUPPORT_IMPERSONATION_READ_ONLY',
      message: 'Support View sessions are strictly read-only. All write operations are blocked.',
    });
    return;
  }

  // Enforce strict read-only boundary for Accountant role
  if (req.sessionUser && isAccountantReadOnlyBlocked(req.sessionUser.role, req.method, req.path)) {
    res.status(403).json({
      error: 'ACCOUNTANT_READ_ONLY',
      message: 'Accountant access is strictly read-only. Financial reports and exports are permitted.',
    });
    return;
  }

  next();
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.sessionUser && !req.firebaseUser) {
    res.status(401).json({
      error: 'AUTH_REQUIRED',
      message: 'Authentication required. Sign in via Staff PIN or Owner Google Account.',
    });
    return;
  }
  next();
}

export function requireRoles(...allowed: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.sessionUser) {
      res.status(401).json({
        error: 'AUTH_REQUIRED',
        message: 'Valid Rektrs POS session required for this action.',
      });
      return;
    }
    if (!allowed.includes(req.sessionUser.role)) {
      res.status(403).json({
        error: 'FORBIDDEN_ROLE',
        message: `Role ${req.sessionUser.role} is not permitted. Required: ${allowed.join(' or ')}.`,
      });
      return;
    }
    next();
  };
}

const DEFAULT_PLATFORM_ADMIN_EMAILS = ['asadchoudhary@rektrs.com', 'rektrs.ksa@gmail.com'];
const DEFAULT_OWNER_EMAILS = ['asadchoudhary@rektrs.com', 'rektrs.ksa@gmail.com'];

export function resolveFirebaseUserRole(email: string | undefined): UserRole {
  const normalized = (email || '').trim().toLowerCase();
  const adminEnv = (process.env.PLATFORM_ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const ownerEnv = (process.env.OWNER_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  const admins = new Set([...DEFAULT_PLATFORM_ADMIN_EMAILS, ...adminEnv]);
  const owners = new Set([...DEFAULT_OWNER_EMAILS, ...ownerEnv]);

  if (normalized && admins.has(normalized)) return 'PLATFORM_ADMIN';
  if (normalized && owners.has(normalized)) return 'OWNER';
  return 'MANAGER';
}


export interface OfflineReplayTokenPayload {
  tenantId: string;
  userId: string;
  role: string;
  iat: number;
  exp: number;
}

/**
 * FIN-001: Issues a server-signed, tenant-bound, expiring offline replay authorization token.
 * Clients must present this token (X-Offline-Replay-Token or body.offlineReplayToken)
 * to authorize offlineSyncReplay conflict handling; a raw boolean alone is never trusted.
 */
export function issueOfflineReplayToken(
  tenantId: string,
  userId: string,
  role: string,
  ttlSeconds = 24 * 3600
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: OfflineReplayTokenPayload = {
    tenantId,
    userId,
    role,
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getUnifiedSessionSecret())
    .update(`offline-replay:${encoded}`)
    .digest('base64url');
  return `ofr.${encoded}.${sig}`;
}

export function verifyOfflineReplayToken(
  token: string | undefined,
  expectedTenantId: string
): OfflineReplayTokenPayload | null {
  if (!token || typeof token !== 'string' || !token.startsWith('ofr.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getUnifiedSessionSecret())
    .update(`offline-replay:${encoded}`)
    .digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as OfflineReplayTokenPayload;
    if (!parsed.tenantId || parsed.tenantId !== expectedTenantId) return null;
    if (typeof parsed.exp !== 'number' || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}
