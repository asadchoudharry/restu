# Git Remediation Branch & Pull Request Delivery Guide

> Because the AI Studio sandbox does not mount a `.git` repository or GitHub credentials, run the commands below on your local workstation clone of `https://github.com/asadchoudharry/restu` to create a dedicated remediation branch and open a Pull Request (never pushing directly to `main`).

```bash
# 1. Create dedicated remediation branch from latest main
git checkout main
git pull --ff-only origin main
git checkout -b feature/restu-production-hardening

# 2. Copy the hardened files from this build workspace, then verify operational data is removed
git status
git rm -f --ignore-unmatch data/rektrs-db.json data/rektrs-local-store.json data/zillbill-control-state.json

# 3. Verify locally before committing
npm ci
npm run lint
npm test
npm run build

# 4. Commit and push remediation branch
git add -A
git commit -m "chore(security): harden auth, RLS, migrations, SSRF, key rotation, and VPS stack"
git push -u origin feature/restu-production-hardening

# 5. Open Pull Request (GitHub CLI)
gh pr create \
  --base main \
  --head feature/restu-production-hardening \
  --title "Production Security Hardening, Multi-Tenant PostgreSQL RLS & Ubuntu VPS Readiness" \
  --body-file deploy/PR_TEMPLATE.md
```

---

## Pull Request Summary

### What Changed
1. **Public Repository Data Cleanup:** Removed tracked operational JSON snapshots (`data/rektrs-db.json`, `data/rektrs-local-store.json`, `data/zillbill-control-state.json`), moved dev-only local fallback outside the source tree (`RESTU_DEV_DATA_DIR` / OS temp, disabled in production), hardened `.gitignore` and `.dockerignore`, and added `scripts/git-history-scrub.sh` with credential rotation checklist.
2. **Unified Lockfile & Multi-Job CI:** Standardized on `npm` + `package-lock.json` pinned to Node 22 LTS, resolved `vite`/`esbuild` peer conflict, and upgraded `.github/workflows/ci.yml` to run typecheck, unit/security tests, live PostgreSQL 16 migration & 2-tenant forced-RLS integration tests, `npm audit`, Gitleaks, Docker build, and Trivy container scan.
3. **Auth, Proxy Trust, Headers & Redacted Logging:** Persisted device sessions, revocations, staff PIN lockouts, and sliding-window rate limits to PostgreSQL; enforced `TRUSTED_PROXY_CIDRS` before reading forwarded headers; added CSP + HSTS + hardened cookies; added deep recursive secret/PII redaction to `logJson`; sanitized `/api/health` and `/api/ready`.
4. **Forced PostgreSQL RLS, Checksummed Migrations & Fail-Closed Production Mode:** Added `scripts/migrate.ts` (advisory lock, SHA-256 checksums, `--dry-run`, atomic transactions), `migrations/010_production_rls_durable_state.sql` (uniform `ENABLE`/`FORCE ROW LEVEL SECURITY` across all tenant tables, 64-bit `BIGINT` money columns, balanced-journal CHECK constraint & immutability trigger), `scripts/provision-rls-role.sql` (`NOBYPASSRLS`), transaction-scoped `withTenantTransaction` (`SET LOCAL`), production PostgreSQL TLS default + timeouts, and strict fail-closed `503` behavior in production.
5. **SSRF Protection, Key-Ring Rotation & Durable Queues:** Added pinned-IP `safeOutboundFetch` (blocking private/metadata/alternate-IP forms and unsafe 30x redirects) across all integration adapters, upgraded `crypto-vault.ts` to multi-key versioned rotation (`BYOC_ENCRYPTION_KEYS`), and persisted Foodpanda tokens, catalog sync logs, fiscal USINs, and lease-managed (`FOR UPDATE SKIP LOCKED`) outbox jobs with honest provider lifecycle states.
6. **Ubuntu VPS Stack & Encrypted Backup/Restore:** Delivered hardened non-root `Dockerfile`, `deploy/docker-compose.prod.yml` (private Postgres 16 + read-only app + Caddy automatic TLS), `deploy/Caddyfile`, `scripts/backup-db.sh`, `scripts/restore-test.sh`, and `deploy/VPS_DEPLOYMENT_RUNBOOK.md`.

### Required Owner Post-Merge Actions
- Run `./scripts/git-history-scrub.sh --dry-run` and `--execute` to purge historical commits containing `data/*.json`, then rotate all previously exposed credentials.
- Provision Ubuntu VPS secrets from `deploy/.env.production.example` and verify CI passes on the Pull Request before deploying.
