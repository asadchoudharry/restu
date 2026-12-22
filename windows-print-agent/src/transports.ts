/**
 * Windows Print Agent — Persistent Printer Transport Manager + Fallback
 * Publisher: Rektrs (Private) Limited
 *
 * Owns physical owner-assigned USB, Bluetooth and private LAN 9100 connections:
 * - Persistent Bluetooth connection with exponential-backoff auto-reconnect after Windows sleep/disconnect.
 * - Owner slot assignment is tried FIRST for every job (Bill / Kitchen 1
 *   KOT / Kitchen 2 KOT; USB/Bluetooth/LAN as the owner set them).
 * - Printer Fallback (default ON, GUI
 *   ON/OFF): if the owner-slot printer is off / not found / cannot be
 *   opened before any byte is sent, the job prints on another available
 *   printer — Bill on Bluetooth, KOT on USB included. Every attempt is
 *   reported so job/log/GUI show which printer printed and whether it was
 *   fallback.
 * - Duplicate protection: fallback happens ONLY on a provably NOT_SENT
 *   outcome. A write that may have partially printed is UNKNOWN and is
 *   never resent in full to another printer.
 * - Never falls back to Windows OS/PDF print dialog.
 * - Accurate connection state: CONNECTED only when the transport handle
 *   is actually open in the current assignment generation; stale probe
 *   results and stale assignments are discarded, never applied.
 * - Writes are single-flight per endpoint with open/write timeouts at
 *   the driver and manager level; automatic reconnect uses exponential
 *   backoff with jitter plus a circuit breaker (explicit probes and
 *   print re-probes always run immediately).
 * - Every attempt records the MAC-bound device identity, and raw OS
 *   error text never reaches logs/GUI/job records — stable codes only.
 */

import net from 'node:net';
import {
  ComWorkerHandle,
  resolveComWorkerCommand,
  type ComWorkerCommand,
} from './com-worker.js';
import {
  type AgentDocumentType,
  type AgentPrinterDescriptor,
  describePrinter,
  isPrivateIpv4Address,
  normalizeBluetoothAddress,
  printerDeviceKey,
  printerEndpointKey,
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
  /** When this slot was last actually probed (staleness visibility). */
  lastProbeAt?: string | null;
  /** When a write last completed on this slot. */
  lastWriteAt?: string | null;
  /** Earliest automatic reconnect probe (backoff / circuit breaker). */
  nextRetryAt?: string | null;
  circuitState?: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
  /** Assignment generation; increments when the slot's device/endpoint changes. */
  assignmentGeneration?: number;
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
  'CONNECTION_RELEASED', 'COM_WORKER_EXITED',
]);

/**
 * Raw OS/driver error text must never reach the GUI, logs, job records
 * or the cloud: it carries local file paths, device instance strings
 * and other machine detail, and it changes with Windows locale. Only
 * a stable code plus a fixed plain-language explanation crosses that
 * boundary; the code prefix is preserved because connector health
 * keys its guidance (driver-claimed etc.) off it.
 */
const SAFE_ERROR_TEXT: Record<string, string> = {
  ENOENT: 'printer port not found',
  ENOTDIR: 'printer port not found',
  ENODEV: 'printer device not found',
  EACCES: 'printer port is held by another driver or application',
  EPERM: 'printer port is held by another driver or application',
  EBUSY: 'printer port is busy',
  ECONNREFUSED: 'printer refused the connection',
  EHOSTUNREACH: 'printer is unreachable on the network',
  ENETUNREACH: 'network is unreachable',
  EADDRNOTAVAIL: 'network address is not available',
  ETIMEDOUT: 'connection timed out',
  ECONNRESET: 'connection was reset',
  EPIPE: 'connection was closed during printing',
  COM_PORT_NOT_CONFIGURED: 'no printer port is set for this slot',
  WAN_9100_FORBIDDEN: 'LAN printer address is not a private local address',
  PRINTER_NOT_CONNECTED: 'printer is not connected',
  LAN_9100_CONNECT_TIMEOUT: 'LAN printer did not answer',
  NO_PRINTER_AVAILABLE: 'no printer is available',
  COM_OPEN_TIMEOUT: 'printer did not open in time',
  COM_WRITE_TIMEOUT: 'printer stopped accepting data during printing',
  COM_WRITE_STALLED: 'printer stopped accepting data during printing',
  COM_WRITE_FAILED: 'printing failed part-way',
  LAN_9100_WRITE_FAILED: 'printing failed part-way',
  LAN_9100_WRITE_TIMEOUT: 'printer stopped accepting data during printing',
  WRITE_TIMEOUT: 'printing did not finish in time',
  CONNECTION_RELEASED: 'printer connection was closed during printing',
  COM_WORKER_EXITED: 'printer connection ended before printing',
  COM_WORKER_FAILED: 'printer connection failed',
  COM_ALREADY_OPEN: 'printer connection is already open',
  EMPTY_PAYLOAD: 'print job was empty',
  PAYLOAD_TOO_LARGE: 'print job is too large',
  STALE_ASSIGNMENT: 'printer assignment changed before printing',
  AGENT_STOPPED: 'print agent is stopping',
};

export function safeErrorMessage(code: string): string {
  const text = SAFE_ERROR_TEXT[code];
  return text ? `${code}: ${text}` : code;
}

/** Stable code from any thrown value, without its raw message. */
export function safeErrorCode(err: unknown): string {
  if (err instanceof PrintWriteError) return err.code;
  const code = String((err as NodeJS.ErrnoException)?.code || '');
  if (/^[A-Z][A-Z0-9_]{1,63}$/.test(code)) {
    // Windows Bluetooth COM opens often fail as bare UNKNOWN; keep
    // the numeric errno so the heartbeat shows which failure it was
    // instead of an undiagnosable UNKNOWN:COMn.
    const errno = Number((err as NodeJS.ErrnoException)?.errno);
    if (code === 'UNKNOWN' && Number.isFinite(errno) && errno !== 0) {
      return `UNKNOWN_${Math.abs(errno)}`;
    }
    return code;
  }
  const message = String((err as Error)?.message || '');
  // Internal errors are thrown as bare codes (e.g. 'COM_OPEN_TIMEOUT:COM5'
  // from older paths); keep only the code-shaped prefix.
  const prefix = /^([A-Z][A-Z0-9_]{2,63})(?::|$)/.exec(message);
  return prefix ? prefix[1] : 'WRITE_FAILED_UNKNOWN';
}

