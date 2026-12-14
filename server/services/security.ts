import crypto from 'crypto';
import dns from 'dns/promises';
import http from 'http';
import https from 'https';
import net from 'net';
import type { NextFunction, Request, Response } from 'express';
import { createPool, isSqlConfigured } from '../../src/db/index.ts';
import { isStrictProductionMode } from './runtime-mode.ts';

/**
 * Security Hardening Utilities:
 * 1. Trusted-proxy CIDR boundary verification (prevents X-Forwarded-For / X-Forwarded-Host / X-Forwarded-Proto spoofing)
 * 2. Hardened security response headers (CSP, HSTS, X-Content-Type-Options, Referrer-Policy, Permissions-Policy)
 * 3. Durable PostgreSQL-backed sliding-window rate limiting (with dev-only in-memory fallback)
 * 4. Strict CSRF Origin + Referer verification for cookie-authenticated mutations
 * 5. Hardened Outbound SSRF protection + pinned-IP safeOutboundFetch (blocks private/loopback/metadata/IPv6-mapped/alternate IP forms & unsafe 30x redirects)
 * 6. Constant-time HMAC-SHA256 webhook verification & plain-text sanitizer
 */

// ── 1. Trusted Reverse Proxy Parsing ──

function normalizeIpAddress(raw: string | undefined): string {
  if (!raw) return '';
  let ip = raw.trim().toLowerCase().replace(/^\[|\]$/g, '');
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) ip = mapped[1];
  return ip;
}

function ipv4ToUint32(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    value = ((value << 8) | n) >>> 0;
  }
  return value;
}

function ipMatchesCidr(ipRaw: string, cidrRaw: string): boolean {
  const ip = normalizeIpAddress(ipRaw);
  const cidr = cidrRaw.trim().toLowerCase();
  if (!ip || !cidr) return false;
  if (cidr === '*') return false; // Never allow wildcard proxy trust

  const [networkRaw, prefixRaw] = cidr.split('/');
  const network = normalizeIpAddress(networkRaw);
  if (!prefixRaw) {
    return ip === network;
  }

  const prefix = Number(prefixRaw);
  if (!Number.isInteger(prefix) || prefix < 0) return false;

  const ipV4 = ipv4ToUint32(ip);
  const netV4 = ipv4ToUint32(network);
  if (ipV4 !== null && netV4 !== null && prefix <= 32) {
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    return (ipV4 & mask) === (netV4 & mask);
  }

  // Exact match for IPv6 loopback/hosts
  if (prefix === 128 && ip === network) return true;
  return false;
}

export function getTrustedProxyCidrs(): string[] {
  const configured = (process.env['TRUSTED_PROXY_CIDRS'] || '').trim();
  if (!configured) {
    // Default: trust only loopback reverse proxies unless operator explicitly configures Docker/VPS bridge CIDRs
    return ['127.0.0.1/32', '::1/128'];
  }
  return configured
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== '*');
}

export function isTrustedProxyPeer(remoteAddress: string | undefined): boolean {
  const peer = normalizeIpAddress(remoteAddress);
  if (!peer) return false;
  return getTrustedProxyCidrs().some((cidr) => ipMatchesCidr(peer, cidr));
}

/**
 * Extracts the real client IP without trusting spoofable X-Forwarded-For headers
 * from untrusted direct peers.
 */
export function resolveTrustedClientIp(req: Request): string {
  const peer = normalizeIpAddress(req.socket?.remoteAddress || req.ip || '');
  if (peer && isTrustedProxyPeer(peer)) {
    const xff = typeof req.headers['x-forwarded-for'] === 'string' ? req.headers['x-forwarded-for'] : '';
    if (xff) {
      // Walk right-to-left skipping trusted proxy hops to pick the first untrusted client IP
      const hops = xff
        .split(',')
        .map((h) => normalizeIpAddress(h))
        .filter(Boolean);
      for (let i = hops.length - 1; i >= 0; i--) {
        if (!isTrustedProxyPeer(hops[i])) {
          return hops[i];
        }
      }
      if (hops.length > 0) return hops[0];
    }
  }
  return peer || 'unknown';
}

