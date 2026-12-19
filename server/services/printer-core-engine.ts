/**
 * Phase 02 — Printer Core & Deterministic Routing Engine
 * + Phase 03 — Cloud-Side Windows Print Agent Enrollment, Heartbeat & Claim Protocol
 *
 * ROUTING (owner 2026-12-18: koi hard lock nahi):
 * - Owner-set primary printer pehle chalta hai: bill/Z/documents ke
 *   liye aam tor par attached USB/COM, KOT ke liye us kitchen ka
 *   admin-saved Bluetooth printer (changeable, pehla naam cement nahi).
 * - Printer fallback ON (default, Hardware setting) ho to primary
 *   band/na mile par doosra available printer (Bluetooth/USB/LAN)
 *   print karta hai — bill Bluetooth par bhi, KOT USB par bhi. Ek hi
 *   device bill aur KOT dono purpose par lag sakta hai.
 * - Fallback OFF ho to purana sakht behavior: bill/Z USB only, KOT
 *   kitchen Bluetooth only, cross-fallback band, ek device do purpose
 *   par nahi.
 * - OS/PDF print dialog kabhi fallback nahi. LAN 9100 / WAN relay
 *   transport infrastructure hain; WAN inbound 9100 hamesha mana hai.
 * - WAN uses outbound authenticated agent polling ONLY; inbound port-forwarding of TCP 9100 is explicitly forbidden.
 */

import crypto from 'node:crypto';
import type { OrderItem } from '../../src/types/rektrs.ts';
import { extractRequiredMoneyPaisa } from './financial-field-contract.ts';
import { DurableTenantStore } from './durable-module-store.ts';

export type PrintDocumentType = 'BILL' | 'PRE_BILL' | 'Z_REPORT' | 'DOCUMENT' | 'KOT';
export type PrintTransportType = 'USB' | 'COM' | 'BLUETOOTH' | 'LAN_9100' | 'WAN_RELAY';
export type DevicePurpose = 'BILL_DOCUMENT' | 'KOT_KITCHEN' | 'AUXILIARY';
export type AllowedLockedRoute = 'USB_COM' | 'BLUETOOTH_JP80M_A6CF';
export type DurablePrintJobState = 'QUEUED' | 'CLAIMED' | 'SENDING' | 'ACKED' | 'FAILED' | 'UNKNOWN' | 'CANCELLED';

/** Legacy default kitchen printer name; admin can change it per kitchen. */
export const AUTHORIZED_KOT_BLUETOOTH_NAME = 'JP80M_A6CF';
/** No Bluetooth name is forbidden by itself any more: the admin-saved
 *  name for a kitchen is authoritative. Purpose conflict (same device
 *  saved for bill AND KOT) is what gets blocked. */
export const FORBIDDEN_KOT_BLUETOOTH_NAMES = new Set<string>();

export interface RegisteredPrintDevice {
  id: string;
  tenantId: string;
  branchId: string;
  stationId?: string;
  /** Kitchen this KOT printer belongs to (Kitchen 1 / Kitchen 2 alag). */
  kitchenId?: string;
  stableHardwareId: string;
  displayName: string;
  transport: PrintTransportType;
  purpose: DevicePurpose;
  bluetoothAddress?: string;
  bluetoothName?: string;
  usbVid?: string;
  usbPid?: string;
  comPort?: string;
  lanHost?: string;
  lanPort?: number;
  transportConnected: boolean;
  lastConnectedAt: string | null;
  lastHeartbeatAt: string | null;
  lastDisconnectReason: string | null;
  heartbeatTtlSec: number;
  capabilities: {
    paperWidthMm: 58 | 80;
    supportsEscPos: boolean;
    supportsRasterUrdu: boolean;
    supportsDrawerKick: boolean;
  };
  active: boolean;
}

export interface DeviceLiveStatus {
  deviceId: string;
  stableHardwareId: string;
  displayName: string;
  transport: PrintTransportType;
  purpose: DevicePurpose;
  status: 'CONNECTED' | 'NOT_CONNECTED';
  lastConnectedAt: string | null;
  lastHeartbeatAt: string | null;
  reason: string | null;
}

export interface EnrolledAgentStation {
  id: string;
  tenantId: string;
  branchId: string;
  stationName: string;
  tokenHash: string;
  lanSharedSecret: string;
  status: 'ENROLLED' | 'REVOKED';
  lanEndpointUrl?: string;
  /** P06 stable mDNS name + identity for DHCP reservation guidance. */
  lanLocalName?: string;
  /** P08 station identity: same PC re-enrolling reuses its station. */
  machineId?: string;
  hostname?: string;
  macAddress?: string;
  dhcpEnabled?: boolean | null;
  agentVersion: string;
  osPlatform: string;
  heartbeatTtlSec: number;
  lastHeartbeatAt: string | null;
  enrolledAt: string;
  revokedAt?: string;
}

export interface PendingEnrollmentCode {
  codeHash: string;
  tenantId: string;
  branchId: string;
  stationName: string;
  createdBy: string;
  expiresAt: string;
  used: boolean;
}

export interface PrintJobAttemptLog {
  attemptNumber: number;
  stationId?: string;
  deviceId?: string;
  printerName?: string;
  transport?: PrintTransportType;
  usedFallback?: boolean;
  outcome: 'CLAIMED' | 'SEND_INTENT' | 'ACKED' | 'FAILED' | 'UNKNOWN' | 'SKIPPED_OFFLINE' | 'REPRINT_REQUESTED' | 'UNKNOWN_RESOLVED';
  errorMessage?: string;
  createdAt: string;
}

