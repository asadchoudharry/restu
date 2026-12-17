import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Pool, PoolClient } from 'pg';
import {
  CANONICAL_BYPASS_GUC,
  CANONICAL_BYPASS_VALUE,
  CANONICAL_TENANT_GUC,
  withPlatformTransaction,
} from '../src/db/index.ts';
import {
  DEFAULT_MIGRATION_LOCK_TIMEOUT,
  DEFAULT_MIGRATION_STATEMENT_TIMEOUT,
  POST_MIGRATION_CONCURRENT_INDEXES,
  ensurePostMigrationConcurrentIndexes,
  runMigrations,
} from '../scripts/migrate.ts';
import {
  isSqlGlEnabled,
  logSqlGlError,
  persistBankAccountToSql,
  persistBankStatementLineToSql,
  persistChartOfAccountsToSql,
  persistFixedAssetToSql,
  persistGlJournalToSql,
  persistGlPostingFailureToSql,
  persistPettyCashFundToSql,
  persistPettyCashVoucherToSql,
  setSqlGlErrorLoggerForTests,
  verifySqlPostedLineImmutability,
  withTenantGlTransaction,
  type GlPgClient,
} from '../server/services/accounting-gl-sql-repo.ts';
import { createCanonicalCoa, postJournalInTransaction } from '../server/services/accounting-gl-engine.ts';

const REPO_ROOT = process.cwd();
// 019/020 are already applied on live and checksum-verified: they stay
// byte-identical. All F-01..F-08 DDL fixes live in forward migration 021.
const MIG_021 = fs.readFileSync(
  path.join(REPO_ROOT, 'migrations/021_pg_safety_f01_f08_forward_fixes.sql'),
  'utf8'
);
const REPO_TS = fs.readFileSync(
  path.join(REPO_ROOT, 'server/services/accounting-gl-sql-repo.ts'),
  'utf8'
);
const ENGINE_TS = fs.readFileSync(
  path.join(REPO_ROOT, 'server/services/accounting-gl-engine.ts'),
  'utf8'
);
const PROVISION_SQL = fs.readFileSync(
  path.join(REPO_ROOT, 'scripts/provision-rls-role.sql'),
  'utf8'
);

