-- Phase 2: Customer IBFT/Raast Payment Slips, Multi-Branch Management & Business Receipt Branding
-- Strictly additive & idempotent.

CREATE TABLE IF NOT EXISTS zb_payment_slips (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  invoice_id TEXT NOT NULL,
  bank_name TEXT NOT NULL,
  transfer_ref TEXT NOT NULL,
  amount_paisa BIGINT NOT NULL,
  paid_at TIMESTAMPTZ NOT NULL,
  slip_mime TEXT,
  slip_data_url TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING_VERIFICATION',
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_zb_payment_slips_tenant_status
  ON zb_payment_slips (tenant_id, status);

CREATE TABLE IF NOT EXISTS tenant_branches (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  city TEXT NOT NULL DEFAULT 'Lahore',
  address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  tax_authority TEXT NOT NULL DEFAULT 'PRA',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tenant_branches_tenant
  ON tenant_branches (tenant_id);

CREATE TABLE IF NOT EXISTS tenant_branding_profiles (
  tenant_id TEXT PRIMARY KEY,
  business_name TEXT NOT NULL,
  logo_data_url TEXT,
  ntn TEXT,
  strn TEXT,
  pos_registration_id TEXT,
  receipt_footer TEXT,
  invoice_prefix TEXT DEFAULT 'INV',
  bilingual_urdu BOOLEAN NOT NULL DEFAULT TRUE,
  cash_tax_bps INTEGER NOT NULL DEFAULT 1600,
  digital_tax_bps INTEGER NOT NULL DEFAULT 500,
  tax_authority TEXT NOT NULL DEFAULT 'PRA Punjab',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
