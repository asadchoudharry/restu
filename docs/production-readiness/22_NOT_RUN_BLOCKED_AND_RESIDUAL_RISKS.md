# NOT RUN, BLOCKED and residual risks

| Item | Status | Evidence / reason | Next action |
|---|---|---|---|
| Complete baseline content review | PARTIAL | Baseline Git tree has 523 blobs; selected files reviewed; all remaining source contents not yet dispositioned | Continue file-by-file review and update manifest |
| Local checkout/build/test in this session | BLOCKED | Container git clone from GitHub failed due runtime network access | Use remote CI or an approved repository checkout runtime |
| Feature branch code tests | NOT RUN | Branch still at base SHA at recheck | Run after code commit and push |
| Current main npm test | FAIL | Run #79: 269/270 pass, one Phase 9 workflow contract test failure | Align CI workflow with the gate contract; rerun |
| Current main production build | NOT RUN | Skipped after npm test failure | Run after unit suite passes |
| Current main migration 015 | FAIL | Run #79: account_email missing on existing legacy zb_tenants | Additive migration compatibility and data-preservation test |
| Current main migration idempotency | NOT RUN | Skipped after migration 015 failure | Run migration twice on disposable PostgreSQL |
| Current main PostgreSQL RLS integration | NOT RUN | Skipped after migration 015 failure | Provision non-superuser role and run two-tenant tests |
| Current main dependency audit | NOT RUN | Security job failed at action setup | Fix Trivy reference and rerun |
| Current main Gitleaks | NOT RUN | Security job failed at action setup | Rerun security job |
| Current main Docker build/Trivy image scan | NOT RUN | Security job failed at action setup | Rerun security job after action pin fix |
| Current main Trivy filesystem scan | NOT RUN | Missing workflow step and security job setup failure | Add and execute filesystem scan |
| Local 24 HTTP E2E contention failures | SUPPLIED, NOT INDEPENDENTLY REPRODUCED | Operations note reports 246/270 and 24 boot-contention failures | Re-run with isolated ports and controlled concurrency |
| Server-internal live soak | SUPPLIED, NOT INDEPENDENTLY REPRODUCED | Operations note reports 500/500 HTTP 200, 271 RPS, p50 41ms, p95 129ms | Reproduce with environment and workload disclosed |
| Multi-node/PgBouncer/30-min 1,200 RPS soak | NOT RUN | Supplied note says single-node only | Execute in representative multi-node environment |
| Local capacity benchmark | NOT RUN | Supplied note reports EPERM write failure | Run in approved benchmark runtime |
| PostgreSQL PITR | UNAVAILABLE per supplied report; not queried live here | archive_mode=off reported | Enable approved WAL archiving/managed PITR and run timestamp restore |
| pg_dump restore | SUPPLIED PASS, NOT INDEPENDENTLY RE-RUN | Supplied note reports 63 tables restored, zero errors | Collect sanitized command/log/checksum and repeat in disposable DB |
| Merchant credential live proof | NOT RUN | Supplied note lists owner step outstanding | Test in approved isolated tenant |
| Staff PIN / owner browser and voice checks | NOT RUN | Supplied note lists owner steps outstanding | Execute with synthetic tenant/users |
| Browser screenshots / accessibility | NOT RUN | No browser runtime evidence used | Run Playwright/browser and accessibility checks |
| Physical hardware | NOT RUN | No printers, drawers, scanners or terminals attached | Test supported hardware and record model/protocol |
| Representative user study | NOT RUN | No restaurant-user study evidence | Conduct task-based evaluation before claiming usability validation |
| Independent final audit | NOT RUN | Remediation incomplete | Execute Phase 14 after all preceding phases |

Do not upgrade a supplied or assumed result to independently verified PASS without obtaining the underlying reproducible evidence.
