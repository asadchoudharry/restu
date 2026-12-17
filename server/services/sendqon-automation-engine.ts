import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import {
  SENDQON_50_WORKFLOW_TEMPLATES,
  type AutomationCategory,
  type WorkflowDiscountType,
} from './sendqon-workflow-catalog.ts';
import {
  generateDynamicCoupon,
  listCouponRedemptions,
  listDynamicCoupons,
  normalizePkPhone,
} from './coupon-service.ts';

export interface TenantAutomationWorkflow {
  id: string;
  tenantId: string;
  key: string;
  category: AutomationCategory;
  name: string;
  description: string;
  triggerEvent: string;
  isTransactional: boolean;
  enabled: boolean;
  languageMode: 'EN' | 'UR' | 'BILINGUAL';
  templateEn: string;
  templateUr: string;
  discountType: WorkflowDiscountType;
  discountValue: number;
  maxDiscountPaisa: number;
  minOrderPaisa: number;
  validityDays: number;
  monthlyBudgetCapPaisa: number;
  spentThisMonthPaisa: number;
  updatedAt: string;
}

export type AutomationRunStatus =
  | 'QUEUED'
  | 'SENT'
  | 'DEFERRED_QUIET_HOURS'
  | 'SKIPPED_OPT_OUT'
  | 'SKIPPED_COOLDOWN_7D'
  | 'SKIPPED_BUDGET_CAP'
  | 'SKIPPED_DISABLED';

export interface AutomationRunRecord {
  id: string;
  tenantId: string;
  workflowId: string;
  workflowKey: string;
  workflowName: string;
  isTransactional: boolean;
  customerPhone: string;
  customerName?: string;
  status: AutomationRunStatus;
  guardrailReason?: string | null;
  couponCode?: string | null;
  renderedMessage?: string | null;
  scheduledFor?: string | null;
  createdAt: string;
}

export interface MarketingOptOutRecord {
  tenantId: string;
  customerPhone: string;
  optedOut: boolean;
  sourceKeyword: string;
  updatedAt: string;
}

const workflowsByTenant = new DurableTenantStore<TenantAutomationWorkflow[]>('sendqon_workflows');
const runsByTenant = new DurableTenantStore<AutomationRunRecord[]>('sendqon_runs');
const optOutsByTenant = new DurableTenantStore<Record<string, MarketingOptOutRecord>>('sendqon_opt_outs');

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const PKT_OFFSET_MS = 5 * 60 * 60 * 1000; // Asia/Karachi UTC+5

/**
 * Ensures all 50 workflow templates exist for a tenant. Every workflow
 * starts DISABLED — the tenant turns each one on explicitly. Merging is
 * strictly additive: existing rows (enabled state, templates, caps, spend)
 * are never overwritten; only missing template keys are appended, disabled.
 */
export function ensureTenantWorkflowsSeeded(tenantId: string): TenantAutomationWorkflow[] {
  const existing = workflowsByTenant.get(tenantId) || [];
  const existingKeys = new Set(existing.map((w) => w.key));
  const missing = SENDQON_50_WORKFLOW_TEMPLATES.filter((tpl) => !existingKeys.has(tpl.key));
  if (existing.length > 0 && missing.length === 0) return existing;

  const nowIso = new Date().toISOString();
  const seeded: TenantAutomationWorkflow[] = missing.map((tpl) => {
    const idx = SENDQON_50_WORKFLOW_TEMPLATES.indexOf(tpl);
    return {
      id: `wf_${tenantId.slice(0, 8)}_${String(idx + 1).padStart(2, '0')}`,
      tenantId,
      key: tpl.key,
      category: tpl.category,
      name: tpl.name,
      description: tpl.description,
      triggerEvent: tpl.triggerEvent,
      isTransactional: tpl.isTransactional,
      enabled: false,
      languageMode: 'BILINGUAL' as const,
      templateEn: tpl.templateEn,
      templateUr: tpl.templateUr,
      discountType: tpl.discountType,
      discountValue: tpl.discountValue,
      maxDiscountPaisa: tpl.maxDiscountPaisa,
      minOrderPaisa: tpl.minOrderPaisa,
      validityDays: tpl.validityDays,
      monthlyBudgetCapPaisa: tpl.monthlyBudgetCapPaisa,
      spentThisMonthPaisa: 0,
      updatedAt: nowIso,
    };
  });

  const merged = [...existing, ...seeded];
  workflowsByTenant.set(tenantId, merged);
  return workflowsByTenant.get(tenantId) || merged;
}

