-- Migration 014: Normalized Transactional POS Tables (Phase 3)
-- Provides relational, RLS-enforced tables for POS orders, order items, payments,
-- double-entry accounting journals (Dr = Cr enforced at DB level), and stock movements.

CREATE TABLE IF NOT EXISTS pos_orders (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  order_number TEXT NOT NULL,
  channel TEXT NOT NULL,
  status TEXT NOT NULL,
  table_id TEXT,
  customer_id TEXT,
  subtotal_paisa BIGINT NOT NULL DEFAULT 0,
  discount_paisa BIGINT NOT NULL DEFAULT 0,
  tax_paisa BIGINT NOT NULL DEFAULT 0,
  service_charge_paisa BIGINT NOT NULL DEFAULT 0,
  tip_paisa BIGINT NOT NULL DEFAULT 0,
  total_paisa BIGINT NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_pos_orders_tenant_created
  ON pos_orders (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pos_orders_tenant_status
  ON pos_orders (tenant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS pos_order_items (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  menu_item_id TEXT NOT NULL,
  name TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_price_paisa BIGINT NOT NULL,
  line_total_paisa BIGINT NOT NULL,
  modifiers_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES pos_orders (tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_pos_order_items_tenant_order
  ON pos_order_items (tenant_id, order_id);

CREATE TABLE IF NOT EXISTS pos_payments (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  method TEXT NOT NULL,
  amount_paisa BIGINT NOT NULL CHECK (amount_paisa >= 0),
  reference TEXT,
  status TEXT NOT NULL DEFAULT 'CAPTURED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES pos_orders (tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_pos_payments_tenant_order
  ON pos_payments (tenant_id, order_id);

CREATE TABLE IF NOT EXISTS pos_accounting_journals (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  entry_date DATE NOT NULL,
  reference TEXT NOT NULL,
  description TEXT NOT NULL,
  total_debit_paisa BIGINT NOT NULL CHECK (total_debit_paisa >= 0),
  total_credit_paisa BIGINT NOT NULL CHECK (total_credit_paisa >= 0),
  lines_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_pos_journals_balanced CHECK (total_debit_paisa = total_credit_paisa)
);

CREATE INDEX IF NOT EXISTS idx_pos_journals_tenant_date
  ON pos_accounting_journals (tenant_id, entry_date DESC);

CREATE TABLE IF NOT EXISTS pos_stock_movements (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  ingredient_id TEXT NOT NULL,
  warehouse_id TEXT NOT NULL DEFAULT 'wh-kitchen',
  delta_qty NUMERIC(14, 4) NOT NULL,
  reason TEXT NOT NULL,
  reference_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_pos_stock_movements_tenant_ing
  ON pos_stock_movements (tenant_id, ingredient_id, created_at DESC);

-- Enforce FORCE ROW LEVEL SECURITY across all 5 normalized POS tables
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'pos_orders',
    'pos_order_items',
    'pos_payments',
    'pos_accounting_journals',
    'pos_stock_movements'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I_tenant_isolation ON %I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY %I_tenant_isolation ON %I
         USING (tenant_id = current_setting(''app.current_tenant_id'', true) OR current_setting(''app.bypass_tenant_rls'', true) = ''on'')
         WITH CHECK (tenant_id = current_setting(''app.current_tenant_id'', true) OR current_setting(''app.bypass_tenant_rls'', true) = ''on'')',
      tbl, tbl
    );
  END LOOP;
END $$;
