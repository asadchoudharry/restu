import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';

export type ShiftLabel = 'MORNING' | 'EVENING' | 'NIGHT';
export type HandoverAuditSeverity = 'EXACT' | 'MINOR_VARIANCE' | 'AUDIT_REQUIRED';
export type HandoverStatus = 'PENDING_SIGNOFF' | 'APPROVED';

export interface DenominationCounts {
  n5000?: number;
  n1000?: number;
  n500?: number;
  n100?: number;
  n50?: number;
  n20?: number;
  n10?: number;
  coinsPaisa?: number;
}

export interface ShiftHandoverRecord {
  id: string;
  handoverNumber: string;
  branchCode: string;
  terminalLabel: string;
  shiftLabel: ShiftLabel;
  outgoingStaffName: string;
  incomingStaffName: string;
  denominations: Required<DenominationCounts>;
  countedCashPaisa: number;
  expectedCashPaisa: number;
  variancePaisa: number; // counted - expected (- shortage, + overage)
  severity: HandoverAuditSeverity;
  status: HandoverStatus;
  notes?: string;
  approvedBy?: string;
  approvedAt?: string;
  resolutionNote?: string;
  journalId?: string;
  createdAt: string;
}

export type LossAlertCategory =
  | 'CASH_SHORTAGE'
  | 'CASH_OVERAGE'
  | 'EXCESSIVE_VOIDS'
  | 'UNUSUAL_DISCOUNT'
  | 'NO_SALE_DRAWER_OPEN'
  | 'INVENTORY_SHRINKAGE';

export type LossAlertSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface LossPreventionAlert {
  id: string;
  branchCode: string;
  category: LossAlertCategory;
  severity: LossAlertSeverity;
  staffName: string;
  amountAtRiskPaisa: number;
  detail: string;
  status: 'OPEN' | 'RESOLVED';
  sourceHandoverId?: string;
  createdAt: string;
  resolvedBy?: string;
  resolvedAt?: string;
  resolutionAction?: string;
}

export interface WhatsAppDigestDispatch {
  id: string;
  recipientPhone: string;
  channel: 'SENDQON_WHATSAPP';
  status: 'QUEUED_FOR_SENDQON';
  messagePreview: string;
  openAlertsIncluded: number;
  netVariancePaisa: number;
  dispatchedBy: string;
  dispatchedAt: string;
}

export interface TenantShiftAuditState {
  handovers: ShiftHandoverRecord[];
  alerts: LossPreventionAlert[];
  digests: WhatsAppDigestDispatch[];
}

const stores = new DurableTenantStore<TenantShiftAuditState>('shift_handover_audit');

const AUDIT_THRESHOLD_PAISA = 50_000; // PKR 500 variance triggers mandatory audit + LP alert

export function getTenantShiftAuditState(tenantId: string): TenantShiftAuditState {
  let state = stores.get(tenantId);
  if (!state) {
    state = {
      handovers: [],
      alerts: [],
      digests: [],
    };
    stores.set(tenantId, state);
    state = stores.get(tenantId)!;
  }
  return state;
}

export function computeDenominationPaisa(raw: DenominationCounts): {
  normalized: Required<DenominationCounts>;
  totalPaisa: number;
} {
  const clean = (v: unknown) => Math.max(0, Math.floor(Number(v) || 0));
  const normalized: Required<DenominationCounts> = {
    n5000: clean(raw?.n5000),
    n1000: clean(raw?.n1000),
    n500: clean(raw?.n500),
    n100: clean(raw?.n100),
    n50: clean(raw?.n50),
    n20: clean(raw?.n20),
    n10: clean(raw?.n10),
    coinsPaisa: clean(raw?.coinsPaisa),
  };

  const notesPkr =
    normalized.n5000 * 5000 +
    normalized.n1000 * 1000 +
    normalized.n500 * 500 +
    normalized.n100 * 100 +
    normalized.n50 * 50 +
    normalized.n20 * 20 +
    normalized.n10 * 10;

  return {
    normalized,
    totalPaisa: notesPkr * 100 + normalized.coinsPaisa,
  };
}

