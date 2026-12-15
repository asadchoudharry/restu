# NEXT.md — RESTU 10/10 Production Transformation Queue

## Completed Phases
- **Phase 0** (Baseline & Audit Reproduction): **PASS** (`8e2325a`)
- **Phase 1** (P0-01..P0-08 Security Containment & CI Green): **PASS** (`257dd82`)
- **Phase 2** (Durable Tenant-Scoped Persistence for All 41 Business-Critical Module Stores + RLS + LRU + Restart Tests): **PASS** (`cad2ba8`)
- **Phase 3** (Normalized Transactional POS Tables, Dr === Cr Accounting Invariant, Snapshot CAS 409, Retention Caps & Idempotency-Key Enforcement): **PASS** (`a584220`)
- **Phase 4** (Normalized O(1) Zill Bill Control-Plane Tables & Repository, Eliminating Global JSONB O(All Tenants) Rewrites): **PASS** (`a722f18`)
- **Phase 5** (Horizontal Scaling, PostgreSQL LISTEN/NOTIFY Cross-Instance Bus, Distributed Rate Limits & Lease Locks, RLS Incremental Delta Sync): **PASS** (HEAD)

## Next Concrete Task — Phase 6: Financial Integrity, Payment/Fiscal Provider Verification & Reconciliation
1. Build a strict financial reconciliation & settlement verification service (`server/services/financial-reconciliation.ts` + Migration `017_financial_reconciliation.sql`) enforcing honest provider state transitions (never reporting `PAID`, `LIVE`, `SYNCED`, or `VERIFIED` without verified provider callback/receipt evidence), automated Trial Balance (`Dr === Cr`) + Payment Clearing (`Account 1020`) + Aggregator Receivable (`Account 1205`) reconciliation, and fiscal outbox integrity audits for PRA/FBR/SRB/KPRA/BRA and ZATCA Phase 1/2.
2. Harden payment gateway & fiscal live-credential verification endpoints so misconfigured or unverified providers fail closed with explicit `UNVERIFIED` / `CONFIG_MISSING` states rather than simulated success.
3. Add Phase 6 Gate tests proving Dr === Cr trial balance invariant enforcement, payment clearing reconciliation, refund bounds, honest provider status reporting, and fiscal dead-letter recovery.

## Queued Subsequent Phases
- **Phase 7**: End-to-End Feature Completeness Audit (frontend + backend + RBAC + validation across all 26 modules).
- **Phase 8**: 20,000-Tenant / 12,000-Terminal / 600–1,200 RPS Load & Capacity Proof.
- **Phase 9**: CI Security Scans (Trivy fix), Backup/Restore Drill, Observability & Production Certification.
- **Phase 10**: Independent Final Audit & 6-Dimension Evidence Scoring.
