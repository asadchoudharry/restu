#!/usr/bin/env bash
# ==============================================================================
# RESTU — Public Repository Git History Scrub & Rotation Runbook Script
# ==============================================================================
# Removes previously committed operational JSON files from ALL Git history:
#   - data/rektrs-db.json
#   - data/rektrs-local-store.json
#   - data/zillbill-control-state.json
#
# Prerequisites on the operator workstation:
#   1. Fresh mirror clone of the repository
#   2. git-filter-repo installed (pip install git-filter-repo)
#   3. Backup bundle created BEFORE rewriting history
#
# Usage:
#   ./scripts/git-history-scrub.sh --dry-run <repo-url>
#   ./scripts/git-history-scrub.sh --execute <repo-url>
# ==============================================================================
set -euo pipefail

MODE="${1:-}"
REPO_URL="${2:-}"

if [[ -z "$MODE" || -z "$REPO_URL" ]]; then
  echo "Usage: $0 [--dry-run|--execute] <git-repo-url>"
  exit 1
fi

if ! command -v git-filter-repo >/dev/null 2>&1; then
  echo "ERROR: git-filter-repo is required. Install with: pip install git-filter-repo"
  exit 1
fi

WORKDIR="$(mktemp -d /tmp/restu-history-scrub.XXXXXX)"
BACKUP_BUNDLE="${WORKDIR}/restu-pre-scrub-backup.bundle"
MIRROR_DIR="${WORKDIR}/restu.git"

echo "[1/5] Creating mirror clone in ${MIRROR_DIR}..."
git clone --mirror "$REPO_URL" "$MIRROR_DIR"

echo "[2/5] Creating full backup bundle at ${BACKUP_BUNDLE}..."
git -C "$MIRROR_DIR" bundle create "$BACKUP_BUNDLE" --all

echo "[3/5] Auditing commits touching operational data files..."
git -C "$MIRROR_DIR" log --all --stat -- \
  data/rektrs-db.json \
  data/rektrs-local-store.json \
  data/zillbill-control-state.json | head -n 60 || true

if [[ "$MODE" == "--dry-run" ]]; then
  echo "[DRY-RUN COMPLETE] Backup saved at ${BACKUP_BUNDLE}. No history was rewritten or pushed."
  exit 0
fi

if [[ "$MODE" != "--execute" ]]; then
  echo "ERROR: First argument must be --dry-run or --execute."
  exit 1
fi

echo "[4/5] Rewriting history to purge operational data paths..."
git -C "$MIRROR_DIR" filter-repo --force \
  --invert-paths \
  --path data/rektrs-db.json \
  --path data/rektrs-local-store.json \
  --path data/zillbill-control-state.json

echo "[5/5] Verifying paths are absent from all reachable commits..."
REMAINING="$(git -C "$MIRROR_DIR" log --all --oneline -- \
  data/rektrs-db.json \
  data/rektrs-local-store.json \
  data/zillbill-control-state.json | wc -l)"

if [[ "$REMAINING" -ne 0 ]]; then
  echo "ERROR: Found ${REMAINING} remaining commits referencing purged paths!"
  exit 1
fi

cat <<EOF

History scrub verified cleanly in: ${MIRROR_DIR}
Backup bundle preserved at:        ${BACKUP_BUNDLE}

MANUAL OWNER ACTIONS REQUIRED TO COMPLETE REMEDIATION:
  1. Temporarily disable branch protection on main/master if required, then run:
       git -C "${MIRROR_DIR}" push --force --all
       git -C "${MIRROR_DIR}" push --force --tags
  2. Re-enable branch protection and contact GitHub Support to purge cached
     pull-request/fork objects if the repository was public.
  3. Rotate ALL credentials that may have been exposed in prior commits or runtime dumps:
       - BYOC_ENCRYPTION_KEY / BYOC_ENCRYPTION_KEYS / REKTRS_VAULT_KEY
       - SESSION_SIGNING_SECRET / ZILLBILL_SESSION_SECRET
       - PostgreSQL database passwords (SQL_PASSWORD / DATABASE_URL)
       - Aggregator webhook secrets (Foodpanda / Yango / Krave Mart)
       - Payment gateway, WhatsApp, FBR/PRA/ZATCA, and Firebase admin credentials
       - Staff PINs for any real tenant whose hash appeared in prior commits
  4. Notify all contributors to re-clone fresh rather than pulling/merging old history.
EOF
