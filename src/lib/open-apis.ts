import { createPool } from '../db/index.ts';

export type CacheHitSource = 'LIVE' | 'MEMORY_CACHE' | 'SQL_CACHE' | 'FALLBACK';

export interface CachedApiEnvelope<T> {
  provider: string;
  cacheKey: string;
  source: CacheHitSource;
  fetchedAt: string;
  expiresAt: string;
  data: T;
}

interface MemCacheEntry {
  provider: string;
  payload: unknown;
  fetchedAt: number;
  expiresAt: number;
}

const memoryCache = new Map<string, MemCacheEntry>();
let cacheTableReady = false;

async function ensureCacheTable(): Promise<boolean> {
  if (cacheTableReady) return true;
  if (!process.env['SQL_HOST'] || !process.env['SQL_DB_NAME']) return false;
  try {
    const pool = createPool();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS api_response_cache (
        cache_key TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        payload_json JSONB NOT NULL,
        fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at TIMESTAMPTZ NOT NULL
      )
    `);
    cacheTableReady = true;
    return true;
  } catch {
    return false;
  }
}

async function readSqlCache<T>(cacheKey: string): Promise<{ payload: T; fetchedAt: number; expiresAt: number } | null> {
  const ready = await ensureCacheTable();
  if (!ready) return null;
  try {
    const pool = createPool();
    const res = await pool.query(
      'SELECT payload_json, fetched_at, expires_at FROM api_response_cache WHERE cache_key = $1',
      [cacheKey]
    );
    const row = res.rows[0] as
      | { payload_json: T; fetched_at: Date | string; expires_at: Date | string }
      | undefined;
    if (!row) return null;
    const fetchedAt = new Date(row.fetched_at).getTime();
    const expiresAt = new Date(row.expires_at).getTime();
    return { payload: row.payload_json, fetchedAt, expiresAt };
  } catch {
    return null;
  }
}

async function writeSqlCache(
  cacheKey: string,
  provider: string,
  payload: unknown,
  ttlMs: number
): Promise<void> {
  const ready = await ensureCacheTable();
  if (!ready) return;
  try {
    const pool = createPool();
    const expiresIso = new Date(Date.now() + ttlMs).toISOString();
    await pool.query(
      `INSERT INTO api_response_cache (cache_key, provider, payload_json, fetched_at, expires_at)
       VALUES ($1, $2, $3::jsonb, NOW(), $4::timestamptz)
       ON CONFLICT (cache_key) DO UPDATE SET
         provider = EXCLUDED.provider,
         payload_json = EXCLUDED.payload_json,
         fetched_at = NOW(),
         expires_at = EXCLUDED.expires_at`,
      [cacheKey, provider, JSON.stringify(payload), expiresIso]
    );
  } catch {
    // Non-blocking fail-closed cache write
  }
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs = 2600,
  headers?: Record<string, string>
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'RektrsPOS/3.1 (Commercial Hospitality POS; contact@rektrs.pk)',
        ...(headers || {}),
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function cachedFetch<T>(opts: {
  cacheKey: string;
  provider: string;
  ttlMs: number;
  forceRefresh?: boolean;
  fetcher: () => Promise<T>;
  fallback: () => T;
}): Promise<CachedApiEnvelope<T>> {
  const now = Date.now();

  // 1. Hot memory cache
  const mem = memoryCache.get(opts.cacheKey);
  if (!opts.forceRefresh && mem && mem.expiresAt > now) {
    return {
      provider: opts.provider,
      cacheKey: opts.cacheKey,
      source: 'MEMORY_CACHE',
      fetchedAt: new Date(mem.fetchedAt).toISOString(),
      expiresAt: new Date(mem.expiresAt).toISOString(),
      data: mem.payload as T,
    };
  }

  // 2. PostgreSQL shared cache
  const sqlHit = !opts.forceRefresh ? await readSqlCache<T>(opts.cacheKey) : null;
  if (sqlHit && sqlHit.expiresAt > now) {
    memoryCache.set(opts.cacheKey, {
      provider: opts.provider,
      payload: sqlHit.payload,
      fetchedAt: sqlHit.fetchedAt,
      expiresAt: sqlHit.expiresAt,
    });
    return {
      provider: opts.provider,
      cacheKey: opts.cacheKey,
      source: 'SQL_CACHE',
      fetchedAt: new Date(sqlHit.fetchedAt).toISOString(),
      expiresAt: new Date(sqlHit.expiresAt).toISOString(),
      data: sqlHit.payload,
    };
  }

  // 3. Live upstream fetch with fail-closed fallback to stale cache or deterministic default
  try {
    const data = await opts.fetcher();
    const fetchedAt = Date.now();
    const expiresAt = fetchedAt + opts.ttlMs;
    memoryCache.set(opts.cacheKey, {
      provider: opts.provider,
      payload: data,
      fetchedAt,
      expiresAt,
    });
    void writeSqlCache(opts.cacheKey, opts.provider, data, opts.ttlMs);
    return {
      provider: opts.provider,
      cacheKey: opts.cacheKey,
      source: 'LIVE',
      fetchedAt: new Date(fetchedAt).toISOString(),
      expiresAt: new Date(expiresAt).toISOString(),
      data,
    };
  } catch {
    if (mem) {
      return {
        provider: opts.provider,
        cacheKey: opts.cacheKey,
        source: 'MEMORY_CACHE',
        fetchedAt: new Date(mem.fetchedAt).toISOString(),
        expiresAt: new Date(mem.expiresAt).toISOString(),
        data: mem.payload as T,
      };
    }
    if (sqlHit) {
      return {
        provider: opts.provider,
        cacheKey: opts.cacheKey,
        source: 'SQL_CACHE',
        fetchedAt: new Date(sqlHit.fetchedAt).toISOString(),
        expiresAt: new Date(sqlHit.expiresAt).toISOString(),
        data: sqlHit.payload,
      };
    }
    const fb = opts.fallback();
    return {
      provider: opts.provider,
      cacheKey: opts.cacheKey,
      source: 'FALLBACK',
      fetchedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 10 * 60 * 1000).toISOString(),
      data: fb,
    };
  }
}

// =============================================================================
// 1. FAWAZ AHMED CURRENCY EXCHANGE API (jsDelivr CDN + Cloudflare Mirror — Unlimited)
// =============================================================================
export interface FxRatesPayload {
  base: string;
  date: string;
  rates: Record<string, number>;
}

const ALLOWED_CURRENCIES = new Set(['PKR', 'SAR', 'AED', 'KWD', 'BHD', 'GBP', 'USD', 'EUR']);

const FALLBACK_PKR_RATES: Record<string, number> = {
  PKR: 1,
  USD: 0.00359,
  AED: 0.01319,
  SAR: 0.01347,
  KWD: 0.0011,
  BHD: 0.00135,
  GBP: 0.00281,
  EUR: 0.00331,
};

function computeFallbackRates(base: string): FxRatesPayload {
  const b = ALLOWED_CURRENCIES.has(base) ? base : 'PKR';
  const baseInPkr = FALLBACK_PKR_RATES[b] || 1;
  const rates: Record<string, number> = {};
  for (const code of ALLOWED_CURRENCIES) {
    rates[code] = Number(((FALLBACK_PKR_RATES[code] || 1) / baseInPkr).toFixed(6));
  }
  return {
    base: b,
    date: new Date().toISOString().slice(0, 10),
    rates,
  };
}

export async function getLiveFxRates(
  baseCurrency = 'PKR',
  forceRefresh = false
): Promise<CachedApiEnvelope<FxRatesPayload>> {
  const base = ALLOWED_CURRENCIES.has(baseCurrency.toUpperCase())
    ? baseCurrency.toUpperCase()
    : 'PKR';
  const lower = base.toLowerCase();

  return cachedFetch<FxRatesPayload>({
    cacheKey: `fx:${base}`,
    provider: 'Fawaz Currency CDN (jsDelivr)',
    ttlMs: 12 * 60 * 60 * 1000, // 12h
    forceRefresh,
    fetcher: async () => {
      const urls = [
        `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/${lower}.json`,
        `https://latest.currency-api.pages.dev/v1/currencies/${lower}.json`,
      ];
      let raw: Record<string, unknown> | null = null;
      for (const u of urls) {
        try {
          raw = (await fetchJsonWithTimeout(u, 2800)) as Record<string, unknown>;
          if (raw && raw[lower]) break;
        } catch {
          // try mirror
        }
      }
      if (!raw || typeof raw[lower] !== 'object' || !raw[lower]) {
        throw new Error('FX mirror unavailable');
      }
      const dict = raw[lower] as Record<string, number>;
      const rates: Record<string, number> = {};
      for (const code of ALLOWED_CURRENCIES) {
        const val = dict[code.toLowerCase()];
        if (typeof val === 'number' && Number.isFinite(val)) {
          rates[code] = Number(val.toFixed(6));
        }
      }
      rates[base] = 1;
      return {
        base,
        date: typeof raw.date === 'string' ? raw.date : new Date().toISOString().slice(0, 10),
        rates,
      };
    },
    fallback: () => computeFallbackRates(base),
  });
}