export function classifyWriteError(err: unknown): PrintWriteError {
  if (err instanceof PrintWriteError) return err;
  const code = safeErrorCode(err);
  if (NOT_SENT_CODES.has(code)) {
    return new PrintWriteError(code, safeErrorMessage(code), 'NOT_SENT');
  }
  // Conservative default: an unclassified write failure may have printed
  // partially, so it must not trigger a full reprint elsewhere.
  return new PrintWriteError(code, safeErrorMessage(code), 'UNKNOWN');
}

/**
 * Production Windows transport driver:
 * - USB / COM / Bluetooth RFCOMM SPP virtual COM port (e.g. \\.\COM5) via direct device file write.
 * - LAN 9100 via raw TCP socket to private RFC1918 IP only.
 * Both are phase-aware: open/connect failures are NOT_SENT (fallback-safe);
 * failures after bytes start flowing are UNKNOWN (never auto-reprinted).
 */
/**
 * Persistent per-port COM handles (v1.3.1, field report 2026-12-20:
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
/**
 * One open COM port. In production the handle is a ComWorkerHandle:
 * the persistent native handle lives in a dedicated child process
 * (see com-worker.ts) so a blocked native open/write can be ended by
 * terminating that process. The test seam may substitute an
 * in-process fake handle with the same shape.
 */
export interface PortHandle {
  write(buffer: Buffer, offset: number, length: number): Promise<{ bytesWritten: number }>;
  close(): Promise<void>;
  stat(): Promise<unknown>;
  /** Whole-payload write with progress (worker handles only). */
  writeAll?(
    payload: Buffer,
    stallTimeoutMs: number,
    onProgress?: (bytesWritten: number) => void,
  ): Promise<number>;
  /** Terminate the owning worker process (worker handles only). */
  killAndWait?(code?: string): Promise<void>;
}

interface PortConnection {
  promise: Promise<PortHandle>;
  handle: PortHandle | null;
  /** OS error code of the last failed open (EBUSY/EACCES/...), so the
   *  GUI can say "another driver is holding this printer" instead of a
   *  generic not-connected. */
  lastErrorCode: string;
  /**
   * Connection generation: bumped when the connection is released.
   * A write/probe that started on an older generation must never
   * report success for, or keep writing to, a handle that has since
   * been closed and possibly reopened for another assignment.
   */
  generation: number;
  released: boolean;
  lastVerifiedAt: number;
  /** Ends an in-flight open at once (release during connecting). */
  abortOpen: ((err: PrintWriteError) => void) | null;
}
const portConnections = new Map<string, PortConnection>();
const portWriteChains = new Map<string, Promise<void>>();
/** In-flight close per port; a reopen waits for it (Windows returns
 *  EBUSY when a COM port is reopened before its close completes). */
const portClosing = new Map<string, Promise<void>>();
let nextPortGeneration = 1;
/**
 * Bluetooth connection establishment is serialized across printers
 * (v1.5.3, field report 2026-12-22: one printer connects, the second
 * does not; disconnecting the first lets the second connect).
 * Opening two Bluetooth SPP COM ports at the same instant makes the
 * second RFCOMM connect fail on this Windows adapter / JP80M pair
 * (heartbeat: Bill COM6 connected, Kitchen COM7 UNKNOWN:COM7), while
 * either printer connects alone. So Bluetooth opens run one at a
 * time with a short settle gap; once open, both handles stay open
 * together and writes to different printers still run in parallel.
 *
 * The wait is genuinely bounded (v1.5.5): each physical open runs in
 * its own worker process, and at the open deadline the parent
 * terminates that worker and waits for it to exit before the next
 * printer's open starts. A printer that is off therefore delays the
 * next printer by at most the open deadline plus the settle gap,
 * never indefinitely — the previous design awaited the uncancellable
 * in-process native open, so one stalled open could block the second
 * printer forever.
 */
let bluetoothOpenChain: Promise<void> = Promise.resolve();
const BLUETOOTH_OPEN_SETTLE_MS = 800;
const DEFAULT_COM_OPEN_DEADLINE_MS = 15_000;
let fakePortOpener: ((path: string) => Promise<PortHandle>) | null = null;
let comWorkerCommand: ComWorkerCommand | undefined;
let bluetoothSettleMs = BLUETOOTH_OPEN_SETTLE_MS;
let staleVerifyMs = 45_000;
let comOpenDeadlineMs = DEFAULT_COM_OPEN_DEADLINE_MS;

function devicePathFor(portName: string): string {
  return process.platform === 'win32' ? `\\\\.\\${portName}` : portName;
}

function openPort(portName: string, bluetooth = false): PortConnection {
  const key = portName.trim().toUpperCase();
  let conn = portConnections.get(key);
  if (conn && !conn.released) return conn;
  conn = {
    handle: null, lastErrorCode: '', generation: nextPortGeneration++,
    released: false, lastVerifiedAt: 0, abortOpen: null,
    promise: null as unknown as Promise<PortHandle>,
  };
  const closing = portClosing.get(key) ?? Promise.resolve();
  const previousBluetoothOpen = bluetooth ? bluetoothOpenChain : Promise.resolve();
  const openDeadlineMs = comOpenDeadlineMs;
  conn.promise = (async (): Promise<PortHandle> => {
    await closing;
    if (bluetooth) {
      // One Bluetooth connect at a time (see bluetoothOpenChain):
      // wait for the previous printer's open to settle — success,
      // failure, or deadline kill — then a settle gap for the
      // adapter before this connect starts.
      await previousBluetoothOpen;
      if (bluetoothSettleMs > 0) await new Promise((resolve) => setTimeout(resolve, bluetoothSettleMs));
    }
    if (conn!.released) {
      throw new PrintWriteError('CONNECTION_RELEASED', safeErrorMessage('CONNECTION_RELEASED'), 'NOT_SENT');
    }
    // Start the physical open. Production opens run in a worker
    // process that can be terminated at the deadline; the test seam
    // substitutes an in-process fake, which can only be abandoned
    // (its late handle is closed the moment it lands).
    let worker: ComWorkerHandle | null = null;
    let opened: Promise<PortHandle>;
    if (fakePortOpener) {
      opened = fakePortOpener(devicePathFor(key));
    } else {
      worker = new ComWorkerHandle(resolveComWorkerCommand(comWorkerCommand));
      opened = worker.open(devicePathFor(key));
    }
    opened.catch(() => undefined);
    const handle = await new Promise<PortHandle>((resolve, reject) => {
      let settled = false;
      const settle = (fn: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(deadlineTimer);
        conn!.abortOpen = null;
        fn();
      };
      const deadlineTimer = setTimeout(() => {
        // Open deadline: nothing has been sent, so this is NOT_SENT
        // and fallback-safe. Terminate the worker and wait for it to
        // exit before settling, so the next Bluetooth open never
        // races a still-dying connection attempt on the adapter.
        void (async () => {
          if (worker) await worker.killAndWait('COM_OPEN_TIMEOUT');
          settle(() => reject(new PrintWriteError(
            'COM_OPEN_TIMEOUT', safeErrorMessage('COM_OPEN_TIMEOUT'), 'NOT_SENT',
          )));
        })();
      }, openDeadlineMs);
      conn!.abortOpen = (err) => {
        void (async () => {
          if (worker) await worker.killAndWait(err.code);
          settle(() => reject(err));
        })();
      };
      opened.then(
        (openedHandle) => {
          if (settled) {
            // Abandoned fake open that landed late: close it at once
            // so it can never hold the port or print.
            void openedHandle.close().catch(() => undefined);
            return;
          }
          settle(() => resolve(openedHandle));
        },
        (err) => settle(() => reject(err)),
      );
    });
    conn!.handle = handle;
    conn!.lastVerifiedAt = Date.now();
    if (conn!.released) {
      // Released while opening: await the close before this promise
      // settles, so neither a reopen nor the next Bluetooth open can
      // race a handle that is still closing.
      await handle.close().catch(() => undefined);
      conn!.handle = null;
      throw new PrintWriteError('CONNECTION_RELEASED', safeErrorMessage('CONNECTION_RELEASED'), 'NOT_SENT');
    }
    return handle;
  })().catch((err) => {
    conn!.lastErrorCode = safeErrorCode(err);
    if (portConnections.get(key) === conn) portConnections.delete(key);
    throw err;
  });
  if (bluetooth) {
    bluetoothOpenChain = conn.promise.then(
      () => undefined,
      () => undefined,
    );
  }
  portConnections.set(key, conn);
  return conn;
}

