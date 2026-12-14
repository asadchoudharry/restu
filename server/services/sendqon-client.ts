import crypto from 'crypto';
import { safeOutboundFetch, validateOutboundHttpUrl } from './security.ts';

export const SENDQON_DEFAULT_BASE_URL = 'https://sendqon.rektrs.com/api/v1';

export type SendqonChannel = 'whatsapp' | 'waba' | 'sms' | 'auto';

export interface SendqonChannelMeta {
  channel: SendqonChannel;
  waAccountId?: number;
  fromPhoneId?: number;
  senderId?: number;
}

export interface SendqonSecretPayload {
  apiKey: string;
  webhookSecret?: string;
}

export interface SendqonConnectionTestResult {
  ok: boolean;
  httpStatus: number | null;
  latencyMs: number;
  message: string;
  errorCode?: string;
  account?: {
    profileName?: string;
    profileEmail?: string;
    workspaceName?: string;
    workspaceHost?: string;
    planName?: string;
    creditsBalance?: number | null;
    tokenName?: string;
    tokenAbilities?: string[];
    tokenExpiresAt?: string | null;
  };
  availableChannels?: string[];
  whatsappAccounts?: Array<{
    id: number;
    phone?: string | null;
    name?: string | null;
    status?: string | null;
  }>;
}

export interface SendqonDispatchResult {
  delivered: boolean;
  status: 'SENT' | 'UNCONFIGURED' | 'FAILED';
  httpStatus?: number;
  externalRef?: string;
  providerStatus?: string;
  channel: SendqonChannel;
  errorCode?: string;
  message: string;
}

/**
 * Normalizes any Sendqon URL (e.g. https://sendqon.rektrs.com or https://sendqon.rektrs.com/api)
 * to the canonical API v1 base URL (https://sendqon.rektrs.com/api/v1).
 */
export function normalizeSendqonBaseUrl(rawUrl?: string): string {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return SENDQON_DEFAULT_BASE_URL;
  if (/\/api\/v1$/i.test(trimmed)) return trimmed;
  if (/\/api$/i.test(trimmed)) return `${trimmed}/v1`;
  // If user pasted a full endpoint path like .../api/v1/messages/whatsapp, trim to .../api/v1
  const v1Match = trimmed.match(/^(https?:\/\/[^/]+(?:\/[^?#]*)?\/api\/v1)(?:\/.*)?$/i);
  if (v1Match) return v1Match[1];
  return `${trimmed}/api/v1`;
}

/**
 * Returns true if the configured endpoint URL points to Sendqon (or a Sendqon-compatible API v1 host).
 */
export function isSendqonEndpointUrl(rawUrl?: string): boolean {
  const u = (rawUrl || '').trim().toLowerCase();
  if (!u) return false;
  if (u.includes('graph.facebook.com')) return false;
  return u.includes('sendqon') || /\/api\/v1(\/messages|$)/i.test(u);
}

/**
 * Normalizes Pakistani & international phone numbers to E.164 format required by Sendqon API v1.
 * Examples:
 * - "0300-1234567" -> "+923001234567"
 * - "3001234567" -> "+923001234567"
 * - "923001234567" -> "+923001234567"
 * - "+923001234567" -> "+923001234567"
 * - "+14155550100" -> "+14155550100"
 */
export function normalizeE164Phone(rawPhone: string): string {
  const trimmed = (rawPhone || '').trim();
  if (!trimmed) return '';
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (hasPlus) return `+${digits}`;
  if (digits.startsWith('00') && digits.length > 6) return `+${digits.slice(2)}`;
  if (digits.startsWith('92') && digits.length >= 11 && digits.length <= 13) return `+${digits}`;
  if (digits.startsWith('03') && digits.length === 11) return `+92${digits.slice(1)}`;
  if (digits.startsWith('3') && digits.length === 10) return `+92${digits}`;
  return `+${digits}`;
}

/**
 * Parses Sendqon channel metadata stored in branch_integrations.merchantId.
 * Backwards-compatible with plain strings like "whatsapp", "waba", "sms", or JSON.
 */
export function parseSendqonMerchantMeta(merchantId?: string | null): SendqonChannelMeta {
  const raw = (merchantId || '').trim();
  if (!raw) return { channel: 'whatsapp' };
  const lower = raw.toLowerCase();
  if (lower === 'whatsapp' || lower === 'wa') return { channel: 'whatsapp' };
  if (lower === 'waba') return { channel: 'waba' };
  if (lower === 'sms') return { channel: 'sms' };
  if (lower === 'auto') return { channel: 'auto' };
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as Partial<SendqonChannelMeta>;
      const ch = parsed.channel;
      const validChannel: SendqonChannel =
        ch === 'whatsapp' || ch === 'waba' || ch === 'sms' || ch === 'auto' ? ch : 'whatsapp';
      return {
        channel: validChannel,
        waAccountId: Number.isFinite(Number(parsed.waAccountId)) && Number(parsed.waAccountId) > 0 ? Number(parsed.waAccountId) : undefined,
        fromPhoneId: Number.isFinite(Number(parsed.fromPhoneId)) && Number(parsed.fromPhoneId) > 0 ? Number(parsed.fromPhoneId) : undefined,
        senderId: Number.isFinite(Number(parsed.senderId)) && Number(parsed.senderId) > 0 ? Number(parsed.senderId) : undefined,
      };
    } catch {
      return { channel: 'whatsapp' };
    }
  }
  return { channel: 'whatsapp' };
}

export function serializeSendqonMerchantMeta(meta: SendqonChannelMeta): string {
  const clean: SendqonChannelMeta = {
    channel: meta.channel || 'whatsapp',
    ...(meta.waAccountId ? { waAccountId: Number(meta.waAccountId) } : {}),
    ...(meta.fromPhoneId ? { fromPhoneId: Number(meta.fromPhoneId) } : {}),
    ...(meta.senderId ? { senderId: Number(meta.senderId) } : {}),
  };
  return JSON.stringify(clean);
}

/**
 * Parses decrypted BYOC secret string for Sendqon.
 * Supports either a raw Bearer API key string OR a JSON envelope { apiKey, webhookSecret }.
 */
export function parseSendqonSecret(decrypted: string | null): SendqonSecretPayload | null {
  if (!decrypted || !decrypted.trim()) return null;
  const trimmed = decrypted.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { apiKey?: string; webhookSecret?: string };
      if (typeof parsed.apiKey === 'string' && parsed.apiKey.trim()) {
        return {
          apiKey: parsed.apiKey.trim(),
          webhookSecret: typeof parsed.webhookSecret === 'string' && parsed.webhookSecret.trim() ? parsed.webhookSecret.trim() : undefined,
        };
      }
    } catch {
      // Fall through to raw token
    }
  }
  return { apiKey: trimmed };
}

