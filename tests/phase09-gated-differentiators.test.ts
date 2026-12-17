/**
 * Phase 09 Acceptance Test Suite — Gated Competitive Differentiators
 * Covers P09-1 through P09-7:
 *  - All 9 capabilities strictly default OFF / inert until legal/provider gates are approved
 *  - Consent withdrawal, small-cohort (<5) suppression, zero raw competitor disclosure, pooled buying rules
 *  - Urdu/Arabic voice copilot validate-or-error & mandatory transcript review + write confirmation
 *  - CCTV clipper privacy notice, no biometrics, retention expiry (410), append-only access log
 *  - Shariah BNPL licensed partner only (absent/unlicensed/rejected) & split settlement zero-sum conservation
 *  - KDS dynamic menu never repricing accepted orders, surplus stock race/expiry, staff bounty fairness & approval
 *  - Migration 031 RLS/triggers/guarded restu_app grants, 019-030 byte-identity, Business English UI guard
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  __resetGatedDifferentiatorsForTests,
  accessCctvClip,
  ALL_GATED_FEATURES,
  awardStaffBounty,
  configureBnplPartner,
  configureSplitSettlementPartner,
  configureVideoClipProvider,
  configureVoiceCopilotProvider,
  createBnplPartnerReferral,
  createBountyRule,
  createSplitSettlementInstruction,
  createSurplusOffer,
  executeVoiceCopilotJob,
  generateKdsDynamicMenuSuggestion,
  getAnonymisedCityBenchmark,
  listFeatureApprovals,
  recordFeatureConsent,
  recordPooledBuyingInterest,
  requestAuthorisedCctvClip,
  reserveSurplusOffer,
  revokeFeatureConsent,
  submitBenchmarkContribution,
  submitVoiceCopilotJob,
  updateFeatureApprovalGate,
} from '../server/services/gated-differentiators-engine.ts';
import { isGatedDiffSqlWriteThroughEnabled } from '../server/services/gated-differentiators-sql-repo.ts';
import type { MenuItem } from '../src/types/rektrs.ts';

const REPO_ROOT = process.cwd();

test('P09-1: All 9 competitive differentiators default OFF/inert and reject enablement without legal approval', () => {
  const tenantId = 'ten_p09_default_off';
  __resetGatedDifferentiatorsForTests(tenantId);

  const approvals = listFeatureApprovals(tenantId);
  assert.equal(approvals.length, ALL_GATED_FEATURES.length);
  for (const a of approvals) {
    assert.equal(a.enabled, false, `${a.featureKey} must default OFF`);
    assert.equal(a.legalApproved, false);
  }

  // Enabling without legalApproved must fail with 403 LEGAL_APPROVAL_REQUIRED
  assert.throws(
    () =>
      updateFeatureApprovalGate(tenantId, {
        featureKey: 'COGS_BENCHMARK',
        enabled: true,
        legalApproved: false,
        actorId: 'admin_1',
      }),
    (err: Error & { code?: string; statusCode?: number }) =>
      err.code === 'LEGAL_APPROVAL_REQUIRED' && err.statusCode === 403
  );

  // Calling a disabled feature directly must fail with 403 FEATURE_DISABLED
  assert.throws(
    () =>
      getAnonymisedCityBenchmark(tenantId, {
        city: 'Lahore',
        category: 'Burgers',
        localBusinessDate: '2026-12-17',
      }),
    (err: Error & { code?: string; statusCode?: number }) =>
      err.code === 'FEATURE_DISABLED' && err.statusCode === 403
  );
});

test('P09-2: Consent withdrawal, small-cohort (<5) suppression, zero raw disclosure, and pooled buying rules', () => {
  __resetGatedDifferentiatorsForTests();

  const tenants = ['ten_b1', 'ten_b2', 'ten_b3', 'ten_b4', 'ten_b5'];
  const cogsValues = [2800, 3000, 3200, 3400, 3600];

  // Enable & consent first 4 tenants -> cohort size 4 < 5 MUST be suppressed
  for (let i = 0; i < 4; i++) {
    updateFeatureApprovalGate(tenants[i], {
      featureKey: 'COGS_BENCHMARK',
      enabled: true,
      legalApproved: true,
      actorId: 'legal_1',
    });
    recordFeatureConsent(tenants[i], {
      featureKey: 'COGS_BENCHMARK',
      version: 'v1',
      actorId: 'owner',
    });
    submitBenchmarkContribution(tenants[i], {
      city: 'Lahore',
      category: 'BBQ',
      localBusinessDate: '2026-12-17',
      cogsBps: cogsValues[i],
    });
  }

  const smallCohort = getAnonymisedCityBenchmark('ten_b1', {
    city: 'Lahore',
    category: 'BBQ',
    localBusinessDate: '2026-12-17',
  });
  assert.equal(smallCohort.suppressed, true);
  assert.equal(smallCohort.medianCogsBps, null);
  assert.equal(smallCohort.rawCompetitorDataIncluded, false);

  // Add 5th tenant -> cohort meets k=5 threshold
  updateFeatureApprovalGate(tenants[4], {
    featureKey: 'COGS_BENCHMARK',
    enabled: true,
    legalApproved: true,
    actorId: 'legal_1',
  });
  recordFeatureConsent(tenants[4], {
    featureKey: 'COGS_BENCHMARK',
    version: 'v1',
    actorId: 'owner',
  });
  submitBenchmarkContribution(tenants[4], {
    city: 'Lahore',
    category: 'BBQ',
    localBusinessDate: '2026-12-17',
    cogsBps: cogsValues[4],
  });

  const fullCohort = getAnonymisedCityBenchmark('ten_b1', {
    city: 'Lahore',
    category: 'BBQ',
    localBusinessDate: '2026-12-17',
  });
  assert.equal(fullCohort.suppressed, false);
  assert.equal(fullCohort.participantCount, 5);
  assert.equal(fullCohort.medianCogsBps, 3200);
  assert.equal(fullCohort.rawCompetitorDataIncluded, false);

  // Consent withdrawal immediately purges tenant's data and drops cohort back to suppressed (<5)
  const revoked = revokeFeatureConsent('ten_b5', {
    featureKey: 'COGS_BENCHMARK',
    actorId: 'owner_5',
  });
  assert.equal(revoked.revokedCount, 1);
  assert.equal(revoked.benchmarkEntriesPurged, 1);

  const afterWithdraw = getAnonymisedCityBenchmark('ten_b1', {
    city: 'Lahore',
    category: 'BBQ',
    localBusinessDate: '2026-12-17',
  });
  assert.equal(afterWithdraw.suppressed, true);
  assert.equal(afterWithdraw.participantCount, 4);

  // Pooled buying requires approved supplier + non-coordination ack
  updateFeatureApprovalGate('ten_b1', {
    featureKey: 'POOLED_BUYING',
    enabled: true,
    legalApproved: true,
    actorId: 'legal_1',
  });
  recordFeatureConsent('ten_b1', { featureKey: 'POOLED_BUYING', version: 'v1', actorId: 'owner' });
  assert.throws(
    () =>
      recordPooledBuyingInterest('ten_b1', {
        supplierId: 'sup_1',
        supplierName: 'Metro',
        supplierApproved: false,
        itemCategory: 'Cooking Oil',
        committedQty: 50,
        noPriceCoordinationAck: true,
        actorId: 'owner',
      }),
    (err: Error & { code?: string }) => err.code === 'UNAPPROVED_SUPPLIER'
  );
});

test('P09-3: Urdu/Arabic voice copilot validate-or-error & mandatory write confirmation; CCTV privacy & expiry', () => {
  const tenantId = 'ten_p09_voice_cctv';
  __resetGatedDifferentiatorsForTests(tenantId);

  updateFeatureApprovalGate(tenantId, {
    featureKey: 'VOICE_COPILOT',
    enabled: true,
    legalApproved: true,
    actorId: 'legal_1',
  });
  recordFeatureConsent(tenantId, { featureKey: 'VOICE_COPILOT', version: 'v1', actorId: 'owner' });

  // Unconfigured provider -> 503 VOICE_PROVIDER_UNCONFIGURED
  assert.throws(
    () =>
      submitVoiceCopilotJob(tenantId, {
        branchId: 'br_1',
        languageCode: 'ur',
        transcriptText: 'Aaj ki sales report dikhao',
        intentAction: 'READ_DAILY_SALES',
        isWriteAction: false,
        actorId: 'owner',
      }),
    (err: Error & { code?: string; statusCode?: number }) =>
      err.code === 'VOICE_PROVIDER_UNCONFIGURED' && err.statusCode === 503
  );

  configureVoiceCopilotProvider(tenantId, { configured: true, providerName: 'Google Speech-to-Text' });
  const writeJob = submitVoiceCopilotJob(tenantId, {
    branchId: 'br_1',
    languageCode: 'ar',
    transcriptText: 'إيقاف صنف البرغر',
    intentAction: 'PAUSE_MENU_ITEM',
    isWriteAction: true,
    actorId: 'mgr_1',
  });
  assert.equal(writeJob.status, 'AWAITING_CONFIRMATION');

  // Cannot execute write action without transcriptReviewed + writeConfirmed
  assert.throws(
    () =>
      executeVoiceCopilotJob(tenantId, {
        jobId: writeJob.id,
        transcriptReviewed: true,
        writeConfirmed: false,
      }),
    (err: Error & { code?: string; statusCode?: number }) =>
      err.code === 'CONFIRMATION_REQUIRED' && err.statusCode === 409
  );
  const doneJob = executeVoiceCopilotJob(tenantId, {
    jobId: writeJob.id,
    transcriptReviewed: true,
    writeConfirmed: true,
  });
  assert.equal(doneJob.status, 'EXECUTED');

  // CCTV clipper: privacy notice, no biometrics, retention expiry
  updateFeatureApprovalGate(tenantId, {
    featureKey: 'CCTV_CLIPPER',
    enabled: true,
    legalApproved: true,
    privacyNoticeApproved: true,
    actorId: 'legal_1',
  });
  configureVideoClipProvider(tenantId, { configured: true, providerName: 'Milestone VMS', maxRetentionDays: 7 });

  assert.throws(
    () =>
      requestAuthorisedCctvClip(tenantId, {
        branchId: 'br_1',
        cameraId: 'CAM-POS-1',
        lawfulPurpose: 'Void audit review',
        privacyNoticeVerified: true,
        biometricRequested: true,
        retentionDays: 3,
        actorId: 'mgr_1',
      }),
    (err: Error & { code?: string }) => err.code === 'BIOMETRIC_PROHIBITED'
  );

  const clip = requestAuthorisedCctvClip(tenantId, {
    branchId: 'br_1',
    cameraId: 'CAM-POS-1',
    lawfulPurpose: 'Void audit review',
    privacyNoticeVerified: true,
    retentionDays: 3,
    actorId: 'mgr_1',
    nowIso: '2026-12-17T00:00:00.000Z',
  });
  assert.equal(clip.biometricDisabled, true);

  // Access after retention expiry -> 410 CLIP_EXPIRED
  assert.throws(
    () => accessCctvClip(tenantId, { clipId: clip.id, nowIso: '2026-12-25T00:00:00.000Z' }),
    (err: Error & { code?: string; statusCode?: number }) =>
      err.code === 'CLIP_EXPIRED' && err.statusCode === 410
  );
});

test('P09-4: Shariah BNPL rejects absent/unlicensed partner & handles rejection; split settlement enforces zero-sum conservation', () => {
  const tenantId = 'ten_p09_fin';
  __resetGatedDifferentiatorsForTests(tenantId);

  updateFeatureApprovalGate(tenantId, {
    featureKey: 'SHARIAH_BNPL',
    enabled: true,
    legalApproved: true,
    actorId: 'legal_1',
  });

  // Partner absent -> 503
  assert.throws(
    () =>
      createBnplPartnerReferral(tenantId, {
        requestedAmountMinor: 50_000_000,
        currency: 'PKR',
        actorId: 'owner',
      }),
    (err: Error & { code?: string; statusCode?: number }) =>
      err.code === 'BNPL_PARTNER_UNCONFIGURED' && err.statusCode === 503
  );

  // Unlicensed partner -> 403 UNLICENSED_BNPL_PROHIBITED
  configureBnplPartner(tenantId, {
    configured: true,
    partnerName: 'Unlicensed FinCo',
    partnerLicensed: false,
    partnerLicenseNo: null,
    shariahCertificateRef: null,
  });
  assert.throws(
    () =>
      createBnplPartnerReferral(tenantId, {
        requestedAmountMinor: 50_000_000,
        currency: 'PKR',
        actorId: 'owner',
      }),
    (err: Error & { code?: string }) => err.code === 'UNLICENSED_BNPL_PROHIBITED'
  );

  // Licensed & Shariah-certified partner -> supports honest PARTNER_REJECTED
  configureBnplPartner(tenantId, {
    configured: true,
    partnerName: 'Meezan Islamic Supply Finance',
    partnerLicensed: true,
    partnerLicenseNo: 'SBP-IF-2026-01',
    shariahCertificateRef: 'SHARIAH-FATWA-2026-09',
  });
  const rejected = createBnplPartnerReferral(tenantId, {
    requestedAmountMinor: 50_000_000,
    currency: 'PKR',
    actorId: 'owner',
    simulatePartnerRejection: true,
  });
  assert.equal(rejected.status, 'PARTNER_REJECTED');

  // Split settlement conservation check
  updateFeatureApprovalGate(tenantId, {
    featureKey: 'SPLIT_SETTLEMENT',
    enabled: true,
    legalApproved: true,
    actorId: 'legal_1',
  });
  configureSplitSettlementPartner(tenantId, {
    configured: true,
    partnerName: 'Licensed Rail Co',
    partnerLicensed: true,
  });
  assert.throws(
    () =>
      createSplitSettlementInstruction(tenantId, {
        orderId: 'ORD-900',
        currency: 'PKR',
        totalMinor: 100_000,
        legs: [
          { partyId: 'merchant_1', partyRole: 'MERCHANT', amountMinor: 90_000 },
          { partyId: 'hq_1', partyRole: 'FRANCHISOR', amountMinor: 9_999 }, // 1 paisa short!
        ],
      }),
    (err: Error & { code?: string }) => err.code === 'SETTLEMENT_CONSERVATION_ERROR'
  );

  const settled = createSplitSettlementInstruction(tenantId, {
    orderId: 'ORD-900',
    currency: 'PKR',
    totalMinor: 100_000,
    legs: [
      { partyId: 'merchant_1', partyRole: 'MERCHANT', amountMinor: 90_000 },
      { partyId: 'hq_1', partyRole: 'FRANCHISOR', amountMinor: 10_000 },
    ],
  });
  assert.equal(settled.legsSumMinor, 100_000);
  assert.equal(settled.custodyHeld, false);
});

test('P09-5: KDS never reprices accepted orders; surplus stock race/expiry; staff bounty fairness & approval', () => {
  const tenantId = 'ten_p09_ops';
  __resetGatedDifferentiatorsForTests(tenantId);

  updateFeatureApprovalGate(tenantId, { featureKey: 'KDS_DYNAMIC_MENU', enabled: true, legalApproved: true, actorId: 'legal_1' });
  updateFeatureApprovalGate(tenantId, { featureKey: 'SURPLUS_BAGS', enabled: true, legalApproved: true, actorId: 'legal_1' });
  updateFeatureApprovalGate(tenantId, { featureKey: 'STAFF_BOUNTIES', enabled: true, legalApproved: true, actorId: 'legal_1' });

  const item = { id: 'it_1', name: 'Biryani', category: 'Mains', pricePaisa: 80_000 } as unknown as MenuItem;
  assert.throws(
    () =>
      generateKdsDynamicMenuSuggestion(tenantId, {
        branchId: 'br_1',
        branchName: 'Main Branch',
        channel: 'DINE_IN',
        item,
        kitchenLoadPct: 96,
        targetOrderStatus: 'ACCEPTED',
      }),
    (err: Error & { code?: string; statusCode?: number }) =>
      err.code === 'ACCEPTED_ORDER_IMMUTABLE' && err.statusCode === 409
  );
  const kdsSug = generateKdsDynamicMenuSuggestion(tenantId, {
    branchId: 'br_1',
    branchName: 'Main Branch',
    channel: 'DINE_IN',
    item,
    kitchenLoadPct: 96,
  });
  assert.equal(kdsSug.suggestedAction, 'PAUSE_ITEM');
  assert.equal(kdsSug.neverRepricesAcceptedOrders, true);

  // Surplus bag stock race (optimistic version) & expiry
  const offer = createSurplusOffer(tenantId, {
    branchId: 'br_1',
    title: 'Evening Bakery Mystery Bag',
    allergens: ['GLUTEN', 'DAIRY'],
    foodSafetyChecked: true,
    currency: 'PKR',
    originalPriceMinor: 100_000,
    surplusPriceMinor: 40_000,
    quantityTotal: 2,
    expiresAt: '2026-12-17T22:00:00.000Z',
  });
  const r1 = reserveSurplusOffer(tenantId, {
    offerId: offer.id,
    quantity: 1,
    expectedVersion: 1,
    nowIso: '2026-12-17T20:00:00.000Z',
  });
  assert.equal(r1.version, 2);
  // Stale concurrent reservation with version 1 -> 409 VERSION_CONFLICT
  assert.throws(
    () =>
      reserveSurplusOffer(tenantId, {
        offerId: offer.id,
        quantity: 1,
        expectedVersion: 1,
        nowIso: '2026-12-17T20:01:00.000Z',
      }),
    (err: Error & { code?: string }) => err.code === 'VERSION_CONFLICT'
  );
  // Expired reservation -> 410 SURPLUS_OFFER_EXPIRED
  assert.throws(
    () =>
      reserveSurplusOffer(tenantId, {
        offerId: offer.id,
        quantity: 1,
        expectedVersion: 2,
        nowIso: '2026-12-17T23:00:00.000Z',
      }),
    (err: Error & { code?: string; statusCode?: number }) =>
      err.code === 'SURPLUS_OFFER_EXPIRED' && err.statusCode === 410
  );

  // Staff bounties: rejects punitive surveillance, allows positive transparent rule + manager approval
  assert.throws(
    () =>
      createBountyRule(tenantId, {
        title: 'Bad Rule',
        eligibilityCriteria: 'Apply penalty deduct via camera surveillance',
        rewardMinor: 50_000,
        currency: 'PKR',
        payrollLegalReviewed: true,
        actorId: 'hr_1',
      }),
    (err: Error & { code?: string }) => err.code === 'PUNITIVE_SURVEILLANCE_PROHIBITED'
  );
  const rule = createBountyRule(tenantId, {
    title: 'Zero Food Waste Shift Bonus',
    eligibilityCriteria: 'Team completes closing checklist with zero unexplained waste.',
    rewardMinor: 50_000,
    currency: 'PKR',
    payrollLegalReviewed: true,
    actorId: 'hr_1',
  });
  const award = awardStaffBounty(tenantId, {
    ruleId: rule.id,
    staffId: 'staff_7',
    managerApproved: true,
    approverId: 'mgr_1',
    notes: 'Verified closing waste log.',
  });
  assert.equal(award.status, 'APPROVED');
});

test('P09-6: Migration 031 enforces RLS, append-only triggers, guarded restu_app grants, and preserves 019-030', () => {
  assert.equal(isGatedDiffSqlWriteThroughEnabled(), false, 'SQL write-through must default OFF');
  const mig031Path = path.join(REPO_ROOT, 'migrations', '031_gated_competitive_differentiators.sql');
  assert.ok(fs.existsSync(mig031Path));
  const sql = fs.readFileSync(mig031Path, 'utf8');

  const requiredTables = [
    'feature_approval',
    'consent_version',
    'benchmark_cohort',
    'buying_campaign',
    'voice_job',
    'clip_access_log',
    'financing_referral',
    'settlement_instruction',
    'kds_policy',
    'surplus_offer',
    'bounty_rule',
    'bounty_award',
  ];
  for (const tbl of requiredTables) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${tbl}\\b`), `Missing table ${tbl}`);
  }
  assert.match(sql, /FORCE ROW LEVEL SECURITY/);
  assert.match(sql, /IF EXISTS \(SELECT 1 FROM pg_roles WHERE rolname = 'restu_app'\)/);
  assert.match(sql, /REVOKE TRUNCATE, DELETE ON %I FROM restu_app/);
  assert.match(sql, /BEFORE UPDATE OR DELETE ON clip_access_log/);
  assert.match(sql, /BEFORE TRUNCATE ON clip_access_log/);
  assert.match(sql, /BEFORE UPDATE OR DELETE ON bounty_award/);
  assert.match(sql, /BEFORE TRUNCATE ON bounty_award/);

  // Migrations 019-030 byte-identical check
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
    '030_restaurant_operational_intelligence.sql': '1f09427bb0580b3eb759a07404509cbe85b2ee78ebf0d1712aea07b38379a4da',
  };
  for (const [fname, expectedSha] of Object.entries(expectedLocks)) {
    const buf = fs.readFileSync(path.join(REPO_ROOT, 'migrations', fname));
    const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
    assert.equal(actualSha, expectedSha, `Migration ${fname} SHA-256 mismatch`);
  }
});

test('P09-7: GatedDifferentiatorsPanel obeys owner Business English & default-OFF UI rules', () => {
  const uiPath = path.join(REPO_ROOT, 'src', 'components', 'GatedDifferentiatorsPanel.tsx');
  const src = fs.readFileSync(uiPath, 'utf8');
  const nonImportLines = src
    .split('\n')
    .filter((line) => !line.trim().startsWith('import '))
    .join('\n');

  assert.doesNotMatch(nonImportLines, /\bRektrs\b/i);
  assert.doesNotMatch(nonImportLines, /\bPhase\s*0?\d\b/i);
  assert.doesNotMatch(nonImportLines, /\b[PME]-0\d\b/);
  assert.match(src, /Disabled \(Default Off\)/);
  assert.match(src, /Revoke Consent/);
});
