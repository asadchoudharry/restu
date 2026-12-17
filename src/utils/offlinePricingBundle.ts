import type { MenuItem, PriceLevel } from '../types/rektrs.ts';
import { resolveLanApiUrl } from './offlineQueue.ts';

export type OfflinePricingChannel =
  | 'ALL'
  | 'DINE_IN'
  | 'TAKEAWAY'
  | 'DELIVERY'
  | 'ONLINE_DIRECT'
  | 'AGGREGATOR'
  | 'FOODPANDA'
  | 'VIP_LOUNGE';

export interface OfflinePricingRule {
  id: string;
  tenantId: string;
  scopeType: 'HQ' | 'FRANCHISE' | 'BRANCH';
  scopeId: string;
  channel: OfflinePricingChannel;
  targetType: 'ITEM' | 'VARIANT' | 'MODIFIER' | 'COMBO';
  targetId: string;
  overrideMode: 'INHERIT' | 'OVERRIDE' | 'PERCENT_ADJUST' | 'ABSOLUTE_ADJUST';
  overridePricePaisa?: number;
  adjustBps?: number;
  adjustPaisa?: number;
  effectiveFrom: string;
  effectiveTo?: string;
  priority: number;
  status: 'ACTIVE' | 'PENDING_APPROVAL' | 'REJECTED' | 'EXPIRED';
  updatedAt: string;
}

export interface OfflinePromotionRule {
  id: string;
  name: string;
  code?: string;
  scopeType: 'HQ' | 'FRANCHISE' | 'BRANCH';
  scopeId: string;
  channel: OfflinePricingChannel;
  level: 'ITEM' | 'ORDER';
  stackingMode: 'EXCLUSIVE' | 'STACKABLE';
  discountType: 'PERCENT_BPS' | 'FIXED_PAISA';
  discountValue: number;
  targetItemIds?: string[];
  minOrderSubtotalPaisa?: number;
  maxDiscountPaisa?: number;
  effectiveFrom: string;
  effectiveTo?: string;
  priority: number;
  active: boolean;
}

export interface OfflinePricingPolicy {
  tenantId: string;
  currencyCode: string;
  minorUnitScale: number;
  taxMode: 'TAX_EXCLUSIVE' | 'TAX_INCLUSIVE';
  defaultTaxRateBps: number;
  channelTaxRateBps: Partial<Record<OfflinePricingChannel, number>>;
  serviceChargeBps: number;
  serviceChargeChannels: OfflinePricingChannel[];
  serviceChargeTaxable: boolean;
  defaultDeliveryFeePaisa: number;
  freeDeliveryThresholdPaisa?: number;
  deliveryFeeTaxable: boolean;
  roundingRule: 'NONE' | 'NEAREST_100' | 'NEAREST_500' | 'NEAREST_1000' | 'UP_100' | 'DOWN_100';
}

export interface SignedOfflinePricingBundle {
  bundleVersion: number;
  tenantId: string;
  branchId: string;
  franchiseId?: string;
  generatedAt: string;
  expiresAt: string;
  currencyCode: string;
  fiscalTaxConfigured: boolean;
  fiscalTaxRateBps: number;
  policy: OfflinePricingPolicy;
  rules: OfflinePricingRule[];
  promotions: OfflinePromotionRule[];
  signatureSha256: string;
  checksumSha256: string;
}

export interface OfflineBundleStorageState {
  active: SignedOfflinePricingBundle | null;
  lastKnownGood: SignedOfflinePricingBundle | null;
  lastActivatedAt?: string;
  lastStatus: 'ACTIVATED' | 'FALLBACK_LKG' | 'REJECTED_CORRUPT' | 'REJECTED_EXPIRED' | 'UNINITIALIZED';
  lastError?: string;
}

export interface QueuedOfflinePriceSnapshot {
  orderId: string;
  invoiceNumber?: string;
  pricing: OfflineOrderCalculation;
  queuedAt: string;
}

