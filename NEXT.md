# NEXT.md — RESTU 10/10 Production Transformation Queue

## Completed Phases
- **Phase 0** (Baseline & Audit Reproduction): **PASS** (`8e2325a`)
- **Phase 1** (P0-01..P0-08 Security Containment & CI Green): **PASS** (`257dd82`)
- **Phase 2** (Durable Tenant-Scoped Persistence for All 41 Business-Critical Module Stores + RLS + LRU + Restart Tests): **PASS** (HEAD)
- **Phase 3 Foundations** (Migration 013, Snapshot CAS `STALE_SNAPSHOT_CONFLICT`, History Retention Caps): **IN PROGRESS** (`59d67b6`)

## Next Concrete Task — Phase 3 Completion: Normalized Transactional POS Writes & API Idempotency Enforcement
1. Add Migration `014_normalized_pos_transactions.sql` for normalized tenant-scoped POS orders, order items, payments, accounting journal entries, and stock ledger movements with `FORCE ROW LEVEL SECURITY` and composite `(tenant_id, id)` indexes.
2. Wire `api_idempotency_keys` middleware (`Idempotency-Key` header) onto `POST /api/v1/orders`, `POST /api/v1/payments/*`, and `POST /api/v1/cash/close-z` so duplicate retries replay exact responses without double-charging or duplicate journals.
3. Wire optimistic concurrency `expectedVersion` CAS checks on concurrent order/shift/inventory mutations returning HTTP `409 STALE_SNAPSHOT_CONFLICT`.
4. Add Phase 3 Gate tests proving atomic order+payment+journal+stock commits, idempotent retry deduplication, and concurrent CAS conflict rejection.

## Queued Subsequent Phases
- **Phase 4**: Zill Bill Control-Plane Normalization (eliminate global JSONB `O(all tenants)` writes in `zillbill-gateway.ts`).
- **Phase 5**: Horizontal Scaling (shared Redis/PostgreSQL cache, distributed rate limiting, cross-instance SSE/KDS fanout, delta sync).
- **Phase 6**: Financial Integrity & Live Provider Verification (JazzCash/Easypaisa/PayFast/Raast/FBR/PRA/ZATCA reconciliation & live-gate harness).
- **Phase 7**: End-to-End Feature Completeness Audit (frontend + backend + RBAC + validation across all 26 modules).
- **Phase 8**: 20,000-Tenant / 12,000-Terminal / 600–1,200 RPS Load & Capacity Proof.
- **Phase 9**: CI Security Scans (Trivy fix), Backup/Restore Drill, Observability & Production Certification.
- **Phase 10**: Independent Final Audit & 6-Dimension Evidence Scoring.
