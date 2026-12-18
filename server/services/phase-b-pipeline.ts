import crypto from 'node:crypto';
import { DurableTenantStore } from './durable-module-store.ts';
import { postBanquetAdvanceReliefJournal, postJournal, postSaleAndCogsJournal } from './accounting-gl-engine.ts';

// ============================================================================
// B1: DELIVERY SETTINGS, ZONES CRUD, SERVER QUOTE ENGINE, RIDER CASH LEDGER,
//     CASH EVENT V2 (NO HARDCODED LAHORE ZONES, NO CLOSE-Z DEADLOCK)
// ============================================================================

export interface DeliveryZone {
  id: string;
  branchId: string;
  zoneName: string;
  /** Areas covered by this route, e.g. "Model Town, Satellite Town". */
  area?: string;
  /** Optional OpenStreetMap pin for the centre of this route. */
  pin?: { lat: number; lng: number };
  zoneType: 'NAMED_AREA' | 'RADIUS_TIER' | 'POLYGON';
  minRadiusKm?: number;
  maxRadiusKm?: number;
  polygon?: Array<{ lat: number; lng: number }>;
  feePaisa: number;
  minOrderPaisa: number;
  freeAbovePaisa?: number;
  baseEtaMinutes: number;
  isActive: boolean;
  createdAt: string;
}

export interface BranchDeliverySettings {
  branchId: string;
  branchPin?: { lat: number; lng: number };
  serviceHoursStart: string; // HH:mm
  serviceHoursEnd: string; // HH:mm
  defaultPrepMinutes: number;
  peakSurchargePaisa: number;
  peakSurchargeActive: boolean;
  houseFeeSplitPct: number; // e.g. 70% house, 30% rider
  maxActiveOrdersPerSlot: number;
  throttleEnabled: boolean;
  riderCodLimitPaisa: number; // e.g. 1_500_000 (Rs 15,000)
  requireDeliveryProof: boolean;
  autoAssignEnabled: boolean;
}

export interface DeliveryQuoteResult {
  serviceable: boolean;
  reason?: string;
  zoneId?: string;
  zoneName?: string;
  distanceKm?: number;
  subtotalPaisa: number;
  baseFeePaisa: number;
  peakSurchargePaisa: number;
  deliveryFeePaisa: number;
  freeDeliveryApplied: boolean;
  etaMinutes: number;
  promisedAtIso: string;
}

export type RiderCashEventType =
  | 'FLOAT_ISSUE'
  | 'COD_EXPECTED'
  | 'COD_COLLECTED'
  | 'EXPENSE'
  | 'SETTLE'
  | 'FLOAT_RETURN'
  | 'FLOAT_CARRY';

export interface RiderCashLedgerEntry {
  id: string;
  branchId: string;
  riderId: string;
  riderName: string;
  eventType: RiderCashEventType;
  amountPaisa: number;
  variancePaisa: number;
  orderId?: string;
  givenByStaffId?: string;
  takenByStaffId?: string;
  approvedByStaffId?: string;
  reason?: string;
  journalEntryId?: string;
  createdAt: string;
}

export interface CashEventV2 {
  id: string;
  branchId: string;
  shiftId: string;
  eventType: 'PAY_IN' | 'PAY_OUT' | 'SAFE_DROP' | 'PETTY_TRANSFER' | 'OWNER_DEPOSIT' | 'MANDI_BUY';
  categoryCode: string;
  glAccountCode: string;
  amountPaisa: number;
  takenByStaffId: string;
  givenByStaffId: string;
  approvedByStaffId?: string;
  reason: string;
  voucherUrl?: string;
  journalEntryId: string;
  createdAt: string;
}

// ============================================================================
// B2: PUBLIC WEB STORE, GUEST + PHONE-OTP ACCOUNT, QR TABLE SESSIONS, UNIFIED ORDERS
// ============================================================================

export interface StorefrontSettings {
  slug: string;
  customDomain?: string;
  brandName: string;
  logoUrl?: string;
  primaryColor: string;
  whatsappNumber?: string;
  acceptanceMode: 'AUTO_ACCEPT' | 'MANUAL_ACCEPT';
  deliveryEnabled: boolean;
  pickupEnabled: boolean;
  dineInQrEnabled: boolean;
  taxRateBps: number; // Strictly from fiscal plugin; 0 if unconfigured
  taxAuthority: 'PRA' | 'FBR' | 'SRB' | 'KPRA' | 'ZATCA' | 'NONE';
  hiddenMenuItemIds: string[];
}

export interface GuestAccount {
  id: string;
  phone: string; // Verified phone is canonical ID
  name: string;
  email?: string;
  verifiedAt: string;
  savedAddresses: Array<{ id: string; label: string; address: string; zoneId?: string; lat?: number; lng?: number }>;
  loyaltyPoints: number;
  orderIds: string[];
}

export interface PendingOtpRecord {
  phone: string;
  codeHash: string;
  expiresAtMs: number;
  purpose: 'STORE_LOGIN' | 'PROPOSAL_ESIGN';
  refId?: string;
}

export interface UnifiedOrderRecord {
  id: string;
  orderNumber: string;
  trackingCode: string;
  branchId: string;
  channel: 'WEB_STORE' | 'QR_TABLE' | 'POS' | 'CALL_CENTRE';
  fulfillmentType: 'DELIVERY' | 'PICKUP' | 'DINE_IN';
  tableNo?: string;
  customerPhone?: string;
  customerName?: string;
  deliveryAddress?: string;
  deliveryZoneId?: string;
  items: Array<{
    menuItemId: string;
    name: string;
    qty: number;
    unitPricePaisa: number;
    abVariant?: 'A' | 'B';
    upsellRuleId?: string;
    discountPaisa?: number;
  }>;
  subtotalPaisa: number;
  discountPaisa: number;
  deliveryFeePaisa: number;
  taxPaisa: number;
  grandTotalPaisa: number;
  paymentMethod: 'COD' | 'PREPAID_CARD' | 'GATEWAY' | 'CASH' | 'GIFT_CARD';
  paymentStatus: 'UNPAID' | 'PAID';
  kdsStatus: 'QUEUED' | 'PREPARING' | 'READY' | 'SERVED' | 'DISPATCHED' | 'DELIVERED' | 'CANCELLED';
  journalEntryId?: string;
  createdAt: string;
}

export interface QrTableSession {
  tableId: string;
  tableNo: string;
  branchId: string;
  tokenVersion: number;
  signedToken: string;
  cart: Array<{ menuItemId: string; name: string; qty: number; unitPricePaisa: number; addedByGuest: string }>;
  calls: Array<{ id: string; type: 'CALL_WAITER' | 'REQUEST_BILL'; createdAt: string; resolved: boolean }>;
  activeOrderIds: string[];
  updatedAt: string;
}

// ============================================================================
// B3: BANQUET / CATERING PROPOSALS (1-3 OPTIONS, WHATSAPP 1/2/3, OTP E-SIGN, A4/BEO)
// ============================================================================

export interface ProposalOption {
  optionNo: 1 | 2 | 3;
  tierName: string; // e.g. Silver / Gold / Platinum
  perHeadPaisa: number;
  guestCount: number;
  menuItems: string[];
  extrasPaisa: number;
  subtotalPaisa: number;
  taxPaisa: number;
  grandTotalPaisa: number;
}

