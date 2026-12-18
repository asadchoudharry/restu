/**
 * Edge Hub integration E2E (2026-12-18) — asal end-to-end, koi mock
 * contract nahi:
 *
 *   cloud demo tenant (in-memory, REAL syncEdgeOrders +
 *   buildEdgeMenuSnapshot + enrolled-station auth)
 *     <-> agent process (REAL dist/index.js, SQLite Edge Hub)
 *     <-> web client (REAL src/lib/edge-hub.ts waiter/Till functions)
 *     <-> local app page (agent-served /app)
 *
 * Run:  npx tsx scripts/edge-e2e-20261218.ts
 * (builds the agent first; prints PASS/FAIL per check, exit 1 on fail)
 *
 * Proves: agent khud cloud se menu snapshot leta hai, web PUT bhi wahi
 * canonical shape, waiter order LAN API paisa contract par, duplicate
 * POST ek hi order/KOT, Held list web mapper se, cash pay amountPaisa,
 * cloud sync ek order + ek journal, dobara sync duplicate nahi,
 * local app page/manifest, derived Edge token (cloud provisioning
 * formula) se auth.
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInitialDatabase } from '../server/seed.ts';
import {
  buildEdgeMenuSnapshot,
  syncEdgeOrders,
  type EdgeSyncDeps,
} from '../server/services/edge-cloud-sync.ts';
import { buildDefaultBusinessProfile } from '../server/services/enterprise-suite.ts';
import {
  authenticateAgentStation,
  createAgentEnrollmentCode,
  enrollAgentStation,
  getTenantPrinterCoreState,
  resetTenantPrinterCoreState,
} from '../server/services/printer-core-engine.ts';
import {
  buildMenuSnapshot,
  fetchEdgeOrders,
  payEdgeOrder,
  postEdgeOrder,
} from '../src/lib/edge-hub.ts';
import type { JournalEntry, OrderItem, SystemContextPayload } from '../src/types/rektrs.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const agentDir = path.resolve(here, '../../print-agent-gui/windows-print-agent');
const TENANT = 'edge-e2e-tenant';
const LAN_PORT = 18181; // web client forces Edge port 18181
const GUI_PORT = 18196;

let checks = 0;
function ok(cond: unknown, label: string, extra = ''): void {
  checks += 1;
  if (!cond) {
    console.error(`FAIL ${checks}: ${label} ${extra}`);
    process.exitCode = 1;
    throw new Error(label);
  }
  console.log(`ok ${checks} - ${label}`);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ---------- cloud demo tenant (in-memory) ---------- */
const db = createInitialDatabase();
db.orders = [];
db.journals = [];
db.auditLogs = [];
db.kdsTickets = [];
db.nextOrderSeq = 901;
db.taxConfig = { cashTaxBps: 0, digitalTaxBps: 0, dualTaxEnabled: false, taxAuthority: 'NONE' };
db.enterpriseProfile = buildDefaultBusinessProfile(db.branchName);
for (const t of db.tables) {
  t.status = 'FREE';
  t.activeOrderId = undefined;
  t.billPaisa = undefined;
}
// Service charge 5% dine-in, tax none (Saray-e-Nawab rule).
const businessProfile = {
  ...buildDefaultBusinessProfile(db.branchName),
  serviceChargeEnabled: true,
  serviceChargeBps: 500,
  serviceChargeApplyDineIn: true,
  serviceChargeApplyTakeaway: false,
  serviceChargeApplyDelivery: false,
};
const karahi = db.catalog.find((c) => c.id === 'item-zinger') || db.catalog[0];
const naan = db.catalog.find((c) => c.id !== karahi.id && c.pricePaisa < karahi.pricePaisa) || db.catalog[1];
const table = db.tables[0];

resetTenantPrinterCoreState(TENANT);
const printerState = getTenantPrinterCoreState(TENANT);
const { code } = createAgentEnrollmentCode(printerState, {
  tenantId: TENANT,
  branchId: 'branch-main',
  stationName: 'Cashier Counter PC (E2E)',
  createdBy: 'e2e',
});
const enrolled = enrollAgentStation(printerState, { enrollmentCode: code, agentVersion: '1.2.0' });
if (!enrolled.ok) throw new Error('enroll failed');
const { station, agentToken, lanSharedSecret } = enrolled;
// Cloud ctx provisioning formula (server.ts resolveNetworkSettingsForCtx).
const edgeToken = crypto.createHmac('sha256', lanSharedSecret).update('zillbill-edge-hub-v1').digest('hex');

