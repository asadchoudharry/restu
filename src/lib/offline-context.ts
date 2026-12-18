/**
 * Offline session/menu cache for the SAME tenant address.
 *
 * Owner clarification 2026-12-18: waiter/cashier keep using
 * sarayenawab.zillbill.com/waiter|/pos — no separate local address to
 * remember. The service worker serves the app shell offline; this
 * cache serves the last signed-in context (menu, tables, Edge Hub
 * address/token, held orders) so a refresh with the internet down
 * lands back on the working terminal instead of "Loading…" forever,
 * and orders flow to the Cashier PC Edge Hub over the LAN.
 *
 * Deliberately trimmed: no journals, customers, staff list, audit,
 * gift cards or finance data ever lands in localStorage. The cache is
 * per-host (tenant address), expires after 24h, and is cleared the
 * moment the server says the session is locked/logged out — a locked
 * terminal must never resurrect a session from cache. It is NOT in
 * service-worker storage (PWA-001); it is this device's localStorage,
 * same trust level as the offline outbox already stored there.
 */
import type { SystemContextPayload } from '../types/rektrs.ts';

const KEY_PREFIX = 'zillbill_offline_ctx_v1:';
export const OFFLINE_CTX_MAX_AGE_MS = 24 * 60 * 60 * 1000;

interface CachedOfflineContext {
  savedAt: number;
  ctx: SystemContextPayload;
}

function cacheKey(hostname?: string): string {
  const host = hostname || (typeof window !== 'undefined' ? window.location.hostname : 'unknown');
  return `${KEY_PREFIX}${host.toLowerCase()}`;
}

/** The trimmed context an offline terminal actually needs. */
export function trimContextForOffline(ctx: SystemContextPayload): SystemContextPayload {
  const trimmed = {
    tenantId: ctx.tenantId,
    tenantName: ctx.tenantName,
    isSandbox: ctx.isSandbox,
    onboarded: ctx.onboarded,
    snapshotVersion: ctx.snapshotVersion,
    branchName: ctx.branchName,
    currency: ctx.currency,
    user: ctx.user
      ? { id: ctx.user.id, name: ctx.user.name, role: ctx.user.role }
      : null,
    shift: ctx.shift,
    modules: ctx.modules,
    active_modules: (ctx as { active_modules?: string[] }).active_modules,
    catalog: ctx.catalog,
    menuSections: ctx.menuSections,
    // Held/Open only: paid history is finance data, not needed offline.
    orders: (ctx.orders || []).filter((o) => o.status === 'HELD' || o.status === 'FIRED'),
    kdsTickets: ctx.kdsTickets,
    tables: ctx.tables,
    waitlist: [],
    reservations: [],
    ingredients: [],
    stockLogs: [],
    riders: [],
    customers: [],
    giftCards: [],
    corporates: [],
    journals: [],
    zReports: [],
    auditLogs: [],
    staff: [],
    aggregators: [],
    feedbacks: [],
    enterprise: {
      networkSettings: ctx.enterprise?.networkSettings,
      lanMeshNodes: ctx.enterprise?.lanMeshNodes || [],
    },
    happyHourActive: ctx.happyHourActive,
    sendqonOutbox: [],
    intercomPings: [],
    taxConfig: ctx.taxConfig,
    khataEvents: [],
    businessProfile: ctx.businessProfile,
    enterpriseProfile: ctx.enterpriseProfile,
  };
  return trimmed as unknown as SystemContextPayload;
}

export function saveOfflineContext(ctx: SystemContextPayload, hostname?: string): boolean {
  if (typeof window === 'undefined') return false;
  // Only a real signed-in production session is cached. Sandbox and
  // lock-screen contexts clear instead of saving.
  if (!ctx?.user || ctx.isSandbox) {
    clearOfflineContext(hostname);
    return false;
  }
  try {
    const payload: CachedOfflineContext = { savedAt: Date.now(), ctx: trimContextForOffline(ctx) };
    window.localStorage.setItem(cacheKey(hostname), JSON.stringify(payload));
    return true;
  } catch {
    return false; // quota/private mode: offline refresh degrades, never crashes
  }
}

export function loadOfflineContext(
  hostname?: string,
  nowMs: number = Date.now()
): SystemContextPayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(cacheKey(hostname));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedOfflineContext;
    if (!parsed?.ctx?.user || !parsed.savedAt) return null;
    if (nowMs - parsed.savedAt > OFFLINE_CTX_MAX_AGE_MS) {
      clearOfflineContext(hostname);
      return null;
    }
    return parsed.ctx;
  } catch {
    return null;
  }
}

export function clearOfflineContext(hostname?: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(cacheKey(hostname));
  } catch {
    // ignore
  }
}
