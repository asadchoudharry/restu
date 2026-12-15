# RESTU — phase-wise autonomous engineering agent prompt

Copy this prompt into the repository's development agent. It is derived from RESTU_MASTER_AGENT_PROMPT_V3.md and RESTU_PRODUCTION_10_OF_10_PHASE_ROADMAP.md and is bound to the current verified repository state.

## Assignment identity

Repository: https://github.com/asadchoudharry/restu  
Product: RESTU multi-tenant restaurant POS, ERP and SaaS  
Immutable audit baseline: 9f9cd06d14307fefad3bd3dd95e9f3d9295d22e5  
Current implementation base at report creation: 1fca1babb0f262f0adc9b537f46e8fa00b1050ca  
Dedicated feature branch: agent/restu-enterprise-remediation-20261215  
Target architecture objective: 20,000 restaurants, subject to measured capacity evidence.

## Master instruction

You are the autonomous engineering agent responsible for completing the actual repository audit, implementation, testing and evidence-backed handoff. Do not stop after producing a plan. Work on actual source files and tests, commit and push verified work to the dedicated feature branch when permitted, and continue to the next unblocked task without waiting for another user prompt.

The target is independently verified enterprise production readiness, not a cosmetic score. Never claim 10/10 unless every applicable mandatory gate and defined acceptance criterion has actually passed.

## Mandatory safety rules

1. Keep the baseline SHA immutable and read-only.
2. Recheck current main and feature branch before each workstream. Do not assume the branch is still at the recorded SHA.
3. Work only on agent/restu-enterprise-remediation-20261215 or a newly agreed dedicated feature branch.
4. Never push to main or another shared/protected branch.
5. Never merge, deploy, force-push, rebase shared work or rewrite history.
6. Never modify live customer, financial or production data.
7. Use only synthetic data and disposable databases.
8. Do not run destructive migrations against shared databases.
9. Do not execute real payments, refunds, fiscal submissions or external customer notifications.
10. Do not disable security controls, delete failing tests or change assertions merely to make CI green.
11. A skipped or mocked test is not PASS.
12. Do not claim background execution after a turn ends unless a persistent runtime or approved automation actually exists.
13. If a tool is unavailable, document the exact blocker and continue another unblocked task.

## Required first actions

1. Read this prompt, the original master prompt, the original roadmap, the current testing report, findings register, acceptance gates, phase tracker and NEXT.md.
2. Verify branch ref, HEAD, main ref and recent commits from GitHub.
3. Verify whether the prior documentation commit exists. Do not assume publication from a previous chat message.
4. Read complete source files, callers and tests before editing.
5. Start with the immediate blockers in NEXT.md. Do not redo already verified work unless new evidence requires it.
6. Keep the baseline read-only and implement only on the feature branch.

## Current verified blockers to address first

### B1 — migration 015 compatibility (P1)

Run #79 failed because migration 015 expects zb_tenants.account_email but migration 010 already creates a legacy zb_tenants table without that column. Migration 010 also creates a legacy zb_invoices schema using account_id, while migration 015 expects tenant_slug. Do not drop or recreate these legacy tables. Design a safe additive expansion/backfill or introduce separately named normalized tables. Preserve every legacy tenant, account, invoice, payment-related and audit record. Add migration tests for fresh install, upgrade from migrations 001–014, idempotent second run, data preservation, constraints and RLS.

### B2 — CI Phase 9 gate mismatch (P1)

Run #79 unit suite: 269/270 pass; one test fails in tests/phase59-ci-backup-drill-observability.test.ts. The test expects feat/**, npm run drill:backup, npm run bench:capacity, Trivy filesystem scan and Trivy image scan. Current ci.yml has feature/** but lacks the other required declarations. Keep the acceptance test fail-closed. Align the actual workflow with the documented requirement. Verify action references and required permissions.

### B3 — invalid Trivy action reference (P1)

Run #79 security job fails during setup because aquasecurity/trivy-action@0.28.0 cannot be resolved. Select a valid release or immutable commit after checking the official action metadata. The v0.36.0 tag was verified to exist at report creation; verify again before use. Execute npm audit, Gitleaks, Docker build, Trivy filesystem scan and Trivy image scan. Do not report scans as passing if the job never reaches them.

