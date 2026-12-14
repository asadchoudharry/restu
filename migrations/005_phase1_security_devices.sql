-- Migration 005: Phase 1 Critical Security, Dual-Actor Audit & Active Device Sessions
-- Strictly additive & idempotent (safe to replay)

ALTER TABLE audit_logs
  ADD COLUMN IF NOT EXISTS requested_by TEXT,
  ADD COLUMN IF NOT EXISTS approved_by TEXT,
  ADD COLUMN IF NOT EXISTS reason_code TEXT,
  ADD COLUMN IF NOT EXISTS amount_paisa BIGINT;

CREATE TABLE IF NOT EXISTS tenant_device_sessions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL DEFAULT 'main',
  device_id TEXT NOT NULL,
  device_label TEXT NOT NULL DEFAULT 'POS Terminal',
  surface TEXT NOT NULL DEFAULT 'pos',
  staff_id TEXT NOT NULL DEFAULT '',
  staff_name TEXT NOT NULL,
  role TEXT NOT NULL,
  ip TEXT NOT NULL DEFAULT '',
  geo_city TEXT NOT NULL DEFAULT '',
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS tenant_device_sessions_tenant_revoked_idx
  ON tenant_device_sessions (tenant_id, revoked_at);

CREATE INDEX IF NOT EXISTS tenant_device_sessions_staff_idx
  ON tenant_device_sessions (tenant_id, staff_id);

CREATE TABLE IF NOT EXISTS pin_lockout_counters (
  scope_key TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS pin_lockout_counters_tenant_idx
  ON pin_lockout_counters (tenant_id);