/**
 * Guardrail #5: Quiet Hours 11:00 PM – 10:00 AM PKT (Asia/Karachi, UTC+5).
 * Returns whether the given timestamp falls in quiet hours and the next safe 10:05 AM PKT ISO time.
 */
export function evaluatePktQuietHours(nowMs: number = Date.now()): {
  isQuietHours: boolean;
  pktHour: number;
  nextAllowedIso: string;
} {
  const pktDate = new Date(nowMs + PKT_OFFSET_MS);
  const pktHour = pktDate.getUTCHours();
  const isQuietHours = pktHour >= 23 || pktHour < 10;

  // Next 10:05 AM PKT in UTC
  const targetPkt = new Date(pktDate.getTime());
  if (pktHour >= 23) {
    targetPkt.setUTCDate(targetPkt.getUTCDate() + 1);
  }
  targetPkt.setUTCHours(10, 5, 0, 0);
  const nextAllowedUtcMs = targetPkt.getTime() - PKT_OFFSET_MS;

  return {
    isQuietHours,
    pktHour,
    nextAllowedIso: new Date(nextAllowedUtcMs).toISOString(),
  };
}

/**
 * Guardrail #6: Inbound STOP / UNSUBSCRIBE / بند opt-out compliance (and START opt-in).
 */
export function processInboundOptOutKeyword(params: {
  tenantId: string;
  customerPhone: string;
  messageText: string;
}): { action: 'OPTED_OUT' | 'OPTED_IN' | 'IGNORED'; record?: MarketingOptOutRecord } {
  const phone = normalizePkPhone(params.customerPhone);
  if (!phone) return { action: 'IGNORED' };
  const clean = (params.messageText || '').trim();
  const upper = clean.toUpperCase();

  const isStop =
    upper === 'STOP' ||
    upper === 'UNSUBSCRIBE' ||
    upper === 'CANCEL' ||
    upper === 'OPT OUT' ||
    upper === 'OPTOUT' ||
    clean.includes('بند');

  const isStart = upper === 'START' || upper === 'SUBSCRIBE' || upper === 'UNSTOP';

  if (!isStop && !isStart) {
    return { action: 'IGNORED' };
  }

  let tenantMap = optOutsByTenant.get(params.tenantId);
  if (!tenantMap) {
    optOutsByTenant.set(params.tenantId, {});
    tenantMap = optOutsByTenant.get(params.tenantId)!;
  }

  const record: MarketingOptOutRecord = {
    tenantId: params.tenantId,
    customerPhone: phone,
    optedOut: isStop,
    sourceKeyword: isStop ? clean.slice(0, 24) || 'STOP' : upper,
    updatedAt: new Date().toISOString(),
  };
  tenantMap[phone] = record;
  return { action: isStop ? 'OPTED_OUT' : 'OPTED_IN', record };
}

export function isCustomerOptedOut(tenantId: string, customerPhone: string): boolean {
  const phone = normalizePkPhone(customerPhone);
  if (!phone) return false;
  return Boolean(optOutsByTenant.get(tenantId)?.[phone]?.optedOut);
}

export function listTenantOptOuts(tenantId: string): MarketingOptOutRecord[] {
  const map = optOutsByTenant.get(tenantId);
  if (!map) return [];
  return Object.values(map).filter((r) => r.optedOut);
}

/**
 * Updates a tenant's customizable workflow while strictly enforcing Guardrail #3 (Mandatory maxDiscountPaisa > 0)
 * and Guardrail #2 (Monthly Budget Cap >= 0).
 */
