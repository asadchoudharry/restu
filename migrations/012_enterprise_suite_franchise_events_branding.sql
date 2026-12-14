-- Migration 012: Enterprise Suite — Franchise Branches, Event/Banquet Bookings,
-- Business Profile & Without-Tax/Receipt Branding, Gift Card Liability Registry, and Offline LAN Sync Log.

CREATE TABLE IF NOT EXISTS franchise_branches (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_code TEXT NOT NULL,
  branch_name TEXT NOT NULL,
  city TEXT NOT NULL,
  is_franchise BOOLEAN NOT NULL DEFAULT FALSE,
  franchisee_name TEXT,
  royalty_pct NUMERIC(5, 2) NOT NULL DEFAULT 0,
  marketing_fund_pct NUMERIC(5, 2) NOT NULL DEFAULT 0,
  tax_mode TEXT NOT NULL DEFAULT 'GST_DUAL' CHECK (tax_mode IN ('NONE', 'GST_DUAL', 'VAT_FLAT')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, branch_code)
);

CREATE TABLE IF NOT EXISTS event_bookings (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  event_number TEXT NOT NULL,
  client_name TEXT NOT NULL,
  client_phone TEXT NOT NULL,
  event_type TEXT NOT NULL,
  venue_hall TEXT NOT NULL,
  event_date DATE NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  guest_count INTEGER NOT NULL CHECK (guest_count > 0),
  price_per_head_paisa BIGINT NOT NULL DEFAULT 0,
  total_package_paisa BIGINT NOT NULL DEFAULT 0,
  advance_paid_paisa BIGINT NOT NULL DEFAULT 0,
  balance_due_paisa BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('INQUIRY', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')),
  menu_notes TEXT,
  journal_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, event_number)
);

CREATE TABLE IF NOT EXISTS business_profiles (
  tenant_id TEXT PRIMARY KEY,
  profile_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS offline_lan_sync_log (
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  terminal_id TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, idempotency_key)
);

DO $$
DECLARE
  tbl TEXT;
  suite_tables TEXT[] := ARRAY[
    'franchise_branches',
    'event_bookings',
    'business_profiles',
    'offline_lan_sync_log'
  ];
BEGIN
  FOREACH tbl IN ARRAY suite_tables LOOP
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
  END LOOP;
END $$;