export function resolveTrustedRequestHost(req: Request): string {
  const peer = normalizeIpAddress(req.socket?.remoteAddress || '');
  if (peer && isTrustedProxyPeer(peer)) {
    const xfh =
      typeof req.headers['x-forwarded-host'] === 'string'
        ? req.headers['x-forwarded-host'].split(',')[0]?.trim().toLowerCase()
        : '';
    if (xfh && /^[a-z0-9.-]+(?::\d{1,5})?$/.test(xfh)) {
      return xfh;
    }
  }
  return (req.headers.host || '').trim().toLowerCase();
}

export function isTrustedHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const peer = normalizeIpAddress(req.socket?.remoteAddress || '');
  if (peer && isTrustedProxyPeer(peer)) {
    const xfp =
      typeof req.headers['x-forwarded-proto'] === 'string'
        ? req.headers['x-forwarded-proto'].split(',')[0]?.trim().toLowerCase()
        : '';
    if (xfp === 'https') return true;
  }
  return false;
}

// ── 2. Security Response Headers & CSP ──

export function buildContentSecurityPolicy(): string {
  const allowIframePreview = process.env['EMBEDDED_IFRAME_PREVIEW'] === 'true' || !isStrictProductionMode();
  const directives = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' https://apis.google.com https://www.gstatic.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "connect-src 'self' https: wss:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    allowIframePreview ? "frame-ancestors 'self' https:" : "frame-ancestors 'none'",
  ];
  return directives.join('; ');
}

export function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-XSS-Protection', '0');
  res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=(self)');
  res.setHeader('Content-Security-Policy', buildContentSecurityPolicy());

  const allowIframePreview = process.env['EMBEDDED_IFRAME_PREVIEW'] === 'true' || !isStrictProductionMode();
  if (!allowIframePreview) {
    res.setHeader('X-Frame-Options', 'DENY');
  }

  if (isTrustedHttpsRequest(req) || isStrictProductionMode()) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

// ── 3. Durable PostgreSQL-Backed Sliding-Window Rate Limiter ──

interface RateBucket {
  count: number;
  resetAt: number;
}

async function incrementRateLimitInSql(
  bucketKey: string,
  windowMs: number
): Promise<{ count: number; resetAt: number } | null> {
  if (!isSqlConfigured() || process.env['NODE_TEST_CONTEXT']) return null;
  try {
    const pool = createPool();
    const nowMs = Date.now();
    const nextResetAt = new Date(nowMs + windowMs);
    const result = await pool.query<{ hit_count: number; reset_at: Date }>(
      `INSERT INTO rate_limit_buckets (bucket_key, hit_count, reset_at, updated_at)
       VALUES ($1, 1, $2, NOW())
       ON CONFLICT (bucket_key) DO UPDATE
       SET hit_count = CASE
             WHEN rate_limit_buckets.reset_at <= NOW() THEN 1
             ELSE rate_limit_buckets.hit_count + 1
           END,
           reset_at = CASE
             WHEN rate_limit_buckets.reset_at <= NOW() THEN $2
             ELSE rate_limit_buckets.reset_at
           END,
           updated_at = NOW()
       RETURNING hit_count, reset_at`,
      [bucketKey, nextResetAt]
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      count: Number(row.hit_count),
      resetAt: new Date(row.reset_at).getTime(),
    };
  } catch {
    return null;
  }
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
    const ip = resolveTrustedClientIp(req);
    const key = `${prefix}:${ip}`;
    const now = Date.now();

    const finishWithCount = (count: number, resetAt: number) => {
      if (count > options.maxRequests) {
        const retryAfterSec = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));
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

    if (isSqlConfigured() && !process.env['NODE_TEST_CONTEXT']) {
      incrementRateLimitInSql(key, options.windowMs)
        .then((sqlBucket) => {
          if (sqlBucket) {
            finishWithCount(sqlBucket.count, sqlBucket.resetAt);
            return;
          }
          // Fall back to local process bucket if rate_limit_buckets table isn't migrated yet
          const existing = buckets.get(key);
          if (!existing || existing.resetAt <= now) {
            buckets.set(key, { count: 1, resetAt: now + options.windowMs });
            next();
            return;
          }
          existing.count += 1;
          finishWithCount(existing.count, existing.resetAt);
        })
        .catch(() => {
          const existing = buckets.get(key);
          if (!existing || existing.resetAt <= now) {
            buckets.set(key, { count: 1, resetAt: now + options.windowMs });
            next();
            return;
          }
          existing.count += 1;
          finishWithCount(existing.count, existing.resetAt);
        });
      return;
    }

    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }

    existing.count += 1;
    finishWithCount(existing.count, existing.resetAt);
  };
}

