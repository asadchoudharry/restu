-- =============================================================================
-- Rektrs Restaurant System — EDGE-01 Local Edge Bridge & Offline Outbox Delta
-- Deterministic Causal Sync, Offline Guardrails & Conflict Audit Table
-- PostgreSQL 16+ | Strictly Additive Migration (IF NOT EXISTS) | Forced RLS
-- =============================================================================

BEGIN;

-- 1. Idempotent Enum Types
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'edge_causal_stage_enum') THEN
        CREATE TYPE edge_causal_stage_enum AS ENUM (
            'SHIFT_OPEN',
            'ORDER_CREATE',
            'PAYMENT_CAPTURE',
            'STOCK_DEPLETION',
            'CLOSE_Z'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'offline_conflict_code_enum') THEN
        CREATE TYPE offline_conflict_code_enum AS ENUM (
            'STOCK_NEGATIVE_SYNC',
            'CREDIT_LIMIT_EXCEEDED',
            'CORPORATE_LIMIT_EXCEEDED',
            'OFFLINE_TENDER_MANUAL_SLIP',
            'GIFT_CARD_OVERDRAWN',
            'LOYALTY_MISMATCH'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'offline_conflict_status_enum') THEN
        CREATE TYPE offline_conflict_status_enum AS ENUM (
            'OPEN',
            'MANAGER_SIGNED_OFF'
        );
    END IF;
END$$;

-- 2. Per-Tenant Offline Edge Guardrail Configuration (RLS-Enforced)
CREATE TABLE IF NOT EXISTS edge_offline_guardrails (
    tenant_id                        UUID PRIMARY KEY,
    offline_credit_buffer_cap_paisa  BIGINT NOT NULL DEFAULT 500000 CHECK (offline_credit_buffer_cap_paisa >= 0),
    require_manual_slip_ref          BOOLEAN NOT NULL DEFAULT TRUE,
    allow_negative_stock_sync        BOOLEAN NOT NULL DEFAULT TRUE,
    causal_batch_size                INTEGER NOT NULL DEFAULT 50 CHECK (causal_batch_size BETWEEN 1 AND 500),
    foot_pedal_enabled               BOOLEAN NOT NULL DEFAULT TRUE,
    bt_scale_enabled                 BOOLEAN NOT NULL DEFAULT FALSE,
    caller_id_enabled                BOOLEAN NOT NULL DEFAULT FALSE,
    caller_id_serial_port            TEXT NOT NULL DEFAULT '/dev/ttyUSB0',
    updated_by                       UUID,
    created_at                       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Post-Offline Conflict Audit Ledger (Non-Blocking Historical Sync, RLS-Enforced)
CREATE TABLE IF NOT EXISTS offline_sync_conflicts (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           UUID NOT NULL,
    idempotency_key     TEXT NOT NULL,
    causal_stage        edge_causal_stage_enum NOT NULL DEFAULT 'ORDER_CREATE',
    conflict_code       offline_conflict_code_enum NOT NULL,
    severity            TEXT NOT NULL DEFAULT 'CRITICAL' CHECK (severity IN ('WARNING', 'CRITICAL')),
    order_id            TEXT,
    order_number        TEXT,
    entity_type         TEXT NOT NULL DEFAULT 'INGREDIENT' CHECK (entity_type IN ('INGREDIENT', 'CUSTOMER', 'CORPORATE', 'TENDER', 'GIFT_CARD')),
    entity_ref          TEXT NOT NULL,
    entity_name         TEXT NOT NULL,
    delta_numeric       NUMERIC(12, 2) NOT NULL DEFAULT 0,
    delta_paisa         BIGINT NOT NULL DEFAULT 0,
    threshold_paisa     BIGINT NOT NULL DEFAULT 0,
    detail              TEXT NOT NULL,
    status              offline_conflict_status_enum NOT NULL DEFAULT 'OPEN',
    signed_off_by       UUID,
    signed_off_by_name  TEXT,
    signed_off_note     TEXT,
    signed_off_at       TIMESTAMPTZ,
    queued_at           TIMESTAMPTZ,
    synced_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_offline_conflict_idempotent UNIQUE (tenant_id, idempotency_key, conflict_code, entity_ref)
);

CREATE INDEX IF NOT EXISTS idx_offline_sync_conflicts_tenant_status
    ON offline_sync_conflicts (tenant_id, status, synced_at DESC);

CREATE INDEX IF NOT EXISTS idx_offline_sync_conflicts_code
    ON offline_sync_conflicts (tenant_id, conflict_code);

-- 4. PostgreSQL 16 Row-Level Security (Strict Fail-Closed Multi-Tenant Isolation)
--    Application DB role must not be table owner and must not have BYPASSRLS.
ALTER TABLE edge_offline_guardrails ENABLE ROW LEVEL SECURITY;
ALTER TABLE edge_offline_guardrails FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_edge_offline_guardrails_isolation ON edge_offline_guardrails;
CREATE POLICY rls_edge_offline_guardrails_isolation ON edge_offline_guardrails
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

ALTER TABLE offline_sync_conflicts ENABLE ROW LEVEL SECURITY;
ALTER TABLE offline_sync_conflicts FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_offline_sync_conflicts_isolation ON offline_sync_conflicts;
CREATE POLICY rls_offline_sync_conflicts_isolation ON offline_sync_conflicts
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

COMMIT;
