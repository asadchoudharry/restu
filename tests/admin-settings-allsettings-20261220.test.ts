import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// All-settings server lane 2026-12-20 (Assad standing rule): har formerly
// static business value owner setting se, defaults purani static values ke
// barabar, owner-only writes audit ke sath. Yeh tests registry validation,
// naye caps/policy endpoints aur consumer wiring ko lock karte hain.

const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
const printerRoute = readFileSync(new URL('../server/routes/printer-core.ts', import.meta.url), 'utf8');
const reservationsRoute = readFileSync(new URL('../server/routes/reservations-waitlist.ts', import.meta.url), 'utf8');
const aggregatorRoute = readFileSync(new URL('../server/routes/aggregator-hub.ts', import.meta.url), 'utf8');
const crmRoute = readFileSync(new URL('../server/routes/crm-churn-loyalty.ts', import.meta.url), 'utf8');

const {
  ADMIN_SETTING_GROUPS,
  adminSettingsPayload,
  resolveAdminSettings,
  validateAdminSettingsInput,
} = await import('../server/services/admin-settings.ts');
const { checkPinLockout, clearPinLockout, recordFailedPinAttempt } = await import(
  '../server/services/device-sessions.ts'
);
const { getTenantReservationsState, updateReservationPolicy } = await import(
  '../server/services/reservations-waitlist-engine.ts'
);
const { buildCustomerChurnRadar, getTenantCrmChurnState } = await import(
  '../server/services/crm-churn-loyalty-engine.ts'
);
const { computeExpiringBatches } = await import('../server/services/inventory-hardware-ops.ts');
const { reconcileAggregatorPayout } = await import('../server/services/aggregator-hub.ts');

test('defaults purani static values ke barabar hain', () => {
  const v = resolveAdminSettings(null);
  assert.equal(v.pinLockoutAttempts, 5);
  assert.equal(v.pinLockoutMinutes, 15);
  assert.equal(v.enrollmentCodeMinutes, 15);
  assert.equal(v.churnExpectedCycleDays, 14);
  assert.equal(v.inventoryExpiryWarningDays, 5);
  assert.equal(v.courseFiringEnabled, true);
  assert.equal(v.courseGapMinutes, 15);
  assert.equal(v.tipsPolicy, 'STAFF_PAYABLE');
  assert.equal(v.foodpandaCommissionPct, 0);
  assert.equal(v.aggregatorDefaultCommissionPct, 0);
  assert.equal(v.tierSilverMinPoints, 500);
  assert.equal(v.tierGoldMultiplier, 1.5);
});

test('platform values tenant settings mein nahi hain (branch fees/max/grace, SLA samples)', () => {
  const keys = ADMIN_SETTING_GROUPS.flatMap((g) => g.fields.map((f) => f.key));
  for (const banned of [
    'terminalFeePaisa', 'hibernationFeePaisa', 'maxBranches', 'maxTerminals',
    'graceDays', 'degradationDays', 'slaBreachMinSamples', 'firstKotCourseSuggestion',
  ]) {
    assert.equal(keys.includes(banned), false, banned);
  }
});

test('tips policy sirf STAFF_PAYABLE hai (GL engine restaurant-income support nahi karta)', () => {
  const field = ADMIN_SETTING_GROUPS.flatMap((g) => g.fields).find((f) => f.key === 'tipsPolicy');
  assert.deepEqual(field?.options, ['STAFF_PAYABLE']);
  const bad = validateAdminSettingsInput({ tipsPolicy: 'RESTAURANT_INCOME' }, resolveAdminSettings(null));
  assert.equal(bad.ok, false);
  // Kharab stored value default par wapas
  assert.equal(
    resolveAdminSettings({ values: { tipsPolicy: 'RESTAURANT_INCOME' } }).tipsPolicy,
    'STAFF_PAYABLE'
  );
});

