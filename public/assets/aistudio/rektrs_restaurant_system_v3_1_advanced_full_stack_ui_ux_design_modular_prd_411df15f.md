# Rektrs Restaurant System (v3.1) — Advanced Full-Stack UI/UX Design & Modular PRD

**Master Product & Design Specification · v3.1 · 11 December 2026**
Owner: Asad Ahmad (Founder & CEO, Rektrs (Private) Limited)
Design Bar: Behance / Dribbble Modern SaaS & Touch-POS Ergonomics (`@rektrs/ui` Design System)
Architecture: Thin Core (Free/Base) + À La Carte Feature Modules (`M-01`–`M-14`) + BYOC Plugins (`P-01`–`P-09`) + Enterprise Suite (`E-01`–`E-08`)
Sources of truth: `contracts/` (schema + events, **v2.11+**), `SUPERVISION.md` (rulings R-10…R-50+), `PROTOCOLS.md`. Where this document and the contracts disagree, **the contracts win**.

## 1. Executive Vision & Modular Philosophy

**Rektrs Restaurant System** is a multi-tenant restaurant POS & vertical ERP SaaS built for Pakistan and expandable to GCC/international markets (UAE, Saudi Arabia, UK). Owned end-to-end by Rektrs — never resold or white-labelled — one codebase serves cafes, dhabas, QSRs, fine-dining venues, cloud/dark kitchens, catering operators, and multi-branch franchises with strict PostgreSQL Row-Level Security (RLS).

Instead of forcing every restaurant into a bloated monolithic plan, **Rektrs v3.1** operates like **Shopify / Odoo for Restaurants**:

* **Thin Core (Free / Base Tier):** Every tenant starts with a rock-solid, zero-bloat core POS (Till billing, multi-tender checkout, basic menu, sequential shift management, blind Z-report, basic udhaar, and double-entry accounting).

* **Self-Serve Activation via Operqon App Store:** Owners browse operational modules and external plugins in Admin/Operqon, toggle on *only* what their business uses, and pay transparently per active module/branch.

* **Zero-Code Feature Gating & Dynamic UI Rendering:** Every module declares a strict capability manifest (`module_id`, `tier`, `billing_model`, `dependencies`, `permissions`, `ledger_hooks`, `ui_slots`). When disabled, API endpoints fail closed (`403/409 MODULE_NOT_ACTIVE`) and UI navigation slots disappear completely—keeping staff interfaces 100% clutter-free.

**The one-line pitch:** *Apna POS khud design karein — sirf unhi features aur integrations ke paise dein jo aapka restaurant waqai istemal karta hai, internet band ho to bhi.*

## 2. `@rektrs/ui` Foundational Design System (Behance Case-Study Standard)

Designed for high-speed touch precision, zero visual fatigue across 14-hour restaurant shifts, and crystal-clear financial hierarchy.

### 2.1 Dual-Environment Color Polarity & Semantic Tokens

Every operational surface loads the theme calibrated for its physical lighting environment:

| Token Role | Daylight Mode (`POS Till`, `Admin`, `Waiter`, `QR Guest`, `Webstore`) | High-Contrast Dark Mode (`KDS`, `Menu TV`, `Night Shift`) | Usage Rule | 
| ----- | ----- | ----- | ----- | 
| **Canvas Background** | `#F8FAFC` (Cool Alabaster) | `#0B1120` (Deep Obsidian Slate) | Main viewport background; zero glare under counter LEDs | 
| **Elevated Surface** | `#FFFFFF` (`1px solid #E2E8F0`) | `#111827` (`1px solid #1F2937`) | Item tiles, cart panel, KDS ticket cards | 
| **Primary Brand / CTA** | `#059669` (Rektrs Emerald) | `#10B981` (Luminous Emerald) | `Charge`, `Send to Kitchen`, `Bump Order`, `Activate` | 
| **Primary Text** | `#0F172A` (Slate 900) | `#F9FAFB` (Gray 50) | Item names, totals, headers (WCAG AAA contrast ≥ 12:1) | 
| **Secondary / Muted** | `#475569` (Slate 600) | `#9CA3AF` (Gray 400) | Modifiers, timestamps, SKU codes | 
| **Warning / Aging** | `#D97706` / `#FEF3C7` | `#F59E0B` / `#451A03` | KDS 8–15 min ticket age, `STOCK_LOW`, Offline Queue | 
| **Danger / Critical** | `#DC2626` / `#FEE2E2` | `#EF4444` / `#450A0A` | KDS >15 min overdue, Voids, `86 / Sold Out`, Fraud Alerts | 
| **Info / Sync / Digital** | `#2563EB` / `#DBEAFE` | `#3B82F6` / `#172554` | Card/Wallet 8% tax badge, Occupied tables, Rider active | 

### 2.2 Typography, Multilingual Script & Numeric Precision

* **Latin UI & Headings:** `Plus Jakarta Sans` (600/700 weights for headers and card titles) paired with `Inter` (400/500/600 for dense tables, receipts, and forms).

* **Urdu / Arabic Kitchen & Receipt Script:** `Noto Nastaliq Urdu` & `Noto Sans Arabic` (minimum `18px–22px Bold`, line-height `1.6` on KDS cards so tandoor/BBQ chefs read modifiers effortlessly from 4 feet away).

