import { and, desc, eq, sql } from 'drizzle-orm';
import { isSqlConfigured, sqlDb } from './index.ts';
import { getLocalPosStore, markLocalPosStoreDirty } from './local-fallback-store.ts';
import { isStrictProductionMode } from '../../server/services/runtime-mode.ts';
import {
  aggregatorConnections,
  aggregatorItemMappings,
  aggregatorOrders,
  aggregatorPayoutBatches,
  aggregatorPayoutLines,
  appUsers,
  auditLogs,
  branchIntegrations,
  idempotencyKeys,
  journalEntries,
  ordersLedger,
  sendqonOutbox,
  tenants,
  tenantSnapshots,
  webhookEvents,
} from './schema.ts';
import type {
  AggregatorItemMapping,
  AggregatorOrderMeta,
  AggregatorPayoutBatch,
  AggregatorPlatform,
  BranchIntegrationConfig,
  CurrencyCode,
  SendqonMessage,
  TenantSummary,
  WebhookEventSummary,
} from '../types/rektrs.ts';
import type { EncryptedSecretEnvelope } from '../lib/crypto-vault.ts';
import type { RektrsDatabase } from '../../server/seed.ts';

type SqlExecutor = Pick<typeof sqlDb, 'insert' | 'update' | 'select'>;

const TRANSIENT_SQL_CODES = new Set([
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

function isTransientSqlError(error: unknown): boolean {
  let cur: unknown = error;
  for (let depth = 0; depth < 5 && cur; depth++) {
    if (typeof cur === 'object') {
      const rec = cur as { code?: unknown; message?: unknown; cause?: unknown };
      if (typeof rec.code === 'string' && TRANSIENT_SQL_CODES.has(rec.code)) {
        return true;
      }
      if (typeof rec.message === 'string') {
        const msg = rec.message.toLowerCase();
        if (
          msg.includes('terminating connection due to administrator command') ||
          msg.includes('connection terminated unexpectedly') ||
          msg.includes('connection ended unexpectedly') ||
          msg.includes('econnreset')
        ) {
          return true;
        }
      }
      cur = rec.cause;
    } else {
      break;
    }
  }
  return false;
}

export async function withTransientSqlRetry<T>(operation: () => Promise<T>): Promise<T> {
  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (!isTransientSqlError(error) || attempt >= maxAttempts) {
        throw error;
      }
      const backoffMs = 500 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 150);
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }
  }
  throw new Error('Unexpected retry exhaustion');
}


type SqlTx = Parameters<Parameters<typeof sqlDb.transaction>[0]>[0];

/** Run tenant-scoped SQL with transaction-local RLS context (FORCE RLS tables). */
async function tenantSql<T>(tenantId: string, fn: (tx: SqlTx) => Promise<T>): Promise<T> {
  return withTransientSqlRetry(() =>
    sqlDb.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`);
      await tx.execute(sql`SELECT set_config('app.bypass_tenant_rls', '', true)`);
      return fn(tx);
    })
  );
}

/** Run platform-directory SQL with explicit transaction-local bypass context. */
async function platformSql<T>(fn: (tx: SqlTx) => Promise<T>): Promise<T> {
  return withTransientSqlRetry(() =>
    sqlDb.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.current_tenant_id', '', true)`);
      await tx.execute(sql`SELECT set_config('app.bypass_tenant_rls', 'platform_admin', true)`);
      return fn(tx);
    })
  );
}

function safeTimestamp(value?: string): Date {
  if (!value) return new Date();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

/**
 * Live readiness probe for /api/ready — runs SELECT 1 against Cloud SQL PostgreSQL.
 */
export async function checkDatabaseHealth(): Promise<{
  ok: boolean;
  latencyMs: number;
  mode?: 'postgresql' | 'local-file-store';
  error?: string;
}> {
  if (!isSqlConfigured()) {
    if (isStrictProductionMode()) {
      return {
        ok: false,
        latencyMs: 0,
        mode: 'postgresql',
        error: 'PostgreSQL database is not configured in production mode.',
      };
    }
    return { ok: true, latencyMs: 0, mode: 'local-file-store' };
  }
  const startedAt = Date.now();
  try {
    await withTransientSqlRetry(() => sqlDb.execute(sql`SELECT 1`));
    return { ok: true, latencyMs: Date.now() - startedAt, mode: 'postgresql' };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      mode: 'postgresql',
      error: error instanceof Error ? error.message : 'Database unreachable',
    };
  }
}