async function releasePort(portName: string): Promise<void> {
  const key = portName.trim().toUpperCase();
  const conn = portConnections.get(key);
  if (portConnections.get(key) === conn) portConnections.delete(key);
  if (!conn) return;
  conn.released = true;
  conn.generation = nextPortGeneration++;
  const closing = (async () => {
    if (conn.handle) {
      const handle = conn.handle;
      conn.handle = null;
      // Worker handles close with a grace period and then terminate,
      // so a worker blocked in a native write cannot hang release.
      await handle.close().catch(() => undefined);
      return;
    }
    if (conn.abortOpen) {
      // Still connecting: terminate the worker now instead of
      // waiting out the open deadline, so slot reassignment, agent
      // stop and the next Bluetooth open all proceed bounded.
      conn.abortOpen(new PrintWriteError(
        'CONNECTION_RELEASED', safeErrorMessage('CONNECTION_RELEASED'), 'NOT_SENT',
      ));
    }
    await conn.promise.then(
      () => undefined,
      () => undefined,
    );
  })();
  portClosing.set(key, closing);
  try {
    // Bound the wait: closing a handle with a stalled write pending
    // can itself hang, and agent stop must not hang with it. The
    // close continues in the background and still orders reopens.
    await withTimeout(closing, 3000);
  } finally {
    if (portClosing.get(key) === closing) {
      void closing.then(() => {
        if (portClosing.get(key) === closing) portClosing.delete(key);
      });
    }
  }
}

/** Race a promise against a timeout; the loser can never reject unhandled. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | 'TIMEOUT'> {
  promise.catch(() => undefined);
  let timer: NodeJS.Timeout | null = null;
  const timeout = new Promise<'TIMEOUT'>((resolve) => {
    timer = setTimeout(() => resolve('TIMEOUT'), ms);
    // Cleared on settle below, so a losing timer never lingers.
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/** LAN writes also single-flight per endpoint at the driver level, so
 *  direct driver users cannot interleave two jobs on one printer. */
const lanWriteChains = new Map<string, Promise<void>>();

export const MAX_PRINT_PAYLOAD_BYTES = 4 * 1024 * 1024;

function validatePayload(payload: Buffer): void {
  if (!Buffer.isBuffer(payload) || payload.length === 0) {
    throw new PrintWriteError('EMPTY_PAYLOAD', safeErrorMessage('EMPTY_PAYLOAD'), 'NOT_SENT');
  }
  if (payload.length > MAX_PRINT_PAYLOAD_BYTES) {
    throw new PrintWriteError('PAYLOAD_TOO_LARGE', safeErrorMessage('PAYLOAD_TOO_LARGE'), 'NOT_SENT');
  }
}

/**
 * Endpoint validation at the driver boundary (defence in depth: the
 * routing layer validates too, but a descriptor that bypasses it must
 * still never dial a WAN address, an invalid port, or — on Windows —
 * anything but a plain COMn device name).
 */
function validateLanEndpoint(printer: AgentPrinterDescriptor): number {
  if (!printer.lanHost || !isPrivateIpv4Address(printer.lanHost)) {
    throw new PrintWriteError('WAN_9100_FORBIDDEN', safeErrorMessage('WAN_9100_FORBIDDEN'), 'NOT_SENT');
  }
  const port = printer.lanPort ?? 9100;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new PrintWriteError('LAN_PORT_INVALID', 'LAN_PORT_INVALID: LAN printer port is not valid', 'NOT_SENT');
  }
  return port;
}

function validateComEndpoint(printer: AgentPrinterDescriptor): string {
  const portName = printer.comPort?.trim() || '';
  if (!portName) {
    throw new PrintWriteError('COM_PORT_NOT_CONFIGURED', safeErrorMessage('COM_PORT_NOT_CONFIGURED'), 'NOT_SENT');
  }
  if (process.platform === 'win32' && !/^COM([1-9][0-9]{0,2})$/i.test(portName)) {
    throw new PrintWriteError('COM_PORT_INVALID', 'COM_PORT_INVALID: printer port name is not valid', 'NOT_SENT');
  }
  return portName;
}

