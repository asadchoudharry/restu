import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import {
  acceptFranchiseInvitation,
  buildIsolatedCacheKey,
  createFranchiseNetwork,
  createLegalEntity,
  disputeRoyaltyStatement,
  FRANCHISE_LIABILITY_ACCOUNTS,
  generateRoyaltyFundStatement,
  getHqDelegatedReport,
  getTenantFranchiseHierarchyState,
  inviteFranchisee,
  previewBillingModeAllocation,
  publishFranchiseModulePolicy,
  publishPayerAllocationVersion,
  publishRoyaltyRuleVersion,
  recordRoyaltyReturnReversal,
  recordRoyaltySaleOrder,
  registerOutlet,
  resolveFranchiseEffectiveModules,
  resolveFranchiseMenuPrice,
  transferOutletOwnership,
  updateFranchiseNetworkRates,
} from '../server/services/franchise-hierarchy-engine.ts';
import {
  isFranchiseSqlWriteThroughEnabled,
  persistFranchiseHierarchyToSql,
} from '../server/services/franchise-hierarchy-sql-repo.ts';
import { __resetUnifiedPricingForTests, upsertPricingRule } from '../server/services/unified-franchise-pricing-engine.ts';
import { CANONICAL_OWNER_RATES_PAISA } from '../server/services/unified-billing-entitlements.ts';

function sha256File(relPath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(path.resolve(process.cwd(), relPath))).digest('hex');
}

