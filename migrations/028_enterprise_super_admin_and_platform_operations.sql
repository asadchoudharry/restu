-- ============================================================================
-- Migration 028: Enterprise Super Admin & Platform Operations
-- Phase 06 (06-enterprise-super-admin-and-platform-operations.md)
-- Additive, forward-only, idempotent, zero destructive operations.
-- Migrations 019-027 remain byte-identical.
-- ============================================================================

-- 1. Recurring revenue & cohort snapshots (excludes one-time, taxes, pass-through royalties)
CREATE TABLE IF NOT EXISTS revenue_snapshot (
  scope_tenant_id            TEXT NOT NULL DEFAULT 'platform_global',
  id                         TEXT NOT NULL,
  snapshot_month             TEXT NOT NULL,
  currency                   TEXT NOT NULL CHECK (currency IN ('PKR', 'SAR', 'AED', 'USD', 'GBP')),
  opening_mrr_minor          BIGINT NOT NULL DEFAULT 0 CHECK (opening_mrr_minor >= 0),
  new_mrr_minor              BIGINT NOT NULL DEFAULT 0 CHECK (new_mrr_minor >= 0),
  expansion_mrr_minor        BIGINT NOT NULL DEFAULT 0 CHECK (expansion_mrr_minor >= 0),
  contraction_mrr_minor      BIGINT NOT NULL DEFAULT 0 CHECK (contraction_mrr_minor >= 0),
  churn_mrr_minor            BIGINT NOT NULL DEFAULT 0 CHECK (churn_mrr_minor >= 0),
  closing_mrr_minor          BIGINT NOT NULL DEFAULT 0 CHECK (closing_mrr_minor >= 0),
  arr_minor                  BIGINT NOT NULL DEFAULT 0 CHECK (arr_minor >= 0),
  grr_bps                    INTEGER CHECK (grr_bps IS NULL OR grr_bps >= 0),
  nrr_bps                    INTEGER CHECK (nrr_bps IS NULL OR nrr_bps >= 0),
  fx_policy_note             TEXT,
  computed_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (scope_tenant_id, id),
  UNIQUE (scope_tenant_id, snapshot_month, currency)
);

-- 2. Explainable tenant health & churn signals
CREATE TABLE IF NOT EXISTS health_signal (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  score_0_100                INTEGER NOT NULL CHECK (score_0_100 >= 0 AND score_0_100 <= 100),
  risk_band                  TEXT NOT NULL CHECK (risk_band IN ('HEALTHY', 'WATCH', 'AT_RISK')),
  signals_json               JSONB NOT NULL DEFAULT '[]'::jsonb,
  computed_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_health_signal_risk
  ON health_signal (tenant_id, risk_band, computed_at DESC);

-- 3. Audited time-bound support impersonation sessions (MFA, TTL, read-only default, tenant-visible)
CREATE TABLE IF NOT EXISTS support_session (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  actor_email                TEXT NOT NULL,
  mfa_verified_at            TIMESTAMPTZ NOT NULL,
  reason                     TEXT NOT NULL,
  ticket_ref                 TEXT NOT NULL,
  access_mode                TEXT NOT NULL DEFAULT 'READ_ONLY' CHECK (access_mode IN ('READ_ONLY', 'APPROVED_WRITE')),
  write_approval_ref         TEXT,
  ttl_minutes                INTEGER NOT NULL CHECK (ttl_minutes >= 1 AND ttl_minutes <= 60),
  started_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at                 TIMESTAMPTZ NOT NULL,
  revoked_at                 TIMESTAMPTZ,
  revoked_by                 TEXT,
  status                     TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'EXPIRED', 'REVOKED')),
  tenant_visible             BOOLEAN NOT NULL DEFAULT TRUE CHECK (tenant_visible = TRUE),
  PRIMARY KEY (tenant_id, id),
  CHECK (access_mode = 'READ_ONLY' OR write_approval_ref IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_support_session_tenant_time
  ON support_session (tenant_id, started_at DESC);

-- 4. Append-only support session audit trail (tenant-visible)
CREATE TABLE IF NOT EXISTS support_audit (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  session_id                 TEXT NOT NULL,
  actor_email                TEXT NOT NULL,
  action_type                TEXT NOT NULL,
  target_resource            TEXT NOT NULL,
  was_mutating               BOOLEAN NOT NULL DEFAULT FALSE,
  outcome                    TEXT NOT NULL CHECK (outcome IN ('ALLOWED', 'BLOCKED_READ_ONLY', 'BLOCKED_EXPIRED', 'BLOCKED_REVOKED')),
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, session_id) REFERENCES support_session (tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_support_audit_session
  ON support_audit (tenant_id, session_id, created_at DESC);

-- 5. Signed POS fleet MDM device releases (remote wipe disabled by default)
CREATE TABLE IF NOT EXISTS device_release (
  platform_scope             TEXT NOT NULL DEFAULT 'platform_global',
  id                         TEXT NOT NULL,
  version_tag                TEXT NOT NULL,
  artifact_sha256            TEXT NOT NULL,
  signature_hex              TEXT NOT NULL,
  min_compatible_version     TEXT NOT NULL,
  remote_wipe_enabled        BOOLEAN NOT NULL DEFAULT FALSE CHECK (remote_wipe_enabled = FALSE),
  status                     TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'APPROVED', 'ROLLED_OUT', 'ROLLED_BACK')),
  approved_by                TEXT,
  approved_at                TIMESTAMPTZ,
  created_by                 TEXT NOT NULL,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (platform_scope, id),
  UNIQUE (platform_scope, version_tag)
);

