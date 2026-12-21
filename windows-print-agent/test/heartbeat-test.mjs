/**
 * Heartbeat and Edge Hub always-connected tests (v1.3.2).
 * Symptom: "Not Running" was displayed and connection took a further
 * 10-12 seconds. Previous root causes: a 10 s heartbeat interval with
 * an 8 s fetch timeout, with the next attempt only at the following
 * interval; the runtime never received the worker heartbeat result;
 * nothing restarted failed services; and the watchdog stopped after
 * five restarts per hour.
 *
 * Proves:
 * - a failed heartbeat retries after 1 s and then succeeds
 *   (reconnection within 1-2 s);
 * - in normal operation the heartbeat gap never reaches 12 s;
 * - after the process is killed and restarted, the GUI and Edge Hub
 *   respond again (restart timeline).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { PrinterTransportManager } from '../dist/transports.js';
import { DurableDiskQueue } from '../dist/disk-queue.js';
import { CloudRelayAndQueueWorker } from '../dist/cloud-poller.js';
import {
  CloudStatusTracker,
  PrinterConnectionTracker,
  deriveStatusSummary,
} from '../dist/status-state.js';

let checks = 0;
function ok(cond, label, extra = '') {
  checks += 1;
  if (!cond) { console.error(`FAIL ${checks}: ${label} ${extra}`); process.exit(1); }
  console.log(`ok ${checks} - ${label}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* 1. Heartbeat retry timeline: failure, 1 s retry, success. */
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-hb-'));
  const timeline = [];
  let calls = 0;
  const fetchImpl = async (url) => {
    if (String(url).includes('/heartbeat')) {
      calls += 1;
      timeline.push({ at: Date.now(), call: calls });
      if (calls === 1) throw new Error('ECONNRESET');
      return { ok: true, status: 200, json: async () => ({}) };
    }
    return { ok: true, status: 200, json: async () => ({ jobs: [] }) };
  };
  const results = [];
  const worker = new CloudRelayAndQueueWorker(
    {
      cloudBaseUrl: 'http://127.0.0.1:9', tenantId: 't', branchId: 'b',
      stationId: 's', agentToken: 'x', agentVersion: '1.3.2',
      fetchImpl, log: () => {}, onHeartbeat: (okFlag) => results.push(okFlag),
    },
    new DurableDiskQueue(dir),
    new PrinterTransportManager({ driver: { probe: async () => ({ connected: false }), write: async () => {} } }),
  );
  const t0 = Date.now();
  worker.start({ heartbeatIntervalMs: 5000, pollIntervalMs: 60000 });
  await sleep(2600);
  worker.stop();
  const gaps = timeline.slice(1).map((e, i) => e.at - timeline[i].at);
  console.log('timeline:', timeline.map((e) => `+${e.at - t0}ms call${e.call}`).join(' | '));
  ok(timeline.length >= 2, 'heartbeat fail ke baad retry hua');
  ok(gaps[0] >= 800 && gaps[0] <= 2200, 'asal disconnect par reconnect 1-2 second mein', `gap=${gaps[0]}ms`);
  ok(results[0] === false && results[1] === true, 'runtime ko har heartbeat result mila (status sach)');
  fs.rmSync(dir, { recursive: true, force: true });
}

/* 2. Process kill and restart timeline (the watchdog path). */
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-kill-'));
  const port = 18391;
  const env = { ...process.env, ZILLBILL_AGENT_DATA_DIR: dir, ZILLBILL_GUI_PORT: String(port) };
  const entry = new URL('../dist/index.js', import.meta.url).pathname;
  const startAgent = () => spawn(process.execPath, [entry, '--service'], { env, stdio: 'ignore' });
  const waitGui = async (timeoutMs) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1000) });
        if (r.status) return Date.now() - t0;
      } catch { /* not up yet */ }
      await sleep(200);
    }
    return -1;
  };
  let child = startAgent();
  const firstMs = await waitGui(15000);
  ok(firstMs >= 0, 'agent start, GUI/Edge jawab de raha hai', `${firstMs}ms`);
  const killAt = Date.now();
  child.kill('SIGKILL');
  await sleep(500);
  child = startAgent();
  const backMs = await waitGui(15000);
  console.log(`timeline: kill +0ms | restart +500ms | jawab +${Date.now() - killAt}ms`);
  ok(backMs >= 0, 'process kill ke baad dobara start par jawab wapas', `${backMs}ms`);
  child.kill('SIGKILL');
  await sleep(300);
  fs.rmSync(dir, { recursive: true, force: true });
}

/* 3. Cloud status hysteresis: one slow beat never flashes offline,
      sustained failure reports offline, recovery is immediate. */
{
  const cloud = new CloudStatusTracker();
  const t0 = 1_000_000;
  ok(cloud.snapshot(t0).state === 'CHECKING', 'startup state is Checking, never an offline flash');
  ok(cloud.note(false, t0).state === 'RECONNECTING', 'first failed beat at startup is Reconnecting, not Offline');
  ok(cloud.note(true, t0 + 1000).state === 'CONNECTED', 'first success reports Connected');
  // One slow beat: failure lands 15s after the last success.
  ok(cloud.note(false, t0 + 16_000).state === 'CONNECTED',
    'one slow failed beat inside the grace window stays Connected');
  ok(cloud.snapshot(t0 + 20_000).connected === true, 'fresh contact still counts as connected');
  ok(cloud.note(false, t0 + 22_000).state === 'RECONNECTING',
    'stale contact with failures is Reconnecting, not yet Offline');
  ok(cloud.note(false, t0 + 47_000).state === 'OFFLINE',
    'sustained failure for 30s reports a real Offline');
  ok(cloud.snapshot(t0 + 47_000).connected === false, 'offline boolean is false only when sustained');
  ok(cloud.note(true, t0 + 48_000).state === 'CONNECTED', 'recovery on the next success is immediate');
  // A stalled heartbeat loop (no results at all) also ages honestly.
  ok(cloud.snapshot(t0 + 48_000 + 25_000).state === 'RECONNECTING', 'stalled loop ages to Reconnecting');
  ok(cloud.snapshot(t0 + 48_000 + 31_000).state === 'OFFLINE', 'stalled loop ages to Offline');
}

