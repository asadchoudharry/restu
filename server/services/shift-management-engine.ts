/**
 * Phase 01 — Shift Opening, Closing, Tender Reconciliation, Business-Day Cut-Off & Offline Sync Engine
 *
 * Reconciles cleanly with existing Shift Phase 1+2 basics (blind count, open-order gate,
 * drawer assignment, count-in/out sign-off, mid-shift safe drop, no-sale count on Z)
 * and completes all remaining Phase 01 requirements from 01-SHIFT-MANAGEMENT.md.
 *
 * All money values are integer minor units (paisa: 1 PKR = 100 paisa). Never floating-point money.
 */

import type {
  CashEvent,
  JournalLine,
  Order,
  PreCloseBlocker,
  ShiftState,
  StaffMember,
  TenderMethod,
  UserRole,
  ZReportSnapshot,
} from '../../src/types/rektrs.ts';
import { extractOptionalMoneyPaisa, extractRequiredMoneyPaisa } from './financial-field-contract.ts';

export interface ShiftTenderBreakdown {
  cashAppliedPaisa: number;
  cashReceivedPaisa: number;
  cashChangePaisa: number;
  cardPaisa: number;
  raastPaisa: number;
  foodpandaPaisa: number;
  jazzcashPaisa: number;
  easypaisaPaisa: number;
  udhaarPaisa: number;
  otherDigitalPaisa: number;
  totalAppliedPaisa: number;
}

export interface ShiftFinancialSummary {
  openingFloatPaisa: number;
  subtotalPaisa: number;
  discountsPaisa: number;
  serviceChargePaisa: number;
  taxPaisa: number;
  /** Gross payable before refunds (persisted order total = subtotal - discount + serviceCharge + tax). */
  grossSalesBeforeRefundPaisa: number;
  /** Backward-compatible alias for legacy Z-report consumers. */
  grossSalesPaisa: number;
  refundsTotalPaisa: number;
  cashRefundsPaisa: number;
  nonCashRefundsPaisa: number;
  /** Net collected after refunds (grossSalesBeforeRefundPaisa - refundsTotalPaisa). */
  netSalesAfterRefundPaisa: number;
  /** Backward-compatible net sales (subtotal - discount + serviceCharge - refunds when tax 0). */
  netSalesPaisa: number;
  cashSalesPaisa: number;
  digitalSalesPaisa: number;
  udhaarSalesPaisa: number;
  payInPaisa: number;
  payOutPaisa: number;
  safeDropPaisa: number;
  noSaleCount: number;
  /** opening + cashApplied - cashRefunds + payIn - payOut - safeDrops */
  expectedCashPaisa: number;
  orderCount: number;
  tenders: ShiftTenderBreakdown;
}

export interface DenominationDeclaration {
  recountVersion: number;
  denominations: Record<string, number>;
  countedCashPaisa: number;
  declaredBy: string;
  declaredByRole: UserRole;
  declaredAt: string;
  supervisorApprovedBy?: string;
  supervisorApprovedAt?: string;
}

export interface TenderReconciliationItem {
  method: 'CARD' | 'RAAST' | 'FOODPANDA' | 'JAZZCASH' | 'EASYPAISA';
  expectedPaisa: number;
  declaredPaisa: number;
  variancePaisa: number;
  commissionPaisa?: number;
  netSettlementPaisa?: number;
  settlementRef?: string;
  journalId?: string;
  reconciledBy: string;
  reconciledAt: string;
}

export interface XReadSnapshot {
  id: string;
  shiftId: string;
  shiftNumber: number;
  branchId: string;
  readNumber: number;
  generatedAt: string;
  generatedBy: string;
  generatedRole: UserRole;
  nonSealing: true;
  summary: ShiftFinancialSummary;
}

export interface ZReprintAuditEntry {
  copyNumber: number;
  reprintedBy: string;
  reprintedRole: UserRole;
  reprintedAt: string;
  reason: string;
  printerRoute: 'USB_COM_ONLY';
}

export interface BusinessDayConfig {
  timezone: string;
  /** HH:MM 24-hour cut-off time (e.g. "04:00" for across-midnight restaurant operations). */
  cutoffTime: string;
  autoClosePolicy: 'REVIEW_ON_BLOCKER' | 'MANUAL_ONLY';
  makerCheckerEnabled: boolean;
  varianceThresholdPaisa: number;
}

export interface AutoCloseReviewTask {
  id: string;
  businessDate: string;
  branchId: string;
  shiftId: string;
  shiftNumber: number;
  status: 'NEEDS_REVIEW' | 'RESOLVED';
  reasons: string[];
  createdAt: string;
  resolvedAt?: string;
  resolvedBy?: string;
}

export interface BusinessDaySummary {
  businessDate: string;
  branchId: string;
  timezone: string;
  cutoffTime: string;
  state: 'OPEN' | 'PENDING_REVIEW' | 'CLOSED';
  sealedShiftCount: number;
  sealedShifts: Array<{
    shiftId: string;
    shiftNumber: number;
    cashierName: string;
    drawerName: string;
    openedAt: string;
    closedAt: string;
    grossSalesBeforeRefundPaisa: number;
    refundsTotalPaisa: number;
    netSalesAfterRefundPaisa: number;
    serviceChargePaisa: number;
    taxPaisa: number;
    cashSalesPaisa: number;
    digitalSalesPaisa: number;
    expectedCashPaisa: number;
    countedCashPaisa: number;
    variancePaisa: number;
    noSaleCount: number;
  }>;
  combinedSealedTotals: {
    grossSalesBeforeRefundPaisa: number;
    refundsTotalPaisa: number;
    netSalesAfterRefundPaisa: number;
    serviceChargePaisa: number;
    taxPaisa: number;
    cashSalesPaisa: number;
    digitalSalesPaisa: number;
    variancePaisa: number;
    orderCount: number;
  };
  openShiftsDisclosedSeparately: Array<{
    shiftId: string;
    shiftNumber: number;
    cashierName: string;
    drawerName: string;
    openedAt: string;
    status: string;
    provisionalClose: boolean;
  }>;
  reviewTasks: AutoCloseReviewTask[];
}

