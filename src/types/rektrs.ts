export type ModuleLayer = 'OPERATIONAL' | 'PLUGIN' | 'ENTERPRISE';

export type ModuleId =
  | 'M-01' | 'M-02' | 'M-03' | 'M-04' | 'M-05' | 'M-06' | 'M-07'
  | 'M-08' | 'M-09' | 'M-10' | 'M-11' | 'M-12' | 'M-13' | 'M-14'
  | 'P-01' | 'P-02' | 'P-03' | 'P-04' | 'P-05' | 'P-06' | 'P-07' | 'P-08' | 'P-09'
  | 'E-01' | 'E-02' | 'E-03' | 'E-04' | 'E-05' | 'E-06' | 'E-07' | 'E-08';

export type UserRole = 'PLATFORM_ADMIN' | 'OWNER' | 'GM' | 'MANAGER' | 'SUPERVISOR' | 'CASHIER' | 'WAITER' | 'KITCHEN' | 'ACCOUNTANT' | 'STAFF';

/**
 * Mobile discount approval (RBAC 2026-12-20): a Supervisor/Manager/GM/Owner
 * approves one bill discount with their PIN in the mobile app. The record is
 * single-use and bound to the approved discount (and the app fingerprint when
 * the app sends one). Web discounts never create or need these records.
 */
export interface DiscountApprovalRecord {
  id: string;
  orderId?: string;
  discountPercentBps: number;
  discountPaisa: number;
  billSubtotalPaisa: number;
  reason: string;
  fingerprint?: string;
  requestedById?: string;
  requestedByName: string;
  requestedByRole: string;
  approvedById: string;
  approvedByName: string;
  approvedByRole: UserRole;
  createdAt: string;
  usedAt?: string;
  usedOnOrderId?: string;
}

/**
 * Owner-set mobile discount approval limits (2026-12-20). The owner changes
 * these from the mobile app Admin settings; they apply immediately to the
 * discount approval workflow. Owner approval itself stays unlimited.
 */
export interface DiscountApprovalLimitSetting {
  maxPercentBps: number;
  maxPaisa: number;
}
export interface DiscountApprovalLimitsSettings {
  SUPERVISOR: DiscountApprovalLimitSetting;
  MANAGER: DiscountApprovalLimitSetting;
  GM: DiscountApprovalLimitSetting;
  /** Approval workflow caps (owner-set, same settings screen). 0 = unlimited
   *  for manager caps; supervisor void and shift variance keep their
   *  long-standing Rs 500 defaults. */
  voidSupervisorPaisa?: number;
  voidManagerPaisa?: number;
  refundManagerPaisa?: number;
  paidOutManagerPaisa?: number;
  shiftVarianceThresholdPaisa?: number;
  /** GM + remaining workflow caps (2026-12-20). 0 = unlimited. Enforced
   *  mobile-only so web behaviour never changes. No-sale caps are a count
   *  per shift (no-sale has no amount); X-report caps are the shift cash
   *  sales amount above which that approver level is not enough. */
  voidGmPaisa?: number;
  refundGmPaisa?: number;
  khataOverrideManagerPaisa?: number;
  khataOverrideGmPaisa?: number;
  wastageManagerPaisa?: number;
  wastageGmPaisa?: number;
  stockCountManagerPaisa?: number;
  stockCountGmPaisa?: number;
  noSaleManagerPerShift?: number;
  noSaleGmPerShift?: number;
  xReportManagerPaisa?: number;
  xReportGmPaisa?: number;
  updatedAt?: string;
  updatedByName?: string;
  updatedByRole?: string;
}
export type CurrencyCode = 'PKR' | 'AED' | 'SAR' | 'KWD' | 'BHD' | 'GBP';

export interface TenantSummary {
  id: string;
  slug: string;
  name: string;
  branchName: string;
  currency: CurrencyCode;
  packageTier: 'STARTER' | 'GROWTH' | 'SCALE' | 'ENTERPRISE';
  status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  isSandbox?: boolean;
  onboarded?: boolean;
  monthlyMrrPkr: number;
  createdAt: string;
}

export interface BranchIntegrationConfig {
  id: string;
  providerId: string;
  category: 'PAYMENT' | 'FISCAL' | 'WHATSAPP' | 'NVR' | 'AGGREGATOR' | 'AI';
  endpointUrl: string;
  merchantId: string;
  secretPreview?: string;
  enabled: boolean;
  status: 'CONFIGURED' | 'UNCONFIGURED' | 'ERROR';
  lastHttpStatus?: number | null;
  lastError?: string | null;
  lastTestedAt?: string | null;
}

export interface WebhookEventSummary {
  id: string;
  provider: string;
  externalEventId: string;
  signatureVerified: boolean;
  status: 'PROCESSED' | 'DUPLICATE' | 'REJECTED_SIGNATURE' | 'UNCONFIGURED' | 'ERROR';
  errorMessage?: string | null;
  receivedAt: string;
}

export interface SendqonVisualChart {
  title: string;
  subtitle: string;
  cashPaisa: number;
  digitalPaisa: number;
  ordersCount: number;
  topItems: Array<{ name: string; qty: number; salesPaisa: number }>;
}

export interface SendqonMessage {
  id: string;
  recipientPhone: string;
  recipientName: string;
  category: 'RECEIPT' | 'WAITLIST' | 'RIDER_PIN' | 'UDHAAR' | 'REVIEW' | 'SUPPLIER_PO' | 'PAYSLIP' | 'AI_BOT';
  messageBody: string;
  status: 'SENT' | 'QUEUED' | 'QUEUED_LOCAL' | 'UNCONFIGURED' | 'FAILED';
  createdAt: string;
  visualChart?: SendqonVisualChart;
}

export type TenderMethod =
  | 'CASH'
  | 'CARD'
  | 'JAZZCASH'
  | 'EASYPAISA'
  | 'RAAST'
  | 'BANK_TRANSFER'
  | 'UDHAAR'
  | 'CORPORATE_KHATA'
  | 'GIFT_CARD'
  | 'AGGREGATOR_RECEIVABLE';

export type OrderChannel =
  | 'TAKEAWAY'
  | 'DINE_IN'
  | 'DELIVERY'
  | 'FOODPANDA'
  | 'YANGO_FOOD'
  | 'KRAVE_MART'
  | 'QR_GUEST'
  | 'WEBSTORE';

export type AggregatorPlatform = 'FOODPANDA' | 'YANGO_FOOD' | 'KRAVE_MART';

export type AggregatorOrderState =
  | 'RECEIVED'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'PREPARING'
  | 'READY_FOR_PICKUP'
  | 'HANDED_TO_PARTNER'
  | 'CANCELLED_PRE_COOK'
  | 'PARTNER_COMPENSATION_CLAIM';

export type AggregatorRiderState =
  | 'WAITING_ASSIGNMENT'
  | 'RIDER_ARRIVING'
  | 'COURIER_ARRIVED_AT_VENDOR'
  | 'RIDER_WAITING_WARNING'
  | 'ORDER_PICKED_UP';

export interface AggregatorCallbackUrls {
  orderAcceptedUrl?: string;
  orderRejectedUrl?: string;
  orderPreparedUrl?: string;
  orderPreparationTimeAdjustmentUrl?: string;
  orderPickedUpUrl?: string;
}

