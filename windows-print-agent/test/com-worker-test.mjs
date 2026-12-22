/**
 * COM worker isolation tests (v1.5.5).
 *
 * The native Windows COM open cannot be cancelled in-process, so a
 * stalled first Bluetooth open used to block the second printer
 * indefinitely through the connection coordinator. Each port now
 * lives in a killable worker process; these tests prove with a
 * fixture worker (simulated blocked native calls) and with the real
 * worker (file-backed ports off Windows) that:
 * - a stalled open is terminated at the deadline (NOT_SENT) and the
 *   second printer then connects and prints, in bounded time;
 * - writes to different printers run in parallel, writes to the
 *   same printer serialize;
 * - a stalled write is terminated and reported UNKNOWN;
 * - the real worker holds a persistent handle across writes,
 *   reconnects after release, and reports real OS error codes;
 * - version parity across package.json, package-lock.json,
 *   AGENT_VERSION and the installer scripts/docs.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWindowsTransportDriver } from '../dist/transports.js';
import { AGENT_VERSION } from '../dist/index.js';

let checks = 0;
function ok(cond, label, extra = '') {
  checks += 1;
  if (!cond) { console.error(`FAIL ${checks}: ${label} ${extra}`); process.exit(1); }
  console.log(`ok ${checks} - ${label}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = path.join(root, 'test', 'fixtures', 'com-worker-fixture.mjs');

const printer = (slot, comPort) => ({
  stableHardwareId: `slot-${slot.toLowerCase()}`,
  displayName: `${slot} Printer`,
  transport: 'BLUETOOTH',
  purpose: slot === 'BILL' ? 'BILL_DOCUMENT' : 'KOT_KITCHEN_1',
  slot, enabled: true, comPort,
  bluetoothAddress: slot === 'BILL' ? 'AA:BB:CC:DD:EE:01' : 'AA:BB:CC:DD:EE:02',
});

function fixtureDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-com-worker-'));
  process.env.ZB_FIXTURE_DIR = dir;
  return dir;
}
function events(dir) {
  try {
    return fs.readFileSync(path.join(dir, 'events.log'), 'utf8')
      .trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
  } catch { return []; }
}
function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}
async function waitPidDead(pid, ms = 3000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (!pidAlive(pid)) return true;
    await sleep(25);
  }
  return !pidAlive(pid);
}
const fixtureDriver = (options = {}) => createWindowsTransportDriver({
  bluetoothSettleMs: 0,
  comWorkerCommand: { command: process.execPath, args: [fixture] },
  ...options,
});

/* 1. Stalled first Bluetooth open: terminated at the deadline, the
   second printer connects afterwards and prints. Bounded time. */
{
  const dir = fixtureDir();
  process.env.ZB_FIXTURE_STALL_OPEN = 'COM91';
  delete process.env.ZB_FIXTURE_STALL_WRITE;
  delete process.env.ZB_FIXTURE_SLOW_WRITE;
  const driver = fixtureDriver({ openTimeoutMs: 300, probeTimeoutMs: 5000, writeTimeoutMs: 2000 });
  const first = printer('BILL', 'COM91');
  const second = printer('KOT1', 'COM92');
  const started = Date.now();
  const [firstProbe, secondProbe] = await Promise.all([driver.probe(first), driver.probe(second)]);
  const elapsed = Date.now() - started;
  ok(!firstProbe.connected && firstProbe.reason === 'COM_OPEN_TIMEOUT:COM91',
    'stalled open ends as COM_OPEN_TIMEOUT (NOT_SENT, fallback-safe)', JSON.stringify(firstProbe));
  ok(secondProbe.connected, 'second printer connects after the stalled open is terminated');
  ok(elapsed < 3000, 'coordinator proceeds in bounded time', `${elapsed}ms`);
  const stalledPid = Number(fs.readFileSync(path.join(dir, 'COM91.pid'), 'utf8'));
  ok(await waitPidDead(stalledPid), 'stalled worker process was actually terminated', `pid=${stalledPid}`);
  const log = events(dir);
  const firstStart = log.findIndex((e) => e.event === 'open-start' && e.port === 'COM91');
  const secondStart = log.findIndex((e) => e.event === 'open-start' && e.port === 'COM92');
  ok(firstStart >= 0 && secondStart > firstStart
    && log[secondStart].at - log[firstStart].at >= 250,
  'second physical open starts only after the first is terminated (coordinator order kept)',
  JSON.stringify(log));
  await driver.write(second, Buffer.from('KOT BYTES'));
  ok(fs.readFileSync(path.join(dir, 'COM92.bin'), 'utf8') === 'KOT BYTES',
    'second printer prints after the first open stalled');
  // A write to the stalled printer is NOT_SENT and bounded too, and
  // does not disturb the connected second printer.
  const writeStarted = Date.now();
  let err = null;
  try { await driver.write(first, Buffer.from('BILL BYTES')); } catch (e) { err = e; }
  ok(err?.code === 'COM_OPEN_TIMEOUT' && err.outcome === 'NOT_SENT' && Date.now() - writeStarted < 3000,
    'write to stalled printer: bounded NOT_SENT, fallback may proceed', err?.message);
  ok((await driver.probe(second)).connected, 'second printer still connected afterwards');
  await driver.release(second);
  fs.rmSync(dir, { recursive: true, force: true });
}

