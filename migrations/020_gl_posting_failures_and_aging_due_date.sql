-- Migration 020: Stage 3 Wave 1 & Wave 2 — GL Posting Dead-Letter Queue & Invoice Due-Date Aging Columns
-- Additive only; depends on Migration 019 (`gl_journal_entries`, `gl_journal_lines`).

ALTER TABLE gl_journal_lines
  ADD COLUMN IF NOT EXISTS invoice_id TEXT,
  ADD COLUMN IF NOT EXISTS due_date DATE;

CREATE INDEX IF NOT EXISTS idx_gl_journal_lines_party_due
  ON gl_journal_lines (tenant_id, account_code, party_id, due_date);

CREATE TABLE IF NOT EXISTS gl_posting_failures (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  ref TEXT NOT NULL,
  source_module TEXT NOT NULL,
  source_doc_id TEXT,
  error_message TEXT NOT NULL,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  resolved BOOLEAN NOT NULL DEFAULT FALSE,
  resolved_by TEXT,
  resolution_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_gl_posting_failures_tenant_open
  ON gl_posting_failures (tenant_id, resolved, created_at DESC);

ALTER TABLE gl_posting_failures ENABLE ROW LEVEL SECURITY;
ALTER TABLE gl_posting_failures FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gl_posting_failures_tenant_isolation ON gl_posting_failures;
CREATE POLICY gl_posting_failures_tenant_isolation ON gl_posting_failures
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