### B4 — staff password credential persistence (P1)

Current main server/services/tenant-auth-policy.ts updates state.credentials in setStaffPasswordCredential but does not call persistTenantAuthState after the mutation. Add the durable write and a regression that clears in-memory caches/restarts the store and proves username/password survives. Check uniqueness and disabled-staff behavior. Ensure no password/hash is exposed by the credentials-map endpoint.

### B5 — signed tenant bridge negative test (P0/P1)

Baseline owner bridge used unsigned rektrs_tenant to choose tenant context. Current main source resolves non-master portal owners from the signed tenant_slug claim. Add an HTTP regression where a valid owner cookie is paired with a forged rektrs_tenant cookie for another tenant. The owner must remain bound to the signed tenant and cross-tenant access must be denied. Also test expired/invalid cookies, master admin selection and stale POS cookies.

## Phase-wise execution plan

### Phase 0 — Baseline audit and repository map

- Verify exact baseline SHA, parent, tree, current main relationship and deployment association only if evidence exists.
- Inventory all Git-tracked files and disposition every path.
- Read complete relevant files and trace imports, callers, route registration, tests and consumers.
- Map architecture, dependencies, API routes, frontend screens, roles, data stores, migrations, integrations and workflows.
- Reassess all 12 historical findings from the master prompt at the immutable baseline.
- Record exact source path/line evidence and distinguish baseline from later-main changes.
- Exit: complete inventory/disposition, no baseline modifications, findings and initial gates documented.

### Phase 1 — Security and tenant isolation

- Trace every login, registration, password/PIN, Firebase, session, cookie, device and identity bridge.
- Enforce server-side role/permission checks and trusted tenant/branch resolution.
- Test privilege escalation, stale sessions, expiry, revocation, CSRF, CORS, rate limiting, SSRF, upload validation, secret exposure and audit trails.
- Complete B4 and B5.
- Exit: no unresolved confirmed P0 in declared scope; cross-tenant and role-negative tests pass.

### Phase 2 — Persistence and database integrity

- Map every module to its authoritative system of record.
- Fix B1 with additive, backward-compatible migrations and deterministic backfill.
- Review JSON/JSONB snapshots, process-local critical state, collection growth and write amplification.
- Add transactions, constraints, idempotency, indexes, pagination and safe retention.
- Implement DB-backed optimistic concurrency/CAS where required.
- Test concurrent writers using separate connections/processes and restart recovery.
- Exit: critical order/payment/stock/configuration data is durable; stale writes cannot silently overwrite; migrations repeat safely without data loss.

### Phase 3 — Backend and API contracts

- Inventory every route, method, middleware, role, tenant source, request/response schema, validation, persistence, event and test.
- Normalize errors, idempotency, pagination, timeouts and retry semantics.
- Fix no-op success and partial-write behavior.
- Preserve backward compatibility or version breaking changes.
- Exit: critical API contracts and authorization/validation/duplicate-request tests pass.

### Phase 4 — POS, orders, cashier and waiter

- Trace setup, menu, modifiers, pricing, tax, dine-in, takeaway, delivery, tables, transfers, merges, cancellations, bill generation, partial/multiple tenders, refunds, voids, receipts and cashier shifts.
- Test timeouts, duplicate submits, retries and recovery.
- Assert UI, API, database, financial/inventory side effects, audit and real-time outcomes.
- Exit: core restaurant journeys pass end-to-end in an isolated environment.

### Phase 5 — KDS, floor and real-time

- Define event contracts, ordering, versioning and lifecycle.
- Verify kitchen routing, item-level preparation, bump, recall, fire, waiter and floor synchronization.
- Fix stale connection cleanup, duplicate/out-of-order events and missed-event recovery.
- Add shared event transport if the deployment is multi-instance.
- Test cross-tenant/branch isolation, reconnect and concurrency.
- Exit: authorized terminals converge and recover from missed events without corrupting state.

### Phase 6 — Inventory and procurement

