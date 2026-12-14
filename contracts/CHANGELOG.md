# Rektrs Contracts Changelog

All schema, API contract, and event-bus additions follow strict additive backward-compatibility rules.

## [1.8.0] - 2026-12-14 — Phase 5 Sendqon 50-Workflow Automation & Dynamic Coupon Engine
### Added
- **SQL Migration (`migrations/009_phase5_sendqon_automation_coupons.sql`):** `automation_workflows`, `automation_runs`, `dynamic_coupons`, `coupon_redemptions`, and `customer_marketing_optouts`.
- **50 Pre-Seeded Customizable Workflows across 10 Categories:** Bilingual EN/UR WhatsApp/SMS workflows covering Acquisition, Churn Win-Back, VIP Loyalty, Feedback, Transactional Lifecycle, Slow-Hour Traffic, Menu Upsell, Pakistan Festivals, Khata B2B, and Aggregator-to-Direct Conversion.
- **6 Mandatory Profit-Protection Guardrails:** No Double Discounting, Monthly Workflow Budget Caps, Mandatory `maxDiscountPaisa` Cap, 7-Day Per-Customer Promo Cooldown, PKT Quiet Hours (`11:00 PM–10:00 AM` UTC+5 deferred to `10:05 AM PKT`), and `STOP`/`بند` opt-out compliance.
- **Phone-Locked Single-Use Atomic Coupons (`REK-XXXX-XXXX`):** `GET/PATCH /api/v1/automations/workflows`, `/api/v1/automations/analytics`, `/api/v1/automations/runs`, `/api/v1/automations/test-trigger`, `/api/v1/coupons/validate`, `/api/v1/coupons/:id/revoke`, `/api/v1/webhooks/sendqon/inbound`, and atomic coupon redemption inside `POST /api/v1/orders`.

## [1.7.0] - 2026-12-14 — Phase 4 Complete BYOC Integrations & Aggregator Hub
### Added
- **SQL Migration (`migrations/008_phase4_outbox_fiscal_aggregators.sql`):** `integration_outbox_jobs`, `fiscal_usin_records`, `payment_gateway_txns`, and `aggregator_catalog_sync_logs`.
- **Foodpanda OAuth2 & Sync APIs:** `/v2/login` cached token manager, `POST /api/v1/aggregators/catalog/push` (integer paisa -> fixed decimal), `POST /api/v1/webhooks/aggregators/:platform/menu-import-callback`, `POST /api/v1/aggregators/hours/sync`, and server-side `409 BAG_CHECKLIST_REQUIRED` gate on aggregator KDS bump.
- **Fiscal Non-Blocking USIN & Payment Gateways:** `GET /api/v1/integrations/outbox`, `POST /api/v1/integrations/outbox/:id/retry`, PRA `localhost:8524` local IMS fallback + thermal QR payloads, `POST /api/v1/payments/initiate` (JazzCash/Easypaisa/Raast dynamic QR + Pole Display SSE), signed fail-closed IPN (`POST /api/v1/webhooks/payments/:provider/ipn`) posting balanced `1020` clearing journals, bounded gateway refunds, and Sendqon R-47 `sms.canceled` handling.

## [1.6.0] - 2026-12-14 — Phase 3 Super Admin Control Plane Upgrades
### Added
- Scoped Internal Admin RBAC (`MASTER_ADMIN`, `BILLING_OPS`, `SALES_REP`, `SUPPORT_ENGINEER`), Immutable Platform Audit Log, Cohort Conversion & Aging Receivables KPIs, Non-Mutating Billing Dry-Run Preview, IBFT/Raast Slip Verification Queue, Tenant Health Score & Operqon Override Drawer, Audited 15-Minute Read-Only Support Impersonation, Demo Request CRM & 1-Click Trial Provisioning, and Province-Targeted Announcements.

## [1.5.0] - 2026-12-14 — Phase 2 Customer/Owner Portal & Live RMS Console
### Added
- Live Setup Checklist & Surface QR Codes, Self-Service Plan Upgrades (prorated delta) & Add-Branch Quota Gate, IBFT/Raast Payment Slip Upload & PDF Receipt Export, Staff Lifecycle & Active Device Session Revocation (`StaffAndDevicesPanel`), Business/Receipt Profile Editor, and 1-Click CSV/JSON Data Export Center (`OwnerBusinessAndExportsView`).

