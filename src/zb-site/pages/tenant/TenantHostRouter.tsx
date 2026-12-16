import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  ChefHat,
  CreditCard,
  KeyRound,
  Lock,
  Monitor,
  RefreshCw,
  Smartphone,
} from 'lucide-react';
import { BRAND_ASSETS } from '@zb/data/assets';
import {
  ApiError,
  checkTenantAccess,
  enterTenantAsOwner,
  resolveTenant,
  submitTenantPin,
  type DashboardTenant,
  type TenantAccessResponse,
} from '@zb/lib/api';
import { useAuth } from '@zb/context/AuthContext';
import { getAppHref, getMarketingHref, getTenantHref } from '@zb/lib/host';
import { formatPaisa } from '@zb/lib/money';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';
import { setActiveTenantHeader, setMemorySessionToken } from '@/src/lib/firebase';

const LivePosApp = React.lazy(() => import('@/src/App'));
const PoleDisplayView = React.lazy(() =>
  import('@/src/components/CustomerPoleDisplayView').then((m) => ({ default: m.CustomerPoleDisplayView }))
);

type SurfaceId = 'pos' | 'kitchen' | 'waiter' | 'pay' | 'owner';

interface SurfaceMeta {
  id: SurfaceId;
  path: string;
  role: string;
  product: string;
  description: string;
  dark?: boolean;
  icon: typeof Monitor;
  posSurface: 'POS' | 'WAITER' | 'KDS' | 'ADMIN';
  posRoute?: 'TILL' | 'CASH_DRAWER';
}

const TENANT_SURFACES: SurfaceMeta[] = [
  {
    id: 'pos',
    path: '/pos',
    role: 'Cashier',
    product: 'Zill Bill POS',
    description: 'Counter order entry, shift opening float, blind Close-Z, and takeaway billing.',
    icon: Monitor,
    posSurface: 'POS',
    posRoute: 'TILL',
  },
  {
    id: 'kitchen',
    path: '/kitchen',
    role: 'Chef / Kitchen',
    product: 'Zill Bill Kitchen',
    description: 'Dark-mode station KDS routing, prep timers, and expo pass coordination.',
    dark: true,
    icon: ChefHat,
    posSurface: 'KDS',
  },
  {
    id: 'waiter',
    path: '/waiter',
    role: 'Waiter / Service',
    product: 'Zill Bill Connect',
    description: 'Tableside floor plan ordering, modifiers, and course firing.',
    icon: Smartphone,
    posSurface: 'WAITER',
  },
  {
    id: 'pay',
    path: '/pay',
    role: 'Payments',
    product: 'Zill Bill Pay',
    description: 'Multi-tender checkout, split checks, cash drawer, and fiscal receipt settlement.',
    icon: CreditCard,
    posSurface: 'POS',
    posRoute: 'CASH_DRAWER',
  },
  {
    id: 'owner',
    path: '/owner',
    role: 'Owner / Manager',
    product: 'Zill Bill Insights',
    description: 'Double-entry accounting, recipes & inventory, Khata ledger, menu studio, and analytics.',
    icon: BarChart3,
    posSurface: 'ADMIN',
  },
];

function extractSurfaceId(pathname: string, slug: string): SurfaceId | null {
  let clean = pathname.replace(/\/+$/, '');
  const prefix = `/t/${slug}`;
  if (clean.toLowerCase().startsWith(prefix.toLowerCase())) {
    clean = clean.slice(prefix.length);
  }
  const seg = clean.replace(/^\/+/, '').split('/')[0]?.toLowerCase() || '';
  const match = TENANT_SURFACES.find((s) => s.id === seg);
  return match ? match.id : null;
}

