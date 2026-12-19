import type {
  CoaAccountEntry,
  Customer,
  KhataCollectionEvent,
  KhataStatementPayload,
  KhataStatementRow,
  Order,
  PreCloseBlocker,
  Rider,
  UserRole,
} from '../../src/types/rektrs.ts';

// =============================================================================
// CORE-06: Additive v3.1 Chart of Accounts Seed (Idempotent)
// =============================================================================
export const V31_COA_SEED: CoaAccountEntry[] = [
  { accountCode: '1001', accountName: 'Cash in Till Drawer', accountClass: 'ASSET', moduleScope: 'CORE-01' },
  { accountCode: '1005', accountName: 'Shift Sealed Safe Deposit', accountClass: 'ASSET', moduleScope: 'CORE-01' },
  { accountCode: '1020', accountName: 'Digital & Bank Clearing', accountClass: 'ASSET', moduleScope: 'CORE-03' },
  { accountCode: '1101', accountName: 'Accounts Receivable (Udhaar / Khata)', accountClass: 'ASSET', moduleScope: 'CORE-05' },
  { accountCode: '1205', accountName: 'Aggregator Receivable Clearing', accountClass: 'ASSET', moduleScope: 'M-10' },
  { accountCode: '1301', accountName: 'Raw Kitchen Inventory', accountClass: 'ASSET', moduleScope: 'M-04' },
  { accountCode: '1402', accountName: 'Advance Tax / WHT Receivable', accountClass: 'ASSET', moduleScope: 'M-07' },
  { accountCode: '1405', accountName: 'Staff Peshgi Advances Receivable', accountClass: 'ASSET', moduleScope: 'M-12' },
  { accountCode: '2101', accountName: 'Franchise Royalty Payable', accountClass: 'LIABILITY', moduleScope: 'E-03' },
  { accountCode: '2201', accountName: 'Standard / ZATCA Output Tax Payable', accountClass: 'LIABILITY', moduleScope: 'P-09' },
  { accountCode: '2205', accountName: 'Customer Catering Deposits', accountClass: 'LIABILITY', moduleScope: 'E-05' },
  { accountCode: '2210-CASH', accountName: 'Output Tax Payable (16% Cash)', accountClass: 'LIABILITY', moduleScope: 'CORE-03' },
  { accountCode: '2210-DIGITAL', accountName: 'Output Tax Payable (8% Digital)', accountClass: 'LIABILITY', moduleScope: 'CORE-03' },
  { accountCode: '2305', accountName: 'Gift Card Liability', accountClass: 'LIABILITY', moduleScope: 'CORE-03' },
  { accountCode: '3000', accountName: 'Owner Capital & Retained Earnings', accountClass: 'EQUITY', moduleScope: 'CORE-06' },
  { accountCode: '4001', accountName: 'Food & Beverage Revenue', accountClass: 'REVENUE', moduleScope: 'CORE-02' },
  { accountCode: '4901', accountName: 'Cash Overage Income', accountClass: 'REVENUE', moduleScope: 'CORE-01' },
  { accountCode: '5001', accountName: 'Cost of Goods Sold (COGS)', accountClass: 'EXPENSE', moduleScope: 'M-04' },
  { accountCode: '5101', accountName: 'Kitchen Wastage & Spoilage Expense', accountClass: 'EXPENSE', moduleScope: 'M-04' },
  { accountCode: '5102', accountName: 'Staff Meals Expense', accountClass: 'EXPENSE', moduleScope: 'M-04' },
  { accountCode: '5201', accountName: 'Aggregator Commission Expense', accountClass: 'EXPENSE', moduleScope: 'M-10' },
  { accountCode: '5205', accountName: 'Aggregator Promo Discount Expense', accountClass: 'EXPENSE', moduleScope: 'M-10' },
  { accountCode: '5401', accountName: 'Cash Till Shortage Expense', accountClass: 'EXPENSE', moduleScope: 'CORE-01' },
];