export function submitBlindShiftHandover(
  state: TenantShiftAuditState,
  payload: {
    branchCode: string;
    terminalLabel?: string;
    shiftLabel?: ShiftLabel;
    outgoingStaffName: string;
    incomingStaffName: string;
    denominations: DenominationCounts;
    expectedCashPaisa: number;
    notes?: string;
  }
): { ok: true; handover: ShiftHandoverRecord; autoAlert?: LossPreventionAlert } | { ok: false; error: string; message: string } {
  const branchCode = String(payload.branchCode || '').trim().toUpperCase();
  const outgoingStaffName = String(payload.outgoingStaffName || '').trim();
  const incomingStaffName = String(payload.incomingStaffName || '').trim();
  const expectedCashPaisa = Math.round(Number(payload.expectedCashPaisa));

  if (!branchCode || !outgoingStaffName || !incomingStaffName || !Number.isFinite(expectedCashPaisa) || expectedCashPaisa < 0) {
    return {
      ok: false,
      error: 'INVALID_HANDOVER',
      message: 'branchCode, outgoingStaffName, incomingStaffName, and non-negative expectedCashPaisa are required.',
    };
  }

  const validShifts: ShiftLabel[] = ['MORNING', 'EVENING', 'NIGHT'];
  const shiftLabel: ShiftLabel = validShifts.includes(payload.shiftLabel as ShiftLabel)
    ? (payload.shiftLabel as ShiftLabel)
    : 'EVENING';

  const { normalized, totalPaisa: countedCashPaisa } = computeDenominationPaisa(payload.denominations || {});
  const variancePaisa = countedCashPaisa - expectedCashPaisa;
  const absVar = Math.abs(variancePaisa);

  const severity: HandoverAuditSeverity =
    absVar === 0 ? 'EXACT' : absVar <= AUDIT_THRESHOLD_PAISA ? 'MINOR_VARIANCE' : 'AUDIT_REQUIRED';

  const handover: ShiftHandoverRecord = {
    id: `shf-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    handoverNumber: `SHF-${String(state.handovers.length + 101)}`,
    branchCode,
    terminalLabel: String(payload.terminalLabel || 'POS Till #1').trim(),
    shiftLabel,
    outgoingStaffName,
    incomingStaffName,
    denominations: normalized,
    countedCashPaisa,
    expectedCashPaisa,
    variancePaisa,
    severity,
    status: 'PENDING_SIGNOFF',
    notes: payload.notes ? String(payload.notes).trim() : undefined,
    createdAt: new Date().toISOString(),
  };

  state.handovers.unshift(handover);

  let autoAlert: LossPreventionAlert | undefined;
  if (severity === 'AUDIT_REQUIRED') {
    const isShortage = variancePaisa < 0;
    autoAlert = {
      id: `lpa-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
      branchCode,
      category: isShortage ? 'CASH_SHORTAGE' : 'CASH_OVERAGE',
      severity: absVar >= 200_000 ? 'CRITICAL' : 'HIGH',
      staffName: outgoingStaffName,
      amountAtRiskPaisa: absVar,
      detail: `${handover.handoverNumber} (${shiftLabel}, ${handover.terminalLabel}): Blind count ${isShortage ? 'shortage' : 'overage'} of PKR ${(absVar / 100).toFixed(2)}.`,
      status: 'OPEN',
      sourceHandoverId: handover.id,
      createdAt: new Date().toISOString(),
    };
    state.alerts.unshift(autoAlert);
  }

  return { ok: true, handover, autoAlert };
}

