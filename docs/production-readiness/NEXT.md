# RESTU — Owner Review, GitHub Integration & Deployment Handover (`v4-rc1`)

**Date:** 2026-12-15T19:44:22Z  
**Owner-Only Controls:** No GitHub push, PR, remote branch, merge, or production deployment was performed.

## 1. Prerequisites & Required Environment Variables (Names Only — No Secrets)
- `DATABASE_URL` (PostgreSQL 16 admin/migration URL)
- `RESTU_APP_DATABASE_URL` (least-privilege `NOBYPASSRLS` application role URL)
- `SESSION_SIGNING_SECRET` (minimum 32-character cryptographic secret)
- `BACKUP_ENCRYPTION_PASSPHRASE` (strong secret for `scripts/backup-db.sh` AES-256-CBC + HMAC-SHA256)
- Optional live provider secrets (only when ready for sandbox/production): `SENDQON_API_KEY`, `SMTP_*`, `JAZZCASH_*`, `EASYPAISA_*`, `PAYFAST_*`, `PRA_*`, `ZATCA_*`.

## 2. Owner Verification & GitHub Integration Checklist
1. Verify `RESTU_SHA256SUMS.txt` against `RESTU_FINAL_SOURCE_v4-rc1_CONDITIONAL.zip`.
2. Extract the ZIP into a clean directory and run:
   - `npm ci` (on Linux/macOS/CI; on Windows also ensure native optional deps are present if lockfile was generated on Linux)
   - `npm run lint`
   - `npm test`
   - `npm run build`
   - `npm run drill:backup`
   - `npm audit --omit=dev --audit-level=high`
3. Create a review branch in your local clone of `asadchoudharry/restu`, diff against your latest `main`, preserve any newer commits, and push the review branch.
4. Confirm ALL 3 GitHub Actions CI jobs pass green on your exact integrated commit:
   - `quality-and-unit` (`lint`, `test`, `drill:backup`, `bench:capacity`, `build`)
   - `postgres-migrations-and-rls` (Migrations `001`–`018`, idempotency rerun, `provision-rls-role.sql`, `npm run test:pg`)
   - `security-and-container` (`npm audit`, Gitleaks, Trivy `fs`, `docker build`, Trivy `image` via `aquasecurity/trivy-action@0.30.0`)
5. Execute staging PostgreSQL + PgBouncer soak test (`G12`), Cloud SQL PITR restore rehearsal (`G08`), live PSP/fiscal sandbox tests, and physical thermal printer/drawer QA (`G11`) before promoting to paying-customer production.
