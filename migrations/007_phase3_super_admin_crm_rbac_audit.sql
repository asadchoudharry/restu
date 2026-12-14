-- Phase 3: Super Admin Scoped RBAC, Platform Audit Log, Billing Runs, Announcements, Support Impersonation & Demo Mini-CRM
-- Strictly additive & idempotent.

CREATE TABLE IF NOT EXISTS zb_admin_users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  admin_role TEXT NOT NULL DEFAULT 'SUPPORT_ENGINEER',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by TEXT NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS zb_platform_audit_log (
  id TEXT PRIMARY KEY,
  actor_email TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  detail TEXT NOT NULL,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_zb_platform_audit_created
  ON zb_platform_audit_log (created_at DESC);

CREATE TABLE IF NOT EXISTS zb_billing_runs (
  id TEXT PRIMARY KEY,
  run_mode TEXT NOT NULL DEFAULT 'LIVE',
  triggered_by TEXT NOT NULL,
  invoices_generated INTEGER NOT NULL DEFAULT 0,
  total_paisa BIGINT NOT NULL DEFAULT 0,
  reminders_queued INTEGER NOT NULL DEFAULT 0,
  tenants_suspended INTEGER NOT NULL DEFAULT 0,
  summary TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS zb_announcements (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'INFO',
  target_provinces_json JSONB NOT NULL DEFAULT '["ALL"]'::jsonb,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  expires_at TIMESTAMPTZ,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS zb_support_impersonations (
  id TEXT PRIMARY KEY,
  admin_email TEXT NOT NULL,
  tenant_slug TEXT NOT NULL,
  reason TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name='zb_demo_requests') THEN
    ALTER TABLE zb_demo_requests ADD COLUMN IF NOT EXISTS call_notes TEXT;
    ALTER TABLE zb_demo_requests ADD COLUMN IF NOT EXISTS follow_up_at TIMESTAMPTZ;
    ALTER TABLE zb_demo_requests ADD COLUMN IF NOT EXISTS assigned_to TEXT;
    ALTER TABLE zb_demo_requests ADD COLUMN IF NOT EXISTS provisioned_tenant_slug TEXT;
  END IF;
END $$;