export interface AggregatorCallbackAttempt {
  id: string;
  eventType: 'ORDER_ACCEPTED' | 'ORDER_REJECTED' | 'ORDER_PREPARED' | 'PREP_TIME_ADJUSTED';
  targetUrl: string;
  status: 'DELIVERED' | 'QUEUED_NO_URL' | 'BLOCKED_SSRF' | 'FAILED';
  httpStatus?: number | null;
  detail: string;
  attemptedAt: string;
}

export interface AggregatorOrderMeta {
  platform: AggregatorPlatform;
  aggregatorOrderId: string;
  shortPickupCode: string;
  expeditionType: 'delivery' | 'pickup';
  externalRiderOnly: boolean;
  riderPickupTime?: string | null;
  state: AggregatorOrderState;
  riderState: AggregatorRiderState;
  settlementStatus: 'SETTLED_EXTERNAL' | 'REVERSED' | 'CLAIM_PENDING';
  ledgerAccountCode: '1205';
  aggregatorGrossPaisa: number;
  posBaseGrossPaisa: number;
  expectedCommissionPaisa: number;
  compensationClaimPaisa: number;
  prepMinutes: number;
  cookingStartedAt?: string | null;
  preparedAt?: string | null;
  pickedUpAt?: string | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  callbackUrls: AggregatorCallbackUrls;
  callbackLog: AggregatorCallbackAttempt[];
}

export interface AggregatorItemMapping {
  id: string;
  platform: AggregatorPlatform;
  externalSku: string;
  externalName: string;
  internalItemId: string;
  aggregatorGrossPricePaisa: number;
  posBasePricePaisa: number;
  isAvailable: boolean;
  updatedAt: string;
}

export type PayoutDiscrepancyCode =
  | 'MATCHED'
  | 'MISSING_IN_POS'
  | 'MISSING_PAYOUT'
  | 'COMMISSION_OVERCHARGE'
  | 'LATE_CANCEL_CLAIM_UNPAID'
  | 'AMOUNT_MISMATCH';

export interface AggregatorPayoutLine {
  id: string;
  aggregatorOrderId: string;
  posOrderId?: string | null;
  csvGrossPaisa: number;
  posGrossPaisa: number;
  commissionPaisa: number;
  expectedCommissionPaisa: number;
  promoDiscountPaisa: number;
  whtPaisa: number;
  netPayoutPaisa: number;
  compensationClaimPaisa: number;
  discrepancyCode: PayoutDiscrepancyCode;
  discrepancyPaisa: number;
  discrepancyNote: string;
}

export interface AggregatorPayoutBatch {
  id: string;
  platform: AggregatorPlatform;
  statementReference: string;
  periodStart?: string;
  periodEnd?: string;
  grossSalesPaisa: number;
  commissionPaisa: number;
  promoDiscountPaisa: number;
  whtPaisa: number;
  netBankPayoutPaisa: number;
  discrepancyCount: number;
  discrepancyTotalPaisa: number;
  status: 'PREVIEW' | 'POSTED';
  journalEntryId?: string | null;
  uploadedBy?: string | null;
  createdAt: string;
  lines: AggregatorPayoutLine[];
  journalPreview: JournalLine[];
}

export interface StaffMember {
  id: string;
  name: string;
  email?: string;
  role: UserRole;
  status?: 'ACTIVE' | 'DISABLED';
  pin?: string;
  pinHash?: string;
  pinAttempts: number;
  lockedUntil?: string | null;
  pinUpdatedAt?: string | null;
  branch: string;
  assignedBranchIds?: string[];
  baseSalaryPaisa: number;
  overtimePaisa: number;
  tipPoolPaisa: number;
  lateFinesPaisa: number;
  peshgiPaisa: number;
  shiftBlock: string;
  clockedInAt?: string | null;
  geoVerified?: boolean;
  lastClockInGeo?: {
    lat: number;
    lng: number;
    distanceMeters: number;
    selfieCaptured: boolean;
    mode: 'HARDWARE_GPS' | 'TERMINAL_OVERRIDE';
    verifiedAt: string;
  };
  weeklyRoster?: Record<'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun', 'Morning 10-6' | 'Evening 6-2' | 'OFF'>;
  // HR Employee Master (Phase 1): employee record is separate from system
  // login. HR-only staff (cleaning, janitor, kitchen helper) have
  // systemAccess=false and no PIN; they never appear on POS login surfaces.
  employeeCode?: string;
  phone?: string;
  fatherName?: string;
  cnic?: string;
  emergencyContact?: string;
  department?: string;
  designation?: string;
  employmentType?: 'FULL_TIME' | 'PART_TIME' | 'DAILY_WAGE' | 'CONTRACT' | 'OUTSOURCED';
  salaryType?: 'MONTHLY' | 'DAILY' | 'HOURLY';
  dailyRatePaisa?: number;
  joiningDate?: string;
  probationEndDate?: string;
  supervisorName?: string;
  systemAccess?: boolean;
  medicalCertificateRequired?: boolean;
  hrStatus?: 'ACTIVE' | 'ON_LEAVE' | 'LEFT' | 'TERMINATED';
  lastWorkingDay?: string;
}

export interface ModuleManifest {
  id: ModuleId;
  name: string;
  shortName: string;
  layer: ModuleLayer;
  billingModel: string;
  pricePkr: number;
  description: string;
  dependencies: ModuleId[];
  recommendedWith?: ModuleId[];
  active: boolean;
  trialActive?: boolean;
  trialDaysRemaining?: number;
  trialExpiresAt?: string;
  statusTag: 'LIVE' | 'BUILT' | 'QUEUED' | 'NEW' | 'FUTURE';
  wizardConfigured?: boolean;
  wizardMeta?: {
    merchantId?: string;
    endpointMode?: 'CLOUD' | 'LOCAL_POS';
    lastTestedAt?: string;
    secretPreview?: string;
    encryptionAlg?: 'AES-256-GCM';
    encryptedSecret?: {
      alg: 'AES-256-GCM';
      iv: string;
      tag: string;
      ciphertext: string;
      encryptedAt: string;
    };
  };
}

export interface ModifierOption {
  id: string;
  label: string;
  urduLabel?: string;
  badgeColor?: 'red' | 'amber' | 'purple' | 'emerald' | 'slate';
  pricePaisa: number;
}

export interface ModifierGroup {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  options: ModifierOption[];
}

export interface ComboSlot {
  id: string;
  title: string;
  options: { itemId: string; name: string; upchargePaisa: number }[];
}

export type RecipeUsageUnit = 'g' | 'kg' | 'ml' | 'ltr' | 'pcs';
export type RecipeChannelScope = 'ALL' | 'DINE_IN_ONLY' | 'TAKEAWAY_DELIVERY' | 'DELIVERY_ONLY';

export interface SubRecipeComponent {
  ingredientId: string;
  qtyInBaseUnit: number;
  usageUnit?: RecipeUsageUnit;
  displayQty?: number;
  trimLossPct?: number;
}

export interface SubRecipeBatch {
  id: string;
  code: string; // e.g. SUB-001
  name: string;
  urduName?: string;
  batchOutputQty: number;
  batchUnit: 'kg' | 'ltr' | 'pcs';
  components: SubRecipeComponent[];
  computedUnitCostPaisa: number;
  imageUrl?: string;
  updatedAt: string;
}