* **Tabular Financial Numerals:** Every PKR amount, tax breakdown, denomination count, and countdown timer enforces `font-variant-numeric: tabular-nums` so numbers align vertically with zero horizontal jitter during live updates.

### 2.3 Touch Ergonomics & Micro-Interactions

* **Touch-Target Minimums:** **48×48 px** minimum hit area on all interactive controls; **64×64 px** on primary checkout, numpad, and KDS bump actions; minimum **8 px** gutter between adjacent buttons to prevent fat-finger mis-taps during peak rush.

* **3-Tap Checkout Rule:** Standard counter order → modifier selection → cash/digital settlement completes in ≤3 taps with zero keyboard typing.

* **Audio & Haptic Feedback:** Crisp `120ms` beep on barcode scan; 4 distinct KDS audio chimes (*New Ticket*, *Priority Rush*, *Order Modified Diff*, *Void After Fire*); subtle amber pulse on LAN offline fallback.

* **Zero-Typing Rule (R-10):** Live service screens forbid free-text typing—denomination chips, modifier pills, reason tags, and visual pickers are used everywhere.

## 3. Menu-by-Menu Navigation Architecture (Dynamic Module Shell)

Every surface renders its navigation items dynamically at runtime from `GET /api/v1/session/context` (`role` + `tenant_active_modules`). Inactive modules never appear in the UI.

### 3.1 POS Till App — Left Rail & Top Utility Bar

* **Top System Pill Bar (Persistent across all screens):**

  1. `Sync Pill`: `● Cloud & Edge Synced` (Green) | `▲ LAN Offline (4 Queued)` (Amber)

  2. `Fiscal Pill`: `PRA e-IMS: Ready` (Green) | `FBR: Queued (1)` (Amber)

  3. `Shift Pill`: `Shift #14 · Cashier: Ali`

  4. `Quick Lock`: 1-tap PIN screen lock (`R-16`).

* **Left Vertical Icon Rail (`72px` wide — touch-friendly):**

  1. **Register / Till** *(Core — Always Visible)*

  2. **Parked / Held Orders** *(Core — Badge count e.g. `3`)*

  3. **Floor & Tables** *(Visible only if `M-02` active)*

  4. **Delivery & Riders** *(Visible only if `M-06` active — Badge shows active riders)*

  5. **Aggregator Orders** *(Visible only if `P-08` or `M-10` active — Badge shows incoming Foodpanda/Yango)*

  6. **Mandi Quick-Buy** *(Visible only if `M-04` active — Petty-cash purchase shortcut)*

  7. **Cash Drawer (Pay-In / Out)** *(Core — Permission-gated)*

  8. **X / Z-Report & Close** *(Core — Blind Close trigger)*

### 3.2 Admin & Owner Portal — Categorized Sidebar Menu

1. **Live Command:**

   * `Dashboard & Owner Pulse` *(Core + `M-08` Fraud Alerts)*

   * `Live Z-Reports & Shift History` *(Core)*

2. **Menu & Pricing:**

   * `Categories & Items (86 Control)` *(Core)*

   * `Modifiers & Prep Stations` *(Core + `M-01`)*

   * `Combo Meals & Happy Hours` *(Visible if `M-05` active)*

   * `Digital Menu TV Boards` *(Visible if `M-13` active)*

3. **Operations & Inventory:**

   * `Floor Plan & Reservations` *(Visible if `M-02` active)*

   * `Recipes, Stock & Mandi Purchases` *(Visible if `M-04` active)*

   * `Wastage & Staff Meals Log` *(Visible if `M-04` active)*

   * `Delivery Zones & Riders` *(Visible if `M-06` active)*

4. **Customers & Channels:**

   * `Customers & Udhaar Khata` *(Core)*

   * `Corporate Monthly Accounts` *(Visible if `M-07` active)*

   * `QR Self-Checkout & Direct Webstore` *(Visible if `M-09` or `M-11` active)*

   * `Aggregator Hub (Foodpanda / Yango)` *(Visible if `M-10` active)*

   * `NPS & Review Interceptor` *(Visible if `M-14` active)*

5. **Accounting & Fiscal:**

   * `Double-Entry Journals & COA` *(Core)*

   * `Tax Reports (PRA 16%/8%, FBR, WHT)` *(Visible if `P-01..03` active)*

6. **Team & Payroll:**

   * `Staff, Roles & PINs` *(Core)*

   * `Shift Roster, Geo-Attendance & Peshgi Payroll` *(Visible if `M-12` active)*

7. **Enterprise & Chain** *(Visible only if `E-01..08` active)*:

   * `WhatsApp AI Bot Logs (E-01)` · `Central Kitchen Transfers (E-02)` · `Franchise Royalties (E-03)` · `Dark Kitchen Brands (E-04)` · `Catering Events (E-05)`

8. **Operqon App Store & Plugins:**

   * `Modules Marketplace (M-01..14 / E-01..08)` · `Integrations & Wizards (P-01..09)` · `Subscription & Billing`

## 4. Screen-by-Screen & Feature-by-Feature UI/UX Blueprint (24 Core & Modular Screens)

