-- Migration 021: PostgreSQL Safety Fixes F-01..F-08 (FORWARD migration)
-- Date: 2026-12-17
-- Why forward: migrations 019 and 020 are ALREADY APPLIED on live and are
-- checksum-verified by scripts/migrate.ts. They must stay byte-identical.
-- This migration carries every DDL fix from the F-01..F-08 pack in idempotent
-- form, transforming the live-applied 019/020 schema to the hardened schema.
-- Safe to re-run: every statement is guarded (IF EXISTS / IF NOT EXISTS /
-- CREATE OR REPLACE / catalog checks). No DROP TABLE/COLUMN, no DELETE,
-- no TRUNCATE of data, no column type change.
-- NOTE (F-03): idx_tenant_module_states_gin already exists on live (created by
-- 019). It is intentionally NOT dropped or rebuilt here; scripts/migrate.ts
-- ensures it CONCURRENTLY on fresh installs where it is missing.

-- ============================================================================
-- 1. F-07: reversed_by_id column + entry index on GL tables
-- ============================================================================
ALTER TABLE IF EXISTS gl_journal_entries
  ADD COLUMN IF NOT EXISTS reversed_by_id TEXT;

ALTER TABLE IF EXISTS gl_journal_lines
  ADD COLUMN IF NOT EXISTS invoice_id TEXT,
  ADD COLUMN IF NOT EXISTS due_date DATE;

CREATE INDEX IF NOT EXISTS idx_gl_lines_entry ON gl_journal_lines (tenant_id, entry_id);

-- Partial party due-date index (020 created it non-partial under the same name;
-- CREATE INDEX IF NOT EXISTS would silently keep the old definition, so
-- replace it only when the existing definition is not partial).
DO $$
DECLARE
  v_def TEXT;
BEGIN
  SELECT indexdef INTO v_def FROM pg_indexes
   WHERE schemaname = 'public' AND indexname = 'idx_gl_journal_lines_party_due';
  IF v_def IS NOT NULL AND v_def NOT ILIKE '%WHERE%party_id IS NOT NULL%' THEN
    DROP INDEX idx_gl_journal_lines_party_due;
    v_def := NULL;
  END IF;
  IF v_def IS NULL THEN
    CREATE INDEX idx_gl_journal_lines_party_due
      ON gl_journal_lines (tenant_id, account_code, party_id, due_date)
      WHERE party_id IS NOT NULL;
  END IF;
END $$;

-- ============================================================================
-- 2. F-05: Hardened immutability + NO-TRUNCATE triggers (entries AND lines)
-- ============================================================================
CREATE OR REPLACE FUNCTION prevent_posted_gl_mutation() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'TRUNCATE is forbidden on immutable GL table %', TG_TABLE_NAME;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('POSTED', 'REVERSED') THEN
      RAISE EXCEPTION 'Posted GL journal entry % cannot be deleted; post a reversal instead', OLD.id;
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'REVERSED' THEN
      RAISE EXCEPTION 'Reversed GL journal entry % is immutable', OLD.id;
    END IF;
    IF OLD.status = 'POSTED' AND NOT (
      NEW.status = 'REVERSED'
      AND NEW.id = OLD.id
      AND NEW.tenant_id = OLD.tenant_id
      AND NEW.branch_id = OLD.branch_id
      AND NEW.entry_date = OLD.entry_date
      AND NEW.posted_at = OLD.posted_at
      AND NEW.ref = OLD.ref
      AND NEW.source_module = OLD.source_module
      AND NEW.source_doc_id IS NOT DISTINCT FROM OLD.source_doc_id
      AND NEW.event_type = OLD.event_type
      AND NEW.idempotency_key IS NOT DISTINCT FROM OLD.idempotency_key
      AND NEW.description = OLD.description
      AND NEW.reversal_of_id IS NOT DISTINCT FROM OLD.reversal_of_id
      AND NEW.created_by = OLD.created_by
      AND NEW.total_debit_paisa = OLD.total_debit_paisa
      AND NEW.total_credit_paisa = OLD.total_credit_paisa
    ) THEN
      RAISE EXCEPTION 'Posted GL journal entry % cannot be mutated; post a reversal instead', OLD.id;
    END IF;
    RETURN NEW;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_gl_entries_immutable ON gl_journal_entries;
CREATE TRIGGER trg_gl_entries_immutable
  BEFORE UPDATE OR DELETE ON gl_journal_entries
  FOR EACH ROW EXECUTE FUNCTION prevent_posted_gl_mutation();

DROP TRIGGER IF EXISTS trg_gl_entries_no_truncate ON gl_journal_entries;
CREATE TRIGGER trg_gl_entries_no_truncate
  BEFORE TRUNCATE ON gl_journal_entries
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_posted_gl_mutation();

CREATE OR REPLACE FUNCTION prevent_posted_gl_line_mutation() RETURNS TRIGGER AS $$
DECLARE
  v_status TEXT;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'TRUNCATE is forbidden on immutable GL table gl_journal_lines';
  END IF;

  SELECT status INTO v_status
  FROM gl_journal_entries
  WHERE tenant_id = OLD.tenant_id AND id = OLD.entry_id;

  IF v_status IN ('POSTED', 'REVERSED') THEN
    RAISE EXCEPTION 'GL journal line % belongs to % entry % and is immutable; post a reversal instead',
      OLD.id, v_status, OLD.entry_id;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_gl_lines_immutable ON gl_journal_lines;
