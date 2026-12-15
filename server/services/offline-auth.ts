import crypto from 'node:crypto';
import { getUnifiedSessionSecret } from '../../src/middleware/auth.ts';

export interface OfflineReplayGrantPayload {
  tenantId: string;
  terminalId: string;
  staffId: string;
  staffRole: string;
  iat: number;
  exp: number;
}

const TOKEN_PREFIX = 'rekoff.';

export function issueOfflineReplayToken(input: {
  tenantId: string;
  terminalId: string;
  staffId: string;
  staffRole: string;
  ttlSeconds?: number;
}): { token: string; expiresAt: string; payload: OfflineReplayGrantPayload } {
  const nowSec = Math.floor(Date.now() / 1000);
  const ttl = Math.max(300, Math.min(24 * 3600, input.ttlSeconds ?? 8 * 3600));
  const payload: OfflineReplayGrantPayload = {
    tenantId: input.tenantId.trim().toLowerCase(),
    terminalId: input.terminalId.trim() || 'terminal',
    staffId: input.staffId.trim(),
    staffRole: input.staffRole.trim().toUpperCase(),
    iat: nowSec,
    exp: nowSec + ttl,
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getUnifiedSessionSecret())
    .update(`offline_replay:${body}`)
    .digest('base64url');
  return {
    token: `${TOKEN_PREFIX}${body}.${sig}`,
    expiresAt: new Date(payload.exp * 1000).toISOString(),
    payload,
  };
}

export function verifyOfflineReplayToken(
  token: string | undefined,
  expectedTenantId: string
): { ok: true; payload: OfflineReplayGrantPayload } | { ok: false; error: string } {
  if (!token || typeof token !== 'string' || !token.startsWith(TOKEN_PREFIX)) {
    return { ok: false, error: 'MISSING_OR_MALFORMED_OFFLINE_TOKEN' };
  }
  const rest = token.slice(TOKEN_PREFIX.length);
  const dotIdx = rest.indexOf('.');
  if (dotIdx <= 0) {
    return { ok: false, error: 'MALFORMED_OFFLINE_TOKEN' };
  }
  const body = rest.slice(0, dotIdx);
  const sig = rest.slice(dotIdx + 1);
  if (!body || !sig) {
    return { ok: false, error: 'MALFORMED_OFFLINE_TOKEN' };
  }
  const expectedSig = crypto
    .createHmac('sha256', getUnifiedSessionSecret())
    .update(`offline_replay:${body}`)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { ok: false, error: 'INVALID_OFFLINE_TOKEN_SIGNATURE' };
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as OfflineReplayGrantPayload;
    if (!parsed || typeof parsed.tenantId !== 'string' || typeof parsed.exp !== 'number') {
      return { ok: false, error: 'INVALID_OFFLINE_TOKEN_PAYLOAD' };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (parsed.exp < nowSec) {
      return { ok: false, error: 'EXPIRED_OFFLINE_TOKEN' };
    }
    if (parsed.tenantId.trim().toLowerCase() !== expectedTenantId.trim().toLowerCase()) {
      return { ok: false, error: 'TENANT_MISMATCH_OFFLINE_TOKEN' };
    }
    return { ok: true, payload: parsed };
  } catch {
    return { ok: false, error: 'INVALID_OFFLINE_TOKEN_JSON' };
  }
}
