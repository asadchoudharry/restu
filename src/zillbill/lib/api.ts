import type {
  AdminDemoRequestView,
  AdminInvoiceView,
  AdminStats,
  AdminTenantView,
  AuthSession,
  BillingRunResult,
  DashboardResponse,
  DemoRequestStatus,
  InquiryResponse,
  InquirySubmission,
  OnboardingRequest,
  PackagesResponse,
  RuntimeConfig,
  TenantAccessResponse,
  TenantResolveResponse,
} from '../types';

export class ApiError extends Error {
  status: number;
  retryAfterSeconds?: number;
  fieldErrors?: Record<string, string>;

  constructor(
    message: string,
    status: number,
    options?: { retryAfterSeconds?: number; fieldErrors?: Record<string, string> }
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.retryAfterSeconds = options?.retryAfterSeconds;
    this.fieldErrors = options?.fieldErrors;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (init?.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(url, {
    ...init,
    headers,
    credentials: 'same-origin',
  });

  const retryHeader = response.headers.get('retry-after');
  const retryAfterSeconds = retryHeader ? Number.parseInt(retryHeader, 10) : undefined;

  let payload: unknown = null;
  const text = await response.text();
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { error: text };
    }
  }

  if (!response.ok) {
    const obj = (payload && typeof payload === 'object' ? payload : {}) as {
      error?: string;
      message?: string;
      fieldErrors?: Record<string, string>;
    };
    throw new ApiError(
      obj.error || obj.message || `Request failed (${response.status})`,
      response.status,
      {
        retryAfterSeconds: Number.isFinite(retryAfterSeconds) ? retryAfterSeconds : undefined,
        fieldErrors: obj.fieldErrors,
      }
    );
  }

  return payload as T;
}