export function serializeSendqonSecret(payload: SendqonSecretPayload): string {
  if (!payload.webhookSecret) return payload.apiKey.trim();
  return JSON.stringify({
    apiKey: payload.apiKey.trim(),
    webhookSecret: payload.webhookSecret.trim(),
  });
}

function parseSendqonErrorEnvelope(rawText: string, httpStatus: number): { code?: string; message: string } {
  try {
    const parsed = JSON.parse(rawText) as {
      error?: { code?: string; message?: string; details?: Record<string, unknown> };
      message?: string;
    };
    const code = parsed.error?.code;
    const msg = parsed.error?.message || parsed.message;
    if (msg) {
      return {
        code,
        message: code ? `Sendqon (${code}): ${msg}` : `Sendqon (HTTP ${httpStatus}): ${msg}`,
      };
    }
  } catch {
    // non-JSON response
  }
  return {
    message: `Sendqon API returned HTTP ${httpStatus}.`,
  };
}

/**
 * Tests live connectivity and Bearer API key validity against Sendqon API v1:
 * - GET /api/v1/me (account, workspace, plan, credits, token abilities)
 * - GET /api/v1/channels/available (active channels)
 * - GET /api/v1/whatsapp/accounts (linked WhatsApp accounts for wa_account_id selection)
 */
