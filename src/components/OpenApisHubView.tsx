import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Barcode,
  Calendar,
  Check,
  CloudRain,
  Database,
  Download,
  Globe,
  Monitor,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Sun,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatMoney } from '../utils/money.ts';
import { QrCodeCanvas } from './QrCodeCanvas.tsx';

interface OpenApisHubViewProps {
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
}

interface ApiEnvelope<T> {
  provider: string;
  cacheKey: string;
  source: 'LIVE' | 'MEMORY_CACHE' | 'SQL_CACHE' | 'FALLBACK';
  fetchedAt: string;
  expiresAt: string;
  data: T;
}

interface FxRatesData {
  base: string;
  date: string;
  rates: Record<string, number>;
}

interface BarcodeData {
  barcode: string;
  found: boolean;
  productName: string;
  brand: string;
  quantity: string;
  categoryHint: 'Drinks' | 'Sides' | 'Burgers' | 'BBQ' | 'Karahi' | 'Deals';
  allergens: string[];
  ingredientsText: string;
  nutriscore: string;
  imageUrl?: string;
}

interface GeoData {
  ip: string;
  city: string;
  region: string;
  country: string;
  countryCode: string;
  isp: string;
  suspicious: boolean;
  reason?: string;
}

interface HolidayItem {
  date: string;
  name: string;
  localName: string;
  countryCode: string;
  daysUntil: number;
  isLongWeekend: boolean;
  rushRecommendation: string;
}

interface WeatherData {
  city: string;
  tempC: number;
  feelsLikeC: number;
  condition: string;
  rainChancePct: number;
  surgeLevel: 'NORMAL' | 'HEAT_WAVE' | 'RAIN_SURGE';
  deliveryBufferMinutes: number;
  prepSuggestions: string[];
}

interface DemoDish {
  id: string;
  name: string;
  category: 'Burgers' | 'BBQ' | 'Karahi' | 'Sides' | 'Drinks';
  station: 'Grill' | 'Tandoor' | 'Fryer' | 'Drinks' | 'Karahi';
  pricePaisa: number;
  prepMinutes: number;
  allergens: string[];
  imageUrl?: string;
  source: string;
}

interface CacheStatEntry {
  cacheKey: string;
  provider: string;
  fetchedAt: string;
  expiresAt: string;
}

interface PresenceClientItem {
  clientId: string;
  surface: string;
  role: string;
  userName: string;
  connectedAt: string;
}

interface PresenceSnapshot {
  tenantId?: string;
  count: number;
  bySurface: Record<string, number>;
  terminals?: PresenceClientItem[];
  clients?: PresenceClientItem[];
}

const FX_TARGETS = ['USD', 'AED', 'SAR', 'GBP', 'KWD', 'BHD', 'EUR', 'PKR'];
const WEATHER_CITIES = ['Lahore', 'Karachi', 'Islamabad', 'Riyadh', 'Dubai', 'London'];
const HOLIDAY_COUNTRIES = [
  { code: 'PK', label: 'Pakistan (PK)' },
  { code: 'SA', label: 'Saudi Arabia (SA)' },
  { code: 'AE', label: 'UAE (AE)' },
  { code: 'GB', label: 'United Kingdom (GB)' },
];