-- 6. Fleet canary rollout rings with health gates
CREATE TABLE IF NOT EXISTS rollout_ring (
  platform_scope             TEXT NOT NULL DEFAULT 'platform_global',
  id                         TEXT NOT NULL,
  ring_name                  TEXT NOT NULL CHECK (ring_name IN ('CANARY', 'EARLY_ADOPTER', 'GENERAL')),
  target_percent             INTEGER NOT NULL CHECK (target_percent >= 1 AND target_percent <= 100),
  max_error_rate_bps         INTEGER NOT NULL DEFAULT 100 CHECK (max_error_rate_bps >= 0),
  max_crash_rate_bps         INTEGER NOT NULL DEFAULT 50 CHECK (max_crash_rate_bps >= 0),
  active_release_id          TEXT,
  previous_stable_release_id TEXT,
  status                     TEXT NOT NULL DEFAULT 'IDLE' CHECK (status IN ('IDLE', 'ROLLING_OUT', 'PAUSED', 'ROLLED_BACK', 'COMPLETED')),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (platform_scope, id),
  UNIQUE (platform_scope, ring_name)
);

-- 7. Append-only rollout & auto-rollback event ledger
CREATE TABLE IF NOT EXISTS rollout_event (
  platform_scope             TEXT NOT NULL DEFAULT 'platform_global',
  id                         TEXT NOT NULL,
  ring_id                    TEXT NOT NULL,
  release_id                 TEXT NOT NULL,
  event_type                 TEXT NOT NULL CHECK (event_type IN ('ROLLOUT_STARTED', 'HEALTH_PASS', 'HEALTH_FAIL_AUTO_ROLLBACK', 'PAUSED', 'MANUAL_ROLLBACK', 'COMPLETED')),
  observed_error_rate_bps    INTEGER NOT NULL DEFAULT 0,
  observed_crash_rate_bps    INTEGER NOT NULL DEFAULT 0,
  rollback_to_release_id     TEXT,
  actor_email                TEXT NOT NULL,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (platform_scope, id)
);

