# Phase 00 — Discovery and Architecture Baseline (Zill Bill / Restu)

**Baseline Date:** 2026-12-17  
**Source Archive:** `restu-latest-code-gemini-20261217.zip` (packaged from `~/workspace/restu-pricing-gate`)  
**Scope:** Phase 00 Discovery & Architecture Baseline (no schema mutation in Phase 00; Phase 01 changes are tracked separately in `migrations/023_pricing_integration_closure.sql` and `CHANGES.md`).

---

## 1. Repository & Codebase Inventory (Verified from Source)

| Area | Path | Verified Count / Status |
|---|---|---|
| Core HTTP Server | `server.ts` | 11,547 lines, Express monolithic router + modular route mounts |
| Route Modules | `server/routes/*.ts` | 50 route modules (incl. `unified-pricing.ts`, `pricebook-promo.ts`, `accounting-gl.ts`, `zillbill-gateway.ts`, `super-admin-suite.ts`, `fiscal-compliance.ts`, `tax-engine.ts`) |
| Service Engines | `server/services/*.ts` | Durable JSONB module stores (`DurableTenantStore`) + SQL repositories (`accounting-gl-sql-repo.ts`, `zillbill-control-plane-repo.ts`) |
| SQL Migrations | `migrations/001..022*.sql` | 22 SQL migrations (`001`–`021` reported deployed live; `022` present in tree, live deploy unconfirmed) |
| Frontend React/TSX | `src/**/*.tsx` | 164 `.tsx` components (`src/App.tsx`, `src/components/PriceBookPromoHub.tsx`, `src/components/AccountingEngineHub.tsx`, `src/components/FeatureModulesHub.tsx`, `src/zb-site/**`) |
| Offline Client Utilities | `src/utils/offlineQueue.ts` | `localStorage`-backed LAN queue + LAN hub config + `/api/v1/sync/lan-batch` flusher |
| Auth & Request Scope | `src/middleware/auth.ts`, `server/context.ts` | HMAC-SHA256 signed `rek.*` session tokens + `AsyncLocalStorage<RequestScope>` |

### 1.1 Verified vs Reported vs Missing vs Blocked Matrix

| Domain | Status | Evidence / Notes |
|---|---|---|
| Migrations `001`–`021` deployed on `restu_prod` (PG 16.15, 108 tables) | **REPORTED** (live DB not accessible offline) | `BASELINE-NOTE-GEMINI.md:L9-12`; files `019`, `020`, `021` verified present in `migrations/` |
| Migration `015` checksum drift blocking live `scripts/migrate.ts` | **REPORTED / BLOCKED** (pre-existing live condition) | `BASELINE-NOTE-GEMINI.md:L19-20`; do NOT falsify migration history |
| Migration `022_unified_franchise_pricing_engine.sql` | **VERIFIED IN SOURCE / UNCONFIRMED LIVE** | Present in `migrations/022_unified_franchise_pricing_engine.sql`; live execution not confirmed |
| Unified Pricing Engine (`server/services/unified-franchise-pricing-engine.ts`) | **VERIFIED** | Pure integer paisa engine, default tax `0` (`L345`), 11/11 golden unit tests pass |
| Unified Pricing API (`server/routes/unified-pricing.ts`) | **VERIFIED** | Mounted at `/api/v1/unified-pricing` (`server.ts`); session-only actor identity (`L20-30`) |
| Session `branchId` / `franchiseId` / `branchSessionVersion` | **MISSING (Closed in Phase 01)** | `SessionPayload` (`src/middleware/auth.ts:L85-101`) has `assignedBranchIds?` only; `ScopedSessionUser` (`server/context.ts:L5-12`) lacks `branchId`, `franchiseId`, `allowedBranchIds`, `branchSessionVersion` |
| Pricing Engine vs Migration `022` Enum/Column Parity | **MISMATCH IDENTIFIED (Closed in Phase 01 via Migration 023)** | `022` aligned `HQ`, `TAX_EXCLUSIVE`/`TAX_INCLUSIVE`, `EXPIRED`, `UP_100`/`DOWN_100`, **but** `unified_pricing_promotions.discount_type` still checks `('PERCENT', 'FLAT_PAISA')` vs engine `'PERCENT_BPS' | 'FIXED_PAISA'`, `code` is `NOT NULL` vs optional auto-promos, and `scope_type`/`scope_id`/`channel` + `rules.priority` + terminal bundle acks are absent |
| Pricing SQL Write-Through | **MISSING (ADR-001 + Gated Repo in Phase 01)** | Engine uses `DurableTenantStore` JSONB; `022` SQL tables unused until explicit flag + staging parity proof |
| Offline POS Price Book Consumer | **MISSING (Closed in Phase 01)** | Server generates signed bundle (`GET /offline-bundle/:branchId`), but no browser/POS consumer, checksum check, LKG fallback, or terminal ack endpoint existed |
| Unified Pricing Management UI | **MISSING (Closed in Phase 01)** | `src/components/PriceBookPromoHub.tsx` only called legacy `/api/v1/pricebook-promo/*` |
| `firebase-applet-config.json` & `node_modules` | **EXCLUDED FROM ARCHIVE (Expected)** | `BASELINE-NOTE-GEMINI.md:L62-65`; secret-scrubbed archive |
| Live PostgreSQL & Node 22 `vite build` / Express E2E | **NOT RUN (Sandbox Limitation)** | Sandbox runs Node `v18.20.4` (Vite 8 requires Node `20.12+`) and has no live PostgreSQL instance |