/* 2. Parallel writes to different printers; serialized writes to
   the same printer. */
{
  const dir = fixtureDir();
  delete process.env.ZB_FIXTURE_STALL_OPEN;
  process.env.ZB_FIXTURE_SLOW_WRITE = 'COM93,COM94';
  const driver = fixtureDriver({ openTimeoutMs: 2000, writeTimeoutMs: 5000 });
  const a = printer('BILL', 'COM93');
  const b = printer('KOT1', 'COM94');
  await Promise.all([driver.probe(a), driver.probe(b)]);
  let started = Date.now();
  await Promise.all([driver.write(a, Buffer.from('AAAA')), driver.write(b, Buffer.from('BBBB'))]);
  const parallelMs = Date.now() - started;
  ok(parallelMs < 550, 'different printers print in parallel (two 300ms writes overlap)', `${parallelMs}ms`);
  started = Date.now();
  await Promise.all([driver.write(a, Buffer.from('1111')), driver.write(a, Buffer.from('2222'))]);
  const serialMs = Date.now() - started;
  ok(serialMs >= 550, 'same printer writes serialize (bytes never interleave)', `${serialMs}ms`);
  ok(fs.readFileSync(path.join(dir, 'COM93.bin'), 'utf8') === 'AAAA11112222',
    'same-printer payloads arrive whole and in order');
  await driver.release(a);
  await driver.release(b);
  fs.rmSync(dir, { recursive: true, force: true });
}

/* 3. Stalled write: terminated at the stall deadline, UNKNOWN, and
   the port reconnects cleanly afterwards. */
{
  const dir = fixtureDir();
  delete process.env.ZB_FIXTURE_SLOW_WRITE;
  process.env.ZB_FIXTURE_STALL_WRITE = 'COM95';
  const driver = fixtureDriver({ openTimeoutMs: 2000, writeTimeoutMs: 300 });
  const a = printer('BILL', 'COM95');
  ok((await driver.probe(a)).connected, 'write-stall printer connects first');
  const pid = Number(fs.readFileSync(path.join(dir, 'COM95.pid'), 'utf8'));
  const started = Date.now();
  let err = null;
  try { await driver.write(a, Buffer.from('PARTIAL JOB')); } catch (e) { err = e; }
  ok(err?.code === 'COM_WRITE_TIMEOUT' && err.outcome === 'UNKNOWN' && Date.now() - started < 3000,
    'stalled write: bounded UNKNOWN, never resent in full', err?.message);
  ok(await waitPidDead(pid), 'stalled write worker was terminated', `pid=${pid}`);
  delete process.env.ZB_FIXTURE_STALL_WRITE;
  await sleep(50);
  ok((await driver.probe(a)).connected, 'port reconnects cleanly after the write-stall kill');
  await driver.write(a, Buffer.from('NEXT JOB'));
  ok(fs.readFileSync(path.join(dir, 'COM95.bin'), 'utf8') === 'NEXT JOB',
    'next job prints on the reconnected port');
  await driver.release(a);
  fs.rmSync(dir, { recursive: true, force: true });
}

