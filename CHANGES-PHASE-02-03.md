# Phase 02 (Printer Core) & Phase 03 (Windows Print Agent) — File Manifest & Merge Notes

## 1. File Manifest (Changed / New Files Only)

### Backend & Database (Phase 02 + Phase 03 Cloud Protocol)
- `migrations/034_phase02_03_printer_core_and_windows_agent.sql` **(NEW)** — Forward-only additive tables (`print_agent_stations`, `print_devices`, `print_durable_jobs`, `print_job_attempt_logs`) with RLS, `UNIQUE (tenant_id, idempotency_key)`, and `chk_kot_never_jp80m_02dc`.
- `server/services/printer-core-engine.ts` **(NEW)** — Deterministic locked routing engine, multi-USB/multi-Bluetooth/LAN-9100/WAN-relay registry, honest live status (`CONNECTED`/`NOT_CONNECTED` with `lastConnectedAt`), idempotent durable job queue, atomic lease claim/send-intent/ack/fail/`UNKNOWN` resolution, KOT station split, and agent enrollment/heartbeat mirroring.
- `server/routes/printer-core.ts` **(NEW)** — Express router exposing `/api/v1/print/*` and `/api/v1/agents/*` with server-side tenant/branch scoping and Bearer token authentication for outbound agent polling.
- `server.ts` **(MODIFIED — +24 / -1 lines)** — Imports and mounts `createPrinterCoreRouter` and allows Bearer/enrollment-code agent endpoints (`/agents/enroll`, `/agents/heartbeat`, `/agents/config`, `/agents/jobs/*`) past browser-cookie middleware.

### Frontend UI (Phase 02 + Phase 03 Status Mirror)
- `src/components/PrintAgentStatusPanel.tsx` **(NEW)** — Read-only locked routing policy banner (ZERO routing dropdowns), live mirrored `Connected` / `Not connected` device & station badges with `lastConnectedAt`, durable queue counts, `UNKNOWN` operator review actions, and Owner/Manager enrollment code generator.
- `src/components/HardwareHubView.tsx` **(MODIFIED — +5 lines)** — Mounts `<PrintAgentStatusPanel userRole={ctx.user?.role} />` in Hardware & Peripherals mode.

### Windows Desktop Print Agent (Phase 03 — Full Source Folder)
- `windows-print-agent/package.json` **(NEW)** — Publisher metadata `Rektrs (Private) Limited`.
- `windows-print-agent/tsconfig.json` **(NEW)** — Strict TypeScript configuration.
- `windows-print-agent/src/routing-policy.ts` **(NEW)** — Hard-locked routing inside the agent (`USB`/`COM` for bills/Z, Bluetooth `JP80M_A6CF` for KOT, `JP80M_02DC` rejected, WAN 9100 rejected).
- `windows-print-agent/src/disk-queue.ts` **(NEW)** — Atomic crash-safe disk queue with shared cloud/LAN dedupe and `ENOSPC` protection.
- `windows-print-agent/src/transports.ts` **(NEW)** — Persistent Bluetooth (`JP80M_A6CF`) with auto-reconnect after sleep/disconnect, USB/COM raw adapter, and private LAN 9100 adapter.
- `windows-print-agent/src/lan-server.ts` **(NEW)** — Private-interface-only HMAC-authenticated local Wi-Fi intake (`GET /local/health`, `POST /local/print/jobs`) with replay protection for offline waiter mobile KOTs.
- `windows-print-agent/src/cloud-poller.ts` **(NEW)** — Outbound HTTPS heartbeat mirror, job claim/ack/fail worker, offline queue drainer (0 attempts burned while offline), and offline-LAN-to-cloud dedupe sync.
- `windows-print-agent/src/index.ts` **(NEW)** — Single-instance lockfile guard and Windows DPAPI secret protection helper.
- `windows-print-agent/installer/zillbill-print-agent.iss` **(NEW)** — Inno Setup installer script (`Rektrs (Private) Limited`, Windows Startup registry entry, Private-profile-only TCP 18181 firewall rule).
- `windows-print-agent/README.md` **(NEW)** — Build, enrollment, startup, Private firewall, Bluetooth `JP80M_A6CF` setup, and honest Windows Smart App Control / Authenticode code-signing guide.

### Tests & Documentation
- `tests/phase02-printer-core.test.ts` **(NEW)** — 8 automated real-shape tests for Phase 02.
- `tests/phase03-windows-print-agent.test.ts` **(NEW)** — 5 automated real-shape tests for Phase 03.
- `docs/PHASE-02-03-EVIDENCE-REPORT.md` **(NEW)** — Honest verification report, migration list, and rollback instructions.
- `CHANGES-PHASE-02-03.md` **(NEW)** — This manifest.

## 2. Merge Safety Notes
- `src/types/rektrs.ts` was **NOT modified** (zero risk to live Print Designer fields).
- Migrations `001`–`033` were **NOT modified**.
- Existing `/api/v1/hardware/*` routes and `src/lib/hardware-hub.ts` were **NOT modified**.