export async function ensureTenantsSeeded(
  createSeedForTenant: (opts: {
    tenantId: string;
    tenantName: string;
    branchName: string;
    currency: CurrencyCode;
    packageTier: 'STARTER' | 'GROWTH' | 'SCALE' | 'ENTERPRISE';
    isSandbox?: boolean;
  }) => RektrsDatabase
): Promise<void> {
  if (!isSqlConfigured()) {
    const store = getLocalPosStore();
    const nowIso = new Date().toISOString();
    const defaults: Array<{
      id: string;
      slug: string;
      name: string;
      branchName: string;
      currency: CurrencyCode;
      packageTier: 'STARTER' | 'GROWTH' | 'SCALE' | 'ENTERPRISE';
      isSandbox: boolean;
      monthlyMrrPkr: number;
    }> = [
      {
        id: 'rektrs-flagship',
        slug: 'rektrs-flagship',
        name: 'Rektrs Flagship BBQ & Burgers',
        branchName: 'Gulberg III Flagship',
        currency: 'PKR',
        packageTier: 'SCALE',
        isSandbox: false,
        monthlyMrrPkr: 18500,
      },
      {
        id: 'karachi-chai-co',
        slug: 'karachi-chai-co',
        name: 'Karachi Chai & Paratha Co.',
        branchName: 'Clifton Block 4',
        currency: 'PKR',
        packageTier: 'GROWTH',
        isSandbox: false,
        monthlyMrrPkr: 9500,
      },
      {
        id: 'riyadh-najd-ksa',
        slug: 'riyadh-najd-ksa',
        name: 'Riyadh Najd Grill (KSA)',
        branchName: 'Olaya District Riyadh',
        currency: 'SAR',
        packageTier: 'ENTERPRISE',
        isSandbox: false,
        monthlyMrrPkr: 34000,
      },
      {
        id: 'rektrs-sandbox',
        slug: 'rektrs-sandbox',
        name: 'Rektrs Training Sandbox',
        branchName: 'Sandbox Training Branch',
        currency: 'PKR',
        packageTier: 'ENTERPRISE',
        isSandbox: true,
        monthlyMrrPkr: 0,
      },
    ];
    let mutated = false;
    const hasAny = Object.keys(store.tenants).length > 0;
    const toEnsure = hasAny ? defaults.filter((d) => d.id === 'rektrs-sandbox') : defaults;
    for (const t of toEnsure) {
      if (!store.tenants[t.id]) {
        store.tenants[t.id] = {
          id: t.id,
          slug: t.slug,
          name: t.name,
          branchName: t.branchName,
          currency: t.currency,
          packageTier: t.packageTier,
          status: 'ACTIVE',
          isSandbox: t.isSandbox,
          onboarded: true,
          monthlyMrrPkr: t.monthlyMrrPkr,
          createdAt: nowIso,
        };
        mutated = true;
      }
      if (!store.snapshots[t.id]) {
        const seedState = createSeedForTenant({
          tenantId: t.id,
          tenantName: t.name,
          branchName: t.branchName,
          currency: t.currency,
          packageTier: t.packageTier,
          isSandbox: t.isSandbox,
        });
        store.snapshots[t.id] = { version: 1, state: seedState, updatedAt: nowIso };
        tenantSnapshotVersions.set(t.id, 1);
        mutated = true;
      }
    }
    if (mutated) markLocalPosStoreDirty();
    return;
  }

  try {
    const existing = await platformSql((tx) => tx.select({ id: tenants.id }).from(tenants).limit(1)
    );
    if (existing.length > 0) {
      // Ensure dedicated Sandbox / Training tenant exists alongside production branches
      const sandboxExists = await platformSql((tx) => tx.select({ id: tenants.id }).from(tenants).where(eq(tenants.id, 'rektrs-sandbox')).limit(1)
      );
      if (sandboxExists.length === 0) {
        const sandboxState = createSeedForTenant({
          tenantId: 'rektrs-sandbox',
          tenantName: 'Rektrs Training Sandbox',
          branchName: 'Sandbox Training Branch',
          currency: 'PKR',
          packageTier: 'ENTERPRISE',
          isSandbox: true,
        });
        await withTransientSqlRetry(() =>
          sqlDb.transaction(async (tx) => {
            await tx.execute(sql`SELECT set_config('app.current_tenant_id', 'rektrs-sandbox', true)`);
            await tx.execute(sql`SELECT set_config('app.bypass_tenant_rls', '', true)`);
            await tx
              .insert(tenants)
              .values({
                id: 'rektrs-sandbox',
                slug: 'rektrs-sandbox',
                name: 'Rektrs Training Sandbox',
                branchName: 'Sandbox Training Branch',
                currency: 'PKR',
                packageTier: 'ENTERPRISE',
                status: 'ACTIVE',
                isSandbox: true,
                onboarded: true,
                monthlyMrrPkr: 0,
              })
              .onConflictDoNothing();
            await tx
              .insert(tenantSnapshots)
              .values({
                tenantId: 'rektrs-sandbox',
                version: 1,
                stateJson: sandboxState,
              })
              .onConflictDoNothing();
            await syncNormalizedLedgerTables(tx, 'rektrs-sandbox', sandboxState);
          })
        );
      }
      return;
    }

    const defaults: Array<{
      id: string;
      slug: string;
      name: string;
      branchName: string;
      currency: CurrencyCode;
      packageTier: 'STARTER' | 'GROWTH' | 'SCALE' | 'ENTERPRISE';
      isSandbox: boolean;
      monthlyMrrPkr: number;
    }> = [
      {
        id: 'rektrs-flagship',
        slug: 'rektrs-flagship',
        name: 'Rektrs Flagship BBQ & Burgers',
        branchName: 'Gulberg III Flagship',
        currency: 'PKR',
        packageTier: 'SCALE',
        isSandbox: false,
        monthlyMrrPkr: 18500,
      },
      {
        id: 'karachi-chai-co',
        slug: 'karachi-chai-co',
        name: 'Karachi Chai & Paratha Co.',
        branchName: 'Clifton Block 4',
        currency: 'PKR',
        packageTier: 'GROWTH',
        isSandbox: false,
        monthlyMrrPkr: 9500,
      },
      {
        id: 'riyadh-najd-ksa',
        slug: 'riyadh-najd-ksa',
        name: 'Riyadh Najd Grill (KSA)',
        branchName: 'Olaya District Riyadh',
        currency: 'SAR',
        packageTier: 'ENTERPRISE',
        isSandbox: false,
        monthlyMrrPkr: 34000,
      },
      {
        id: 'rektrs-sandbox',
        slug: 'rektrs-sandbox',
        name: 'Rektrs Training Sandbox',
        branchName: 'Sandbox Training Branch',
        currency: 'PKR',
        packageTier: 'ENTERPRISE',
        isSandbox: true,
        monthlyMrrPkr: 0,
      },
    ];

    // Fresh production databases must not be seeded with demo/sample
    // tenants; only the isolated training sandbox is created.
    const seedDefaults = isStrictProductionMode() ? defaults.filter((t) => t.isSandbox) : defaults;
    for (const t of seedDefaults) {
      const seedState = createSeedForTenant({
        tenantId: t.id,
        tenantName: t.name,
        branchName: t.branchName,
        currency: t.currency,
        packageTier: t.packageTier,
        isSandbox: t.isSandbox,
      });

      await withTransientSqlRetry(() =>
        sqlDb.transaction(async (tx) => {
          await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${t.id}, true)`);
          await tx.execute(sql`SELECT set_config('app.bypass_tenant_rls', '', true)`);
          await tx
            .insert(tenants)
            .values({
              id: t.id,
              slug: t.slug,
              name: t.name,
              branchName: t.branchName,
              currency: t.currency,
              packageTier: t.packageTier,
              status: 'ACTIVE',
              isSandbox: t.isSandbox,
              onboarded: true,
              monthlyMrrPkr: t.monthlyMrrPkr,
            })
            .onConflictDoNothing();

          await tx
            .insert(tenantSnapshots)
            .values({
              tenantId: t.id,
              version: 1,
              stateJson: seedState,
            })
            .onConflictDoNothing();

          await syncNormalizedLedgerTables(tx, t.id, seedState);
        })
      );
    }
  } catch (error) {
    console.error('Failed ensuring initial Cloud SQL tenants:', error);
    throw new Error('Database initialization failed. Please try again later.', { cause: error });
  }
}

export async function listTenantsFromSql(): Promise<TenantSummary[]> {
  if (!isSqlConfigured()) {
    const store = getLocalPosStore();
    return Object.values(store.tenants).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  try {
    const rows = await platformSql((tx) => tx.select().from(tenants).orderBy(tenants.createdAt)
    );
    return rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      branchName: r.branchName,
      currency: r.currency as CurrencyCode,
      packageTier: r.packageTier as TenantSummary['packageTier'],
      status: r.status as 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED',
      isSandbox: r.isSandbox,
      onboarded: r.onboarded,
      monthlyMrrPkr: r.monthlyMrrPkr,
      createdAt: r.createdAt.toISOString(),
    }));
  } catch (error) {
    console.error('Failed listing tenants:', error);
    throw new Error('Failed to load tenant directory.', { cause: error });
  }
}

export async function loadTenantSnapshotFromSql(
  tenantId: string
): Promise<{ state: RektrsDatabase; version: number } | null> {
  if (!isSqlConfigured()) {
    const entry = getLocalPosStore().snapshots[tenantId];
    return entry ? { state: entry.state, version: entry.version } : null;
  }
  try {
    const rows = await tenantSql(tenantId, (tx) => tx
        .select({ stateJson: tenantSnapshots.stateJson, version: tenantSnapshots.version })
        .from(tenantSnapshots)
        .where(eq(tenantSnapshots.tenantId, tenantId))
        .limit(1)
    );
    if (rows.length === 0) return null;
    return {
      state: rows[0].stateJson as RektrsDatabase,
      version: rows[0].version,
    };
  } catch (error) {
    console.error('Failed loading tenant snapshot:', error);
    throw new Error('Failed to load restaurant workspace from database.', { cause: error });
  }
}

// Per-tenant coalescing write queue with optimistic version tracking
const activeTenantSaves = new Map<string, Promise<number>>();
const queuedTenantSnapshots = new Map<string, RektrsDatabase>();
const tenantSnapshotVersions = new Map<string, number>();

export class SnapshotConflictError extends Error {
  public readonly code = 'STALE_SNAPSHOT_CONFLICT';
  public readonly tenantId: string;
  public readonly expectedVersion: number;
  public readonly actualVersion: number;
  constructor(tenantId: string, expectedVersion: number, actualVersion: number) {
    super(`Stale snapshot write rejected for ${tenantId}: expected v${expectedVersion}, actual v${actualVersion}`);
    this.name = 'SnapshotConflictError';
    this.tenantId = tenantId;
    this.expectedVersion = expectedVersion;
    this.actualVersion = actualVersion;
  }
}

export function applyHistoryRetentionCaps(state: RektrsDatabase): { trimmedOrders: number; trimmedStockLogs: number; trimmedAudits: number } {
  const maxOrders = Math.max(200, Number(process.env.MAX_INLINE_ORDERS || 2000));
  const maxStockLogs = Math.max(200, Number(process.env.MAX_INLINE_STOCK_LOGS || 3000));
  const maxAudits = Math.max(200, Number(process.env.MAX_INLINE_AUDIT_LOGS || 2000));
  let trimmedOrders = 0;
  let trimmedStockLogs = 0;
  let trimmedAudits = 0;
  if (Array.isArray(state.orders) && state.orders.length > maxOrders) {
    trimmedOrders = state.orders.length - maxOrders;
    state.orders = state.orders.slice(-maxOrders);
  }
  if (Array.isArray(state.stockLogs) && state.stockLogs.length > maxStockLogs) {
    trimmedStockLogs = state.stockLogs.length - maxStockLogs;
    state.stockLogs = state.stockLogs.slice(-maxStockLogs);
  }
  if (Array.isArray(state.auditLogs) && state.auditLogs.length > maxAudits) {
    trimmedAudits = state.auditLogs.length - maxAudits;
    state.auditLogs = state.auditLogs.slice(0, maxAudits);
  }
  return { trimmedOrders, trimmedStockLogs, trimmedAudits };
}

export function getCachedSnapshotVersion(tenantId: string): number {
  return tenantSnapshotVersions.get(tenantId) || 1;
}

export function setCachedSnapshotVersion(tenantId: string, version: number): void {
  tenantSnapshotVersions.set(tenantId, version);
}

async function persistTenantSnapshotOnce(tenantId: string, state: RektrsDatabase, expectedVersion?: number): Promise<number> {
  const activePaid = state.modules.filter((m) => m.active && m.pricePkr > 0);
  const grossMrr = activePaid.reduce((s, m) => s + m.pricePkr, 0);
  const netMrr = activePaid.length > 0 ? Math.max(0, grossMrr - Math.min(2000, activePaid[0].pricePkr)) : 0;

  return withTransientSqlRetry(() =>
    sqlDb.transaction(async (tx) => {
      // Ensure PostgreSQL RLS tenant context is bound inside this transaction
      await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`);
      await tx.execute(sql`SELECT set_config('app.bypass_tenant_rls', '', true)`);

      // Ensure parent tenant row exists before snapshot upsert (prevents FK 23503 on fresh VPS DBs)
      await tx
        .insert(tenants)
        .values({
          id: tenantId,
          slug: tenantId,
          name: state.branchName || tenantId,
          branchName: state.branchName || tenantId,
          currency: state.currency || 'PKR',
          monthlyMrrPkr: netMrr,
          packageTier: 'ENTERPRISE',
        })
        .onConflictDoNothing();

      let upserted: { version: number } | undefined;
      if (expectedVersion !== undefined) {
        const casRows = await tx.execute(
          sql`UPDATE tenant_snapshots
              SET version = version + 1, state_json = ${JSON.stringify(state)}::jsonb, updated_at = NOW()
              WHERE tenant_id = ${tenantId} AND version = ${expectedVersion}
              RETURNING version`
        );
        const rows = (casRows as unknown as { rows?: Array<{ version: number }> }).rows || [];
        if (rows.length === 0) {
          throw new SnapshotConflictError(tenantId, expectedVersion, tenantSnapshotVersions.get(tenantId) || -1);
        }
        upserted = { version: Number(rows[0].version) };
      } else {
        const [row] = await tx
          .insert(tenantSnapshots)
          .values({
            tenantId,
            version: 1,
            stateJson: state,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: tenantSnapshots.tenantId,
            set: {
              version: sql`${tenantSnapshots.version} + 1`,
              stateJson: state,
              updatedAt: new Date(),
            },
          })
          .returning({ version: tenantSnapshots.version });
        upserted = row;
      }

      await tx
        .update(tenants)
        .set({
          branchName: state.branchName,
          currency: state.currency,
          monthlyMrrPkr: netMrr,
        })
        .where(eq(tenants.id, tenantId));

      // DB-004: Guard normalized reporting table sync behind a SAVEPOINT, and enqueue a
      // durable outbox reconciliation record if it fails so divergence is never silent.
      try {
        await tx.execute(sql`SAVEPOINT sync_normalized_ledger`);
        await syncNormalizedLedgerTables(tx, tenantId, state);
        await tx.execute(sql`RELEASE SAVEPOINT sync_normalized_ledger`);
      } catch (normErr) {
        await tx.execute(sql`ROLLBACK TO SAVEPOINT sync_normalized_ledger`);
        const errMsg = normErr instanceof Error ? normErr.message : String(normErr);
        console.error('Normalized ledger sync failed; enqueuing reconciliation outbox item:', errMsg);
        try {
          await tx.execute(
            sql`INSERT INTO normalized_sync_outbox (tenant_id, snapshot_version, status, error_message)
                VALUES (${tenantId}, ${upserted?.version ?? 0}, 'PENDING', ${errMsg.slice(0, 500)})`
          );
        } catch {
          // Table may not exist on older schemas prior to migration 018; keep error logged
        }
      }

      const nextVersion = upserted?.version ?? (tenantSnapshotVersions.get(tenantId) || 1) + 1;
      tenantSnapshotVersions.set(tenantId, nextVersion);
      return nextVersion;
    })
  );
}

