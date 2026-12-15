-- Migration 015: Normalized Zill Bill Control-Plane Tables (Phase 4)
-- Replaces global single-row JSONB O(all tenants) rewrites with O(1) indexed per-record upserts.

CREATE TABLE IF NOT EXISTS zb_users (
  email TEXT PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  auth_provider TEXT NOT NULL DEFAULT 'password',
  master_admin BOOLEAN NOT NULL DEFAULT FALSE,
  slug TEXT,
  restaurant_name TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_zb_users_slug ON zb_users (slug) WHERE slug IS NOT NULL;

CREATE TABLE IF NOT EXISTS zb_tenants (
  slug TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL UNIQUE,
  account_email TEXT NOT NULL,
  restaurant_name TEXT NOT NULL,
  plan_code TEXT NOT NULL DEFAULT 'STARTER',
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  bundle_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_zb_tenants_email ON zb_tenants (account_email);
CREATE INDEX IF NOT EXISTS idx_zb_tenants_status ON zb_tenants (status, updated_at DESC);

CREATE TABLE IF NOT EXISTS zb_invoices (
  id TEXT PRIMARY KEY,
  tenant_slug TEXT NOT NULL REFERENCES zb_tenants (slug) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'PENDING',
  amount_paisa BIGINT NOT NULL DEFAULT 0 CHECK (amount_paisa >= 0),
  due_date TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  invoice_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_zb_invoices_tenant_status ON zb_invoices (tenant_slug, status, created_at DESC);

CREATE TABLE IF NOT EXISTS zb_audit_events (
  id TEXT PRIMARY KEY,
  actor_email TEXT NOT NULL,
  action TEXT NOT NULL,
  target_slug TEXT,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_zb_audit_events_created ON zb_audit_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_zb_audit_events_target ON zb_audit_events (target_slug, created_at DESC) WHERE target_slug IS NOT NULL;
