-- Phase 1: Critical Security Hardening, Active Device Sessions, Per-Staff/IP Lockouts & BIGINT Money Upgrades
-- Strictly additive & idempotent (safe to run multiple times on existing Cloud SQL databases).

CREATE TABLE IF NOT EXISTS device_sessions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  staff_id TEXT NOT NULL,
  staff_name TEXT NOT NULL,
  role TEXT NOT NULL,
  surface TEXT NOT NULL DEFAULT 'POS',
  device_label TEXT NOT NULL DEFAULT 'Web Terminal',
  ip_address TEXT NOT NULL DEFAULT 'unknown',
  user_agent TEXT NOT NULL DEFAULT '',
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoked_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_device_sessions_tenant_active
  ON device_sessions (tenant_id, staff_id)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS staff_pin_lockouts (
  lock_key TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  staff_id TEXT,
  ip_address TEXT NOT NULL DEFAULT 'unknown',
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_staff_pin_lockouts_tenant
  ON staff_pin_lockouts (tenant_id, staff_id);

-- Upgrade legacy 32-bit integer minor-unit paisa columns to BIGINT (safe, zero data loss)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='orders_ledger' AND column_name='subtotal_paisa' AND data_type='integer') THEN
    ALTER TABLE orders_ledger
      ALTER COLUMN subtotal_paisa TYPE BIGINT,
      ALTER COLUMN discount_paisa TYPE BIGINT,
      ALTER COLUMN tax_paisa TYPE BIGINT,
      ALTER COLUMN total_paisa TYPE BIGINT,
      ALTER COLUMN cogs_paisa TYPE BIGINT;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='journal_entries' AND column_name='total_debit_paisa' AND data_type='integer') THEN
    ALTER TABLE journal_entries
      ALTER COLUMN total_debit_paisa TYPE BIGINT,
      ALTER COLUMN total_credit_paisa TYPE BIGINT;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='aggregator_orders' AND column_name='aggregator_gross_paisa' AND data_type='integer') THEN
    ALTER TABLE aggregator_orders
      ALTER COLUMN aggregator_gross_paisa TYPE BIGINT,
      ALTER COLUMN pos_base_gross_paisa TYPE BIGINT,
      ALTER COLUMN expected_commission_paisa TYPE BIGINT,
      ALTER COLUMN compensation_claim_paisa TYPE BIGINT;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='aggregator_payout_batches' AND column_name='gross_sales_paisa' AND data_type='integer') THEN
    ALTER TABLE aggregator_payout_batches
      ALTER COLUMN gross_sales_paisa TYPE BIGINT,
      ALTER COLUMN commission_paisa TYPE BIGINT,
      ALTER COLUMN promo_discount_paisa TYPE BIGINT,
      ALTER COLUMN wht_paisa TYPE BIGINT,
      ALTER COLUMN net_bank_payout_paisa TYPE BIGINT,
      ALTER COLUMN discrepancy_total_paisa TYPE BIGINT;
  END IF;
END $$;

-- Dual-actor forensic audit metadata columns (if audit_logs SQL table exists)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name='audit_logs') THEN
    ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS requested_by_id TEXT;
    ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS requested_by_name TEXT;
    ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS requested_by_role TEXT;
    ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS approved_by_id TEXT;
    ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS approved_by_name TEXT;
    ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS approved_by_role TEXT;
    ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS override_type TEXT;
  END IF;
END $$;
