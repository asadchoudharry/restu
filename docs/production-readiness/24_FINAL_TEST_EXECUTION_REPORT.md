# RESTU — Final Test Execution Report (`v4-rc1`)

**Date:** 2026-12-15T19:44:22Z  
**Environment:** Windows 11 x64, 8 vCPU, 15.69 GB RAM, Node.js `v22.14.0`, npm `10.9.2` (isolated runtime). PostgreSQL 16 and Docker were NOT installed locally.

## Baseline vs Final Candidate Comparison

| Check | Historical CI (`9f9cd06`) | Untouched Baseline (`restu-main_(2).zip` on Win) | Final Candidate (`v4-rc1`) | Evidence Log |
|---|---|---|---|---|
| `npm ci` | PASS | PASS | PASS | `baseline_npm_ci.log` |
| `npm run lint` (`tsc --noEmit`) | PASS | FAIL (win32 lockfile optionalDep) | **PASS** (0 errors) | `final_lint.log` |
| `npm test` | FAIL (229/230) | FAIL (235/270) | **278 / 279 PASS** (1 Win NTFS I/O perf threshold in `phase58`) | `final_test.log` |
| `npm run build` (`vite build`) | NOT RUN (skipped) | FAIL (win32 rolldown optionalDep) | **PASS** (1.79s, PWA SW generated) | `final_build.log` |
| `npm run drill:backup` | N/A | PASS (7/7) | **PASS** (7/7) | `final_drill_backup.log` |
| `npm audit --omit=dev --audit-level=high` | NOT RUN | PASS (0 HIGH/CRIT) | **PASS** (0 HIGH/CRIT) | `final_audit.log` |
| Live Browser UI/UX (`127.0.0.1:3456`) | NOT RUN | NOT RUN | **PASS** (5 routes, 0 console errors, 390px overflow fixed) | `final_step_14.png` |
| `npm run migrate` & `npm run test:pg` | PASS (2/2 RLS) | NOT RUN (no local PG16) | **BLOCKED / NOT RUN** (owner runs in GitHub CI / staging PG16) | N/A |
| Docker build + Trivy image scan | FAIL (setup `0.28.0`) | NOT RUN (no local Docker) | **BLOCKED / NOT RUN** (workflow fixed to `0.30.0`; owner runs in CI) | N/A |
| 20,000-tenant multi-node soak | NOT RUN | NOT RUN | **BLOCKED / NOT RUN** (requires staging Cloud SQL + PgBouncer) | N/A |

## Remaining Single Test Failure Detail
- `tests/phase58-capacity-and-scalability-proof.test.ts` — `Phase 8 Gate: 12,000-terminal distributed coordination & delta sync exceeds 1,200 ops/sec peak target with 0 cross-tenant leaks`: achieved ~247 ops/sec on Windows NTFS due to synchronous crash-safe `fs.writeFileSync` + `fs.renameSync` in `DurableTenantStore` local fallback (vs 5,561 ops/sec on Linux tmpfs). Per Master Prompt V4, durability and assertions were NOT weakened to force a green result.