// =============================================================================
// 2. OPEN FOOD FACTS v2 BARCODE READ API (Unlimited Product Reads — No Auth)
// =============================================================================
export interface OpenFoodFactsProduct {
  barcode: string;
  found: boolean;
  productName: string;
  brand: string;
  quantity: string;
  categoryHint: string;
  allergens: string[];
  ingredientsText: string;
  nutriscore: string;
  imageUrl?: string;
}

const KNOWN_ALLERGENS = ['Gluten', 'Dairy', 'Nuts', 'Peanuts', 'Soy', 'Eggs', 'Sesame', 'Mustard'];

function normalizeAllergens(tags: unknown, ingredientsText: string): string[] {
  const found = new Set<string>();
  const rawList = Array.isArray(tags) ? tags.map((x) => String(x).toLowerCase()) : [];
  const joined = `${rawList.join(' ')} ${ingredientsText.toLowerCase()}`;

  if (joined.includes('gluten') || joined.includes('wheat') || joined.includes('barley')) found.add('Gluten');
  if (joined.includes('milk') || joined.includes('dairy') || joined.includes('cheese') || joined.includes('whey') || joined.includes('butter')) found.add('Dairy');
  if (joined.includes('nut') || joined.includes('almond') || joined.includes('cashew') || joined.includes('pistachio')) found.add('Nuts');
  if (joined.includes('peanut')) found.add('Peanuts');
  if (joined.includes('soy') || joined.includes('soya')) found.add('Soy');
  if (joined.includes('egg')) found.add('Eggs');
  if (joined.includes('sesame')) found.add('Sesame');
  if (joined.includes('mustard')) found.add('Mustard');

  return Array.from(found).filter((a) => KNOWN_ALLERGENS.includes(a));
}

