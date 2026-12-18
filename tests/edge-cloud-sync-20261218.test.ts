import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createInitialDatabase, type RektrsDatabase } from '../server/seed.ts';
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
import type { JournalEntry, ModuleId } from '../src/types/rektrs.ts';

const TENANT_A = 'edge-demo-tenant-a';
const TENANT_B = 'edge-demo-tenant-b';

function makeDb(): RektrsDatabase {
  const db = createInitialDatabase();
  db.orders = [];
  db.journals = [];
  db.auditLogs = [];
  db.kdsTickets = [];
  db.nextOrderSeq = 501;
  // No-Tax tenant by default (Saray-e-Nawab rule: tax exactly 0).
  db.taxConfig = { cashTaxBps: 0, digitalTaxBps: 0, dualTaxEnabled: false, taxAuthority: 'NONE' };
  db.enterpriseProfile = buildDefaultBusinessProfile(db.branchName);
  for (const t of db.tables) {
    t.status = 'FREE';
    t.activeOrderId = undefined;
    t.billPaisa = undefined;
  }
  return db;
}

function makeDeps(
  db: RektrsDatabase,
  opts: { tenantId?: string; modules?: ModuleId[]; serviceChargeBps?: number } = {}
): EdgeSyncDeps {
  const modules = new Set(opts.modules || []);
  return {
    tenantId: opts.tenantId || TENANT_A,
    agent: { stationId: 'stn-edge-1', stationName: 'Cashier Counter PC', branchId: 'branch-main' },
    isModuleActive: (id) => modules.has(id),
    configuredServiceChargePaisa: (net, channel) =>
      opts.serviceChargeBps && channel === 'DINE_IN'
        ? Math.round((net * opts.serviceChargeBps) / 10000)
        : null,
    // Mirrors the real addBalancedJournal contract: balanced or throw,
    // entry lands in db.journals (server.ts version also dual-posts GL).
    addBalancedJournal: (ref, sourceModule, description, lines) => {
      const dr = lines.reduce((s, l) => s + l.debitPaisa, 0);
      const cr = lines.reduce((s, l) => s + l.creditPaisa, 0);
      assert.equal(dr, cr, `journal ${ref} must balance`);
      const jrn: JournalEntry = {
        id: `jrn-${db.journals.length + 1}`,
        ref,
        sourceModule,
        description,
        createdAt: new Date().toISOString(),
        lines,
        balanced: true,
      };
      db.journals.unshift(jrn);
      return jrn;
    },
    addAudit: (actor, role, action, detail, severity) => {
      db.auditLogs.unshift({
        id: `aud-${db.auditLogs.length + 1}`,
        timestamp: new Date().toISOString(),
        actor,
        role,
        action,
        detail,
        severity: severity || 'INFO',
      });
    },
  };
}

const zinger = (qty: number, unitPricePaisa = 55000) => ({
  itemId: 'item-zinger',
  qty,
  unitPricePaisa,
});

test('edge sync: HELD local order lands in tenant state with a real cloud number and occupies its table', () => {
  const db = makeDb();
  const out = syncEdgeOrders(db, [
    {
      uuid: 'local-held-1',
      localNumber: 'OFF-101',
      status: 'HELD',
      channel: 'DINE_IN',
      tableId: 'tbl-3',
      items: [zinger(2)],
    },
  ], makeDeps(db));
  assert.equal(out.rejected, 0);
  assert.equal(out.created.length, 1);
  assert.deepEqual(
    {
      uuid: out.results[0].uuid,
      cloudOrderId: out.results[0].cloudOrderId,
      cloudNumber: out.results[0].cloudNumber,
      status: out.results[0].status,
    },
    { uuid: 'local-held-1', cloudOrderId: 'ord-501', cloudNumber: '#501', status: 'HELD' }
  );
  const order = db.orders[0];
  assert.equal(order.idempotencyKey, 'local-held-1', 'local UUID is the cloud idempotency key (web merge dedupe)');
  assert.equal((order as { edgeUuid?: string }).edgeUuid, 'local-held-1');
  assert.equal(order.status, 'HELD');
  assert.equal(order.totalPaisa, 110000);
  assert.equal(order.taxPaisa, 0, 'No-Tax tenant: tax exactly 0');
  const tbl = db.tables.find((t) => t.id === 'tbl-3')!;
  assert.equal(tbl.status, 'OCCUPIED');
  assert.equal(tbl.activeOrderId, 'ord-501');
  assert.equal(db.kdsTickets.length, 0, 'sync must not re-fire KDS/KOT');
});

