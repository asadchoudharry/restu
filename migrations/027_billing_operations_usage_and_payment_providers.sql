-- ============================================================================
-- Migration 027: Billing Operations, Metered Usage Wallets & Payment Providers
-- Phase 05 (05-billing-operations-usage-and-payment-providers.md)
-- Additive, forward-only, idempotent, zero destructive operations.
-- Migrations 019-026 remain byte-identical.
-- ============================================================================

-- 1. Multi-currency versioned regional pricebooks (PKR/SAR/AED/USD/GBP)
-- Canonical PKR prices locked to owner baseline; international currencies
-- remain unconfigured (NULL / is_published = FALSE) until Super-Admin sets them.
CREATE TABLE IF NOT EXISTS regional_pricebook_version (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  currency                   TEXT NOT NULL CHECK (currency IN ('PKR', 'SAR', 'AED', 'USD', 'GBP')),
  version_number             INTEGER NOT NULL CHECK (version_number >= 1),
  eligible_countries_json    JSONB NOT NULL DEFAULT '[]'::jsonb,
  starter_monthly_minor      BIGINT CHECK (starter_monthly_minor IS NULL OR starter_monthly_minor >= 0),
  growth_monthly_minor       BIGINT CHECK (growth_monthly_minor IS NULL OR growth_monthly_minor >= 0),
  pro_monthly_minor          BIGINT CHECK (pro_monthly_minor IS NULL OR pro_monthly_minor >= 0),
  extra_branch_minor         BIGINT CHECK (extra_branch_minor IS NULL OR extra_branch_minor >= 0),
  franchise_outlet_minor     BIGINT CHECK (franchise_outlet_minor IS NULL OR franchise_outlet_minor >= 0),
  franchise_hq_minor         BIGINT CHECK (franchise_hq_minor IS NULL OR franchise_hq_minor >= 0),
  meter_rates_minor_json     JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_published               BOOLEAN NOT NULL DEFAULT FALSE,
  effective_from             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  effective_to               TIMESTAMPTZ,
  created_by                 TEXT NOT NULL,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, currency, version_number)
);

CREATE INDEX IF NOT EXISTS idx_regional_pricebook_active
  ON regional_pricebook_version (tenant_id, currency, is_published, effective_from DESC);

-- 2. Prepaid / credit-controlled tenant usage wallet (integer minor units)
CREATE TABLE IF NOT EXISTS wallet (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  currency                   TEXT NOT NULL CHECK (currency IN ('PKR', 'SAR', 'AED', 'USD', 'GBP')),
  balance_minor              BIGINT NOT NULL DEFAULT 0,
  reserved_minor             BIGINT NOT NULL DEFAULT 0 CHECK (reserved_minor >= 0),
  credit_limit_minor         BIGINT NOT NULL DEFAULT 0 CHECK (credit_limit_minor >= 0),
  auto_topup_enabled         BOOLEAN NOT NULL DEFAULT FALSE,
  status                     TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'FROZEN', 'CLOSED')),
  version                    INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, currency),
  CHECK (balance_minor - reserved_minor >= -credit_limit_minor)
);