function inferCategoryHint(categoriesStr: string): OpenFoodFactsProduct['categoryHint'] {
  const c = categoriesStr.toLowerCase();
  if (c.includes('beverage') || c.includes('drink') || c.includes('soda') || c.includes('cola') || c.includes('water') || c.includes('juice')) {
    return 'Drinks';
  }
  return 'Sides';
}

const LOCAL_BARCODE_FALLBACKS: Record<string, Omit<OpenFoodFactsProduct, 'barcode' | 'found'>> = {
  '5449000000996': {
    productName: 'Coca-Cola Original Taste 330ml',
    brand: 'Coca-Cola',
    quantity: '330 ml',
    categoryHint: 'Drinks',
    allergens: [],
    ingredientsText: 'Carbonated water, sugar, caramel color, phosphoric acid, natural flavors, caffeine',
    nutriscore: 'E',
  },
  '3017620422003': {
    productName: 'Nutella Hazelnut Spread',
    brand: 'Ferrero',
    quantity: '350 g',
    categoryHint: 'Sides',
    allergens: ['Nuts', 'Dairy', 'Soy'],
    ingredientsText: 'Sugar, palm oil, hazelnuts (13%), skimmed milk powder, fat-reduced cocoa, soy lecithin',
    nutriscore: 'E',
  },
  '8961008212345': {
    productName: 'National Tomato Ketchup',
    brand: 'National Foods',
    quantity: '800 g',
    categoryHint: 'Sides',
    allergens: [],
    ingredientsText: 'Tomato paste, sugar, vinegar, salt, spices',
    nutriscore: 'C',
  },
};

