/**
 * Windows Print Agent — Authenticated Local LAN Intake Server
 * Publisher: Rektrs (Private) Limited
 *
 * Allows waiter mobile devices on the SAME restaurant Wi-Fi router to keep
 * sending KOTs directly to the Cashier PC's assigned kitchen printer
 * even when the internet connection is completely down.
 *
 * Security guarantees:
 * - Binds ONLY to a private RFC1918 LAN IPv4 address (or 127.0.0.1 for tests).
 *   Refuses 0.0.0.0 or public WAN addresses.
 * - Every POST /local/print/jobs requires:
 *   1. Valid HMAC-SHA256 signature (X-ZillBill-Signature) over timestamp + nonce + rawBody
 *   2. Fresh timestamp within ±120 seconds (X-ZillBill-Timestamp)
 *   3. Unique nonce (X-ZillBill-Nonce) rejected on replay
 *   4. Matching tenantId & branchId
 *   5. Matching payloadHash (SHA-256 of decoded ESC/POS bytes)
 * - Jobs print on the owner-assigned slot first; with Printer Fallback
 *   ON (default) another available printer takes over when that slot's
 *   printer is off/not found. No hard transport lock.
 * - Deduplicates via shared DurableDiskQueue so cloud reconnect never double-prints.
 * - Host-header allowlist (DNS-rebinding defence), per-device rate
 *   limits (general + failed-auth), per-route body size caps and
 *   schema bounds, and generic 500s (internal detail stays in the log).
 * - Unauthenticated surface reveals no identity: /local/health answers
 *   only { ok: true } without auth, and the /app shell holds no data.
 * - Edge auth is least-privilege: the shared waiter device token may
 *   order/pay/read, but menu-snapshot writes need an elevated
 *   credential (raw LAN secret / agent token) or loopback.
 */

import crypto from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import https from 'node:https';
import {
  type AgentDocumentType,
  isPrivateIpv4Address,
} from './routing-policy.js';
import { DurableDiskQueue, sha256Hex } from './disk-queue.js';
import { PrinterTransportManager } from './transports.js';
import { deriveEdgeDeviceToken, verifyEdgeDeviceToken, EdgeError, type EdgeHubStore, type EdgeOrderStatus } from './edge-hub.js';
import { LOCAL_APP_ICON_SVG, LOCAL_APP_SW_JS, localAppHtml, localAppManifest } from './local-app.js';

export interface LanServerConfig {
  bindHost: string;
  port: number;
  tenantId: string;
  branchId: string;
  stationId: string;
  agentVersion: string;
  lanSharedSecret: string;
  /** Enrollment agent token; also accepted as Edge Hub device auth. */
  agentToken?: string;
  allowedOrigins?: string[];
  /** Edge Hub local order store; /edge/* routes need it. */
  edgeHub?: EdgeHubStore | null;
  /** Called after an Edge order intake so queued KOTs print immediately. */
  onEdgeOrder?: () => void;
  /**
   * One screen, Online/Local: cloud reachability state from the
   * agent heartbeat, so the local screen badge shows Online when
   * internet/cloud answers and Local when it does not. Null =
   * not checked yet (badge must not claim Online).
   */
  cloudStatus?: () => { connected: boolean | null; heartbeatAgeSec: number | null };
  /** Stable local name (mDNS), e.g. sarayenawab-pos.local. */
  localName?: string;
  /**
   * Local HTTPS readiness: only when a trusted certificate is
   * provisioned (DNS-01 per station) does the same app also serve
   * HTTPS on tlsPort. No self-signed fallback — browser warnings on
   * waiter phones would be worse than plain LAN HTTP.
   */
  tls?: { cert: string; key: string; port: number } | null;
  /**
   * Per-source-IP rate limits (fixed window). Defaults are generous
   * for a full restaurant of waiter phones polling every 10 s, but
   * stop credential guessing and request floods from one LAN device.
   * Loopback (the Cashier PC itself) is exempt unless disabled.
   */
  rateLimit?: {
    windowMs?: number;
    maxRequests?: number;
    maxAuthFailures?: number;
    exemptLoopback?: boolean;
  };
}

/**
 * CORS for Edge Hub: only ZillBill tenant origins and localhost.
 * Never a wildcard — the LAN hub must not be callable by arbitrary sites.
 */
export function isAllowedEdgeOrigin(origin: string): boolean {
  try {
    const u = new URL(origin);
    if (u.protocol === 'https:' && (u.hostname === 'zillbill.com' || u.hostname.endsWith('.zillbill.com'))) return true;
    if ((u.protocol === 'http:' || u.protocol === 'https:') && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) return true;
    return false;
  } catch {
    return false;
  }
}

export function signLocalLanRequest(params: {
  lanSharedSecret: string;
  timestamp: string;
  nonce: string;
  rawBody: string;
}): string {
  return crypto
    .createHmac('sha256', params.lanSharedSecret)
    .update(`${params.timestamp}.${params.nonce}.${params.rawBody}`)
    .digest('hex');
}

