import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { createInitialDatabase } from '../server/seed.ts';
import { createCleanProductionDatabase } from '../server/services/onboarding.ts';
import { buildProvisionedPosDatabase } from '../server/services/zillbill-control-plane.ts';
import { getTenantKitchenSlaState } from '../server/services/kitchen-sla-throttle-engine.ts';
import { getTenantLoyaltyState } from '../server/services/loyalty-and-ordering.ts';
import {
  ensureTenantWorkflowsSeeded,
  updateTenantWorkflow,
} from '../server/services/sendqon-automation-engine.ts';
import {
  buildDefaultBusinessProfile,
  createEventBookingRecord,
} from '../server/services/enterprise-suite.ts';
import { getTenantFiscalConfig } from '../server/services/fiscal-zatca-engine.ts';
import { getPhaseBState, placeUnifiedPublicOrder, createProposalV2 } from '../server/services/phase-b-pipeline.ts';
import { getPhaseCState } from '../server/services/phase-c-consolidation.ts';
import { getPhaseDState, computeMapsRouteEstimate } from '../server/services/phase-d-growth.ts';
import {
  getTenantReservationsState,
  createTableReservation,
} from '../server/services/reservations-waitlist-engine.ts';
import { createWarehouseOpsRouter } from '../server/routes/warehouse-ops.ts';
import { verifyStaffPin } from '../src/middleware/auth.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const uid = () => `cleanup-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function assertCleanTenant(db: ReturnType<typeof createCleanProductionDatabase>) {
  assert.deepEqual(db.riders, []);
  assert.deepEqual(db.ingredients, []);
  assert.ok(db.aggregators.every((a) => a.ordersToday === 0 && a.salesPaisa === 0 && a.paused === true));
  for (const key of [
    'whatsappAiOrders',
    'commissaryTransfers',
    'franchises',
    'cateringEvents',
    'prepForecasts',
    'lanMeshNodes',
    'supplierPOs',
  ] as const) {
    assert.deepEqual(db.enterprise[key], [], `enterprise.${key} must start empty`);
  }
  assert.equal(db.enterprise.scaleTargetGrams, 0);
  assert.equal(db.enterprise.scaleLiveGrams, 0);
  assert.equal(db.enterprise.activeDarkBrand as string, '');
  assert.ok(db.modules.every((m) => m.wizardConfigured === false && m.wizardMeta === undefined));
  assert.equal(db.nextShiftNumber, 1);
  assert.equal(db.nextOrderSeq, 1001);
  assert.equal(db.currentShift, null);
  assert.equal(db.taxConfig?.taxAuthority, 'NONE');
  assert.equal(db.taxConfig?.cashTaxBps, 0);
  assert.equal(db.enterpriseProfile?.taxMode, 'NONE');
  assert.equal(db.enterpriseProfile?.taxRegistered, false);
}

test('onboarding provisioning is clean: no riders/ingredients/seed sales/wizard meta', () => {
  const db = createCleanProductionDatabase({
    restaurantName: 'Clean Restaurant',
    currency: 'PKR',
    taxRegime: 'NONE',
    packageTier: 'ENTERPRISE',
    ownerName: 'Real Owner',
  });
  assertCleanTenant(db);
  assert.equal(db.staff.length, 1);
  assert.equal(db.staff[0].clockedInAt ?? null, null);
  assert.notEqual(db.staff[0].geoVerified, true);
});

test('zillbill pro provisioning is clean: owner only, no fake staff/riders/ingredients/shift', () => {
  const db = buildProvisionedPosDatabase({
    slug: 'clean-pro',
    restaurantName: 'Clean Pro',
    branchName: 'Main Branch',
    ownerName: 'Real Owner',
    ownerEmail: 'owner@example.com',
    plan: 'pro',
    tablesCount: 0,
    menuItems: [],
    staffPin: '2468',
  });
  assertCleanTenant(db);
  assert.equal(db.staff.length, 1, 'explicit PIN must not invent cashier/kitchen/waiter staff');
  assert.equal(db.staff[0].role, 'OWNER');
  assert.ok(db.staff[0].pinHash);
  assert.equal(verifyStaffPin('2468', db.staff[0].pinHash!), true, 'supplied PIN belongs to the owner');
  assert.equal(verifyStaffPin('9999', db.staff[0].pinHash!), false, 'no invented override PIN');
  assert.equal(db.staff[0].clockedInAt ?? null, null);
  assert.notEqual(db.staff[0].geoVerified, true);
});