export interface ProposalV2 {
  id: string;
  proposalNumber: string;
  branchId: string;
  version: number;
  clientName: string;
  clientPhone: string;
  clientEmail?: string;
  eventTitle: string;
  eventDate: string;
  venueName: string;
  validUntil: string;
  termsText: string;
  options: ProposalOption[];
  selectedOptionNo?: 1 | 2 | 3;
  awaitingConfirmOptionNo?: 1 | 2 | 3;
  publicToken: string;
  tokenRevoked: boolean;
  viewedAt?: string;
  status: 'DRAFT' | 'SENT' | 'FAILED' | 'OPTION_SELECTED' | 'SIGNED' | 'DECLINED' | 'EXPIRED';
  deliveryError?: string;
  sentAt?: string;
  signedAt?: string;
  signatureCertificate?: {
    signerName: string;
    signerPhone: string;
    otpVerifiedAt: string;
    ipAddress: string;
    contentHash: string;
    signatureHash: string;
  };
  milestone1IssuedPaisa?: number;
  timeline: Array<{ at: string; event: string; detail: string }>;
  createdAt: string;
}

// ============================================================================
// B4: SENDQON WEBHOOK-FED MESSAGES INBOX
// ============================================================================

export interface SendqonConversation {
  id: string;
  customerPhone: string;
  customerName?: string;
  customerId?: string;
  status: 'OPEN' | 'PENDING' | 'RESOLVED';
  assignedStaffId?: string;
  optedOut: boolean;
  lastInboundAt?: string;
  wabaWindowExpiresAt?: string;
  unreadCount: number;
  internalNotes: Array<{ id: string; staffId: string; note: string; createdAt: string }>;
  updatedAt: string;
}

export interface SendqonMessage {
  id: string;
  conversationId: string;
  providerMessageId?: string;
  direction: 'INBOUND' | 'OUTBOUND';
  body: string;
  mediaUrl?: string;
  deliveryStatus: 'QUEUED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';
  failureReason?: string;
  sentByStaffId?: string;
  isMarketing?: boolean;
  createdAt: string;
}

// ============================================================================
// A4 / D4: SECURE GIFT CARDS (CRYPTO CODE + HASHED PIN + PARTIAL REDEEM + GL 2305)
// ============================================================================

export interface SecureGiftCard {
  id: string;
  code: string; // Crypto-random, non-guessable (e.g. ZBGC-XXXX-XXXX-XXXX)
  pinSalt: string;
  pinHash: string;
  branchId: string;
  buyerName?: string;
  buyerPhone?: string;
  recipientName: string;
  recipientPhone?: string;
  recipientEmail?: string;
  initialAmountPaisa: number;
  balancePaisa: number;
  status: 'ACTIVE' | 'FROZEN' | 'VOIDED' | 'EXPIRED';
  expiresAt?: string; // Undefined under default NO_EXPIRY policy
  qrPayload: string;
  transactions: Array<{
    id: string;
    type: 'ISSUE' | 'REDEEM' | 'RELOAD' | 'FREEZE' | 'VOID';
    amountPaisa: number;
    orderId?: string;
    journalEntryId?: string;
    at: string;
  }>;
  createdAt: string;
}

export interface PhaseBPipelineState {
  schemaVersion: number;
  deliverySettings: Record<string, BranchDeliverySettings>;
  deliveryZones: DeliveryZone[];
  riderCashLedger: RiderCashLedgerEntry[];
  cashEventsV2: CashEventV2[];
  storefront: StorefrontSettings;
  guestAccounts: GuestAccount[];
  pendingOtps: PendingOtpRecord[];
  unifiedOrders: UnifiedOrderRecord[];
  qrSessions: Record<string, QrTableSession>;
  proposalsV2: ProposalV2[];
  conversations: SendqonConversation[];
  messages: SendqonMessage[];
  staffInboxTasks: Array<{ id: string; source: string; phone: string; message: string; proposalId?: string; createdAt: string; resolved: boolean }>;
  giftCards: SecureGiftCard[];
  orderSeq: number;
  proposalSeq: number;
}

const phaseBStore = new DurableTenantStore<PhaseBPipelineState>('phase_b_pipeline', 500, 1);

const QR_HMAC_SECRET = process.env.QR_TOKEN_SECRET || 'zillbill-qr-hmac-v1-secret';

export function getPhaseBState(tenantId: string): PhaseBPipelineState {
  let state = phaseBStore.get(tenantId);
  if (!state) {
    // Phase A1: Completely empty fresh state — NO seeded Lahore zones, NO fake proposals, NO fake gift cards
    state = {
      schemaVersion: 1,
      deliverySettings: {},
      deliveryZones: [],
      riderCashLedger: [],
      cashEventsV2: [],
      storefront: {
        slug: tenantId.toLowerCase().replace(/[^a-z0-9-]/g, '-'),
        brandName: '',
        primaryColor: '#0f172a',
        acceptanceMode: 'MANUAL_ACCEPT',
        deliveryEnabled: false,
        pickupEnabled: false,
        dineInQrEnabled: false,
        taxRateBps: 0, // Strictly 0 unless fiscal plugin configures a rate
        taxAuthority: 'NONE',
        hiddenMenuItemIds: [],
      },
      guestAccounts: [],
      pendingOtps: [],
      unifiedOrders: [],
      qrSessions: {},
      proposalsV2: [],
      conversations: [],
      messages: [],
      staffInboxTasks: [],
      giftCards: [],
      orderSeq: 1000,
      proposalSeq: 0,
    };
    phaseBStore.set(tenantId, state);
    state = phaseBStore.get(tenantId)!;
  }
  return state;
}

// ============================================================================
// B1 FUNCTIONS: DELIVERY SETTINGS, ZONES, SERVER QUOTE ENGINE, RIDER LEDGER
// ============================================================================

export function upsertBranchDeliverySettings(
  tenantId: string,
  branchId: string,
  patch: Partial<BranchDeliverySettings>
): BranchDeliverySettings {
  const state = getPhaseBState(tenantId);
  const existing: BranchDeliverySettings = state.deliverySettings[branchId] || {
    branchId,
    serviceHoursStart: '11:00',
    serviceHoursEnd: '23:59',
    defaultPrepMinutes: 20,
    peakSurchargePaisa: 0,
    peakSurchargeActive: false,
    houseFeeSplitPct: 70,
    maxActiveOrdersPerSlot: 25,
    throttleEnabled: false,
    riderCodLimitPaisa: 1_500_000,
    requireDeliveryProof: false,
    autoAssignEnabled: false,
  };
  const updated = { ...existing, ...patch, branchId };
  state.deliverySettings[branchId] = updated;
  return updated;
}

export function upsertDeliveryZone(
  tenantId: string,
  input: Omit<DeliveryZone, 'id' | 'createdAt'> & { id?: string }
): DeliveryZone {
  const state = getPhaseBState(tenantId);
  if (!input.zoneName?.trim()) throw new Error('Zone name is required');
  if (input.feePaisa < 0 || input.minOrderPaisa < 0) throw new Error('Fee and min order cannot be negative');
  input = {
    ...input,
    zoneName: input.zoneName.trim().slice(0, 120),
    area: input.area?.trim() ? input.area.trim().slice(0, 300) : undefined,
    feePaisa: Math.round(Number(input.feePaisa) || 0),
    minOrderPaisa: Math.round(Number(input.minOrderPaisa) || 0),
    freeAbovePaisa: input.freeAbovePaisa ? Math.max(0, Math.round(Number(input.freeAbovePaisa))) : undefined,
    baseEtaMinutes: Math.min(240, Math.max(1, Math.round(Number(input.baseEtaMinutes) || 30))),
    pin:
      input.pin && Number.isFinite(input.pin.lat) && Number.isFinite(input.pin.lng) &&
      Math.abs(input.pin.lat) <= 90 && Math.abs(input.pin.lng) <= 180
        ? { lat: Number(input.pin.lat), lng: Number(input.pin.lng) }
        : undefined,
  };
  if (input.id) {
    const idx = state.deliveryZones.findIndex((z) => z.id === input.id);
    if (idx >= 0) {
      state.deliveryZones[idx] = { ...state.deliveryZones[idx], ...input };
      return state.deliveryZones[idx];
    }
  }
  const zone: DeliveryZone = {
    ...input,
    id: `dz-${crypto.randomUUID().slice(0, 10)}`,
    branchId: input.branchId || 'HQ',
    zoneName: input.zoneName.trim(),
    createdAt: new Date().toISOString(),
  };
  state.deliveryZones.push(zone);
  return zone;
}