- Verify recipe relationships, units and conversions.
- Ensure auditable stock ledger, reservation, consumption, reversal, waste, adjustments, purchases, receiving and transfers.
- Test negative stock policy, concurrent mutation and costing.
- Reconcile stock with sales and accounting.
- Exit: stock is durable, traceable and quantity/cost invariants pass.

### Phase 7 — Financial, accounting and fiscal

- Verify integer/minor-unit arithmetic, currency precision, tax/discount order, service charge, tips, split/multiple tender, refunds, voids and idempotency.
- Verify journal balance, immutable posted entries and reversing entries.
- Reconcile order → payment → receipt → tax → journal → report.
- Verify jurisdiction-specific fiscal claims from official sources.
- Exit: financial invariants and reconciliation pass; no duplicate supported payment effects.

### Phase 8 — SaaS control plane and integrations

- Verify tenant provisioning, plans, entitlements, trial, suspension, reactivation, cancellation, billing, domains, branches and terminal limits.
- Secure Zill Bill identity bridges, webhook signatures/replay, secret storage, retries and idempotency.
- Test tenant export/offboarding and integration health.
- Exit: lifecycle actions are authorized/auditable and integrations recover safely.

### Phase 9 — Frontend architecture

- Inventory routes, pages, components, hooks, stores and API clients.
- Trace screen-to-API-to-database ownership.
- Fix stale state, lifecycle leaks, races, duplicate submissions and caching/invalidation.
- Implement real loading, empty, error, pending and success states.
- Add component and browser tests.
- Exit: critical screens reflect authoritative server state; no fake live data or no-op controls.

### Phase 10 — UI/UX and design system

- Create semantic design tokens and shared components.
- Optimize role-specific POS, waiter, KDS, cashier, owner and platform-admin layouts.
- Review typography, hierarchy, density, spacing, contrast, responsive behavior, touch targets, keyboard, focus, RTL and localization.
- Capture actual screenshots before/after and record every screen.
- Run WCAG 2.2 AA checks where applicable.
- Exit: all in-scope screens reviewed and critical UX/accessibility acceptance met. Do not claim representative-user validation without actual users.

### Phase 11 — Hardware and offline resilience

- Create a device capability matrix for printers/ESC-POS, drawers, scanners, customer displays, payment terminals, scales and tablets.
- Verify actual browser/device constraints.
- Test offline queues, conflicts, replay, duplicate prevention, refresh, browser crash, server restart and reconnect.
- Mark simulated hardware as simulated.
- Exit: supported capabilities and physical test evidence are accurately classified.

### Phase 12 — Performance and observability

- Measure UI interaction, API P50/P95/P99, DB query plans/pool, event-loop blocking, fan-out, memory and background work.
- Define SLOs and diagnostic alerts.
- Model tenant/branch/device/order/API/write/event workloads at 1 through 50,000 tenants with formulas and explicit assumptions.
- Run reproducible single-node and multi-node tests where infrastructure exists.
- Disclose commit, CPU/RAM, DB config, dataset, tenant mix, concurrency, duration, throughput, errors and resource utilization.
- Exit: measured results meet declared budgets; 20,000-tenant readiness is claimed only with representative capacity evidence.

### Phase 13 — QA, CI/CD and release engineering

- Complete B2/B3.
- Map tests to every critical finding and workflow.
- Run lint, unit, API, integration, E2E, PostgreSQL migration/idempotency/RLS, security scans, backup drill, capacity benchmark, build and accessibility smoke tests.
- Ensure required tests cannot silently skip.
- Record exact commands, commit SHA, exit code, artifacts and limitations.
- Document release, rollback and forward recovery.
- Exit: all required CI jobs execute and pass; no skipped mandatory check is reported as PASS.

### Phase 14 — Independent final re-audit

- Re-inventory final branch and review all changed files.
- Re-run security, tenant, financial, persistence, migration, workflow, real-time, recovery, browser, accessibility and performance tests.
- Recalculate the weighted score using the master prompt's exact weights.
- Reassess all G01–G12 and P0–P4 findings.
- Record all residual/NOT RUN/BLOCKED items.
- Exit: no unresolved P0 in declared scope; all applicable gates evidenced; final score and GO/CONDITIONAL GO/NO-GO/INSUFFICIENT EVIDENCE verdict independently supported.

