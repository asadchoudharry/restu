-- =============================================================================
-- Migration 010: Production Security Hardening, Uniform Forced PostgreSQL RLS,
-- Durable Auth/Rate-Limit/Queue State & 64-Bit Financial Integrity
-- Strictly additive & idempotent. Never drops existing tables or historical data.
-- =============================================================================

-- ── 1. Ensure Core Application Tables Exist (Safe on Fresh PostgreSQL 16 DBs) ──

CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  branch_name TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'PKR',
  package_tier TEXT NOT NULL DEFAULT 'SCALE',
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  is_sandbox BOOLEAN NOT NULL DEFAULT FALSE,
  onboarded BOOLEAN NOT NULL DEFAULT TRUE,
  monthly_mrr_pkr INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS app_users (
  id SERIAL PRIMARY KEY,
  uid TEXT UNIQUE,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'OWNER',
  pin_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tenant_snapshots (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  version INTEGER NOT NULL DEFAULT 1,
  state_json JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS orders_ledger (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_number TEXT NOT NULL,
  channel TEXT NOT NULL,
  status TEXT NOT NULL,
  subtotal_paisa BIGINT NOT NULL DEFAULT 0,
  discount_paisa BIGINT NOT NULL DEFAULT 0,
  tax_paisa BIGINT NOT NULL DEFAULT 0,
  tip_paisa BIGINT NOT NULL DEFAULT 0,
  total_paisa BIGINT NOT NULL DEFAULT 0,
  tax_rate_label TEXT NOT NULL DEFAULT '16%',
  fiscal_invoice_no TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS journal_entries (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  reference TEXT NOT NULL,
  source_module TEXT NOT NULL,
  description TEXT NOT NULL,
  lines_json JSONB NOT NULL,
  total_debit_paisa BIGINT NOT NULL DEFAULT 0,
  total_credit_paisa BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sendqon_outbox (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  recipient_phone TEXT NOT NULL,
  recipient_name TEXT NOT NULL,
  category TEXT NOT NULL,
  message_body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'QUEUED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'INFO',
  requested_by_id TEXT,
  requested_by_name TEXT,
  requested_by_role TEXT,
  approved_by_id TEXT,
  approved_by_name TEXT,
  approved_by_role TEXT,
  override_type TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL,
  status_code INTEGER NOT NULL DEFAULT 200,
  response_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  external_event_id TEXT NOT NULL,
  signature_verified BOOLEAN NOT NULL DEFAULT FALSE,
  payload_json JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'PROCESSED',
  error_message TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS branch_integrations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL,
  category TEXT NOT NULL,
  endpoint_url TEXT NOT NULL DEFAULT '',
  merchant_id TEXT NOT NULL DEFAULT '',
  encrypted_secret_json JSONB,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'NOT_CONFIGURED',
  last_http_status INTEGER,
  last_error TEXT,
  last_tested_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS zillbill_control_state (
  id TEXT PRIMARY KEY,
  state_json JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS zb_accounts (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  owner_name TEXT NOT NULL DEFAULT '',
  restaurant_name TEXT NOT NULL DEFAULT '',
  slug TEXT UNIQUE,
  auth_provider TEXT NOT NULL DEFAULT 'password',
  password_hash TEXT NOT NULL DEFAULT '',
  master_admin BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS zb_subscriptions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES zb_accounts(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL DEFAULT 'growth',
  status TEXT NOT NULL DEFAULT 'trial',
  sendqon_addon BOOLEAN NOT NULL DEFAULT FALSE,
  monthly_paisa BIGINT NOT NULL,
  trial_ends_at TIMESTAMPTZ NOT NULL,
  current_period_end TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS zb_invoices (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES zb_accounts(id) ON DELETE CASCADE,
  amount_paisa BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unpaid',
  kind TEXT NOT NULL DEFAULT 'initial',
  period_start TIMESTAMPTZ NOT NULL,
  period_end TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS zb_tenants (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES zb_accounts(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'provisioned',
  branch_name TEXT NOT NULL,
  tables_count INTEGER NOT NULL DEFAULT 0,
  menu_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  staff_pin_hash TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS zb_demo_requests (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  business_email TEXT NOT NULL,
  phone TEXT NOT NULL,
  restaurant_name TEXT NOT NULL,
  business_type TEXT NOT NULL DEFAULT '',
  locations INTEGER NOT NULL DEFAULT 1,
  country TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS zb_reminders (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES zb_accounts(id) ON DELETE CASCADE,
  invoice_id TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'queued',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── 2. Durable Rate Limiting & Encrypted Provider OAuth Token Storage ──

CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  bucket_key TEXT PRIMARY KEY,
  hit_count INTEGER NOT NULL DEFAULT 1,
  reset_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_buckets_reset
  ON rate_limit_buckets (reset_at);

CREATE TABLE IF NOT EXISTS provider_oauth_tokens (
  cache_key TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  encrypted_access_token_json JSONB NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_provider_oauth_tokens_tenant
  ON provider_oauth_tokens (tenant_id, provider);

-- ── 3. Durable Worker Lease, Heartbeat, Idempotency & Dead-Letter Queue Columns ──

ALTER TABLE integration_outbox_jobs
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT,
  ADD COLUMN IF NOT EXISTS provider_state TEXT NOT NULL DEFAULT 'JOB_QUEUED',
  ADD COLUMN IF NOT EXISTS locked_by TEXT,
  ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS heartbeat_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dead_lettered_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dead_letter_reason TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_integration_outbox_idempotency
  ON integration_outbox_jobs (tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_integration_outbox_claimable
  ON integration_outbox_jobs (status, next_retry_at, lease_expires_at);

-- ── 4. Upgrade Remaining Legacy 32-Bit Integer Paisa Columns to 64-Bit BIGINT ──

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='orders_ledger' AND column_name='tip_paisa' AND data_type='integer') THEN
    ALTER TABLE orders_ledger ALTER COLUMN tip_paisa TYPE BIGINT;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='orders_ledger' AND column_name='subtotal_paisa' AND data_type='integer') THEN
    ALTER TABLE orders_ledger
      ALTER COLUMN subtotal_paisa TYPE BIGINT,
      ALTER COLUMN discount_paisa TYPE BIGINT,
      ALTER COLUMN tax_paisa TYPE BIGINT,
      ALTER COLUMN total_paisa TYPE BIGINT;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='aggregator_item_mappings' AND column_name='aggregator_gross_price_paisa' AND data_type='integer') THEN
    ALTER TABLE aggregator_item_mappings
      ALTER COLUMN aggregator_gross_price_paisa TYPE BIGINT,
      ALTER COLUMN pos_base_price_paisa TYPE BIGINT;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='aggregator_payout_lines' AND column_name='csv_gross_paisa' AND data_type='integer') THEN
    ALTER TABLE aggregator_payout_lines
      ALTER COLUMN csv_gross_paisa TYPE BIGINT,
      ALTER COLUMN pos_gross_paisa TYPE BIGINT,
      ALTER COLUMN commission_paisa TYPE BIGINT,
      ALTER COLUMN expected_commission_paisa TYPE BIGINT,
      ALTER COLUMN promo_discount_paisa TYPE BIGINT,
      ALTER COLUMN wht_paisa TYPE BIGINT,
      ALTER COLUMN net_payout_paisa TYPE BIGINT,
      ALTER COLUMN compensation_claim_paisa TYPE BIGINT,
      ALTER COLUMN discrepancy_paisa TYPE BIGINT;
  END IF;
END $$;

-- ── 5. Double-Entry Balance Constraint & Immutability Trigger on Posted Journals ──

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_journal_entries_balanced'
  ) THEN
    ALTER TABLE journal_entries
      ADD CONSTRAINT chk_journal_entries_balanced
      CHECK (total_debit_paisa = total_credit_paisa AND total_debit_paisa >= 0);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION prevent_posted_journal_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Posted journal entries are immutable. Record a reversing journal entry instead.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_journal_entries_immutable ON journal_entries;
CREATE TRIGGER trg_journal_entries_immutable
  BEFORE UPDATE OR DELETE ON journal_entries
  FOR EACH ROW
  EXECUTE FUNCTION prevent_posted_journal_mutation();

-- ── 6. Uniform ENABLE + FORCE Row-Level Security Across ALL Tenant-Owned Tables ──
-- Fail-closed policy:
--   - Matches ONLY when app.current_tenant_id is explicitly set (non-empty) and equals tenant_id::text.
--   - Platform-admin maintenance transactions may explicitly set LOCAL app.bypass_tenant_rls = 'platform_admin'.
--   - When neither is set (or unset on a reused pooled connection), 0 rows are returned and writes are denied.

ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenants_rls_isolation ON tenants;
CREATE POLICY tenants_rls_isolation ON tenants
  USING (
    id::text = NULLIF(current_setting('app.current_tenant_id', true), '')
    OR current_setting('app.bypass_tenant_rls', true) = 'platform_admin'
  )
  WITH CHECK (
    id::text = NULLIF(current_setting('app.current_tenant_id', true), '')
    OR current_setting('app.bypass_tenant_rls', true) = 'platform_admin'
  );

DO $$
DECLARE
  tbl TEXT;
  tenant_tables TEXT[] := ARRAY[
    'app_users',
    'tenant_snapshots',
    'orders_ledger',
    'journal_entries',
    'sendqon_outbox',
    'audit_logs',
    'idempotency_keys',
    'webhook_events',
    'branch_integrations',
    'aggregator_connections',
    'aggregator_item_mappings',
    'aggregator_orders',
    'aggregator_payout_batches',
    'aggregator_payout_lines',
    'device_sessions',
    'staff_pin_lockouts',
    'integration_outbox_jobs',
    'fiscal_usin_records',
    'payment_gateway_txns',
    'aggregator_catalog_sync_logs',
    'provider_oauth_tokens',
    'automation_workflows',
    'automation_runs',
    'dynamic_coupons',
    'customer_opt_outs',
    'tenant_branches',
    'tenant_branding_config',
    'payment_slips'
  ];
BEGIN
  FOREACH tbl IN ARRAY tenant_tables LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'tenant_id'
    ) THEN
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
      EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
      EXECUTE format('DROP POLICY IF EXISTS %I ON %I', tbl || '_tenant_rls_policy', tbl);
      EXECUTE format(
        'CREATE POLICY %I ON %I
           USING (
             tenant_id::text = NULLIF(current_setting(''app.current_tenant_id'', true), '''')
             OR current_setting(''app.bypass_tenant_rls'', true) = ''platform_admin''
           )
           WITH CHECK (
             tenant_id::text = NULLIF(current_setting(''app.current_tenant_id'', true), '''')
             OR current_setting(''app.bypass_tenant_rls'', true) = ''platform_admin''
           )',
        tbl || '_tenant_rls_policy',
        tbl
      );
    END IF;
  END LOOP;
END $$;
