-- =============================================================================
-- Rektrs Restaurant System — 3rd-Party Delivery Aggregator Hub Migration
-- PostgreSQL 16+ | Row-Level Security (RLS) Multi-Tenant Isolation
-- Platforms: FOODPANDA (Delivery Hero POS Plugin API), YANGO_FOOD, KRAVE_MART
-- =============================================================================

BEGIN;

-- 1. Enum types (idempotent creation)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'aggregator_platform') THEN
        CREATE TYPE aggregator_platform AS ENUM ('FOODPANDA', 'YANGO_FOOD', 'KRAVE_MART');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'aggregator_order_state') THEN
        CREATE TYPE aggregator_order_state AS ENUM (
            'RECEIVED',
            'ACCEPTED',
            'REJECTED',
            'PREPARING',
            'READY_FOR_PICKUP',
            'HANDED_TO_PARTNER',
            'CANCELLED_PRE_COOK',
            'PARTNER_COMPENSATION_CLAIM'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'aggregator_rider_state') THEN
        CREATE TYPE aggregator_rider_state AS ENUM (
            'WAITING_ASSIGNMENT',
            'RIDER_ARRIVING',
            'COURIER_ARRIVED_AT_VENDOR',
            'RIDER_WAITING_WARNING',
            'ORDER_PICKED_UP'
        );
    END IF;
END$$;

-- 2. aggregator_connections: Encrypted credentials, store pause toggle, commission defaults
CREATE TABLE IF NOT EXISTS aggregator_connections (
    id                      TEXT PRIMARY KEY,
    tenant_id               TEXT NOT NULL,
    platform                aggregator_platform NOT NULL,
    vendor_code             TEXT NOT NULL,
    encrypted_api_key       TEXT NOT NULL DEFAULT '',
    encrypted_webhook_secret TEXT NOT NULL DEFAULT '',
    commission_bps          INTEGER NOT NULL DEFAULT 2200 CHECK (commission_bps >= 0 AND commission_bps <= 10000),
    wht_bps                 INTEGER NOT NULL DEFAULT 200 CHECK (wht_bps >= 0 AND wht_bps <= 10000),
    auto_accept_orders      BOOLEAN NOT NULL DEFAULT TRUE,
    store_paused            BOOLEAN NOT NULL DEFAULT FALSE,
    default_prep_minutes    INTEGER NOT NULL DEFAULT 20 CHECK (default_prep_minutes BETWEEN 5 AND 180),
    packaging_sku_id        TEXT,
    last_webhook_at         TIMESTAMPTZ,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, platform)
);

CREATE INDEX IF NOT EXISTS idx_agg_conn_tenant ON aggregator_connections (tenant_id);

-- 3. aggregator_item_mappings: External SKU -> POS menu item + separate aggregator markup price
-- Keeps Aggregator Gross Price strictly decoupled from Dine-In / POS base menu pricing.
CREATE TABLE IF NOT EXISTS aggregator_item_mappings (
    id                           TEXT PRIMARY KEY,
    tenant_id                    TEXT NOT NULL,
    platform                     aggregator_platform NOT NULL,
    external_sku                 TEXT NOT NULL,
    external_name                TEXT NOT NULL,
    internal_item_id             TEXT NOT NULL,
    aggregator_gross_price_paisa BIGINT NOT NULL CHECK (aggregator_gross_price_paisa >= 0),
    pos_base_price_paisa         BIGINT NOT NULL CHECK (pos_base_price_paisa >= 0),
    is_available                 BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at                   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, platform, external_sku)
);

CREATE INDEX IF NOT EXISTS idx_agg_map_tenant_item ON aggregator_item_mappings (tenant_id, internal_item_id);