test('module defaults start off/zero: kitchen queue, loyalty, storefront, voucher, maps, deposit, fiscal seller', () => {
  const tid = uid();
  assert.ok(getTenantKitchenSlaState(tid).stations.every((s) => s.baseQueueTickets === 0));

  const loyalty = getTenantLoyaltyState(tid);
  assert.equal(loyalty.loyaltyConfig.enabled, false);
  assert.equal(loyalty.storefront.enabled, false);
  assert.deepEqual(loyalty.storefront.deliveryZones, []);

  const phaseB = getPhaseBState(tid);
  assert.equal(phaseB.storefront.acceptanceMode, 'MANUAL_ACCEPT');
  assert.equal(phaseB.storefront.deliveryEnabled, false);
  assert.equal(phaseB.storefront.pickupEnabled, false);
  assert.equal(phaseB.storefront.dineInQrEnabled, false);
  assert.throws(
    () =>
      placeUnifiedPublicOrder(tid, {
        branchId: 'HQ',
        channel: 'WEB_STORE',
        fulfillmentType: 'PICKUP',
        items: [{ menuItemId: 'x', name: 'X', qty: 1, unitPricePaisa: 100 }],
        paymentMethod: 'COD',
      }),
    /disabled/
  );
  assert.throws(
    () =>
      createProposalV2(tid, {
        clientName: 'Client',
        clientPhone: '',
        eventTitle: 'Event',
        eventDate: '2027-01-01',
        venueName: 'Hall',
        validUntil: '2027-01-02',
        termsText: 'Terms',
        options: [{ tierName: 'Silver', perHeadPaisa: 100000, guestCount: 10, menuItems: [] }],
      }),
    /phone are required/
  );

  const phaseC = getPhaseCState(tid);
  assert.equal(phaseC.reviewSettings.thankYouVoucherEnabled, false);
  assert.equal(phaseC.reviewSettings.thankYouVoucherPaisa, 0);
  assert.equal(phaseC.businessProfile.address, '');
  assert.equal(phaseC.businessProfile.phone, '');

  const phaseD = getPhaseDState(tid);
  assert.equal(phaseD.mapsConfig.monthlyQuotaRequests, 0);
  assert.throws(
    () => computeMapsRouteEstimate(tid, { lat: 31.5, lng: 74.3 }, { lat: 31.6, lng: 74.4 }),
    /quota exceeded/
  );

  const reservations = getTenantReservationsState(tid);
  assert.equal(reservations.policy.depositPerGuestPaisa, 0);
  const db = createInitialDatabase();
  const created = createTableReservation(reservations, db, {
    guestName: 'Guest',
    guestPhone: '0300-1234567',
    partySize: 10,
    reservationDate: '2027-01-01',
    slotTime: '19:00',
    tableId: db.tables[0].id,
    actor: 'System',
  });
  assert.equal(created.ok, true);
  if (created.ok) {
    assert.equal(created.reservation.depositRequiredPaisa, 0);
    assert.equal(created.reservation.depositStatus, 'NOT_REQUIRED');
  }

  const fiscal = getTenantFiscalConfig(tid);
  assert.equal(fiscal.zatcaSellerName, '');
  assert.equal(fiscal.zatcaCity, '');
  assert.equal(fiscal.regime, 'PAKISTAN_NON_FILER');

  const profile = buildDefaultBusinessProfile('Main Branch');
  assert.equal(profile.taxMode, 'NONE');
  assert.equal(profile.taxRegistered, false);
  assert.equal(profile.taxAuthority, 'NONE');
  assert.equal(profile.branchAddress, '');
  assert.equal(profile.phone, '');
});

test('sendqon workflows all start disabled and merge never overwrites tenant changes', () => {
  const tid = uid();
  const seeded = ensureTenantWorkflowsSeeded(tid);
  assert.equal(seeded.length, 50);
  assert.ok(seeded.every((w) => w.enabled === false));

  const first = seeded[0];
  const updated = updateTenantWorkflow(tid, first.id, {
    enabled: true,
    templateEn: 'Tenant custom template',
  });
  assert.equal(updated.ok, true);

  // Simulate a partial/older stored list: drop the last 5 rows, then merge.
  const stored = ensureTenantWorkflowsSeeded(tid);
  stored.splice(stored.length - 5, 5);
  const merged = ensureTenantWorkflowsSeeded(tid);
  assert.equal(merged.length, 50);
  const kept = merged.find((w) => w.id === first.id)!;
  assert.equal(kept.enabled, true, 'merge must not overwrite enabled state');
  assert.equal(kept.templateEn, 'Tenant custom template', 'merge must not overwrite templates');
  assert.ok(merged.slice(-5).every((w) => w.enabled === false), 're-added workflows start disabled');
});