export function deleteDeliveryZone(tenantId: string, zoneId: string): boolean {
  const state = getPhaseBState(tenantId);
  const before = state.deliveryZones.length;
  state.deliveryZones = state.deliveryZones.filter((z) => z.id !== zoneId);
  return state.deliveryZones.length < before;
}

export function computeDeliveryQuote(
  tenantId: string,
  input: {
    branchId: string;
    zoneId?: string;
    areaName?: string;
    distanceKm?: number;
    subtotalPaisa: number;
    clientSuppliedFeePaisa?: number; // Explicitly IGNORED by server quote engine
  }
): DeliveryQuoteResult {
  const state = getPhaseBState(tenantId);
  const branchZones = state.deliveryZones.filter((z) => z.branchId === (input.branchId || 'HQ') && z.isActive);
  if (branchZones.length === 0) {
    return {
      serviceable: false,
      reason: 'No active delivery zones configured for this branch.',
      subtotalPaisa: input.subtotalPaisa,
      baseFeePaisa: 0,
      peakSurchargePaisa: 0,
      deliveryFeePaisa: 0,
      freeDeliveryApplied: false,
      etaMinutes: 0,
      promisedAtIso: new Date().toISOString(),
    };
  }

  let matched: DeliveryZone | undefined;
  if (input.zoneId) {
    matched = branchZones.find((z) => z.id === input.zoneId);
  }
  if (!matched && input.areaName) {
    const q = input.areaName.trim().toLowerCase();
    matched = branchZones.find((z) => z.zoneType === 'NAMED_AREA' && z.zoneName.toLowerCase() === q);
  }
  if (!matched && typeof input.distanceKm === 'number') {
    matched = branchZones.find(
      (z) =>
        z.zoneType === 'RADIUS_TIER' &&
        (z.minRadiusKm === undefined || input.distanceKm! >= z.minRadiusKm) &&
        (z.maxRadiusKm === undefined || input.distanceKm! <= z.maxRadiusKm)
    );
  }

  if (!matched) {
    return {
      serviceable: false,
      reason: 'Address/distance is outside configured delivery zones.',
      distanceKm: input.distanceKm,
      subtotalPaisa: input.subtotalPaisa,
      baseFeePaisa: 0,
      peakSurchargePaisa: 0,
      deliveryFeePaisa: 0,
      freeDeliveryApplied: false,
      etaMinutes: 0,
      promisedAtIso: new Date().toISOString(),
    };
  }

  if (input.subtotalPaisa < matched.minOrderPaisa) {
    return {
      serviceable: false,
      reason: `Minimum order for ${matched.zoneName} is Rs ${(matched.minOrderPaisa / 100).toFixed(0)}.`,
      zoneId: matched.id,
      zoneName: matched.zoneName,
      distanceKm: input.distanceKm,
      subtotalPaisa: input.subtotalPaisa,
      baseFeePaisa: matched.feePaisa,
      peakSurchargePaisa: 0,
      deliveryFeePaisa: matched.feePaisa,
      freeDeliveryApplied: false,
      etaMinutes: matched.baseEtaMinutes,
      promisedAtIso: new Date(Date.now() + matched.baseEtaMinutes * 60_000).toISOString(),
    };
  }

  const settings = state.deliverySettings[input.branchId || 'HQ'];
  const peak = settings?.peakSurchargeActive ? settings.peakSurchargePaisa : 0;
  const freeApplied = Boolean(matched.freeAbovePaisa && input.subtotalPaisa >= matched.freeAbovePaisa);
  const deliveryFeePaisa = freeApplied ? 0 : matched.feePaisa + peak;
  const etaMinutes = (settings?.defaultPrepMinutes ?? 15) + matched.baseEtaMinutes;

  return {
    serviceable: true,
    zoneId: matched.id,
    zoneName: matched.zoneName,
    distanceKm: input.distanceKm,
    subtotalPaisa: input.subtotalPaisa,
    baseFeePaisa: matched.feePaisa,
    peakSurchargePaisa: freeApplied ? 0 : peak,
    deliveryFeePaisa,
    freeDeliveryApplied: freeApplied,
    etaMinutes,
    promisedAtIso: new Date(Date.now() + etaMinutes * 60_000).toISOString(),
  };
}

export function recordRiderCashEvent(
  tenantId: string,
  input: {
    branchId: string;
    riderId: string;
    riderName: string;
    eventType: RiderCashEventType;
    amountPaisa: number;
    countedCashPaisa?: number; // For blind SETTLE
    orderId?: string;
    givenByStaffId?: string;
    takenByStaffId?: string;
    approvedByStaffId?: string;
    reason?: string;
    sourceAccountCode?: '1001' | '1002';
  }
): RiderCashLedgerEntry {
  const state = getPhaseBState(tenantId);
  const branchId = input.branchId || 'HQ';
  let variancePaisa = 0;
  let journalEntryId: string | undefined;

  if (input.eventType === 'FLOAT_ISSUE') {
    if (!input.givenByStaffId) throw new Error('givenByStaffId is required to issue rider float');
    const jrn = postJournal(tenantId, {
      ref: `RFLT-${input.riderId.slice(-4)}-${Date.now().toString().slice(-4)}`,
      branchId,
      sourceModule: 'RiderCashLedger',
      description: `Rider float issued to ${input.riderName} by ${input.givenByStaffId}`,
      createdBy: input.givenByStaffId,
      lines: [
        { accountCode: '1106', debitPaisa: input.amountPaisa, branchId, partyType: 'RIDER', partyId: input.riderId },
        { accountCode: input.sourceAccountCode || '1001', creditPaisa: input.amountPaisa, branchId },
      ],
    });
    journalEntryId = jrn.id;
  } else if (input.eventType === 'SETTLE') {
    const balance = getRiderCashBalance(tenantId, input.riderId);
    const expectedCod = balance.codHeldPaisa;
    const counted = input.countedCashPaisa ?? input.amountPaisa;
    variancePaisa = counted - expectedCod;
    if (variancePaisa !== 0 && !input.reason?.trim()) {
      throw new Error('Variance reason is required when counted cash differs from expected COD');
    }
    const lines: Array<{ accountCode: string; debitPaisa?: number; creditPaisa?: number; branchId: string; partyType?: 'RIDER'; partyId?: string }> = [];
    if (counted > 0) lines.push({ accountCode: '1001', debitPaisa: counted, branchId });
    if (variancePaisa < 0) lines.push({ accountCode: '6601', debitPaisa: Math.abs(variancePaisa), branchId });
    if (expectedCod > 0) lines.push({ accountCode: '1105', creditPaisa: expectedCod, branchId, partyType: 'RIDER', partyId: input.riderId });
    if (variancePaisa > 0) lines.push({ accountCode: '4090', creditPaisa: variancePaisa, branchId });
    if (lines.length >= 2) {
      const jrn = postJournal(tenantId, {
        ref: `RSET-${input.riderId.slice(-4)}-${Date.now().toString().slice(-4)}`,
        branchId,
        sourceModule: 'RiderCashLedger',
        description: `Rider ${input.riderName} blind COD settlement${input.reason ? `: ${input.reason}` : ''}`,
        createdBy: input.takenByStaffId || 'cashier',
        lines,
      });
      journalEntryId = jrn.id;
    }
  } else if (input.eventType === 'FLOAT_RETURN') {
    const jrn = postJournal(tenantId, {
      ref: `RFRT-${input.riderId.slice(-4)}-${Date.now().toString().slice(-4)}`,
      branchId,
      sourceModule: 'RiderCashLedger',
      description: `Rider ${input.riderName} float returned`,
      createdBy: input.takenByStaffId || 'cashier',
      lines: [
        { accountCode: input.sourceAccountCode || '1001', debitPaisa: input.amountPaisa, branchId },
        { accountCode: '1106', creditPaisa: input.amountPaisa, branchId, partyType: 'RIDER', partyId: input.riderId },
      ],
    });
    journalEntryId = jrn.id;
  }

  const entry: RiderCashLedgerEntry = {
    id: `rcl-${crypto.randomUUID().slice(0, 10)}`,
    branchId,
    riderId: input.riderId,
    riderName: input.riderName,
    eventType: input.eventType,
    amountPaisa: Math.round(input.amountPaisa),
    variancePaisa,
    orderId: input.orderId,
    givenByStaffId: input.givenByStaffId,
    takenByStaffId: input.takenByStaffId,
    approvedByStaffId: input.approvedByStaffId,
    reason: input.reason,
    journalEntryId,
    createdAt: new Date().toISOString(),
  };
  state.riderCashLedger.push(entry);
  return entry;
}

