-- =============================================================================
-- Rektrs Restaurant System — SYS-00 À La Carte Module Gating,
-- Dependency Auto-Bundling & Encrypted BYOC Plugin Credentials
-- PostgreSQL 16+ | Strictly Additive Migration (IF NOT EXISTS) | Forced RLS
-- =============================================================================

BEGIN;

-- 1. Idempotent Enum Types
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'module_layer_enum') THEN
        CREATE TYPE module_layer_enum AS ENUM ('CORE', 'OPERATIONAL', 'PLUGIN', 'ENTERPRISE');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'tenant_module_status_enum') THEN
        CREATE TYPE tenant_module_status_enum AS ENUM ('ACTIVE', 'TRIAL', 'DISABLED');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'module_dependency_kind_enum') THEN
        CREATE TYPE module_dependency_kind_enum AS ENUM ('HARD', 'ANY_OF_GROUP');
    END IF;
END$$;

-- 2. Global Module Catalog Reference (CORE-01..06, M-01..14, P-01..09, E-01..08)
CREATE TABLE IF NOT EXISTS module_catalog (
    module_id           TEXT PRIMARY KEY,
    name                TEXT NOT NULL,
    short_name          TEXT NOT NULL,
    layer               module_layer_enum NOT NULL,
    billing_tier        TEXT NOT NULL DEFAULT 'ALA_CARTE',
    monthly_price_pkr   INTEGER NOT NULL DEFAULT 0 CHECK (monthly_price_pkr >= 0),
    is_core             BOOLEAN NOT NULL DEFAULT FALSE,
    requires_byoc       BOOLEAN NOT NULL DEFAULT FALSE,
    trial_days_allowed  INTEGER NOT NULL DEFAULT 14 CHECK (trial_days_allowed >= 0),
    description         TEXT NOT NULL DEFAULT '',
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Module Dependency & Auto-Bundle Rules
--    HARD: target_module_id MUST be active (e.g. E-01 -> P-07, M-14 -> P-07)
--    ANY_OF_GROUP: at least one module in requirement_group MUST be active (e.g. M-09 / M-11 -> PAYMENT_GATEWAY [P-04, P-05, P-06])
CREATE TABLE IF NOT EXISTS module_dependencies (
    id                  BIGSERIAL PRIMARY KEY,
    module_id           TEXT NOT NULL REFERENCES module_catalog(module_id) ON DELETE CASCADE,
    depends_on_module_id TEXT NOT NULL REFERENCES module_catalog(module_id) ON DELETE CASCADE,
    dependency_kind     module_dependency_kind_enum NOT NULL DEFAULT 'HARD',
    requirement_group   TEXT NOT NULL DEFAULT 'REQUIRED',
    auto_bundle_prompt  TEXT NOT NULL DEFAULT '',
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_module_dep_edge UNIQUE (module_id, depends_on_module_id, requirement_group)
);

CREATE INDEX IF NOT EXISTS idx_module_dependencies_module ON module_dependencies (module_id);

-- 4. Per-Tenant À La Carte Active Modules (RLS-Enforced)
CREATE TABLE IF NOT EXISTS tenant_active_modules (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           UUID NOT NULL,
    module_id           TEXT NOT NULL REFERENCES module_catalog(module_id) ON DELETE RESTRICT,
    status              tenant_module_status_enum NOT NULL DEFAULT 'DISABLED',
    trial_ends_at       TIMESTAMPTZ,
    billing_tier        TEXT NOT NULL DEFAULT 'STARTER',
    activated_by        UUID,
    activated_at        TIMESTAMPTZ,
    disabled_at         TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_tenant_active_module UNIQUE (tenant_id, module_id),
    CONSTRAINT chk_trial_expiry_present CHECK (status <> 'TRIAL' OR trial_ends_at IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_tenant_active_modules_lookup
    ON tenant_active_modules (tenant_id, status, module_id);

-- 5. Per-Tenant Encrypted BYOC Plugin Credentials (RLS-Enforced, AES-256-GCM ciphertext only)
CREATE TABLE IF NOT EXISTS tenant_plugin_credentials (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           UUID NOT NULL,
    module_id           TEXT NOT NULL REFERENCES module_catalog(module_id) ON DELETE RESTRICT,
    merchant_id         TEXT NOT NULL DEFAULT '',
    endpoint_mode       TEXT NOT NULL DEFAULT 'CLOUD' CHECK (endpoint_mode IN ('CLOUD', 'LOCAL_POS')),
    endpoint_url        TEXT NOT NULL DEFAULT '',
    encrypted_secret    JSONB NOT NULL DEFAULT '{}'::jsonb,
    secret_preview      TEXT NOT NULL DEFAULT '',
    last_tested_at      TIMESTAMPTZ,
    last_test_ok        BOOLEAN NOT NULL DEFAULT FALSE,
    last_test_detail    TEXT NOT NULL DEFAULT '',
    configured_by       UUID,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_tenant_plugin_cred UNIQUE (tenant_id, module_id)
);

CREATE INDEX IF NOT EXISTS idx_tenant_plugin_cred_tenant ON tenant_plugin_credentials (tenant_id);

-- 6. PostgreSQL 16 Row-Level Security (Strict Fail-Closed Tenant Isolation)
--    Assumes application DB role is non-owner and lacks BYPASSRLS.
ALTER TABLE tenant_active_modules ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_active_modules FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_tenant_active_modules_isolation ON tenant_active_modules;
CREATE POLICY rls_tenant_active_modules_isolation ON tenant_active_modules
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

ALTER TABLE tenant_plugin_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_plugin_credentials FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_tenant_plugin_credentials_isolation ON tenant_plugin_credentials;
CREATE POLICY rls_tenant_plugin_credentials_isolation ON tenant_plugin_credentials
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

-- 7. Seed Canonical Module Catalog (Idempotent ON CONFLICT DO NOTHING)
INSERT INTO module_catalog (module_id, name, short_name, layer, billing_tier, monthly_price_pkr, is_core, requires_byoc, trial_days_allowed, description)
VALUES
    -- Thin Core (Always Active, Rs 0/mo)
    ('CORE-01', 'POS Till & Fast Checkout', 'POS Till', 'CORE', 'THIN_CORE', 0, TRUE, FALSE, 0, 'Core register, integer paisa cart, split tenders, and thermal receipts.'),
    ('CORE-02', 'Shifts & Blind Close-Z', 'Shifts & Z', 'CORE', 'THIN_CORE', 0, TRUE, FALSE, 0, 'Opening float, cash drops, no-sale audit, and blind cash count reconciliation.'),
    ('CORE-03', 'Menu Catalog & Modifiers', 'Catalog', 'CORE', 'THIN_CORE', 0, TRUE, FALSE, 0, 'Categories, modifiers, 86 instant toggle, and branch pricing.'),
    ('CORE-04', 'Double-Entry Core Ledger', 'Core Ledger', 'CORE', 'THIN_CORE', 0, TRUE, FALSE, 0, 'Balanced journal posting (SUM(debit) = SUM(credit)) in integer paisa.'),
    ('CORE-05', 'Rektrs ID & Staff PIN RBAC', 'Auth & RBAC', 'CORE', 'THIN_CORE', 0, TRUE, FALSE, 0, 'OIDC owner login, scrypt/PBKDF2 staff PINs, and immutable audit log.'),
    ('CORE-06', 'Offline Edge Outbox & Sync', 'Offline Edge', 'CORE', 'THIN_CORE', 0, TRUE, FALSE, 0, 'Idempotent offline queue and real-time terminal presence sync.'),
    -- Operational Modules M-01..14
    ('M-01', 'Kitchen Display System (KDS)', 'KDS', 'OPERATIONAL', 'ALA_CARTE', 2000, FALSE, FALSE, 14, 'Dark-slate kitchen screens, station routing, SLA timers, and Expo bump.'),
    ('M-02', 'Dine-In Floor Plan & Waitlist', 'Floor & Tables', 'OPERATIONAL', 'ALA_CARTE', 2500, FALSE, FALSE, 14, 'Interactive table map, coursing, table transfers, and waiter handheld.'),
    ('M-03', 'Split Checks & Course Billing', 'Split Checks', 'OPERATIONAL', 'ALA_CARTE', 1500, FALSE, FALSE, 14, 'Deterministic N-way paisa splits and per-seat billing.'),
    ('M-04', 'Mandi Procurement & Recipe Costing', 'Inventory & COGS', 'OPERATIONAL', 'ALA_CARTE', 3000, FALSE, FALSE, 14, 'Ingredient recipes, trim/wastage factors, batch scaling, and Mandi rates.'),
    ('M-05', 'Combos & Happy Hour Pricing', 'Combos & Promo', 'OPERATIONAL', 'ALA_CARTE', 1500, FALSE, FALSE, 14, 'Combo slot upcharges and scheduled time-window pricing.'),
    ('M-06', 'In-House Rider Dispatch & Float', 'Rider Dispatch', 'OPERATIONAL', 'ALA_CARTE', 2500, FALSE, FALSE, 14, 'Own-fleet delivery dispatch, COD float tracking, and rider settlement.'),
    ('M-07', 'Corporate Khata & Udhaar Credit', 'Corporate Khata', 'OPERATIONAL', 'ALA_CARTE', 2500, FALSE, FALSE, 14, 'B2B monthly billing, employee daily meal caps, and WHT statements.'),
    ('M-08', 'Owner Live Pulse & CCTV Anti-Fraud', 'Owner Pulse', 'OPERATIONAL', 'ALA_CARTE', 2000, FALSE, FALSE, 14, 'Live KPI telemetry, void/discount anomaly flags, and NVR bookmarks.'),
    ('M-09', 'QR Table Self-Ordering', 'QR Dine-In', 'OPERATIONAL', 'ALA_CARTE', 2500, FALSE, FALSE, 14, 'Guest table QR ordering with PIN verification and digital checkout.'),
    ('M-10', '3rd-Party Delivery Aggregator Hub', 'Aggregators', 'OPERATIONAL', 'ALA_CARTE', 3500, FALSE, FALSE, 14, 'Foodpanda, Yango Food & Krave Mart sync, Account 1205 clearing, and payout audit.'),
    ('M-11', 'Direct Branded Webstore', 'Webstore', 'OPERATIONAL', 'ALA_CARTE', 3000, FALSE, FALSE, 14, 'Commission-free online ordering storefront connected directly to KDS.'),
    ('M-12', 'Workforce Roster, Geo-Clock & Payroll', 'Workforce', 'OPERATIONAL', 'ALA_CARTE', 2500, FALSE, FALSE, 14, 'GPS attendance, peshgi advances, tip pooling, and monthly payslips.'),
    ('M-13', 'Digital Menu Board TV', 'Menu TV', 'OPERATIONAL', 'ALA_CARTE', 1500, FALSE, FALSE, 14, 'High-contrast dark-slate lobby TV display synced with live 86 status.'),
    ('M-14', 'Guest Review Interceptor', 'Reviews', 'OPERATIONAL', 'ALA_CARTE', 1500, FALSE, FALSE, 14, 'Routes 5-star reviews to Google Maps and 1-3 star issues to Manager WhatsApp.'),
    -- Fiscal, Payment & Comms BYOC Plugins P-01..09
    ('P-01', 'PRA e-IMS Dual-Tax Fiscal Plugin', 'PRA e-IMS', 'PLUGIN', 'BYOC_PLUGIN', 0, FALSE, TRUE, 14, 'Punjab Revenue Authority 16% cash / 8% digital live fiscalization.'),
    ('P-02', 'FBR PRAL POS Fiscal Plugin', 'FBR PRAL', 'PLUGIN', 'BYOC_PLUGIN', 0, FALSE, TRUE, 14, 'Federal Board of Revenue Tier-1 real-time invoice reporting.'),
    ('P-03', 'SRB / KPRA Provincial Fiscal Plugin', 'SRB / KPRA', 'PLUGIN', 'BYOC_PLUGIN', 0, FALSE, TRUE, 14, 'Sindh & KP provincial sales tax reporting adapter.'),
    ('P-04', 'JazzCash Merchant Payment Gateway', 'JazzCash', 'PLUGIN', 'BYOC_PLUGIN', 0, FALSE, TRUE, 14, 'BYOC JazzCash MWALLET / QR checkout with HMAC IPN verification.'),
    ('P-05', 'EasyPaisa Merchant Payment Gateway', 'EasyPaisa', 'PLUGIN', 'BYOC_PLUGIN', 0, FALSE, TRUE, 14, 'BYOC EasyPaisa instant checkout and settlement webhook.'),
    ('P-06', 'Raast Instant Bank QR Plugin', 'Raast QR', 'PLUGIN', 'BYOC_PLUGIN', 0, FALSE, TRUE, 14, 'SBP Raast dynamic QR generation and instant settlement confirmation.'),
    ('P-07', 'Sendqon WhatsApp Business API', 'Sendqon WA', 'PLUGIN', 'BYOC_PLUGIN', 2000, FALSE, TRUE, 14, 'Digital WhatsApp receipts, waitlist alerts, rider PINs, and owner pulse.'),
    ('P-08', 'Aggregator POS Webhook Plugin', 'Agg Plugin', 'PLUGIN', 'BYOC_PLUGIN', 0, FALSE, TRUE, 14, 'Encrypted Foodpanda / Yango Food webhook credentials vault.'),
    ('P-09', 'ZATCA Phase-2 GCC E-Invoicing', 'ZATCA VAT', 'PLUGIN', 'BYOC_PLUGIN', 3000, FALSE, TRUE, 14, 'Saudi 15% VAT TLV QR & CSID clearance integration.'),
    -- Enterprise Add-Ons E-01..08
    ('E-01', 'WhatsApp AI Order & Voice Bot', 'WA AI Bot', 'ENTERPRISE', 'ENTERPRISE', 6000, FALSE, FALSE, 14, 'Conversational Urdu/English WhatsApp ordering directly to POS.'),
    ('E-02', 'Central Commissary & Kitchen Transfers', 'Commissary', 'ENTERPRISE', 'ENTERPRISE', 5000, FALSE, FALSE, 14, 'Central prep kitchen production orders and inter-branch stock transfers.'),
    ('E-03', 'Multi-Branch Franchise Royalty Engine', 'Franchise', 'ENTERPRISE', 'ENTERPRISE', 6000, FALSE, FALSE, 14, 'Consolidated multi-branch P&L and automated royalty calculations.'),
    ('E-04', 'Catering & Bulk Events ERP', 'Catering', 'ENTERPRISE', 'ENTERPRISE', 4000, FALSE, FALSE, 14, 'Banquet proposals, per-head scaling, and deposit ledgers.'),
    ('E-05', 'Smart Kitchen Weight Scale QC', 'Scale QC', 'ENTERPRISE', 'ENTERPRISE', 3500, FALSE, FALSE, 14, 'Portion-control weight tolerances at Expo station.'),
    ('E-06', 'AI Prep & Demand Forecasting', 'AI Forecast', 'ENTERPRISE', 'ENTERPRISE', 4500, FALSE, FALSE, 14, 'Weather, holiday, and historical sales-driven kitchen prep recommendations.'),
    ('E-07', 'Loyalty Cashback & Auto Supplier POs', 'Loyalty & PO', 'ENTERPRISE', 'ENTERPRISE', 4000, FALSE, FALSE, 14, 'Wallet cashback accrual and automatic low-stock supplier purchase orders.'),
    ('E-08', 'Multi-Brand Dark Kitchen Routing', 'Dark Brands', 'ENTERPRISE', 'ENTERPRISE', 4500, FALSE, FALSE, 14, 'Virtual brand menus routed cleanly through a single physical kitchen.')
ON CONFLICT (module_id) DO NOTHING;

-- 8. Seed Dependency & Auto-Bundle Rules (Idempotent)
INSERT INTO module_dependencies (module_id, depends_on_module_id, dependency_kind, requirement_group, auto_bundle_prompt)
VALUES
    -- Hard dependency: WhatsApp AI Bot & Review Interceptor require Sendqon (P-07)
    ('E-01', 'P-07', 'HARD', 'REQUIRED', 'WhatsApp AI Bot requires Sendqon WhatsApp Business API (P-07). Activate both together?'),
    ('M-14', 'P-07', 'HARD', 'REQUIRED', 'Review Interceptor alerts require Sendqon WhatsApp Business API (P-07). Activate both together?'),
    -- Hard operational dependencies
    ('M-03', 'M-02', 'HARD', 'REQUIRED', 'Split Checks & Course Billing works with Dine-In Floor Plan (M-02).'),
    ('M-09', 'M-02', 'HARD', 'REQUIRED', 'QR Table Self-Ordering requires Dine-In Floor Plan (M-02).'),
    ('E-02', 'M-04', 'HARD', 'REQUIRED', 'Central Commissary requires Inventory & Recipe Costing (M-04).'),
    -- ANY_OF_GROUP: QR Self-Ordering (M-09) & Direct Webstore (M-11) require at least one Payment Plugin (P-04/P-05/P-06)
    ('M-09', 'P-04', 'ANY_OF_GROUP', 'PAYMENT_GATEWAY', 'Enable at least one digital payment plugin (JazzCash P-04, EasyPaisa P-05, or Raast P-06) for QR checkout.'),
    ('M-09', 'P-05', 'ANY_OF_GROUP', 'PAYMENT_GATEWAY', 'Enable at least one digital payment plugin (JazzCash P-04, EasyPaisa P-05, or Raast P-06) for QR checkout.'),
    ('M-09', 'P-06', 'ANY_OF_GROUP', 'PAYMENT_GATEWAY', 'Enable at least one digital payment plugin (JazzCash P-04, EasyPaisa P-05, or Raast P-06) for QR checkout.'),
    ('M-11', 'P-04', 'ANY_OF_GROUP', 'PAYMENT_GATEWAY', 'Enable at least one digital payment plugin (JazzCash P-04, EasyPaisa P-05, or Raast P-06) for Webstore checkout.'),
    ('M-11', 'P-05', 'ANY_OF_GROUP', 'PAYMENT_GATEWAY', 'Enable at least one digital payment plugin (JazzCash P-04, EasyPaisa P-05, or Raast P-06) for Webstore checkout.'),
    ('M-11', 'P-06', 'ANY_OF_GROUP', 'PAYMENT_GATEWAY', 'Enable at least one digital payment plugin (JazzCash P-04, EasyPaisa P-05, or Raast P-06) for Webstore checkout.')
ON CONFLICT (module_id, depends_on_module_id, requirement_group) DO NOTHING;

COMMIT;