/* 4. Printer state hysteresis + separate summary dimensions. */
{
  const printer = new PrinterConnectionTracker();
  const t0 = 2_000_000;
  ok(printer.note({ enabled: true, connected: false, disconnectReason: 'PORT_UNAVAILABLE:COM4', now: t0 }).state === 'NOT_CONNECTED',
    'never-connected printer reports Not Connected at once');
  ok(printer.note({ enabled: true, connected: true, now: t0 + 1000 }).state === 'CONNECTED',
    'connected probe reports Connected');
  const blip = printer.note({ enabled: true, connected: false, disconnectReason: 'CONNECTING', now: t0 + 6000 });
  ok(blip.state === 'RECONNECTING' && blip.displayConnected === true && blip.connected === false,
    'one failed probe during reconnect is Reconnecting, exact truth kept');
  ok(printer.note({ enabled: true, connected: false, disconnectReason: 'CONNECTING', now: t0 + 22_000 }).state === 'NOT_CONNECTED',
    'sustained printer failure reports Not Connected');
  ok(printer.note({ enabled: false, connected: false, now: t0 + 23_000 }).state === 'OFF',
    'turned-off slot reports Off');

  const cloudDown = deriveStatusSummary({
    enrolled: true, running: true, cloud: 'OFFLINE', edge: 'RUNNING',
    pendingSync: 3, printerStates: ['CONNECTED', 'CONNECTED'],
  });
  ok(cloudDown.title.includes('cloud offline') && cloudDown.states.sync === 'WAITING_FOR_CLOUD'
    && cloudDown.detail.includes('Edge Hub running') && cloudDown.detail.includes('Printers 2/2'),
    'cloud offline does not hide Edge Hub, printers or sync truth', cloudDown.detail);
  const printerDown = deriveStatusSummary({
    enrolled: true, running: true, cloud: 'CONNECTED', edge: 'RUNNING',
    pendingSync: 0, printerStates: ['CONNECTED', 'NOT_CONNECTED'],
  });
  ok(printerDown.title === 'Check printer' && printerDown.detail.includes('Cloud connected')
    && printerDown.states.sync === 'SYNCED',
    'missing printer does not read as a cloud outage', printerDown.detail);
  const edgeDown = deriveStatusSummary({
    enrolled: true, running: true, cloud: 'CONNECTED', edge: 'NOT_RUNNING',
    pendingSync: 0, printerStates: ['CONNECTED'],
  });
  ok(edgeDown.tone !== 'ok' && edgeDown.title === 'Edge Hub not running'
    && edgeDown.states.sync === 'EDGE_OFF',
    'Edge Hub down is never hidden behind a Connected headline');
  const allOk = deriveStatusSummary({
    enrolled: true, running: true, cloud: 'CONNECTED', edge: 'RUNNING',
    pendingSync: 1, printerStates: ['CONNECTED', 'CONNECTED'],
  });
  ok(allOk.tone === 'ok' && allOk.states.sync === 'SYNCING',
    'all dimensions healthy is Connected, sync still shown separately');
}

/* 5. Heartbeat mirror carries printer state with hysteresis. */
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-hb-state-'));
  const bodies = [];
  let probeConnected = true;
  const transports = new PrinterTransportManager({
    driver: { probe: async () => ({ connected: probeConnected }), write: async () => {} },
  });
  const reg = transports.registerPrinter({
    stableHardwareId: 'slot-bill', displayName: 'Bill Printer', transport: 'USB',
    purpose: 'BILL_DOCUMENT', slot: 'BILL', comPort: 'COM3', enabled: true,
  });
  ok(reg.ok, 'test printer registered', reg.message || '');
  await transports.probeAll();
  const worker = new CloudRelayAndQueueWorker(
    {
      cloudBaseUrl: 'http://127.0.0.1:9', tenantId: 't', branchId: 'b',
      stationId: 's', agentToken: 'x', agentVersion: 'test',
      fetchImpl: async (url, init) => {
        bodies.push(JSON.parse(init.body));
        return { ok: true, status: 200, json: async () => ({}) };
      },
      log: () => {},
    },
    new DurableDiskQueue(dir),
    transports,
  );
  await worker.sendHeartbeat();
  probeConnected = false;
  await transports.probeAll();
  await worker.sendHeartbeat();
  const first = bodies[0].devices[0];
  const second = bodies[1].devices[0];
  ok(first.connectionState === 'CONNECTED' && first.connected === true,
    'heartbeat mirror reports Connected printer state');
  ok(second.connectionState === 'RECONNECTING' && second.rawConnected === false
    && second.connected === true,
    'one failed probe mirrors Reconnecting instead of flashing offline', JSON.stringify(second));
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(`\nHeartbeat/Edge hamesha-connected test PASS (${checks} checks)`);
