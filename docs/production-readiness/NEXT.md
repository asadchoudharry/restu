# NEXT — exact continuation queue

## Verified state at report publication

- Repository: asadchoudharry/restu
- Immutable baseline: 9f9cd06d14307fefad3bd3dd95e9f3d9295d22e5
- Current main at recheck: 1fca1babb0f262f0adc9b537f46e8fa00b1050ca
- Feature branch: agent/restu-enterprise-remediation-20261215
- Feature branch starting SHA at recheck: 1fca1babb0f262f0adc9b537f46e8fa00b1050ca
- No remediation source commit existed at recheck.
- Run #79 on current main failed in unit, PostgreSQL migration and security/container setup jobs.
- Read 15_TEST_CI_AND_RELEASE_AUDIT.md, 17_FINDINGS_REGISTER.md, 18_PRODUCTION_ACCEPTANCE_GATES.md, 19_PRODUCTION_10_OF_10_ROADMAP.md, 20_PHASE_TRACKER.md and 24_PHASE_WISE_AGENT_EXECUTION_PROMPT.md before continuing.

## Queue — execute in order, continue without waiting

1. Verify this report commit and remote branch SHA; confirm docs are present and linked.
2. CI trigger gap: ci.yml includes main, master and feature/**, but this branch is agent/**. Add agent/** or use a feature/** branch for subsequent code commits. The Phase 9 test also expects feat/**; reconcile intended naming conventions and verify an Actions run is actually created.
3. Recheck branch/main HEAD and recent commits. Do not assume the recorded base is still current.
4. Phase 1: fix current-main tenant auth credential persistence in server/services/tenant-auth-policy.ts. Persist the changed credentials state after assignment. Add a test that clears cache/reloads durable state and successfully verifies the credential. Run targeted tests.
5. Phase 1: add HTTP negative test for a valid non-master Zill Bill owner cookie combined with a forged unsigned rektrs_tenant cookie. The signed tenant_slug must remain authoritative.
6. Phase 2: repair migration 015 against the actual legacy schema from migration 010. Preserve zb_accounts, zb_tenants and zb_invoices rows; do not drop/recreate. Add upgrade, data-preservation and idempotency tests.
7. Phase 13: repair CI workflow contract: add intended feat/** trigger alongside feature/** if both are supported; add drill:backup and bench:capacity; add Trivy filesystem and image scans; use verified action pin; ensure fail-closed permissions and steps.
8. Run remote CI and inspect all jobs. The expected sequence is unit/build, PostgreSQL migration/idempotency/RLS, npm audit/Gitleaks/Docker/Trivy, backup and capacity evidence. Record all statuses.
9. Continue Phase 2 CAS and multi-instance lost-update prevention; then phases 3–12 in dependency order.
10. Complete Phase 14 independent re-audit only after all prior phases have implementation and test evidence.

## Execution constraints

- Baseline remains read-only.
- Never merge, deploy, force-push or rebase shared history.
- No production data mutation or real payment/fiscal transaction.
- Use synthetic data and disposable DBs.
- If a task is blocked, record exact blocker, evidence and missing tool/input, then proceed to the next unblocked task.
- Never claim persistent background execution when no persistent runtime exists.
