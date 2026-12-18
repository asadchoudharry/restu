# Phase 06 — Integrated Release Evidence Report

**Date:** 2026-12-18  
**Programme:** Restu / Zill Bill (`sarayenawab.zillbill.com`) — Phase 06 Integrated Release  
**Baseline:** Live deployed repo + Phases 00–05 (no edits to `server.ts`, `src/types/rektrs.ts`, or migrations `001`–`035`)

---

## 1. What Was Delivered in Phase 06

1. **Report Centre — Zero Category Fallback (All 116 Reports Dedicated):**
   - Created `server/services/report-centre-aggregators.ts` with dedicated report-specific computation for all 72 previously fallback reports (`R007`, `R019`–`R023`, `R027`, `R029`–`R038`, `R041`–`R042`, `R044`–`R047`, `R049`–`R054`, `R056`–`R057`, `R059`–`R067`, `R079`–`R080`, `R082`–`R083`, `R086`–`R106`, `R108`–`R113`, `R115`).
   - Updated `server/services/report-centre-engine.ts` to dispatch directly to `executeDedicatedReportAggregator(...)` with zero category-fallback path remaining.
   - Verified across all 116 reports: `112` LIVE dedicated computations + `4` honest `BLOCKED_MISSING_SOURCE` reports (`R018`, `R073`, `R074`, `R114`). Every report includes definition note, formula, source, drill-down, CSV/Excel/PDF/Thermal export, zero silent-zero substitution, and strict Owner/HR-only RBAC on salary reports (`R068`–`R072`, `R110`).
2. **SQL Write-Through Wiring for Migrations 033–035 (14 Normalized Tables):**
   - Created `server/services/phase01-05-sql-repo.ts` implementing idempotent, tenant-RLS-scoped (`SELECT set_config('app.current_tenant_id', $1, true)`) dual-write persistence for all 14 tables across migrations `033` (5 tables), `034` (4 tables), and `035` (5 tables).
   - Registered `shift_management_ext`, `printer_core_state`, `print_designer_state`, and `report_centre_state` in `server/services/sql-write-through.ts` (`REGISTRY`), preserving all existing modules and adding `setSqlWriteThroughClientForTest(...)` for staging-parity testing.
   - Proven non-blocking: simulated PostgreSQL `ECONNREFUSED` is caught, logged, and never throws or blocks POS runtime writes.
3. **Print Designer Thermal Binding & Authoritative Profile QR Fields:**
   - Updated `src/lib/hardware-hub.ts` (`ReceiptBranding`) to include `printDesigner?: string` and read the authoritative profile QR fields `menuUrl`, `wifiQrText`, `paymentQrText`, `googleReviewUrl` (retaining legacy fallback) so Preview === Thermal ESC/POS === WhatsApp bill stay 100% aligned.
4. **Integrated Programme Acceptance Suite (`tests/phase06-integrated-acceptance.test.ts`):**
   - Single-command acceptance test suite covering: Shift money-math (`990` payable / `330` expected drawer / `330` blind count / `0` variance / X-read / Foodpanda reconciliation), printer routing hard locks (`USB_COM`, `BLUETOOTH_JP80M_A6CF`, `JP80M_02DC` KOT rejection, single-print idempotency), Print Designer Preview === Thermal === WhatsApp parity & tax-zero lock, all 116 Report Centre reports + salary RBAC + missing-field rejection, 14-table SQL write-through + non-blocking failure tolerance, and clean tenant provisioning + session `branchId` isolation.
5. **Field Rollout Checklist (`docs/PHASE-06-FIELD-ROLLOUT-CHECKLIST.md`):**
   - End-to-end rollout runbook covering pre-flight backup/restore, migrations `033`–`035`, Windows Print Agent code-signing & enrollment, COM port & `JP80M_A6CF` binding, physical test prints, browser hard refresh, rollback, and owner sign-off.

---

## 2. Honest Verification Matrix (Observed Results Only)

Every command below was executed directly in `/working_dir/c_ff25ff62e0cafc3b/work/repo` (Node `v18.20.4`).

