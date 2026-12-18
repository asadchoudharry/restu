/**
 * Phase 02 — Printer Core & Deterministic Routing Routes (/api/v1/print/*)
 * Phase 03 — Windows Desktop Print Agent Cloud Protocol (/api/v1/agents/*)
 *
 * Security & Routing Guarantees:
 * - Tenant & branch scoping resolved server-side from session or enrolled agent token.
 * - Agent polling endpoints (/agents/heartbeat, /agents/config, /agents/jobs/*) authenticate via Bearer station token.
 * - Enrollment (/agents/enroll) authenticates via single-use short-lived enrollment code.
 * - Owner-set primary printer pehle (bill/Z USB-COM, KOT kitchen
 *   Bluetooth). Printer fallback ON (default, Hardware setting) ho to
 *   primary na mile par doosra available printer print karta hai;
 *   OFF ho to purana sakht routing har registration/enqueue/claim par.
 */

import { Router, type Request, type Response } from 'express';
import {
  ackDurablePrintJob,
  authenticateAgentStation,
  claimNextPrintJob,
  createAgentEnrollmentCode,
  enqueueDurablePrintJob,
  enrollAgentStation,
  evaluateDeviceLiveStatus,
  failDurablePrintJob,
  getTenantPrinterCoreState,
  isDeviceAuthorizedForDocument,
  isPrinterFallbackEnabled,
  processAgentHeartbeat,
  recordPrintSendIntent,
  registerPrintDevice,
  resolveLockedRouteForDocument,
  resolveUnknownPrintJob,
  setPrinterFallbackEnabled,
  splitKotItemsByStation,
  sweepExpiredPrintLeases,
  type DevicePurpose,
  type EnrolledAgentStation,
  type PrintDocumentType,
  type PrintTransportType,
} from '../services/printer-core-engine.ts';

export interface PrinterCoreRouterDeps {
  getTenantId: () => string;
  getBranchId: () => string;
  /** Hardware owner setting from the server profile; undefined = ON. */
  getPrinterFallbackEnabled?: () => boolean;
  getActor: () => { id: string; name: string; role: string } | null;
  recordAudit?: (action: string, details: string) => void;
}

const VALID_DOC_TYPES = new Set<PrintDocumentType>(['BILL', 'PRE_BILL', 'Z_REPORT', 'DOCUMENT', 'KOT']);
const VALID_TRANSPORTS = new Set<PrintTransportType>(['USB', 'COM', 'BLUETOOTH', 'LAN_9100', 'WAN_RELAY']);
const VALID_PURPOSES = new Set<DevicePurpose>(['BILL_DOCUMENT', 'KOT_KITCHEN', 'AUXILIARY']);
const ADMIN_ROLES = new Set(['OWNER', 'MANAGER', 'PLATFORM_ADMIN']);
const STATION_ROLES = new Set(['OWNER', 'MANAGER', 'PLATFORM_ADMIN', 'CASHIER']);
const FLOOR_ROLES = new Set(['OWNER', 'MANAGER', 'PLATFORM_ADMIN', 'CASHIER', 'WAITER', 'KITCHEN']);

function extractBearerToken(req: Request): string {
  const auth = String(req.headers.authorization || '').trim();
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

function requireAgentAuth(
  req: Request,
  res: Response,
  tenantId: string
): EnrolledAgentStation | null {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({
      error: 'AGENT_UNAUTHENTICATED',
      message: 'Missing Authorization Bearer token for print agent.',
    });
    return null;
  }
  const state = getTenantPrinterCoreState(tenantId);
  const station = authenticateAgentStation(state, token);
  if (!station) {
    res.status(401).json({
      error: 'AGENT_TOKEN_INVALID',
      message: 'Print agent token is invalid or has been revoked.',
    });
    return null;
  }
  return station;
}

function requireActorRole(
  deps: PrinterCoreRouterDeps,
  res: Response,
  roles: Set<string>,
  message: string
): { id: string; name: string; role: string } | null {
  const actor = deps.getActor();
  if (!actor || !roles.has(actor.role)) {
    res.status(403).json({ error: 'FORBIDDEN', message });
    return null;
  }
  return actor;
}

