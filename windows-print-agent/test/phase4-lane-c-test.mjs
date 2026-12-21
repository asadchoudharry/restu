/**
 * Phase 4 lane C behaviour tests (ChatGPT production-grade audit):
 * local-app polling/cart/retry/payment, LAN auth/rate-limit/schema,
 * Edge Hub revision/ACK/fingerprint, device-check MAC identity.
 * Run after build: node test/phase4-lane-c-test.mjs
 */
import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { localAppHtml } from '../dist/local-app.js';
import {
  LocalLanIntakeServer, classifyEdgeAuth, isAllowedLanHost, signLocalLanRequest,
} from '../dist/lan-server.js';
import { EdgeHubStore, EdgeSyncWorker, deriveEdgeDeviceToken } from '../dist/edge-hub.js';
import {
  bluetoothMacOfInstanceId, evaluateConfiguredBluetooth, normalizeBluetoothMac,
} from '../dist/device-check.js';
import { DurableDiskQueue } from '../dist/disk-queue.js';
import { PrinterTransportManager } from '../dist/transports.js';

let checks = 0;
function ok(cond, label, extra = '') {
  checks += 1;
  if (!cond) { console.error(`FAIL ${checks}: ${label} ${extra}`); process.exit(1); }
  console.log(`ok ${checks} - ${label}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'zb-lanec-'));
const fakeTransports = () => new PrinterTransportManager({
  driver: { probe: async () => ({ connected: false }), write: async () => {} },
});

/* ============ 1. local-app behaviour (real inline script in a VM) ============ */
function loadLocalApp(fetchImpl, saved = {}) {
  const html = localAppHtml('');
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
  const elements = new Map();
  const makeEl = (id) => ({
    id, style: {}, value: '', textContent: '', innerHTML: '', className: '',
    title: '', href: '', disabled: false, options: [], selectedIndex: 0,
    addEventListener() {}, setAttribute() {}, getAttribute() { return ''; },
    closest() { return null; },
  });
  const store = new Map(Object.entries(saved));
  const sandbox = {
    console, URLSearchParams, setTimeout, clearTimeout,
    setInterval: () => 0, clearInterval: () => {},
    crypto: { randomUUID: () => crypto.randomUUID() },
    location: { search: '', hostname: '192.168.1.50' },
    navigator: {},
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    document: {
      hidden: false,
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, makeEl(id));
        return elements.get(id);
      },
      addEventListener() {},
    },
    fetch: fetchImpl,
    prompt: () => 'REF-1',
    confirm: () => true,
    addEventListener() {},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(script, sandbox);
  return { sandbox, elements, store, html };
}
const jsonRes = (status, body) => ({
  ok: status >= 200 && status < 300, status,
  json: async () => body,
});

{
  // No auto-unlock from a saved name + passcode; name is attribution.
  const { sandbox, elements, html } = loadLocalApp(
    async () => jsonRes(200, {}),
    { zb_waiter_name: 'Ali', zb_edge_token: 'saved-passcode' }
  );
  ok(elements.get('loginScreen').style.display === 'flex' &&
     elements.get('appScreen').style.display === 'none',
    'saved name+passcode auto-unlock nahi karta, login screen aati hai');
  ok(html.includes('shown on orders') && html.includes('passcode is the sign-in'),
    'staff name attribution hai, authentication nahi — copy saaf hai');
  void sandbox;
}

{
  // Health poll: single-flight + one failure does not flip to down.
  let healthCalls = 0;
  let release;
  let mode = 'hang';
  const { sandbox, elements } = loadLocalApp(async (url) => {
    if (String(url).includes('/edge/health')) {
      healthCalls += 1;
      if (mode === 'hang') await new Promise((r) => { release = r; });
      if (mode === 'fail') throw new Error('network down');
      return jsonRes(200, { mode: 'LOCAL', pendingSync: 0 });
    }
    return jsonRes(200, { orders: [] });
  });
  const p1 = sandbox.pollMode();
  const p2 = sandbox.pollMode();
  const p3 = sandbox.pollMode();
  ok(p1 === p2 && p2 === p3 && healthCalls === 1, 'overlapping health polls single-flight hain');
  mode = 'ok'; release();
  await p1;
  ok(elements.get('modeBadgeText').textContent.includes('Local'), 'poll success par Local badge');
  mode = 'fail';
  await sandbox.pollMode();
  ok(!elements.get('modeBadge').className.includes('down'),
    'ek failure par badge down nahi hota (hysteresis)');
  await sandbox.pollMode();
  ok(elements.get('modeBadge').className.includes('down') &&
     elements.get('modeBadgeText').textContent.includes('not answering'),
    'do consecutive failures par down badge');
  mode = 'ok';
  await sandbox.pollMode();
  ok(!elements.get('modeBadge').className.includes('down'), 'recovery par badge wapas');
}

{
  // Cart freeze, frozen retry payload, unconfirmed keeps cart,
  // confirmed subtracts only sent quantities.
  const bodies = [];
  let orderBehaviour = 'fail';
  const { sandbox } = loadLocalApp(async (url, opts = {}) => {
    if (String(url).includes('/edge/orders') && opts.method === 'POST') {
      bodies.push(JSON.parse(opts.body));
      if (orderBehaviour === 'fail') throw new Error('wifi dropped');
      if (orderBehaviour === 'empty') return jsonRes(200, {});
      return jsonRes(201, { order: { uuid: bodies[bodies.length - 1].uuid, localNumber: 'OFF-001', totalPaisa: 120000 } });
    }
    return jsonRes(200, { orders: [] });
  });
  sandbox.menuItems = [{ id: 'm1', name: 'Karahi', pricePaisa: 120000 }];
  sandbox.cart = { m1: 1 };
  const tableSel = sandbox.document.getElementById('tableSel');
  tableSel.value = 't5';
  tableSel.options = [{ getAttribute: () => '5', textContent: '5' }];
  tableSel.selectedIndex = 0;

  await sandbox.sendOrder(); // network fail
  ok(bodies.length === 1 && sandbox.cart.m1 === 1 && sandbox.pendingPayload,
    'failed send par cart + pending retry barqarar');
  // Waiter edits the cart after the failure; retry must stay identical.
  sandbox.cart = { m1: 3 };
  orderBehaviour = 'empty';
  await sandbox.sendOrder(); // unconfirmed response
  ok(JSON.stringify(bodies[1]) === JSON.stringify(bodies[0]),
    'retry payload frozen hai, edited cart retry ko mutate nahi karta');
  ok(sandbox.cart.m1 === 3 && sandbox.pendingPayload,
    'unconfirmed response par cart clear nahi hota');
  orderBehaviour = 'ok';
  await sandbox.sendOrder();
  ok(JSON.stringify(bodies[2]) === JSON.stringify(bodies[0]),
    'teesri koshish bhi wahi identical order hai');
  ok(sandbox.cart.m1 === 2 && !sandbox.pendingPayload,
    'confirmed par sirf bheji hui quantity subtract, baqi cart rehta hai');
}

{
  // Payment idempotency fingerprint: same intent same key, different
  // method/amount/reference different key.
  const payBodies = [];
  const { sandbox } = loadLocalApp(async (url, opts = {}) => {
    if (String(url).includes('/pay')) {
      payBodies.push(JSON.parse(opts.body));
      return jsonRes(200, { order: { uuid: 'ord-1', localNumber: 'OFF-001' } });
    }
    return jsonRes(200, { orders: [] });
  });
  await sandbox.payOrder('ord-1', 'CASH', 50000);
  await sandbox.payOrder('ord-1', 'CASH', 50000);
  await sandbox.payOrder('ord-1', 'CASH', 30000);
  await sandbox.payOrder('ord-1', 'MANUAL', 50000);
  const keys = payBodies.map((b) => b.idempotencyKey);
  ok(keys[0] === keys[1], 'same payment retry = same idempotency key');
  ok(keys[2] !== keys[0] && keys[3] !== keys[0] && keys[3] !== keys[2],
    'alag amount/method = alag key, payment chup chaap dedupe nahi hoti');
}

/* ============ 2. LAN server: identity, host, auth levels, limits ============ */
{
  ok(isAllowedLanHost('192.168.1.50:18181', { bindHost: '192.168.1.50' }), 'LAN IP host allowed');
  ok(isAllowedLanHost('sarayenawab-pos.local:18181', { bindHost: '192.168.1.50', localName: 'sarayenawab-pos.local' }),
    'mDNS naam host allowed');
  ok(!isAllowedLanHost('evil.example.com:18181', { bindHost: '192.168.1.50' }),
    'public hostname (DNS rebinding) host refused');
  ok(!isAllowedLanHost('8.8.8.8:18181', { bindHost: '192.168.1.50' }), 'public IP host refused');

  const secret = 'lan-secret-lane-c';
  const device = deriveEdgeDeviceToken(secret);
  ok(classifyEdgeAuth({ candidates: [device], remoteAddress: '192.168.1.60', lanSharedSecret: secret }) === 'device',
    'waiter device token = device level');
  ok(classifyEdgeAuth({ candidates: [device], remoteAddress: '127.0.0.1', lanSharedSecret: secret }) === 'elevated',
    'loopback device token = elevated (cashier PC)');
  ok(classifyEdgeAuth({ candidates: [secret], remoteAddress: '192.168.1.60', lanSharedSecret: secret }) === 'elevated',
    'raw LAN secret = elevated');
  ok(classifyEdgeAuth({ candidates: ['wrong'], remoteAddress: '192.168.1.60', lanSharedSecret: secret }) === 'none',
    'ghalat token = none');
}

async function startLan(extra = {}, hub = null) {
  const dir = tmp();
  const secret = 'lan-secret-lane-c';
  const server = new LocalLanIntakeServer(
    { bindHost: '127.0.0.1', port: 0, tenantId: 't', branchId: 'b', stationId: 'station-secret-id',
      agentVersion: '1.4.4', lanSharedSecret: secret, edgeHub: hub, ...extra },
    new DurableDiskQueue(path.join(dir, 'queue')), fakeTransports());
  const bound = await server.start();
  return { server, dir, secret, base: `http://127.0.0.1:${bound.port}` };
}

{
  const { server, dir, secret, base } = await startLan();
  const anon = await (await fetch(`${base}/local/health`)).json();
  ok(anon.ok === true && !('stationId' in anon) && !('devices' in anon) && !('branchId' in anon),
    'unauthenticated health identity nahi deta, sirf ok');
  const authed = await (await fetch(`${base}/local/health`, {
    headers: { 'x-edge-token': deriveEdgeDeviceToken(secret) },
  })).json();
  ok(authed.stationId === 'station-secret-id' && Array.isArray(authed.devices),
    'authenticated health full detail deta hai');
  const badHost = await new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: Number(new URL(base).port), path: '/local/health',
        headers: { Host: 'evil.example.com' } },
      (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject); req.end();
  });
  ok(badHost === 421, 'rebinding Host par 421', `status=${badHost}`);
  const barePreflight = await fetch(`${base}/edge/orders`, { method: 'OPTIONS' });
  ok(barePreflight.status === 403 &&
     !barePreflight.headers.get('access-control-allow-private-network'),
    'baghair origin preflight ko private-network grant nahi');
  const appRes = await fetch(`${base}/app`);
  ok((appRes.headers.get('content-security-policy') || '').includes("frame-ancestors 'none'") &&
     appRes.headers.get('referrer-policy') === 'no-referrer',
    '/app par CSP + no-referrer (token URL leak band)');
  await server.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}

