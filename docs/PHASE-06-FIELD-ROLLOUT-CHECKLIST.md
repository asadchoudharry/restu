# Phase 06 — Field Rollout Checklist (Saray-e-Nawab / Zill Bill Production)

**Target Tenant:** `sarayenawab.zillbill.com` (Saray-e-Nawab)  
**Scope:** Integrated Production Release (Phases 00–06: Shift Management, Printer Core, Windows Print Agent, Print Designer Studio, 116-Report Centre with Dedicated Aggregators, Normalized SQL Write-Through for Migrations 033–035)  
**Production Safety Rule:** No DB reset, no reseed, no demo data, no destructive migrations. JSONB (`tenant_module_states`) remains the governing source of truth; SQL write-through is non-blocking dual-write.

---

## 1. Pre-Flight Backup, Migrations & Staging Verification

- [ ] **Production DB Snapshot:** Take a full `pg_dump` snapshot of production PostgreSQL before deploying code or toggling flags. Record dump filename and SHA-256 checksum.
- [ ] **Restore Rehearsal (Staging):** Restore the snapshot to staging and verify row counts on `orders`, `shifts`, `inventory_items`, `staff`, and `tenant_module_states`.
- [ ] **Verify Migrations 033–035 (Forward-Only, Idempotent):** Confirm migrations `033_phase01_shift_reconciliation_and_business_days.sql`, `034_phase02_03_printer_core_and_windows_agent.sql`, and `035_phase04_05_print_designer_and_report_centre.sql` are applied cleanly with RLS enabled on all 14 normalized tables:
  - Migration 033 (5 tables): `business_days`, `drawer_assignments`, `shift_reconciliation_records`, `shift_x_read_snapshots`, `shift_offline_sync_events`
  - Migration 034 (4 tables): `print_agent_stations`, `print_devices`, `print_durable_jobs`, `print_job_attempt_logs`
  - Migration 035 (5 tables): `print_designer_templates`, `print_designer_revisions`, `print_designer_assets`, `report_centre_favourites`, `report_centre_export_audit`
- [ ] **Run Automated Acceptance Gate (Staging/CI):**
  ```bash
  npx tsc --noEmit
  npx tsx --test tests/phase06-integrated-acceptance.test.ts
  ```
  Confirm `0` TypeScript errors and `6/6` PASS.
- [ ] **Run Production Frontend Build (Node >= 20.12):**
  ```bash
  npm run build
  ```
  Confirm clean Vite production bundle with zero warnings/errors.

---

## 2. Cashier PC Setup, Windows Print Agent Enrollment & Ports

- [ ] **Code-Signing Check (Windows Smart App Control):** If deploying on Windows 11 with Smart App Control enabled, sign the Windows Print Agent binary/installer with an EV/OV Authenticode certificate issued to **Rektrs (Private) Limited**. Do not distribute an unsigned binary to Smart App Control–enforced machines without signing.
- [ ] **Install & Startup Service:** Install the Windows Print Agent under a dedicated service/scheduled task that auto-starts at Windows boot and recovers automatically on sleep/wake.
- [ ] **Windows Firewall (LAN Intake Only):** Open inbound TCP port `17865` strictly on the **Private / Local Router Subnet** (e.g., `192.168.1.0/24`) so waiter mobile devices can send offline KOTs over local Wi-Fi if WAN internet drops. **NEVER** port-forward TCP 9100 or 17865 to the public internet.
- [ ] **Enroll Cashier PC Station:**
  1. In Zill Bill web app (Owner/Manager role), open **Hardware & Printers → Cashier Print Station** and generate a one-time enrollment code.
  2. On the Cashier PC, run the agent enrollment command:
     ```powershell
     zillbill-print-agent enroll --cloud https://sarayenawab.zillbill.com --code <ENROLLMENT_CODE>
     ```
  3. Verify the Cashier PC appears as **Connected** with a live `lastConnectedAt` timestamp in the web UI.
- [ ] **USB / COM Port Binding (Bills, Pre-Bills, Z-Reports, Documents):**
  1. Open Windows **Device Manager → Ports (COM & LPT)** and record the exact COM port assigned to the counter thermal receipt printer (e.g., `COM3`).
  2. Register it in the Print Agent as `BILL_DOCUMENT` (`USB` / `COM`).
  3. Confirm **no printer-routing dropdowns** appear in the Zill Bill UI.
