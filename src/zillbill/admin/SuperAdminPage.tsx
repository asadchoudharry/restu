import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CalendarPlus,
  CheckCircle2,
  ChefHat,
  ExternalLink,
  Inbox,
  Layers,
  LayoutDashboard,
  LineChart,
  LogOut,
  Menu,
  Monitor,
  Play,
  Plus,
  Receipt,
  Search,
  ShieldAlert,
  Smartphone,
  X,
} from 'lucide-react';
import {
  BrandLogo,
  EmptyState,
  ErrorBanner,
  LoadingRows,
  StatusText,
} from '../components/UiPrimitives';
import { useZillBill } from '../context/ZillBillContext';
import { ApiError, zillBillApi } from '../lib/api';
import {
  formatDateTime,
  formatMonthlyPkrFromPaisa,
  formatPkrFromPaisa,
  formatShortDate,
} from '../lib/format';
import { useDocumentMeta, ZbLink } from '../lib/router';
import type {
  AdminDemoRequestView,
  AdminInvoiceView,
  AdminStats,
  AdminTenantView,
  DemoRequestStatus,
} from '../types';

type AdminTab = 'overview' | 'tenants' | 'invoices' | 'demos' | 'plans';

function subscriptionTone(status: string): 'positive' | 'warning' | 'danger' | 'neutral' {
  if (status === 'active') return 'positive';
  if (status === 'trial') return 'warning';
  if (status === 'expired' || status === 'suspended') return 'danger';
  return 'neutral';
}

function invoiceTone(status?: string): 'positive' | 'warning' | 'danger' | 'neutral' {
  if (status === 'paid') return 'positive';
  if (status === 'unpaid') return 'warning';
  return 'neutral';
}

function demoTone(status: DemoRequestStatus): 'positive' | 'warning' | 'danger' | 'neutral' {
  if (status === 'new') return 'warning';
  if (status === 'contacted') return 'positive';
  return 'neutral';
}