---

## 2. Migration Registry & Verified SHA-256 Checksums (`001`–`022`)

> **Hard Immutability Rule:** `019`, `020`, `021`, and `022` MUST remain byte-identical. Any new schema evolution starts at `023_pricing_integration_closure.sql`.

| Version | Filename | Verified SHA-256 |
|---|---|---|
| `001` | `001_aggregator_hub.sql` | `572e2b2fce99b78134fb84b5da21f8d68314d63139ede474c34f7850b000a179` |
| `002` | `002_sys00_module_gating.sql` | `b8bc5058dab892dcfd9a8d380e30ef5a36312a7e416b1dc5b57f13df7bf0b845` |
| `003` | `003_edge01_offline_sync_conflicts.sql` | `51ba047476e0bb83fbbad433361cc009e504f3e3249a243903c642653af3c569` |
| `004` | `004_core01_03_04_05_06_upgrades.sql` | `14ec46288adb500f110262c2ab57c448c61659854060d70196b2e809a58d9c9f` |
| `005` | `005_phase1_security_devices_staff.sql` | `568f8a306ae21680b0c0408ffcffda9f63a9064f5e859e4013e68335da15731` |
| `006` | `006_phase2_billing_slips_branches_branding.sql` | `d0b777f936dbacce6044070ab2b803583b5eed20677f56dba5e96afdf03af7fe` |
| `007` | `007_phase3_super_admin_crm_rbac_audit.sql` | `4c5813d296f953064e4c8a387837c09dfa69abbc4a699ca7e41cdcca6e0c2add` |
| `008` | `008_phase4_outbox_fiscal_aggregators.sql` | `cd51e5f673e2802cb38645aa096ee5128791cf6e70120b5cc47540c1289419f5` |
| `009` | `009_phase5_sendqon_automation_coupons.sql` | `54cdac7c21579c3ea479bf95b44848848e44c0f530e28dbd83bf52346f4175ce` |
| `010` | `010_production_rls_durable_state.sql` | `e1c40b8b9b05b452f2e663e82e752fc039588545d7244bd6785ff5d35` *(truncated check — full 64-hex in `scripts/migrate.ts`)* |
| `011` | `011_warehouse_fefo_spooler_locks.sql` | `ee8f46ba87fb6e82c62a35bfbd66df7132b73968495c2f5d66f3eedcc6ad93ea` |
| `012` | `012_enterprise_suite_franchise_events_branding.sql` | `8a031dc6fc0a7d6d42a1a4e3a1fef81b9fed733ad4f5681166351e0d18dd2fe3` |
| `013` | `013_durable_module_state_and_cas.sql` | `3ec37db6e7cdde6353a71e892ac6d9fcafcd75ee872566ff648f1138d0d4abb2` |
| `014` | `014_normalized_pos_transactions.sql` | `be551fc9a4f9fdbe88d2ff735366116eae47bfb24813e7df1fd71d65b7b3f19b` |
| `015` | `015_zillbill_normalized_control_plane.sql` | `a53cabf5c36aa1ac36fd7ab1e5591722415250c7c8ac4b686d7976a317d88bdf` |
| `016` | `016_distributed_coordination.sql` | `87450d38c9fe34810fbcfc78cf3e9853cd7f6c4a9f9a80ab887db52ae85abea7` |
| `017` | `017_financial_reconciliation.sql` | `ec6fe74af0be82a1af907d1da68dd671c404b0d77c8fa33148f1c9cbcab64d3a` |
| `018` | `018_composite_tenant_fks_and_hardening.sql` | `51a403610e57650a96be4b81ecf8c0aad2d00f4dc3e542d9ce012b9632b3de5d` |
| `019` | `019_accounting_gl_petty_and_master_roadmap.sql` | `d781162f5a67ba33e0602f98c9333098a2880b16df7168ae95e8d7ae1610de17` |
| `020` | `020_gl_posting_failures_and_aging_due_date.sql` | `e1f7e8ff0ef36927b4f488908527539559dce2f4f4a4b24a20249c015d5c9b67` |
| `021` | `021_pg_safety_f01_f08_forward_fixes.sql` | `c85e2bb10525f9832452736e2bdf70509f681a7e6ecae80de77ac0891b51a0ed` |
| `022` | `022_unified_franchise_pricing_engine.sql` | `b1f0d5b5ef1916b8dccd74890a75aa234d93e5fbb961121d4b8bbf143edb75ca` |

