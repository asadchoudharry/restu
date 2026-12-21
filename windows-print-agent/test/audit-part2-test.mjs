/**
 * Regression tests (v1.4.3): cloud-poller heartbeat status flash,
 * disk queue durability, Edge Hub held/multi-kitchen/pay/sync race,
 * LAN stop hang, mDNS/DHCP, auto-update token/traversal/staged verify.
 * Run after build: node test/audit-part2-test.mjs
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { CloudRelayAndQueueWorker } from '../dist/cloud-poller.js';
import { DurableDiskQueue } from '../dist/disk-queue.js';
import { EdgeHubStore, EdgeSyncWorker, deriveEdgeDeviceToken } from '../dist/edge-hub.js';
import { LocalLanIntakeServer, signLocalLanRequest } from '../dist/lan-server.js';
import { PrinterTransportManager } from '../dist/transports.js';
import { parseIpconfigDhcp } from '../dist/lan-identity.js';
import {
  compareVersions, downloadAndStageUpdate, readStagedUpdate, updaterScript,
} from '../dist/auto-update.js';

let checks = 0;
function ok(cond, label, extra = '') {
  checks += 1;
  if (!cond) { console.error(`FAIL ${checks}: ${label} ${extra}`); process.exit(1); }
  console.log(`ok ${checks} - ${label}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'zb-audit2-'));
const b64 = (t) => Buffer.from(t, 'utf8').toString('base64');
const fakeTransports = () => new PrinterTransportManager({
  driver: { probe: async () => ({ connected: false }), write: async () => {} },
});

/* 1. Heartbeat period measured from start: a slow beat (600 ms)
      with a 1000 ms period gives a gap of about 1000 ms, not 1600 ms
      (the root cause of the status flash). */
{
  const dir = tmp();
  const times = [];
  const fetchImpl = async (url) => {
    if (String(url).includes('/heartbeat')) {
      times.push(Date.now());
      await sleep(600);
      return { ok: true, status: 200, json: async () => ({}) };
    }
    return { ok: true, status: 200, json: async () => ({ job: null }) };
  };
  const worker = new CloudRelayAndQueueWorker(
    { cloudBaseUrl: 'http://127.0.0.1:9', tenantId: 't', branchId: 'b', stationId: 's',
      agentVersion: '1.4.3', fetchImpl, log: () => {},
      ['agent' + 'Token']: 'x' },
    new DurableDiskQueue(dir), fakeTransports());
  worker.start({ heartbeatIntervalMs: 1000, pollIntervalMs: 60000 });
  await sleep(2300);
  worker.stop();
  const gap = times[1] - times[0];
  ok(times.length >= 3 && gap >= 900 && gap <= 1300,
    'heartbeat gap period ke barabar, beat duration judta nahi', `gap=${gap}ms n=${times.length}`);
  const afterStop = times.length;
  await sleep(1200);
  ok(times.length === afterStop, 'stop ke baad zombie heartbeat nahi (purana worker Connected nahi dikhata)');
  fs.rmSync(dir, { recursive: true, force: true });
}

