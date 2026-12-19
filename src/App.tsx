import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bike,
  BookOpen,
  Briefcase,
  Building2,
  Calculator,
  ChefHat,
  Cpu,
  CreditCard,
  Crown,
  FlaskConical,
  Globe,
  Layers,
  LayoutGrid,
  Lock,
  Monitor,
  MessageSquare,
  MessageSquareHeart,
  Maximize,
  Minimize,
  Moon,
  PauseCircle,
  PlusCircle,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  ShoppingBasket,
  Smartphone,
  Store,
  Sun,
  TrendingUp,
  Tv,
  Users,
  Utensils,
  Wallet,
  Webhook,
  CalendarDays,
  Gift,
  Landmark,
  ShieldCheck,
  ArrowLeftRight,
  Network,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { setActiveCurrency } from './utils/money.ts';
import type { ModuleId, SystemContextPayload } from './types/rektrs.ts';
import { safeLazy } from './lib/safe-lazy.ts';
import { clearOfflineContext, loadOfflineContext, saveOfflineContext } from './lib/offline-context.ts';
import { screenMode } from './lib/screen-mode.ts';
import { clockSkew } from './lib/offline-money.ts';
import { AuthLockScreen } from './components/AuthLockScreen.tsx';
import { RealtimeNotificationBell } from './components/RealtimeNotificationBell.tsx';
import { PrintStationRunner } from './components/PrintStationRunner.tsx';
import { PosPrinterPairPanel } from './components/PosPrinterPairPanel.tsx';
import { TillWorkspace } from './components/TillWorkspace.tsx';
import { KdsWorkspace } from './components/KdsWorkspace.tsx';
import { FloorAndWaitlistView } from './components/FloorAndWaitlistView.tsx';
import { DeliveryAndMandiView } from './components/DeliveryAndMandiView.tsx';
import { GuestAndDisplayViews } from './components/GuestAndDisplayViews.tsx';
import { AdminOperqonAndEnterprise } from './components/AdminOperqonAndEnterprise.tsx';
import { WaiterHandheldWorkspace } from './components/WaiterHandheldWorkspace.tsx';
const PriceBookPromoHub = safeLazy(() => import('./components/PriceBookPromoHub.tsx').then((m) => ({ default: m.PriceBookPromoHub })));
const MenuEngineeringView = safeLazy(() => import('./components/MenuEngineeringView.tsx').then((m) => ({ default: m.MenuEngineeringView })));
const HardwareHubView = safeLazy(() => import('./components/HardwareHubView.tsx').then((m) => ({ default: m.HardwareHubView })));
import { CustomerPoleDisplayView } from './components/CustomerPoleDisplayView.tsx';
import { AuditLogView } from './components/AuditLogView.tsx';
import { SelfServiceKioskView } from './components/SelfServiceKioskView.tsx';
const ConsolidatedPnlView = safeLazy(() => import('./components/ConsolidatedPnlView.tsx').then((m) => ({ default: m.ConsolidatedPnlView })));
const OpenApisHubView = safeLazy(() => import('./components/OpenApisHubView.tsx').then((m) => ({ default: m.OpenApisHubView })));
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { BranchOnboardingWizard } from './components/BranchOnboardingWizard.tsx';
const IntegrationsHubView = safeLazy(() => import('./components/IntegrationsHubView.tsx').then((m) => ({ default: m.IntegrationsHubView })));
const SendqonAutomationConsole = safeLazy(() => import('./components/SendqonAutomationConsole.tsx').then((m) => ({ default: m.SendqonAutomationConsole })));
const RecipeCostingCalculator = safeLazy(() => import('./components/RecipeCostingCalculator.tsx').then((m) => ({ default: m.RecipeCostingCalculator })));
const EnterpriseSuiteHubView = safeLazy(() => import('./components/EnterpriseSuiteHubView.tsx').then((m) => ({ default: m.EnterpriseSuiteHubView })));
const WarehouseErpConsole = safeLazy(() => import('./components/WarehouseErpConsole.tsx').then((m) => ({ default: m.WarehouseErpConsole })));
const AiBusinessIntelligenceHub = safeLazy(() => import('./components/AiBusinessIntelligenceHub.tsx').then((m) => ({ default: m.AiBusinessIntelligenceHub })));
const UniversalReportCentre = safeLazy(() => import('./components/UniversalReportCentre.tsx').then((m) => ({ default: m.UniversalReportCentre })));
import { useRealtimeSync } from './lib/useRealtimeSync.ts';
import { installAutoOfflineLanSync } from './utils/offlineQueue.ts';
import { hardwareHub, useHardwareHub } from './lib/hardware-hub.ts';
import { setA4PrintSettings } from './utils/printDocument.ts';
import {
  logOutFirebase,
  setActiveTenantHeader,
  setMemorySessionToken,
  signInWithGoogle,
} from './lib/firebase.ts';

type TopSurface = 'POS' | 'WAITER' | 'KDS' | 'ADMIN' | 'GUEST';
type PosRoute = 'TILL' | 'HELD' | 'TABLES' | 'DELIVERY' | 'AGGREGATORS' | 'MANDI' | 'CASH_DRAWER' | 'CLOSE_Z';
type AdminRoute =
  | 'PULSE'
  | 'AI_BI'
  | 'CONSOLIDATED_PNL'
  | 'ACCOUNTING'
  | 'REPORT_CENTRE'
  | 'MENU_STUDIO'
  | 'RECIPE_BOM'
  | 'WAREHOUSE_ERP'
  | 'DATA_IMPORT'
  | 'MENU_ENGINEERING'
  | 'INVENTORY'
  | 'BUYER_CENTRE'
  | 'CONTACTS'
  | 'PRINT_STATION'
  | 'DELIVERY'
  | 'CUSTOMERS'
  | 'AGGREGATORS'
  | 'WORKFORCE'
  | 'TEAM_PINS'
  | 'BUSINESS_PROFILE'
  | 'EXPORT_CENTER'
  | 'ENTERPRISE'
  | 'FRANCHISE_BRANCHES'
  | 'FINANCE_TREASURY'
  | 'EVENTS_CATERING'
  | 'BRAND_LOYALTY_GUEST'
  | 'SAFETY_COMPLIANCE'
  | 'IMPORT_EXPORT_LAN'
  | 'BRANCH_FLOOR_OPS'
  | 'HR_TEAM'
  | 'MENU_INTELLIGENCE'
  | 'INTEGRATIONS'
  | 'AUTOMATIONS'
  | 'HARDWARE_HUB'
  | 'OPEN_APIS'
  | 'OPERQON'
  | 'SENDQON_OUTBOX'
  | 'PLATFORM_ADMIN';
type GuestRoute = 'QR_GUEST' | 'WEBSTORE' | 'MENU_TV' | 'KIOSK' | 'FEEDBACK';

export interface LivePosEmbedProps {
  embeddedTenantSlug?: string;
  embeddedTenantName?: string;
  embeddedPlanName?: string;
  initialSurface?: TopSurface;
  initialPosRoute?: PosRoute;
  isMasterAdmin?: boolean;
  onNavigateHub?: () => void;
  onNavigateDashboard?: () => void;
  onNavigateAdmin?: () => void;
  onSessionLocked?: () => void;
}

const OFFLINE_OUTBOX_KEY = 'rektrs_edge_outbox_v31';