---

## 3. Dual Plan & Module Systems Inventory (Phase 02 Readiness)

Two parallel plan/entitlement mechanisms currently exist in the codebase (documented here without modifying them in Phase 00/01):

1. **Tenant Feature Modules Engine (`server/services/feature-modules-engine.ts`, `server/routes/feature-modules.ts`)**:
   - Tiers: `'STARTER' | 'GROWTH' | 'PRO' | 'ENTERPRISE'` (`L7`).
   - Base monthly prices: `STARTER: 6,000 PKR`, `GROWTH: 12,000 PKR`, `PRO: 24,000 PKR` (`L86-89`) — matches owner canonical rates.
   - **Discrepancy flagged for Phase 02:** `INCLUDED_BRANCHES_BY_PLAN` (`L73-74`) sets `PRO: 3, ENTERPRISE: 3` (lane-implemented, NOT owner-confirmed per `BASELINE-NOTE-GEMINI.md:L31-32`).
   - Persistence: `DurableTenantStore` JSONB (`feature_modules`).
2. **Zill Bill Control Plane (`server/services/zillbill-control-plane.ts`, `server/services/zillbill-control-plane-repo.ts`, `server/routes/zillbill-gateway.ts` — 68 routes)**:
   - Manages SaaS tenant provisioning, billing slips, plans, and Super Admin operations (`server/routes/super-admin-suite.ts` — 24 routes).
   - **Phase 02 Gate:** Consolidate into a single authoritative entitlement resolver with shadow comparison before switching readers/writers.

---

## 4. Core Domain Endpoint & Screen Map (Verified)

| Domain | Backend Router(s) | Frontend Screen(s) | Role Scope |
|---|---|---|---|
| Pricing & Price Books | `/api/v1/unified-pricing` (`server/routes/unified-pricing.ts`), `/api/v1/pricebook-promo` (`server/routes/pricebook-promo.ts`) | `src/components/PriceBookPromoHub.tsx` (mounted in `src/App.tsx:1584` under `PRICEBOOKS` tab) | `OWNER` / `PLATFORM_ADMIN` (full HQ + approvals); `MANAGER` (assigned branch scope); `CASHIER` (read/preview) |
| Fiscal & Tax | `/api/v1/fiscal-compliance` (`fiscal-compliance.ts`), `/api/v1/tax-engine` (`tax-engine.ts`) | `src/components/FiscalAndZatcaStudio.tsx` | `OWNER` / `PLATFORM_ADMIN` config; `0%` tax when no fiscal plugin configured |
| Accounting & GL | `/api/v1/accounting-gl` (`accounting-gl.ts`, 40 routes) | `src/components/AccountingEngineHub.tsx`, `src/components/AccountingAndReportsPanel.tsx` | `OWNER`, `ACCOUNTANT` (read-only where policy restricts), `PLATFORM_ADMIN` |
| Franchise & Branches | `/api/v1/franchise-boardroom` (`franchise-boardroom.ts`, 5 routes) | `src/components/FranchiseBoardroomHub.tsx`, `src/components/BranchOnboardingWizard.tsx` | `OWNER`, `PLATFORM_ADMIN` |
| Sendqon & Integrations | `/api/v1/integrations` (`integrations.ts`, 22 routes), `phase-b-pipeline.ts` | `src/components/IntegrationsHubView.tsx` | `OWNER`, `PLATFORM_ADMIN` |
| Feature Modules | `/api/v1/feature-modules` (`feature-modules.ts`) | `src/components/FeatureModulesHub.tsx` (Tenant Dashboard & Super Admin ONLY — never POS) | `OWNER`, `PLATFORM_ADMIN` |
| Super Admin | `/api/v1/super-admin` (`super-admin-suite.ts`, 24 routes), `/api/v1/zillbill` (`zillbill-gateway.ts`, 68 routes) | Separate Super Admin surface (never inside tenant POS dashboard) | `PLATFORM_ADMIN` (`asadchoudhary@rektrs.com`) |

