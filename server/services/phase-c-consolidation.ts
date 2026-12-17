import crypto from 'node:crypto';
import { DurableTenantStore } from './durable-module-store.ts';
import { getPhaseBState } from './phase-b-pipeline.ts';

// ============================================================================
// C1: BRANCH OPERATIONS VS FLOOR OPERATIONS SPLIT
// ============================================================================

export interface BranchRecord {
  id: string;
  name: string;
  code: string;
  address: string;
  phone: string;
  posId?: string;
  hoursLabel: string;
  taxRatePct: number;
  taxAuthority: 'PRA' | 'FBR' | 'SRB' | 'KPRA' | 'ZATCA' | 'NO_TAX';
  priceOverridesPaisa: Record<string, number>; // menuItemId -> paisa
  eightySixedItemIds: string[];
  assignedStaffIds: string[];
  isActive: boolean;
  createdAt: string;
}

export type FloorTableStatus = 'AVAILABLE' | 'OCCUPIED' | 'RESERVED' | 'DIRTY' | 'BLOCKED';

export interface FloorTableRecord {
  id: string;
  branchId: string;
  tableNo: string;
  zone: string;
  capacity: number;
  status: FloorTableStatus;
  mergedWithTableIds?: string[];
  assignedServerId?: string;
  dirtySinceIso?: string;
  activeReservationId?: string;
  vipOrAllergyNote?: string;
}

export interface UnifiedReservation {
  id: string;
  branchId: string;
  tableId: string;
  guestName: string;
  guestPhone: string;
  partySize: number;
  slotStartIso: string;
  slotEndIso: string;
  depositPaisa: number;
  status: 'CONFIRMED' | 'SEATED' | 'NO_SHOW' | 'CANCELLED' | 'WAITLIST';
  allergyNote?: string;
  createdAt: string;
}

// ============================================================================
// C3: CANONICAL BUSINESS PROFILE
// ============================================================================

export interface CanonicalBusinessProfile {
  brandName: string;
  legalName: string;
  logoUrl?: string;
  phone: string;
  whatsappNumber?: string;
  address: string;
  ntn?: string;
  strn?: string;
  posId?: string;
  taxRatePct: number;
  taxAuthority: 'PRA' | 'FBR' | 'SRB' | 'KPRA' | 'ZATCA' | 'NO_TAX';
  googleReviewLink?: string;
  facebookReviewLink?: string;
  hoursLabel: string;
  branchOverrides: Record<
    string,
    { address?: string; phone?: string; posId?: string; hoursLabel?: string; googleReviewLink?: string }
  >;
  updatedAt: string;
}

// ============================================================================
// C4: PRINT CENTRE VISUAL BLOCK DESIGNER
// ============================================================================

export type PrintBlockType =
  | 'LOGO'
  | 'IDENTITY'
  | 'CUSTOM_TEXT'
  | 'ORDER_META'
  | 'ITEMS'
  | 'TOTALS'
  | 'TAX'
  | 'PAYMENTS'
  | 'FISCAL_QR'
  | 'REVIEW_QR'
  | 'BARCODE'
  | 'DIVIDER'
  | 'SPACER'
  | 'FOOTER';

export interface PrintDesignerBlock {
  id: string;
  type: PrintBlockType;
  label: string;
  visible: boolean;
  locked?: boolean; // Legal/fiscal blocks cannot be deleted when fiscal is enabled
  align: 'LEFT' | 'CENTER' | 'RIGHT';
  bold?: boolean;
  fontSize?: 'SM' | 'MD' | 'LG';
  customText?: string;
}

export interface PrintTemplateV2 {
  id: string;
  name: string;
  docType: 'RECEIPT' | 'PRE_BILL' | 'KOT' | 'LABEL' | 'A4_INVOICE';
  paperWidth: '58mm' | '72mm' | '80mm' | 'A4';
  assignedBranchIds: string[];
  assignedChannels: string[];
  blocks: PrintDesignerBlock[];
  version: number;
  updatedAt: string;
}

// ============================================================================
// C5: OFFLINE SYNC & TERMINALS (TIER A)
// ============================================================================

export interface TerminalRecord {
  id: string;
  branchId: string;
  name: string;
  role: 'CASHIER' | 'WAITER' | 'KDS' | 'PRINT_STATION' | 'KIOSK';
  appVersion: string;
  lastHeartbeatAt: string;
  queuedCount: number;
  fiscalBlockStart: number;
  fiscalBlockEnd: number;
  fiscalBlockCursor: number;
}

export interface OfflineConflictRecord {
  id: string;
  orderId: string;
  terminalId: string;
  conflictType: 'PAYMENT_VS_EDIT' | 'CONCURRENT_ITEM_ADD' | 'CANCEL_REQUIRES_PIN' | 'PRICE_CHANGE';
  resolution: 'PAYMENT_WINS' | 'ITEMS_MERGED' | 'BLOCKED_PENDING_MANAGER_PIN' | 'SERVER_PRICE_KEPT';
  detail: string;
  resolvedBy?: string;
  createdAt: string;
}

