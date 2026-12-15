-- Migration 013: Durable Tenant-Scoped Module State Store & Idempotency Registry (Phase 2 & 3)
-- Eliminates process-local Map data loss across restarts and multi-instance deployments.

CREATE TABLE IF NOT EXISTS tenant_module_states (
  tenant_id TEXT NOT NULL,
  module_key TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  state_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, module_key)
);

CREATE INDEX IF NOT EXISTS idx_tenant_module_states_updated
  ON tenant_module_states (tenant_id, updated_at DESC);

ALTER TABLE tenant_module_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_module_states FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_module_states_isolation ON tenant_module_states;
CREATE POLICY tenant_module_states_isolation ON tenant_module_states
  USING (
    tenant_id = current_setting('app.current_tenant_id', true)
    OR current_setting('app.bypass_tenant_rls', true) = 'on'
  )
  WITH CHECK (
    tenant_id = current_setting('app.current_tenant_id', true)
    OR current_setting('app.bypass_tenant_rls', true) = 'on'
  );

CREATE TABLE IF NOT EXISTS api_idempotency_keys (
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_status INTEGER NOT NULL,
  response_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_api_idempotency_expires
  ON api_idempotency_keys (expires_at);

ALTER TABLE api_idempotency_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_idempotency_keys FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS api_idempotency_keys_isolation ON api_idempotency_keys;
CREATE POLICY api_idempotency_keys_isolation ON api_idempotency_keys
  USING (
    tenant_id = current_setting('app.current_tenant_id', true)
    OR current_setting('app.bypass_tenant_rls', true) = 'on'
  )
  WITH CHECK (
    tenant_id = current_setting('app.current_tenant_id', true)
    OR current_setting('app.bypass_tenant_rls', true) = 'on'
  );
