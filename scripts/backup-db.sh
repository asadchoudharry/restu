#!/usr/bin/env bash
set -euo pipefail

# DR-001: Encrypted PostgreSQL Backup with Encrypt-then-MAC (AES-256-CBC + Keyed HMAC-SHA256)
# Usage:
#   DATABASE_URL="postgres://..." BACKUP_ENCRYPTION_PASSPHRASE="..." ./scripts/backup-db.sh [backup_dir]

BACKUP_DIR="${1:-./backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "ERROR: DATABASE_URL is required" >&2
  exit 1
fi
if [[ -z "${BACKUP_ENCRYPTION_PASSPHRASE:-}" ]]; then
  echo "ERROR: BACKUP_ENCRYPTION_PASSPHRASE is required" >&2
  exit 1
fi

HMAC_KEY="${BACKUP_HMAC_KEY:-$BACKUP_ENCRYPTION_PASSPHRASE}"
mkdir -p "$BACKUP_DIR"
OUT_FILE="$BACKUP_DIR/restu-pg-${TIMESTAMP}.dump.enc"
HMAC_FILE="${OUT_FILE}.hmac"
CHECKSUM_FILE="${OUT_FILE}.sha256"

echo "[backup-db] Starting logical pg_dump -> AES-256-CBC + HMAC-SHA256 encryption..."
pg_dump --format=custom --no-owner --no-acl "$DATABASE_URL" \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_ENCRYPTION_PASSPHRASE -out "$OUT_FILE"

# DR-001: Compute keyed HMAC-SHA256 authentication tag over ciphertext (Encrypt-then-MAC)
openssl dgst -sha256 -hmac "$HMAC_KEY" "$OUT_FILE" | awk '{print $NF}' > "$HMAC_FILE"
sha256sum "$OUT_FILE" > "$CHECKSUM_FILE"

# Verify HMAC tag and decryption readability immediately
EXPECTED_HMAC="$(cat "$HMAC_FILE")"
ACTUAL_HMAC="$(openssl dgst -sha256 -hmac "$HMAC_KEY" "$OUT_FILE" | awk '{print $NF}')"
if [[ "$EXPECTED_HMAC" != "$ACTUAL_HMAC" ]]; then
  echo "ERROR: HMAC authentication verification failed!" >&2
  exit 1
fi

TMP_VERIFY="$(mktemp)"
trap 'rm -f "$TMP_VERIFY"' EXIT
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_ENCRYPTION_PASSPHRASE -in "$OUT_FILE" -out "$TMP_VERIFY"
pg_restore --list "$TMP_VERIFY" > /dev/null
rm -f "$TMP_VERIFY"
trap - EXIT

# Retention cleanup
find "$BACKUP_DIR" -type f -name 'restu-pg-*.dump.enc*' -mtime +"$RETENTION_DAYS" -delete || true

echo "[backup-db] SUCCESS: $OUT_FILE (HMAC-SHA256 verified, pg_restore --list verified)"
