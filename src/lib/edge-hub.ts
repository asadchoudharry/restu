/**
 * Cashier PC Edge Hub — web client (owner-approved 2026-12-18).
 *
 * The Windows print agent on the cashier PC is the restaurant's local
 * server when the internet is down but the router LAN is up. Contract
 * (agent lane builds the server side on the same port as the existing
 * LAN print intake):
 *
 *   LAN  http://<cashier-pc-ip>:18181
 *   POST /edge/orders            { uuid, tableId/tableName,
 *                                  items: [{ itemId, qty, unitPricePaisa,
 *                                  discountPaisa, note, seatNo, courseNo,
 *                                  modifiers }], waiterName, orderType }
 *                                  x-edge-token
 *   GET  /edge/orders?status=HELD,FIRED   (orders in paisa contract)
 *   POST /edge/orders/:uuid/pay  { method:'CASH'|'MANUAL', amountPaisa,
 *                                  reference }
 *   GET  /edge/health
 *   PUT  /edge/menu-snapshot     canonical { items:[pricePaisa], rules:
 *                                  {serviceChargeBps, serviceChargeApplyTo,
 *                                  taxBps, taxConfigured} } (throttled)
 * All money integer paisa — same contract agent->cloud sync uses.
 *
 * The hub address comes from the existing Router/LAN settings
 * (ctx.enterprise.networkSettings.hubLanUrl, saved per terminal by
 * EnterpriseSuiteHubView into the LAN hub config). Only the host is
 * taken from that setting; the Edge Hub always listens on 18181.
 *
 * Duplicate rule: the SAME uuid is the cloud idempotency key and the
 * Edge Hub uuid, so a cloud attempt that actually landed and an Edge
 * copy can never become two orders after sync.
 */
import type { Order, OrderItem, SystemContextPayload } from '../types/rektrs.ts';
import { getLanHubConfig, normalizeLanBaseUrl } from '../utils/offlineQueue.ts';

export const EDGE_HUB_PORT = 18181;
const EDGE_TOKEN_KEY = 'zillbill_edge_token_v1';
const SNAPSHOT_STATE_KEY = 'zillbill_edge_snapshot_v1';

export type EdgeErrorKind = 'NO_HUB_ADDRESS' | 'PERMISSION' | 'UNREACHABLE' | 'HTTP';