-- 3. Immutable append-only wallet ledger entries
CREATE TABLE IF NOT EXISTS wallet_entry (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  wallet_id                  TEXT NOT NULL,
  idempotency_key            TEXT NOT NULL,
  entry_type                 TEXT NOT NULL CHECK (entry_type IN (
    'TOPUP', 'USAGE_DEBIT', 'REFUND_CREDIT', 'CHARGEBACK_DEBIT', 'ADJUSTMENT', 'EXPIRY'
  )),
  currency                   TEXT NOT NULL CHECK (currency IN ('PKR', 'SAR', 'AED', 'USD', 'GBP')),
  delta_minor                BIGINT NOT NULL CHECK (delta_minor <> 0),
  balance_after_minor        BIGINT NOT NULL,
  reference_type             TEXT NOT NULL,
  reference_id               TEXT NOT NULL,
  actor_id                   TEXT NOT NULL,
  note                       TEXT,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, wallet_id) REFERENCES wallet (tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_wallet_entry_wallet_time
  ON wallet_entry (tenant_id, wallet_id, created_at DESC);

-- 4. Usage reservations (reserve -> commit / release lifecycle)
CREATE TABLE IF NOT EXISTS usage_reservation (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  wallet_id                  TEXT NOT NULL,
  idempotency_key            TEXT NOT NULL,
  meter_key                  TEXT NOT NULL CHECK (meter_key IN ('WHATSAPP', 'SMS', 'AI', 'OCR', 'ONLINE_ORDERS')),
  quantity                   INTEGER NOT NULL CHECK (quantity > 0),
  unit_rate_minor            BIGINT NOT NULL CHECK (unit_rate_minor >= 0),
  reserved_minor             BIGINT NOT NULL CHECK (reserved_minor >= 0),
  committed_minor            BIGINT NOT NULL DEFAULT 0 CHECK (committed_minor >= 0),
  released_minor             BIGINT NOT NULL DEFAULT 0 CHECK (released_minor >= 0),
  status                     TEXT NOT NULL DEFAULT 'RESERVED' CHECK (status IN ('RESERVED', 'COMMITTED', 'RELEASED', 'EXPIRED')),
  expires_at                 TIMESTAMPTZ NOT NULL,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, wallet_id) REFERENCES wallet (tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_usage_reservation_status
  ON usage_reservation (tenant_id, status, expires_at);

-- 5. Deduplicated metered usage events
CREATE TABLE IF NOT EXISTS usage_event (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  branch_id                  TEXT,
  reservation_id             TEXT,
  idempotency_key            TEXT NOT NULL,
  meter_key                  TEXT NOT NULL CHECK (meter_key IN ('WHATSAPP', 'SMS', 'AI', 'OCR', 'ONLINE_ORDERS')),
  quantity                   INTEGER NOT NULL CHECK (quantity > 0),
  unit_rate_minor            BIGINT NOT NULL CHECK (unit_rate_minor >= 0),
  total_minor                BIGINT NOT NULL CHECK (total_minor >= 0),
  currency                   TEXT NOT NULL CHECK (currency IN ('PKR', 'SAR', 'AED', 'USD', 'GBP')),
  provider_channel           TEXT,
  status                     TEXT NOT NULL DEFAULT 'COMMITTED' CHECK (status IN ('COMMITTED', 'RELEASED', 'FAILED')),
  metadata_json              JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, reservation_id) REFERENCES usage_reservation (tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_usage_event_meter_time
  ON usage_event (tenant_id, meter_key, occurred_at DESC);

-- 6. Immutable invoice ledger (fiscal tax = 0 unless configured applicable fiscal plugin)
CREATE TABLE IF NOT EXISTS invoice (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  invoice_number             TEXT NOT NULL,
  legal_entity_id            TEXT,
  billing_country            TEXT NOT NULL,
  currency                   TEXT NOT NULL CHECK (currency IN ('PKR', 'SAR', 'AED', 'USD', 'GBP')),
  pricebook_version_id       TEXT,
  fiscal_plugin_code         TEXT,
  subtotal_minor             BIGINT NOT NULL CHECK (subtotal_minor >= 0),
  tax_minor                  BIGINT NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  total_minor                BIGINT NOT NULL CHECK (total_minor >= 0),
  paid_minor                 BIGINT NOT NULL DEFAULT 0 CHECK (paid_minor >= 0),
  credited_minor             BIGINT NOT NULL DEFAULT 0 CHECK (credited_minor >= 0),
  balance_due_minor          BIGINT NOT NULL CHECK (balance_due_minor >= 0),
  status                     TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN (
    'DRAFT', 'OPEN', 'PARTIALLY_PAID', 'PAID', 'VOID', 'UNCOLLECTIBLE'
  )),
  issued_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  due_at                     TIMESTAMPTZ NOT NULL,
  paid_at                    TIMESTAMPTZ,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, invoice_number),
  CHECK (total_minor = subtotal_minor + tax_minor)
);

CREATE INDEX IF NOT EXISTS idx_invoice_status_due
  ON invoice (tenant_id, status, due_at);

-- 7. Invoice line items (immutable snapshot)
CREATE TABLE IF NOT EXISTS invoice_line (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  invoice_id                 TEXT NOT NULL,
  line_type                  TEXT NOT NULL CHECK (line_type IN (
    'SUBSCRIPTION', 'EXTRA_BRANCH', 'FRANCHISE_OUTLET', 'FRANCHISE_HQ', 'TERMINAL', 'USAGE_TOPUP', 'USAGE_OVERAGE', 'CREDIT_ADJUSTMENT'
  )),
  description                TEXT NOT NULL,
  quantity                   INTEGER NOT NULL CHECK (quantity > 0),
  unit_amount_minor          BIGINT NOT NULL,
  line_total_minor           BIGINT NOT NULL,
  metadata_json              JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoice (tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_invoice_line_invoice
  ON invoice_line (tenant_id, invoice_id);

-- 8. Payments (Stripe Billing / PayFast / PayTabs / Bank Slip / Manual)
CREATE TABLE IF NOT EXISTS payment (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  idempotency_key            TEXT NOT NULL,
  provider                   TEXT NOT NULL CHECK (provider IN (
    'STRIPE_BILLING', 'PAYFAST', 'PAYTABS', 'BANK_SLIP', 'MANUAL'
  )),
  provider_payment_ref       TEXT,
  currency                   TEXT NOT NULL CHECK (currency IN ('PKR', 'SAR', 'AED', 'USD', 'GBP')),
  amount_minor               BIGINT NOT NULL CHECK (amount_minor > 0),
  refunded_minor             BIGINT NOT NULL DEFAULT 0 CHECK (refunded_minor >= 0 AND refunded_minor <= amount_minor),
  chargeback_minor           BIGINT NOT NULL DEFAULT 0 CHECK (chargeback_minor >= 0 AND chargeback_minor <= amount_minor),
  status                     TEXT NOT NULL DEFAULT 'INITIATED' CHECK (status IN (
    'INITIATED', 'PENDING', 'UNKNOWN_TIMEOUT', 'SETTLED', 'FAILED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'CHARGEBACK'
  )),
  error_code                 TEXT,
  error_message              TEXT,
  reconciled_at              TIMESTAMPTZ,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_payment_provider_status
  ON payment (tenant_id, provider, status, created_at DESC);

-- 9. Payment-to-invoice allocations (ledger conservation)
CREATE TABLE IF NOT EXISTS allocation (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  payment_id                 TEXT NOT NULL,
  invoice_id                 TEXT NOT NULL,
  allocated_minor            BIGINT NOT NULL CHECK (allocated_minor > 0),
  reversed_minor             BIGINT NOT NULL DEFAULT 0 CHECK (reversed_minor >= 0 AND reversed_minor <= allocated_minor),
  created_by                 TEXT NOT NULL,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, payment_id) REFERENCES payment (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoice (tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_allocation_invoice
  ON allocation (tenant_id, invoice_id);

-- 10. Bank-slip verification queue with maker-checker & optimistic locking
-- Private receipt storage only; NEVER auto-credits on upload.
CREATE TABLE IF NOT EXISTS bank_slip_review (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  invoice_id                 TEXT NOT NULL,
  idempotency_key            TEXT NOT NULL,
  currency                   TEXT NOT NULL CHECK (currency IN ('PKR', 'SAR', 'AED', 'USD', 'GBP')),
  claimed_amount_minor       BIGINT NOT NULL CHECK (claimed_amount_minor > 0),
  bank_reference             TEXT NOT NULL,
  private_storage_key        TEXT NOT NULL,
  receipt_sha256             TEXT NOT NULL,
  retention_until            TIMESTAMPTZ NOT NULL,
  submitted_by               TEXT NOT NULL,
  reviewed_by                TEXT,
  approved_by                TEXT,
  decision_note              TEXT,
  status                     TEXT NOT NULL DEFAULT 'PENDING_REVIEW' CHECK (status IN (
    'PENDING_REVIEW', 'APPROVED', 'REJECTED'
  )),
  payment_id                 TEXT,
  version                    INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  submitted_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at                 TIMESTAMPTZ,
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoice (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, payment_id) REFERENCES payment (tenant_id, id) ON DELETE RESTRICT,
  CHECK (approved_by IS NULL OR approved_by <> submitted_by)
);

CREATE INDEX IF NOT EXISTS idx_bank_slip_status
  ON bank_slip_review (tenant_id, status, submitted_at DESC);

-- 11. Automated dunning policy (soft degradation only; POS checkout never locked mid-shift)
CREATE TABLE IF NOT EXISTS dunning_policy (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  enabled                    BOOLEAN NOT NULL DEFAULT TRUE,
  schedule_days_json         JSONB NOT NULL DEFAULT '[1, 3, 7, 14]'::jsonb,
  channels_json              JSONB NOT NULL DEFAULT '["SENDQON_WHATSAPP", "SENDQON_SMS"]'::jsonb,
  soft_degradation_day       INTEGER NOT NULL DEFAULT 7 CHECK (soft_degradation_day >= 1),
  pos_checkout_locked_mid_shift BOOLEAN NOT NULL DEFAULT FALSE CHECK (pos_checkout_locked_mid_shift = FALSE),
  updated_by                 TEXT NOT NULL,
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

-- 12. Automated collection & dunning attempts (Sendqon integration only)
CREATE TABLE IF NOT EXISTS collection_attempt (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  invoice_id                 TEXT NOT NULL,
  idempotency_key            TEXT NOT NULL,
  dunning_stage_day          INTEGER NOT NULL CHECK (dunning_stage_day >= 0),
  channel                    TEXT NOT NULL CHECK (channel IN ('SENDQON_WHATSAPP', 'SENDQON_SMS', 'EMAIL', 'PROVIDER_RETRY')),
  provider                   TEXT NOT NULL,
  status                     TEXT NOT NULL CHECK (status IN ('QUEUED', 'SENT', 'FAILED', 'UNCONFIGURED', 'SKIPPED')),
  external_ref               TEXT,
  error_code                 TEXT,
  error_message              TEXT,
  attempted_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoice (tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_collection_attempt_invoice
  ON collection_attempt (tenant_id, invoice_id, attempted_at DESC);

-- 13. Signed provider webhook events (deduplicated & append-only audit)
CREATE TABLE IF NOT EXISTS provider_event (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  provider                   TEXT NOT NULL CHECK (provider IN ('STRIPE_BILLING', 'PAYFAST', 'PAYTABS', 'SENDQON')),
  provider_event_id          TEXT NOT NULL,
  event_type                 TEXT NOT NULL,
  signature_valid            BOOLEAN NOT NULL,
  payload_sha256             TEXT NOT NULL,
  processed_status           TEXT NOT NULL CHECK (processed_status IN ('ACCEPTED', 'DUPLICATE', 'REJECTED_SIGNATURE', 'FAILED')),
  related_payment_id         TEXT,
  received_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (provider, provider_event_id)
);

CREATE INDEX IF NOT EXISTS idx_provider_event_lookup
  ON provider_event (tenant_id, provider, received_at DESC);

-- 14. Transactional outbox for external billing effects
CREATE TABLE IF NOT EXISTS billing_outbox (
  tenant_id                  TEXT NOT NULL,
  id                         TEXT NOT NULL,
  idempotency_key            TEXT NOT NULL,
  topic                      TEXT NOT NULL CHECK (topic IN (
    'SENDQON_DUNNING', 'PROVIDER_RECONCILE', 'INVOICE_RECEIPT', 'BANK_SLIP_DECISION'
  )),
  payload_json               JSONB NOT NULL DEFAULT '{}'::jsonb,
  status                     TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'DISPATCHED', 'FAILED', 'DEAD_LETTER')),
  retry_count                INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  max_retries                INTEGER NOT NULL DEFAULT 5 CHECK (max_retries >= 1),
  next_retry_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_error                 TEXT,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_billing_outbox_pending
  ON billing_outbox (status, next_retry_at);

-- ============================================================================
-- Append-only immutability triggers on wallet_entry and provider_event
-- ============================================================================
CREATE OR REPLACE FUNCTION prevent_billing_ops_ledger_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only; UPDATE, DELETE, and TRUNCATE are prohibited.', TG_TABLE_NAME
    USING ERRCODE = '55000';
END;
$$;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['wallet_entry', 'provider_event'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_no_update_delete ON %I;', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_%s_no_update_delete BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION prevent_billing_ops_ledger_mutation();',
      tbl, tbl
    );
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_no_truncate ON %I;', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_%s_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION prevent_billing_ops_ledger_mutation();',
      tbl, tbl
    );
  END LOOP;
END $$;

-- ============================================================================
-- Canonical FORCE ROW LEVEL SECURITY across all 14 Phase 05 tables
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
  all_tables TEXT[] := ARRAY[
    'regional_pricebook_version',
    'wallet',
    'wallet_entry',
    'usage_reservation',
    'usage_event',
    'invoice',
    'invoice_line',
    'payment',
    'allocation',
    'bank_slip_review',
    'dunning_policy',
    'collection_attempt',
    'provider_event',
    'billing_outbox'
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
-- Guarded restu_app role grants + REVOKE TRUNCATE
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
  all_tables TEXT[] := ARRAY[
    'regional_pricebook_version',
    'wallet',
    'wallet_entry',
    'usage_reservation',
    'usage_event',
    'invoice',
    'invoice_line',
    'payment',
    'allocation',
    'bank_slip_review',
    'dunning_policy',
    'collection_attempt',
    'provider_event',
    'billing_outbox'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restu_app') THEN
    FOREACH tbl IN ARRAY all_tables LOOP
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO restu_app;', tbl);
      EXECUTE format('REVOKE TRUNCATE, DELETE ON %I FROM restu_app;', tbl);
    END LOOP;
  END IF;
END $$;

-- ============================================================================
-- Canonical PKR regional pricebook seed (Platform default; international rates
-- deliberately UNCONFIGURED until Super-Admin publishes them)
-- ============================================================================
INSERT INTO regional_pricebook_version (
  tenant_id, id, currency, version_number, eligible_countries_json,
  starter_monthly_minor, growth_monthly_minor, pro_monthly_minor,
  extra_branch_minor, franchise_outlet_minor, franchise_hq_minor,
  meter_rates_minor_json, is_published, created_by
) VALUES (
  'platform_global', 'rpb_pkr_v1', 'PKR', 1, '["PK"]'::jsonb,
  600000, 1200000, 2400000,
  1000000, 1000000, 1500000,
  '{"WHATSAPP":null,"SMS":null,"AI":null,"OCR":null,"ONLINE_ORDERS":null}'::jsonb,
  TRUE, 'system_seed'
)
ON CONFLICT (tenant_id, currency, version_number) DO NOTHING;

INSERT INTO regional_pricebook_version (
  tenant_id, id, currency, version_number, eligible_countries_json,
  starter_monthly_minor, growth_monthly_minor, pro_monthly_minor,
  extra_branch_minor, franchise_outlet_minor, franchise_hq_minor,
  meter_rates_minor_json, is_published, created_by
) VALUES
  ('platform_global', 'rpb_sar_v1', 'SAR', 1, '["SA"]'::jsonb, NULL, NULL, NULL, NULL, NULL, NULL, '{}'::jsonb, FALSE, 'system_seed'),
  ('platform_global', 'rpb_aed_v1', 'AED', 1, '["AE"]'::jsonb, NULL, NULL, NULL, NULL, NULL, NULL, '{}'::jsonb, FALSE, 'system_seed'),
  ('platform_global', 'rpb_usd_v1', 'USD', 1, '["US"]'::jsonb, NULL, NULL, NULL, NULL, NULL, NULL, '{}'::jsonb, FALSE, 'system_seed'),
  ('platform_global', 'rpb_gbp_v1', 'GBP', 1, '["GB"]'::jsonb, NULL, NULL, NULL, NULL, NULL, NULL, '{}'::jsonb, FALSE, 'system_seed')
ON CONFLICT (tenant_id, currency, version_number) DO NOTHING;
