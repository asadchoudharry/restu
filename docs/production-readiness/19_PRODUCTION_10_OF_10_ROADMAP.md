# RESTU production 10/10 phase roadmap — current execution plan

This roadmap preserves the phase sequence and dependencies in RESTU_PRODUCTION_10_OF_10_PHASE_ROADMAP.md. Phase 0 is the immutable baseline audit; Phases 1–14 are the remediation programme. Status reflects the evidence available at this checkpoint, not feature claims.

| Phase | Name | Dependencies | Status | Main exit condition |
|---|---|---|---|---|
| 0 | Baseline audit and repository map | None | PARTIAL | Exact SHA, complete tracked-file dispositions, architecture/routes/screens map and findings saved |
| 1 | Security and tenant isolation | 0 | IN PROGRESS NEXT | No unresolved P0; role/session/tenant negative tests pass |
| 2 | Persistence and database integrity | 0; coordinate 1 | IN PROGRESS NEXT | Critical state durable; CAS/concurrency and migration tests pass |
| 3 | Backend and API contracts | 1, 2 | NOT STARTED | Critical routes documented, validated, authorized and idempotent |
| 4 | POS, orders, cashier and waiter | 2, 3 | NOT STARTED | Core restaurant journeys pass end-to-end |
| 5 | KDS, floor and real-time | 2, 3, 4 | NOT STARTED | Reconnect, event order, tenant isolation and concurrency tests pass |
| 6 | Inventory and procurement | 2, 3, 4 | NOT STARTED | Stock movement, recipe, transfer, receiving and costing invariants pass |
| 7 | Financial, accounting and fiscal | 2, 3, 4, 6 | NOT STARTED | Exact money, idempotency, balanced journals and reconciliation pass |
| 8 | SaaS control plane and integrations | 1, 2, 3 | NOT STARTED | Tenant lifecycle, entitlement, webhook and integration recovery pass |
| 9 | Frontend architecture | 3–8 as relevant | NOT STARTED | Critical screens have verified data ownership and error/recovery states |
| 10 | UI/UX and design system | 9 | NOT STARTED | Every in-scope screen reviewed; critical UX/accessibility criteria pass |
| 11 | Hardware and offline resilience | 4, 5, 7, 9 | NOT STARTED | Supported device matrix and offline/reconnect behavior verified |
| 12 | Performance and observability | 2–11 | PARTIAL | Reproducible benchmark, SLO and operational signals; multi-instance load measured |
| 13 | QA, CI/CD and release readiness | 1–12 | IN PROGRESS NEXT | Build, tests, scans, migrations, backup and release gates execute and pass |
| 14 | Independent final re-audit | 0–13 | NOT STARTED | Independent score, G01–G12 and final verdict supported by evidence |

## Phase 0 — Baseline audit and repository map

- Verify baseline 9f9cd06d14307fefad3bd3dd95e9f3d9295d22e5, parent, tree and relationship to current main.
- Inventory every tracked file and assign a disposition: fully reviewed, generated/binary, config/docs, not relevant with reason, blocked, or deferred with next action.
- Map routes, pages, modules, roles, services, state stores, migrations, tests, integrations and dependencies.
- Reassess the 12 historical findings named in the master prompt at the exact baseline.
- Produce source/line evidence, scorecard, findings, gate matrix, tracker and NEXT.
- Exit only when every tracked path has a truthful disposition; a grep or filename listing is not full source review.

## Phase 1 — Security and tenant isolation

- Trace every login, registration, session, cookie, token, PIN/password, Firebase and portal bridge.
- Verify role assignment and server-side authorization for every privileged route.
- Prove tenant and branch identity is derived from trusted signed context.
- Review CSRF/CORS, rate limits, SSRF, uploads, secret exposure, audit logs and device revocation.
- Fix AUTH-001 credential persistence; add restart test.
- Add SEC-001 tampered unsigned-cookie test and role-negative/cross-tenant negative tests.
- Exit only when no confirmed P0 remains in scope and all critical negative tests pass.

## Phase 2 — Persistence and database integrity

- Map every module to an authoritative system of record.
- Fix migration 015 compatibility with migration 010 without dropping/recreating legacy tenant or invoice data.
- Add upgrade tests from the actual 001–014 schema, idempotent second run, data preservation and RLS checks.
- Replace unsafe process-local critical state where required.
- Add DB-backed optimistic concurrency/CAS, unique/idempotency constraints, transaction boundaries, indexes and pagination.
- Measure snapshot size/write amplification and normalized ledger consistency.
- Execute restart and multi-connection writer tests.
- Exit only when critical orders, payments, stock and settings survive restart and concurrent writers cannot silently overwrite each other.

## Phase 3 — Backend and API contracts

- Enumerate every inline and modular route with method, path, middleware, role, tenant source, validation, request/response, persistence, event and tests.
- Normalize schemas, error contracts, idempotency, pagination, timeout and retry behavior.
- Fix no-op success and partial-write reporting.
- Trace frontend consumers and preserve backward compatibility.
- Exit when all critical APIs have contracts and negative, duplicate-request and partial-failure tests.

## Phase 4 — POS, orders, cashier and waiter

- Trace onboarding, menu, modifiers, price/tax, dine-in, takeaway, delivery, table assignment, transfer, merge, item cancellation, order cancellation, split/partial/multiple tender, bill, receipt, refund, void, shifts and cashier reconciliation.
- Test retry/timeouts and duplicate submissions.
- Assert UI, API, database, real-time events, inventory/financial effects and audit history together.
- Exit when core journeys pass end-to-end in an isolated environment.

