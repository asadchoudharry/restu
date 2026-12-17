-- Migration 025: Franchise Legal Hierarchy, Inheritance, Billing Allocation & Royalty Ledger (Phase 03)
-- Forward-only, additive, idempotent, zero-downtime safe.
-- Migrations 019, 020, 021, 022, 023, and 024 remain strictly byte-identical.
--
-- Canonical Owner Rates (integer minor units / paisa for PKR):
--   Franchise HQ:     1500000 paisa (Rs 15,000/mo)
--   Franchise Outlet: 1000000 paisa (Rs 10,000/mo)
-- All rates are Super-Admin settable; existing payer allocation versions retain immutable snapshots.

SET lock_timeout = '5s';
SET statement_timeout = '30s';

-- ============================================================================
-- 1. Legal Entities (Independent Franchisor HQ & Franchisee Tax Identities)
-- ============================================================================

CREATE TABLE IF NOT EXISTS franchise_legal_entities (
  tenant_id           TEXT NOT NULL,
  id                  TEXT NOT NULL,
  entity_role         TEXT NOT NULL CHECK (entity_role IN ('FRANCHISOR_HQ', 'FRANCHISEE')),
  legal_name          TEXT NOT NULL,
  tax_registration_no TEXT,
  strn_no             TEXT,
  jurisdiction_code   TEXT NOT NULL DEFAULT 'PK',
  tax_payer_status    TEXT NOT NULL DEFAULT 'UNREGISTERED'
                        CHECK (tax_payer_status IN ('FILER', 'NON_FILER', 'UNREGISTERED')),
  invoice_email       TEXT NOT NULL,
  billing_address     TEXT NOT NULL DEFAULT '',
  currency            TEXT NOT NULL DEFAULT 'PKR',
  active              BOOLEAN NOT NULL DEFAULT TRUE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_franchise_legal_entities_role
  ON franchise_legal_entities (tenant_id, entity_role, active);

-- ============================================================================
-- 2. Franchise Networks (HQ Root)
-- ============================================================================

CREATE TABLE IF NOT EXISTS franchise_networks (
  tenant_id                   TEXT NOT NULL,
  id                          TEXT NOT NULL,
  hq_legal_entity_id          TEXT NOT NULL,
  network_code                TEXT NOT NULL,
  network_name                TEXT NOT NULL,
  franchise_hq_monthly_paisa  BIGINT NOT NULL DEFAULT 1500000 CHECK (franchise_hq_monthly_paisa >= 0),
  outlet_monthly_paisa        BIGINT NOT NULL DEFAULT 1000000 CHECK (outlet_monthly_paisa >= 0),
  currency                    TEXT NOT NULL DEFAULT 'PKR',
  status                      TEXT NOT NULL DEFAULT 'ACTIVE'
                                CHECK (status IN ('ACTIVE', 'SUSPENDED', 'ARCHIVED')),
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, network_code),
  FOREIGN KEY (tenant_id, hq_legal_entity_id)
    REFERENCES franchise_legal_entities (tenant_id, id) ON DELETE RESTRICT
);

-- ============================================================================
-- 3. Franchise Agreements (Invitation/Acceptance + Delegated HQ Reporting)
-- ============================================================================

CREATE TABLE IF NOT EXISTS franchise_agreements (
  tenant_id                   TEXT NOT NULL,
  id                          TEXT NOT NULL,
  network_id                  TEXT NOT NULL,
  franchisee_tenant_id        TEXT NOT NULL,
  franchisee_legal_entity_id  TEXT NOT NULL,
  agreement_code              TEXT NOT NULL,
  status                      TEXT NOT NULL DEFAULT 'INVITED'
                                CHECK (status IN ('INVITED', 'ACTIVE', 'SUSPENDED', 'TERMINATED', 'TRANSFERRED')),
  hq_reporting_scope          TEXT NOT NULL DEFAULT 'AGGREGATED_ONLY'
                                CHECK (hq_reporting_scope IN ('NONE', 'AGGREGATED_ONLY', 'DELEGATED_DETAIL')),
  invitation_token_hash       TEXT,
  effective_from              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  effective_to                TIMESTAMPTZ,
  accepted_at                 TIMESTAMPTZ,
  accepted_by                 TEXT,
  transfer_history_json       JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, agreement_code),
  FOREIGN KEY (tenant_id, network_id)
    REFERENCES franchise_networks (tenant_id, id) ON DELETE RESTRICT,
  CHECK (effective_to IS NULL OR effective_to > effective_from)
);

