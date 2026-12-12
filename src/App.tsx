import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bike,
  BookOpen,
  Briefcase,
  Building2,
  Calculator,
  ChefHat,
  Cpu,
  CreditCard,
  Crown,
  Globe,
  Layers,
  LayoutGrid,
  Lock,
  MessageSquare,
  MessageSquareHeart,
  Moon,
  PauseCircle,
  QrCode,
  Receipt,
  ShoppingBasket,
  Smartphone,
  Store,
  Sun,
  TrendingUp,
  Tv,
  Users,
  Utensils,
  Wallet,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { setActiveCurrency } from './utils/money.ts';
import type { ModuleId, SystemContextPayload } from './types/rektrs.ts';
import { AuthLockScreen } from './components/AuthLockScreen.tsx';
import { TillWorkspace } from './components/TillWorkspace.tsx';
import { KdsWorkspace } from './components/KdsWorkspace.tsx';
import { FloorAndWaitlistView } from './components/FloorAndWaitlistView.tsx';
import { DeliveryAndMandiView } from './components/DeliveryAndMandiView.tsx';
import { GuestAndDisplayViews } from './components/GuestAndDisplayViews.tsx';
import { AdminOperqonAndEnterprise } from './components/AdminOperqonAndEnterprise.tsx';
import { WaiterHandheldWorkspace } from './components/WaiterHandheldWorkspace.tsx';
import { MenuEngineeringView } from './components/MenuEngineeringView.tsx';
import { HardwareHubView } from './components/HardwareHubView.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { useRealtimeSync } from './lib/useRealtimeSync.ts';
import {
  logOutFirebase,
  setActiveTenantHeader,
  setMemorySessionToken,
  signInWithGoogle,
} from './lib/firebase.ts';

type TopSurface = 'POS' | 'WAITER' | 'KDS' | 'ADMIN' | 'GUEST';
type AdminRoute =
  | 'PULSE'
  | 'ACCOUNTING'
  | 'MENU_STUDIO'
  | 'MENU_ENGINEERING'
  | 'INVENTORY'
  | 'DELIVERY'
  | 'CUSTOMERS'
  | 'AGGREGATORS'
  | 'WORKFORCE'
  | 'TEAM_PINS'
  | 'ENTERPRISE'
  | 'HARDWARE_HUB'
  | 'OPERQON'
  | 'SENDQON_OUTBOX'
  | 'PLATFORM_ADMIN';
type GuestRoute = 'QR_GUEST' | 'WEBSTORE' | 'MENU_TV' | 'FEEDBACK';

const OFFLINE_OUTBOX_KEY = 'rektrs_edge_outbox_v31';