| Gate / Check | Command Executed | Status | Observed Result |
| --- | --- | --- | --- |
| TypeScript Compile (`tsc`) | `npx tsc --noEmit` | **PASS** | Exit code `0`, `0` errors across entire repo |
| Phase 06 Integrated Acceptance Suite (in this ZIP) | `npx tsx --test tests/phase06-integrated-acceptance.test.ts` | **PASS** | `6/6` tests passed (`0` failed, `0` skipped) |
| Full Programme Regression Suite (Phases 00–06 + legacy print/report/Z tests in repo) | `npx tsx --test tests/phase00-baseline-field-contracts.test.ts tests/phase01-shift-management-complete.test.ts tests/phase02-printer-core.test.ts tests/phase03-windows-print-agent.test.ts tests/phase04-print-designer.test.ts tests/phase05-report-centre.test.ts tests/phase06-integrated-acceptance.test.ts tests/report-centre-print-designer-20261218.test.ts tests/z-report-usb-only-20261218.test.ts` | **PASS** | `52/52` tests passed (`0` failed, `0` skipped) |
| Vite Production Frontend Build | `npm run build` | **NOT RUN** | Sandbox runs Node `v18.20.4`; Vite 8 requires Node `>= 20.12`. Must run in CI/staging with Node 20+. |
| Live PostgreSQL Migration Dry-Run (`033`–`035`) | `psql` / migration runner | **NOT RUN** | No PostgreSQL daemon in sandbox. SQL write-through verified against transactional mock PG client capturing all 14 tables & `set_config` RLS calls. |
| Physical Counter USB/COM & Bluetooth `JP80M_A6CF` Hardware Prints | Counter Cashier PC | **NOT RUN** | No physical thermal printers or Windows Smart App Control host in sandbox. Covered in `docs/PHASE-06-FIELD-ROLLOUT-CHECKLIST.md`. |

---

## 3. Hard-Lock Compliance Audit

| Hard Lock | Verified In | Status |
| --- | --- | --- |
| Bill / Pre-Bill / Z / Document strictly `USB_COM` (never Bluetooth) | `tests/phase06-integrated-acceptance.test.ts` (Test 2), `tests/z-report-usb-only-20261218.test.ts` | **PASS** |
| KOT strictly `BLUETOOTH_JP80M_A6CF`; `JP80M_02DC` explicitly rejected as KOT | `tests/phase06-integrated-acceptance.test.ts` (Test 2), `tests/phase02-printer-core.test.ts` | **PASS** |
| Zero printer-routing dropdowns in UI | `tests/phase02-printer-core.test.ts` | **PASS** |
| Tax-zero lock (unconfigured tax = `0`, no tax label, no fiscal QR) | `tests/phase06-integrated-acceptance.test.ts` (Tests 1 & 3), `tests/phase04-print-designer.test.ts` | **PASS** |
| Service charge 10% dine-in server-applied | `tests/phase06-integrated-acceptance.test.ts` (Test 1) | **PASS** |
| Opening float `0` by default | `tests/phase06-integrated-acceptance.test.ts` (Test 1) | **PASS** |
| Never silent zero for missing financial fields | `tests/phase06-integrated-acceptance.test.ts` (Test 4), `tests/phase05-report-centre.test.ts` | **PASS** |
| Salary/payroll reports (`R068`–`R072`, `R110`) Owner/HR only | `tests/phase06-integrated-acceptance.test.ts` (Test 4), `tests/phase05-report-centre.test.ts` | **PASS** |
| Clean tenant provisioning & session `branchId` isolation | `tests/phase06-integrated-acceptance.test.ts` (Test 6) | **PASS** |
| `server.ts` (Phase 03 agent allowlist) & `src/types/rektrs.ts` untouched | `git status --porcelain` | **PASS** |

---

## 4. Migrations & Rollback Summary

- **New Migrations Added in Phase 06:** None (`0`). Phase 06 wires runtime SQL write-through into the already-delivered forward-only migrations `033`, `034`, and `035`.
- **Feature-Flag Rollback:** Set `RESTU_SHIFT_SQL_WRITE_THROUGH=false`, `RESTU_PRINTER_CORE_SQL_WRITE_THROUGH=false`, `RESTU_PRINT_DESIGNER_SQL_WRITE_THROUGH=false`, or `RESTU_REPORT_CENTRE_SQL_WRITE_THROUGH=false` to instantly disable SQL dual-write per module with zero impact on JSONB runtime state.
- **Full Code Rollback:** Revert the Phase 06 files listed in `CHANGES-PHASE-06.md`, rebuild on Node 20+, restart the server, and hard-refresh Cashier PC browsers. Never drop tables from migrations `033`–`035`.
