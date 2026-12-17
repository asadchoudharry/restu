/**
 * Stage 3 Wave 2 (GL-4) — Normalized PostgreSQL Repository for Accounting GL Engine
 * Hardened with Offline Safety Audit Fixes F-01 through F-08:
 *  - F-01: Canonical `app.current_tenant_id` GUC + explicit `app.bypass_tenant_rls = ''` reset
 *  - F-02: 100% column, composite-PK (`tenant_id, id`), partial-index `ON CONFLICT`, and CHECK parity with Migrations 019 & 020
 *  - F-04: Idempotent `chart_of_accounts` SQL seeding (`persistChartOfAccountsToSql`) before `gl_journal_lines` FK inserts
 *  - F-06: Explicit opt-in gate (`ACCOUNTING_SQL_ENABLED=true` or `ACCOUNTING_STORAGE_MODE=sql`), shared `src/db/index.ts` pool (SSL/Unix socket/timeouts), and structured error logging
 */

import {
  CANONICAL_BYPASS_GUC,
  CANONICAL_TENANT_GUC,
  createPool,
  isSqlConfigured,
} from '../../src/db/index.ts';
import type {
  BankAccountRecord,
  BankStatementLine,
  ChartOfAccount,
  FixedAssetRecord,
  GlJournalEntry,
  GlPostingFailureRecord,
  PettyCashFund,
  PettyCashVoucher,
} from './accounting-gl-engine.ts';

export interface GlPgQueryResult {
  rows: Record<string, unknown>[];
  rowCount?: number | null;
}

export interface GlPgClient {
  query: (text: string, values?: unknown[]) => Promise<GlPgQueryResult>;
  release?: () => void;
}

export interface GlPgPool {
  connect: () => Promise<GlPgClient>;
}

export type SqlGlErrorLogger = (entry: {
  ts: string;
  level: 'WARN';
  event: 'accounting_gl_sql_error';
  operation: string;
  tenantId: string;
  error: string;
}) => void;

let customErrorLogger: SqlGlErrorLogger | null = null;

export function setSqlGlErrorLoggerForTests(logger: SqlGlErrorLogger | null): void {
  customErrorLogger = logger;
}

/**
 * Structured error logger for fire-and-forget SQL persistence paths (F-06).
 * Never silently swallows PostgreSQL errors.
 */
export function logSqlGlError(operation: string, tenantId: string, err: unknown): void {
  const payload = {
    ts: new Date().toISOString(),
    level: 'WARN' as const,
    event: 'accounting_gl_sql_error' as const,
    operation,
    tenantId,
    error: err instanceof Error ? err.message : String(err),
  };
  if (customErrorLogger) {
    customErrorLogger(payload);
    return;
  }
  console.warn(JSON.stringify(payload));
}

/**
 * Returns true ONLY when PostgreSQL is configured AND normalized SQL GL persistence
 * is explicitly enabled via `ACCOUNTING_SQL_ENABLED=true` or `ACCOUNTING_STORAGE_MODE=sql` (F-06).
 * Prevents unsafe auto-activation merely because `DATABASE_URL` is present.
 */
export function isSqlGlEnabled(): boolean {
  if (!isSqlConfigured()) return false;
  const flag = (process.env['ACCOUNTING_SQL_ENABLED'] || '').trim().toLowerCase();
  const mode = (process.env['ACCOUNTING_STORAGE_MODE'] || '').trim().toLowerCase();
  return flag === 'true' || flag === '1' || mode === 'sql';
}

async function getSqlGlPool(): Promise<GlPgPool | null> {
  if (!isSqlGlEnabled()) return null;
  // Reuse shared pool from src/db/index.ts (inherits SSL, Unix socket SQL_HOST, timeouts, idle-error handling) (F-06)
  return createPool() as unknown as GlPgPool;
}

/**
 * Executes `fn` inside a tenant-scoped PostgreSQL transaction with canonical RLS context:
 *   - `SELECT set_config('app.current_tenant_id', $1, true)`
 *   - `SELECT set_config('app.bypass_tenant_rls', '', true)`
 * If `externalClient` is passed, participates in the caller's active transaction
 * without opening or committing a nested transaction (same-transaction atomicity).
 */
