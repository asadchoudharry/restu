import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';

export interface RequestLogMeta {
  requestId: string;
  method: string;
  path: string;
  statusCode?: number;
  durationMs?: number;
  tenantId?: string;
  userId?: string;
  role?: string;
  error?: string;
}

const SENSITIVE_KEY_PATTERN =
  /pass(word|phrase)?|pin(hash)?|secret|token|authorization|cookie|api[-_]?key|private[-_]?key|database[-_]?url|connection[-_]?string|cvv|card[-_]?number|webhook[-_]?secret|client[-_]?secret|encryption[-_]?key/i;

const PII_KEY_PATTERN = /^(email|phone|mobile|customerPhone|recipientPhone|ipAddress)$/i;

function sanitizeStringValue(val: string): string {
  let out = val;
  // Redact credentials embedded in PostgreSQL / HTTP URLs (e.g. postgres://user:pass@host)
  out = out.replace(/([a-z][a-z0-9+.-]*:\/\/[^:\s/]+:)([^@\s/]+)(@)/gi, '$1[REDACTED]$3');
  // Redact Bearer / JWT / Rektrs session tokens embedded in free-form strings
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, 'Bearer [REDACTED]');
  out = out.replace(/\brek\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, 'rek.[REDACTED]');
  out = out.replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, 'jwt.[REDACTED]');
  return out;
}

function maskPiiValue(key: string, val: string): string {
  const trimmed = val.trim();
  if (!trimmed) return '';
  if (/email/i.test(key) && trimmed.includes('@')) {
    const [local, domain] = trimmed.split('@');
    const prefix = local.slice(0, 2);
    return `${prefix}***@${domain}`;
  }
  if (/phone|mobile/i.test(key) && trimmed.length >= 6) {
    return `${trimmed.slice(0, 3)}****${trimmed.slice(-2)}`;
  }
  return trimmed;
}

/**
 * Deeply redacts secrets, credentials, session tokens, and sensitive PII fields
 * before structured JSON log emission.
 */
export function redactLogData(input: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (depth > 8) return '[TRUNCATED]';
  if (input === null || input === undefined) return input;
  if (typeof input === 'string') return sanitizeStringValue(input);
  if (typeof input === 'number' || typeof input === 'boolean') return input;
  if (input instanceof Error) {
    return {
      name: input.name,
      message: sanitizeStringValue(input.message),
    };
  }
  if (Array.isArray(input)) {
    return input.slice(0, 50).map((item) => redactLogData(item, depth + 1, seen));
  }
  if (typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    if (seen.has(obj)) return '[CIRCULAR]';
    seen.add(obj);
    const sanitized: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(obj)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        sanitized[key] = '[REDACTED]';
      } else if (PII_KEY_PATTERN.test(key) && typeof val === 'string') {
        sanitized[key] = maskPiiValue(key, val);
      } else {
        sanitized[key] = redactLogData(val, depth + 1, seen);
      }
    }
    return sanitized;
  }
  return String(input);
}

export function logJson(
  level: 'INFO' | 'WARN' | 'ERROR',
  event: string,
  meta: Record<string, unknown> = {}
): void {
  const safeMeta = redactLogData(meta) as Record<string, unknown>;
  const payload = {
    ts: new Date().toISOString(),
    level,
    event,
    ...safeMeta,
  };
  const line = JSON.stringify(payload);
  if (level === 'ERROR') {
    console.error(line);
  } else if (level === 'WARN') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export function requestCorrelationMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incomingId = typeof req.headers['x-request-id'] === 'string' ? req.headers['x-request-id'].trim() : '';
  const requestId =
    incomingId && /^[a-zA-Z0-9_-]{6,64}$/.test(incomingId)
      ? incomingId
      : `req_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;

  (req as Request & { requestId?: string }).requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const startedAt = Date.now();
  res.on('finish', () => {
    if (!req.path.startsWith('/api/')) return;
    // Avoid noisy SSE stream logs on normal idle disconnects
    if (req.path === '/api/v1/events/stream') return;
    const durationMs = Date.now() - startedAt;
    const authed = req as Request & {
      activeTenantId?: string;
      sessionUser?: { id: string; role: string };
    };
    const level: 'INFO' | 'WARN' | 'ERROR' =
      res.statusCode >= 500 ? 'ERROR' : res.statusCode >= 400 ? 'WARN' : 'INFO';
    logJson(level, 'http_request', {
      requestId,
      method: req.method,
      path: req.path,
      statusCode: res.statusCode,
      durationMs,
      tenantId: authed.activeTenantId,
      userId: authed.sessionUser?.id,
      role: authed.sessionUser?.role,
    });
  });

  next();
}
