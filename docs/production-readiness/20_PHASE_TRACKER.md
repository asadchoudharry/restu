# Phase tracker — verified checkpoint

**Baseline:** 9f9cd06d14307fefad3bd3dd95e9f3d9295d22e5  
**Current main / feature branch base:** 1fca1babb0f262f0adc9b537f46e8fa00b1050ca  
**Feature branch:** agent/restu-enterprise-remediation-20261215  
**Status date:** 2026-12-15

| Phase | Status | Verified progress | Remaining work |
|---|---|---|---|
| 0 — baseline audit | PARTIAL | Exact SHA/tree verified; 523 baseline blobs inventoried; current main 14 commits ahead; selected architecture/auth/db/realtime/CI files reviewed | Complete content review and disposition of every tracked file; route/screen/workflow maps |
| 1 — security/tenant isolation | IN PROGRESS NEXT | Baseline unsigned tenant-cookie trust issue found; current main source has signed tenant_slug binding; credential persistence gap found | Tampering negative test, credential durable write and restart regression, full route/role/tenant review |
| 2 — persistence/database | IN PROGRESS NEXT | Current main migration 015 failure reproduced from run #79; baseline snapshot write and process-local concurrency risks found | Additive schema compatibility, data backfill/preservation, idempotency, RLS, CAS and concurrent writer tests |
| 3 — backend/API contracts | NOT STARTED | Baseline route discovery counts captured | Full route contract inventory and negative/idempotency tests |
| 4 — POS/orders/cashier/waiter | NOT STARTED | Route families identified | End-to-end journey and reconciliation tests |
| 5 — KDS/floor/realtime | NOT STARTED | Process-local SSE and cleanup race identified in baseline | Lifecycle, reconnect, ordering, replay and cross-instance tests |
| 6 — inventory/procurement | NOT STARTED | Inventory/warehouse route families discovered | Ledger, recipe, movement, transfer, receiving and costing tests |
| 7 — financial/accounting/fiscal | NOT STARTED | Integer-paisa helpers and journal constraints discovered | Full payment/refund/journal/report reconciliation and provider evidence |
| 8 — SaaS/control plane/integrations | NOT STARTED | Normalized control-plane migration regression found | Tenant lifecycle, entitlement, webhook, retries and data-preservation tests |
| 9 — frontend architecture | NOT STARTED | Portal shell route declarations inventoried | Full component/state/API ownership audit and browser tests |
| 10 — UI/UX/design system | NOT STARTED | No rendered screenshot evidence | Screen-by-screen screenshots, responsive, keyboard, accessibility and RTL tests |
| 11 — hardware/offline | NOT STARTED | Hardware routes discovered | Physical device matrix and offline/reconnect recovery tests |
| 12 — performance/observability | PARTIAL | Supplied single-node soak evidence recorded as not independently reproduced | Reproducible benchmark, multi-node/PgBouncer soak, 20,000-tenant model and SLO evidence |
| 13 — QA/CI/release | IN PROGRESS NEXT | Run #79 exact failures inspected: unit 269/270, migration 015 failure, invalid Trivy action reference | Fix workflow and migration; execute all gates including build/security/RLS/backup/capacity |
| 14 — independent final re-audit | NOT STARTED | None | Complete only after phases 0–13 have evidence |

A status can be upgraded only after its acceptance tests execute against the recorded commit. Documentation publication alone does not complete any product phase.
