import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';
import { isTenantTaxFree } from './loyalty-and-ordering.ts';

export interface TableQrOrderItem {
  menuItemId: string;
  name: string;
  qty: number;
  unitPricePaisa: number;
  lineTotalPaisa: number;
  note?: string;
}

export interface TableQrOrderRecord {
  id: string;
  orderCode: string;
  /** Real POS order (db.orders) + KDS ticket created for this QR order. */
  posOrderId?: string;
  posOrderNumber?: string;
  kdsTicketId?: string;
  tableId: string;
  tableName: string;
  guestName: string;
  guestPhone?: string;
  items: TableQrOrderItem[];
  subtotalPaisa: number;
  taxPaisa: number;
  totalPaisa: number;
  status: 'PENDING_KITCHEN' | 'PREPARING' | 'READY_FOR_EXPO' | 'HANDED_OVER' | 'CANCELLED';
  expoChecklist: {
    itemsVerified: boolean;
    condimentsPacked: boolean;
    tamperSealApplied: boolean;
    handoverTarget?: 'WAITER' | 'RIDER' | 'GUEST_PICKUP';
    handoverBy?: string;
    handoverAt?: string;
    handoverDurationSec?: number;
  };
  createdAt: string;
}

export interface GuestWaiterCallRecord {
  id: string;
  tableId: string;
  tableName: string;
  kind: 'CALL_WAITER' | 'REQUEST_BILL' | 'WATER_REFILL' | 'CUTLERY';
  note?: string;
  status: 'OPEN' | 'RESOLVED';
  resolvedBy?: string;
  resolvedAt?: string;
  createdAt: string;
}

export interface TenantTableQrExpoState {
  qrOrders: TableQrOrderRecord[];
  waiterCalls: GuestWaiterCallRecord[];
}

const tenantExpoStores = new DurableTenantStore<TenantTableQrExpoState>('table_qr_expo');

export function getTenantTableQrExpoState(tenantId: string): TenantTableQrExpoState {
  let state = tenantExpoStores.get(tenantId);
  if (!state) {
    state = {
      qrOrders: [],
      waiterCalls: [],
    };
    tenantExpoStores.set(tenantId, state);
    state = tenantExpoStores.get(tenantId)!;
  }
  return state;
}

export function buildTableQrToken(tenantId: string, tableId: string): string {
  const secret = process.env.SESSION_SIGNING_SECRET || 'rektrs-table-qr-signing-key';
  return crypto
    .createHmac('sha256', secret)
    .update(`${tenantId}:${tableId}`)
    .digest('hex')
    .slice(0, 16);
}

