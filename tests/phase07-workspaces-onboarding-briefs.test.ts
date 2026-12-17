import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertWorkspaceRouteAccess,
  CANONICAL_INTEGRATION_CATALOG,
  configureBriefSendqon,
  configureOcrProvider,
  confirmAndPublishOcrDraft,
  createSimpleOnboardingJob,
  dispatchScheduledExecutiveBrief,
  getTenantWorkspacesState,
  listIntegrationsByCategory,
  recordBriefConsent,
  resolveRoleWorkspace,
  submitOcrExtractionDraft,
  upsertBriefSchedule,
  validateCatalogIntegration,
} from '../server/services/tenant-workspaces-onboarding-engine.ts';
import {
  isWorkspacesSqlWriteThroughEnabled,
  persistTenantWorkspacesToSql,
} from '../server/services/tenant-workspaces-sql-repo.ts';

const REPO_ROOT = process.cwd();

function sha256File(relPath: string): string {
  const buf = fs.readFileSync(path.join(REPO_ROOT, relPath));
  return crypto.createHash('sha256').update(buf).digest('hex');
}

test('P07-1: Migrations 019-028 remain byte-identical and Migration 029 is additive, idempotent, RLS-hardened with owner onboarding & brief constraints', () => {
  const lockedHashes: Record<string, string> = {
    'migrations/019_accounting_gl_petty_and_master_roadmap.sql':
      'd781162f5a67ba33e0602f98c9333098a2880b16df7168ae95e8d7ae1610de17',
    'migrations/020_gl_posting_failures_and_aging_due_date.sql':
      'e1f7e8ff0ef36927b4f488908527539559dce2f4f4a4b24a20249c015d5c9b67',
    'migrations/021_pg_safety_f01_f08_forward_fixes.sql':
      'c85e2bb10525f9832452736e2bdf70509f681a7e6ecae80de77ac0891b51a0ed',
    'migrations/022_unified_franchise_pricing_engine.sql':
      'b1f0d5b5ef1916b8dccd74890a75aa234d93e5fbb961121d4b8bbf143edb75ca',
    'migrations/023_pricing_integration_closure.sql':
      '7437b3c780759d77713a91fba452cbbabe8f507997de5b2708bc62b0b019b7c8',
    'migrations/024_unified_billing_and_entitlements.sql':
      '6dd55b81e2d266d1ba57206859260f7c68a4a5ec147bdbdc0285d3bc16295806',
    'migrations/025_franchise_legal_hierarchy_and_inheritance.sql':
      '88a97d544785e145a42a5153ea17a8a858e974a5634697ce40812dc55465cc32',
    'migrations/026_branch_and_terminal_subscription_controls.sql':
      '3170d4a1835ccd9f2b5d2fde93cc8d4fbfccd94634b9ce3cfec6cb991505a81f',
    'migrations/027_billing_operations_usage_and_payment_providers.sql':
      '59876679186857089cc8e249f4cdeac80fc9db062936a9dd6e1beb4cc2ab038a',
    'migrations/028_enterprise_super_admin_and_platform_operations.sql':
      'aa79d2c816b5fb358ad5a6504ee15b4efa8026682e0db2ae8afb89cd0d22da1a',
  };
  for (const [rel, expected] of Object.entries(lockedHashes)) {
    assert.equal(sha256File(rel), expected, `${rel} must remain byte-identical`);
  }

  const sql = fs.readFileSync(
    path.join(REPO_ROOT, 'migrations/029_tenant_workspaces_onboarding_and_executive_briefs.sql'),
    'utf8'
  );
  assert.doesNotMatch(sql, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(sql, /\bTRUNCATE\s+TABLE\b/i);
  for (const tbl of [
    'workspace_preference',
    'consent_record',
    'brief_schedule',
    'brief_delivery',
    'onboarding_job',
    'extraction_draft',
    'integration_catalog_entry',
  ]) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${tbl}\\b`));
  }
  assert.match(sql, /staff_pin_required\s+BOOLEAN NOT NULL DEFAULT FALSE CHECK \(staff_pin_required = FALSE\)/);
  assert.match(sql, /default_pin_created\s+BOOLEAN NOT NULL DEFAULT FALSE CHECK \(default_pin_created = FALSE\)/);
  assert.match(sql, /CHECK \(published_at IS NULL OR human_confirmed = TRUE\)/);
  assert.match(sql, /BEFORE UPDATE OR DELETE ON brief_delivery/);
  assert.match(sql, /BEFORE TRUNCATE ON brief_delivery/);
  assert.match(sql, /FORCE ROW LEVEL SECURITY/);
  assert.match(sql, /REVOKE TRUNCATE, DELETE ON %I FROM restu_app/);
});

test('P07-2: Role workspaces matrix, progressive disclosure, Pricing UI integration, hidden modules & direct URL denial', () => {
  const tenantId = `t_p07_role_${Date.now()}`;
  const allMods = ['MULTI_BRANCH', 'KDS_PRO', 'INVENTORY_ERP', 'ACCOUNTING_PRO'];

  // Chef sees KDS, never Accounting or Pricing
  const chefWs = resolveRoleWorkspace(tenantId, {
    userId: 'u_chef',
    role: 'CHEF',
    enabledModules: allMods,
    disclosureLevel: 'ADVANCED',
  });
  assert.ok(chefWs.visibleRoutes.some((r) => r.routeKey === 'KITCHEN_KDS'));
  assert.ok(!chefWs.visibleRoutes.some((r) => r.routeKey === 'ACCOUNTING_GL'));
  assert.throws(
    () => assertWorkspaceRouteAccess({ role: 'CHEF', routeKey: 'ACCOUNTING_GL', enabledModules: allMods }),
    /not permitted/i
  );

  // Accountant sees Accounting GL, never KDS
  const accWs = resolveRoleWorkspace(tenantId, {
    userId: 'u_acc',
    role: 'ACCOUNTANT',
    enabledModules: allMods,
    disclosureLevel: 'STANDARD',
  });
  assert.ok(accWs.visibleRoutes.some((r) => r.routeKey === 'ACCOUNTING_GL'));
  assert.ok(!accWs.visibleRoutes.some((r) => r.routeKey === 'KITCHEN_KDS'));

  // Owner progressive disclosure: ESSENTIAL hides STANDARD pricing until STANDARD+; Pricing visible when MULTI_BRANCH enabled
  const ownerEssential = resolveRoleWorkspace(tenantId, {
    userId: 'u_owner',
    role: 'OWNER',
    enabledModules: allMods,
    disclosureLevel: 'ESSENTIAL',
  });
  assert.ok(!ownerEssential.visibleRoutes.some((r) => r.routeKey === 'UNIFIED_PRICING'));

  const ownerStandard = resolveRoleWorkspace(tenantId, {
    userId: 'u_owner',
    role: 'OWNER',
    enabledModules: allMods,
    disclosureLevel: 'STANDARD',
  });
  assert.ok(ownerStandard.visibleRoutes.some((r) => r.routeKey === 'UNIFIED_PRICING'));

  // Module OFF hides route and denies direct URL access
  assert.throws(
    () => assertWorkspaceRouteAccess({ role: 'OWNER', routeKey: 'UNIFIED_PRICING', enabledModules: [] }),
    /disabled/i
  );
});

test('P07-3: Simple onboarding enforces restaurantName only, Main Branch default, tables=0, no Staff PIN & no default PIN', () => {
  const tenantId = `t_p07_onb_${Date.now()}`;

  assert.throws(
    () => createSimpleOnboardingJob(tenantId, { restaurantName: '   ', actorId: 'owner@res.com' }),
    /Restaurant name is required/i
  );

  // Explicitly prohibits asking for or creating a default staff PIN
  assert.throws(
    () => createSimpleOnboardingJob(tenantId, { restaurantName: 'Karachi Karahi', defaultPin: '1234', actorId: 'owner@res.com' }),
    /Staff PINs are never requested/i
  );

  const job = createSimpleOnboardingJob(tenantId, { restaurantName: 'Karachi Karahi', actorId: 'owner@res.com' });
  assert.equal(job.restaurantName, 'Karachi Karahi');
  assert.equal(job.branchName, 'Main Branch');
  assert.equal(job.tablesCount, 0);
  assert.equal(job.staffPinRequired, false);
  assert.equal(job.defaultPinCreated, false);
});

test('P07-4: OCR onboarding validate-or-error, duplicate upload dedupe, low-confidence review flag & mandatory human confirmation', () => {
  const tenantId = `t_p07_ocr_${Date.now()}`;
  const sha = 'a'.repeat(64);

  // Unconfigured OCR fails honestly (503)
  assert.throws(
    () =>
      submitOcrExtractionDraft(tenantId, {
        uploadSha256: sha,
        sourceType: 'MENU_PHOTO',
        currency: 'PKR',
        rawExtractedItems: [{ name: 'Chicken Karahi', unit: 'kg', unitPriceMinor: 180000, confidenceBps: 9200 }],
      }),
    /OCR provider is not configured/i
  );

  // Configure OCR provider
  configureOcrProvider(tenantId, { providerName: 'DocumentVision', apiKeyProvided: true, enabled: true });

  // Malformed payload rejected
  assert.throws(
    () =>
      submitOcrExtractionDraft(tenantId, {
        uploadSha256: 'not-a-sha',
        sourceType: 'MENU_PHOTO',
        currency: 'PKR',
        rawExtractedItems: [{ name: 'Biryani', confidenceBps: 9000 }],
      }),
    /SHA-256/i
  );

  // Low-confidence / missing price item is NOT hallucinated and flags manual review
  const res1 = submitOcrExtractionDraft(tenantId, {
    uploadSha256: sha,
    sourceType: 'MENU_PHOTO',
    currency: 'PKR',
    rawExtractedItems: [
      { name: 'Mutton Karahi', unit: 'kg', unitPriceMinor: null, confidenceBps: 6500 },
    ],
  });
  assert.equal(res1.deduplicated, false);
  assert.equal(res1.draft.items[0].unitPriceMinor, null);
  assert.equal(res1.draft.requiresManualReview, true);
  assert.equal(res1.draft.humanConfirmed, false);
  assert.equal(res1.draft.publishedAt, null);

  // Duplicate upload deduplicated
  const res2 = submitOcrExtractionDraft(tenantId, {
    uploadSha256: sha,
    sourceType: 'MENU_PHOTO',
    currency: 'PKR',
    rawExtractedItems: [{ name: 'Mutton Karahi', unit: 'kg', unitPriceMinor: null, confidenceBps: 6500 }],
  });
  assert.equal(res2.deduplicated, true);

  // Publishing without human confirmation rejected
  assert.throws(
    () => confirmAndPublishOcrDraft(tenantId, { draftId: res1.draft.id, humanConfirmed: false, actorId: 'owner@res.com' }),
    /human review and confirmation/i
  );

  // Human confirmation publishes cleanly
  const pub = confirmAndPublishOcrDraft(tenantId, {
    draftId: res1.draft.id,
    humanConfirmed: true,
    correctedItems: [{ name: 'Mutton Karahi', unit: 'kg', unitPriceMinor: 320000, confidenceBps: 10000 }],
    actorId: 'owner@res.com',
  });
  assert.equal(pub.status, 'PUBLISHED');
  assert.equal(pub.humanConfirmed, true);
  assert.equal(pub.items[0].unitPriceMinor, 320000);
});

test('P07-5: WhatsApp executive brief Sendqon-only, consent/opt-out, never fake SENT, and local business-date deduplication', () => {
  const tenantId = `t_p07_brief_${Date.now()}`;

  // Reject direct Meta URL
  assert.throws(
    () => configureBriefSendqon(tenantId, { baseUrl: 'https://graph.facebook.com/v19.0', apiKeyConfigured: true }),
    /Sendqon/i
  );

  const sched = upsertBriefSchedule(tenantId, {
    briefSlot: 'MORNING',
    localTimeHhmm: '09:00',
    timezone: 'Asia/Karachi',
    templateCode: 'exec_morning_v1',
    recipientPhone: '03001234567',
    enabled: true,
    actorId: 'owner@res.com',
  });

  // Without consent -> OPTED_OUT (never sent)
  const d1 = dispatchScheduledExecutiveBrief(tenantId, { scheduleId: sched.id, localBusinessDate: '2026-12-17' });
  assert.equal(d1.delivery.status, 'OPTED_OUT');

  // Opt-in consent recorded, but Sendqon API key NOT configured -> UNCONFIGURED (never fake SENT!)
  recordBriefConsent(tenantId, {
    recipientPhone: '03001234567',
    status: 'OPTED_IN',
    consentSource: 'owner_settings',
    actorId: 'owner@res.com',
  });
  const d2 = dispatchScheduledExecutiveBrief(tenantId, { scheduleId: sched.id, localBusinessDate: '2026-12-18' });
  assert.equal(d2.delivery.status, 'UNCONFIGURED');
  assert.equal(d2.delivery.errorCode, 'SENDQON_NOT_CONFIGURED');

  // Configure Sendqon API key -> QUEUED and deduplicated on same local business date
  configureBriefSendqon(tenantId, { baseUrl: 'https://sendqon.rektrs.com/api/v1', apiKeyConfigured: true });
  const d3 = dispatchScheduledExecutiveBrief(tenantId, { scheduleId: sched.id, localBusinessDate: '2026-12-19' });
  const d3Dup = dispatchScheduledExecutiveBrief(tenantId, { scheduleId: sched.id, localBusinessDate: '2026-12-19' });
  assert.equal(d3.delivery.status, 'QUEUED');
  assert.equal(d3.deduplicated, false);
  assert.equal(d3Dup.deduplicated, true);
});

test('P07-6: Integration categories PK/GCC/GLOBAL contain each option exactly once with region eligibility & validate-or-error', () => {
  const keys = CANONICAL_INTEGRATION_CATALOG.map((i) => i.integrationKey);
  assert.equal(new Set(keys).size, keys.length, 'Every integration option must appear in exactly ONE category');

  const tenantId = `t_p07_int_${Date.now()}`;
  const grouped = listIntegrationsByCategory(tenantId, 'PK');
  assert.ok(grouped.PK.length > 0);
  assert.ok(grouped.GCC.length > 0);
  assert.ok(grouped.GLOBAL.length > 0);

  // ZATCA_PHASE2 is GCC-only -> blocked for PK billing country
  assert.throws(
    () =>
      validateCatalogIntegration(tenantId, {
        integrationKey: 'ZATCA_PHASE2',
        billingCountry: 'PK',
        credentialsProvided: true,
        enabled: true,
        actorId: 'owner@res.com',
      }),
    /not eligible for billing country PK/i
  );

  // Missing credentials fails validate-or-error
  assert.throws(
    () =>
      validateCatalogIntegration(tenantId, {
        integrationKey: 'FBR_POS',
        billingCountry: 'PK',
        credentialsProvided: false,
        enabled: true,
        actorId: 'owner@res.com',
      }),
    /Missing required credentials/i
  );

  const ok = validateCatalogIntegration(tenantId, {
    integrationKey: 'FBR_POS',
    billingCountry: 'PK',
    credentialsProvided: true,
    enabled: true,
    actorId: 'owner@res.com',
  });
  assert.equal(ok.validationStatus, 'VALIDATED');
});

test('P07-7: SQL write-through OFF by default, atomic transaction & UI obeys Business English / no Staff PIN rules', async () => {
  const prev = process.env.RESTU_WORKSPACES_SQL_WRITE_THROUGH;
  delete process.env.RESTU_WORKSPACES_SQL_WRITE_THROUGH;
  assert.equal(isWorkspacesSqlWriteThroughEnabled(), false);

  const tenantId = `t_p07_sql_${Date.now()}`;
  createSimpleOnboardingJob(tenantId, { restaurantName: 'Lahore Grill', actorId: 'owner@res.com' });
  const state = getTenantWorkspacesState(tenantId);

  const queries: string[] = [];
  const mockClient = {
    query: async (sql: string) => {
      queries.push(sql);
      return { rows: [] };
    },
  };

  const skipped = await persistTenantWorkspacesToSql(mockClient, tenantId, state);
  assert.equal(skipped.skipped, true);
  assert.equal(queries.length, 0);

  process.env.RESTU_WORKSPACES_SQL_WRITE_THROUGH = 'true';
  try {
    const okRes = await persistTenantWorkspacesToSql(mockClient, tenantId, state);
    assert.equal(okRes.ok, true);
    assert.equal(queries[0], 'BEGIN');
    assert.match(queries[1], /set_config\('app\.current_tenant_id'/);
    assert.equal(queries[queries.length - 1], 'COMMIT');

    const failQueries: string[] = [];
    const failingClient = {
      query: async (sql: string) => {
        failQueries.push(sql);
        if (sql.includes('INSERT INTO onboarding_job')) throw new Error('DB_WRITE_FAILED');
        return { rows: [] };
      },
    };
    const failRes = await persistTenantWorkspacesToSql(failingClient, tenantId, state);
    assert.equal(failRes.ok, false);
    assert.equal(failQueries[failQueries.length - 1], 'ROLLBACK');
  } finally {
    if (prev === undefined) delete process.env.RESTU_WORKSPACES_SQL_WRITE_THROUGH;
    else process.env.RESTU_WORKSPACES_SQL_WRITE_THROUGH = prev;
  }

  const uiCode = fs.readFileSync(
    path.join(REPO_ROOT, 'src/components/TenantWorkspacesOnboardingPanel.tsx'),
    'utf8'
  );
  assert.doesNotMatch(uiCode, /\bRektrs\b/i);
  assert.doesNotMatch(uiCode, /\bPhase\s*0?[0-9]\b/i);
  assert.doesNotMatch(uiCode, /\b(P-0\d|M-0\d|E-0\d)\b/);
  assert.doesNotMatch(uiCode, /Staff PIN/i);
  assert.match(uiCode, /Retry/);
});