export async function testSendqonConnection(params: {
  baseUrl?: string;
  apiKey: string;
}): Promise<SendqonConnectionTestResult> {
  const apiKey = (params.apiKey || '').trim();
  if (!apiKey) {
    return {
      ok: false,
      httpStatus: null,
      latencyMs: 0,
      message: 'Sendqon API Key is missing. Paste your Bearer API key from sendqon.rektrs.com.',
    };
  }

  const baseUrl = normalizeSendqonBaseUrl(params.baseUrl);
  const urlCheck = await validateOutboundHttpUrl(`${baseUrl}/me`, { requireHttpsInProd: true });
  if (!urlCheck.ok) {
    return {
      ok: false,
      httpStatus: null,
      latencyMs: 0,
      message: `Blocked Sendqon URL: ${urlCheck.reason}`,
    };
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    Accept: 'application/json',
    'User-Agent': 'ZillBill-Rektrs-Sendqon/1.0',
  };

  const startedAt = Date.now();
  try {
    const meResp = await safeOutboundFetch(`${baseUrl}/me`, {
      method: 'GET',
      headers,
      timeoutMs: 8000,
      requireHttpsInProd: true,
    });
    const latencyMs = Date.now() - startedAt;

    if (!meResp.ok) {
      const errInfo = parseSendqonErrorEnvelope(meResp.bodyText, meResp.status);
      return {
        ok: false,
        httpStatus: meResp.status,
        latencyMs,
        errorCode: errInfo.code,
        message: errInfo.message,
      };
    }

    let meData: Record<string, any> = {};
    try {
      const parsed = JSON.parse(meResp.bodyText);
      meData = parsed?.data || parsed || {};
    } catch {
      meData = {};
    }

    const account = {
      profileName: meData.profile?.name,
      profileEmail: meData.profile?.email,
      workspaceName: meData.workspace?.name,
      workspaceHost: meData.workspace?.host,
      planName: meData.plan?.name,
      creditsBalance: typeof meData.credits?.balance === 'number' ? meData.credits.balance : null,
      tokenName: meData.token?.name,
      tokenAbilities: Array.isArray(meData.token?.abilities) ? meData.token.abilities : [],
      tokenExpiresAt: meData.token?.expires_at ?? null,
    };

    // Best-effort channel & WhatsApp account discovery (does not fail the test if token lacks optional scopes)
    let availableChannels: string[] = [];
    try {
      const chResp = await safeOutboundFetch(`${baseUrl}/channels/available`, {
        method: 'GET',
        headers,
        timeoutMs: 5000,
        requireHttpsInProd: true,
      });
      if (chResp.ok) {
        const chParsed = JSON.parse(chResp.bodyText);
        if (chParsed?.data && typeof chParsed.data === 'object') {
          availableChannels = Object.keys(chParsed.data);
        }
      }
    } catch {
      // Optional discovery
    }

    let whatsappAccounts: Array<{ id: number; phone?: string | null; name?: string | null; status?: string | null }> = [];
    try {
      const waResp = await safeOutboundFetch(`${baseUrl}/whatsapp/accounts`, {
        method: 'GET',
        headers,
        timeoutMs: 5000,
        requireHttpsInProd: true,
      });
      if (waResp.ok) {
        const waParsed = JSON.parse(waResp.bodyText);
        const list = Array.isArray(waParsed?.data) ? waParsed.data : [];
        whatsappAccounts = list.map((acc: any) => ({
          id: Number(acc.id),
          phone: acc.phone ?? acc.jid ?? null,
          name: acc.name ?? acc.push_name ?? null,
          status: acc.status ?? null,
        }));
      }
    } catch {
      // Optional discovery
    }

    return {
      ok: true,
      httpStatus: meResp.status,
      latencyMs,
      message: `Connected to Sendqon workspace "${account.workspaceName || 'Active'}" (${account.planName || 'API v1'}) in ${latencyMs}ms.`,
      account,
      availableChannels,
      whatsappAccounts,
    };
  } catch (err) {
    return {
      ok: false,
      httpStatus: null,
      latencyMs: Date.now() - startedAt,
      message: err instanceof Error ? `Sendqon network error: ${err.message}` : 'Sendqon API unreachable.',
    };
  }
}

/**
 * Dispatches a live message through Sendqon API v1:
 * - whatsapp -> POST /api/v1/messages/whatsapp ({ to, type: 'text', body, reference?, wa_account_id? })
 * - waba     -> POST /api/v1/messages/waba     ({ to, type: 'text', body, reference?, from_phone_id? })
 * - sms      -> POST /api/v1/messages/sms      ({ to, body, reference?, sender_id?, delivery_report: true })
 * - auto     -> POST /api/v1/messages          ({ to, body, reference? })
 */