export interface DurablePrintJob {
  id: string;
  tenantId: string;
  branchId: string;
  stationId?: string;
  documentType: PrintDocumentType;
  sourceId: string;
  sourceRevision: number;
  kitchenId?: string;
  kitchenName?: string;
  targetDeviceId?: string;
  /** Owner-set primary device (claim par fallback chale to bhi record rahe). */
  primaryDeviceId?: string;
  /** Kis printer par asal print gaya — saaf pata chale. */
  printedOnPrinterName?: string;
  printedOnTransport?: PrintTransportType;
  usedFallback?: boolean;
  printerFallbackEnabled?: boolean;
  allowedTransport: AllowedLockedRoute;
  idempotencyKey: string;
  payloadHash: string;
  payloadBase64: string;
  copyNumber: number;
  isReprint: boolean;
  state: DurablePrintJobState;
  leaseToken?: string;
  claimedBy?: string;
  claimedAt?: string;
  leaseExpiresAt?: string;
  attempts: number;
  maxAttempts: number;
  lastError?: string;
  sendIntentAt?: string;
  ackedAt?: string;
  resolvedBy?: string;
  resolvedNote?: string;
  createdAt: string;
  updatedAt: string;
  attemptLogs: PrintJobAttemptLog[];
}

export interface TenantPrinterCoreState {
  /** Mirror of the Hardware owner setting; undefined = ON (default). */
  printerFallbackEnabled?: boolean;
  devices: RegisteredPrintDevice[];
  stations: EnrolledAgentStation[];
  enrollmentCodes: PendingEnrollmentCode[];
  jobs: DurablePrintJob[];
  defaultHeartbeatTtlSec: number;
  defaultClaimLeaseSec: number;
}

// Gate merge-fix: durable persistence (tenant_module_states JSONB, RLS) so
// agent enrollment tokens, devices and queued jobs survive server restarts.
// Hydrated per tenant by hydrateTenantAcrossAllModules before handlers run;
// mutations auto-persist via the store's tracked proxy.
const printerCoreStore = new DurableTenantStore<TenantPrinterCoreState>('printer_core');

export function getTenantPrinterCoreState(tenantId: string): TenantPrinterCoreState {
  let state = printerCoreStore.get(tenantId);
  if (!state) {
    state = {
      devices: [],
      stations: [],
      enrollmentCodes: [],
      jobs: [],
      defaultHeartbeatTtlSec: 30,
      defaultClaimLeaseSec: 45,
    };
    printerCoreStore.set(tenantId, state);
    state = printerCoreStore.get(tenantId) ?? state;
  }
  // Forward-compat: older persisted shapes may miss newer arrays.
  state.devices ??= [];
  state.stations ??= [];
  state.enrollmentCodes ??= [];
  state.jobs ??= [];
  state.defaultHeartbeatTtlSec ??= 30;
  state.defaultClaimLeaseSec ??= 45;
  return state;
}

