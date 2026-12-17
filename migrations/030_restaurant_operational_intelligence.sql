-- ============================================================================
-- Migration 030: Restaurant Operational Intelligence
-- Phase 08 (08-restaurant-operational-intelligence.md)
-- Additive, forward-only, idempotent, zero destructive operations.
-- Migrations 019-029 remain byte-identical.
-- ============================================================================

-- 1. Operational metric snapshots (Prime Cost, Menu Engineering, Exceptions)
CREATE TABLE IF NOT EXISTS metric_snapshot (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  branch_id                  TEXT NOT NULL,
  metric_key                 TEXT NOT NULL CHECK (metric_key IN ('PRIME_COST', 'MENU_ENGINEERING', 'BRANCH_EXCEPTION', 'RECONCILIATION_SUMMARY')),
  local_business_date        DATE NOT NULL,
  period_start               TIMESTAMPTZ NOT NULL,
  period_end                 TIMESTAMPTZ NOT NULL,
  currency                   TEXT NOT NULL CHECK (currency IN ('PKR', 'SAR', 'AED', 'USD', 'GBP')),
  net_sales_minor            BIGINT NOT NULL DEFAULT 0 CHECK (net_sales_minor >= 0),
  cogs_minor                 BIGINT CHECK (cogs_minor IS NULL OR cogs_minor >= 0),
  labour_minor               BIGINT CHECK (labour_minor IS NULL OR labour_minor >= 0),
  prime_cost_bps             INTEGER CHECK (prime_cost_bps IS NULL OR prime_cost_bps >= 0),
  data_status                TEXT NOT NULL CHECK (data_status IN ('COMPLETE', 'PARTIAL', 'UNKNOWN', 'EMPTY', 'STALE')),
  source_coverage_json       JSONB NOT NULL DEFAULT '{}'::jsonb,
  payload_json               JSONB NOT NULL DEFAULT '{}'::jsonb,
  freshness_seconds          INTEGER NOT NULL DEFAULT 0 CHECK (freshness_seconds >= 0),
  is_stale                   BOOLEAN NOT NULL DEFAULT FALSE,
  computed_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_metric_snapshot_branch_date
  ON metric_snapshot (tenant_id, branch_id, metric_key, local_business_date DESC);

-- 2. Source watermarks for freshness & stale-data detection
CREATE TABLE IF NOT EXISTS source_watermark (
  tenant_id                  TEXT NOT NULL,
  branch_id                  TEXT NOT NULL,
  source_key                 TEXT NOT NULL CHECK (source_key IN (
    'POS_SALES',
    'RECIPE_COGS',
    'LABOUR_PAYROLL',
    'AGGREGATOR_SETTLEMENT',
    'BANK_RECEIPT',
    'POS_ANOMALY_EVENTS'
  )),
  last_synced_at             TIMESTAMPTZ NOT NULL,
  last_record_at             TIMESTAMPTZ,
  record_count               INTEGER NOT NULL DEFAULT 0 CHECK (record_count >= 0),
  watermark_ref              TEXT,
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, branch_id, source_key)
);

-- 3. Three-way reconciliation batches (POS, Aggregator, Bank/Cash)
CREATE TABLE IF NOT EXISTS reconciliation_batch (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  branch_id                  TEXT NOT NULL,
  source_channel             TEXT NOT NULL CHECK (source_channel IN ('POS', 'AGGREGATOR', 'BANK_CASH')),
  provider_name              TEXT NOT NULL,
  period_start               DATE NOT NULL,
  period_end                 DATE NOT NULL,
  currency                   TEXT NOT NULL CHECK (currency IN ('PKR', 'SAR', 'AED', 'USD', 'GBP')),
  import_sha256              TEXT NOT NULL,
  status                     TEXT NOT NULL DEFAULT 'IMPORTED' CHECK (status IN ('IMPORTED', 'MATCHING', 'PARTIAL', 'RECONCILED', 'CLOSED')),
  total_gross_minor          BIGINT NOT NULL DEFAULT 0,
  total_fees_minor           BIGINT NOT NULL DEFAULT 0,
  total_refunds_minor        BIGINT NOT NULL DEFAULT 0,
  total_net_minor            BIGINT NOT NULL DEFAULT 0,
  imported_by                TEXT NOT NULL,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, source_channel, import_sha256)
);