export function getRiderCashBalance(tenantId: string, riderId: string) {
  const state = getPhaseBState(tenantId);
  let floatHeldPaisa = 0;
  let codHeldPaisa = 0;
  let carriedFloatPaisa = 0;

  for (const e of state.riderCashLedger) {
    if (e.riderId !== riderId) continue;
    if (e.eventType === 'FLOAT_ISSUE') floatHeldPaisa += e.amountPaisa;
    else if (e.eventType === 'FLOAT_RETURN') floatHeldPaisa = Math.max(0, floatHeldPaisa - e.amountPaisa);
    else if (e.eventType === 'FLOAT_CARRY') {
      carriedFloatPaisa += e.amountPaisa;
      floatHeldPaisa = Math.max(0, floatHeldPaisa - e.amountPaisa);
    } else if (e.eventType === 'COD_COLLECTED') codHeldPaisa += e.amountPaisa;
    else if (e.eventType === 'SETTLE') codHeldPaisa = 0;
  }

  // Close-Z is NEVER deadlocked once COD is settled and float is either returned or carried forward!
  const blocksCloseZ = codHeldPaisa > 0 || floatHeldPaisa > 0;
  return { riderId, floatHeldPaisa, carriedFloatPaisa, codHeldPaisa, blocksCloseZ };
}

export function recordCashEventV2(
  tenantId: string,
  input: Omit<CashEventV2, 'id' | 'journalEntryId' | 'createdAt' | 'glAccountCode'> & { glAccountCode?: string }
): CashEventV2 {
  const state = getPhaseBState(tenantId);
  if (!input.takenByStaffId || !input.givenByStaffId) {
    throw new Error('Both takenByStaffId and givenByStaffId are required (fail closed; no invented fallback staff)');
  }
  const catMap: Record<string, string> = {
    SAFE_DROP: '1002',
    PETTY_TRANSFER: '1003',
    OWNER_DEPOSIT: '3001',
    MANDI_BUY: '1301',
    RENT: '6201',
    UTILITIES: '6202',
    REPAIRS: '6203',
    MISC: '6901',
  };
  const glCode = input.glAccountCode || catMap[input.categoryCode] || catMap[input.eventType] || '6901';
  const isInflow = input.eventType === 'PAY_IN' || input.eventType === 'OWNER_DEPOSIT';
  const jrn = postJournal(tenantId, {
    ref: `CE2-${Date.now().toString().slice(-6)}`,
    branchId: input.branchId || 'HQ',
    sourceModule: 'CashEventV2',
    description: `${input.eventType}: ${input.reason} (taken: ${input.takenByStaffId}, given: ${input.givenByStaffId})`,
    createdBy: input.givenByStaffId,
    approvedBy: input.approvedByStaffId,
    attachmentUrl: input.voucherUrl,
    lines: isInflow
      ? [
          { accountCode: '1001', debitPaisa: input.amountPaisa, branchId: input.branchId },
          { accountCode: glCode, creditPaisa: input.amountPaisa, branchId: input.branchId },
        ]
      : [
          { accountCode: glCode, debitPaisa: input.amountPaisa, branchId: input.branchId },
          { accountCode: '1001', creditPaisa: input.amountPaisa, branchId: input.branchId },
        ],
  });

  const rec: CashEventV2 = {
    id: `ce2-${crypto.randomUUID().slice(0, 10)}`,
    branchId: input.branchId || 'HQ',
    shiftId: input.shiftId,
    eventType: input.eventType,
    categoryCode: input.categoryCode,
    glAccountCode: glCode,
    amountPaisa: Math.round(input.amountPaisa),
    takenByStaffId: input.takenByStaffId,
    givenByStaffId: input.givenByStaffId,
    approvedByStaffId: input.approvedByStaffId,
    reason: input.reason.trim(),
    voucherUrl: input.voucherUrl,
    journalEntryId: jrn.id,
    createdAt: new Date().toISOString(),
  };
  state.cashEventsV2.push(rec);
  return rec;
}

// ============================================================================
// B2 FUNCTIONS: PUBLIC STOREFRONT, PHONE-OTP ACCOUNT, QR TOKENS, UNIFIED ORDERS
// ============================================================================

export function signQrTableToken(tenantId: string, tableId: string, tokenVersion: number): string {
  const payload = `${tenantId}:${tableId}:v${tokenVersion}`;
  const sig = crypto.createHmac('sha256', QR_HMAC_SECRET).update(payload).digest('hex').slice(0, 16);
  return Buffer.from(`${payload}:${sig}`).toString('base64url');
}

export function verifyQrTableToken(token: string): { valid: boolean; tenantId?: string; tableId?: string; tokenVersion?: number } {
  try {
    const raw = Buffer.from(token, 'base64url').toString('utf8');
    const [tenantId, tableId, verStr, sig] = raw.split(':');
    if (!tenantId || !tableId || !verStr?.startsWith('v') || !sig) return { valid: false };
    const tokenVersion = Number(verStr.slice(1));
    const expected = crypto
      .createHmac('sha256', QR_HMAC_SECRET)
      .update(`${tenantId}:${tableId}:v${tokenVersion}`)
      .digest('hex')
      .slice(0, 16);
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return { valid: false };
    const state = getPhaseBState(tenantId);
    const session = state.qrSessions[tableId];
    if (session && session.tokenVersion !== tokenVersion) return { valid: false };
    return { valid: true, tenantId, tableId, tokenVersion };
  } catch {
    return { valid: false };
  }
}

