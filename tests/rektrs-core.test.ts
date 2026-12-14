import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDualTax,
  computeRefundTaxReversal,
  formatPKR,
  generateZatcaTlvBase64,
  getActiveCurrency,
  setActiveCurrency,
  splitNWayPaisa,
} from '../src/utils/money.ts';
import {
  V31_COA_SEED,
  buildCustomerKhataStatement,
  normalizeStandardAllergens,
  runCloseZPreChecks,
  validateCashEventInput,
  verifyVoidAuthorization,
} from '../server/services/core-extensions.ts';
import { computeMenuEngineeringReport } from '../src/lib/menu-engineering.ts';
import {
  computeLineCostPaisa,
  computeMandiFluctuationImpact,
  computeRecipeCosting,
  computeSuggestedPricePaisa,
  rescaleRecipeComponents,
} from '../src/lib/recipe-costing.ts';
import {
  hashStaffPin,
  resolveAuthorizedTenantId,
  signSessionToken,
  verifySignedSessionToken,
  verifyStaffPin,
} from '../src/middleware/auth.ts';
import {
  decryptByocSecret,
  encryptByocSecret,
  maskSecret,
} from '../src/lib/crypto-vault.ts';
import {
  computeHmacSha256Hex,
  isPrivateOrReservedIp,
  validateOutboundHttpUrl,
  verifyHmacSha256Signature,
} from '../server/services/security.ts';
import {
  createCleanProductionDatabase,
  parseMenuCsv,
} from '../server/services/onboarding.ts';
import { createInitialDatabase } from '../server/seed.ts';
import {
  broadcastTenantEvent,
  getTenantPresence,
  registerSseClient,
} from '../src/lib/realtime-broker.ts';
import {
  detectExternalRiderDelivery,
  parseAggregatorPayoutCsv,
  reconcileAggregatorPayout,
} from '../server/services/aggregator-hub.ts';
import {
  resolveIntegrationSecret,
  sanitizeIntegrationForClient,
  SUPPORTED_INTEGRATION_PROVIDERS,
} from '../server/services/adapters.ts';
import {
  recomputeOrderItemsServerSide,
  validateAndPlanTenderMutations,
  validateOrderAuthorizations,
} from '../server/services/order-validation.ts';
import type { CorporateAccount, Customer, GiftCard, Ingredient, MenuItem, Order, OrderItem } from '../src/types/rektrs.ts';

test('PRA Dual-Tax: 16% Cash, 8% Digital, Mixed proportional split, and 15% ZATCA VAT', () => {
  const cashTax = computeDualTax(100000, [{ method: 'CASH', amountPaisa: 100000 }], true, false);
  assert.equal(cashTax.taxPaisa, 16000);
  assert.equal(cashTax.digitalSharePct, 0);

  const digitalTax = computeDualTax(100000, [{ method: 'RAAST', amountPaisa: 100000 }], true, false);
  assert.equal(digitalTax.taxPaisa, 8000);
  assert.equal(digitalTax.digitalSharePct, 100);
  assert.equal(digitalTax.taxRateLabel, '8% PRA Digital');

  const mixedTax = computeDualTax(
    100000,
    [
      { method: 'CASH', amountPaisa: 50000 },
      { method: 'CARD', amountPaisa: 50000 },
    ],
    true,
    false
  );
  assert.equal(mixedTax.taxPaisa, 12000);
  assert.equal(mixedTax.digitalSharePct, 50);

  const zatcaTax = computeDualTax(100000, [{ method: 'CASH', amountPaisa: 100000 }], true, true);
  assert.equal(zatcaTax.taxPaisa, 15000);
  assert.equal(zatcaTax.taxRateLabel, '15% ZATCA VAT');

  const exemptTax = computeDualTax(100000, [{ method: 'CASH', amountPaisa: 100000 }], true, false, true);
  assert.equal(exemptTax.taxPaisa, 0);
  assert.equal(exemptTax.taxRateLabel, 'Tax Exempt (0%)');
  assert.equal(exemptTax.digitalSharePct, 0);
});

test('GCC 3-decimal currency formatting (KWD / BHD) and ZATCA Phase-2 TLV encoding', () => {
  const prev = getActiveCurrency();
  try {
    setActiveCurrency('PKR');
    assert.equal(formatPKR(125050), 'Rs 1,250.50');

    setActiveCurrency('KWD');
    assert.equal(formatPKR(1250), 'KD 1.250');

    setActiveCurrency('BHD');
    assert.equal(formatPKR(5005), 'BD 5.005');

    const b64 = generateZatcaTlvBase64(
      'Rektrs Kitchen',
      '310982341200003',
      '2026-12-13T10:00:00Z',
      115000,
      15000
    );
    const bytes = Buffer.from(b64, 'base64');
    assert.equal(bytes[0], 1);
    const len1 = bytes[1];
    assert.equal(bytes.subarray(2, 2 + len1).toString('utf8'), 'Rektrs Kitchen');
    assert.equal(bytes[2 + len1], 2);
  } finally {
    setActiveCurrency(prev);
  }
});

test('Deterministic N-Way Split Check conserves exact integer paisa across guests', () => {
  for (const total of [10003, 99999, 175050, 7]) {
    for (const guests of [2, 3, 5, 7, 11]) {
      const shares = splitNWayPaisa(total, guests);
      assert.equal(shares.length, guests);
      const sum = shares.reduce((acc, s) => acc + s, 0);
      assert.equal(sum, total);
      const min = Math.min(...shares);
      const max = Math.max(...shares);
      assert.ok(max - min <= 1);
    }
  }
});

test('Seeded Double-Entry Accounting Ledger maintains Trial Balance Dr === Cr', () => {
  const db = createInitialDatabase();
  assert.ok(db.journals.length > 0);
  let totalDebit = 0;
  let totalCredit = 0;

  for (const j of db.journals) {
    const jDr = j.lines.reduce((s, l) => s + l.debitPaisa, 0);
    const jCr = j.lines.reduce((s, l) => s + l.creditPaisa, 0);
    assert.equal(jDr, jCr, `Journal ${j.ref} is unbalanced (${jDr} vs ${jCr})`);
    assert.equal(j.balanced, true);
    totalDebit += jDr;
    totalCredit += jCr;
  }
  assert.equal(totalDebit, totalCredit);
});