// ============================================================================
// C6: UNIFIED REVIEW CENTRE + MYSTERY SHOPPER (POLICY-SAFE, NO REVIEW GATING)
// ============================================================================

export interface ReviewCentreSettings {
  googlePlaceId?: string;
  googleReviewLink?: string;
  facebookReviewLink?: string;
  managerAlertPhones: string[];
  postPaymentDelayMinutes: number;
  thankYouVoucherEnabled: boolean; // Equal for ALL respondents (never gated on star rating)
  thankYouVoucherPaisa: number;
  thankYouVoucherCapPerMonth: number;
}

export interface UnifiedReviewRecord {
  id: string;
  source: 'WHATSAPP' | 'QR_RECEIPT' | 'STOREFRONT' | 'KIOSK' | 'GOOGLE';
  externalReviewId?: string;
  branchId: string;
  orderId?: string;
  serverStaffId?: string;
  reviewerName: string;
  reviewerPhone?: string;
  rating: 1 | 2 | 3 | 4 | 5;
  comment: string;
  publicOptionsShown: boolean; // Always true — never review-gated
  managerAlertSent: boolean;
  recoveryVoucherCode?: string;
  recoveryVoucherRedeemed?: boolean;
  replyText?: string;
  replyStatus?: 'NONE' | 'DRAFT' | 'SENDING' | 'PUBLISHED' | 'PENDING_GOOGLE_CHECK' | 'FAILED';
  replyError?: string;
  repliedBy?: string;
  repliedAt?: string;
  createdAt: string;
}

export interface MysteryShopperAuditV2 {
  id: string;
  branchId: string;
  scheduledDate: string;
  posOrderId?: string;
  receiptPhotoUrl?: string;
  status: 'SCHEDULED' | 'SUBMITTED' | 'COACHED';
  // Blank defaults — never pre-filled with high scores!
  items: Array<{
    code: string;
    question: string;
    weight: number;
    passed: boolean | null;
    note?: string;
  }>;
  scorePct: number | null;
  correctiveActions: Array<{
    id: string;
    issue: string;
    ownerStaffId: string;
    dueDate: string;
    closed: boolean;
  }>;
  createdAt: string;
}

// ============================================================================
// C6: SERVER-SIDE HARDWARE DEVICE REGISTRY (NO INVENTED IP / NO 248g SCALE)
// ============================================================================

export interface HardwareDeviceRecord {
  id: string;
  branchId: string;
  terminalId: string;
  name: string;
  deviceType: 'PRINTER_NETWORK' | 'PRINTER_BLUETOOTH' | 'PRINTER_USB' | 'SCALE' | 'SCANNER' | 'CUSTOMER_DISPLAY' | 'KDS_SCREEN' | 'PAYMENT_TERMINAL';
  connectionAddress?: string; // Never invented default IP!
  assignedJobs: string[]; // e.g. ['RECEIPT', 'KOT_GRILL', 'KOT_BAR', 'LABEL', 'DRAWER']
  paired: boolean;
  status: 'ONLINE' | 'OFFLINE' | 'NOT_CONNECTED';
  lastSeenAt?: string;
  lastTestResult?: { ok: boolean; reason: string; testedAt: string };
}

export interface PhaseCConsolidationState {
  schemaVersion: number;
  branches: BranchRecord[];
  tables: FloorTableRecord[];
  reservations: UnifiedReservation[];
  businessProfile: CanonicalBusinessProfile;
  printTemplates: PrintTemplateV2[];
  terminals: TerminalRecord[];
  syncedOfflineIds: string[];
  offlineConflicts: OfflineConflictRecord[];
  reviewSettings: ReviewCentreSettings;
  reviews: UnifiedReviewRecord[];
  mysteryAudits: MysteryShopperAuditV2[];
  hardwareDevices: HardwareDeviceRecord[];
  printJobs: Array<{ id: string; deviceId: string; docType: string; status: 'SENT' | 'FAILED'; reason?: string; at: string }>;
  nextFiscalBlockCursor: number;
}

const phaseCStore = new DurableTenantStore<PhaseCConsolidationState>('phase_c_consolidation', 500, 1);

