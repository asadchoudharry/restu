/**
 * Edge Hub v1.2.1 acceptance test — runs the REAL agent process.
 * Includes Printer Fallback E2E: Kitchen Bluetooth printer is absent
 * (COM99) and the Bill USB printer is a writable COM98 file in the agent
 * working directory, so Edge KOTs must print on Bill marked FALLBACK;
 * GUI toggle OFF must stop that, ON (default) must restore it, saved.
 *
 *   npm run build && npm run test:edge
 *
 * Spawns dist/index.js --service with a temp data dir and a mock cloud,
 * then proves: auth 401, CORS/LNA preflight, menu snapshot PUT/GET,
 * order intake (OFF-001, totals with service charge and tax exactly 0
 * when no fiscal plugin is configured), duplicate UUID -> same order and
 * exactly one KOT job, Held/Open list, cash payment (idempotent retry),
 * cloud sync with cloud number reconciliation, and data surviving an
 * agent restart. Exits non-zero on the first failed check.
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const agentEntry = path.join(here, '..', 'dist', 'index.js');
const LAN_PORT = 18199;
const GUI_PORT = 18198;
const EDGE = `http://127.0.0.1:${LAN_PORT}/edge`;
const LAN_SECRET = 'test-lan-secret-' + crypto.randomBytes(6).toString('hex');
const AGENT_TOKEN = 'test-agent-token-' + crypto.randomBytes(6).toString('hex');

let checks = 0;
function ok(cond, label, extra = '') {
  checks += 1;
  if (!cond) {
    console.error(`FAIL ${checks}: ${label} ${extra}`);
    process.exitCode = 1;
    throw new Error(label);
  }
  console.log(`ok ${checks} - ${label}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---- mock cloud: heartbeat/claim + edge sync contract ---- */
const syncedBodies = [];
const cloud = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') : {};
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (req.url === '/api/v1/edge/menu-snapshot' && req.method === 'GET') {
      // Canonical cloud snapshot (paisa + bps rules); agent pulls it
      // itself on start — no browser PUT needed.
      res.end(JSON.stringify({
        tenantId: 'tenant-test', branchId: 'branch-test', version: 'cloud-v1',
        items: [
          { id: 'm1', name: 'Chicken Karahi', urduName: 'چکن کڑاہی', pricePaisa: 120000, station: 'Kitchen 1' },
          { id: 'm2', name: 'Naan', pricePaisa: 6000, station: 'Kitchen 1' },
        ],
        rules: { serviceChargeBps: 500, serviceChargeApplyTo: ['DINE_IN', 'QR_GUEST'], taxBps: 0, taxConfigured: false },
      }));
    } else if (req.url === '/api/v1/edge/sync/orders') {
      syncedBodies.push({ headers: req.headers, body });
      res.end(JSON.stringify({
        results: (body.orders || []).map((o, i) => ({
          uuid: o.uuid,
          cloudOrderId: `cloud-${o.localNumber}`,
          cloudNumber: String(5000 + i),
        })),
      }));
    } else if (req.url === '/api/v1/agents/jobs/claim') {
      res.end(JSON.stringify({ job: null }));
    } else {
      res.end(JSON.stringify({ ok: true }));
    }
  });
});
await new Promise((r) => cloud.listen(0, '127.0.0.1', r));
const cloudPort = cloud.address().port;

/* ---- temp agent data dir with enrolled config ---- */
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-edge-test-'));
const plain = (v) => 'plain-dev:' + Buffer.from(v, 'utf8').toString('base64');
fs.writeFileSync(path.join(dataDir, 'agent-config.json'), JSON.stringify({
  cloudBaseUrl: `http://127.0.0.1:${cloudPort}`,
  tenantId: 'tenant-test',
  branchId: 'branch-test',
  stationId: 'station-test',
  stationName: 'Cashier Counter PC (test)',
  lanBindHost: '127.0.0.1',
  lanPort: LAN_PORT,
  // No printerFallbackEnabled field: v1.2.1 must default it ON.
  printers: [
    { stableHardwareId: 'slot-bill', displayName: 'Bill Printer', transport: 'COM', purpose: 'BILL_DOCUMENT', slot: 'BILL', enabled: true, comPort: 'COM98' },
    { stableHardwareId: 'slot-kot1', displayName: 'Kitchen 1 KOT Printer', transport: 'BLUETOOTH', purpose: 'KOT_KITCHEN_1', slot: 'KOT1', enabled: true, bluetoothName: 'JP80M_TEST', comPort: 'COM99', kitchenName: 'Kitchen 1' },
    { stableHardwareId: 'slot-kot2', displayName: 'Kitchen 2 KOT Printer', transport: 'BLUETOOTH', purpose: 'KOT_KITCHEN_2', slot: 'KOT2', enabled: false, bluetoothName: '', comPort: '' },
  ],
  agentTokenProtected: plain(AGENT_TOKEN),
  lanSharedSecretProtected: plain(LAN_SECRET),
}, null, 2));

