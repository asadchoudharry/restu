import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import { safeOutboundFetch, validateOutboundHttpUrl } from './security.ts';
import type { AggregatorPlatform, MenuItem } from '../../src/types/rektrs.ts';
import { isSqlConfigured, withTenantTransaction } from '../../src/db/index.ts';
import {
  decryptByocSecret,
  encryptByocSecret,
  type EncryptedSecretEnvelope,
} from '../../src/lib/crypto-vault.ts';

export type ProviderLifecycleStatus =
  | 'NOT_CONFIGURED'
  | 'CONFIGURED'
  | 'CONNECTION_TESTED'
  | 'AUTHENTICATED'
  | 'JOB_QUEUED'
  | 'JOB_SUBMITTED'
  | 'PROVIDER_ACCEPTED'
  | 'PROVIDER_COMPLETED'
  | 'FAILED';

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
  providerLifecycleStatus?: ProviderLifecycleStatus;
  externalImportId?: string;
  detail: string;
  createdAt: string;
}

const tokenCache = new Map<string, FoodpandaOAuthTokenEntry>();
const catalogSyncLogsByTenant = new DurableTenantStore<AggregatorCatalogSyncRecord[]>('foodpanda_catalog_sync_logs');

function cacheKey(tenantId: string, vendorCode: string): string {
  return `${tenantId}:${vendorCode.toLowerCase()}`;
}

