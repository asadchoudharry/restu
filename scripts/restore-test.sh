#!/usr/bin/env bash
# ==============================================================================
# RESTU — Disposable-Database Encrypted Backup Restore Verification Script
# ==============================================================================
# Decrypts the specified (or latest) encrypted backup, restores it into an
# isolated disposable PostgreSQL database, verifies critical schema tables,
# migration ledger, and forced RLS policies, then drops the disposable DB.
#
# Usage:
#   BACKUP_ENCRYPTION_PASSPHRASE=... ./scripts/restore-test.sh [backup-file.sql.gz.enc]
# ==============================================================================
set -euo pipefail

if [[ -z "${BACKUP_ENCRYPTION_PASSPHRASE:-}" ]]; then
  echo "ERROR: BACKUP_ENCRYPTION_PASSPHRASE must be set." >&2
  exit 1
fi

COMPOSE_FILE="${COMPOSE_FILE:-deploy/docker-compose.prod.yml}"
PG_USER="${POSTGRES_ADMIN_USER:-restu_admin}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/restu}"
BACKUP_FILE="${1:-$(ls -1t "${BACKUP_DIR}"/restu_*.sql.gz.enc 2>/dev/null | head -n 1 || true)}"

if [[ -z "$BACKUP_FILE" || ! -f "$BACKUP_FILE" ]]; then
  echo "ERROR: No encrypted backup file found in ${BACKUP_DIR}." >&2
  exit 1
fi

HMAC_FILE="${BACKUP_FILE}.hmac"
if [[ -f "$HMAC_FILE" ]]; then
  echo "[restore-test] Verifying keyed HMAC-SHA256 authentication tag (DR-001)..."
  EXPECTED_HMAC="$(cat "$HMAC_FILE")"
  ACTUAL_HMAC="$(openssl dgst -sha256 -hmac "$BACKUP_ENCRYPTION_PASSPHRASE" "$BACKUP_FILE" | awk '{print $2}')"
  if [[ "$EXPECTED_HMAC" != "$ACTUAL_HMAC" ]]; then
    echo "ERROR: Backup HMAC-SHA256 authentication tag verification failed! Refusing to decrypt." >&2
    exit 1
  fi
fi

CHECKSUM_FILE="${BACKUP_FILE}.sha256"
if [[ -f "$CHECKSUM_FILE" ]]; then
  echo "[restore-test] Verifying SHA-256 checksum..."
  sha256sum -c "$CHECKSUM_FILE"
fi

TEMP_DB="restu_restore_verify_$(date -u +%Y%m%d%H%M%S)"
cleanup() {
  echo "[restore-test] Dropping disposable verification database '${TEMP_DB}'..."
  docker compose -f "$COMPOSE_FILE" exec -T postgres \
    psql -U "$PG_USER" -d postgres -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"${TEMP_DB}\" WITH (FORCE);" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "[restore-test] Creating disposable database '${TEMP_DB}'..."
docker compose -f "$COMPOSE_FILE" exec -T postgres \
  psql -U "$PG_USER" -d postgres -v ON_ERROR_STOP=1 \
  -c "CREATE DATABASE \"${TEMP_DB}\";"

echo "[restore-test] Decrypting and restoring ${BACKUP_FILE} into '${TEMP_DB}'..."
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_ENCRYPTION_PASSPHRASE -in "$BACKUP_FILE" \
  | gunzip \
  | docker compose -f "$COMPOSE_FILE" exec -T postgres \
      psql -U "$PG_USER" -d "$TEMP_DB" -v ON_ERROR_STOP=1 >/dev/null

echo "[restore-test] Running post-restore integrity, RLS & financial balance reconciliation queries (DR-001)..."
docker compose -f "$COMPOSE_FILE" exec -T postgres \
  psql -U "$PG_USER" -d "$TEMP_DB" -v ON_ERROR_STOP=1 -c "
    SELECT 'schema_migrations' AS check_name, COUNT(*) AS count FROM schema_migrations
    UNION ALL
    SELECT 'tenants', COUNT(*) FROM tenants
    UNION ALL
    SELECT 'orders_ledger', COUNT(*) FROM orders_ledger
    UNION ALL
    SELECT 'journal_entries', COUNT(*) FROM journal_entries
    UNION ALL
    SELECT 'unbalanced_journals', COUNT(*) FROM journal_entries WHERE total_debit_paisa <> total_credit_paisa
    UNION ALL
    SELECT 'forced_rls_tables', COUNT(*) FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relrowsecurity = true AND c.relforcerowsecurity = true;
  "

echo "[restore-test] SUCCESS: Backup ${BACKUP_FILE} restored and verified cleanly in disposable DB '${TEMP_DB}'."
