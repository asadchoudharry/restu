# Audit scope and evidence protocol

- Repository: https://github.com/asadchoudharry/restu
- Immutable baseline: 9f9cd06d14307fefad3bd3dd95e9f3d9295d22e5
- Baseline parent: d5cecdada1b6f8cffb57c843e3479ef258f98433
- Baseline tree: fb1d6c1d7089d04acbedd85b2206bead55631470
- Baseline tracked blobs: 523
- Current main at recheck: 1fca1babb0f262f0adc9b537f46e8fa00b1050ca
- Feature branch: agent/restu-enterprise-remediation-20261215
- First report commit: 46aeb708505cc2954cabb64f804d6e8d4fec634d

## Baseline protection

The baseline was inspected by immutable GitHub commit/tree/file references. No baseline source, migration, test or documentation changes were made. Current main is 14 commits ahead of the baseline; implementation and documentation are delivered on a separate branch.

## Evidence sources

- Exact GitHub commit metadata and recursive tree.
- Source files fetched at baseline or current-main SHA.
- GitHub Actions run #65 at the baseline SHA.
- GitHub Actions run #79 at current main, including all three job logs.
- Supplied RESTU_MASTER_AGENT_PROMPT_V3.md and RESTU_PRODUCTION_10_OF_10_PHASE_ROADMAP.md.
- Supplied Restu — Remote CI, Soak aur PITR.md, labelled as supplied operational evidence unless independently reproduced.

## Environment limitations

- GitHub read/write access was available for branch and documentation commits.
- Container git clone from GitHub failed because the container runtime could not reach GitHub. No local repository checkout was established.
- Local npm, TypeScript, browser, Playwright, Docker and PostgreSQL commands were not executed in this session.
- Remote GitHub Actions logs provide the executed test/build/migration evidence in 15_TEST_CI_AND_RELEASE_AUDIT.md.
- No production database, credentials, live customer data, real payments or external provider credentials were accessed.
- No merge or deployment was performed.

## Status vocabulary

PASS = executed and satisfied. FAIL = executed and failed. NOT RUN = not executed. BLOCKED = prevented by a named limitation. PARTIAL = some criteria met. UNVERIFIED = evidence insufficient. NOT APPLICABLE = justified exclusion.

## Coverage

The full baseline path/blob inventory is in 02_REPOSITORY_COVERAGE.md. Eight high-risk files were read in full; five large/high-risk files received targeted review. The rest have explicit inventory dispositions and remain queued for content review. This is not a complete line-by-line source audit.

## Report set

The published checkpoint contains the executive summary, complete remote testing report, findings register, G01–G12 gate matrix, phase roadmap, phase tracker, residual-risk register, phase-wise agent prompt and NEXT queue. The remaining domain audit reports and individual PHASE-XX reports are still outstanding and must be created as workstreams are executed.