const VALID_DOC_TYPES = new Set<AgentDocumentType>(['BILL', 'PRE_BILL', 'Z_REPORT', 'DOCUMENT', 'KOT']);

/** Body size caps per route family (bytes of JSON on the wire). */
export const LAN_BODY_LIMITS = {
  printJob: 1024 * 1024,
  edgeOrder: 256 * 1024,
  edgePay: 64 * 1024,
  menuSnapshot: 4 * 1024 * 1024,
} as const;

export function isLoopbackAddress(remote: string | undefined | null): boolean {
  const r = String(remote || '').trim().toLowerCase();
  return r === '127.0.0.1' || r === '::1' || r === '::ffff:127.0.0.1' || r.startsWith('127.');
}

/**
 * Host-header allowlist (DNS-rebinding defence): the hub answers only
 * when addressed by its LAN IP, a private IP literal, localhost, or
 * its mDNS name. A public hostname that resolves to the Cashier PC
 * (rebinding) is refused even though the TCP connection is local.
 * A missing Host (HTTP/1.0 tooling) carries no rebinding risk.
 */
export function isAllowedLanHost(
  hostHeader: string | undefined,
  config: { bindHost: string; localName?: string }
): boolean {
  if (!hostHeader) return true;
  let host = hostHeader.trim().toLowerCase();
  if (host.startsWith('[')) {
    const end = host.indexOf(']');
    host = end > 0 ? host.slice(1, end) : host;
  } else {
    host = host.split(':')[0];
  }
  if (!host) return false;
  if (host === 'localhost' || host === '::1') return true;
  if (host === config.bindHost.toLowerCase()) return true;
  if (config.localName && host === config.localName.toLowerCase()) return true;
  if (host === 'zillbill-pos.local') return true;
  return isPrivateIpv4Address(host);
}

export type EdgeAuthLevel = 'none' | 'device' | 'elevated';

/**
 * Edge auth levels. The derived device token is what every waiter
 * phone/Till browser holds: it may read the menu, place orders and
 * take payment, but it must not rewrite the menu/prices. Snapshot
 * writes need an elevated credential (raw LAN secret / agent token,
 * i.e. cloud/Till provisioning) or a loopback request from the
 * Cashier PC itself.
 */
export function classifyEdgeAuth(params: {
  candidates: string[];
  remoteAddress?: string | null;
  lanSharedSecret: string;
  agentToken?: string;
}): EdgeAuthLevel {
  const candidates = params.candidates.map((v) => v.trim()).filter(Boolean);
  if (!candidates.length) return 'none';
  const matches = (secret: string) =>
    !!secret && candidates.some((candidate) => {
      const a = Buffer.from(candidate, 'utf8');
      const b = Buffer.from(secret, 'utf8');
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    });
  if (matches(params.lanSharedSecret) || matches(params.agentToken || '')) return 'elevated';
  if (candidates.some((c) => verifyEdgeDeviceToken(params.lanSharedSecret, c))) {
    return isLoopbackAddress(params.remoteAddress) ? 'elevated' : 'device';
  }
  return 'none';
}

/** Fixed-window per-key counter with bounded memory. */
export class LanRateLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();
  constructor(private readonly windowMs: number) {}
  /** Returns true when this hit is within the limit. */
  hit(key: string, max: number, nowMs = Date.now()): boolean {
    let bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= nowMs) {
      bucket = { count: 0, resetAt: nowMs + this.windowMs };
      this.buckets.set(key, bucket);
      if (this.buckets.size > 10_000) {
        for (const [k, v] of this.buckets) if (v.resetAt <= nowMs) this.buckets.delete(k);
      }
    }
    bucket.count += 1;
    return bucket.count <= max;
  }
  count(key: string, nowMs = Date.now()): number {
    const bucket = this.buckets.get(key);
    return bucket && bucket.resetAt > nowMs ? bucket.count : 0;
  }
}

export class LocalLanIntakeServer {
  private readonly config: LanServerConfig;
  private readonly queue: DurableDiskQueue;
  private readonly transports: PrinterTransportManager;
  private readonly seenNonces = new Map<string, number>();
  private readonly rateLimiter: LanRateLimiter;
  private server: http.Server | null = null;
  private loopbackServer: http.Server | null = null;
  private tlsServer: https.Server | null = null;

  constructor(config: LanServerConfig, queue: DurableDiskQueue, transports: PrinterTransportManager) {
    if (!isPrivateIpv4Address(config.bindHost)) {
      throw new Error(
        `LAN_BIND_FORBIDDEN: Refusing to bind local LAN server to non-private address "${config.bindHost}". Use a private RFC1918 LAN IPv4 address.`
      );
    }
    this.config = config;
    this.queue = queue;
    this.transports = transports;
    this.rateLimiter = new LanRateLimiter(config.rateLimit?.windowMs ?? 60_000);
  }

