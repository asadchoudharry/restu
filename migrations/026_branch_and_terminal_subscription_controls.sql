-- Migration 026: Phase 04 — Branch and Terminal Subscription Controls
-- Forward-only, additive, idempotent. Migrations 019-025 remain byte-identical.
-- Canonical RLS: app.current_tenant_id + app.rls_bypass IN ('platform_admin', 'on') + explicit WITH CHECK.

CREATE TABLE IF NOT EXISTS resource_rate_version (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  resource_category TEXT NOT NULL CHECK (
    resource_category IN ('EXTRA_BRANCH', 'FRANCHISE_OUTLET', 'FRANCHISE_HQ', 'TERMINAL_DEVICE', 'HIBERNATION_FEE')
  ),
  version_number INTEGER NOT NULL CHECK (version_number >= 1),
  monthly_price_paisa BIGINT NOT NULL CHECK (monthly_price_paisa >= 0),
  currency TEXT NOT NULL DEFAULT 'PKR',
  effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  effective_to TIMESTAMPTZ NULL,
  created_by TEXT NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, resource_category, version_number)
);

CREATE TABLE IF NOT EXISTS volume_slab (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  resource_category TEXT NOT NULL CHECK (
    resource_category IN ('EXTRA_BRANCH', 'FRANCHISE_OUTLET', 'TERMINAL_DEVICE')
  ),
  pricing_method TEXT NOT NULL CHECK (pricing_method IN ('GRADUATED', 'ALL_UNITS')),
  min_units INTEGER NOT NULL CHECK (min_units >= 1),
  max_units INTEGER NULL CHECK (max_units IS NULL OR max_units >= min_units),
  unit_price_paisa BIGINT NOT NULL CHECK (unit_price_paisa >= 0),
  discount_bps INTEGER NOT NULL DEFAULT 0 CHECK (discount_bps >= 0 AND discount_bps <= 10000),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS branch_archetype (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  archetype_code TEXT NOT NULL CHECK (
    archetype_code IN ('DINE_IN', 'CLOUD_KITCHEN', 'KIOSK', 'COMMISSARY')
  ),
  display_name TEXT NOT NULL,
  monthly_base_paisa BIGINT NOT NULL CHECK (monthly_base_paisa >= 0),
  included_terminals INTEGER NOT NULL DEFAULT 1 CHECK (included_terminals >= 0),
  hibernate_monthly_paisa BIGINT NOT NULL DEFAULT 0 CHECK (hibernate_monthly_paisa >= 0),
  default_modules_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, archetype_code)
);

CREATE TABLE IF NOT EXISTS branch_module (
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  module_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'DISABLED', 'HIBERNATED')),
  monthly_price_paisa BIGINT NOT NULL DEFAULT 0 CHECK (monthly_price_paisa >= 0),
  data_retained BOOLEAN NOT NULL DEFAULT TRUE,
  activated_at TIMESTAMPTZ NULL,
  disabled_at TIMESTAMPTZ NULL,
  updated_by TEXT NOT NULL DEFAULT 'system',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, branch_id, module_key)
);

CREATE TABLE IF NOT EXISTS resource_subscription (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  resource_type TEXT NOT NULL CHECK (resource_type IN ('BRANCH', 'TERMINAL')),
  resource_id TEXT NOT NULL,
  branch_name TEXT NULL,
  archetype_code TEXT NULL CHECK (
    archetype_code IS NULL OR archetype_code IN ('DINE_IN', 'CLOUD_KITCHEN', 'KIOSK', 'COMMISSARY')
  ),
  charge_category TEXT NOT NULL CHECK (
    charge_category IN (
      'INCLUDED_BRANCH',
      'EXTRA_BRANCH',
      'FRANCHISE_OUTLET',
      'HIBERNATED_BRANCH',
      'INCLUDED_TERMINAL',
      'EXTRA_TERMINAL',
      'WAIVED_TERMINAL'
    )
  ),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'HIBERNATION_SCHEDULED', 'HIBERNATED', 'SUSPENDED', 'CLOSED')),
  monthly_rate_paisa BIGINT NOT NULL CHECK (monthly_rate_paisa >= 0),
  currency TEXT NOT NULL DEFAULT 'PKR',
  cycle_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  cycle_end TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
  hibernate_scheduled_at TIMESTAMPTZ NULL,
  hibernated_at TIMESTAMPTZ NULL,
  resumed_at TIMESTAMPTZ NULL,
  pre_hibernate_modules_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, resource_type, resource_id)
);