export interface OfflineOrderCalculation {
  tenantId: string;
  branchId: string;
  franchiseId?: string;
  branchName: string;
  channel: OfflinePricingChannel;
  atIso: string;
  bundleVersion: number;
  currencyCode: string;
  taxMode: 'TAX_EXCLUSIVE' | 'TAX_INCLUSIVE';
  taxRateBps: number;
  serviceChargeBps: number;
  roundingRule: OfflinePricingPolicy['roundingRule'];
  lines: Array<{
    menuItemId: string;
    name: string;
    qty: number;
    unitPricePaisa: number;
    lineGrossPaisa: number;
    itemPromoDiscountPaisa: number;
    lineNetPaisa: number;
    appliedRuleIds: string[];
  }>;
  grossSubtotalPaisa: number;
  itemDiscountsPaisa: number;
  orderDiscountsPaisa: number;
  totalDiscountsPaisa: number;
  netSubtotalPaisa: number;
  serviceChargePaisa: number;
  deliveryFeePaisa: number;
  taxableBasePaisa: number;
  taxPaisa: number;
  preRoundingTotalPaisa: number;
  roundingAdjustmentPaisa: number;
  grandTotalPaisa: number;
}

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

const BUNDLE_STATE_KEY = 'zillbill_offline_pricing_bundle_state_v1';
const SNAPSHOT_QUEUE_KEY = 'zillbill_offline_price_snapshot_queue_v1';

function defaultStorage(): KeyValueStorage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // ignore SSR/Node
  }
  return null;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256PureHex(bytes: Uint8Array): string {
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((x) => x.toString(16).padStart(8, '0')).join('');
}

