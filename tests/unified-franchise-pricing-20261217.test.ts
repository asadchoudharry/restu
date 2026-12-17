import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { MenuItem, OrderItem } from '../src/types/rektrs.ts';
import {
  __resetUnifiedPricingForTests,
  applyCurrencyRounding,
  buildOfflineLanPriceBookBundle,
  calculateUnifiedOrderPricing,
  configureUnifiedPricingPolicy,
  createOrderPriceSnapshot,
  getOrderPriceSnapshot,
  getPricingAuditTrail,
  resolvePriceFromOfflineBundle,
  resolveUnifiedItemPrice,
  reviewPricingRuleApproval,
  setBranchGuardrailPolicy,
  upsertPricingRule,
  upsertPromotionRule,
  verifyOfflineLanPriceBookBundle,
  type PricingActorContext,
} from '../server/services/unified-franchise-pricing-engine.ts';
import { recomputeOrderItemsServerSide } from '../server/services/order-validation.ts';
import { discoverMigrations, normalizeMigrationSqlForTransaction } from '../scripts/migrate.ts';

const HQ_ACTOR: PricingActorContext = {
  actorId: 'u-hq-1',
  actorName: 'Amina HQ',
  role: 'HQ_PRICING_ADMIN',
};

const FRANCHISE_NORTH_ACTOR: PricingActorContext = {
  actorId: 'u-fran-1',
  actorName: 'Bilal Franchise',
  role: 'FRANCHISE_MANAGER',
  franchiseId: 'fran-north',
  allowedBranchIds: ['br-lhr-1', 'br-lhr-2'],
};

const BRANCH_LHR1_ACTOR: PricingActorContext = {
  actorId: 'u-br-1',
  actorName: 'Zain Branch',
  role: 'BRANCH_MANAGER',
  branchId: 'br-lhr-1',
  franchiseId: 'fran-north',
};

const CASHIER_ACTOR: PricingActorContext = {
  actorId: 'u-cash-1',
  actorName: 'Sana Cashier',
  role: 'CASHIER',
  branchId: 'br-lhr-1',
};

const SAMPLE_BURGER: MenuItem = {
  id: 'item-burger',
  name: 'Nawab Smash Burger',
  category: 'Burgers',
  station: 'Grill',
  pricePaisa: 100000, // Rs 1,000.00
  happyHourPricePaisa: 85000, // Rs 850.00
  branchPrices: { 'DHA Branch': 105000 },
  priceLevels: { VIP: 120000 },
  barcode: '896100000001',
  soldOut86: false,
  recipe: [],
  prepMinutes: 12,
  modifierGroups: [
    {
      id: 'mg-addons',
      name: 'Add-ons',
      minSelect: 0,
      maxSelect: 2,
      options: [
        { id: 'mod-cheese', label: 'Extra Cheese', pricePaisa: 15000 }, // Rs 150.00
        { id: 'mod-jalapeno', label: 'Jalapenos', pricePaisa: 5000 }, // Rs 50.00
      ],
    },
  ],
};

const SAMPLE_COMBO: MenuItem = {
  id: 'item-family-combo',
  name: 'Family Feast Combo',
  category: 'Combos',
  station: 'Grill',
  pricePaisa: 350000, // Rs 3,500.00
  isCombo: true,
  barcode: '896100000002',
  soldOut86: false,
  recipe: [],
  prepMinutes: 20,
  modifierGroups: [],
};

test('1. Backwards compatibility: default resolution matches legacy pricing when no unified rules exist', () => {
  __resetUnifiedPricingForTests('t-compat');

  const resolvedDefault = resolveUnifiedItemPrice('t-compat', {
    item: SAMPLE_BURGER,
    branchName: 'Main Branch',
    channel: 'DINE_IN',
  });
  assert.equal(resolvedDefault.resolvedBasePricePaisa, 100000);
  assert.equal(resolvedDefault.unitPricePaisa, 100000);
  assert.equal(resolvedDefault.appliedRuleIds.length, 0);

  // Legacy branchPrices still respected when no unified rules exist
  const resolvedLegacyBranch = resolveUnifiedItemPrice('t-compat', {
    item: SAMPLE_BURGER,
    branchName: 'DHA Branch',
    channel: 'DINE_IN',
  });
  assert.equal(resolvedLegacyBranch.resolvedBasePricePaisa, 105000);

  // recomputeOrderItemsServerSide unchanged when tenantId is omitted
  const orderItems: OrderItem[] = [
    {
      lineId: 'line-1',
      itemId: 'item-burger',
      name: 'Nawab Smash Burger',
      qty: 2,
      prepMinutes: 12,
      discountPaisa: 0,
      unitPricePaisa: 1, // spoofed client price — must be ignored
      station: 'Grill',
      modifiers: [{ groupId: 'mg-addons', optionId: 'mod-cheese', label: 'Extra Cheese', pricePaisa: 0 }],
    },
  ];
  const recomputed = recomputeOrderItemsServerSide({
    items: orderItems,
    catalog: [SAMPLE_BURGER],
    branchName: 'Main Branch',
    happyHourActive: false,
  });
  assert.equal(recomputed.ok, true);
  if (recomputed.ok) {
    assert.equal(recomputed.sanitizedItems[0].unitPricePaisa, 115000); // 100000 + 15000
    assert.equal(recomputed.subtotalPaisa, 230000);
  }
});

