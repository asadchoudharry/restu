import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  attributeTenantToReseller,
  computeModuleAttachRates,
  computeReceivablesAgingByCurrency,
  computeRevenueMetricsFromRecords,
  configureAndValidatePlatformIntegration,
  createResellerAgreement,
  evaluateCanaryHealthAndAutoRollback,
  evaluateTenantHealthSignal,
  executeAuditedSupportAction,
  getPlatformOperationsState,
  getResellerScopedPortfolio,
  listTenantVisibleSupportHistory,
  recordFiscalAdapterStatus,
  registerAndApproveDeviceRelease,
  revokeSupportSession,
  signReleaseManifest,
  startCanaryRollout,
  startSupportSession,
} from '../server/services/platform-operations-engine.ts';
import {
  isPlatformOpsSqlWriteThroughEnabled,
  persistPlatformOperationsToSql,
} from '../server/services/platform-operations-sql-repo.ts';

const REPO_ROOT = process.cwd();

function sha256File(relPath: string): string {
  const buf = fs.readFileSync(path.join(REPO_ROOT, relPath));
  return crypto.createHash('sha256').update(buf).digest('hex');
}

test('P06-1: Migrations 019-027 remain byte-identical and Migration 028 is additive, idempotent, platform-RLS-isolated with append-only audit triggers', () => {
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
  };
  for (const [rel, expected] of Object.entries(lockedHashes)) {
    assert.equal(sha256File(rel), expected, `${rel} must remain byte-identical`);
  }

  const sql = fs.readFileSync(
    path.join(REPO_ROOT, 'migrations/028_enterprise_super_admin_and_platform_operations.sql'),
    'utf8'
  );
  assert.doesNotMatch(sql, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(sql, /\bTRUNCATE\s+TABLE\b/i);
  for (const tbl of [
    'revenue_snapshot',
    'health_signal',
    'support_session',
    'support_audit',
    'device_release',
    'rollout_ring',
    'rollout_event',
    'fiscal_status_event',
    'reseller_agreement',
    'reseller_attribution',
    'integration_config',
  ]) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${tbl}\\b`));
  }
  assert.match(sql, /FORCE ROW LEVEL SECURITY/);
  assert.match(sql, /_platform_only/);
  assert.match(sql, /BEFORE UPDATE OR DELETE ON %I/);
  assert.match(sql, /BEFORE TRUNCATE ON %I/);
  assert.match(sql, /REVOKE TRUNCATE, DELETE ON %I FROM restu_app/);
  assert.match(sql, /remote_wipe_enabled\s+BOOLEAN NOT NULL DEFAULT FALSE CHECK \(remote_wipe_enabled = FALSE\)/);
});

test('P06-2: Real-data MRR/ARR/GRR/NRR reconciliation, zero-denominator safety, no cross-currency summation, attach rate, aging & health radar', () => {
  const res = computeRevenueMetricsFromRecords([
    {
      tenantId: 't1',
      currency: 'PKR',
      category: 'RECURRING',
      openingMrrMinor: 1200000,
      newMrrMinor: 0,
      expansionMrrMinor: 600000,
      contractionMrrMinor: 200000,
      churnMrrMinor: 0,
    },
    // Excluded non-recurring categories (must NOT enter MRR/ARR)
    {
      tenantId: 't1',
      currency: 'PKR',
      category: 'ONE_TIME',
      openingMrrMinor: 500000,
      newMrrMinor: 0,
      expansionMrrMinor: 0,
      contractionMrrMinor: 0,
      churnMrrMinor: 0,
    },
    {
      tenantId: 't1',
      currency: 'PKR',
      category: 'TAX',
      openingMrrMinor: 180000,
      newMrrMinor: 0,
      expansionMrrMinor: 0,
      contractionMrrMinor: 0,
      churnMrrMinor: 0,
    },
    {
      tenantId: 't1',
      currency: 'PKR',
      category: 'PASS_THROUGH_ROYALTY',
      openingMrrMinor: 300000,
      newMrrMinor: 0,
      expansionMrrMinor: 0,
      contractionMrrMinor: 0,
      churnMrrMinor: 0,
    },
    // Zero opening denominator cohort in SAR
    {
      tenantId: 't2',
      currency: 'SAR',
      category: 'RECURRING',
      openingMrrMinor: 0,
      newMrrMinor: 50000,
      expansionMrrMinor: 0,
      contractionMrrMinor: 0,
      churnMrrMinor: 0,
    },
  ]);

  const pkr = res.byCurrency.PKR;
  assert.equal(pkr.excludedNonRecurringCount, 3);
  assert.equal(pkr.closingMrrMinor, 1600000);
  assert.equal(pkr.arrMinor, 19200000);
  // GRR = (1200000 - 200000) / 1200000 = 8333 bps
  assert.equal(pkr.grrBps, 8333);
  // NRR = (1200000 + 600000 - 200000) / 1200000 = 13333 bps
  assert.equal(pkr.nrrBps, 13333);

  // Zero denominator handled cleanly without NaN
  assert.equal(res.byCurrency.SAR.grrBps, null);
  assert.equal(res.byCurrency.SAR.nrrBps, null);
  assert.equal(res.normalizedTotal, null);

  // Missing FX rate refuses cross-currency summation
  assert.throws(
    () =>
      computeRevenueMetricsFromRecords(
        [
          { tenantId: 't1', currency: 'PKR', category: 'RECURRING', openingMrrMinor: 100000, newMrrMinor: 0, expansionMrrMinor: 0, contractionMrrMinor: 0, churnMrrMinor: 0 },
          { tenantId: 't2', currency: 'USD', category: 'RECURRING', openingMrrMinor: 10000, newMrrMinor: 0, expansionMrrMinor: 0, contractionMrrMinor: 0, churnMrrMinor: 0 },
        ],
        { baseCurrency: 'PKR', asOfDate: '2026-12-17', policyNote: 'SBP mid-rate', ratesToBasePer10000: {} }
      ),
    /refusing silent cross-currency summation/i
  );

  // Module attach rate & zero-tenant safety
  const emptyAttach = computeModuleAttachRates([], ['MULTI_BRANCH']);
  assert.equal(emptyAttach[0].attachRateBps, null);
  const attach = computeModuleAttachRates(
    [
      { tenantId: 't1', activeModules: ['MULTI_BRANCH', 'ACCOUNTING_PRO'] },
      { tenantId: 't2', activeModules: ['MULTI_BRANCH'] },
    ],
    ['MULTI_BRANCH', 'ACCOUNTING_PRO']
  );
  assert.equal(attach[0].attachRateBps, 10000);
  assert.equal(attach[1].attachRateBps, 5000);

  // Receivables aging by currency (no cross-currency mixing)
  const nowMs = Date.parse('2026-12-17T00:00:00Z');
  const aging = computeReceivablesAgingByCurrency(
    [
      { currency: 'PKR', balanceDueMinor: 600000, dueAt: '2026-12-10T00:00:00Z', status: 'OPEN' }, // 7d -> 1-30
      { currency: 'PKR', balanceDueMinor: 1200000, dueAt: '2026-10-01T00:00:00Z', status: 'OPEN' }, // 77d -> 61-90
    ],
    nowMs
  );
  assert.equal(aging.PKR.days1To30Minor, 600000);
  assert.equal(aging.PKR.days61To90Minor, 1200000);
  assert.equal(aging.PKR.totalOpenMinor, 1800000);

  // Explainable tenant health signal
  const health = evaluateTenantHealthSignal(
    { tenantId: 't_risk', overdueInvoiceCount: 2, walletDepleted: true, fiscalErrorCount: 1, inactiveDays: 10 },
    `scope_p06_2_${Date.now()}`
  );
  assert.equal(health.riskBand, 'AT_RISK');
  assert.equal(health.score0To100, 20);
  assert.equal(health.signals.length, 4);
});

test('P06-3: Audited impersonation enforces Super-Admin, MFA, TTL, read-only default, revocation & tenant-visible history', () => {
  const scope = `scope_p06_3_${Date.now()}`;

  // Tenant user blocked from starting impersonation
  assert.throws(
    () =>
      startSupportSession(
        {
          targetTenantId: 't_alpha',
          actorEmail: 'owner@alpha.com',
          isSuperAdmin: false,
          mfaVerified: true,
          reason: 'Inspect',
          ticketRef: 'SUP-1',
          ttlMinutes: 15,
        },
        scope
      ),
    /Super-Admin/i
  );

  // Missing MFA blocked
  assert.throws(
    () =>
      startSupportSession(
        {
          targetTenantId: 't_alpha',
          actorEmail: 'asadchoudhary@rektrs.com',
          isSuperAdmin: true,
          mfaVerified: false,
          reason: 'Inspect',
          ticketRef: 'SUP-2',
          ttlMinutes: 15,
        },
        scope
      ),
    /MFA/i
  );

  // Valid read-only session started
  const sess = startSupportSession(
    {
      targetTenantId: 't_alpha',
      actorEmail: 'asadchoudhary@rektrs.com',
      isSuperAdmin: true,
      mfaVerified: true,
      reason: 'Investigate tax rounding ticket',
      ticketRef: 'SUP-1042',
      ttlMinutes: 15,
    },
    scope
  );
  assert.equal(sess.accessMode, 'READ_ONLY');
  assert.equal(sess.tenantVisible, true);

  // Read action allowed
  const okRead = executeAuditedSupportAction(
    { sessionId: sess.id, actionType: 'VIEW_INVOICE', targetResource: '/invoices/1', isMutating: false },
    scope
  );
  assert.equal(okRead.outcome, 'ALLOWED');

  // Mutating action blocked on READ_ONLY session
  assert.throws(
    () =>
      executeAuditedSupportAction(
        { sessionId: sess.id, actionType: 'VOID_INVOICE', targetResource: '/invoices/1', isMutating: true },
        scope
      ),
    /read-only/i
  );

  // Expired TTL blocked
  assert.throws(
    () =>
      executeAuditedSupportAction(
        {
          sessionId: sess.id,
          actionType: 'VIEW_INVOICE',
          targetResource: '/invoices/1',
          isMutating: false,
          nowMs: Date.parse(sess.expiresAt) + 60000,
        },
        scope
      ),
    /TTL has expired/i
  );

  // Revocation blocks further actions
  const sess2 = startSupportSession(
    {
      targetTenantId: 't_alpha',
      actorEmail: 'asadchoudhary@rektrs.com',
      isSuperAdmin: true,
      mfaVerified: true,
      reason: 'Follow-up check',
      ticketRef: 'SUP-1043',
      ttlMinutes: 10,
    },
    scope
  );
  revokeSupportSession({ sessionId: sess2.id, actorEmail: 'asadchoudhary@rektrs.com', isSuperAdmin: true }, scope);
  assert.throws(
    () =>
      executeAuditedSupportAction(
        { sessionId: sess2.id, actionType: 'VIEW_INVOICE', targetResource: '/invoices/1', isMutating: false },
        scope
      ),
    /revoked/i
  );

  // Tenant-visible history scoped strictly to target tenant
  const alphaHist = listTenantVisibleSupportHistory('t_alpha', scope);
  const betaHist = listTenantVisibleSupportHistory('t_beta', scope);
  assert.equal(alphaHist.sessions.length, 2);
  assert.equal(betaHist.sessions.length, 0);
});

test('P06-4: POS fleet MDM signed release verification & simulated failed canary auto-rollback', () => {
  const scope = `scope_p06_4_${Date.now()}`;
  const signingKey = 'pos_release_signing_key_test_123456';
  const shaV1 = '1'.repeat(64);
  const shaV2 = '2'.repeat(64);

  // Tampered signature rejected
  assert.throws(
    () =>
      registerAndApproveDeviceRelease(
        {
          versionTag: '2.0.0',
          artifactSha256: shaV1,
          signatureHex: 'f'.repeat(64),
          signingKey,
          minCompatibleVersion: '1.0.0',
          actorEmail: 'asadchoudhary@rektrs.com',
          isSuperAdmin: true,
        },
        scope
      ),
    /signature verification failed/i
  );

  // Approve & roll out stable v1
  const v1 = registerAndApproveDeviceRelease(
    {
      versionTag: '2.0.0',
      artifactSha256: shaV1,
      signatureHex: signReleaseManifest(signingKey, '2.0.0', shaV1),
      signingKey,
      minCompatibleVersion: '1.0.0',
      actorEmail: 'asadchoudhary@rektrs.com',
      isSuperAdmin: true,
    },
    scope
  );
  assert.equal(v1.remoteWipeEnabled, false);
  startCanaryRollout({ ringName: 'CANARY', releaseId: v1.id, actorEmail: 'asadchoudhary@rektrs.com', isSuperAdmin: true }, scope);

  // Approve & roll out v2 on CANARY -> simulate breached crash rate -> auto-rollback to v1
  const v2 = registerAndApproveDeviceRelease(
    {
      versionTag: '2.1.0-canary',
      artifactSha256: shaV2,
      signatureHex: signReleaseManifest(signingKey, '2.1.0-canary', shaV2),
      signingKey,
      minCompatibleVersion: '2.0.0',
      actorEmail: 'asadchoudhary@rektrs.com',
      isSuperAdmin: true,
    },
    scope
  );
  startCanaryRollout({ ringName: 'CANARY', releaseId: v2.id, actorEmail: 'asadchoudhary@rektrs.com', isSuperAdmin: true }, scope);

  const evalRes = evaluateCanaryHealthAndAutoRollback(
    {
      ringName: 'CANARY',
      observedErrorRateBps: 250, // breaches 100 bps gate
      observedCrashRateBps: 90,  // breaches 50 bps gate
      actorEmail: 'fleet_monitor',
      isSuperAdmin: true,
    },
    scope
  );
  assert.equal(evalRes.autoRolledBack, true);
  assert.equal(evalRes.ring.status, 'ROLLED_BACK');
  assert.equal(evalRes.ring.activeReleaseId, v1.id);
  assert.equal(evalRes.event.eventType, 'HEALTH_FAIL_AUTO_ROLLBACK');
  assert.equal(evalRes.event.rollbackToReleaseId, v1.id);
});

test('P06-5: Fiscal monitor distinguishes UNCONFIGURED, UNKNOWN, FAILED, and VERIFIED across FBR/PRA/SRB/ZATCA/UAE_FTA', () => {
  const scope = `scope_p06_5_${Date.now()}`;
  const unconf = recordFiscalAdapterStatus(
    { tenantId: 't1', authority: 'FBR', adapterConfigured: false, isSuperAdmin: true },
    scope
  );
  const unk = recordFiscalAdapterStatus(
    { tenantId: 't1', authority: 'PRA', adapterConfigured: true, isSuperAdmin: true },
    scope
  );
  const failed = recordFiscalAdapterStatus(
    { tenantId: 't1', authority: 'ZATCA', adapterConfigured: true, liveCheckSucceeded: false, errorMessage: 'HTTP 503', isSuperAdmin: true },
    scope
  );
  const verified = recordFiscalAdapterStatus(
    { tenantId: 't1', authority: 'UAE_FTA', adapterConfigured: true, liveCheckSucceeded: true, isSuperAdmin: true },
    scope
  );
  assert.equal(unconf.status, 'UNCONFIGURED');
  assert.equal(unk.status, 'UNKNOWN');
  assert.equal(failed.status, 'FAILED');
  assert.equal(verified.status, 'VERIFIED');
});

test('P06-6: Reseller portfolio isolation & platform integrations validate-or-error truthfulness', () => {
  const scope = `scope_p06_6_${Date.now()}`;
  const agA = createResellerAgreement(
    { resellerId: 'res_a', resellerName: 'Lahore POS Partners', commissionBps: 1500, currency: 'PKR', actorEmail: 'asadchoudhary@rektrs.com', isSuperAdmin: true },
    scope
  );
  const agB = createResellerAgreement(
    { resellerId: 'res_b', resellerName: 'Riyadh Partner', commissionBps: 1000, currency: 'SAR', actorEmail: 'asadchoudhary@rektrs.com', isSuperAdmin: true },
    scope
  );
  attributeTenantToReseller({ resellerId: 'res_a', tenantId: 't_1', agreementId: agA.id, actorEmail: 'asadchoudhary@rektrs.com', isSuperAdmin: true }, scope);
  attributeTenantToReseller({ resellerId: 'res_b', tenantId: 't_2', agreementId: agB.id, actorEmail: 'asadchoudhary@rektrs.com', isSuperAdmin: true }, scope);

  const portA = getResellerScopedPortfolio(
    'res_a',
    {
      t_1: { currency: 'PKR', recurringMrrMinor: 1200000 },
      t_2: { currency: 'SAR', recurringMrrMinor: 50000 },
    },
    scope
  );
  assert.equal(portA.attributedTenants.length, 1);
  assert.equal(portA.attributedTenants[0].tenantId, 't_1');
  assert.equal(portA.attributedTenants[0].commissionMinor, 180000); // 15% of 1,200,000

  // Integrations validate-or-error: invalid URL or missing credentials fail honestly
  assert.throws(
    () =>
      configureAndValidatePlatformIntegration(
        { providerKey: 'SENTRY', enabled: true, endpointUrl: 'http://insecure.local', credentialsProvided: true, actorEmail: 'asadchoudhary@rektrs.com', isSuperAdmin: true },
        scope
      ),
    /valid HTTPS endpoint/i
  );
  assert.throws(
    () =>
      configureAndValidatePlatformIntegration(
        { providerKey: 'GRAFANA', enabled: true, endpointUrl: 'https://grafana.example.com', credentialsProvided: false, actorEmail: 'asadchoudhary@rektrs.com', isSuperAdmin: true },
        scope
      ),
    /configured API credentials/i
  );
  const okSentry = configureAndValidatePlatformIntegration(
    { providerKey: 'SENTRY', enabled: true, endpointUrl: 'https://o123.ingest.sentry.io/456', credentialsProvided: true, actorEmail: 'asadchoudhary@rektrs.com', isSuperAdmin: true },
    scope
  );
  assert.equal(okSentry.lastValidationStatus, 'VALIDATED');
});

test('P06-7: SQL write-through OFF by default, atomic platform_bypass transaction & Super-Admin UI owner rules', async () => {
  const prev = process.env.RESTU_PLATFORM_OPS_SQL_WRITE_THROUGH;
  delete process.env.RESTU_PLATFORM_OPS_SQL_WRITE_THROUGH;
  assert.equal(isPlatformOpsSqlWriteThroughEnabled(), false);

  const scope = `scope_p06_7_${Date.now()}`;
  const state = getPlatformOperationsState(scope);
  const queries: string[] = [];
  const mockClient = {
    query: async (sql: string) => {
      queries.push(sql);
      return { rows: [] };
    },
  };

  const skipped = await persistPlatformOperationsToSql(mockClient, state);
  assert.equal(skipped.skipped, true);
  assert.equal(queries.length, 0);

  process.env.RESTU_PLATFORM_OPS_SQL_WRITE_THROUGH = 'true';
  try {
    const okRes = await persistPlatformOperationsToSql(mockClient, state);
    assert.equal(okRes.ok, true);
    assert.equal(queries[0], 'BEGIN');
    assert.match(queries[1], /set_config\('app\.platform_bypass', 'platform_admin'/);
    assert.equal(queries[queries.length - 1], 'COMMIT');

    const failQueries: string[] = [];
    const failingClient = {
      query: async (sql: string) => {
        failQueries.push(sql);
        if (sql.includes('INSERT INTO rollout_ring')) throw new Error('DB_WRITE_FAILED');
        return { rows: [] };
      },
    };
    const failRes = await persistPlatformOperationsToSql(failingClient, state);
    assert.equal(failRes.ok, false);
    assert.equal(failQueries[failQueries.length - 1], 'ROLLBACK');
  } finally {
    if (prev === undefined) delete process.env.RESTU_PLATFORM_OPS_SQL_WRITE_THROUGH;
    else process.env.RESTU_PLATFORM_OPS_SQL_WRITE_THROUGH = prev;
  }

  // UI Business English & owner rules check
  const uiCode = fs.readFileSync(
    path.join(REPO_ROOT, 'src/components/EnterprisePlatformOpsPanel.tsx'),
    'utf8'
  );
  assert.doesNotMatch(uiCode, /\bRektrs\b/i);
  assert.doesNotMatch(uiCode, /\bPhase\s*0?[0-9]\b/i);
  assert.doesNotMatch(uiCode, /\b(P-0\d|M-0\d|E-0\d)\b/);
  assert.match(uiCode, /Platform Administrator Access Required/);
  assert.match(uiCode, /Retry/);
});