### Group A: Auth, Shifts & Core POS Till (`Core` + `M-03`, `M-05`, `P-01..06`)

#### Screen 01: Dual-Mode Authentication Screen (`Core`)

* **Layout:** Split 50/50 card on neutral slate canvas.

* **Left Panel (Cashier / Waiter / Chef):** Device Branch header (`Branch: Gulberg III`) + oversized numeric PIN pad (`0–9`, `Clear`, `Enter`) with 6 dot indicators. Failed attempts show remaining tries (`3 of 5 attempts left — 15m lock after 5`).

* **Right Panel (Owner / Manager):** Single high-contrast button **`Sign in with Rektrs ID`** (redirects to Keycloak OIDC; PIN pad explicitly rejects manager PINs per R-16).

#### Screen 02: Open Shift & Opening Float Screen (`Core`)

* **Layout:** Centered modal card (`480px`). Displays auto-assigned sequential **`Shift #15`** badge, Till terminal name, quick preset float chips (`Rs 0`, `Rs 5,000`, `Rs 10,000`, `Custom`), and primary CTA **`Open Shift & Start Billing`**.

#### Screen 03: POS Till Main Selling Workspace (3-Zone Landscape Grid — `Core`)

```
+---------------------------------------------------------------------------------------------------+
| [● Synced] [PRA: Ready] [Shift #15 · Ali]          [Search / Scan Barcode...            ] [Lock] |
+--------+-------------------------------------------------------------+----------------------------+
|  RAIL  |  QUICK KEYS: [Zinger] [2pc Broast] [1.5L Coke] [Naan]       | [Dine-In v] [Table 04 v]   |
|        |  CATS: [All] [Burgers] [BBQ] [Karahi] [Deals*] [Drinks]     | [Customer / Khata +]       |
| [Till] | +-------------+ +-------------+ +-------------+ +---------+ |----------------------------|
| [Hold] | | Zinger Brgr | | Mighty Brgr | | Malai Boti  | | 86 LOCK | | 1x Zinger Burger    Rs 550 |
| [Tbls] | | Rs 550      | | Rs 790      | | Rs 920      | | SOLD OUT| |   + Extra Cheese    Rs  80 |
| [Ridr] | +-------------+ +-------------+ +-------------+ +---------+ |   - No Mayo                |
| [Mndi] | +-------------+ +-------------+ +-------------+ +---------+ | 2x Garlic Naan      Rs 160 |
| [Cash] | | Deal 1*     | | Chicken Kar | | Mint Marg.  | | Fries   | |----------------------------|
| [Z-Cl] | | Rs 1,450    | | Rs 1,800    | | Rs 280      | | Rs 250  | | Subtotal:          Rs  790 |
|        | +-------------+ +-------------+ +-------------+ +---------+ | Est. Tax (16%/8%): Rs  126 |
|        |                                                             | [Send Kitchen] [Pay Rs 916]|
+--------+-------------------------------------------------------------+----------------------------+

```

* **UX Mechanics:**

  * **86 / Sold-Out Tile:** Desaturated grayscale card with diagonal red `SOLD OUT` ribbon; tapping is disabled.

  * **Barcode Search:** Always holds focus when no modal is open; scanning an EAN barcode adds `qty + 1` with a green flash toast and immediately clears the input for the next scan.

  * **Cart Line Gestures:** Inline `[ − ] 2 [ + ]` steppers; swipe-left reveals `[Discount]` and `[Void]` (triggers Manager PIN modal on void).

#### Screen 04: Slide-Over Modifier & Combo Deal Drawer (`Core` + `M-05`)

* **Layout:** Right-anchored slide-over (`440px`) dimming the center grid.

* **Sections:**

  1. **Required Modifier Group** (e.g., *Spice Level — Pick 1*): Pill buttons (`Mild`, `Regular`, `Tez Mirch`) with a red `Required` badge that turns green `✓` upon selection.

  2. **Combo Deal Slots (`M-05`):** Accordion steps (*Step 1: Choose 2 Burgers*, *Step 2: Choose 1.5L Drink*, *Step 3: Choose Side*) showing live `+Rs` upcharge tags on premium swaps.

  3. **Sticky Footer:** **`Add to Cart — Rs 1,450`** stays disabled (`opacity: 0.4`) until all `min` rules are satisfied.

#### Screen 05: Split-Check Interactive Modal (`M-03`)

* **Top Segmented Tabs:** **`By Item`** | **`By Seat`** | **`N-Way Equal`**

* **By Item View:** Left column shows original order items with fractional split buttons (`1/2`, `1/3`, `Move →`); right columns show `Guest 1 Bill`, `Guest 2 Bill` cards with live subtotals.

* **By Seat View:** Auto-groups items by `Seat 1`, `Seat 2`, `Seat 3` pills with drag-and-drop reassignment.

* **N-Way View:** Stepper (`2` to `12` guests) displaying exact paisa division (e.g., `Guest 1: Rs 333.34` \[includes +1 paisa remainder\], `Guest 2: Rs 333.33`, `Guest 3: Rs 333.33`) and per-guest **`Pay Now`** triggers.

#### Screen 06: Multi-Tender & Dual-Tax Checkout Sheet (`Core` + `P-01..P-06`)

