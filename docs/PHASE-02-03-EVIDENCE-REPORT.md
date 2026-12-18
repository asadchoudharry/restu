# Phase 02 (Printer Core) & Phase 03 (Windows Print Agent) — Evidence Report

- **Delivery Date:** 2026-12-18
- **Base Deployed SHA:** `60059b10cb9b8dc4343f1ab47603d7c4e957c200` (plus Phase 00+01 baseline already deployed by team)
- **Scope:** Phase 02 (Printer Core & Deterministic Routing) + Phase 03 (Windows Desktop Print Agent full source folder)
- **Production Data / Deployment:** None touched. No DB reset, no reseed, no demo data, no deployment performed.

---

## 1. Executed Verification & Test Results (Exact Commands Only)

Every check below reports **only** what was actually executed in this Linux sandbox (`Node v18.20.4`, `npm 9.2.0`). Checks requiring Node 20+, PostgreSQL 16.15, or physical Windows/USB/Bluetooth hardware are reported honestly as **NOT RUN**.

| Check / Suite | Exact Command | Result | Exact Observed Outcome |
| :--- | :--- | :--- | :--- |
| Main Repo TypeScript Check | `npx tsc --noEmit` | **PASS** | Exit code `0` (0 errors; `src/types/rektrs.ts` untouched) |
| Windows Print Agent TypeScript Check | `npx tsc -p windows-print-agent/tsconfig.json --noEmit` | **PASS** | Exit code `0` (0 errors) |
| Phase 02 Printer Core Tests | `npx tsx --test tests/phase02-printer-core.test.ts` | **PASS** | `8 / 8` passed (`0` failed) |
| Phase 03 Windows Print Agent Tests | `npx tsx --test tests/phase03-windows-print-agent.test.ts` | **PASS** | `5 / 5` passed (`0` failed) |
| Combined Phase 02 + 03 Run | `npx tsx --test tests/phase02-printer-core.test.ts tests/phase03-windows-print-agent.test.ts` | **PASS** | `13 / 13` passed (`0` failed) |
| Existing Hard-Lock Printer Regression Tests | `npx tsx --test tests/z-report-usb-only-20261218.test.ts tests/usb-documents-zreport-reconnect-20261218.test.ts tests/usb-receipt-printer-routing-20261217.test.ts tests/cashier-print-station-20261216.test.ts tests/bluetooth-reconnect-pos-autoprint-20261216.test.ts tests/hardware-printer-routing-20261217.test.ts` | **PARTIAL (25 PASS / 1 PRE-EXISTING FAIL)** | `25 / 26` passed; `1` pre-existing failure in `tests/hardware-printer-routing-20261217.test.ts` (`hardware UI has add kitchen/printer and routing dropdowns, no dialog print`) because the deployed baseline already removed routing dropdowns per the hard lock. |
| Vite Production Bundle (`npm run build`) | `npm run build` | **NOT RUN** | Sandbox runs Node `v18.20.4`; Vite 8 / Rolldown requires Node `>= 20.12` (`node:util` `styleText`). Team must run `npm run build` on Node 20+ CI/staging. |
| PostgreSQL 16.15 Migration & RLS Tests (`test:pg`) | `npm run test:pg` | **NOT RUN** | No PostgreSQL server in sandbox. Team must apply `migrations/034_phase02_03_printer_core_and_windows_agent.sql` on staging PG 16.15 and verify RLS policies. |
| Physical Windows 10/11 + USB + Bluetooth `JP80M_A6CF` Hardware Soak | Physical hardware test | **NOT RUN** | No physical Windows PC, USB thermal printer, or `JP80M_A6CF` Bluetooth printer in sandbox. |
| Windows Smart App Control / Authenticode EV Signing | `signtool.exe verify /pa /v` | **NOT RUN** | Requires a real Authenticode certificate issued to `Rektrs (Private) Limited`. Unsigned `.exe` builds will be blocked on Windows 11 with Smart App Control enabled (documented honestly in `windows-print-agent/README.md`). |

---

## 2. Exact Plan Fixtures & Hard-Lock Coverage Verified

1. **Exact Bill Money Fixtures (Phase 00+02):**
   - Subtotal `1000` (`100000`) − discount `100` (`10000`) + service `90` (`9000`) + tax `0` = **`990` (`99000` paisa)** -> **PASS**.
   - Positive tax `99` (`9900`) => **`1089` (`108900` paisa)** -> **PASS**.
   - Missing required financial amount (`totalPaisa: undefined`) -> blocked with `MISSING_REQUIRED_FINANCIAL_FIELD` (never prints `0`) -> **PASS**.
