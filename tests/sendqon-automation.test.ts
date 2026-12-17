import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTOMATION_CATEGORY_LABELS,
  SENDQON_50_WORKFLOW_TEMPLATES,
  type AutomationCategory,
} from '../server/services/sendqon-workflow-catalog.ts';
import {
  __resetCouponsForTests,
  generateDynamicCoupon,
  normalizePkPhone,
  redeemDynamicCouponAtomic,
  revokeDynamicCoupon,
  validateDynamicCoupon,
} from '../server/services/coupon-service.ts';
import {
  __resetAutomationsForTests,
  computeAutomationRoiAnalytics,
  ensureTenantWorkflowsSeeded,
  evaluatePktQuietHours,
  executeAutomationWorkflow,
  processInboundOptOutKeyword,
  updateTenantWorkflow,
} from '../server/services/sendqon-automation-engine.ts';

// Helper: 2026-06-15 14:00:00 PKT (UTC+5) = 09:00:00Z (outside quiet hours)
const DAYTIME_PKT_MS = Date.parse('2026-06-15T09:00:00.000Z');
// Helper: 2026-06-15 23:30:00 PKT (UTC+5) = 18:30:00Z (inside quiet hours 11PM-10AM PKT)
const QUIET_NIGHT_PKT_MS = Date.parse('2026-06-15T18:30:00.000Z');
// Helper: 2026-06-16 08:15:00 PKT (UTC+5) = 03:15:00Z (inside quiet hours)
const QUIET_MORNING_PKT_MS = Date.parse('2026-06-16T03:15:00.000Z');

describe('Phase 5 — Sendqon 50-Workflow Catalog Integrity', () => {
  it('ships exactly 50 unique workflows across all 10 categories (5 per category) with bilingual templates and mandatory caps', () => {
    assert.equal(SENDQON_50_WORKFLOW_TEMPLATES.length, 50);
    const categories = Object.keys(AUTOMATION_CATEGORY_LABELS) as AutomationCategory[];
    assert.equal(categories.length, 10);

    const uniqueKeys = new Set<string>();
    for (const cat of categories) {
      const inCat = SENDQON_50_WORKFLOW_TEMPLATES.filter((w) => w.category === cat);
      assert.equal(inCat.length, 5, `Category ${cat} must have exactly 5 workflows`);
    }

    for (const wf of SENDQON_50_WORKFLOW_TEMPLATES) {
      assert.ok(!uniqueKeys.has(wf.key), `Duplicate workflow key: ${wf.key}`);
      uniqueKeys.add(wf.key);
      assert.ok(wf.templateEn.length > 10, `Missing English template on ${wf.key}`);
      assert.ok(wf.templateUr.length > 10, `Missing Urdu template on ${wf.key}`);
      if (wf.discountType !== 'NONE') {
        assert.ok(wf.maxDiscountPaisa > 0, `Guardrail #3 violated: ${wf.key} must have maxDiscountPaisa > 0`);
        assert.ok(wf.monthlyBudgetCapPaisa > 0, `Guardrail #2 violated: ${wf.key} must have monthlyBudgetCapPaisa > 0`);
      }
    }
  });
});

