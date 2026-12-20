/**
 * Windows Print Agent — Persistent Printer Transport Manager + Fallback
 * Publisher: Rektrs (Private) Limited
 *
 * Owns physical owner-assigned USB, Bluetooth and private LAN 9100 connections:
 * - Persistent Bluetooth connection with exponential-backoff auto-reconnect after Windows sleep/disconnect.
 * - Owner slot assignment is tried FIRST for every job (Bill / Kitchen 1
 *   KOT / Kitchen 2 KOT; USB/Bluetooth/LAN as the owner set them).
 * - Printer Fallback (owner order 2026-12-18 18:46 PKT, default ON, GUI
 *   ON/OFF): if the owner-slot printer is off / not found / cannot be
 *   opened before any byte is sent, the job prints on another available
 *   printer — Bill on Bluetooth, KOT on USB included. Every attempt is
 *   reported so job/log/GUI show which printer printed and whether it was
 *   fallback.
 * - Duplicate protection: fallback happens ONLY on a provably NOT_SENT
 *   outcome. A write that may have partially printed is UNKNOWN and is
 *   never resent in full to another printer.
 * - Never falls back to Windows OS/PDF print dialog.
 * - Honest connection state: CONNECTED only when transport handle is actually open/verified.
 */

import net from 'node:net';
import fs from 'node:fs';
import {
  type AgentDocumentType,
  type AgentPrinterDescriptor,
  describePrinter,
  isPrivateIpv4Address,
  printerDeviceKey,
  slotPreferenceOrder,
  validateAgentPrinterBinding,
  validateAgentRouteForJob,
  slotOfPrinter,
  type AgentPrinterSlot,
} from './routing-policy.js';

export interface TransportRuntimeStatus {
  stableHardwareId: string;
  displayName: string;
  transport: AgentPrinterDescriptor['transport'];
  purpose: AgentPrinterDescriptor['purpose'];
  bluetoothName?: string;
  bluetoothAddress?: string;
  comPort?: string;
  lanHost?: string;
  slot?: AgentPrinterSlot | null;
  enabled?: boolean;
  connected: boolean;
  lastConnectedAt: string | null;
  disconnectReason: string | null;
  reconnectAttempts: number;
}

export interface LowLevelTransportDriver {
  probe(printer: AgentPrinterDescriptor): Promise<{ connected: boolean; reason?: string }>;
  write(printer: AgentPrinterDescriptor, payload: Buffer): Promise<void>;
  /** Close a persistent connection (slot re-assigned / agent stopping). */
  release?(printer: AgentPrinterDescriptor): Promise<void>;
}

/**
 * Outcome of a failed physical write:
 * - NOT_SENT: provably no byte reached the printer (port missing/busy,
 *   connection refused/timed out before connect). Safe to fall back to
 *   another printer or to retry later.
 * - UNKNOWN: bytes may have partially printed. NEVER resend the full job
 *   to another printer; the operator verifies the paper first.
 */
export type PrintWriteOutcome = 'NOT_SENT' | 'UNKNOWN';

export class PrintWriteError extends Error {
  readonly outcome: PrintWriteOutcome;
  readonly code: string;
  attempts: PrintAttemptRecord[] = [];
  preferredSlot: AgentPrinterSlot | null = null;
  fallbackEnabled = true;

  constructor(code: string, message: string, outcome: PrintWriteOutcome) {
    super(message);
    this.name = 'PrintWriteError';
    this.code = code;
    this.outcome = outcome;
  }
}

/** Error codes that happen before any byte can be sent (open/connect phase). */
const NOT_SENT_CODES = new Set([
  'ENOENT', 'ENOTDIR', 'ENODEV', 'EACCES', 'EPERM', 'EBUSY',
  'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'EADDRNOTAVAIL',
  'COM_PORT_NOT_CONFIGURED', 'WAN_9100_FORBIDDEN', 'PRINTER_NOT_CONNECTED',
  'LAN_9100_CONNECT_TIMEOUT', 'NO_PRINTER_AVAILABLE', 'COM_OPEN_TIMEOUT',
]);

export function classifyWriteError(err: unknown): PrintWriteError {
  if (err instanceof PrintWriteError) return err;
  const code = String((err as NodeJS.ErrnoException)?.code || '');
  const message = (err as Error)?.message || 'Transport write failed';
  if (code && NOT_SENT_CODES.has(code)) return new PrintWriteError(code, message, 'NOT_SENT');
  if (NOT_SENT_CODES.has(message)) return new PrintWriteError(message, message, 'NOT_SENT');
  // Conservative default: an unclassified write failure may have printed
  // partially, so it must not trigger a full reprint elsewhere.
  return new PrintWriteError(code || 'WRITE_FAILED_UNKNOWN', message, 'UNKNOWN');
}