export function issueOrRotateQrTableSession(tenantId: string, branchId: string, tableId: string, tableNo: string): QrTableSession {
  const state = getPhaseBState(tenantId);
  const prev = state.qrSessions[tableId];
  const nextVersion = (prev?.tokenVersion || 0) + 1;
  const session: QrTableSession = {
    tableId,
    tableNo,
    branchId: branchId || 'HQ',
    tokenVersion: nextVersion,
    signedToken: signQrTableToken(tenantId, tableId, nextVersion),
    cart: prev?.cart || [],
    calls: prev?.calls || [],
    activeOrderIds: prev?.activeOrderIds || [],
    updatedAt: new Date().toISOString(),
  };
  state.qrSessions[tableId] = session;
  return session;
}

export function requestPhoneOtp(
  tenantId: string,
  phone: string,
  purpose: 'STORE_LOGIN' | 'PROPOSAL_ESIGN',
  refId?: string
): { expiresAtIso: string; devTestCode?: string } {
  const state = getPhaseBState(tenantId);
  const cleanPhone = phone.replace(/\s+/g, '');
  const code = String(crypto.randomInt(100000, 999999));
  const codeHash = crypto.createHash('sha256').update(`${cleanPhone}:${code}`).digest('hex');
  const expiresAtMs = Date.now() + 10 * 60_000;
  state.pendingOtps = state.pendingOtps.filter((o) => !(o.phone === cleanPhone && o.purpose === purpose));
  state.pendingOtps.push({ phone: cleanPhone, codeHash, expiresAtMs, purpose, refId });
  const isTest = Boolean(process.env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT);
  return { expiresAtIso: new Date(expiresAtMs).toISOString(), ...(isTest ? { devTestCode: code } : {}) };
}

export function verifyPhoneOtp(
  tenantId: string,
  phone: string,
  code: string,
  purpose: 'STORE_LOGIN' | 'PROPOSAL_ESIGN',
  customerName?: string
): { verified: boolean; account?: GuestAccount } {
  const state = getPhaseBState(tenantId);
  const cleanPhone = phone.replace(/\s+/g, '');
  const rec = state.pendingOtps.find((o) => o.phone === cleanPhone && o.purpose === purpose);
  if (!rec || rec.expiresAtMs < Date.now()) return { verified: false };
  const candidate = crypto.createHash('sha256').update(`${cleanPhone}:${code.trim()}`).digest('hex');
  if (candidate !== rec.codeHash) return { verified: false };
  state.pendingOtps = state.pendingOtps.filter((o) => o !== rec);

  if (purpose === 'STORE_LOGIN') {
    let acc = state.guestAccounts.find((g) => g.phone === cleanPhone);
    if (!acc) {
      acc = {
        id: `guest-${crypto.randomUUID().slice(0, 10)}`,
        phone: cleanPhone,
        name: customerName?.trim() || cleanPhone,
        verifiedAt: new Date().toISOString(),
        savedAddresses: [],
        loyaltyPoints: 0,
        orderIds: [],
      };
      state.guestAccounts.push(acc);
    }
    // Link any prior guest-checkout orders placed with this phone
    for (const ord of state.unifiedOrders) {
      if (ord.customerPhone === cleanPhone && !acc.orderIds.includes(ord.id)) {
        acc.orderIds.push(ord.id);
      }
    }
    return { verified: true, account: acc };
  }
  return { verified: true };
}

export function placeUnifiedPublicOrder(
  tenantId: string,
  input: {
    branchId: string;
    channel: 'WEB_STORE' | 'QR_TABLE' | 'CALL_CENTRE';
    fulfillmentType: 'DELIVERY' | 'PICKUP' | 'DINE_IN';
    tableNo?: string;
    customerPhone?: string;
    customerName?: string;
    deliveryAddress?: string;
    deliveryZoneId?: string;
    distanceKm?: number;
    items: UnifiedOrderRecord['items'];
    paymentMethod: UnifiedOrderRecord['paymentMethod'];
    recipeCostPaisa?: number | null;
  }
): UnifiedOrderRecord {
  const state = getPhaseBState(tenantId);
  if (!input.items?.length) throw new Error('Order must contain at least one item');
  // Storefront starts disabled/manual: a channel only accepts orders once
  // the tenant explicitly enables it in storefront settings.
  if (input.fulfillmentType === 'DELIVERY' && !state.storefront.deliveryEnabled) {
    throw new Error('Delivery is currently disabled for this storefront');
  }
  if (input.fulfillmentType === 'PICKUP' && !state.storefront.pickupEnabled) {
    throw new Error('Pickup is currently disabled for this storefront');
  }
  if (input.fulfillmentType === 'DINE_IN' && !state.storefront.dineInQrEnabled) {
    throw new Error('Dine-in QR ordering is currently disabled for this storefront');
  }

  const subtotalPaisa = input.items.reduce((s, i) => s + i.qty * i.unitPricePaisa, 0);
  const discountPaisa = input.items.reduce((s, i) => s + (i.discountPaisa || 0), 0);
  let deliveryFeePaisa = 0;

  if (input.fulfillmentType === 'DELIVERY') {
    const quote = computeDeliveryQuote(tenantId, {
      branchId: input.branchId || 'HQ',
      zoneId: input.deliveryZoneId,
      distanceKm: input.distanceKm,
      subtotalPaisa: subtotalPaisa - discountPaisa,
    });
    if (!quote.serviceable) {
      throw new Error(quote.reason || 'Delivery location is not serviceable');
    }
    deliveryFeePaisa = quote.deliveryFeePaisa;
  }

  // Tax strictly from fiscal plugin config; 0 if unconfigured
  const taxablePaisa = Math.max(0, subtotalPaisa - discountPaisa);
  const taxPaisa =
    state.storefront.taxRateBps > 0 ? Math.round((taxablePaisa * state.storefront.taxRateBps) / 10_000) : 0;
  const grandTotalPaisa = taxablePaisa + deliveryFeePaisa + taxPaisa;

  state.orderSeq += 1;
  const orderId = `uord-${crypto.randomUUID().slice(0, 10)}`;
  const orderNumber = `${input.channel === 'QR_TABLE' ? 'QR' : 'WEB'}-${state.orderSeq}`;
  const trackingCode = crypto.randomBytes(4).toString('hex').toUpperCase();

  // Post directly into core GL engine (unifies Web/QR/Call-Centre with POS ledger!)
  const tenderMethod =
    input.paymentMethod === 'COD'
      ? 'RIDER_COD'
      : input.paymentMethod === 'PREPAID_CARD'
        ? 'CARD'
        : input.paymentMethod === 'GATEWAY'
          ? 'GATEWAY'
          : input.paymentMethod === 'GIFT_CARD'
            ? 'GIFT_CARD'
            : 'CASH';

  const { saleEntry } = postSaleAndCogsJournal(tenantId, {
    orderId,
    orderNumber,
    branchId: input.branchId || 'HQ',
    channel: input.channel,
    actor: input.customerName || input.customerPhone || 'System',
    grossFoodPaisa: subtotalPaisa,
    deliveryFeePaisa,
    discountPaisa,
    taxPaisa,
    taxAuthority: state.storefront.taxAuthority,
    tenders: [{ method: tenderMethod, amountPaisa: grandTotalPaisa }],
    recipeCostPaisa: input.recipeCostPaisa,
  });

  const order: UnifiedOrderRecord = {
    id: orderId,
    orderNumber,
    trackingCode,
    branchId: input.branchId || 'HQ',
    channel: input.channel,
    fulfillmentType: input.fulfillmentType,
    tableNo: input.tableNo,
    customerPhone: input.customerPhone?.replace(/\s+/g, ''),
    customerName: input.customerName,
    deliveryAddress: input.deliveryAddress,
    deliveryZoneId: input.deliveryZoneId,
    items: input.items,
    subtotalPaisa,
    discountPaisa,
    deliveryFeePaisa,
    taxPaisa,
    grandTotalPaisa,
    paymentMethod: input.paymentMethod,
    paymentStatus: input.paymentMethod === 'COD' ? 'UNPAID' : 'PAID',
    kdsStatus: 'QUEUED',
    journalEntryId: saleEntry.id,
    createdAt: new Date().toISOString(),
  };

  state.unifiedOrders.push(order);

  // Link to verified guest account if phone matches
  if (order.customerPhone) {
    const acc = state.guestAccounts.find((g) => g.phone === order.customerPhone);
    if (acc) acc.orderIds.push(order.id);
  }
  return order;
}