export async function computeSha256Hex(payload: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const digest = await subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Works cleanly on non-HTTPS LAN POS tablets (http://192.168.x.x) and Node 18
  return sha256PureHex(bytes);
}

export async function verifySignedOfflineBundle(
  bundle: SignedOfflinePricingBundle,
  opts?: { atIso?: string; expectedTenantId?: string; expectedBranchId?: string }
): Promise<{ valid: boolean; reason?: 'SIGNATURE_MISMATCH' | 'BUNDLE_EXPIRED' | 'SCOPE_MISMATCH' }> {
  if (!bundle || typeof bundle !== 'object' || !bundle.signatureSha256) {
    return { valid: false, reason: 'SIGNATURE_MISMATCH' };
  }
  if (opts?.expectedTenantId && bundle.tenantId !== opts.expectedTenantId) {
    return { valid: false, reason: 'SCOPE_MISMATCH' };
  }
  if (opts?.expectedBranchId && bundle.branchId !== opts.expectedBranchId) {
    return { valid: false, reason: 'SCOPE_MISMATCH' };
  }

  const { signatureSha256, checksumSha256, ...unsigned } = bundle;
  const expected = await computeSha256Hex(unsigned);
  if (expected !== signatureSha256 || (checksumSha256 && expected !== checksumSha256)) {
    return { valid: false, reason: 'SIGNATURE_MISMATCH' };
  }

  const nowMs = Date.parse(opts?.atIso || new Date().toISOString());
  const expiresMs = Date.parse(bundle.expiresAt);
  if (Number.isFinite(nowMs) && Number.isFinite(expiresMs) && nowMs > expiresMs) {
    return { valid: false, reason: 'BUNDLE_EXPIRED' };
  }
  return { valid: true };
}

export function readOfflineBundleState(storage?: KeyValueStorage | null): OfflineBundleStorageState {
  const store = storage ?? defaultStorage();
  if (!store) {
    return { active: null, lastKnownGood: null, lastStatus: 'UNINITIALIZED' };
  }
  try {
    const raw = store.getItem(BUNDLE_STATE_KEY);
    if (!raw) return { active: null, lastKnownGood: null, lastStatus: 'UNINITIALIZED' };
    return JSON.parse(raw) as OfflineBundleStorageState;
  } catch {
    return { active: null, lastKnownGood: null, lastStatus: 'UNINITIALIZED' };
  }
}

function writeOfflineBundleState(
  state: OfflineBundleStorageState,
  storage?: KeyValueStorage | null
): void {
  const store = storage ?? defaultStorage();
  if (!store) return;
  try {
    store.setItem(BUNDLE_STATE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Atomically activates a verified pricing bundle. If the incoming bundle is
 * corrupt, out-of-scope, or expired, refuses activation and preserves the
 * Last-Known-Good (LKG) bundle so POS checkout is never interrupted mid-shift.
 */
export async function activateOfflineBundleAtomically(
  incoming: SignedOfflinePricingBundle,
  opts?: {
    atIso?: string;
    expectedTenantId?: string;
    expectedBranchId?: string;
    storage?: KeyValueStorage | null;
  }
): Promise<{
  ok: boolean;
  status: 'ACTIVATED' | 'FALLBACK_LKG' | 'REJECTED_CORRUPT' | 'REJECTED_EXPIRED';
  reason?: string;
  activeBundle: SignedOfflinePricingBundle | null;
}> {
  const prev = readOfflineBundleState(opts?.storage);
  const check = await verifySignedOfflineBundle(incoming, opts);

  if (!check.valid) {
    const fallbackBundle = prev.active || prev.lastKnownGood;
    const status =
      check.reason === 'BUNDLE_EXPIRED'
        ? fallbackBundle
          ? 'FALLBACK_LKG'
          : 'REJECTED_EXPIRED'
        : fallbackBundle
          ? 'FALLBACK_LKG'
          : 'REJECTED_CORRUPT';
    const nextState: OfflineBundleStorageState = {
      active: fallbackBundle,
      lastKnownGood: prev.lastKnownGood || prev.active,
      lastActivatedAt: prev.lastActivatedAt,
      lastStatus: status,
      lastError: check.reason,
    };
    writeOfflineBundleState(nextState, opts?.storage);
    return {
      ok: false,
      status,
      reason: check.reason,
      activeBundle: fallbackBundle,
    };
  }

  const nowIso = opts?.atIso || new Date().toISOString();
  const nextState: OfflineBundleStorageState = {
    active: incoming,
    lastKnownGood: incoming,
    lastActivatedAt: nowIso,
    lastStatus: 'ACTIVATED',
    lastError: undefined,
  };
  writeOfflineBundleState(nextState, opts?.storage);
  return {
    ok: true,
    status: 'ACTIVATED',
    activeBundle: incoming,
  };
}

export async function fetchAndActivateOfflineBundle(params: {
  branchId: string;
  franchiseId?: string;
  expectedTenantId?: string;
  terminalId?: string;
  atIso?: string;
  storage?: KeyValueStorage | null;
  fetchImpl?: typeof fetch;
}): Promise<{
  ok: boolean;
  status: 'ACTIVATED' | 'FALLBACK_LKG' | 'REJECTED_CORRUPT' | 'REJECTED_EXPIRED';
  reason?: string;
  activeBundle: SignedOfflinePricingBundle | null;
}> {
  const fetcher = params.fetchImpl || fetch;
  const qs = params.franchiseId ? `?franchiseId=${encodeURIComponent(params.franchiseId)}` : '';
  const url = resolveLanApiUrl(
    `/api/v1/unified-pricing/offline-bundle/${encodeURIComponent(params.branchId)}${qs}`
  );
  const res = await fetcher(url, { method: 'GET' });
  if (!res.ok) {
    const prev = readOfflineBundleState(params.storage);
    const lkg = prev.active || prev.lastKnownGood;
    return {
      ok: false,
      status: lkg ? 'FALLBACK_LKG' : 'REJECTED_CORRUPT',
      reason: `HTTP_${res.status}`,
      activeBundle: lkg,
    };
  }

  const json = (await res.json()) as { ok?: boolean; bundle?: SignedOfflinePricingBundle };
  if (!json.bundle) {
    const prev = readOfflineBundleState(params.storage);
    const lkg = prev.active || prev.lastKnownGood;
    return {
      ok: false,
      status: lkg ? 'FALLBACK_LKG' : 'REJECTED_CORRUPT',
      reason: 'EMPTY_BUNDLE',
      activeBundle: lkg,
    };
  }

  const activation = await activateOfflineBundleAtomically(json.bundle, {
    atIso: params.atIso,
    expectedTenantId: params.expectedTenantId,
    expectedBranchId: params.branchId,
    storage: params.storage,
  });

  // Best-effort acknowledgement back to server
  try {
    const ackUrl = resolveLanApiUrl(
      `/api/v1/unified-pricing/offline-bundle/${encodeURIComponent(params.branchId)}/ack`
    );
    await fetcher(ackUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        terminalId: params.terminalId || 'POS-WEB-01',
        franchiseId: params.franchiseId,
        bundleVersion: json.bundle.bundleVersion,
        bundleChecksumSha256: json.bundle.checksumSha256 || json.bundle.signatureSha256,
        currency: json.bundle.currencyCode || json.bundle.policy.currencyCode,
        fiscalTaxRateBps: json.bundle.fiscalTaxRateBps ?? json.bundle.policy.defaultTaxRateBps ?? 0,
        effectiveFrom: json.bundle.generatedAt,
        expiresAt: json.bundle.expiresAt,
        status: activation.status,
        detailMessage: activation.reason,
        activatedAt: params.atIso || new Date().toISOString(),
      }),
    });
  } catch {
    // Non-blocking if terminal goes offline right after fetch
  }

  return activation;
}

// ---------------------------------------------------------------------------
// Deterministic Offline Price Resolution (Integer Paisa, Tax 0 Without Plugin)
// ---------------------------------------------------------------------------

function isWithinWindow(atMs: number, fromIso: string, toIso?: string): boolean {
  const fromMs = Date.parse(fromIso);
  if (!Number.isFinite(fromMs) || atMs < fromMs) return false;
  if (toIso) {
    const toMs = Date.parse(toIso);
    if (Number.isFinite(toMs) && atMs > toMs) return false;
  }
  return true;
}

function applyOfflineRuleTransform(inputPricePaisa: number, rule: OfflinePricingRule): number {
  switch (rule.overrideMode) {
    case 'INHERIT':
      return inputPricePaisa;
    case 'OVERRIDE':
      return Math.max(0, Math.round(rule.overridePricePaisa ?? inputPricePaisa));
    case 'PERCENT_ADJUST':
      return Math.max(0, Math.round((inputPricePaisa * (10000 + Math.round(rule.adjustBps ?? 0))) / 10000));
    case 'ABSOLUTE_ADJUST':
      return Math.max(0, inputPricePaisa + Math.round(rule.adjustPaisa ?? 0));
    default:
      return inputPricePaisa;
  }
}

function pickWinningOfflineRule(
  rules: OfflinePricingRule[],
  scopeType: 'HQ' | 'FRANCHISE' | 'BRANCH',
  scopeId: string,
  targetType: OfflinePricingRule['targetType'],
  targetId: string,
  channel: OfflinePricingChannel,
  atMs: number
): OfflinePricingRule | undefined {
  const matches = rules.filter(
    (r) =>
      r.status === 'ACTIVE' &&
      r.scopeType === scopeType &&
      r.scopeId === scopeId &&
      r.targetType === targetType &&
      r.targetId === targetId &&
      (r.channel === 'ALL' || r.channel === channel) &&
      isWithinWindow(atMs, r.effectiveFrom, r.effectiveTo)
  );
  if (matches.length === 0) return undefined;
  matches.sort((a, b) => {
    const aExact = a.channel === channel && a.channel !== 'ALL' ? 1 : 0;
    const bExact = b.channel === channel && b.channel !== 'ALL' ? 1 : 0;
    if (aExact !== bExact) return bExact - aExact;
    if (a.priority !== b.priority) return b.priority - a.priority;
    const fromDiff = Date.parse(b.effectiveFrom) - Date.parse(a.effectiveFrom);
    if (fromDiff !== 0) return fromDiff;
    return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
  });
  return matches[0];
}

function roundOfflineCurrency(
  amountPaisa: number,
  rule: OfflinePricingPolicy['roundingRule']
): { roundedPaisa: number; adjustmentPaisa: number } {
  const base = Math.round(amountPaisa);
  let rounded = base;
  if (rule === 'NEAREST_100') rounded = Math.round(base / 100) * 100;
  else if (rule === 'NEAREST_500') rounded = Math.round(base / 500) * 500;
  else if (rule === 'NEAREST_1000') rounded = Math.round(base / 1000) * 1000;
  else if (rule === 'UP_100') rounded = Math.ceil(base / 100) * 100;
  else if (rule === 'DOWN_100') rounded = Math.floor(base / 100) * 100;
  return { roundedPaisa: rounded, adjustmentPaisa: rounded - base };
}

export function resolveOfflineOrderFromBundle(
  bundle: SignedOfflinePricingBundle,
  params: {
    lines: Array<{
      item: MenuItem;
      qty: number;
      modifiers?: Array<{ optionId?: string; label: string; pricePaisa?: number }>;
    }>;
    branchName: string;
    channel: OfflinePricingChannel;
    priceLevel?: PriceLevel;
    happyHourActive?: boolean;
    promoCodes?: string[];
    atIso?: string;
  }
): OfflineOrderCalculation {
  const atIso = params.atIso || new Date().toISOString();
  const atMs = Date.parse(atIso);
  const policy = bundle.policy;
  const normalizedCodes = new Set((params.promoCodes || []).map((c) => c.trim().toUpperCase()));

  const calcLines: OfflineOrderCalculation['lines'] = [];
  let grossSubtotalPaisa = 0;
  let itemDiscountsPaisa = 0;

  for (const line of params.lines) {
    const qty = Math.max(1, Math.round(line.qty));
    let base = Math.max(0, Math.round(line.item.pricePaisa));
    if (params.priceLevel && line.item.priceLevels?.[params.priceLevel] !== undefined) {
      base = Math.max(0, Math.round(line.item.priceLevels[params.priceLevel]!));
    } else if (params.happyHourActive && line.item.happyHourPricePaisa !== undefined) {
      base = Math.max(0, Math.round(line.item.happyHourPricePaisa));
    } else if (line.item.branchPrices?.[params.branchName] !== undefined) {
      base = Math.max(0, Math.round(line.item.branchPrices[params.branchName]!));
    }

    const appliedRuleIds: string[] = [];
    const targetType = line.item.isCombo ? 'COMBO' : 'ITEM';
    for (const [scopeType, scopeId] of [
      ['HQ', 'HQ'],
      ...(bundle.franchiseId ? [['FRANCHISE', bundle.franchiseId]] : []),
      ['BRANCH', bundle.branchId],
    ] as Array<['HQ' | 'FRANCHISE' | 'BRANCH', string]>) {
      const r = pickWinningOfflineRule(bundle.rules, scopeType, scopeId, targetType, line.item.id, params.channel, atMs);
      if (r) {
        base = applyOfflineRuleTransform(base, r);
        appliedRuleIds.push(r.id);
      }
    }

    // Verified modifiers from catalog + optional modifier rules
    const catOpts = (line.item.modifierGroups || []).flatMap((g) => g.options || []);
    let modSum = 0;
    for (const m of line.modifiers || []) {
      const opt = catOpts.find(
        (o) =>
          (m.optionId && o.id === m.optionId) ||
          o.label.trim().toLowerCase() === (m.label || '').trim().toLowerCase()
      );
      let modPrice = opt ? Math.max(0, Math.round(opt.pricePaisa)) : 0;
      const modId = opt?.id || m.optionId || m.label;
      for (const [scopeType, scopeId] of [
        ['HQ', 'HQ'],
        ...(bundle.franchiseId ? [['FRANCHISE', bundle.franchiseId]] : []),
        ['BRANCH', bundle.branchId],
      ] as Array<['HQ' | 'FRANCHISE' | 'BRANCH', string]>) {
        const mr = pickWinningOfflineRule(bundle.rules, scopeType, scopeId, 'MODIFIER', modId, params.channel, atMs);
        if (mr) {
          modPrice = applyOfflineRuleTransform(modPrice, mr);
          appliedRuleIds.push(mr.id);
        }
      }
      modSum += modPrice;
    }

    const unitPricePaisa = base + modSum;
    const lineGrossPaisa = unitPricePaisa * qty;
    grossSubtotalPaisa += lineGrossPaisa;
    calcLines.push({
      menuItemId: line.item.id,
      name: line.item.name,
      qty,
      unitPricePaisa,
      lineGrossPaisa,
      itemPromoDiscountPaisa: 0,
      lineNetPaisa: lineGrossPaisa,
      appliedRuleIds,
    });
  }

  // Order-level promos
  const eligibleOrderPromos = bundle.promotions
    .filter(
      (p) =>
        p.active &&
        p.level === 'ORDER' &&
        (p.channel === 'ALL' || p.channel === params.channel) &&
        isWithinWindow(atMs, p.effectiveFrom, p.effectiveTo) &&
        (!p.code || normalizedCodes.has(p.code.toUpperCase()))
    )
    .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));

  let remaining = grossSubtotalPaisa - itemDiscountsPaisa;
  let orderDiscountsPaisa = 0;
  for (const promo of eligibleOrderPromos) {
    if (promo.minOrderSubtotalPaisa && remaining < promo.minOrderSubtotalPaisa) continue;
    if (orderDiscountsPaisa > 0 && promo.stackingMode === 'EXCLUSIVE') continue;
    let disc =
      promo.discountType === 'PERCENT_BPS'
        ? Math.round((remaining * promo.discountValue) / 10000)
        : Math.round(promo.discountValue);
    if (promo.maxDiscountPaisa !== undefined) disc = Math.min(disc, promo.maxDiscountPaisa);
    disc = Math.max(0, Math.min(remaining, disc));
    if (disc > 0) {
      orderDiscountsPaisa += disc;
      remaining -= disc;
      if (promo.stackingMode === 'EXCLUSIVE') break;
    }
  }

  const totalDiscountsPaisa = itemDiscountsPaisa + orderDiscountsPaisa;
  const netSubtotalPaisa = grossSubtotalPaisa - totalDiscountsPaisa;
  const serviceChargeApplicable =
    policy.serviceChargeBps > 0 && policy.serviceChargeChannels.includes(params.channel);
  const serviceChargePaisa = serviceChargeApplicable
    ? Math.round((netSubtotalPaisa * policy.serviceChargeBps) / 10000)
    : 0;

  let deliveryFeePaisa = 0;
  if (params.channel === 'DELIVERY') {
    deliveryFeePaisa =
      policy.freeDeliveryThresholdPaisa !== undefined &&
      netSubtotalPaisa >= policy.freeDeliveryThresholdPaisa
        ? 0
        : Math.max(0, Math.round(policy.defaultDeliveryFeePaisa || 0));
  }

  // Owner rule: no fiscal plugin configured => taxRateBps = 0 => taxPaisa = 0
  const taxRateBps = bundle.fiscalTaxConfigured
    ? (policy.channelTaxRateBps?.[params.channel] ?? policy.defaultTaxRateBps ?? 0)
    : 0;

  const taxableBasePaisa =
    netSubtotalPaisa +
    (policy.serviceChargeTaxable ? serviceChargePaisa : 0) +
    (policy.deliveryFeeTaxable ? deliveryFeePaisa : 0);

  let taxPaisa = 0;
  let preRoundingTotalPaisa = 0;
  if (policy.taxMode === 'TAX_INCLUSIVE') {
    taxPaisa = taxRateBps > 0 ? Math.round((taxableBasePaisa * taxRateBps) / (10000 + taxRateBps)) : 0;
    preRoundingTotalPaisa = netSubtotalPaisa + serviceChargePaisa + deliveryFeePaisa;
  } else {
    taxPaisa = taxRateBps > 0 ? Math.round((taxableBasePaisa * taxRateBps) / 10000) : 0;
    preRoundingTotalPaisa = netSubtotalPaisa + serviceChargePaisa + deliveryFeePaisa + taxPaisa;
  }

  const { roundedPaisa: grandTotalPaisa, adjustmentPaisa: roundingAdjustmentPaisa } =
    roundOfflineCurrency(preRoundingTotalPaisa, policy.roundingRule);

  return {
    tenantId: bundle.tenantId,
    branchId: bundle.branchId,
    franchiseId: bundle.franchiseId,
    branchName: params.branchName,
    channel: params.channel,
    atIso,
    bundleVersion: bundle.bundleVersion,
    currencyCode: bundle.currencyCode || policy.currencyCode,
    taxMode: policy.taxMode,
    taxRateBps,
    serviceChargeBps: serviceChargeApplicable ? policy.serviceChargeBps : 0,
    roundingRule: policy.roundingRule,
    lines: calcLines,
    grossSubtotalPaisa,
    itemDiscountsPaisa,
    orderDiscountsPaisa,
    totalDiscountsPaisa,
    netSubtotalPaisa,
    serviceChargePaisa,
    deliveryFeePaisa,
    taxableBasePaisa,
    taxPaisa,
    preRoundingTotalPaisa,
    roundingAdjustmentPaisa,
    grandTotalPaisa,
  };
}

