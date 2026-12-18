# CHANGES — Phase 00 (Baseline & Source Contracts) + Phase 01 (Shift Management Completion)

Baseline ZIP SHA-256: `0a8590dbb386fed71817f0e7c2e66ecaee194652a3d2c12c7b7ffcb38cfd9f90`
Baseline Deployed SHA: `60059b10cb9b8dc4343f1ab47603d7c4e957c200`

## Changed & New Files (13 files)
- `migrations/033_phase01_shift_reconciliation_and_business_days.sql` (NEW)
- `server/services/financial-field-contract.ts` (NEW)
- `server/services/shift-management-engine.ts` (NEW)
- `src/types/rektrs.ts` (MODIFIED)
- `server.ts` (MODIFIED)
- `src/utils/offlineShiftQueue.ts` (NEW)
- `src/components/ShiftReconciliationAndDayPanel.tsx` (NEW)
- `src/components/TillWorkspace.tsx` (MODIFIED)
- `src/components/DailyZReportModal.tsx` (MODIFIED)
- `tests/phase00-baseline-field-contracts.test.ts` (NEW)
- `tests/phase01-shift-management-complete.test.ts` (NEW)
- `docs/PHASE-00-01-EVIDENCE-REPORT.md` (NEW)
- `CHANGES-PHASE-00-01.md` (NEW)

## Verification Summary
- `npx tsc --noEmit`: **PASS** (0 errors)
- `tests/phase00-baseline-field-contracts.test.ts`: **PASS (7/7)**
- `tests/phase01-shift-management-complete.test.ts`: **PASS (7/7)**
- Hard-lock & Shift Phase 1+2 regressions: **PASS** (all existing shift, handover, USB-only Z/bill, Bluetooth JP80M_A6CF KOT, no-tax, report-centre, and no-phase-labels tests green; 3 unrelated pre-existing baseline failures documented honestly in `docs/PHASE-00-01-EVIDENCE-REPORT.md`)
- `npm run build` (`vite build`): **NOT RUN** (sandbox Node v18.20.4 vs Vite 8 Node >=20.12 requirement; run on staging Node 22/24)
- PostgreSQL 16.15 migration dry-run / `test:pg` / Browser E2E / Hardware printer tests: **NOT RUN** (not available in sandbox; run on staging)