test('Menu Engineering BCG Matrix accurately classifies Star, Plowhorse, Puzzle, and Dog items', () => {
  const ingredients: Ingredient[] = [
    { id: 'ing-meat', name: 'Beef', unit: 'kg', stockQty: 20, reorderLevel: 5, avgCostPaisa: 100000 },
  ];
  const catalog: MenuItem[] = [
    {
      id: 'star-item',
      name: 'Signature Steak',
      category: 'BBQ',
      pricePaisa: 200000, // 2000 Rs, cost 500 Rs => margin 1500 Rs
      prepMinutes: 12,
      station: 'Grill',
      barcode: '1',
      soldOut86: false,
      modifierGroups: [],
      recipe: [{ ingredientId: 'ing-meat', qtyPerUnit: 0.5 }],
    },
    {
      id: 'plow-item',
      name: 'Budget Slider',
      category: 'Burgers',
      pricePaisa: 40000, // 400 Rs, cost 250 Rs => margin 150 Rs
      prepMinutes: 6,
      station: 'Grill',
      barcode: '2',
      soldOut86: false,
      modifierGroups: [],
      recipe: [{ ingredientId: 'ing-meat', qtyPerUnit: 0.25 }],
    },
    {
      id: 'puzzle-item',
      name: 'Wagyu Platter',
      category: 'BBQ',
      pricePaisa: 300000, // 3000 Rs, cost 500 Rs => margin 2500 Rs
      prepMinutes: 18,
      station: 'Grill',
      barcode: '3',
      soldOut86: false,
      modifierGroups: [],
      recipe: [{ ingredientId: 'ing-meat', qtyPerUnit: 0.5 }],
    },
    {
      id: 'dog-item',
      name: 'Plain Bun',
      category: 'Sides',
      pricePaisa: 20000, // 200 Rs, cost 100 Rs => margin 100 Rs
      prepMinutes: 3,
      station: 'Tandoor',
      barcode: '4',
      soldOut86: false,
      modifierGroups: [],
      recipe: [{ ingredientId: 'ing-meat', qtyPerUnit: 0.1 }],
    },
  ];
  const orders: Order[] = [
    {
      id: 'ord-1',
      orderNumber: '#1',
      idempotencyKey: 'k1',
      shiftId: 's1',
      channel: 'DINE_IN',
      deliveryFeePaisa: 0,
      status: 'PAID',
      items: [
        { lineId: '1', itemId: 'star-item', name: 'Signature Steak', station: 'Grill', prepMinutes: 12, qty: 10, unitPricePaisa: 200000, discountPaisa: 0, modifiers: [] },
        { lineId: '2', itemId: 'plow-item', name: 'Budget Slider', station: 'Grill', prepMinutes: 6, qty: 10, unitPricePaisa: 40000, discountPaisa: 0, modifiers: [] },
        { lineId: '3', itemId: 'puzzle-item', name: 'Wagyu Platter', station: 'Grill', prepMinutes: 18, qty: 1, unitPricePaisa: 300000, discountPaisa: 0, modifiers: [] },
        { lineId: '4', itemId: 'dog-item', name: 'Plain Bun', station: 'Tandoor', prepMinutes: 3, qty: 1, unitPricePaisa: 20000, discountPaisa: 0, modifiers: [] },
      ],
      subtotalPaisa: 2720000,
      discountPaisa: 0,
      taxPaisa: 0,
      taxRateLabel: '0%',
      tipPaisa: 0,
      totalPaisa: 2720000,
      tenders: [{ id: 't1', method: 'CASH', amountPaisa: 2720000 }],
      changeDuePaisa: 0,
      createdAt: new Date().toISOString(),
    },
  ];

  const report = computeMenuEngineeringReport(catalog, ingredients, orders, 'Main');
  const byId = new Map(report.items.map((i) => [i.itemId, i]));
  assert.equal(byId.get('star-item')?.quadrant, 'STAR');
  assert.equal(byId.get('plow-item')?.quadrant, 'PLOWHORSE');
  assert.equal(byId.get('puzzle-item')?.quadrant, 'PUZZLE');
  assert.equal(byId.get('dog-item')?.quadrant, 'DOG');
});

test('Security Helpers: Scrypt PIN hashing, HMAC Session Tokens, and AES-256-GCM BYOC Vault', () => {
  // 1. Scrypt PIN hashing
  const hash = hashStaffPin('9999');
  assert.ok(!hash.includes('9999'));
  assert.equal(verifyStaffPin('9999', hash), true);
  assert.equal(verifyStaffPin('1111', hash), false);

  // 2. Signed Session Tokens
  const token = signSessionToken({
    id: 'staff-mgr',
    name: 'Bilal Khan',
    role: 'MANAGER',
    authMode: 'PIN',
    tenantId: 'rektrs-flagship',
  });
  const verified = verifySignedSessionToken(token);
  assert.equal(verified?.id, 'staff-mgr');
  assert.equal(verified?.role, 'MANAGER');
  assert.equal(verifySignedSessionToken(`${token}tamper`), null);

  // 3. AES-256-GCM BYOC Vault
  const secret = 'sk_live_pra_88412_confidential';
  const envelope = encryptByocSecret(secret);
  assert.equal(envelope.alg, 'AES-256-GCM');
  assert.notEqual(envelope.ciphertext, secret);
  assert.equal(decryptByocSecret(envelope), secret);
  assert.equal(maskSecret(secret), '••••tial');
  assert.throws(() =>
    decryptByocSecret({
      ...envelope,
      ciphertext: Buffer.from('tampered-data').toString('base64'),
    })
  );
});