export interface DrawerLeaseRecord {
  leaseId: string;
  tenantId: string;
  branchId: string;
  drawerName: string;
  cashierId: string;
  cashierName: string;
  terminalId: string;
  shiftId?: string;
  status: 'ACTIVE' | 'RELEASED' | 'EXPIRED' | 'REVOKED';
  leasedAt: string;
  expiresAt: string;
  releasedAt?: string;
}

export interface OfflineShiftSyncEventInput {
  eventId: string;
  eventType: 'OFFLINE_SHIFT_OPEN' | 'OFFLINE_CASH_MOVEMENT' | 'OFFLINE_NO_SALE' | 'OFFLINE_PROVISIONAL_CLOSE';
  deviceId: string;
  branchId: string;
  leaseId: string;
  shiftId: string;
  occurredAt: string;
  payload: Record<string, unknown>;
}

export interface ShiftSyncConflict {
  id: string;
  eventId: string;
  shiftId: string;
  deviceId: string;
  branchId: string;
  reason: string;
  status: 'PENDING_REVIEW' | 'RESOLVED';
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface TenantShiftExtensionState {
  businessDayConfig: BusinessDayConfig;
  drawerLeases: DrawerLeaseRecord[];
  declarationsByShiftId: Record<string, DenominationDeclaration[]>;
  reconciliationsByShiftId: Record<string, TenderReconciliationItem[]>;
  xReadSnapshotsByShiftId: Record<string, XReadSnapshot[]>;
  zReprintsByShiftId: Record<string, ZReprintAuditEntry[]>;
  reviewTasks: AutoCloseReviewTask[];
  processedOfflineEventIds: Record<string, { status: string; syncedAt: string; shiftId: string }>;
  offlineSyncConflicts: ShiftSyncConflict[];
  provisionalClosedShiftIds: Record<string, { closedAt: string; countedCashPaisa: number; deviceId: string }>;
  processedMovementIdempotencyKeys: Record<string, string>;
}

const DEFAULT_BUSINESS_DAY_CONFIG: BusinessDayConfig = {
  timezone: 'Asia/Karachi',
  cutoffTime: '04:00',
  autoClosePolicy: 'REVIEW_ON_BLOCKER',
  makerCheckerEnabled: true,
  varianceThresholdPaisa: 0,
};

const tenantShiftExtStore = new Map<string, TenantShiftExtensionState>();

export function getTenantShiftExtState(tenantId: string): TenantShiftExtensionState {
  let state = tenantShiftExtStore.get(tenantId);
  if (!state) {
    state = {
      businessDayConfig: { ...DEFAULT_BUSINESS_DAY_CONFIG },
      drawerLeases: [],
      declarationsByShiftId: {},
      reconciliationsByShiftId: {},
      xReadSnapshotsByShiftId: {},
      zReprintsByShiftId: {},
      reviewTasks: [],
      processedOfflineEventIds: {},
      offlineSyncConflicts: [],
      provisionalClosedShiftIds: {},
      processedMovementIdempotencyKeys: {},
    };
    tenantShiftExtStore.set(tenantId, state);
  }
  return state;
}

export function resetTenantShiftExtState(tenantId: string): void {
  tenantShiftExtStore.delete(tenantId);
}

/**
 * Exact integer-paisa shift financial summary.
 * Implements the exact formula from 01-SHIFT-MANAGEMENT.md:
 *   Expected drawer = opening + settled cash applied - cash refunds + paid-in - paid-out - safe drops
 *   Handover is post-count disposition, NOT a sale and NOT deducted before count.
 */
export function computeShiftFinancialSummary(params: {
  shift: Pick<ShiftState, 'id' | 'openingFloatPaisa' | 'cashEvents'>;
  orders: Order[];
}): ShiftFinancialSummary {
  const { shift, orders } = params;
  const shiftOrders = orders.filter(
    (o) =>
      o.shiftId === shift.id &&
      (o.status === 'PAID' ||
        o.status === 'SETTLED_EXTERNAL' ||
        o.status === 'HANDED_TO_PARTNER' ||
        o.status === 'REFUNDED')
  );

  let subtotalPaisa = 0;
  let discountsPaisa = 0;
  let serviceChargePaisa = 0;
  let taxPaisa = 0;
  let grossSalesBeforeRefundPaisa = 0;
  let refundsTotalPaisa = 0;
  let cashRefundsPaisa = 0;
  let nonCashRefundsPaisa = 0;

  let cashReceivedPaisa = 0;
  let cashChangePaisa = 0;
  let cashAppliedPaisa = 0;
  let cardPaisa = 0;
  let raastPaisa = 0;
  let foodpandaPaisa = 0;
  let jazzcashPaisa = 0;
  let easypaisaPaisa = 0;
  let udhaarPaisa = 0;
  let otherDigitalPaisa = 0;

  for (const ord of shiftOrders) {
    const sub = extractRequiredMoneyPaisa(ord.subtotalPaisa, 'subtotalPaisa', 'Order', { entityId: ord.id });
    const disc = extractRequiredMoneyPaisa(ord.discountPaisa, 'discountPaisa', 'Order', { entityId: ord.id });
    const svc = extractOptionalMoneyPaisa(ord.serviceChargePaisa, 'serviceChargePaisa', 'Order', 0, { entityId: ord.id });
    const tax = extractOptionalMoneyPaisa(ord.taxPaisa, 'taxPaisa', 'Order', 0, { entityId: ord.id });
    const tot = extractRequiredMoneyPaisa(ord.totalPaisa, 'totalPaisa', 'Order', { entityId: ord.id });

    if (!sub.ok || !disc.ok || !svc.ok || !tax.ok || !tot.ok) {
      throw new Error(`DATA_QUALITY_ERROR: Order ${ord.id} has invalid or missing required financial fields.`);
    }

    subtotalPaisa += sub.value;
    discountsPaisa += disc.value;
    serviceChargePaisa += svc.value;
    taxPaisa += tax.value;
    grossSalesBeforeRefundPaisa += tot.value;

    // Settled tenders (exclude FAILED/PENDING/VOIDED if status property present)
    let orderCashReceived = 0;
    let orderHasCash = false;
    for (const t of ord.tenders || []) {
      const tStatus = String((t as any).status || 'CAPTURED').toUpperCase();
      if (tStatus === 'FAILED' || tStatus === 'PENDING' || tStatus === 'VOIDED') continue;
      const amt = Math.max(0, Math.round(t.amountPaisa));
      const method = t.method as TenderMethod;
      if (method === 'CASH') {
        orderHasCash = true;
        orderCashReceived += amt;
      } else if (method === 'CARD') {
        cardPaisa += amt;
      } else if (method === 'RAAST') {
        raastPaisa += amt;
      } else if (method === 'AGGREGATOR_RECEIVABLE' || ord.channel === 'FOODPANDA') {
        foodpandaPaisa += amt;
      } else if (method === 'JAZZCASH') {
        jazzcashPaisa += amt;
      } else if (method === 'EASYPAISA') {
        easypaisaPaisa += amt;
      } else if (method === 'UDHAAR' || method === 'CORPORATE_KHATA') {
        udhaarPaisa += amt;
      } else {
        otherDigitalPaisa += amt;
      }
    }

    if (orderHasCash) {
      const change = Math.max(0, Math.round(ord.changeDuePaisa || 0));
      cashReceivedPaisa += orderCashReceived;
      cashChangePaisa += change;
      cashAppliedPaisa += Math.max(0, orderCashReceived - change);
    }

    // Refunds: partial refunds keep status PAID with refundedTotalPaisa > 0; full refunds set status REFUNDED
    const rfdTotal =
      ord.refundedTotalPaisa !== undefined
        ? Math.max(0, Math.round(ord.refundedTotalPaisa))
        : ord.status === 'REFUNDED'
          ? tot.value
          : 0;

    if (rfdTotal > 0) {
      refundsTotalPaisa += rfdTotal;
      const refundTender = String((ord as any).refundMethod || (orderHasCash ? 'CASH' : 'DIGITAL')).toUpperCase();
      if (refundTender === 'CASH') {
        cashRefundsPaisa += rfdTotal;
      } else {
        nonCashRefundsPaisa += rfdTotal;
      }
    }
  }

  let payInPaisa = 0;
  let payOutPaisa = 0;
  let safeDropPaisa = 0;
  let noSaleCount = 0;

  for (const ev of shift.cashEvents || []) {
    if (ev.type === 'NO_SALE') {
      noSaleCount += 1;
    } else if (ev.type === 'PAY_IN') {
      payInPaisa += Math.max(0, Math.round(ev.amountPaisa));
    } else if (ev.type === 'SAFE_DROP' || ev.reasonCode === 'SAFE_DROP') {
      safeDropPaisa += Math.max(0, Math.round(ev.amountPaisa));
    } else if (ev.type === 'PAY_OUT' || ev.type === 'MANDI_BUY') {
      payOutPaisa += Math.max(0, Math.round(ev.amountPaisa));
    }
  }

  const openingFloatPaisa = Math.max(0, Math.round(shift.openingFloatPaisa));
  const expectedCashPaisa =
    openingFloatPaisa +
    cashAppliedPaisa -
    cashRefundsPaisa +
    payInPaisa -
    payOutPaisa -
    safeDropPaisa;

  const digitalSalesPaisa = cardPaisa + raastPaisa + foodpandaPaisa + jazzcashPaisa + easypaisaPaisa + otherDigitalPaisa;
  const totalAppliedPaisa = cashAppliedPaisa + digitalSalesPaisa + udhaarPaisa;
  const netSalesAfterRefundPaisa = grossSalesBeforeRefundPaisa - refundsTotalPaisa;

  return {
    openingFloatPaisa,
    subtotalPaisa,
    discountsPaisa,
    serviceChargePaisa,
    taxPaisa,
    grossSalesBeforeRefundPaisa,
    grossSalesPaisa: grossSalesBeforeRefundPaisa,
    refundsTotalPaisa,
    cashRefundsPaisa,
    nonCashRefundsPaisa,
    netSalesAfterRefundPaisa,
    netSalesPaisa: netSalesAfterRefundPaisa - taxPaisa,
    cashSalesPaisa: cashAppliedPaisa,
    digitalSalesPaisa,
    udhaarSalesPaisa: udhaarPaisa,
    payInPaisa,
    payOutPaisa,
    safeDropPaisa,
    noSaleCount,
    expectedCashPaisa,
    orderCount: shiftOrders.length,
    tenders: {
      cashAppliedPaisa,
      cashReceivedPaisa,
      cashChangePaisa,
      cardPaisa,
      raastPaisa,
      foodpandaPaisa,
      jazzcashPaisa,
      easypaisaPaisa,
      udhaarPaisa,
      otherDigitalPaisa,
      totalAppliedPaisa,
    },
  };
}

/**
 * Blind-close payload protection:
 * Before a cashier submits their closing count declaration, NEVER leak
 * expectedCashPaisa, variancePaisa, or cashSalesPaisa in the response payload.
 */
export function buildBlindSafeCurrentShiftPayload(params: {
  shift: ShiftState | null;
  actorRole: UserRole;
  actorName: string;
  extState: TenantShiftExtensionState;
  summary?: ShiftFinancialSummary | null;
}): Record<string, unknown> {
  const { shift, actorRole, actorName, extState, summary } = params;
  if (!shift) {
    return { shift: null, blindMode: true, countDeclared: false };
  }
  const declarations = extState.declarationsByShiftId[shift.id] || [];
  const countDeclared = declarations.length > 0;
  const isPrivileged = ['OWNER', 'MANAGER', 'ACCOUNTANT', 'PLATFORM_ADMIN'].includes(actorRole);
  const canSeeOwnOrPrivileged = isPrivileged || shift.cashierName === actorName;
  const revealExpected = isPrivileged || (canSeeOwnOrPrivileged && countDeclared);

  const base: Record<string, unknown> = {
    shift: {
      ...shift,
      declarationCount: declarations.length,
      latestDeclaration: canSeeOwnOrPrivileged ? declarations[declarations.length - 1] || null : null,
      provisionalClose: Boolean(extState.provisionalClosedShiftIds[shift.id]),
    },
    blindMode: !revealExpected,
    countDeclared,
    reconciliations: extState.reconciliationsByShiftId[shift.id] || [],
    xReadCount: (extState.xReadSnapshotsByShiftId[shift.id] || []).length || shift.xReportCount || 0,
  };

  if (revealExpected && summary) {
    base.expectedCashPaisa = summary.expectedCashPaisa;
    base.summary = summary;
    if (countDeclared) {
      const latest = declarations[declarations.length - 1];
      base.variancePaisa = latest.countedCashPaisa - summary.expectedCashPaisa;
    }
  }
  return base;
}

/**
 * Strips salary, overtime, peshgi, CNIC, and PIN fields from staff records
 * when the requesting user is NOT Owner / Manager / Accountant / Platform Admin.
 */
export function sanitizeStaffForRole(staff: StaffMember[], role: UserRole): Array<Partial<StaffMember>> {
  const canSeeSalary = ['OWNER', 'ACCOUNTANT', 'PLATFORM_ADMIN'].includes(role);
  return staff.map((s) => {
    const clean: Record<string, unknown> = {
      ...s,
      pin: undefined,
      pinHash: undefined,
    };
    if (!canSeeSalary) {
      clean.baseSalaryPaisa = undefined;
      clean.overtimePaisa = undefined;
      clean.dailyRatePaisa = undefined;
      clean.peshgiPaisa = undefined;
      clean.lateFinesPaisa = undefined;
      clean.cnic = undefined;
    }
    return clean as Partial<StaffMember>;
  });
}

/**
 * Drawer assignment & exclusive lease enforcement:
 * - One active cashier per drawer within branch
 * - One active drawer per cashier within branch
 */
export function acquireDrawerLease(
  extState: TenantShiftExtensionState,
  params: {
    tenantId: string;
    branchId: string;
    drawerName: string;
    cashierId: string;
    cashierName: string;
    terminalId: string;
    shiftId?: string;
    ttlMs?: number;
  }
): { ok: true; lease: DrawerLeaseRecord } | { ok: false; status: number; error: string; message: string } {
  const now = Date.now();
  // Expire stale leases
  for (const l of extState.drawerLeases) {
    if (l.status === 'ACTIVE' && new Date(l.expiresAt).getTime() <= now) {
      l.status = 'EXPIRED';
    }
  }

  const activeDrawer = extState.drawerLeases.find(
    (l) => l.status === 'ACTIVE' && l.branchId === params.branchId && l.drawerName === params.drawerName
  );
  if (activeDrawer && activeDrawer.cashierId !== params.cashierId) {
    return {
      ok: false,
      status: 409,
      error: 'DRAWER_ALREADY_ASSIGNED',
      message: `${params.drawerName} is already assigned to ${activeDrawer.cashierName} in branch ${params.branchId}.`,
    };
  }

  const activeCashier = extState.drawerLeases.find(
    (l) => l.status === 'ACTIVE' && l.branchId === params.branchId && l.cashierId === params.cashierId
  );
  if (activeCashier && activeCashier.drawerName !== params.drawerName) {
    return {
      ok: false,
      status: 409,
      error: 'CASHIER_ALREADY_ASSIGNED',
      message: `${params.cashierName} already holds an active drawer lease on ${activeCashier.drawerName}.`,
    };
  }

  if (activeDrawer && activeDrawer.cashierId === params.cashierId) {
    if (params.shiftId) activeDrawer.shiftId = params.shiftId;
    return { ok: true, lease: activeDrawer };
  }

  const ttlMs = params.ttlMs ?? 12 * 60 * 60 * 1000;
  const lease: DrawerLeaseRecord = {
    leaseId: `lease-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    tenantId: params.tenantId,
    branchId: params.branchId,
    drawerName: params.drawerName,
    cashierId: params.cashierId,
    cashierName: params.cashierName,
    terminalId: params.terminalId || 'Counter-01',
    shiftId: params.shiftId,
    status: 'ACTIVE',
    leasedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ttlMs).toISOString(),
  };
  extState.drawerLeases.push(lease);
  return { ok: true, lease };
}

export function releaseDrawerLease(
  extState: TenantShiftExtensionState,
  params: { shiftId?: string; leaseId?: string; drawerName?: string; branchId?: string }
): void {
  const nowIso = new Date().toISOString();
  for (const l of extState.drawerLeases) {
    if (l.status !== 'ACTIVE') continue;
    const match =
      (params.leaseId && l.leaseId === params.leaseId) ||
      (params.shiftId && l.shiftId === params.shiftId) ||
      (params.drawerName && l.drawerName === params.drawerName && (!params.branchId || l.branchId === params.branchId));
    if (match) {
      l.status = 'RELEASED';
      l.releasedAt = nowIso;
    }
  }
}

/**
 * Maker-checker enforcement: prevents self-approval when enabled.
 */
export function verifyMakerCheckerApproval(params: {
  makerCheckerEnabled: boolean;
  requesterId: string;
  approverId: string;
  approverRole: UserRole;
}): { ok: true } | { ok: false; status: number; error: string; message: string } {
  const privileged = ['OWNER', 'MANAGER', 'PLATFORM_ADMIN', 'ACCOUNTANT'].includes(params.approverRole);
  if (!privileged) {
    return {
      ok: false,
      status: 403,
      error: 'APPROVER_ROLE_INSUFFICIENT',
      message: 'Supervisor, Manager, or Owner authorization is required.',
    };
  }
  if (params.makerCheckerEnabled && params.requesterId && params.approverId && params.requesterId === params.approverId) {
    return {
      ok: false,
      status: 403,
      error: 'SELF_APPROVAL_DENIED',
      message: 'Maker-checker policy prohibits self-approval. A different Manager or Owner must approve.',
    };
  }
  return { ok: true };
}

/**
 * Record a blind count declaration (and versioned recounts).
 * Recounts (version > 1) require supervisor approval.
 */
export function recordBlindCountDeclaration(
  extState: TenantShiftExtensionState,
  params: {
    shiftId: string;
    denominations: Record<string, number>;
    countedCashPaisa: number;
    declaredBy: string;
    declaredByRole: UserRole;
    supervisorApprovedBy?: string;
  }
): { ok: true; declaration: DenominationDeclaration } | { ok: false; status: number; error: string; message: string } {
  const list = extState.declarationsByShiftId[params.shiftId] || [];
  const nextVersion = list.length + 1;
  if (nextVersion > 1 && !params.supervisorApprovedBy) {
    return {
      ok: false,
      status: 403,
      error: 'RECOUNT_APPROVAL_REQUIRED',
      message: `Recount #${nextVersion} requires supervisor or manager approval.`,
    };
  }
  const declaration: DenominationDeclaration = {
    recountVersion: nextVersion,
    denominations: params.denominations,
    countedCashPaisa: Math.max(0, Math.round(params.countedCashPaisa)),
    declaredBy: params.declaredBy,
    declaredByRole: params.declaredByRole,
    declaredAt: new Date().toISOString(),
    supervisorApprovedBy: params.supervisorApprovedBy,
    supervisorApprovedAt: params.supervisorApprovedBy ? new Date().toISOString() : undefined,
  };
  list.push(declaration);
  extState.declarationsByShiftId[params.shiftId] = list;
  return { ok: true, declaration };
}

