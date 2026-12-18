# Phase 00 & Phase 01 — Evidence Report, Source Contracts, Migration Manifest & Rollback Guide

- **Baseline Archive**: `restu-current-deployed-code-gemini-2026-12-18.zip`
- **Baseline SHA-256**: `0a8590dbb386fed71817f0e7c2e66ecaee194652a3d2c12c7b7ffcb38cfd9f90`
- **Deployed Git SHA (`.deployed-sha`)**: `60059b10cb9b8dc4343f1ab47603d7c4e957c200`
- **Target System**: Restu / Zill Bill (React 19 + TypeScript + Vite 8 frontend, Node/Express/TypeScript backend, PostgreSQL 16.15 with `FORCE RLS` + JSONB durable snapshots)
- **Delivery Scope**: Phase 00 (Production Baseline, Source Contracts & Zero-Silent-Zero Financial Field Validators) + Remaining Phase 01 Shift Management (reconciled against live Shift Phase 1+2 basics without duplication or reversion)
- **Production Deployment**: **NOT PERFORMED** (code delivery only; owner/staging review required before any release)

---

## 1. Phase 00 — Production Baseline & Source Field Contracts

### 1.1 Architecture & Hard-Lock Verification
- **Money Representation**: Integer minor units (`paisa`, 1 PKR = 100 paisa; 3-decimal currencies KWD/BHD supported in `src/utils/money.ts`). Zero floating-point money arithmetic introduced.
- **Session & Branch Resolution**: Preserved `branchId` and `branchSessionVersion` in `server.ts` across login, refresh, and branch switch; all new shift/business-day/offline-sync endpoints enforce authenticated session `branchId` server-side.
- **Hard Locks Preserved (Verified)**:
  - Bill / Pre-Bill / Z-Report / documents route **only** to attached USB/COM printer; KOT routes **only** to Bluetooth kitchen printer `JP80M_A6CF`; never cross-fallback; `JP80M_02DC` never used for KOT; no printer-routing dropdowns added.
  - Tax is `0` with no tax label, no fiscal QR, and no PRA badge whenever fiscal tax plugin is unconfigured (`isTenantTaxConfigured`).
  - Dine-in 10% service charge applied server-side (`src/utils/service-charge.ts`).
  - Till opening float defaults to `0`; cash handover remains dropdown-only (`OWNER` from HR / registered `BANK` / registered `SAFE` / `COUNTER`) with per-entity ledger sub-accounts (`ensureHandoverLedgerAccount`).
  - Clean tenant provisioning untouched (no demo/seeded orders, stock, menu, or default PIN).
  - Existing migrations `001` through `032` are 100% byte-identical.

### 1.2 Financial Field Hazard Register Mapping (All 13 Families)
Implemented and tested in `server/services/financial-field-contract.ts` (`FINANCIAL_FIELD_SOURCE_CONTRACTS`) and `tests/phase00-baseline-field-contracts.test.ts`:

1. **Order Identity & Scope**: `src/types/rektrs.ts` (`Order`) -> `pos_orders.{id,tenant_id,branch_id,order_number,channel,status,created_at}`
2. **Order Line Amounts**: `src/types/rektrs.ts` (`OrderItem`, `CartLineModifier`) -> `pos_order_items.{qty,unit_price_paisa,line_total_paisa,modifiers_json}` (`qty` widened to `NUMERIC(12,3)` in migration `032`)
3. **Order Totals, Service Charge & Tax**: `server.ts`, `src/utils/service-charge.ts`, `src/utils/money.ts` -> `pos_orders.{subtotal_paisa,discount_paisa,service_charge_paisa,tax_paisa,total_paisa}`
4. **Tenders & Change**: `src/types/rektrs.ts` (`TenderLine`, `Order.changeDuePaisa`) -> `pos_payments.{id,order_id,method,amount_paisa,status}`; applied cash = `max(0, cashReceived - changeDuePaisa)`; `FAILED`/`PENDING`/`VOIDED` excluded
5. **Refunds & Voids**: `server.ts` (`/api/v1/orders/:id/refund`, `/void`) -> `Order.{status,refundedTotalPaisa,refundMethod,refundedLineQuantities,voidReasonCode}`
6. **Shift Cash Movements**: `src/types/rektrs.ts` (`ShiftState`, `CashEvent`, `ZReportSnapshot`) + migration `033`
7. **Aggregator Settlement**: `src/types/rektrs.ts` (`AggregatorPayoutLine`, `AggregatorPayoutBatch`) -> `aggregator_payout_batches`, `shift_reconciliation_records`
8. **Inventory & Recipe Valuation**: `src/lib/recipe-costing.ts`, `src/types/rektrs.ts` (`Ingredient`, `StockLog`) -> missing `avgCostPaisa` returns `MISSING_COST_BASIS` (never `0`)
9. **Procurement & AP**: `server/services/procurement-ap-engine.ts` -> separates open PO commitment from posted AP liability (`postedInvoicePaisa - paidPaisa`)
10. **HR & Payroll**: `src/types/rektrs.ts` (`StaffMember`), `server/services/hr-payroll-engine.ts` -> restricted to `OWNER`/`ACCOUNTANT`/`PLATFORM_ADMIN`/`HR`; stripped from cashier/operational payloads (`sanitizeStaffForRole`)
11. **General Ledger Journals**: `server/services/accounting-gl-engine.ts` -> only `POSTED` entries counted; `Sum(debitPaisa) === Sum(creditPaisa)` enforced per currency
12. **Customer Loyalty & Coupons**: `server/services/loyalty-and-ordering.ts`, `server/services/coupon-service.ts` -> loyalty points tracked as integer units (never currency)
13. **Printer Jobs & Acknowledgements**: `src/types/rektrs.ts` (`PrintSpoolJob`, `KotPrintJob`), `src/lib/hardware-hub.ts` -> missing/unknown status returns `PRINT_ACK_UNKNOWN`, never inferred success

### 1.3 Live 28-Report Baseline Inventory (`src/components/UniversalReportCentre.tsx`)
All 28 live report IDs verified intact:
`sales-summary`, `channel`, `pmix`, `category`, `hourly`, `table-sales`, `discounts`, `open-orders`, `payments`, `zreports`, `khata`, `kot-station`, `tables`, `reservations`, `stock-valuation`, `negative-stock`, `consumption`, `food-cost`, `menu-margin`, `suppliers`, `purchases`, `staff`, `journals`, `coa`, `customers`, `feedback`, `audit`, `fiscal`.

---

## 2. Phase 01 — Reconciliation Against Live Shift Phase 1+2 & Completed Work

### 2.1 Preserved Live Shift Phase 1+2 Basics (Not Duplicated or Reverted)
- Zero opening float default + opening denomination count (`POST /api/v1/shifts/open`)
- Drawer assignment (`Counter Drawer` / `Bar Drawer` / `Takeaway Drawer`)
- Count-in & count-out sign-off
- Open-order gate (`openOrdersPreCloseCheck` blocking `HELD`/`FIRED` orders with manager override & reason)
- Mid-shift safe drops (`SAFE_DROP`, `safeDropMidShiftPaisa`) & Paid-in/out with structured reason codes
- No-sale drawer kick & `noSaleCount` on Z
- Blind count closing UI & dropdown-only cash handover with per-entity ledger sub-accounts
- Manager-PIN mid-shift X-report (`POST /api/v1/shifts/x-report`)