/**
 * Production Windows transport driver:
 * - USB / COM / Bluetooth RFCOMM SPP virtual COM port (e.g. \\.\COM5) via direct device file write.
 * - LAN 9100 via raw TCP socket to private RFC1918 IP only.
 * Both are phase-aware: open/connect failures are NOT_SENT (fallback-safe);
 * failures after bytes start flowing are UNKNOWN (never auto-reprinted).
 */
/**
 * Persistent per-port COM handles (v1.3.1, Assad report 2026-12-20:
 * two Bluetooth printers could not stay connected at the same time).
 * Root cause: every print opened the COM port, wrote and CLOSED it, and
 * the probe only checked the port name existed — so no Bluetooth
 * connection was ever held open, each job paid a fresh RFCOMM connect,
 * and closing one job's port dropped that printer while the sequential
 * queue kept the second printer waiting behind the first.
 * Now each distinct COM port (each Bluetooth/USB printer) keeps its own
 * open handle: two Bluetooth printers stay connected together, writes
 * to different printers run in parallel, writes to the SAME printer are
 * serialized per port so bytes never interleave.
 */
interface PortConnection {
  promise: Promise<fs.promises.FileHandle>;
  handle: fs.promises.FileHandle | null;
  /** OS error code of the last failed open (EBUSY/EACCES/...), so the
   *  GUI can say "another driver is holding this printer" instead of a
   *  generic not-connected. */
  lastErrorCode: string;
}
const portConnections = new Map<string, PortConnection>();
const portWriteChains = new Map<string, Promise<void>>();

function devicePathFor(portName: string): string {
  return process.platform === 'win32' ? `\\\\.\\${portName}` : portName;
}

function openPort(portName: string): PortConnection {
  const key = portName.trim().toUpperCase();
  let conn = portConnections.get(key);
  if (conn) return conn;
  conn = { handle: null, lastErrorCode: '', promise: null as unknown as Promise<fs.promises.FileHandle> };
  conn.promise = fs.promises.open(devicePathFor(key), 'r+').then(
    (handle) => { conn!.handle = handle; return handle; },
    (err) => {
      conn!.lastErrorCode = String((err as NodeJS.ErrnoException)?.code || '');
      if (portConnections.get(key) === conn) portConnections.delete(key);
      throw err;
    },
  );
  portConnections.set(key, conn);
  return conn;
}

async function releasePort(portName: string): Promise<void> {
  const key = portName.trim().toUpperCase();
  const conn = portConnections.get(key);
  portConnections.delete(key);
  if (!conn) return;
  if (conn.handle) {
    await conn.handle.close().catch(() => undefined);
    return;
  }
  // Still connecting (Bluetooth open can take tens of seconds): do not
  // block agent stop / slot reassignment on it. Close the handle the
  // moment it lands so it cannot hold the printer afterwards.
  void conn.promise.then(
    (handle) => handle.close().catch(() => undefined),
    () => undefined,
  );
}