export async function lookupOpenFoodFactsBarcode(
  rawBarcode: string,
  forceRefresh = false
): Promise<CachedApiEnvelope<OpenFoodFactsProduct>> {
  const barcode = rawBarcode.replace(/[^0-9]/g, '').slice(0, 18);
  if (barcode.length < 4) {
    throw new Error('Barcode must contain 4 to 18 numeric digits.');
  }

  return cachedFetch<OpenFoodFactsProduct>({
    cacheKey: `off:${barcode}`,
    provider: 'Open Food Facts v2',
    ttlMs: 24 * 60 * 60 * 1000, // 24h
    forceRefresh,
    fetcher: async () => {
      const url = `https://world.openfoodfacts.org/api/v2/product/${barcode}.json?fields=product_name,brands,quantity,allergens_tags,ingredients_text,categories,nutriscore_grade,image_front_small_url`;
      const json = (await fetchJsonWithTimeout(url, 3200)) as {
        status?: number;
        product?: {
          product_name?: string;
          brands?: string;
          quantity?: string;
          allergens_tags?: string[];
          ingredients_text?: string;
          categories?: string;
          nutriscore_grade?: string;
          image_front_small_url?: string;
        };
      };

      if (json.status !== 1 || !json.product?.product_name) {
        const local = LOCAL_BARCODE_FALLBACKS[barcode];
        if (local) return { barcode, found: true, ...local };
        return {
          barcode,
          found: false,
          productName: '',
          brand: '',
          quantity: '',
          categoryHint: 'Sides',
          allergens: [],
          ingredientsText: '',
          nutriscore: 'N/A',
        };
      }

      const p = json.product;
      const ingredientsText = (p.ingredients_text || '').slice(0, 320);
      const safeImg =
        typeof p.image_front_small_url === 'string' &&
        p.image_front_small_url.startsWith('https://images.openfoodfacts.org/')
          ? p.image_front_small_url
          : undefined;

      return {
        barcode,
        found: true,
        productName: (p.product_name || '').trim(),
        brand: (p.brands || '').split(',')[0]?.trim() || 'Packaged Item',
        quantity: p.quantity || '',
        categoryHint: inferCategoryHint(p.categories || ''),
        allergens: normalizeAllergens(p.allergens_tags, ingredientsText),
        ingredientsText,
        nutriscore: (p.nutriscore_grade || 'N/A').toUpperCase(),
        imageUrl: safeImg,
      };
    },
    fallback: () => {
      const local = LOCAL_BARCODE_FALLBACKS[barcode];
      if (local) return { barcode, found: true, ...local };
      return {
        barcode,
        found: false,
        productName: '',
        brand: '',
        quantity: '',
        categoryHint: 'Sides',
        allergens: [],
        ingredientsText: '',
        nutriscore: 'N/A',
      };
    },
  });
}

// =============================================================================
// 3. GEOJS IP GEOLOCATION API (Unlimited Hosted — No Auth)
// =============================================================================
export interface GeoIpLookup {
  ip: string;
  city: string;
  region: string;
  country: string;
  countryCode: string;
  isp: string;
  suspicious: boolean;
  reason?: string;
}

function isPrivateIp(ip: string): boolean {
  return (
    !ip ||
    ip === '::1' ||
    ip.startsWith('127.') ||
    ip.startsWith('10.') ||
    ip.startsWith('192.168.') ||
    ip.startsWith('172.16.') ||
    ip.startsWith('::ffff:127.') ||
    ip.startsWith('::ffff:10.') ||
    ip.startsWith('::ffff:192.168.')
  );
}

export async function lookupGeoIp(
  rawIp?: string,
  expectedCountryCode = 'PK'
): Promise<CachedApiEnvelope<GeoIpLookup>> {
  const cleaned = (rawIp || '').replace(/^::ffff:/, '').split(',')[0]?.trim() || '';
  const safeIp = /^[0-9a-fA-F:.]{3,45}$/.test(cleaned) && !isPrivateIp(cleaned) ? cleaned : '';
  const cacheKey = `geojs:${safeIp || 'self'}`;

  return cachedFetch<GeoIpLookup>({
    cacheKey,
    provider: 'GeoJS IP Geolocation',
    ttlMs: 6 * 60 * 60 * 1000, // 6h
    fetcher: async () => {
      const url = safeIp
        ? `https://get.geojs.io/v1/ip/geo/${encodeURIComponent(safeIp)}.json`
        : 'https://get.geojs.io/v1/ip/geo.json';
      const json = (await fetchJsonWithTimeout(url, 2200)) as {
        ip?: string;
        city?: string;
        region?: string;
        country?: string;
        country_code?: string;
        organization_name?: string;
        organization?: string;
      };
      const cc = (json.country_code || expectedCountryCode || '').toUpperCase();
      const city = json.city || 'Unknown';
      const country = json.country || '';
      const suspicious = Boolean(expectedCountryCode && cc !== expectedCountryCode.toUpperCase());
      return {
        ip: json.ip || safeIp || 'Local LAN',
        city,
        region: json.region || '',
        country,
        countryCode: cc,
        isp: json.organization_name || json.organization || 'Commercial ISP',
        suspicious,
        reason: suspicious
          ? `Login from ${city}, ${country} (${cc}) outside registered branch country (${expectedCountryCode})`
          : undefined,
      };
    },
    fallback: () => ({
      ip: safeIp || '127.0.0.1 (LAN)',
      city: 'Unknown',
      region: '',
      country: '',
      countryCode: (expectedCountryCode || '').toUpperCase(),
      isp: 'Branch Local Network',
      suspicious: false,
    }),
  });
}

// =============================================================================
// 4. NAGER.DATE PUBLIC HOLIDAYS API (Unlimited Hosted + GCC/Eid Supplement)
// =============================================================================
export interface HolidayAlertItem {
  date: string;
  name: string;
  localName: string;
  countryCode: string;
  daysUntil: number;
  isLongWeekend: boolean;
  rushRecommendation: string;
}