### 2.2 Newly Completed Phase 01 Capabilities (End-to-End Wired)
- **Exact Money-Math Engine (`server/services/shift-management-engine.ts`)**: Fixed `computeShiftCashSummary()` to deduct `cashRefundsPaisa`, separate `safeDropPaisa` from `payOutPaisa`, expose `serviceChargePaisa`, `grossSalesBeforeRefundPaisa`, `netSalesAfterRefundPaisa`, and full per-method tender breakdown (`CASH`, `CARD`, `RAAST`, `FOODPANDA`, `JAZZCASH`, `EASYPAISA`, `UDHAAR`).
- **Blind Close Payload Safety & Salary Redaction**: `GET /api/v1/shifts/current` omits `expectedCashPaisa`, `variancePaisa`, and `summary` for cashiers until count declaration is submitted. `getPublicContext().staff` redacts `baseSalaryPaisa`, `overtimePaisa`, `dailyRatePaisa`, `peshgiPaisa`, `lateFinesPaisa`, and `cnic` for non-privileged roles.
- **Drawer Assignment Concurrency & Exclusive Leases**: `acquireDrawerLease` / `releaseDrawerLease` + `POST /api/v1/shifts/drawer-lease` enforce one active cashier per drawer and one active drawer per cashier within a branch (with partial unique indexes in migration `033`).
- **Versioned Blind Count Declarations & Maker-Checker Approval**: `POST /api/v1/shifts/:id/declare-count` (recount v2+ requires supervisor approval) and `POST /api/v1/shifts/:id/approve` (blocks self-approval when maker-checker enabled).
- **Repeatable Non-Sealing X-Read**: `GET /api/v1/shifts/:id/x-read` creates repeatable `XReadSnapshot` metadata without sealing the shift or posting journals.
- **Tender Reconciliation & Foodpanda Settlement Clearing**: `POST /api/v1/shifts/:id/reconcile` reconciles `CARD`, `RAAST`, `FOODPANDA`, `JAZZCASH`, `EASYPAISA` with variance tracking and posts balanced Foodpanda receivable clearing journals (`Dr 1020`, `Dr 5201`, `Cr 1205`) with zero new revenue.
- **Audited Z-Reprint**: `POST /api/v1/shifts/:id/z-reprint` records explicit audited copy number (`printerRoute: 'USB_COM_ONLY'`), never creates a new seal or journal; wired into `DailyZReportModal.tsx`.
- **Business-Day Cut-Off, Auto-Close Review & Multi-Shift Day Summary**: `resolveBusinessDate` (handles across-midnight cut-off e.g. `04:00` PKT), `POST /api/v1/business-days/auto-close-check` (creates review tasks when blockers/missing count/approval exist; never fabricates counts), and `GET /api/v1/business-days/:id/summary` (aggregates distinct sealed shifts and discloses open shifts separately).
- **Offline Shift Open/Close Sync**: `src/utils/offlineShiftQueue.ts` + `POST /api/v1/shift-events/sync` with durable `eventId` idempotency, preallocated exclusive drawer lease check, `PROVISIONAL_CLOSED` state (not final Z until server reconciliation), and `PENDING_REVIEW` conflict queue (never silently merges counts).
- **UI Wiring**: Mounted `src/components/ShiftReconciliationAndDayPanel.tsx` in `TillWorkspace.tsx` and audited reprint action in `DailyZReportModal.tsx` (100% professional Business English; zero `Phase` labels or Roman Urdu).

---

## 3. File Manifest (Changed / New Files Only)