/** Race a promise against a timeout; the loser can never reject unhandled. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | 'TIMEOUT'> {
  promise.catch(() => undefined);
  return Promise.race([
    promise,
    new Promise<'TIMEOUT'>((resolve) => setTimeout(() => resolve('TIMEOUT'), ms)),
  ]);
}

export function createWindowsTransportDriver(options?: {
  /** Max wait for a COM/Bluetooth port to open before NOT_SENT. */
  openTimeoutMs?: number;
  /** Max wait for one write chunk before UNKNOWN (may have printed). */
  writeTimeoutMs?: number;
}): LowLevelTransportDriver {
  const openTimeoutMs = options?.openTimeoutMs ?? 15000;
  const writeTimeoutMs = options?.writeTimeoutMs ?? 30000;
  return {
  async probe(printer: AgentPrinterDescriptor): Promise<{ connected: boolean; reason?: string }> {
    if (printer.transport === 'LAN_9100') {
      if (!printer.lanHost || !isPrivateIpv4Address(printer.lanHost)) {
        return { connected: false, reason: 'WAN_9100_FORBIDDEN' };
      }
      const port = printer.lanPort || 9100;
      return new Promise((resolve) => {
        const socket = net.createConnection({ host: printer.lanHost!, port, timeout: 2500 });
        socket.once('connect', () => {
          socket.destroy();
          resolve({ connected: true });
        });
        socket.once('timeout', () => {
          socket.destroy();
          resolve({ connected: false, reason: 'LAN_9100_TIMEOUT' });
        });
        socket.once('error', (err) => {
          socket.destroy();
          resolve({ connected: false, reason: `LAN_9100_ERROR:${err.message}` });
        });
      });
    }

    // USB / COM / Bluetooth RFCOMM COM port: CONNECTED means this
    // printer's own handle is open. Opening a Bluetooth COM port is
    // what establishes the RFCOMM link; the handle then stays open so
    // two Bluetooth printers remain connected at the same time.
    const portName = printer.comPort?.trim();
    if (!portName) {
      return { connected: false, reason: 'COM_PORT_NOT_CONFIGURED' };
    }
    const conn = openPort(portName);
    if (conn.handle) return { connected: true };
    const outcome = await Promise.race([
      conn.promise.then(() => 'connected' as const, () => 'failed' as const),
      new Promise<'connecting'>((resolve) => setTimeout(() => resolve('connecting'), 6000)),
    ]);
    if (outcome === 'connected') return { connected: true };
    if (outcome === 'connecting') return { connected: false, reason: 'CONNECTING' };
    // Keep the real OS code (EBUSY/EACCES = driver claimed, ENOENT =
    // port gone) so connector health can give the right guidance.
    return { connected: false, reason: conn.lastErrorCode ? `${conn.lastErrorCode}:${portName}` : `PORT_UNAVAILABLE:${portName}` };
  },

  async write(printer: AgentPrinterDescriptor, payload: Buffer): Promise<void> {
    if (printer.transport === 'LAN_9100') {
      if (!printer.lanHost || !isPrivateIpv4Address(printer.lanHost)) {
        throw new PrintWriteError('WAN_9100_FORBIDDEN', 'WAN_9100_FORBIDDEN', 'NOT_SENT');
      }
      const port = printer.lanPort || 9100;
      await new Promise<void>((resolve, reject) => {
        let connected = false;
        const socket = net.createConnection({ host: printer.lanHost!, port, timeout: 5000 });
        socket.once('connect', () => {
          connected = true;
          socket.write(payload, (err) => {
            if (err) {
              socket.destroy();
              reject(new PrintWriteError('LAN_9100_WRITE_FAILED', `LAN_9100_WRITE_FAILED: ${err.message}`, 'UNKNOWN'));
            } else {
              socket.end(() => resolve());
            }
          });
        });
        socket.once('timeout', () => {
          socket.destroy();
          reject(connected
            ? new PrintWriteError('LAN_9100_WRITE_TIMEOUT', 'LAN_9100_WRITE_TIMEOUT', 'UNKNOWN')
            : new PrintWriteError('LAN_9100_CONNECT_TIMEOUT', 'LAN_9100_CONNECT_TIMEOUT', 'NOT_SENT'));
        });
        socket.once('error', (err) => {
          socket.destroy();
          reject(connected
            ? new PrintWriteError('LAN_9100_WRITE_FAILED', `LAN_9100_WRITE_FAILED: ${err.message}`, 'UNKNOWN')
            : classifyWriteError(err));
        });
      });
      return;
    }

    const portName = printer.comPort?.trim();
    if (!portName) throw new PrintWriteError('COM_PORT_NOT_CONFIGURED', 'COM_PORT_NOT_CONFIGURED', 'NOT_SENT');
    const key = portName.toUpperCase();
    // Serialize writes to THIS printer only; another printer's chain is
    // independent, so Bill (Bluetooth 1) and KOT (Bluetooth 2) print at
    // the same time without disconnecting each other.
    const previous = portWriteChains.get(key) ?? Promise.resolve();
    let releaseChain!: () => void;
    const mine = new Promise<void>((resolve) => { releaseChain = resolve; });
    portWriteChains.set(key, previous.then(() => mine));
    await previous;
    try {
      let handle: fs.promises.FileHandle;
      try {
        // A Bluetooth open can hang for a very long time when the
        // printer is off; without a bound the whole queue lane (and
        // Printer Fallback) waits behind it forever. Nothing has been
        // sent at open time, so a timeout is safely NOT_SENT. If the
        // open lands later the handle simply stays connected.
        const opened = await withTimeout(openPort(key).promise, openTimeoutMs);
        if (opened === 'TIMEOUT') {
          throw new PrintWriteError('COM_OPEN_TIMEOUT', `COM_OPEN_TIMEOUT:${key}`, 'NOT_SENT');
        }
        handle = opened;
      } catch (err) {
        // Open phase: printer off / port gone / busy — nothing was sent.
        throw classifyWriteError(err);
      }
      try {
        let written = 0;
        while (written < payload.length) {
          // Printer off / out of paper / buffer full mid-job can stall
          // a COM write forever; bound it. Bytes may already have
          // printed, so a stall is UNKNOWN and never auto-reprinted.
          const result = await withTimeout(
            handle.write(payload, written, payload.length - written),
            writeTimeoutMs,
          );
          if (result === 'TIMEOUT') {
            throw new PrintWriteError('COM_WRITE_TIMEOUT', `COM_WRITE_TIMEOUT:${key}`, 'UNKNOWN');
          }
          const { bytesWritten } = result;
          if (bytesWritten <= 0) {
            throw new PrintWriteError('COM_WRITE_STALLED', `COM_WRITE_STALLED:${key}`, 'UNKNOWN');
          }
          written += bytesWritten;
        }
        // Handle stays OPEN: the Bluetooth link stays connected for the
        // next job and does not disturb the other printer.
      } catch (err) {
        // Write phase failed: drop the handle so the next probe/write
        // reconnects cleanly instead of reusing a dead link. Not awaited:
        // closing a handle with a stalled write pending can itself hang.
        void releasePort(key);
        throw err instanceof PrintWriteError
          ? err
          : new PrintWriteError(
              String((err as NodeJS.ErrnoException)?.code || 'COM_WRITE_FAILED'),
              `COM_WRITE_FAILED:${key}: ${(err as Error)?.message || err}`,
              'UNKNOWN'
            );
      }
    } finally {
      releaseChain();
    }
  },

  async release(printer: AgentPrinterDescriptor): Promise<void> {
    if (printer.transport !== 'LAN_9100' && printer.comPort) {
      await releasePort(printer.comPort);
    }
  },
  };
}

