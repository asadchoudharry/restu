# RESTU 10/10 Execution Queue (NEXT.md)

## Completed & Verified
- [x] **Phase 0**: Baseline audit reproduction at `62c0676`, `REPORT.md`, `NEXT.md` (**PASS**)
- [x] **Phase 1**: P0-01 through P0-08 security containment + CI-01 fix (`241/241` -> `244/244` tests) (**PASS**)
- [x] **Phase 2 (Foundation)**: `migrations/013_durable_module_state_and_cas.sql`, `DurableTenantStore<T>` with PostgreSQL RLS + CAS + LRU, `tenant-auth-policy.ts` migrated & restart-tested (**PASS**)
- [x] **Phase 3 (Foundation)**: `SnapshotConflictError` (`expectedVersion` CAS) & `applyHistoryRetentionCaps()` in `src/db/repository.ts` (**PASS**)

## Next Concrete Tasks (Unblocked)
1. **Phase 2 Completion**: Migrate the remaining 26 enterprise engine `Map`s (`banquet-proposals-engine.ts`, `hr-payroll-engine.ts`, `procurement-ap-engine.ts`, `license-compliance-vault.ts`, `feature-modules-engine.ts`, etc.) to `DurableTenantStore<T>` and add multi-module restart survival tests.
2. **Phase 3 Completion**: Move core POS orders, tenders, journals, and stock movements from snapshot-primary to normalized transactional PostgreSQL writes with DB-level idempotency (`api_idempotency_keys`).
3. **Phase 4**: Normalize Zill Bill control plane (`zillbill-control-plane.ts` & `zillbill-gateway.ts`) to eliminate O(all tenants) persistence loops.
4. **Phase 5**: Add Redis Streams / pub-sub cross-instance SSE fanout, shared lockout/revocation store, and cursor-based delta sync.
5. **Phase 6–10**: Live sandbox PSP/ZATCA/FBR verification, Playwright E2E, reproducible 20,000-tenant / 12,000-terminal load test, Trivy CI workflow repair, and independent final audit.

## Blockers
- **Remote GitHub Push**: **BLOCKED** inside sandbox (no GitHub PAT/SSH credentials in container); local commits on `feat/10-of-10-transformation` are packaged as a delta archive for owner review/push.
