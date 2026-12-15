import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  clearAllDurableStoreMemoryCaches,
  getDurableStoreMetrics,
  listRegisteredDurableModules,
} from '../server/services/durable-module-store.ts';
import {
  getTenantBanquetProposalState,
  createBanquetProposal,
} from '../server/services/banquet-proposals-engine.ts';
import { getTenantFiscalConfig, updateTenantFiscalConfig } from '../server/services/fiscal-zatca-engine.ts';
import { enqueueIntegrationOutboxJob, listIntegrationOutboxJobs } from '../server/services/fiscal-outbox.ts';
import { generateDynamicCoupon, listDynamicCoupons } from '../server/services/coupon-service.ts';
import {
  ensureTenantWorkflowsSeeded,
  processInboundOptOutKeyword,
  isCustomerOptedOut,
} from '../server/services/sendqon-automation-engine.ts';
import {
  getTenantFeatureModulesState,
  toggleFeatureSwitch,
  isFeatureEffectivelyEnabled,
} from '../server/services/feature-modules-engine.ts';
import { createInitialDatabase } from '../server/seed.ts';

test('Phase 2 Gate: All migrated enterprise & financial modules survive full RAM cache clear (simulated process restart) with tenant isolation', () => {
  const tenantA = `phase2-a-${Date.now()}`;
  const tenantB = `phase2-b-${Date.now()}`;
  const dbA = createInitialDatabase();

  // 1. Banquet Proposals (deep nested array push mutation)
  const bqtStateA = getTenantBanquetProposalState(tenantA);
  const createdProp = createBanquetProposal(bqtStateA, dbA, {
    clientName: 'Durability Proof Corp',
    clientPhone: '+923001112233',
    clientEmail: 'durability@proof.pk',
    eventTitle: 'Annual Gala',
    eventDate: '2026-12-30',
    guestCount: 120,
    venueName: 'Grand Ballroom',
    items: [{ label: 'Dinner Buffet', qty: 120, unitPricePaisa: 250_000 }],
    milestonePcts: [50, 25, 25],
  });

  assert.equal(createdProp.ok, true, 'Banquet proposal creation must succeed');
  if (!createdProp.ok) return;

  // 2. Fiscal ZATCA Config
  updateTenantFiscalConfig(tenantA, { regime: 'ZATCA_PHASE2', zatcaSellerName: 'Al-Noor Grill KSA' });

  // 3. Fiscal Outbox Jobs
  const job = enqueueIntegrationOutboxJob({
    tenantId: tenantA,
    providerId: 'FBR',
    jobType: 'FISCAL_USIN_SYNC',
    referenceId: 'ORD-9911',
    idempotencyKey: 'dur-ord-9911',
    payload: { orderNumber: 'ORD-9911', totalPaisa: 150000 },
  });

  // 4. Dynamic Coupons
  const coupon = generateDynamicCoupon({
    tenantId: tenantA,
    workflowId: 'wf_test',
    workflowKey: 'WINBACK_30D',
    customerPhone: '03009876543',
    discountType: 'FIXED_PAISA',
    discountValue: 50000,
    maxDiscountPaisa: 50000,
    minOrderPaisa: 100000,
    validityDays: 7,
  });

  // 5. Sendqon Opt-Out Registry (previously nested Map<string, Map<...>>)
  ensureTenantWorkflowsSeeded(tenantA);
  const optRes = processInboundOptOutKeyword({
    tenantId: tenantA,
    customerPhone: '03007778888',
    messageText: 'STOP',
  });
  assert.equal(optRes.action, 'OPTED_OUT');

  // 6. Feature Modules Kill-Switch
  const modStateA = getTenantFeatureModulesState(tenantA);
  toggleFeatureSwitch(modStateA, 'WASTE_SUSTAINABILITY', false, 'owner-test');

  // --- SIMULATE FULL PROCESS RESTART (wipe ALL in-process RAM caches) ---
  clearAllDurableStoreMemoryCaches();

  // Verify RAM cache is completely empty before cold read
  const zeroMetrics = getDurableStoreMetrics().filter((m) => m.cacheSize > 0);
  assert.equal(zeroMetrics.length, 0, 'All in-process RAM caches must be empty right after simulated restart');

  // --- VERIFY ALL 6 MODULES HYDRATE INTACT FOR TENANT A ---
  const banquetAfter = getTenantBanquetProposalState(tenantA);
  assert.ok(
    banquetAfter.proposals.some((p) => p.id === createdProp.proposal.id && p.clientName === 'Durability Proof Corp'),
    'Banquet proposal must survive process restart'
  );

  const fiscalAfter = getTenantFiscalConfig(tenantA);
  assert.equal(fiscalAfter.regime, 'ZATCA_PHASE2');
  assert.equal(fiscalAfter.zatcaSellerName, 'Al-Noor Grill KSA');

  const outboxAfter = listIntegrationOutboxJobs(tenantA);
  assert.ok(outboxAfter.some((j) => j.id === job.id), 'Fiscal outbox job must survive process restart');

  const couponsAfter = listDynamicCoupons(tenantA);
  assert.ok(couponsAfter.some((c) => c.code === coupon.code), 'Dynamic coupon must survive process restart');

  assert.equal(isCustomerOptedOut(tenantA, '03007778888'), true, 'Sendqon STOP opt-out must survive process restart');

  const modStateAfter = getTenantFeatureModulesState(tenantA);
  assert.equal(
    isFeatureEffectivelyEnabled(modStateAfter, 'WASTE_SUSTAINABILITY'),
    false,
    'Feature kill-switch state must survive process restart'
  );

  // --- VERIFY STRICT TENANT ISOLATION AFTER RESTART ---
  assert.equal(getTenantFiscalConfig(tenantB).regime, 'PAKISTAN_NON_FILER');
  assert.equal(listIntegrationOutboxJobs(tenantB).length, 0);
  assert.equal(listDynamicCoupons(tenantB).length, 0);
  assert.equal(isCustomerOptedOut(tenantB, '03007778888'), false);
});