export const OpenApisHubView: React.FC<OpenApisHubViewProps> = ({ ctx, onRefresh }) => {
  const [notice, setNotice] = useState<string | null>(null);

  // 1. FX state
  const [fxEnv, setFxEnv] = useState<ApiEnvelope<FxRatesData> | null>(null);
  const [fxLoading, setFxLoading] = useState(false);
  const [convertAmount, setConvertAmount] = useState('2500');
  const [convertTarget, setConvertTarget] = useState(ctx.currency === 'USD' ? 'PKR' : 'USD');

  // 2. Barcode state
  const [barcodeInput, setBarcodeInput] = useState('5449000000996');
  const [barcodeEnv, setBarcodeEnv] = useState<ApiEnvelope<BarcodeData> | null>(null);
  const [barcodeLoading, setBarcodeLoading] = useState(false);
  const [barcodePrice, setBarcodePrice] = useState('180');
  const [savingBarcode, setSavingBarcode] = useState(false);

  // 3. Demo Menu Onboarding state
  const [demoQuery, setDemoQuery] = useState('chicken');
  const [demoEnv, setDemoEnv] = useState<ApiEnvelope<DemoDish[]> | null>(null);
  const [demoLoading, setDemoLoading] = useState(false);
  const [selectedDishIds, setSelectedDishIds] = useState<string[]>([]);
  const [importingDishes, setImportingDishes] = useState(false);

  // 4. Weather state
  const [city, setCity] = useState('Lahore');
  const [weatherEnv, setWeatherEnv] = useState<ApiEnvelope<WeatherData> | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(false);

  // 5. Holidays state
  const defaultCountry =
    ctx.currency === 'SAR' ? 'SA' : ctx.currency === 'AED' ? 'AE' : ctx.currency === 'GBP' ? 'GB' : 'PK';
  const [holidayCountry, setHolidayCountry] = useState(defaultCountry);
  const [holidaysEnv, setHolidaysEnv] = useState<ApiEnvelope<HolidayItem[]> | null>(null);
  const [holidaysLoading, setHolidaysLoading] = useState(false);

  // 6. Geo & Visual Pulse state
  const [geoEnv, setGeoEnv] = useState<ApiEnvelope<GeoData> | null>(null);
  const [pulseSending, setPulseSending] = useState(false);

  // 7. Two-Tier Cache Inspector & Connected Terminals Presence
  const [cacheEntries, setCacheEntries] = useState<CacheStatEntry[]>([]);
  const [cacheLoading, setCacheLoading] = useState(false);
  const [presenceSnap, setPresenceSnap] = useState<PresenceSnapshot | null>(null);
  const [presenceLoading, setPresenceLoading] = useState(false);

  const showNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 4500);
  };

  const loadFx = useCallback(
    async (refresh = false) => {
      setFxLoading(true);
      try {
        const res = await fetch(
          `/api/v1/open-apis/fx?base=${encodeURIComponent(ctx.currency)}${refresh ? '&refresh=1' : ''}`
        );
        if (res.ok) setFxEnv((await res.json()) as ApiEnvelope<FxRatesData>);
      } finally {
        setFxLoading(false);
      }
    },
    [ctx.currency]
  );

  const loadWeather = useCallback(async (targetCity: string, refresh = false) => {
    setWeatherLoading(true);
    try {
      const res = await fetch(
        `/api/v1/open-apis/weather?city=${encodeURIComponent(targetCity)}${refresh ? '&refresh=1' : ''}`
      );
      if (res.ok) setWeatherEnv((await res.json()) as ApiEnvelope<WeatherData>);
    } finally {
      setWeatherLoading(false);
    }
  }, []);

  const loadHolidays = useCallback(async (cc: string, refresh = false) => {
    setHolidaysLoading(true);
    try {
      const res = await fetch(
        `/api/v1/open-apis/holidays?country=${encodeURIComponent(cc)}${refresh ? '&refresh=1' : ''}`
      );
      if (res.ok) setHolidaysEnv((await res.json()) as ApiEnvelope<HolidayItem[]>);
    } finally {
      setHolidaysLoading(false);
    }
  }, []);

  const loadDemoMenu = useCallback(async (q: string, refresh = false) => {
    setDemoLoading(true);
    try {
      const res = await fetch(
        `/api/v1/open-apis/demo-menu?q=${encodeURIComponent(q)}${refresh ? '&refresh=1' : ''}`
      );
      if (res.ok) {
        const env = (await res.json()) as ApiEnvelope<DemoDish[]>;
        setDemoEnv(env);
        const list = Array.isArray(env.data) ? env.data : [];
        setSelectedDishIds(list.slice(0, 3).map((d) => d.id));
      }
    } finally {
      setDemoLoading(false);
    }
  }, []);

  const lookupBarcode = async (code: string) => {
    setBarcodeLoading(true);
    try {
      const res = await fetch(`/api/v1/open-apis/barcode/${encodeURIComponent(code.trim())}`);
      if (res.ok) {
        setBarcodeEnv((await res.json()) as ApiEnvelope<BarcodeData>);
      } else {
        const err = (await res.json()) as { message?: string };
        showNotice(err.message || 'Invalid barcode.');
      }
    } finally {
      setBarcodeLoading(false);
    }
  };

  const loadCacheStats = useCallback(async () => {
    setCacheLoading(true);
    try {
      const res = await fetch('/api/v1/open-apis/cache-stats');
      if (res.ok) {
        const payload = (await res.json()) as { entries?: CacheStatEntry[] };
        setCacheEntries(payload.entries || []);
      }
    } finally {
      setCacheLoading(false);
    }
  }, []);

  const loadPresence = useCallback(async () => {
    setPresenceLoading(true);
    try {
      const res = await fetch('/api/v1/events/presence');
      if (res.ok) {
        setPresenceSnap((await res.json()) as PresenceSnapshot);
      }
    } finally {
      setPresenceLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFx();
    void loadWeather(city);
    void loadHolidays(holidayCountry);
    void loadDemoMenu(demoQuery);
    void loadCacheStats();
    void loadPresence();
    fetch('/api/v1/open-apis/geo')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setGeoEnv(d as ApiEnvelope<GeoData>);
      })
      .catch(() => undefined);
  }, [loadFx, loadWeather, loadHolidays, loadDemoMenu, loadCacheStats, loadPresence, city, holidayCountry, demoQuery]);

  const saveScannedProductToMenu = async () => {
    if (!barcodeEnv?.data.found) return;
    setSavingBarcode(true);
    try {
      const p = barcodeEnv.data;
      const numericPrice = Math.max(20, Number(barcodePrice) || 180);
      const res = await fetch('/api/v1/catalog/save-item', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: p.productName,
          category: p.categoryHint,
          pricePaisa: Math.round(numericPrice * 100),
          prepMinutes: p.categoryHint === 'Drinks' ? 2 : 5,
          station: p.categoryHint === 'Drinks' ? 'Drinks' : 'Fryer',
          barcode: p.barcode,
          brandName: p.brand,
          allergens: p.allergens,
          imageUrl: p.imageUrl,
          isQuickKey: false,
        }),
      });
      if (res.ok) {
        onRefresh(await res.json());
        const allergenCount = Array.isArray(p.allergens) ? p.allergens.length : 0;
        showNotice(`Saved "${p.productName}" to live Menu Catalog with ${allergenCount} allergen tag(s).`);
      }
    } finally {
      setSavingBarcode(false);
    }
  };

  const importSelectedDishes = async () => {
    if (!demoEnv || selectedDishIds.length === 0) return;
    setImportingDishes(true);
    try {
      const dishes = demoEnv.data.filter((d) => selectedDishIds.includes(d.id));
      const res = await fetch('/api/v1/open-apis/import-demo-menu', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dishes }),
      });
      if (res.ok) {
        const data = (await res.json()) as { imported: number; context: SystemContextPayload };
        onRefresh(data.context);
        showNotice(`Imported ${data.imported} starter dish(es) directly into ${ctx.branchName} catalog.`);
      }
    } finally {
      setImportingDishes(false);
    }
  };

  const triggerVisualPulse = async () => {
    setPulseSending(true);
    try {
      const res = await fetch('/api/v1/open-apis/send-visual-pulse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (res.ok) {
        const data = (await res.json()) as { context: SystemContextPayload };
        onRefresh(data.context);
        showNotice('Native visual sales chart card dispatched to Sendqon WhatsApp Outbox.');
      }
    } finally {
      setPulseSending(false);
    }
  };

  const amountNum = Number(convertAmount) || 0;
  const activeRate = fxEnv?.data?.rates?.[convertTarget] ?? 0;
  const convertedVal = amountNum * activeRate;

  const upcomingHolidays = (Array.isArray(holidaysEnv?.data) ? holidaysEnv.data : [])
    .filter((h) => h.daysUntil >= -3)
    .sort((a, b) => a.daysUntil - b.daysUntil)
    .slice(0, 5);

  const activeTerminals = presenceSnap?.terminals ?? presenceSnap?.clients ?? [];

  return (
    <div className="h-full overflow-y-auto bg-[#F8FAFC] p-5 sm:p-6">
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-slate-900">
              Free &amp; Unlimited Open APIs Hub
            </h1>
            <p className="mt-1 text-xs text-slate-500">
              Zero API keys · Zero self-hosting · Two-tier Memory + PostgreSQL cache across FX, Barcode Allergens, Weather, Holidays, GeoIP, and Offline QR.
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs font-medium text-slate-600 font-mono-tabular">
            <span>Branch: {ctx.branchName}</span>
            <span className="text-slate-300">·</span>
            <span>Base Currency: {ctx.currency}</span>
          </div>
        </div>

        {notice && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-900">
            {notice}
          </div>
        )}

        {/* Row 1: Fawaz Currency CDN + Open Food Facts Barcode Scanner */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* 1. Fawaz Currency Desk */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Globe className="h-4 w-4 text-emerald-600" />
                  <h2 className="text-sm font-bold text-slate-900">Live Currency Exchange Desk</h2>
                </div>
                <button
                  type="button"
                  onClick={() => void loadFx(true)}
                  disabled={fxLoading}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${fxLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>
              <p className="text-xs text-slate-500">
                Fawaz Ahmed jsDelivr CDN · Updated {fxEnv?.data.date || '—'} · Source: {fxEnv?.source || 'Loading'}
              </p>

              {/* Quick Converter */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Bill in {ctx.currency}
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={convertAmount}
                    onChange={(e) => setConvertAmount(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-bold text-slate-900 font-mono-tabular focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Tourist Tender
                  </label>
                  <select
                    value={convertTarget}
                    onChange={(e) => setConvertTarget(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-bold text-slate-900 focus:border-emerald-500 focus:outline-none"
                  >
                    {FX_TARGETS.filter((c) => c !== ctx.currency).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-col justify-center">
                  <span className="text-[11px] font-semibold text-slate-500">Equivalent Due</span>
                  <span className="text-base font-extrabold text-emerald-700 font-mono-tabular">
                    {convertTarget} {convertedVal.toFixed(2)}
                  </span>
                </div>
              </div>

              {/* Rate Table */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                {FX_TARGETS.filter((c) => c !== ctx.currency).map((code) => {
                  const rate = fxEnv?.data?.rates?.[code];
                  const inverse = rate && rate > 0 ? 1 / rate : 0;
                  return (
                    <div key={code} className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                      <div className="text-[11px] font-bold text-slate-500">1 {code}</div>
                      <div className="mt-0.5 text-sm font-bold text-slate-900 font-mono-tabular">
                        {inverse > 0 ? `${inverse.toFixed(2)} ${ctx.currency}` : '—'}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* 2. Open Food Facts Barcode & Allergen Lookup */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Barcode className="h-4 w-4 text-emerald-600" />
                <h2 className="text-sm font-bold text-slate-900">Open Food Facts Barcode &amp; Allergen Auto-Fill</h2>
              </div>
              <span className="text-[11px] font-medium text-slate-400">Unlimited v2 Reads</span>
            </div>

            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={barcodeInput}
                onChange={(e) => setBarcodeInput(e.target.value)}
                placeholder="Scan or enter EAN-13 barcode..."
                className="flex-1 min-w-[160px] rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-mono-tabular text-slate-900 focus:border-emerald-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void lookupBarcode(barcodeInput)}
                disabled={barcodeLoading}
                className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50"
              >
                {barcodeLoading ? 'Looking up...' : 'Lookup Barcode'}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
              <span>Quick samples:</span>
              {[
                { label: 'Coca-Cola 330ml', code: '5449000000996' },
                { label: 'Nutella (Allergens)', code: '3017620422003' },
                { label: 'National Ketchup', code: '8961008212345' },
              ].map((sample) => (
                <button
                  key={sample.code}
                  type="button"
                  onClick={() => {
                    setBarcodeInput(sample.code);
                    void lookupBarcode(sample.code);
                  }}
                  className="font-semibold text-emerald-700 hover:underline cursor-pointer"
                >
                  {sample.label}
                </button>
              ))}
            </div>

            {barcodeEnv && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
                {barcodeEnv.data.found ? (
                  <>
                    <div className="flex items-start gap-3">
                      {barcodeEnv.data.imageUrl ? (
                        <img
                          src={barcodeEnv.data.imageUrl}
                          alt={barcodeEnv.data.productName}
                          referrerPolicy="no-referrer"
                          className="h-14 w-14 rounded-lg border border-slate-200 bg-white object-contain p-1 shrink-0"
                        />
                      ) : (
                        <div className="h-14 w-14 rounded-lg border border-slate-200 bg-white flex items-center justify-center text-xs font-bold text-slate-400 shrink-0">
                          EAN
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-bold text-slate-900">{barcodeEnv.data.productName}</div>
                        <div className="mt-0.5 text-xs text-slate-500">
                          {barcodeEnv.data.brand} · {barcodeEnv.data.quantity || 'Standard'} · Nutri-Score {barcodeEnv.data.nutriscore} · {barcodeEnv.source}
                        </div>
                        <div className="mt-1.5 text-xs font-semibold text-amber-800">
                          Allergens:{' '}
                          {Array.isArray(barcodeEnv.data.allergens) && barcodeEnv.data.allergens.length > 0
                            ? barcodeEnv.data.allergens.join(' · ')
                            : 'None detected'}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2.5">
                      <div className="flex items-center gap-2">
                        <label className="text-xs font-medium text-slate-600">Sale Price ({ctx.currency}):</label>
                        <input
                          type="number"
                          min="10"
                          value={barcodePrice}
                          onChange={(e) => setBarcodePrice(e.target.value)}
                          className="w-24 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-bold font-mono-tabular"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => void saveScannedProductToMenu()}
                        disabled={savingBarcode}
                        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
                      >
                        {savingBarcode ? 'Saving...' : 'Save to Menu Catalog'}
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-slate-600">
                    No packaged item matched barcode <span className="font-mono-tabular font-bold">{barcodeEnv.data.barcode}</span>.
                  </p>
                )}
              </div>
            )}
          </section>
        </div>

        {/* Row 2: Weather Prep Surge + Nager.Date Public Holidays */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* 3. Weather Surge */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {weatherEnv?.data.surgeLevel === 'RAIN_SURGE' ? (
                  <CloudRain className="h-4 w-4 text-sky-600" />
                ) : (
                  <Sun className="h-4 w-4 text-amber-500" />
                )}
                <h2 className="text-sm font-bold text-slate-900">Weather Kitchen Prep &amp; Delivery Surge</h2>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700"
                >
                  {WEATHER_CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void loadWeather(city, true)}
                  disabled={weatherLoading}
                  className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${weatherLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {weatherEnv && (
              <div className="space-y-3">
                <div className="flex items-baseline justify-between rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                  <div>
                    <div className="text-2xl font-extrabold text-slate-900 font-mono-tabular">
                      {weatherEnv.data.tempC}°C
                    </div>
                    <div className="text-xs text-slate-600">
                      {weatherEnv.data.condition} · Feels like {weatherEnv.data.feelsLikeC}°C
                    </div>
                  </div>
                  <div className="text-right text-xs font-mono-tabular">
                    <div className="font-bold text-slate-800">Rain Chance: {weatherEnv.data.rainChancePct}%</div>
                    <div className="text-slate-500">
                      Delivery ETA Buffer: +{weatherEnv.data.deliveryBufferMinutes} min
                    </div>
                  </div>
                </div>

                <ul className="space-y-1.5 text-xs text-slate-700">
                  {(weatherEnv.data?.prepSuggestions || []).map((s) => (
                    <li key={s} className="flex items-center gap-2">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 shrink-0" />
                      <span>{s}</span>
                    </li>
                  ))}
                </ul>
                <p className="text-[11px] text-slate-400">
                  wttr.in · 6-hour branch cache (max 4 requests/day) · Source: {weatherEnv.source}
                </p>
              </div>
            )}
          </section>

          {/* 4. Nager.Date Public Holidays */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-emerald-600" />
                <h2 className="text-sm font-bold text-slate-900">Public Holidays &amp; Peak Shift Alerts</h2>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={holidayCountry}
                  onChange={(e) => setHolidayCountry(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700"
                >
                  {HOLIDAY_COUNTRIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void loadHolidays(holidayCountry, true)}
                  disabled={holidaysLoading}
                  className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${holidaysLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {upcomingHolidays.length === 0 ? (
                <div className="p-4 text-xs text-slate-500">No upcoming holidays loaded for this region.</div>
              ) : (
                upcomingHolidays.map((h) => (
                  <div key={`${h.date}-${h.name}`} className="flex items-start justify-between gap-3 px-3.5 py-2.5">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900">
                        {h.name}
                        {h.isLongWeekend && (
                          <span className="ml-2 text-[11px] font-semibold text-amber-700">· Long Weekend</span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500">{h.rushRecommendation}</div>
                    </div>
                    <div className="shrink-0 text-right font-mono-tabular">
                      <div className="text-xs font-bold text-slate-800">{h.date}</div>
                      <div className="text-[11px] text-slate-500">
                        {h.daysUntil === 0
                          ? 'Today'
                          : h.daysUntil > 0
                          ? `In ${h.daysUntil}d`
                          : `${Math.abs(h.daysUntil)}d ago`}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
            <p className="text-[11px] text-slate-400">
              Nager.Date + Regional GCC/Eid Calendar · 24h Cache · Source: {holidaysEnv?.source || 'Loading'}
            </p>
          </section>
        </div>

        {/* Row 3: 1-Click Starter Menu Onboarding (TheMealDB) */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-emerald-600" />
                <h2 className="text-sm font-bold text-slate-900">1-Click Starter Menu Onboarding (TheMealDB)</h2>
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                Populate a fresh trial outlet, Digital Menu TV, and Webstore with real dishes &amp; auto-detected allergens.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {['chicken', 'burger', 'beef', 'pasta'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setDemoQuery(preset)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold capitalize cursor-pointer ${
                    demoQuery === preset
                      ? 'bg-slate-900 text-white'
                      : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {preset}
                </button>
              ))}
              <button
                type="button"
                onClick={() => void importSelectedDishes()}
                disabled={importingDishes || selectedDishIds.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                <span>
                  {importingDishes ? 'Importing...' : `Import ${selectedDishIds.length} Selected`}
                </span>
              </button>
            </div>
          </div>

          {demoLoading ? (
            <div className="py-6 text-center text-xs text-slate-500">Loading dishes from TheMealDB...</div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {(demoEnv?.data || []).map((dish) => {
                const checked = selectedDishIds.includes(dish.id);
                return (
                  <button
                    key={dish.id}
                    type="button"
                    onClick={() =>
                      setSelectedDishIds((prev) =>
                        prev.includes(dish.id) ? prev.filter((x) => x !== dish.id) : [...prev, dish.id]
                      )
                    }
                    className={`flex items-center gap-3 rounded-lg border p-3 text-left transition-colors cursor-pointer ${
                      checked
                        ? 'border-emerald-500 bg-emerald-50/40'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    {dish.imageUrl ? (
                      <img
                        src={dish.imageUrl}
                        alt={dish.name}
                        referrerPolicy="no-referrer"
                        className="h-12 w-12 rounded-lg object-cover shrink-0 bg-slate-100"
                      />
                    ) : (
                      <div className="h-12 w-12 rounded-lg bg-slate-100 flex items-center justify-center text-xs font-bold text-slate-400 shrink-0">
                        DISH
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-bold text-slate-900">{dish.name}</div>
                      <div className="mt-0.5 text-[11px] text-slate-500 font-mono-tabular">
                        {dish.category} · {dish.station} · {formatMoney(dish.pricePaisa)}
                      </div>
                      {Array.isArray(dish.allergens) && dish.allergens.length > 0 && (
                        <div className="mt-0.5 text-[11px] font-medium text-amber-700 truncate">
                          Allergens: {dish.allergens.join(', ')}
                        </div>
                      )}
                    </div>
                    <div
                      className={`h-5 w-5 rounded border flex items-center justify-center shrink-0 ${
                        checked
                          ? 'border-emerald-600 bg-emerald-600 text-white'
                          : 'border-slate-300 bg-white'
                      }`}
                    >
                      {checked && <Check className="h-3.5 w-3.5" />}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Row 4: GeoJS Login Security + Native Visual WhatsApp Pulse & Zero-Quota QR */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* 5. GeoJS Anti-Fraud Login Geo */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <div className="flex items-center gap-2">
              {geoEnv?.data.suspicious ? (
                <AlertTriangle className="h-4 w-4 text-rose-600" />
              ) : (
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
              )}
              <h2 className="text-sm font-bold text-slate-900">GeoJS Anti-Fraud Login Geolocation</h2>
            </div>
            <p className="text-xs text-slate-500">
              Every OIDC and Google owner sign-in records city, country, and ISP automatically. Logins outside the registered branch country trigger an instant Sendqon WhatsApp security alert.
            </p>
            {geoEnv && (
              <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs">
                <div>
                  <span className="text-slate-500">Resolved Location</span>
                  <div className="mt-0.5 font-bold text-slate-900">
                    {geoEnv.data.city}, {geoEnv.data.country} ({geoEnv.data.countryCode})
                  </div>
                </div>
                <div>
                  <span className="text-slate-500">Network / ISP</span>
                  <div className="mt-0.5 font-bold text-slate-900 truncate">{geoEnv.data.isp}</div>
                </div>
                <div>
                  <span className="text-slate-500">Client IP</span>
                  <div className="mt-0.5 font-mono-tabular font-semibold text-slate-700">{geoEnv.data.ip}</div>
                </div>
                <div>
                  <span className="text-slate-500">Risk Check</span>
                  <div
                    className={`mt-0.5 font-bold ${
                      geoEnv.data.suspicious ? 'text-rose-700' : 'text-emerald-700'
                    }`}
                  >
                    {geoEnv.data.suspicious ? 'Foreign Location Alert' : 'Verified Branch Region'}
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* 6. Native Zero-Quota QR & Visual Sales Chart Dispatcher */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 flex flex-col justify-between gap-4">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1.5">
                <h2 className="text-sm font-bold text-slate-900">
                  Native Zero-Quota QR &amp; Visual Pulse Cards
                </h2>
                <p className="text-xs text-slate-500">
                  Generates real scannable Raast payment, Table QR, and FBR/PRA fiscal QR codes 100% locally offline (zero monthly quota), plus rich Cash vs Digital chart cards inside Sendqon WhatsApp Outbox.
                </p>
              </div>
              <div className="shrink-0 text-center">
                <QrCodeCanvas
                  value={`RAAST://PK36REKT0000001123456702?branch=${encodeURIComponent(ctx.branchName)}`}
                  size={84}
                  label="Raast Payment QR"
                />
                <div className="mt-1 text-[10px] font-mono-tabular text-slate-400">Offline Raast QR</div>
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-slate-100 pt-3">
              <span className="text-xs text-slate-500">
                Dispatches Cash vs Digital &amp; Top Items card to Sendqon Outbox
              </span>
              <button
                type="button"
                onClick={() => void triggerVisualPulse()}
                disabled={pulseSending}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{pulseSending ? 'Sending...' : 'Send Visual Sales Chart'}</span>
              </button>
            </div>
          </section>
        </div>

        {/* Row 5: Two-Tier Cache Inspector + Live Connected Terminals */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-emerald-600" />
                <h2 className="text-sm font-bold text-slate-900">Two-Tier Memory + SQL Cache Inspector</h2>
              </div>
              <button
                type="button"
                onClick={() => void loadCacheStats()}
                disabled={cacheLoading}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${cacheLoading ? 'animate-spin' : ''}`} />
                <span>Refresh Cache</span>
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Active cached entries shared across FX, Weather, Holidays, Address Search, and Open Food Facts ({cacheEntries.length} active keys).
            </p>
            {cacheEntries.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500">
                No cached API entries populated yet. Click Refresh on any card above to warm the cache.
              </div>
            ) : (
              <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                {cacheEntries.map((entry) => (
                  <div key={entry.cacheKey} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-mono-tabular font-semibold text-slate-900 truncate">{entry.cacheKey}</div>
                      <div className="text-[11px] text-slate-500">{entry.provider}</div>
                    </div>
                    <div className="shrink-0 text-right font-mono-tabular text-[11px] text-slate-500">
                      <div>Exp {new Date(entry.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Monitor className="h-4 w-4 text-emerald-600" />
                <h2 className="text-sm font-bold text-slate-900">
                  Live Connected Terminals ({presenceSnap?.count ?? 0})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => void loadPresence()}
                disabled={presenceLoading}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${presenceLoading ? 'animate-spin' : ''}`} />
                <span>Refresh Roster</span>
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Real-time SSE clients synced across Till, Waiter Handheld, KDS, Admin, and Second-Screen Pole Display.
            </p>
            {activeTerminals.length > 0 ? (
              <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                {activeTerminals.map((client) => (
                  <div key={client.clientId} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">
                        {client.userName} · {client.surface}
                      </div>
                      <div className="font-mono-tabular text-[11px] text-slate-500 truncate">
                        {client.role} · {client.clientId}
                      </div>
                    </div>
                    <div className="shrink-0 font-mono-tabular text-[11px] text-emerald-700 font-semibold">
                      {new Date(client.connectedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500">
                No active SSE client sessions reported on this branch yet.
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