export function updateTenantWorkflow(
  tenantId: string,
  workflowIdOrKey: string,
  patch: Partial<{
    enabled: boolean;
    languageMode: 'EN' | 'UR' | 'BILINGUAL';
    templateEn: string;
    templateUr: string;
    discountType: WorkflowDiscountType;
    discountValue: number;
    maxDiscountPaisa: number;
    minOrderPaisa: number;
    validityDays: number;
    monthlyBudgetCapPaisa: number;
  }>
): { ok: boolean; error?: string; workflow?: TenantAutomationWorkflow } {
  const list = ensureTenantWorkflowsSeeded(tenantId);
  const wf = list.find((w) => w.id === workflowIdOrKey || w.key === workflowIdOrKey);
  if (!wf) return { ok: false, error: 'WORKFLOW_NOT_FOUND' };

  const nextDiscountType = patch.discountType ?? wf.discountType;
  const nextMaxDiscount =
    patch.maxDiscountPaisa !== undefined ? Math.round(patch.maxDiscountPaisa) : wf.maxDiscountPaisa;
  const nextBudgetCap =
    patch.monthlyBudgetCapPaisa !== undefined ? Math.round(patch.monthlyBudgetCapPaisa) : wf.monthlyBudgetCapPaisa;

  // Guardrail #3: Every discount workflow MUST have a strict positive maxDiscountPaisa cap
  if (nextDiscountType !== 'NONE' && (!Number.isFinite(nextMaxDiscount) || nextMaxDiscount <= 0)) {
    return {
      ok: false,
      error: 'MANDATORY_MAX_DISCOUNT_CAP_REQUIRED',
    };
  }
  if (!Number.isFinite(nextBudgetCap) || nextBudgetCap < 0) {
    return { ok: false, error: 'INVALID_MONTHLY_BUDGET_CAP' };
  }

  if (patch.enabled !== undefined) wf.enabled = Boolean(patch.enabled);
  if (patch.languageMode) wf.languageMode = patch.languageMode;
  if (typeof patch.templateEn === 'string' && patch.templateEn.trim()) wf.templateEn = patch.templateEn.trim();
  if (typeof patch.templateUr === 'string' && patch.templateUr.trim()) wf.templateUr = patch.templateUr.trim();
  wf.discountType = nextDiscountType;
  if (patch.discountValue !== undefined) wf.discountValue = Math.max(0, Math.round(patch.discountValue));
  wf.maxDiscountPaisa = nextDiscountType === 'NONE' ? 0 : nextMaxDiscount;
  if (patch.minOrderPaisa !== undefined) wf.minOrderPaisa = Math.max(0, Math.round(patch.minOrderPaisa));
  if (patch.validityDays !== undefined) wf.validityDays = Math.max(1, Math.min(90, Math.round(patch.validityDays)));
  wf.monthlyBudgetCapPaisa = nextBudgetCap;
  wf.updatedAt = new Date().toISOString();

  return { ok: true, workflow: wf };
}

function renderTemplateText(
  wf: TenantAutomationWorkflow,
  vars: { restaurant: string; name: string; code: string; orderNumber: string; amount: string }
): string {
  const fill = (tpl: string) =>
    tpl
      .replace(/\{\{restaurant\}\}/g, vars.restaurant)
      .replace(/\{\{name\}\}/g, vars.name)
      .replace(/\{\{code\}\}/g, vars.code)
      .replace(/\{\{orderNumber\}\}/g, vars.orderNumber)
      .replace(/\{\{amount\}\}/g, vars.amount);

  if (wf.languageMode === 'EN') return fill(wf.templateEn);
  if (wf.languageMode === 'UR') return fill(wf.templateUr);
  return `${fill(wf.templateEn)}\n${fill(wf.templateUr)}`;
}

/**
 * Executes a workflow trigger for a customer while strictly evaluating ALL guardrails:
 * - Guardrail #6: STOP Opt-Out (non-transactional blocked)
 * - Guardrail #5: Quiet Hours 11:00 PM – 10:00 AM PKT (non-transactional deferred to 10:05 AM PKT)
 * - Guardrail #4: 7-Day Per-Customer Promo Cooldown (non-transactional skipped if promo sent within 7d)
 * - Guardrail #2: Monthly Workflow Budget Cap (blocks if spent + maxDiscountPaisa > monthlyBudgetCapPaisa)
 * - Guardrail #3: Mandatory maxDiscountPaisa cap passed to phone-locked single-use coupon generator
 */