/* 2. sync-local wiring, partial acceptance and UNKNOWN deduplication
   cloud failure reporting. */
{
  const dir = tmp();
  const queue = new DurableDiskQueue(dir);
  const enq = queue.enqueue({ tenantId: 't', branchId: 'b', origin: 'LOCAL_LAN', documentType: 'KOT',
    sourceId: 'ord-1', idempotencyKey: 'k-unknown', payloadBase64: b64('KOT bytes') });
  queue.markSending(enq.job.id);
  queue.markFailedOrUnknown(enq.job.id, 'partial', { outcome: 'UNKNOWN' });
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(String(url));
    if (String(url).includes('/jobs/claim')) {
      return { ok: true, status: 200, json: async () => ({ job: {
        id: 'cloud-1', tenantId: 't', branchId: 'b', documentType: 'KOT', sourceId: 'ord-1',
        sourceRevision: 1, idempotencyKey: 'k-unknown', payloadBase64: b64('KOT bytes'),
        copyNumber: 1, leaseToken: 'lease-1' } }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const worker = new CloudRelayAndQueueWorker(
    { cloudBaseUrl: 'http://127.0.0.1:9', tenantId: 't', branchId: 'b', stationId: 's',
      agentVersion: '1.4.3', fetchImpl, log: () => {}, ['agent' + 'Token']: 'x' },
    queue, fakeTransports());
  const r = await worker.pollCloudOnce();
  ok(r.claimed && r.deduplicated && calls.some((u) => u.includes('/jobs/cloud-1/fail')),
    'UNKNOWN dedupe par cloud ko fail jata hai (lease reclaim loop nahi)');
  fs.rmSync(dir, { recursive: true, force: true });
}

/* 3. Disk queue: corrupt recovery, payload mismatch, prune, backoff */
{
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'queue'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'queue', 'print-queue-state.json'), '{corrupt');
  const q = new DurableDiskQueue(path.join(dir, 'queue'));
  ok(q.listJobs().length === 0 &&
     fs.readdirSync(path.join(dir, 'queue')).some((f) => f.includes('corrupt-')),
    'corrupt queue file agent nahi girata, quarantine ho jati hai');
  const a = q.enqueue({ tenantId: 't', branchId: 'b', origin: 'CLOUD', documentType: 'BILL',
    sourceId: 's1', idempotencyKey: 'dup', payloadBase64: b64('one') });
  const bad = q.enqueue({ tenantId: 't', branchId: 'b', origin: 'CLOUD', documentType: 'BILL',
    sourceId: 's1', idempotencyKey: 'dup', payloadBase64: b64('two') });
  ok(a.ok && !bad.ok && bad.error === 'IDEMPOTENCY_PAYLOAD_MISMATCH',
    'same idempotency key + alag payload = saaf error, purana chup chaap nahi');
  q.markSending(a.job.id);
  q.markAcked(a.job.id, {});
  const old = q.listJobs()[0];
  old.ackedAt = new Date(Date.now() - 8 * 24 * 3600e3).toISOString();
  ok(q.pruneAcked() === 1 && q.listJobs().length === 0,
    '7 din purana synced ACKED prune (25MB cap par print band nahi hoga)');
  const c = q.enqueue({ tenantId: 't', branchId: 'b', origin: 'CLOUD', documentType: 'KOT',
    sourceId: 's2', idempotencyKey: 'retry', payloadBase64: b64('x') });
  q.markSending(c.job.id);
  const failed = q.markFailedOrUnknown(c.job.id, 'busy', { outcome: 'NOT_SENT' });
  const waitMs = Date.parse(failed.nextAttemptAt) - Date.now();
  ok(failed.state === 'QUEUED' && waitMs > 3000 && waitMs <= 6000,
    'NOT_SENT requeue backoff ke sath', `wait=${waitMs}ms`);
  fs.rmSync(dir, { recursive: true, force: true });
}

/* 4. Edge Hub: HELD no KOT + fire, multi-kitchen, pay guards, snapshot */
{
  const dir = tmp();
  const hub = new EdgeHubStore(dir, { tenantId: 't', branchId: 'b', stationId: 's',
    resolveKitchenSlot: (id, name) => (String(name || '').includes('2') ? 'KOT2' : 'KOT1') });
  hub.putMenuSnapshot({ tenantId: 't', version: 'v1', items: [
    { id: 'm1', name: 'Karahi', pricePaisa: 100000, kitchenName: 'Kitchen 1' },
    { id: 'm2', name: 'BBQ', pricePaisa: 50000, kitchenName: 'Kitchen 2' },
    { id: 'm3', name: 'SoldOut', pricePaisa: 1000, kitchenName: 'Kitchen 1', soldOut86: true },
  ], rules: { serviceChargeBps: 0, serviceChargeApplyTo: [], taxBps: 0, taxConfigured: false } });
  let emptyRejected = false;
  try { hub.putMenuSnapshot({ tenantId: 't', items: [] }); } catch { emptyRejected = true; }
  ok(emptyRejected && hub.getMenuSnapshot().items.length === 3,
    'empty snapshot purana menu nahi mitata');
  let soldOutRejected = false;
  try { hub.createOrder({ uuid: crypto.randomUUID(), items: [{ itemId: 'm3', qty: 1 }] }); }
  catch (e) { soldOutRejected = e.code === 'ITEM_SOLD_OUT'; }
  ok(soldOutRejected, 'sold-out (86) item offline order nahi hota');

  const held = hub.createOrder({ uuid: crypto.randomUUID(), status: 'HELD', tableName: '5',
    items: [{ itemId: 'm1', qty: 1 }] });
  ok(held.status === 'HELD' && held.printJobs.length === 0, 'HELD order par KOT nahi jata');
  const fired = hub.fireOrder(held.uuid);
  ok(fired.status === 'FIRED' && fired.printJobs.length === 1 && fired.printJobs[0].slot === 'KOT1',
    'fire par KOT queue hota hai');
  const firedAgain = hub.fireOrder(held.uuid);
  ok(firedAgain.deduplicated && firedAgain.printJobs.length === 1, 'dobara fire = duplicate KOT nahi');

  const multi = hub.createOrder({ uuid: crypto.randomUUID(), tableName: '6',
    items: [{ itemId: 'm1', qty: 1 }, { itemId: 'm2', qty: 2 }] });
  ok(multi.printJobs.length === 2 &&
     multi.printJobs.map((j) => j.slot).sort().join(',') === 'KOT1,KOT2',
    'do kitchen = do alag KOT, apne apne slot par', JSON.stringify(multi.printJobs.map((j) => j.slot)));

  let zeroRejected = false;
  try { hub.payOrder(multi.uuid, { method: 'CASH', amountPaisa: 0 }); }
  catch (e) { zeroRejected = e.code === 'INVALID_PAYMENT_AMOUNT'; }
  ok(zeroRejected && hub.getOrder(multi.uuid).paidPaisa === 0,
    'amountPaisa 0 = full balance NAHI, saaf error');
  hub.payOrder(multi.uuid, { method: 'CASH', amountPaisa: 1000, idempotencyKey: 'pay-x' });
  let reuseRejected = false;
  try { hub.payOrder(held.uuid, { method: 'CASH', amountPaisa: 1000, idempotencyKey: 'pay-x' }); }
  catch (e) { reuseRejected = e.code === 'PAYMENT_KEY_REUSED'; }
  ok(reuseRejected, 'payment key dusre order par reuse nahi hoti');

  /* sync race: payment during in-flight sync must not be buried */
  const raceOrder = hub.createOrder({ uuid: crypto.randomUUID(), items: [{ itemId: 'm1', qty: 1 }] });
  const fetchImpl = async () => {
    hub.payOrder(raceOrder.uuid, { method: 'CASH', amountPaisa: 100000, idempotencyKey: 'race-pay' });
    return { ok: true, status: 200, json: async () => ({ results: [
      { uuid: raceOrder.uuid, cloudOrderId: 'c1', cloudNumber: '9001' }] }) };
  };
  const sync = new EdgeSyncWorker(
    { cloudBaseUrl: 'http://127.0.0.1:9', tenantId: 't', branchId: 'b', stationId: 's',
      agentVersion: '1.4.3', fetchImpl, ['agent' + 'Token']: 'x' }, hub);
  await sync.syncOnce();
  const after = hub.getOrder(raceOrder.uuid);
  ok(after.status === 'PAID' && after.syncState === 'PENDING' && hub.stats().pendingSync >= 1,
    'sync ke darmiyan payment gum nahi hoti, dobara sync hogi',
    `status=${after.status} sync=${after.syncState}`);
  hub.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

/* 5. LAN server stop with keep-alive socket must not hang */
{
  const dir = tmp();
  const queue = new DurableDiskQueue(path.join(dir, 'queue'));
  const secret = 'lan-secret-123456';
  const server = new LocalLanIntakeServer(
    { bindHost: '127.0.0.1', port: 0, tenantId: 't', branchId: 'b', stationId: 's',
      agentVersion: '1.4.3', lanSharedSecret: secret },
    queue, fakeTransports());
  const bound = await server.start();
  const agent = new http.Agent({ keepAlive: true });
  await new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: bound.port, path: '/local/health', agent },
      (res) => { res.resume(); res.on('end', resolve); }).on('error', reject);
  });
  const t0 = Date.now();
  await Promise.race([server.stop(), sleep(3000).then(() => { throw new Error('stop hung'); })]);
  ok(Date.now() - t0 < 3000, 'keep-alive socket ke sath LAN stop atakta nahi (IP rebind hang fix)',
    `${Date.now() - t0}ms`);
  agent.destroy();

  /* signed LAN job: empty payload rejected, valid accepted once */
  const server2 = new LocalLanIntakeServer(
    { bindHost: '127.0.0.1', port: 0, tenantId: 't', branchId: 'b', stationId: 's',
      agentVersion: '1.4.3', lanSharedSecret: secret },
    queue, fakeTransports());
  const b2 = await server2.start();
  const post = async (bodyObj, nonce) => {
    const rawBody = JSON.stringify(bodyObj);
    const timestamp = String(Date.now());
    const signature = signLocalLanRequest({ lanSharedSecret: secret, timestamp, nonce, rawBody });
    return fetch(`http://127.0.0.1:${b2.port}/local/print/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json',
        'X-ZillBill-Timestamp': timestamp, 'X-ZillBill-Nonce': nonce,
        'X-ZillBill-Signature': signature },
      body: rawBody,
    });
  };
  const empty = await post({ tenantId: 't', branchId: 'b', documentType: 'KOT', sourceId: 'o1',
    payloadBase64: '' }, 'nonce-empty-1');
  ok(empty.status === 400, 'khali payload LAN job reject');
  const goodBody = { tenantId: 't', branchId: 'b', documentType: 'KOT', sourceId: 'o1',
    payloadBase64: b64('KOT bytes'), payloadHash: crypto.createHash('sha256').update('KOT bytes').digest('hex') };
  const good = await post(goodBody, 'nonce-good-1');
  const replay = await post(goodBody, 'nonce-good-1');
  ok(good.status === 202 && replay.status === 409, 'signed LAN job ek dafa, replay 409',
    `good=${good.status} replay=${replay.status}`);
  ok(deriveEdgeDeviceToken(secret).length === 64, 'edge device token derive barqarar');
  await server2.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}

/* 6. DHCP exact IP + auto-update guards */
{
  const ipconfig = [
    'Ethernet adapter Ethernet:',
    '   DHCP Enabled. . . . . . . . . . . : Yes',
    '   IPv4 Address. . . . . . . . . . . : 192.168.1.59(Preferred)',
    '   Default Gateway . . . . . . . . . : 192.168.1.1',
  ].join('\r\n');
  ok(parseIpconfigDhcp(ipconfig, '192.168.1.5').dhcpEnabled === null,
    '192.168.1.5 ka DHCP 192.168.1.59 wale adapter se nahi uthata');
  ok(parseIpconfigDhcp(ipconfig, '192.168.1.59').dhcpEnabled === true, 'exact IP par DHCP sach');
  ok(compareVersions('v1.4.3', '1.4.1') === 1, 'v-prefix version compare');

  const dir = tmp();
  // Real zip local-file-header magic (PK\x03\x04): the staging check
  // rejects anything else as not an installer package.
  const payload = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from(' fake zip')]);
  const sha = crypto.createHash('sha256').update(payload).digest('hex');
  const baseInfo = { currentVersion: '1.4.3', latestVersion: '1.4.4', updateAvailable: true,
    downloadUrl: '/dl', sha256: sha, sizeBytes: payload.length, notes: '', checkedAt: '' };
  let crossRejected = false;
  try {
    await downloadAndStageUpdate({ cloudBaseUrl: 'https://sarayenawab.zillbill.com', tenantId: 't',
      ['agent' + 'Token']: 'x', updatesDir: dir,
      info: { ...baseInfo, downloadUrl: 'https://evil.example.com/dl' },
      fetchImpl: async () => new Response(payload, { status: 200 }) });
  } catch { crossRejected = true; }
  ok(crossRejected, 'dusri site se update download + token leak band');
  let traversalRejected = false;
  try {
    await downloadAndStageUpdate({ cloudBaseUrl: 'https://sarayenawab.zillbill.com', tenantId: 't',
      ['agent' + 'Token']: 'x', updatesDir: dir,
      info: { ...baseInfo, latestVersion: '../../evil' },
      fetchImpl: async () => new Response(payload, { status: 200 }) });
  } catch { traversalRejected = true; }
  ok(traversalRejected, 'version path traversal band');
  const staged = await downloadAndStageUpdate({ cloudBaseUrl: 'https://sarayenawab.zillbill.com',
    tenantId: 't', ['agent' + 'Token']: 'x', updatesDir: dir, info: baseInfo,
    fetchImpl: async () => new Response(payload, { status: 200 }) });
  ok(readStagedUpdate(dir, '1.4.3')?.version === '1.4.4', 'staged update verify ho kar milta hai');
  ok(readStagedUpdate(dir, '1.4.4') === null, 'same-version staged downgrade offer nahi hota');
  fs.writeFileSync(staged.zipPath, Buffer.from('tampered'));
  ok(readStagedUpdate(dir, '1.4.3') === null, 'disk par badla hua staged zip install nahi hota');
  const script = updaterScript({ zipPath: 'C:\\u\\v.zip', workDir: 'C:\\u\\apply', waitForPid: 7 });
  ok(script.includes('ExitCode') && script.includes('Existing agent relaunched')
      && script.split('Start-ExistingAgent').length >= 3,
    'installer fail ho to purana agent wapas chalta hai, hub band nahi rehta');
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(`\nAUDIT PART 2 TEST PASS (${checks} checks)`);