test('Ingredient-Level Recipe Costing: Yield % adjustment, suggested pricing, and Mandi fluctuation auto-update', () => {
  // 0.25 kg raw chicken at Rs 800/kg with 80% edible yield => 0.3125 kg paid => Rs 250 (25000 paisa)
  assert.equal(computeLineCostPaisa(0.25, 80000, 80), 25000);
  // Suggested price for Rs 320 COGS at 32% target => Rs 1,000 (100000 paisa)
  assert.equal(computeSuggestedPricePaisa(32000, 32), 100000);

  const ingredients: Ingredient[] = [
    { id: 'ing-chicken', name: 'Chicken', unit: 'kg', stockQty: 20, reorderLevel: 5, avgCostPaisa: 80000, defaultYieldPct: 80 },
    { id: 'ing-tomato', name: 'Tomatoes', unit: 'kg', stockQty: 15, reorderLevel: 5, avgCostPaisa: 20000, defaultYieldPct: 100 },
    { id: 'ing-lemon', name: 'Mint & Lime', unit: 'kg', stockQty: 5, reorderLevel: 2, avgCostPaisa: 30000, defaultYieldPct: 100 },
  ];

  const catalog: MenuItem[] = [
    {
      id: 'dish-karahi',
      name: 'Chicken Karahi',
      category: 'Karahi',
      pricePaisa: 120000,
      targetFoodCostPct: 30,
      prepMinutes: 18,
      station: 'Karahi',
      barcode: '101',
      soldOut86: false,
      modifierGroups: [],
      recipe: [
        { ingredientId: 'ing-chicken', qtyPerUnit: 0.25, yieldPct: 80 }, // Rs 250
        { ingredientId: 'ing-tomato', qtyPerUnit: 0.4, yieldPct: 100 }, // Rs 80
      ],
    },
    {
      id: 'dish-mint',
      name: 'Mint Margarita',
      category: 'Drinks',
      pricePaisa: 30000,
      targetFoodCostPct: 25,
      prepMinutes: 3,
      station: 'Drinks',
      barcode: '102',
      soldOut86: false,
      modifierGroups: [],
      recipe: [{ ingredientId: 'ing-lemon', qtyPerUnit: 0.1, yieldPct: 100 }], // Rs 30
    },
  ];

  const baseline = computeRecipeCosting(catalog[0], catalog, ingredients);
  assert.equal(baseline.recipeCostPaisa, 33000); // Rs 330
  assert.equal(baseline.grossProfitPaisa, 87000); // Rs 870
  assert.equal(baseline.foodCostPct, 27.5);
  assert.equal(baseline.overTarget, false);

  // Mandi chicken spikes from Rs 800/kg to Rs 1,000/kg (+25%)
  const impact = computeMandiFluctuationImpact({ 'ing-chicken': 100000 }, catalog, ingredients);
  assert.equal(impact.length, 1);
  assert.equal(impact[0].itemId, 'dish-karahi');
  assert.equal(impact[0].oldCostPaisa, 33000);
  // New chicken line: (0.25 / 0.8) * 100000 = 31250 + 8000 tomatoes = 39250 paisa (Rs 392.50)
  assert.equal(impact[0].newCostPaisa, 39250);
  assert.equal(impact[0].costDeltaPaisa, 6250);
  assert.equal(impact[0].crossedOverTarget, true); // 392.5 / 1200 = 32.7% > 30% target
});

test('Recipe Yield Batch Sizing: Proportional ingredient scaling, base rescaling, and stock sufficiency', () => {
  const ingredients: Ingredient[] = [
    { id: 'ing-chicken', name: 'Chicken', unit: 'kg', stockQty: 5, reorderLevel: 2, avgCostPaisa: 80000, defaultYieldPct: 100 },
    { id: 'ing-tomato', name: 'Tomatoes', unit: 'kg', stockQty: 10, reorderLevel: 2, avgCostPaisa: 20000, defaultYieldPct: 100 },
  ];

  // Base recipe yields 4 portions using 1.0 kg Chicken + 0.8 kg Tomatoes
  const batchDish: MenuItem = {
    id: 'dish-batch-karahi',
    name: 'Karahi Base Batch',
    category: 'Karahi',
    pricePaisa: 100000, // Rs 1,000 per single portion
    recipeYieldQty: 4,
    recipeYieldUnit: 'portions',
    targetFoodCostPct: 30,
    prepMinutes: 20,
    station: 'Karahi',
    barcode: '201',
    soldOut86: false,
    modifierGroups: [],
    recipe: [
      { ingredientId: 'ing-chicken', qtyPerUnit: 1.0, yieldPct: 100 }, // 0.25 kg / portion = Rs 200
      { ingredientId: 'ing-tomato', qtyPerUnit: 0.8, yieldPct: 100 },  // 0.20 kg / portion = Rs 40
    ],
  };

  // Base 4-portion batch => Rs 240/portion, Rs 960 total batch
  const baseCalc = computeRecipeCosting(batchDish, [batchDish], ingredients);
  assert.equal(baseCalc.baseYieldQty, 4);
  assert.equal(baseCalc.targetBatchQty, 4);
  assert.equal(baseCalc.scaleFactor, 1);
  assert.equal(baseCalc.recipeCostPaisa, 24000); // Rs 240 / portion
  assert.equal(baseCalc.batchRecipeCostPaisa, 96000); // Rs 960 for 4 portions
  assert.equal(baseCalc.maxProducibleQty, 20); // 5 kg chicken / 0.25 kg = 20 portions max

  // Scale batch proportionally from 4 portions to 24 portions (6x scale) => exceeds 5 kg chicken stock!
  const scaledCalc = computeRecipeCosting(batchDish, [batchDish], ingredients, {
    targetBatchQty: 24,
  });
  assert.equal(scaledCalc.scaleFactor, 6);
  assert.equal(scaledCalc.lines[0].scaledRawQty, 6); // 1.0 * 6 = 6 kg chicken
  assert.equal(scaledCalc.lines[1].scaledRawQty, 4.8); // 0.8 * 6 = 4.8 kg tomatoes
  assert.equal(scaledCalc.recipeCostPaisa, 24000); // Per-portion COGS invariant
  assert.equal(scaledCalc.batchRecipeCostPaisa, 576000); // Rs 5,760 for 24 portions
  assert.equal(scaledCalc.foodCostPct, 24);
  assert.equal(scaledCalc.shortageCount, 1);
  assert.equal(scaledCalc.lines[0].hasEnoughStock, false);
  assert.equal(scaledCalc.lines[0].stockShortageQty, 1); // Needs 6 kg, has 5 kg => short 1 kg
  assert.equal(scaledCalc.lines[1].hasEnoughStock, true);

  // Rescaling base recipe from 4 -> 10 portions (2.5x) preserves exact per-portion COGS
  const rescaledLines = rescaleRecipeComponents(batchDish.recipe, 4, 10);
  assert.equal(rescaledLines[0].qtyPerUnit, 2.5);
  assert.equal(rescaledLines[1].qtyPerUnit, 2.0);
  const rescaledCalc = computeRecipeCosting(batchDish, [batchDish], ingredients, {
    recipeOverride: rescaledLines,
    baseYieldQtyOverride: 10,
    targetBatchQty: 10,
  });
  assert.equal(rescaledCalc.recipeCostPaisa, 24000);
  assert.equal(rescaledCalc.batchRecipeCostPaisa, 240000);
});

