import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  calculateVolumeSlabTotal,
  evaluateOverdueBillingPosture,
  getActiveRatePaisa,
  getTenantBranchSubscriptionState,
  getTenantUsageAndLimitsSummary,
  hibernateBranchSubscription,
  previewMidCycleProrata,
  provisionBranchSubscription,
  publishResourceRateVersion,
  quoteBranchProvision,
  reassignTerminalDevice,
  registerTerminalDevice,
  resumeHibernatedBranch,
  setBranchModuleActivation,
  setTenantOverdueDays,
  setVolumeSlabs,
  updateTenantSubscriptionPolicy,
} from '../server/services/branch-terminal-subscription-engine.ts';
import {
  isBranchSubSqlWriteThroughEnabled,
  persistBranchSubscriptionsToSql,
} from '../server/services/branch-terminal-subscription-sql-repo.ts';
import { CANONICAL_OWNER_RATES_PAISA } from '../server/services/unified-billing-entitlements.ts';

function sha256File(relPath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(path.resolve(process.cwd(), relPath))).digest('hex');
}

test('P04-1: Migrations 019-025 remain byte-identical and Migration 026 is additive, idempotent, RLS-hardened with append-only lifecycle_event trigger', () => {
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
  assert.equal(
    sha256File('migrations/025_franchise_legal_hierarchy_and_inheritance.sql'),
    '88a97d544785e145a42a5153ea17a8a858e974a5634697ce40812dc55465cc32'
  );

  const sql26 = fs.readFileSync(
    path.resolve(process.cwd(), 'migrations/026_branch_and_terminal_subscription_controls.sql'),
    'utf8'
  );
  for (const tbl of [
    'resource_rate_version',
    'volume_slab',
    'branch_archetype',
    'branch_module',
    'resource_subscription',
    'device_assignment',
    'lifecycle_event',
    'limit_reservation',
    'credit_note',
  ]) {
    assert.ok(sql26.includes(`CREATE TABLE IF NOT EXISTS ${tbl}`), `Missing table ${tbl}`);
  }
  assert.ok(sql26.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(sql26.includes("app.current_tenant_id"));
  assert.ok(sql26.includes("IN (''platform_admin'', ''on'')"));
  assert.ok(sql26.includes('WITH CHECK'));
  assert.ok(sql26.includes('BEFORE UPDATE OR DELETE ON lifecycle_event'));
  assert.ok(sql26.includes('BEFORE TRUNCATE ON lifecycle_event'));
  assert.ok(sql26.includes('REVOKE TRUNCATE'));
  assert.ok(!/\bDROP\s+TABLE\b/i.test(sql26));
});

test('P04-2: Owner canonical Extra Branch Rs 10,000 default, Super-Admin versioned rate updates, and GRADUATED vs ALL_UNITS boundary slabs', () => {
  const tenantId = `p04-slabs-${Date.now()}`;
  const state = getTenantBranchSubscriptionState(tenantId);
  assert.equal(getActiveRatePaisa(state, 'EXTRA_BRANCH'), CANONICAL_OWNER_RATES_PAISA.extraBranch);
  assert.equal(getActiveRatePaisa(state, 'EXTRA_BRANCH'), 1_000_000);
  assert.equal(getActiveRatePaisa(state, 'FRANCHISE_OUTLET'), 1_000_000);
  assert.equal(getActiveRatePaisa(state, 'FRANCHISE_HQ'), 1_500_000);

  // Non-super-admin cannot change rates
  assert.throws(
    () =>
      publishResourceRateVersion(tenantId, {
        resourceCategory: 'EXTRA_BRANCH',
        monthlyPricePaisa: 1_200_000,
        actorId: 'owner@tenant.pk',
        isSuperAdmin: false,
      }),
    /SUPER_ADMIN_REQUIRED/
  );

  // Super Admin publishes v2 rate
  const v2 = publishResourceRateVersion(tenantId, {
    resourceCategory: 'EXTRA_BRANCH',
    monthlyPricePaisa: 1_100_000,
    actorId: 'asadchoudhary@rektrs.com',
    isSuperAdmin: true,
  });
  assert.equal(v2.versionNumber, 2);
  assert.equal(getActiveRatePaisa(getTenantBranchSubscriptionState(tenantId), 'EXTRA_BRANCH'), 1_100_000);

  // Explicit boundary slabs: 1-5 @ Rs 10,000, 6-15 @ Rs 9,000, 16+ @ Rs 8,000
  const slabs = setVolumeSlabs(
    tenantId,
    [
      { resourceCategory: 'EXTRA_BRANCH', pricingMethod: 'GRADUATED', minUnits: 1, maxUnits: 5, unitPricePaisa: 1_000_000, discountBps: 0, active: true },
      { resourceCategory: 'EXTRA_BRANCH', pricingMethod: 'GRADUATED', minUnits: 6, maxUnits: 15, unitPricePaisa: 900_000, discountBps: 1000, active: true },
      { resourceCategory: 'EXTRA_BRANCH', pricingMethod: 'GRADUATED', minUnits: 16, maxUnits: null, unitPricePaisa: 800_000, discountBps: 2000, active: true },
    ],
    { actorId: 'asadchoudhary@rektrs.com', isSuperAdmin: true }
  );

  // Boundary 5 units: both GRADUATED and ALL_UNITS = 5 * 1,000,000 = 5,000,000
  const grad5 = calculateVolumeSlabTotal({ units: 5, slabs, method: 'GRADUATED', fallbackUnitPricePaisa: 1_000_000 });
  const all5 = calculateVolumeSlabTotal({ units: 5, slabs, method: 'ALL_UNITS', fallbackUnitPricePaisa: 1_000_000 });
  assert.equal(grad5.totalPaisa, 5_000_000);
  assert.equal(all5.totalPaisa, 5_000_000);

  // Boundary 6 units:
  // GRADUATED = 5 * 1,000,000 + 1 * 900,000 = 5,900,000
  // ALL_UNITS = 6 * 900,000 = 5,400,000
  const grad6 = calculateVolumeSlabTotal({ units: 6, slabs, method: 'GRADUATED', fallbackUnitPricePaisa: 1_000_000 });
  const all6 = calculateVolumeSlabTotal({ units: 6, slabs, method: 'ALL_UNITS', fallbackUnitPricePaisa: 1_000_000 });
  assert.equal(grad6.totalPaisa, 5_900_000);
  assert.equal(all6.totalPaisa, 5_400_000);

  // Boundary 16 units:
  // GRADUATED = 5*1,000,000 + 10*900,000 + 1*800,000 = 14,800,000
  // ALL_UNITS = 16*800,000 = 12,800,000
  const grad16 = calculateVolumeSlabTotal({ units: 16, slabs, method: 'GRADUATED', fallbackUnitPricePaisa: 1_000_000 });
  const all16 = calculateVolumeSlabTotal({ units: 16, slabs, method: 'ALL_UNITS', fallbackUnitPricePaisa: 1_000_000 });
  assert.equal(grad16.totalPaisa, 14_800_000);
  assert.equal(all16.totalPaisa, 12_800_000);
});

test('P04-3: Mutually exclusive charge categories prevent duplicate franchise/extra-branch fees across all 4 branch archetypes', () => {
  const tenantId = `p04-arch-${Date.now()}`;

  // 1st company branch is INCLUDED_BRANCH (Rs 0)
  const b1 = provisionBranchSubscription(tenantId, {
    branchId: 'br-dinein-1',
    branchName: 'Gulberg Dine-In',
    archetypeCode: 'DINE_IN',
    isFranchiseOutlet: false,
    idempotencyKey: 'k-b1',
    actorId: 'owner@test.pk',
  });
  assert.equal(b1.subscription.chargeCategory, 'INCLUDED_BRANCH');
  assert.equal(b1.subscription.monthlyRatePaisa, 0);

  // 2nd company branch is CLOUD_KITCHEN (EXTRA_BRANCH @ Rs 7,500 archetype base)
  const b2 = provisionBranchSubscription(tenantId, {
    branchId: 'br-cloud-2',
    branchName: 'Johar Cloud Kitchen',
    archetypeCode: 'CLOUD_KITCHEN',
    isFranchiseOutlet: false,
    idempotencyKey: 'k-b2',
    actorId: 'owner@test.pk',
  });
  assert.equal(b2.subscription.chargeCategory, 'EXTRA_BRANCH');
  assert.equal(b2.subscription.monthlyRatePaisa, 750_000);

  // 3rd branch is KIOSK (EXTRA_BRANCH @ Rs 5,000)
  const b3 = provisionBranchSubscription(tenantId, {
    branchId: 'br-kiosk-3',
    branchName: 'Packages Mall Kiosk',
    archetypeCode: 'KIOSK',
    isFranchiseOutlet: false,
    idempotencyKey: 'k-b3',
    actorId: 'owner@test.pk',
  });
  assert.equal(b3.subscription.monthlyRatePaisa, 500_000);

  // 4th branch is COMMISSARY (EXTRA_BRANCH @ Rs 8,500)
  const b4 = provisionBranchSubscription(tenantId, {
    branchId: 'br-comm-4',
    branchName: 'Sundar Central Commissary',
    archetypeCode: 'COMMISSARY',
    isFranchiseOutlet: false,
    idempotencyKey: 'k-b4',
    actorId: 'owner@test.pk',
  });
  assert.equal(b4.subscription.monthlyRatePaisa, 850_000);

  // 5th branch is FRANCHISE_OUTLET -> billed strictly as FRANCHISE_OUTLET Rs 10,000, NEVER also EXTRA_BRANCH
  const qFr = quoteBranchProvision(tenantId, { archetypeCode: 'DINE_IN', isFranchiseOutlet: true });
  assert.equal(qFr.chargeCategory, 'FRANCHISE_OUTLET');
  assert.equal(qFr.monthlyRatePaisa, 1_000_000);
  assert.equal(qFr.duplicateFeePrevented, true);

  const b5 = provisionBranchSubscription(tenantId, {
    branchId: 'br-fr-5',
    branchName: 'Islamabad Franchise Outlet',
    archetypeCode: 'DINE_IN',
    isFranchiseOutlet: true,
    idempotencyKey: 'k-b5',
    actorId: 'owner@test.pk',
  });
  assert.equal(b5.subscription.chargeCategory, 'FRANCHISE_OUTLET');
  assert.equal(b5.subscription.monthlyRatePaisa, 1_000_000);

  // Total monthly branch cost = 0 + 750,000 + 500,000 + 850,000 + 1,000,000 = 3,100,000 (zero double charge)
  const summary = getTenantUsageAndLimitsSummary(tenantId);
  assert.equal(summary.totalBranchMonthlyPaisa, 3_100_000);
});

test('P04-4: Atomic limit reservation blocks concurrent branch/terminal hard-limit bypass and supports idempotent replay', () => {
  const tenantId = `p04-lim-${Date.now()}`;
  updateTenantSubscriptionPolicy(tenantId, { maxBranchesHardLimit: 2, maxTerminalsHardLimit: 2 }, 'super@rektrs.com');

  const p1 = provisionBranchSubscription(tenantId, {
    branchId: 'b1',
    branchName: 'Branch 1',
    archetypeCode: 'KIOSK',
    isFranchiseOutlet: false,
    idempotencyKey: 'idem-b1',
    actorId: 'owner@test.pk',
  });
  // Idempotent replay does not consume another slot
  const p1Replay = provisionBranchSubscription(tenantId, {
    branchId: 'b1',
    branchName: 'Branch 1',
    archetypeCode: 'KIOSK',
    isFranchiseOutlet: false,
    idempotencyKey: 'idem-b1',
    actorId: 'owner@test.pk',
  });
  assert.equal(p1Replay.replayed, true);
  assert.equal(p1Replay.subscription.id, p1.subscription.id);

  provisionBranchSubscription(tenantId, {
    branchId: 'b2',
    branchName: 'Branch 2',
    archetypeCode: 'KIOSK',
    isFranchiseOutlet: false,
    idempotencyKey: 'idem-b2',
    actorId: 'owner@test.pk',
  });

  // 3rd branch hits hard limit (409 LIMIT_EXCEEDED)
  assert.throws(
    () =>
      provisionBranchSubscription(tenantId, {
        branchId: 'b3',
        branchName: 'Branch 3',
        archetypeCode: 'KIOSK',
        isFranchiseOutlet: false,
        idempotencyKey: 'idem-b3',
        actorId: 'owner@test.pk',
      }),
    (err: Error & { statusCode?: number }) => err.message === 'LIMIT_EXCEEDED' && err.statusCode === 409
  );
});

test('P04-5: Per-branch module activation, mid-cycle pro-rata rounding & credit notes, and seasonal hibernate/resume data preservation', () => {
  const tenantId = `p04-hib-${Date.now()}`;
  updateTenantSubscriptionPolicy(tenantId, { includedBranches: 0 }, 'super@rektrs.com');

  const cycleStartIso = '2026-12-01T00:00:00.000Z';
  const cycleEndIso = '2026-12-31T00:00:00.000Z'; // 30 days
  const midCycleIso = '2026-12-16T00:00:00.000Z'; // 15 days used, 15 remaining

  const prov = provisionBranchSubscription(tenantId, {
    branchId: 'br-murree',
    branchName: 'Murree Seasonal Outlet',
    archetypeCode: 'DINE_IN', // Rs 10,000 active, Rs 2,000 hibernate
    isFranchiseOutlet: false,
    idempotencyKey: 'k-murree',
    actorId: 'owner@test.pk',
    cycleStartIso,
    cycleEndIso,
  });
  assert.equal(prov.subscription.monthlyRatePaisa, 1_000_000);

  // Activate a paid per-branch module mid-cycle (Rs 3,000/mo -> 15/30 = Rs 1,500 pro-rata)
  const modRes = setBranchModuleActivation(tenantId, {
    branchId: 'br-murree',
    moduleKey: 'DELIVERY_AGGREGATORS',
    enabled: true,
    monthlyPricePaisa: 300_000,
    actorId: 'owner@test.pk',
    changeAtIso: midCycleIso,
  });
  assert.equal(modRes.module.status, 'ACTIVE');
  assert.equal(modRes.prorata?.proratedChargePaisa, 150_000);

  // Pro-rata rounding check (FLOOR vs HALF_UP on Rs 1,000 over 30 days with 10 remaining = 33333.33 paisa)
  const pFloor = previewMidCycleProrata({
    fullPeriodPaisa: 100_000,
    cycleStartIso,
    cycleEndIso,
    changeAtIso: '2026-12-21T00:00:00.000Z',
    roundingMode: 'FLOOR',
  });
  const pHalfUp = previewMidCycleProrata({
    fullPeriodPaisa: 100_000,
    cycleStartIso,
    cycleEndIso,
    changeAtIso: '2026-12-21T00:00:00.000Z',
    roundingMode: 'HALF_UP',
  });
  assert.equal(pFloor.remainingDays, 10);
  assert.equal(pFloor.proratedChargePaisa, 33_333);
  assert.equal(pHalfUp.proratedChargePaisa, 33_333);

  // Hibernate mid-cycle -> delta = 1,000,000 - 200,000 = 800,000 -> 15/30 = 400,000 paisa credit note!
  const hib = hibernateBranchSubscription(tenantId, {
    branchId: 'br-murree',
    actorId: 'owner@test.pk',
    effectiveAtIso: midCycleIso,
    reason: 'Winter off-season',
  });
  assert.equal(hib.subscription.status, 'HIBERNATED');
  assert.equal(hib.subscription.monthlyRatePaisa, 200_000);
  assert.ok(hib.creditNote);
  assert.equal(hib.creditNote!.amountPaisa, 400_000);

  // Resume preserves and restores all pre-hibernate modules including DELIVERY_AGGREGATORS
  const resumed = resumeHibernatedBranch(tenantId, {
    branchId: 'br-murree',
    actorId: 'owner@test.pk',
    resumeAtIso: '2026-12-21T00:00:00.000Z',
  });
  assert.equal(resumed.subscription.status, 'ACTIVE');
  assert.ok(resumed.restoredModules.includes('DELIVERY_AGGREGATORS'));
  assert.ok(resumed.restoredModules.includes('CORE_POS'));
  assert.ok(resumed.prorataResumeCharge && resumed.prorataResumeCharge.proratedChargePaisa > 0);
});

test('P04-6: Terminal volume waiver, branch reassignment without duplicate fee, and overdue soft degradation never locks POS checkout mid-shift', () => {
  const tenantId = `p04-term-${Date.now()}`;
  updateTenantSubscriptionPolicy(tenantId, { terminalWaiverMinActiveBranches: 2, gracePeriodDays: 7 }, 'super@rektrs.com');

  provisionBranchSubscription(tenantId, {
    branchId: 'br-a',
    branchName: 'Branch A',
    archetypeCode: 'KIOSK', // 1 included terminal
    isFranchiseOutlet: false,
    idempotencyKey: 'k-a',
    actorId: 'owner@test.pk',
  });

  // 1st terminal on Branch A -> INCLUDED_TERMINAL (Rs 0)
  const t1 = registerTerminalDevice(tenantId, {
    deviceFingerprint: 'DEV-001',
    terminalName: 'Till 1',
    deviceRole: 'POS_TILL',
    branchId: 'br-a',
    idempotencyKey: 'tk-1',
    actorId: 'owner@test.pk',
  });
  assert.equal(t1.terminal.chargeCategory, 'INCLUDED_TERMINAL');
  assert.equal(t1.terminal.monthlyFeePaisa, 0);

  // 2nd terminal on Branch A while only 1 active branch -> EXTRA_TERMINAL (Rs 1,500)
  const t2 = registerTerminalDevice(tenantId, {
    deviceFingerprint: 'DEV-002',
    terminalName: 'Till 2',
    deviceRole: 'POS_TILL',
    branchId: 'br-a',
    idempotencyKey: 'tk-2',
    actorId: 'owner@test.pk',
  });
  assert.equal(t2.terminal.chargeCategory, 'EXTRA_TERMINAL');
  assert.equal(t2.terminal.monthlyFeePaisa, 150_000);

  // Add 2nd branch -> now activeBranches = 2 >= threshold 2 -> volume waiver triggers for 3rd terminal!
  provisionBranchSubscription(tenantId, {
    branchId: 'br-b',
    branchName: 'Branch B',
    archetypeCode: 'KIOSK',
    isFranchiseOutlet: false,
    idempotencyKey: 'k-b',
    actorId: 'owner@test.pk',
  });
  const t3 = registerTerminalDevice(tenantId, {
    deviceFingerprint: 'DEV-003',
    terminalName: 'KDS Screen 1',
    deviceRole: 'KDS',
    branchId: 'br-a',
    idempotencyKey: 'tk-3',
    actorId: 'owner@test.pk',
  });
  assert.equal(t3.terminal.chargeCategory, 'WAIVED_TERMINAL');
  assert.equal(t3.terminal.feeWaived, true);
  assert.equal(t3.terminal.monthlyFeePaisa, 0);

  // Reassign t2 from Branch A -> Branch B without creating duplicate billed terminal
  const beforeCount = getTenantBranchSubscriptionState(tenantId).terminals.length;
  const reassigned = reassignTerminalDevice(tenantId, {
    deviceId: t2.terminal.id,
    targetBranchId: 'br-b',
    actorId: 'owner@test.pk',
  });
  assert.equal(reassigned.branchId, 'br-b');
  assert.equal(getTenantBranchSubscriptionState(tenantId).terminals.length, beforeCount);

  // Overdue soft degradation (12 days > 7 grace):
  setTenantOverdueDays(tenantId, 12, 'billing@zillbill.com');
  const onlineShiftPosture = evaluateOverdueBillingPosture(tenantId, { activeShiftOpen: true, isOffline: false });
  const offlineShiftPosture = evaluateOverdueBillingPosture(tenantId, { activeShiftOpen: true, isOffline: true });

  assert.equal(onlineShiftPosture.posture, 'SOFT_DEGRADED');
  assert.equal(onlineShiftPosture.canCreateNewBranch, false);
  assert.equal(onlineShiftPosture.canRegisterNewTerminal, false);
  assert.equal(onlineShiftPosture.posCheckoutAllowed, true);
  assert.equal(onlineShiftPosture.midShiftLockForbidden, true);
  assert.equal(offlineShiftPosture.posCheckoutAllowed, true);
  assert.equal(offlineShiftPosture.offlineContinuityAllowed, true);

  // Attempting to provision a new branch while overdue is blocked with 402
  assert.throws(
    () =>
      provisionBranchSubscription(tenantId, {
        branchId: 'br-c',
        branchName: 'Branch C',
        archetypeCode: 'KIOSK',
        isFranchiseOutlet: false,
        idempotencyKey: 'k-c',
        actorId: 'owner@test.pk',
      }),
    (err: Error & { statusCode?: number }) => err.statusCode === 402
  );
});

test('P04-7: SQL write-through OFF by default, atomic BEGIN->set_config->COMMIT & ROLLBACK on error, and UI obeys owner rules', async () => {
  const prev = process.env.RESTU_BRANCH_SUB_SQL_WRITE_THROUGH;
  delete process.env.RESTU_BRANCH_SUB_SQL_WRITE_THROUGH;
  assert.equal(isBranchSubSqlWriteThroughEnabled(), false);

  const tenantId = `p04-sql-${Date.now()}`;
  provisionBranchSubscription(tenantId, {
    branchId: 'br-sql-1',
    branchName: 'SQL Test Branch',
    archetypeCode: 'DINE_IN',
    isFranchiseOutlet: false,
    idempotencyKey: 'k-sql-1',
    actorId: 'owner@test.pk',
  });
  const state = getTenantBranchSubscriptionState(tenantId);

  // Skipped when flag OFF
  const skipped = await persistBranchSubscriptionsToSql(
    { query: async () => ({ rows: [] }) },
    tenantId,
    state
  );
  assert.equal(skipped.skipped, true);

  // Enabled -> BEGIN -> set_config -> INSERTs -> COMMIT
  process.env.RESTU_BRANCH_SUB_SQL_WRITE_THROUGH = 'true';
  const queries: string[] = [];
  const committed = await persistBranchSubscriptionsToSql(
    {
      query: async (sql: string) => {
        queries.push(sql.trim().split('\n')[0]);
        return { rows: [] };
      },
    },
    tenantId,
    state
  );
  assert.equal(committed.ok, true);
  assert.equal(queries[0], 'BEGIN');
  assert.ok(queries[1].includes("set_config('app.current_tenant_id'"));
  assert.equal(queries[queries.length - 1], 'COMMIT');

  // Error triggers ROLLBACK
  const failQueries: string[] = [];
  const rolledBack = await persistBranchSubscriptionsToSql(
    {
      query: async (sql: string) => {
        failQueries.push(sql.trim().split('\n')[0]);
        if (sql.includes('INSERT INTO resource_subscription')) throw new Error('MOCK_SQL_ERR');
        return { rows: [] };
      },
    },
    tenantId,
    state
  );
  assert.equal(rolledBack.ok, false);
  assert.equal(failQueries[failQueries.length - 1], 'ROLLBACK');

  if (prev === undefined) delete process.env.RESTU_BRANCH_SUB_SQL_WRITE_THROUGH;
  else process.env.RESTU_BRANCH_SUB_SQL_WRITE_THROUGH = prev;

  // UI Owner Rules check: Business English only, zero Rektrs/Phase/internal codes
  const uiSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/BranchTerminalSubscriptionsPanel.tsx'),
    'utf8'
  );
  assert.ok(!/\bRektrs\b/i.test(uiSrc), 'UI must not leak Rektrs');
  assert.ok(!/\bPhase\s*0?\d\b/i.test(uiSrc), 'UI must not show Phase labels');
  assert.ok(!/\b[PME]-\d{2}\b/.test(uiSrc), 'UI must not show internal codes');
});