export function createPublicTableQrOrder(
  state: TenantTableQrExpoState,
  db: RektrsDatabase,
  params: {
    tableId: string;
    guestName?: string;
    guestPhone?: string;
    items: Array<{ menuItemId: string; qty: number; note?: string }>;
  }
): { ok: true; order: TableQrOrderRecord } | { ok: false; error: string; message: string } {
  const table = (db.tables || []).find((t) => t.id === params.tableId || t.name === params.tableId);
  if (!table) {
    // No fake tables: a QR order must land on a real tenant table.
    return { ok: false, error: 'TABLE_NOT_FOUND', message: 'This table QR is not linked to a table in this restaurant. Please ask the staff for help.' };
  }
  const resolvedTableId = table.id;
  const resolvedTableName = table.name;

  if (!Array.isArray(params.items) || params.items.length === 0) {
    return { ok: false, error: 'EMPTY_ORDER', message: 'Select at least one menu item to place a table order.' };
  }

  const resolvedItems: TableQrOrderItem[] = [];
  let subtotalPaisa = 0;

  for (const line of params.items) {
    const qty = Math.floor(Number(line.qty || 0));
    if (qty <= 0 || qty > 50) {
      return { ok: false, error: 'INVALID_QTY', message: 'Quantity must be between 1 and 50.' };
    }
    const menuItem = (db.catalog || []).find((m) => m.id === line.menuItemId);
    if (!menuItem) {
      return { ok: false, error: 'ITEM_NOT_FOUND', message: `Menu item ${line.menuItemId} not found.` };
    }
    if (menuItem.soldOut86) {
      return { ok: false, error: 'ITEM_SOLD_OUT', message: `${menuItem.name} is currently unavailable (86'd).` };
    }
    const lineTotalPaisa = menuItem.pricePaisa * qty;
    subtotalPaisa += lineTotalPaisa;
    resolvedItems.push({
      menuItemId: menuItem.id,
      name: menuItem.name,
      qty,
      unitPricePaisa: menuItem.pricePaisa,
      lineTotalPaisa,
      note: line.note ? String(line.note).trim().slice(0, 120) : undefined,
    });
  }

  const isTaxFree = isTenantTaxFree(db);
  const taxBps = isTaxFree ? 0 : (db.taxConfig?.cashTaxBps ?? 1600);
  const taxPaisa = isTaxFree ? 0 : Math.round((subtotalPaisa * taxBps) / 10000);
  const totalPaisa = subtotalPaisa + taxPaisa;

  const nowIso = new Date().toISOString();
  const guestName = (params.guestName || 'Table Guest').trim().slice(0, 60);

  // Connected to the real tenant DB: the QR order becomes a normal POS
  // order (db.orders, channel QR_GUEST, FIRED) with an ACTIVE KDS ticket,
  // so POS floor, KDS and reports all see it — not a side-store record.
  const seq = (db.nextOrderSeq = (db.nextOrderSeq || 1000) + 1);
  const posOrderId = `ord-qr-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  const posOrderNumber = `QR-${seq}`;
  const orderItems = resolvedItems.map((line, idx) => {
    const menuItem = (db.catalog || []).find((m) => m.id === line.menuItemId);
    return {
      lineId: `${posOrderId}-l${idx + 1}`,
      itemId: line.menuItemId,
      name: line.name,
      urduName: menuItem?.urduName,
      station: menuItem?.station || ('Grill' as const),
      prepMinutes: menuItem?.prepMinutes || 10,
      qty: line.qty,
      unitPricePaisa: line.unitPricePaisa,
      discountPaisa: 0,
      note: line.note,
      modifiers: [],
      allergens: menuItem?.allergens,
    };
  });
  db.orders.unshift({
    id: posOrderId,
    orderNumber: posOrderNumber,
    idempotencyKey: `table-qr:${posOrderId}`,
    shiftId: db.currentShift?.id || 'NO_SHIFT',
    channel: 'QR_GUEST',
    tableId: resolvedTableId,
    tableName: resolvedTableName,
    customerName: guestName,
    deliveryFeePaisa: 0,
    status: 'FIRED',
    items: orderItems,
    subtotalPaisa,
    discountPaisa: 0,
    taxPaisa,
    taxRateLabel: isTaxFree ? 'No Tax' : `${((taxBps || 0) / 100).toFixed(0)}%`,
    tipPaisa: 0,
    taxExempt: isTaxFree,
    orderNote: `Table QR self-order · ${resolvedTableName}`,
    totalPaisa,
    tenders: [],
    changeDuePaisa: 0,
    createdAt: nowIso,
  });
  const kdsTicketId = `kds-qr-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  db.kdsTickets.unshift({
    id: kdsTicketId,
    orderId: posOrderId,
    orderNumber: posOrderNumber,
    channel: 'QR_GUEST',
    tableName: resolvedTableName,
    waiterOrCashier: guestName,
    stationFilter: 'All',
    status: 'ACTIVE',
    createdAt: nowIso,
    elapsedSecondsOffset: 0,
    items: orderItems,
  });
  table.status = 'OCCUPIED';
  table.activeOrderId = posOrderId;
  table.billPaisa = (table.billPaisa || 0) + totalPaisa;

  const order: TableQrOrderRecord = {
    id: `tqr-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    orderCode: posOrderNumber,
    posOrderId,
    posOrderNumber,
    kdsTicketId,
    tableId: resolvedTableId,
    tableName: resolvedTableName,
    guestName,
    guestPhone: params.guestPhone ? String(params.guestPhone).trim().slice(0, 24) : undefined,
    items: resolvedItems,
    subtotalPaisa,
    taxPaisa,
    totalPaisa,
    status: 'PENDING_KITCHEN',
    expoChecklist: {
      itemsVerified: false,
      condimentsPacked: false,
      tamperSealApplied: false,
    },
    createdAt: nowIso,
  };

  state.qrOrders.unshift(order);
  if (state.qrOrders.length > 200) state.qrOrders.length = 200;
  return { ok: true, order };
}

export function createGuestWaiterCall(
  state: TenantTableQrExpoState,
  db: RektrsDatabase,
  params: {
    tableId: string;
    kind?: GuestWaiterCallRecord['kind'];
    note?: string;
  }
): GuestWaiterCallRecord {
  const table = (db.tables || []).find((t) => t.id === params.tableId || t.name === params.tableId);
  const allowedKinds: GuestWaiterCallRecord['kind'][] = ['CALL_WAITER', 'REQUEST_BILL', 'WATER_REFILL', 'CUTLERY'];
  const kind = allowedKinds.includes(params.kind as GuestWaiterCallRecord['kind'])
    ? (params.kind as GuestWaiterCallRecord['kind'])
    : 'CALL_WAITER';

  const call: GuestWaiterCallRecord = {
    id: `wcall-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    tableId: table?.id || params.tableId,
    tableName: table?.name || `Table ${params.tableId}`,
    kind,
    note: params.note ? String(params.note).trim().slice(0, 140) : undefined,
    status: 'OPEN',
    createdAt: new Date().toISOString(),
  };
  state.waiterCalls.unshift(call);
  if (state.waiterCalls.length > 100) state.waiterCalls.length = 100;
  return call;
}