CREATE INDEX IF NOT EXISTS idx_franchise_agreements_franchisee
  ON franchise_agreements (tenant_id, franchisee_tenant_id, status);

-- ============================================================================
-- 4. Outlet Relationships (Branch / Franchise Outlet / Cloud Kitchen + Transfers)
-- ============================================================================

CREATE TABLE IF NOT EXISTS franchise_outlet_relationships (
  tenant_id               TEXT NOT NULL,
  id                      TEXT NOT NULL,
  network_id              TEXT NOT NULL,
  agreement_id            TEXT,
  outlet_tenant_id        TEXT NOT NULL,
  outlet_code             TEXT NOT NULL,
  outlet_name             TEXT NOT NULL,
  outlet_type             TEXT NOT NULL
                            CHECK (outlet_type IN ('COMPANY_BRANCH', 'FRANCHISE_OUTLET', 'CLOUD_KITCHEN')),
  legal_entity_id         TEXT NOT NULL,
  status                  TEXT NOT NULL DEFAULT 'ACTIVE'
                            CHECK (status IN ('ACTIVE', 'SUSPENDED', 'TRANSFERRED', 'CLOSED')),
  transfer_history_json   JSONB NOT NULL DEFAULT '[]'::jsonb,
  effective_from          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  effective_to            TIMESTAMPTZ,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, network_id, outlet_code),
  FOREIGN KEY (tenant_id, network_id)
    REFERENCES franchise_networks (tenant_id, id) ON DELETE RESTRICT,
  CHECK (effective_to IS NULL OR effective_to > effective_from)
);

CREATE INDEX IF NOT EXISTS idx_franchise_outlets_agreement
  ON franchise_outlet_relationships (tenant_id, agreement_id, status);

-- ============================================================================
-- 5. Payer Allocation Versions (HQ Consolidated / Direct / Hybrid Split)
-- ============================================================================

CREATE TABLE IF NOT EXISTS franchise_payer_allocation_versions (
  tenant_id               TEXT NOT NULL,
  id                      TEXT NOT NULL,
  agreement_id            TEXT NOT NULL,
  version_number          INTEGER NOT NULL CHECK (version_number >= 1),
  billing_mode            TEXT NOT NULL
                            CHECK (billing_mode IN ('HQ_CONSOLIDATED', 'FRANCHISEE_DIRECT', 'HYBRID_SPLIT')),
  hq_share_bps            INTEGER NOT NULL CHECK (hq_share_bps >= 0 AND hq_share_bps <= 10000),
  franchisee_share_bps    INTEGER NOT NULL CHECK (franchisee_share_bps >= 0 AND franchisee_share_bps <= 10000),
  franchise_hq_fee_paisa  BIGINT NOT NULL DEFAULT 1500000 CHECK (franchise_hq_fee_paisa >= 0),
  outlet_fee_paisa        BIGINT NOT NULL DEFAULT 1000000 CHECK (outlet_fee_paisa >= 0),
  status                  TEXT NOT NULL DEFAULT 'ACTIVE'
                            CHECK (status IN ('DRAFT', 'ACTIVE', 'SUPERSEDED')),
  effective_from          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  effective_to            TIMESTAMPTZ,
  published_by            TEXT NOT NULL,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, agreement_id, version_number),
  FOREIGN KEY (tenant_id, agreement_id)
    REFERENCES franchise_agreements (tenant_id, id) ON DELETE RESTRICT,
  CHECK (hq_share_bps + franchisee_share_bps = 10000),
  CHECK (effective_to IS NULL OR effective_to > effective_from)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_franchise_payer_alloc_one_active
  ON franchise_payer_allocation_versions (tenant_id, agreement_id)
  WHERE status = 'ACTIVE';

