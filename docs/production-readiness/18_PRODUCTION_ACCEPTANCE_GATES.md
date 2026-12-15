# Production acceptance gates — current status

The following gates are non-compensating. A high weighted score cannot override a failed or untested mandatory gate.

| Gate | Requirement | Current status | Evidence / missing proof |
|---|---|---|---|
| G01 | Authentication and authorization security | PARTIAL / UNVERIFIED | Baseline portal cookie trust issue identified; current-main signed tenant_slug fix found; tampering regression not run; credential persistence gap open |
| G02 | Tenant and branch isolation | PARTIAL / UNVERIFIED | PostgreSQL RLS passed on baseline run #65; current run #79 migration failed before RLS tests; real-time cross-instance isolation not tested |
| G03 | Durable order and financial persistence | PARTIAL | Snapshot JSONB persistence and current normalized tables exist; CAS, restart and multi-instance durability not certified |
| G04 | Financial transaction correctness | NOT RUN | No full order/payment/refund/journal/report reconciliation executed in this audit |
| G05 | Core restaurant workflow integrity | NOT RUN | No full UI/API/database E2E restaurant journey executed in this audit |
| G06 | Real-time consistency | NOT RUN | Process-local SSE source reviewed; reconnect, replay and cross-instance tests not executed |
| G07 | Restart and interruption recovery | PARTIAL / UNVERIFIED | Supplied disposable pg_dump restore reportedly passed; not independently re-run; PITR unavailable per supplied report |
| G08 | Migration and recovery readiness | FAIL | Current main migration 015 fails on account_email; idempotency/RLS steps skipped |
| G09 | Critical build and test verification | FAIL | Current main unit suite 269/270; build skipped; security job setup fails |
| G10 | Operational POS/KDS usability | NOT RUN | No rendered task-based browser evaluation in this session |
| G11 | Essential accessibility and device support | NOT RUN | No screenshots, WCAG/keyboard run or physical device test |
| G12 | Capacity evidence for declared scale | NOT RUN | Supplied single-node soak only; multi-node/PgBouncer/20,000-tenant capacity not verified |

GO is prohibited while any mandatory gate is FAIL, NOT RUN or materially UNVERIFIED for the declared production scope. Reassess each gate after the relevant phase and retain the evidence link.
