# Unified Franchise & Branch Pricing — Codebase Research & Design Note

**Date:** 2026-12-16  
**Scope:** Offline codebase research, architecture design, deterministic pricing resolution order, and configurable defaults for the Restu unified franchise/branch pricing system.

---

## 1. Current-State Codebase Findings (Verified `file:line` Evidence)

| Area | Current Implementation (`file:line`) | Verified Gaps Addressed by Unified Pricing |
|---|---|---|
| **Menu Items, Variants, Modifiers, Combos** | `src/types/rektrs.ts:L380–436` (`MenuItem.pricePaisa`, `happyHourPricePaisa`, `modifierGroups`, `isCombo`, `comboSlots`, `priceLevels`, `branchPrices`). | No central HQ price book inheritance, no variant/modifier/combo channel overrides, no effective-dated price schedules. |
| **Base Price Resolution** | `server/services/enterprise-ops.ts:L17–36` (`resolveMenuItemBasePricePaisa`: `priceLevels[level] -> happyHourPricePaisa -> branchPrices[branchName] -> pricePaisa`). | Flat map lookup keyed by branch display name; no Franchise-tier layer, no min/max guardrails, no approval workflow, no audit trail. |
| **POS Order Validation** | `server/services/order-validation.ts:L30–100` (`recomputeOrderItemsServerSide` calls `resolveMenuItemBasePricePaisa` and recomputes modifier surcharges server-side). | Does not consult centralized franchise/branch/channel price books and does not persist an immutable order price snapshot. |
| **Legacy Phase 30 Price-Book & Promos** | `server/services/pricebook-promo-engine.ts:L1–360`, `server/routes/pricebook-promo.ts:L1–90`, mounted at `/api/v1/pricebook-promo` (`server.ts:L8020–8025`). | Isolated store (`pricebook_promo`) requiring explicit `priceBookId`; single flat `adjustmentPct` + `overrides`; no HQ->Franchise->Branch precedence; no guardrails or approvals; no stacking precedence; not wired into POS checkout. |
| **Franchise & Branch Hierarchy** | `src/types/rektrs.ts:L1419–1431` (`FranchiseBranchConfig`: `id`, `branchCode`, `branchName`, `isFranchise`, `franchiseeName`, `royaltyPct`, `marketingFundPct`, `taxMode`), `server/services/franchise-boardroom-engine.ts:L1–110`. | Branch metadata exists, but no pricing permission scoping (`HQ_ADMIN` vs `FRANCHISE_MANAGER` vs `BRANCH_MANAGER`) or guardrail enforcement. |
| **Tax Engine (Inclusive vs Exclusive)** | `server/services/odoo-tax-engine.ts:L4–69` (`OdooTaxRule.rateBps`, `priceIncluded: boolean`, `channels`, `paymentModes`). | Tax-inclusive extraction and exclusive addition exist in Odoo tax rules, but were not unified with channel/branch price calculation, service charge, and rounding. |
| **Service Charge & GL Posting** | `server/services/pos-transaction-ledger.ts:L26,156`, `server/services/accounting-gl-engine.ts` (`AccountingPolicyConfig.serviceChargePolicy`, `postSaleJournal`). | GL expects exact integer paisa splits (gross sales, discounts, tax, service charge, delivery fee, rounding); pricing engine must emit balanced integer paisa totals. |
| **Delivery Fees & Online Ordering** | `server/services/loyalty-and-ordering.ts:L499–536`, `server/services/smart-delivery.ts`, `migrations/019:L228–243` (`delivery_zones`). | Delivery fees computed per zone/storefront, but no unified order-pricing breakdown combining channel menu pricing + promos + delivery fee + tax + rounding. |
| **Currency & Minor-Unit Rounding** | `src/utils/money.ts:L5–55` (`PKR`/`SAR`/`AED`/`GBP` = 100 minor units; `KWD`/`BHD` = 1,000 fils). | No configurable cash/invoice rounding rules (`NONE`, `NEAREST_100`, `NEAREST_500`, `NEAREST_1000`) or explicit `roundingAdjustmentPaisa` tracking for GL balance. |
| **Offline / LAN Behaviour** | `migrations/012` (`offline_lan_sync_log`), `server/services/offline-auth.ts`. | No signed, versioned, branch-scoped price-book bundle for deterministic offline POS price resolution. |

---

## 2. Canonical Pricing Resolution Order (7-Step Pipeline)

All monetary math uses **exact integer minor units (paisa/fils)** with `Math.round` (half-away-from-zero for positive integers) only at discrete percentage/rounding boundaries.

1. **Step 1 — Catalog Baseline (Backwards-Compatible Default):**
   - Start from `basePricePaisa` (caller-provided catalog `MenuItem.pricePaisa` or combo/variant base price). If no unified rules match, the resolved price equals `basePricePaisa` verbatim (100% backwards-compatible).
2. **Step 2 — HQ Master Price Book (`scope = 'HQ_MASTER'`, `channel = 'ALL'`):**
   - Most recently updated `ACTIVE` HQ rule whose `[effectiveFrom, effectiveTo]` window covers `atIso` for `targetType` + `targetId` (falling back to `CATEGORY` then `ALL`).
   - Applies `OVERRIDE`, `PERCENT_ADJUST`, `ABSOLUTE_ADJUST`, or `INHERIT`.
3. **Step 3 — Franchise Group Override (`scope = 'FRANCHISE'`, `channel = 'ALL'`):**
   - If `franchiseId` is supplied, applies matching `ACTIVE` (approved) effective-dated franchise rule (`INHERIT` keeps Step 2 price; `OVERRIDE` replaces; `PERCENT_ADJUST` / `ABSOLUTE_ADJUST` adjusts Step 2 price).
