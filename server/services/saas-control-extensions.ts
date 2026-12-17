import type { PlanId } from '../types/zillbill.ts';

export type AdminPlatformRole =
  | 'MASTER_ADMIN'
  | 'BILLING_OPS'
  | 'SALES_REP'
  | 'SUPPORT_ENGINEER';

export interface AdminTeamMember {
  id: string;
  email: string;
  name: string;
  admin_role: AdminPlatformRole;
  active: boolean;
  created_by: string;
  created_at: string;
}

export interface PaymentSlipRecord {
  id: string;
  tenant_slug: string;
  restaurant_name: string;
  invoice_id: string;
  bank_name: string;
  transfer_ref: string;
  amount_paisa: number;
  paid_at: string;
  slip_mime?: string;
  slip_data_url?: string;
  status: 'PENDING_VERIFICATION' | 'APPROVED' | 'REJECTED';
  reviewed_by?: string;
  reviewed_at?: string;
  rejection_reason?: string;
  created_at: string;
}

export interface TenantBranchRecord {
  id: string;
  tenant_slug: string;
  name: string;
  city: string;
  address: string;
  phone: string;
  tax_authority: 'PRA' | 'FBR' | 'SRB' | 'KPRA';
  active: boolean;
  created_at: string;
}

export interface PlatformAuditLogEntry {
  id: string;
  actor_email: string;
  actor_role: AdminPlatformRole;
  action: string;
  target_type: string;
  target_id: string;
  detail: string;
  ip_address?: string;
  created_at: string;
}

export interface BillingRunHistoryEntry {
  id: string;
  run_mode: 'LIVE' | 'DRY_RUN';
  triggered_by: string;
  invoices_generated: number;
  total_paisa: number;
  reminders_queued: number;
  tenants_suspended: number;
  summary: string;
  created_at: string;
}

export interface ReminderQueueItem {
  id: string;
  tenant_slug: string;
  restaurant_name: string;
  owner_email: string;
  owner_phone: string;
  invoice_id: string;
  amount_paisa: number;
  kind: 'TRIAL_ENDING' | 'INVOICE_DUE' | 'OVERDUE_WARNING';
  status: 'QUEUED' | 'SENT' | 'FAILED';
  message: string;
  whatsapp_deep_link: string;
  created_at: string;
  last_sent_at?: string;
}

export interface PlatformAnnouncementRecord {
  id: string;
  title: string;
  body: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  target_provinces: Array<'ALL' | 'PUNJAB' | 'SINDH' | 'KP' | 'ICT'>;
  active: boolean;
  expires_at?: string;
  created_by: string;
  created_at: string;
}

export interface SupportImpersonationRecord {
  id: string;
  admin_email: string;
  tenant_slug: string;
  reason: string;
  expires_at: string;
  created_at: string;
}

export interface DemoCrmExtension {
  call_notes?: string;
  follow_up_at?: string;
  assigned_to?: string;
  provisioned_tenant_slug?: string;
}

export interface TenantEnterpriseOverride {
  custom_branches_limit?: number;
  custom_users_limit?: number;
  custom_monthly_paisa?: number;
  module_overrides?: Record<string, boolean>;
  province?: 'PUNJAB' | 'SINDH' | 'KP' | 'ICT';
}

// Canonical included branches (feature_modules INCLUDED_BRANCHES_BY_PLAN +
// unified billing): Starter 1 / Growth (Rs 12,000) 1 / Pro 3 included,
// extra branches only via entitled plan or paid add-on / Super Admin
// custom_branches_limit override. Pro quota 5 = included 3 + add-on room
// already sold on that tier; Growth must NOT show an Add Branch option.
export const PLAN_BRANCH_QUOTAS: Record<PlanId, number> = {
  starter: 1,
  growth: 1,
  pro: 5,
};

export function hasAdminPermission(
  role: AdminPlatformRole,
  permission:
    | 'OVERVIEW_READ'
    | 'BILLING_OPS'
    | 'SLIPS_REVIEW'
    | 'TENANT_MANAGE'
    | 'SUPPORT_VIEW'
    | 'DEMO_CRM'
    | 'ANNOUNCEMENTS'
    | 'TEAM_RBAC'
    | 'AUDIT_READ'
): boolean {
  if (role === 'MASTER_ADMIN') return true;
  if (permission === 'OVERVIEW_READ') return true;
  switch (role) {
    case 'BILLING_OPS':
      return permission === 'BILLING_OPS' || permission === 'SLIPS_REVIEW' || permission === 'AUDIT_READ';
    case 'SALES_REP':
      return permission === 'DEMO_CRM';
    case 'SUPPORT_ENGINEER':
      return (
        permission === 'TENANT_MANAGE' ||
        permission === 'SUPPORT_VIEW' ||
        permission === 'ANNOUNCEMENTS' ||
        permission === 'AUDIT_READ'
      );
    default:
      return false;
  }
}

