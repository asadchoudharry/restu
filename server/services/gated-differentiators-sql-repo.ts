/**
 * Phase 09 — Gated Competitive Differentiators SQL Write-Through Repository
 *
 * Safe shadow mode by default: RESTU_GATED_DIFF_SQL_WRITE_THROUGH defaults to FALSE.
 * Uses canonical withTenantTransaction() for RLS enforcement.
 */

import { isSqlConfigured, withTenantTransaction } from '../../src/db/index.ts';

export function isGatedDiffSqlWriteThroughEnabled(): boolean {
  return (
    process.env.RESTU_GATED_DIFF_SQL_WRITE_THROUGH === 'true' &&
    isSqlConfigured()
  );
}

export async function persistFeatureApprovalSql(params: {
  tenantId: string;
  featureKey: string;
  enabled: boolean;
  legalApproved: boolean;
  providerValidated: boolean;
  privacyNoticeApproved: boolean;
  jurisdiction: string | null;
  approvedBy: string | null;
}): Promise<boolean> {
  if (!isGatedDiffSqlWriteThroughEnabled()) return false;
  await withTenantTransaction(params.tenantId, async (client) => {
    await client.query(
      `INSERT INTO feature_approval (
         tenant_id, feature_key, enabled, legal_approved,
         provider_validated, privacy_notice_approved, jurisdiction, approved_by, approved_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8, CASE WHEN $3 THEN NOW() ELSE NULL END)
       ON CONFLICT (tenant_id, feature_key) DO UPDATE SET
         enabled = EXCLUDED.enabled,
         legal_approved = EXCLUDED.legal_approved,
         provider_validated = EXCLUDED.provider_validated,
         privacy_notice_approved = EXCLUDED.privacy_notice_approved,
         jurisdiction = EXCLUDED.jurisdiction,
         approved_by = EXCLUDED.approved_by,
         updated_at = NOW()`,
      [
        params.tenantId,
        params.featureKey,
        params.enabled,
        params.legalApproved,
        params.providerValidated,
        params.privacyNoticeApproved,
        params.jurisdiction,
        params.approvedBy,
      ]
    );
  });
  return true;
}

export async function persistClipAccessLogSql(params: {
  tenantId: string;
  id: string;
  branchId: string;
  cameraId: string;
  lawfulPurpose: string;
  retentionExpiresAt: string;
  providerName: string;
  actorId: string;
  status: string;
}): Promise<boolean> {
  if (!isGatedDiffSqlWriteThroughEnabled()) return false;
  await withTenantTransaction(params.tenantId, async (client) => {
    await client.query(
      `INSERT INTO clip_access_log (
         tenant_id, id, branch_id, camera_id, lawful_purpose,
         privacy_notice_verified, biometric_disabled, retention_expires_at,
         provider_name, actor_id, status
       ) VALUES ($1,$2,$3,$4,$5,TRUE,TRUE,$6,$7,$8,$9)
       ON CONFLICT (tenant_id, id) DO NOTHING`,
      [
        params.tenantId,
        params.id,
        params.branchId,
        params.cameraId,
        params.lawfulPurpose,
        params.retentionExpiresAt,
        params.providerName,
        params.actorId,
        params.status,
      ]
    );
  });
  return true;
}
