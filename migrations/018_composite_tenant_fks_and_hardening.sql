-- ============================================================================
-- Migration 018: Composite Tenant-Scoped Foreign Keys (RLS-001) &
-- Normalized Ledger Reconciliation Outbox (DB-004)
-- ============================================================================
-- Additive, idempotent migration strengthening cross-tenant relational
-- integrity on warehouse tables and tracking any normalized ledger sync
-- discrepancies for deterministic retry/reconciliation.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'warehouses') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'uq_warehouses_tenant_id_id'
    ) THEN
      ALTER TABLE warehouses ADD CONSTRAINT uq_warehouses_tenant_id_id UNIQUE (tenant_id, id);
    END IF;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'warehouse_stock_levels') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_wsl_tenant_warehouse') THEN
      ALTER TABLE warehouse_stock_levels
        ADD CONSTRAINT fk_wsl_tenant_warehouse
        FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses(tenant_id, id) ON DELETE CASCADE;
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'warehouse_transfers') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_wt_tenant_from_warehouse') THEN
      ALTER TABLE warehouse_transfers
        ADD CONSTRAINT fk_wt_tenant_from_warehouse
        FOREIGN KEY (tenant_id, from_warehouse_id) REFERENCES warehouses(tenant_id, id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_wt_tenant_to_warehouse') THEN
      ALTER TABLE warehouse_transfers
        ADD CONSTRAINT fk_wt_tenant_to_warehouse
        FOREIGN KEY (tenant_id, to_warehouse_id) REFERENCES warehouses(tenant_id, id);
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'stock_blind_counts') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sbc_tenant_warehouse') THEN
      ALTER TABLE stock_blind_counts
        ADD CONSTRAINT fk_sbc_tenant_warehouse
        FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses(tenant_id, id);
    END IF;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS normalized_sync_outbox (
  id BIGSERIAL PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  snapshot_version BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'RECONCILED', 'FAILED')),
  error_message TEXT,
  attempts INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_normalized_sync_outbox_tenant_status
  ON normalized_sync_outbox (tenant_id, status, created_at DESC);

ALTER TABLE normalized_sync_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE normalized_sync_outbox FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_normalized_sync_outbox ON normalized_sync_outbox;
CREATE POLICY tenant_isolation_normalized_sync_outbox ON normalized_sync_outbox
  USING (tenant_id = current_setting('app.current_tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true));