---

## 5. Architecture Decision Record (ADR) Register

### ADR-001: Pricing Engine SQL Source-of-Truth & Safe Write-Through Cutover
- **Context:** `unified-franchise-pricing-engine.ts` persists state in `DurableTenantStore` JSONB, while Migration `022` added 5 normalized SQL tables that are currently schema-ahead and unused.
- **Decision:** **NO dual independent writers.** Keep `DurableTenantStore` JSONB as the active live store until (a) Migrations `022` + `023` are applied and verified in staging, and (b) Owner approves cutover. Provide a dedicated transactional SQL repository (`server/services/unified-pricing-sql-repo.ts`) gated behind explicit opt-in `RESTU_PRICING_SQL_WRITE_THROUGH=true` (default `false`), using single-transaction `BEGIN -> set_config('app.current_tenant_id', ...) -> UPSERT + audit -> COMMIT` with automatic `ROLLBACK` on any failure, plus a `comparePricingJsonbVsSqlParity()` verifier to prove 100% parity before switching reads/writes.
- **Owner Gate:** Owner approves enabling `RESTU_PRICING_SQL_WRITE_THROUGH=true` after staging parity proof.

### ADR-002: Pricing Engine vs Migration 022 Enum & Schema Alignment (Forward Migration 023)
- **Context:** `022` aligned `HQ`, `TAX_EXCLUSIVE`/`TAX_INCLUSIVE`, `EXPIRED`, `UP_100`/`DOWN_100`, but `unified_pricing_promotions.discount_type` (`PERCENT`/`FLAT_PAISA` vs engine `PERCENT_BPS`/`FIXED_PAISA`), `code NOT NULL` (blocking auto-applied promos), and missing `scope_type`/`scope_id`/`channel`, `rules.priority`/`notes`/`requested_by_role`, and terminal bundle acks remained.
- **Decision:** Leave `019`, `020`, `021`, and `022` **byte-identical**. Add forward-only, additive, idempotent `migrations/023_pricing_integration_closure.sql` expanding constraints via `NOT VALID` + `VALIDATE`, making `code` nullable with a partial unique index `WHERE code IS NOT NULL`, adding missing columns, and creating `pricing_terminal_bundle_acks` with canonical `FORCE ROW LEVEL SECURITY` and `restu_app` grants. Enforce strict enum validation in the engine/SQL repo so invalid enums are rejected before persistence.
- **Owner Gate:** Owner approves Migration `023` deployment after staging dry-run.

### ADR-003: Authenticated Session `branchId` & Stale Branch Context Invalidation
- **Context:** `buildActorFromRequest` in `server/routes/unified-pricing.ts` safely removed body spoofing, leaving `branchId`/`franchiseId`/`allowedBranchIds` unset.
- **Decision:** Extend `SessionPayload` (`src/middleware/auth.ts`) and `ScopedSessionUser` (`server/context.ts`) with `branchId`, `franchiseId`, `allowedBranchIds`, and monotonic `branchSessionVersion`. Derive actor scope strictly from the authenticated session + `db.staff` membership (never request body). Add `POST /api/v1/unified-pricing/session/switch-branch` to validate branch membership, issue a re-signed session token with incremented `branchSessionVersion`, and reject stale `x-branch-session-version` or mismatched `x-active-branch-id` headers with `409 STALE_BRANCH_CONTEXT`.

### ADR-004: Signed Offline/LAN Price Book Bundle Consumption, Atomic Activation & LKG Recovery
- **Context:** Server exposes `GET /api/v1/unified-pricing/offline-bundle/:branchId`, but POS terminals lacked a client consumer, checksum/expiry gate, Last-Known-Good (LKG) fallback, ack reporting, and reconnect snapshot reconciliation.
- **Decision:** Add `src/utils/offlinePricingBundle.ts` (browser-safe, deterministic SHA-256 verification, atomic activation, LKG preservation on corrupt/expired bundle, offline integer-paisa order pricing with tax `0` unless fiscal plugin configured, and reconnect snapshot reconciliation) plus `POST /api/v1/unified-pricing/offline-bundle/:branchId/ack` and `GET /api/v1/unified-pricing/offline-bundle/:branchId/acks`.
- **Owner Gate:** Owner approves default offline bundle TTL (`24 hours` configurable per tenant via `offlineBundleTtlMinutes`).
