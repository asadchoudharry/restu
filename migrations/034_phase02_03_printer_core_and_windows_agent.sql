-- Migration 034: Phase 02 Printer Core & Phase 03 Windows Print Agent
-- Strictly additive, forward-only, zero destructive DDL, FORCE RLS + guarded restu_app grants.
-- Preserves all existing migrations (001–033) and legacy print_spool_jobs / JSONB printer configs.

-- 1. Enrolled Windows Print Agent Stations (outbound TLS polling + scoped local LAN intake)
CREATE TABLE IF NOT EXISTS print_agent_stations (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  station_name TEXT NOT NULL,
  enrollment_code_hash TEXT,
  enrollment_expires_at TIMESTAMPTZ,
  token_hash TEXT,
  lan_secret_hash TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ENROLLED', 'REVOKED')),
  lan_endpoint_url TEXT,
  agent_version TEXT,
  os_platform TEXT DEFAULT 'win32',
  heartbeat_ttl_sec INTEGER NOT NULL DEFAULT 30,
  last_heartbeat_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_print_agent_stations_tenant_branch
  ON print_agent_stations (tenant_id, branch_id, status);

-- 2. Registered Multi-Bluetooth, Multi-USB/COM, LAN 9100 & WAN Relay Devices
CREATE TABLE IF NOT EXISTS print_devices (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  station_id TEXT,
  stable_hardware_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  transport TEXT NOT NULL CHECK (transport IN ('USB', 'COM', 'BLUETOOTH', 'LAN_9100', 'WAN_RELAY')),
  purpose TEXT NOT NULL CHECK (purpose IN ('BILL_DOCUMENT', 'KOT_KITCHEN', 'AUXILIARY')),
  bluetooth_address TEXT,
  bluetooth_name TEXT,
  usb_vid TEXT,
  usb_pid TEXT,
  com_port TEXT,
  lan_host TEXT,
  lan_port INTEGER DEFAULT 9100,
  status TEXT NOT NULL DEFAULT 'NOT_CONNECTED' CHECK (status IN ('CONNECTED', 'NOT_CONNECTED')),
  last_connected_at TIMESTAMPTZ,
  last_heartbeat_at TIMESTAMPTZ,
  last_disconnect_reason TEXT,
  capabilities_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, branch_id, stable_hardware_id),
  -- Hard lock: JP80M_02DC is the POS/USB printer's Bluetooth name and must NEVER be saved as a KOT printer
  CONSTRAINT chk_kot_never_jp80m_02dc CHECK (
    NOT (purpose = 'KOT_KITCHEN' AND UPPER(COALESCE(bluetooth_name, '')) = 'JP80M_02DC')
  )
);

CREATE INDEX IF NOT EXISTS idx_print_devices_tenant_branch_purpose
  ON print_devices (tenant_id, branch_id, purpose, active);

-- 3. Durable Transactional Print Jobs with Single-Print Idempotency & UNKNOWN State
CREATE TABLE IF NOT EXISTS print_durable_jobs (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  station_id TEXT,
  document_type TEXT NOT NULL CHECK (document_type IN ('BILL', 'PRE_BILL', 'Z_REPORT', 'DOCUMENT', 'KOT')),
  source_id TEXT NOT NULL,
  source_revision INTEGER NOT NULL DEFAULT 1,
  kitchen_id TEXT,
  kitchen_name TEXT,
  target_device_id TEXT,
  allowed_transport TEXT NOT NULL CHECK (allowed_transport IN ('USB_COM', 'BLUETOOTH_JP80M_A6CF')),
  idempotency_key TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  payload_base64 TEXT NOT NULL,
  copy_number INTEGER NOT NULL DEFAULT 1,
  is_reprint BOOLEAN NOT NULL DEFAULT FALSE,
  state TEXT NOT NULL DEFAULT 'QUEUED' CHECK (state IN ('QUEUED', 'CLAIMED', 'SENDING', 'ACKED', 'FAILED', 'UNKNOWN', 'CANCELLED')),
  lease_token TEXT,
  claimed_by TEXT,
  claimed_at TIMESTAMPTZ,
  lease_expires_at TIMESTAMPTZ,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  last_error TEXT,
  send_intent_at TIMESTAMPTZ,
  acked_at TIMESTAMPTZ,
  resolved_by TEXT,
  resolved_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_print_durable_jobs_tenant_branch_state
  ON print_durable_jobs (tenant_id, branch_id, state, created_at ASC);

-- 4. Print Job Attempt & Audit Log
CREATE TABLE IF NOT EXISTS print_job_attempt_logs (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  job_id TEXT NOT NULL,
  attempt_number INTEGER NOT NULL DEFAULT 0,
  station_id TEXT,
  device_id TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('CLAIMED', 'SEND_INTENT', 'ACKED', 'FAILED', 'UNKNOWN', 'SKIPPED_OFFLINE', 'REPRINT_REQUESTED', 'UNKNOWN_RESOLVED')),
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, job_id) REFERENCES print_durable_jobs (tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_print_job_attempts_tenant_job
  ON print_job_attempt_logs (tenant_id, job_id, created_at DESC);

-- ============================================================================
-- Enable & Force Row-Level Security (FORCE RLS) + Tenant Isolation Policies
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
  all_tables TEXT[] := ARRAY[
    'print_agent_stations',
    'print_devices',
    'print_durable_jobs',
    'print_job_attempt_logs'
  ];
BEGIN
  FOREACH tbl IN ARRAY all_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I;', tbl || '_tenant_isolation', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (tenant_id = current_setting(''app.current_tenant_id'', true) OR current_setting(''app.platform_bypass'', true) IN (''platform_admin'', ''on'')) WITH CHECK (tenant_id = current_setting(''app.current_tenant_id'', true) OR current_setting(''app.platform_bypass'', true) IN (''platform_admin'', ''on''));',
      tbl || '_tenant_isolation', tbl
    );
  END LOOP;
END $$;

-- ============================================================================
-- Guarded restu_app grants + REVOKE TRUNCATE, DELETE (provisioning-safe)
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
  all_tables TEXT[] := ARRAY[
    'print_agent_stations',
    'print_devices',
    'print_durable_jobs',
    'print_job_attempt_logs'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restu_app') THEN
    FOREACH tbl IN ARRAY all_tables LOOP
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO restu_app;', tbl);
      EXECUTE format('REVOKE TRUNCATE, DELETE ON %I FROM restu_app;', tbl);
    END LOOP;
  END IF;
END $$;