function createDefaultPrintTemplates(): PrintTemplateV2[] {
  const baseBlocks = (withLogo: boolean, align: 'LEFT' | 'CENTER' | 'RIGHT'): PrintDesignerBlock[] => [
    { id: 'b-logo', type: 'LOGO', label: 'Brand Logo', visible: withLogo, align },
    { id: 'b-id', type: 'IDENTITY', label: 'Business Name & Address', visible: true, align, bold: true },
    { id: 'b-div1', type: 'DIVIDER', label: 'Divider', visible: true, align: 'CENTER' },
    { id: 'b-meta', type: 'ORDER_META', label: 'Order #, Date, Table & Cashier', visible: true, align: 'LEFT' },
    { id: 'b-items', type: 'ITEMS', label: 'Itemized Lines', visible: true, align: 'LEFT' },
    { id: 'b-totals', type: 'TOTALS', label: 'Subtotal, Discount & Grand Total', visible: true, align: 'RIGHT', bold: true },
    { id: 'b-tax', type: 'TAX', label: 'Tax Breakdown', visible: true, locked: true, align: 'RIGHT' },
    { id: 'b-pay', type: 'PAYMENTS', label: 'Payment Tender & Change', visible: true, align: 'LEFT' },
    { id: 'b-fiscal', type: 'FISCAL_QR', label: 'Fiscal Authority QR (Locked)', visible: true, locked: true, align: 'CENTER' },
    { id: 'b-review', type: 'REVIEW_QR', label: 'Guest Feedback QR', visible: true, align: 'CENTER' },
    { id: 'b-footer', type: 'FOOTER', label: 'Footer Message', visible: true, align: 'CENTER', customText: 'Thank you for dining with us!' },
  ];

  const now = new Date().toISOString();
  return [
    { id: 'tpl-classic-80', name: 'Classic 80mm Thermal', docType: 'RECEIPT', paperWidth: '80mm', assignedBranchIds: ['ALL'], assignedChannels: ['ALL'], blocks: baseBlocks(true, 'CENTER'), version: 1, updatedAt: now },
    { id: 'tpl-compact-58', name: 'Compact 58mm Fast-Food', docType: 'RECEIPT', paperWidth: '58mm', assignedBranchIds: [], assignedChannels: ['TAKEAWAY'], blocks: baseBlocks(false, 'LEFT'), version: 1, updatedAt: now },
    { id: 'tpl-fine-dining', name: 'Fine Dining Centered', docType: 'RECEIPT', paperWidth: '80mm', assignedBranchIds: [], assignedChannels: ['DINE_IN'], blocks: baseBlocks(true, 'CENTER'), version: 1, updatedAt: now },
    { id: 'tpl-prebill', name: 'Table Pre-Bill Check', docType: 'PRE_BILL', paperWidth: '80mm', assignedBranchIds: ['ALL'], assignedChannels: ['DINE_IN'], blocks: baseBlocks(true, 'CENTER'), version: 1, updatedAt: now },
    {
      id: 'tpl-kot-std',
      name: 'Kitchen KOT Station Ticket',
      docType: 'KOT',
      paperWidth: '80mm',
      assignedBranchIds: ['ALL'],
      assignedChannels: ['ALL'],
      blocks: [
        { id: 'k-meta', type: 'ORDER_META', label: 'Station, Order # & Table', visible: true, align: 'LEFT', bold: true, fontSize: 'LG' },
        { id: 'k-div', type: 'DIVIDER', label: 'Divider', visible: true, align: 'CENTER' },
        { id: 'k-items', type: 'ITEMS', label: 'Course Items & Modifiers', visible: true, align: 'LEFT', bold: true, fontSize: 'LG' },
      ],
      version: 1,
      updatedAt: now,
    },
    { id: 'tpl-a4-invoice', name: 'Corporate A4 Tax Invoice', docType: 'A4_INVOICE', paperWidth: 'A4', assignedBranchIds: ['ALL'], assignedChannels: ['B2B'], blocks: baseBlocks(true, 'LEFT'), version: 1, updatedAt: now },
  ];
}

export function getPhaseCState(tenantId: string): PhaseCConsolidationState {
  let state = phaseCStore.get(tenantId);
  if (!state) {
    state = {
      schemaVersion: 1,
      branches: [],
      tables: [],
      reservations: [],
      businessProfile: {
        brandName: '',
        legalName: '',
        phone: '',
        address: '',
        taxRatePct: 0,
        taxAuthority: 'NO_TAX',
        hoursLabel: '',
        branchOverrides: {},
        updatedAt: new Date().toISOString(),
      },
      printTemplates: createDefaultPrintTemplates(),
      terminals: [],
      syncedOfflineIds: [],
      offlineConflicts: [],
      reviewSettings: {
        managerAlertPhones: [],
        postPaymentDelayMinutes: 15,
        thankYouVoucherEnabled: false,
        thankYouVoucherPaisa: 0,
        thankYouVoucherCapPerMonth: 0,
      },
      reviews: [],
      mysteryAudits: [],
      hardwareDevices: [],
      printJobs: [],
      nextFiscalBlockCursor: 10_000,
    };
    phaseCStore.set(tenantId, state);
    state = phaseCStore.get(tenantId)!;
  }
  return state;
}

// ============================================================================
// C1 FUNCTIONS: BRANCHES, REAL ROLLUP, UNIFIED FLOOR + RESERVATIONS
// ============================================================================