export interface RecipeComponent {
  ingredientId: string;
  qtyPerUnit: number;
  yieldPct?: number;
  /** Optional per-ingredient trimming / peeling / cooking loss % (0–60). Syncs with yieldPct = 100 - trimLossPct. */
  trimLossPct?: number;
  prepNote?: string;
  sourceType?: 'RAW' | 'SUB_RECIPE';
  subRecipeId?: string;
  usageUnit?: RecipeUsageUnit;
  displayQty?: number;
  channelScope?: RecipeChannelScope;
}

export interface ImportBatchRecord {
  id: string;
  tenantId: string;
  actorName: string;
  actorRole: string;
  fileName: string;
  mode: 'FULL_WORKBOOK' | 'SINGLE_SHEET';
  sheetsProcessed: string[];
  rowsInserted: number;
  rowsUpdated: number;
  rowsSkipped: number;
  status: 'VALIDATED' | 'COMMITTED' | 'FAILED';
  summaryJson?: Record<string, unknown>;
  createdAt: string;
}

export interface MenuSection {
  id: string;
  name: string;
  urduName?: string;
  sortOrder: number;
  active: boolean;
  station?: MenuItem['station'];
}

export interface MenuItem {
  id: string;
  code?: string;
  deliveryPackagingIngredientId?: string;
  name: string;
  urduName?: string;
  category: string; // Menu section name (Menu Sections master)
  pricePaisa: number;
  happyHourPricePaisa?: number;
  prepMinutes: number;
  station: 'Grill' | 'Tandoor' | 'Fryer' | 'Drinks' | 'Karahi' | 'BBQ' | 'Chinese' | 'Rice & Biryani' | 'Fast Food' | 'Continental' | 'Soup' | 'Salad & Raita' | 'Dessert' | 'Tea & Juice';
  barcode: string;
  imageUrl?: string;
  soldOut86: boolean;
  isQuickKey?: boolean;
  isCombo?: boolean;
  comboSlots?: ComboSlot[];
  modifierGroups: ModifierGroup[];
  recipe: RecipeComponent[];
  recipeYieldQty?: number;
  recipeYieldUnit?: 'portions' | 'servings' | 'plates' | 'trays' | 'kg' | 'ltr';
  /** Optional toggle to include per-ingredient trim & kitchen wastage losses in net COGS (defaults to true) */
  includeTrimWastage?: boolean;
  /** Optional dish-level kitchen prep/spoilage wastage buffer % (0–25) applied on top of ingredient cost */
  wastageBufferPct?: number;
  targetFoodCostPct?: number;
  channelPrices?: {
    FOODPANDA?: number;
    KRAVE_MART?: number;
    YANGO?: number;
    WEBSTORE?: number;
  };
  branchPrices?: Record<string, number>;
  virtualBrand?: 'REKTRS_MAIN' | 'NASHTA_EXPRESS' | 'BIRYANI_HUB';
  allergens?: string[];
  brandName?: string;
  priceLevels?: Partial<Record<'DINE_IN' | 'TAKEAWAY' | 'DELIVERY' | 'VIP' | 'HAPPY_HOUR', number>>;
  portionSpec?: string;
  prepSopSteps?: string[];
  platingSpec?: {
    targetGrams: number;
    toleranceGrams: number;
    garnishNotes: string;
    platingSteps: string[];
  };
}

export type PriceLevel = 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY' | 'VIP' | 'HAPPY_HOUR';

export interface CartLineModifier {
  groupId: string;
  optionId: string;
  label: string;
  urduLabel?: string;
  badgeColor?: 'red' | 'amber' | 'purple' | 'emerald' | 'slate';
  pricePaisa: number;
}

export interface OrderItem {
  lineId: string;
  itemId: string;
  name: string;
  urduName?: string;
  station: MenuItem['station'];
  prepMinutes: number;
  qty: number;
  unitPricePaisa: number;
  discountPaisa: number;
  seatNo?: number;
  courseNo?: 1 | 2 | 3;
  note?: string;
  modifiers: CartLineModifier[];
  comboChoices?: string[];
  comboItemIds?: string[];
  allergens?: string[];
  modifiedDiff?: {
    previousLabel: string;
    newLabel: string;
    acknowledged: boolean;
  };
}

export interface TenderTaxAllocation {
  tenderLineId: string;
  method: TenderMethod;
  tenderAmountPaisa: number;
  taxableBasePaisa: number;
  taxRateBps: number;
  taxPaisa: number;
  taxLiabilityAccount: '2210-CASH' | '2210-DIGITAL' | '2201';
}

export interface TenderLine {
  id: string;
  method: TenderMethod;
  amountPaisa: number;
  reference?: string;
  /** Registered receiving account (Finance → Bank Accounts) this tender settled into. */
  bankAccountId?: string;
  bankAccountLabel?: string;
  taxRateBps?: number;
  taxableBasePaisa?: number;
  taxPaisa?: number;
  taxLiabilityAccount?: '2210-CASH' | '2210-DIGITAL' | '2201';
}

export interface SplitShare {
  id: string;
  label: string;
  amountPaisa: number;
  status: 'UNPAID' | 'PAID';
  tenders?: TenderLine[];
  paidAt?: string;
  paidByName?: string;
  changeDuePaisa?: number;
}

export interface Order {
  id: string;
  orderNumber: string;
  idempotencyKey: string;
  shiftId: string;
  channel: OrderChannel;
  tableId?: string;
  tableName?: string;
  customerId?: string;
  customerName?: string;
  corporateId?: string;
  corporateEmployeeId?: string;
  deliveryZone?: string;
  deliveryFeePaisa: number;
  riderId?: string;
  status:
    | 'HELD'
    | 'FIRED'
    | 'PAID'
    | 'SETTLED_EXTERNAL'
    | 'HANDED_TO_PARTNER'
    | 'PARTNER_COMPENSATION_CLAIM'
    | 'VOIDED'
    | 'REFUNDED';
  items: OrderItem[];
  subtotalPaisa: number;
  discountPaisa: number;
  /** Percentage discount laga ho to us ki bps (10% = 1000); amount discount par undefined. */
  discountPercentBps?: number;
  taxPaisa: number;
  taxRateLabel: string;
  tipPaisa: number;
  serviceChargePaisa?: number;
  /** Asal lagi hui service charge percentage bps (10% = 1000). */
  serviceChargeBps?: number;
  /** Order lene wala waiter — waiter ko sirf apne orders dikhte hain. */
  waiterId?: string;
  waiterName?: string;
  /** Order lagane wala user (waiter/cashier/owner) — Held card par dikhta hai. */
  placedByName?: string;
  placedByRole?: string;
  terminalLabel?: string;
  taxExempt?: boolean;
  guestsCount?: number;
  occupiedSeatNos?: number[];
  orderNote?: string;
  totalPaisa: number;
  /** Round figure: total qareebi rupee par, farq yahan (+/- paisa). */
  roundOffPaisa?: number;
  tenders: TenderLine[];
  changeDuePaisa: number;
  fiscalInvoiceNo?: string;
  fiscalProvider?: string;
  createdAt: string;
  paidAt?: string;
  deliveredAt?: string;
  deliveredBy?: string;
  voidReason?: string;
  voidReasonCode?: string;
  voidAuthMode?: 'OWNER_SESSION_OIDC' | 'MANAGER_PIN_OVERRIDE';
  refundReason?: string;
  refundedAt?: string;
  refundedTotalPaisa?: number;
  refundMethod?: TenderMethod;
  refundedLineQuantities?: Record<string, number>;
  cashTaxPaisa?: number;
  digitalTaxPaisa?: number;
  tenderTaxAllocations?: TenderTaxAllocation[];
  virtualBrand?: string;
  loyaltyRedeemedPaisa?: number;
  priceLevel?: PriceLevel;
  reprintCount?: number;
  lastReprintedAt?: string;
  lastReprintedBy?: string;
  aggregatorMeta?: AggregatorOrderMeta;
  appliedOpUuids?: string[];
  /** P07: offline card/digital reference ke sath settle hua — bank/wallet se milan baqi. */
  paymentReconcileState?: 'PENDING_RECONCILE';
  edgeRevision?: number;
  edgeConflicts?: Array<{ uuid: string; at: string; detail: string; resolved?: boolean }>;
  /** C4 asal split: har hissa alag pay hota hai, sab pay hon to order PAID. */
  splitShares?: SplitShare[];
  splitPaidPaisa?: number;
}

