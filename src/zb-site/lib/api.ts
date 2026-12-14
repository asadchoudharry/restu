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
export type InvoiceKind = 'initial' | 'renewal';
export type DemoRequestStatus = 'new' | 'contacted' | 'closed';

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
  period_start: string;
  period_end: string;
  created_at: string;
  paid_at?: string | null;
}

export interface DashboardResponse {
  authenticated: boolean;
  user: {
    email: string;
    name: string;
    master_admin: boolean;
  };
  onboarded: boolean;
  existed?: boolean;
  account?: DashboardAccount;
  tenant?: DashboardTenant;
  subscription?: DashboardSubscription;
  invoice?: DashboardInvoice;
  plan?: PackagePlan;
  trial_days_left?: number;
  tenant_url?: string;
  surfaces?: DashboardSurface[];
}

export interface OnboardingPayload {
  restaurant_name: string;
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
}

export interface AdminInvoiceView {
  id: string;
  account_id: string;
  amount_paisa: number;
  status: InvoiceStatus;
  kind: InvoiceKind;
  period_start: string;
  period_end: string;
  created_at: string;
  paid_at?: string | null;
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
}

export interface AdminBillingRunResult {
  expired: number;
  renewal_invoices: number;
  reminders_queued: number;
  tenants_suspended: number;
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
