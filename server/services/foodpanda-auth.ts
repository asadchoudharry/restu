import crypto from 'crypto';
import { validateOutboundHttpUrl } from './security.ts';
import type { AggregatorPlatform, MenuItem } from '../../src/types/rektrs.ts';

export interface FoodpandaOAuthTokenEntry {
  tenantId: string;
  vendorCode: string;
  accessToken: string;
  tokenType: string;
  expiresAtMs: number;
  issuedAt: string;
}

export interface AggregatorCatalogSyncRecord {
  id: string;
  tenantId: string;
  platform: AggregatorPlatform;
  syncKind: 'CATALOG_PUSH' | 'MENU_IMPORT_CALLBACK' | 'AVAILABILITY_86' | 'OPENING_HOURS_BUSY';
  itemsCount: number;
  status: 'DELIVERED' | 'QUEUED_OUTBOX' | 'CALLBACK_RECEIVED' | 'FAILED';
  externalImportId?: string;
  detail: string;
  createdAt: string;
}

const tokenCache = new Map<string, FoodpandaOAuthTokenEntry>();
const catalogSyncLogsByTenant = new Map<string, AggregatorCatalogSyncRecord[]>();

function cacheKey(tenantId: string, vendorCode: string): string {
  return `${tenantId}:${vendorCode.toLowerCase()}`;
}

export function getCachedFoodpandaToken(tenantId: string, vendorCode: string, nowMs = Date.now()): FoodpandaOAuthTokenEntry | null {
  const entry = tokenCache.get(cacheKey(tenantId, vendorCode));
  if (!entry) return null;
  // Refresh 60 seconds prior to expiry
  if (entry.expiresAtMs - 60_000 <= nowMs) {
    tokenCache.delete(cacheKey(tenantId, vendorCode));
    return null;
  }
  return entry;
}

export function setCachedFoodpandaToken(entry: FoodpandaOAuthTokenEntry): void {
  tokenCache.set(cacheKey(entry.tenantId, entry.vendorCode), entry);
}

export function clearFoodpandaTokenCacheForTests(): void {
  tokenCache.clear();
  catalogSyncLogsByTenant.clear();
}

/**
 * Authenticates with Delivery Hero / Foodpanda OAuth2 /v2/login endpoint using
 * client_credentials grant, caching the bearer token per tenant+vendor.
 */
export async function acquireFoodpandaOAuthToken(params: {
  tenantId: string;
  vendorCode: string;
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; accessToken?: string; cached?: boolean; expiresAt?: string; error?: string }> {
  const existing = getCachedFoodpandaToken(params.tenantId, params.vendorCode);
  if (existing) {
    return {
      ok: true,
      accessToken: existing.accessToken,
      cached: true,
      expiresAt: new Date(existing.expiresAtMs).toISOString(),
    };
  }

  const loginUrl = `${params.baseUrl.replace(/\/+$/, '')}/v2/login`;
  const urlCheck = await validateOutboundHttpUrl(loginUrl);
  if (!urlCheck.ok) {
    return { ok: false, error: `SSRF_BLOCKED: ${urlCheck.reason || urlCheck.error}` };
  }

  const doFetch = params.fetchImpl || fetch;
  try {
    const body = new URLSearchParams({
      username: params.clientId,
      password: params.clientSecret,
      grant_type: 'client_credentials',
    });
    const res = await doFetch(loginUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: body.toString(),
    });
    if (!res.ok) {
      return { ok: false, error: `Foodpanda OAuth /v2/login returned HTTP ${res.status}` };
    }
    const json = (await res.json()) as { access_token?: string; token_type?: string; expires_in?: number };
    if (!json.access_token) {
      return { ok: false, error: 'Foodpanda OAuth response missing access_token.' };
    }
    const expiresInSec = Math.max(120, Math.min(86400, Number(json.expires_in) || 3600));
    const expiresAtMs = Date.now() + expiresInSec * 1000;
    setCachedFoodpandaToken({
      tenantId: params.tenantId,
      vendorCode: params.vendorCode,
      accessToken: json.access_token,
      tokenType: json.token_type || 'Bearer',
      expiresAtMs,
      issuedAt: new Date().toISOString(),
    });
    return {
      ok: true,
      accessToken: json.access_token,
      cached: false,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'OAuth network failure' };
  }
}

/**
 * Builds Delivery Hero / Foodpanda Catalog Push JSON payload from POS catalog items.
 * Strictly converts integer paisa to 2-decimal string without floating-point accumulation errors.
 */
export function paisaToFixedDecimalString(paisa: number): string {
  const safe = Math.max(0, Math.round(paisa));
  const major = Math.floor(safe / 100);
  const minor = safe % 100;
  return `${major}.${String(minor).padStart(2, '0')}`;
}