export interface KdsTicket {
  id: string;
  orderId: string;
  orderNumber: string;
  channel: OrderChannel;
  tableName?: string;
  tableLocation?: string;
  waiterOrCashier: string;
  stationFilter: string;
  status: 'ACTIVE' | 'HOLD_FOR_RIDER' | 'HELD_COURSE' | 'BUMPED';
  courseNo?: 1 | 2 | 3;
  servedByWaiter?: boolean;
  createdAt: string;
  elapsedSecondsOffset: number;
  items: OrderItem[];
  bagChecklistVerified?: boolean;
  priority?: 'NORMAL' | 'HIGH' | 'RUSH';
  priorityReason?: string;
  targetPrepMinutes?: number;
  heldReason?: string;
  virtualBrand?: string;
  aggregatorMeta?: AggregatorOrderMeta;
}

export interface FloorTable {
  id: string;
  name: string;
  zone: 'Ground Floor' | 'Rooftop' | 'Family Hall';
  seats: number;
  shape: 'square' | 'round' | 'rect';
  status: 'FREE' | 'OCCUPIED' | 'FOOD_READY' | 'BILLED';
  activeOrderId?: string;
  guestsCount?: number;
  occupiedSeatNos?: number[];
  seatedMinutes?: number;
  billPaisa?: number;
  qrApprovalPending?: boolean;
  tablePin: string;
  courseFired?: number;
  qrPinAttempts?: number;
  qrLockedUntil?: string | null;
  assignedWaiterId?: string;
  assignedWaiterName?: string;
  billRequestedAt?: string;
  posX?: number;
  posY?: number;
}

export interface WaitlistEntry {
  id: string;
  guestName: string;
  phone: string;
  partySize: number;
  waitingMinutes: number;
  notifiedViaWhatsApp: boolean;
  status: 'WAITING' | 'SEATED';
}

export interface TableReservation {
  id: string;
  tableId: string;
  tableName: string;
  guestName: string;
  phone: string;
  partySize: number;
  date: string;
  startTime: string;
  endTime: string;
  status: 'CONFIRMED' | 'SEATED' | 'CANCELLED' | 'NO_SHOW';
  noShowAt?: string;
}

export interface IngredientPricePoint {
  ratePaisa: number;
  avgCostPaisa: number;
  source: 'SEED' | 'MANDI_BUY' | 'RATE_UPDATE' | 'SUPPLIER_PO';
  recordedAt: string;
  note?: string;
}

export interface Ingredient {
  id: string;
  code?: string;
  urduName?: string;
  category?: string;
  defaultTrimLossPct?: number;
  name: string;
  unit: 'kg' | 'ltr' | 'pcs';
  stockQty: number;
  reorderLevel: number;
  avgCostPaisa: number;
  previousAvgCostPaisa?: number;
  lastMandiRatePaisa?: number;
  defaultYieldPct?: number;
  lastUpdatedAt?: string;
  priceHistory?: IngredientPricePoint[];
}

export interface StockLog {
  id: string;
  type: 'MANDI_PURCHASE' | 'MANDI_RATE_UPDATE' | 'WASTAGE' | 'STAFF_MEAL' | 'RECIPE_DEPLETION' | 'STOCK_COUNT_VARIANCE' | 'GRN_RECEIPT' | 'VOID_RESTORE' | 'PURCHASE';
  ingredientName: string;
  qtyDelta: number;
  unit: string;
  costPaisa: number;
  reason?: string;
  authorizedBy?: string;
  createdAt: string;
  ingredientId?: string;
  warehouseId?: string;
  grnNumber?: string;
  vendorInvoiceNumber?: string;
}

export interface Rider {
  id: string;
  name: string;
  phone: string;
  bikePlate?: string;
  zone?: string;
  status: 'AVAILABLE' | 'ON_DELIVERY' | 'SETTLED' | 'OFF_DUTY';
  openingFloatPaisa: number;
  codCollectedPaisa: number;
  assignedOrderIds: string[];
  settledAt?: string;
  lat?: number;
  lng?: number;
  deliveryStage?: 'ASSIGNED' | 'PICKED_UP' | 'ARRIVED' | 'DELIVERED';
  lastLocationAt?: string;
}

export interface IntercomPing {
  id: string;
  fromStation: string;
  toStation: string;
  message: string;
  priority: 'NORMAL' | 'URGENT';
  senderName: string;
  acknowledged: boolean;
  acknowledgedBy?: string;
  createdAt: string;
}

export interface NvrWebhookConfig {
  enabled: boolean;
  endpointUrl: string;
  cameraPrefix: string;
  lastDeliveredAt?: string;
  lastStatus?: string;
  deliveryLog: Array<{
    id: string;
    event: string;
    bookmarkId: string;
    status: 'SENT' | 'UNCONFIGURED' | 'FAILED';
    detail: string;
    createdAt: string;
  }>;
}

export interface ConsolidatedBranchPnlRow {
  tenantId: string;
  tenantName: string;
  branchName: string;
  currency: string;
  packageTier: string;
  ordersCount: number;
  grossSalesPaisa: number;
  discountsPaisa: number;
  taxPaisa: number;
  netSalesPaisa: number;
  cogsPaisa: number;
  grossProfitPaisa: number;
  grossMarginPct: number;
  wastagePaisa: number;
  aggregatorCommissionPaisa: number;
  payrollEstPaisa: number;
  royaltyPaisa: number;
  netOperatingProfitPaisa: number;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  address: string;
  creditLimitPaisa: number;
  currentDuePaisa: number;
  loyaltyCashbackPaisa: number;
}

export interface GiftCard {
  id?: string;
  code: string;
  /** Hash of the 4-digit redemption PIN. Never sent to clients. */
  pinHash?: string;
  balancePaisa: number;
  issuedTo: string;
  initialValuePaisa?: number;
  redeemedPaisa?: number;
  brandTheme?: 'GOLD_VIP' | 'EMERALD_CLASSIC' | 'EID_FESTIVE' | 'CORPORATE_BLACK';
  templateName?: string;
  status?: 'ACTIVE' | 'FROZEN' | 'REDEEMED' | 'VOIDED';
  expiresAt?: string;
  issuedAt?: string;
  issuedBy?: string;
}

