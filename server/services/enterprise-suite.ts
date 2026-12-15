import crypto from 'node:crypto';
import type {
  BusinessProfileConfig,
  EventBooking,
  FranchiseBranchConfig,
  GiftCard,
  JournalEntry,
  OfflineLanSyncItem,
  Order,
  ReceiptTemplateId,
} from '../../src/types/rektrs.ts';

export function buildDefaultBusinessProfile(branchName: string): BusinessProfileConfig {
  return {
    legalName: `${branchName} Hospitality Pvt Ltd`,
    brandName: 'Zill Bill Kitchen',
    branchAddress: `${branchName}, Main Boulevard`,
    phone: '+92-300-0000000',
    email: 'billing@zillbill.local',
    taxMode: 'GST_DUAL',
    taxRegistered: true,
    taxAuthority: 'PRA',
    ntnNumber: 'NTN-4210000-1',
    strnNumber: 'STRN-3277876123456',
    receiptTemplate: 'STANDARD_80MM',
    receiptHeader: 'Freshly Prepared · Quality Guaranteed',
    receiptFooter: 'Thank you for dining with us!',
    showQrOnReceipt: true,
    showTaxBreakdown: true,
    showWaiterName: true,
    showTableName: true,
  };
}

/**
 * Computes authoritative order tax strictly honoring Without-Tax Business Mode.
 * When taxMode === 'NONE' or taxRegistered === false, tax is strictly 0 paisa.
 */
export function resolveOrderTaxByBusinessProfile(params: {
  profile: BusinessProfileConfig;
  taxableSubtotalPaisa: number;
  cashRatio?: number; // 0..1 for GST_DUAL (16% cash, 8% digital)
}): { taxPaisa: number; effectiveRatePct: number; taxExemptReason?: string } {
  const { profile, taxableSubtotalPaisa, cashRatio = 1 } = params;
  const base = Math.max(0, Math.round(taxableSubtotalPaisa));

  if (!profile.taxRegistered || profile.taxMode === 'NONE') {
    return {
      taxPaisa: 0,
      effectiveRatePct: 0,
      taxExemptReason: 'NON_TAX_REGISTERED_BUSINESS',
    };
  }

  if (profile.taxMode === 'VAT_FLAT') {
    const rate = Math.max(0, Math.min(30, Number(profile.flatTaxRatePct ?? 15)));
    return {
      taxPaisa: Math.round((base * rate) / 100),
      effectiveRatePct: rate,
    };
  }

  // GST_DUAL (PRA: 16% cash, 8% digital)
  const clampedCash = Math.max(0, Math.min(1, cashRatio));
  const cashPart = Math.round(base * clampedCash);
  const digitalPart = base - cashPart;
  const taxPaisa = Math.round(cashPart * 0.16) + Math.round(digitalPart * 0.08);
  const effectiveRatePct = base > 0 ? Number(((taxPaisa / base) * 100).toFixed(2)) : 0;
  return { taxPaisa, effectiveRatePct };
}

/**
 * Deterministic thermal/A4 receipt renderer supporting 5 production templates,
 * Without-Tax Business suppression, custom branding, and DUPLICATE COPY watermarks.
 */
