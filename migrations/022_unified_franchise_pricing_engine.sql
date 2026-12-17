-- ============================================================================
-- Migration 022: Unified Franchise & Branch Pricing Engine
-- Date: 2026-12-17
-- ============================================================================
-- Guarantees:
--   1. Strictly additive, idempotent, forward-only (does NOT modify 019/020/021)
--   2. Composite tenant-scoped primary keys (tenant_id, ...) on every table
--   3. Canonical FORCE ROW LEVEL SECURITY using app.current_tenant_id +
--      unified bypass sentinel IN ('platform_admin', 'on') + explicit WITH CHECK
--   4. Immutable order_price_snapshots & unified_pricing_audit_log protected
--      by BEFORE UPDATE OR DELETE and BEFORE TRUNCATE triggers
--   5. Enum values mirror the pricing engine exactly (scope 'HQ', tax_mode
--      'TAX_EXCLUSIVE'/'TAX_INCLUSIVE', status 'EXPIRED', rounding UP_100/
--      DOWN_100) — aligned 2026-12-17 before first application anywhere, so
--      future SQL write-through needs no translation layer. Engine state is
--      JSONB (DurableTenantStore) until that separately-tested step; these
--      tables are schema-ahead and unused, NOT a second source of truth.
--   6. Least-privilege restu_app grants (REVOKE TRUNCATE; DML-only; INSERT/SELECT
--      only on immutable snapshot & audit tables)
-- ============================================================================

-- 1. TENANT PRICING POLICY & GUARDRAIL DEFAULTS
CREATE TABLE IF NOT EXISTS unified_pricing_policies (
  tenant_id TEXT PRIMARY KEY,
  currency TEXT NOT NULL DEFAULT 'PKR' CHECK (currency IN ('PKR', 'SAR', 'AED', 'KWD', 'BHD', 'GBP')),
  tax_mode TEXT NOT NULL DEFAULT 'TAX_EXCLUSIVE' CHECK (tax_mode IN ('TAX_EXCLUSIVE', 'TAX_INCLUSIVE')),
  tax_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bps >= 0 AND tax_rate_bps <= 5000),
  service_charge_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (service_charge_rate_bps >= 0 AND service_charge_rate_bps <= 3000),
  service_charge_channels_json JSONB NOT NULL DEFAULT '["DINE_IN"]'::jsonb,
  service_charge_taxable BOOLEAN NOT NULL DEFAULT FALSE,
  rounding_mode TEXT NOT NULL DEFAULT 'NONE' CHECK (rounding_mode IN ('NONE', 'NEAREST_100', 'NEAREST_500', 'NEAREST_1000', 'UP_100', 'DOWN_100')),
  default_max_discount_pct NUMERIC(5,2) NOT NULL DEFAULT 20.00 CHECK (default_max_discount_pct >= 0 AND default_max_discount_pct <= 100),
  default_max_markup_pct NUMERIC(5,2) NOT NULL DEFAULT 30.00 CHECK (default_max_markup_pct >= 0 AND default_max_markup_pct <= 200),
  default_min_price_paisa BIGINT NOT NULL DEFAULT 100 CHECK (default_min_price_paisa >= 0),
  max_combined_discount_pct NUMERIC(5,2) NOT NULL DEFAULT 50.00 CHECK (max_combined_discount_pct >= 0 AND max_combined_discount_pct <= 100),
  price_book_version INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. UNIFIED PRICING RULES (HQ Master, Franchise, Branch, Channel, Effective-Dated, Approvals)
