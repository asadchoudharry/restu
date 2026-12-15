# RESTU Phase 9 — CI Security Scans, Backup/Restore Drill, Observability & Production Certification Runbook

**Date:** 2026-12-15  
**Branch:** `feat/10-of-10-transformation`

---

## 1. Mandatory CI Security & Quality Gates (`.github/workflows/ci.yml`)

All gates fail closed (`exit-code: 1`, zero `continue-on-error: true`):
1. **Operational JSON Guard**: Fails if local JSON state files exist in source control.
2. **TypeScript Strict Check**: `npm run lint` (`tsc --noEmit`).
3. **Full Test Suite**: `npm test` (`270+` unit, security, RLS-contract, and live HTTP E2E tests — `0` skipped).
4. **Backup/Restore Drill**: `npm run drill:backup` (`scripts/backup-restore-drill.ts`).
5. **Capacity Proof**: `npm run bench:capacity` (`scripts/capacity-benchmark.ts`).
6. **Production Frontend Bundle**: `npm run build` (`vite build`).
7. **Live PostgreSQL 16 Migrations & RLS Job**: Runs `migrate:dry-run`, `migrate` (twice for idempotency), provisions non-superuser `NOBYPASSRLS` role, and executes `npm run test:pg`.
8. **Supply-Chain & Container Security**:
   - `npm audit --omit=dev --audit-level=high`: **PASS** (`0` HIGH / `0` CRITICAL production CVEs after pinning `overrides.unzipper >= 0.12.5` to remediate `GHSA-2756-j7rr-9464`).
   - Gitleaks secret scanning (`gitleaks/gitleaks-action@v2`).
   - Trivy filesystem + lockfile scan (`aquasecurity/trivy-action@0.28.0`, `scan-type: 'fs'`, `exit-code: '1'`, `severity: 'CRITICAL,HIGH'`).
   - Trivy Docker container image scan (`aquasecurity/trivy-action@0.28.0`, `scan-type: 'image'`, `exit-code: '1'`, `severity: 'CRITICAL,HIGH'`).

---

## 2. Backup & Restore Drill Verification (`npm run drill:backup`)

- **Application-Level Tenant Backup/Restore Drill**: **PASS**
  - Verifies SHA-256 content digest + server-held HMAC-SHA256 `signatureHmac` bound to `tenantId`.
  - Verifies raw staff `pin` and `pinHash` are stripped from exported JSON.
  - Verifies cross-tenant restore fails closed (`CROSS_TENANT_BACKUP_FORBIDDEN`).
  - Verifies payload tampering and forged HMAC signatures fail closed.
  - Verifies round-trip financial integrity (`orders`, `journals` `Dr === Cr`).
- **Cloud SQL / PostgreSQL PITR Restore Drill**: **NOT RUN** in sandbox (must be executed on staging Cloud SQL instance prior to production cutover: restore PITR snapshot to a clone instance, run `SELECT count(*) FROM pos_orders`, verify `trial_balance_balanced = true` across `financial_reconciliation_runs`, and measure RTO/RPO).

---

## 3. Observability & Health Endpoints

- `GET /api/health` (public, `Cache-Control: no-store`): Fast liveness probe (`status`, `service`, `uptimeSeconds`, `timestamp`), zero secret or config leaks.
- `GET /api/ready` (public, `Cache-Control: no-store`): Strict PostgreSQL readiness probe returning HTTP `503` in production if PostgreSQL is unreachable or unconfigured.
- `GET /api/v1/observability/metrics` (admin-guarded `requireRoles('OWNER', 'PLATFORM_ADMIN')`): Structured JSON runtime telemetry exposing process RSS/heap MB, uptime, `DurableTenantStore` LRU cache utilization across all registered modules, O(1) Zill Bill control-plane write counters, and `DistributedEventBus` replica instance ID.
- Structured PII/secret-redacting logger (`server/services/logger.ts`) verified by automated security tests.

---

## 4. Pre-Production Go-Live Checklist (External Dependencies Remaining)

| Gate | Sandbox Status | Required Staging/Production Action |
| :--- | :--- | :--- |
| Typecheck, Unit, Security, Backup Drill, Capacity Harness, Vite Build | **PASS** | Automated in GitHub Actions on push/PR |
| `npm audit --omit=dev --audit-level=high` | **PASS** (0 High/Critical) | Automated in CI |
| GitHub Actions Remote Run + Trivy Docker Scan + Live PG16 RLS Job | **NOT RUN** (no remote push credentials in sandbox) | Push `feat/10-of-10-transformation` to GitHub and verify all 3 CI jobs green |
| Live Multi-Node PostgreSQL + PgBouncer 1,200 RPS Soak & PITR Drill | **NOT RUN** (no live Cloud SQL in sandbox) | Execute against staging Cloud SQL + PgBouncer |
| Live PSP & Fiscal Sandbox/Production Receipts (JazzCash, Easypaisa, PayFast, Raast, PRA/FBR/ZATCA) | **BLOCKED** (no live credentials in sandbox) | Supply merchant credentials and verify `VERIFIED_LIVE` receipts |
