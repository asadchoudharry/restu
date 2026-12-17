-- ============================================================================
-- Migration 029: Tenant Role Workspaces, Simple/OCR Onboarding & Executive Briefs
-- Phase 07 (07-tenant-workspaces-onboarding-and-executive-briefs.md)
-- Additive, forward-only, idempotent, zero destructive operations.
-- Migrations 019-028 remain byte-identical.
-- ============================================================================

-- 1. Per-user role workspace & progressive disclosure preferences
CREATE TABLE IF NOT EXISTS workspace_preference (
  tenant_id                  TEXT NOT NULL,
  user_id                    TEXT NOT NULL,
  role_workspace             TEXT NOT NULL CHECK (role_workspace IN ('OWNER', 'CHEF', 'AREA_MANAGER', 'ACCOUNTANT')),
  disclosure_level           TEXT NOT NULL DEFAULT 'ESSENTIAL' CHECK (disclosure_level IN ('ESSENTIAL', 'STANDARD', 'ADVANCED')),
  pinned_widgets_json        JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, user_id)
);

-- 2. Consent records for WhatsApp executive briefs (opt-in / opt-out)
CREATE TABLE IF NOT EXISTS consent_record (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  recipient_phone_e164       TEXT NOT NULL,
  channel                    TEXT NOT NULL CHECK (channel IN ('SENDQON_WHATSAPP', 'SENDQON_SMS')),
  status                     TEXT NOT NULL CHECK (status IN ('OPTED_IN', 'OPTED_OUT')),
  consent_source             TEXT NOT NULL,
  updated_by                 TEXT NOT NULL,
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, recipient_phone_e164, channel)
);

-- 3. Morning / nightly WhatsApp executive brief schedules (Sendqon-only)
CREATE TABLE IF NOT EXISTS brief_schedule (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  brief_slot                 TEXT NOT NULL CHECK (brief_slot IN ('MORNING', 'NIGHTLY')),
  local_time_hhmm            TEXT NOT NULL CHECK (local_time_hhmm ~ '^[0-2][0-9]:[0-5][0-9]$'),
  timezone                   TEXT NOT NULL DEFAULT 'Asia/Karachi',
  template_code              TEXT NOT NULL,
  recipient_phone_e164       TEXT NOT NULL,
  enabled                    BOOLEAN NOT NULL DEFAULT FALSE,
  sendqon_only               BOOLEAN NOT NULL DEFAULT TRUE CHECK (sendqon_only = TRUE),
  updated_by                 TEXT NOT NULL,
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, brief_slot)
);

-- 4. Append-only brief delivery log with local business-date deduplication
CREATE TABLE IF NOT EXISTS brief_delivery (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  schedule_id                TEXT NOT NULL,
  local_business_date        DATE NOT NULL,
  recipient_phone_e164       TEXT NOT NULL,
  provider                   TEXT NOT NULL DEFAULT 'SENDQON' CHECK (provider = 'SENDQON'),
  status                     TEXT NOT NULL CHECK (status IN ('QUEUED', 'SENT', 'UNCONFIGURED', 'OPTED_OUT', 'FAILED')),
  external_ref               TEXT,
  error_code                 TEXT,
  error_message              TEXT,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, schedule_id, local_business_date),
  FOREIGN KEY (tenant_id, schedule_id) REFERENCES brief_schedule (tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_brief_delivery_date
  ON brief_delivery (tenant_id, local_business_date DESC);

-- 5. Simple onboarding job (restaurant_name only required; Main Branch; tables=0; no staff PIN)
CREATE TABLE IF NOT EXISTS onboarding_job (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  restaurant_name            TEXT NOT NULL,
  branch_name                TEXT NOT NULL DEFAULT 'Main Branch',
  tables_count               INTEGER NOT NULL DEFAULT 0 CHECK (tables_count >= 0),
  staff_pin_required         BOOLEAN NOT NULL DEFAULT FALSE CHECK (staff_pin_required = FALSE),
  default_pin_created        BOOLEAN NOT NULL DEFAULT FALSE CHECK (default_pin_created = FALSE),
  status                     TEXT NOT NULL DEFAULT 'CREATED' CHECK (status IN ('CREATED', 'IN_PROGRESS', 'COMPLETED')),
  created_by                 TEXT NOT NULL,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

-- 6. Zero-touch OCR extraction drafts (human confirmation mandatory before publishing)
CREATE TABLE IF NOT EXISTS extraction_draft (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  onboarding_job_id          TEXT,
  upload_sha256              TEXT NOT NULL,
  source_type                TEXT NOT NULL CHECK (source_type IN ('MENU_PHOTO', 'SUPPLIER_BILL')),
  currency                   TEXT NOT NULL CHECK (currency IN ('PKR', 'SAR', 'AED', 'USD', 'GBP')),
  items_json                 JSONB NOT NULL DEFAULT '[]'::jsonb,
  min_confidence_bps         INTEGER NOT NULL DEFAULT 0 CHECK (min_confidence_bps >= 0 AND min_confidence_bps <= 10000),
  requires_manual_review     BOOLEAN NOT NULL DEFAULT TRUE,
  human_confirmed            BOOLEAN NOT NULL DEFAULT FALSE,
  confirmed_by               TEXT,
  confirmed_at               TIMESTAMPTZ,
  published_at               TIMESTAMPTZ,
  status                     TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'CONFIRMED', 'PUBLISHED', 'REJECTED')),
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, upload_sha256),
  FOREIGN KEY (tenant_id, onboarding_job_id) REFERENCES onboarding_job (tenant_id, id) ON DELETE RESTRICT,
  CHECK (published_at IS NULL OR human_confirmed = TRUE)
);