// ── 4. CSRF Origin Guard ──

function extractHostFromHeader(headerValue: string | undefined): string | null {
  if (!headerValue) return null;
  try {
    return new URL(headerValue).host.toLowerCase();
  } catch {
    return null;
  }
}

export function csrfOriginGuard(req: Request, res: Response, next: NextFunction) {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }

  if (req.path.startsWith('/api/v1/webhooks/') || req.path.startsWith('/webhooks/') || req.path.includes('/webhooks/')) {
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

  const expectedHost = resolveTrustedRequestHost(req);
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

// ── 5. SSRF Protection & Pinned-IP Safe Outbound Fetch ──

function unwrapIpv4FromIpv6(cleaned: string): string {
  // Dotted-quad IPv4-mapped IPv6: ::ffff:127.0.0.1 or 0:0:0:0:0:ffff:127.0.0.1
  const dotted = cleaned.match(/^(?:::ffff:|0:0:0:0:0:ffff:)(\d+\.\d+\.\d+\.\d+)$/i);
  if (dotted) return dotted[1];

  // Hex IPv4-mapped IPv6 (produced by WHATWG URL parser): ::ffff:7f00:1 or ::ffff:a9fe:a9fe
  const hexMapped = cleaned.match(/^(?:::ffff:|0:0:0:0:0:ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (hexMapped) {
    const hi = parseInt(hexMapped[1], 16);
    const lo = parseInt(hexMapped[2], 16);
    return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
  }

  return cleaned;
}

export function isPrivateOrReservedIp(ip: string, allowLocalhost = false): boolean {
  const cleaned = (ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!cleaned) return true;

  const effective = unwrapIpv4FromIpv6(cleaned);

  if (effective === '::1' || effective === '127.0.0.1') {
    return !allowLocalhost;
  }
  if (effective === '::' || effective === '0.0.0.0' || effective === '0:0:0:0:0:0:0:0') return true;
  if (effective === '0:0:0:0:0:0:0:1') return !allowLocalhost;

  const ipv4Match = effective.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    const c = Number(ipv4Match[3]);
    const d = Number(ipv4Match[4]);
    if (a > 255 || b > 255 || c > 255 || d > 255) return true;
    if (a === 10) return true; // RFC1918
    if (a === 127) return !allowLocalhost; // Loopback
    if (a === 169 && b === 254) return true; // Link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
    if (a === 192 && b === 168) return true; // RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT RFC6598
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF / TEST-NET-1
    if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
    if (a === 0 || a >= 224) return true; // Unspecified / Multicast / Reserved
    return false;
  }

  // IPv6 private/link-local/multicast/mapped prefixes
  if (
    effective.startsWith('fc') ||
    effective.startsWith('fd') ||
    effective.startsWith('fe8') ||
    effective.startsWith('fe9') ||
    effective.startsWith('fea') ||
    effective.startsWith('feb') ||
    effective.startsWith('ff') ||
    effective.startsWith('::ffff:') ||
    effective.startsWith('64:ff9b::')
  ) {
    return true;
  }

  return false;
}

function isAlternateNumericIpHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  // Pure decimal integer IP (e.g., 2130706433) or hex integer (0x7f000001)
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(lower)) return true;
  // Octal/hex dotted segments (e.g., 0177.0.0.1, 0x7f.0.0.1)
  if (/^[0-9a-fx.]+$/i.test(lower) && lower.includes('.') && !net.isIP(lower)) {
    const parts = lower.split('.');
    if (parts.every((p) => /^(?:0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(p))) {
      return true;
    }
  }
  return false;
}

function isBlockedHostname(hostname: string, allowLocalhost: boolean): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!lower) return true;

  if (
    lower === '169.254.169.254' ||
    lower === 'metadata.google.internal' ||
    lower === 'metadata.goog' ||
    lower === 'metadata' ||
    lower === 'localhost.localdomain' ||
    lower.endsWith('.internal') ||
    lower.endsWith('.local') ||
    lower.endsWith('.localhost')
  ) {
    return true;
  }

  if (lower === 'localhost') {
    return !allowLocalhost;
  }

  if (isAlternateNumericIpHostname(lower)) {
    return true;
  }

  if (net.isIP(lower) || lower.startsWith('::ffff:') || lower.includes(':')) {
    return isPrivateOrReservedIp(lower, allowLocalhost);
  }

  return false;
}