-- ============================================================================
-- 6. 3-Level Module & Menu Inheritance Policies (Mandatory Cannot Be Weakened)
-- ============================================================================

CREATE TABLE IF NOT EXISTS franchise_module_policies (
  tenant_id                 TEXT NOT NULL,
  id                        TEXT NOT NULL,
  network_id                TEXT NOT NULL,
  module_code               TEXT NOT NULL,
  enforcement_level         TEXT NOT NULL
                              CHECK (enforcement_level IN ('MANDATORY', 'OPTIONAL', 'PROHIBITED')),
  allow_local_menu_override BOOLEAN NOT NULL DEFAULT TRUE,
  effective_from            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  effective_to              TIMESTAMPTZ,
  published_by              TEXT NOT NULL,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, network_id, module_code),
  FOREIGN KEY (tenant_id, network_id)
    REFERENCES franchise_networks (tenant_id, id) ON DELETE RESTRICT,
  CHECK (effective_to IS NULL OR effective_to > effective_from)
);

-- ============================================================================
-- 7. Royalty & Marketing Fund Rule Versions
-- ============================================================================

CREATE TABLE IF NOT EXISTS franchise_royalty_rule_versions (
  tenant_id               TEXT NOT NULL,
  id                      TEXT NOT NULL,
  agreement_id            TEXT NOT NULL,
  version_number          INTEGER NOT NULL CHECK (version_number >= 1),
  royalty_base            TEXT NOT NULL DEFAULT 'NET_SALES_EX_TAX'
                            CHECK (royalty_base IN ('NET_SALES_EX_TAX', 'GROSS_SALES')),
  royalty_rate_bps        INTEGER NOT NULL CHECK (royalty_rate_bps >= 0 AND royalty_rate_bps <= 10000),
  marketing_fund_rate_bps INTEGER NOT NULL CHECK (marketing_fund_rate_bps >= 0 AND marketing_fund_rate_bps <= 10000),
  exempt_tags_json        JSONB NOT NULL DEFAULT '["EXEMPT"]'::jsonb,
  status                  TEXT NOT NULL DEFAULT 'ACTIVE'
                            CHECK (status IN ('DRAFT', 'ACTIVE', 'SUPERSEDED')),
  effective_from          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  effective_to            TIMESTAMPTZ,
  published_by            TEXT NOT NULL,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, agreement_id, version_number),
  FOREIGN KEY (tenant_id, agreement_id)
    REFERENCES franchise_agreements (tenant_id, id) ON DELETE RESTRICT,
  CHECK (effective_to IS NULL OR effective_to > effective_from)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_franchise_royalty_rule_one_active
  ON franchise_royalty_rule_versions (tenant_id, agreement_id)
  WHERE status = 'ACTIVE';

-- ============================================================================
-- 8. Append-Only Royalty & Marketing Fund Lines (Separated from SaaS Revenue)
-- ============================================================================