export function createPrinterCoreRouter(deps: PrinterCoreRouterDeps): Router {
  const router = Router();

  // Server profile hi authoritative hai; state mein mirror taake
  // heartbeat/enqueue/claim sab ek hi setting dekhein. Default ON.
  const fallbackEnabled = (tenantId: string): boolean => {
    const state = getTenantPrinterCoreState(tenantId);
    if (deps.getPrinterFallbackEnabled) {
      setPrinterFallbackEnabled(state, deps.getPrinterFallbackEnabled() !== false);
    }
    return isPrinterFallbackEnabled(state);
  };
  const routingPolicy = (tenantId: string) => {
    const enabled = fallbackEnabled(tenantId);
    return {
      locked: !enabled,
      printerFallbackEnabled: enabled,
      primaryBillDocumentTransport: 'USB_COM',
      billDocumentTransport: 'USB_COM',
      primaryKotTransport: 'BLUETOOTH',
      kotTransport: 'BLUETOOTH',
      kotPrinterNameSource: 'ADMIN_SAVED_PER_KITCHEN',
      crossFallbackAllowed: enabled,
      browserOsPrintFallbackAllowed: false,
    };
  };

  // =========================================================================
  // PHASE 02: PRINTER REGISTRY & LIVE HONEST STATUS (/api/v1/print/devices)
  // =========================================================================
  router.get('/print/devices', (_req, res) => {
    if (!requireActorRole(deps, res, STATION_ROLES, 'Cashier, Manager, or Owner role is required to view printer devices.')) return;
    const tenantId = deps.getTenantId();
    const branchId = deps.getBranchId();
    const state = getTenantPrinterCoreState(tenantId);
    const nowMs = Date.now();
    const branchDevices = state.devices.filter((d) => d.branchId === branchId);
    const live = branchDevices.map((d) => ({
      ...d,
      liveStatus: evaluateDeviceLiveStatus(d, nowMs),
    }));

    res.json({
      tenantId,
      branchId,
      routingPolicy: routingPolicy(tenantId),
      summary: {
        total: live.length,
        connected: live.filter((d) => d.liveStatus.status === 'CONNECTED').length,
        notConnected: live.filter((d) => d.liveStatus.status === 'NOT_CONNECTED').length,
      },
      devices: live,
    });
  });

  router.post('/print/devices', (req, res) => {
    const actor = deps.getActor();
    if (!actor || !STATION_ROLES.has(actor.role)) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Cashier, Manager, or Owner role is required to register printers.' });
      return;
    }
    const tenantId = deps.getTenantId();
    const branchId = deps.getBranchId();
    const body = (req.body || {}) as Record<string, unknown>;

    const transport = String(body.transport || '').toUpperCase() as PrintTransportType;
    const purpose = String(body.purpose || '').toUpperCase() as DevicePurpose;
    if (!VALID_TRANSPORTS.has(transport)) {
      res.status(400).json({ error: 'INVALID_TRANSPORT', message: 'Transport must be USB, COM, BLUETOOTH, LAN_9100, or WAN_RELAY.' });
      return;
    }
    if (!VALID_PURPOSES.has(purpose)) {
      res.status(400).json({ error: 'INVALID_PURPOSE', message: 'Purpose must be BILL_DOCUMENT, KOT_KITCHEN, or AUXILIARY.' });
      return;
    }
    const stableHardwareId = String(body.stableHardwareId || '').trim();
    const displayName = String(body.displayName || '').trim();
    if (!stableHardwareId || !displayName) {
      res.status(400).json({ error: 'MISSING_DEVICE_FIELDS', message: 'stableHardwareId and displayName are required.' });
      return;
    }

    const state = getTenantPrinterCoreState(tenantId);
    const result = registerPrintDevice(state, {
      tenantId,
      branchId,
      stationId: typeof body.stationId === 'string' ? body.stationId : undefined,
      kitchenId: typeof body.kitchenId === 'string' ? body.kitchenId : undefined,
      stableHardwareId,
      displayName,
      transport,
      purpose,
      bluetoothAddress: typeof body.bluetoothAddress === 'string' ? body.bluetoothAddress : undefined,
      bluetoothName: typeof body.bluetoothName === 'string' ? body.bluetoothName : undefined,
      usbVid: typeof body.usbVid === 'string' ? body.usbVid : undefined,
      usbPid: typeof body.usbPid === 'string' ? body.usbPid : undefined,
      comPort: typeof body.comPort === 'string' ? body.comPort : undefined,
      lanHost: typeof body.lanHost === 'string' ? body.lanHost : undefined,
      lanPort: typeof body.lanPort === 'number' ? body.lanPort : undefined,
      wanInboundPortForward: Boolean(body.wanInboundPortForward || body.wanInboundPortForwarding),
      fallbackEnabled: fallbackEnabled(tenantId),
    });

    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    deps.recordAudit?.('PRINT_DEVICE_REGISTERED', `${displayName} (${transport}/${purpose}) by ${actor.name}`);
    res.status(201).json({
      device: result.device,
      liveStatus: evaluateDeviceLiveStatus(result.device),
    });
  });

  // =========================================================================
  // PHASE 02: DURABLE PRINT JOBS, IDEMPOTENCY & STATION CLAIM/ACK
  // =========================================================================
  router.get('/print/jobs', (req, res) => {
    if (!requireActorRole(deps, res, STATION_ROLES, 'Cashier, Manager, or Owner role is required to view print jobs.')) return;
    const tenantId = deps.getTenantId();
    const branchId = deps.getBranchId();
    const state = getTenantPrinterCoreState(tenantId);
    sweepExpiredPrintLeases(state);

    const filterState = typeof req.query.state === 'string' ? req.query.state.toUpperCase() : '';
    const filterDoc = typeof req.query.documentType === 'string' ? req.query.documentType.toUpperCase() : '';

    let jobs = state.jobs.filter((j) => j.branchId === branchId);
    if (filterState) jobs = jobs.filter((j) => j.state === filterState);
    if (filterDoc) jobs = jobs.filter((j) => j.documentType === filterDoc);

    res.json({
      tenantId,
      branchId,
      counts: {
        queued: jobs.filter((j) => j.state === 'QUEUED').length,
        claimed: jobs.filter((j) => j.state === 'CLAIMED').length,
        sending: jobs.filter((j) => j.state === 'SENDING').length,
        acked: jobs.filter((j) => j.state === 'ACKED').length,
        failed: jobs.filter((j) => j.state === 'FAILED').length,
        unknown: jobs.filter((j) => j.state === 'UNKNOWN').length,
      },
      jobs: jobs.slice(0, 100),
    });
  });

  router.post('/print/jobs', (req, res) => {
    if (!requireActorRole(deps, res, FLOOR_ROLES, 'An authorized staff role is required to queue print jobs.')) return;
    const tenantId = deps.getTenantId();
    const branchId = deps.getBranchId();
    const body = (req.body || {}) as Record<string, unknown>;
    const documentType = String(body.documentType || '').toUpperCase() as PrintDocumentType;
    if (!VALID_DOC_TYPES.has(documentType)) {
      res.status(400).json({ error: 'INVALID_DOCUMENT_TYPE', message: 'documentType must be BILL, PRE_BILL, Z_REPORT, DOCUMENT, or KOT.' });
      return;
    }
    const sourceId = String(body.sourceId || '').trim();
    const payloadBase64 = String(body.payloadBase64 || '').trim();
    if (!sourceId || !payloadBase64) {
      res.status(400).json({ error: 'MISSING_JOB_FIELDS', message: 'sourceId and payloadBase64 are required.' });
      return;
    }

    const state = getTenantPrinterCoreState(tenantId);
    const result = enqueueDurablePrintJob(state, {
      tenantId,
      branchId,
      documentType,
      sourceId,
      sourceRevision: typeof body.sourceRevision === 'number' ? body.sourceRevision : 1,
      kitchenId: typeof body.kitchenId === 'string' ? body.kitchenId : undefined,
      kitchenName: typeof body.kitchenName === 'string' ? body.kitchenName : undefined,
      payloadBase64,
      copyNumber: typeof body.copyNumber === 'number' ? body.copyNumber : 1,
      isReprint: Boolean(body.isReprint),
      targetDeviceId: typeof body.targetDeviceId === 'string' ? body.targetDeviceId : undefined,
      financialCheck:
        body.financialCheck && typeof body.financialCheck === 'object'
          ? (body.financialCheck as { totalPaisa?: unknown })
          : undefined,
      fallbackEnabled: fallbackEnabled(tenantId),
    });

    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }

    const nowMs = Date.now();
    const printerCurrentlyConnected = state.devices.some(
      (d) =>
        d.branchId === branchId &&
        isDeviceAuthorizedForDocument(d, documentType, { fallbackEnabled: fallbackEnabled(tenantId) }).ok &&
        evaluateDeviceLiveStatus(d, nowMs).status === 'CONNECTED'
    );

    res.status(result.deduplicated ? 200 : 201).json({
      job: result.job,
      deduplicated: result.deduplicated,
      printerCurrentlyConnected,
      printerFallbackEnabled: fallbackEnabled(tenantId),
      statusMessage: printerCurrentlyConnected
        ? 'Queued for connected printer.'
        : fallbackEnabled(tenantId)
          ? 'Primary aur fallback dono printers offline hain. Job safely queued hai — koi printer connected hote hi print ho jayega.'
          : 'Printer is currently offline. Job is safely queued and will print automatically when the printer reconnects.',
    });
  });

  router.post('/print/jobs/claim', (req, res) => {
    const actor = deps.getActor();
    if (!actor || !STATION_ROLES.has(actor.role)) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Authorized print station role required.' });
      return;
    }
    const tenantId = deps.getTenantId();
    const branchId = deps.getBranchId();
    const body = (req.body || {}) as Record<string, unknown>;
    const stationId = String(body.stationId || `web-station-${actor.id}`).trim();
    const state = getTenantPrinterCoreState(tenantId);
    const connectedDeviceIds = Array.isArray(body.connectedDeviceIds)
      ? body.connectedDeviceIds.map((id) => String(id))
      : state.devices
          .filter((d) => d.branchId === branchId && evaluateDeviceLiveStatus(d).status === 'CONNECTED')
          .map((d) => d.id);

    const result = claimNextPrintJob(state, {
      branchId,
      stationId,
      connectedDeviceIds,
      fallbackEnabled: fallbackEnabled(tenantId),
    });
    res.json(result);
  });

  router.post('/print/jobs/:id/send-intent', (req, res) => {
    const actor = requireActorRole(deps, res, STATION_ROLES, 'Authorized print station role required.');
    if (!actor) return;
    const tenantId = deps.getTenantId();
    const state = getTenantPrinterCoreState(tenantId);
    const body = (req.body || {}) as { leaseToken?: string; stationId?: string };
    const result = recordPrintSendIntent(state, {
      jobId: req.params.id,
      leaseToken: String(body.leaseToken || ''),
      stationId: String(body.stationId || (actor ? `web-station-${actor.id}` : 'web-station')),
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    res.json({ job: result.job });
  });

  router.post('/print/jobs/:id/ack', (req, res) => {
    const actor = requireActorRole(deps, res, STATION_ROLES, 'Authorized print station role required.');
    if (!actor) return;
    const tenantId = deps.getTenantId();
    const state = getTenantPrinterCoreState(tenantId);
    const body = (req.body || {}) as { leaseToken?: string; stationId?: string };
    const result = ackDurablePrintJob(state, {
      jobId: req.params.id,
      leaseToken: String(body.leaseToken || ''),
      stationId: String(body.stationId || (actor ? `web-station-${actor.id}` : 'web-station')),
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    res.json({ job: result.job });
  });

  router.post('/print/jobs/:id/fail', (req, res) => {
    const actor = requireActorRole(deps, res, STATION_ROLES, 'Authorized print station role required.');
    if (!actor) return;
    const tenantId = deps.getTenantId();
    const state = getTenantPrinterCoreState(tenantId);
    const body = (req.body || {}) as {
      leaseToken?: string;
      stationId?: string;
      error?: string;
      errorMessage?: string;
      uncertainPhysicalOutput?: boolean;
      transportUncertain?: boolean;
      deviceOfflineBeforeSend?: boolean;
    };
    const result = failDurablePrintJob(state, {
      jobId: req.params.id,
      leaseToken: String(body.leaseToken || ''),
      stationId: String(body.stationId || (actor ? `web-station-${actor.id}` : 'web-station')),
      error: String(body.error || body.errorMessage || 'Print transport failed'),
      uncertainPhysicalOutput: Boolean(body.uncertainPhysicalOutput || body.transportUncertain),
      deviceOfflineBeforeSend: Boolean(body.deviceOfflineBeforeSend),
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    res.json({ job: result.job });
  });

  router.post('/print/jobs/:id/resolve-unknown', (req, res) => {
    const actor = deps.getActor();
    if (!actor || !STATION_ROLES.has(actor.role)) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Cashier, Manager, or Owner role required to resolve UNKNOWN print jobs.' });
      return;
    }
    const tenantId = deps.getTenantId();
    const state = getTenantPrinterCoreState(tenantId);
    const body = (req.body || {}) as { action?: string; resolution?: string; note?: string };
    const rawAction = String(body.resolution || body.action || '').toUpperCase();
    const resolution: 'CONFIRM_PRINTED' | 'CREATE_REPRINT' | null =
      rawAction === 'CONFIRM_PRINTED' || rawAction === 'MARK_PRINTED'
        ? 'CONFIRM_PRINTED'
        : rawAction === 'CREATE_REPRINT' || rawAction === 'CREATE_CONTROLLED_REPRINT'
          ? 'CREATE_REPRINT'
          : null;

    if (!resolution) {
      res.status(400).json({ error: 'INVALID_ACTION', message: 'resolution must be CONFIRM_PRINTED or CREATE_REPRINT.' });
      return;
    }
    const result = resolveUnknownPrintJob(state, {
      jobId: req.params.id,
      resolution,
      operatorName: actor.name,
      note: String(body.note || 'Operator reviewed physical paper output'),
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    deps.recordAudit?.('PRINT_UNKNOWN_RESOLVED', `Job ${req.params.id} -> ${resolution} by ${actor.name}`);
    res.json({ job: result.job, reprintJob: result.reprintJob || null });
  });

  router.post('/print/kot/split', (req, res) => {
    if (!requireActorRole(deps, res, FLOOR_ROLES, 'An authorized staff role is required.')) return;
    const body = (req.body || {}) as {
      items?: Array<{
        itemId?: string;
        menuItemId?: string;
        name: string;
        urduName?: string;
        nameUrdu?: string;
        station?: string;
        qty?: number;
        quantity?: number;
        note?: string;
        modifiers?: string[];
      }>;
    };
    if (!Array.isArray(body.items) || body.items.length === 0) {
      res.status(400).json({ error: 'MISSING_ITEMS', message: 'Provide a non-empty items array to split KOT tickets.' });
      return;
    }
    const normalized = body.items.map((it, idx) => ({
      itemId: String(it.itemId || it.menuItemId || `item-${idx + 1}`),
      name: String(it.name || ''),
      urduName: it.urduName ?? it.nameUrdu,
      station: String(it.station || 'Karahi') as Parameters<typeof splitKotItemsByStation>[0][number]['station'],
      qty: typeof it.qty === 'number' ? it.qty : typeof it.quantity === 'number' ? it.quantity : 1,
      note: it.note,
      modifiers: (Array.isArray(it.modifiers) ? it.modifiers : []) as unknown as Parameters<typeof splitKotItemsByStation>[0][number]['modifiers'],
    }));
    const splits = splitKotItemsByStation(normalized);
    res.json({
      allowedTransport: resolveLockedRouteForDocument('KOT'),
      kotPrinterNameSource: 'ADMIN_SAVED_PER_KITCHEN',
      stationCount: splits.length,
      tickets: splits,
    });
  });

  // =========================================================================
  // PHASE 03: WINDOWS PRINT AGENT ENROLLMENT, HEARTBEAT & RELAY (/api/v1/agents/*)
  // =========================================================================
  router.post('/agents/enrollment-code', (req, res) => {
    const actor = deps.getActor();
    if (!actor || !ADMIN_ROLES.has(actor.role)) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Owner or Manager role required to generate a print agent enrollment code.' });
      return;
    }
    const tenantId = deps.getTenantId();
    const branchId = deps.getBranchId();
    const body = (req.body || {}) as { stationName?: string; ttlMinutes?: number };
    const state = getTenantPrinterCoreState(tenantId);
    const created = createAgentEnrollmentCode(state, {
      tenantId,
      branchId,
      stationName: String(body.stationName || 'Cashier Counter PC'),
      createdBy: actor.name,
      ttlMinutes: typeof body.ttlMinutes === 'number' ? body.ttlMinutes : 15,
    });
    deps.recordAudit?.('PRINT_AGENT_ENROLLMENT_CODE_CREATED', `Station "${body.stationName || 'Cashier Counter PC'}" by ${actor.name}`);
    res.status(201).json({
      enrollmentCode: created.code,
      expiresAt: created.expiresAt,
      branchId,
    });
  });

  router.get('/agents/stations', (_req, res) => {
    if (!requireActorRole(deps, res, STATION_ROLES, 'Cashier, Manager, or Owner role is required to view print agent stations.')) return;
    const tenantId = deps.getTenantId();
    const branchId = deps.getBranchId();
    const state = getTenantPrinterCoreState(tenantId);
    const nowMs = Date.now();
    const stations = state.stations
      .filter((s) => s.branchId === branchId)
      .map((s) => {
        const ageSec = s.lastHeartbeatAt ? (nowMs - Date.parse(s.lastHeartbeatAt)) / 1000 : Infinity;
        const connected = s.status === 'ENROLLED' && ageSec <= s.heartbeatTtlSec;
        return {
          id: s.id,
          branchId: s.branchId,
          stationName: s.stationName,
          status: s.status,
          liveStatus: connected ? 'CONNECTED' : 'NOT_CONNECTED',
          lanEndpointUrl: s.lanEndpointUrl || null,
          agentVersion: s.agentVersion,
          osPlatform: s.osPlatform,
          lastHeartbeatAt: s.lastHeartbeatAt,
          enrolledAt: s.enrolledAt,
          revokedAt: s.revokedAt || null,
          devices: state.devices
            .filter((d) => d.stationId === s.id)
            .map((d) => evaluateDeviceLiveStatus(d, nowMs)),
        };
      });

    res.json({ tenantId, branchId, stations });
  });

  router.post('/agents/:id/revoke', (req, res) => {
    const actor = deps.getActor();
    if (!actor || !ADMIN_ROLES.has(actor.role)) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Owner or Manager role required to revoke a print agent.' });
      return;
    }
    const tenantId = deps.getTenantId();
    const branchId = deps.getBranchId();
    const state = getTenantPrinterCoreState(tenantId);
    const station = state.stations.find((s) => s.id === req.params.id && s.branchId === branchId);
    if (!station) {
      res.status(404).json({ error: 'STATION_NOT_FOUND', message: 'Print agent station not found.' });
      return;
    }
    station.status = 'REVOKED';
    station.revokedAt = new Date().toISOString();
    for (const dev of state.devices) {
      if (dev.stationId === station.id) {
        dev.transportConnected = false;
        dev.lastDisconnectReason = 'AGENT_REVOKED';
      }
    }
    deps.recordAudit?.('PRINT_AGENT_REVOKED', `Station ${station.stationName} revoked by ${actor.name}`);
    res.json({ ok: true, stationId: station.id, status: station.status, revokedAt: station.revokedAt });
  });

  // --- Agent-authenticated outbound endpoints (no browser cookie required) ---

  router.post('/agents/enroll', (req, res) => {
    const tenantId = deps.getTenantId();
    const state = getTenantPrinterCoreState(tenantId);
    const body = (req.body || {}) as {
      enrollmentCode?: string;
      agentVersion?: string;
      osPlatform?: string;
      lanEndpointUrl?: string;
    };
    const result = enrollAgentStation(state, {
      enrollmentCode: String(body.enrollmentCode || ''),
      agentVersion: body.agentVersion,
      osPlatform: body.osPlatform,
      lanEndpointUrl: body.lanEndpointUrl,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    res.status(201).json({
      stationId: result.station.id,
      tenantId: result.station.tenantId,
      branchId: result.station.branchId,
      stationName: result.station.stationName,
      agentToken: result.agentToken,
      lanSharedSecret: result.lanSharedSecret,
      heartbeatTtlSec: result.station.heartbeatTtlSec,
      routingPolicy: { ...routingPolicy(tenantId), forbiddenKotNames: [] },
    });
  });

  router.get('/agents/config', (req, res) => {
    const tenantId = deps.getTenantId();
    const station = requireAgentAuth(req, res, tenantId);
    if (!station) return;
    res.json({
      stationId: station.id,
      tenantId: station.tenantId,
      branchId: station.branchId,
      stationName: station.stationName,
      heartbeatTtlSec: station.heartbeatTtlSec,
      routingPolicy: { ...routingPolicy(tenantId), forbiddenKotNames: [] },
    });
  });

  router.post('/agents/heartbeat', (req, res) => {
    const tenantId = deps.getTenantId();
    const station = requireAgentAuth(req, res, tenantId);
    if (!station) return;
    const state = getTenantPrinterCoreState(tenantId);
    const body = (req.body || {}) as {
      lanEndpointUrl?: string;
      agentVersion?: string;
      devices?: Parameters<typeof processAgentHeartbeat>[1]['devices'];
    };
    if (typeof body.lanEndpointUrl === 'string') station.lanEndpointUrl = body.lanEndpointUrl;
    if (typeof body.agentVersion === 'string') station.agentVersion = body.agentVersion;

    fallbackEnabled(tenantId);
    const result = processAgentHeartbeat(state, {
      station,
      devices: Array.isArray(body.devices) ? body.devices : [],
    });
    res.json({
      ok: true,
      stationId: station.id,
      serverTime: new Date().toISOString(),
      mirroredDevices: result.mirroredDevices,
      routingPolicy: routingPolicy(tenantId),
    });
  });

  router.post('/agents/jobs/claim', (req, res) => {
    const tenantId = deps.getTenantId();
    const station = requireAgentAuth(req, res, tenantId);
    if (!station) return;
    const state = getTenantPrinterCoreState(tenantId);
    const body = (req.body || {}) as { connectedDeviceIds?: string[] };
    const connectedDeviceIds = Array.isArray(body.connectedDeviceIds)
      ? body.connectedDeviceIds.map((id) => String(id))
      : state.devices
          .filter((d) => d.stationId === station.id && evaluateDeviceLiveStatus(d).status === 'CONNECTED')
          .map((d) => d.id);

    const result = claimNextPrintJob(state, {
      branchId: station.branchId,
      stationId: station.id,
      connectedDeviceIds,
      fallbackEnabled: fallbackEnabled(tenantId),
    });
    res.json(result);
  });

  router.post('/agents/jobs/:id/send-intent', (req, res) => {
    const tenantId = deps.getTenantId();
    const station = requireAgentAuth(req, res, tenantId);
    if (!station) return;
    const state = getTenantPrinterCoreState(tenantId);
    const leaseToken = String((req.body as { leaseToken?: string })?.leaseToken || '');
    const result = recordPrintSendIntent(state, {
      jobId: req.params.id,
      leaseToken,
      stationId: station.id,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    res.json({ job: result.job });
  });

  router.post('/agents/jobs/:id/ack', (req, res) => {
    const tenantId = deps.getTenantId();
    const station = requireAgentAuth(req, res, tenantId);
    if (!station) return;
    const state = getTenantPrinterCoreState(tenantId);
    const body = (req.body || {}) as { leaseToken?: string };
    const result = ackDurablePrintJob(state, {
      jobId: req.params.id,
      leaseToken: String(body.leaseToken || ''),
      stationId: station.id,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    res.json({ job: result.job });
  });

  router.post('/agents/jobs/:id/fail', (req, res) => {
    const tenantId = deps.getTenantId();
    const station = requireAgentAuth(req, res, tenantId);
    if (!station) return;
    const state = getTenantPrinterCoreState(tenantId);
    const body = (req.body || {}) as {
      leaseToken?: string;
      error?: string;
      errorMessage?: string;
      uncertainPhysicalOutput?: boolean;
      transportUncertain?: boolean;
      deviceOfflineBeforeSend?: boolean;
    };
    const result = failDurablePrintJob(state, {
      jobId: req.params.id,
      leaseToken: String(body.leaseToken || ''),
      stationId: station.id,
      error: String(body.error || body.errorMessage || 'Windows Print Agent write failed'),
      uncertainPhysicalOutput: Boolean(body.uncertainPhysicalOutput || body.transportUncertain),
      deviceOfflineBeforeSend: Boolean(body.deviceOfflineBeforeSend),
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    res.json({ job: result.job });
  });

  /**
   * Syncs offline LAN-printed waiter mobile KOTs back to the cloud ledger using the same
   * idempotency key so cloud never double-prints a KOT that already printed over local Wi-Fi.
   */
  router.post('/agents/jobs/sync-local', (req, res) => {
    const tenantId = deps.getTenantId();
    const station = requireAgentAuth(req, res, tenantId);
    if (!station) return;
    const state = getTenantPrinterCoreState(tenantId);
    const body = (req.body || {}) as {
      completedJobs?: Array<{
        documentType: PrintDocumentType;
        sourceId: string;
        sourceRevision?: number;
        kitchenId?: string;
        kitchenName?: string;
        payloadBase64: string;
        copyNumber?: number;
        printedAt?: string;
      }>;
    };
    const items = Array.isArray(body.completedJobs) ? body.completedJobs : [];
    const synced: Array<{ jobId: string; idempotencyKey: string; alreadyRecorded: boolean }> = [];

    for (const item of items) {
      const enq = enqueueDurablePrintJob(state, {
        tenantId: station.tenantId,
        branchId: station.branchId,
        documentType: item.documentType,
        sourceId: item.sourceId,
        sourceRevision: item.sourceRevision ?? 1,
        kitchenId: item.kitchenId,
        kitchenName: item.kitchenName,
        payloadBase64: item.payloadBase64,
        copyNumber: item.copyNumber ?? 1,
        fallbackEnabled: fallbackEnabled(tenantId),
      });
      if (!enq.ok) continue;
      const alreadyRecorded = enq.job.state === 'ACKED';
      if (!alreadyRecorded) {
        enq.job.state = 'ACKED';
        enq.job.claimedBy = station.id;
        enq.job.ackedAt = item.printedAt || new Date().toISOString();
        enq.job.updatedAt = new Date().toISOString();
        enq.job.attemptLogs.push({
          attemptNumber: Math.max(1, enq.job.attempts),
          stationId: station.id,
          outcome: 'ACKED',
          errorMessage: 'Synced from offline local LAN print agent',
          createdAt: new Date().toISOString(),
        });
      }
      synced.push({ jobId: enq.job.id, idempotencyKey: enq.job.idempotencyKey, alreadyRecorded });
    }

    res.json({ ok: true, syncedCount: synced.length, synced });
  });

  return router;
}
