# Changelog — Enterprise Upgrades (`asadchoudharry/restu`)

All changes below were built and verified against baseline `main @ f39f0f43e5f012f2ec54c15360eb62fce32612d5` while preserving existing Zill Bill branding and the unified Express + Vite + React 19 + TypeScript + Drizzle ORM + PostgreSQL runtime.

## Phase 0 — Build, Migration & Test Recovery (P0)
- Fixed `.gitignore` (`data/` -> `/data/`) so `src/zb-site/data/` is tracked in Git and Vite builds succeed cleanly.
- Restored all 7 required `@zb/data/*` modules (`assets.ts`, `markets.ts`, `modules.ts`, `products.ts`, `routes.ts`, `solutions.ts`, `workflows.ts`) mapped to verified assets in `public/assets/`.
- Resolved duplicate SQL migration prefixes by removing orphaned `migrations/005_phase1_security_devices.sql` and `migrations/006_phase2_owner_dashboard.sql` so `migrations/001..010` execute in strict order with SHA-256 checksum verification.
- Removed orphaned unreferenced `server/services/owner-hub.ts` and stale `tests/phase1-security.test.ts`.

## Phase 1 — Core Operations (POS, Cash Management, Floor & KDS)
- **Point of Sale (POS)**:
  - Server-side `409 ITEM_SOLD_OUT_86` rejection in `recomputeOrderItemsServerSide`.
  - Multi-tier `priceLevels` (`DINE_IN`, `TAKEAWAY`, `DELIVERY`, `VIP`, `HAPPY_HOUR`) computed strictly server-side (`resolveMenuItemBasePricePaisa`).
  - Audited duplicate receipt reprinting (`POST /api/v1/orders/:id/reprint`) behind `tillRoles` with `isDuplicate: true` and zero financial reposting.
- **Cash Management**:
  - Balanced double-entry journals posted on shift `PAY_IN` and `PAY_OUT` (`buildCashEventJournalLines`).
  - Denomination-wise Blind Close-Z (`computeDenominationTotalPaisa`), `idempotencyKey` duplicate protection, role guard (`SHIFT_CLOSE_FORBIDDEN`), and Manager/Owner PIN requirement for cash variance exceeding Rs 500 (`validateCloseZAuthorization`).
  - Wired `denominations` and `idempotencyKey` into `TillWorkspace.tsx` and `DailyZReportModal.tsx`.
- **Floor & Table Management**:
  - Added `ASSIGN_WAITER`, `REQUEST_BILL`, and `SEAT_WALKIN` actions to `POST /api/v1/floor/tables/:id/action` with real-time SSE `floor:table_updated` broadcasts.
  - Added reservation `NO_SHOW` lifecycle (`POST /api/v1/floor/reservations`) with automatic table release and audit logging.
  - Wired UI controls in `FloorAndWaitlistView.tsx`.
- **Kitchen Display System (KDS)**:
  - Added ticket priority (`NORMAL` / `HIGH` / `RUSH`) via `POST /api/v1/kds/tickets/:id/priority`, explicit hold via `POST /api/v1/kds/tickets/:id/hold`, and live urgency + all-day batch prep totals via `GET /api/v1/kds/summary`.
  - Added structured `portionSpec` and `prepSopSteps` fields on `MenuItem` and wired `MARK RUSH` / `HOLD TICKET` controls in `KdsWorkspace.tsx`.