const ALLOWED_COUNTRIES = new Set(['PK', 'GB', 'SA', 'AE', 'KW', 'BH', 'US']);

function buildRegionalHolidayFallback(countryCode: string, year: number): HolidayAlertItem[] {
  const templates: Record<string, Array<{ mmdd: string; name: string; localName: string }>> = {
    PK: [
      { mmdd: '02-05', name: 'Kashmir Solidarity Day', localName: 'Youm-e-Kashmir' },
      { mmdd: '03-23', name: 'Pakistan Day', localName: 'Youm-e-Pakistan' },
      { mmdd: '03-31', name: 'Eid-ul-Fitr Holiday', localName: 'عید الفطر' },
      { mmdd: '05-01', name: 'Labour Day', localName: 'Youm-e-Mazdoor' },
      { mmdd: '06-07', name: 'Eid-ul-Adha Holiday', localName: 'عید الاضحیٰ' },
      { mmdd: '08-14', name: 'Independence Day', localName: 'Youm-e-Azadi' },
      { mmdd: '11-09', name: 'Iqbal Day', localName: 'Youm-e-Iqbal' },
      { mmdd: '12-25', name: 'Quaid-e-Azam Day', localName: 'Youm-e-Quaid' },
    ],
    SA: [
      { mmdd: '02-22', name: 'Saudi Founding Day', localName: 'يوم التأسيس' },
      { mmdd: '03-31', name: 'Eid al-Fitr', localName: 'عيد الفطر' },
      { mmdd: '06-07', name: 'Eid al-Adha', localName: 'عيد الأضحى' },
      { mmdd: '09-23', name: 'Saudi National Day', localName: 'اليوم الوطني' },
    ],
    AE: [
      { mmdd: '01-01', name: 'New Year Day', localName: 'رأس السنة' },
      { mmdd: '03-31', name: 'Eid al-Fitr', localName: 'عيد الفطر' },
      { mmdd: '06-07', name: 'Eid al-Adha', localName: 'عيد الأضحى' },
      { mmdd: '12-02', name: 'UAE National Day', localName: 'اليوم الوطني الإماراتي' },
    ],
    GB: [
      { mmdd: '01-01', name: "New Year's Day", localName: "New Year's Day" },
      { mmdd: '05-04', name: 'Early May Bank Holiday', localName: 'May Bank Holiday' },
      { mmdd: '08-31', name: 'Summer Bank Holiday', localName: 'Summer Bank Holiday' },
      { mmdd: '12-25', name: 'Christmas Day', localName: 'Christmas Day' },
      { mmdd: '12-26', name: 'Boxing Day', localName: 'Boxing Day' },
    ],
  };

  const baseList = templates[countryCode] || templates['PK'];
  const now = new Date();
  const todayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

  return baseList.map((h) => {
    const dateStr = `${year}-${h.mmdd}`;
    const d = new Date(`${dateStr}T00:00:00`);
    const dow = d.getDay();
    const isLongWeekend = dow === 1 || dow === 5;
    const daysUntil = Math.round((d.getTime() - todayMs) / 86400000);
    return {
      date: dateStr,
      name: h.name,
      localName: h.localName,
      countryCode,
      daysUntil,
      isLongWeekend,
      rushRecommendation: isLongWeekend
        ? '+35% Family Hall & BBQ prep + extra evening waiter shift'
        : '+20% Dinner Rush prep & rider float buffer',
    };
  });
}

export async function getUpcomingHolidays(
  rawCountry = 'PK',
  year = new Date().getFullYear(),
  forceRefresh = false
): Promise<CachedApiEnvelope<HolidayAlertItem[]>> {
  const cc = ALLOWED_COUNTRIES.has(rawCountry.toUpperCase()) ? rawCountry.toUpperCase() : 'PK';
  const safeYear = Math.min(2030, Math.max(2024, Math.floor(year)));

  return cachedFetch<HolidayAlertItem[]>({
    cacheKey: `holidays:${cc}:${safeYear}`,
    provider: 'Nager.Date Public Holidays API',
    ttlMs: 24 * 60 * 60 * 1000, // 24h
    forceRefresh,
    fetcher: async () => {
      const url = `https://date.nager.at/api/v3/PublicHolidays/${safeYear}/${cc}`;
      const json = await fetchJsonWithTimeout(url, 2600);
      if (!Array.isArray(json) || json.length === 0) {
        return buildRegionalHolidayFallback(cc, safeYear);
      }

      const now = new Date();
      const todayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      return (json as Array<{ date: string; name: string; localName: string }>).map((h) => {
        const d = new Date(`${h.date}T00:00:00`);
        const dow = d.getDay();
        const isLongWeekend = dow === 1 || dow === 5;
        const daysUntil = Math.round((d.getTime() - todayMs) / 86400000);
        return {
          date: h.date,
          name: h.name,
          localName: h.localName || h.name,
          countryCode: cc,
          daysUntil,
          isLongWeekend,
          rushRecommendation: isLongWeekend
            ? '+35% Family Hall & BBQ prep + extra evening waiter shift'
            : '+20% Holiday Rush prep & rider float buffer',
        };
      });
    },
    fallback: () => buildRegionalHolidayFallback(cc, safeYear),
  });
}

