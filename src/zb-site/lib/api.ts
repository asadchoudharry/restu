export class ApiError extends Error {
  status: number;
  retryAfter?: string;

  constructor(status: number, message: string, retryAfter?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export type PlanId = 'starter' | 'growth' | 'pro';
export type SubscriptionStatus = 'trial' | 'active' | 'expired' | 'suspended';
export type InvoiceStatus = 'unpaid' | 'paid' | 'void';
export type InvoiceKind = 'initial' | 'renewal' | 'upgrade' | 'custom';
export type DemoRequestStatus = 'new' | 'contacted' | 'closed';
export type AdminPlatformRole = 'MASTER_ADMIN' | 'BILLING_OPS' | 'SALES_REP' | 'SUPPORT_ENGINEER';

export interface PackagePlan {
  id: PlanId;
  name: string;
  monthly_paisa: number;
  branches: number;
  users: string | number;
  products: string[];
  features: string[];
  popular?: boolean;
  trial_days: number;
}

export interface IntegrationMention {
  name: string;
  description: string;
  website: string;
}

export interface PackagesResponse {
  plans: PackagePlan[];
  package?: PackagePlan;
  integrations?: IntegrationMention[];
}

export interface DashboardSurface {
  id: 'pos' | 'kitchen' | 'waiter' | 'pay' | 'owner' | string;
  role: string;
  product: string;
  description: string;
  url: string;
}

export interface DashboardMenuItem {
  name: string;
  price_paisa?: number;
}

export interface DashboardAccount {
  id: string;
  email: string;
  owner_name?: string;
  restaurant_name: string;
  slug: string;
  created_at: string;
}

export interface DashboardTenant {
  id: string;
  account_id?: string;
  slug: string;
  status: 'provisioned' | 'suspended' | string;
  branch_name: string;
  tables_count: number;
  menu_items: DashboardMenuItem[];
  staff_pin_set: boolean;
}

export interface DashboardSubscription {
  id: string;
  status: SubscriptionStatus;
  plan_id: PlanId;
  sendqon_addon: boolean;
  monthly_paisa: number;
  trial_ends_at: string;
  current_period_end: string;
}

export interface DashboardInvoice {
  id: string;
  amount_paisa: number;
  status: InvoiceStatus;
  kind: InvoiceKind;
  description?: string;
  period_start: string;
  period_end: string;
  created_at: string;
  paid_at?: string | null;
  voided_at?: string | null;
  void_reason?: string | null;
}

export interface DashboardResponse {
  authenticated: boolean;
  user: {
    email: string;
    name: string;
    master_admin: boolean;
    admin_role?: AdminPlatformRole;
  };
  onboarded: boolean;
  existed?: boolean;
  account?: DashboardAccount;
  tenant?: DashboardTenant;
  subscription?: DashboardSubscription;
  invoice?: DashboardInvoice;
  invoices?: DashboardInvoice[];
  plan?: PackagePlan;
  trial_days_left?: number;
  tenant_url?: string;
  surfaces?: DashboardSurface[];
}

export interface OnboardingPayload {
  restaurant_name: string;
  slug?: string;
  plan: PlanId;
  sendqon_addon: boolean;
  onboarding: {
    owner_name?: string;
    branch_name: string;
    tables_count: number;
    menu_items: DashboardMenuItem[];
    staff_pin: string;
  };
}

export interface TenantResolveResponse {
  tenant: DashboardTenant;
}

export interface TenantAccessResponse {
  slug: string;
  allowed: boolean;
  tenant_status: string;
  subscription_status: SubscriptionStatus | string;
}

export interface TenantPinResponse {
  authenticated: boolean;
  slug: string;
  role?: string;
  sessionToken?: string;
}

export interface TenantOwnerEnterResponse {
  authenticated: boolean;
  slug: string;
  role: string;
  name: string;
  sessionToken: string;
  plan_id?: PlanId;
  restaurant_name?: string;
}

export interface AdminStatsResponse {
  tenants_total: number;
  trial: number;
  active: number;
  expired: number;
  suspended: number;
  expected_monthly_paisa: number;
  unpaid_invoices: number;
  unpaid_paisa: number;
  paid_paisa: number;
  demo_requests_pending: number;
  demo_requests_total: number;
  pending_slips_count?: number;
  abandoned_signups_count?: number;
  aging_receivables?: {
    d0_7_paisa: number;
    d8_14_paisa: number;
    d15_plus_paisa: number;
    total_unpaid_paisa: number;
    overdue_count: number;
  };
  cohorts?: {
    trial_to_paid_rate_pct: number;
    active_by_plan: Record<PlanId, number>;
    mrr_by_plan_paisa: Record<PlanId, number>;
  };
}

export interface AdminTenantView {
  restaurant_name: string;
  slug: string;
  subdomain: string;
  owner_email: string;
  owner_name?: string;
  branch_name: string;
  tables_count: number;
  menu_count: number;
  menu_items?: DashboardMenuItem[];
  staff_pin_set: boolean;
  tenant_status: 'provisioned' | 'suspended';
  plan_id: PlanId;
  plan_name: string;
  monthly_paisa: number;
  subscription_status: SubscriptionStatus;
  trial_ends_at: string;
  current_period_end: string;
  latest_invoice_id?: string;
  invoice_status?: InvoiceStatus;
  invoice_amount_paisa?: number;
  created_at: string;
  health_score?: number;
  health_tier?: 'HEALTHY' | 'WATCH' | 'AT_RISK';
  health_factors?: string[];
  branches_count?: number;
  enterprise_overrides?: {
    custom_branches_limit?: number;
    custom_users_limit?: number;
    custom_monthly_paisa?: number;
    module_overrides?: Record<string, boolean>;
    province?: 'PUNJAB' | 'SINDH' | 'KP' | 'ICT';
  };
}

export interface AdminInvoiceView {
  id: string;
  account_id: string;
  amount_paisa: number;
  status: InvoiceStatus;
  kind: InvoiceKind;
  description?: string;
  period_start: string;
  period_end: string;
  created_at: string;
  paid_at?: string | null;
  voided_at?: string | null;
  void_reason?: string | null;
  restaurant_name: string;
  slug: string;
  owner_email: string;
  due_date: string;
}

export interface AdminDemoRequest {
  id: string;
  full_name: string;
  business_email: string;
  phone: string;
  restaurant_name: string;
  business_type: string;
  locations: string | number;
  country: string;
  message?: string;
  status: DemoRequestStatus;
  created_at: string;
  call_notes?: string;
  follow_up_at?: string;
  assigned_to?: string;
  provisioned_tenant_slug?: string;
}

export interface AdminBillingRunResult {
  expired: number;
  renewal_invoices: number;
  reminders_queued: number;
  tenants_suspended: number;
  dry_run?: boolean;
  preview_tenants?: Array<{ slug: string; restaurant_name: string; action: string; amount_paisa: number }>;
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

export interface AdminTeamMember {
  id: string;
  email: string;
  name: string;
  admin_role: AdminPlatformRole;
  active: boolean;
  created_by: string;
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

export interface EnrichedReminderItem {
  id: string;
  account_id: string;
  invoice_id?: string;
  kind: string;
  status: 'queued' | 'sent';
  created_at: string;
  tenant_slug: string;
  restaurant_name: string;
  owner_email: string;
  amount_paisa: number;
  whatsapp_deep_link: string;
  message: string;
}

export interface AbandonedSignupRecord {
  id: string;
  email: string;
  name: string;
  auth_provider: string;
  created_at: string;
  hours_since_signup: number;
}

export interface FleetHealthTenant {
  slug: string;
  branchName: string;
  activeSessions: number;
  fiscalQueuePending: number;
  fiscalQueueFailed: number;
  configuredIntegrations: number;
  webhookErrors: number;
  edgeBridgeOnline: boolean;
}

export interface AdminProvisionPayload {
  restaurant_name: string;
  slug?: string;
  owner_email: string;
  owner_name?: string;
  owner_password?: string;
  phone?: string;
  plan?: PlanId;
  plan_id?: PlanId;
  branch_name: string;
  tables_count: number;
  staff_pin: string;
  activate_immediately?: boolean;
  sendqon_addon?: boolean;
  menu_items?: DashboardMenuItem[];
}

async function requestJson<T>(
  path: string,
  options: { method?: string; body?: unknown; credentials?: RequestCredentials } = {}
): Promise<T> {
  const { method = 'GET', body, credentials = 'same-origin' } = options;
  const res = await fetch(path, {
    method,
    credentials,
    headers: {
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const errMsg =
      typeof data.error === 'string' && data.error.trim()
        ? data.error
        : `Request failed with status ${res.status}.`;
    throw new ApiError(res.status, errMsg, res.headers.get('Retry-After') || undefined);
  }
  return data as T;
}

/* ── Public APIs ── */

export async function getPackages(): Promise<PackagesResponse> {
  return requestJson<PackagesResponse>('/api/v1/packages');
}

export async function submitPublicDemoRequest(payload: {
  full_name: string;
  business_email: string;
  phone: string;
  restaurant_name: string;
  business_type: string;
  locations: string | number;
  country: string;
  message?: string;
}): Promise<{ id: string; status: string }> {
  return requestJson('/api/v1/demo-requests', { method: 'POST', body: payload });
}

/* ── Customer Dashboard & Onboarding APIs ── */

export async function getDashboard(): Promise<DashboardResponse> {
  return requestJson<DashboardResponse>('/api/v1/dashboard');
}

export interface SlugAvailability {
  slug: string;
  available: boolean;
  reason: string | null;
  message: string;
  suggestions: string[];
}

export async function checkSlugAvailability(slug: string): Promise<SlugAvailability> {
  return requestJson<SlugAvailability>(`/api/v1/onboarding/slug-availability?slug=${encodeURIComponent(slug)}`);
}

export async function submitOnboarding(payload: OnboardingPayload): Promise<DashboardResponse> {
  return requestJson<DashboardResponse>('/api/v1/onboarding', {
    method: 'POST',
    body: payload,
  });
}

/* ── Tenant Host & Live POS Bridge APIs ── */

export async function resolveTenant(slug?: string | null): Promise<TenantResolveResponse> {
  const query = slug ? `?slug=${encodeURIComponent(slug)}` : '';
  return requestJson<TenantResolveResponse>(`/api/v1/tenant/resolve${query}`);
}

export async function checkTenantAccess(slug: string): Promise<TenantAccessResponse> {
  return requestJson<TenantAccessResponse>(`/api/v1/tenant/${encodeURIComponent(slug)}/access`);
}

export async function enterTenantAsOwner(
  slug: string,
  surface: string
): Promise<TenantOwnerEnterResponse> {
  return requestJson<TenantOwnerEnterResponse>(`/api/v1/tenant/${encodeURIComponent(slug)}/enter-owner`, {
    method: 'POST',
    body: { surface },
  });
}

export async function submitTenantPin(
  pin: string,
  slug?: string,
  surface?: string
): Promise<TenantPinResponse> {
  return requestJson<TenantPinResponse>('/api/v1/tenant/pin', {
    method: 'POST',
    body: { pin, slug, surface },
  });
}

/* ── Super Admin APIs (Master Admin Only) ── */

export async function getAdminStats(): Promise<AdminStatsResponse> {
  return requestJson<AdminStatsResponse>('/api/v1/admin/stats');
}

export async function getAdminTenants(): Promise<{ tenants: AdminTenantView[]; count: number }> {
  return requestJson('/api/v1/admin/tenants');
}

export async function getAdminTenantDetail(slug: string): Promise<{ tenant: AdminTenantView }> {
  return requestJson(`/api/v1/admin/tenants/${encodeURIComponent(slug)}`);
}

export async function provisionAdminTenant(
  payload: AdminProvisionPayload
): Promise<{ tenant: AdminTenantView }> {
  return requestJson('/api/v1/admin/tenants/provision', {
    method: 'POST',
    body: payload,
  });
}

export async function suspendAdminTenant(slug: string): Promise<{ tenant: AdminTenantView }> {
  return requestJson(`/api/v1/admin/tenants/${encodeURIComponent(slug)}/suspend`, { method: 'POST' });
}

export async function activateAdminTenant(slug: string): Promise<{ tenant: AdminTenantView }> {
  return requestJson(`/api/v1/admin/tenants/${encodeURIComponent(slug)}/activate`, { method: 'POST' });
}

export async function extendAdminTenantTrial(slug: string, days: number): Promise<{ tenant: AdminTenantView }> {
  return requestJson(`/api/v1/admin/tenants/${encodeURIComponent(slug)}/extend-trial`, {
    method: 'POST',
    body: { days },
  });
}

export async function getAdminInvoices(): Promise<{ invoices: AdminInvoiceView[]; count: number }> {
  return requestJson('/api/v1/admin/invoices');
}

export async function markAdminInvoicePaid(invoiceId: string): Promise<{ invoice: AdminInvoiceView }> {
  return requestJson(`/api/v1/admin/invoices/${encodeURIComponent(invoiceId)}/mark-paid`, { method: 'POST' });
}

export async function getAdminDemoRequests(limit = 100): Promise<{ demo_requests: AdminDemoRequest[]; count: number }> {
  return requestJson(`/api/v1/admin/demo-requests?limit=${encodeURIComponent(String(limit))}`);
}

export async function updateAdminDemoRequestStatus(
  id: string,
  status: DemoRequestStatus
): Promise<{ demo_request: AdminDemoRequest }> {
  return requestJson(`/api/v1/admin/demo-requests/${encodeURIComponent(id)}/status`, {
    method: 'POST',
    body: { status },
  });
}

export async function runAdminBillingCycle(): Promise<AdminBillingRunResult> {
  return requestJson<AdminBillingRunResult>('/api/v1/admin/billing/run', { method: 'POST' });
}

/* ── Phase 2 Customer Portal APIs ── */

export async function getAccountSlips(): Promise<{ slips: PaymentSlipRecord[] }> {
  return requestJson('/api/v1/account/slips');
}

export async function submitInvoicePaymentSlip(
  invoiceId: string,
  payload: {
    bank_name: string;
    transfer_ref: string;
    amount_paisa?: number;
    paid_at?: string;
    slip_data_url?: string;
    slip_mime?: string;
  }
): Promise<{ slip: PaymentSlipRecord }> {
  return requestJson(`/api/v1/account/invoices/${encodeURIComponent(invoiceId)}/submit-slip`, {
    method: 'POST',
    body: payload,
  });
}

export async function getInvoiceReceipt(invoiceId: string): Promise<{
  receipt: {
    receipt_number: string;
    invoice: DashboardInvoice;
    issuer: {
      legal_name: string;
      ntn: string;
      address: string;
      support_email: string;
      ibft_bank: string;
    };
    customer: {
      restaurant_name: string;
      owner_name: string;
      email: string;
      slug: string;
      plan_name: string;
    };
  };
}> {
  return requestJson(`/api/v1/account/invoices/${encodeURIComponent(invoiceId)}/receipt`);
}

export async function upgradeAccountPlan(targetPlanId: PlanId): Promise<{
  upgraded: boolean;
  plan: PackagePlan;
  delta_paisa: number;
  invoice: DashboardInvoice | null;
  dashboard: DashboardResponse;
}> {
  return requestJson('/api/v1/account/subscription/upgrade', {
    method: 'POST',
    body: { target_plan_id: targetPlanId },
  });
}

export async function getOnboardingProgress(): Promise<{
  completed: number;
  total: number;
  percent: number;
  trial_days_left: number;
  items: Array<{ id: string; label: string; done: boolean; action_hint: string }>;
  surfaces: DashboardSurface[];
}> {
  return requestJson('/api/v1/account/onboarding-progress');
}

export async function getAccountBranches(): Promise<{
  branches: TenantBranchRecord[];
  quota: number;
  plan_id: PlanId;
}> {
  return requestJson('/api/v1/account/branches');
}

export async function createAccountBranch(payload: {
  name: string;
  city: string;
  address?: string;
  phone?: string;
  tax_authority: 'PRA' | 'FBR' | 'SRB' | 'KPRA';
}): Promise<{ branch: TenantBranchRecord; quota: number }> {
  return requestJson('/api/v1/account/branches', { method: 'POST', body: payload });
}

export async function getAccountAnnouncements(): Promise<{ announcements: PlatformAnnouncementRecord[] }> {
  return requestJson('/api/v1/account/announcements');
}

/* ── Phase 3 Super Admin Control Plane APIs ── */

export async function getAdminSlips(): Promise<{ slips: PaymentSlipRecord[]; count: number }> {
  return requestJson('/api/v1/admin/slips');
}

export async function approveAdminSlip(id: string): Promise<{ slip: PaymentSlipRecord; invoice?: AdminInvoiceView }> {
  return requestJson(`/api/v1/admin/slips/${encodeURIComponent(id)}/approve`, { method: 'POST' });
}

export async function rejectAdminSlip(id: string, reason: string): Promise<{ slip: PaymentSlipRecord }> {
  return requestJson(`/api/v1/admin/slips/${encodeURIComponent(id)}/reject`, {
    method: 'POST',
    body: { reason },
  });
}

export async function voidAdminInvoice(id: string, reason: string): Promise<{ invoice: AdminInvoiceView }> {
  return requestJson(`/api/v1/admin/invoices/${encodeURIComponent(id)}/void`, {
    method: 'POST',
    body: { reason },
  });
}

export async function issueCustomAdminInvoice(payload: {
  slug: string;
  amount_paisa: number;
  description: string;
  due_days?: number;
}): Promise<{ invoice: AdminInvoiceView }> {
  return requestJson('/api/v1/admin/invoices/custom', { method: 'POST', body: payload });
}

export async function dryRunAdminBillingCycle(): Promise<AdminBillingRunResult> {
  return requestJson('/api/v1/admin/billing/dry-run', { method: 'POST' });
}

export async function getAdminBillingRuns(): Promise<{ runs: BillingRunHistoryEntry[]; count: number }> {
  return requestJson('/api/v1/admin/billing/runs');
}

export async function getAdminReminders(): Promise<{ reminders: EnrichedReminderItem[]; count: number }> {
  return requestJson('/api/v1/admin/reminders');
}

export async function resendAdminReminder(id: string): Promise<{ ok: boolean; whatsapp_deep_link: string }> {
  return requestJson(`/api/v1/admin/reminders/${encodeURIComponent(id)}/resend`, { method: 'POST' });
}

export async function getAdminAbandonedSignups(): Promise<{ signups: AbandonedSignupRecord[]; count: number }> {
  return requestJson('/api/v1/admin/abandoned-signups');
}

export async function updateAdminTenantOverrides(
  slug: string,
  payload: {
    plan_id?: PlanId;
    custom_branches_limit?: number;
    custom_users_limit?: number;
    custom_monthly_paisa?: number;
    module_overrides?: Record<string, boolean>;
    province?: 'PUNJAB' | 'SINDH' | 'KP' | 'ICT';
  }
): Promise<{ tenant: AdminTenantView }> {
  return requestJson(`/api/v1/admin/tenants/${encodeURIComponent(slug)}/overrides`, {
    method: 'PATCH',
    body: payload,
  });
}

export async function launchAdminSupportView(
  slug: string,
  reason: string
): Promise<{ ok: boolean; sessionToken: string; launch_url: string; read_only: boolean; expires_at: string }> {
  return requestJson(`/api/v1/admin/tenants/${encodeURIComponent(slug)}/support-view`, {
    method: 'POST',
    body: { reason },
  });
}

export async function updateAdminDemoCrm(
  id: string,
  payload: { status?: DemoRequestStatus; call_notes?: string; follow_up_at?: string; assigned_to?: string }
): Promise<{ demo_request: AdminDemoRequest }> {
  return requestJson(`/api/v1/admin/demo-requests/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: payload,
  });
}

export async function provisionAdminDemoToTenant(
  id: string,
  payload: { plan_id?: PlanId; staff_pin?: string } = {}
): Promise<{ tenant: AdminTenantView; demo_request: AdminDemoRequest }> {
  return requestJson(`/api/v1/admin/demo-requests/${encodeURIComponent(id)}/provision`, {
    method: 'POST',
    body: payload,
  });
}

export async function getAdminFleetHealth(): Promise<{
  fleet: FleetHealthTenant[];
  summary: {
    total_tenants: number;
    active_sessions: number;
    fiscal_pending: number;
    fiscal_failed: number;
    webhook_errors: number;
  };
}> {
  return requestJson('/api/v1/admin/fleet-health');
}

export async function getAdminAnnouncements(): Promise<{ announcements: PlatformAnnouncementRecord[] }> {
  return requestJson('/api/v1/admin/announcements');
}

export async function createAdminAnnouncement(payload: {
  title: string;
  body: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  target_provinces: Array<'ALL' | 'PUNJAB' | 'SINDH' | 'KP' | 'ICT'>;
}): Promise<{ announcement: PlatformAnnouncementRecord }> {
  return requestJson('/api/v1/admin/announcements', { method: 'POST', body: payload });
}

export async function deleteAdminAnnouncement(id: string): Promise<{ deleted: boolean }> {
  return requestJson(`/api/v1/admin/announcements/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function getAdminTeam(): Promise<{ team: AdminTeamMember[] }> {
  return requestJson('/api/v1/admin/team');
}

export async function addAdminTeamMember(payload: {
  email: string;
  name: string;
  admin_role: AdminPlatformRole;
  password?: string;
}): Promise<{ member: AdminTeamMember }> {
  return requestJson('/api/v1/admin/team', { method: 'POST', body: payload });
}

export async function updateAdminTeamMember(
  id: string,
  payload: { admin_role?: AdminPlatformRole; active?: boolean }
): Promise<{ member: AdminTeamMember }> {
  return requestJson(`/api/v1/admin/team/${encodeURIComponent(id)}`, { method: 'PATCH', body: payload });
}

export async function getAdminAuditLog(limit = 100): Promise<{ logs: PlatformAuditLogEntry[]; count: number }> {
  return requestJson(`/api/v1/admin/audit-log?limit=${limit}`);
}