test('2. Pricing resolution precedence: HQ -> Franchise -> Branch with OVERRIDE, PERCENT_ADJUST, ABSOLUTE_ADJUST, and INHERIT', () => {
  __resetUnifiedPricingForTests('t-prec');

  // HQ sets master price to Rs 1,200.00 (120000)
  const rHq = upsertPricingRule('t-prec', HQ_ACTOR, {
    scopeType: 'HQ',
    targetId: 'item-burger',
    overrideMode: 'OVERRIDE',
    overridePricePaisa: 120000,
  });
  assert.equal(rHq.ok, true);

  // Franchise North applies +10% (+1000 bps) -> 120000 * 1.10 = 132000
  const rFran = upsertPricingRule('t-prec', FRANCHISE_NORTH_ACTOR, {
    scopeType: 'FRANCHISE',
    scopeId: 'fran-north',
    targetId: 'item-burger',
    overrideMode: 'PERCENT_ADJUST',
    adjustBps: 1000,
    referenceBasePricePaisa: 120000,
  });
  assert.equal(rFran.ok, true);
  if (rFran.ok) assert.equal(rFran.requiresApproval, false);

  // Branch br-lhr-1 applies -Rs 20.00 (-2000 paisa) -> 132000 - 2000 = 130000
  const rBr1 = upsertPricingRule('t-prec', BRANCH_LHR1_ACTOR, {
    scopeType: 'BRANCH',
    scopeId: 'br-lhr-1',
    targetId: 'item-burger',
    overrideMode: 'ABSOLUTE_ADJUST',
    adjustPaisa: -2000,
    referenceBasePricePaisa: 132000,
  });
  assert.equal(rBr1.ok, true);

  // Branch br-lhr-2 explicitly INHERITS franchise price -> 132000
  const rBr2 = upsertPricingRule('t-prec', FRANCHISE_NORTH_ACTOR, {
    scopeType: 'BRANCH',
    scopeId: 'br-lhr-2',
    targetId: 'item-burger',
    overrideMode: 'INHERIT',
  });
  assert.equal(rBr2.ok, true);

  const resBr1 = resolveUnifiedItemPrice('t-prec', {
    item: SAMPLE_BURGER,
    branchName: 'Lahore Gulberg',
    franchiseId: 'fran-north',
    branchId: 'br-lhr-1',
    channel: 'DINE_IN',
  });
  assert.equal(resBr1.resolvedBasePricePaisa, 130000);
  assert.equal(resBr1.resolutionTrace.length, 4); // LEGACY_BASE -> HQ -> FRANCHISE -> BRANCH

  const resBr2 = resolveUnifiedItemPrice('t-prec', {
    item: SAMPLE_BURGER,
    branchName: 'Lahore DHA',
    franchiseId: 'fran-north',
    branchId: 'br-lhr-2',
    channel: 'DINE_IN',
  });
  assert.equal(resBr2.resolvedBasePricePaisa, 132000);

  // Verify recomputeOrderItemsServerSide integrates cleanly when tenantId is passed
  const recomputed = recomputeOrderItemsServerSide({
    items: [
      {
        lineId: 'l-1',
        itemId: 'item-burger',
        name: 'Nawab Smash Burger',
        qty: 1,
        prepMinutes: 12,
        discountPaisa: 0,
        unitPricePaisa: 999,
        station: 'Grill',
        modifiers: [{ groupId: 'mg-addons', optionId: 'mod-cheese', label: 'Extra Cheese', pricePaisa: 999 }],
      },
    ],
    catalog: [SAMPLE_BURGER],
    branchName: 'Lahore Gulberg',
    happyHourActive: false,
    tenantId: 't-prec',
    franchiseId: 'fran-north',
    branchId: 'br-lhr-1',
    channel: 'DINE_IN',
  });
  assert.equal(recomputed.ok, true);
  if (recomputed.ok) {
    assert.equal(recomputed.sanitizedItems[0].unitPricePaisa, 145000); // 130000 + 15000
  }
});