export function renderReceiptTemplate(params: {
  templateId?: ReceiptTemplateId;
  profile: BusinessProfileConfig;
  order: Pick<Order, 'orderNumber' | 'channel' | 'tableName' | 'createdAt' | 'items' | 'subtotalPaisa' | 'discountPaisa' | 'taxPaisa' | 'totalPaisa' | 'reprintCount'>;
  waiterName?: string;
  currency?: string;
}): { templateId: ReceiptTemplateId; widthChars: number; lines: string[]; plainText: string } {
  const { profile, order, waiterName, currency = 'PKR' } = params;
  const templateId: ReceiptTemplateId =
    params.templateId ||
    (!profile.taxRegistered || profile.taxMode === 'NONE'
      ? 'NO_TAX_CLEAN_80MM'
      : profile.receiptTemplate);

  const widthChars = templateId === 'COMPACT_58MM' ? 32 : templateId === 'A4_CATERING_INVOICE' ? 72 : 44;
  const sep = '-'.repeat(widthChars);
  const fmt = (p: number) => `${currency} ${(p / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const isTaxActive = profile.taxRegistered && profile.taxMode !== 'NONE' && templateId !== 'NO_TAX_CLEAN_80MM';

  const lines: string[] = [];
  if ((order.reprintCount ?? 0) > 0) {
    lines.push(`*** DUPLICATE COPY #${order.reprintCount} ***`);
  }
  lines.push(profile.brandName.toUpperCase());
  if (templateId === 'GST_FISCAL_80MM' || templateId === 'A4_CATERING_INVOICE') {
    lines.push(profile.legalName);
  }
  lines.push(profile.branchAddress);
  lines.push(`Tel: ${profile.phone}`);
  if (profile.receiptHeader) lines.push(profile.receiptHeader);

  if (isTaxActive) {
    if (profile.ntnNumber) lines.push(`NTN: ${profile.ntnNumber}`);
    if (profile.strnNumber) lines.push(`STRN: ${profile.strnNumber}`);
    if (profile.posId) lines.push(`POS ID: ${profile.posId}`);
  }

  lines.push(sep);
  lines.push(`Order: ${order.orderNumber} | ${order.channel}`);
  if (profile.showTableName && order.tableName) lines.push(`Table: ${order.tableName}`);
  if (profile.showWaiterName && waiterName) lines.push(`Server: ${waiterName}`);
  lines.push(`Date: ${order.createdAt.slice(0, 19).replace('T', ' ')}`);
  lines.push(sep);

  for (const item of order.items) {
    const lineTotal = item.unitPricePaisa * item.qty - (item.discountPaisa || 0);
    lines.push(`${item.qty}x ${item.name}  ${fmt(lineTotal)}`);
  }

  lines.push(sep);
  lines.push(`Subtotal: ${fmt(order.subtotalPaisa)}`);
  if (order.discountPaisa > 0) lines.push(`Discount: -${fmt(order.discountPaisa)}`);
  if (isTaxActive && profile.showTaxBreakdown) {
    lines.push(`Tax (${profile.taxAuthority || profile.taxMode}): ${fmt(order.taxPaisa)}`);
  }
  lines.push(`GRAND TOTAL: ${fmt(isTaxActive ? order.totalPaisa : Math.max(0, order.subtotalPaisa - order.discountPaisa))}`);
  lines.push(sep);

  if (profile.showQrOnReceipt && isTaxActive) {
    lines.push(`[QR VERIFY: ${profile.taxAuthority || 'FISCAL'}-${order.orderNumber}]`);
  }
  if (profile.receiptFooter) lines.push(profile.receiptFooter);

  return { templateId, widthChars, lines, plainText: lines.join('\n') };
}

/**
 * Computes Franchise Royalty & Marketing Fund Statement with balanced double-entry journal lines.
 */