/**
 * Builds balanced double-entry journal lines for Foodpanda / aggregator settlement clearing:
 *   Dr Bank/Clearing (1020) = netSettlementPaisa (e.g. 85)
 *   Dr Aggregator Commission Expense (5201) = commissionPaisa (e.g. 15)
 *   Cr Aggregator Receivable Clearing (1205) = grossPaisa (e.g. 100)
 * Never records new sales revenue!
 */
export function buildFoodpandaSettlementJournalLines(params: {
  grossPaisa: number;
  commissionPaisa: number;
  netSettlementPaisa: number;
}): { ok: true; lines: JournalLine[] } | { ok: false; error: string; message: string } {
  const g = Math.round(params.grossPaisa);
  const c = Math.round(params.commissionPaisa);
  const n = Math.round(params.netSettlementPaisa);
  if (g <= 0 || c < 0 || n < 0 || c + n !== g) {
    return {
      ok: false,
      error: 'INVALID_SETTLEMENT_MATH',
      message: `Aggregator settlement must balance: commission (${c}) + net (${n}) !== gross (${g}).`,
    };
  }
  const lines: JournalLine[] = [];
  if (n > 0) {
    lines.push({ accountCode: '1020', accountName: 'Digital & Bank Clearing', debitPaisa: n, creditPaisa: 0 });
  }
  if (c > 0) {
    lines.push({ accountCode: '5201', accountName: 'Aggregator Commission Expense', debitPaisa: c, creditPaisa: 0 });
  }
  lines.push({ accountCode: '1205', accountName: 'Aggregator Receivable Clearing', debitPaisa: 0, creditPaisa: g });
  return { ok: true, lines };
}