## Phase 2 — Inventory, Recipe Costing, GRN & FEFO (F045)
- **GRN Receiving (`POST /api/v1/inventory/po/:id/receive`)**: Receives supplier POs into stock (`RECEIVED_GRN`) with Manager/Owner authorization, prevents double-receiving (`409 PO_ALREADY_RECEIVED`), recalculates exact integer weighted-average cost (`computeWeightedAvgCostPaisa`), logs `GRN_RECEIPT`, and posts balanced double-entry journals (`Dr 1301` / `Cr 2001` or `1001`).
- **Low-Stock & Impact Alerts (`GET /api/v1/inventory/alerts`)**: Classifies `OUT_OF_STOCK`, `CRITICAL`, and `LOW` ingredients mapped to affected menu items.
- **FEFO Lot & Expiry Management**: Added `POST /api/v1/inventory/batches`, `GET /api/v1/inventory/batches/fefo-alerts`, and `POST /api/v1/inventory/batches/allocate` (skips expired lots and allocates earliest-expiring usable lots first).
- **Pre-Cook Void Restoration & Stock-Count Accountability**: Added `computeRecipeVoidRestoration` and replaced hardcoded `'Bilal Khan (Manager)'` in `POST /api/v1/inventory/stock-count` with the verified PIN approver.

## Phase 3 — Hardware & Edge Bridge
- **Resilient ESC/POS Print Spooler**: Added tenant-scoped `GET/POST /api/v1/hardware/print-queue` and `POST /api/v1/hardware/print-queue/:id/retry` with retry caps, `DEAD_LETTER` state, and `FALLBACK_OS` routing.
- **Weighing Scale & Variable-Weight Barcode Parser (`POST /api/v1/hardware/scale-parse`)**: Parses RS-232/USB scale frames (`kg`/`g`/`lb`, stable vs. unstable) and GS1/EAN-13 variable-weight barcodes (prefix `20`–`29` with modulo-10 checksum validation).
- **Hardware Diagnostics (`GET /api/v1/hardware/diagnostics`)**: Live print spooler status, routing mode, and drawer-kick audit telemetry behind `tillRoles`.

## Phase 4 — Accounting Controls (F064), CI/CD & Verification
- **Accounting Period Lock & Immutable Journal Reversal**: Added `POST /api/v1/accounting/period-lock` and `POST /api/v1/accounting/journals/:id/reverse` (`adminOnly`), enforcing `423 ACCOUNTING_PERIOD_LOCKED` and `409 JOURNAL_ALREADY_REVERSED`.
- **Automated Verification Suites**:
  - `tests/pos-cash-floor-kds.test.ts`
  - `tests/inventory-hardware-ci.test.ts`
  - `tests/fefo-accounting-e2e.test.ts` (includes live Express HTTP boot & RBAC fail-closed E2E checks)
- **Verified Results (Node v22.14.0)**:
  - `npm run lint` (`tsc --noEmit`): 0 errors
  - `npm test`: 80/80 passed, 0 failed
  - `npm run build`: clean Vite + PWA production bundle
  - `npm audit --omit=dev --audit-level=high`: 0 high/critical production vulnerabilities

## Phase 5 — Main Warehouse ↔ Kitchen Warehouse ERP, Fraud Radar & Strict Production Lock
- **Strict Production-Only Lock (`server/services/runtime-mode.ts`, `server.ts`)**: Added `isSandboxDisabled()` and `validateStrictProductionBootConfig()`, hard-blocking `/api/v1/sandbox*`, `/api/v1/onboarding/sandbox*`, and `rektrs-sandbox` sessions with `403 SANDBOX_DISABLED_IN_PRODUCTION` in production mode or when `DISABLE_SANDBOX=true`.
- **Main Warehouse ↔ Kitchen Warehouse ERP (`server/services/warehouse-erp.ts`, `server.ts`)**:
  - `GET/POST /api/v1/warehouses`: Multi-warehouse locations (`MAIN_WAREHOUSE`, `COLD_STORAGE`, `FREEZER`, `KITCHEN_STORE`, `BAR_STORE`, `CENTRAL_COMMISSARY`) with SKU-level balances.
  - `POST /api/v1/warehouses/transfers`, `.../issue`, `.../receive`: Kitchen Requisition → Store Issue Note (SIN) → Kitchen Receive with negative-stock prevention (`409 INSUFFICIENT_WAREHOUSE_STOCK`), transit shrinkage/surplus variance, and balanced double-entry journals (`Dr 1302 / Cr 1301` + `5203`/`4902`).
  - `POST /api/v1/warehouses/production`: Central Kitchen semi-finished batch manufacturing with raw-material deduction, exact batch unit costing, and `Dr 1303 / Cr 1301` journal posting.
  - `POST /api/v1/warehouses/kitchen-variance`: Theoretical POS consumption vs. actual Kitchen stock usage reconciliation.
  - `POST /api/v1/warehouses/vendor-contracts` & `POST /api/v1/warehouses/rtv`: Vendor rate-spike blocking on GRN (`409 VENDOR_RATE_SPIKE_BLOCKED`) and Return-to-Vendor Debit Notes (`Dr 2001 / Cr 1301`).
