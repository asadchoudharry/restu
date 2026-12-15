import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  DurableTenantStore,
  ModuleStateConflictError,
  loadDurableModuleState,
  saveDurableModuleState,
} from '../server/services/durable-module-store.ts';
import {
  clearTenantAuthMemoryCache,
  durableAuthPolicyStore,
  getTenantAuthPolicyState,
  setStaffPasswordCredential,
  updateTenantAuthPolicy,
} from '../server/services/tenant-auth-policy.ts';
import {
  SnapshotConflictError,
  applyHistoryRetentionCaps,
  saveTenantSnapshotToSql,
} from '../src/db/repository.ts';
import { createInitialDatabase } from '../server/seed.ts';

test('Phase 2 Gate: DurableTenantStore & tenant-auth-policy survive process restart (RAM cache clear) with strict tenant isolation', () => {
  const tidA = `durable-a-${crypto.randomBytes(4).toString('hex')}`;
  const tidB = `durable-b-${crypto.randomBytes(4).toString('hex')}`;
  const db = createInitialDatabase();
  const staffId = db.staff[0].id;

  setStaffPasswordCredential(tidA, db, staffId, { username: 'ali.mgr', password: 'StrongPass@2026' });
  updateTenantAuthPolicy(tidA, { pinLoginEnabled: false, passwordLoginEnabled: true });

  // Simulate full process restart by clearing RAM cache
  clearTenantAuthMemoryCache();

  const reloadedA = getTenantAuthPolicyState(tidA);
  assert.equal(reloadedA.policy.pinLoginEnabled, false);
  assert.equal(reloadedA.policy.passwordLoginEnabled, true);
  assert.equal(reloadedA.credentials.get(staffId)?.username, 'ali.mgr');

  // Tenant B must NOT see Tenant A's credentials
  const reloadedB = getTenantAuthPolicyState(tidB);
  assert.equal(reloadedB.credentials.get(staffId), undefined);

  durableAuthPolicyStore.delete(tidA);
  durableAuthPolicyStore.delete(tidB);
});

test('Phase 2 Gate: DurableTenantStore enforces bounded LRU cache eviction & CAS conflict rejection', async () => {
  const lru = new DurableTenantStore<{ n: number }>(`lru_test_${crypto.randomBytes(3).toString('hex')}`, 3);
  lru.set('t1', { n: 1 });
  lru.set('t2', { n: 2 });
  lru.set('t3', { n: 3 });
  lru.set('t4', { n: 4 });
  assert.equal(lru.cacheSize, 3, 'RAM cache must stay bounded at maxEntries=3');

  const tid = `cas-mod-${crypto.randomBytes(4).toString('hex')}`;
  const modKey = 'license_vault_test';
  const v1 = await saveDurableModuleState(tid, modKey, { count: 1 });
  assert.equal(v1.version, 1);
  const v2 = await saveDurableModuleState(tid, modKey, { count: 2 }, 1);
  assert.equal(v2.version, 2);

  await assert.rejects(
    () => saveDurableModuleState(tid, modKey, { count: 99 }, 1),
    (err: unknown) => err instanceof ModuleStateConflictError && err.code === 'MODULE_STATE_CONFLICT'
  );

  const loaded = await loadDurableModuleState<{ count: number }>(tid, modKey);
  assert.equal(loaded?.data.count, 2, 'Stale write must never overwrite v2');
});

test('Phase 3 Gate: Snapshot CAS rejects stale concurrent writes (STALE_SNAPSHOT_CONFLICT) & caps unbounded history arrays', async () => {
  const tid = `cas-snap-${crypto.randomBytes(4).toString('hex')}`;
  const db = createInitialDatabase();

  // Instance A saves v1 -> v2
  const v1 = await saveTenantSnapshotToSql(tid, db);
  const v2 = await saveTenantSnapshotToSql(tid, db, v1);
  assert.equal(v2, v1 + 1);

  // Instance B attempts stale write using v1 -> MUST reject with STALE_SNAPSHOT_CONFLICT
  await assert.rejects(
    () => saveTenantSnapshotToSql(tid, db, v1),
    (err: unknown) => err instanceof SnapshotConflictError && err.code === 'STALE_SNAPSHOT_CONFLICT'
  );

  // Retention cap trims oversized arrays cleanly
  const prevLimit = process.env.MAX_INLINE_ORDERS;
  process.env.MAX_INLINE_ORDERS = '200';
  try {
    const bigDb = createInitialDatabase();
    const sampleOrder = bigDb.orders[0] || ({ id: 'ord-0' } as (typeof bigDb.orders)[number]);
    bigDb.orders = Array.from({ length: 260 }, (_, i) => ({ ...sampleOrder, id: `ord-${i}` }));
    const res = applyHistoryRetentionCaps(bigDb);
    assert.equal(res.trimmedOrders, 60);
    assert.equal(bigDb.orders.length, 200);
  } finally {
    if (prevLimit === undefined) delete process.env.MAX_INLINE_ORDERS;
    else process.env.MAX_INLINE_ORDERS = prevLimit;
  }
});