test('3. Branch override guardrails & HQ approval workflow (in-band auto-active vs out-of-band pending -> approve/reject)', () => {
  __resetUnifiedPricingForTests('t-guard');

  // HQ sets master price = 100000 and tight branch guardrail [-10%, +10%] with floor 90000
  upsertPricingRule('t-guard', HQ_ACTOR, {
    scopeType: 'HQ',
    targetId: 'item-burger',
    overrideMode: 'OVERRIDE',
    overridePricePaisa: 100000,
  });
  const gRes = setBranchGuardrailPolicy('t-guard', HQ_ACTOR, 'br-lhr-1', {
    minAdjustBps: -1000,
    maxAdjustBps: 1000,
    minPricePaisa: 90000,
    maxPricePaisa: 110000,
    allowOutOfBandWithApproval: true,
  });
  assert.equal(gRes.ok, true);

  // Branch requests +25% (out of band) -> saved as PENDING_APPROVAL, NOT active yet
  const oob = upsertPricingRule('t-guard', BRANCH_LHR1_ACTOR, {
    scopeType: 'BRANCH',
    scopeId: 'br-lhr-1',
    targetId: 'item-burger',
    overrideMode: 'PERCENT_ADJUST',
    adjustBps: 2500,
    referenceBasePricePaisa: 100000,
    notes: 'Airport rent surcharge',
  });
  assert.equal(oob.ok, true);
  if (!oob.ok) return;
  assert.equal(oob.requiresApproval, true);
  assert.equal(oob.rule.status, 'PENDING_APPROVAL');
  assert.ok(oob.rule.outOfBandReason?.includes('2500 bps'));

  // Live price MUST still be HQ 100000 while pending
  const beforeApprove = resolveUnifiedItemPrice('t-guard', {
    item: SAMPLE_BURGER,
    branchName: 'Airport',
    branchId: 'br-lhr-1',
    channel: 'DINE_IN',
  });
  assert.equal(beforeApprove.resolvedBasePricePaisa, 100000);

  // Branch manager cannot self-approve
  const selfApprove = reviewPricingRuleApproval('t-guard', BRANCH_LHR1_ACTOR, {
    ruleId: oob.rule.id,
    decision: 'APPROVE',
  });
  assert.equal(selfApprove.ok, false);
  if (!selfApprove.ok) assert.equal(selfApprove.error, 'FORBIDDEN_APPROVAL');

  // HQ approves -> immediately active (125000)
  const hqApprove = reviewPricingRuleApproval('t-guard', HQ_ACTOR, {
    ruleId: oob.rule.id,
    decision: 'APPROVE',
    reason: 'Approved airport concession pricing',
  });
  assert.equal(hqApprove.ok, true);
  if (hqApprove.ok) assert.equal(hqApprove.rule.status, 'ACTIVE');

  const afterApprove = resolveUnifiedItemPrice('t-guard', {
    item: SAMPLE_BURGER,
    branchName: 'Airport',
    branchId: 'br-lhr-1',
    channel: 'DINE_IN',
  });
  assert.equal(afterApprove.resolvedBasePricePaisa, 125000);

  // Second out-of-band request rejected by HQ stays inactive
  const oob2 = upsertPricingRule('t-guard', BRANCH_LHR1_ACTOR, {
    scopeType: 'BRANCH',
    scopeId: 'br-lhr-1',
    targetId: 'item-burger',
    overrideMode: 'OVERRIDE',
    overridePricePaisa: 50000, // below floor 90000
    referenceBasePricePaisa: 100000,
  });
  assert.equal(oob2.ok, true);
  if (oob2.ok) {
    assert.equal(oob2.rule.status, 'PENDING_APPROVAL');
    const rej = reviewPricingRuleApproval('t-guard', HQ_ACTOR, {
      ruleId: oob2.rule.id,
      decision: 'REJECT',
      reason: 'Below cost floor',
    });
    assert.equal(rej.ok, true);
    if (rej.ok) assert.equal(rej.rule.status, 'REJECTED');
  }
});