export function approveShiftHandover(
  state: TenantShiftAuditState,
  db: RektrsDatabase,
  handoverId: string,
  payload: { approvedBy: string; resolutionNote?: string }
): { ok: true; handover: ShiftHandoverRecord; journalId?: string } | { ok: false; error: string; message: string } {
  const handover = state.handovers.find((h) => h.id === handoverId);
  if (!handover) {
    return { ok: false, error: 'HANDOVER_NOT_FOUND', message: 'Shift handover record not found.' };
  }
  if (handover.status === 'APPROVED') {
    return { ok: false, error: 'ALREADY_APPROVED', message: 'Shift handover is already signed off.' };
  }

  let journalId: string | undefined;
  if (handover.variancePaisa !== 0) {
    const absVar = Math.abs(handover.variancePaisa);
    const isShortage = handover.variancePaisa < 0;
    journalId = `jrn-shf-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
    db.journals.unshift({
      id: journalId,
      ref: handover.handoverNumber,
      sourceModule: 'SHIFT_HANDOVER_AUDIT',
      createdAt: new Date().toISOString(),
      description: `Cash Drawer ${isShortage ? 'Shortage' : 'Overage'} (${handover.branchCode} ${handover.shiftLabel}, ${handover.outgoingStaffName})`,
      balanced: true,
      lines: isShortage
        ? [
            {
              accountCode: '5420',
              accountName: 'Cash Over / Short Expense',
              debitPaisa: absVar,
              creditPaisa: 0,
            },
            {
              accountCode: '1000',
              accountName: 'Cash in Hand / POS Drawer',
              debitPaisa: 0,
              creditPaisa: absVar,
            },
          ]
        : [
            {
              accountCode: '1000',
              accountName: 'Cash in Hand / POS Drawer',
              debitPaisa: absVar,
              creditPaisa: 0,
            },
            {
              accountCode: '4910',
              accountName: 'Cash Over / Short Income',
              debitPaisa: 0,
              creditPaisa: absVar,
            },
          ],
    });
  }

  handover.status = 'APPROVED';
  handover.approvedBy = String(payload.approvedBy || 'Manager').trim();
  handover.approvedAt = new Date().toISOString();
  handover.resolutionNote = payload.resolutionNote ? String(payload.resolutionNote).trim() : undefined;
  handover.journalId = journalId;

  return { ok: true, handover, journalId };
}

export function logLossPreventionAlert(
  state: TenantShiftAuditState,
  payload: {
    branchCode: string;
    category: LossAlertCategory;
    severity: LossAlertSeverity;
    staffName: string;
    amountAtRiskPaisa: number;
    detail: string;
  }
): { ok: true; alert: LossPreventionAlert } | { ok: false; error: string; message: string } {
  const validCategories: LossAlertCategory[] = [
    'CASH_SHORTAGE',
    'CASH_OVERAGE',
    'EXCESSIVE_VOIDS',
    'UNUSUAL_DISCOUNT',
    'NO_SALE_DRAWER_OPEN',
    'INVENTORY_SHRINKAGE',
  ];
  const validSeverities: LossAlertSeverity[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

  const branchCode = String(payload.branchCode || '').trim().toUpperCase();
  const staffName = String(payload.staffName || '').trim();
  const detail = String(payload.detail || '').trim();
  const amountAtRiskPaisa = Math.max(0, Math.round(Number(payload.amountAtRiskPaisa) || 0));

  if (!branchCode || !staffName || !detail || !validCategories.includes(payload.category)) {
    return {
      ok: false,
      error: 'INVALID_ALERT',
      message: 'branchCode, valid category, staffName, and detail are required.',
    };
  }

  const alert: LossPreventionAlert = {
    id: `lpa-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    branchCode,
    category: payload.category,
    severity: validSeverities.includes(payload.severity) ? payload.severity : 'MEDIUM',
    staffName,
    amountAtRiskPaisa,
    detail,
    status: 'OPEN',
    createdAt: new Date().toISOString(),
  };

  state.alerts.unshift(alert);
  return { ok: true, alert };
}