export function resetTenantPrinterCoreState(tenantId: string): void {
  printerCoreStore.delete(tenantId);
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

/**
 * Primary routing policy (owner-set printer pehle):
 * - BILL / PRE_BILL / Z_REPORT / DOCUMENT -> USB_COM primary
 * - KOT -> admin-saved kitchen Bluetooth primary
 * Fallback ON ho to primary na mile par doosra printer chal sakta hai.
 */
export function resolveLockedRouteForDocument(documentType: PrintDocumentType): AllowedLockedRoute {
  return documentType === 'KOT' ? 'BLUETOOTH_JP80M_A6CF' : 'USB_COM';
}

/** Fallback setting: explicit false ke siwa hamesha ON (default). */
export function isPrinterFallbackEnabled(
  state?: TenantPrinterCoreState | null,
  override?: boolean
): boolean {
  if (typeof override === 'boolean') return override;
  return state?.printerFallbackEnabled !== false;
}

export function setPrinterFallbackEnabled(state: TenantPrinterCoreState, enabled: boolean): void {
  state.printerFallbackEnabled = enabled;
}

/** Purana sakht primary rule: ye device is document ka primary hai? */
export function isPrimaryDeviceForDocument(
  device: RegisteredPrintDevice,
  documentType: PrintDocumentType
): boolean {
  if (!device.active) return false;
  if (documentType === 'KOT') {
    return device.transport === 'BLUETOOTH' && device.purpose === 'KOT_KITCHEN' && Boolean(String(device.bluetoothName || '').trim());
  }
  return (device.transport === 'USB' || device.transport === 'COM') && device.purpose === 'BILL_DOCUMENT';
}

/**
 * Validates that a candidate device may print this document.
 * Fallback ON (default): koi bhi active, pohanchne wala printer
 * (USB/COM/Bluetooth naam ke sath/LAN host ke sath) chal sakta hai —
 * primary pehle, ye sirf eligibility hai.
 * Fallback OFF: purana sakht rule, cross-fallback mana.
 */
export function isDeviceAuthorizedForDocument(
  device: RegisteredPrintDevice,
  documentType: PrintDocumentType,
  opts?: { fallbackEnabled?: boolean }
): { ok: true } | { ok: false; error: string; message: string } {
  if (!device.active) {
    return { ok: false, error: 'DEVICE_INACTIVE', message: `Printer ${device.displayName} is inactive.` };
  }
  const fallbackOn = opts?.fallbackEnabled !== false;
  if (fallbackOn) {
    if (device.transport === 'BLUETOOTH' && !String(device.bluetoothName || '').trim()) {
      return {
        ok: false,
        error: 'PRINTER_NAME_MISSING',
        message: 'Bluetooth printer ka naam save nahi hai. Admin: Hardware settings mein printer select karke Save karein.',
      };
    }
    if (device.transport === 'LAN_9100' && !String(device.lanHost || '').trim()) {
      return { ok: false, error: 'PRINTER_HOST_MISSING', message: `LAN printer ${device.displayName} ka IP save nahi hai.` };
    }
    return { ok: true };
  }

  if (documentType === 'KOT') {
    if (device.transport !== 'BLUETOOTH' || device.purpose !== 'KOT_KITCHEN') {
      return {
        ok: false,
        error: 'KOT_ROUTE_LOCK_VIOLATION',
        message: `KOT must print only on the admin-saved Bluetooth kitchen printer; printer fallback is OFF in Hardware settings, cross-fallback to ${device.transport} is not allowed.`,
      };
    }
    if (!String(device.bluetoothName || '').trim()) {
      return {
        ok: false,
        error: 'KOT_PRINTER_NAME_MISSING',
        message: 'KOT printer has no Bluetooth name saved. Admin: Hardware settings mein printer select karke Save karein.',
      };
    }
    return { ok: true };
  }

  // BILL, PRE_BILL, Z_REPORT, DOCUMENT -> USB or COM only (fallback OFF)
  if (device.transport !== 'USB' && device.transport !== 'COM') {
    return {
      ok: false,
      error: 'DOCUMENT_ROUTE_LOCK_VIOLATION',
      message: `${documentType} must print only on attached USB/COM printer; printer fallback is OFF in Hardware settings, cross-fallback to ${device.transport} is not allowed.`,
    };
  }
  if (device.purpose !== 'BILL_DOCUMENT') {
    return {
      ok: false,
      error: 'DEVICE_PURPOSE_MISMATCH',
      message: `Device ${device.displayName} is not bound to BILL_DOCUMENT.`,
    };
  }
  return { ok: true };
}

/**
 * Registers or updates a multi-Bluetooth, multi-USB/COM, LAN 9100, or WAN Relay device.
 * Fallback ON (default): koi purpose/transport lock nahi — bill printer
 * Bluetooth/LAN par, KOT printer USB par, ek device dono purpose par.
 * Fallback OFF: purane sakht locks. WAN inbound 9100 hamesha mana.
 */
export function registerPrintDevice(
  state: TenantPrinterCoreState,
  params: {
    tenantId: string;
    branchId: string;
    stationId?: string;
    kitchenId?: string;
    stableHardwareId: string;
    displayName: string;
    transport: PrintTransportType;
    purpose: DevicePurpose;
    bluetoothAddress?: string;
    bluetoothName?: string;
    usbVid?: string;
    usbPid?: string;
    comPort?: string;
    lanHost?: string;
    lanPort?: number;
    wanInboundPortForward?: boolean;
    paperWidthMm?: 58 | 80;
    fallbackEnabled?: boolean;
  }
): { ok: true; device: RegisteredPrintDevice } | { ok: false; status: number; error: string; message: string } {
  if (!params.stableHardwareId?.trim() || !params.displayName?.trim()) {
    return { ok: false, status: 400, error: 'INVALID_DEVICE_IDENTITY', message: 'stableHardwareId and displayName are required.' };
  }

  // Never allow WAN inbound port-forwarding of TCP 9100
  if (params.wanInboundPortForward || (params.transport === 'WAN_RELAY' && params.lanPort === 9100 && params.lanHost)) {
    return {
      ok: false,
      status: 400,
      error: 'WAN_INBOUND_PORT_FORWARD_FORBIDDEN',
      message: 'WAN printing is supported only via outbound authenticated relay agent. Never port-forward TCP 9100.',
    };
  }

  const fallbackOn = isPrinterFallbackEnabled(state, params.fallbackEnabled);
  // Admin-saved Bluetooth name is authoritative per kitchen (changeable).
  // Bluetooth device tak pohanchne ke liye naam lazmi hai, purpose jo bhi ho.
  const btUpper = String(params.bluetoothName || '').trim().toUpperCase();
  if (params.transport === 'BLUETOOTH' && !btUpper) {
    return {
      ok: false,
      status: 400,
      error: params.purpose === 'KOT_KITCHEN' ? 'KOT_PRINTER_NAME_MISSING' : 'PRINTER_NAME_MISSING',
      message: 'Bluetooth printer ka naam save karein (Hardware settings).',
    };
  }
  if (!fallbackOn && params.purpose === 'KOT_KITCHEN' && !btUpper) {
    return {
      ok: false,
      status: 400,
      error: 'KOT_PRINTER_NAME_MISSING',
      message: 'KOT kitchen printer ka Bluetooth naam save karein (Hardware settings).',
    };
  }
  if (!fallbackOn && btUpper) {
    const conflict = state.devices.find(
      (d) => d.branchId === params.branchId && d.active &&
        d.stableHardwareId !== params.stableHardwareId.trim() &&
        String(d.bluetoothName || '').trim().toUpperCase() === btUpper &&
        d.purpose !== params.purpose
    );
    if (conflict) {
      return {
        ok: false,
        status: 409,
        error: 'DEVICE_PURPOSE_CONFLICT',
        message: `Bluetooth printer ${params.bluetoothName} pehle se ${conflict.purpose} ke liye saved hai (${conflict.displayName}). Ek device do jagah nahi chal sakta — pehle wahan se change karein.`,
      };
    }
  }

  if (!fallbackOn && params.purpose === 'KOT_KITCHEN' && params.transport !== 'BLUETOOTH') {
    return {
      ok: false,
      status: 400,
      error: 'KOT_TRANSPORT_LOCKED_BLUETOOTH',
      message: 'KOT kitchen printer must use Bluetooth transport.',
    };
  }

  if (!fallbackOn && params.purpose === 'BILL_DOCUMENT' && params.transport !== 'USB' && params.transport !== 'COM') {
    return {
      ok: false,
      status: 400,
      error: 'DOCUMENT_TRANSPORT_LOCKED_USB_COM',
      message: 'Bill/Pre-Bill/Z/Document printer must use attached USB or COM transport.',
    };
  }

  const existing = state.devices.find(
    (d) => d.branchId === params.branchId && d.stableHardwareId === params.stableHardwareId.trim()
  );

  if (existing) {
    // Update bhi wahi setting respect kare: fallback OFF ho to final
    // transport/purpose/name sakht rule se validate ho.
    const finalPurpose = params.purpose;
    const finalTransport = params.transport;
    const finalBtUpper = String(params.bluetoothName ?? existing.bluetoothName ?? '').trim().toUpperCase();
    if (finalTransport === 'BLUETOOTH' && !finalBtUpper) {
      return { ok: false, status: 400, error: 'KOT_PRINTER_NAME_MISSING', message: 'KOT kitchen printer ka Bluetooth naam save karein.' };
    }
    if (!fallbackOn && finalPurpose === 'KOT_KITCHEN' && finalTransport !== 'BLUETOOTH') {
      return { ok: false, status: 400, error: 'KOT_TRANSPORT_LOCKED_BLUETOOTH', message: 'KOT kitchen printer must use Bluetooth transport.' };
    }
    if (!fallbackOn && finalPurpose === 'BILL_DOCUMENT' && finalTransport !== 'USB' && finalTransport !== 'COM') {
      return { ok: false, status: 400, error: 'DOCUMENT_TRANSPORT_LOCKED_USB_COM', message: 'Bill/Pre-Bill/Z/Document printer must use attached USB or COM transport.' };
    }
    existing.transport = finalTransport;
    existing.purpose = finalPurpose;
    existing.displayName = params.displayName.trim();
    existing.stationId = params.stationId ?? existing.stationId;
    existing.kitchenId = params.kitchenId ?? existing.kitchenId;
    existing.bluetoothAddress = params.bluetoothAddress ?? existing.bluetoothAddress;
    existing.bluetoothName = params.bluetoothName ?? existing.bluetoothName;
    existing.usbVid = params.usbVid ?? existing.usbVid;
    existing.usbPid = params.usbPid ?? existing.usbPid;
    existing.comPort = params.comPort ?? existing.comPort;
    existing.lanHost = params.lanHost ?? existing.lanHost;
    existing.lanPort = params.lanPort ?? existing.lanPort;
    existing.active = true;
    return { ok: true, device: existing };
  }

  const device: RegisteredPrintDevice = {
    id: `pdev-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    tenantId: params.tenantId,
    branchId: params.branchId,
    stationId: params.stationId,
    kitchenId: params.kitchenId,
    stableHardwareId: params.stableHardwareId.trim(),
    displayName: params.displayName.trim(),
    transport: params.transport,
    purpose: params.purpose,
    bluetoothAddress: params.bluetoothAddress,
    bluetoothName: params.bluetoothName,
    usbVid: params.usbVid,
    usbPid: params.usbPid,
    comPort: params.comPort,
    lanHost: params.lanHost,
    lanPort: params.transport === 'LAN_9100' ? (params.lanPort || 9100) : undefined,
    transportConnected: false,
    lastConnectedAt: null,
    lastHeartbeatAt: null,
    lastDisconnectReason: 'NEVER_CONNECTED',
    heartbeatTtlSec: state.defaultHeartbeatTtlSec,
    capabilities: {
      paperWidthMm: params.paperWidthMm || 80,
      supportsEscPos: true,
      supportsRasterUrdu: true,
      supportsDrawerKick: params.transport === 'USB' || params.transport === 'COM',
    },
    active: true,
  };
  state.devices.push(device);
  return { ok: true, device };
}

/**
 * Honest connection status:
 * CONNECTED ONLY when fresh heartbeat within TTL AND actual transportConnected === true.
 * Otherwise NOT_CONNECTED with lastConnectedAt and explicit reason.
 */
export function evaluateDeviceLiveStatus(device: RegisteredPrintDevice, nowMs = Date.now()): DeviceLiveStatus {
  if (!device.lastHeartbeatAt) {
    return {
      deviceId: device.id,
      stableHardwareId: device.stableHardwareId,
      displayName: device.displayName,
      transport: device.transport,
      purpose: device.purpose,
      status: 'NOT_CONNECTED',
      lastConnectedAt: device.lastConnectedAt,
      lastHeartbeatAt: null,
      reason: device.lastDisconnectReason || 'NO_HEARTBEAT',
    };
  }
  const ageMs = nowMs - Date.parse(device.lastHeartbeatAt);
  const ttlMs = Math.max(5, device.heartbeatTtlSec) * 1000;
  if (ageMs > ttlMs) {
    return {
      deviceId: device.id,
      stableHardwareId: device.stableHardwareId,
      displayName: device.displayName,
      transport: device.transport,
      purpose: device.purpose,
      status: 'NOT_CONNECTED',
      lastConnectedAt: device.lastConnectedAt,
      lastHeartbeatAt: device.lastHeartbeatAt,
      reason: `STALE_HEARTBEAT (${Math.round(ageMs / 1000)}s ago; TTL ${device.heartbeatTtlSec}s)`,
    };
  }
  if (!device.transportConnected) {
    return {
      deviceId: device.id,
      stableHardwareId: device.stableHardwareId,
      displayName: device.displayName,
      transport: device.transport,
      purpose: device.purpose,
      status: 'NOT_CONNECTED',
      lastConnectedAt: device.lastConnectedAt,
      lastHeartbeatAt: device.lastHeartbeatAt,
      reason: device.lastDisconnectReason || 'TRANSPORT_DISCONNECTED',
    };
  }
  return {
    deviceId: device.id,
    stableHardwareId: device.stableHardwareId,
    displayName: device.displayName,
    transport: device.transport,
    purpose: device.purpose,
    status: 'CONNECTED',
    lastConnectedAt: device.lastConnectedAt,
    lastHeartbeatAt: device.lastHeartbeatAt,
    reason: null,
  };
}

/**
 * Splits order items by kitchen/station for deterministic KOT printing.
 * Produces quantities and Urdu item labels without inventing money totals.
 */
export function splitKotItemsByStation(
  items: Array<Pick<OrderItem, 'itemId' | 'name' | 'urduName' | 'station' | 'qty' | 'note' | 'modifiers'>>
): Array<{ kitchenId: string; kitchenName: string; items: typeof items }> {
  const byStation = new Map<string, typeof items>();
  for (const item of items) {
    const station = String(item.station || 'Kitchen').trim() || 'Kitchen';
    const arr = byStation.get(station) || [];
    arr.push(item);
    byStation.set(station, arr);
  }
  return Array.from(byStation.entries()).map(([station, stationItems]) => ({
    kitchenId: `station-${station.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    kitchenName: station,
    items: stationItems,
  }));
}