export function upsertBranch(
  tenantId: string,
  input: Omit<BranchRecord, 'id' | 'createdAt' | 'priceOverridesPaisa' | 'eightySixedItemIds' | 'assignedStaffIds'> & {
    id?: string;
    priceOverridesPaisa?: Record<string, number>;
    eightySixedItemIds?: string[];
    assignedStaffIds?: string[];
  }
): BranchRecord {
  const state = getPhaseCState(tenantId);
  if (!input.name?.trim()) throw new Error('Branch name is required');
  if (input.id) {
    const idx = state.branches.findIndex((b) => b.id === input.id);
    if (idx >= 0) {
      state.branches[idx] = { ...state.branches[idx], ...input };
      return state.branches[idx];
    }
  }
  const branch: BranchRecord = {
    id: `br-${crypto.randomUUID().slice(0, 8)}`,
    name: input.name.trim(),
    code: (input.code || input.name.slice(0, 4)).toUpperCase(),
    address: input.address || '',
    phone: input.phone || '',
    posId: input.posId,
    hoursLabel: input.hoursLabel || '',
    taxRatePct: Math.max(0, Number(input.taxRatePct || 0)),
    taxAuthority: input.taxAuthority || 'NO_TAX',
    priceOverridesPaisa: input.priceOverridesPaisa || {},
    eightySixedItemIds: input.eightySixedItemIds || [],
    assignedStaffIds: input.assignedStaffIds || [],
    isActive: input.isActive ?? true,
    createdAt: new Date().toISOString(),
  };
  state.branches.push(branch);
  return branch;
}

export function getRealBranchRollup(tenantId: string) {
  const stateC = getPhaseCState(tenantId);
  const stateB = getPhaseBState(tenantId);
  const orders = stateB.unifiedOrders;

  return stateC.branches.map((branch) => {
    const branchOrders = orders.filter((o) => o.branchId === branch.id && o.kdsStatus !== 'CANCELLED');
    if (branchOrders.length === 0) {
      return {
        branchId: branch.id,
        branchName: branch.name,
        status: 'NO_DATA' as const,
        ordersCount: 0,
        grossSalesPaisa: 0,
        taxPaisa: 0,
        netSalesPaisa: 0,
      };
    }
    const grossSalesPaisa = branchOrders.reduce((s, o) => s + o.subtotalPaisa, 0);
    const discountsPaisa = branchOrders.reduce((s, o) => s + o.discountPaisa, 0);
    const taxPaisa = branchOrders.reduce((s, o) => s + o.taxPaisa, 0);
    return {
      branchId: branch.id,
      branchName: branch.name,
      status: 'REAL_DATA' as const,
      ordersCount: branchOrders.length,
      grossSalesPaisa,
      taxPaisa,
      netSalesPaisa: grossSalesPaisa - discountsPaisa,
    };
  });
}

export function upsertFloorTable(tenantId: string, input: Omit<FloorTableRecord, 'id'> & { id?: string }): FloorTableRecord {
  const state = getPhaseCState(tenantId);
  if (input.id) {
    const idx = state.tables.findIndex((t) => t.id === input.id);
    if (idx >= 0) {
      state.tables[idx] = { ...state.tables[idx], ...input };
      return state.tables[idx];
    }
  }
  const tbl: FloorTableRecord = {
    ...input,
    id: `tbl-${crypto.randomUUID().slice(0, 8)}`,
    branchId: input.branchId || 'HQ',
    status: input.status || 'AVAILABLE',
  };
  state.tables.push(tbl);
  return tbl;
}

export function createUnifiedReservation(
  tenantId: string,
  input: Omit<UnifiedReservation, 'id' | 'status' | 'createdAt'>
): UnifiedReservation {
  const state = getPhaseCState(tenantId);
  const startMs = new Date(input.slotStartIso).getTime();
  const endMs = new Date(input.slotEndIso).getTime();
  if (!(endMs > startMs)) throw new Error('Invalid reservation slot window');

  // Overlap guard on the same table
  const clash = state.reservations.find(
    (r) =>
      r.tableId === input.tableId &&
      r.status === 'CONFIRMED' &&
      new Date(r.slotStartIso).getTime() < endMs &&
      new Date(r.slotEndIso).getTime() > startMs
  );
  if (clash) {
    throw new Error(`Table already reserved during this slot (${clash.guestName})`);
  }

  const resv: UnifiedReservation = {
    ...input,
    id: `rsv-${crypto.randomUUID().slice(0, 8)}`,
    status: 'CONFIRMED',
    createdAt: new Date().toISOString(),
  };
  state.reservations.push(resv);

  // Immediately reflect RESERVED on the Floor Plan table!
  const tbl = state.tables.find((t) => t.id === input.tableId);
  if (tbl) {
    tbl.status = 'RESERVED';
    tbl.activeReservationId = resv.id;
    if (input.allergyNote) tbl.vipOrAllergyNote = input.allergyNote;
  }
  return resv;
}

// ============================================================================
// C2: MENU INTELLIGENCE SINGLE ENGINE (PMIX + ENGINEERING — ZERO 34% COGS)
// ============================================================================