CREATE INDEX IF NOT EXISTS idx_reconciliation_batch_branch
  ON reconciliation_batch (tenant_id, branch_id, created_at DESC);

-- 4. Individual reconciliation line items across POS, Aggregator, and Bank/Cash legs
CREATE TABLE IF NOT EXISTS reconciliation_item (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  batch_id                   TEXT NOT NULL,
  branch_id                  TEXT NOT NULL,
  leg                        TEXT NOT NULL CHECK (leg IN ('POS_SALE', 'AGGREGATOR_SETTLEMENT', 'BANK_CASH_RECEIPT')),
  external_ref               TEXT NOT NULL,
  order_ref                  TEXT,
  local_business_date        DATE NOT NULL,
  currency                   TEXT NOT NULL CHECK (currency IN ('PKR', 'SAR', 'AED', 'USD', 'GBP')),
  gross_minor                BIGINT NOT NULL DEFAULT 0,
  fee_minor                  BIGINT NOT NULL DEFAULT 0,
  refund_minor               BIGINT NOT NULL DEFAULT 0,
  net_minor                  BIGINT NOT NULL DEFAULT 0,
  timing_diff_days           INTEGER NOT NULL DEFAULT 0,
  match_status               TEXT NOT NULL DEFAULT 'UNMATCHED' CHECK (match_status IN (
    'UNMATCHED',
    'CANDIDATE',
    'PARTIAL_MATCH',
    'MATCHED',
    'MANUAL_APPROVED',
    'DISPUTED'
  )),
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, leg, external_ref),
  FOREIGN KEY (tenant_id, batch_id) REFERENCES reconciliation_batch (tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_reconciliation_item_status
  ON reconciliation_item (tenant_id, branch_id, match_status, local_business_date DESC);

-- 5. Proposed or approved match candidates linking legs
CREATE TABLE IF NOT EXISTS match_candidate (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  branch_id                  TEXT NOT NULL,
  pos_item_id                TEXT,
  aggregator_item_id         TEXT,
  bank_item_id               TEXT,
  match_type                 TEXT NOT NULL CHECK (match_type IN ('EXACT_3WAY', 'PARTIAL_REFUND', 'FEE_VARIANCE', 'TIMING_DIFF', 'MANUAL')),
  variance_minor             BIGINT NOT NULL DEFAULT 0,
  confidence_bps             INTEGER NOT NULL DEFAULT 0 CHECK (confidence_bps >= 0 AND confidence_bps <= 10000),
  explanation                TEXT NOT NULL,
  status                     TEXT NOT NULL DEFAULT 'PROPOSED' CHECK (status IN ('PROPOSED', 'APPROVED', 'REJECTED')),
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_match_candidate_status
  ON match_candidate (tenant_id, branch_id, status, created_at DESC);

-- 6. Append-only manual reconciliation decision & adjustment audit log
CREATE TABLE IF NOT EXISTS reconciliation_decision (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  branch_id                  TEXT NOT NULL,
  candidate_id               TEXT,
  item_id                    TEXT,
  decision                   TEXT NOT NULL CHECK (decision IN (
    'APPROVE_MATCH',
    'APPROVE_VARIANCE',
    'REJECT_MATCH',
    'MANUAL_ADJUSTMENT',
    'ESCALATE_DISPUTE'
  )),
  reason                     TEXT NOT NULL,
  variance_minor             BIGINT NOT NULL DEFAULT 0,
  actor_id                   TEXT NOT NULL,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, candidate_id) REFERENCES match_candidate (tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_reconciliation_decision_created
  ON reconciliation_decision (tenant_id, branch_id, created_at DESC);

-- 7. Loss-prevention anomaly events (explainable signals; human review required; no automatic accusation)
CREATE TABLE IF NOT EXISTS anomaly_event (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  branch_id                  TEXT NOT NULL,
  event_type                 TEXT NOT NULL CHECK (event_type IN (
    'DISCOUNT_SPIKE',
    'VOID_AFTER_PRINT',
    'EXCESSIVE_COMP',
    'NO_SALE_DRAWER_OPEN',
    'REFUND_CLUSTER'
  )),
  severity                   TEXT NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  local_business_date        DATE NOT NULL,
  currency                   TEXT NOT NULL CHECK (currency IN ('PKR', 'SAR', 'AED', 'USD', 'GBP')),
  impact_minor               BIGINT NOT NULL DEFAULT 0 CHECK (impact_minor >= 0),
  baseline_bps               INTEGER NOT NULL DEFAULT 0 CHECK (baseline_bps >= 0),
  observed_bps               INTEGER NOT NULL DEFAULT 0 CHECK (observed_bps >= 0),
  evidence_json              JSONB NOT NULL DEFAULT '{}'::jsonb,
  explanation                TEXT NOT NULL,
  requires_human_review      BOOLEAN NOT NULL DEFAULT TRUE CHECK (requires_human_review = TRUE),
  status                     TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'UNDER_REVIEW', 'CONFIRMED_ISSUE', 'FALSE_POSITIVE', 'DISMISSED')),
  dedupe_key                 TEXT NOT NULL,
  detected_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, dedupe_key)
);