test('validation: unknown key aur out-of-bounds reject, valid partial update changedKeys deta hai', () => {
  const current = resolveAdminSettings(null);
  assert.equal(validateAdminSettingsInput({ nope: 1 }, current).ok, false);
  assert.equal(validateAdminSettingsInput({ pinLockoutAttempts: 2 }, current).ok, false);
  assert.equal(validateAdminSettingsInput({ pinLockoutAttempts: 11 }, current).ok, false);
  assert.equal(validateAdminSettingsInput({ enrollmentCodeMinutes: 61 }, current).ok, false);
  assert.equal(validateAdminSettingsInput({ loyaltyEnabled: 'yes' }, current).ok, false);
  const ok = validateAdminSettingsInput({ pinLockoutAttempts: 3, foodpandaCommissionPct: 24.5 }, current);
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.deepEqual(ok.changedKeys.sort(), ['foodpandaCommissionPct', 'pinLockoutAttempts']);
    assert.equal(ok.values.pinLockoutMinutes, 15); // untouched default rehta hai
  }
});

test('payload groups + values + updatedBy deta hai (mobile render source)', () => {
  const payload = adminSettingsPayload({
    values: { courseGapMinutes: 20 },
    updatedAt: '2026-12-20T00:00:00.000Z',
    updatedByName: 'Owner',
    updatedByRole: 'OWNER',
  });
  assert.equal(payload.values.courseGapMinutes, 20);
  assert.equal(payload.updatedByName, 'Owner');
  assert.ok(payload.groups.length >= 5);
});

test('PIN lockout owner-set attempts/minutes par lock hota hai', () => {
  const tenantId = 'admin-settings-test-tenant';
  const ipAddress = '10.9.9.9';
  clearPinLockout({ tenantId, ipAddress });
  // Default 5: 4 fail par lock nahi
  for (let i = 0; i < 4; i++) {
    const s = recordFailedPinAttempt({ tenantId, ipAddress });
    assert.equal(s.locked, false);
  }
  clearPinLockout({ tenantId, ipAddress });
  // Owner policy 3 attempts / 30 min: teesri fail par lock, ~30 min ka lockedUntil
  let last = recordFailedPinAttempt({ tenantId, ipAddress, maxAttempts: 3, lockoutMinutes: 30 });
  assert.equal(last.remainingAttempts, 2);
  last = recordFailedPinAttempt({ tenantId, ipAddress, maxAttempts: 3, lockoutMinutes: 30 });
  assert.equal(last.locked, false);
  last = recordFailedPinAttempt({ tenantId, ipAddress, maxAttempts: 3, lockoutMinutes: 30 });
  assert.equal(last.locked, true);
  const mins = (new Date(last.lockedUntil || 0).getTime() - Date.now()) / 60000;
  assert.ok(mins > 29 && mins <= 30, `lockedUntil ~30m, got ${mins}`);
  assert.equal(checkPinLockout({ tenantId, ipAddress, maxAttempts: 3 }).locked, true);
  clearPinLockout({ tenantId, ipAddress });
});

test('server.ts lockout call sites owner policy pass karte hain', () => {
  assert.match(server, /function pinLockoutPolicy\(\)/);
  const passes = server.match(/pinLockoutPolicy\(\)/g) || [];
  assert.ok(passes.length >= 3, 'password + pin login dono policy lete hain');
  assert.match(server, /recordFailedPinAttempt\(\{ tenantId: tid, ipAddress: clientIp, terminalId, \.\.\.lockPolicy \}\)/);
  assert.match(server, /maxAttempts: lockPolicy\.maxAttempts/);
});

test('enrollment code TTL owner setting se aata hai, explicit ttlMinutes jeet-ta hai', () => {
  assert.match(printerRoute, /getEnrollmentCodeMinutes\?: \(\) => number/);
  assert.match(printerRoute, /typeof body\.ttlMinutes === 'number'/);
  assert.match(server, /getEnrollmentCodeMinutes: \(\) => adminSettingNumber\('enrollmentCodeMinutes'\) \|\| 15/);
});

test('reservation policy update validation + defaults + previous', () => {
  const state = getTenantReservationsState('admin-settings-test-tenant');
  assert.deepEqual(state.policy, { minPartyForDeposit: 6, depositPerGuestPaisa: 0, holdWindowMinutes: 15 });
  const ok = updateReservationPolicy(state, { minPartyForDeposit: 4, depositPerGuestPaisa: 500_00, holdWindowMinutes: 30 });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.previous.minPartyForDeposit, 6);
    assert.equal(ok.policy.depositPerGuestPaisa, 500_00);
  }
  assert.equal(updateReservationPolicy(state, { minPartyForDeposit: 0 }).ok, false);
  assert.equal(updateReservationPolicy(state, { depositPerGuestPaisa: -1 }).ok, false);
  assert.equal(updateReservationPolicy(state, { holdWindowMinutes: 2000 }).ok, false);
  // Partial update baqi values nahi chheerta
  const partial = updateReservationPolicy(state, { holdWindowMinutes: 10 });
  assert.equal(partial.ok, true);
  if (partial.ok) assert.equal(partial.policy.minPartyForDeposit, 4);
});

