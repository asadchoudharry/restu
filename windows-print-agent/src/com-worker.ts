/**
 * COM port worker process (v1.5.5).
 *
 * A native Windows COM open (fs.promises.open on \\.\COMn) cannot be
 * cancelled once it has started: when a Bluetooth printer is off, the
 * open can block far beyond any in-process timeout, and the Bluetooth
 * connection coordinator then cannot start the second printer's
 * connection at all. The same applies to a COM write that stalls
 * mid-job. No promise race in the parent process can end that native
 * call; only ending the process that owns it can.
 *
 * So every COM port is owned by a dedicated child process: this same
 * executable re-launched with --com-worker (the packaged SEA exe
 * self-spawns; under plain Node the dist/index.js entry is spawned).
 * The worker holds the persistent handle for its one port and speaks
 * newline-delimited JSON over stdin/stdout; print payloads travel as
 * base64. The parent enforces the open and write-stall deadlines by
 * terminating the worker, after which the coordinator proceeds to the
 * next printer within a bounded time. One worker per port keeps
 * writes to different printers parallel while the parent serializes
 * writes to the same printer, exactly as before.
 *
 * Outcome semantics are unchanged and decided by the parent: an open
 * that is killed before any byte was sent is NOT_SENT (fallback-safe);
 * a write that stalls after bytes may have printed is UNKNOWN (never
 * resent in full). The worker reports write progress per chunk so the
 * parent knows whether any byte was accepted before a failure.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const COM_WORKER_FLAG = '--com-worker';

/** Largest payload the worker accepts (the parent caps jobs at 4 MiB). */
const MAX_WORKER_PAYLOAD_BYTES = 8 * 1024 * 1024;
const WORKER_WRITE_CHUNK_BYTES = 16 * 1024;

/** Error carrying only a stable code (and errno), never raw OS text. */
export class ComWorkerError extends Error {
  readonly code: string;
  readonly errno?: number;

  constructor(code: string, errno?: number) {
    super(code);
    this.name = 'ComWorkerError';
    this.code = code;
    this.errno = errno;
  }
}

interface WorkerRequest {
  id: number;
  op: 'open' | 'write' | 'stat' | 'close';
  path?: string;
  data?: string;
}

interface WorkerResponse {
  id: number;
  ok?: boolean;
  progress?: number;
  bytesWritten?: number;
  code?: string;
  errno?: number;
}

/**
 * Worker side: runs inside the child process. Holds one persistent
 * COM handle, processes requests strictly in order, and exits when
 * the parent closes stdin (parent gone) or after a close request.
 * A blocked native open/write here can always be ended by the parent
 * terminating this process.
 */
export function runComWorker(): void {
  let handle: fs.promises.FileHandle | null = null;
  let queue: Promise<void> = Promise.resolve();
  let buffer = '';

  const send = (response: WorkerResponse, after?: () => void): void => {
    process.stdout.write(`${JSON.stringify(response)}\n`, after);
  };

  const fail = (id: number, err: unknown): void => {
    const code = String((err as NodeJS.ErrnoException)?.code || 'COM_WORKER_FAILED');
    const errno = Number((err as NodeJS.ErrnoException)?.errno);
    send({
      id,
      ok: false,
      code: /^[A-Z][A-Z0-9_]{1,63}$/.test(code) ? code : 'COM_WORKER_FAILED',
      errno: Number.isFinite(errno) && errno !== 0 ? errno : undefined,
    });
  };

  const handleRequest = async (request: WorkerRequest): Promise<void> => {
    const { id, op } = request;
    try {
      if (op === 'open') {
        if (handle) throw new ComWorkerError('COM_ALREADY_OPEN');
        const devicePath = String(request.path || '');
        if (!devicePath || devicePath.length > 512) throw new ComWorkerError('COM_PORT_INVALID');
        // This native open is the call that can block indefinitely on
        // Windows; it runs here so the parent can terminate it.
        handle = await fs.promises.open(devicePath, 'r+');
        send({ id, ok: true });
        return;
      }
      if (op === 'write') {
        if (!handle) throw new ComWorkerError('PRINTER_NOT_CONNECTED');
        const payload = Buffer.from(String(request.data || ''), 'base64');
        if (payload.length === 0 || payload.length > MAX_WORKER_PAYLOAD_BYTES) {
          throw new ComWorkerError('PAYLOAD_TOO_LARGE');
        }
        let written = 0;
        while (written < payload.length) {
          const { bytesWritten } = await handle.write(
            payload, written, payload.length - written,
          );
          if (bytesWritten <= 0) throw new ComWorkerError('COM_WRITE_STALLED');
          written += bytesWritten;
          send({ id, progress: written });
        }
        send({ id, ok: true, bytesWritten: written });
        return;
      }
      if (op === 'stat') {
        if (!handle) throw new ComWorkerError('PRINTER_NOT_CONNECTED');
        await handle.stat();
        send({ id, ok: true });
        return;
      }
      if (op === 'close') {
        const closing = handle;
        handle = null;
        if (closing) await closing.close().catch(() => undefined);
        send({ id, ok: true }, () => process.exit(0));
        return;
      }
      throw new ComWorkerError('COM_WORKER_BAD_REQUEST');
    } catch (err) {
      fail(id, err);
    }
  };

  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk: string) => {
    buffer += chunk;
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf('\n');
      if (!line) continue;
      let request: WorkerRequest;
      try {
        request = JSON.parse(line) as WorkerRequest;
      } catch {
        continue;
      }
      if (!Number.isInteger(request.id)) continue;
      queue = queue.then(() => handleRequest(request));
    }
  });
  // Parent process is gone: never linger holding a printer port.
  process.stdin.on('end', () => process.exit(0));
  process.stdin.on('close', () => process.exit(0));
}