export function resolveLossPreventionAlert(
  state: TenantShiftAuditState,
  alertId: string,
  payload: { resolvedBy: string; resolutionAction?: string }
): { ok: true; alert: LossPreventionAlert } | { ok: false; error: string; message: string } {
  const alert = state.alerts.find((a) => a.id === alertId);
  if (!alert) return { ok: false, error: 'ALERT_NOT_FOUND', message: 'Loss prevention alert not found.' };
  if (alert.status === 'RESOLVED') {
    return { ok: false, error: 'ALREADY_RESOLVED', message: 'Alert is already resolved.' };
  }

  alert.status = 'RESOLVED';
  alert.resolvedBy = String(payload.resolvedBy || 'Owner').trim();
  alert.resolvedAt = new Date().toISOString();
  alert.resolutionAction = String(payload.resolutionAction || 'Reviewed with branch manager').trim();

  return { ok: true, alert };
}

export function buildWhatsAppLossPreventionDigest(
  state: TenantShiftAuditState,
  brandName: string
): {
  text: string;
  openAlertsCount: number;
  netVariancePaisa: number;
  totalRiskPaisa: number;
} {
  const openAlerts = state.alerts.filter((a) => a.status === 'OPEN');
  const pendingSignOffs = state.handovers.filter((h) => h.status === 'PENDING_SIGNOFF').length;
  const netVariancePaisa = state.handovers.reduce((sum, h) => sum + h.variancePaisa, 0);
  const totalRiskPaisa = openAlerts.reduce((sum, a) => sum + a.amountAtRiskPaisa, 0);

  const fmtPkr = (p: number) => `PKR ${(p / 100).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const topLines = openAlerts.slice(0, 3).map(
    (a, idx) => `${idx + 1}. [${a.severity}] ${a.branchCode} · ${a.category} (${a.staffName}): ${fmtPkr(a.amountAtRiskPaisa)}`
  );

  const text = [
    `*${brandName} — Loss-Prevention & Shift Audit Digest*`,
    `Shifts Audited: ${state.handovers.length} | Pending Sign-Offs: ${pendingSignOffs}`,
    `Net Drawer Variance: ${netVariancePaisa > 0 ? '+' : ''}${fmtPkr(netVariancePaisa)}`,
    `Open LP Alerts: ${openAlerts.length} | Total Risk: ${fmtPkr(totalRiskPaisa)}`,
    ...(topLines.length ? ['', 'Top Open Alerts:', ...topLines] : ['', 'All clear — koi open loss-prevention alert nahi hai.']),
  ].join('\n');

  return {
    text,
    openAlertsCount: openAlerts.length,
    netVariancePaisa,
    totalRiskPaisa,
  };
}

export function queueWhatsAppLossPreventionDigest(
  state: TenantShiftAuditState,
  payload: { recipientPhone: string; brandName: string; dispatchedBy: string }
): { ok: true; dispatch: WhatsAppDigestDispatch } | { ok: false; error: string; message: string } {
  const cleanedPhone = String(payload.recipientPhone || '').replace(/[\s-]/g, '');
  if (!/^\+?\d{10,15}$/.test(cleanedPhone)) {
    return {
      ok: false,
      error: 'INVALID_PHONE',
      message: 'Valid E.164 or 10-15 digit WhatsApp phone number is required (e.g., +923001234567).',
    };
  }

  const digest = buildWhatsAppLossPreventionDigest(state, payload.brandName || 'Zill Bill Restaurant');
  const dispatch: WhatsAppDigestDispatch = {
    id: `wlp-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    recipientPhone: cleanedPhone.startsWith('+') ? cleanedPhone : `+${cleanedPhone}`,
    channel: 'SENDQON_WHATSAPP',
    status: 'QUEUED_FOR_SENDQON',
    messagePreview: digest.text,
    openAlertsIncluded: digest.openAlertsCount,
    netVariancePaisa: digest.netVariancePaisa,
    dispatchedBy: payload.dispatchedBy || 'Owner',
    dispatchedAt: new Date().toISOString(),
  };

  state.digests.unshift(dispatch);
  return { ok: true, dispatch };
}