export const defaultWindowsTransportDriver: LowLevelTransportDriver = createWindowsTransportDriver();

export interface PrintCandidate {
  printer: AgentPrinterDescriptor;
  slot: AgentPrinterSlot;
  /** True when this is not the owner-assigned slot for the job. */
  isFallback: boolean;
  /** Why this candidate is a fallback (empty for the owner slot). */
  reason: string;
}

export interface UnavailableSlot {
  slot: AgentPrinterSlot;
  displayName: string;
  reason: string;
}

export interface PrintRoute {
  preferredSlot: AgentPrinterSlot;
  fallbackEnabled: boolean;
  candidates: PrintCandidate[];
  unavailable: UnavailableSlot[];
}

export interface PrintAttemptRecord {
  slot: AgentPrinterSlot;
  printerLabel: string;
  isFallback: boolean;
  outcome: 'PRINTED' | PrintWriteOutcome;
  error?: string;
  at: string;
}

export interface PrintWithFallbackResult {
  printer: AgentPrinterDescriptor;
  slot: AgentPrinterSlot;
  printerLabel: string;
  preferredSlot: AgentPrinterSlot;
  fallbackUsed: boolean;
  fallbackEnabled: boolean;
  attempts: PrintAttemptRecord[];
  unavailable: UnavailableSlot[];
}

export class PrinterTransportManager {
  private readonly printers = new Map<string, AgentPrinterDescriptor>();
  private readonly statuses = new Map<string, TransportRuntimeStatus>();
  private readonly driver: LowLevelTransportDriver;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private onStatusChange?: (statuses: TransportRuntimeStatus[]) => void;
  private fallbackEnabled: boolean;
  private lastProbeAt = 0;
  private probeInFlight: Promise<TransportRuntimeStatus[]> | null = null;
  /** Per-device write serialization; different devices print in parallel. */
  private readonly deviceWriteChains = new Map<string, Promise<void>>();

  constructor(options?: {
    driver?: LowLevelTransportDriver;
    onStatusChange?: (statuses: TransportRuntimeStatus[]) => void;
    /** Printer Fallback; default ON (owner order 2026-12-18 18:46 PKT). */
    fallbackEnabled?: boolean;
  }) {
    this.driver = options?.driver ?? defaultWindowsTransportDriver;
    this.onStatusChange = options?.onStatusChange;
    this.fallbackEnabled = options?.fallbackEnabled !== false;
  }

