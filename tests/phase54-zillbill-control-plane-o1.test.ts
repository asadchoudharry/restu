import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { clearAllDurableStoreMemoryCaches } from '../server/services/durable-module-store.ts';
import {
  upsertZbUser,
  getZbUserByEmail,
  upsertZbTenantBundle,
  getZbTenantBundleBySlug,
  recordZbAuditEvent,
  loadAllZbControlPlaneRecords,
  getControlPlaneWriteTelemetry,
  resetControlPlaneWriteTelemetry,
} from '../server/services/zillbill-control-plane-repo.ts';

test('Phase 4 Gate: Migration 015 creates normalized O(1) Zill Bill control-plane tables with indexes & constraints', () => {
  const sqlText = fs.readFileSync(
    path.resolve(process.cwd(), 'migrations/015_zillbill_normalized_control_plane.sql'),
    'utf8'
  );
  for (const tbl of ['zb_users', 'zb_tenants', 'zb_invoices', 'zb_audit_events']) {
    assert.ok(sqlText.includes(`CREATE TABLE IF NOT EXISTS ${tbl}`), `Missing normalized control-plane table ${tbl}`);
  }
  assert.ok(sqlText.includes('idx_zb_tenants_email'), 'Missing zb_tenants email index');
  assert.ok(sqlText.includes('idx_zb_invoices_tenant_status'), 'Missing zb_invoices composite index');
  assert.ok(sqlText.includes('CHECK (amount_paisa >= 0)'), 'Missing non-negative invoice amount check');
});

test('Phase 4 Gate: Control-plane user & tenant updates execute in O(1) (1 write per entity, never O(all tenants)) and survive restart', async () => {
  const runId = Date.now();
  // Seed 25 independent tenants & users
  for (let i = 1; i <= 25; i++) {
    const slug = `zb-o1-${runId}-${i}`;
    const email = `owner${i}.${runId}@example.pk`;
    await upsertZbUser({
      id: `usr-${runId}-${i}`,
      email,
      name: `Owner ${i}`,
      password_hash: 'scrypt:dummyhash',
      master_admin: false,
      slug,
      restaurant_name: `Restaurant ${i}`,
    });
    await upsertZbTenantBundle({
      tenant: { id: `ten-${runId}-${i}`, slug, status: 'ACTIVE', plan_code: 'GROWTH' },
      account: { email, restaurant_name: `Restaurant ${i}` },
      invoices: [{ id: `inv-${runId}-${i}`, status: 'PAID', amount_paisa: 1500000 }],
    });
  }

  // Reset telemetry, then update ONLY tenant #7 and user #7
  resetControlPlaneWriteTelemetry();
  const targetEmail = `owner7.${runId}@example.pk`;
  const targetSlug = `zb-o1-${runId}-7`;

  await upsertZbUser({
    id: `usr-${runId}-7`,
    email: targetEmail,
    name: 'Owner 7 Updated',
    password_hash: 'scrypt:newhash',
    master_admin: false,
    slug: targetSlug,
    restaurant_name: 'Restaurant 7 Updated',
  });
  await upsertZbTenantBundle({
    tenant: { id: `ten-${runId}-7`, slug: targetSlug, status: 'ACTIVE', plan_code: 'ENTERPRISE' },
    account: { email: targetEmail, restaurant_name: 'Restaurant 7 Updated' },
    invoices: [{ id: `inv-${runId}-7`, status: 'PAID', amount_paisa: 3500000 }],
  });
  await recordZbAuditEvent({
    id: `aud-${runId}-1`,
    actor_email: targetEmail,
    action: 'PLAN_UPGRADED',
    target_slug: targetSlug,
    details: { plan: 'ENTERPRISE' },
    created_at: new Date().toISOString(),
  });

  const stats = getControlPlaneWriteTelemetry();
  assert.equal(stats.singleUserWrites, 1, 'Updating 1 user must execute exactly 1 O(1) write');
  assert.equal(stats.singleTenantWrites, 1, 'Updating 1 tenant must execute exactly 1 O(1) write');
  assert.equal(stats.auditWrites, 1, 'Recording 1 audit event must execute exactly 1 O(1) write');

  // Wipe RAM caches to simulate full process restart
  clearAllDurableStoreMemoryCaches();

  // O(1) cold read for updated user & tenant
  const hydratedUser = await getZbUserByEmail(targetEmail);
  assert.equal(hydratedUser?.name, 'Owner 7 Updated');

  const hydratedTenant = await getZbTenantBundleBySlug(targetSlug);
  assert.equal(hydratedTenant?.tenant.plan_code, 'ENTERPRISE');

  // Verify untouched tenant #12 is still intact
  const untouchedTenant = await getZbTenantBundleBySlug(`zb-o1-${runId}-12`);
  assert.equal(untouchedTenant?.tenant.plan_code, 'GROWTH');

  // Full cold enumeration reconstructs all 25+ records
  const all = await loadAllZbControlPlaneRecords();
  assert.ok(all && all.users.length >= 25 && all.bundles.length >= 25, 'Cold enumeration must recover all normalized records');
});