export class EdgeHubError extends Error {
  kind: EdgeErrorKind;
  status?: number;
  constructor(kind: EdgeErrorKind, message: string, status?: number) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

/** Raw order shape returned by the agent (fields beyond the contract are
 *  read defensively — the agent may add totals/numbers). */
export interface EdgeOrderRaw {
  uuid: string;
  offNumber?: string;
  localNumber?: string;
  orderNumber?: string;
  tableId?: string;
  tableName?: string;
  items?: Array<Partial<OrderItem> & Record<string, unknown>>;
  waiterName?: string;
  orderType?: string;
  channel?: string;
  status?: string;
  subtotalPaisa?: number;
  discountPaisa?: number;
  taxPaisa?: number;
  serviceChargePaisa?: number;
  totalPaisa?: number;
  createdAt?: string;
  [key: string]: unknown;
}

/**
 * Resolve the Edge Hub base URL from the Router/LAN setting.
 * Accepts "192.168.1.50", "http://192.168.1.50", "http://192.168.1.50:9123"
 * (old placeholder port) — always returns http://<host>:18181.
 * Returns '' when no hub address is configured anywhere.
 */
export function resolveEdgeHubBaseUrl(hubLanUrl?: string | null): string {
  let raw = String(hubLanUrl || '').trim();
  if (!raw && typeof window !== 'undefined') {
    try {
      raw = getLanHubConfig().lanBaseUrl || '';
    } catch {
      raw = '';
    }
  }
  if (!raw) return '';
  const normalized = normalizeLanBaseUrl(raw);
  try {
    const url = new URL(normalized);
    if (!url.hostname) return '';
    return `http://${url.hostname}:${EDGE_HUB_PORT}`;
  } catch {
    return '';
  }
}

export function edgeHubBaseUrlFromCtx(ctx: SystemContextPayload): string {
  return resolveEdgeHubBaseUrl(ctx.enterprise?.networkSettings?.hubLanUrl);
}

/**
 * P06 stable local name (mDNS): http://<tenant>-pos.local:18181.
 * Survives router IP changes; used as the automatic fallback when the
 * IP address does not answer. Same UUID on retry = no duplicate order.
 */
export function edgeHubNameUrlFromCtx(ctx: SystemContextPayload): string {
  const name = String(ctx.enterprise?.networkSettings?.hubLocalName || '').trim().toLowerCase();
  return /^[a-z0-9][a-z0-9-]{0,62}\.local$/.test(name) ? `http://${name}:${EDGE_HUB_PORT}` : '';
}

/** IP first, stable name second — only on unreachable, never on HTTP errors. */
async function edgeFetchWithNameFallback(
  ctx: SystemContextPayload,
  path: string,
  init: RequestInit & { timeoutMs?: number } = {}
): Promise<Response> {
  const baseUrl = edgeHubBaseUrlFromCtx(ctx);
  try {
    return await edgeFetch(baseUrl, path, init, ctx);
  } catch (err) {
    const nameUrl = edgeHubNameUrlFromCtx(ctx);
    if (err instanceof EdgeHubError && err.kind === 'UNREACHABLE' && nameUrl && nameUrl !== baseUrl) {
      return edgeFetch(nameUrl, path, init, ctx);
    }
    throw err;
  }
}

/**
 * Edge token provisioning (no owner copy-paste in the normal path):
 * the cloud derives the Edge device token from the enrolled cashier-PC
 * station record and provisions it to every signed-in terminal in ctx
 * (enterprise.networkSettings.edgeToken) — waiter/Till just use it.
 * An owner-entered override (Hardware settings, copied from the agent
 * GUI) wins over the derived value server-side. A per-device stored
 * token is the last fallback. The web never invents/hardcodes a secret.
 */
export function resolveEdgeToken(ctx?: SystemContextPayload | null): string {
  const fromCtx = (ctx?.enterprise?.networkSettings as { edgeToken?: string } | undefined)?.edgeToken;
  if (fromCtx) return String(fromCtx);
  if (typeof window !== 'undefined') {
    try {
      return window.localStorage.getItem(EDGE_TOKEN_KEY) || '';
    } catch {
      return '';
    }
  }
  return '';
}

async function edgeFetch(
  baseUrl: string,
  path: string,
  init: RequestInit & { timeoutMs?: number } = {},
  ctx?: SystemContextPayload | null
): Promise<Response> {
  if (!baseUrl) {
    throw new EdgeHubError(
      'NO_HUB_ADDRESS',
      'Cashier PC ka LAN address set nahi hai — Admin mein Router/LAN settings mein hub address likhein.'
    );
  }
  const { timeoutMs = 6000, ...rest } = init;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  const token = resolveEdgeToken(ctx);
  try {
    // targetAddressSpace:'local' is what makes Chrome raise the Local
    // Network Access permission prompt for an https page talking to a
    // LAN http address (and is required by newer Chrome builds).
    const res = await fetch(`${baseUrl}${path}`, {
      ...rest,
      signal: abort.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { 'x-edge-token': token } : {}),
        ...(rest.headers || {}),
      },
      targetAddressSpace: 'local',
    } as RequestInit);
    if (!res.ok) {
      const data = (await res.clone().json().catch(() => null)) as { message?: string; error?: string } | null;
      throw new EdgeHubError('HTTP', data?.message || data?.error || `Cashier PC ne order qabool nahi kiya (HTTP ${res.status}).`, res.status);
    }
    return res;
  } catch (err) {
    if (err instanceof EdgeHubError) throw err;
    // A blocked Local Network Access permission and a dead hub both
    // surface as a TypeError; the Permissions API separates them when
    // Chrome exposes it.
    let permissionDenied = false;
    try {
      const perms = ((typeof navigator !== 'undefined' ? navigator : undefined) as Navigator & {
        permissions?: { query: (d: { name: string }) => Promise<{ state: string }> };
      } | undefined)?.permissions;
      if (perms?.query) {
        const status = await perms.query({ name: 'local-network-access' });
        permissionDenied = status.state === 'denied';
      }
    } catch {
      permissionDenied = false;
    }
    if (permissionDenied) {
      throw new EdgeHubError(
        'PERMISSION',
        'Local Network permission nahi mili — Chrome ki site settings mein "Local Network Access" Allow karein, phir "Connect to Restaurant Network" dobara dabayein.'
      );
    }
    throw new EdgeHubError(
      'UNREACHABLE',
      'Cashier PC se rabta nahi hua — restaurant Wi-Fi par hon aur cashier PC on ho, phir dobara try karein.'
    );
  } finally {
    clearTimeout(timer);
  }
}

/**
 * "Connect to Restaurant Network" — one user-gesture health call so
 * Chrome shows the Local Network Access prompt while the waiter is
 * looking at the screen, not mid-order.
 */