export function computeAgingReceivables(
  invoices: Array<{ status: string; amount_paisa: number; due_date: string }>,
  nowMs = Date.now()
): {
  d0_7_paisa: number;
  d8_14_paisa: number;
  d15_plus_paisa: number;
  total_unpaid_paisa: number;
  overdue_count: number;
} {
  let d0_7 = 0;
  let d8_14 = 0;
  let d15_plus = 0;
  let overdueCount = 0;

  for (const inv of invoices) {
    if (inv.status !== 'unpaid' && inv.status !== 'overdue') continue;
    const dueMs = new Date(inv.due_date).getTime();
    const ageDays = Number.isFinite(dueMs) ? Math.max(0, Math.floor((nowMs - dueMs) / 86400000)) : 0;
    if (dueMs < nowMs) overdueCount += 1;
    if (ageDays <= 7) d0_7 += inv.amount_paisa;
    else if (ageDays <= 14) d8_14 += inv.amount_paisa;
    else d15_plus += inv.amount_paisa;
  }

  return {
    d0_7_paisa: d0_7,
    d8_14_paisa: d8_14,
    d15_plus_paisa: d15_plus,
    total_unpaid_paisa: d0_7 + d8_14 + d15_plus,
    overdue_count: overdueCount,
  };
}

export function computeTenantHealthScore(params: {
  tenantStatus: string;
  subscriptionStatus: string;
  staffPinSet: boolean;
  menuItemsCount: number;
  unpaidInvoicesCount: number;
  overdueInvoicesCount: number;
  sendqonEnabled: boolean;
}): { score: number; tier: 'HEALTHY' | 'WATCH' | 'AT_RISK'; factors: string[] } {
  let score = 50;
  const factors: string[] = [];

  if (params.tenantStatus === 'provisioned') {
    score += 15;
  } else {
    score -= 30;
    factors.push('Workspace suspended/unprovisioned');
  }

  if (params.subscriptionStatus === 'active') {
    score += 20;
  } else if (params.subscriptionStatus === 'trial') {
    score += 10;
    factors.push('In 3-day trial');
  } else {
    score -= 25;
    factors.push(`Subscription ${params.subscriptionStatus}`);
  }

  if (params.staffPinSet) score += 8;
  else factors.push('Staff PIN not configured');

  if (params.menuItemsCount >= 3) score += 7;
  else factors.push('Low menu item count');

  if (params.overdueInvoicesCount > 0) {
    score -= 25;
    factors.push(`${params.overdueInvoicesCount} overdue invoice(s)`);
  } else if (params.unpaidInvoicesCount > 0) {
    score -= 8;
    factors.push(`${params.unpaidInvoicesCount} unpaid invoice(s)`);
  }

  if (params.sendqonEnabled) score += 5;

  const clamped = Math.max(0, Math.min(100, score));
  const tier = clamped >= 75 ? 'HEALTHY' : clamped >= 45 ? 'WATCH' : 'AT_RISK';
  return { score: clamped, tier, factors };
}

export function computeProratedUpgradeDeltaPaisa(params: {
  currentMonthlyPaisa: number;
  targetMonthlyPaisa: number;
  daysRemainingInCycle?: number;
}): number {
  const diff = params.targetMonthlyPaisa - params.currentMonthlyPaisa;
  if (diff <= 0) return 0;
  const days = Math.max(1, Math.min(30, Math.round(params.daysRemainingInCycle ?? 30)));
  return Math.round((diff * days) / 30);
}

export function buildWhatsAppDeepLink(phone: string, text: string): string {
  const digits = (phone || '').replace(/[^\d]/g, '');
  const intl = digits.startsWith('0') ? `92${digits.slice(1)}` : digits || '923001234567';
  return `https://wa.me/${intl}?text=${encodeURIComponent(text)}`;
}
