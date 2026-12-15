import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';

export type FeedbackChannel = 'DINE_IN_QR' | 'TAKEAWAY' | 'DELIVERY' | 'GOOGLE_MAPS' | 'PHONE';
export type FeedbackSentiment = 'PROMOTER' | 'PASSIVE' | 'DETRACTOR';
export type FeedbackStatus = 'NEW' | 'FOLLOWED_UP' | 'RESOLVED';

export interface GuestFeedbackRecord {
  id: string;
  customerName: string;
  customerPhone: string;
  orderRef: string;
  channel: FeedbackChannel;
  foodRating: number;
  serviceRating: number;
  ambienceRating: number;
  overallRating: number;
  comment: string;
  sentiment: FeedbackSentiment;
  status: FeedbackStatus;
  recoveryVoucherCode?: string;
  recoveryVoucherPaisa?: number;
  resolutionNotes?: string;
  createdAt: string;
}

export interface RecoveryVoucherRecord {
  id: string;
  code: string;
  feedbackId: string;
  customerName: string;
  customerPhone: string;
  amountPaisa: number;
  status: 'ACTIVE' | 'REDEEMED';
  issuedBy: string;
  issuedAt: string;
  redeemedAt?: string;
  redeemedOrderRef?: string;
}

export interface AuditSectionScore {
  section: string;
  maxScore: number;
  score: number;
  notes?: string;
}

export interface MysteryAuditRecord {
  id: string;
  auditDate: string;
  auditorAlias: string;
  shiftLabel: string;
  sections: AuditSectionScore[];
  totalScore: number;
  maxScore: number;
  scorePct: number;
  grade: 'A' | 'B' | 'C' | 'FAIL';
  highlights?: string;
  actionItems?: string;
  createdAt: string;
}

export type TipPoolSplitRule = 'EQUAL' | 'ROLE_WEIGHTED';

export interface TipAllocationRow {
  staffId: string;
  staffName: string;
  role: string;
  weight: number;
  sharePaisa: number;
}

export interface TipPoolBatchRecord {
  id: string;
  batchCode: string;
  periodLabel: string;
  totalPoolPaisa: number;
  rule: TipPoolSplitRule;
  status: 'DRAFT' | 'DISTRIBUTED';
  allocations: TipAllocationRow[];
  journalId?: string;
  createdBy: string;
  createdAt: string;
  distributedAt?: string;
}

export interface TenantGuestExperienceState {
  feedbacks: GuestFeedbackRecord[];
  recoveryVouchers: RecoveryVoucherRecord[];
  audits: MysteryAuditRecord[];
  tipBatches: TipPoolBatchRecord[];
}

const stores = new DurableTenantStore<TenantGuestExperienceState>('guest_experience_tips');

export function getTenantGuestExperienceState(tenantId: string): TenantGuestExperienceState {
  let state = stores.get(tenantId);
  if (!state) {
    state = {
      feedbacks: [],
      recoveryVouchers: [],
      audits: [],
      tipBatches: [],
    };
    stores.set(tenantId, state);
    state = stores.get(tenantId)!;
  }
  return state;
}

function clampRating(n: unknown): number {
  const num = Number(n);
  if (!Number.isFinite(num)) return 3;
  return Math.max(1, Math.min(5, Math.round(num)));
}