test('Optional Recipe Wastage & Trim Percentage Factor: Toggle ON/OFF, per-line trimLossPct, and dish wastageBufferPct', () => {
  const ingredients: Ingredient[] = [
    { id: 'ing-mutton', name: 'Mutton', unit: 'kg', stockQty: 20, reorderLevel: 5, avgCostPaisa: 200000, defaultYieldPct: 100 },
  ];
  const dish: MenuItem = {
    id: 'dish-mutton-karahi',
    name: 'Mutton Karahi',
    category: 'Karahi',
    pricePaisa: 250000,
    recipeYieldQty: 1,
    recipeYieldUnit: 'portions',
    includeTrimWastage: true,
    wastageBufferPct: 10,
    targetFoodCostPct: 35,
    prepMinutes: 22,
    station: 'Karahi',
    barcode: '301',
    soldOut86: false,
    modifierGroups: [],
    recipe: [
      // 0.4 kg edible @ Rs 2,000/kg = Rs 800 raw base. With 20% trim loss (80% yield): 0.4/0.8 = 0.5 kg = Rs 1,000 (+Rs 200 trim).
      // Plus 10% dish wastage buffer on Rs 1,000 = +Rs 100 => Rs 1,100 net COGS!
      { ingredientId: 'ing-mutton', qtyPerUnit: 0.4, trimLossPct: 20, yieldPct: 80 },
    ],
  };

  const withLoss = computeRecipeCosting(dish, [dish], ingredients);
  assert.equal(withLoss.includeTrimWastage, true);
  assert.equal(withLoss.baseRecipeCostPaisa, 80000);
  assert.equal(withLoss.trimLossCostPaisa, 20000);
  assert.equal(withLoss.wastageBufferCostPaisa, 10000);
  assert.equal(withLoss.totalLossCostPaisa, 30000);
  assert.equal(withLoss.recipeCostPaisa, 110000);
  assert.equal(withLoss.effectiveLossPct, 37.5); // 300 / 800 = 37.5%

  // Toggling optional wastage/trim OFF reverts cleanly to raw base cost (Rs 800)
  const withoutLoss = computeRecipeCosting(dish, [dish], ingredients, {
    includeTrimWastageOverride: false,
  });
  assert.equal(withoutLoss.includeTrimWastage, false);
  assert.equal(withoutLoss.baseRecipeCostPaisa, 80000);
  assert.equal(withoutLoss.trimLossCostPaisa, 0);
  assert.equal(withoutLoss.wastageBufferCostPaisa, 0);
  assert.equal(withoutLoss.recipeCostPaisa, 80000);
  assert.equal(withoutLoss.effectiveLossPct, 0);

  // Batch scaling 5x scales base, trim loss, and wastage buffer proportionally
  const batch5x = computeRecipeCosting(dish, [dish], ingredients, {
    targetBatchQty: 5,
  });
  assert.equal(batch5x.batchBaseRecipeCostPaisa, 400000);
  assert.equal(batch5x.batchTrimLossCostPaisa, 100000);
  assert.equal(batch5x.batchWastageBufferCostPaisa, 50000);
  assert.equal(batch5x.batchRecipeCostPaisa, 550000);
});

test('Multi-Tenant Isolation: Blocks cross-tenant header spoofing for branch staff while allowing Platform Admin', () => {
  const cashierSession = {
    id: 'staff-c1',
    name: 'Ali',
    role: 'CASHIER' as const,
    authMode: 'PIN' as const,
    tenantId: 'branch-a',
  };
  const ownerSession = {
    id: 'staff-o1',
    name: 'Salman',
    role: 'OWNER' as const,
    authMode: 'OIDC' as const,
    tenantId: 'branch-a',
  };
  const platformAdminSession = {
    id: 'super-1',
    name: 'Platform Admin',
    role: 'PLATFORM_ADMIN' as const,
    authMode: 'OIDC' as const,
    tenantId: 'rektrs-flagship',
  };

  // Same-tenant access succeeds
  assert.deepEqual(resolveAuthorizedTenantId(cashierSession, 'branch-a', 'rektrs-flagship'), {
    tenantId: 'branch-a',
    crossTenantBlocked: false,
  });
  // Cross-tenant spoof is strictly denied for Cashier & Owner
  assert.equal(resolveAuthorizedTenantId(cashierSession, 'branch-b', 'rektrs-flagship').crossTenantBlocked, true);
  assert.equal(resolveAuthorizedTenantId(ownerSession, 'branch-b', 'rektrs-flagship').crossTenantBlocked, true);
  // Platform Admin can access any tenant
  assert.deepEqual(resolveAuthorizedTenantId(platformAdminSession, 'branch-b', 'rektrs-flagship'), {
    tenantId: 'branch-b',
    crossTenantBlocked: false,
  });
});

test('SSRF Outbound URL Validator & Constant-Time HMAC Webhook Verification', async () => {
  // Private/metadata IPs & schemes must be rejected
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('10.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('192.168.1.50'), true);
  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);

  assert.equal((await validateOutboundHttpUrl('http://127.0.0.1:8080/hook')).ok, false);
  assert.equal((await validateOutboundHttpUrl('http://169.254.169.254/latest/meta-data')).ok, false);
  assert.equal((await validateOutboundHttpUrl('http://localhost:3000/api/health')).ok, false);
  assert.equal((await validateOutboundHttpUrl('file:///etc/passwd')).ok, false);

  // HMAC-SHA256 webhook signature verification
  const secret = 'whsec_test_99123456';
  const body = JSON.stringify({ eventId: 'evt-101', amountPaisa: 120000, status: 'PAID' });
  const sig = computeHmacSha256Hex(secret, body);

  assert.equal(verifyHmacSha256Signature(secret, body, sig), true);
  assert.equal(verifyHmacSha256Signature(secret, body, `sha256=${sig}`), true);
  assert.equal(verifyHmacSha256Signature(secret, `${body} `, sig), false);
  assert.equal(verifyHmacSha256Signature(secret, body, 'deadbeef'), false);
});

test('Production Branch Onboarding: CSV menu parser & clean zero-demo database with hashed custom PINs', () => {
  const csv = `Name,Category,Price,Station,PrepMinutes
Smash Burger,Burgers,950,Grill,8
Chicken Tikka,BBQ,1200,Grill,15
Fresh Lime,Drinks,250,Drinks,2`;
  const parsed = parseMenuCsv(csv);
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].name, 'Smash Burger');
  assert.equal(parsed[0].pricePaisa, 95000);
  assert.equal(parsed[2].category, 'Drinks');

  const cleanDb = createCleanProductionDatabase({
    restaurantName: 'DHA Grill House',
    branchName: 'DHA Phase 6 Flagship',
    currency: 'PKR',
    packageTier: 'SCALE',
    taxRegime: 'PRA_PK',
    ownerName: 'Salman Tariq',
    ownerPin: '7482',
    staff: [{ name: 'Usman Cashier', role: 'CASHIER', pin: '4829' }],
    menuItems: parsed,
  });

  // Zero demo orders, zero demo journals, zero plaintext PINs!
  assert.equal(cleanDb.orders.length, 0);
  assert.equal(cleanDb.journals.length, 0);
  assert.equal(cleanDb.catalog.length, 3);
  assert.equal(cleanDb.staff.length, 2);

  for (const st of cleanDb.staff) {
    assert.equal(st.pin, undefined);
    assert.ok(st.pinHash && st.pinHash.length > 20 && st.pinHash.includes(':'));
  }
  assert.equal(verifyStaffPin('7482', cleanDb.staff[0].pinHash || ''), true);
  assert.equal(verifyStaffPin('9999', cleanDb.staff[0].pinHash || ''), false);
  assert.equal(verifyStaffPin('4829', cleanDb.staff[1].pinHash || ''), true);
});