/* 4. Real worker process: persistent handle, parallel file-backed
   ports, release and reconnect, real OS error codes. On Windows the
   file-backed ports are not valid COM names, so only the bounded
   NOT_SENT error path is exercised there. */
{
  delete process.env.ZB_FIXTURE_DIR;
  const driver = createWindowsTransportDriver({
    openTimeoutMs: 3000, writeTimeoutMs: 3000, bluetoothSettleMs: 0,
  });
  if (process.platform === 'win32') {
    const missing = printer('BILL', 'COM96');
    const probe = await driver.probe(missing);
    ok(!probe.connected && probe.reason !== 'CONNECTING',
      'real worker reports a missing COM port instead of hanging', JSON.stringify(probe));
    let err = null;
    try { await driver.write(missing, Buffer.from('X')); } catch (e) { err = e; }
    ok(err && err.outcome === 'NOT_SENT', 'real worker open failure is NOT_SENT', err?.message);
  } else {
    const dir = `ZB-COMWORKER-${process.pid}`;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'COM71'), '');
    fs.writeFileSync(path.join(dir, 'COM72'), '');
    const a = printer('BILL', path.join(dir, 'COM71'));
    const b = printer('KOT1', path.join(dir, 'COM72'));
    const [probeA, probeB] = await Promise.all([driver.probe(a), driver.probe(b)]);
    ok(probeA.connected && probeB.connected, 'real workers connect both printers at the same time');
    await Promise.all([driver.write(a, Buffer.from('HELLO A')), driver.write(b, Buffer.from('HELLO B'))]);
    await driver.write(a, Buffer.from(' AGAIN'));
    ok(fs.readFileSync(path.join(dir, 'COM71'), 'utf8').includes('HELLO A')
      && fs.readFileSync(path.join(dir, 'COM72'), 'utf8').includes('HELLO B'),
    'real worker writes land on both ports, handle stays open between jobs');
    await driver.release(a);
    await driver.write(a, Buffer.from('RECONNECTED'));
    ok(fs.readFileSync(path.join(dir, 'COM71'), 'utf8').includes('RECONNECTED'),
      'real worker reconnects after release');
    await driver.release(a);
    await driver.release(b);
    const missing = printer('BILL', path.join(dir, 'COM404'));
    const probe = await driver.probe(missing);
    ok(!probe.connected && /^ENOENT:/.test(probe.reason || ''),
      'real worker preserves the OS error code', probe.reason);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/* 5. Version parity: one release version everywhere it is stamped. */
{
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  ok(pkg.version === '1.5.5', 'package.json version is 1.5.5', pkg.version);
  ok(lock.version === pkg.version && lock.packages[''].version === pkg.version,
    'package-lock.json version matches package.json');
  ok(AGENT_VERSION === pkg.version, 'AGENT_VERSION matches package.json', AGENT_VERSION);
  const indexSource = fs.readFileSync(path.join(root, 'src', 'index.ts'), 'utf8');
  ok(indexSource.includes(`AGENT_VERSION = '${pkg.version}'`),
    'src/index.ts AGENT_VERSION literal matches');
  const stamped = [
    'installer/Install-ZillBill-Print-Agent.ps1',
    'installer/Watchdog-ZillBill-Print-Agent.ps1',
    'installer/README-INSTALL.md',
  ];
  for (const file of stamped) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    ok(text.includes(`v${pkg.version}`) && !text.includes('v1.5.4 -') && !text.includes('v1.5.4`'),
      `${file} is stamped v${pkg.version}`);
  }
  const installScript = fs.readFileSync(path.join(root, stamped[0]), 'utf8');
  ok(installScript.includes(`ZillBill Print Agent v${pkg.version}`),
    'installer version check expects the current version output');
}

console.log(`\nCOM worker test PASS (${checks} checks)`);
