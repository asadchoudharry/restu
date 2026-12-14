import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import type { UserRole } from '../types/rektrs.ts';
export { hashStaffPin, verifyStaffPin } from '../lib/crypto-vault.ts';

export interface SessionPayload {
  id: string;
  name: string;
  role: UserRole;
  authMode: 'PIN' | 'OIDC' | 'FIREBASE';
  tenantId: string;
  email?: string;
  isSandboxSession?: boolean;
  deviceSessionId?: string;
  assignedBranchIds?: string[];
  iat: number;
  exp: number;
}

export interface AuthedRequest extends Request {
  sessionUser?: SessionPayload | null;
  activeTenantId?: string;
  crossTenantBlocked?: boolean;
  sessionRevoked?: boolean;
  requestId?: string;
}

export const SESSION_COOKIE_NAME = 'rektrs_session';
export const TENANT_COOKIE_NAME = 'rektrs_tenant';

let cachedEphemeralSessionSecret: string | null = null;
let warnedEphemeralSession = false;

type DeviceSessionChecker = (
  tenantId: string,
  deviceSessionId: string
) => Promise<{ active: boolean; reason?: string }> | { active: boolean; reason?: string };

let registeredDeviceSessionChecker: DeviceSessionChecker | null = null;

export function registerDeviceSessionChecker(checker: DeviceSessionChecker): void {
  registeredDeviceSessionChecker = checker;
}

export function isPersistentSessionSecretConfigured(): boolean {
  return Boolean((process.env.SESSION_SIGNING_SECRET || '').trim());
}

export function resetSessionSecretCacheForTests(): void {
  cachedEphemeralSessionSecret = null;
  warnedEphemeralSession = false;
}

function getSessionSecret(): string {
  const fromEnv = (process.env.SESSION_SIGNING_SECRET || '').trim();
  if (fromEnv) return fromEnv;

  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'SESSION_SIGNING_SECRET_MISSING_IN_PRODUCTION: Configure SESSION_SIGNING_SECRET before signing or verifying session tokens.'
    );
  }

  if (!cachedEphemeralSessionSecret) {
    cachedEphemeralSessionSecret = crypto.randomBytes(32).toString('hex');
  }
  if (!warnedEphemeralSession) {
    warnedEphemeralSession = true;
    console.warn(
      '[auth] WARNING: SESSION_SIGNING_SECRET is not set. Using an ephemeral in-memory secret for preview/dev; active user sessions will reset on restart.'
    );
  }
  return cachedEphemeralSessionSecret;
}

export function assertProductionSessionSecretReady(): void {
  if (process.env.NODE_ENV === 'production' && !isPersistentSessionSecretConfigured()) {
    throw new Error('SESSION_SIGNING_SECRET must be configured when NODE_ENV=production.');
  }
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

export function signSessionToken(
  payload: Omit<SessionPayload, 'iat' | 'exp'>,
  ttlSeconds = 60 * 60 * 12
): string {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload: SessionPayload = {
    ...payload,
    iat: now,
    exp: now + ttlSeconds,
  };
  const headerB64 = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const bodyB64 = base64UrlEncode(JSON.stringify(fullPayload));
  const data = `${headerB64}.${bodyB64}`;
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, bodyB64, sig] = parts;
    const data = `${headerB64}.${bodyB64}`;
    const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(data).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    const parsed = JSON.parse(base64UrlDecode(bodyB64)) as SessionPayload;
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export const verifySignedSessionToken = verifySessionToken;

export function resolveAuthorizedTenantId(
  session: Pick<SessionPayload, 'role' | 'tenantId' | 'isSandboxSession'> | null | undefined,
  requestedTenant: string | undefined,
  defaultTenant = 'rektrs-flagship'
): { tenantId: string; crossTenantBlocked: boolean } {
  const normalizedRequested = requestedTenant?.trim() || undefined;
  if (!session) {
    return {
      tenantId: normalizedRequested || defaultTenant,
      crossTenantBlocked: false,
    };
  }
  const canSwitchCrossTenant =
    session.role === 'PLATFORM_ADMIN' && !session.isSandboxSession;
  if (normalizedRequested && normalizedRequested !== session.tenantId && !canSwitchCrossTenant) {
    return {
      tenantId: session.tenantId,
      crossTenantBlocked: true,
    };
  }
  return {
    tenantId: canSwitchCrossTenant && normalizedRequested ? normalizedRequested : session.tenantId,
    crossTenantBlocked: false,
  };
}

export function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function isSecureCookieRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  if (proto.includes('https')) return true;
  return process.env.NODE_ENV === 'production';
}