// =============================================================================
// CORE-01: Extensible Close-Z PreCloseCheck Interface & M-06 Rider Blocker
// =============================================================================
export interface CloseZPreCheckContext {
  m06Active: boolean;
  riders: Rider[];
  orders: Order[];
  shiftId: string;
}

export type PreCloseCheckFn = (ctx: CloseZPreCheckContext) => PreCloseBlocker[];

/**
 * Blocks Blind Close-Z with UNSETTLED_RIDER_FLOAT when M-06 is active and an
 * in-house rider holds unsettled opening float or COD cash.
 * Third-party aggregator orders (Foodpanda/Yango/Krave Mart) NEVER block Close-Z.
 */
export const m06RiderFloatPreCloseCheck: PreCloseCheckFn = ({ m06Active, riders }) => {
  if (!m06Active) return [];
  const blockers: PreCloseBlocker[] = [];
  for (const r of riders) {
    const exposurePaisa = Math.max(0, r.openingFloatPaisa) + Math.max(0, r.codCollectedPaisa);
    if (r.status !== 'SETTLED' && (exposurePaisa > 0 || r.assignedOrderIds.length > 0)) {
      blockers.push({
        code: 'UNSETTLED_RIDER_FLOAT',
        moduleId: 'M-06',
        entityId: r.id,
        entityName: r.name,
        amountPaisa: exposurePaisa,
        actionTarget: 'DELIVERY',
        message: `${r.name} holds Rs ${Math.round(exposurePaisa / 100).toLocaleString()} unsettled float/COD (${r.assignedOrderIds.length} active in-house deliveries).`,
      });
    }
  }
  return blockers;
};

/**
 * Open-order gate (Shift Phase 1): held/fired (unpaid) orders block
 * Close-Z. A manager/owner may override with a recorded reason at the
 * route level; the gate itself never silently passes.
 */
export const openOrdersPreCloseCheck: PreCloseCheckFn = ({ orders }) => {
  const open = orders.filter((o) => o.status === 'HELD' || o.status === 'FIRED');
  if (open.length === 0) return [];
  return [{
    code: 'OPEN_ORDERS_EXIST',
    moduleId: 'CORE-01',
    entityId: 'open-orders',
    entityName: `${open.length} open order(s): ${open.slice(0, 6).map((o) => o.orderNumber).join(', ')}${open.length > 6 ? '…' : ''}`,
    amountPaisa: open.reduce((s, o) => s + (o.totalPaisa || 0), 0),
    actionTarget: 'HELD',
    message: `${open.length} open/held order(s) are still unpaid. Settle or clear them before sealing Close-Z, or a manager may override with a reason.`,
  }];
};

export function runCloseZPreChecks(
  ctx: CloseZPreCheckContext,
  checks: PreCloseCheckFn[] = [m06RiderFloatPreCloseCheck, openOrdersPreCloseCheck]
): PreCloseBlocker[] {
  const all: PreCloseBlocker[] = [];
  for (const fn of checks) {
    all.push(...fn(ctx));
  }
  return all;
}

// =============================================================================
// CORE-01: Structured Cash Events Reason Codes & Permission Rules
// =============================================================================
export const STRUCTURED_CASH_REASONS: Record<
  'PAY_IN' | 'PAY_OUT' | 'NO_SALE' | 'MANDI_BUY',
  Array<{ code: string; label: string }>