4. **Step 4 — Branch-Specific Override (`scope = 'BRANCH'`, `channel = 'ALL'`):**
   - If `branchId` is supplied, applies matching `ACTIVE` (approved) effective-dated branch rule on top of Step 3.
   - *Guardrail & Approval Rule:* When a `FRANCHISE_MANAGER` or `BRANCH_MANAGER` submits a rule whose effective price breaches the active guardrail band (`maxDiscountPct`, `maxMarkupPct`, `minPricePaisa`, `maxPricePaisa`), the rule is saved with `status = 'PENDING_APPROVAL'` and **does NOT affect live prices** until an `HQ_ADMIN` / `OWNER` approves it.
5. **Step 5 — Channel-Specific Pricing (`channel = 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY' | 'ONLINE_DIRECT' | 'AGGREGATOR' | 'FOODPANDA' | 'VIP_LOUNGE'`):**
   - Resolves most-specific active effective-dated channel rule in precedence order: `BRANCH + channel` > `FRANCHISE + channel` > `HQ_MASTER + channel`.
   - Variant and modifier surcharges are resolved through the same pipeline (`targetType = 'VARIANT' | 'MODIFIER'`) and added to the unit price.
6. **Step 6 — Promotions & Discounts Precedence:**
   - **Item-level promotions** apply first per line (respecting `applicableTargetIds` / `applicableCategories`, `channels`, `branchIds`, and `[effectiveFrom, effectiveTo]`).
   - **Order-level promotions** apply next to post-item-discount subtotal (respecting `minOrderSubtotalPaisa`).
   - **Stacking Rule:**
     - `EXCLUSIVE` promotions compete with each other and with the combined `STACKABLE` pool: if an `EXCLUSIVE` promo has higher priority (lower `priority` integer; tie-break by greater savings), only that `EXCLUSIVE` promo applies; otherwise `STACKABLE` promos combine in ascending `priority` order up to `maxCombinedDiscountPct` (default `50%`) and never reduce subtotal below `0`.
7. **Step 7 — Tax (`EXCLUSIVE` vs `INCLUSIVE`), Service Charge, Delivery Fee & Currency Rounding:**
   - Let `netMerchandisePaisa = grossSubtotalPaisa - totalDiscountPaisa`.
   - **Service Charge:** Applied if `channel` is in `serviceChargeChannels` (default `['DINE_IN']`): `serviceChargePaisa = Math.round(netMerchandisePaisa * serviceChargeRateBps / 10000)`.
   - **Tax (`taxRateBps`, e.g., `1600` = 16.00%):**
     - `EXCLUSIVE`: `taxableBase = netMerchandisePaisa + (serviceChargeTaxable ? serviceChargePaisa : 0)`; `taxPaisa = Math.round(taxableBase * taxRateBps / 10000)`; `preRoundingTotal = netMerchandisePaisa + serviceChargePaisa + taxPaisa + deliveryFeePaisa`.
     - `INCLUSIVE`: tax is embedded inside `netMerchandisePaisa` (and `serviceChargePaisa` if `serviceChargeTaxable`): `taxPaisa = Math.round(taxableGross * taxRateBps / (10000 + taxRateBps))`, `netExclTaxPaisa = taxableGross - taxPaisa`; `preRoundingTotal = netMerchandisePaisa + serviceChargePaisa + deliveryFeePaisa` (tax is NOT added twice!).
   - **Currency Rounding:** Applied to `preRoundingTotal` per `roundingMode` (`NONE`, `NEAREST_100` = Rs 1, `NEAREST_500` = Rs 5, `NEAREST_1000` = Rs 10); `roundingAdjustmentPaisa = grandTotalPaisa - preRoundingTotal` (signed integer paisa so `preRoundingTotal + roundingAdjustmentPaisa === grandTotalPaisa` always holds for GL posting!).

---

## 3. Configurable Defaults & Documented Assumptions

| Setting | Default Value | Rationale |
|---|---|---|
| `currency` | `'PKR'` (`100` paisa = 1 Rs) | Matches `src/utils/money.ts:L6` default; configurable to `SAR`, `AED`, `KWD`, `BHD`, `GBP`. |
| `taxMode` | `'EXCLUSIVE'` | Matches `DEFAULT_ODOO_TAX_RULES` (`odoo-tax-engine.ts:L45` `priceIncluded: false`). |
| `taxRateBps` | `1600` (16.00%) | Matches standard PRA/FBR sales tax (`odoo-tax-engine.ts:L44`); overridable per tenant/branch/order. |
| `serviceChargeRateBps` | `0` (0%) | Backwards-compatible default (off unless configured); applies to `['DINE_IN']` when enabled. |
| `serviceChargeTaxable` | `false` | Conservative default; configurable to `true` where local provincial tax law taxes service charges. |
| `roundingMode` | `'NONE'` | Exact integer paisa default; branches/tenants can opt into `NEAREST_100`, `NEAREST_500`, or `NEAREST_1000`. |
| `maxDiscountPct` / `maxMarkupPct` | `20%` / `30%` | Default branch/franchise self-service guardrail band; anything outside triggers `PENDING_APPROVAL` for HQ. |
| `minPricePaisa` | `100` (Rs 1.00) | Prevents accidental zero/negative pricing errors on overrides (`pricebook-promo-engine.ts:L299`). |
| `maxCombinedDiscountPct` | `50%` | Caps stacked promotions to protect food-cost margins. |