export async function saveTenantSnapshotToSql(
  tenantId: string,
  state: RektrsDatabase,
  expectedVersion?: number
): Promise<number> {
  applyHistoryRetentionCaps(state);
  if (!isSqlConfigured()) {
    const store = getLocalPosStore();
    const prevVersion = store.snapshots[tenantId]?.version || tenantSnapshotVersions.get(tenantId) || 0;
    if (expectedVersion !== undefined && prevVersion > 0 && prevVersion !== expectedVersion) {
      throw new SnapshotConflictError(tenantId, expectedVersion, prevVersion);
    }
    const nextVersion = prevVersion + 1;
    store.snapshots[tenantId] = {
      version: nextVersion,
      state,
      updatedAt: new Date().toISOString(),
    };
    const existingTenant = store.tenants[tenantId];
    if (existingTenant) {
      const activePaid = state.modules.filter((m) => m.active && m.pricePkr > 0);
      const grossMrr = activePaid.reduce((s, m) => s + m.pricePkr, 0);
      const netMrr =
        activePaid.length > 0 ? Math.max(0, grossMrr - Math.min(2000, activePaid[0].pricePkr)) : 0;
      store.tenants[tenantId] = {
        ...existingTenant,
        branchName: state.branchName,
        currency: state.currency as CurrencyCode,
        monthlyMrrPkr: existingTenant.isSandbox ? 0 : netMrr,
      };
    }
    tenantSnapshotVersions.set(tenantId, nextVersion);
    markLocalPosStoreDirty();
    return nextVersion;
  }

  if (expectedVersion !== undefined) {
    return await persistTenantSnapshotOnce(tenantId, state, expectedVersion);
  }
  queuedTenantSnapshots.set(tenantId, state);
  const inFlight = activeTenantSaves.get(tenantId);
  if (inFlight) {
    return await inFlight;
  }

  const runner = (async () => {
    let latestVersion = tenantSnapshotVersions.get(tenantId) || 1;
    try {
      while (queuedTenantSnapshots.has(tenantId)) {
        const nextState = queuedTenantSnapshots.get(tenantId)!;
        queuedTenantSnapshots.delete(tenantId);
        latestVersion = await persistTenantSnapshotOnce(tenantId, nextState);
      }
      return latestVersion;
    } catch (error) {
      console.error('Failed persisting tenant snapshot to Cloud SQL:', error);
      throw new Error('Failed to save changes to database.', { cause: error });
    } finally {
      activeTenantSaves.delete(tenantId);
    }
  })();

  activeTenantSaves.set(tenantId, runner);
  return await runner;
}