test('4. Channel-specific pricing & effective-dated scheduled price changes', () => {
  __resetUnifiedPricingForTests('t-chan');

  // HQ ALL channels = 100000
  upsertPricingRule('t-chan', HQ_ACTOR, {
    scopeType: 'HQ',
    channel: 'ALL',
    targetId: 'item-burger',
    overrideMode: 'OVERRIDE',
    overridePricePaisa: 100000,
    effectiveFrom: '2026-01-01T00:00:00.000Z',
  });

  // HQ AGGREGATOR channel = +20% (120000)
  upsertPricingRule('t-chan', HQ_ACTOR, {
    scopeType: 'HQ',
    channel: 'AGGREGATOR',
    targetId: 'item-burger',
    overrideMode: 'PERCENT_ADJUST',
    adjustBps: 2000,
    effectiveFrom: '2026-01-01T00:00:00.000Z',
  });

  // Scheduled weekend promo price on DINE_IN (2026-12-20 to 2026-12-21): Rs 900.00 (90000)
  upsertPricingRule('t-chan', HQ_ACTOR, {
    scopeType: 'HQ',
    channel: 'DINE_IN',
    targetId: 'item-burger',
    overrideMode: 'OVERRIDE',
    overridePricePaisa: 90000,
    effectiveFrom: '2026-12-20T00:00:00.000Z',
    effectiveTo: '2026-12-21T23:59:59.000Z',
    priority: 200,
  });

  // Before window -> 100000
  assert.equal(
    resolveUnifiedItemPrice('t-chan', {
      item: SAMPLE_BURGER,
      branchName: 'Main',
      channel: 'DINE_IN',
      atIso: '2026-12-19T12:00:00.000Z',
    }).resolvedBasePricePaisa,
    100000
  );

  // Inside window -> 90000
  assert.equal(
    resolveUnifiedItemPrice('t-chan', {
      item: SAMPLE_BURGER,
      branchName: 'Main',
      channel: 'DINE_IN',
      atIso: '2026-12-20T18:00:00.000Z',
    }).resolvedBasePricePaisa,
    90000
  );

  // After window -> reverts to 100000
  assert.equal(
    resolveUnifiedItemPrice('t-chan', {
      item: SAMPLE_BURGER,
      branchName: 'Main',
      channel: 'DINE_IN',
      atIso: '2026-12-22T00:00:01.000Z',
    }).resolvedBasePricePaisa,
    100000
  );

  // Aggregator channel -> 120000
  assert.equal(
    resolveUnifiedItemPrice('t-chan', {
      item: SAMPLE_BURGER,
      branchName: 'Main',
      channel: 'AGGREGATOR',
      atIso: '2026-12-20T18:00:00.000Z',
    }).resolvedBasePricePaisa,
    120000
  );
});

test('5. Variants, modifiers, and combos pricing overrides', () => {
  __resetUnifiedPricingForTests('t-vmc');

  // Variant 'var-double' override to 145000
  upsertPricingRule('t-vmc', HQ_ACTOR, {
    scopeType: 'HQ',
    targetType: 'VARIANT',
    targetId: 'var-double',
    overrideMode: 'OVERRIDE',
    overridePricePaisa: 145000,
  });

  // Modifier 'mod-cheese' branch override to 20000 (instead of catalog 15000)
  upsertPricingRule('t-vmc', HQ_ACTOR, {
    scopeType: 'BRANCH',
    scopeId: 'br-lhr-1',
    targetType: 'MODIFIER',
    targetId: 'mod-cheese',
    overrideMode: 'OVERRIDE',
    overridePricePaisa: 20000,
  });

  // Combo override for DELIVERY channel: 320000 (instead of 350000)
  upsertPricingRule('t-vmc', HQ_ACTOR, {
    scopeType: 'HQ',
    channel: 'DELIVERY',
    targetType: 'COMBO',
    targetId: 'item-family-combo',
    overrideMode: 'OVERRIDE',
    overridePricePaisa: 320000,
  });

  const resVarMod = resolveUnifiedItemPrice('t-vmc', {
    item: SAMPLE_BURGER,
    branchName: 'Gulberg',
    branchId: 'br-lhr-1',
    channel: 'DINE_IN',
    variantId: 'var-double',
    modifiers: [{ optionId: 'mod-cheese', label: 'Extra Cheese', pricePaisa: 1 }], // spoofed ignored
  });
  assert.equal(resVarMod.resolvedBasePricePaisa, 145000);
  assert.equal(resVarMod.modifiersTotalPaisa, 20000);
  assert.equal(resVarMod.unitPricePaisa, 165000);

  const resCombo = resolveUnifiedItemPrice('t-vmc', {
    item: SAMPLE_COMBO,
    branchName: 'Gulberg',
    branchId: 'br-lhr-1',
    channel: 'DELIVERY',
    isCombo: true,
  });
  assert.equal(resCombo.resolvedBasePricePaisa, 320000);
});

