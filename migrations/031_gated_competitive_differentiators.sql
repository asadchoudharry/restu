-- ============================================================================
-- Migration 031: Gated Competitive Differentiators (Default OFF / Inert)
-- Phase 09 (09-gated-competitive-differentiators.md)
-- Additive, forward-only, idempotent, zero destructive operations.
-- Migrations 019-030 remain byte-identical.
-- ============================================================================

-- 1. Independent per-capability legal/privacy/provider activation gates (ALL default OFF)
CREATE TABLE IF NOT EXISTS feature_approval (
  tenant_id                  TEXT NOT NULL,
  feature_key                TEXT NOT NULL CHECK (feature_key IN (
    'COGS_BENCHMARK',
    'POOLED_BUYING',
    'VOICE_COPILOT',
    'CCTV_CLIPPER',
    'SHARIAH_BNPL',
    'SPLIT_SETTLEMENT',
    'KDS_DYNAMIC_MENU',
    'SURPLUS_BAGS',
    'STAFF_BOUNTIES'
  )),
  enabled                    BOOLEAN NOT NULL DEFAULT FALSE,
  legal_approved             BOOLEAN NOT NULL DEFAULT FALSE,
  provider_validated         BOOLEAN NOT NULL DEFAULT FALSE,
  privacy_notice_approved    BOOLEAN NOT NULL DEFAULT FALSE,
  jurisdiction               TEXT,
  approved_by                TEXT,
  approved_at                TIMESTAMPTZ,
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, feature_key),
  CHECK (enabled = FALSE OR legal_approved = TRUE)
);

