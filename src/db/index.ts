import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool, type PoolClient, type PoolConfig } from 'pg';
import * as schema from './schema.ts';
import {
  isStrictProductionMode,
  ProductionDatabaseRequiredError,
} from '../../server/services/runtime-mode.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

const TRANSIENT_IDLE_CODES = new Set([
  '57P01', // terminating connection due to administrator command (scale-to-zero / restart)
  '57P02', // terminating connection due to crash of another server process
  '57P03', // cannot connect now (recovery / startup)
  '08001',
  '08003',
  '08006',
  'ECONNRESET',
  'EPIPE',
  'ETIMEDOUT',
]);

function isTransientIdleDisconnect(err: Error & { code?: string }): boolean {
  if (err.code && TRANSIENT_IDLE_CODES.has(err.code)) return true;
  const msg = (err.message || '').toLowerCase();
  return (
    msg.includes('connection terminated unexpectedly') ||
    msg.includes('connection ended unexpectedly') ||
    msg.includes('terminating connection due to administrator command') ||
    msg.includes('econnreset')
  );
}

export function isSqlConfigured(): boolean {
  const databaseUrl = (process.env['DATABASE_URL'] || '').trim();
  if (databaseUrl.length > 0) return true;
  const host = (process.env['SQL_HOST'] || '').trim();
  const dbName = (process.env['SQL_DB_NAME'] || '').trim();
  return host.length > 0 && dbName.length > 0;
}

export function assertSqlConfiguredForProduction(): void {
  if (isStrictProductionMode() && !isSqlConfigured()) {
    throw new ProductionDatabaseRequiredError(
      '[FATAL] DATABASE_URL (or SQL_HOST + SQL_DB_NAME) must be configured in production mode.'
    );
  }
}

export function resolvePostgresSslConfig(): PoolConfig['ssl'] {
  const rawSsl = (process.env['SQL_SSL'] || '').trim().toLowerCase();
  const host = (process.env['SQL_HOST'] || '').trim();
  const dbUrl = (process.env['DATABASE_URL'] || '').trim();
  const isUnixSocket = host.startsWith('/');
  const isLocalHost =
    host === '127.0.0.1' ||
    host === 'localhost' ||
    dbUrl.includes('@127.0.0.1') ||
    dbUrl.includes('@localhost');

  // Explicit opt-out only permitted via SQL_SSL=false (e.g. private Docker bridge / Unix socket / CI)
  if (rawSsl === 'false' || rawSsl === '0' || rawSsl === 'disable') {
    return false;
  }

  // Default ON in production for non-socket connections, or whenever SQL_SSL=true
  const shouldEnableSsl =
    rawSsl === 'true' ||
    rawSsl === '1' ||
    rawSsl === 'require' ||
    (isStrictProductionMode() && !isUnixSocket && !isLocalHost);

  if (!shouldEnableSsl) {
    return false;
  }

  const rejectUnauthorized =
    (process.env['SQL_SSL_REJECT_UNAUTHORIZED'] || 'true').trim().toLowerCase() !== 'false';
  const caCert = (process.env['SQL_SSL_CA_CERT'] || '').trim();

  return {
    rejectUnauthorized,
    ...(caCert ? { ca: caCert.replace(/\\n/g, '\n') } : {}),
  };
}