/**
 * Builds balanced opening float funding journal when openingFloatPaisa > 0.
 * Zero float returns empty lines (no posting).
 */
export function buildOpeningFloatJournalLines(params: {
  openingFloatPaisa: number;
  fundingSource?: 'SAFE' | 'BANK' | 'OWNER' | 'RETAINED_COUNTER';
}): { ok: true; lines: JournalLine[] } | { ok: false; error: string; message: string } {
  const amt = Math.round(params.openingFloatPaisa);
  if (amt === 0) return { ok: true, lines: [] };
  if (amt < 0) return { ok: false, error: 'INVALID_FLOAT', message: 'Opening float cannot be negative.' };
  if (!params.fundingSource) {
    return {
      ok: false,
      error: 'OPENING_FUNDING_SOURCE_REQUIRED',
      message: 'Nonzero opening float requires a documented funding source (SAFE, BANK, OWNER, or RETAINED_COUNTER).',
    };
  }
  if (params.fundingSource === 'RETAINED_COUNTER') {
    // Already held in 1001 from prior shift's retained counter float — no duplicate float posting!
    return { ok: true, lines: [] };
  }
  const creditMap: Record<'SAFE' | 'BANK' | 'OWNER', { code: string; name: string }> = {
    SAFE: { code: '1002', name: 'Cash in Safe' },
    BANK: { code: '1020', name: 'Digital & Bank Clearing' },
    OWNER: { code: '3000', name: 'Owner Capital & Retained Earnings' },
  };
  const src = creditMap[params.fundingSource];
  return {
    ok: true,
    lines: [
      { accountCode: '1001', accountName: 'Cash in Till Drawer', debitPaisa: amt, creditPaisa: 0 },
      { accountCode: src.code, accountName: src.name, debitPaisa: 0, creditPaisa: amt },
    ],
  };
}