-- 4. aggregator_orders: Idempotent webhook ledger + state machine + Delivery Hero callbackUrls
-- External riders bypass in-house dispatch; settlement auto-posts to Ledger Account 1205 (SETTLED_EXTERNAL).
CREATE TABLE IF NOT EXISTS aggregator_orders (
    id                          TEXT PRIMARY KEY,
    tenant_id                   TEXT NOT NULL,
    platform                    aggregator_platform NOT NULL,
    aggregator_order_id         TEXT NOT NULL,
    short_pickup_code           TEXT NOT NULL,
    pos_order_id                TEXT,
    expedition_type             TEXT NOT NULL DEFAULT 'delivery',
    external_rider_only         BOOLEAN NOT NULL DEFAULT TRUE,
    rider_pickup_time           TIMESTAMPTZ,
    state                       aggregator_order_state NOT NULL DEFAULT 'RECEIVED',
    rider_state                 aggregator_rider_state NOT NULL DEFAULT 'WAITING_ASSIGNMENT',
    settlement_status           TEXT NOT NULL DEFAULT 'SETTLED_EXTERNAL',
    ledger_account_code         TEXT NOT NULL DEFAULT '1205',
    aggregator_gross_paisa      BIGINT NOT NULL CHECK (aggregator_gross_paisa >= 0),
    pos_base_gross_paisa        BIGINT NOT NULL DEFAULT 0 CHECK (pos_base_gross_paisa >= 0),
    expected_commission_paisa   BIGINT NOT NULL DEFAULT 0 CHECK (expected_commission_paisa >= 0),
    compensation_claim_paisa    BIGINT NOT NULL DEFAULT 0 CHECK (compensation_claim_paisa >= 0),
    prep_minutes                INTEGER NOT NULL DEFAULT 20,
    cooking_started_at          TIMESTAMPTZ,
    prepared_at                 TIMESTAMPTZ,
    picked_up_at                TIMESTAMPTZ,
    cancelled_at                TIMESTAMPTZ,
    cancel_reason               TEXT,
    callback_urls               JSONB NOT NULL DEFAULT '{}'::jsonb,
    callback_log                JSONB NOT NULL DEFAULT '[]'::jsonb,
    raw_payload                 JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_aggregator_order_idempotent UNIQUE (tenant_id, platform, aggregator_order_id)
);

