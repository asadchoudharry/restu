# NEXT.md — RESTU 10/10 Production Transformation Queue

## Completed Phases
- **Phase 0** (Baseline & Audit Reproduction): **PASS** (`8e2325a`)
- **Phase 1** (P0-01..P0-08 Security Containment & CI Green): **PASS** (`257dd82`)
- **Phase 2** (Durable Tenant-Scoped Persistence for All 41 Business-Critical Module Stores + RLS + LRU + Restart Tests): **PASS** (`cad2ba8`)
- **Phase 3** (Normalized Transactional POS Tables, Dr === Cr Accounting Invariant, Snapshot CAS 409, Retention Caps & Idempotency-Key Enforcement): **PASS** (`a584220`)
- **Phase 4** (Normalized O(1) Zill Bill Control-Plane Tables & Repository, Eliminating Global JSONB O(All Tenants) Rewrites): **PASS** (`a722f18`)
- **Phase 5** (Horizontal Scaling, PostgreSQL LISTEN/NOTIFY Cross-Instance Bus, Distributed Rate Limits & Lease Locks, RLS Incremental Delta Sync): **PASS** (`5465e65`)
- **Phase 6** (Financial Integrity, Honest Payment/Fiscal Provider Verification, Settlement Guards & Automated Reconciliation): **PASS** (`400fc90`)
- **Phase 7** (End-to-End Feature Completeness Audit & Wiring across all 26 Platform Domains + FinancialReconciliationPanel UI): **PASS** (`0debed0`)
- **Phase 8** (20,000-Tenant / 12,000-Terminal / 600–1,200 RPS Capacity & Load Proof + Production Sizing Runbook): **PASS — Sandbox Verified** (HEAD)

## Next Concrete Task — Phase 9: CI Security Scans (Trivy Fix), Backup/Restore Drill, Observability & Production Certification
1. Inspect `.github/workflows/` CI and security workflows: fix any `continue-on-error: true` or non-blocking Trivy/audit/test gates so CI fails closed on HIGH/CRITICAL CVEs, TypeScript errors, or test regressions, and wire `npm run bench:capacity` + migration dry-run checks.
2. Execute a real, repeatable HMAC-signed Tenant Backup/Restore Drill (including tamper rejection, cross-tenant restore rejection, dry-run validation, and clean round-trip state restoration) and verify structured JSON observability/health/metrics endpoints (`/api/health`, `/api/v1/observability/metrics` or SLA telemetry).
3. Add Phase 9 Gate tests (`tests/phase59-ci-backup-drill-observability.test.ts`) and `docs/PRODUCTION_CERTIFICATION_RUNBOOK.md`.

## Queued Subsequent Phase
- **Phase 10**: Independent Final Audit & 6-Dimension Evidence Scoring.
