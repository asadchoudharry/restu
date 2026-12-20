import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

// Slow-fix lane B (2026-12-21): api_idempotency_keys ~50 MB / 100 rows,
// 97 expired, ~47 MB response_json. Fixture-only: local fallback store in
// a temp dir, SQL never configured, no live DB touched.
process.env.REKTRS_LOCAL_DATA_DIR = mkdtempSync(join(tmpdir(), 'idempotency-lane-'));
delete process.env.DATABASE_URL;
delete process.env.SQL_HOST;
delete process.env.SQL_DB_NAME;

const {
  cleanupExpiredIdempotencyKeys,
  compactIdempotencyResponse,
  createIdempotencyMiddleware,
  getIdempotencyRecord,
  idempotencySnapshotMaxBytes,
  saveIdempotencyRecord,
  startIdempotencyCleanupScheduler,
  IDEMPOTENCY_CONTEXT_STRIPPED_KEY,
  IDEMPOTENCY_SNAPSHOT_TRUNCATED_KEY,
} = await import('../server/services/idempotency-service.ts');

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8');
const uniqueTenant = (label: string) => `test-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

// A response shaped like POST /api/v1/orders: small order + huge context.
function orderResponse(contextRows = 4000) {
  return {
    order: {
      id: 'ord-fixture-1',
      orderNumber: 'SN-1001',
      status: 'PAID',
      channel: 'DINE_IN',
      tableName: 'T-5',
      totalPaisa: 250000,
      items: [{ itemId: 'it-1', name: 'Fixture Karahi', qty: 1, unitPricePaisa: 250000 }],
    },
    context: {
      catalog: Array.from({ length: contextRows }, (_, i) => ({ id: `cat-${i}`, name: `Item ${i}`, pricePaisa: 1000 + i })),
      orders: Array.from({ length: contextRows }, (_, i) => ({ id: `old-${i}`, totalPaisa: i })),
      customers: Array.from({ length: contextRows }, (_, i) => ({ id: `cust-${i}`, phone: '03000000000' })),
    },
    syncConflicts: [],
    kotPrint: { desktopReady: true },
  };
}

test('compact: context kabhi store nahi hota, order mehfooz, size cap ke andar', () => {
  const body = orderResponse();
  assert.ok(bytes(body) > 400_000, 'fixture asal ~470KB snapshot jaisa bara hai');
  const compact = compactIdempotencyResponse(body) as Record<string, unknown>;
  assert.equal('context' in compact, false);
  assert.equal(compact[IDEMPOTENCY_CONTEXT_STRIPPED_KEY], true);
  assert.deepEqual((compact.order as Record<string, unknown>).orderNumber, 'SN-1001');
  assert.deepEqual(compact.kotPrint, { desktopReady: true });
  assert.ok(bytes(compact) <= idempotencySnapshotMaxBytes(), `compact ${bytes(compact)}B cap se chota`);
  assert.ok(bytes(compact) < 2048, 'aam order snapshot ab KBs mein hai, MBs mein nahi');
});

test('compact: chota body baghair context bilkul waisa hi (collect-due replay shape)', () => {
  const body = { ok: true, collectionReceipt: { refNo: 'UDH-TEST', collectedPaisa: 10000 } };
  assert.deepEqual(compactIdempotencyResponse(body), body);
});

test('compact: context ke baghair bhi oversized body cap par rukta hai, order identity bachi rehti hai', () => {
  const body = {
    ok: true,
    order: {
      id: 'ord-big',
      orderNumber: 'SN-2002',
      status: 'PAID',
      totalPaisa: 999900,
      items: Array.from({ length: 3000 }, (_, i) => ({
        itemId: `it-${i}`,
        name: `Very long fixture item name ${i} ${'x'.repeat(80)}`,
        qty: 1,
        unitPricePaisa: 100,
        modifiers: [{ name: 'extra', note: 'y'.repeat(120) }],
      })),
    },
    auditTrail: Array.from({ length: 3000 }, (_, i) => ({ i, note: 'z'.repeat(100) })),
  };
  const compact = compactIdempotencyResponse(body) as Record<string, unknown>;
  assert.ok(bytes(compact) <= idempotencySnapshotMaxBytes(), `compact ${bytes(compact)}B <= cap`);
  assert.equal(compact[IDEMPOTENCY_SNAPSHOT_TRUNCATED_KEY], true);
  const order = compact.order as Record<string, unknown>;
  assert.equal(order.id, 'ord-big');
  assert.equal(order.orderNumber, 'SN-2002');
  assert.equal(order.status, 'PAID');
  assert.equal(order.totalPaisa, 999900);
});

test('middleware replay: handler ek dafa, stored snapshot chota, replay par fresh context + idempotentHit', async () => {
  const tenantId = uniqueTenant('replay');
  const guard = createIdempotencyMiddleware(() => tenantId, {
    refreshContext: () => ({ catalog: [{ id: 'fresh' }], marker: 'FRESH-CONTEXT' }),
  });
  let handlerRuns = 0;
  const body = { items: [{ itemId: 'it-1', qty: 1 }], idempotencyKey: 'fixture-key-1' };
  const exchange = () => {
    const req = { method: 'POST', path: '/api/v1/orders', headers: {}, body } as never;
    const res = {
      statusCode: 200,
      headers: {} as Record<string, string>,
      payload: undefined as unknown,
      setHeader(k: string, v: string) { this.headers[k] = v; },
      status(code: number) { this.statusCode = code; return this; },
      json(payload: unknown) { this.payload = payload; return this; },
      on() { return this; },
    };
    return { req, res };
  };

  const first = exchange();
  await guard(first.req, first.res as never, () => {
    handlerRuns += 1;
    first.res.json(orderResponse());
  });
  assert.equal(handlerRuns, 1);
  // Pehla jawab client ko poora (context samet) milta hai — sirf storage compact hai.
  assert.ok('context' in (first.res.payload as Record<string, unknown>));
  await new Promise((r) => setTimeout(r, 30));

  const stored = await getIdempotencyRecord(tenantId, 'POST:/api/v1/orders:fixture-key-1');
  assert.ok(stored, 'record stored');
  assert.equal('context' in (stored.responseJson as Record<string, unknown>), false);
  assert.ok(bytes(stored.responseJson) < 2048, `stored snapshot ${bytes(stored.responseJson)}B`);

  const replay = exchange();
  let replayHandlerRan = false;
  await guard(replay.req, replay.res as never, () => { replayHandlerRan = true; });
  assert.equal(replayHandlerRan, false);
  assert.equal(handlerRuns, 1);
  assert.equal(replay.res.headers['X-Idempotency-Replayed'], 'true');
  const payload = replay.res.payload as Record<string, unknown>;
  assert.equal(payload.idempotentHit, true, 'client KOT/receipt dobara print nahi karega');
  assert.deepEqual(payload.context, { catalog: [{ id: 'fresh' }], marker: 'FRESH-CONTEXT' });
  assert.equal((payload.order as Record<string, unknown>).orderNumber, 'SN-1001');
  assert.equal(IDEMPOTENCY_CONTEXT_STRIPPED_KEY in payload, false, 'internal marker client ko nahi jata');
});

test('cleanup (local fallback): sirf expired rows delete, live row mehfooz', async () => {
  const tenantId = uniqueTenant('cleanup');
  const now = Date.now();
  const record = (key: string, expiresAtMs: number) => ({
    idempotencyKey: key,
    requestHash: 'hash-fixture',
    responseStatus: 200,
    responseJson: { ok: true, context: { catalog: [{ id: 'x' }] } },
    createdAt: new Date(now - 48 * 60 * 60 * 1000).toISOString(),
    expiresAt: new Date(expiresAtMs).toISOString(),
  });
  // save khud expired prune karta hai, is liye expired records seedha
  // expiry guzarne ke baad ki haalat simulate karne ke liye pehle live
  // save karke phir cleanup ko tenant bata kar chalaya jata hai; expired
  // wale records alag tenant mein save-time prune se bhi saaf hote hain.
  await saveIdempotencyRecord(tenantId, record('live-key', now + 60 * 60 * 1000));
  const expiredTenant = uniqueTenant('cleanup-expired');
  await saveIdempotencyRecord(expiredTenant, record('old-key-1', now - 1000));
  await saveIdempotencyRecord(expiredTenant, record('old-key-2', now - 2000));

  const result = await cleanupExpiredIdempotencyKeys({ tenantIds: [tenantId, expiredTenant] });
  assert.equal(result.mode, 'local');
  assert.ok(result.deleted >= 1, `cleanup ne expired record delete kiya (deleted=${result.deleted})`);
  // old-key-1 save-time prune par gaya; old-key-2 ya to prune par ya
  // cleanup par — dono sooraton mein expired records ghayab hain.
  assert.equal(await getIdempotencyRecord(expiredTenant, 'old-key-1'), null);
  assert.equal(await getIdempotencyRecord(expiredTenant, 'old-key-2'), null);
  const live = await getIdempotencyRecord(tenantId, 'live-key');
  assert.ok(live, 'live record cleanup se mehfooz');
  assert.equal('context' in (live.responseJson as Record<string, unknown>), false, 'save boundary par compact');
});

test('scheduler: startup sweep + periodic, overlap skip, stop ke baad band', async () => {
  let runs = 0;
  const scheduler = startIdempotencyCleanupScheduler({
    intervalMs: 25,
    initialDelayMs: 5,
    runCleanup: async () => {
      runs += 1;
      await new Promise((r) => setTimeout(r, 10));
      return { deleted: 0, batches: 1, mode: 'local' as const };
    },
  });
  // Dobara start karne se doosra interval nahi banta.
  assert.equal(startIdempotencyCleanupScheduler({ intervalMs: 25 }), scheduler);

  await new Promise((r) => setTimeout(r, 90));
  assert.ok(runs >= 2, `startup + periodic runs hue (runs=${runs})`);

  scheduler.stop();
  const runsAtStop = runs;
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(runs, runsAtStop, 'stop ke baad koi run nahi');

  // Stop ke baad naya scheduler ban sakta hai (shutdown/restart raasta),
  // aur ek waqt mein sirf ek cleanup chalta hai (overlap skip).
  let slowRuns = 0;
  const again = startIdempotencyCleanupScheduler({
    intervalMs: 1000,
    initialDelayMs: 1000,
    runCleanup: async () => {
      slowRuns += 1;
      await new Promise((r) => setTimeout(r, 30));
      return { deleted: 0, batches: 0, mode: 'local' as const };
    },
  });
  assert.notEqual(again, scheduler);
  await Promise.all([again.runNow(), again.runNow(), again.runNow()]);
  assert.equal(slowRuns, 1, 'concurrent runNow ek hi sweep chalata hai');
  again.stop();
});

test('SQL shape: batched expired DELETE, RLS bypass dono sentinel, expired row replace', () => {
  const service = readFileSync(new URL('../server/services/idempotency-service.ts', import.meta.url), 'utf8');
  assert.match(service, /DELETE FROM api_idempotency_keys/);
  assert.match(service, /WHERE expires_at <= NOW\(\)/);
  assert.match(service, /ORDER BY expires_at\s+LIMIT/);
  assert.match(service, /\['on', 'platform_admin'\]/);
  assert.match(service, /ON CONFLICT \(tenant_id, idempotency_key\) DO UPDATE/);
  assert.match(service, /WHERE api_idempotency_keys\.expires_at <= NOW\(\)/);
  // Live row kabhi overwrite nahi hoti: update sirf expired par hai.
  assert.doesNotMatch(service, /DO UPDATE[\s\S]{0,400}WHERE api_idempotency_keys\.expires_at > NOW\(\)/);
});

test('server wiring: guard ko refreshContext, startup scheduler, shutdown stop', () => {
  const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  assert.match(server, /startIdempotencyCleanupScheduler/);
  assert.match(server, /refreshContext: \(\) => getPublicContext\(\)/);
  assert.match(server, /const idempotencyCleanup = startIdempotencyCleanupScheduler\(/);
  assert.match(server, /idempotencyCleanup\.stop\(\)/);
  assert.match(server, /idempotency_expired_cleanup/);
});