export interface CorporateInvoiceRecord {
  id: string;
  invoiceNumber: string;
  billingMonth: string;
  grossPaisa: number;
  whtPercent: number;
  whtPaisa: number;
  netReceivablePaisa: number;
  dueDate: string;
  status: 'UNPAID' | 'PAID';
  whtChallanRef?: string;
  bankTransferRef?: string;
  issuedAt: string;
  paidAt?: string;
}

export interface CorporateAccount {
  id: string;
  companyName: string;
  logoUrl?: string;
  ntn: string;
  strn?: string;
  agreementType?: 'POSTPAID_MONTHLY' | 'PREPAID_WALLET' | 'SUBSIDIZED_MEAL' | 'EVENT_CATERING';
  paymentTermsDays?: number;
  creditLimitPaisa: number;
  unbilledBalancePaisa: number;
  prepaidWalletPaisa?: number;
  whtPercent: number;
  specialDiscountPct?: number;
  freeDelivery?: boolean;
  waiveServiceCharge?: boolean;
  focalPersonName?: string;
  focalPersonPhone?: string;
  focalPersonEmail?: string;
  billingAddress?: string;
  contractStartDate?: string;
  contractEndDate?: string;
  status?: 'ACTIVE' | 'ON_HOLD' | 'EXPIRED';
  employees: { id: string; name: string; department: string; dailyCapPaisa: number; dailySpentPaisa?: number }[];
  lastInvoiceMonth?: string;
  invoices?: CorporateInvoiceRecord[];
}

export interface CashEvent {
  id: string;
  type: 'PAY_IN' | 'PAY_OUT' | 'MANDI_BUY' | 'NO_SALE' | 'SAFE_DROP';
  amountPaisa: number;
  reason: string;
  reasonCode?: string;
  authorizedBy?: string;
  cctvBookmarkId?: string;
  mandiPurchaseRef?: string;
  journalId?: string;
  riderId?: string;
  idempotencyKey?: string;
  createdBy: string;
  createdAt: string;
}

export interface PreCloseBlocker {
  code: string;
  moduleId: string;
  entityId: string;
  entityName: string;
  amountPaisa: number;
  actionTarget: 'DELIVERY' | 'HELD' | 'KDS';
  message: string;
}

export interface TenantTaxConfig {
  cashTaxBps: number;
  digitalTaxBps: number;
  dualTaxEnabled: boolean;
  taxAuthority: string;
  appliedRuleCode?: string;
  appliedRuleName?: string;
}

export interface CoaAccountEntry {
  accountCode: string;
  accountName: string;
  accountClass: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
  moduleScope: string;
}

export interface KhataCollectionEvent {
  id: string;
  customerId: string;
  customerName: string;
  eventKind: 'ORDER_DEBIT' | 'DUE_COLLECTION' | 'LIMIT_OVERRIDE' | 'REMINDER_SENT';
  amountPaisa: number;
  method?: 'CASH' | 'JAZZCASH' | 'RAAST' | 'EASYPAISA' | 'UDHAAR';
  referenceNo?: string;
  authorizedBy?: string;
  runningBalancePaisa: number;
  createdAt: string;
}

export interface KhataStatementRow {
  id: string;
  timestamp: string;
  reference: string;
  description: string;
  debitPaisa: number;
  creditPaisa: number;
  runningBalancePaisa: number;
}

export interface KhataStatementPayload {
  customerId: string;
  customerName: string;
  phone: string;
  address: string;
  creditLimitPaisa: number;
  currentDuePaisa: number;
  availablePaisa: number;
  generatedAt: string;
  rows: KhataStatementRow[];
}

export interface ShiftState {
  id: string;
  shiftNumber: number;
  tillName: string;
  cashierName: string;
  openedAt: string;
  openingFloatPaisa: number;
  status: 'OPEN' | 'CLOSED';
  cashEvents: CashEvent[];
  openingDenominations?: Record<string, number>;
  expectedOpeningPaisa?: number | null;
  openingVariancePaisa?: number | null;
  hygieneChecklistDone: boolean;
  hygieneSignedBy?: string;
  drawerName?: string;
  assignedTo?: string;
  countInSignedBy?: string;
  countInAt?: string;
  xReportCount?: number;
  version?: number;
  leaseId?: string;
  businessDate?: string;
  openingFundingSource?: 'SAFE' | 'BANK' | 'OWNER' | 'RETAINED_COUNTER';
}

export interface ZReportSnapshot {
  id: string;
  shiftNumber: number;
  tillName: string;
  cashierName: string;
  openedAt: string;
  closedAt: string;
  grossSalesPaisa: number;
  discountsPaisa: number;
  taxPaisa: number;
  netSalesPaisa: number;
  cashSalesPaisa: number;
  digitalSalesPaisa: number;
  udhaarSalesPaisa: number;
  cogsPaisa: number;
  openingFloatPaisa: number;
  payInPaisa: number;
  payOutPaisa: number;
  expectedCashPaisa: number;
  countedCashPaisa: number;
  variancePaisa: number;
  varianceReason?: string;
  denominations?: Record<string, number>;
  orderCount?: number;
  cashDropPaisa?: number;
  retainedFloatPaisa?: number;
  nextOpeningFloatPaisa?: number;
  cashEvents?: CashEvent[];
  cashHandover?: { destination: 'OWNER' | 'BANK' | 'SAFE' | 'COUNTER'; recipientName: string; entityId?: string; entityName?: string; accountCode?: string; accountName?: string; amountPaisa: number; retainedPaisa: number };
  approvedBy?: string;
  drawerName?: string;
  countInSignedBy?: string;
  countOutSignedBy?: string;
  noSaleCount?: number;
  safeDropMidShiftPaisa?: number;
  openOrdersOverride?: string;
  idempotencyKey?: string;
  journalId: string;
  serviceChargePaisa?: number;
  refundsTotalPaisa?: number;
  cashRefundsPaisa?: number;
  grossSalesBeforeRefundPaisa?: number;
  netSalesAfterRefundPaisa?: number;
  businessDate?: string;
  reprintCount?: number;
  tendersBreakdown?: {
    cashAppliedPaisa: number;
    cardPaisa: number;
    raastPaisa: number;
    foodpandaPaisa: number;
    jazzcashPaisa: number;
    easypaisaPaisa: number;
    udhaarPaisa: number;
    otherDigitalPaisa: number;
  };
  tenderReconciliations?: Array<{
    method: 'CARD' | 'RAAST' | 'FOODPANDA' | 'JAZZCASH' | 'EASYPAISA';
    expectedPaisa: number;
    declaredPaisa: number;
    variancePaisa: number;
    commissionPaisa?: number;
    netSettlementPaisa?: number;
    settlementRef?: string;
    reconciledBy: string;
    reconciledAt: string;
  }>;
}

export interface JournalLine {
  accountCode: string;
  accountName: string;
  debitPaisa: number;
  creditPaisa: number;
}

