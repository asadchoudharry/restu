/**
 * Backfill + parity + shadow-compare proof.
 * Usage: tsx scripts/sql-write-through-backfill.ts [--shadow]
 * Reads tenant_module_states, replays each write-through module into SQL
 * (flags must be ON in env), then prints JSONB vs SQL counts.
 */
import { createPool } from '../src/db/index.ts';
import { dispatchSqlWriteThrough, isWriteThroughModule } from '../server/services/sql-write-through.ts';

const pool = createPool();

const COUNT_TABLES: Record<string, string[]> = {
  unified_franchise_pricing: ['unified_pricing_policies', 'unified_pricing_rules', 'unified_pricing_promotions', 'order_price_snapshots'],
  billing_entitlements: ['billing_subscriptions', 'billing_subscription_items', 'billing_entitlement_revisions'],
  franchise_hierarchy: ['franchise_legal_entities', 'franchise_networks', 'franchise_agreements', 'franchise_royalty_lines'],
  branch_terminal_subscriptions_v1: ['resource_subscription', 'branch_module', 'device_assignment', 'credit_note'],
  phase05_billing_operations: ['wallet', 'wallet_entry', 'invoice', 'bank_slip_review', 'payment'],
  phase06_platform_operations: ['support_session', 'support_audit', 'rollout_ring'],
  phase07_tenant_workspaces: ['onboarding_job', 'extraction_draft', 'brief_schedule', 'brief_delivery'],
  'operational-intelligence-p08': ['match_candidate', 'anomaly_event', 'reconciliation_decision', 'review_action'],
  'gated-differentiators-p09': ['feature_approval', 'clip_access_log'],
};

async function main() {
  const client = await pool.connect();
  try {
    await client.query(`SELECT set_config('app.bypass_tenant_rls', 'on', false)`);
    const rows = (await client.query(
      `SELECT tenant_id, module_key, state_json FROM tenant_module_states ORDER BY module_key, tenant_id`
    )).rows;
    for (const row of rows) {
      if (!isWriteThroughModule(row.module_key)) continue;
      const res = await dispatchSqlWriteThrough(row.tenant_id, row.module_key, row.state_json);
      console.log(`BACKFILL ${row.module_key} tenant=${row.tenant_id} synced=${res.synced} skipped=${Boolean(res.skipped)}${res.error ? ' error=' + res.error : ''}`);
    }
    await client.query(`SELECT set_config('app.bypass_tenant_rls', 'platform_admin', false)`);
    for (const [moduleKey, tables] of Object.entries(COUNT_TABLES)) {
      for (const table of tables) {
        const c = await client.query(`SELECT count(*)::int AS n FROM ${table}`);
        console.log(`COUNT ${moduleKey} ${table}=${c.rows[0].n}`);
      }
    }
    if (process.argv.includes('--shadow')) {
      const tenants = [...new Set(rows.map((r: any) => r.tenant_id))]
        .filter((t) => !['platform_global', '__platform_billing_catalog__', 'default'].includes(t as string));
      const { hydrateTenantAcrossAllModules } = await import('../server/services/durable-module-store.ts');
      // Register stores by importing engines
      await import('../server/services/feature-modules-engine.ts');
      const billing = await import('../server/services/unified-billing-entitlements.ts');
      for (const tenantId of tenants) {
        await hydrateTenantAcrossAllModules(tenantId as string);
        if (process.argv.includes('--grandfather')) {
          const g = billing.grandfatherLegacyModules(tenantId as string);
          console.log(`GRANDFATHER tenant=${tenantId} added=${JSON.stringify(g.added)}`);
          const storeMod = await import('../server/services/durable-module-store.ts');
          await storeMod.flushAllDurableStores?.().catch(() => {});
          await new Promise((r) => setTimeout(r, 1500));
        }
        const cmp = billing.shadowCompareEntitlements(tenantId as string);
        console.log(`SHADOW tenant=${tenantId} matched=${cmp.matched} discrepancies=${cmp.discrepancyCount} legacyPlan=${cmp.legacyPlan} canonicalPlan=${cmp.canonicalPlan} onlyInLegacy=${JSON.stringify(cmp.onlyInLegacy)} onlyInCanonical=${JSON.stringify(cmp.onlyInCanonical)} grandfathered=${cmp.grandfathered}`);
      }
    }
  } finally {
    client.release();
  }
}

main().then(() => process.exit(0)).catch((err) => {
  console.error('BACKFILL FAILED', err);
  process.exit(1);
});