test('6A. Hand-calculated proof: TAX_EXCLUSIVE + EXCLUSIVE/STACKABLE promos + service charge + NEAREST_500 rounding + GL balance', () => {
  __resetUnifiedPricingForTests('t-math-exc');

  configureUnifiedPricingPolicy('t-math-exc', HQ_ACTOR, {
    taxMode: 'TAX_EXCLUSIVE',
    defaultTaxRateBps: 1600, // 16%
    serviceChargeBps: 500, // 5%
    serviceChargeChannels: ['DINE_IN'],
    serviceChargeTaxable: false,
    roundingRule: 'NEAREST_500', // nearest Rs 5.00
  });

  // Item promo 1 (priority 200, EXCLUSIVE): 10% off burger
  upsertPromotionRule('t-math-exc', HQ_ACTOR, {
    name: 'Burger 10% Exclusive',
    scopeType: 'HQ',
    level: 'ITEM',
    stackingMode: 'EXCLUSIVE',
    discountType: 'PERCENT_BPS',
    discountValue: 1000,
    targetItemIds: ['item-burger'],
    priority: 200,
  });
  // Item promo 2 (priority 100, STACKABLE): 5% off burger — MUST BE BLOCKED by Exclusive promo 1
  upsertPromotionRule('t-math-exc', HQ_ACTOR, {
    name: 'Blocked Lower Promo',
    scopeType: 'HQ',
    level: 'ITEM',
    stackingMode: 'STACKABLE',
    discountType: 'PERCENT_BPS',
    discountValue: 500,
    targetItemIds: ['item-burger'],
    priority: 100,
  });

  // Order promo A (priority 200, STACKABLE, code SAVE100): Rs 100.00 (10000 paisa) off
  upsertPromotionRule('t-math-exc', HQ_ACTOR, {
    name: 'Code Rs 100 Off',
    code: 'SAVE100',
    scopeType: 'HQ',
    level: 'ORDER',
    stackingMode: 'STACKABLE',
    discountType: 'FIXED_PAISA',
    discountValue: 10000,
    priority: 200,
  });
  // Order promo B (priority 100, STACKABLE, auto): 5% off remaining order
  upsertPromotionRule('t-math-exc', HQ_ACTOR, {
    name: 'Auto 5% Stackable',
    scopeType: 'HQ',
    level: 'ORDER',
    stackingMode: 'STACKABLE',
    discountType: 'PERCENT_BPS',
    discountValue: 500,
    priority: 100,
  });

  /*
   * HAND-CALCULATED PROOF (integer paisa):
   * - 2 x Burger (100000) + Extra Cheese (15000) => unit = 115000, lineGross = 230000
   * - Item promo (10% EXCLUSIVE): round(230000 * 1000 / 10000) = 23000
   * - After item discounts: 230000 - 23000 = 207000
   * - Order promo A (FIXED 10000, STACKABLE): 10000 -> remaining = 197000
   * - Order promo B (5% STACKABLE on remaining 197000): round(197000 * 500 / 10000) = 9850
   * - Total order discounts = 10000 + 9850 = 19850
   * - Net subtotal = 230000 - 23000 - 19850 = 187150
   * - Service charge (5% on DINE_IN): round(187150 * 500 / 10000) = 9358 (9357.5 -> 9358)
   * - Taxable base (serviceChargeTaxable=false): 187150
   * - Tax (16% TAX_EXCLUSIVE): round(187150 * 1600 / 10000) = 29944
   * - Pre-rounding total = 187150 + 9358 + 29944 = 226452
   * - NEAREST_500 rounding: round(226452 / 500) * 500 = 453 * 500 = 226500
   * - Rounding adjustment = 226500 - 226452 = +48 paisa
   * - GL check: 187150 (netSalesExTax) + 9358 (service) + 0 (delivery) + 29944 (tax) + 48 (rounding) = 226500 === grandTotalPaisa
   */
  const calc = calculateUnifiedOrderPricing('t-math-exc', {
    lines: [
      {
        item: SAMPLE_BURGER,
        qty: 2,
        modifiers: [{ optionId: 'mod-cheese', label: 'Extra Cheese' }],
      },
    ],
    branchName: 'Main Branch',
    channel: 'DINE_IN',
    promoCodes: ['save100'],
  });

  assert.equal(calc.grossSubtotalPaisa, 230000);
  assert.equal(calc.itemDiscountsPaisa, 23000);
  assert.equal(calc.orderDiscountsPaisa, 19850);
  assert.equal(calc.netSubtotalPaisa, 187150);
  assert.equal(calc.serviceChargePaisa, 9358);
  assert.equal(calc.taxPaisa, 29944);
  assert.equal(calc.preRoundingTotalPaisa, 226452);
  assert.equal(calc.grandTotalPaisa, 226500);
  assert.equal(calc.roundingAdjustmentPaisa, 48);
  assert.equal(calc.appliedPromos.length, 3); // Blocked lower item promo did NOT apply
  assert.equal(calc.glSummary.balanced, true);
});

