import { validateOutboundHttpUrl } from './security.ts';
import type {
  AggregatorCallbackAttempt,
  AggregatorOrderMeta,
  AggregatorPayoutBatch,
  AggregatorPayoutLine,
  AggregatorPlatform,
  JournalLine,
  Order,
  PayoutDiscrepancyCode,
} from '../../src/types/rektrs.ts';

export const AGGREGATOR_LEDGER_ACCOUNTS = {
  BANK_ACCOUNT: { code: '1010', name: 'Bank Account' },
  AGGREGATOR_RECEIVABLE: { code: '1205', name: 'Aggregator Receivable Clearing' },
  ADVANCE_TAX_WHT: { code: '1402', name: 'Advance Tax / WHT Receivable' },
  COMMISSION_EXPENSE: { code: '5201', name: 'Aggregator Commission Expense' },
  PROMO_EXPENSE: { code: '5205', name: 'Marketing / Promo Discount Expense' },
} as const;

export function normalizeAggregatorPlatform(raw?: string): AggregatorPlatform | null {
  const clean = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  if (clean === 'FOODPANDA' || clean === 'FP' || clean === 'DELIVERY_HERO') return 'FOODPANDA';
  if (clean === 'YANGO' || clean === 'YANGO_FOOD' || clean === 'YANGOFOOD') return 'YANGO_FOOD';
  if (clean === 'KRAVE' || clean === 'KRAVE_MART' || clean === 'KRAVEMART') return 'KRAVE_MART';
  return null;
}

export interface DeliveryHeroDispatchPayload {
  token?: string;
  code?: string;
  shortCode?: string;
  expeditionType?: string;
  delivery?: {
    riderPickupTime?: string | null;
    expectedDeliveryTime?: string | null;
    address?: {
      street?: string;
      city?: string;
      line1?: string;
    };
  } | null;
  customer?: {
    firstName?: string;
    lastName?: string;
    mobilePhone?: string;
  };
  price?: {
    grandTotal?: string | number;
    grandTotalPaisa?: number;
    collectFromCustomer?: string | number;
  };
  products?: Array<{
    remoteCode?: string;
    sku?: string;
    name?: string;
    quantity?: number | string;
    unitPrice?: number | string;
    unitPricePaisa?: number;
    selectedToppings?: Array<{
      remoteCode?: string;
      name?: string;
      price?: number | string;
      pricePaisa?: number;
    }>;
    comment?: string;
  }>;
  callbackUrls?: {
    orderAcceptedUrl?: string;
    orderRejectedUrl?: string;
    orderPreparedUrl?: string;
    orderPreparationTimeAdjustmentUrl?: string;
    orderPickedUpUrl?: string;
  };
  prepMinutes?: number;
}

/**
 * Rule 1: External Riders Only (Bypass In-House Dispatch)
 * Detects Foodpanda / Delivery Hero Own Delivery when expeditionType == "delivery"
 * and delivery.riderPickupTime != null (or external platform delivery with assigned pickup window).
 */
export function detectExternalRiderDelivery(payload: DeliveryHeroDispatchPayload): {
  expeditionType: 'delivery' | 'pickup';
  externalRiderOnly: boolean;
  riderPickupTime: string | null;
} {
  const expedition = String(payload.expeditionType || 'delivery').toLowerCase() === 'pickup' ? 'pickup' : 'delivery';
  const riderPickupTime =
    payload.delivery && typeof payload.delivery.riderPickupTime === 'string' && payload.delivery.riderPickupTime.trim()
      ? payload.delivery.riderPickupTime.trim()
      : null;

  // Foodpanda Own Delivery detection: expeditionType === "delivery" && delivery.riderPickupTime != null
  // Also always external-rider-only for 3rd-party delivery platforms unless explicitly flagged as vendor-delivery
  const externalRiderOnly = expedition === 'delivery' && riderPickupTime !== null;
  return {
    expeditionType: expedition,
    externalRiderOnly,
    riderPickupTime,
  };
}

/**
 * Outbound Status Worker — executes real HTTP callbacks to Delivery Hero / Foodpanda / Yango callbackUrls
 * with SSRF validation and structured audit trail. Never blocks order acceptance or KDS bump.
 */
