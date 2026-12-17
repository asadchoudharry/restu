import type { TenantWorkspacesState } from './tenant-workspaces-onboarding-engine.ts';

export interface WorkspacesSqlClientLike {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
}

/**
 * Explicit opt-in SQL write-through gate. Defaults to FALSE (OFF) until
 * staging Migration 029 + restu_app RLS verification passes.
 */
export function isWorkspacesSqlWriteThroughEnabled(): boolean {
  return process.env.RESTU_WORKSPACES_SQL_WRITE_THROUGH === 'true';
}

export async function persistTenantWorkspacesToSql(
  client: WorkspacesSqlClientLike,
  tenantId: string,
  state: TenantWorkspacesState
): Promise<{ ok: boolean; writtenRows: number; skipped?: boolean; error?: string }> {
  if (!isWorkspacesSqlWriteThroughEnabled()) {
    return { ok: true, writtenRows: 0, skipped: true };
  }

  let writtenRows = 0;
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantId]);

    for (const job of state.onboardingJobs) {
      await client.query(
        `INSERT INTO onboarding_job (
          tenant_id, id, restaurant_name, branch_name, tables_count,
          staff_pin_required, default_pin_created, status, created_by, created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,FALSE,FALSE,$6,$7,$8,NOW())
        ON CONFLICT (tenant_id, id) DO UPDATE SET
          status = EXCLUDED.status,
          updated_at = NOW()`,
        [tenantId, job.id, job.restaurantName, job.branchName, job.tablesCount, job.status, job.createdBy, job.createdAt]
      );
      writtenRows++;
    }

    for (const draft of state.extractionDrafts) {
      await client.query(
        `INSERT INTO extraction_draft (
          tenant_id, id, onboarding_job_id, upload_sha256, source_type, currency,
          items_json, min_confidence_bps, requires_manual_review, human_confirmed,
          confirmed_by, confirmed_at, published_at, status, created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12,$13,$14,$15,NOW())
        ON CONFLICT (tenant_id, id) DO UPDATE SET
          items_json = EXCLUDED.items_json,
          human_confirmed = EXCLUDED.human_confirmed,
          confirmed_by = EXCLUDED.confirmed_by,
          confirmed_at = EXCLUDED.confirmed_at,
          published_at = EXCLUDED.published_at,
          status = EXCLUDED.status,
          updated_at = NOW()`,
        [
          tenantId,
          draft.id,
          draft.onboardingJobId,
          draft.uploadSha256,
          draft.sourceType,
          draft.currency,
          JSON.stringify(draft.items),
          draft.minConfidenceBps,
          draft.requiresManualReview,
          draft.humanConfirmed,
          draft.confirmedBy,
          draft.confirmedAt,
          draft.publishedAt,
          draft.status,
          draft.createdAt,
        ]
      );
      writtenRows++;
    }

    for (const del of state.briefDeliveries) {
      await client.query(
        `INSERT INTO brief_delivery (
          tenant_id, id, schedule_id, local_business_date, recipient_phone_e164,
          provider, status, external_ref, error_code, error_message, created_at
        ) VALUES ($1,$2,$3,$4,$5,'SENDQON',$6,$7,$8,$9,$10)
        ON CONFLICT (tenant_id, schedule_id, local_business_date) DO NOTHING`,
        [
          tenantId,
          del.id,
          del.scheduleId,
          del.localBusinessDate,
          del.recipientPhoneE164,
          del.status,
          del.externalRef,
          del.errorCode,
          del.errorMessage,
          del.createdAt,
        ]
      );
      writtenRows++;
    }

    await client.query('COMMIT');
    return { ok: true, writtenRows };
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore secondary rollback error
    }
    return { ok: false, writtenRows: 0, error: err instanceof Error ? err.message : String(err) };
  }
}