async function syncNormalizedLedgerTables(
  executor: SqlExecutor,
  tenantId: string,
  state: RektrsDatabase
): Promise<void> {
  const orderMap = new Map<string, typeof ordersLedger.$inferInsert>();
  for (const ord of state.orders.slice(0, 40)) {
    const rowId = `${tenantId}:${ord.id}`;
    if (!orderMap.has(rowId)) {
      orderMap.set(rowId, {
        id: rowId,
        tenantId,
        orderNumber: ord.orderNumber,
        channel: ord.channel,
        status: ord.status,
        subtotalPaisa: Math.round(ord.subtotalPaisa || 0),
        discountPaisa: Math.round(ord.discountPaisa || 0),
        taxPaisa: Math.round(ord.taxPaisa || 0),
        tipPaisa: Math.round(ord.tipPaisa || 0),
        totalPaisa: Math.round(ord.totalPaisa || 0),
        taxRateLabel: ord.taxRateLabel || '16%',
        fiscalInvoiceNo: ord.fiscalInvoiceNo || null,
        createdAt: safeTimestamp(ord.createdAt),
      });
    }
  }
  const orderRows = Array.from(orderMap.values());
  if (orderRows.length > 0) {
    await executor
      .insert(ordersLedger)
      .values(orderRows)
      .onConflictDoUpdate({
        target: ordersLedger.id,
        set: {
          status: sql`excluded.status`,
          discountPaisa: sql`excluded.discount_paisa`,
          taxPaisa: sql`excluded.tax_paisa`,
          tipPaisa: sql`excluded.tip_paisa`,
          totalPaisa: sql`excluded.total_paisa`,
          taxRateLabel: sql`excluded.tax_rate_label`,
          fiscalInvoiceNo: sql`excluded.fiscal_invoice_no`,
        },
      });
  }

  const journalMap = new Map<string, typeof journalEntries.$inferInsert>();
  for (const j of state.journals.slice(0, 40)) {
    const rowId = `${tenantId}:${j.id}`;
    if (!journalMap.has(rowId)) {
      const totalDebit = j.lines.reduce((s, l) => s + Math.round(l.debitPaisa || 0), 0);
      const totalCredit = j.lines.reduce((s, l) => s + Math.round(l.creditPaisa || 0), 0);
      journalMap.set(rowId, {
        id: rowId,
        tenantId,
        reference: j.ref,
        sourceModule: j.sourceModule,
        description: j.description,
        linesJson: j.lines,
        totalDebitPaisa: totalDebit,
        totalCreditPaisa: totalCredit,
        createdAt: safeTimestamp(j.createdAt),
      });
    }
  }
  const journalRows = Array.from(journalMap.values());
  if (journalRows.length > 0) {
    await executor.insert(journalEntries).values(journalRows).onConflictDoNothing();
  }

  const auditMap = new Map<string, typeof auditLogs.$inferInsert>();
  for (const a of state.auditLogs.slice(0, 40)) {
    const rowId = `${tenantId}:${a.id}`;
    if (!auditMap.has(rowId)) {
      auditMap.set(rowId, {
        id: rowId,
        tenantId,
        actorName: a.actor,
        actorRole: a.role,
        action: a.action,
        detail: a.detail,
        severity: a.severity,
        createdAt: safeTimestamp(a.timestamp),
      });
    }
  }
  const auditRows = Array.from(auditMap.values());
  if (auditRows.length > 0) {
    await executor.insert(auditLogs).values(auditRows).onConflictDoNothing();
  }
}