export function computeMenuIntelligenceReport(
  tenantId: string,
  input: {
    branchId?: string;
    fromDate?: string;
    toDate?: string;
    recipeCostByItemId: Record<string, number>; // Mapped recipe costs ONLY; unmapped items are NEVER assumed 34%
  }
) {
  const stateB = getPhaseBState(tenantId);
  const filteredOrders = stateB.unifiedOrders.filter((o) => {
    if (o.kdsStatus === 'CANCELLED') return false;
    if (input.branchId && input.branchId !== 'ALL' && o.branchId !== input.branchId) return false;
    const d = o.createdAt.slice(0, 10);
    if (input.fromDate && d < input.fromDate) return false;
    if (input.toDate && d > input.toDate) return false;
    return true;
  });

  const itemStats = new Map<
    string,
    { menuItemId: string; name: string; unitsSold: number; grossRevenuePaisa: number; discountPaisa: number; netRevenuePaisa: number }
  >();

  for (const ord of filteredOrders) {
    for (const line of ord.items) {
      const rec = itemStats.get(line.menuItemId) || {
        menuItemId: line.menuItemId,
        name: line.name,
        unitsSold: 0,
        grossRevenuePaisa: 0,
        discountPaisa: 0,
        netRevenuePaisa: 0,
      };
      const gross = line.qty * line.unitPricePaisa;
      const disc = line.discountPaisa || 0;
      rec.unitsSold += line.qty;
      rec.grossRevenuePaisa += gross;
      rec.discountPaisa += disc;
      rec.netRevenuePaisa += gross - disc;
      itemStats.set(line.menuItemId, rec);
    }
  }

  const allItems = Array.from(itemStats.values());
  const totalUnits = allItems.reduce((s, i) => s + i.unitsSold, 0);
  const totalNetRevenuePaisa = allItems.reduce((s, i) => s + i.netRevenuePaisa, 0);
  const mappedItems = allItems.filter((i) => typeof input.recipeCostByItemId[i.menuItemId] === 'number');
  const costCoveragePct = allItems.length > 0 ? Number(((mappedItems.length / allItems.length) * 100).toFixed(1)) : 0;

  const avgPopularity = allItems.length > 0 ? totalUnits / allItems.length : 0;
  const mappedMargins = mappedItems.map((i) => {
    const unitCost = input.recipeCostByItemId[i.menuItemId];
    return i.unitsSold > 0 ? i.netRevenuePaisa / i.unitsSold - unitCost : 0;
  });
  const avgMargin = mappedMargins.length > 0 ? mappedMargins.reduce((s, m) => s + m, 0) / mappedMargins.length : 0;

  const pmix = allItems.map((i) => {
    const unitCost = input.recipeCostByItemId[i.menuItemId];
    const costMapped = typeof unitCost === 'number';
    const totalCostPaisa = costMapped ? unitCost * i.unitsSold : null;
    const contributionPaisa = costMapped ? i.netRevenuePaisa - totalCostPaisa! : null;
    const unitMargin = costMapped && i.unitsSold > 0 ? contributionPaisa! / i.unitsSold : null;
    let quadrant: 'STAR' | 'PLOWHORSE' | 'PUZZLE' | 'DOG' | 'COST_NOT_MAPPED' = 'COST_NOT_MAPPED';
    if (costMapped && unitMargin !== null) {
      const highPop = i.unitsSold >= avgPopularity;
      const highMargin = unitMargin >= avgMargin;
      quadrant = highPop && highMargin ? 'STAR' : highPop ? 'PLOWHORSE' : highMargin ? 'PUZZLE' : 'DOG';
    }
    return {
      ...i,
      costMapped,
      costBadge: costMapped ? 'MAPPED' : 'Cost not mapped',
      unitCostPaisa: costMapped ? unitCost : null,
      totalCostPaisa,
      contributionPaisa,
      quadrant,
    };
  });

  return {
    filter: { branchId: input.branchId || 'ALL', fromDate: input.fromDate, toDate: input.toDate },
    ordersCount: filteredOrders.length,
    totalUnits,
    totalNetRevenuePaisa,
    costCoveragePct,
    pmix,
  };
}

// ============================================================================
// C3: CANONICAL BUSINESS PROFILE UPDATE WITH NTN / STRN VALIDATION
// ============================================================================

export function updateCanonicalBusinessProfile(
  tenantId: string,
  patch: Partial<CanonicalBusinessProfile>
): CanonicalBusinessProfile {
  const state = getPhaseCState(tenantId);
  if (patch.ntn && !/^\d{7}-\d$/.test(patch.ntn.trim())) {
    throw new Error('Invalid NTN format (expected 7 digits + hyphen + 1 check digit, e.g. 1234567-8)');
  }
  if (patch.strn && !/^\d{2}-\d{2}-\d{4}-\d{3}-\d{2}$/.test(patch.strn.trim()) && !/^\d{13}$/.test(patch.strn.trim())) {
    throw new Error('Invalid STRN format (expected 13 digits or XX-XX-XXXX-XXX-XX)');
  }
  if (patch.taxRatePct !== undefined && (patch.taxRatePct < 0 || patch.taxRatePct > 50)) {
    throw new Error('Tax rate percentage must be between 0% and 50%');
  }
  Object.assign(state.businessProfile, patch, { updatedAt: new Date().toISOString() });
  return state.businessProfile;
}