/**
 * Tender reconciliation for Card, Raast, Foodpanda, JazzCash, EasyPaisa.
 */
export function reconcileShiftTender(
  extState: TenantShiftExtensionState,
  params: {
    shiftId: string;
    method: 'CARD' | 'RAAST' | 'FOODPANDA' | 'JAZZCASH' | 'EASYPAISA';
    expectedPaisa: number;
    declaredPaisa: number;
    commissionPaisa?: number;
    netSettlementPaisa?: number;
    settlementRef?: string;
    journalId?: string;
    reconciledBy: string;
  }
): TenderReconciliationItem {
  const expectedPaisa = Math.max(0, Math.round(params.expectedPaisa));
  const declaredPaisa = Math.max(0, Math.round(params.declaredPaisa));
  const item: TenderReconciliationItem = {
    method: params.method,
    expectedPaisa,
    declaredPaisa,
    variancePaisa: declaredPaisa - expectedPaisa,
    commissionPaisa: params.commissionPaisa !== undefined ? Math.max(0, Math.round(params.commissionPaisa)) : undefined,
    netSettlementPaisa: params.netSettlementPaisa !== undefined ? Math.max(0, Math.round(params.netSettlementPaisa)) : undefined,
    settlementRef: params.settlementRef?.trim() || undefined,
    journalId: params.journalId,
    reconciledBy: params.reconciledBy,
    reconciledAt: new Date().toISOString(),
  };
  const list = extState.reconciliationsByShiftId[params.shiftId] || [];
  const idx = list.findIndex((x) => x.method === params.method);
  if (idx >= 0) list[idx] = item;
  else list.push(item);
  extState.reconciliationsByShiftId[params.shiftId] = list;
  return item;
}