test('edge sync: re-syncing the same UUID is idempotent — no duplicate order, no seq burn', () => {
  const db = makeDb();
  const deps = makeDeps(db);
  const payload = {
    uuid: 'local-open-1',
    localNumber: 'OFF-102',
    status: 'FIRED',
    channel: 'DINE_IN',
    tableName: 'T-03',
    items: [zinger(1)],
  };
  const first = syncEdgeOrders(db, [payload], deps);
  const second = syncEdgeOrders(db, [payload], deps);
  const third = syncEdgeOrders(db, [payload, payload], deps);
  assert.equal(db.orders.length, 1);
  assert.equal(db.nextOrderSeq, 502);
  assert.equal(first.results[0].cloudNumber, '#501');
  assert.equal(second.results[0].cloudNumber, '#501');
  assert.equal(second.results[0].duplicate, true);
  assert.equal(third.duplicates, 2);
  assert.equal(db.orders[0].status, 'FIRED');
});

test('edge sync: paid cash order posts the journal exactly once and a confirmed paid order is never overwritten', () => {
  const db = makeDb();
  const deps = makeDeps(db, { serviceChargeBps: 1000 }); // 10% dine-in service
  const paid = {
    uuid: 'local-paid-1',
    localNumber: 'OFF-103',
    status: 'PAID',
    channel: 'DINE_IN',
    tableId: 'tbl-3',
    items: [zinger(2)], // 110000 + 10% service 11000 = 121000, tax 0
    payments: [{ method: 'CASH', amountPaisa: 121000 }],
  };
  const out = syncEdgeOrders(db, [paid], deps);
  assert.equal(out.rejected, 0, JSON.stringify(out.results));
  assert.equal(out.results[0].status, 'PAID');
  assert.equal(out.results[0].totalPaisa, 121000);
  assert.equal(out.results[0].serviceChargePaisa, 11000);
  assert.equal(out.results[0].taxPaisa, 0);
  assert.equal(db.journals.length, 1);
  assert.equal(db.journals[0].ref, 'ORD-#501');
  const cashLine = db.journals[0].lines.find((l) => l.accountCode === '1001')!;
  assert.equal(cashLine.debitPaisa, 121000);
  const revenue = db.journals[0].lines.find((l) => l.accountCode === '4001')!;
  assert.equal(revenue.creditPaisa, 121000);

  // Exact re-sync: duplicate, no second journal.
  const again = syncEdgeOrders(db, [paid], deps);
  assert.equal(again.results[0].duplicate, true);
  assert.equal(db.orders.length, 1);
  assert.equal(db.journals.length, 1, 'duplicate posting nahi');

  // Hostile/stale re-sync trying to rewrite the paid bill: refused silently
  // by returning the confirmed order untouched.
  const rewrite = syncEdgeOrders(db, [
    { ...paid, items: [zinger(9)], payments: [{ method: 'CASH', amountPaisa: 999999 }] },
  ], deps);
  assert.equal(rewrite.results[0].duplicate, true);
  assert.equal(rewrite.results[0].totalPaisa, 121000);
  assert.equal(db.orders[0].items[0].qty, 2);
  assert.equal(db.journals.length, 1);
});

test('edge sync: HELD -> PAID progression of the same local order settles in place, journal once', () => {
  const db = makeDb();
  const deps = makeDeps(db);
  syncEdgeOrders(db, [
    { uuid: 'local-prog-1', status: 'HELD', channel: 'TAKEAWAY', items: [zinger(1)] },
  ], deps);
  assert.equal(db.orders[0].status, 'HELD');
  assert.equal(db.journals.length, 0);
  const settled = syncEdgeOrders(db, [
    {
      uuid: 'local-prog-1',
      status: 'PAID',
      channel: 'TAKEAWAY',
      items: [zinger(1)],
      payments: [{ method: 'CASH', amountPaisa: 55000 }],
    },
  ], deps);
  assert.equal(settled.updated.length, 1);
  assert.equal(settled.results[0].cloudNumber, '#501', 'same cloud order, same number');
  assert.equal(db.orders.length, 1);
  assert.equal(db.orders[0].status, 'PAID');
  assert.equal(db.journals.length, 1);
  // And a stale HELD copy arriving after payment cannot downgrade it.
  const stale = syncEdgeOrders(db, [
    { uuid: 'local-prog-1', status: 'HELD', channel: 'TAKEAWAY', items: [zinger(1)] },
  ], deps);
  assert.equal(stale.results[0].status, 'PAID');
  assert.equal(db.orders[0].status, 'PAID');
  assert.equal(db.journals.length, 1);
});