export async function connectToRestaurantNetwork(
  ctx: SystemContextPayload
): Promise<{ ok: true; baseUrl: string }> {
  const baseUrl = edgeHubBaseUrlFromCtx(ctx);
  await edgeFetchWithNameFallback(ctx, '/edge/health', { method: 'GET', timeoutMs: 8000 });
  return { ok: true, baseUrl };
}

export interface PostEdgeOrderInput {
  uuid: string;
  tableId?: string;
  tableName?: string;
  items: OrderItem[];
  waiterName: string;
  orderType: string;
}

export async function postEdgeOrder(
  ctx: SystemContextPayload,
  input: PostEdgeOrderInput
): Promise<{ uuid: string; offNumber?: string; duplicate?: boolean }> {
  const res = await edgeFetchWithNameFallback(
    ctx,
    '/edge/orders',
    {
      method: 'POST',
      body: JSON.stringify({
        uuid: input.uuid,
        tableId: input.tableId,
        tableName: input.tableName,
        waiterName: input.waiterName,
        orderType: input.orderType,
        items: input.items.map((it) => ({
          itemId: it.itemId,
          name: it.name,
          urduName: it.urduName,
          station: it.station,
          qty: it.qty,
          unitPricePaisa: it.unitPricePaisa,
          discountPaisa: it.discountPaisa || 0,
          note: it.note,
          seatNo: it.seatNo,
          courseNo: it.courseNo,
          modifiers: it.modifiers || [],
        })),
      }),
      timeoutMs: 8000,
    }
  );
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const order = (data.order || data) as Record<string, unknown>;
  return {
    uuid: String(order.uuid || input.uuid),
    offNumber: String(order.offNumber || order.localNumber || order.orderNumber || '') || undefined,
    duplicate: Boolean(data.duplicate || order.duplicate || order.deduplicated),
  };
}

export async function fetchEdgeOrders(ctx: SystemContextPayload): Promise<Order[]> {
  const baseUrl = edgeHubBaseUrlFromCtx(ctx);
  // The Till only surfaces this while offline, so an online Till
  // without a hub configured stays quiet.
  if (!baseUrl) {
    throw new EdgeHubError(
      'NO_HUB_ADDRESS',
      'Cashier PC ka LAN address set nahi hai — Admin mein Router/LAN settings mein hub address likhein.'
    );
  }
  const res = await edgeFetchWithNameFallback(ctx, '/edge/orders?status=HELD,FIRED', { method: 'GET' });
  const data = (await res.json().catch(() => ({}))) as { orders?: EdgeOrderRaw[] } | EdgeOrderRaw[];
  const list = Array.isArray(data) ? data : Array.isArray(data.orders) ? data.orders : [];
  return list
    .filter((o) => o && o.uuid && (o.status === 'HELD' || o.status === 'FIRED' || !o.status))
    .map((o) => mapEdgeOrderToOrder(o));
}

export async function payEdgeOrder(
  ctx: SystemContextPayload,
  uuid: string,
  method: 'CASH' | 'MANUAL',
  amountPaisa: number,
  reference?: string
): Promise<void> {
  await edgeFetchWithNameFallback(
    ctx,
    `/edge/orders/${encodeURIComponent(uuid)}/pay`,
    {
      method: 'POST',
      body: JSON.stringify({ method, amountPaisa, ...(reference ? { reference } : {}) }),
      timeoutMs: 8000,
    }
  );
}

/** OFF number shown on the Till card / receipt for a local order. */
export function edgeOffNumber(raw: Pick<EdgeOrderRaw, 'uuid' | 'offNumber' | 'localNumber' | 'orderNumber'>): string {
  const given = raw.offNumber || raw.localNumber || raw.orderNumber;
  if (given) return /^OFF/i.test(given) ? given : `OFF-${given}`;
  return `OFF-${String(raw.uuid || '').replace(/[^a-z0-9]/gi, '').slice(-6).toUpperCase() || 'LOCAL'}`;
}

export function isEdgeOrder(order: Pick<Order, 'id'> | null | undefined): boolean {
  return Boolean(order && typeof order.id === 'string' && order.id.startsWith('edge:'));
}

export function edgeUuidOf(order: Order): string {
  const marked = (order as Order & { edgeUuid?: string }).edgeUuid;
  if (marked) return marked;
  return order.id.startsWith('edge:') ? order.id.slice('edge:'.length) : order.idempotencyKey || order.id;
}