test('Aggregator Hub: External Rider Bypass, Discrepancy Audit, Post-Cook Claims & Balanced Account 1205 Payout Journal', () => {
  // Rule 1: Detect Foodpanda Own Delivery (expeditionType == "delivery" && delivery.riderPickupTime != null)
  const ownDelivery = detectExternalRiderDelivery({
    expeditionType: 'delivery',
    delivery: { riderPickupTime: '2026-12-13T18:30:00Z' },
  });
  assert.equal(ownDelivery.externalRiderOnly, true);
  assert.equal(ownDelivery.expeditionType, 'delivery');

  const pickupOnly = detectExternalRiderDelivery({
    expeditionType: 'pickup',
    delivery: null,
  });
  assert.equal(pickupOnly.externalRiderOnly, false);

  // Rule 4: Weekly CSV payout reconciliation & balanced double-entry journal
  const posOrders: Order[] = [
    {
      id: 'ord-fp-1',
      orderNumber: 'FP-101',
      idempotencyKey: 'agg-fp-1',
      shiftId: 'shift-1',
      channel: 'FOODPANDA',
      deliveryFeePaisa: 0,
      status: 'HANDED_TO_PARTNER',
      items: [],
      subtotalPaisa: 280000,
      discountPaisa: 0,
      taxPaisa: 20000,
      taxRateLabel: '5%',
      tipPaisa: 0,
      totalPaisa: 300000,
      tenders: [{ id: 't-1', method: 'AGGREGATOR_RECEIVABLE', amountPaisa: 300000 }],
      changeDuePaisa: 0,
      createdAt: '2026-12-13T10:00:00Z',
      aggregatorMeta: {
        platform: 'FOODPANDA',
        aggregatorOrderId: 'FP-8842',
        shortPickupCode: '#8842',
        expeditionType: 'delivery',
        externalRiderOnly: true,
        state: 'HANDED_TO_PARTNER',
        riderState: 'ORDER_PICKED_UP',
        settlementStatus: 'SETTLED_EXTERNAL',
        ledgerAccountCode: '1205',
        aggregatorGrossPaisa: 300000,
        posBaseGrossPaisa: 240000,
        expectedCommissionPaisa: 66000, // 22%
        compensationClaimPaisa: 0,
        prepMinutes: 20,
        callbackUrls: {},
        callbackLog: [],
      },
    },
    {
      id: 'ord-fp-2',
      orderNumber: 'FP-102',
      idempotencyKey: 'agg-fp-2',
      shiftId: 'shift-1',
      channel: 'FOODPANDA',
      deliveryFeePaisa: 0,
      status: 'PARTNER_COMPENSATION_CLAIM',
      items: [],
      subtotalPaisa: 190000,
      discountPaisa: 0,
      taxPaisa: 10000,
      taxRateLabel: '5%',
      tipPaisa: 0,
      totalPaisa: 200000,
      tenders: [{ id: 't-2', method: 'AGGREGATOR_RECEIVABLE', amountPaisa: 200000 }],
      changeDuePaisa: 0,
      createdAt: '2026-12-13T11:00:00Z',
      aggregatorMeta: {
        platform: 'FOODPANDA',
        aggregatorOrderId: 'FP-8843',
        shortPickupCode: '#8843',
        expeditionType: 'delivery',
        externalRiderOnly: true,
        state: 'PARTNER_COMPENSATION_CLAIM',
        riderState: 'RIDER_ARRIVING',
        settlementStatus: 'CLAIM_PENDING',
        ledgerAccountCode: '1205',
        aggregatorGrossPaisa: 200000,
        posBaseGrossPaisa: 165000,
        expectedCommissionPaisa: 44000,
        compensationClaimPaisa: 200000,
        prepMinutes: 20,
        cookingStartedAt: '2026-12-13T11:03:00Z',
        callbackUrls: {},
        callbackLog: [],
      },
    },
  ];

  // CSV contains FP-8842 with overcharged commission (Rs 760 instead of Rs 660) + omits FP-8843 post-cook claim
  const csv = `aggregator_order_id,gross_pkr,commission_pkr,promo_discount_pkr,wht_pkr,net_payout_pkr
FP-8842,3000,760,150,60,2030`;
  const rows = parseAggregatorPayoutCsv(csv);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].netPayoutPaisa, 203000);

  const recon = reconcileAggregatorPayout({
    platform: 'FOODPANDA',
    statementReference: 'FP-WK-50',
    commissionPct: 22,
    csvRows: rows,
    posOrders,
  });

  // Both discrepancies must be caught
  assert.equal(recon.discrepancyCount, 2);
  assert.equal(recon.lines.find((l) => l.aggregatorOrderId === 'FP-8842')?.discrepancyCode, 'COMMISSION_OVERCHARGE');
  assert.equal(recon.lines.find((l) => l.aggregatorOrderId === 'FP-8843')?.discrepancyCode, 'LATE_CANCEL_CLAIM_UNPAID');

  // Verify single balanced double-entry journal: Dr 1010 + Dr 5201 + Dr 5205 + Dr 1402 === Cr 1205
  const totalDr = recon.journalPreview.reduce((s, l) => s + l.debitPaisa, 0);
  const totalCr = recon.journalPreview.reduce((s, l) => s + l.creditPaisa, 0);
  assert.equal(totalDr, totalCr);
  assert.equal(totalCr, 300000);
  assert.equal(recon.journalPreview.find((l) => l.accountCode === '1010')?.debitPaisa, 203000);
  assert.equal(recon.journalPreview.find((l) => l.accountCode === '5201')?.debitPaisa, 76000);
  assert.equal(recon.journalPreview.find((l) => l.accountCode === '5205')?.debitPaisa, 15000);
  assert.equal(recon.journalPreview.find((l) => l.accountCode === '1402')?.debitPaisa, 6000);
  assert.equal(recon.journalPreview.find((l) => l.accountCode === '1205')?.creditPaisa, 300000);
});