// ============================================================================
// B3 FUNCTIONS: PROPOSALS V2 (1-3 OPTIONS, WHATSAPP 1/2/3, CUSTOMER OTP E-SIGN, A4/BEO)
// ============================================================================

export function createProposalV2(
  tenantId: string,
  input: {
    branchId?: string;
    clientName: string;
    clientPhone: string;
    clientEmail?: string;
    eventTitle: string;
    eventDate: string;
    venueName: string;
    validUntil: string;
    termsText: string;
    taxRateBps?: number; // Strictly from fiscal plugin; 0 default
    options: Array<{ tierName: string; perHeadPaisa: number; guestCount: number; menuItems: string[]; extrasPaisa?: number }>;
  }
): ProposalV2 {
  const state = getPhaseBState(tenantId);
  if (!input.clientName?.trim() || !input.clientPhone?.trim()) {
    throw new Error('Client name and phone are required');
  }
  if (!input.options?.length || input.options.length > 3) {
    throw new Error('Proposal must have between 1 and 3 options');
  }
  const taxBps = Math.max(0, input.taxRateBps ?? state.storefront.taxRateBps ?? 0);
  const builtOptions: ProposalOption[] = input.options.map((o, idx) => {
    const subtotal = o.perHeadPaisa * o.guestCount + (o.extrasPaisa || 0);
    const tax = taxBps > 0 ? Math.round((subtotal * taxBps) / 10_000) : 0;
    return {
      optionNo: (idx + 1) as 1 | 2 | 3,
      tierName: o.tierName,
      perHeadPaisa: o.perHeadPaisa,
      guestCount: o.guestCount,
      menuItems: o.menuItems,
      extrasPaisa: o.extrasPaisa || 0,
      subtotalPaisa: subtotal,
      taxPaisa: tax,
      grandTotalPaisa: subtotal + tax,
    };
  });

  state.proposalSeq += 1;
  const nowIso = new Date().toISOString();
  const proposal: ProposalV2 = {
    id: `prop2-${crypto.randomUUID().slice(0, 10)}`,
    proposalNumber: `PROP-${new Date().getFullYear()}-${String(state.proposalSeq).padStart(4, '0')}`,
    branchId: input.branchId || 'HQ',
    version: 1,
    clientName: input.clientName.trim(),
    clientPhone: input.clientPhone.replace(/\s+/g, ''),
    clientEmail: input.clientEmail,
    eventTitle: input.eventTitle.trim(),
    eventDate: input.eventDate,
    venueName: input.venueName.trim(),
    validUntil: input.validUntil,
    termsText: input.termsText.trim(),
    options: builtOptions,
    publicToken: crypto.randomBytes(16).toString('hex'),
    tokenRevoked: false,
    status: 'DRAFT',
    timeline: [{ at: nowIso, event: 'CREATED', detail: `Created with ${builtOptions.length} options` }],
    createdAt: nowIso,
  };
  state.proposalsV2.push(proposal);
  return proposal;
}

export function markProposalDispatchResult(
  tenantId: string,
  proposalId: string,
  sendqonSucceeded: boolean,
  failureReason?: string
): ProposalV2 {
  const state = getPhaseBState(tenantId);
  const prop = state.proposalsV2.find((p) => p.id === proposalId);
  if (!prop) throw new Error('Proposal not found');
  const nowIso = new Date().toISOString();
  if (sendqonSucceeded) {
    prop.status = 'SENT';
    prop.sentAt = nowIso;
    prop.deliveryError = undefined;
    prop.timeline.push({ at: nowIso, event: 'SENT_WHATSAPP', detail: 'Sent PDF + numbered options (1/2/3 · 0 decline)' });
  } else {
    prop.status = 'FAILED';
    prop.deliveryError = failureReason || 'WhatsApp provider unavailable';
    prop.timeline.push({ at: nowIso, event: 'SEND_FAILED', detail: prop.deliveryError });
  }
  return prop;
}

export function handleProposalWhatsAppReply(
  tenantId: string,
  clientPhone: string,
  replyText: string
): { action: string; replyToSend?: string; proposal?: ProposalV2 } {
  const state = getPhaseBState(tenantId);
  const cleanPhone = clientPhone.replace(/\s+/g, '');
  const prop = [...state.proposalsV2]
    .reverse()
    .find((p) => p.clientPhone === cleanPhone && (p.status === 'SENT' || p.status === 'OPTION_SELECTED'));
  if (!prop) return { action: 'NO_ACTIVE_PROPOSAL' };

  const text = replyText.trim().toUpperCase();
  const nowIso = new Date().toISOString();

  if (text === '0' || text === 'DECLINE') {
    prop.status = 'DECLINED';
    prop.timeline.push({ at: nowIso, event: 'DECLINED_WHATSAPP', detail: 'Client replied 0 to decline' });
    return { action: 'DECLINED', replyToSend: `Proposal ${prop.proposalNumber} has been marked declined.`, proposal: prop };
  }

  if (text === '1' || text === '2' || text === '3') {
    const optNo = Number(text) as 1 | 2 | 3;
    const opt = prop.options.find((o) => o.optionNo === optNo);
    if (!opt) {
      return { action: 'INVALID_OPTION', replyToSend: `Please reply 1-${prop.options.length} or 0 to decline.`, proposal: prop };
    }
    prop.awaitingConfirmOptionNo = optNo;
    prop.timeline.push({ at: nowIso, event: 'OPTION_PICKED', detail: `Client picked Option ${optNo} (${opt.tierName})` });
    return {
      action: 'AWAITING_CONFIRM',
      replyToSend: `You selected Option ${optNo}: ${opt.tierName} (PKR ${(opt.grandTotalPaisa / 100).toLocaleString()}). Reply YES to receive your e-sign link.`,
      proposal: prop,
    };
  }

  if (text === 'YES' && prop.awaitingConfirmOptionNo) {
    prop.selectedOptionNo = prop.awaitingConfirmOptionNo;
    prop.status = 'OPTION_SELECTED';
    prop.timeline.push({ at: nowIso, event: 'OPTION_CONFIRMED', detail: `Confirmed Option ${prop.selectedOptionNo}; e-sign link sent` });
    return {
      action: 'SIGN_LINK_SENT',
      replyToSend: `Confirmed! Sign your proposal here: /proposals/public/${prop.publicToken}`,
      proposal: prop,
    };
  }

  // Free-text reply never lost -> create staff inbox task
  state.staffInboxTasks.push({
    id: `task-${crypto.randomUUID().slice(0, 8)}`,
    source: 'PROPOSAL_WHATSAPP',
    phone: cleanPhone,
    message: replyText.trim(),
    proposalId: prop.id,
    createdAt: nowIso,
    resolved: false,
  });
  prop.timeline.push({ at: nowIso, event: 'FREE_TEXT_TASK', detail: replyText.trim() });
  return { action: 'ROUTED_TO_STAFF_TASK', proposal: prop };
}

