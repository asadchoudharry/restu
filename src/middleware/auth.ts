import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import type { UserRole } from '../types/rektrs.ts';

const SESSION_SECRET =
  process.env['SESSION_SIGNING_SECRET']?.trim() || crypto.randomBytes(32).toString('hex');

export function isPersistentSessionSecretConfigured(): boolean {
  return Boolean(process.env['SESSION_SIGNING_SECRET']?.trim());
}

export interface VerifiedSessionUser {
  id: string;
  name: string;
  role: UserRole;
  authMode: 'PIN' | 'OIDC' | 'FIREBASE';
  tenantId: string;
  email?: string;
  isSandboxSession?: boolean;
}

export interface AuthedRequest extends Request {
  requestId?: string;
  sessionUser?: VerifiedSessionUser;
  activeTenantId?: string;
  requestedTenantId?: string;
  crossTenantBlocked?: boolean;
}

export function hashStaffPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyStaffPin(pin: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(pin, salt, 32);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function signSessionToken(user: VerifiedSessionUser): string {
  const payload = Buffer.from(
    JSON.stringify({
      ...user,
      exp: Date.now() + 1000 * 60 * 60 * 14, // 14-hour restaurant shift
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `rk.${payload}.${sig}`;
}

export function verifySignedSessionToken(token: string): VerifiedSessionUser | null {
  if (!token.startsWith('rk.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as VerifiedSessionUser & {
      exp: number;
    };
    if (Date.now() > parsed.exp) return null;
    return {
      id: parsed.id,
      name: parsed.name,
      role: parsed.role,
      authMode: parsed.authMode,
      tenantId: parsed.tenantId,
      email: parsed.email,
      isSandboxSession: Boolean(parsed.isSandboxSession || parsed.tenantId === 'rektrs-sandbox'),
    };
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader?: string): Record<string, string> {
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

export function setSessionCookies(req: Request, res: Response, sessionToken: string, tenantId: string): void {
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const sameSite = isSecure ? 'None; Secure; Partitioned' : 'Lax';
  const maxAge = 60 * 60 * 14;
  res.setHeader('Set-Cookie', [
    `rektrs_session=${encodeURIComponent(sessionToken)}; HttpOnly; Path=/; Max-Age=${maxAge}; SameSite=${sameSite}`,
    `rektrs_tenant=${encodeURIComponent(tenantId)}; HttpOnly; Path=/; Max-Age=${maxAge}; SameSite=${sameSite}`,
  ]);
}

export function clearSessionCookies(req: Request, res: Response): void {
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const sameSite = isSecure ? 'None; Secure; Partitioned' : 'Lax';
  res.setHeader('Set-Cookie', [
    `rektrs_session=; HttpOnly; Path=/; Max-Age=0; SameSite=${sameSite}`,
  ]);
}

/**
 * Resolves verified user identity & strictly enforces multi-tenant ownership.
 * Sandbox sessions are strictly isolated to 'rektrs-sandbox'.
 * Non-PLATFORM_ADMIN users cannot hijack another branch via x-rektrs-tenant headers.
 */
export function resolveAuthorizedTenantId(
  sessionUser: VerifiedSessionUser | undefined,
  requestedTenantId: string | undefined,
  defaultTenantId: string
): { tenantId: string; crossTenantBlocked: boolean } {
  if (!sessionUser) {
    return {
      tenantId: requestedTenantId || defaultTenantId,
      crossTenantBlocked: false,
    };
  }

  // Sandbox sessions are strictly quarantined inside 'rektrs-sandbox' and can NEVER cross into production branches.
  if (sessionUser.isSandboxSession || sessionUser.tenantId === 'rektrs-sandbox') {
    if (requestedTenantId && requestedTenantId !== 'rektrs-sandbox') {
      return {
        tenantId: 'rektrs-sandbox',
        crossTenantBlocked: true,
      };
    }
    return {
      tenantId: 'rektrs-sandbox',
      crossTenantBlocked: false,
    };
  }

  // Only verified non-sandbox Platform Admins can access arbitrary tenant headers.
  if (sessionUser.role === 'PLATFORM_ADMIN') {
    return {
      tenantId: requestedTenantId || sessionUser.tenantId || defaultTenantId,
      crossTenantBlocked: false,
    };
  }

  if (requestedTenantId && requestedTenantId !== sessionUser.tenantId) {
    return {
      tenantId: sessionUser.tenantId,
      crossTenantBlocked: true,
    };
  }

  return {
    tenantId: sessionUser.tenantId || defaultTenantId,
    crossTenantBlocked: false,
  };
}

export async function attachSessionUser(
  req: AuthedRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  const isSseStream = req.method === 'GET' && req.path === '/events/stream';
  const queryTenant =
    isSseStream && typeof req.query?.tenantId === 'string' ? req.query.tenantId.trim() : '';
  const queryToken =
    isSseStream && typeof req.query?.token === 'string' ? req.query.token.trim() : '';

  const cookies = parseCookies(req.headers.cookie);
  const tenantHeader =
    typeof req.headers['x-rektrs-tenant'] === 'string'
      ? req.headers['x-rektrs-tenant'].trim()
      : queryTenant || (cookies['rektrs_tenant'] || '').trim();
  const validRequestedTenant = tenantHeader && /^[a-z0-9-]+$/i.test(tenantHeader) ? tenantHeader : undefined;
  req.requestedTenantId = validRequestedTenant;

  const authHeader = req.headers.authorization;
  let token = '';
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice('Bearer '.length).trim();
  } else if (cookies['rektrs_session']) {
    token = cookies['rektrs_session'].trim();
  } else if (queryToken) {
    token = queryToken;
  }

  if (!token) {
    req.activeTenantId = validRequestedTenant;
    next();
    return;
  }

  // Only accept server-issued HMAC-signed session tokens (Firebase ID tokens must be exchanged via /api/v1/auth/firebase-login
  // where server-side allowlists and database role bindings are enforced).
  const signed = verifySignedSessionToken(token);
  if (signed) {
    req.sessionUser = signed;
    const resolution = resolveAuthorizedTenantId(signed, validRequestedTenant, signed.tenantId);
    req.activeTenantId = resolution.tenantId;
    req.crossTenantBlocked = resolution.crossTenantBlocked;
    next();
    return;
  }

  req.activeTenantId = validRequestedTenant;
  next();
}

export function requireRoles(...allowedRoles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const user = req.sessionUser;
    if (!user) {
      res.status(401).json({ error: 'UNAUTHENTICATED', message: 'Please unlock the terminal or sign in first.' });
      return;
    }
    if (req.crossTenantBlocked) {
      res.status(403).json({
        error: 'CROSS_TENANT_FORBIDDEN',
        message: 'Your session is scoped to another branch. Switch branches explicitly with an Owner or Platform Admin account.',
      });
      return;
    }
    if (allowedRoles.length > 0 && !allowedRoles.includes(user.role)) {
      res.status(403).json({
        error: 'RBAC_FORBIDDEN',
        message: `Role ${user.role} is not permitted for this action. Requires: ${allowedRoles.join(', ')}.`,
      });
      return;
    }
    next();
  };
}
