import React, { useCallback, useEffect, useState } from 'react';
import {
  ChefHat,
  Copy,
  CreditCard,
  ExternalLink,
  LayoutDashboard,
  LineChart,
  LogOut,
  Menu,
  Monitor,
  Shield,
  Smartphone,
  Store,
  X,
} from 'lucide-react';
import {
  BrandLogo,
  ErrorBanner,
  LoadingRows,
  ProductLockupLogo,
  StatusText,
} from '../components/UiPrimitives';
import { useZillBill } from '../context/ZillBillContext';
import { ApiError, zillBillApi } from '../lib/api';
import {
  copyTextToClipboard,
  formatMonthlyPkrFromPaisa,
  formatPkrFromPaisa,
  formatShortDate,
} from '../lib/format';
import { useDocumentMeta, useRouter, ZbLink } from '../lib/router';
import type { DashboardResponse, SurfaceId } from '../types';

function SurfaceIcon({ id }: { id: SurfaceId }) {
  if (id === 'kitchen') return <ChefHat className="h-5 w-5" aria-hidden="true" />;
  if (id === 'waiter') return <Smartphone className="h-5 w-5" aria-hidden="true" />;
  if (id === 'pay') return <CreditCard className="h-5 w-5" aria-hidden="true" />;
  if (id === 'owner') return <LineChart className="h-5 w-5" aria-hidden="true" />;
  return <Monitor className="h-5 w-5" aria-hidden="true" />;
}

function surfaceToLockupKey(id: SurfaceId): 'pos' | 'kitchen' | 'connect' | 'pay' | 'insights' {
  if (id === 'kitchen') return 'kitchen';
  if (id === 'waiter') return 'connect';
  if (id === 'pay') return 'pay';
  if (id === 'owner') return 'insights';
  return 'pos';
}

