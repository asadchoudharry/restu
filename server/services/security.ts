import crypto from 'crypto';
import dns from 'dns/promises';
import net from 'net';
import type { NextFunction, Request, Response } from 'express';

/**
 * Security Hardening Utilities:
 * 1. Security response headers (X-Content-Type-Options, Referrer-Policy, Permissions-Policy, HSTS)
 * 2. In-memory sliding-window rate limiting for auth, webhooks, and public ordering endpoints
 * 3. Strict CSRF Origin + Referer verification for cookie-authenticated mutations (rektrs_session & zillbill_session)
 * 4. Outbound SSRF protection for BYOC integration endpoints (blocks private/loopback/link-local/GCP metadata IPs + DNS resolution check)
 * 5. Constant-time HMAC-SHA256 webhook verification & plain-text sanitizer
 */

export function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-XSS-Protection', '0');
  res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=(self)');
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

interface RateBucket {
  count: number;
  resetAt: number;
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  keyPrefix?: string;
  message?: string;
  errorMessage?: string;
}) {
  const buckets = new Map<string, RateBucket>();
  const prefix = options.keyPrefix || 'rl';
  const msg = options.message || options.errorMessage;

  setInterval(() => {
    const now = Date.now();
    for (const [key, b] of buckets.entries()) {
      if (b.resetAt <= now) buckets.delete(key);
    }
  }, Math.max(30_000, options.windowMs)).unref();

  return (req: Request, res: Response, next: NextFunction) => {
    const ip =
      (typeof req.headers['x-forwarded-for'] === 'string'
        ? req.headers['x-forwarded-for'].split(',')[0]?.trim()
        : undefined) ||
      req.ip ||
      req.socket?.remoteAddress ||
      'unknown';
    const key = `${prefix}:${ip}`;
    const now = Date.now();
    const existing = buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }

    existing.count += 1;
    if (existing.count > options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'RATE_LIMIT_EXCEEDED',
        retryAfterSec,
        message: msg || `Too many requests. Please wait ${retryAfterSec} seconds and try again.`,
      });
      return;
    }

    next();
  };
}

function extractHostFromHeader(headerValue: string | undefined): string | null {
  if (!headerValue) return null;
  try {
    return new URL(headerValue).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Hardened CSRF Origin/Referer check for cookie-authenticated mutations.
 * - Covers BOTH `rektrs_session=` and `zillbill_session=` cookies.
 * - Requires exact host match via `Origin` or `Referer` fallback when cookie-authenticated without Bearer.
 * - Explicitly blocks cross-subdomain mutations (e.g. `<tenant>.zillbill.com` -> `app.zillbill.com/api/v1/admin/*`).
 */
export function csrfOriginGuard(req: Request, res: Response, next: NextFunction) {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }

  // Webhooks are authenticated by provider signatures (HS512 JWT / HMAC), never session cookies
  if (req.path.startsWith('/api/v1/webhooks/') || req.path.startsWith('/webhooks/')) {
    next();
    return;
  }

  const cookieHeader = req.headers.cookie || '';
  const hasSessionCookie =
    cookieHeader.includes('rektrs_session=') || cookieHeader.includes('zillbill_session=');
  const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
  if (!hasSessionCookie || hasBearer) {
    next();
    return;
  }

  const expectedHost = (
    (typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0]?.trim()
      : undefined) ||
    req.headers.host ||
    ''
  ).toLowerCase();

  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  const refererHeader = typeof req.headers.referer === 'string' ? req.headers.referer : undefined;
  const candidateHost = extractHostFromHeader(originHeader) || extractHostFromHeader(refererHeader);

  if (!candidateHost) {
    res.status(403).json({
      error: 'CSRF_ORIGIN_MISSING',
      message: 'Cookie-authenticated mutations require a valid same-origin Origin or Referer header.',
    });
    return;
  }

  if (expectedHost && candidateHost !== expectedHost) {
    res.status(403).json({
      error: 'CSRF_ORIGIN_MISMATCH',
      message: `Cross-origin request blocked (${candidateHost} != ${expectedHost}).`,
    });
    return;
  }

  next();
}

