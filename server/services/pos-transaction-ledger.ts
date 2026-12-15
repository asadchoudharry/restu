import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import { isSqlConfigured, sqlDb } from '../../src/db/index.ts';
import { DurableTenantStore } from './durable-module-store.ts';

export class UnbalancedJournalError extends Error {
  public readonly code = 'UNBALANCED_JOURNAL_REJECTED';
  constructor(totalDebitPaisa: number, totalCreditPaisa: number) {
    super(`Accounting journal is unbalanced: debit ${totalDebitPaisa} !== credit ${totalCreditPaisa}.`);
    this.name = 'UnbalancedJournalError';
  }
}

export interface NormalizedPosOrderRecord {
  id: string;
  tenantId: string;
  branchId: string;
  orderNumber: string;
  channel: string;
  status: string;
  tableId?: string | null;
  customerId?: string | null;
  subtotalPaisa: number;
  discountPaisa: number;
  taxPaisa: number;
  serviceChargePaisa: number;
  tipPaisa: number;
  totalPaisa: number;
  createdAt: string;
}

export interface NormalizedPosOrderItemRecord {
  id: string;
  orderId: string;
  menuItemId: string;
  name: string;
  qty: number;
  unitPricePaisa: number;
  lineTotalPaisa: number;
  modifiers?: unknown[];
}

export interface NormalizedPosPaymentRecord {
  id: string;
  orderId: string;
  method: string;
  amountPaisa: number;
  reference?: string | null;
  status: string;
}

export interface NormalizedPosJournalRecord {
  id: string;
  entryDate: string;
  reference: string;
  description: string;
  lines: Array<{ accountCode: string; debitPaisa: number; creditPaisa: number }>;
  totalDebitPaisa: number;
  totalCreditPaisa: number;
}

export interface NormalizedPosStockMovementRecord {
  id: string;
  ingredientId: string;
  warehouseId: string;
  deltaQty: number;
  reason: string;
  referenceId?: string | null;
}

export interface NormalizedPosTransactionInput {
  tenantId: string;
  order: NormalizedPosOrderRecord;
  items: NormalizedPosOrderItemRecord[];
  payments: NormalizedPosPaymentRecord[];
  journals?: NormalizedPosJournalRecord[];
  stockMovements?: NormalizedPosStockMovementRecord[];
}

interface NormalizedPosLedgerState {
  orders: NormalizedPosOrderRecord[];
  items: NormalizedPosOrderItemRecord[];
  payments: NormalizedPosPaymentRecord[];
  journals: NormalizedPosJournalRecord[];
  stockMovements: NormalizedPosStockMovementRecord[];
}

const MAX_LOCAL_LEDGER_ROWS = 2000;
const normalizedLedgerStore = new DurableTenantStore<NormalizedPosLedgerState>('pos_normalized_ledger', 500);

function getLocalLedger(tenantId: string): NormalizedPosLedgerState {
  let st = normalizedLedgerStore.get(tenantId);
  if (!st) {
    normalizedLedgerStore.set(tenantId, {
      orders: [],
      items: [],
      payments: [],
      journals: [],
      stockMovements: [],
    });
    st = normalizedLedgerStore.get(tenantId)!;
  }
  return st;
}

/**
 * Atomically persists normalized POS order, order items, payments, balanced double-entry
 * journals (Dr === Cr enforced), and stock movements in a single RLS-scoped PostgreSQL
 * transaction (or durable tenant-scoped local ledger when SQL is not configured).
 */
