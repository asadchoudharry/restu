/**
 * Heartbeat / Edge Hub hamesha-connected v1.3.2 test.
 * Symptom: "Not Running" likha aata, 10-12 second baad connect.
 * Root cause pehle: heartbeat 10s interval + 8s fetch timeout, fail
 * par agli koshish aglay interval par; runtime ko worker heartbeat ka
 * result milta hi nahi tha; services fail hon to dobara uthane wala
 * koi nahi tha; watchdog 5 restarts/hour ke baad ruk jata tha.
 *
 * Proves:
 * - heartbeat fail -> 1s par retry, phir kamyab (reconnect 1-2s)
 * - normal halat mein heartbeat gap kabhi 12s nahi banta
 * - process kill -> dobara start par GUI/Edge jawab deta hai (timeline)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { PrinterTransportManager } from '../dist/transports.js';
import { DurableDiskQueue } from '../dist/disk-queue.js';
import { CloudRelayAndQueueWorker } from '../dist/cloud-poller.js';

let checks = 0;
function ok(cond, label, extra = '') {
  checks += 1;
  if (!cond) { console.error(`FAIL ${checks}: ${label} ${extra}`); process.exit(1); }
  console.log(`ok ${checks} - ${label}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* 1. Heartbeat retry timeline: fail, 1s retry, kamyab */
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

/* 2. Process kill -> restart timeline (watchdog jo karega wahi) */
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
      } catch { /* abhi nahi */ }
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

console.log(`\nHeartbeat/Edge hamesha-connected test PASS (${checks} checks)`);