> = {
  PAY_IN: [
    { code: 'FLOAT_TOPUP', label: 'Opening Float Top-Up' },
    { code: 'CHANGE_REPLENISHMENT', label: 'Small Notes / Coin Replenishment' },
    { code: 'OWNER_DEPOSIT', label: 'Owner Safe Deposit' },
    { code: 'RIDER_FLOAT_RETURN', label: 'In-House Rider Float Return' },
  ],
  PAY_OUT: [
    { code: 'GENERAL_EXPENSE', label: 'General Expense' },
    { code: 'RIDER_FLOAT_ISSUE', label: 'Rider Float Issue' },
    { code: 'MANDI_QUICK_BUY', label: 'Mandi Quick Purchase (M-04)' },
    { code: 'ICE_AND_GAS', label: 'Ice Blocks / Cylinder / Diesel' },
    { code: 'UTILITY_PETTY', label: 'Petty Utility / Repairs' },
    { code: 'CLEANING_SUPPLIES', label: 'Cleaning & Packaging Supplies' },
    { code: 'SAFE_DROP', label: 'Mid-Shift Safe Drop' },
  ],
  NO_SALE: [
    { code: 'MAKE_CHANGE', label: 'Make Change for Guest' },
    { code: 'PRINTER_PAPER_CHECK', label: 'Check Drawer / Receipt Roll' },
    { code: 'MANAGER_SPOT_AUDIT', label: 'Manager Cash Spot Audit' },
    { code: 'CUSTOMER_DISPUTE_VERIFY', label: 'Verify Currency Note / Dispute' },
  ],
  MANDI_BUY: [{ code: 'MANDI_QUICK_BUY', label: 'Mandi Quick Purchase (M-04)' }],
};

export function validateCashEventInput(params: {
  type: 'PAY_IN' | 'PAY_OUT' | 'NO_SALE' | 'SAFE_DROP';
  amountPaisa: number;
  reasonCode?: string;
  reason?: string;
  actorRole?: UserRole;
  managerPinVerified: boolean;
}): { ok: true; reasonCode: string; reasonLabel: string } | { ok: false; status: number; error: string; message: string } {
  const { type, amountPaisa, reasonCode, reason, actorRole, managerPinVerified } = params;
  const options = type === 'SAFE_DROP' ? [{ code: 'SAFE_DROP', label: 'Mid-Shift Safe Drop' }] : STRUCTURED_CASH_REASONS[type];
  if (!options) {
    return { ok: false, status: 400, error: 'INVALID_CASH_EVENT', message: 'Unsupported cash event type.' };
  }

  // Free-text reason (no structured code selected) is a general cash
  // movement, never a rider float: the fallback code is fixed per type,
  // NOT options[0] — when Rider Float Issue was added at the top of the
  // PAY_OUT list, every general pay-out (e.g. "Delivery Charges") was
  // misread as rider float and demanded a rider (owner screenshot
  // 2026-12-18). Rider float requires the explicit structured code.
  const freeTextFallbackCode =
    type === 'PAY_OUT' ? 'GENERAL_EXPENSE' : type === 'PAY_IN' ? 'FLOAT_TOPUP' : type === 'SAFE_DROP' ? 'SAFE_DROP' : 'MAKE_CHANGE';
  const matched =
    options.find((o) => o.code === reasonCode) || (type === 'SAFE_DROP' ? options[0] : null) ||
    (reason?.trim()
      ? options.find((o) => o.code === freeTextFallbackCode) || { code: freeTextFallbackCode, label: reason.trim() }
      : null);

  if (!matched) {
    return {
      ok: false,
      status: 400,
      error: 'REASON_CODE_REQUIRED',
      message: 'Select a structured reason code for this cash drawer operation.',
    };
  }

  if (type !== 'NO_SALE' && (!Number.isFinite(amountPaisa) || amountPaisa <= 0)) {
    return { ok: false, status: 400, error: 'INVALID_AMOUNT', message: 'Enter a positive PKR amount.' };
  }

  const isPrivileged = actorRole === 'OWNER' || actorRole === 'MANAGER' || actorRole === 'PLATFORM_ADMIN';
  const requiresPin = !isPrivileged && (((type === 'PAY_OUT' || type === 'SAFE_DROP') && amountPaisa >= 200000) || type === 'NO_SALE');

  if (requiresPin && !managerPinVerified) {
    return {
      ok: false,
      status: 403,
      error: 'MANAGER_PIN_REQUIRED',
      message:
        type === 'NO_SALE'
          ? 'No-Sale drawer kicks by Cashiers require Manager PIN override.'
          : 'Pay-Outs of Rs 2,000 or more require Manager PIN override.',
    };
  }

  const label = reason?.trim() && reason.trim() !== matched.label ? `${matched.label} — ${reason.trim()}` : matched.label;
  return { ok: true, reasonCode: matched.code, reasonLabel: label };
}

