# Phase 06 — Changed & New Files Manifest

**Package:** `zillbill-phase06-integrated-release-20261218.zip`  
**Scope:** Changed and new files for Phase 06 ONLY (repo-relative paths). Existing deployed files (`server.ts`, `src/types/rektrs.ts`, `migrations/001`–`035`) were **not** modified.

---

## File Manifest (9 Files Total)

| Status | Repo-Relative Path | Purpose |
| --- | --- | --- |
| NEW | `server/services/report-centre-aggregators.ts` | Dedicated report-specific aggregators for all 72 remaining reports (`R007`–`R115`), eliminating category fallback across the 116-report catalogue. |
| MODIFIED | `server/services/report-centre-engine.ts` | Replaced `default:` category fallback with `executeDedicatedReportAggregator(...)`. |
| NEW | `server/services/phase01-05-sql-repo.ts` | Tenant-RLS-scoped idempotent SQL write-through repository for all 14 normalized tables in migrations `033`, `034`, and `035`. |
| MODIFIED | `server/services/sql-write-through.ts` | Registered `shift_management_ext`, `printer_core_state`, `print_designer_state`, and `report_centre_state` in `REGISTRY` (fail-open, non-blocking) + test client hook. |
| MODIFIED | `src/lib/hardware-hub.ts` | Added `printDesigner?: string` to `ReceiptBranding` and aligned QR profile field lookup to authoritative `menuUrl`, `wifiQrText`, `paymentQrText`, `googleReviewUrl`. |
| NEW | `tests/phase06-integrated-acceptance.test.ts` | Single-command integrated programme acceptance suite (`6/6` PASS). |
| NEW | `docs/PHASE-06-FIELD-ROLLOUT-CHECKLIST.md` | Field rollout checklist for Saray-e-Nawab (enrollment, COM ports, `JP80M_A6CF`, physical test prints, hard refresh, rollback, sign-off). |
| NEW | `docs/PHASE-06-EVIDENCE-REPORT.md` | Honest verification evidence report (`PASS` / `FAIL` / `NOT RUN`). |
| NEW | `CHANGES-PHASE-06.md` | This file manifest, migration list, and rollback instructions. |

---

## Migration List

- **New migrations in Phase 06:** None.
- **Target forward-only migrations wired by Phase 06 SQL write-through:**
  1. `migrations/033_phase01_shift_reconciliation_and_business_days.sql` (5 tables)
  2. `migrations/034_phase02_03_printer_core_and_windows_agent.sql` (4 tables)
  3. `migrations/035_phase04_05_print_designer_and_report_centre.sql` (5 tables)

---

## Rollback Instructions

1. **Disable SQL write-through without redeploying (instant):** Set any/all of the following to `false` and restart the app process:
   - `RESTU_SHIFT_SQL_WRITE_THROUGH=false`
   - `RESTU_PRINTER_CORE_SQL_WRITE_THROUGH=false`
   - `RESTU_PRINT_DESIGNER_SQL_WRITE_THROUGH=false`
   - `RESTU_REPORT_CENTRE_SQL_WRITE_THROUGH=false`
   JSONB (`tenant_module_states`) remains authoritative so POS operations are unaffected.
2. **Full code rollback to Phase 04+05 live state:**
   - Remove the 6 NEW files listed above and `git checkout` the 3 MODIFIED files (`server/services/report-centre-engine.ts`, `server/services/sql-write-through.ts`, `src/lib/hardware-hub.ts`).
   - Run `npm run build` (Node >= 20.12) and restart the server.
   - Perform a hard refresh (`Ctrl + Shift + R`) on Cashier PC browsers.
   - **Never** drop or truncate tables created by migrations `033`–`035`.
