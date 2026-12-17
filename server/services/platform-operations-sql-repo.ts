import type { PlatformOperationsState } from './platform-operations-engine.ts';

export interface PlatformOpsSqlClientLike {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
}

/**
 * Explicit opt-in SQL write-through gate. Defaults to FALSE (OFF) until
 * staging Migration 028 + restu_app RLS verification passes.
 */
export function isPlatformOpsSqlWriteThroughEnabled(): boolean {
  return process.env.RESTU_PLATFORM_OPS_SQL_WRITE_THROUGH === 'true';
}

export async function persistPlatformOperationsToSql(
  client: PlatformOpsSqlClientLike,
  state: PlatformOperationsState
): Promise<{ ok: boolean; writtenRows: number; skipped?: boolean; error?: string }> {
  if (!isPlatformOpsSqlWriteThroughEnabled()) {
    return { ok: true, writtenRows: 0, skipped: true };
  }

  let writtenRows = 0;
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.platform_bypass', 'platform_admin', true)`);

    for (const s of state.supportSessions) {
      await client.query(
        `INSERT INTO support_session (
          tenant_id, id, actor_email, mfa_verified_at, reason, ticket_ref,
          access_mode, write_approval_ref, ttl_minutes, started_at, expires_at,
          revoked_at, revoked_by, status, tenant_visible
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,TRUE)
        ON CONFLICT (tenant_id, id) DO UPDATE SET
          status = EXCLUDED.status,
          revoked_at = EXCLUDED.revoked_at,
          revoked_by = EXCLUDED.revoked_by`,
        [
          s.tenantId,
          s.id,
          s.actorEmail,
          s.mfaVerifiedAt,
          s.reason,
          s.ticketRef,
          s.accessMode,
          s.writeApprovalRef,
          s.ttlMinutes,
          s.startedAt,
          s.expiresAt,
          s.revokedAt,
          s.revokedBy,
          s.status,
        ]
      );
      writtenRows++;
    }

    for (const a of state.supportAudits) {
      await client.query(
        `INSERT INTO support_audit (
          tenant_id, id, session_id, actor_email, action_type, target_resource,
          was_mutating, outcome, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        ON CONFLICT (tenant_id, id) DO NOTHING`,
        [
          a.tenantId,
          a.id,
          a.sessionId,
          a.actorEmail,
          a.actionType,
          a.targetResource,
          a.wasMutating,
          a.outcome,
          a.createdAt,
        ]
      );
      writtenRows++;
    }

    for (const ring of state.rolloutRings) {
      await client.query(
        `INSERT INTO rollout_ring (
          platform_scope, id, ring_name, target_percent, max_error_rate_bps,
          max_crash_rate_bps, active_release_id, previous_stable_release_id, status, updated_at
        ) VALUES ('platform_global',$1,$2,$3,$4,$5,$6,$7,$8,NOW())
        ON CONFLICT (platform_scope, ring_name) DO UPDATE SET
          active_release_id = EXCLUDED.active_release_id,
          previous_stable_release_id = EXCLUDED.previous_stable_release_id,
          status = EXCLUDED.status,
          updated_at = NOW()`,
        [
          ring.id,
          ring.ringName,
          ring.targetPercent,
          ring.maxErrorRateBps,
          ring.maxCrashRateBps,
          ring.activeReleaseId,
          ring.previousStableReleaseId,
          ring.status,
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
