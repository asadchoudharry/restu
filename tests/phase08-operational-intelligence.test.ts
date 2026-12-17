/**
 * Phase 08 Acceptance Test Suite — Restaurant Operational Intelligence
 * Covers P08-1 through P08-7:
 *  - Known cost/sales Prime Cost fixture, missing labour, zero sales, honest empty, stale data
 *  - Multi-branch exception leaderboard with branch authorization enforcement
 *  - Live-priced Menu Engineering wired to unified-franchise-pricing-engine effective price changes
 *  - Three-way reconciliation: exact match, duplicate settlement block, partial refund, fee variance,
 *    timing difference, and append-only manual correction audit
 *  - Loss-prevention anomaly feed: explainable signals, no auto-accusation, human review & false positives
 *  - Migration 030 RLS, append-only triggers, guarded restu_app grants, 019-029 byte-identity
 *  - Owner UI Business English & zero-fake-data guard
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  __resetOperationalIntelligenceForTests,
  computeBranchExceptionLeaderboard,
  computeLivePrimeCost,
  evaluateLivePricedMenuEngineering,
  getReconciliationWorkbench,
  importReconciliationBatch,
  ingestLossPreventionAnomaly,
  listAnomalyFeed,
  recordBranchFinancialPeriod,
  recordManualReconciliationDecision,
  reviewAnomalyEvent,
  runThreeWayReconciliation,
} from '../server/services/operational-intelligence-engine.ts';
import { isOpsIntelSqlWriteThroughEnabled } from '../server/services/operational-intelligence-sql-repo.ts';
import {
  __resetUnifiedPricingForTests,
  upsertPricingRule,
} from '../server/services/unified-franchise-pricing-engine.ts';
import type { MenuItem } from '../src/types/rektrs.ts';

const REPO_ROOT = process.cwd();

function makeMenuItem(id: string, name: string, pricePaisa: number): MenuItem {
  return {
    id,
    name,
    category: 'Mains',
    pricePaisa,
    available: true,
    station: 'GRILL',
  } as unknown as MenuItem;
}

test('P08-1: Live Prime Cost handles known fixture, missing labour, zero sales, honest empty, and stale watermarks', () => {
  const tenantId = 'ten_p08_prime';
  __resetOperationalIntelligenceForTests(tenantId);

  // 1. Honest empty when no operational data exists
  const emptyRes = computeLivePrimeCost(tenantId, {
    branchId: 'br_1',
    authorizedBranchIds: null,
  });
  assert.equal(emptyRes.dataStatus, 'EMPTY');
  assert.equal(emptyRes.primeCostBps, null);
  assert.equal(emptyRes.unknownReason, 'NO_OPERATIONAL_DATA');
  assert.deepEqual(emptyRes.sourceCoverage.missingSources, [
    'POS_SALES',
    'RECIPE_COGS',
    'LABOUR_PAYROLL',
  ]);

  // 2. Known cost/sales fixture: Net Sales = Rs 100,000 (10_000_000 paisa),
  //    COGS = Rs 32,000 (3_200_000), Labour = Rs 25,000 (2_500_000) -> Prime Cost = 57.00% (5700 bps)
  const syncedAt = '2026-12-17T10:00:00.000Z';
  recordBranchFinancialPeriod(tenantId, {
    branchId: 'br_1',
    branchName: 'Gulberg Flagship',
    localBusinessDate: '2026-12-17',
    periodStart: '2026-12-17T00:00:00.000Z',
    periodEnd: '2026-12-17T10:00:00.000Z',
    currency: 'PKR',
    netSalesMinor: 10_000_000,
    cogsMinor: 3_200_000,
    labourMinor: 2_500_000,
    orderCount: 120,
    recordedAt: syncedAt,
  });

  const known = computeLivePrimeCost(tenantId, {
    branchId: 'br_1',
    localBusinessDate: '2026-12-17',
    authorizedBranchIds: ['br_1'],
    nowIso: '2026-12-17T10:15:00.000Z',
  });
  assert.equal(known.dataStatus, 'COMPLETE');
  assert.equal(known.cogsBps, 3200);
  assert.equal(known.labourBps, 2500);
  assert.equal(known.primeCostBps, 5700);
  assert.equal(known.varianceVsTargetBps, -300); // 5700 - 6000 target
  assert.equal(known.isStale, false);
  assert.equal(known.freshnessSeconds, 900);

  // 3. Stale watermark detection (> 3600s old)
  const stale = computeLivePrimeCost(tenantId, {
    branchId: 'br_1',
    localBusinessDate: '2026-12-17',
    authorizedBranchIds: ['br_1'],
    nowIso: '2026-12-17T13:00:00.000Z',
  });
  assert.equal(stale.dataStatus, 'STALE');
  assert.equal(stale.isStale, true);
  assert.equal(stale.unknownReason, 'SOURCE_WATERMARK_STALE');

  // 4. Missing labour -> PARTIAL, primeCostBps null, COGS still computed honestly
  recordBranchFinancialPeriod(tenantId, {
    branchId: 'br_2',
    branchName: 'DHA Phase 6',
    localBusinessDate: '2026-12-17',
    periodStart: '2026-12-17T00:00:00.000Z',
    periodEnd: '2026-12-17T10:00:00.000Z',
    currency: 'PKR',
    netSalesMinor: 8_000_000,
    cogsMinor: 2_400_000,
    labourMinor: null,
    orderCount: 95,
    recordedAt: syncedAt,
  });
  const missingLabour = computeLivePrimeCost(tenantId, {
    branchId: 'br_2',
    authorizedBranchIds: null,
    nowIso: '2026-12-17T10:05:00.000Z',
  });
  assert.equal(missingLabour.dataStatus, 'PARTIAL');
  assert.equal(missingLabour.cogsBps, 3000);
  assert.equal(missingLabour.labourBps, null);
  assert.equal(missingLabour.primeCostBps, null);
  assert.equal(missingLabour.unknownReason, 'MISSING_LABOUR_DATA');
  assert.ok(missingLabour.sourceCoverage.missingSources.includes('LABOUR_PAYROLL'));

  // 5. Zero net sales -> UNKNOWN (no NaN / Infinity / fake 0%)
  recordBranchFinancialPeriod(tenantId, {
    branchId: 'br_3',
    branchName: 'New Kiosk',
    localBusinessDate: '2026-12-17',
    periodStart: '2026-12-17T00:00:00.000Z',
    periodEnd: '2026-12-17T10:00:00.000Z',
    currency: 'PKR',
    netSalesMinor: 0,
    cogsMinor: 0,
    labourMinor: 500_000,
    orderCount: 0,
    recordedAt: syncedAt,
  });
  const zeroSales = computeLivePrimeCost(tenantId, {
    branchId: 'br_3',
    authorizedBranchIds: null,
    nowIso: '2026-12-17T10:05:00.000Z',
  });
  assert.equal(zeroSales.dataStatus, 'UNKNOWN');
  assert.equal(zeroSales.primeCostBps, null);
  assert.equal(zeroSales.unknownReason, 'ZERO_NET_SALES');
});

test('P08-2: Multi-branch exception leaderboard enforces branch access & normalized comparisons', () => {
  const tenantId = 'ten_p08_branches';
  __resetOperationalIntelligenceForTests(tenantId);

  // Honest empty when no branches recorded
  const emptyLb = computeBranchExceptionLeaderboard(tenantId, { authorizedBranchIds: null });
  assert.equal(emptyLb.isEmpty, true);
  assert.equal(emptyLb.rows.length, 0);

  const syncedAt = '2026-12-17T11:00:00.000Z';
  recordBranchFinancialPeriod(tenantId, {
    branchId: 'br_ok',
    branchName: 'Clifton Branch',
    localBusinessDate: '2026-12-17',
    periodStart: '2026-12-17T00:00:00.000Z',
    periodEnd: syncedAt,
    currency: 'PKR',
    netSalesMinor: 10_000_000,
    cogsMinor: 3_000_000,
    labourMinor: 2_500_000,
    orderCount: 100,
    discountMinor: 200_000, // 2%
    voidMinor: 50_000, // 0.5%
    compMinor: 50_000, // 0.5%
    noSaleCount: 2,
    recordedAt: syncedAt,
  });

  recordBranchFinancialPeriod(tenantId, {
    branchId: 'br_hot',
    branchName: 'Johar Town Branch',
    localBusinessDate: '2026-12-17',
    periodStart: '2026-12-17T00:00:00.000Z',
    periodEnd: syncedAt,
    currency: 'PKR',
    netSalesMinor: 10_000_000,
    cogsMinor: 4_000_000,
    labourMinor: 3_000_000, // 70% prime cost (+10% over target)
    orderCount: 100,
    discountMinor: 1_000_000, // 10%
    voidMinor: 500_000, // 5%
    compMinor: 300_000, // 3%
    noSaleCount: 12,
    recordedAt: syncedAt,
  });

  // Tenant-wide view ranks br_hot first
  const allLb = computeBranchExceptionLeaderboard(tenantId, {
    authorizedBranchIds: null,
    nowIso: '2026-12-17T11:10:00.000Z',
  });
  assert.equal(allLb.rows.length, 2);
  assert.equal(allLb.rows[0].branchId, 'br_hot');
  assert.ok(allLb.rows[0].exceptionScore > allLb.rows[1].exceptionScore);
  assert.ok(allLb.rows[0].flags.length >= 4);

  // Scoped manager only sees authorized branch
  const scopedLb = computeBranchExceptionLeaderboard(tenantId, {
    authorizedBranchIds: ['br_ok'],
    nowIso: '2026-12-17T11:10:00.000Z',
  });
  assert.equal(scopedLb.rows.length, 1);
  assert.equal(scopedLb.rows[0].branchId, 'br_ok');

  // Unauthorized direct branch query fails with 403 BRANCH_ACCESS_DENIED
  assert.throws(
    () =>
      computeLivePrimeCost(tenantId, {
        branchId: 'br_hot',
        authorizedBranchIds: ['br_ok'],
      }),
    (err: Error & { code?: string; statusCode?: number }) =>
      err.code === 'BRANCH_ACCESS_DENIED' && err.statusCode === 403
  );
});

test('P08-3: Live-priced Menu Engineering reflects effective price changes from unified pricing engine', () => {
  const tenantId = 'ten_p08_menu';
  __resetOperationalIntelligenceForTests(tenantId);
  __resetUnifiedPricingForTests(tenantId);

  const burger = makeMenuItem('item_burger', 'Smash Burger', 100_000); // Rs 1,000
  const fries = makeMenuItem('item_fries', 'Loaded Fries', 50_000); // Rs 500
  const steak = makeMenuItem('item_steak', 'Ribeye Steak', 250_000); // Rs 2,500
  const tea = makeMenuItem('item_tea', 'Karak Chai', 25_000); // Rs 250 (uncosted)

  // Add an effective-dated branch/channel price override on Smash Burger (+Rs 200 -> Rs 1,200 on DELIVERY)
  const ruleRes = upsertPricingRule(
    tenantId,
    { actorId: 'hq_admin', actorName: 'HQ Admin', role: 'OWNER' },
    {
      scopeType: 'BRANCH',
      scopeId: 'br_1',
      targetType: 'ITEM',
      targetId: 'item_burger',
      channel: 'DELIVERY',
      overrideMode: 'OVERRIDE',
      overridePricePaisa: 120_000,
      effectiveFrom: '2026-12-17T00:00:00.000Z',
      effectiveTo: '2026-12-31T23:59:59.000Z',
      notes: 'Delivery menu price alignment',
    }
  );
  assert.equal(ruleRes.ok, true);

  const beforeOverride = evaluateLivePricedMenuEngineering(tenantId, {
    branchId: 'br_1',
    branchName: 'Main Branch',
    channel: 'DELIVERY',
    atIso: '2026-12-16T12:00:00.000Z', // before effectiveFrom
    authorizedBranchIds: ['br_1'],
    items: [
      { item: burger, unitsSold: 80, recipeCostMinor: 40_000 },
      { item: fries, unitsSold: 100, recipeCostMinor: 25_000 },
      { item: steak, unitsSold: 10, recipeCostMinor: 100_000 },
      { item: tea, unitsSold: 10, recipeCostMinor: null },
    ],
  });

  const afterOverride = evaluateLivePricedMenuEngineering(tenantId, {
    branchId: 'br_1',
    branchName: 'Main Branch',
    channel: 'DELIVERY',
    atIso: '2026-12-17T12:00:00.000Z', // inside effective window
    authorizedBranchIds: ['br_1'],
    items: [
      { item: burger, unitsSold: 80, recipeCostMinor: 40_000 },
      { item: fries, unitsSold: 100, recipeCostMinor: 25_000 },
      { item: steak, unitsSold: 10, recipeCostMinor: 100_000 },
      { item: tea, unitsSold: 10, recipeCostMinor: null },
    ],
  });

  const burgerBefore = beforeOverride.items.find((i) => i.itemId === 'item_burger')!;
  const burgerAfter = afterOverride.items.find((i) => i.itemId === 'item_burger')!;
  const teaAfter = afterOverride.items.find((i) => i.itemId === 'item_tea')!;

  assert.equal(burgerBefore.effectivePriceMinor, 100_000);
  assert.equal(burgerBefore.unitContributionMinor, 60_000);
  assert.equal(burgerAfter.effectivePriceMinor, 120_000);
  assert.equal(burgerAfter.unitContributionMinor, 80_000);
  assert.equal(burgerAfter.quadrant, 'STAR');
  assert.equal(teaAfter.quadrant, 'UNCOSTED');
  assert.equal(afterOverride.summary.uncosted, 1);
});

test('P08-4: Three-way reconciliation blocks duplicate settlements, flags partial refunds/variances, and audits manual decisions', () => {
  const tenantId = 'ten_p08_recon';
  __resetOperationalIntelligenceForTests(tenantId);

  // Import POS leg
  importReconciliationBatch(tenantId, {
    branchId: 'br_1',
    sourceChannel: 'POS',
    providerName: 'ZillBill POS',
    periodStart: '2026-12-17',
    periodEnd: '2026-12-17',
    currency: 'PKR',
    actorId: 'finance_1',
    authorizedBranchIds: ['br_1'],
    lines: [
      { externalRef: 'POS-1001', orderRef: 'ORD-1001', localBusinessDate: '2026-12-17', grossMinor: 200_000, feeMinor: 0, refundMinor: 0, netMinor: 200_000 },
      { externalRef: 'POS-1002', orderRef: 'ORD-1002', localBusinessDate: '2026-12-17', grossMinor: 300_000, feeMinor: 0, refundMinor: 0, netMinor: 300_000 },
    ],
  });

  // Import Aggregator leg (ORD-1001 exact with commission, ORD-1002 has partial refund)
  const aggImportParams = {
    branchId: 'br_1',
    sourceChannel: 'AGGREGATOR' as const,
    providerName: 'Foodpanda',
    periodStart: '2026-12-17',
    periodEnd: '2026-12-17',
    currency: 'PKR' as const,
    actorId: 'finance_1',
    authorizedBranchIds: ['br_1'],
    lines: [
      { externalRef: 'FP-1001', orderRef: 'ORD-1001', localBusinessDate: '2026-12-17', grossMinor: 200_000, feeMinor: 40_000, refundMinor: 0, netMinor: 160_000 },
      { externalRef: 'FP-1002', orderRef: 'ORD-1002', localBusinessDate: '2026-12-17', grossMinor: 300_000, feeMinor: 60_000, refundMinor: 50_000, netMinor: 190_000 },
    ],
  };
  importReconciliationBatch(tenantId, aggImportParams);

  // Duplicate settlement batch must be rejected with 409 DUPLICATE_SETTLEMENT_IMPORT
  assert.throws(
    () => importReconciliationBatch(tenantId, aggImportParams),
    (err: Error & { code?: string; statusCode?: number }) =>
      err.code === 'DUPLICATE_SETTLEMENT_IMPORT' && err.statusCode === 409
  );

  // Import Bank receipt leg (ORD-1001 matches 160_000 exact, ORD-1002 bank settled 185_000 -> -5_000 variance)
  importReconciliationBatch(tenantId, {
    branchId: 'br_1',
    sourceChannel: 'BANK_CASH',
    providerName: 'Meezan Bank',
    periodStart: '2026-12-17',
    periodEnd: '2026-12-17',
    currency: 'PKR',
    actorId: 'finance_1',
    authorizedBranchIds: ['br_1'],
    lines: [
      { externalRef: 'BNK-1001', orderRef: 'ORD-1001', localBusinessDate: '2026-12-17', grossMinor: 160_000, netMinor: 160_000 },
      { externalRef: 'BNK-1002', orderRef: 'ORD-1002', localBusinessDate: '2026-12-18', grossMinor: 185_000, netMinor: 185_000 },
    ],
  });

  const matchRes = runThreeWayReconciliation(tenantId, {
    branchId: 'br_1',
    authorizedBranchIds: ['br_1'],
  });
  assert.equal(matchRes.matchedExact, 1);
  assert.equal(matchRes.partialOrVarianceCandidates, 1);

  const partialCandidate = matchRes.candidates.find((c) => c.matchType === 'PARTIAL_REFUND');
  assert.ok(partialCandidate, 'Expected PARTIAL_REFUND candidate');
  assert.equal(partialCandidate.varianceMinor, -5_000);

  // Manual approval requires non-empty audit reason
  assert.throws(
    () =>
      recordManualReconciliationDecision(tenantId, {
        branchId: 'br_1',
        candidateId: partialCandidate.id,
        decision: 'APPROVE_VARIANCE',
        reason: '',
        actorId: 'cfo_user',
        authorizedBranchIds: ['br_1'],
      }),
    (err: Error & { code?: string }) => err.code === 'REASON_REQUIRED'
  );

  const decision = recordManualReconciliationDecision(tenantId, {
    branchId: 'br_1',
    candidateId: partialCandidate.id,
    decision: 'APPROVE_VARIANCE',
    reason: 'Verified Rs 50 aggregator promo fee adjustment on statement #44.',
    actorId: 'cfo_user',
    authorizedBranchIds: ['br_1'],
  });
  assert.equal(decision.actorId, 'cfo_user');
  assert.equal(decision.varianceMinor, -5_000);

  const wb = getReconciliationWorkbench(tenantId, {
    branchId: 'br_1',
    authorizedBranchIds: ['br_1'],
  });
  assert.equal(wb.decisions.length, 1);
  assert.equal(wb.totals.matchedCount, 6); // 3 exact + 3 manually approved
});

test('P08-5: Loss-prevention anomaly feed produces explainable signals with human review and false-positive handling', () => {
  const tenantId = 'ten_p08_anom';
  __resetOperationalIntelligenceForTests(tenantId);

  const emptyFeed = listAnomalyFeed(tenantId, { authorizedBranchIds: null });
  assert.equal(emptyFeed.isEmpty, true);

  const first = ingestLossPreventionAnomaly(tenantId, {
    branchId: 'br_1',
    eventType: 'NO_SALE_DRAWER_OPEN',
    localBusinessDate: '2026-12-17',
    currency: 'PKR',
    impactMinor: 0,
    baselineBps: 200,
    observedBps: 750,
    evidence: { shiftId: 'shift_44', noSaleCount: 9, orderCount: 120 },
    authorizedBranchIds: ['br_1'],
  });
  assert.equal(first.deduplicated, false);
  assert.equal(first.event.requiresHumanReview, true);
  assert.equal(first.event.autoAccusation, false);
  assert.match(first.event.explanation, /human verification/i);

  // Deduplication on identical signal
  const dup = ingestLossPreventionAnomaly(tenantId, {
    branchId: 'br_1',
    eventType: 'NO_SALE_DRAWER_OPEN',
    localBusinessDate: '2026-12-17',
    currency: 'PKR',
    impactMinor: 0,
    baselineBps: 200,
    observedBps: 750,
    evidence: { shiftId: 'shift_44', noSaleCount: 9, orderCount: 120 },
    authorizedBranchIds: ['br_1'],
  });
  assert.equal(dup.deduplicated, true);
  assert.equal(dup.event.id, first.event.id);

  // Human marks false positive (e.g., cash change broken for delivery riders)
  const reviewed = reviewAnomalyEvent(tenantId, {
    anomalyEventId: first.event.id,
    action: 'MARK_FALSE_POSITIVE',
    reviewerId: 'area_mgr_1',
    notes: 'Verified with shift supervisor: drawer opened to provide change for cash riders.',
    authorizedBranchIds: ['br_1'],
  });
  assert.equal(reviewed.event.status, 'FALSE_POSITIVE');
  assert.equal(reviewed.reviewAction.reviewerId, 'area_mgr_1');

  const feed = listAnomalyFeed(tenantId, { branchId: 'br_1', authorizedBranchIds: ['br_1'] });
  assert.equal(feed.events.length, 1);
  assert.equal(feed.reviewActions.length, 1);
});

test('P08-6: Migration 030 enforces RLS, append-only triggers, guarded restu_app grants, and preserves 019-029', () => {
  assert.equal(isOpsIntelSqlWriteThroughEnabled(), false, 'SQL write-through must default OFF');

  const mig030Path = path.join(REPO_ROOT, 'migrations', '030_restaurant_operational_intelligence.sql');
  assert.ok(fs.existsSync(mig030Path), 'Migration 030 must exist');
  const sql = fs.readFileSync(mig030Path, 'utf8');

  const requiredTables = [
    'metric_snapshot',
    'source_watermark',
    'reconciliation_batch',
    'reconciliation_item',
    'match_candidate',
    'reconciliation_decision',
    'anomaly_event',
    'review_action',
  ];
  for (const tbl of requiredTables) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${tbl}\\b`), `Missing table ${tbl}`);
  }

  assert.match(sql, /FORCE ROW LEVEL SECURITY/);
  assert.match(sql, /app\.current_tenant_id/);
  assert.match(sql, /app\.platform_bypass/);
  assert.match(sql, /IF EXISTS \(SELECT 1 FROM pg_roles WHERE rolname = 'restu_app'\)/);
  assert.match(sql, /REVOKE TRUNCATE, DELETE ON %I FROM restu_app/);
  assert.match(sql, /BEFORE UPDATE OR DELETE ON reconciliation_decision/);
  assert.match(sql, /BEFORE TRUNCATE ON reconciliation_decision/);
  assert.match(sql, /BEFORE UPDATE OR DELETE ON review_action/);
  assert.match(sql, /BEFORE TRUNCATE ON review_action/);

  // Verify migrations 019-029 remain byte-identical
  const expectedLocks: Record<string, string> = {
    '019_accounting_gl_petty_and_master_roadmap.sql': 'd781162f5a67ba33e0602f98c9333098a2880b16df7168ae95e8d7ae1610de17',
    '020_gl_posting_failures_and_aging_due_date.sql': 'e1f7e8ff0ef36927b4f488908527539559dce2f4f4a4b24a20249c015d5c9b67',
    '021_pg_safety_f01_f08_forward_fixes.sql': 'c85e2bb10525f9832452736e2bdf70509f681a7e6ecae80de77ac0891b51a0ed',
    '022_unified_franchise_pricing_engine.sql': 'b1f0d5b5ef1916b8dccd74890a75aa234d93e5fbb961121d4b8bbf143edb75ca',
    '023_pricing_integration_closure.sql': '7437b3c780759d77713a91fba452cbbabe8f507997de5b2708bc62b0b019b7c8',
    '024_unified_billing_and_entitlements.sql': '6dd55b81e2d266d1ba57206859260f7c68a4a5ec147bdbdc0285d3bc16295806',
    '025_franchise_legal_hierarchy_and_inheritance.sql': '88a97d544785e145a42a5153ea17a8a858e974a5634697ce40812dc55465cc32',
    '026_branch_and_terminal_subscription_controls.sql': '3170d4a1835ccd9f2b5d2fde93cc8d4fbfccd94634b9ce3cfec6cb991505a81f',
    '027_billing_operations_usage_and_payment_providers.sql': '59876679186857089cc8e249f4cdeac80fc9db062936a9dd6e1beb4cc2ab038a',
    '028_enterprise_super_admin_and_platform_operations.sql': 'aa79d2c816b5fb358ad5a6504ee15b4efa8026682e0db2ae8afb89cd0d22da1a',
    '029_tenant_workspaces_onboarding_and_executive_briefs.sql': 'fb64a6794e2b09fb391af84d3aa5564362c3a576ece3d464829302e831ffee47',
  };
  for (const [fname, expectedSha] of Object.entries(expectedLocks)) {
    const buf = fs.readFileSync(path.join(REPO_ROOT, 'migrations', fname));
    const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
    assert.equal(actualSha, expectedSha, `Migration ${fname} SHA-256 mismatch`);
  }
});

test('P08-7: OperationalIntelligencePanel obeys owner Business English & honest-empty UI rules', () => {
  const uiPath = path.join(REPO_ROOT, 'src', 'components', 'OperationalIntelligencePanel.tsx');
  const src = fs.readFileSync(uiPath, 'utf8');

  // Remove import path lines before checking visible UI text for forbidden strings
  const nonImportLines = src
    .split('\n')
    .filter((line) => !line.trim().startsWith('import '))
    .join('\n');

  assert.doesNotMatch(nonImportLines, /\bRektrs\b/i, 'Tenant UI must not expose Rektrs');
  assert.doesNotMatch(nonImportLines, /\bPhase\s*0?\d\b/i, 'UI must not expose Phase labels');
  assert.doesNotMatch(nonImportLines, /\b[PME]-0\d\b/, 'UI must not expose internal codes');
  assert.match(src, /No sales, recipe COGS, or labour payroll records/);
  assert.match(src, /no automatic disciplinary action or accusation/i);
});
