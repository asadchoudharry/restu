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

-- Reconcile with the legacy zb_tenants shape that already exists in
-- production (id/account_id/branch_name/...): add the normalized columns
-- additively and relax legacy-only NOT NULLs so normalized upserts work.
ALTER TABLE zb_tenants ADD COLUMN IF NOT EXISTS tenant_id TEXT;
ALTER TABLE zb_tenants ADD COLUMN IF NOT EXISTS account_email TEXT NOT NULL DEFAULT '';
ALTER TABLE zb_tenants ADD COLUMN IF NOT EXISTS restaurant_name TEXT NOT NULL DEFAULT '';
ALTER TABLE zb_tenants ADD COLUMN IF NOT EXISTS plan_code TEXT NOT NULL DEFAULT 'STARTER';
ALTER TABLE zb_tenants ADD COLUMN IF NOT EXISTS bundle_json JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE zb_tenants ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE zb_tenants ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'zb_tenants' AND column_name = 'id') THEN
    ALTER TABLE zb_tenants ALTER COLUMN id SET DEFAULT gen_random_uuid()::text;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'zb_tenants' AND column_name = 'account_id') THEN
    ALTER TABLE zb_tenants ALTER COLUMN account_id SET DEFAULT '';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'zb_tenants' AND column_name = 'branch_name') THEN
    ALTER TABLE zb_tenants ALTER COLUMN branch_name SET DEFAULT '';
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS uq_zb_tenants_slug ON zb_tenants (slug);
-- Legacy account FK blocks normalized upserts (account_id default '').
ALTER TABLE zb_tenants DROP CONSTRAINT IF EXISTS zb_tenants_account_id_zb_accounts_id_fk;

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

-- Same legacy reconcile for zb_invoices (account_id/kind/period_* shape).
ALTER TABLE zb_invoices ADD COLUMN IF NOT EXISTS tenant_slug TEXT;
ALTER TABLE zb_invoices ADD COLUMN IF NOT EXISTS due_date TIMESTAMPTZ;
ALTER TABLE zb_invoices ADD COLUMN IF NOT EXISTS invoice_json JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE zb_invoices ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'zb_invoices' AND column_name = 'account_id') THEN
    ALTER TABLE zb_invoices ALTER COLUMN account_id SET DEFAULT '';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'zb_invoices' AND column_name = 'period_start') THEN
    ALTER TABLE zb_invoices ALTER COLUMN period_start SET DEFAULT NOW();
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'zb_invoices' AND column_name = 'period_end') THEN
    ALTER TABLE zb_invoices ALTER COLUMN period_end SET DEFAULT NOW();
  END IF;
END $$;

ALTER TABLE zb_invoices DROP CONSTRAINT IF EXISTS zb_invoices_account_id_zb_accounts_id_fk;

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

-- rc2 P0-05: relax legacy NOT NULL so normalized upserts never block (guarded).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'zb_tenants' AND column_name = 'account_id') THEN
    EXECUTE 'ALTER TABLE zb_tenants ALTER COLUMN account_id DROP NOT NULL';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'zb_invoices' AND column_name = 'account_id') THEN
    EXECUTE 'ALTER TABLE zb_invoices ALTER COLUMN account_id DROP NOT NULL';
  END IF;
END $$;