// Bill USB printer stand-in: writable COM98 device file in agent cwd.
// Kitchen Bluetooth COM99 deliberately absent -> KOT must FALLBACK to Bill.
fs.writeFileSync(path.join(dataDir, 'COM98'), '');
let agent = null;
function startAgent() {
  agent = spawn(process.execPath, [agentEntry, '--service'], {
    cwd: dataDir,
    env: { ...process.env, ZILLBILL_AGENT_DATA_DIR: dataDir, ZILLBILL_GUI_PORT: String(GUI_PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  agent.stdout.on('data', (d) => process.stdout.write(`[agent] ${d}`));
  agent.stderr.on('data', (d) => process.stderr.write(`[agent-err] ${d}`));
  return agent;
}
async function stopAgent() {
  if (!agent) return;
  const done = new Promise((r) => agent.once('exit', r));
  agent.kill('SIGTERM');
  await Promise.race([done, sleep(5000).then(() => agent.kill('SIGKILL'))]);
  agent = null;
}
async function waitHealth() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${EDGE}/health`, { headers: { 'X-ZillBill-Edge-Token': LAN_SECRET } });
      if (r.ok) return r.json();
    } catch { /* not up yet */ }
    await sleep(500);
  }
  throw new Error('agent Edge Hub did not come up');
}
// Canonical device auth: derived Edge token (what cloud provisions to
// waiter/Till via ctx), NOT the raw LAN HMAC secret.
const EDGE_TOKEN = crypto.createHmac('sha256', LAN_SECRET).update('zillbill-edge-hub-v1').digest('hex');
const auth = { 'Content-Type': 'application/json', 'x-edge-token': EDGE_TOKEN };

try {
  startAgent();
  const health = await waitHealth();
  ok(health.ok && health.edgeHub && health.localOrders === 0, 'agent start + GET /edge/health', JSON.stringify(health));

  const noAuth = await fetch(`${EDGE}/orders`);
  ok(noAuth.status === 401, 'baghair auth 401', `status=${noAuth.status}`);

  const preflight = await fetch(`${EDGE}/orders`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://sarayenawab.zillbill.com',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Private-Network': 'true',
    },
  });
  ok(preflight.status === 204
    && preflight.headers.get('access-control-allow-origin') === 'https://sarayenawab.zillbill.com'
    && preflight.headers.get('access-control-allow-private-network') === 'true',
    'Chrome LNA preflight (zillbill.com origin + Allow-Private-Network)');
  const evil = await fetch(`${EDGE}/orders`, { method: 'OPTIONS', headers: { Origin: 'https://evil.example.com' } });
  ok(evil.status === 403 && !evil.headers.get('access-control-allow-origin'), 'CORS wildcard nahi: ajnabi origin 403');

  // Agent pulled the snapshot from cloud itself on start.
  let pulled = null;
  for (let i = 0; i < 20 && !pulled; i++) {
    const r = await fetch(`${EDGE}/menu-snapshot`, { headers: auth });
    if (r.ok) pulled = await r.json();
    else await sleep(500);
  }
  ok(pulled && pulled.snapshot.version === 'cloud-v1' && pulled.snapshot.items[0].pricePaisa === 120000
    && pulled.snapshot.rules.serviceChargeBps === 500 && pulled.snapshot.rules.taxConfigured === false,
    'agent ne cloud GET /api/v1/edge/menu-snapshot se khud snapshot liya (paisa contract)');
  // Web PUT canonical shape also accepted (same contract).
  const putMenu = await fetch(`${EDGE}/menu-snapshot`, {
    method: 'PUT', headers: auth,
    body: JSON.stringify({
      version: 'menu-v1', tenantId: 'tenant-test',
      items: [
        { id: 'm1', name: 'Chicken Karahi', urduName: 'چکن کڑاہی', pricePaisa: 120000, kitchenName: 'Kitchen 1' },
        { id: 'm2', name: 'Naan', pricePaisa: 6000, kitchenName: 'Kitchen 1' },
      ],
      // service 5%, tax rate present but NO fiscal plugin -> tax must be 0
      rules: { serviceChargeBps: 500, serviceChargeApplyTo: ['DINE_IN'], taxBps: 1600, taxConfigured: false },
    }),
  });
  ok(putMenu.ok, 'PUT /edge/menu-snapshot (web canonical)');
  const getMenu = await (await fetch(`${EDGE}/menu-snapshot`, { headers: auth })).json();
  ok(getMenu.snapshot.items.length === 2 && getMenu.snapshot.version === 'menu-v1'
    && getMenu.snapshot.items[1].pricePaisa === 6000, 'GET /edge/menu-snapshot');

  const uuid = crypto.randomUUID();
  const orderBody = {
    uuid, tableName: '5', sectionName: 'Family Hall', waiterName: 'Ali',
    items: [{ itemId: 'm1', qty: 1, unitPricePaisa: 120000 }, { itemId: 'm2', qty: 4, unitPricePaisa: 6000, note: 'garam' }],
  };
  const created = await fetch(`${EDGE}/orders`, { method: 'POST', headers: auth, body: JSON.stringify(orderBody) });
  const createdJson = await created.json();
  const o = createdJson.order;
  ok(created.status === 201 && o.localNumber === 'OFF-001' && o.status === 'FIRED', 'POST /edge/orders -> OFF-001 FIRED', JSON.stringify(o));
  ok(o.subtotalPaisa === 144000 && o.serviceChargePaisa === 7200 && o.taxPaisa === 0 && o.totalPaisa === 151200
    && o.items[0].itemId === 'm1' && o.items[0].unitPricePaisa === 120000,
    'bill total snapshot se paisa mein: 144000 + 5% service, no-tax plugin -> tax 0',
    `sub=${o.subtotalPaisa} svc=${o.serviceChargePaisa} tax=${o.taxPaisa} total=${o.totalPaisa}`);
  ok(o.printJobs.length === 1 && o.printJobs[0].documentType === 'KOT' && o.printJobs[0].slot === 'KOT1' && o.printJobs[0].state === 'QUEUED',
    'KOT job owner-set KOT1 slot par queue', JSON.stringify(o.printJobs));

  const dup = await fetch(`${EDGE}/orders`, { method: 'POST', headers: auth, body: JSON.stringify(orderBody) });
  const dupJson = await dup.json();
  ok(dup.status === 200 && dupJson.order.deduplicated === true && dupJson.order.localNumber === 'OFF-001'
    && dupJson.order.printJobs.length === 1, 'dobara POST wahi order, duplicate KOT nahi');

  // Printer Fallback end-to-end: KOT Bluetooth (COM99) is unavailable,
  // so the KOT prints on the USB Bill printer (COM98).
  let kotPrinted = null;
  for (let i = 0; i < 30 && !kotPrinted; i++) {
    const cur = await (await fetch(`${EDGE}/orders/${uuid}`, { headers: auth })).json();
    if (cur.order.printJobs[0]?.state === 'ACKED') kotPrinted = cur.order.printJobs[0];
    else await sleep(500);
  }
  ok(!!kotPrinted && kotPrinted.fallbackUsed === true && kotPrinted.printedSlot === 'BILL'
    && kotPrinted.slot === 'KOT1' && String(kotPrinted.printedPrinter).includes('Bill Printer'),
    'Edge KOT FALLBACK: Bluetooth band, KOT USB Bill printer par print, job mein FALLBACK record',
    JSON.stringify(kotPrinted));
  ok(fs.readFileSync(path.join(dataDir, 'COM98'), 'utf8').includes('KOT'),
    'KOT bytes asal mein Bill printer (COM98) par gaye');

  const heldUuid = crypto.randomUUID();
  await fetch(`${EDGE}/orders`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ uuid: heldUuid, status: 'HELD', tableName: '7', items: [{ itemId: 'm2', qty: 2, unitPricePaisa: 6000 }] }),
  });
  const list = await (await fetch(`${EDGE}/orders?status=HELD,FIRED`, { headers: auth })).json();
  ok(list.count === 2 && list.orders.some((x) => x.uuid === uuid) && list.orders.some((x) => x.uuid === heldUuid),
    'GET /edge/orders?status=HELD,FIRED Held/Open list', `count=${list.count}`);
  const heldView = list.orders.find((x) => x.uuid === uuid);
  ok(heldView.totalPaisa === 151200 && heldView.items[1].lineTotalPaisa === 24000 && heldView.localNumber === 'OFF-001',
    'Held/Open jawab shape web mapper ke paisa contract par');

  const pay = await fetch(`${EDGE}/orders/${uuid}/pay`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ method: 'CASH', amountPaisa: 151200, tenderedPaisa: 200000, idempotencyKey: 'pay-1' }),
  });
  const payJson = await pay.json();
  ok(pay.ok && payJson.order.status === 'PAID' && payJson.order.paidPaisa === 151200 && payJson.order.balancePaisa === 0
    && payJson.order.payments[0].amountPaisa === 151200 && payJson.order.payments[0].changePaisa === 48800,
    'cash pay amountPaisa: PAID, change 48800 paisa', JSON.stringify(payJson.order.payments));
  const payDup = await (await fetch(`${EDGE}/orders/${uuid}/pay`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ method: 'CASH', amountPaisa: 151200, tenderedPaisa: 200000, idempotencyKey: 'pay-1' }),
  })).json();
  ok(payDup.order.deduplicated === true && payDup.order.payments.length === 1, 'pay retry duplicate payment nahi');

  // cloud sync (worker interval 15s; poll order until cloud number lands)
  let synced = null;
  for (let i = 0; i < 40; i++) {
    const cur = await (await fetch(`${EDGE}/orders/${uuid}`, { headers: auth })).json();
    if (cur.order.cloudNumber) { synced = cur.order; break; }
    await sleep(1000);
  }
  ok(!!synced && synced.syncState === 'SYNCED' && !!synced.cloudOrderId,
    'internet par cloud sync + cloudNumber milan', JSON.stringify(synced && { c: synced.cloudNumber, id: synced.cloudOrderId }));
  const paidSync = syncedBodies.map((b) => b.body.orders[0]).find((x) => x && x.status === 'PAID');
  ok(syncedBodies.length >= 1 && syncedBodies[0].headers.authorization === `Bearer ${AGENT_TOKEN}`
    && syncedBodies[0].body.orders[0].localNumber === 'OFF-001',
    'sync contract: POST /api/v1/edge/sync/orders + agent token header');
  ok(!!paidSync && paidSync.items[0].itemId === 'm1' && paidSync.items[0].unitPricePaisa === 120000
    && paidSync.payments[0].amountPaisa === 151200 && paidSync.discountPaisa === 0
    && paidSync.serviceChargePaisa === 7200 && paidSync.totalPaisa === 151200 && paidSync.channel === 'DINE_IN',
    'sync payload paisa contract: itemId/unitPricePaisa/amountPaisa/discountPaisa/serviceChargePaisa',
    JSON.stringify(paidSync));

  const guiToken = fs.readFileSync(path.join(dataDir, 'gui-token.txt'), 'utf8').trim();
  const guiStatus = await (await fetch(`http://127.0.0.1:${GUI_PORT}/api/status`, { headers: { 'x-zb-gui-token': guiToken } })).json();
  ok(guiStatus.version === '1.5.3' && guiStatus.settings.printerFallbackEnabled === true && guiStatus.edge.available && guiStatus.edge.localOrders === 2
    && !!guiStatus.edge.lastSyncAt && guiStatus.edge.lanAddress.includes(String(LAN_PORT))
    && guiStatus.edge.deviceToken === EDGE_TOKEN,
    'GUI Edge Hub status + device token copy ke liye', JSON.stringify({ ...guiStatus.edge, deviceToken: '<redacted>' }));

  /* ---- local web app (LAN link, waiter mobile / cashier) ---- */
  const appPage = await fetch(`http://127.0.0.1:${LAN_PORT}/app?t=${EDGE_TOKEN}`);
  const appHtml = await appPage.text();
  ok(appPage.ok && appHtml.includes('ZillBill Waiter Pro') && appHtml.includes('Order Pad')
    && appHtml.includes('Unlock Staff Terminal') && appHtml.includes('Add to Home screen')
    && appHtml.includes('/app/manifest.webmanifest'),
    'local app page LAN par load (waiter + Held/pay + home-screen hidayat)');
  const manifest = await (await fetch(`http://127.0.0.1:${LAN_PORT}/app/manifest.webmanifest?t=${EDGE_TOKEN}`)).json();
  ok(manifest.display === 'standalone' && manifest.start_url.includes('/app?t=')
    && manifest.short_name === 'ZillBill Local',
    'local app PWA manifest (home-screen shortcut, token start_url mein)');
  const manifestNoToken = await (await fetch(`http://127.0.0.1:${LAN_PORT}/app/manifest.webmanifest?t=wrong`)).json();
  ok(manifestNoToken.start_url === '/app', 'ghalat token manifest mein nahi jata');
  const swRes = await fetch(`http://127.0.0.1:${LAN_PORT}/app/sw.js`);
  ok(swRes.ok && (await swRes.text()).includes('zillbill-local-shell'), 'local app service worker serve hota hai');

  // Order exactly as the local app page sends it.
  const localUuid = crypto.randomUUID();
  const localOrder = await fetch(`${EDGE}/orders`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({
      uuid: localUuid, tableId: 'tbl-3', tableName: 'T-03', waiterName: 'Ali', orderType: 'DINE_IN',
      items: [{ itemId: 'm2', name: 'Naan', qty: 2, unitPricePaisa: 6000, discountPaisa: 0, modifiers: [] }],
    }),
  });
  const localJson = await localOrder.json();
  ok(localOrder.status === 201 && localJson.order.localNumber === 'OFF-003'
    && localJson.order.totalPaisa === 12600,
    'local app se order: OFF-003, 12000 + 5% service = 12600 paisa', JSON.stringify(localJson.order));
  const heldAfterLocal = await (await fetch(`${EDGE}/orders?status=HELD,FIRED`, { headers: auth })).json();
  ok(heldAfterLocal.orders.some((x) => x.uuid === localUuid), 'local app order Held/Open mein');
  const localPay = await fetch(`${EDGE}/orders/${localUuid}/pay`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ method: 'CASH', amountPaisa: 12600, idempotencyKey: `local-app-pay-${localUuid}` }),
  });
  const localPayJson = await localPay.json();
  ok(localPay.ok && localPayJson.order.status === 'PAID', 'local app se cash pay PAID');
  let localSynced = null;
  for (let i = 0; i < 20; i++) {
    const cur = await (await fetch(`${EDGE}/orders/${localUuid}`, { headers: auth })).json();
    if (cur.order.cloudNumber && cur.order.syncState === 'SYNCED' && cur.order.status === 'PAID') { localSynced = cur.order; break; }
    await sleep(500);
  }
  ok(!!localSynced && localSynced.syncState === 'SYNCED', 'local app order internet par cloud sync khud');

  const guiStatus2 = await (await fetch(`http://127.0.0.1:${GUI_PORT}/api/status`, { headers: { 'x-zb-gui-token': guiToken } })).json();
  ok(guiStatus2.edge.localAppUrl.includes(`/app?t=${EDGE_TOKEN}`)
    && guiStatus2.edge.localAppQrSvg.includes('<svg'),
    'GUI mein local link + waiter QR code', guiStatus2.edge.localAppUrl.replace(EDGE_TOKEN, '<redacted>'));

  /* ---- Printer Fallback GUI setting + test print ---- */
  const guiPost = async (pathName, body) => {
    const r = await fetch(`http://127.0.0.1:${GUI_PORT}${pathName}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-zb-gui-token': guiToken },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const slotSettings = [
    { slot: 'BILL', enabled: true, transport: 'USB', deviceName: '', comPort: 'COM98', lanHost: '', lanPort: 9100, kitchenName: '' },
    { slot: 'KOT1', enabled: true, transport: 'BLUETOOTH', deviceName: 'JP80M_TEST', comPort: 'COM99', lanHost: '', lanPort: 9100, kitchenName: 'Kitchen 1' },
    { slot: 'KOT2', enabled: false, transport: 'BLUETOOTH', deviceName: '', comPort: '', lanHost: '', lanPort: 9100, kitchenName: '' },
  ];
  const tpFallback = await guiPost('/api/test-print', { target: 'KOT1' });
  ok(tpFallback.body.ok === true && String(tpFallback.body.message).includes('FALLBACK')
    && String(tpFallback.body.message).includes('Bill Printer'),
    'Test print KOT1 FALLBACK Bill printer par, message mein saaf', JSON.stringify(tpFallback.body));
  ok(fs.readFileSync(path.join(dataDir, 'COM98'), 'utf8').includes('FALLBACK'),
    'Test print paper par bhi FALLBACK likha');

  const saveOff = await guiPost('/api/settings', {
    slots: JSON.stringify(slotSettings), lanHost: '127.0.0.1', printerFallbackEnabled: 'false',
  });
  const statusOff = await (await fetch(`http://127.0.0.1:${GUI_PORT}/api/status`, { headers: { 'x-zb-gui-token': guiToken } })).json();
  const configOff = JSON.parse(fs.readFileSync(path.join(dataDir, 'agent-config.json'), 'utf8'));
  ok(saveOff.body.ok === true && statusOff.settings.printerFallbackEnabled === false
    && configOff.printerFallbackEnabled === false,
    'GUI se Printer Fallback OFF save (config file mein bhi)', JSON.stringify(saveOff.body));
  const beforeOff = fs.readFileSync(path.join(dataDir, 'COM98'), 'utf8');
  const tpOff = await guiPost('/api/test-print', { target: 'KOT1' });
  ok(tpOff.body.ok === false && String(tpOff.body.message).includes('Fallback is OFF')
    && fs.readFileSync(path.join(dataDir, 'COM98'), 'utf8') === beforeOff,
    'Fallback OFF: KOT test print Bill par NAHI gaya', JSON.stringify(tpOff.body));

  const saveOn = await guiPost('/api/settings', {
    slots: JSON.stringify(slotSettings), lanHost: '127.0.0.1', printerFallbackEnabled: 'true',
  });
  const statusOn = await (await fetch(`http://127.0.0.1:${GUI_PORT}/api/status`, { headers: { 'x-zb-gui-token': guiToken } })).json();
  ok(saveOn.body.ok === true && statusOn.settings.printerFallbackEnabled === true
    && statusOn.jobs.some((j) => j.fallbackUsed === true && j.printedSlot === 'BILL'),
    'Printer Fallback wapas ON save + GUI jobs mein FALLBACK job dikha');

  /* ---- restart: data preserved ---- */
  await stopAgent();
  startAgent();
  const health2 = await waitHealth();
  ok(health2.localOrders === 3, 'restart ke baad local orders barqarar', JSON.stringify(health2.localOrders));
  const list2 = await (await fetch(`${EDGE}/orders?status=HELD,FIRED`, { headers: auth })).json();
  ok(list2.count === 1 && list2.orders[0].uuid === heldUuid && list2.orders[0].localNumber === 'OFF-002',
    'restart ke baad Held order + OFF number barqarar');
  const paidAfter = await (await fetch(`${EDGE}/orders/${uuid}`, { headers: auth })).json();
  ok(paidAfter.order.status === 'PAID' && paidAfter.order.cloudNumber === synced.cloudNumber
    && paidAfter.order.printJobs.length === 1 && paidAfter.order.printJobs[0].fallbackUsed === true
    && paidAfter.order.printJobs[0].printedSlot === 'BILL',
    'restart ke baad paid + cloud number + ek hi KOT job + FALLBACK record barqarar');

  const queueFile = JSON.parse(fs.readFileSync(path.join(dataDir, 'queue', 'print-queue-state.json'), 'utf8'));
  const kotJobs = queueFile.jobs.filter((j) => j.idempotencyKey === `edge-kot:${uuid}`);
  ok(kotJobs.length === 1 && kotJobs[0].state === 'ACKED' && kotJobs[0].fallbackUsed === true
    && kotJobs[0].printedSlot === 'BILL' && kotJobs[0].preferredSlot === 'KOT1',
    'disk print queue mein KOT sirf ek dafa, FALLBACK Bill par ACKED (duplicate print rok)');

  console.log(`\nEDGE TEST PASS: ${checks} checks. Data dir: ${dataDir}`);
} finally {
  await stopAgent();
  cloud.close();
}