CREATE TABLE IF NOT EXISTS unified_pricing_rules (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('HQ', 'FRANCHISE', 'BRANCH')),
  franchise_id TEXT,
  branch_id TEXT,
  channel TEXT NOT NULL DEFAULT 'ALL' CHECK (channel IN ('ALL', 'DINE_IN', 'TAKEAWAY', 'DELIVERY', 'ONLINE_DIRECT', 'AGGREGATOR', 'FOODPANDA', 'VIP_LOUNGE')),
  target_type TEXT NOT NULL CHECK (target_type IN ('ITEM', 'VARIANT', 'MODIFIER', 'COMBO', 'CATEGORY', 'ALL')),
  target_id TEXT NOT NULL,
  rule_type TEXT NOT NULL CHECK (rule_type IN ('INHERIT', 'OVERRIDE', 'PERCENT_ADJUST', 'ABSOLUTE_ADJUST')),
  value_num NUMERIC(14,2) NOT NULL DEFAULT 0,
  effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  effective_to TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PENDING_APPROVAL', 'REJECTED', 'EXPIRED')),
  guardrail_breach_reason TEXT,
  requested_by TEXT NOT NULL,
  approved_by TEXT,
  approved_at TIMESTAMPTZ,
  rejected_by TEXT,
  rejection_reason TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_upr_effective_window CHECK (effective_to IS NULL OR effective_to > effective_from),
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_upr_lookup
  ON unified_pricing_rules (tenant_id, status, scope, target_type, target_id, channel);

CREATE INDEX IF NOT EXISTS idx_upr_pending
  ON unified_pricing_rules (tenant_id, created_at DESC)
  WHERE status = 'PENDING_APPROVAL';

-- 3. UNIFIED PROMOTIONS & DISCOUNTS (Item/Order Level, Exclusive vs Stackable Precedence)
CREATE TABLE IF NOT EXISTS unified_pricing_promotions (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('ITEM', 'ORDER')),
  stacking_mode TEXT NOT NULL DEFAULT 'EXCLUSIVE' CHECK (stacking_mode IN ('EXCLUSIVE', 'STACKABLE')),
  priority INTEGER NOT NULL DEFAULT 100,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('PERCENT', 'FLAT_PAISA')),
  discount_value NUMERIC(14,2) NOT NULL CHECK (discount_value > 0),
  max_discount_paisa BIGINT NOT NULL DEFAULT 0 CHECK (max_discount_paisa >= 0),
  min_order_subtotal_paisa BIGINT NOT NULL DEFAULT 0 CHECK (min_order_subtotal_paisa >= 0),
  channels_json JSONB NOT NULL DEFAULT '["ALL"]'::jsonb,
  branch_ids_json JSONB NOT NULL DEFAULT '["ALL"]'::jsonb,
  target_ids_json JSONB NOT NULL DEFAULT '["ALL"]'::jsonb,
  effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  effective_to TIMESTAMPTZ,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_upp_tenant_code
  ON unified_pricing_promotions (tenant_id, code);

-- 4. IMMUTABLE ORDER / INVOICE PRICE SNAPSHOTS (Historical Orders Never Mutate)
CREATE TABLE IF NOT EXISTS order_price_snapshots (
  tenant_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  invoice_id TEXT,
  branch_id TEXT NOT NULL,
  franchise_id TEXT,
  channel TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'PKR',
  price_book_version INTEGER NOT NULL DEFAULT 1,
  gross_subtotal_paisa BIGINT NOT NULL CHECK (gross_subtotal_paisa >= 0),
  total_discount_paisa BIGINT NOT NULL DEFAULT 0 CHECK (total_discount_paisa >= 0),
  tax_mode TEXT NOT NULL CHECK (tax_mode IN ('TAX_EXCLUSIVE', 'TAX_INCLUSIVE')),
  tax_paisa BIGINT NOT NULL DEFAULT 0 CHECK (tax_paisa >= 0),
  service_charge_paisa BIGINT NOT NULL DEFAULT 0 CHECK (service_charge_paisa >= 0),
  delivery_fee_paisa BIGINT NOT NULL DEFAULT 0 CHECK (delivery_fee_paisa >= 0),
  rounding_adjustment_paisa BIGINT NOT NULL DEFAULT 0,
  grand_total_paisa BIGINT NOT NULL CHECK (grand_total_paisa >= 0),
  snapshot_hash TEXT NOT NULL,
  snapshot_json JSONB NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, order_id)
);

