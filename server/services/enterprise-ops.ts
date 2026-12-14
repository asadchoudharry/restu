import type {
  JournalEntry,
  KdsTicket,
  MenuItem,
  Order,
  PriceLevel,
  UserRole,
} from '../../src/types/rektrs.ts';

export const SUPPORTED_DENOMINATIONS_MAJOR = [5000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1] as const;

/**
 * Resolves the authoritative server-side base unit price for a menu item
 * given branch overrides, active pricing level (DINE_IN / TAKEAWAY / DELIVERY / VIP / HAPPY_HOUR),
 * and happy hour flag. Client-supplied unit prices are never trusted.
 */
export function resolveMenuItemBasePricePaisa(params: {
  item: MenuItem;
  branchName: string;
  happyHourActive: boolean;
  priceLevel?: PriceLevel;
}): number {
  const { item, branchName, happyHourActive, priceLevel } = params;
  if (priceLevel && item.priceLevels && typeof item.priceLevels[priceLevel] === 'number') {
    const tiered = Math.round(item.priceLevels[priceLevel]!);
    if (tiered >= 0) return tiered;
  }
  if (happyHourActive && typeof item.happyHourPricePaisa === 'number' && item.happyHourPricePaisa >= 0) {
    return Math.round(item.happyHourPricePaisa);
  }
  const branchPrice = item.branchPrices?.[branchName];
  if (typeof branchPrice === 'number' && branchPrice >= 0) {
    return Math.round(branchPrice);
  }
  return Math.max(0, Math.round(item.pricePaisa));
}

/**
 * Computes exact minor-unit (paisa) cash total from a denomination-wise count map.
 * Keys are major currency units (e.g., "5000", "1000", "500", "100", "50", "20", "10", "5", "1").
 */
export function computeDenominationTotalPaisa(
  denominations: Record<string, number>,
  minorFactor = 100
): { ok: true; totalPaisa: number; normalized: Record<string, number> } | { ok: false; error: string; message: string } {
  let totalPaisa = 0;
  const normalized: Record<string, number> = {};

  for (const [denomKey, rawCount] of Object.entries(denominations)) {
    const denomValue = Number(denomKey);
    const count = Number(rawCount);
    if (!Number.isFinite(denomValue) || denomValue <= 0 || denomValue > 100000) {
      return {
        ok: false,
        error: 'INVALID_DENOMINATION',
        message: `Unsupported denomination value "${denomKey}".`,
      };
    }
    if (!Number.isInteger(count) || count < 0 || count > 100000) {
      return {
        ok: false,
        error: 'INVALID_DENOMINATION_COUNT',
        message: `Denomination count for ${denomKey} must be a non-negative integer.`,
      };
    }
    if (count > 0) {
      normalized[String(denomValue)] = count;
      totalPaisa += Math.round(denomValue * minorFactor) * count;
    }
  }

  return { ok: true, totalPaisa, normalized };
}

/**
 * Role and manager-approval guard for Blind Close-Z shift sealing.
 * Prevents unauthorized roles (e.g., WAITER, KITCHEN, RIDER) from sealing cash registers,
 * and requires Manager/Owner approval when cash variance exceeds threshold.
 */
export function validateCloseZAuthorization(params: {
  actorRole?: UserRole;
  variancePaisa: number;
  managerPinVerified: boolean;
  varianceThresholdPaisa?: number;
}): { ok: true } | { ok: false; status: number; error: string; message: string } {
  const { actorRole, variancePaisa, managerPinVerified, varianceThresholdPaisa = 50_000 } = params;

  const allowedCloseRoles: UserRole[] = ['CASHIER', 'MANAGER', 'OWNER', 'PLATFORM_ADMIN'];
  if (actorRole && !allowedCloseRoles.includes(actorRole)) {
    return {
      ok: false,
      status: 403,
      error: 'SHIFT_CLOSE_FORBIDDEN',
      message: `Role "${actorRole}" is not authorized to seal Close-Z.`,
    };
  }

  const isPrivileged = actorRole === 'MANAGER' || actorRole === 'OWNER' || actorRole === 'PLATFORM_ADMIN';
  if (Math.abs(variancePaisa) > varianceThresholdPaisa && !isPrivileged && !managerPinVerified) {
    return {
      ok: false,
      status: 403,
      error: 'MANAGER_APPROVAL_REQUIRED_FOR_VARIANCE',
      message: `Cash variance exceeds Rs ${Math.round(varianceThresholdPaisa / 100).toLocaleString()} threshold. Manager or Owner PIN approval is required to seal Close-Z.`,
    };
  }

  return { ok: true };
}

/**
 * Builds balanced double-entry journal lines for shift Cash-In (PAY_IN) and Cash-Out (PAY_OUT).
 */
