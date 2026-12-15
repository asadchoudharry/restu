import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { clearAllDurableStoreMemoryCaches } from '../server/services/durable-module-store.ts';
import { DistributedEventBus, type DistributedBusMessage } from '../server/services/distributed-bus.ts';
import {
  acquireDistributedLock,
  releaseDistributedLock,
  withDistributedLock,
  checkDistributedRateLimit,
  appendTenantDeltaEvent,
  queryTenantDeltaEvents,
} from '../server/services/distributed-coordination.ts';

test('Phase 5 Gate: Migration 016 creates distributed rate limits, lease locks, and RLS-enforced tenant_delta_events', () => {
  const sqlText = fs.readFileSync(
    path.resolve(process.cwd(), 'migrations/016_distributed_coordination.sql'),
    'utf8'
  );
  for (const tbl of ['distributed_rate_limits', 'distributed_locks', 'tenant_delta_events']) {
    assert.ok(sqlText.includes(`CREATE TABLE IF NOT EXISTS ${tbl}`), `Missing table ${tbl}`);
  }
  assert.ok(sqlText.includes('FORCE ROW LEVEL SECURITY'), 'tenant_delta_events must enforce FORCE ROW LEVEL SECURITY');
  assert.ok(sqlText.includes('idx_tenant_delta_events_cursor'), 'Missing cursor index on tenant_delta_events');
});

test('Phase 5 Gate: Cross-instance DistributedEventBus fans out remote replica events while dropping self-echoes', async () => {
  const replicaA = new DistributedEventBus('replica-a');
  const replicaB = new DistributedEventBus('replica-b');

  const receivedA: DistributedBusMessage[] = [];
  const receivedB: DistributedBusMessage[] = [];
  replicaA.subscribe((m) => receivedA.push(m));
  replicaB.subscribe((m) => receivedB.push(m));

  const published = await replicaA.publish(
    { tenantId: 't-100', channel: 'kds', event: 'kds:bump', payload: { orderId: 'ord-55' } },
    { deliverLocally: false }
  );

  // Simulate PostgreSQL NOTIFY delivering the JSON payload to BOTH replicas
  const raw = JSON.stringify(published);
  const deliveredToA = replicaA.receiveRemote(raw);
  const deliveredToB = replicaB.receiveRemote(raw);

  assert.equal(deliveredToA, false, 'Origin replica must drop self-echo');
  assert.equal(deliveredToB, true, 'Remote replica must receive cross-instance event');
  assert.equal(receivedA.length, 0);
  assert.equal(receivedB.length, 1);
  assert.equal(receivedB[0].event, 'kds:bump');
  assert.equal(receivedB[0].tenantId, 't-100');
});

test('Phase 5 Gate: Distributed lease locks enforce mutual exclusion & distributed rate limiter enforces window caps', async () => {
  const lockKey = `closez:t-${Date.now()}`;
  const acquiredA = await acquireDistributedLock(lockKey, 'replica-a', 10_000);
  const acquiredB = await acquireDistributedLock(lockKey, 'replica-b', 10_000);
  assert.equal(acquiredA, true);
  assert.equal(acquiredB, false, 'Second replica must be blocked while lease is active');

  // Wrong owner cannot release lock
  assert.equal(await releaseDistributedLock(lockKey, 'replica-b'), false);
  // True owner releases lock -> replica-b can now acquire
  assert.equal(await releaseDistributedLock(lockKey, 'replica-a'), true);
  const lockedRun = await withDistributedLock(lockKey, 5_000, async () => 'DONE');
  assert.equal(lockedRun.acquired, true);
  if (lockedRun.acquired) assert.equal(lockedRun.result, 'DONE');

  // Distributed sliding-window rate limiter
  const bucket = `api:login:ip-${Date.now()}`;
  const r1 = await checkDistributedRateLimit(bucket, 2, 60_000);
  const r2 = await checkDistributedRateLimit(bucket, 2, 60_000);
  const r3 = await checkDistributedRateLimit(bucket, 2, 60_000);
  assert.equal(r1.allowed, true);
  assert.equal(r1.remaining, 1);
  assert.equal(r2.allowed, true);
  assert.equal(r2.remaining, 0);
  assert.equal(r3.allowed, false);
  assert.equal(r3.count, 3);
});

test('Phase 5 Gate: Incremental delta sync returns only changed entities since cursor, survives restart, and isolates tenants', async () => {
  const tA = `delta-a-${Date.now()}`;
  const tB = `delta-b-${Date.now()}`;

  const e1 = await appendTenantDeltaEvent({ tenantId: tA, entityType: 'ORDER', entityId: 'o1', op: 'UPSERT', payload: { total: 100 } });
  const e2 = await appendTenantDeltaEvent({ tenantId: tA, entityType: 'ORDER', entityId: 'o2', op: 'UPSERT', payload: { total: 200 } });
  const e3 = await appendTenantDeltaEvent({ tenantId: tA, entityType: 'MENU', entityId: 'm1', op: 'DELETE', payload: {} });
  await appendTenantDeltaEvent({ tenantId: tB, entityType: 'ORDER', entityId: 'ob1', op: 'UPSERT', payload: { total: 999 } });

  assert.equal(e1.seqId, 1);
  assert.equal(e2.seqId, 2);
  assert.equal(e3.seqId, 3);

  // Wipe RAM caches to simulate restart
  clearAllDurableStoreMemoryCaches();

  const since2 = await queryTenantDeltaEvents(tA, 2, 50);
  assert.equal(since2.events.length, 1);
  assert.equal(since2.events[0].entityId, 'm1');
  assert.equal(since2.latestSeq, 3);
  assert.equal(since2.hasMore, false);

  // Strict tenant isolation
  const bEvents = await queryTenantDeltaEvents(tB, 0, 50);
  assert.equal(bEvents.events.length, 1);
  assert.equal(bEvents.events[0].entityId, 'ob1');
});
