import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request } from 'express';
import type { MenuItem } from '../src/types/rektrs.ts';
import type { RequestScope } from '../server/context.ts';
import { signSessionToken, verifySignedSessionToken } from '../src/middleware/auth.ts';
import {
  __resetUnifiedPricingForTests,
  buildOfflineLanPriceBookBundle,
  configureUnifiedPricingPolicy,
  listTerminalBundleAcks,
  recordTerminalBundleAck,
  upsertPricingRule,
  upsertPromotionRule,
  type PricingActorContext,
} from '../server/services/unified-franchise-pricing-engine.ts';
import {
  comparePricingJsonbVsSqlParity,
  isPricingSqlWriteThroughEnabled,
  persistOrderPriceSnapshotToSql,
  persistPricingRuleToSql,
  persistTerminalBundleAckToSql,
  type PricingPgClient,
} from '../server/services/unified-pricing-sql-repo.ts';
import {
  resolveAuthenticatedActorScope,
  validateBranchContextFreshness,
} from '../server/routes/unified-pricing.ts';
import {
  activateOfflineBundleAtomically,
  enqueueOfflinePriceSnapshot,
  getQueuedOfflinePriceSnapshots,
  readOfflineBundleState,
  reconcileOfflinePriceSnapshots,
  resolveOfflineOrderFromBundle,
  type KeyValueStorage,
  type SignedOfflinePricingBundle,
} from '../src/utils/offlinePricingBundle.ts';
import { discoverMigrations, normalizeMigrationSqlForTransaction } from '../scripts/migrate.ts';

const HQ_OWNER: PricingActorContext = {
  actorId: 'u-owner-1',
  actorName: 'Owner HQ',
  role: 'OWNER',
};

const SAMPLE_ITEM: MenuItem = {
  id: 'item-karahi',
  name: 'Mutton Karahi',
  category: 'Main',
  station: 'Karahi',
  pricePaisa: 250000, // Rs 2,500.00
  barcode: '896100000101',
  soldOut86: false,
  recipe: [],
  prepMinutes: 25,
  modifierGroups: [
    {
      id: 'mg-spice',
      name: 'Extras',
      minSelect: 0,
      maxSelect: 2,
      options: [{ id: 'mod-butter', label: 'Desi Ghee Tadka', pricePaisa: 30000 }],
    },
  ],
};

function createMemoryStorage(): KeyValueStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