export function setSessionCookies(req: Request, res: Response, token: string, tenantId: string): void {
  const secure = isSecureCookieRequest(req);
  const sameSite: 'none' | 'lax' = secure ? 'none' : 'lax';
  const maxAgeMs = 12 * 60 * 60 * 1000;

  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure,
    sameSite,
    path: '/',
    maxAge: maxAgeMs,
  });

  res.cookie(TENANT_COOKIE_NAME, tenantId, {
    httpOnly: true,
    secure,
    sameSite,
    path: '/',
    maxAge: maxAgeMs,
  });
}

export function clearSessionCookies(req: Request, res: Response): void {
  const secure = isSecureCookieRequest(req);
  const sameSite: 'none' | 'lax' = secure ? 'none' : 'lax';
  res.clearCookie(SESSION_COOKIE_NAME, { httpOnly: true, secure, sameSite, path: '/' });
}

export async function attachSessionUser(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const cookies = parseCookieHeader(req.headers.cookie);
  const authHeader = req.headers.authorization;
  let token = '';

  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else if (cookies[SESSION_COOKIE_NAME]) {
    token = cookies[SESSION_COOKIE_NAME];
  } else if (typeof req.query.token === 'string' && req.query.token.trim()) {
    token = req.query.token.trim();
  }

  let verified = token ? verifySessionToken(token) : null;

  // Enforce instant remote force-logout / disabled-staff revocation
  if (verified?.deviceSessionId && registeredDeviceSessionChecker) {
    try {
      const check = await registeredDeviceSessionChecker(verified.tenantId, verified.deviceSessionId);
      if (!check.active) {
        req.sessionUser = null;
        req.sessionRevoked = true;
        clearSessionCookies(req, res);
        // Allow re-auth and context bootstrap routes to proceed unauthenticated, reject active API calls cleanly
        const allowUnauthedPaths = [
          '/auth/pin-login',
          '/auth/oidc-login',
          '/auth/firebase-login',
          '/auth/lock',
          '/session/context',
          '/health',
          '/ready',
        ];
        if (!allowUnauthedPaths.some((p) => req.path.startsWith(p))) {
          res.status(401).json({
            error: 'SESSION_REVOKED',
            message: check.reason || 'This terminal session was revoked by an Owner or Manager. Please sign in again.',
          });
          return;
        }
        verified = null;
      }
    } catch {
      // Fail open only if lookup fails transiently; revocations cached in memory catch immediately
    }
  }

  req.sessionUser = verified;

  const headerTenant = (req.headers['x-tenant-id'] as string | undefined)?.trim();
  const cookieTenant = cookies[TENANT_COOKIE_NAME]?.trim();
  const requestedTenant = headerTenant || cookieTenant || undefined;

  const resolvedTenant = resolveAuthorizedTenantId(req.sessionUser, requestedTenant, 'rektrs-flagship');
  req.activeTenantId = resolvedTenant.tenantId;
  if (resolvedTenant.crossTenantBlocked) {
    req.crossTenantBlocked = true;
  }
  next();
}

export function requireRoles(...allowed: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (req.sessionRevoked) {
      res.status(401).json({
        error: 'SESSION_REVOKED',
        message: 'This session has been revoked. Please sign in again.',
      });
      return;
    }
    if (req.crossTenantBlocked) {
      res.status(403).json({
        error: 'CROSS_TENANT_FORBIDDEN',
        message: 'Session is strictly bound to its authenticated branch tenant.',
      });
      return;
    }
    if (!req.sessionUser) {
      res.status(401).json({
        error: 'AUTH_REQUIRED',
        message: 'Authentication required. Sign in via Staff PIN or Owner/Manager console.',
      });
      return;
    }
    if (!allowed.includes(req.sessionUser.role)) {
      res.status(403).json({
        error: 'FORBIDDEN_ROLE',
        message: `Role ${req.sessionUser.role} is not permitted for this action.`,
      });
      return;
    }
    next();
  };
}
