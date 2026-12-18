-- Migration 033: Phase 01 Shift Management, Drawer Leases, Tender Reconciliation & Business Days
-- Additive, forward-only, zero destructive DDL, FORCE RLS + guarded restu_app grants.
-- Existing historical shifts and JSONB snapshots remain untouched and readable.

-- 1. Business Days (branch timezone, across-midnight cut-off, auto-close state & review tasks)
CREATE TABLE IF NOT EXISTS business_days (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  business_date DATE NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Asia/Karachi',
  cutoff_time TEXT NOT NULL DEFAULT '04:00',
  state TEXT NOT NULL DEFAULT 'OPEN' CHECK (state IN ('OPEN', 'PENDING_REVIEW', 'CLOSED')),
  auto_close_policy TEXT NOT NULL DEFAULT 'REVIEW_ON_BLOCKER',
  sealed_shift_count INTEGER NOT NULL DEFAULT 0,
  combined_gross_paisa BIGINT NOT NULL DEFAULT 0,
  combined_net_paisa BIGINT NOT NULL DEFAULT 0,
  review_tasks_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, branch_id, business_date)
);

CREATE INDEX IF NOT EXISTS idx_business_days_tenant_branch_date
  ON business_days (tenant_id, branch_id, business_date DESC);

-- 2. Drawer Assignments & Exclusive Leases (one active cashier per drawer & one active drawer per cashier per branch)
CREATE TABLE IF NOT EXISTS drawer_assignments (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  drawer_name TEXT NOT NULL,
  cashier_id TEXT NOT NULL,
  cashier_name TEXT NOT NULL,
  terminal_id TEXT NOT NULL DEFAULT 'Counter-01',
  shift_id TEXT,
  lease_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'RELEASED', 'EXPIRED', 'REVOKED')),
  leased_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ,
  released_at TIMESTAMPTZ,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, lease_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_drawer_assignments_active_drawer
  ON drawer_assignments (tenant_id, branch_id, drawer_name)
  WHERE status = 'ACTIVE';

CREATE UNIQUE INDEX IF NOT EXISTS uq_drawer_assignments_active_cashier
  ON drawer_assignments (tenant_id, branch_id, cashier_id)
  WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_drawer_assignments_tenant_branch_status
  ON drawer_assignments (tenant_id, branch_id, status);

-- 3. Tender Reconciliation Records (Card, Raast, Foodpanda, JazzCash, EasyPaisa)
CREATE TABLE IF NOT EXISTS shift_reconciliation_records (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  shift_id TEXT NOT NULL,
  shift_number INTEGER NOT NULL,
  method TEXT NOT NULL,
  expected_paisa BIGINT NOT NULL,
  declared_paisa BIGINT NOT NULL,
  variance_paisa BIGINT NOT NULL,
  commission_paisa BIGINT NOT NULL DEFAULT 0,
  net_settlement_paisa BIGINT NOT NULL DEFAULT 0,
  settlement_ref TEXT,
  journal_id TEXT,
  reconciled_by TEXT NOT NULL,
  approved_by TEXT,
  reconciled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, shift_id, method)
);

CREATE INDEX IF NOT EXISTS idx_shift_recon_tenant_shift
  ON shift_reconciliation_records (tenant_id, shift_id);

-- 4. Non-Sealing Repeatable X-Read Snapshots
CREATE TABLE IF NOT EXISTS shift_x_read_snapshots (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  shift_id TEXT NOT NULL,
  shift_number INTEGER NOT NULL,
  read_number INTEGER NOT NULL,
  generated_by TEXT NOT NULL,
  generated_role TEXT NOT NULL,
  snapshot_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, shift_id, read_number)
);

CREATE INDEX IF NOT EXISTS idx_shift_x_read_tenant_shift
  ON shift_x_read_snapshots (tenant_id, shift_id, read_number DESC);

-- 5. Offline Shift Events & Conflict Review Queue (Idempotent by tenant_id + event_id)
CREATE TABLE IF NOT EXISTS shift_offline_sync_events (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  device_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('OFFLINE_SHIFT_OPEN', 'OFFLINE_CASH_MOVEMENT', 'OFFLINE_NO_SALE', 'OFFLINE_PROVISIONAL_CLOSE')),
  shift_id TEXT,
  lease_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'SYNCED' CHECK (status IN ('SYNCED', 'PROVISIONAL_CLOSED', 'CONFLICT_PENDING_REVIEW', 'RESOLVED')),
  conflict_reason TEXT,
  payload_json JSONB NOT NULL,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, event_id)
);

CREATE INDEX IF NOT EXISTS idx_shift_offline_sync_tenant_status
  ON shift_offline_sync_events (tenant_id, branch_id, status, synced_at DESC);

-- ============================================================================
-- Enable & Force Row-Level Security (FORCE RLS) + Tenant Isolation Policies
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
  all_tables TEXT[] := ARRAY[
    'business_days',
    'drawer_assignments',
    'shift_reconciliation_records',
    'shift_x_read_snapshots',
    'shift_offline_sync_events'
  ];
BEGIN
  FOREACH tbl IN ARRAY all_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I;', tbl || '_tenant_isolation', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (tenant_id = current_setting(''app.current_tenant_id'', true) OR current_setting(''app.platform_bypass'', true) IN (''platform_admin'', ''on'')) WITH CHECK (tenant_id = current_setting(''app.current_tenant_id'', true) OR current_setting(''app.platform_bypass'', true) IN (''platform_admin'', ''on''));',
      tbl || '_tenant_isolation', tbl
    );
  END LOOP;
END $$;

-- ============================================================================
-- Guarded restu_app grants + REVOKE TRUNCATE, DELETE (provisioning-safe)
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
  all_tables TEXT[] := ARRAY[
    'business_days',
    'drawer_assignments',
    'shift_reconciliation_records',
    'shift_x_read_snapshots',
    'shift_offline_sync_events'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restu_app') THEN
    FOREACH tbl IN ARRAY all_tables LOOP
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO restu_app;', tbl);
      EXECUTE format('REVOKE TRUNCATE, DELETE ON %I FROM restu_app;', tbl);
    END LOOP;
  END IF;
END $$;