export interface JournalEntry {
  id: string;
  ref: string;
  sourceModule: string;
  description: string;
  createdAt: string;
  reversedByJournalId?: string;
  reversesJournalId?: string;
  lines: JournalLine[];
  balanced: boolean;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  role: string;
  action: string;
  detail: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  cctvBookmarkId?: string;
  requestedById?: string;
  requestedByName?: string;
  requestedByRole?: string;
  approvedById?: string;
  approvedByName?: string;
  approvedByRole?: string;
  overrideType?: string;
  geoLocation?: {
    ip: string;
    city: string;
    country: string;
    isp: string;
    suspicious: boolean;
  };
}

export interface DeviceSessionRecord {
  id: string;
  tenantId: string;
  staffId: string;
  staffName: string;
  role: UserRole;
  surface: string;
  deviceLabel: string;
  ipAddress: string;
  userAgent: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  revokedAt?: string | null;
  revokedBy?: string | null;
  isCurrent?: boolean;
}

export interface PrintCustomField {
  id: string;
  label: string;
  value: string;
  showLabel: boolean;
}
/** Print Station field selection: konsi system field bill par aye, konsi nahi. */
export interface PrintFieldSelection {
  businessName: boolean; logo: boolean; branch: boolean; address: boolean;
  phone: boolean; ntn: boolean; strn: boolean; posId: boolean;
  fiscalProvider: boolean; orderNumber: boolean; channel: boolean;
  dateTime: boolean; table: boolean; guest: boolean;
  itemModifiers: boolean; itemNotes: boolean;
  subtotal: boolean; discount: boolean; serviceCharge: boolean;
  tax: boolean; deliveryFee: boolean; tip: boolean;
  tenders: boolean; change: boolean; fiscalInvoice: boolean; footer: boolean;
}
export interface BusinessBrandingProfile {
  businessName: string;
  phone?: string;
  address?: string;
  printFields?: Partial<PrintFieldSelection>;
  customHeaderFields?: PrintCustomField[];
  customFooterFields?: PrintCustomField[];
  logoDataUrl?: string;
  ntn?: string;
  strn?: string;
  posRegistrationId?: string;
  receiptHeader?: string;
  receiptFooter?: string;
  receiptTemplateDesign?: 'CLASSIC' | 'CENTERED' | 'MINIMAL';
  printDesigner?: string;
  printDesignerKot?: string;
  menuUrl?: string;
  wifiQrText?: string;
  paymentQrText?: string;
  a4TemplateDesign?: 'CLASSIC' | 'MODERN' | 'MINIMAL';
  a4HeaderText?: string;
  a4FooterText?: string;
  a4ShowLogo?: boolean;
  a4ShowBusinessName?: boolean;
  a4ShowAddressPhone?: boolean;
  a4ShowNtnStrn?: boolean;
  a4Orientation?: 'PORTRAIT' | 'LANDSCAPE';
  a4MarginMm?: number;
  a4AccentColor?: string;
  invoicePrefix?: string;
  bilingualUrdu?: boolean;
  cashTaxBps: number;
  digitalTaxBps: number;
  taxAuthority: string;
  /** Public review page shown to every guest equally after feedback. */
  googleReviewUrl?: string;
  serviceChargeEnabled?: boolean;
  serviceChargeBps?: number;
  serviceChargeApplyDineIn?: boolean;
  serviceChargeApplyTakeaway?: boolean;
  serviceChargeApplyDelivery?: boolean;
  updatedAt?: string;
}

export interface FeedbackEntry {
  id: string;
  customerName: string;
  orderNumber: string;
  rating: 'HAPPY' | 'NEUTRAL' | 'SAD';
  comment?: string;
  routedTo: 'REVIEW_CENTRE' | 'GOOGLE_MAPS' | 'PRIVATE_INTERCEPT';
  voucherIssued?: string;
  createdAt: string;
}

export interface AggregatorChannel {
  id: 'FOODPANDA' | 'KRAVE_MART' | 'YANGO_FOOD';
  name: string;
  commissionPct: number;
  paused: boolean;
  ordersToday: number;
  salesPaisa: number;
}

export interface EnterpriseState {
  whatsappAiOrders: {
    id: string;
    customerPhone: string;
    urduTranscript: string;
    parsedSummary: string;
    totalPaisa: number;
    paymentStatus: 'PAID_RAAST' | 'AWAITING_LINK';
    kdsFired: boolean;
    createdAt: string;
  }[];
  commissaryTransfers: {
    id: string;
    challanNo: string;
    toBranch: string;
    itemsSummary: string;
    transferValuePaisa: number;
    status: 'DISPATCHED' | 'GRN_CONFIRMED';
  }[];
  franchises: {
    id: string;
    branchName: string;
    ownerName: string;
    grossSalesPaisa: number;
    royaltyPct: number;
    marketingPct: number;
    invoiceStatus: 'PAID' | 'PENDING' | 'INVOICED';
  }[];
  cateringEvents: {
    id: string;
    clientName: string;
    eventDate: string;
    headCount: number;
    perHeadPaisa: number;
    advancePaidPaisa: number;
    menuSummary: string;
    settled?: boolean;
  }[];
  scaleTargetGrams: number;
  scaleLiveGrams: number;
  activeDarkBrand: 'REKTRS_MAIN' | 'NASHTA_EXPRESS' | 'BIRYANI_HUB';
  kdsQueueThrottled: boolean;
  prepForecasts: {
    itemId: string;
    itemName: string;
    predictedTonightUnits: number;
    recommendedPrepQty: number;
    confidencePct: number;
    reason?: string;
  }[];
  lanMeshNodes: {
    id: string;
    name: string;
    ip: string;
    role: 'PRIMARY' | 'STANDBY' | 'OFFLINE';
    lastHeartbeatSec: number;
    lastHeartbeatAt?: string;
  }[];
  networkSettings?: { routerIp: string; hubLanUrl: string; hubLanUrlSource?: 'agent' | 'manual' | 'none'; hubLocalName?: string; hubMacAddress?: string; hubDhcpEnabled?: boolean | null; wanUrl: string; dhcpReserved: boolean; edgeToken?: string; edgeTokenSource?: 'auto' | 'override' | 'none'; updatedAt?: string; edgeHubStatus?: { enrolled: boolean; running: boolean; state: 'RUNNING' | 'STALE' | 'NOT_RUNNING' | 'NOT_ENROLLED'; lastHeartbeatAt: string | null; heartbeatAgeSec: number | null; stationName: string | null; printerConnected: boolean; printersConnected: number; printersTotal: number; serverTime: string } };
  supplierPOs: {
    id: string;
    poNumber: string;
    supplierName: string;
    supplierPhone: string;
    ingredientId: string;
    ingredientName: string;
    qty: number;
    unit: string;
    unitRatePaisa: number;
    totalPaisa: number;
    channel: 'WHATSAPP' | 'EMAIL' | 'VENDOR_BILL';
    status: 'SENT_WA' | 'RATE_CONFIRMED' | 'RECEIVED_GRN' | 'GRN_HOLD';
    receivedQty?: number;
    receivedAt?: string;
    receivedBy?: string;
    grnNumber?: string;
    /** Warehouse the GRN stock was placed into (movement receipt From/To). */
    grnWarehouseId?: string;
    journalId?: string;
    createdAt: string;
    /** Vendor-bill -> GRN workflow fields (original pricing quantity from source file). */
    vendorInvoiceNumber?: string;
    docId?: string;
    purchaseQty?: number;
    purchaseUnit?: string;
    packContentInBase?: number;
    baseQty?: number;
    baseUnit?: string;
    journalRef?: string;
    holdReason?: string;
  }[];
}