export async function dispatchAggregatorCallback(params: {
  eventType: AggregatorCallbackAttempt['eventType'];
  targetUrl?: string;
  body: Record<string, unknown>;
  bearerToken?: string;
}): Promise<AggregatorCallbackAttempt> {
  const attemptedAt = new Date().toISOString();
  const id = `cb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const targetUrl = String(params.targetUrl || '').trim();

  if (!targetUrl) {
    return {
      id,
      eventType: params.eventType,
      targetUrl: '',
      status: 'QUEUED_NO_URL',
      httpStatus: null,
      detail: `No ${params.eventType} callbackUrl provided in webhook payload.`,
      attemptedAt,
    };
  }

  const ssrf = await validateOutboundHttpUrl(targetUrl);
  if (!ssrf.ok) {
    return {
      id,
      eventType: params.eventType,
      targetUrl,
      status: 'BLOCKED_SSRF',
      httpStatus: null,
      detail: ssrf.reason || 'Outbound callback URL blocked by SSRF guard.',
      attemptedAt,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': 'Rektrs-POS-AggregatorHub/1.0',
    };
    if (params.bearerToken) {
      headers.Authorization = `Bearer ${params.bearerToken}`;
    }
    const resp = await fetch(targetUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(params.body),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (resp.ok) {
      return {
        id,
        eventType: params.eventType,
        targetUrl,
        status: 'DELIVERED',
        httpStatus: resp.status,
        detail: `HTTP ${resp.status} delivered to aggregator callback.`,
        attemptedAt,
      };
    }
    return {
      id,
      eventType: params.eventType,
      targetUrl,
      status: 'FAILED',
      httpStatus: resp.status,
      detail: `Aggregator callback returned HTTP ${resp.status}.`,
      attemptedAt,
    };
  } catch (error) {
    clearTimeout(timer);
    return {
      id,
      eventType: params.eventType,
      targetUrl,
      status: 'FAILED',
      httpStatus: null,
      detail: error instanceof Error ? error.message : 'Network error delivering callback',
      attemptedAt,
    };
  }
}

export interface RawPayoutRow {
  aggregatorOrderId: string;
  grossPaisa: number;
  commissionPaisa: number;
  promoDiscountPaisa: number;
  whtPaisa: number;
  netPayoutPaisa: number;
  status?: string;
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parsePkrOrPaisa(raw: string | number | undefined, isPaisaColumn: boolean): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return isPaisaColumn ? Math.round(raw) : Math.round(raw * 100);
  }
  const cleaned = String(raw || '')
    .replace(/[^0-9.-]/g, '')
    .trim();
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return 0;
  return isPaisaColumn ? Math.round(num) : Math.round(num * 100);
}

/**
 * Parses a Foodpanda / Yango Food / Krave Mart weekly settlement CSV into normalized integer-paisa rows.
 */
export function parseAggregatorPayoutCsv(csvText: string): RawPayoutRow[] {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 2) return [];

  const headers = splitCsvLine(lines[0]).map((h) =>
    h
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
  );

  const findCol = (candidates: string[]): { idx: number; isPaisa: boolean } => {
    for (const c of candidates) {
      const idx = headers.indexOf(c);
      if (idx !== -1) {
        return { idx, isPaisa: c.includes('paisa') };
      }
    }
    return { idx: -1, isPaisa: false };
  };

  const orderCol = findCol(['aggregator_order_id', 'order_id', 'order_code', 'external_order_id', 'fp_order_id']);
  const grossCol = findCol(['gross_paisa', 'gross_pkr', 'gross_amount', 'gross_sales', 'order_total', 'subtotal']);
  const commCol = findCol(['commission_paisa', 'commission_pkr', 'commission', 'commission_fee', 'platform_fee']);
  const promoCol = findCol([
    'promo_discount_paisa',
    'promo_discount_pkr',
    'promo_discount',
    'marketing_discount',
    'voucher_discount',
    'promo',
  ]);
  const whtCol = findCol(['wht_paisa', 'wht_pkr', 'wht', 'advance_tax', 'withholding_tax', 'tax_withheld']);
  const netCol = findCol(['net_payout_paisa', 'net_payout_pkr', 'net_payout', 'net_bank_transfer', 'payout']);
  const statusCol = findCol(['status', 'order_status', 'payout_status']);

  if (orderCol.idx === -1) return [];

  const rows: RawPayoutRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    const aggregatorOrderId = (cols[orderCol.idx] || '').trim();
    if (!aggregatorOrderId) continue;

    const grossPaisa = grossCol.idx >= 0 ? parsePkrOrPaisa(cols[grossCol.idx], grossCol.isPaisa) : 0;
    const commissionPaisa = commCol.idx >= 0 ? Math.abs(parsePkrOrPaisa(cols[commCol.idx], commCol.isPaisa)) : 0;
    const promoDiscountPaisa = promoCol.idx >= 0 ? Math.abs(parsePkrOrPaisa(cols[promoCol.idx], promoCol.isPaisa)) : 0;
    const whtPaisa = whtCol.idx >= 0 ? Math.abs(parsePkrOrPaisa(cols[whtCol.idx], whtCol.isPaisa)) : 0;
    const explicitNet = netCol.idx >= 0 ? parsePkrOrPaisa(cols[netCol.idx], netCol.isPaisa) : null;
    const netPayoutPaisa =
      explicitNet !== null ? explicitNet : Math.max(0, grossPaisa - commissionPaisa - promoDiscountPaisa - whtPaisa);

    rows.push({
      aggregatorOrderId,
      grossPaisa,
      commissionPaisa,
      promoDiscountPaisa,
      whtPaisa,
      netPayoutPaisa,
      status: statusCol.idx >= 0 ? cols[statusCol.idx] : undefined,
    });
  }
  return rows;
}

/**
 * Reconciles weekly/bi-weekly aggregator settlement rows against POS orders in Account 1205,
 * flags all discrepancies, and constructs a strictly balanced double-entry journal:
 *   Dr 1010 Bank Account (Net payout received)
 *   Dr 5201 Aggregator Commission Expense
 *   Dr 5205 Marketing / Promo Discount Expense
 *   Dr 1402 Advance Tax / WHT Receivable
 *   Cr 1205 Aggregator Receivable Clearing
 */
export function reconcileAggregatorPayout(params: {
  platform: AggregatorPlatform;
  statementReference: string;
  periodStart?: string;
  periodEnd?: string;
  commissionPct: number;
  csvRows: RawPayoutRow[];
  posOrders: Order[];
  uploadedBy?: string;
}): AggregatorPayoutBatch {
  const posAggOrders = params.posOrders.filter(
    (o) =>
      o.aggregatorMeta?.platform === params.platform &&
      o.aggregatorMeta.state !== 'CANCELLED_PRE_COOK' &&
      o.aggregatorMeta.state !== 'REJECTED'
  );

  const posByAggId = new Map<string, Order>();
  for (const ord of posAggOrders) {
    if (ord.aggregatorMeta?.aggregatorOrderId) {
      posByAggId.set(ord.aggregatorMeta.aggregatorOrderId, ord);
    }
  }

  const matchedIds = new Set<string>();
  const lines: AggregatorPayoutLine[] = [];

  for (let i = 0; i < params.csvRows.length; i++) {
    const row = params.csvRows[i];
    const posOrder = posByAggId.get(row.aggregatorOrderId);
    const meta = posOrder?.aggregatorMeta;
    matchedIds.add(row.aggregatorOrderId);

    const posGrossPaisa = meta ? meta.aggregatorGrossPaisa : 0;
    const expectedCommissionPaisa = meta
      ? meta.expectedCommissionPaisa
      : Math.round((row.grossPaisa * params.commissionPct) / 100);
    const compensationClaimPaisa = meta ? meta.compensationClaimPaisa : 0;

    let discrepancyCode: PayoutDiscrepancyCode = 'MATCHED';
    let discrepancyPaisa = 0;
    let discrepancyNote = 'Matched against POS Account 1205 ledger.';

    if (!posOrder || !meta) {
      discrepancyCode = 'MISSING_IN_POS';
      discrepancyPaisa = row.grossPaisa;
      discrepancyNote = 'Order appears on aggregator statement but was not ingested into POS.';
    } else if (meta.state === 'PARTNER_COMPENSATION_CLAIM' && row.netPayoutPaisa < compensationClaimPaisa - 100) {
      discrepancyCode = 'LATE_CANCEL_CLAIM_UNPAID';
      discrepancyPaisa = compensationClaimPaisa - row.netPayoutPaisa;
      discrepancyNote = `Post-cook cancellation claim of Rs ${Math.round(compensationClaimPaisa / 100)} underpaid by Rs ${Math.round(discrepancyPaisa / 100)}.`;
    } else if (row.commissionPaisa > expectedCommissionPaisa + 100) {
      discrepancyCode = 'COMMISSION_OVERCHARGE';
      discrepancyPaisa = row.commissionPaisa - expectedCommissionPaisa;
      discrepancyNote = `Commission overcharged by Rs ${Math.round(discrepancyPaisa / 100)} vs contracted ${params.commissionPct}%.`;
    } else if (Math.abs(row.grossPaisa - posGrossPaisa) > 100) {
      discrepancyCode = 'AMOUNT_MISMATCH';
      discrepancyPaisa = row.grossPaisa - posGrossPaisa;
      discrepancyNote = `Statement gross (Rs ${Math.round(row.grossPaisa / 100)}) differs from POS gross (Rs ${Math.round(posGrossPaisa / 100)}).`;
    }

    lines.push({
      id: `pl-${i + 1}`,
      aggregatorOrderId: row.aggregatorOrderId,
      posOrderId: posOrder?.id ?? null,
      csvGrossPaisa: row.grossPaisa,
      posGrossPaisa,
      commissionPaisa: row.commissionPaisa,
      expectedCommissionPaisa,
      promoDiscountPaisa: row.promoDiscountPaisa,
      whtPaisa: row.whtPaisa,
      netPayoutPaisa: row.netPayoutPaisa,
      compensationClaimPaisa,
      discrepancyCode,
      discrepancyPaisa,
      discrepancyNote,
    });
  }

  // Flag POS settled / claim orders missing from aggregator payout statement
  for (const ord of posAggOrders) {
    const meta = ord.aggregatorMeta;
    if (!meta || matchedIds.has(meta.aggregatorOrderId)) continue;
    const isClaim = meta.state === 'PARTNER_COMPENSATION_CLAIM';
    const expectedAmount = isClaim ? meta.compensationClaimPaisa : meta.aggregatorGrossPaisa;
    lines.push({
      id: `pl-missing-${lines.length + 1}`,
      aggregatorOrderId: meta.aggregatorOrderId,
      posOrderId: ord.id,
      csvGrossPaisa: 0,
      posGrossPaisa: meta.aggregatorGrossPaisa,
      commissionPaisa: 0,
      expectedCommissionPaisa: meta.expectedCommissionPaisa,
      promoDiscountPaisa: 0,
      whtPaisa: 0,
      netPayoutPaisa: 0,
      compensationClaimPaisa: meta.compensationClaimPaisa,
      discrepancyCode: isClaim ? 'LATE_CANCEL_CLAIM_UNPAID' : 'MISSING_PAYOUT',
      discrepancyPaisa: expectedAmount,
      discrepancyNote: isClaim
        ? `Post-cook cancellation claim (Rs ${Math.round(expectedAmount / 100)}) missing from payout statement.`
        : `POS order ${ord.orderNumber} (Rs ${Math.round(expectedAmount / 100)}) missing from payout statement.`,
    });
  }

  // Totals from statement rows (lines with csvGrossPaisa > 0 or netPayoutPaisa > 0)
  const netBankPayoutPaisa = lines.reduce((s, l) => s + l.netPayoutPaisa, 0);
  const commissionPaisa = lines.reduce((s, l) => s + l.commissionPaisa, 0);
  const promoDiscountPaisa = lines.reduce((s, l) => s + l.promoDiscountPaisa, 0);
  const whtPaisa = lines.reduce((s, l) => s + l.whtPaisa, 0);
  const grossSalesPaisa = netBankPayoutPaisa + commissionPaisa + promoDiscountPaisa + whtPaisa;

  const discrepancyLines = lines.filter((l) => l.discrepancyCode !== 'MATCHED');
  const discrepancyCount = discrepancyLines.length;
  const discrepancyTotalPaisa = discrepancyLines.reduce((s, l) => s + Math.abs(l.discrepancyPaisa), 0);

  // Build single balanced double-entry journal (Dr === Cr strictly enforced)
  const journalPreview: JournalLine[] = [];
  if (netBankPayoutPaisa > 0) {
    journalPreview.push({
      accountCode: AGGREGATOR_LEDGER_ACCOUNTS.BANK_ACCOUNT.code,
      accountName: AGGREGATOR_LEDGER_ACCOUNTS.BANK_ACCOUNT.name,
      debitPaisa: netBankPayoutPaisa,
      creditPaisa: 0,
    });
  }
  if (commissionPaisa > 0) {
    journalPreview.push({
      accountCode: AGGREGATOR_LEDGER_ACCOUNTS.COMMISSION_EXPENSE.code,
      accountName: AGGREGATOR_LEDGER_ACCOUNTS.COMMISSION_EXPENSE.name,
      debitPaisa: commissionPaisa,
      creditPaisa: 0,
    });
  }
  if (promoDiscountPaisa > 0) {
    journalPreview.push({
      accountCode: AGGREGATOR_LEDGER_ACCOUNTS.PROMO_EXPENSE.code,
      accountName: AGGREGATOR_LEDGER_ACCOUNTS.PROMO_EXPENSE.name,
      debitPaisa: promoDiscountPaisa,
      creditPaisa: 0,
    });
  }
  if (whtPaisa > 0) {
    journalPreview.push({
      accountCode: AGGREGATOR_LEDGER_ACCOUNTS.ADVANCE_TAX_WHT.code,
      accountName: AGGREGATOR_LEDGER_ACCOUNTS.ADVANCE_TAX_WHT.name,
      debitPaisa: whtPaisa,
      creditPaisa: 0,
    });
  }
  if (grossSalesPaisa > 0) {
    journalPreview.push({
      accountCode: AGGREGATOR_LEDGER_ACCOUNTS.AGGREGATOR_RECEIVABLE.code,
      accountName: AGGREGATOR_LEDGER_ACCOUNTS.AGGREGATOR_RECEIVABLE.name,
      debitPaisa: 0,
      creditPaisa: grossSalesPaisa,
    });
  }

  return {
    id: `agg-payout-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    platform: params.platform,
    statementReference: params.statementReference.trim() || `${params.platform}-PAYOUT-${new Date().toISOString().slice(0, 10)}`,
    periodStart: params.periodStart,
    periodEnd: params.periodEnd,
    grossSalesPaisa,
    commissionPaisa,
    promoDiscountPaisa,
    whtPaisa,
    netBankPayoutPaisa,
    discrepancyCount,
    discrepancyTotalPaisa,
    status: 'PREVIEW',
    journalEntryId: null,
    uploadedBy: params.uploadedBy || null,
    createdAt: new Date().toISOString(),
    lines,
    journalPreview,
  };
}

