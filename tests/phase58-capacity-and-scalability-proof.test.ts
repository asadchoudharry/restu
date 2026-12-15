import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import { DurableTenantStore } from '../server/services/durable-module-store.ts';
import {
  upsertZbTenantBundle,
  upsertZbUser,
  getControlPlaneWriteTelemetry,
  resetControlPlaneWriteTelemetry,
} from '../server/services/zillbill-control-plane-repo.ts';
import {
  appendTenantDeltaEvent,
  queryTenantDeltaEvents,
  checkDistributedRateLimit,
} from '../server/services/distributed-coordination.ts';
import { DistributedEventBus } from '../server/services/distributed-bus.ts';

const ROOT = process.cwd();

test('Phase 8 Gate: DurableTenantStore handles 20,000 unique tenants with strict bounded LRU ceiling and zero cross-tenant bleed', () => {
  const TENANT_COUNT = 20_000;
  const LRU_CAP = 500;
  const store = new DurableTenantStore<{ idx: number; code: string }>('phase8_gate_lru_20k', LRU_CAP);

  for (let i = 1; i <= TENANT_COUNT; i++) {
    store.set(`p8-tenant-${i}`, { idx: i, code: `T-${i}` });
  }

  // Strictly bounded in-memory footprint regardless of 20,000 tenants
  assert.ok(store.cacheSize <= LRU_CAP, `Expected cacheSize <= ${LRU_CAP}, got ${store.cacheSize}`);

  // Hot tenant still matches exact payload
  assert.deepEqual(store.get('p8-tenant-20000'), { idx: 20_000, code: 'T-20000' });

  // Evicted cold tenant reloads durably with exact isolated payload
  assert.deepEqual(store.get('p8-tenant-1'), { idx: 1, code: 'T-1' });
  assert.ok(store.cacheSize <= LRU_CAP);
});

test('Phase 8 Gate: Zill Bill control-plane executes O(1) per-entity upserts (never O(all tenants) blob rewrite)', async () => {
  resetControlPlaneWriteTelemetry();
  const OPS = 200;

  for (let i = 1; i <= OPS; i++) {
    const slug = `p8-cp-slug-${i}`;
    await upsertZbUser({
      id: `p8-u-${i}`,
      email: `p8-owner-${i}@example.com`,
      name: `Owner ${i}`,
      password_hash: 'scrypt:test_hash',
      slug,
      master_admin: false,
    });
    await upsertZbTenantBundle({
      tenant: { id: `p8-t-${i}`, slug, status: 'ACTIVE', plan_code: 'PRO' },
      account: { email: `p8-owner-${i}@example.com`, restaurant_name: `Resto ${i}` },
      invoices: [],
    });
  }

  const telemetry = getControlPlaneWriteTelemetry();
  assert.equal(telemetry.singleUserWrites, OPS);
  assert.equal(telemetry.singleTenantWrites, OPS);
});

test('Phase 8 Gate: 12,000-terminal distributed coordination & delta sync exceeds 1,200 ops/sec peak target with 0 cross-tenant leaks', async () => {
  const TERMINALS = 12_000;
  const TENANTS = 97;
  const busA = new DistributedEventBus('p8-node-a');
  const busB = new DistributedEventBus('p8-node-b');
  let busDeliveries = 0;
  busB.subscribe(() => {
    busDeliveries++;
  });

  const t0 = performance.now();
  for (let i = 1; i <= TERMINALS; i++) {
    const tenantId = `p8-stream-tenant-${(i % TENANTS) + 1}`;
    const rl = await checkDistributedRateLimit(`p8-rl:${tenantId}:term-${i}`, 50, 60_000);
    assert.equal(rl.allowed, true);

    if (i % 6 === 0) {
      const ev = await appendTenantDeltaEvent({
        tenantId,
        entityType: 'order',
        entityId: `p8-ord-${i}`,
        op: 'UPSERT',
        payload: { terminal: i },
      });
      busB.receiveRemote(
        JSON.stringify({
          instanceId: busA.instanceId,
          tenantId,
          event: 'delta:order',
          payload: { seqId: ev.seqId },
          ts: Date.now(),
        }),
      );
    }
  }
  const elapsedSec = (performance.now() - t0) / 1000;
  const opsPerSec = TERMINALS / Math.max(elapsedSec, 0.001);

  assert.ok(opsPerSec >= 1200, `Expected >= 1,200 ops/sec (2x peak target), achieved ${opsPerSec.toFixed(1)}`);
  assert.equal(busDeliveries, TERMINALS / 6);

  // Verify strict tenant isolation in delta stream
  for (let t = 1; t <= 10; t++) {
    const tid = `p8-stream-tenant-${t}`;
    const page = await queryTenantDeltaEvents(tid, 0, 500);
    assert.ok(page.events.length > 0);
    for (const ev of page.events) {
      assert.equal(ev.tenantId, tid);
    }
  }
});

test('Phase 8 Gate: Reproducible bench:capacity script and honest CAPACITY_PROOF_20K_TENANTS.md evidence exist', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'));
  assert.equal(pkg.scripts?.['bench:capacity'], 'tsx scripts/capacity-benchmark.ts');
  assert.ok(fs.existsSync(path.join(ROOT, 'scripts/capacity-benchmark.ts')));

  const doc = fs.readFileSync(path.join(ROOT, 'docs/CAPACITY_PROOF_20K_TENANTS.md'), 'utf-8');
  assert.match(doc, /20,000/);
  assert.match(doc, /12,000/);
  assert.match(doc, /1,200 RPS/);
  assert.match(doc, /NOT RUN/);
});