CREATE TABLE IF NOT EXISTS franchise_royalty_lines (
  tenant_id                   TEXT NOT NULL,
  id                          TEXT NOT NULL,
  agreement_id                TEXT NOT NULL,
  outlet_id                   TEXT NOT NULL,
  order_id                    TEXT NOT NULL,
  line_type                   TEXT NOT NULL
                                CHECK (line_type IN ('SALE', 'RETURN_REVERSAL', 'ADJUSTMENT')),
  royalty_tag                 TEXT NOT NULL CHECK (royalty_tag IN ('ROYALTYABLE', 'EXEMPT')),
  sale_amount_paisa           BIGINT NOT NULL,
  royalty_paisa               BIGINT NOT NULL,
  marketing_fund_paisa        BIGINT NOT NULL,
  royalty_liability_account   TEXT NOT NULL DEFAULT '2320',
  fund_liability_account      TEXT NOT NULL DEFAULT '2325',
  idempotency_key             TEXT,
  notes                       TEXT,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, agreement_id)
    REFERENCES franchise_agreements (tenant_id, id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_franchise_royalty_lines_idempotency
  ON franchise_royalty_lines (tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_franchise_royalty_lines_agreement_date
  ON franchise_royalty_lines (tenant_id, agreement_id, created_at DESC);

-- ============================================================================
-- 9. Royalty & Marketing Fund Statements + Dispute Workflow
-- ============================================================================

CREATE TABLE IF NOT EXISTS franchise_fund_statements (
  tenant_id                     TEXT NOT NULL,
  id                            TEXT NOT NULL,
  agreement_id                  TEXT NOT NULL,
  period_start                  DATE NOT NULL,
  period_end                    DATE NOT NULL,
  royaltyable_sales_paisa       BIGINT NOT NULL DEFAULT 0,
  exempt_sales_paisa            BIGINT NOT NULL DEFAULT 0,
  returns_reversal_paisa        BIGINT NOT NULL DEFAULT 0,
  net_royalty_due_paisa         BIGINT NOT NULL DEFAULT 0,
  net_marketing_fund_due_paisa  BIGINT NOT NULL DEFAULT 0,
  saas_revenue_excluded_paisa   BIGINT NOT NULL DEFAULT 0,
  status                        TEXT NOT NULL DEFAULT 'ISSUED'
                                  CHECK (status IN ('DRAFT', 'ISSUED', 'DISPUTED', 'RESOLVED', 'SETTLED')),
  dispute_reason                TEXT,
  dispute_opened_by             TEXT,
  dispute_opened_at             TIMESTAMPTZ,
  created_at                    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, agreement_id)
    REFERENCES franchise_agreements (tenant_id, id) ON DELETE RESTRICT,
  CHECK (period_end >= period_start)
);

-- ============================================================================
-- 10. Append-Only Immutability Trigger on franchise_royalty_lines
-- ============================================================================

CREATE OR REPLACE FUNCTION prevent_franchise_royalty_line_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'franchise_royalty_lines is append-only; use RETURN_REVERSAL or ADJUSTMENT lines'
    USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS trg_franchise_royalty_lines_no_update ON franchise_royalty_lines;
CREATE TRIGGER trg_franchise_royalty_lines_no_update
  BEFORE UPDATE OR DELETE ON franchise_royalty_lines
  FOR EACH ROW EXECUTE FUNCTION prevent_franchise_royalty_line_mutation();

DROP TRIGGER IF EXISTS trg_franchise_royalty_lines_no_truncate ON franchise_royalty_lines;
CREATE TRIGGER trg_franchise_royalty_lines_no_truncate
  BEFORE TRUNCATE ON franchise_royalty_lines
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_franchise_royalty_line_mutation();

-- ============================================================================
-- 11. Canonical Force Row-Level Security (Unified app.current_tenant_id GUC)
-- ============================================================================

DO $$
DECLARE
  tbl TEXT;
  pol TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'franchise_legal_entities',
    'franchise_networks',
    'franchise_agreements',
    'franchise_outlet_relationships',
    'franchise_payer_allocation_versions',
    'franchise_module_policies',
    'franchise_royalty_rule_versions',
    'franchise_royalty_lines',
    'franchise_fund_statements'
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
-- 12. Guarded Role Provisioning for restu_app (REVOKE TRUNCATE)
-- ============================================================================

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restu_app') THEN
    GRANT SELECT, INSERT, UPDATE ON
      franchise_legal_entities,
      franchise_networks,
      franchise_agreements,
      franchise_outlet_relationships,
      franchise_payer_allocation_versions,
      franchise_module_policies,
      franchise_royalty_rule_versions,
      franchise_fund_statements
    TO restu_app;

    GRANT SELECT, INSERT ON franchise_royalty_lines TO restu_app;

    REVOKE TRUNCATE ON
      franchise_legal_entities,
      franchise_networks,
      franchise_agreements,
      franchise_outlet_relationships,
      franchise_payer_allocation_versions,
      franchise_module_policies,
      franchise_royalty_rule_versions,
      franchise_royalty_lines,
      franchise_fund_statements
    FROM restu_app;
  END IF;
END
$$;
