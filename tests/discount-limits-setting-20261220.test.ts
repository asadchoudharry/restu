import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Discount limits admin setting 2026-12-20 (Assad order): owner mobile app
// Admin settings se Supervisor/Manager/GM discount limit % aur Rs cap kam
// zyada kar sakta hai, save par foran lagu. Sirf owner change kar sakta hai,
// change audit mein record hota hai. Web par koi change nahi.

const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
const seed = readFileSync(new URL('../server/seed.ts', import.meta.url), 'utf8');
const types = readFileSync(new URL('../src/types/rektrs.ts', import.meta.url), 'utf8');

const {
  evaluateDiscountApproval,
  resolveDiscountApprovalLimits,
  validateDiscountApprovalLimitsInput,
} = await import('../server/services/rbac-policy.ts');

test('setting type aur db field maujood hain', () => {
  assert.match(types, /export interface DiscountApprovalLimitsSettings/);
  assert.match(seed, /discountApprovalLimits\?: DiscountApprovalLimitsSettings/);
});

test('defaults: supervisor 5%/Rs500, manager 10%/Rs2000, GM 20%/Rs5000', () => {
  const limits = resolveDiscountApprovalLimits(null);
  assert.deepEqual(limits.SUPERVISOR, { maxPercentBps: 500, maxPaisa: 500_00 });
  assert.deepEqual(limits.MANAGER, { maxPercentBps: 1000, maxPaisa: 2000_00 });
  assert.deepEqual(limits.GM, { maxPercentBps: 2000, maxPaisa: 5000_00 });
});

test('kharab stored values defaults par wapas aati hain, approval nahi tootta', () => {
  const limits = resolveDiscountApprovalLimits({
    SUPERVISOR: { maxPercentBps: 99999, maxPaisa: -5 },
    MANAGER: { maxPercentBps: Number.NaN, maxPaisa: 3000_00 },
    GM: undefined as never,
  });
  assert.deepEqual(limits.SUPERVISOR, { maxPercentBps: 500, maxPaisa: 500_00 });
  assert.deepEqual(limits.MANAGER, { maxPercentBps: 1000, maxPaisa: 3000_00 });
  assert.deepEqual(limits.GM, { maxPercentBps: 2000, maxPaisa: 5000_00 });
});

test('owner ki nayi limits approval level badal deti hain', () => {
  // Default par supervisor 8% approve nahi kar sakta.
  const before = evaluateDiscountApproval({
    approverRole: 'SUPERVISOR',
    discountPercentBps: 800,
    billSubtotalPaisa: 5000_00,
  });
  assert.equal(before.ok, false);
  // Owner supervisor limit 10% / Rs 1,000 kar de to wahi discount approve.
  const limits = resolveDiscountApprovalLimits({
    SUPERVISOR: { maxPercentBps: 1000, maxPaisa: 1000_00 },
    MANAGER: { maxPercentBps: 1000, maxPaisa: 2000_00 },
    GM: { maxPercentBps: 2000, maxPaisa: 5000_00 },
  });
  const after = evaluateDiscountApproval({
    approverRole: 'SUPERVISOR',
    discountPercentBps: 800,
    billSubtotalPaisa: 5000_00,
    limits,
  });
  assert.deepEqual(after, { ok: true, discountPercentBps: 800, discountPaisa: 400_00 });
  // Limit kam karne par manager bhi rukta hai.
  const tightened = evaluateDiscountApproval({
    approverRole: 'MANAGER',
    discountPercentBps: 800,
    billSubtotalPaisa: 5000_00,
    limits: resolveDiscountApprovalLimits({
      SUPERVISOR: { maxPercentBps: 500, maxPaisa: 500_00 },
      MANAGER: { maxPercentBps: 500, maxPaisa: 500_00 },
      GM: { maxPercentBps: 2000, maxPaisa: 5000_00 },
    }),
  });
  assert.equal(tightened.ok, false);
  // Owner hamesha unlimited, limits jo bhi hon.
  const owner = evaluateDiscountApproval({
    approverRole: 'OWNER',
    discountPercentBps: 5000,
    billSubtotalPaisa: 5000_00,
    limits,
  });
  assert.equal(owner.ok, true);
});