  isFallbackEnabled(): boolean {
    return this.fallbackEnabled;
  }

  setFallbackEnabled(enabled: boolean): void {
    this.fallbackEnabled = enabled;
  }

  registerPrinter(printer: AgentPrinterDescriptor): { ok: true } | { ok: false; error: string; message: string } {
    const check = validateAgentPrinterBinding(printer);
    if (!check.ok) return check;
    const previousPrinter = this.printers.get(printer.stableHardwareId);
    const deviceChanged = !!previousPrinter
      && printerDeviceKey(previousPrinter) !== printerDeviceKey(printer);
    if (previousPrinter && deviceChanged) {
      // Slot moved to another device: close the old persistent link so
      // it cannot hold that printer (or block its new slot) — unless
      // another slot still uses that same device (single printer mapped
      // to several slots), where closing it would flap the live link.
      const oldKey = printerDeviceKey(previousPrinter);
      const stillUsed = [...this.printers.values()].some(
        (p) => p.stableHardwareId !== printer.stableHardwareId && printerDeviceKey(p) === oldKey,
      );
      if (!stillUsed) void this.driver.release?.(previousPrinter).catch(() => undefined);
    }
    this.printers.set(printer.stableHardwareId, printer);
    if (!this.statuses.has(printer.stableHardwareId)) {
      this.statuses.set(printer.stableHardwareId, {
        stableHardwareId: printer.stableHardwareId,
        displayName: printer.displayName,
        transport: printer.transport,
        purpose: printer.purpose,
        bluetoothName: printer.bluetoothName,
        bluetoothAddress: printer.bluetoothAddress,
        comPort: printer.comPort,
        lanHost: printer.lanHost,
        slot: slotOfPrinter(printer),
        enabled: printer.enabled !== false,
        connected: false,
        lastConnectedAt: null,
        disconnectReason: 'INITIALIZING',
        reconnectAttempts: 0,
      });
    } else {
      const current = this.statuses.get(printer.stableHardwareId)!;
      current.displayName = printer.displayName;
      current.transport = printer.transport;
      current.purpose = printer.purpose;
      current.bluetoothName = printer.bluetoothName;
      current.bluetoothAddress = printer.bluetoothAddress;
      current.comPort = printer.comPort;
      current.lanHost = printer.lanHost;
      current.slot = slotOfPrinter(printer);
      current.enabled = printer.enabled !== false;
      if (deviceChanged) {
        // Honest badge: the old device's CONNECTED must not carry over
        // to the newly assigned printer before it is probed.
        current.connected = false;
        current.disconnectReason = 'INITIALIZING';
      }
    }
    return { ok: true };
  }

  getStatuses(): TransportRuntimeStatus[] {
    return Array.from(this.statuses.values());
  }

  /**
   * Probes all registered printers (USB/COM, Bluetooth, LAN 9100)
   * and updates live connection state. Triggers auto-reconnect tracking on drop.
   */
  async probeAll(): Promise<TransportRuntimeStatus[]> {
    // Coalesce overlapping probes: the 5s reconnect loop, a print-job
    // re-probe and a GUI reconnect can otherwise run probeAll at the
    // same time (a Bluetooth probe alone can take 6s), flapping the
    // statuses and double-counting reconnect attempts.
    if (this.probeInFlight) return this.probeInFlight;
    const run = this.probeAllOnce();
    this.probeInFlight = run;
    try {
      return await run;
    } finally {
      if (this.probeInFlight === run) this.probeInFlight = null;
    }
  }

  private async probeAllOnce(): Promise<TransportRuntimeStatus[]> {
    this.lastProbeAt = Date.now();
    let changed = false;
    await Promise.all(
      Array.from(this.printers.entries()).map(async ([hwId, printer]) => {
        const current = this.statuses.get(hwId)!;
        const prevConnected = current.connected;
        if (printer.enabled === false) {
          current.connected = false;
          current.disconnectReason = 'SLOT_OFF';
        } else {
          try {
            const res = await this.driver.probe(printer);
            if (res.connected) {
              current.connected = true;
              current.lastConnectedAt = new Date().toISOString();
              current.disconnectReason = null;
              current.reconnectAttempts = 0;
            } else {
              current.connected = false;
              current.disconnectReason = res.reason || 'DISCONNECTED';
              current.reconnectAttempts += 1;
            }
          } catch (err) {
            current.connected = false;
            current.disconnectReason = (err as Error)?.message || 'PROBE_ERROR';
            current.reconnectAttempts += 1;
          }
        }
        if (prevConnected !== current.connected) changed = true;
      })
    );
    const list = this.getStatuses();
    if (changed && this.onStatusChange) {
      this.onStatusChange(list);
    }
    return list;
  }

