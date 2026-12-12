# PRD — Rektrs Restaurant System (v3.1 — Final Master Modular Edition)

**Product Requirements Document · v3.1 · 5 December 2026**
Owner: Asad Ahmad (Founder & CEO, Rektrs (Private) Limited)
Status: Final Master Strategic, Architectural & UI/UX Specification — consolidates v1.0 staging-verified architecture, Phase-2 Pakistani operational depth, enhanced KDS workflows, full UI/UX blueprint, modular à la carte pricing architecture, and international/enterprise scale readiness.
Sources of truth: `contracts/` (schema + events, **v2.11+**), `SUPERVISION.md` (rulings R-10…R-50+), `PROTOCOLS.md`, and the v2.x–v3.1 Strategic & Design Reviews. Where this PRD and the contracts disagree, **the contracts win**.

---

## 1. Strategic Vision: "Thin Core + À La Carte Modules & Plugins"

**Rektrs Restaurant System** is a multi-tenant restaurant POS & vertical ERP SaaS built for Pakistan and expandable to GCC/international markets (UAE, Saudi Arabia, UK). Owned end-to-end by Rektrs — never resold or white-labelled — one codebase serves independent cafes, dhabas, QSRs, fine-dining venues, cloud/dark kitchens, catering operators, and multi-branch franchises with strict database-level tenant isolation.

Instead of forcing every restaurant into a bloated monolithic plan, **Rektrs v3.1** operates like **Shopify / Odoo for Restaurants**:

* **Thin Core (Free / Base Tier):** Every tenant starts with a rock-solid, zero-bloat core POS (Till billing, multi-tender checkout, basic menu, sequential shift management, blind Z-report, basic udhaar, and double-entry accounting).
* **Self-Serve Activation via Operqon App Store:** Restaurant owners browse operational modules and external plugins in Admin/Operqon, toggle on *only* what their business uses, and pay transparently per active module/branch (or choose discounted bundles).
* **Zero-Code Feature Gating & Dependency Engine:** Every module declares a strict capability manifest (`module_id`, `tier`, `billing_model`, `dependencies`, `permissions`, `ledger_hooks`, `ui_slots`). Disabled modules fail closed (`403/409 MODULE_NOT_ACTIVE`) at the API middleware and hide their UI tabs completely.

**The one-line pitch:** *Apna POS khud design karein — sirf unhi features aur integrations ke paise dein jo aapka restaurant waqai istemal karta hai, internet band ho to bhi.*

---

## 2. Problem & Market Reality

Pakistani and emerging-market restaurants currently face three broken choices:

1. **Global POS (Toast, Square, Lightspeed):** Unavailable in Pakistan; zero FBR/PRA/SRB fiscal integration; no JazzCash/Easypaisa/Raast; USD pricing.
2. **Local Legacy POS:** Cluttered Windows-98 interfaces; shallow accounting (tenders don't reconcile to double-entry books); duplicate tax filings on retry; vendor-owned WhatsApp numbers; weak offline sync; and zero support for real Pakistani operations (kachi parchi mandi purchases, rider cash float, staff *peshgi* advances, corporate monthly khata, Urdu KDS modifiers).
3. **Generic Retail POS / Spreadsheets:** No KDS routing, course firing, prep-time syncing, combo depletion, aggregator sync, or table/rider workflows.

**The Rektrs Advantage:** A provably accurate money path (server-computed integer minor-unit totals, tender-mapped ledger accounts, idempotent mutations) paired with modern touch-first ergonomics, modular pricing, and tenant-owned plugins.

---

## 3. Core Principles & Module Governance (Hard Rules)

1. **Contracts Govern Everything:** `contracts/schema.sql` + `contracts/events.json` are the single source of truth; changes require a contract version bump and dated CHANGELOG entry.
2. **Thin Core, Plugins & Modules for Everything Else (R-31/R-32):** Core handles auth, shifts, orders, tenders, basic udhaar, and Z-report. Operational suites, payment gateways, fiscal bodies, aggregators, AI bots, and messaging are modular add-ons/plugins.
3. **PostgreSQL RLS Isolation:** Every core and module table enforces Row-Level Security via `app.current_tenant_id`; the application role never owns tables and never holds `BYPASSRLS`.
4. **Configurable Minor-Unit Money Math:** All monetary values are stored and calculated in integer minor units with tenant-configurable currency precision (e.g., PKR/AED/SAR = 2 decimals / paisa-fils; KWD/BHD = 3 decimals). Client totals are verified, never trusted. Journals must balance (`SUM(debit) = SUM(credit)`) before commit.
5. **Module Ledger Hook Isolation:** Modules never write raw SQL to `journal_entries`. They emit domain events to the **Core Ledger Interface**, guaranteeing balanced double-entry postings.
6. **Universal Idempotency & Fail-Closed:** Order creation, payments, splits, refunds, close-Z, fiscal filings, and webhooks require idempotency keys. Inactive or unconfigured modules fail closed with explicit errors (`403`/`409`/`503`).
7. **Blind Close & Anti-Fraud:** Cashiers count cash without seeing expected totals (R-19/R-27); variances require reason codes; Z-snapshots are immutable.
8. **Immutable Audit Trail:** PIN attempts, voids, discounts, splits, wastage, petty-cash payouts, *peshgi* advances, close-Z, and module/plugin changes write to `audit_log`.
9. **Deterministic Offline Sync:** Edge Bridge handles LAN continuity; offline transactions carry local sequence UUIDs and reconcile against cloud constraints via explicit conflict rules on reconnect.
10. **Bring Your Own Credentials (BYOC) & Guided Wizards:** External plugins (PRA, FBR, ZATCA, JazzCash, Easypaisa, Sendqon, Foodpanda) run on the tenant's own credentials (AES-256-GCM encrypted) with a 3-step guided setup wizard and live connection test.

---

## 4. Users and Roles

| Role | Who | Primary Surface | Key Jobs |
|---|---|---|---|
| **Tenant Owner** | Restaurant owner | Admin App, Operqon Portal, Owner Pulse | Menu/combos, pricing, module toggles, plugin wizards, reports, live fraud/sales alerts |
| **Manager** | Shift supervisor | Admin + Till | Approvals (void, discount override, wastage, *peshgi*), close-Z review, cash events, rider/catering settlement |
| **Cashier** | Counter / Call-center staff | POS Till | Open shift, take orders, mandi petty-cash entries, settle bills, blind close |
| **Waiter / Hostess** | Floor & reception staff | Waiter App / Hostess Queue | Table orders, courses, send-and-stay, QR session approval, waitlist queue, table-side checkout |
| **Kitchen / Expo** | Chefs, expeditors | KDS / Kitchen Printers | Station tickets, prep-synced firing, portion-scale checks, bump/recall, expo bagging verification |
| **Delivery Rider** | In-house delivery staff | Rider Dispatch View / WhatsApp | Assigned deliveries, customer location pin, COD collection, shift cash settlement |
| **Guest** | Diner at table / online | QR Guest Web / Direct Storefront / WhatsApp AI | Scan table QR (order + self-pay), direct website ordering, WhatsApp text/voice ordering, feedback rating |
| **Platform Admin** | Rektrs staff | Operqon Console | Tenant provisioning, plans/billing, module dependency rules, plugin registry, telemetry |

**Auth Rules:** Owner/Manager/Admin sign in via **Rektrs ID** (OIDC, `login.rektrs.com`). Cashier/Waiter/Chef/Rider use a **staff PIN** on an authorized device (R-16). PIN login is strictly refused for Owner/Manager/Admin roles.

---

## 5. Master Architecture: Core vs. Modules vs. Plugins

```
┌─────────────────────────────────────────────────────────────────────────┐
│                    OPERQON PLATFORM & APP STORE                         │
│  Tenant Provisioning · Module Toggles & Dependencies · Usage Metering   │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │
┌───────────────────────────────────▼─────────────────────────────────────┐
│                 REKTRS THIN CORE (FREE / BASE TIER)                     │
│  Auth (OIDC + Staff PIN) · Sequential Shifts · POS Till · Basic Menu    │
│  Multi-Tender Checkout · Blind Close-Z · Double-Entry Ledger · RLS      │
└───────┬───────────────────────────┬───────────────────────────┬─────────┘
        │                           │                           │
┌───────▼───────────┐     ┌─────────▼─────────┐     ┌───────────▼─────────┐
│ OPERATIONAL       │     │ FISCAL & PAYMENT  │     │ AI, OMNICHANNEL &   │
│ MODULES (M-01..14)│     │ PLUGINS (P-01..09)│     │ ENTERPRISE (E-01..08)│
│ · KDS & Kitchen   │     │ · PRA / FBR / SRB │     │ · WhatsApp AI Bot   │
│ · Tables & Floor  │     │ · ZATCA (KSA)     │     │ · Central Kitchen   │
│ · Recipe & Mandi  │     │ · JazzCash / EP   │     │ · Franchise Royalty │
│ · Riders & Combos │     │ · Raast / PayFast │     │ · Dark Kitchen      │
│ · Aggregator Hub  │     │ · Sendqon WA/SMS  │     │ · Catering & IoT    │
│ · Direct Webstore │     │ · Foodpanda 2-Way │     │ · LAN Mesh (0-SPOF) │
│ · Roster/Payroll  │     │                   │     │                     │
│ · Menu TV & NPS   │     │                   │     │                     │
└───────────────────┘     └───────────────────┘     └─────────────────────┘
```

### Module Dependency & Auto-Bundle Engine (Operqon Marketplace)
* **Dependency Enforcement:** Activating a module that relies on another capability prompts a 1-click bundle activation:
  * Enabling **E-01 (WhatsApp AI Bot)** or **M-14 (Review Interceptor)** checks if **P-07 (Sendqon)** is active; if not, offers 1-click combined activation.
  * Enabling **M-09 (QR Self-Checkout)** or **M-11 (Direct Ordering Storefront)** prompts activation of at least one online payment plugin (**P-04 JazzCash / P-05 Easypaisa / P-06 Raast**).
  * Enabling **M-03 (Advanced Check Splitting)** recommends **M-02 (Dine-In Floor & Tables)**.

---

## 6. Layer 1: Rektrs Thin Core (FREE / Included for Every Tenant)

Designed so a small cafe, bakery, or takeaway counter can sign up and start billing in 5 minutes at **Rs 0/month** (or base starter tier) with zero clutter.

| Core Capability | Included Scope | Status |
|---|---|---|
| **Identity & Access Control** | Rektrs ID (OIDC) for Owners/Managers; 600k-PBKDF2 Staff PIN login for Cashiers (R-16); immutable `audit_log` | **LIVE** |
| **Shift & Cash Control** | Sequential per-till `Shift #N` (R-34); opening float; mid-shift X-report; blind Close-Z with denomination counter & variance reasons (R-19/R-27); empty-shift Z-journal (R-28) | **LIVE** |
| **Core POS Till** | Counter (`TAKEAWAY`) billing, category/item grid, persistent barcode search, hold/recall orders, line/bill discounts, thermal receipt printing (58/80mm) | **LIVE / BUILT** |
| **Base Menu & Modifiers** | Categories, items, branch price overrides, required/optional modifier groups, instant 86/sold-out toggle | **LIVE / BUILT** |
| **Multi-Tender Settlement** | Cash (with change calculation), external Card terminal recording, Gift Card redemption, split-tender payments | **LIVE** |
| **Basic Customer & Udhaar** | Customer directory, individual credit limit enforcement (`existing_due + new_due ≤ limit`), standalone due collection | **BUILT** |
| **Double-Entry Accounting** | Chart of accounts, automated balanced Close-Z journal posting (`SUM(debit) = SUM(credit)`), basic daily sales & Z-report | **LIVE** |
| **Basic LAN Offline Queue** | Single-terminal offline order & cash settlement queue via Edge Bridge | **BUILT** |

---

## 7. Layer 2: À La Carte Operational Feature Modules (`M-01` to `M-14`)

Restaurants enable only the operational modules matching their service model. All modules offer a **14-day self-serve trial** in Operqon.

### M-01: Kitchen Display System (KDS) & Smart Prep
* **Pricing Model:** Paid Add-On (Per Kitchen Screen / Station).
* **Capabilities:**
  * Multi-station routing (`Grill`, `Tandoor`, `Fryer`, `Drinks`, `Expo`) + thermal printer fallback. **BUILT**
  * **Prep-Time Sync** (delays short-prep items by `max_prep − item_prep` so courses plate together), All-Day production counter, 5-second bump undo, station age timers (amber/red), zero prices on cards. **BUILT**
  * **Dual-Language (Urdu / Roman Urdu) & Icon Modifier Badges** (*"Tez Mirch, Pyaaz Nahi"*), **Modification Diff-Highlights** (`~~Regular~~ → SPICY` with acknowledge tap), **Batch-Cook Item Grouping**, **Rider Arrival Handover Hold**, **Expo Bagging Verification Checklist** (Drinks/Dips/Cutlery check before bag sticker print), **Station Intercom Pings**, USB foot-pedal bump support, and **Shift-End Kitchen Hygiene & Shutdown Sign-Off**. **NEW**

### M-02: Dine-In Floor, Tables & Reservations
* **Pricing Model:** Paid Add-On (Flat Monthly per Branch).
* **Capabilities:**
  * Interactive drag-and-drop floor plan with live table states (`Free`, `Occupied`, `Food Ready`, `Billed`), in-place table transfers updating KDS headers, and reservation overlap detection. **BUILT**
  * Dedicated **Waiter Mobile App** (table ordering, course Hold/Fire, Send & Stay, ready alerts). **BUILT**
  * **Hostess Waitlist Queue & Lobby TV Screen** with automated WhatsApp *"Table Ready"* alerts. **NEW**

### M-03: Advanced Check Splitting (`by_item`, `by_seat`, `n_way`)
* **Pricing Model:** Paid Add-On (or bundled with M-02).
* **Capabilities:**
  * `by_item` splitting with fractional quantities (**LIVE**), `by_seat` splitting using `seat_no` (**QUEUED**), and `n_way` equal splitting with deterministic remainder-paisa allocation and independent per-guest tax calculation based on each guest's tender (**NEW**).

### M-04: Recipe Inventory, Wastage & Mandi Purchasing
* **Pricing Model:** Paid Add-On (Flat Monthly per Branch).
* **Capabilities:**
  * Ingredient-level recipe depletion (including modifier & combo ingredients) feeding Z-report COGS; physical stock counts with variance posting; `STOCK_LOW` alerts. **BUILT**
  * **Wastage, Spoilage & Staff Meals:** Manager-PIN approved adjustments posted to dedicated expense accounts separate from COGS. **NEW**
  * **Quick Mandi / Petty-Cash Purchase:** Single-screen cash market purchase entry (sabzi/gosht without formal supplier invoice) updating stock, moving-average cost, and till Pay-Out simultaneously. **NEW**

### M-05: Combo Meals, Deals & Happy-Hour Pricing
* **Pricing Model:** Paid Add-On (Flat Monthly).
* **Capabilities:**
  * Fixed and tiered **Combo/Bundle Engine** (*Family Deal: 2 Burgers + 1.5L Drink + Choice of Sides*) with dynamic sub-item selection and multi-item recipe depletion. **NEW**
  * Time-scheduled **Happy Hour** pricing and secondary customer-facing pole/tablet display. **BUILT**

### M-06: In-House Delivery Dispatch & Call-Center
* **Pricing Model:** Paid Add-On (Per Branch / Active Rider Pack).
* **Capabilities:**
  * **Caller-ID & Repeat Customer Lookup** with saved delivery addresses and favorite orders. **NEW**
  * **Rider Dispatch Console:** Assign orders to riders, send WhatsApp dispatch summary + Google Maps pin, track rider float & COD cash collected, and enforce mandatory rider cash settlement before Close-Z. **NEW**
  * **Radius & Zone Delivery Fee Calculator** + **Channel-Based Auto-Packaging** (auto-deducts boxes/cutlery on delivery/takeaway). **NEW**

### M-07: Corporate Khata & Monthly Invoicing
* **Pricing Model:** Paid Add-On (Flat Monthly).
* **Capabilities:**
  * Corporate client profiles with authorized employee sub-accounts, department spend caps, consolidated **Monthly Corporate Statements/Invoices**, and WHT tracking. **NEW**

### M-08: Owner Live Pulse & Anti-Fraud Telemetry
* **Pricing Model:** Paid Add-On (or included in Growth/Scale tiers).
* **Capabilities:**
  * Mobile executive dashboard + automated WhatsApp/push alerts for high-value voids, repeated No-Sale drawer opens, bills left open >45 mins, unusual discounts, and daily Z-report digests. **NEW**
  * **CCTV / NVR Event Bookmarks:** Emits timestamped webhooks on Voids and Drawer Opens to tag surveillance footage. **NEW**

### M-09: QR Table Ordering & Self-Checkout
* **Pricing Model:** Paid Add-On (Per Branch / Table Tier).
* **Capabilities:**
  * Frictionless table QR menu unlocked via 4-digit table PIN (R-35 rate-limited) **or** one-tap **Waiter Session Approval**; shared live table cart; automated add-on upsell prompts. **BUILT / REFINED**
  * **Scan-to-Pay & Split at Table:** Guests pay directly via Raast/JazzCash/Easypaisa/Card with tip selection, auto-freeing the table on settlement. **NEW**

### M-10: Aggregator Hub (Unified Multi-Platform Delivery Bridge)
* **Pricing Model:** Paid Add-On (Flat Monthly + Per Connected Aggregator).
* **Capabilities:**
  * Centralizes order intake and menu management across **Foodpanda, Krave Mart, Careem/Yango Food**, and future delivery platforms in one screen. **NEW**
  * **One-Click Global Sync:** Bulk price updates, instant **86 / Out-of-Stock propagation**, and store busy/offline toggles across all connected aggregators simultaneously, with per-platform commission % auto-posted to the ledger. **NEW**

### M-11: Branded Direct Ordering Storefront (Zero-Commission Web/Mobile Store)
* **Pricing Model:** Paid Add-On (Flat Monthly — Zero Order Commission).
* **Capabilities:**
  * Instant tenant-branded mobile ordering website (`order.yourrestaurant.com` with custom domain support) synced directly with POS Till menu, branch stock, and KDS. **NEW**
  * Integrated with Sendqon WhatsApp cashback prompts to convert repeat aggregator buyers into zero-commission direct customers. **NEW**

### M-12: Staff Shift Scheduling, Biometric Attendance & Smart Payroll
* **Pricing Model:** Paid Add-On (Per Active Employee Tier).
* **Capabilities:**
  * **Shift Roster Builder:** Weekly/monthly shift schedules, off-day planning, and overtime tracking. **NEW**
  * **Geo-Fenced Selfie / Biometric Check-In:** Prevents proxy attendance by verifying staff location/device at shift clock-in. **NEW**
  * **Peshgi (Salary Advance) & Tip-Adjusted Payroll:** Tracks mid-month staff cash advances (*peshgi*), late-arrival deductions, and digital tip-pool shares to generate clean monthly payslips and payroll ledger entries. **BUILT / NEW**

### M-13: Digital Menu Board (Lobby & Drive-Thru TV Screens)
* **Pricing Model:** Paid Add-On (Per Connected TV Screen).
* **Capabilities:**
  * Lightweight TV/signage player app synced in real time with the POS catalog—automatically updates prices, hides **86 / Sold-Out** items, and switches layouts by daypart (Breakfast / Lunch / Dinner / Late-Night Deals). **NEW**

### M-14: Customer Feedback, NPS & Negative-Review Interceptor
* **Pricing Model:** Paid Add-On (Flat Monthly; requires P-07 Sendqon).
* **Capabilities:**
  * Sends an automated 1-tap WhatsApp rating prompt (*Happy / Neutral / Sad*) 15 minutes after bill settlement. **NEW**
  * **Smart Routing:** Happy guests (4–5 stars) receive a direct **Google Maps Review** link; unhappy guests (1–2 stars) trigger an immediate **Manager Red Alert** and receive a private recovery voucher before leaving a public 1-star review. **NEW**

---

## 8. Layer 3: External Integrations & Fiscal Plugins (`P-01` to `P-09` — R-31 / R-32 BYOC Store)

Activated individually in Operqon with a **3-Step Guided Setup Wizard** (`1. Enter Credentials` → `2. Test Sandbox Connection` → `3. Activate Live`).

| Plugin ID | Plugin Name | Purpose & Capabilities | Pricing Model | Status |
|---|---|---|---|---|
| **P-01** | **PRA e-IMS (Punjab)** | Cloud fiscal API (Bearer token, USIN idempotency) + local POS Component (`localhost:8524`) offline fallback; **Dual-Tax Engine (16% Cash / 8% Digital)** with proportional mixed-tender splitting | Paid Fiscal Plugin (Per Till/Branch) | **BUILT** |
| **P-02** | **FBR POS (PRAL)** | Federal Board of Revenue real-time fiscal invoicing & QR code printing on R-32 contract | Paid Fiscal Plugin (Per Till/Branch) | **QUEUED** |
| **P-03** | **SRB / KPRA / BRA** | Provincial fiscal plugins for Sindh, Khyber Pakhtunkhwa, and Balochistan | Paid Fiscal Plugin (Per Till/Branch) | **QUEUED** |
| **P-04** | **JazzCash Merchant** | Wallet & QR payments as native tender, signed IPN verification, idempotent refunds | Paid Payment Plugin (or Partner Zero-Fee) | **BUILT + PG-Proven** |
| **P-05** | **Easypaisa Merchant** | Wallet payments & IPN dispatch reconciled to clearing ledger account | Paid Payment Plugin | **BUILT** |
| **P-06** | **Raast / PayFast** | Instant dynamic Raast QR generation at Till, Waiter handheld, QR Guest, and Web Store | Paid Payment Plugin | **QUEUED** |
| **P-07** | **Sendqon WhatsApp/SMS** | Tenant-owned WhatsApp/SMS for digital receipts, order-ready alerts, rider pins, udhaar reminders, owner alerts, and review prompts (durable webhook dedupe) | Paid Plugin + Tenant's Sendqon Usage | **BUILT** |
| **P-08** | **Foodpanda Connector** | Direct Foodpanda order intake + outbound 86/menu sync (standalone or inside M-10 Aggregator Hub) | Paid Aggregator Plugin | **BUILT / NEW** |
| **P-09** | **ZATCA Phase-2 (KSA) & GCC Tax** | Saudi Arabia ZATCA cryptographic e-invoicing & UAE/GCC VAT plugin for international expansion | Paid International Fiscal Plugin | **FUTURE** |

---

## 9. Layer 4: Enterprise, AI & Next-Gen Modules (`E-01` to `E-08` — Pro / Chain Add-Ons)

High-margin modules sold à la carte to multi-branch chains, franchises, dark kitchens, and high-volume operators.

| Module ID | Module Name | Target Segment & Capabilities | Pricing Model |
|---|---|---|---|
| **E-01** | **WhatsApp AI Order Bot** | Conversational Urdu/English text & voice-note ordering over Sendqon; parses items/address, sends auto-payment link (JazzCash/Raast), and fires paid orders directly to KDS without call-center staff. | Paid AI Add-On + Per-Order Usage |
| **E-02** | **Central Kitchen (Commissary)** | Branch-to-Central-Kitchen stock requisitions, Dispatch Challans, GRNs, and inter-branch transfer pricing/ledger accounting. | Enterprise Per-Branch Add-On |
| **E-03** | **Franchise & Royalty Engine** | Automated gross/net royalty calculation (`account 2101`), marketing fund splits, franchisor rollup dashboard, and automated monthly royalty invoicing. | Enterprise Per-Franchise Add-On |
| **E-04** | **Dark Kitchen Multi-Brand** | Run multiple virtual brands (*Nashta Express*, *Biryani Hub*, *Burger Co.*) from one physical kitchen/KDS/inventory pool with separate receipts and STRN/PNTN tax profiles. | Paid Per-Virtual-Brand Add-On |
| **E-05** | **Event Catering & Banquet** | Per-head event booking calendar, advance token/installment receipts, bulk ingredient forecasting sheets, and post-event settlement. | Paid Module (Flat Monthly) |
| **E-06** | **AI Forecasting & Kitchen Scale IoT** | 8-week trailing demand forecasting for morning prep lists, dynamic KDS queue throttling, **Visual Plating/Recipe Training Cards**, and Bluetooth/USB **Kitchen Scale Portion Control** + voice bump. | Paid Pro Module |
| **E-07** | **Supplier B2B Auto-PO & Loyalty** | Automated WhatsApp/Email POs when stock hits `STOCK_LOW`, mobile supplier rate confirmation, plus phone-anchored **Loyalty Cashback Wallet** and automated **Tip Pooling**. | Paid Growth/Pro Module |
| **E-08** | **Multi-Terminal LAN Mesh (Zero SPOF)** | Peer-to-peer primary election across local tills/tablets so offline LAN operation survives even if the main Edge Bridge terminal fails. | Paid Multi-Terminal Add-On |

---

## 10. Packaging & Monetization Matrix (Operqon Billing)

While restaurants can mix-and-match **any module (`M-01`–`M-14`, `P-01`–`P-09`, `E-01`–`E-08`) à la carte**, Operqon offers 3 pre-configured bundles for fast onboarding:

| Plan Tier | Included Base & Modules | Target Customer |
|---|---|---|
| **Starter (Free / Base)** | **Thin Core** (POS Till, Shifts, Blind Close-Z, Basic Menu, Multi-Tender, Basic Udhaar, Double-Entry Ledger) + **1 Paid Plugin Free** | Small cafes, bakeries, takeaway counters |
| **Growth (Dine-In / QSR)** | Thin Core + **M-01 (KDS)** + **M-02 (Dine-In Floor)** + **M-03 (Split Check)** + **M-05 (Combos)** + **M-08 (Owner Pulse)** + **M-14 (Review Interceptor)** + **1 Fiscal Plugin (PRA/FBR)** | Full-service restaurants & fast-food outlets |
| **Scale (ERP + Omnichannel)** | Everything in Growth + **M-04 (Recipe & Mandi Stock)** + **M-06 (Rider Dispatch)** + **M-07 (Corporate Khata)** + **M-09 (QR Self-Checkout)** + **M-10 (Aggregator Hub)** + **M-11 (Direct Webstore)** + **M-12 (Roster & Payroll)** + **P-07 (Sendqon)** | High-volume restaurants & multi-channel brands |
| **À La Carte / Enterprise** | Any individual module or Enterprise add-on (`E-01`–`E-08`, `M-13`) toggled on-demand with 14-day free trial | Custom setups, dark kitchens, chains & franchises |

---

## 11. UI/UX Design System & Offline Edge Rules

### 11.1 Modular UI/UX Architecture
* **Dynamic Navigation Shell:** Both **POS Till** and **Admin Portal** render navigation items dynamically from `tenant_active_modules`. Inactive modules never clutter the interface.
* **In-App Operqon App Store:** Clean tile marketplace inside Admin/Operqon showing PKR pricing badges, dependency auto-bundling prompts, 1-click **"Start 14-Day Free Trial"**, and 3-step guided plugin wizards.
* **Dual-Environment Polarity:**
  * **Daylight High-Contrast Light Mode (`#F8FAFC` / `#059669` Emerald):** Used on POS Till, Admin, Waiter, and QR Guest for glare-free readability at sunny counters.
  * **High-Contrast Dark Slate Mode (`#0B1120`):** Used on KDS and Digital Menu Boards to prevent eye fatigue in hot kitchens.
* **Typography & Touch Ergonomics:** **Inter / Plus Jakarta Sans** + **Noto Nastaliq Urdu** (≥18px bold on KDS); `tabular-nums` for all monetary values and timers; minimum **48×48 px** touch targets (64×64 px for Pay/Bump buttons).

### 11.2 Offline Edge Bridge & Conflict Resolution
* **LAN Continuity:** POS Till, KDS, and Waiter execute locally via the **Local Edge Bridge** during internet drops using pre-synced menu, tax, and customer snapshots.
* **Guardrails & Reconnect Sync:** Online-only tenders fail closed offline unless recorded via manual fallback with reference ID; offline Udhaar enforces a configurable **Offline Credit Buffer Cap** (e.g., Rs 5,000). On reconnect, outbox events replay idempotently in causal order (`Shift → Orders → Payments → Stock → Close-Z`), flagging temporary negative stock or offline credit breaches as manager audit alerts without blocking historical order sync.

---

## 12. Phased Execution & Rollout Gates

* **Gate 1 — Core + Pilot Modules (Immediate Priority):**
  * Finalize `tenant_active_modules` feature-gating middleware + Operqon toggle UI; complete sandbox verification for **PRA e-IMS (P-01)** and **Easypaisa (P-05)**; deploy **Thin Core + M-01 (KDS) + M-02 (Tables)** to **2–3 pilot restaurants** for 14 consecutive days of zero-intervention Close-Z validation.
* **Gate 2 — High-Demand Operational Add-Ons (v3.1 Core):**
  * Release **M-04 (Recipe & Mandi Stock)**, **M-05 (Combos)**, **M-03 (`n_way`/`by_seat` Split)**, **M-08 (Owner Pulse)**, **M-14 (Review Interceptor)**, and **Enhanced KDS** features into the Operqon App Store.
* **Gate 3 — Omnichannel, Workforce & Fiscal Ecosystem (v3.2):**
  * Release **M-06 (Rider Dispatch)**, **M-07 (Corporate Khata)**, **M-09 (QR Self-Checkout)**, **M-10 (Aggregator Hub)**, **M-11 (Direct Webstore)**, **M-12 (Roster & Peshgi Payroll)**, **M-13 (Digital Menu Board)**, and **P-02/P-03 (FBR/SRB/KPRA)**.
* **Gate 4 — Enterprise, AI & International Scale (v3.3+):**
  * Release **E-01 through E-08** (*WhatsApp AI Bot, Central Kitchen, Franchise Royalty, Dark Kitchen, Catering, Scale IoT, Auto-PO, LAN Mesh*) and **P-09 (ZATCA / GCC Tax)** based on chain and export demand.