export function isPrivateOrReservedIp(ip: string, allowLocalhost = false): boolean {
  const cleaned = (ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!cleaned) return true;

  // Unwrap IPv4-mapped IPv6 literals like ::ffff:127.0.0.1 or ::ffff:169.254.169.254
  const ipv4Mapped = cleaned.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  const effective = ipv4Mapped ? ipv4Mapped[1] : cleaned;

  if (effective === '::1' || effective === '127.0.0.1') {
    return !allowLocalhost;
  }
  if (effective === '::' || effective === '0.0.0.0') return true;

  const ipv4Match = effective.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 10) return true;
    if (a === 127) return !allowLocalhost;
    if (a === 169 && b === 254) return true; // Link-local & cloud metadata (169.254.169.254)
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 0 || a >= 224) return true;
    return false;
  }

  if (
    effective.startsWith('fc') ||
    effective.startsWith('fd') ||
    effective.startsWith('fe80') ||
    effective.startsWith('::ffff:')
  ) {
    return true;
  }

  return false;
}

function isBlockedHostname(hostname: string, allowLocalhost: boolean): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');

  if (
    lower === '169.254.169.254' ||
    lower === 'metadata.google.internal' ||
    lower === 'metadata.goog' ||
    lower === 'metadata' ||
    lower.endsWith('.internal') ||
    lower.endsWith('.local')
  ) {
    return true;
  }

  if (lower === 'localhost') {
    return !allowLocalhost;
  }

  if (net.isIP(lower) || lower.startsWith('::ffff:')) {
    return isPrivateOrReservedIp(lower, allowLocalhost);
  }

  return false;
}

export async function validateOutboundHttpUrl(
  rawUrl: string,
  options: { allowLocalhost?: boolean; requireHttpsInProd?: boolean; skipDnsLookup?: boolean } = {}
): Promise<{ ok: true; url: URL } | { ok: false; error: string; reason: string }> {
  const fail = (msg: string): { ok: false; error: string; reason: string } => ({
    ok: false,
    error: msg,
    reason: msg,
  });

  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return fail('Endpoint URL is required.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return fail('Invalid URL format. Must start with https:// (or http:// for local IMS).');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return fail('Only http:// and https:// endpoints are supported.');
  }

  if (parsed.username || parsed.password) {
    return fail('Embedded credentials in URLs are not allowed. Use the Secret Key field.');
  }

  const allowLocalhost = Boolean(options.allowLocalhost);
  if (isBlockedHostname(parsed.hostname, allowLocalhost)) {
    return fail(`Blocked private, metadata, or internal address "${parsed.hostname}" (SSRF protection).`);
  }

  const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (options.requireHttpsInProd && process.env.NODE_ENV === 'production' && !isLocal && parsed.protocol !== 'https:') {
    return fail('Production external integration endpoints must use HTTPS.');
  }

  // Optional DNS resolution check to catch DNS rebinding to private/metadata IPs
  if (!options.skipDnsLookup && !isLocal && !net.isIP(parsed.hostname)) {
    try {
      const records = await dns.lookup(parsed.hostname, { all: true });
      for (const rec of records) {
        if (isPrivateOrReservedIp(rec.address, allowLocalhost)) {
          return fail(`Blocked hostname "${parsed.hostname}" resolving to private IP ${rec.address} (SSRF protection).`);
        }
      }
    } catch {
      // Allow unresolved hostnames during offline/dev tests; HTTP client will fail cleanly if unreachable
    }
  }

  return { ok: true, url: parsed };
}

export const validateOutboundUrl = validateOutboundHttpUrl;

export function computeHmacSha256Hex(secret: string, payload: string): string {
  return crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}

export function verifyHmacSha256Signature(secret: string, payload: string, signatureHeader: string): boolean {
  const cleanSig = (signatureHeader || '').trim().replace(/^sha256=/i, '');
  if (!cleanSig || !secret) return false;
  const expectedHex = computeHmacSha256Hex(secret, payload);
  const a = Buffer.from(cleanSig, 'utf8');
  const b = Buffer.from(expectedHex, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function sanitizePlainText(input: unknown, maxLen = 160): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}