/**
 * Repeatable non-sealing X-Read snapshot generator.
 */
export function createXReadSnapshot(
  extState: TenantShiftExtensionState,
  params: {
    shift: ShiftState;
    branchId: string;
    orders: Order[];
    generatedBy: string;
    generatedRole: UserRole;
  }
): XReadSnapshot {
  const list = extState.xReadSnapshotsByShiftId[params.shift.id] || [];
  const readNumber = list.length + 1;
  const summary = computeShiftFinancialSummary({ shift: params.shift, orders: params.orders });
  const snap: XReadSnapshot = {
    id: `xread-${params.shift.id}-${readNumber}`,
    shiftId: params.shift.id,
    shiftNumber: params.shift.shiftNumber,
    branchId: params.branchId,
    readNumber,
    generatedAt: new Date().toISOString(),
    generatedBy: params.generatedBy,
    generatedRole: params.generatedRole,
    nonSealing: true,
    summary,
  };
  list.push(snap);
  extState.xReadSnapshotsByShiftId[params.shift.id] = list;
  return snap;
}

/**
 * Explicit audited Z-reprint: never creates a new seal or journal.
 */
export function recordZReportReprint(
  extState: TenantShiftExtensionState,
  params: {
    shiftId: string;
    reprintedBy: string;
    reprintedRole: UserRole;
    reason: string;
  }
): ZReprintAuditEntry {
  const list = extState.zReprintsByShiftId[params.shiftId] || [];
  const entry: ZReprintAuditEntry = {
    copyNumber: list.length + 1,
    reprintedBy: params.reprintedBy,
    reprintedRole: params.reprintedRole,
    reprintedAt: new Date().toISOString(),
    reason: params.reason.trim() || 'Audited Z-Report Copy Reprint',
    printerRoute: 'USB_COM_ONLY',
  };
  list.push(entry);
  extState.zReprintsByShiftId[params.shiftId] = list;
  return entry;
}

/**
 * Resolves the business date (YYYY-MM-DD) for an ISO timestamp given a branch
 * timezone and cutoff time (e.g. "04:00" across midnight).
 * Example: 2026-12-19T01:30:00+05:00 with cutoff "04:00" -> business date "2026-12-18".
 */
export function resolveBusinessDate(isoTimestamp: string, timezone = 'Asia/Karachi', cutoffTime = '04:00'): string {
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) {
    throw new Error(`INVALID_TIMESTAMP: ${isoTimestamp}`);
  }
  const [cutH, cutM] = cutoffTime.split(':').map((x) => Math.max(0, parseInt(x, 10) || 0));
  const cutMinutes = cutH * 60 + cutM;

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(dt);

  const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
  const y = Number(get('year'));
  const m = Number(get('month'));
  const d = Number(get('day'));
  const h = Number(get('hour')) % 24;
  const min = Number(get('minute'));
  const localMinutes = h * 60 + min;

  const baseUtc = Date.UTC(y, m - 1, d);
  const adjustedUtc = localMinutes < cutMinutes ? baseUtc - 24 * 60 * 60 * 1000 : baseUtc;
  const res = new Date(adjustedUtc);
  const ry = res.getUTCFullYear();
  const rm = String(res.getUTCMonth() + 1).padStart(2, '0');
  const rd = String(res.getUTCDate()).padStart(2, '0');
  return `${ry}-${rm}-${rd}`;
}

/**
 * Evaluates business-day auto-close at cutoff.
 * NEVER fabricates counts or force-seals: creates an explicit review task
 * whenever blockers, missing blind count, or missing approval exist.
 */