CREATE TABLE IF NOT EXISTS device_assignment (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  device_fingerprint TEXT NOT NULL,
  terminal_name TEXT NOT NULL,
  device_role TEXT NOT NULL CHECK (device_role IN ('POS_TILL', 'KDS', 'WAITER', 'KIOSK', 'EXPO')),
  branch_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'REASSIGNED', 'DECOMMISSIONED')),
  fee_waived BOOLEAN NOT NULL DEFAULT FALSE,
  waiver_reason TEXT NULL,
  monthly_fee_paisa BIGINT NOT NULL DEFAULT 0 CHECK (monthly_fee_paisa >= 0),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reassigned_at TIMESTAMPTZ NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, device_fingerprint)
);

CREATE TABLE IF NOT EXISTS lifecycle_event (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  resource_type TEXT NOT NULL CHECK (resource_type IN ('BRANCH', 'TERMINAL', 'SUBSCRIPTION', 'CREDIT_NOTE')),
  resource_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS limit_reservation (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  resource_type TEXT NOT NULL CHECK (resource_type IN ('BRANCH', 'TERMINAL')),
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('RESERVED', 'COMMITTED', 'RELEASED', 'EXPIRED')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, resource_type, idempotency_key)
);

CREATE TABLE IF NOT EXISTS credit_note (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  credit_note_number TEXT NOT NULL,
  resource_subscription_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  amount_paisa BIGINT NOT NULL CHECK (amount_paisa >= 0),
  currency TEXT NOT NULL DEFAULT 'PKR',
  period_start TIMESTAMPTZ NOT NULL,
  period_end TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ISSUED', 'APPLIED', 'VOIDED')),
  created_by TEXT NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, credit_note_number),
  FOREIGN KEY (tenant_id, resource_subscription_id)
    REFERENCES resource_subscription (tenant_id, id)
    ON DELETE RESTRICT
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_resource_rate_version_cat ON resource_rate_version (tenant_id, resource_category, version_number DESC);
CREATE INDEX IF NOT EXISTS idx_volume_slab_cat ON volume_slab (tenant_id, resource_category, min_units);
CREATE INDEX IF NOT EXISTS idx_branch_module_branch ON branch_module (tenant_id, branch_id, status);
CREATE INDEX IF NOT EXISTS idx_resource_subscription_status ON resource_subscription (tenant_id, resource_type, status);
CREATE INDEX IF NOT EXISTS idx_device_assignment_branch ON device_assignment (tenant_id, branch_id, status);
CREATE INDEX IF NOT EXISTS idx_lifecycle_event_resource ON lifecycle_event (tenant_id, resource_type, resource_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_limit_reservation_active ON limit_reservation (tenant_id, resource_type, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_credit_note_sub ON credit_note (tenant_id, resource_subscription_id, created_at DESC);

-- Seed canonical platform defaults idempotently (owner rates in integer paisa)
INSERT INTO resource_rate_version (tenant_id, id, resource_category, version_number, monthly_price_paisa, currency, created_by)
VALUES
  ('__platform__', 'rrv-extra-branch-v1', 'EXTRA_BRANCH', 1, 1000000, 'PKR', 'system_seed'),
  ('__platform__', 'rrv-franchise-outlet-v1', 'FRANCHISE_OUTLET', 1, 1000000, 'PKR', 'system_seed'),
  ('__platform__', 'rrv-franchise-hq-v1', 'FRANCHISE_HQ', 1, 1500000, 'PKR', 'system_seed'),
  ('__platform__', 'rrv-terminal-device-v1', 'TERMINAL_DEVICE', 1, 150000, 'PKR', 'system_seed'),
  ('__platform__', 'rrv-hibernation-fee-v1', 'HIBERNATION_FEE', 1, 200000, 'PKR', 'system_seed')
ON CONFLICT (tenant_id, resource_category, version_number) DO NOTHING;

INSERT INTO branch_archetype (tenant_id, id, archetype_code, display_name, monthly_base_paisa, included_terminals, hibernate_monthly_paisa, default_modules_json)
VALUES
  ('__platform__', 'arch-dine-in', 'DINE_IN', 'Full-Service Dine-In', 1000000, 3, 200000, '["CORE_POS","KDS_KITCHEN","FLOOR_TABLES"]'::jsonb),
  ('__platform__', 'arch-cloud-kitchen', 'CLOUD_KITCHEN', 'Cloud / Dark Kitchen', 750000, 2, 150000, '["CORE_POS","KDS_KITCHEN","DELIVERY_AGGREGATORS"]'::jsonb),
  ('__platform__', 'arch-kiosk', 'KIOSK', 'Express Counter / Kiosk', 500000, 1, 100000, '["CORE_POS"]'::jsonb),
  ('__platform__', 'arch-commissary', 'COMMISSARY', 'Central Commissary / Prep Hub', 850000, 2, 175000, '["CORE_POS","INVENTORY_SUPPLY_ERP"]'::jsonb)
ON CONFLICT (tenant_id, archetype_code) DO NOTHING;

-- Append-only immutability trigger on lifecycle_event (BEFORE UPDATE OR DELETE + BEFORE TRUNCATE)
CREATE OR REPLACE FUNCTION prevent_lifecycle_event_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'lifecycle_event is append-only and cannot be modified, deleted, or truncated';
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_lifecycle_event_immutable_row') THEN
    CREATE TRIGGER trg_lifecycle_event_immutable_row
      BEFORE UPDATE OR DELETE ON lifecycle_event
      FOR EACH ROW EXECUTE FUNCTION prevent_lifecycle_event_mutation();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_lifecycle_event_immutable_truncate') THEN
    CREATE TRIGGER trg_lifecycle_event_immutable_truncate
      BEFORE TRUNCATE ON lifecycle_event
      FOR EACH STATEMENT EXECUTE FUNCTION prevent_lifecycle_event_mutation();
  END IF;
END $$;

-- Canonical FORCE ROW LEVEL SECURITY across all 9 tables
DO $$
DECLARE
  tbl TEXT;
  pol TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'resource_rate_version',
    'volume_slab',
    'branch_archetype',
    'branch_module',
    'resource_subscription',
    'device_assignment',
    'lifecycle_event',
    'limit_reservation',
    'credit_note'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    pol := 'rls_tenant_iso_' || tbl;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = tbl AND policyname = pol) THEN
      EXECUTE format(
        'CREATE POLICY %I ON %I USING (
          tenant_id = current_setting(''app.current_tenant_id'', true)
          OR tenant_id = ''__platform__''
          OR current_setting(''app.rls_bypass'', true) IN (''platform_admin'', ''on'')
        ) WITH CHECK (
          tenant_id = current_setting(''app.current_tenant_id'', true)
          OR current_setting(''app.rls_bypass'', true) IN (''platform_admin'', ''on'')
        )',
        pol, tbl
      );
    END IF;
  END LOOP;
END $$;

-- Guarded least-privilege grants for restu_app (REVOKE TRUNCATE)
DO $$
DECLARE
  tbl TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restu_app') THEN
    FOREACH tbl IN ARRAY ARRAY[
      'resource_rate_version',
      'volume_slab',
      'branch_archetype',
      'branch_module',
      'resource_subscription',
      'device_assignment',
      'lifecycle_event',
      'limit_reservation',
      'credit_note'
    ] LOOP
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I TO restu_app', tbl);
      EXECUTE format('REVOKE TRUNCATE ON TABLE %I FROM restu_app', tbl);
    END LOOP;
  END IF;
END $$;