## Phase 5 — KDS, floor and real-time

- Define event schema, versioning, ordering and state transitions.
- Verify order-to-kitchen routing, item-level prep, bump/recall/fire, waiter/floor sync and terminal presence.
- Fix stale connection cleanup and reconnect races.
- Implement shared pub/sub if multi-instance deployment is intended.
- Test missed events, replay, duplicate/out-of-order events, backpressure and cross-tenant isolation.
- Exit when authorized terminals converge and recovery is authoritative.

## Phase 6 — Inventory and procurement

- Verify recipe/ingredient relationships and unit conversions.
- Use auditable stock movements; verify reservation, consumption, reversal, waste, adjustment, purchase, receiving and transfer.
- Define negative-stock policy and reconcile sales with inventory.
- Test concurrent stock changes and costing.
- Exit when stock is durable, traceable and quantity invariants pass.

## Phase 7 — Financial, accounting and fiscal

- Verify minor-unit arithmetic, currency precision, tax/discount order, service charge, tips, multiple/partial tender, refunds, voids and payment idempotency.
- Verify immutable posted journals, debit/credit balance and reversal behavior.
- Reconcile order → payment → receipt → tax → journal → report.
- Validate jurisdiction-specific fiscal claims against official evidence.
- Exit when financial invariants pass and reports reconcile to source transactions.

## Phase 8 — SaaS control plane and integrations

- Verify tenant provisioning, suspension/reactivation/cancellation, trial, plan, entitlement, billing, domain, branch and terminal limits.
- Secure portal identity bridges, secrets, webhook signature/replay, retries and idempotency.
- Verify tenant export/offboarding and integration health visibility.
- Exit when lifecycle actions are authorized, auditable and recoverable.

## Phase 9 — Frontend architecture

- Inventory every route/page/component/hook/store and API client.
- Fix stale state, lifecycle cleanup, races and duplicate submit.
- Standardize API errors, server-state caching/invalidation and loading/error/empty/success states.
- Add component and browser tests.
- Exit when critical screens have authoritative data ownership and no mock data masquerades as live.

## Phase 10 — UI/UX and design system

- Define tokens for typography, spacing, color, borders, elevation and density.
- Standardize controls, tables, dialogs, drawers, tabs, navigation and alerts.
- Optimize role-specific POS, waiter, KDS, cashier, owner and platform admin density.
- Capture actual before/after screenshots at supported viewports.
- Test keyboard, focus, contrast, touch targets, RTL/localization and WCAG 2.2 AA where applicable.
- Exit only after every in-scope screen has a documented evidence record.

## Phase 11 — Hardware and offline resilience

- Build a supported-device matrix for printer, ESC/POS, drawer, scanner, customer display, payment terminal, scale and tablets.
- Distinguish simulated capability from physical test.
- Test offline queue, conflict resolution, duplicate prevention, reconnect, browser refresh/crash and application restart.
- Exit only when each supported device/capability has accurate evidence.

## Phase 12 — Performance and observability

- Profile UI interactions, API P50/P95/P99, DB query plans, pool use, event-loop blocking, real-time fan-out, memory and background jobs.
- Define SLOs and operational alerts.
- Model 1, 10, 100, 500, 1,000, 5,000, 10,000, 20,000 and 50,000 tenants using explicit assumptions and source-derived request/write counts.
- Run reproducible single/multi-instance tests with hardware, dataset, tenant mix, duration, errors and resource use disclosed.
- Initial targets from the master prompt are targets, not measured facts: local POS interaction <100 ms; routine API P95 <300 ms; order submission P95 <700 ms; kitchen propagation P95 <1 second.
- Exit only when workload and measurements are reproducible; do not infer 20,000-tenant capacity from arithmetic.

## Phase 13 — QA, CI/CD and release readiness

- Map tests to findings and critical workflows.
- Repair CI trigger/scan/drill gaps and invalid Trivy action pin.
- Add unit/API/integration/E2E, tenant/role, financial, concurrency, migration, real-time, accessibility and performance checks.
- Make critical tests fail closed and ensure CI does not silently skip.
- Run dependency audit, secret scan, Docker build, Trivy filesystem/image, migrations, RLS, backup drill and capacity benchmark.
- Document release/rollback/forward-recovery.
- Exit only when all required jobs actually execute and pass.

## Phase 14 — Independent final re-audit

- Re-inventory final branch and review changed files.
- Re-run security, tenant, financial, workflow, real-time, recovery, browser, accessibility and performance tests.
- Recalculate weighted score using the master prompt weights.
- Reassess G01–G12 and all P0–P4 findings.
- Record all unavailable evidence.
- Exit only with evidence-backed score and GO/CONDITIONAL GO/NO-GO/INSUFFICIENT EVIDENCE verdict.

## Execution protocol for every phase

Read the phase and tracker; inspect complete relevant files and callers; write a bounded plan; implement code and regression tests together; run narrow tests then impacted suite, typecheck and build; inspect diff and secrets; update findings, tracker, test evidence and NEXT; commit atomically; push only to the feature branch; verify remote SHA; continue to the next unblocked task. A phase is not complete until implementation, tests, docs and acceptance evidence exist.
