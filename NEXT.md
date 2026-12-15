# NEXT.md — RESTU 10/10 Production Transformation Queue

## Completed Phases
- **Phase 0** (Baseline & Audit Reproduction): **PASS** (`8e2325a`)
- **Phase 1** (P0-01..P0-08 Security Containment & CI Green): **PASS** (`257dd82`)
- **Phase 2** (Durable Tenant-Scoped Persistence for All 41 Business-Critical Module Stores + RLS + LRU + Restart Tests): **PASS** (`cad2ba8`)
- **Phase 3** (Normalized Transactional POS Tables, Dr === Cr Accounting Invariant, Snapshot CAS 409, Retention Caps & Idempotency-Key Enforcement): **PASS** (`a584220`)
- **Phase 4** (Normalized O(1) Zill Bill Control-Plane Tables & Repository, Eliminating Global JSONB O(All Tenants) Rewrites): **PASS** (`a722f18`)
- **Phase 5** (Horizontal Scaling, PostgreSQL LISTEN/NOTIFY Cross-Instance Bus, Distributed Rate Limits & Lease Locks, RLS Incremental Delta Sync): **PASS** (`5465e65`)
- **Phase 6** (Financial Integrity, Honest Payment/Fiscal Provider Verification, Settlement Guards & Automated Reconciliation): **PASS** (HEAD)

## Next Concrete Task — Phase 7: End-to-End Feature Completeness Audit & Wiring
1. Audit all 26 required platform domains (POS, KDS, Waiter, Floor/Tables, Orders, Payments, Accounting, Inventory, Warehouse, Procurement, HR/Payroll, CRM, Loyalty, Delivery, Aggregators, Fiscal, Super Admin, Tenant Portal, Zill Bill Gateway, Bulk Import, Reservations, Banquet, Hardware, Reporting, Notifications, and Financial Reconciliation) for complete frontend UI, backend route mount, RBAC guard, durable persistence, and validation wiring.
2. Wire any missing UI controls (including Phase 6 Financial Reconciliation & Honest Provider Verification panel in Owner Finance view) and add an automated Phase 7 Feature Completeness Matrix test (`tests/phase57-feature-completeness-audit.test.ts`) verifying all 26 domains end-to-end.

## Queued Subsequent Phases
- **Phase 8**: 20,000-Tenant / 12,000-Terminal / 600–1,200 RPS Load & Capacity Proof.
- **Phase 9**: CI Security Scans (Trivy fix), Backup/Restore Drill, Observability & Production Certification.
- **Phase 10**: Independent Final Audit & 6-Dimension Evidence Scoring.
