import { desc, eq } from 'drizzle-orm';
import { sqlDb } from './index.ts';
import {
  appUsers,
  auditLogs,
  journalEntries,
  ordersLedger,
  sendqonOutbox,
  tenants,
  tenantSnapshots,
} from './schema.ts';
import type {
  CurrencyCode,
  SendqonMessage,
  TenantSummary,
} from '../types/rektrs.ts';
import type { RektrsDatabase } from '../../server/seed.ts';

export async function ensureTenantsSeeded(
  createSeedForTenant: (opts: {
    tenantId: string;
    tenantName: string;
    branchName: string;
    currency: CurrencyCode;
    packageTier: 'STARTER' | 'GROWTH' | 'SCALE' | 'ENTERPRISE';
  }) => RektrsDatabase
): Promise<void> {
  try {
    const existing = await sqlDb.select({ id: tenants.id }).from(tenants).limit(1);
    if (existing.length > 0) return;

    const defaults: Array<{
      id: string;
      slug: string;
      name: string;
      branchName: string;
      currency: CurrencyCode;
      packageTier: 'STARTER' | 'GROWTH' | 'SCALE' | 'ENTERPRISE';
      monthlyMrrPkr: number;
    }> = [
      {
        id: 'rektrs-flagship',
        slug: 'rektrs-flagship',
        name: 'Rektrs Flagship BBQ & Burgers',
        branchName: 'Gulberg III Flagship',
        currency: 'PKR',
        packageTier: 'SCALE',
        monthlyMrrPkr: 18500,
      },
      {
        id: 'karachi-chai-co',
        slug: 'karachi-chai-co',
        name: 'Karachi Chai & Paratha Co.',
        branchName: 'Clifton Block 4',
        currency: 'PKR',
        packageTier: 'GROWTH',
        monthlyMrrPkr: 9500,
      },
      {
        id: 'riyadh-najd-ksa',
        slug: 'riyadh-najd-ksa',
        name: 'Riyadh Najd Grill (KSA)',
        branchName: 'Olaya District Riyadh',
        currency: 'SAR',
        packageTier: 'ENTERPRISE',
        monthlyMrrPkr: 34000,
      },
    ];

    for (const t of defaults) {
      await sqlDb
        .insert(tenants)
        .values({
          id: t.id,
          slug: t.slug,
          name: t.name,
          branchName: t.branchName,
          currency: t.currency,
          packageTier: t.packageTier,
          status: 'ACTIVE',
          monthlyMrrPkr: t.monthlyMrrPkr,
        })
        .onConflictDoNothing();

      const seedState = createSeedForTenant({
        tenantId: t.id,
        tenantName: t.name,
        branchName: t.branchName,
        currency: t.currency,
        packageTier: t.packageTier,
      });

      await sqlDb
        .insert(tenantSnapshots)
        .values({
          tenantId: t.id,
          stateJson: seedState,
        })
        .onConflictDoNothing();

      await syncNormalizedLedgerTables(t.id, seedState);
    }
  } catch (error) {
    console.error('Failed ensuring initial Cloud SQL tenants:', error);
    throw new Error('Database initialization failed. Please try again later.', { cause: error });
  }
}

export async function listTenantsFromSql(): Promise<TenantSummary[]> {
  try {
    const rows = await sqlDb.select().from(tenants).orderBy(tenants.createdAt);
    return rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      branchName: r.branchName,
      currency: r.currency as CurrencyCode,
      packageTier: r.packageTier as TenantSummary['packageTier'],
      status: r.status as 'ACTIVE' | 'SUSPENDED',
      monthlyMrrPkr: r.monthlyMrrPkr,
      createdAt: r.createdAt.toISOString(),
    }));
  } catch (error) {
    console.error('Failed listing tenants:', error);
    throw new Error('Failed to load tenant directory.', { cause: error });
  }
}

export async function loadTenantSnapshotFromSql(tenantId: string): Promise<RektrsDatabase | null> {
  try {
    const rows = await sqlDb
      .select({ stateJson: tenantSnapshots.stateJson })
      .from(tenantSnapshots)
      .where(eq(tenantSnapshots.tenantId, tenantId))
      .limit(1);
    if (rows.length === 0) return null;
    return rows[0].stateJson as RektrsDatabase;
  } catch (error) {
    console.error('Failed loading tenant snapshot:', error);
    throw new Error('Failed to load restaurant workspace from database.', { cause: error });
  }
}

export async function saveTenantSnapshotToSql(tenantId: string, state: RektrsDatabase): Promise<void> {
  try {
    const activePaid = state.modules.filter((m) => m.active && m.pricePkr > 0);
    const grossMrr = activePaid.reduce((s, m) => s + m.pricePkr, 0);
    const netMrr = activePaid.length > 0 ? Math.max(0, grossMrr - Math.min(2000, activePaid[0].pricePkr)) : 0;

    await sqlDb
      .insert(tenantSnapshots)
      .values({
        tenantId,
        stateJson: state,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: tenantSnapshots.tenantId,
        set: {
          stateJson: state,
          updatedAt: new Date(),
        },
      });

    await sqlDb
      .update(tenants)
      .set({
        branchName: state.branchName,
        currency: state.currency,
        monthlyMrrPkr: netMrr,
      })
      .where(eq(tenants.id, tenantId));

    await syncNormalizedLedgerTables(tenantId, state);
  } catch (error) {
    console.error('Failed persisting tenant snapshot to Cloud SQL:', error);
    throw new Error('Failed to save changes to database.', { cause: error });
  }
}