test('P01-1: Migrations 019/020/021/022 remain byte-identical and Migration 023 is additive, idempotent, and RLS-hardened', () => {
  const migrationsDir = path.resolve(process.cwd(), 'migrations');
  const sha = (name: string) =>
    crypto.createHash('sha256').update(fs.readFileSync(path.join(migrationsDir, name))).digest('hex');

  // Exact byte-identical checksum lock from Phase 00 baseline
  assert.equal(
    sha('019_accounting_gl_petty_and_master_roadmap.sql'),
    'd781162f5a67ba33e0602f98c9333098a2880b16df7168ae95e8d7ae1610de17'
  );
  assert.equal(
    sha('020_gl_posting_failures_and_aging_due_date.sql'),
    'e1f7e8ff0ef36927b4f488908527539559dce2f4f4a4b24a20249c015d5c9b67'
  );
  assert.equal(
    sha('021_pg_safety_f01_f08_forward_fixes.sql'),
    'c85e2bb10525f9832452736e2bdf70509f681a7e6ecae80de77ac0891b51a0ed'
  );
  assert.equal(
    sha('022_unified_franchise_pricing_engine.sql'),
    'b1f0d5b5ef1916b8dccd74890a75aa234d93e5fbb961121d4b8bbf143edb75ca'
  );

  const discovered = discoverMigrations(migrationsDir);
  const versions = discovered.map((m) => m.version);
  assert.equal(versions.indexOf('023'), versions.indexOf('022') + 1);

  const sql023 = fs.readFileSync(path.join(migrationsDir, '023_pricing_integration_closure.sql'), 'utf8');
  assert.equal(/\bDROP\s+TABLE\b/i.test(sql023), false);
  assert.equal(/\bDELETE\s+FROM\b/i.test(sql023), false);
  assert.equal(/\bTRUNCATE\s+TABLE\b/i.test(sql023), false);
  assert.ok(sql023.includes('PERCENT_BPS') && sql023.includes('FIXED_PAISA'));
  assert.ok(sql023.includes('CREATE TABLE IF NOT EXISTS pricing_terminal_bundle_acks'));
  assert.ok(sql023.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(sql023.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(sql023.includes("current_setting('app.current_tenant_id', true)"));
  assert.ok(sql023.includes("IN ('platform_admin', 'on')"));
  assert.ok(sql023.includes('REVOKE TRUNCATE ON TABLE pricing_terminal_bundle_acks FROM restu_app'));

  const normalized = normalizeMigrationSqlForTransaction(sql023);
  assert.equal(/^\s*BEGIN\s*;/i.test(normalized), false);
  assert.equal(/COMMIT\s*;\s*$/i.test(normalized), false);
});

test('P01-2: Invalid enums are rejected deterministically with INVALID_PRICING_ENUM', () => {
  __resetUnifiedPricingForTests('t-p01-enum');

  const badPolicy = configureUnifiedPricingPolicy('t-p01-enum', HQ_OWNER, {
    taxMode: 'INVALID_TAX' as unknown as 'TAX_EXCLUSIVE',
  });
  assert.equal(badPolicy.ok, false);
  if (!badPolicy.ok) assert.equal(badPolicy.error, 'INVALID_PRICING_ENUM');

  const badRule = upsertPricingRule('t-p01-enum', HQ_OWNER, {
    scopeType: 'HQ_MASTER' as unknown as 'HQ',
    targetId: 'item-karahi',
    overrideMode: 'OVERRIDE',
    overridePricePaisa: 260000,
  });
  assert.equal(badRule.ok, false);
  if (!badRule.ok) assert.equal(badRule.error, 'INVALID_PRICING_ENUM');

  const badPromo = upsertPromotionRule('t-p01-enum', HQ_OWNER, {
    name: 'Bad Promo',
    scopeType: 'HQ',
    level: 'ORDER',
    discountType: 'BOGUS_DISCOUNT' as unknown as 'PERCENT_BPS',
    discountValue: 500,
  });
  assert.equal(badPromo.ok, false);
  if (!badPromo.ok) assert.equal(badPromo.error, 'INVALID_PRICING_ENUM');

  const badAck = recordTerminalBundleAck('t-p01-enum', {
    branchId: 'br-1',
    terminalId: 'pos-1',
    bundleVersion: 1,
    bundleChecksumSha256: 'abc',
    currency: 'PKR',
    fiscalTaxRateBps: 0,
    effectiveFrom: new Date().toISOString(),
    expiresAt: new Date().toISOString(),
    status: 'UNKNOWN_STATUS' as unknown as 'ACTIVATED',
    activatedAt: new Date().toISOString(),
  });
  assert.equal(badAck.ok, false);
  if (!badAck.ok) assert.equal(badAck.error, 'INVALID_PRICING_ENUM');
});

test('P01-3: SQL write-through is OFF by default, commits atomically with RLS GUC, rolls back on error, and proves JSONB-vs-SQL parity', async () => {
  __resetUnifiedPricingForTests('t-p01-sql');

  // Must NEVER auto-activate on DATABASE_URL alone
  const prevFlag = process.env.RESTU_PRICING_SQL_WRITE_THROUGH;
  delete process.env.RESTU_PRICING_SQL_WRITE_THROUGH;
  assert.equal(isPricingSqlWriteThroughEnabled(), false);
  if (prevFlag !== undefined) process.env.RESTU_PRICING_SQL_WRITE_THROUGH = prevFlag;

  const created = upsertPricingRule('t-p01-sql', HQ_OWNER, {
    scopeType: 'HQ',
    targetId: 'item-karahi',
    overrideMode: 'OVERRIDE',
    overridePricePaisa: 270000,
  });
  assert.equal(created.ok, true);
  if (!created.ok) return;

  // Success path: BEGIN -> set_config -> INSERT -> COMMIT
  const executed: string[] = [];
  const okClient: PricingPgClient = {
    async query(sql: string) {
      executed.push(sql.replace(/\s+/g, ' ').trim());
      if (sql.includes('FROM unified_pricing_rules')) {
        return { rows: [{ id: created.rule.id, status: created.rule.status }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
  };
  await persistPricingRuleToSql('t-p01-sql', created.rule, okClient);
  assert.equal(executed[0], 'BEGIN');
  assert.ok(executed[1].includes("set_config('app.current_tenant_id'"));
  assert.ok(executed[2].includes('INSERT INTO unified_pricing_rules'));
  assert.equal(executed[executed.length - 1], 'COMMIT');

  // Failure path: mid-tx error triggers ROLLBACK and re-throws
  const failLog: string[] = [];
  const failClient: PricingPgClient = {
    async query(sql: string) {
      const clean = sql.replace(/\s+/g, ' ').trim();
      failLog.push(clean);
      if (clean.startsWith('INSERT INTO unified_pricing_rules')) {
        throw new Error('simulated_constraint_failure');
      }
      return { rows: [], rowCount: 0 };
    },
  };
  await assert.rejects(
    () => persistPricingRuleToSql('t-p01-sql', created.rule, failClient),
    /simulated_constraint_failure/
  );
  assert.ok(failLog.includes('BEGIN'));
  assert.ok(failLog.includes('ROLLBACK'));
  assert.equal(failLog.includes('COMMIT'), false);

  // Parity verifier
  const parity = await comparePricingJsonbVsSqlParity(
    't-p01-sql',
    {
      version: 2,
      policy: {} as never,
      rules: [created.rule],
      promotions: [],
      snapshots: {},
      auditLog: [],
    },
    okClient
  );
  assert.equal(parity.inParity, true);
  assert.equal(parity.mismatches.length, 0);

  // Also test terminal bundle ack SQL persistence helper
  const ackLog: string[] = [];
  await persistTerminalBundleAckToSql(
    't-p01-sql',
    {
      tenantId: 't-p01-sql',
      branchId: 'br-1',
      terminalId: 'pos-01',
      bundleVersion: 2,
      bundleChecksumSha256: 'a'.repeat(64),
      currency: 'PKR',
      fiscalTaxRateBps: 0,
      effectiveFrom: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      status: 'ACTIVATED',
      activatedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    {
      async query(sql: string) {
        ackLog.push(sql.replace(/\s+/g, ' ').trim());
        return { rows: [], rowCount: 1 };
      },
    }
  );
  assert.ok(ackLog.some((q) => q.includes('INSERT INTO pricing_terminal_bundle_acks')));

  // Also test snapshot SQL persistence helper
  const snapLog: string[] = [];
  await persistOrderPriceSnapshotToSql(
    't-p01-sql',
    {
      snapshotId: 'psnap-1',
      tenantId: 't-p01-sql',
      orderId: 'ord-1',
      branchId: 'br-1',
      channel: 'DINE_IN',
      pricedAt: new Date().toISOString(),
      frozenAt: new Date().toISOString(),
      frozenBy: 'Owner',
      policyVersion: 'v1',
      snapshotHash: 'b'.repeat(64),
      pricing: {
        currencyCode: 'PKR',
        grossSubtotalPaisa: 100000,
        totalDiscountsPaisa: 0,
        taxMode: 'TAX_EXCLUSIVE',
        taxPaisa: 0,
        serviceChargePaisa: 0,
        deliveryFeePaisa: 0,
        roundingAdjustmentPaisa: 0,
        grandTotalPaisa: 100000,
      } as never,
    },
    {
      async query(sql: string) {
        snapLog.push(sql.replace(/\s+/g, ' ').trim());
        return { rows: [], rowCount: 1 };
      },
    }
  );
  assert.ok(snapLog.some((q) => q.includes('INSERT INTO order_price_snapshots')));
});

test('P01-4: Session branchId claims round-trip cryptographically and stale branch context is rejected with 409', () => {
  const token = signSessionToken({
    id: 'staff-mgr-1',
    name: 'Tariq Manager',
    role: 'MANAGER',
    authMode: 'PIN',
    tenantId: 't-p01-sess',
    branchId: 'br-lhr-2',
    franchiseId: 'fran-north',
    assignedBranchIds: ['br-lhr-1', 'br-lhr-2'],
    branchSessionVersion: 3,
  });

  const verified = verifySignedSessionToken(token);
  assert.ok(verified);
  assert.equal(verified.branchId, 'br-lhr-2');
  assert.equal(verified.franchiseId, 'fran-north');
  assert.deepEqual(verified.assignedBranchIds, ['br-lhr-1', 'br-lhr-2']);
  assert.equal(verified.branchSessionVersion, 3);

  const fakeScope: RequestScope = {
    requestId: 'req-1',
    tenantId: 't-p01-sess',
    db: {
      staff: [
        {
          id: 'staff-mgr-1',
          name: 'Tariq Manager',
          role: 'MANAGER',
          branch: 'br-lhr-1',
          assignedBranchIds: ['br-lhr-1', 'br-lhr-2'],
        },
      ],
    } as never,
    user: {
      id: 'staff-mgr-1',
      name: 'Tariq Manager',
      role: 'MANAGER',
      tenantId: 't-p01-sess',
      branchId: 'br-lhr-2',
      franchiseId: 'fran-north',
      allowedBranchIds: ['br-lhr-1', 'br-lhr-2'],
      branchSessionVersion: 3,
    },
    action: 'POST /rules',
    isSandbox: false,
  };

  const resolved = resolveAuthenticatedActorScope(fakeScope);
  assert.equal(resolved.isHq, false);
  assert.equal(resolved.activeBranchId, 'br-lhr-2');
  assert.equal(resolved.branchSessionVersion, 3);

  // Stale version (2 < 3) rejected with 409 STALE_BRANCH_CONTEXT
  const staleVer = validateBranchContextFreshness(
    { headers: { 'x-branch-session-version': '2' } } as unknown as Request,
    resolved
  );
  assert.equal(staleVer.ok, false);
  if (!staleVer.ok) {
    assert.equal(staleVer.status, 409);
    assert.equal(staleVer.error, 'STALE_BRANCH_CONTEXT');
  }

  // Mismatched branch header rejected with 409 STALE_BRANCH_CONTEXT
  const wrongBranch = validateBranchContextFreshness(
    { headers: { 'x-branch-session-version': '3', 'x-active-branch-id': 'br-lhr-1' } } as unknown as Request,
    resolved
  );
  assert.equal(wrongBranch.ok, false);
  if (!wrongBranch.ok) {
    assert.equal(wrongBranch.status, 409);
    assert.equal(wrongBranch.error, 'STALE_BRANCH_CONTEXT');
  }

  // Fresh headers accepted
  const fresh = validateBranchContextFreshness(
    { headers: { 'x-branch-session-version': '3', 'x-active-branch-id': 'br-lhr-2' } } as unknown as Request,
    resolved
  );
  assert.equal(fresh.ok, true);
});

test('P01-5: Offline terminal fetches, validates, activates, prices with tax=0 (no plugin), preserves LKG on corrupt/expired bundle, and reconciles snapshots on reconnect', async () => {
  __resetUnifiedPricingForTests('t-p01-off');

  // HQ rule: Mutton Karahi = 260000 (Rs 2,600.00); default tax MUST remain 0 (no fiscal plugin)
  upsertPricingRule('t-p01-off', HQ_OWNER, {
    scopeType: 'HQ',
    targetId: 'item-karahi',
    overrideMode: 'OVERRIDE',
    overridePricePaisa: 260000,
  });

  const serverBundle = buildOfflineLanPriceBookBundle('t-p01-off', {
    branchId: 'br-lhr-1',
    nowIso: '2026-12-17T10:00:00.000Z',
  }) as unknown as SignedOfflinePricingBundle;

  assert.equal(serverBundle.fiscalTaxConfigured, false);
  assert.equal(serverBundle.fiscalTaxRateBps, 0);
  assert.equal(serverBundle.checksumSha256, serverBundle.signatureSha256);

  const storage = createMemoryStorage();

  // 1. Atomic activation succeeds
  const act1 = await activateOfflineBundleAtomically(serverBundle, {
    atIso: '2026-12-17T11:00:00.000Z',
    expectedTenantId: 't-p01-off',
    expectedBranchId: 'br-lhr-1',
    storage,
  });
  assert.equal(act1.ok, true);
  assert.equal(act1.status, 'ACTIVATED');

  // Record ack on server side
  const ackRes = recordTerminalBundleAck('t-p01-off', {
    branchId: 'br-lhr-1',
    terminalId: 'POS-COUNTER-01',
    bundleVersion: serverBundle.bundleVersion,
    bundleChecksumSha256: serverBundle.checksumSha256,
    currency: serverBundle.currencyCode,
    fiscalTaxRateBps: serverBundle.fiscalTaxRateBps,
    effectiveFrom: serverBundle.generatedAt,
    expiresAt: serverBundle.expiresAt,
    status: 'ACTIVATED',
    activatedAt: '2026-12-17T11:00:00.000Z',
  });
  assert.equal(ackRes.ok, true);
  assert.equal(listTerminalBundleAcks('t-p01-off', 'br-lhr-1').length, 1);

  // 2. Price an order offline -> 1 x Karahi (260000) + Desi Ghee (30000) = 290000, tax === 0
  const activeBundle = readOfflineBundleState(storage).active!;
  const offlineOrder = resolveOfflineOrderFromBundle(activeBundle, {
    lines: [
      {
        item: SAMPLE_ITEM,
        qty: 1,
        modifiers: [{ optionId: 'mod-butter', label: 'Desi Ghee Tadka' }],
      },
    ],
    branchName: 'Lahore Gulberg',
    channel: 'DINE_IN',
    atIso: '2026-12-17T11:30:00.000Z',
  });
  assert.equal(offlineOrder.grossSubtotalPaisa, 290000);
  assert.equal(offlineOrder.taxRateBps, 0);
  assert.equal(offlineOrder.taxPaisa, 0);
  assert.equal(offlineOrder.grandTotalPaisa, 290000);

  // 3. Corrupt bundle refused & LKG preserved
  const corruptBundle = JSON.parse(JSON.stringify(serverBundle)) as SignedOfflinePricingBundle;
  corruptBundle.rules[0].overridePricePaisa = 1;
  const actCorrupt = await activateOfflineBundleAtomically(corruptBundle, {
    atIso: '2026-12-17T12:00:00.000Z',
    expectedTenantId: 't-p01-off',
    expectedBranchId: 'br-lhr-1',
    storage,
  });
  assert.equal(actCorrupt.ok, false);
  assert.equal(actCorrupt.status, 'FALLBACK_LKG');
  assert.equal(actCorrupt.reason, 'SIGNATURE_MISMATCH');
  assert.equal(readOfflineBundleState(storage).active?.rules[0].overridePricePaisa, 260000);

  // 4. Expired bundle refused & LKG preserved
  const actExpired = await activateOfflineBundleAtomically(serverBundle, {
    atIso: '2026-12-25T12:00:00.000Z',
    expectedTenantId: 't-p01-off',
    expectedBranchId: 'br-lhr-1',
    storage,
  });
  assert.equal(actExpired.ok, false);
  assert.equal(actExpired.status, 'FALLBACK_LKG');
  assert.equal(actExpired.reason, 'BUNDLE_EXPIRED');

  // 5. Queue offline snapshot & reconcile on reconnect
  enqueueOfflinePriceSnapshot(
    { orderId: 'ord-off-1', invoiceNumber: 'INV-OFF-1', pricing: offlineOrder },
    storage
  );
  assert.equal(getQueuedOfflinePriceSnapshots(storage).length, 1);

  const postedOrders: string[] = [];
  const recon = await reconcileOfflinePriceSnapshots({
    storage,
    fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body || '{}'));
      postedOrders.push(parsed.orderId);
      return { ok: true, status: 201 } as Response;
    }) as typeof fetch,
  });
  assert.equal(recon.reconciled, 1);
  assert.equal(recon.remaining, 0);
  assert.deepEqual(postedOrders, ['ord-off-1']);
  assert.equal(getQueuedOfflinePriceSnapshots(storage).length, 0);
});

test('P01-6: Pricing UI adheres to owner rules (business English only, zero Rektrs/Phase/Urdu leakage)', () => {
  const uiSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/UnifiedFranchisePricingPanel.tsx'),
    'utf8'
  );
  const uiBodyNoImports = uiSrc
    .split('\n')
    .filter((l) => !l.trim().startsWith('import '))
    .join('\n');
  assert.equal(/\bRektrs\b/i.test(uiBodyNoImports), false, 'Customer UI must never mention Rektrs');
  assert.equal(/\bPhase\s+\d+/i.test(uiSrc), false, 'Customer UI must not contain internal Phase labels');
  assert.equal(/\b(sirf|karo|baqi|nahi|khulta)\b/i.test(uiSrc), false, 'Customer UI must not contain Roman Urdu');
  assert.ok(uiSrc.includes('No fiscal plugin configured'), 'UI must transparently display 0% when no fiscal plugin is configured');
});