test('edge sync: tax-configured tenant charges dual tax by the existing rules; underpaid sync is rejected, not fabricated', () => {
  const db = makeDb();
  db.taxConfig = { cashTaxBps: 1600, digitalTaxBps: 800, dualTaxEnabled: true, taxAuthority: 'PRA' };
  db.enterpriseProfile = {
    ...buildDefaultBusinessProfile(db.branchName),
    taxMode: 'GST_DUAL',
    taxRegistered: true,
    taxAuthority: 'PRA',
  };
  const deps = makeDeps(db, { modules: ['P-01'] });
  // 55000 + 16% cash tax 8800 = 63800.
  const underpaid = syncEdgeOrders(db, [
    {
      uuid: 'local-tax-1',
      status: 'PAID',
      channel: 'TAKEAWAY',
      items: [zinger(1)],
      payments: [{ method: 'CASH', amountPaisa: 55000 }],
    },
  ], deps);
  assert.equal(underpaid.rejected, 1);
  assert.equal(underpaid.results[0].error, 'UNDERPAID');
  assert.equal(db.orders.length, 0, 'underpaid order must not be created');
  assert.equal(db.journals.length, 0);

  const ok = syncEdgeOrders(db, [
    {
      uuid: 'local-tax-1',
      status: 'PAID',
      channel: 'TAKEAWAY',
      items: [zinger(1)],
      payments: [{ method: 'CASH', amountPaisa: 63800 }],
    },
  ], deps);
  assert.equal(ok.rejected, 0, JSON.stringify(ok.results));
  assert.equal(ok.results[0].taxPaisa, 8800);
  assert.equal(ok.results[0].totalPaisa, 63800);
  const taxLine = db.journals[0].lines.find((l) => l.accountCode === '2210-CASH')!;
  assert.equal(taxLine.creditPaisa, 8800);
});

test('edge sync: paid without payment and udhaar tender are rejected per-order; the rest of the batch still syncs', () => {
  const db = makeDb();
  const deps = makeDeps(db);
  const out = syncEdgeOrders(db, [
    { uuid: 'local-nopay', status: 'PAID', channel: 'TAKEAWAY', items: [zinger(1)] },
    {
      uuid: 'local-udhaar',
      status: 'PAID',
      channel: 'TAKEAWAY',
      items: [zinger(1)],
      payments: [{ method: 'UDHAAR', amountPaisa: 55000 }],
    },
    { uuid: 'local-good', status: 'FIRED', channel: 'TAKEAWAY', items: [zinger(1)] },
  ], deps);
  assert.equal(out.rejected, 2);
  assert.equal(out.results[0].error, 'PAYMENT_REQUIRED');
  assert.equal(out.results[1].error, 'OFFLINE_TENDER_NOT_SUPPORTED');
  assert.equal(out.results[2].status, 'FIRED');
  assert.equal(db.orders.length, 1);
});

test('edge sync: another tenant\'s state is never touched (tenant scope from agent, body ignored)', () => {
  const dbA = makeDb();
  const dbB = makeDb();
  const out = syncEdgeOrders(dbA, [
    {
      uuid: 'local-iso-1',
      // Body claims another tenant: the service never reads it; the route
      // scopes by enrolled station. Syncing into A must leave B pristine.
      tenantId: TENANT_B,
      branchId: 'someone-elses-branch',
      status: 'PAID',
      channel: 'TAKEAWAY',
      items: [zinger(1)],
      payments: [{ method: 'CASH', amountPaisa: 55000 }],
    },
  ], makeDeps(dbA, { tenantId: TENANT_A }));
  assert.equal(out.created.length, 1);
  assert.equal(dbA.orders.length, 1);
  assert.equal(dbB.orders.length, 0);
  assert.equal(dbB.journals.length, 0);
  assert.equal(dbB.nextOrderSeq, 501);
});

