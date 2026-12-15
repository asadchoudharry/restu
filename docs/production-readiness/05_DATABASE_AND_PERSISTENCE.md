# 05 DATABASE AND PERSISTENCE

**Updated:** 2026-12-15T19:41:32Z

18 additive idempotent migrations (`001`–`018`), `FORCE ROW LEVEL SECURITY`, `DurableTenantStore` LRU for 41 modules, CAS `expectedVersion` (409), `normalized_sync_outbox` (DB-004), and composite tenant-scoped warehouse FKs (RLS-001). Live PostgreSQL 16 runtime was NOT installed locally; PG migration & `test:pg` execution is required in owner CI/staging.