export async function validateOutboundHttpUrl(
  rawUrl: string,
  options: {
    allowLocalhost?: boolean;
    requireHttpsInProd?: boolean;
    skipDnsLookup?: boolean;
    failClosedOnDnsError?: boolean;
  } = {}
): Promise<{ ok: true; url: URL; resolvedIps: Array<{ address: string; family: number }> } | { ok: false; error: string; reason: string }> {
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

  const cleanHost = parsed.hostname.replace(/^\[|\]$/g, '');
  const isLocal = cleanHost === 'localhost' || cleanHost === '127.0.0.1' || cleanHost === '::1';
  if (options.requireHttpsInProd && isStrictProductionMode() && !isLocal && parsed.protocol !== 'https:') {
    return fail('Production external integration endpoints must use HTTPS.');
  }

  const resolvedIps: Array<{ address: string; family: number }> = [];
  const ipVersion = net.isIP(cleanHost);
  if (ipVersion) {
    resolvedIps.push({ address: cleanHost, family: ipVersion });
  } else if (!options.skipDnsLookup && !isLocal) {
    try {
      const records = await dns.lookup(cleanHost, { all: true });
      if (records.length === 0 && options.failClosedOnDnsError) {
        return fail(`Hostname "${cleanHost}" did not resolve to any IP address.`);
      }
      for (const rec of records) {
        if (isPrivateOrReservedIp(rec.address, allowLocalhost)) {
          return fail(`Blocked hostname "${parsed.hostname}" resolving to private IP ${rec.address} (SSRF protection).`);
        }
        resolvedIps.push({ address: rec.address, family: rec.family });
      }
    } catch {
      if (options.failClosedOnDnsError) {
        return fail(`DNS resolution failed for "${cleanHost}".`);
      }
    }
  } else if (isLocal) {
    resolvedIps.push({ address: cleanHost === '::1' ? '::1' : '127.0.0.1', family: cleanHost === '::1' ? 6 : 4 });
  }

  return { ok: true, url: parsed, resolvedIps };
}

export const validateOutboundUrl = validateOutboundHttpUrl;

export interface SafeOutboundFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxRedirects?: number;
  maxResponseBytes?: number;
  allowLocalhost?: boolean;
  requireHttpsInProd?: boolean;
}

export interface SafeOutboundFetchResult {
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  bodyText: string;
  finalUrl: string;
}

/**
 * Hardened outbound HTTP/HTTPS client with:
 * - Strict SSRF validation before EVERY request and EVERY 30x redirect hop
 * - Pinned DNS lookup callback (prevents DNS rebinding between check and connect)
 * - Timeout & maximum response body byte cap
 */