export async function createTenantInSql(params: {
  name: string;
  branchName: string;
  currency: CurrencyCode;
  packageTier: 'STARTER' | 'GROWTH' | 'SCALE' | 'ENTERPRISE';
  isSandbox?: boolean;
  onboarded?: boolean;
  seedState: RektrsDatabase;
}): Promise<TenantSummary> {
  const slugBase =
    params.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 28) || 'tenant';
  const id = `${slugBase}-${Date.now().toString(36).slice(-4)}`;
  const activePaid = params.seedState.modules.filter((m) => m.active && m.pricePkr > 0);
  const grossMrr = activePaid.reduce((s, m) => s + m.pricePkr, 0);
  const netMrr = activePaid.length > 0 ? Math.max(0, grossMrr - Math.min(2000, activePaid[0].pricePkr)) : 0;

  if (!isSqlConfigured()) {
    const store = getLocalPosStore();
    const nowIso = new Date().toISOString();
    const summary: TenantSummary = {
      id,
      slug: id,
      name: params.name.trim(),
      branchName: params.branchName.trim(),
      currency: params.currency,
      packageTier: params.packageTier,
      status: 'ACTIVE',
      isSandbox: Boolean(params.isSandbox),
      onboarded: params.onboarded ?? true,
      monthlyMrrPkr: params.isSandbox ? 0 : netMrr,
      createdAt: nowIso,
    };
    store.tenants[id] = summary;
    store.snapshots[id] = { version: 1, state: params.seedState, updatedAt: nowIso };
    tenantSnapshotVersions.set(id, 1);
    markLocalPosStoreDirty();
    return summary;
  }

  try {
    const inserted = await withTransientSqlRetry(() =>
      sqlDb.transaction(async (tx) => {
        await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${id}, true)`);
        await tx.execute(sql`SELECT set_config('app.bypass_tenant_rls', '', true)`);
        const [row] = await tx
          .insert(tenants)
          .values({
            id,
            slug: id,
            name: params.name.trim(),
            branchName: params.branchName.trim(),
            currency: params.currency,
            packageTier: params.packageTier,
            status: 'ACTIVE',
            isSandbox: Boolean(params.isSandbox),
            onboarded: params.onboarded ?? true,
            monthlyMrrPkr: params.isSandbox ? 0 : netMrr,
          })
          .returning();

        await tx.insert(tenantSnapshots).values({
          tenantId: id,
          version: 1,
          stateJson: params.seedState,
        });

        await syncNormalizedLedgerTables(tx, id, params.seedState);
        return row;
      })
    );

    tenantSnapshotVersions.set(inserted.id, 1);

    return {
      id: inserted.id,
      slug: inserted.slug,
      name: inserted.name,
      branchName: inserted.branchName,
      currency: inserted.currency as CurrencyCode,
      packageTier: inserted.packageTier as TenantSummary['packageTier'],
      status: inserted.status as 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED',
      isSandbox: inserted.isSandbox,
      onboarded: inserted.onboarded,
      monthlyMrrPkr: inserted.monthlyMrrPkr,
      createdAt: inserted.createdAt.toISOString(),
    };
  } catch (error) {
    console.error('Failed creating tenant:', error);
    throw new Error('Could not provision new tenant.', { cause: error });
  }
}

export async function setTenantStatusInSql(tenantId: string, status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED'): Promise<void> {
  if (!isSqlConfigured()) {
    const store = getLocalPosStore();
    const existing = store.tenants[tenantId];
    if (existing) {
      store.tenants[tenantId] = { ...existing, status };
      markLocalPosStoreDirty();
    }
    return;
  }
  try {
    await tenantSql(tenantId, (tx) => tx.update(tenants).set({ status }).where(eq(tenants.id, tenantId))
    );
  } catch (error) {
    console.error('Failed updating tenant status:', error);
    throw new Error('Could not update tenant status.', { cause: error });
  }
}

export async function upsertFirebaseUserInSql(params: {
  uid: string;
  email: string;
  name: string;
  tenantId: string;
  role: string;
}): Promise<void> {
  if (!isSqlConfigured()) {
    const store = getLocalPosStore();
    const existing = store.appUsers[params.uid];
    store.appUsers[params.uid] = {
      uid: params.uid,
      email: params.email,
      name: params.name,
      tenantId: params.tenantId,
      role: existing?.role || params.role,
    };
    markLocalPosStoreDirty();
    return;
  }
  try {
    await tenantSql(params.tenantId, (tx) => tx
        .insert(appUsers)
        .values({
          uid: params.uid,
          email: params.email,
          name: params.name,
          tenantId: params.tenantId,
          role: params.role,
        })
        .onConflictDoUpdate({
          target: appUsers.uid,
          set: {
            email: params.email,
            name: params.name,
            tenantId: params.tenantId,
          },
        })
    );
  } catch (error) {
    console.error('Failed upserting Firebase user:', error);
    throw new Error('User synchronization failed.', { cause: error });
  }
}

export async function getAppUserByUid(uid: string): Promise<{
  uid: string;
  email: string;
  name: string;
  tenantId: string;
  role: string;
} | null> {
  if (!isSqlConfigured()) {
    return getLocalPosStore().appUsers[uid] ?? null;
  }
  try {
    const rows = await platformSql((tx) => tx.select().from(appUsers).where(eq(appUsers.uid, uid)).limit(1)
    );
    if (rows.length === 0 || !rows[0].uid) return null;
    return {
      uid: rows[0].uid,
      email: rows[0].email,
      name: rows[0].name,
      tenantId: rows[0].tenantId,
      role: rows[0].role,
    };
  } catch {
    return null;
  }
}

export async function countAppUsersForTenant(tenantId: string): Promise<number> {
  if (!isSqlConfigured()) {
    return Object.values(getLocalPosStore().appUsers).filter((u) => u.tenantId === tenantId).length;
  }
  try {
    const rows = await tenantSql(tenantId, (tx) => tx.select({ uid: appUsers.uid }).from(appUsers).where(eq(appUsers.tenantId, tenantId))
    );
    return rows.length;
  } catch {
    return 1; // Fail-closed: never auto-claim on DB read errors
  }
}

export async function listSendqonOutboxFromSql(tenantId: string): Promise<SendqonMessage[]> {
  if (!isSqlConfigured()) {
    return (getLocalPosStore().sendqonOutbox[tenantId] || []).slice(0, 80);
  }
  try {
    const rows = await tenantSql(tenantId, (tx) => tx
        .select()
        .from(sendqonOutbox)
        .where(eq(sendqonOutbox.tenantId, tenantId))
        .orderBy(desc(sendqonOutbox.createdAt))
        .limit(80)
    );
    return rows.map((r) => ({
      id: r.id,
      recipientPhone: r.recipientPhone,
      recipientName: r.recipientName,
      category: r.category as SendqonMessage['category'],
      messageBody: r.messageBody,
      status: r.status as SendqonMessage['status'],
      createdAt: r.createdAt.toISOString(),
    }));
  } catch (error) {
    console.error('Failed reading Sendqon outbox:', error);
    return [];
  }
}

export async function logSendqonMessageToSql(
  tenantId: string,
  msg: Omit<SendqonMessage, 'id' | 'createdAt'>
): Promise<SendqonMessage> {
  const id = `sq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const now = new Date();
  const record: SendqonMessage = {
    id,
    ...msg,
    createdAt: now.toISOString(),
  };
  if (!isSqlConfigured()) {
    const store = getLocalPosStore();
    const list = store.sendqonOutbox[tenantId] || [];
    store.sendqonOutbox[tenantId] = [record, ...list].slice(0, 120);
    markLocalPosStoreDirty();
    return record;
  }
  try {
    await tenantSql(tenantId, (tx) => tx.insert(sendqonOutbox).values({
        id,
        tenantId,
        recipientPhone: msg.recipientPhone,
        recipientName: msg.recipientName,
        category: msg.category,
        messageBody: msg.messageBody,
        status: msg.status,
        createdAt: now,
      })
    );
  } catch (error) {
    console.error('Failed logging Sendqon message:', error);
  }
  return record;
}

// Durable Idempotency Keys (Cloud SQL backed)
export async function getIdempotencyRecordFromSql(
  tenantId: string,
  key: string
): Promise<{ statusCode: number; responseJson: unknown } | null> {
  const rowId = `${tenantId}:${key}`;
  if (!isSqlConfigured()) {
    return getLocalPosStore().idempotency[rowId] ?? null;
  }
  try {
    const rows = await tenantSql(tenantId, (tx) => tx
        .select({ statusCode: idempotencyKeys.statusCode, responseJson: idempotencyKeys.responseJson })
        .from(idempotencyKeys)
        .where(eq(idempotencyKeys.id, rowId))
        .limit(1)
    );
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

export async function saveIdempotencyRecordToSql(params: {
  tenantId: string;
  key: string;
  endpoint: string;
  statusCode: number;
  responseJson: unknown;
}): Promise<void> {
  const rowId = `${params.tenantId}:${params.key}`;
  if (!isSqlConfigured()) {
    const store = getLocalPosStore();
    if (!store.idempotency[rowId]) {
      store.idempotency[rowId] = {
        statusCode: params.statusCode,
        responseJson: params.responseJson,
      };
      markLocalPosStoreDirty();
    }
    return;
  }
  try {
    await tenantSql(params.tenantId, (tx) => tx
        .insert(idempotencyKeys)
        .values({
          id: rowId,
          tenantId: params.tenantId,
          endpoint: params.endpoint,
          statusCode: params.statusCode,
          responseJson: params.responseJson,
          createdAt: new Date(),
        })
        .onConflictDoNothing()
    );
  } catch (error) {
    console.error('Failed saving idempotency record:', error);
  }
}

// Durable Webhook Events Log
export async function hasWebhookEventInSql(
  tenantId: string,
  provider: string,
  externalEventId: string
): Promise<boolean> {
  if (!isSqlConfigured()) {
    const list = getLocalPosStore().webhookEvents[tenantId] || [];
    return list.some((e) => e.provider === provider && e.externalEventId === externalEventId);
  }
  try {
    const rows = await tenantSql(tenantId, (tx) => tx
        .select({ id: webhookEvents.id })
        .from(webhookEvents)
        .where(
          and(
            eq(webhookEvents.tenantId, tenantId),
            eq(webhookEvents.provider, provider),
            eq(webhookEvents.externalEventId, externalEventId)
          )
        )
        .limit(1)
    );
    return rows.length > 0;
  } catch {
    return false;
  }
}

export async function recordWebhookEventToSql(params: {
  tenantId: string;
  provider: string;
  externalEventId: string;
  signatureVerified: boolean;
  payloadJson: unknown;
  status: WebhookEventSummary['status'];
  errorMessage?: string;
}): Promise<WebhookEventSummary> {
  const id = `wh-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const now = new Date();
  const summary: WebhookEventSummary = {
    id,
    provider: params.provider,
    externalEventId: params.externalEventId,
    signatureVerified: params.signatureVerified,
    status: params.status,
    errorMessage: params.errorMessage ?? null,
    receivedAt: now.toISOString(),
  };
  if (!isSqlConfigured()) {
    const store = getLocalPosStore();
    const list = store.webhookEvents[params.tenantId] || [];
    store.webhookEvents[params.tenantId] = [summary, ...list].slice(0, 60);
    markLocalPosStoreDirty();
    return summary;
  }
  try {
    await tenantSql(params.tenantId, (tx) => tx.insert(webhookEvents).values({
        id,
        tenantId: params.tenantId,
        provider: params.provider,
        externalEventId: params.externalEventId,
        signatureVerified: params.signatureVerified,
        payloadJson: params.payloadJson,
        status: params.status,
        errorMessage: params.errorMessage ?? null,
        receivedAt: now,
      })
    );
  } catch (error) {
    console.error('Failed recording webhook event:', error);
  }
  return summary;
}

export async function listWebhookEventsFromSql(tenantId: string): Promise<WebhookEventSummary[]> {
  if (!isSqlConfigured()) {
    return (getLocalPosStore().webhookEvents[tenantId] || []).slice(0, 30);
  }
  try {
    const rows = await tenantSql(tenantId, (tx) => tx
        .select()
        .from(webhookEvents)
        .where(eq(webhookEvents.tenantId, tenantId))
        .orderBy(desc(webhookEvents.receivedAt))
        .limit(30)
    );
    return rows.map((r) => ({
      id: r.id,
      provider: r.provider,
      externalEventId: r.externalEventId,
      signatureVerified: r.signatureVerified,
      status: r.status as WebhookEventSummary['status'],
      errorMessage: r.errorMessage,
      receivedAt: r.receivedAt.toISOString(),
    }));
  } catch {
    return [];
  }
}

// Per-Branch Integration Adapter Credentials (AES-256-GCM encrypted in Cloud SQL)
export interface StoredBranchIntegrationRow extends BranchIntegrationConfig {
  encryptedSecretJson?: EncryptedSecretEnvelope | null;
}

export async function listBranchIntegrationsFromSql(
  tenantId: string
): Promise<StoredBranchIntegrationRow[]> {
  if (!isSqlConfigured()) {
    const map = getLocalPosStore().branchIntegrations[tenantId] || {};
    return Object.values(map).sort((a, b) => a.providerId.localeCompare(b.providerId));
  }
  try {
    const rows = await tenantSql(tenantId, (tx) => tx
        .select()
        .from(branchIntegrations)
        .where(eq(branchIntegrations.tenantId, tenantId))
        .orderBy(branchIntegrations.providerId)
    );
    return rows.map((r) => ({
      id: r.id,
      providerId: r.providerId,
      category: r.category as BranchIntegrationConfig['category'],
      endpointUrl: r.endpointUrl,
      merchantId: r.merchantId,
      enabled: r.enabled,
      status: r.status as BranchIntegrationConfig['status'],
      lastHttpStatus: r.lastHttpStatus,
      lastError: r.lastError,
      lastTestedAt: r.lastTestedAt ? r.lastTestedAt.toISOString() : null,
      encryptedSecretJson: (r.encryptedSecretJson as EncryptedSecretEnvelope | null) ?? null,
    }));
  } catch {
    return [];
  }
}

export async function upsertBranchIntegrationToSql(params: {
  tenantId: string;
  providerId: string;
  category: BranchIntegrationConfig['category'];
  endpointUrl: string;
  merchantId: string;
  encryptedSecretJson?: EncryptedSecretEnvelope | null;
  enabled: boolean;
  status: BranchIntegrationConfig['status'];
  lastHttpStatus?: number | null;
  lastError?: string | null;
  lastTestedAt?: Date | null;
}): Promise<void> {
  const id = `${params.tenantId}:${params.providerId}`;
  const now = new Date();
  if (!isSqlConfigured()) {
    const store = getLocalPosStore();
    const map = store.branchIntegrations[params.tenantId] || {};
    const existing = map[params.providerId];
    map[params.providerId] = {
      id,
      providerId: params.providerId,
      category: params.category,
      endpointUrl: params.endpointUrl,
      merchantId: params.merchantId,
      encryptedSecretJson:
        params.encryptedSecretJson !== undefined
          ? params.encryptedSecretJson
          : (existing?.encryptedSecretJson ?? null),
      enabled: params.enabled,
      status: params.status,
      lastHttpStatus: params.lastHttpStatus ?? null,
      lastError: params.lastError ?? null,
      lastTestedAt: params.lastTestedAt ? params.lastTestedAt.toISOString() : null,
    };
    store.branchIntegrations[params.tenantId] = map;
    markLocalPosStoreDirty();
    return;
  }
  await tenantSql(params.tenantId, (tx) => tx
      .insert(branchIntegrations)
      .values({
        id,
        tenantId: params.tenantId,
        providerId: params.providerId,
        category: params.category,
        endpointUrl: params.endpointUrl,
        merchantId: params.merchantId,
        encryptedSecretJson: params.encryptedSecretJson ?? null,
        enabled: params.enabled,
        status: params.status,
        lastHttpStatus: params.lastHttpStatus ?? null,
        lastError: params.lastError ?? null,
        lastTestedAt: params.lastTestedAt ?? null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: branchIntegrations.id,
        set: {
          endpointUrl: params.endpointUrl,
          merchantId: params.merchantId,
          ...(params.encryptedSecretJson !== undefined
            ? { encryptedSecretJson: params.encryptedSecretJson }
            : {}),
          enabled: params.enabled,
          status: params.status,
          lastHttpStatus: params.lastHttpStatus ?? null,
          lastError: params.lastError ?? null,
          lastTestedAt: params.lastTestedAt ?? null,
          updatedAt: now,
        },
      })
  );
}

// =============================================================================
// 3rd-Party Delivery Aggregator Hub Persistence (Cloud SQL PostgreSQL)
// =============================================================================

export async function upsertAggregatorOrderToSql(params: {
  tenantId: string;
  posOrderId: string;
  meta: AggregatorOrderMeta;
}): Promise<void> {
  if (!isSqlConfigured()) return;
  const rowId = `${params.tenantId}:${params.meta.platform}:${params.meta.aggregatorOrderId}`;
  const now = new Date();
  try {
    await tenantSql(params.tenantId, (tx) => tx
        .insert(aggregatorOrders)
        .values({
          id: rowId,
          tenantId: params.tenantId,
          platform: params.meta.platform,
          aggregatorOrderId: params.meta.aggregatorOrderId,
          shortPickupCode: params.meta.shortPickupCode,
          posOrderId: params.posOrderId,
          expeditionType: params.meta.expeditionType,
          externalRiderOnly: params.meta.externalRiderOnly,
          riderPickupTime: params.meta.riderPickupTime ?? null,
          state: params.meta.state,
          riderState: params.meta.riderState,
          settlementStatus: params.meta.settlementStatus,
          ledgerAccountCode: params.meta.ledgerAccountCode,
          aggregatorGrossPaisa: Math.round(params.meta.aggregatorGrossPaisa),
          posBaseGrossPaisa: Math.round(params.meta.posBaseGrossPaisa),
          expectedCommissionPaisa: Math.round(params.meta.expectedCommissionPaisa),
          compensationClaimPaisa: Math.round(params.meta.compensationClaimPaisa),
          prepMinutes: Math.round(params.meta.prepMinutes),
          cookingStartedAt: params.meta.cookingStartedAt ?? null,
          preparedAt: params.meta.preparedAt ?? null,
          pickedUpAt: params.meta.pickedUpAt ?? null,
          cancelledAt: params.meta.cancelledAt ?? null,
          cancelReason: params.meta.cancelReason ?? null,
          callbackUrlsJson: params.meta.callbackUrls,
          callbackLogJson: params.meta.callbackLog,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: aggregatorOrders.id,
          set: {
            state: params.meta.state,
            riderState: params.meta.riderState,
            settlementStatus: params.meta.settlementStatus,
            compensationClaimPaisa: Math.round(params.meta.compensationClaimPaisa),
            prepMinutes: Math.round(params.meta.prepMinutes),
            cookingStartedAt: params.meta.cookingStartedAt ?? null,
            preparedAt: params.meta.preparedAt ?? null,
            pickedUpAt: params.meta.pickedUpAt ?? null,
            cancelledAt: params.meta.cancelledAt ?? null,
            cancelReason: params.meta.cancelReason ?? null,
            callbackLogJson: params.meta.callbackLog,
            updatedAt: now,
          },
        })
    );
  } catch (error) {
    console.error('Failed upserting aggregator order to Cloud SQL:', error);
  }
}

export async function upsertAggregatorItemMappingToSql(
  tenantId: string,
  mapping: AggregatorItemMapping
): Promise<void> {
  if (!isSqlConfigured()) return;
  const rowId = `${tenantId}:${mapping.platform}:${mapping.externalSku}`;
  try {
    await tenantSql(tenantId, (tx) => tx
        .insert(aggregatorItemMappings)
        .values({
          id: rowId,
          tenantId,
          platform: mapping.platform,
          externalSku: mapping.externalSku,
          externalName: mapping.externalName,
          internalItemId: mapping.internalItemId,
          aggregatorGrossPricePaisa: Math.round(mapping.aggregatorGrossPricePaisa),
          posBasePricePaisa: Math.round(mapping.posBasePricePaisa),
          isAvailable: mapping.isAvailable,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: aggregatorItemMappings.id,
          set: {
            externalName: mapping.externalName,
            internalItemId: mapping.internalItemId,
            aggregatorGrossPricePaisa: Math.round(mapping.aggregatorGrossPricePaisa),
            posBasePricePaisa: Math.round(mapping.posBasePricePaisa),
            isAvailable: mapping.isAvailable,
            updatedAt: new Date(),
          },
        })
    );
  } catch (error) {
    console.error('Failed upserting aggregator item mapping:', error);
  }
}

export async function saveAggregatorPayoutBatchToSql(
  tenantId: string,
  batch: AggregatorPayoutBatch
): Promise<void> {
  if (!isSqlConfigured()) return;
  try {
    await withTransientSqlRetry(() =>
      sqlDb.transaction(async (tx) => {
        await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`);
        await tx.execute(sql`SELECT set_config('app.bypass_tenant_rls', '', true)`);
        await tx
          .insert(aggregatorPayoutBatches)
          .values({
            id: batch.id,
            tenantId,
            platform: batch.platform,
            statementReference: batch.statementReference,
            periodStart: batch.periodStart ?? null,
            periodEnd: batch.periodEnd ?? null,
            grossSalesPaisa: Math.round(batch.grossSalesPaisa),
            commissionPaisa: Math.round(batch.commissionPaisa),
            promoDiscountPaisa: Math.round(batch.promoDiscountPaisa),
            whtPaisa: Math.round(batch.whtPaisa),
            netBankPayoutPaisa: Math.round(batch.netBankPayoutPaisa),
            discrepancyCount: batch.discrepancyCount,
            discrepancyTotalPaisa: Math.round(batch.discrepancyTotalPaisa),
            status: batch.status,
            journalEntryId: batch.journalEntryId ?? null,
            uploadedBy: batch.uploadedBy ?? null,
            createdAt: safeTimestamp(batch.createdAt),
          })
          .onConflictDoNothing();

        if (batch.lines.length > 0) {
          await tx
            .insert(aggregatorPayoutLines)
            .values(
              batch.lines.map((line) => ({
                id: `${batch.id}:${line.id}`,
                tenantId,
                batchId: batch.id,
                aggregatorOrderId: line.aggregatorOrderId,
                posOrderId: line.posOrderId ?? null,
                csvGrossPaisa: Math.round(line.csvGrossPaisa),
                posGrossPaisa: Math.round(line.posGrossPaisa),
                commissionPaisa: Math.round(line.commissionPaisa),
                expectedCommissionPaisa: Math.round(line.expectedCommissionPaisa),
                promoDiscountPaisa: Math.round(line.promoDiscountPaisa),
                whtPaisa: Math.round(line.whtPaisa),
                netPayoutPaisa: Math.round(line.netPayoutPaisa),
                compensationClaimPaisa: Math.round(line.compensationClaimPaisa),
                discrepancyCode: line.discrepancyCode,
                discrepancyPaisa: Math.round(line.discrepancyPaisa),
                discrepancyNote: line.discrepancyNote,
              }))
            )
            .onConflictDoNothing();
        }
      })
    );
  } catch (error) {
    console.error('Failed saving aggregator payout batch:', error);
  }
}

export async function upsertAggregatorConnectionToSql(params: {
  tenantId: string;
  platform: AggregatorPlatform;
  vendorCode: string;
  commissionBps: number;
  whtBps: number;
  storePaused: boolean;
  defaultPrepMinutes: number;
}): Promise<void> {
  if (!isSqlConfigured()) return;
  const rowId = `${params.tenantId}:${params.platform}`;
  try {
    await tenantSql(params.tenantId, (tx) => tx
        .insert(aggregatorConnections)
        .values({
          id: rowId,
          tenantId: params.tenantId,
          platform: params.platform,
          vendorCode: params.vendorCode,
          commissionBps: params.commissionBps,
          whtBps: params.whtBps,
          storePaused: params.storePaused,
          defaultPrepMinutes: params.defaultPrepMinutes,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: aggregatorConnections.id,
          set: {
            vendorCode: params.vendorCode,
            commissionBps: params.commissionBps,
            whtBps: params.whtBps,
            storePaused: params.storePaused,
            defaultPrepMinutes: params.defaultPrepMinutes,
            updatedAt: new Date(),
          },
        })
    );
  } catch (error) {
    console.error('Failed upserting aggregator connection:', error);
  }
}