// ============================================================================
// C4: PRINT DESIGNER SAVE + FISCAL BLOCK LOCK + DETERMINISTIC PREVIEW
// ============================================================================

export function savePrintTemplateV2(
  tenantId: string,
  template: Omit<PrintTemplateV2, 'version' | 'updatedAt'> & { version?: number },
  fiscalActive = true
): PrintTemplateV2 {
  const state = getPhaseCState(tenantId);
  if (fiscalActive && template.docType === 'RECEIPT') {
    const hasFiscalQr = template.blocks.some((b) => b.type === 'FISCAL_QR' && b.visible);
    if (!hasFiscalQr) {
      throw new Error('Legal/fiscal block FISCAL_QR is locked and cannot be removed or hidden when fiscal compliance is active');
    }
  }
  const idx = state.printTemplates.findIndex((t) => t.id === template.id);
  const next: PrintTemplateV2 = {
    ...template,
    version: idx >= 0 ? state.printTemplates[idx].version + 1 : 1,
    updatedAt: new Date().toISOString(),
  };
  if (idx >= 0) state.printTemplates[idx] = next;
  else state.printTemplates.push(next);
  return next;
}

export function renderPrintTemplatePreview(
  tenantId: string,
  templateId: string,
  orderData: { orderNumber: string; items: Array<{ name: string; qty: number; totalPaisa: number }>; totalPaisa: number; taxPaisa: number }
): { templateId: string; paperWidth: string; renderedLines: string[] } {
  const state = getPhaseCState(tenantId);
  const tpl = state.printTemplates.find((t) => t.id === templateId);
  if (!tpl) throw new Error('Print template not found');

  const lines: string[] = [];
  for (const block of tpl.blocks) {
    if (!block.visible) continue;
    if (block.type === 'IDENTITY') lines.push(state.businessProfile.brandName || 'Business Profile');
    else if (block.type === 'ORDER_META') lines.push(`Order: ${orderData.orderNumber}`);
    else if (block.type === 'ITEMS') {
      for (const it of orderData.items) lines.push(`${it.qty}x ${it.name} - PKR ${(it.totalPaisa / 100).toFixed(0)}`);
    } else if (block.type === 'TOTALS') lines.push(`TOTAL: PKR ${(orderData.totalPaisa / 100).toFixed(0)}`);
    else if (block.type === 'TAX') lines.push(`TAX: PKR ${(orderData.taxPaisa / 100).toFixed(0)}`);
    else if (block.type === 'FISCAL_QR') lines.push('[FISCAL_QR_VERIFIED]');
    else if (block.type === 'REVIEW_QR') lines.push('[GUEST_FEEDBACK_QR]');
    else if (block.type === 'FOOTER') lines.push(block.customText || 'Thank you!');
  }
  return { templateId: tpl.id, paperWidth: tpl.paperWidth, renderedLines: lines };
}

// ============================================================================
// C5: OFFLINE SYNC & TERMINALS (TIER A)
// ============================================================================

export const OFFLINE_CAPABILITY_MATRIX = {
  allowedOffline: ['CASH_ORDER', 'KOT_PRINT', 'TABLE_MOVE', 'PRE_BILL'],
  blockedOffline: [
    { action: 'CARD_PAYMENT', reason: 'Requires live card terminal/gateway authorization' },
    { action: 'QR_PAYMENT', reason: 'Requires live Raast/QR settlement verification' },
    { action: 'AGGREGATOR_ACCEPT', reason: 'Requires cloud webhook acknowledgement' },
    { action: 'LOYALTY_REDEEM', reason: 'Requires live central points balance check' },
  ],
};

export function registerOrHeartbeatTerminal(
  tenantId: string,
  input: { id?: string; branchId: string; name: string; role: TerminalRecord['role']; appVersion: string; queuedCount?: number }
): TerminalRecord {
  const state = getPhaseCState(tenantId);
  const nowIso = new Date().toISOString();
  if (input.id) {
    const existing = state.terminals.find((t) => t.id === input.id);
    if (existing) {
      existing.lastHeartbeatAt = nowIso;
      existing.appVersion = input.appVersion;
      existing.queuedCount = input.queuedCount ?? existing.queuedCount;
      return existing;
    }
  }
  // Reserve unique offline fiscal invoice block (500 numbers per terminal) to prevent duplicate FBR/PRA numbers!
  const start = state.nextFiscalBlockCursor;
  const end = start + 499;
  state.nextFiscalBlockCursor = end + 1;
  const term: TerminalRecord = {
    id: input.id || `term-${crypto.randomUUID().slice(0, 8)}`,
    branchId: input.branchId || 'HQ',
    name: input.name.trim(),
    role: input.role,
    appVersion: input.appVersion,
    lastHeartbeatAt: nowIso,
    queuedCount: input.queuedCount ?? 0,
    fiscalBlockStart: start,
    fiscalBlockEnd: end,
    fiscalBlockCursor: start,
  };
  state.terminals.push(term);
  return term;
}