export function executeAutomationWorkflow(params: {
  tenantId: string;
  workflowIdOrKey: string;
  restaurantName: string;
  customerPhone: string;
  customerName?: string;
  orderNumber?: string;
  amountPaisa?: number;
  nowMs?: number;
  bypassDisabledCheck?: boolean;
}): AutomationRunRecord {
  const nowMs = params.nowMs ?? Date.now();
  const list = ensureTenantWorkflowsSeeded(params.tenantId);
  const wf = list.find((w) => w.id === params.workflowIdOrKey || w.key === params.workflowIdOrKey);
  if (!wf) {
    throw new Error('WORKFLOW_NOT_FOUND');
  }

  const normalizedPhone = normalizePkPhone(params.customerPhone);
  const recordRun = (
    status: AutomationRunStatus,
    extra: Partial<Pick<AutomationRunRecord, 'guardrailReason' | 'couponCode' | 'renderedMessage' | 'scheduledFor'>> = {}
  ): AutomationRunRecord => {
    const rec: AutomationRunRecord = {
      id: `run_${crypto.randomBytes(5).toString('hex')}`,
      tenantId: params.tenantId,
      workflowId: wf.id,
      workflowKey: wf.key,
      workflowName: wf.name,
      isTransactional: wf.isTransactional,
      customerPhone: normalizedPhone || params.customerPhone,
      customerName: params.customerName,
      status,
      guardrailReason: extra.guardrailReason ?? null,
      couponCode: extra.couponCode ?? null,
      renderedMessage: extra.renderedMessage ?? null,
      scheduledFor: extra.scheduledFor ?? null,
      createdAt: new Date(nowMs).toISOString(),
    };
    const runs = runsByTenant.get(params.tenantId) || [];
    runs.unshift(rec);
    runsByTenant.set(params.tenantId, runs.slice(0, 300));
    return rec;
  };

  if (!wf.enabled && !params.bypassDisabledCheck) {
    return recordRun('SKIPPED_DISABLED', { guardrailReason: 'Workflow is currently disabled by owner.' });
  }

  if (!wf.isTransactional) {
    // Guardrail #6: STOP Opt-Out Compliance
    if (isCustomerOptedOut(params.tenantId, normalizedPhone)) {
      return recordRun('SKIPPED_OPT_OUT', {
        guardrailReason: 'Customer opted out of marketing via STOP compliance.',
      });
    }

    // Guardrail #4: 7-Day Per-Customer Promo Cooldown
    const priorRuns = runsByTenant.get(params.tenantId) || [];
    const recentPromo = priorRuns.find(
      (r) =>
        !r.isTransactional &&
        (r.status === 'SENT' || r.status === 'QUEUED') &&
        r.customerPhone === normalizedPhone &&
        nowMs - new Date(r.createdAt).getTime() < SEVEN_DAYS_MS
    );
    if (recentPromo) {
      return recordRun('SKIPPED_COOLDOWN_7D', {
        guardrailReason: `7-day promo cooldown active (last promo sent ${recentPromo.createdAt}).`,
      });
    }

    // Guardrail #5: Quiet Hours 11:00 PM – 10:00 AM PKT (UTC+5)
    const quiet = evaluatePktQuietHours(nowMs);
    if (quiet.isQuietHours) {
      return recordRun('DEFERRED_QUIET_HOURS', {
        guardrailReason: `PKT Quiet Hours (${quiet.pktHour}:00 PKT). Deferred to 10:05 AM PKT.`,
        scheduledFor: quiet.nextAllowedIso,
      });
    }
  }

  // Guardrail #2: Monthly Workflow Budget Cap
  let couponCode: string | null = null;
  if (wf.discountType !== 'NONE') {
    const projectedSpend = wf.spentThisMonthPaisa + wf.maxDiscountPaisa;
    if (wf.monthlyBudgetCapPaisa > 0 && projectedSpend > wf.monthlyBudgetCapPaisa) {
      return recordRun('SKIPPED_BUDGET_CAP', {
        guardrailReason: `Monthly budget cap reached (Rs ${(wf.spentThisMonthPaisa / 100).toFixed(0)} / Rs ${(wf.monthlyBudgetCapPaisa / 100).toFixed(0)}).`,
      });
    }

    const coupon = generateDynamicCoupon({
      tenantId: params.tenantId,
      workflowId: wf.id,
      workflowKey: wf.key,
      customerPhone: normalizedPhone,
      discountType: wf.discountType,
      discountValue: wf.discountValue,
      maxDiscountPaisa: wf.maxDiscountPaisa,
      minOrderPaisa: wf.minOrderPaisa,
      validityDays: wf.validityDays,
      nowMs,
    });
    couponCode = coupon.code;
    wf.spentThisMonthPaisa += wf.maxDiscountPaisa;
  }

  const renderedMessage = renderTemplateText(wf, {
    restaurant: params.restaurantName || 'Zill Bill Kitchen',
    name: params.customerName || 'Valued Guest',
    code: couponCode || '',
    orderNumber: params.orderNumber || 'ORD-1001',
    amount: ((params.amountPaisa || 0) / 100).toFixed(0),
  });

  return recordRun('QUEUED', { // honest: dispatch happens in caller, provider accept upgrades elsewhere
    couponCode,
    renderedMessage,
  });
}