test('Integrations Hub: Foodpanda & Yango Food plugins registered with encrypted secret vault & masked client serialization', () => {
  const fp = SUPPORTED_INTEGRATION_PROVIDERS.find((p) => p.providerId === 'FOODPANDA');
  const yango = SUPPORTED_INTEGRATION_PROVIDERS.find((p) => p.providerId === 'YANGO_FOOD');
  assert.ok(fp, 'FOODPANDA provider must be registered');
  assert.ok(yango, 'YANGO_FOOD provider must be registered');
  assert.equal(fp.category, 'AGGREGATOR');
  assert.equal(fp.webhookPathSegment, 'foodpanda');
  assert.equal(yango.category, 'AGGREGATOR');
  assert.equal(yango.webhookPathSegment, 'yango_food');

  const rawSecret = 'fp_live_whsec_9a8b7c6d5e4f3a2b1c0d';
  const encrypted = encryptByocSecret(rawSecret);
  const storedRow = {
    id: 'int-fp-1',
    tenantId: 'rektrs-flagship',
    providerId: 'FOODPANDA',
    category: 'AGGREGATOR' as const,
    endpointUrl: 'https://integration-middleware.as.restaurant-partners.com/v2',
    merchantId: 'PK-LHR-9901',
    encryptedSecretJson: encrypted,
    secretPreview: maskSecret(rawSecret),
    enabled: true,
    status: 'CONFIGURED' as const,
    lastHttpStatus: 200,
    lastError: null,
    lastTestedAt: new Date().toISOString(),
  };

  // Server resolves decrypted secret accurately
  assert.equal(resolveIntegrationSecret(storedRow), rawSecret);

  // Client payload strictly masks secret and never leaks plaintext or encrypted ciphertext
  const clientView = sanitizeIntegrationForClient(storedRow);
  const serialized = JSON.stringify(clientView);
  assert.equal(clientView.secretPreview, '••••1c0d');
  assert.equal(serialized.includes(rawSecret), false);
  assert.equal(serialized.includes(encrypted.ciphertext), false);
});

test('Sandbox Quarantine: Sandbox sessions are strictly locked to rektrs-sandbox even with elevated roles', () => {
  const sandboxOwner = {
    id: 'sb-owner',
    name: 'Sandbox Owner',
    role: 'OWNER' as const,
    authMode: 'OIDC' as const,
    tenantId: 'rektrs-sandbox',
    isSandboxSession: true,
  };
  const spoofedSandboxAdmin = {
    id: 'sb-admin',
    name: 'Forged Admin',
    role: 'PLATFORM_ADMIN' as const,
    authMode: 'OIDC' as const,
    tenantId: 'rektrs-sandbox',
    isSandboxSession: true,
  };

  // Accessing rektrs-sandbox succeeds
  assert.deepEqual(resolveAuthorizedTenantId(sandboxOwner, 'rektrs-sandbox', 'rektrs-flagship'), {
    tenantId: 'rektrs-sandbox',
    crossTenantBlocked: false,
  });

  // Attempting to switch to production tenant is strictly blocked
  assert.equal(resolveAuthorizedTenantId(sandboxOwner, 'rektrs-flagship', 'rektrs-flagship').crossTenantBlocked, true);
  assert.equal(
    resolveAuthorizedTenantId(spoofedSandboxAdmin, 'rektrs-flagship', 'rektrs-flagship').crossTenantBlocked,
    true
  );

  // Even signed tokens preserve isSandboxSession across round-trip verification
  const signed = signSessionToken(sandboxOwner);
  const verified = verifySignedSessionToken(signed);
  assert.equal(verified?.isSandboxSession, true);
  assert.equal(verified?.tenantId, 'rektrs-sandbox');
});

test('Server-Side Pricing & Discount/Tax-Exempt Authorization: Rejects client price tampering and unauthorized overrides', () => {
  const catalog: MenuItem[] = [
    {
      id: 'item-burger',
      name: 'Smash Burger',
      category: 'Burgers',
      pricePaisa: 100000, // Rs 1,000
      prepMinutes: 8,
      station: 'Grill',
      barcode: 'B1',
      soldOut86: false,
      modifierGroups: [
        {
          id: 'mg-1',
          name: 'Add-ons',
          minSelect: 0,
          maxSelect: 2,
          options: [{ id: 'opt-cheese', label: 'Extra Cheese', pricePaisa: 15000 }], // Rs 150
        },
      ],
      recipe: [],
    },
  ];

  // Client attempts to tamper unitPricePaisa to 1 paisa and modifier price to -50000 paisa
  const tamperedItems: OrderItem[] = [
    {
      lineId: 'line-1',
      itemId: 'item-burger',
      name: 'Fake Free Burger',
      station: 'Grill',
      prepMinutes: 1,
      qty: 2,
      unitPricePaisa: 1,
      discountPaisa: 0,
      modifiers: [{ groupId: 'mg-1', optionId: 'opt-cheese', label: 'Extra Cheese', pricePaisa: -50000 }],
    },
  ];

  const recomputed = recomputeOrderItemsServerSide({
    items: tamperedItems,
    catalog,
    branchName: 'Flagship',
    happyHourActive: false,
  });
  assert.equal(recomputed.ok, true);
  if (recomputed.ok) {
    // Must be (100000 + 15000) * 2 = 230000 paisa
    assert.equal(recomputed.sanitizedItems[0].unitPricePaisa, 115000);
    assert.equal(recomputed.sanitizedItems[0].modifiers[0].pricePaisa, 15000);
    assert.equal(recomputed.subtotalPaisa, 230000);
  }

  // Unknown item rejected
  const unknownRes = recomputeOrderItemsServerSide({
    items: [{ ...tamperedItems[0], itemId: 'non-existent-item' }],
    catalog,
    branchName: 'Flagship',
    happyHourActive: false,
  });
  assert.equal(unknownRes.ok, false);

  // Cashier cannot set taxExempt or >20% discount without Manager PIN
  const taxBypass = validateOrderAuthorizations({
    actorRole: 'CASHIER',
    hasValidManagerPin: false,
    taxExempt: true,
    subtotalPaisa: 100000,
    discountPaisa: 0,
  });
  assert.equal(taxBypass.ok, false);

  const bigDiscount = validateOrderAuthorizations({
    actorRole: 'CASHIER',
    hasValidManagerPin: false,
    taxExempt: false,
    subtotalPaisa: 100000,
    discountPaisa: 25000, // 25% > 20%
  });
  assert.equal(bigDiscount.ok, false);

  // Valid Manager PIN authorizes both
  const managerOverride = validateOrderAuthorizations({
    actorRole: 'CASHIER',
    hasValidManagerPin: true,
    taxExempt: true,
    subtotalPaisa: 100000,
    discountPaisa: 50000,
  });
  assert.equal(managerOverride.ok, true);
});