const deps: EdgeSyncDeps = {
  tenantId: TENANT,
  agent: { stationId: station.id, stationName: station.stationName, branchId: station.branchId },
  isModuleActive: () => false,
  configuredServiceChargePaisa: (net, channel) =>
    channel === 'DINE_IN' ? Math.round((net * 500) / 10000) : null,
  addBalancedJournal: (ref, sourceModule, description, lines) => {
    const dr = lines.reduce((s, l) => s + l.debitPaisa, 0);
    const cr = lines.reduce((s, l) => s + l.creditPaisa, 0);
    if (dr !== cr) throw new Error(`journal ${ref} unbalanced ${dr} != ${cr}`);
    const jrn: JournalEntry = {
      id: `jrn-${db.journals.length + 1}`, ref, sourceModule, description,
      createdAt: new Date().toISOString(), lines, balanced: true,
    };
    db.journals.unshift(jrn);
    return jrn;
  },
  addAudit: (actor, role, action, detail, severity) => {
    db.auditLogs.unshift({
      id: `aud-${db.auditLogs.length + 1}`, timestamp: new Date().toISOString(),
      actor, role, action, detail, severity: severity || 'INFO',
    });
  },
};

const syncBodies: Array<Record<string, unknown>> = [];
const cloud = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c) => chunks.push(c as Buffer));
  req.on('end', () => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const url = req.url || '';
    if (url.startsWith('/api/v1/edge/')) {
      // Same guard as server.ts requireEdgeAgent.
      const auth = String(req.headers.authorization || '');
      const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
      const st = bearer ? authenticateAgentStation(getTenantPrinterCoreState(TENANT), bearer) : null;
      if (!st || st.tenantId !== TENANT || req.headers['x-rektrs-tenant'] !== TENANT) {
        return send(401, { error: 'AGENT_TOKEN_INVALID' });
      }
      if (url === '/api/v1/edge/menu-snapshot' && req.method === 'GET') {
        return send(200, buildEdgeMenuSnapshot(db, {
          tenantId: TENANT,
          agent: deps.agent,
          isModuleActive: deps.isModuleActive,
          businessProfile,
        }));
      }
      if (url === '/api/v1/edge/sync/orders' && req.method === 'POST') {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as { orders?: unknown[] };
        syncBodies.push(body as Record<string, unknown>);
        const outcome = syncEdgeOrders(db, body.orders || [], deps);
        return send(200, {
          ok: true, results: outcome.results,
          created: outcome.created.length, updated: outcome.updated.length,
          duplicates: outcome.duplicates, rejected: outcome.rejected,
        });
      }
    }
    if (url === '/api/v1/agents/jobs/claim') return send(200, { job: null });
    return send(200, { ok: true });
  });
});
await new Promise<void>((r) => cloud.listen(0, '127.0.0.1', r));
const cloudPort = (cloud.address() as { port: number }).port;

/* ---------- agent process ---------- */
console.log('building agent…');
execFileSync(path.join(agentDir, 'node_modules/.bin/tsc'), [], { cwd: agentDir, stdio: 'inherit' });
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-edge-e2e-'));
const plain = (v: string) => 'plain-dev:' + Buffer.from(v, 'utf8').toString('base64');
fs.writeFileSync(path.join(dataDir, 'agent-config.json'), JSON.stringify({
  cloudBaseUrl: `http://127.0.0.1:${cloudPort}`,
  tenantId: TENANT,
  branchId: 'branch-main',
  stationId: station.id,
  stationName: station.stationName,
  lanBindHost: '127.0.0.1',
  lanPort: LAN_PORT,
  printers: [
    { stableHardwareId: 'slot-bill', displayName: 'Bill Printer', transport: 'COM', purpose: 'BILL_DOCUMENT', slot: 'BILL', enabled: false, comPort: '' },
    { stableHardwareId: 'slot-kot1', displayName: 'Kitchen 1 KOT Printer', transport: 'BLUETOOTH', purpose: 'KOT_KITCHEN_1', slot: 'KOT1', enabled: true, bluetoothName: 'JP80M_TEST', comPort: 'COM99', kitchenName: 'Kitchen 1' },
    { stableHardwareId: 'slot-kot2', displayName: 'Kitchen 2 KOT Printer', transport: 'BLUETOOTH', purpose: 'KOT_KITCHEN_2', slot: 'KOT2', enabled: false, bluetoothName: '', comPort: '' },
  ],
  agentTokenProtected: plain(agentToken),
  lanSharedSecretProtected: plain(lanSharedSecret),
}, null, 2));

