import React, { Suspense, useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChefHat,
  CreditCard,
  KeyRound,
  LineChart,
  Lock,
  LogOut,
  Monitor,
  Smartphone,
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
import { formatPkrFromPaisa } from '../lib/format';
import { useDocumentMeta, useRouter, ZbLink } from '../lib/router';
import type { SurfaceId, TenantAccessResponse, TenantRecord } from '../types';
import { setActiveTenantHeader, setMemorySessionToken } from '../../lib/firebase';

const LivePosApp = React.lazy(() => import('../../App'));

const SURFACE_META: Record<
  SurfaceId,
  {
    role: string;
    product: string;
    lockupKey: 'pos' | 'kitchen' | 'connect' | 'pay' | 'insights';
    headline: string;
    description: string;
    posSurface: 'POS' | 'WAITER' | 'KDS' | 'ADMIN';
    posRoute?: 'TILL' | 'CASH_DRAWER';
  }
> = {
  pos: {
    role: 'Cashier',
    product: 'Zill Bill POS',
    lockupKey: 'pos',
    headline: 'Counter POS Till',
    description: 'Live order taking, menu modifiers, table checks, dual-tax receipts, and shift closeout.',
    posSurface: 'POS',
    posRoute: 'TILL',
  },
  kitchen: {
    role: 'Chef / Kitchen',
    product: 'Zill Bill Kitchen',
    lockupKey: 'kitchen',
    headline: 'Kitchen Display System (KDS)',
    description: 'Real-time station ticket queue, course pacing, bump controls, and expo timing.',
    posSurface: 'KDS',
  },
  waiter: {
    role: 'Waiter / Service',
    product: 'Zill Bill Connect',
    lockupKey: 'connect',
    headline: 'Waiter & Floor Service',
    description: 'Interactive dining-room floor plan, tableside ordering, and live kitchen-ready alerts.',
    posSurface: 'WAITER',
  },
  pay: {
    role: 'Payments',
    product: 'Zill Bill Pay',
    lockupKey: 'pay',
    headline: 'Cash Drawer & Settlements',
    description: 'Cash drops, split tenders, digital settlements, and Blind Close-Z reconciliation.',
    posSurface: 'POS',
    posRoute: 'CASH_DRAWER',
  },
  owner: {
    role: 'Owner / Manager',
    product: 'Zill Bill Insights',
    lockupKey: 'insights',
    headline: 'Restaurant Admin & Insights',
    description: 'Double-entry accounting, recipes & inventory, Khata ledger, menu studio, and branch analytics.',
    posSurface: 'ADMIN',
  },
};

const ALL_SURFACE_IDS: SurfaceId[] = ['pos', 'kitchen', 'waiter', 'pay', 'owner'];

function SurfaceGlyph({ id }: { id: SurfaceId }) {
  if (id === 'kitchen') return <ChefHat className="h-5 w-5" aria-hidden="true" />;
  if (id === 'waiter') return <Smartphone className="h-5 w-5" aria-hidden="true" />;
  if (id === 'pay') return <CreditCard className="h-5 w-5" aria-hidden="true" />;
  if (id === 'owner') return <LineChart className="h-5 w-5" aria-hidden="true" />;
  return <Monitor className="h-5 w-5" aria-hidden="true" />;
}

export function TenantHostView({
  slug,
  subPath,
}: {
  slug: string;
  subPath: string;
}) {
  const { navigate } = useRouter();
  const { session, startLogin, logout, notify } = useZillBill();

  const [tenant, setTenant] = useState<TenantRecord | null>(null);
  const [access, setAccess] = useState<TenantAccessResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [pin, setPin] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);

  const [posSessionReady, setPosSessionReady] = useState(false);
  const [autoUnlockAttempted, setAutoUnlockAttempted] = useState(false);
  const [autoUnlockBusy, setAutoUnlockBusy] = useState(false);
  const [activePlanName, setActivePlanName] = useState<string | undefined>(undefined);
  const [activeRestaurantName, setActiveRestaurantName] = useState<string | undefined>(undefined);

  const normalizedSurface = subPath.replace(/^\//, '').toLowerCase();
  const activeSurfaceId: SurfaceId | null = ALL_SURFACE_IDS.includes(normalizedSurface as SurfaceId)
    ? (normalizedSurface as SurfaceId)
    : null;

  useDocumentMeta({
    title: activeSurfaceId
      ? `${SURFACE_META[activeSurfaceId].product} — ${slug}.zillbill.com`
      : `${slug}.zillbill.com — Zill Bill Tenant Hub`,
    description: `Live Zill Bill operational workspace for ${slug}.zillbill.com.`,
    canonicalPath: `/t/${slug}${activeSurfaceId ? `/${activeSurfaceId}` : ''}`,
  });

  // Reset POS bridge state whenever switching tenants
  useEffect(() => {
    setPosSessionReady(false);
    setAutoUnlockAttempted(false);
    setPinError(null);
    setPin('');
  }, [slug]);

  const loadTenant = useCallback(async () => {
    setLoading(true);
    setError(null);
    setNotFound(false);
    try {
      const [resolved, accessRes] = await Promise.all([
        zillBillApi.resolveTenant(slug),
        zillBillApi.getTenantAccess(slug),
      ]);
      setTenant(resolved.tenant);
      setAccess(accessRes);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setNotFound(true);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load tenant workspace.');
      }
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void loadTenant();
  }, [loadTenant]);

  // Auto-unlock for logged-in restaurant Owner or Master Admin when entering a live surface
  useEffect(() => {
    if (
      !activeSurfaceId ||
      !tenant ||
      !access?.allowed ||
      posSessionReady ||
      autoUnlockAttempted ||
      !session.authenticated
    ) {
      return;
    }

    let cancelled = false;
    setAutoUnlockAttempted(true);
    setAutoUnlockBusy(true);

    void zillBillApi
      .enterOwnerTenant(slug)
      .then((res) => {
        if (cancelled) return;
        setActiveTenantHeader(slug);
        if (res.sessionToken) {
          setMemorySessionToken(res.sessionToken);
        }
        if (res.plan_id) {
          setActivePlanName(res.plan_id.charAt(0).toUpperCase() + res.plan_id.slice(1));
        }
        if (res.restaurant_name) {
          setActiveRestaurantName(res.restaurant_name);
        }
        setPosSessionReady(true);
      })
      .catch(() => {
        // Not the owner or Master Admin — fall through smoothly to floor Staff PIN prompt
      })
      .finally(() => {
        if (!cancelled) setAutoUnlockBusy(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeSurfaceId, tenant, access, posSessionReady, autoUnlockAttempted, session.authenticated, slug]);

  const buildSurfaceHref = (id: SurfaceId | '') => {
    const isProdSubdomain = window.location.hostname.toLowerCase() === `${slug}.zillbill.com`;
    if (isProdSubdomain) {
      return id ? `/${id}` : '/';
    }
    return id ? `/t/${slug}/${id}` : `/t/${slug}`;
  };

  const handlePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError(null);
    if (!/^\d{4,6}$/.test(pin.trim())) {
      setPinError('Enter your 4–6 digit numeric staff PIN.');
      return;
    }
    setPinBusy(true);
    try {
      const targetSurface = activeSurfaceId || 'pos';
      const res = await zillBillApi.verifyTenantPin(pin.trim(), slug, targetSurface);
      setActiveTenantHeader(slug);
      if (res.sessionToken) {
        setMemorySessionToken(res.sessionToken);
      }
      setPosSessionReady(true);
      setPin('');
      notify('Staff PIN verified — launching live workspace.', 'success');
      if (!activeSurfaceId) {
        navigate(buildSurfaceHref('pos'));
      }
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Unable to verify staff PIN.';
      setPinError(msg);
      notify(msg, 'error');
    } finally {
      setPinBusy(false);
    }
  };

  // Full Live Operational Runtime (POS / KDS / Waiter / Pay / Restaurant Admin ERP)
  if (activeSurfaceId && tenant && access?.allowed && posSessionReady) {
    const meta = SURFACE_META[activeSurfaceId];
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#101820] text-[#F7F8F3] flex flex-col items-center justify-center gap-4 p-6">
            <BrandLogo variant="light" className="h-8 w-auto" />
            <p className="text-sm text-[#F7F8F3]/75">
              Loading {meta.product} for {slug}.zillbill.com...
            </p>
          </div>
        }
      >
        <LivePosApp
          key={`${slug}-${activeSurfaceId}`}
          embeddedTenantSlug={slug}
          embeddedTenantName={activeRestaurantName || tenant.branch_name}
          embeddedPlanName={activePlanName}
          initialSurface={meta.posSurface}
          initialPosRoute={meta.posRoute}
          isMasterAdmin={session.master_admin}
          onNavigateHub={() => navigate(buildSurfaceHref(''))}
          onNavigateDashboard={() => navigate('/dashboard')}
          onNavigateAdmin={() => navigate('/admin')}
          onSessionLocked={() => {
            setPosSessionReady(false);
            setAutoUnlockAttempted(true);
            notify('Terminal locked. Enter Staff PIN to resume.', 'info');
          }}
        />
      </Suspense>
    );
  }

  return (
    <div className="min-h-screen bg-[#F7F8F3] text-[#101820] flex flex-col">
      {/* Header: Dashboard + Log out when logged in; Log in + Book a Demo when logged out */}
      <header className="border-b border-[#101820]/10 bg-[#101820] text-[#F7F8F3] zb-dark-surface">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 h-[68px] flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <ZbLink to={buildSurfaceHref('')} ariaLabel="Tenant Hub Home" className="inline-flex items-center shrink-0">
              <BrandLogo variant="light" className="h-7 w-auto" />
            </ZbLink>
            <span className="hidden sm:inline text-xs font-mono-tabular text-[#F7F8F3]/65 truncate">
              {slug}.zillbill.com
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {session.authenticated ? (
              <>
                <ZbLink
                  to={session.master_admin ? '/admin' : '/dashboard'}
                  className="inline-flex items-center min-h-[44px] px-4 rounded-lg bg-[#C8F546] text-sm font-bold text-[#101820] whitespace-nowrap"
                >
                  {session.master_admin ? 'Super Admin' : 'Dashboard'}
                </ZbLink>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-lg border border-white/20 text-sm font-semibold text-[#F7F8F3] hover:bg-white/10 whitespace-nowrap"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  Log out
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void startLogin({ returnTo: window.location.pathname })}
                  className="min-h-[44px] px-3.5 text-sm font-semibold text-[#F7F8F3] hover:text-[#C8F546] whitespace-nowrap"
                >
                  Log in
                </button>
                <ZbLink
                  to="/book-demo"
                  className="inline-flex items-center min-h-[44px] px-4 rounded-lg bg-[#C8F546] text-sm font-bold text-[#101820] whitespace-nowrap"
                >
                  Book a Demo
                </ZbLink>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-6xl px-4 sm:px-6 py-10 space-y-8">
        {loading || autoUnlockBusy ? (
          <div className="rounded-2xl border border-[#101820]/10 bg-white p-8 space-y-3">
            {autoUnlockBusy && (
              <p className="text-sm font-semibold text-[#101820]">
                Verifying owner access and launching {activeSurfaceId ? SURFACE_META[activeSurfaceId].product : 'workspace'}...
              </p>
            )}
            <LoadingRows rows={5} />
          </div>
        ) : notFound ? (
          <div className="rounded-2xl border border-[#101820]/12 bg-white p-10 text-center space-y-4 max-w-lg mx-auto">
            <h1 className="text-2xl font-bold text-[#101820]">Restaurant workspace not found</h1>
            <p className="text-sm text-[#64748B]">
              No Zill Bill tenant exists for <span className="font-mono-tabular font-semibold text-[#101820]">{slug}.zillbill.com</span>.
            </p>
            <div className="pt-2 flex justify-center gap-3">
              <ZbLink
                to="/"
                className="inline-flex items-center min-h-[44px] px-5 rounded-xl bg-[#C8F546] text-sm font-bold text-[#101820]"
              >
                Return to Zill Bill
              </ZbLink>
            </div>
          </div>
        ) : error ? (
          <ErrorBanner message={error} onRetry={() => void loadTenant()} />
        ) : tenant && access ? (
          <>
            {/* Tenant Identity & Access Bar */}
            <div className="rounded-2xl border border-[#101820]/12 bg-white p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#64748B]">
                  <span className="font-mono-tabular font-semibold text-[#101820]">{tenant.slug}.zillbill.com</span>
                  <span aria-hidden="true">·</span>
                  <span>{tenant.branch_name}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular">{tenant.tables_count} tables</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular">{tenant.menu_items.length} menu items</span>
                </div>
                <h1 className="mt-2 text-2xl sm:text-3xl font-extrabold tracking-tight text-[#101820]">
                  {activeSurfaceId
                    ? `${SURFACE_META[activeSurfaceId].headline} — Staff Unlock`
                    : `${tenant.branch_name} — Live Terminal Hub`}
                </h1>
              </div>

              <div className="shrink-0">
                <StatusText
                  status={access.allowed ? 'positive' : 'danger'}
                  label={
                    access.allowed
                      ? `Workspace Active (${access.subscription_status})`
                      : `Access Paused (${access.tenant_status} / ${access.subscription_status})`
                  }
                />
              </div>
            </div>

            {!access.allowed && (
              <div role="alert" className="rounded-2xl border border-red-200 bg-red-50/80 p-6 flex items-start gap-3">
                <Lock className="h-5 w-5 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <h2 className="text-base font-bold text-[#101820]">Tenant access is currently suspended</h2>
                  <p className="mt-1 text-sm text-red-900/90">
                    This workspace is in <strong className="font-mono-tabular">{access.subscription_status}</strong> state. Restaurant owners can settle the outstanding invoice via bank transfer or contact Zill Bill Support to reactivate live POS access.
                  </p>
                </div>
              </div>
            )}

            {/* Surface Navigation Tabs */}
            <nav aria-label="Tenant role surfaces" className="flex items-center gap-2 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => navigate(buildSurfaceHref(''))}
                className={`min-h-[44px] px-4 rounded-xl border text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  !activeSurfaceId
                    ? 'border-[#101820] bg-[#101820] text-[#C8F546]'
                    : 'border-[#101820]/12 bg-white text-[#101820] hover:bg-[#101820]/[0.04]'
                }`}
              >
                All Terminals
              </button>
              {ALL_SURFACE_IDS.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => navigate(buildSurfaceHref(id))}
                  className={`min-h-[44px] px-4 rounded-xl border text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    activeSurfaceId === id
                      ? 'border-[#101820] bg-[#101820] text-[#C8F546]'
                      : 'border-[#101820]/12 bg-white text-[#101820] hover:bg-[#101820]/[0.04]'
                  }`}
                >
                  {SURFACE_META[id].product}
                </button>
              ))}
            </nav>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left: Terminal Selection or Targeted Surface Unlock Card */}
              <div className="lg:col-span-8 space-y-6">
                {activeSurfaceId ? (
                  <div className="rounded-2xl border border-[#101820]/12 bg-white p-7 space-y-6">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <ProductLockupLogo product={SURFACE_META[activeSurfaceId].lockupKey} className="h-7 w-auto" />
                      <span className="text-xs font-semibold text-[#64748B]">
                        {SURFACE_META[activeSurfaceId].role} Terminal
                      </span>
                    </div>

                    <p className="text-sm text-[#64748B] leading-relaxed">
                      {SURFACE_META[activeSurfaceId].description}
                    </p>

                    <div className="rounded-xl border border-[#101820]/10 bg-[#F7F8F3] p-5 space-y-2">
                      <p className="text-xs font-semibold text-[#101820]">Floor Terminal Verification</p>
                      <p className="text-sm text-[#64748B] leading-relaxed">
                        {session.authenticated
                          ? 'Enter the branch Staff PIN on the right to open this terminal as floor staff, or sign in with the restaurant owner account to auto-unlock.'
                          : 'Enter this branch’s 4–6 digit Staff PIN on the right to launch the live terminal immediately, or sign in as the restaurant owner.'}
                      </p>
                    </div>

                    {/* Provisioned Starter Menu Preview */}
                    <div>
                      <h3 className="text-sm font-bold text-[#101820] mb-3">
                        Provisioned Branch Menu ({tenant.menu_items.length})
                      </h3>
                      {tenant.menu_items.length === 0 ? (
                        <p className="text-sm text-[#64748B]">Default starter menu will load inside POS.</p>
                      ) : (
                        <div className="divide-y divide-[#101820]/8 rounded-xl border border-[#101820]/10 overflow-hidden">
                          {tenant.menu_items.map((item, idx) => (
                            <div key={`${item.name}-${idx}`} className="px-4 py-3 flex items-center justify-between text-sm bg-white">
                              <span className="font-medium text-[#101820]">{item.name}</span>
                              <span className="font-mono-tabular font-semibold text-[#101820]">
                                {formatPkrFromPaisa(item.price_paisa || 0)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {ALL_SURFACE_IDS.map((id) => (
                      <button
                        key={id}
                        type="button"
                        disabled={!access.allowed}
                        onClick={() => navigate(buildSurfaceHref(id))}
                        className="group rounded-2xl border border-[#101820]/12 bg-white p-6 text-left hover:border-[#101820]/30 transition-colors flex flex-col justify-between disabled:opacity-50"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <div className="h-10 w-10 rounded-xl bg-[#101820] text-[#C8F546] inline-flex items-center justify-center shrink-0">
                              <SurfaceGlyph id={id} />
                            </div>
                            <span className="text-xs font-medium text-[#64748B]">{SURFACE_META[id].role}</span>
                          </div>
                          <div className="mt-4">
                            <ProductLockupLogo product={SURFACE_META[id].lockupKey} className="h-6 w-auto" />
                          </div>
                          <p className="mt-2.5 text-sm text-[#64748B] leading-relaxed">{SURFACE_META[id].description}</p>
                        </div>
                        <span className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-[#101820]">
                          Launch live /{id}
                          <ArrowRight className="h-4 w-4 group-hover:translate-x-0.5 transition-transform" aria-hidden="true" />
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Right: Staff PIN Terminal Unlock Panel */}
              <div className="lg:col-span-4 rounded-2xl border border-[#101820]/12 bg-white p-6 space-y-4">
                <div className="flex items-center gap-2.5">
                  <KeyRound className="h-5 w-5 text-[#101820]" aria-hidden="true" />
                  <h2 className="text-base font-bold text-[#101820]">Staff PIN Terminal Unlock</h2>
                </div>

                {posSessionReady ? (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-emerald-800">
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      Live terminal session ready
                    </div>
                    <p className="text-xs text-emerald-900/80">
                      Pick any surface on the left to open the live POS, KDS, Waiter, Pay, or Owner workspace for <span className="font-mono-tabular font-semibold">{tenant.slug}</span>.
                    </p>
                  </div>
                ) : (
                  <form onSubmit={handlePinSubmit} className="space-y-3.5">
                    <p className="text-xs text-[#64748B] leading-relaxed">
                      Enter this branch&apos;s 4–6 digit Staff PIN to launch the live{' '}
                      {activeSurfaceId ? SURFACE_META[activeSurfaceId].product : 'POS'} terminal.
                      {slug === 'rektrs' && (
                        <>
                          {' '}
                          Demo restaurant Staff PIN:{' '}
                          <span className="font-mono-tabular font-semibold text-[#101820]">1234</span>.
                        </>
                      )}
                    </p>
                    <div>
                      <label htmlFor="tenant-staff-pin" className="block text-xs font-semibold text-[#101820] mb-1">
                        Staff PIN
                      </label>
                      <input
                        id="tenant-staff-pin"
                        type="password"
                        inputMode="numeric"
                        maxLength={6}
                        value={pin}
                        onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="••••"
                        className="w-full min-h-[48px] rounded-xl border border-[#101820]/15 px-4 text-base font-mono-tabular tracking-[0.25em] text-[#101820]"
                      />
                    </div>
                    {pinError && <p role="alert" className="text-xs text-red-700 font-medium">{pinError}</p>}
                    <button
                      type="submit"
                      disabled={pinBusy || !access.allowed}
                      className="w-full min-h-[48px] rounded-xl bg-[#C8F546] text-[#101820] text-sm font-bold hover:bg-[#B8E635] disabled:opacity-50"
                    >
                      {pinBusy
                        ? 'Verifying PIN...'
                        : `Launch Live ${activeSurfaceId ? SURFACE_META[activeSurfaceId].product : 'POS'}`}
                    </button>

                    {slug === 'rektrs' && access.allowed && (
                      <button
                        type="button"
                        disabled={pinBusy}
                        onClick={() => {
                          setPin('1234');
                        }}
                        className="w-full min-h-[40px] rounded-xl border border-[#101820]/15 text-xs font-semibold text-[#101820] hover:bg-[#101820]/[0.04]"
                      >
                        Fill Demo Staff PIN (1234)
                      </button>
                    )}
                  </form>
                )}
              </div>
            </div>
          </>
        ) : null}
      </main>
    </div>
  );
}