-- 7. Regional integration catalog entries (PK / GCC / GLOBAL — each option exactly once)
CREATE TABLE IF NOT EXISTS integration_catalog_entry (
  tenant_id                  TEXT NOT NULL,
  integration_key            TEXT NOT NULL,
  region_category            TEXT NOT NULL CHECK (region_category IN ('PK', 'GCC', 'GLOBAL')),
  display_name               TEXT NOT NULL,
  enabled                    BOOLEAN NOT NULL DEFAULT FALSE,
  credentials_configured     BOOLEAN NOT NULL DEFAULT FALSE,
  validation_status          TEXT NOT NULL DEFAULT 'UNCONFIGURED' CHECK (validation_status IN ('UNCONFIGURED', 'VALIDATED', 'FAILED')),
  last_error                 TEXT,
  updated_by                 TEXT NOT NULL,
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, integration_key)
);

-- ============================================================================
-- Append-only immutability trigger on brief_delivery
-- ============================================================================
CREATE OR REPLACE FUNCTION prevent_brief_delivery_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only; UPDATE, DELETE, and TRUNCATE are prohibited.', TG_TABLE_NAME
    USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS trg_brief_delivery_no_update_delete ON brief_delivery;
CREATE TRIGGER trg_brief_delivery_no_update_delete
  BEFORE UPDATE OR DELETE ON brief_delivery
  FOR EACH ROW EXECUTE FUNCTION prevent_brief_delivery_mutation();

DROP TRIGGER IF EXISTS trg_brief_delivery_no_truncate ON brief_delivery;
CREATE TRIGGER trg_brief_delivery_no_truncate
  BEFORE TRUNCATE ON brief_delivery
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_brief_delivery_mutation();

-- ============================================================================
-- Canonical FORCE ROW LEVEL SECURITY across all 7 Phase 07 tables
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
  all_tables TEXT[] := ARRAY[
    'workspace_preference',
    'consent_record',
    'brief_schedule',
    'brief_delivery',
    'onboarding_job',
    'extraction_draft',
    'integration_catalog_entry'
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
-- Guarded restu_app grants + REVOKE TRUNCATE, DELETE
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
  all_tables TEXT[] := ARRAY[
    'workspace_preference',
    'consent_record',
    'brief_schedule',
    'brief_delivery',
    'onboarding_job',
    'extraction_draft',
    'integration_catalog_entry'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restu_app') THEN
    FOREACH tbl IN ARRAY all_tables LOOP
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO restu_app;', tbl);
      EXECUTE format('REVOKE TRUNCATE, DELETE ON %I FROM restu_app;', tbl);
    END LOOP;
  END IF;
END $$;