/**
 * Enqueues a durable print job with single-print idempotency.
 * - Rejects missing required financial amounts on BILL / PRE_BILL / Z_REPORT (never prints zero).
 * - Enqueuing the same idempotencyKey N times returns the single existing job (never duplicates).
 */
export function enqueueDurablePrintJob(
  state: TenantPrinterCoreState,
  params: {
    tenantId: string;
    branchId: string;
    documentType: PrintDocumentType;
    sourceId: string;
    sourceRevision?: number;
    kitchenId?: string;
    kitchenName?: string;
    targetDeviceId?: string;
    payloadBase64: string;
    copyNumber?: number;
    isReprint?: boolean;
    /** Required for BILL/PRE_BILL/Z_REPORT to enforce Phase 00 zero-silent-zero before rendering/queuing. */
    financialCheck?: { totalPaisa?: unknown };
    fallbackEnabled?: boolean;
  }
): { ok: true; job: DurablePrintJob; deduplicated: boolean } | { ok: false; status: number; error: string; message: string } {
  if (!params.payloadBase64 || typeof params.payloadBase64 !== 'string') {
    return { ok: false, status: 400, error: 'EMPTY_PAYLOAD', message: 'Rendered print payload (base64) is required.' };
  }

  // Block rendering/enqueuing when a required financial amount is missing on monetary documents
  if ((params.documentType === 'BILL' || params.documentType === 'PRE_BILL' || params.documentType === 'Z_REPORT') && params.financialCheck) {
    const check = extractRequiredMoneyPaisa(params.financialCheck.totalPaisa, 'totalPaisa', params.documentType, {
      entityId: params.sourceId,
    });
    if (!check.ok) {
      return {
        ok: false,
        status: 422,
        error: check.issues[0].code,
        message: `Blocked ${params.documentType} print job: ${check.issues[0].message}`,
      };
    }
  }

  // Validate explicit target device if provided
  if (params.targetDeviceId) {
    const dev = state.devices.find((d) => d.id === params.targetDeviceId && d.branchId === params.branchId);
    if (!dev) {
      return { ok: false, status: 404, error: 'TARGET_DEVICE_NOT_FOUND', message: 'Target printer device not found in this branch.' };
    }
    const routeCheck = isDeviceAuthorizedForDocument(dev, params.documentType, { fallbackEnabled: isPrinterFallbackEnabled(state, params.fallbackEnabled) });
    if (!routeCheck.ok) {
      return { ok: false, status: 403, error: routeCheck.error, message: routeCheck.message };
    }
  }

  const rev = Math.max(1, Math.round(params.sourceRevision ?? 1));
  const copyNo = Math.max(1, Math.round(params.copyNumber ?? 1));
  const allowedTransport = resolveLockedRouteForDocument(params.documentType);
  const kitchenPart = params.kitchenId || 'default';
  const idempotencyKey = `${params.tenantId}:${params.branchId}:${params.documentType}:${params.sourceId}:r${rev}:${kitchenPart}:c${copyNo}`;

  const existing = state.jobs.find((j) => j.idempotencyKey === idempotencyKey);
  if (existing) {
    return { ok: true, job: existing, deduplicated: true };
  }

  const nowIso = new Date().toISOString();
  const payloadHash = sha256Hex(Buffer.from(params.payloadBase64, 'base64'));
  const job: DurablePrintJob = {
    id: `pjob-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    tenantId: params.tenantId,
    branchId: params.branchId,
    documentType: params.documentType,
    sourceId: params.sourceId,
    sourceRevision: rev,
    kitchenId: params.kitchenId,
    kitchenName: params.kitchenName,
    targetDeviceId: params.targetDeviceId,
    primaryDeviceId: params.targetDeviceId,
    printerFallbackEnabled: isPrinterFallbackEnabled(state, params.fallbackEnabled),
    allowedTransport,
    idempotencyKey,
    payloadHash,
    payloadBase64: params.payloadBase64,
    copyNumber: copyNo,
    isReprint: Boolean(params.isReprint || copyNo > 1),
    state: 'QUEUED',
    attempts: 0,
    maxAttempts: 5,
    createdAt: nowIso,
    updatedAt: nowIso,
    attemptLogs: [],
  };
  state.jobs.push(job);
  return { ok: true, job, deduplicated: false };
}

/**
 * Releases expired claims safely:
 * - If lease expired BEFORE sendIntentAt -> returns to QUEUED (safe retry).
 * - If lease expired AFTER sendIntentAt -> enters UNKNOWN (uncertain physical output; requires operator review, NEVER auto-resends!).
 */
export function sweepExpiredPrintLeases(state: TenantPrinterCoreState, nowMs = Date.now()): void {
  const nowIso = new Date(nowMs).toISOString();
  for (const job of state.jobs) {
    if ((job.state === 'CLAIMED' || job.state === 'SENDING') && job.leaseExpiresAt && Date.parse(job.leaseExpiresAt) <= nowMs) {
      if (job.sendIntentAt) {
        job.state = 'UNKNOWN';
        job.lastError = 'Lease expired after physical send intent was recorded; physical print outcome is UNKNOWN and requires operator review.';
        job.attemptLogs.push({
          attemptNumber: job.attempts,
          stationId: job.claimedBy,
          deviceId: job.targetDeviceId,
          outcome: 'UNKNOWN',
          errorMessage: job.lastError,
          createdAt: nowIso,
        });
      } else {
        job.state = 'QUEUED';
        job.lastError = 'Claim lease expired before physical send; returned to queue safely.';
      }
      job.leaseToken = undefined;
      job.claimedBy = undefined;
      job.claimedAt = undefined;
      job.leaseExpiresAt = undefined;
      job.updatedAt = nowIso;
    }
  }
}

/**
 * Atomic station/agent claim:
 * - Owner-set primary device CONNECTED ho to wahi claim hota hai.
 * - Primary offline ho aur fallback ON (default) ho to doosra
 *   connected printer (Bluetooth/USB/LAN) claim karta hai; job par
 *   usedFallback + printer naam/transport record hota hai.
 * - Fallback OFF ho to purana sakht rule: sirf primary, warna job
 *   QUEUED rehta hai ZERO attempt increment ke sath.
 * - UNKNOWN (aadha print mumkin) job kabhi auto claim nahi hota.
 */
export function claimNextPrintJob(
  state: TenantPrinterCoreState,
  params: {
    branchId: string;
    stationId: string;
    connectedDeviceIds: string[];
    nowMs?: number;
    fallbackEnabled?: boolean;
  }
): { job: DurablePrintJob | null; waitingReason?: string } {
  const nowMs = params.nowMs ?? Date.now();
  sweepExpiredPrintLeases(state, nowMs);
  const fallbackOn = isPrinterFallbackEnabled(state, params.fallbackEnabled);

  const connectedSet = new Set(params.connectedDeviceIds);
  let waitingReason: string | undefined;

  for (const job of state.jobs) {
    if (job.branchId !== params.branchId || job.state !== 'QUEUED') continue;

    const branchDevices = state.devices.filter((d) => d.branchId === params.branchId && d.active);
    const kitchenMatches = (d: RegisteredPrintDevice): boolean =>
      job.documentType !== 'KOT' || !job.kitchenId || !d.kitchenId || d.kitchenId === job.kitchenId;
    // Primary: explicit target, warna document ka owner-set primary rule
    // (bill/Z USB-COM BILL_DOCUMENT, KOT us kitchen ka Bluetooth).
    const primaryDevices = job.targetDeviceId
      ? branchDevices.filter((d) => d.id === job.targetDeviceId)
      : branchDevices.filter((d) => isPrimaryDeviceForDocument(d, job.documentType) && kitchenMatches(d));
    const primaryIds = new Set(primaryDevices.map((d) => d.id));

    const candidateDevices = branchDevices.filter((d) => {
      if (!isDeviceAuthorizedForDocument(d, job.documentType, { fallbackEnabled: fallbackOn }).ok) return false;
      if (!fallbackOn) {
        if (job.targetDeviceId && d.id !== job.targetDeviceId) return false;
        // Kitchen 1 ka KOT Kitchen 2 ke printer par nahi (fallback OFF).
        if (!kitchenMatches(d)) return false;
      }
      return true;
    });

    const score = (d: RegisteredPrintDevice): number => {
      if (primaryIds.has(d.id)) return 0;
      if (job.documentType === 'KOT' && job.kitchenId && d.kitchenId === job.kitchenId) return 1;
      if (job.documentType === 'KOT' ? d.purpose === 'KOT_KITCHEN' : d.purpose === 'BILL_DOCUMENT') return 2;
      return 3;
    };
    const readyDevice = candidateDevices
      .filter((d) => (connectedSet.has(d.id) || connectedSet.has(d.stableHardwareId)) && evaluateDeviceLiveStatus(d, nowMs).status === 'CONNECTED')
      .sort((a, b) => score(a) - score(b))[0];

    if (!readyDevice) {
      waitingReason = fallbackOn
        ? `${job.documentType} (${job.sourceId}) waiting: primary printer connected nahi hai aur koi fallback printer (Bluetooth/USB/LAN) bhi connected nahi mila — job queued hai.`
        : job.allowedTransport === 'USB_COM'
          ? `${job.documentType} (${job.sourceId}) waiting: attached USB/COM printer is not connected (printer fallback is OFF in Hardware settings).`
          : `KOT (${job.sourceId}) waiting: is kitchen ka saved Bluetooth printer connected nahi hai (printer fallback is OFF in Hardware settings).`;
      // Offline device MUST NOT consume job attempts
      continue;
    }

    const usedFallback = !primaryIds.has(readyDevice.id);
    const leaseToken = `plev-${crypto.randomBytes(12).toString('hex')}`;
    const nowIso = new Date(nowMs).toISOString();
    const leaseExpiresIso = new Date(nowMs + state.defaultClaimLeaseSec * 1000).toISOString();
    job.state = 'CLAIMED';
    job.stationId = params.stationId;
    job.primaryDeviceId = job.primaryDeviceId || primaryDevices[0]?.id;
    job.targetDeviceId = readyDevice.id;
    job.printedOnPrinterName = readyDevice.displayName;
    job.printedOnTransport = readyDevice.transport;
    job.usedFallback = usedFallback;
    job.printerFallbackEnabled = fallbackOn;
    job.leaseToken = leaseToken;
    job.claimedBy = params.stationId;
    job.claimedAt = nowIso;
    job.leaseExpiresAt = leaseExpiresIso;
    job.attempts += 1;
    job.updatedAt = nowIso;
    job.attemptLogs.push({
      attemptNumber: job.attempts,
      stationId: params.stationId,
      deviceId: readyDevice.id,
      printerName: readyDevice.displayName,
      transport: readyDevice.transport,
      usedFallback,
      outcome: 'CLAIMED',
      errorMessage: usedFallback
        ? `Primary printer available nahi tha — fallback printer ${readyDevice.displayName} (${readyDevice.transport}) par print hoga.`
        : undefined,
      createdAt: nowIso,
    });
    return { job };
  }

  return { job: null, waitingReason };
}

/**
 * Persists physical send intent BEFORE writing bytes to the printer.
 */
export function recordPrintSendIntent(
  state: TenantPrinterCoreState,
  params: { jobId: string; leaseToken: string; stationId: string }
): { ok: true; job: DurablePrintJob } | { ok: false; status: number; error: string; message: string } {
  const job = state.jobs.find((j) => j.id === params.jobId);
  if (!job) return { ok: false, status: 404, error: 'PRINT_JOB_NOT_FOUND', message: 'Print job not found.' };
  if (job.state !== 'CLAIMED' || job.leaseToken !== params.leaseToken) {
    return { ok: false, status: 409, error: 'STALE_LEASE_TOKEN', message: 'Claim lease token is stale or does not match active claim.' };
  }
  const nowIso = new Date().toISOString();
  job.state = 'SENDING';
  job.sendIntentAt = nowIso;
  job.updatedAt = nowIso;
  job.attemptLogs.push({
    attemptNumber: job.attempts,
    stationId: params.stationId,
    deviceId: job.targetDeviceId,
    outcome: 'SEND_INTENT',
    createdAt: nowIso,
  });
  return { ok: true, job };
}

/**
 * Acknowledges physical print completion. Rejects stale lease tokens.
 */
export function ackDurablePrintJob(
  state: TenantPrinterCoreState,
  params: { jobId: string; leaseToken: string; stationId: string }
): { ok: true; job: DurablePrintJob } | { ok: false; status: number; error: string; message: string } {
  const job = state.jobs.find((j) => j.id === params.jobId);
  if (!job) return { ok: false, status: 404, error: 'PRINT_JOB_NOT_FOUND', message: 'Print job not found.' };
  if (job.state === 'ACKED') return { ok: true, job };
  if ((job.state !== 'CLAIMED' && job.state !== 'SENDING') || job.leaseToken !== params.leaseToken) {
    return { ok: false, status: 409, error: 'STALE_LEASE_TOKEN', message: 'Cannot acknowledge job with stale or invalid lease token.' };
  }
  const nowIso = new Date().toISOString();
  job.state = 'ACKED';
  job.ackedAt = nowIso;
  job.leaseToken = undefined;
  job.leaseExpiresAt = undefined;
  job.lastError = undefined;
  job.updatedAt = nowIso;
  job.attemptLogs.push({
    attemptNumber: job.attempts,
    stationId: params.stationId,
    deviceId: job.targetDeviceId,
    printerName: job.printedOnPrinterName,
    transport: job.printedOnTransport,
    usedFallback: job.usedFallback,
    outcome: 'ACKED',
    createdAt: nowIso,
  });
  return { ok: true, job };
}

/**
 * Records a print failure or uncertain physical output (UNKNOWN).
 * If printer disconnected before send -> returns to QUEUED without burning attempt.
 * If uncertainPhysicalOutput or sendIntentAt was already recorded -> enters UNKNOWN (requires operator review).
 */
export function failDurablePrintJob(
  state: TenantPrinterCoreState,
  params: { jobId: string; leaseToken: string; stationId: string; error: string; uncertainPhysicalOutput?: boolean; deviceOfflineBeforeSend?: boolean }
): { ok: true; job: DurablePrintJob } | { ok: false; status: number; error: string; message: string } {
  const job = state.jobs.find((j) => j.id === params.jobId);
  if (!job) return { ok: false, status: 404, error: 'PRINT_JOB_NOT_FOUND', message: 'Print job not found.' };
  if ((job.state !== 'CLAIMED' && job.state !== 'SENDING') || job.leaseToken !== params.leaseToken) {
    return { ok: false, status: 409, error: 'STALE_LEASE_TOKEN', message: 'Cannot fail job with stale or invalid lease token.' };
  }
  const nowIso = new Date().toISOString();
  job.lastError = String(params.error || 'Printer write error').slice(0, 300);

  if (params.uncertainPhysicalOutput || job.sendIntentAt) {
    job.state = 'UNKNOWN';
    job.attemptLogs.push({
      attemptNumber: job.attempts,
      stationId: params.stationId,
      deviceId: job.targetDeviceId,
      outcome: 'UNKNOWN',
      errorMessage: job.lastError,
      createdAt: nowIso,
    });
  } else if (params.deviceOfflineBeforeSend) {
    job.attempts = Math.max(0, job.attempts - 1);
    job.state = 'QUEUED';
    job.attemptLogs.push({
      attemptNumber: job.attempts,
      stationId: params.stationId,
      deviceId: job.targetDeviceId,
      outcome: 'SKIPPED_OFFLINE',
      errorMessage: job.lastError,
      createdAt: nowIso,
    });
  } else {
    job.state = job.attempts >= job.maxAttempts ? 'FAILED' : 'QUEUED';
    job.attemptLogs.push({
      attemptNumber: job.attempts,
      stationId: params.stationId,
      deviceId: job.targetDeviceId,
      outcome: 'FAILED',
      errorMessage: job.lastError,
      createdAt: nowIso,
    });
  }

  job.leaseToken = undefined;
  job.claimedBy = undefined;
  job.claimedAt = undefined;
  job.leaseExpiresAt = undefined;
  job.updatedAt = nowIso;
  return { ok: true, job };
}

/**
 * Operator review resolution for UNKNOWN physical print jobs:
 * - CONFIRM_PRINTED -> marks ACKED without reprinting
 * - REQUEUE_EXPLICIT -> marks original UNKNOWN resolved and creates explicit reprint copy
 */
export function resolveUnknownPrintJob(
  state: TenantPrinterCoreState,
  params: { jobId: string; resolution: 'CONFIRM_PRINTED' | 'CREATE_REPRINT'; operatorName: string; note?: string }
): { ok: true; job: DurablePrintJob; reprintJob?: DurablePrintJob } | { ok: false; status: number; error: string; message: string } {
  const job = state.jobs.find((j) => j.id === params.jobId);
  if (!job) return { ok: false, status: 404, error: 'PRINT_JOB_NOT_FOUND', message: 'Print job not found.' };
  if (job.state !== 'UNKNOWN') {
    return { ok: false, status: 409, error: 'JOB_NOT_UNKNOWN', message: `Job ${job.id} is in state ${job.state}, not UNKNOWN.` };
  }
  const nowIso = new Date().toISOString();
  job.resolvedBy = params.operatorName;
  job.resolvedNote = params.note?.trim() || params.resolution;
  job.updatedAt = nowIso;
  job.attemptLogs.push({
    attemptNumber: job.attempts,
    outcome: 'UNKNOWN_RESOLVED',
    errorMessage: `${params.resolution} by ${params.operatorName}`,
    createdAt: nowIso,
  });

  if (params.resolution === 'CONFIRM_PRINTED') {
    job.state = 'ACKED';
    job.ackedAt = nowIso;
    return { ok: true, job };
  }

  job.state = 'CANCELLED';
  const maxCopy = state.jobs
    .filter((j) => j.sourceId === job.sourceId && j.documentType === job.documentType && j.kitchenId === job.kitchenId)
    .reduce((m, j) => Math.max(m, j.copyNumber), job.copyNumber);
  const reprintRes = enqueueDurablePrintJob(state, {
    tenantId: job.tenantId,
    branchId: job.branchId,
    documentType: job.documentType,
    sourceId: job.sourceId,
    sourceRevision: job.sourceRevision,
    kitchenId: job.kitchenId,
    kitchenName: job.kitchenName,
    targetDeviceId: job.primaryDeviceId || job.targetDeviceId,
    payloadBase64: job.payloadBase64,
    copyNumber: maxCopy + 1,
    isReprint: true,
  });
  if (!reprintRes.ok) return reprintRes;
  return { ok: true, job, reprintJob: reprintRes.job };
}

/**
 * Phase 03: Agent Station Enrollment & Heartbeat Mirroring
 */
export function createAgentEnrollmentCode(
  state: TenantPrinterCoreState,
  params: { tenantId: string; branchId: string; stationName: string; createdBy: string; ttlMinutes?: number }
): { code: string; expiresAt: string } {
  const code = `ZB-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const expiresAt = new Date(Date.now() + (params.ttlMinutes ?? 15) * 60 * 1000).toISOString();
  state.enrollmentCodes.push({
    codeHash: sha256Hex(code),
    tenantId: params.tenantId,
    branchId: params.branchId,
    stationName: params.stationName.trim() || 'Cashier Print Station',
    createdBy: params.createdBy,
    expiresAt,
    used: false,
  });
  return { code, expiresAt };
}

export function enrollAgentStation(
  state: TenantPrinterCoreState,
  params: {
    enrollmentCode: string;
    agentVersion?: string;
    osPlatform?: string;
    lanEndpointUrl?: string;
    machineId?: string;
    hostname?: string;
  }
): { ok: true; station: EnrolledAgentStation; agentToken: string; lanSharedSecret: string; reEnrolled: boolean } | { ok: false; status: number; error: string; message: string } {
  const hash = sha256Hex(String(params.enrollmentCode || '').trim().toUpperCase());
  const rec = state.enrollmentCodes.find((c) => c.codeHash === hash);
  if (!rec) {
    return { ok: false, status: 401, error: 'INVALID_ENROLLMENT_CODE', message: 'Enrollment code is not recognised. Generate a new code in Hardware Settings and enter it within 15 minutes.' };
  }
  if (rec.used) {
    return { ok: false, status: 401, error: 'ENROLLMENT_CODE_USED', message: 'This enrollment code has already been used. Generate a new code in Hardware Settings.' };
  }
  if (Date.parse(rec.expiresAt) <= Date.now()) {
    return { ok: false, status: 401, error: 'ENROLLMENT_CODE_EXPIRED', message: 'Enrollment code has expired (codes last 15 minutes). Generate a new code in Hardware Settings and enroll immediately.' };
  }
  rec.used = true;
  const agentToken = `zbagent_${crypto.randomBytes(24).toString('hex')}`;
  const lanSharedSecret = crypto.randomBytes(24).toString('hex');
  const nowIso = new Date().toISOString();
  const machineId = String(params.machineId || '').trim().slice(0, 128) || undefined;
  const hostname = String(params.hostname || '').trim().slice(0, 128) || undefined;
  // P08 station identity: the same PC re-enrolling (reinstall, token
  // rotation) reuses its station record instead of piling up duplicate
  // stations that split print ownership and status.
  const existing = machineId
    ? state.stations.find(
        (s) => s.machineId === machineId && s.tenantId === rec.tenantId && s.branchId === rec.branchId
      )
    : undefined;
  if (existing) {
    existing.stationName = rec.stationName;
    existing.tokenHash = sha256Hex(agentToken);
    existing.lanSharedSecret = lanSharedSecret;
    existing.status = 'ENROLLED';
    existing.revokedAt = undefined;
    if (params.lanEndpointUrl) existing.lanEndpointUrl = params.lanEndpointUrl;
    existing.hostname = hostname || existing.hostname;
    existing.agentVersion = params.agentVersion || existing.agentVersion;
    existing.osPlatform = params.osPlatform || existing.osPlatform;
    existing.lastHeartbeatAt = nowIso;
    existing.enrolledAt = nowIso;
    return { ok: true, station: existing, agentToken, lanSharedSecret, reEnrolled: true };
  }
  const station: EnrolledAgentStation = {
    id: `stn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    tenantId: rec.tenantId,
    branchId: rec.branchId,
    stationName: rec.stationName,
    tokenHash: sha256Hex(agentToken),
    lanSharedSecret,
    status: 'ENROLLED',
    lanEndpointUrl: params.lanEndpointUrl,
    machineId,
    hostname,
    agentVersion: params.agentVersion || '1.0.0',
    osPlatform: params.osPlatform || 'win32',
    heartbeatTtlSec: state.defaultHeartbeatTtlSec,
    lastHeartbeatAt: nowIso,
    enrolledAt: nowIso,
  };
  state.stations.push(station);
  return { ok: true, station, agentToken, lanSharedSecret, reEnrolled: false };
}

export function authenticateAgentStation(
  state: TenantPrinterCoreState,
  agentToken: string
): EnrolledAgentStation | null {
  if (!agentToken) return null;
  const hash = sha256Hex(agentToken.trim());
  const stn = state.stations.find((s) => s.tokenHash === hash && s.status === 'ENROLLED');
  return stn || null;
}

export function processAgentHeartbeat(
  state: TenantPrinterCoreState,
  params: {
    station: EnrolledAgentStation;
    devices: Array<{
      stableHardwareId: string;
      displayName: string;
      transport: PrintTransportType;
      purpose: DevicePurpose;
      bluetoothName?: string;
      bluetoothAddress?: string;
      comPort?: string;
      connected: boolean;
      disconnectReason?: string;
    }>;
    nowMs?: number;
  }
): { ok: true; mirroredDevices: DeviceLiveStatus[] } {
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  params.station.lastHeartbeatAt = nowIso;

  const mirroredDevices: DeviceLiveStatus[] = [];
  for (const rep of params.devices) {
    // Register if newly reported (fallback setting respect hoti hai)
    const reg = registerPrintDevice(state, {
      tenantId: params.station.tenantId,
      branchId: params.station.branchId,
      stationId: params.station.id,
      stableHardwareId: rep.stableHardwareId,
      displayName: rep.displayName,
      transport: rep.transport,
      purpose: rep.purpose,
      bluetoothName: rep.bluetoothName,
      bluetoothAddress: rep.bluetoothAddress,
      comPort: rep.comPort,
    });
    if (!reg.ok) continue;
    const dev = reg.device;
    dev.stationId = params.station.id;
    dev.lastHeartbeatAt = nowIso;
    dev.transportConnected = Boolean(rep.connected);
    if (rep.connected) {
      dev.lastConnectedAt = nowIso;
      dev.lastDisconnectReason = null;
    } else {
      dev.lastDisconnectReason = rep.disconnectReason || 'DISCONNECTED';
    }
    mirroredDevices.push(evaluateDeviceLiveStatus(dev, nowMs));
  }

  return { ok: true, mirroredDevices };
}