export async function sendSendqonMessage(params: {
  baseUrl?: string;
  apiKey: string;
  channel?: SendqonChannel;
  recipientPhone: string;
  messageBody: string;
  reference?: string;
  waAccountId?: number;
  fromPhoneId?: number;
  senderId?: number;
  mediaUrl?: string;
  idempotencyKey?: string;
}): Promise<SendqonDispatchResult> {
  const channel: SendqonChannel = params.channel || 'whatsapp';
  const apiKey = (params.apiKey || '').trim();
  if (!apiKey) {
    return {
      delivered: false,
      status: 'UNCONFIGURED',
      channel,
      message: 'Sendqon API Key is missing. Configure it in Sendqon API Setup.',
    };
  }

  const toE164 = normalizeE164Phone(params.recipientPhone);
  if (!toE164) {
    return {
      delivered: false,
      status: 'FAILED',
      channel,
      message: 'Invalid recipient phone number for Sendqon E.164 formatting.',
    };
  }

  const baseUrl = normalizeSendqonBaseUrl(params.baseUrl);
  let endpointPath = '/messages/whatsapp';
  let payload: Record<string, unknown>;

  if (channel === 'whatsapp') {
    endpointPath = '/messages/whatsapp';
    payload = params.mediaUrl
      ? {
          to: toE164,
          type: 'media',
          media_url: params.mediaUrl,
          body: params.messageBody,
          ...(params.reference ? { reference: params.reference } : {}),
          ...(params.waAccountId ? { wa_account_id: params.waAccountId } : {}),
        }
      : {
          to: toE164,
          type: 'text',
          body: params.messageBody,
          ...(params.reference ? { reference: params.reference } : {}),
          ...(params.waAccountId ? { wa_account_id: params.waAccountId } : {}),
        };
  } else if (channel === 'waba') {
    endpointPath = '/messages/waba';
    payload = {
      to: toE164,
      type: 'text',
      body: params.messageBody,
      ...(params.reference ? { reference: params.reference } : {}),
      ...(params.fromPhoneId ? { from_phone_id: params.fromPhoneId } : {}),
    };
  } else if (channel === 'sms') {
    endpointPath = '/messages/sms';
    payload = {
      to: toE164,
      body: params.messageBody,
      delivery_report: true,
      ...(params.reference ? { reference: params.reference } : {}),
      ...(params.senderId ? { sender_id: params.senderId } : {}),
    };
  } else {
    endpointPath = '/messages';
    payload = {
      to: toE164,
      body: params.messageBody,
      ...(params.reference ? { reference: params.reference } : {}),
    };
  }

  const fullUrl = `${baseUrl}${endpointPath}`;
  const urlCheck = await validateOutboundHttpUrl(fullUrl, { requireHttpsInProd: true });
  if (!urlCheck.ok) {
    return {
      delivered: false,
      status: 'FAILED',
      channel,
      message: `Blocked Sendqon URL: ${urlCheck.reason}`,
    };
  }

  const idemKey =
    (params.idempotencyKey || `zb-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`).slice(0, 128);

  try {
    const resp = await safeOutboundFetch(fullUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'Idempotency-Key': idemKey,
        'User-Agent': 'ZillBill-Rektrs-Sendqon/1.0',
      },
      body: JSON.stringify(payload),
      timeoutMs: 8000,
      requireHttpsInProd: true,
    });

    if (resp.ok) {
      let data: Record<string, any> = {};
      try {
        const parsed = JSON.parse(resp.bodyText);
        data = parsed?.data || parsed || {};
      } catch {
        data = {};
      }
      const externalRef = data.id !== undefined ? String(data.id) : undefined;
      const providerStatus = typeof data.status === 'string' ? data.status : 'queued';
      return {
        delivered: true,
        status: 'SENT',
        httpStatus: resp.status,
        externalRef,
        providerStatus,
        channel,
        message: `Sendqon accepted ${channel.toUpperCase()} message${externalRef ? ` #${externalRef}` : ''} (${providerStatus}, HTTP ${resp.status}).`,
      };
    }

    const errInfo = parseSendqonErrorEnvelope(resp.bodyText, resp.status);
    return {
      delivered: false,
      status: 'FAILED',
      httpStatus: resp.status,
      channel,
      errorCode: errInfo.code,
      message: errInfo.message,
    };
  } catch (err) {
    return {
      delivered: false,
      status: 'FAILED',
      channel,
      message: err instanceof Error ? `Sendqon network error: ${err.message}` : 'Sendqon HTTP request failed.',
    };
  }
}

