# NEXT.md — RESTU 10/10 Production Transformation Queue

## Completed Phases
- **Phase 0** (Baseline & Audit Reproduction): **PASS** (`8e2325a`)
- **Phase 1** (P0-01..P0-08 Security Containment & CI Green): **PASS** (`257dd82`)
- **Phase 2** (Durable Tenant-Scoped Persistence for All 41 Business-Critical Module Stores + RLS + LRU + Restart Tests): **PASS** (`cad2ba8`)
- **Phase 3** (Normalized Transactional POS Tables, Dr === Cr Accounting Invariant, Snapshot CAS 409, Retention Caps & Idempotency-Key Enforcement): **PASS** (`a584220`)
- **Phase 4** (Normalized O(1) Zill Bill Control-Plane Tables & Repository, Eliminating Global JSONB O(All Tenants) Rewrites): **PASS** (`a722f18`)
- **Phase 5** (Horizontal Scaling, PostgreSQL LISTEN/NOTIFY Cross-Instance Bus, Distributed Rate Limits & Lease Locks, RLS Incremental Delta Sync): **PASS** (`5465e65`)
- **Phase 6** (Financial Integrity, Honest Payment/Fiscal Provider Verification, Settlement Guards & Automated Reconciliation): **PASS** (`400fc90`)
- **Phase 7** (End-to-End Feature Completeness Audit & Wiring across all 26 Platform Domains + FinancialReconciliationPanel UI): **PASS** (HEAD)

## Next Concrete Task — Phase 8: 20,000-Tenant / 12,000-Terminal / 600–1,200 RPS Capacity & Load Proof
1. Build a reproducible load & capacity benchmark harness (`scripts/capacity-benchmark.ts` and `tests/phase58-capacity-and-scalability-proof.test.ts`) verifying:
   - O(1) Zill Bill control-plane scaling across 20,000 tenants without global JSONB rewrites,
   - Bounded LRU memory footprint across `DurableTenantStore` under 20,000-tenant / 12,000-terminal churn,
   - 600 base RPS and 1,200 peak RPS (2× headroom) sustained API & incremental delta-sync throughput with latency percentiles (P50/P95/P99), error rate, and zero cross-tenant leakage,
   - Explicit capacity sizing model (Cloud Run replicas, PgBouncer pool, PostgreSQL IOPS/RAM) documenting what is proven locally vs. what requires staging/production PostgreSQL load execution.

## Queued Subsequent Phases
- **Phase 9**: CI Security Scans (Trivy fix), Backup/Restore Drill, Observability & Production Certification.
- **Phase 10**: Independent Final Audit & 6-Dimension Evidence Scoring.
