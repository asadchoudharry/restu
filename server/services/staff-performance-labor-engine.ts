import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';

export type PerformanceTier = 'TOP_PERFORMER' | 'MEETS_TARGET' | 'COACHING_NEEDED';
export type ShiftSlot = 'MORNING' | 'EVENING' | 'NIGHT';
export type LaborRatioStatus = 'OPTIMAL' | 'ELEVATED' | 'OVERSTAFFED_ALERT';

export interface StaffScorecardRecord {
  id: string;
  branchCode: string;
  periodLabel: string;
  staffName: string;
  roleLabel: string;
  ordersHandled: number;
  totalSalesPaisa: number;
  upsellSalesPaisa: number;
  avgTicketPaisa: number;
  voidCount: number;
  avgGuestRating: number;
  performanceScore: number; // 0..100
  tier: PerformanceTier;
  updatedAt: string;
}

export interface UpsellCommissionPayout {
  id: string;
  voucherNumber: string;
  branchCode: string;
  periodLabel: string;
  staffName: string;
  upsellSalesPaisa: number;
  commissionRatePct: number;
  commissionPaisa: number;
  bonusPaisa: number;
  totalPayoutPaisa: number;
  status: 'PENDING' | 'DISBURSED';
  journalId?: string;
  createdBy: string;
  createdAt: string;
  disbursedBy?: string;
  disbursedAt?: string;
}

export interface ShiftLaborRatioEntry {
  id: string;
  branchCode: string;
  shiftDate: string;
  shiftLabel: ShiftSlot;
  staffOnDutyCount: number;
  laborCostPaisa: number;
  netSalesPaisa: number;
  targetRatioPct: number;
  laborRatioPct: number;
  variancePct: number;
  status: LaborRatioStatus;
  createdAt: string;
}

export interface TenantStaffPerformanceState {
  scorecards: StaffScorecardRecord[];
  commissions: UpsellCommissionPayout[];
  laborRatios: ShiftLaborRatioEntry[];
}

const stores = new DurableTenantStore<TenantStaffPerformanceState>('staff_performance_labor');

export function getTenantStaffPerformanceState(tenantId: string): TenantStaffPerformanceState {
  let state = stores.get(tenantId);
  if (!state) {
    state = {
      scorecards: [],
      commissions: [],
      laborRatios: [],
    };
    stores.set(tenantId, state);
    state = stores.get(tenantId)!;
  }
  return state;
}