{
  // Schema/size/content-type + error leak, with a real hub.
  const dir = tmp();
  const hub = new EdgeHubStore(dir, { tenantId: 't', branchId: 'b', stationId: 's' });
  const { server, dir: lanDir, secret, base } = await startLan({}, hub);
  const auth = { 'Content-Type': 'application/json', 'x-edge-token': deriveEdgeDeviceToken(secret) };

  const arrayBody = await fetch(`${base}/edge/orders`, { method: 'POST', headers: auth, body: '[]' });
  ok(arrayBody.status === 400, 'array body 400, hub crash nahi');
  const wrongType = await fetch(`${base}/edge/orders`, {
    method: 'POST', headers: { ...auth, 'Content-Type': 'text/plain' }, body: '{}',
  });
  ok(wrongType.status === 415, 'ghalat content-type 415');
  const noItems = await fetch(`${base}/edge/orders`, {
    method: 'POST', headers: auth, body: JSON.stringify({ items: 'nope' }),
  });
  ok(noItems.status === 400, 'items schema validate hota hai');
  const huge = await fetch(`${base}/edge/orders/ord-1/pay`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ method: 'CASH', reference: 'x'.repeat(200 * 1024) }),
  });
  ok(huge.status === 413, 'pay body size cap 413');
  await server.stop();
  hub.close();

  // 500 must not leak internal detail.
  const leakyHub = {
    reconcilePrintJobs() { throw new Error('SQLITE_CANTOPEN /secret/path/edge-hub.db'); },
    stats() { return {}; },
  };
  const leaky = await startLan({}, leakyHub);
  const res = await fetch(`${leaky.base}/edge/health`, {
    headers: { 'x-edge-token': deriveEdgeDeviceToken(leaky.secret) },
  });
  const body = await res.json();
  ok(res.status === 500 && !JSON.stringify(body).includes('secret') &&
     !JSON.stringify(body).includes('SQLITE'),
    '500 internal detail leak nahi karta');
  await leaky.server.stop();
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(lanDir, { recursive: true, force: true });
  fs.rmSync(leaky.dir, { recursive: true, force: true });
}