export async function recordNormalizedPosTransaction(
  input: NormalizedPosTransactionInput
): Promise<{ ok: true; orderId: string; journalsPosted: number; stockMovementsRecorded: number }> {
  const journals = input.journals ?? [];
  const stockMovements = input.stockMovements ?? [];

  // Enforce double-entry accounting invariant BEFORE touching DB or local store
  for (const j of journals) {
    const sumDr = j.lines.reduce((acc, l) => acc + Math.round(l.debitPaisa || 0), 0);
    const sumCr = j.lines.reduce((acc, l) => acc + Math.round(l.creditPaisa || 0), 0);
    if (sumDr !== sumCr || j.totalDebitPaisa !== j.totalCreditPaisa || sumDr !== j.totalDebitPaisa) {
      throw new UnbalancedJournalError(sumDr, sumCr);
    }
  }

  if (!isSqlConfigured()) {
    const st = getLocalLedger(input.tenantId);
    if (!st.orders.some((o) => o.id === input.order.id)) {
      st.orders.push(input.order);
      if (st.orders.length > MAX_LOCAL_LEDGER_ROWS) st.orders.splice(0, st.orders.length - MAX_LOCAL_LEDGER_ROWS);
    }
    for (const item of input.items) st.items.push(item);
    for (const pay of input.payments) st.payments.push(pay);
    for (const j of journals) st.journals.push(j);
    for (const sm of stockMovements) st.stockMovements.push(sm);
    return {
      ok: true,
      orderId: input.order.id,
      journalsPosted: journals.length,
      stockMovementsRecorded: stockMovements.length,
    };
  }

  await sqlDb.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${input.tenantId}, true)`);
    await tx.execute(sql`SELECT set_config('app.bypass_tenant_rls', '', true)`);

    const o = input.order;
    await tx.execute(
      sql`INSERT INTO pos_orders (
            id, tenant_id, branch_id, order_number, channel, status, table_id, customer_id,
            subtotal_paisa, discount_paisa, tax_paisa, service_charge_paisa, tip_paisa, total_paisa, created_at
          ) VALUES (
            ${o.id}, ${input.tenantId}, ${o.branchId || 'main'}, ${o.orderNumber}, ${o.channel}, ${o.status},
            ${o.tableId ?? null}, ${o.customerId ?? null},
            ${o.subtotalPaisa}, ${o.discountPaisa}, ${o.taxPaisa}, ${o.serviceChargePaisa}, ${o.tipPaisa}, ${o.totalPaisa},
            ${o.createdAt}::timestamptz
          )
          ON CONFLICT (tenant_id, id) DO UPDATE SET
            status = EXCLUDED.status,
            total_paisa = EXCLUDED.total_paisa,
            version = pos_orders.version + 1,
            updated_at = NOW()`
    );

    for (const it of input.items) {
      const modsJson = JSON.stringify(it.modifiers ?? []);
      await tx.execute(
        sql`INSERT INTO pos_order_items (
              id, tenant_id, order_id, menu_item_id, name, qty, unit_price_paisa, line_total_paisa, modifiers_json
            ) VALUES (
              ${it.id || `oi_${crypto.randomBytes(6).toString('hex')}`}, ${input.tenantId}, ${o.id},
              ${it.menuItemId}, ${it.name}, ${it.qty}, ${it.unitPricePaisa}, ${it.lineTotalPaisa}, ${modsJson}::jsonb
            )
            ON CONFLICT (tenant_id, id) DO NOTHING`
      );
    }

    for (const p of input.payments) {
      await tx.execute(
        sql`INSERT INTO pos_payments (
              id, tenant_id, order_id, method, amount_paisa, reference, status
            ) VALUES (
              ${p.id || `pay_${crypto.randomBytes(6).toString('hex')}`}, ${input.tenantId}, ${o.id},
              ${p.method}, ${p.amountPaisa}, ${p.reference ?? null}, ${p.status || 'CAPTURED'}
            )
            ON CONFLICT (tenant_id, id) DO NOTHING`
      );
    }

    for (const j of journals) {
      const linesJson = JSON.stringify(j.lines);
      await tx.execute(
        sql`INSERT INTO pos_accounting_journals (
              id, tenant_id, entry_date, reference, description, total_debit_paisa, total_credit_paisa, lines_json
            ) VALUES (
              ${j.id}, ${input.tenantId}, ${j.entryDate}::date, ${j.reference}, ${j.description},
              ${j.totalDebitPaisa}, ${j.totalCreditPaisa}, ${linesJson}::jsonb
            )
            ON CONFLICT (tenant_id, id) DO NOTHING`
      );
    }

    for (const sm of stockMovements) {
      await tx.execute(
        sql`INSERT INTO pos_stock_movements (
              id, tenant_id, ingredient_id, warehouse_id, delta_qty, reason, reference_id
            ) VALUES (
              ${sm.id}, ${input.tenantId}, ${sm.ingredientId}, ${sm.warehouseId || 'wh-kitchen'},
              ${sm.deltaQty}, ${sm.reason}, ${sm.referenceId ?? o.id}
            )
            ON CONFLICT (tenant_id, id) DO NOTHING`
      );
    }
  });

  return {
    ok: true,
    orderId: input.order.id,
    journalsPosted: journals.length,
    stockMovementsRecorded: stockMovements.length,
  };
}

export function listNormalizedPosOrders(tenantId: string): NormalizedPosOrderRecord[] {
  return [...getLocalLedger(tenantId).orders];
}

export function getNormalizedPosLedgerCounts(tenantId: string): {
  orders: number;
  items: number;
  payments: number;
  journals: number;
  stockMovements: number;
} {
  const st = getLocalLedger(tenantId);
  return {
    orders: st.orders.length,
    items: st.items.length,
    payments: st.payments.length,
    journals: st.journals.length,
    stockMovements: st.stockMovements.length,
  };
}
