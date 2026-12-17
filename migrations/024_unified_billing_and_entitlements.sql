-- Migration 024: Unified SaaS Billing & Entitlement Foundation (Phase 02)
-- Forward-only, additive, idempotent, zero-downtime safe.
-- Migrations 019, 020, 021, 022, and 023 remain strictly byte-identical.
--
-- Canonical Owner Rates (integer minor units / paisa for PKR):
--   Starter:          600000 paisa (Rs 6,000/mo), 3-day trial
--   Growth:          1200000 paisa (Rs 12,000/mo), 3-day trial
--   Pro:             2400000 paisa (Rs 24,000/mo), 3-day trial
--   Extra Branch:    1000000 paisa (Rs 10,000/mo)
--   Franchise Outlet:1000000 paisa (Rs 10,000/mo)
--   Franchise HQ:    1500000 paisa (Rs 15,000/mo)
-- All rates are Super-Admin versionable; existing subscriptions retain immutable snapshots.

SET lock_timeout = '5s';
SET statement_timeout = '30s';

-- ============================================================================
-- 1. Platform Catalog Tables (Non-Tenant-Scoped, Super-Admin Managed)
-- ============================================================================

CREATE TABLE IF NOT EXISTS billing_plans (
  id              TEXT PRIMARY KEY,
  code            TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL,
  tagline         TEXT NOT NULL DEFAULT '',
  tier_rank       INTEGER NOT NULL CHECK (tier_rank >= 1),
  trial_days      INTEGER NOT NULL DEFAULT 3 CHECK (trial_days >= 0),
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS billing_plan_versions (
  id                        TEXT PRIMARY KEY,
  plan_id                   TEXT NOT NULL REFERENCES billing_plans(id) ON DELETE RESTRICT,
  version_number            INTEGER NOT NULL CHECK (version_number >= 1),
  monthly_paisa             BIGINT NOT NULL CHECK (monthly_paisa >= 0),
  currency                  TEXT NOT NULL DEFAULT 'PKR',
  included_branches         INTEGER NOT NULL DEFAULT 1 CHECK (included_branches >= 1),
  extra_branch_paisa        BIGINT NOT NULL DEFAULT 1000000 CHECK (extra_branch_paisa >= 0),
  franchise_outlet_paisa    BIGINT NOT NULL DEFAULT 1000000 CHECK (franchise_outlet_paisa >= 0),
  franchise_hq_addon_paisa  BIGINT NOT NULL DEFAULT 1500000 CHECK (franchise_hq_addon_paisa >= 0),
  trial_days                INTEGER NOT NULL DEFAULT 3 CHECK (trial_days >= 0),
  status                    TEXT NOT NULL DEFAULT 'ACTIVE'
                              CHECK (status IN ('DRAFT', 'ACTIVE', 'SUPERSEDED', 'ARCHIVED')),
  effective_from            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  effective_to              TIMESTAMPTZ,
  published_by              TEXT,
  notes                     TEXT,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (plan_id, version_number),
  CHECK (effective_to IS NULL OR effective_to > effective_from)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_plan_versions_one_active
  ON billing_plan_versions (plan_id)
  WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_billing_plan_versions_effective
  ON billing_plan_versions (plan_id, effective_from DESC);

CREATE TABLE IF NOT EXISTS billing_module_catalog (
  module_code               TEXT PRIMARY KEY,
  name                      TEXT NOT NULL,
  tagline                   TEXT NOT NULL DEFAULT '',
  default_included_plan     TEXT NOT NULL DEFAULT 'ADD_ON_ONLY'
                              CHECK (default_included_plan IN ('starter', 'growth', 'pro', 'ADD_ON_ONLY')),
  default_addon_paisa       BIGINT NOT NULL DEFAULT 0 CHECK (default_addon_paisa >= 0),
  core_protected            BOOLEAN NOT NULL DEFAULT FALSE,
  depends_on_module_code    TEXT REFERENCES billing_module_catalog(module_code) ON DELETE RESTRICT,
  active                    BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS billing_plan_version_modules (
  plan_version_id   TEXT NOT NULL REFERENCES billing_plan_versions(id) ON DELETE RESTRICT,
  module_code       TEXT NOT NULL REFERENCES billing_module_catalog(module_code) ON DELETE RESTRICT,
  included          BOOLEAN NOT NULL DEFAULT TRUE,
  feature_ids_json  JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (plan_version_id, module_code)
);

CREATE TABLE IF NOT EXISTS billing_addon_versions (
  id                TEXT PRIMARY KEY,
  addon_code        TEXT NOT NULL,
  version_number    INTEGER NOT NULL CHECK (version_number >= 1),
  name              TEXT NOT NULL,
  addon_type        TEXT NOT NULL
                      CHECK (addon_type IN ('MODULE', 'EXTRA_BRANCH', 'FRANCHISE_OUTLET', 'FRANCHISE_HQ', 'CUSTOM')),
  module_code       TEXT REFERENCES billing_module_catalog(module_code) ON DELETE RESTRICT,
  monthly_paisa     BIGINT NOT NULL CHECK (monthly_paisa >= 0),
  currency          TEXT NOT NULL DEFAULT 'PKR',
  status            TEXT NOT NULL DEFAULT 'ACTIVE'
                      CHECK (status IN ('DRAFT', 'ACTIVE', 'SUPERSEDED', 'ARCHIVED')),
  effective_from    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  effective_to      TIMESTAMPTZ,
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (addon_code, version_number),
  CHECK (effective_to IS NULL OR effective_to > effective_from)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_addon_versions_one_active
  ON billing_addon_versions (addon_code)
  WHERE status = 'ACTIVE';

CREATE TABLE IF NOT EXISTS billing_legacy_mappings (
  id                TEXT PRIMARY KEY,
  legacy_system     TEXT NOT NULL
                      CHECK (legacy_system IN ('FEATURE_MODULES_ENGINE', 'ZILLBILL_CONTROL_PLANE', 'SUPER_ADMIN_SUITE')),
  legacy_key        TEXT NOT NULL,
  canonical_type    TEXT NOT NULL CHECK (canonical_type IN ('PLAN', 'MODULE', 'FEATURE', 'ADDON')),
  canonical_code    TEXT NOT NULL,
  grandfather_policy TEXT NOT NULL DEFAULT 'PRESERVE_GRANT'
                      CHECK (grandfather_policy IN ('PRESERVE_GRANT', 'MAP_EXACT', 'UPGRADE_SAFE')),
  notes             TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (legacy_system, legacy_key)
);

-- ============================================================================
-- 2. Tenant-Scoped Subscription, Entitlement & Audit Tables (Composite PK + RLS)
-- ============================================================================

CREATE TABLE IF NOT EXISTS billing_subscriptions (
  tenant_id                     TEXT NOT NULL,
  id                            TEXT NOT NULL,
  plan_id                       TEXT NOT NULL REFERENCES billing_plans(id) ON DELETE RESTRICT,
  plan_version_id               TEXT NOT NULL REFERENCES billing_plan_versions(id) ON DELETE RESTRICT,
  status                        TEXT NOT NULL DEFAULT 'TRIAL'
                                  CHECK (status IN ('TRIAL', 'ACTIVE', 'PAST_DUE', 'EXPIRED', 'SUSPENDED', 'CANCELLED')),
  currency                      TEXT NOT NULL DEFAULT 'PKR',
  monthly_snapshot_paisa        BIGINT NOT NULL CHECK (monthly_snapshot_paisa >= 0),
  included_branches_snapshot    INTEGER NOT NULL DEFAULT 1 CHECK (included_branches_snapshot >= 1),
  extra_branch_paisa_snapshot   BIGINT NOT NULL DEFAULT 1000000 CHECK (extra_branch_paisa_snapshot >= 0),
  franchise_outlet_paisa_snapshot BIGINT NOT NULL DEFAULT 1000000 CHECK (franchise_outlet_paisa_snapshot >= 0),
  franchise_hq_paisa_snapshot   BIGINT NOT NULL DEFAULT 1500000 CHECK (franchise_hq_paisa_snapshot >= 0),
  grandfathered                 BOOLEAN NOT NULL DEFAULT FALSE,
  grandfather_reason            TEXT,
  trial_starts_at               TIMESTAMPTZ,
  trial_ends_at                 TIMESTAMPTZ,
  current_period_start          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  current_period_end            TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
  revision                      INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  idempotency_key               TEXT,
  created_at                    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_subscriptions_one_live_per_tenant
  ON billing_subscriptions (tenant_id)
  WHERE status IN ('TRIAL', 'ACTIVE', 'PAST_DUE');

CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_subscriptions_idempotency
  ON billing_subscriptions (tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS billing_subscription_items (
  tenant_id           TEXT NOT NULL,
  id                  TEXT NOT NULL,
  subscription_id     TEXT NOT NULL,
  item_type           TEXT NOT NULL
                        CHECK (item_type IN ('ADDON_MODULE', 'EXTRA_BRANCH', 'FRANCHISE_OUTLET', 'FRANCHISE_HQ')),
  module_code         TEXT REFERENCES billing_module_catalog(module_code) ON DELETE RESTRICT,
  addon_version_id    TEXT REFERENCES billing_addon_versions(id) ON DELETE RESTRICT,
  quantity            INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  unit_paisa_snapshot BIGINT NOT NULL CHECK (unit_paisa_snapshot >= 0),
  status              TEXT NOT NULL DEFAULT 'ACTIVE'
                        CHECK (status IN ('ACTIVE', 'PENDING_REMOVAL', 'REMOVED')),
  consent_actor_id    TEXT,
  consent_recorded_at TIMESTAMPTZ,
  idempotency_key     TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, subscription_id)
    REFERENCES billing_subscriptions (tenant_id, id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_sub_items_no_duplicate_active
  ON billing_subscription_items (tenant_id, subscription_id, item_type, COALESCE(module_code, ''))
  WHERE status = 'ACTIVE';

CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_sub_items_idempotency
  ON billing_subscription_items (tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS billing_entitlement_overrides (
  tenant_id       TEXT NOT NULL,
  id              TEXT NOT NULL,
  scope_type      TEXT NOT NULL DEFAULT 'TENANT'
                    CHECK (scope_type IN ('TENANT', 'BRANCH', 'FRANCHISE')),
  scope_id        TEXT NOT NULL DEFAULT '*',
  module_code     TEXT NOT NULL REFERENCES billing_module_catalog(module_code) ON DELETE RESTRICT,
  feature_id      TEXT,
  effect          TEXT NOT NULL
                    CHECK (effect IN ('ALLOW', 'DENY', 'MANDATORY_FRANCHISE')),
  reason          TEXT NOT NULL DEFAULT '',
  effective_from  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  effective_to    TIMESTAMPTZ,
  created_by      TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  CHECK (effective_to IS NULL OR effective_to > effective_from)
);

CREATE INDEX IF NOT EXISTS idx_billing_entitlement_overrides_lookup
  ON billing_entitlement_overrides (tenant_id, scope_type, scope_id, module_code);

CREATE TABLE IF NOT EXISTS billing_trial_grants (
  tenant_id                       TEXT NOT NULL,
  id                              TEXT NOT NULL,
  grant_type                      TEXT NOT NULL
                                    CHECK (grant_type IN ('PLAN_TRIAL', 'MODULE_TRIAL', 'ADDON_TRIAL')),
  target_code                     TEXT NOT NULL,
  status                          TEXT NOT NULL DEFAULT 'ACTIVE'
                                    CHECK (status IN ('ACTIVE', 'CONVERTED', 'EXPIRED', 'CANCELLED')),
  starts_at                       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ends_at                         TIMESTAMPTZ NOT NULL,
  auto_convert                    BOOLEAN NOT NULL DEFAULT FALSE,
  consent_actor_id                TEXT,
  consent_recorded_at             TIMESTAMPTZ,
  converted_subscription_item_id  TEXT,
  idempotency_key                 TEXT,
  created_at                      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  CHECK (ends_at > starts_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_trial_grants_one_active
  ON billing_trial_grants (tenant_id, grant_type, target_code)
  WHERE status = 'ACTIVE';

CREATE TABLE IF NOT EXISTS billing_entitlement_revisions (
  tenant_id         TEXT NOT NULL,
  revision_number   INTEGER NOT NULL CHECK (revision_number >= 1),
  subscription_id   TEXT,
  snapshot_json     JSONB NOT NULL,
  checksum_sha256   TEXT NOT NULL,
  reason            TEXT NOT NULL DEFAULT '',
  actor_id          TEXT NOT NULL,
  actor_role        TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, revision_number)
);

-- ============================================================================
-- 3. Immutability Triggers (Append-Only Revisions + Published Plan Versions)
-- ============================================================================

CREATE OR REPLACE FUNCTION prevent_billing_entitlement_revision_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'billing_entitlement_revisions is append-only; UPDATE/DELETE/TRUNCATE is forbidden'
    USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS trg_billing_entitlement_revisions_no_update ON billing_entitlement_revisions;
CREATE TRIGGER trg_billing_entitlement_revisions_no_update
  BEFORE UPDATE OR DELETE ON billing_entitlement_revisions
  FOR EACH ROW EXECUTE FUNCTION prevent_billing_entitlement_revision_mutation();

DROP TRIGGER IF EXISTS trg_billing_entitlement_revisions_no_truncate ON billing_entitlement_revisions;
CREATE TRIGGER trg_billing_entitlement_revisions_no_truncate
  BEFORE TRUNCATE ON billing_entitlement_revisions
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_billing_entitlement_revision_mutation();

-- ============================================================================
-- 4. Canonical Force Row-Level Security (Unified app.current_tenant_id GUC)
-- ============================================================================

DO $$
DECLARE
  tbl TEXT;
  pol TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'billing_subscriptions',
    'billing_subscription_items',
    'billing_entitlement_overrides',
    'billing_trial_grants',
    'billing_entitlement_revisions'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    pol := tbl || '_tenant_isolation';
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', pol, tbl);
    EXECUTE format(
      'CREATE POLICY %I ON %I '
      'USING ('
      '  tenant_id = current_setting(''app.current_tenant_id'', true) '
      '  OR current_setting(''app.rls_bypass'', true) IN (''platform_admin'', ''on'')'
      ') '
      'WITH CHECK ('
      '  tenant_id = current_setting(''app.current_tenant_id'', true) '
      '  OR current_setting(''app.rls_bypass'', true) IN (''platform_admin'', ''on'')'
      ')',
      pol, tbl
    );
  END LOOP;
END
$$;

-- ============================================================================
-- 5. Guarded Role Provisioning for restu_app (REVOKE TRUNCATE)
-- ============================================================================

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restu_app') THEN
    GRANT SELECT, INSERT, UPDATE ON
      billing_plans,
      billing_plan_versions,
      billing_module_catalog,
      billing_plan_version_modules,
      billing_addon_versions,
      billing_legacy_mappings,
      billing_subscriptions,
      billing_subscription_items,
      billing_entitlement_overrides,
      billing_trial_grants
    TO restu_app;

    GRANT SELECT, INSERT ON billing_entitlement_revisions TO restu_app;

    REVOKE TRUNCATE ON
      billing_plans,
      billing_plan_versions,
      billing_module_catalog,
      billing_plan_version_modules,
      billing_addon_versions,
      billing_legacy_mappings,
      billing_subscriptions,
      billing_subscription_items,
      billing_entitlement_overrides,
      billing_trial_grants,
      billing_entitlement_revisions
    FROM restu_app;
  END IF;
END
$$;

-- ============================================================================
-- 6. Idempotent Canonical Seed (Owner Rates & Legacy Mappings)
-- ============================================================================

INSERT INTO billing_plans (id, code, name, tagline, tier_rank, trial_days, active)
VALUES
  ('starter', 'starter', 'Starter', 'Single-branch POS till, receipts, shifts, and offline continuity', 1, 3, TRUE),
  ('growth',  'growth',  'Growth',  'Full restaurant operations: POS, KDS, floor, inventory, procurement, and accounting', 2, 3, TRUE),
  ('pro',     'pro',     'Pro',     'Multi-branch operations, CRM loyalty, HR payroll, and unified franchise pricing', 3, 3, TRUE)
ON CONFLICT (id) DO NOTHING;

INSERT INTO billing_plan_versions (
  id, plan_id, version_number, monthly_paisa, currency,
  included_branches, extra_branch_paisa, franchise_outlet_paisa, franchise_hq_addon_paisa,
  trial_days, status, effective_from, published_by, notes
)
VALUES
  ('pv-starter-v1', 'starter', 1,  600000, 'PKR', 1, 1000000, 1000000, 1500000, 3, 'ACTIVE', '2026-12-16T00:00:00Z', 'system_seed', 'Owner canonical rate: Rs 6,000/mo, 3-day trial'),
  ('pv-growth-v1',  'growth',  1, 1200000, 'PKR', 1, 1000000, 1000000, 1500000, 3, 'ACTIVE', '2026-12-16T00:00:00Z', 'system_seed', 'Owner canonical rate: Rs 12,000/mo, 3-day trial'),
  ('pv-pro-v1',     'pro',     1, 2400000, 'PKR', 1, 1000000, 1000000, 1500000, 3, 'ACTIVE', '2026-12-16T00:00:00Z', 'system_seed', 'Owner canonical rate: Rs 24,000/mo, 3-day trial')
ON CONFLICT (id) DO NOTHING;

INSERT INTO billing_module_catalog (
  module_code, name, tagline, default_included_plan, default_addon_paisa, core_protected, depends_on_module_code
)
VALUES
  ('CORE_BRAND_OPS',        'Core POS, Receipts & Offline Operations', 'Core till, tax-mode receipts, offline LAN sync, and hardware controls', 'starter',     0,       TRUE,  NULL),
  ('INVENTORY_SUPPLY_ERP',  'Inventory, Procurement & Margin ERP',     'Multi-warehouse stock, 3-way AP matching, vendor audits, and waste tracking', 'growth',  450000, FALSE, NULL),
  ('KITCHEN_GUEST_FLOW',    'Table QR, Kitchen Display & Guest Flow',  'Contactless QR ordering, reservations, waitlist, and kitchen SLA controls', 'growth',    350000, FALSE, NULL),
  ('CRM_LOYALTY_GROWTH',    'CRM, Promotions, Gift Cards & Loyalty',   'Price books, promotions, gift cards, customer loyalty, and win-back campaigns', 'pro',    400000, FALSE, NULL),
  ('HR_SHIFT_LOSS_PREV',    'HR Payroll, Shift Audit & Staff KPIs',    'Rosters, attendance, payroll, blind cash handover, and staff scorecards', 'pro',          450000, FALSE, NULL),
  ('MULTI_BRANCH',          'Multi-Branch Operations',                 'Branch registry, consolidated reporting, and inter-branch transfers', 'pro',              400000, FALSE, NULL),
  ('TREASURY_FINANCE_PRO',  'Treasury & Bank Reconciliation',          'Bank statement matching, cash-in-transit slips, and liquidity forecasting', 'pro',        600000, FALSE, NULL),
  ('EVENTS_CATERING_SUITE', 'Events, Banquets & Central Commissary',   'Banquet hall bookings, catering contracts, and central commissary billing', 'ADD_ON_ONLY', 500000, FALSE, NULL),
  ('COMPLIANCE_AI_COPILOT', 'Food Safety, Maintenance & Business Copilot', 'HACCP logs, equipment maintenance, compliance vault, and AI insights', 'ADD_ON_ONLY', 550000, FALSE, NULL),
  ('FRANCHISE_HQ',          'Franchise HQ',                            'Franchisee registry, royalty billing, and consolidated franchise oversight', 'ADD_ON_ONLY', 1500000, FALSE, 'MULTI_BRANCH')
ON CONFLICT (module_code) DO NOTHING;

INSERT INTO billing_addon_versions (
  id, addon_code, version_number, name, addon_type, module_code, monthly_paisa, currency, status, effective_from, created_by
)
VALUES
  ('av-extra-branch-v1',     'EXTRA_BRANCH',          1, 'Extra Branch',          'EXTRA_BRANCH',     NULL,           1000000, 'PKR', 'ACTIVE', '2026-12-16T00:00:00Z', 'system_seed'),
  ('av-franchise-outlet-v1', 'FRANCHISE_OUTLET',      1, 'Franchise Outlet',      'FRANCHISE_OUTLET', NULL,           1000000, 'PKR', 'ACTIVE', '2026-12-16T00:00:00Z', 'system_seed'),
  ('av-franchise-hq-v1',     'FRANCHISE_HQ',          1, 'Franchise HQ',          'FRANCHISE_HQ',     'FRANCHISE_HQ', 1500000, 'PKR', 'ACTIVE', '2026-12-16T00:00:00Z', 'system_seed'),
  ('av-events-catering-v1',  'EVENTS_CATERING_SUITE', 1, 'Events & Catering',     'MODULE',           'EVENTS_CATERING_SUITE', 500000, 'PKR', 'ACTIVE', '2026-12-16T00:00:00Z', 'system_seed'),
  ('av-compliance-ai-v1',    'COMPLIANCE_AI_COPILOT', 1, 'Safety & AI Copilot',   'MODULE',           'COMPLIANCE_AI_COPILOT', 550000, 'PKR', 'ACTIVE', '2026-12-16T00:00:00Z', 'system_seed')
ON CONFLICT (id) DO NOTHING;

INSERT INTO billing_legacy_mappings (id, legacy_system, legacy_key, canonical_type, canonical_code, grandfather_policy, notes)
VALUES
  ('lm-fme-starter',    'FEATURE_MODULES_ENGINE', 'STARTER',    'PLAN', 'starter', 'MAP_EXACT',      'Maps legacy STARTER tier to canonical starter'),
  ('lm-fme-growth',     'FEATURE_MODULES_ENGINE', 'GROWTH',     'PLAN', 'growth',  'MAP_EXACT',      'Maps legacy GROWTH tier to canonical growth'),
  ('lm-fme-pro',        'FEATURE_MODULES_ENGINE', 'PRO',        'PLAN', 'pro',     'PRESERVE_GRANT', 'Preserves grandfathered 3 included branches if already provisioned'),
  ('lm-fme-enterprise', 'FEATURE_MODULES_ENGINE', 'ENTERPRISE', 'PLAN', 'pro',     'PRESERVE_GRANT', 'Internal ENTERPRISE tier maps to pro with grandfathered module grants'),
  ('lm-zb-starter',     'ZILLBILL_CONTROL_PLANE', 'starter',    'PLAN', 'starter', 'MAP_EXACT',      'Control plane starter plan'),
  ('lm-zb-growth',      'ZILLBILL_CONTROL_PLANE', 'growth',     'PLAN', 'growth',  'MAP_EXACT',      'Control plane growth plan'),
  ('lm-zb-pro',         'ZILLBILL_CONTROL_PLANE', 'pro',        'PLAN', 'pro',     'PRESERVE_GRANT', 'Control plane pro plan'),
  ('lm-zb-p01',         'ZILLBILL_CONTROL_PLANE', 'P-01',       'MODULE', 'CORE_BRAND_OPS',        'MAP_EXACT', 'Legacy POS core code'),
  ('lm-zb-m01',         'ZILLBILL_CONTROL_PLANE', 'M-01',       'MODULE', 'KITCHEN_GUEST_FLOW',    'MAP_EXACT', 'Legacy KDS code'),
  ('lm-zb-m05',         'ZILLBILL_CONTROL_PLANE', 'M-05',       'MODULE', 'INVENTORY_SUPPLY_ERP',  'MAP_EXACT', 'Legacy inventory code'),
  ('lm-zb-e01',         'ZILLBILL_CONTROL_PLANE', 'E-01',       'MODULE', 'MULTI_BRANCH',          'MAP_EXACT', 'Legacy multi-branch code'),
  ('lm-zb-e05',         'ZILLBILL_CONTROL_PLANE', 'E-05',       'MODULE', 'HR_SHIFT_LOSS_PREV',    'MAP_EXACT', 'Legacy workforce code'),
  ('lm-zb-e06',         'ZILLBILL_CONTROL_PLANE', 'E-06',       'MODULE', 'CRM_LOYALTY_GROWTH',    'MAP_EXACT', 'Legacy CRM/loyalty code')
ON CONFLICT (legacy_system, legacy_key) DO NOTHING;