export function computeFranchiseRoyaltyStatement(params: {
  branch: FranchiseBranchConfig;
  periodLabel: string;
  grossSalesPaisa: number;
  discountsPaisa: number;
}): {
  branchCode: string;
  branchName: string;
  franchiseeName: string;
  periodLabel: string;
  netSalesPaisa: number;
  royaltyPaisa: number;
  marketingFundPaisa: number;
  totalPayablePaisa: number;
  journalLines: JournalEntry['lines'];
} {
  const netSalesPaisa = Math.max(0, Math.round(params.grossSalesPaisa - params.discountsPaisa));
  const royaltyPaisa = Math.round((netSalesPaisa * Math.max(0, params.branch.royaltyPct)) / 100);
  const marketingFundPaisa = Math.round((netSalesPaisa * Math.max(0, params.branch.marketingFundPct)) / 100);
  const totalPayablePaisa = royaltyPaisa + marketingFundPaisa;

  const journalLines: JournalEntry['lines'] = [];
  if (totalPayablePaisa > 0) {
    journalLines.push({
      accountCode: '1210',
      accountName: `Franchise Royalty Receivable (${params.branch.branchCode})`,
      debitPaisa: totalPayablePaisa,
      creditPaisa: 0,
    });
    if (royaltyPaisa > 0) {
      journalLines.push({
        accountCode: '4105',
        accountName: 'Franchise Royalty Income',
        debitPaisa: 0,
        creditPaisa: royaltyPaisa,
      });
    }
    if (marketingFundPaisa > 0) {
      journalLines.push({
        accountCode: '2108',
        accountName: 'Franchise Marketing Fund Pool',
        debitPaisa: 0,
        creditPaisa: marketingFundPaisa,
      });
    }
  }

  return {
    branchCode: params.branch.branchCode,
    branchName: params.branch.branchName,
    franchiseeName: params.branch.franchiseeName || 'Company-Owned Branch',
    periodLabel: params.periodLabel,
    netSalesPaisa,
    royaltyPaisa,
    marketingFundPaisa,
    totalPayablePaisa,
    journalLines,
  };
}

/**
 * Validates and builds an Event / Banquet / Catering Booking with venue overlap protection.
 */