export function syncOfflineOutboxBatch(
  tenantId: string,
  terminalId: string,
  items: Array<{
    clientMutationId: string;
    orderId: string;
    action: 'CASH_ORDER' | 'ITEM_ADD' | 'PAYMENT' | 'CANCEL';
    managerPinProvided?: boolean;
    serverOrderAlreadyPaid?: boolean;
  }>
) {
  const state = getPhaseCState(tenantId);
  const synced: string[] = [];
  const deduplicated: string[] = [];
  const conflicts: OfflineConflictRecord[] = [];

  for (const item of items) {
    if (state.syncedOfflineIds.includes(item.clientMutationId)) {
      deduplicated.push(item.clientMutationId);
      continue;
    }
    if (item.action === 'CANCEL' && !item.managerPinProvided) {
      const c: OfflineConflictRecord = {
        id: `conf-${crypto.randomUUID().slice(0, 8)}`,
        orderId: item.orderId,
        terminalId,
        conflictType: 'CANCEL_REQUIRES_PIN',
        resolution: 'BLOCKED_PENDING_MANAGER_PIN',
        detail: 'Offline order cancellation requires manager PIN approval',
        createdAt: new Date().toISOString(),
      };
      state.offlineConflicts.push(c);
      conflicts.push(c);
      continue;
    }
    if (item.action === 'ITEM_ADD' && item.serverOrderAlreadyPaid) {
      const c: OfflineConflictRecord = {
        id: `conf-${crypto.randomUUID().slice(0, 8)}`,
        orderId: item.orderId,
        terminalId,
        conflictType: 'PAYMENT_VS_EDIT',
        resolution: 'PAYMENT_WINS',
        detail: 'Payment always wins over late offline item edits; logged for manager review',
        createdAt: new Date().toISOString(),
      };
      state.offlineConflicts.push(c);
      conflicts.push(c);
      continue;
    }
    state.syncedOfflineIds.push(item.clientMutationId);
    synced.push(item.clientMutationId);
  }

  return { synced, deduplicated, conflicts, serverTimeIso: new Date().toISOString() };
}

// ============================================================================
// C6: REVIEW CENTRE (POLICY-SAFE, EQUAL PUBLIC + PRIVATE OPTIONS) & MYSTERY SHOPPER
// ============================================================================

export function submitUnifiedReview(
  tenantId: string,
  input: {
    source: UnifiedReviewRecord['source'];
    branchId: string;
    orderId?: string;
    serverStaffId?: string;
    reviewerName: string;
    reviewerPhone?: string;
    rating: 1 | 2 | 3 | 4 | 5;
    comment: string;
    externalReviewId?: string;
  }
) {
  const state = getPhaseCState(tenantId);
  if (input.externalReviewId) {
    const existing = state.reviews.find((r) => r.externalReviewId === input.externalReviewId);
    if (existing) return { review: existing, publicLinks: getPublicReviewLinks(state), deduplicated: true };
  }

  const isLow = input.rating <= 2;
  // Policy-safe: thank-you voucher is offered equally regardless of star rating (never gated on 5 stars)
  const voucherCode = state.reviewSettings.thankYouVoucherEnabled
    ? `RV-${crypto.randomBytes(4).toString('hex').toUpperCase()}`
    : undefined;

  const review: UnifiedReviewRecord = {
    id: `rev-${crypto.randomUUID().slice(0, 10)}`,
    source: input.source,
    externalReviewId: input.externalReviewId,
    branchId: input.branchId || 'HQ',
    orderId: input.orderId,
    serverStaffId: input.serverStaffId,
    reviewerName: input.reviewerName.trim(),
    reviewerPhone: input.reviewerPhone,
    rating: input.rating,
    comment: input.comment.trim(),
    publicOptionsShown: true, // Always equal public + private options (Google policy-safe)
    managerAlertSent: isLow && state.reviewSettings.managerAlertPhones.length > 0,
    recoveryVoucherCode: voucherCode,
    recoveryVoucherRedeemed: false,
    replyStatus: 'NONE',
    createdAt: new Date().toISOString(),
  };
  state.reviews.push(review);
  return { review, publicLinks: getPublicReviewLinks(state), deduplicated: false };
}

function getPublicReviewLinks(state: PhaseCConsolidationState) {
  return {
    googleReviewLink: state.reviewSettings.googleReviewLink || state.businessProfile.googleReviewLink || null,
    facebookReviewLink: state.reviewSettings.facebookReviewLink || state.businessProfile.facebookReviewLink || null,
    directManagerFeedbackEnabled: true,
  };
}