test('reservation policy endpoint owner-only guard + audit ke sath hai, overview read waisa hi', () => {
  assert.match(reservationsRoute, /router\.put\('\/policy', deps\.ownerOnly \|\| deps\.tillRoles/);
  assert.match(reservationsRoute, /RESERVATION_POLICY_UPDATED/);
  assert.match(reservationsRoute, /router\.get\('\/overview', deps\.tillRoles/);
  assert.match(server, /ownerOnly: requireRoles\('OWNER', 'PLATFORM_ADMIN'\)/);
});

test('churn expected cycle owner setting radar ko badalta hai', () => {
  const state = getTenantCrmChurnState('admin-settings-test-tenant');
  const db = {
    customers: [{ id: 'c1', name: 'Test', phone: '0300', loyaltyCashbackPaisa: 0 }],
    orders: [],
  } as never;
  const def = buildCustomerChurnRadar(state, db);
  assert.equal(def[0].expectedCycleDays, 14);
  const custom = buildCustomerChurnRadar(state, db, undefined, 30);
  assert.equal(custom[0].expectedCycleDays, 30);
  assert.match(crmRoute, /churnExpectedCycleDays/);
});

test('inventory expiry warning days consumer ko milta hai', () => {
  const batches = [{
    id: 'b1', ingredientId: 'i1', lotNumber: 'L1', expiryDate: '2026-12-27',
    qtyRemaining: 2, unit: 'kg', unitCostPaisa: 1000,
  }] as never;
  const ingredients = [{ id: 'i1', name: 'Chicken' }] as never;
  // 2026-12-20 se 7 din: warning 5 par alert nahi, 10 par hai
  assert.equal(computeExpiringBatches(batches, ingredients, 5, '2026-12-20T00:00:00.000Z').length, 0);
  assert.equal(computeExpiringBatches(batches, ingredients, 10, '2026-12-20T00:00:00.000Z').length, 1);
  assert.match(server, /adminSettingNumber\('inventoryExpiryWarningDays'\)/);
});

test('aggregator commission settlement calculation ko badalta hai', () => {
  const rows = [{
    aggregatorOrderId: 'FP-1', grossPaisa: 100_000, commissionPaisa: 30_000,
    promoDiscountPaisa: 0, whtPaisa: 0, netPayoutPaisa: 70_000,
  }] as never;
  const at24 = reconcileAggregatorPayout({
    platform: 'FOODPANDA', statementReference: 'T1', commissionPct: 24, csvRows: rows, posOrders: [],
  } as never);
  const at30 = reconcileAggregatorPayout({
    platform: 'FOODPANDA', statementReference: 'T2', commissionPct: 30, csvRows: rows, posOrders: [],
  } as never);
  // 24% contract par Rs 300 commission overcharge flag; 30% par nahi
  assert.notEqual(JSON.stringify(at24), JSON.stringify(at30));
  assert.match(aggregatorRoute, /fallbackCommissionPct\(db, platform\)/);
  assert.match(server, /changedKeys\.includes\('foodpandaCommissionPct'\)/);
  assert.match(server, /changedKeys\.includes\('aggregatorDefaultCommissionPct'\)/);
});

test('course firing + gift card expiry side effects wired hain', () => {
  assert.match(server, /getPhaseDState\(tid\)\.courseFiringConfig/);
  assert.match(server, /courseCfg\.starterToMainGapMin/);
  assert.match(server, /giftCardPolicyExpiryIso\(\)/);
});

test('admin-settings endpoints owner-only write + audit old->new', () => {
  assert.match(server, /app\.get\('\/api\/v1\/admin-settings'/);
  assert.match(server, /app\.put\('\/api\/v1\/admin-settings'/);
  assert.match(server, /ADMIN_SETTINGS_UPDATED/);
  assert.match(server, /app\.post\('\/api\/v1\/aggregators\/:id\/commission'/);
});