## [1.4.0] - 2026-12-14 — Phase 1 Critical Security Hardening & Cloud Portability
### Added
- Blocked `/owner` privilege escalation on `POST /api/v1/tenant/pin` (`403 OWNER_LOGIN_REQUIRED`), unified 4–6 digit individual employee scrypt PINs with Surface-to-Role Authorization, per-staff + per-IP R-35 lockout, fail-closed aggregator webhooks + Foodpanda HS512 JWT verification, hardened CSRF/SSRF guards, and cross-account GCP Cloud Run deployment toolkit (`scripts/deploy-gcp.sh`, `docs/DEPLOY_CROSS_ACCOUNT_GCP.md`).

## [1.3.0] - 2026-12-13 — CORE-01, CORE-03, CORE-04, CORE-05 & CORE-06 Production Extensions

### Added
- **SQL Migration (`migrations/004_core01_03_04_05_06_upgrades.sql`):**
  - `shift_cash_events` (RLS-enabled) with structured `reason_code`, Manager override metadata, Mandi purchase reference, and `cctv_bookmark_id`.
  - `tenant_tax_config` (`cash_tax_bps = 1600`, `digital_tax_bps = 800`, RLS-enabled) and `order_tender_tax_allocations` (`2210-CASH` vs `2210-DIGITAL` per tender line, RLS-enabled) plus additive columns on `payments`/`orders`.
  - `barcode_lookup_cache` (30-day TTL) and additive `allergens TEXT[]` column on `menu_items`.
  - `customer_khata_events` (RLS-enabled) for chronological Khata statements, due collections, and `UDHAAR_LIMIT_OVERRIDE` audit events.
  - `tenant_accounting_config` (`currency_code`, `minor_unit_decimals` 2 or 3, RLS-enabled) and idempotent `ON CONFLICT DO NOTHING` v3.1 COA account seed (`1205`, `1402`, `1405`, `2205`, `2210-CASH`, `2210-DIGITAL`, `5101`, `5102`, `5201`, `5205`).
- **CORE-01 Close-Z & Cash Events:**
  - Extensible `PreCloseCheck` interface in Close-Z returning `409 UNSETTLED_RIDER_FLOAT` when `M-06` is active and an in-house rider holds unsettled float/COD (3rd-party aggregators never block).
  - Structured `NO_SALE`, `PAY_IN`, `PAY_OUT` reason codes, Manager PIN gating, `drawer.opened_no_sale` event for `M-08` CCTV bookmarks, and `M-04` Mandi Quick-Buy `PAY_OUT` link.
- **CORE-03 Proportional Mixed-Tender Dual-Tax & Live Void/Refund Proof:**
  - Integer-paisa proportional mixed-tender tax splitter (deterministic 1-paisa remainder to first tender line), posting separate `2210-CASH` and `2210-DIGITAL` tax liabilities and reversing tax at the exact original `tax_rate_bps` on full/partial line-item refunds.
  - Live Owner-Session Void Proof or Manager PIN override with mandatory structured reason codes.
- **CORE-04 Open Food Facts Barcode Lookup & Multi-Surface 86 Fan-Out:**
  - `GET /api/v1/catalog/barcode-lookup/:ean` with 30-day cache, strict 2s timeout, graceful `404` offline fallback, and standardized Allergen tags (`Gluten`, `Dairy`, `Nuts`, `Soy`, `Eggs`).
  - Async `catalog:86_changed` fan-out from existing `86` toggle to `M-10` (Aggregator Hub), `M-11` (Direct Webstore), and `M-13` (Digital Menu Board TV).
- **CORE-05 Customers & Khata Extensions:**
  - Offline credit buffer enforcement (`EDGE-01`), Manager PIN `UDHAAR_LIMIT_OVERRIDE` audit logging, and `GET /api/v1/customers/:id/khata-statement` + Sendqon reminder dispatch.
- **CORE-06 Double-Entry Accounting Core:**
  - Strict `CoreLedger.PostModuleJournal(ctx, sourceModule, idempotencyKey, lines)` interface, multi-currency minor-unit precision (`PKR/AED/SAR = 2`, `KWD/BHD = 3`), and cached Fawaz Currency API helper.

## [1.2.0] - 2026-12-13 — EDGE-01 Causal Reconnect Sync, Offline Guardrails & Kitchen Hardware Hooks