| File Path | Action | Purpose |
|---|---|---|
| `migrations/033_phase01_shift_reconciliation_and_business_days.sql` | NEW | Additive forward-only SQL tables (`business_days`, `drawer_assignments`, `shift_reconciliation_records`, `shift_x_read_snapshots`, `shift_offline_sync_events`) with `FORCE RLS`, tenant policies, active drawer uniqueness indexes, and guarded `restu_app` grants |
| `server/services/financial-field-contract.ts` | NEW | Phase 00 authoritative source contracts for all 13 financial field families & zero-silent-zero typed validators |
| `server/services/shift-management-engine.ts` | NEW | Phase 01 shift financial math, drawer leases, blind-safe payloads, salary redaction, tender reconciliation, Foodpanda settlement clearing, X-read, audited Z-reprint, business-day cut-off/auto-close, multi-shift summary, offline sync |
| `src/types/rektrs.ts` | MODIFIED | Additive optional fields on `Order`, `ShiftState`, and `ZReportSnapshot` |
| `server.ts` | MODIFIED | Reconciled `computeShiftCashSummary`, staff salary redaction in `getPublicContext`, drawer lease on open/close, and wired all Phase 01 API routes |
| `src/utils/offlineShiftQueue.ts` | NEW | Browser-side durable offline shift queue with preallocated drawer lease guard and `/api/v1/shift-events/sync` flush |
| `src/components/ShiftReconciliationAndDayPanel.tsx` | NEW | UI for Card/Raast/Foodpanda tender reconciliation, multi-shift business-day summary, and offline shift sync |
| `src/components/TillWorkspace.tsx` | MODIFIED | Mounted `ShiftReconciliationAndDayPanel` inside Day Close Detail (all existing Phase 1+2 UI preserved) |
| `src/components/DailyZReportModal.tsx` | MODIFIED | Wired Audited Z-Reprint button (`/api/v1/shifts/:id/z-reprint`) using existing USB-only Z print path |
| `tests/phase00-baseline-field-contracts.test.ts` | NEW | Real-shape Phase 00 test suite for all 13 field families, tax rules, 28 reports inventory, and hard locks |
| `tests/phase01-shift-management-complete.test.ts` | NEW | Exact PKR money-math fixture (`1000 - 100 + 90 + 0 = 990`, expected `330`, variance `0` / shortage `10`, Foodpanda `15`/`85`, second shift `600` -> `1590`/`1540`, positive tax `99` -> `1089`) and all Phase 01 acceptance cases |
| `docs/PHASE-00-01-EVIDENCE-REPORT.md` | NEW | This evidence report, source contracts, test matrix, migration list, and rollback instructions |
| `CHANGES-PHASE-00-01.md` | NEW | Concise release manifest and staging verification checklist |

---

## 4. Migration List & Preflight Order

1. **Pre-existing migrations (`001`–`032`)**: **UNCHANGED** (byte-identical to deployed baseline).
2. **New migration**: `migrations/033_phase01_shift_reconciliation_and_business_days.sql`
   - **Type**: Strictly additive, forward-only (`CREATE TABLE IF NOT EXISTS`, partial unique indexes, `ENABLE`/`FORCE ROW LEVEL SECURITY`, guarded `restu_app` grants).
   - **Preflight**: Run `npm run migrate:dry-run` on staging PostgreSQL 16.15 first, then `npm run migrate`. No existing rows or JSONB snapshots are modified or backfilled destructively.

---

## 5. Rollback Instructions

- **Application Rollback**: Revert the 4 modified files (`server.ts`, `src/types/rektrs.ts`, `src/components/TillWorkspace.tsx`, `src/components/DailyZReportModal.tsx`) to baseline SHA `60059b10cb9b8dc4343f1ab47603d7c4e957c200` and remove the new files. All existing Shift Phase 1+2 endpoints (`/api/v1/shifts/open`, `/cash-event`, `/no-sale`, `/x-report`, `/close-z`) and legacy `zReports` JSONB remain 100% compatible.
- **Database Rollback Policy**: **Do NOT drop tables or rollback financial history in production.** Migration `033` is strictly additive and unused by the baseline application if application code is rolled back. Posted financial journals are reversed only via compensating journal entries.

---

## 6. Test Execution Evidence (Honest PASS / FAIL / NOT RUN)

Sandbox environment: Node `v18.20.4`, npm `9.2.0` (no local PostgreSQL server, no Playwright browser runner, no physical USB/Bluetooth printers).