export interface SystemContextPayload {
  tenantId: string;
  tenantName: string;
  isSandbox: boolean;
  onboarded: boolean;
  snapshotVersion: number;
  vaultPersistentKeyConfigured: boolean;
  tenants: TenantSummary[];
  branchName: string;
  currency: string;
  user: {
    id: string;
    name: string;
    role: UserRole;
    email?: string;
  } | null;
  offlineReplayToken?: string;
  shift: ShiftState | null;
  modules: ModuleManifest[];
  active_modules?: string[];
  catalog: MenuItem[];
  menuSections?: MenuSection[];
  orders: Order[];
  kdsTickets: KdsTicket[];
  tables: FloorTable[];
  waitlist: WaitlistEntry[];
  reservations: TableReservation[];
  ingredients: Ingredient[];
  stockLogs: StockLog[];
  riders: Rider[];
  customers: Customer[];
  giftCards: GiftCard[];
  corporates: CorporateAccount[];
  journals: JournalEntry[];
  zReports: ZReportSnapshot[];
  auditLogs: AuditLogEntry[];
  staff: StaffMember[];
  aggregators: AggregatorChannel[];
  feedbacks: FeedbackEntry[];
  sendqonOutbox: SendqonMessage[];
  enterprise: EnterpriseState;
  happyHourActive: boolean;
  intercomPings: IntercomPing[];
  nvrWebhook: NvrWebhookConfig;
  fiscalOutbox: FiscalSyncEntry[];
  branchIntegrations: BranchIntegrationConfig[];
  webhookEvents: WebhookEventSummary[];
  aggregatorItemMappings?: AggregatorItemMapping[];
  aggregatorPayoutBatches?: AggregatorPayoutBatch[];
  taxConfig?: TenantTaxConfig;
  coaAccounts?: CoaAccountEntry[];
  khataEvents?: KhataCollectionEvent[];
  offlineCreditBufferCapPaisa?: number;
  businessProfile?: BusinessBrandingProfile;
  enterpriseProfile?: BusinessProfileConfig;
  subRecipes?: SubRecipeBatch[];
  importBatches?: ImportBatchRecord[];
  accountingPeriodLockDate?: string;
  activeDeviceSessionsCount?: number;
  isSupportReadOnly?: boolean;
  supportImpersonationNotice?: {
    adminEmail: string;
    reason: string;
    expiresAt: string;
  } | null;
}

export interface FiscalSyncEntry {
  id: string;
  orderId: string;
  orderNumber: string;
  moduleId: ModuleId;
  provider: string;
  invoiceNo: string;
  endpointMode: 'CLOUD' | 'LOCAL_POS';
  status: 'SYNCED' | 'PENDING_LOCAL_IMS' | 'FAILED';
  retryCount: number;
  lastAttemptAt: string;
  lastError?: string;
  totalPaisa: number;
  taxPaisa: number;
}