// =============================================================================
// 5. THEMEALDB (key=1) & FOODISH API (Free Demo Menu Onboarding — 24h Cache)
// =============================================================================
export interface DemoMenuDish {
  id: string;
  name: string;
  category: string;
  station: 'Grill' | 'BBQ' | 'Tandoor' | 'Fryer' | 'Karahi' | 'Chinese' | 'Rice & Biryani' | 'Fast Food' | 'Continental' | 'Soup' | 'Salad & Raita' | 'Drinks' | 'Dessert' | 'Tea & Juice';
  pricePaisa: number;
  prepMinutes: number;
  allergens: string[];
  imageUrl?: string;
  source: string;
}

const FALLBACK_DEMO_DISHES: DemoMenuDish[] = [
  {
    id: 'demo-smash-double',
    name: 'Double Smash Cheese Burger',
    category: 'Burgers',
    station: 'Grill',
    pricePaisa: 89000,
    prepMinutes: 8,
    allergens: ['Gluten', 'Dairy', 'Sesame'],
    source: 'Rektrs Curated',
  },
  {
    id: 'demo-chicken-tikka-platter',
    name: 'Charcoal Malai Tikka Platter',
    category: 'BBQ',
    station: 'Grill',
    pricePaisa: 125000,
    prepMinutes: 14,
    allergens: ['Dairy'],
    source: 'Rektrs Curated',
  },
  {
    id: 'demo-mutton-karahi-half',
    name: 'Peshawari Charsi Karahi (Half)',
    category: 'Karahi',
    station: 'Karahi',
    pricePaisa: 185000,
    prepMinutes: 20,
    allergens: [],
    source: 'Rektrs Curated',
  },
  {
    id: 'demo-loaded-fries',
    name: 'Jalapeno Cheese Loaded Fries',
    category: 'Sides',
    station: 'Fryer',
    pricePaisa: 52000,
    prepMinutes: 6,
    allergens: ['Dairy'],
    source: 'Rektrs Curated',
  },
];

export async function fetchDemoMenuDishes(
  rawQuery = 'chicken',
  forceRefresh = false
): Promise<CachedApiEnvelope<DemoMenuDish[]>> {
  const query = rawQuery.replace(/[^a-zA-Z ]/g, '').trim().toLowerCase().slice(0, 24) || 'chicken';

  return cachedFetch<DemoMenuDish[]>({
    cacheKey: `themealdb:${query}`,
    provider: 'TheMealDB & Foodish Open API',
    ttlMs: 24 * 60 * 60 * 1000, // 24h
    forceRefresh,
    fetcher: async () => {
      const url = `https://www.themealdb.com/api/json/v1/1/search.php?s=${encodeURIComponent(query)}`;
      const json = (await fetchJsonWithTimeout(url, 3000)) as {
        meals?: Array<{
          idMeal: string;
          strMeal: string;
          strCategory?: string;
          strMealThumb?: string;
          strIngredient1?: string;
          strIngredient2?: string;
          strIngredient3?: string;
          strIngredient4?: string;
        }> | null;
      };

      if (!json.meals || json.meals.length === 0) {
        return FALLBACK_DEMO_DISHES;
      }

      return json.meals.slice(0, 6).map((m, idx) => {
        const ingBlob = [m.strIngredient1, m.strIngredient2, m.strIngredient3, m.strIngredient4]
          .filter(Boolean)
          .join(' ');
        const catRaw = (m.strCategory || '').toLowerCase();
        const category: DemoMenuDish['category'] =
          query.includes('burger')
            ? 'Burgers'
            : catRaw.includes('chicken') || catRaw.includes('beef')
            ? 'BBQ'
            : catRaw.includes('side') || catRaw.includes('starter')
            ? 'Sides'
            : 'Karahi';
        const station: DemoMenuDish['station'] =
          category === 'Burgers' || category === 'BBQ'
            ? 'Grill'
            : category === 'Sides'
            ? 'Fryer'
            : 'Karahi';
        const safeThumb =
          typeof m.strMealThumb === 'string' &&
          m.strMealThumb.startsWith('https://www.themealdb.com/')
            ? m.strMealThumb
            : undefined;

        return {
          id: `mealdb-${m.idMeal}`,
          name: m.strMeal.slice(0, 44),
          category,
          station,
          pricePaisa: (650 + idx * 140) * 100,
          prepMinutes: 10 + (idx % 3) * 4,
          allergens: normalizeAllergens([], ingBlob),
          imageUrl: safeThumb,
          source: 'TheMealDB',
        };
      });
    },
    fallback: () => FALLBACK_DEMO_DISHES,
  });
}

