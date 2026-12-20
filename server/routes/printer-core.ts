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
import { validLocalName, validMacAddress } from '../services/network-settings.ts';
import multer from 'multer';
import {
  DESKTOP_APP_MAX_BYTES,
  desktopAppReleaseFilePath,
  desktopAppUpdateCheck,
  findDesktopAppRelease,
  listDesktopAppReleases,
  saveDesktopAppRelease,
} from '../services/desktop-app-releases.ts';
import {
  MOBILE_APP_MAX_BYTES,
  findMobileAppRelease,
  latestMobileAppRelease,
  listMobileAppReleases,
  mobileAppLatestPayload,
  mobileAppReleaseFilePath,
  saveMobileAppRelease,
  signMobileDownload,
  verifyMobileDownloadSignature,
  type MobileAppRelease,
} from '../services/mobile-app-releases.ts';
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
import { evaluateStationStatus } from '../services/system-status.ts';

export interface PrinterCoreRouterDeps {
  getTenantId: () => string;
  getBranchId: () => string;
  /** Hardware owner setting from the server profile; undefined = ON. */
  getPrinterFallbackEnabled?: () => boolean;
  /** Owner-set enrollment code validity (admin settings); default 15. */
  getEnrollmentCodeMinutes?: () => number;
  getActor: () => { id: string; name: string; role: string } | null;
  recordAudit?: (action: string, details: string) => void;
  /** P02: desktop agent ack/fail par asal queue record mirror. */
  onAgentJobSettled?: (sourceId: string, outcome: 'ACKED' | 'UNKNOWN' | 'FAILED', errorMessage?: string) => void;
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
    // P02 print ka ek malik: browser/web station durable job claim nahi
    // kar sakta — sirf enrolled desktop agent (/agents/jobs/claim).
    res.status(403).json({
      error: 'PRINT_OWNER_DESKTOP_APP',
      message: 'Printing is owned by the desktop app. Browser print is disabled.',
    });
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
      // Explicit ttlMinutes in the request still wins (web sends none, so
      // the owner setting applies; untouched tenants keep 15 minutes).
      ttlMinutes: typeof body.ttlMinutes === 'number'
        ? body.ttlMinutes
        : Math.max(5, Math.min(60, Math.round(Number(deps.getEnrollmentCodeMinutes?.()) || 15))),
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
        // P03 ek sach: same thresholds as header badge (RUNNING
        // <=20s, STALE <=40s, NOT_RUNNING after) + heartbeat age.
        const stationStatus = evaluateStationStatus({
          enrolled: s.status === 'ENROLLED',
          lastHeartbeatAt: s.lastHeartbeatAt,
          stationName: s.stationName,
          nowMs,
        });
        const connected = stationStatus.running;
        return {
          id: s.id,
          branchId: s.branchId,
          stationName: s.stationName,
          status: s.status,
          liveStatus: connected ? 'CONNECTED' : 'NOT_CONNECTED',
          statusState: stationStatus.state,
          heartbeatAgeSec: stationStatus.heartbeatAgeSec,
          lanEndpointUrl: s.lanEndpointUrl || null,
          lanLocalName: s.lanLocalName || null,
          hostname: s.hostname || null,
          macAddress: s.macAddress || null,
          dhcpEnabled: s.dhcpEnabled ?? null,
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
      machineId?: string;
      hostname?: string;
    };
    const result = enrollAgentStation(state, {
      enrollmentCode: String(body.enrollmentCode || ''),
      agentVersion: body.agentVersion,
      osPlatform: body.osPlatform,
      lanEndpointUrl: body.lanEndpointUrl,
      machineId: body.machineId,
      hostname: body.hostname,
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
      reEnrolled: result.reEnrolled,
      // P08: setup is not complete until every ON slot passes its own
      // test print (P05 gate) — enrollment alone never means ready.
      setupGate: {
        testPrintRequired: true,
        message: 'Enrollment complete. Set each printer slot in the desktop app and run a test print on every ON slot; setup is complete only when each slot prints on its own printer.',
      },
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
      lanLocalName?: string;
      macAddress?: string;
      dhcpEnabled?: boolean | null;
      agentVersion?: string;
      devices?: Parameters<typeof processAgentHeartbeat>[1]['devices'];
    };
    if (typeof body.lanEndpointUrl === 'string') station.lanEndpointUrl = body.lanEndpointUrl;
    // P06: stable name + identity, validated — never trusted raw.
    const localName = validLocalName(body.lanLocalName);
    if (localName) station.lanLocalName = localName;
    const mac = validMacAddress(body.macAddress);
    if (mac) station.macAddress = mac;
    if (body.dhcpEnabled === true || body.dhcpEnabled === false) station.dhcpEnabled = body.dhcpEnabled;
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
    deps.onAgentJobSettled?.(result.job.sourceId, 'ACKED');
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
    deps.onAgentJobSettled?.(
      result.job.sourceId,
      result.job.state === 'UNKNOWN' ? 'UNKNOWN' : 'FAILED',
      result.job.lastError
    );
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

  // =========================================================================
  // DESKTOP APP DOWNLOAD / UPDATE (admin panel ke andar)
  // Assad order 2026-12-19: jo bhi update ho yahi upload ho, yahi se
  // download karke install ho. Upload sirf PLATFORM_ADMIN (master
  // admin) — installer sab tenants ko jata hai. Download admin roles.
  // =========================================================================
  const desktopAppUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: DESKTOP_APP_MAX_BYTES, files: 1 },
  });

  router.get('/agents/desktop-app/releases', (_req, res) => {
    if (!requireActorRole(deps, res, ADMIN_ROLES, 'Owner or Manager role is required to view desktop app downloads.')) return;
    const releases = listDesktopAppReleases();
    res.json({
      releases: releases.map((r) => ({ ...r, downloadUrl: `/api/v1/agents/desktop-app/releases/${r.id}/download` })),
      latest: releases[0]
        ? { ...releases[0], downloadUrl: `/api/v1/agents/desktop-app/releases/${releases[0].id}/download` }
        : null,
    });
  });

  router.post('/agents/desktop-app/releases', (req, res) => {
    const actor = deps.getActor();
    if (!actor || actor.role !== 'PLATFORM_ADMIN') {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Only the master admin can upload a desktop app update.' });
      return;
    }
    desktopAppUpload.single('installer')(req, res, (err: unknown) => {
      if (err) {
        res.status(400).json({ error: 'UPLOAD_FAILED', message: 'Installer upload failed. Keep the zip under 80 MB.' });
        return;
      }
      const file = (req as Request & { file?: Express.Multer.File }).file;
      const body = (req.body || {}) as { version?: string; notes?: string };
      if (!file) {
        res.status(400).json({ error: 'MISSING_FILE', message: 'Select the installer zip file.' });
        return;
      }
      try {
        const release = saveDesktopAppRelease({
          version: String(body.version || ''),
          fileName: file.originalname,
          notes: String(body.notes || ''),
          uploadedBy: actor.name,
          buffer: file.buffer,
        });
        deps.recordAudit?.('DESKTOP_APP_RELEASE_UPLOADED', `v${release.version} ${release.fileName} by ${actor.name}`);
        res.status(201).json({
          release: { ...release, downloadUrl: `/api/v1/agents/desktop-app/releases/${release.id}/download` },
        });
      } catch (e) {
        const code = e instanceof Error ? e.message : 'UPLOAD_FAILED';
        const message =
          code === 'INVALID_VERSION' ? 'Write the version like this: 1.3.0'
          : code === 'NOT_A_ZIP' ? 'This is not a zip file. Upload the installer zip.'
          : code === 'INVALID_FILE_NAME' ? 'Only a .zip installer can be uploaded.'
          : 'The installer could not be uploaded.';
        res.status(400).json({ error: code, message });
      }
    });
  });

  // P08 auto-update: the enrolled desktop app checks for a newer
  // installer with its own agent token (no browser login on the PC).
  router.get('/agents/desktop-app/update-check', (req, res) => {
    const tenantId = deps.getTenantId();
    const station = requireAgentAuth(req, res, tenantId);
    if (!station) return;
    const current = String(req.query.current || station.agentVersion || '');
    res.json({ ...desktopAppUpdateCheck(current), stationId: station.id });
  });

  router.get('/agents/desktop-app/releases/:id/download', (req, res) => {
    // Admin browser download OR enrolled-agent auto-update download.
    const actor = deps.getActor();
    if (!actor || !ADMIN_ROLES.has(actor.role)) {
      const tenantId = deps.getTenantId();
      const state = getTenantPrinterCoreState(tenantId);
      const station = authenticateAgentStation(state, extractBearerToken(req));
      if (!station) {
        res.status(403).json({ error: 'FORBIDDEN', message: 'Owner or Manager role, or an enrolled desktop app, is required to download the desktop app.' });
        return;
      }
    }
    const release = findDesktopAppRelease(String(req.params.id || ''));
    if (!release) {
      res.status(404).json({ error: 'RELEASE_NOT_FOUND', message: 'Desktop app release not found.' });
      return;
    }
    res.download(desktopAppReleaseFilePath(release), release.fileName);
  });

  // =========================================================================
  // MOBILE APP (ZillBill Go APK) DOWNLOAD / UPDATE — desktop ka mirror.
  // Assad order 2026-12-19: upload sirf PLATFORM_ADMIN (master admin),
  // update-check har authenticated tenant session, download session ya
  // signed URL (APK browser ACTION_VIEW ke liye, 1 ghanta).
  // =========================================================================
  const mobileAppUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MOBILE_APP_MAX_BYTES, files: 1 },
  });

  function mobileDownloadUrl(req: Request, release: MobileAppRelease): string {
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'zillbill.com')
      .split(',')[0]
      .trim();
    const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
    const base = `${proto === 'http' && host.startsWith('localhost') ? 'http' : 'https'}://${host}`;
    const signed = signMobileDownload(release);
    const query = signed ? `?exp=${signed.exp}&sig=${signed.sig}` : '';
    return `${base}/api/v1/agents/mobile-app/releases/${release.id}/download${query}`;
  }

  function sendMobileLatest(req: Request, res: Response): void {
    const actor = deps.getActor();
    if (!actor) {
      res.status(401).json({ error: 'UNAUTHENTICATED', message: 'Please sign in first.' });
      return;
    }
    const latest = latestMobileAppRelease();
    if (!latest) {
      res.status(404).json({
        error: 'NO_MOBILE_RELEASE',
        message: 'No mobile app update has been uploaded yet.',
        versionName: null,
        versionCode: 0,
        downloadUrl: '',
        notes: '',
      });
      return;
    }
    res.json(mobileAppLatestPayload(latest, mobileDownloadUrl(req, latest)));
  }

  // APK v0.5.0 yahi path check karti hai; agents wala path bhi wahi jawab.
  router.get('/mobile/latest', sendMobileLatest);
  router.get('/agents/mobile-app/update-check', sendMobileLatest);

  router.get('/agents/mobile-app/releases', (req, res) => {
    if (!requireActorRole(deps, res, ADMIN_ROLES, 'Owner or Manager role is required to view mobile app releases.')) return;
    const releases = listMobileAppReleases();
    res.json({
      releases: releases.map((r) => mobileAppLatestPayload(r, mobileDownloadUrl(req, r))),
      latest: releases[0] ? mobileAppLatestPayload(releases[0], mobileDownloadUrl(req, releases[0])) : null,
    });
  });

  router.post('/agents/mobile-app/releases', (req, res) => {
    const actor = deps.getActor();
    if (!actor || actor.role !== 'PLATFORM_ADMIN') {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Only the master admin can upload a mobile app update.' });
      return;
    }
    const saveAndReply = (input: {
      versionName: string;
      versionCode: number;
      fileName: string;
      notes: string;
      buffer: Buffer;
    }) => {
      try {
        const release = saveMobileAppRelease({ ...input, uploadedBy: actor.name });
        deps.recordAudit?.(
          'MOBILE_APP_RELEASE_UPLOADED',
          `v${release.versionName} (${release.versionCode}) ${release.fileName} sha256=${release.sha256} by ${actor.name}`
        );
        res.status(201).json({ release: mobileAppLatestPayload(release, mobileDownloadUrl(req, release)) });
      } catch (e) {
        const code = e instanceof Error ? e.message : 'UPLOAD_FAILED';
        const message =
          code === 'INVALID_VERSION_NAME' ? 'Write the version name like this: 0.5.0'
          : code === 'INVALID_VERSION_CODE' ? 'Version code must be a positive whole number.'
          : code === 'NOT_AN_APK' ? 'This is not an APK file. Upload the signed APK.'
          : code === 'INVALID_FILE_NAME' ? 'Only a .apk file can be uploaded.'
          : code === 'FILE_TOO_LARGE' ? 'APK is too large. Keep it under 120 MB.'
          : 'The mobile app update could not be uploaded.';
        res.status(400).json({ error: code, message });
      }
    };

    const contentType = String(req.headers['content-type'] || '');
    if (contentType.includes('application/json')) {
      // Base64 fallback (choti file / script seeding). Asal rasta multipart.
      const body = (req.body || {}) as {
        versionName?: string; version?: string; versionCode?: number | string;
        fileName?: string; notes?: string; apkBase64?: string; fileBase64?: string;
      };
      const b64 = String(body.apkBase64 || body.fileBase64 || '');
      if (!b64) {
        res.status(400).json({ error: 'MISSING_FILE', message: 'Send the APK as multipart field "apk", or apkBase64 in JSON.' });
        return;
      }
      saveAndReply({
        versionName: String(body.versionName || body.version || ''),
        versionCode: Number(body.versionCode),
        fileName: String(body.fileName || 'zillbill-go.apk'),
        notes: String(body.notes || ''),
        buffer: Buffer.from(b64, 'base64'),
      });
      return;
    }

    mobileAppUpload.fields([
      { name: 'apk', maxCount: 1 },
      { name: 'installer', maxCount: 1 },
      { name: 'file', maxCount: 1 },
    ])(req, res, (err: unknown) => {
      if (err) {
        res.status(400).json({ error: 'UPLOAD_FAILED', message: 'APK upload failed. Keep the APK under 120 MB.' });
        return;
      }
      const files = (req as Request & { files?: Record<string, Express.Multer.File[]> }).files || {};
      const file = files.apk?.[0] || files.installer?.[0] || files.file?.[0];
      const body = (req.body || {}) as {
        versionName?: string; version?: string; versionCode?: string; notes?: string;
      };
      if (!file) {
        res.status(400).json({ error: 'MISSING_FILE', message: 'Select the APK file (multipart field "apk").' });
        return;
      }
      saveAndReply({
        versionName: String(body.versionName || body.version || ''),
        versionCode: Number(body.versionCode),
        fileName: file.originalname,
        notes: String(body.notes || ''),
        buffer: file.buffer,
      });
    });
  });

  router.get('/agents/mobile-app/releases/:id/download', (req, res) => {
    const release = findMobileAppRelease(String(req.params.id || ''));
    if (!release) {
      res.status(404).json({ error: 'RELEASE_NOT_FOUND', message: 'Mobile app release not found.' });
      return;
    }
    // Authenticated tenant session YA sahi signed URL (browser download).
    const actor = deps.getActor();
    const signedOk = verifyMobileDownloadSignature(release, req.query.exp, req.query.sig);
    if (!actor && !signedOk) {
      res.status(401).json({
        error: 'UNAUTHENTICATED',
        message: 'Please sign in, or use a fresh download link from the app update check.',
      });
      return;
    }
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('X-Content-Sha256', release.sha256);
    res.download(mobileAppReleaseFilePath(release), release.fileName);
  });

  return router;
}