test('edge auth: enrolled agent token verifies only in its own tenant; wrong token fails (route returns 401)', () => {
  resetTenantPrinterCoreState(TENANT_A);
  resetTenantPrinterCoreState(TENANT_B);
  const stateA = getTenantPrinterCoreState(TENANT_A);
  const { code } = createAgentEnrollmentCode(stateA, {
    tenantId: TENANT_A,
    branchId: 'branch-main',
    stationName: 'Cashier Counter PC',
    createdBy: 'Owner',
  });
  const enrolled = enrollAgentStation(stateA, { enrollmentCode: code });
  assert.equal(enrolled.ok, true);
  if (!enrolled.ok) return;
  const token = enrolled.agentToken;
  assert.equal(authenticateAgentStation(stateA, token)?.tenantId, TENANT_A);
  assert.equal(authenticateAgentStation(stateA, 'zbagent_deadbeef'), null, 'ghalat token');
  assert.equal(authenticateAgentStation(stateA, ''), null, 'missing token');
  const stateB = getTenantPrinterCoreState(TENANT_B);
  assert.equal(
    authenticateAgentStation(stateB, token),
    null,
    'tenant A ka token tenant B mein kabhi nahi chalega'
  );
  resetTenantPrinterCoreState(TENANT_A);
  resetTenantPrinterCoreState(TENANT_B);
});

test('edge menu snapshot: menu/prices/tables/tax-service settings, and never a table PIN', () => {
  const db = makeDb();
  const snap = buildEdgeMenuSnapshot(db, {
    tenantId: TENANT_A,
    agent: { stationId: 'stn-edge-1', stationName: 'Cashier Counter PC', branchId: 'branch-main' },
    isModuleActive: () => false,
    businessProfile: {
      serviceChargeEnabled: true,
      serviceChargeBps: 1000,
      serviceChargeApplyDineIn: true,
    },
  });
  assert.equal(snap.tenantId, TENANT_A);
  const item = snap.items.find((i) => i.id === 'item-zinger')!;
  assert.equal(item.pricePaisa, 55000);
  assert.ok(snap.tables.length > 0);
  assert.equal(snap.settings.tax.chargeable, false);
  assert.equal(snap.settings.tax.cashTaxBps, 0);
  assert.equal(snap.settings.serviceCharge.enabled, true);
  assert.equal(snap.settings.serviceCharge.bps, 1000);
  // Canonical agent contract: bps rules the agent stores as-is.
  assert.deepEqual(snap.rules, {
    serviceChargeBps: 1000,
    serviceChargeApplyTo: ['DINE_IN', 'QR_GUEST'],
    taxBps: 0,
    taxConfigured: false,
  });
  assert.ok(!JSON.stringify(snap).includes('tablePin'), 'snapshot must not leak table PINs');
  for (const t of db.tables) {
    assert.ok(!JSON.stringify(snap).includes(`"${t.tablePin}"`), 'snapshot must not leak a PIN value');
  }
});

test('edge routes: BOTH allowlists carry both endpoints, agent-token guard, no till role guard', () => {
  const serverSrc = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
  for (const p of ['/edge/sync/orders', '/edge/menu-snapshot']) {
    const occurrences = serverSrc.split(`'${p}'`).length - 1;
    assert.ok(
      occurrences >= 2,
      `${p} must be in BOTH allowlists (tenant-context + default-deny), found ${occurrences}`
    );
  }
  assert.ok(serverSrc.includes("app.post('/api/v1/edge/sync/orders'"));
  assert.ok(serverSrc.includes("app.get('/api/v1/edge/menu-snapshot'"));
  const routeStart = serverSrc.indexOf('const requireEdgeAgent');
  const routeEnd = serverSrc.indexOf("app.post('/api/v1/comms/sendqon'", routeStart);
  const segment = serverSrc.slice(routeStart, routeEnd);
  assert.ok(segment.includes('requireEdgeAgent'), 'agent token guard on sync route');
  assert.ok(!segment.includes('tillRoles'), 'agent has no browser session: tillRoles would 401 it');
  assert.ok(
    serverSrc.includes('authenticateAgentStation(getTenantPrinterCoreState(tenantId), token)'),
    'same token verification as /agents/heartbeat'
  );
  assert.ok(segment.includes('AGENT_TOKEN_INVALID'), 'wrong token -> 401 contract');
  assert.ok(segment.includes('withTenantLock'), 'batch sync serialized per tenant');
  assert.ok(segment.includes('saveDbAsync'), 'synced orders persisted to tenant snapshot');
  assert.ok(
    !/req\.body[^\n]*tenantId/.test(segment),
    'tenant scope must never come from the request body'
  );
});
