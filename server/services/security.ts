import crypto from 'crypto';
import dns from 'dns/promises';
import net from 'net';
import type { NextFunction, Request, Response } from 'express';

/**
 * Security headers compatible with embedded preview iframes (no X-Frame-Options DENY).
 */
export function securityHeadersMiddleware(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=(self), usb=(self), serial=(self)');
  res.setHeader('X-XSS-Protection', '0');
  next();
}

/**
 * Sliding-window in-memory rate limiter for auth and privileged PIN override endpoints.
 */
interface RateBucket {
  timestamps: number[];
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  keyFn?: (req: Request) => string;
  errorMessage?: string;
}) {
  const buckets = new Map<string, RateBucket>();

  // Periodic pruning so long-running processes never leak memory
  const pruneTimer = setInterval(() => {
    const cutoff = Date.now() - options.windowMs;
    for (const [key, bucket] of buckets.entries()) {
      bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
      if (bucket.timestamps.length === 0) buckets.delete(key);
    }
  }, Math.max(30_000, options.windowMs));
  pruneTimer.unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown')
      .split(',')[0]
      .trim();
    const key = options.keyFn ? options.keyFn(req) : `${ip}:${req.path}`;
    const bucket = buckets.get(key) || { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);

    if (bucket.timestamps.length >= options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.timestamps[0] + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'RATE_LIMITED',
        retryAfterSec,
        message: options.errorMessage || 'Too many attempts. Please wait a moment and try again.',
      });
      return;
    }

    bucket.timestamps.push(now);
    buckets.set(key, bucket);
    next();
  };
}

/**
 * CSRF protection for cookie-authenticated state-changing API calls.
 * Allows Bearer-token calls, inbound signed webhooks, and same-origin / custom-header SPA requests.
 */
export function csrfOriginGuard(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }
  // Inbound third-party webhooks are authenticated via HMAC signature rather than browser cookies
  if (req.path.startsWith('/webhooks/')) {
    next();
    return;
  }
  // Requests with Authorization Bearer or explicit SPA client header are immune to naive cross-site form CSRF
  if (req.headers.authorization?.startsWith('Bearer ') || req.headers['x-rektrs-client-id'] || req.headers['x-requested-with']) {
    next();
    return;
  }
  // If no session cookie is sent, no ambient cookie credentials can be abused
  const cookieHeader = req.headers.cookie || '';
  const hasSessionCookie =
    cookieHeader.includes('rektrs_session=') ||
    cookieHeader.includes('zillbill_session=') ||
    cookieHeader.includes('zillbill_staff=');
  if (!hasSessionCookie) {
    next();
    return;
  }

  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (!origin || !host) {
    next();
    return;
  }
  try {
    const originHost = new URL(origin).host;
    const expectedHost = String(host).split(',')[0].trim();
    if (originHost !== expectedHost) {
      res.status(403).json({
        error: 'CSRF_ORIGIN_MISMATCH',
        message: 'Cross-origin state-changing request rejected.',
      });
      return;
    }
  } catch {
    res.status(403).json({
      error: 'CSRF_INVALID_ORIGIN',
      message: 'Malformed Origin header.',
    });
    return;
  }
  next();
}

/**
 * Checks whether an IPv4 or IPv6 address belongs to loopback, link-local, metadata, or private ranges.
 */
export function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase();
  if (!clean) return true;

  if (clean === '::1' || clean === '::' || clean.startsWith('fe80:') || clean.startsWith('fc') || clean.startsWith('fd')) {
    return true;
  }

  const mappedV4 = clean.startsWith('::ffff:') ? clean.slice(7) : clean;
  if (net.isIPv4(mappedV4)) {
    const parts = mappedV4.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 cloud metadata / link-local
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // Multicast / reserved
    return false;
  }

  return false;
}

/**
 * Validates outbound HTTP/HTTPS integration URLs and blocks private, loopback, or cloud metadata hosts.
 */
export async function validateOutboundHttpUrl(
  rawUrl: string,
  options?: { allowLocalhost?: boolean }
): Promise<{ ok: true; url: URL } | { ok: false; reason: string }> {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, reason: 'Destination URL is required.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Invalid URL format. Include https:// or http://.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, reason: 'Only https:// and http:// destination URLs are permitted.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'Credentials embedded inside URLs are not permitted.' };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) {
    return { ok: false, reason: 'Destination hostname is missing.' };
  }

  if (!options?.allowLocalhost) {
    if (
      hostname === 'localhost' ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal') ||
      hostname === 'metadata.google.internal'
    ) {
      return { ok: false, reason: 'Internal or loopback hostnames are blocked for outbound webhooks.' };
    }

    if (net.isIP(hostname) && isPrivateOrReservedIp(hostname)) {
      return { ok: false, reason: 'Private, loopback, or metadata IP addresses are blocked.' };
    }

    if (!net.isIP(hostname)) {
      try {
        const resolved = await dns.lookup(hostname, { all: true });
        if (resolved.length === 0) {
          return { ok: false, reason: 'Destination hostname did not resolve.' };
        }
        for (const entry of resolved) {
          if (isPrivateOrReservedIp(entry.address)) {
            return { ok: false, reason: 'Destination hostname resolves to a restricted internal network address.' };
          }
        }
      } catch {
        // Allow unresolved URL to fail cleanly on actual fetch if DNS is momentarily unavailable,
        // unless it matched a blocked literal above.
      }
    }
  }

  return { ok: true, url: parsed };
}

/**
 * Constant-time HMAC-SHA256 verification for inbound payment/messaging webhooks.
 */
export function computeHmacSha256Hex(secret: string, payload: string | Buffer): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

export function verifyHmacSha256Signature(
  secret: string,
  payload: string | Buffer,
  providedSignature: string
): boolean {
  if (!secret || !providedSignature) return false;
  const normalized = providedSignature.trim().replace(/^sha256=/i, '');
  const expected = computeHmacSha256Hex(secret, payload);
  const a = Buffer.from(normalized, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
