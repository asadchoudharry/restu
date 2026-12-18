# Phase 04 (Print Designer Studio) & Phase 05 (Universal Report Centre) — Evidence Report

**Platform**: Restu / Zill Bill (`sarayenawab.zillbill.com`, tenant Saray-e-Nawab)  
**Baseline**: Deployed code baseline (`60059b10cb9b8dc4343f1ab47603d7c4e957c200`) + Phases 00–03  
**Delivery Date**: 2026-12-18  
**Deployment Status**: Code & migration package only — NOT deployed to production, production data untouched.

---

## 1. Exact Test & Verification Matrix (Honest PASS / FAIL / NOT RUN)

Every command below was executed directly in `/working_dir/c_ff25ff62e0cafc3b/work/repo` on Node `v18.20.4`. Every claimed test file is included in the delivery ZIP.

| Check / Test Suite | Command Executed | Result | Observed Details |
| :--- | :--- | :--- | :--- |
| TypeScript Full Typecheck | `npx tsc --noEmit` | **PASS** | Exit code `0`, 0 errors across the entire repository (including `server.ts`, Phase 04/05 routes/services/UI, and test files). `src/types/rektrs.ts` untouched. |
| Phase 04 Print Designer Suite (`tests/phase04-print-designer.test.ts`) | `npx tsx --test tests/phase04-print-designer.test.ts` | **PASS (9/9)** | Zero-tax `990` (no tax label, no fiscal QR, `Nine Hundred Ninety Rupees Only`); positive-tax `1089` (tax label, fiscal QR, cash `1200` -> change `111`); missing financial field blocked (`MISSING_REQUIRED_FINANCIAL_FIELD`); logo aspect ratio `400x200` in `200x200` -> `200x100`; QR blocks omitted when unconfigured and rendered when configured (Review, Menu, Wi-Fi, Raast); KOT format (table, full floor/section, course, Urdu Jameel Nastaleeq, bold 12pt without double-width stretch, no sheet/branch/kitchen #, payment blocks rejected); saved template actually printed by `buildEscPosReceipt` & `buildEscPosKot` + preview/WhatsApp parity hash; durable draft/publish/rollback + asset MIME validation + locked test-print (`USB_COM` for Receipt, `BLUETOOTH_JP80M_A6CF` for KOT); HTTP route RBAC (`200`/`403`). |
| Phase 05 Report Centre Suite (`tests/phase05-report-centre.test.ts`) | `npx tsx --test tests/phase05-report-centre.test.ts` | **PASS (6/6)** | Exact `116` unique reports across `10` categories (`112` LIVE, `4` BLOCKED_MISSING_SOURCE, zero duplicates); real-shape fixtures (nonzero `990`, refund `50` -> net `940`, multi-branch `1590` consolidated vs `990` single branch, AOV `795`, tender breakdown `990`, inventory valuation `3200`, Today Expense `R084`, Kitchen Consumption `R043` = `800`, Stock Purchased `R055` = `4000`, Sale vs Purchase `R058`); explicit zero (`0` valid) vs missing `totalPaisa` (`422 MISSING_REQUIRED_FINANCIAL_FIELD`); spreadsheet formula-injection escaping (`=SUM`, `+1+2`, `-100`, `@cmd`); Thermal USB export locked to `USB_COM` `DOCUMENT` job; Owner/HR-only salary RBAC (`R068`–`R072`, `R110`) returns `403` for Cashier/Manager/Accountant across `/data`, `/drilldown`, and `/exports` and `200` for Owner/HR; durable favourites persistence; source transaction drill-down. |
| Existing Print Designer & Report Centre Regression (`tests/report-centre-print-designer-20261218.test.ts`) | `npx tsx --test tests/report-centre-print-designer-20261218.test.ts` | **PASS (2/2)** | Confirms backwards-compatible wiring in `src/App.tsx`, `UniversalReportCentre.tsx`, `PrintDesignerStudio.tsx`, `HardwareHubView.tsx`, and `server.ts`. |
| Existing Z-Report USB-Only Lock (`tests/z-report-usb-only-20261218.test.ts`) | `npx tsx --test tests/z-report-usb-only-20261218.test.ts` | **PASS (2/2)** | Confirms Z-report printer resolver returns USB/SERIAL only and never falls back to Bluetooth. |
| Combined Run (`19/19` tests) | `npx tsx --test tests/phase04-print-designer.test.ts tests/phase05-report-centre.test.ts tests/report-centre-print-designer-20261218.test.ts tests/z-report-usb-only-20261218.test.ts` | **PASS (19/19)** | `pass 19`, `fail 0`, `skipped 0`. |
| Vite Production Frontend Build (`npm run build`) | Not executed | **NOT RUN** | Sandbox VM runs Node `v18.20.4`; Vite 8 requires Node `>= 20.12`. Run `npm run build` on the Node 20+ CI/release runner before deploy. |
| PostgreSQL Migration Dry-Run (`migrations/035_phase04_05_print_designer_and_report_centre.sql`) | Not executed | **NOT RUN** | No PostgreSQL daemon is running in the sandbox VM. SQL syntax, RLS policies, and guarded `restu_app` grants were statically verified against `migrations/034_*`. |
| Physical Thermal USB & Bluetooth `JP80M_A6CF` Print Verification | Not executed | **NOT RUN** | Requires physical cashier PC + USB printer + `JP80M_A6CF` Bluetooth kitchen printer on site. |

---

## 2. Hard Locks & Security Gate Verification

1. **Both Default-Deny Allowlists in `server.ts` Checked**:
   - `isPublicApiPath` (line 2410) and `isPublicAllowlisted` (line 2565) were both audited.
   - Neither `/api/v1/print/*` nor `/api/v1/reports/*` was added to either public allowlist, so **every** Phase 04 and Phase 05 endpoint requires an authenticated session.
2. **Explicit Role Guards on Every New Endpoint**:
   - `server/routes/print-designer.ts`: `READ_ROLES` (`OWNER`, `MANAGER`, `PLATFORM_ADMIN`, `CASHIER`, `WAITER`, `ACCOUNTANT`) for read/preview; `EDIT_ROLES` (`OWNER`, `MANAGER`, `PLATFORM_ADMIN`) for draft save, publish, rollback, asset upload, and test-print.
   - `server/routes/report-centre.ts`: `REPORT_CENTRE_ROLES` on every route, plus `canRoleAccessReport` enforcing **Owner / HR / Platform Admin ONLY** for salary/payroll/labour-cost reports (`R068`–`R072`, `R110`) across `/data`, `/drilldown`, and `/exports`.
3. **Real Durable Persistence (No Ephemeral-Only Maps)**:
   - Print Designer templates, immutable revisions, and assets persist via `DurableTenantStore<TenantPrintDesignerState>('print_designer_state')` backed by PostgreSQL / local durable JSON fallback + additive SQL tables in `migrations/035_*`.
   - Report Centre user favourites and export audit records persist via `DurableTenantStore<TenantReportCentreState>('report_centre_state')` + additive SQL tables in `migrations/035_*`.
4. **Printer Routing Hard Locks Preserved**:
   - Bill / Pre-Bill / Z / Report Thermal Exports route strictly to `USB_COM` (`DOCUMENT` / `BILL`).
   - KOT routes strictly to `BLUETOOTH_JP80M_A6CF`.
   - Zero printer-routing dropdowns added to any UI.
5. **Financial & Tax Locks Preserved**:
   - Tax renders only when configured AND `taxPaisa > 0`; otherwise tax is `0`, no tax label, no fiscal QR.
   - Missing required financial fields block rendering (`MISSING_REQUIRED_FINANCIAL_FIELD`) and report aggregation (`HTTP 422`) — never silent `0`.
   - No browser-side tax or service-charge recalculation; no demo/fake data; `src/types/rektrs.ts` unchanged; migrations `001`–`034` unchanged.

---

## 3. Migration List & Rollback Instructions

### Forward-Only Additive Migration
- `migrations/035_phase04_05_print_designer_and_report_centre.sql`
  - Creates additive tables: `print_designer_templates`, `print_designer_revisions`, `print_designer_assets`, `report_centre_favourites`, `report_centre_export_audit`.
  - Enables and forces PostgreSQL Row Level Security (`ENABLE ROW LEVEL SECURITY` / `FORCE ROW LEVEL SECURITY`) with `tenant_isolation` policies and guarded `restu_app` grants.
  - Zero destructive operations (`DROP`, `TRUNCATE`, `ALTER COLUMN` absent).

### Rollback Instructions
1. **Application Rollback**: Revert the git commit containing the Phase 04+05 files and restart the Node server. Legacy `buildEscPosReceipt`, `buildEscPosKot`, and the 28-report `UniversalReportCentre` continue working seamlessly with zero data loss.
2. **Database Rollback**: Because `migrations/035_phase04_05_print_designer_and_report_centre.sql` is strictly additive and creates only new tables, **do NOT drop tables in production** during an emergency rollback—existing code ignores the new tables safely. If a staging environment explicitly requires cleanup, drop only the five new tables created by `035` in reverse dependency order (`report_centre_export_audit`, `report_centre_favourites`, `print_designer_assets`, `print_designer_revisions`, `print_designer_templates`).