test('Phase 2 Gate: Static audit confirms zero business-critical volatile RAM Maps remain across all 33 migrated services', () => {
  const servicesDir = path.resolve(process.cwd(), 'server/services');
  const migratedFiles = [
    'banquet-proposals-engine.ts',
    'cashflow-payments-engine.ts',
    'catering-and-commissary.ts',
    'coupon-service.ts',
    'crm-churn-loyalty-engine.ts',
    'equipment-utility-engine.ts',
    'feature-modules-engine.ts',
    'fiscal-outbox.ts',
    'fiscal-zatca-engine.ts',
    'foodpanda-auth.ts',
    'franchise-boardroom-engine.ts',
    'guest-experience-tips-engine.ts',
    'haccp-food-safety-engine.ts',
    'hr-payroll-engine.ts',
    'kds-recipe-guides-engine.ts',
    'kitchen-sla-throttle-engine.ts',
    'license-compliance-vault.ts',
    'loyalty-and-ordering.ts',
    'margin-contract-audit-engine.ts',
    'menu-ab-upsell-engine.ts',
    'payment-gateways.ts',
    'pricebook-promo-engine.ts',
    'procurement-ap-engine.ts',
    'production-readiness-audit.ts',
    'reservations-waitlist-engine.ts',
    'sendqon-automation-engine.ts',
    'shift-handover-audit-engine.ts',
    'staff-performance-labor-engine.ts',
    'staff-training-sop-engine.ts',
    'supplier-rfq-engine.ts',
    'table-qr-and-expo.ts',
    'treasury-reconciliation-engine.ts',
    'waste-sustainability-engine.ts',
  ];

  for (const f of migratedFiles) {
    const src = fs.readFileSync(path.join(servicesDir, f), 'utf8');
    assert.ok(src.includes('DurableTenantStore'), `${f} must use DurableTenantStore`);
    const lines = src.split('\n');
    for (const line of lines) {
      if (/^const\s+\w+\s*=\s*new Map<string,/.test(line)) {
        assert.ok(
          f === 'foodpanda-auth.ts' && line.includes('tokenCache'),
          `Unexpected volatile top-level Map in ${f}: ${line.trim()}`
        );
      }
    }
  }

  const registered = listRegisteredDurableModules();
  assert.ok(registered.length >= 6, `Expected durable modules registered in global registry, got ${registered.length}`);
});