function isDurableSqlStoreEnabled(): boolean {
  return isSqlConfigured() && !process.env['NODE_TEST_CONTEXT'];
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

async function getDurableFoodpandaTokenFromSql(
  tenantId: string,
  vendorCode: string
): Promise<FoodpandaOAuthTokenEntry | null> {
  if (!isDurableSqlStoreEnabled()) return null;
  try {
    const key = cacheKey(tenantId, vendorCode);
    const res = await withTenantTransaction(tenantId, (client) => client.query<{
      encrypted_access_token_json: EncryptedSecretEnvelope;
      expires_at: Date;
      updated_at: Date;
    }>(
      `SELECT encrypted_access_token_json, expires_at, updated_at
       FROM provider_oauth_tokens
       WHERE cache_key = $1 AND tenant_id = $2 AND expires_at > NOW() + INTERVAL '60 seconds'
       LIMIT 1`,
      [key, tenantId]
    ));
    const row = res.rows[0];
    if (!row) return null;
    const accessToken = decryptByocSecret(row.encrypted_access_token_json);
    const entry: FoodpandaOAuthTokenEntry = {
      tenantId,
      vendorCode,
      accessToken,
      tokenType: 'Bearer',
      expiresAtMs: new Date(row.expires_at).getTime(),
      issuedAt: new Date(row.updated_at).toISOString(),
    };
    tokenCache.set(key, entry);
    return entry;
  } catch {
    return null;
  }
}

export function setCachedFoodpandaToken(entry: FoodpandaOAuthTokenEntry): void {
  const key = cacheKey(entry.tenantId, entry.vendorCode);
  tokenCache.set(key, entry);
  if (isDurableSqlStoreEnabled()) {
    try {
      const encryptedEnvelope = encryptByocSecret(entry.accessToken);
      void withTenantTransaction(entry.tenantId, (client) =>
        client.query(
          `INSERT INTO provider_oauth_tokens (cache_key, tenant_id, provider, encrypted_access_token_json, expires_at, updated_at)
           VALUES ($1, $2, 'FOODPANDA', $3::jsonb, $4, NOW())
           ON CONFLICT (cache_key) DO UPDATE SET
             encrypted_access_token_json = EXCLUDED.encrypted_access_token_json,
             expires_at = EXCLUDED.expires_at,
             updated_at = NOW()`,
          [key, entry.tenantId, JSON.stringify(encryptedEnvelope), new Date(entry.expiresAtMs).toISOString()]
        )
      ).catch(() => {});
    } catch {
      // Ignore SQL persist failure during dev fallback
    }
  }
}

export function clearFoodpandaTokenCacheForTests(): void {
  tokenCache.clear();
  catalogSyncLogsByTenant.clear();
}

/**
 * Authenticates with Delivery Hero / Foodpanda OAuth2 /v2/login endpoint using
 * client_credentials grant, persisting the encrypted bearer token per tenant+vendor.
 */
export async function acquireFoodpandaOAuthToken(params: {
  tenantId: string;
  vendorCode: string;
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  fetchImpl?: typeof fetch;
}): Promise<{
  ok: boolean;
  accessToken?: string;
  cached?: boolean;
  expiresAt?: string;
  lifecycleStatus: ProviderLifecycleStatus;
  error?: string;
}> {
  const existing =
    getCachedFoodpandaToken(params.tenantId, params.vendorCode) ||
    (await getDurableFoodpandaTokenFromSql(params.tenantId, params.vendorCode));
  if (existing) {
    return {
      ok: true,
      accessToken: existing.accessToken,
      cached: true,
      expiresAt: new Date(existing.expiresAtMs).toISOString(),
      lifecycleStatus: 'AUTHENTICATED',
    };
  }

  const loginUrl = `${params.baseUrl.replace(/\/+$/, '')}/v2/login`;
  const urlCheck = await validateOutboundHttpUrl(loginUrl, { requireHttpsInProd: true, skipDnsLookup: Boolean(params.fetchImpl) });
  if (!urlCheck.ok) {
    return {
      ok: false,
      lifecycleStatus: 'FAILED',
      error: `SSRF_BLOCKED: ${urlCheck.reason || urlCheck.error}`,
    };
  }

  try {
    const body = new URLSearchParams({
      username: params.clientId,
      password: params.clientSecret,
      grant_type: 'client_credentials',
    }).toString();

    let status: number;
    let ok: boolean;
    let json: { access_token?: string; token_type?: string; expires_in?: number };

    if (params.fetchImpl) {
      const res = await params.fetchImpl(loginUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body,
      });
      status = res.status;
      ok = res.ok;
      if (!ok) {
        return {
          ok: false,
          lifecycleStatus: 'FAILED',
          error: `Foodpanda OAuth /v2/login returned HTTP ${status}`,
        };
      }
      json =
        typeof res.json === 'function'
          ? ((await res.json()) as { access_token?: string; token_type?: string; expires_in?: number })
          : (JSON.parse(await res.text()) as { access_token?: string; token_type?: string; expires_in?: number });
    } else {
      const res = await safeOutboundFetch(loginUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body,
        timeoutMs: 8000,
        requireHttpsInProd: true,
      });
      status = res.status;
      ok = res.ok;
      if (!ok) {
        return {
          ok: false,
          lifecycleStatus: 'FAILED',
          error: `Foodpanda OAuth /v2/login returned HTTP ${status}`,
        };
      }
      json = JSON.parse(res.bodyText) as { access_token?: string; token_type?: string; expires_in?: number };
    }

    if (!json.access_token) {
      return {
        ok: false,
        lifecycleStatus: 'FAILED',
        error: 'Foodpanda OAuth response missing access_token.',
      };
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
      lifecycleStatus: 'AUTHENTICATED',
    };
  } catch (err) {
    return {
      ok: false,
      lifecycleStatus: 'FAILED',
      error: err instanceof Error ? err.message : 'OAuth network failure',
    };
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
  lifecycleStatus: ProviderLifecycleStatus;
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
  const lifecycleStatus: ProviderLifecycleStatus =
    status === 'DONE' ? 'PROVIDER_COMPLETED' : status === 'FAILED' ? 'FAILED' : 'PROVIDER_ACCEPTED';
  const details = String(body.message || body.details || `Catalog import ${importId} -> ${status}`);
  return { importId, status, lifecycleStatus, details };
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

function mapSyncStatusToLifecycle(status: AggregatorCatalogSyncRecord['status']): ProviderLifecycleStatus {
  switch (status) {
    case 'QUEUED_OUTBOX':
      return 'JOB_QUEUED';
    case 'DELIVERED':
      return 'PROVIDER_ACCEPTED';
    case 'CALLBACK_RECEIVED':
      return 'PROVIDER_COMPLETED';
    case 'FAILED':
      return 'FAILED';
  }
}

export function recordAggregatorCatalogSync(
  tenantId: string,
  entry: Omit<AggregatorCatalogSyncRecord, 'id' | 'tenantId' | 'createdAt'>
): AggregatorCatalogSyncRecord {
  const rec: AggregatorCatalogSyncRecord = {
    id: `sync_${crypto.randomBytes(5).toString('hex')}`,
    tenantId,
    ...entry,
    providerLifecycleStatus: entry.providerLifecycleStatus || mapSyncStatusToLifecycle(entry.status),
    createdAt: new Date().toISOString(),
  };
  const existing = catalogSyncLogsByTenant.get(tenantId) || [];
  existing.unshift(rec);
  catalogSyncLogsByTenant.set(tenantId, existing.slice(0, 60));

  if (isDurableSqlStoreEnabled()) {
    void withTenantTransaction(rec.tenantId, (client) =>
      client.query(
        `INSERT INTO aggregator_catalog_sync_logs
         (id, tenant_id, platform, sync_kind, items_count, status, external_import_id, detail, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          rec.id,
          rec.tenantId,
          rec.platform,
          rec.syncKind,
          rec.itemsCount,
          rec.providerLifecycleStatus || rec.status,
          rec.externalImportId || null,
          rec.detail,
          rec.createdAt,
        ]
      )
    ).catch(() => {});
  }

  return rec;
}

export function listAggregatorCatalogSyncLogs(tenantId: string): AggregatorCatalogSyncRecord[] {
  return catalogSyncLogsByTenant.get(tenantId) || [];
}

// ============================================================================
// Phase 19: Delivery Hero / Foodpanda POS Middleware v2 Callbacks,
// Sponsorships Financial Split & Vendor Reachability (P-08)
// ============================================================================

export type FoodpandaRejectionReason =
  | 'ITEM_UNAVAILABLE'
  | 'TOO_BUSY'
  | 'CLOSED'
  | 'TECHNICAL_PROBLEM'
  | 'MENU_ACCOUNT_SETTINGS';

export type FoodpandaVendorAvailabilityState = 'OPEN' | 'CLOSED_UNTIL' | 'CLOSED_TODAY' | 'INACTIVE';

export interface ParsedDeliveryHeroDispatch {
  orderToken: string;
  orderCode: string;
  expeditionType: 'delivery' | 'pickup';
  grossTotalPaisa: number;
  platformSponsoredDiscountPaisa: number;
  vendorSponsoredDiscountPaisa: number;
  thirdPartySponsoredDiscountPaisa: number;
  netRestaurantSubtotalPaisa: number;
  callbackUrls: {
    orderAcceptedUrl?: string;
    orderRejectedUrl?: string;
    orderPickedUpUrl?: string;
    orderPreparedUrl?: string;
  };
}

function toPaisaSafe(v: unknown): number {
  const num = Number(v);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

/**
 * Parses official Delivery Hero POS Plugin v2 dispatch payload:
 * - expeditionType: 'pickup' vs 'delivery'
 * - callbackUrls: orderAcceptedUrl, orderRejectedUrl, orderPreparedUrl, orderPickedUpUrl
 * - discounts[].sponsorships[]: PLATFORM vs VENDOR vs THIRD_PARTY financial split
 */
export function parseDeliveryHeroOrderDispatch(payload: Record<string, any>): ParsedDeliveryHeroDispatch {
  const expeditionRaw = String(payload?.expeditionType || payload?.expedition_type || 'delivery').toLowerCase();
  const expeditionType: 'delivery' | 'pickup' = expeditionRaw === 'pickup' ? 'pickup' : 'delivery';
  const grossTotalPaisa = toPaisaSafe(payload?.price?.grandTotal ?? payload?.price?.totalNet ?? payload?.grandTotal ?? 0);

  let platformSponsoredDiscountPaisa = 0;
  let vendorSponsoredDiscountPaisa = 0;
  let thirdPartySponsoredDiscountPaisa = 0;

  const discounts = Array.isArray(payload?.discounts) ? payload.discounts : [];
  for (const d of discounts) {
    const sponsorships = Array.isArray(d?.sponsorships) ? d.sponsorships : [];
    if (sponsorships.length > 0) {
      for (const sp of sponsorships) {
        const sponsor = String(sp?.sponsor || '').toUpperCase();
        const amt = toPaisaSafe(sp?.amount ?? 0);
        if (sponsor === 'PLATFORM') platformSponsoredDiscountPaisa += amt;
        else if (sponsor === 'VENDOR') vendorSponsoredDiscountPaisa += amt;
        else if (sponsor === 'THIRD_PARTY') thirdPartySponsoredDiscountPaisa += amt;
      }
    } else if (d?.amount) {
      vendorSponsoredDiscountPaisa += toPaisaSafe(d.amount);
    }
  }

  // Only VENDOR-sponsored discounts reduce the restaurant's net revenue; PLATFORM & THIRD_PARTY are reimbursed
  const netRestaurantSubtotalPaisa = Math.max(0, grossTotalPaisa - vendorSponsoredDiscountPaisa);

  const cb = payload?.callbackUrls || {};
  return {
    orderToken: String(payload?.token || payload?.orderToken || ''),
    orderCode: String(payload?.code || payload?.shortCode || ''),
    expeditionType,
    grossTotalPaisa,
    platformSponsoredDiscountPaisa,
    vendorSponsoredDiscountPaisa,
    thirdPartySponsoredDiscountPaisa,
    netRestaurantSubtotalPaisa,
    callbackUrls: {
      orderAcceptedUrl: cb.orderAcceptedUrl ? String(cb.orderAcceptedUrl) : undefined,
      orderRejectedUrl: cb.orderRejectedUrl ? String(cb.orderRejectedUrl) : undefined,
      orderPickedUpUrl: cb.orderPickedUpUrl ? String(cb.orderPickedUpUrl) : undefined,
      orderPreparedUrl: cb.orderPreparedUrl ? String(cb.orderPreparedUrl) : undefined,
    },
  };
}

/**
 * Executes Delivery Hero / Foodpanda v2 outbound callback:
 * - order_accepted -> POST callbackUrls.orderAcceptedUrl
 * - order_rejected -> POST callbackUrls.orderRejectedUrl
 * - order_prepared -> POST callbackUrls.orderPreparedUrl
 */
export async function sendFoodpandaOrderCallback(params: {
  action: 'order_accepted' | 'order_rejected' | 'order_prepared';
  callbackUrl: string;
  accessToken: string;
  remoteOrderId: string;
  rejectionReason?: FoodpandaRejectionReason;
  rejectionMessage?: string;
  fetchImpl?: typeof fetch;
}): Promise<{
  ok: boolean;
  httpStatus: number | null;
  action: string;
  message: string;
}> {
  if (!params.callbackUrl) {
    return { ok: false, httpStatus: null, action: params.action, message: 'Callback URL is required.' };
  }
  const urlCheck = await validateOutboundHttpUrl(params.callbackUrl, { skipDnsLookup: Boolean(params.fetchImpl) });
  if (!urlCheck.ok) {
    return {
      ok: false,
      httpStatus: null,
      action: params.action,
      message: `Blocked Foodpanda callback URL: ${urlCheck.reason}`,
    };
  }

  const body: Record<string, unknown> =
    params.action === 'order_accepted'
      ? {
          status: 'order_accepted',
          remoteOrderId: params.remoteOrderId,
          acceptanceTime: new Date().toISOString(),
        }
      : params.action === 'order_rejected'
        ? {
            status: 'order_rejected',
            reason: params.rejectionReason || 'TOO_BUSY',
            message: params.rejectionMessage || 'Order rejected by POS operator',
          }
        : {
            status: 'order_prepared',
            remoteOrderId: params.remoteOrderId,
            preparedAt: new Date().toISOString(),
          };

  try {
    const doFetch = params.fetchImpl || safeOutboundFetch;
    const resp = await doFetch(params.callbackUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${params.accessToken}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    return {
      ok: resp.ok,
      httpStatus: resp.status,
      action: params.action,
      message: resp.ok
        ? `Foodpanda ${params.action} acknowledged (HTTP ${resp.status}).`
        : `Foodpanda ${params.action} returned HTTP ${resp.status}.`,
    };
  } catch (err) {
    return {
      ok: false,
      httpStatus: null,
      action: params.action,
      message: err instanceof Error ? `Foodpanda callback failed: ${err.message}` : 'Foodpanda callback failed',
    };
  }
}

/**
 * PUT Vendor Availability / Reachability to Delivery Hero POS Middleware v2:
 * /v2/chains/:chainCode/remoteVendors/:remoteVendorId/availability
 */
export async function updateFoodpandaVendorReachability(params: {
  baseUrl: string;
  chainCode: string;
  remoteVendorId: string;
  accessToken: string;
  availabilityState: FoodpandaVendorAvailabilityState;
  closedUntilIso?: string;
  reason?: string;
  fetchImpl?: typeof fetch;
}): Promise<{
  ok: boolean;
  httpStatus: number | null;
  availabilityState: FoodpandaVendorAvailabilityState;
  endpoint: string;
  message: string;
}> {
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  const endpoint = `${cleanBase}/v2/chains/${encodeURIComponent(params.chainCode)}/remoteVendors/${encodeURIComponent(params.remoteVendorId)}/availability`;
  const urlCheck = await validateOutboundHttpUrl(endpoint, { skipDnsLookup: Boolean(params.fetchImpl) });
  if (!urlCheck.ok) {
    return {
      ok: false,
      httpStatus: null,
      availabilityState: params.availabilityState,
      endpoint,
      message: `Blocked vendor availability URL: ${urlCheck.reason}`,
    };
  }

  const payload: Record<string, unknown> = {
    availabilityState: params.availabilityState,
    platformKey: 'FP_PK',
    platformRestaurantId: params.remoteVendorId,
  };
  if (params.availabilityState === 'CLOSED_UNTIL' && params.closedUntilIso) {
    payload.closedUntil = params.closedUntilIso;
  }
  if (params.reason) {
    payload.closedReason = params.reason;
  }

  try {
    const doFetch = params.fetchImpl || safeOutboundFetch;
    const resp = await doFetch(endpoint, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${params.accessToken}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
    });
    return {
      ok: resp.ok,
      httpStatus: resp.status,
      availabilityState: params.availabilityState,
      endpoint,
      message: resp.ok
        ? `Foodpanda store availability set to ${params.availabilityState} (HTTP ${resp.status}).`
        : `Foodpanda availability PUT returned HTTP ${resp.status}.`,
    };
  } catch (err) {
    return {
      ok: false,
      httpStatus: null,
      availabilityState: params.availabilityState,
      endpoint,
      message: err instanceof Error ? `Foodpanda availability failed: ${err.message}` : 'Foodpanda availability failed',
    };
  }
}
