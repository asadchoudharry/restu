import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { adminAuth } from '../lib/firebase-admin.ts';
import type { UserRole } from '../types/rektrs.ts';

const SESSION_SECRET = process.env['SESSION_SIGNING_SECRET'] || crypto.randomBytes(32).toString('hex');

export interface VerifiedSessionUser {
  id: string;
  name: string;
  role: UserRole;
  authMode: 'PIN' | 'OIDC' | 'FIREBASE';
  tenantId: string;
  email?: string;
}

export interface AuthedRequest extends Request {
  sessionUser?: VerifiedSessionUser;
  activeTenantId?: string;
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
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as VerifiedSessionUser & { exp: number };
    if (Date.now() > parsed.exp) return null;
    return {
      id: parsed.id,
      name: parsed.name,
      role: parsed.role,
      authMode: parsed.authMode,
      tenantId: parsed.tenantId,
      email: parsed.email,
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
  const sameSite = isSecure ? 'None; Secure' : 'Lax';
  const maxAge = 60 * 60 * 14;
  res.setHeader('Set-Cookie', [
    `rektrs_session=${encodeURIComponent(sessionToken)}; HttpOnly; Path=/; Max-Age=${maxAge}; SameSite=${sameSite}`,
    `rektrs_tenant=${encodeURIComponent(tenantId)}; HttpOnly; Path=/; Max-Age=${maxAge}; SameSite=${sameSite}`,
  ]);
}

export function clearSessionCookies(req: Request, res: Response): void {
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const sameSite = isSecure ? 'None; Secure' : 'Lax';
  res.setHeader('Set-Cookie', [
    `rektrs_session=; HttpOnly; Path=/; Max-Age=0; SameSite=${sameSite}`,
  ]);
}

export async function attachSessionUser(
  req: AuthedRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  const cookies = parseCookies(req.headers.cookie);
  const tenantHeader =
    typeof req.headers['x-rektrs-tenant'] === 'string'
      ? req.headers['x-rektrs-tenant'].trim()
      : (cookies['rektrs_tenant'] || '').trim();
  if (tenantHeader && /^[a-z0-9-]+$/i.test(tenantHeader)) {
    req.activeTenantId = tenantHeader;
  }

  const authHeader = req.headers.authorization;
  let token = '';
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice('Bearer '.length).trim();
  } else if (cookies['rektrs_session']) {
    token = cookies['rektrs_session'].trim();
  }

  if (!token) {
    next();
    return;
  }

  const signed = verifySignedSessionToken(token);
  if (signed) {
    req.sessionUser = signed;
    if (!req.activeTenantId) req.activeTenantId = signed.tenantId;
    next();
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.sessionUser = {
      id: decoded.uid,
      name: decoded.name || decoded.email?.split('@')[0] || 'Tenant Owner',
      role: 'OWNER',
      authMode: 'FIREBASE',
      tenantId: req.activeTenantId || 'rektrs-flagship',
      email: decoded.email,
    };
  } catch {
    // Invalid token ignored here; protected middleware enforces 401/403
  }
  next();
}

export function requireRoles(...allowedRoles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const user = req.sessionUser;
    if (!user) {
      res.status(401).json({ error: 'UNAUTHENTICATED', message: 'Please unlock the terminal or sign in first.' });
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