// =============================================================================
// CORE-03: Live Owner-Session Void Proof & Structured Void Reason Codes
// =============================================================================
export const VOID_REASON_CODES = [
  { code: 'CUSTOMER_CHANGED_MIND', label: 'Customer Changed Mind' },
  { code: 'DUPLICATE_ORDER', label: 'Duplicate Ticket Punched' },
  { code: 'KITCHEN_OUT_OF_STOCK', label: 'Kitchen Out of Stock (86)' },
  { code: 'WAIT_TIME_TOO_LONG', label: 'Prep Wait Time Exceeded' },
  { code: 'WRONG_ITEM_PUNCHED', label: 'Wrong Item / Modifier Punched' },
] as const;

export function verifyVoidAuthorization(params: {
  actorRole?: UserRole;
  actorName?: string;
  ownerSessionConfirmed?: boolean;
  managerPinSigner?: { name: string; role: UserRole } | null;
  reasonCode?: string;
  reason?: string;
}):
  | {
      ok: true;
      authMode: 'OWNER_SESSION_OIDC' | 'MANAGER_PIN_OVERRIDE';
      authorizedByName: string;
      authorizedByRole: UserRole;
      reasonCode: string;
      reasonLabel: string;
    }
  | { ok: false; status: number; error: string; message: string } {
  const { actorRole, actorName, ownerSessionConfirmed, managerPinSigner, reasonCode, reason } = params;

  const matchedReason =
    VOID_REASON_CODES.find((r) => r.code === reasonCode) ||
    (reason?.trim() ? { code: 'CUSTOMER_CHANGED_MIND', label: reason.trim() } : null);

  if (!matchedReason) {
    return {
      ok: false,
      status: 400,
      error: 'VOID_REASON_REQUIRED',
      message: 'Select a mandatory structured void reason before confirming.',
    };
  }

  const isPrivilegedSession =
    actorRole === 'OWNER' || actorRole === 'MANAGER' || actorRole === 'PLATFORM_ADMIN';

  if (ownerSessionConfirmed && isPrivilegedSession) {
    return {
      ok: true,
      authMode: 'OWNER_SESSION_OIDC',
      authorizedByName: actorName || 'Branch Owner',
      authorizedByRole: actorRole!,
      reasonCode: matchedReason.code,
      reasonLabel: reason?.trim() || matchedReason.label,
    };
  }

  if (managerPinSigner) {
    return {
      ok: true,
      authMode: 'MANAGER_PIN_OVERRIDE',
      authorizedByName: managerPinSigner.name,
      authorizedByRole: managerPinSigner.role,
      reasonCode: matchedReason.code,
      reasonLabel: reason?.trim() || matchedReason.label,
    };
  }

  return {
    ok: false,
    status: 401,
    error: 'VOID_AUTH_REQUIRED',
    message: 'Void requires active Owner/Manager session confirmation or a valid Manager PIN override.',
  };
}

// =============================================================================
// CORE-04: Cached Open Food Facts Barcode Lookup (30-Day TTL, 2s Timeout)
// =============================================================================
export interface CatalogBarcodeResult {
  ean: string;
  found: boolean;
  productName: string;
  brand: string;
  thumbnailUrl?: string;
  allergens: string[];
  fromCache: boolean;
  fetchedAt: string;
}

const BARCODE_CACHE_30D_MS = 30 * 24 * 60 * 60 * 1000;
const barcodeCache30d = new Map<string, { value: CatalogBarcodeResult; expiresAt: number }>();

