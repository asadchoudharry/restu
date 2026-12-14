-- =============================================================================
-- Migration 009: Phase 5 — Sendqon 50-Workflow Automation & Dynamic Coupon Engine
-- Strictly additive; all monetary values stored as BIGINT integer paisa.
-- =============================================================================

CREATE TABLE IF NOT EXISTS automation_workflows (
  id                     TEXT PRIMARY KEY,
  tenant_id              TEXT NOT NULL,
  workflow_key           TEXT NOT NULL,
  category               TEXT NOT NULL,
  name                   TEXT NOT NULL,
  description            TEXT NOT NULL,
  trigger_event          TEXT NOT NULL,
  is_transactional       BOOLEAN NOT NULL DEFAULT FALSE,
  enabled                BOOLEAN NOT NULL DEFAULT FALSE,
  language_mode          TEXT NOT NULL DEFAULT 'BILINGUAL',
  template_en            TEXT NOT NULL,
  template_ur            TEXT NOT NULL,
  discount_type          TEXT NOT NULL DEFAULT 'NONE',
  discount_value         INTEGER NOT NULL DEFAULT 0,
  max_discount_paisa     BIGINT NOT NULL DEFAULT 0,
  min_order_paisa        BIGINT NOT NULL DEFAULT 0,
  validity_days          INTEGER NOT NULL DEFAULT 7,
  monthly_budget_cap_paisa BIGINT NOT NULL DEFAULT 2500000,
  spent_this_month_paisa BIGINT NOT NULL DEFAULT 0,
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, workflow_key)
);

CREATE INDEX IF NOT EXISTS idx_automation_workflows_tenant_cat
  ON automation_workflows (tenant_id, category, enabled);

CREATE TABLE IF NOT EXISTS automation_runs (
  id                     TEXT PRIMARY KEY,
  tenant_id              TEXT NOT NULL,
  workflow_id            TEXT NOT NULL,
  workflow_key           TEXT NOT NULL,
  customer_phone         TEXT NOT NULL,
  customer_name          TEXT,
  status                 TEXT NOT NULL, -- SENT | DEFERRED_QUIET_HOURS | SKIPPED_OPT_OUT | SKIPPED_COOLDOWN_7D | SKIPPED_BUDGET_CAP | FAILED
  guardrail_reason       TEXT,
  coupon_code            TEXT,
  rendered_message       TEXT,
  scheduled_for          TIMESTAMPTZ,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_automation_runs_tenant_phone
  ON automation_runs (tenant_id, customer_phone, created_at DESC);

CREATE TABLE IF NOT EXISTS dynamic_coupons (
  id                     TEXT PRIMARY KEY,
  tenant_id              TEXT NOT NULL,
  code                   TEXT NOT NULL,
  workflow_id            TEXT NOT NULL,
  workflow_key           TEXT NOT NULL,
  customer_phone         TEXT NOT NULL,
  discount_type          TEXT NOT NULL, -- PERCENT | FIXED_PAISA | FREE_ITEM
  discount_value         INTEGER NOT NULL,
  max_discount_paisa     BIGINT NOT NULL,
  min_order_paisa        BIGINT NOT NULL DEFAULT 0,
  status                 TEXT NOT NULL DEFAULT 'ACTIVE', -- ACTIVE | REDEEMED | EXPIRED | REVOKED
  expires_at             TIMESTAMPTZ NOT NULL,
  redeemed_at            TIMESTAMPTZ,
  redeemed_order_id      TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, code)
);

CREATE INDEX IF NOT EXISTS idx_dynamic_coupons_tenant_status
  ON dynamic_coupons (tenant_id, status, expires_at);

CREATE TABLE IF NOT EXISTS coupon_redemptions (
  id                     TEXT PRIMARY KEY,
  tenant_id              TEXT NOT NULL,
  coupon_id              TEXT NOT NULL REFERENCES dynamic_coupons(id),
  coupon_code            TEXT NOT NULL,
  workflow_id            TEXT NOT NULL,
  order_id               TEXT NOT NULL,
  customer_phone         TEXT NOT NULL,
  order_subtotal_paisa   BIGINT NOT NULL,
  discount_applied_paisa BIGINT NOT NULL,
  redeemed_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, coupon_id)
);

CREATE TABLE IF NOT EXISTS customer_marketing_optouts (
  id                     TEXT PRIMARY KEY,
  tenant_id              TEXT NOT NULL,
  customer_phone         TEXT NOT NULL,
  opted_out              BOOLEAN NOT NULL DEFAULT TRUE,
  source_keyword         TEXT NOT NULL DEFAULT 'STOP',
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, customer_phone)
);
