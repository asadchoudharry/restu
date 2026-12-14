import test from 'node:test';
import assert from 'node:assert/strict';
import { Pool } from 'pg';
import { withPlatformTransaction, withTenantTransaction } from '../../src/db/index.ts';

/**
 * Live Two-Tenant PostgreSQL Row-Level Security & Immutability Integration Test Suite.
 *
 * Executed via `npm run test:pg` against a REAL PostgreSQL 16 database using the
 * least-privilege non-superuser NOBYPASSRLS runtime role (`RESTU_APP_DATABASE_URL`).
 *
 * Intentionally fails loudly (never skips or mocks) if RESTU_APP_DATABASE_URL is missing.
 */
const APP_DB_URL = (process.env['RESTU_APP_DATABASE_URL'] || process.env['DATABASE_URL'] || '').trim();
if (!APP_DB_URL) {
  throw new Error(
    'RESTU_APP_DATABASE_URL (or DATABASE_URL) is required to run live PostgreSQL RLS integration tests.'
  );
}

const pool = new Pool({
  connectionString: APP_DB_URL,
  max: 4,
  ssl: process.env['SQL_SSL'] === 'true' ? { rejectUnauthorized: false } : false,
});

const TENANT_A = `rls_tenant_a_${Date.now()}`;
const TENANT_B = `rls_tenant_b_${Date.now()}`;

test.after(async () => {
  await withPlatformTransaction(async (client) => {
    await client.query(`DELETE FROM tenants WHERE id IN ($1, $2)`, [TENANT_A, TENANT_B]);
  }, pool).catch(() => {});
  await pool.end();
});

test('PostgreSQL runtime role is non-superuser with NOBYPASSRLS', async () => {
  const res = await pool.query<{ rolname: string; rolsuper: boolean; rolbypassrls: boolean }>(
    `SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`
  );
  assert.equal(res.rows.length, 1);
  assert.equal(res.rows[0].rolsuper, false, `Role ${res.rows[0].rolname} MUST NOT be superuser`);
  assert.equal(res.rows[0].rolbypassrls, false, `Role ${res.rows[0].rolname} MUST have NOBYPASSRLS`);
});

test('Seed two tenants and prove strict cross-tenant read/write RLS isolation and pooled connection safety', async () => {
  // 1. Create two isolated tenants via platform transaction
  await withPlatformTransaction(async (client) => {
    await client.query(
      `INSERT INTO tenants (id, slug, name, branch_name)
       VALUES ($1, $1, 'Tenant Alpha Grill', 'Alpha Branch'),
              ($2, $2, 'Tenant Beta Bistro', 'Beta Branch')`,
      [TENANT_A, TENANT_B]
    );
  }, pool);

  // 2. Insert tenant-owned orders, 64-bit BIGINT amounts, and balanced journals under each tenant's transaction
  await withTenantTransaction(
    TENANT_A,
    async (client) => {
      await client.query(
        `INSERT INTO orders_ledger (id, tenant_id, order_number, channel, status, subtotal_paisa, total_paisa)
         VALUES ($1, $2, 'ORD-A-1', 'DINE_IN', 'PAID', 5000000000, 5250000000)`,
        [`ord_a_${Date.now()}`, TENANT_A]
      );
      await client.query(
        `INSERT INTO journal_entries (id, tenant_id, reference, source_module, description, lines_json, total_debit_paisa, total_credit_paisa)
         VALUES ($1, $2, 'JE-A-1', 'POS', 'Alpha sale', '[]'::jsonb, 5250000000, 5250000000)`,
        [`je_a_${Date.now()}`, TENANT_A]
      );
    },
    pool
  );

  await withTenantTransaction(
    TENANT_B,
    async (client) => {
      await client.query(
        `INSERT INTO orders_ledger (id, tenant_id, order_number, channel, status, subtotal_paisa, total_paisa)
         VALUES ($1, $2, 'ORD-B-1', 'TAKEAWAY', 'PAID', 150000, 174000)`,
        [`ord_b_${Date.now()}`, TENANT_B]
      );
    },
    pool
  );

  // 3. Tenant A query sees ONLY Tenant A rows (including 64-bit BIGINT > INT32_MAX)
  const alphaOrders = await withTenantTransaction(
    TENANT_A,
    async (client) => {
      const r = await client.query<{ tenant_id: string; total_paisa: string }>(
        `SELECT tenant_id, total_paisa FROM orders_ledger`
      );
      return r.rows;
    },
    pool
  );
  assert.equal(alphaOrders.length, 1);
  assert.equal(alphaOrders[0].tenant_id, TENANT_A);
  assert.equal(alphaOrders[0].total_paisa, '5250000000');

  // 4. Tenant B query sees ONLY Tenant B rows (0 rows from Tenant A)
  const betaOrders = await withTenantTransaction(
    TENANT_B,
    async (client) => {
      const r = await client.query<{ tenant_id: string }>(`SELECT tenant_id FROM orders_ledger`);
      return r.rows;
    },
    pool
  );
  assert.equal(betaOrders.length, 1);
  assert.equal(betaOrders[0].tenant_id, TENANT_B);

  // 5. Cross-tenant INSERT from Tenant A targeting Tenant B MUST be rejected by RLS WITH CHECK
  await assert.rejects(
    () =>
      withTenantTransaction(
        TENANT_A,
        async (client) => {
          await client.query(
            `INSERT INTO orders_ledger (id, tenant_id, order_number, channel, status, subtotal_paisa, total_paisa)
             VALUES ($1, $2, 'ORD-SPOOF', 'DINE_IN', 'PAID', 100, 100)`,
            [`ord_spoof_${Date.now()}`, TENANT_B]
          );
        },
        pool
      ),
    (err: unknown) => (err as { code?: string })?.code === '42501'
  );

  // 6. Pooled connection reused WITHOUT tenant context MUST fail closed (0 rows returned)
  const unscoped = await pool.query(`SELECT id FROM orders_ledger`);
  assert.equal(unscoped.rows.length, 0, 'Unscoped pooled query must see 0 rows under FORCED RLS');

  // 7. Posted journal immutability trigger & double-entry balance CHECK constraint
  await assert.rejects(
    () =>
      withTenantTransaction(
        TENANT_A,
        async (client) => {
          await client.query(
            `INSERT INTO journal_entries (id, tenant_id, reference, source_module, description, lines_json, total_debit_paisa, total_credit_paisa)
             VALUES ($1, $2, 'JE-BAD', 'POS', 'Unbalanced', '[]'::jsonb, 1000, 900)`,
            [`je_bad_${Date.now()}`, TENANT_A]
          );
        },
        pool
      ),
    /chk_journal_entries_balanced/i
  );

  await assert.rejects(
    () =>
      withTenantTransaction(
        TENANT_A,
        async (client) => {
          await client.query(`DELETE FROM journal_entries WHERE tenant_id = $1`, [TENANT_A]);
        },
        pool
      ),
    /immutable/i
  );
});