export function upsertStaffScorecard(
  state: TenantStaffPerformanceState,
  payload: {
    branchCode: string;
    periodLabel: string;
    staffName: string;
    roleLabel?: string;
    ordersHandled: number;
    totalSalesPaisa: number;
    upsellSalesPaisa?: number;
    voidCount?: number;
    avgGuestRating?: number;
  }
): { ok: true; scorecard: StaffScorecardRecord } | { ok: false; error: string; message: string } {
  const branchCode = String(payload.branchCode || '').trim().toUpperCase();
  const periodLabel = String(payload.periodLabel || '').trim();
  const staffName = String(payload.staffName || '').trim();
  const ordersHandled = Math.max(0, Math.floor(Number(payload.ordersHandled) || 0));
  const totalSalesPaisa = Math.max(0, Math.round(Number(payload.totalSalesPaisa) || 0));
  const upsellSalesPaisa = Math.max(0, Math.round(Number(payload.upsellSalesPaisa) || 0));
  const voidCount = Math.max(0, Math.floor(Number(payload.voidCount) || 0));
  const avgGuestRating = Math.min(5, Math.max(1, Number(payload.avgGuestRating ?? 4.5) || 4.5));

  if (!branchCode || !periodLabel || !staffName || ordersHandled <= 0) {
    return {
      ok: false,
      error: 'INVALID_SCORECARD',
      message: 'branchCode, periodLabel, staffName, and positive ordersHandled are required.',
    };
  }

  const avgTicketPaisa = Math.round(totalSalesPaisa / ordersHandled);
  const upsellSharePct = totalSalesPaisa > 0 ? Math.min(30, (upsellSalesPaisa / totalSalesPaisa) * 100) : 0;
  const ratingPoints = (avgGuestRating / 5) * 50; // max 50
  const upsellPoints = (upsellSharePct / 30) * 30; // max 30
  const volumePoints = Math.min(20, (ordersHandled / 100) * 20); // max 20
  const voidPenalty = Math.min(25, voidCount * 3);
  const performanceScore = Math.max(0, Math.min(100, Math.round(ratingPoints + upsellPoints + volumePoints - voidPenalty)));

  const tier: PerformanceTier =
    performanceScore >= 85 ? 'TOP_PERFORMER' : performanceScore >= 65 ? 'MEETS_TARGET' : 'COACHING_NEEDED';

  const existing = state.scorecards.find(
    (s) => s.branchCode === branchCode && s.periodLabel === periodLabel && s.staffName.toLowerCase() === staffName.toLowerCase()
  );
  if (existing) {
    existing.roleLabel = String(payload.roleLabel || existing.roleLabel).trim();
    existing.ordersHandled = ordersHandled;
    existing.totalSalesPaisa = totalSalesPaisa;
    existing.upsellSalesPaisa = upsellSalesPaisa;
    existing.avgTicketPaisa = avgTicketPaisa;
    existing.voidCount = voidCount;
    existing.avgGuestRating = Number(avgGuestRating.toFixed(1));
    existing.performanceScore = performanceScore;
    existing.tier = tier;
    existing.updatedAt = new Date().toISOString();
    return { ok: true, scorecard: existing };
  }

  const scorecard: StaffScorecardRecord = {
    id: `scr-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    branchCode,
    periodLabel,
    staffName,
    roleLabel: String(payload.roleLabel || 'Server / Cashier').trim(),
    ordersHandled,
    totalSalesPaisa,
    upsellSalesPaisa,
    avgTicketPaisa,
    voidCount,
    avgGuestRating: Number(avgGuestRating.toFixed(1)),
    performanceScore,
    tier,
    updatedAt: new Date().toISOString(),
  };

  state.scorecards.unshift(scorecard);
  return { ok: true, scorecard };
}

export function createUpsellCommissionPayout(
  state: TenantStaffPerformanceState,
  payload: {
    branchCode: string;
    periodLabel: string;
    staffName: string;
    upsellSalesPaisa: number;
    commissionRatePct: number;
    bonusPaisa?: number;
    createdBy: string;
  }
): { ok: true; payout: UpsellCommissionPayout } | { ok: false; error: string; message: string } {
  const branchCode = String(payload.branchCode || '').trim().toUpperCase();
  const periodLabel = String(payload.periodLabel || '').trim();
  const staffName = String(payload.staffName || '').trim();
  const upsellSalesPaisa = Math.round(Number(payload.upsellSalesPaisa) || 0);
  const commissionRatePct = Number(payload.commissionRatePct);
  const bonusPaisa = Math.max(0, Math.round(Number(payload.bonusPaisa) || 0));

  if (
    !branchCode ||
    !periodLabel ||
    !staffName ||
    upsellSalesPaisa <= 0 ||
    !Number.isFinite(commissionRatePct) ||
    commissionRatePct <= 0 ||
    commissionRatePct > 50
  ) {
    return {
      ok: false,
      error: 'INVALID_COMMISSION',
      message: 'branchCode, periodLabel, staffName, positive upsellSalesPaisa, and commissionRatePct (0-50%) are required.',
    };
  }

  const commissionPaisa = Math.round((upsellSalesPaisa * commissionRatePct) / 100);
  const totalPayoutPaisa = commissionPaisa + bonusPaisa;

  const payout: UpsellCommissionPayout = {
    id: `cms-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    voucherNumber: `INC-${String(state.commissions.length + 101)}`,
    branchCode,
    periodLabel,
    staffName,
    upsellSalesPaisa,
    commissionRatePct: Number(commissionRatePct.toFixed(2)),
    commissionPaisa,
    bonusPaisa,
    totalPayoutPaisa,
    status: 'PENDING',
    createdBy: payload.createdBy || 'Manager',
    createdAt: new Date().toISOString(),
  };

  state.commissions.unshift(payout);
  return { ok: true, payout };
}