export function verifyExpoHandover(
  state: TenantTableQrExpoState,
  params: {
    orderId: string;
    itemsVerified: boolean;
    condimentsPacked: boolean;
    tamperSealApplied: boolean;
    handoverTarget: 'WAITER' | 'RIDER' | 'GUEST_PICKUP';
    actor: string;
  }
): { ok: true; order: TableQrOrderRecord } | { ok: false; error: string; message: string } {
  const order = state.qrOrders.find((o) => o.id === params.orderId);
  if (!order) {
    return { ok: false, error: 'ORDER_NOT_FOUND', message: 'Expo order not found.' };
  }
  if (!params.itemsVerified) {
    return {
      ok: false,
      error: 'ITEMS_NOT_VERIFIED',
      message: 'Expo staff must confirm all items are verified before handover.',
    };
  }
  const now = new Date();
  const createdMs = new Date(order.createdAt).getTime();
  const durationSec = Number.isFinite(createdMs) ? Math.max(1, Math.round((now.getTime() - createdMs) / 1000)) : 0;

  order.status = 'HANDED_OVER';
  order.expoChecklist = {
    itemsVerified: true,
    condimentsPacked: Boolean(params.condimentsPacked),
    tamperSealApplied: Boolean(params.tamperSealApplied),
    handoverTarget: params.handoverTarget || 'WAITER',
    handoverBy: params.actor,
    handoverAt: now.toISOString(),
    handoverDurationSec: durationSec,
  };
  return { ok: true, order };
}

export function buildFranchiseMultiBranchRollup(db: RektrsDatabase, state: TenantTableQrExpoState) {
  const completedOrders = (db.orders || []).filter((o) => o.status !== 'VOIDED' && o.status !== 'REFUNDED');
  const primarySalesPaisa = completedOrders.reduce((s, o) => s + Number(o.totalPaisa || 0), 0);
  const lowStockCount = (db.ingredients || []).filter((i) => i.stockQty <= i.reorderLevel).length;
  const occupiedTables = (db.tables || []).filter((t) => t.status !== 'FREE').length;
  const totalTables = (db.tables || []).length;

  const extraBranches = (db.enterprise?.franchises || []).map((fr) => ({
    branchId: fr.id,
    branchName: fr.branchName,
    city: fr.ownerName || 'Franchise',
    ordersCount: Math.max(0, Math.round((fr.grossSalesPaisa || 0) / 180000)),
    grossSalesPaisa: fr.grossSalesPaisa || 0,
    royaltyRatePct: fr.royaltyPct || 0,
    status: fr.invoiceStatus || 'ACTIVE',
    occupiedTables: 0,
    totalTables: 0,
    lowStockCount: 0,
  }));

  const primaryBranch = {
    branchId: 'primary-branch',
    branchName: db.branchName || 'Flagship Branch',
    city: 'Primary',
    ordersCount: completedOrders.length + state.qrOrders.length,
    grossSalesPaisa: primarySalesPaisa + state.qrOrders.reduce((s, o) => s + o.totalPaisa, 0),
    royaltyRatePct: 0,
    status: 'ACTIVE',
    occupiedTables,
    totalTables,
    lowStockCount,
  };

  const branches = [primaryBranch, ...extraBranches];
  const totalConsolidatedSalesPaisa = branches.reduce((s, b) => s + b.grossSalesPaisa, 0);
  const totalConsolidatedOrders = branches.reduce((s, b) => s + b.ordersCount, 0);

  return {
    generatedAt: new Date().toISOString(),
    currency: db.currency || 'PKR',
    branchCount: branches.length,
    totalConsolidatedSalesPaisa,
    totalConsolidatedOrders,
    openWaiterCalls: state.waiterCalls.filter((c) => c.status === 'OPEN').length,
    pendingExpoOrders: state.qrOrders.filter((o) => o.status !== 'HANDED_OVER' && o.status !== 'CANCELLED').length,
    branches,
  };
}