CREATE INDEX IF NOT EXISTS idx_anomaly_event_branch_status
  ON anomaly_event (tenant_id, branch_id, status, detected_at DESC);

-- 8. Append-only human review actions for anomaly events
CREATE TABLE IF NOT EXISTS review_action (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  anomaly_event_id           TEXT NOT NULL,
  action                     TEXT NOT NULL CHECK (action IN (
    'ACKNOWLEDGE',
    'MARK_FALSE_POSITIVE',
    'CONFIRM_ISSUE',
    'DISMISS',
    'ADD_NOTE'
  )),
  reviewer_id                TEXT NOT NULL,
  notes                      TEXT NOT NULL,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, anomaly_event_id) REFERENCES anomaly_event (tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_review_action_event
  ON review_action (tenant_id, anomaly_event_id, created_at DESC);

-- ============================================================================
-- Append-only immutability triggers on reconciliation_decision & review_action
-- ============================================================================
CREATE OR REPLACE FUNCTION prevent_ops_intel_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only; UPDATE, DELETE, and TRUNCATE are prohibited.', TG_TABLE_NAME
    USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS trg_reconciliation_decision_no_update_delete ON reconciliation_decision;
CREATE TRIGGER trg_reconciliation_decision_no_update_delete
  BEFORE UPDATE OR DELETE ON reconciliation_decision
  FOR EACH ROW EXECUTE FUNCTION prevent_ops_intel_audit_mutation();

DROP TRIGGER IF EXISTS trg_reconciliation_decision_no_truncate ON reconciliation_decision;
CREATE TRIGGER trg_reconciliation_decision_no_truncate
  BEFORE TRUNCATE ON reconciliation_decision
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_ops_intel_audit_mutation();

DROP TRIGGER IF EXISTS trg_review_action_no_update_delete ON review_action;
CREATE TRIGGER trg_review_action_no_update_delete
  BEFORE UPDATE OR DELETE ON review_action
  FOR EACH ROW EXECUTE FUNCTION prevent_ops_intel_audit_mutation();

DROP TRIGGER IF EXISTS trg_review_action_no_truncate ON review_action;
CREATE TRIGGER trg_review_action_no_truncate
  BEFORE TRUNCATE ON review_action
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_ops_intel_audit_mutation();

-- ============================================================================
-- Canonical FORCE ROW LEVEL SECURITY across all 8 Phase 08 tables
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
  all_tables TEXT[] := ARRAY[
    'metric_snapshot',
    'source_watermark',
    'reconciliation_batch',
    'reconciliation_item',
    'match_candidate',
    'reconciliation_decision',
    'anomaly_event',
    'review_action'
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
    'metric_snapshot',
    'source_watermark',
    'reconciliation_batch',
    'reconciliation_item',
    'match_candidate',
    'reconciliation_decision',
    'anomaly_event',
    'review_action'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restu_app') THEN
    FOREACH tbl IN ARRAY all_tables LOOP
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO restu_app;', tbl);
      EXECUTE format('REVOKE TRUNCATE, DELETE ON %I FROM restu_app;', tbl);
    END LOOP;
  END IF;
END $$;
