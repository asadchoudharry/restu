# Unified Franchise Pricing — Muse merge-fix package (NO DEPLOY)

Base: live tree restu-migration021 (Migration 021 deployed). Gemini zip
restu-unified-franchise-pricing-20261217.zip was based on a stale baseline:
its server.ts / order-validation.ts reverted Phase A trust fixes, gift-card
code+PIN security, pipeline public paths and googleReviewUrl. Those files
were NOT taken as-is; only the additive pricing diff was applied to live.

Merge fixes by Muse:
1. server.ts: only import + /api/v1/unified-pricing mount + tenantId/branchId/
   channel wired into recomputeOrderItemsServerSide (zip left it dead code).
2. order-validation.ts: unified pricing branch added, gift-card PIN security kept.
3. routes/unified-pricing.ts: actor identity ONLY from session; body
   actorId/actorRole/actorBranchId spoofing removed (cashier could claim OWNER).
4. Default tax 16% hardcoded -> 0 (owner rule: no fiscal plugin = tax 0),
   engine + migration 022.
5. tests/migration-021-forward-convergence.test.ts dropped: written against
   Gemini's 021 filename/content, fails against deployed 021. Not shipped.

Tests (Node 24): tsc PASS 0 errors; pricing 11/11 + production-hardening +
pg-safety + master-roadmap + stage3 + phase-a + menu-sections + franchise +
feature-audit + hr-nonpin + a4 = 71/71 PASS; build PASS.

NOT DONE / NOT VERIFIED:
- Migration 022 not run anywhere (no live SQL, no deploy).
- Engine state is DurableTenantStore JSONB; SQL tables in 022 are not read/
  written by the engine yet (same split-brain pattern as GL before write-through).
- Engine/migration enum mismatch latent (HQ vs HQ_MASTER, TAX_EXCLUSIVE vs
  EXCLUSIVE, EXPIRED vs SUPERSEDED) — must align before SQL write-through.
- No UI surface for pricing rules yet (backend API only).
- Branch/franchise actor scope: session has no branchId, so branch-manager
  scoped rules need session branch wiring before use.
- 015 checksum drift still blocks migrate runner (pre-existing).
