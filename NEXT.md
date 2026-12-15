# NEXT.md — RESTU 10/10 Production Transformation Queue

## Completed Phases
- **Phase 0** (Baseline & Audit Reproduction): **PASS** (`8e2325a`)
- **Phase 1** (P0-01..P0-08 Security Containment & CI Green): **PASS** (`257dd82`)
- **Phase 2** (Durable Tenant-Scoped Persistence for All 41 Business-Critical Module Stores + RLS + LRU + Restart Tests): **PASS** (`cad2ba8`)
- **Phase 3** (Normalized Transactional POS Tables, Dr === Cr Accounting Invariant, Snapshot CAS 409, Retention Caps & Idempotency-Key Enforcement): **PASS** (HEAD)

## Next Concrete Task — Phase 4: Zill Bill Control-Plane Normalization (Eliminate Global JSONB O(All Tenants) Persistence)
1. Add Migration `015_zillbill_normalized_control_plane.sql` for normalized `zb_users`, `zb_tenants`, `zb_subscriptions`, `zb_invoices`, and `zb_audit_events` with unique indexes on `email` and `slug` and O(1) per-record writes.
2. Build `server/services/zillbill-control-plane-repo.ts` to perform O(1) indexed user/tenant/invoice upserts and lookups instead of rewriting the entire global control-plane JSON blob on every signup, login, or invoice mutation.
3. Wire `server/routes/zillbill-gateway.ts` to write through the normalized O(1) repository and add Phase 4 Gate tests proving O(1) isolated tenant/user persistence and restart survival without global blob rewrites.

## Queued Subsequent Phases
- **Phase 5**: Horizontal Scaling (shared cache, distributed rate limiting, cross-instance SSE/KDS fanout, delta sync).
- **Phase 6**: Financial Integrity & Live Provider Verification (JazzCash/Easypaisa/PayFast/Raast/FBR/PRA/ZATCA reconciliation & live-gate harness).
- **Phase 7**: End-to-End Feature Completeness Audit (frontend + backend + RBAC + validation across all 26 modules).
- **Phase 8**: 20,000-Tenant / 12,000-Terminal / 600–1,200 RPS Load & Capacity Proof.
- **Phase 9**: CI Security Scans (Trivy fix), Backup/Restore Drill, Observability & Production Certification.
- **Phase 10**: Independent Final Audit & 6-Dimension Evidence Scoring.
