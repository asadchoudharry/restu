-- Phase 4: Complete BYOC Integrations, Persistent Outbox, Fiscal USIN, Payment Gateways & Aggregator Catalog Sync
-- Strictly additive & idempotent migration

CREATE TABLE IF NOT EXISTS integration_outbox_jobs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  job_type TEXT NOT NULL,
  reference_id TEXT NOT NULL,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'PENDING',
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 6,
  next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_http_status INTEGER,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_integration_outbox_tenant_status
  ON integration_outbox_jobs (tenant_id, status, next_retry_at);

CREATE TABLE IF NOT EXISTS fiscal_usin_records (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  order_number TEXT NOT NULL,
  authority TEXT NOT NULL,
  module_id TEXT NOT NULL,
  usin TEXT NOT NULL,
  authority_invoice_no TEXT,
  endpoint_mode TEXT NOT NULL DEFAULT 'CLOUD',
  status TEXT NOT NULL DEFAULT 'PENDING_LOCAL_IMS',
  taxable_paisa BIGINT NOT NULL DEFAULT 0,
  cash_tax_paisa BIGINT NOT NULL DEFAULT 0,
  digital_tax_paisa BIGINT NOT NULL DEFAULT 0,
  total_paisa BIGINT NOT NULL DEFAULT 0,
  qr_payload TEXT NOT NULL,
  retry_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fiscal_usin_tenant_order
  ON fiscal_usin_records (tenant_id, order_id);

CREATE TABLE IF NOT EXISTS payment_gateway_txns (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  order_id TEXT,
  provider TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'DYNAMIC_QR',
  merchant_txn_ref TEXT NOT NULL UNIQUE,
  amount_paisa BIGINT NOT NULL,
  refunded_paisa BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'INITIATED',
  qr_payload TEXT,
  customer_phone TEXT,
  ipn_verified BOOLEAN NOT NULL DEFAULT FALSE,
  ipn_raw_ref TEXT,
  journal_entry_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payment_gateway_txns_tenant
  ON payment_gateway_txns (tenant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS aggregator_catalog_sync_logs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  sync_kind TEXT NOT NULL,
  items_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'QUEUED',
  external_import_id TEXT,
  detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agg_catalog_sync_tenant
  ON aggregator_catalog_sync_logs (tenant_id, platform, created_at DESC);
