-- Phase 2: Customer / Owner Dashboard, IBFT/Raast Payment Slips, Multi-Branch & Support (v1.5.0)
-- Strictly additive & idempotent PostgreSQL migration.

ALTER TABLE zb_tenants
  ADD COLUMN IF NOT EXISTS receipt_branding_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS checklist_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS province TEXT NOT NULL DEFAULT 'Punjab';

CREATE TABLE IF NOT EXISTS zb_payment_slips (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  tenant_slug TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 2097152),
  data_base64 TEXT NOT NULL,
  submitted_amount_paisa BIGINT NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'IBFT',
  bank_reference TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'SUBMITTED',
  reviewer_note TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT NOT NULL DEFAULT '',
  reviewed_at TIMESTAMPTZ,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS zb_branches (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  tenant_slug TEXT NOT NULL,
  name TEXT NOT NULL,
  code TEXT NOT NULL DEFAULT 'MAIN',
  city TEXT NOT NULL DEFAULT 'Lahore',
  address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  tables_count INTEGER NOT NULL DEFAULT 12,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS zb_tenant_members (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  tenant_slug TEXT NOT NULL,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'ACCOUNTANT',
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  invited_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS zb_tenant_members_slug_email_idx
  ON zb_tenant_members (tenant_slug, email);

CREATE TABLE IF NOT EXISTS zb_support_tickets (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  tenant_slug TEXT NOT NULL,
  subject TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'POS_OPS',
  priority TEXT NOT NULL DEFAULT 'NORMAL',
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN',
  whatsapp_escalated BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