/**
 * Verifies Sendqon webhook signature per https://sendqon.rektrs.com/api:
 * - Header: X-Webhook-Signature: "t=<unix_seconds>,v1=<hex_hmac_sha256>"
 *   (or legacy alias X-Gateway-Signature)
 * - Signed payload: `${timestamp}.${rawBody}` with HMAC-SHA256(webhookSecret)
 */
export function verifySendqonWebhookSignature(params: {
  rawBody: string;
  signatureHeader?: string;
  timestampHeader?: string;
  webhookSecret: string;
  toleranceSeconds?: number;
  nowUnixSeconds?: number;
}): { valid: boolean; reason?: string; timestamp?: number } {
  const secret = (params.webhookSecret || '').trim();
  if (!secret) {
    return { valid: false, reason: 'WEBHOOK_SECRET_NOT_CONFIGURED' };
  }
  const sigHeader = (params.signatureHeader || '').trim();
  if (!sigHeader) {
    return { valid: false, reason: 'MISSING_SIGNATURE_HEADER' };
  }

  let parsedTs = (params.timestampHeader || '').trim();
  let providedV1 = '';

  for (const part of sigHeader.split(',')) {
    const [k, v] = part.split('=').map((s) => s.trim());
    if (k === 't' && v) parsedTs = v;
    if (k === 'v1' && v) providedV1 = v;
  }

  // Fallback if raw hex digest was sent directly alongside X-Webhook-Timestamp
  if (!providedV1 && /^[0-9a-f]{64}$/i.test(sigHeader)) {
    providedV1 = sigHeader;
  }

  const tsNum = Number(parsedTs);
  if (!parsedTs || !Number.isFinite(tsNum) || tsNum <= 0) {
    return { valid: false, reason: 'INVALID_TIMESTAMP' };
  }

  const tolerance = params.toleranceSeconds ?? 300;
  const nowSec = params.nowUnixSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsNum) > tolerance) {
    return { valid: false, reason: 'TIMESTAMP_OUT_OF_TOLERANCE', timestamp: tsNum };
  }

  if (!providedV1 || !/^[0-9a-f]+$/i.test(providedV1)) {
    return { valid: false, reason: 'INVALID_SIGNATURE_FORMAT', timestamp: tsNum };
  }

  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(`${parsedTs}.${params.rawBody}`)
    .digest('hex');

  const a = Buffer.from(providedV1.toLowerCase(), 'utf8');
  const b = Buffer.from(expectedHex.toLowerCase(), 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: 'SIGNATURE_MISMATCH', timestamp: tsNum };
  }

  return { valid: true, timestamp: tsNum };
}

/**
 * Extracts normalized event, delivery ID, phone, body, message ID, and error reason
 * from Sendqon's official webhook envelope { id, event, payload: {...}, sent_at }
 * while remaining backwards-compatible with flat test payloads.
 */
export function parseSendqonWebhookEnvelope(body: Record<string, any>): {
  deliveryId?: string;
  event: string;
  messageId?: string;
  reference?: string;
  fromPhone: string;
  toPhone: string;
  text: string;
  reason?: string;
  isCanceledOrFailed: boolean;
} {
  const payload = body?.payload && typeof body.payload === 'object' ? body.payload : {};
  const event = String(body?.event || '').trim();
  const deliveryId = body?.id ? String(body.id) : body?.eventId ? String(body.eventId) : undefined;
  const messageId =
    payload.id !== undefined
      ? String(payload.id)
      : payload.provider_message_id
        ? String(payload.provider_message_id)
        : body?.messageId
          ? String(body.messageId)
          : undefined;
  const reference = payload.reference ? String(payload.reference) : body?.reference ? String(body.reference) : undefined;
  const fromPhone = String(payload.from || payload.sender || body?.from || body?.phone || '').trim();
  const toPhone = String(payload.to || body?.to || body?.phone || '').trim();
  const text = String(payload.body || body?.text || body?.message || '').trim();
  const reason = payload.error_reason
    ? String(payload.error_reason)
    : body?.reason
      ? String(body.reason)
      : undefined;

  const lowerEvent = event.toLowerCase();
  const isCanceledOrFailed =
    lowerEvent.endsWith('.canceled') ||
    lowerEvent.endsWith('.cancelled') ||
    lowerEvent.endsWith('.failed');

  return {
    deliveryId,
    event,
    messageId,
    reference,
    fromPhone,
    toPhone,
    text,
    reason,
    isCanceledOrFailed,
  };
}
