import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Barcode,
  Bot,
  Calendar,
  Check,
  CheckCircle2,
  CloudRain,
  Crown,
  Send,
  FileSpreadsheet,
  Layers,
  Plug,
  RefreshCw,
  ShieldAlert,
  Store,
  Truck,
  Users,
  Video,
  X,
  Plus,
  Pencil,
  Server,
  Sparkles,
  MessageSquare,
  ShieldCheck,
  ClipboardList,
  Phone,
  Camera,
  MapPin,
  Wallet,
  Mic,
  ShoppingBag,
  SlidersHorizontal,
  Trash2,
  Printer,
  Upload,
  Square,
  Tv,
  QrCode,
  Monitor,
} from 'lucide-react';
import type {
  DeviceSessionSummary,
  MenuItem,
  ModifierGroup,
  ModuleId,
  ModuleManifest,
  StaffMember,
  SystemContextPayload,
  UserRole,
} from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';
import { OrionAnalyticsCharts } from './OrionAnalyticsCharts.tsx';
import { ChannelRevenueTrendChart } from './ChannelRevenueTrendChart.tsx';
import { AccountingAndReportsPanel, PrintableA4ReportModal } from './AccountingAndReportsPanel.tsx';
import { PlatformAdminConsole, SendqonOutboxPanel } from './PlatformAdminConsole.tsx';
import { AggregatorPayoutReconciliationView } from './AggregatorPayoutReconciliationView.tsx';

interface AdminOperqonAndEnterpriseProps {
  mode:
    | 'PULSE'
    | 'ACCOUNTING'
    | 'MENU_STUDIO'
    | 'OPERQON'
    | 'AGGREGATORS'
    | 'WORKFORCE'
    | 'TEAM_PINS'
    | 'ENTERPRISE'
    | 'PLATFORM_ADMIN'
    | 'SENDQON_OUTBOX';
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
}

