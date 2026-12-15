-- Migration 016: Distributed Coordination, Rate Limits, Lease Locks & Delta Sync (Phase 5)
-- Enables multi-replica horizontal scaling without process-local single-node bottlenecks.

CREATE TABLE IF NOT EXISTS distributed_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  hit_count INTEGER NOT NULL DEFAULT 1,
  window_reset_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_distributed_rate_limits_reset
  ON distributed_rate_limits (window_reset_at);

CREATE TABLE IF NOT EXISTS distributed_locks (
  lock_key TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  acquired_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_distributed_locks_expires
  ON distributed_locks (expires_at);

CREATE TABLE IF NOT EXISTS tenant_delta_events (
  seq_id BIGSERIAL PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  op TEXT NOT NULL,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tenant_delta_events_cursor
  ON tenant_delta_events (tenant_id, seq_id ASC);

ALTER TABLE tenant_delta_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_delta_events FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_delta_events_isolation ON tenant_delta_events;
CREATE POLICY tenant_delta_events_isolation ON tenant_delta_events
  USING (
    tenant_id = current_setting('app.current_tenant_id', true)
    OR current_setting('app.bypass_tenant_rls', true) = 'on'
  )
  WITH CHECK (
    tenant_id = current_setting('app.current_tenant_id', true)
    OR current_setting('app.bypass_tenant_rls', true) = 'on'
  );