export default function App() {
  const [ctx, setCtx] = useState<SystemContextPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [surface, setSurface] = useState<TopSurface>('POS');

  // POS Rail navigation
  const [posRoute, setPosRoute] = useState<'TILL' | 'HELD' | 'TABLES' | 'DELIVERY' | 'AGGREGATORS' | 'MANDI' | 'CASH_DRAWER' | 'CLOSE_Z'>('TILL');
  const [preselectedTableId, setPreselectedTableId] = useState<string | null>(null);
  const [preselectSplit, setPreselectSplit] = useState(false);

  // Admin & Guest navigation
  const [adminRoute, setAdminRoute] = useState<AdminRoute>('PULSE');
  const [guestRoute, setGuestRoute] = useState<GuestRoute>('QR_GUEST');

  // Offline Edge Bridge Outbox Simulation
  const [offlineMode, setOfflineMode] = useState(false);
  const [offlineOutbox, setOfflineOutbox] = useState<Record<string, unknown>[]>(() => {
    try {
      const saved = localStorage.getItem(OFFLINE_OUTBOX_KEY);
      return saved ? (JSON.parse(saved) as Record<string, unknown>[]) : [];
    } catch {
      return [];
    }
  });
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [nightShift, setNightShift] = useState<boolean>(() => {
    try {
      return localStorage.getItem('rektrs_night_shift') === '1';
    } catch {
      return false;
    }
  });

  const fetchContext = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/session/context');
      if (res.ok) {
        const data = (await res.json()) as SystemContextPayload;
        setActiveCurrency(data.currency);
        setCtx(data);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchContext();
  }, [fetchContext]);

  const { sseStatus, presence } = useRealtimeSync({
    enabled: Boolean(ctx?.user),
    tenantId: ctx?.tenantId,
    surface,
    offlineMode,
    onRemoteSync: () => {
      void fetchContext();
    },
  });

  useEffect(() => {
    if (ctx?.currency) {
      setActiveCurrency(ctx.currency);
    }
  }, [ctx?.currency]);

  useEffect(() => {
    try {
      localStorage.setItem(OFFLINE_OUTBOX_KEY, JSON.stringify(offlineOutbox));
    } catch {
      // ignore storage quota
    }
  }, [offlineOutbox]);

  useEffect(() => {
    try {
      localStorage.setItem('rektrs_night_shift', nightShift ? '1' : '0');
    } catch {
      // ignore
    }
    document.documentElement.classList.toggle('dark', nightShift);
  }, [nightShift]);

  // Real browser connectivity sync with Offline Edge Bridge
  useEffect(() => {
    const onOffline = () => setOfflineMode(true);
    const onOnline = () => {
      setOfflineMode(false);
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  // Toggle LAN Offline Edge Bridge & deterministically replay outbox on reconnect
  const toggleOfflineBridge = async () => {
    if (!offlineMode) {
      setOfflineMode(true);
      return;
    }

    // Reconnect: Replay outbox in causal order
    setOfflineMode(false);
    if (offlineOutbox.length > 0) {
      let syncedCount = 0;
      const allConflicts: string[] = [];
      for (const payload of offlineOutbox) {
        const res = await fetch('/api/v1/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...payload, offlineSyncReplay: true }),
        });
        if (res.ok) {
          syncedCount++;
          const d = await res.json();
          if (Array.isArray(d.syncConflicts) && d.syncConflicts.length > 0) {
            allConflicts.push(...d.syncConflicts);
          }
          setCtx(d.context);
        }
      }
      setOfflineOutbox([]);
      setSyncNotice(
        allConflicts.length > 0
          ? `Edge Sync: ${syncedCount} order(s) replayed with ${allConflicts.length} manager alert(s): ${allConflicts[0]}`
          : `Edge Bridge Reconnected: Replayed ${syncedCount} offline outbox order(s) idempotently.`
      );
      setTimeout(() => setSyncNotice(null), 6000);
    }
  };

  if (loading || !ctx) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center text-slate-600 text-sm font-medium">
        Loading Rektrs Restaurant System...
      </div>
    );
  }

  // Screen 01: Dual-Mode Auth Lock Screen (PIN + Rektrs ID + Firebase Google Sign-In)
  if (!ctx.user) {
    return (
      <AuthLockScreen
        branchName={ctx.branchName}
        onPinLogin={async (pin) => {
          const res = await fetch('/api/v1/auth/pin-login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pin }),
          });
          const data = await res.json();
          if (!res.ok) return { ok: false, message: data.message };
          if (data.sessionToken) setMemorySessionToken(data.sessionToken);
          if (data.context?.tenantId) setActiveTenantHeader(data.context.tenantId);
          setCtx(data.context);
          if (data.user.role === 'KITCHEN') setSurface('KDS');
          else if (data.user.role === 'WAITER') {
            setSurface('WAITER');
          } else {
            setSurface('POS');
            setPosRoute('TILL');
          }
          return { ok: true };
        }}
        onOidcLogin={async (role) => {
          const res = await fetch('/api/v1/auth/oidc-login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ role }),
          });
          if (res.ok) {
            const data = await res.json();
            if (data.sessionToken) setMemorySessionToken(data.sessionToken);
            if (data.context?.tenantId) setActiveTenantHeader(data.context.tenantId);
            setCtx(data.context);
            setSurface('ADMIN');
            setAdminRoute(role === 'PLATFORM_ADMIN' ? 'PLATFORM_ADMIN' : 'PULSE');
          }
        }}
        onFirebaseLogin={async () => {
          try {
            const cred = await signInWithGoogle();
            const idToken = await cred.user.getIdToken();
            const res = await fetch('/api/v1/auth/firebase-login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ idToken, rolePreference: 'OWNER' }),
            });
            const data = await res.json();
            if (!res.ok) return { ok: false, message: data.message || 'Firebase authentication failed.' };
            if (data.sessionToken) setMemorySessionToken(data.sessionToken);
            if (data.context?.tenantId) setActiveTenantHeader(data.context.tenantId);
            setCtx(data.context);
            setSurface('ADMIN');
            setAdminRoute('PULSE');
            return { ok: true };
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Google Sign-In was cancelled or blocked.';
            return { ok: false, message: msg };
          }
        }}
      />
    );
  }

  const isActive = (id: ModuleId) => ctx.modules.some((m) => m.id === id && m.active);
  const kdsActive = isActive('M-01');
  const tablesActive = isActive('M-02');
  const mandiActive = isActive('M-04');
  const deliveryActive = isActive('M-06');
  const pulseActive = isActive('M-08');
  const qrGuestActive = isActive('M-09');
  const aggActive = isActive('M-10') || isActive('P-08');
  const webstoreActive = isActive('M-11');
  const workforceActive = isActive('M-12');
  const menuTvActive = isActive('M-13');
  const feedbackActive = isActive('M-14');
  const praActive = isActive('P-01');
  const fbrActive = isActive('P-02');
  const srbActive = isActive('P-03');
  const zatcaActive = isActive('P-09');
  const fiscalBadgeLabel = zatcaActive
    ? 'ZATCA Phase-2: 15% VAT'
    : fbrActive
    ? 'FBR PRAL POS: Active'
    : srbActive
    ? 'SRB / KPRA: Dual-Tax'
    : praActive
    ? 'PRA e-IMS: Ready (16%/8%)'
    : 'Core Fiscal: Standard';
  const enterpriseActive = ['E-01', 'E-02', 'E-03', 'E-04', 'E-05', 'E-06', 'E-07', 'E-08'].some((e) => isActive(e as ModuleId));

  const heldCount = ctx.orders.filter((o) => o.status === 'HELD' || o.status === 'FIRED').length;
  const activeTicketsCount = ctx.kdsTickets.filter((k) => k.status !== 'BUMPED').length;
  const activeRidersCount = ctx.riders.filter((r) => r.status === 'ON_DELIVERY').length;

  const role = ctx.user.role;
  const canUsePos = role === 'OWNER' || role === 'MANAGER' || role === 'CASHIER' || role === 'PLATFORM_ADMIN';
  const canUseWaiter = tablesActive && (role === 'OWNER' || role === 'MANAGER' || role === 'WAITER' || role === 'PLATFORM_ADMIN');
  const canUseKds = kdsActive && (role === 'OWNER' || role === 'MANAGER' || role === 'KITCHEN' || role === 'PLATFORM_ADMIN');
  const canUseAdmin = role === 'OWNER' || role === 'MANAGER' || role === 'PLATFORM_ADMIN';
  const canUsePlatform = role === 'OWNER' || role === 'PLATFORM_ADMIN';
  const canUseGuest = (qrGuestActive || webstoreActive || menuTvActive || feedbackActive) && role !== 'KITCHEN';

  const activeSurface: TopSurface =
    surface === 'ADMIN' && !canUseAdmin
      ? role === 'KITCHEN'
        ? 'KDS'
        : role === 'WAITER'
          ? 'WAITER'
          : 'POS'
      : surface === 'POS' && !canUsePos
        ? role === 'KITCHEN'
          ? 'KDS'
          : 'WAITER'
        : surface === 'KDS' && !canUseKds
          ? canUsePos
            ? 'POS'
            : 'WAITER'
          : surface === 'WAITER' && !canUseWaiter
            ? canUsePos
              ? 'POS'
              : 'KDS'
            : surface;

  const isDarkSurface = activeSurface === 'KDS' || (activeSurface === 'GUEST' && guestRoute === 'MENU_TV');
  const effectiveDark = isDarkSurface || nightShift;

  return (
    <div
      className={`h-screen flex flex-col overflow-hidden ${
        isDarkSurface
          ? 'bg-[#0B1120] text-white'
          : nightShift
          ? 'night-shift bg-[#0B1120] text-slate-100'
          : 'bg-[#F8FAFC] text-[#0F172A]'
      }`}
    >
      {/* Persistent Top System Bar */}
      <header
        className={`h-14 px-4 border-b flex items-center justify-between gap-4 shrink-0 ${
          effectiveDark ? 'bg-[#111827] border-slate-800' : 'bg-white border-slate-200'
        }`}
      >
        {/* Brand + Role-Scoped Surface Switcher */}
        <div className="flex items-center gap-4 min-w-0">
          <span className={`text-lg font-extrabold tracking-tight whitespace-nowrap shrink-0 ${isDarkSurface ? 'text-white' : 'text-slate-900'}`}>
            Rektrs
          </span>

          <nav className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 overflow-x-auto">
            {canUsePos && (
              <button
                type="button"
                onClick={() => setSurface('POS')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer transition-colors ${
                  activeSurface === 'POS'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : isDarkSurface
                    ? 'text-slate-300 hover:text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                POS Till
              </button>
            )}
            {canUseWaiter && (
              <button
                type="button"
                onClick={() => setSurface('WAITER')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer transition-colors flex items-center gap-1 ${
                  activeSurface === 'WAITER'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : isDarkSurface
                    ? 'text-slate-300 hover:text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5 text-emerald-600" />
                <span>Waiter</span>
              </button>
            )}
            {canUseKds && (
              <button
                type="button"
                onClick={() => setSurface('KDS')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer transition-colors ${
                  activeSurface === 'KDS'
                    ? 'bg-emerald-500 text-slate-950'
                    : isDarkSurface
                    ? 'text-slate-300 hover:text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                KDS ({activeTicketsCount})
              </button>
            )}
            {canUseAdmin && (
              <button
                type="button"
                onClick={() => setSurface('ADMIN')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer transition-colors ${
                  activeSurface === 'ADMIN'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : isDarkSurface
                    ? 'text-slate-300 hover:text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Admin & Operqon
              </button>
            )}
            {canUseGuest && (
              <button
                type="button"
                onClick={() => setSurface('GUEST')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer transition-colors ${
                  activeSurface === 'GUEST'
                    ? isDarkSurface
                      ? 'bg-emerald-500 text-slate-950'
                      : 'bg-white text-slate-900 shadow-sm'
                    : isDarkSurface
                    ? 'text-slate-300 hover:text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Guest & TV
              </button>
            )}
          </nav>
        </div>

        {/* System Utility Controls (Branch, Sync, Fiscal, Theme, Quick Lock) */}
        <div className="flex items-center gap-2 shrink-0">
          <div
            className={`hidden md:flex items-center gap-1.5 h-8 px-2 rounded-md border text-xs ${
              effectiveDark ? 'bg-slate-800 border-slate-700 text-slate-200' : 'bg-slate-50 border-slate-200 text-slate-700'
            }`}
          >
            <Building2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            <select
              aria-label="Active Branch"
              value={ctx.branchName}
              onChange={async (e) => {
                const nextBranch = e.target.value;
                const res = await fetch('/api/v1/system/branch', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ branchName: nextBranch }),
                });
                if (res.ok) {
                  setCtx(await res.json());
                  setSyncNotice(`Switched active outlet to ${nextBranch} — branch price overrides applied.`);
                  setTimeout(() => setSyncNotice(null), 4000);
                }
              }}
              className="bg-transparent text-xs font-semibold focus:outline-none cursor-pointer pr-1"
            >
              <option value="Gulberg III Flagship" className="text-slate-900">Gulberg III Flagship</option>
              <option value="DHA Phase 5 Express" className="text-slate-900">DHA Phase 5 Express</option>
              <option value="Johar Town Franchise" className="text-slate-900">Johar Town Franchise</option>
            </select>
          </div>

          <button
            type="button"
            onClick={() => void toggleOfflineBridge()}
            title={
              offlineMode
                ? 'Click to reconnect Edge Bridge and replay offline orders'
                : `Real-time SSE ${sseStatus} · ${presence.count} terminal(s) online (${Object.entries(presence.bySurface)
                    .map(([s, c]) => `${c} ${s}`)
                    .join(', ') || '1 POS'}) — Click to test offline mode`
            }
            className={`h-8 px-2.5 rounded-md border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              offlineMode
                ? 'bg-amber-100 border-amber-300 text-amber-900'
                : effectiveDark
                ? 'bg-slate-800 border-slate-700 text-emerald-300'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
            }`}
          >
            {offlineMode ? (
              <WifiOff className="w-3.5 h-3.5" />
            ) : (
              <span className="relative flex h-2 w-2">
                {sseStatus === 'CONNECTED' && (
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                )}
                <span
                  className={`relative inline-flex rounded-full h-2 w-2 ${
                    sseStatus === 'CONNECTED' ? 'bg-emerald-500' : 'bg-amber-400'
                  }`}
                />
              </span>
            )}
            <span className="hidden sm:inline font-mono-tabular">
              {offlineMode
                ? `LAN Offline (${offlineOutbox.length})`
                : sseStatus === 'CONNECTED'
                ? `Live · ${presence.count} ${presence.count === 1 ? 'Term' : 'Terms'}`
                : 'Syncing...'}
            </span>
          </button>

          <div
            className={`hidden 2xl:flex items-center gap-2.5 text-xs whitespace-nowrap font-mono-tabular ${
              effectiveDark ? 'text-slate-300' : 'text-slate-600'
            }`}
          >
            <span className="font-semibold">{fiscalBadgeLabel}</span>
            <span className="opacity-35" aria-hidden="true">·</span>
            <span>
              {ctx.shift ? `Shift #${ctx.shift.shiftNumber}` : 'No Shift'} · {ctx.user.name}
            </span>
          </div>

          <PWAInstallButton dark={effectiveDark} />

          <button
            type="button"
            onClick={() => setNightShift((v) => !v)}
            title={nightShift ? 'Switch to Daylight POS Mode' : 'Switch to Night Shift Dark Mode'}
            className={`h-8 w-8 rounded-md border flex items-center justify-center cursor-pointer transition-colors ${
              effectiveDark
                ? 'bg-slate-800 border-slate-700 text-amber-300 hover:bg-slate-700'
                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {nightShift ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={async () => {
              await fetch('/api/v1/auth/lock', { method: 'POST' });
              setMemorySessionToken(null);
              try {
                await logOutFirebase();
              } catch {
                // ignore
              }
              setCtx((prev) => (prev ? { ...prev, user: null } : prev));
            }}
            className={`h-8 px-3 rounded-md border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              effectiveDark
                ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Lock className="w-3.5 h-3.5" />
            <span>Lock</span>
          </button>
        </div>
      </header>

      {syncNotice && (
        <div className="px-4 py-2 bg-emerald-600 text-white text-xs font-semibold text-center">
          {syncNotice}
        </div>
      )}

      {/* Surface 1: POS Till + Left Vertical Icon Rail (72px) */}
      {activeSurface === 'POS' && canUsePos && (
        <div className="flex-1 flex overflow-hidden">
          <aside className="w-[74px] bg-white border-r border-slate-200 flex flex-col items-center py-3 gap-2 shrink-0 overflow-y-auto">
            {[
              { id: 'TILL' as const, label: 'Till', icon: LayoutGrid, show: true },
              { id: 'HELD' as const, label: 'Held', icon: PauseCircle, badge: heldCount, show: true },
              { id: 'TABLES' as const, label: 'Tables', icon: Utensils, show: tablesActive },
              { id: 'DELIVERY' as const, label: 'Riders', icon: Bike, badge: activeRidersCount, show: deliveryActive },
              { id: 'AGGREGATORS' as const, label: 'Apps', icon: Store, show: aggActive },
              { id: 'MANDI' as const, label: 'Mandi', icon: ShoppingBasket, show: mandiActive },
              { id: 'CASH_DRAWER' as const, label: 'Drawer', icon: Wallet, show: true },
              { id: 'CLOSE_Z' as const, label: 'Close-Z', icon: Calculator, show: true },
            ]
              .filter((btn) => btn.show)
              .map((btn) => {
                const Icon = btn.icon;
                const active = posRoute === btn.id;
                return (
                  <button
                    key={btn.id}
                    type="button"
                    onClick={() => setPosRoute(btn.id)}
                    className={`relative w-14 h-14 rounded-xl flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                      active
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                    <span className="text-[10px] font-semibold leading-none">{btn.label}</span>
                    {typeof btn.badge === 'number' && btn.badge > 0 && (
                      <span className="absolute top-1 right-1 min-w-[16px] h-4 px-1 bg-amber-500 text-slate-950 rounded-full text-[10px] font-bold flex items-center justify-center font-mono-tabular">
                        {btn.badge}
                      </span>
                    )}
                  </button>
                );
              })}
          </aside>

          <main className="flex-1 overflow-hidden">
            {posRoute === 'TABLES' && tablesActive ? (
              <FloorAndWaitlistView
                ctx={ctx}
                onRefresh={setCtx}
                onOpenTableInTill={(tableId) => {
                  setPreselectedTableId(tableId);
                  setPreselectSplit(false);
                  setPosRoute('TILL');
                }}
                onSplitTableInTill={(tableId) => {
                  setPreselectedTableId(tableId);
                  setPreselectSplit(true);
                  setPosRoute('TILL');
                }}
              />
            ) : posRoute === 'DELIVERY' && deliveryActive ? (
              <DeliveryAndMandiView mode="DELIVERY" ctx={ctx} onRefresh={setCtx} />
            ) : posRoute === 'MANDI' && mandiActive ? (
              <DeliveryAndMandiView mode="INVENTORY" ctx={ctx} onRefresh={setCtx} />
            ) : posRoute === 'AGGREGATORS' && aggActive ? (
              <AdminOperqonAndEnterprise mode="AGGREGATORS" ctx={ctx} onRefresh={setCtx} />
            ) : (
              <TillWorkspace
                ctx={ctx}
                offlineMode={offlineMode}
                onRefresh={setCtx}
                onQueueOfflineOrder={(payload) => setOfflineOutbox((prev) => [...prev, payload])}
                preselectedTableId={preselectedTableId}
                preselectSplit={preselectSplit}
                onClearPreselectedTable={() => {
                  setPreselectedTableId(null);
                  setPreselectSplit(false);
                }}
                activeSubPanel={
                  posRoute === 'HELD' || posRoute === 'CASH_DRAWER' || posRoute === 'CLOSE_Z'
                    ? posRoute
                    : 'TILL'
                }
                setActiveSubPanel={(sub) => setPosRoute(sub)}
              />
            )}
          </main>
        </div>
      )}

      {/* Surface 1B: Dedicated Waiter Handheld App (Mobile Thumb-Zone + Course Hold & Fire) */}
      {activeSurface === 'WAITER' && canUseWaiter && (
        <main className="flex-1 overflow-hidden">
          <WaiterHandheldWorkspace
            ctx={ctx}
            onContextUpdate={setCtx}
            canOpenTill={canUsePos}
            onHandoffToTill={(tableId, openSplit) => {
              setPreselectedTableId(tableId);
              setPreselectSplit(Boolean(openSplit));
              setPosRoute('TILL');
              setSurface('POS');
            }}
          />
        </main>
      )}

      {/* Surface 2: KDS Kitchen (M-01 High-Contrast Dark Mode) */}
      {activeSurface === 'KDS' && canUseKds && (
        <main className="flex-1 overflow-hidden">
          <KdsWorkspace ctx={ctx} onRefresh={setCtx} />
        </main>
      )}

      {/* Surface 3: Admin Portal & Operqon App Store */}
      {activeSurface === 'ADMIN' && canUseAdmin && (
        <div className="flex-1 flex overflow-hidden">
          <aside className="w-60 bg-white border-r border-slate-200 p-4 overflow-y-auto shrink-0 hidden md:block">
            <div className="space-y-5">
              <div>
                <p className="px-2.5 text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                  Live Command
                </p>
                <div className="space-y-0.5">
                  <SidebarBtn
                    active={adminRoute === 'PULSE'}
                    onClick={() => setAdminRoute('PULSE')}
                    icon={Activity}
                    label={pulseActive ? 'Dashboard & Pulse' : 'Sales Dashboard'}
                  />
                  <SidebarBtn active={adminRoute === 'ACCOUNTING'} onClick={() => setAdminRoute('ACCOUNTING')} icon={BookOpen} label="Journals & Z-Reports" />
                </div>
              </div>

              <div>
                <p className="px-2.5 text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                  Operations & Channels
                </p>
                <div className="space-y-0.5">
                  <SidebarBtn active={adminRoute === 'MENU_STUDIO'} onClick={() => setAdminRoute('MENU_STUDIO')} icon={Utensils} label="Menu & Pricing" />
                  <SidebarBtn active={adminRoute === 'MENU_ENGINEERING'} onClick={() => setAdminRoute('MENU_ENGINEERING')} icon={TrendingUp} label="Menu Engineering AI" />
                  {mandiActive && (
                    <SidebarBtn active={adminRoute === 'INVENTORY'} onClick={() => setAdminRoute('INVENTORY')} icon={ShoppingBasket} label="Stock, Mandi & Waste" />
                  )}
                  {deliveryActive && (
                    <SidebarBtn active={adminRoute === 'DELIVERY'} onClick={() => setAdminRoute('DELIVERY')} icon={Bike} label="Delivery & Riders" />
                  )}
                  <SidebarBtn active={adminRoute === 'CUSTOMERS'} onClick={() => setAdminRoute('CUSTOMERS')} icon={Briefcase} label="Udhaar & Corporate" />
                  {aggActive && (
                    <SidebarBtn active={adminRoute === 'AGGREGATORS'} onClick={() => setAdminRoute('AGGREGATORS')} icon={Store} label="Aggregator Hub" />
                  )}
                </div>
              </div>

              <div>
                <p className="px-2.5 text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                  Team & Enterprise
                </p>
                <div className="space-y-0.5">
                  <SidebarBtn active={adminRoute === 'TEAM_PINS'} onClick={() => setAdminRoute('TEAM_PINS')} icon={CreditCard} label="Staff, Roles & PINs" />
                  {workforceActive && (
                    <SidebarBtn active={adminRoute === 'WORKFORCE'} onClick={() => setAdminRoute('WORKFORCE')} icon={Users} label="Roster & Peshgi" />
                  )}
                  {enterpriseActive && (
                    <SidebarBtn active={adminRoute === 'ENTERPRISE'} onClick={() => setAdminRoute('ENTERPRISE')} icon={Crown} label="Enterprise Suite" />
                  )}
                </div>
              </div>

              <div>
                <p className="px-2.5 text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                  Operqon &amp; Platform
                </p>
                <div className="space-y-0.5">
                  <SidebarBtn active={adminRoute === 'HARDWARE_HUB'} onClick={() => setAdminRoute('HARDWARE_HUB')} icon={Cpu} label="Hardware & Peripherals" />
                  <SidebarBtn active={adminRoute === 'OPERQON'} onClick={() => setAdminRoute('OPERQON')} icon={Layers} label="Modules & Plugins" />
                  <SidebarBtn active={adminRoute === 'SENDQON_OUTBOX'} onClick={() => setAdminRoute('SENDQON_OUTBOX')} icon={MessageSquare} label="Sendqon WA Outbox" />
                  {canUsePlatform && (
                    <SidebarBtn active={adminRoute === 'PLATFORM_ADMIN'} onClick={() => setAdminRoute('PLATFORM_ADMIN')} icon={Building2} label="Platform Tenants" />
                  )}
                </div>
              </div>
            </div>
          </aside>

          {/* Mobile Admin Strip */}
          <div className="flex-1 flex flex-col overflow-hidden">
            <div className="md:hidden px-3 py-2 bg-white border-b border-slate-200 flex gap-2 overflow-x-auto">
              {[
                { id: 'PULSE' as const, label: pulseActive ? 'Dashboard & Pulse' : 'Dashboard', show: true },
                { id: 'OPERQON' as const, label: 'Operqon Store', show: true },
                { id: 'HARDWARE_HUB' as const, label: 'Hardware Hub', show: true },
                { id: 'ACCOUNTING' as const, label: 'COA & Tax PDF', show: true },
                { id: 'MENU_STUDIO' as const, label: 'Menu Studio', show: true },
                { id: 'MENU_ENGINEERING' as const, label: 'Menu Engineering', show: true },
                { id: 'INVENTORY' as const, label: 'Mandi Stock', show: mandiActive },
                { id: 'DELIVERY' as const, label: 'Riders', show: deliveryActive },
                { id: 'CUSTOMERS' as const, label: 'Khata', show: true },
                { id: 'AGGREGATORS' as const, label: 'Aggregators', show: aggActive },
                { id: 'TEAM_PINS' as const, label: 'Staff & PINs', show: true },
                { id: 'WORKFORCE' as const, label: 'Payroll', show: workforceActive },
                { id: 'ENTERPRISE' as const, label: 'Enterprise AI', show: enterpriseActive },
                { id: 'SENDQON_OUTBOX' as const, label: 'Sendqon WA', show: true },
                { id: 'PLATFORM_ADMIN' as const, label: 'Platform Tenants', show: canUsePlatform },
              ]
                .filter((x) => x.show)
                .map((x) => (
                  <button
                    key={x.id}
                    type="button"
                    onClick={() => setAdminRoute(x.id)}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap ${
                      adminRoute === x.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {x.label}
                  </button>
                ))}
            </div>

            <main className="flex-1 overflow-hidden">
              {adminRoute === 'MENU_ENGINEERING' ? (
                <MenuEngineeringView ctx={ctx} onRefresh={setCtx} />
              ) : adminRoute === 'HARDWARE_HUB' ? (
                <HardwareHubView ctx={ctx} onRefresh={setCtx} />
              ) : adminRoute === 'INVENTORY' && mandiActive ? (
                <DeliveryAndMandiView mode="INVENTORY" ctx={ctx} onRefresh={setCtx} />
              ) : adminRoute === 'DELIVERY' && deliveryActive ? (
                <DeliveryAndMandiView mode="DELIVERY" ctx={ctx} onRefresh={setCtx} />
              ) : adminRoute === 'CUSTOMERS' ? (
                <DeliveryAndMandiView mode="CUSTOMERS" ctx={ctx} onRefresh={setCtx} />
              ) : (
                <AdminOperqonAndEnterprise
                  mode={
                    adminRoute === 'PULSE' ||
                    adminRoute === 'ACCOUNTING' ||
                    adminRoute === 'MENU_STUDIO' ||
                    adminRoute === 'OPERQON' ||
                    adminRoute === 'AGGREGATORS' ||
                    adminRoute === 'WORKFORCE' ||
                    adminRoute === 'TEAM_PINS' ||
                    adminRoute === 'ENTERPRISE' ||
                    adminRoute === 'SENDQON_OUTBOX' ||
                    (adminRoute === 'PLATFORM_ADMIN' && canUsePlatform)
                      ? adminRoute
                      : 'OPERQON'
                  }
                  ctx={ctx}
                  onRefresh={setCtx}
                />
              )}
            </main>
          </div>
        </div>
      )}

      {/* Surface 4: Guest & Digital Display Surfaces */}
      {activeSurface === 'GUEST' && canUseGuest && (
        <div className="flex-1 flex flex-col overflow-hidden">
          <div className={`px-5 py-2.5 border-b flex items-center gap-2 overflow-x-auto ${isDarkSurface ? 'bg-[#111827] border-slate-800' : 'bg-white border-slate-200'}`}>
            {qrGuestActive && (
              <button
                type="button"
                onClick={() => setGuestRoute('QR_GUEST')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  guestRoute === 'QR_GUEST' ? 'bg-emerald-600 text-white' : isDarkSurface ? 'text-slate-300 bg-slate-800' : 'text-slate-700 bg-slate-100'
                }`}
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>QR Table Order (M-09)</span>
              </button>
            )}
            {webstoreActive && (
              <button
                type="button"
                onClick={() => setGuestRoute('WEBSTORE')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  guestRoute === 'WEBSTORE' ? 'bg-emerald-600 text-white' : isDarkSurface ? 'text-slate-300 bg-slate-800' : 'text-slate-700 bg-slate-100'
                }`}
              >
                <Globe className="w-3.5 h-3.5" />
                <span>Direct Webstore (M-11)</span>
              </button>
            )}
            {menuTvActive && (
              <button
                type="button"
                onClick={() => setGuestRoute('MENU_TV')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  guestRoute === 'MENU_TV' ? 'bg-emerald-500 text-slate-950' : isDarkSurface ? 'text-slate-300 bg-slate-800' : 'text-slate-700 bg-slate-100'
                }`}
              >
                <Tv className="w-3.5 h-3.5" />
                <span>Digital Menu TV (M-13)</span>
              </button>
            )}
            {feedbackActive && (
              <button
                type="button"
                onClick={() => setGuestRoute('FEEDBACK')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  guestRoute === 'FEEDBACK' ? 'bg-emerald-600 text-white' : isDarkSurface ? 'text-slate-300 bg-slate-800' : 'text-slate-700 bg-slate-100'
                }`}
              >
                <MessageSquareHeart className="w-3.5 h-3.5" />
                <span>Review Interceptor (M-14)</span>
              </button>
            )}
          </div>

          <main className="flex-1 overflow-hidden">
            <GuestAndDisplayViews mode={guestRoute} ctx={ctx} onRefresh={setCtx} />
          </main>
        </div>
      )}
    </div>
  );
}

interface SidebarBtnProps {
  active: boolean;
  onClick: () => void;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
}

const SidebarBtn: React.FC<SidebarBtnProps> = ({ active, onClick, icon: Icon, label }) => (
  <button
    type="button"
    onClick={onClick}
    className={`w-full px-3 py-2 rounded-lg text-left text-xs font-semibold flex items-center gap-2.5 cursor-pointer transition-colors ${
      active
        ? 'bg-emerald-50 text-emerald-800'
        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
    }`}
  >
    <Icon className="w-4 h-4 shrink-0" />
    <span className="truncate">{label}</span>
  </button>
);
