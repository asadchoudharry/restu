# Rektrs Restaurant System

Full-stack Restaurant Operating System (POS Till, Kitchen Display System, Floor Plan, Delivery & Mandi Procurement, Recipe Costing, Double-Entry Accounting, 3rd-Party Aggregator Hub, Waiter Handheld, and Self-Order Kiosk).

## Architecture Overview

- **Active Web & API Runtime:** TypeScript + Express (`server.ts`, `server/`, `src/db/`, `src/middleware/`) serving a React 19 + Vite + Tailwind CSS v4 frontend (`src/`) on port `3000`.
- **Database Persistence:** PostgreSQL (Cloud SQL via Drizzle ORM in `src/db/schema.ts` and `src/db/repository.ts`) storing per-tenant state snapshots, append-only audit logs, balanced double-entry journal entries, idempotency records, and AES-256-GCM encrypted integration credentials.
- **Reference Aggregator Deliverables:** The `backend/` (Go 1.24), `frontend/` (Vue 3), and `migrations/` (PostgreSQL 16 RLS SQL) directories contain standalone reference modules generated for external service parity; the live application runs on the TypeScript/Express/React runtime.

## Required Production Environment Variables

Copy `.env.example` to `.env` and configure all secrets before deploying to production:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL / Cloud SQL connection string |
| `SESSION_SIGNING_SECRET` | Random 32+ byte secret for HMAC-signed staff session tokens |
| `REKTRS_VAULT_KEY` | Random 32+ byte key for AES-256-GCM credential encryption at rest |
| `PLATFORM_ADMIN_EMAILS` | Comma-separated verified Google emails allowed `PLATFORM_ADMIN` access |
| `OWNER_EMAILS` | Comma-separated verified Google emails allowed branch `OWNER` access |
| `APP_URL` | Public HTTPS origin (used for webhook callback URLs and CORS) |
| `NODE_ENV` | Set to `production` for hardened cookies and static `dist/` serving |

## Security & Financial Controls

- **Server-Assigned Roles & Tenant Isolation:** Client role preferences are ignored on Google Sign-In. Roles are resolved server-side from allowlists (`PLATFORM_ADMIN_EMAILS`, `OWNER_EMAILS`), persisted `app_users`, or branch staff emails (with a one-time first-run owner claim for freshly provisioned tenants).
- **Strict Sandbox Quarantine:** Sandbox sessions (`rektrs-sandbox`) cannot obtain `PLATFORM_ADMIN`, cannot switch to production branches, and cannot provision new branches.
- **Endpoint Role Enforcement:** Sensitive shift, void, refund, cash drawer, and network printer endpoints require Till/Management roles (`CASHIER`, `MANAGER`, `OWNER`, `PLATFORM_ADMIN`), with Manager/Owner PIN checks for voids, refunds, tax-exempt orders, and >20% discounts.
- **Server-Side Pricing & Atomic Tenders:** Item and modifier prices are recomputed strictly from the server menu catalog. Gift card, loyalty wallet, Udhaar, and corporate khata balances are validated in two phases so rejected orders never mutate balances.
- **Honest Fiscal & Messaging Statuses:** Local fiscal stamps are clearly marked `PROVISIONAL-*` until a live authority HTTP 2xx returns an official fiscal invoice number. WhatsApp/Sendqon messages remain `QUEUED_LOCAL` until a live WhatsApp Cloud API 2xx confirms delivery.

## Local Development & Verification

```bash
npm ci
npm run lint   # TypeScript strict check
npm test       # Unit, recipe costing, aggregator, and security tests
npm run build  # Production Vite bundle
npm run dev    # Local full-stack server on http://localhost:3000
```

## Docker Deployment

```bash
docker build -t rektrs-pos .
docker run -p 3000:3000 --env-file .env rektrs-pos
```

Health probes are exposed at `GET /api/health` and `GET /api/health/ready`.
