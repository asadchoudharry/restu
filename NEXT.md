# NEXT.md — RESTU 10/10 Production Transformation — Final Cutover Checklist

## All 11 Transformation Phases Complete (Phases 0–10)
- **Phase 0** (Baseline & Audit Reproduction): **PASS** (`8e2325a`)
- **Phase 1** (P0-01..P0-08 Security Containment & CI Green): **PASS** (`257dd82`)
- **Phase 2** (Durable Tenant-Scoped Persistence for All 41 Business-Critical Module Stores + RLS + LRU + Restart Tests): **PASS** (`cad2ba8`)
- **Phase 3** (Normalized Transactional POS Tables, Dr === Cr Accounting Invariant, Snapshot CAS 409, Retention Caps & Idempotency-Key Enforcement): **PASS** (`a584220`)
- **Phase 4** (Normalized O(1) Zill Bill Control-Plane Tables & Repository, Eliminating Global JSONB O(All Tenants) Rewrites): **PASS** (`a722f18`)
- **Phase 5** (Horizontal Scaling, PostgreSQL LISTEN/NOTIFY Cross-Instance Bus, Distributed Rate Limits & Lease Locks, RLS Incremental Delta Sync): **PASS** (`5465e65`)
- **Phase 6** (Financial Integrity, Honest Payment/Fiscal Provider Verification, Settlement Guards & Automated Reconciliation): **PASS** (`400fc90`)
- **Phase 7** (End-to-End Feature Completeness Audit & Wiring across all 26 Platform Domains + FinancialReconciliationPanel UI): **PASS** (`0debed0`)
- **Phase 8** (20,000-Tenant / 12,000-Terminal / 600–1,200 RPS Capacity & Load Proof + Production Sizing Runbook): **PASS — Sandbox Verified** (`8d3adec`)
- **Phase 9** (CI Security Scans, Zero HIGH/CRITICAL Prod CVEs, HMAC Backup/Restore Drill, Observability & Certification Runbook): **PASS — Sandbox Verified** (`5867ad6`)
- **Phase 10** (Independent Final Audit & 6-Dimension Evidence Scoring): **COMPLETE** (HEAD)

## Remaining External Cutover Actions (Outside Isolated Sandbox)
1. **Push to GitHub & Verify Remote CI:** Apply final Muse Delta ZIP to `feat/10-of-10-transformation`, push to `asadchoudharry/restu`, and confirm all 3 GitHub Actions jobs (`quality-and-unit`, `postgres-migrations-and-rls`, `security-and-container` with Gitleaks + Trivy `fs`/`image`) pass green.
2. **Execute Staging PostgreSQL + PgBouncer Soak & PITR Restore Drill:** Run `npm run migrate`, `npm run test:pg`, `DATABASE_URL=... npm run bench:capacity`, 30-min 1,200 RPS k6/Artillery soak, and Cloud SQL PITR clone verification.
3. **Verify Live External Merchant Credentials:** Supply live JazzCash, Easypaisa, PayFast, Raast, and PRA/FBR/ZATCA merchant credentials and record authoritative `VERIFIED_LIVE` receipts.