test('F-01: Unified canonical RLS GUC (app.current_tenant_id), bypass sentinel, and explicit WITH CHECK across forward migration 021, src/db/index.ts, and SQL repo', async () => {
  // Static checks on forward migration 021 (019/020 are applied + immutable)
  assert.equal(MIG_021.includes('app.tenant_id'), false, '021 must not reference legacy app.tenant_id');
  assert.equal(MIG_021.includes("= ''true''"), false, '021 must not use incompatible bypass sentinel true');
  assert.match(MIG_021, /current_setting\(''app\.current_tenant_id'', true\)/);
  assert.match(MIG_021, /current_setting\(''app\.bypass_tenant_rls'', true\) IN \(''platform_admin'', ''on''\)/);
  assert.match(MIG_021, /WITH CHECK \(tenant_id = current_setting\(''app\.current_tenant_id'', true\)/);
  assert.match(MIG_021, /'gl_posting_failures'/);

  // Runtime check on withPlatformTransaction()
  const platformSql: string[] = [];
  const mockPool = {
    async connect() {
      return {
        async query(sql: string) {
          platformSql.push(sql);
          return { rows: [], rowCount: 0 };
        },
        release() {},
      } as unknown as PoolClient;
    },
  } as unknown as Pool;

  await withPlatformTransaction(async () => 'ok', mockPool);
  assert.ok(platformSql.some((q) => q.includes(`set_config('${CANONICAL_TENANT_GUC}', '', true)`)));
  assert.ok(
    platformSql.some((q) => q.includes(`set_config('${CANONICAL_BYPASS_GUC}', '${CANONICAL_BYPASS_VALUE}', true)`))
  );

  // Runtime check on withTenantGlTransaction()
  const tenantSql: string[] = [];
  const mockClient: GlPgClient = {
    async query(text: string) {
      tenantSql.push(text);
      return { rows: [], rowCount: 0 };
    },
  };
  await withTenantGlTransaction('t-rls-1', async () => true, mockClient);
  assert.ok(tenantSql.some((q) => q.includes(`set_config('${CANONICAL_TENANT_GUC}', $1, true)`)));
  assert.ok(tenantSql.some((q) => q.includes(`set_config('${CANONICAL_BYPASS_GUC}', '', true)`)));
});

test('F-02 & F-07: All 8 SQL persistence functions match 019/020 columns, composite PKs (tenant_id, id), partial-index ON CONFLICT, VOIDED CHECK, and bank FK', async () => {
  const recorded: Array<{ sql: string; values?: unknown[] }> = [];
  const mockClient: GlPgClient = {
    async query(text: string, values?: unknown[]) {
      recorded.push({ sql: text.replace(/\s+/g, ' ').trim(), values });
      return { rows: [{ id: 'ok' }], rowCount: 1 };
    },
  };

  // 1. gl_journal_entries WITH idempotencyKey -> must use partial index predicate
  await persistGlJournalToSql(
    't1',
    {
      id: 'je-1',
      ref: 'REF-1',
      entryDate: '2026-12-16',
      postedAt: '2026-12-16T10:00:00Z',
      branchId: 'HQ',
      sourceModule: 'POS',
      sourceDocId: 'ord-1',
      eventType: 'SALE',
      idempotencyKey: 'idem-1',
      description: 'Sale',
      status: 'POSTED',
      createdBy: 'cashier',
      totalDebitPaisa: 1000,
      totalCreditPaisa: 1000,
      lines: [
        { id: 'l-1', accountCode: '1001', accountName: 'Cash', debitPaisa: 1000, creditPaisa: 0, branchId: 'HQ' },
        { id: 'l-2', accountCode: '4001', accountName: 'Sales', debitPaisa: 0, creditPaisa: 1000, branchId: 'HQ' },
      ],
    },
    mockClient
  );

  // 2. gl_journal_entries WITHOUT idempotencyKey -> must use composite PK (tenant_id, id)
  await persistGlJournalToSql(
    't1',
    {
      id: 'je-2',
      ref: 'REF-2',
      entryDate: '2026-12-16',
      postedAt: '2026-12-16T10:05:00Z',
      branchId: 'HQ',
      sourceModule: 'Manual',
      eventType: 'POST',
      description: 'Manual',
      status: 'POSTED',
      createdBy: 'acc',
      totalDebitPaisa: 500,
      totalCreditPaisa: 500,
      lines: [],
    },
    mockClient
  );

  // 3. petty_cash_funds
  await persistPettyCashFundToSql(
    't1',
    {
      id: 'pcf-1',
      branchId: 'HQ',
      name: 'Main Box',
      custodianStaffId: 'stf-1',
      custodianName: 'Bilal',
      glAccountCode: '1003',
      floatPaisa: 1_000_000,
      perVoucherLimitPaisa: 200_000,
      receiptRequiredAbovePaisa: 50_000,
      allowedCategories: ['KITCHEN_SUPPLIES'],
      isActive: true,
      createdAt: '2026-12-16T00:00:00Z',
    },
    mockClient
  );

  // 4. petty_cash_vouchers (VOIDED)
  await persistPettyCashVoucherToSql(
    't1',
    {
      id: 'pcv-1',
      fundId: 'pcf-1',
      voucherNumber: 'PCV-001',
      voucherDate: '2026-12-16',
      categoryCode: 'KITCHEN_SUPPLIES',
      expenseAccountCode: '6001',
      amountPaisa: 50_000,
      paidTo: 'Vendor',
      reason: 'Ice',
      takenByStaffId: 'stf-1',
      status: 'VOIDED',
      createdAt: '2026-12-16T00:00:00Z',
    },
    mockClient
  );

  // 5. gl_bank_accounts
  await persistBankAccountToSql(
    't1',
    {
      id: 'ba-1',
      branchId: 'HQ',
      bankName: 'HBL',
      accountTitle: 'Restu Main',
      iban: 'PK00HBL1234',
      glAccountCode: '1010',
      isActive: true,
      createdAt: '2026-12-16T00:00:00Z',
    },
    mockClient
  );

  // 6. gl_bank_statement_lines
  await persistBankStatementLineToSql(
    't1',
    {
      id: 'bsl-1',
      bankAccountId: 'ba-1',
      txnDate: '2026-12-16',
      description: 'Deposit',
      reference: 'DEP-1',
      amountPaisa: 250_000,
      matchedJournalEntryId: 'je-1',
      matchedAt: '2026-12-16T12:00:00Z',
      matchedBy: 'acc',
    },
    mockClient
  );

  // 7. gl_fixed_assets
  await persistFixedAssetToSql(
    't1',
    {
      id: 'fa-1',
      branchId: 'HQ',
      assetName: 'Deck Oven',
      assetAccountCode: '1501',
      purchaseDate: '2026-01-01',
      costPaisa: 50_000_000,
      salvageValuePaisa: 5_000_000,
      usefulLifeMonths: 60,
      accumulatedDeprPaisa: 750_000,
      status: 'ACTIVE',
    },
    mockClient
  );

  // 8. gl_posting_failures
  await persistGlPostingFailureToSql(
    't1',
    {
      id: 'gpf-1',
      ref: 'REF-ERR',
      sourceModule: 'POS',
      errorMessage: 'Period locked',
      payload: { orderId: 'ord-9' },
      resolved: false,
      createdAt: '2026-12-16T12:00:00Z',
    },
    mockClient
  );

  const allInsertSql = recorded.map((r) => r.sql).filter((s) => s.startsWith('INSERT INTO'));
  assert.equal(allInsertSql.length, 10, 'Expected 2 entries + 2 lines + 6 other tables = 10 INSERTs');

  // Verify partial index ON CONFLICT on entry with idempotencyKey
  assert.ok(
    allInsertSql.some((s) =>
      s.includes('INSERT INTO gl_journal_entries') &&
      s.includes('ON CONFLICT (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING')
    )
  );
  // Verify composite PK ON CONFLICT on entry without idempotencyKey
  assert.ok(
    allInsertSql.some((s) =>
      s.includes('INSERT INTO gl_journal_entries') && s.includes('ON CONFLICT (tenant_id, id) DO NOTHING')
    )
  );
  // Verify ZERO single-column ON CONFLICT (id) remain anywhere
  for (const s of allInsertSql) {
    assert.equal(s.includes('ON CONFLICT (id)'), false, `Forbidden single-column ON CONFLICT (id) in: ${s}`);
  }
  // Verify corrected column names
  assert.ok(allInsertSql.some((s) => s.includes('INSERT INTO petty_cash_funds') && s.includes('float_paisa') && s.includes('custodian_name')));
  assert.ok(allInsertSql.some((s) => s.includes('INSERT INTO petty_cash_vouchers') && s.includes('replenishment_id') && s.includes('journal_entry_id')));
  assert.ok(allInsertSql.some((s) => s.includes('INSERT INTO gl_bank_accounts') && s.includes('account_title') && s.includes('iban')));
  assert.ok(allInsertSql.some((s) => s.includes('INSERT INTO gl_bank_statement_lines') && s.includes('txn_date') && s.includes('matched_journal_entry_id')));
  assert.ok(allInsertSql.some((s) => s.includes('INSERT INTO gl_fixed_assets') && s.includes('asset_name') && s.includes('purchase_date') && s.includes('accumulated_depr_paisa')));

  // Verify forward migration 021 DDL hardening (F-02, F-07)
  assert.match(MIG_021, /'PENDING', 'APPROVED', 'REPLENISHED', 'REJECTED', 'VOIDED'/);
  assert.match(MIG_021, /CREATE INDEX IF NOT EXISTS idx_gl_lines_entry ON gl_journal_lines \(tenant_id, entry_id\)/);
  assert.match(MIG_021, /FOREIGN KEY \(tenant_id, bank_account_id\)\s+REFERENCES gl_bank_accounts \(tenant_id, id\) ON DELETE RESTRICT/);
  assert.match(MIG_021, /ALTER TABLE IF EXISTS gl_journal_lines/);
  assert.match(MIG_021, /idx_gl_journal_lines_party_due[\s\S]*WHERE party_id IS NOT NULL/);
  assert.match(MIG_021, /ADD CONSTRAINT gl_posting_failures_pkey PRIMARY KEY \(tenant_id, id\)/);
  assert.match(MIG_021, /ADD COLUMN IF NOT EXISTS reversed_by_id/);
});

test('F-03: Non-blocking GIN index handled by migrate.ts CONCURRENTLY phase, not rebuilt in 021, CONCURRENTLY phase, with explicit lock_timeout and statement_timeout', async () => {
  // 021 must NOT rebuild the GIN index non-concurrently (019 already created
  // it on live; migrate.ts ensures it CONCURRENTLY where missing)
  assert.equal(
    /CREATE\s+INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?idx_tenant_module_states_gin/i.test(
      MIG_021.replace(/--[^\n]*/g, '')
    ),
    false,
    '021 executable SQL must not run blocking GIN index build inside transaction'
  );
  assert.ok(
    POST_MIGRATION_CONCURRENT_INDEXES.some(
      (s) => s.indexName === 'idx_tenant_module_states_gin' && s.ddl.includes('CREATE INDEX CONCURRENTLY')
    )
  );

  // Mock pool test of runMigrations: verifies lock_timeout, statement_timeout, and post-COMMIT CONCURRENTLY build
  const queries: string[] = [];
  let inTx = false;
  let concurrentRanOutsideTx = false;

  const mockPool = {
    async connect() {
      return {
        async query(sql: string) {
          const clean = sql.replace(/\s+/g, ' ').trim();
          queries.push(clean);
          if (clean === 'BEGIN') inTx = true;
          if (clean === 'COMMIT' || clean === 'ROLLBACK') inTx = false;
          if (clean.includes('CREATE INDEX CONCURRENTLY')) {
            concurrentRanOutsideTx = !inTx;
          }
          if (clean.startsWith('SELECT version, filename, checksum_sha256 FROM schema_migrations')) {
            // Pretend 001..018 already applied? Easier: test with a temp 1-file dir or return empty
            return { rows: [], rowCount: 0 };
          }
          if (clean.includes('information_schema.tables')) {
            return { rows: [{ '?column?': 1 }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {},
      } as unknown as PoolClient;
    },
  } as unknown as Pool;

  // Test runMigrations on a temporary directory with a single dummy migration
  const tmpDir = fs.mkdtempSync(path.join('/tmp', 'restu-mig-test-'));
  try {
    fs.writeFileSync(path.join(tmpDir, '001_dummy.sql'), 'SELECT 1;');
    const summary = await runMigrations({ migrationsDir: tmpDir, pool: mockPool });
    assert.deepEqual(summary.appliedNow, ['001_dummy.sql']);
    assert.deepEqual(summary.concurrentIndexesEnsured, ['idx_tenant_module_states_gin']);
    assert.ok(queries.includes(`SET LOCAL lock_timeout = '${DEFAULT_MIGRATION_LOCK_TIMEOUT}'`));
    assert.ok(queries.includes(`SET LOCAL statement_timeout = '${DEFAULT_MIGRATION_STATEMENT_TIMEOUT}'`));
    assert.equal(concurrentRanOutsideTx, true, 'CREATE INDEX CONCURRENTLY MUST execute outside BEGIN...COMMIT');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Also test ensurePostMigrationConcurrentIndexes skips cleanly when table does not exist
  const skipped = await ensurePostMigrationConcurrentIndexes({
    async query() {
      return { rows: [] };
    },
  });
  assert.deepEqual(skipped, []);
});

test('F-04: Chart of Accounts SQL seeding runs idempotently and before gl_journal_lines FK inserts', async () => {
  const executed: string[] = [];
  const mockClient: GlPgClient = {
    async query(text: string) {
      executed.push(text.replace(/\s+/g, ' ').trim());
      return { rows: [{ id: 'row' }], rowCount: 1 };
    },
  };

  const coa = createCanonicalCoa().slice(0, 3);
  const seeded = await persistChartOfAccountsToSql('t-coa', coa, mockClient);
  assert.equal(seeded, true);
  assert.equal(
    executed.filter((q) => q.includes('INSERT INTO chart_of_accounts') && q.includes('ON CONFLICT (tenant_id, code) DO NOTHING')).length,
    3
  );

  executed.length = 0;
  await postJournalInTransaction(
    't-coa-2',
    {
      entryDate: '2026-12-16',
      ref: 'COA-FK-1',
      sourceModule: 'POS',
      description: 'FK order check',
      createdBy: 'acc',
      lines: [
        { accountCode: '1001', debitPaisa: 1000, creditPaisa: 0 },
        { accountCode: '4001', debitPaisa: 0, creditPaisa: 1000 },
      ],
    },
    mockClient
  );
  const firstCoaIdx = executed.findIndex((q) => q.includes('INSERT INTO chart_of_accounts'));
  const firstLineIdx = executed.findIndex((q) => q.includes('INSERT INTO gl_journal_lines'));
  assert.ok(firstCoaIdx >= 0 && firstLineIdx > firstCoaIdx, 'chart_of_accounts MUST be seeded before gl_journal_lines');
});

test('F-05: Hardened prevent_posted_gl_mutation(), BEFORE TRUNCATE, and gl_journal_lines immutability triggers', async () => {
  assert.match(MIG_021, /IF TG_OP = 'TRUNCATE' THEN/);
  assert.match(MIG_021, /CREATE TRIGGER trg_gl_entries_no_truncate[\s\S]*BEFORE TRUNCATE ON gl_journal_entries/);
  assert.match(MIG_021, /CREATE OR REPLACE FUNCTION prevent_posted_gl_line_mutation\(\)/);
  assert.match(MIG_021, /CREATE TRIGGER trg_gl_lines_immutable[\s\S]*BEFORE UPDATE OR DELETE ON gl_journal_lines/);
  assert.match(MIG_021, /CREATE TRIGGER trg_gl_lines_no_truncate[\s\S]*BEFORE TRUNCATE ON gl_journal_lines/);
  // Verify tightened POSTED -> REVERSED field lock
  assert.match(MIG_021, /AND NEW\.entry_date = OLD\.entry_date/);
  assert.match(MIG_021, /AND NEW\.description = OLD\.description/);
  assert.match(MIG_021, /AND NEW\.ref = OLD\.ref/);

  // Runtime mock-client test for verifySqlPostedLineImmutability
  const sqls: string[] = [];
  const res = await verifySqlPostedLineImmutability(
    {
      async query(text: string) {
        sqls.push(text);
        if (text.includes('UPDATE gl_journal_lines')) {
          throw new Error('GL journal line l1 belongs to POSTED entry je1 and is immutable');
        }
        return { rows: [], rowCount: 0 };
      },
    },
    't-imm',
    'l1'
  );
  assert.equal(res.immutableEnforced, true);
  assert.ok(sqls.some((q) => q.includes(`set_config('app.current_tenant_id'`)));
  assert.ok(sqls.some((q) => q.includes(`set_config('app.bypass_tenant_rls', '', true)`)));
});

test('F-06 & F-08: Explicit opt-in gate (no unsafe DATABASE_URL auto-activation), shared pool, structured error logging, and provision-rls-role TRUNCATE revoke', () => {
  const prevDb = process.env['DATABASE_URL'];
  const prevFlag = process.env['ACCOUNTING_SQL_ENABLED'];
  const prevMode = process.env['ACCOUNTING_STORAGE_MODE'];

  try {
    process.env['DATABASE_URL'] = 'postgres://user:pass@localhost:5432/restu';
    delete process.env['ACCOUNTING_SQL_ENABLED'];
    delete process.env['ACCOUNTING_STORAGE_MODE'];
    assert.equal(isSqlGlEnabled(), false, 'Must NOT auto-activate solely on DATABASE_URL');

    process.env['ACCOUNTING_SQL_ENABLED'] = 'true';
    assert.equal(isSqlGlEnabled(), true, 'Must activate when ACCOUNTING_SQL_ENABLED=true');

    delete process.env['ACCOUNTING_SQL_ENABLED'];
    process.env['ACCOUNTING_STORAGE_MODE'] = 'sql';
    assert.equal(isSqlGlEnabled(), true, 'Must activate when ACCOUNTING_STORAGE_MODE=sql');
  } finally {
    if (prevDb === undefined) delete process.env['DATABASE_URL'];
    else process.env['DATABASE_URL'] = prevDb;
    if (prevFlag === undefined) delete process.env['ACCOUNTING_SQL_ENABLED'];
    else process.env['ACCOUNTING_SQL_ENABLED'] = prevFlag;
    if (prevMode === undefined) delete process.env['ACCOUNTING_STORAGE_MODE'];
    else process.env['ACCOUNTING_STORAGE_MODE'] = prevMode;
  }

  // Shared pool check & zero silent catches
  assert.match(REPO_TS, /createPool/);
  assert.equal(REPO_TS.includes('new pgMod.Pool'), false, 'Must reuse shared pool from src/db/index.ts');
  assert.equal(ENGINE_TS.includes('.catch(() => {})'), false, 'Zero silent .catch(() => {}) allowed in accounting-gl-engine.ts');

  // Structured error logging check
  const logged: Array<{ operation: string; tenantId: string; error: string }> = [];
  setSqlGlErrorLoggerForTests((entry) => logged.push(entry));
  try {
    logSqlGlError('persistGlJournalToSql', 't-err', new Error('simulated PG error'));
    assert.equal(logged.length, 1);
    assert.equal(logged[0].operation, 'persistGlJournalToSql');
    assert.equal(logged[0].tenantId, 't-err');
    assert.match(logged[0].error, /simulated PG error/);
  } finally {
    setSqlGlErrorLoggerForTests(null);
  }

  // F-08 provision-rls-role.sql checks
  assert.match(PROVISION_SQL, /NOBYPASSRLS/);
  assert.match(PROVISION_SQL, /NOSUPERUSER/);
  assert.match(PROVISION_SQL, /REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public/);
  assert.match(PROVISION_SQL, /GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public/);
});