- **Real-Time Fraud & Shrinkage Radar (`GET /api/v1/analytics/fraud-radar`)**: Live operational risk scoring (0–100) from voids, no-sale drawer opens, receipt reprints, and journal reversals.
- **PostgreSQL Migration `011_warehouse_fefo_spooler_locks.sql`**: Adds all 9 production tables (`warehouses`, `warehouse_stock_balances`, `warehouse_transfers`, `inventory_batches`, `production_batches`, `vendor_rate_contracts`, `rtv_debit_notes`, `hardware_print_spooler`, `accounting_period_locks`) with `ENABLE` + `FORCE ROW LEVEL SECURITY`.

## Phase 6 — Enterprise Suite, Franchise, Events, Without-Tax Mode, Receipt Templates, Gift Card Registry, Offline LAN Sync & Voice Alerts
- **Franchise & Multi-Branch (`server/services/enterprise-suite.ts`, `server.ts`)**: `GET/POST /api/v1/enterprise/branches` and `POST /api/v1/enterprise/franchise/royalty-statement` with automated royalty & marketing-fund double-entry journals (`Dr 1210 / Cr 4105 + 2108`).
- **Event & Banquet Management**: `GET/POST /api/v1/enterprise/events` and `POST /api/v1/enterprise/events/:id/payment` with venue overlap detection (`409 EVENT_VENUE_OVERLAP`), advance deposit liability (`2310`), and final revenue recognition (`4010`).
- **Business Profile, Tax Registration, Without-Tax Business Mode & 5 Receipt Templates**: `GET/PUT /api/v1/enterprise/business-profile` and `POST /api/v1/enterprise/receipt-preview` supporting `taxMode: 'NONE' | 'GST_DUAL' | 'VAT_FLAT'` (zero tax & clean non-tax receipt suppression when unregistered) and 5 templates (`COMPACT_58MM`, `STANDARD_80MM`, `GST_FISCAL_80MM`, `NO_TAX_CLEAN_80MM`, `A4_CATERING_INVOICE`).
- **Branded Gift Cards & Liability Registry**: Enhanced `POST /api/v1/gift-cards/issue` with `brandTheme`, `templateName`, and `expiresAt`; added `GET /api/v1/gift-cards/registry` (Account `2305` deferred liability) and `POST /api/v1/gift-cards/:code/status`.
- **Offline LAN Sync**: Added `GET /api/v1/sync/lan-status` and `POST /api/v1/sync/lan-batch` with idempotency deduplication.
- **Voice Announcements & Waiter Brand UI (`src/utils/sound.ts`, `KdsWorkspace.tsx`, `WaiterHandheldWorkspace.tsx`)**: Added Web Speech API `speakAnnouncement` + `playWaiterReadyAlert()`, automatic KDS voice announcement on new incoming orders, and Zill Bill branded Waiter Handheld UI with waiter-targeted voice & chime alerts when kitchen bumps orders to Expo Ready.
- **PostgreSQL Migration `012_enterprise_suite_franchise_events_branding.sql`**: Adds `franchise_branches`, `event_bookings`, `business_profiles`, and `offline_lan_sync_log` with `FORCE ROW LEVEL SECURITY`.