export const zillBillApi = {
  // Public & Runtime
  getRuntimeConfig(): Promise<RuntimeConfig> {
    return requestJson<RuntimeConfig>('/api/v1/runtime-config');
  },

  getPackages(): Promise<PackagesResponse> {
    return requestJson<PackagesResponse>('/api/v1/packages');
  },

  submitInquiry(payload: InquirySubmission): Promise<InquiryResponse> {
    return requestJson<InquiryResponse>('/api/inquiries', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  submitDemoRequest(payload: {
    full_name: string;
    business_email: string;
    phone: string;
    restaurant_name: string;
    business_type: string;
    locations: number;
    country: string;
    message?: string;
  }): Promise<{ id: string; status: 'new' }> {
    return requestJson('/api/v1/demo-requests', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Auth (same-origin cookie session — tokens never reach JS)
  getMe(): Promise<AuthSession> {
    return requestJson<AuthSession>('/api/v1/auth/me');
  },

  exchangeAuthCallback(payload: {
    code: string;
    code_verifier: string;
    redirect_uri: string;
    nonce: string;
  }): Promise<AuthSession> {
    return requestJson<AuthSession>('/api/v1/auth/callback', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  previewAuthorize(payload: {
    persona: 'new_customer' | 'returning_customer' | 'master_admin';
    email?: string;
    name?: string;
    code_challenge: string;
    state: string;
    nonce: string;
    redirect_uri: string;
  }): Promise<{ code: string; state: string }> {
    return requestJson('/api/v1/auth/preview-authorize', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  logout(): Promise<{ authenticated: false }> {
    return requestJson('/api/v1/auth/logout', { method: 'POST' });
  },

  // Customer Dashboard & Onboarding
  getDashboard(): Promise<DashboardResponse> {
    return requestJson<DashboardResponse>('/api/v1/dashboard');
  },

  submitOnboarding(payload: OnboardingRequest): Promise<DashboardResponse> {
    return requestJson<DashboardResponse>('/api/v1/onboarding', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Tenant Subdomain & Staff PIN
  resolveTenant(slug?: string): Promise<TenantResolveResponse> {
    const query = slug ? `?slug=${encodeURIComponent(slug)}` : '';
    return requestJson<TenantResolveResponse>(`/api/v1/tenant/resolve${query}`);
  },

  getTenantAccess(slug: string): Promise<TenantAccessResponse> {
    return requestJson<TenantAccessResponse>(`/api/v1/tenant/${encodeURIComponent(slug)}/access`);
  },

  verifyTenantPin(
    pin: string,
    slug?: string,
    surface?: string
  ): Promise<{ authenticated: boolean; slug: string; role?: string; sessionToken?: string }> {
    return requestJson('/api/v1/tenant/pin', {
      method: 'POST',
      body: JSON.stringify({ pin, ...(slug ? { slug } : {}), ...(surface ? { surface } : {}) }),
    });
  },

  enterOwnerTenant(slug: string): Promise<{
    authenticated: boolean;
    slug: string;
    role: string;
    sessionToken?: string;
    plan_id?: string;
    restaurant_name?: string;
  }> {
    return requestJson(`/api/v1/tenant/${encodeURIComponent(slug)}/enter-owner`, {
      method: 'POST',
    });
  },

  // Super Admin (Master Admin Only)
  getAdminStats(): Promise<AdminStats> {
    return requestJson<AdminStats>('/api/v1/admin/stats');
  },

  getAdminTenants(): Promise<{ tenants: AdminTenantView[]; count: number }> {
    return requestJson('/api/v1/admin/tenants');
  },

  provisionAdminTenant(payload: {
    restaurant_name: string;
    owner_name: string;
    owner_email: string;
    plan: 'starter' | 'growth' | 'pro';
    branch_name: string;
    tables_count: number;
    staff_pin: string;
    sendqon_addon?: boolean;
    menu_items: Array<{ name: string; price_paisa: number }>;
  }): Promise<{ tenant: AdminTenantView }> {
    return requestJson('/api/v1/admin/tenants/provision', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getAdminTenantDetail(slug: string): Promise<{ tenant: AdminTenantView }> {
    return requestJson(`/api/v1/admin/tenants/${encodeURIComponent(slug)}`);
  },

  suspendTenant(slug: string): Promise<{ tenant: AdminTenantView }> {
    return requestJson(`/api/v1/admin/tenants/${encodeURIComponent(slug)}/suspend`, {
      method: 'POST',
    });
  },

  activateTenant(slug: string): Promise<{ tenant: AdminTenantView }> {
    return requestJson(`/api/v1/admin/tenants/${encodeURIComponent(slug)}/activate`, {
      method: 'POST',
    });
  },

  extendTenantTrial(slug: string, days: number): Promise<{ tenant: AdminTenantView }> {
    return requestJson(`/api/v1/admin/tenants/${encodeURIComponent(slug)}/extend-trial`, {
      method: 'POST',
      body: JSON.stringify({ days }),
    });
  },

  getAdminInvoices(): Promise<{ invoices: AdminInvoiceView[]; count: number }> {
    return requestJson('/api/v1/admin/invoices');
  },

  markInvoicePaid(id: string): Promise<{ invoice: AdminInvoiceView }> {
    return requestJson(`/api/v1/admin/invoices/${encodeURIComponent(id)}/mark-paid`, {
      method: 'POST',
    });
  },

  getAdminDemoRequests(limit = 100): Promise<{ demo_requests: AdminDemoRequestView[]; count: number }> {
    return requestJson(`/api/v1/admin/demo-requests?limit=${encodeURIComponent(String(limit))}`);
  },

  updateDemoRequestStatus(
    id: string,
    status: DemoRequestStatus
  ): Promise<{ demo_request: AdminDemoRequestView }> {
    return requestJson(`/api/v1/admin/demo-requests/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    });
  },

  runAdminBillingCycle(): Promise<BillingRunResult> {
    return requestJson<BillingRunResult>('/api/v1/admin/billing/run', {
      method: 'POST',
    });
  },
};