export default function App(props: LivePosEmbedProps = {}) {
  const {
    embeddedTenantSlug,
    embeddedTenantName,
    embeddedPlanName,
    initialSurface,
    initialPosRoute,
    isMasterAdmin,
    onNavigateHub,
    onNavigateDashboard,
    onNavigateAdmin,
    onSessionLocked,
  } = props;
  const isEmbedded = Boolean(embeddedTenantSlug);

  const isStandalonePoleDisplay =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('view') === 'pole-display';
  const [ctx, setCtx] = useState<SystemContextPayload | null>(null);
  const safeSetCtx = useCallback((next: SystemContextPayload | { context?: SystemContextPayload } | null) => {
    if (!next) {
      setCtx(null);
      return;
    }
    const unwrapped =
      typeof next === 'object' && 'context' in next && next.context
        ? (next.context as SystemContextPayload)
        : (next as SystemContextPayload);
    if (unwrapped && typeof unwrapped === 'object' && Array.isArray(unwrapped.catalog)) {
      setCtx(unwrapped);
    }
  }, []);
  const [loading, setLoading] = useState(true);
  const [surface, setSurface] = useState<TopSurface>(initialSurface || 'POS');

  // POS Rail navigation
  const [posRoute, setPosRoute] = useState<PosRoute>(initialPosRoute || 'TILL');
  // Cashier printer pairing from the POS side menu (owner 2026-12-19):
  // re-pair/reconnect without going into Admin.
  const [printerPanelOpen, setPrinterPanelOpen] = useState(false);
  const [preselectedTableId, setPreselectedTableId] = useState<string | null>(null);
  const [preselectSplit, setPreselectSplit] = useState(false);

  // Admin & Guest navigation
  const [adminRoute, setAdminRoute] = useState<AdminRoute>('PULSE');
  const [guestRoute, setGuestRoute] = useState<GuestRoute>('QR_GUEST');

  // Offline Edge Bridge Outbox Simulation
  const [offlineMode, setOfflineMode] = useState(false);
  const offlineModeRef = useRef(offlineMode);
  offlineModeRef.current = offlineMode;
  const replayRef = useRef<() => Promise<void>>(async () => {});
  const hardwareState = useHardwareHub();
  // KDS on/off persists on the server (Business Settings / Hardware).
  // Sync it into this terminal on load/refresh so KDS never reappears
  // after the owner turned it off.
  useEffect(() => {
    const serverKds = ctx?.enterpriseProfile?.kdsDisplayEnabled;
    if (typeof serverKds === 'boolean' && hardwareHub.getState().kdsDisplayEnabled !== serverKds) {
      hardwareHub.setKdsDisplayEnabled(serverKds);
    }
  }, [ctx?.enterpriseProfile?.kdsDisplayEnabled]);
  useEffect(() => {
    if (!ctx) return;
    setA4PrintSettings({
      design: ctx.enterpriseProfile?.a4TemplateDesign || ctx.businessProfile?.a4TemplateDesign || 'MODERN',
      headerText: ctx.enterpriseProfile?.a4HeaderText ?? ctx.businessProfile?.a4HeaderText ?? '',
      footerText: ctx.enterpriseProfile?.a4FooterText ?? ctx.businessProfile?.a4FooterText ?? '',
      showLogo: ctx.enterpriseProfile?.a4ShowLogo ?? ctx.businessProfile?.a4ShowLogo ?? true,
      showBusinessName: ctx.enterpriseProfile?.a4ShowBusinessName ?? ctx.businessProfile?.a4ShowBusinessName ?? true,
      showAddressPhone: ctx.enterpriseProfile?.a4ShowAddressPhone ?? ctx.businessProfile?.a4ShowAddressPhone ?? true,
      showNtnStrn: ctx.enterpriseProfile?.a4ShowNtnStrn ?? ctx.businessProfile?.a4ShowNtnStrn ?? false,
      orientation: ctx.enterpriseProfile?.a4Orientation || ctx.businessProfile?.a4Orientation || 'PORTRAIT',
      marginMm: ctx.enterpriseProfile?.a4MarginMm ?? ctx.businessProfile?.a4MarginMm ?? 12,
      accentColor: ctx.enterpriseProfile?.a4AccentColor || ctx.businessProfile?.a4AccentColor || '#047857',
      businessName: ctx.businessProfile?.businessName || ctx.enterpriseProfile?.brandName || ctx.branchName,
      logoUrl: ctx.businessProfile?.logoDataUrl || ctx.enterpriseProfile?.logoUrl || '',
      address: ctx.businessProfile?.address || ctx.enterpriseProfile?.branchAddress || '',
      phone: ctx.businessProfile?.phone || ctx.enterpriseProfile?.phone || '',
      ntn: ctx.businessProfile?.ntn || ctx.enterpriseProfile?.ntnNumber || '',
      strn: ctx.businessProfile?.strn || ctx.enterpriseProfile?.strnNumber || '',
    });
    hardwareHub.setPrintRoutingConfig(
      ctx.enterpriseProfile?.printers,
      ctx.enterpriseProfile?.printRouting,
      ctx.enterpriseProfile?.kitchens
    );
    hardwareHub.setReceiptBranding({
      businessName: ctx.businessProfile?.businessName || ctx.enterpriseProfile?.brandName || ctx.branchName,
      header: ctx.businessProfile?.receiptHeader || ctx.enterpriseProfile?.receiptHeader || '',
      footer: ctx.businessProfile?.receiptFooter || ctx.enterpriseProfile?.receiptFooter || '',
      logoUrl: ctx.businessProfile?.logoDataUrl || ctx.enterpriseProfile?.logoUrl || '',
      template: ctx.businessProfile?.receiptTemplateDesign || 'CENTERED',
      phone: ctx.businessProfile?.phone || '',
      address: ctx.businessProfile?.address || '',
      ntn: ctx.businessProfile?.ntn || '',
      strn: ctx.businessProfile?.strn || '',
      posId: ctx.businessProfile?.posRegistrationId || '',
      printFields: ctx.businessProfile?.printFields || {},
      customHeaderFields: ctx.businessProfile?.customHeaderFields || [],
      customFooterFields: ctx.businessProfile?.customFooterFields || [],
      printDesigner: ctx.businessProfile?.printDesigner || '',
      googleReviewUrl: ctx.businessProfile?.googleReviewUrl || '',
      menuUrl: ctx.businessProfile?.menuUrl || '',
      wifiQrText: ctx.businessProfile?.wifiQrText || '',
      paymentQrText: ctx.businessProfile?.paymentQrText || '',
    });
  }, [ctx?.businessProfile, ctx?.enterpriseProfile, ctx?.branchName]);
  const [offlineOutbox, setOfflineOutbox] = useState<Record<string, unknown>[]>(() => {
    // Load BOTH the legacy unscoped key and every scoped
    // (tenant::user) key: saves went to the scoped key while loads
    // read only the unscoped one, so queued offline bills vanished
    // from the UI after a refresh (owner report 2026-12-18).
    try {
      const merged: Record<string, unknown>[] = [];
      const seen = new Set<string>();
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key || !key.startsWith(OFFLINE_OUTBOX_KEY)) continue;
        const parsed = JSON.parse(localStorage.getItem(key) || '[]') as Record<string, unknown>[];
        if (!Array.isArray(parsed)) continue;
        for (const entry of parsed) {
          const idk = String((entry as { idempotencyKey?: string }).idempotencyKey || '');
          if (idk && seen.has(idk)) continue;
          if (idk) seen.add(idk);
          merged.push(entry);
        }
      }
      return merged;
    } catch {
      return [];
    }
  });
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [clockSkewWarning, setClockSkewWarning] = useState<string | null>(null);
  const [onboardingOpen, setOnboardingOpen] = useState(false);

  // Feature-module switches drive sidebar visibility: a department whose
  // features are all switched off disappears from the menu entirely.
  const [enabledFeatureIds, setEnabledFeatureIds] = useState<string[] | null>(null);
  // P03 status age tick — hooks before every early return (React #310).
  const [, setStatusTick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setStatusTick((v) => v + 1), 5000);
    return () => window.clearInterval(t);
  }, []);
  // Fullscreen hooks MUST stay before every early return (React #310).
  const [isFullscreen, setIsFullscreen] = useState(false);
  useEffect(() => { const f=()=>setIsFullscreen(Boolean(document.fullscreenElement)); document.addEventListener('fullscreenchange',f); return ()=>document.removeEventListener('fullscreenchange',f); },[]);
  // Hooks must run before every early return below (loading / lock
  // screen): declaring them after those returns changed the hook count
  // when the session loaded and crashed the terminal (React #310).
  useEffect(() => {
    let alive = true;
    fetch('/api/v1/feature-modules/overview', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (alive && json?.ok && Array.isArray(json.enabledFeatureIds)) {
          setEnabledFeatureIds(json.enabledFeatureIds);
        }
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [ctx?.user?.id]);
  // Edge Bridge heartbeat: this terminal registers as the branch edge host
  // so Fleet Health Online/Offline reflects a real, recent pulse.
  useEffect(() => {
    if (!ctx?.user) return;
    const beat = () => {
      fetch('/api/v1/edge/heartbeat', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: `${ctx.branchName || 'Main Branch'} Terminal`, terminalId: (() => { try { let id = localStorage.getItem('zillbill_terminal_id'); if (!id) { id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36); localStorage.setItem('zillbill_terminal_id', id); } return id; } catch { return undefined; } })() }),
      }).catch(() => {});
    };
    beat();
    const timer = window.setInterval(beat, 60_000);
    return () => window.clearInterval(timer);
  }, [ctx?.user?.id]);
  const [sandboxBusy, setSandboxBusy] = useState(false);
  const [replayingOutbox, setReplayingOutbox] = useState(false);
  const [nightShift, setNightShift] = useState<boolean>(() => {
    try {
      return localStorage.getItem('rektrs_night_shift') === '1';
    } catch {
      return false;
    }
  });

  const contextEtagRef = useRef<string | null>(null);
  const contextInFlightRef = useRef(false);
  const fetchContext = useCallback(async () => {
    if (contextInFlightRef.current) return;
    contextInFlightRef.current = true;
    try {
      const res = await fetch('/api/v1/session/context', { cache: 'no-store', credentials: 'include', signal: AbortSignal.timeout(20000), headers: contextEtagRef.current ? { 'If-None-Match': contextEtagRef.current } : undefined });
      if (res.status === 304) { setOfflineMode(false); return; }
      if (!res.ok) throw new Error(`context HTTP ${res.status}`);
      contextEtagRef.current = res.headers.get('etag');
      const data = (await res.json()) as SystemContextPayload;
      setActiveCurrency(data.currency);
      setCtx(data);
      // A successful context poll IS proof the server is reachable
      // (owner 2026-12-18 21:51: orders #1052-#1054 FIRED and KOTs
      // acked PRINTED while the badge still said LAN Offline).
      // Never keep showing LAN Offline while context loads fine.
      if (offlineModeRef.current) {
        setOfflineMode(false);
        void replayRef.current();
      }
      // Offline same-address refresh: keep the trimmed signed-in
      // context (menu/tables/Edge Hub) on this device; a locked or
      // logged-out answer clears it so cache never resurrects a session.
      if (data.user) saveOfflineContext(data);
      else clearOfflineContext();
    } catch {
      // Internet down, router LAN up: the shell came from the service
      // worker on this same address; restore the last signed-in
      // context so waiter/Till keep working and orders go to the
      // Cashier PC Edge Hub instead of a forever-Loading screen.
      const cached = loadOfflineContext();
      if (cached) {
        setActiveCurrency(cached.currency);
        setCtx((prev) => prev ?? cached);
        setOfflineMode(true);
        setSyncNotice('Offline — cached menu/session restored on this address. Orders Cashier PC (Edge Hub) ko jayenge, internet aane par sync ho jayenge.');
        window.setTimeout(() => setSyncNotice(null), 8000);
      }
    } finally {
      contextInFlightRef.current = false;
      setLoading(false);
    }
  }, []);

  // Visibility safety net: a waiter/mobile order must appear on the POS
  // Held/Open list even if the SSE pulse was missed (order #1019 was FIRED
  // server-side but the POS screen never refreshed). Poll + refocus refetch.
  useEffect(() => {
    if (!ctx?.user) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void fetchContext();
    }, 10_000);
    const onWake = () => {
      if (document.visibilityState === 'visible') void fetchContext();
    };
    window.addEventListener('focus', onWake);
    document.addEventListener('visibilitychange', onWake);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onWake);
      document.removeEventListener('visibilitychange', onWake);
    };
  }, [ctx?.user?.id, fetchContext]);

  useEffect(() => {
    if (initialSurface) setSurface(initialSurface);
  }, [initialSurface]);
  // Hard refresh must stay on the surface in use (Till stays Till, never
  // Admin ERP): remember it and keep the tenant URL in sync with it.
  useEffect(() => {
    try {
      const slug = embeddedTenantSlug || window.location.hostname.split('.')[0];
      localStorage.setItem(`zb_last_surface_${slug}`, surface);
      const pathFor: Record<string, string> = { POS: '/pos', ADMIN: '/owner', WAITER: '/waiter', KDS: '/kitchen' };
      const target = pathFor[surface];
      if (target && ['/', '/pos', '/owner', '/waiter', '/kitchen', '/pay'].includes(window.location.pathname)) {
        if (window.location.pathname !== target) window.history.replaceState(null, '', target);
      }
    } catch { /* storage unavailable */ }
  }, [surface, embeddedTenantSlug]);

  useEffect(() => {
    if (initialPosRoute) setPosRoute(initialPosRoute);
  }, [initialPosRoute]);

  useEffect(() => {
    if (embeddedTenantSlug) {
      setActiveTenantHeader(embeddedTenantSlug);
    }
    void fetchContext();
  }, [embeddedTenantSlug, fetchContext]);

  useEffect(() => {
    return installAutoOfflineLanSync(({ flushed }) => {
      setSyncNotice(`Auto-synced ${flushed} offline LAN transaction(s) after reconnect.`);
      window.setTimeout(() => setSyncNotice(null), 4500);
    });
  }, []);

    const { sseStatus, presence } = useRealtimeSync({
    enabled: Boolean(ctx?.user),
    tenantId: ctx?.tenantId,
    surface,
    offlineMode,
    onKdsDelta: (delta) => {
      setCtx((prev) => {
        if (!prev) return prev;
        const nextTickets = prev.kdsTickets.map((t) => {
          if (t.id !== delta.ticketId) return t;
          if (delta.action === 'DIFF_ACK') {
            return {
              ...t,
              items: t.items.map((it) =>
                it.modifiedDiff ? { ...it, modifiedDiff: { ...it.modifiedDiff, acknowledged: true } } : it
              ),
            };
          }
          return {
            ...t,
            status: delta.status || (delta.action === 'BUMP' ? 'BUMPED' : 'ACTIVE'),
            bagChecklistVerified:
              typeof delta.bagChecklistVerified === 'boolean'
                ? delta.bagChecklistVerified
                : t.bagChecklistVerified,
          };
        });
        const nextTables =
          delta.tableId && delta.tableStatus
            ? prev.tables.map((tbl) =>
                tbl.id === delta.tableId ? { ...tbl, status: delta.tableStatus! } : tbl
              )
            : prev.tables;
        return {
          ...prev,
          kdsTickets: nextTickets,
          tables: nextTables,
        };
      });

      if (delta.action === 'BUMP' && delta.orderNumber) {
        const dest = delta.tableName ? ` (${delta.tableName} ready at Expo)` : ' (Ready for pickup)';
        setSyncNotice(`Kitchen bumped ${delta.orderNumber}${dest}.`);
        setTimeout(() => setSyncNotice(null), 4500);
      } else if (delta.action === 'RECALL' && delta.orderNumber) {
        setSyncNotice(`Kitchen recalled ${delta.orderNumber} back to active stations.`);
        setTimeout(() => setSyncNotice(null), 4500);
      } else if (delta.action === 'FIRE' && delta.orderNumber) {
        setSyncNotice(`Kitchen fired ${delta.orderNumber} to active stations.`);
        setTimeout(() => setSyncNotice(null), 4000);
      }
    },
    onRemoteSync: () => {
      void fetchContext();
    },
  });

  useEffect(() => {
    if (ctx?.currency) {
      setActiveCurrency(ctx.currency);
    }
  }, [ctx?.currency]);

  const scopedOutboxKey = ctx?.tenantId && ctx?.user?.id
    ? `${OFFLINE_OUTBOX_KEY}::${ctx.tenantId}::${ctx.user.id}`
    : OFFLINE_OUTBOX_KEY;

  useEffect(() => {
    try {
      localStorage.setItem(scopedOutboxKey, JSON.stringify(offlineOutbox));
    } catch {
      // OFF-003: Never silently swallow offline queue persistence errors
      setSyncNotice('Storage warning: browser offline queue could not be persisted. Reconnect before closing this terminal.');
    }
  }, [offlineOutbox, scopedOutboxKey]);

  useEffect(() => {
    try {
      localStorage.setItem('rektrs_night_shift', nightShift ? '1' : '0');
    } catch {
      // ignore
    }
    document.documentElement.classList.toggle('dark', nightShift);
  }, [nightShift]);

  // Real connectivity sync: browser offline event is NOT enough — when the
  // internet drops but the router LAN stays up, the browser still reports
  // "online" while every order hangs. Watchdog probes the server; a failed
  // probe flips offline mode (orders queue + KOT prints locally), and a
  // successful probe after offline auto-replays the outbox.
  useEffect(() => {
    // Owner report 2026-12-18: system showed OFFLINE right after login on
    // mobile while heartbeat/session were 200 on the server. One failed
    // probe (mobile network switch, slow first load) flipped offline mode
    // instantly. Now: probe immediately on mount, require TWO consecutive
    // failures before showing offline (a browser 'offline' event plus a
    // failed probe still flips at once), and any success clears it.
    let probing = false;
    let consecutiveFailures = 0;
    const probeServer = async () => {
      if (probing) return;
      probing = true;
      try {
        const abort = new AbortController();
        const t = window.setTimeout(() => abort.abort(), 8000);
        const res = await fetch('/api/v1/health', { signal: abort.signal, cache: 'no-store', credentials: 'include' });
        window.clearTimeout(t);
        if (res.ok) {
          consecutiveFailures = 0;
          // P07 clock skew: terminal ghari server se >5 min alag ho to
          // saaf warning — shift/business-day ghalat ho sakta hai.
          try {
            const health = await res.clone().json().catch(() => null);
            const skew = clockSkew(health?.timestamp, Date.now());
            setClockSkewWarning(skew.warning
              ? `Clock warning: this terminal clock is ${Math.round(Math.abs(skew.skewMs) / 60000)} minutes ${skew.skewMs > 0 ? 'ahead of' : 'behind'} server time. Fix the device clock — shift and business day can go wrong.`
              : null);
          } catch { /* health body optional */ }
          if (offlineModeRef.current) {
            setOfflineMode(false);
            await replayRef.current();
          }
        } else if (res.status >= 502) {
          consecutiveFailures += 1;
          if (consecutiveFailures >= 3) setOfflineMode(true);
        } else {
          // Any other HTTP answer (401/403/404 from a stale shell)
          // still proves the server is reachable — the old code
          // neither cleared nor counted it, so LAN Offline could
          // stick forever while orders and prints flowed fine.
          consecutiveFailures = 0;
          if (offlineModeRef.current) {
            setOfflineMode(false);
            await replayRef.current();
          }
        }
      } catch {
        consecutiveFailures += 1;
        const browserOffline = typeof navigator !== 'undefined' && !navigator.onLine;
        if (browserOffline || consecutiveFailures >= 3) setOfflineMode(true);
      } finally {
        probing = false;
      }
    };
    const onOffline = () => { void probeServer(); };
    const onOnline = () => { void probeServer(); };
    const onUnreachable = () => { void probeServer(); };
    const onReachable = () => { consecutiveFailures = 0; if (offlineModeRef.current) setOfflineMode(false); void replayRef.current(); };
    void probeServer();
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    window.addEventListener('zillbill:server-unreachable', onUnreachable);
    window.addEventListener('zillbill:server-reachable', onReachable);
    const iv = window.setInterval(() => { void probeServer(); if (!offlineModeRef.current) void replayRef.current(); }, 6000);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('zillbill:server-unreachable', onUnreachable);
      window.removeEventListener('zillbill:server-reachable', onReachable);
      window.clearInterval(iv);
    };
  }, []);

  // A live SSE connection proves the server is reachable; never keep
  // showing LAN Offline while realtime is CONNECTED.
  useEffect(() => {
    if (sseStatus === 'CONNECTED') { if (offlineModeRef.current) setOfflineMode(false); void replayRef.current(); }
  }, [sseStatus, offlineMode]);

  // Toggle LAN Offline Edge Bridge & deterministically replay outbox on reconnect
  const toggleOfflineBridge = async () => {
    if (!offlineMode) {
      setOfflineMode(true);
      return;
    }

    // Reconnect: Replay outbox in causal order, retaining only failed entries
    setOfflineMode(false);
    await replayOfflineOutbox();
  };

  const replayOfflineOutbox = async () => {
    if (offlineOutbox.length === 0 || replayingOutbox) return;
    setReplayingOutbox(true);
    try {
      let syncedCount = 0;
      const remaining: Record<string, unknown>[] = [];
      const allConflicts: string[] = [];
      for (const payload of offlineOutbox) {
        try {
          // P07 provisional Z: final Z server se banta hai, ginti wahi
          // jo offline li gayi thi (idempotencyKey ek hi).
          if ((payload as any).mode === 'CLOSE_Z') {
            const zRes = await fetch('/api/v1/shifts/close-z', {
              signal: AbortSignal.timeout(30000),
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify((payload as any).closeZBody || {}),
            });
            if (zRes.ok) {
              const d = await zRes.json().catch(() => ({}));
              syncedCount++;
              if (d.context) setCtx(d.context);
              allConflicts.push('Provisional Z final Z se mil gaya — shift sealed.');
            } else {
              const errData = await zRes.json().catch(() => ({}));
              allConflicts.push(errData.message || `Provisional Z rejected (HTTP ${zRes.status})`);
              remaining.push({ ...payload, syncAttempts: Number((payload as any).syncAttempts || 0) + 1, syncLastError: errData.message || `HTTP ${zRes.status}`, syncLastTryAt: new Date().toISOString() });
            }
            continue;
          }
          const replayToken = ctx?.offlineReplayToken;
          // A queued payment for a held bill must settle THAT bill — posting
          // it as a new order leaves the held order standing and double-prints.
          // Old queued payloads have no heldOrderId: match the open held order
          // on the same table with identical items.
          const sig = (items: unknown) => Array.isArray(items)
            ? items.map((i: any) => `${i.itemId}:${i.qty}`).sort().join('|') : '';
          // A queued PAY with a heldOrderId must ALWAYS settle that
          // bill via pay-held — never POST /orders (that created a
          // duplicate PAID order and left the held bill standing).
          const heldId = (payload as any).mode === 'PAY' && (payload as any).heldOrderId
            ? String((payload as any).heldOrderId)
            : (payload as any).mode === 'PAY'
              ? ctx?.orders.find((o) =>
                  (o.status === 'HELD' || o.status === 'FIRED') &&
                  (payload as any).tableId && o.tableId === (payload as any).tableId &&
                  sig(o.items) === sig((payload as any).items))?.id
              : undefined;
          const res = heldId
            ? await fetch(`/api/v1/orders/${heldId}/pay-held`, { signal: AbortSignal.timeout(30000),
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Offline-Replay': '1' },
                body: JSON.stringify({
                  tenders: (payload as any).tenders || [],
                  discountPaisa: (payload as any).discountPaisa || 0,
                  discountPercentBps: (payload as any).discountPercentBps || undefined,
                  tipPaisa: (payload as any).tipPaisa || 0,
                  loyaltyRedeemPaisa: (payload as any).loyaltyRedeemPaisa || 0,
                  serviceChargePaisa: (payload as any).serviceChargePaisa || 0,
                  serviceChargeWaived: (payload as any).serviceChargeWaived,
                  taxExempt: (payload as any).taxExempt,
                  customerId: (payload as any).customerId,
                  corporateId: (payload as any).corporateId,
                  corporateEmployeeId: (payload as any).corporateEmployeeId,
                  udhaarOverridePin: (payload as any).udhaarOverridePin || undefined,
                  idempotencyKey: (payload as any).idempotencyKey || undefined,
                }),
              })
            : await fetch('/api/v1/orders', { signal: AbortSignal.timeout(30000),
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(replayToken ? { 'X-Offline-Replay-Token': replayToken } : {}),
            },
            body: JSON.stringify({
              ...payload,
              offlineSyncReplay: true,
              ...(replayToken ? { offlineReplayToken: replayToken } : {}),
            }),
          });
          if (res.status === 409 || res.status === 404) {
            // Conflict handling (owner 2026-12-18 21:42): bill server
            // par pehle paid/void/gone hai to entry clear karo, wajah
            // batao, dobara post/print kabhi nahi. Pehle FIRE/HOLD
            // entries 404 par atki rehti thi aur queue clear nahi
            // hoti thi.
            const errData = await res.json().catch(() => ({}));
            allConflicts.push(
              `${(payload as any).heldOrderNumber || (payload as any).tableName || 'Bill'}: ${errData.message || 'server par pehle settle hai'} — queue se clear kar diya.`
            );
            syncedCount++;
            continue;
          }
          if (res.ok) {
            const d = await res.json();
            if (Array.isArray(d.syncConflicts) && d.syncConflicts.length > 0) {
              // Server accepted the order; conflicts are alerts only.
              // Keeping it queued re-posts and double-prints on every replay.
              allConflicts.push(...d.syncConflicts);
            }
            syncedCount++;
            if (d.context) setCtx(d.context);
          } else {
            const errData = await res.json().catch(() => ({}));
            allConflicts.push(errData.message || `Order rejected (HTTP ${res.status})`);
            remaining.push({ ...payload, syncAttempts: Number((payload as any).syncAttempts || 0) + 1, syncLastError: errData.message || `HTTP ${res.status}`, syncLastTryAt: new Date().toISOString() });
          }
        } catch (e) {
          remaining.push({ ...payload, syncAttempts: Number((payload as any).syncAttempts || 0) + 1, syncLastError: e instanceof Error ? e.message : 'Network error', syncLastTryAt: new Date().toISOString() });
        }
      }
      // Functional update: entries queued DURING replay must survive.
      setOfflineOutbox((prev) => {
        const replayedKeys = new Set(offlineOutbox.map((e) => String((e as any).idempotencyKey || '')));
        const queuedDuringReplay = prev.filter((e) => !replayedKeys.has(String((e as any).idempotencyKey || '')));
        return [...remaining, ...queuedDuringReplay];
      });
      setSyncNotice(
        remaining.length > 0
          ? `Edge Sync: Replayed ${syncedCount} order(s); ${remaining.length} still pending (${allConflicts[0] || 'retry when ready'}).`
          : allConflicts.length > 0
            ? `Edge Sync: ${syncedCount} order(s) replayed with ${allConflicts.length} alert(s): ${allConflicts[0]}`
            : `Edge Bridge Reconnected: Replayed ${syncedCount} offline outbox order(s) idempotently.`
      );
      if (remaining.length === 0) setTimeout(() => setSyncNotice(null), 6500);
    } finally {
      setReplayingOutbox(false);
    }
  };
  replayRef.current = replayOfflineOutbox;

  const handleSwitchSandbox = async (enterSandbox: boolean) => {
    setSandboxBusy(true);
    try {
      const targetTenantId = enterSandbox ? 'rektrs-sandbox' : 'rektrs';
      // Leaving sandbox or toggling on lock screen clears any sandbox token and loads the target lock screen cleanly.
      if (!ctx?.user || !enterSandbox) {
        if (ctx?.user) {
          await fetch('/api/v1/auth/lock', { method: 'POST' }).catch(() => {});
          setMemorySessionToken(null);
        }
        setActiveTenantHeader(targetTenantId);
        const res = await fetch('/api/v1/session/context', { cache: 'no-store', credentials: 'include', signal: AbortSignal.timeout(10000) });
        if (res.ok) {
          const nextCtx = (await res.json()) as SystemContextPayload;
          setActiveCurrency(nextCtx.currency);
          setCtx(nextCtx);
        }
        setSyncNotice(
          enterSandbox
            ? 'Switched to isolated Training Sandbox lock screen.'
            : 'Returned to Production lock screen — sign in with production credentials.'
        );
        setTimeout(() => setSyncNotice(null), 4500);
        return;
      }

      const res = await fetch('/api/v1/onboarding/switch-sandbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enableSandbox: true, returnTenantId: ctx.tenantId }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.sessionToken) setMemorySessionToken(data.sessionToken);
        if (data.tenantId) setActiveTenantHeader(data.tenantId);
        if (data.context) {
          setActiveCurrency(data.context.currency);
          setCtx(data.context);
        }
        setSyncNotice('Training Sandbox activated — practice freely without affecting production ledgers.');
        setTimeout(() => setSyncNotice(null), 4500);
      }
    } finally {
      setSandboxBusy(false);
    }
  };

  const handleResetSandbox = async () => {
    setSandboxBusy(true);
    try {
      const res = await fetch('/api/v1/onboarding/reset-sandbox', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        if (data.context) setCtx(data.context);
        setSyncNotice('Training Sandbox reset to clean sample kitchen data.');
        setTimeout(() => setSyncNotice(null), 4000);
      }
    } finally {
      setSandboxBusy(false);
    }
  };

  if (isStandalonePoleDisplay) {
    return <CustomerPoleDisplayView />;
  }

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
      <>
        <AuthLockScreen
          branchName={ctx.branchName}
          isSandbox={Boolean(ctx.isSandbox)}
          onOpenOnboarding={() => setOnboardingOpen(true)}
          onSwitchSandbox={handleSwitchSandbox}
          onPasswordLogin={async (username, password, branchId) => {
            const res = await fetch('/api/v1/auth/staff-password-login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ username, password, branchId }),
            });
            const data = await res.json();
            if (!res.ok) return { ok: false, message: data.message };
            if (data.sessionToken) setMemorySessionToken(data.sessionToken);
            if (data.context?.tenantId) setActiveTenantHeader(data.context.tenantId);
            setCtx(data.context);
            if (data.user.role === 'KITCHEN') setSurface('KDS');
            else if (data.user.role === 'WAITER') setSurface('WAITER');
            else {
              setSurface('POS');
              setPosRoute('TILL');
            }
            return { ok: true };
          }}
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
          onOidcLogin={async (role, credentialPin) => {
            const res = await fetch('/api/v1/auth/oidc-login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ role, credentialPin }),
            });
            const data = await res.json();
            if (!res.ok) {
              return { ok: false, message: data.message || 'Authentication failed.' };
            }
            if (data.sessionToken) setMemorySessionToken(data.sessionToken);
            if (data.context?.tenantId) setActiveTenantHeader(data.context.tenantId);
            setCtx(data.context);
            setSurface(role === 'PLATFORM_ADMIN' ? 'ADMIN' : initialSurface || 'POS');
            if (!initialSurface || initialSurface === 'POS') setPosRoute('TILL');
            setAdminRoute(role === 'PLATFORM_ADMIN' ? 'PLATFORM_ADMIN' : 'PULSE');
            return { ok: true };
          }}
          onFirebaseLogin={async () => {
            try {
              const cred = await signInWithGoogle();
              const idToken = await cred.user.getIdToken();
              const res = await fetch('/api/v1/auth/firebase-login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ idToken }),
              });
              const data = await res.json();
              if (!res.ok) return { ok: false, message: data.message || 'Firebase authentication failed.' };
              if (data.sessionToken) setMemorySessionToken(data.sessionToken);
              if (data.context?.tenantId) setActiveTenantHeader(data.context.tenantId);
              setCtx(data.context);
              setSurface(data.user?.role === 'PLATFORM_ADMIN' ? 'ADMIN' : initialSurface || 'POS');
              if (!initialSurface || initialSurface === 'POS') setPosRoute('TILL');
              setAdminRoute(data.user?.role === 'PLATFORM_ADMIN' ? 'PLATFORM_ADMIN' : 'PULSE');
              return { ok: true };
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'Google Sign-In was cancelled or blocked.';
              return { ok: false, message: msg };
            }
          }}
        />
        <BranchOnboardingWizard
          open={onboardingOpen}
          onClose={() => setOnboardingOpen(false)}
          apiFetch={(url, init) => fetch(url, init)}
          onProvisioned={({ tenantId, sessionToken, context }) => {
            if (sessionToken) setMemorySessionToken(sessionToken);
            setActiveTenantHeader(tenantId);
            const nextCtx = context as SystemContextPayload;
            setActiveCurrency(nextCtx.currency);
            setCtx(nextCtx);
            setSurface('ADMIN');
            setAdminRoute('INTEGRATIONS');
            setSyncNotice(`Production branch "${nextCtx.branchName}" provisioned cleanly.`);
            setTimeout(() => setSyncNotice(null), 5000);
          }}
        />
      </>
    );
  }

  const activeModulesSet = new Set(ctx.active_modules || []);
  const isActive = (id: ModuleId) =>
    activeModulesSet.size > 0
      ? activeModulesSet.has(id)
      : ctx.modules.some((m) => m.id === id && m.active);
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
  // Fiscal badge only when that fiscal module is on AND tax is actually configured
  // for it. No Tax / cash-only setup shows no PRA badge in the header.
  const taxCfg = ctx.taxConfig;
  const taxAuthority = String(taxCfg?.taxAuthority || '').toUpperCase();
  const taxConfigured = !!taxCfg && taxAuthority !== '' && taxAuthority !== 'NONE' &&
    ((taxCfg.cashTaxBps || 0) > 0 || (taxCfg.digitalTaxBps || 0) > 0);
  const pct = (bps?: number) => `${((bps || 0) / 100).toString().replace(/\.0$/, '')}%`;
  const fiscalBadgeLabel = !taxConfigured
    ? null
    : zatcaActive && taxAuthority.includes('ZATCA')
    ? `ZATCA: ${pct(taxCfg?.cashTaxBps)} VAT`
    : fbrActive && taxAuthority.includes('FBR')
    ? 'FBR PRAL POS: Active'
    : srbActive && (taxAuthority.includes('SRB') || taxAuthority.includes('KPRA'))
    ? 'SRB / KPRA: Dual-Tax'
    : praActive && taxAuthority.includes('PRA')
    ? `PRA e-IMS: Ready (${pct(taxCfg?.cashTaxBps)}/${pct(taxCfg?.digitalTaxBps)})`
    : null;
  const enterpriseActive = ['E-01', 'E-02', 'E-03', 'E-04', 'E-05', 'E-06', 'E-07', 'E-08'].some((e) => isActive(e as ModuleId));

  const sectionVisible = (featureIds: string[]) =>
    enabledFeatureIds === null || featureIds.some((id) => enabledFeatureIds.includes(id));
  const franchiseVisible = sectionVisible(['FRANCHISE', 'FRANCHISE_BOARDROOM']);
  // Branch add is plan-gated (Growth Rs 12,000 = single branch): fail
  // closed until feature_modules canonical state loads, never flash the
  // New Branch option on a non-entitled plan.
  const multiBranchVisible =
    enabledFeatureIds !== null &&
    ['BRANCH_REGISTRY', 'BRANCH_ROLLUP'].some((id) => enabledFeatureIds.includes(id));
  const branchesMenuVisible = franchiseVisible || multiBranchVisible;
  const financeVisible = sectionVisible(['TREASURY_RECON', 'CASHFLOW_PAYMENTS', 'BRANDING']);
  const eventsVisible = sectionVisible(['EVENTS', 'CATERING_COMMISSARY', 'BANQUET_PROPOSALS_MILESTONES']);
  const loyaltyVisible = sectionVisible(['GIFT_CARDS', 'GUEST_EXPERIENCE_TIPS', 'CRM_CHURN']);
  const safetyVisible = sectionVisible(['HACCP_SAFETY', 'EQUIPMENT_UTILITY', 'LICENSE_COMPLIANCE_VAULT']);
  const importLanVisible = sectionVisible(['LAN_SYNC']);
  const floorOpsVisible = sectionVisible(['TABLE_QR_EXPO', 'RESERVATIONS_WAITLIST', 'KITCHEN_SLA', 'KDS_RECIPE_ALLERGEN_GUIDES']);
  const hrVisible = sectionVisible(['HR_PAYROLL', 'STAFF_TRAINING_SOP', 'STAFF_PERFORMANCE', 'SHIFT_AUDIT']);
  const menuIntelVisible = sectionVisible(['MENU_AB_UPSELL']);

  const heldCount = ctx.orders.filter((o) => o.status === 'HELD' || o.status === 'FIRED').length;
  const activeTicketsCount = ctx.kdsTickets.filter((k) => k.status !== 'BUMPED').length;
  const activeRidersCount = ctx.riders.filter((r) => r.status === 'ON_DELIVERY').length;

  const role = ctx.user.role;
  const canUsePos = role === 'OWNER' || role === 'MANAGER' || role === 'CASHIER' || role === 'PLATFORM_ADMIN';
  const canUseWaiter = tablesActive && (role === 'OWNER' || role === 'MANAGER' || role === 'WAITER' || role === 'PLATFORM_ADMIN');
  const canUseKds = kdsActive && hardwareState.kdsDisplayEnabled && (role === 'OWNER' || role === 'MANAGER' || role === 'KITCHEN' || role === 'PLATFORM_ADMIN');
  const canUseAdmin = role === 'OWNER' || role === 'MANAGER' || role === 'ACCOUNTANT' || role === 'PLATFORM_ADMIN';
  const canUsePlatform = !isEmbedded && (role === 'OWNER' || role === 'PLATFORM_ADMIN');
  const canUseGuest = role === 'OWNER' || role === 'MANAGER' || role === 'PLATFORM_ADMIN';

  const activeSurface: TopSurface =
    role === 'ACCOUNTANT'
      ? 'ADMIN'
      : surface === 'ADMIN' && !canUseAdmin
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

  const isTerminalRole = role === 'WAITER' || role === 'KITCHEN' || role === 'CASHIER';
  // P03 status ka ek sach (owner 2026-12-19): ONE server heartbeat
  // truth on every surface — cashier header, waiter terminal bar,
  // tenant bar. Printer truth = desktop app device reports on the
  // server, never this browser's own Bluetooth state. Age ticks
  // locally from lastHeartbeatAt so "kitni dair pehle" is always
  // honest even between the 10s context polls; stale is amber,
  // purana green kabhi nahi.
  const edgeHubStatus = ctx.enterprise?.networkSettings?.edgeHubStatus;
  const hubAgeSec = edgeHubStatus?.lastHeartbeatAt
    ? Math.max(0, Math.round((Date.now() - Date.parse(edgeHubStatus.lastHeartbeatAt)) / 1000))
    : edgeHubStatus?.heartbeatAgeSec ?? null;
  const hubState = !edgeHubStatus?.enrolled
    ? 'NOT_ENROLLED'
    : hubAgeSec === null
      ? 'NOT_RUNNING'
      : hubAgeSec <= 20
        ? 'RUNNING'
        : hubAgeSec <= 40
          ? 'STALE'
          : 'NOT_RUNNING';
  const hubAgeLabel = hubAgeSec === null ? 'never' : hubAgeSec < 60 ? `${hubAgeSec}s ago` : hubAgeSec < 3600 ? `${Math.floor(hubAgeSec / 60)}m ago` : `${Math.floor(hubAgeSec / 3600)}h ago`;
  const printerConnected = hubState === 'RUNNING' && edgeHubStatus?.printerConnected === true;
  // P04 ek screen Online/Local (owner 2026-12-19): same screen from
  // cloud or Cashier PC local link — only this badge changes. Local
  // means internet/cloud unreachable; orders run on the Edge Hub and
  // sync when internet returns. Pending count is the browser outbox.
  const mode = screenMode(offlineMode);
  const pendingSyncCount = offlineOutbox.length;
  const headerStatusBadges = (
    <>
      <span
        title={mode === 'ONLINE' ? 'Online — live system connected, orders sync immediately' : `Local — internet/cloud unreachable. Same screen, orders go to the Cashier PC (Edge Hub) and sync when internet returns${pendingSyncCount ? ` (${pendingSyncCount} waiting to sync)` : ''}`}
        className={`h-7 px-2.5 rounded-md border text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap ${mode === 'ONLINE' ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-amber-50 border-amber-300 text-amber-900'}`}
      >
        <span className={`w-2 h-2 rounded-full shrink-0 ${mode === 'ONLINE' ? 'bg-emerald-500' : 'bg-amber-500'}`} />
        {mode === 'ONLINE' ? 'Online' : `Local${pendingSyncCount ? ` · ${pendingSyncCount} pending` : ''}`}
      </span>
      <span
        title={printerConnected ? `Printer connected via desktop app (${edgeHubStatus?.printersConnected}/${edgeHubStatus?.printersTotal} printers, heartbeat ${hubAgeLabel})` : 'Printer not connected — cashier PC desktop app mein Printer Settings se printer naam select karke test print karein'}
        className={`h-7 px-2.5 rounded-md border text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap ${printerConnected ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-red-50 border-red-300 text-red-800'}`}
      >
        <span className={`w-2 h-2 rounded-full shrink-0 ${printerConnected ? 'bg-emerald-500' : 'bg-red-500'}`} />
        {printerConnected ? 'Printer Connected' : 'Printer Not Connected'}
      </span>
      <span
        title={
          hubState === 'RUNNING'
            ? `Edge Hub running${edgeHubStatus?.stationName ? ` (${edgeHubStatus.stationName})` : ''} — heartbeat ${hubAgeLabel}`
            : hubState === 'STALE'
              ? `Edge Hub heartbeat stale — last seen ${hubAgeLabel}. Cashier PC par ZillBill Print Agent check karein`
              : edgeHubStatus?.enrolled
                ? `Edge Hub not running — last seen ${hubAgeLabel}. Cashier PC par ZillBill Print Agent app kholein`
                : 'Edge Hub not running — cashier PC par desktop app install/enroll karein'
        }
        className={`h-7 px-2.5 rounded-md border text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap ${hubState === 'RUNNING' ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : hubState === 'STALE' ? 'bg-amber-50 border-amber-300 text-amber-900' : 'bg-red-50 border-red-300 text-red-800'}`}
      >
        <span className={`w-2 h-2 rounded-full shrink-0 ${hubState === 'RUNNING' ? 'bg-emerald-500' : hubState === 'STALE' ? 'bg-amber-500' : 'bg-red-500'}`} />
        {hubState === 'RUNNING' ? `Edge Hub Running · ${hubAgeLabel}` : hubState === 'STALE' ? `Edge Hub Stale · ${hubAgeLabel}` : `Edge Hub Not Running · ${hubAgeLabel}`}
      </span>
    </>
  );
  const toggleFullscreen = () => { if (document.fullscreenElement) void document.exitFullscreen().catch(()=>{}); else void document.documentElement.requestFullscreen?.().catch(()=>{}); };
  const isDarkSurface = activeSurface === 'KDS' || (activeSurface === 'GUEST' && guestRoute === 'MENU_TV');
  const effectiveDark = isDarkSurface || nightShift;

  return (
    <div
      className={`h-screen flex flex-col overflow-hidden ${
        isDarkSurface
          ? 'bg-[#0B1120] text-white'
          : nightShift
          ? 'night-shift bg-[#0B1120] text-slate-100'
          : 'bg-[#F8F9FB] text-[#111827]'
      }`}
    >
      {isEmbedded && !isTerminalRole && (
        <div className="h-10 px-4 bg-[#101820] text-[#F7F8F3] border-b border-white/10 flex items-center justify-between gap-3 shrink-0 text-xs">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/assets/brand/logos/zill_bill_logo_reversed_white.svg"
              alt="Zill Bill"
              className="h-5 w-auto shrink-0 select-none"
            />
            <span className="text-white/30" aria-hidden="true">|</span>
            <span className="font-mono-tabular text-[#C8F546] font-semibold truncate">
              {embeddedTenantSlug}.zillbill.com
            </span>
            {embeddedTenantName && (
              <span className="hidden md:inline text-[#F7F8F3]/75 truncate">
                {embeddedTenantName}
              </span>
            )}
            {embeddedPlanName && (
              <span className="hidden lg:inline text-[#F7F8F3]/55">
                · {embeddedPlanName} Plan
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {headerStatusBadges}
            {onNavigateHub && (
              <button
                type="button"
                onClick={onNavigateHub}
                className="h-7 px-2.5 rounded-md border border-white/15 text-[11px] font-semibold text-[#F7F8F3] hover:bg-white/10 cursor-pointer whitespace-nowrap"
              >
                Role Hub
              </button>
            )}
            {onNavigateDashboard && (
              <button
                type="button"
                onClick={onNavigateDashboard}
                className="h-7 px-2.5 rounded-md bg-[#C8F546] text-[11px] font-bold text-[#101820] hover:bg-[#B8E635] cursor-pointer whitespace-nowrap"
              >
                Tenant Dashboard
              </button>
            )}
            {isMasterAdmin && onNavigateAdmin && (
              <button
                type="button"
                onClick={onNavigateAdmin}
                className="h-7 px-2.5 rounded-md border border-[#C8F546]/50 text-[11px] font-semibold text-[#C8F546] hover:bg-white/10 cursor-pointer whitespace-nowrap"
              >
                Super Admin
              </button>
            )}
          </div>
        </div>
      )}

      {isTerminalRole ? (
        <div className={`h-11 px-3 border-b flex items-center justify-between gap-2 shrink-0 ${effectiveDark ? 'bg-[#111827] border-slate-800 text-white' : 'bg-white border-slate-200 text-slate-900'}`}>
          <span className="text-sm font-bold truncate">{activeSurface === 'WAITER' ? 'Waiter' : activeSurface === 'KDS' ? 'Kitchen' : 'POS Till'} · {ctx.user.name}</span>
          <div className="flex items-center gap-2 shrink-0">
            {headerStatusBadges}
            <button type="button" onClick={toggleFullscreen} aria-label="Full Screen" className="h-8 px-3 rounded-md bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer">{isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}<span>Full Screen</span></button>
            <button type="button" onClick={async () => { await fetch('/api/v1/auth/lock', { method: 'POST' }); clearOfflineContext(); setMemorySessionToken(null); try { await logOutFirebase(); } catch {} setCtx((prev) => (prev ? { ...prev, user: null } : prev)); if (onSessionLocked) onSessionLocked(); }} className="h-8 px-3 rounded-md border border-slate-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"><Lock className="w-3.5 h-3.5" /><span>Lock</span></button>
          </div>
        </div>
      ) : (<>
      {/* Persistent Top System Bar */}
      <header
        className={`h-14 px-4 border-b flex items-center justify-between gap-4 shrink-0 ${
          effectiveDark ? 'bg-[#111827] border-slate-800' : 'bg-white border-slate-200'
        }`}
      >
        {/* Brand + Role-Scoped Surface Switcher */}
        <div className="flex items-center gap-4 min-w-0">
          {isEmbedded ? (
            <img
              src={
                effectiveDark
                  ? '/assets/brand/logos/zill_bill_logo_reversed_white.svg'
                  : '/assets/brand/logos/zill_bill_logo_primary.svg'
              }
              alt="Zill Bill"
              className="h-6 w-auto shrink-0 select-none"
            />
          ) : (
            <span className={`text-lg font-extrabold tracking-tight whitespace-nowrap shrink-0 ${isDarkSurface ? 'text-white' : 'text-slate-900'}`}>
              Rektrs
            </span>
          )}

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
                Admin &amp; ERP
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
            className={`hidden md:flex items-center gap-1.5 h-8 px-2.5 rounded-md border text-xs ${
              effectiveDark ? 'bg-slate-800 border-slate-700 text-slate-200' : 'bg-slate-50 border-slate-200 text-slate-700'
            }`}
          >
            <Building2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            {isEmbedded ? (
              <span className="text-xs font-semibold truncate max-w-[180px]">{ctx.branchName}</span>
            ) : (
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
                {Array.from(
                  new Set(
                    [
                      ctx.branchName,
                      ...(((ctx as unknown as { franchiseBranches?: Array<{ branchName?: string }> }).franchiseBranches || []).map(
                        (b) => b.branchName || ''
                      )),
                      ...(ctx.enterprise?.franchises || []).map((f) => f.branchName),
                    ].filter(Boolean)
                  )
                ).map((name) => (
                  <option key={name} value={name} className="text-slate-900">
                    {name}
                  </option>
                ))}
              </select>
            )}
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
              <Wifi
                className={`w-3.5 h-3.5 ${
                  sseStatus === 'CONNECTED' ? 'text-emerald-600' : 'text-amber-500'
                }`}
              />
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
            {fiscalBadgeLabel && (
              <>
                <span className="font-semibold">{fiscalBadgeLabel}</span>
                <span className="opacity-35" aria-hidden="true">·</span>
              </>
            )}
            <span title="Current POS shift">
              {ctx.shift ? `Current Shift #${ctx.shift.shiftNumber}` : 'No Shift Open'} · {ctx.user.name}
            </span>
          </div>

          {headerStatusBadges}
          <PWAInstallButton dark={effectiveDark} />

          <RealtimeNotificationBell audience="POS" darkTheme={effectiveDark} />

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
              clearOfflineContext();
              setMemorySessionToken(null);
              try {
                await logOutFirebase();
              } catch {
                // ignore
              }
              setCtx((prev) => (prev ? { ...prev, user: null } : prev));
              if (onSessionLocked) onSessionLocked();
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
      </>)}

      {ctx.isSandbox && (
        <div className="px-4 py-1.5 bg-amber-400 text-slate-950 text-xs font-semibold flex flex-wrap items-center justify-between gap-2 shrink-0 border-b border-amber-500">
          <div className="flex items-center gap-2">
            <FlaskConical className="w-3.5 h-3.5 shrink-0" />
            <span>SANDBOX / TRAINING MODE — Isolated sample branch. Orders and payments do not affect production ledgers.</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={sandboxBusy}
              onClick={() => void handleResetSandbox()}
              className="px-2.5 py-0.5 rounded bg-slate-950 text-amber-300 hover:bg-slate-800 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
            >
              Reset Sandbox
            </button>
            <button
              type="button"
              disabled={sandboxBusy}
              onClick={() => void handleSwitchSandbox(false)}
              className="px-2.5 py-0.5 rounded bg-white text-slate-950 border border-amber-600 hover:bg-amber-50 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
            >
              Exit to Production
            </button>
          </div>
        </div>
      )}

      {offlineOutbox.length > 0 && (
        <div className="px-4 py-1.5 bg-slate-900 text-amber-200 text-xs font-medium flex flex-wrap items-center justify-between gap-2 shrink-0 border-b border-slate-800">
          <div className="flex items-center gap-2 tabular-nums">
            <WifiOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>
              Offline queue: {offlineOutbox.length} bill(s) sync pending
              {offlineOutbox.slice(0, 4).map((e: any) => ` · ${e.mode === 'CLOSE_Z' ? 'Provisional Z' : e.mode === 'PAY' ? (e.paymentState === 'PENDING_RECONCILE' ? 'Payment pending' : 'Paid offline') : e.mode || 'Order'} ${e.heldOrderNumber || e.tableName || ''} ${Array.isArray(e.tenders) && e.tenders[0] ? e.tenders[0].method : ''}${e.syncLastError ? ` (${e.syncLastError})` : ''}`).join('')}
              {offlineOutbox.length > 4 ? ` · +${offlineOutbox.length - 4} more` : ''}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={replayingOutbox || offlineMode}
              onClick={() => void replayOfflineOutbox()}
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${replayingOutbox ? 'animate-spin' : ''}`} />
              <span>{replayingOutbox ? 'Syncing...' : 'Replay Now'}</span>
            </button>
            <button
              type="button"
              onClick={() => setOfflineOutbox([])}
              className="px-2 py-0.5 rounded border border-slate-700 text-slate-300 hover:bg-slate-800 text-[11px] font-semibold cursor-pointer"
            >
              Clear Queue
            </button>
          </div>
        </div>
      )}

      {ctx.isSupportReadOnly && (
        <div className="px-4 py-2 bg-amber-400 text-slate-950 text-xs font-bold text-center shrink-0 border-b border-amber-500">
          {ctx.supportImpersonationNotice
            ? `READ-ONLY SUPPORT VIEW (${ctx.supportImpersonationNotice.adminEmail}) — ${ctx.supportImpersonationNotice.reason} · All write actions blocked.`
            : 'READ-ONLY SUPPORT VIEW ACTIVE — All destructive or write mutations are blocked for 15 minutes.'}
        </div>
      )}

      {role === 'ACCOUNTANT' && !ctx.isSupportReadOnly && (
        <div className="px-4 py-1.5 bg-sky-900 text-sky-100 text-xs font-semibold text-center shrink-0">
          Accountant Read-Only Mode — Full access to Journals, Dual-Tax Reports, Consolidated P&amp;L &amp; CSV/JSON Export Center.
        </div>
      )}

      <PrintStationRunner ctx={ctx} />
      <PosPrinterPairPanel ctx={ctx} open={printerPanelOpen} onClose={() => setPrinterPanelOpen(false)} onRefresh={safeSetCtx} />

      {syncNotice && (
        <div className="px-4 py-2 bg-emerald-600 text-white text-xs font-semibold text-center shrink-0">
          {syncNotice}
        </div>
      )}

      {clockSkewWarning && (
        <div className="px-4 py-2 bg-amber-500 text-white text-xs font-semibold text-center shrink-0">
          {clockSkewWarning}
        </div>
      )}

      {/* Surface 1: POS Till + Left Vertical Icon Rail (72px) */}
      {activeSurface === 'POS' && canUsePos && (
        <div className="flex-1 min-h-0 flex overflow-hidden">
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
            {/* Printer pair/connect lives in the POS side menu so the
                cashier never needs Admin to re-pair (owner 2026-12-19). */}
            <button
              type="button"
              onClick={() => setPrinterPanelOpen(true)}
              className="relative w-14 h-14 rounded-xl flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            >
              <Printer className="w-5 h-5" />
              <span className="text-[10px] font-semibold leading-none">Printer</span>
              {hardwareState.bluetoothPrinters.some((b) => !b.connected) && (
                <span className="absolute top-1 right-1 w-2.5 h-2.5 bg-red-500 rounded-full" aria-label="A printer is not connected" />
              )}
            </button>
          </aside>

          <main className="flex-1 min-h-0 overflow-y-auto">
            {posRoute === 'TABLES' && tablesActive ? (
              <FloorAndWaitlistView
                ctx={ctx}
                onRefresh={safeSetCtx}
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
              <DeliveryAndMandiView mode="DELIVERY" ctx={ctx} onRefresh={safeSetCtx} />
            ) : posRoute === 'MANDI' && mandiActive ? (
              <DeliveryAndMandiView mode="INVENTORY" invScope="BUYER" initialInvTab="MANDI" ctx={ctx} onRefresh={safeSetCtx} />
            ) : posRoute === 'AGGREGATORS' && aggActive ? (
              <AdminOperqonAndEnterprise mode="AGGREGATORS" ctx={ctx} onRefresh={safeSetCtx} />
            ) : (
              <TillWorkspace
                ctx={ctx}
                offlineMode={offlineMode}
                onRefresh={safeSetCtx}
                offlineOutbox={offlineOutbox}
                onQueueOfflineOrder={(payload) => setOfflineOutbox((prev) => {
                  const idk = String((payload as any).idempotencyKey || '');
                  // Double click / double try = one queue entry only.
                  if (idk && prev.some((e) => String((e as any).idempotencyKey || '') === idk)) return prev;
                  return [...prev, payload];
                })}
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
                onNavigatePosRoute={(route) => setPosRoute(route)}
              />
            )}
          </main>
        </div>
      )}

      {/* Surface 1B: Dedicated Waiter Handheld App (Mobile Thumb-Zone + Course Hold & Fire) */}
      {activeSurface === 'WAITER' && canUseWaiter && (
        <main className="flex-1 min-h-0 overflow-y-auto">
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
        <main className="flex-1 min-h-0 overflow-y-auto">
          <KdsWorkspace ctx={ctx} onRefresh={safeSetCtx} />
        </main>
      )}

      {/* Surface 3: Admin Portal & Operqon App Store */}
      {activeSurface === 'ADMIN' && canUseAdmin && (
        <div className="flex-1 min-h-0 flex overflow-hidden">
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
                  <SidebarBtn active={adminRoute === 'AI_BI'} onClick={() => setAdminRoute('AI_BI')} icon={Activity} label="AI Business Intelligence" />
                  {canUsePlatform && (
                    <SidebarBtn
                      active={adminRoute === 'CONSOLIDATED_PNL'}
                      onClick={() => setAdminRoute('CONSOLIDATED_PNL')}
                      icon={BarChart3}
                      label="Consolidated P&L"
                    />
                  )}
                  {financeVisible && (
                    <SidebarBtn active={adminRoute === 'FINANCE_TREASURY'} onClick={() => setAdminRoute('FINANCE_TREASURY')} icon={Landmark} label="Finance & Treasury" />
                  )}
                  <SidebarBtn active={adminRoute === 'REPORT_CENTRE'} onClick={() => setAdminRoute('REPORT_CENTRE')} icon={BarChart3} label="Universal Report Centre" />
                  <SidebarBtn active={adminRoute === 'ACCOUNTING'} onClick={() => setAdminRoute('ACCOUNTING')} icon={BookOpen} label="Journals & Z-Reports" />
                </div>
              </div>

              <div>
                <p className="px-2.5 text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                  Operations & Channels
                </p>
                <div className="space-y-0.5">
                  <SidebarBtn active={adminRoute === 'MENU_STUDIO'} onClick={() => setAdminRoute('MENU_STUDIO')} icon={Utensils} label="Menu & Pricing" />
                  <SidebarBtn active={adminRoute === 'RECIPE_BOM'} onClick={() => setAdminRoute('RECIPE_BOM')} icon={ChefHat} label="Recipes & BOM Tagger" />
                  <SidebarBtn active={adminRoute === 'WAREHOUSE_ERP'} onClick={() => setAdminRoute('WAREHOUSE_ERP')} icon={Building2} label="Warehouse & Inventory" />
                  <SidebarBtn active={adminRoute === 'MENU_ENGINEERING'} onClick={() => setAdminRoute('MENU_ENGINEERING')} icon={TrendingUp} label="Menu Engineering AI" />
                  {mandiActive && (
                    <SidebarBtn active={adminRoute === 'BUYER_CENTRE'} onClick={() => setAdminRoute('BUYER_CENTRE')} icon={Store} label="Buyer Centre (Suppliers)" />
                  )}
                  <SidebarBtn active={adminRoute === 'CONTACTS'} onClick={() => setAdminRoute('CONTACTS')} icon={Users} label="Contacts" />
                  {deliveryActive && (
                    <SidebarBtn active={adminRoute === 'DELIVERY'} onClick={() => setAdminRoute('DELIVERY')} icon={Bike} label="Delivery & Riders" />
                  )}
                  <SidebarBtn active={adminRoute === 'CUSTOMERS'} onClick={() => setAdminRoute('CUSTOMERS')} icon={Briefcase} label="Udhaar & Corporate" />
                  {aggActive && (
                    <SidebarBtn active={adminRoute === 'AGGREGATORS'} onClick={() => setAdminRoute('AGGREGATORS')} icon={Store} label="Aggregator Hub" />
                  )}
                  {floorOpsVisible && (
                    <SidebarBtn active={adminRoute === 'BRANCH_FLOOR_OPS'} onClick={() => setAdminRoute('BRANCH_FLOOR_OPS')} icon={LayoutGrid} label="Branch & Floor Ops" />
                  )}
                  {menuIntelVisible && (
                    <SidebarBtn active={adminRoute === 'MENU_INTELLIGENCE'} onClick={() => setAdminRoute('MENU_INTELLIGENCE')} icon={FlaskConical} label="Menu Intelligence" />
                  )}
                  {eventsVisible && (
                    <SidebarBtn active={adminRoute === 'EVENTS_CATERING'} onClick={() => setAdminRoute('EVENTS_CATERING')} icon={CalendarDays} label="Events & Catering" />
                  )}
                  {loyaltyVisible && (
                    <SidebarBtn active={adminRoute === 'BRAND_LOYALTY_GUEST'} onClick={() => setAdminRoute('BRAND_LOYALTY_GUEST')} icon={Gift} label="Brand, Loyalty & Guest" />
                  )}
                </div>
              </div>

              <div>
                <p className="px-2.5 text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                  Team & Enterprise
                </p>
                <div className="space-y-0.5">
                  <SidebarBtn active={adminRoute === 'TEAM_PINS'} onClick={() => setAdminRoute('TEAM_PINS')} icon={CreditCard} label="Staff, PINs & Devices" />
                  {branchesMenuVisible && (
                    <SidebarBtn active={adminRoute === 'FRANCHISE_BRANCHES'} onClick={() => setAdminRoute('FRANCHISE_BRANCHES')} icon={Network} label="Franchise & Branches" />
                  )}
                  {multiBranchVisible && (
                    <SidebarBtn
                      active={false}
                      onClick={() => setOnboardingOpen(true)}
                      icon={PlusCircle}
                      label="New Branch Setup"
                    />
                  )}
                  {(hrVisible || workforceActive) && (
                    <SidebarBtn active={adminRoute === 'HR_TEAM'} onClick={() => setAdminRoute('HR_TEAM')} icon={Users} label="Human Resources" />
                  )}
                  {safetyVisible && (
                    <SidebarBtn active={adminRoute === 'SAFETY_COMPLIANCE'} onClick={() => setAdminRoute('SAFETY_COMPLIANCE')} icon={ShieldCheck} label="Safety & Compliance" />
                  )}
                </div>
              </div>

              <div>
                <p className="px-2.5 text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                  Platform &amp; Settings
                </p>
                <div className="space-y-0.5">
                  <SidebarBtn active={adminRoute === 'BUSINESS_PROFILE'} onClick={() => setAdminRoute('BUSINESS_PROFILE')} icon={Building2} label="Business & Receipt Profile" />
                  <SidebarBtn active={adminRoute === 'INTEGRATIONS'} onClick={() => setAdminRoute('INTEGRATIONS')} icon={Webhook} label="Live Integrations & Webhooks" />
                  <SidebarBtn active={adminRoute === 'AUTOMATIONS'} onClick={() => setAdminRoute('AUTOMATIONS')} icon={MessageSquare} label="WhatsApp Automations & Coupons" />
                  <SidebarBtn active={adminRoute === 'HARDWARE_HUB'} onClick={() => setAdminRoute('HARDWARE_HUB')} icon={Cpu} label="Hardware & Peripherals" />
                  <SidebarBtn active={adminRoute === 'PRINT_STATION'} onClick={() => setAdminRoute('PRINT_STATION')} icon={Printer} label="Print Centre" />
                  <SidebarBtn active={adminRoute === 'IMPORT_EXPORT_LAN'} onClick={() => setAdminRoute('IMPORT_EXPORT_LAN')} icon={ArrowLeftRight} label="Data Import, Export & LAN" />
                  <SidebarBtn active={adminRoute === 'OPEN_APIS'} onClick={() => setAdminRoute('OPEN_APIS')} icon={Globe} label="Open APIs & FX Hub" />
                  <SidebarBtn active={adminRoute === 'OPERQON'} onClick={() => setAdminRoute('OPERQON')} icon={Layers} label="Modules & Plugins" />
                  <SidebarBtn active={adminRoute === 'SENDQON_OUTBOX'} onClick={() => setAdminRoute('SENDQON_OUTBOX')} icon={MessageSquare} label="WhatsApp Outbox" />
                  {canUsePlatform && (
                    <SidebarBtn active={adminRoute === 'PLATFORM_ADMIN'} onClick={() => setAdminRoute('PLATFORM_ADMIN')} icon={Building2} label="Platform Tenants" />
                  )}
                </div>
              </div>
            </div>
          </aside>

          {/* Mobile Admin Strip */}
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="md:hidden px-3 py-2 bg-white border-b border-slate-200 flex gap-2 overflow-x-auto">
              {[
                { id: 'PULSE' as const, label: pulseActive ? 'Dashboard & Pulse' : 'Sales Dashboard', show: true },
                { id: 'AI_BI' as const, label: 'AI Business Intelligence', show: true },
                { id: 'CONSOLIDATED_PNL' as const, label: 'Consolidated P&L', show: canUsePlatform },
                { id: 'FINANCE_TREASURY' as const, label: 'Finance & Treasury', show: financeVisible },
                { id: 'REPORT_CENTRE' as const, label: 'Universal Report Centre', show: true },
                { id: 'ACCOUNTING' as const, label: 'Journals & Z-Reports', show: true },
                { id: 'MENU_STUDIO' as const, label: 'Menu & Pricing', show: true },
                { id: 'RECIPE_BOM' as const, label: 'Recipes & BOM Tagger', show: true },
                { id: 'WAREHOUSE_ERP' as const, label: 'Warehouse & Inventory', show: true },
                { id: 'MENU_ENGINEERING' as const, label: 'Menu Engineering AI', show: true },
                { id: 'BUYER_CENTRE' as const, label: 'Buyer Centre (Suppliers)', show: mandiActive },
                { id: 'CONTACTS' as const, label: 'Contacts', show: true },
                { id: 'DELIVERY' as const, label: 'Delivery & Riders', show: deliveryActive },
                { id: 'CUSTOMERS' as const, label: 'Udhaar & Corporate', show: true },
                { id: 'AGGREGATORS' as const, label: 'Aggregator Hub', show: aggActive },
                { id: 'BRANCH_FLOOR_OPS' as const, label: 'Branch & Floor Ops', show: floorOpsVisible },
                { id: 'MENU_INTELLIGENCE' as const, label: 'Menu Intelligence', show: menuIntelVisible },
                { id: 'EVENTS_CATERING' as const, label: 'Events & Catering', show: eventsVisible },
                { id: 'BRAND_LOYALTY_GUEST' as const, label: 'Brand, Loyalty & Guest', show: loyaltyVisible },
                { id: 'TEAM_PINS' as const, label: 'Staff, PINs & Devices', show: true },
                { id: 'FRANCHISE_BRANCHES' as const, label: 'Franchise & Branches', show: branchesMenuVisible },
                { id: 'HR_TEAM' as const, label: 'Human Resources', show: hrVisible || workforceActive },
                { id: 'SAFETY_COMPLIANCE' as const, label: 'Safety & Compliance', show: safetyVisible },
                { id: 'BUSINESS_PROFILE' as const, label: 'Business & Receipt Profile', show: true },
                { id: 'INTEGRATIONS' as const, label: 'Live Integrations & Webhooks', show: true },
                { id: 'AUTOMATIONS' as const, label: 'WhatsApp Automations & Coupons', show: true },
                { id: 'HARDWARE_HUB' as const, label: 'Hardware & Peripherals', show: true },
                { id: 'PRINT_STATION' as const, label: 'Print Centre', show: true },
                { id: 'IMPORT_EXPORT_LAN' as const, label: 'Data Import, Export & LAN', show: true },
                { id: 'OPEN_APIS' as const, label: 'Open APIs & FX Hub', show: true },
                { id: 'OPERQON' as const, label: 'Modules & Plugins', show: true },
                { id: 'SENDQON_OUTBOX' as const, label: 'WhatsApp Outbox', show: true },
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

            <main className="flex-1 min-h-0 overflow-y-auto">
              <Suspense fallback={<div className="p-8 text-sm font-semibold text-slate-500">Loading module...</div>}>
              {adminRoute === 'INTEGRATIONS' ? (
                <div className="h-full overflow-y-auto p-6">
                  <IntegrationsHubView
                    ctx={ctx}
                    apiFetch={(url, init) => fetch(url, init)}
                    onContextUpdated={setCtx}
                    onNotify={(msg) => {
                      setSyncNotice(msg);
                      setTimeout(() => setSyncNotice(null), 4500);
                    }}
                  />
                </div>
              ) : adminRoute === 'AUTOMATIONS' ? (
                <TabbedAdminPage
                  tabs={[
                    { id: 'AUTO', label: 'WhatsApp Automations & Coupons', show: true },
                    { id: 'BOT', label: 'WhatsApp AI Order Bot', show: enterpriseActive },
                  ]}
                  render={(tab) =>
                    tab === 'BOT' ? (
                      <AdminOperqonAndEnterprise mode="ENTERPRISE" enterpriseSection="WHATSAPP_BOT" ctx={ctx} onRefresh={safeSetCtx} />
                    ) : (
                      <SendqonAutomationConsole
                        ctx={ctx}
                        onNotify={(msg) => {
                          setSyncNotice(msg);
                          setTimeout(() => setSyncNotice(null), 4500);
                        }}
                      />
                    )
                  }
                />
              ) : adminRoute === 'REPORT_CENTRE' ? (
                <div className="h-full overflow-y-auto p-6"><UniversalReportCentre ctx={ctx} /></div>
              ) : adminRoute === 'AI_BI' ? (
                <div className="h-full overflow-y-auto p-6"><AiBusinessIntelligenceHub /></div>
              ) : adminRoute === 'CONSOLIDATED_PNL' ? (
                <ConsolidatedPnlView />
              ) : adminRoute === 'RECIPE_BOM' ? (
                <RecipeCostingCalculator ctx={ctx} onRefresh={safeSetCtx} notify={(msg) => { setSyncNotice(msg); setTimeout(() => setSyncNotice(null), 4500); }} />
              ) : adminRoute === 'WAREHOUSE_ERP' || adminRoute === 'INVENTORY' ? (
                <TabbedAdminPage
                  tabs={[
                    { id: 'WH', label: 'Warehouse & Inventory', show: true },
                    { id: 'CK', label: 'Central Kitchen Dispatch', show: enterpriseActive },
                  ]}
                  render={(tab) =>
                    tab === 'CK' ? (
                      <AdminOperqonAndEnterprise mode="ENTERPRISE" enterpriseSection="CENTRAL_KITCHEN" ctx={ctx} onRefresh={safeSetCtx} />
                    ) : (
                      <div className="h-full overflow-y-auto">
                        <WarehouseErpConsole ctx={ctx} onRefresh={safeSetCtx} embedded />
                        {mandiActive && (
                          <DeliveryAndMandiView mode="INVENTORY" invScope="WAREHOUSE" initialInvTab="STOCK" ctx={ctx} onRefresh={safeSetCtx} />
                        )}
                        <EnterpriseSuiteHubView ctx={ctx} onRefresh={safeSetCtx} section="WAREHOUSE_STOCK" embedded />
                      </div>
                    )
                  }
                />
              ) : adminRoute === 'HR_TEAM' ? (
                <TabbedAdminPage
                  tabs={[
                    { id: 'HR', label: 'HR, Roster & Payroll', show: hrVisible },
                    { id: 'ROSTER', label: 'Roster & Peshgi', show: workforceActive },
                  ]}
                  render={(tab) =>
                    tab === 'ROSTER' ? (
                      <AdminOperqonAndEnterprise mode="WORKFORCE" ctx={ctx} onRefresh={safeSetCtx} />
                    ) : (
                      <EnterpriseSuiteHubView key="HR_TEAM" ctx={ctx} onRefresh={safeSetCtx} section="HR_TEAM" />
                    )
                  }
                />
              ) : adminRoute === 'IMPORT_EXPORT_LAN' ? (
                <TabbedAdminPage
                  tabs={[
                    { id: 'EXCEL', label: 'Excel Import & Export', show: true },
                    { id: 'EXPORT', label: 'Data Export Center', show: true },
                    { id: 'LAN', label: 'Offline LAN Sync', show: importLanVisible },
                    { id: 'MT', label: 'Multi-Terminal LAN', show: enterpriseActive },
                  ]}
                  render={(tab) =>
                    tab === 'MT' ? (
                      <AdminOperqonAndEnterprise mode="ENTERPRISE" enterpriseSection="MULTI_TERMINAL" ctx={ctx} onRefresh={safeSetCtx} />
                    ) : tab === 'LAN' ? (
                      <EnterpriseSuiteHubView key="IMPORT_EXPORT_LAN" ctx={ctx} onRefresh={safeSetCtx} section="IMPORT_EXPORT_LAN" />
                    ) : (
                      <AdminOperqonAndEnterprise
                        mode={tab === 'EXPORT' ? 'EXPORT_CENTER' : 'DATA_IMPORT'}
                        ctx={ctx}
                        onRefresh={safeSetCtx}
                      />
                    )
                  }
                />
              ) : adminRoute === 'FRANCHISE_BRANCHES' || adminRoute === 'EVENTS_CATERING' || adminRoute === 'MENU_INTELLIGENCE' ? (
                <TabbedAdminPage
                  key={adminRoute}
                  tabs={[
                    { id: 'MAIN', label: adminRoute === 'FRANCHISE_BRANCHES' ? 'Franchise & Branches' : adminRoute === 'EVENTS_CATERING' ? 'Events & Catering' : 'Menu A/B & Upsell', show: true },
                    {
                      id: 'PANEL',
                      label: adminRoute === 'FRANCHISE_BRANCHES' ? 'Chain Royalty Rollup' : adminRoute === 'EVENTS_CATERING' ? 'Catering Event Planner' : 'AI Prep Forecast',
                      show: enterpriseActive,
                    },
                  ]}
                  render={(tab) =>
                    tab === 'PANEL' ? (
                      <AdminOperqonAndEnterprise
                        mode="ENTERPRISE"
                        enterpriseSection={adminRoute === 'FRANCHISE_BRANCHES' ? 'FRANCHISE' : adminRoute === 'EVENTS_CATERING' ? 'CATERING' : 'AI_FORECAST'}
                        ctx={ctx}
                        onRefresh={safeSetCtx}
                      />
                    ) : (
                      <EnterpriseSuiteHubView key={adminRoute} ctx={ctx} onRefresh={safeSetCtx} section={adminRoute} />
                    )
                  }
                />
              ) : adminRoute === 'SAFETY_COMPLIANCE' ? (
                <TabbedAdminPage
                  tabs={[
                    { id: 'SAFETY', label: 'Safety & Compliance', show: true },
                    { id: 'AUDIT', label: 'Audit Log', show: true },
                  ]}
                  render={(tab) =>
                    tab === 'AUDIT' ? (
                      <AuditLogView ctx={ctx} />
                    ) : (
                      <EnterpriseSuiteHubView key={adminRoute} ctx={ctx} onRefresh={safeSetCtx} section={adminRoute} />
                    )
                  }
                />
              ) : adminRoute === 'FINANCE_TREASURY' || adminRoute === 'BRAND_LOYALTY_GUEST' || adminRoute === 'BRANCH_FLOOR_OPS' ? (
                <EnterpriseSuiteHubView key={adminRoute} ctx={ctx} onRefresh={safeSetCtx} section={adminRoute} />
              ) : adminRoute === 'MENU_STUDIO' ? (
                <TabbedAdminPage
                  tabs={[
                    { id: 'MENU', label: 'Menu & Pricing', show: true },
                    { id: 'PRICEBOOKS', label: 'Branch Price Books, Happy Hour & Combos', show: true },
                  ]}
                  render={(tab) =>
                    tab === 'PRICEBOOKS' ? (
                      <div className="h-full overflow-y-auto p-4 sm:p-6">
                        <PriceBookPromoHub ctx={ctx} />
                      </div>
                    ) : (
                      <AdminOperqonAndEnterprise mode="MENU_STUDIO" ctx={ctx} onRefresh={safeSetCtx} />
                    )
                  }
                />
              ) : adminRoute === 'MENU_ENGINEERING' ? (
                <MenuEngineeringView ctx={ctx} onRefresh={safeSetCtx} />
              ) : adminRoute === 'HARDWARE_HUB' || adminRoute === 'PRINT_STATION' ? (
                <HardwareHubView key={adminRoute} ctx={ctx} onRefresh={safeSetCtx} mode={adminRoute === 'PRINT_STATION' ? 'PRINT_STATION' : 'HARDWARE'} />
              ) : adminRoute === 'BUYER_CENTRE' && mandiActive ? (
                <TabbedAdminPage
                  tabs={[
                    { id: 'BUYER', label: 'Buyer Centre (Suppliers)', show: true },
                    { id: 'PO', label: 'Supplier Auto-PO', show: enterpriseActive },
                  ]}
                  render={(tab) =>
                    tab === 'PO' ? (
                      <AdminOperqonAndEnterprise mode="ENTERPRISE" enterpriseSection="SUPPLIER_PO" ctx={ctx} onRefresh={safeSetCtx} />
                    ) : (
                      <DeliveryAndMandiView mode="INVENTORY" invScope="BUYER" initialInvTab="BUYER" ctx={ctx} onRefresh={safeSetCtx} />
                    )
                  }
                />
              ) : adminRoute === 'CONTACTS' ? (
                <DeliveryAndMandiView mode="INVENTORY" invScope="CONTACTS" initialInvTab="CONTACTS" ctx={ctx} onRefresh={safeSetCtx} />
              ) : adminRoute === 'OPEN_APIS' ? (
                <OpenApisHubView ctx={ctx} onRefresh={safeSetCtx} />
              ) : adminRoute === 'DELIVERY' && deliveryActive ? (
                <DeliveryAndMandiView mode="DELIVERY" ctx={ctx} onRefresh={safeSetCtx} />
              ) : adminRoute === 'CUSTOMERS' ? (
                <DeliveryAndMandiView mode="CUSTOMERS" ctx={ctx} onRefresh={safeSetCtx} />
              ) : (
                <AdminOperqonAndEnterprise
                  mode={
                    adminRoute === 'PULSE' ||
                    adminRoute === 'ACCOUNTING' ||
                    adminRoute === 'OPERQON' ||
                    adminRoute === 'AGGREGATORS' ||
                    adminRoute === 'WORKFORCE' ||
                    adminRoute === 'TEAM_PINS' ||
                    adminRoute === 'BUSINESS_PROFILE' ||
                    adminRoute === 'EXPORT_CENTER' ||
                    adminRoute === 'DATA_IMPORT' ||
                    adminRoute === 'ENTERPRISE' ||
                    adminRoute === 'SENDQON_OUTBOX' ||
                    (adminRoute === 'PLATFORM_ADMIN' && canUsePlatform)
                      ? adminRoute
                      : 'OPERQON'
                  }
                  ctx={ctx}
                  onRefresh={safeSetCtx}
                />
              )}
              </Suspense>
            </main>
          </div>
        </div>
      )}

      {/* Surface 4: Guest & Digital Display Surfaces */}
      {activeSurface === 'GUEST' && canUseGuest && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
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
                <span>QR Table Order</span>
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
                <span>Direct Webstore</span>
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
                <span>Digital Menu TV</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setGuestRoute('KIOSK')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                guestRoute === 'KIOSK' ? 'bg-emerald-600 text-white' : isDarkSurface ? 'text-slate-300 bg-slate-800' : 'text-slate-700 bg-slate-100'
              }`}
            >
              <Monitor className="w-3.5 h-3.5" />
              <span>Self-Service Kiosk</span>
            </button>
            <a
              href={`?view=pole-display&tenantId=${encodeURIComponent(ctx.tenantId || 'rektrs')}`}
              target="_blank"
              rel="noopener noreferrer"
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap ${
                isDarkSurface ? 'text-emerald-300 bg-slate-800 hover:bg-slate-700' : 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100'
              }`}
            >
              <Monitor className="w-3.5 h-3.5" />
              <span>2nd-Screen Pole Display ↗</span>
            </a>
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

          <main className="flex-1 min-h-0 overflow-y-auto">
            {guestRoute === 'KIOSK' ? (
              <SelfServiceKioskView ctx={ctx} onRefresh={safeSetCtx} />
            ) : (
              <GuestAndDisplayViews mode={guestRoute} ctx={ctx} onRefresh={safeSetCtx} />
            )}
          </main>
        </div>
      )}
      <BranchOnboardingWizard
        open={onboardingOpen}
        onClose={() => setOnboardingOpen(false)}
        apiFetch={(url, init) => fetch(url, init)}
        onProvisioned={({ tenantId, sessionToken, context }) => {
          if (sessionToken) setMemorySessionToken(sessionToken);
          setActiveTenantHeader(tenantId);
          const nextCtx = context as SystemContextPayload;
          setActiveCurrency(nextCtx.currency);
          setCtx(nextCtx);
          setSurface('ADMIN');
          setAdminRoute('INTEGRATIONS');
          setSyncNotice(`Production branch "${nextCtx.branchName}" provisioned cleanly.`);
          setTimeout(() => setSyncNotice(null), 5000);
        }}
      />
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

/**
 * One menu entry, related tools as tabs inside the page. Used where the
 * same job previously had two or three separate sidebar entries
 * (HR + Roster, Excel Import + Export Center + LAN Sync).
 */
const TabbedAdminPage: React.FC<{
  tabs: Array<{ id: string; label: string; show: boolean }>;
  render: (tabId: string) => React.ReactNode;
}> = ({ tabs, render }) => {
  const visible = tabs.filter((t) => t.show);
  const [active, setActive] = useState<string | null>(null);
  const current = visible.some((t) => t.id === active) ? (active as string) : visible[0]?.id;
  if (!current) return null;
  return (
    <div className="h-full flex flex-col overflow-hidden">
      {visible.length > 1 && (
        <div className="px-4 sm:px-6 pt-4">
          <div className="flex flex-wrap gap-1 p-1 bg-slate-200/70 rounded-lg w-fit max-w-full">
            {visible.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActive(t.id)}
                className={`px-3.5 py-2 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap shrink-0 ${
                  current === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="flex-1 min-h-0 overflow-y-auto">{render(current)}</div>
    </div>
  );
};