### Added
- **SQL Migration (`migrations/003_edge01_offline_sync_conflicts.sql`):**
  - `edge_offline_guardrails` table (`tenant_id UUID NOT NULL`, `ENABLE/FORCE ROW LEVEL SECURITY` on `app.current_tenant_id`) configuring `offline_credit_buffer_cap_paisa` (default `500000` paisa / Rs 5,000), `require_manual_slip_ref`, `allow_negative_stock_sync`, and peripheral hook flags (`foot_pedal_enabled`, `bt_scale_enabled`, `caller_id_enabled`).
  - `offline_sync_conflicts` table (`tenant_id UUID NOT NULL`, `ENABLE/FORCE ROW LEVEL SECURITY`) recording non-blocking historical sync conflicts (`STOCK_NEGATIVE_SYNC`, `CREDIT_LIMIT_EXCEEDED`, `CORPORATE_LIMIT_EXCEEDED`, `OFFLINE_TENDER_MANUAL_SLIP`, `GIFT_CARD_OVERDRAWN`, `LOYALTY_MISMATCH`) with idempotent uniqueness and 1-click Manager Sign-Off metadata.
- **Causal Reconnect Sync Protocol (`contracts/edge-sync-v1.2.0.json`):**
  - Enforces strict replay stage order: `SHIFT_OPEN -> ORDER_CREATE -> PAYMENT_CAPTURE -> STOCK_DEPLETION -> CLOSE_Z`, preserving existing idempotency keys.
- **Offline Guardrails & Non-Blocking Conflict Resolution:**
  - Online-only tenders (`CARD`, `JAZZCASH`, `EASYPAISA`, `RAAST`) fail closed while offline unless logged under manual external-slip fallback with a reference ID.
  - Offline Udhaar checks cumulative exposure against the last-synced customer snapshot + configurable Offline Credit Buffer Cap (`Rs 5,000` default); any post-sync breach accepts the served order and logs `CREDIT_LIMIT_EXCEEDED` for manager sign-off.
  - Negative recipe/packaging inventory on offline replay never blocks order sync and inserts a `STOCK_NEGATIVE_SYNC` conflict record.
- **Additive Hardware Spooler Hooks:**
  - USB HID Foot-Pedal bump listener (KDS touchless bump), Bluetooth/USB RS-232 Kitchen Scale serial reader (`E-06`), and Caller-ID serial modem hook (`M-06`) registered alongside existing ESC/POS printer & RJ11 cash drawer drivers.

## [1.1.0] - 2026-12-13 — SYS-00 À La Carte Module Gating & Orion POS Tokens

### Added
- **SQL Migration (`migrations/002_sys00_module_gating.sql`):**
  - `module_catalog` reference table covering `CORE-01..06`, `M-01..14`, `P-01..09`, and `E-01..08`.
  - `module_dependencies` table supporting both `HARD` dependencies (`E-01 -> P-07`, `M-14 -> P-07`, `M-03/M-09 -> M-02`, `E-02 -> M-04`) and `ANY_OF_GROUP` payment-gateway requirements (`M-09`/`M-11` -> at least one of `P-04`, `P-05`, `P-06`).
  - `tenant_active_modules` table (`tenant_id UUID NOT NULL`, `ENABLE/FORCE ROW LEVEL SECURITY` on `app.current_tenant_id`) tracking `status` (`ACTIVE`, `TRIAL`, `DISABLED`), `trial_ends_at`, and `billing_tier`.
  - `tenant_plugin_credentials` table (`ENABLE/FORCE ROW LEVEL SECURITY`) storing AES-256-GCM encrypted BYOC plugin secrets and connection test timestamps.
- **Session Context Contract Extension (`GET /api/v1/session/context`):**
  - Additive field `active_modules: string[]` returned alongside existing session, role, and module manifest claims so POS Till and Admin navigation filter inactive modules client-side without breaking legacy consumers.
- **Fail-Closed Module Gating (`MODULE_NOT_ACTIVE`):**
  - HTTP `403` / `409` JSON error envelope `{ "error": "MODULE_NOT_ACTIVE", "module_id": "...", "message": "..." }` enforced by Go `modulegate.RequireModule(moduleID)` and Express `requireModule(moduleId)`.
- **Orion POS Design Token Layer (`SYS-00`):**
  - Daylight Light Mode (`#F8F9FB` canvas, `#FFFFFF` cards, `#E5E7EB` hairline borders, `#4338CA` Primary Indigo, `#059669` Emerald, `#111827`/`#374151` ink), Dark Slate (`#0B1120` KDS/Menu TV), `Inter` + `Noto Nastaliq Urdu`, `tabular-nums`, `44-48px` touch targets, and WCAG AA icon+text+tint semantic badges (`#B42318`/`#FEECEC` strictly for errors and late alerts).

## [1.0.0] - 2026-12-12 — Initial Core POS & Aggregator Hub Baseline
- Core POS Till, Shifts/Blind Close-Z, Double-Entry Ledger, Rektrs ID Auth, and `migrations/001_aggregator_hub.sql`.