export function disburseUpsellCommission(
  state: TenantStaffPerformanceState,
  db: RektrsDatabase,
  payoutId: string,
  disbursedBy: string
): { ok: true; payout: UpsellCommissionPayout; journalId: string } | { ok: false; error: string; message: string } {
  const payout = state.commissions.find((c) => c.id === payoutId);
  if (!payout) return { ok: false, error: 'PAYOUT_NOT_FOUND', message: 'Commission payout not found.' };
  if (payout.status === 'DISBURSED') {
    return { ok: false, error: 'ALREADY_DISBURSED', message: 'Commission payout is already disbursed.' };
  }

  const journalId = `jrn-inc-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  db.journals.unshift({
    id: journalId,
    ref: payout.voucherNumber,
    sourceModule: 'STAFF_COMMISSION',
    createdAt: new Date().toISOString(),
    description: `Upsell Incentive Payout ${payout.voucherNumber} (${payout.staffName}, ${payout.branchCode} ${payout.periodLabel})`,
    balanced: true,
    lines: [
      {
        accountCode: '5210',
        accountName: 'Staff Incentives & Sales Commissions',
        debitPaisa: payout.totalPayoutPaisa,
        creditPaisa: 0,
      },
      {
        accountCode: '1000',
        accountName: 'Cash in Hand / Payroll Clearing',
        debitPaisa: 0,
        creditPaisa: payout.totalPayoutPaisa,
      },
    ],
  });

  payout.status = 'DISBURSED';
  payout.journalId = journalId;
  payout.disbursedBy = disbursedBy || 'Owner';
  payout.disbursedAt = new Date().toISOString();

  return { ok: true, payout, journalId };
}

export function recordShiftLaborRatio(
  state: TenantStaffPerformanceState,
  payload: {
    branchCode: string;
    shiftDate?: string;
    shiftLabel?: ShiftSlot;
    staffOnDutyCount: number;
    laborCostPaisa: number;
    netSalesPaisa: number;
    targetRatioPct?: number;
  }
): { ok: true; entry: ShiftLaborRatioEntry } | { ok: false; error: string; message: string } {
  const branchCode = String(payload.branchCode || '').trim().toUpperCase();
  const staffOnDutyCount = Math.floor(Number(payload.staffOnDutyCount) || 0);
  const laborCostPaisa = Math.round(Number(payload.laborCostPaisa) || 0);
  const netSalesPaisa = Math.round(Number(payload.netSalesPaisa) || 0);
  const targetRatioPct = Math.min(80, Math.max(5, Number(payload.targetRatioPct ?? 22) || 22));

  if (!branchCode || staffOnDutyCount <= 0 || laborCostPaisa <= 0 || netSalesPaisa < 0) {
    return {
      ok: false,
      error: 'INVALID_LABOR_RATIO',
      message: 'branchCode, positive staffOnDutyCount, positive laborCostPaisa, and non-negative netSalesPaisa are required.',
    };
  }

  const validSlots: ShiftSlot[] = ['MORNING', 'EVENING', 'NIGHT'];
  const shiftLabel: ShiftSlot = validSlots.includes(payload.shiftLabel as ShiftSlot)
    ? (payload.shiftLabel as ShiftSlot)
    : 'EVENING';

  const laborRatioPct = netSalesPaisa > 0 ? Number(((laborCostPaisa / netSalesPaisa) * 100).toFixed(1)) : 100;
  const variancePct = Number((laborRatioPct - targetRatioPct).toFixed(1));
  const status: LaborRatioStatus =
    laborRatioPct <= targetRatioPct
      ? 'OPTIMAL'
      : laborRatioPct <= targetRatioPct + 5
        ? 'ELEVATED'
        : 'OVERSTAFFED_ALERT';

  const entry: ShiftLaborRatioEntry = {
    id: `lbr-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    branchCode,
    shiftDate: payload.shiftDate && /^\d{4}-\d{2}-\d{2}/.test(payload.shiftDate)
      ? payload.shiftDate.slice(0, 10)
      : new Date().toISOString().slice(0, 10),
    shiftLabel,
    staffOnDutyCount,
    laborCostPaisa,
    netSalesPaisa,
    targetRatioPct,
    laborRatioPct,
    variancePct,
    status,
    createdAt: new Date().toISOString(),
  };

  state.laborRatios.unshift(entry);
  return { ok: true, entry };
}