const STANDARD_ALLERGENS: Array<{ label: 'Gluten' | 'Dairy' | 'Nuts' | 'Soy' | 'Eggs'; keywords: string[] }> = [
  { label: 'Gluten', keywords: ['gluten', 'wheat', 'barley', 'rye'] },
  { label: 'Dairy', keywords: ['milk', 'dairy', 'cheese', 'whey', 'butter', 'cream'] },
  { label: 'Nuts', keywords: ['nut', 'peanut', 'almond', 'hazelnut', 'cashew', 'pistachio', 'walnut'] },
  { label: 'Soy', keywords: ['soy', 'soya', 'lecithin'] },
  { label: 'Eggs', keywords: ['egg'] },
];

export function normalizeStandardAllergens(tags: unknown, ingredientsText = ''): string[] {
  const tagText = Array.isArray(tags) ? tags.map((x) => String(x).toLowerCase()).join(' ') : '';
  const combined = `${tagText} ${ingredientsText.toLowerCase()}`;
  const out: string[] = [];
  for (const spec of STANDARD_ALLERGENS) {
    if (spec.keywords.some((kw) => combined.includes(kw))) {
      out.push(spec.label);
    }
  }
  return out;
}

const KNOWN_SEEDED_BARCODES: Record<string, Omit<CatalogBarcodeResult, 'ean' | 'fromCache' | 'fetchedAt'>> = {
  '5449000000996': {
    found: true,
    productName: 'Coca-Cola Original Taste 330ml',
    brand: 'Coca-Cola',
    allergens: [],
  },
  '3017620422003': {
    found: true,
    productName: 'Nutella Hazelnut Spread',
    brand: 'Ferrero',
    allergens: ['Dairy', 'Nuts', 'Soy'],
  },
  '8961008212345': {
    found: true,
    productName: 'National Tomato Ketchup 800g',
    brand: 'National Foods',
    allergens: [],
  },
};

export async function lookupCatalogBarcodeCached(rawEan: string): Promise<CatalogBarcodeResult | null> {
  const ean = rawEan.replace(/[^0-9]/g, '').slice(0, 18);
  if (ean.length < 4) return null;

  const now = Date.now();
  const hit = barcodeCache30d.get(ean);
  if (hit && hit.expiresAt > now) {
    return { ...hit.value, fromCache: true };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    const url = `https://world.openfoodfacts.org/api/v2/product/${ean}.json?fields=product_name,brands,allergens_tags,ingredients_text,image_front_small_url`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'RektrsPOS/3.1 (catalog-barcode-lookup)' },
    });
    if (res.ok) {
      const json = (await res.json()) as {
        status?: number;
        product?: {
          product_name?: string;
          brands?: string;
          allergens_tags?: string[];
          ingredients_text?: string;
          image_front_small_url?: string;
        };
      };
      const rawProductName = json.product?.product_name?.trim();
      if (json.status === 1 && json.product && rawProductName) {
        const p = json.product;
        const thumb =
          typeof p.image_front_small_url === 'string' &&
          p.image_front_small_url.startsWith('https://images.openfoodfacts.org/')
            ? p.image_front_small_url
            : undefined;
        const value: CatalogBarcodeResult = {
          ean,
          found: true,
          productName: rawProductName,
          brand: (p.brands || '').split(',')[0]?.trim() || 'Packaged Item',
          thumbnailUrl: thumb,
          allergens: normalizeStandardAllergens(p.allergens_tags, p.ingredients_text || ''),
          fromCache: false,
          fetchedAt: new Date(now).toISOString(),
        };
        barcodeCache30d.set(ean, { value, expiresAt: now + BARCODE_CACHE_30D_MS });
        return value;
      }
    }
  } catch {
    // Strict 2s timeout or offline — fall through gracefully without blocking manual entry
  } finally {
    clearTimeout(timer);
  }

  const seeded = KNOWN_SEEDED_BARCODES[ean];
  if (seeded) {
    const value: CatalogBarcodeResult = {
      ean,
      ...seeded,
      fromCache: false,
      fetchedAt: new Date(now).toISOString(),
    };
    barcodeCache30d.set(ean, { value, expiresAt: now + BARCODE_CACHE_30D_MS });
    return value;
  }

  return null;
}

