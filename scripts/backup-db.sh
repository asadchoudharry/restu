#!/usr/bin/env bash
# ==============================================================================
# RESTU — Automated Encrypted PostgreSQL Backup & Integrity Verification Script
# ==============================================================================
# Produces a gzipped, AES-256-CBC (PBKDF2) encrypted SQL dump with SHA-256
# checksum manifest, immediately verifies decryptability + gzip integrity,
# and prunes expired backups past BACKUP_RETENTION_DAYS.
#
# Required env vars:
#   BACKUP_ENCRYPTION_PASSPHRASE   (strong secret, stored only on VPS / secret manager)
# Optional env vars:
#   COMPOSE_FILE                   (default: deploy/docker-compose.prod.yml)
#   POSTGRES_DB                    (default: restu_prod)
#   POSTGRES_ADMIN_USER            (default: restu_admin)
#   BACKUP_DIR                     (default: /var/backups/restu)
#   BACKUP_RETENTION_DAYS          (default: 14)
# ==============================================================================
set -euo pipefail

if [[ -z "${BACKUP_ENCRYPTION_PASSPHRASE:-}" ]]; then
  echo "ERROR: BACKUP_ENCRYPTION_PASSPHRASE must be set." >&2
  exit 1
fi

COMPOSE_FILE="${COMPOSE_FILE:-deploy/docker-compose.prod.yml}"
PG_DB="${POSTGRES_DB:-restu_prod}"
PG_USER="${POSTGRES_ADMIN_USER:-restu_admin}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/restu}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

OUT_FILE="${BACKUP_DIR}/restu_${PG_DB}_${TIMESTAMP}.sql.gz.enc"
CHECKSUM_FILE="${OUT_FILE}.sha256"
HMAC_FILE="${OUT_FILE}.hmac"

echo "[backup] Starting encrypted PostgreSQL dump for database '${PG_DB}'..."
docker compose -f "$COMPOSE_FILE" exec -T postgres \
  pg_dump -U "$PG_USER" -d "$PG_DB" --format=plain --no-owner --no-privileges \
  | gzip -9 \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_ENCRYPTION_PASSPHRASE -out "$OUT_FILE"

chmod 600 "$OUT_FILE"

echo "[backup] Generating SHA-256 checksum & keyed HMAC-SHA256 authentication tag (DR-001)..."
sha256sum "$OUT_FILE" > "$CHECKSUM_FILE"
openssl dgst -sha256 -hmac "$BACKUP_ENCRYPTION_PASSPHRASE" "$OUT_FILE" | awk '{print $2}' > "$HMAC_FILE"
chmod 600 "$CHECKSUM_FILE" "$HMAC_FILE"

echo "[backup] Verifying keyed HMAC-SHA256 tag, checksum & encrypted archive integrity..."
EXPECTED_HMAC="$(cat "$HMAC_FILE")"
ACTUAL_HMAC="$(openssl dgst -sha256 -hmac "$BACKUP_ENCRYPTION_PASSPHRASE" "$OUT_FILE" | awk '{print $2}')"
if [[ "$EXPECTED_HMAC" != "$ACTUAL_HMAC" ]]; then
  echo "ERROR: Backup HMAC-SHA256 authentication tag mismatch!" >&2
  exit 1
fi
sha256sum -c "$CHECKSUM_FILE" >/dev/null
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_ENCRYPTION_PASSPHRASE -in "$OUT_FILE" \
  | gzip -t

echo "[backup] Pruning backups older than ${RETENTION_DAYS} days..."
find "$BACKUP_DIR" -type f \( -name 'restu_*.sql.gz.enc' -o -name 'restu_*.sql.gz.enc.sha256' -o -name 'restu_*.sql.gz.enc.hmac' \) -mtime +"$RETENTION_DAYS" -delete

FILE_SIZE="$(stat -c%s "$OUT_FILE" 2>/dev/null || wc -c < "$OUT_FILE")"
echo "[backup] SUCCESS: ${OUT_FILE} (${FILE_SIZE} bytes) verified cleanly."
