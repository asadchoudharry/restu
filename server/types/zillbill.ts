export type PlanId = 'starter' | 'growth' | 'pro';
export type SubscriptionStatus = 'trial' | 'active' | 'expired' | 'suspended';
export type TenantStatus = 'provisioned' | 'suspended';
export type InvoiceStatus = 'unpaid' | 'paid' | 'void';
export type InvoiceKind = 'initial' | 'renewal' | 'upgrade' | 'custom';
export type DemoRequestStatus = 'new' | 'contacted' | 'closed';
export type SurfaceId = 'pos' | 'kitchen' | 'waiter' | 'pay' | 'owner';

export interface PlanDefinition {
  id: PlanId;
  name: string;
  monthly_paisa: number;
  branches: number;
  users: string;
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
  plans: PlanDefinition[];
  package: {
    id: PlanId;
    name: string;
    monthly_paisa: number;
    trial_days: number;
    summary: string;
  };
  integrations: IntegrationMention[];
}

export interface AuthSession {
  authenticated: boolean;
  email?: string;
  name?: string;
  master_admin?: boolean;
  admin_role?: 'MASTER_ADMIN' | 'BILLING_OPS' | 'SALES_REP' | 'SUPPORT_ENGINEER';
  expires_at?: string;
}

export interface MenuItemDraft {
  name: string;
  price_paisa?: number;
}

export interface TenantRecord {
  id: string;
  account_id: string;
  slug: string;
  status: TenantStatus;
  branch_name: string;
  tables_count: number;
  menu_items: MenuItemDraft[];
  staff_pin_set: boolean;
}

export interface AccountRecord {
  id: string;
  email: string;
  owner_name: string;
  restaurant_name: string;
  slug: string;
  created_at: string;
}

export interface SubscriptionRecord {
  id: string;
  status: SubscriptionStatus;
  plan_id: PlanId;
  sendqon_addon: boolean;
  monthly_paisa: number;
  trial_ends_at: string;
  current_period_end: string;
}

export interface InvoiceRecord {
  id: string;
  amount_paisa: number;
  status: InvoiceStatus;
  kind: InvoiceKind;
  description?: string;
  period_start: string;
  period_end: string;
  created_at: string;
  paid_at?: string;
  voided_at?: string;
  void_reason?: string;
}

export interface DashboardSurface {
  id: SurfaceId;
  role: string;
  product: string;
  description: string;
  url: string;
}

export interface DashboardResponse {
  authenticated: true;
  user: {
    email: string;
    name: string;
    master_admin: boolean;
    admin_role?: 'MASTER_ADMIN' | 'BILLING_OPS' | 'SALES_REP' | 'SUPPORT_ENGINEER';
  };
  onboarded: boolean;
  existed?: boolean;
  account?: AccountRecord;
  tenant?: TenantRecord;
  subscription?: SubscriptionRecord;
  invoice?: InvoiceRecord;
  invoices?: InvoiceRecord[];
  plan?: PlanDefinition;
  trial_days_left?: number;
  tenant_url?: string;
  surfaces?: DashboardSurface[];
}

export interface OnboardingRequest {
  restaurant_name: string;
  plan: PlanId;
  sendqon_addon: boolean;
  onboarding: {
    owner_name?: string;
    branch_name: string;
    tables_count: number;
    menu_items: MenuItemDraft[];
    staff_pin: string;
  };
}

export interface TenantResolveResponse {
  tenant: TenantRecord;
}

export interface TenantAccessResponse {
  slug: string;
  allowed: boolean;
  tenant_status: TenantStatus;
  subscription_status: SubscriptionStatus;
}

export interface AdminStats {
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
  menu_items?: MenuItemDraft[];
  staff_pin_set: boolean;
  tenant_status: TenantStatus;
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

export interface AdminInvoiceView extends InvoiceRecord {
  account_id: string;
  restaurant_name: string;
  slug: string;
  owner_email: string;
  due_date: string;
}

export interface AdminDemoRequestView {
  id: string;
  full_name: string;
  business_email: string;
  phone: string;
  restaurant_name: string;
  business_type: string;
  locations: number;
  country: string;
  message?: string;
  status: DemoRequestStatus;
  created_at: string;
  call_notes?: string;
  follow_up_at?: string;
  assigned_to?: string;
  provisioned_tenant_slug?: string;
}

export interface BillingRunResult {
  expired: number;
  renewal_invoices: number;
  reminders_queued: number;
  tenants_suspended: number;
  dry_run?: boolean;
  preview_tenants?: Array<{ slug: string; restaurant_name: string; action: string; amount_paisa: number }>;
}
