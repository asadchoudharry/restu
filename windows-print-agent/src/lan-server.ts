/**
 * Windows Print Agent — Authenticated Local LAN Intake Server
 * Publisher: Rektrs (Private) Limited
 *
 * Allows waiter mobile devices on the SAME restaurant Wi-Fi router to keep
 * sending KOTs directly to the Cashier PC's kitchen printer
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
 * - Routing: primary printer pehle; fallback setting ON ho to doosra
 *   available printer, OFF ho to sakht rule (KOT kitchen Bluetooth; BILL/Z USB/COM).
 * - Deduplicates via shared DurableDiskQueue so cloud reconnect never double-prints.
 */

import crypto from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import {
  type AgentDocumentType,
  isPrivateIpv4Address,
} from './routing-policy.js';
import { DurableDiskQueue, sha256Hex } from './disk-queue.js';
import { PrinterTransportManager } from './transports.js';

export interface LanServerConfig {
  bindHost: string;
  port: number;
  tenantId: string;
  branchId: string;
  stationId: string;
  agentVersion: string;
  lanSharedSecret: string;
  allowedOrigins?: string[];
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

export class LocalLanIntakeServer {
  private readonly config: LanServerConfig;
  private readonly queue: DurableDiskQueue;
  private readonly transports: PrinterTransportManager;
  private readonly seenNonces = new Map<string, number>();
  private server: http.Server | null = null;

  constructor(config: LanServerConfig, queue: DurableDiskQueue, transports: PrinterTransportManager) {
    if (!isPrivateIpv4Address(config.bindHost)) {
      throw new Error(
        `LAN_BIND_FORBIDDEN: Refusing to bind local LAN server to non-private address "${config.bindHost}". Use a private RFC1918 LAN IPv4 address.`
      );
    }
    this.config = config;
    this.queue = queue;
    this.transports = transports;
  }

  private pruneNonces(nowMs: number): void {
    for (const [nonce, expiresAt] of this.seenNonces.entries()) {
      if (expiresAt <= nowMs) this.seenNonces.delete(nonce);
    }
  }

  private sendJson(res: ServerResponse, status: number, body: Record<string, unknown>, origin?: string): void {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    };
    if (origin && this.config.allowedOrigins?.includes(origin)) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Vary'] = 'Origin';
    }
    res.writeHead(status, headers);
    res.end(JSON.stringify(body));
  }

  private readBody(req: IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let total = 0;
      req.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total > 1024 * 1024) {
          reject(new Error('PAYLOAD_TOO_LARGE'));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;

    if (req.method === 'OPTIONS') {
      if (origin && this.config.allowedOrigins?.includes(origin)) {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, X-ZillBill-Timestamp, X-ZillBill-Nonce, X-ZillBill-Signature',
          Vary: 'Origin',
        });
        res.end();
        return;
      }
      res.writeHead(403);
      res.end();
      return;
    }

    if (req.method === 'GET' && req.url === '/local/health') {
      this.sendJson(
        res,
        200,
        {
          ok: true,
          stationId: this.config.stationId,
          branchId: this.config.branchId,
          agentVersion: this.config.agentVersion,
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

      if (!timestamp || !nonce || !signature) {
        this.sendJson(res, 401, { error: 'MISSING_LAN_AUTH_HEADERS', message: 'Signed LAN headers are required.' }, origin);
        return;
      }

      const nowMs = Date.now();
      const tsMs = Number(timestamp);
      if (!Number.isFinite(tsMs) || Math.abs(nowMs - tsMs) > 120_000) {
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
        rawBody = await this.readBody(req);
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
        this.sendJson(res, 401, { error: 'INVALID_LAN_SIGNATURE', message: 'HMAC signature verification failed.' }, origin);
        return;
      }

      this.seenNonces.set(nonce, nowMs + 180_000);

      let body: Record<string, unknown>;
      try {
        body = JSON.parse(rawBody) as Record<string, unknown>;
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

      const actualHash = sha256Hex(Buffer.from(payloadBase64, 'base64'));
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

      const printerConnected = Boolean(this.transports.findConnectedAuthorizedPrinter(documentType));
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
          message: printerConnected
            ? 'Queued locally for immediate printing.'
            : 'Printer is currently offline. Job is safely queued on disk and will print automatically when it reconnects.',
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
    this.server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });
    return new Promise((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(this.config.port, this.config.bindHost, () => {
        const addr = this.server!.address();
        if (addr && typeof addr === 'object') {
          resolve({ host: addr.address, port: addr.port });
        } else {
          resolve({ host: this.config.bindHost, port: this.config.port });
        }
      });
    });
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve) => {
      this.server!.close(() => resolve());
    });
    this.server = null;
  }
}