  /**
   * Called on Windows power-resume (sleep/wake) or Bluetooth radio recovery
   * to force immediate reconnection of the assigned printers.
   */
  async notifySystemResume(): Promise<TransportRuntimeStatus[]> {
    return this.probeAll();
  }

  startAutoReconnectLoop(intervalMs = 5000): void {
    this.stopAutoReconnectLoop();
    this.reconnectTimer = setInterval(() => {
      void this.probeAll();
    }, intervalMs);
  }

  stopAutoReconnectLoop(): void {
    if (this.reconnectTimer) {
      clearInterval(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  /** Close every persistent printer connection (agent stopping). */
  async releaseAll(): Promise<void> {
    this.stopAutoReconnectLoop();
    await Promise.all(
      Array.from(this.printers.values()).map((p) => this.driver.release?.(p).catch(() => undefined)),
    );
    for (const status of this.statuses.values()) {
      status.connected = false;
      status.disconnectReason = 'AGENT_STOPPED';
    }
  }

  private printerForSlot(slot: AgentPrinterSlot): AgentPrinterDescriptor | null {
    for (const printer of this.printers.values()) {
      if (slotOfPrinter(printer) === slot) return printer;
    }
    return null;
  }

  /**
   * Ordered print route for a job: owner-assigned slot first, then (only
   * when Printer Fallback is ON) the other available printers. Candidates
   * are enabled, validly bound and currently connected; the same physical
   * device assigned to two slots appears only once. Unavailable slots are
   * reported with reasons so logs/GUI can say why fallback happened.
   */
  resolvePrintRoute(
    documentType: AgentDocumentType,
    kitchenId?: string,
    kitchenName?: string,
    preferredSlotOverride?: AgentPrinterSlot
  ): PrintRoute {
    const norm = (v?: string) => (v || '').trim().toLowerCase();
    let order = slotPreferenceOrder(documentType);
    let kitchenUnmatched = false;

    if (documentType === 'KOT' && (norm(kitchenId) || norm(kitchenName))) {
      const kitchens = (['KOT1', 'KOT2'] as AgentPrinterSlot[])
        .map((slot) => this.printerForSlot(slot))
        .filter((p): p is AgentPrinterDescriptor => !!p && p.enabled !== false);
      const match = kitchens.find(
        (p) =>
          (norm(kitchenId) && norm(p.kitchenId) === norm(kitchenId)) ||
          (norm(kitchenName) && norm(p.kitchenName) === norm(kitchenName))
      );
      if (match) {
        const matchedSlot = slotOfPrinter(match)!;
        order = [matchedSlot, ...order.filter((s) => s !== matchedSlot)];
      } else if (kitchens.some((p) => norm(p.kitchenId) || norm(p.kitchenName))) {
        // Owner named the kitchens and this KOT's kitchen matches none.
        kitchenUnmatched = true;
      }
    }
    if (preferredSlotOverride) {
      order = [preferredSlotOverride, ...order.filter((s) => s !== preferredSlotOverride)];
    }
    const preferredSlot = order[0];

    const candidates: PrintCandidate[] = [];
    const unavailable: UnavailableSlot[] = [];
    const seenDevices = new Set<string>();

    for (const slot of order) {
      const printer = this.printerForSlot(slot);
      // A KOT whose named kitchen matches no owner slot is fallback
      // wherever it prints, so the job/log never claim a normal route.
      const isFallback = slot !== preferredSlot || (kitchenUnmatched && !preferredSlotOverride);
      if (!printer) {
        unavailable.push({ slot, displayName: slot, reason: 'SLOT_NOT_SET' });
        continue;
      }
      if (printer.enabled === false) {
        unavailable.push({ slot, displayName: printer.displayName, reason: 'SLOT_OFF' });
        continue;
      }
      const binding = validateAgentPrinterBinding(printer);
      if (!binding.ok) {
        unavailable.push({ slot, displayName: printer.displayName, reason: binding.error });
        continue;
      }
      const status = this.statuses.get(printer.stableHardwareId);
      if (!status?.connected) {
        unavailable.push({
          slot,
          displayName: printer.displayName,
          reason: status?.disconnectReason || 'NOT_CONNECTED',
        });
        continue;
      }
      if (isFallback && !this.fallbackEnabled) {
        unavailable.push({ slot, displayName: printer.displayName, reason: 'FALLBACK_OFF' });
        continue;
      }
      const deviceKey = printerDeviceKey(printer);
      if (seenDevices.has(deviceKey)) {
        unavailable.push({ slot, displayName: printer.displayName, reason: 'SAME_DEVICE_AS_EARLIER_SLOT' });
        continue;
      }
      seenDevices.add(deviceKey);
      const preferred = this.printerForSlot(preferredSlot);
      candidates.push({
        printer,
        slot,
        isFallback,
        reason: isFallback
          ? kitchenUnmatched && documentType === 'KOT' && slot === preferredSlot
            ? 'kitchen name did not match an owner slot'
            : `${preferred?.displayName || preferredSlot} unavailable` +
              (kitchenUnmatched && documentType === 'KOT' ? ' (kitchen name did not match a slot)' : '')
          : '',
      });
    }

    // Fallback OFF + KOT for a named kitchen that matches no slot: wait in
    // queue (pre-fallback behaviour) instead of printing in the wrong kitchen.
    if (kitchenUnmatched && !this.fallbackEnabled && !preferredSlotOverride) {
      return {
        preferredSlot,
        fallbackEnabled: this.fallbackEnabled,
        candidates: [],
        unavailable: [
          ...unavailable,
          { slot: preferredSlot, displayName: 'Kitchen KOT', reason: 'KITCHEN_SLOT_UNMATCHED' },
        ],
      };
    }

    return { preferredSlot, fallbackEnabled: this.fallbackEnabled, candidates, unavailable };
  }

  /**
   * First printer a job would print on right now (owner slot, or the
   * fallback printer when fallback is ON and the owner slot is down).
   * Returns null when nothing can print (job stays queued).
   */
  findConnectedAuthorizedPrinter(
    documentType: AgentDocumentType,
    kitchenId?: string,
    kitchenName?: string
  ): AgentPrinterDescriptor | null {
    const route = this.resolvePrintRoute(documentType, kitchenId, kitchenName);
    return route.candidates[0]?.printer ?? null;
  }

  /**
   * Writes raw ESC/POS bytes to one printer. Slot assignment is re-checked
   * immediately before the physical write; cross-slot writes require an
   * explicit fallback attempt with Printer Fallback ON.
   */
  async writeRaw(
    documentType: AgentDocumentType,
    printer: AgentPrinterDescriptor,
    payload: Buffer,
    options?: { isFallback?: boolean }
  ): Promise<void> {
    const check = validateAgentRouteForJob(documentType, printer, {
      fallbackEnabled: this.fallbackEnabled,
      isFallback: options?.isFallback === true,
    });
    if (!check.ok) {
      throw new PrintWriteError(check.error, `${check.error}: ${check.message}`, 'NOT_SENT');
    }
    const status = this.statuses.get(printer.stableHardwareId);
    if (!status?.connected) {
      throw new PrintWriteError('PRINTER_NOT_CONNECTED', 'PRINTER_NOT_CONNECTED', 'NOT_SENT');
    }
    // Serialize per physical device only: two different Bluetooth
    // printers write concurrently; the same printer never interleaves.
    const deviceKey = printerDeviceKey(printer);
    const previous = this.deviceWriteChains.get(deviceKey) ?? Promise.resolve();
    let releaseChain!: () => void;
    const mine = new Promise<void>((resolve) => { releaseChain = resolve; });
    this.deviceWriteChains.set(deviceKey, previous.then(() => mine));
    await previous;
    try {
      await this.driver.write(printer, payload);
    } catch (err) {
      const classified = classifyWriteError(err);
      status.connected = false;
      status.disconnectReason = classified.message;
      status.reconnectAttempts += 1;
      this.onStatusChange?.(this.getStatuses());
      throw classified;
    } finally {
      releaseChain();
    }
  }

  /**
   * Prints a job on the owner-assigned slot, falling back to another
   * available printer only when Printer Fallback is ON and the earlier
   * printer provably received nothing (NOT_SENT). An UNKNOWN (possibly
   * partial) outcome stops immediately — the full job is never resent to
   * another printer. Throws PrintWriteError (with .attempts) when nothing
   * printed: outcome NOT_SENT means the job may safely stay queued/retry,
   * UNKNOWN means the operator must verify the paper.
   */
  async printWithFallback(
    documentType: AgentDocumentType,
    payload: Buffer | ((candidate: PrintCandidate) => Buffer),
    options?: {
      kitchenId?: string;
      kitchenName?: string;
      preferredSlot?: AgentPrinterSlot;
      onAttempt?: (attempt: PrintAttemptRecord, candidate: PrintCandidate) => void;
    }
  ): Promise<PrintWithFallbackResult> {
    const attempts: PrintAttemptRecord[] = [];
    const attemptedDevices = new Set<string>();
    let lastError: PrintWriteError | null = null;
    let route = this.resolvePrintRoute(
      documentType, options?.kitchenId, options?.kitchenName, options?.preferredSlot
    );

    // At most two passes: after NOT_SENT failures a fresh probe may reveal
    // a fallback printer that was stale-disconnected at first resolve.
    for (let pass = 0; pass < 2; pass++) {
      const preferredAvailable = route.candidates.some((c) => !c.isFallback);
      const freshCandidates = route.candidates.filter(
        (c) => !attemptedDevices.has(printerDeviceKey(c.printer))
      );
      if (
        (!preferredAvailable || freshCandidates.length === 0) &&
        (Date.now() - this.lastProbeAt >= 3000 || (pass === 1 && attempts.length > 0))
      ) {
        // Fresh probe before declaring the owner printer down, so fallback
        // never fires on a stale disconnected status. Throttled so a queue
        // of jobs does not probe (and LAN-timeout) once per job.
        await this.probeAll();
        route = this.resolvePrintRoute(
          documentType, options?.kitchenId, options?.kitchenName, options?.preferredSlot
        );
      }

      const candidates = route.candidates.filter(
        (c) => !attemptedDevices.has(printerDeviceKey(c.printer))
      );
      if (candidates.length === 0) break;

      for (const candidate of candidates) {
        attemptedDevices.add(printerDeviceKey(candidate.printer));
        const bytes = typeof payload === 'function' ? payload(candidate) : payload;
        try {
          await this.writeRaw(documentType, candidate.printer, bytes, { isFallback: candidate.isFallback });
          const attempt: PrintAttemptRecord = {
            slot: candidate.slot,
            printerLabel: describePrinter(candidate.printer),
            isFallback: candidate.isFallback,
            outcome: 'PRINTED',
            at: new Date().toISOString(),
          };
          attempts.push(attempt);
          options?.onAttempt?.(attempt, candidate);
          return {
            printer: candidate.printer,
            slot: candidate.slot,
            printerLabel: attempt.printerLabel,
            preferredSlot: route.preferredSlot,
            fallbackUsed: candidate.isFallback,
            fallbackEnabled: this.fallbackEnabled,
            attempts,
            unavailable: route.unavailable,
          };
        } catch (err) {
          const classified = classifyWriteError(err);
          const attempt: PrintAttemptRecord = {
            slot: candidate.slot,
            printerLabel: describePrinter(candidate.printer),
            isFallback: candidate.isFallback,
            outcome: classified.outcome,
            error: classified.message,
            at: new Date().toISOString(),
          };
          attempts.push(attempt);
          options?.onAttempt?.(attempt, candidate);
          lastError = classified;
          if (classified.outcome === 'UNKNOWN') {
            // Possibly partially printed: stop. No full reprint elsewhere.
            classified.attempts = attempts;
            classified.preferredSlot = route.preferredSlot;
            classified.fallbackEnabled = this.fallbackEnabled;
            throw classified;
          }
          // NOT_SENT: nothing reached this printer; try the next candidate.
        }
      }
      // All candidates NOT_SENT: loop once more after a fresh probe in
      // case another printer has just become available.
      route = this.resolvePrintRoute(
        documentType, options?.kitchenId, options?.kitchenName, options?.preferredSlot
      );
    }

    if (!lastError) {
      const why = route.unavailable.map((u) => `${u.displayName}: ${u.reason}`).join('; ');
      lastError = new PrintWriteError(
        'NO_PRINTER_AVAILABLE',
        this.fallbackEnabled
          ? `No printer available (${why || 'none set'}). Job stays queued.`
          : `Owner-slot printer unavailable and Printer Fallback is OFF (${why || 'none set'}). Job stays queued.`,
        'NOT_SENT'
      );
    }
    lastError.attempts = attempts;
    lastError.preferredSlot = route.preferredSlot;
    lastError.fallbackEnabled = this.fallbackEnabled;
    throw lastError;
  }
}