CREATE TRIGGER trg_gl_lines_immutable
  BEFORE UPDATE OR DELETE ON gl_journal_lines
  FOR EACH ROW EXECUTE FUNCTION prevent_posted_gl_line_mutation();

DROP TRIGGER IF EXISTS trg_gl_lines_no_truncate ON gl_journal_lines;
CREATE TRIGGER trg_gl_lines_no_truncate
  BEFORE TRUNCATE ON gl_journal_lines
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_posted_gl_line_mutation();

-- ============================================================================
-- 3. F-02/F-07: petty_cash_vouchers status CHECK gains 'VOIDED'
--    (019's inline CHECK is auto-named petty_cash_vouchers_status_check)
-- ============================================================================
DO $$
BEGIN
  IF to_regclass('public.petty_cash_vouchers') IS NOT NULL THEN
    ALTER TABLE petty_cash_vouchers
      DROP CONSTRAINT IF EXISTS petty_cash_vouchers_status_check;
    ALTER TABLE petty_cash_vouchers
      DROP CONSTRAINT IF EXISTS chk_petty_voucher_status;
    ALTER TABLE petty_cash_vouchers
      ADD CONSTRAINT chk_petty_voucher_status
      CHECK (status IN ('PENDING', 'APPROVED', 'REPLENISHED', 'REJECTED', 'VOIDED'));
  END IF;
END $$;

-- ============================================================================
-- 4. F-07: composite FK on gl_bank_statement_lines (tenant_id, bank_account_id)
--    Added NOT VALID then validated, so existing rows are checked explicitly;
--    orphan rows (if any) fail validation and roll the migration back rather
--    than silently passing. Pre-flight orphan check is in the runbook.
-- ============================================================================
DO $$
BEGIN
  IF to_regclass('public.gl_bank_statement_lines') IS NOT NULL
     AND to_regclass('public.gl_bank_accounts') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_constraint
        WHERE conname = 'fk_gl_bank_statement_lines_bank'
          AND conrelid = 'public.gl_bank_statement_lines'::regclass
     ) THEN
    ALTER TABLE gl_bank_statement_lines
      ADD CONSTRAINT fk_gl_bank_statement_lines_bank
      FOREIGN KEY (tenant_id, bank_account_id)
      REFERENCES gl_bank_accounts (tenant_id, id) ON DELETE RESTRICT
      NOT VALID;
    ALTER TABLE gl_bank_statement_lines
      VALIDATE CONSTRAINT fk_gl_bank_statement_lines_bank;
  END IF;
END $$;

-- ============================================================================
-- 5. F-07: gl_posting_failures PRIMARY KEY (id) -> PRIMARY KEY (tenant_id, id)
--    (020 created it single-column; repo upserts ON CONFLICT (tenant_id, id))
-- ============================================================================
DO $$
DECLARE
  v_pk_cols TEXT;
BEGIN
  IF to_regclass('public.gl_posting_failures') IS NOT NULL THEN
    SELECT string_agg(a.attname, ',' ORDER BY k.ord)
      INTO v_pk_cols
      FROM pg_constraint c
      JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) ON TRUE
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
     WHERE c.conrelid = 'public.gl_posting_failures'::regclass
       AND c.contype = 'p';
    IF v_pk_cols IS DISTINCT FROM 'tenant_id,id' THEN
      ALTER TABLE gl_posting_failures DROP CONSTRAINT IF EXISTS gl_posting_failures_pkey;
      ALTER TABLE gl_posting_failures
        ADD CONSTRAINT gl_posting_failures_pkey PRIMARY KEY (tenant_id, id);
    END IF;
  END IF;
END $$;

-- ============================================================================
-- 6. F-01: Canonical RLS on every 019 tenant table + gl_posting_failures
--    app.current_tenant_id + bypass IN ('platform_admin', 'on') + WITH CHECK.
--    Replaces 019's bypass = 'true' (no WITH CHECK) and 020's legacy tenant GUC.
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'chart_of_accounts', 'accounting_periods', 'gl_journal_entries', 'gl_journal_lines',
    'petty_cash_funds', 'petty_cash_vouchers', 'gl_bank_accounts', 'gl_bank_statement_lines',
    'gl_fixed_assets', 'delivery_zones', 'rider_cash_ledger', 'sendqon_conversations',
    'sendqon_messages', 'tv_screens', 'gbp_connections', 'course_firing_schedules',
    'gl_posting_failures'
  ]
  LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
      EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
      EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_%I ON %I', tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS %I_tenant_isolation ON %I', tbl, tbl);
      EXECUTE format(
        'CREATE POLICY tenant_isolation_%I ON %I ' ||
        'USING (tenant_id = current_setting(''app.current_tenant_id'', true) OR current_setting(''app.bypass_tenant_rls'', true) IN (''platform_admin'', ''on'')) ' ||
        'WITH CHECK (tenant_id = current_setting(''app.current_tenant_id'', true) OR current_setting(''app.bypass_tenant_rls'', true) IN (''platform_admin'', ''on''))',
        tbl, tbl
      );
    END IF;
  END LOOP;
END $$;