export function SuperAdminPage() {
  const {
    session,
    sessionLoading,
    packages,
    packagesLoading,
    startLogin,
    logout,
    notify,
    confirm,
  } = useZillBill();

  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [stats, setStats] = useState<AdminStats | null>(null);
  const [tenants, setTenants] = useState<AdminTenantView[]>([]);
  const [invoices, setInvoices] = useState<AdminInvoiceView[]>([]);
  const [demos, setDemos] = useState<AdminDemoRequestView[]>([]);

  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [tenantQuery, setTenantQuery] = useState('');
  const [tenantFilter, setTenantFilter] = useState<'all' | 'trial' | 'active' | 'expired' | 'suspended'>('all');
  const [invoiceFilter, setInvoiceFilter] = useState<'all' | 'unpaid' | 'paid' | 'void'>('all');
  const [demoFilter, setDemoFilter] = useState<'all' | DemoRequestStatus>('all');

  // Tenant Detail Drawer
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [drawerTenant, setDrawerTenant] = useState<AdminTenantView | null>(null);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [extendDays, setExtendDays] = useState('7');
  const [actionBusy, setActionBusy] = useState(false);

  // Master Admin Provision Restaurant Modal
  const [provisionOpen, setProvisionOpen] = useState(false);
  const [provBusy, setProvBusy] = useState(false);
  const [provError, setProvError] = useState<string | null>(null);
  const [provName, setProvName] = useState('');
  const [provOwnerName, setProvOwnerName] = useState('');
  const [provOwnerEmail, setProvOwnerEmail] = useState('');
  const [provPlan, setProvPlan] = useState<'starter' | 'growth' | 'pro'>('growth');
  const [provBranch, setProvBranch] = useState('');
  const [provTables, setProvTables] = useState('14');
  const [provPin, setProvPin] = useState('1234');
  const [provSendqon, setProvSendqon] = useState(false);
  const [provMenuText, setProvMenuText] = useState(
    'Signature Karahi:2200\nGrilled Tikka Platter:1450\nGarlic Naan:120\nMint Margarita:420'
  );

  useDocumentMeta({
    title: 'Super Admin — Zill Bill',
    description: 'Master admin console for Zill Bill tenants, invoices, demo requests, and plans.',
    canonicalPath: '/admin',
  });

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    setError(null);
    setForbidden(false);
    try {
      const [statsRes, tenantsRes, invoicesRes, demosRes] = await Promise.all([
        zillBillApi.getAdminStats(),
        zillBillApi.getAdminTenants(),
        zillBillApi.getAdminInvoices(),
        zillBillApi.getAdminDemoRequests(100),
      ]);
      setStats(statsRes);
      setTenants(tenantsRes.tenants);
      setInvoices(invoicesRes.invoices);
      setDemos(demosRes.demo_requests);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setForbidden(true);
      } else if (err instanceof ApiError && err.status === 401) {
        setError('Please sign in with your master admin account.');
      } else {
        setError(err instanceof Error ? err.message : 'Failed to load admin console data.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (sessionLoading) return;
    if (!session.authenticated) {
      setLoading(false);
      return;
    }
    if (!session.master_admin) {
      setForbidden(true);
      setLoading(false);
      return;
    }
    void loadAdminData();
  }, [loadAdminData, session.authenticated, session.master_admin, sessionLoading]);

  const openTenantDrawer = async (slug: string) => {
    setSelectedSlug(slug);
    setDrawerLoading(true);
    setExtendDays('7');
    try {
      const res = await zillBillApi.getAdminTenantDetail(slug);
      setDrawerTenant(res.tenant);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to load tenant details.', 'error');
      setSelectedSlug(null);
    } finally {
      setDrawerLoading(false);
    }
  };

  const refreshAfterMutation = async (slugToRefresh?: string) => {
    await loadAdminData();
    if (slugToRefresh) {
      try {
        const res = await zillBillApi.getAdminTenantDetail(slugToRefresh);
        setDrawerTenant(res.tenant);
      } catch {
        // Ignore if drawer closed
      }
    }
  };

  const handleMarkPaid = (invoiceId: string, restaurantName: string, slug?: string) => {
    confirm({
      title: 'Mark invoice as paid?',
      description: `Confirm bank-transfer payment for ${restaurantName} (${invoiceId}). This activates the subscription, unsuspends the tenant if needed, and extends the billing period by one month.`,
      confirmLabel: 'Mark Paid',
      tone: 'primary',
      onConfirm: async () => {
        setActionBusy(true);
        try {
          await zillBillApi.markInvoicePaid(invoiceId);
          notify(`Invoice ${invoiceId} marked paid.`, 'success');
          await refreshAfterMutation(slug);
        } catch (err) {
          notify(err instanceof Error ? err.message : 'Could not mark invoice paid.', 'error');
        } finally {
          setActionBusy(false);
        }
      },
    });
  };

  const handleSuspendTenant = (tenant: AdminTenantView) => {
    confirm({
      title: `Suspend ${tenant.restaurant_name}?`,
      description: `Suspending ${tenant.slug}.zillbill.com immediately pauses tenant surface access until reactivated or marked paid.`,
      confirmLabel: 'Suspend Tenant',
      tone: 'danger',
      onConfirm: async () => {
        setActionBusy(true);
        try {
          await zillBillApi.suspendTenant(tenant.slug);
          notify(`${tenant.restaurant_name} suspended.`, 'info');
          await refreshAfterMutation(tenant.slug);
        } catch (err) {
          notify(err instanceof Error ? err.message : 'Could not suspend tenant.', 'error');
        } finally {
          setActionBusy(false);
        }
      },
    });
  };

  const handleActivateTenant = (tenant: AdminTenantView) => {
    confirm({
      title: `Activate ${tenant.restaurant_name}?`,
      description: `Activates ${tenant.slug}.zillbill.com and restarts an expired or suspended subscription for one active month.`,
      confirmLabel: 'Activate Tenant',
      tone: 'primary',
      onConfirm: async () => {
        setActionBusy(true);
        try {
          await zillBillApi.activateTenant(tenant.slug);
          notify(`${tenant.restaurant_name} activated.`, 'success');
          await refreshAfterMutation(tenant.slug);
        } catch (err) {
          notify(err instanceof Error ? err.message : 'Could not activate tenant.', 'error');
        } finally {
          setActionBusy(false);
        }
      },
    });
  };

  const handleExtendTrial = async (tenant: AdminTenantView) => {
    const parsedDays = Number.parseInt(extendDays, 10);
    if (!Number.isInteger(parsedDays) || parsedDays < 1 || parsedDays > 365) {
      notify('Trial extension must be an integer between 1 and 365 days.', 'error');
      return;
    }
    setActionBusy(true);
    try {
      await zillBillApi.extendTenantTrial(tenant.slug, parsedDays);
      notify(`Extended trial for ${tenant.restaurant_name} by ${parsedDays} day(s).`, 'success');
      await refreshAfterMutation(tenant.slug);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not extend trial.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleDemoStatusChange = async (reqItem: AdminDemoRequestView, nextStatus: DemoRequestStatus) => {
    try {
      await zillBillApi.updateDemoRequestStatus(reqItem.id, nextStatus);
      setDemos((prev) => prev.map((d) => (d.id === reqItem.id ? { ...d, status: nextStatus } : d)));
      const nextStats = await zillBillApi.getAdminStats();
      setStats(nextStats);
      notify(`Demo request moved to ${nextStatus}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update demo request status.', 'error');
    }
  };

  const handleProvisionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setProvError(null);

    const parsedTables = Number.parseInt(provTables, 10);
    if (!Number.isInteger(parsedTables) || parsedTables < 0 || parsedTables > 500) {
      setProvError('Tables count must be an integer between 0 and 500.');
      return;
    }
    if (!/^\d{4,6}$/.test(provPin.trim())) {
      setProvError('Staff PIN must be 4 to 6 numeric digits.');
      return;
    }

    const menuItems = provMenuText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [rawName, rawPrice] = line.split(':');
        const pkr = Number.parseFloat((rawPrice || '0').trim());
        return {
          name: (rawName || '').trim(),
          price_paisa: Number.isFinite(pkr) && pkr >= 0 ? Math.round(pkr * 100) : 0,
        };
      })
      .filter((item) => item.name.length > 0);

    setProvBusy(true);
    try {
      const res = await zillBillApi.provisionAdminTenant({
        restaurant_name: provName.trim(),
        owner_name: provOwnerName.trim(),
        owner_email: provOwnerEmail.trim().toLowerCase(),
        plan: provPlan,
        branch_name: provBranch.trim(),
        tables_count: parsedTables,
        staff_pin: provPin.trim(),
        sendqon_addon: provSendqon,
        menu_items: menuItems,
      });
      notify(
        `Provisioned ${res.tenant.restaurant_name} (${res.tenant.subdomain}) with live POS workspace.`,
        'success'
      );
      setProvisionOpen(false);
      setProvName('');
      setProvOwnerName('');
      setProvOwnerEmail('');
      setProvBranch('');
      setProvTables('14');
      setProvPin('1234');
      setProvSendqon(false);
      await loadAdminData();
      setActiveTab('tenants');
      void openTenantDrawer(res.tenant.slug);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Unable to provision restaurant.';
      setProvError(msg);
      notify(msg, 'error');
    } finally {
      setProvBusy(false);
    }
  };

  const handleRunBillingCycle = () => {
    confirm({
      title: 'Run billing cycle now?',
      description:
        'Checks all trials past expiry, transitions overdue subscriptions to expired, suspends overdue tenants, creates non-duplicate renewal invoices, and queues reminders.',
      confirmLabel: 'Run Billing Cycle',
      tone: 'primary',
      onConfirm: async () => {
        try {
          const res = await zillBillApi.runAdminBillingCycle();
          notify(
            `Billing run complete: ${res.expired} expired, ${res.tenants_suspended} suspended, ${res.renewal_invoices} renewal invoice(s), ${res.reminders_queued} reminder(s) queued.`,
            'success'
          );
          await loadAdminData();
        } catch (err) {
          notify(err instanceof Error ? err.message : 'Billing cycle failed.', 'error');
        }
      },
    });
  };

  const filteredTenants = useMemo(() => {
    const q = tenantQuery.trim().toLowerCase();
    return tenants.filter((t) => {
      if (tenantFilter !== 'all') {
        if (tenantFilter === 'suspended') {
          if (t.tenant_status !== 'suspended' && t.subscription_status !== 'suspended') return false;
        } else if (t.subscription_status !== tenantFilter) {
          return false;
        }
      }
      if (!q) return true;
      return (
        t.restaurant_name.toLowerCase().includes(q) ||
        t.slug.toLowerCase().includes(q) ||
        t.owner_email.toLowerCase().includes(q) ||
        t.branch_name.toLowerCase().includes(q)
      );
    });
  }, [tenantFilter, tenantQuery, tenants]);

  const filteredInvoices = useMemo(() => {
    if (invoiceFilter === 'all') return invoices;
    return invoices.filter((i) => i.status === invoiceFilter);
  }, [invoiceFilter, invoices]);

  const filteredDemos = useMemo(() => {
    if (demoFilter === 'all') return demos;
    return demos.filter((d) => d.status === demoFilter);
  }, [demoFilter, demos]);

  // 1. Login Gate when logged out
  if (!sessionLoading && !session.authenticated) {
    return (
      <div className="min-h-screen bg-[#101820] text-[#F7F8F3] flex flex-col zb-dark-surface">
        <header className="border-b border-white/10">
          <div className="mx-auto max-w-5xl px-4 sm:px-6 h-[68px] flex items-center justify-between">
            <ZbLink to="/" ariaLabel="Zill Bill Home">
              <BrandLogo variant="light" className="h-7 w-auto" />
            </ZbLink>
            <ZbLink
              to="/book-demo"
              className="inline-flex items-center min-h-[44px] px-4 rounded-lg bg-[#C8F546] text-sm font-bold text-[#101820]"
            >
              Book a Demo
            </ZbLink>
          </div>
        </header>
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-md rounded-2xl border border-white/12 bg-white/[0.04] p-8 text-center space-y-5">
            <div className="mx-auto h-12 w-12 rounded-xl bg-[#C8F546] text-[#101820] inline-flex items-center justify-center">
              <ShieldAlert className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-[#F7F8F3]">Zill Bill Master Admin</h1>
              <p className="mt-2 text-sm text-[#F7F8F3]/70">
                Sign in with your master administrator Keycloak account. You will return directly to <span className="font-mono-tabular text-[#C8F546]">/admin</span>.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void startLogin({ returnTo: '/admin' })}
              className="w-full min-h-[48px] rounded-xl bg-[#C8F546] text-[#101820] text-sm font-bold hover:bg-[#B8E635]"
            >
              Log in with Keycloak
            </button>
          </div>
        </main>
      </div>
    );
  }

  // 2. Clean "Master admin only" gate for non-master authenticated users
  if (!sessionLoading && (forbidden || !session.master_admin)) {
    return (
      <div className="min-h-screen bg-[#F7F8F3] text-[#101820] flex flex-col">
        <header className="border-b border-[#101820]/10 bg-white">
          <div className="mx-auto max-w-5xl px-4 sm:px-6 h-[68px] flex items-center justify-between">
            <ZbLink to="/" ariaLabel="Zill Bill Home">
              <BrandLogo variant="dark" className="h-7 w-auto" />
            </ZbLink>
            <div className="flex items-center gap-3">
              <ZbLink
                to="/dashboard"
                className="inline-flex items-center min-h-[44px] px-4 rounded-lg bg-[#C8F546] text-sm font-bold text-[#101820]"
              >
                Dashboard
              </ZbLink>
              <button
                type="button"
                onClick={() => void logout()}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-lg border border-[#101820]/15 text-sm font-semibold text-[#101820]"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                Log out
              </button>
            </div>
          </div>
        </header>
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-md rounded-2xl border border-[#101820]/12 bg-white p-8 text-center space-y-4">
            <div className="mx-auto h-11 w-11 rounded-xl bg-[#101820] text-[#C8F546] inline-flex items-center justify-center">
              <ShieldAlert className="h-5 w-5" aria-hidden="true" />
            </div>
            <h1 className="text-2xl font-bold text-[#101820]">Master admin only</h1>
            <p className="text-sm text-[#64748B]">
              Signed in as <span className="font-mono-tabular text-[#101820]">{session.email}</span>. This console is restricted strictly to the Zill Bill master administrator account.
            </p>
            <div className="pt-2 flex flex-wrap justify-center gap-3">
              <ZbLink
                to="/dashboard"
                className="inline-flex items-center min-h-[44px] px-5 rounded-xl bg-[#C8F546] text-sm font-bold text-[#101820]"
              >
                Go to Dashboard
              </ZbLink>
              <button
                type="button"
                onClick={() => void logout()}
                className="min-h-[44px] px-4 rounded-xl border border-[#101820]/15 text-sm font-semibold text-[#101820]"
              >
                Switch Account
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  const NAV_ITEMS: { id: AdminTab; label: string; icon: React.ReactNode; count?: number }[] = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="h-4 w-4 shrink-0" /> },
    { id: 'tenants', label: 'Tenants', icon: <Building2 className="h-4 w-4 shrink-0" />, count: tenants.length },
    { id: 'invoices', label: 'Invoices', icon: <Receipt className="h-4 w-4 shrink-0" />, count: stats?.unpaid_invoices },
    { id: 'demos', label: 'Demo Requests', icon: <Inbox className="h-4 w-4 shrink-0" />, count: stats?.demo_requests_pending },
    { id: 'plans', label: 'Plans', icon: <Layers className="h-4 w-4 shrink-0" /> },
  ];

  const SidebarBody = (
    <div className="flex flex-col h-full justify-between p-5">
      <div className="space-y-8">
        <div className="flex items-center justify-between">
          <ZbLink to="/" ariaLabel="Zill Bill Home" className="inline-flex items-center min-h-[44px]">
            <BrandLogo variant="light" className="h-7 w-auto" />
          </ZbLink>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close admin sidebar"
            className="lg:hidden min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-white/75"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav aria-label="Super admin sections" className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileNavOpen(false);
                }}
                className={`w-full flex items-center justify-between min-h-[44px] px-3.5 rounded-xl text-sm font-semibold transition-colors ${
                  active
                    ? 'bg-white/10 text-[#C8F546]'
                    : 'text-[#F7F8F3]/80 hover:bg-white/5 hover:text-white'
                }`}
              >
                <span className="inline-flex items-center gap-3">
                  {item.icon}
                  <span>{item.label}</span>
                </span>
                {typeof item.count === 'number' && item.count > 0 && (
                  <span className="font-mono-tabular text-xs opacity-75">{item.count}</span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="pt-5 border-t border-white/10 space-y-3">
        <div className="px-1">
          <p className="text-xs font-semibold text-[#C8F546]">Master Admin</p>
          <p className="text-xs text-[#F7F8F3]/70 truncate mt-0.5">{session.email}</p>
        </div>
        <button
          type="button"
          onClick={() => void logout()}
          className="w-full inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl border border-white/15 text-sm font-semibold text-[#F7F8F3] hover:bg-white/5"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          Log out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F7F8F3] text-[#101820] flex">
      {/* Desktop Dark Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 bg-[#101820] text-[#F7F8F3] zb-dark-surface">
        <div className="sticky top-0 h-screen">{SidebarBody}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-72 max-w-[85vw] bg-[#101820] text-[#F7F8F3] h-full zb-dark-surface">
            {SidebarBody}
          </div>
          <button
            type="button"
            aria-label="Close navigation backdrop"
            onClick={() => setMobileNavOpen(false)}
            className="flex-1 bg-black/50"
          />
        </div>
      )}

      {/* Content Area */}
      <div className="flex-1 min-w-0 flex flex-col pb-20 lg:pb-0">
        <header className="sticky top-0 z-30 h-[68px] border-b border-[#101820]/10 bg-white/95 backdrop-blur-md px-4 sm:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open admin menu"
              className="lg:hidden min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-[#101820]/12"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <p className="text-xs text-[#64748B]">Zill Bill Master Admin</p>
              <h1 className="text-base sm:text-lg font-bold text-[#101820] capitalize truncate">
                {activeTab === 'demos' ? 'Demo Requests' : activeTab}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <ZbLink
              to="/dashboard"
              className="hidden sm:inline-flex items-center min-h-[44px] px-3.5 text-sm font-semibold text-[#101820] hover:text-[#64748B] whitespace-nowrap"
            >
              Dashboard
            </ZbLink>
            <button
              type="button"
              onClick={() => void logout()}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-lg border border-[#101820]/15 bg-white text-sm font-semibold text-[#101820] hover:bg-[#F7F8F3] whitespace-nowrap"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              Log out
            </button>
          </div>
        </header>

        <main className="flex-1 mx-auto w-full max-w-6xl px-4 sm:px-8 py-8 space-y-6">
          {error && <ErrorBanner message={error} onRetry={() => void loadAdminData()} />}

          {loading ? (
            <div className="rounded-2xl border border-[#101820]/10 bg-white p-8">
              <LoadingRows rows={6} />
            </div>
          ) : (
            <>
              {/* SCREEN 1: OVERVIEW */}
              {activeTab === 'overview' && stats && (
                <div className="space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <h2 className="text-xl font-bold text-[#101820]">Platform Overview</h2>
                      <p className="text-sm text-[#64748B]">
                        Live tenant counts, PKR billing totals, and inbound demo requests from Zill Bill Engine.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setProvError(null);
                          setProvisionOpen(true);
                        }}
                        className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2 rounded-xl bg-[#C8F546] text-sm font-bold text-[#101820] hover:bg-[#B8E635] whitespace-nowrap"
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        Provision Restaurant
                      </button>
                      <button
                        type="button"
                        onClick={handleRunBillingCycle}
                        className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-xl border border-[#101820]/15 bg-white text-sm font-semibold text-[#101820] hover:bg-[#F7F8F3] whitespace-nowrap"
                      >
                        <Play className="h-4 w-4" aria-hidden="true" />
                        Run Billing Cycle
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="rounded-xl border border-[#101820]/10 bg-white p-5">
                      <p className="text-xs font-medium text-[#64748B]">Total Tenants</p>
                      <p className="mt-2 text-2xl font-extrabold font-mono-tabular text-[#101820]">
                        {stats.tenants_total}
                      </p>
                      <p className="mt-1.5 text-xs text-[#64748B] font-mono-tabular">
                        {stats.active} active · {stats.trial} trial · {stats.expired} expired · {stats.suspended} suspended
                      </p>
                    </div>

                    <div className="rounded-xl border border-[#101820]/10 bg-white p-5">
                      <p className="text-xs font-medium text-[#64748B]">Expected Monthly</p>
                      <p className="mt-2 text-2xl font-extrabold font-mono-tabular text-[#101820]">
                        {formatPkrFromPaisa(stats.expected_monthly_paisa)}
                      </p>
                      <p className="mt-1.5 text-xs text-[#64748B]">Active &amp; trial monthly run rate</p>
                    </div>

                    <div className="rounded-xl border border-[#101820]/10 bg-white p-5">
                      <p className="text-xs font-medium text-[#64748B]">Unpaid Invoices</p>
                      <p className="mt-2 text-2xl font-extrabold font-mono-tabular text-[#101820]">
                        {formatPkrFromPaisa(stats.unpaid_paisa)}
                      </p>
                      <p className="mt-1.5 text-xs text-[#64748B] font-mono-tabular">
                        {stats.unpaid_invoices} unpaid · {formatPkrFromPaisa(stats.paid_paisa)} paid
                      </p>
                    </div>

                    <div className="rounded-xl border border-[#101820]/10 bg-white p-5">
                      <p className="text-xs font-medium text-[#64748B]">Demo Requests</p>
                      <p className="mt-2 text-2xl font-extrabold font-mono-tabular text-[#101820]">
                        {stats.demo_requests_pending}
                      </p>
                      <p className="mt-1.5 text-xs text-[#64748B] font-mono-tabular">
                        Pending new leads · {stats.demo_requests_total} total
                      </p>
                    </div>
                  </div>

                  {/* Quick Jump Lists */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <div className="rounded-2xl border border-[#101820]/10 bg-white p-6">
                      <div className="flex items-center justify-between mb-4">
                        <h3 className="text-base font-bold text-[#101820]">Recent Tenants</h3>
                        <button
                          type="button"
                          onClick={() => setActiveTab('tenants')}
                          className="text-xs font-semibold text-[#101820] underline underline-offset-4"
                        >
                          View all
                        </button>
                      </div>
                      <div className="divide-y divide-[#101820]/8">
                        {tenants.slice(0, 5).map((t) => (
                          <button
                            key={t.slug}
                            type="button"
                            onClick={() => void openTenantDrawer(t.slug)}
                            className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-[#F7F8F3] px-2 -mx-2 rounded-lg transition-colors"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-[#101820] truncate">{t.restaurant_name}</p>
                              <p className="text-xs font-mono-tabular text-[#64748B] truncate">{t.subdomain}</p>
                            </div>
                            <StatusText status={subscriptionTone(t.subscription_status)} label={t.subscription_status} />
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-2xl border border-[#101820]/10 bg-white p-6">
                      <div className="flex items-center justify-between mb-4">
                        <h3 className="text-base font-bold text-[#101820]">Latest Demo Requests</h3>
                        <button
                          type="button"
                          onClick={() => setActiveTab('demos')}
                          className="text-xs font-semibold text-[#101820] underline underline-offset-4"
                        >
                          Manage pipeline
                        </button>
                      </div>
                      <div className="divide-y divide-[#101820]/8">
                        {demos.slice(0, 5).map((d) => (
                          <div key={d.id} className="py-3 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-[#101820] truncate">{d.restaurant_name}</p>
                              <p className="text-xs text-[#64748B] truncate">
                                {d.full_name} · {d.locations} location(s)
                              </p>
                            </div>
                            <StatusText status={demoTone(d.status)} label={d.status} />
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* SCREEN 2: TENANTS */}
              {activeTab === 'tenants' && (
                <div className="space-y-5">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="relative flex-1 max-w-md">
                      <Search className="h-4 w-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                      <input
                        type="search"
                        value={tenantQuery}
                        onChange={(e) => setTenantQuery(e.target.value)}
                        placeholder="Search restaurant, slug, branch, or owner email..."
                        className="w-full min-h-[44px] rounded-xl border border-[#101820]/15 bg-white pl-10 pr-4 text-sm text-[#101820]"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <div className="flex items-center gap-1 p-1 rounded-xl bg-[#101820]/[0.06] overflow-x-auto">
                        {(['all', 'trial', 'active', 'expired', 'suspended'] as const).map((status) => (
                          <button
                            key={status}
                            type="button"
                            onClick={() => setTenantFilter(status)}
                            className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold capitalize transition-colors whitespace-nowrap ${
                              tenantFilter === status
                                ? 'bg-white text-[#101820] shadow-xs'
                                : 'text-[#64748B] hover:text-[#101820]'
                            }`}
                          >
                            {status}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setProvError(null);
                          setProvisionOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-xl bg-[#C8F546] text-xs font-bold text-[#101820] hover:bg-[#B8E635] whitespace-nowrap"
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        Provision Restaurant
                      </button>
                    </div>
                  </div>

                  {filteredTenants.length === 0 ? (
                    <EmptyState
                      title="No tenants match this filter"
                      description="Clear your search query or select a different subscription status filter."
                      action={
                        <button
                          type="button"
                          onClick={() => {
                            setTenantQuery('');
                            setTenantFilter('all');
                          }}
                          className="min-h-[44px] px-4 rounded-xl border border-[#101820]/15 text-sm font-semibold text-[#101820]"
                        >
                          Reset filters
                        </button>
                      }
                    />
                  ) : (
                    <div className="rounded-2xl border border-[#101820]/12 bg-white overflow-hidden">
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead>
                            <tr className="border-b border-[#101820]/10 bg-[#F7F8F3] text-xs font-semibold text-[#64748B]">
                              <th className="px-5 py-3.5">Restaurant &amp; Subdomain</th>
                              <th className="px-5 py-3.5">Owner</th>
                              <th className="px-5 py-3.5">Plan</th>
                              <th className="px-5 py-3.5">Subscription</th>
                              <th className="px-5 py-3.5">Invoice</th>
                              <th className="px-5 py-3.5 text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#101820]/8">
                            {filteredTenants.map((t) => (
                              <tr key={t.slug} className="hover:bg-[#F7F8F3]/60 transition-colors">
                                <td className="px-5 py-3.5">
                                  <div className="font-semibold text-[#101820]">{t.restaurant_name}</div>
                                  <div className="text-xs font-mono-tabular text-[#64748B]">{t.subdomain}</div>
                                </td>
                                <td className="px-5 py-3.5">
                                  <div className="text-[#101820]">{t.owner_name || '—'}</div>
                                  <div className="text-xs text-[#64748B]">{t.owner_email}</div>
                                </td>
                                <td className="px-5 py-3.5">
                                  <div className="font-medium text-[#101820]">{t.plan_name}</div>
                                  <div className="text-xs font-mono-tabular text-[#64748B]">
                                    {formatMonthlyPkrFromPaisa(t.monthly_paisa)}
                                  </div>
                                </td>
                                <td className="px-5 py-3.5">
                                  <StatusText
                                    status={subscriptionTone(t.subscription_status)}
                                    label={`${t.subscription_status} · ${t.tenant_status}`}
                                  />
                                </td>
                                <td className="px-5 py-3.5">
                                  {t.invoice_status ? (
                                    <StatusText status={invoiceTone(t.invoice_status)} label={t.invoice_status} />
                                  ) : (
                                    <span className="text-xs text-[#64748B]">—</span>
                                  )}
                                </td>
                                <td className="px-5 py-3.5 text-right">
                                  <div className="inline-flex items-center gap-2">
                                    {t.tenant_status !== 'suspended' && (
                                      <ZbLink
                                        to={`/t/${t.slug}/pos`}
                                        className="inline-flex items-center min-h-[40px] px-3 rounded-lg bg-[#C8F546] text-xs font-bold text-[#101820] hover:bg-[#B8E635] whitespace-nowrap"
                                      >
                                        Live POS
                                      </ZbLink>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => void openTenantDrawer(t.slug)}
                                      className="min-h-[40px] px-3.5 rounded-lg border border-[#101820]/15 bg-white text-xs font-semibold text-[#101820] hover:bg-[#101820] hover:text-[#F7F8F3] transition-colors whitespace-nowrap"
                                    >
                                      Manage
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* SCREEN 3: INVOICES */}
              {activeTab === 'invoices' && (
                <div className="space-y-5">
                  <div className="flex items-center justify-between flex-wrap gap-3">
                    <p className="text-sm text-[#64748B]">
                      Verify offline/bank-transfer payments. Mark paid is idempotent and immediately activates the tenant.
                    </p>
                    <div className="flex items-center gap-1 p-1 rounded-xl bg-[#101820]/[0.06]">
                      {(['all', 'unpaid', 'paid', 'void'] as const).map((status) => (
                        <button
                          key={status}
                          type="button"
                          onClick={() => setInvoiceFilter(status)}
                          className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold capitalize transition-colors ${
                            invoiceFilter === status
                              ? 'bg-white text-[#101820] shadow-xs'
                              : 'text-[#64748B] hover:text-[#101820]'
                          }`}
                        >
                          {status}
                        </button>
                      ))}
                    </div>
                  </div>

                  {filteredInvoices.length === 0 ? (
                    <EmptyState title="No invoices found" description="No invoices match the selected filter." />
                  ) : (
                    <div className="rounded-2xl border border-[#101820]/12 bg-white overflow-hidden">
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead>
                            <tr className="border-b border-[#101820]/10 bg-[#F7F8F3] text-xs font-semibold text-[#64748B]">
                              <th className="px-5 py-3.5">Invoice &amp; Restaurant</th>
                              <th className="px-5 py-3.5">Kind</th>
                              <th className="px-5 py-3.5">Due Date</th>
                              <th className="px-5 py-3.5 text-right">Amount</th>
                              <th className="px-5 py-3.5">Status</th>
                              <th className="px-5 py-3.5 text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#101820]/8">
                            {filteredInvoices.map((inv) => (
                              <tr key={inv.id}>
                                <td className="px-5 py-3.5">
                                  <div className="font-semibold text-[#101820]">{inv.restaurant_name}</div>
                                  <div className="text-xs font-mono-tabular text-[#64748B]">
                                    {inv.id} · {inv.owner_email}
                                  </div>
                                </td>
                                <td className="px-5 py-3.5 capitalize text-[#64748B]">{inv.kind}</td>
                                <td className="px-5 py-3.5 font-mono-tabular text-[#64748B]">{inv.due_date}</td>
                                <td className="px-5 py-3.5 text-right font-mono-tabular font-semibold text-[#101820]">
                                  {formatPkrFromPaisa(inv.amount_paisa)}
                                </td>
                                <td className="px-5 py-3.5">
                                  <StatusText
                                    status={invoiceTone(inv.status)}
                                    label={inv.status === 'paid' && inv.paid_at ? `paid (${formatShortDate(inv.paid_at)})` : inv.status}
                                  />
                                </td>
                                <td className="px-5 py-3.5 text-right">
                                  {inv.status === 'unpaid' ? (
                                    <button
                                      type="button"
                                      disabled={actionBusy}
                                      onClick={() => handleMarkPaid(inv.id, inv.restaurant_name)}
                                      className="min-h-[40px] px-3.5 rounded-lg bg-[#C8F546] text-xs font-bold text-[#101820] hover:bg-[#B8E635] whitespace-nowrap"
                                    >
                                      Mark Paid
                                    </button>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                      Verified
                                    </span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* SCREEN 4: DEMO REQUESTS */}
              {activeTab === 'demos' && (
                <div className="space-y-5">
                  <div className="flex items-center justify-between flex-wrap gap-3">
                    <p className="text-sm text-[#64748B]">
                      Progress inbound leads cleanly across New → Contacted → Closed.
                    </p>
                    <div className="flex items-center gap-1 p-1 rounded-xl bg-[#101820]/[0.06]">
                      {(['all', 'new', 'contacted', 'closed'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setDemoFilter(st)}
                          className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold capitalize transition-colors ${
                            demoFilter === st
                              ? 'bg-white text-[#101820] shadow-xs'
                              : 'text-[#64748B] hover:text-[#101820]'
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                  </div>

                  {filteredDemos.length === 0 ? (
                    <EmptyState title="No demo requests" description="Inbound requests from /book-demo appear here automatically." />
                  ) : (
                    <div className="space-y-3">
                      {filteredDemos.map((reqItem) => (
                        <article
                          key={reqItem.id}
                          className="rounded-2xl border border-[#101820]/12 bg-white p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                        >
                          <div className="space-y-1.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-2.5">
                              <h3 className="text-base font-bold text-[#101820]">{reqItem.restaurant_name}</h3>
                              <StatusText status={demoTone(reqItem.status)} label={reqItem.status} />
                            </div>
                            <p className="text-xs text-[#64748B]">
                              {reqItem.full_name} · {reqItem.business_email} · {reqItem.phone}
                            </p>
                            <p className="text-xs text-[#64748B]">
                              {reqItem.business_type} · <span className="font-mono-tabular">{reqItem.locations}</span> location(s) · {reqItem.country} · Received {formatDateTime(reqItem.created_at)}
                            </p>
                            {reqItem.message && (
                              <p className="text-sm text-[#101820]/85 pt-1">{reqItem.message}</p>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {(['new', 'contacted', 'closed'] as DemoRequestStatus[]).map((target) => {
                              const current = reqItem.status === target;
                              return (
                                <button
                                  key={target}
                                  type="button"
                                  disabled={current}
                                  onClick={() => void handleDemoStatusChange(reqItem, target)}
                                  className={`min-h-[40px] px-3.5 rounded-lg border text-xs font-semibold capitalize transition-colors whitespace-nowrap ${
                                    current
                                      ? 'border-[#101820] bg-[#101820] text-[#C8F546]'
                                      : 'border-[#101820]/15 bg-[#F7F8F3] text-[#101820] hover:bg-[#101820]/[0.08]'
                                  }`}
                                >
                                  {target}
                                </button>
                              );
                            })}
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* SCREEN 5: PLANS (Live from GET /api/v1/packages) */}
              {activeTab === 'plans' && (
                <div className="space-y-6">
                  <div>
                    <h2 className="text-xl font-bold text-[#101820]">Live Plan Catalog</h2>
                    <p className="text-sm text-[#64748B] mt-1">
                      Single source of truth fetched directly from <span className="font-mono-tabular">/api/v1/packages</span> (stored in integer paisa).
                    </p>
                  </div>

                  {packagesLoading && !packages ? (
                    <LoadingRows rows={3} />
                  ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                      {(packages?.plans || []).map((plan) => (
                        <div key={plan.id} className="rounded-2xl border border-[#101820]/12 bg-white p-6 space-y-4">
                          <div className="flex items-baseline justify-between">
                            <h3 className="text-lg font-bold text-[#101820]">{plan.name}</h3>
                            {plan.popular && (
                              <span className="text-xs font-semibold text-emerald-700">Most Popular</span>
                            )}
                          </div>
                          <div>
                            <p className="text-2xl font-extrabold font-mono-tabular text-[#101820]">
                              {formatMonthlyPkrFromPaisa(plan.monthly_paisa)}
                            </p>
                            <p className="text-xs font-mono-tabular text-[#64748B] mt-0.5">
                              {plan.monthly_paisa} paisa · {plan.trial_days}-day trial · {plan.branches} branch(es)
                            </p>
                          </div>
                          <ul className="space-y-2 text-xs text-[#64748B] pt-2 border-t border-[#101820]/10">
                            {plan.features.map((f) => (
                              <li key={f}>• {f}</li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="rounded-xl border border-[#101820]/10 bg-white p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[#64748B]">
                    <p>
                      <strong className="text-[#101820]">Sendqon integration:</strong> Opt-ins never change Zill Bill invoices. Sendqon pricing and billing live exclusively at sendqon.rektrs.com.
                    </p>
                    <a
                      href="https://sendqon.rektrs.com"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-[#101820] underline whitespace-nowrap"
                    >
                      sendqon.rektrs.com
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </div>
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile admin navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-[#101820]/10 bg-white px-2 h-16 flex items-center justify-around"
      >
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setActiveTab(item.id)}
            className={`inline-flex flex-col items-center justify-center min-h-[44px] px-2 text-[11px] font-semibold ${
              activeTab === item.id ? 'text-[#101820]' : 'text-[#64748B]'
            }`}
          >
            {item.icon}
            <span className="mt-0.5 truncate max-w-[64px]">{item.label.split(' ')[0]}</span>
          </button>
        ))}
      </nav>

      {/* Slide-Over Tenant Detail Drawer */}
      {selectedSlug && (
        <div className="fixed inset-0 z-50 flex justify-end bg-[#101820]/50 backdrop-blur-[1px]" role="dialog" aria-modal="true" aria-label="Tenant detail drawer">
          <button
            type="button"
            aria-label="Close tenant drawer backdrop"
            onClick={() => {
              setSelectedSlug(null);
              setDrawerTenant(null);
            }}
            className="flex-1"
          />
          <div className="w-full max-w-lg bg-white h-full overflow-y-auto border-l border-[#101820]/12 shadow-2xl p-6 sm:p-7 space-y-6">
            <div className="flex items-start justify-between gap-4 border-b border-[#101820]/10 pb-4">
              <div>
                <p className="text-xs font-mono-tabular text-[#64748B]">{selectedSlug}.zillbill.com</p>
                <h2 className="text-xl font-bold text-[#101820] mt-0.5">
                  {drawerTenant?.restaurant_name || 'Loading tenant...'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedSlug(null);
                  setDrawerTenant(null);
                }}
                aria-label="Close drawer"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-[#64748B] hover:bg-[#F7F8F3]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {drawerLoading || !drawerTenant ? (
              <LoadingRows rows={5} />
            ) : (
              <div className="space-y-6">
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div className="rounded-xl border border-[#101820]/10 bg-[#F7F8F3] p-4">
                    <p className="text-xs text-[#64748B]">Plan</p>
                    <p className="mt-1 font-bold text-[#101820]">{drawerTenant.plan_name}</p>
                    <p className="text-xs font-mono-tabular text-[#64748B]">
                      {formatMonthlyPkrFromPaisa(drawerTenant.monthly_paisa)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#101820]/10 bg-[#F7F8F3] p-4">
                    <p className="text-xs text-[#64748B]">Status</p>
                    <div className="mt-1.5">
                      <StatusText
                        status={subscriptionTone(drawerTenant.subscription_status)}
                        label={`${drawerTenant.subscription_status} / ${drawerTenant.tenant_status}`}
                      />
                    </div>
                  </div>
                </div>

                <dl className="divide-y divide-[#101820]/8 text-sm">
                  {[
                    ['Owner', `${drawerTenant.owner_name || '—'} (${drawerTenant.owner_email})`],
                    ['Branch', `${drawerTenant.branch_name} · ${drawerTenant.tables_count} tables · ${drawerTenant.menu_count} items`],
                    ['Staff PIN', drawerTenant.staff_pin_set ? 'Configured' : 'Not set'],
                    ['Trial Ends', formatShortDate(drawerTenant.trial_ends_at)],
                    ['Current Period End', formatShortDate(drawerTenant.current_period_end)],
                    [
                      'Latest Invoice',
                      drawerTenant.latest_invoice_id
                        ? `${drawerTenant.latest_invoice_id} · ${formatPkrFromPaisa(drawerTenant.invoice_amount_paisa)} (${drawerTenant.invoice_status})`
                        : 'None',
                    ],
                  ].map(([k, v]) => (
                    <div key={k} className="py-2.5 flex justify-between gap-4">
                      <dt className="text-[#64748B] shrink-0">{k}</dt>
                      <dd className="text-right font-medium text-[#101820] break-all">{v}</dd>
                    </div>
                  ))}
                </dl>

                {/* Live Workspace Launch (Direct Auto-Unlocked Master Admin Inspection) */}
                <div className="space-y-3 pt-2 border-t border-[#101820]/10">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-[#64748B]">Live Workspace Launch</p>
                    <span className="text-[11px] font-mono-tabular text-[#64748B]">
                      {drawerTenant.plan_id === 'starter'
                        ? 'Starter: POS + Pay'
                        : drawerTenant.plan_id === 'pro'
                          ? 'Pro: Full Suite + Multi-Branch'
                          : 'Growth: All 5 Products'}
                    </span>
                  </div>

                  {drawerTenant.tenant_status === 'suspended' ? (
                    <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl p-3">
                      Tenant is suspended. Activate or mark latest invoice paid to restore live POS &amp; KDS access.
                    </p>
                  ) : (
                    <div className="grid grid-cols-2 gap-2.5">
                      <ZbLink
                        to={`/t/${drawerTenant.slug}/pos`}
                        className="inline-flex items-center justify-center gap-2 min-h-[44px] px-3 rounded-xl bg-[#C8F546] text-xs font-bold text-[#101820] hover:bg-[#B8E635]"
                      >
                        <Monitor className="h-4 w-4" aria-hidden="true" />
                        Open Live POS
                      </ZbLink>
                      <ZbLink
                        to={`/t/${drawerTenant.slug}/kitchen`}
                        className="inline-flex items-center justify-center gap-2 min-h-[44px] px-3 rounded-xl border border-[#101820]/15 bg-white text-xs font-semibold text-[#101820] hover:bg-[#F7F8F3]"
                      >
                        <ChefHat className="h-4 w-4" aria-hidden="true" />
                        Open Live KDS
                      </ZbLink>
                      <ZbLink
                        to={`/t/${drawerTenant.slug}/waiter`}
                        className="inline-flex items-center justify-center gap-2 min-h-[44px] px-3 rounded-xl border border-[#101820]/15 bg-white text-xs font-semibold text-[#101820] hover:bg-[#F7F8F3]"
                      >
                        <Smartphone className="h-4 w-4" aria-hidden="true" />
                        Open Floor / Waiter
                      </ZbLink>
                      <ZbLink
                        to={`/t/${drawerTenant.slug}/owner`}
                        className="inline-flex items-center justify-center gap-2 min-h-[44px] px-3 rounded-xl bg-[#101820] text-xs font-semibold text-[#F7F8F3] hover:bg-[#1E2B38]"
                      >
                        <LineChart className="h-4 w-4 text-[#C8F546]" aria-hidden="true" />
                        Restaurant Admin
                      </ZbLink>
                    </div>
                  )}
                </div>

                {/* Primary Admin Actions */}
                <div className="space-y-3 pt-2 border-t border-[#101820]/10">
                  <p className="text-xs font-semibold text-[#64748B]">Tenant Actions</p>

                  {drawerTenant.latest_invoice_id && drawerTenant.invoice_status === 'unpaid' && (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() =>
                        handleMarkPaid(
                          drawerTenant.latest_invoice_id as string,
                          drawerTenant.restaurant_name,
                          drawerTenant.slug
                        )
                      }
                      className="w-full min-h-[48px] rounded-xl bg-[#C8F546] text-[#101820] text-sm font-bold hover:bg-[#B8E635] disabled:opacity-60"
                    >
                      Mark Latest Invoice Paid ({formatPkrFromPaisa(drawerTenant.invoice_amount_paisa)})
                    </button>
                  )}

                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => handleActivateTenant(drawerTenant)}
                      className="min-h-[44px] rounded-xl border border-[#101820]/15 bg-white text-sm font-semibold text-[#101820] hover:bg-[#F7F8F3] disabled:opacity-60"
                    >
                      Activate
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy || drawerTenant.tenant_status === 'suspended'}
                      onClick={() => handleSuspendTenant(drawerTenant)}
                      className="min-h-[44px] rounded-xl border border-red-200 bg-red-50 text-sm font-semibold text-red-800 hover:bg-red-100 disabled:opacity-50"
                    >
                      Suspend
                    </button>
                  </div>

                  {/* Extend Trial (1-365 days) */}
                  <div className="rounded-xl border border-[#101820]/10 bg-[#F7F8F3] p-4 space-y-2.5">
                    <label htmlFor="zb-extend-days" className="block text-xs font-semibold text-[#101820]">
                      Extend Trial (1–365 days)
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="zb-extend-days"
                        type="number"
                        min={1}
                        max={365}
                        value={extendDays}
                        onChange={(e) => setExtendDays(e.target.value)}
                        className="w-28 min-h-[44px] rounded-lg border border-[#101820]/15 bg-white px-3 text-sm font-mono-tabular text-[#101820]"
                      />
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void handleExtendTrial(drawerTenant)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-lg bg-[#101820] text-sm font-semibold text-[#F7F8F3] hover:bg-[#1E2B38] disabled:opacity-60"
                      >
                        <CalendarPlus className="h-4 w-4" aria-hidden="true" />
                        Extend Trial
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Provision New Restaurant Tenant Modal */}
      {provisionOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#101820]/60 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Provision new restaurant tenant"
        >
          <div className="w-full max-w-xl max-h-[92vh] overflow-y-auto rounded-2xl border border-[#101820]/15 bg-white shadow-2xl p-6 sm:p-7 space-y-5">
            <div className="flex items-start justify-between gap-4 border-b border-[#101820]/10 pb-4">
              <div>
                <p className="text-xs font-semibold text-[#64748B]">Master Admin Provisioning Engine</p>
                <h2 className="text-xl font-bold text-[#101820] mt-0.5">Provision New Restaurant</h2>
              </div>
              <button
                type="button"
                onClick={() => setProvisionOpen(false)}
                aria-label="Close provision modal"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-[#64748B] hover:bg-[#F7F8F3]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleProvisionSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="prov-name" className="block text-xs font-semibold text-[#101820] mb-1">
                    Restaurant Name *
                  </label>
                  <input
                    id="prov-name"
                    type="text"
                    required
                    value={provName}
                    onChange={(e) => setProvName(e.target.value)}
                    placeholder="Lahore Spice Kitchen"
                    className="w-full min-h-[44px] rounded-xl border border-[#101820]/15 px-3.5 text-sm text-[#101820]"
                  />
                </div>
                <div>
                  <label htmlFor="prov-branch" className="block text-xs font-semibold text-[#101820] mb-1">
                    Primary Branch Name *
                  </label>
                  <input
                    id="prov-branch"
                    type="text"
                    required
                    value={provBranch}
                    onChange={(e) => setProvBranch(e.target.value)}
                    placeholder="MM Alam Flagship"
                    className="w-full min-h-[44px] rounded-xl border border-[#101820]/15 px-3.5 text-sm text-[#101820]"
                  />
                </div>
                <div>
                  <label htmlFor="prov-owner-name" className="block text-xs font-semibold text-[#101820] mb-1">
                    Owner Name *
                  </label>
                  <input
                    id="prov-owner-name"
                    type="text"
                    required
                    value={provOwnerName}
                    onChange={(e) => setProvOwnerName(e.target.value)}
                    placeholder="Usman Tariq"
                    className="w-full min-h-[44px] rounded-xl border border-[#101820]/15 px-3.5 text-sm text-[#101820]"
                  />
                </div>
                <div>
                  <label htmlFor="prov-owner-email" className="block text-xs font-semibold text-[#101820] mb-1">
                    Owner Email *
                  </label>
                  <input
                    id="prov-owner-email"
                    type="email"
                    required
                    value={provOwnerEmail}
                    onChange={(e) => setProvOwnerEmail(e.target.value)}
                    placeholder="owner@lahorespice.pk"
                    className="w-full min-h-[44px] rounded-xl border border-[#101820]/15 px-3.5 text-sm text-[#101820]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="prov-plan" className="block text-xs font-semibold text-[#101820] mb-1">
                    Plan Tier *
                  </label>
                  <select
                    id="prov-plan"
                    value={provPlan}
                    onChange={(e) => setProvPlan(e.target.value as 'starter' | 'growth' | 'pro')}
                    className="w-full min-h-[44px] rounded-xl border border-[#101820]/15 bg-white px-3 text-sm text-[#101820]"
                  >
                    <option value="starter">Starter — Rs 6,000/mo</option>
                    <option value="growth">Growth — Rs 12,000/mo</option>
                    <option value="pro">Pro — Rs 24,000/mo</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="prov-tables" className="block text-xs font-semibold text-[#101820] mb-1">
                    Tables Count
                  </label>
                  <input
                    id="prov-tables"
                    type="number"
                    min={0}
                    max={500}
                    value={provTables}
                    onChange={(e) => setProvTables(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-[#101820]/15 px-3.5 text-sm font-mono-tabular text-[#101820]"
                  />
                </div>
                <div>
                  <label htmlFor="prov-pin" className="block text-xs font-semibold text-[#101820] mb-1">
                    Staff PIN (4–6 digits) *
                  </label>
                  <input
                    id="prov-pin"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={provPin}
                    onChange={(e) => setProvPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className="w-full min-h-[44px] rounded-xl border border-[#101820]/15 px-3.5 text-sm font-mono-tabular tracking-widest text-[#101820]"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="prov-menu" className="block text-xs font-semibold text-[#101820] mb-1">
                  Starter Menu Items (one per line: Name:PKR)
                </label>
                <textarea
                  id="prov-menu"
                  rows={4}
                  value={provMenuText}
                  onChange={(e) => setProvMenuText(e.target.value)}
                  className="w-full rounded-xl border border-[#101820]/15 p-3 text-xs font-mono-tabular text-[#101820]"
                />
              </div>

              <label className="flex items-start gap-2.5 text-xs text-[#64748B] cursor-pointer">
                <input
                  type="checkbox"
                  checked={provSendqon}
                  onChange={(e) => setProvSendqon(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-[#101820]/25"
                />
                <span>
                  Enable Sendqon WhatsApp integration flag (billed separately on sendqon.rektrs.com; never changes Zill Bill invoice).
                </span>
              </label>

              {provError && (
                <p role="alert" className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl p-3">
                  {provError}
                </p>
              )}

              <div className="pt-2 flex items-center justify-end gap-3 border-t border-[#101820]/10">
                <button
                  type="button"
                  onClick={() => setProvisionOpen(false)}
                  className="min-h-[44px] px-4 rounded-xl border border-[#101820]/15 text-sm font-semibold text-[#101820]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={provBusy}
                  className="min-h-[44px] px-5 rounded-xl bg-[#C8F546] text-sm font-bold text-[#101820] hover:bg-[#B8E635] disabled:opacity-60"
                >
                  {provBusy ? 'Provisioning...' : 'Provision Tenant & Live POS'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