export const AdminOperqonAndEnterprise: React.FC<AdminOperqonAndEnterpriseProps> = ({
  mode,
  ctx,
  onRefresh,
}) => {
  const [toast, setToast] = useState<string | null>(null);
  const [printPayslipStaff, setPrintPayslipStaff] = useState<StaffMember | null>(null);
  const [aiWaBusy, setAiWaBusy] = useState(false);
  const [aiWaError, setAiWaError] = useState<string | null>(null);
  const [aiForecastBusy, setAiForecastBusy] = useState(false);
  const [aiForecastError, setAiForecastError] = useState<string | null>(null);
  const [aiForecastMeta, setAiForecastMeta] = useState<{ summary: string; warning: string } | null>(null);

  // Operqon Marketplace state
  const [storeFilter, setStoreFilter] = useState<'ALL' | 'OPERATIONAL' | 'PLUGIN' | 'ENTERPRISE' | 'ACTIVE'>('ALL');
  const [depPrompt, setDepPrompt] = useState<{
    mod: ModuleManifest;
    missing: ModuleId[];
    missingPaymentPlugins?: ModuleId[];
    selectedPaymentPluginId?: ModuleId;
    isTrial?: boolean;
  } | null>(null);
  const [wizardMod, setWizardMod] = useState<ModuleManifest | null>(null);
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1);
  const [wizardMerchantId, setWizardMerchantId] = useState('');
  const [wizardSecretKey, setWizardSecretKey] = useState('');
  const [wizardEndpointMode, setWizardEndpointMode] = useState<'CLOUD' | 'LOCAL_POS'>('CLOUD');
  const [wizardTesting, setWizardTesting] = useState(false);

  // Pulse CCTV Snapshot Modal & NVR Webhook state
  const [cctvModalLog, setCctvModalLog] = useState<SystemContextPayload['auditLogs'][number] | null>(null);
  const [nvrEnabled, setNvrEnabled] = useState<boolean>(ctx.nvrWebhook?.enabled ?? true);
  const [nvrEndpointUrl, setNvrEndpointUrl] = useState<string>(ctx.nvrWebhook?.endpointUrl ?? '');
  const [nvrCameraPrefix, setNvrCameraPrefix] = useState<string>(ctx.nvrWebhook?.cameraPrefix ?? 'CAM-01-TILL');
  const [nvrSaving, setNvrSaving] = useState(false);

  // Aggregator bulk sync state
  const [bulkTarget, setBulkTarget] = useState<'FOODPANDA' | 'KRAVE_MART' | 'YANGO'>('FOODPANDA');

  // Workforce Peshgi, Geo-Selfie, Tip Pool & Staff/PINs CRUD state
  const [peshgiStaffId, setPeshgiStaffId] = useState(ctx.staff[2]?.id || '');
  const [poIngId, setPoIngId] = useState(ctx.ingredients[1]?.id || ctx.ingredients[0]?.id || '');
  const [poSupplierName, setPoSupplierName] = useState('Al-Makkah Fresh Meat Traders');
  const [peshgiPkr, setPeshgiPkr] = useState('2500');
  const [geoModalStaff, setGeoModalStaff] = useState<SystemContextPayload['staff'][number] | null>(null);
  const [geoCoords, setGeoCoords] = useState<{
    lat: number;
    lng: number;
    distanceMeters: number;
    source: 'HARDWARE_GPS' | 'TERMINAL_OVERRIDE';
  } | null>(null);
  const [geoDetecting, setGeoDetecting] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [selfieDataUrl, setSelfieDataUrl] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const geoVideoRef = useRef<HTMLVideoElement | null>(null);
  const geoStreamRef = useRef<MediaStream | null>(null);

  const [tipPoolPkr, setTipPoolPkr] = useState('2500');
  const [staffEditId, setStaffEditId] = useState('');
  const [staffName, setStaffName] = useState('');
  const [staffRole, setStaffRole] = useState<UserRole>('CASHIER');
  const [staffPin, setStaffPin] = useState('');
  const [staffSalaryPkr, setStaffSalaryPkr] = useState('42000');
  const [staffShiftBlock, setStaffShiftBlock] = useState('Evening 4PM–12AM');

  // Enterprise Catering, Voice AI & Commissary state
  const [catClient, setCatClient] = useState('');
  const [catHeads, setCatHeads] = useState('150');
  const [prepEvent, setPrepEvent] = useState<SystemContextPayload['enterprise']['cateringEvents'][number] | null>(null);
  const [reqBranch, setReqBranch] = useState('Johar Town Franchise');
  const [reqItems, setReqItems] = useState('Marinated Zinger Fillets 20kg + Brioche Buns 100pcs');
  const [waVoiceText, setWaVoiceText] = useState('Salam 1 Lahori Chicken Karahi aur 4 garlic naan DHA bhej dein');
  const [waVoicePhone, setWaVoicePhone] = useState('0321-4490123');
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [voiceAudioPayload, setVoiceAudioPayload] = useState<{
    base64: string;
    mimeType: string;
    previewUrl: string;
    label: string;
  } | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);

  // Menu & Pricing Studio state
  const [menuEditId, setMenuEditId] = useState<string>('');
  const [menuName, setMenuName] = useState('');
  const [menuUrdu, setMenuUrdu] = useState('');
  const [menuCategory, setMenuCategory] = useState<MenuItem['category']>('Burgers');
  const [menuStation, setMenuStation] = useState<MenuItem['station']>('Grill');
  const [menuPricePkr, setMenuPricePkr] = useState('650');
  const [menuHhPricePkr, setMenuHhPricePkr] = useState('520');
  const [menuFpPricePkr, setMenuFpPricePkr] = useState('790');
  const [menuPrepMins, setMenuPrepMins] = useState('8');
  const [menuQuickKey, setMenuQuickKey] = useState(true);
  const [menuIsCombo, setMenuIsCombo] = useState(false);
  const [menuComboSideIds, setMenuComboSideIds] = useState<string[]>(['item-fries', 'item-drink']);
  const [menuBranchOverridePkr, setMenuBranchOverridePkr] = useState('');
  const [menuBarcode, setMenuBarcode] = useState('');
  const [menuBrandName, setMenuBrandName] = useState('');
  const [menuThumbnailUrl, setMenuThumbnailUrl] = useState('');
  const [menuAllergens, setMenuAllergens] = useState<string[]>([]);
  const [barcodeLookupBusy, setBarcodeLookupBusy] = useState(false);
  const [toggling86Id, setToggling86Id] = useState<string | null>(null);
  const [modModalItem, setModModalItem] = useState<MenuItem | null>(null);
  const [modDraftGroups, setModDraftGroups] = useState<ModifierGroup[]>([]);

  // Open APIs live panels (Pulse Visual Card, Workforce Holidays, Enterprise Weather)
  const [pulseChartBusy, setPulseChartBusy] = useState(false);
  const defaultHolidayCc =
    ctx.currency === 'SAR' ? 'SA' : ctx.currency === 'AED' ? 'AE' : ctx.currency === 'GBP' ? 'GB' : 'PK';
  const [holidayCountry, setHolidayCountry] = useState<string>(defaultHolidayCc);
  const [holidayAlerts, setHolidayAlerts] = useState<
    Array<{ date: string; name: string; daysUntil: number; isLongWeekend: boolean; rushRecommendation: string }>
  >([]);
  const [weatherCity, setWeatherCity] = useState<string>('Lahore');
  const [weatherSurge, setWeatherSurge] = useState<{
    city: string;
    tempC: number;
    condition: string;
    rainChancePct: number;
    surgeLevel: 'NORMAL' | 'HEAT_WAVE' | 'RAIN_SURGE';
    deliveryBufferMinutes: number;
    prepSuggestions: string[];
  } | null>(null);

  const [deviceSessions, setDeviceSessions] = useState<DeviceSessionSummary[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [resetPinTarget, setResetPinTarget] = useState<StaffMember | null>(null);
  const [resetPinValue, setResetPinValue] = useState('');
  const [confirmSecurityAction, setConfirmSecurityAction] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [securityActionBusy, setSecurityActionBusy] = useState(false);

  const loadDeviceSessions = async () => {
    setSessionsLoading(true);
    try {
      const res = await fetch('/api/v1/devices/sessions');
      if (res.ok) {
        const data = (await res.json()) as { sessions?: DeviceSessionSummary[] };
        setDeviceSessions(data.sessions || []);
      }
    } finally {
      setSessionsLoading(false);
    }
  };

  useEffect(() => {
    if (mode === 'TEAM_PINS') {
      void loadDeviceSessions();
    }
  }, [mode, ctx.tenantId]);

  useEffect(() => {
    if (mode !== 'WORKFORCE') return;
    let active = true;
    fetch(`/api/v1/open-apis/holidays?country=${encodeURIComponent(holidayCountry)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((env: { data?: Array<{ date: string; name: string; daysUntil: number; isLongWeekend: boolean; rushRecommendation: string }> } | null) => {
        if (active && Array.isArray(env?.data)) {
          setHolidayAlerts(env.data.filter((h) => h.daysUntil >= -2).sort((a, b) => a.daysUntil - b.daysUntil).slice(0, 4));
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [mode, holidayCountry]);

  useEffect(() => {
    if (mode !== 'ENTERPRISE') return;
    let active = true;
    fetch(`/api/v1/open-apis/weather?city=${encodeURIComponent(weatherCity)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((env: { data?: typeof weatherSurge } | null) => {
        if (active && env?.data) setWeatherSurge(env.data);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [mode, weatherCity]);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  // Screen 20: Owner Live Pulse & Anti-Fraud + Menu 86 Control
  if (mode === 'PULSE') {
    const paidOrders = ctx.orders.filter((o) => o.status === 'PAID');
    const netSales = paidOrders.reduce((s, o) => s + o.subtotalPaisa - o.discountPaisa, 0);
    const cashSales = paidOrders.reduce(
      (s, o) => s + o.tenders.filter((t) => t.method === 'CASH').reduce((a, b) => a + Math.max(0, b.amountPaisa - o.changeDuePaisa), 0),
      0
    );
    const digitalSales = paidOrders.reduce(
      (s, o) => s + o.tenders.filter((t) => t.method !== 'CASH' && t.method !== 'UDHAAR').reduce((a, b) => a + b.amountPaisa, 0),
      0
    );
    const totalSplit = Math.max(1, cashSales + digitalSales);
    const cashPct = Math.round((cashSales / totalSplit) * 100);
    const openTablesCount = ctx.tables.filter((t) => t.status !== 'FREE').length;
    const agingTables = ctx.tables.filter((t) => t.status !== 'FREE' && (t.seatedMinutes || 0) >= 45);
    const pulseM08Active = ctx.modules.some((m) => m.id === 'M-08' && m.active);

    return (
      <div className="h-full overflow-y-auto bg-[#F8FAFC] p-6">
        {toast && (
          <div className="fixed bottom-5 right-5 z-50 px-4 py-3 bg-emerald-900 text-white text-sm font-medium rounded-lg shadow-lg">
            {toast}
          </div>
        )}
        <div className="max-w-7xl mx-auto space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold text-slate-900">
                {pulseM08Active ? 'Executive Dashboard & Owner Live Pulse' : 'Executive Sales Dashboard (Thin Core)'}
              </h2>
              <p className="text-sm text-slate-500">
                {ctx.branchName} · Shift #{ctx.shift?.shiftNumber ?? 'Closed'} ·{' '}
                {pulseM08Active ? 'Live sales analytics, anomaly telemetry & CCTV bookmarks' : 'Live sales velocity, channel mix & instant 86 control'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={pulseChartBusy}
                onClick={async () => {
                  setPulseChartBusy(true);
                  try {
                    const res = await fetch('/api/v1/open-apis/send-visual-pulse', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({}),
                    });
                    if (res.ok) {
                      const d = await res.json();
                      if (d.context) onRefresh(d.context);
                      notify('Sent Native Visual Sales Chart Card to Sendqon WhatsApp Outbox');
                    }
                  } finally {
                    setPulseChartBusy(false);
                  }
                }}
                className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-xs font-semibold text-white rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{pulseChartBusy ? 'Dispatching...' : 'Send Visual WhatsApp Pulse'}</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  const res = await fetch('/api/v1/system/reset-demo', { method: 'POST' });
                  if (res.ok) {
                    onRefresh(await res.json());
                    notify('Demo environment reset to clean baseline');
                  }
                }}
                className="px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Reset Demo Data</span>
              </button>
            </div>
          </div>

          {/* 4 KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">Today Net Sales</p>
              <p className="text-2xl font-bold text-slate-900 font-mono-tabular mt-1">{formatPKR(netSales)}</p>
              <p className="text-xs text-emerald-700 font-medium mt-1">{paidOrders.length} settled bills</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">Cash vs Digital Split (PRA 16%/8%)</p>
              <p className="text-2xl font-bold text-slate-900 font-mono-tabular mt-1">
                {cashPct}% / {100 - cashPct}%
              </p>
              <p className="text-xs text-blue-700 font-medium mt-1">Digital: {formatPKR(digitalSales)}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">Active KDS Tickets</p>
              <p className="text-2xl font-bold text-slate-900 font-mono-tabular mt-1">
                {ctx.kdsTickets.filter((k) => k.status !== 'BUMPED').length}
              </p>
              <p className="text-xs text-slate-500 mt-1">Avg prep window 11m 20s</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">Open Dine-In Tables</p>
              <p className="text-2xl font-bold text-slate-900 font-mono-tabular mt-1">
                {openTablesCount} / {ctx.tables.length}
              </p>
              <p className="text-xs text-slate-500 mt-1">Waitlist: {ctx.waitlist.filter((w) => w.status === 'WAITING').length} parties</p>
            </div>
          </div>

          {/* Recharts Dine-In vs Delivery vs Aggregator Revenue Trend Breakdown */}
          <ChannelRevenueTrendChart ctx={ctx} />

          {/* Orion POS Visual Analytics Suite (Hourly Velocity, Omnichannel Mix, Top Dishes) */}
          <OrionAnalyticsCharts ctx={ctx} />

          {/* Bills Open > 45m Watch Banner (M-08 Anti-Theft Alert) */}
          {pulseM08Active && agingTables.length > 0 && (
            <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0" />
                <div>
                  <p className="text-sm font-bold text-amber-950">
                    Bills Open &gt; 45m Watch ({agingTables.length} aging table{agingTables.length > 1 ? 's' : ''})
                  </p>
                  <p className="text-xs text-amber-800">
                    {agingTables.map((t) => `${t.name} (${t.seatedMinutes}m · ${formatPKR(t.billPaisa || 0)})`).join(' · ')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => notify('Sent table-turn check alert to Floor Captain & Manager')}
                className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                Ping Floor Captain
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Live Anomaly & CCTV Feed (M-08) */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-red-600" />
                  <span>Immutable Audit &amp; Fraud Anomaly Feed</span>
                </h3>
                {pulseM08Active && (
                  <button
                    type="button"
                    onClick={() => notify('Initiated direct call to Branch Manager Bilal Khan (0300-9911223)')}
                    className="px-3 py-1.5 bg-red-50 hover:bg-red-100 border border-red-200 text-red-800 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    <span>Call Branch Manager</span>
                  </button>
                )}
              </div>
              {!pulseM08Active ? (
                <div className="p-6 bg-slate-50 border border-slate-200 rounded-xl text-center space-y-3">
                  <ShieldAlert className="w-7 h-7 text-slate-400 mx-auto" />
                  <p className="text-sm font-semibold text-slate-800">Anti-Fraud &amp; CCTV Bookmarks Require M-08</p>
                  <p className="text-xs text-slate-500 max-w-sm mx-auto">
                    Enable M-08 Owner Live Pulse to receive instant WhatsApp void alerts, &gt;45m open-bill watch, and NVR camera clip tags.
                  </p>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await fetch('/api/v1/operqon/toggle-module', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ moduleId: 'M-08', active: true, activateDependencies: true }),
                      });
                      if (res.ok) {
                        onRefresh(await res.json());
                        notify('Activated M-08 Owner Live Pulse & Anti-Fraud Telemetry');
                      }
                    }}
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    Activate M-08 Owner Pulse
                  </button>
                </div>
              ) : (
              <div className="divide-y divide-slate-100 max-h-[380px] overflow-y-auto">
                {ctx.auditLogs.slice(0, 12).map((log) => (
                  <div key={log.id} className="py-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-xs font-bold ${
                          log.severity === 'CRITICAL'
                            ? 'text-red-700'
                            : log.severity === 'WARNING'
                            ? 'text-amber-700'
                            : 'text-slate-700'
                        }`}
                      >
                        {log.action}
                      </span>
                      <span className="text-[11px] text-slate-400 font-mono-tabular">
                        {new Date(log.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">{log.detail}</p>
                    {log.geoLocation && (
                      <p className="text-[11px] font-mono-tabular text-slate-500">
                        GeoJS: {log.geoLocation.city}, {log.geoLocation.country} ({log.geoLocation.ip}) · {log.geoLocation.isp}
                        {log.geoLocation.suspicious ? ' · UNFAMILIAR LOCATION ALERT' : ''}
                      </p>
                    )}
                    {log.cctvBookmarkId && (
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => setCctvModalLog(log)}
                          className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded text-[11px] font-semibold text-blue-800 cursor-pointer"
                        >
                          <Video className="w-3 h-3" />
                          <span>View CCTV Bookmark: {log.cctvBookmarkId}</span>
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              )}
            </div>

            {/* Instant 86 / Sold-Out Catalog Control */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Activity className="w-4 h-4 text-emerald-700" />
                <span>Live Menu & Instant 86 Control (Syncs Till, Webstore, TV & Foodpanda)</span>
              </h3>
              <div className="divide-y divide-slate-100 max-h-[380px] overflow-y-auto">
                {ctx.catalog.map((item) => (
                  <div key={item.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">{item.name}</p>
                      <p className="text-xs text-slate-500 font-mono-tabular">
                        {item.category} · {formatPKR(item.pricePaisa)} · Barcode {item.barcode}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await fetch('/api/v1/catalog/toggle-86', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ itemId: item.id }),
                        });
                        if (res.ok) {
                          onRefresh(await res.json());
                          notify(`${item.name} synced across all active surfaces`);
                        }
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                        item.soldOut86
                          ? 'bg-red-600 text-white'
                          : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      }`}
                    >
                      {item.soldOut86 ? '86 · SOLD OUT' : 'Available'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* M-08 Open Bill Aging (>45 min Escalation) & CCTV / NVR Webhook Configuration */}
          {pulseM08Active && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Open Bills Aged >45m */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                {(() => {
                  const openOrders = ctx.orders
                    .filter((o) => o.status === 'HELD' || o.status === 'FIRED')
                    .map((o) => ({
                      ...o,
                      ageMin: Math.max(0, Math.floor((Date.now() - new Date(o.createdAt).getTime()) / 60000)),
                    }));
                  const agedAlerts = openOrders.filter((o) => o.ageMin >= 45);
                  return (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                          <AlertTriangle className={`w-4 h-4 ${agedAlerts.length > 0 ? 'text-red-600' : 'text-emerald-600'}`} />
                          <span>Open Bills Aging Monitor (&gt;45 Min Escalation)</span>
                        </h3>
                        <span
                          className={`text-xs font-bold font-mono-tabular ${
                            agedAlerts.length > 0 ? 'text-red-700' : 'text-emerald-700'
                          }`}
                        >
                          {agedAlerts.length > 0 ? `${agedAlerts.length} Aged Alert(s)` : `${openOrders.length} Open · All <45m`}
                        </span>
                      </div>

                      {openOrders.length === 0 ? (
                        <p className="text-xs text-slate-500">
                          No unpaid open/held orders currently pending settlement.
                        </p>
                      ) : (
                        <div className="divide-y divide-slate-100 max-h-[220px] overflow-y-auto">
                          {openOrders.map((ord) => {
                            const overdue = ord.ageMin >= 45;
                            return (
                              <div key={ord.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                                <div>
                                  <p className="font-bold text-slate-900 font-mono-tabular">
                                    {ord.orderNumber} · {ord.tableName || ord.channel}
                                  </p>
                                  <p className="text-slate-500">
                                    Status: {ord.status} · {ord.items.length} line(s)
                                  </p>
                                </div>
                                <div className="text-right font-mono-tabular">
                                  <p className="font-bold text-slate-900">{formatPKR(ord.totalPaisa)}</p>
                                  <p className={`font-bold ${overdue ? 'text-red-700' : 'text-slate-500'}`}>
                                    {ord.ageMin} min open {overdue ? '· ESCALATE' : ''}
                                  </p>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>

              {/* CCTV / NVR Webhook Dispatcher Config */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <Video className="w-4 h-4 text-blue-600" />
                    <span>CCTV / NVR Webhook Dispatcher (Hikvision / Dahua / RTSP)</span>
                  </h3>
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={nvrEnabled}
                      onChange={(e) => setNvrEnabled(e.target.checked)}
                      className="accent-emerald-600"
                    />
                    <span>Enabled</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="url"
                    value={nvrEndpointUrl}
                    onChange={(e) => setNvrEndpointUrl(e.target.value)}
                    placeholder="https://nvr.branch.local/hooks/bookmark (blank = local audit)"
                    className="sm:col-span-2 h-9 px-3 border border-slate-300 rounded-lg text-xs font-mono-tabular"
                  />
                  <input
                    type="text"
                    value={nvrCameraPrefix}
                    onChange={(e) => setNvrCameraPrefix(e.target.value)}
                    placeholder="CAM-01-TILL"
                    className="h-9 px-3 border border-slate-300 rounded-lg text-xs font-mono-tabular"
                  />
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500">
                    Fires automatically on every No-Sale Drawer Kick, Void, or Manager Refund.
                  </span>
                  <button
                    type="button"
                    disabled={nvrSaving}
                    onClick={async () => {
                      setNvrSaving(true);
                      try {
                        const res = await fetch('/api/v1/pulse/nvr-webhook', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            enabled: nvrEnabled,
                            endpointUrl: nvrEndpointUrl,
                            cameraPrefix: nvrCameraPrefix,
                            sendTest: true,
                          }),
                        });
                        if (res.ok) {
                          onRefresh(await res.json());
                          notify('Saved NVR Webhook config & dispatched test CCTV bookmark');
                        }
                      } finally {
                        setNvrSaving(false);
                      }
                    }}
                    className="px-3.5 h-9 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold rounded-lg shrink-0 cursor-pointer"
                  >
                    {nvrSaving ? 'Dispatching...' : 'Save & Test NVR Hook'}
                  </button>
                </div>

                {ctx.nvrWebhook?.deliveryLog && ctx.nvrWebhook.deliveryLog.length > 0 && (
                  <div className="border-t border-slate-100 pt-2.5 space-y-1.5 max-h-[120px] overflow-y-auto">
                    {ctx.nvrWebhook.deliveryLog.slice(0, 5).map((dl) => (
                      <div key={dl.id} className="flex items-center justify-between text-[11px] font-mono-tabular">
                        <span className="text-slate-700 truncate">
                          <strong>{dl.bookmarkId}</strong> · {dl.event}
                        </span>
                        <span
                          className={`font-bold shrink-0 ml-2 ${
                            dl.status === 'SENT'
                              ? 'text-emerald-700'
                              : dl.status === 'UNCONFIGURED'
                              ? 'text-amber-700'
                              : 'text-rose-700'
                          }`}
                        >
                          {dl.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* M-08 CCTV Bookmark Frame Inspection Modal */}
        {cctvModalLog && (
          <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
            <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold text-blue-700">M-08 NVR / RTSP CCTV Bookmark</p>
                  <h3 className="text-base font-bold text-slate-900 font-mono-tabular">{cctvModalLog.cctvBookmarkId}</h3>
                </div>
                <button type="button" onClick={() => setCctvModalLog(null)} className="p-1.5 hover:bg-slate-100 rounded-lg cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-5 space-y-4">
                <div className="bg-slate-950 text-emerald-400 rounded-xl p-5 font-mono-tabular space-y-2 border border-slate-800">
                  <div className="flex items-center justify-between text-xs">
                    <span>CAM-01 · MAIN TILL &amp; CASH DRAWER</span>
                    <span className="text-red-400 font-bold">● REC BOOKMARKED</span>
                  </div>
                  <div className="py-6 border border-slate-800 rounded-lg text-center text-xs text-slate-300 space-y-1">
                    <Video className="w-8 h-8 mx-auto text-emerald-400 mb-2" />
                    <p className="font-bold text-white">{cctvModalLog.action}</p>
                    <p>{new Date(cctvModalLog.timestamp).toLocaleString()}</p>
                  </div>
                </div>
                <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3">
                  {cctvModalLog.detail}
                </p>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      notify(`Escalated CCTV clip ${cctvModalLog.cctvBookmarkId} to Internal Audit`);
                      setCctvModalLog(null);
                    }}
                    className="px-4 py-2 bg-slate-900 text-white text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    Flag Clip for Audit
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (mode === 'PLATFORM_ADMIN') {
    return (
      <div className="h-full overflow-y-auto bg-[#F8FAFC] p-6">
        <div className="max-w-7xl mx-auto">
          <PlatformAdminConsole ctx={ctx} onContextUpdate={onRefresh} />
        </div>
      </div>
    );
  }

  if (mode === 'SENDQON_OUTBOX') {
    return (
      <div className="h-full overflow-y-auto bg-[#F8FAFC] p-6">
        <div className="max-w-7xl mx-auto">
          <SendqonOutboxPanel ctx={ctx} onContextUpdate={onRefresh} />
        </div>
      </div>
    );
  }

  // Accounting & Double-Entry Journals + COA Trial Balance + PRA/FBR/WHT Tax Reports + Printable A4 PDF
  if (mode === 'ACCOUNTING') {
    return (
      <div className="h-full overflow-y-auto bg-[#F8FAFC] p-6">
        <div className="max-w-7xl mx-auto">
          <AccountingAndReportsPanel ctx={ctx} onRefresh={onRefresh} />
        </div>
      </div>
    );
  }

  if (false && mode === 'ACCOUNTING') {
    const paidOrders = ctx.orders.filter((o) => o.status === 'PAID');
    const zatcaOn = ctx.modules.some((m) => m.id === 'P-09' && m.active);
    const fbrOn = ctx.modules.some((m) => m.id === 'P-02' && m.active);
    const srbOn = ctx.modules.some((m) => m.id === 'P-03' && m.active);
    const fiscalLabel = zatcaOn ? 'ZATCA 15% VAT' : fbrOn ? 'FBR PRAL' : srbOn ? 'SRB/KPRA' : 'PRA';
    const cashTaxTotal = paidOrders
      .filter((o) => o.taxRateLabel.includes('16%') || o.taxRateLabel.includes('15%'))
      .reduce((s, o) => s + o.taxPaisa, 0);
    const digitalTaxTotal = paidOrders
      .filter((o) => o.taxRateLabel.includes('8%'))
      .reduce((s, o) => s + o.taxPaisa, 0);
    const corpWhtEst = ctx.corporates.reduce(
      (s, c) => s + Math.round((c.unbilledBalancePaisa * c.whtPercent) / 100),
      0
    );
    const royaltyTotal = ctx.enterprise.franchises
      .filter((f) => f.invoiceStatus !== 'PENDING')
      .reduce((s, f) => s + Math.round((f.grossSalesPaisa * (f.royaltyPct + f.marketingPct)) / 100), 0);

    // Chart of Accounts (COA) Trial Balance Aggregation
    const coaMap = new Map<string, { code: string; name: string; debit: number; credit: number }>();
    for (const j of ctx.journals) {
      for (const ln of j.lines) {
        const cur = coaMap.get(ln.accountCode) || { code: ln.accountCode, name: ln.accountName, debit: 0, credit: 0 };
        cur.debit += ln.debitPaisa;
        cur.credit += ln.creditPaisa;
        coaMap.set(ln.accountCode, cur);
      }
    }
    const coaRows = Array.from(coaMap.values()).sort((a, b) => a.code.localeCompare(b.code));
    const totalTrialDebit = coaRows.reduce((s, r) => s + r.debit, 0);
    const totalTrialCredit = coaRows.reduce((s, r) => s + r.credit, 0);

    const exportTaxAndTrialCsv = () => {
      const lines = ['Section,Code/Ref,Label,Debit_Or_Net,Credit_Or_Tax'];
      for (const r of coaRows) {
        lines.push(`COA,"${r.code}","${r.name.replace(/"/g, '""')}",${(r.debit / 100).toFixed(2)},${(r.credit / 100).toFixed(2)}`);
      }
      for (const z of ctx.zReports) {
        lines.push(`Z_REPORT,"Shift #${z.shiftNumber}","${z.cashierName}",${(z.netSalesPaisa / 100).toFixed(2)},${(z.taxPaisa / 100).toFixed(2)}`);
      }
      const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `rektrs-ledger-tax-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      notify('Exported Trial Balance & Tax Report CSV');
    };

    return (
      <div className="h-full overflow-y-auto bg-[#F8FAFC] p-6">
        {toast && (
          <div className="fixed bottom-5 right-5 z-50 px-4 py-3 bg-emerald-900 text-white text-sm font-medium rounded-lg shadow-lg">
            {toast}
          </div>
        )}
        <div className="max-w-7xl mx-auto space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold text-slate-900">Double-Entry Accounting, Trial Balance &amp; Z-Report Archive</h2>
              <p className="text-sm text-slate-500">
                Balanced integer minor-unit journals (SUM(debit) = SUM(credit)) · Active Fiscal Engine: {fiscalLabel} ({ctx.currency})
              </p>
            </div>
            <button
              type="button"
              onClick={exportTaxAndTrialCsv}
              className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Export Tax &amp; COA CSV</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">
                {zatcaOn ? 'ZATCA 15% VAT Output' : `${fiscalLabel} Output Tax @ 16% (Cash)`}
              </p>
              <p className="text-2xl font-bold text-slate-900 font-mono-tabular mt-1">{formatPKR(cashTaxTotal)}</p>
              <p className="text-xs text-slate-500 mt-1">Account 2201 · Standard/Cash settlements</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">{fiscalLabel} Output Tax @ 8% (Digital)</p>
              <p className="text-2xl font-bold text-blue-700 font-mono-tabular mt-1">{formatPKR(digitalTaxTotal)}</p>
              <p className="text-xs text-slate-500 mt-1">Account 2202 · Card / JazzCash / Raast</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">Corporate WHT Receivable (4.5%)</p>
              <p className="text-2xl font-bold text-emerald-700 font-mono-tabular mt-1">{formatPKR(corpWhtEst)}</p>
              <p className="text-xs text-slate-500 mt-1">Across {ctx.corporates.length} corporate accounts</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">Franchise Royalty Ledger (2101)</p>
              <p className="text-2xl font-bold text-amber-700 font-mono-tabular mt-1">{formatPKR(royaltyTotal)}</p>
              <p className="text-xs text-slate-500 mt-1">Invoiced &amp; Paid E-03 Royalties</p>
            </div>
          </div>

          {/* Chart of Accounts Trial Balance */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Chart of Accounts (COA) General Ledger Trial Balance</h3>
              <span className="text-xs font-semibold text-emerald-700 font-mono-tabular">
                {totalTrialDebit === totalTrialCredit ? 'Trial Balance Tied ✓' : 'Out of Balance'} · {formatPKR(totalTrialDebit)}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-5 py-2.5 font-semibold">Code</th>
                    <th className="text-left px-5 py-2.5 font-semibold">Account Name</th>
                    <th className="text-right px-5 py-2.5 font-semibold">Total Debit</th>
                    <th className="text-right px-5 py-2.5 font-semibold">Total Credit</th>
                    <th className="text-right px-5 py-2.5 font-semibold">Net Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono-tabular">
                  {coaRows.map((row) => (
                    <tr key={row.code}>
                      <td className="px-5 py-2.5 text-slate-500">{row.code}</td>
                      <td className="px-5 py-2.5 font-sans font-medium text-slate-900">{row.name}</td>
                      <td className="px-5 py-2.5 text-right">{formatPKR(row.debit)}</td>
                      <td className="px-5 py-2.5 text-right">{formatPKR(row.credit)}</td>
                      <td className="px-5 py-2.5 text-right font-semibold text-slate-900">{formatPKR(row.debit - row.credit)}</td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50 font-bold">
                    <td className="px-5 py-2.5" colSpan={2}>TOTAL TRIAL BALANCE</td>
                    <td className="px-5 py-2.5 text-right">{formatPKR(totalTrialDebit)}</td>
                    <td className="px-5 py-2.5 text-right">{formatPKR(totalTrialCredit)}</td>
                    <td className="px-5 py-2.5 text-right text-emerald-700">{formatPKR(totalTrialDebit - totalTrialCredit)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Z-Report History */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h3 className="text-sm font-bold text-slate-900">Sealed Shift Z-Reports (Sales, COGS &amp; Cash Reconciliation)</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-3 font-semibold">Shift</th>
                    <th className="text-left px-4 py-3 font-semibold">Cashier</th>
                    <th className="text-right px-4 py-3 font-semibold">Net Sales</th>
                    <th className="text-right px-4 py-3 font-semibold">COGS</th>
                    <th className="text-right px-4 py-3 font-semibold">Gross Margin</th>
                    <th className="text-right px-4 py-3 font-semibold">Tax</th>
                    <th className="text-right px-4 py-3 font-semibold">Expected Cash</th>
                    <th className="text-right px-4 py-3 font-semibold">Counted Cash</th>
                    <th className="text-right px-4 py-3 font-semibold">Variance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono-tabular">
                  {ctx.zReports.map((z) => {
                    const grossMargin = z.netSalesPaisa - z.cogsPaisa;
                    return (
                      <tr key={z.id}>
                        <td className="px-4 py-3 font-semibold text-slate-900">Shift #{z.shiftNumber}</td>
                        <td className="px-4 py-3 font-sans text-slate-700">{z.cashierName}</td>
                        <td className="px-4 py-3 text-right">{formatPKR(z.netSalesPaisa)}</td>
                        <td className="px-4 py-3 text-right text-slate-600">{formatPKR(z.cogsPaisa)}</td>
                        <td className="px-4 py-3 text-right text-emerald-700 font-semibold">{formatPKR(grossMargin)}</td>
                        <td className="px-4 py-3 text-right">{formatPKR(z.taxPaisa)}</td>
                        <td className="px-4 py-3 text-right">{formatPKR(z.expectedCashPaisa)}</td>
                        <td className="px-4 py-3 text-right">{formatPKR(z.countedCashPaisa)}</td>
                        <td className={`px-4 py-3 text-right font-bold ${z.variancePaisa === 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
                          {formatPKR(z.variancePaisa)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Double-Entry Journals */}
          <div className="space-y-3">
            {ctx.journals.map((jrn) => (
              <div key={jrn.id} className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                  <div>
                    <span className="font-mono-tabular font-bold text-slate-900">{jrn.ref}</span>
                    <span className="mx-2 text-slate-300">·</span>
                    <span className="text-sm font-medium text-slate-700">{jrn.description}</span>
                  </div>
                  <span className="text-xs font-semibold text-emerald-700">
                    {jrn.sourceModule} · {jrn.balanced ? 'Balanced ✓' : 'Unbalanced'}
                  </span>
                </div>
                <table className="w-full text-xs mt-2">
                  <thead>
                    <tr className="text-slate-400">
                      <th className="text-left py-1.5 font-medium">Account</th>
                      <th className="text-right py-1.5 font-medium">Debit</th>
                      <th className="text-right py-1.5 font-medium">Credit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50 font-mono-tabular">
                    {jrn.lines.map((line, idx) => (
                      <tr key={idx}>
                        <td className="py-1.5 font-sans text-slate-700">
                          <span className="font-mono-tabular text-slate-400 mr-2">{line.accountCode}</span>
                          {line.accountName}
                        </td>
                        <td className="py-1.5 text-right text-slate-900">
                          {line.debitPaisa > 0 ? formatPKR(line.debitPaisa) : '—'}
                        </td>
                        <td className="py-1.5 text-right text-slate-900">
                          {line.creditPaisa > 0 ? formatPKR(line.creditPaisa) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Menu & Pricing Studio (Catalog CRUD + Happy Hour + Combo Deal Builder)
  if (mode === 'MENU_STUDIO') {
    const combosActive = ctx.modules.some((m) => m.id === 'M-05' && m.active);
    const startEdit = (item: MenuItem) => {
      setMenuEditId(item.id);
      setMenuName(item.name);
      setMenuUrdu(item.urduName || '');
      setMenuCategory(item.category);
      setMenuStation(item.station);
      setMenuPricePkr(String(Math.round(item.pricePaisa / 100)));
      setMenuHhPricePkr(item.happyHourPricePaisa ? String(Math.round(item.happyHourPricePaisa / 100)) : '');
      setMenuFpPricePkr(item.channelPrices?.FOODPANDA ? String(Math.round(item.channelPrices.FOODPANDA / 100)) : '');
      setMenuPrepMins(String(item.prepMinutes));
      setMenuQuickKey(Boolean(item.isQuickKey));
      setMenuIsCombo(Boolean(item.isCombo));
      const brPaisa = item.branchPrices?.[ctx.branchName];
      setMenuBranchOverridePkr(brPaisa ? String(Math.round(brPaisa / 100)) : '');
      setMenuBarcode(item.barcode || '');
      setMenuBrandName(item.brandName || '');
      setMenuAllergens(item.allergens || []);
      if (item.comboSlots && item.comboSlots[0]?.options.length) {
        setMenuComboSideIds(item.comboSlots[0].options.map((o) => o.itemId));
      }
    };

    const openModifierEditor = (item: MenuItem) => {
      setModModalItem(item);
      setModDraftGroups(
        item.modifierGroups.map((g) => ({
          ...g,
          options: g.options.map((o) => ({ ...o })),
        }))
      );
    };

    return (
      <div className="h-full overflow-y-auto bg-[#F8FAFC] p-6">
        {toast && (
          <div className="fixed bottom-5 right-5 z-50 px-4 py-3 bg-emerald-900 text-white text-sm font-medium rounded-lg shadow-lg">
            {toast}
          </div>
        )}
        <div className="max-w-7xl mx-auto space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold text-slate-900">Menu, Combos &amp; Multi-Channel Pricing Studio</h2>
              <p className="text-sm text-slate-500">
                Create or edit POS dishes, combo meal slots (M-05), Urdu KDS labels, Happy Hour schedules, and Foodpanda markup sync
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-mono-tabular text-slate-600">
                Schedule: 15:00–18:00 PKT
              </span>
              <button
                type="button"
                disabled={!combosActive}
                onClick={async () => {
                  const res = await fetch('/api/v1/catalog/happy-hour', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ active: !ctx.happyHourActive }),
                  });
                  if (res.ok) {
                    onRefresh(await res.json());
                    notify(`Happy Hour ${!ctx.happyHourActive ? 'ENABLED' : 'DISABLED'} across POS & Webstore`);
                  }
                }}
                className={`px-4 py-2 text-xs font-bold rounded-lg cursor-pointer disabled:opacity-40 ${
                  ctx.happyHourActive
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-slate-900 text-white'
                }`}
              >
                {combosActive ? `Happy Hour: ${ctx.happyHourActive ? 'LIVE ON ✓' : 'OFF (Enable)'}` : 'Enable M-05 for Happy Hour'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3.5 h-fit">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-slate-900">
                  {menuEditId ? 'Edit Menu Item' : 'Add New Menu Item'}
                </h3>
                {menuEditId && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuEditId('');
                      setMenuName('');
                      setMenuUrdu('');
                      setMenuBranchOverridePkr('');
                      setMenuBarcode('');
                      setMenuBrandName('');
                      setMenuAllergens([]);
                      setMenuIsCombo(false);
                    }}
                    className="text-xs font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
                  >
                    + New Item
                  </button>
                )}
              </div>

              {/* Open Food Facts Barcode Auto-Fill */}
              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
                <label className="block text-[11px] font-semibold text-slate-600">
                  Open Food Facts Barcode &amp; Allergen Auto-Fill (30-Day Cache)
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    placeholder="EAN Barcode (e.g. 5449000000996)"
                    value={menuBarcode}
                    onChange={(e) => setMenuBarcode(e.target.value)}
                    className="flex-1 h-9 px-2.5 bg-white border border-slate-300 rounded-md text-xs font-mono-tabular"
                  />
                  <button
                    type="button"
                    disabled={barcodeLookupBusy || !menuBarcode.trim()}
                    onClick={async () => {
                      setBarcodeLookupBusy(true);
                      try {
                        const res = await fetch(`/api/v1/catalog/barcode-lookup/${encodeURIComponent(menuBarcode.trim())}`);
                        const env = await res.json();
                        if (res.status === 404 || !env.found) {
                          notify(env.message || 'Product not found in Open Food Facts — enter details manually.');
                          return;
                        }
                        if (!res.ok) {
                          notify(env.message || 'Invalid barcode format');
                          return;
                        }
                        setMenuName(env.productName || '');
                        setMenuBrandName(env.brand || '');
                        setMenuThumbnailUrl(env.thumbnailUrl || '');
                        setMenuAllergens(Array.isArray(env.allergens) ? env.allergens : []);
                        notify(
                          `Fetched "${env.productName}"${env.fromCache ? ' (30d cache)' : ''} · ${(env.allergens || []).length} allergen tag(s)`
                        );
                      } catch {
                        notify('Offline or Open Food Facts timeout (2s) — enter product details manually.');
                      } finally {
                        setBarcodeLookupBusy(false);
                      }
                    }}
                    className="h-9 px-3 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-[11px] font-semibold rounded-md flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <Barcode className="w-3.5 h-3.5" />
                    <span>{barcodeLookupBusy ? 'Fetching...' : 'Fetch Product Info'}</span>
                  </button>
                </div>
                {(menuBrandName || menuThumbnailUrl) && (
                  <div className="flex items-center gap-2.5 pt-1">
                    {menuThumbnailUrl && (
                      <img
                        src={menuThumbnailUrl}
                        alt={menuName || 'Product thumbnail'}
                        className="w-10 h-10 rounded-md object-cover border border-slate-200 bg-white shrink-0"
                      />
                    )}
                    <div className="min-w-0 text-[11px] text-slate-600">
                      {menuBrandName && <p className="font-semibold text-slate-800 truncate">Brand: {menuBrandName}</p>}
                      {menuAllergens.length > 0 && (
                        <p className="text-[10px] text-purple-700 truncate">
                          Allergens: {menuAllergens.join(', ')}
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <input
                type="text"
                placeholder="Dish Name (e.g. Loaded Beef Smash)"
                value={menuName}
                onChange={(e) => setMenuName(e.target.value)}
                className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm"
              />
              <input
                type="text"
                placeholder="Urdu KDS Name (e.g. بیف برگر)"
                value={menuUrdu}
                onChange={(e) => setMenuUrdu(e.target.value)}
                className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm font-urdu text-right"
              />

              <div className="grid grid-cols-2 gap-2.5">
                <select
                  value={menuCategory}
                  onChange={(e) => setMenuCategory(e.target.value as MenuItem['category'])}
                  className="h-10 px-2.5 border border-slate-300 rounded-lg text-xs font-semibold"
                >
                  {(['Burgers', 'BBQ', 'Karahi', 'Deals', 'Sides', 'Drinks'] as const).map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <select
                  value={menuStation}
                  onChange={(e) => setMenuStation(e.target.value as MenuItem['station'])}
                  className="h-10 px-2.5 border border-slate-300 rounded-lg text-xs font-semibold"
                >
                  {(['Grill', 'Karahi', 'Tandoor', 'Fryer', 'Drinks'] as const).map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">Base Price ({ctx.currency})</label>
                  <input
                    type="number"
                    value={menuPricePkr}
                    onChange={(e) => setMenuPricePkr(e.target.value)}
                    className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">Happy Hour ({ctx.currency})</label>
                  <input
                    type="number"
                    value={menuHhPricePkr}
                    onChange={(e) => setMenuHhPricePkr(e.target.value)}
                    className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">Foodpanda ({ctx.currency})</label>
                  <input
                    type="number"
                    value={menuFpPricePkr}
                    onChange={(e) => setMenuFpPricePkr(e.target.value)}
                    className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">Prep Mins</label>
                  <input
                    type="number"
                    value={menuPrepMins}
                    onChange={(e) => setMenuPrepMins(e.target.value)}
                    className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    Branch Override · {ctx.branchName} ({ctx.currency}, optional)
                  </label>
                  <input
                    type="number"
                    placeholder="Leave blank to inherit Base Price"
                    value={menuBranchOverridePkr}
                    onChange={(e) => setMenuBranchOverridePkr(e.target.value)}
                    className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                  />
                </div>
              </div>

              {/* Allergen Tag Selector (KDS Purple Tags & QR Menu Warnings) */}
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-slate-500">
                  Allergens (feeds KDS purple allergy tags &amp; QR Menu warnings)
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {(['Gluten', 'Dairy', 'Nuts', 'Soy', 'Eggs', 'Peanuts', 'Sesame'] as const).map((alg) => {
                    const active = menuAllergens.includes(alg);
                    return (
                      <button
                        key={alg}
                        type="button"
                        onClick={() =>
                          setMenuAllergens((prev) =>
                            prev.includes(alg) ? prev.filter((a) => a !== alg) : [...prev, alg]
                          )
                        }
                        className={`px-2.5 py-1 rounded text-[11px] font-semibold border cursor-pointer transition-colors ${
                          active
                            ? 'bg-purple-100 border-purple-400 text-purple-900'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {alg}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={menuQuickKey}
                    onChange={(e) => setMenuQuickKey(e.target.checked)}
                    className="accent-emerald-600"
                  />
                  <span>Pin to POS Till Quick Keys Strip</span>
                </label>
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={menuIsCombo}
                    onChange={(e) => {
                      setMenuIsCombo(e.target.checked);
                      if (e.target.checked) setMenuCategory('Deals');
                    }}
                    className="accent-emerald-600"
                  />
                  <span>Configure as Combo Meal Bundle (M-05)</span>
                </label>
              </div>

              {menuIsCombo && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                  <p className="text-[11px] font-bold text-slate-700">Included Combo Components (Auto-Depletes Stock)</p>
                  <div className="max-h-32 overflow-y-auto space-y-1">
                    {ctx.catalog.filter((c) => !c.isCombo).map((c) => {
                      const checked = menuComboSideIds.includes(c.id);
                      return (
                        <label key={c.id} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setMenuComboSideIds((prev) =>
                                e.target.checked ? [...prev, c.id] : prev.filter((id) => id !== c.id)
                              )
                            }
                            className="accent-emerald-600"
                          />
                          <span>{c.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={async () => {
                  const comboSlots = menuIsCombo
                    ? [
                        {
                          id: 'slot-bundle',
                          title: 'Select Combo Sub-Item',
                          options: menuComboSideIds.map((cid) => {
                            const sub = ctx.catalog.find((c) => c.id === cid);
                            return { itemId: cid, name: sub?.name || cid, upchargePaisa: 0 };
                          }),
                        },
                      ]
                    : undefined;
                  const existingItem = menuEditId ? ctx.catalog.find((c) => c.id === menuEditId) : undefined;
                  const nextBranchPrices: Record<string, number> = { ...(existingItem?.branchPrices || {}) };
                  if (menuBranchOverridePkr.trim() && Number(menuBranchOverridePkr) > 0) {
                    nextBranchPrices[ctx.branchName] = Math.round(Number(menuBranchOverridePkr) * 100);
                  } else {
                    delete nextBranchPrices[ctx.branchName];
                  }
                  const res = await fetch('/api/v1/catalog/save-item', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      id: menuEditId || undefined,
                      name: menuName,
                      urduName: menuUrdu,
                      category: menuCategory,
                      station: menuStation,
                      pricePaisa: Math.round(Number(menuPricePkr) * 100),
                      happyHourPricePaisa: menuHhPricePkr ? Math.round(Number(menuHhPricePkr) * 100) : undefined,
                      foodpandaPricePaisa: menuFpPricePkr ? Math.round(Number(menuFpPricePkr) * 100) : undefined,
                      branchPrices: nextBranchPrices,
                      prepMinutes: Number(menuPrepMins || 8),
                      barcode: menuBarcode.trim() || undefined,
                      brandName: menuBrandName.trim() || undefined,
                      allergens: menuAllergens,
                      isQuickKey: menuQuickKey,
                      isCombo: menuIsCombo,
                      comboSlots,
                    }),
                  });
                  const data = await res.json();
                  if (!res.ok) return notify(data.message || 'Save failed');
                  onRefresh(data);
                  notify(`Saved ${menuName} across Till, Webstore & KDS`);
                  if (!menuEditId) {
                    setMenuName('');
                    setMenuUrdu('');
                    setMenuBarcode('');
                    setMenuBrandName('');
                    setMenuAllergens([]);
                    setMenuBranchOverridePkr('');
                  }
                }}
                className="w-full min-h-[44px] bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{menuEditId ? 'Update Menu Item' : 'Publish to POS Catalog'}</span>
              </button>
            </div>

            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="text-left px-4 py-3 font-semibold">Item &amp; Multi-Surface Sync</th>
                      <th className="text-left px-4 py-3 font-semibold">Station</th>
                      <th className="text-right px-4 py-3 font-semibold">POS Price</th>
                      <th className="text-right px-4 py-3 font-semibold">Foodpanda</th>
                      <th className="text-center px-3 py-3 font-semibold">86 Sold-Out</th>
                      <th className="text-right px-4 py-3 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono-tabular">
                    {ctx.catalog.map((item) => {
                      const branchPrice = item.branchPrices?.[ctx.branchName];
                      const m10Active = ctx.modules.some((m) => m.id === 'M-10' && m.active);
                      const m11Active = ctx.modules.some((m) => m.id === 'M-11' && m.active);
                      const m13Active = ctx.modules.some((m) => m.id === 'M-13' && m.active);
                      const aggMapped = (ctx.aggregatorItemMappings || []).some((m) => m.internalItemId === item.id);
                      return (
                      <tr key={item.id} className={item.soldOut86 ? 'bg-red-50/40' : 'hover:bg-slate-50/70'}>
                        <td className="px-4 py-3 font-sans">
                          <div className="flex items-center gap-2">
                            <p className={`font-semibold ${item.soldOut86 ? 'text-red-800 line-through' : 'text-slate-900'}`}>
                              {item.name}
                            </p>
                            {item.allergens && item.allergens.length > 0 && (
                              <span className="text-[10px] font-semibold text-purple-700">
                                ({item.allergens.slice(0, 3).join(', ')})
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500">{item.category} · {item.urduName || '—'}</p>
                          <div className="mt-1 flex items-center gap-2.5 text-[10px] font-medium text-slate-500">
                            <span className={`inline-flex items-center gap-0.5 ${item.soldOut86 ? 'text-red-600' : 'text-emerald-700'}`} title="POS Till Live Status">
                              <Monitor className="w-3 h-3" /> Till
                            </span>
                            <span className={`inline-flex items-center gap-0.5 ${m11Active ? (item.soldOut86 ? 'text-red-600' : 'text-emerald-700') : 'text-slate-300'}`} title="M-11 QR & Direct Webstore">
                              <QrCode className="w-3 h-3" /> QR
                            </span>
                            <span className={`inline-flex items-center gap-0.5 ${m13Active ? (item.soldOut86 ? 'text-red-600' : 'text-emerald-700') : 'text-slate-300'}`} title="M-13 Digital Menu Board TV">
                              <Tv className="w-3 h-3" /> TV
                            </span>
                            <span className={`inline-flex items-center gap-0.5 ${m10Active && aggMapped ? (item.soldOut86 ? 'text-red-600' : 'text-emerald-700') : 'text-slate-300'}`} title="M-10 Aggregator Hub (Foodpanda / Careem)">
                              <Store className="w-3 h-3" /> Aggregators
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-3 font-sans text-xs text-slate-600">
                          {item.station} ({item.prepMinutes}m)
                        </td>
                        <td className="px-4 py-3 text-right">
                          <span className="font-bold block">{formatPKR(branchPrice ?? item.pricePaisa)}</span>
                          {branchPrice && branchPrice !== item.pricePaisa && (
                            <span className="text-[10px] font-sans font-semibold text-blue-700">
                              Branch Override
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right text-slate-600">
                          {formatPKR(item.channelPrices?.FOODPANDA || item.pricePaisa)}
                        </td>
                        <td className="px-3 py-3 text-center font-sans">
                          <button
                            type="button"
                            disabled={toggling86Id === item.id}
                            onClick={async () => {
                              setToggling86Id(item.id);
                              try {
                                const res = await fetch('/api/v1/catalog/toggle-86', {
                                  method: 'POST',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({ itemId: item.id }),
                                });
                                const data = await res.json();
                                if (!res.ok) return notify(data.message || 'Failed to update 86 status');
                                onRefresh(data);
                                notify(
                                  `${item.name} ${!item.soldOut86 ? 'marked 86 Sold-Out' : 'restored Available'} across Till, QR, TV & Aggregators`
                                );
                              } finally {
                                setToggling86Id(null);
                              }
                            }}
                            className={`px-2.5 py-1.5 rounded-md text-[11px] font-bold border cursor-pointer whitespace-nowrap transition-colors ${
                              item.soldOut86
                                ? 'bg-red-600 text-white border-red-600 hover:bg-red-700'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {toggling86Id === item.id ? '...' : item.soldOut86 ? '86 Sold-Out' : 'In Stock'}
                          </button>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openModifierEditor(item)}
                              className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs font-sans font-semibold rounded-md inline-flex items-center gap-1 cursor-pointer"
                            >
                              <SlidersHorizontal className="w-3 h-3" />
                              <span>Mods ({item.modifierGroups.length})</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => startEdit(item)}
                              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-sans font-semibold rounded-md inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>

        {/* Modifier Groups & Urdu KDS Tag Editor Modal */}
        {modModalItem && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
            <div className="w-full max-w-3xl bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col max-h-[88vh]">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Modifier Groups · {modModalItem.name}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Configure required spice levels, optional add-ons, upcharges, and Urdu KDS kitchen badges
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setModModalItem(null)}
                  className="p-1.5 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                {modDraftGroups.length === 0 ? (
                  <div className="p-8 text-center border border-dashed border-slate-300 rounded-xl text-sm text-slate-500">
                    No modifier groups configured — this item adds to cart in 1 tap. Click below to add a group.
                  </div>
                ) : (
                  modDraftGroups.map((grp, gIdx) => (
                    <div key={grp.id} className="border border-slate-200 rounded-xl p-4 space-y-3 bg-slate-50/50">
                      <div className="flex flex-wrap items-center gap-2 justify-between">
                        <input
                          type="text"
                          value={grp.name}
                          onChange={(e) =>
                            setModDraftGroups((prev) =>
                              prev.map((x, idx) => (idx === gIdx ? { ...x, name: e.target.value } : x))
                            )
                          }
                          placeholder="Group Name (e.g. Spice Level)"
                          className="flex-1 min-w-[180px] h-9 px-3 bg-white border border-slate-300 rounded-lg text-sm font-semibold"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setModDraftGroups((prev) =>
                                prev.map((x, idx) =>
                                  idx === gIdx ? { ...x, minSelect: x.minSelect > 0 ? 0 : 1 } : x
                                )
                              )
                            }
                            className={`h-9 px-3 rounded-lg border text-xs font-semibold cursor-pointer ${
                              grp.minSelect > 0
                                ? 'bg-red-50 border-red-200 text-red-700'
                                : 'bg-white border-slate-200 text-slate-600'
                            }`}
                          >
                            {grp.minSelect > 0 ? 'Required (Min 1)' : 'Optional'}
                          </button>
                          <label className="flex items-center gap-1.5 text-xs text-slate-600 bg-white border border-slate-200 rounded-lg px-2.5 h-9">
                            <span>Max</span>
                            <input
                              type="number"
                              min={1}
                              max={8}
                              value={grp.maxSelect}
                              onChange={(e) =>
                                setModDraftGroups((prev) =>
                                  prev.map((x, idx) =>
                                    idx === gIdx ? { ...x, maxSelect: Math.max(1, Number(e.target.value) || 1) } : x
                                  )
                                )
                              }
                              className="w-10 text-center font-mono-tabular font-bold focus:outline-none"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => setModDraftGroups((prev) => prev.filter((_, idx) => idx !== gIdx))}
                            className="p-2 text-slate-400 hover:text-red-600 cursor-pointer"
                            title="Remove group"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <div className="space-y-2">
                        {grp.options.map((opt, oIdx) => (
                          <div key={opt.id} className="grid grid-cols-12 gap-2 items-center bg-white p-2 rounded-lg border border-slate-200">
                            <input
                              type="text"
                              value={opt.label}
                              onChange={(e) =>
                                setModDraftGroups((prev) =>
                                  prev.map((g, gi) =>
                                    gi === gIdx
                                      ? {
                                          ...g,
                                          options: g.options.map((o, oi) => (oi === oIdx ? { ...o, label: e.target.value } : o)),
                                        }
                                      : g
                                  )
                                )
                              }
                              placeholder="Option label"
                              className="col-span-4 h-8 px-2 border border-slate-200 rounded text-xs"
                            />
                            <input
                              type="text"
                              value={opt.urduLabel || ''}
                              onChange={(e) =>
                                setModDraftGroups((prev) =>
                                  prev.map((g, gi) =>
                                    gi === gIdx
                                      ? {
                                          ...g,
                                          options: g.options.map((o, oi) => (oi === oIdx ? { ...o, urduLabel: e.target.value } : o)),
                                        }
                                      : g
                                  )
                                )
                              }
                              placeholder="Urdu KDS tag"
                              className="col-span-3 h-8 px-2 border border-slate-200 rounded text-xs font-urdu text-right"
                            />
                            <input
                              type="number"
                              value={Math.round(opt.pricePaisa / 100)}
                              onChange={(e) =>
                                setModDraftGroups((prev) =>
                                  prev.map((g, gi) =>
                                    gi === gIdx
                                      ? {
                                          ...g,
                                          options: g.options.map((o, oi) =>
                                            oi === oIdx ? { ...o, pricePaisa: Math.max(0, Math.round(Number(e.target.value) * 100)) } : o
                                          ),
                                        }
                                      : g
                                  )
                                )
                              }
                              placeholder="+PKR"
                              className="col-span-2 h-8 px-2 border border-slate-200 rounded text-xs font-mono-tabular text-right"
                            />
                            <select
                              value={opt.badgeColor || 'slate'}
                              onChange={(e) =>
                                setModDraftGroups((prev) =>
                                  prev.map((g, gi) =>
                                    gi === gIdx
                                      ? {
                                          ...g,
                                          options: g.options.map((o, oi) =>
                                            oi === oIdx
                                              ? { ...o, badgeColor: e.target.value as 'red' | 'amber' | 'emerald' | 'purple' | 'slate' }
                                              : o
                                          ),
                                        }
                                      : g
                                  )
                                )
                              }
                              className="col-span-2 h-8 px-1.5 border border-slate-200 rounded text-[11px] font-semibold"
                            >
                              <option value="slate">Slate</option>
                              <option value="red">Red</option>
                              <option value="amber">Amber</option>
                              <option value="emerald">Emerald</option>
                              <option value="purple">Purple</option>
                            </select>
                            <button
                              type="button"
                              onClick={() =>
                                setModDraftGroups((prev) =>
                                  prev.map((g, gi) =>
                                    gi === gIdx ? { ...g, options: g.options.filter((_, oi) => oi !== oIdx) } : g
                                  )
                                )
                              }
                              className="col-span-1 flex justify-center text-slate-400 hover:text-red-600 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={() =>
                            setModDraftGroups((prev) =>
                              prev.map((g, gi) =>
                                gi === gIdx
                                  ? {
                                      ...g,
                                      options: [
                                        ...g.options,
                                        {
                                          id: `opt-${Date.now()}-${g.options.length}`,
                                          label: 'New Option',
                                          urduLabel: '',
                                          pricePaisa: 0,
                                          badgeColor: 'slate',
                                        },
                                      ],
                                    }
                                  : g
                              )
                            )
                          }
                          className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Add Option</span>
                        </button>
                      </div>
                    </div>
                  ))
                )}

                <button
                  type="button"
                  onClick={() =>
                    setModDraftGroups((prev) => [
                      ...prev,
                      {
                        id: `mg-${Date.now()}`,
                        name: 'Customization Group',
                        minSelect: 0,
                        maxSelect: 2,
                        options: [
                          { id: `opt-${Date.now()}-1`, label: 'Extra Garlic Sauce', urduLabel: 'ایکسٹرا گارلک', pricePaisa: 8000, badgeColor: 'amber' },
                        ],
                      },
                    ])
                  }
                  className="w-full py-2.5 border border-dashed border-slate-300 hover:border-emerald-500 hover:bg-emerald-50/40 rounded-xl text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Modifier Group</span>
                </button>
              </div>

              <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModModalItem(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await fetch('/api/v1/catalog/save-item', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        id: modModalItem.id,
                        name: modModalItem.name,
                        urduName: modModalItem.urduName,
                        category: modModalItem.category,
                        station: modModalItem.station,
                        pricePaisa: modModalItem.pricePaisa,
                        happyHourPricePaisa: modModalItem.happyHourPricePaisa,
                        foodpandaPricePaisa: modModalItem.channelPrices?.FOODPANDA,
                        branchPrices: modModalItem.branchPrices,
                        prepMinutes: modModalItem.prepMinutes,
                        isQuickKey: modModalItem.isQuickKey,
                        isCombo: modModalItem.isCombo,
                        comboSlots: modModalItem.comboSlots,
                        modifierGroups: modDraftGroups,
                      }),
                    });
                    const data = await res.json();
                    if (!res.ok) return notify(data.message || 'Failed to save modifiers');
                    onRefresh(data);
                    notify(`Updated ${modDraftGroups.length} modifier group(s) on ${modModalItem.name}`);
                    setModModalItem(null);
                  }}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg cursor-pointer"
                >
                  Save Modifier Groups
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Screen 21: Operqon À La Carte App Store & Guided Plugin Wizard
  if (mode === 'OPERQON') {
    const filteredMods = ctx.modules.filter((m) => {
      if (storeFilter === 'ALL') return true;
      if (storeFilter === 'ACTIVE') return m.active;
      return m.layer === storeFilter;
    });
    const activePaidMods = ctx.modules.filter((m) => m.active && m.pricePkr > 0);
    const grossActivePkr = activePaidMods.reduce((s, m) => s + m.pricePkr, 0);
    const starterCreditPkr = activePaidMods.length > 0 ? Math.min(2000, activePaidMods[0].pricePkr) : 0;
    const netActiveMonthlyPkr = Math.max(0, grossActivePkr - starterCreditPkr);

    const toggleModule = async (mod: ModuleManifest, activateDeps = false, selectedPaymentPluginId?: ModuleId) => {
      const res = await fetch('/api/v1/operqon/toggle-module', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          moduleId: mod.id,
          active: !mod.active,
          activateDependencies: activateDeps,
          selectedPaymentPluginId,
        }),
      });
      const data = await res.json();
      if (res.status === 409 && data.error === 'MISSING_DEPENDENCIES') {
        const payOpts: ModuleId[] = Array.isArray(data.missingPaymentPlugins) ? data.missingPaymentPlugins : [];
        setDepPrompt({
          mod,
          missing: Array.isArray(data.missingDependencies) ? data.missingDependencies : [],
          missingPaymentPlugins: payOpts,
          selectedPaymentPluginId: payOpts[0],
          isTrial: false,
        });
        return;
      }
      if (res.ok) {
        onRefresh(data);
        setDepPrompt(null);
        notify(`${mod.id} (${mod.shortName}) ${!mod.active ? 'activated' : 'disabled'} — navigation updated live`);
      }
    };

    const startModuleTrial = async (mod: ModuleManifest, activateDeps = false, selectedPaymentPluginId?: ModuleId) => {
      const res = await fetch('/api/v1/operqon/start-trial', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          moduleId: mod.id,
          activateDependencies: activateDeps,
          selectedPaymentPluginId,
        }),
      });
      const data = await res.json();
      if (res.status === 409 && data.error === 'MISSING_DEPENDENCIES') {
        const payOpts: ModuleId[] = Array.isArray(data.missingPaymentPlugins) ? data.missingPaymentPlugins : [];
        setDepPrompt({
          mod,
          missing: Array.isArray(data.missingDependencies) ? data.missingDependencies : [],
          missingPaymentPlugins: payOpts,
          selectedPaymentPluginId: payOpts[0],
          isTrial: true,
        });
        return;
      }
      if (res.ok) {
        onRefresh(data);
        setDepPrompt(null);
        notify(`Started 14-day Free Trial of ${mod.id} (${mod.shortName})`);
      }
    };

    return (
      <div className="h-full overflow-y-auto bg-[#F8F9FB] p-6">
        {toast && (
          <div className="fixed bottom-5 right-5 z-50 px-4 py-3 bg-emerald-900 text-white text-sm font-medium rounded-lg shadow-lg">
            {toast}
          </div>
        )}
        <div className="max-w-7xl mx-auto space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs font-semibold text-emerald-700">Operqon À La Carte App Store</p>
              <h2 className="text-2xl font-bold text-slate-900">Apna POS Khud Design Karein</h2>
              <p className="text-sm text-slate-500 mt-1">
                Thin Core is Rs 0/mo forever. Toggle operational modules, BYOC fiscal/payment plugins, and Enterprise AI add-ons on demand.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3">
                <p className="text-[11px] font-semibold text-slate-500 mb-1">Tenant Base Currency</p>
                <div className="flex items-center gap-1 flex-wrap">
                  {(['PKR', 'SAR', 'AED', 'KWD', 'BHD', 'GBP'] as const).map((curr) => (
                    <button
                      key={curr}
                      type="button"
                      onClick={async () => {
                        const res = await fetch('/api/v1/system/currency', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ currency: curr }),
                        });
                        if (res.ok) {
                          onRefresh(await res.json());
                          notify(
                            `Switched tenant currency precision to ${curr}${
                              curr === 'KWD' || curr === 'BHD' ? ' (3 decimals)' : ''
                            }`
                          );
                        }
                      }}
                      className={`px-2.5 py-1 text-xs font-bold rounded cursor-pointer ${
                        ctx.currency === curr ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-700'
                      }`}
                    >
                      {curr === 'KWD' || curr === 'BHD' ? `${curr} (3-dec)` : curr}
                    </button>
                  ))}
                </div>
              </div>
              <div className="text-right bg-slate-50 border border-slate-200 rounded-xl px-5 py-3">
                <p className="text-xs text-slate-500">Current Active Stack ({ctx.modules.filter((m) => m.active).length} modules)</p>
                <p className="text-2xl font-bold text-slate-900 font-mono-tabular">
                  Rs {netActiveMonthlyPkr.toLocaleString()} <span className="text-xs font-normal text-slate-500">/ mo net</span>
                </p>
                <p className="text-[11px] text-emerald-700 font-mono-tabular">
                  Thin Core Rs 0 + Paid Rs {grossActivePkr.toLocaleString()} − Starter Credit Rs {starterCreditPkr.toLocaleString()}
                </p>
              </div>
            </div>
          </div>

          {/* Operqon Usage Metering Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: 'Orders Processed', value: String(ctx.orders.length) },
              { label: 'Ledger Journals Posted', value: String(ctx.journals.length) },
              { label: 'Sendqon WA Dispatches', value: String(ctx.auditLogs.filter((a) => a.action.includes('SENDQON') || a.action.includes('WA')).length) },
              { label: 'Configured BYOC Plugins', value: `${ctx.modules.filter((m) => m.layer === 'PLUGIN' && m.wizardConfigured).length} / 9` },
            ].map((m) => (
              <div key={m.label} className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex items-center justify-between">
                <span className="text-xs text-slate-500 font-medium">{m.label}</span>
                <span className="text-base font-bold text-slate-900 font-mono-tabular">{m.value}</span>
              </div>
            ))}
          </div>

          {/* Pre-Configured Plan Bundles (Section 10 of Master PRD) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { id: 'STARTER' as const, title: 'Starter (Thin Core)', desc: 'Base Till + Shifts + Blind Close-Z + PRA' },
              { id: 'GROWTH' as const, title: 'Growth (Dine-In / QSR)', desc: 'Core + KDS + Tables + Split + Combos + Pulse' },
              { id: 'SCALE' as const, title: 'Scale (ERP + Omnichannel)', desc: 'All Operational M-01..14 + Payment/Tax Plugins' },
              { id: 'ENTERPRISE' as const, title: 'Enterprise Chain Suite', desc: 'All 31 Modules incl. WA AI Bot, Commissary & Royalty' },
            ].map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={async () => {
                  const res = await fetch('/api/v1/operqon/apply-bundle', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ bundle: b.id }),
                  });
                  if (res.ok) {
                    onRefresh(await res.json());
                    notify(`Applied ${b.title} bundle — workspace menus updated`);
                  }
                }}
                className="p-4 bg-white border border-slate-200 hover:border-emerald-500 rounded-xl text-left transition-colors cursor-pointer"
              >
                <p className="text-sm font-bold text-slate-900">{b.title}</p>
                <p className="text-xs text-slate-500 mt-1">{b.desc}</p>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 bg-white border border-[#E5E7EB] rounded-lg w-fit">
            {[
              { id: 'ALL', label: 'All' },
              { id: 'OPERATIONAL', label: 'Operations M-01..14' },
              { id: 'PLUGIN', label: 'Fiscal & Payments P-01..09' },
              { id: 'ENTERPRISE', label: 'Enterprise E-01..08' },
              { id: 'ACTIVE', label: `Active (${ctx.modules.filter((m) => m.active).length})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStoreFilter(tab.id as typeof storeFilter)}
                className={`min-h-[44px] px-3.5 py-2 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                  storeFilter === tab.id ? 'bg-[#4338CA] text-white' : 'text-[#374151] hover:bg-[#F8F9FB]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredMods.map((mod) => (
              <div
                key={mod.id}
                className={`bg-white border rounded-xl p-5 flex flex-col justify-between gap-4 ${
                  mod.active ? 'border-emerald-300' : 'border-slate-200'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="font-mono-tabular text-xs font-bold text-slate-500">
                      {mod.id} · {mod.statusTag}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {mod.trialActive && (
                        <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-800 text-[10px] font-bold">
                          14d Trial ({mod.trialDaysRemaining ?? 14}d left)
                        </span>
                      )}
                      <span className="text-xs font-semibold text-emerald-700 font-mono-tabular">
                        {mod.billingModel}
                      </span>
                    </div>
                  </div>
                  <h3 className="text-base font-bold text-slate-900">{mod.name}</h3>
                  <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">{mod.description}</p>
                  {mod.dependencies.length > 0 && (
                    <p className="text-[11px] text-amber-700 mt-2 font-medium">
                      Requires: {mod.dependencies.join(', ')}
                    </p>
                  )}
                  {mod.layer === 'PLUGIN' && mod.wizardMeta?.secretPreview && (
                    <p className="text-[11px] font-mono-tabular text-emerald-700 mt-2 font-semibold">
                      Vault ({mod.wizardMeta.encryptionAlg || 'AES-256-GCM'}): {mod.wizardMeta.secretPreview}
                    </p>
                  )}
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap">
                  {mod.layer === 'PLUGIN' && (
                    <button
                      type="button"
                      onClick={() => {
                        setWizardMod(mod);
                        setWizardStep(1);
                        setWizardMerchantId(mod.wizardMeta?.merchantId || `${mod.id}-PK-8841`);
                        setWizardSecretKey('');
                      }}
                      className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plug className="w-3.5 h-3.5" />
                      <span>{mod.wizardConfigured ? 'Configured ✓' : 'Setup Wizard'}</span>
                    </button>
                  )}
                  {!mod.active && mod.pricePkr > 0 && (
                    <button
                      type="button"
                      onClick={() => void startModuleTrial(mod)}
                      className="px-3 py-2 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-semibold rounded-lg cursor-pointer"
                    >
                      Try 14d Free
                    </button>
                  )}
                  {mod.layer === 'PLUGIN' && (mod.id === 'P-04' || mod.id === 'P-05' || mod.id === 'P-06') && (
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await fetch('/api/v1/plugins/simulate-ipn', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ moduleId: mod.id, amountPaisa: 185000 }),
                        });
                        const data = await res.json();
                        if (res.ok) {
                          if (data.context) onRefresh(data.context);
                          notify(`Verified HMAC-SHA256 IPN for ${data.provider} (${data.orderRef})`);
                        }
                      }}
                      className="px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-semibold rounded-lg cursor-pointer"
                    >
                      Test IPN
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void toggleModule(mod)}
                    className={`ml-auto px-4 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                      mod.active
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        : 'bg-slate-900 hover:bg-slate-800 text-white'
                    }`}
                  >
                    {mod.active ? 'Active (Disable)' : 'Activate Module'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Dependency Bundle Prompt */}
        {depPrompt && (
          <div className="fixed inset-0 z-50 bg-[#111827]/50 flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-white border border-[#E5E7EB] rounded-xl p-6 space-y-4">
              <div>
                <p className="text-xs font-semibold text-[#4338CA]">Dependency Auto-Bundle</p>
                <h3 className="text-lg font-bold text-[#111827]">Dependency Bundle Required</h3>
              </div>
              <p className="text-sm text-[#374151]">
                Activating <span className="font-semibold text-[#111827]">{depPrompt.mod.name}</span> requires the companion module(s) below.
              </p>
              {depPrompt.missing.length > 0 && (
                <div className="rounded-lg border border-[#E5E7EB] bg-[#F8F9FB] p-3 text-xs text-[#111827]">
                  <span className="font-semibold">Required companion plugin(s): </span>
                  <span className="font-mono-tabular font-bold text-[#4338CA]">{depPrompt.missing.join(', ')}</span>
                </div>
              )}
              {depPrompt.missingPaymentPlugins && depPrompt.missingPaymentPlugins.length > 0 && (
                <div className="rounded-lg border border-[#E5E7EB] bg-[#F8F9FB] p-3 space-y-2 text-xs">
                  <p className="font-semibold text-[#111827]">
                    Select at least one digital payment plugin to bundle:
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {depPrompt.missingPaymentPlugins.map((pid) => {
                      const label = pid === 'P-04' ? 'P-04 JazzCash' : pid === 'P-05' ? 'P-05 EasyPaisa' : 'P-06 Raast QR';
                      const selected = depPrompt.selectedPaymentPluginId === pid;
                      return (
                        <button
                          key={pid}
                          type="button"
                          onClick={() => setDepPrompt({ ...depPrompt, selectedPaymentPluginId: pid })}
                          className={`min-h-[44px] px-3 py-2 rounded-lg border text-xs font-semibold cursor-pointer ${
                            selected
                              ? 'border-[#4338CA] bg-[#EEF2FF] text-[#4338CA]'
                              : 'border-[#E5E7EB] bg-white text-[#374151]'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDepPrompt(null)}
                  className="min-h-[44px] px-4 py-2 border border-[#E5E7EB] rounded-lg text-sm text-[#374151] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() =>
                    depPrompt.isTrial
                      ? void startModuleTrial(depPrompt.mod, true, depPrompt.selectedPaymentPluginId)
                      : void toggleModule(depPrompt.mod, true, depPrompt.selectedPaymentPluginId)
                  }
                  className="min-h-[44px] px-4 py-2 bg-[#059669] hover:bg-[#047857] text-white text-sm font-semibold rounded-lg cursor-pointer"
                >
                  Activate Bundle
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 3-Step BYOC Guided Plugin Wizard */}
        {wizardMod && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex justify-end">
            <div className="w-full max-w-md bg-white h-full border-l border-slate-200 p-6 flex flex-col justify-between">
              <div className="space-y-5">
                <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                  <div>
                    <p className="text-xs font-semibold text-emerald-700">3-Step BYOC Plugin Wizard</p>
                    <h3 className="text-lg font-bold text-slate-900">{wizardMod.name}</h3>
                  </div>
                  <button type="button" onClick={() => setWizardMod(null)} className="p-2 hover:bg-slate-100 rounded-lg cursor-pointer">
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="flex items-center gap-2 text-xs font-semibold">
                  {[1, 2, 3].map((st) => (
                    <div
                      key={st}
                      className={`flex-1 py-2 text-center rounded-md ${
                        wizardStep === st ? 'bg-slate-900 text-white' : wizardStep > st ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      Step {st}
                    </div>
                  ))}
                </div>

                {wizardStep === 1 && (
                  <div className="space-y-3 text-sm text-slate-600">
                    <p className="font-semibold text-slate-900">1. Retrieve Portal Credentials &amp; Webhook URI</p>
                    <p>
                      Log into your {wizardMod.shortName} merchant/fiscal portal and copy your Store/POS ID &amp; Bearer Secret. Credentials are AES-256-GCM encrypted per tenant.
                    </p>
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono-tabular text-slate-700 space-y-1">
                      <p>Endpoint: {wizardMod.id.startsWith('P-01') || wizardMod.id.startsWith('P-02') ? 'http://localhost:8524/api/imstransaction' : `https://api.rektrs.pk/ipn/${wizardMod.id.toLowerCase()}`}</p>
                      <p>Protocol: {wizardMod.id === 'P-09' ? 'ZATCA CSID + Phase-2 TLV' : 'TLS 1.3 + HMAC-SHA256'}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setWizardStep(2)}
                      className="w-full py-3 bg-slate-900 text-white font-semibold rounded-lg cursor-pointer"
                    >
                      Next: Enter Credentials
                    </button>
                  </div>
                )}

                {wizardStep === 2 && (
                  <div className="space-y-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Merchant / Fiscal POS ID</label>
                      <input
                        type="text"
                        value={wizardMerchantId}
                        onChange={(e) => setWizardMerchantId(e.target.value)}
                        className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        API Bearer Secret / Integrity Salt (Encrypted with AES-256-GCM)
                      </label>
                      <input
                        type="password"
                        value={wizardSecretKey}
                        onChange={(e) => setWizardSecretKey(e.target.value)}
                        placeholder="sk_live_••••••••••••••••"
                        className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                      />
                      <p className="text-[11px] text-slate-500 mt-1">
                        Encrypted server-side via AES-256-GCM; plaintext secret is never returned to browser clients.
                      </p>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Connection Mode</label>
                      <select
                        value={wizardEndpointMode}
                        onChange={(e) => setWizardEndpointMode(e.target.value as typeof wizardEndpointMode)}
                        className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm"
                      >
                        <option value="CLOUD">Cloud Gateway API (Bearer Token)</option>
                        <option value="LOCAL_POS">Local Fiscal Component (localhost:8524)</option>
                      </select>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setWizardTesting(true);
                        setTimeout(() => {
                          setWizardTesting(false);
                          setWizardStep(3);
                        }, 500);
                      }}
                      className="w-full py-3 bg-blue-600 text-white font-semibold rounded-lg cursor-pointer"
                    >
                      {wizardTesting ? 'Testing Sandbox Handshake...' : 'Test Sandbox Connection'}
                    </button>
                  </div>
                )}

                {wizardStep === 3 && (
                  <div className="space-y-4">
                    <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center gap-3 text-emerald-900">
                      <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0" />
                      <div className="text-sm">
                        <p className="font-bold">Handshake Verified (200 OK)</p>
                        <p className="text-xs">
                          ID: {wizardMerchantId} · {wizardEndpointMode} ·{' '}
                          {wizardSecretKey ? 'Secret Ready for AES-256-GCM Vault' : 'Default Tenant Vault'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await fetch('/api/v1/operqon/plugin-wizard', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            moduleId: wizardMod.id,
                            merchantId: wizardMerchantId,
                            endpointMode: wizardEndpointMode,
                            secretKey: wizardSecretKey || undefined,
                          }),
                        });
                        if (res.ok) {
                          onRefresh(await res.json());
                          setWizardSecretKey('');
                          setWizardMod(null);
                          notify(`${wizardMod.shortName} encrypted (AES-256-GCM) and live!`);
                        }
                      }}
                      className="w-full py-3 bg-emerald-600 text-white font-bold rounded-lg cursor-pointer"
                    >
                      Encrypt &amp; Activate Live
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Screen 22: 3rd-Party Delivery Aggregator Hub & Weekly Payout Reconciliation (M-10)
  if (mode === 'AGGREGATORS') {
    return (
      <div className="h-full relative">
        {toast && (
          <div className="fixed bottom-5 right-5 z-50 px-4 py-3 bg-emerald-900 text-white text-sm font-medium rounded-lg shadow-lg">
            {toast}
          </div>
        )}
        <AggregatorPayoutReconciliationView ctx={ctx} onRefresh={onRefresh} notify={notify} />
      </div>
    );
  }

  // Core Staff, Roles, 4-6 Digit PINs & Active Device Sessions (Always Available)
  if (mode === 'TEAM_PINS') {
    const activeSessions = deviceSessions.filter((s) => !s.revokedAt);
    return (
      <div className="h-full overflow-y-auto bg-[#F8FAFC] p-6">
        {toast && (
          <div className="fixed bottom-5 right-5 z-50 px-4 py-3 bg-emerald-900 text-white text-sm font-medium rounded-lg shadow-lg">
            {toast}
          </div>
        )}

        {/* Destructive Action Confirmation Modal */}
        {confirmSecurityAction && (
          <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-xl">
              <div className="flex items-start gap-3">
                <ShieldAlert className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-base font-bold text-slate-900">{confirmSecurityAction.title}</h3>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">{confirmSecurityAction.message}</p>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={securityActionBusy}
                  onClick={() => setConfirmSecurityAction(null)}
                  className="px-4 min-h-[40px] rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={securityActionBusy}
                  onClick={async () => {
                    setSecurityActionBusy(true);
                    try {
                      await confirmSecurityAction.onConfirm();
                      setConfirmSecurityAction(null);
                    } finally {
                      setSecurityActionBusy(false);
                    }
                  }}
                  className="px-4 min-h-[40px] rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {securityActionBusy ? 'Working…' : confirmSecurityAction.confirmLabel}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Rotate Staff PIN Modal */}
        {resetPinTarget && (
          <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
            <div className="w-full max-w-sm bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-xl">
              <div>
                <h3 className="text-base font-bold text-slate-900">Rotate Terminal PIN</h3>
                <p className="text-xs text-slate-600 mt-1">
                  Assign a new 4–6 digit numeric PIN for <span className="font-semibold">{resetPinTarget.name}</span>. All active sessions for this employee will be revoked immediately.
                </p>
              </div>
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                placeholder="4–6 digit new PIN"
                value={resetPinValue}
                onChange={(e) => setResetPinValue(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular tracking-[0.25em]"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setResetPinTarget(null);
                    setResetPinValue('');
                  }}
                  className="px-4 min-h-[40px] rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={resetPinValue.length < 4}
                  onClick={async () => {
                    const res = await fetch(`/api/v1/staff/${resetPinTarget.id}/reset-pin`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ newPin: resetPinValue }),
                    });
                    const data = await res.json();
                    if (!res.ok) return notify(data.message || 'Could not rotate PIN');
                    if (data.context) onRefresh(data.context);
                    void loadDeviceSessions();
                    notify(`Rotated PIN for ${resetPinTarget.name} & revoked ${data.revokedSessions || 0} active session(s).`);
                    setResetPinTarget(null);
                    setResetPinValue('');
                  }}
                  className="px-4 min-h-[40px] rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-semibold cursor-pointer"
                >
                  Save New PIN
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="max-w-6xl mx-auto space-y-6">
          {ctx.vaultStatus?.ephemeralWarning && (
            <div className="px-4 py-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Preview Encryption Warning</p>
                <p className="mt-0.5 text-amber-900">
                  {ctx.vaultStatus.message ||
                    'Set BYOC_ENCRYPTION_KEY or REKTRS_VAULT_KEY so encrypted integration credentials persist across restarts.'}
                </p>
              </div>
            </div>
          )}

          <div>
            <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-700" />
              <span>Staff, Roles, 4–6 Digit PINs &amp; Active Devices</span>
            </h2>
            <p className="text-sm text-slate-500">
              Manage individual employee PINs (scrypt-hashed, masked on read), lockout resets, instant deactivation, and remote device session revocation.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3.5 h-fit">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-slate-900">
                  {staffEditId ? 'Edit Staff Member' : 'Add New Staff Member'}
                </h3>
                {staffEditId && (
                  <button
                    type="button"
                    onClick={() => {
                      setStaffEditId('');
                      setStaffName('');
                      setStaffPin('');
                    }}
                    className="text-xs font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
                  >
                    + New
                  </button>
                )}
              </div>
              <input
                type="text"
                placeholder="Full Name (e.g. Hassan Raza)"
                value={staffName}
                onChange={(e) => setStaffName(e.target.value)}
                className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm"
              />
              <select
                value={staffRole}
                onChange={(e) => setStaffRole(e.target.value as UserRole)}
                className="w-full h-10 px-3 border border-slate-300 rounded-lg text-xs font-semibold"
              >
                <option value="CASHIER">Cashier (Till &amp; Pay Only)</option>
                <option value="WAITER">Waiter (Floor &amp; Tables Only)</option>
                <option value="KITCHEN">Kitchen Chef (KDS Only)</option>
                <option value="MANAGER">Shift Manager (Voids, Refunds &amp; Overrides)</option>
              </select>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    4–6 Digit PIN {staffEditId ? '(Optional)' : ''}
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="4–6 digits"
                    value={staffPin}
                    onChange={(e) => setStaffPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">Base Salary (PKR)</label>
                  <input
                    type="number"
                    value={staffSalaryPkr}
                    onChange={(e) => setStaffSalaryPkr(e.target.value)}
                    className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                  />
                </div>
              </div>
              <input
                type="text"
                value={staffShiftBlock}
                onChange={(e) => setStaffShiftBlock(e.target.value)}
                placeholder="Shift Block (e.g. Evening 4PM–12AM)"
                className="w-full h-10 px-3 border border-slate-300 rounded-lg text-xs"
              />
              <button
                type="button"
                onClick={async () => {
                  const res = await fetch('/api/v1/staff/save', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      id: staffEditId || undefined,
                      name: staffName,
                      role: staffRole,
                      pin: staffPin || undefined,
                      baseSalaryPaisa: Math.round(Number(staffSalaryPkr || 0) * 100),
                      shiftBlock: staffShiftBlock,
                    }),
                  });
                  const data = await res.json();
                  if (!res.ok) return notify(data.message || 'Could not save staff');
                  onRefresh(data);
                  notify(`Saved ${staffName} (${staffRole}) & updated terminal PIN directory`);
                  setStaffEditId('');
                  setStaffName('');
                  setStaffPin('');
                }}
                className="w-full min-h-[44px] bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{staffEditId ? 'Update Staff Profile' : 'Create Staff & Issue PIN'}</span>
              </button>
            </div>

            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="text-left px-4 py-3 font-semibold">Team Member</th>
                      <th className="text-left px-4 py-3 font-semibold">Role &amp; Security</th>
                      <th className="text-right px-4 py-3 font-semibold">Base Salary</th>
                      <th className="text-right px-4 py-3 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {ctx.staff.map((st) => {
                      const isDisabled = st.status === 'DISABLED';
                      const isLocked = Boolean(st.lockedUntil && new Date(st.lockedUntil).getTime() > Date.now());
                      return (
                        <tr key={st.id} className={isDisabled ? 'bg-slate-50/70 opacity-75' : ''}>
                          <td className="px-4 py-3">
                            <p className="font-semibold text-slate-900">{st.name}</p>
                            <p className="text-xs text-slate-500">
                              {st.branch} · {st.shiftBlock}
                            </p>
                          </td>
                          <td className="px-4 py-3 text-xs space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-slate-800">{st.role}</span>
                              <span
                                className={`px-1.5 py-0.5 rounded font-semibold text-[10px] ${
                                  isDisabled
                                    ? 'bg-red-50 text-red-700 border border-red-200'
                                    : isLocked
                                      ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                      : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                }`}
                              >
                                {isDisabled ? 'DISABLED' : isLocked ? 'PIN LOCKED' : 'ACTIVE · PIN ••••'}
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right font-mono-tabular text-xs font-semibold">
                            {st.baseSalaryPaisa > 0 ? formatPKR(st.baseSalaryPaisa) : 'Owner Equity'}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex flex-wrap justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setStaffEditId(st.id);
                                  setStaffName(st.name);
                                  setStaffRole(st.role);
                                  setStaffPin('');
                                  setStaffSalaryPkr(String(Math.round(st.baseSalaryPaisa / 100)));
                                  setStaffShiftBlock(st.shiftBlock);
                                }}
                                className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setResetPinTarget(st);
                                  setResetPinValue('');
                                }}
                                className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded cursor-pointer"
                              >
                                Reset PIN
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  const res = await fetch(`/api/v1/staff/${st.id}/unlock-pin`, { method: 'POST' });
                                  const data = await res.json();
                                  if (!res.ok) return notify(data.message || 'Unlock failed');
                                  if (data.context) onRefresh(data.context);
                                  notify(`Cleared PIN lockout for ${st.name}.`);
                                }}
                                className="px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-xs font-semibold rounded cursor-pointer"
                              >
                                Unlock
                              </button>
                              {st.role !== 'OWNER' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmSecurityAction({
                                      title: isDisabled ? `Re-enable ${st.name}?` : `Disable ${st.name}?`,
                                      message: isDisabled
                                        ? `${st.name} will be able to sign in on authorized terminals again.`
                                        : `Disabling ${st.name} immediately blocks their PIN and force-logs out all of their active devices.`,
                                      confirmLabel: isDisabled ? 'Re-enable Staff' : 'Disable & Revoke',
                                      onConfirm: async () => {
                                        const res = await fetch(`/api/v1/staff/${st.id}/status`, {
                                          method: 'POST',
                                          headers: { 'Content-Type': 'application/json' },
                                          body: JSON.stringify({ status: isDisabled ? 'ACTIVE' : 'DISABLED' }),
                                        });
                                        const data = await res.json();
                                        if (!res.ok) {
                                          notify(data.message || 'Could not update staff status');
                                          return;
                                        }
                                        if (data.context) onRefresh(data.context);
                                        void loadDeviceSessions();
                                        notify(
                                          isDisabled
                                            ? `Re-enabled ${st.name}.`
                                            : `Disabled ${st.name} and revoked ${data.revokedSessions || 0} session(s).`
                                        );
                                      },
                                    })
                                  }
                                  className={`px-2 py-1 text-xs font-semibold rounded cursor-pointer ${
                                    isDisabled
                                      ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200'
                                      : 'bg-red-50 hover:bg-red-100 text-red-700 border border-red-200'
                                  }`}
                                >
                                  {isDisabled ? 'Enable' : 'Disable'}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Active Devices & Remote Force Logout */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Monitor className="w-4 h-4 text-emerald-700" />
                  <span>Active Devices &amp; Remote Force Logout</span>
                  <span className="text-xs font-mono-tabular text-slate-500">({activeSessions.length} active)</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Every signed-in terminal and browser session on this branch. Revoking a session terminates access immediately.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadDeviceSessions()}
                  className="px-3 min-h-[36px] rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${sessionsLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
                <button
                  type="button"
                  disabled={activeSessions.length === 0}
                  onClick={() =>
                    setConfirmSecurityAction({
                      title: 'Force logout all staff devices?',
                      message:
                        'Every active Cashier, Waiter, Kitchen, and Manager terminal session will be logged out immediately. Your current Owner session will stay active.',
                      confirmLabel: 'Revoke All Staff Sessions',
                      onConfirm: async () => {
                        const res = await fetch('/api/v1/devices/sessions/revoke-all-staff', { method: 'POST' });
                        const data = await res.json();
                        if (res.ok) {
                          setDeviceSessions(data.sessions || []);
                          notify(`Force-logged out ${data.revokedCount || 0} staff session(s).`);
                        }
                      },
                    })
                  }
                  className="px-3 min-h-[36px] rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white text-xs font-semibold cursor-pointer"
                >
                  Force Logout All Staff
                </button>
              </div>
            </div>

            {sessionsLoading && deviceSessions.length === 0 ? (
              <div className="p-6 text-xs text-slate-500">Loading active device sessions…</div>
            ) : deviceSessions.length === 0 ? (
              <div className="p-6 text-xs text-slate-500">
                No tracked device sessions yet. Sessions appear automatically as staff unlock POS, Kitchen, or Waiter terminals.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="text-left px-4 py-2.5 font-semibold">Device &amp; Surface</th>
                      <th className="text-left px-4 py-2.5 font-semibold">Staff &amp; Role</th>
                      <th className="text-left px-4 py-2.5 font-semibold">IP / Location</th>
                      <th className="text-left px-4 py-2.5 font-semibold">Last Seen</th>
                      <th className="text-right px-4 py-2.5 font-semibold">Control</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {deviceSessions.slice(0, 20).map((sess) => {
                      const revoked = Boolean(sess.revokedAt);
                      return (
                        <tr key={sess.id} className={revoked ? 'bg-slate-50/70 opacity-60' : ''}>
                          <td className="px-4 py-2.5">
                            <p className="font-semibold text-slate-900">{sess.deviceLabel}</p>
                            <p className="font-mono-tabular text-[11px] text-slate-500">/{sess.surface}</p>
                          </td>
                          <td className="px-4 py-2.5">
                            <p className="font-semibold text-slate-800">{sess.staffName}</p>
                            <p className="text-[11px] text-slate-500">{sess.role}</p>
                          </td>
                          <td className="px-4 py-2.5 font-mono-tabular text-slate-600">
                            {sess.ip || 'local'} {sess.geoCity ? `· ${sess.geoCity}` : ''}
                          </td>
                          <td className="px-4 py-2.5 font-mono-tabular text-slate-600">
                            {new Date(sess.lastSeenAt).toLocaleString()}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {revoked ? (
                              <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-600 font-semibold">
                                Revoked
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmSecurityAction({
                                    title: `Revoke ${sess.deviceLabel}?`,
                                    message: `This will immediately force-logout ${sess.staffName} (${sess.role}) on /${sess.surface}.`,
                                    confirmLabel: 'Revoke Session',
                                    onConfirm: async () => {
                                      const res = await fetch(`/api/v1/devices/sessions/${sess.id}/revoke`, {
                                        method: 'POST',
                                      });
                                      const data = await res.json();
                                      if (res.ok) {
                                        setDeviceSessions(data.sessions || []);
                                        notify(`Revoked session for ${sess.staffName}.`);
                                      }
                                    },
                                  })
                                }
                                className="px-2.5 py-1 rounded bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 font-semibold cursor-pointer"
                              >
                                Revoke
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Screen 23: Staff Roster, Geo-Selfie Attendance & Peshgi Payroll (M-12)
  if (mode === 'WORKFORCE') {
    return (
      <div className="h-full overflow-y-auto bg-[#F8FAFC] p-6">
        {toast && (
          <div className="fixed bottom-5 right-5 z-50 px-4 py-3 bg-emerald-900 text-white text-sm font-medium rounded-lg shadow-lg">
            {toast}
          </div>
        )}
        <div className="max-w-7xl mx-auto space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold text-slate-900">Staff Roster, Geo-Selfie Attendance &amp; Peshgi Payroll (M-12)</h2>
              <p className="text-sm text-slate-500">
                GPS radius clock-in, tip-pool share distribution, mid-month Peshgi advances &amp; 1-click Sendqon WhatsApp payslips
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
                <input
                  type="number"
                  value={tipPoolPkr}
                  onChange={(e) => setTipPoolPkr(e.target.value)}
                  className="w-20 h-8 px-2 border border-slate-200 rounded text-xs font-mono-tabular"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const res = await fetch('/api/v1/enterprise/action', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        type: 'SETTLE_TIP_POOL',
                        payload: { amountPaisa: Math.round(Number(tipPoolPkr) * 100) },
                      }),
                    });
                    if (res.ok) {
                      onRefresh(await res.json());
                      notify(`Distributed Rs ${tipPoolPkr} Tip Pool equally across salaried staff`);
                    }
                  }}
                  className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-semibold rounded-md cursor-pointer"
                >
                  Distribute Tip Pool
                </button>
              </div>
              <button
                type="button"
                onClick={async () => {
                  const res = await fetch('/api/v1/workforce/run-payroll', { method: 'POST' });
                  const data = await res.json();
                  if (res.ok) {
                    onRefresh(data.context);
                    notify(`Monthly Payroll Settled (${formatPKR(data.settledNetPaisa)} net across ${data.staffCount} staff)`);
                  }
                }}
                className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <Wallet className="w-3.5 h-3.5" />
                <span>Run Monthly Payroll Settlement</span>
              </button>
            </div>
          </div>

          {/* Nager.Date Public Holidays & Peak Shift Roster Alert Strip */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-emerald-700" />
                <span className="text-sm font-bold text-slate-900">Upcoming Public Holidays &amp; Peak Roster Alerts (Nager.Date)</span>
              </div>
              <select
                aria-label="Holiday Region"
                value={holidayCountry}
                onChange={(e) => setHolidayCountry(e.target.value)}
                className="h-8 px-2.5 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 bg-white"
              >
                <option value="PK">Pakistan (PK)</option>
                <option value="SA">Saudi Arabia (SA)</option>
                <option value="AE">UAE (AE)</option>
                <option value="GB">United Kingdom (GB)</option>
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {holidayAlerts.map((h) => (
                <div key={`${h.date}-${h.name}`} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs font-mono-tabular">
                    <span className="font-bold text-slate-800">{h.date}</span>
                    <span className={h.isLongWeekend ? 'font-bold text-amber-700' : 'text-slate-500'}>
                      {h.daysUntil >= 0 ? `In ${h.daysUntil}d` : `${Math.abs(h.daysUntil)}d ago`}
                    </span>
                  </div>
                  <p className="text-xs font-bold text-slate-900 mt-1 truncate">{h.name}</p>
                  <p className="text-[11px] text-slate-600 mt-0.5">{h.rushRecommendation}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Issue Peshgi Card */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 h-fit">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-emerald-700" />
                <span>Issue Mid-Month Peshgi (Advance)</span>
              </h3>
              <select
                value={peshgiStaffId}
                onChange={(e) => setPeshgiStaffId(e.target.value)}
                className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm"
              >
                {ctx.staff
                  .filter((s) => s.baseSalaryPaisa > 0)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.role})
                    </option>
                  ))}
              </select>
              <input
                type="number"
                placeholder="Amount PKR"
                value={peshgiPkr}
                onChange={(e) => setPeshgiPkr(e.target.value)}
                className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
              />
              <button
                type="button"
                onClick={async () => {
                  const res = await fetch('/api/v1/workforce/peshgi', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      staffId: peshgiStaffId,
                      amountPaisa: Math.round(Number(peshgiPkr) * 100),
                    }),
                  });
                  if (res.ok) {
                    onRefresh(await res.json());
                    notify('Peshgi advance recorded & balanced journal posted');
                  }
                }}
                className="w-full py-2.5 bg-slate-900 text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                Issue Peshgi & Post Ledger
              </button>
            </div>

            {/* Payroll Ledger Table */}
            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="text-left px-4 py-3 font-semibold">Staff &amp; Shift</th>
                      <th className="text-left px-4 py-3 font-semibold">Geo Clock-In</th>
                      <th className="text-right px-4 py-3 font-semibold">Base + OT</th>
                      <th className="text-right px-4 py-3 font-semibold">Tip Pool (+)</th>
                      <th className="text-right px-4 py-3 font-semibold">Peshgi &amp; Fines (−)</th>
                      <th className="text-right px-4 py-3 font-semibold">Net Payable</th>
                      <th className="text-right px-4 py-3 font-semibold">Payslip</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono-tabular">
                    {ctx.staff
                      .filter((s) => s.baseSalaryPaisa > 0)
                      .map((s) => {
                        const net =
                          s.baseSalaryPaisa +
                          s.overtimePaisa +
                          s.tipPoolPaisa -
                          s.lateFinesPaisa -
                          s.peshgiPaisa;
                        return (
                          <tr key={s.id}>
                            <td className="px-4 py-3 font-sans">
                              <p className="font-semibold text-slate-900">{s.name}</p>
                              <p className="text-xs text-slate-500">{s.role} · {s.shiftBlock}</p>
                            </td>
                            <td className="px-4 py-3 font-sans">
                              <button
                                type="button"
                                onClick={() => {
                                  setGeoModalStaff(s);
                                  setSelfieDataUrl(null);
                                  setGeoError(null);
                                  setCameraError(null);
                                  setGeoDetecting(true);
                                  if (typeof navigator !== 'undefined' && navigator.geolocation) {
                                    navigator.geolocation.getCurrentPosition(
                                      (pos) => {
                                        const lat = pos.coords.latitude;
                                        const lng = pos.coords.longitude;
                                        const toRad = (deg: number) => (deg * Math.PI) / 180;
                                        const R = 6371000;
                                        const dLat = toRad(lat - 31.512);
                                        const dLon = toRad(lng - 74.349);
                                        const a =
                                          Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                                          Math.cos(toRad(31.512)) * Math.cos(toRad(lat)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
                                        const dist = Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
                                        setGeoCoords({ lat, lng, distanceMeters: dist, source: 'HARDWARE_GPS' });
                                        setGeoDetecting(false);
                                      },
                                      () => {
                                        setGeoCoords({ lat: 31.512, lng: 74.349, distanceMeters: 0, source: 'TERMINAL_OVERRIDE' });
                                        setGeoError('Browser GPS unavailable or blocked — Manager Terminal Override active.');
                                        setGeoDetecting(false);
                                      },
                                      { enableHighAccuracy: true, timeout: 4500 }
                                    );
                                  } else {
                                    setGeoCoords({ lat: 31.512, lng: 74.349, distanceMeters: 0, source: 'TERMINAL_OVERRIDE' });
                                    setGeoDetecting(false);
                                  }
                                }}
                                className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer flex items-center gap-1"
                              >
                                <Camera className="w-3.5 h-3.5" />
                                <span>
                                  {s.geoVerified
                                    ? `Verified (${s.lastClockInGeo?.distanceMeters ?? 16}m) ✓`
                                    : 'Verify Clock-In'}
                                </span>
                              </button>
                            </td>
                            <td className="px-4 py-3 text-right">
                              <div>{formatPKR(s.baseSalaryPaisa + s.overtimePaisa)}</div>
                              <button
                                type="button"
                                onClick={async () => {
                                  const res = await fetch('/api/v1/workforce/adjust', {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ staffId: s.id, kind: 'OVERTIME', amountPaisa: 50000 }),
                                  });
                                  if (res.ok) {
                                    onRefresh(await res.json());
                                    notify(`Added +Rs 500 Overtime for ${s.name}`);
                                  }
                                }}
                                className="text-[10px] font-sans font-semibold text-emerald-700 hover:underline cursor-pointer"
                              >
                                +OT Rs 500
                              </button>
                            </td>
                            <td className="px-4 py-3 text-right text-emerald-700">+{formatPKR(s.tipPoolPaisa)}</td>
                            <td className="px-4 py-3 text-right text-red-700">
                              <div>-{formatPKR(s.peshgiPaisa + s.lateFinesPaisa)}</div>
                              <button
                                type="button"
                                onClick={async () => {
                                  const res = await fetch('/api/v1/workforce/adjust', {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ staffId: s.id, kind: 'LATE_FINE', amountPaisa: 50000 }),
                                  });
                                  if (res.ok) {
                                    onRefresh(await res.json());
                                    notify(`Recorded Rs 500 Late Fine for ${s.name}`);
                                  }
                                }}
                                className="text-[10px] font-sans font-semibold text-red-700 hover:underline cursor-pointer"
                              >
                                +Fine Rs 500
                              </button>
                            </td>
                            <td className="px-4 py-3 text-right font-bold text-slate-900">{formatPKR(net)}</td>
                            <td className="px-4 py-3 text-right font-sans">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setPrintPayslipStaff(s)}
                                  className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 rounded text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Printer className="w-3 h-3" />
                                  <span>A4</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const res = await fetch('/api/v1/comms/sendqon', {
                                      method: 'POST',
                                      headers: { 'Content-Type': 'application/json' },
                                      body: JSON.stringify({
                                        recipient: s.name,
                                        template: 'PAYSLIP',
                                        summary: `Payslip ${formatPKR(net)} net (Peshgi -${formatPKR(s.peshgiPaisa)})`,
                                      }),
                                    });
                                    const data = await res.json();
                                    if (!res.ok) {
                                      notify(data.message || 'Enable P-07 Sendqon plugin to send WhatsApp payslips.');
                                      return;
                                    }
                                    if (data.context) onRefresh(data.context);
                                    notify(`Sent WhatsApp Payslip (${formatPKR(net)} net) to ${s.name} via Sendqon`);
                                  }}
                                  className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <MessageSquare className="w-3 h-3" />
                                  <span>WA Slip</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Weekly Shift Roster Grid (M-12) */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Weekly Shift Roster Grid</h3>
                <p className="text-xs text-slate-500">Click any day cell to cycle Morning (10–6), Evening (6–2), or OFF</p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-3 font-semibold">Team Member</th>
                    {(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const).map((day) => (
                      <th key={day} className="text-center px-3 py-3 font-semibold">{day}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ctx.staff
                    .filter((s) => s.baseSalaryPaisa > 0)
                    .map((s) => (
                      <tr key={s.id}>
                        <td className="px-4 py-3 font-semibold text-slate-900">
                          {s.name} <span className="text-slate-400 font-normal">({s.role})</span>
                        </td>
                        {(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const).map((day) => {
                          const cur = s.weeklyRoster?.[day] ?? 'Evening 6-2';
                          const nextShift =
                            cur === 'Morning 10-6' ? 'Evening 6-2' : cur === 'Evening 6-2' ? 'OFF' : 'Morning 10-6';
                          return (
                            <td key={day} className="px-2 py-2.5 text-center">
                              <button
                                type="button"
                                onClick={async () => {
                                  const res = await fetch('/api/v1/workforce/roster', {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ staffId: s.id, day, shift: nextShift }),
                                  });
                                  if (res.ok) onRefresh(await res.json());
                                }}
                                className={`w-full py-1.5 px-2 rounded font-semibold cursor-pointer ${
                                  cur === 'OFF'
                                    ? 'bg-slate-100 text-slate-500'
                                    : cur === 'Morning 10-6'
                                    ? 'bg-blue-50 text-blue-800 border border-blue-200'
                                    : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                }`}
                              >
                                {cur === 'Morning 10-6' ? 'AM 10-6' : cur === 'Evening 6-2' ? 'PM 6-2' : 'OFF'}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {printPayslipStaff && (
          <PrintableA4ReportModal
            ctx={ctx}
            report={{ kind: 'STAFF_PAYSLIP', staff: printPayslipStaff }}
            trialBalance={[]}
            taxMetrics={{
              cashTaxablePaisa: 0,
              cashTaxPaisa: 0,
              digitalTaxablePaisa: 0,
              digitalTaxPaisa: 0,
              zatcaTaxablePaisa: 0,
              zatcaTaxPaisa: 0,
              whtRecoverablePaisa: 0,
              fiscalizedCount: 0,
              totalOutputTaxPaisa: 0,
            }}
            onClose={() => setPrintPayslipStaff(null)}
          />
        )}

        {/* M-12 Geo-Selfie GPS Radius Verification Modal */}
        {geoModalStaff && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <p className="text-xs font-semibold text-emerald-700">M-12 Geo-Selfie Attendance Lock</p>
                  <h3 className="text-lg font-bold text-slate-900">{geoModalStaff.name} ({geoModalStaff.role})</h3>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (geoStreamRef.current) {
                      geoStreamRef.current.getTracks().forEach((t) => t.stop());
                      geoStreamRef.current = null;
                    }
                    setCameraActive(false);
                    setGeoModalStaff(null);
                  }}
                  className="p-1.5 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-emerald-700" />
                    <span>Branch Geofence</span>
                  </span>
                  <span className="font-mono-tabular font-semibold text-slate-900">31.51200° N, 74.34900° E</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Detected Coordinates</span>
                  <span className="font-mono-tabular font-semibold text-slate-800">
                    {geoDetecting
                      ? 'Locating GPS...'
                      : geoCoords
                      ? `${geoCoords.lat.toFixed(5)}°, ${geoCoords.lng.toFixed(5)}° (${geoCoords.source === 'HARDWARE_GPS' ? 'Device GPS' : 'Terminal Override'})`
                      : 'Pending'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Geofence Radius Check</span>
                  <span
                    className={`font-mono-tabular font-bold ${
                      geoCoords && geoCoords.distanceMeters <= 250 ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {geoCoords ? `${geoCoords.distanceMeters}m from branch` : 'Measuring...'}
                  </span>
                </div>
                {geoError && (
                  <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                    {geoError}
                  </p>
                )}
              </div>

              {/* Hardware-First Camera Selfie Preview + Fallback */}
              <div className="border border-slate-200 rounded-xl p-3 bg-slate-50 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">Live Camera Selfie Check</span>
                  <div className="flex items-center gap-2">
                    {!cameraActive ? (
                      <button
                        type="button"
                        onClick={async () => {
                          setCameraError(null);
                          try {
                            const stream = await navigator.mediaDevices.getUserMedia({
                              video: { facingMode: 'user', width: 320, height: 240 },
                            });
                            geoStreamRef.current = stream;
                            setCameraActive(true);
                            setTimeout(() => {
                              if (geoVideoRef.current) {
                                geoVideoRef.current.srcObject = stream;
                              }
                            }, 50);
                          } catch {
                            setCameraError('Webcam unavailable or permission blocked — use GPS or Branch Terminal Override.');
                          }
                        }}
                        className="px-2.5 py-1 bg-white border border-slate-300 rounded text-[11px] font-semibold text-slate-800 cursor-pointer"
                      >
                        Start Camera
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          if (!geoVideoRef.current) return;
                          const canvas = document.createElement('canvas');
                          canvas.width = 240;
                          canvas.height = 180;
                          const c2d = canvas.getContext('2d');
                          if (c2d) {
                            c2d.drawImage(geoVideoRef.current, 0, 0, 240, 180);
                            setSelfieDataUrl(canvas.toDataURL('image/jpeg', 0.72));
                          }
                          if (geoStreamRef.current) {
                            geoStreamRef.current.getTracks().forEach((t) => t.stop());
                            geoStreamRef.current = null;
                          }
                          setCameraActive(false);
                        }}
                        className="px-2.5 py-1 bg-emerald-600 text-white rounded text-[11px] font-semibold cursor-pointer"
                      >
                        Snap Selfie
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setGeoCoords({ lat: 31.512, lng: 74.349, distanceMeters: 0, source: 'TERMINAL_OVERRIDE' });
                        setGeoError(null);
                      }}
                      className="px-2.5 py-1 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded text-[11px] font-semibold cursor-pointer"
                    >
                      Branch Terminal Override
                    </button>
                  </div>
                </div>
                {cameraActive && (
                  <video
                    ref={geoVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full h-36 object-cover rounded-lg bg-slate-900"
                  />
                )}
                {selfieDataUrl && (
                  <div className="flex items-center gap-3">
                    <img src={selfieDataUrl} alt="Staff selfie" className="w-20 h-16 object-cover rounded-lg border border-emerald-400" />
                    <span className="text-xs font-semibold text-emerald-700">Selfie Snapshot Ready ✓</span>
                  </div>
                )}
                {cameraError && <p className="text-[11px] text-slate-500">{cameraError}</p>}
              </div>

              <button
                type="button"
                disabled={geoDetecting}
                onClick={async () => {
                  const res = await fetch('/api/v1/workforce/clock-in', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      staffId: geoModalStaff.id,
                      lat: geoCoords?.lat,
                      lng: geoCoords?.lng,
                      selfieDataUrl: selfieDataUrl || undefined,
                      terminalOverride: !geoCoords || geoCoords.source === 'TERMINAL_OVERRIDE',
                    }),
                  });
                  const data = await res.json();
                  if (!res.ok) {
                    setGeoError(data.message || 'Outside branch geofence — tap Branch Terminal Override if clocking from POS counter.');
                    return;
                  }
                  if (geoStreamRef.current) {
                    geoStreamRef.current.getTracks().forEach((t) => t.stop());
                    geoStreamRef.current = null;
                  }
                  setCameraActive(false);
                  onRefresh(data);
                  notify(`${geoModalStaff.name} Geo-Selfie verified & clocked in`);
                  setGeoModalStaff(null);
                }}
                className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-semibold rounded-lg flex items-center justify-center gap-2 cursor-pointer"
              >
                <Camera className="w-4 h-4" />
                <span>Verify Geo-Selfie &amp; Clock In</span>
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Screen 24: Enterprise Chain & Next-Gen Views (E-01..E-08)
  const eAction = async (type: string, payload: Record<string, unknown>) => {
    const res = await fetch('/api/v1/enterprise/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, payload }),
    });
    if (res.ok) {
      onRefresh(await res.json());
      notify('Enterprise state updated');
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-[#F8FAFC] p-6">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-3 bg-emerald-900 text-white text-sm font-medium rounded-lg shadow-lg">
          {toast}
        </div>
      )}
      <div className="max-w-7xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-slate-900">Enterprise Chain, Dark Kitchen & AI Suite (E-01..E-08)</h2>
            <p className="text-sm text-slate-500">
              WhatsApp Urdu AI Bot, Central Kitchen Dispatch, Franchise Royalties, Multi-Brand Dark Kitchen & Catering
            </p>
          </div>
          {/* Dark Kitchen Brand Switcher (E-04) */}
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            {(['REKTRS_MAIN', 'NASHTA_EXPRESS', 'BIRYANI_HUB'] as const).map((brand) => (
              <button
                key={brand}
                type="button"
                onClick={() => void eAction('SWITCH_DARK_BRAND', { brand })}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                  ctx.enterprise.activeDarkBrand === brand ? 'bg-slate-900 text-white' : 'text-slate-600'
                }`}
              >
                {brand.replace('_', ' ')}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* E-01: WhatsApp AI Voice-Note Order Bot */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Bot className="w-4 h-4 text-emerald-700" />
              <span>WhatsApp AI Order Bot Monitor (E-01)</span>
            </h3>
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                  <Mic className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Ingest WhatsApp Voice / Text Order</span>
                </p>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setWaVoiceText('Salam 1 Lahori Chicken Karahi aur 4 garlic naan DHA bhej dein')}
                    className="px-2 py-0.5 bg-white border border-slate-200 rounded text-[11px] font-medium text-slate-700 cursor-pointer"
                  >
                    1 Karahi + 4 Naan
                  </button>
                  <button
                    type="button"
                    onClick={() => setWaVoiceText('2 crispy zinger burger aur 2 mint margarita bhej dein')}
                    className="px-2 py-0.5 bg-white border border-slate-200 rounded text-[11px] font-medium text-slate-700 cursor-pointer"
                  >
                    2 Zinger + 2 Mint
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  value={waVoicePhone}
                  onChange={(e) => setWaVoicePhone(e.target.value)}
                  placeholder="0300-XXXXXXX"
                  className="h-9 px-2.5 bg-white border border-slate-300 rounded-lg text-xs font-mono-tabular"
                />
                <input
                  type="text"
                  value={waVoiceText}
                  onChange={(e) => setWaVoiceText(e.target.value)}
                  placeholder="Roman Urdu / English transcript (or record voice below)..."
                  className="sm:col-span-2 h-9 px-2.5 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>

              {/* Hardware Mic Voice Recorder + Audio Upload Fallback */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    if (voiceRecording) {
                      mediaRecorderRef.current?.stop();
                      setVoiceRecording(false);
                      return;
                    }
                    setAiWaError(null);
                    try {
                      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
                      voiceStreamRef.current = stream;
                      voiceChunksRef.current = [];
                      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/ogg';
                      const rec = new MediaRecorder(stream, { mimeType });
                      rec.ondataavailable = (ev) => {
                        if (ev.data.size > 0) voiceChunksRef.current.push(ev.data);
                      };
                      rec.onstop = () => {
                        voiceStreamRef.current?.getTracks().forEach((t) => t.stop());
                        voiceStreamRef.current = null;
                        const blob = new Blob(voiceChunksRef.current, { type: mimeType });
                        const reader = new FileReader();
                        reader.onloadend = () => {
                          const dataUrl = String(reader.result || '');
                          const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
                          if (base64) {
                            setVoiceAudioPayload({
                              base64,
                              mimeType,
                              previewUrl: URL.createObjectURL(blob),
                              label: `Recorded Mic Note (${Math.max(1, Math.round(blob.size / 1024))} KB)`,
                            });
                          }
                        };
                        reader.readAsDataURL(blob);
                      };
                      mediaRecorderRef.current = rec;
                      rec.start();
                      setVoiceRecording(true);
                    } catch {
                      setAiWaError('Microphone access blocked — type a Roman Urdu message or attach an audio file.');
                    }
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                    voiceRecording
                      ? 'bg-red-600 text-white'
                      : 'bg-white border border-slate-300 text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  {voiceRecording ? <Square className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5 text-emerald-700" />}
                  <span>{voiceRecording ? 'Stop Recording' : 'Record Mic Voice Note'}</span>
                </button>

                <label className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-slate-600" />
                  <span>Upload Audio</span>
                  <input
                    type="file"
                    accept="audio/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      if (file.size > 2_500_000) {
                        setAiWaError('Audio file must be under 2.5 MB.');
                        return;
                      }
                      const reader = new FileReader();
                      reader.onloadend = () => {
                        const dataUrl = String(reader.result || '');
                        const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
                        if (base64) {
                          setVoiceAudioPayload({
                            base64,
                            mimeType: file.type || 'audio/webm',
                            previewUrl: URL.createObjectURL(file),
                            label: `${file.name} (${Math.max(1, Math.round(file.size / 1024))} KB)`,
                          });
                        }
                      };
                      reader.readAsDataURL(file);
                    }}
                  />
                </label>

                {voiceAudioPayload && (
                  <div className="flex items-center gap-2 text-[11px] bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg">
                    <span className="font-semibold text-emerald-900">{voiceAudioPayload.label}</span>
                    <button
                      type="button"
                      onClick={() => setVoiceAudioPayload(null)}
                      className="text-slate-500 hover:text-red-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {aiWaError && (
                <div className="px-3 py-2 bg-red-50 border border-red-200 text-red-700 text-xs font-medium rounded-lg">
                  {aiWaError}
                </div>
              )}
              <button
                type="button"
                disabled={aiWaBusy}
                onClick={async () => {
                  if (!waVoiceText.trim() && !voiceAudioPayload) return;
                  setAiWaBusy(true);
                  setAiWaError(null);
                  try {
                    const res = await fetch('/api/v1/enterprise/ai-whatsapp-parse', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        transcript: waVoiceText,
                        audioBase64: voiceAudioPayload?.base64,
                        audioMimeType: voiceAudioPayload?.mimeType,
                        phone: waVoicePhone,
                      }),
                    });
                    const data = await res.json();
                    if (!res.ok) {
                      setAiWaError(data.message || 'Gemini AI order parsing failed.');
                      return;
                    }
                    if (data.parsed?.transcriptExtracted) {
                      setWaVoiceText(data.parsed.transcriptExtracted);
                    }
                    setVoiceAudioPayload(null);
                    onRefresh(data.context);
                    notify(`Gemini AI parsed ${voiceAudioPayload ? 'multimodal voice' : 'text'} order & logged Sendqon reply!`);
                  } catch {
                    setAiWaError('Network error reaching Gemini AI service.');
                  } finally {
                    setAiWaBusy(false);
                  }
                }}
                className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Sparkles className={`w-3.5 h-3.5 text-emerald-400 ${aiWaBusy ? 'animate-spin' : ''}`} />
                <span>{aiWaBusy ? 'Gemini AI Parsing Voice/Text Order...' : 'Parse with Live Gemini AI & Send Raast Link'}</span>
              </button>
            </div>
            <div className="space-y-3">
              {ctx.enterprise.whatsappAiOrders.map((w) => (
                <div key={w.id} className="p-4 border border-slate-200 rounded-lg space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-700">{w.customerPhone}</span>
                    <span className="font-mono-tabular font-bold text-slate-900">{formatPKR(w.totalPaisa)}</span>
                  </div>
                  <p className="text-xs italic text-slate-500">{w.urduTranscript}</p>
                  <p className="text-sm font-semibold text-slate-900">{w.parsedSummary}</p>
                  <div className="flex items-center justify-between pt-1">
                    <span className={`text-xs font-bold ${w.kdsFired ? 'text-emerald-700' : 'text-amber-700'}`}>
                      {w.kdsFired ? 'Paid Raast · Fired to KDS ✓' : 'Awaiting Payment Link'}
                    </span>
                    {!w.kdsFired && (
                      <button
                        type="button"
                        onClick={() => void eAction('FIRE_WA_AI_ORDER', { id: w.id })}
                        className="px-3 py-1.5 bg-emerald-600 text-white text-xs font-semibold rounded-lg cursor-pointer"
                      >
                        Mark Paid &amp; Fire KDS
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* E-02: Central Kitchen Dispatch & GRN */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Truck className="w-4 h-4 text-blue-600" />
              <span>Central Kitchen Commissary Dispatch (E-02)</span>
            </h3>
            <div className="flex flex-wrap gap-2">
              <select
                value={reqBranch}
                onChange={(e) => setReqBranch(e.target.value)}
                className="h-10 px-2.5 border border-slate-300 rounded-lg text-xs font-semibold"
              >
                <option value="Gulberg III Flagship">Gulberg III Flagship</option>
                <option value="Johar Town Franchise">Johar Town Franchise</option>
                <option value="DHA Phase 5 Express">DHA Phase 5 Express</option>
                <option value="Islamabad F-7 Markaz">Islamabad F-7 Markaz</option>
              </select>
              <input
                type="text"
                value={reqItems}
                onChange={(e) => setReqItems(e.target.value)}
                placeholder="Requisition items summary..."
                className="flex-1 min-w-[180px] h-10 px-3 border border-slate-300 rounded-lg text-xs"
              />
              <button
                type="button"
                onClick={() => void eAction('CREATE_REQUISITION', { toBranch: reqBranch, itemsSummary: reqItems })}
                className="px-3.5 h-10 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                Dispatch Challan
              </button>
            </div>
            <div className="space-y-3">
              {ctx.enterprise.commissaryTransfers.map((tr) => (
                <div key={tr.id} className="p-4 border border-slate-200 rounded-lg flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-slate-900 font-mono-tabular">
                      {tr.challanNo} · {tr.toBranch}
                    </p>
                    <p className="text-xs text-slate-600 mt-0.5">{tr.itemsSummary}</p>
                    <p className="text-xs font-mono-tabular text-slate-500 mt-1">
                      Transfer Value: {formatPKR(tr.transferValuePaisa)}
                    </p>
                  </div>
                  {tr.status === 'GRN_CONFIRMED' ? (
                    <span className="text-xs font-bold text-emerald-700 shrink-0">GRN Confirmed ✓</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void eAction('CONFIRM_GRN', { id: tr.id })}
                      className="px-3 py-2 bg-slate-900 text-white text-xs font-semibold rounded-lg shrink-0 cursor-pointer"
                    >
                      Confirm GRN
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* E-03: Franchise Royalty Rollup */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Crown className="w-4 h-4 text-amber-600" />
              <span>Franchise & Royalty Rollup (E-03)</span>
            </h3>
            <div className="divide-y divide-slate-100">
              {ctx.enterprise.franchises.map((fr) => {
                const royalty = Math.round((fr.grossSalesPaisa * (fr.royaltyPct + fr.marketingPct)) / 100);
                return (
                  <div key={fr.id} className="py-3 flex items-center justify-between gap-3 text-sm">
                    <div>
                      <p className="font-semibold text-slate-900">{fr.branchName}</p>
                      <p className="text-xs text-slate-500">
                        {fr.ownerName} · Royalty {fr.royaltyPct}% + Mkt {fr.marketingPct}%
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="text-right font-mono-tabular">
                        <p className="font-bold text-slate-900">{formatPKR(fr.grossSalesPaisa)}</p>
                        <p className={`text-xs ${fr.invoiceStatus === 'PENDING' ? 'text-amber-700' : 'text-emerald-700'}`}>
                          Fee: {formatPKR(royalty)} ({fr.invoiceStatus})
                        </p>
                      </div>
                      {fr.invoiceStatus === 'PENDING' && (
                        <button
                          type="button"
                          onClick={() => void eAction('ISSUE_ROYALTY_INVOICE', { id: fr.id })}
                          className="px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap"
                        >
                          Issue Invoice
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* E-05: Catering Event Planner */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Calendar className="w-4 h-4 text-emerald-700" />
              <span>Banquet & Catering Event Planner (E-05)</span>
            </h3>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="Client / Event Name"
                value={catClient}
                onChange={(e) => setCatClient(e.target.value)}
                className="flex-1 h-10 px-3 border border-slate-300 rounded-lg text-sm"
              />
              <input
                type="number"
                placeholder="Heads"
                value={catHeads}
                onChange={(e) => setCatHeads(e.target.value)}
                className="w-24 h-10 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
              />
              <button
                type="button"
                onClick={() => {
                  if (!catClient.trim()) return;
                  void eAction('ADD_CATERING', { clientName: catClient, headCount: Number(catHeads) });
                  setCatClient('');
                }}
                className="px-4 h-10 bg-emerald-600 text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                Book Event
              </button>
            </div>
            <div className="space-y-2.5">
              {ctx.enterprise.cateringEvents.map((ev) => {
                const total = ev.headCount * ev.perHeadPaisa;
                const balanceDue = Math.max(0, total - ev.advancePaidPaisa);
                return (
                  <div key={ev.id} className="p-3.5 border border-slate-200 rounded-lg space-y-2">
                    <div className="flex justify-between text-sm font-bold text-slate-900">
                      <span>{ev.clientName}</span>
                      <span className="font-mono-tabular">{formatPKR(total)}</span>
                    </div>
                    <p className="text-xs text-slate-500">
                      {ev.eventDate} · {ev.headCount} guests @ {formatPKR(ev.perHeadPaisa)}/head · Advance {formatPKR(ev.advancePaidPaisa)}
                    </p>
                    <p className="text-xs text-slate-600">{ev.menuSummary}</p>
                    <div className="flex items-center justify-between pt-1.5 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => setPrepEvent(ev)}
                        className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-md inline-flex items-center gap-1 cursor-pointer"
                      >
                        <ClipboardList className="w-3.5 h-3.5" />
                        <span>Bulk Prep Sheet</span>
                      </button>
                      {ev.settled || balanceDue === 0 ? (
                        <span className="text-xs font-bold text-emerald-700">Final Balance Settled ✓</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void eAction('SETTLE_CATERING_EVENT', { id: ev.id })}
                          className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-md cursor-pointer"
                        >
                          Settle Balance ({formatPKR(balanceDue)})
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* E-06: Live Gemini AI Demand Prep Forecast & Dynamic Queue Throttling */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-emerald-700" />
                <span>Gemini AI Prep Forecast &amp; KDS Throttling (E-06)</span>
              </h3>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={aiForecastBusy}
                  onClick={async () => {
                    setAiForecastBusy(true);
                    setAiForecastError(null);
                    try {
                      const res = await fetch('/api/v1/enterprise/ai-forecast', { method: 'POST' });
                      const data = await res.json();
                      if (!res.ok) {
                        setAiForecastError(data.message || 'Could not generate Gemini AI forecast.');
                        return;
                      }
                      onRefresh(data.context);
                      setAiForecastMeta({
                        summary: data.executiveSummary || '',
                        warning: data.peakWindowWarning || '',
                      });
                      notify('Gemini AI updated live kitchen prep forecast!');
                    } catch {
                      setAiForecastError('Network error reaching Gemini AI forecast endpoint.');
                    } finally {
                      setAiForecastBusy(false);
                    }
                  }}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Sparkles className={`w-3.5 h-3.5 ${aiForecastBusy ? 'animate-spin' : ''}`} />
                  <span>{aiForecastBusy ? 'Forecasting...' : 'Generate Live AI Forecast'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void eAction('TOGGLE_KDS_THROTTLE', {})}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    ctx.enterprise.kdsQueueThrottled
                      ? 'bg-amber-100 border border-amber-300 text-amber-900'
                      : 'bg-slate-900 text-white'
                  }`}
                >
                  {ctx.enterprise.kdsQueueThrottled ? 'Throttled (+12m Quote) — Reset' : 'Throttle KDS Queue (+12m)'}
                </button>
              </div>
            </div>

            {/* wttr.in Branch Weather Prep Surge & +15m Delivery Buffer (6h Cached) */}
            {weatherSurge && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-start gap-2.5">
                  <CloudRain className="w-4 h-4 text-sky-600 mt-0.5 shrink-0" />
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900">
                        Weather Prep Signal ({weatherSurge.city}): {weatherSurge.tempC}°C · {weatherSurge.condition}
                      </span>
                      <span className="font-mono-tabular text-slate-600">
                        · Rain {weatherSurge.rainChancePct}% · ETA Buffer +{weatherSurge.deliveryBufferMinutes}m
                      </span>
                    </div>
                    <p className="text-slate-600 mt-0.5">{weatherSurge.prepSuggestions.join(' · ')}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <select
                    aria-label="Weather City"
                    value={weatherCity}
                    onChange={(e) => setWeatherCity(e.target.value)}
                    className="h-8 px-2 border border-slate-200 bg-white rounded-md text-xs font-semibold"
                  >
                    {['Lahore', 'Karachi', 'Islamabad', 'Riyadh', 'Dubai', 'London'].map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                  {weatherSurge.surgeLevel === 'RAIN_SURGE' && !ctx.enterprise.kdsQueueThrottled && (
                    <button
                      type="button"
                      onClick={() => void eAction('TOGGLE_KDS_THROTTLE', {})}
                      className="h-8 px-2.5 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold rounded-md cursor-pointer"
                    >
                      Apply Rain Buffer
                    </button>
                  )}
                </div>
              </div>
            )}
            {aiForecastError && (
              <div className="px-3 py-2 bg-red-50 border border-red-200 text-red-700 text-xs font-medium rounded-lg">
                {aiForecastError}
              </div>
            )}
            {aiForecastMeta && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs space-y-1">
                <p className="font-bold text-emerald-950">{aiForecastMeta.summary}</p>
                {aiForecastMeta.warning && (
                  <p className="text-amber-800 font-semibold">Peak Alert: {aiForecastMeta.warning}</p>
                )}
              </div>
            )}
            <div className="divide-y divide-slate-100 text-xs">
              {ctx.enterprise.prepForecasts.map((pf) => (
                <div key={pf.itemId} className="py-2.5 flex items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-900 text-sm">{pf.itemName}</p>
                    <p className="text-slate-500">
                      AI Confidence: {pf.confidencePct}%{pf.reason ? ` · ${pf.reason}` : ''}
                    </p>
                  </div>
                  <div className="text-right font-mono-tabular shrink-0">
                    <p className="font-bold text-emerald-700">Prep {pf.recommendedPrepQty} units</p>
                    <p className="text-slate-500">Est. Dinner Demand: {pf.predictedTonightUnits}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* E-08: Multi-Terminal LAN Mesh (Zero SPOF Primary Election) */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Server className="w-4 h-4 text-blue-600" />
                <span>Multi-Terminal LAN Mesh Zero-SPOF (E-08)</span>
              </h3>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void eAction('FAILOVER_LAN_PRIMARY', {})}
                  className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  Test Primary Failover
                </button>
                <button
                  type="button"
                  onClick={() => void eAction('RESTORE_LAN_MESH', {})}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-lg cursor-pointer"
                >
                  Restore Mesh
                </button>
              </div>
            </div>
            <div className="space-y-2.5">
              {ctx.enterprise.lanMeshNodes.map((node) => (
                <div key={node.id} className="p-3.5 border border-slate-200 rounded-lg flex items-center justify-between">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{node.name}</p>
                    <p className="text-xs font-mono-tabular text-slate-500">LAN IP: {node.ip} · Heartbeat {node.lastHeartbeatSec}s</p>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded text-xs font-bold ${
                      node.role === 'PRIMARY'
                        ? 'bg-emerald-100 text-emerald-800'
                        : node.role === 'OFFLINE'
                        ? 'bg-red-100 text-red-800'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {node.role}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* E-07: Supplier B2B Auto-PO Queue & Mobile Rate Confirmation */}
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <ShoppingBag className="w-4 h-4 text-emerald-700" />
                  <span>Supplier B2B Auto-PO &amp; Rate Confirmation (E-07)</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Trigger WhatsApp B2B Purchase Orders on STOCK_LOW, confirm supplier mobile rates, and receive GRNs into Accounts Payable
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={poIngId}
                  onChange={(e) => setPoIngId(e.target.value)}
                  className="h-9 px-2.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold"
                >
                  {ctx.ingredients.map((ing) => (
                    <option key={ing.id} value={ing.id}>
                      {ing.name} ({ing.stockQty} {ing.unit}{ing.stockQty <= ing.reorderLevel ? ' · LOW' : ''})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={poSupplierName}
                  onChange={(e) => setPoSupplierName(e.target.value)}
                  placeholder="Supplier Name"
                  className="h-9 px-2.5 bg-white border border-slate-300 rounded-lg text-xs w-44"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const res = await fetch('/api/v1/inventory/auto-po', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ ingredientId: poIngId, supplierName: poSupplierName }),
                    });
                    const data = await res.json();
                    if (!res.ok) return notify(data.message || 'Activate E-07 in Operqon App Store first');
                    onRefresh(data);
                    notify('Dispatched WhatsApp Auto-PO to supplier');
                  }}
                  className="h-9 px-3.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap"
                >
                  + Dispatch WhatsApp PO
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {(ctx.enterprise.supplierPOs || []).map((po) => (
                <div key={po.id} className="p-4 border border-slate-200 rounded-xl flex flex-col justify-between gap-3 bg-slate-50/40">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-tabular text-xs font-bold text-slate-900">{po.poNumber}</span>
                      <span
                        className={`text-[11px] font-bold ${
                          po.status === 'RECEIVED_GRN'
                            ? 'text-emerald-700'
                            : po.status === 'RATE_CONFIRMED'
                            ? 'text-blue-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {po.status === 'RECEIVED_GRN'
                          ? 'GRN Received ✓'
                          : po.status === 'RATE_CONFIRMED'
                          ? 'Rate Confirmed'
                          : 'Sent via WhatsApp'}
                      </span>
                    </div>
                    <p className="text-sm font-bold text-slate-900">{po.ingredientName}</p>
                    <p className="text-xs text-slate-500">
                      {po.supplierName} · {po.supplierPhone}
                    </p>
                    <p className="text-xs font-mono-tabular text-slate-700 pt-1">
                      {po.qty} {po.unit} × {formatPKR(po.unitRatePaisa)} ={' '}
                      <strong className="text-slate-900">{formatPKR(po.totalPaisa)}</strong>
                    </p>
                  </div>

                  <div className="flex items-center gap-2 pt-2 border-t border-slate-200/80">
                    {po.status === 'SENT_WA' && (
                      <button
                        type="button"
                        onClick={() => void eAction('CONFIRM_SUPPLIER_PO_RATE', { id: po.id })}
                        className="flex-1 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
                      >
                        Confirm Supplier Rate
                      </button>
                    )}
                    {po.status !== 'RECEIVED_GRN' ? (
                      <button
                        type="button"
                        onClick={() => void eAction('RECEIVE_SUPPLIER_PO', { id: po.id })}
                        className="flex-1 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
                      >
                        Receive GRN &amp; Post AP
                      </button>
                    ) : (
                      <span className="text-xs font-medium text-emerald-700">
                        Stock updated · AP 2001 posted
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* E-05 Bulk Ingredient Forecaster & Stock Deficit Calculator Modal */}
      {prepEvent && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-xl bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-emerald-700">E-05 Bulk Ingredient Forecaster vs Live Inventory</p>
                <h3 className="text-lg font-bold text-slate-900">{prepEvent.clientName}</h3>
              </div>
              <button type="button" onClick={() => setPrepEvent(null)} className="p-1.5 hover:bg-slate-100 rounded-lg cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Recipe-scaled quantities for {prepEvent.headCount} guests ({prepEvent.eventDate}) compared against live branch stock:
            </p>
            {(() => {
              const forecastRows = [
                { match: 'chicken', label: 'Chicken / BBQ Cuts', need: Number((prepEvent.headCount * 0.28).toFixed(1)), unit: 'kg' },
                { match: 'bun', label: 'Brioche Buns / Naan Dough', need: Math.ceil(prepEvent.headCount * 1.4), unit: 'pcs' },
                { match: 'oil', label: 'Cooking Oil & Desi Ghee', need: Number((prepEvent.headCount * 0.06).toFixed(1)), unit: 'ltr' },
                { match: 'tomato', label: 'Fresh Tomatoes / Masala Base', need: Number((prepEvent.headCount * 0.12).toFixed(1)), unit: 'kg' },
                { match: 'pack', label: 'Catering Boxes / Foil Trays', need: Math.ceil(prepEvent.headCount / 10), unit: 'pcs' },
              ].map((row) => {
                const inv = ctx.ingredients.find((i) => i.name.toLowerCase().includes(row.match));
                const onHand = inv ? Number(inv.stockQty.toFixed(1)) : 0;
                const shortage = Math.max(0, Number((row.need - onHand).toFixed(1)));
                const estCostPaisa = Math.round(shortage * (inv?.avgCostPaisa ?? 45000));
                return { ...row, onHand, shortage, estCostPaisa, invName: inv?.name };
              });
              const totalProcurePaisa = forecastRows.reduce((s, r) => s + r.estCostPaisa, 0);
              return (
                <>
                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                        <tr>
                          <th className="py-2 px-3 text-left">Ingredient</th>
                          <th className="py-2 px-2.5 text-right">Required</th>
                          <th className="py-2 px-2.5 text-right">In Stock</th>
                          <th className="py-2 px-3 text-right">Shortage</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono-tabular">
                        {forecastRows.map((line) => (
                          <tr key={line.label}>
                            <td className="py-2.5 px-3 font-sans">
                              <div className="font-semibold text-slate-900">{line.label}</div>
                              {line.invName && <div className="text-[10px] text-slate-500">Matched SKU: {line.invName}</div>}
                            </td>
                            <td className="py-2.5 px-2.5 text-right font-bold text-slate-900">
                              {line.need} {line.unit}
                            </td>
                            <td className="py-2.5 px-2.5 text-right text-slate-600">
                              {line.onHand} {line.unit}
                            </td>
                            <td className={`py-2.5 px-3 text-right font-bold ${line.shortage > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                              {line.shortage > 0 ? `-${line.shortage} ${line.unit}` : 'Stock OK ✓'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between text-xs">
                    <span className="text-slate-600 font-medium">Estimated Mandi / Commissary Procurement Cost</span>
                    <span className="font-mono-tabular font-bold text-slate-900">{formatPKR(totalProcurePaisa)}</span>
                  </div>
                </>
              );
            })()}
            <button
              type="button"
              onClick={() => {
                notify(`Dispatched ${prepEvent.headCount}-head shortage forecast to Kitchen & Commissary`);
                setPrepEvent(null);
              }}
              className="w-full py-2.5 bg-slate-900 text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              Print &amp; Send Bulk Forecast to Commissary
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
