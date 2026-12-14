-- Rektrs Restaurant System — Additive Migration 004
-- Scope: CORE-01 (Shifts/Cash Events/Close-Z Hooks), CORE-03 (Dual-Tax Lines & Owner Void Proof),
--        CORE-04 (Open Food Facts Barcode Cache & Allergens), CORE-05 (Khata Overrides & Statements),
--        CORE-06 (v3.1 COA Seed & Multi-Currency Precision)
-- Strictly additive & idempotent. Never drops or alters existing working tables or RLS policies.

BEGIN;

-- =============================================================================
-- 1. CORE-01: Structured Cash Events Reason Codes & CCTV Bookmark Metadata
-- =============================================================================
CREATE TABLE IF NOT EXISTS shift_cash_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  shift_id UUID NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('PAY_IN', 'PAY_OUT', 'NO_SALE', 'MANDI_BUY')),
  amount_paisa BIGINT NOT NULL DEFAULT 0 CHECK (amount_paisa >= 0),
  reason_code TEXT NOT NULL,
  reason_note TEXT NOT NULL DEFAULT '',
  authorized_by_staff_id UUID,
  authorized_by_role TEXT,
  mandi_purchase_ref TEXT,
  cctv_bookmark_id TEXT,
  created_by_staff_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shift_cash_events_tenant_shift
  ON shift_cash_events (tenant_id, shift_id, created_at DESC);

ALTER TABLE shift_cash_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE shift_cash_events FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'shift_cash_events' AND policyname = 'shift_cash_events_tenant_isolation'
  ) THEN
    CREATE POLICY shift_cash_events_tenant_isolation ON shift_cash_events
      USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
      WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
  END IF;
END $$;

-- =============================================================================
-- 2. CORE-03: Configurable Dual-Tax Rates (Basis Points) & Per-Tender Tax Columns
-- =============================================================================
CREATE TABLE IF NOT EXISTS tenant_tax_config (
  tenant_id UUID PRIMARY KEY,
  branch_id UUID,
  cash_tax_bps INTEGER NOT NULL DEFAULT 1600 CHECK (cash_tax_bps >= 0 AND cash_tax_bps <= 5000),
  digital_tax_bps INTEGER NOT NULL DEFAULT 800 CHECK (digital_tax_bps >= 0 AND digital_tax_bps <= 5000),
  dual_tax_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  tax_authority TEXT NOT NULL DEFAULT 'PRA',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE tenant_tax_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_tax_config FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'tenant_tax_config' AND policyname = 'tenant_tax_config_tenant_isolation'
  ) THEN
    CREATE POLICY tenant_tax_config_tenant_isolation ON tenant_tax_config
      USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
      WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS order_tender_tax_allocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  order_id UUID NOT NULL,
  tender_line_id UUID NOT NULL,
  tender_method TEXT NOT NULL,
  tender_amount_paisa BIGINT NOT NULL CHECK (tender_amount_paisa >= 0),
  taxable_base_paisa BIGINT NOT NULL CHECK (taxable_base_paisa >= 0),
  tax_rate_bps INTEGER NOT NULL CHECK (tax_rate_bps >= 0 AND tax_rate_bps <= 5000),
  tax_paisa BIGINT NOT NULL CHECK (tax_paisa >= 0),
  tax_liability_account TEXT NOT NULL CHECK (tax_liability_account IN ('2210-CASH', '2210-DIGITAL', '2201')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, tender_line_id)
);

ALTER TABLE order_tender_tax_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_tender_tax_allocations FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'order_tender_tax_allocations' AND policyname = 'order_tender_tax_allocations_tenant_isolation'
  ) THEN
    CREATE POLICY order_tender_tax_allocations_tenant_isolation ON order_tender_tax_allocations
      USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
      WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
  END IF;
END $$;

-- Additive columns if existing orders/payments tables already exist in PostgreSQL
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'payments') THEN
    ALTER TABLE payments ADD COLUMN IF NOT EXISTS tax_rate_bps INTEGER NOT NULL DEFAULT 1600;
    ALTER TABLE payments ADD COLUMN IF NOT EXISTS taxable_base_paisa BIGINT NOT NULL DEFAULT 0;
    ALTER TABLE payments ADD COLUMN IF NOT EXISTS tax_paisa BIGINT NOT NULL DEFAULT 0;
    ALTER TABLE payments ADD COLUMN IF NOT EXISTS tax_liability_account TEXT NOT NULL DEFAULT '2210-CASH';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'orders') THEN
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS void_reason_code TEXT;
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS void_auth_mode TEXT;
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS cash_tax_paisa BIGINT NOT NULL DEFAULT 0;
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS digital_tax_paisa BIGINT NOT NULL DEFAULT 0;
  END IF;
END $$;

