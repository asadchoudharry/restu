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

export function logJson(
  level: 'INFO' | 'WARN' | 'ERROR',
  event: string,
  meta: Record<string, unknown> = {}
): void {
  const payload = {
    ts: new Date().toISOString(),
    level,
    event,
    ...meta,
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
      path: req.originalUrl || req.path,
      statusCode: res.statusCode,
      durationMs,
      tenantId: authed.activeTenantId,
      userId: authed.sessionUser?.id,
      role: authed.sessionUser?.role,
    });
  });

  next();
}
