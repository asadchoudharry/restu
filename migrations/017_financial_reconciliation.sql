-- ============================================================================
-- Migration 017: Financial Reconciliation & Authoritative Provider Verification
-- Phase 6: Enforces DB-level Trial Balance integrity, clearing/aggregator
-- reconciliation persistence, and honest external provider verification proofs.
-- ============================================================================

CREATE TABLE IF NOT EXISTS financial_reconciliation_runs (
  run_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  period_start TIMESTAMPTZ,
  period_end TIMESTAMPTZ,
  trial_balance_debit_paisa BIGINT NOT NULL DEFAULT 0 CHECK (trial_balance_debit_paisa >= 0),
  trial_balance_credit_paisa BIGINT NOT NULL DEFAULT 0 CHECK (trial_balance_credit_paisa >= 0),
  trial_balance_balanced BOOLEAN NOT NULL,
  clearing_1020_expected_paisa BIGINT NOT NULL DEFAULT 0,
  clearing_1020_settled_paisa BIGINT NOT NULL DEFAULT 0,
  clearing_1020_variance_paisa BIGINT NOT NULL DEFAULT 0,
  aggregator_1205_expected_paisa BIGINT NOT NULL DEFAULT 0,
  aggregator_1205_settled_paisa BIGINT NOT NULL DEFAULT 0,
  aggregator_1205_variance_paisa BIGINT NOT NULL DEFAULT 0,
  fiscal_verified_count INTEGER NOT NULL DEFAULT 0 CHECK (fiscal_verified_count >= 0),
  fiscal_pending_count INTEGER NOT NULL DEFAULT 0 CHECK (fiscal_pending_count >= 0),
  fiscal_dead_letter_count INTEGER NOT NULL DEFAULT 0 CHECK (fiscal_dead_letter_count >= 0),
  status TEXT NOT NULL CHECK (status IN ('BALANCED', 'VARIANCE_DETECTED', 'UNBALANCED_LEDGER')),
  findings_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by TEXT NOT NULL DEFAULT 'SYSTEM',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_fin_recon_trial_balance CHECK (
    trial_balance_balanced = (trial_balance_debit_paisa = trial_balance_credit_paisa)
  )
);

CREATE INDEX IF NOT EXISTS idx_fin_recon_tenant_created
  ON financial_reconciliation_runs (tenant_id, created_at DESC);

ALTER TABLE financial_reconciliation_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE financial_reconciliation_runs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_fin_recon ON financial_reconciliation_runs;
CREATE POLICY tenant_isolation_fin_recon ON financial_reconciliation_runs
  USING (
    current_setting('app.current_tenant_id', true) = '__PLATFORM_ADMIN__'
    OR tenant_id = current_setting('app.current_tenant_id', true)
  )
  WITH CHECK (
    current_setting('app.current_tenant_id', true) = '__PLATFORM_ADMIN__'
    OR tenant_id = current_setting('app.current_tenant_id', true)
  );

CREATE TABLE IF NOT EXISTS provider_verification_evidence (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  provider_category TEXT NOT NULL CHECK (provider_category IN ('PAYMENT', 'FISCAL', 'AGGREGATOR', 'MESSAGING')),
  provider_code TEXT NOT NULL,
  environment TEXT NOT NULL CHECK (environment IN ('SANDBOX', 'PRODUCTION')),
  verification_status TEXT NOT NULL CHECK (
    verification_status IN ('CONFIG_MISSING', 'UNVERIFIED', 'VERIFIED_SANDBOX', 'VERIFIED_LIVE', 'FAILED')
  ),
  credential_fingerprint_sha256 TEXT,
  authoritative_receipt_ref TEXT,
  missing_fields_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  failure_reason TEXT,
  verified_by TEXT,
  verified_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_provider_verif_scope UNIQUE (tenant_id, provider_category, provider_code, environment),
  CONSTRAINT chk_verified_live_requires_receipt CHECK (
    verification_status <> 'VERIFIED_LIVE' OR (authoritative_receipt_ref IS NOT NULL AND length(trim(authoritative_receipt_ref)) > 0)
  )
);

CREATE INDEX IF NOT EXISTS idx_provider_verif_tenant
  ON provider_verification_evidence (tenant_id, provider_category, updated_at DESC);

ALTER TABLE provider_verification_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE provider_verification_evidence FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_provider_verif ON provider_verification_evidence;
CREATE POLICY tenant_isolation_provider_verif ON provider_verification_evidence
  USING (
    current_setting('app.current_tenant_id', true) = '__PLATFORM_ADMIN__'
    OR tenant_id = current_setting('app.current_tenant_id', true)
  )
  WITH CHECK (
    current_setting('app.current_tenant_id', true) = '__PLATFORM_ADMIN__'
    OR tenant_id = current_setting('app.current_tenant_id', true)
  );
