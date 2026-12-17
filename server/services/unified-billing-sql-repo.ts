import type { PoolClient } from 'pg';
import type {
  TenantBillingEntitlementState,
  EntitlementRevisionRecord,
} from './unified-billing-entitlements.ts';

/**
 * Explicit opt-in gate for normalized PostgreSQL write-through of billing & entitlements.
 * Default is FALSE so DurableTenantStore JSONB remains the single authoritative writer
 * until Migration 024 is verified on staging PG 16.15 and Owner approves cutover.
 */
export function isBillingSqlWriteThroughEnabled(): boolean {
  return process.env.RESTU_BILLING_SQL_WRITE_THROUGH === 'true';
}

export interface BillingSqlClientLike {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

/**
 * Persists a tenant's canonical subscription + active items + latest revision atomically
 * inside a single RLS-scoped PostgreSQL transaction (`BEGIN -> set_config -> UPSERT -> COMMIT`).
 * Rolls back completely on any error.
 */
export async function persistTenantBillingToSql(
  client: BillingSqlClientLike | PoolClient,
  tenantId: string,
  state: TenantBillingEntitlementState
): Promise<{ persisted: boolean; revisionNumber: number }> {
  const sub = state.subscription;
  const latestRev: EntitlementRevisionRecord | undefined = state.revisions[0];

  await client.query('BEGIN');
  try {
    await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenantId]);

    await client.query(
      `INSERT INTO billing_subscriptions (
        tenant_id, id, plan_id, plan_version_id, status, currency,
        monthly_snapshot_paisa, included_branches_snapshot,
        extra_branch_paisa_snapshot, franchise_outlet_paisa_snapshot, franchise_hq_paisa_snapshot,
        grandfathered, grandfather_reason, trial_starts_at, trial_ends_at,
        current_period_start, current_period_end, revision, idempotency_key, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6,
        $7, $8,
        $9, $10, $11,
        $12, $13, $14, $15,
        $16, $17, $18, $19, NOW()
      )
      ON CONFLICT (tenant_id, id) DO UPDATE SET
        plan_id = EXCLUDED.plan_id,
        plan_version_id = EXCLUDED.plan_version_id,
        status = EXCLUDED.status,
        monthly_snapshot_paisa = EXCLUDED.monthly_snapshot_paisa,
        included_branches_snapshot = EXCLUDED.included_branches_snapshot,
        extra_branch_paisa_snapshot = EXCLUDED.extra_branch_paisa_snapshot,
        franchise_outlet_paisa_snapshot = EXCLUDED.franchise_outlet_paisa_snapshot,
        franchise_hq_paisa_snapshot = EXCLUDED.franchise_hq_paisa_snapshot,
        grandfathered = EXCLUDED.grandfathered,
        grandfather_reason = EXCLUDED.grandfather_reason,
        trial_ends_at = EXCLUDED.trial_ends_at,
        current_period_end = EXCLUDED.current_period_end,
        revision = EXCLUDED.revision,
        updated_at = NOW()`,
      [
        tenantId,
        sub.id,
        sub.planId,
        sub.planVersionId,
        sub.status,
        sub.currency,
        sub.monthlySnapshotPaisa,
        sub.includedBranchesSnapshot,
        sub.extraBranchPaisaSnapshot,
        sub.franchiseOutletPaisaSnapshot,
        sub.franchiseHqPaisaSnapshot,
        sub.grandfathered,
        sub.grandfatherReason ?? null,
        sub.trialStartsAt,
        sub.trialEndsAt,
        sub.currentPeriodStart,
        sub.currentPeriodEnd,
        sub.revision,
        sub.idempotencyKey ?? null,
      ]
    );

    for (const item of state.items) {
      await client.query(
        `INSERT INTO billing_subscription_items (
          tenant_id, id, subscription_id, item_type, module_code, addon_version_id,
          quantity, unit_paisa_snapshot, status, consent_actor_id, consent_recorded_at,
          idempotency_key, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW())
        ON CONFLICT (tenant_id, id) DO UPDATE SET
          quantity = EXCLUDED.quantity,
          status = EXCLUDED.status,
          updated_at = NOW()`,
        [
          tenantId,
          item.id,
          item.subscriptionId,
          item.itemType,
          item.moduleCode ?? null,
          item.addonVersionId ?? null,
          item.quantity,
          item.unitPaisaSnapshot,
          item.status,
          item.consentActorId,
          item.consentRecordedAt,
          item.idempotencyKey ?? null,
        ]
      );
    }

    if (latestRev) {
      await client.query(
        `INSERT INTO billing_entitlement_revisions (
          tenant_id, revision_number, subscription_id, snapshot_json,
          checksum_sha256, reason, actor_id, actor_role
        ) VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8)
        ON CONFLICT (tenant_id, revision_number) DO NOTHING`,
        [
          tenantId,
          latestRev.revisionNumber,
          latestRev.subscriptionId,
          JSON.stringify({
            enabledModuleCodes: latestRev.enabledModuleCodes,
            enabledFeatureIds: latestRev.enabledFeatureIds,
            totalMonthlyPaisa: latestRev.totalMonthlyPaisa,
          }),
          latestRev.checksumSha256,
          latestRev.reason,
          latestRev.actorId,
          latestRev.actorRole,
        ]
      );
    }

    await client.query('COMMIT');
    return { persisted: true, revisionNumber: latestRev?.revisionNumber ?? sub.revision };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
}

export function compareBillingJsonbVsSqlParity(
  jsonbState: TenantBillingEntitlementState,
  sqlSnapshot: {
    subscriptionId: string;
    planId: string;
    planVersionId: string;
    monthlySnapshotPaisa: number;
    revision: number;
    activeItemsCount: number;
  }
): { matched: boolean; diffs: string[] } {
  const diffs: string[] = [];
  const sub = jsonbState.subscription;
  if (sub.id !== sqlSnapshot.subscriptionId) diffs.push(`subscriptionId: ${sub.id} != ${sqlSnapshot.subscriptionId}`);
  if (sub.planId !== sqlSnapshot.planId) diffs.push(`planId: ${sub.planId} != ${sqlSnapshot.planId}`);
  if (sub.planVersionId !== sqlSnapshot.planVersionId) diffs.push(`planVersionId: ${sub.planVersionId} != ${sqlSnapshot.planVersionId}`);
  if (sub.monthlySnapshotPaisa !== sqlSnapshot.monthlySnapshotPaisa) {
    diffs.push(`monthlySnapshotPaisa: ${sub.monthlySnapshotPaisa} != ${sqlSnapshot.monthlySnapshotPaisa}`);
  }
  if (sub.revision !== sqlSnapshot.revision) diffs.push(`revision: ${sub.revision} != ${sqlSnapshot.revision}`);
  const activeJsonbItems = jsonbState.items.filter((i) => i.status === 'ACTIVE').length;
  if (activeJsonbItems !== sqlSnapshot.activeItemsCount) {
    diffs.push(`activeItemsCount: ${activeJsonbItems} != ${sqlSnapshot.activeItemsCount}`);
  }
  return { matched: diffs.length === 0, diffs };
}
