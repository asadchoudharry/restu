import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig } from 'pg';
import * as schema from './schema.ts';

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

function buildPoolConfig(): PoolConfig {
  const base: PoolConfig = {
    max: Number(process.env['SQL_POOL_MAX']) || 10,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 15000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
    allowExitOnIdle: true,
  };

  const sslEnabled = (process.env['SQL_SSL'] || '').trim().toLowerCase() === 'true';
  if (sslEnabled) {
    base.ssl = {
      rejectUnauthorized: (process.env['SQL_SSL_REJECT_UNAUTHORIZED'] || 'true').toLowerCase() !== 'false',
    };
  }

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
      // Scale-to-zero Cloud SQL instances routinely close idle TCP connections;
      // pg.Pool automatically evicts the dead client and opens a fresh one on the next query.
      if (isTransientIdleDisconnect(err)) {
        return;
      }
      console.warn(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: 'WARN',
          event: 'sql_pool_idle_error',
          code: err.code || 'UNKNOWN',
          message: err.message || 'Idle SQL pool client error',
        })
      );
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const sqlDb = drizzle(pool, { schema });