// =============================================================================
// 6. WTTR.IN FREE WEATHER SURGE (Keyless Hosted, 6h Cache = Max 4 Calls/Day)
// =============================================================================
export interface WeatherSurgePayload {
  city: string;
  tempC: number;
  feelsLikeC: number;
  condition: string;
  rainChancePct: number;
  surgeLevel: 'NORMAL' | 'HEAT_WAVE' | 'RAIN_SURGE';
  deliveryBufferMinutes: number;
  prepSuggestions: string[];
}

export async function getBranchWeatherSurge(
  rawCity = '',
  forceRefresh = false
): Promise<CachedApiEnvelope<WeatherSurgePayload>> {
  const city = rawCity.replace(/[^a-zA-Z0-9 -]/g, '').trim().slice(0, 32);
  if (!city) {
    const now = new Date().toISOString();
    return {
      provider: 'wttr.in Open Weather (6h Cached)',
      cacheKey: 'weather:not-configured',
      source: 'FALLBACK',
      fetchedAt: now,
      expiresAt: now,
      data: {
        city: '',
        tempC: 0,
        feelsLikeC: 0,
        condition: 'Branch city not configured',
        rainChancePct: 0,
        surgeLevel: 'NORMAL',
        deliveryBufferMinutes: 0,
        prepSuggestions: ['Set the branch city to load the weather prep signal.'],
      },
    };
  }

  return cachedFetch<WeatherSurgePayload>({
    cacheKey: `weather:${city.toLowerCase()}`,
    provider: 'wttr.in Open Weather (6h Cached)',
    ttlMs: 6 * 60 * 60 * 1000, // 6h
    forceRefresh,
    fetcher: async () => {
      const url = `https://wttr.in/${encodeURIComponent(city)}?format=j1`;
      const json = (await fetchJsonWithTimeout(url, 2600)) as {
        current_condition?: Array<{
          temp_C?: string;
          FeelsLikeC?: string;
          weatherDesc?: Array<{ value?: string }>;
        }>;
        weather?: Array<{
          hourly?: Array<{ chanceofrain?: string }>;
        }>;
      };
      const cur = json.current_condition?.[0];
      const tempC = Number(cur?.temp_C ?? 27);
      const feelsLikeC = Number(cur?.FeelsLikeC ?? tempC);
      const condition = cur?.weatherDesc?.[0]?.value || 'Clear & Pleasant';
      const hourlyRain = (json.weather?.[0]?.hourly || []).map((h) => Number(h.chanceofrain || 0));
      const rainChancePct = hourlyRain.length > 0 ? Math.max(...hourlyRain) : 10;

      const isRain = rainChancePct >= 45 || condition.toLowerCase().includes('rain') || condition.toLowerCase().includes('storm');
      const isHeat = !isRain && tempC >= 37;

      return {
        city,
        tempC,
        feelsLikeC,
        condition,
        rainChancePct,
        surgeLevel: isRain ? 'RAIN_SURGE' : isHeat ? 'HEAT_WAVE' : 'NORMAL',
        deliveryBufferMinutes: isRain ? 15 : isHeat ? 5 : 0,
        prepSuggestions: isRain
          ? ['+35% Crispy Fries & Fried Sides', '+40% Hot Chai / Karahi demand', 'Add +15 min rain buffer to rider ETA']
          : isHeat
          ? ['+45% Chilled Drinks & Mint Margarita stock', '+20% Dinner Delivery shift after 8 PM']
          : ['Standard balanced grill & fryer prep cadence'],
      };
    },
    fallback: () => ({
      city,
      tempC: 0,
      feelsLikeC: 0,
      condition: 'Weather unavailable',
      rainChancePct: 0,
      surgeLevel: 'NORMAL',
      deliveryBufferMinutes: 0,
      prepSuggestions: ['Weather signal unavailable — use standard prep cadence.'],
    }),
  });
}