test('6B. Hand-calculated proof: TAX_INCLUSIVE + delivery fee + NEAREST_1000 rounding + GL balance', () => {
  __resetUnifiedPricingForTests('t-math-inc');

  configureUnifiedPricingPolicy('t-math-inc', HQ_ACTOR, {
    taxMode: 'TAX_INCLUSIVE',
    defaultTaxRateBps: 1600, // 16% inclusive
    serviceChargeBps: 500,
    serviceChargeChannels: ['DINE_IN'], // NOT applied on DELIVERY
    defaultDeliveryFeePaisa: 25000, // Rs 250.00
    freeDeliveryThresholdPaisa: 300000, // Rs 3,000.00
    deliveryFeeTaxable: false,
    roundingRule: 'NEAREST_1000', // nearest Rs 10.00
  });

  /*
   * HAND-CALCULATED PROOF (integer paisa):
   * - 1 x Burger = 100000 (below freeDeliveryThreshold 300000 => deliveryFee = 25000)
   * - Service charge = 0 (DELIVERY not in serviceChargeChannels)
   * - Taxable base = 100000 (deliveryFeeTaxable=false)
   * - Extracted tax (16% inclusive) = round(100000 * 1600 / 11600) = round(13793.103...) = 13793
   * - Net sales ex-tax = 100000 - 13793 = 86207
   * - Pre-rounding total = 100000 + 25000 = 125000 (NO double-charged tax!)
   * - NEAREST_1000 rounding = 125000, adjustment = 0
   * - GL check: 86207 + 0 + 25000 + 13793 + 0 = 125000 === grandTotalPaisa
   */
  const calc = calculateUnifiedOrderPricing('t-math-inc', {
    lines: [{ item: SAMPLE_BURGER, qty: 1 }],
    branchName: 'Main Branch',
    channel: 'DELIVERY',
  });

  assert.equal(calc.serviceChargePaisa, 0);
  assert.equal(calc.deliveryFeePaisa, 25000);
  assert.equal(calc.taxPaisa, 13793);
  assert.equal(calc.glSummary.netSalesExTaxPaisa, 86207);
  assert.equal(calc.grandTotalPaisa, 125000);
  assert.equal(calc.roundingAdjustmentPaisa, 0);
  assert.equal(calc.glSummary.balanced, true);

  // Free delivery threshold waiver when qty = 3 (300000 >= 300000)
  const calcFreeDel = calculateUnifiedOrderPricing('t-math-inc', {
    lines: [{ item: SAMPLE_BURGER, qty: 3 }],
    branchName: 'Main Branch',
    channel: 'DELIVERY',
  });
  assert.equal(calcFreeDel.deliveryFeePaisa, 0);
  assert.equal(calcFreeDel.grandTotalPaisa, 300000);
  assert.equal(calcFreeDel.glSummary.balanced, true);

  // Quick rounding helper sanity check
  assert.deepEqual(applyCurrencyRounding(12340, 'UP_100'), { roundedPaisa: 12400, adjustmentPaisa: 60 });
  assert.deepEqual(applyCurrencyRounding(12340, 'DOWN_100'), { roundedPaisa: 12300, adjustmentPaisa: -40 });
});

test('7. Immutable order price snapshots: later price changes never alter historical orders', () => {
  __resetUnifiedPricingForTests('t-snap');

  upsertPricingRule('t-snap', HQ_ACTOR, {
    scopeType: 'HQ',
    targetId: 'item-burger',
    overrideMode: 'OVERRIDE',
    overridePricePaisa: 100000,
  });

  const pricing1 = calculateUnifiedOrderPricing('t-snap', {
    lines: [{ item: SAMPLE_BURGER, qty: 2 }],
    branchName: 'Main',
    branchId: 'br-lhr-1',
    channel: 'DINE_IN',
  });

  const snap1 = createOrderPriceSnapshot('t-snap', CASHIER_ACTOR, {
    orderId: 'ord-hist-1',
    invoiceNumber: 'INV-2026-0001',
    pricing: pricing1,
  });
  assert.equal(snap1.alreadyExisted, false);
  assert.match(snap1.snapshot.snapshotHash, /^[0-9a-f]{64}$/);
  const originalTotal = snap1.snapshot.pricing.grandTotalPaisa;
  const originalHash = snap1.snapshot.snapshotHash;

  // HQ doubles the burger price to 200000 after the order was placed
  upsertPricingRule('t-snap', HQ_ACTOR, {
    scopeType: 'HQ',
    targetId: 'item-burger',
    overrideMode: 'OVERRIDE',
    overridePricePaisa: 200000,
    priority: 500,
  });

  // Historical snapshot MUST remain untouched
  const fetched = getOrderPriceSnapshot('t-snap', 'ord-hist-1');
  assert.ok(fetched);
  assert.equal(fetched.pricing.grandTotalPaisa, originalTotal);
  assert.equal(fetched.snapshotHash, originalHash);

  // Attempting to overwrite the snapshot for the same orderId returns original frozen snapshot
  const pricing2 = calculateUnifiedOrderPricing('t-snap', {
    lines: [{ item: SAMPLE_BURGER, qty: 2 }],
    branchName: 'Main',
    branchId: 'br-lhr-1',
    channel: 'DINE_IN',
  });
  assert.notEqual(pricing2.grandTotalPaisa, originalTotal);

  const replay = createOrderPriceSnapshot('t-snap', HQ_ACTOR, {
    orderId: 'ord-hist-1',
    pricing: pricing2,
  });
  assert.equal(replay.alreadyExisted, true);
  assert.equal(replay.snapshot.pricing.grandTotalPaisa, originalTotal);
  assert.equal(replay.snapshot.snapshotHash, originalHash);
});