test('P03-1: Migrations 019-024 remain byte-identical and Migration 025 is additive, idempotent, RLS-hardened, with append-only royalty trigger', () => {
  assert.equal(
    sha256File('migrations/019_accounting_gl_petty_and_master_roadmap.sql'),
    'd781162f5a67ba33e0602f98c9333098a2880b16df7168ae95e8d7ae1610de17'
  );
  assert.equal(
    sha256File('migrations/020_gl_posting_failures_and_aging_due_date.sql'),
    'e1f7e8ff0ef36927b4f488908527539559dce2f4f4a4b24a20249c015d5c9b67'
  );
  assert.equal(
    sha256File('migrations/021_pg_safety_f01_f08_forward_fixes.sql'),
    'c85e2bb10525f9832452736e2bdf70509f681a7e6ecae80de77ac0891b51a0ed'
  );
  assert.equal(
    sha256File('migrations/022_unified_franchise_pricing_engine.sql'),
    'b1f0d5b5ef1916b8dccd74890a75aa234d93e5fbb961121d4b8bbf143edb75ca'
  );
  assert.equal(
    sha256File('migrations/023_pricing_integration_closure.sql'),
    '7437b3c780759d77713a91fba452cbbabe8f507997de5b2708bc62b0b019b7c8'
  );
  assert.equal(
    sha256File('migrations/024_unified_billing_and_entitlements.sql'),
    '6dd55b81e2d266d1ba57206859260f7c68a4a5ec147bdbdc0285d3bc16295806'
  );

  const sql025 = fs.readFileSync(
    path.resolve(process.cwd(), 'migrations/025_franchise_legal_hierarchy_and_inheritance.sql'),
    'utf8'
  );
  assert.ok(!/\bDROP\s+TABLE\b/i.test(sql025));
  assert.ok(!/\bTRUNCATE\s+TABLE\b/i.test(sql025));

  for (const tbl of [
    'franchise_legal_entities',
    'franchise_networks',
    'franchise_agreements',
    'franchise_outlet_relationships',
    'franchise_payer_allocation_versions',
    'franchise_module_policies',
    'franchise_royalty_rule_versions',
    'franchise_royalty_lines',
    'franchise_fund_statements',
  ]) {
    assert.ok(sql025.includes(`CREATE TABLE IF NOT EXISTS ${tbl}`), `Missing table ${tbl}`);
  }
  assert.ok(sql025.includes('CHECK (hq_share_bps + franchisee_share_bps = 10000)'));
  assert.ok(sql025.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(sql025.includes('app.current_tenant_id'));
  assert.ok(sql025.includes('WITH CHECK'));
  assert.ok(sql025.includes('BEFORE TRUNCATE ON franchise_royalty_lines'));
  assert.ok(sql025.includes('REVOKE TRUNCATE ON'));
});

test('P03-2: Independent legal/tax entities, Super-Admin rate updates, invitation/acceptance, outlets/cloud kitchen, and transfer history retention', () => {
  const tenantId = `p03-hier-${Date.now()}`;
  const hqEntity = createLegalEntity(tenantId, {
    entityRole: 'FRANCHISOR_HQ',
    legalName: 'Lahore Grill Holdings (Pvt) Ltd',
    taxRegistrationNo: 'NTN-HQ-1111',
    strnNo: 'STRN-HQ-01',
    taxPayerStatus: 'FILER',
    invoiceEmail: 'billing@lahoregrill.pk',
    billingAddress: 'Gulberg III, Lahore',
  });
  const fr1Entity = createLegalEntity(tenantId, {
    entityRole: 'FRANCHISEE',
    legalName: 'Margalla Hospitality SMC (Pvt) Ltd',
    taxRegistrationNo: 'NTN-FR-2222',
    taxPayerStatus: 'FILER',
    invoiceEmail: 'accounts@margallahospitality.pk',
    billingAddress: 'F-7 Markaz, Islamabad',
  });
  const fr2Entity = createLegalEntity(tenantId, {
    entityRole: 'FRANCHISEE',
    legalName: 'Clifton Foods Enterprises',
    taxRegistrationNo: 'NTN-FR-3333',
    taxPayerStatus: 'NON_FILER',
    invoiceEmail: 'finance@cliftonfoods.pk',
  });

  // Independent tax identities
  assert.notEqual(hqEntity.taxRegistrationNo, fr1Entity.taxRegistrationNo);
  assert.notEqual(hqEntity.invoiceEmail, fr1Entity.invoiceEmail);

  // Network defaults to canonical Rs 15,000 HQ & Rs 10,000 Outlet
  const network = createFranchiseNetwork(tenantId, {
    hqLegalEntityId: hqEntity.id,
    networkCode: 'LGH-NET',
    networkName: 'Lahore Grill Network',
  });
  assert.equal(network.franchiseHqMonthlyPaisa, CANONICAL_OWNER_RATES_PAISA.franchiseHq); // 1,500,000
  assert.equal(network.outletMonthlyPaisa, CANONICAL_OWNER_RATES_PAISA.franchiseOutlet); // 1,000,000

  // Super Admin can update network rates
  const updatedNet = updateFranchiseNetworkRates(tenantId, {
    networkId: network.id,
    franchiseHqMonthlyPaisa: 1_800_000,
    outletMonthlyPaisa: 1_100_000,
  });
  assert.equal(updatedNet.franchiseHqMonthlyPaisa, 1_800_000);
  assert.equal(updatedNet.outletMonthlyPaisa, 1_100_000);

  // Invitation & acceptance
  const invited = inviteFranchisee(tenantId, {
    networkId: network.id,
    franchiseeTenantId: 'tenant-margalla',
    franchiseeLegalEntityId: fr1Entity.id,
    agreementCode: 'AGR-ISB-01',
    hqReportingScope: 'AGGREGATED_ONLY',
  });
  assert.equal(invited.status, 'INVITED');
  const activeAg = acceptFranchiseInvitation(tenantId, {
    agreementId: invited.id,
    acceptedBy: 'owner@margallahospitality.pk',
  });
  assert.equal(activeAg.status, 'ACTIVE');
  assert.ok(activeAg.acceptedAt);

  // Register company branch, franchise outlet, and cloud kitchen
  const branch = registerOutlet(tenantId, {
    networkId: network.id,
    outletTenantId: tenantId,
    outletCode: 'LHR-G3',
    outletName: 'Gulberg Flagship',
    outletType: 'COMPANY_BRANCH',
    legalEntityId: hqEntity.id,
  });
  const outlet = registerOutlet(tenantId, {
    networkId: network.id,
    agreementId: activeAg.id,
    outletTenantId: 'tenant-margalla',
    outletCode: 'ISB-F7',
    outletName: 'Islamabad F-7 Outlet',
    outletType: 'FRANCHISE_OUTLET',
    legalEntityId: fr1Entity.id,
  });
  const cloudKitchen = registerOutlet(tenantId, {
    networkId: network.id,
    agreementId: activeAg.id,
    outletTenantId: 'tenant-margalla',
    outletCode: 'ISB-CK1',
    outletName: 'Islamabad Cloud Kitchen',
    outletType: 'CLOUD_KITCHEN',
    legalEntityId: fr1Entity.id,
  });
  assert.equal(branch.outletType, 'COMPANY_BRANCH');
  assert.equal(cloudKitchen.outletType, 'CLOUD_KITCHEN');

  // Transfer outlet ownership and verify transfer history is retained
  const transferred = transferOutletOwnership(tenantId, {
    outletId: outlet.id,
    toLegalEntityId: fr2Entity.id,
    toAgreementId: null,
    reason: 'Franchisee resale approved by HQ',
    actorId: 'asadchoudhary@rektrs.com',
  });
  assert.equal(transferred.legalEntityId, fr2Entity.id);
  assert.equal(transferred.transferHistory.length, 1);
  assert.equal(transferred.transferHistory[0].fromLegalEntityId, fr1Entity.id);
  assert.equal(transferred.transferHistory[0].toLegalEntityId, fr2Entity.id);
});

test('P03-3: All three billing modes (HQ Consolidated, Franchisee Direct, Hybrid Split) balance with zero duplicate charges', () => {
  const tenantId = `p03-bill-${Date.now()}`;
  const hq = createLegalEntity(tenantId, {
    entityRole: 'FRANCHISOR_HQ',
    legalName: 'HQ Corp',
    taxRegistrationNo: 'NTN-HQ',
    invoiceEmail: 'hq@brand.pk',
  });
  const fr = createLegalEntity(tenantId, {
    entityRole: 'FRANCHISEE',
    legalName: 'Franchisee Co',
    taxRegistrationNo: 'NTN-FR',
    invoiceEmail: 'fr@partner.pk',
  });
  const net = createFranchiseNetwork(tenantId, {
    hqLegalEntityId: hq.id,
    networkCode: 'BILL-NET',
    networkName: 'Bill Net',
  });
  const ag = acceptFranchiseInvitation(tenantId, {
    agreementId: inviteFranchisee(tenantId, {
      networkId: net.id,
      franchiseeTenantId: 'tenant-fr',
      franchiseeLegalEntityId: fr.id,
      agreementCode: 'AGR-BILL-1',
    }).id,
    acceptedBy: 'fr@partner.pk',
  });

  // 1. HQ_CONSOLIDATED: 2 outlets (2,000,000) + HQ fee (1,500,000) = 3,500,000 all to HQ
  publishPayerAllocationVersion(tenantId, {
    agreementId: ag.id,
    billingMode: 'HQ_CONSOLIDATED',
    publishedBy: 'hq@brand.pk',
  });
  const p1 = previewBillingModeAllocation(tenantId, { agreementId: ag.id, outletCount: 2, includeHqPlatformFee: true });
  assert.equal(p1.balanced, true);
  assert.equal(p1.grossBillablePaisa, 3_500_000);
  assert.equal(p1.hqRecipient.payablePaisa, 3_500_000);
  assert.equal(p1.franchiseeRecipient.payablePaisa, 0);

  // 2. FRANCHISEE_DIRECT: 2 outlets (2,000,000) all to Franchisee independent recipient
  publishPayerAllocationVersion(tenantId, {
    agreementId: ag.id,
    billingMode: 'FRANCHISEE_DIRECT',
    publishedBy: 'hq@brand.pk',
  });
  const p2 = previewBillingModeAllocation(tenantId, { agreementId: ag.id, outletCount: 2, includeHqPlatformFee: false });
  assert.equal(p2.balanced, true);
  assert.equal(p2.hqRecipient.payablePaisa, 0);
  assert.equal(p2.franchiseeRecipient.payablePaisa, 2_000_000);
  assert.equal(p2.franchiseeRecipient.invoiceEmail, 'fr@partner.pk');

  // 3. HYBRID_SPLIT (33.33% HQ / 66.67% Franchisee) on odd paisa total — must sum EXACTLY to gross
  publishPayerAllocationVersion(tenantId, {
    agreementId: ag.id,
    billingMode: 'HYBRID_SPLIT',
    hqShareBps: 3333,
    franchiseeShareBps: 6667,
    outletFeePaisa: 1_000_001,
    publishedBy: 'hq@brand.pk',
  });
  const p3 = previewBillingModeAllocation(tenantId, { agreementId: ag.id, outletCount: 3, includeHqPlatformFee: false });
  assert.equal(p3.balanced, true);
  assert.equal(p3.hqRecipient.payablePaisa + p3.franchiseeRecipient.payablePaisa, p3.grossBillablePaisa);
  assert.equal(p3.duplicateChargePrevented, true);

  // Invalid split != 10000 rejected
  assert.throws(
    () =>
      publishPayerAllocationVersion(tenantId, {
        agreementId: ag.id,
        billingMode: 'HYBRID_SPLIT',
        hqShareBps: 6000,
        franchiseeShareBps: 5000,
        publishedBy: 'hq@brand.pk',
      }),
    /INVALID_SPLIT_BPS/
  );
});

test('P03-4: 3-level module inheritance rejects weakening MANDATORY rules and reuses existing menu pricing engine', () => {
  const tenantId = `p03-inh-${Date.now()}`;
  const hq = createLegalEntity(tenantId, {
    entityRole: 'FRANCHISOR_HQ',
    legalName: 'HQ Brand',
    invoiceEmail: 'hq@inh.pk',
  });
  const net = createFranchiseNetwork(tenantId, {
    hqLegalEntityId: hq.id,
    networkCode: 'INH-NET',
    networkName: 'Inheritance Net',
  });

  publishFranchiseModulePolicy(tenantId, {
    networkId: net.id,
    moduleCode: 'INVENTORY_SUPPLY_ERP',
    enforcementLevel: 'MANDATORY',
    publishedBy: 'hq@inh.pk',
  });

  // Attempting to weaken MANDATORY module locally throws 403 MANDATORY_FRANCHISE_RULE_VIOLATION
  assert.throws(
    () =>
      resolveFranchiseEffectiveModules(tenantId, {
        networkId: net.id,
        franchiseeTenantId: `fr-sub-${Date.now()}`,
        localOverrides: { INVENTORY_SUPPLY_ERP: false },
      }),
    (err: unknown) => (err as { statusCode?: number; code?: string })?.code === 'MANDATORY_FRANCHISE_RULE_VIOLATION'
  );

  // Without weakening override, MANDATORY module is enabled with source FRANCHISOR_MANDATORY
  const resolved = resolveFranchiseEffectiveModules(tenantId, {
    networkId: net.id,
    franchiseeTenantId: `fr-sub-ok-${Date.now()}`,
  });
  assert.equal(
    resolved.effective.find((m) => m.moduleCode === 'INVENTORY_SUPPLY_ERP')?.source,
    'FRANCHISOR_MANDATORY'
  );

  // Menu pricing delegates to existing unified-franchise-pricing-engine.ts
  __resetUnifiedPricingForTests(tenantId);
  const upsertRes = upsertPricingRule(
    tenantId,
    { actorId: 'hq@inh.pk', actorName: 'HQ Owner', role: 'OWNER' },
    {
      scopeType: 'FRANCHISE',
      scopeId: 'fr-1',
      targetType: 'ITEM',
      targetId: 'item-karahi',
      channel: 'ALL',
      overrideMode: 'OVERRIDE',
      overridePricePaisa: 185_000,
    }
  );
  assert.equal(upsertRes.ok, true);
  const resolvedPrice = resolveFranchiseMenuPrice(tenantId, {
    item: {
      id: 'item-karahi',
      name: 'Chicken Karahi',
      category: 'Mains',
      price: 1500,
      station: 'KITCHEN',
      inStock: true,
    } as any,
    branchName: 'Lahore DHA',
    franchiseId: 'fr-1',
    channel: 'DINE_IN',
  });
  assert.equal(resolvedPrice.unitPricePaisa, 185_000);
});

test('P03-5: Royalty & marketing fund tags (ROYALTYABLE vs EXEMPT), exact return reversals, liability separation from SaaS revenue, and dispute workflow', () => {
  const tenantId = `p03-roy-${Date.now()}`;
  const hq = createLegalEntity(tenantId, { entityRole: 'FRANCHISOR_HQ', legalName: 'HQ', invoiceEmail: 'hq@r.pk' });
  const fr = createLegalEntity(tenantId, { entityRole: 'FRANCHISEE', legalName: 'FR', invoiceEmail: 'fr@r.pk' });
  const net = createFranchiseNetwork(tenantId, { hqLegalEntityId: hq.id, networkCode: 'ROY-NET', networkName: 'Roy Net' });
  const ag = acceptFranchiseInvitation(tenantId, {
    agreementId: inviteFranchisee(tenantId, {
      networkId: net.id,
      franchiseeTenantId: 'tenant-roy-fr',
      franchiseeLegalEntityId: fr.id,
      agreementCode: 'AGR-ROY-1',
    }).id,
    acceptedBy: 'fr@r.pk',
  });

  // 6% royalty (600 bps) + 2% marketing fund (200 bps)
  publishRoyaltyRuleVersion(tenantId, {
    agreementId: ag.id,
    royaltyRateBps: 600,
    marketingFundRateBps: 200,
    publishedBy: 'hq@r.pk',
  });

  // Order with Rs 1,000 ROYALTYABLE + Rs 500 EXEMPT
  const sale = recordRoyaltySaleOrder(tenantId, {
    agreementId: ag.id,
    outletId: 'out-1',
    orderId: 'ord-101',
    idempotencyKey: 'sale-ord-101',
    lines: [
      { amountPaisa: 100_000, royaltyTag: 'ROYALTYABLE' },
      { amountPaisa: 50_000, royaltyTag: 'EXEMPT' },
    ],
  });
  assert.equal(sale.lines[0].royaltyPaisa, 6_000);
  assert.equal(sale.lines[0].marketingFundPaisa, 2_000);
  assert.equal(sale.lines[1].royaltyPaisa, 0);
  assert.equal(sale.lines[1].marketingFundPaisa, 0);
  assert.equal(sale.lines[0].royaltyLiabilityAccount, FRANCHISE_LIABILITY_ACCOUNTS.ROYALTY_PAYABLE);
  assert.equal(sale.lines[0].fundLiabilityAccount, FRANCHISE_LIABILITY_ACCOUNTS.MARKETING_FUND_LIABILITY);
  assert.notEqual(sale.lines[0].royaltyLiabilityAccount, FRANCHISE_LIABILITY_ACCOUNTS.SAAS_SUBSCRIPTION_REVENUE);

  // Return reversal of Rs 250 royaltyable -> reverses Rs 15 royalty (1,500 paisa) & Rs 5 fund (500 paisa)
  const rev = recordRoyaltyReturnReversal(tenantId, {
    agreementId: ag.id,
    outletId: 'out-1',
    orderId: 'ord-101',
    returnAmountPaisa: 25_000,
    royaltyTag: 'ROYALTYABLE',
    idempotencyKey: 'ret-ord-101',
  });
  assert.equal(rev.royaltyPaisa, -1_500);
  assert.equal(rev.marketingFundPaisa, -500);

  const stmt = generateRoyaltyFundStatement(tenantId, {
    agreementId: ag.id,
    periodStart: '2026-12-01',
    periodEnd: '2026-12-31',
    saasSubscriptionFeesPaisa: 1_000_000,
  });
  assert.equal(stmt.royaltyableSalesPaisa, 100_000);
  assert.equal(stmt.exemptSalesPaisa, 50_000);
  assert.equal(stmt.returnsReversalPaisa, 25_000);
  assert.equal(stmt.netRoyaltyDuePaisa, 4_500);
  assert.equal(stmt.netMarketingFundDuePaisa, 1_500);
  assert.equal(stmt.saasRevenueExcludedPaisa, 1_000_000);

  const disputed = disputeRoyaltyStatement(tenantId, {
    statementId: stmt.id,
    reason: 'Pending void verification on order ord-101',
    actorId: 'fr@r.pk',
  });
  assert.equal(disputed.status, 'DISPUTED');
});

test('P03-6: Cross-tenant report/cache isolation, HQ delegated reporting scopes, SQL write-through safety, and UI owner rules', async () => {
  const tenantA = `p03-isoA-${Date.now()}`;
  const tenantB = `p03-isoB-${Date.now()}`;

  const keyA = buildIsolatedCacheKey({ tenantId: tenantA, legalEntityId: 'le-1', branchId: 'b-1', resource: 'royalty' });
  const keyB = buildIsolatedCacheKey({ tenantId: tenantB, legalEntityId: 'le-1', branchId: 'b-1', resource: 'royalty' });
  assert.notEqual(keyA, keyB);

  const hq = createLegalEntity(tenantA, { entityRole: 'FRANCHISOR_HQ', legalName: 'HQ A', invoiceEmail: 'hq@a.pk' });
  const fr = createLegalEntity(tenantA, { entityRole: 'FRANCHISEE', legalName: 'FR A', invoiceEmail: 'fr@a.pk' });
  const net = createFranchiseNetwork(tenantA, { hqLegalEntityId: hq.id, networkCode: 'ISO-NET', networkName: 'Iso Net' });

  const agNone = inviteFranchisee(tenantA, {
    networkId: net.id,
    franchiseeTenantId: 'fr-none',
    franchiseeLegalEntityId: fr.id,
    agreementCode: 'AGR-NONE',
    hqReportingScope: 'NONE',
  });
  const agAgg = inviteFranchisee(tenantA, {
    networkId: net.id,
    franchiseeTenantId: 'fr-agg',
    franchiseeLegalEntityId: fr.id,
    agreementCode: 'AGR-AGG',
    hqReportingScope: 'AGGREGATED_ONLY',
  });

  // Cross-tenant report request rejected
  assert.throws(
    () => getHqDelegatedReport(tenantA, { agreementId: agAgg.id, requestingTenantId: tenantB }),
    /CROSS_TENANT_REPORT_DENIED/
  );
  // NONE scope rejected
  assert.throws(
    () => getHqDelegatedReport(tenantA, { agreementId: agNone.id, requestingTenantId: tenantA }),
    /HQ_REPORTING_NOT_DELEGATED/
  );
  // AGGREGATED_ONLY withholds orderLines
  const aggReport = getHqDelegatedReport(tenantA, { agreementId: agAgg.id, requestingTenantId: tenantA });
  assert.equal(aggReport.aggregatedOnly, true);
  assert.equal(aggReport.orderLines, null);

  // SQL write-through OFF by default, commits atomically with RLS GUC, rolls back on error
  assert.equal(isFranchiseSqlWriteThroughEnabled(), false);
  const queries: string[] = [];
  const stateA = getTenantFranchiseHierarchyState(tenantA);
  await persistFranchiseHierarchyToSql(
    {
      async query(sql: string) {
        queries.push(sql.trim());
        return { rows: [], rowCount: 1 };
      },
    },
    tenantA,
    stateA
  );
  assert.equal(queries[0], 'BEGIN');
  assert.ok(queries[1].includes("set_config('app.current_tenant_id'"));
  assert.equal(queries[queries.length - 1], 'COMMIT');

  const failQueries: string[] = [];
  await assert.rejects(
    () =>
      persistFranchiseHierarchyToSql(
        {
          async query(sql: string) {
            failQueries.push(sql.trim());
            if (sql.includes('INSERT INTO franchise_legal_entities')) throw new Error('pg_err');
            return { rows: [], rowCount: 1 };
          },
        },
        tenantA,
        stateA
      ),
    /pg_err/
  );
  assert.equal(failQueries[failQueries.length - 1], 'ROLLBACK');

  // UI owner rules check
  const uiSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/FranchiseHierarchyPanel.tsx'),
    'utf8'
  );
  assert.ok(!/Rektrs/i.test(uiSrc), 'UI must not expose Rektrs');
  assert.ok(!/\bPhase\s*\d+/i.test(uiSrc), 'UI must not expose Phase labels');
  assert.ok(!/\b[PME]-0[1-9]\b/.test(uiSrc), 'UI must not expose internal P/M/E codes');
});
