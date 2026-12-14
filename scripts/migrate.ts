import crypto from 'crypto';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Pool } from 'pg';
import { buildPoolConfig, isSqlConfigured } from '../src/db/index.ts';

const MIGRATION_ADVISORY_LOCK_KEY = 84729104;

export interface MigrationFileDescriptor {
  version: string;
  filename: string;
  fullPath: string;
  sql: string;
  checksumSha256: string;
}

export interface MigrationRunSummary {
  dryRun: boolean;
  totalFiles: number;
  alreadyApplied: number;
  appliedNow: string[];
  pendingInDryRun: string[];
}

/**
 * Discovers SQL migration files in strict ascending numeric prefix order
 * and computes SHA-256 checksums for tamper detection.
 */
export function discoverMigrations(migrationsDir: string): MigrationFileDescriptor[] {
  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Migrations directory not found: ${migrationsDir}`);
  }
  const entries = fs
    .readdirSync(migrationsDir)
    .filter((f) => /^\d{3}_.+\.sql$/i.test(f))
    .sort((a, b) => a.localeCompare(b, 'en'));

  const seenVersions = new Set<string>();
  return entries.map((filename) => {
    const version = filename.slice(0, 3);
    if (seenVersions.has(version)) {
      throw new Error(`Duplicate migration version prefix "${version}" found (${filename}).`);
    }
    seenVersions.add(version);
    const fullPath = path.join(migrationsDir, filename);
    const rawSql = fs.readFileSync(fullPath, 'utf8');
    const checksumSha256 = crypto.createHash('sha256').update(rawSql, 'utf8').digest('hex');
    return {
      version,
      filename,
      fullPath,
      sql: rawSql,
      checksumSha256,
    };
  });
}

/**
 * Strips redundant outer BEGIN; / COMMIT; wrappers from legacy migration files
 * so the runner can wrap DDL + schema_migrations insertion in ONE atomic transaction.
 */
export function normalizeMigrationSqlForTransaction(rawSql: string): string {
  return rawSql
    .replace(/^\s*(?:--[^\n]*\n|\s)*BEGIN\s*;\s*/i, '')
    .replace(/\s*COMMIT\s*;\s*(?:--[^\n]*\n|\s)*$/i, '\n');
}

export async function runMigrations(options: {
  migrationsDir?: string;
  dryRun?: boolean;
  pool?: Pool;
}): Promise<MigrationRunSummary> {
  const migrationsDir = options.migrationsDir || path.resolve(process.cwd(), 'migrations');
  const dryRun = Boolean(options.dryRun);
  const files = discoverMigrations(migrationsDir);

  if (!options.pool && !isSqlConfigured()) {
    throw new Error('DATABASE_URL (or SQL_HOST + SQL_DB_NAME) must be configured to run migrations.');
  }

  // Optional pre-migration backup hook for production deployments
  const backupHookScript = (process.env['PRE_MIGRATION_BACKUP_SCRIPT'] || '').trim();
  if (!dryRun && backupHookScript) {
    const resolvedBackupScript = path.resolve(backupHookScript);
    if (!fs.existsSync(resolvedBackupScript)) {
      throw new Error(`PRE_MIGRATION_BACKUP_SCRIPT does not exist: ${resolvedBackupScript}`);
    }
    console.log(`[migrate] Executing pre-migration backup script: ${resolvedBackupScript}`);
    execFileSync(resolvedBackupScript, [], { stdio: 'inherit' });
  }

  const ownPool = !options.pool;
  const pool = options.pool || new Pool(buildPoolConfig());
  const client = await pool.connect();

  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_ADVISORY_LOCK_KEY]);

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        filename TEXT NOT NULL,
        checksum_sha256 TEXT NOT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    const appliedRes = await client.query<{
      version: string;
      filename: string;
      checksum_sha256: string;
    }>('SELECT version, filename, checksum_sha256 FROM schema_migrations ORDER BY version ASC');

    const appliedByVersion = new Map(appliedRes.rows.map((r) => [r.version, r]));

    // Verify immutability / checksums of all previously applied migrations
    for (const file of files) {
      const existing = appliedByVersion.get(file.version);
      if (existing && existing.checksum_sha256 !== file.checksumSha256) {
        throw new Error(
          `Migration checksum mismatch for ${file.filename}: database has ${existing.checksum_sha256}, disk has ${file.checksumSha256}. Historical migrations must never be modified.`
        );
      }
    }

    const pending = files.filter((f) => !appliedByVersion.has(f.version));
    const appliedNow: string[] = [];
    const pendingInDryRun: string[] = [];

    for (const file of pending) {
      if (dryRun) {
        console.log(`[migrate:dry-run] PENDING ${file.filename} (sha256=${file.checksumSha256.slice(0, 12)})`);
        pendingInDryRun.push(file.filename);
        continue;
      }

      const startedAt = Date.now();
      const txSql = normalizeMigrationSqlForTransaction(file.sql);
      try {
        await client.query('BEGIN');
        await client.query(txSql);
        const durationMs = Date.now() - startedAt;
        await client.query(
          `INSERT INTO schema_migrations (version, filename, checksum_sha256, duration_ms)
           VALUES ($1, $2, $3, $4)`,
          [file.version, file.filename, file.checksumSha256, durationMs]
        );
        await client.query('COMMIT');
        console.log(`[migrate] APPLIED ${file.filename} (${durationMs}ms)`);
        appliedNow.push(file.filename);
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw new Error(
          `Migration ${file.filename} failed and was rolled back: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }

    return {
      dryRun,
      totalFiles: files.length,
      alreadyApplied: appliedByVersion.size,
      appliedNow,
      pendingInDryRun,
    };
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_ADVISORY_LOCK_KEY]).catch(() => {});
    client.release();
    if (ownPool) {
      await pool.end();
    }
  }
}

const isMainModule =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  const dryRun = process.argv.includes('--dry-run');
  runMigrations({ dryRun })
    .then((summary) => {
      console.log(
        JSON.stringify({
          event: 'migrations_complete',
          ...summary,
        })
      );
      process.exit(0);
    })
    .catch((err) => {
      console.error(
        JSON.stringify({
          event: 'migrations_failed',
          error: err instanceof Error ? err.message : String(err),
        })
      );
      process.exit(1);
    });
}