test('event booking requires a real client phone (no fallback number)', () => {
  const result = createEventBookingRecord({
    existing: [],
    clientName: 'Client',
    clientPhone: '',
    eventType: 'WEDDING',
    venueHall: 'Hall A',
    eventDate: '2027-02-01',
    startTime: '18:00',
    endTime: '22:00',
    guestCount: 50,
    pricePerHeadPaisa: 200000,
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.status, 400);
});

test('warehouse auto-PO: supplier+phone required, status QUEUED until dispatch', async () => {
  const db = createInitialDatabase();
  db.ingredients = db.ingredients.slice(0, 1).map((i) => ({ ...i, stockQty: 0, reorderLevel: 5 }));
  db.enterprise.supplierPOs = [];
  const queued: unknown[] = [];
  const app = express();
  app.use(express.json());
  app.use(
    '/warehouse-ops',
    createWarehouseOpsRouter({
      getDb: () => db,
      getCurrentUser: () => null,
      saveDb: () => undefined,
      getPublicContext: () => ({}),
      addAudit: () => undefined,
      addBalancedJournal: () => ({}) as never,
      queueSendqon: (payload) => queued.push(payload),
    })
  );
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const missing = await fetch(`${base}/warehouse-ops/po/generate-auto`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(missing.status, 400, 'missing supplier/phone must be 400, never a default supplier');

    const ok = await fetch(`${base}/warehouse-ops/po/generate-auto`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ supplierName: 'Real Supplier', supplierPhone: '0300-1234567' }),
    });
    assert.equal(ok.status, 201);
    const body = (await ok.json()) as { purchaseOrders: Array<{ status: string; supplierName: string }> };
    assert.equal(body.purchaseOrders[0].supplierName, 'Real Supplier');
    assert.equal(body.purchaseOrders[0].status, 'QUEUED', 'QUEUED until a real dispatch confirms delivery');
    assert.equal(queued.length, 0, 'no WhatsApp queueing unless explicitly requested');
  } finally {
    server.close();
  }
});

test('server.ts seed/migration/fallback rules are wired (source contract)', () => {
  const server = read('server.ts');
  // createSeedForTenant real-tenant clean block
  assert.match(server, /fresh\.riders = \[\];/);
  assert.match(server, /ordersToday: 0, salesPaisa: 0, paused: true/);
  assert.match(server, /scaleTargetGrams: 0,/);
  assert.match(server, /activeDarkBrand: '' as typeof fresh\.enterprise\.activeDarkBrand/);
  assert.match(server, /m\.wizardConfigured = false;\s*\n\s*m\.wizardMeta = undefined;/);
  assert.match(server, /fresh\.nextShiftNumber = 1;\s*\n\s*fresh\.nextOrderSeq = 1001;/);
  assert.match(server, /clockedInAt: null,\s*\n\s*geoVerified: false,/);
  // ensureSecurityMigrations extensions
  assert.match(server, /seededRiderIds = new Set\(\['rid-1', 'rid-2', 'rid-3'\]\)/);
  assert.match(server, /FOODPANDA: \{ ordersToday: 28, salesPaisa: 5420000 \}/);
  assert.match(server, /seededWizardMerchantIds/);
  // supplier/phone fallbacks removed; missing phone 400; address blank; actor System
  assert.doesNotMatch(server, /03\d{2}[- ]\d{7}/);
  assert.doesNotMatch(server, /Preferred Mandi B2B Supplier|Gulberg III, Lahore/);
  assert.match(server, /error: 'SUPPLIER_REQUIRED'/);
  assert.match(server, /error: 'MISSING_PHONE'/);
  assert.match(server, /address: address\?\.trim\(\) \|\| ''/);
  assert.match(server, /getCurrentUser\(\)\?\.name \?\? 'System'/);
  assert.doesNotMatch(server, /getCurrentUser\(\)\?\.name \?\? '(Owner|Manager|Cashier|Ali Raza)'/);
  // requisition required
  assert.match(server, /error: 'REQUISITION_REQUIRED'/);
  assert.doesNotMatch(server, /DHA Phase 5 Express'\)\.trim\(\)/);
});