// ---------------------------------------------------------------------------
// Offline Snapshot Queue & Reconnect Reconciliation
// ---------------------------------------------------------------------------

export function getQueuedOfflinePriceSnapshots(
  storage?: KeyValueStorage | null
): QueuedOfflinePriceSnapshot[] {
  const store = storage ?? defaultStorage();
  if (!store) return [];
  try {
    const raw = store.getItem(SNAPSHOT_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QueuedOfflinePriceSnapshot[]) : [];
  } catch {
    return [];
  }
}

export function enqueueOfflinePriceSnapshot(
  entry: Omit<QueuedOfflinePriceSnapshot, 'queuedAt'>,
  storage?: KeyValueStorage | null
): QueuedOfflinePriceSnapshot[] {
  const store = storage ?? defaultStorage();
  const queue = getQueuedOfflinePriceSnapshots(store);
  if (!queue.some((q) => q.orderId === entry.orderId)) {
    queue.push({ ...entry, queuedAt: new Date().toISOString() });
    store?.setItem(SNAPSHOT_QUEUE_KEY, JSON.stringify(queue));
  }
  return queue;
}

export async function reconcileOfflinePriceSnapshots(opts?: {
  storage?: KeyValueStorage | null;
  fetchImpl?: typeof fetch;
}): Promise<{ reconciled: number; remaining: number; failedOrderIds: string[] }> {
  const store = opts?.storage ?? defaultStorage();
  const fetcher = opts?.fetchImpl || fetch;
  const queue = getQueuedOfflinePriceSnapshots(store);
  if (queue.length === 0) return { reconciled: 0, remaining: 0, failedOrderIds: [] };

  const remaining: QueuedOfflinePriceSnapshot[] = [];
  const failedOrderIds: string[] = [];
  let reconciled = 0;

  for (const item of queue) {
    try {
      const url = resolveLanApiUrl('/api/v1/unified-pricing/snapshots');
      const res = await fetcher(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: item.orderId,
          invoiceNumber: item.invoiceNumber,
          pricing: item.pricing,
        }),
      });
      if (res.ok) {
        reconciled += 1;
      } else {
        remaining.push(item);
        failedOrderIds.push(item.orderId);
      }
    } catch {
      remaining.push(item);
      failedOrderIds.push(item.orderId);
    }
  }

  store?.setItem(SNAPSHOT_QUEUE_KEY, JSON.stringify(remaining));
  return { reconciled, remaining: remaining.length, failedOrderIds };
}
