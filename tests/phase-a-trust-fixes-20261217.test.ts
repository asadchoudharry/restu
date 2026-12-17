import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { getTenantBanquetProposalState } from '../server/services/banquet-proposals-engine.ts';
import { getTenantLicenseVaultState } from '../server/services/license-compliance-vault.ts';
import { getTenantKdsRecipeGuideState } from '../server/services/kds-recipe-guides-engine.ts';
import { getTenantCashflowPaymentsState } from '../server/services/cashflow-payments-engine.ts';
import { getTenantProductionCatalog } from '../server/services/production-readiness-audit.ts';
import { buildDefaultSuperAdminState } from '../server/services/super-admin-suite.ts';
import { createCleanProductionDatabase } from '../server/services/onboarding.ts';
import {
  checkGiftCardRedeemable,
  generateGiftCardCode,
  generateGiftCardPin,
  hashGiftCardPin,
  maskGiftCardCode,
  parseGiftCardReference,
  publicGiftCard,
  verifyGiftCardPin,
} from '../server/services/gift-card-security.ts';
import { promoteAbWinnerToMenu, getTenantMenuAbUpsellState } from '../server/services/menu-ab-upsell-engine.ts';
import { createInitialDatabase } from '../server/seed.ts';

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');
const uid = () => `phase-a-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

test('new tenant module states contain no invented records', () => {
  const tid = uid();
  const db = createInitialDatabase();
  assert.deepEqual(getTenantBanquetProposalState(tid).proposals, []);
  assert.deepEqual(getTenantBanquetProposalState(tid).milestones, []);
  const vault = getTenantLicenseVaultState(tid, db);
  assert.deepEqual(vault.licenses, []);
  assert.ok(vault.checklist.every((c) => c.completed === false));
  const kds = getTenantKdsRecipeGuideState(tid);
  assert.deepEqual(kds.guides, []);
  assert.deepEqual(kds.stationAlerts, []);
  const cash = getTenantCashflowPaymentsState(tid);
  assert.equal(cash.openingCashAndBankPaisa, 0);
  assert.equal(cash.cashInBankPaisa, 0);
  assert.equal(cash.dailyExpectedInflowPaisa, 0);
  assert.deepEqual(getTenantProductionCatalog(tid).bankAccounts, []);
  assert.deepEqual(buildDefaultSuperAdminState().crmLeads, []);
});

test('clean production database has no seeded enterprise, gift or feedback rows', () => {
  const db = createCleanProductionDatabase({
    restaurantName: 'Test Restaurant',
    branchName: 'Main Branch',
    currency: 'PKR',
    taxRegime: 'NONE',
    packageTier: 'GROWTH',
    ownerName: 'Owner',
    printerIp: '192.168.1.50',
  });
  assert.deepEqual(db.enterprise.franchises, []);
  assert.deepEqual(db.enterprise.prepForecasts, []);
  assert.deepEqual(db.enterprise.lanMeshNodes, []);
  assert.deepEqual(db.giftCards, []);
  assert.deepEqual(db.feedbacks, []);
  assert.deepEqual(db.riders, []);
  assert.equal(db.enterpriseProfile?.kitchens?.[0]?.kotPrinterIp, '192.168.1.50');
  assert.equal(db.enterpriseProfile?.kitchens?.[0]?.kotTransport, 'LAN');
});

test('gift card codes are random, PIN is hashed and public card is masked', () => {
  const code = generateGiftCardCode([]);
  assert.match(code, /^ZB-GC-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const pin = generateGiftCardPin();
  assert.match(pin, /^\d{4}$/);
  const card = {
    id: 'gc-test',
    code,
    balancePaisa: 100000,
    issuedTo: 'Guest',
    pinHash: hashGiftCardPin(code, pin),
  } as never;
  assert.equal(verifyGiftCardPin(card, pin), true);
  assert.equal(verifyGiftCardPin(card, pin === '0000' ? '1111' : '0000'), false);
  const pub = publicGiftCard(card) as unknown as Record<string, unknown>;
  assert.equal(pub.pinHash, undefined);
  assert.equal(pub.code, maskGiftCardCode(code));
  assert.ok(!String(pub.code).includes(code.slice(6, 10)));
  assert.deepEqual(parseGiftCardReference(`${code}:${pin}`), { code, pin });
  assert.equal(checkGiftCardRedeemable(card, pin).ok, true);
  assert.equal(checkGiftCardRedeemable(card, undefined).ok, false);
  const frozen = { ...(card as object), status: 'FROZEN' } as never;
  assert.equal(checkGiftCardRedeemable(frozen, pin).ok, false);
});

test('A/B winner cannot be promoted with zero recorded orders', () => {
  const tid = uid();
  const state = getTenantMenuAbUpsellState(tid);
  state.experiments.push({
    id: 'exp-test',
    experimentCode: 'AB-TEST',
    menuItemId: 'item-1',
    menuItemName: 'Dish',
    variantALabel: 'A',
    variantBLabel: 'B',
    variantAPricePaisa: 100000,
    variantBPricePaisa: 90000,
    impressionsA: 0,
    impressionsB: 0,
    ordersA: 0,
    ordersB: 0,
    status: 'RUNNING',
    createdAt: new Date().toISOString(),
  } as never);
  const db = createInitialDatabase();
  const result = promoteAbWinnerToMenu(state, db, 'exp-test', 'B');
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, 'INSUFFICIENT_DATA');
});

test('manual counters, fake map, fake hardware and review gating are gone from source', () => {
  const hub = read('src/components/MenuAbUpsellHub.tsx');
  assert.ok(!hub.includes('+10 Views'));
  assert.ok(!hub.includes('+Accepted'));
  assert.ok(!hub.includes('handleLogAbEvent'));
  const routes = read('server/routes/menu-ab-upsell.ts');
  assert.ok(routes.includes('MANUAL_COUNTER_DISABLED'));
  const map = read('src/components/DeliveryDispatchMap.tsx');
  assert.ok(!map.includes('simulate'));
  assert.ok(!map.includes('Gulberg'));
  const rider = read('src/components/RiderHandheldView.tsx');
  assert.ok(!rider.includes('resolveOrderCoords'));
  const hardware = read('src/lib/hardware-hub.ts');
  assert.ok(!hardware.includes('192.168.1.87'));
  assert.ok(hardware.includes('scopedKey'));
  const server = read('server.ts');
  assert.ok(server.includes('REVIEW_CENTRE'));
  assert.ok(!server.includes('REK-SORRY-250') || server.includes('voucherIssued'));
  assert.ok(server.includes('RIDER_FLOAT_RETURN'));
  assert.ok(server.includes('INVALID_LOCATION'));
});

test('module gate catalog covers loyalty, automations and inter-branch transfers', () => {
  const engine = read('server/services/feature-modules-engine.ts');
  assert.ok(engine.includes("featureId: 'LOYALTY_ORDERING'"));
  assert.ok(engine.includes("'/api/v1/loyalty-ordering'"));
  assert.ok(engine.includes("featureId: 'SENDQON_AUTOMATIONS'"));
  assert.ok(engine.includes("'/api/v1/warehouses/transfers'"));
  assert.ok(engine.includes("'/api/v1/sync/lan-batch'"));
});