-- =============================================================================
-- 3. CORE-04: Cached Open Food Facts Barcode Table (30-Day TTL) & Allergens
-- =============================================================================
CREATE TABLE IF NOT EXISTS barcode_lookup_cache (
  ean TEXT PRIMARY KEY,
  found BOOLEAN NOT NULL DEFAULT FALSE,
  product_name TEXT NOT NULL DEFAULT '',
  brand TEXT NOT NULL DEFAULT '',
  thumbnail_url TEXT NOT NULL DEFAULT '',
  allergens TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  raw_payload JSONB,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days')
);

CREATE INDEX IF NOT EXISTS idx_barcode_lookup_cache_expires
  ON barcode_lookup_cache (expires_at);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'menu_items') THEN
    ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS allergens TEXT[] NOT NULL DEFAULT '{}'::TEXT[];
    ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS brand_name TEXT;
    ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS thumbnail_url TEXT;
  END IF;
END $$;

-- =============================================================================
-- 4. CORE-05: Customer Khata Limit Overrides & Due Collection Ledger Log
-- =============================================================================
CREATE TABLE IF NOT EXISTS customer_khata_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  customer_id UUID NOT NULL,
  event_kind TEXT NOT NULL CHECK (event_kind IN ('ORDER_DEBIT', 'DUE_COLLECTION', 'LIMIT_OVERRIDE', 'REMINDER_SENT')),
  amount_paisa BIGINT NOT NULL DEFAULT 0,
  tender_method TEXT,
  reference_no TEXT,
  authorized_by TEXT,
  running_balance_paisa BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customer_khata_events_tenant_customer
  ON customer_khata_events (tenant_id, customer_id, created_at DESC);

ALTER TABLE customer_khata_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_khata_events FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'customer_khata_events' AND policyname = 'customer_khata_events_tenant_isolation'
  ) THEN
    CREATE POLICY customer_khata_events_tenant_isolation ON customer_khata_events
      USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
      WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
  END IF;
END $$;

-- =============================================================================
-- 5. CORE-06: Multi-Currency Precision Config & Additive v3.1 COA Accounts
-- =============================================================================
CREATE TABLE IF NOT EXISTS tenant_accounting_config (
  tenant_id UUID PRIMARY KEY,
  currency_code TEXT NOT NULL DEFAULT 'PKR' CHECK (currency_code IN ('PKR', 'AED', 'SAR', 'KWD', 'BHD', 'GBP')),
  minor_unit_decimals SMALLINT NOT NULL DEFAULT 2 CHECK (minor_unit_decimals IN (2, 3)),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE tenant_accounting_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_accounting_config FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'tenant_accounting_config' AND policyname = 'tenant_accounting_config_tenant_isolation'
  ) THEN
    CREATE POLICY tenant_accounting_config_tenant_isolation ON tenant_accounting_config
      USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
      WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS chart_of_accounts_templates (
  account_code TEXT PRIMARY KEY,
  account_name TEXT NOT NULL,
  account_class TEXT NOT NULL CHECK (account_class IN ('ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE')),
  module_scope TEXT NOT NULL DEFAULT 'CORE',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO chart_of_accounts_templates (account_code, account_name, account_class, module_scope)
VALUES
  ('1205', 'Aggregator Receivable Clearing', 'ASSET', 'M-10'),
  ('1402', 'Advance Tax / WHT Receivable', 'ASSET', 'M-07'),
  ('1405', 'Staff Peshgi Advances Receivable', 'ASSET', 'M-12'),
  ('2205', 'Customer Catering Deposits', 'LIABILITY', 'E-05'),
  ('2210-CASH', 'Output Tax Payable (16% Cash)', 'LIABILITY', 'CORE-03'),
  ('2210-DIGITAL', 'Output Tax Payable (8% Digital)', 'LIABILITY', 'CORE-03'),
  ('5101', 'Kitchen Wastage & Spoilage Expense', 'EXPENSE', 'M-04'),
  ('5102', 'Staff Meals Expense', 'EXPENSE', 'M-04'),
  ('5201', 'Aggregator Commission Expense', 'EXPENSE', 'M-10'),
  ('5205', 'Aggregator Promo Discount Expense', 'EXPENSE', 'M-10')
ON CONFLICT (account_code) DO NOTHING;

-- If tenant-scoped chart_of_accounts already exists, seed missing v3.1 codes non-destructively
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'chart_of_accounts') THEN
    INSERT INTO chart_of_accounts (tenant_id, account_code, account_name, account_class)
    SELECT DISTINCT c.tenant_id, t.account_code, t.account_name, t.account_class
    FROM chart_of_accounts c
    CROSS JOIN chart_of_accounts_templates t
    ON CONFLICT DO NOTHING;
  END IF;
END $$;

COMMIT;