test('validation: percent 0-100, amount zero ya zyada, teeno roles lazmi', () => {
  const ok = validateDiscountApprovalLimitsInput({
    SUPERVISOR: { maxPercentBps: 750, maxPaisa: 750_00 },
    MANAGER: { maxPercentBps: 1500, maxPaisa: 3000_00 },
    GM: { maxPercentBps: 2500, maxPaisa: 8000_00 },
  });
  assert.equal(ok.ok, true);
  if (ok.ok) assert.deepEqual(ok.limits.MANAGER, { maxPercentBps: 1500, maxPaisa: 3000_00 });

  const badPercent = validateDiscountApprovalLimitsInput({
    SUPERVISOR: { maxPercentBps: 10001, maxPaisa: 500_00 },
    MANAGER: { maxPercentBps: 1000, maxPaisa: 2000_00 },
    GM: { maxPercentBps: 2000, maxPaisa: 5000_00 },
  });
  assert.equal(badPercent.ok, false);

  const missing = validateDiscountApprovalLimitsInput({
    SUPERVISOR: { maxPercentBps: 500, maxPaisa: 500_00 },
  });
  assert.equal(missing.ok, false);
});

test('approval workflow caps defaults: void supervisor Rs500, manager caps unlimited, variance Rs500', () => {
  const limits = resolveDiscountApprovalLimits(null);
  assert.equal(limits.voidSupervisorPaisa, 500_00);
  assert.equal(limits.voidManagerPaisa, 0);
  assert.equal(limits.refundManagerPaisa, 0);
  assert.equal(limits.paidOutManagerPaisa, 0);
  assert.equal(limits.shiftVarianceThresholdPaisa, 500_00);
  const custom = validateDiscountApprovalLimitsInput({
    SUPERVISOR: { maxPercentBps: 500, maxPaisa: 500_00 },
    MANAGER: { maxPercentBps: 1000, maxPaisa: 2000_00 },
    GM: { maxPercentBps: 2000, maxPaisa: 5000_00 },
    voidSupervisorPaisa: 1000_00,
    voidManagerPaisa: 5000_00,
    refundManagerPaisa: 2000_00,
    paidOutManagerPaisa: 1000_00,
    shiftVarianceThresholdPaisa: 100_00,
  });
  assert.equal(custom.ok, true);
  if (custom.ok) {
    assert.equal(custom.limits.voidSupervisorPaisa, 1000_00);
    assert.equal(custom.limits.refundManagerPaisa, 2000_00);
    assert.equal(custom.limits.shiftVarianceThresholdPaisa, 100_00);
  }
});

test('routes: GET limits, PUT sirf owner, audit record, workflow nayi limits use karta hai', () => {
  assert.match(server, /app\.get\('\/api\/v1\/approvals\/limits'/);
  assert.match(server, /app\.put\('\/api\/v1\/approvals\/limits'/);
  assert.match(server, /session\.role !== 'OWNER' && session\.role !== 'PLATFORM_ADMIN'/);
  assert.match(server, /'DISCOUNT_LIMITS_UPDATED'/);
  assert.match(server, /db\.discountApprovalLimits = next/);
  assert.match(server, /limits: currentDiscountApprovalLimits\(\)/);
  assert.match(server, /VOID_APPROVAL_LIMIT/);
  assert.match(server, /REFUND_APPROVAL_LIMIT/);
  assert.match(server, /PAID_OUT_APPROVAL_LIMIT/);
  assert.match(server, /varianceThresholdPaisa: currentDiscountApprovalLimits\(\)\.shiftVarianceThresholdPaisa/);
});