export function createWindowsTransportDriver(options?: {
  /** Max wait for a COM/Bluetooth port to open before NOT_SENT. */
  openTimeoutMs?: number;
  /** Max wait for one write chunk before UNKNOWN (may have printed). */
  writeTimeoutMs?: number;
  /** Max wait for a probe open before reporting CONNECTING. */
  probeTimeoutMs?: number;
  /** Max wait for a LAN connect before NOT_SENT. */
  lanConnectTimeoutMs?: number;
  /** Test seam: in-process fake opener instead of the worker process.
   *  Pass null (or omit the option on a later driver) to restore the
   *  production worker-process opener. */
  openHandle?: ((path: string) => Promise<PortHandle>) | null;
  /** Test seam: worker launch command (fixture worker in tests). */
  comWorkerCommand?: ComWorkerCommand;
  bluetoothSettleMs?: number;
  staleVerifyMs?: number;
}): LowLevelTransportDriver {
  // Port connections are process-wide, so these settings are too.
  // Every driver creation resets them from its own options (defaults
  // when omitted) instead of leaking a previous driver's test seam
  // or deadline into later opens.
  fakePortOpener = options?.openHandle ?? null;
  comWorkerCommand = options?.comWorkerCommand;
  bluetoothSettleMs = options?.bluetoothSettleMs ?? BLUETOOTH_OPEN_SETTLE_MS;
  staleVerifyMs = options?.staleVerifyMs ?? 45_000;
  const openTimeoutMs = options?.openTimeoutMs ?? DEFAULT_COM_OPEN_DEADLINE_MS;
  comOpenDeadlineMs = openTimeoutMs;
  const writeTimeoutMs = options?.writeTimeoutMs ?? 30000;
  const probeTimeoutMs = options?.probeTimeoutMs ?? 15000;
  const lanConnectTimeoutMs = options?.lanConnectTimeoutMs ?? 5000;
  return {
  async probe(printer: AgentPrinterDescriptor): Promise<{ connected: boolean; reason?: string }> {
    if (printer.transport === 'LAN_9100') {
      let port: number;
      try {
        port = validateLanEndpoint(printer);
      } catch (err) {
        return { connected: false, reason: safeErrorCode(err) };
      }
      return new Promise((resolve) => {
        let settled = false;
        const done = (result: { connected: boolean; reason?: string }) => {
          if (settled) return;
          settled = true;
          socket.destroy();
          resolve(result);
        };
        const socket = net.createConnection({ host: printer.lanHost!, port, timeout: 2500 });
        socket.once('connect', () => done({ connected: true }));
        socket.once('timeout', () => done({ connected: false, reason: 'LAN_9100_TIMEOUT' }));
        socket.once('error', (err) => done({
          connected: false, reason: `LAN_9100_ERROR:${safeErrorCode(err)}`,
        }));
      });
    }

    // USB / COM / Bluetooth RFCOMM COM port: CONNECTED means this
    // printer's own handle is open in the current generation. Opening
    // a Bluetooth COM port is what establishes the RFCOMM link; the
    // handle then stays open so two Bluetooth printers remain
    // connected at the same time. (A silently dropped RFCOMM link
    // behind an open handle cannot be detected without writing bytes
    // that would print; the first write then fails UNKNOWN/NOT_SENT
    // and drops the handle — see write().)
    let portName: string;
    try {
      portName = validateComEndpoint(printer);
    } catch (err) {
      return { connected: false, reason: safeErrorCode(err) };
    }
    const conn = openPort(portName, printer.transport === 'BLUETOOTH');
    const generation = conn.generation;
    if (conn.handle && !conn.released) {
      if (Date.now() - conn.lastVerifiedAt <= staleVerifyMs) return { connected: true };
      // An open handle is not proof the Bluetooth link is still alive.
      // After the verification window, check the handle; a failed or
      // timed-out check drops it instead of showing stale Connected.
      const verified = await withTimeout(conn.handle.stat(), 3000).then(
        (r) => r !== 'TIMEOUT', () => false);
      if (verified && !conn.released && conn.generation === generation) {
        conn.lastVerifiedAt = Date.now();
        return { connected: true };
      }
      await releasePort(portName);
      return { connected: false, reason: 'STALE_CONNECTION' };
    }
    let probeTimer: NodeJS.Timeout | null = null;
    const outcome = await Promise.race([
      conn.promise.then(() => 'connected' as const, () => 'failed' as const),
      new Promise<'connecting'>((resolve) => {
        probeTimer = setTimeout(() => resolve('connecting'), probeTimeoutMs);
      }),
    ]).finally(() => {
      if (probeTimer) clearTimeout(probeTimer);
    });
    if (conn.released || conn.generation !== generation) {
      // Released/reassigned while probing: this result belongs to a
      // dead generation and must not mark the new assignment connected.
      return { connected: false, reason: 'CONNECTION_RELEASED' };
    }
    if (outcome === 'connected') return { connected: true };
    if (outcome === 'connecting') return { connected: false, reason: 'CONNECTING' };
    // Keep the real OS code (EBUSY/EACCES = driver claimed, ENOENT =
    // port gone) so connector health can give the right guidance.
    return { connected: false, reason: conn.lastErrorCode ? `${conn.lastErrorCode}:${portName.toUpperCase()}` : `PORT_UNAVAILABLE:${portName.toUpperCase()}` };
  },

  async write(printer: AgentPrinterDescriptor, payload: Buffer): Promise<void> {
    validatePayload(payload);
    if (printer.transport === 'LAN_9100') {
      const port = validateLanEndpoint(printer);
      const chainKey = `${printer.lanHost}:${port}`;
      const previous = lanWriteChains.get(chainKey) ?? Promise.resolve();
      let releaseChain!: () => void;
      const mine = new Promise<void>((resolve) => { releaseChain = resolve; });
      lanWriteChains.set(chainKey, previous.then(() => mine));
      await previous;
      try {
        await new Promise<void>((resolve, reject) => {
          let connected = false;
          let writeFlushed = false;
          let settled = false;
          const socket = net.createConnection({
            host: printer.lanHost!, port, timeout: lanConnectTimeoutMs,
          });
          const fail = (err: PrintWriteError) => {
            if (settled) return;
            settled = true;
            socket.destroy();
            reject(err);
          };
          const succeed = () => {
            if (settled) return;
            settled = true;
            resolve();
          };
          socket.once('connect', () => {
            connected = true;
            // After connect the socket timeout becomes the write
            // inactivity bound: a printer that stops accepting data
            // mid-job fails UNKNOWN instead of hanging the lane.
            socket.setTimeout(writeTimeoutMs);
            socket.write(payload, (err) => {
              if (err) {
                fail(new PrintWriteError(
                  'LAN_9100_WRITE_FAILED', safeErrorMessage('LAN_9100_WRITE_FAILED'), 'UNKNOWN',
                ));
                return;
              }
              writeFlushed = true;
              // Bytes are flushed; wait briefly for a clean FIN, but
              // a printer that never closes its side must not turn a
              // printed job into an UNKNOWN timeout.
              const grace = setTimeout(() => { socket.destroy(); succeed(); }, 1500);
              grace.unref?.();
              socket.end(() => { clearTimeout(grace); succeed(); });
            });
          });
          socket.once('timeout', () => {
            if (writeFlushed) { socket.destroy(); succeed(); return; }
            fail(connected
              ? new PrintWriteError('LAN_9100_WRITE_TIMEOUT', safeErrorMessage('LAN_9100_WRITE_TIMEOUT'), 'UNKNOWN')
              : new PrintWriteError('LAN_9100_CONNECT_TIMEOUT', safeErrorMessage('LAN_9100_CONNECT_TIMEOUT'), 'NOT_SENT'));
          });
          socket.once('error', (err) => {
            if (writeFlushed) { socket.destroy(); succeed(); return; }
            fail(connected
              ? new PrintWriteError('LAN_9100_WRITE_FAILED', safeErrorMessage('LAN_9100_WRITE_FAILED'), 'UNKNOWN')
              : classifyWriteError(err));
          });
        });
      } finally {
        releaseChain();
      }
      return;
    }

    const portName = validateComEndpoint(printer);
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
      const conn = openPort(key, printer.transport === 'BLUETOOTH');
      const generation = conn.generation;
      let handle: PortHandle;
      try {
        // The open itself is bounded by the worker deadline: at
        // openTimeoutMs the worker owning a stalled native open is
        // terminated and this promise rejects COM_OPEN_TIMEOUT
        // (NOT_SENT, fallback-safe). This wait additionally allows
        // for Bluetooth opens queued ahead of this printer in the
        // coordinator, each bounded the same way, so the second
        // printer still connects after the first one times out.
        const coordinatorBoundMs = (openTimeoutMs + bluetoothSettleMs) * 4 + 5000;
        const opened = await withTimeout(conn.promise, coordinatorBoundMs);
        if (opened === 'TIMEOUT') {
          throw new PrintWriteError('COM_OPEN_TIMEOUT', safeErrorMessage('COM_OPEN_TIMEOUT'), 'NOT_SENT');
        }
        handle = opened;
      } catch (err) {
        // Open phase: printer off / port gone / busy — nothing was sent.
        throw classifyWriteError(err);
      }
      if (conn.released || conn.generation !== generation) {
        throw new PrintWriteError('CONNECTION_RELEASED', safeErrorMessage('CONNECTION_RELEASED'), 'NOT_SENT');
      }
      let written = 0;
      try {
        if (handle.writeAll) {
          // Worker-process write: progress reports reset the stall
          // deadline, and a stall terminates the worker so the
          // blocked native write actually ends. Bytes may already
          // have printed, so a stall is UNKNOWN and never resent.
          written = await handle.writeAll(payload, writeTimeoutMs, (bytesWritten) => {
            written = bytesWritten;
          });
        } else {
          while (written < payload.length) {
            if (conn.released || conn.generation !== generation) {
              // Released (slot reassigned / agent stopping) mid-write:
              // bytes may already have printed, so UNKNOWN — never a
              // silent continuation on a reopened handle.
              throw new PrintWriteError(
                'CONNECTION_RELEASED', safeErrorMessage('CONNECTION_RELEASED'),
                written > 0 ? 'UNKNOWN' : 'NOT_SENT',
              );
            }
            const result = await withTimeout(
              handle.write(payload, written, payload.length - written),
              writeTimeoutMs,
            );
            if (result === 'TIMEOUT') {
              throw new PrintWriteError('COM_WRITE_TIMEOUT', safeErrorMessage('COM_WRITE_TIMEOUT'), 'UNKNOWN');
            }
            const { bytesWritten } = result;
            if (bytesWritten <= 0) {
              throw new PrintWriteError('COM_WRITE_STALLED', safeErrorMessage('COM_WRITE_STALLED'), 'UNKNOWN');
            }
            written += bytesWritten;
          }
        }
        conn.lastVerifiedAt = Date.now();
        // Handle stays OPEN: the Bluetooth link stays connected for the
        // next job and does not disturb the other printer.
      } catch (err) {
        // Write phase failed: drop the connection so the next
        // probe/write reconnects cleanly instead of reusing a dead
        // link. Not awaited: release terminates a stalled worker
        // within its own bounded grace period.
        void releasePort(key);
        if (err instanceof PrintWriteError) throw err;
        const code = safeErrorCode(err);
        if (code === 'COM_WRITE_TIMEOUT' || code === 'COM_WRITE_STALLED') {
          throw new PrintWriteError(code, safeErrorMessage(code), 'UNKNOWN');
        }
        if (code === 'CONNECTION_RELEASED') {
          // Released before any byte was accepted is provably
          // NOT_SENT; after progress it may have partially printed.
          throw new PrintWriteError(
            code, safeErrorMessage(code), written > 0 ? 'UNKNOWN' : 'NOT_SENT',
          );
        }
        throw new PrintWriteError('COM_WRITE_FAILED', safeErrorMessage('COM_WRITE_FAILED'), 'UNKNOWN');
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
  /** MAC-bound device identity attempted (BT:<MAC>), for the audit log. */
  deviceKey: string;
  endpointKey: string;
  bluetoothAddress?: string;
}

export interface PrintWithFallbackResult {
  printer: AgentPrinterDescriptor;
  slot: AgentPrinterSlot;
  printerLabel: string;
  /** MAC-bound identity of the printer that printed (audit log). */
  printedDeviceKey: string;
  printedBluetoothAddress?: string;
  preferredSlot: AgentPrinterSlot;
  fallbackUsed: boolean;
  fallbackEnabled: boolean;
  attempts: PrintAttemptRecord[];
  unavailable: UnavailableSlot[];
}

export interface PrinterTransportManagerOptions {
  driver?: LowLevelTransportDriver;
  onStatusChange?: (statuses: TransportRuntimeStatus[]) => void;
  /** Printer Fallback; default ON. */
  fallbackEnabled?: boolean;
  /** Manager-level bound on one driver write before UNKNOWN. The
   *  per-endpoint chain still waits for the real write to settle, so
   *  a timed-out write can never overlap the next job's bytes. */
  writeTimeoutMs?: number;
  /** Connected status older than this is re-probed before printing. */
  statusStaleMs?: number;
  /** Automatic reconnect backoff: base, cap, circuit breaker. */
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  circuitFailureThreshold?: number;
  circuitCooldownMs?: number;
  /** Injectable randomness for backoff jitter (tests). */
  random?: () => number;
}

interface ReconnectState {
  failures: number;
  nextProbeNotBefore: number;
  circuitOpenUntil: number;
}

export class PrinterTransportManager {
  private readonly printers = new Map<string, AgentPrinterDescriptor>();
  private readonly statuses = new Map<string, TransportRuntimeStatus>();
  private readonly driver: LowLevelTransportDriver;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectIntervalMs = 5000;
  private onStatusChange?: (statuses: TransportRuntimeStatus[]) => void;
  private fallbackEnabled: boolean;
  private lastProbeAt = 0;
  private probeInFlight: Promise<TransportRuntimeStatus[]> | null = null;
  /** Per-device write serialization; different devices print in parallel. */
  private readonly deviceWriteChains = new Map<string, Promise<void>>();
  private readonly writeTimeoutMs: number;
  private readonly statusStaleMs: number;
  private readonly reconnectBaseMs: number;
  private readonly reconnectMaxMs: number;
  private readonly circuitFailureThreshold: number;
  private readonly circuitCooldownMs: number;
  private readonly random: () => number;
  private readonly reconnectState = new Map<string, ReconnectState>();
  /** Bumped on releaseAll; probe/write results from before it are stale. */
  private managerGeneration = 0;
  private closed = false;

  constructor(options?: PrinterTransportManagerOptions) {
    this.driver = options?.driver ?? defaultWindowsTransportDriver;
    this.onStatusChange = options?.onStatusChange;
    this.fallbackEnabled = options?.fallbackEnabled !== false;
    this.writeTimeoutMs = options?.writeTimeoutMs ?? 45_000;
    this.statusStaleMs = options?.statusStaleMs ?? 20_000;
    this.reconnectBaseMs = options?.reconnectBaseMs ?? 5_000;
    this.reconnectMaxMs = options?.reconnectMaxMs ?? 60_000;
    this.circuitFailureThreshold = Math.max(1, options?.circuitFailureThreshold ?? 8);
    this.circuitCooldownMs = options?.circuitCooldownMs ?? 120_000;
    this.random = options?.random ?? Math.random;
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
    // Registering (agent start / settings save) reopens a manager
    // that releaseAll closed for stopping.
    this.closed = false;
    const previousPrinter = this.printers.get(printer.stableHardwareId);
    if (printer.transport === 'BLUETOOTH' && printer.comPort) {
      const mac = normalizeBluetoothAddress(printer.bluetoothAddress);
      const conflict = [...this.printers.values()].find((other) =>
        other.stableHardwareId !== printer.stableHardwareId
        && other.transport === 'BLUETOOTH'
        && (other.comPort || '').toUpperCase() === printer.comPort!.toUpperCase()
        && mac && normalizeBluetoothAddress(other.bluetoothAddress)
        && normalizeBluetoothAddress(other.bluetoothAddress) !== mac);
      if (conflict) return { ok: false, error: 'ENDPOINT_IDENTITY_CONFLICT',
        message: 'Two different Bluetooth printers cannot use the same connection. Refresh Devices and select each printer again.' };
    }
    // A slot changes device when its MAC identity changes, and changes
    // endpoint when the same printer moves to another COM port. Either
    // way the old connected badge must not carry over unprobed, the
    // assignment generation moves (in-flight probe/write results for
    // the old assignment become stale), and reconnect backoff resets
    // so the new printer is probed immediately.
    const deviceChanged = !!previousPrinter
      && (printerDeviceKey(previousPrinter) !== printerDeviceKey(printer)
        || printerEndpointKey(previousPrinter) !== printerEndpointKey(printer)
        || (previousPrinter.enabled === false) !== (printer.enabled === false));
    if (previousPrinter && deviceChanged) {
      // Close the old persistent link so it cannot hold that printer
      // (or block its new slot) — unless another slot still uses that
      // same endpoint (single printer mapped to several slots), where
      // closing it would flap the live link.
      const oldKey = printerEndpointKey(previousPrinter);
      const stillUsed = [...this.printers.values()].some(
        (p) => p.stableHardwareId !== printer.stableHardwareId && printerEndpointKey(p) === oldKey,
      );
      if (!stillUsed) void this.driver.release?.(previousPrinter).catch(() => undefined);
      this.reconnectState.delete(printer.stableHardwareId);
    }
    this.printers.set(printer.stableHardwareId, printer);
    if (!this.statuses.has(printer.stableHardwareId)) {
      this.statuses.set(printer.stableHardwareId, {
        stableHardwareId: printer.stableHardwareId,
        displayName: printer.displayName,
        transport: printer.transport,
        purpose: printer.purpose,
        bluetoothName: printer.bluetoothName,
        bluetoothAddress: normalizeBluetoothAddress(printer.bluetoothAddress) || undefined,
        comPort: printer.comPort,
        lanHost: printer.lanHost,
        slot: slotOfPrinter(printer),
        enabled: printer.enabled !== false,
        connected: false,
        lastConnectedAt: null,
        disconnectReason: 'INITIALIZING',
        reconnectAttempts: 0,
        lastProbeAt: null,
        lastWriteAt: null,
        nextRetryAt: null,
        circuitState: 'CLOSED',
        assignmentGeneration: 1,
      });
    } else {
      const current = this.statuses.get(printer.stableHardwareId)!;
      current.displayName = printer.displayName;
      current.transport = printer.transport;
      current.purpose = printer.purpose;
      current.bluetoothName = printer.bluetoothName;
      current.bluetoothAddress = normalizeBluetoothAddress(printer.bluetoothAddress) || undefined;
      current.comPort = printer.comPort;
      current.lanHost = printer.lanHost;
      current.slot = slotOfPrinter(printer);
      current.enabled = printer.enabled !== false;
      if (deviceChanged) {
        // Accurate badge: the old device's CONNECTED state must not carry over
        // to the newly assigned printer before it is probed.
        current.connected = false;
        current.disconnectReason = 'INITIALIZING';
        current.reconnectAttempts = 0;
        current.nextRetryAt = null;
        current.circuitState = 'CLOSED';
        current.assignmentGeneration = (current.assignmentGeneration ?? 1) + 1;
      }
    }
    return { ok: true };
  }

  getStatuses(): TransportRuntimeStatus[] {
    return Array.from(this.statuses.values());
  }

  /**
   * Probes all registered printers (USB/COM, Bluetooth, LAN 9100)
   * and updates live connection state.
   *
   * An explicit probe (GUI reconnect, print-job re-probe, resume)
   * always probes immediately. The automatic reconnect loop passes
   * respectBackoff so a printer that keeps failing is retried with
   * exponential backoff + jitter and, after repeated failures, a
   * circuit-breaker cooldown instead of a fresh Bluetooth open
   * attempt every few seconds forever.
   */
  async probeAll(options?: { respectBackoff?: boolean }): Promise<TransportRuntimeStatus[]> {
    // Coalesce overlapping probes: the reconnect loop, a print-job
    // re-probe and a GUI reconnect can otherwise run probeAll at the
    // same time (a Bluetooth probe alone can take 6s), flapping the
    // statuses and double-counting reconnect attempts.
    if (this.probeInFlight) return this.probeInFlight;
    const run = this.probeAllOnce(options?.respectBackoff === true);
    this.probeInFlight = run;
    try {
      return await run;
    } finally {
      if (this.probeInFlight === run) this.probeInFlight = null;
    }
  }

  private noteProbeSuccess(hwId: string, current: TransportRuntimeStatus): void {
    this.reconnectState.delete(hwId);
    current.connected = true;
    current.lastConnectedAt = new Date().toISOString();
    current.disconnectReason = null;
    current.reconnectAttempts = 0;
    current.nextRetryAt = null;
    current.circuitState = 'CLOSED';
  }

  private noteProbeFailure(
    hwId: string, current: TransportRuntimeStatus, reason: string,
  ): void {
    current.connected = false;
    current.disconnectReason = reason;
    if (reason === 'CONNECTING') {
      // An open is already in flight; that is neither a success nor
      // a failure for backoff/circuit purposes.
      const state = this.reconnectState.get(hwId)
        ?? { failures: 0, nextProbeNotBefore: 0, circuitOpenUntil: 0 };
      state.nextProbeNotBefore = Date.now() + this.reconnectBaseMs;
      this.reconnectState.set(hwId, state);
      current.nextRetryAt = new Date(state.nextProbeNotBefore).toISOString();
      return;
    }
    const state = this.reconnectState.get(hwId)
      ?? { failures: 0, nextProbeNotBefore: 0, circuitOpenUntil: 0 };
    state.failures += 1;
    current.reconnectAttempts = state.failures;
    const now = Date.now();
    if (state.failures >= this.circuitFailureThreshold) {
      // Circuit breaker: stop hammering a printer that has failed
      // repeatedly; one half-open probe after the cooldown decides.
      state.circuitOpenUntil = now + this.circuitCooldownMs;
      state.nextProbeNotBefore = state.circuitOpenUntil;
      current.circuitState = 'OPEN';
    } else {
      const exponential = Math.min(
        this.reconnectMaxMs,
        this.reconnectBaseMs * 2 ** Math.min(state.failures - 1, 5),
      );
      // ±25% jitter so several failing printers do not retry in lockstep.
      const jittered = exponential * (0.75 + this.random() * 0.5);
      state.nextProbeNotBefore = now + jittered;
      current.circuitState = state.circuitOpenUntil > now ? 'OPEN' : 'HALF_OPEN';
      if (state.circuitOpenUntil <= now) current.circuitState = 'CLOSED';
    }
    this.reconnectState.set(hwId, state);
    current.nextRetryAt = new Date(state.nextProbeNotBefore).toISOString();
  }

  private async probeAllOnce(respectBackoff: boolean): Promise<TransportRuntimeStatus[]> {
    this.lastProbeAt = Date.now();
    const generation = this.managerGeneration;
    let changed = false;
    // Probes run one printer at a time, in slot order (v1.5.3 field
    // report: one Bluetooth printer connects, the second does not,
    // and disconnecting the first lets the second connect). Parallel
    // probes opened both Bluetooth COM ports at the same instant and
    // the second RFCOMM connect failed; a connected printer's probe
    // is instant (open handle), so sequencing costs nothing once
    // both are connected, and writes still run in parallel.
    for (const [hwId, printer] of Array.from(this.printers.entries())) {
      await (async () => {
        const current = this.statuses.get(hwId)!;
        const prevConnected = current.connected;
        if (printer.enabled === false) {
          current.connected = false;
          current.disconnectReason = 'SLOT_OFF';
          current.nextRetryAt = null;
        } else if (
          respectBackoff
          && (this.reconnectState.get(hwId)?.nextProbeNotBefore ?? 0) > Date.now()
        ) {
          // Backoff / circuit cooldown: leave status and attempt
          // count untouched until the retry is due.
          return;
        } else {
          // Capture the assignment this probe belongs to. If the
          // owner reassigns the slot (or the agent stops) while the
          // probe is in flight, its result is generation-stale and
          // must not mark the new assignment connected/disconnected.
          const deviceKey = printerDeviceKey(printer);
          const endpointKey = printerEndpointKey(printer);
          let res: { connected: boolean; reason?: string };
          try {
            res = await this.driver.probe(printer);
          } catch (err) {
            res = { connected: false, reason: safeErrorCode(err) };
          }
          const stillCurrent = generation === this.managerGeneration
            && !this.closed
            && this.printers.get(hwId) !== undefined
            && printerDeviceKey(this.printers.get(hwId)!) === deviceKey
            && printerEndpointKey(this.printers.get(hwId)!) === endpointKey;
          if (!stillCurrent) return;
          current.lastProbeAt = new Date().toISOString();
          if (res.connected) this.noteProbeSuccess(hwId, current);
          else this.noteProbeFailure(hwId, current, res.reason || 'DISCONNECTED');
        }
        if (prevConnected !== current.connected) {
          changed = true;
          if (current.connected) {
            // The Bluetooth adapter just proved it can connect: a
            // disconnected printer's backoff/circuit cooldown (earned
            // while connects were colliding) must not keep it waiting
            // minutes more. It retries on the next loop tick.
            for (const [otherId, other] of this.statuses.entries()) {
              if (otherId !== hwId && !other.connected
                && other.disconnectReason !== 'SLOT_OFF') {
                this.reconnectState.delete(otherId);
                other.nextRetryAt = null;
                other.circuitState = 'CLOSED';
              }
            }
          }
        }
      })();
    }
    const list = this.getStatuses();
    if (changed && this.onStatusChange) {
      this.onStatusChange(list);
    }
    return list;
  }

  /**
   * Called on Windows power-resume (sleep/wake) or Bluetooth radio
   * recovery: backoff/circuit state resets (the world just changed)
   * and reconnection is probed immediately.
   */
  async notifySystemResume(): Promise<TransportRuntimeStatus[]> {
    this.reconnectState.clear();
    for (const status of this.statuses.values()) {
      status.nextRetryAt = null;
      status.circuitState = 'CLOSED';
    }
    return this.probeAll();
  }

  startAutoReconnectLoop(intervalMs = 5000): void {
    this.stopAutoReconnectLoop();
    this.closed = false;
    this.reconnectIntervalMs = Math.max(10, intervalMs);
    const tick = () => {
      void this.probeAll({ respectBackoff: true }).catch(() => undefined);
      this.reconnectTimer = setTimeout(tick, this.reconnectIntervalMs);
      this.reconnectTimer.unref?.();
    };
    this.reconnectTimer = setTimeout(tick, this.reconnectIntervalMs);
    this.reconnectTimer.unref?.();
  }

  stopAutoReconnectLoop(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  /**
   * Close every persistent printer connection (agent stopping).
   * Writes queued behind another job and probes still in flight are
   * generation-stale afterwards: queued writes abort NOT_SENT
   * instead of reopening a printer after stop, and late probe
   * results cannot resurrect a CONNECTED badge.
   */
  async releaseAll(): Promise<void> {
    this.stopAutoReconnectLoop();
    this.closed = true;
    this.managerGeneration += 1;
    await Promise.all(
      Array.from(this.printers.values()).map((p) => this.driver.release?.(p).catch(() => undefined)),
    );
    for (const status of this.statuses.values()) {
      status.connected = false;
      status.disconnectReason = 'AGENT_STOPPED';
      status.nextRetryAt = null;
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
    const seenEndpoints = new Set<string>();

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
      const endpointKey = printerEndpointKey(printer);
      if (seenEndpoints.has(endpointKey)) {
        // Different MAC identities, one physical endpoint: this slot
        // is not a fallback printer, it is the same printer the
        // earlier candidate already reaches. Using it would print
        // on that printer while the record claims another.
        unavailable.push({ slot, displayName: printer.displayName, reason: 'SAME_ENDPOINT_AS_EARLIER_SLOT' });
        continue;
      }
      seenDevices.add(deviceKey);
      seenEndpoints.add(endpointKey);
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
    validatePayload(payload);
    if (this.closed) {
      throw new PrintWriteError('AGENT_STOPPED', safeErrorMessage('AGENT_STOPPED'), 'NOT_SENT');
    }
    const check = validateAgentRouteForJob(documentType, printer, {
      fallbackEnabled: this.fallbackEnabled,
      isFallback: options?.isFallback === true,
    });
    if (!check.ok) {
      throw new PrintWriteError(check.error, `${check.error}: ${check.message}`, 'NOT_SENT');
    }
    // Stale assignment: the descriptor must still be the slot's
    // current registered device/endpoint. A route resolved before
    // the owner reassigned the slot must not print on the old
    // printer (or claim the new one did).
    const registered = this.printers.get(printer.stableHardwareId);
    if (!registered
      || printerDeviceKey(registered) !== printerDeviceKey(printer)
      || printerEndpointKey(registered) !== printerEndpointKey(printer)
      || slotOfPrinter(registered) !== slotOfPrinter(printer)) {
      throw new PrintWriteError('STALE_ASSIGNMENT', safeErrorMessage('STALE_ASSIGNMENT'), 'NOT_SENT');
    }
    const status = this.statuses.get(printer.stableHardwareId);
    if (!status?.connected) {
      throw new PrintWriteError(
        'PRINTER_NOT_CONNECTED', safeErrorMessage('PRINTER_NOT_CONNECTED'), 'NOT_SENT',
      );
    }
    // Serialize per connection endpoint only: two different Bluetooth
    // printers (different MAC addresses, different ports) write
    // concurrently, while slots sharing one port never interleave.
    const endpointKey = printerEndpointKey(printer);
    const previous = this.deviceWriteChains.get(endpointKey) ?? Promise.resolve();
    let releaseChain!: () => void;
    const mine = new Promise<void>((resolve) => { releaseChain = resolve; });
    this.deviceWriteChains.set(endpointKey, previous.then(() => mine));
    await previous;
    let chainHeldByDriver = false;
    try {
      // Re-check after waiting our turn: the agent may have stopped
      // or the slot may have been reassigned while queued, and a
      // queued write must not reopen a released printer.
      if (this.closed) {
        throw new PrintWriteError('AGENT_STOPPED', safeErrorMessage('AGENT_STOPPED'), 'NOT_SENT');
      }
      const current = this.printers.get(printer.stableHardwareId);
      if (!current
        || printerDeviceKey(current) !== printerDeviceKey(printer)
        || printerEndpointKey(current) !== printerEndpointKey(printer)) {
        throw new PrintWriteError('STALE_ASSIGNMENT', safeErrorMessage('STALE_ASSIGNMENT'), 'NOT_SENT');
      }
      const driverWrite = this.driver.write(printer, payload);
      const outcome = await withTimeout(
        driverWrite.then(() => 'written' as const),
        this.writeTimeoutMs,
      );
      if (outcome === 'TIMEOUT') {
        // The caller stops waiting (UNKNOWN: bytes may have printed,
        // never auto-reprinted), but the endpoint chain stays held
        // until the real write settles so the next job's bytes can
        // never overlap this one on the same printer.
        chainHeldByDriver = true;
        void driverWrite.catch(() => undefined).then(() => releaseChain());
        const timeoutError = new PrintWriteError(
          'WRITE_TIMEOUT', safeErrorMessage('WRITE_TIMEOUT'), 'UNKNOWN',
        );
        this.noteProbeFailure(printer.stableHardwareId, status, timeoutError.code);
        this.onStatusChange?.(this.getStatuses());
        throw timeoutError;
      }
      status.lastWriteAt = new Date().toISOString();
      if (!this.closed) {
        status.connected = true;
        status.disconnectReason = null;
      }
    } catch (err) {
      const classified = classifyWriteError(err);
      if (!this.closed
        && classified.code !== 'WRITE_TIMEOUT'
        && classified.code !== 'AGENT_STOPPED'
        && classified.code !== 'STALE_ASSIGNMENT') {
        this.noteProbeFailure(printer.stableHardwareId, status, classified.code);
        this.onStatusChange?.(this.getStatuses());
      }
      throw classified;
    } finally {
      if (!chainHeldByDriver) releaseChain();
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
    if (this.closed) {
      throw new PrintWriteError('AGENT_STOPPED', safeErrorMessage('AGENT_STOPPED'), 'NOT_SENT');
    }
    if (typeof payload !== 'function') validatePayload(payload);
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
      const preferredStatus = route.candidates.find((c) => !c.isFallback)
        ? this.statuses.get(route.candidates.find((c) => !c.isFallback)!.printer.stableHardwareId)
        : undefined;
      const preferredStatusStale = !!preferredStatus?.connected
        && (!preferredStatus.lastProbeAt
          || Date.now() - Date.parse(preferredStatus.lastProbeAt) > this.statusStaleMs);
      if (
        ((!preferredAvailable || freshCandidates.length === 0) &&
        (Date.now() - this.lastProbeAt >= 3000 || (pass === 1 && attempts.length > 0)))
        || (pass === 0 && preferredStatusStale)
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
            deviceKey: printerDeviceKey(candidate.printer),
            endpointKey: printerEndpointKey(candidate.printer),
            bluetoothAddress: normalizeBluetoothAddress(candidate.printer.bluetoothAddress) || undefined,
          };
          attempts.push(attempt);
          options?.onAttempt?.(attempt, candidate);
          return {
            printer: candidate.printer,
            slot: candidate.slot,
            printerLabel: attempt.printerLabel,
            printedDeviceKey: attempt.deviceKey,
            printedBluetoothAddress: attempt.bluetoothAddress,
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
            deviceKey: printerDeviceKey(candidate.printer),
            endpointKey: printerEndpointKey(candidate.printer),
            bluetoothAddress: normalizeBluetoothAddress(candidate.printer.bluetoothAddress) || undefined,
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