* **Dynamic Tax Banner (Top):** Displays live PRA dual-tax calculation:

  * Selecting **`CASH`** updates total with **16% Tax** (`Rs 1,160`).

  * Selecting **`CARD` / `JAZZCASH` / `EASYPAISA` / `RAAST`** dynamically recalculates total with **8% Tax** (`Rs 1,080`) and highlights *"Saved Rs 80 via Digital Payment!"*.

  * **Mixed Split Payment:** Adding `Rs 500 Cash` + `Remaining Card` computes proportional 16% on the cash portion and 8% on the card portion automatically.

* **Left Column (Tender Picker & QR):** Touch buttons for `Cash`, `Card`, `Raast QR`, `JazzCash`, `Easypaisa`, `Udhaar Khata`, `Gift Card`. Selecting `Raast` or `JazzCash` renders an instant scannable **Dynamic QR Code** with live webhook spinner (`Waiting for customer payment...`).

* **Right Column (Denomination Chips & Change):** Preset PKR notes (`Rs 500`, `Rs 1,000`, `Rs 5,000`, `Exact`), numeric keypad, applied tender lines list, and oversized emerald **`Change Due: Rs 340`** box.

#### Screen 07: Blind Close-Z & Variance Audit Screen (`Core`)

* **Step 1 (Blind Count):** Grid of PKR denominations (`5000`, `1000`, `500`, `100`, `50`, `20`, `10`, `Coins`) with `+ / −` and direct count inputs. **Expected cash is completely hidden (R-19/R-27).**

* **Step 2 (Variance & Seal):** Displays Variance (`Rs 0` green check, or `-Rs 250` amber alert). If variance ≠ 0, displays mandatory **Reason Chips** (`Mandi Petty Cash Unlogged`, `Change Error`, `Shortage — Manager Review`) before enabling **`Seal Shift & Post Z-Journal`**.

### Group B: Kitchen Display System (`M-01` KDS & Expo)

#### Screen 08: Station Kanban & All-Day Production Counter (`M-01`)

```
+---------------------------------------------------------------------------------------------------+
| STATION: [Expo (All)] [Grill (6)] [Tandoor (4)] [Fryer (3)]   ALL-DAY: Zinger: 14 | Fries: 22     |
| PINGS:   [Need Naan!] [Runner @ Expo!] [Batch Mode: ON]       [Printer: Online]   [Close SOP]     |
+--------------------------+--------------------------+--------------------------+------------------+
| #104 · T-06 (Dine-In)    | #105 · FOODPANDA         | #106 · DELIVERY          | #107 · T-02      |
| 03:42 [EMERALD] · Ali    | 11:18 [AMBER]            | [HOLD FOR RIDER]         | 16:05 [RED PULSE]|
|--------------------------|--------------------------|--------------------------|------------------|
| 2x Zinger Burger         | 1x Family Deal           | 2x Chicken Karahi        | 1x Beef Burger   |
|   [TEZ MIRCH / تیز مرچ]  |   (Prep Sync: 02:10)     |   [NO GINGER / ادرک نہیں] |   ~~Reg~~ -> WELL|
|   [NO MAYO]              | 2x Fries (Firing Now)    |                          |   [ACK CHANGE!]  |
| 4x Tandoori Roti         |                          |                          |                  |
| [      BUMP ORDER      ] | [      BUMP ORDER      ] | [   WAITING FOR RIDER    ] | [  BUMP ORDER  ] |
+--------------------------+--------------------------+--------------------------+------------------+

```

* **Key UX Mechanics:**

  * **Urdu + Visual Icon Badges:** High-contrast pills (`Red` = Extra Spicy / تیز مرچ, `Amber` = No Onion / پیاز نہیں, `Purple` = Allergy Alert).

  * **Modification Diff-Highlight:** Amended items pulse yellow with strikethrough diffs (`~~Reg~~ → WELL DONE`) and require tapping **`ACK CHANGE!`** before bumping.

  * **Batch-Cook Mode:** Toggling `Batch Mode: ON` highlights matching items across all cards with a shared colored border (e.g., `Total Active Zingers: 6`).

#### Screen 09: Expo Bagging Verification Checklist Modal (`M-01`)

* Triggered when bumping any `TAKEAWAY`, `DELIVERY`, or `FOODPANDA` ticket on the Expo screen.

* Displays large touch checkboxes generated from the order's condiments/packaging rules (`[✓] 2x 345ml Drinks Included`, `[✓] 3x Garlic Mayo Dips Packed`, `[✓] Tissues & Cutlery Added`). Button **`Confirm Bag & Print Delivery Sticker`** unlocks only when all boxes are checked.

#### Screen 10: Shift-End Kitchen Hygiene & Shutdown Checklist (`M-01`)

* Triggered before Close-Z when KDS module is active: 4-item toggle checklist (`Deep Fryer Oil Filtered`, `Chiller Temp Logged (<4°C)`, `Gas Main Valve Closed`, `Exhaust Hood Off`) + **Head Chef 4-Digit PIN Sign-Off**.

### Group C: Dine-In Floor, Waiter & Hostess (`M-02` + `M-09`)