CREATE INDEX IF NOT EXISTS idx_ops_tenant_branch_date
  ON order_price_snapshots (tenant_id, branch_id, created_at DESC);

-- 5. APPEND-ONLY PRICING AUDIT LOG (Who Changed What and When)
CREATE TABLE IF NOT EXISTS unified_pricing_audit_log (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  branch_scope TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_json JSONB,
  after_json JSONB,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_upal_tenant_created
  ON unified_pricing_audit_log (tenant_id, created_at DESC);

-- 6. IMMUTABILITY & NO-TRUNCATE TRIGGERS ON SNAPSHOTS & AUDIT LOG
CREATE OR REPLACE FUNCTION prevent_pricing_immutable_mutation() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'TRUNCATE is forbidden on immutable pricing table %', TG_TABLE_NAME;
  END IF;
  RAISE EXCEPTION 'Immutable pricing table % does not permit % operations', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_order_price_snapshots_immutable ON order_price_snapshots;
CREATE TRIGGER trg_order_price_snapshots_immutable
  BEFORE UPDATE OR DELETE ON order_price_snapshots
  FOR EACH ROW EXECUTE FUNCTION prevent_pricing_immutable_mutation();

DROP TRIGGER IF EXISTS trg_order_price_snapshots_no_truncate ON order_price_snapshots;
CREATE TRIGGER trg_order_price_snapshots_no_truncate
  BEFORE TRUNCATE ON order_price_snapshots
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_pricing_immutable_mutation();

DROP TRIGGER IF EXISTS trg_pricing_audit_log_immutable ON unified_pricing_audit_log;
CREATE TRIGGER trg_pricing_audit_log_immutable
  BEFORE UPDATE OR DELETE ON unified_pricing_audit_log
  FOR EACH ROW EXECUTE FUNCTION prevent_pricing_immutable_mutation();

DROP TRIGGER IF EXISTS trg_pricing_audit_log_no_truncate ON unified_pricing_audit_log;
CREATE TRIGGER trg_pricing_audit_log_no_truncate
  BEFORE TRUNCATE ON unified_pricing_audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_pricing_immutable_mutation();

-- 7. CANONICAL FORCE ROW LEVEL SECURITY ON ALL 5 NEW TABLES
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'unified_pricing_policies',
    'unified_pricing_rules',
    'unified_pricing_promotions',
    'order_price_snapshots',
    'unified_pricing_audit_log'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_%I ON %I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_%I ON %I ' ||
      'USING (tenant_id = current_setting(''app.current_tenant_id'', true) OR current_setting(''app.bypass_tenant_rls'', true) IN (''platform_admin'', ''on'')) ' ||
      'WITH CHECK (tenant_id = current_setting(''app.current_tenant_id'', true) OR current_setting(''app.bypass_tenant_rls'', true) IN (''platform_admin'', ''on''))',
      tbl, tbl
    );
  END LOOP;
END $$;

-- 8. LEAST-PRIVILEGE RUNTIME ROLE GRANTS (restu_app)
DO $$
DECLARE
  tbl TEXT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restu_app') THEN
    RETURN;
  END IF;

  FOREACH tbl IN ARRAY ARRAY[
    'unified_pricing_policies',
    'unified_pricing_rules',
    'unified_pricing_promotions'
  ]
  LOOP
    EXECUTE format('REVOKE TRUNCATE ON TABLE %I FROM restu_app', tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I TO restu_app', tbl);
  END LOOP;

  -- Append-only immutable tables: SELECT & INSERT only (no UPDATE, DELETE, or TRUNCATE)
  FOREACH tbl IN ARRAY ARRAY[
    'order_price_snapshots',
    'unified_pricing_audit_log'
  ]
  LOOP
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON TABLE %I FROM restu_app', tbl);
    EXECUTE format('GRANT SELECT, INSERT ON TABLE %I TO restu_app', tbl);
  END LOOP;
END $$;