2. **Hard Routing Locks (Cloud + Agent + UI):**
   - `BILL`, `PRE_BILL`, `Z_REPORT`, `DOCUMENT` -> attached `USB`/`COM` only; never cross-falls back to Bluetooth `JP80M_A6CF` or LAN 9100 -> **PASS**.
   - `KOT` -> Bluetooth kitchen printer `JP80M_A6CF` only; never cross-falls back to USB -> **PASS**.
   - `JP80M_02DC` explicitly rejected as KOT printer in DB `CHECK` constraint (`chk_kot_never_jp80m_02dc`), cloud engine (`FORBIDDEN_KOT_PRINTER_JP80M_02DC`), and Windows Print Agent (`FORBIDDEN_KOT_PRINTER_JP80M_02DC`) -> **PASS**.
   - WAN inbound TCP 9100 port-forwarding explicitly rejected (`WAN_INBOUND_PORT_FORWARD_FORBIDDEN` / `WAN_9100_FORBIDDEN`) -> **PASS**.
   - `src/components/PrintAgentStatusPanel.tsx` verified to contain **zero** `<select>` printer-routing dropdowns -> **PASS**.
3. **Reliability, Idempotency & Offline Resilience:**
   - Repeated enqueue 20x -> 1 durable print job -> **PASS**.
   - Concurrent Cashier Print Stations -> 1 atomic lease claim; stale lease rejected (`STALE_LEASE_TOKEN`) -> **PASS**.
   - Offline printer polled 100 times -> `0` attempts burned, stays `QUEUED`; prints automatically on reconnect -> **PASS**.
   - Crash before `send-intent` -> safe retry (`QUEUED`); crash after `send-intent` -> `UNKNOWN` (never auto-reprinted; requires operator `CONFIRM_PRINTED` or `CREATE_REPRINT`) -> **PASS**.
   - Windows Print Agent offline LAN intake (`POST /local/print/jobs` on private IPv4 only) -> accepts signed waiter mobile KOTs while internet is off, rejects unsigned/wrong-branch/replayed-nonce requests, and deduplicates on cloud reconnect so physical print count stays strictly `1` -> **PASS**.
   - Disk queue crash recovery across restart + `ENOSPC` disk-full guard -> **PASS**.
   - Publisher metadata `Rektrs (Private) Limited` verified in `package.json`, `installer/zillbill-print-agent.iss`, and `README.md` -> **PASS**.

---

## 3. Forward-Only Migrations Included

| Migration File | Type | Destructive? | RLS Enabled? |
| :--- | :--- | :--- | :--- |
| `migrations/034_phase02_03_printer_core_and_windows_agent.sql` | Additive `CREATE TABLE IF NOT EXISTS` (`print_agent_stations`, `print_devices`, `print_durable_jobs`, `print_job_attempt_logs`) + `CHECK` constraint `chk_kot_never_jp80m_02dc` + `UNIQUE (tenant_id, idempotency_key)` | **No** (100% forward-only; migrations `001`–`033` untouched) | **Yes** (`ENABLE` + `FORCE ROW LEVEL SECURITY` + `tenant_isolation` policies + guarded `restu_app` grants) |

---

## 4. Rollback Instructions

1. **Application Rollback (Zero Data Loss):**
   - Revert the 3 modified/added app files (`server.ts`, `src/components/HardwareHubView.tsx`, and remove `server/routes/printer-core.ts`, `server/services/printer-core-engine.ts`, `src/components/PrintAgentStatusPanel.tsx`).
   - All existing `/api/v1/hardware/*` routes, `src/lib/hardware-hub.ts`, `src/components/PrintStationRunner.tsx`, and `src/types/rektrs.ts` are untouched and continue functioning identically.
2. **Database Rollback Policy (Non-Destructive):**
   - Do **not** run `DROP TABLE` against production. Because `034_phase02_03_printer_core_and_windows_agent.sql` only adds 4 new tables without modifying any existing production tables, leaving those tables in place during an application rollback is 100% safe and preserves audit history.
3. **Windows Print Agent Rollback:**
   - Stop the Windows Print Agent process (or uninstall via Windows Apps & Features, which automatically removes the `HKCU\...\Run` startup key and the Private-profile TCP 18181 firewall rule).