#### Screen 11: Interactive Floor Plan & Table Action Bottom-Sheet (`M-02`)

* **Floor Canvas:** Pan/zoom floor map with `Ground Floor`, `Rooftop`, `Family Hall` tabs. Tables show shape, capacity, live timer (`38m`), and status color (`Mint` = Free, `Blue` = Occupied, `Amber Pulse` = Food Ready at Expo, `Purple` = Billed).

* **Table Action Sheet (Bottom Drawer on Tap):** Displays `Table T-04 · Guests: 4 · Bill: Rs 3,420`, **Green Banner `QR Guest Waiting Approval — [Approve Table]`** (1-tap unlocks diner's phone without PIN), and Action Grid: **`Add Items`**, **`Fire Course 2`**, **`Move Table`**, **`Split Check`**, **`Print / Send Bill`**.

#### Screen 12: Hostess Waitlist Queue & Lobby TV Screen (`M-02`)

* **Hostess Tablet:** Quick-add bar (`Name`, `Phone`, `Party Size: 2 | 4 | 6 | 8+`) + live queue list with **`Notify via WhatsApp`** button (sends *"Your table is ready"* via Sendqon) and **`Seat Now`** table assignment.

* **Lobby TV Mode:** Dark-mode big-screen display showing `Now Seating` (Green) and `Up Next (Est. 10m)` without exposing customer phone numbers.

### Group D: Delivery Dispatch, Mandi Stock & Corporate Khata (`M-04`, `M-06`, `M-07`)

#### Screen 13: Call-Center Intake & Rider Dispatch Console (`M-06`)

* **Left Pane (Unassigned Delivery Orders):** Shows order #, area/zone (`DHA Phase 5 — 4.2 km — Fee Rs 150`), payment mode (`COD Rs 2,150` vs `Paid Online`), and KDS prep status.

* **Right Pane (Active Riders Board):** Cards per rider (`Rider: Usman`, `Status: Available`, `Opening Float: Rs 2,000`, `COD Held: Rs 4,300`). Tapping **`Assign & Dispatch`** sends order details + Google Maps pin to the rider's WhatsApp.

* **End-of-Shift Rider Settlement Modal:** Displays `Opening Float (2,000) + Total COD Collected (6,450) = Expected Cash (8,450)` with 1-click **`Settle Rider Cash`** before Close-Z unlocks.

#### Screen 14: Quick Mandi Petty-Cash Purchase & Wastage Screens (`M-04`)

* **Quick Mandi Purchase Modal (Till Shortcut):** Select raw ingredient (`Chicken Breast`, `Tomatoes`, `Cooking Oil`), enter `Qty (kg/ltr)` + `Total Cash Paid (Rs)`, and tap **`Save & Deduct Till Cash`** (updates stock moving-average cost + logs till Pay-Out simultaneously).

* **Wastage & Staff Meal Screen:** Select `Wastage / Spoilage` or `Staff Meal`, pick items/ingredients, select reason (`Burnt`, `Expired`, `Staff Lunch`), and authorize with **Manager PIN** (posts to separate expense account, preserving COGS accuracy).

#### Screen 15: Corporate Khata & Monthly Statement Screen (`M-07`)

* **Company Profile View:** Company name (`Systems Limited — Lahore`), Credit Limit (`Rs 200,000`), Current Unbilled Balance (`Rs 84,500`), Authorized Employees list with daily meal caps, and 1-click **`Generate Monthly Consolidated Invoice (PDF + WhatsApp)`**.

### Group E: Guest-Facing Digital Surfaces (`M-09`, `M-11`, `M-13`, `M-14`)

#### Screen 16: QR Guest Ordering & Scan-to-Pay Self-Checkout (`M-09`)

* **Mobile Viewport (`390px`):** Sticky header (`Restaurant Logo` + `Table T-04` + `Live Total: Rs 2,450`), high-res menu cards, collaborative live table cart (`Added by Seat 1`, `Added by You`), horizontal **Upsell Carousel** (*"Add Garlic Mayo Dip — Rs 80"*), and **Self-Checkout Drawer** with tip chips (`0%`, `5%`, `10%`), Split Bill toggle, and 1-tap **`Pay via Raast / JazzCash / Easypaisa / Card`**.

#### Screen 17: Branded Direct Ordering Storefront (`M-11`)

* Mobile-first e-commerce web app (`order.restaurant.com`) featuring Delivery Address Pin selector (auto-calculates zone delivery fee), active **Combo Deals** banner, Loyalty Cashback wallet badge (*"You have Rs 250 cashback!"*), and zero-commission checkout.

#### Screen 18: Digital Menu Board TV Layout (`M-13`)

* `16:9` 4K/1080p landscape grid with 3–4 promotional columns, animated featured combo spotlight, automatic daypart theme switching (`Breakfast 7–11 AM` → `Lunch Deals` → `Dinner BBQ`), and real-time removal of `86 / Sold Out` items.

#### Screen 19: Post-Meal WhatsApp / Web Rating & Review Interceptor (`M-14`)

* **Interactive Prompt:** *"Shukriya! Aaj ka khana aur service kaisi rahi?"* with 3 oversized emoji buttons: `😍 Zabardast` | `😐 Theek Tha` | `😞 Masla Tha`.

* **Branching UX:** `😍` opens direct **Google Maps 5-Star Review** link; `😐` or `😞` opens a private feedback form, triggers an instant **Red Alert** on the Manager's phone, and issues an auto-redeemable *"Free Dessert on Next Visit"* WhatsApp voucher.

### Group F: Owner Pulse, Workforce, Aggregators & Enterprise (`M-08`, `M-10`, `M-12`, `P-01..09`, `E-01..08`)

#### Screen 20: Owner Mobile Pulse & Anti-Fraud Telemetry (`M-08`)

* **KPI Cards:** `Today Net Sales (Rs 184,500 · +12%)`, `Cash vs Digital (58% / 42%)`, `Avg Ticket Time (11m 20s)`, `Open Tables (14/22)`.

* **Live Anomaly & CCTV Feed:** Chronological feed of high-risk events (`Void Rs 3,200 · Cashier Bilal`, `No-Sale Drawer Open · 10:14 PM`, `Bill #88 Open >50 mins`) with **`View CCTV Bookmark`** and **`Call Branch`** buttons.

#### Screen 21: Operqon À La Carte App Store & Guided Plugin Wizard

* **Marketplace Grid:** Filterable tabs (`All`, `Operations M-01..14`, `Tax & Payments P-01..09`, `Enterprise E-01..08`). Each card displays module icon, PKR monthly price, `Active` / `14-Day Free Trial` toggle, and automatic **Dependency Bundle Prompt** (e.g., *"Requires Sendqon P-07 — Activate Both"*).

* **3-Step Plugin Wizard Drawer:** `Step 1: Copy Keys from PRA/JazzCash Portal (with visual guide)` → `Step 2: Paste Credentials & Click [Test Connection]` → `Step 3: Green Verified Badge & Go Live`.

#### Screen 22: Unified Aggregator Hub Matrix (`M-10`)

* Matrix table with Menu Items as rows and Channels (`POS Till`, `Foodpanda`, `Krave Mart`, `Yango Food`, `Direct Web`) as columns—allowing bulk price adjustments, 1-toggle global `86 / Sold-Out` sync, and per-channel `Busy / Pause 30m` switches.

#### Screen 23: Staff Roster, Geo-Selfie Attendance & *Peshgi* Payroll (`M-12`)

* **Weekly Shift Grid:** Drag-and-drop shift blocks (`Morning 10–6`, `Evening 6–2`) per staff member.

* **Staff Clock-In Screen:** Camera selfie capture + GPS radius check (`Within 50m of Gulberg Branch ✓`).

* **Monthly Payroll Ledger Table:** Columns for `Base Salary`, `Overtime (+)`, `Tip Pool Share (+)`, `Late Fines (−)`, `Peshgi / Cash Advances (−)`, and `Net Payable PKR` with 1-click payslip WhatsApp dispatch.

#### Screen 24: Enterprise Chain & Next-Gen Views (`E-01` to `E-08`)

* **WhatsApp AI Order Monitor (`E-01`):** Split view showing customer's Urdu voice-note transcript on left and parsed structured order + payment link status on right.

* **Central Kitchen Dispatch (`E-02`):** Branch requisition queue → Digital Dispatch Challan → Receiving branch GRN barcode confirmation.

* **Franchise Royalty Rollup (`E-03`):** Multi-franchisee leaderboard showing Gross Sales, Auto-Calculated Royalty (`5%`), Marketing Fund (`2%`), and invoice payment status.

* **Dark Kitchen Brand Switcher (`E-04`):** Color-coded brand badges on POS/KDS tickets (`[NASHTA EXPRESS]`, `[BIRYANI HUB]`) sharing one kitchen inventory pool.

* **Catering Event Planner (`E-05`):** Calendar view with per-head menu calculator, installment payment tracker, and bulk kitchen prep sheet export.

* **Kitchen Scale Portion Gauge (`E-06`):** Live weight bar on KDS prep screen (`Target: 180g ± 5g` → turns green at `182g`, red warning at `215g`).

## 5. Master Modular Catalog (`Core` + `M-01..14` + `P-01..09` + `E-01..08`)

### 5.1 Layer 1: Rektrs Thin Core (FREE / Included for Every Tenant)

* **Identity & Security:** Rektrs ID (OIDC) for Owners/Managers; 600k-PBKDF2 Staff PIN login for Cashiers (R-16); PostgreSQL RLS tenant isolation; immutable `audit_log`. **LIVE**

* **Shifts & Blind Close-Z:** Sequential per-till `Shift #N` (R-34); opening float; X-report; blind Close-Z with denomination counting & variance reasons (R-19/R-27); empty-shift Z-journal (R-28). **LIVE**

* **Core POS Till & Base Menu:** Counter (`TAKEAWAY`) billing, category/item grid, persistent barcode search, hold/recall orders, line/bill discounts, branch price overrides, required/optional modifiers, instant 86 toggle, 58/80mm thermal receipts. **LIVE / BUILT**

* **Multi-Tender & Basic Udhaar:** Cash (with change), external Card terminal recording, Gift Card redemption, split-tender payments, individual customer credit limits (`existing_due + new_due ≤ limit`), standalone due collection. **LIVE / BUILT**

* **Double-Entry Accounting & LAN Outbox:** Balanced Close-Z journal posting (`SUM(debit) = SUM(credit)` in integer minor units), daily Z-report, single-terminal offline queue via Edge Bridge. **LIVE / BUILT**

### 5.2 Layer 2: À La Carte Operational Modules (`M-01` to `M-14`)

* **M-01 — KDS & Smart Prep (Per Screen/Station):** Multi-station routing, Prep-Time Sync, All-Day counter, 5s undo, Urdu/Roman Urdu & icon modifier badges, modification diff-highlights with acknowledge tap, batch-cook grouping, `HOLD_FOR_RIDER` handover trigger, Expo bagging checklist, station intercom pings, USB foot-pedal bump, and shift-end kitchen hygiene sign-off.

* **M-02 — Dine-In Floor, Tables & Reservations (Per Branch):** Interactive floor plan, live table states, in-place table moves, reservation overlap detection, Waiter Mobile App, and Hostess Waitlist TV with WhatsApp alerts.

* **M-03 — Advanced Check Splitting (Flat/Bundled):** `by_item` with fractional qty (**LIVE**), `by_seat` (**QUEUED**), and `n_way` equal split with remainder-paisa allocation and independent per-guest tax calculation (**NEW**).

* **M-04 — Recipe Inventory, Wastage & Mandi Purchasing (Per Branch):** Recipe-level ingredient depletion (items/modifiers/combos) driving Z-report COGS, stock counts, `STOCK_LOW` alerts, Manager-PIN approved Wastage/Staff Meals posted to separate expense accounts, and single-screen **Quick Mandi Petty-Cash Purchase**.

* **M-05 — Combo Meals, Deals & Happy-Hour Pricing (Flat Monthly):** Fixed/tiered Combo/Bundle engine with dynamic sub-item selection and multi-item recipe depletion, scheduled Happy-Hour pricing, and secondary customer display.

* **M-06 — In-House Delivery Dispatch & Call-Center (Per Branch/Rider Pack):** Caller-ID customer lookup, rider dispatch console with WhatsApp + Google Maps pin, rider cash float & COD settlement blocking Close-Z until reconciled, radius/zone delivery fees, and channel-based auto-packaging depletion.

* **M-07 — Corporate Khata & Monthly Invoicing (Flat Monthly):** Corporate accounts with employee sub-profiles, department spend caps, consolidated Monthly Corporate Invoices, and WHT tracking.

* **M-08 — Owner Live Pulse & Anti-Fraud Telemetry (Flat Monthly):** Mobile owner dashboard + instant WhatsApp/push alerts for high-value voids, repeated No-Sale drawer opens, bills open >45 mins, unusual discounts, Z-report digests, and CCTV/NVR event webhooks.

* **M-09 — QR Table Ordering & Self-Checkout (Per Branch/Table Tier):** Dual-unlock table QR (4-digit PIN or 1-tap Waiter Approval), shared live table cart, smart add-on upsells, and Scan-to-Pay via Raast/JazzCash/Easypaisa/Card with tip selection.

* **M-10 — Aggregator Hub (Unified Delivery Bridge):** Centralizes Foodpanda, Krave Mart, and Careem/Yango Food intake, 1-click global price/86 sync, store busy toggles, and per-platform commission ledger entries.

* **M-11 — Branded Direct Ordering Storefront (Flat Monthly — 0% Commission):** Tenant-branded mobile ordering website (`order.yourrestaurant.com`) synced with POS menu/stock/KDS, paired with Sendqon WhatsApp cashback prompts.

* **M-12 — Staff Shift Scheduling, Biometric Attendance & Smart Payroll (Per Staff Tier):** Weekly shift roster builder, geo-fenced selfie/biometric check-in, and automated monthly payroll deducting mid-month *peshgi* (salary advances) and adding digital tip-pool shares.

* **M-13 — Digital Menu Board (Per TV Screen):** Live-synced TV signage player updating prices, hiding 86 items, and switching layouts by daypart (Breakfast/Lunch/Dinner/Late-Night).

* **M-14 — Customer Feedback, NPS & Negative-Review Interceptor (Flat Monthly):** Automated post-bill WhatsApp rating prompt routing 4–5 star guests to Google Maps Reviews while intercepting 1–2 star feedback with an instant Manager Red Alert and recovery voucher.

### 5.3 Layer 3: External Integrations & Fiscal Plugins (`P-01` to `P-09` — BYOC)

* **P-01 — PRA e-IMS (Punjab Fiscal):** Cloud API (Bearer token, USIN idempotency) + local POS Component (`localhost:8524`) fallback; **Dual-Tax Engine (16% Cash / 8% Digital)** with proportional mixed-tender allocation. **BUILT**

* **P-02 — FBR POS (PRAL):** Federal fiscal invoicing & QR code printing on R-32 contract. **QUEUED**

* **P-03 — SRB / KPRA / BRA:** Sindh, KP, and Balochistan provincial fiscal plugins. **QUEUED**

* **P-04 — JazzCash Merchant:** Wallet/QR native tender, signed IPN, idempotent refunds. **BUILT + PG-Proven**

* **P-05 — Easypaisa Merchant:** Wallet payments & IPN dispatch reconciled to clearing ledger. **BUILT**

* **P-06 — Raast / PayFast:** Instant dynamic Raast QR generation across Till, Waiter, QR Guest, and Webstore. **QUEUED**

* **P-07 — Sendqon WhatsApp/SMS:** Tenant-owned WhatsApp/SMS for receipts, order-ready alerts, rider pins, udhaar reminders, owner alerts, and review prompts (durable webhook dedupe). **BUILT**

* **P-08 — Foodpanda Connector:** Direct Foodpanda order intake + outbound 86/menu sync. **BUILT / NEW**

* **P-09 — ZATCA Phase-2 (KSA) & GCC Tax:** Saudi ZATCA cryptographic e-invoicing & UAE/GCC VAT plugin for international expansion. **FUTURE**

### 5.4 Layer 4: Enterprise, AI & Next-Gen Suite (`E-01` to `E-08`)

* **E-01 — WhatsApp AI Order Bot:** Conversational Urdu/English text & voice-note ordering via Sendqon; parses items/address, sends auto-payment link, and fires paid orders directly to KDS.

* **E-02 — Central Kitchen (Commissary):** Branch-to-Central-Kitchen stock requisitions, Dispatch Challans, GRNs, and inter-branch transfer pricing/ledger accounting.

* **E-03 — Franchise & Royalty Engine:** Automated gross/net royalty calculation (`account 2101`), marketing fund splits, franchisor rollup dashboard, and automated monthly royalty invoicing.

* **E-04 — Dark Kitchen Multi-Brand:** Run multiple virtual brands from one physical kitchen/KDS/inventory pool with separate receipts and STRN/PNTN tax profiles.

* **E-05 — Event Catering & Banquet:** Per-head event booking calendar, advance token/installment receipts, bulk ingredient forecasting sheets, and post-event settlement.

* **E-06 — AI Forecasting & Kitchen Scale IoT:** 8-week trailing demand forecasting for morning prep lists, dynamic KDS queue throttling, **Visual Plating/Recipe Training Cards**, and Bluetooth/USB **Kitchen Scale Portion Control** + voice bump.

* **E-07 — Supplier B2B Auto-PO & Loyalty:** Automated WhatsApp/Email POs on `STOCK_LOW`, mobile supplier rate confirmation, phone-anchored **Loyalty Cashback Wallet**, and automated **Tip Pooling**.

* **E-08 — Multi-Terminal LAN Mesh (Zero SPOF):** Peer-to-peer primary election across local tills/tablets so offline LAN operation survives even if the main Edge Bridge terminal fails.

## 6. Offline Edge Bridge & Conflict Resolution Rules

1. **Local Execution:** POS Till, KDS, and Waiter execute locally on the restaurant LAN via the **Local Edge Bridge** during internet outages using pre-synced menu, tax, and customer snapshots stamped with monotonic local sequence UUIDs.

2. **Offline Guardrails:** Online-only tenders (Card terminal IPN, live JazzCash/Easypaisa push) fail closed offline unless recorded via manual fallback with reference ID; offline Udhaar enforces a configurable **Offline Credit Buffer Cap** (e.g., Rs 5,000 per customer).

3. **Deterministic Reconnect Sync:** Outbox events replay idempotently to Cloud PostgreSQL in causal order (`Shift → Orders → Payments → Stock → Close-Z`), flagging temporary negative stock or offline credit limit breaches as manager audit alerts without rejecting already-served orders.

## 7. Phased Delivery & Pilot Rollout Plan

* **Gate 1 — Core + Pilot Modules (Immediate Priority):**

  * Finalize `tenant_active_modules` feature-gating middleware + Operqon toggle UI; complete sandbox verification for **PRA e-IMS (P-01)** and **Easypaisa (P-05)**; deploy **Thin Core + M-01 (KDS) + M-02 (Tables)** to **2–3 pilot restaurants** for 14 consecutive days of zero-intervention Close-Z validation.

* **Gate 2 — High-Demand Operational Add-Ons (v3.1 Core):**

  * Release **M-04 (Recipe & Mandi Stock)**, **M-05 (Combos)**, **M-03 (`n_way`/`by_seat` Split)**, **M-08 (Owner Pulse)**, **M-14 (Review Interceptor)**, and **Enhanced KDS** features into the Operqon App Store.

* **Gate 3 — Omnichannel, Workforce & Fiscal Ecosystem (v3.2):**

  * Release **M-06 (Rider Dispatch)**, **M-07 (Corporate Khata)**, **M-09 (QR Self-Checkout)**, **M-10 (Aggregator Hub)**, **M-11 (Direct Webstore)**, **M-12 (Roster & Peshgi Payroll)**, **M-13 (Digital Menu Board)**, and **P-02/P-03 (FBR/SRB/KPRA)**.

* **Gate 4 — Enterprise, AI & International Scale (v3.3+):**

  * Release **E-01 through E-08** (*WhatsApp AI Bot, Central Kitchen, Franchise Royalty, Dark Kitchen, Catering, Scale IoT, Auto-PO, LAN Mesh*) and **P-09 (ZATCA / GCC Tax)** based on chain and export demand.