-- ============================================================================
-- Migration 023: Pricing Engine Integration Closure (Phase 01)
-- Date: 2026-12-17
-- ============================================================================
-- Guarantees:
--   1. Strictly additive, idempotent, forward-only (019/020/021/022 untouched)
--   2. Aligns unified_pricing_promotions.discount_type with engine canonical
--      values ('PERCENT_BPS', 'FIXED_PAISA') while retaining backwards-compatible
--      ('PERCENT', 'FLAT_PAISA') via NOT VALID + VALIDATE CONSTRAINT
--   3. Allows auto-applied promotions without coupon codes (nullable code +
--      partial unique index WHERE code IS NOT NULL) and adds scope/channel columns
--   4. Adds missing rule metadata columns (priority, notes, requested_by_role)
--   5. Adds pricing_terminal_bundle_acks for offline POS bundle version/checksum
--      acknowledgement and Last-Known-Good (LKG) telemetry
--   6. Canonical FORCE ROW LEVEL SECURITY (app.current_tenant_id + unified
--      bypass sentinel IN ('platform_admin', 'on') + explicit WITH CHECK) and
--      guarded least-privilege restu_app grants (REVOKE TRUNCATE)
-- ============================================================================

-- 1. ADDITIVE METADATA COLUMNS ON unified_pricing_rules
ALTER TABLE IF EXISTS unified_pricing_rules
  ADD COLUMN IF NOT EXISTS scope_id TEXT NOT NULL DEFAULT 'HQ',
  ADD COLUMN IF NOT EXISTS priority INTEGER NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS requested_by_role TEXT,
  ADD COLUMN IF NOT EXISTS notes TEXT;

-- 2. ALIGN unified_pricing_promotions (ENUMS, NULLABLE CODE, SCOPE/CHANNEL)
ALTER TABLE IF EXISTS unified_pricing_promotions
  ADD COLUMN IF NOT EXISTS scope_type TEXT NOT NULL DEFAULT 'HQ',
  ADD COLUMN IF NOT EXISTS scope_id TEXT NOT NULL DEFAULT 'HQ',
  ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'ALL',
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Drop NOT NULL on code so auto-applied promotions (code IS NULL) persist cleanly
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'unified_pricing_promotions'
      AND column_name = 'code'
      AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE unified_pricing_promotions ALTER COLUMN code DROP NOT NULL;
  END IF;
END $$;

-- Replace full unique index on (tenant_id, code) with partial unique index WHERE code IS NOT NULL
DROP INDEX IF EXISTS uq_upp_tenant_code;
CREATE UNIQUE INDEX IF NOT EXISTS uq_upp_tenant_code_nonnull
  ON unified_pricing_promotions (tenant_id, code)
  WHERE code IS NOT NULL;

-- Expand discount_type CHECK safely (NOT VALID + VALIDATE) to accept engine canonical & legacy values
DO $$
DECLARE
  v_conname TEXT;
  v_has_canonical BOOLEAN := FALSE;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'unified_pricing_promotions'
  ) THEN
    RETURN;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'unified_pricing_promotions'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) LIKE '%PERCENT_BPS%'
      AND pg_get_constraintdef(c.oid) LIKE '%FIXED_PAISA%'
  ) INTO v_has_canonical;

  IF v_has_canonical THEN
    RETURN;
  END IF;

  FOR v_conname IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'unified_pricing_promotions'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) LIKE '%discount_type%'
  LOOP
    EXECUTE format('ALTER TABLE unified_pricing_promotions DROP CONSTRAINT IF EXISTS %I', v_conname);
  END LOOP;

  ALTER TABLE unified_pricing_promotions
    ADD CONSTRAINT chk_upp_discount_type
    CHECK (discount_type IN ('PERCENT_BPS', 'FIXED_PAISA', 'PERCENT', 'FLAT_PAISA'))
    NOT VALID;

  ALTER TABLE unified_pricing_promotions
    VALIDATE CONSTRAINT chk_upp_discount_type;
END $$;

-- Scope type & channel checks on unified_pricing_promotions (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'unified_pricing_promotions' AND c.conname = 'chk_upp_scope_type'
  ) THEN
    ALTER TABLE unified_pricing_promotions
      ADD CONSTRAINT chk_upp_scope_type
      CHECK (scope_type IN ('HQ', 'FRANCHISE', 'BRANCH'))
      NOT VALID;
    ALTER TABLE unified_pricing_promotions VALIDATE CONSTRAINT chk_upp_scope_type;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'unified_pricing_promotions' AND c.conname = 'chk_upp_channel'
  ) THEN
    ALTER TABLE unified_pricing_promotions
      ADD CONSTRAINT chk_upp_channel
      CHECK (channel IN ('ALL', 'DINE_IN', 'TAKEAWAY', 'DELIVERY', 'ONLINE_DIRECT', 'AGGREGATOR', 'FOODPANDA', 'VIP_LOUNGE'))
      NOT VALID;
    ALTER TABLE unified_pricing_promotions VALIDATE CONSTRAINT chk_upp_channel;
  END IF;
END $$;

-- 3. OFFLINE / LAN TERMINAL BUNDLE ACKNOWLEDGEMENTS TABLE
CREATE TABLE IF NOT EXISTS pricing_terminal_bundle_acks (
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  terminal_id TEXT NOT NULL,
  franchise_id TEXT,
  bundle_version INTEGER NOT NULL CHECK (bundle_version >= 1),
  bundle_checksum_sha256 TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'PKR' CHECK (currency IN ('PKR', 'SAR', 'AED', 'KWD', 'BHD', 'GBP')),
  fiscal_tax_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (fiscal_tax_rate_bps >= 0 AND fiscal_tax_rate_bps <= 5000),
  effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ACTIVATED', 'FALLBACK_LKG', 'REJECTED_CORRUPT', 'REJECTED_EXPIRED')),
  detail_message TEXT,
  activated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_reconciled_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, branch_id, terminal_id)
);

CREATE INDEX IF NOT EXISTS idx_ptba_tenant_branch_updated
  ON pricing_terminal_bundle_acks (tenant_id, branch_id, updated_at DESC);

-- 4. CANONICAL FORCE ROW LEVEL SECURITY ON pricing_terminal_bundle_acks
ALTER TABLE pricing_terminal_bundle_acks ENABLE ROW LEVEL SECURITY;
ALTER TABLE pricing_terminal_bundle_acks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_pricing_terminal_bundle_acks ON pricing_terminal_bundle_acks;
CREATE POLICY tenant_isolation_pricing_terminal_bundle_acks
  ON pricing_terminal_bundle_acks
  USING (
    tenant_id = current_setting('app.current_tenant_id', true)
    OR current_setting('app.bypass_tenant_rls', true) IN ('platform_admin', 'on')
  )
  WITH CHECK (
    tenant_id = current_setting('app.current_tenant_id', true)
    OR current_setting('app.bypass_tenant_rls', true) IN ('platform_admin', 'on')
  );

-- 5. LEAST-PRIVILEGE RUNTIME ROLE GRANTS (restu_app)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restu_app') THEN
    RETURN;
  END IF;
  REVOKE TRUNCATE ON TABLE pricing_terminal_bundle_acks FROM restu_app;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE pricing_terminal_bundle_acks TO restu_app;
END $$;