- [ ] **Bluetooth Kitchen Printer Binding (`JP80M_A6CF` ONLY):**
  1. Pair `JP80M_A6CF` in Windows Bluetooth settings and connect it inside the Windows Print Agent.
  2. Verify the web app reflects `JP80M_A6CF` as **Connected**.
  3. **Negative Hard-Lock Check:** Attempt to register or rename a KOT device to `JP80M_02DC` (the POS/USB printer's Bluetooth name). Confirm the server and agent both **reject** it.

---

## 3. Physical Hardware & Functional Verification (Live Counter)

- [ ] **Browser Hard Refresh:** Press `Ctrl + Shift + R` on the Cashier PC browser and reload waiter mobile PWAs to clear cached JS bundles.
- [ ] **Session Branch Isolation Check:** Verify the active session shows the correct `branchId` and `branchSessionVersion` without switching branches unexpectedly.
- [ ] **Physical Test Print — Bill / Receipt (USB/COM Only):**
  - Print a real or test receipt via **Print Designer → Test Print**.
  - Verify it prints **only** on the counter USB/COM printer (never Bluetooth).
  - Verify logo aspect ratio is preserved, Urdu item names render in Jameel Nastaleeq, QR blocks appear **only** for configured profile fields (`menuUrl`, `wifiQrText`, `paymentQrText`, `googleReviewUrl`), and when tax is not configured, **no tax label and no fiscal QR** appear.
  - Verify WhatsApp bill text matches the exact printed receipt lines and totals.
- [ ] **Physical Test Print — KOT (`JP80M_A6CF` Only):**
  - Fire a test KOT from a dine-in table.
  - Verify it prints **only** on `JP80M_A6CF` (never USB/COM).
  - Verify KOT displays table number, full floor/section name, course, and item with Urdu name in bold ~12pt without double-width stretch, and **omits** sheet/branch/kitchen numbers.
- [ ] **Disconnect & Reconnect Queue Test:**
  - Power off `JP80M_A6CF`, send 1 KOT, confirm the UI shows honest **Queued** status (never fake "Printed" and never an OS/PDF dialog) and `attemptCount` stays `0` while offline.
  - Power `JP80M_A6CF` back on; confirm auto-reconnect and that the queued KOT prints **exactly once** (no duplicate).
- [ ] **Shift Controls & Z-Report Check:**
  - Confirm opening float defaults to `0`.
  - Confirm 10% dine-in service charge is applied server-side (not recalculated in browser).
  - Run an **X-Read** (confirm shift stays open / non-sealing).
  - Confirm **Cash Handover** shows dropdown-only destinations (`Owner from HR` / `Bank Account` / `Safe` / `Retain in Counter`).
  - Confirm **Z-Report** prints strictly on the USB/COM printer.
- [ ] **Report Centre Spot Check:**
  - Open **Report Centre** as Cashier: verify salary/payroll reports (`R068`–`R072`, `R110`) return `403` / hidden.
  - Open **Report Centre** as Owner: verify Today's Sales (`R001`), Today's Expense (`R058`), Kitchen Stock Consumption (`R043`), Stock Purchased (`R048`), Sale vs Purchase (`R055`), and Payroll (`R068`) load with definition note, formula, source, drill-down, and CSV/Excel/PDF/Thermal exports.

---

## 4. Feature-Flag Activation & Instant Rollback

SQL write-through is controlled independently per module (default enabled when PostgreSQL is active; fails open without blocking POS):

| Environment Variable | Module | Tables Written | Instant Disable |
| --- | --- | --- | --- |
| `RESTU_SHIFT_SQL_WRITE_THROUGH` | `shift_management_ext` | Migration 033 (5 tables) | Set to `false` |
| `RESTU_PRINTER_CORE_SQL_WRITE_THROUGH` | `printer_core_state` | Migration 034 (4 tables) | Set to `false` |
| `RESTU_PRINT_DESIGNER_SQL_WRITE_THROUGH` | `print_designer_state` | Migration 035 (3 tables) | Set to `false` |
| `RESTU_REPORT_CENTRE_SQL_WRITE_THROUGH` | `report_centre_state` | Migration 035 (2 tables) | Set to `false` |

### Rollback Procedure (Zero Data Loss)
1. **If SQL write-through causes DB load or errors:** Set the affected `RESTU_*_SQL_WRITE_THROUGH=false` env var and restart the Node process. JSONB (`tenant_module_states`) continues serving 100% of live traffic with zero downtime.
2. **If Phase 06 application code must be rolled back:** Revert the 6 Phase 06 changed/new code files to the pre-Phase-06 Git tag (Phase 04+05 live commit), rebuild (`npm run build`), and restart the server. Do **not** drop migrations `033`–`035` tables (forward-only policy; existing code safely ignores them).
3. **Hard-refresh** the Cashier PC browser (`Ctrl + Shift + R`).

---

## 5. Independent Release Sign-Off

| Role | Name | Verification Scope | Signature / Date |
| --- | --- | --- | --- |
| Engineering / Gate Lead | | `tsc`, Phase 06 acceptance suite, staging parity | |
| Floor / Branch Manager | | Physical USB bill, `JP80M_A6CF` KOT, X/Z-read, offline queue | |
| Business Owner (Saray-e-Nawab) | | Financial totals, Report Centre, handover & RBAC sign-off | |