async function syncNormalizedLedgerTables(tenantId: string, state: RektrsDatabase): Promise<void> {
  // Upsert latest orders into orders_ledger
  for (const ord of state.orders.slice(0, 40)) {
    await sqlDb
      .insert(ordersLedger)
      .values({
        id: `${tenantId}:${ord.id}`,
        tenantId,
        orderNumber: ord.orderNumber,
        channel: ord.channel,
        status: ord.status,
        subtotalPaisa: ord.subtotalPaisa,
        discountPaisa: ord.discountPaisa,
        taxPaisa: ord.taxPaisa,
        tipPaisa: ord.tipPaisa || 0,
        totalPaisa: ord.totalPaisa,
        taxRateLabel: ord.taxRateLabel,
        fiscalInvoiceNo: ord.fiscalInvoiceNo || null,
        createdAt: new Date(ord.createdAt),
      })
      .onConflictDoUpdate({
        target: ordersLedger.id,
        set: {
          status: ord.status,
          discountPaisa: ord.discountPaisa,
          taxPaisa: ord.taxPaisa,
          tipPaisa: ord.tipPaisa || 0,
          totalPaisa: ord.totalPaisa,
          taxRateLabel: ord.taxRateLabel,
          fiscalInvoiceNo: ord.fiscalInvoiceNo || null,
        },
      });
  }

  // Insert latest balanced journal entries
  for (const j of state.journals.slice(0, 40)) {
    const totalDebit = j.lines.reduce((s, l) => s + l.debitPaisa, 0);
    const totalCredit = j.lines.reduce((s, l) => s + l.creditPaisa, 0);
    await sqlDb
      .insert(journalEntries)
      .values({
        id: `${tenantId}:${j.id}`,
        tenantId,
        reference: j.ref,
        sourceModule: j.sourceModule,
        description: j.description,
        linesJson: j.lines,
        totalDebitPaisa: totalDebit,
        totalCreditPaisa: totalCredit,
        createdAt: new Date(j.createdAt),
      })
      .onConflictDoNothing();
  }

  // Insert latest audit logs
  for (const a of state.auditLogs.slice(0, 40)) {
    await sqlDb
      .insert(auditLogs)
      .values({
        id: `${tenantId}:${a.id}`,
        tenantId,
        actorName: a.actor,
        actorRole: a.role,
        action: a.action,
        detail: a.detail,
        severity: a.severity,
        createdAt: new Date(a.timestamp),
      })
      .onConflictDoNothing();
  }
}

export async function createTenantInSql(params: {
  name: string;
  branchName: string;
  currency: CurrencyCode;
  packageTier: 'STARTER' | 'GROWTH' | 'SCALE' | 'ENTERPRISE';
  seedState: RektrsDatabase;
}): Promise<TenantSummary> {
  try {
    const slugBase = params.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 28) || 'tenant';
    const id = `${slugBase}-${Date.now().toString(36).slice(-4)}`;
    const activePaid = params.seedState.modules.filter((m) => m.active && m.pricePkr > 0);
    const grossMrr = activePaid.reduce((s, m) => s + m.pricePkr, 0);
    const netMrr = activePaid.length > 0 ? Math.max(0, grossMrr - Math.min(2000, activePaid[0].pricePkr)) : 0;

    const [inserted] = await sqlDb
      .insert(tenants)
      .values({
        id,
        slug: id,
        name: params.name.trim(),
        branchName: params.branchName.trim(),
        currency: params.currency,
        packageTier: params.packageTier,
        status: 'ACTIVE',
        monthlyMrrPkr: netMrr,
      })
      .returning();

    await sqlDb.insert(tenantSnapshots).values({
      tenantId: id,
      stateJson: params.seedState,
    });

    await syncNormalizedLedgerTables(id, params.seedState);

    return {
      id: inserted.id,
      slug: inserted.slug,
      name: inserted.name,
      branchName: inserted.branchName,
      currency: inserted.currency as CurrencyCode,
      packageTier: inserted.packageTier as TenantSummary['packageTier'],
      status: inserted.status as 'ACTIVE' | 'SUSPENDED',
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
    await sqlDb.update(tenants).set({ status }).where(eq(tenants.id, tenantId));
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
    await sqlDb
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
      });
  } catch (error) {
    console.error('Failed upserting Firebase user:', error);
    throw new Error('User synchronization failed.', { cause: error });
  }
}

export async function listSendqonOutboxFromSql(tenantId: string): Promise<SendqonMessage[]> {
  try {
    const rows = await sqlDb
      .select()
      .from(sendqonOutbox)
      .where(eq(sendqonOutbox.tenantId, tenantId))
      .orderBy(desc(sendqonOutbox.createdAt))
      .limit(80);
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
    await sqlDb.insert(sendqonOutbox).values({
      id,
      tenantId,
      recipientPhone: msg.recipientPhone,
      recipientName: msg.recipientName,
      category: msg.category,
      messageBody: msg.messageBody,
      status: msg.status,
      createdAt: now,
    });
  } catch (error) {
    console.error('Failed logging Sendqon message:', error);
  }
  return {
    id,
    ...msg,
    createdAt: now.toISOString(),
  };
}