export function listAutomationRuns(tenantId: string): AutomationRunRecord[] {
  return runsByTenant.get(tenantId) || [];
}

export interface AutomationRoiAnalytics {
  totalWorkflows: number;
  enabledWorkflows: number;
  messagesSent: number;
  deferredQuietHours: number;
  skippedGuardrails: number;
  couponsIssued: number;
  couponsRedeemed: number;
  redemptionRatePct: number;
  incrementalRevenuePaisa: number;
  totalDiscountCostPaisa: number;
  roiMultiple: number;
  monthlyBudgetCapTotalPaisa: number;
  monthlyBudgetSpentTotalPaisa: number;
  optedOutCustomersCount: number;
}

export function computeAutomationRoiAnalytics(tenantId: string): AutomationRoiAnalytics {
  const workflows = ensureTenantWorkflowsSeeded(tenantId);
  const runs = listAutomationRuns(tenantId);
  const coupons = listDynamicCoupons(tenantId);
  const redemptions = listCouponRedemptions(tenantId);
  const optOuts = listTenantOptOuts(tenantId);

  const messagesSent = runs.filter((r) => r.status === 'SENT').length;
  const deferredQuietHours = runs.filter((r) => r.status === 'DEFERRED_QUIET_HOURS').length;
  const skippedGuardrails = runs.filter(
    (r) =>
      r.status === 'SKIPPED_OPT_OUT' ||
      r.status === 'SKIPPED_COOLDOWN_7D' ||
      r.status === 'SKIPPED_BUDGET_CAP'
  ).length;

  const couponsIssued = coupons.length;
  const couponsRedeemed = redemptions.length;
  const redemptionRatePct =
    couponsIssued > 0 ? Math.round((couponsRedeemed / couponsIssued) * 1000) / 10 : 0;

  const incrementalRevenuePaisa = redemptions.reduce((s, r) => s + r.orderSubtotalPaisa, 0);
  const totalDiscountCostPaisa = redemptions.reduce((s, r) => s + r.discountAppliedPaisa, 0);
  const roiMultiple =
    totalDiscountCostPaisa > 0
      ? Math.round((incrementalRevenuePaisa / totalDiscountCostPaisa) * 10) / 10
      : 0;

  const monthlyBudgetCapTotalPaisa = workflows.reduce((s, w) => s + w.monthlyBudgetCapPaisa, 0);
  const monthlyBudgetSpentTotalPaisa = workflows.reduce((s, w) => s + w.spentThisMonthPaisa, 0);

  return {
    totalWorkflows: workflows.length,
    enabledWorkflows: workflows.filter((w) => w.enabled).length,
    messagesSent,
    deferredQuietHours,
    skippedGuardrails,
    couponsIssued,
    couponsRedeemed,
    redemptionRatePct,
    incrementalRevenuePaisa,
    totalDiscountCostPaisa,
    roiMultiple,
    monthlyBudgetCapTotalPaisa,
    monthlyBudgetSpentTotalPaisa,
    optedOutCustomersCount: optOuts.length,
  };
}

export function __resetAutomationsForTests(): void {
  workflowsByTenant.clear();
  runsByTenant.clear();
  optOutsByTenant.clear();
}