-- 2. Explicit versioned consent records (opt-in / instant revocation)
CREATE TABLE IF NOT EXISTS consent_version (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  feature_key                TEXT NOT NULL,
  version                    TEXT NOT NULL,
  status                     TEXT NOT NULL CHECK (status IN ('OPTED_IN', 'REVOKED')),
  retention_days             INTEGER CHECK (retention_days IS NULL OR retention_days > 0),
  consented_by               TEXT NOT NULL,
  consented_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_by                 TEXT,
  revoked_at                 TIMESTAMPTZ,
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_consent_version_feature
  ON consent_version (tenant_id, feature_key, status, consented_at DESC);

-- 3. Anonymised city COGS benchmark cohorts (k-anonymity >= 5; small cohorts suppressed)
CREATE TABLE IF NOT EXISTS benchmark_cohort (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  city                       TEXT NOT NULL,
  category                   TEXT NOT NULL,
  local_business_date        DATE NOT NULL,
  participant_count          INTEGER NOT NULL DEFAULT 0 CHECK (participant_count >= 0),
  min_cohort_size            INTEGER NOT NULL DEFAULT 5 CHECK (min_cohort_size >= 5),
  suppressed                 BOOLEAN NOT NULL DEFAULT TRUE,
  median_cogs_bps            INTEGER CHECK (median_cogs_bps IS NULL OR median_cogs_bps >= 0),
  p25_cogs_bps               INTEGER CHECK (p25_cogs_bps IS NULL OR p25_cogs_bps >= 0),
  p75_cogs_bps               INTEGER CHECK (p75_cogs_bps IS NULL OR p75_cogs_bps >= 0),
  computed_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  CHECK (suppressed = TRUE OR participant_count >= min_cohort_size)
);

-- 4. Pooled buying campaigns (approved suppliers only, zero competitor price coordination)
CREATE TABLE IF NOT EXISTS buying_campaign (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  supplier_id                TEXT NOT NULL,
  supplier_name              TEXT NOT NULL,
  supplier_approved          BOOLEAN NOT NULL DEFAULT FALSE CHECK (supplier_approved = TRUE),
  item_category              TEXT NOT NULL,
  committed_qty              INTEGER NOT NULL CHECK (committed_qty > 0),
  no_price_coordination_ack  BOOLEAN NOT NULL DEFAULT TRUE CHECK (no_price_coordination_ack = TRUE),
  status                     TEXT NOT NULL DEFAULT 'INTEREST_RECORDED' CHECK (status IN ('INTEREST_RECORDED', 'CONFIRMED', 'WITHDRAWN', 'CLOSED')),
  created_by                 TEXT NOT NULL,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

-- 5. Urdu / Arabic voice-note copilot jobs (transcript review + write confirmation mandatory)
CREATE TABLE IF NOT EXISTS voice_job (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  branch_id                  TEXT NOT NULL,
  language_code              TEXT NOT NULL CHECK (language_code IN ('ur', 'ar', 'en')),
  provider_name              TEXT NOT NULL,
  transcript_text            TEXT,
  intent_action              TEXT,
  is_write_action            BOOLEAN NOT NULL DEFAULT FALSE,
  transcript_reviewed        BOOLEAN NOT NULL DEFAULT FALSE,
  write_confirmed            BOOLEAN NOT NULL DEFAULT FALSE,
  status                     TEXT NOT NULL DEFAULT 'UNCONFIGURED' CHECK (status IN (
    'UNCONFIGURED',
    'TRANSCRIBED',
    'AWAITING_CONFIRMATION',
    'EXECUTED',
    'REJECTED',
    'FAILED'
  )),
  actor_id                   TEXT NOT NULL,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  CHECK (status <> 'EXECUTED' OR is_write_action = FALSE OR (transcript_reviewed = TRUE AND write_confirmed = TRUE))
);

-- 6. Append-only CCTV micro-clipper access audit log (lawful purpose, notice, retention, NO biometrics)
CREATE TABLE IF NOT EXISTS clip_access_log (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  branch_id                  TEXT NOT NULL,
  camera_id                  TEXT NOT NULL,
  lawful_purpose             TEXT NOT NULL,
  privacy_notice_verified    BOOLEAN NOT NULL CHECK (privacy_notice_verified = TRUE),
  biometric_disabled         BOOLEAN NOT NULL DEFAULT TRUE CHECK (biometric_disabled = TRUE),
  retention_expires_at       TIMESTAMPTZ NOT NULL,
  provider_name              TEXT NOT NULL,
  actor_id                   TEXT NOT NULL,
  status                     TEXT NOT NULL CHECK (status IN ('UNCONFIGURED', 'GRANTED', 'EXPIRED', 'DENIED')),
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_clip_access_log_branch
  ON clip_access_log (tenant_id, branch_id, created_at DESC);

-- 7. Shariah supplier BNPL referrals (licensed partner & Shariah board approval only)
CREATE TABLE IF NOT EXISTS financing_referral (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  partner_name               TEXT NOT NULL,
  partner_license_no         TEXT,
  shariah_certificate_ref    TEXT,
  partner_licensed           BOOLEAN NOT NULL DEFAULT FALSE,
  requested_amount_minor     BIGINT NOT NULL CHECK (requested_amount_minor > 0),
  currency                   TEXT NOT NULL CHECK (currency IN ('PKR', 'SAR', 'AED', 'USD', 'GBP')),
  status                     TEXT NOT NULL DEFAULT 'PARTNER_UNCONFIGURED' CHECK (status IN (
    'PARTNER_UNCONFIGURED',
    'REFERRED',
    'PARTNER_APPROVED',
    'PARTNER_REJECTED',
    'WITHDRAWN'
  )),
  actor_id                   TEXT NOT NULL,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  CHECK (status NOT IN ('REFERRED', 'PARTNER_APPROVED') OR partner_licensed = TRUE)
);

-- 8. Multi-party split settlement instructions (licensed partner, zero-sum conservation, no custody)
CREATE TABLE IF NOT EXISTS settlement_instruction (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  order_id                   TEXT NOT NULL,
  partner_name               TEXT NOT NULL,
  partner_licensed           BOOLEAN NOT NULL DEFAULT FALSE,
  currency                   TEXT NOT NULL CHECK (currency IN ('PKR', 'SAR', 'AED', 'USD', 'GBP')),
  total_minor                BIGINT NOT NULL CHECK (total_minor > 0),
  legs_json                  JSONB NOT NULL DEFAULT '[]'::jsonb,
  legs_sum_minor             BIGINT NOT NULL CHECK (legs_sum_minor = total_minor),
  custody_held               BOOLEAN NOT NULL DEFAULT FALSE CHECK (custody_held = FALSE),
  status                     TEXT NOT NULL DEFAULT 'PARTNER_UNCONFIGURED' CHECK (status IN (
    'PARTNER_UNCONFIGURED',
    'PREVIEW',
    'SUBMITTED',
    'SETTLED',
    'FAILED'
  )),
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

-- 9. KDS load-aware dynamic menu policy (never reprices accepted orders; manager approval required)
CREATE TABLE IF NOT EXISTS kds_policy (
  tenant_id                  TEXT NOT NULL,
  branch_id                  TEXT NOT NULL,
  enabled                    BOOLEAN NOT NULL DEFAULT FALSE,
  kitchen_load_threshold_pct INTEGER NOT NULL DEFAULT 80 CHECK (kitchen_load_threshold_pct BETWEEN 1 AND 100),
  never_reprice_accepted     BOOLEAN NOT NULL DEFAULT TRUE CHECK (never_reprice_accepted = TRUE),
  requires_manager_approval  BOOLEAN NOT NULL DEFAULT TRUE CHECK (requires_manager_approval = TRUE),
  updated_by                 TEXT NOT NULL,
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, branch_id)
);

-- 10. Surplus bags offers (food safety checked, allergen disclosure, optimistic stock lock & expiry)
CREATE TABLE IF NOT EXISTS surplus_offer (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  branch_id                  TEXT NOT NULL,
  title                      TEXT NOT NULL,
  allergens_json             JSONB NOT NULL,
  food_safety_checked        BOOLEAN NOT NULL DEFAULT FALSE CHECK (food_safety_checked = TRUE),
  currency                   TEXT NOT NULL CHECK (currency IN ('PKR', 'SAR', 'AED', 'USD', 'GBP')),
  original_price_minor       BIGINT NOT NULL CHECK (original_price_minor > 0),
  surplus_price_minor        BIGINT NOT NULL CHECK (surplus_price_minor > 0 AND surplus_price_minor <= original_price_minor),
  quantity_total             INTEGER NOT NULL CHECK (quantity_total > 0),
  quantity_reserved          INTEGER NOT NULL DEFAULT 0 CHECK (quantity_reserved >= 0 AND quantity_reserved <= quantity_total),
  expires_at                 TIMESTAMPTZ NOT NULL,
  version                    INTEGER NOT NULL DEFAULT 1,
  status                     TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SOLD_OUT', 'EXPIRED', 'WITHDRAWN')),
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

-- 11. Staff micro-bounty rules (transparent eligibility, payroll/legal review, no punitive surveillance)
CREATE TABLE IF NOT EXISTS bounty_rule (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  title                      TEXT NOT NULL,
  eligibility_criteria       TEXT NOT NULL,
  reward_minor               BIGINT NOT NULL CHECK (reward_minor > 0),
  currency                   TEXT NOT NULL CHECK (currency IN ('PKR', 'SAR', 'AED', 'USD', 'GBP')),
  payroll_legal_reviewed     BOOLEAN NOT NULL DEFAULT FALSE,
  no_punitive_surveillance   BOOLEAN NOT NULL DEFAULT TRUE CHECK (no_punitive_surveillance = TRUE),
  active                     BOOLEAN NOT NULL DEFAULT FALSE,
  created_by                 TEXT NOT NULL,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  CHECK (active = FALSE OR payroll_legal_reviewed = TRUE)
);

-- 12. Append-only staff micro-bounty award records
CREATE TABLE IF NOT EXISTS bounty_award (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  rule_id                    TEXT NOT NULL,
  staff_id                   TEXT NOT NULL,
  reward_minor               BIGINT NOT NULL CHECK (reward_minor > 0),
  currency                   TEXT NOT NULL CHECK (currency IN ('PKR', 'SAR', 'AED', 'USD', 'GBP')),
  status                     TEXT NOT NULL DEFAULT 'PENDING_APPROVAL' CHECK (status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'PAID')),
  approved_by                TEXT,
  notes                      TEXT NOT NULL,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, rule_id) REFERENCES bounty_rule (tenant_id, id) ON DELETE RESTRICT
);

-- ============================================================================
-- Append-only immutability triggers on clip_access_log & bounty_award
-- ============================================================================
CREATE OR REPLACE FUNCTION prevent_gated_diff_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only; UPDATE, DELETE, and TRUNCATE are prohibited.', TG_TABLE_NAME
    USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS trg_clip_access_log_no_update_delete ON clip_access_log;
CREATE TRIGGER trg_clip_access_log_no_update_delete
  BEFORE UPDATE OR DELETE ON clip_access_log
  FOR EACH ROW EXECUTE FUNCTION prevent_gated_diff_audit_mutation();

DROP TRIGGER IF EXISTS trg_clip_access_log_no_truncate ON clip_access_log;
CREATE TRIGGER trg_clip_access_log_no_truncate
  BEFORE TRUNCATE ON clip_access_log
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_gated_diff_audit_mutation();

DROP TRIGGER IF EXISTS trg_bounty_award_no_update_delete ON bounty_award;
CREATE TRIGGER trg_bounty_award_no_update_delete
  BEFORE UPDATE OR DELETE ON bounty_award
  FOR EACH ROW EXECUTE FUNCTION prevent_gated_diff_audit_mutation();

DROP TRIGGER IF EXISTS trg_bounty_award_no_truncate ON bounty_award;
CREATE TRIGGER trg_bounty_award_no_truncate
  BEFORE TRUNCATE ON bounty_award
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_gated_diff_audit_mutation();

-- ============================================================================
-- Canonical FORCE ROW LEVEL SECURITY across all 12 Phase 09 tables
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
  all_tables TEXT[] := ARRAY[
    'feature_approval',
    'consent_version',
    'benchmark_cohort',
    'buying_campaign',
    'voice_job',
    'clip_access_log',
    'financing_referral',
    'settlement_instruction',
    'kds_policy',
    'surplus_offer',
    'bounty_rule',
    'bounty_award'
  ];
BEGIN
  FOREACH tbl IN ARRAY all_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I;', tbl || '_tenant_isolation', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (tenant_id = current_setting(''app.current_tenant_id'', true) OR current_setting(''app.platform_bypass'', true) IN (''platform_admin'', ''on'')) WITH CHECK (tenant_id = current_setting(''app.current_tenant_id'', true) OR current_setting(''app.platform_bypass'', true) IN (''platform_admin'', ''on''));',
      tbl || '_tenant_isolation', tbl
    );
  END LOOP;
END $$;

-- ============================================================================
-- Guarded restu_app grants + REVOKE TRUNCATE, DELETE (provisioning-safe)
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
  all_tables TEXT[] := ARRAY[
    'feature_approval',
    'consent_version',
    'benchmark_cohort',
    'buying_campaign',
    'voice_job',
    'clip_access_log',
    'financing_referral',
    'settlement_instruction',
    'kds_policy',
    'surplus_offer',
    'bounty_rule',
    'bounty_award'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restu_app') THEN
    FOREACH tbl IN ARRAY all_tables LOOP
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO restu_app;', tbl);
      EXECUTE format('REVOKE TRUNCATE, DELETE ON %I FROM restu_app;', tbl);
    END LOOP;
  END IF;
END $$;