export function logGuestFeedback(
  state: TenantGuestExperienceState,
  payload: {
    customerName: string;
    customerPhone?: string;
    orderRef?: string;
    channel?: FeedbackChannel;
    foodRating: number;
    serviceRating: number;
    ambienceRating: number;
    comment?: string;
  }
): { ok: true; feedback: GuestFeedbackRecord } | { ok: false; error: string; message: string } {
  const customerName = String(payload.customerName || '').trim();
  if (!customerName) {
    return { ok: false, error: 'CUSTOMER_REQUIRED', message: 'Customer name is required.' };
  }

  const foodRating = clampRating(payload.foodRating);
  const serviceRating = clampRating(payload.serviceRating);
  const ambienceRating = clampRating(payload.ambienceRating);
  const overallRating = Number(((foodRating + serviceRating + ambienceRating) / 3).toFixed(2));
  const sentiment: FeedbackSentiment =
    overallRating >= 4.2 ? 'PROMOTER' : overallRating >= 3.0 ? 'PASSIVE' : 'DETRACTOR';

  const feedback: GuestFeedbackRecord = {
    id: `fb-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    customerName,
    customerPhone: String(payload.customerPhone || '').trim(),
    orderRef: String(payload.orderRef || 'WALK-IN').trim(),
    channel: payload.channel || 'DINE_IN_QR',
    foodRating,
    serviceRating,
    ambienceRating,
    overallRating,
    comment: String(payload.comment || '').trim(),
    sentiment,
    status: sentiment === 'DETRACTOR' ? 'NEW' : 'RESOLVED',
    createdAt: new Date().toISOString(),
  };

  state.feedbacks.unshift(feedback);
  return { ok: true, feedback };
}

export function issueServiceRecoveryVoucher(
  state: TenantGuestExperienceState,
  feedbackId: string,
  payload: {
    amountPaisa: number;
    resolutionNotes: string;
    issuedBy: string;
  }
): { ok: true; voucher: RecoveryVoucherRecord; feedback: GuestFeedbackRecord } | { ok: false; error: string; message: string } {
  const fb = state.feedbacks.find((f) => f.id === feedbackId);
  if (!fb) return { ok: false, error: 'FEEDBACK_NOT_FOUND', message: 'Guest feedback record not found.' };
  if (fb.recoveryVoucherCode) {
    return { ok: false, error: 'VOUCHER_ALREADY_ISSUED', message: 'A recovery voucher was already issued for this feedback.' };
  }

  const amountPaisa = Math.round(Number(payload.amountPaisa) || 0);
  if (amountPaisa <= 0 || amountPaisa > 1_000_000) {
    return {
      ok: false,
      error: 'INVALID_VOUCHER_AMOUNT',
      message: 'Recovery voucher amount must be between PKR 1 and PKR 10,000.',
    };
  }

  const code = `REC-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const voucher: RecoveryVoucherRecord = {
    id: `rv-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    code,
    feedbackId: fb.id,
    customerName: fb.customerName,
    customerPhone: fb.customerPhone,
    amountPaisa,
    status: 'ACTIVE',
    issuedBy: payload.issuedBy || 'Manager',
    issuedAt: new Date().toISOString(),
  };

  fb.status = 'RESOLVED';
  fb.recoveryVoucherCode = code;
  fb.recoveryVoucherPaisa = amountPaisa;
  fb.resolutionNotes = String(payload.resolutionNotes || 'Apology & recovery voucher issued').trim();

  state.recoveryVouchers.unshift(voucher);
  return { ok: true, voucher, feedback: fb };
}

export function redeemRecoveryVoucher(
  state: TenantGuestExperienceState,
  code: string,
  orderRef?: string
): { ok: true; voucher: RecoveryVoucherRecord } | { ok: false; error: string; message: string } {
  const normalized = String(code || '').trim().toUpperCase();
  const voucher = state.recoveryVouchers.find((v) => v.code === normalized);
  if (!voucher) {
    return { ok: false, error: 'VOUCHER_NOT_FOUND', message: 'Recovery voucher code not found.' };
  }
  if (voucher.status === 'REDEEMED') {
    return { ok: false, error: 'VOUCHER_ALREADY_REDEEMED', message: 'This recovery voucher has already been redeemed.' };
  }

  voucher.status = 'REDEEMED';
  voucher.redeemedAt = new Date().toISOString();
  voucher.redeemedOrderRef = String(orderRef || 'POS-ORDER').trim();
  return { ok: true, voucher };
}

export function recordMysteryAudit(
  state: TenantGuestExperienceState,
  payload: {
    auditDate?: string;
    auditorAlias: string;
    shiftLabel?: string;
    sections: AuditSectionScore[];
    highlights?: string;
    actionItems?: string;
  }
): { ok: true; audit: MysteryAuditRecord } | { ok: false; error: string; message: string } {
  const auditorAlias = String(payload.auditorAlias || '').trim();
  if (!auditorAlias || !Array.isArray(payload.sections) || payload.sections.length === 0) {
    return { ok: false, error: 'INVALID_AUDIT', message: 'Auditor alias and at least one scored section are required.' };
  }

  const sanitizedSections = payload.sections.map((s) => {
    const maxScore = Math.max(1, Math.round(Number(s.maxScore) || 20));
    const score = Math.max(0, Math.min(maxScore, Math.round(Number(s.score) || 0)));
    return {
      section: String(s.section || 'General').trim(),
      maxScore,
      score,
      notes: s.notes ? String(s.notes).trim() : undefined,
    };
  });

  const totalScore = sanitizedSections.reduce((acc, s) => acc + s.score, 0);
  const maxScore = sanitizedSections.reduce((acc, s) => acc + s.maxScore, 0);
  const scorePct = maxScore > 0 ? Math.round((totalScore / maxScore) * 100) : 0;
  const grade: MysteryAuditRecord['grade'] =
    scorePct >= 90 ? 'A' : scorePct >= 80 ? 'B' : scorePct >= 70 ? 'C' : 'FAIL';

  const audit: MysteryAuditRecord = {
    id: `aud-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    auditDate: payload.auditDate && /^\d{4}-\d{2}-\d{2}/.test(payload.auditDate)
      ? payload.auditDate.slice(0, 10)
      : new Date().toISOString().slice(0, 10),
    auditorAlias,
    shiftLabel: String(payload.shiftLabel || 'Dinner Peak').trim(),
    sections: sanitizedSections,
    totalScore,
    maxScore,
    scorePct,
    grade,
    highlights: payload.highlights ? String(payload.highlights).trim() : undefined,
    actionItems: payload.actionItems ? String(payload.actionItems).trim() : undefined,
    createdAt: new Date().toISOString(),
  };

  state.audits.unshift(audit);
  return { ok: true, audit };
}

function getRoleWeight(role: string): number {
  const r = role.toUpperCase();
  if (r.includes('WAITER') || r.includes('SERVER') || r.includes('CAPTAIN')) return 3;
  if (r.includes('CHEF') || r.includes('KITCHEN') || r.includes('KDS')) return 2;
  return 1;
}

export function createTipPoolBatch(
  state: TenantGuestExperienceState,
  db: RektrsDatabase,
  payload: {
    periodLabel: string;
    totalPoolPaisa: number;
    rule: TipPoolSplitRule;
    staffIds?: string[];
    createdBy: string;
  }
): { ok: true; batch: TipPoolBatchRecord } | { ok: false; error: string; message: string } {
  const totalPoolPaisa = Math.round(Number(payload.totalPoolPaisa) || 0);
  const periodLabel = String(payload.periodLabel || '').trim();
  if (!periodLabel || totalPoolPaisa <= 0) {
    return { ok: false, error: 'INVALID_TIP_POOL', message: 'Period label and positive totalPoolPaisa are required.' };
  }

  let eligible = [...db.staff];
  if (Array.isArray(payload.staffIds) && payload.staffIds.length > 0) {
    const idSet = new Set(payload.staffIds);
    eligible = eligible.filter((s) => idSet.has(s.id));
  }
  if (eligible.length === 0) {
    return { ok: false, error: 'NO_ELIGIBLE_STAFF', message: 'No active staff members selected for tip pool.' };
  }

  const rule: TipPoolSplitRule = payload.rule === 'ROLE_WEIGHTED' ? 'ROLE_WEIGHTED' : 'EQUAL';
  const weighted = eligible.map((s) => ({
    staffId: s.id,
    staffName: s.name,
    role: s.role,
    weight: rule === 'ROLE_WEIGHTED' ? getRoleWeight(s.role) : 1,
  }));

  const totalWeight = weighted.reduce((acc, w) => acc + w.weight, 0);
  let distributedSum = 0;
  const allocations: TipAllocationRow[] = weighted.map((w) => {
    const sharePaisa = Math.floor((totalPoolPaisa * w.weight) / totalWeight);
    distributedSum += sharePaisa;
    return { ...w, sharePaisa };
  });

  // Deterministic 1-paisa remainder allocation so sum(sharePaisa) === totalPoolPaisa
  let remainder = totalPoolPaisa - distributedSum;
  for (let i = 0; i < allocations.length && remainder > 0; i++) {
    allocations[i]!.sharePaisa += 1;
    remainder -= 1;
  }

  const batch: TipPoolBatchRecord = {
    id: `tip-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    batchCode: `TIP-${String(state.tipBatches.length + 101)}`,
    periodLabel,
    totalPoolPaisa,
    rule,
    status: 'DRAFT',
    allocations,
    createdBy: payload.createdBy || 'Manager',
    createdAt: new Date().toISOString(),
  };

  state.tipBatches.unshift(batch);
  return { ok: true, batch };
}

export function distributeTipPoolBatch(
  state: TenantGuestExperienceState,
  db: RektrsDatabase,
  batchId: string
): { ok: true; batch: TipPoolBatchRecord; journalId: string } | { ok: false; error: string; message: string } {
  const batch = state.tipBatches.find((b) => b.id === batchId);
  if (!batch) return { ok: false, error: 'BATCH_NOT_FOUND', message: 'Tip pool batch not found.' };
  if (batch.status === 'DISTRIBUTED') {
    return { ok: false, error: 'ALREADY_DISTRIBUTED', message: 'Tip pool batch has already been distributed.' };
  }

  const journalId = `jrn-tip-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  db.journals.unshift({
    id: journalId,
    ref: batch.batchCode,
    sourceModule: 'TIP_POOL_PAYOUT',
    createdAt: new Date().toISOString(),
    description: `Staff Tip-Pool Payout (${batch.periodLabel}, ${batch.allocations.length} staff)`,
    balanced: true,
    lines: [
      {
        accountCode: '2150',
        accountName: 'Staff Tips Payable',
        debitPaisa: batch.totalPoolPaisa,
        creditPaisa: 0,
      },
      {
        accountCode: '1000',
        accountName: 'Cash & Bank',
        debitPaisa: 0,
        creditPaisa: batch.totalPoolPaisa,
      },
    ],
  });

  batch.status = 'DISTRIBUTED';
  batch.journalId = journalId;
  batch.distributedAt = new Date().toISOString();
  return { ok: true, batch, journalId };
}