/**
 * Map an Edge Hub order onto the Till's Order shape so Bill View,
 * pre-bill print and the receipt modal/print path work unchanged.
 * Tax/service charge are taken ONLY from the agent's figures — never
 * invented here (tax-zero rule: no configured tax = exactly 0).
 */
export function mapEdgeOrderToOrder(raw: EdgeOrderRaw): Order {
  const items: OrderItem[] = (Array.isArray(raw.items) ? raw.items : []).map((it, idx) => ({
    lineId: String(it.lineId || `edge-${raw.uuid}-${idx}`),
    itemId: String(it.itemId || (it as Record<string, unknown>).menuItemId || ''),
    name: String(it.name || 'Item'),
    urduName: it.urduName || (it as Record<string, unknown>).nameUrdu ? String(it.urduName || (it as Record<string, unknown>).nameUrdu) : undefined,
    station: (it.station as OrderItem['station']) || 'Grill',
    prepMinutes: Number(it.prepMinutes) || 0,
    qty: Math.max(0, Number(it.qty) || 0),
    unitPricePaisa: Math.max(0, Number(it.unitPricePaisa) || 0),
    discountPaisa: Math.max(0, Number(it.discountPaisa) || 0),
    seatNo: it.seatNo ? Number(it.seatNo) : undefined,
    courseNo: (it.courseNo as 1 | 2 | 3 | undefined) || undefined,
    note: it.note ? String(it.note) : undefined,
    modifiers: Array.isArray(it.modifiers) ? (it.modifiers as OrderItem['modifiers']) : [],
  }));
  const subtotalPaisa =
    raw.subtotalPaisa != null
      ? Number(raw.subtotalPaisa) || 0
      : items.reduce((sum, it) => sum + Math.max(0, it.unitPricePaisa * it.qty - it.discountPaisa), 0);
  const discountPaisa = Math.max(0, Number(raw.discountPaisa) || 0);
  const taxPaisa = Math.max(0, Number(raw.taxPaisa) || 0);
  const serviceChargePaisa = Math.max(0, Number(raw.serviceChargePaisa) || 0);
  const totalPaisa =
    raw.totalPaisa != null
      ? Number(raw.totalPaisa) || 0
      : Math.max(0, subtotalPaisa - discountPaisa + taxPaisa + serviceChargePaisa);
  const order: Order & { edgeUuid: string; waiterName?: string } = {
    id: `edge:${raw.uuid}`,
    edgeUuid: raw.uuid,
    waiterName: raw.waiterName,
    orderNumber: edgeOffNumber(raw),
    idempotencyKey: raw.uuid,
    shiftId: '',
    channel: ((raw.orderType || raw.channel || 'DINE_IN') as Order['channel']),
    tableId: raw.tableId,
    tableName: raw.tableName,
    deliveryFeePaisa: 0,
    status: raw.status === 'HELD' ? 'HELD' : 'FIRED',
    items,
    subtotalPaisa,
    discountPaisa,
    taxPaisa,
    taxRateLabel: '',
    tipPaisa: 0,
    serviceChargePaisa,
    totalPaisa,
    tenders: [],
    changeDuePaisa: 0,
    createdAt: raw.createdAt || new Date().toISOString(),
  };
  return order;
}

/**
 * Cloud + local Held/Open, merged. An Edge order whose uuid already
 * exists in the cloud list (same idempotency key — it synced) is
 * dropped, so the cashier never sees the same order twice.
 */
export function mergeHeldOrders(cloud: Order[], edge: Order[]): Order[] {
  const cloudKeys = new Set<string>();
  for (const o of cloud) {
    if (o.idempotencyKey) cloudKeys.add(o.idempotencyKey);
    cloudKeys.add(o.id);
  }
  const localOnly = edge.filter((o) => !cloudKeys.has(edgeUuidOf(o)) && !cloudKeys.has(o.id));
  return [...localOnly, ...cloud];
}

/**
 * Canonical menu/settings snapshot for the agent (offline pricing/KOT).
 * Same shape the cloud GET /api/v1/edge/menu-snapshot returns and the
 * agent stores: items pricePaisa + rules in bps. Tax is configured ONLY
 * when a fiscal/dual-tax module is active with a real authority/rate
 * (mirrors server isOrderTaxChargeable) — No-Tax tenant = taxBps 0.
 */