export function buildPoolConfig(): PoolConfig {
  const statementTimeoutMs = Math.max(1000, Number(process.env['SQL_STATEMENT_TIMEOUT_MS']) || 15_000);
  const queryTimeoutMs = Math.max(1000, Number(process.env['SQL_QUERY_TIMEOUT_MS']) || 20_000);
  const idleTimeoutMs = Math.max(1000, Number(process.env['SQL_IDLE_TIMEOUT_MS']) || 30_000);
  const maxConnections = Math.max(2, Number(process.env['SQL_POOL_MAX']) || 20);

  const base: PoolConfig = {
    max: maxConnections,
    idleTimeoutMillis: idleTimeoutMs,
    connectionTimeoutMillis: 10_000,
    query_timeout: queryTimeoutMs,
    statement_timeout: statementTimeoutMs,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    allowExitOnIdle: true,
    ssl: resolvePostgresSslConfig(),
  };

  const databaseUrl = (process.env['DATABASE_URL'] || '').trim();
  if (databaseUrl) {
    return {
      ...base,
      connectionString: databaseUrl,
    };
  }

  const host = process.env['SQL_HOST'];
  const portRaw = process.env['SQL_PORT'];
  const isUnixSocket = Boolean(host && host.startsWith('/'));

  return {
    ...base,
    host,
    ...(portRaw && !isUnixSocket ? { port: Number(portRaw) || 5432 } : {}),
    user: process.env['SQL_USER'],
    password: process.env['SQL_PASSWORD'],
    database: process.env['SQL_DB_NAME'],
  };
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool(buildPoolConfig());

    global._postgresPool.on('error', (err: Error & { code?: string }) => {
      if (isTransientIdleDisconnect(err)) {
        return;
      }
      console.warn(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: 'WARN',
          event: 'sql_pool_idle_error',
          code: err.code || 'UNKNOWN',
        })
      );
    });
  }
  return global._postgresPool;
};

/**
 * Executes a callback inside an explicit PostgreSQL transaction with
 * transaction-local tenant RLS context (`set_config('app.current_tenant_id', $1, true)`).
 *
 * Because `is_local = true` (`SET LOCAL`), the tenant context is automatically
 * cleared when the transaction commits or rolls back—preventing tenant context
 * leakage across pooled connections.
 */
export async function withTenantTransaction<T>(
  tenantId: string,
  fn: (client: PoolClient) => Promise<T>,
  customPool?: Pool
): Promise<T> {
  const cleanTenantId = (tenantId || '').trim();
  if (!cleanTenantId) {
    throw new Error('withTenantTransaction requires a non-empty tenantId.');
  }
  const activePool = customPool || createPool();
  const client = await activePool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [cleanTenantId]);
    await client.query(`SELECT set_config('app.bypass_tenant_rls', '', true)`);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Executes a platform-admin / system transaction (e.g. tenant directory lookup)
 * using explicit transaction-local scoping.
 */
export async function withPlatformTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
  customPool?: Pool
): Promise<T> {
  const activePool = customPool || createPool();
  const client = await activePool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.bypass_tenant_rls', 'platform_admin', true)`);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function closePool(): Promise<void> {
  if (global._postgresPool) {
    const p = global._postgresPool;
    global._postgresPool = undefined;
    await p.end();
  }
}

const pool = createPool();
export const sqlDb = drizzle(pool, { schema });

export type SqlTransaction = Parameters<Parameters<typeof sqlDb.transaction>[0]>[0];

/**
 * Drizzle transaction with the transaction-local RLS tenant context set.
 * Migration 010 policies only match rows when app.current_tenant_id equals
 * the row tenant (or the platform bypass is set); without this, every
 * tenant-scoped insert violates RLS (42501) and selects see zero rows.
 */
export async function withTenantSqlTransaction<T>(
  tenantId: string,
  fn: (tx: SqlTransaction) => Promise<T>
): Promise<T> {
  const cleanTenantId = (tenantId || '').trim();
  if (!cleanTenantId) {
    throw new Error('withTenantSqlTransaction requires a non-empty tenantId.');
  }
  return sqlDb.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT set_config('app.current_tenant_id', ${cleanTenantId}, true), set_config('app.bypass_tenant_rls', '', true)`
    );
    return fn(tx);
  });
}

/** Platform-admin transaction (tenant directory / seeding across tenants). */
export async function withPlatformSqlTransaction<T>(
  fn: (tx: SqlTransaction) => Promise<T>
): Promise<T> {
  return sqlDb.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT set_config('app.current_tenant_id', '', true), set_config('app.bypass_tenant_rls', 'platform_admin', true)`
    );
    return fn(tx);
  });
}