  private rateLimitExempt(req: IncomingMessage): boolean {
    return (this.config.rateLimit?.exemptLoopback ?? true) &&
      isLoopbackAddress(req.socket.remoteAddress);
  }

  private noteAuthFailure(req: IncomingMessage): void {
    if (this.rateLimitExempt(req)) return;
    this.rateLimiter.hit(`authfail:${req.socket.remoteAddress || 'unknown'}`,
      this.config.rateLimit?.maxAuthFailures ?? 30);
  }

  private authFailuresExceeded(req: IncomingMessage): boolean {
    if (this.rateLimitExempt(req)) return false;
    return this.rateLimiter.count(`authfail:${req.socket.remoteAddress || 'unknown'}`) >=
      (this.config.rateLimit?.maxAuthFailures ?? 30);
  }

  private pruneNonces(nowMs: number): void {
    for (const [nonce, expiresAt] of this.seenNonces.entries()) {
      if (expiresAt <= nowMs) this.seenNonces.delete(nonce);
    }
  }

  private sendJson(
    res: ServerResponse, status: number, body: Record<string, unknown>, origin?: string,
    extraHeaders?: Record<string, string>
  ): void {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      // The local-app link carries the device token in its query; no
      // response from this hub may leak a URL to another origin.
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      ...extraHeaders,
    };
    if (origin && (this.config.allowedOrigins?.includes(origin) || isAllowedEdgeOrigin(origin))) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Vary'] = 'Origin';
    }
    res.writeHead(status, headers);
    res.end(JSON.stringify(body));
  }

  private readBody(req: IncomingMessage, maxBytes = LAN_BODY_LIMITS.printJob): Promise<string> {
    return new Promise((resolve, reject) => {
      const declared = Number(req.headers['content-length'] || 0);
      const chunks: Buffer[] = [];
      let total = 0;
      let settled = false;
      if (Number.isFinite(declared) && declared > maxBytes) {
        // Reject now but drain the upload: destroying the socket here
        // turns the clean 413 into a client-side connection reset.
        settled = true;
        req.on('data', () => { /* discard */ });
        req.resume();
        reject(new Error('PAYLOAD_TOO_LARGE'));
        return;
      }
      req.on('data', (chunk: Buffer) => {
        if (settled) return; // discard the rest of an oversized upload
        total += chunk.length;
        if (total > maxBytes) {
          settled = true;
          chunks.length = 0;
          reject(new Error('PAYLOAD_TOO_LARGE'));
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => { if (!settled) { settled = true; resolve(Buffer.concat(chunks).toString('utf8')); } });
      req.on('error', (err) => { if (!settled) { settled = true; reject(err); } });
    });
  }


  /**
   * Edge Hub device auth. Canonical: the derived Edge device token
   * (x-edge-token) the cloud provisions to signed-in waiter/Till
   * terminals — the LAN HMAC secret itself never reaches browsers.
   * The raw LAN secret / agent token remain accepted for local tooling.
   */
  private edgeAuthLevel(req: IncomingMessage): EdgeAuthLevel {
    return classifyEdgeAuth({
      candidates: [
        String(req.headers['x-zillbill-edge-token'] || ''),
        String(req.headers['x-edge-token'] || ''),
        String(req.headers['x-zillbill-lan-secret'] || ''),
        String(req.headers['authorization'] || '').replace(/^Bearer\s+/i, ''),
      ],
      remoteAddress: req.socket.remoteAddress,
      lanSharedSecret: this.config.lanSharedSecret,
      agentToken: this.config.agentToken,
    });
  }

  private async readJsonBody(req: IncomingMessage, maxBytes: number): Promise<Record<string, unknown>> {
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (contentType && !contentType.includes('application/json')) {
      throw new EdgeError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Request body must be application/json.');
    }
    let raw: string;
    try {
      raw = await this.readBody(req, maxBytes);
    } catch {
      throw new EdgeError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.');
    }
    if (!raw.trim()) return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      throw new EdgeError(400, 'INVALID_JSON', 'Request body must be valid JSON.');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new EdgeError(400, 'INVALID_BODY', 'Request body must be a JSON object.');
    }
    return parsed as Record<string, unknown>;
  }

  /**
   * Edge Hub local order API (same LAN port 18181 as print intake):
   *   POST /edge/orders              idempotent by client UUID
   *   GET  /edge/orders?status=HELD,FIRED
   *   GET  /edge/orders/:uuid
   *   POST /edge/orders/:uuid/pay    cash / manual reference
   *   GET  /edge/health
   *   GET|PUT /edge/menu-snapshot
   * Every /edge/* route requires device auth (401 without it).
   */
  private async handleEdge(req: IncomingMessage, res: ServerResponse, url: URL, origin?: string): Promise<void> {
    const authLevel = this.edgeAuthLevel(req);
    if (authLevel === 'none') {
      this.noteAuthFailure(req);
      this.sendJson(res, 401, { error: 'EDGE_AUTH_REQUIRED', message: 'Edge Hub device token header is required (X-ZillBill-Edge-Token).' }, origin);
      return;
    }
    const hub = this.config.edgeHub;
    if (!hub) {
      this.sendJson(res, 503, { error: 'EDGE_HUB_UNAVAILABLE', message: 'Edge Hub local database is not available on this agent.' }, origin);
      return;
    }
    try {
      const pathName = url.pathname;
      if (req.method === 'GET' && pathName === '/edge/health') {
        hub.reconcilePrintJobs(this.queue);
        const stats = hub.stats();
        // One screen; only the badge changes between Online and Local. Mode is
        // ONLINE only on a fresh cloud heartbeat; anything else is
        // LOCAL (orders keep running on this PC, sync pending).
        const cloud = this.config.cloudStatus?.() || { connected: null, heartbeatAgeSec: null };
        const snapshotAgeSec = stats.menuSnapshotUpdatedAt
          ? Math.max(0, Math.round((Date.now() - Date.parse(stats.menuSnapshotUpdatedAt)) / 1000))
          : null;
        this.sendJson(res, 200, {
          ok: true,
          edgeHub: true,
          stationId: this.config.stationId,
          tenantId: this.config.tenantId,
          branchId: this.config.branchId,
          agentVersion: this.config.agentVersion,
          lanAddress: `http://${this.config.bindHost}:${this.config.port}`,
          localName: this.config.localName || null,
          localNameUrl: this.config.localName ? `http://${this.config.localName}:${this.config.port}` : null,
          httpsUrl: this.tlsServer && this.config.localName ? `https://${this.config.localName}:${this.config.tls?.port}` : null,
          devices: this.transports.getStatuses(),
          ...stats,
          mode: cloud.connected === true ? 'ONLINE' : 'LOCAL',
          cloudConnected: cloud.connected,
          cloudHeartbeatAgeSec: cloud.heartbeatAgeSec,
          menuSnapshotAgeSec: snapshotAgeSec,
          // Warning only — ordering never blocks on snapshot age.
          menuSnapshotStale: snapshotAgeSec !== null && snapshotAgeSec > 24 * 60 * 60,
        }, origin);
        return;
      }
      if (req.method === 'POST' && pathName === '/edge/orders') {
        const body = await this.readJsonBody(req, LAN_BODY_LIMITS.edgeOrder);
        if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 200 ||
            body.items.some((i) => !i || typeof i !== 'object' || Array.isArray(i))) {
          this.sendJson(res, 400, { error: 'INVALID_ORDER', message: 'Order items must be a list of 1 to 200 items.' }, origin);
          return;
        }
        const order = hub.createOrder(body);
        if (!order.deduplicated) {
          hub.reconcilePrintJobs(this.queue);
          this.config.onEdgeOrder?.();
        }
        this.sendJson(res, order.deduplicated ? 200 : 201, { ok: true, order }, origin);
        return;
      }
      if (req.method === 'GET' && pathName === '/edge/orders') {
        const raw = (url.searchParams.get('status') || 'HELD,FIRED').toUpperCase();
        const valid = new Set(['HELD', 'FIRED', 'PAID', 'CANCELLED']);
        const statuses = raw.split(',').map((x) => x.trim()).filter((x) => valid.has(x)) as EdgeOrderStatus[];
        if (!statuses.length) {
          this.sendJson(res, 400, { error: 'INVALID_STATUS', message: 'status must be a comma list of HELD, FIRED, PAID, CANCELLED.' }, origin);
          return;
        }
        const orders = hub.listOrders(statuses);
        this.sendJson(res, 200, { ok: true, count: orders.length, orders }, origin);
        return;
      }
      const payMatch = pathName.match(/^\/edge\/orders\/([^/]+)\/pay$/);
      if (req.method === 'POST' && payMatch) {
        const body = await this.readJsonBody(req, LAN_BODY_LIMITS.edgePay);
        if ((body.method !== undefined && typeof body.method !== 'string') ||
            (body.reference !== undefined && body.reference !== null && typeof body.reference !== 'string') ||
            (body.idempotencyKey !== undefined && typeof body.idempotencyKey !== 'string')) {
          this.sendJson(res, 400, { error: 'INVALID_PAYMENT', message: 'Payment fields are not valid.' }, origin);
          return;
        }
        const order = hub.payOrder(decodeURIComponent(payMatch[1]), body);
        if (!order.deduplicated) this.config.onEdgeOrder?.();
        this.sendJson(res, 200, { ok: true, order }, origin);
        return;
      }
      const fireMatch = pathName.match(/^\/edge\/orders\/([^/]+)\/fire$/);
      if (req.method === 'POST' && fireMatch) {
        const order = hub.fireOrder(decodeURIComponent(fireMatch[1]));
        if (!order.deduplicated) {
          hub.reconcilePrintJobs(this.queue);
          this.config.onEdgeOrder?.();
        }
        this.sendJson(res, 200, { ok: true, order }, origin);
        return;
      }
      const oneMatch = pathName.match(/^\/edge\/orders\/([^/]+)$/);
      if (req.method === 'GET' && oneMatch) {
        hub.reconcilePrintJobs(this.queue);
        const order = hub.getOrder(decodeURIComponent(oneMatch[1]));
        if (!order) {
          this.sendJson(res, 404, { error: 'ORDER_NOT_FOUND', message: 'Local order not found on this Edge Hub.' }, origin);
          return;
        }
        this.sendJson(res, 200, { ok: true, order }, origin);
        return;
      }
      if (pathName === '/edge/menu-snapshot' && req.method === 'GET') {
        const snapshot = hub.getMenuSnapshot();
        if (!snapshot) {
          this.sendJson(res, 404, { error: 'MENU_SNAPSHOT_NOT_SET', message: 'No menu snapshot stored on this Edge Hub yet.' }, origin);
          return;
        }
        this.sendJson(res, 200, { ok: true, snapshot }, origin);
        return;
      }
      if (pathName === '/edge/menu-snapshot' && req.method === 'PUT') {
        // Least privilege: the shared waiter device token must not be
        // able to rewrite menu prices/rules for the whole restaurant.
        // Snapshot writes are provisioning (cloud pull runs inside the
        // agent; Till/cloud pushes carry an elevated credential).
        if (authLevel !== 'elevated') {
          this.sendJson(res, 403, { error: 'SNAPSHOT_WRITE_FORBIDDEN', message: 'This device token cannot update the menu snapshot.' }, origin);
          return;
        }
        const body = await this.readJsonBody(req, LAN_BODY_LIMITS.menuSnapshot);
        const snapshot = hub.putMenuSnapshot(body);
        this.sendJson(res, 200, { ok: true, snapshot }, origin);
        return;
      }
      this.sendJson(res, 404, { error: 'NOT_FOUND', message: 'Edge Hub endpoint not found.' }, origin);
    } catch (err) {
      if (err instanceof EdgeError) {
        this.sendJson(res, err.status, { error: err.code, message: err.message }, origin);
        return;
      }
      // Internal detail (SQLite paths, parser messages) stays in the
      // agent log; LAN clients get a clean, professional message.
      console.error('[lan] Edge Hub internal error:', err);
      this.sendJson(res, 500, { error: 'EDGE_INTERNAL_ERROR', message: 'The Edge Hub could not complete that request. Please try again.' }, origin);
    }
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;

    // DNS-rebinding defence before anything else answers.
    if (!isAllowedLanHost(req.headers.host, this.config)) {
      this.sendJson(res, 421, { error: 'HOST_NOT_ALLOWED', message: 'This address does not belong to the local hub.' }, origin);
      return;
    }
    // Per-device rate limits: general flood + credential guessing.
    if (!this.rateLimitExempt(req)) {
      const ip = req.socket.remoteAddress || 'unknown';
      if (!this.rateLimiter.hit(`req:${ip}`, this.config.rateLimit?.maxRequests ?? 300)) {
        this.sendJson(res, 429, { error: 'RATE_LIMITED', message: 'Too many requests. Please wait a moment and try again.' }, origin, { 'Retry-After': '60' });
        return;
      }
      const pathOnly = String(req.url || '').split('?')[0];
      if ((pathOnly.startsWith('/edge/') || pathOnly === '/local/print/jobs') && this.authFailuresExceeded(req)) {
        this.sendJson(res, 429, { error: 'RATE_LIMITED', message: 'Too many failed sign-in attempts. Please wait a moment and try again.' }, origin, { 'Retry-After': '60' });
        return;
      }
    }

    if (req.method === 'OPTIONS') {
      // Chrome Local Network Access: an HTTPS tenant page calling this
      // http://192.168.x.x hub sends a preflight with
      // Access-Control-Request-Private-Network: true; the reply must carry
      // Access-Control-Allow-Private-Network: true or Chrome blocks it.
      // Only for an allowlisted origin — a bare preflight grant to any
      // caller would hand private-network access to arbitrary sites.
      if (!origin) {
        res.writeHead(403);
        res.end();
        return;
      }
      if (this.config.allowedOrigins?.includes(origin) || isAllowedEdgeOrigin(origin)) {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
          'Access-Control-Allow-Headers':
            'Content-Type, Authorization, X-ZillBill-Edge-Token, X-Edge-Token, X-ZillBill-Lan-Secret, X-ZillBill-Timestamp, X-ZillBill-Nonce, X-ZillBill-Signature',
          'Access-Control-Allow-Private-Network': 'true',
          'Access-Control-Max-Age': '600',
          Vary: 'Origin, Access-Control-Request-Private-Network',
        });
        res.end();
        return;
      }
      res.writeHead(403);
      res.end();
      return;
    }

    const parsedUrl = new URL(req.url || '/', 'http://edge.local');
    // Local web app (waiter order + Held/Open pay) on the same LAN port:
    // http://<cashier-pc-ip>:18181/app — QR/shortcut link carries the
    // Edge device token; the page itself holds no data without it.
    if (req.method === 'GET' && (parsedUrl.pathname === '/app' || parsedUrl.pathname === '/app/')) {
      const loopback = isLoopbackAddress(req.socket.remoteAddress);
      const html = localAppHtml(loopback ? deriveEdgeDeviceToken(this.config.lanSharedSecret) : '');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy':
          "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; " +
          "img-src 'self' data:; connect-src 'self'; manifest-src 'self'; " +
          "frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      });
      res.end(html);
      return;
    }
    if (req.method === 'GET' && parsedUrl.pathname === '/app/manifest.webmanifest') {
      const t = parsedUrl.searchParams.get('t') || '';
      const valid = verifyEdgeDeviceToken(this.config.lanSharedSecret, t);
      res.writeHead(200, {
        'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      });
      res.end(JSON.stringify(localAppManifest(valid ? t : '')));
      return;
    }
    if (req.method === 'GET' && parsedUrl.pathname === '/app/icon.svg') {
      res.writeHead(200, {
        'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      });
      res.end(LOCAL_APP_ICON_SVG);
      return;
    }
    if (req.method === 'GET' && parsedUrl.pathname === '/app/sw.js') {
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store',
        'Service-Worker-Allowed': '/app', 'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      });
      res.end(LOCAL_APP_SW_JS);
      return;
    }
    if (parsedUrl.pathname.startsWith('/edge/')) {
      await this.handleEdge(req, res, parsedUrl, origin);
      return;
    }

    if (req.method === 'GET' && parsedUrl.pathname === '/local/health') {
      // Unauthenticated callers (hub discovery) learn only that a hub
      // answers — station/branch identity, printer devices and queue
      // depth are for authenticated terminals only.
      if (this.edgeAuthLevel(req) === 'none') {
        this.sendJson(res, 200, { ok: true }, origin);
        return;
      }
      this.sendJson(
        res,
        200,
        {
          ok: true,
          stationId: this.config.stationId,
          branchId: this.config.branchId,
          agentVersion: this.config.agentVersion,
          printerFallbackEnabled: this.transports.isFallbackEnabled(),
          devices: this.transports.getStatuses(),
          queuedJobs: this.queue.getQueuedJobs().length,
        },
        origin
      );
      return;
    }

    if (req.method === 'POST' && req.url === '/local/print/jobs') {
      const timestamp = String(req.headers['x-zillbill-timestamp'] || '').trim();
      const nonce = String(req.headers['x-zillbill-nonce'] || '').trim();
      const signature = String(req.headers['x-zillbill-signature'] || '').trim();

      if (!timestamp || !nonce || !signature ||
          nonce.length < 8 || nonce.length > 128 || !/^[0-9a-f]{64}$/i.test(signature)) {
        this.noteAuthFailure(req);
        this.sendJson(res, 401, { error: 'MISSING_LAN_AUTH_HEADERS', message: 'Signed LAN headers are required.' }, origin);
        return;
      }

      const nowMs = Date.now();
      const tsMs = Number(timestamp);
      if (!Number.isInteger(tsMs) || Math.abs(nowMs - tsMs) > 120_000) {
        this.noteAuthFailure(req);
        this.sendJson(res, 401, { error: 'STALE_TIMESTAMP', message: 'Request timestamp is outside the allowed 120-second window.' }, origin);
        return;
      }

      this.pruneNonces(nowMs);
      if (this.seenNonces.has(nonce)) {
        this.sendJson(res, 409, { error: 'REPLAY_DETECTED', message: 'Nonce has already been used.' }, origin);
        return;
      }

      let rawBody = '';
      try {
        rawBody = await this.readBody(req, LAN_BODY_LIMITS.printJob);
      } catch {
        this.sendJson(res, 413, { error: 'PAYLOAD_TOO_LARGE', message: 'Print payload exceeds 1 MB limit.' }, origin);
        return;
      }

      const expectedSig = signLocalLanRequest({
        lanSharedSecret: this.config.lanSharedSecret,
        timestamp,
        nonce,
        rawBody,
      });

      const sigBuf = Buffer.from(signature, 'utf8');
      const expBuf = Buffer.from(expectedSig, 'utf8');
      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        this.noteAuthFailure(req);
        this.sendJson(res, 401, { error: 'INVALID_LAN_SIGNATURE', message: 'HMAC signature verification failed.' }, origin);
        return;
      }

      // Re-check after the awaited body read: two concurrent copies of
      // the same signed request both passed the first check.
      this.pruneNonces(Date.now());
      if (this.seenNonces.has(nonce)) {
        this.sendJson(res, 409, { error: 'REPLAY_DETECTED', message: 'Nonce has already been used.' }, origin);
        return;
      }
      if (this.seenNonces.size > 10_000) {
        this.sendJson(res, 429, { error: 'RATE_LIMITED', message: 'Too many requests. Please wait a moment and try again.' }, origin, { 'Retry-After': '60' });
        return;
      }
      this.seenNonces.set(nonce, Date.now() + 180_000);

      let body: Record<string, unknown>;
      try {
        const parsed = JSON.parse(rawBody) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
        body = parsed as Record<string, unknown>;
      } catch {
        this.sendJson(res, 400, { error: 'INVALID_JSON', message: 'Request body must be valid JSON.' }, origin);
        return;
      }

      if (String(body.tenantId || '') !== this.config.tenantId || String(body.branchId || '') !== this.config.branchId) {
        this.sendJson(res, 403, { error: 'BRANCH_SCOPE_MISMATCH', message: 'Job tenant/branch does not match this station.' }, origin);
        return;
      }

      const documentType = String(body.documentType || '').toUpperCase() as AgentDocumentType;
      if (!VALID_DOC_TYPES.has(documentType)) {
        this.sendJson(res, 400, { error: 'INVALID_DOCUMENT_TYPE', message: 'Unsupported documentType.' }, origin);
        return;
      }

      const sourceId = String(body.sourceId || '').trim();
      const payloadBase64 = String(body.payloadBase64 || '').trim();
      const expectedPayloadHash = String(body.payloadHash || '').trim().toLowerCase();
      if (!sourceId || !payloadBase64) {
        this.sendJson(res, 400, { error: 'MISSING_FIELDS', message: 'sourceId and payloadBase64 are required.' }, origin);
        return;
      }
      // Schema bounds: identifiers are short, the payload is strict
      // base64 (Node's decoder silently skips junk characters, which
      // would print different bytes than the sender hashed), and the
      // numeric fields are sane integers.
      const schemaBad =
        sourceId.length > 128 ||
        (typeof body.idempotencyKey === 'string' && body.idempotencyKey.length > 200) ||
        (typeof body.kitchenId === 'string' && body.kitchenId.length > 128) ||
        (typeof body.kitchenName === 'string' && body.kitchenName.length > 128) ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(payloadBase64) || payloadBase64.length % 4 !== 0 ||
        (expectedPayloadHash !== '' && !/^[0-9a-f]{64}$/.test(expectedPayloadHash)) ||
        (body.sourceRevision !== undefined &&
          (!Number.isInteger(body.sourceRevision) || (body.sourceRevision as number) < 1 || (body.sourceRevision as number) > 1_000_000)) ||
        (body.copyNumber !== undefined &&
          (!Number.isInteger(body.copyNumber) || (body.copyNumber as number) < 1 || (body.copyNumber as number) > 100));
      if (schemaBad) {
        this.sendJson(res, 400, { error: 'INVALID_PRINT_JOB', message: 'Print job fields are not valid.' }, origin);
        return;
      }

      const decoded = Buffer.from(payloadBase64, 'base64');
      if (decoded.length === 0) {
        this.sendJson(res, 400, { error: 'EMPTY_PAYLOAD', message: 'payloadBase64 does not decode to any print bytes.' }, origin);
        return;
      }
      if (decoded.length > 512 * 1024) {
        this.sendJson(res, 413, { error: 'PAYLOAD_TOO_LARGE', message: 'Print payload exceeds the size limit.' }, origin);
        return;
      }
      const actualHash = sha256Hex(decoded);
      if (expectedPayloadHash && actualHash !== expectedPayloadHash) {
        this.sendJson(res, 400, { error: 'PAYLOAD_HASH_MISMATCH', message: 'Payload SHA-256 hash mismatch.' }, origin);
        return;
      }

      const enq = this.queue.enqueue({
        tenantId: this.config.tenantId,
        branchId: this.config.branchId,
        origin: 'LOCAL_LAN',
        documentType,
        sourceId,
        sourceRevision: typeof body.sourceRevision === 'number' ? body.sourceRevision : 1,
        kitchenId: typeof body.kitchenId === 'string' ? body.kitchenId : undefined,
        kitchenName: typeof body.kitchenName === 'string' ? body.kitchenName : undefined,
        idempotencyKey: typeof body.idempotencyKey === 'string' ? body.idempotencyKey : undefined,
        payloadBase64,
        copyNumber: typeof body.copyNumber === 'number' ? body.copyNumber : 1,
      });

      if (!enq.ok) {
        this.sendJson(res, 507, { error: enq.error, message: enq.message }, origin);
        return;
      }

      const route = this.transports.resolvePrintRoute(
        documentType,
        typeof body.kitchenId === 'string' ? body.kitchenId : undefined,
        typeof body.kitchenName === 'string' ? body.kitchenName : undefined
      );
      const next = route.candidates[0];
      const printerConnected = Boolean(next);
      this.sendJson(
        res,
        enq.deduplicated ? 200 : 202,
        {
          ok: true,
          jobId: enq.job.id,
          idempotencyKey: enq.job.idempotencyKey,
          state: enq.job.state,
          deduplicated: enq.deduplicated,
          printerConnected,
          printerFallbackEnabled: route.fallbackEnabled,
          preferredSlot: route.preferredSlot,
          willPrintOnSlot: next?.slot ?? null,
          willFallback: next?.isFallback === true,
          message: !printerConnected
            ? 'No printer is currently available. Job is safely queued on disk and will print automatically when a printer reconnects.'
            : next.isFallback
              ? `Queued locally. Owner-slot printer is unavailable, so Printer Fallback will print it on the ${next.slot} printer.`
              : 'Queued locally for immediate printing on the owner-assigned printer.',
        },
        origin
      );
      return;
    }

    this.sendJson(res, 404, { error: 'NOT_FOUND', message: 'Endpoint not found.' }, origin);
  }

  async start(): Promise<{ host: string; port: number }> {
    if (this.server) {
      const addr = this.server.address();
      if (addr && typeof addr === 'object') return { host: addr.address, port: addr.port };
    }
    const handler = (req: IncomingMessage, res: ServerResponse) => {
      void this.handleRequest(req, res).catch(() => {
        // A handler error must still produce a response, not leave the
      // waiter phone socket hanging.
        try { this.sendJson(res, 500, { error: 'LAN_INTERNAL_ERROR', message: 'Local hub error. Try again.' }); }
        catch { try { res.destroy(); } catch { /* already gone */ } }
      });
    };
    this.server = http.createServer(handler);
    // Slow or stalled LAN clients must not hold sockets open indefinitely.
    this.server.requestTimeout = 30_000;
    this.server.headersTimeout = 15_000;
    this.server.maxConnections = 200;
    const bound = await new Promise<{ host: string; port: number }>((resolve, reject) => {
      this.server!.once('error', (err) => { this.server = null; reject(err); });
      this.server!.listen(this.config.port, this.config.bindHost, () => {
        const addr = this.server!.address();
        if (addr && typeof addr === 'object') {
          resolve({ host: addr.address, port: addr.port });
        } else {
          resolve({ host: this.config.bindHost, port: this.config.port });
        }
      });
    });
    // The cashier opens the local app on this PC as 127.0.0.1; binding
    // only the LAN address refused that while status said running.
    // Same handler and auth on loopback; never a wider bind.
    if (this.config.bindHost !== '127.0.0.1' && !this.loopbackServer) {
      const loopback = http.createServer(handler);
      loopback.requestTimeout = 30_000;
      loopback.headersTimeout = 15_000;
      loopback.maxConnections = 50;
      await new Promise<void>((resolve) => {
        loopback.once('error', () => resolve());
        loopback.listen(this.config.port, '127.0.0.1', () => {
          this.loopbackServer = loopback;
          resolve();
        });
      });
    }
    if (this.config.tls && !this.tlsServer) {
      // Same handler, same auth — HTTPS is transport only. A bad
      // provisioned certificate must not stop LAN HTTP ordering.
      try {
        this.tlsServer = https.createServer(
          { cert: this.config.tls.cert, key: this.config.tls.key },
          (req, res) => { void this.handleRequest(req, res).catch(() => { try { res.destroy(); } catch { /* gone */ } }); }
        );
        await new Promise<void>((resolve) => {
          this.tlsServer!.once('error', () => { this.tlsServer = null; resolve(); });
          this.tlsServer!.listen(this.config.tls!.port, this.config.bindHost, () => resolve());
        });
      } catch {
        this.tlsServer = null;
      }
    }
    return bound;
  }

  /** True only while the HTTP server is actually accepting connections. */
  isListening(): boolean {
    return Boolean(this.server?.listening);
  }

  loopbackListening(): boolean {
    return this.config.bindHost === '127.0.0.1'
      ? Boolean(this.server?.listening)
      : Boolean(this.loopbackServer?.listening);
  }

  httpsActive(): boolean {
    return Boolean(this.tlsServer);
  }

  async stop(): Promise<void> {
    // server.close() alone waits for keep-alive sockets (waiter phones,
    // Till browser) to time out on their own — stopServices/IP-rebind
    // hung for minutes and the hub looked "Not Running". Force-close.
    if (this.tlsServer) {
      const tls = this.tlsServer;
      this.tlsServer = null;
      await new Promise<void>((resolve) => {
        tls.close(() => resolve());
        (tls as unknown as { closeAllConnections?: () => void }).closeAllConnections?.();
      });
    }
    if (this.loopbackServer) {
      const loopback = this.loopbackServer;
      this.loopbackServer = null;
      await new Promise<void>((resolve) => {
        loopback.close(() => resolve());
        (loopback as unknown as { closeAllConnections?: () => void }).closeAllConnections?.();
      });
    }
    if (!this.server) return;
    const server = this.server;
    this.server = null;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.();
    });
  }
}