export function buildFoodpandaCatalogPushPayload(params: {
  vendorCode: string;
  platform: AggregatorPlatform;
  catalog: MenuItem[];
  callbackUrl: string;
}): {
  catalog: {
    items: Record<
      string,
      {
        id: string;
        type: 'product';
        title: { default: string };
        price: string;
        active: boolean;
        category: string;
        sku: string;
      }
    >;
  };
  vendors: string[];
  callbackUrl: string;
  itemsCount: number;
} {
  const items: Record<
    string,
    {
      id: string;
      type: 'product';
      title: { default: string };
      price: string;
      active: boolean;
      category: string;
      sku: string;
    }
  > = {};

  for (const item of params.catalog) {
    const channelPrice =
      params.platform === 'FOODPANDA'
        ? item.channelPrices?.FOODPANDA ?? item.pricePaisa
        : params.platform === 'YANGO_FOOD'
          ? item.channelPrices?.YANGO ?? item.pricePaisa
          : item.channelPrices?.KRAVE_MART ?? item.pricePaisa;

    items[item.id] = {
      id: item.id,
      type: 'product',
      title: { default: item.name },
      price: paisaToFixedDecimalString(channelPrice),
      active: !item.soldOut86,
      category: item.category,
      sku: item.barcode || item.id,
    };
  }

  return {
    catalog: { items },
    vendors: [params.vendorCode || 'VENDOR-UNSET'],
    callbackUrl: params.callbackUrl,
    itemsCount: Object.keys(items).length,
  };
}

export function parseFoodpandaMenuImportCallback(body: Record<string, unknown>): {
  importId: string;
  status: 'DONE' | 'FAILED' | 'IN_PROGRESS';
  details: string;
} {
  const importId = String(body.catalogImportId || body.importId || body.id || `imp_${Date.now()}`);
  const rawStatus = String(body.status || 'DONE').toUpperCase();
  const status: 'DONE' | 'FAILED' | 'IN_PROGRESS' =
    rawStatus === 'FAILED' || rawStatus === 'ERROR'
      ? 'FAILED'
      : rawStatus === 'IN_PROGRESS' || rawStatus === 'PENDING'
        ? 'IN_PROGRESS'
        : 'DONE';
  const details = String(body.message || body.details || `Catalog import ${importId} -> ${status}`);
  return { importId, status, details };
}

export function buildOpeningHoursSyncPayload(params: {
  vendorCode: string;
  paused: boolean;
  busyModeMinutes?: number;
  schedule?: Array<{ day: string; open: string; close: string }>;
}): {
  vendorCode: string;
  availabilityState: 'OPEN' | 'CLOSED_TEMPORARILY' | 'BUSY_DELAYED';
  busyDelayMinutes: number;
  schedule: Array<{ day: string; open: string; close: string }>;
  updatedAt: string;
} {
  const delay = Math.max(0, Math.min(120, Math.round(params.busyModeMinutes || 0)));
  return {
    vendorCode: params.vendorCode,
    availabilityState: params.paused ? 'CLOSED_TEMPORARILY' : delay > 0 ? 'BUSY_DELAYED' : 'OPEN',
    busyDelayMinutes: delay,
    schedule:
      params.schedule && params.schedule.length > 0
        ? params.schedule
        : [
            { day: 'MON', open: '11:00', close: '23:59' },
            { day: 'TUE', open: '11:00', close: '23:59' },
            { day: 'WED', open: '11:00', close: '23:59' },
            { day: 'THU', open: '11:00', close: '23:59' },
            { day: 'FRI', open: '12:00', close: '01:00' },
            { day: 'SAT', open: '12:00', close: '01:00' },
            { day: 'SUN', open: '12:00', close: '23:59' },
          ],
    updatedAt: new Date().toISOString(),
  };
}

export function recordAggregatorCatalogSync(
  tenantId: string,
  entry: Omit<AggregatorCatalogSyncRecord, 'id' | 'tenantId' | 'createdAt'>
): AggregatorCatalogSyncRecord {
  const rec: AggregatorCatalogSyncRecord = {
    id: `sync_${crypto.randomBytes(5).toString('hex')}`,
    tenantId,
    ...entry,
    createdAt: new Date().toISOString(),
  };
  const existing = catalogSyncLogsByTenant.get(tenantId) || [];
  existing.unshift(rec);
  catalogSyncLogsByTenant.set(tenantId, existing.slice(0, 60));
  return rec;
}

export function listAggregatorCatalogSyncLogs(tenantId: string): AggregatorCatalogSyncRecord[] {
  return catalogSyncLogsByTenant.get(tenantId) || [];
}