export function isAggregatorOrder(order?: Order | null): boolean {
  if (!order) return false;
  return Boolean(
    order.aggregatorMeta ||
      order.channel === 'FOODPANDA' ||
      order.channel === 'YANGO_FOOD' ||
      order.channel === 'KRAVE_MART'
  );
}

export function buildDefaultAggregatorMappings(
  catalog: Array<{ id: string; name: string; pricePaisa: number; soldOut86: boolean; channelPrices?: Record<string, number> }>
): Array<{
  id: string;
  platform: AggregatorPlatform;
  externalSku: string;
  externalName: string;
  internalItemId: string;
  aggregatorGrossPricePaisa: number;
  posBasePricePaisa: number;
  isAvailable: boolean;
  updatedAt: string;
}> {
  const now = new Date().toISOString();
  const platforms: Array<{ id: AggregatorPlatform; prefix: string; markup: number; key: 'FOODPANDA' | 'YANGO' | 'KRAVE_MART' }> = [
    { id: 'FOODPANDA', prefix: 'FP', markup: 1.22, key: 'FOODPANDA' },
    { id: 'YANGO_FOOD', prefix: 'YF', markup: 1.18, key: 'YANGO' },
    { id: 'KRAVE_MART', prefix: 'KM', markup: 1.15, key: 'KRAVE_MART' },
  ];

  const mappings: Array<{
    id: string;
    platform: AggregatorPlatform;
    externalSku: string;
    externalName: string;
    internalItemId: string;
    aggregatorGrossPricePaisa: number;
    posBasePricePaisa: number;
    isAvailable: boolean;
    updatedAt: string;
  }> = [];

  for (const p of platforms) {
    for (const item of catalog.slice(0, 10)) {
      const explicitPrice = item.channelPrices?.[p.key];
      const markupPrice = explicitPrice || Math.round((item.pricePaisa * p.markup) / 500) * 500;
      mappings.push({
        id: `map-${p.prefix.toLowerCase()}-${item.id}`,
        platform: p.id,
        externalSku: `${p.prefix}-${item.id.toUpperCase()}`,
        externalName: item.name,
        internalItemId: item.id,
        aggregatorGrossPricePaisa: markupPrice,
        posBasePricePaisa: item.pricePaisa,
        isAvailable: !item.soldOut86,
        updatedAt: now,
      });
    }
  }
  return mappings;
}