export function completeCustomerOtpProposalSign(
  tenantId: string,
  publicToken: string,
  input: { signerName: string; otpCode: string; ipAddress: string; optionNo?: 1 | 2 | 3 }
): ProposalV2 {
  const state = getPhaseBState(tenantId);
  const prop = state.proposalsV2.find((p) => p.publicToken === publicToken && !p.tokenRevoked);
  if (!prop) throw new Error('Invalid or revoked proposal link');
  if (new Date(prop.validUntil).getTime() < Date.now()) {
    prop.status = 'EXPIRED';
    throw new Error('Proposal has expired');
  }
  const otpCheck = verifyPhoneOtp(tenantId, prop.clientPhone, input.otpCode, 'PROPOSAL_ESIGN');
  if (!otpCheck.verified) {
    throw new Error('Invalid or expired customer OTP; staff cannot sign on behalf of the client');
  }

  const optNo = input.optionNo || prop.selectedOptionNo || 1;
  const opt = prop.options.find((o) => o.optionNo === optNo);
  if (!opt) throw new Error('Selected option not found');

  const nowIso = new Date().toISOString();
  const contentHash = crypto
    .createHash('sha256')
    .update(JSON.stringify({ proposalNumber: prop.proposalNumber, option: opt, terms: prop.termsText }))
    .digest('hex');
  const signatureHash = crypto
    .createHash('sha256')
    .update(`${contentHash}|${input.signerName}|${prop.clientPhone}|${input.ipAddress}|${nowIso}`)
    .digest('hex');

  prop.selectedOptionNo = optNo;
  prop.status = 'SIGNED';
  prop.signedAt = nowIso;
  prop.signatureCertificate = {
    signerName: input.signerName.trim(),
    signerPhone: prop.clientPhone,
    otpVerifiedAt: nowIso,
    ipAddress: input.ipAddress || 'unknown',
    contentHash,
    signatureHash,
  };
  prop.milestone1IssuedPaisa = Math.round(opt.grandTotalPaisa * 0.3);
  prop.timeline.push({
    at: nowIso,
    event: 'CUSTOMER_OTP_SIGNED',
    detail: `Signed by ${input.signerName} via OTP; Milestone 1 issued (PKR ${(prop.milestone1IssuedPaisa / 100).toLocaleString()})`,
  });

  // Post banquet advance receivable / recognition readiness when event completes
  void postBanquetAdvanceReliefJournal;
  return prop;
}

export function renderProposalA4Html(proposal: ProposalV2, mode: 'PROPOSAL' | 'BEO'): string {
  const selected = proposal.options.find((o) => o.optionNo === proposal.selectedOptionNo) || proposal.options[0];
  const showPrices = mode !== 'BEO';
  const rows = proposal.options
    .map(
      (o) =>
        `<tr><td>Option ${o.optionNo}: ${o.tierName}</td><td>${o.guestCount}</td><td>${o.menuItems.join(', ')}</td>${
          showPrices ? `<td>PKR ${(o.grandTotalPaisa / 100).toLocaleString()}</td>` : ''
        }</tr>`
    )
    .join('');

  return `<!doctype html><html><head><meta charset="utf-8"><title>${proposal.proposalNumber} (${mode})</title></head><body style="font-family:sans-serif;padding:24px;">
  <h1>${mode === 'BEO' ? 'Banquet Event Order (Kitchen Sheet)' : 'Event Proposal'} — ${proposal.proposalNumber}</h1>
  <p><strong>Client:</strong> ${proposal.clientName} · <strong>Event:</strong> ${proposal.eventTitle} · <strong>Date:</strong> ${proposal.eventDate} · <strong>Venue:</strong> ${proposal.venueName}</p>
  <table border="1" cellpadding="8" cellspacing="0" width="100%"><thead><tr><th>Option</th><th>Guests</th><th>Menu</th>${showPrices ? '<th>Total</th>' : ''}</tr></thead><tbody>${rows}</tbody></table>
  ${mode === 'BEO' ? `<p><strong>Selected Menu:</strong> ${selected.menuItems.join(', ')}</p>` : `<p><strong>Terms:</strong> ${proposal.termsText}</p>`}
  ${proposal.signatureCertificate ? `<p><strong>Signed By:</strong> ${proposal.signatureCertificate.signerName} · Hash: ${proposal.signatureCertificate.signatureHash.slice(0, 16)}</p>` : ''}
  </body></html>`;
}

// ============================================================================
// B4 FUNCTIONS: SENDQON WEBHOOK-FED INBOX (DEDUPE, STATUS, OPT-OUT, 24H WINDOW)
// ============================================================================

export function ingestSendqonInboundWebhook(
  tenantId: string,
  payload: { providerMessageId: string; fromPhone: string; customerName?: string; body: string; mediaUrl?: string }
): { deduplicated: boolean; conversation: SendqonConversation; message: SendqonMessage; proposalAction?: string } {
  const state = getPhaseBState(tenantId);
  const existingMsg = state.messages.find((m) => m.providerMessageId === payload.providerMessageId);
  if (existingMsg) {
    const conv = state.conversations.find((c) => c.id === existingMsg.conversationId)!;
    return { deduplicated: true, conversation: conv, message: existingMsg };
  }

  const cleanPhone = payload.fromPhone.replace(/\s+/g, '');
  const nowIso = new Date().toISOString();
  const wabaExpiry = new Date(Date.now() + 24 * 3600_000).toISOString();

  let conv = state.conversations.find((c) => c.customerPhone === cleanPhone);
  if (!conv) {
    conv = {
      id: `sqc-${crypto.randomUUID().slice(0, 10)}`,
      customerPhone: cleanPhone,
      customerName: payload.customerName,
      status: 'OPEN',
      optedOut: false,
      unreadCount: 0,
      internalNotes: [],
      updatedAt: nowIso,
    };
    state.conversations.push(conv);
  }

  const isStop = /^(STOP|UNSUBSCRIBE|OPT\s*OUT)$/i.test(payload.body.trim());
  if (isStop) conv.optedOut = true;

  conv.lastInboundAt = nowIso;
  conv.wabaWindowExpiresAt = wabaExpiry;
  conv.unreadCount += 1;
  conv.status = 'OPEN';
  conv.updatedAt = nowIso;

  const message: SendqonMessage = {
    id: `sqm-${crypto.randomUUID().slice(0, 10)}`,
    conversationId: conv.id,
    providerMessageId: payload.providerMessageId,
    direction: 'INBOUND',
    body: payload.body,
    mediaUrl: payload.mediaUrl,
    deliveryStatus: 'DELIVERED',
    createdAt: nowIso,
  };
  state.messages.push(message);

  // Check if this inbound message is a Proposal 1/2/3/YES/0 reply
  const propResult = handleProposalWhatsAppReply(tenantId, cleanPhone, payload.body);

  return { deduplicated: false, conversation: conv, message, proposalAction: propResult.action };
}

export function sendInboxReply(
  tenantId: string,
  conversationId: string,
  input: { body: string; staffId: string; isMarketing?: boolean; mediaUrl?: string }
): SendqonMessage {
  const state = getPhaseBState(tenantId);
  const conv = state.conversations.find((c) => c.id === conversationId);
  if (!conv) throw new Error('Conversation not found');
  if (input.isMarketing && conv.optedOut) {
    throw new Error('Blocked: customer has opted out of marketing messages (STOP received).');
  }
  const msg: SendqonMessage = {
    id: `sqm-${crypto.randomUUID().slice(0, 10)}`,
    conversationId: conv.id,
    providerMessageId: `out-${crypto.randomUUID().slice(0, 12)}`,
    direction: 'OUTBOUND',
    body: input.body.trim(),
    mediaUrl: input.mediaUrl,
    deliveryStatus: 'QUEUED',
    sentByStaffId: input.staffId,
    isMarketing: Boolean(input.isMarketing),
    createdAt: new Date().toISOString(),
  };
  state.messages.push(msg);
  conv.unreadCount = 0;
  conv.updatedAt = msg.createdAt;
  return msg;
}