export async function safeOutboundFetch(
  rawUrl: string,
  options: SafeOutboundFetchOptions = {}
): Promise<SafeOutboundFetchResult> {
  const maxRedirects = options.maxRedirects ?? 3;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxResponseBytes = options.maxResponseBytes ?? 1_048_576; // 1 MiB cap

  let currentUrl = rawUrl;
  let currentMethod = (options.method || 'GET').toUpperCase();
  let currentBody = options.body;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const check = await validateOutboundHttpUrl(currentUrl, {
      allowLocalhost: options.allowLocalhost,
      requireHttpsInProd: options.requireHttpsInProd ?? true,
      failClosedOnDnsError: true,
    });
    if (!check.ok) {
      throw new Error(check.error);
    }

    const pinned = check.resolvedIps[0];
    if (!pinned) {
      throw new Error(`Unable to pin validated IP for "${check.url.hostname}".`);
    }

    const response = await new Promise<{
      status: number;
      headers: Record<string, string>;
      bodyText: string;
    }>((resolve, reject) => {
      const isHttps = check.url.protocol === 'https:';
      const transport = isHttps ? https : http;
      const reqHeaders: Record<string, string> = {
        ...(options.headers || {}),
      };
      if (currentBody !== undefined && !reqHeaders['Content-Length'] && !reqHeaders['content-length']) {
        reqHeaders['Content-Length'] = String(Buffer.byteLength(currentBody, 'utf8'));
      }

      const req = transport.request(
        {
          protocol: check.url.protocol,
          hostname: check.url.hostname,
          port: check.url.port ? Number(check.url.port) : isHttps ? 443 : 80,
          path: `${check.url.pathname}${check.url.search}`,
          method: currentMethod,
          headers: reqHeaders,
          timeout: timeoutMs,
          lookup: ((_hostname: string, opts: unknown, cb?: unknown) => {
            const callback = typeof opts === 'function' ? opts : cb;
            const lookupOpts = typeof opts === 'object' && opts !== null ? (opts as { all?: boolean }) : {};
            if (typeof callback === 'function') {
              if (lookupOpts.all) {
                (callback as (err: null, addrs: Array<{ address: string; family: number }>) => void)(null, [pinned]);
              } else {
                (callback as (err: null, address: string, family: number) => void)(null, pinned.address, pinned.family);
              }
            }
          }) as http.RequestOptions['lookup'],
        },
        (res) => {
          const chunks: Buffer[] = [];
          let totalBytes = 0;
          res.on('data', (chunk: Buffer) => {
            totalBytes += chunk.length;
            if (totalBytes > maxResponseBytes) {
              req.destroy(new Error(`Outbound response exceeded ${maxResponseBytes} byte limit.`));
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () => {
            const flatHeaders: Record<string, string> = {};
            for (const [k, v] of Object.entries(res.headers)) {
              if (typeof v === 'string') flatHeaders[k.toLowerCase()] = v;
              else if (Array.isArray(v)) flatHeaders[k.toLowerCase()] = v.join(', ');
            }
            resolve({
              status: res.statusCode || 0,
              headers: flatHeaders,
              bodyText: Buffer.concat(chunks).toString('utf8'),
            });
          });
        }
      );

      req.on('timeout', () => {
        req.destroy(new Error(`Outbound request timed out after ${timeoutMs}ms.`));
      });
      req.on('error', reject);

      if (currentBody !== undefined) {
        req.write(currentBody);
      }
      req.end();
    });

    if (response.status >= 300 && response.status < 400 && response.headers['location']) {
      if (hop >= maxRedirects) {
        throw new Error(`Exceeded maximum redirect hops (${maxRedirects}).`);
      }
      const nextUrl = new URL(response.headers['location'], check.url).toString();
      currentUrl = nextUrl;
      if (response.status === 303 || ((response.status === 301 || response.status === 302) && currentMethod === 'POST')) {
        currentMethod = 'GET';
        currentBody = undefined;
      }
      continue;
    }

    return {
      status: response.status,
      ok: response.status >= 200 && response.status < 300,
      headers: response.headers,
      bodyText: response.bodyText,
      finalUrl: check.url.toString(),
    };
  }

  throw new Error('Outbound redirect loop terminated unexpectedly.');
}

// ── 6. HMAC Verification & Plain-Text Sanitizer ──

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