export function buildCashEventJournalLines(
  type: 'PAY_IN' | 'PAY_OUT',
  amountPaisa: number
): JournalEntry['lines'] {
  const cleanAmt = Math.max(0, Math.round(amountPaisa));
  if (cleanAmt <= 0) return [];
  if (type === 'PAY_IN') {
    return [
      { accountCode: '1001', accountName: 'Cash in Till Drawer', debitPaisa: cleanAmt, creditPaisa: 0 },
      { accountCode: '1005', accountName: 'Branch Safe Float Transfer', debitPaisa: 0, creditPaisa: cleanAmt },
    ];
  }
  return [
    { accountCode: '5402', accountName: 'Petty Cash Drawer Payout', debitPaisa: cleanAmt, creditPaisa: 0 },
    { accountCode: '1001', accountName: 'Cash in Till Drawer', debitPaisa: 0, creditPaisa: cleanAmt },
  ];
}

/**
 * Records an audited duplicate receipt reprint without creating any financial or journal entry.
 */
export function recordReceiptReprint(
  order: Order,
  actorName: string
): { orderId: string; orderNumber: string; isDuplicate: true; copyNumber: number; reprintCount: number; reprintedBy: string; reprintedAt: string } {
  const nextCount = (order.reprintCount ?? 0) + 1;
  const nowIso = new Date().toISOString();
  order.reprintCount = nextCount;
  order.lastReprintedAt = nowIso;
  order.lastReprintedBy = actorName;
  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    isDuplicate: true,
    copyNumber: nextCount,
    reprintCount: nextCount,
    reprintedBy: actorName,
    reprintedAt: nowIso,
  };
}

export interface KdsTicketUrgency {
  ticketId: string;
  elapsedSeconds: number;
  targetPrepMinutes: number;
  alertLevel: 'ON_TIME' | 'WARNING' | 'DELAYED';
  overdueSeconds: number;
  sortWeight: number;
}

/**
 * Computes live cooking timer urgency and priority sort weight for a KDS ticket.
 */
export function computeKdsTicketUrgency(ticket: KdsTicket, nowMs = Date.now()): KdsTicketUrgency {
  const createdMs = Date.parse(ticket.createdAt);
  const baseElapsed = Number.isFinite(createdMs) ? Math.max(0, Math.floor((nowMs - createdMs) / 1000)) : 0;
  const elapsedSeconds = baseElapsed + Math.max(0, Math.round(ticket.elapsedSecondsOffset || 0));
  const maxItemPrep = ticket.items.reduce((max, i) => Math.max(max, Number(i.prepMinutes) || 0), 0);
  const targetPrepMinutes = Math.max(1, ticket.targetPrepMinutes || maxItemPrep || 10);
  const targetSeconds = targetPrepMinutes * 60;
  const overdueSeconds = Math.max(0, elapsedSeconds - targetSeconds);

  let alertLevel: 'ON_TIME' | 'WARNING' | 'DELAYED' = 'ON_TIME';
  if (elapsedSeconds >= targetSeconds) {
    alertLevel = 'DELAYED';
  } else if (elapsedSeconds >= Math.floor(targetSeconds * 0.75)) {
    alertLevel = 'WARNING';
  }

  const priorityBonus = ticket.priority === 'RUSH' ? 100_000 : ticket.priority === 'HIGH' ? 50_000 : 0;
  const delayBonus = alertLevel === 'DELAYED' ? 10_000 : alertLevel === 'WARNING' ? 2_000 : 0;
  return {
    ticketId: ticket.id,
    elapsedSeconds,
    targetPrepMinutes,
    alertLevel,
    overdueSeconds,
    sortWeight: priorityBonus + delayBonus + elapsedSeconds,
  };
}

export interface AllDayPrepRow {
  itemId: string;
  name: string;
  station: string;
  totalQty: number;
  ticketCount: number;
  rushQty: number;
}

/**
 * Computes real-time All-Day Preparation Totals across active (unbumped) KDS tickets
 * for batch kitchen cooking.
 */
export function computeAllDayPrepTotals(tickets: KdsTicket[], stationFilter?: string): AllDayPrepRow[] {
  const map = new Map<string, AllDayPrepRow>();
  for (const t of tickets) {
    if (t.status === 'BUMPED') continue;
    const isRush = t.priority === 'RUSH' || t.priority === 'HIGH';
    const seenInTicket = new Set<string>();
    for (const line of t.items) {
      if (stationFilter && stationFilter !== 'ALL' && line.station !== stationFilter) continue;
      const key = `${line.station}::${line.itemId}`;
      const existing = map.get(key) || {
        itemId: line.itemId,
        name: line.name,
        station: line.station,
        totalQty: 0,
        ticketCount: 0,
        rushQty: 0,
      };
      existing.totalQty += Math.max(0, Number(line.qty) || 0);
      if (isRush) existing.rushQty += Math.max(0, Number(line.qty) || 0);
      if (!seenInTicket.has(key)) {
        existing.ticketCount += 1;
        seenInTicket.add(key);
      }
      map.set(key, existing);
    }
  }
  return Array.from(map.values()).sort((a, b) => b.totalQty - a.totalQty || a.name.localeCompare(b.name));
}
