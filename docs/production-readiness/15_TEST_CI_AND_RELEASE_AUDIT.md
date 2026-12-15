# RESTU complete testing, CI, soak and recovery report

**Report date:** 2026-12-15  
**Repository:** asadchoudharry/restu  
**Immutable baseline:** 9f9cd06d14307fefad3bd3dd95e9f3d9295d22e5  
**Current main / feature branch starting SHA:** 1fca1babb0f262f0adc9b537f46e8fa00b1050ca  
**Feature branch:** agent/restu-enterprise-remediation-20261215  
**Overall result:** FAIL / INSUFFICIENT EVIDENCE — not production-certified 10/10

## 1. Scope and evidence rules

This report separates:
- Remote GitHub Actions execution logs inspected directly.
- Source-level inspection at exact commit SHAs.
- Results described in the supplied Remote CI, Soak and PITR report.
- Checks not executed in this environment.

PASS means the exact check ran and met its acceptance criterion. A skipped CI step is NOT RUN, not PASS. A source declaration is not runtime proof. A backup-envelope test is not a PostgreSQL PITR drill. A single-node benchmark is not multi-node capacity certification.

## 2. Repository and branch state

| Item | Verified value |
|---|---|
| Baseline commit | 9f9cd06d14307fefad3bd3dd95e9f3d9295d22e5 |
| Baseline parent | d5cecdada1b6f8cffb57c843e3479ef258f98433 |
| Baseline tree | fb1d6c1d7089d04acbedd85b2206bead55631470 |
| Baseline tracked blobs | 523 |
| Current main | 1fca1babb0f262f0adc9b537f46e8fa00b1050ca |
| Current main tree | 223cdbdaabc31b7fbb8ade35ba172342e4290987 |
| Current main tracked blobs | 558 |
| Current main relative to baseline | 14 commits ahead, 0 behind |
| Feature branch | agent/restu-enterprise-remediation-20261215 |
| Feature branch HEAD at recheck | 1fca1babb0f262f0adc9b537f46e8fa00b1050ca |
| Branch-specific Actions runs | None returned |
| docs/production-readiness before this report commit | Absent |

The previous attempted report publication did not create a commit. The branch still pointed at the original base SHA when this report was prepared. The new documentation commit must be verified separately after publication.

## 3. Latest remote CI — run #79

Run: https://github.com/asadchoudharry/restu/actions/runs/49556205915  
Commit: 1fca1babb0f262f0adc9b537f46e8fa00b1050ca  
Created: 2026-12-15 13:54:09 UTC  
Overall conclusion: FAILURE — all three jobs failed.

### 3.1 Typecheck, Unit, Security & Build

Job ID: 152583330250

| Step | Result | Evidence |
|---|---|---|
| Checkout | PASS | Completed |
| Operational JSON guard | PASS | Completed |
| Node.js 22 setup | PASS | Completed |
| npm ci | PASS | Completed |
| npm run lint | PASS | Completed |
| npm test | FAIL | 270 tests, 10 suites, 269 pass, 1 fail |
| npm run build | NOT RUN | Skipped after npm test failure |