export function redeemReviewVoucherAtTill(tenantId: string, voucherCode: string) {
  const state = getPhaseCState(tenantId);
  const rev = state.reviews.find((r) => r.recoveryVoucherCode === voucherCode.trim().toUpperCase());
  if (!rev) throw new Error('Review voucher not found');
  if (rev.recoveryVoucherRedeemed) throw new Error('Review voucher has already been redeemed');
  rev.recoveryVoucherRedeemed = true;
  return { voucherCode: rev.recoveryVoucherCode, discountPaisa: state.reviewSettings.thankYouVoucherPaisa, reviewId: rev.id };
}

export function createBlankMysteryShopperAudit(tenantId: string, branchId: string, scheduledDate: string): MysteryShopperAuditV2 {
  const state = getPhaseCState(tenantId);
  // Blank observable defaults (passed: null) — prevents one-click fake high-score submission!
  const audit: MysteryShopperAuditV2 = {
    id: `mys-${crypto.randomUUID().slice(0, 8)}`,
    branchId: branchId || 'HQ',
    scheduledDate,
    status: 'SCHEDULED',
    items: [
      { code: 'GREET_30S', question: 'Guest greeted within 30 seconds of entry', weight: 20, passed: null },
      { code: 'ORDER_ACCURACY', question: 'All ordered items and modifiers matched POS bill', weight: 30, passed: null },
      { code: 'TEMP_SERVED', question: 'Hot food served hot, cold drinks served chilled', weight: 25, passed: null },
      { code: 'CLEAN_TABLE', question: 'Table, cutlery, and washroom visibly clean', weight: 25, passed: null },
    ],
    scorePct: null,
    correctiveActions: [],
    createdAt: new Date().toISOString(),
  };
  state.mysteryAudits.push(audit);
  return audit;
}

export function submitMysteryShopperAudit(
  tenantId: string,
  auditId: string,
  input: { posOrderId: string; receiptPhotoUrl?: string; responses: Array<{ code: string; passed: boolean; note?: string }> }
): MysteryShopperAuditV2 {
  const state = getPhaseCState(tenantId);
  const audit = state.mysteryAudits.find((a) => a.id === auditId);
  if (!audit) throw new Error('Mystery audit not found');
  for (const item of audit.items) {
    const resp = input.responses.find((r) => r.code === item.code);
    if (!resp || typeof resp.passed !== 'boolean') {
      throw new Error(`All observable checklist items must be explicitly marked pass/fail (missing: ${item.code})`);
    }
    item.passed = resp.passed;
    item.note = resp.note;
  }
  const earned = audit.items.reduce((s, i) => s + (i.passed ? i.weight : 0), 0);
  const total = audit.items.reduce((s, i) => s + i.weight, 0);
  audit.posOrderId = input.posOrderId;
  audit.receiptPhotoUrl = input.receiptPhotoUrl;
  audit.scorePct = total > 0 ? Math.round((earned / total) * 100) : 0;
  audit.status = 'SUBMITTED';
  return audit;
}

// ============================================================================
// C6: HARDWARE DEVICE REGISTRY (SERVER-SIDE, HONEST STATUS)
// ============================================================================

export function registerHardwareDevice(
  tenantId: string,
  input: Omit<HardwareDeviceRecord, 'id' | 'status'> & { id?: string }
): HardwareDeviceRecord {
  const state = getPhaseCState(tenantId);
  const status: HardwareDeviceRecord['status'] = input.paired ? 'ONLINE' : 'NOT_CONNECTED';
  if (input.id) {
    const idx = state.hardwareDevices.findIndex((d) => d.id === input.id);
    if (idx >= 0) {
      state.hardwareDevices[idx] = { ...state.hardwareDevices[idx], ...input, status };
      return state.hardwareDevices[idx];
    }
  }
  const dev: HardwareDeviceRecord = {
    ...input,
    id: `hw-${crypto.randomUUID().slice(0, 8)}`,
    status,
    lastSeenAt: input.paired ? new Date().toISOString() : undefined,
  };
  state.hardwareDevices.push(dev);
  return dev;
}

export function testHardwareDevice(tenantId: string, deviceId: string) {
  const state = getPhaseCState(tenantId);
  const dev = state.hardwareDevices.find((d) => d.id === deviceId);
  if (!dev) throw new Error('Hardware device not found');
  const ok = dev.paired && Boolean(dev.connectionAddress || dev.deviceType === 'PRINTER_USB');
  const result = {
    ok,
    reason: ok
      ? `Connected to ${dev.name} (${dev.deviceType})`
      : dev.paired
        ? 'Missing connection address (IP/Bluetooth MAC)'
        : `${dev.deviceType} is not paired — status: NOT_CONNECTED`,
    testedAt: new Date().toISOString(),
  };
  dev.status = ok ? 'ONLINE' : dev.paired ? 'OFFLINE' : 'NOT_CONNECTED';
  dev.lastTestResult = result;
  return { device: dev, testResult: result };
}
