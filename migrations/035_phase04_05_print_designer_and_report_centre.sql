-- ============================================================================
-- Migration 035: Phase 04 (Print Designer Studio) & Phase 05 (Universal Report Centre)
-- Forward-only additive migration. Zero destructive DDL.
-- Preserves all existing tables, JSONB columns, and migrations 001–034 untouched.
-- ============================================================================

-- 1. Print Designer Templates (Versioned + Active Published Pointer per Document Type)
CREATE TABLE IF NOT EXISTS print_designer_templates (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  document_type TEXT NOT NULL CHECK (document_type IN ('RECEIPT', 'PRE_BILL', 'Z_REPORT', 'KOT')),
  name TEXT NOT NULL,
  paper_width_mm INTEGER NOT NULL DEFAULT 80 CHECK (paper_width_mm IN (58, 72, 80)),
  active_revision_id TEXT,
  draft_blocks_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_print_designer_templates_tenant_doc
  ON print_designer_templates (tenant_id, branch_id, document_type);

ALTER TABLE print_designer_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE print_designer_templates FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'print_designer_templates' AND policyname = 'tenant_isolation_print_designer_templates'
  ) THEN
    CREATE POLICY tenant_isolation_print_designer_templates ON print_designer_templates
      USING (tenant_id = current_setting('app.current_tenant_id', true));
  END IF;
END $$;

-- 2. Immutable Published Template Revisions (Reprints reference original revision)
CREATE TABLE IF NOT EXISTS print_designer_revisions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  template_id TEXT NOT NULL REFERENCES print_designer_templates(id) ON DELETE RESTRICT,
  revision_number INTEGER NOT NULL CHECK (revision_number >= 1),
  paper_width_mm INTEGER NOT NULL DEFAULT 80 CHECK (paper_width_mm IN (58, 72, 80)),
  blocks_json JSONB NOT NULL,
  schema_hash TEXT NOT NULL,
  published_by TEXT NOT NULL,
  publish_note TEXT,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (template_id, revision_number)
);

CREATE INDEX IF NOT EXISTS idx_print_designer_revisions_tenant
  ON print_designer_revisions (tenant_id, template_id, revision_number DESC);

ALTER TABLE print_designer_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE print_designer_revisions FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'print_designer_revisions' AND policyname = 'tenant_isolation_print_designer_revisions'
  ) THEN
    CREATE POLICY tenant_isolation_print_designer_revisions ON print_designer_revisions
      USING (tenant_id = current_setting('app.current_tenant_id', true));
  END IF;
END $$;

-- 3. Print Designer Sanitized Logo & Graphic Assets (Tenant-Scoped)
CREATE TABLE IF NOT EXISTS print_designer_assets (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  asset_hash TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg', 'image/webp')),
  width_px INTEGER NOT NULL CHECK (width_px > 0 AND width_px <= 2048),
  height_px INTEGER NOT NULL CHECK (height_px > 0 AND height_px <= 2048),
  data_url TEXT NOT NULL,
  uploaded_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, asset_hash)
);

ALTER TABLE print_designer_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE print_designer_assets FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'print_designer_assets' AND policyname = 'tenant_isolation_print_designer_assets'
  ) THEN
    CREATE POLICY tenant_isolation_print_designer_assets ON print_designer_assets
      USING (tenant_id = current_setting('app.current_tenant_id', true));
  END IF;
END $$;

-- 4. Universal Report Centre User Favourites
CREATE TABLE IF NOT EXISTS report_centre_favourites (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  report_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, user_id, report_id)
);

CREATE INDEX IF NOT EXISTS idx_report_centre_favourites_user
  ON report_centre_favourites (tenant_id, user_id);

ALTER TABLE report_centre_favourites ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_centre_favourites FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'report_centre_favourites' AND policyname = 'tenant_isolation_report_centre_favourites'
  ) THEN
    CREATE POLICY tenant_isolation_report_centre_favourites ON report_centre_favourites
      USING (tenant_id = current_setting('app.current_tenant_id', true));
  END IF;
END $$;

-- 5. Universal Report Centre Export & Sensitive Access Audit
CREATE TABLE IF NOT EXISTS report_centre_export_audit (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_role TEXT NOT NULL,
  report_id TEXT NOT NULL,
  export_format TEXT NOT NULL CHECK (export_format IN ('CSV', 'EXCEL_CSV', 'PDF_A4', 'THERMAL_USB')),
  filter_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  row_count INTEGER NOT NULL DEFAULT 0,
  snapshot_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_report_centre_export_audit_tenant
  ON report_centre_export_audit (tenant_id, created_at DESC);

ALTER TABLE report_centre_export_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_centre_export_audit FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'report_centre_export_audit' AND policyname = 'tenant_isolation_report_centre_export_audit'
  ) THEN
    CREATE POLICY tenant_isolation_report_centre_export_audit ON report_centre_export_audit
      USING (tenant_id = current_setting('app.current_tenant_id', true));
  END IF;
END $$;

-- Guarded grants for application role restu_app (never fails if role is absent in local dev)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restu_app') THEN
    GRANT SELECT, INSERT, UPDATE ON
      print_designer_templates,
      print_designer_revisions,
      print_designer_assets,
      report_centre_favourites,
      report_centre_export_audit
    TO restu_app;
  END IF;
END $$;