describe('Phase 5 — All 6 Mandatory Profit-Protection Guardrails & Phone-Locked Single-Use Coupons', () => {
  beforeEach(() => {
    __resetCouponsForTests();
    __resetAutomationsForTests();
  });

  it('Guardrail #1 & #3: blocks double discounting (manual/Happy Hour) and strictly clamps percentage discount to mandatory maxDiscountPaisa', () => {
    const workflows = ensureTenantWorkflowsSeeded('t-auto-1');
    const firstWf = workflows.find((w) => w.key === 'ACQ_FIRST_VISIT_WELCOME')!;
    // Rejects PATCH removing mandatory maxDiscountPaisa
    const badPatch = updateTenantWorkflow('t-auto-1', firstWf.id, {
      discountType: 'PERCENT',
      discountValue: 20,
      maxDiscountPaisa: 0,
    });
    assert.equal(badPatch.ok, false);
    assert.equal(badPatch.error, 'MANDATORY_MAX_DISCOUNT_CAP_REQUIRED');

    const coupon = generateDynamicCoupon({
      tenantId: 't-auto-1',
      workflowId: firstWf.id,
      workflowKey: firstWf.key,
      customerPhone: '0300-1234567',
      discountType: 'PERCENT',
      discountValue: 10,
      maxDiscountPaisa: 30000, // Rs 300 max cap
      minOrderPaisa: 100000, // Rs 1,000 min
      validityDays: 7,
      nowMs: DAYTIME_PKT_MS,
    });

    assert.ok(coupon.code.startsWith('REK-'));
    assert.equal(normalizePkPhone('0300-1234567'), '923001234567');

    // Double discounting blocked if existing manual discount > 0
    const stackedManual = validateDynamicCoupon({
      tenantId: 't-auto-1',
      code: coupon.code,
      customerPhone: '+92 300 1234567',
      subtotalPaisa: 500000,
      existingDiscountPaisa: 10000,
      nowMs: DAYTIME_PKT_MS,
    });
    assert.equal(stackedManual.valid, false);
    assert.equal(stackedManual.error, 'DOUBLE_DISCOUNT_FORBIDDEN');

    // Double discounting blocked if Happy Hour active
    const stackedHappy = validateDynamicCoupon({
      tenantId: 't-auto-1',
      code: coupon.code,
      customerPhone: '03001234567',
      subtotalPaisa: 500000,
      happyHourActive: true,
      nowMs: DAYTIME_PKT_MS,
    });
    assert.equal(stackedHappy.valid, false);
    assert.equal(stackedHappy.error, 'DOUBLE_DISCOUNT_FORBIDDEN');

    // Wrong phone number blocked (phone-locked)
    const wrongPhone = validateDynamicCoupon({
      tenantId: 't-auto-1',
      code: coupon.code,
      customerPhone: '03219998888',
      subtotalPaisa: 500000,
      nowMs: DAYTIME_PKT_MS,
    });
    assert.equal(wrongPhone.valid, false);
    assert.equal(wrongPhone.error, 'PHONE_MISMATCH');

    // Valid order Rs 5,000 -> 10% would be Rs 500, strictly clamped to Rs 300 (30000 paisa)
    const valid = validateDynamicCoupon({
      tenantId: 't-auto-1',
      code: coupon.code,
      customerPhone: '03001234567',
      subtotalPaisa: 500000,
      nowMs: DAYTIME_PKT_MS,
    });
    assert.equal(valid.valid, true);
    assert.equal(valid.discountPaisa, 30000);

    // Atomic single-use redemption succeeds once and blocks any replay
    const firstRedeem = redeemDynamicCouponAtomic({
      tenantId: 't-auto-1',
      code: coupon.code,
      customerPhone: '03001234567',
      orderId: 'ord-5001',
      subtotalPaisa: 500000,
      nowMs: DAYTIME_PKT_MS,
    });
    assert.equal(firstRedeem.valid, true);
    assert.equal(firstRedeem.discountPaisa, 30000);

    const replayRedeem = redeemDynamicCouponAtomic({
      tenantId: 't-auto-1',
      code: coupon.code,
      customerPhone: '03001234567',
      orderId: 'ord-5002',
      subtotalPaisa: 500000,
      nowMs: DAYTIME_PKT_MS,
    });
    assert.equal(replayRedeem.valid, false);
    assert.equal(replayRedeem.error, 'COUPON_ALREADY_REDEEMED');
  });

  it('Guardrail #2: enforces Monthly Workflow Budget Cap', () => {
    const workflows = ensureTenantWorkflowsSeeded('t-budget');
    const wf = workflows.find((w) => w.key === 'ACQ_FIRST_VISIT_WELCOME')!;
    // Cap budget at Rs 300 (enough for exactly 1 coupon with maxDiscountPaisa = 30000)
    updateTenantWorkflow('t-budget', wf.id, {
      enabled: true,
      maxDiscountPaisa: 30000,
      monthlyBudgetCapPaisa: 30000,
    });

    const r1 = executeAutomationWorkflow({
      tenantId: 't-budget',
      workflowIdOrKey: wf.id,
      restaurantName: 'Spice Route',
      customerPhone: '03001111111',
      nowMs: DAYTIME_PKT_MS,
    });
    assert.equal(r1.status, 'SENT');
    assert.ok(r1.couponCode?.startsWith('REK-'));

    const r2 = executeAutomationWorkflow({
      tenantId: 't-budget',
      workflowIdOrKey: wf.id,
      restaurantName: 'Spice Route',
      customerPhone: '03002222222',
      nowMs: DAYTIME_PKT_MS,
    });
    assert.equal(r2.status, 'SKIPPED_BUDGET_CAP');
    assert.equal(r2.couponCode, null);
  });

  it('Guardrail #4: enforces 7-Day Per-Customer Promo Cooldown while exempting transactional receipts', () => {
    ensureTenantWorkflowsSeeded('t-cool');
    // Workflows start disabled; the tenant explicitly turns these on.
    for (const key of ['ACQ_FIRST_VISIT_WELCOME', 'CHURN_21D_MISS_YOU', 'LIFE_DIGITAL_FISCAL_RECEIPT']) {
      updateTenantWorkflow('t-cool', key, { enabled: true });
    }

    const promo1 = executeAutomationWorkflow({
      tenantId: 't-cool',
      workflowIdOrKey: 'ACQ_FIRST_VISIT_WELCOME',
      restaurantName: 'Spice Route',
      customerPhone: '03003333333',
      nowMs: DAYTIME_PKT_MS,
    });
    assert.equal(promo1.status, 'SENT');

    // 2 days later -> blocked by 7-day cooldown
    const promo2 = executeAutomationWorkflow({
      tenantId: 't-cool',
      workflowIdOrKey: 'CHURN_21D_MISS_YOU',
      restaurantName: 'Spice Route',
      customerPhone: '03003333333',
      nowMs: DAYTIME_PKT_MS + 2 * 86_400_000,
    });
    assert.equal(promo2.status, 'SKIPPED_COOLDOWN_7D');

    // Transactional receipt is NEVER blocked by promo cooldown
    const receipt = executeAutomationWorkflow({
      tenantId: 't-cool',
      workflowIdOrKey: 'LIFE_DIGITAL_FISCAL_RECEIPT',
      restaurantName: 'Spice Route',
      customerPhone: '03003333333',
      orderNumber: 'ORD-77',
      amountPaisa: 180000,
      nowMs: DAYTIME_PKT_MS + 2 * 86_400_000,
    });
    assert.equal(receipt.status, 'SENT');

    // 8 days later -> cooldown expired, promo allowed again
    const promo3 = executeAutomationWorkflow({
      tenantId: 't-cool',
      workflowIdOrKey: 'CHURN_21D_MISS_YOU',
      restaurantName: 'Spice Route',
      customerPhone: '03003333333',
      nowMs: DAYTIME_PKT_MS + 8 * 86_400_000,
    });
    assert.equal(promo3.status, 'SENT');
  });

  it('Guardrail #5: defers marketing workflows during Quiet Hours (11PM–10AM PKT) to 10:05 AM PKT while sending transactional receipts immediately', () => {
    const nightEval = evaluatePktQuietHours(QUIET_NIGHT_PKT_MS);
    assert.equal(nightEval.isQuietHours, true);
    assert.equal(nightEval.pktHour, 23);
    // 10:05 AM PKT = 05:05:00Z next morning
    assert.equal(nightEval.nextAllowedIso, '2026-06-16T05:05:00.000Z');

    const morningEval = evaluatePktQuietHours(QUIET_MORNING_PKT_MS);
    assert.equal(morningEval.isQuietHours, true);
    assert.equal(morningEval.nextAllowedIso, '2026-06-16T05:05:00.000Z');

    ensureTenantWorkflowsSeeded('t-quiet');
    for (const key of ['ACQ_FIRST_VISIT_WELCOME', 'LIFE_DIGITAL_FISCAL_RECEIPT']) {
      updateTenantWorkflow('t-quiet', key, { enabled: true });
    }
    const promoNight = executeAutomationWorkflow({
      tenantId: 't-quiet',
      workflowIdOrKey: 'ACQ_FIRST_VISIT_WELCOME',
      restaurantName: 'Spice Route',
      customerPhone: '03004444444',
      nowMs: QUIET_NIGHT_PKT_MS,
    });
    assert.equal(promoNight.status, 'DEFERRED_QUIET_HOURS');
    assert.equal(promoNight.scheduledFor, '2026-06-16T05:05:00.000Z');

    // Transactional receipt fires even at 11:30 PM PKT
    const receiptNight = executeAutomationWorkflow({
      tenantId: 't-quiet',
      workflowIdOrKey: 'LIFE_DIGITAL_FISCAL_RECEIPT',
      restaurantName: 'Spice Route',
      customerPhone: '03004444444',
      nowMs: QUIET_NIGHT_PKT_MS,
    });
    assert.equal(receiptNight.status, 'SENT');
  });

  it('Guardrail #6: enforces STOP / Urdu بند opt-out compliance, START re-opt-in, coupon revoke, and ROI analytics', () => {
    const stopRes = processInboundOptOutKeyword({
      tenantId: 't-opt',
      customerPhone: '0300-5555555',
      messageText: 'بند',
    });
    assert.equal(stopRes.action, 'OPTED_OUT');

    ensureTenantWorkflowsSeeded('t-opt');
    updateTenantWorkflow('t-opt', 'ACQ_FIRST_VISIT_WELCOME', { enabled: true });
    const blocked = executeAutomationWorkflow({
      tenantId: 't-opt',
      workflowIdOrKey: 'ACQ_FIRST_VISIT_WELCOME',
      restaurantName: 'Spice Route',
      customerPhone: '03005555555',
      nowMs: DAYTIME_PKT_MS,
    });
    assert.equal(blocked.status, 'SKIPPED_OPT_OUT');

    // Re-opt in via START
    const startRes = processInboundOptOutKeyword({
      tenantId: 't-opt',
      customerPhone: '03005555555',
      messageText: 'START',
    });
    assert.equal(startRes.action, 'OPTED_IN');

    const sent = executeAutomationWorkflow({
      tenantId: 't-opt',
      workflowIdOrKey: 'ACQ_FIRST_VISIT_WELCOME',
      restaurantName: 'Spice Route',
      customerPhone: '03005555555',
      nowMs: DAYTIME_PKT_MS,
    });
    assert.equal(sent.status, 'SENT');
    assert.ok(sent.couponCode);

    // Redeem coupon and verify ROI analytics
    redeemDynamicCouponAtomic({
      tenantId: 't-opt',
      code: sent.couponCode!,
      customerPhone: '03005555555',
      orderId: 'ord-roi-1',
      subtotalPaisa: 300000,
      nowMs: DAYTIME_PKT_MS,
    });

    const roi = computeAutomationRoiAnalytics('t-opt');
    assert.equal(roi.totalWorkflows, 50);
    assert.equal(roi.couponsIssued, 1);
    assert.equal(roi.couponsRedeemed, 1);
    assert.equal(roi.redemptionRatePct, 100);
    assert.equal(roi.incrementalRevenuePaisa, 300000);
    assert.equal(roi.totalDiscountCostPaisa, 30000);
    assert.equal(roi.roiMultiple, 10);

    // Revoke test on a fresh coupon
    const fresh = generateDynamicCoupon({
      tenantId: 't-opt',
      workflowId: 'wf-x',
      workflowKey: 'DIRECT_FOODPANDA_FIRST_CONVERT',
      customerPhone: '03006666666',
      discountType: 'FIXED_PAISA',
      discountValue: 20000,
      maxDiscountPaisa: 20000,
      minOrderPaisa: 100000,
      validityDays: 5,
    });
    const rev = revokeDynamicCoupon('t-opt', fresh.id);
    assert.equal(rev?.status, 'REVOKED');
  });
});