CREATE INDEX IF NOT EXISTS idx_agg_orders_tenant_state ON aggregator_orders (tenant_id, state, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agg_orders_pos_order ON aggregator_orders (tenant_id, pos_order_id);

-- 5. aggregator_outbox: Transactional non-blocking callback delivery queue (orderAcceptedUrl, orderPreparedUrl, etc.)
CREATE TABLE IF NOT EXISTS aggregator_outbox (
    id                  TEXT PRIMARY KEY,
    tenant_id           TEXT NOT NULL,
    aggregator_order_id TEXT NOT NULL REFERENCES aggregator_orders(id) ON DELETE CASCADE,
    event_type          TEXT NOT NULL, -- ORDER_ACCEPTED | ORDER_REJECTED | ORDER_PREPARED | PREP_TIME_ADJUSTED
    target_url          TEXT NOT NULL,
    payload             JSONB NOT NULL DEFAULT '{}'::jsonb,
    status              TEXT NOT NULL DEFAULT 'PENDING', -- PENDING | DELIVERED | FAILED
    attempts            INTEGER NOT NULL DEFAULT 0,
    last_http_status    INTEGER,
    last_error          TEXT,
    next_retry_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    delivered_at        TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agg_outbox_pending ON aggregator_outbox (status, next_retry_at) WHERE status = 'PENDING';

-- 6. aggregator_payout_batches: Weekly / Bi-Weekly bank payout reconciliation header
CREATE TABLE IF NOT EXISTS aggregator_payout_batches (
    id                      TEXT PRIMARY KEY,
    tenant_id               TEXT NOT NULL,
    platform                aggregator_platform NOT NULL,
    statement_reference     TEXT NOT NULL,
    period_start            DATE,
    period_end              DATE,
    gross_sales_paisa       BIGINT NOT NULL DEFAULT 0,
    commission_paisa        BIGINT NOT NULL DEFAULT 0,
    promo_discount_paisa    BIGINT NOT NULL DEFAULT 0,
    wht_paisa               BIGINT NOT NULL DEFAULT 0,
    net_bank_payout_paisa   BIGINT NOT NULL DEFAULT 0,
    discrepancy_count       INTEGER NOT NULL DEFAULT 0,
    discrepancy_total_paisa BIGINT NOT NULL DEFAULT 0,
    status                  TEXT NOT NULL DEFAULT 'PREVIEW', -- PREVIEW | POSTED
    journal_entry_id        TEXT,
    uploaded_by             TEXT,
    posted_at               TIMESTAMPTZ,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, platform, statement_reference)
);

CREATE INDEX IF NOT EXISTS idx_agg_payout_batches_tenant ON aggregator_payout_batches (tenant_id, created_at DESC);

-- 7. aggregator_payout_lines: Per-order payout reconciliation lines & discrepancy flags
CREATE TABLE IF NOT EXISTS aggregator_payout_lines (
    id                          TEXT PRIMARY KEY,
    tenant_id                   TEXT NOT NULL,
    batch_id                    TEXT NOT NULL REFERENCES aggregator_payout_batches(id) ON DELETE CASCADE,
    aggregator_order_id         TEXT NOT NULL,
    pos_order_id                TEXT,
    csv_gross_paisa             BIGINT NOT NULL DEFAULT 0,
    pos_gross_paisa             BIGINT NOT NULL DEFAULT 0,
    commission_paisa            BIGINT NOT NULL DEFAULT 0,
    expected_commission_paisa   BIGINT NOT NULL DEFAULT 0,
    promo_discount_paisa        BIGINT NOT NULL DEFAULT 0,
    wht_paisa                   BIGINT NOT NULL DEFAULT 0,
    net_payout_paisa            BIGINT NOT NULL DEFAULT 0,
    compensation_claim_paisa    BIGINT NOT NULL DEFAULT 0,
    discrepancy_code            TEXT NOT NULL DEFAULT 'MATCHED', -- MATCHED | MISSING_IN_POS | MISSING_PAYOUT | COMMISSION_OVERCHARGE | LATE_CANCEL_CLAIM_UNPAID | AMOUNT_MISMATCH
    discrepancy_paisa           BIGINT NOT NULL DEFAULT 0,
    discrepancy_note            TEXT NOT NULL DEFAULT '',
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agg_payout_lines_batch ON aggregator_payout_lines (batch_id);
CREATE INDEX IF NOT EXISTS idx_agg_payout_lines_tenant_order ON aggregator_payout_lines (tenant_id, aggregator_order_id);

-- =============================================================================
-- Row-Level Security (RLS) Multi-Tenant Isolation Policies
-- Application sets `SET LOCAL app.current_tenant_id = '<tenant_id>';` per txn.
-- =============================================================================

ALTER TABLE aggregator_connections    ENABLE ROW LEVEL SECURITY;
ALTER TABLE aggregator_item_mappings  ENABLE ROW LEVEL SECURITY;
ALTER TABLE aggregator_orders         ENABLE ROW LEVEL SECURITY;
ALTER TABLE aggregator_outbox         ENABLE ROW LEVEL SECURITY;
ALTER TABLE aggregator_payout_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE aggregator_payout_lines   ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_aggregator_connections_tenant ON aggregator_connections;
CREATE POLICY rls_aggregator_connections_tenant ON aggregator_connections
    USING (tenant_id = current_setting('app.current_tenant_id', true))
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true));

DROP POLICY IF EXISTS rls_aggregator_item_mappings_tenant ON aggregator_item_mappings;
CREATE POLICY rls_aggregator_item_mappings_tenant ON aggregator_item_mappings
    USING (tenant_id = current_setting('app.current_tenant_id', true))
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true));

DROP POLICY IF EXISTS rls_aggregator_orders_tenant ON aggregator_orders;
CREATE POLICY rls_aggregator_orders_tenant ON aggregator_orders
    USING (tenant_id = current_setting('app.current_tenant_id', true))
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true));

DROP POLICY IF EXISTS rls_aggregator_outbox_tenant ON aggregator_outbox;
CREATE POLICY rls_aggregator_outbox_tenant ON aggregator_outbox
    USING (tenant_id = current_setting('app.current_tenant_id', true))
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true));

DROP POLICY IF EXISTS rls_aggregator_payout_batches_tenant ON aggregator_payout_batches;
CREATE POLICY rls_aggregator_payout_batches_tenant ON aggregator_payout_batches
    USING (tenant_id = current_setting('app.current_tenant_id', true))
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true));

DROP POLICY IF EXISTS rls_aggregator_payout_lines_tenant ON aggregator_payout_lines;
CREATE POLICY rls_aggregator_payout_lines_tenant ON aggregator_payout_lines
    USING (tenant_id = current_setting('app.current_tenant_id', true))
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true));

COMMIT;