export interface ComWorkerCommand {
  command: string;
  args: string[];
}

/**
 * How to launch the worker: the same executable with --com-worker.
 * - Packaged SEA exe: process.execPath is the agent exe itself, so it
 *   self-spawns (the entry dispatch routes --com-worker before the
 *   single-instance lock and any service start).
 * - Plain Node (dist/index.js): spawn Node with the sibling index.js
 *   entry next to this module, so tests importing dist/transports.js
 *   directly still reach the real worker instead of re-running the
 *   importing script.
 * - Bundled bundle.cjs under Node: import.meta.url is empty in the
 *   CJS bundle, so the argv entry script is reused.
 */
export function resolveComWorkerCommand(override?: ComWorkerCommand): ComWorkerCommand {
  if (override) return override;
  const execBase = path.basename(process.execPath).toLowerCase();
  const argvEntry = process.argv[1] || '';
  const entryBase = path.basename(argvEntry).toLowerCase();
  const isNodeRuntime = execBase === 'node' || execBase === 'node.exe';
  if (!isNodeRuntime && (execBase.startsWith('zillbill-print-agent') || entryBase === execBase)) {
    return { command: process.execPath, args: [COM_WORKER_FLAG] };
  }
  try {
    const siblingEntry = path.join(path.dirname(fileURLToPath(import.meta.url)), 'index.js');
    if (fs.existsSync(siblingEntry)) {
      return { command: process.execPath, args: [siblingEntry, COM_WORKER_FLAG] };
    }
  } catch {
    // CJS bundle: import.meta.url is empty; fall through to argv entry.
  }
  if (/\.(?:js|cjs|mjs)$/i.test(argvEntry)) {
    return { command: process.execPath, args: [argvEntry, COM_WORKER_FLAG] };
  }
  return { command: process.execPath, args: [COM_WORKER_FLAG] };
}

interface PendingRequest {
  resolve: (response: WorkerResponse) => void;
  reject: (err: ComWorkerError) => void;
  onProgress?: (bytesWritten: number) => void;
}

/**
 * Parent side handle for one COM port. The child process is spawned
 * on open and stays alive holding the persistent handle until close,
 * a deadline kill, or release. kill() terminates the child, which is
 * the only reliable way to end a blocked native COM open/write.
 */
export class ComWorkerHandle {
  private child: ChildProcess | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private stdoutBuffer = '';
  private exitPromise: Promise<void> | null = null;
  private exited = false;
  /** Code reported to pending requests when this worker is ended. */
  private endCode = 'COM_WORKER_EXITED';

  constructor(private readonly command: ComWorkerCommand) {}

  get pid(): number | undefined {
    return this.child?.pid;
  }

  get isExited(): boolean {
    return this.exited;
  }

  async open(devicePath: string): Promise<ComWorkerHandle> {
    this.spawnChild();
    try {
      await this.request({ op: 'open', path: devicePath });
    } catch (err) {
      // A failed open holds no handle; end the worker instead of
      // leaving an idle child process behind for every retry.
      await this.killAndWait('COM_WORKER_EXITED');
      throw err;
    }
    return this;
  }

