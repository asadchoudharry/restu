export type PlanId = 'starter' | 'growth' | 'pro';
export type SubscriptionStatus = 'trial' | 'active' | 'expired' | 'suspended';
export type TenantStatus = 'provisioned' | 'suspended';
export type InvoiceStatus = 'unpaid' | 'paid' | 'void';
export type InvoiceKind = 'initial' | 'renewal';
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
  period_start: string;
  period_end: string;
  created_at: string;
  paid_at?: string;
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
  };
  onboarded: boolean;
  existed?: boolean;
  account?: AccountRecord;
  tenant?: TenantRecord;
  subscription?: SubscriptionRecord;
  invoice?: InvoiceRecord;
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
}

export interface BillingRunResult {
  expired: number;
  renewal_invoices: number;
  reminders_queued: number;
  tenants_suspended: number;
}

export interface PaymentSlipSummary {
  id: string;
  invoice_id: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  submitted_amount_paisa: number;
  payment_method: 'IBFT' | 'RAAST' | 'BANK_DEPOSIT';
  bank_reference: string;
  status: 'SUBMITTED' | 'APPROVED' | 'REJECTED';
  reviewer_note: string;
  reviewed_by: string;
  reviewed_at?: string | null;
  created_at: string;
}

export interface BranchRecord {
  id: string;
  account_id: string;
  tenant_slug: string;
  name: string;
  code: string;
  city: string;
  address: string;
  phone: string;
  tables_count: number;
  status: 'ACTIVE' | 'INACTIVE';
  is_primary: boolean;
  created_at: string;
  updated_at: string;
}

export interface TenantMemberRecord {
  id: string;
  account_id: string;
  tenant_slug: string;
  email: string;
  name: string;
  role: 'SUB_OWNER' | 'ACCOUNTANT';
  status: 'ACTIVE' | 'REVOKED';
  invited_by: string;
  created_at: string;
  revoked_at?: string | null;
}

export interface SupportTicketRecord {
  id: string;
  account_id: string;
  tenant_slug: string;
  subject: string;
  category: string;
  priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
  message: string;
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED';
  whatsapp_escalated: boolean;
  created_at: string;
  updated_at: string;
}

export interface ReceiptBrandingConfig {
  business_name?: string;
  logo_data_url?: string;
  address?: string;
  phone?: string;
  ntn?: string;
  strn?: string;
  province?: string;
  thermal_header?: string;
  thermal_footer?: string;
  updated_at?: string;
}

export interface TrialChecklistState {
  menu_verified?: boolean;
  staff_pin_tested?: boolean;
  pos_order_placed?: boolean;
  receipt_branding_saved?: boolean;
  payment_slip_submitted?: boolean;
  updated_at?: string;
}