test('8. Permission scoping, audit trail, and strict multi-tenant isolation', () => {
  __resetUnifiedPricingForTests('t-iso-a');
  __resetUnifiedPricingForTests('t-iso-b');

  // Branch manager cannot edit HQ
  const denyHq = upsertPricingRule('t-iso-a', BRANCH_LHR1_ACTOR, {
    scopeType: 'HQ',
    targetId: 'item-burger',
    overrideMode: 'OVERRIDE',
    overridePricePaisa: 90000,
  });
  assert.equal(denyHq.ok, false);
  if (!denyHq.ok) assert.equal(denyHq.error, 'FORBIDDEN_SCOPE');

  // Branch manager cannot edit another branch
  const denyOtherBranch = upsertPricingRule('t-iso-a', BRANCH_LHR1_ACTOR, {
    scopeType: 'BRANCH',
    scopeId: 'br-khi-9',
    targetId: 'item-burger',
    overrideMode: 'PERCENT_ADJUST',
    adjustBps: 500,
  });
  assert.equal(denyOtherBranch.ok, false);
  if (!denyOtherBranch.ok) assert.equal(denyOtherBranch.error, 'FORBIDDEN_BRANCH');

  // Franchise manager cannot edit unassigned branch
  const denyUnassigned = upsertPricingRule('t-iso-a', FRANCHISE_NORTH_ACTOR, {
    scopeType: 'BRANCH',
    scopeId: 'br-khi-9',
    targetId: 'item-burger',
    overrideMode: 'PERCENT_ADJUST',
    adjustBps: 500,
  });
  assert.equal(denyUnassigned.ok, false);

  // Cashier cannot edit any pricing rule
  const denyCashier = upsertPricingRule('t-iso-a', CASHIER_ACTOR, {
    scopeType: 'BRANCH',
    scopeId: 'br-lhr-1',
    targetId: 'item-burger',
    overrideMode: 'PERCENT_ADJUST',
    adjustBps: 500,
  });
  assert.equal(denyCashier.ok, false);
  if (!denyCashier.ok) assert.equal(denyCashier.error, 'FORBIDDEN_ROLE');

  // Tenant A HQ rule MUST NOT leak into Tenant B
  upsertPricingRule('t-iso-a', HQ_ACTOR, {
    scopeType: 'HQ',
    targetId: 'item-burger',
    overrideMode: 'OVERRIDE',
    overridePricePaisa: 188800,
  });

  assert.equal(
    resolveUnifiedItemPrice('t-iso-a', {
      item: SAMPLE_BURGER,
      branchName: 'Main',
      channel: 'DINE_IN',
    }).resolvedBasePricePaisa,
    188800
  );
  assert.equal(
    resolveUnifiedItemPrice('t-iso-b', {
      item: SAMPLE_BURGER,
      branchName: 'Main',
      channel: 'DINE_IN',
    }).resolvedBasePricePaisa,
    100000 // untouched legacy price
  );

  // Audit trail captured Tenant A change and did not leak to Tenant B
  const auditA = getPricingAuditTrail('t-iso-a');
  const auditB = getPricingAuditTrail('t-iso-b');
  assert.ok(auditA.length >= 1);
  assert.equal(auditA[0].actorId, 'u-hq-1');
  assert.equal(auditA[0].action, 'RULE_CREATED');
  assert.equal(auditB.length, 0);
});

test('9. Offline/LAN signed price book bundle: scope isolation, signature tamper check, TTL & deterministic offline resolution', () => {
  __resetUnifiedPricingForTests('t-lan');

  upsertPricingRule('t-lan', HQ_ACTOR, {
    scopeType: 'HQ',
    targetId: 'item-burger',
    overrideMode: 'OVERRIDE',
    overridePricePaisa: 110000,
  });
  upsertPricingRule('t-lan', BRANCH_LHR1_ACTOR, {
    scopeType: 'BRANCH',
    scopeId: 'br-lhr-1',
    targetId: 'item-burger',
    overrideMode: 'PERCENT_ADJUST',
    adjustBps: 500, // +5% -> 115500
    referenceBasePricePaisa: 110000,
  });
  // Another branch's rule — MUST NOT leak into br-lhr-1's offline bundle
  upsertPricingRule('t-lan', HQ_ACTOR, {
    scopeType: 'BRANCH',
    scopeId: 'br-khi-9',
    targetId: 'item-burger',
    overrideMode: 'OVERRIDE',
    overridePricePaisa: 150000,
  });

  const bundle = buildOfflineLanPriceBookBundle('t-lan', {
    branchId: 'br-lhr-1',
    franchiseId: 'fran-north',
    nowIso: '2026-12-17T10:00:00.000Z',
  });

  assert.equal(verifyOfflineLanPriceBookBundle(bundle, '2026-12-17T12:00:00.000Z').valid, true);
  assert.equal(
    bundle.rules.some((r) => r.scopeId === 'br-khi-9'),
    false,
    'Other branch rules must be excluded from branch offline bundle'
  );

  // Deterministic parity: offline total === online total
  const online = calculateUnifiedOrderPricing('t-lan', {
    lines: [{ item: SAMPLE_BURGER, qty: 2 }],
    branchName: 'Lahore 1',
    branchId: 'br-lhr-1',
    franchiseId: 'fran-north',
    channel: 'DINE_IN',
    atIso: '2026-12-17T12:00:00.000Z',
  });
  const offline = resolvePriceFromOfflineBundle(bundle, {
    lines: [{ item: SAMPLE_BURGER, qty: 2 }],
    branchName: 'Lahore 1',
    channel: 'DINE_IN',
    atIso: '2026-12-17T12:00:00.000Z',
  });
  assert.equal(offline.ok, true);
  if (offline.ok) {
    assert.equal(offline.pricing.grandTotalPaisa, online.grandTotalPaisa);
    assert.equal(offline.pricing.taxPaisa, online.taxPaisa);
  }

  // Tampering fails signature verification
  const tampered = structuredClone(bundle);
  tampered.rules[0].overridePricePaisa = 1;
  assert.deepEqual(verifyOfflineLanPriceBookBundle(tampered, '2026-12-17T12:00:00.000Z'), {
    valid: false,
    reason: 'SIGNATURE_MISMATCH',
  });

  // Expired bundle rejected
  assert.deepEqual(verifyOfflineLanPriceBookBundle(bundle, '2026-12-20T12:00:00.000Z'), {
    valid: false,
    reason: 'BUNDLE_EXPIRED',
  });
});