  /**
   * Write the whole payload. The stall deadline applies between
   * progress reports: a printer that keeps accepting data may take
   * as long as it needs, while one that stops accepting data is
   * terminated at the deadline and reported as COM_WRITE_TIMEOUT.
   */
  async writeAll(
    payload: Buffer,
    stallTimeoutMs: number,
    onProgress?: (bytesWritten: number) => void,
  ): Promise<number> {
    let stallTimer: NodeJS.Timeout | null = null;
    let rejectStall!: (err: ComWorkerError) => void;
    const stalled = new Promise<never>((_resolve, reject) => { rejectStall = reject; });
    const armStallTimer = (): void => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        // Bytes may already have printed; the caller maps this to
        // UNKNOWN. Terminating the worker ends the blocked native
        // write and frees the port for a clean reconnect.
        void this.killAndWait('COM_WRITE_TIMEOUT');
        rejectStall(new ComWorkerError('COM_WRITE_TIMEOUT'));
      }, stallTimeoutMs);
    };
    armStallTimer();
    try {
      const response = await Promise.race([
        this.request(
          { op: 'write', data: payload.toString('base64') },
          (bytesWritten) => {
            armStallTimer();
            onProgress?.(bytesWritten);
          },
        ),
        stalled,
      ]);
      return response.bytesWritten ?? payload.length;
    } finally {
      if (stallTimer) clearTimeout(stallTimer);
    }
  }

  async stat(): Promise<void> {
    await this.request({ op: 'stat' });
  }

  /** Chunk write kept for interface parity; writeAll is the real path. */
  async write(buffer: Buffer, offset: number, length: number): Promise<{ bytesWritten: number }> {
    const written = await this.writeAll(buffer.subarray(offset, offset + length), 30_000);
    return { bytesWritten: written };
  }

  /**
   * Orderly close: ask the worker to close its handle and exit, but
   * never wait indefinitely — a worker blocked in a native call
   * cannot answer, so after a short grace it is terminated.
   */
  async close(): Promise<void> {
    if (!this.child || this.exited) return;
    this.endCode = 'CONNECTION_RELEASED';
    if (this.pending.size > 0) {
      // A request is still in flight (for example a stalled write or
      // stat): the worker processes requests in order, so a close
      // request would queue behind the blocked native call. End the
      // worker now; pending requests reject CONNECTION_RELEASED.
      await this.killAndWait('CONNECTION_RELEASED');
      return;
    }
    void this.request({ op: 'close' }).catch(() => undefined);
    const exitedInGrace = await this.waitForExit(1200);
    if (!exitedInGrace) await this.killAndWait('CONNECTION_RELEASED');
  }

  /** Terminate the worker now; resolves once it has actually exited. */
  async killAndWait(code = 'CONNECTION_RELEASED', waitMs = 2000): Promise<void> {
    if (!this.child || this.exited) return;
    this.endCode = code;
    try {
      this.child.kill('SIGKILL');
    } catch {
      // Already gone; the exit handler settles pending requests.
    }
    await this.waitForExit(waitMs);
  }

  private spawnChild(): void {
    if (this.child) throw new ComWorkerError('COM_ALREADY_OPEN');
    const child = spawn(this.command.command, this.command.args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;
    this.exitPromise = new Promise<void>((resolve) => {
      let settled = false;
      const done = (): void => {
        if (settled) return;
        settled = true;
        this.exited = true;
        const err = new ComWorkerError(this.endCode);
        for (const pending of this.pending.values()) pending.reject(err);
        this.pending.clear();
        resolve();
      };
      child.once('exit', done);
      child.once('error', (err) => {
        // Spawn failure (for example the executable is missing): keep
        // the OS code so the parent can classify it as NOT_SENT.
        const code = String((err as NodeJS.ErrnoException)?.code || '');
        if (/^[A-Z][A-Z0-9_]{1,63}$/.test(code)) this.endCode = code;
        done();
      });
    });
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => this.onStdout(chunk));
    // Worker diagnostics never reach logs or the GUI; drain stderr so
    // a chatty failure cannot block the child on a full pipe.
    child.stderr?.resume();
    child.stdin?.on('error', () => undefined);
  }

  private onStdout(chunk: string): void {
    this.stdoutBuffer += chunk;
    let newline = this.stdoutBuffer.indexOf('\n');
    while (newline >= 0) {
      const line = this.stdoutBuffer.slice(0, newline).trim();
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1);
      newline = this.stdoutBuffer.indexOf('\n');
      if (!line) continue;
      let response: WorkerResponse;
      try {
        response = JSON.parse(line) as WorkerResponse;
      } catch {
        continue;
      }
      const pending = this.pending.get(response.id);
      if (!pending) continue;
      if (typeof response.progress === 'number') {
        pending.onProgress?.(response.progress);
        continue;
      }
      this.pending.delete(response.id);
      if (response.ok) pending.resolve(response);
      else pending.reject(new ComWorkerError(response.code || 'COM_WORKER_FAILED', response.errno));
    }
  }

  private request(
    request: Omit<WorkerRequest, 'id'>,
    onProgress?: (bytesWritten: number) => void,
  ): Promise<WorkerResponse> {
    if (!this.child || this.exited || !this.child.stdin?.writable) {
      return Promise.reject(new ComWorkerError(this.endCode));
    }
    const id = this.nextId++;
    return new Promise<WorkerResponse>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onProgress });
      this.child!.stdin!.write(`${JSON.stringify({ id, ...request })}\n`, (err) => {
        if (err && this.pending.delete(id)) reject(new ComWorkerError(this.endCode));
      });
    });
  }

  private async waitForExit(ms: number): Promise<boolean> {
    if (this.exited || !this.exitPromise) return true;
    let timer: NodeJS.Timeout | null = null;
    const timedOut = new Promise<'TIMEOUT'>((resolve) => {
      timer = setTimeout(() => resolve('TIMEOUT'), ms);
    });
    const result = await Promise.race([this.exitPromise.then(() => 'EXITED' as const), timedOut]);
    if (timer) clearTimeout(timer);
    return result === 'EXITED';
  }
}
