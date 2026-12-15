import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  Boxes,
  Bell,
  Check,
  ChefHat,
  Copy,
  CreditCard,
  ExternalLink,
  Globe,
  KeyRound,
  LayoutDashboard,
  Monitor,
  Receipt,
  RefreshCw,
  Settings,
  Smartphone,
} from 'lucide-react';
import { AppShell } from './AppShell';
import { BillingAndSlipsPanel } from '@zb/components/dashboard/BillingAndSlipsPanel';
import { SetupQrAndChecklistCard } from '@zb/components/dashboard/SetupQrAndChecklistCard';
import { TenantDomainDnsPanel } from '@zb/components/dashboard/TenantDomainDnsPanel';
import { TenantApiServicesPanel } from '@zb/components/dashboard/TenantApiServicesPanel';
import { TwoFactorSecurityCard } from '@zb/components/dashboard/TwoFactorSecurityCard';
import { FeatureModulesHub } from '../../../components/FeatureModulesHub';
import { RealtimeNotificationBell } from '../../../components/RealtimeNotificationBell';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';
import {
  ApiError,
  getAccountAnnouncements,
  getDashboard,
  type DashboardResponse,
  type DashboardSurface,
  type PlatformAnnouncementRecord,
} from '@zb/lib/api';
import { getTenantHref } from '@zb/lib/host';
import { formatDateShort, formatMonthlyPaisa, formatPaisa } from '@zb/lib/money';

type TenantPortalTab = 'OVERVIEW' | 'APPS' | 'MODULES' | 'DOMAINS' | 'BILLING' | 'API_SERVICES' | 'NOTIFICATIONS' | 'ACCOUNT';

function getSurfaceIcon(id: string) {
  switch (id) {
    case 'pos':
      return Monitor;
    case 'kitchen':
      return ChefHat;
    case 'waiter':
      return Smartphone;
    case 'pay':
      return CreditCard;
    case 'owner':
      return BarChart3;
    default:
      return Monitor;
  }
}

function getSubscriptionStatusTone(status?: string): { label: string; colorClass: string } {
  switch (status) {
    case 'active':
      return { label: 'Active', colorClass: 'text-[#059669]' };
    case 'trial':
      return { label: 'Free Trial', colorClass: 'text-[#101820]' };
    case 'expired':
      return { label: 'Trial Expired', colorClass: 'text-amber-700' };
    case 'suspended':
      return { label: 'Suspended', colorClass: 'text-red-600' };
    default:
      return { label: status || 'Unknown', colorClass: 'text-[#64748B]' };
  }
}

function getInvoiceStatusTone(status?: string): { label: string; colorClass: string } {
  switch (status) {
    case 'paid':
      return { label: 'Paid', colorClass: 'text-[#059669]' };
    case 'unpaid':
      return { label: 'Unpaid (Pending Verification)', colorClass: 'text-amber-700' };
    case 'void':
      return { label: 'Void', colorClass: 'text-[#64748B]' };
    default:
      return { label: status || 'None', colorClass: 'text-[#64748B]' };
  }
}