export function createEventBookingRecord(params: {
  existing: EventBooking[];
  clientName: string;
  clientPhone: string;
  eventType: EventBooking['eventType'];
  venueHall: string;
  eventDate: string;
  startTime: string;
  endTime: string;
  guestCount: number;
  pricePerHeadPaisa: number;
  advancePaidPaisa?: number;
  menuNotes?: string;
}):
  | { ok: true; booking: EventBooking; advanceJournalLines: JournalEntry['lines'] }
  | { ok: false; status: number; error: string; message: string } {
  const { existing, clientName, clientPhone, eventType, venueHall, eventDate, startTime, endTime, guestCount, pricePerHeadPaisa, advancePaidPaisa = 0, menuNotes } = params;

  if (!clientName.trim() || !venueHall.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate) || startTime >= endTime || guestCount < 1) {
    return { ok: false, status: 400, error: 'INVALID_EVENT_BOOKING', message: 'Client name, venue hall, valid date/time range, and guest count are required.' };
  }

  const overlap = existing.find(
    (e) =>
      e.status !== 'CANCELLED' &&
      e.venueHall.trim().toLowerCase() === venueHall.trim().toLowerCase() &&
      e.eventDate === eventDate &&
      startTime < e.endTime &&
      endTime > e.startTime
  );
  if (overlap) {
    return {
      ok: false,
      status: 409,
      error: 'EVENT_VENUE_OVERLAP',
      message: `${venueHall} is already booked on ${eventDate} (${overlap.startTime}–${overlap.endTime}) for ${overlap.clientName}.`,
    };
  }

  const totalPackagePaisa = Math.round(guestCount * Math.max(0, pricePerHeadPaisa));
  const cleanAdvance = Math.min(totalPackagePaisa, Math.max(0, Math.round(advancePaidPaisa)));
  const booking: EventBooking = {
    id: `evt-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    eventNumber: `EVT-${1001 + existing.length}`,
    clientName: clientName.trim(),
    clientPhone: clientPhone.trim() || '+92-300-0000000',
    eventType,
    venueHall: venueHall.trim(),
    eventDate,
    startTime,
    endTime,
    guestCount,
    pricePerHeadPaisa: Math.round(pricePerHeadPaisa),
    totalPackagePaisa,
    advancePaidPaisa: cleanAdvance,
    balanceDuePaisa: totalPackagePaisa - cleanAdvance,
    status: cleanAdvance > 0 ? 'CONFIRMED' : 'INQUIRY',
    menuNotes: menuNotes?.trim(),
    journalIds: [],
    createdAt: new Date().toISOString(),
  };

  const advanceJournalLines: JournalEntry['lines'] =
    cleanAdvance > 0
      ? [
          { accountCode: '1020', accountName: 'Bank / Digital Event Advance Clearing', debitPaisa: cleanAdvance, creditPaisa: 0 },
          { accountCode: '2310', accountName: 'Customer Event Deposits Liability', debitPaisa: 0, creditPaisa: cleanAdvance },
        ]
      : [];

  return { ok: true, booking, advanceJournalLines };
}

/**
 * Computes the Gift Card Deferred Liability Registry reconciled against Account 2305.
 */
export function computeGiftCardLiabilityRegistry(cards: GiftCard[]): {
  totalCards: number;
  activeCards: number;
  frozenCards: number;
  totalIssuedPaisa: number;
  totalRedeemedPaisa: number;
  outstandingLiabilityPaisa: number;
  cards: GiftCard[];
} {
  let totalIssuedPaisa = 0;
  let totalRedeemedPaisa = 0;
  let outstandingLiabilityPaisa = 0;
  let activeCards = 0;
  let frozenCards = 0;

  for (const c of cards) {
    const initial = c.initialValuePaisa ?? c.balancePaisa;
    const redeemed = c.redeemedPaisa ?? Math.max(0, initial - c.balancePaisa);
    const status = c.status || (c.balancePaisa > 0 ? 'ACTIVE' : 'REDEEMED');
    totalIssuedPaisa += initial;
    totalRedeemedPaisa += redeemed;
    if (status === 'ACTIVE' || status === 'FROZEN') {
      outstandingLiabilityPaisa += Math.max(0, c.balancePaisa);
    }
    if (status === 'ACTIVE') activeCards += 1;
    if (status === 'FROZEN') frozenCards += 1;
  }

  return {
    totalCards: cards.length,
    activeCards,
    frozenCards,
    totalIssuedPaisa,
    totalRedeemedPaisa,
    outstandingLiabilityPaisa,
    cards,
  };
}

/**
 * Reconciles an offline LAN terminal sync batch with strict idempotency deduplication.
 */
export function reconcileOfflineLanBatch(params: {
  items: OfflineLanSyncItem[];
  processedKeys: Set<string>;
}): {
  accepted: string[];
  duplicates: string[];
  rejected: { idempotencyKey: string; reason: string }[];
} {
  const accepted: string[] = [];
  const duplicates: string[] = [];
  const rejected: { idempotencyKey: string; reason: string }[] = [];

  for (const item of params.items) {
    const key = (item.idempotencyKey || '').trim();
    if (!key) {
      rejected.push({ idempotencyKey: '(missing)', reason: 'MISSING_IDEMPOTENCY_KEY' });
      continue;
    }
    if (params.processedKeys.has(key)) {
      duplicates.push(key);
      continue;
    }
    if (!['ORDER', 'KDS_BUMP', 'STOCK_ADJUSTMENT'].includes(item.entityType)) {
      rejected.push({ idempotencyKey: key, reason: 'UNSUPPORTED_ENTITY_TYPE' });
      continue;
    }
    params.processedKeys.add(key);
    accepted.push(key);
  }

  return { accepted, duplicates, rejected };
}

export interface TenantBackupEnvelope {
  schemaVersion: 'zillbill-backup-v1';
  tenantId: string;
  branchName: string;
  exportedAt: string;
  counts: {
    catalog: number;
    orders: number;
    ingredients: number;
    warehouses: number;
    journals: number;
    franchiseBranches: number;
    eventBookings: number;
    giftCards: number;
  };
  checksumSha256: string;
  signatureHmac?: string;
  snapshot: Record<string, unknown>;
}

export function buildTenantBackupEnvelope(params: {
  tenantId: string;
  branchName: string;
  snapshot: Record<string, unknown>;
}): TenantBackupEnvelope {
  const safeSnapshot: Record<string, unknown> = { ...params.snapshot };
  // Strip raw staff PINs / pinHashes from downloadable backup JSON for zero-trust safety
  if (Array.isArray(safeSnapshot.staff)) {
    safeSnapshot.staff = (safeSnapshot.staff as Record<string, unknown>[]).map((s) => ({
      ...s,
      pin: undefined,
      pinHash: undefined,
    }));
  }
  const canonical = JSON.stringify(safeSnapshot);
  const checksumSha256 = crypto.createHash('sha256').update(canonical).digest('hex');
  const backupSecret = process.env.BACKUP_SIGNING_SECRET || process.env.SESSION_SIGNING_SECRET || 'rektrs-dev-backup-key';
  const signatureHmac = crypto.createHmac('sha256', backupSecret).update(`${params.tenantId}:${checksumSha256}`).digest('hex');
  const arrLen = (k: string) => (Array.isArray(safeSnapshot[k]) ? (safeSnapshot[k] as unknown[]).length : 0);

  return {
    schemaVersion: 'zillbill-backup-v1',
    tenantId: params.tenantId,
    branchName: params.branchName,
    exportedAt: new Date().toISOString(),
    counts: {
      catalog: arrLen('catalog'),
      orders: arrLen('orders'),
      ingredients: arrLen('ingredients'),
      warehouses: arrLen('warehouses'),
      journals: arrLen('journals'),
      franchiseBranches: arrLen('franchiseBranches'),
      eventBookings: arrLen('eventBookings'),
      giftCards: arrLen('giftCards'),
    },
    checksumSha256,
    signatureHmac,
    snapshot: safeSnapshot,
  };
}

export function verifyTenantBackupEnvelope(
  envelope: Partial<TenantBackupEnvelope> | null | undefined,
  expectedTenantId?: string
): { ok: true; checksumSha256: string; counts: TenantBackupEnvelope['counts'] } | { ok: false; error: string; message: string } {
  if (!envelope || envelope.schemaVersion !== 'zillbill-backup-v1' || !envelope.snapshot || typeof envelope.snapshot !== 'object') {
    return { ok: false, error: 'INVALID_BACKUP_SCHEMA', message: 'Backup file must be a valid zillbill-backup-v1 JSON envelope.' };
  }
  if (expectedTenantId && envelope.tenantId && envelope.tenantId !== expectedTenantId) {
    return { ok: false, error: 'CROSS_TENANT_BACKUP_FORBIDDEN', message: 'Backup tenantId does not match the active authenticated tenant.' };
  }
  const expected = crypto.createHash('sha256').update(JSON.stringify(envelope.snapshot)).digest('hex');
  if (!envelope.checksumSha256 || envelope.checksumSha256 !== expected) {
    return {
      ok: false,
      error: 'BACKUP_CHECKSUM_MISMATCH',
      message: 'Backup integrity check failed: SHA-256 checksum does not match snapshot content.',
    };
  }
  if (envelope.signatureHmac) {
    const backupSecret = process.env.BACKUP_SIGNING_SECRET || process.env.SESSION_SIGNING_SECRET || 'rektrs-dev-backup-key';
    const expectedHmac = crypto.createHmac('sha256', backupSecret).update(`${envelope.tenantId || ''}:${expected}`).digest('hex');
    const a = Buffer.from(envelope.signatureHmac);
    const b = Buffer.from(expectedHmac);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { ok: false, error: 'INVALID_BACKUP_SIGNATURE', message: 'Backup HMAC signature verification failed.' };
    }
  }
  return {
    ok: true,
    checksumSha256: expected,
    counts: envelope.counts || {
      catalog: 0,
      orders: 0,
      ingredients: 0,
      warehouses: 0,
      journals: 0,
      franchiseBranches: 0,
      eventBookings: 0,
      giftCards: 0,
    },
  };
}