Exact failing test:
- Test: Phase 9 Gate: CI workflow fails closed on lint, test, backup drill, capacity proof, npm audit, Gitleaks, and Trivy fs + image scans.
- Test file: tests/phase59-ci-backup-drill-observability.test.ts
- Test location: line 9.
- Assertion failure: expected workflow text to match the literal pattern for the feat/** branch.
- Current workflow contains feature/**, not feat/**.
- The same test also requires npm run drill:backup, npm run bench:capacity, Trivy scan-type fs, and Trivy scan-type image declarations. Those workflow steps/declarations are absent.
- Exit code: 1.

This is a real CI contract failure. Do not weaken or delete the test to manufacture a pass. Decide whether both branch naming conventions are supported and make the workflow satisfy the repository's intended gate. Add the missing backup/capacity and filesystem/image scanning steps with fail-closed semantics.

### 3.2 PostgreSQL 16 Migrations & Multi-Tenant RLS Verification

Job ID: 152583330340

| Step | Result | Evidence |
|---|---|---|
| PostgreSQL service initialization | PASS | Service started and became ready |
| Checkout | PASS | Completed |
| Node.js 22 setup | PASS | Completed |
| npm ci | PASS | Completed |
| npm run migrate:dry-run | PASS | Completed |
| Apply transactional SQL migrations | FAIL | Migration 015 rolled back |
| Second migration run / idempotency | NOT RUN | Skipped |
| Provision least-privilege NOBYPASSRLS role | NOT RUN | Skipped |
| npm run test:pg | NOT RUN | Skipped |

Exact failure from the job log:
- Migration: 015_zillbill_normalized_control_plane.sql.
- Error: column account_email does not exist.
- Migrations 001–014 were applied before migration 015 failed and rolled back.
- PostgreSQL log confirms the same missing-column error.

Root cause from source inspection:
- migrations/010_production_rls_durable_state.sql already creates zb_tenants with the legacy shape including id, account_id, slug, status, branch_name, tables_count, menu_items, staff_pin_hash and created_at.
- Migration 010 also creates zb_invoices with account_id and other legacy columns.
- migrations/015_zillbill_normalized_control_plane.sql uses CREATE TABLE IF NOT EXISTS for zb_tenants with a different normalized shape including tenant_id and account_email, then creates an index on account_email.
- Because the legacy table already exists, CREATE TABLE IF NOT EXISTS does not alter it. The subsequent index fails.
- Migration 015 also expects a zb_invoices table keyed to tenant_slug, while migration 010 already created a different zb_invoices shape keyed to account_id. This compatibility issue must be handled after fixing the first failure.

Required safe correction:
1. Preserve all legacy rows and constraints.
2. Decide whether to expand/backfill the existing tables additively or introduce separately named normalized tables. Do not silently reuse the same table name for incompatible schemas.
3. Backfill deterministically from existing accounts/tenants/invoices.
4. Make nullability, uniqueness, foreign keys and indexes safe for existing data.
5. Test on a fresh PostgreSQL 16 database and on a database that has completed migrations 001–014.
6. Run migration 015 twice and verify idempotency.
7. Run the least-privilege role and two-tenant RLS integration tests.
8. Assert legacy rows and financial amounts remain unchanged.

### 3.3 Dependency Audit, Secret Scan & Hardened Container Scan

Job ID: 152583329605

<badge>FAIL — setup only</badge>

The job fails before checkout/install/scanning:
- Exact log: Unable to resolve action aquasecurity/trivy-action@0.28.0, unable to find version 0.28.0.
- npm audit: NOT RUN.
- Gitleaks: NOT RUN.
- Docker image build: NOT RUN.
- Trivy filesystem scan: NOT RUN.
- Trivy image scan: NOT RUN.

A GitHub API lookup verified that aquasecurity/trivy-action tag v0.36.0 exists. Use a currently verified release or immutable commit pin after checking its action metadata. Do not claim that a security scan passed until the workflow actually executes it.

## 4. Baseline remote CI — run #65

Run: https://github.com/asadchoudharry/restu/actions/runs/49516486240  
Commit: 9f9cd06d14307fefad3bd3dd95e9f3d9295d22e5  
Overall conclusion: FAILURE.

### 4.1 Typecheck, Unit, Security & Build

| Step | Result |
|---|---|
| Checkout / Node / npm ci | PASS |
| npm run lint | PASS |
| npm test | FAIL — 229 pass, 1 fail |
| npm run build | NOT RUN — skipped |

The failing test was Phase 15 Forgot Password: OTP request/reset integration. The request expected HTTP 200 but received HTTP 404. Test location was tests/phase15-security-and-push.test.ts around line 128.

### 4.2 PostgreSQL job

| Step | Result |
|---|---|
| PostgreSQL service | PASS |
| npm ci | PASS |
| migrate:dry-run | PASS |
| migrate | PASS |
| second migration run / idempotency | PASS |
| least-privilege NOBYPASSRLS role provisioning | PASS |
| two-tenant PostgreSQL RLS and transaction tests | PASS |

The baseline PostgreSQL job completed successfully, unlike current main run #79. The later migration 015 regression must not be back-projected onto the baseline.

### 4.3 Security job

FAIL at setup for the same invalid aquasecurity/trivy-action@0.28.0 reference. The security scans did not execute.

## 5. Consecutive workflow trend

GitHub Actions runs #65 through #79 are all recorded as failed. The latest 15 returned runs were checked. This is a release-process trend, not proof that every run failed for the same root cause. The first and latest runs were inspected at job/log level.

## 6. Supplied local-test evidence — not independently reproduced here

The supplied Remote CI, Soak and PITR report states:
- Local npm test: 246/270 pass and 24 failures.
- Those 24 failures were attributed to concurrent Live HTTP E2E server boot contention/parallel port use.
- A single Phase 46 test execution reportedly passed 2/2.

These are supplied report claims, not results from this session. They differ from remote run #79, which directly reported 269/270 pass with one Phase 9 workflow-contract failure. Do not merge these results into one count. Re-run locally with isolated ports and controlled test concurrency to determine whether the 24 failures are reproducible and whether tests are safe to parallelize.

## 7. Backup and recovery evidence

### 7.1 HMAC tenant backup envelope

Remote run #79's unit suite executed the HMAC-signed tenant backup/restore test successfully:
- HMAC envelope signed.
- Staff PIN and pinHash fields stripped.
- Owning-tenant verification passed.
- Cross-tenant restore blocked.
- Payload tampering blocked.
- Forged HMAC blocked.
- Financial round-trip integrity passed.

Result: PASS within the unit suite (7 integrity assertions). This is not a PostgreSQL physical backup or PITR test.

### 7.2 Supplied PostgreSQL backup restore drill

The supplied operations report states:
- Daily encrypted pg_dump at 02:30 UTC.
- Offsite copy on micro-2.
- 14-day retention.
- Latest backup dated 2026-12-15 05:13 UTC reportedly passed checksum validation.
- Restore to a disposable database reportedly recovered 63 tables with zero errors.
- Disposable drill database was dropped after verification.
- The reported backup RPO can be up to 24 hours.

Status: SUPPLIED PASS, NOT INDEPENDENTLY RE-RUN in this session. Obtain the actual command, checksum output, restore logs and sanitized table/row verification before treating it as independently certified.

### 7.3 PITR

The supplied report states wal_level=replica and archive_mode=off. On that evidence, PostgreSQL PITR is unavailable. Status: FAIL / UNAVAILABLE according to supplied operational evidence; live configuration was not queried by this session.

A pg_dump restore is not PITR. The HMAC tenant-envelope drill is not PITR. Define a required RPO/RTO, configure WAL archiving or an approved managed PITR facility, and execute a timestamp-targeted restore against a disposable recovery target.

## 8. Supplied live soak and capacity evidence

The supplied operations report states:
- Server-internal probe: 500/500 HTTP 200.
- Throughput: 271 RPS.
- p50: 41 ms.
- p95: 129 ms.
- External VM proxy route: 32 disconnects out of 200, median 3.5 seconds; the report attributes these to the egress proxy rather than the application.
- Multi-node/PgBouncer 30-minute 1,200 RPS soak: NOT RUN.
- Local capacity benchmark: stopped on EPERM write error; NOT RUN.

These are not re-measured by this audit. The single-node probe does not establish multi-node correctness or 20,000-restaurant capacity.

## 9. Command-level test matrix

| Command / check | Latest evidence | Status |
|---|---|---|
| npm ci | Run #79 quality and PostgreSQL jobs | PASS |
| npm run lint | Run #79 quality job | PASS |
| npm test | Run #79: 269/270, one Phase 9 gate failure | FAIL |
| npm run build | Skipped after unit failure | NOT RUN |
| npm run migrate:dry-run | Run #79 PostgreSQL job | PASS |
| npm run migrate | Run #79: migration 015 failed | FAIL |
| Second npm run migrate | Skipped | NOT RUN |
| RLS role provisioning | Skipped after migration failure | NOT RUN |
| npm run test:pg | Skipped after migration failure | NOT RUN |
| HMAC tenant backup drill | Invoked by a passing unit test | PASS — 7/7 checks |
| Standalone npm run drill:backup workflow step | No dedicated workflow step in current ci.yml | NOT RUN |
| npm run bench:capacity | No workflow execution evidence | NOT RUN |
| npm audit --omit=dev --audit-level=high | Security job failed at setup | NOT RUN |
| Gitleaks | Security job failed at setup | NOT RUN |
| Docker build | Security job failed at setup | NOT RUN |
| Trivy filesystem/image scan | Security job failed at setup | NOT RUN |
| Browser/Playwright E2E on this branch | Not executed | NOT RUN |
| Accessibility audit/screenshots | Not executed | NOT RUN |
| Physical hardware test | No hardware attached | NOT RUN |
| Multi-node/PgBouncer soak | Supplied note says not executed | NOT RUN |
| PostgreSQL PITR restore | Supplied note says archive_mode=off | NOT AVAILABLE / NOT RUN |

## 10. Feature-branch verification

At the recheck:
- Feature branch existed.
- Its remote HEAD was still 1fca1babb0f262f0adc9b537f46e8fa00b1050ca.
- main had the same HEAD.
- No branch-specific Actions runs were returned.
- docs/production-readiness did not exist in the branch before this report set.
- No source remediation had been committed to the feature branch.

The report publication commit must be treated separately from product-code remediation. A successful documentation commit does not mean tests passed or phases were implemented.

## 11. Supplied scorecard — not independently recalculated

The supplied operations report gives:
- Production readiness: 7/10.
- Security: 8/10.
- Scalability: 7/10.
- Database: 8/10.
- Expandability: 9/10.
- Feature completeness: 8.5/10.
- Overall estimate: approximately 7.9/10.

This is the supplied report's assessment, not a score independently derived from the complete weighted scoring rubric. The independent score remains UNSCORED until all required dimensions and release gates have evidence.

## 12. Immediate test-fix order

1. Repair migration 015 compatibility and preserve legacy zb_accounts, zb_tenants, zb_invoices and related data.
2. Align CI with the Phase 9 test contract; keep tests fail-closed.
3. Replace the invalid Trivy action reference with a verified release/immutable pin.
4. Add explicit backup drill and bounded capacity benchmark steps.
5. Run current main's entire remote workflow and inspect every job.
6. Run npm test with isolated HTTP test servers/ports and establish whether the supplied parallel-boot failures reproduce.
7. Run build, migration idempotency, RLS role provisioning and PostgreSQL integration tests.
8. Run npm audit, Gitleaks, Docker build, Trivy filesystem and image scans.
9. Add a true PITR configuration and disposable restore drill.
10. Run browser, accessibility, physical-device and multi-node tests when their required environments are available.

## 13. Final test verdict

The current main branch is NOT READY for a 10/10 certification:
- Unit suite FAIL.
- PostgreSQL migration FAIL.
- Security/container job FAIL at setup.
- Production build NOT RUN.
- Later migration/RLS tests NOT RUN.
- PITR unavailable according to supplied operational evidence.
- Multi-node capacity NOT RUN.
- Browser, accessibility, hardware and merchant credential checks NOT RUN.

Do not merge or deploy. Preserve all failures in the report history and update statuses only after fresh evidence.