test('10. Migration 022 data safety, idempotency, canonical RLS, immutability + BEFORE TRUNCATE triggers, and migration chain integrity', () => {
  const migrationsDir = path.resolve(process.cwd(), 'migrations');
  const migrations = discoverMigrations(migrationsDir);
  const versions = migrations.map((m) => m.version);
  assert.ok(versions.includes('019') && versions.includes('020') && versions.includes('021') && versions.includes('022'));
  assert.equal(versions.indexOf('022'), versions.indexOf('021') + 1);

  const sql022 = fs.readFileSync(
    path.join(migrationsDir, '022_unified_franchise_pricing_engine.sql'),
    'utf8'
  );

  // Additive & data-safe: no destructive DROP TABLE, DELETE FROM, or TRUNCATE TABLE
  assert.equal(/\bDROP\s+TABLE\b/i.test(sql022), false);
  assert.equal(/\bDELETE\s+FROM\b/i.test(sql022), false);
  assert.equal(/\bTRUNCATE\s+TABLE\b/i.test(sql022), false);

  // All 5 tables created with IF NOT EXISTS and covered by RLS loop
  for (const tbl of [
    'unified_pricing_policies',
    'unified_pricing_rules',
    'unified_pricing_promotions',
    'order_price_snapshots',
    'unified_pricing_audit_log',
  ]) {
    assert.ok(
      new RegExp(`CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+${tbl}\\b`, 'i').test(sql022),
      `Missing CREATE TABLE IF NOT EXISTS ${tbl}`
    );
    assert.ok(sql022.includes(`'${tbl}'`), `Table ${tbl} missing from RLS/grant array`);
  }
  assert.ok(sql022.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(sql022.includes('FORCE ROW LEVEL SECURITY'));

  // Canonical RLS GUC & bypass sentinel consistency (F-01 alignment)
  assert.ok(sql022.includes("current_setting(''app.current_tenant_id'', true)"));
  assert.ok(sql022.includes("IN (''platform_admin'', ''on'')"));
  assert.ok(sql022.includes('WITH CHECK'));

  // Immutability triggers (UPDATE, DELETE, and BEFORE TRUNCATE) on snapshots & audit log
  assert.ok(sql022.includes('prevent_pricing_immutable_mutation'));
  assert.ok(sql022.includes('BEFORE UPDATE OR DELETE ON order_price_snapshots'));
  assert.ok(sql022.includes('BEFORE TRUNCATE ON order_price_snapshots'));
  assert.ok(sql022.includes('BEFORE UPDATE OR DELETE ON unified_pricing_audit_log'));
  assert.ok(sql022.includes('BEFORE TRUNCATE ON unified_pricing_audit_log'));

  // Guarded restu_app grants: SELECT, INSERT only on immutable tables & REVOKE UPDATE, DELETE, TRUNCATE
  assert.ok(sql022.includes("EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restu_app')"));
  assert.ok(sql022.includes('REVOKE UPDATE, DELETE, TRUNCATE ON TABLE %I FROM restu_app'));
  assert.ok(sql022.includes('GRANT SELECT, INSERT ON TABLE %I TO restu_app'));
  assert.ok(sql022.includes('REVOKE TRUNCATE ON TABLE %I FROM restu_app'));

  // Transaction normalization safety for scripts/migrate.ts
  const normalized = normalizeMigrationSqlForTransaction(sql022);
  assert.equal(/^\s*BEGIN\s*;/i.test(normalized), false);
  assert.equal(/COMMIT\s*;\s*$/i.test(normalized), false);
});