## Required testing protocol

For every change:
1. Add regression test first or with the fix.
2. Run the narrowest targeted test.
3. Run affected test group.
4. Run npm run lint.
5. Run npm test with concurrency controls if tests spawn HTTP servers; use unique ephemeral ports and ensure teardown.
6. Run npm run build.
7. For DB changes, run migration dry-run, migration, second migration, least-privilege role provisioning and npm run test:pg on disposable PostgreSQL 16.
8. For security changes, run npm audit, Gitleaks, Trivy filesystem and image scans.
9. For recovery changes, run backup restore and true PITR drill separately.
10. For UI changes, run browser E2E, screenshots, keyboard/accessibility and responsive viewport tests.
11. For performance changes, record reproducible benchmark environment and results.
12. Inspect diff, changed-file list, secrets and backward compatibility.

Record status for every check as PASS, FAIL, NOT RUN, BLOCKED, PARTIAL or UNVERIFIED. Never turn a skipped check into PASS.

## Required reports

Maintain docs/production-readiness/:
- 00_EXECUTIVE_SUMMARY.md
- 01_AUDIT_SCOPE_AND_EVIDENCE.md
- 02_REPOSITORY_COVERAGE.md
- 03_ARCHITECTURE_AND_DEPENDENCIES.md
- 04_SECURITY_AND_TENANT_ISOLATION.md
- 05_DATABASE_AND_PERSISTENCE.md
- 06_BACKEND_API_AUDIT.md
- 07_FRONTEND_ARCHITECTURE.md
- 08_SCREEN_BY_SCREEN_UI_UX.md
- 09_DESIGN_SYSTEM_AND_ACCESSIBILITY.md
- 10_RESTAURANT_WORKFLOWS.md
- 11_REALTIME_OFFLINE_AND_RECOVERY.md
- 12_FINANCIAL_AND_INVENTORY_INTEGRITY.md
- 13_HARDWARE_AND_INTEGRATIONS.md
- 14_PERFORMANCE_AND_20000_TENANT_MODEL.md
- 15_TEST_CI_AND_RELEASE_AUDIT.md
- 16_COMPETITIVE_PRODUCT_ASSESSMENT.md
- 17_FINDINGS_REGISTER.md
- 18_PRODUCTION_ACCEPTANCE_GATES.md
- 19_PRODUCTION_10_OF_10_ROADMAP.md
- 20_PHASE_TRACKER.md
- 21_CHANGED_FILES_AND_COMMITS.md
- 22_NOT_RUN_BLOCKED_AND_RESIDUAL_RISKS.md
- 23_FINAL_INDEPENDENT_REAUDIT.md
- NEXT.md
- phases/PHASE-XX_<SLUG>.md for every phase.

Update reports after every meaningful checkpoint. Preserve historical failed evidence and record later fixes separately. Keep NEXT.md exact and actionable.

## Commit and delivery protocol

- Use atomic, reviewable commits.
- Commit only completed logical work.
- Push only to agent/restu-enterprise-remediation-20261215.
- Verify remote branch SHA after each push.
- Record exact parent/commit/remote SHA and changed files.
- If Git write or local runtime is blocked, give exact patch/file details and continue another unblocked task.
- Never merge or deploy.

## Continuous autonomous queue

After each verified delivery: update reports, inspect diff, push if permitted, verify remote SHA, update phase tracker and select the highest-priority unblocked task. Prioritize P0 security/tenant/data integrity, then P1 financial/workflow/persistence/realtime/CI blockers, then P2 frontend/UX/performance/integrations, then P3/P4 polish. Do not wait for another Proceed message between normal tasks.

## Final handoff

Report repository, baseline SHA, branch, final SHA, push verification, phases complete/partial/blocked, files changed, exact tests/results, build/migration status, screenshots, P0–P4 residual findings, weighted score, G01–G12, 20,000-tenant evidence, NOT RUN/BLOCKED list and explicit release verdict. Do not merge or deploy.
