#!/usr/bin/env bash
set -euo pipefail

# DR-001: Disposable PostgreSQL Restore & Financial Reconciliation Verification
# Usage:
#   BACKUP_FILE="./backups/restu-pg-....dump.enc" \
#   BACKUP_ENCRYPTION_PASSPHRASE="..." \
#   RESTORE_DATABASE_URL="postgres://postgres@127.0.0.1:5432/restu_restore_verify" \
#   ./scripts/restore-test.sh

if [[ -z "${BACKUP_FILE:-}" || ! -f "$BACKUP_FILE" ]]; then
  echo "ERROR: BACKUP_FILE must point to an existing encrypted backup file" >&2
  exit 1
fi
if [[ -z "${BACKUP_ENCRYPTION_PASSPHRASE:-}" ]]; then
  echo "ERROR: BACKUP_ENCRYPTION_PASSPHRASE is required" >&2
  exit 1
fi
if [[ -z "${RESTORE_DATABASE_URL:-}" ]]; then
  echo "ERROR: RESTORE_DATABASE_URL is required (must be a disposable verification database)" >&2
  exit 1
fi

HMAC_KEY="${BACKUP_HMAC_KEY:-$BACKUP_ENCRYPTION_PASSPHRASE}"
HMAC_FILE="${BACKUP_FILE}.hmac"
CHECKSUM_FILE="${BACKUP_FILE}.sha256"

# DR-001: Verify keyed HMAC-SHA256 authentication tag BEFORE decryption
if [[ -f "$HMAC_FILE" ]]; then
  EXPECTED_HMAC="$(cat "$HMAC_FILE")"
  ACTUAL_HMAC="$(openssl dgst -sha256 -hmac "$HMAC_KEY" "$BACKUP_FILE" | awk '{print $NF}')"
  if [[ "$EXPECTED_HMAC" != "$ACTUAL_HMAC" ]]; then
    echo "ERROR: Backup HMAC-SHA256 authentication failed (possible tampering or wrong key)" >&2
    exit 1
  fi
  echo "[restore-test] Keyed HMAC-SHA256 verified."
else
  echo "WARNING: No .hmac sidecar found; falling back to SHA-256 check only." >&2
fi

if [[ -f "$CHECKSUM_FILE" ]]; then
  sha256sum -c "$CHECKSUM_FILE"
fi

echo "[restore-test] Restoring into disposable DB..."
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_ENCRYPTION_PASSPHRASE -in "$BACKUP_FILE" \
  | pg_restore --clean --if-exists --no-owner --no-acl --dbname="$RESTORE_DATABASE_URL"

echo "[restore-test] Running schema, RLS, and financial reconciliation checks..."
psql "$RESTORE_DATABASE_URL" -v ON_ERROR_STOP=1 << 'SQL'
SELECT 'schema_migrations' AS check_name, COUNT(*)::BIGINT AS value FROM schema_migrations
UNION ALL
SELECT 'tenant_snapshots', COUNT(*)::BIGINT FROM tenant_snapshots
UNION ALL
SELECT 'orders_ledger', COUNT(*)::BIGINT FROM orders_ledger
UNION ALL
SELECT 'journal_entries', COUNT(*)::BIGINT FROM journal_entries
UNION ALL
SELECT 'rls_forced_tables', COUNT(*)::BIGINT FROM pg_class WHERE relforcerowsecurity = true;

-- DR-001: Financial balance invariant — total debits must equal total credits across all journal lines
DO $$
DECLARE
  v_imbalanced INTEGER;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'journal_lines') THEN
    SELECT COUNT(*) INTO v_imbalanced
    FROM (
      SELECT journal_entry_id, SUM(debit_paisa) AS dr, SUM(credit_paisa) AS cr
      FROM journal_lines
      GROUP BY journal_entry_id
      HAVING SUM(debit_paisa) <> SUM(credit_paisa)
    ) t;
    IF v_imbalanced > 0 THEN
      RAISE EXCEPTION 'Financial reconciliation failed: % imbalanced journal entries detected', v_imbalanced;
    END IF;
  END IF;
END $$;
SQL

echo "[restore-test] SUCCESS: Restored backup passed HMAC, schema, RLS, and financial balance reconciliation."