export function evaluateBusinessDayAutoClose(
  extState: TenantShiftExtensionState,
  params: {
    branchId: string;
    currentShift: ShiftState | null;
    nowIso: string;
    blockers: PreCloseBlocker[];
    hasSupervisorApproval?: boolean;
  }
): { action: 'NO_OPEN_SHIFT' | 'BEFORE_CUTOFF' | 'REVIEW_TASK_CREATED' | 'READY_FOR_CLOSE'; task?: AutoCloseReviewTask } {
  const { currentShift, nowIso, blockers, branchId } = params;
  if (!currentShift || currentShift.status !== 'OPEN') {
    return { action: 'NO_OPEN_SHIFT' };
  }
  const cfg = extState.businessDayConfig;
  const openedBizDate = resolveBusinessDate(currentShift.openedAt, cfg.timezone, cfg.cutoffTime);
  const nowBizDate = resolveBusinessDate(nowIso, cfg.timezone, cfg.cutoffTime);

  if (nowBizDate <= openedBizDate) {
    return { action: 'BEFORE_CUTOFF' };
  }

  const reasons: string[] = [];
  if (blockers.length > 0) {
    reasons.push(...blockers.map((b) => `${b.code}: ${b.message}`));
  }
  const declarations = extState.declarationsByShiftId[currentShift.id] || [];
  if (declarations.length === 0) {
    reasons.push('MISSING_BLIND_COUNT: Closing denomination count has not been declared. Auto-close never fabricates counts.');
  }
  if (!params.hasSupervisorApproval) {
    reasons.push('MISSING_MANAGER_APPROVAL: Supervisor approval required before sealing past business-day cut-off.');
  }

  if (reasons.length > 0) {
    const existing = extState.reviewTasks.find(
      (t) => t.shiftId === currentShift.id && t.businessDate === openedBizDate && t.status === 'NEEDS_REVIEW'
    );
    if (existing) {
      existing.reasons = reasons;
      return { action: 'REVIEW_TASK_CREATED', task: existing };
    }
    const task: AutoCloseReviewTask = {
      id: `autoclose-review-${currentShift.id}-${openedBizDate}`,
      businessDate: openedBizDate,
      branchId,
      shiftId: currentShift.id,
      shiftNumber: currentShift.shiftNumber,
      status: 'NEEDS_REVIEW',
      reasons,
      createdAt: nowIso,
    };
    extState.reviewTasks.push(task);
    return { action: 'REVIEW_TASK_CREATED', task };
  }

  return { action: 'READY_FOR_CLOSE' };
}

/**
 * Multi-shift Business-Day Summary:
 * Aggregates distinct sealed shifts matching businessDate and discloses any
 * open shifts separately (never mixing unsealed totals into sealed totals).
 */
export function buildBusinessDaySummary(params: {
  businessDate: string;
  branchId: string;
  zReports: ZReportSnapshot[];
  openShifts: ShiftState[];
  extState: TenantShiftExtensionState;
}): BusinessDaySummary {
  const { businessDate, branchId, zReports, openShifts, extState } = params;
  const cfg = extState.businessDayConfig;

  const seenShiftIds = new Set<string>();
  const sealedShifts: BusinessDaySummary['sealedShifts'] = [];

  for (const z of zReports) {
    const zBizDate = (z as any).businessDate || resolveBusinessDate(z.openedAt || z.closedAt, cfg.timezone, cfg.cutoffTime);
    if (zBizDate !== businessDate) continue;
    const shiftKey = `shift-${z.shiftNumber}`;
    if (seenShiftIds.has(shiftKey)) continue;
    seenShiftIds.add(shiftKey);

    const grossBeforeRefund = (z as any).grossSalesBeforeRefundPaisa ?? z.grossSalesPaisa;
    const refundsTotal = (z as any).refundsTotalPaisa ?? 0;
    const netAfterRefund = (z as any).netSalesAfterRefundPaisa ?? (grossBeforeRefund - refundsTotal);
    const serviceCharge = (z as any).serviceChargePaisa ?? 0;

    sealedShifts.push({
      shiftId: shiftKey,
      shiftNumber: z.shiftNumber,
      cashierName: z.cashierName,
      drawerName: z.drawerName || z.tillName,
      openedAt: z.openedAt,
      closedAt: z.closedAt,
      grossSalesBeforeRefundPaisa: grossBeforeRefund,
      refundsTotalPaisa: refundsTotal,
      netSalesAfterRefundPaisa: netAfterRefund,
      serviceChargePaisa: serviceCharge,
      taxPaisa: z.taxPaisa,
      cashSalesPaisa: z.cashSalesPaisa,
      digitalSalesPaisa: z.digitalSalesPaisa,
      expectedCashPaisa: z.expectedCashPaisa,
      countedCashPaisa: z.countedCashPaisa,
      variancePaisa: z.variancePaisa,
      noSaleCount: z.noSaleCount || 0,
    });
  }

  const combinedSealedTotals = sealedShifts.reduce(
    (acc, s) => ({
      grossSalesBeforeRefundPaisa: acc.grossSalesBeforeRefundPaisa + s.grossSalesBeforeRefundPaisa,
      refundsTotalPaisa: acc.refundsTotalPaisa + s.refundsTotalPaisa,
      netSalesAfterRefundPaisa: acc.netSalesAfterRefundPaisa + s.netSalesAfterRefundPaisa,
      serviceChargePaisa: acc.serviceChargePaisa + s.serviceChargePaisa,
      taxPaisa: acc.taxPaisa + s.taxPaisa,
      cashSalesPaisa: acc.cashSalesPaisa + s.cashSalesPaisa,
      digitalSalesPaisa: acc.digitalSalesPaisa + s.digitalSalesPaisa,
      variancePaisa: acc.variancePaisa + s.variancePaisa,
      orderCount: acc.orderCount + (zReports.find((z) => z.shiftNumber === s.shiftNumber)?.orderCount || 0),
    }),
    {
      grossSalesBeforeRefundPaisa: 0,
      refundsTotalPaisa: 0,
      netSalesAfterRefundPaisa: 0,
      serviceChargePaisa: 0,
      taxPaisa: 0,
      cashSalesPaisa: 0,
      digitalSalesPaisa: 0,
      variancePaisa: 0,
      orderCount: 0,
    }
  );

  const openShiftsDisclosedSeparately = openShifts
    .filter((s) => s.status === 'OPEN' && resolveBusinessDate(s.openedAt, cfg.timezone, cfg.cutoffTime) === businessDate)
    .map((s) => ({
      shiftId: s.id,
      shiftNumber: s.shiftNumber,
      cashierName: s.cashierName,
      drawerName: s.drawerName || s.tillName,
      openedAt: s.openedAt,
      status: extState.provisionalClosedShiftIds[s.id] ? 'PROVISIONAL_CLOSED' : s.status,
      provisionalClose: Boolean(extState.provisionalClosedShiftIds[s.id]),
    }));

  const reviewTasks = extState.reviewTasks.filter((t) => t.businessDate === businessDate && t.branchId === branchId);
  const hasPendingReview = reviewTasks.some((t) => t.status === 'NEEDS_REVIEW');
  const state: BusinessDaySummary['state'] = hasPendingReview
    ? 'PENDING_REVIEW'
    : openShiftsDisclosedSeparately.length > 0
      ? 'OPEN'
      : 'CLOSED';

  return {
    businessDate,
    branchId,
    timezone: cfg.timezone,
    cutoffTime: cfg.cutoffTime,
    state,
    sealedShiftCount: sealedShifts.length,
    sealedShifts,
    combinedSealedTotals,
    openShiftsDisclosedSeparately,
    reviewTasks,
  };
}