let agent: ChildProcess | null = spawn(process.execPath, [path.join(agentDir, 'dist/index.js'), '--service'], {
  env: { ...process.env, ZILLBILL_AGENT_DATA_DIR: dataDir, ZILLBILL_GUI_PORT: String(GUI_PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
agent.stdout?.on('data', (d) => process.stdout.write(`[agent] ${d}`));
agent.stderr?.on('data', (d) => process.stderr.write(`[agent-err] ${d}`));

const EDGE = `http://127.0.0.1:${LAN_PORT}/edge`;
const auth = { 'Content-Type': 'application/json', 'x-edge-token': edgeToken };

/* Web ctx as a signed-in waiter terminal receives it (hub + auto token). */
const ctx = {
  tenantId: TENANT,
  branchName: db.branchName,
  snapshotVersion: 1,
  currency: 'PKR',
  catalog: db.catalog,
  menuSections: db.menuSections,
  tables: db.tables,
  enterprise: {
    networkSettings: {
      routerIp: '192.168.1.1', hubLanUrl: `http://127.0.0.1:${LAN_PORT}`,
      wanUrl: '', dhcpReserved: true, edgeToken, edgeTokenSource: 'auto',
    },
  },
  enterpriseProfile: db.enterpriseProfile,
  businessProfile,
  taxConfig: db.taxConfig,
  modules: [],
  active_modules: [],
} as unknown as SystemContextPayload;

try {
  // Wait for agent + its own cloud snapshot pull.
  let snapshot: Record<string, unknown> | null = null;
  for (let i = 0; i < 40 && !snapshot; i++) {
    try {
      const r = await fetch(`${EDGE}/menu-snapshot`, { headers: auth });
      if (r.ok) snapshot = ((await r.json()) as { snapshot: Record<string, unknown> }).snapshot;
    } catch { /* not up yet */ }
    if (!snapshot) await sleep(500);
  }
  ok(!!snapshot, 'agent start + cloud se khud menu snapshot pull (derived edge token auth)');
  const snapItems = snapshot!.items as Array<Record<string, unknown>>;
  ok(snapItems.some((i) => i.id === karahi.id && i.pricePaisa === karahi.pricePaisa),
    'snapshot items pricePaisa contract par');
  const rules = snapshot!.rules as Record<string, unknown>;
  ok(rules.serviceChargeBps === 500 && rules.taxConfigured === false && rules.taxBps === 0,
    'snapshot rules bps: service 500, tax configured nahi -> 0', JSON.stringify(rules));

  // Web PUT canonical snapshot (same shape) also lands.
  const webSnap = buildMenuSnapshot(ctx);
  const put = await fetch(`${EDGE}/menu-snapshot`, {
    method: 'PUT', headers: auth, body: JSON.stringify(webSnap),
  });
  ok(put.ok, 'web buildMenuSnapshot PUT canonical shape qabool');
  const afterPut = (await (await fetch(`${EDGE}/menu-snapshot`, { headers: auth })).json()) as {
    snapshot: { items: Array<Record<string, unknown>>; rules: Record<string, unknown> };
  };
  ok(afterPut.snapshot.rules.serviceChargeBps === 500
    && afterPut.snapshot.items.some((i) => i.id === naan.id && i.pricePaisa === naan.pricePaisa),
    'web PUT ke baad bhi wahi paisa/bps contract store mein');

  // Local app page + manifest.
  const appHtml = await (await fetch(`http://127.0.0.1:${LAN_PORT}/app?t=${edgeToken}`)).text();
  ok(appHtml.includes('ZillBill Local') && appHtml.includes('Add to Home screen'),
    'local app page LAN link par load');
  const manifest = await (await fetch(`http://127.0.0.1:${LAN_PORT}/app/manifest.webmanifest?t=${edgeToken}`)).json() as Record<string, unknown>;
  ok(manifest.display === 'standalone' && String(manifest.start_url).includes('/app?t='),
    'local app manifest home-screen shortcut ke liye');

  // Waiter-style order through the REAL web client.
  const uuid = crypto.randomUUID();
  const cart: OrderItem[] = [
    { lineId: 'l1', itemId: karahi.id, name: karahi.name, urduName: karahi.urduName, station: karahi.station, prepMinutes: 0, qty: 1, unitPricePaisa: karahi.pricePaisa, discountPaisa: 0, modifiers: [] },
    { lineId: 'l2', itemId: naan.id, name: naan.name, station: naan.station, prepMinutes: 0, qty: 4, unitPricePaisa: naan.pricePaisa, discountPaisa: 0, modifiers: [] },
  ];
  const expectedSubtotal = karahi.pricePaisa + 4 * naan.pricePaisa;
  const expectedService = Math.round((expectedSubtotal * 500) / 10000);
  const expectedTotal = expectedSubtotal + expectedService;
  const posted = await postEdgeOrder(ctx, {
    uuid, tableId: table.id, tableName: table.name, items: cart,
    waiterName: 'Ali Waiter', orderType: 'DINE_IN',
  });
  ok(posted.offNumber === 'OFF-001' && !posted.duplicate, 'waiter order LAN API se OFF-001', JSON.stringify(posted));

  const dup = await postEdgeOrder(ctx, {
    uuid, tableId: table.id, tableName: table.name, items: cart,
    waiterName: 'Ali Waiter', orderType: 'DINE_IN',
  });
  ok(dup.duplicate === true && dup.offNumber === 'OFF-001', 'duplicate POST wahi order, naya nahi');

  // Held/Open through web mapper.
  const held = await fetchEdgeOrders(ctx);
  const mine = held.find((o) => o.idempotencyKey === uuid);
  ok(!!mine && mine.orderNumber === 'OFF-001' && mine.totalPaisa === expectedTotal
    && mine.serviceChargePaisa === expectedService && mine.taxPaisa === 0
    && mine.items[0].unitPricePaisa === karahi.pricePaisa,
    'Held/Open web mapper: totals paisa mein agent se match',
    JSON.stringify(mine && { total: mine.totalPaisa, expectedTotal }));

  // Cash pay through web client (amountPaisa).
  await payEdgeOrder(ctx, uuid, 'CASH', expectedTotal);
  const afterPay = (await (await fetch(`${EDGE}/orders/${uuid}`, { headers: auth })).json()) as {
    order: { status: string; paidPaisa: number; balancePaisa: number; printJobs: unknown[] };
  };
  ok(afterPay.order.status === 'PAID' && afterPay.order.paidPaisa === expectedTotal
    && afterPay.order.balancePaisa === 0 && afterPay.order.printJobs.length === 1,
    'cash pay PAID, ek hi KOT job');

  // Cloud sync: exactly one cloud order, one journal.
  let cloudOrder = db.orders.find((o) => o.idempotencyKey === uuid);
  for (let i = 0; i < 40 && !(cloudOrder && cloudOrder.status === 'PAID'); i++) {
    await sleep(500);
    cloudOrder = db.orders.find((o) => o.idempotencyKey === uuid);
  }
  ok(!!cloudOrder && cloudOrder.status === 'PAID' && cloudOrder.totalPaisa === expectedTotal
    && cloudOrder.taxPaisa === 0,
    'cloud sync: ek order PAID, total agent se match, tax 0',
    JSON.stringify(cloudOrder && { n: cloudOrder.orderNumber, total: cloudOrder.totalPaisa, expectedTotal }));
  ok(db.orders.filter((o) => o.idempotencyKey === uuid).length === 1, 'cloud mein duplicate order nahi');
  const journals = db.journals.filter((j) => j.ref === `ORD-${cloudOrder!.orderNumber}`);
  ok(journals.length === 1 && journals[0].balanced, 'journal sirf ek, balanced');
  const paidSyncBody = syncBodies
    .flatMap((b) => (b.orders as Array<Record<string, unknown>>) || [])
    .find((o) => o.status === 'PAID');
  ok(!!paidSyncBody
    && (paidSyncBody.items as Array<Record<string, unknown>>)[0].unitPricePaisa === karahi.pricePaisa
    && (paidSyncBody.payments as Array<Record<string, unknown>>)[0].amountPaisa === expectedTotal
    && paidSyncBody.serviceChargePaisa === expectedService
    && paidSyncBody.discountPaisa === 0,
    'sync payload paisa contract (itemId/unitPricePaisa/amountPaisa/serviceChargePaisa)');

  // Re-sync the same payload: duplicate, no new order/journal.
  const replay = await fetch(`http://127.0.0.1:${cloudPort}/api/v1/edge/sync/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${agentToken}`,
      'x-rektrs-tenant': TENANT,
    },
    body: JSON.stringify({ orders: [paidSyncBody] }),
  });
  const replayJson = await replay.json() as { results: Array<{ duplicate: boolean; cloudNumber: string }> };
  ok(replay.ok && replayJson.results[0].duplicate === true
    && replayJson.results[0].cloudNumber === cloudOrder!.orderNumber
    && db.orders.filter((o) => o.idempotencyKey === uuid).length === 1
    && db.journals.filter((j) => j.ref === `ORD-${cloudOrder!.orderNumber}`).length === 1,
    'dobara sync duplicate nahi: wahi cloud number, journal ek hi');

  console.log(`\nEDGE E2E PASS: ${checks} checks. Cloud order ${cloudOrder!.orderNumber}, total Rs ${(expectedTotal / 100).toFixed(2)}, agent data ${dataDir}`);
} finally {
  if (agent) {
    const done = new Promise((r) => agent!.once('exit', r));
    agent.kill('SIGTERM');
    await Promise.race([done, sleep(5000).then(() => agent?.kill('SIGKILL'))]);
    agent = null;
  }
  cloud.close();
  resetTenantPrinterCoreState(TENANT);
}