test('Two-Phase Atomic Tenders: Zero balance mutation on rejected orders and blocks split Gift Card double-spend', () => {
  const customers: Customer[] = [
    {
      id: 'cust-1',
      name: 'Ahmed Raza',
      phone: '03001234567',
      address: 'DHA Phase 6, Lahore',
      loyaltyCashbackPaisa: 20000, // Rs 200
      creditLimitPaisa: 50000, // Rs 500 limit
      currentDuePaisa: 40000, // Rs 400 already due (only Rs 100 remaining)
    },
  ];
  const giftCards: GiftCard[] = [
    { code: 'REK-GC-1000', balancePaisa: 100000, issuedTo: 'Ahmed Raza' },
  ];
  const corporates: CorporateAccount[] = [];

  // Scenario 1: Valid Gift Card + valid Loyalty + Udhaar exceeding credit limit => must reject AND leave Gift Card & Loyalty untouched!
  const failedPlan = validateAndPlanTenderMutations({
    tenders: [
      { id: 't1', method: 'GIFT_CARD', amountPaisa: 50000, reference: 'REK-GC-1000' },
      { id: 't2', method: 'UDHAAR', amountPaisa: 30000 }, // exceeds Rs 100 remaining limit
    ],
    totalPaisa: 80000,
    appliedLoyalty: 10000,
    customerId: 'cust-1',
    customers,
    giftCards,
    corporates,
    m07Active: true,
  });
  assert.equal(failedPlan.ok, false);
  assert.equal(giftCards[0].balancePaisa, 100000);
  assert.equal(customers[0].loyaltyCashbackPaisa, 20000);
  assert.equal(customers[0].currentDuePaisa, 40000);

  // Scenario 2: Same Gift Card split across two tender lines summing > balance (double-spend attempt)
  const doubleSpendPlan = validateAndPlanTenderMutations({
    tenders: [
      { id: 't1', method: 'GIFT_CARD', amountPaisa: 60000, reference: 'REK-GC-1000' },
      { id: 't2', method: 'GIFT_CARD', amountPaisa: 60000, reference: 'rek-gc-1000' },
    ],
    totalPaisa: 120000,
    appliedLoyalty: 0,
    customers,
    giftCards,
    corporates,
    m07Active: true,
  });
  assert.equal(doubleSpendPlan.ok, false);
  assert.equal(giftCards[0].balancePaisa, 100000);

  // Scenario 3: Valid payment plan commits cleanly
  const validPlan = validateAndPlanTenderMutations({
    tenders: [
      { id: 't1', method: 'GIFT_CARD', amountPaisa: 60000, reference: 'REK-GC-1000' },
      { id: 't2', method: 'UDHAAR', amountPaisa: 10000 },
    ],
    totalPaisa: 70000,
    appliedLoyalty: 5000,
    customerId: 'cust-1',
    customers,
    giftCards,
    corporates,
    m07Active: true,
  });
  assert.equal(validPlan.ok, true);
  if (validPlan.ok) {
    validPlan.commit();
    assert.equal(giftCards[0].balancePaisa, 40000);
    assert.equal(customers[0].loyaltyCashbackPaisa, 15000);
    assert.equal(customers[0].currentDuePaisa, 50000);
  }
});

test('Real-Time KDS Bump Sync: Tenant-isolated SSE kds:bump and kds:recall delivery across POS, Waiter, and Expo terminals', () => {
  const makeMockRes = () => {
    const frames: string[] = [];
    return {
      frames,
      writableEnded: false,
      destroyed: false,
      status() {
        return this;
      },
      setHeader() {
        return this;
      },
      flushHeaders() {},
      write(chunk: string) {
        frames.push(chunk);
        return true;
      },
    };
  };

  const kdsRes = makeMockRes();
  const posRes = makeMockRes();
  const otherTenantRes = makeMockRes();

  const cleanupKds = registerSseClient({
    tenantId: 'branch-kds-test',
    clientId: 'term-kds-1',
    surface: 'KDS',
    role: 'KITCHEN',
    userName: 'Chef Bilal',
    res: kdsRes as never,
  });
  const cleanupPos = registerSseClient({
    tenantId: 'branch-kds-test',
    clientId: 'term-pos-1',
    surface: 'POS',
    role: 'CASHIER',
    userName: 'Cashier Sara',
    res: posRes as never,
  });
  const cleanupOther = registerSseClient({
    tenantId: 'branch-other-tenant',
    clientId: 'term-other-1',
    surface: 'KDS',
    role: 'KITCHEN',
    userName: 'Other Chef',
    res: otherTenantRes as never,
  });

  try {
    const presence = getTenantPresence('branch-kds-test');
    assert.equal(presence.count, 2);
    assert.equal(presence.bySurface.KDS, 1);
    assert.equal(presence.bySurface.POS, 1);

    const bumpSeq = broadcastTenantEvent(
      'branch-kds-test',
      'kds:bump',
      {
        action: 'BUMP',
        ticketId: 'kds-1001',
        orderNumber: '#1001',
        status: 'BUMPED',
        tableId: 'tbl-2',
        tableStatus: 'FOOD_READY',
        actor: 'Chef Bilal',
      },
      'term-kds-1'
    );

    const posBumpFrame = posRes.frames.find((f) => f.includes('event: kds:bump'));
    assert.ok(posBumpFrame, 'POS terminal in same branch must receive kds:bump frame');
    assert.ok(posBumpFrame.includes('"ticketId":"kds-1001"'));
    assert.ok(posBumpFrame.includes('"tableStatus":"FOOD_READY"'));

    // Originating KDS terminal is excluded from echo; other tenant is strictly isolated
    assert.equal(kdsRes.frames.some((f) => f.includes('event: kds:bump')), false);
    assert.equal(otherTenantRes.frames.some((f) => f.includes('event: kds:bump')), false);

    const recallSeq = broadcastTenantEvent(
      'branch-kds-test',
      'kds:recall',
      {
        action: 'RECALL',
        ticketId: 'kds-1001',
        orderNumber: '#1001',
        status: 'ACTIVE',
        tableId: 'tbl-2',
        tableStatus: 'OCCUPIED',
        actor: 'Chef Bilal',
      },
      'term-kds-1'
    );
    assert.ok(recallSeq > bumpSeq, 'Monotonic SSE sequence must advance on recall');
    assert.ok(posRes.frames.some((f) => f.includes('event: kds:recall') && f.includes('"tableStatus":"OCCUPIED"')));
  } finally {
    cleanupKds();
    cleanupPos();
    cleanupOther();
  }
});

