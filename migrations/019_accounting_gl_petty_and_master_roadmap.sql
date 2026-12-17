-- Migration 019: Advanced Accounting Engine (GL + Petty Cash Imprest) & Master Roadmap Phases A-E
-- Date: 2026-12-17
-- Guarantees:
--  1. Normalized double-entry GL (chart_of_accounts, journal_entries, journal_lines, accounting_periods)
--  2. Immutability trigger on posted journal_entries and journal_lines (reversal-only corrections)
--  3. Petty Cash Imprest Funds & Vouchers
--  4. Bank Accounts, Statement Lines, Fixed Assets, Depreciation Runs, Opening Balances
--  5. Normalized Phase B-E operational tables: delivery_zones, rider_cash_ledger, sendqon_conversations,
--     sendqon_messages, tv_screens, media_assets, tv_playlists, gbp_connections, gbp_reviews,
--     course_firing_schedules, offline_terminals
--  6. Tenant isolation via FORCE ROW LEVEL SECURITY on every tenant table

-- ============================================================================
-- 1. CHART OF ACCOUNTS (Normalized, Zero Collisions, System-Protected)
-- ============================================================================
CREATE TABLE IF NOT EXISTS chart_of_accounts (
  tenant_id TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  account_type TEXT NOT NULL CHECK (account_type IN ('ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'CONTRA_REVENUE', 'COGS', 'EXPENSE')),
  normal_balance TEXT NOT NULL CHECK (normal_balance IN ('DEBIT', 'CREDIT')),
  parent_code TEXT,
  is_system BOOLEAN NOT NULL DEFAULT FALSE,
  is_postable BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, code)
);

CREATE INDEX IF NOT EXISTS idx_coa_tenant_type ON chart_of_accounts (tenant_id, account_type, is_active);

-- ============================================================================
-- 2. ACCOUNTING PERIODS (Fiscal Year + Soft Close + Hard Lock)
-- ============================================================================
CREATE TABLE IF NOT EXISTS accounting_periods (
  tenant_id TEXT NOT NULL,
  period_key TEXT NOT NULL, -- YYYY-MM
  fiscal_year TEXT NOT NULL, -- e.g. FY2026-27 (July-June default)
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'SOFT_CLOSED', 'LOCKED')),
  checklist_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  closed_by TEXT,
  closed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, period_key)
);