export async function withTenantGlTransaction<T>(
  tenantId: string,
  fn: (client: GlPgClient) => Promise<T>,
  externalClient?: GlPgClient
): Promise<T | null> {
  const cleanTenantId = (tenantId || '').trim();
  if (!cleanTenantId) {
    throw new Error('withTenantGlTransaction requires a non-empty tenantId.');
  }
  if (externalClient) {
    await externalClient.query(`SELECT set_config('${CANONICAL_TENANT_GUC}', $1, true)`, [cleanTenantId]);
    await externalClient.query(`SELECT set_config('${CANONICAL_BYPASS_GUC}', '', true)`);
    return fn(externalClient);
  }
  const pool = await getSqlGlPool();
  if (!pool) return null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('${CANONICAL_TENANT_GUC}', $1, true)`, [cleanTenantId]);
    await client.query(`SELECT set_config('${CANONICAL_BYPASS_GUC}', '', true)`);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback error if connection dropped
    }
    throw err;
  } finally {
    client.release?.();
  }
}

/**
 * Idempotently seeds or upserts Chart of Accounts rows in PostgreSQL (F-04).
 * Must run before `gl_journal_lines` inserts so composite FK
 * `(tenant_id, account_code) REFERENCES chart_of_accounts (tenant_id, code)` succeeds.
 */
export async function persistChartOfAccountsToSql(
  tenantId: string,
  accounts: ChartOfAccount[],
  externalClient?: GlPgClient
): Promise<boolean> {
  if (!accounts || accounts.length === 0) return false;
  const res = await withTenantGlTransaction(
    tenantId,
    async (client) => {
      for (const acct of accounts) {
        await client.query(
          `INSERT INTO chart_of_accounts (
            tenant_id, code, name, account_type, normal_balance,
            parent_code, is_system, is_postable, is_active
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          ON CONFLICT (tenant_id, code) DO NOTHING`,
          [
            tenantId,
            acct.code,
            acct.name,
            acct.accountType,
            acct.normalBalance,
            acct.parentCode || null,
            Boolean(acct.isSystem),
            acct.isPostable ?? true,
            acct.isActive ?? true,
          ]
        );
      }
      return true;
    },
    externalClient
  );
  return Boolean(res);
}

export async function persistGlJournalToSql(
  tenantId: string,
  entry: GlJournalEntry,
  externalClient?: GlPgClient,
  coaAccounts?: ChartOfAccount[]
): Promise<{ persisted: boolean; entryId: string }> {
  const res = await withTenantGlTransaction(
    tenantId,
    async (client) => {
      // F-04: Ensure referenced Chart of Accounts rows exist before inserting gl_journal_lines
      if (coaAccounts && coaAccounts.length > 0) {
        const usedCodes = new Set(entry.lines.map((l) => l.accountCode));
        const needed = coaAccounts.filter((a) => usedCodes.has(a.code));
        for (const acct of needed) {
          await client.query(
            `INSERT INTO chart_of_accounts (
              tenant_id, code, name, account_type, normal_balance,
              parent_code, is_system, is_postable, is_active
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            ON CONFLICT (tenant_id, code) DO NOTHING`,
            [
              tenantId,
              acct.code,
              acct.name,
              acct.accountType,
              acct.normalBalance,
              acct.parentCode || null,
              Boolean(acct.isSystem),
              acct.isPostable ?? true,
              acct.isActive ?? true,
            ]
          );
        }
      }

      // F-02: Match Migration 019 partial unique index predicate when idempotency_key is non-null,
      // and composite PRIMARY KEY (tenant_id, id) when idempotency_key is null.
      const hasIdempotencyKey = Boolean(entry.idempotencyKey && entry.idempotencyKey.trim());
      const conflictClause = hasIdempotencyKey
        ? `ON CONFLICT (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING`
        : `ON CONFLICT (tenant_id, id) DO NOTHING`;

      const insertEntry = await client.query(
        `INSERT INTO gl_journal_entries (
          id, tenant_id, branch_id, entry_date, posted_at, ref, source_module,
          source_doc_id, event_type, idempotency_key, description, status,
          reversal_of_id, reversed_by_id, created_by, approved_by, attachment_url,
          total_debit_paisa, total_credit_paisa
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7,
          $8, $9, $10, $11, $12,
          $13, $14, $15, $16, $17,
          $18, $19
        )
        ${conflictClause}
        RETURNING id`,
        [
          entry.id,
          tenantId,
          entry.branchId,
          entry.entryDate,
          entry.postedAt,
          entry.ref,
          entry.sourceModule,
          entry.sourceDocId || null,
          entry.eventType || 'POST',
          hasIdempotencyKey ? entry.idempotencyKey!.trim() : null,
          entry.description,
          entry.status,
          entry.reversalOfId || null,
          entry.reversedById || null,
          entry.createdBy,
          entry.approvedBy || null,
          entry.attachmentUrl || null,
          entry.totalDebitPaisa,
          entry.totalCreditPaisa,
        ]
      );

      if (!insertEntry.rows || insertEntry.rows.length > 0) {
        for (let idx = 0; idx < entry.lines.length; idx++) {
          const line = entry.lines[idx];
          await client.query(
            `INSERT INTO gl_journal_lines (
              id, tenant_id, entry_id, account_code, debit_paisa, credit_paisa,
              branch_id, cost_centre, party_type, party_id, channel, memo,
              invoice_id, due_date
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
            ON CONFLICT (tenant_id, id) DO NOTHING`,
            [
              line.id || `${entry.id}-L${idx + 1}`,
              tenantId,
              entry.id,
              line.accountCode,
              line.debitPaisa,
              line.creditPaisa,
              line.branchId || entry.branchId,
              line.costCentre || null,
              line.partyType || null,
              line.partyId || null,
              line.channel || null,
              line.memo || null,
              line.invoiceId || null,
              line.dueDate || null,
            ]
          );
        }
      }
      return { persisted: true, entryId: entry.id };
    },
    externalClient
  );
  return res || { persisted: false, entryId: entry.id };
}

export async function persistPettyCashFundToSql(
  tenantId: string,
  fund: PettyCashFund,
  externalClient?: GlPgClient
): Promise<boolean> {
  const res = await withTenantGlTransaction(
    tenantId,
    async (client) => {
      await client.query(
        `INSERT INTO petty_cash_funds (
          id, tenant_id, branch_id, name, custodian_staff_id, custodian_name,
          gl_account_code, float_paisa, per_voucher_limit_paisa,
          receipt_required_above_paisa, allowed_categories_json, is_active, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13)
        ON CONFLICT (tenant_id, id) DO UPDATE SET
          name = EXCLUDED.name,
          custodian_staff_id = EXCLUDED.custodian_staff_id,
          custodian_name = EXCLUDED.custodian_name,
          float_paisa = EXCLUDED.float_paisa,
          per_voucher_limit_paisa = EXCLUDED.per_voucher_limit_paisa,
          receipt_required_above_paisa = EXCLUDED.receipt_required_above_paisa,
          allowed_categories_json = EXCLUDED.allowed_categories_json,
          is_active = EXCLUDED.is_active`,
        [
          fund.id,
          tenantId,
          fund.branchId,
          fund.name,
          fund.custodianStaffId,
          fund.custodianName || fund.custodianStaffId,
          fund.glAccountCode,
          fund.floatPaisa,
          fund.perVoucherLimitPaisa,
          fund.receiptRequiredAbovePaisa,
          JSON.stringify(fund.allowedCategories || []),
          fund.isActive,
          fund.createdAt,
        ]
      );
      return true;
    },
    externalClient
  );
  return Boolean(res);
}

export async function persistPettyCashVoucherToSql(
  tenantId: string,
  voucher: PettyCashVoucher,
  externalClient?: GlPgClient
): Promise<boolean> {
  const res = await withTenantGlTransaction(
    tenantId,
    async (client) => {
      await client.query(
        `INSERT INTO petty_cash_vouchers (
          id, tenant_id, fund_id, voucher_number, voucher_date, category_code,
          expense_account_code, amount_paisa, paid_to, reason, taken_by_staff_id,
          approved_by_staff_id, receipt_url, status, journal_entry_id,
          replenishment_id, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
        ON CONFLICT (tenant_id, id) DO UPDATE SET
          approved_by_staff_id = EXCLUDED.approved_by_staff_id,
          status = EXCLUDED.status,
          journal_entry_id = EXCLUDED.journal_entry_id,
          replenishment_id = EXCLUDED.replenishment_id`,
        [
          voucher.id,
          tenantId,
          voucher.fundId,
          voucher.voucherNumber,
          voucher.voucherDate,
          voucher.categoryCode,
          voucher.expenseAccountCode,
          voucher.amountPaisa,
          voucher.paidTo,
          voucher.reason,
          voucher.takenByStaffId,
          voucher.approvedByStaffId || null,
          voucher.receiptUrl || null,
          voucher.status,
          voucher.journalEntryId || null,
          voucher.replenishmentId || null,
          voucher.createdAt,
        ]
      );
      return true;
    },
    externalClient
  );
  return Boolean(res);
}

export async function persistBankAccountToSql(
  tenantId: string,
  acct: BankAccountRecord,
  externalClient?: GlPgClient
): Promise<boolean> {
  const res = await withTenantGlTransaction(
    tenantId,
    async (client) => {
      await client.query(
        `INSERT INTO gl_bank_accounts (
          id, tenant_id, branch_id, bank_name, account_title, iban,
          gl_account_code, is_active, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        ON CONFLICT (tenant_id, id) DO UPDATE SET
          bank_name = EXCLUDED.bank_name,
          account_title = EXCLUDED.account_title,
          iban = EXCLUDED.iban,
          is_active = EXCLUDED.is_active`,
        [
          acct.id,
          tenantId,
          acct.branchId,
          acct.bankName,
          acct.accountTitle,
          acct.iban || null,
          acct.glAccountCode,
          acct.isActive,
          acct.createdAt,
        ]
      );
      return true;
    },
    externalClient
  );
  return Boolean(res);
}

export async function persistBankStatementLineToSql(
  tenantId: string,
  line: BankStatementLine,
  externalClient?: GlPgClient
): Promise<boolean> {
  const res = await withTenantGlTransaction(
    tenantId,
    async (client) => {
      await client.query(
        `INSERT INTO gl_bank_statement_lines (
          id, tenant_id, bank_account_id, txn_date, description, reference,
          amount_paisa, matched_journal_entry_id, matched_at, matched_by
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        ON CONFLICT (tenant_id, id) DO UPDATE SET
          matched_journal_entry_id = EXCLUDED.matched_journal_entry_id,
          matched_at = EXCLUDED.matched_at,
          matched_by = EXCLUDED.matched_by`,
        [
          line.id,
          tenantId,
          line.bankAccountId,
          line.txnDate,
          line.description,
          line.reference || null,
          line.amountPaisa,
          line.matchedJournalEntryId || null,
          line.matchedAt || null,
          line.matchedBy || null,
        ]
      );
      return true;
    },
    externalClient
  );
  return Boolean(res);
}

export async function persistFixedAssetToSql(
  tenantId: string,
  asset: FixedAssetRecord,
  externalClient?: GlPgClient
): Promise<boolean> {
  const res = await withTenantGlTransaction(
    tenantId,
    async (client) => {
      await client.query(
        `INSERT INTO gl_fixed_assets (
          id, tenant_id, branch_id, asset_name, asset_account_code,
          purchase_date, cost_paisa, salvage_value_paisa, useful_life_months,
          accumulated_depr_paisa, status, disposed_at, disposal_proceeds_paisa
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
        ON CONFLICT (tenant_id, id) DO UPDATE SET
          accumulated_depr_paisa = EXCLUDED.accumulated_depr_paisa,
          status = EXCLUDED.status,
          disposed_at = EXCLUDED.disposed_at,
          disposal_proceeds_paisa = EXCLUDED.disposal_proceeds_paisa`,
        [
          asset.id,
          tenantId,
          asset.branchId,
          asset.assetName,
          asset.assetAccountCode,
          asset.purchaseDate,
          asset.costPaisa,
          asset.salvageValuePaisa,
          asset.usefulLifeMonths,
          asset.accumulatedDeprPaisa,
          asset.status,
          asset.disposedAt || null,
          asset.disposalProceedsPaisa ?? null,
        ]
      );
      return true;
    },
    externalClient
  );
  return Boolean(res);
}

export async function persistGlPostingFailureToSql(
  tenantId: string,
  failure: GlPostingFailureRecord,
  externalClient?: GlPgClient
): Promise<boolean> {
  const res = await withTenantGlTransaction(
    tenantId,
    async (client) => {
      await client.query(
        `INSERT INTO gl_posting_failures (
          id, tenant_id, ref, source_module, source_doc_id, error_message,
          payload_json, resolved, resolved_by, resolution_note, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11)
        ON CONFLICT (tenant_id, id) DO UPDATE SET
          resolved = EXCLUDED.resolved,
          resolved_by = EXCLUDED.resolved_by,
          resolution_note = EXCLUDED.resolution_note`,
        [
          failure.id,
          tenantId,
          failure.ref,
          failure.sourceModule,
          failure.sourceDocId || null,
          failure.errorMessage,
          JSON.stringify(failure.payload || {}),
          failure.resolved,
          failure.resolvedBy || null,
          failure.resolutionNote || null,
          failure.createdAt,
        ]
      );
      return true;
    },
    externalClient
  );
  return Boolean(res);
}

/**
 * Verifies that PostgreSQL enforces Migration 019's `trg_gl_lines_immutable`
 * trigger by attempting a forbidden UPDATE on a posted journal line under
 * canonical tenant RLS (`app.current_tenant_id`).
 */
export async function verifySqlPostedLineImmutability(
  client: GlPgClient,
  tenantId: string,
  lineId: string
): Promise<{ immutableEnforced: boolean; dbError?: string }> {
  await client.query(`SELECT set_config('${CANONICAL_TENANT_GUC}', $1, true)`, [tenantId]);
  await client.query(`SELECT set_config('${CANONICAL_BYPASS_GUC}', '', true)`);
  try {
    await client.query(
      `UPDATE gl_journal_lines SET debit_paisa = debit_paisa + 1 WHERE tenant_id = $1 AND id = $2`,
      [tenantId, lineId]
    );
    return { immutableEnforced: false };
  } catch (err) {
    return { immutableEnforced: true, dbError: err instanceof Error ? err.message : String(err) };
  }
}