export function TenantHostRouter({ slug: propSlug }: { slug?: string }) {
  const params = useParams<{ slug?: string }>();
  const slug = (propSlug || params.slug || 'rektrs').toLowerCase();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { session } = useAuth();
  const authenticated = Boolean(session.authenticated);
  const masterAdmin = Boolean(session.master_admin);
  const { toast } = useFeedback();

  const activeSurfaceId = extractSurfaceId(pathname, slug);
  const activeSurface = TENANT_SURFACES.find((s) => s.id === activeSurfaceId) || null;

  const [tenant, setTenant] = useState<DashboardTenant | null>(null);
  const [access, setAccess] = useState<TenantAccessResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinValue, setPinValue] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinSubmitting, setPinSubmitting] = useState(false);
  const [staffLoginMode, setStaffLoginMode] = useState<'PIN' | 'PASSWORD'>('PIN');
  const [staffUsername, setStaffUsername] = useState('');
  const [staffPassword, setStaffPassword] = useState('');
  const [authPolicy, setAuthPolicy] = useState({ pinLoginEnabled: true, passwordLoginEnabled: true, requireBranchOnLogin: true });
  const [authBranches, setAuthBranches] = useState<Array<{ id: string; branchCode: string; branchName: string }>>([]);
  const [selectedBranchId, setSelectedBranchId] = useState('branch-main');

  const [posSessionReady, setPosSessionReady] = useState(false);
  const autoUnlockKeyRef = useRef<string | null>(null);
  const [autoUnlockBusy, setAutoUnlockBusy] = useState(false);
  const [activePlanName, setActivePlanName] = useState<string | undefined>(undefined);
  const [activeRestaurantName, setActiveRestaurantName] = useState<string | undefined>(undefined);

  // Reset POS bridge state whenever switching tenants
  useEffect(() => {
    setPosSessionReady(false);
    autoUnlockKeyRef.current = null;
    setAutoUnlockBusy(false);
    setPinError(null);
    setPinValue('');
  }, [slug]);

  const loadTenant = useCallback(async () => {
    setLoading(true);
    setError(null);
    setNotFound(false);
    try {
      const resolved = await resolveTenant(slug);
      const accessRes = await checkTenantAccess(resolved.tenant.slug);
      setTenant(resolved.tenant);
      setAccess(accessRes);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setNotFound(true);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to resolve this restaurant workspace.');
      }
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void loadTenant();
  }, [loadTenant]);

  useEffect(() => {
    void fetch('/api/v1/auth/policy', { headers: { 'X-Rektrs-Tenant': slug } })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data?.ok) return;
        if (data.policy) {
          setAuthPolicy(data.policy);
          if (!data.policy.pinLoginEnabled && data.policy.passwordLoginEnabled) setStaffLoginMode('PASSWORD');
          if (data.policy.pinLoginEnabled && !data.policy.passwordLoginEnabled) setStaffLoginMode('PIN');
        }
        if (Array.isArray(data.branches) && data.branches.length > 0) {
          setAuthBranches(data.branches);
          setSelectedBranchId(data.branches[0].id);
        }
      })
      .catch(() => {});
  }, [slug]);

  // Auto-unlock live POS when logged-in Owner or Master Admin enters a surface
  useEffect(() => {
    if (!activeSurfaceId || !tenant || !access?.allowed || posSessionReady || !authenticated) {
      return;
    }

    const attemptKey = `${slug}:${activeSurfaceId}`;
    if (autoUnlockKeyRef.current === attemptKey || autoUnlockKeyRef.current === 'LOCKED') {
      return;
    }

    let cancelled = false;
    autoUnlockKeyRef.current = attemptKey;
    setAutoUnlockBusy(true);

    void enterTenantAsOwner(slug, activeSurfaceId)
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
        setAutoUnlockBusy(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeSurfaceId, tenant, access, posSessionReady, authenticated, slug]);

  const goSurface = (surfacePath: string) => {
    const dest = getTenantHref(slug, surfacePath);
    if (dest.startsWith('http')) {
      window.location.assign(dest);
      return;
    }
    navigate(dest);
  };

  const goApp = (path: string) => {
    const dest = getAppHref(path);
    if (dest.startsWith('http')) {
      window.location.assign(dest);
      return;
    }
    navigate(dest);
  };

  const handlePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{4,6}$/.test(pinValue)) {
      setPinError('Enter your 4 to 6 digit numeric Staff PIN.');
      return;
    }
    setPinSubmitting(true);
    setPinError(null);
    try {
      const targetSurface = activeSurfaceId || 'pos';
      if (targetSurface === 'owner') {
        setPinError('Owner Console requires an authenticated Owner or Manager account sign-in (Staff PIN is disabled on /owner).');
        setPinSubmitting(false);
        return;
      }
      const res = await submitTenantPin(pinValue, slug, targetSurface);
      setActiveTenantHeader(slug);
      if (res.sessionToken) {
        setMemorySessionToken(res.sessionToken);
      }
      setPosSessionReady(true);
      setPinModalOpen(false);
      setPinValue('');
      toast.success('Branch Staff PIN verified — launching live terminal.');
      if (!activeSurfaceId) {
        goSurface('/pos');
      }
    } catch (err) {
      setPinError(err instanceof Error ? err.message : 'Invalid Staff PIN.');
    } finally {
      setPinSubmitting(false);
    }
  };

  const handleStaffPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinSubmitting(true);
    setPinError(null);
    try {
      const targetSurface = activeSurfaceId || 'pos';
      const res = await fetch('/api/v1/auth/staff-password-login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-Rektrs-Tenant': slug },
        body: JSON.stringify({
          username: staffUsername.trim(),
          password: staffPassword,
          branchId: authPolicy.requireBranchOnLogin ? selectedBranchId : undefined,
          surface: targetSurface,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || data.error || 'Invalid username or password.');
      setActiveTenantHeader(slug);
      if (data.sessionToken) setMemorySessionToken(data.sessionToken);
      setPosSessionReady(true);
      setPinModalOpen(false);
      setStaffPassword('');
      toast.success('Username verified — launching live terminal.');
      if (!activeSurfaceId) goSurface('/pos');
    } catch (err) {
      setPinError(err instanceof Error ? err.message : 'Invalid username or password.');
    } finally {
      setPinSubmitting(false);
    }
  };

  const staffLoginTabs = authPolicy.pinLoginEnabled && authPolicy.passwordLoginEnabled ? (
    <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl" role="tablist" aria-label="Staff login method">
      <button type="button" role="tab" aria-selected={staffLoginMode === 'PIN'} onClick={() => { setStaffLoginMode('PIN'); setPinError(null); }} className={`min-h-[38px] rounded-lg text-xs font-bold cursor-pointer ${staffLoginMode === 'PIN' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>Staff PIN</button>
      <button type="button" role="tab" aria-selected={staffLoginMode === 'PASSWORD'} onClick={() => { setStaffLoginMode('PASSWORD'); setPinError(null); }} className={`min-h-[38px] rounded-lg text-xs font-bold cursor-pointer ${staffLoginMode === 'PASSWORD' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>Username &amp; Password</button>
    </div>
  ) : null;

  const branchSelect = authPolicy.requireBranchOnLogin && authBranches.length > 0 ? (
    <label className="block space-y-1">
      <span className="text-[11px] font-semibold uppercase tracking-wider opacity-65">Select Branch</span>
      <select value={selectedBranchId} onChange={(e) => setSelectedBranchId(e.target.value)} className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-900">
        {authBranches.map((b) => <option key={b.id} value={b.id}>{b.branchName} ({b.branchCode})</option>)}
      </select>
    </label>
  ) : null;

  const staffPasswordFields = (
    <div className="space-y-3">
      {branchSelect}
      <input required autoComplete="username" value={staffUsername} onChange={(e) => { setStaffUsername(e.target.value); setPinError(null); }} placeholder="Staff Username" aria-label="Staff Username" className="w-full min-h-[46px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-900" />
      <input required type="password" autoComplete="current-password" value={staffPassword} onChange={(e) => { setStaffPassword(e.target.value); setPinError(null); }} placeholder="Password" aria-label="Staff Password" className="w-full min-h-[46px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-900" />
    </div>
  );

  // AUD-POS-003: Render 2nd-screen Customer Pole Display immediately without blocking on owner PIN/auto-unlock
  const isPoleDisplay =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('view') === 'pole-display';
  if (isPoleDisplay) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#101820] text-[#F7F8F3] flex items-center justify-center p-6">
            Loading Customer Display…
          </div>
        }
      >
        <PoleDisplayView />
      </Suspense>
    );
  }

  // Mount our REAL live Restaurant Management System (POS / KDS / Waiter / Pay / Admin ERP)
  if (activeSurface && tenant && access?.allowed && posSessionReady) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#101820] text-[#F7F8F3] flex flex-col items-center justify-center gap-4 p-6">
            <img src={BRAND_ASSETS.logoReversedWhite} alt="Zill Bill" className="h-8 w-auto" />
            <p className="text-sm text-slate-300">
              Loading {activeSurface.product} for {slug}.zillbill.com…
            </p>
          </div>
        }
      >
        <LivePosApp
          key={`${slug}-${activeSurface.id}`}
          embeddedTenantSlug={slug}
          embeddedTenantName={activeRestaurantName || tenant.branch_name}
          embeddedPlanName={activePlanName}
          initialSurface={activeSurface.posSurface}
          initialPosRoute={activeSurface.posRoute}
          isMasterAdmin={masterAdmin}
          onNavigateHub={() => goSurface('')}
          onNavigateDashboard={() => goApp('/dashboard')}
          onNavigateAdmin={() => goApp('/admin')}
          onSessionLocked={() => {
            setPosSessionReady(false);
            autoUnlockKeyRef.current = 'LOCKED';
            toast.info('Terminal locked. Sign in with Staff PIN or Username & Password to resume.');
          }}
        />
      </Suspense>
    );
  }

  const isKitchenDark = activeSurfaceId === 'kitchen';

  if (loading || autoUnlockBusy) {
    return (
      <div className="min-h-screen bg-[#F7F8F3] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl bg-white border border-[#101820]/10 p-8 space-y-4">
          <div className="h-6 w-32 bg-[#101820]/10 rounded animate-pulse" />
          <p className="text-sm text-[#475569]">
            {autoUnlockBusy
              ? `Verifying owner access for ${activeSurface?.product || 'workspace'}…`
              : `Loading ${slug}.zillbill.com…`}
          </p>
          <div className="h-24 w-full bg-[#101820]/6 rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="min-h-screen bg-[#F7F8F3] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl bg-white border border-[#101820]/12 p-8 text-center space-y-5">
          <img src={BRAND_ASSETS.logoPrimary} alt="Zill Bill" className="h-7 w-auto mx-auto" />
          <div className="space-y-1.5">
            <p className="text-xs font-mono-tabular text-[#64748B]">{slug}.zillbill.com</p>
            <h1 className="text-xl font-bold text-[#101820]">Restaurant workspace not found</h1>
            <p className="text-sm text-[#475569]">
              Double-check your subdomain address or launch a new workspace on Zill Bill.
            </p>
          </div>
          <Link
            to={getMarketingHref('/')}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-[#101820] bg-[#C8F546] rounded-lg border border-[#101820]/15"
          >
            <span>Go to Zill Bill</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        </div>
      </div>
    );
  }

  if (error || !tenant || !access) {
    return (
      <div className="min-h-screen bg-[#F7F8F3] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl bg-white border border-red-200 p-8 text-center space-y-4">
          <AlertCircle className="w-6 h-6 text-red-600 mx-auto" aria-hidden="true" />
          <h1 className="text-lg font-bold text-[#101820]">Workspace temporarily unavailable</h1>
          <p className="text-sm text-[#475569]">{error}</p>
          <button
            type="button"
            onClick={() => void loadTenant()}
            className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold bg-[#C8F546] text-[#101820] rounded-lg border border-[#101820]/15 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      </div>
    );
  }

  if (!access.allowed) {
    return (
      <div className="min-h-screen bg-[#F7F8F3] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl bg-white border border-[#101820]/12 p-8 space-y-5 text-center">
          <div className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <p className="text-xs font-mono-tabular text-[#64748B]">
              {tenant.slug}.zillbill.com · {access.subscription_status}
            </p>
            <h1 className="text-xl font-bold text-[#101820]">Workspace access paused</h1>
            <p className="text-sm text-[#475569] leading-relaxed">
              This restaurant workspace is currently <span className="font-semibold capitalize">{access.tenant_status}</span> ({access.subscription_status}). Restaurant owners can review invoice status in the Customer Dashboard.
            </p>
          </div>
          <button
            type="button"
            onClick={() => goApp('/dashboard')}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 cursor-pointer"
          >
            <span>Open Owner Dashboard</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`min-h-screen ${isKitchenDark ? 'bg-[#070B14] text-white' : 'bg-[#F7F8F3] text-[#101820]'}`}>
      {/* Tenant Host Header */}
      <header
        className={`border-b px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4 ${
          isKitchenDark ? 'bg-[#0B1120] border-white/10' : 'bg-white border-[#101820]/10'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <button type="button" onClick={() => goSurface('')} className="shrink-0 cursor-pointer">
            <img
              src={isKitchenDark ? BRAND_ASSETS.logoReversedWhite : BRAND_ASSETS.logoPrimary}
              alt="Zill Bill"
              className="h-6 w-auto"
            />
          </button>
          <span className="text-xs opacity-40" aria-hidden="true">/</span>
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-bold truncate">{tenant.branch_name}</div>
            <div className="font-mono-tabular text-[11px] opacity-65 truncate">{tenant.slug}.zillbill.com</div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setPinModalOpen(true)}
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
              posSessionReady
                ? 'border-[#059669]/35 bg-[#059669]/10 text-[#059669]'
                : 'border-[#101820]/15 bg-[#C8F546] text-[#101820]'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{posSessionReady ? 'Terminal Ready' : 'Staff Login'}</span>
          </button>
          <button
            type="button"
            onClick={() => goApp(masterAdmin ? '/admin' : '/dashboard')}
            className={`min-h-[40px] px-3 py-2 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap ${
              isKitchenDark
                ? 'border-white/15 text-slate-200 hover:bg-white/5'
                : 'border-[#101820]/15 text-[#101820] hover:bg-[#F7F8F3]'
            }`}
          >
            {masterAdmin ? 'Super Admin' : 'Owner Dashboard'}
          </button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
        {activeSurface ? (
          <div className="space-y-6">
            <button
              type="button"
              onClick={() => goSurface('')}
              className={`inline-flex items-center gap-1.5 text-xs font-semibold hover:underline cursor-pointer ${
                isKitchenDark ? 'text-slate-300 hover:text-white' : 'text-[#475569] hover:text-[#101820]'
              }`}
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Back to {tenant.branch_name} Launcher</span>
            </button>

            <div
              className={`rounded-2xl p-6 sm:p-8 border space-y-6 ${
                isKitchenDark
                  ? 'bg-[#0B1120] text-white border-white/12'
                  : 'bg-white text-[#101820] border-[#101820]/12'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-4">
                  <div className="w-12 h-12 rounded-xl bg-[#101820] text-[#C8F546] border border-white/10 flex items-center justify-center shrink-0">
                    <activeSurface.icon className="w-6 h-6" aria-hidden="true" />
                  </div>
                  <div className="space-y-1">
                    <div className={`text-xs font-medium ${isKitchenDark ? 'text-[#C8F546]' : 'text-[#64748B]'}`}>
                      {activeSurface.product} · Live Operational Terminal
                    </div>
                    <h1 className="text-2xl font-bold">{activeSurface.role}</h1>
                    <p className={`text-sm max-w-2xl leading-relaxed ${isKitchenDark ? 'text-slate-300' : 'text-[#475569]'}`}>
                      {activeSurface.description}
                    </p>
                  </div>
                </div>
              </div>

              {/* Owner Console strictly requires authenticated Owner/Manager account session (no Staff PIN bypass) */}
              {activeSurface.id === 'owner' ? (
                <div className="p-5 rounded-xl border bg-[#F7F8F3] border-[#101820]/12 space-y-4">
                  <div className="space-y-1">
                    <h2 className="text-sm font-bold text-[#101820]">Owner &amp; Manager Account Sign-In Required</h2>
                    <p className="text-xs text-[#475569] leading-relaxed">
                      For security, the Restaurant Admin ERP &amp; Owner Console cannot be unlocked with a branch Staff PIN. Sign in with your verified Owner or Manager account to continue.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-3">
                    <button
                      type="button"
                      onClick={() => goApp('/login')}
                      className="min-h-[46px] px-5 py-2.5 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 cursor-pointer"
                    >
                      Sign In as Owner / Manager
                    </button>
                    <button
                      type="button"
                      onClick={() => goApp('/dashboard')}
                      className="min-h-[46px] px-4 py-2.5 text-sm font-semibold text-[#101820] bg-white hover:bg-[#F7F8F3] rounded-lg border border-[#101820]/15 cursor-pointer"
                    >
                      Open Customer Dashboard
                    </button>
                  </div>
                  {authPolicy.passwordLoginEnabled && (
                    <form onSubmit={handleStaffPasswordSubmit} className="space-y-3 pt-2 border-t border-[#101820]/10">
                      <h3 className="text-xs font-bold text-[#101820]">Manager / Owner Username &amp; Password</h3>
                      {staffPasswordFields}
                      {pinError && <p role="alert" className="text-xs text-red-600 font-medium">{pinError}</p>}
                      <button type="submit" disabled={pinSubmitting} className="w-full min-h-[44px] px-5 py-2.5 text-sm font-semibold text-[#101820] bg-white hover:bg-[#F7F8F3] rounded-lg border border-[#101820]/20 disabled:opacity-60 cursor-pointer">{pinSubmitting ? 'Verifying…' : 'Sign In with Username'}</button>
                    </form>
                  )}
                </div>
              ) : (
                <form
                  onSubmit={staffLoginMode === 'PASSWORD' ? handleStaffPasswordSubmit : handlePinSubmit}
                  className={`p-5 rounded-xl border space-y-4 ${
                    isKitchenDark ? 'bg-white/5 border-white/12' : 'bg-[#F7F8F3] border-[#101820]/10'
                  }`}
                >
                  <div className="space-y-1">
                    <h2 className="text-sm font-bold">Unlock Live {activeSurface.product} Terminal</h2>
                    <p className={`text-xs leading-relaxed ${isKitchenDark ? 'text-slate-300' : 'text-[#475569]'}`}>
                      Enter your 4–6 digit employee Staff PIN assigned for {activeSurface.product}, or log in as the restaurant owner to auto-unlock.
                      {slug === 'rektrs' && (
                        <>
                          {' '}
                          Demo Restaurant Staff PIN:{' '}
                          <span className="font-mono-tabular font-semibold">1234</span>.
                        </>
                      )}
                    </p>
                  </div>

                  {staffLoginTabs}
                  {staffLoginMode === 'PASSWORD' ? staffPasswordFields : (
                  <div className="flex flex-col sm:flex-row gap-3 max-w-md">
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      autoFocus
                      value={pinValue}
                      onChange={(e) => {
                        setPinError(null);
                        setPinValue(e.target.value.replace(/\D/g, '').slice(0, 6));
                      }}
                      placeholder="••••"
                      aria-label="Branch Staff PIN"
                      className={`flex-1 min-h-[46px] px-4 py-2 text-center text-lg font-mono-tabular tracking-[0.35em] rounded-lg border ${
                        isKitchenDark
                          ? 'bg-[#070B14] text-white border-white/20'
                          : 'bg-white text-[#101820] border-[#101820]/18'
                      }`}
                    />
                    <button
                      type="submit"
                      disabled={pinSubmitting}
                      className="min-h-[46px] px-5 py-2.5 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                    >
                      {pinSubmitting ? 'Unlocking…' : `Launch ${activeSurface.product}`}
                    </button>
                  </div>

                  )}
                  {staffLoginMode === 'PASSWORD' && (
                    <button type="submit" disabled={pinSubmitting} className="min-h-[46px] px-5 py-2.5 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 disabled:opacity-60 cursor-pointer">{pinSubmitting ? 'Verifying…' : `Launch ${activeSurface.product}`}</button>
                  )}
                  {staffLoginMode === 'PIN' && slug === 'rektrs' && (
                    <button
                      type="button"
                      onClick={() => setPinValue('1234')}
                      className={`text-xs font-semibold underline cursor-pointer ${
                        isKitchenDark ? 'text-[#C8F546]' : 'text-[#101820]'
                      }`}
                    >
                      Fill Demo Staff PIN (1234)
                    </button>
                  )}

                  {pinError && (
                    <p role="alert" className="text-xs text-red-500 font-medium">
                      {pinError}
                    </p>
                  )}
                </form>
              )}

              {tenant.menu_items && tenant.menu_items.length > 0 && (
                <div className="space-y-2.5 pt-2 border-t border-current/10">
                  <h2 className="text-xs font-semibold opacity-75">Provisioned Branch Menu Items</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    {tenant.menu_items.slice(0, 8).map((item, idx) => (
                      <div
                        key={`${item.name}-${idx}`}
                        className={`px-3.5 py-2.5 rounded-lg flex items-center justify-between gap-3 ${
                          isKitchenDark ? 'bg-white/5' : 'bg-[#F7F8F3]'
                        }`}
                      >
                        <span className="font-medium truncate">{item.name}</span>
                        <span className="font-mono-tabular shrink-0 opacity-80">
                          {item.price_paisa !== undefined ? formatPaisa(item.price_paisa) : '—'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-8">
            <div className="space-y-2">
              <p className="text-xs font-mono-tabular text-[#64748B]">
                {tenant.slug}.zillbill.com · {access.subscription_status} · {tenant.tables_count} tables
              </p>
              <h1 className="text-2xl sm:text-3xl font-bold text-[#101820]">
                {tenant.branch_name} — Live Terminal Hub
              </h1>
              <p className="text-sm text-[#475569] max-w-2xl">
                Select an operating surface below to launch the live POS, Kitchen Display, Waiter Floor, Cash &amp; Payments, or Restaurant Admin ERP workspace.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {TENANT_SURFACES.map((surface) => {
                const Icon = surface.icon;
                return (
                  <button
                    key={surface.id}
                    type="button"
                    onClick={() => goSurface(surface.path)}
                    className="group text-left rounded-xl bg-white border border-[#101820]/12 hover:border-[#101820]/35 p-5 flex flex-col justify-between gap-5 transition-colors cursor-pointer"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="w-10 h-10 rounded-lg bg-[#101820] text-[#C8F546] flex items-center justify-center">
                          <Icon className="w-5 h-5" aria-hidden="true" />
                        </div>
                        <span className="text-xs font-medium text-[#64748B]">{surface.product}</span>
                      </div>
                      <div>
                        <h2 className="text-base font-bold text-[#101820]">{surface.role}</h2>
                        <p className="text-xs text-[#475569] mt-1 leading-relaxed">{surface.description}</p>
                      </div>
                    </div>
                    <div className="flex items-center justify-between pt-3 border-t border-[#101820]/8 text-xs font-semibold text-[#101820]">
                      <span className="font-mono-tabular text-[#64748B]">{surface.path}</span>
                      <span className="inline-flex items-center gap-1 group-hover:translate-x-0.5 transition-transform">
                        Launch Live <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </main>

      {/* Staff PIN Modal */}
      {pinModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Branch staff login"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#101820]/65"
          onClick={() => setPinModalOpen(false)}
        >
          <form
            onSubmit={staffLoginMode === 'PASSWORD' ? handleStaffPasswordSubmit : handlePinSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-white text-[#101820] border border-[#101820]/15 p-6 space-y-5 shadow-2xl"
          >
            <div className="space-y-1">
              <p className="text-xs font-mono-tabular text-[#64748B]">{tenant.slug}.zillbill.com</p>
              <h2 className="text-lg font-bold">Branch Staff Login</h2>
              <p className="text-xs text-[#475569]">
                Unlocks a 12-hour tenant-scoped live terminal session on this device.
              </p>
            </div>

            {staffLoginTabs}
            {staffLoginMode === 'PASSWORD' ? staffPasswordFields : (
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              autoFocus
              value={pinValue}
              onChange={(e) => {
                setPinError(null);
                setPinValue(e.target.value.replace(/\D/g, '').slice(0, 6));
              }}
              placeholder="••••"
              aria-label="Staff PIN"
              className="w-full min-h-[48px] px-4 py-2.5 text-center text-xl font-mono-tabular tracking-[0.4em] bg-[#F7F8F3] border border-[#101820]/18 rounded-lg"
            />
            )}

            {slug === 'rektrs' && (
              <p className="text-[11px] text-[#64748B] text-center">
                Demo Restaurant Staff PIN: <span className="font-mono-tabular font-semibold text-[#101820]">1234</span>
              </p>
            )}

            {pinError && (
              <p role="alert" className="text-xs text-red-600 text-center">
                {pinError}
              </p>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPinModalOpen(false)}
                className="flex-1 min-h-[44px] px-4 py-2 text-sm font-medium text-[#101820] bg-white hover:bg-[#F7F8F3] border border-[#101820]/15 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={pinSubmitting}
                className="flex-1 min-h-[44px] px-4 py-2 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 disabled:opacity-60 cursor-pointer"
              >
                {pinSubmitting ? 'Verifying…' : staffLoginMode === 'PASSWORD' ? 'Sign In' : 'Verify PIN'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
