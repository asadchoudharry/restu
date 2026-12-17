/**
 * Phase 08 — Operational Intelligence SQL Write-Through Repository
 *
 * Safe shadow mode by default: RESTU_OPS_INTEL_SQL_WRITE_THROUGH defaults to FALSE.
 * Never activates unsafely on DATABASE_URL alone; uses canonical tenant-scoped
 * transaction helper with app.current_tenant_id RLS enforcement.
 */

import { isSqlConfigured, withTenantTransaction } from '../../src/db/index.ts';

export function isOpsIntelSqlWriteThroughEnabled(): boolean {
  return (
    process.env.RESTU_OPS_INTEL_SQL_WRITE_THROUGH === 'true' &&
    isSqlConfigured()
  );
}

export interface SqlMetricSnapshotRow {
  tenantId: string;
  id: string;
  branchId: string;
  metricKey: 'PRIME_COST' | 'MENU_ENGINEERING' | 'BRANCH_EXCEPTION' | 'RECONCILIATION_SUMMARY';
  localBusinessDate: string;
  periodStart: string;
  periodEnd: string;
  currency: string;
  netSalesMinor: number;
  cogsMinor: number | null;
  labourMinor: number | null;
  primeCostBps: number | null;
  dataStatus: 'COMPLETE' | 'PARTIAL' | 'UNKNOWN' | 'EMPTY' | 'STALE';
  sourceCoverage: Record<string, unknown>;
  payload: Record<string, unknown>;
  freshnessSeconds: number;
  isStale: boolean;
}

export async function persistMetricSnapshotSql(row: SqlMetricSnapshotRow): Promise<boolean> {
  if (!isOpsIntelSqlWriteThroughEnabled()) return false;
  await withTenantTransaction(row.tenantId, async (client) => {
    await client.query(
      `INSERT INTO metric_snapshot (
         tenant_id, id, branch_id, metric_key, local_business_date,
         period_start, period_end, currency, net_sales_minor, cogs_minor,
         labour_minor, prime_cost_bps, data_status, source_coverage_json,
         payload_json, freshness_seconds, is_stale
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,$16,$17)
       ON CONFLICT (tenant_id, id) DO UPDATE SET
         net_sales_minor = EXCLUDED.net_sales_minor,
         cogs_minor = EXCLUDED.cogs_minor,
         labour_minor = EXCLUDED.labour_minor,
         prime_cost_bps = EXCLUDED.prime_cost_bps,
         data_status = EXCLUDED.data_status,
         source_coverage_json = EXCLUDED.source_coverage_json,
         payload_json = EXCLUDED.payload_json,
         freshness_seconds = EXCLUDED.freshness_seconds,
         is_stale = EXCLUDED.is_stale,
         computed_at = NOW()`,
      [
        row.tenantId,
        row.id,
        row.branchId,
        row.metricKey,
        row.localBusinessDate,
        row.periodStart,
        row.periodEnd,
        row.currency,
        row.netSalesMinor,
        row.cogsMinor,
        row.labourMinor,
        row.primeCostBps,
        row.dataStatus,
        JSON.stringify(row.sourceCoverage),
        JSON.stringify(row.payload),
        row.freshnessSeconds,
        row.isStale,
      ]
    );
  });
  return true;
}

export async function persistReconciliationDecisionSql(params: {
  tenantId: string;
  id: string;
  branchId: string;
  candidateId: string | null;
  itemId: string | null;
  decision: string;
  reason: string;
  varianceMinor: number;
  actorId: string;
}): Promise<boolean> {
  if (!isOpsIntelSqlWriteThroughEnabled()) return false;
  await withTenantTransaction(params.tenantId, async (client) => {
    await client.query(
      `INSERT INTO reconciliation_decision (
         tenant_id, id, branch_id, candidate_id, item_id,
         decision, reason, variance_minor, actor_id
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (tenant_id, id) DO NOTHING`,
      [
        params.tenantId,
        params.id,
        params.branchId,
        params.candidateId,
        params.itemId,
        params.decision,
        params.reason,
        params.varianceMinor,
        params.actorId,
      ]
    );
  });
  return true;
}

export async function persistAnomalyReviewActionSql(params: {
  tenantId: string;
  id: string;
  anomalyEventId: string;
  action: string;
  reviewerId: string;
  notes: string;
}): Promise<boolean> {
  if (!isOpsIntelSqlWriteThroughEnabled()) return false;
  await withTenantTransaction(params.tenantId, async (client) => {
    await client.query(
      `INSERT INTO review_action (
         tenant_id, id, anomaly_event_id, action, reviewer_id, notes
       ) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (tenant_id, id) DO NOTHING`,
      [
        params.tenantId,
        params.id,
        params.anomalyEventId,
        params.action,
        params.reviewerId,
        params.notes,
      ]
    );
  });
  return true;
}