/**
 * Offline Shift Events Sync:
 * - Validates preallocated exclusive drawer lease + authorized branch scope.
 * - Idempotent by eventId (replay never duplicates).
 * - Provisional offline close is NOT final Z until server reconciliation.
 * - Competing leases or conflicting counts create ShiftSyncConflict (PENDING_REVIEW); never silently merge.
 */
export function processOfflineShiftSyncBatch(
  extState: TenantShiftExtensionState,
  params: {
    authorizedBranchId: string;
    events: OfflineShiftSyncEventInput[];
  }
): {
  accepted: Array<{ eventId: string; status: string }>;
  duplicates: string[];
  conflicts: ShiftSyncConflict[];
  rejected: Array<{ eventId: string; error: string; message: string }>;
} {
  const accepted: Array<{ eventId: string; status: string }> = [];
  const duplicates: string[] = [];
  const conflicts: ShiftSyncConflict[] = [];
  const rejected: Array<{ eventId: string; error: string; message: string }> = [];

  for (const ev of params.events) {
    if (!ev.eventId || !ev.leaseId || !ev.deviceId) {
      rejected.push({ eventId: ev.eventId || 'unknown', error: 'INVALID_EVENT', message: 'eventId, deviceId, and leaseId are required.' });
      continue;
    }

    // Idempotent replay check
    if (extState.processedOfflineEventIds[ev.eventId]) {
      duplicates.push(ev.eventId);
      continue;
    }

    // Branch authorization scope check
    if (ev.branchId !== params.authorizedBranchId) {
      rejected.push({
        eventId: ev.eventId,
        error: 'BRANCH_SCOPE_MISMATCH',
        message: `Offline event branch "${ev.branchId}" does not match authorized session branch "${params.authorizedBranchId}".`,
      });
      continue;
    }

    // Preallocated exclusive drawer lease verification (never invent a lease!)
    const lease = extState.drawerLeases.find((l) => l.leaseId === ev.leaseId && l.branchId === params.authorizedBranchId);
    if (!lease || lease.status === 'REVOKED' || lease.status === 'EXPIRED') {
      const conflict: ShiftSyncConflict = {
        id: `conflict-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        eventId: ev.eventId,
        shiftId: ev.shiftId,
        deviceId: ev.deviceId,
        branchId: ev.branchId,
        reason: 'INVALID_OR_UNAVAILABLE_DRAWER_LEASE: Preallocated exclusive drawer lease is missing, expired, or revoked.',
        status: 'PENDING_REVIEW',
        payload: ev.payload,
        createdAt: new Date().toISOString(),
      };
      extState.offlineSyncConflicts.push(conflict);
      conflicts.push(conflict);
      continue;
    }

    if (ev.eventType === 'OFFLINE_PROVISIONAL_CLOSE') {
      const counted = Number(ev.payload.countedCashPaisa);
      const existingProv = extState.provisionalClosedShiftIds[ev.shiftId];
      if (existingProv && existingProv.countedCashPaisa !== counted) {
        const conflict: ShiftSyncConflict = {
          id: `conflict-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          eventId: ev.eventId,
          shiftId: ev.shiftId,
          deviceId: ev.deviceId,
          branchId: ev.branchId,
          reason: `CONFLICTING_OFFLINE_COUNTS: Existing provisional count (${existingProv.countedCashPaisa}) differs from incoming (${counted}). Manual review required; never silently merged.`,
          status: 'PENDING_REVIEW',
          payload: ev.payload,
          createdAt: new Date().toISOString(),
        };
        extState.offlineSyncConflicts.push(conflict);
        conflicts.push(conflict);
        continue;
      }
      extState.provisionalClosedShiftIds[ev.shiftId] = {
        closedAt: ev.occurredAt || new Date().toISOString(),
        countedCashPaisa: Math.max(0, Math.round(counted || 0)),
        deviceId: ev.deviceId,
      };
      extState.processedOfflineEventIds[ev.eventId] = {
        status: 'PROVISIONAL_CLOSED',
        syncedAt: new Date().toISOString(),
        shiftId: ev.shiftId,
      };
      accepted.push({ eventId: ev.eventId, status: 'PROVISIONAL_CLOSED' });
      continue;
    }

    extState.processedOfflineEventIds[ev.eventId] = {
      status: 'SYNCED',
      syncedAt: new Date().toISOString(),
      shiftId: ev.shiftId,
    };
    accepted.push({ eventId: ev.eventId, status: 'SYNCED' });
  }

  return { accepted, duplicates, conflicts, rejected };
}