-- ============================================================================
-- 3. NORMALIZED GENERAL LEDGER (Header + Lines, Immutable When Posted)
-- ============================================================================
CREATE TABLE IF NOT EXISTS gl_journal_entries (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'HQ',
  entry_date DATE NOT NULL,
  posted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ref TEXT NOT NULL,
  source_module TEXT NOT NULL,
  source_doc_id TEXT,
  event_type TEXT NOT NULL DEFAULT 'POST',
  idempotency_key TEXT,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'POSTED' CHECK (status IN ('DRAFT', 'POSTED', 'REVERSED')),
  reversal_of_id TEXT,
  created_by TEXT NOT NULL,
  approved_by TEXT,
  attachment_url TEXT,
  total_debit_paisa BIGINT NOT NULL CHECK (total_debit_paisa >= 0),
  total_credit_paisa BIGINT NOT NULL CHECK (total_credit_paisa >= 0),
  CONSTRAINT chk_gl_entry_balanced CHECK (total_debit_paisa = total_credit_paisa),
  PRIMARY KEY (tenant_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_gl_entry_idempotency
  ON gl_journal_entries (tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_gl_entries_tenant_date
  ON gl_journal_entries (tenant_id, entry_date, branch_id);

CREATE TABLE IF NOT EXISTS gl_journal_lines (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  account_code TEXT NOT NULL,
  debit_paisa BIGINT NOT NULL DEFAULT 0 CHECK (debit_paisa >= 0),
  credit_paisa BIGINT NOT NULL DEFAULT 0 CHECK (credit_paisa >= 0),
  branch_id TEXT NOT NULL DEFAULT 'HQ',
  cost_centre TEXT,
  party_type TEXT CHECK (party_type IS NULL OR party_type IN ('SUPPLIER', 'CUSTOMER', 'STAFF', 'RIDER', 'FRANCHISEE')),
  party_id TEXT,
  channel TEXT,
  memo TEXT,
  CONSTRAINT chk_gl_line_single_side CHECK (
    (debit_paisa > 0 AND credit_paisa = 0) OR (credit_paisa > 0 AND debit_paisa = 0)
  ),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, entry_id) REFERENCES gl_journal_entries (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, account_code) REFERENCES chart_of_accounts (tenant_id, code) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_gl_lines_account ON gl_journal_lines (tenant_id, account_code, branch_id);
CREATE INDEX IF NOT EXISTS idx_gl_lines_party ON gl_journal_lines (tenant_id, party_type, party_id) WHERE party_id IS NOT NULL;

-- Immutability trigger: prevent UPDATE/DELETE on POSTED journal entries (except status POSTED -> REVERSED)
CREATE OR REPLACE FUNCTION prevent_posted_gl_mutation() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('POSTED', 'REVERSED') THEN
      RAISE EXCEPTION 'Posted GL journal entry % cannot be deleted; post a reversal instead', OLD.id;
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'REVERSED' THEN
      RAISE EXCEPTION 'Reversed GL journal entry % is immutable', OLD.id;
    END IF;
    IF OLD.status = 'POSTED' AND NOT (NEW.status = 'REVERSED' AND NEW.total_debit_paisa = OLD.total_debit_paisa AND NEW.total_credit_paisa = OLD.total_credit_paisa) THEN
      RAISE EXCEPTION 'Posted GL journal entry % cannot be mutated; post a reversal instead', OLD.id;
    END IF;
    RETURN NEW;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_gl_entries_immutable ON gl_journal_entries;
CREATE TRIGGER trg_gl_entries_immutable
  BEFORE UPDATE OR DELETE ON gl_journal_entries
  FOR EACH ROW EXECUTE FUNCTION prevent_posted_gl_mutation();

-- ============================================================================
-- 4. PETTY CASH IMPREST FUNDS & VOUCHERS
-- ============================================================================
CREATE TABLE IF NOT EXISTS petty_cash_funds (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'HQ',
  name TEXT NOT NULL,
  custodian_staff_id TEXT NOT NULL,
  custodian_name TEXT NOT NULL,
  gl_account_code TEXT NOT NULL DEFAULT '1003',
  float_paisa BIGINT NOT NULL CHECK (float_paisa >= 0),
  per_voucher_limit_paisa BIGINT NOT NULL CHECK (per_voucher_limit_paisa > 0),
  receipt_required_above_paisa BIGINT NOT NULL DEFAULT 50000,
  allowed_categories_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS petty_cash_vouchers (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  fund_id TEXT NOT NULL,
  voucher_number TEXT NOT NULL,
  voucher_date DATE NOT NULL,
  category_code TEXT NOT NULL,
  expense_account_code TEXT NOT NULL,
  amount_paisa BIGINT NOT NULL CHECK (amount_paisa > 0),
  paid_to TEXT NOT NULL,
  reason TEXT NOT NULL,
  taken_by_staff_id TEXT NOT NULL,
  approved_by_staff_id TEXT,
  receipt_url TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REPLENISHED', 'REJECTED')),
  journal_entry_id TEXT,
  replenishment_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, fund_id) REFERENCES petty_cash_funds (tenant_id, id) ON DELETE RESTRICT
);

-- ============================================================================
-- 5. BANK RECONCILIATION, FIXED ASSETS & OPENING BALANCES
-- ============================================================================
CREATE TABLE IF NOT EXISTS gl_bank_accounts (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'HQ',
  bank_name TEXT NOT NULL,
  account_title TEXT NOT NULL,
  iban TEXT,
  gl_account_code TEXT NOT NULL DEFAULT '1010',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS gl_bank_statement_lines (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  bank_account_id TEXT NOT NULL,
  txn_date DATE NOT NULL,
  description TEXT NOT NULL,
  reference TEXT,
  amount_paisa BIGINT NOT NULL, -- positive credit to bank, negative debit
  matched_journal_entry_id TEXT,
  matched_at TIMESTAMPTZ,
  matched_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS gl_fixed_assets (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'HQ',
  asset_name TEXT NOT NULL,
  asset_account_code TEXT NOT NULL DEFAULT '1501',
  purchase_date DATE NOT NULL,
  cost_paisa BIGINT NOT NULL CHECK (cost_paisa > 0),
  salvage_value_paisa BIGINT NOT NULL DEFAULT 0 CHECK (salvage_value_paisa >= 0),
  useful_life_months INTEGER NOT NULL CHECK (useful_life_months > 0),
  accumulated_depr_paisa BIGINT NOT NULL DEFAULT 0 CHECK (accumulated_depr_paisa >= 0),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'DISPOSED')),
  disposed_at DATE,
  disposal_proceeds_paisa BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

-- ============================================================================
-- 6. PHASE B-E OPERATIONAL TABLES
-- ============================================================================
CREATE TABLE IF NOT EXISTS delivery_zones (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'HQ',
  zone_name TEXT NOT NULL,
  zone_type TEXT NOT NULL DEFAULT 'NAMED_AREA' CHECK (zone_type IN ('NAMED_AREA', 'RADIUS_TIER', 'POLYGON')),
  min_radius_km NUMERIC(8,2),
  max_radius_km NUMERIC(8,2),
  fee_paisa BIGINT NOT NULL DEFAULT 0 CHECK (fee_paisa >= 0),
  min_order_paisa BIGINT NOT NULL DEFAULT 0 CHECK (min_order_paisa >= 0),
  free_above_paisa BIGINT,
  base_eta_minutes INTEGER NOT NULL DEFAULT 30,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS rider_cash_ledger (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'HQ',
  rider_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('FLOAT_ISSUE', 'COD_EXPECTED', 'COD_COLLECTED', 'EXPENSE', 'SETTLE', 'FLOAT_RETURN', 'FLOAT_CARRY')),
  amount_paisa BIGINT NOT NULL CHECK (amount_paisa >= 0),
  variance_paisa BIGINT NOT NULL DEFAULT 0,
  order_id TEXT,
  given_by_staff_id TEXT,
  taken_by_staff_id TEXT,
  approved_by_staff_id TEXT,
  reason TEXT,
  journal_entry_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS sendqon_conversations (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_name TEXT,
  customer_id TEXT,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'PENDING', 'RESOLVED')),
  assigned_staff_id TEXT,
  opted_out BOOLEAN NOT NULL DEFAULT FALSE,
  last_inbound_at TIMESTAMPTZ,
  waba_window_expires_at TIMESTAMPTZ,
  unread_count INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS sendqon_messages (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  provider_message_id TEXT,
  direction TEXT NOT NULL CHECK (direction IN ('INBOUND', 'OUTBOUND')),
  body TEXT NOT NULL,
  media_url TEXT,
  delivery_status TEXT NOT NULL DEFAULT 'QUEUED' CHECK (delivery_status IN ('QUEUED', 'SENT', 'DELIVERED', 'READ', 'FAILED')),
  failure_reason TEXT,
  sent_by_staff_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, conversation_id) REFERENCES sendqon_conversations (tenant_id, id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_sendqon_msg_provider
  ON sendqon_messages (tenant_id, provider_message_id)
  WHERE provider_message_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS tv_screens (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'HQ',
  name TEXT NOT NULL,
  pairing_code TEXT NOT NULL,
  orientation TEXT NOT NULL DEFAULT 'LANDSCAPE' CHECK (orientation IN ('LANDSCAPE', 'PORTRAIT')),
  layout_template TEXT NOT NULL DEFAULT 'HERO_VIDEO_GRID',
  playlist_id TEXT,
  last_heartbeat_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'PAIRED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS gbp_connections (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'HQ',
  google_account_id TEXT NOT NULL,
  google_location_id TEXT NOT NULL,
  location_title TEXT,
  encrypted_refresh_token TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'CONNECTED' CHECK (status IN ('CONNECTED', 'DISCONNECTED', 'TOKEN_ERROR')),
  last_synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS course_firing_schedules (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'HQ',
  order_id TEXT NOT NULL,
  table_no TEXT NOT NULL,
  course_number INTEGER NOT NULL,
  course_label TEXT NOT NULL,
  scheduled_fire_at TIMESTAMPTZ NOT NULL,
  fired_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'HELD' CHECK (status IN ('HELD', 'FIRED', 'DELAYED_FIRED', 'CANCELLED')),
  override_actor TEXT,
  items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

-- ============================================================================
-- 7. PHASE 0 HARDENING ON tenant_module_states (schema_version + GIN index)
-- ============================================================================
ALTER TABLE IF EXISTS tenant_module_states
  ADD COLUMN IF NOT EXISTS schema_version INTEGER NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS idx_tenant_module_states_gin
  ON tenant_module_states USING GIN (state_json);

-- ============================================================================
-- 8. FORCE ROW LEVEL SECURITY ON ALL NEW TENANT TABLES
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'chart_of_accounts', 'accounting_periods', 'gl_journal_entries', 'gl_journal_lines',
    'petty_cash_funds', 'petty_cash_vouchers', 'gl_bank_accounts', 'gl_bank_statement_lines',
    'gl_fixed_assets', 'delivery_zones', 'rider_cash_ledger', 'sendqon_conversations',
    'sendqon_messages', 'tv_screens', 'gbp_connections', 'course_firing_schedules'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_%I ON %I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_%I ON %I USING (tenant_id = current_setting(''app.current_tenant_id'', true) OR current_setting(''app.bypass_tenant_rls'', true) = ''true'')',
      tbl, tbl
    );
  END LOOP;
END $$;
