import { and, desc, eq, sql } from 'drizzle-orm';
import { sqlDb } from './index.ts';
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
  pinLockoutCounters,
  sendqonOutbox,
  tenantDeviceSessions,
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
  DeviceSessionSummary,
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

function safeTimestamp(value?: string): Date {
  if (!value) return new Date();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

/**
 * Live readiness probe for /api/ready — runs SELECT 1 against Cloud SQL PostgreSQL.
 */
export async function checkDatabaseHealth(): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const startedAt = Date.now();
  try {
    await withTransientSqlRetry(() => sqlDb.execute(sql`SELECT 1`));
    return { ok: true, latencyMs: Date.now() - startedAt };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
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
  try {
    const existing = await withTransientSqlRetry(() =>
      sqlDb.select({ id: tenants.id }).from(tenants).limit(1)
    );
    if (existing.length > 0) {
      // Ensure dedicated Sandbox / Training tenant exists alongside production branches
      const sandboxExists = await withTransientSqlRetry(() =>
        sqlDb.select({ id: tenants.id }).from(tenants).where(eq(tenants.id, 'rektrs-sandbox')).limit(1)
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

    for (const t of defaults) {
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
  try {
    const rows = await withTransientSqlRetry(() =>
      sqlDb.select().from(tenants).orderBy(tenants.createdAt)
    );
    return rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      branchName: r.branchName,
      currency: r.currency as CurrencyCode,
      packageTier: r.packageTier as TenantSummary['packageTier'],
      status: r.status as 'ACTIVE' | 'SUSPENDED',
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
  try {
    const rows = await withTransientSqlRetry(() =>
      sqlDb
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

export function getCachedSnapshotVersion(tenantId: string): number {
  return tenantSnapshotVersions.get(tenantId) || 1;
}

export function setCachedSnapshotVersion(tenantId: string, version: number): void {
  tenantSnapshotVersions.set(tenantId, version);
}

async function persistTenantSnapshotOnce(tenantId: string, state: RektrsDatabase): Promise<number> {
  const activePaid = state.modules.filter((m) => m.active && m.pricePkr > 0);
  const grossMrr = activePaid.reduce((s, m) => s + m.pricePkr, 0);
  const netMrr = activePaid.length > 0 ? Math.max(0, grossMrr - Math.min(2000, activePaid[0].pricePkr)) : 0;

  return withTransientSqlRetry(() =>
    sqlDb.transaction(async (tx) => {
      const [upserted] = await tx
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

      await tx
        .update(tenants)
        .set({
          branchName: state.branchName,
          currency: state.currency,
          monthlyMrrPkr: netMrr,
        })
        .where(eq(tenants.id, tenantId));

      await syncNormalizedLedgerTables(tx, tenantId, state);
      const nextVersion = upserted?.version ?? (tenantSnapshotVersions.get(tenantId) || 1) + 1;
      tenantSnapshotVersions.set(tenantId, nextVersion);
      return nextVersion;
    })
  );
}

export async function saveTenantSnapshotToSql(tenantId: string, state: RektrsDatabase): Promise<number> {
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
        requestedBy: a.requestedBy ?? null,
        approvedBy: a.approvedBy ?? null,
        reasonCode: a.reasonCode ?? null,
        amountPaisa: typeof a.amountPaisa === 'number' ? Math.round(a.amountPaisa) : null,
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
  try {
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

    const inserted = await withTransientSqlRetry(() =>
      sqlDb.transaction(async (tx) => {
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
      status: inserted.status as 'ACTIVE' | 'SUSPENDED',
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

export async function setTenantStatusInSql(tenantId: string, status: 'ACTIVE' | 'SUSPENDED'): Promise<void> {
  try {
    await withTransientSqlRetry(() =>
      sqlDb.update(tenants).set({ status }).where(eq(tenants.id, tenantId))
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
  try {
    await withTransientSqlRetry(() =>
      sqlDb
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
  try {
    const rows = await withTransientSqlRetry(() =>
      sqlDb.select().from(appUsers).where(eq(appUsers.uid, uid)).limit(1)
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
  try {
    const rows = await withTransientSqlRetry(() =>
      sqlDb.select({ uid: appUsers.uid }).from(appUsers).where(eq(appUsers.tenantId, tenantId))
    );
    return rows.length;
  } catch {
    return 1; // Fail-closed: never auto-claim on DB read errors
  }
}

export async function listSendqonOutboxFromSql(tenantId: string): Promise<SendqonMessage[]> {
  try {
    const rows = await withTransientSqlRetry(() =>
      sqlDb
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
  try {
    await withTransientSqlRetry(() =>
      sqlDb.insert(sendqonOutbox).values({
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
  return {
    id,
    ...msg,
    createdAt: now.toISOString(),
  };
}

// Durable Idempotency Keys (Cloud SQL backed)
export async function getIdempotencyRecordFromSql(
  tenantId: string,
  key: string
): Promise<{ statusCode: number; responseJson: unknown } | null> {
  const rowId = `${tenantId}:${key}`;
  try {
    const rows = await withTransientSqlRetry(() =>
      sqlDb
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
  try {
    await withTransientSqlRetry(() =>
      sqlDb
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
  try {
    const rows = await withTransientSqlRetry(() =>
      sqlDb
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
  try {
    await withTransientSqlRetry(() =>
      sqlDb.insert(webhookEvents).values({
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
  return {
    id,
    provider: params.provider,
    externalEventId: params.externalEventId,
    signatureVerified: params.signatureVerified,
    status: params.status,
    errorMessage: params.errorMessage ?? null,
    receivedAt: now.toISOString(),
  };
}

export async function listWebhookEventsFromSql(tenantId: string): Promise<WebhookEventSummary[]> {
  try {
    const rows = await withTransientSqlRetry(() =>
      sqlDb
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
  try {
    const rows = await withTransientSqlRetry(() =>
      sqlDb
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
  await withTransientSqlRetry(() =>
    sqlDb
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
  const rowId = `${params.tenantId}:${params.meta.platform}:${params.meta.aggregatorOrderId}`;
  const now = new Date();
  try {
    await withTransientSqlRetry(() =>
      sqlDb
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
  const rowId = `${tenantId}:${mapping.platform}:${mapping.externalSku}`;
  try {
    await withTransientSqlRetry(() =>
      sqlDb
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
  try {
    await withTransientSqlRetry(() =>
      sqlDb.transaction(async (tx) => {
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
  const rowId = `${params.tenantId}:${params.platform}`;
  try {
    await withTransientSqlRetry(() =>
      sqlDb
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

/* ── Phase 1: Active Device Sessions & Per-Staff / Per-IP PIN Lockout Store ── */

const deviceSessionMemoryCache = new Map<string, DeviceSessionSummary>();
const revokedDeviceSessionIds = new Set<string>();
const pinLockoutMemoryCache = new Map<string, { tenantId: string; failedAttempts: number; lockedUntil: number | null }>();

export async function createDeviceSessionInSql(params: {
  id: string;
  tenantId: string;
  branchId?: string;
  deviceId: string;
  deviceLabel: string;
  surface: string;
  staffId: string;
  staffName: string;
  role: string;
  ip: string;
  geoCity?: string;
}): Promise<DeviceSessionSummary> {
  const nowIso = new Date().toISOString();
  const summary: DeviceSessionSummary = {
    id: params.id,
    tenantId: params.tenantId,
    branchId: params.branchId || 'main',
    deviceId: params.deviceId,
    deviceLabel: params.deviceLabel,
    surface: params.surface,
    staffId: params.staffId,
    staffName: params.staffName,
    role: params.role,
    ip: params.ip,
    geoCity: params.geoCity || '',
    lastSeenAt: nowIso,
    revokedAt: null,
    createdAt: nowIso,
  };
  deviceSessionMemoryCache.set(summary.id, summary);
  revokedDeviceSessionIds.delete(summary.id);

  try {
    await withTransientSqlRetry(() =>
      sqlDb
        .insert(tenantDeviceSessions)
        .values({
          id: summary.id,
          tenantId: summary.tenantId,
          branchId: summary.branchId,
          deviceId: summary.deviceId,
          deviceLabel: summary.deviceLabel,
          surface: summary.surface,
          staffId: summary.staffId,
          staffName: summary.staffName,
          role: summary.role,
          ip: summary.ip,
          geoCity: summary.geoCity,
          lastSeenAt: new Date(summary.lastSeenAt),
          revokedAt: null,
          createdAt: new Date(summary.createdAt),
        })
        .onConflictDoNothing()
    );
  } catch (error) {
    console.warn('[device-sessions] SQL persist fallback (kept in memory):', error instanceof Error ? error.message : error);
  }
  return summary;
}

export async function listDeviceSessionsFromSql(tenantId: string): Promise<DeviceSessionSummary[]> {
  try {
    const rows = await withTransientSqlRetry(() =>
      sqlDb
        .select()
        .from(tenantDeviceSessions)
        .where(eq(tenantDeviceSessions.tenantId, tenantId))
        .orderBy(desc(tenantDeviceSessions.lastSeenAt))
        .limit(100)
    );
    const mapped: DeviceSessionSummary[] = rows.map((r) => {
      const s: DeviceSessionSummary = {
        id: r.id,
        tenantId: r.tenantId,
        branchId: r.branchId,
        deviceId: r.deviceId,
        deviceLabel: r.deviceLabel,
        surface: r.surface,
        staffId: r.staffId,
        staffName: r.staffName,
        role: r.role,
        ip: r.ip,
        geoCity: r.geoCity,
        lastSeenAt: r.lastSeenAt.toISOString(),
        revokedAt: r.revokedAt ? r.revokedAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
      };
      deviceSessionMemoryCache.set(s.id, s);
      if (s.revokedAt) revokedDeviceSessionIds.add(s.id);
      return s;
    });
    // Merge any in-memory-only sessions (e.g. if SQL was temporarily unavailable)
    const seenIds = new Set(mapped.map((m) => m.id));
    for (const mem of deviceSessionMemoryCache.values()) {
      if (mem.tenantId === tenantId && !seenIds.has(mem.id)) {
        mapped.unshift(mem);
      }
    }
    return mapped.sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
  } catch {
    return Array.from(deviceSessionMemoryCache.values())
      .filter((s) => s.tenantId === tenantId)
      .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
  }
}

export async function checkDeviceSessionActiveInSql(
  tenantId: string,
  sessionId: string
): Promise<{ active: boolean; reason?: string }> {
  if (!sessionId) return { active: true };
  if (revokedDeviceSessionIds.has(sessionId)) {
    return { active: false, reason: 'This device session was remotely revoked by an Owner or Manager.' };
  }
  const mem = deviceSessionMemoryCache.get(sessionId);
  if (mem) {
    if (mem.tenantId !== tenantId) {
      return { active: false, reason: 'Device session tenant mismatch.' };
    }
    if (mem.revokedAt) {
      revokedDeviceSessionIds.add(sessionId);
      return { active: false, reason: 'This device session was revoked.' };
    }
    mem.lastSeenAt = new Date().toISOString();
    return { active: true };
  }

  try {
    const [row] = await withTransientSqlRetry(() =>
      sqlDb
        .select()
        .from(tenantDeviceSessions)
        .where(and(eq(tenantDeviceSessions.id, sessionId), eq(tenantDeviceSessions.tenantId, tenantId)))
        .limit(1)
    );
    if (!row) return { active: true };
    const summary: DeviceSessionSummary = {
      id: row.id,
      tenantId: row.tenantId,
      branchId: row.branchId,
      deviceId: row.deviceId,
      deviceLabel: row.deviceLabel,
      surface: row.surface,
      staffId: row.staffId,
      staffName: row.staffName,
      role: row.role,
      ip: row.ip,
      geoCity: row.geoCity,
      lastSeenAt: row.lastSeenAt.toISOString(),
      revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    };
    deviceSessionMemoryCache.set(summary.id, summary);
    if (summary.revokedAt) {
      revokedDeviceSessionIds.add(summary.id);
      return { active: false, reason: 'This device session was revoked.' };
    }
    return { active: true };
  } catch {
    return { active: true };
  }
}

export async function revokeDeviceSessionInSql(tenantId: string, sessionId: string): Promise<boolean> {
  const now = new Date();
  revokedDeviceSessionIds.add(sessionId);
  const mem = deviceSessionMemoryCache.get(sessionId);
  if (mem && mem.tenantId === tenantId) {
    mem.revokedAt = now.toISOString();
  }
  try {
    await withTransientSqlRetry(() =>
      sqlDb
        .update(tenantDeviceSessions)
        .set({ revokedAt: now })
        .where(and(eq(tenantDeviceSessions.id, sessionId), eq(tenantDeviceSessions.tenantId, tenantId)))
    );
  } catch (error) {
    console.warn('[device-sessions] SQL revoke fallback:', error instanceof Error ? error.message : error);
  }
  return true;
}

export async function revokeDeviceSessionsForStaffInSql(tenantId: string, staffId: string): Promise<number> {
  const now = new Date();
  let count = 0;
  for (const mem of deviceSessionMemoryCache.values()) {
    if (mem.tenantId === tenantId && mem.staffId === staffId && !mem.revokedAt) {
      mem.revokedAt = now.toISOString();
      revokedDeviceSessionIds.add(mem.id);
      count += 1;
    }
  }
  try {
    const rows = await withTransientSqlRetry(() =>
      sqlDb
        .select({ id: tenantDeviceSessions.id })
        .from(tenantDeviceSessions)
        .where(and(eq(tenantDeviceSessions.tenantId, tenantId), eq(tenantDeviceSessions.staffId, staffId)))
    );
    for (const r of rows) {
      revokedDeviceSessionIds.add(r.id);
    }
    await withTransientSqlRetry(() =>
      sqlDb
        .update(tenantDeviceSessions)
        .set({ revokedAt: now })
        .where(and(eq(tenantDeviceSessions.tenantId, tenantId), eq(tenantDeviceSessions.staffId, staffId)))
    );
    return Math.max(count, rows.length);
  } catch {
    return count;
  }
}

export async function revokeAllStaffDeviceSessionsInSql(tenantId: string, excludeSessionId?: string): Promise<number> {
  const now = new Date();
  let count = 0;
  for (const mem of deviceSessionMemoryCache.values()) {
    if (mem.tenantId === tenantId && mem.id !== excludeSessionId && !mem.revokedAt && mem.role !== 'OWNER' && mem.role !== 'PLATFORM_ADMIN') {
      mem.revokedAt = now.toISOString();
      revokedDeviceSessionIds.add(mem.id);
      count += 1;
    }
  }
  try {
    const rows = await withTransientSqlRetry(() =>
      sqlDb
        .select({ id: tenantDeviceSessions.id, role: tenantDeviceSessions.role })
        .from(tenantDeviceSessions)
        .where(eq(tenantDeviceSessions.tenantId, tenantId))
    );
    for (const r of rows) {
      if (r.id !== excludeSessionId && r.role !== 'OWNER' && r.role !== 'PLATFORM_ADMIN') {
        revokedDeviceSessionIds.add(r.id);
        await sqlDb
          .update(tenantDeviceSessions)
          .set({ revokedAt: now })
          .where(and(eq(tenantDeviceSessions.id, r.id), eq(tenantDeviceSessions.tenantId, tenantId)));
        count += 1;
      }
    }
  } catch {
    // In-memory revocation already applied
  }
  return count;
}

export async function getPinLockoutState(
  tenantId: string,
  scopeKey: string
): Promise<{ failedAttempts: number; lockedUntilMs: number | null; isLocked: boolean }> {
  const fullKey = `${tenantId}:${scopeKey}`;
  const now = Date.now();
  const mem = pinLockoutMemoryCache.get(fullKey);
  if (mem) {
    if (mem.lockedUntil && mem.lockedUntil <= now) {
      pinLockoutMemoryCache.delete(fullKey);
    } else {
      return {
        failedAttempts: mem.failedAttempts,
        lockedUntilMs: mem.lockedUntil,
        isLocked: Boolean(mem.lockedUntil && mem.lockedUntil > now),
      };
    }
  }
  try {
    const [row] = await withTransientSqlRetry(() =>
      sqlDb
        .select()
        .from(pinLockoutCounters)
        .where(and(eq(pinLockoutCounters.scopeKey, fullKey), eq(pinLockoutCounters.tenantId, tenantId)))
        .limit(1)
    );
    if (!row) return { failedAttempts: 0, lockedUntilMs: null, isLocked: false };
    const lockedMs = row.lockedUntil ? row.lockedUntil.getTime() : null;
    if (lockedMs && lockedMs <= now) {
      await clearPinLockout(tenantId, scopeKey);
      return { failedAttempts: 0, lockedUntilMs: null, isLocked: false };
    }
    pinLockoutMemoryCache.set(fullKey, { tenantId, failedAttempts: row.failedAttempts, lockedUntil: lockedMs });
    return {
      failedAttempts: row.failedAttempts,
      lockedUntilMs: lockedMs,
      isLocked: Boolean(lockedMs && lockedMs > now),
    };
  } catch {
    return { failedAttempts: 0, lockedUntilMs: null, isLocked: false };
  }
}

export async function recordFailedPinAttempt(
  tenantId: string,
  scopeKey: string,
  maxAttempts = 5,
  lockMinutes = 15
): Promise<{ failedAttempts: number; remainingAttempts: number; lockedUntilMs: number | null; isLocked: boolean }> {
  const fullKey = `${tenantId}:${scopeKey}`;
  const current = await getPinLockoutState(tenantId, scopeKey);
  const nextAttempts = current.failedAttempts + 1;
  const lockedUntilMs = nextAttempts >= maxAttempts ? Date.now() + lockMinutes * 60 * 1000 : null;

  pinLockoutMemoryCache.set(fullKey, { tenantId, failedAttempts: nextAttempts, lockedUntil: lockedUntilMs });

  try {
    await withTransientSqlRetry(() =>
      sqlDb
        .insert(pinLockoutCounters)
        .values({
          scopeKey: fullKey,
          tenantId,
          failedAttempts: nextAttempts,
          lockedUntil: lockedUntilMs ? new Date(lockedUntilMs) : null,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: pinLockoutCounters.scopeKey,
          set: {
            failedAttempts: nextAttempts,
            lockedUntil: lockedUntilMs ? new Date(lockedUntilMs) : null,
            updatedAt: new Date(),
          },
        })
    );
  } catch {
    // In-memory counter enforces lockout immediately
  }

  return {
    failedAttempts: nextAttempts,
    remainingAttempts: Math.max(0, maxAttempts - nextAttempts),
    lockedUntilMs,
    isLocked: Boolean(lockedUntilMs),
  };
}

export async function clearPinLockout(tenantId: string, scopeKey: string): Promise<void> {
  const fullKey = `${tenantId}:${scopeKey}`;
  pinLockoutMemoryCache.delete(fullKey);
  try {
    await withTransientSqlRetry(() =>
      sqlDb
        .update(pinLockoutCounters)
        .set({ failedAttempts: 0, lockedUntil: null, updatedAt: new Date() })
        .where(and(eq(pinLockoutCounters.scopeKey, fullKey), eq(pinLockoutCounters.tenantId, tenantId)))
    );
  } catch {
    // ignore
  }
}

export function resetDeviceAndLockoutCachesForTests(): void {
  deviceSessionMemoryCache.clear();
  revokedDeviceSessionIds.clear();
  pinLockoutMemoryCache.clear();
}