{
  // Rate limits: general + failed-auth, loopback exemption off for test.
  const { server, dir, base } = await startLan({
    rateLimit: { windowMs: 60_000, maxRequests: 5, maxAuthFailures: 3, exemptLoopback: false },
  });
  let last = 0;
  for (let i = 0; i < 6; i++) last = (await fetch(`${base}/local/health`)).status;
  ok(last === 429, 'general rate limit par 429');
  await server.stop();
  fs.rmSync(dir, { recursive: true, force: true });

  const auth2 = await startLan({
    rateLimit: { windowMs: 60_000, maxRequests: 1000, maxAuthFailures: 3, exemptLoopback: false },
  });
  const statuses = [];
  for (let i = 0; i < 5; i++) {
    statuses.push((await fetch(`${auth2.base}/edge/orders`, {
      headers: { 'x-edge-token': 'wrong-guess' },
    })).status);
  }
  ok(statuses.slice(0, 3).every((s) => s === 401) && statuses[3] === 429,
    'credential guessing auth-failure limit par rukti hai', statuses.join(','));
  await auth2.server.stop();
  fs.rmSync(auth2.dir, { recursive: true, force: true });
}

{
  // Signed print intake schema: junk base64 / bad hash / bad nonce.
  const { server, dir, secret, base } = await startLan();
  const post = async (bodyObj, nonce) => {
    const rawBody = JSON.stringify(bodyObj);
    const timestamp = String(Date.now());
    const signature = signLocalLanRequest({ lanSharedSecret: secret, timestamp, nonce, rawBody });
    return fetch(`${base}/local/print/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ZillBill-Timestamp': timestamp,
        'X-ZillBill-Nonce': nonce, 'X-ZillBill-Signature': signature },
      body: rawBody,
    });
  };
  const good = { tenantId: 't', branchId: 'b', documentType: 'KOT', sourceId: 'o1',
    payloadBase64: Buffer.from('KOT bytes').toString('base64') };
  ok((await post({ ...good, payloadBase64: '!!!not-base64!!!' }, 'nonce-junk-1')).status === 400,
    'junk base64 reject (decoder chup chaap bytes nahi badalta)');
  ok((await post({ ...good, payloadHash: 'xyz' }, 'nonce-hash-1')).status === 400,
    'bad payloadHash format reject');
  ok((await post({ ...good, copyNumber: 0 }, 'nonce-copy-1')).status === 400,
    'copyNumber schema bound');
  ok((await post(good, 'short')).status === 401, 'chhota nonce reject');
  ok((await post(good, 'nonce-good-lane-c')).status === 202, 'valid signed job barqarar');
  await server.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}

/* ============ 3. Edge Hub: fingerprint, revision, ACK, stale state ============ */
{
  const dir = tmp();
  const hub = new EdgeHubStore(dir, { tenantId: 't', branchId: 'b', stationId: 's' });
  hub.putMenuSnapshot({ tenantId: 't', branchId: 'b', version: 'v1', items: [
    { id: 'm1', name: 'Karahi', pricePaisa: 100000, kitchenName: 'Kitchen 1' },
    { id: 'm2', name: 'Naan', pricePaisa: 6000, kitchenName: 'Kitchen 1' },
  ], rules: { serviceChargeBps: 0, serviceChargeApplyTo: [], taxBps: 0, taxConfigured: false } });

  // Snapshot guards: branch mismatch, duplicate ids, identical no-op.
  let branchRejected = false;
  try { hub.putMenuSnapshot({ tenantId: 't', branchId: 'other', items: [{ id: 'm1', name: 'X', pricePaisa: 1 }] }); }
  catch (e) { branchRejected = e.code === 'SNAPSHOT_BRANCH_MISMATCH'; }
  ok(branchRejected, 'dusri branch ka snapshot reject');
  let dupRejected = false;
  try {
    hub.putMenuSnapshot({ tenantId: 't', items: [
      { id: 'm1', name: 'X', pricePaisa: 1 }, { id: 'm1', name: 'Y', pricePaisa: 2 }] });
  } catch (e) { dupRejected = e.code === 'INVALID_MENU_SNAPSHOT'; }
  ok(dupRejected, 'duplicate item ids wala snapshot reject');
  const before = hub.getMenuSnapshot();
  await sleep(5);
  const again = hub.putMenuSnapshot({ tenantId: 't', branchId: 'b', version: 'v1', items: [
    { id: 'm1', name: 'Karahi', pricePaisa: 100000, kitchenName: 'Kitchen 1' },
    { id: 'm2', name: 'Naan', pricePaisa: 6000, kitchenName: 'Kitchen 1' },
  ], rules: { serviceChargeBps: 0, serviceChargeApplyTo: [], taxBps: 0, taxConfigured: false } });
  ok(again.storedAt === before.storedAt, 'identical snapshot re-push storedAt nahi badalta (age warning sach)');

  // Duplicate UUID: same intent dedupes, mutated intent 409s.
  const uuid = crypto.randomUUID();
  const order = hub.createOrder({ uuid, tableId: 't5', tableName: '5', waiterName: 'Ali',
    items: [{ itemId: 'm1', qty: 1 }] });
  ok(order.revision === 1, 'naya order revision 1');
  const retry = hub.createOrder({ uuid, tableId: 't5', tableName: '5', waiterName: 'Ali',
    items: [{ itemId: 'm1', qty: 1 }] });
  ok(retry.deduplicated && retry.localNumber === order.localNumber, 'same UUID same order dedupe');
  let mutatedRejected = false;
  try {
    hub.createOrder({ uuid, tableId: 't5', tableName: '5', items: [{ itemId: 'm1', qty: 2 }] });
  } catch (e) { mutatedRejected = e.code === 'ORDER_UUID_PAYLOAD_MISMATCH' && e.status === 409; }
  ok(mutatedRejected, 'same UUID mutated payload 409, items chup chaap gum nahi');
  ok(hub.getOrder(uuid).items[0].qty === 1, 'asal order mutated retry se nahi badla');

  // Payment fingerprint + already-paid.
  hub.payOrder(uuid, { method: 'CASH', amountPaisa: 40000, idempotencyKey: 'pay-lane-c' });
  ok(hub.getOrder(uuid).revision === 2, 'payment par revision bump');
  const payRetry = hub.payOrder(uuid, { method: 'CASH', amountPaisa: 40000, idempotencyKey: 'pay-lane-c' });
  ok(payRetry.deduplicated && hub.getOrder(uuid).paidPaisa === 40000, 'same payment retry dedupe');
  let payMutated = false;
  try { hub.payOrder(uuid, { method: 'CASH', amountPaisa: 60000, idempotencyKey: 'pay-lane-c' }); }
  catch (e) { payMutated = e.code === 'PAYMENT_KEY_PAYLOAD_MISMATCH'; }
  ok(payMutated && hub.getOrder(uuid).paidPaisa === 40000,
    'same payment key alag amount 409, dusri payment gum nahi');
  hub.payOrder(uuid, { method: 'CASH', amountPaisa: 60000, idempotencyKey: 'pay-lane-c-2' });
  ok(hub.getOrder(uuid).status === 'PAID' && hub.getOrder(uuid).revision === 3, 'full pay + revision 3');
  let doublePay = false;
  try { hub.payOrder(uuid, { method: 'CASH', amountPaisa: 1000, idempotencyKey: 'pay-lane-c-3' }); }
  catch (e) { doublePay = e.code === 'ORDER_ALREADY_PAID'; }
  ok(doublePay, 'paid order par nayi payment success ka jhoot nahi, 409');

  // Held -> fire revision.
  const held = hub.createOrder({ uuid: crypto.randomUUID(), status: 'HELD', items: [{ itemId: 'm2', qty: 2 }] });
  const fired = hub.fireOrder(held.uuid);
  ok(held.revision === 1 && fired.revision === 2, 'fire par revision bump');

  hub.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

{
  // Sync: revision in payload, payment identity, ACK revision echo,
  // overlapping workers single-flight, stale failure no backoff.
  const dir = tmp();
  const hub = new EdgeHubStore(dir, { tenantId: 't', branchId: 'b', stationId: 's' });
  hub.putMenuSnapshot({ tenantId: 't', items: [{ id: 'm1', name: 'Karahi', pricePaisa: 100000 }],
    rules: { serviceChargeBps: 0, serviceChargeApplyTo: [], taxBps: 0, taxConfigured: false } });
  const order = hub.createOrder({ uuid: crypto.randomUUID(), items: [{ itemId: 'm1', qty: 1 }] });
  hub.payOrder(order.uuid, { method: 'CASH', amountPaisa: 100000, idempotencyKey: 'sync-pay-1' });

  const sentBodies = [];
  let ackRevision = 999; // wrong on purpose first
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    sentBodies.push(body);
    await sleep(50);
    return { ok: true, status: 200, json: async () => ({ results: body.orders.map((o) => ({
      uuid: o.uuid, cloudOrderId: 'cloud-1', cloudNumber: '9001', revision: ackRevision,
    })) }) };
  };
  const cfg = { cloudBaseUrl: 'http://127.0.0.1:9', tenantId: 't', branchId: 'b', stationId: 's',
    agentVersion: '1.4.4', fetchImpl, ['agent' + 'Token']: 'x' };
  const workerA = new EdgeSyncWorker(cfg, hub);
  const workerB = new EdgeSyncWorker(cfg, hub);
  const [ra, rb] = await Promise.all([workerA.syncOnce(), workerB.syncOnce()]);
  ok(sentBodies.length === 1 && (ra.skipped || rb.skipped),
    'do workers overlapping sync loops nahi chalate (store lease)');
  const sentOrder = sentBodies[0].orders[0];
  ok(sentOrder.revision === 2, 'sync payload revision monotonic counter hai, timestamp nahi');
  ok(sentOrder.payments[0].id && sentOrder.payments[0].idempotencyKey === 'sync-pay-1',
    'sync payment identity jati hai (cloud dedupe mumkin)');
  ok(hub.getOrder(order.uuid).syncState === 'PENDING',
    'ghalat revision ACK order ko synced nahi karta');

  // Clear the failure backoff by a fresh mutation, then ACK correctly.
  const order2 = hub.createOrder({ uuid: crypto.randomUUID(), items: [{ itemId: 'm1', qty: 1 }] });
  ackRevision = 1;
  const r2 = await workerA.syncOnce();
  ok(r2.sent === 1 && hub.getOrder(order2.uuid).syncState === 'SYNCED',
    'sahi revision ACK par synced');

  // Stale-state resurrect: payment during in-flight sync.
  const order3 = hub.createOrder({ uuid: crypto.randomUUID(), items: [{ itemId: 'm1', qty: 1 }] });
  const raceFetch = async (url, init) => {
    hub.payOrder(order3.uuid, { method: 'CASH', amountPaisa: 100000, idempotencyKey: 'race-pay-c' });
    const body = JSON.parse(init.body);
    return { ok: true, status: 200, json: async () => ({ results: body.orders.map((o) => ({
      uuid: o.uuid, cloudOrderId: 'cloud-3', cloudNumber: '9003', revision: o.revision,
    })) }) };
  };
  const raceWorker = new EdgeSyncWorker({ ...cfg, fetchImpl: raceFetch }, hub);
  await raceWorker.syncOnce();
  const afterRace = hub.getOrder(order3.uuid);
  ok(afterRace.status === 'PAID' && afterRace.syncState === 'PENDING' &&
     afterRace.cloudOrderId === 'cloud-3',
    'sync ke darmiyan payment stale ACK se resurrect/bury nahi hoti, cloud id record rehta hai');

  hub.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

{
  // Print mirror: UNKNOWN state pulled back, never re-enqueued.
  const dir = tmp();
  const hub = new EdgeHubStore(dir, { tenantId: 't', branchId: 'b', stationId: 's' });
  hub.putMenuSnapshot({ tenantId: 't', items: [{ id: 'm1', name: 'Karahi', pricePaisa: 1000 }],
    rules: { serviceChargeBps: 0, serviceChargeApplyTo: [], taxBps: 0, taxConfigured: false } });
  const order = hub.createOrder({ uuid: crypto.randomUUID(), items: [{ itemId: 'm1', qty: 1 }] });
  const key = order.printJobs[0].id ? `edge-kot:${order.uuid}` : '';
  let enqueueCalls = 0;
  const diskJob = { id: 'disk-1', idempotencyKey: key, state: 'UNKNOWN', attempts: 1,
    lastError: 'partial', printedSlot: null, printedPrinter: null, fallbackUsed: false };
  const fakeQueue = {
    listJobs: () => [diskJob],
    enqueue: () => { enqueueCalls += 1; return { ok: false, error: 'X', message: 'x' }; },
  };
  hub.reconcilePrintJobs(fakeQueue);
  ok(hub.getOrder(order.uuid).printJobs[0].state === 'UNKNOWN',
    'disk UNKNOWN state SQLite mein wapas aata hai');
  fakeQueue.listJobs = () => []; // disk job pruned
  hub.reconcilePrintJobs(fakeQueue);
  ok(enqueueCalls === 0 && hub.getOrder(order.uuid).printJobs[0].state === 'UNKNOWN',
    'UNKNOWN KOT dobara enqueue/reprint nahi hota');
  hub.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

/* ============ 4. device-check MAC identity ============ */
{
  ok(normalizeBluetoothMac('aa:bb:cc:dd:ee:ff') === 'AABBCCDDEEFF', 'MAC normalize');
  ok(normalizeBluetoothMac('00:00:00:00:00:00') === '', 'zero MAC identity nahi');
  ok(bluetoothMacOfInstanceId('BTHENUM\\DEV_AABBCCDDEEFF\\7&123') === 'AABBCCDDEEFF',
    'instance id se MAC nikalta hai');

  const paired = [
    { name: 'JP80M', mac: 'AABBCCDDEE01', ready: true },
    { name: 'JP80M', mac: 'AABBCCDDEE02', ready: true },
    { name: 'JP80M_A6CF', mac: 'AABBCCDDEE03', ready: true },
  ];
  ok(evaluateConfiguredBluetooth([{ name: 'Renamed Printer', bluetoothAddress: 'AA:BB:CC:DD:EE:02' }], paired).ok,
    'MAC match naam badalne par bhi paired hai');
  ok(!evaluateConfiguredBluetooth([{ name: 'JP80M', bluetoothAddress: 'AABBCCDDEE99' }], paired).ok,
    'same naam dusra printer MAC slot ko paired nahi dikhata');
  const ambiguous = evaluateConfiguredBluetooth([{ name: 'JP80M' }], paired);
  ok(!ambiguous.ok && ambiguous.ambiguous.length === 1,
    'name-only slot do same-name printers par ambiguous, jhooti OK nahi');
  ok(evaluateConfiguredBluetooth([{ name: 'JP80M_A6CF' }], paired).ok,
    'exact unique naam legacy slot paired');
  ok(!evaluateConfiguredBluetooth([{ name: 'JP80' }], paired).ok,
    'substring naam match nahi hota');
}

console.log(`\nPHASE4 LANE C TEST PASS (${checks} checks)`);