export function buildMenuSnapshot(ctx: SystemContextPayload): Record<string, unknown> {
  const bp = ctx.businessProfile;
  const serviceChargeBps = bp?.serviceChargeEnabled
    ? Math.max(0, Math.min(3000, Math.round(Number(bp.serviceChargeBps ?? 1000))))
    : 0;
  const serviceChargeApplyTo: string[] = [];
  if (serviceChargeBps > 0) {
    if (bp?.serviceChargeApplyDineIn !== false) serviceChargeApplyTo.push('DINE_IN', 'QR_GUEST');
    if (bp?.serviceChargeApplyTakeaway === true) serviceChargeApplyTo.push('TAKEAWAY', 'WEBSTORE');
    if (bp?.serviceChargeApplyDelivery === true) serviceChargeApplyTo.push('DELIVERY');
  }
  const active = new Set<string>([
    ...((ctx as { active_modules?: string[] }).active_modules || []),
    ...(ctx.modules || []).filter((m) => (m as { active?: boolean }).active).map((m) => m.id),
  ]);
  const dualTaxEnabled = active.has('P-01') || active.has('P-02') || active.has('P-03');
  const zatcaEnabled = active.has('P-09');
  const profile = ctx.enterpriseProfile;
  const taxCfg = ctx.taxConfig;
  const authority = String(taxCfg?.taxAuthority || '').toUpperCase();
  let taxConfigured = false;
  let taxBps = 0;
  if (profile?.taxMode !== 'NONE' && profile?.taxRegistered !== false && (dualTaxEnabled || zatcaEnabled)) {
    if (profile?.taxMode === 'VAT_FLAT') {
      taxBps = Math.round(Math.max(0, Math.min(30, Number(profile.flatTaxRatePct ?? 15))) * 100);
      taxConfigured = taxBps > 0;
    } else if (authority !== '' && authority !== 'NONE' && ((taxCfg?.cashTaxBps || 0) > 0 || (taxCfg?.digitalTaxBps || 0) > 0)) {
      taxConfigured = true;
      taxBps = Math.max(0, Math.round(Number(taxCfg?.cashTaxBps || 0)));
    }
  }
  if (!taxConfigured) taxBps = 0;
  return {
    tenantId: ctx.tenantId,
    branchName: ctx.branchName,
    version: String(ctx.snapshotVersion ?? ''),
    updatedAt: new Date().toISOString(),
    currency: ctx.currency,
    items: ctx.catalog.map((item) => ({
      id: item.id,
      name: item.name,
      urduName: item.urduName || '',
      category: item.category,
      pricePaisa: item.pricePaisa,
      station: item.station,
      soldOut86: Boolean(item.soldOut86),
    })),
    menuSections: (ctx.menuSections || []).map((sec) => ({ id: sec.id, name: sec.name })),
    tables: ctx.tables.map((t) => ({
      id: t.id,
      name: t.name,
      zone: t.zone,
      seats: t.seats,
      status: t.status,
    })),
    rules: {
      serviceChargeBps,
      serviceChargeApplyTo,
      taxBps,
      taxConfigured,
    },
  };
}

function snapshotHash(snapshot: Record<string, unknown>): string {
  const { updatedAt: _updatedAt, ...stable } = snapshot;
  const text = JSON.stringify(stable);
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  return `${text.length}:${hash}`;
}

/**
 * PUT the snapshot while online, throttled: a changed snapshot at most
 * once a minute, an unchanged one at most every 30 minutes. Failures
 * are silent (next ctx refresh retries) — never a toast, never blocking.
 */
export async function pushMenuSnapshotThrottled(ctx: SystemContextPayload): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  const baseUrl = edgeHubBaseUrlFromCtx(ctx);
  if (!baseUrl) return false;
  const snapshot = buildMenuSnapshot(ctx);
  const hash = snapshotHash(snapshot);
  const now = Date.now();
  try {
    const prev = JSON.parse(window.localStorage.getItem(SNAPSHOT_STATE_KEY) || 'null') as
      | { hash: string; at: number }
      | null;
    if (prev) {
      const ageMs = now - prev.at;
      if (prev.hash === hash && ageMs < 30 * 60_000) return false;
      if (prev.hash !== hash && ageMs < 60_000) return false;
    }
  } catch {
    // unreadable throttle state — send once, then rewrite it below
  }
  try {
    await edgeFetch(baseUrl, '/edge/menu-snapshot', {
      method: 'PUT',
      body: JSON.stringify(snapshot),
      timeoutMs: 8000,
    }, ctx);
    try {
      window.localStorage.setItem(SNAPSHOT_STATE_KEY, JSON.stringify({ hash, at: now }));
    } catch {
      // ignore storage quota errors
    }
    return true;
  } catch {
    return false;
  }
}