-- 8. Cross-tenant fiscal monitor (FBR / PRA / SRB / ZATCA / UAE_FTA)
CREATE TABLE IF NOT EXISTS fiscal_status_event (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  authority                  TEXT NOT NULL CHECK (authority IN ('FBR', 'PRA', 'SRB', 'ZATCA', 'UAE_FTA')),
  adapter_configured         BOOLEAN NOT NULL DEFAULT FALSE,
  status                     TEXT NOT NULL CHECK (status IN ('UNKNOWN', 'UNCONFIGURED', 'VERIFIED', 'DEGRADED', 'FAILED')),
  last_error                 TEXT,
  checked_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_fiscal_status_authority
  ON fiscal_status_event (tenant_id, authority, checked_at DESC);

-- 9. Reseller agreements (commission rules in basis points)
CREATE TABLE IF NOT EXISTS reseller_agreement (
  reseller_id                TEXT NOT NULL,
  id                         TEXT NOT NULL,
  reseller_name              TEXT NOT NULL,
  commission_bps             INTEGER NOT NULL CHECK (commission_bps >= 0 AND commission_bps <= 5000),
  currency                   TEXT NOT NULL CHECK (currency IN ('PKR', 'SAR', 'AED', 'USD', 'GBP')),
  status                     TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PAUSED', 'TERMINATED')),
  effective_from             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by                 TEXT NOT NULL,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (reseller_id, id)
);

-- 10. Strict reseller-to-tenant portfolio attribution
CREATE TABLE IF NOT EXISTS reseller_attribution (
  reseller_id                TEXT NOT NULL,
  tenant_id                  TEXT NOT NULL,
  agreement_id               TEXT NOT NULL,
  attributed_by              TEXT NOT NULL,
  attributed_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (reseller_id, tenant_id),
  FOREIGN KEY (reseller_id, agreement_id) REFERENCES reseller_agreement (reseller_id, id) ON DELETE RESTRICT
);

-- 11. Platform observability & CRM/support integration configs (validate-or-error)
CREATE TABLE IF NOT EXISTS integration_config (
  platform_scope             TEXT NOT NULL DEFAULT 'platform_global',
  provider_key               TEXT NOT NULL CHECK (provider_key IN ('CRM', 'SUPPORT_DESK', 'SENTRY', 'GRAFANA')),
  enabled                    BOOLEAN NOT NULL DEFAULT FALSE,
  endpoint_url               TEXT,
  credentials_configured     BOOLEAN NOT NULL DEFAULT FALSE,
  last_validation_status     TEXT NOT NULL DEFAULT 'UNCONFIGURED' CHECK (last_validation_status IN ('UNCONFIGURED', 'VALIDATED', 'FAILED')),
  last_error                 TEXT,
  updated_by                 TEXT NOT NULL,
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (platform_scope, provider_key)
);

-- ============================================================================
-- Append-only immutability triggers on support_audit and rollout_event
-- ============================================================================
CREATE OR REPLACE FUNCTION prevent_platform_ops_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only; UPDATE, DELETE, and TRUNCATE are prohibited.', TG_TABLE_NAME
    USING ERRCODE = '55000';
END;
$$;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['support_audit', 'rollout_event'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_no_update_delete ON %I;', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_%s_no_update_delete BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION prevent_platform_ops_audit_mutation();',
      tbl, tbl
    );
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_no_truncate ON %I;', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_%s_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION prevent_platform_ops_audit_mutation();',
      tbl, tbl
    );
  END LOOP;
END $$;

-- ============================================================================
-- Canonical FORCE ROW LEVEL SECURITY
-- Tenant-scoped tables: tenant_id match OR platform_admin bypass.
-- Platform-only tables: strictly platform_admin bypass ONLY (never visible to tenants).
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
  tenant_tables TEXT[] := ARRAY[
    'health_signal',
    'support_session',
    'support_audit',
    'fiscal_status_event'
  ];
  platform_only_tables TEXT[] := ARRAY[
    'revenue_snapshot',
    'device_release',
    'rollout_ring',
    'rollout_event',
    'reseller_agreement',
    'reseller_attribution',
    'integration_config'
  ];
BEGIN
  FOREACH tbl IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I;', tbl || '_tenant_isolation', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (tenant_id = current_setting(''app.current_tenant_id'', true) OR current_setting(''app.platform_bypass'', true) IN (''platform_admin'', ''on'')) WITH CHECK (tenant_id = current_setting(''app.current_tenant_id'', true) OR current_setting(''app.platform_bypass'', true) IN (''platform_admin'', ''on''));',
      tbl || '_tenant_isolation', tbl
    );
  END LOOP;

  FOREACH tbl IN ARRAY platform_only_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I;', tbl || '_platform_only', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (current_setting(''app.platform_bypass'', true) IN (''platform_admin'', ''on'')) WITH CHECK (current_setting(''app.platform_bypass'', true) IN (''platform_admin'', ''on''));',
      tbl || '_platform_only', tbl
    );
  END LOOP;
END $$;

-- ============================================================================
-- Guarded restu_app grants + REVOKE TRUNCATE, DELETE
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
  all_tables TEXT[] := ARRAY[
    'revenue_snapshot',
    'health_signal',
    'support_session',
    'support_audit',
    'device_release',
    'rollout_ring',
    'rollout_event',
    'fiscal_status_event',
    'reseller_agreement',
    'reseller_attribution',
    'integration_config'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restu_app') THEN
    FOREACH tbl IN ARRAY all_tables LOOP
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO restu_app;', tbl);
      EXECUTE format('REVOKE TRUNCATE, DELETE ON %I FROM restu_app;', tbl);
    END LOOP;
  END IF;
END $$;