export interface PrintSpoolJob {
  id: string;
  label: string;
  host: string;
  port: number;
  bytesBase64: string;
  status: 'QUEUED' | 'PRINTED' | 'FAILED' | 'FALLBACK_OS' | 'DEAD_LETTER';
  attempts: number;
  maxAttempts: number;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

export interface KotPrintJob {
  id: string;
  // KOT = kitchen ticket; RECEIPT = paid bill receipt printed by the
  // cashier Print Station on the POS receipt printer.
  kind?: 'KOT' | 'RECEIPT';
  receiptOrder?: Order;
  dedupeKey: string;
  orderId: string;
  orderNumber: string;
  kitchenId: string;
  kitchenName: string;
  printerId?: string;
  channel: string;
  tableName?: string;
  tableLocation?: string;
  waiterOrCashier: string;
  items: OrderItem[];
  orderNote?: string;
  branchName: string;
  status: 'QUEUED' | 'CLAIMED' | 'PRINTED' | 'FAILED' | 'CANCELLED';
  attempts: number;
  claimedBy?: string;
  claimedAt?: string;
  printedAt?: string;
  /** Which printer actually printed this job (primary or fallback). */
  printedOnPrinter?: string;
  printStatusMessage?: string;
  /** Partial print may have happened: never auto-reprint/fallback. */
  outcomeUnknown?: boolean;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryBatch {
  id: string;
  ingredientId: string;
  lotNumber: string;
  qtyRemaining: number;
  unit: string;
  expiryDate: string; // YYYY-MM-DD
  receivedAt: string;
  unitCostPaisa: number;
  grnNumber?: string;
}

export type WarehouseType =
  | 'MAIN_WAREHOUSE'
  | 'COLD_STORAGE'
  | 'FREEZER'
  | 'KITCHEN_STORE'
  | 'BARBECUE_STORE'
  | 'BAR_STORE'
  | 'CENTRAL_COMMISSARY';

export interface WarehouseLocation {
  id: string;
  code: string;
  name: string;
  type: WarehouseType;
  temperatureZone: 'AMBIENT' | 'CHILLER_0_4C' | 'FREEZER_MINUS_18C';
  isDefaultMain?: boolean;
  isDefaultKitchen?: boolean;
  active: boolean;
}

export interface WarehouseStockBalance {
  warehouseId: string;
  ingredientId: string;
  qtyOnHand: number;
  parLevel: number;
  reorderPoint: number;
  avgCostPaisa: number;
  updatedAt: string;
}

export interface WarehouseTransferLine {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  requestedQty: number;
  issuedQty: number;
  receivedQty: number;
  unitCostPaisa: number;
  lotNumber?: string;
}

export interface WarehouseTransferOrder {
  id: string;
  transferNo: string;
  fromWarehouseId: string;
  toWarehouseId: string;
  kind: 'KITCHEN_REQUISITION' | 'INTER_BRANCH' | 'RETURN_TO_MAIN';
  // REQUESTED -> APPROVED -> ISSUED_IN_TRANSIT (Dispatched) -> RECEIVED.
  // Dispatch also stays allowed straight from REQUESTED for older notes.
  status: 'REQUESTED' | 'APPROVED' | 'ISSUED_IN_TRANSIT' | 'RECEIVED' | 'CANCELLED';
  lines: WarehouseTransferLine[];
  totalValuePaisa: number;
  transitVariancePaisa: number;
  journalId?: string;
  /** Issue journal (Dr Inventory In-Transit / Cr source) booked at dispatch. */
  issueJournalId?: string;
  requestedBy: string;
  approvedBy?: string;
  issuedBy?: string;
  receivedBy?: string;
  createdAt: string;
  approvedAt?: string;
  issuedAt?: string;
  receivedAt?: string;
}

/**
 * One printable stock movement (issue / return / transfer / receipt).
 * Derived from the real transfer, GRN, RTV and production records — every
 * stage a note actually passed through becomes one movement row, so the
 * movement history and its receipt always match stock and ledger reality.
 */
export interface StockMovement {
  id: string;
  /** Document reference, e.g. SIN-1001, GRN-123456, RTV-1001. */
  reference: string;
  movementType: 'STOCK_ISSUE' | 'STOCK_RETURN' | 'STOCK_TRANSFER' | 'GOODS_RECEIPT' | 'RETURN_TO_VENDOR' | 'PRODUCTION';
  /** OUT = stock gaya (left the from-warehouse), IN = stock aaya, RETURN = wapas gaya. */
  direction: 'OUT' | 'IN' | 'RETURN';
  status: string;
  fromWarehouseId: string;
  fromLabel: string;
  toWarehouseId: string;
  toLabel: string;
  lines: Array<{
    ingredientName: string;
    unit: string;
    qty: number;
    requestedQty?: number;
    issuedQty?: number;
    receivedQty?: number;
    unitCostPaisa?: number;
    lotNumber?: string;
  }>;
  totalValuePaisa: number;
  requestedBy?: string;
  approvedBy?: string;
  issuedBy?: string;
  receivedBy?: string;
  journalId?: string;
  createdAt: string;
}

export interface ProductionBatchOrder {
  id: string;
  batchNo: string;
  outputName: string;
  outputIngredientId?: string;
  sourceWarehouseId: string;
  outputWarehouseId: string;
  inputs: {
    ingredientId: string;
    ingredientName: string;
    qtyUsed: number;
    unit: string;
    unitCostPaisa: number;
  }[];
  outputQty: number;
  outputUnit: string;
  unitCostPaisa: number;
  totalCostPaisa: number;
  expiryDate: string;
  lotNumber: string;
  status: 'COMPLETED';
  createdBy: string;
  createdAt: string;
  journalId?: string;
}

export interface VendorRateContract {
  id: string;
  supplierName: string;
  ingredientId: string;
  contractedRatePaisa: number;
  maxVariancePct: number;
  validUntil: string;
}

export interface ReturnToVendorNote {
  id: string;
  rtvNumber: string;
  supplierName: string;
  warehouseId: string;
  ingredientId: string;
  ingredientName: string;
  qty: number;
  unit: string;
  unitRatePaisa: number;
  totalPaisa: number;
  reason: string;
  journalId?: string;
  authorizedBy: string;
  createdAt: string;
}

export type ReceiptTemplateId =
  | 'COMPACT_58MM'
  | 'STANDARD_80MM'
  | 'GST_FISCAL_80MM'
  | 'NO_TAX_CLEAN_80MM'
  | 'A4_CATERING_INVOICE';

export interface PrinterProfile {
  id: string;
  name: string;
  kind: 'RECEIPT' | 'KOT' | 'LABEL' | 'ANY';
  transport: 'BLUETOOTH' | 'LAN' | 'USB' | 'SERIAL' | 'OS_PRINT';
  ip?: string;
  port?: number;
  bluetoothPrinterName?: string;
  /** Physical USB/COM device the admin last connected for this profile. */
  usbDeviceName?: string;
  paperWidth?: '80mm' | '72mm' | '58mm';
  enabled: boolean;
}

export interface PrintRoutingConfig {
  receiptPrinterId?: string;
  preBillPrinterId?: string;
  labelPrinterId?: string;
  defaultKotPrinterId?: string;
  zReportPrinterId?: string;
  /**
   * Owner setting (Hardware, 2026-12-18): no hard printer lock.
   * Undefined = ON (default for old tenants too): the owner-set primary
   * printer prints first; if it is off / not connected, the job falls
   * back to another available printer (Bluetooth / USB / LAN) — a bill
   * can print on Bluetooth and a KOT on USB. Explicit false restores
   * the old strict routing (bill/Z USB only, KOT kitchen Bluetooth only).
   */
  printerFallbackEnabled?: boolean;
}

export interface KitchenProfile {
  id: string;
  name: string;
  stations: string[];
  output: 'AUTO' | 'KDS' | 'KOT' | 'BOTH';
  kotTransport: 'BLUETOOTH' | 'LAN' | 'USB' | 'SERIAL' | 'OS_PRINT';
  kotPrinterIp?: string;
  bluetoothPrinterName?: string;
  printerId?: string;
  enabled: boolean;
}

export interface BusinessProfileConfig {
  legalName: string;
  brandName: string;
  branchAddress: string;
  phone: string;
  email?: string;
  website?: string;
  /** Public review page (e.g. Google listing) shown to every guest equally. */
  googleReviewUrl?: string;
  logoUrl?: string;
  taxMode: 'NONE' | 'GST_DUAL' | 'VAT_FLAT';
  taxRegistered: boolean;
  taxAuthority?: 'PRA' | 'FBR' | 'SRB' | 'ZATCA' | 'NONE';
  ntnNumber?: string;
  strnNumber?: string;
  posId?: string;
  flatTaxRatePct?: number;
  receiptTemplate: ReceiptTemplateId;
  receiptTemplateDesign?: 'CLASSIC' | 'CENTERED' | 'MINIMAL';
  a4TemplateDesign?: 'CLASSIC' | 'MODERN' | 'MINIMAL';
  a4HeaderText?: string;
  a4FooterText?: string;
  a4ShowLogo?: boolean;
  a4ShowBusinessName?: boolean;
  a4ShowAddressPhone?: boolean;
  a4ShowNtnStrn?: boolean;
  a4Orientation?: 'PORTRAIT' | 'LANDSCAPE';
  a4MarginMm?: number;
  a4AccentColor?: string;
  receiptHeader: string;
  receiptFooter: string;
  showQrOnReceipt: boolean;
  showTaxBreakdown: boolean;
  showWaiterName: boolean;
  showTableName: boolean;
  kitchens?: KitchenProfile[];
  printers?: PrinterProfile[];
  printRouting?: PrintRoutingConfig;
  // Cashier Print Station: server queues KOT jobs, cashier terminal prints.
  printStationEnabled?: boolean;
  // Server-side kitchen mode for AUTO kitchens: false = paper KOT.
  kdsDisplayEnabled?: boolean;
}

export interface FranchiseBranchConfig {
  id: string;
  branchCode: string;
  branchName: string;
  city: string;
  isFranchise: boolean;
  franchiseeName?: string;
  royaltyPct: number;
  marketingFundPct: number;
  taxMode: 'NONE' | 'GST_DUAL' | 'VAT_FLAT';
  active: boolean;
  createdAt: string;
}

export interface EventBooking {
  id: string;
  eventNumber: string;
  clientName: string;
  clientPhone: string;
  eventType: 'WEDDING' | 'CORPORATE' | 'BIRTHDAY' | 'HI_TEA' | 'CATERING_OFFSITE';
  venueHall: string;
  eventDate: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime: string;   // HH:MM
  guestCount: number;
  pricePerHeadPaisa: number;
  totalPackagePaisa: number;
  advancePaidPaisa: number;
  balanceDuePaisa: number;
  status: 'INQUIRY' | 'CONFIRMED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
  menuNotes?: string;
  journalIds: string[];
  createdAt: string;
}

export interface OfflineLanSyncItem {
  idempotencyKey: string;
  entityType: 'ORDER' | 'KDS_BUMP' | 'STOCK_ADJUSTMENT';
  terminalId: string;
  occurredAt: string;
  payload: Record<string, unknown>;
}