// =============================================================================
// 7. OPTIONAL 24H-CACHED PHOTON ADDRESS SEARCH (neutral — no default city/hub;
//    distance & fee are only estimated when branch hub coordinates are supplied,
//    otherwise fee is 0 and the tenant's configured delivery zones govern)
// =============================================================================
export interface AddressEstimateResult {
  label: string;
  lat: number;
  lng: number;
  roadDistanceKm: number;
  etaMinutes: number;
  deliveryFeePaisa: number;
  feeTier: string;
  source: 'LOCAL_ZONE' | 'PHOTON_CACHED';
}

function computeRoadEstimate(
  label: string,
  lat: number,
  lng: number,
  source: 'LOCAL_ZONE' | 'PHOTON_CACHED',
  hub?: { lat: number; lng: number } | null
): AddressEstimateResult {
  if (!hub || !Number.isFinite(hub.lat) || !Number.isFinite(hub.lng)) {
    return {
      label,
      lat,
      lng,
      roadDistanceKm: 0,
      etaMinutes: 0,
      deliveryFeePaisa: 0,
      feeTier: 'Branch location not configured — delivery fee not estimated; use configured delivery zones',
      source,
    };
  }
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat - hub.lat);
  const dLng = toRad(lng - hub.lng);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(hub.lat)) * Math.cos(toRad(lat)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const geodesicKm = 2 * R * Math.asin(Math.sqrt(h));
  const roadDistanceKm = Number(Math.max(0.8, geodesicKm * 1.28).toFixed(1)); // urban road winding factor
  const etaMinutes = Math.max(12, Math.round(10 + roadDistanceKm * 3.2));

  let deliveryFeePaisa = 0;
  let feeTier = '0–3 km Free Delivery';
  if (roadDistanceKm > 7) {
    deliveryFeePaisa = 25000;
    feeTier = '7+ km Extended Zone';
  } else if (roadDistanceKm > 3) {
    deliveryFeePaisa = 15000;
    feeTier = '3–7 km Standard Zone';
  }

  return {
    label,
    lat,
    lng,
    roadDistanceKm,
    etaMinutes,
    deliveryFeePaisa,
    feeTier,
    source,
  };
}

export async function searchDeliveryAddress(
  rawQuery: string,
  allowPhoton = true,
  hub?: { lat: number; lng: number } | null
): Promise<CachedApiEnvelope<AddressEstimateResult[]>> {
  const query = rawQuery.replace(/[^a-zA-Z0-9 ,.-]/g, '').trim().slice(0, 72);

  if (!query || query.length < 3 || !allowPhoton) {
    const now = new Date().toISOString();
    return {
      provider: 'Photon (Komoot) 24h Cached',
      cacheKey: `addr:empty:${query.toLowerCase()}`,
      source: 'MEMORY_CACHE',
      fetchedAt: now,
      expiresAt: now,
      data: [],
    };
  }

  return cachedFetch<AddressEstimateResult[]>({
    cacheKey: `photon:${query.toLowerCase()}`,
    provider: 'Photon (Komoot) 24h Cached',
    ttlMs: 24 * 60 * 60 * 1000,
    fetcher: async () => {
      const bias = hub && Number.isFinite(hub.lat) && Number.isFinite(hub.lng) ? `&lat=${hub.lat}&lon=${hub.lng}` : '';
      const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=4${bias}`;
      const json = (await fetchJsonWithTimeout(url, 2400)) as {
        features?: Array<{
          geometry?: { coordinates?: [number, number] };
          properties?: { name?: string; street?: string; district?: string; city?: string };
        }>;
      };
      const photonResults: AddressEstimateResult[] = (json.features || [])
        .map((f) => {
          const coords = f.geometry?.coordinates;
          if (!coords || coords.length < 2) return null;
          const p = f.properties || {};
          const parts = [p.name, p.street, p.district, p.city].filter(Boolean);
          const lbl = parts.slice(0, 3).join(' · ') || query;
          return computeRoadEstimate(lbl, coords[1], coords[0], 'PHOTON_CACHED', hub);
        })
        .filter((x): x is AddressEstimateResult => Boolean(x));

      return photonResults.slice(0, 6);
    },
    fallback: () => [],
  });
}

export function getCacheStatsSummary(): Array<{
  cacheKey: string;
  provider: string;
  fetchedAt: string;
  expiresAt: string;
}> {
  return Array.from(memoryCache.entries()).map(([cacheKey, v]) => ({
    cacheKey,
    provider: v.provider,
    fetchedAt: new Date(v.fetchedAt).toISOString(),
    expiresAt: new Date(v.expiresAt).toISOString(),
  }));
}