// =============================================================================
// CORE-05: Chronological Customer Khata Statement Generator
// =============================================================================
export function buildCustomerKhataStatement(params: {
  customer: Customer;
  orders: Order[];
  khataEvents: KhataCollectionEvent[];
}): KhataStatementPayload {
  const { customer, orders, khataEvents } = params;
  const rawEntries: Array<{
    id: string;
    timestamp: string;
    reference: string;
    description: string;
    debitPaisa: number;
    creditPaisa: number;
  }> = [];

  for (const ord of orders) {
    if (ord.customerId !== customer.id || ord.status === 'VOIDED') continue;
    const udhaarSum = ord.tenders
      .filter((t) => t.method === 'UDHAAR' && t.amountPaisa > 0)
      .reduce((s, t) => s + Math.round(t.amountPaisa), 0);
    if (udhaarSum > 0) {
      rawEntries.push({
        id: `ord-${ord.id}`,
        timestamp: ord.paidAt || ord.createdAt,
        reference: ord.orderNumber,
        description: `POS Invoice ${ord.orderNumber} (${ord.items.length} items · ${ord.channel})`,
        debitPaisa: udhaarSum,
        creditPaisa: 0,
      });
    }
    if (ord.status === 'REFUNDED' && udhaarSum > 0) {
      rawEntries.push({
        id: `rfd-${ord.id}`,
        timestamp: ord.refundedAt || ord.createdAt,
        reference: `RFD-${ord.orderNumber}`,
        description: `Refund Reversal (${ord.refundReason || 'Order Refunded'})`,
        debitPaisa: 0,
        creditPaisa: udhaarSum,
      });
    }
  }

  for (const ev of khataEvents) {
    if (ev.customerId !== customer.id) continue;
    if (ev.eventKind === 'DUE_COLLECTION' && ev.amountPaisa > 0) {
      rawEntries.push({
        id: ev.id,
        timestamp: ev.createdAt,
        reference: ev.referenceNo || ev.id.slice(-8).toUpperCase(),
        description: `Due Collection via ${ev.method || 'CASH'}${ev.authorizedBy ? ` (${ev.authorizedBy})` : ''}`,
        debitPaisa: 0,
        creditPaisa: ev.amountPaisa,
      });
    }
  }

  rawEntries.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  // Reconcile opening balance if seeded currentDuePaisa predates in-memory order history
  const netLoggedDelta = rawEntries.reduce((s, r) => s + r.debitPaisa - r.creditPaisa, 0);
  const openingBal = customer.currentDuePaisa - netLoggedDelta;
  let running = 0;
  const rows: KhataStatementRow[] = [];

  if (openingBal > 0) {
    running = openingBal;
    rows.push({
      id: `opening-${customer.id}`,
      timestamp: new Date(Date.now() - 86400000 * 3).toISOString(),
      reference: 'OPEN-BAL',
      description: 'Brought Forward Opening Khata Balance',
      debitPaisa: openingBal,
      creditPaisa: 0,
      runningBalancePaisa: running,
    });
  }

  for (const entry of rawEntries) {
    running = Math.max(0, running + entry.debitPaisa - entry.creditPaisa);
    rows.push({
      ...entry,
      runningBalancePaisa: running,
    });
  }

  return {
    customerId: customer.id,
    customerName: customer.name,
    phone: customer.phone,
    address: customer.address,
    creditLimitPaisa: customer.creditLimitPaisa,
    currentDuePaisa: customer.currentDuePaisa,
    availablePaisa: Math.max(0, customer.creditLimitPaisa - customer.currentDuePaisa),
    generatedAt: new Date().toISOString(),
    rows,
  };
}