export function CustomerDashboardPage() {
  const { navigate } = useRouter();
  const { session, sessionLoading, startLogin, logout, notify } = useZillBill();

  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useDocumentMeta({
    title: 'Customer Dashboard — Zill Bill',
    description: 'Manage your Zill Bill restaurant plan, trial status, subdomain link, and launch POS, Kitchen, Connect, Pay, and Insights.',
    canonicalPath: '/dashboard',
  });

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await zillBillApi.getDashboard();
      if (!data.onboarded) {
        navigate('/onboarding', { replace: true });
        return;
      }
      setDashboard(data);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setDashboard(null);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load your dashboard.');
      }
    } finally {
      setLoading(false);
    }
  }, [navigate]);

  useEffect(() => {
    if (sessionLoading) return;
    if (!session.authenticated) {
      setLoading(false);
      return;
    }
    void loadDashboard();
  }, [loadDashboard, session.authenticated, sessionLoading]);

  const handleCopy = async (label: string, text: string) => {
    const ok = await copyTextToClipboard(text);
    notify(ok ? `${label} copied to clipboard.` : 'Unable to copy link.', ok ? 'success' : 'error');
  };

  const isExternalUrl = (url: string) => /^https?:\/\//i.test(url);

  if (sessionLoading || loading) {
    return (
      <div className="min-h-screen bg-[#F7F8F3] p-6 sm:p-10">
        <div className="mx-auto max-w-5xl rounded-2xl border border-[#101820]/10 bg-white p-8">
          <LoadingRows rows={6} />
        </div>
      </div>
    );
  }

  if (!session.authenticated) {
    return (
      <div className="min-h-screen bg-[#F7F8F3] flex flex-col">
        <header className="border-b border-[#101820]/10 bg-white">
          <div className="mx-auto max-w-5xl px-4 sm:px-6 h-[68px] flex items-center justify-between">
            <ZbLink to="/" ariaLabel="Zill Bill Home">
              <BrandLogo variant="dark" className="h-7 w-auto" />
            </ZbLink>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => void startLogin({ returnTo: '/dashboard' })}
                className="min-h-[44px] px-4 text-sm font-semibold text-[#101820]"
              >
                Log in
              </button>
              <ZbLink
                to="/book-demo"
                className="inline-flex items-center min-h-[44px] px-4 rounded-lg bg-[#C8F546] text-sm font-bold text-[#101820]"
              >
                Book a Demo
              </ZbLink>
            </div>
          </div>
        </header>
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-md rounded-2xl border border-[#101820]/12 bg-white p-8 text-center space-y-4">
            <h1 className="text-2xl font-bold text-[#101820]">Customer Dashboard</h1>
            <p className="text-sm text-[#64748B]">
              Sign in through Keycloak to access your restaurant workspace, plan status, and five operational launchers.
            </p>
            <button
              type="button"
              onClick={() => void startLogin({ returnTo: '/dashboard' })}
              className="w-full min-h-[48px] rounded-xl bg-[#C8F546] text-[#101820] text-sm font-bold hover:bg-[#B8E635]"
            >
              Log in with Keycloak
            </button>
          </div>
        </main>
      </div>
    );
  }

  const sub = dashboard?.subscription;
  const inv = dashboard?.invoice;
  const tenant = dashboard?.tenant;
  const account = dashboard?.account;
  const plan = dashboard?.plan;
  const surfaces = dashboard?.surfaces || [];
  const subdomainDisplay = tenant ? `https://${tenant.slug}.zillbill.com` : '';
  const openTenantUrl = dashboard?.tenant_url || (tenant ? `/t/${tenant.slug}` : '/');

  const subTone: 'positive' | 'warning' | 'danger' | 'neutral' =
    sub?.status === 'active'
      ? 'positive'
      : sub?.status === 'trial'
        ? 'warning'
        : sub?.status === 'expired' || sub?.status === 'suspended'
          ? 'danger'
          : 'neutral';

  const invTone: 'positive' | 'warning' | 'danger' | 'neutral' =
    inv?.status === 'paid' ? 'positive' : inv?.status === 'unpaid' ? 'warning' : 'neutral';

  const SidebarContent = (
    <div className="flex flex-col h-full justify-between p-5">
      <div className="space-y-8">
        <div className="flex items-center justify-between">
          <ZbLink to="/" ariaLabel="Zill Bill Home" className="inline-flex items-center min-h-[44px]">
            <BrandLogo variant="light" className="h-7 w-auto" />
          </ZbLink>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close sidebar"
            className="lg:hidden min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-[#F7F8F3]/75 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav aria-label="Customer workspace navigation" className="space-y-1.5">
          <ZbLink
            to="/dashboard"
            className="flex items-center gap-3 min-h-[44px] px-3.5 rounded-xl bg-white/10 text-sm font-semibold text-[#C8F546]"
          >
            <LayoutDashboard className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Dashboard</span>
          </ZbLink>
          {tenant && (
            <ZbLink
              to={openTenantUrl}
              target={isExternalUrl(openTenantUrl) ? '_blank' : undefined}
              className="w-full flex items-center gap-3 min-h-[44px] px-3.5 rounded-xl text-sm font-medium text-[#F7F8F3]/80 hover:bg-white/5 hover:text-white text-left"
            >
              <Store className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Tenant Launcher</span>
            </ZbLink>
          )}
          {session.master_admin && (
            <ZbLink
              to="/admin"
              className="flex items-center gap-3 min-h-[44px] px-3.5 rounded-xl text-sm font-medium text-[#F7F8F3]/80 hover:bg-white/5 hover:text-white"
            >
              <Shield className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Super Admin</span>
            </ZbLink>
          )}
        </nav>

        {account && (
          <div className="rounded-xl border border-white/10 bg-white/[0.04] p-4 space-y-1">
            <p className="text-xs text-[#F7F8F3]/60">Active Restaurant</p>
            <p className="text-sm font-bold text-[#F7F8F3] truncate">{account.restaurant_name}</p>
            <p className="text-xs text-[#F7F8F3]/70 truncate">{tenant?.branch_name}</p>
          </div>
        )}
      </div>

      <div className="pt-5 border-t border-white/10 space-y-3">
        <div className="px-1">
          <p className="text-xs font-semibold text-[#F7F8F3] truncate">{session.name || session.email}</p>
          <p className="text-xs text-[#F7F8F3]/60 truncate">{session.email}</p>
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
      {/* Desktop Midnight Ink Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 bg-[#101820] text-[#F7F8F3] zb-dark-surface border-r border-[#101820]">
        <div className="sticky top-0 h-screen">{SidebarContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-72 max-w-[85vw] bg-[#101820] text-[#F7F8F3] h-full zb-dark-surface">
            {SidebarContent}
          </div>
          <button
            type="button"
            aria-label="Close navigation backdrop"
            onClick={() => setMobileNavOpen(false)}
            className="flex-1 bg-black/50"
          />
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col pb-20 lg:pb-0">
        {/* Top Bar (Logged in: Dashboard + Log out) */}
        <header className="sticky top-0 z-30 h-[68px] border-b border-[#101820]/10 bg-white/95 backdrop-blur-md px-4 sm:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open workspace menu"
              className="lg:hidden min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-[#101820]/12"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <p className="text-xs text-[#64748B] truncate">Zill Bill Workspace</p>
              <h1 className="text-base sm:text-lg font-bold text-[#101820] truncate">
                {account?.restaurant_name || 'Customer Dashboard'}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <ZbLink
              to="/dashboard"
              className="hidden sm:inline-flex items-center min-h-[44px] px-3.5 text-sm font-semibold text-[#101820] whitespace-nowrap"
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

        <main className="flex-1 mx-auto w-full max-w-6xl px-4 sm:px-8 py-8 space-y-8">
          {error && <ErrorBanner message={error} onRetry={() => void loadDashboard()} />}

          {dashboard && account && tenant && sub && (
            <>
              {/* Workspace Summary Grid (4 Crisp KPI Tiles) */}
              <section aria-label="Subscription and workspace summary" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="rounded-xl border border-[#101820]/10 bg-white p-5">
                  <p className="text-xs font-medium text-[#64748B]">Current Plan</p>
                  <p className="mt-2 text-xl font-extrabold text-[#101820]">{plan?.name || sub.plan_id}</p>
                  <p className="mt-1 text-xs font-mono-tabular text-[#64748B]">
                    {formatMonthlyPkrFromPaisa(sub.monthly_paisa)}
                  </p>
                </div>

                <div className="rounded-xl border border-[#101820]/10 bg-white p-5">
                  <p className="text-xs font-medium text-[#64748B]">Subscription & Trial</p>
                  <div className="mt-2.5">
                    <StatusText
                      status={subTone}
                      label={
                        sub.status === 'trial'
                          ? `Trial · ${dashboard.trial_days_left ?? 0} day(s) left`
                          : sub.status.charAt(0).toUpperCase() + sub.status.slice(1)
                      }
                    />
                  </div>
                  <p className="mt-2 text-xs text-[#64748B] font-mono-tabular">
                    {sub.status === 'trial'
                      ? `Ends ${formatShortDate(sub.trial_ends_at)}`
                      : `Period ends ${formatShortDate(sub.current_period_end)}`}
                  </p>
                </div>

                <div className="rounded-xl border border-[#101820]/10 bg-white p-5">
                  <p className="text-xs font-medium text-[#64748B]">Latest Invoice</p>
                  <div className="mt-2.5 flex items-center justify-between gap-2">
                    <span className="text-lg font-extrabold font-mono-tabular text-[#101820]">
                      {inv ? formatPkrFromPaisa(inv.amount_paisa) : '—'}
                    </span>
                    {inv && (
                      <StatusText
                        status={invTone}
                        label={inv.status.charAt(0).toUpperCase() + inv.status.slice(1)}
                      />
                    )}
                  </div>
                  <p className="mt-1.5 text-xs text-[#64748B]">
                    {inv?.status === 'unpaid'
                      ? 'Settle via bank transfer to activate'
                      : inv?.paid_at
                        ? `Paid ${formatShortDate(inv.paid_at)}`
                        : 'Invoice status synced'}
                  </p>
                </div>

                <div className="rounded-xl border border-[#101820]/10 bg-white p-5">
                  <p className="text-xs font-medium text-[#64748B]">Branch Configuration</p>
                  <p className="mt-2 text-base font-bold text-[#101820] truncate">{tenant.branch_name}</p>
                  <p className="mt-1 text-xs text-[#64748B] font-mono-tabular">
                    {tenant.tables_count} tables · {tenant.menu_items.length} menu items · PIN {tenant.staff_pin_set ? 'set' : 'unset'}
                  </p>
                </div>
              </section>

              {/* Subdomain Link Card */}
              <section className="rounded-2xl border border-[#101820]/12 bg-white p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#64748B]">Dedicated Restaurant Subdomain</p>
                  <p className="mt-1 text-lg sm:text-xl font-bold font-mono-tabular text-[#101820] break-all">
                    {subdomainDisplay}
                  </p>
                  <p className="mt-1 text-xs text-[#64748B]">
                    Share this link with your floor team or bookmark it on counter and kitchen displays.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleCopy('Subdomain link', subdomainDisplay)}
                    className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl border border-[#101820]/15 bg-[#F7F8F3] text-sm font-semibold text-[#101820] hover:bg-[#101820]/[0.06] whitespace-nowrap"
                  >
                    <Copy className="h-4 w-4" aria-hidden="true" />
                    Copy link
                  </button>
                  <ZbLink
                    to={openTenantUrl}
                    target={isExternalUrl(openTenantUrl) ? '_blank' : undefined}
                    className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2 rounded-xl bg-[#C8F546] text-sm font-bold text-[#101820] hover:bg-[#B8E635] whitespace-nowrap"
                  >
                    Open Workspace
                    <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  </ZbLink>
                </div>
              </section>

              {/* Five-Card Live Operational App Launcher (Strictly driven from dashboard.surfaces[]) */}
              <section aria-label="Restaurant App Launcher" className="space-y-4">
                <div>
                  <h2 className="text-xl font-bold text-[#101820]">Live App Launcher</h2>
                  <p className="mt-1 text-sm text-[#64748B]">
                    Open your live POS, Kitchen KDS, Floor/Waiter, Payments, and Restaurant Admin workspace directly — auto-unlocked for you as owner, or share each link with floor staff for Staff PIN sign-in.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
                  {surfaces.map((surface) => {
                    const displayUrl = `https://${tenant.slug}.zillbill.com/${surface.id}`;
                    const starterRestricted =
                      sub.plan_id === 'starter' && (surface.id === 'kitchen' || surface.id === 'waiter');
                    return (
                      <article
                        key={surface.id}
                        className="rounded-2xl border border-[#101820]/12 bg-white p-6 flex flex-col justify-between"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-3">
                            <div className="h-10 w-10 rounded-xl bg-[#101820] text-[#C8F546] inline-flex items-center justify-center shrink-0">
                              <SurfaceIcon id={surface.id} />
                            </div>
                            <span className="text-xs font-medium text-[#64748B]">{surface.role}</span>
                          </div>
                          <div className="mt-4">
                            <ProductLockupLogo product={surfaceToLockupKey(surface.id)} className="h-6 w-auto" />
                          </div>
                          <p className="mt-2.5 text-sm text-[#64748B] leading-relaxed">{surface.description}</p>
                          <p className="mt-3 text-xs font-mono-tabular text-[#64748B] truncate" title={displayUrl}>
                            {displayUrl}
                          </p>
                          <p className="mt-1.5 text-[11px] font-medium text-[#64748B]">
                            {starterRestricted
                              ? 'Available on Growth & Pro plans'
                              : `Unlocked on ${plan?.name || sub.plan_id} plan`}
                          </p>
                        </div>

                        <div className="mt-6 pt-4 border-t border-[#101820]/10 flex items-center gap-2.5">
                          <ZbLink
                            to={surface.url}
                            target={isExternalUrl(surface.url) ? '_blank' : undefined}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-xl bg-[#C8F546] text-sm font-bold text-[#101820] hover:bg-[#B8E635] transition-colors whitespace-nowrap"
                          >
                            <span>Open Live</span>
                            <ExternalLink className="h-4 w-4" aria-hidden="true" />
                          </ZbLink>
                          <button
                            type="button"
                            onClick={() => void handleCopy(`${surface.product} link`, displayUrl)}
                            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 rounded-xl border border-[#101820]/15 bg-[#F7F8F3] text-sm font-semibold text-[#101820] hover:bg-[#101820]/[0.06] whitespace-nowrap"
                          >
                            <Copy className="h-4 w-4" aria-hidden="true" />
                            <span>Copy</span>
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>

              {/* Honest Billing & Sendqon Footer Note */}
              <section className="rounded-xl border border-[#101820]/10 bg-white p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-[#64748B]">
                <p>
                  Invoices are currently settled via bank transfer and verified by Zill Bill Admin.
                  {sub.sendqon_addon && (
                    <>
                      {' '}
                      Sendqon opt-in is noted on your account and billed separately at{' '}
                      <a
                        href="https://sendqon.rektrs.com"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline font-semibold text-[#101820]"
                      >
                        sendqon.rektrs.com
                      </a>
                      .
                    </>
                  )}
                </p>
                <ZbLink to="/support" className="font-semibold text-[#101820] underline underline-offset-4 whitespace-nowrap shrink-0">
                  Contact support
                </ZbLink>
              </section>
            </>
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile workspace bar"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-[#101820]/10 bg-white px-4 h-16 flex items-center justify-around"
      >
        <ZbLink to="/dashboard" className="inline-flex flex-col items-center justify-center min-h-[44px] text-xs font-bold text-[#101820]">
          <LayoutDashboard className="h-4 w-4 mb-0.5" aria-hidden="true" />
          Dashboard
        </ZbLink>
        {tenant && (
          <ZbLink
            to={openTenantUrl}
            target={isExternalUrl(openTenantUrl) ? '_blank' : undefined}
            className="inline-flex flex-col items-center justify-center min-h-[44px] text-xs font-medium text-[#64748B]"
          >
            <Store className="h-4 w-4 mb-0.5" aria-hidden="true" />
            Launcher
          </ZbLink>
        )}
        <button
          type="button"
          onClick={() => void logout()}
          className="inline-flex flex-col items-center justify-center min-h-[44px] text-xs font-medium text-[#64748B]"
        >
          <LogOut className="h-4 w-4 mb-0.5" aria-hidden="true" />
          Log out
        </button>
      </nav>
    </div>
  );
}
