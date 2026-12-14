-- Migration 011: Multi-Warehouse ERP (Main Warehouse <-> Kitchen Warehouse),
-- Central Kitchen Batch Production, FEFO Inventory Lots, Vendor Contracts & RTV,
-- Persistent Print Spooler, and Accounting Period Locks with strict PostgreSQL RLS.

CREATE TABLE IF NOT EXISTS warehouses (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('MAIN_WAREHOUSE', 'COLD_STORAGE', 'FREEZER', 'KITCHEN_STORE', 'BAR_STORE', 'CENTRAL_COMMISSARY')),
  temperature_zone TEXT NOT NULL DEFAULT 'AMBIENT',
  is_default_main BOOLEAN NOT NULL DEFAULT FALSE,
  is_default_kitchen BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, code)
);

CREATE TABLE IF NOT EXISTS warehouse_stock_balances (
  tenant_id TEXT NOT NULL,
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  ingredient_id TEXT NOT NULL,
  qty_on_hand NUMERIC(14, 3) NOT NULL DEFAULT 0 CHECK (qty_on_hand >= 0),
  par_level NUMERIC(14, 3) NOT NULL DEFAULT 0,
  reorder_point NUMERIC(14, 3) NOT NULL DEFAULT 0,
  avg_cost_paisa BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, warehouse_id, ingredient_id)
);

CREATE TABLE IF NOT EXISTS warehouse_transfers (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  transfer_no TEXT NOT NULL,
  from_warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  to_warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  kind TEXT NOT NULL CHECK (kind IN ('KITCHEN_REQUISITION', 'INTER_BRANCH', 'RETURN_TO_MAIN')),
  status TEXT NOT NULL CHECK (status IN ('REQUESTED', 'ISSUED_IN_TRANSIT', 'RECEIVED', 'CANCELLED')),
  lines_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_value_paisa BIGINT NOT NULL DEFAULT 0,
  transit_variance_paisa BIGINT NOT NULL DEFAULT 0,
  journal_id TEXT,
  requested_by TEXT NOT NULL,
  issued_by TEXT,
  received_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  issued_at TIMESTAMPTZ,
  received_at TIMESTAMPTZ,
  UNIQUE (tenant_id, transfer_no)
);

CREATE TABLE IF NOT EXISTS inventory_batches (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  warehouse_id TEXT REFERENCES warehouses(id),
  ingredient_id TEXT NOT NULL,
  lot_number TEXT NOT NULL,
  qty_remaining NUMERIC(14, 3) NOT NULL DEFAULT 0 CHECK (qty_remaining >= 0),
  unit TEXT NOT NULL,
  expiry_date DATE NOT NULL,
  unit_cost_paisa BIGINT NOT NULL DEFAULT 0,
  grn_number TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_inventory_batches_fefo
  ON inventory_batches (tenant_id, ingredient_id, expiry_date ASC);

CREATE TABLE IF NOT EXISTS production_batches (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  batch_no TEXT NOT NULL,
  output_name TEXT NOT NULL,
  output_ingredient_id TEXT,
  source_warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  output_warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  inputs_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  output_qty NUMERIC(14, 3) NOT NULL,
  output_unit TEXT NOT NULL,
  unit_cost_paisa BIGINT NOT NULL DEFAULT 0,
  total_cost_paisa BIGINT NOT NULL DEFAULT 0,
  lot_number TEXT NOT NULL,
  expiry_date DATE NOT NULL,
  journal_id TEXT,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, batch_no)
);

CREATE TABLE IF NOT EXISTS vendor_rate_contracts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  supplier_name TEXT NOT NULL,
  ingredient_id TEXT NOT NULL,
  contracted_rate_paisa BIGINT NOT NULL CHECK (contracted_rate_paisa >= 0),
  max_variance_pct NUMERIC(5, 2) NOT NULL DEFAULT 5.00,
  valid_until DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rtv_debit_notes (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  rtv_number TEXT NOT NULL,
  supplier_name TEXT NOT NULL,
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  ingredient_id TEXT NOT NULL,
  ingredient_name TEXT NOT NULL,
  qty NUMERIC(14, 3) NOT NULL CHECK (qty > 0),
  unit TEXT NOT NULL,
  unit_rate_paisa BIGINT NOT NULL,
  total_paisa BIGINT NOT NULL,
  reason TEXT NOT NULL,
  journal_id TEXT,
  authorized_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, rtv_number)
);

CREATE TABLE IF NOT EXISTS hardware_print_spooler (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  label TEXT NOT NULL,
  host TEXT NOT NULL,
  port INTEGER NOT NULL DEFAULT 9100,
  bytes_base64 TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('QUEUED', 'PRINTED', 'FAILED', 'FALLBACK_OS', 'DEAD_LETTER')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  last_error TEXT,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS accounting_period_locks (
  tenant_id TEXT PRIMARY KEY,
  locked_through_date DATE NOT NULL,
  locked_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
DECLARE
  tbl TEXT;
  new_tenant_tables TEXT[] := ARRAY[
    'warehouses',
    'warehouse_stock_balances',
    'warehouse_transfers',
    'inventory_batches',
    'production_batches',
    'vendor_rate_contracts',
    'rtv_debit_notes',
    'hardware_print_spooler',
    'accounting_period_locks'
  ];
BEGIN
  FOREACH tbl IN ARRAY new_tenant_tables LOOP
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