export function CustomerDashboardPage() {
  const navigate = useNavigate();
  const { toast } = useFeedback();

  const [activeTab, setActiveTab] = useState<TenantPortalTab>('OVERVIEW');
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [authRequired, setAuthRequired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [announcements, setAnnouncements] = useState<PlatformAnnouncementRecord[]>([]);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    setAuthRequired(false);
    try {
      const [res, annRes] = await Promise.all([
        getDashboard(),
        getAccountAnnouncements().catch(() => ({ announcements: [] })),
      ]);
      if (!res.onboarded) {
        navigate('/onboarding', { replace: true });
        return;
      }
      setData(res);
      setAnnouncements(annRes.announcements || []);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAuthRequired(true);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load your restaurant dashboard.');
      }
    } finally {
      setLoading(false);
    }
  }, [navigate]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const handleCopy = async (key: string, text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success(`${label} copied to clipboard.`);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      toast.error('Clipboard access was blocked by your browser.');
    }
  };

  const openTenantRoute = (surface?: DashboardSurface) => {
    if (!data?.tenant?.slug) return;
    const dest = getTenantHref(data.tenant.slug, surface ? `/${surface.id}` : '');
    if (dest.startsWith('http')) {
      window.location.assign(dest);
      return;
    }
    navigate(dest);
  };

  if (authRequired) {
    return (
      <div className="min-h-screen bg-[#F7F8F3] flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl bg-white border border-[#101820]/12 p-8 space-y-5 text-center">
          <h1 className="text-xl font-bold text-[#101820]">Log in to open your dashboard</h1>
          <p className="text-sm text-[#475569]">
            Sign in with your email and password or Google account to view your restaurant plan, invoice status, and live POS apps.
          </p>
          <Link
            to="/login?returnTo=/dashboard"
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15"
          >
            <span>Log in to Dashboard</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        </div>
      </div>
    );
  }

  const navItems: Array<{ id: TenantPortalTab; label: string; icon: typeof LayoutDashboard; badge?: number }> = [
    { id: 'OVERVIEW', label: 'Overview', icon: LayoutDashboard },
    { id: 'APPS', label: 'POS & Apps Hub', icon: Monitor },
    { id: 'MODULES', label: 'Modules & ON/OFF', icon: Boxes },
    { id: 'DOMAINS', label: 'Domain & DNS', icon: Globe },
    { id: 'BILLING', label: 'Billing & PDF Invoices', icon: Receipt },
    { id: 'API_SERVICES', label: 'API Keys & Services', icon: KeyRound },
    { id: 'NOTIFICATIONS', label: 'Notifications', icon: Bell, badge: announcements.length || undefined },
    { id: 'ACCOUNT', label: 'Account & Support', icon: Settings },
  ];

  return (
    <AppShell
      title={data?.account?.restaurant_name || 'Restaurant Dashboard'}
      subtitle={data?.tenant ? `${data.tenant.branch_name} · ${data.tenant.slug}.zillbill.com` : 'Workspace overview'}
    >
      {loading ? (
        <div className="space-y-6" aria-label="Loading customer dashboard">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-28 rounded-xl bg-white border border-[#101820]/10 animate-pulse" />
            ))}
          </div>
          <div className="h-24 rounded-xl bg-white border border-[#101820]/10 animate-pulse" />
        </div>
      ) : error ? (
        <div className="rounded-2xl bg-white border border-red-200 p-8 max-w-xl mx-auto text-center space-y-4">
          <AlertCircle className="w-6 h-6 text-red-600 mx-auto" aria-hidden="true" />
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-[#101820]">Could not load dashboard</h2>
            <p className="text-sm text-[#475569]">{error}</p>
          </div>
          <button
            type="button"
            onClick={() => void loadDashboard()}
            className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#101820] bg-[#C8F546] rounded-lg border border-[#101820]/15 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      ) : data ? (
        <div className="flex flex-col lg:flex-row gap-6 items-start">
          {/* Left Sidebar Portal Navigation */}
          <aside className="w-full lg:w-64 shrink-0 rounded-2xl bg-white border border-[#101820]/12 p-3 space-y-1 lg:sticky lg:top-6">
            <div className="px-3 py-2 border-b border-[#101820]/8 mb-2 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">Tenant Portal</p>
                <p className="text-xs font-bold text-[#101820] truncate mt-0.5">{data.tenant?.branch_name}</p>
              </div>
              <RealtimeNotificationBell audience="TENANT" />
            </div>
            <div className="flex lg:flex-col gap-1 overflow-x-auto pb-1 lg:pb-0">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors shrink-0 cursor-pointer ${
                      active
                        ? 'bg-[#101820] text-white'
                        : 'text-[#475569] hover:bg-[#F7F8F3] hover:text-[#101820]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className={`w-4 h-4 ${active ? 'text-[#C8F546]' : 'text-[#64748B]'}`} />
                      <span>{item.label}</span>
                    </span>
                    {item.badge ? (
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                          active ? 'bg-[#C8F546] text-[#101820]' : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {item.badge}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Main Content Area */}
          <div className="flex-1 min-w-0 space-y-6 w-full">
            {/* TAB: OVERVIEW */}
            {activeTab === 'OVERVIEW' && (
              <>
                {announcements.length > 0 && (
                  <div className="space-y-2">
                    {announcements.slice(0, 2).map((ann) => (
                      <div
                        key={ann.id}
                        className={`rounded-xl px-4 py-3 text-xs sm:text-sm border flex items-start gap-2.5 ${
                          ann.severity === 'CRITICAL'
                            ? 'bg-red-50 border-red-200 text-red-950'
                            : ann.severity === 'WARNING'
                              ? 'bg-amber-50 border-amber-200 text-amber-950'
                              : 'bg-[#101820]/5 border-[#101820]/15 text-[#101820]'
                        }`}
                      >
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                        <div>
                          <span className="font-bold">{ann.title}: </span>
                          <span>{ann.body}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <section aria-label="Account and billing summary" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                  <div className="rounded-xl bg-white border border-[#101820]/10 p-5 space-y-1.5">
                    <div className="text-xs font-medium text-[#64748B]">Current Plan</div>
                    <div className="text-xl font-bold text-[#101820]">{data.plan?.name || data.subscription?.plan_id}</div>
                    <div className="text-xs font-mono-tabular text-[#475569]">
                      {formatMonthlyPaisa(data.subscription?.monthly_paisa ?? data.plan?.monthly_paisa)}
                    </div>
                  </div>
                  <div className="rounded-xl bg-white border border-[#101820]/10 p-5 space-y-1.5">
                    <div className="text-xs font-medium text-[#64748B]">Subscription Status</div>
                    <div className={`text-xl font-bold ${getSubscriptionStatusTone(data.subscription?.status).colorClass}`}>
                      {getSubscriptionStatusTone(data.subscription?.status).label}
                    </div>
                    <div className="text-xs font-mono-tabular text-[#475569]">
                      {data.subscription?.status === 'trial'
                        ? `${data.trial_days_left ?? 0} day${data.trial_days_left === 1 ? '' : 's'} left · Ends ${formatDateShort(data.subscription.trial_ends_at)}`
                        : `Period ends ${formatDateShort(data.subscription?.current_period_end)}`}
                    </div>
                  </div>
                  <div className="rounded-xl bg-white border border-[#101820]/10 p-5 space-y-1.5">
                    <div className="text-xs font-medium text-[#64748B]">Latest Invoice</div>
                    <div className={`text-base font-bold ${getInvoiceStatusTone(data.invoice?.status).colorClass}`}>
                      {getInvoiceStatusTone(data.invoice?.status).label}
                    </div>
                    <div className="text-xs font-mono-tabular text-[#475569]">
                      {data.invoice ? `${formatPaisa(data.invoice.amount_paisa)} · ${data.invoice.kind}` : 'No invoice yet'}
                    </div>
                  </div>
                  <div className="rounded-xl bg-white border border-[#101820]/10 p-5 space-y-1.5">
                    <div className="text-xs font-medium text-[#64748B]">Branch Configuration</div>
                    <div className="text-base font-bold text-[#101820] truncate">{data.tenant?.branch_name}</div>
                    <div className="text-xs font-mono-tabular text-[#475569]">
                      {data.tenant?.tables_count ?? 0} tables · {data.tenant?.menu_items?.length ?? 0} items · PIN{' '}
                      {data.tenant?.staff_pin_set ? 'Set' : 'Not set'}
                    </div>
                  </div>
                </section>

                <section className="rounded-2xl bg-[#101820] text-white p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
                  <div className="space-y-1.5 min-w-0">
                    <p className="text-xs font-medium text-[#C8F546]">Your Restaurant Subdomain</p>
                    <div className="font-mono-tabular text-lg sm:text-xl font-bold break-all">{data.tenant_url}</div>
                    <p className="text-xs text-slate-300 leading-relaxed max-w-2xl">
                      Bookmark this address on counter terminals, kitchen screens, and waiter tablets — or attach your own custom domain under Domain &amp; DNS.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    {data.tenant_url && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleCopy('tenant-root', data.tenant_url!, 'Workspace URL')}
                          className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-white/10 hover:bg-white/15 border border-white/15 rounded-lg cursor-pointer"
                        >
                          {copiedKey === 'tenant-root' ? <Check className="w-4 h-4 text-[#C8F546]" /> : <Copy className="w-4 h-4" />}
                          <span>{copiedKey === 'tenant-root' ? 'Copied' : 'Copy Link'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openTenantRoute()}
                          className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg cursor-pointer"
                        >
                          <span>Open Tenant Hub</span>
                          <ExternalLink className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                </section>

                <SetupQrAndChecklistCard dashboard={data} />
              </>
            )}

            {/* TAB: POS & APPS HUB */}
            {activeTab === 'APPS' && (
              <section aria-label="Restaurant App Launcher" className="space-y-4">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-[#101820]">Live POS, Kitchen, Waiter &amp; Owner Surfaces</h2>
                    <p className="text-xs text-[#475569]">
                      Launch or share each operating surface on your dedicated subdomain.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadDashboard()}
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#475569] bg-white border border-[#101820]/12 rounded-lg cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Refresh</span>
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {(data.surfaces || []).map((surface) => {
                    const Icon = getSurfaceIcon(surface.id);
                    const isCopied = copiedKey === surface.id;
                    return (
                      <article
                        key={surface.id}
                        className="rounded-xl bg-white border border-[#101820]/12 p-5 flex flex-col justify-between gap-5"
                      >
                        <div className="space-y-3">
                          <div className="flex items-start justify-between gap-3">
                            <div className="w-10 h-10 rounded-lg bg-[#101820] text-[#C8F546] flex items-center justify-center shrink-0">
                              <Icon className="w-5 h-5" />
                            </div>
                            <span className="text-xs font-medium text-[#64748B]">{surface.product}</span>
                          </div>
                          <div className="space-y-1">
                            <h3 className="text-base font-bold text-[#101820]">{surface.role}</h3>
                            <p className="text-xs text-[#475569] leading-relaxed">{surface.description}</p>
                          </div>
                          <div className="font-mono-tabular text-[11px] text-[#64748B] truncate">{surface.url}</div>
                        </div>
                        <div className="flex items-center gap-2 pt-3 border-t border-[#101820]/8">
                          <button
                            type="button"
                            onClick={() => openTenantRoute(surface)}
                            className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 cursor-pointer"
                          >
                            <span>Launch Live</span>
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopy(surface.id, surface.url, `${surface.product} link`)}
                            className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#101820] bg-[#F7F8F3] hover:bg-[#EAECE3] rounded-lg border border-[#101820]/12 cursor-pointer"
                          >
                            {isCopied ? <Check className="w-3.5 h-3.5 text-[#059669]" /> : <Copy className="w-3.5 h-3.5" />}
                            <span>{isCopied ? 'Copied' : 'Copy'}</span>
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            )}

            {/* TAB: CUSTOM DOMAIN & DNS */}
            {activeTab === 'MODULES' && (
              <div className="space-y-4">
                <FeatureModulesHub mode="TENANT" />
              </div>
            )}

            {activeTab === 'DOMAINS' && (
              <TenantDomainDnsPanel tenantSlug={data.tenant?.slug || 'rektrs'} />
            )}

            {/* TAB: BILLING & PDF INVOICES */}
            {activeTab === 'BILLING' && (
              <BillingAndSlipsPanel dashboard={data} onRefresh={loadDashboard} />
            )}

            {/* TAB: API KEYS & SERVICES */}
            {activeTab === 'API_SERVICES' && <TenantApiServicesPanel />}

            {/* TAB: NOTIFICATIONS */}
            {activeTab === 'NOTIFICATIONS' && (
              <div className="rounded-2xl bg-white border border-[#101820]/12 p-5 space-y-4">
                <div>
                  <h2 className="text-base font-bold text-[#101820]">Platform Notifications, Price Updates &amp; Advisories</h2>
                  <p className="text-xs text-[#64748B]">
                    Important announcements, pricing updates, and tax/compliance notices pushed from Zill Bill.
                  </p>
                </div>
                {announcements.length === 0 ? (
                  <p className="text-xs text-[#64748B] py-6 text-center">No active notifications right now.</p>
                ) : (
                  <div className="space-y-3">
                    {announcements.map((ann) => (
                      <div key={ann.id} className="p-4 rounded-xl border border-[#101820]/10 bg-[#F7F8F3]/70 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold text-[#101820]">{ann.title}</span>
                          <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700">
                            {ann.severity}
                          </span>
                        </div>
                        <p className="text-xs text-[#475569] leading-relaxed">{ann.body}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* TAB: ACCOUNT & SUPPORT */}
            {activeTab === 'ACCOUNT' && (
              <div className="space-y-5">
              <TwoFactorSecurityCard email={data.account?.email || ''} />
              <div className="rounded-2xl bg-white border border-[#101820]/12 p-5 space-y-4 text-xs">
                <h2 className="text-base font-bold text-[#101820]">Workspace Account &amp; Support</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-3.5 rounded-xl bg-[#F7F8F3] border border-[#101820]/10">
                    <span className="text-[#64748B] block">Restaurant Name</span>
                    <span className="font-bold text-sm text-[#101820]">{data.account?.restaurant_name}</span>
                  </div>
                  <div className="p-3.5 rounded-xl bg-[#F7F8F3] border border-[#101820]/10">
                    <span className="text-[#64748B] block">Owner Email</span>
                    <span className="font-bold text-sm text-[#101820]">{data.account?.email}</span>
                  </div>
                  <div className="p-3.5 rounded-xl bg-[#F7F8F3] border border-[#101820]/10">
                    <span className="text-[#64748B] block">Tenant Slug</span>
                    <span className="font-mono font-bold text-sm text-[#101820]">{data.tenant?.slug}</span>
                  </div>
                  <div className="p-3.5 rounded-xl bg-[#F7F8F3] border border-[#101820]/10">
                    <span className="text-[#64748B] block">Active Plan</span>
                    <span className="font-bold text-sm text-[#101820]">{data.plan?.name || data.subscription?.plan_id}</span>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => openTenantRoute()}
                    className="px-4 py-2 rounded-lg bg-[#101820] text-white font-semibold cursor-pointer"
                  >
                    Open Owner Admin &amp; Settings
                  </button>
                  <Link
                    to="/pricing"
                    className="px-4 py-2 rounded-lg bg-[#C8F546] text-[#101820] font-semibold border border-[#101820]/15"
                  >
                    Compare Plans &amp; Upgrade
                  </Link>
                </div>
              </div>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </AppShell>
  );
}