export function updateSendqonMessageStatus(
  tenantId: string,
  providerMessageId: string,
  status: SendqonMessage['deliveryStatus'],
  failureReason?: string
): SendqonMessage | null {
  const state = getPhaseBState(tenantId);
  const msg = state.messages.find((m) => m.providerMessageId === providerMessageId);
  if (!msg) return null;
  msg.deliveryStatus = status;
  if (failureReason) msg.failureReason = failureReason;
  return msg;
}

// ============================================================================
// A4 / D4: SECURE GIFT CARDS (CRYPTO CODE + HASHED PIN + STATUS/EXPIRY ENFORCED)
// ============================================================================

function hashGiftPin(pin: string, salt: string): string {
  return crypto.scryptSync(pin, salt, 32).toString('hex');
}

export function issueSecureGiftCard(
  tenantId: string,
  input: {
    branchId?: string;
    buyerName?: string;
    buyerPhone?: string;
    recipientName: string;
    recipientPhone?: string;
    recipientEmail?: string;
    amountPaisa: number;
    paymentAccountCode?: '1001' | '1020' | '1030';
    expiresAt?: string; // Default undefined = NO_EXPIRY
    actor: string;
  }
): { card: Omit<SecureGiftCard, 'pinHash' | 'pinSalt'>; plainPinOnce: string; journalEntryId: string } {
  const state = getPhaseBState(tenantId);
  if (input.amountPaisa <= 0) throw new Error('Gift card amount must be positive');

  const randHex = crypto.randomBytes(6).toString('hex').toUpperCase();
  const code = `ZBGC-${randHex.slice(0, 4)}-${randHex.slice(4, 8)}-${randHex.slice(8, 12)}`;
  const plainPinOnce = String(crypto.randomInt(1000, 9999));
  const pinSalt = crypto.randomBytes(16).toString('hex');
  const pinHash = hashGiftPin(plainPinOnce, pinSalt);

  const jrn = postJournal(tenantId, {
    ref: `GC-${code.slice(-4)}`,
    branchId: input.branchId || 'HQ',
    sourceModule: 'GiftCards',
    sourceDocId: code,
    eventType: 'ISSUE',
    description: `Issued secure gift card ${code} for ${input.recipientName}`,
    createdBy: input.actor,
    lines: [
      { accountCode: input.paymentAccountCode || '1001', debitPaisa: input.amountPaisa, branchId: input.branchId || 'HQ' },
      { accountCode: '2305', creditPaisa: input.amountPaisa, branchId: input.branchId || 'HQ' },
    ],
  });

  const nowIso = new Date().toISOString();
  const fullCard: SecureGiftCard = {
    id: `gc-${crypto.randomUUID().slice(0, 10)}`,
    code,
    pinSalt,
    pinHash,
    branchId: input.branchId || 'HQ',
    buyerName: input.buyerName,
    buyerPhone: input.buyerPhone,
    recipientName: input.recipientName.trim(),
    recipientPhone: input.recipientPhone,
    recipientEmail: input.recipientEmail,
    initialAmountPaisa: Math.round(input.amountPaisa),
    balancePaisa: Math.round(input.amountPaisa),
    status: 'ACTIVE',
    expiresAt: input.expiresAt,
    qrPayload: `zillbill://giftcard/${code}`,
    transactions: [{ id: `gct-${crypto.randomUUID().slice(0, 8)}`, type: 'ISSUE', amountPaisa: input.amountPaisa, journalEntryId: jrn.id, at: nowIso }],
    createdAt: nowIso,
  };
  state.giftCards.push(fullCard);

  const { pinHash: _h, pinSalt: _s, ...safeCard } = fullCard;
  return { card: safeCard, plainPinOnce, journalEntryId: jrn.id };
}

export function checkGiftCardBalance(tenantId: string, code: string, pin: string) {
  const state = getPhaseBState(tenantId);
  const card = state.giftCards.find((c) => c.code === code.trim().toUpperCase());
  if (!card) throw new Error('Invalid gift card code or PIN');
  const expected = hashGiftPin(pin.trim(), card.pinSalt);
  if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(card.pinHash))) {
    throw new Error('Invalid gift card code or PIN');
  }
  const isExpired = Boolean(card.expiresAt && new Date(card.expiresAt).getTime() < Date.now());
  return {
    code: card.code,
    recipientName: card.recipientName,
    balancePaisa: card.balancePaisa,
    status: isExpired ? 'EXPIRED' : card.status,
    expiresAt: card.expiresAt,
  };
}

export function redeemSecureGiftCard(
  tenantId: string,
  input: { code: string; pin: string; amountPaisa: number; orderId: string; branchId?: string; actor: string }
) {
  const state = getPhaseBState(tenantId);
  const card = state.giftCards.find((c) => c.code === input.code.trim().toUpperCase());
  if (!card) throw new Error('Invalid gift card code or PIN');
  const expected = hashGiftPin(input.pin.trim(), card.pinSalt);
  if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(card.pinHash))) {
    throw new Error('Invalid gift card code or PIN');
  }
  if (card.status !== 'ACTIVE') {
    throw new Error(`Gift card cannot be redeemed (status: ${card.status})`);
  }
  if (card.expiresAt && new Date(card.expiresAt).getTime() < Date.now()) {
    card.status = 'EXPIRED';
    throw new Error('Gift card has expired');
  }
  if (input.amountPaisa <= 0 || input.amountPaisa > card.balancePaisa) {
    throw new Error(`Insufficient gift card balance (available: PKR ${(card.balancePaisa / 100).toFixed(2)})`);
  }

  const jrn = postJournal(tenantId, {
    ref: `GCR-${input.orderId.slice(-6)}`,
    branchId: input.branchId || card.branchId,
    sourceModule: 'GiftCards',
    sourceDocId: `${card.code}:${input.orderId}`,
    eventType: 'REDEEM',
    description: `Gift card ${card.code} partial/full redemption on ${input.orderId}`,
    createdBy: input.actor,
    lines: [
      { accountCode: '2305', debitPaisa: input.amountPaisa, branchId: input.branchId || card.branchId },
      { accountCode: '4001', creditPaisa: input.amountPaisa, branchId: input.branchId || card.branchId },
    ],
  });

  card.balancePaisa -= input.amountPaisa;
  card.transactions.push({
    id: `gct-${crypto.randomUUID().slice(0, 8)}`,
    type: 'REDEEM',
    amountPaisa: input.amountPaisa,
    orderId: input.orderId,
    journalEntryId: jrn.id,
    at: new Date().toISOString(),
  });
  return { code: card.code, redeemedPaisa: input.amountPaisa, remainingBalancePaisa: card.balancePaisa, journalEntryId: jrn.id };
}

export function setGiftCardStatus(tenantId: string, code: string, status: SecureGiftCard['status']) {
  const state = getPhaseBState(tenantId);
  const card = state.giftCards.find((c) => c.code === code.trim().toUpperCase());
  if (!card) throw new Error('Gift card not found');
  card.status = status;
  return { code: card.code, status: card.status, balancePaisa: card.balancePaisa };
}
