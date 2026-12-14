# Zill Bill — Unified Restaurant Operating System & SaaS Platform

Single self-contained full-stack monorepo housing the entire deployed Zill Bill platform — public marketing website, official brand & product assets, SaaS control-plane engine, native authentication, Customer Dashboard, Super Admin Console, and the live multi-tenant Restaurant Management System (POS, KDS, Waiter Floor, Cash & Pay, Double-Entry Accounting, Inventory & Recipe Costing, Khata Ledger, and 3rd-Party Aggregator Hub).

No external repositories, Keycloak servers, or remote control-plane proxies are required.

## Repository Structure

| Path | Responsibility |
| --- | --- |
| `src/zb-site/` | Complete Zill Bill public website (20+ pages, 3D visuals, ROI calculator, workflow explorer), Native Auth (`/login`, `/signup`), Onboarding Wizard (`/onboarding`), Customer Dashboard (`/dashboard`), Super Admin Console (`/admin/*`), and Live Tenant Router (`/t/:slug/*` & `<slug>.zillbill.com/*`). |
| `public/assets/brand/` & `public/assets/mockups/` | All official Zill Bill brand marks, lockups, icons, PWA manifests, and 43 `.webp` product mockups. |
| `src/App.tsx` & `src/components/` | Live Restaurant Management System UI (POS Till, Kitchen Display System, Waiter Handheld, Cash Drawer & Close-Z, Menu Studio, Recipe Costing, Inventory, Double-Entry Accounting, Customer Khata, Aggregator Hub, Kiosk). |
| `server/routes/zillbill-gateway.ts` & `server/services/zillbill-control-plane.ts` | Ported SaaS control-plane engine: native Email/Password (`scrypt`) & Google Sign-In auth, idempotent onboarding, tenant provisioning with plan-tier module gating, billing cycle scheduler, deduplicated reminders, offline bank-transfer invoice verification (`mark-paid`), Super Admin controls, and loopback `/internal/tls-ask` & `/internal/tenant-gate`. |
| `server.ts` & `server/` | Unified Express + Vite runtime on port `3000` serving the website, SaaS control plane, and isolated multi-tenant live POS APIs. |
| `src/db/schema.ts` & `src/db/repository.ts` | Drizzle ORM PostgreSQL (Cloud SQL) schema containing both live POS tables (`tenants`, `tenant_snapshots`, `orders_ledger`, `journal_entries`, `audit_logs`, `aggregator_*`) and SaaS control-plane tables (`zillbill_control_state`, `zb_accounts`, `zb_subscriptions`, `zb_invoices`, `zb_tenants`, `zb_demo_requests`, `zb_reminders`). |
| `tests/` | Automated unit and integration tests covering dual-tax, accounting, recipe costing, multi-tenant isolation, native auth, onboarding, billing, suspension, and payment reactivation. |

## Local Development & Verification

```bash
npm ci
npm run lint   # TypeScript strict check
npm test       # Full POS + SaaS control-plane test suite
npm run build  # Production Vite bundle
npm run dev    # Unified Express + Vite server on http://localhost:3000
```

## Docker Deployment

```bash
docker build -t zillbill-platform .
docker run -p 3000:3000 --env-file .env zillbill-platform
```

Health probes are exposed at `GET /api/health` and `GET /api/health/ready`.