test('CORE-01: Close-Z PreCloseCheck blocks unsettled M-06 in-house rider float & validates Cash Events', () => {
  const db = createInitialDatabase();
  const riders = [
    {
      id: 'rid-inhouse-1',
      name: 'Imran Rider',
      phone: '0300-1112233',
      status: 'ON_DELIVERY' as const,
      openingFloatPaisa: 200000,
      codCollectedPaisa: 450000,
      assignedOrderIds: ['ord-del-1'],
    },
  ];
  const blockers = runCloseZPreChecks({
    m06Active: true,
    riders,
    orders: db.orders,
    shiftId: 'shift-1',
  });
  assert.equal(blockers.length, 1);
  assert.equal(blockers[0].code, 'UNSETTLED_RIDER_FLOAT');
  assert.equal(blockers[0].moduleId, 'M-06');

  // Settling rider float clears the blocker
  riders[0].openingFloatPaisa = 0;
  riders[0].codCollectedPaisa = 0;
  riders[0].assignedOrderIds = [];
  assert.equal(
    runCloseZPreChecks({ m06Active: true, riders, orders: db.orders, shiftId: 'shift-1' }).length,
    0
  );

  // Cash Events require Manager PIN for cashier NO_SALE & large PAY_OUT
  const cashierNoSaleFail = validateCashEventInput({
    type: 'NO_SALE',
    amountPaisa: 0,
    reasonCode: 'MAKE_CHANGE',
    reason: 'Making change',
    actorRole: 'CASHIER',
    managerPinVerified: false,
  });
  assert.equal(cashierNoSaleFail.ok, false);

  const cashierNoSalePass = validateCashEventInput({
    type: 'NO_SALE',
    amountPaisa: 0,
    reasonCode: 'MAKE_CHANGE',
    reason: 'Making change',
    actorRole: 'CASHIER',
    managerPinVerified: true,
  });
  assert.equal(cashierNoSalePass.ok, true);
});

test('CORE-03: Proportional Mixed-Tender Dual-Tax (deterministic 1-paisa remainder), exact Refund Tax Reversal & Void Proof', () => {
  // Odd subtotal (10001 paisa) split across 3 tenders: 2-paisa remainder goes deterministically to tender[0]
  const split = computeDualTax(
    10001,
    [
      { method: 'CASH', amountPaisa: 10000 },
      { method: 'CARD', amountPaisa: 10000 },
      { method: 'RAAST', amountPaisa: 10000 },
    ],
    true,
    false,
    false,
    { cashTaxBps: 1600, digitalTaxBps: 800 }
  );
  assert.equal(split.allocations.length, 3);
  const sumBases = split.allocations.reduce((s, a) => s + a.taxableBasePaisa, 0);
  assert.equal(sumBases, 10001);
  assert.equal(split.allocations[0].taxableBasePaisa, 3335);
  assert.equal(split.allocations[1].taxableBasePaisa, 3333);
  assert.equal(split.allocations[2].taxableBasePaisa, 3333);
  assert.equal(split.cashTaxPaisa + split.digitalTaxPaisa, split.taxPaisa);
  assert.ok(split.savingsVsCashPaisa > 0);

  // Exact refund tax reversal preserves original cash vs digital tax split
  const fullRev = computeRefundTaxReversal(split.allocations, 10001);
  assert.equal(fullRev.cashTaxReversalPaisa, split.cashTaxPaisa);
  assert.equal(fullRev.digitalTaxReversalPaisa, split.digitalTaxPaisa);
  assert.equal(fullRev.totalTaxReversalPaisa, split.taxPaisa);

  // Live Owner-Session Void Proof vs Cashier requiring Manager PIN
  const ownerProof = verifyVoidAuthorization({
    actorRole: 'OWNER',
    actorName: 'Hamza Owner',
    ownerSessionConfirmed: true,
    managerPinSigner: null,
    reasonCode: 'CUSTOMER_CHANGED_MIND',
    reason: 'Cancelled before cooking',
  });
  assert.equal(ownerProof.ok, true);
  if (ownerProof.ok) {
    assert.equal(ownerProof.authMode, 'OWNER_SESSION_OIDC');
  }

  const cashierDenied = verifyVoidAuthorization({
    actorRole: 'CASHIER',
    actorName: 'Ali Cashier',
    ownerSessionConfirmed: true,
    managerPinSigner: null,
    reasonCode: 'CUSTOMER_CHANGED_MIND',
    reason: 'Cancelled',
  });
  assert.equal(cashierDenied.ok, false);
});

test('CORE-04: Open Food Facts allergen tags normalize cleanly to standardized KDS / QR tags', () => {
  const normalized = normalizeStandardAllergens([
    'en:gluten',
    'en:milk',
    'en:tree-nuts',
    'en:soybeans',
    'en:eggs',
    'en:wheat',
  ]);
  assert.deepEqual(normalized, ['Gluten', 'Dairy', 'Nuts', 'Soy', 'Eggs']);
});

test('CORE-05: Manager PIN Udhaar Limit Override & chronological Khata Statement running balance', () => {
  const customers: Customer[] = [
    {
      id: 'cust-1',
      name: 'Tariq Traders',
      phone: '0300-9998877',
      address: 'Gulberg III, Lahore',
      creditLimitPaisa: 100000,
      currentDuePaisa: 80000,
      loyaltyCashbackPaisa: 0,
    },
  ];
  const denied = validateAndPlanTenderMutations({
    tenders: [{ id: 't1', method: 'UDHAAR', amountPaisa: 50000 }],
    totalPaisa: 50000,
    appliedLoyalty: 0,
    m07Active: false,
    customerId: 'cust-1',
    customers,
    corporates: [],
    giftCards: [],
  });
  assert.equal(denied.ok, false);

  const overridden = validateAndPlanTenderMutations({
    tenders: [{ id: 't1', method: 'UDHAAR', amountPaisa: 50000 }],
    totalPaisa: 50000,
    appliedLoyalty: 0,
    m07Active: false,
    customerId: 'cust-1',
    customers,
    corporates: [],
    giftCards: [],
    udhaarManagerOverride: {
      verified: true,
      managerName: 'Bilal Manager',
    },
  });
  assert.equal(overridden.ok, true);
  if (overridden.ok) {
    assert.ok(overridden.udhaarOverrideAudit?.includes('Udhaar limit override'));
  }

  // Khata Statement running balance calculation
  const db = createInitialDatabase();
  const targetCust = db.customers[0];
  const khataEvents = [
    {
      id: 'ke-1',
      customerId: targetCust.id,
      customerName: targetCust.name,
      eventKind: 'DUE_COLLECTION' as const,
      amountPaisa: 50000,
      runningBalancePaisa: Math.max(0, targetCust.currentDuePaisa - 50000),
      method: 'RAAST' as const,
      createdAt: new Date().toISOString(),
      authorizedBy: 'Cashier',
    },
  ];
  const stmt = buildCustomerKhataStatement({
    customer: targetCust,
    orders: db.orders,
    khataEvents,
  });
  assert.equal(stmt.customerId, targetCust.id);
  assert.ok(stmt.rows.some((r) => r.creditPaisa === 50000));
});

test('CORE-06: Additive v3.1 Chart of Accounts seed includes all 10 required accounts', () => {
  const codes = new Set(V31_COA_SEED.map((a) => a.accountCode));
  for (const requiredCode of [
    '1205',
    '1402',
    '1405',
    '2205',
    '2210-CASH',
    '2210-DIGITAL',
    '5101',
    '5102',
    '5201',
    '5205',
  ]) {
    assert.ok(codes.has(requiredCode), `Missing required v3.1 COA account ${requiredCode}`);
  }
});