| Check / Test Suite | Command | Result | Notes |
|---|---|---|---|
| TypeScript Typecheck | `npx tsc --noEmit` | **PASS** | 0 errors across entire repository |
| Phase 00 Baseline & Field Contracts (7 tests) | `npx tsx --test tests/phase00-baseline-field-contracts.test.ts` | **PASS (7/7)** | All 13 families, nonzero/zero/missing/null/string/malformed/nested/legacy, tax rules, 28 reports, RLS check |
| Phase 01 Shift Management Complete (7 tests) | `npx tsx --test tests/phase01-shift-management-complete.test.ts` | **PASS (7/7)** | Exact PKR fixture (`990`, expected `330`, var `0`/short `10`), Foodpanda `15`/`85`, positive tax `1089`, multi-shift `1590`/`1540`, blind safety, salary redaction, drawer conflict, X-read, Z-reprint, midnight cutoff, auto-close review, offline sync & conflict |
| Existing Shift Phase 1+2 (`shift-phase1-2-20261218.test.ts`) | `npx tsx --test ...` | **PASS** | All live Shift Phase 1+2 assertions green |
| Existing Till Handover (`till-session-handover.test.ts`) | `npx tsx --test ...` | **PASS** | Zero opening float & dropdown-only handover + per-entity sub-accounts green |
| Existing USB-Only Z & Printer Locks (`z-report-usb-only`, `usb-documents-zreport-reconnect`, `usb-receipt-printer-routing`, `printer-routing-kot-urdu-logo`) | `npx tsx --test ...` | **PASS** | All USB-only Z/bill & Bluetooth `JP80M_A6CF`-only KOT locks green |
| Existing No-Tax, Service Charge Server Apply, Report Centre, No Phase Labels, Provisioning | `npx tsx --test ...` | **PASS** | All green |
| Pre-existing Baseline Failures (`hardware-printer-routing-20261217.test.ts`, `service-charge-settings-20261217.test.ts`, `tenant-clean-demo-only-20261216.test.ts`) | `npx tsx --test ...` | **FAIL (Pre-existing)** | Verified failing identically in pristine baseline before any edits; unrelated to Phase 00/01 files |
| Production Frontend Build (`npm run build`) | `npm run build` | **NOT RUN** | Sandbox runs Node `v18.20.4`; Vite 8 / Rolldown requires `node:util.styleText` (Node >= 20.12 / staging Node 22–24). Must run in staging before release |
| Real PostgreSQL 16.15 Migration Dry-Run & RLS Integration (`npm run migrate:dry-run`, `npm run test:pg`) | `npm run migrate:dry-run && npm run test:pg` | **NOT RUN** | No PostgreSQL server in sandbox. Must run on staging PG 16.15 |
| Browser E2E, Accessibility & Physical USB/JP80M_A6CF Printer Tests | Staging / Hardware | **NOT RUN** | No browser runner or physical printers in sandbox |

---

## 7. Staging Verification Steps Before Owner Sign-Off
1. Unpack this changed-files-only ZIP over baseline SHA `60059b10cb9b8dc4343f1ab47603d7c4e957c200` on Node 22/24 staging.
2. Run `npm run lint` (`tsc --noEmit`) and `npm run build` (`vite build`).
3. Run `npm run migrate:dry-run` then `npm run migrate` against staging PostgreSQL 16.15 (verifying `033` applies cleanly with `FORCE RLS` and `restu_app` grants).
4. Run `npx tsx --test tests/phase00-baseline-field-contracts.test.ts tests/phase01-shift-management-complete.test.ts tests/shift-phase1-2-20261218.test.ts tests/till-session-handover.test.ts tests/z-report-usb-only-20261218.test.ts` and `npm run test:pg`.
5. Smoke-test on staging with sanitized Saray-e-Nawab snapshot + a clean new tenant: verify zero opening float, blind count hidden until declared, tender reconciliation (Card/Raast/Foodpanda), audited Z-reprint via USB printer, and multi-shift business-day summary.
