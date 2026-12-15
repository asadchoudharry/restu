# Findings register — verified checkpoint

| ID | Severity | Domain | Status | Evidence | Required remediation |
|---|---|---|---|---|---|
| CI-001 | P1 | Security CI | FAIL | Run #79 job 152583329605: aquasecurity/trivy-action@0.28.0 cannot be resolved | Pin a verified release/immutable SHA and execute the security job |
| CI-002 | P1 | CI contract | FAIL | Run #79 unit job; tests/phase59-ci-backup-drill-observability.test.ts:9-24 | Add feat/** trigger if supported, backup/capacity steps and Trivy fs/image scans; do not weaken the test |
| DB-003 | P1 | Migration compatibility | FAIL | Run #79 job 152583330340; migrations/010 lines 165-188; migrations/015 lines 20-48 | Additive schema expansion/backfill or separate normalized tables; preserve legacy tenant/invoice data |
| AUTH-001 | P1 | Credential durability | OPEN | Current main server/services/tenant-auth-policy.ts:138-187; credentials.set at line 180 | Persist credential state after successful assignment and test after cache clear/process restart |
| SEC-001 | P0 | Portal tenant binding | Baseline defect; current-main source fix present; regression NOT RUN | Baseline src/middleware/auth.ts:345-384; current main src/middleware/auth.ts:393-396 | Add tampering test proving unsigned rektrs_tenant cannot change an owner's signed tenant_slug |
| DB-001 | P1 | Persistence | OPEN | Baseline src/db/repository.ts:484-548 | Quantify full snapshot JSONB write amplification; normalize high-value entities where justified |
| DB-002 | P1 | Concurrency | OPEN | Baseline server/context.ts:25-48; src/db/repository.ts:465-468 and 484-548 | Add DB-backed optimistic concurrency/CAS and multi-connection lost-update tests |
| RT-001 | P1 | Real-time scaling | OPEN | Baseline src/lib/realtime-broker.ts:25-104 | Shared pub/sub or explicitly bounded single-instance deployment; prove tenant-isolated cross-instance delivery |
| RT-002 | P1 | SSE lifecycle | OPEN | Baseline src/lib/realtime-broker.ts:150-164 | Cleanup must delete only the exact registered entry; test old-close-after-reconnect |
| QA-001 | P1 | Forgot password | Baseline FAIL; current status UNVERIFIED | Run #65 tests/phase15-security-and-push.test.ts around line 128: expected 200, got 404 | Targeted rerun on current code and add endpoint-level regression |
| DR-001 | P1 | Disaster recovery | UNVERIFIED / supplied report says unavailable | Supplied Remote CI, Soak and PITR report | Verify actual WAL/archive configuration and perform timestamp-targeted PITR drill |
| CAP-001 | P1 | Capacity | NOT RUN | Supplied report says multi-node/PgBouncer/1,200 RPS soak not run | Execute representative multi-instance load and recovery tests |
| OPS-001 | P2 | Local engineering environment | BLOCKED | Container git clone failed due runtime network restriction | Use remote CI or an approved checkout/runtime; do not claim local commands executed |

Finding status must be updated only when the specific acceptance test or production evidence is executed. A source-level change alone does not make a security or data-integrity finding VERIFIED.

| CI-003 | P1 | CI branch triggering | OPEN | .github/workflows/ci.yml push filter is main/master/feature/**; this branch is agent/restu-enterprise-remediation-20261215 and no branch run exists | Add agent/** to push filters for this workstream or use a feature/** branch; verify an Actions run is actually created |
