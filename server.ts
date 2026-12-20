import { validateSeatSelection } from './server/services/seat-selection.ts';
import {
  bumpContextGeneration,
  etagForContext,
  getContextGeneration,
  hashContextPart,
  ifNoneMatchMatches,
  sessionContextCache,
} from './server/services/context-cache.ts';
import { dedupeLanNodes, stableNodeId, validateNetworkSettings, EMPTY_NETWORK_SETTINGS, effectiveHubLanUrl } from './server/services/network-settings.ts';
import { distributedBus } from './server/services/distributed-bus.ts';
import { isDemoResetAllowed, productionResetRefusal } from './server/services/production-tenant-guard.ts';
import { getDurableStoreMetrics, hydrateTenantAcrossAllModules } from './server/services/durable-module-store.ts';
import { getControlPlaneWriteTelemetry } from './server/services/zillbill-control-plane-repo.ts';
import {
  evaluateFiscalProviderReadiness,
  evaluatePaymentProviderReadiness,
  listFinancialReconciliationRuns,
  listProviderVerificationEvidence,
  requeueDeadLetterFiscalEntries,
  runTenantFinancialReconciliation,
  UnverifiedSettlementError,
} from './server/services/financial-reconciliation.ts';
import { getTenantFiscalConfig } from './server/services/fiscal-zatca-engine.ts';
import { listPaymentGatewayTxns, parseGatewaySecret, type PaymentGatewayProvider } from './server/services/payment-gateways.ts';
import { appendTenantDeltaEvent, queryTenantDeltaEvents } from './server/services/distributed-coordination.ts';
import { createIdempotencyMiddleware, startIdempotencyCleanupScheduler } from './server/services/idempotency-service.ts';
import { findRecentDuplicateOrder } from './server/services/order-dedupe.ts';
import { recordNormalizedPosTransaction, UnbalancedJournalError } from './server/services/pos-transaction-ledger.ts';
import { SnapshotConflictError } from './src/db/repository.ts';
import { ModuleStateConflictError } from './server/services/durable-module-store.ts';
import { findStaffByPasswordLogin, getTenantAuthPolicyState, listStaffUsernames, setStaffPasswordCredential, updateTenantAuthPolicy } from './server/services/tenant-auth-policy.ts';
import { createBulkImportRouter } from './server/routes/bulk-import.ts';
import { createMediaRouter } from './server/routes/media.ts';
import { createTaxEngineRouter } from './server/routes/tax-engine.ts';
import { createFiscalComplianceRouter } from './server/routes/fiscal-compliance.ts';
import { createSmartDeliveryRouter } from './server/routes/smart-delivery.ts';
import { createWarehouseOpsRouter } from './server/routes/warehouse-ops.ts';
import { createCorporateB2BRouter } from './server/routes/corporate-b2b.ts';
import { createTenantPortalRouter } from './server/routes/tenant-portal.ts';
import { createSuperAdminSuiteRouter } from './server/routes/super-admin-suite.ts';
import { createSecurityAndPushRouter } from './server/routes/auth-security-and-push.ts';
import { createSlaAndWhatsappRouter } from './server/routes/sla-and-whatsapp-reports.ts';
import { createLoyaltyAndOrderingRouter } from './server/routes/loyalty-and-ordering.ts';
import { createAiBiRouter } from './server/routes/ai-bi.ts';
import { createTableQrAndExpoRouter } from './server/routes/table-qr-and-expo.ts';
import { createCateringAndCommissaryRouter } from './server/routes/catering-and-commissary.ts';
import { createHrPayrollRouter } from './server/routes/hr-payroll.ts';
import { createProcurementApRouter } from './server/routes/procurement-ap.ts';
import { createReservationsWaitlistRouter } from './server/routes/reservations-waitlist.ts';
import { createHaccpFoodSafetyRouter } from './server/routes/haccp-food-safety.ts';
import { createEquipmentUtilityRouter } from './server/routes/equipment-utility.ts';
import { createGuestExperienceTipsRouter } from './server/routes/guest-experience-tips.ts';
import { createPriceBookPromoRouter } from './server/routes/pricebook-promo.ts';
import { createUnifiedPricingRouter } from './server/routes/unified-pricing.ts';
import { createFranchiseBoardroomRouter } from './server/routes/franchise-boardroom.ts';
import { createFranchiseHierarchyRouter } from './server/routes/franchise-hierarchy.ts';
import { createBranchSubscriptionsRouter } from './server/routes/branch-subscriptions.ts';
import { createBillingOperationsRouter } from './server/routes/billing-operations.ts';
import { createPlatformOperationsRouter } from './server/routes/platform-operations.ts';
import { createTenantWorkspacesRouter } from './server/routes/tenant-workspaces.ts';
import { createOperationalIntelligenceRouter } from './server/routes/operational-intelligence.ts';
import { createGatedDifferentiatorsRouter } from './server/routes/gated-differentiators.ts';
import { createTreasuryReconciliationRouter } from './server/routes/treasury-reconciliation.ts';
import { createShiftHandoverAuditRouter } from './server/routes/shift-handover-audit.ts';
import {
  acquireDrawerLease,
  buildBlindSafeCurrentShiftPayload,
  buildBusinessDaySummary,
  buildFoodpandaSettlementJournalLines,
  buildOpeningFloatJournalLines,
  computeShiftFinancialSummary,
  createXReadSnapshot,
  evaluateBusinessDayAutoClose,
  getTenantShiftExtState,
  processOfflineShiftSyncBatch,
  reconcileShiftTender,
  recordBlindCountDeclaration,
  recordZReportReprint,
  releaseDrawerLease,
  resolveBusinessDate,
  sanitizeStaffForRole,
  verifyMakerCheckerApproval,
} from './server/services/shift-management-engine.ts';
import { createPrinterCoreRouter } from './server/routes/printer-core.ts';
import { createPrintDesignerRouter } from './server/routes/print-designer.ts';
import { createReportCentreRouter } from './server/routes/report-centre.ts';
import { createStaffPerformanceLaborRouter } from './server/routes/staff-performance-labor.ts';
import { createMarginContractAuditRouter } from './server/routes/margin-contract-audit.ts';
import { createCrmChurnLoyaltyRouter } from './server/routes/crm-churn-loyalty.ts';
import { createKitchenSlaThrottleRouter } from './server/routes/kitchen-sla-throttle.ts';
import { createWasteSustainabilityRouter } from './server/routes/waste-sustainability.ts';
import { createFeatureModulesRouter } from './server/routes/feature-modules.ts';
import { createUnifiedBillingRouter } from './server/routes/unified-billing.ts';
import { isModuleEntitledForTenant } from './server/services/unified-billing-entitlements.ts';
import { canAddBranch, computeBranchBilling, createFeatureGateMiddleware, ensureFeatureModulesProvisioned, getTenantFeatureModulesState, isFeatureEffectivelyEnabled, isLegacyModuleCanonicallyEnabled, provisionFeatureModulesForPlan, registerCanonicalEntitlementChecker } from './server/services/feature-modules-engine.ts';
import { createProductionReadinessRouter } from './server/routes/production-readiness.ts';
import { createLicenseComplianceRouter } from './server/routes/license-compliance.ts';
import { createMenuAbUpsellRouter } from './server/routes/menu-ab-upsell.ts';
import { generateGiftCardCode, generateGiftCardPin, hashGiftCardPin, maskGiftCardCode, parseGiftCardReference, publicGiftCard } from './server/services/gift-card-security.ts';
import { createSupplierRfqRouter } from './server/routes/supplier-rfq.ts';
import { createCashflowPaymentsRouter } from './server/routes/cashflow-payments.ts';
import { createStaffTrainingSopRouter } from './server/routes/staff-training-sop.ts';
import { createBanquetProposalsRouter } from './server/routes/banquet-proposals.ts';
import { createKdsRecipeGuidesRouter } from './server/routes/kds-recipe-guides.ts';
import { createAccountingGlRouter } from './server/routes/accounting-gl.ts';
import { createPhaseBPipelineRouter } from './server/routes/phase-b-pipeline.ts';
import { createPhaseCConsolidationRouter } from './server/routes/phase-c-consolidation.ts';
import { createPhaseDGrowthRouter } from './server/routes/phase-d-growth.ts';
import { createPhaseEIntelligenceRouter } from './server/routes/phase-e-intelligence.ts';
import {
  getAccountingState as getGlAccountingState,
  updateAccountingPolicy as updateGlAccountingPolicy,
  postJournal as postNormalizedGlJournal,
  reverseJournal as reverseGlJournal,
  recordGlPostingFailure,
  ensureHandoverLedgerAccount,
} from './server/services/accounting-gl-engine.ts';
import { getTenantProductionCatalog } from './server/services/production-readiness-audit.ts';
import { computeSlaMetrics, listIncidents, setSlaWhatsappDispatcher, slaTelemetryMiddleware } from './server/services/sla-and-whatsapp-reports.ts';
import { emitPushNotification } from './server/services/auth-security-and-push.ts';
import { computeCorporateOrderPerks } from './server/services/corporate-b2b.ts';
import { assignRiderToOrder, pickBestAvailableRider } from './server/services/smart-delivery.ts';
import { parseSendqonSecret, parseSendqonWebhookEnvelope, verifySendqonWebhookSignature } from './server/services/sendqon-client.ts';
import { computeSubRecipeUnitCostPaisa, normalizeUsageUnitToBase } from './server/services/excel-template-builder.ts';
import express, { type Request, type Response, type NextFunction } from 'express';
import http from 'http';
import net from 'net';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { createInitialDatabase, type RektrsDatabase } from './server/seed.ts';
import { computeDualTax, computeRefundTaxReversal, splitNWayPaisa } from './src/utils/money.ts';
import { addMenuSectionIfMissing, ensureMenuSections, normalizeSectionName, sectionId } from './src/lib/menu-sections.ts';
import {
  buildCustomerKhataStatement,
  lookupCatalogBarcodeCached,
  runCloseZPreChecks,
  V31_COA_SEED,
  validateCashEventInput,
  verifyVoidAuthorization,
} from './server/services/core-extensions.ts';
import {
  clampTrimLossPct,
  clampWastageBufferPct,
  clampYieldPct,
  computeLineCostPaisa,
  computeMandiFluctuationImpact,
  normalizeRecipeYieldQty,
} from './src/lib/recipe-costing.ts';
import type {
  AuditLogEntry,
  ConsolidatedBranchPnlRow,
  CurrencyCode,
  DiscountApprovalRecord,
  FiscalSyncEntry,
  IntercomPing,
  JournalEntry,
  ModuleId,
  ModuleManifest,
  NvrWebhookConfig,
  Order,
  OrderChannel,
  PriceLevel,
  InventoryBatch,
  PrintSpoolJob,
  KotPrintJob,
  ProductionBatchOrder,
  ReturnToVendorNote,
  VendorRateContract,
  WarehouseLocation,
  WarehouseStockBalance,
  BusinessProfileConfig,
  EventBooking,
  FranchiseBranchConfig,
  OfflineLanSyncItem,
  ReceiptTemplateId,
  WarehouseTransferOrder,
  OrderItem,
  SendqonMessage,
  SendqonVisualChart,
  StaffMember,
  TenantSummary,
  TenderLine,
  UserRole,
  WebhookEventSummary,
} from './src/types/rektrs.ts';
import {
  fetchDemoMenuDishes,
  getBranchWeatherSurge,
  getCacheStatsSummary,
  getLiveFxRates,
  getUpcomingHolidays,
  lookupGeoIp,
  lookupOpenFoodFactsBarcode,
  searchDeliveryAddress,
} from './src/lib/open-apis.ts';
import {
  countAppUsersForTenant,
  createTenantInSql,
  ensureTenantsSeeded,
  getAppUserByUid,
  getCachedSnapshotVersion,
  getIdempotencyRecordFromSql,
  listBranchIntegrationsFromSql,
  listSendqonOutboxFromSql,
  listTenantsFromSql,
  listWebhookEventsFromSql,
  loadTenantSnapshotFromSql,
  logSendqonMessageToSql,
  saveIdempotencyRecordToSql,
  saveTenantSnapshotToSql,
  setCachedSnapshotVersion,
  setTenantStatusInSql,
  upsertAggregatorOrderToSql,
  upsertFirebaseUserInSql,
  type StoredBranchIntegrationRow,
} from './src/db/repository.ts';
import { createAggregatorHubRouter } from './server/routes/aggregator-hub.ts';
import { buildDefaultAggregatorMappings, dispatchAggregatorCallback } from './server/services/aggregator-hub.ts';
import {
  assertSqlConfiguredForProduction,
  closePool,
  createPool,
  isSqlConfigured,
} from './src/db/index.ts';
import {
  getAppOperatingMode,
  isStrictProductionMode,
  ProductionDatabaseRequiredError,
  isSandboxDisabled,
} from './server/services/runtime-mode.ts';
import {
  assertSessionSecretReadyForProduction,
  attachSessionUser,
  clearSessionCookies,
  hashStaffPin,
  issueOfflineReplayToken,
  requireRoles,
  setSessionCookies,
  pickPortalFallbackTenantId,
  shouldFallbackMasterPortalTenant,
  signSessionToken,
  verifyOfflineReplayToken,
  verifyStaffPin,
  type AuthedRequest,
} from './src/middleware/auth.ts';
import { adminAuth } from './src/lib/firebase-admin.ts';
import {
  generateMenuEngineeringAdviceWithGemini,
  generatePrepForecastWithGemini,
  parseWhatsAppOrderWithGemini,
} from './src/lib/gemini-server.ts';
import { resolveGeminiCreds } from './server/services/gemini-tenant.ts';
import {
  broadcastTenantEvent,
  getTenantPresence,
  registerSseClient,
  updateSseClientSurface,
} from './src/lib/realtime-broker.ts';
import { computeMenuEngineeringReport } from './src/lib/menu-engineering.ts';
import {
  assertVaultKeyReadyForProduction,
  decryptByocSecret,
  encryptByocSecret,
  isVaultPersistentKeyConfigured,
  maskSecret,
} from './src/lib/crypto-vault.ts';
import {
  adminSettingsPayload,
  resolveAdminSettings,
  validateAdminSettingsInput,
  type AdminSettingsValues,
} from './server/services/admin-settings.ts';
import { getTenantLoyaltyState } from './server/services/loyalty-and-ordering.ts';
import { getTenantKitchenSlaState } from './server/services/kitchen-sla-throttle-engine.ts';
import { getPhaseDState } from './server/services/phase-d-growth.ts';
import {
  APPROVER_ROLES,
  buildDualActorAuditMeta,
  evaluateDiscountApproval,
  isMobileClientHeader,
  resolveDiscountApprovalLimits,
  validateDiscountApprovalLimitsInput,
  isValidStaffPin,
  MOBILE_CLIENT_HEADER,
  SUPERVISOR_VOID_LIMIT_PAISA,
  validateSurfaceRoleAccess,
  type DualActorOverrideAudit,
} from './server/services/rbac-policy.ts';
import {
  checkPinLockout,
  clearPinLockout,
  hydrateDeviceSessionsFromSql,
  listTenantDeviceSessions,
  recordFailedPinAttempt,
  registerDeviceSession,
  revokeAllTenantSessions,
  revokeDeviceSession,
  revokeSessionsForStaff,
} from './server/services/device-sessions.ts';
import {
  createScopedDbProxy,
  getRequestScopeOrNull,
  replaceScopedDb,
  requestScopeStorage,
  setScopedUser,
  withTenantLock,
  type ScopedSessionUser,
} from './server/context.ts';
import {
  createRateLimiter,
  csrfOriginGuard,
  getTrustedProxyCidrs,
  resolveTrustedClientIp,
  securityHeadersMiddleware,
  validateOutboundHttpUrl,
} from './server/services/security.ts';
import { logJson, requestCorrelationMiddleware } from './server/services/logger.ts';
import {
  buildFeatureAuditDetail,
  classifyFeatureAudit,
} from './server/services/feature-audit.ts';
import {
  dispatchFiscalInvoiceAdapter,
  dispatchPaymentGatewayAdapter,
  dispatchWhatsAppMessageAdapter,
  resolveIntegrationSecret,
  sanitizeIntegrationForClient,
  SUPPORTED_INTEGRATION_PROVIDERS,
} from './server/services/adapters.ts';
import { createHealthRouter } from './server/routes/health.ts';
import { createOnboardingRouter } from './server/routes/onboarding.ts';
import { createIntegrationsRouter } from './server/routes/integrations.ts';
import {
  enqueueIntegrationOutboxJob,
  recordFiscalUsinNonBlocking,
} from './server/services/fiscal-outbox.ts';
import { recordAggregatorCatalogSync } from './server/services/foodpanda-auth.ts';
import {
  listDynamicCoupons,
  redeemDynamicCouponAtomic,
  revokeDynamicCoupon,
  validateDynamicCoupon,
} from './server/services/coupon-service.ts';
import {
  computeAutomationRoiAnalytics,
  ensureTenantWorkflowsSeeded,
  executeAutomationWorkflow,
  listAutomationRuns,
  listTenantOptOuts,
  processInboundOptOutKeyword,
  updateTenantWorkflow,
} from './server/services/sendqon-automation-engine.ts';
import {
  createZillBillGateway,
  resetNativeAuthPassword,
  type ZillBillPosBridge,
} from './server/routes/zillbill-gateway.ts';
import {
  buildOwnerExportDataset,
  resolveBusinessProfile,
  rowsToCsv,
  type ExportDataset,
} from './server/services/owner-exports.ts';
import {
  buildProvisionedPosDatabase,
  getModuleIdsForZillBillPlan,
  mapPlanIdToPackageTier,
  upsertTenantWithExactSlugInSql,
} from './server/services/zillbill-control-plane.ts';
import {
  isOrderTaxChargeable,
  recomputeOrderItemsServerSide,
  validateAndPlanTenderMutations,
  validateOrderAuthorizations,
} from './server/services/order-validation.ts';
import {
  buildEdgeMenuSnapshot,
  syncEdgeOrders,
  EDGE_MAX_ORDERS_PER_BATCH,
} from './server/services/edge-cloud-sync.ts';
import {
  authenticateAgentStation,
  evaluateDeviceLiveStatus,
  getTenantPrinterCoreState,
} from './server/services/printer-core-engine.ts';
import { evaluateStationStatus, type StationStatus } from './server/services/system-status.ts';
import {
  buildKotEscPos,
  buildReceiptEscPos,
  desktopAgentRunning,
  desktopPrintReady,
  enqueueDesktopOwnerJob,
  settleMobilePrintedKotJobs,
} from './server/services/print-owner.ts';
import {
  buildMobilePrintPayload,
  buildMobileZPrintPayload,
  type MobilePrintDocumentType,
} from './server/services/mobile-print-payload.ts';
import {
  buildCashEventJournalLines,
  computeAllDayPrepTotals,
  computeDenominationTotalPaisa,
  computeKdsTicketUrgency,
  recordReceiptReprint,
  validateCloseZAuthorization,
} from './server/services/enterprise-ops.ts';
import {
  advancePrintSpoolJob,
  buildGrnJournalLines,
  computeLowStockAlerts,
  computeWeightedAvgCostPaisa,
  createPrintSpoolJob,
  parseWeighingScaleFrame,
  allocateFefoBatches,
  buildReversingJournalLines,
  computeExpiringBatches,
  isDateInLockedPeriod,
  parseWeightEmbeddedBarcode,
} from './server/services/inventory-hardware-ops.ts';
import {
  applyKitchenWarehouseDelta,
  approveWarehouseTransfer,
  buildDefaultWarehouses,
  buildStockMovements,
  buildRtvDebitNoteJournalLines,
  checkVendorContractRateSpike,
  computeFraudAndShrinkageRadar,
  computeKitchenTheoreticalVsActualVariance,
  executeCentralKitchenProduction,
  issueWarehouseTransfer,
  receiveWarehouseTransfer,
} from './server/services/warehouse-erp.ts';
import {
  buildDefaultBusinessProfile,
  buildTenantBackupEnvelope,
  verifyTenantBackupEnvelope,
  computeFranchiseRoyaltyStatement,
  computeGiftCardLiabilityRegistry,
  createEventBookingRecord,
  reconcileOfflineLanBatch,
  renderReceiptTemplate,
  resolveOrderTaxByBusinessProfile,
} from './server/services/enterprise-suite.ts';
import crypto from 'crypto';

const PORT = Number(process.env.PORT) || 3000;
const DEFAULT_TENANT_ID = process.env['DEFAULT_TENANT_ID']?.trim() || 'rektrs';

function createSeedForTenant(opts: {
  tenantId: string;
  tenantName: string;
  branchName: string;
  currency: CurrencyCode;
  packageTier: 'STARTER' | 'GROWTH' | 'SCALE' | 'ENTERPRISE';
  isSandbox?: boolean;
}): RektrsDatabase {
  const fresh = createInitialDatabase();
  fresh.branchName = opts.branchName;
  fresh.currency = opts.currency;
  const sets: Record<typeof opts.packageTier, ModuleId[]> = {
    STARTER: ['P-01'],
    GROWTH: ['M-01', 'M-02', 'M-03', 'M-05', 'M-08', 'M-14', 'P-01', 'P-04', 'P-07'],
    SCALE: [
      'M-01', 'M-02', 'M-03', 'M-04', 'M-05', 'M-06', 'M-07', 'M-08',
      'M-09', 'M-10', 'M-11', 'M-12', 'M-13', 'M-14',
      'P-01', 'P-04', 'P-05', 'P-06', 'P-07', 'P-08',
    ],
    ENTERPRISE: fresh.modules.map((m) => m.id),
  };
  const activeSet = sets[opts.packageTier] || sets.SCALE;
  fresh.modules.forEach((m) => {
    m.active = activeSet.includes(m.id);
    if (opts.currency === 'SAR' && m.id === 'P-09') m.active = true;
  });
  // A real (non-sandbox) tenant starts clean: 0 tables, empty menu, only
  // the owner record and no PIN at all. Tables, menu and staff PINs are
  // set up later from inside the workspace; demo data never leaks in.
  if (!opts.isSandbox && opts.tenantId !== 'rektrs-sandbox') {
    const ownerSeed = fresh.staff.find((member) => member.role === 'OWNER') || fresh.staff[0];
    // Owner starts fresh: no PIN, no clock-in, no geo verification, no
    // salary/tip/peshgi history carried over from the demo seed.
    fresh.staff = ownerSeed
      ? [{
          ...ownerSeed,
          name: 'Owner',
          branch: opts.branchName,
          pin: undefined,
          pinHash: undefined,
          pinAttempts: 0,
          lockedUntil: null,
          pinUpdatedAt: null,
          baseSalaryPaisa: 0,
          overtimePaisa: 0,
          tipPoolPaisa: 0,
          lateFinesPaisa: 0,
          peshgiPaisa: 0,
          clockedInAt: null,
          geoVerified: false,
          lastClockInGeo: undefined,
          weeklyRoster: undefined,
        }]
      : [];
    // No integration wizard is configured on a fresh tenant.
    fresh.modules.forEach((m) => {
      m.wizardConfigured = false;
      m.wizardMeta = undefined;
    });
    fresh.nextShiftNumber = 1;
    fresh.nextOrderSeq = 1001;
    fresh.riders = [];
    // Aggregator channels exist but start paused with zero invented sales.
    fresh.aggregators = fresh.aggregators.map((a) => ({ ...a, ordersToday: 0, salesPaisa: 0, paused: true }));
    fresh.enterprise = {
      whatsappAiOrders: [],
      commissaryTransfers: [],
      franchises: [],
      cateringEvents: [],
      scaleTargetGrams: 0,
      scaleLiveGrams: 0,
      activeDarkBrand: '' as typeof fresh.enterprise.activeDarkBrand,
      kdsQueueThrottled: false,
      prepForecasts: [],
      lanMeshNodes: [],
      supplierPOs: [],
    };
    // Tax starts NONE/unregistered until a fiscal plugin is configured.
    fresh.taxConfig = { cashTaxBps: 0, digitalTaxBps: 0, dualTaxEnabled: false, taxAuthority: 'NONE' };
    fresh.enterpriseProfile = buildDefaultBusinessProfile(opts.branchName);
    fresh.happyHourActive = false;
    fresh.intercomPings = [];
    fresh.fiscalOutbox = [];
    fresh.aggregatorItemMappings = [];
    fresh.aggregatorPayoutBatches = [];
    fresh.khataEvents = [];
    fresh.menuSections = [];
    fresh.tables = [];
    fresh.catalog = [];
    fresh.orders = [];
    fresh.kdsTickets = [];
    fresh.customers = [];
    fresh.giftCards = [];
    fresh.corporates = [];
    fresh.journals = [];
    fresh.zReports = [];
    fresh.auditLogs = [];
    fresh.feedbacks = [];
    fresh.khataEvents = [];
    fresh.stockLogs = [];
    // Owner rule 2026-12-17: no seed stock. Raw items are added by the
    // restaurant; stock appears only after a purchase/receipt.
    fresh.ingredients = [];
    fresh.warehouses = buildDefaultWarehouses();
    fresh.warehouseBalances = [];
    fresh.warehouseTransfers = [];
    fresh.inventoryBatches = [];
    fresh.productionBatches = [];
    fresh.vendorContracts = [];
    fresh.reservations = [];
    fresh.waitlist = [];
    fresh.currentShift = null;
  }
  return fresh;
}

const MAX_CACHED_TENANTS = Math.max(50, Number(process.env.RESTU_TENANT_CACHE_MAX || 500));
const hydratedTenantPromises = new Map<string, Promise<number>>();
function hydrateTenantModulesOnce(tenantId: string): Promise<number> {
  let p = hydratedTenantPromises.get(tenantId);
  if (!p) {
    p = hydrateTenantAcrossAllModules(tenantId).catch((err) => {
      hydratedTenantPromises.delete(tenantId);
      throw err;
    });
    hydratedTenantPromises.set(tenantId, p);
  }
  return p;
}

const tenantCache = new Map<string, RektrsDatabase>();
function putTenantCache(tid: string, snapshot: RektrsDatabase): void {
  if (tenantCache.has(tid)) tenantCache.delete(tid);
  tenantCache.set(tid, snapshot);
  while (tenantCache.size > MAX_CACHED_TENANTS) {
    const oldest = tenantCache.keys().next().value;
    if (oldest === undefined) break;
    tenantCache.delete(oldest);
  }
}
const tenantSendqonCache = new Map<string, SendqonMessage[]>();
const tenantIntegrationsCache = new Map<string, StoredBranchIntegrationRow[]>();
const tenantWebhookEventsCache = new Map<string, WebhookEventSummary[]>();
let sqlBootstrapped = false;
let tenantsDirectory: TenantSummary[] = [];

const fallbackDb: RektrsDatabase = createInitialDatabase();
const db: RektrsDatabase = createScopedDbProxy(fallbackDb);

function getActiveTenantId(): string {
  return getRequestScopeOrNull()?.tenantId || DEFAULT_TENANT_ID;
}

// Receiving account for a digital/bank tender: validate the cashier's
// selection against the tenant's registered bank accounts and stamp the
// label server-side (never trust a client-supplied label). A single
// registered account auto-selects when the client sent none.
function stampTenderBankAccounts(tenders: TenderLine[]): TenderLine[] {
  const DIGITAL = ['CARD', 'RAAST', 'JAZZCASH', 'EASYPAISA', 'BANK_TRANSFER'];
  let accounts: ReturnType<typeof getTenantProductionCatalog>['bankAccounts'] = [];
  try {
    accounts = getTenantProductionCatalog(getActiveTenantId()).bankAccounts.filter((b) => b.active);
  } catch { accounts = []; }
  return (tenders || []).map((t) => {
    if (!DIGITAL.includes(t.method)) return { ...t, bankAccountId: undefined, bankAccountLabel: undefined };
    let acc = t.bankAccountId ? accounts.find((b) => b.id === t.bankAccountId) : undefined;
    if (!acc && accounts.length === 1) acc = accounts[0];
    if (!acc) return { ...t, bankAccountId: undefined, bankAccountLabel: undefined };
    return {
      ...t,
      bankAccountId: acc.id,
      bankAccountLabel: `${acc.bankName}${acc.accountLast4 ? ` ****${acc.accountLast4}` : ''}${acc.accountTitle ? ` — ${acc.accountTitle}` : ''}`,
    };
  });
}

function tenderJournalLine(t: TenderLine, applied: number): { accountCode: string; accountName: string; debitPaisa: number; creditPaisa: number } {
  if (t.bankAccountId) {
    let coa = '1010';
    try {
      const acc = getTenantProductionCatalog(getActiveTenantId()).bankAccounts.find((b) => b.id === t.bankAccountId);
      if (acc?.coaAccountCode) coa = acc.coaAccountCode;
    } catch { /* default bank GL */ }
    return { accountCode: coa, accountName: t.bankAccountLabel || 'Bank Account', debitPaisa: applied, creditPaisa: 0 };
  }
  return { accountCode: '1020', accountName: `${t.method} Clearing Account`, debitPaisa: applied, creditPaisa: 0 };
}

function getCurrentUser(): ScopedSessionUser | null {
  return getRequestScopeOrNull()?.user ?? null;
}

function setCurrentUser(user: ScopedSessionUser | null): void {
  setScopedUser(user);
}

function isSandboxActive(): boolean {
  const scope = getRequestScopeOrNull();
  if (scope) return scope.isSandbox;
  return false;
}

function matchesStaffPin(staffMember: StaffMember, pin: string): boolean {
  if (!pin) return false;
  if (staffMember.pinHash) {
    return verifyStaffPin(pin, staffMember.pinHash);
  }
  return staffMember.pin === pin;
}

/**
 * Verifies a Manager, GM, or Owner override PIN strictly against live salted
 * scrypt hashes in the current branch's staff directory (zero hardcoded
 * fallback PIN literals). RBAC 2026-12-20: the GM is a manager-level
 * approver for the existing void/refund/shift PIN flows; Manager/Owner
 * behaviour is unchanged.
 */
function verifyManagerOrOwnerPin(pin?: string): StaffMember | null {
  const clean = (pin || '').trim();
  if (!clean) return null;
  return (
    db.staff.find(
      (s) =>
        s.status !== 'DISABLED' &&
        matchesStaffPin(s, clean) &&
        (s.role === 'MANAGER' || s.role === 'GM' || s.role === 'OWNER')
    ) || null
  );
}

/**
 * RBAC 2026-12-20 approval-level PIN check: Supervisor / Manager / GM /
 * Owner / Platform Admin staff PIN. Used by the mobile discount approval
 * endpoint and the supervisor void ceiling; existing Manager/Owner PIN
 * flows keep using verifyManagerOrOwnerPin above.
 */
function verifyApprovalPin(pin?: string): StaffMember | null {
  const clean = (pin || '').trim();
  if (!clean) return null;
  return (
    db.staff.find(
      (s) => s.status !== 'DISABLED' && matchesStaffPin(s, clean) && APPROVER_ROLES.includes(s.role)
    ) || null
  );
}

/** Mobile app requests carry `X-ZillBill-Client: mobile`; web sends nothing. */
function isMobileRequest(req: { headers: Record<string, unknown> }): boolean {
  return isMobileClientHeader(req.headers[MOBILE_CLIENT_HEADER]);
}

function discountApprovals(): DiscountApprovalRecord[] {
  if (!Array.isArray(db.discountApprovals)) db.discountApprovals = [];
  return db.discountApprovals;
}

/** Owner-set discount approval limits (defaults until the owner changes them). */
function currentDiscountApprovalLimits() {
  return resolveDiscountApprovalLimits(db.discountApprovalLimits || null);
}

/** Owner-set admin settings (2026-12-20 standing rule). Defaults are the
 *  previous static values, so untouched tenants behave identically. */
function currentAdminSettings(): AdminSettingsValues {
  return resolveAdminSettings(db.adminSettings || null);
}

function adminSettingNumber(key: string): number {
  return Number(currentAdminSettings()[key]) || 0;
}

/** Owner-set PIN lockout policy (admin settings); defaults 5 attempts / 15 min. */
/** Gift card expiry from owner policy; undefined under NO_EXPIRY (default). */
function giftCardPolicyExpiryIso(): string | undefined {
  const v = currentAdminSettings();
  if (v.giftCardExpiryPolicy !== 'EXPIRES_MONTHS') return undefined;
  const months = Math.max(1, Math.min(60, Math.round(Number(v.giftCardExpiryMonths) || 12)));
  const d = new Date();
  d.setMonth(d.getMonth() + months);
  return d.toISOString();
}

function pinLockoutPolicy(): { maxAttempts: number; lockoutMinutes: number } {
  const v = currentAdminSettings();
  return {
    maxAttempts: Math.max(3, Math.min(10, Math.round(Number(v.pinLockoutAttempts) || 5))),
    lockoutMinutes: Math.max(1, Math.min(120, Math.round(Number(v.pinLockoutMinutes) || 15))),
  };
}

/**
 * Pushes owner-set values into the module states that actually consume
 * them (accounting policy, loyalty config, kitchen SLA stations, business
 * day config, offline credit cap). Called on every settings save and on
 * settings read, so a server restart re-applies the saved values.
 */
function applyAdminSettingsSideEffects(): void {
  try {
    const v = currentAdminSettings();
    const tid = getActiveTenantId();
    db.offlineCreditBufferCapPaisa = Number(v.offlineCreditBufferCapPaisa) || 0;
    const ext = getTenantShiftExtState(tid);
    ext.businessDayConfig.timezone = String(v.businessTimezone || 'Asia/Karachi');
    ext.businessDayConfig.cutoffTime = `${String(Number(v.businessDayCutoffHour) || 0).padStart(2, '0')}:00`;
    ext.businessDayConfig.autoClosePolicy =
      v.autoClosePolicy === 'MANUAL_ONLY' ? 'MANUAL_ONLY' : 'REVIEW_ON_BLOCKER';
    updateGlAccountingPolicy(tid, {
      serviceChargePolicy: v.serviceChargePolicy === 'RESTAURANT_INCOME' ? 'RESTAURANT_INCOME' : 'STAFF_POOL_LIABILITY',
      tipsPolicy: 'STAFF_PAYABLE',
      fiscalYearStartMonth: Number(v.fiscalYearStartMonth) || 7,
      giftCardExpiryPolicy: v.giftCardExpiryPolicy === 'EXPIRES_MONTHS' ? 'EXPIRES_MONTHS' : 'NO_EXPIRY',
      defaultPettyFloatPaisa: Number(v.pettyFloatPaisa) || 0,
      defaultPettyVoucherLimitPaisa: Number(v.pettyVoucherLimitPaisa) || 0,
      makerCheckerThresholdPaisa: Number(v.makerCheckerThresholdPaisa) || 0,
      accountMapping: {
        cash: String(v.coaCashCode), bank: String(v.coaBankCode), khata: String(v.coaKhataCode),
        foodSales: String(v.coaFoodSalesCode), serviceChargeIncome: String(v.coaServiceChargeIncomeCode),
        serviceChargePayable: String(v.coaServiceChargePayableCode), tipsPayable: String(v.coaTipsPayableCode),
        discount: String(v.coaDiscountCode), foodCogs: String(v.coaFoodCogsCode),
        wastage: String(v.coaWastageCode), pettyCash: String(v.coaPettyCashCode),
        giftCard: String(v.coaGiftCardCode), loyalty: String(v.coaLoyaltyCode),
      },
    } as Parameters<typeof updateGlAccountingPolicy>[1]);
    const loyalty = getTenantLoyaltyState(tid, db);
    loyalty.loyaltyConfig = {
      ...loyalty.loyaltyConfig,
      enabled: v.loyaltyEnabled === true,
      earnUnitPaisa: Number(v.loyaltyEarnUnitPaisa) || loyalty.loyaltyConfig.earnUnitPaisa,
      pointValuePaisa: Number(v.loyaltyPointValuePaisa) || loyalty.loyaltyConfig.pointValuePaisa,
      minRedeemPoints: Number(v.loyaltyMinRedeemPoints) || loyalty.loyaltyConfig.minRedeemPoints,
      maxRedeemPctOfBill: Number(v.loyaltyMaxRedeemPctOfBill) || loyalty.loyaltyConfig.maxRedeemPctOfBill,
      expiryDays: Number(v.loyaltyExpiryDays) || loyalty.loyaltyConfig.expiryDays,
      tiers: loyalty.loyaltyConfig.tiers.map((t) => {
        if (t.id === 'BRONZE') return { ...t, earnMultiplier: Number(v.tierBronzeMultiplier), birthdayBonusPoints: Number(v.tierBronzeBirthdayPoints) };
        if (t.id === 'SILVER') return { ...t, minLifetimePoints: Number(v.tierSilverMinPoints), earnMultiplier: Number(v.tierSilverMultiplier), birthdayBonusPoints: Number(v.tierSilverBirthdayPoints) };
        if (t.id === 'GOLD') return { ...t, minLifetimePoints: Number(v.tierGoldMinPoints), earnMultiplier: Number(v.tierGoldMultiplier), birthdayBonusPoints: Number(v.tierGoldBirthdayPoints) };
        return { ...t, minLifetimePoints: Number(v.tierVipMinPoints), earnMultiplier: Number(v.tierVipMultiplier), birthdayBonusPoints: Number(v.tierVipBirthdayPoints) };
      }),
      updatedAt: new Date().toISOString(),
    };
    const sla = getTenantKitchenSlaState(tid);
    const stationTargets: Record<string, number> = {
      GRILL_BBQ: Number(v.slaGrillMinutes), TANDOOR: Number(v.slaTandoorMinutes),
      FRYER_FAST: Number(v.slaFryerMinutes), KARAHI_WOK: Number(v.slaKarahiMinutes),
      BEVERAGE_DESSERT: Number(v.slaDrinksMinutes),
    };
    for (const station of sla.stations) {
      const target = stationTargets[String(station.stationCode || '').toUpperCase()];
      if (target && target >= 2) station.targetPrepMinutes = target;
    }
    for (const channel of (sla as { channels?: Array<{ baseEtaMinutes: number }> }).channels || []) {
      channel.baseEtaMinutes = Number(v.kitchenBaseEtaMinutes) || channel.baseEtaMinutes;
    }
    const courseCfg = getPhaseDState(tid).courseFiringConfig;
    courseCfg.starterToMainGapMin = Math.max(0, Math.min(120, Math.round(Number(v.courseGapMinutes) || 0)));
    if (v.courseFiringEnabled === false) {
      courseCfg.mode = 'MANUAL';
    } else if (courseCfg.mode === 'MANUAL') {
      courseCfg.mode = 'AUTO_PACING';
    }
  } catch {
    // Settings must never break a request path; defaults remain in force.
  }
}

/**
 * Mobile-only approval cap check (0 = unlimited). Web requests never carry
 * the mobile header, so web behaviour is unchanged. Owner/Platform Admin
 * are always unlimited; the cap that applies is the approver's own level.
 */
/**
 * Khata (udhaar) limit-override cap, mobile only: when the khata tender
 * would push the customer over their credit limit, the approver's owner-set
 * cap applies to the khata amount. Within-limit khata never needs an
 * override and is never blocked by this.
 */
function khataOverrideCapExceeded(
  req: { headers: Record<string, unknown> },
  approver: { role: string } | null,
  tenders: Array<{ method?: string; type?: string; amountPaisa?: number }>,
  customerId?: string
): boolean {
  if (!approver || !customerId) return false;
  const udhaarPaisa = (tenders || [])
    .filter((t) => String(t.method || t.type || '').toUpperCase() === 'UDHAAR')
    .reduce((sum, t) => sum + Math.max(0, Math.round(Number(t.amountPaisa) || 0)), 0);
  if (udhaarPaisa <= 0) return false;
  const customer = db.customers.find((c) => c.id === customerId);
  if (!customer) return false;
  const overLimit = (customer.currentDuePaisa || 0) + udhaarPaisa > (customer.creditLimitPaisa || 0);
  if (!overLimit) return false;
  const limits = currentDiscountApprovalLimits();
  return mobileApprovalCapExceeded(req, approver.role, limits.khataOverrideManagerPaisa, limits.khataOverrideGmPaisa, udhaarPaisa);
}

function mobileApprovalCapExceeded(
  req: { headers: Record<string, unknown> },
  approverRole: string | undefined,
  managerCapPaisa: number | undefined,
  gmCapPaisa: number | undefined,
  amountPaisa: number
): boolean {
  if (!isMobileRequest(req)) return false;
  if (approverRole === 'MANAGER') return (managerCapPaisa || 0) > 0 && amountPaisa > (managerCapPaisa || 0);
  if (approverRole === 'GM') return (gmCapPaisa || 0) > 0 && amountPaisa > (gmCapPaisa || 0);
  return false;
}

type MobileDiscountCheck =
  | { ok: true; approval: DiscountApprovalRecord | null }
  | { ok: false; status: number; error: string; message: string };

/**
 * Mobile-only discount enforcement (RBAC 2026-12-20). Without the mobile
 * header (every web flow) this always passes and nothing changes. With it,
 * a positive bill discount needs a valid, unused discountApprovalId whose
 * approved discount matches the requested one (and whose fingerprint matches
 * when the request body carries a fingerprint). The record is only peeked
 * here; markDiscountApprovalUsed consumes it once the order write succeeds,
 * so a failed tender never burns an approval.
 */
function checkMobileDiscountApproval(
  req: { headers: Record<string, unknown>; body?: unknown },
  discount: { discountPercentBps?: number; discountPaisa?: number }
): MobileDiscountCheck {
  if (!isMobileRequest(req)) return { ok: true, approval: null };
  const reqBps = Math.round(Number(discount.discountPercentBps) || 0);
  const reqPaisa = Math.round(Number(discount.discountPaisa) || 0);
  if (reqBps <= 0 && reqPaisa <= 0) return { ok: true, approval: null };
  const body = (req.body || {}) as { discountApprovalId?: unknown; fingerprint?: unknown };
  const approvalId = typeof body.discountApprovalId === 'string' ? body.discountApprovalId.trim() : '';
  const approval = approvalId ? discountApprovals().find((a) => a.id === approvalId) : undefined;
  const required: MobileDiscountCheck = {
    ok: false,
    status: 403,
    error: 'DISCOUNT_APPROVAL_REQUIRED',
    message: 'Mobile discount needs a Supervisor/Manager/GM/Owner PIN approval for this exact discount.',
  };
  if (!approval || approval.usedAt) return required;
  const paisaMatches = reqPaisa > 0 && approval.discountPaisa === reqPaisa;
  const bpsMatches = reqBps > 0 && approval.discountPercentBps === reqBps;
  if ((reqPaisa > 0 && !paisaMatches) || (reqBps > 0 && !bpsMatches) || (!paisaMatches && !bpsMatches)) {
    return required;
  }
  const fingerprint = typeof body.fingerprint === 'string' ? body.fingerprint.trim() : '';
  if (fingerprint && approval.fingerprint && approval.fingerprint !== fingerprint) return required;
  return { ok: true, approval };
}

function markDiscountApprovalUsed(approval: DiscountApprovalRecord | null, orderId?: string): void {
  if (!approval || approval.usedAt) return;
  approval.usedAt = new Date().toISOString();
  if (orderId) approval.usedOnOrderId = orderId;
}

/**
 * Verifies a Head Chef, Manager, or Owner override PIN strictly against live active staff records.
 */
function verifyChefOrManagerPin(pin?: string): StaffMember | null {
  const clean = (pin || '').trim();
  if (!clean) return null;
  return (
    db.staff.find(
      (s) =>
        s.status !== 'DISABLED' &&
        matchesStaffPin(s, clean) &&
        (s.role === 'KITCHEN' || s.role === 'MANAGER' || s.role === 'OWNER')
    ) || null
  );
}

const KNOWN_DEMO_PINS = ['1111', '2222', '3333', '4444', '8888', '9999'];

function ensureSecurityMigrations(snapshot: RektrsDatabase, tenantId?: string): boolean {
  let mutated = false;
  // Production hardening: known demo PINs survive only in the training
  // sandbox (or when demo seeds are explicitly allowed). On a real tenant
  // they are cleared so the owner must set real PINs before terminal use.
  const clearKnownDemoPins =
    isStrictProductionMode() &&
    tenantId !== 'rektrs-sandbox' &&
    process.env['ALLOW_DEMO_SEEDS'] !== 'true';
  for (const s of snapshot.staff) {
    if (clearKnownDemoPins) {
      const knownPlain = Boolean(s.pin && KNOWN_DEMO_PINS.includes(s.pin));
      const knownHashed = Boolean(
        s.pinHash && KNOWN_DEMO_PINS.some((candidate) => verifyStaffPin(candidate, s.pinHash as string))
      );
      if (knownPlain || knownHashed) {
        delete s.pin;
        delete s.pinHash;
        mutated = true;
        continue;
      }
    }
    if (s.pin && !s.pinHash) {
      s.pinHash = hashStaffPin(s.pin);
      delete s.pin;
      mutated = true;
    }
  }
  if (!Array.isArray(snapshot.intercomPings)) {
    snapshot.intercomPings = [];
  }
  if (!snapshot.nvrWebhook) {
    snapshot.nvrWebhook = {
      enabled: false,
      endpointUrl: '',
      cameraPrefix: 'CAM-01',
      lastStatus: 'UNCONFIGURED',
      deliveryLog: [],
    };
  }
  if (!Array.isArray(snapshot.fiscalOutbox)) {
    snapshot.fiscalOutbox = [];
  }
  // Fiscal queue hygiene (owner 2026-12-17): a No-Tax tenant must never
  // carry pending fiscal entries (grandfathered fiscal modules alone do
  // not create a tax obligation), voided orders' entries are cancelled,
  // and KDS tickets of paid/voided orders are closed. SYNCED history and
  // genuinely tax-configured tenants' pending entries are preserved.
  {
    const snapModules = Array.isArray(snapshot.modules) ? snapshot.modules : [];
    const snapModuleOn = (id: string) =>
      snapModules.some((m) => m.id === id && m.active);
    const snapTaxChargeable = isOrderTaxChargeable({
      taxConfig: snapshot.taxConfig || { cashTaxBps: 0, digitalTaxBps: 0, dualTaxEnabled: false, taxAuthority: 'NONE' },
      profile: snapshot.enterpriseProfile || null,
      dualTaxEnabled: snapModuleOn('P-01') || snapModuleOn('P-02') || snapModuleOn('P-03'),
      zatcaEnabled: snapModuleOn('P-09'),
    });
    const orderStatusById = new Map((snapshot.orders || []).map((o) => [o.id, o.status]));
    const keptFiscal = snapshot.fiscalOutbox.filter((f) => {
      if (f.status === 'SYNCED') return true;
      if (!snapTaxChargeable) return false;
      const fst = orderStatusById.get(f.orderId);
      if (fst === 'VOIDED' || fst === 'REFUNDED') return false;
      return true;
    });
    if (keptFiscal.length !== snapshot.fiscalOutbox.length) {
      snapshot.fiscalOutbox = keptFiscal;
      mutated = true;
    }
    if (!snapTaxChargeable) {
      for (const o of snapshot.orders || []) {
        if (o.fiscalInvoiceNo && String(o.fiscalInvoiceNo).startsWith('PROVISIONAL-')) {
          o.fiscalInvoiceNo = undefined;
          o.fiscalProvider = undefined;
          mutated = true;
        }
      }
    }
    if (Array.isArray(snapshot.kdsTickets)) {
      const keptKds = snapshot.kdsTickets.filter((k) => {
        const st = orderStatusById.get(k.orderId);
        return st !== 'PAID' && st !== 'VOIDED' && st !== 'REFUNDED';
      });
      if (keptKds.length !== snapshot.kdsTickets.length) {
        snapshot.kdsTickets = keptKds;
        mutated = true;
      }
    }
  }
  // Phase A trust fix: invented seed rows must not survive on a real
  // tenant. The demo/sandbox tenant may keep its demo data.
  const isDemoTenant =
    tenantId === 'rektrs-sandbox' ||
    tenantId === 'demo-restaurant' ||
    process.env['ALLOW_DEMO_SEEDS'] === 'true';
  if (!isDemoTenant) {
    // Owner cleanup 2026-12-17: seeded raw items/stock must not survive on
    // a real tenant. Only known seed ids are removed; items the restaurant
    // added itself (and all employees) are preserved.
    const seededIngredientIds = new Set([
      'ing-chicken','ing-beef','ing-tomato','ing-potato','ing-oil',
      'ing-flour','ing-bun','ing-lemon','ing-pkg',
    ]);
    if (Array.isArray(snapshot.ingredients)) {
      const kept = snapshot.ingredients.filter((i) => !seededIngredientIds.has(i.id));
      if (kept.length !== snapshot.ingredients.length) { snapshot.ingredients = kept; mutated = true; }
    }
    const keptIngredientIds = new Set((snapshot.ingredients || []).map((i) => i.id));
    if (Array.isArray(snapshot.warehouseBalances)) {
      const kept = snapshot.warehouseBalances.filter((b) => keptIngredientIds.has(b.ingredientId));
      if (kept.length !== snapshot.warehouseBalances.length) { snapshot.warehouseBalances = kept; mutated = true; }
      const validWarehouseIds = new Set(['wh-main', 'wh-kitchen', 'wh-barbecue', 'wh-bar']);
      for (const b of snapshot.warehouseBalances) {
        if (!validWarehouseIds.has(b.warehouseId)) { b.warehouseId = 'wh-main'; mutated = true; }
      }
    }
    // Exactly the four owner warehouses on a real tenant.
    const ownerWarehouses = buildDefaultWarehouses();
    const currentNames = (snapshot.warehouses || []).map((w) => w.name).join('|');
    if (currentNames !== ownerWarehouses.map((w) => w.name).join('|')) {
      snapshot.warehouses = ownerWarehouses;
      mutated = true;
    }
    // Seeded demo riders must not survive on a real tenant; riders the
    // restaurant added itself are preserved.
    if (Array.isArray(snapshot.riders)) {
      const seededRiderIds = new Set(['rid-1', 'rid-2', 'rid-3']);
      const kept = snapshot.riders.filter((r) => !seededRiderIds.has(r.id));
      if (kept.length !== snapshot.riders.length) { snapshot.riders = kept; mutated = true; }
    }
    // Aggregator channels still carrying the exact seed sales fingerprint
    // are zeroed and paused; real recorded sales are never touched.
    if (Array.isArray(snapshot.aggregators)) {
      const seededAggregatorSales: Record<string, { ordersToday: number; salesPaisa: number }> = {
        FOODPANDA: { ordersToday: 28, salesPaisa: 5420000 },
        KRAVE_MART: { ordersToday: 11, salesPaisa: 1890000 },
        YANGO_FOOD: { ordersToday: 15, salesPaisa: 2640000 },
      };
      for (const agg of snapshot.aggregators) {
        const seed = seededAggregatorSales[agg.id];
        if (seed && agg.ordersToday === seed.ordersToday && agg.salesPaisa === seed.salesPaisa) {
          agg.ordersToday = 0;
          agg.salesPaisa = 0;
          agg.paused = true;
          mutated = true;
        }
      }
    }
    // Seeded wizard merchant ids are stripped on a real tenant; a wizard
    // the tenant configured itself (any other merchant id) is preserved.
    if (Array.isArray(snapshot.modules)) {
      const seededWizardMerchantIds = new Set([
        'PRA-LHR-88412', 'JC-MC-49201', 'EP-STORE-7192',
        'RAAST-REKTRS-01', 'SENDQON-WA-92300', 'FP-PK-GULBERG3',
      ]);
      for (const m of snapshot.modules) {
        if (m.wizardMeta?.merchantId && seededWizardMerchantIds.has(m.wizardMeta.merchantId)) {
          m.wizardConfigured = false;
          m.wizardMeta = undefined;
          mutated = true;
        }
      }
    }
  }
  if (!isDemoTenant && snapshot.enterprise) {
    const seededIds = new Set([
      'wai-1','wai-2','tr-1','tr-2','fr-1','fr-2','fr-3','cat-1','cat-2',
      'po-101','po-102','node-1','node-2','node-3',
    ]);
    const ent = snapshot.enterprise as unknown as Record<string, unknown>;
    for (const key of ['whatsappAiOrders','commissaryTransfers','franchises','cateringEvents','supplierPOs','lanMeshNodes']) {
      const arr = ent[key];
      if (Array.isArray(arr)) {
        const kept = arr.filter((row) => !seededIds.has(String((row as { id?: string })?.id || '')));
        if (kept.length !== arr.length) { ent[key] = kept; mutated = true; }
      }
    }
    const forecasts = ent['prepForecasts'];
    if (Array.isArray(forecasts)) {
      const seededForecastItems = new Set(['item-zinger','item-karahi','item-malai','item-margarita']);
      const kept = forecasts.filter((row) => !seededForecastItems.has(String((row as { itemId?: string })?.itemId || '')));
      if (kept.length !== forecasts.length) { ent['prepForecasts'] = kept; mutated = true; }
    }
    if (Array.isArray(snapshot.giftCards)) {
      const seededCodes = new Set(['REK-GC-1000','REK-GC-2500','REK-GC-5000']);
      const kept = snapshot.giftCards.filter((g) => !seededCodes.has(g.code));
      if (kept.length !== snapshot.giftCards.length) { snapshot.giftCards = kept; mutated = true; }
    }
    if (Array.isArray(snapshot.feedbacks)) {
      const kept = snapshot.feedbacks.filter((f) => f.id !== 'fb-1' && f.id !== 'fb-2');
      if (kept.length !== snapshot.feedbacks.length) { snapshot.feedbacks = kept; mutated = true; }
    }
  }
  return mutated;
}

async function refreshTenantIntegrationsCache(tenantId: string): Promise<StoredBranchIntegrationRow[]> {
  const [rows, events] = await Promise.all([
    listBranchIntegrationsFromSql(tenantId),
    listWebhookEventsFromSql(tenantId),
  ]);
  tenantIntegrationsCache.set(tenantId, rows);
  tenantWebhookEventsCache.set(tenantId, events);
  bumpContextGeneration(tenantId);
  return rows;
}

async function ensureTenantLoadedForRequest(
  targetTenantId: string
): Promise<{ tenantId: string; db: RektrsDatabase; isSandbox: boolean }> {
  if (!sqlBootstrapped) {
    try {
      await ensureTenantsSeeded(createSeedForTenant);
      const sqlTenants = await listTenantsFromSql();
      // Preserve any Zill Bill tenants already added to in-memory directory before SQL bootstrap
      const byId = new Map(sqlTenants.map((t) => [t.id, t]));
      for (const mem of tenantsDirectory) {
        if (!byId.has(mem.id)) byId.set(mem.id, mem);
      }
      tenantsDirectory = Array.from(byId.values());
      sqlBootstrapped = true;
    } catch (err) {
      if (isStrictProductionMode()) {
        throw new ProductionDatabaseRequiredError(
          `PostgreSQL bootstrap failed in production mode: ${err instanceof Error ? err.message : String(err)}`
        );
      }
      console.warn('[server] SQL bootstrap unavailable in dev mode, continuing with local dev store:', err instanceof Error ? err.message : String(err));
      sqlBootstrapped = true;
    }
  }
  const matchedMeta = tenantsDirectory.find(
    (t) => t.id === targetTenantId || t.slug === targetTenantId
  );
  if (!matchedMeta && isStrictProductionMode()) {
    // Fail closed: an unknown tenant must never silently resolve to the
    // flagship/default tenant (cross-tenant data exposure).
    const notFound = new Error(`Tenant "${targetTenantId}" not found.`) as Error & {
      statusCode?: number;
      code?: string;
    };
    notFound.statusCode = 404;
    notFound.code = 'TENANT_NOT_FOUND';
    throw notFound;
  }
  const resolvedId = matchedMeta?.id || targetTenantId || DEFAULT_TENANT_ID;

  let cached = tenantCache.get(resolvedId);
  if (!cached) {
    let fromSql: { state: RektrsDatabase; version: number } | null = null;
    try {
      fromSql = await loadTenantSnapshotFromSql(resolvedId);
    } catch (err) {
      if (isStrictProductionMode()) {
        throw new ProductionDatabaseRequiredError(
          `Failed loading tenant snapshot from PostgreSQL: ${err instanceof Error ? err.message : String(err)}`
        );
      }
      fromSql = null;
    }
    if (fromSql) {
      cached = fromSql.state;
      setCachedSnapshotVersion(resolvedId, fromSql.version);
    } else if (isStrictProductionMode()) {
      // A directory tenant with no snapshot is data corruption, not a cue
      // to fabricate demo data in production.
      throw new ProductionDatabaseRequiredError(
        `Tenant "${resolvedId}" snapshot not found in PostgreSQL.`
      );
    } else {
      cached = createSeedForTenant({
        tenantId: resolvedId,
        tenantName: matchedMeta?.name || 'Rektrs Flagship BBQ & Burgers',
        branchName: matchedMeta?.branchName || 'Gulberg III Flagship',
        currency: matchedMeta?.currency || 'PKR',
        packageTier: matchedMeta?.packageTier || 'SCALE',
        isSandbox: matchedMeta?.isSandbox,
      });
      ensureSecurityMigrations(cached, resolvedId);
      void saveTenantSnapshotToSql(resolvedId, cached).catch(() => {});
    }
    const migrated = ensureSecurityMigrations(cached, resolvedId);
    putTenantCache(resolvedId, cached);
    if (migrated) {
      void saveTenantSnapshotToSql(resolvedId, cached).catch(() => {});
    }
  }
  if (!tenantSendqonCache.has(resolvedId)) {
    const outbox = await listSendqonOutboxFromSql(resolvedId);
    tenantSendqonCache.set(resolvedId, outbox);
  }
  if (!tenantIntegrationsCache.has(resolvedId)) {
    await refreshTenantIntegrationsCache(resolvedId);
  }

  return {
    tenantId: resolvedId,
    db: cached,
    isSandbox: Boolean(matchedMeta?.isSandbox || resolvedId === 'rektrs-sandbox'),
  };
}

function updateDirectoryMetadata(tid: string, snapshot: RektrsDatabase): void {
  const activePaid = snapshot.modules.filter((m) => m.active && m.pricePkr > 0);
  const grossMrr = activePaid.reduce((s, m) => s + m.pricePkr, 0);
  const netMrr =
    activePaid.length > 0 ? Math.max(0, grossMrr - Math.min(2000, activePaid[0].pricePkr)) : 0;
  tenantsDirectory = tenantsDirectory.map((t) =>
    t.id === tid
      ? {
          ...t,
          branchName: snapshot.branchName,
          currency: snapshot.currency as CurrencyCode,
          monthlyMrrPkr: t.isSandbox ? 0 : netMrr,
        }
      : t
  );
}

function broadcastSnapshotSync(tid: string, snapshot: RektrsDatabase, eventReason?: string): void {
  const scope = getRequestScopeOrNull();
  const reason = eventReason || scope?.action || 'STATE_SYNC';
  const excludeClientId = scope?.clientId;
  broadcastTenantEvent(
    tid,
    'sync:update',
    {
      reason,
      actor: scope?.user?.name || 'System',
      branchName: snapshot.branchName,
      activeTicketsCount: snapshot.kdsTickets.filter((k) => k.status !== 'BUMPED').length,
      ordersCount: snapshot.orders.length,
    },
    excludeClientId
  );
}

async function saveDbAsync(eventReason?: string): Promise<number> {
  const scope = getRequestScopeOrNull();
  const tid = scope?.tenantId || DEFAULT_TENANT_ID;
  // Context-cache freshness: bump synchronously so the next
  // /session/context poll rebuilds even while the snapshot persist
  // below (which bumps snapshotVersion) is still in flight.
  bumpContextGeneration(tid);
  const snapshot = scope?.db || fallbackDb;
  // DB-003: Persist durably FIRST; update cache & broadcast only AFTER commit succeeds
  const version = await saveTenantSnapshotToSql(tid, snapshot);
  putTenantCache(tid, snapshot);
  broadcastSnapshotSync(tid, snapshot, eventReason);
  updateDirectoryMetadata(tid, snapshot);
  return version;
}

const pendingSnapshotSaves = new Set<Promise<unknown>>();

function saveDb(eventReason?: string) {
  const scope = getRequestScopeOrNull();
  const tid = scope?.tenantId || DEFAULT_TENANT_ID;
  bumpContextGeneration(tid);
  const snapshot = scope?.db || fallbackDb;
  putTenantCache(tid, snapshot);
  broadcastSnapshotSync(tid, snapshot, eventReason);
  const pending = saveTenantSnapshotToSql(tid, snapshot)
    .then(() => {
      updateDirectoryMetadata(tid, snapshot);
    })
    .catch((err) => {
      logJson('ERROR', 'snapshot_persist_failed', {
        tenantId: tid,
        error: err instanceof Error ? err.message : String(err),
      });
      // Rethrow so the await-critical-writes middleware can fail the
      // response instead of reporting success for an unpersisted write.
      throw err;
    });
  pendingSnapshotSaves.add(pending);
  void pending.catch(() => undefined).finally(() => pendingSnapshotSaves.delete(pending));
  return pending;
}

/**
 * Critical-write durability: every mutating API response is held until
 * snapshot saves triggered during the request have actually persisted.
 * A persist failure turns a would-be success response into an honest
 * 500 PERSIST_FAILED instead of silently losing the write on crash.
 */
function awaitCriticalWritesMiddleware(req: Request, res: Response, next: NextFunction) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }
  const originalJson = res.json.bind(res);
  let settled = false;
  res.json = ((body: unknown) => {
    if (settled || pendingSnapshotSaves.size === 0 || res.statusCode >= 400) {
      return originalJson(body);
    }
    settled = true;
    const pending = Array.from(pendingSnapshotSaves);
    void Promise.all(pending)
      .then(() => originalJson(body))
      .catch(() => {
        res.status(500);
        originalJson({
          error: 'PERSIST_FAILED',
          message: 'Your change could not be saved to the database. Please retry.',
        });
      });
    return res;
  }) as Response['json'];
  next();
}

function pushSendqonMessage(
  msg: Omit<SendqonMessage, 'id' | 'createdAt'>,
  opts?: { verifiedLiveDelivery?: boolean }
) {
  const tid = getActiveTenantId();
  // Never fabricate a "SENT" status unless a real live WhatsApp Cloud API call returned HTTP 2xx.
  const honestStatus: SendqonMessage['status'] =
    msg.status === 'SENT' && !opts?.verifiedLiveDelivery ? 'QUEUED_LOCAL' : msg.status;
  const sanitizedMsg: Omit<SendqonMessage, 'id' | 'createdAt'> = {
    ...msg,
    status: honestStatus,
  };
  const optimistic: SendqonMessage = {
    id: `sq-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    ...sanitizedMsg,
    createdAt: new Date().toISOString(),
  };
  const list = tenantSendqonCache.get(tid) || [];
  list.unshift(optimistic);
  if (list.length > 200) list.length = 200;
  tenantSendqonCache.set(tid, list);
  bumpContextGeneration(tid);
  void logSendqonMessageToSql(tid, sanitizedMsg).then((saved) => {
    const idx = list.findIndex((x) => x.id === optimistic.id);
    if (idx >= 0) list[idx] = { ...saved, visualChart: msg.visualChart };
    bumpContextGeneration(tid);
  });
  return optimistic;
}

function isModuleActive(moduleId: ModuleId): boolean {
  const mod = db.modules.find((m) => m.id === moduleId);
  if (!mod?.active) return false;
  // feature_modules is canonical (Super Admin switchboard): tenant-side
  // active status syncs from it — canonical OFF means effectively OFF
  // here too, whatever the tenant toggle says.
  try {
    return isLegacyModuleCanonicallyEnabled(
      getTenantFeatureModulesState(getActiveTenantId()),
      moduleId
    );
  } catch {
    return true;
  }
}

/**
 * Two-kitchen routing: split one order's KDS ticket per configured kitchen
 * (items by station) so each kitchen sees and bumps only its own items.
 * KOT-only kitchens get no KDS ticket. Unassigned stations go to Expo.
 * No kitchens configured = previous single-ticket behaviour.
 */
function pushKdsTicketsSplitByKitchen(
  base: {
    id: string;
    orderId: string;
    orderNumber: string;
    channel: OrderChannel;
    tableName?: string;
    waiterOrCashier: string;
    status: 'ACTIVE' | 'HOLD_FOR_RIDER' | 'HELD_COURSE' | 'BUMPED';
    courseNo?: 1 | 2 | 3;
    createdAt: string;
    virtualBrand?: string;
  },
  items: OrderItem[]
): void {
  const kitchens = (db.enterpriseProfile?.kitchens || []).filter((k) => k.enabled);
  if (kitchens.length === 0) {
    db.kdsTickets.push({ ...base, stationFilter: 'All', elapsedSecondsOffset: 0, items });
    return;
  }
  const assigned = new Set<string>();
  for (const kitchen of kitchens) {
    const kitchenItems = items.filter((it) => kitchen.stations.includes(it.station));
    if (kitchenItems.length === 0) continue;
    kitchenItems.forEach((it) => assigned.add(it.lineId));
    if (kitchen.output === 'KOT') continue; // paper-KOT kitchen: no KDS ticket
    db.kdsTickets.push({
      ...base,
      id: `${base.id}-${kitchen.id}`,
      stationFilter: kitchen.name,
      elapsedSecondsOffset: 0,
      items: kitchenItems,
    });
  }
  const unassigned = items.filter((it) => !assigned.has(it.lineId));
  if (unassigned.length > 0) {
    db.kdsTickets.push({
      ...base,
      id: `${base.id}-expo`,
      stationFilter: 'All',
      elapsedSecondsOffset: 0,
      items: unassigned,
    });
  }
}

/**
 * Cashier Print Station: when enabled, every fired/paid order queues one
 * KOT print job per kitchen on the server. Waiter mobiles never connect to
 * printers; the cashier terminal (both printers paired there) claims jobs
 * and auto-prints each on its kitchen's printer, then ACKs. Jobs survive
 * cashier offline periods and are deduped per order+kitchen.
 */
function enqueueKotPrintJobs(base: {
  orderId: string;
  orderNumber: string;
  channel: string;
  tableName?: string;
  waiterOrCashier: string;
  orderNote?: string;
}, items: OrderItem[], force = false): KotPrintJob[] {
  const profile = db.enterpriseProfile;
  if (!profile?.printStationEnabled) return [];
  if (!Array.isArray(db.kotPrintJobs)) db.kotPrintJobs = [];
  const kdsOff = profile.kdsDisplayEnabled === false || !isModuleActive('M-01');
  const kitchens = (profile.kitchens || []).filter((k) => k.enabled);
  const now = new Date().toISOString();
  const created: KotPrintJob[] = [];
  const push = (kitchenId: string, kitchenName: string, jobItems: OrderItem[], printerId?: string) => {
    if (jobItems.length === 0) return;
    const dedupeKey = force ? `${base.orderId}:${kitchenId}:${base.orderNumber}:reprint-${Date.now()}` : `${base.orderId}:${kitchenId}:${base.orderNumber}`;
    if (db.kotPrintJobs!.some((j) => j.dedupeKey === dedupeKey && j.status !== 'FAILED')) return;
    const job: KotPrintJob = {
      id: `kpj-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      dedupeKey,
      orderId: base.orderId,
      orderNumber: base.orderNumber,
      kitchenId,
      kitchenName,
      printerId: printerId || profile.printRouting?.defaultKotPrinterId,
      channel: base.channel,
      tableName: base.tableName,
      waiterOrCashier: base.waiterOrCashier,
      items: jobItems,
      orderNote: base.orderNote,
      branchName: db.branchName,
      status: 'QUEUED',
      attempts: 0,
      createdAt: now,
      updatedAt: now,
    };
    db.kotPrintJobs!.push(job);
    created.push(job);
    // P02 print ka ek malik: wahi KOT desktop app ki durable queue mein
    // bhi jata hai (sourceId = dedupeKey). Agent running ho to browser
    // station claim band hai — ek KOT, ek print, ek record.
    try {
      enqueueDesktopOwnerJob({
        tenantId: getActiveTenantId(),
        documentType: 'KOT',
        sourceId: dedupeKey,
        kitchenId,
        kitchenName,
        payload: buildKotEscPos({
          orderNumber: base.orderNumber,
          channel: base.channel,
          tableName: base.tableName,
          waiterOrCashier: base.waiterOrCashier,
          kitchenName,
          items: jobItems,
          orderNote: base.orderNote,
          branchName: db.branchName,
        }),
      });
    } catch {
      // Mirror fail ho to asal queue job mehfooz hai; print ruke nahi.
    }
  };
  if (kitchens.length === 0) {
    if (kdsOff) push('kitchen-1', 'Kitchen 1', items);
  } else {
    const assigned = new Set<string>();
    for (const kitchen of kitchens) {
      const kitchenItems = items.filter((it) => !assigned.has(it.lineId) && kitchen.stations.includes(it.station));
      if (kitchenItems.length === 0) continue;
      kitchenItems.forEach((it) => assigned.add(it.lineId));
      const shouldPrint =
        kitchen.output === 'KOT' || kitchen.output === 'BOTH' ||
        (kitchen.output === 'KDS' && kdsOff) ||
        (kitchen.output === 'AUTO' && kdsOff);
      if (shouldPrint) push(kitchen.id, kitchen.name, kitchenItems, kitchen.printerId);
    }
    const unassigned = items.filter((it) => !assigned.has(it.lineId));
    if (unassigned.length > 0 && kdsOff) push('expo', 'Expo', unassigned);
  }
  if (db.kotPrintJobs.length > 300) {
    db.kotPrintJobs = db.kotPrintJobs.slice(-300);
  }
  if (created.length > 0) {
    broadcastTenantEvent(getActiveTenantId(), 'kot-print:queued', {
      jobs: created.map((j) => ({ id: j.id, orderNumber: j.orderNumber, kitchenId: j.kitchenId })),
    });
  }
  return created;
}

function requireModule(moduleId: ModuleId) {
  return (_req: Request, res: Response, next: NextFunction) => {
    if (!isModuleActive(moduleId)) {
      res.status(403).json({
        error: 'MODULE_NOT_ACTIVE',
        moduleId,
        message: 'This feature is currently switched off for your restaurant. Enable it from your tenant dashboard Modules tab.',
      });
      return;
    }
    next();
  };
}

function dispatchNvrWebhook(event: string, detail: string, bookmarkId: string) {
  const tid = getActiveTenantId();
  const branchSnapshot = getRequestScopeOrNull()?.db || fallbackDb;
  if (!branchSnapshot.nvrWebhook) {
    branchSnapshot.nvrWebhook = {
      enabled: false,
      endpointUrl: '',
      cameraPrefix: 'CAM-01',
      lastStatus: 'UNCONFIGURED',
      deliveryLog: [],
    };
  }
  const cfg = branchSnapshot.nvrWebhook;
  const entryId = `nvr-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const now = new Date().toISOString();
  const url = cfg.endpointUrl.trim();

  if (!cfg.enabled || !url) {
    cfg.lastDeliveredAt = now;
    cfg.lastStatus = 'UNCONFIGURED (Add live HTTPS NVR endpoint in Integrations)';
    cfg.deliveryLog.unshift({
      id: entryId,
      event,
      bookmarkId,
      status: 'UNCONFIGURED',
      detail: `${detail} · Local Audit Bookmark Logged (NVR HTTP endpoint not configured)`,
      createdAt: now,
    });
    if (cfg.deliveryLog.length > 20) cfg.deliveryLog.length = 20;
    return;
  }

  void validateOutboundHttpUrl(url).then((check) => {
    if (!check.ok) {
      cfg.lastDeliveredAt = now;
      cfg.lastStatus = `Blocked URL: ${check.reason}`;
      cfg.deliveryLog.unshift({
        id: entryId,
        event,
        bookmarkId,
        status: 'FAILED',
        detail: `${url} (${check.reason})`,
        createdAt: now,
      });
      if (cfg.deliveryLog.length > 20) cfg.deliveryLog.length = 20;
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    void fetch(check.url.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Rektrs-POS-NVR/4.0' },
      body: JSON.stringify({
        source: 'REKTRS_POS_M08',
        tenantId: tid,
        branchName: branchSnapshot.branchName,
        cameraPrefix: cfg.cameraPrefix || 'CAM-01',
        bookmarkId,
        event,
        detail,
        timestamp: now,
      }),
      signal: controller.signal,
    })
      .then((resp) => {
        clearTimeout(timeout);
        const ok = resp.ok;
        cfg.lastDeliveredAt = now;
        cfg.lastStatus = ok ? `HTTP ${resp.status} OK` : `HTTP ${resp.status} Error`;
        cfg.deliveryLog.unshift({
          id: entryId,
          event,
          bookmarkId,
          status: ok ? 'SENT' : 'FAILED',
          detail: `${url} (${resp.status})`,
          createdAt: now,
        });
        if (cfg.deliveryLog.length > 20) cfg.deliveryLog.length = 20;
      })
      .catch((err) => {
        clearTimeout(timeout);
        cfg.lastDeliveredAt = now;
        cfg.lastStatus = `Failed: ${err instanceof Error ? err.message : 'Timeout'}`;
        cfg.deliveryLog.unshift({
          id: entryId,
          event,
          bookmarkId,
          status: 'FAILED',
          detail: `${url} (${err instanceof Error ? err.message : 'Unreachable'})`,
          createdAt: now,
        });
        if (cfg.deliveryLog.length > 20) cfg.deliveryLog.length = 20;
      });
  });
}

function addAudit(
  actor: string,
  role: string,
  action: string,
  detail: string,
  severity: AuditLogEntry['severity'] = 'INFO',
  cctvBookmarkId?: string,
  dualActor?: DualActorOverrideAudit
) {
  const entry: AuditLogEntry = {
    id: `aud-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    timestamp: new Date().toISOString(),
    actor,
    role,
    action,
    detail,
    severity,
    cctvBookmarkId,
    ...(dualActor
      ? {
          requestedById: dualActor.requestedById,
          requestedByName: dualActor.requestedByName,
          requestedByRole: dualActor.requestedByRole,
          approvedById: dualActor.approvedById,
          approvedByName: dualActor.approvedByName,
          approvedByRole: dualActor.approvedByRole,
          overrideType: dualActor.overrideType,
        }
      : {}),
  };
  db.auditLogs.unshift(entry);
  // Keep a generous 500-entry rolling cache in snapshot; permanent append-only records live in Cloud SQL audit_logs table.
  if (db.auditLogs.length > 500) db.auditLogs.length = 500;
  if (cctvBookmarkId) {
    dispatchNvrWebhook(action, detail, cctvBookmarkId);
  }
}

// When a bill is paid/refunded, identical open copies (same table+items)
// must not stay standing in Open/Parked — void them with audit.
function voidDuplicateOpenOrders(canonical: Order, actorName: string, actorRole: string): string[] {
  const sig = (o: Order) => (o.items || []).map((i) => `${i.itemId}:${i.qty}`).sort().join('|');
  const voided: string[] = [];
  for (const dup of db.orders) {
    if (dup.id === canonical.id || (dup.status !== 'HELD' && dup.status !== 'FIRED')) continue;
    if ((dup.tableId || '') !== (canonical.tableId || '')) continue;
    const canonQty = new Map<string, number>();
    for (const i of canonical.items || []) canonQty.set(i.itemId, (canonQty.get(i.itemId) || 0) + i.qty);
    const isSubset = (dup.items || []).length > 0 && (dup.items || []).every((i) => (canonQty.get(i.itemId) || 0) >= i.qty);
    if (sig(dup) !== sig(canonical) && !isSubset) continue;
    dup.status = 'VOIDED';
    dup.voidReason = `Duplicate open copy of settled ${canonical.orderNumber}`;
    dup.voidReasonCode = 'DUPLICATE';
    db.kdsTickets = db.kdsTickets.filter((k) => k.orderId !== dup.id);
    if (Array.isArray(db.fiscalOutbox)) db.fiscalOutbox = db.fiscalOutbox.filter((f) => f.orderId !== dup.id || f.status === 'SYNCED');
    if (dup.tableId) { const t = db.tables.find((x) => x.id === dup.tableId); if (t && t.activeOrderId === dup.id) { t.status='FREE'; t.activeOrderId=undefined; t.billPaisa=undefined; t.guestsCount=undefined; t.occupiedSeatNos=undefined; } }
    voided.push(dup.orderNumber);
    addAudit(actorName, actorRole, 'DUPLICATE_OPEN_ORDER_VOIDED', `${dup.orderNumber} open duplicate voided after ${canonical.orderNumber} settled (${canonical.status}).`, 'WARNING');
  }
  return voided;
}

function addBalancedJournal(
  ref: string,
  sourceModule: string,
  description: string,
  lines: JournalEntry['lines']
): JournalEntry {
  const totalDebit = lines.reduce((sum, l) => sum + l.debitPaisa, 0);
  const totalCredit = lines.reduce((sum, l) => sum + l.creditPaisa, 0);
  const balanced = totalDebit === totalCredit;
  if (!balanced) {
    throw new Error(`Unbalanced journal rejected (${ref}): debit ${totalDebit} != credit ${totalCredit}`);
  }
  const jrn: JournalEntry = {
    id: `jrn-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    ref,
    sourceModule,
    description,
    createdAt: new Date().toISOString(),
    lines,
    balanced,
  };
  db.journals.unshift(jrn);
  // F1: No 500-entry silent truncation — dual-post into normalized GL engine.
  try {
    const scope = getRequestScopeOrNull();
    if (scope?.tenantId && lines.length >= 2) {
      postNormalizedGlJournal(scope.tenantId, {
        ref,
        branchId: db.branchName || 'HQ',
        sourceModule,
        sourceDocId: jrn.id,
        description,
        createdBy: getCurrentUser()?.name || 'System',
        allowLegacyCodeMap: true,
        lines: lines.map((l) => ({
          accountCode: l.accountCode,
          accountName: l.accountName,
          debitPaisa: l.debitPaisa,
          creditPaisa: l.creditPaisa,
        })),
      });
    }
  } catch (glErr) {
    // GL-1: Never silently swallow GL posting errors — log into visible GL Dead-Letter Queue
    const tid = getRequestScopeOrNull()?.tenantId;
    if (tid) {
      recordGlPostingFailure(tid, {
        ref,
        sourceModule,
        sourceDocId: jrn.id,
        errorMessage: glErr instanceof Error ? glErr.message : String(glErr),
        payload: { lineCount: lines.length, accountCodes: lines.map((l) => l.accountCode) },
      });
    }
  }
  return jrn;
}

// GL-2: Compute & post live recipe COGS (Dr 5001 / Cr 1301) — zero fake fallback percentages
function postOrderRecipeCogsToGl(
  orderNumber: string,
  channel: string,
  orderItems: Array<{ itemId?: string; qty: number }>
): { cogsPaisa: number; costNotMapped: boolean } {
  const scope = getRequestScopeOrNull();
  if (!scope?.tenantId || !orderItems.length) return { cogsPaisa: 0, costNotMapped: true };
  const db = scope.db;
  // Governing COGS = actual recipe stock deducted for this order
  // (Kitchen Warehouse RECIPE_DEPLETION logs with real avg-cost paisa).
  // Catalog costPaisa is often unset on imported menus, so trusting it
  // silently skipped COGS posting while stock still deducted.
  let totalCogs = (db.stockLogs || [])
    .filter(
      (l) =>
        l.type === 'RECIPE_DEPLETION' &&
        typeof l.reason === 'string' &&
        l.reason.includes(orderNumber)
    )
    .reduce((s, l) => s + Math.round(Number(l.costPaisa || 0)), 0);
  let unmapped = totalCogs <= 0;
  if (totalCogs <= 0) {
    for (const line of orderItems) {
      const qty = Math.max(0, Number(line.qty || 0));
      if (qty <= 0) continue;
      const menuItem = db.catalog.find((m) => m.id === line.itemId);
      const unitCost = Math.round(Number((menuItem as { costPaisa?: number } | undefined)?.costPaisa || 0));
      if (unitCost > 0) {
        totalCogs += unitCost * qty;
        unmapped = false;
      }
    }
  }
  if (totalCogs > 0) {
    try {
      postNormalizedGlJournal(scope.tenantId, {
        ref: `COGS-${orderNumber}`,
        branchId: db.branchName || 'HQ',
        sourceModule: 'LiveRecipeCOGS',
        sourceDocId: orderNumber,
        eventType: 'COGS',
        description: `Live recipe COGS for ${channel} Order ${orderNumber}`,
        createdBy: getCurrentUser()?.name || 'System',
        lines: [
          { accountCode: '5001', debitPaisa: totalCogs, creditPaisa: 0, channel },
          // Recipe stock deducts from Kitchen Warehouse (minus allowed,
          // Main replenish settles) — credit Kitchen/WIP, never Main.
          { accountCode: '1302', debitPaisa: 0, creditPaisa: totalCogs, channel },
        ],
      });
    } catch (glErr) {
      recordGlPostingFailure(scope.tenantId, {
        ref: `COGS-${orderNumber}`,
        sourceModule: 'LiveRecipeCOGS',
        sourceDocId: orderNumber,
        errorMessage: glErr instanceof Error ? glErr.message : String(glErr),
      });
    }
  }
  return { cogsPaisa: totalCogs, costNotMapped: unmapped };
}

function computeShiftCashSummary() {
  const shift = db.currentShift;
  if (!shift) {
    return {
      openingFloatPaisa: 0,
      cashSalesPaisa: 0,
      digitalSalesPaisa: 0,
      udhaarSalesPaisa: 0,
      payInPaisa: 0,
      payOutPaisa: 0,
      safeDropPaisa: 0,
      noSaleCount: 0,
      expectedCashPaisa: 0,
      grossSalesPaisa: 0,
      subtotalPaisa: 0,
      grossSalesBeforeRefundPaisa: 0,
      discountsPaisa: 0,
      serviceChargePaisa: 0,
      taxPaisa: 0,
      refundsTotalPaisa: 0,
      cashRefundsPaisa: 0,
      nonCashRefundsPaisa: 0,
      netSalesPaisa: 0,
      netSalesAfterRefundPaisa: 0,
      cogsPaisa: 0,
      orderCount: 0,
      tenders: {
        cashAppliedPaisa: 0,
        cashReceivedPaisa: 0,
        cashChangePaisa: 0,
        cardPaisa: 0,
        raastPaisa: 0,
        foodpandaPaisa: 0,
        jazzcashPaisa: 0,
        easypaisaPaisa: 0,
        udhaarPaisa: 0,
        otherDigitalPaisa: 0,
        totalAppliedPaisa: 0,
      },
    };
  }

  const fin = computeShiftFinancialSummary({ shift, orders: db.orders });
  const shiftOrders = db.orders.filter(
    (o) =>
      o.shiftId === shift.id &&
      (o.status === 'PAID' || o.status === 'SETTLED_EXTERNAL' || o.status === 'HANDED_TO_PARTNER')
  );
  let cogsPaisa = 0;
  for (const ord of shiftOrders) {
    for (const item of ord.items) {
      const cat = db.catalog.find((c) => c.id === item.itemId);
      if (cat) {
        const yieldDivisor = normalizeRecipeYieldQty(cat.recipeYieldQty);
        for (const rc of cat.recipe) {
          const ing = db.ingredients.find((i) => i.id === rc.ingredientId);
          if (ing) {
            cogsPaisa += computeLineCostPaisa(
              (rc.qtyPerUnit / yieldDivisor) * item.qty,
              ing.avgCostPaisa,
              rc.yieldPct ?? ing.defaultYieldPct ?? 100
            );
          }
        }
      }
      if (item.comboItemIds && item.comboItemIds.length > 0) {
        for (const subId of item.comboItemIds) {
          const subCat = db.catalog.find((c) => c.id === subId);
          if (!subCat) continue;
          const subYieldDivisor = normalizeRecipeYieldQty(subCat.recipeYieldQty);
          for (const rc of subCat.recipe) {
            const ing = db.ingredients.find((i) => i.id === rc.ingredientId);
            if (ing) {
              cogsPaisa += computeLineCostPaisa(
                (rc.qtyPerUnit / subYieldDivisor) * item.qty,
                ing.avgCostPaisa,
                rc.yieldPct ?? ing.defaultYieldPct ?? 100
              );
            }
          }
        }
      }
    }
  }

  return {
    ...fin,
    riderFloatIssuedPaisa: shift.cashEvents.filter((e) => e.reasonCode === 'RIDER_FLOAT_ISSUE').reduce((sum, e) => sum + e.amountPaisa, 0),
    riderFloatReturnedPaisa: shift.cashEvents.filter((e) => e.reasonCode === 'RIDER_FLOAT_RETURN').reduce((sum, e) => sum + e.amountPaisa, 0),
    cogsPaisa,
  };
}

function mergedTenantJournals(tid: string): JournalEntry[] {
  const legacy = db.journals || [];
  try {
    const legacyIds = new Set(legacy.map((j) => j.id));
    const glOnly = getGlAccountingState(tid)
      .entries.filter((e) => e.status === 'POSTED' && !(e.sourceDocId && legacyIds.has(e.sourceDocId)))
      .slice(-200)
      .map((e) => ({
        id: e.id,
        ref: e.ref,
        sourceModule: e.sourceModule,
        description: e.description,
        createdAt: e.postedAt,
        lines: e.lines.map((l) => ({
          accountCode: l.accountCode,
          accountName: l.accountName,
          debitPaisa: l.debitPaisa,
          creditPaisa: l.creditPaisa,
        })),
        balanced: e.totalDebitPaisa === e.totalCreditPaisa,
      }));
    return [...legacy, ...glOnly].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch {
    return legacy;
  }
}

/**
 * Edge Hub device token provisioning. Normal path needs NO owner
 * copy-paste: derive the token from the enrolled cashier-PC station
 * (same HMAC formula the agent accepts) and hand it to signed-in
 * terminals in ctx, so waiter/Till can talk to the LAN hub offline.
 * An owner-entered override in network settings wins. Only ever
 * called for authenticated context — the lock-screen shell carries
 * no networkSettings at all. Tenant-scoped: station must belong to
 * this tenant and be ENROLLED; most recent heartbeat wins.
 */
function resolveNetworkSettingsForCtx(tenantId: string) {
  const stored = db.enterprise?.networkSettings || EMPTY_NETWORK_SETTINGS;
  // Edge Hub running status for the cashier header badge (owner
  // 2026-12-19): enrolled desktop agent heartbeat within its TTL =
  // running; enrolled but stale / never enrolled = not running.
  // Honest server evidence only — never a fake Online.
  // P03 status ka ek sach: one heartbeat, same thresholds everywhere
  // (RUNNING <=20s, STALE <=40s amber, NOT_RUNNING after) + age +
  // printer truth from the desktop app's own device reports.
  let edgeHubStatus: StationStatus = evaluateStationStatus({ enrolled: false });
  try {
    const printerState = getTenantPrinterCoreState(tenantId);
    const stations = (printerState.stations || [])
      .filter((st) => st.status === 'ENROLLED' && st.tenantId === tenantId)
      .sort((a, b) => String(b.lastHeartbeatAt || b.enrolledAt).localeCompare(String(a.lastHeartbeatAt || a.enrolledAt)));
    const station = stations[0];
    if (station) {
      const devices = (printerState.devices || []).filter((d) => d.stationId === station.id && d.active !== false);
      const nowMs = Date.now();
      edgeHubStatus = evaluateStationStatus({
        enrolled: true,
        lastHeartbeatAt: station.lastHeartbeatAt || null,
        stationName: station.stationName || null,
        printersConnected: devices.filter((d) => evaluateDeviceLiveStatus(d, nowMs).status === 'CONNECTED').length,
        printersTotal: devices.length,
        nowMs,
      });
      // P06: fresh heartbeat address is the truth — IP change follows
      // terminals automatically; manual setting is only the fallback.
      const effective = effectiveHubLanUrl({
        storedHubLanUrl: stored.hubLanUrl,
        stationLanEndpointUrl: station.lanEndpointUrl,
        heartbeatAgeSec: edgeHubStatus.heartbeatAgeSec,
      });
      const p06 = {
        hubLanUrl: effective.hubLanUrl,
        hubLanUrlSource: effective.source,
        hubLocalName: station.lanLocalName || '',
        hubMacAddress: station.macAddress || '',
        hubDhcpEnabled: station.dhcpEnabled ?? null,
      };
      if (!stored.edgeToken && station.lanSharedSecret) {
        const derived = crypto
          .createHmac('sha256', station.lanSharedSecret)
          .update('zillbill-edge-hub-v1')
          .digest('hex');
        return { ...stored, ...p06, edgeToken: derived, edgeTokenSource: 'auto' as const, edgeHubStatus };
      }
      if (stored.edgeToken) return { ...stored, ...p06, edgeTokenSource: 'override' as const, edgeHubStatus };
      return { ...stored, ...p06, edgeToken: '', edgeTokenSource: 'none' as const, edgeHubStatus };
    }
  } catch {
    // Printer-core state unavailable: terminals simply have no token
    // yet (same as before enrollment); never break context loading.
  }
  if (stored.edgeToken) return { ...stored, edgeTokenSource: 'override' as const, edgeHubStatus };
  return { ...stored, edgeToken: '', edgeTokenSource: 'none' as const, edgeHubStatus };
}

// Waiter scoping (owner 2026-12-18): order booker/waiter ko sirf apne
// orders/tables dikhen, baaqi sab ke nahi. Cashier/manager/owner ko sab.
// Server par rok hai, sirf screen par chhupana nahi.
function waiterOwnsOrder(user: { id: string; name: string }, order: Order): boolean {
  if (order.waiterId) return order.waiterId === user.id;
  if (order.waiterName) return order.waiterName === user.name;
  // Legacy order (waiter field se pehle): table us waiter ko assigned ho to us ka.
  const tbl = order.tableId ? db.tables.find((t) => t.id === order.tableId) : undefined;
  return Boolean(tbl && (tbl.assignedWaiterId === user.id || tbl.assignedWaiterName === user.name));
}
// Bill round figure (owner 2026-12-18): total qareebi rupee par round,
// farq Round Off line mein, accounting/cash milan wahi round total.
function roundBillTotal(totalPaisa: number): { totalPaisa: number; roundOffPaisa: number } {
  const rounded = Math.round(totalPaisa / 100) * 100;
  return { totalPaisa: rounded, roundOffPaisa: rounded - totalPaisa };
}
function validatedDiscountPercentBps(raw: unknown, discountPaisa: number, subtotalPaisa: number): number | undefined {
  const bps = Math.round(Number(raw) || 0);
  if (bps <= 0 || bps > 10000 || discountPaisa <= 0 || subtotalPaisa <= 0) return undefined;
  const expected = Math.round((subtotalPaisa * bps) / 10000);
  // Asal lagi percentage hi store ho — amount us percentage se milta ho.
  return Math.abs(expected - discountPaisa) <= Math.max(100, Math.round(subtotalPaisa * 0.01)) ? bps : undefined;
}
function serviceBpsFor(svcPaisa: number, netSubtotal: number): number | undefined {
  if (svcPaisa <= 0 || netSubtotal <= 0) return undefined;
  const profile = resolveBusinessProfile(db);
  if (profile.serviceChargeEnabled === true) {
    const bps = Math.max(0, Math.min(3000, Math.round(Number(profile.serviceChargeBps ?? 1000))));
    if (bps > 0 && Math.abs(Math.round((netSubtotal * bps) / 10000) - svcPaisa) <= 1) return bps;
  }
  return Math.round((svcPaisa / netSubtotal) * 10000);
}

/**
 * Cheap cache key for /api/v1/session/context (lane A 2026-12-21).
 * Covers every getPublicContext input that can change WITHOUT a
 * saveDb: canonical feature modules, Edge Hub heartbeat/LAN truth,
 * device-session count, integrations/sendqon/webhook caches, GL
 * postings and the visible tenant directory. Snapshot-backed data is
 * covered by generation (bumped synchronously in saveDb/saveDbAsync)
 * + snapshotVersion. Anything still missed is bounded by the cache
 * TTL revalidation, and the body-hash ETag prevents a stale 304.
 * Support-impersonation sessions bypass: their notice expiry is
 * minted per build (now + 15m) and must never be served cached.
 */
function sessionContextCacheKey(): { key: string; tenantId: string; generation: number; bypass: boolean } {
  const tid = getActiveTenantId();
  const generation = getContextGeneration(tid);
  const user = getCurrentUser();
  const bypass = Boolean((user as unknown as { isSupportReadOnly?: boolean } | null)?.isSupportReadOnly);
  const parts: string[] = [
    tid,
    `gen:${generation}`,
    `snap:${getCachedSnapshotVersion(tid)}`,
    `user:${user ? hashContextPart(JSON.stringify(user)) : 'anon'}`,
  ];
  if (!user) {
    // Lock-screen shell: only tenant meta + snapshot-backed shell fields.
    const meta = tenantsDirectory.find((t) => t.id === tid);
    parts.push(`meta:${hashContextPart(JSON.stringify(meta || null))}`);
    return { key: parts.join('\x1f'), tenantId: tid, generation, bypass };
  }
  const financeRoles = ['OWNER', 'GM', 'MANAGER', 'ACCOUNTANT', 'PLATFORM_ADMIN'];
  const canSeeFinance = financeRoles.includes(user.role);
  const visibleTenants =
    user.role === 'PLATFORM_ADMIN' && tid !== 'rektrs-sandbox'
      ? tenantsDirectory
      : tenantsDirectory.filter((t) => t.id === tid);
  parts.push(`dir:${hashContextPart(JSON.stringify(visibleTenants))}`);
  try {
    const fm = getTenantFeatureModulesState(tid);
    parts.push(
      `fm:${hashContextPart(
        fm.activePlan +
          '|' +
          fm.modules
            .map((m) => `${m.moduleCode}:${m.enabled ? 1 : 0}:${m.features.map((f) => (f.enabled ? 1 : 0)).join('')}`)
            .join(',')
      )}`
    );
  } catch {
    parts.push('fm:err');
  }
  try {
    const net = resolveNetworkSettingsForCtx(tid) as unknown as Record<string, unknown>;
    const hub = (net.edgeHubStatus || {}) as Record<string, unknown>;
    parts.push(
      `hub:${hashContextPart(
        JSON.stringify({
          state: hub.state,
          // P03: heartbeat truth must never hide behind a 304 — the
          // 10s age bucket flips the key as the heartbeat ages.
          ageBucket: Math.floor((Number(hub.heartbeatAgeSec ?? 9999)) / 10),
          printerConnected: Boolean(hub.printerConnected),
          printersConnected: hub.printersConnected,
          printersTotal: hub.printersTotal,
          stationName: hub.stationName,
          hubLanUrl: net.hubLanUrl,
          hubLanUrlSource: net.hubLanUrlSource,
          hubLocalName: net.hubLocalName,
          hubMacAddress: net.hubMacAddress,
          hubDhcpEnabled: net.hubDhcpEnabled,
          edgeTokenSource: net.edgeTokenSource,
          // Token itself never enters the key/ETag in clear text.
          edgeTokenHash: net.edgeToken ? hashContextPart(String(net.edgeToken)) : '',
        })
      )}`
    );
  } catch {
    parts.push('hub:err');
  }
  try {
    parts.push(`devsess:${listTenantDeviceSessions(tid).filter((s) => !s.revokedAt).length}`);
  } catch {
    parts.push('devsess:err');
  }
  const integrations = tenantIntegrationsCache.get(tid) || [];
  parts.push(
    `int:${hashContextPart(
      integrations
        .map((r) => `${r.providerId}:${r.enabled ? 1 : 0}:${r.status}:${r.endpointUrl}:${r.merchantId}:${r.lastHttpStatus ?? ''}:${r.lastError ?? ''}:${r.lastTestedAt ?? ''}`)
        .join(',')
    )}`
  );
  if (canSeeFinance) {
    try {
      const entries = getGlAccountingState(tid).entries || [];
      let posted = 0;
      for (const e of entries) if (e.status === 'POSTED') posted += 1;
      const last = entries[entries.length - 1];
      parts.push(`gl:${entries.length}:${posted}:${last ? `${last.id}:${last.status}:${last.postedAt}` : '-'}`);
    } catch {
      parts.push('gl:err');
    }
    const outbox = tenantSendqonCache.get(tid) || [];
    parts.push(
      `sq:${outbox.length}:${outbox[0] ? `${outbox[0].id}:${outbox[0].status}` : '-'}:${outbox[outbox.length - 1]?.id || '-'}`
    );
    const webhooks = tenantWebhookEventsCache.get(tid) || [];
    parts.push(`wh:${webhooks.length}:${webhooks[0]?.id || '-'}:${webhooks[webhooks.length - 1]?.id || '-'}`);
  }
  return { key: parts.join('\x1f'), tenantId: tid, generation, bypass };
}

function getPublicContext() {
  const tid = getActiveTenantId();
  const activeMeta = tenantsDirectory.find((t) => t.id === tid);
  const user = getCurrentUser();
  const storedIntegrations = tenantIntegrationsCache.get(tid) || [];
  const byProvider = new Map(storedIntegrations.map((r) => [r.providerId, r]));

  const branchIntegrations = SUPPORTED_INTEGRATION_PROVIDERS.map((p) => {
    const existing = byProvider.get(p.providerId);
    if (existing) return sanitizeIntegrationForClient(existing);
    return {
      id: `${tid}:${p.providerId}`,
      providerId: p.providerId,
      category: p.category,
      endpointUrl: '',
      merchantId: '',
      enabled: false,
      status: 'UNCONFIGURED' as const,
      lastHttpStatus: null,
      lastError: null,
      lastTestedAt: null,
    };
  });

  // When unauthenticated, return ONLY minimal lock-screen shell (zero tenant directory, zero enterprise data)
  if (!user) {
    return {
      tenantId: tid,
      tenantName: activeMeta?.name || 'Rektrs Restaurant System',
      isSandbox: Boolean(activeMeta?.isSandbox || tid === 'rektrs-sandbox'),
      onboarded: activeMeta?.onboarded ?? true,
      snapshotVersion: getCachedSnapshotVersion(tid),
      vaultPersistentKeyConfigured: isVaultPersistentKeyConfigured(),
      tenants: [],
      branchName: db.branchName,
      currency: db.currency,
      user: null,
      shift: null,
      modules: [],
      active_modules: [],
      catalog: [],
      menuSections: [],
      orders: [],
      kdsTickets: [],
      tables: [],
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
        whatsappAiOrders: [],
        commissaryTransfers: [],
        franchises: [],
        cateringEvents: [],
        scaleTargetGrams: 0,
        scaleLiveGrams: 0,
        activeDarkBrand: '' as typeof db.enterprise.activeDarkBrand,
        kdsQueueThrottled: false,
        prepForecasts: [],
        lanMeshNodes: [],
        supplierPOs: [],
      },
      happyHourActive: false,
      sendqonOutbox: [],
      intercomPings: [],
      nvrWebhook: {
        enabled: false,
        endpointUrl: '',
        cameraPrefix: 'CAM-01',
        deliveryLog: [],
      },
      fiscalOutbox: [],
      branchIntegrations: [],
      webhookEvents: [],
      enterpriseProfile: db.enterpriseProfile || buildDefaultBusinessProfile(db.branchName),
      subRecipes: db.subRecipes || [],
      importBatches: db.importBatches || [],
    accountingPeriodLockDate: db.accountingPeriodLockDate,
    aggregatorItemMappings: [],
      aggregatorPayoutBatches: [],
    };
  }

  // Role-scoped context: operational terminals (waiter/kitchen/cashier)
  // must not receive finance/audit/customer-PII datasets they never use.
  const financeRoles = ['OWNER', 'GM', 'MANAGER', 'ACCOUNTANT', 'PLATFORM_ADMIN'];
  // Purane open/held bills bhi round figure (owner 2026-12-18 20:34):
  // bill bante hi round, purana open bill bhi round total dikhaye.
  // Paid/confirmed purane bills ka record nahi chhedte.
  let roundedOld = false;
  for (const o of db.orders) {
    if ((o.status === 'HELD' || o.status === 'FIRED') && o.totalPaisa % 100 !== 0) {
      const r = roundBillTotal(o.totalPaisa);
      o.roundOffPaisa = (o.roundOffPaisa || 0) + r.roundOffPaisa || undefined;
      o.totalPaisa = r.totalPaisa;
      const t = o.tableId ? db.tables.find((x) => x.id === o.tableId) : undefined;
      if (t && t.activeOrderId === o.id) t.billPaisa = o.totalPaisa;
      roundedOld = true;
    }
  }
  if (roundedOld) saveDb();
  const isWaiter = user.role === 'WAITER';
  const visibleOrders = isWaiter ? db.orders.filter((o) => waiterOwnsOrder(user, o)) : db.orders;
  const visibleOrderIds = new Set(visibleOrders.map((o) => o.id));
  const visibleTables = !isModuleActive('M-02')
    ? []
    : isWaiter
      ? db.tables
          .filter((t) => !t.assignedWaiterId || t.assignedWaiterId === user.id || t.assignedWaiterName === user.name)
          .map((t) =>
            t.activeOrderId && !visibleOrderIds.has(t.activeOrderId)
              ? { ...t, activeOrderId: undefined, billPaisa: undefined }
              : t
          )
      : db.tables;
  const canSeeFinance = financeRoles.includes(user.role);
  const canSeeCustomers = canSeeFinance || user.role === 'CASHIER';

  // Only verified non-sandbox Platform Admins may view the full cross-tenant directory.
  const visibleTenants =
    user.role === 'PLATFORM_ADMIN' && tid !== 'rektrs-sandbox'
      ? tenantsDirectory
      : tenantsDirectory.filter((t) => t.id === tid);

  return {
    tenantId: tid,
    tenantName: activeMeta?.name || 'Rektrs Flagship BBQ & Burgers',
    isSandbox: Boolean(activeMeta?.isSandbox || tid === 'rektrs-sandbox'),
    onboarded: activeMeta?.onboarded ?? true,
    snapshotVersion: getCachedSnapshotVersion(tid),
    vaultPersistentKeyConfigured: isVaultPersistentKeyConfigured(),
    tenants: visibleTenants,
    branchName: db.branchName,
    currency: db.currency,
    user,
    offlineReplayToken: issueOfflineReplayToken(tid, user.id, user.role),
    shift: db.currentShift,
    // Effective active status syncs from feature_modules (canonical):
    // Super Admin OFF shows OFF on the tenant side immediately.
    modules: db.modules.map((m) => ({
      ...m,
      active: isModuleActive(m.id),
      ...(m.wizardMeta?.encryptedSecret
        ? { wizardMeta: { ...m.wizardMeta, encryptedSecret: undefined } }
        : {}),
    })),
    active_modules: [
      'CORE-01',
      'CORE-02',
      'CORE-03',
      'CORE-04',
      'CORE-05',
      'CORE-06',
      ...db.modules.filter((m) => isModuleActive(m.id)).map((m) => m.id),
    ],
    catalog: db.catalog,
    menuSections: ensureMenuSections(db),
    orders: visibleOrders,
    kdsTickets: isModuleActive('M-01') ? (isWaiter ? db.kdsTickets.filter((k) => visibleOrderIds.has(k.orderId)) : db.kdsTickets) : [],
    tables: visibleTables,
    waitlist: isModuleActive('M-02') ? db.waitlist : [],
    reservations: isModuleActive('M-02') ? db.reservations : [],
    ingredients: isModuleActive('M-04') ? db.ingredients : [],
    stockLogs: isModuleActive('M-04') ? db.stockLogs : [],
    riders: isModuleActive('M-06') ? db.riders : [],
    customers: canSeeCustomers ? db.customers : [],
    giftCards: canSeeCustomers ? db.giftCards.map(publicGiftCard) : [],
    corporates: canSeeFinance && isModuleActive('M-07') ? db.corporates : [],
    // Journals connected: legacy db.journals (dual-posted into GL) merged
    // with GL-only operational postings (rent/treasury payout, supplier
    // purchase/payment, payroll approve/disburse) so every entry shows
    // in Journals & Z-Reports. Dedupe by GL sourceDocId == journal id.
    journals: canSeeFinance ? mergedTenantJournals(tid) : [],
    zReports: canSeeFinance ? db.zReports : [],
    auditLogs: canSeeFinance ? db.auditLogs : [],
    staff: sanitizeStaffForRole(db.staff, user.role) as StaffMember[], // Never expose PINs, hashes, or salary to non-privileged roles
    aggregators: isModuleActive('M-10') || isModuleActive('P-08') ? db.aggregators : [],
    feedbacks: isModuleActive('M-14') ? db.feedbacks : [],
    enterprise: { ...(canSeeFinance ? db.enterprise : { ...db.enterprise, whatsappAiOrders: [], commissaryTransfers: [], franchises: [], cateringEvents: [], prepForecasts: [], supplierPOs: [] }), lanMeshNodes: dedupeLanNodes((db.enterprise.lanMeshNodes || []).map((n) => ({ ...n }))), networkSettings: resolveNetworkSettingsForCtx(tid) },
    happyHourActive: db.happyHourActive,
    sendqonOutbox: canSeeFinance ? tenantSendqonCache.get(tid) || [] : [],
    intercomPings: isModuleActive('M-01') ? db.intercomPings || [] : [],
    nvrWebhook: db.nvrWebhook || {
      enabled: false,
      endpointUrl: '',
      cameraPrefix: 'CAM-01',
      lastStatus: 'UNCONFIGURED',
      deliveryLog: [],
    },
    fiscalOutbox: db.fiscalOutbox || [],
    branchIntegrations,
    webhookEvents: canSeeFinance ? tenantWebhookEventsCache.get(tid) || [] : [],
    aggregatorItemMappings:
      db.aggregatorItemMappings && db.aggregatorItemMappings.length > 0
        ? db.aggregatorItemMappings
        : buildDefaultAggregatorMappings(db.catalog),
    aggregatorPayoutBatches: canSeeFinance ? db.aggregatorPayoutBatches || [] : [],
    taxConfig: db.taxConfig || {
      cashTaxBps: 0,
      digitalTaxBps: 0,
      dualTaxEnabled: false,
      taxAuthority: 'NONE',
    },
    coaAccounts: V31_COA_SEED,
    khataEvents: canSeeCustomers ? db.khataEvents || [] : [],
    offlineCreditBufferCapPaisa: db.offlineCreditBufferCapPaisa ?? 500000,
    businessProfile: resolveBusinessProfile(db),
    enterpriseProfile: db.enterpriseProfile || buildDefaultBusinessProfile(db.branchName),
    activeDeviceSessionsCount: listTenantDeviceSessions(tid).filter((s) => !s.revokedAt).length,
    isSupportReadOnly: Boolean((user as unknown as { isSupportReadOnly?: boolean })?.isSupportReadOnly),
    supportImpersonationNotice: (user as unknown as { isSupportReadOnly?: boolean })?.isSupportReadOnly
      ? {
          adminEmail: (user as unknown as { supportAdminEmail?: string })?.supportAdminEmail || 'Support',
          reason: (user as unknown as { supportReason?: string })?.supportReason || 'Troubleshooting',
          expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
        }
      : null,
  };
}

function fiscalTaxConfigured(): boolean {
  // A fiscal obligation exists only when tax is actually configured
  // (authority + rate, registered profile). A grandfathered fiscal
  // module being ON for a No-Tax tenant creates no stamp and no queue.
  return isOrderTaxChargeable({
    taxConfig: db.taxConfig || { cashTaxBps: 0, digitalTaxBps: 0, dualTaxEnabled: false, taxAuthority: 'NONE' },
    profile: db.enterpriseProfile || buildDefaultBusinessProfile(db.branchName),
    dualTaxEnabled: isModuleActive('P-01') || isModuleActive('P-02') || isModuleActive('P-03'),
    zatcaEnabled: isModuleActive('P-09'),
  });
}

// Business Settings service charge is applied by the SERVER on every order
// path (POS, waiter, QR, held settlement) — never trusted from the client,
// so a waiter-fired dine-in bill carries it even though the waiter app
// sends no serviceChargePaisa. Returns null when not configured for the
// channel (manual cashier 0/5/10% then applies as before).
function configuredServiceChargePaisa(netSubtotalPaisa: number, channel?: string | null): number | null {
  const profile = resolveBusinessProfile(db);
  if (profile.serviceChargeEnabled !== true) return null;
  const bps = Math.max(0, Math.min(3000, Math.round(Number(profile.serviceChargeBps ?? 1000))));
  if (bps <= 0) return null;
  const applies =
    channel === 'DINE_IN' || channel === 'QR_GUEST'
      ? profile.serviceChargeApplyDineIn !== false
      : channel === 'TAKEAWAY' || channel === 'WEBSTORE'
        ? profile.serviceChargeApplyTakeaway === true
        : channel === 'DELIVERY'
          ? profile.serviceChargeApplyDelivery === true
          : false;
  if (!applies) return null;
  return Math.round((Math.max(0, netSubtotalPaisa) * bps) / 10000);
}

function resolveFiscalStamp(seqLabel: string | number): {
  fiscalInvoiceNo?: string;
  fiscalProvider?: string;
  fiscalModuleId?: ModuleId;
} {
  if (!fiscalTaxConfigured()) return {};
  // Tax-configured tenant: explicit PROVISIONAL local reference until a configured tax authority endpoint returns a real authority invoice number.
  if (isModuleActive('P-09')) {
    return { fiscalInvoiceNo: `PROVISIONAL-ZATCA-0${seqLabel}`, fiscalProvider: 'ZATCA Phase 2 (Pending Sync)', fiscalModuleId: 'P-09' };
  }
  if (isModuleActive('P-02')) {
    return { fiscalInvoiceNo: `PROVISIONAL-FBR-0${seqLabel}`, fiscalProvider: 'FBR POS (Pending Sync)', fiscalModuleId: 'P-02' };
  }
  if (isModuleActive('P-03')) {
    return { fiscalInvoiceNo: `PROVISIONAL-SRB-0${seqLabel}`, fiscalProvider: 'SRB / KPRA (Pending Sync)', fiscalModuleId: 'P-03' };
  }
  if (isModuleActive('P-01')) {
    return { fiscalInvoiceNo: `PROVISIONAL-PRA-0${seqLabel}`, fiscalProvider: 'PRA e-IMS (Pending Sync)', fiscalModuleId: 'P-01' };
  }
  return {};
}

function enqueueFiscalSync(order: Order, moduleId?: ModuleId): void {
  if (!order.fiscalInvoiceNo || !order.fiscalProvider) return;
  // No configured tax (or voided order): never queue a fiscal sync, and
  // strip any provisional stamp an earlier module-only path attached.
  if (!fiscalTaxConfigured() || order.status === 'VOIDED') {
    order.fiscalInvoiceNo = undefined;
    order.fiscalProvider = undefined;
    return;
  }
  const tid = getActiveTenantId();
  const resolvedModId: ModuleId =
    moduleId ||
    (isModuleActive('P-09')
      ? 'P-09'
      : isModuleActive('P-02')
      ? 'P-02'
      : isModuleActive('P-03')
      ? 'P-03'
      : 'P-01');
  const mod = db.modules.find((m) => m.id === resolvedModId);
  const endpointMode = mod?.wizardMeta?.endpointMode || 'CLOUD';
  if (!Array.isArray(db.fiscalOutbox)) db.fiscalOutbox = [];
  const existing = db.fiscalOutbox.find((f) => f.orderId === order.id);
  if (existing) return;

  const fiscalIntegration = (tenantIntegrationsCache.get(tid) || []).find(
    (i) => i.providerId === 'FISCAL_TAX'
  );
  const hasLiveEndpoint = Boolean(fiscalIntegration?.enabled && fiscalIntegration.endpointUrl.trim());

  const entry: FiscalSyncEntry = {
    id: `fs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    orderId: order.id,
    orderNumber: order.orderNumber,
    moduleId: resolvedModId,
    provider: order.fiscalProvider,
    invoiceNo: order.fiscalInvoiceNo,
    endpointMode,
    status: 'PENDING_LOCAL_IMS',
    retryCount: 0,
    lastAttemptAt: new Date().toISOString(),
    lastError: hasLiveEndpoint
      ? 'Queued for live fiscal HTTP transmission'
      : 'Provisional local number only — add live PRA/FBR/ZATCA API credentials in Integrations to obtain authority invoice numbers',
    totalPaisa: order.totalPaisa,
    taxPaisa: order.taxPaisa,
  };
  db.fiscalOutbox.unshift(entry);
  db.fiscalOutbox = db.fiscalOutbox.slice(0, 200);

  // Phase 4: Record non-blocking Fiscal USIN + PRA localhost:8524 fallback + Thermal QR payload
  const authority: 'FBR' | 'PRA' | 'SRB' | 'KPRA' =
    resolvedModId === 'P-02' ? 'PRA' : resolvedModId === 'P-03' ? 'SRB' : resolvedModId === 'P-09' ? 'KPRA' : 'FBR';
  const isCashDominant = (order.tenders || []).some((t) => t.method === 'CASH');
  recordFiscalUsinNonBlocking({
    tenantId: tid,
    orderId: order.id,
    orderNumber: order.orderNumber,
    authority,
    moduleId: resolvedModId,
    posId: fiscalIntegration?.merchantId || `POS-${tid.slice(0, 8).toUpperCase()}`,
    taxablePaisa: order.subtotalPaisa,
    cashTaxPaisa: isCashDominant ? order.taxPaisa : 0,
    digitalTaxPaisa: isCashDominant ? 0 : order.taxPaisa,
    totalPaisa: order.totalPaisa,
    configuredCloudUrl: fiscalIntegration?.endpointUrl,
  });

  // If a real fiscal HTTP endpoint is configured, transmit non-blocking and stamp the authority-issued number on HTTP 2xx.
  if (hasLiveEndpoint) {
    void dispatchFiscalInvoiceAdapter({
      integration: fiscalIntegration,
      invoiceNo: entry.invoiceNo,
      orderNumber: entry.orderNumber,
      totalPaisa: entry.totalPaisa,
      taxPaisa: entry.taxPaisa,
      provider: entry.provider,
      branchName: db.branchName,
    }).then((result) => {
      entry.retryCount += 1;
      entry.lastAttemptAt = new Date().toISOString();
      if (result.delivered) {
        entry.status = 'SYNCED';
        entry.lastError = undefined;
        if (result.externalRef) {
          entry.invoiceNo = result.externalRef;
          order.fiscalInvoiceNo = result.externalRef;
        }
        order.fiscalProvider = order.fiscalProvider?.replace(' (Pending Sync)', '') || order.fiscalProvider;
        entry.provider = order.fiscalProvider || entry.provider;
      } else {
        entry.status = 'FAILED';
        entry.lastError = result.message;
      }
      const cachedSnap = tenantCache.get(tid);
      if (cachedSnap) {
        void saveTenantSnapshotToSql(tid, cachedSnap).catch(() => {});
      }
    });
  }
}

function haversineDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

async function startServer() {
  // P0 Fail-Closed Security Check: refuse to boot in production without persistent vault, session keys, and PostgreSQL
  assertVaultKeyReadyForProduction();
  assertSessionSecretReadyForProduction();
  assertSqlConfiguredForProduction();

  if (isSqlConfigured()) {
    await hydrateDeviceSessionsFromSql();
  }

  const app = express();

  // Express 4 async-route rejection guard: ensures NO async handler can hang or crash Node
  for (const verb of ['get', 'post', 'put', 'patch', 'delete'] as const) {
    const orig = app[verb].bind(app) as (...args: unknown[]) => unknown;
    (app as unknown as Record<string, (...args: unknown[]) => unknown>)[verb] = (...args: unknown[]) => {
      const wrappedArgs = args.map((fn) => {
        if (typeof fn !== 'function' || fn.length === 4) return fn;
        return function wrappedHandler(req: Request, res: Response, next: NextFunction) {
          try {
            const ret = (fn as (r: Request, s: Response, n: NextFunction) => unknown)(req, res, next);
            if (ret && typeof (ret as Promise<unknown>).catch === 'function') {
              (ret as Promise<unknown>).catch(next);
            }
          } catch (err) {
            next(err);
          }
        };
      });
      return orig(...wrappedArgs);
    };
  }
  app.disable('x-powered-by');
  app.set('trust proxy', getTrustedProxyCidrs());

  // Capture raw request body for constant-time HMAC webhook signature verification
  app.use(
    express.json({
      limit: '6mb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    })
  );

  // Offline replay ack must be tiny: the full context is ~1.6MB and a
  // slow terminal aborted the download, so its queue never cleared and
  // it re-posted every few seconds (owner report 2026-12-18 21:51).
  // Replay callers treat context as optional and refetch it separately.
  app.use((req, res, next) => {
    const isReplay =
      (req.method === 'POST' && req.path === '/api/v1/orders' && (req.body as any)?.offlineSyncReplay === true) ||
      (req.method === 'POST' && /^\/api\/v1\/orders\/[^/]+\/pay-held$/.test(req.path) && req.headers['x-offline-replay'] === '1');
    if (!isReplay) { next(); return; }
    const origJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (body && typeof body === 'object' && 'context' in (body as Record<string, unknown>)) {
        const { context: _stripped, ...rest } = body as Record<string, unknown>;
        return origJson({ ...rest, replayAck: true });
      }
      return origJson(body);
    }) as Response['json'];
    next();
  });

  // Observability correlation IDs, structured JSON request logs & iframe-safe security headers
  app.use(requestCorrelationMiddleware);
  app.use(securityHeadersMiddleware);
  app.use(awaitCriticalWritesMiddleware);

  // Clean URLs only: 301 redirect any legacy *.html requests to clean paths
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api/') && !req.path.startsWith('/internal/') && /\.html$/i.test(req.path)) {
      const clean = req.path.replace(/\/index\.html$/i, '/').replace(/\.html$/i, '') || '/';
      const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
      res.redirect(301, `${clean}${qs}`);
      return;
    }
    next();
  });

  // Rate-limit native Zill Bill authentication & PIN endpoints against brute-force attacks
  const zillBillAuthLimiter = createRateLimiter({
    windowMs: 5 * 60 * 1000,
    maxRequests: 40,
    errorMessage: 'Too many authentication attempts. Please wait a few minutes and try again.',
  });
  app.use('/api/v1/auth/login', zillBillAuthLimiter);
  app.use('/api/v1/auth/register', zillBillAuthLimiter);
  app.use('/api/v1/auth/google', zillBillAuthLimiter);
  app.use('/api/v1/tenant/pin', zillBillAuthLimiter);

  // Zill Bill Website, Customer Panel, Tenant & Super Admin Gateway — connected live to POS Engine
  const zillBillPosBridge: ZillBillPosBridge = {
    async provisionLiveTenant(input) {
      if (!sqlBootstrapped) {
        try {
          await ensureTenantsSeeded(createSeedForTenant);
          tenantsDirectory = await listTenantsFromSql();
          sqlBootstrapped = true;
        } catch {
          sqlBootstrapped = true;
        }
      }
      const existingMeta = tenantsDirectory.find((t) => t.id === input.slug || t.slug === input.slug);
      if (existingMeta) {
        // Archived demo/sample tenants must never be resurrected by a
        // gateway re-sync; only an explicit platform-admin status change
        // can bring a tenant back.
        if (existingMeta.status === 'ARCHIVED') return;
        if (input.status && existingMeta.status !== input.status) {
          existingMeta.status = input.status;
        }
        await hydrateTenantModulesOnce(input.slug).catch(() => 0);
        ensureFeatureModulesProvisioned(input.slug, mapPlanIdToPackageTier(input.plan));
        return;
      }

      const seedState = buildProvisionedPosDatabase(input);
      ensureSecurityMigrations(seedState, input.slug);
      const summary = await upsertTenantWithExactSlugInSql({
        slug: input.slug,
        name: input.restaurantName,
        branchName: input.branchName,
        currency: 'PKR',
        packageTier: mapPlanIdToPackageTier(input.plan),
        status: input.status || 'ACTIVE',
        monthlyMrrPkr: input.monthlyMrrPkr,
        seedState,
      });
      tenantCache.set(input.slug, seedState);
      provisionFeatureModulesForPlan(input.slug, input.plan);
      tenantsDirectory = [
        ...tenantsDirectory.filter((t) => t.id !== input.slug && t.slug !== input.slug),
        summary,
      ];
    },

    async syncTenantStatus(slug, status) {
      const current = tenantsDirectory.find((t) => t.id === slug || t.slug === slug);
      if (current?.status === 'ARCHIVED' && status !== 'ARCHIVED') return;
      try {
        await setTenantStatusInSql(slug, status);
      } catch (err) {
        if (isStrictProductionMode()) {
          throw new ProductionDatabaseRequiredError(
            `Failed persisting tenant status update to PostgreSQL: ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }
      tenantsDirectory = tenantsDirectory.map((t) =>
        t.id === slug || t.slug === slug ? { ...t, status } : t
      );
    },

    async syncTenantPlanModules(slug, plan, moduleOverrides) {
      const loaded = await ensureTenantLoadedForRequest(slug);
      const baseModules = new Set(getModuleIdsForZillBillPlan(plan));
      if (moduleOverrides) {
        for (const [modId, enabled] of Object.entries(moduleOverrides)) {
          if (enabled) baseModules.add(modId as ModuleId);
          else baseModules.delete(modId as ModuleId);
        }
      }
      loaded.db.modules = loaded.db.modules.map((m) => ({
        ...m,
        active: baseModules.has(m.id),
      }));
      tenantCache.set(slug, loaded.db);
      tenantsDirectory = tenantsDirectory.map((t) =>
        t.id === slug || t.slug === slug
          ? { ...t, packageTier: mapPlanIdToPackageTier(plan) }
          : t
      );
      await saveTenantSnapshotToSql(slug, loaded.db);
      await hydrateTenantModulesOnce(slug).catch(() => 0);
      provisionFeatureModulesForPlan(slug, plan);
    },

    async getFleetHealthSummary() {
      const items: Array<{
        slug: string;
        branchName: string;
        activeSessions: number;
        fiscalQueuePending: number;
        fiscalQueueFailed: number;
        configuredIntegrations: number;
        webhookErrors: number;
        edgeBridgeOnline: boolean;
      }> = [];
      for (const meta of tenantsDirectory) {
        const cached = tenantCache.get(meta.id);
        const integrations = tenantIntegrationsCache.get(meta.id) || [];
        const webhooks = tenantWebhookEventsCache.get(meta.id) || [];
        const fiscalOutbox = cached?.fiscalOutbox || [];
        items.push({
          slug: meta.slug || meta.id,
          branchName: cached?.branchName || meta.branchName,
          activeSessions: listTenantDeviceSessions(meta.id).filter(
            (s) =>
              !s.revokedAt &&
              Date.parse(s.expiresAt) > Date.now() &&
              Date.now() - Date.parse(s.lastSeenAt) < 30 * 60 * 1000
          ).length,
          fiscalQueuePending: fiscalOutbox.filter((f) => f.status === 'PENDING_LOCAL_IMS').length,
          fiscalQueueFailed: fiscalOutbox.filter((f) => f.status === 'FAILED').length,
          configuredIntegrations: integrations.filter((i) => i.enabled).length,
          webhookErrors: webhooks.filter((w) => w.status === 'ERROR' || w.status === 'REJECTED_SIGNATURE').length,
          edgeBridgeOnline: (cached?.enterprise?.lanMeshNodes || []).some(
            (n) =>
              n.role !== 'OFFLINE' &&
              Boolean(n.lastHeartbeatAt) &&
              Date.now() - Date.parse(n.lastHeartbeatAt as string) < 3 * 60 * 1000
          ),
        });
      }
      return items;
    },

    async lookupStaffByPin(slug, pin) {
      const loaded = await ensureTenantLoadedForRequest(slug);
      const staffList = loaded.db.staff || [];
      const hasIndividualStaffPins = staffList.some((s) => Boolean(s.pinHash || s.pin));
      // Match operational staff first (so distinct Cashier/Kitchen/Waiter PINs resolve cleanly);
      // also detect if a Manager/Owner PIN was entered so R-16 rejects it on operational pads.
      const operationalMatch = staffList.find(
        (s) =>
          matchesStaffPin(s, pin) &&
          (s.role === 'CASHIER' || s.role === 'WAITER' || s.role === 'KITCHEN' || s.role === 'SUPERVISOR' || s.role === 'GM')
      );
      const anyMatch = operationalMatch || staffList.find((s) => matchesStaffPin(s, pin));
      if (!anyMatch) {
        return { matched: false, hasIndividualStaffPins };
      }
      return {
        matched: true,
        disabled: anyMatch.status === 'DISABLED',
        staffId: anyMatch.id,
        staffName: anyMatch.name,
        role: anyMatch.role,
        assignedBranchIds: anyMatch.assignedBranchIds || [anyMatch.branch || loaded.db.branchName],
        hasIndividualStaffPins,
      };
    },

    async issuePosSessionForTenant(req, res, params) {
      await ensureTenantLoadedForRequest(params.slug);
      const staffId =
        params.staffId || `zb-${params.authMode.toLowerCase()}-${params.slug}-${Date.now().toString(36)}`;
      const clientIp = resolveTrustedClientIp(req);
      const ttlSeconds = params.ttlSeconds ?? (params.isSupportReadOnly ? 15 * 60 : 12 * 3600);
      const devSession = registerDeviceSession({
        tenantId: params.slug,
        staffId,
        staffName: params.name,
        role: params.role,
        surface: params.surface || (params.authMode === 'SUPPORT_VIEW' ? 'SUPPORT_VIEW' : 'POS'),
        ipAddress: clientIp,
        userAgent: String(req.headers['user-agent'] || ''),
        ttlSeconds,
      });
      const sessionToken = signSessionToken(
        {
          id: staffId,
          name: params.name,
          role: params.role,
          authMode: params.authMode,
          tenantId: params.slug,
          deviceSessionId: devSession.id,
          surface: devSession.surface,
          assignedBranchIds: params.assignedBranchIds,
          branchId: params.assignedBranchIds?.[0],
          branchSessionVersion: 1,
          email: params.email,
          isSandboxSession: false,
          isSupportReadOnly: params.isSupportReadOnly,
          supportReason: params.supportReason,
          supportAdminEmail: params.supportAdminEmail,
        },
        ttlSeconds
      );
      setSessionCookies(req, res, sessionToken, params.slug);
      return { sessionToken, deviceSessionId: devSession.id };
    },
  };

  app.use(createZillBillGateway(zillBillPosBridge));

  // Strict Production No-Sandbox Guard (blocks /api/v1/sandbox* and /api/v1/onboarding/sandbox* when NODE_ENV=production or DISABLE_SANDBOX=true)
  app.use((req, res, next) => {
    if (
      isSandboxDisabled() &&
      (req.path.startsWith('/api/v1/sandbox') || req.path.startsWith('/api/v1/onboarding/sandbox'))
    ) {
      res.status(403).json({
        error: 'SANDBOX_DISABLED_IN_PRODUCTION',
        message: 'Training sandbox routes are strictly disabled in production mode.',
      });
      return;
    }
    next();
  });

  // Live SLA Telemetry Middleware (captures uptime %, P95 latency & 5xx across ALL routes)
  app.use(slaTelemetryMiddleware());

  // Public liveness & PostgreSQL readiness probes (/api/health, /api/ready, /api/v1/health, /api/v1/ready)
  const healthRouter = createHealthRouter();
  app.use('/api', healthRouter);
  app.use('/api/v1', healthRouter);

  // CSRF origin guard & per-IP sliding-window rate limiter on auth endpoints
  app.use('/api/v1', csrfOriginGuard);
  const authRateLimiter = createRateLimiter({
    windowMs: 5 * 60 * 1000,
    maxRequests: 25,
    errorMessage: 'Too many authentication attempts from this terminal. Please wait 5 minutes.',
  });
  app.use('/api/v1/auth', authRateLimiter);

  // Request-Scoped Cloud SQL Tenant Context + Session Auth Middleware (Zero Shared Globals)
  app.use('/api/v1', attachSessionUser, async (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      // Inbound third-party webhooks resolve their own tenantId from URL params
      if (req.path.startsWith('/webhooks/')) {
        next();
        return;
      }

      const isPortalPath =
        req.path.startsWith('/super-admin/') ||
        req.path.startsWith('/feature-modules/') ||
        req.path === '/feature-modules' ||
        req.path.startsWith('/sla-ops/') ||
        req.path.startsWith('/platform/') ||
        req.path.startsWith('/tenant-portal/') ||
        req.path.startsWith('/security-push/') ||
        // Session context is the shell bootstrap every surface loads first;
        // a stale/deleted tenant cookie (demo-only clean removed the
        // 'rektrs' default) must fall back + repair the cookie here too,
        // otherwise the workspace banner traps even Super Admin pages.
        req.path === '/session/context' ||
        // Mobile APK signed download browser mein bina tenant cookie ke
        // khulta hai — fallback tenant load ho, asal check handler mein
        // session ya signature hai, tenant data yahan nahi milta.
        (req.path.startsWith('/agents/mobile-app/releases/') && req.path.endsWith('/download')) ||
        req.path.startsWith('/auth/');
      if (req.crossTenantBlocked && !isPortalPath && !req.path.startsWith('/onboarding/')) {
        res.status(403).json({
          error: 'CROSS_TENANT_FORBIDDEN',
          message: 'Your session is scoped to another branch. Switch branches explicitly as an Owner or Platform Admin.',
        });
        return;
      }

      const requestedTenant = req.activeTenantId || DEFAULT_TENANT_ID;
      let loaded: Awaited<ReturnType<typeof ensureTenantLoadedForRequest>>;
      try {
        loaded = await ensureTenantLoadedForRequest(requestedTenant);
      } catch (loadErr) {
        // Deleted cookie/default workspace must not trap portal/auth routes
        // (Super Admin SMTP save, login) behind "workspace does not exist".
        // Fall back to an existing tenant and repair the cookie; operational
        // routes keep failing closed on unknown tenants.
        const statusCode = (loadErr as { statusCode?: number })?.statusCode;
        const fallbackId =
          statusCode === 404 && (isPortalPath || req.path.startsWith('/onboarding/'))
            ? pickPortalFallbackTenantId(tenantsDirectory, DEFAULT_TENANT_ID)
            : null;
        if (!fallbackId || fallbackId === requestedTenant) throw loadErr;
        loaded = await ensureTenantLoadedForRequest(fallbackId);
        req.activeTenantId = loaded.tenantId;
        if (req.sessionUser) req.sessionUser.tenantId = loaded.tenantId;
        const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
        const secureAttr = req.secure || forwardedProto === 'https' ? '; Secure' : '';
        res.append(
          'Set-Cookie',
          `rektrs_tenant=${encodeURIComponent(loaded.tenantId)}; Path=/; Max-Age=${12 * 3600}; SameSite=Lax${secureAttr}`
        );
      }

      // Enforce live tenant suspension across operational POS / KDS / Waiter / Owner routes
      let tenantMeta = tenantsDirectory.find((t) => t.id === loaded.tenantId || t.slug === loaded.tenantId);
      const explicitTenantSelection = Boolean(
        (typeof req.headers['x-rektrs-tenant'] === 'string' && req.headers['x-rektrs-tenant'].trim()) ||
          (typeof req.query.tenantId === 'string' && req.query.tenantId.trim())
      );
      // A stale tenant cookie must never trap the master admin on an archived
      // workspace in Super Admin (e.g. /admin/modules). Cookie-only selection
      // falls back to the active default tenant and repairs the cookie;
      // explicit header/query selection is preserved for inspection.
      if (
        shouldFallbackMasterPortalTenant({
          role: req.sessionUser?.role,
          isPortalPath,
          tenantStatus: tenantMeta?.status,
          explicitTenantSelection,
          requestedTenantId: loaded.tenantId,
          defaultTenantId: DEFAULT_TENANT_ID,
        })
      ) {
        loaded = await ensureTenantLoadedForRequest(
          pickPortalFallbackTenantId(tenantsDirectory, DEFAULT_TENANT_ID) || DEFAULT_TENANT_ID
        );
        tenantMeta = tenantsDirectory.find((t) => t.id === loaded.tenantId || t.slug === loaded.tenantId);
        req.activeTenantId = loaded.tenantId;
        if (req.sessionUser) req.sessionUser.tenantId = loaded.tenantId;
        const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
        const secureAttr = req.secure || forwardedProto === 'https' ? '; Secure' : '';
        res.append(
          'Set-Cookie',
          `rektrs_tenant=${encodeURIComponent(loaded.tenantId)}; Path=/; Max-Age=${12 * 3600}; SameSite=Lax${secureAttr}`
        );
      }
      const isMasterAdmin = req.sessionUser?.role === 'PLATFORM_ADMIN';
      const isTenantExemptPublicPath = isPortalPath || req.path.startsWith('/onboarding/');
      if ((tenantMeta?.status === 'SUSPENDED' || tenantMeta?.status === 'ARCHIVED') && !isMasterAdmin && !req.path.startsWith('/platform/') && !isTenantExemptPublicPath) {
        res.status(403).json({
          error: tenantMeta.status === 'ARCHIVED' ? 'TENANT_ARCHIVED' : 'TENANT_SUSPENDED',
          message: tenantMeta.status === 'ARCHIVED'
            ? 'This restaurant workspace has been archived and is no longer available.'
            : 'This restaurant workspace is currently suspended. Contact Zill Bill support or settle your invoice to restore live access.',
        });
        return;
      }

      const scopedUser: ScopedSessionUser | null = req.sessionUser
        ? {
            id: req.sessionUser.id,
            name: req.sessionUser.name,
            role: req.sessionUser.role,
            authMode: req.sessionUser.authMode,
            email: req.sessionUser.email,
            tenantId: req.sessionUser.tenantId,
            branchId: req.sessionUser.branchId,
            franchiseId: req.sessionUser.franchiseId,
            allowedBranchIds: req.sessionUser.assignedBranchIds,
            branchSessionVersion: req.sessionUser.branchSessionVersion ?? 1,
          }
        : null;

      const clientId =
        typeof req.headers['x-rektrs-client-id'] === 'string'
          ? req.headers['x-rektrs-client-id'].trim()
          : undefined;

      const scope = {
        requestId: req.requestId || `req_${Date.now().toString(36)}`,
        tenantId: loaded.tenantId,
        db: loaded.db,
        user: scopedUser,
        clientId,
        action: `${req.method} ${req.path}`,
        isSandbox: loaded.isSandbox,
      };

      // Hydrate durable module stores from PostgreSQL once per tenant per
      // process BEFORE any handler can create-default-and-overwrite them.
      await hydrateTenantModulesOnce(loaded.tenantId);
      ensureFeatureModulesProvisioned(loaded.tenantId, tenantMeta?.packageTier);

      requestScopeStorage.run(scope, () => {
        // Require authenticated session on operational endpoints (allow lock screen context, auth, guest QR & webhooks)
        const isPublicApiPath =
          req.path === '/session/context' ||
          req.path === '/onboarding/provision-branch' ||
          req.path.startsWith('/auth/') ||
          req.path.startsWith('/guest/') ||
          req.path === '/feedback/submit' ||
          req.path.startsWith('/open-apis/') ||
          req.path.startsWith('/webhooks/') ||
          req.path.startsWith('/security-push/forgot-password/') ||
          req.path === '/security-push/2fa/status' ||
          req.path === '/security-push/2fa/verify' ||
          req.path === '/super-admin/pricing/public' ||
          req.path === '/super-admin/plans/public' ||
          req.path === '/super-admin/broadcasts/public' ||
          req.path === '/sla-ops/public-status' ||
          req.path.startsWith('/loyalty-ordering/public/') ||
          req.path.startsWith('/table-qr-expo/public/') ||
          req.path === '/kitchen-mode' ||
          req.path === '/tenant-portal/resolve-domain' ||
          req.path === '/tenant-portal/domain-allowed' ||
          req.path.startsWith('/super-admin/crm/webhooks/') ||
          req.path.startsWith('/pipeline/public/') ||
          req.path.startsWith('/pipeline/inbox/webhooks/') ||
          req.path === '/agents/enroll' ||
          req.path === '/agents/heartbeat' ||
          req.path === '/agents/config' ||
          req.path.startsWith('/agents/jobs/') ||
          // P08 auto-update: enrolled-agent Bearer auth in the handler.
          req.path === '/agents/desktop-app/update-check' ||
          (req.path.startsWith('/agents/desktop-app/releases/') && req.path.endsWith('/download')) ||
          // Mobile APK download: session ya signed URL handler mein check hota hai.
          (req.path.startsWith('/agents/mobile-app/releases/') && req.path.endsWith('/download')) ||
          // Edge Hub cloud sync: enrolled-agent Bearer token auth in the
          // handler (cashier PC has no browser session cookie).
          req.path === '/edge/sync/orders' ||
          req.path === '/edge/menu-snapshot';

        if (!isPublicApiPath && !req.sessionUser) {
          res.status(401).json({
            error: 'UNAUTHENTICATED',
            message: 'Please sign in or unlock the terminal first.',
          });
          return;
        }
        next();
      });
    } catch (err) {
      logJson('ERROR', 'tenant_context_middleware_failed', {
        requestId: req.requestId,
        error: err instanceof Error ? err.message : String(err),
      });
      const statusCode = (err as { statusCode?: number })?.statusCode;
      if (statusCode === 404) {
        res.status(404).json({
          error: 'TENANT_NOT_FOUND',
          message: 'This restaurant workspace does not exist.',
        });
        return;
      }
      res.status(503).json({
        error: 'DATABASE_UNAVAILABLE',
        message: 'Could not load restaurant workspace from PostgreSQL. Please retry.',
      });
    }
  });

  // Mount Modular Onboarding & Isolated Sandbox Router
  app.use(
    '/api/v1/onboarding',
    createOnboardingRouter({
      tenantCache,
      getTenantsDirectory: () => tenantsDirectory,
      setTenantsDirectory: (list) => {
        tenantsDirectory = list;
      },
      ensureTenantLoadedForRequest,
      createSandboxSeed: () =>
        createSeedForTenant({
          tenantId: 'rektrs-sandbox',
          tenantName: 'Rektrs Training Sandbox',
          branchName: 'Sandbox Training Branch',
          currency: 'PKR',
          packageTier: 'ENTERPRISE',
          isSandbox: true,
        }),
      getPublicContext,
    })
  );

  // Mount Modular External HTTP Integrations & HMAC-Verified Webhook Router
  app.use(
    '/api/v1',
    createIntegrationsRouter({
      loadTenantForWebhook: async (tid) => {
        try {
          const loaded = await ensureTenantLoadedForRequest(tid);
          return loaded.db;
        } catch {
          return null;
        }
      },
      persistTenantAfterWebhook: async (tid, state, reason) => {
        tenantCache.set(tid, state);
        await saveTenantSnapshotToSql(tid, state);
        broadcastTenantEvent(tid, 'sync:update', { reason, actor: 'Webhook', branchName: state.branchName });
      },
      refreshTenantIntegrationsCache,
      getPublicContext,
      broadcastTenantEvent,
      addBalancedJournal,
    })
  );

  // Mount 3rd-Party Delivery Aggregator Hub Router (Foodpanda / Yango Food / Krave Mart)
  app.use(
    '/api/v1',
    createAggregatorHubRouter({
      getDb: () => db,
      getActiveTenantId,
      getCurrentUser,
      getPublicContext,
      isModuleActive,
      saveDb,
      addAudit,
      addBalancedJournal,
      computeDualTax,
      resolveFiscalStamp,
      enqueueFiscalSync,
      depleteOrderInventory: (items, channel, orderNumber, isOfflineReplay) =>
        depleteOrderInventory(items, channel, orderNumber, isOfflineReplay),
      restoreOrderInventory: (items, channel, orderNumber) =>
        restoreOrderInventory(items, channel, orderNumber),
      broadcastTenantEvent,
      getTenantIntegrations: (tid) => tenantIntegrationsCache.get(tid) || [],
      loadTenantForWebhook: async (tid) => {
        try {
          const loaded = await ensureTenantLoadedForRequest(tid);
          return loaded.db;
        } catch {
          return null;
        }
      },
      persistTenantAfterWebhook: async (tid, state, reason) => {
        tenantCache.set(tid, state);
        await saveTenantSnapshotToSql(tid, state);
        broadcastTenantEvent(tid, 'sync:update', { reason, actor: 'AggregatorWebhook', branchName: state.branchName });
      },
    })
  );

  // Phase 1 P0-01 & P0-07: Global Default-Deny /api/v1 Authentication & Cross-Tenant Isolation Boundary
  app.use('/api/v1', (req: AuthedRequest, res, next) => {
    if (req.crossTenantBlocked) {
      res.status(403).json({
        error: 'CROSS_TENANT_FORBIDDEN',
        message: 'Cross-tenant access denied. Session is bound to a different tenant.',
      });
      return;
    }
    if (req.sessionUser || req.firebaseUser) {
      next();
      return;
    }
    const p = req.path || '';
    const isPublicAllowlisted =
      p === '/health' ||
      p === '/status' ||
      p === '/packages' ||
      p === '/plans' ||
      p.startsWith('/plans/') ||
      p === '/demo-request' ||
      p === '/inquiries' ||
      p === '/session/context' ||
      p.startsWith('/auth/') ||
      p.startsWith('/onboarding') ||
      p.startsWith('/tenant/pin') ||
      /^\/tenant\/[^/]+\/(pin|enter-owner|public-info)$/.test(p) ||
      p.startsWith('/webhooks/') ||
      p.startsWith('/aggregator/webhook') ||
      p.startsWith('/payments/ipn') ||
      p.startsWith('/direct-order') ||
      p.startsWith('/loyalty/public') ||
      p.startsWith('/loyalty-ordering/public') ||
      p.startsWith('/table-qr/public') ||
      p.startsWith('/table-qr-expo/public') ||
      p === '/sla-ops/status' ||
      p === '/kitchen-mode' ||
      p === '/tenant-portal/resolve-domain' ||
      p === '/tenant-portal/domain-allowed' ||
      p === '/sla-ops/public-status' ||
      p.startsWith('/security-push/forgot-password') ||
      p === '/super-admin/pricing/public' ||
      p === '/super-admin/plans/public' ||
      p === '/super-admin/broadcasts/public' ||
      p === '/super-admin/leads/facebook-webhook' ||
      p === '/leads/facebook-webhook' ||
      p.startsWith('/pipeline/public/') ||
      p.startsWith('/pipeline/inbox/webhooks/') ||
      // Phase 03 Windows Print Agent: Bearer-token / enrollment-code
      // auth inside the printer-core router (no browser cookie on cashier PC).
      p === '/agents/enroll' ||
      p === '/agents/heartbeat' ||
      p === '/agents/config' ||
      p.startsWith('/agents/jobs/') ||
      p === '/agents/desktop-app/update-check' ||
      (p.startsWith('/agents/desktop-app/releases/') && p.endsWith('/download')) ||
      (p.startsWith('/agents/mobile-app/releases/') && p.endsWith('/download')) ||
      // Edge Hub cloud sync: enrolled-agent Bearer token auth in the
      // handler (cashier PC has no browser session cookie). BOTH
      // allowlists must carry these or the agent gets 401.
      p === '/edge/sync/orders' ||
      p === '/edge/menu-snapshot';
    if (isPublicAllowlisted) {
      next();
      return;
    }
    res.status(401).json({
      error: 'AUTH_REQUIRED',
      message: 'Authentication required. Default-deny API policy rejected unauthenticated access.',
    });
  });

  // Feature Audit — every relevant mutating action is audit-logged, in
  // every module, without each handler having to remember. Handlers that
  // already wrote their own specific audit entry during the request are
  // detected (audit head changed) and never double-logged. Sensitive
  // values (passwords, PINs, tokens) are never recorded.
  app.use('/api/v1', (req: AuthedRequest, res: Response, next: NextFunction) => {
    const classification = classifyFeatureAudit(req.method, req.path || '');
    if (!classification || (!req.sessionUser && !req.firebaseUser)) {
      next();
      return;
    }
    const scopeDb = getRequestScopeOrNull()?.db;
    const auditHeadBefore = scopeDb?.auditLogs?.[0]?.id;
    const actorName = req.sessionUser?.name || req.firebaseUser?.name || req.firebaseUser?.email || 'System';
    const actorRole = req.sessionUser?.role || 'OWNER';
    const originalJson = res.json.bind(res);
    let audited = false;
    res.json = ((body: unknown) => {
      if (!audited) {
        audited = true;
        try {
          const status = res.statusCode;
          const handlerAlreadyAudited =
            Boolean(scopeDb) && scopeDb!.auditLogs?.[0]?.id !== auditHeadBefore;
          const denied = status === 401 || status === 403;
          if (!handlerAlreadyAudited && (status < 400 || denied)) {
            addAudit(
              actorName,
              actorRole,
              denied ? `${classification.action}_DENIED` : classification.action,
              buildFeatureAuditDetail(classification, req.method, req.path || '', status, req.body),
              denied && classification.severity === 'INFO' ? 'WARNING' : classification.severity
            );
            // Persist the audit entry with the mutation it describes.
            // The critical-writes middleware holds the response until
            // pending snapshot saves settle.
            void saveDb('FEATURE_AUDIT').catch(() => undefined);
          }
        } catch {
          // Audit must never break the actual operation.
        }
      }
      return originalJson(body);
    }) as Response['json'];
    next();
  });

  // Strict Server-Side RBAC Guard on ALL Privileged / Operational Endpoints
  const adminOnly = requireRoles('OWNER', 'GM', 'MANAGER', 'PLATFORM_ADMIN');
  const financeReadRoles = requireRoles('OWNER', 'GM', 'MANAGER', 'ACCOUNTANT', 'PLATFORM_ADMIN');
  const tillRoles = requireRoles('CASHIER', 'MANAGER', 'OWNER', 'PLATFORM_ADMIN');
  const floorRoles = requireRoles('WAITER', 'CASHIER', 'SUPERVISOR', 'GM', 'MANAGER', 'OWNER', 'PLATFORM_ADMIN');
  const kitchenOrAdmin = requireRoles('KITCHEN', 'CASHIER', 'SUPERVISOR', 'GM', 'MANAGER', 'OWNER', 'PLATFORM_ADMIN');
  // Delivery coordination (assign a rider) is floor supervision; settling a
  // rider's cash stays till-only below.
  const deliveryCoordinateRoles = requireRoles('CASHIER', 'SUPERVISOR', 'GM', 'MANAGER', 'OWNER', 'PLATFORM_ADMIN');

  app.use('/api/v1/operqon', adminOnly);
  app.use('/api/v1/staff', adminOnly);
  app.use('/api/v1/devices', adminOnly);
  app.use('/api/v1/workforce', adminOnly);
  app.use('/api/v1/platform', requireRoles('OWNER', 'PLATFORM_ADMIN'));
  app.use('/api/v1/system/currency', adminOnly);
  app.use('/api/v1/system/branch', adminOnly);
  app.use('/api/v1/catalog/save-item', adminOnly);
  app.use('/api/v1/catalog/menu-sections', adminOnly);
  app.use('/api/v1/catalog/happy-hour', adminOnly);
  app.use('/api/v1/catalog/toggle-86', kitchenOrAdmin);
  app.use('/api/v1/enterprise', adminOnly);
  app.use('/api/v1/analytics/consolidated-pnl', requireRoles('PLATFORM_ADMIN'));
  app.use('/api/v1/analytics', financeReadRoles);
  app.use('/api/v1/inventory', adminOnly);
  app.use('/api/v1/warehouses', adminOnly);
  app.use('/api/v1/warehouse-ops', adminOnly);
  app.use('/api/v1/analytics/fraud-radar', adminOnly);
  app.use('/api/v1/customers/create', tillRoles);
  app.use('/api/v1/customers/collect-due', tillRoles);
  app.use('/api/v1/customers/corporate-invoice', adminOnly);
  app.use('/api/v1/customers/corporate-settle', adminOnly);
  app.use('/api/v1/customers/corporate-employee', adminOnly);
  app.use('/api/v1/corporate-b2b', adminOnly);
  app.use('/api/v1/gift-cards/issue', tillRoles);
  app.use('/api/v1/gift-cards/registry', tillRoles);
  app.use('/api/v1/gift-cards/:code/status', adminOnly);
  app.use('/api/v1/enterprise/branches', adminOnly);
  app.use('/api/v1/enterprise/franchise', adminOnly);
  app.use('/api/v1/enterprise/events', adminOnly);
  app.use('/api/v1/enterprise/business-profile', adminOnly);
  app.use('/api/v1/enterprise/backup', adminOnly);
  app.use('/api/v1/enterprise/receipt-preview', tillRoles);
  // Phase 39: Safe Runtime Feature-Gate Middleware (403 FEATURE_MODULE_DISABLED for switched-OFF features)
  registerCanonicalEntitlementChecker(isModuleEntitledForTenant);
  app.use(createFeatureGateMiddleware());
  app.use('/api/v1/sync/lan-status', tillRoles);
  app.use('/api/v1/sync/lan-batch', tillRoles);
  app.use('/api/v1/fiscal/retry-queue', adminOnly);
  app.use('/api/v1/finance', adminOnly);
  app.use('/api/v1/plugins/simulate-ipn', adminOnly);
  app.use('/api/v1/plugins/verify-ipn', tillRoles);
  app.use('/api/v1/aggregators/toggle-pause', adminOnly);
  app.use('/api/v1/aggregators/simulate-order', adminOnly);
  app.use('/api/v1/aggregators/bulk-price', adminOnly);
  app.use('/api/v1/comms/sendqon', tillRoles);
  app.use('/api/v1/floor/tables/save', adminOnly);
  app.use('/api/v1/floor/tables/positions', adminOnly);
  app.use('/api/v1/orders/:id/amend', floorRoles);
  app.use('/api/v1/orders/:id/split', floorRoles);
  app.use('/api/v1/orders/:id/split-shares', tillRoles);
  app.use('/api/v1/orders/:id/reprint', tillRoles);
  app.use('/api/v1/orders/:id/transfer-table', floorRoles);
  app.use('/api/v1/orders/merge', floorRoles);
  app.use('/api/v1/delivery/assign', deliveryCoordinateRoles);
  app.use('/api/v1/delivery/settle-rider', tillRoles);
  app.use('/api/v1/kds/tickets/:id/bump', kitchenOrAdmin);
  app.use('/api/v1/kds/tickets/:id/recall', kitchenOrAdmin);
  app.use('/api/v1/kds/tickets/:id/fire', kitchenOrAdmin);
  app.use('/api/v1/kds/tickets/:id/hold', kitchenOrAdmin);
  app.use('/api/v1/floor/waitlist', floorRoles);
  app.use('/api/v1/floor/reservations', floorRoles);
  app.use('/api/v1/floor/tables/:id/guests', floorRoles);
  app.use('/api/v1/floor/tables/:id/action', floorRoles);
  app.use('/api/v1/shifts/open', tillRoles);
  app.use('/api/v1/shifts/cash-event', tillRoles);
  app.use('/api/v1/shifts/no-sale', tillRoles);
  app.use('/api/v1/shifts/x-report', tillRoles);
  app.use('/api/v1/shifts/close-z', tillRoles);
  app.use('/api/v1/shifts/z-print-payload', tillRoles);
  app.use('/api/v1/shifts/current', tillRoles);
  app.use('/api/v1/shifts/drawer-lease', tillRoles);
  app.use('/api/v1/shifts/:id', tillRoles);
  app.use('/api/v1/business-days', tillRoles);
  app.use('/api/v1/shift-events/sync', tillRoles);
  app.use('/api/v1/hardware/drawer-kick', tillRoles);
  app.use('/api/v1/hardware/network-print', tillRoles);
  app.use('/api/v1/hardware/printer-pair-save', tillRoles);
  app.use('/api/v1/hardware/print-queue', tillRoles);
  app.use('/api/v1/hardware/scale-parse', tillRoles);
  app.use('/api/v1/hardware/diagnostics', tillRoles);
  app.use('/api/v1/accounting/manual-journal', adminOnly);
  app.use('/api/v1/accounting/period-lock', adminOnly);
  app.use('/api/v1/accounting/journals/:id/reverse', adminOnly);
  app.use('/api/v1/exports', financeReadRoles);
  app.get('/api/v1/business/profile', financeReadRoles, (_req, res) => {
    res.json({ profile: resolveBusinessProfile(db) });
  });
  app.put('/api/v1/business/profile', adminOnly, (req, res) => {
    const b = (req.body || {}) as Partial<import('./src/types/rektrs.ts').BusinessBrandingProfile>;
    const current = resolveBusinessProfile(db);
    const logoDataUrl = typeof b.logoDataUrl === 'string' ? b.logoDataUrl.trim() : current.logoDataUrl;
    if (logoDataUrl && logoDataUrl.length > 500_000) {
      res.status(400).json({ error: 'LOGO_TOO_LARGE', message: 'Logo image must be under 350 KB.' });
      return;
    }
    const PRINT_FIELD_KEYS = ['businessName','logo','branch','address','phone','ntn','strn','posId','fiscalProvider','orderNumber','channel','dateTime','table','guest','itemModifiers','itemNotes','subtotal','discount','serviceCharge','tax','deliveryFee','tip','tenders','change','fiscalInvoice','footer'] as const;
    const sanitizePrintFields = (raw: unknown) => {
      if (!raw || typeof raw !== 'object') return current.printFields;
      const out: Record<string, boolean> = {};
      for (const k of PRINT_FIELD_KEYS) {
        const v = (raw as Record<string, unknown>)[k];
        if (typeof v === 'boolean') out[k] = v;
      }
      return out;
    };
    const sanitizeCustomFields = (raw: unknown, fallback: unknown) => {
      if (!Array.isArray(raw)) return fallback as import('./src/types/rektrs.ts').PrintCustomField[] | undefined;
      return raw.slice(0, 12).map((f, i) => {
        const o = (f || {}) as Record<string, unknown>;
        return {
          id: String(o.id || `cf-${i}`).slice(0, 40),
          label: String(o.label ?? '').trim().slice(0, 40),
          value: String(o.value ?? '').trim().slice(0, 120),
          showLabel: o.showLabel !== false,
        };
      }).filter((f) => f.label || f.value);
    };
    const nextProfile: import('./src/types/rektrs.ts').BusinessBrandingProfile = {
      businessName: String(b.businessName ?? current.businessName).trim() || current.businessName,
      phone: String(b.phone ?? current.phone ?? '').trim().slice(0, 40),
      address: String(b.address ?? current.address ?? '').trim().slice(0, 160),
      printFields: sanitizePrintFields(b.printFields),
      customHeaderFields: sanitizeCustomFields(b.customHeaderFields, current.customHeaderFields),
      customFooterFields: sanitizeCustomFields(b.customFooterFields, current.customFooterFields),
      logoDataUrl,
      ntn: String(b.ntn ?? current.ntn).trim(),
      strn: String(b.strn ?? current.strn).trim(),
      posRegistrationId: String(b.posRegistrationId ?? current.posRegistrationId).trim(),
      receiptHeader: String(b.receiptHeader ?? current.receiptHeader ?? '').trim().slice(0, 300),
      receiptTemplateDesign: (['CLASSIC','CENTERED','MINIMAL'].includes(String(b.receiptTemplateDesign)) ? b.receiptTemplateDesign : current.receiptTemplateDesign) as 'CLASSIC' | 'CENTERED' | 'MINIMAL' | undefined,
      receiptFooter: String(b.receiptFooter ?? current.receiptFooter).trim().slice(0, 300),
      printDesigner: typeof b.printDesigner === 'string' ? b.printDesigner.slice(0, 20000) : current.printDesigner,
      a4TemplateDesign: (['CLASSIC','MODERN','MINIMAL'].includes(String(b.a4TemplateDesign)) ? b.a4TemplateDesign : current.a4TemplateDesign) as 'CLASSIC' | 'MODERN' | 'MINIMAL' | undefined,
      a4HeaderText: String(b.a4HeaderText ?? current.a4HeaderText ?? '').slice(0, 300),
      a4FooterText: String(b.a4FooterText ?? current.a4FooterText ?? '').slice(0, 300),
      a4ShowLogo: typeof b.a4ShowLogo === 'boolean' ? b.a4ShowLogo : current.a4ShowLogo,
      a4ShowBusinessName: typeof b.a4ShowBusinessName === 'boolean' ? b.a4ShowBusinessName : current.a4ShowBusinessName,
      a4ShowAddressPhone: typeof b.a4ShowAddressPhone === 'boolean' ? b.a4ShowAddressPhone : current.a4ShowAddressPhone,
      a4ShowNtnStrn: typeof b.a4ShowNtnStrn === 'boolean' ? b.a4ShowNtnStrn : current.a4ShowNtnStrn,
      a4Orientation: b.a4Orientation === 'LANDSCAPE' || b.a4Orientation === 'PORTRAIT' ? b.a4Orientation : current.a4Orientation,
      a4MarginMm: Number.isFinite(Number(b.a4MarginMm)) && b.a4MarginMm !== undefined ? Math.max(6, Math.min(25, Math.round(Number(b.a4MarginMm)))) : current.a4MarginMm,
      a4AccentColor: /^#[0-9a-fA-F]{6}$/.test(String(b.a4AccentColor || '')) ? String(b.a4AccentColor) : current.a4AccentColor,
      invoicePrefix: String(b.invoicePrefix ?? current.invoicePrefix)
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, '')
        .slice(0, 8) || 'ZB',
      bilingualUrdu: typeof b.bilingualUrdu === 'boolean' ? b.bilingualUrdu : current.bilingualUrdu,
      cashTaxBps: Number.isFinite(Number(b.cashTaxBps)) ? Math.max(0, Math.min(3000, Math.round(Number(b.cashTaxBps)))) : current.cashTaxBps,
      digitalTaxBps: Number.isFinite(Number(b.digitalTaxBps)) ? Math.max(0, Math.min(3000, Math.round(Number(b.digitalTaxBps)))) : current.digitalTaxBps,
      taxAuthority: String(b.taxAuthority ?? current.taxAuthority).trim() || current.taxAuthority,
      serviceChargeEnabled: typeof b.serviceChargeEnabled === 'boolean' ? b.serviceChargeEnabled : current.serviceChargeEnabled,
      serviceChargeBps: Number.isFinite(Number(b.serviceChargeBps)) && b.serviceChargeBps !== undefined ? Math.max(0, Math.min(3000, Math.round(Number(b.serviceChargeBps)))) : current.serviceChargeBps,
      serviceChargeApplyDineIn: typeof b.serviceChargeApplyDineIn === 'boolean' ? b.serviceChargeApplyDineIn : current.serviceChargeApplyDineIn,
      serviceChargeApplyTakeaway: typeof b.serviceChargeApplyTakeaway === 'boolean' ? b.serviceChargeApplyTakeaway : current.serviceChargeApplyTakeaway,
      serviceChargeApplyDelivery: typeof b.serviceChargeApplyDelivery === 'boolean' ? b.serviceChargeApplyDelivery : current.serviceChargeApplyDelivery,
      googleReviewUrl: (() => {
        const raw = String(b.googleReviewUrl ?? current.googleReviewUrl ?? '').trim().slice(0, 300);
        return /^https:\/\//i.test(raw) ? raw : '';
      })(),
      updatedAt: new Date().toISOString(),
    };
    (db as typeof db & { businessProfile?: import('./src/types/rektrs.ts').BusinessBrandingProfile }).businessProfile = nextProfile;
    db.enterpriseProfile = {
      ...(db.enterpriseProfile || buildDefaultBusinessProfile(db.branchName)),
      logoUrl: nextProfile.logoDataUrl || db.enterpriseProfile?.logoUrl || '',
      legalName: nextProfile.businessName || db.enterpriseProfile?.legalName || db.branchName,
      brandName: nextProfile.businessName || db.enterpriseProfile?.brandName || db.branchName,
      receiptHeader: nextProfile.receiptHeader || db.enterpriseProfile?.receiptHeader || '',
      receiptFooter: nextProfile.receiptFooter || db.enterpriseProfile?.receiptFooter || '',
      googleReviewUrl: nextProfile.googleReviewUrl || '',
    };
    db.taxConfig = {
      cashTaxBps: nextProfile.cashTaxBps,
      digitalTaxBps: nextProfile.digitalTaxBps,
      dualTaxEnabled: db.taxConfig?.dualTaxEnabled ?? true,
      taxAuthority: nextProfile.taxAuthority,
    };
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'BUSINESS_PROFILE_UPDATED',
      `Updated business profile & receipt branding (${nextProfile.businessName}, NTN ${nextProfile.ntn || 'n/a'}).`,
      'INFO'
    );
    saveDb();
    res.json({ ok: true, profile: nextProfile, context: getPublicContext() });
  });

  app.get('/api/v1/exports/:dataset', financeReadRoles, (req, res) => {
    const rawDataset = String(req.params.dataset || '').toLowerCase() as ExportDataset;
    const allowed: ExportDataset[] = ['orders', 'tax-ledger', 'journals', 'inventory', 'payroll', 'khata-aging'];
    if (!allowed.includes(rawDataset)) {
      res.status(400).json({ error: 'INVALID_EXPORT_DATASET', allowed });
      return;
    }
    const format = String(req.query.format || 'csv').toLowerCase();
    const fromIso = typeof req.query.from === 'string' ? req.query.from : undefined;
    const toIso = typeof req.query.to === 'string' ? req.query.to : undefined;
    const { headers, rows, filename } = buildOwnerExportDataset(db, rawDataset, fromIso, toIso);
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'OWNER_DATA_EXPORT',
      `Exported ${rawDataset} (${rows.length} rows, ${format.toUpperCase()}).`,
      'INFO'
    );
    if (format === 'json') {
      res.json({ dataset: rawDataset, count: rows.length, generatedAt: new Date().toISOString(), rows });
      return;
    }
    const csv = rowsToCsv(headers, rows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  });

  // 0. Real-Time Multi-Device SSE Stream & Terminal Presence
  app.get('/api/v1/events/stream', (req: AuthedRequest, res: Response) => {
    const tid = getActiveTenantId();
    const rawClientId = typeof req.query.clientId === 'string' ? req.query.clientId.trim() : '';
    const clientId =
      rawClientId && /^[a-zA-Z0-9_-]{4,64}$/.test(rawClientId)
        ? rawClientId
        : `term-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const rawSurface = typeof req.query.surface === 'string' ? req.query.surface.trim().toUpperCase() : 'POS';
    const surface = ['POS', 'WAITER', 'KDS', 'ADMIN', 'GUEST'].includes(rawSurface) ? rawSurface : 'POS';

    const cleanup = registerSseClient({
      tenantId: tid,
      clientId,
      surface,
      role: req.sessionUser?.role || getCurrentUser()?.role || 'SYSTEM',
      userName: req.sessionUser?.name || getCurrentUser()?.name || 'System',
      res,
    });

    req.on('close', cleanup);
    req.on('end', cleanup);
  });

  app.post('/api/v1/events/surface', (req: AuthedRequest, res: Response) => {
    const { clientId, surface } = req.body as { clientId?: string; surface?: string };
    if (!clientId || !surface) {
      res.status(400).json({ error: 'INVALID_SURFACE_UPDATE' });
      return;
    }
    const presence = updateSseClientSurface(getActiveTenantId(), clientId, surface.toUpperCase());
    res.json({ presence });
  });

  app.get('/api/v1/events/presence', (_req, res) => {
    res.json(getTenantPresence(getActiveTenantId()));
  });

  // 1. Session Context
  app.get('/api/v1/session/context', (req, res) => {
    // Lane A 2026-12-21: check the cheap version key BEFORE building
    // the snapshot. Previously getPublicContext() ran in full on every
    // 10s poll and only then was the ETag compared, so even a 304 cost
    // a whole ~1.6MB snapshot build (3.6-15s observed). Now an
    // unchanged poll answers 304 / cached serialized body directly;
    // any mutation bumps the tenant generation synchronously in
    // saveDb/saveDbAsync, so changed data is fresh on the next poll.
    // P03 heartbeat truth stays in the key (state + 10s age bucket +
    // printer), so the badge can never hide behind a 304.
    const { key, tenantId, generation, bypass } = sessionContextCacheKey();
    res.setHeader('Cache-Control', 'no-store');
    if (!bypass) {
      const hit = sessionContextCache.getFresh(key);
      if (hit) {
        res.setHeader('ETag', hit.etag);
        res.setHeader('X-Context-Cache', 'HIT');
        if (ifNoneMatchMatches(req.headers['if-none-match'], hit.etag)) {
          res.status(304).end();
          return;
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.send(hit.body);
        return;
      }
    }
    const ctx = getPublicContext();
    const body = JSON.stringify(ctx);
    // getPublicContext can itself saveDb (old held-bill rounding);
    // if the generation moved during the build, serve this body but
    // do not cache it under the pre-build key.
    const generationMoved = getContextGeneration(tenantId) !== generation;
    const entry =
      bypass || generationMoved
        ? { etag: etagForContext(key, body) }
        : sessionContextCache.set(key, body);
    res.setHeader('ETag', entry.etag);
    res.setHeader('X-Context-Cache', bypass ? 'BYPASS' : 'MISS');
    if (ifNoneMatchMatches(req.headers['if-none-match'], entry.etag)) {
      res.status(304).end();
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.send(body);
  });

  // 2. Dual-Mode Auth (R-16 + Unified 4–6 Digit Individual Staff PIN + Per-Staff/IP R-35 Lockout + Device Sessions)
  app.get('/api/v1/auth/policy', (_req, res) => {
    const tid = getActiveTenantId();
    const state = getTenantAuthPolicyState(tid);
    const branches = (db.franchiseBranches && db.franchiseBranches.length > 0)
      ? db.franchiseBranches.map((b) => ({ id: b.id, branchCode: b.branchCode, branchName: b.branchName }))
      : [{ id: 'branch-main', branchCode: 'MAIN', branchName: db.branchName || 'Main Branch' }];
    res.json({
      ok: true,
      policy: state.policy,
      branches,
      isProductionEnv: process.env.NODE_ENV === 'production',
    });
  });

  app.put('/api/v1/auth/policy', adminOnly, (req, res) => {
    const tid = getActiveTenantId();
    const result = updateTenantAuthPolicy(tid, req.body || {});
    if (!result.ok) {
      res.status(result.status).json({ ok: false, code: result.code, error: result.error });
      return;
    }
    res.json({ ok: true, policy: result.policy });
  });

  app.get('/api/v1/staff/credentials-map', adminOnly, (_req, res) => {
    const tid = getActiveTenantId();
    res.json({ ok: true, usernames: listStaffUsernames(tid) });
  });

  app.put('/api/v1/staff/:id/credentials', adminOnly, (req, res) => {
    const tid = getActiveTenantId();
    const result = setStaffPasswordCredential(tid, db, req.params.id, req.body || {});
    if (!result.ok) {
      res.status(result.status).json({ ok: false, code: result.code, error: result.error });
      return;
    }
    addAudit(getCurrentUser()?.name || 'System', getCurrentUser()?.role || 'OWNER', 'STAFF_CREDENTIALS_UPDATED', `Updated username (${result.username}) for staff ${result.staffId}.`);
    res.json(result);
  });

  app.post('/api/v1/auth/staff-password-login', zillBillAuthLimiter, async (req, res) => {
    const tid = getActiveTenantId();
    const authState = getTenantAuthPolicyState(tid);
    if (!authState.policy.passwordLoginEnabled) {
      res.status(403).json({
        error: 'PASSWORD_LOGIN_DISABLED',
        message: 'Username & Password login is disabled by branch administrator. Use Staff PIN.',
      });
      return;
    }
    const { username, password, branchId, surface } = req.body as {
      username?: string;
      password?: string;
      branchId?: string;
      surface?: string;
    };
    // SEC-003: Rely on Express req.ip (governed by app.set('trust proxy', getTrustedProxyCidrs()))
    const clientIp = (req.ip || req.socket?.remoteAddress || 'unknown').trim();
    const terminalId =
      typeof req.headers['x-rektrs-client-id'] === 'string' ? req.headers['x-rektrs-client-id'] : undefined;

    const lockPolicy = pinLockoutPolicy();
    const ipLock = checkPinLockout({ tenantId: tid, ipAddress: clientIp, terminalId, maxAttempts: lockPolicy.maxAttempts });
    if (ipLock.locked) {
      res.status(429).json({
        error: 'AUTH_LOCKED',
        message: `Too many failed attempts. Terminal locked for ${lockPolicy.lockoutMinutes} minutes.`,
      });
      return;
    }

    const member = findStaffByPasswordLogin(tid, db, String(username || ''), String(password || ''));
    if (!member) {
      const failState = recordFailedPinAttempt({ tenantId: tid, ipAddress: clientIp, terminalId, ...lockPolicy });
      res.status(failState.locked ? 429 : 401).json({
        error: failState.locked ? 'AUTH_LOCKED' : 'INVALID_CREDENTIALS',
        message: failState.locked
          ? `Too many failed attempts. Terminal locked for ${lockPolicy.lockoutMinutes} minutes.`
          : `Invalid username or password. ${failState.remainingAttempts} attempt(s) remaining.`,
      });
      return;
    }

    if (member.status === 'DISABLED') {
      res.status(403).json({ error: 'STAFF_DISABLED', message: 'This employee account has been disabled.' });
      return;
    }

    clearPinLockout({ tenantId: tid, ipAddress: clientIp, terminalId, staffId: member.id });
    const isSandboxTid = Boolean(tenantsDirectory.find((t) => t.id === tid)?.isSandbox || tid === 'rektrs-sandbox');
    const devSession = registerDeviceSession({
      tenantId: tid,
      staffId: member.id,
      staffName: member.name,
      role: member.role,
      surface: (surface || (member.role === 'KITCHEN' ? 'KITCHEN' : member.role === 'WAITER' ? 'WAITER' : 'POS')).toUpperCase(),
      ipAddress: clientIp,
      userAgent: String(req.headers['user-agent'] || ''),
    });

    const loggedInUser = { id: member.id, name: member.name, role: member.role, authMode: 'OIDC' as const };
    setCurrentUser(loggedInUser);
    const sessionToken = signSessionToken({
      id: member.id,
      name: member.name,
      role: member.role,
      authMode: 'OIDC',
      tenantId: tid,
      deviceSessionId: devSession.id,
      surface: devSession.surface,
      assignedBranchIds: branchId ? [branchId] : member.assignedBranchIds || [member.branch || db.branchName],
      branchId: branchId || member.assignedBranchIds?.[0] || member.branch || db.branchName,
      branchSessionVersion: 1,
      isSandboxSession: isSandboxTid,
    });
    addAudit(member.name, member.role, 'PASSWORD_LOGIN', `Logged in via Username & Password (${branchId || db.branchName}).`);
    await saveDbAsync('PASSWORD_LOGIN');
    setSessionCookies(req, res, sessionToken, tid);
    res.json({ user: loggedInUser, sessionToken, deviceSessionId: devSession.id, context: getPublicContext() });
  });

  app.post('/api/v1/auth/pin-login', async (req, res) => {
    if (!getTenantAuthPolicyState(getActiveTenantId()).policy.pinLoginEnabled) { res.status(403).json({ error: 'PIN_LOGIN_DISABLED', message: 'Staff PIN login is disabled by branch administrator.' }); return; }
    const { pin, surface } = req.body as { pin?: string; surface?: string };
    if (!isValidStaffPin(pin)) {
      res.status(400).json({ error: 'INVALID_PIN_FORMAT', message: 'Enter a 4 to 6 digit numeric staff PIN.' });
      return;
    }
    const cleanPin = pin.trim();
    const tid = getActiveTenantId();
    // SEC-003: Rely on Express req.ip (governed by app.set('trust proxy', getTrustedProxyCidrs()))
    const clientIp = (req.ip || req.socket?.remoteAddress || 'unknown').trim();
    const terminalId =
      typeof req.headers['x-rektrs-client-id'] === 'string' ? req.headers['x-rektrs-client-id'] : undefined;

    // R-35: Check per-IP/terminal lockout first
    const lockPolicy = pinLockoutPolicy();
    const ipLock = checkPinLockout({ tenantId: tid, ipAddress: clientIp, terminalId, maxAttempts: lockPolicy.maxAttempts });
    if (ipLock.locked) {
      res.status(429).json({
        error: 'PIN_LOCKED',
        remainingAttempts: 0,
        lockedUntil: ipLock.lockedUntil,
        message: `Too many failed attempts. Terminal PIN locked for ${lockPolicy.lockoutMinutes} minutes.`,
      });
      return;
    }

    // Match operational staff first (CASHIER / WAITER / KITCHEN / SUPERVISOR /
    // GM — RBAC 2026-12-20 mobile roles), then check privileged roles (R-16)
    const operationalMatch = db.staff.find(
      (s) =>
        matchesStaffPin(s, cleanPin) &&
        (s.role === 'CASHIER' || s.role === 'WAITER' || s.role === 'KITCHEN' || s.role === 'SUPERVISOR' || s.role === 'GM')
    );

    if (!operationalMatch) {
      const managerMatch = db.staff.find(
        (s) =>
          matchesStaffPin(s, cleanPin) &&
          (s.role === 'MANAGER' || s.role === 'OWNER' || s.role === 'PLATFORM_ADMIN' || s.role === 'ACCOUNTANT')
      );
      if (managerMatch) {
        addAudit(
          managerMatch.name,
          managerMatch.role,
          'MANAGER_PIN_REJECTED_ON_TILL',
          'R-16 security policy: Manager/Owner/Accountant must sign in via Owner Console or Google Sign-In.',
          'WARNING'
        );
        saveDb();
        res.status(403).json({
          error: 'MANAGER_PIN_FORBIDDEN',
          message: 'Manager/Owner PINs are disabled on the Till PIN pad (R-16). Sign in on the Owner & Manager panel.',
        });
        return;
      }

      const failState = recordFailedPinAttempt({ tenantId: tid, ipAddress: clientIp, terminalId, ...lockPolicy });
      if (failState.locked) {
        addAudit('PIN Pad', 'SYSTEM', 'PIN_LOCKOUT_15M', `${lockPolicy.maxAttempts} consecutive failed PIN attempts from ${clientIp} triggered ${lockPolicy.lockoutMinutes}m lock.`, 'CRITICAL');
        saveDb();
      }
      res.status(failState.locked ? 429 : 401).json({
        error: failState.locked ? 'PIN_LOCKED' : 'INVALID_PIN',
        remainingAttempts: failState.remainingAttempts,
        lockedUntil: failState.lockedUntil,
        message: failState.locked
          ? `Too many failed attempts. Terminal PIN locked for ${lockPolicy.lockoutMinutes} minutes.`
          : `Invalid PIN. ${failState.remainingAttempts} of ${lockPolicy.maxAttempts} attempts left before ${lockPolicy.lockoutMinutes}m lock.`,
      });
      return;
    }

    if (operationalMatch.status === 'DISABLED') {
      res.status(403).json({
        error: 'STAFF_DISABLED',
        message: 'This employee account has been disabled by management.',
      });
      return;
    }

    // Check per-staff R-35 lockout as well
    const staffLock = checkPinLockout({
      tenantId: tid,
      ipAddress: clientIp,
      terminalId,
      staffId: operationalMatch.id,
      maxAttempts: lockPolicy.maxAttempts,
    });
    if (
      staffLock.locked ||
      (operationalMatch.lockedUntil && new Date(operationalMatch.lockedUntil).getTime() > Date.now())
    ) {
      res.status(429).json({
        error: 'PIN_LOCKED',
        remainingAttempts: 0,
        lockedUntil: staffLock.lockedUntil || operationalMatch.lockedUntil,
        message: `This employee PIN is locked for ${lockPolicy.lockoutMinutes} minutes. Ask your Manager or Owner to unlock it.`,
      });
      return;
    }

    if (surface) {
      const surfaceCheck = validateSurfaceRoleAccess(surface, operationalMatch.role);
      if (!surfaceCheck.allowed) {
        res.status(surfaceCheck.status).json({
          error: surfaceCheck.error,
          message: surfaceCheck.message,
        });
        return;
      }
    }

    clearPinLockout({ tenantId: tid, ipAddress: clientIp, terminalId, staffId: operationalMatch.id });
    operationalMatch.pinAttempts = 0;
    operationalMatch.lockedUntil = null;

    const isSandboxTid = Boolean(tenantsDirectory.find((t) => t.id === tid)?.isSandbox || tid === 'rektrs-sandbox');
    const devSession = registerDeviceSession({
      tenantId: tid,
      staffId: operationalMatch.id,
      staffName: operationalMatch.name,
      role: operationalMatch.role,
      surface: (surface || (operationalMatch.role === 'KITCHEN' ? 'KITCHEN' : operationalMatch.role === 'WAITER' || operationalMatch.role === 'SUPERVISOR' ? 'WAITER' : 'POS')).toUpperCase(),
      ipAddress: clientIp,
      userAgent: String(req.headers['user-agent'] || ''),
    });

    const loggedInUser = { id: operationalMatch.id, name: operationalMatch.name, role: operationalMatch.role, authMode: 'PIN' as const };
    setCurrentUser(loggedInUser);
    const sessionToken = signSessionToken({
      id: operationalMatch.id,
      name: operationalMatch.name,
      role: operationalMatch.role,
      authMode: 'PIN',
      tenantId: tid,
      deviceSessionId: devSession.id,
      surface: devSession.surface,
      assignedBranchIds: operationalMatch.assignedBranchIds || [operationalMatch.branch || db.branchName],
      branchId: operationalMatch.assignedBranchIds?.[0] || operationalMatch.branch || db.branchName,
      branchSessionVersion: 1,
      isSandboxSession: isSandboxTid,
    });
    addAudit(operationalMatch.name, operationalMatch.role, 'PIN_LOGIN', `Logged in to ${db.branchName} via Staff PIN (${devSession.deviceLabel}).`);
    await saveDbAsync('PIN_LOGIN');
    setSessionCookies(req, res, sessionToken, tid);
    res.json({ user: loggedInUser, sessionToken, deviceSessionId: devSession.id, context: getPublicContext() });
  });

  app.post('/api/v1/auth/oidc-login', async (req, res) => {
    const tid = getActiveTenantId();
    const meta = tenantsDirectory.find((t) => t.id === tid);
    const isSandbox = Boolean(meta?.isSandbox || tid === 'rektrs-sandbox');
    const { role, credentialPin } = req.body as {
      role?: 'OWNER' | 'MANAGER' | 'PLATFORM_ADMIN';
      credentialPin?: string;
    };

    let resolvedUser: ScopedSessionUser;

    if (isSandbox) {
      const reqUser = (req as AuthedRequest).sessionUser;
      if (!reqUser?.isSandboxSession && reqUser?.role !== 'PLATFORM_ADMIN') {
        res.status(403).json({ error: 'HIDDEN_DEMO_MASTER_ONLY', message: 'Demo workspace sirf Super Admin ke hidden demo se khulta hai.' });
        return;
      }
      if (isSandboxDisabled() && reqUser?.role !== 'PLATFORM_ADMIN' && !reqUser?.isSandboxSession) {
        res.status(403).json({
          error: 'SANDBOX_DISABLED_IN_PRODUCTION',
          message: 'Training sandbox sessions are disabled in strict production mode.',
        });
        return;
      }
      // Sandbox training mode NEVER grants PLATFORM_ADMIN and is strictly pinned to rektrs-sandbox.
      if (role === 'PLATFORM_ADMIN') {
        res.status(403).json({
          error: 'SANDBOX_PLATFORM_ADMIN_FORBIDDEN',
          message: 'Platform Admin sessions cannot be created from Training Sandbox.',
        });
        return;
      }
      const sandboxRole: UserRole = role === 'MANAGER' ? 'MANAGER' : 'OWNER';
      const staffMatch = db.staff.find((s) => s.role === sandboxRole);
      resolvedUser = {
        id: staffMatch?.id || (sandboxRole === 'MANAGER' ? 'staff-mgr' : 'staff-owner'),
        name: staffMatch?.name || (sandboxRole === 'MANAGER' ? 'Sandbox Manager' : 'Sandbox Owner'),
        role: sandboxRole,
        authMode: 'OIDC',
        tenantId: 'rektrs-sandbox',
      };
    } else {
      const cleanPin = (credentialPin || '').trim();
      if (!/^\d{4,6}$/.test(cleanPin)) {
        res.status(401).json({
          error: 'CREDENTIAL_REQUIRED',
          message: 'Enter your Owner or Manager Passcode, or use Google Sign-In on production branches.',
        });
        return;
      }
      const matched = db.staff.find(
        (s) =>
          matchesStaffPin(s, cleanPin) &&
          (s.role === 'OWNER' || s.role === 'GM' || s.role === 'MANAGER' || s.role === 'PLATFORM_ADMIN')
      );
      if (!matched) {
        addAudit('Admin Console', 'SYSTEM', 'FAILED_ADMIN_LOGIN', `Invalid Owner/Manager passcode attempt on ${db.branchName}.`, 'WARNING');
        await saveDbAsync('FAILED_ADMIN_LOGIN');
        res.status(401).json({
          error: 'INVALID_ADMIN_CREDENTIAL',
          message: 'Invalid Owner or Manager passcode.',
        });
        return;
      }
      resolvedUser = {
        id: matched.id,
        name: matched.name,
        role: matched.role,
        authMode: 'OIDC',
        tenantId: tid,
      };
    }

    setCurrentUser(resolvedUser);
    const sessionToken = signSessionToken({
      ...resolvedUser,
      authMode: resolvedUser.authMode || 'OIDC',
      tenantId: isSandbox ? 'rektrs-sandbox' : tid,
      isSandboxSession: isSandbox,
    });
    addAudit(resolvedUser.name, resolvedUser.role, 'REKTRS_ID_OIDC_LOGIN', `Authenticated via Rektrs ID (${resolvedUser.role}).`);
    await saveDbAsync('OIDC_LOGIN');
    setSessionCookies(req, res, sessionToken, isSandbox ? 'rektrs-sandbox' : tid);
    res.json({ user: resolvedUser, sessionToken, context: getPublicContext() });

    // Non-blocking GeoJS Anti-Fraud Login Location Check (never slows auth)
    const loginIp = String(req.ip || req.socket.remoteAddress || '').trim();
    const expectedCc = db.currency === 'SAR' ? 'SA' : db.currency === 'AED' ? 'AE' : db.currency === 'GBP' ? 'GB' : db.currency === 'KWD' ? 'KW' : db.currency === 'BHD' ? 'BH' : 'PK';
    void lookupGeoIp(loginIp, expectedCc).then((env) => {
      const geo = env.data;
      const latestLog = db.auditLogs.find((a) => a.action === 'REKTRS_ID_OIDC_LOGIN' && a.actor === resolvedUser.name);
      if (latestLog) {
        latestLog.detail = `${latestLog.detail} Location: ${geo.city}, ${geo.country} (${geo.isp}).`;
        latestLog.geoLocation = {
          ip: geo.ip,
          city: geo.city,
          country: geo.country,
          isp: geo.isp,
          suspicious: geo.suspicious,
        };
        if (geo.suspicious) {
          latestLog.severity = 'WARNING';
          addAudit(
            resolvedUser.name,
            resolvedUser.role,
            'UNUSUAL_LOGIN_LOCATION',
            `GeoJS Alert: ${resolvedUser.name} signed in from ${geo.city}, ${geo.country} (${geo.ip} · ${geo.isp}).`,
            'WARNING'
          );
          const ownerAlertPhone = db.enterpriseProfile?.phone?.trim();
          if (ownerAlertPhone) {
            pushSendqonMessage({
              recipientPhone: ownerAlertPhone,
              recipientName: 'Branch Owner Security',
              category: 'AI_BOT',
              messageBody: `Security Alert (GeoJS): ${resolvedUser.name} (${resolvedUser.role}) signed into ${db.branchName} from ${geo.city}, ${geo.country} · ISP: ${geo.isp}.`,
              status: 'QUEUED_LOCAL',
            });
          }
        }
        saveDb();
      }
    }).catch(() => {
      // fail-closed
    });
  });

  app.post('/api/v1/auth/firebase-login', async (req, res) => {
    // Strictly ignore any client-supplied rolePreference; roles are resolved exclusively on the server.
    const { idToken } = req.body as { idToken?: string };
    if (!idToken || typeof idToken !== 'string') {
      res.status(400).json({ error: 'MISSING_ID_TOKEN', message: 'Firebase ID token is required.' });
      return;
    }
    try {
      const decoded = await adminAuth.verifyIdToken(idToken);
      const email = (decoded.email || '').trim().toLowerCase();
      const displayName = decoded.name || email.split('@')[0] || 'Authorized User';
      const requestedTid = getActiveTenantId();
      const meta = tenantsDirectory.find((t) => t.id === requestedTid);
      const isSandbox = Boolean(meta?.isSandbox || requestedTid === 'rektrs-sandbox');

      const parseEmailAllowlist = (envVal?: string) =>
        new Set(
          (envVal || '')
            .split(',')
            .map((e) => e.trim().toLowerCase())
            .filter(Boolean)
        );

      const platformAdminEmails = parseEmailAllowlist(process.env['PLATFORM_ADMIN_EMAILS']);
      const configuredOwnerEmails = parseEmailAllowlist(process.env['OWNER_EMAILS']);

      let role: UserRole | null = null;
      let boundTenantId = requestedTid;

      if (isSandbox) {
        if (email !== 'asadchoudhary@rektrs.com' && !platformAdminEmails.has(email)) {
          res.status(403).json({ error: 'HIDDEN_DEMO_MASTER_ONLY', message: 'Demo workspace sirf Super Admin ke hidden demo se khulta hai.' });
          return;
        }
        role = 'OWNER';
        boundTenantId = 'rektrs-sandbox';
      } else if (email && (email === 'asadchoudhary@rektrs.com' || platformAdminEmails.has(email))) {
        role = 'PLATFORM_ADMIN';
      } else {
        // 1. Check authoritative Cloud SQL app_users binding first (prevents tenant/role spoofing)
        const existingAppUser = await getAppUserByUid(decoded.uid);
        if (existingAppUser) {
          role = existingAppUser.role as UserRole;
          boundTenantId = existingAppUser.tenantId;
          if (role !== 'PLATFORM_ADMIN' && boundTenantId !== requestedTid) {
            res.status(403).json({
              error: 'CROSS_TENANT_FORBIDDEN',
              message: 'Your Google account is assigned to a different branch.',
            });
            return;
          }
        } else if (email && configuredOwnerEmails.has(email)) {
          role = 'OWNER';
        } else {
          // 2. Check if this email matches a provisioned staff member on this branch
          const staffMatch = email
            ? db.staff.find((s) => (s.email || '').trim().toLowerCase() === email)
            : undefined;
          if (staffMatch) {
            role = staffMatch.role;
          } else if (configuredOwnerEmails.size === 0) {
            // 3. One-time first-run owner claim when no owner has been bound in Cloud SQL yet for this branch
            const existingUserCount = await countAppUsersForTenant(requestedTid);
            if (existingUserCount === 0) {
              role = 'OWNER';
            }
          }
        }
      }

      if (!role) {
        addAudit(
          displayName,
          'SYSTEM',
          'UNAUTHORIZED_GOOGLE_LOGIN_BLOCKED',
          `Blocked unprovisioned Google account (${email || decoded.uid}) from accessing ${db.branchName}.`,
          'WARNING'
        );
        await saveDbAsync('UNAUTHORIZED_GOOGLE_LOGIN_BLOCKED');
        res.status(403).json({
          error: 'UNAUTHORIZED_GOOGLE_ACCOUNT',
          message: 'This Google account is not authorized for this branch. Ask the branch owner to add your email or sign in via Training Sandbox.',
        });
        return;
      }

      if (!isSandbox) {
        await upsertFirebaseUserInSql({
          uid: decoded.uid,
          email: email || `${decoded.uid}@rektrs.app`,
          name: displayName,
          tenantId: boundTenantId,
          role,
        });
      }

      const fbUser = {
        id: decoded.uid,
        name: displayName,
        role,
        authMode: 'FIREBASE' as const,
        email: decoded.email,
      };
      setCurrentUser(fbUser);
      const sessionToken = signSessionToken({
        id: decoded.uid,
        name: displayName,
        role,
        authMode: 'FIREBASE',
        tenantId: boundTenantId,
        email: decoded.email,
        isSandboxSession: isSandbox,
      });
      addAudit(displayName, role, 'FIREBASE_GOOGLE_LOGIN', `Signed in via Google Firebase Auth (${decoded.email || decoded.uid}) as ${role}.`);
      await saveDbAsync('FIREBASE_GOOGLE_LOGIN');
      setSessionCookies(req, res, sessionToken, boundTenantId);
      res.json({ user: fbUser, sessionToken, context: getPublicContext() });

      const fbIp = String(req.ip || req.socket.remoteAddress || '').trim();
      const expectedCc = db.currency === 'SAR' ? 'SA' : db.currency === 'AED' ? 'AE' : db.currency === 'GBP' ? 'GB' : 'PK';
      void lookupGeoIp(fbIp, expectedCc).then((env) => {
        const geo = env.data;
        const latestLog = db.auditLogs.find((a) => a.action === 'FIREBASE_GOOGLE_LOGIN' && a.actor === displayName);
        if (latestLog) {
          latestLog.detail = `${latestLog.detail} Location: ${geo.city}, ${geo.country} (${geo.isp}).`;
          latestLog.geoLocation = {
            ip: geo.ip,
            city: geo.city,
            country: geo.country,
            isp: geo.isp,
            suspicious: geo.suspicious,
          };
          saveDb();
        }
      }).catch(() => {
        // fail-closed
      });
    } catch (error) {
      console.error('Firebase login verification failed:', error);
      res.status(401).json({
        error: 'FIREBASE_AUTH_FAILED',
        message: 'Could not verify Google sign-in token. Please try signing in again.',
      });
    }
  });

  app.post('/api/v1/auth/lock', (req, res) => {
    const activeUser = getCurrentUser();
    if (activeUser) {
      addAudit(activeUser.name, activeUser.role, 'TERMINAL_LOCKED', 'Quick-lock triggered.');
    }
    setCurrentUser(null);
    saveDb();
    clearSessionCookies(req, res);
    res.json({ locked: true });
  });

  // 3. Shifts, Pay-In/Out & Blind Close-Z (R-19 / R-27 / R-28 / R-34)
  app.post('/api/v1/shifts/open', async (req, res) => {
    const { openingFloatPaisa, denominations, drawerName, countInSignOff } = req.body as { openingFloatPaisa: number; denominations?: Record<string, number>; drawerName?: string; countInSignOff?: boolean };
    let openingDenominations: Record<string, number> | undefined;
    let countedOpening: number | null = null;
    if (denominations && typeof denominations === 'object' && Object.keys(denominations).length > 0) {
      const denomRes = computeDenominationTotalPaisa(denominations);
      if (!denomRes.ok) { res.status(400).json({ error: denomRes.error, message: denomRes.message }); return; }
      countedOpening = denomRes.totalPaisa;
      openingDenominations = denomRes.normalized;
    }
    const lastZ = db.zReports[0];
    const expectedOpeningPaisa = lastZ ? (lastZ.retainedFloatPaisa ?? lastZ.nextOpeningFloatPaisa ?? null) : null;
    if (db.currentShift && db.currentShift.status === 'OPEN') {
      res.status(409).json({ error: 'SHIFT_ALREADY_OPEN', message: 'A shift is already open.' });
      return;
    }
    const resolvedDrawer = ['Counter Drawer', 'Bar Drawer', 'Takeaway Drawer'].includes(String(drawerName)) ? String(drawerName) : 'Counter Drawer';
    const resolvedFloat = countedOpening ?? Math.max(0, Math.round(openingFloatPaisa || 0));
    const openingFundingSource = (req.body as any)?.openingFundingSource as 'SAFE' | 'BANK' | 'OWNER' | 'RETAINED_COUNTER' | undefined;
    const extState = getTenantShiftExtState(getActiveTenantId());
    const activeBranchId = (req as any).sessionUser?.branchId || db.branchName || 'main';
    const shiftNo = db.nextShiftNumber++;
    const newShiftId = `shift-${shiftNo}`;
    const leaseRes = acquireDrawerLease(extState, {
      tenantId: getActiveTenantId(),
      branchId: activeBranchId,
      drawerName: resolvedDrawer,
      cashierId: getCurrentUser()?.id ?? 'system',
      cashierName: getCurrentUser()?.name ?? 'System',
      terminalId: String((req.body as any)?.terminalId || 'Counter-01'),
      shiftId: newShiftId,
    });
    if (!leaseRes.ok) {
      db.nextShiftNumber--;
      res.status(leaseRes.status).json({ error: leaseRes.error, message: leaseRes.message });
      return;
    }
    if (resolvedFloat > 0 && openingFundingSource) {
      const floatJrn = buildOpeningFloatJournalLines({ openingFloatPaisa: resolvedFloat, fundingSource: openingFundingSource });
      if (floatJrn.ok && floatJrn.lines.length > 0) {
        addBalancedJournal(`SHIFT-${shiftNo}-OPEN-FLOAT`, 'Core Till Engine', `Opening float funding (${openingFundingSource}) for Shift #${shiftNo}`, floatJrn.lines);
      }
    }
    const openedIso = new Date().toISOString();
    const bizDate = resolveBusinessDate(openedIso, extState.businessDayConfig.timezone, extState.businessDayConfig.cutoffTime);
    db.currentShift = {
      id: newShiftId,
      shiftNumber: shiftNo,
      tillName: 'Counter Till 01',
      cashierName: getCurrentUser()?.name ?? 'System',
      openedAt: openedIso,
      openingFloatPaisa: resolvedFloat,
      openingDenominations,
      expectedOpeningPaisa,
      openingVariancePaisa: expectedOpeningPaisa === null ? null : resolvedFloat - expectedOpeningPaisa,
      status: 'OPEN',
      cashEvents: [],
      hygieneChecklistDone: false,
      drawerName: resolvedDrawer,
      assignedTo: getCurrentUser()?.name ?? 'System',
      countInSignedBy: countInSignOff ? (getCurrentUser()?.name ?? 'System') : undefined,
      countInAt: countInSignOff ? openedIso : undefined,
      xReportCount: 0,
      version: 1,
      leaseId: leaseRes.lease.leaseId,
      businessDate: bizDate,
      openingFundingSource,
    };
    addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'SHIFT_OPENED', `Opened Shift #${shiftNo} with float Rs ${(db.currentShift.openingFloatPaisa / 100).toLocaleString()}`);
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('SHIFT_OPENED'));
    res.json(getPublicContext());
  });

  app.post('/api/v1/shifts/cash-event', async (req, res) => {
    if (!db.currentShift || db.currentShift.status !== 'OPEN') {
      res.status(409).json({ error: 'NO_OPEN_SHIFT', message: 'Open a shift first.' });
      return;
    }
    const { type, amountPaisa = 0, reasonCode, reason, managerPin, riderId, idempotencyKey } = req.body as {
      type: 'PAY_IN' | 'PAY_OUT' | 'NO_SALE' | 'SAFE_DROP';
      amountPaisa?: number;
      reasonCode?: string;
      reason?: string;
      managerPin?: string;
      riderId?: string;
      idempotencyKey?: string;
    };
    // Double-click guard (server): same idempotency key = same event,
    // never a second cash movement / second float issue.
    if (idempotencyKey && db.currentShift.cashEvents.some((e) => (e as any).idempotencyKey === idempotencyKey)) {
      res.json(getPublicContext());
      return;
    }
    const mgr = verifyManagerOrOwnerPin(managerPin);
    const check = validateCashEventInput({
      type,
      amountPaisa: Math.round(Number(amountPaisa) || 0),
      reasonCode,
      reason,
      actorRole: getCurrentUser()?.role,
      managerPinVerified: Boolean(mgr),
    });
    if (!check.ok) {
      res.status(check.status).json({ error: check.error, message: check.message });
      return;
    }
    // Owner-set manager paid-out cap (mobile requests only; web unchanged,
    // owner unlimited, 0 = unlimited, rider float issue is not an expense).
    const paidOutCapPaisa = currentDiscountApprovalLimits().paidOutManagerPaisa || 0;
    if (
      isMobileRequest(req) &&
      type === 'PAY_OUT' &&
      check.reasonCode !== 'RIDER_FLOAT_ISSUE' &&
      mgr?.role === 'MANAGER' &&
      paidOutCapPaisa > 0 &&
      Math.round(Number(amountPaisa) || 0) > paidOutCapPaisa
    ) {
      res.status(403).json({
        error: 'PAID_OUT_APPROVAL_LIMIT',
        message: `Manager can approve a paid-out up to Rs ${Math.round(paidOutCapPaisa / 100).toLocaleString('en-PK')} in the mobile app. This paid-out needs an Owner PIN.`,
      });
      return;
    }
    // Phase A trust fix: a rider float return must reduce that rider's
    // outstanding float; otherwise Close-Z stays blocked forever.
    let floatReturnRider: (typeof db.riders)[number] | undefined;
    let floatIssueRider: (typeof db.riders)[number] | undefined;
    if (type === 'PAY_OUT' && check.reasonCode === 'RIDER_FLOAT_ISSUE') {
      floatIssueRider = db.riders.find((r) => r.id === riderId);
      if (!floatIssueRider) {
        res.status(400).json({
          error: 'RIDER_REQUIRED',
          message: 'Select the rider receiving float cash.',
        });
        return;
      }
    }
    if (type === 'PAY_IN' && check.reasonCode === 'RIDER_FLOAT_RETURN') {
      floatReturnRider = db.riders.find((r) => r.id === riderId);
      if (!floatReturnRider) {
        res.status(400).json({
          error: 'RIDER_REQUIRED',
          message: 'Select the rider returning float, or use Settle Rider in Delivery.',
        });
        return;
      }
      const amt = Math.round(Number(amountPaisa) || 0);
      if (amt > floatReturnRider.openingFloatPaisa) {
        res.status(400).json({
          error: 'FLOAT_RETURN_EXCEEDS_FLOAT',
          message: `${floatReturnRider.name} has only Rs ${Math.round(floatReturnRider.openingFloatPaisa / 100)} float outstanding.`,
        });
        return;
      }
    }
    const bookmarkId = `CAM-01-${new Date().toTimeString().slice(0, 8)}`;
    const cleanAmt = type === 'NO_SALE' ? 0 : Math.round(Number(amountPaisa) || 0);
    let eventJournalId: string | undefined;
    if ((type === 'PAY_IN' || type === 'PAY_OUT' || type === 'SAFE_DROP') && cleanAmt > 0) {
      const cashLines = floatIssueRider
        ? [
            { accountCode: '1106', accountName: 'Rider Float Receivable', debitPaisa: cleanAmt, creditPaisa: 0 },
            { accountCode: '1001', accountName: 'Cash in Till Drawer', debitPaisa: 0, creditPaisa: cleanAmt },
          ]
        : floatReturnRider
          ? [
              { accountCode: '1001', accountName: 'Cash in Till Drawer', debitPaisa: cleanAmt, creditPaisa: 0 },
              { accountCode: '1106', accountName: 'Rider Float Receivable', debitPaisa: 0, creditPaisa: cleanAmt },
            ]
          : buildCashEventJournalLines(type === 'SAFE_DROP' ? 'PAY_OUT' : type, cleanAmt);
      if (cashLines.length > 0) {
        const cashJrn = addBalancedJournal(
          `SHIFT-${db.currentShift.shiftNumber}-${type}`,
          'Core Till Engine',
          `${type === 'PAY_IN' ? 'Cash-In' : type === 'SAFE_DROP' ? 'Safe Drop' : 'Cash-Out'} [${check.reasonCode}]: ${check.reasonLabel}`,
          cashLines
        );
        eventJournalId = cashJrn.id;
      }
    }
    if (floatIssueRider) {
      floatIssueRider.openingFloatPaisa += cleanAmt;
    }
    if (floatReturnRider) {
      floatReturnRider.openingFloatPaisa = Math.max(0, floatReturnRider.openingFloatPaisa - cleanAmt);
      if (floatReturnRider.openingFloatPaisa === 0 && floatReturnRider.codCollectedPaisa === 0 && floatReturnRider.assignedOrderIds.length === 0) {
        floatReturnRider.status = 'AVAILABLE';
      }
    }
    db.currentShift.cashEvents.push({
      id: `ce-${Date.now()}`,
      type,
      amountPaisa: cleanAmt,
      reason: floatIssueRider ? `${check.reasonLabel} — ${floatIssueRider.name}` : floatReturnRider ? `${check.reasonLabel} — ${floatReturnRider.name}` : check.reasonLabel,
      ...((idempotencyKey ? { idempotencyKey } : {}) as any),
      ...(((floatIssueRider || floatReturnRider) ? { riderId: (floatIssueRider || floatReturnRider)!.id } : {}) as any),
      reasonCode: check.reasonCode,
      authorizedBy: mgr ? mgr.name : getCurrentUser()?.name ?? 'System',
      cctvBookmarkId: type === 'PAY_OUT' || type === 'NO_SALE' ? bookmarkId : undefined,
      journalId: eventJournalId,
      createdBy: getCurrentUser()?.name ?? 'System',
      createdAt: new Date().toISOString(),
    });
    if (type === 'PAY_OUT') {
      const dual = buildDualActorAuditMeta({
        requester: getCurrentUser(),
        approver: mgr || getCurrentUser(),
        overrideType: 'CASH_DRAWER_PAYOUT',
      });
      addAudit(
        getCurrentUser()?.name ?? 'System',
        getCurrentUser()?.role ?? 'SYSTEM',
        'CASH_DRAWER_PAYOUT',
        `Pay-Out Rs ${Math.round(cleanAmt / 100)} [${check.reasonCode}]: ${check.reasonLabel} (Requested by ${dual.requestedByName}, Approved by ${dual.approvedByName})`,
        'WARNING',
        bookmarkId,
        dual
      );
    } else if (type === 'NO_SALE') {
      const dual = buildDualActorAuditMeta({
        requester: getCurrentUser(),
        approver: mgr || getCurrentUser(),
        overrideType: 'NO_SALE_DRAWER_OPEN',
      });
      addAudit(
        getCurrentUser()?.name ?? 'System',
        getCurrentUser()?.role ?? 'SYSTEM',
        'NO_SALE_DRAWER_OPEN',
        `No-Sale drawer kick [${check.reasonCode}]: ${check.reasonLabel} (Requested by ${dual.requestedByName}, Approved by ${dual.approvedByName})`,
        'WARNING',
        bookmarkId,
        dual
      );
      broadcastTenantEvent(getActiveTenantId(), 'drawer.opened_no_sale', {
        shiftId: db.currentShift.id,
        reasonCode: check.reasonCode,
        reason: check.reasonLabel,
        cctvBookmarkId: bookmarkId,
        actor: getCurrentUser()?.name ?? 'System',
        occurredAt: new Date().toISOString(),
      });
    } else {
      addAudit(
        getCurrentUser()?.name ?? 'System',
        getCurrentUser()?.role ?? 'SYSTEM',
        'CASH_DRAWER_PAYIN',
        `Pay-In Rs ${Math.round(cleanAmt / 100)} [${check.reasonCode}]: ${check.reasonLabel}`,
        'INFO'
      );
    }
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('SHIFT_CASH_EVENT'));
    res.json(getPublicContext());
  });

  app.post('/api/v1/shifts/no-sale', async (req, res) => {
    const { reasonCode = 'MAKE_CHANGE', reason, managerPin } = (req.body || {}) as {
      reasonCode?: string;
      reason?: string;
      managerPin?: string;
    };
    const mgr = verifyManagerOrOwnerPin(managerPin);
    const check = validateCashEventInput({
      type: 'NO_SALE',
      amountPaisa: 0,
      reasonCode,
      reason,
      actorRole: getCurrentUser()?.role,
      managerPinVerified: Boolean(mgr),
    });
    if (!check.ok) {
      res.status(check.status).json({ error: check.error, message: check.message });
      return;
    }
    const bookmarkId = `CAM-01-${new Date().toTimeString().slice(0, 8)}`;
    if (db.currentShift && db.currentShift.status === 'OPEN') {
      db.currentShift.cashEvents.push({
        id: `ce-ns-${Date.now()}`,
        type: 'NO_SALE',
        amountPaisa: 0,
        reason: check.reasonLabel,
        reasonCode: check.reasonCode,
        authorizedBy: mgr ? mgr.name : getCurrentUser()?.name ?? 'System',
        cctvBookmarkId: bookmarkId,
        createdBy: getCurrentUser()?.name ?? 'System',
        createdAt: new Date().toISOString(),
      });
    }
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'NO_SALE_DRAWER_OPEN',
      `Cash drawer kicked without sale [${check.reasonCode}]: ${check.reasonLabel}${mgr ? ` (Approved by ${mgr.name})` : ''}`,
      'WARNING',
      bookmarkId
    );
    broadcastTenantEvent(getActiveTenantId(), 'drawer.opened_no_sale', {
      shiftId: db.currentShift?.id || null,
      reasonCode: check.reasonCode,
      reason: check.reasonLabel,
      cctvBookmarkId: bookmarkId,
      actor: getCurrentUser()?.name ?? 'System',
      occurredAt: new Date().toISOString(),
    });
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('NO_SALE_DRAWER_OPEN'));
    res.json(getPublicContext());
  });

  app.post('/api/v1/shifts/hygiene-signoff', requireModule('M-01'), (req, res) => {
    const { chefPin } = req.body as { chefPin?: string };
    const chef = verifyChefOrManagerPin(chefPin);
    if (!chef) {
      res.status(401).json({ error: 'INVALID_CHEF_PIN', message: 'Valid Head Chef, Manager, or Owner staff PIN required.' });
      return;
    }
    if (db.currentShift) {
      db.currentShift.hygieneChecklistDone = true;
      db.currentShift.hygieneSignedBy = chef.name;
    }
    addAudit(chef.name, chef.role, 'KITCHEN_HYGIENE_SIGNOFF', 'Completed shift-end kitchen hygiene & shutdown checklist.');
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/shifts/x-report', (req, res) => {
    if (!db.currentShift || db.currentShift.status !== 'OPEN') {
      res.status(409).json({ error: 'NO_OPEN_SHIFT', message: 'No open shift for X-Report.' });
      return;
    }
    const { managerPin } = req.body as { managerPin?: string };
    const mgr = verifyManagerOrOwnerPin(managerPin);
    const activeActor = getCurrentUser();
    const hasPrivilegedSession =
      activeActor && (['OWNER', 'MANAGER', 'PLATFORM_ADMIN'].includes(activeActor.role) ||
        (isMobileRequest(req) && activeActor.role === 'GM'));
    if (!mgr && !hasPrivilegedSession) {
      res.status(401).json({ error: 'INVALID_MANAGER_PIN', message: 'Valid Manager or Owner session or staff PIN required to view mid-shift X-Report.' });
      return;
    }
    const approverName = mgr?.name ?? activeActor?.name ?? 'Owner';
    const approverRole = mgr?.role ?? activeActor?.role ?? 'OWNER';
    const summary = computeShiftCashSummary();
    // Owner-set X-report cap (mobile only): above this shift cash-sales
    // amount, that approver level is not enough. 0 = unlimited.
    const xLimits = currentDiscountApprovalLimits();
    if (mobileApprovalCapExceeded(req, approverRole, xLimits.xReportManagerPaisa, xLimits.xReportGmPaisa, summary.cashSalesPaisa)) {
      res.status(403).json({
        error: 'X_REPORT_LIMIT',
        message: `${approverRole === 'GM' ? 'GM' : 'Manager'} X-Report limit exceeded in the mobile app. This X-Report needs a higher approver PIN.`,
      });
      return;
    }
    db.currentShift.xReportCount = (db.currentShift.xReportCount || 0) + 1;
    const orderCount = db.orders.filter((o) => o.shiftId === db.currentShift!.id && o.status === 'PAID').length;
    addAudit(approverName, approverRole, 'X_REPORT_VIEWED', `Viewed mid-shift X-Report for Shift #${db.currentShift.shiftNumber}.`);
    saveDb();
    res.json({
      shiftNumber: db.currentShift.shiftNumber,
      cashierName: db.currentShift.cashierName,
      ...summary,
      orderCount,
    });
  });

  app.post('/api/v1/shifts/close-z', async (req, res) => {
    if (!db.currentShift || db.currentShift.status !== 'OPEN') {
      res.status(409).json({ error: 'NO_OPEN_SHIFT', message: 'No open shift to close.' });
      return;
    }

    // CORE-01 Extensible PreCloseCheck hook (M-06 in-house rider float/COD blocks; 3rd-party aggregators never block)
    const preCloseBlockers = runCloseZPreChecks({
      m06Active: isModuleActive('M-06'),
      riders: db.riders,
      orders: db.orders,
      shiftId: db.currentShift.id,
    });
    const openOverrideReason = String((req.body as any)?.openOrdersOverrideReason || '').trim();
    const openOverrideMgr = verifyManagerOrOwnerPin((req.body as any)?.managerPin);
    const openOverrideActor = getCurrentUser();
    const openOverrideOk = Boolean(openOverrideReason) && (Boolean(openOverrideMgr) || Boolean(openOverrideActor && ['OWNER', 'MANAGER', 'PLATFORM_ADMIN'].includes(openOverrideActor.role)));
    const effectiveBlockers = openOverrideOk
      ? preCloseBlockers.filter((b) => b.code !== 'OPEN_ORDERS_EXIST')
      : preCloseBlockers;
    if (effectiveBlockers.length > 0) {
      res.status(409).json({
        error: effectiveBlockers[0].code,
        message: effectiveBlockers[0].code === 'OPEN_ORDERS_EXIST'
          ? effectiveBlockers[0].message
          : `Cannot seal Close-Z: ${effectiveBlockers.map((b) => b.entityName).join(', ')} hold unsettled opening float or COD cash. Settle in-house riders in Delivery Dispatch first.`,
        blockers: effectiveBlockers,
      });
      return;
    }

    const { countedCashPaisa, varianceReason, denominations, managerPin, idempotencyKey, retainedFloatPaisa, handoverDestination, handoverRecipient, handoverEntityId, countOutSignOff } = req.body as { countOutSignOff?: boolean;
      countedCashPaisa?: number;
      varianceReason?: string;
      denominations?: Record<string, number>;
      managerPin?: string;
      idempotencyKey?: string;
      retainedFloatPaisa?: number;
      handoverDestination?: 'OWNER' | 'BANK' | 'SAFE' | 'COUNTER';
      handoverRecipient?: string;
      handoverEntityId?: string;
    };

    if (idempotencyKey) {
      const dupZ = db.zReports.find((z) => z.idempotencyKey === idempotencyKey);
      if (dupZ) {
        res.json({ zReport: dupZ, zPrintPayload: buildMobileZPrintPayload({ zReport: dupZ, branchName: db.branchName }), context: getPublicContext(), idempotentHit: true });
        return;
      }
    }

    let normalizedDenominations: Record<string, number> | undefined;
    let counted = Math.max(0, Math.round(countedCashPaisa || 0));
    if (denominations && typeof denominations === 'object' && Object.keys(denominations).length > 0) {
      const denomRes = computeDenominationTotalPaisa(denominations);
      if (!denomRes.ok) {
        res.status(400).json({ error: denomRes.error, message: denomRes.message });
        return;
      }
      counted = denomRes.totalPaisa;
      normalizedDenominations = denomRes.normalized;
    }

    const summary = computeShiftCashSummary();
    const variancePaisa = counted - summary.expectedCashPaisa;
    const handoverDest = handoverDestination && ['OWNER','BANK','SAFE','COUNTER'].includes(handoverDestination) ? handoverDestination : 'SAFE';
    // Counter retention means every counted rupee stays in the till as the
    // next opening float; nothing is handed over and no drop journal posts.
    const retainedFloat = handoverDest === 'COUNTER'
      ? counted
      : Math.min(counted, Math.max(0, Math.round(retainedFloatPaisa ?? summary.openingFloatPaisa)));
    const cashDropPaisa = counted - retainedFloat;
    // Logic-based handover: the destination entity must be selected from its
    // master record (HR owner/manager, registered bank account, registered
    // safe). Free-text names are not accepted, so the ledger always settles
    // into the actual entity account.
    let handoverEntity: { id: string; name: string } | null = null;
    if (cashDropPaisa > 0 && handoverDest !== 'COUNTER') {
      const entityId = String(handoverEntityId || '').trim();
      if (!entityId) {
        const label = handoverDest === 'OWNER' ? 'owner' : handoverDest === 'BANK' ? 'bank account' : 'safe';
        res.status(400).json({ error: 'HANDOVER_ENTITY_REQUIRED', message: `Select the ${label} receiving the cash handover.` });
        return;
      }
      if (handoverDest === 'OWNER') {
        const person = (db.staff || []).find((s) => s.id === entityId && s.hrStatus !== 'LEFT' && s.hrStatus !== 'TERMINATED' && (s.role === 'OWNER' || s.role === 'MANAGER' || /owner/i.test(String(s.designation || ''))));
        if (!person) { res.status(400).json({ error: 'HANDOVER_OWNER_INVALID', message: 'Selected owner was not found in Human Resources. Add the owner in Human Resources first.' }); return; }
        handoverEntity = { id: person.id, name: person.name };
      } else {
        const catalog = getTenantProductionCatalog(getActiveTenantId());
        if (handoverDest === 'BANK') {
          const bank = catalog.bankAccounts.find((b) => b.id === entityId && b.active);
          if (!bank) { res.status(400).json({ error: 'HANDOVER_BANK_INVALID', message: 'Selected bank account is not registered. Add it under Finance, Bank Accounts first.' }); return; }
          handoverEntity = { id: bank.id, name: `${bank.bankName} ****${bank.accountLast4}` };
        } else {
          const safe = (catalog.safes || []).find((s) => s.id === entityId && s.active);
          if (!safe) { res.status(400).json({ error: 'HANDOVER_SAFE_INVALID', message: 'Selected safe is not registered. Add the safe first.' }); return; }
          handoverEntity = { id: safe.id, name: safe.name };
        }
      }
    }
    const dropAccount = handoverEntity && handoverDest !== 'COUNTER'
      ? ensureHandoverLedgerAccount(getActiveTenantId(), handoverDest, handoverEntity.name)
      : { code: '1002', name: 'Cash in Safe' };

    if (variancePaisa !== 0 && !varianceReason?.trim()) {
      res.status(400).json({
        error: 'VARIANCE_REASON_REQUIRED',
        message: 'Variance detected. Select a mandatory variance reason before sealing.',
      });
      return;
    }

    const closeMgr = verifyManagerOrOwnerPin(managerPin);
    const closeAuth = validateCloseZAuthorization({
      actorRole: getCurrentUser()?.role,
      variancePaisa,
      managerPinVerified: Boolean(closeMgr),
      // Owner-set threshold (default Rs 500, the long-standing static value).
      varianceThresholdPaisa: currentDiscountApprovalLimits().shiftVarianceThresholdPaisa,
    });
    if (!closeAuth.ok) {
      res.status(closeAuth.status).json({ error: closeAuth.error, message: closeAuth.message });
      return;
    }

    // Post balanced Close-Z double-entry journal (R-28 supports empty shift too)
    const jrnLines: JournalEntry['lines'] = [];
    if (cashDropPaisa > 0) {
      jrnLines.push({ accountCode: dropAccount.code, accountName: dropAccount.name, debitPaisa: cashDropPaisa, creditPaisa: 0 });
      jrnLines.push({ accountCode: '1001', accountName: 'Cash in Till Drawer', debitPaisa: 0, creditPaisa: cashDropPaisa });
    }
    if (variancePaisa < 0) {
      jrnLines.push({ accountCode: '6601', accountName: 'Cash Shortage Expense', debitPaisa: Math.abs(variancePaisa), creditPaisa: 0 });
      jrnLines.push({ accountCode: '1001', accountName: 'Cash in Till Drawer', debitPaisa: 0, creditPaisa: Math.abs(variancePaisa) });
    } else if (variancePaisa > 0) {
      jrnLines.push({ accountCode: '1001', accountName: 'Cash in Till Drawer', debitPaisa: variancePaisa, creditPaisa: 0 });
      jrnLines.push({ accountCode: '4090', accountName: 'Other Income', debitPaisa: 0, creditPaisa: variancePaisa });
    }
    if (jrnLines.length === 0) {
      jrnLines.push({ accountCode: '1001', accountName: 'Cash in Till Drawer', debitPaisa: 0, creditPaisa: 0 });
    }

    const jrn = addBalancedJournal(
      `CLOSE-Z-#${db.currentShift.shiftNumber}`,
      'Core Close-Z Engine',
      `Day Close (Z) for Shift #${db.currentShift.shiftNumber} (${db.currentShift.cashierName})${cashDropPaisa > 0 && handoverEntity ? ` — Cash handover to ${handoverDest === 'OWNER' ? 'owner' : handoverDest === 'BANK' ? 'bank account' : 'safe'}: ${handoverEntity.name}` : ' — Cash retained in counter till'}`,
      jrnLines
    );

    const zSnap = {
      id: `z-${db.currentShift.shiftNumber}`,
      shiftNumber: db.currentShift.shiftNumber,
      tillName: db.currentShift.tillName,
      cashierName: db.currentShift.cashierName,
      openedAt: db.currentShift.openedAt,
      closedAt: new Date().toISOString(),
      grossSalesPaisa: summary.grossSalesPaisa,
      discountsPaisa: summary.discountsPaisa,
      taxPaisa: summary.taxPaisa,
      netSalesPaisa: summary.netSalesPaisa,
      cashSalesPaisa: summary.cashSalesPaisa,
      digitalSalesPaisa: summary.digitalSalesPaisa,
      udhaarSalesPaisa: summary.udhaarSalesPaisa,
      cogsPaisa: summary.cogsPaisa,
      openingFloatPaisa: summary.openingFloatPaisa,
      payInPaisa: summary.payInPaisa,
      payOutPaisa: summary.payOutPaisa,
      expectedCashPaisa: summary.expectedCashPaisa,
      countedCashPaisa: counted,
      variancePaisa,
      varianceReason: varianceReason?.trim(),
      denominations: normalizedDenominations,
      orderCount: summary.orderCount,
      cashDropPaisa,
      retainedFloatPaisa: retainedFloat,
      nextOpeningFloatPaisa: retainedFloat,
      cashEvents: [...db.currentShift.cashEvents],
      cashHandover: { destination: handoverDest, recipientName: handoverEntity?.name || (handoverDest === 'COUNTER' ? 'Counter Till' : handoverRecipient?.trim() || ''), entityId: handoverEntity?.id, entityName: handoverEntity?.name, accountCode: cashDropPaisa > 0 ? dropAccount.code : undefined, accountName: cashDropPaisa > 0 ? dropAccount.name : undefined, amountPaisa: cashDropPaisa, retainedPaisa: retainedFloat },
      approvedBy: closeMgr ? closeMgr.name : getCurrentUser()?.name ?? db.currentShift.cashierName,
      drawerName: db.currentShift.drawerName || db.currentShift.tillName,
      countInSignedBy: db.currentShift.countInSignedBy,
      countOutSignedBy: countOutSignOff ? (getCurrentUser()?.name ?? db.currentShift.cashierName) : undefined,
      noSaleCount: db.currentShift.cashEvents.filter((e) => e.type === 'NO_SALE').length,
      safeDropMidShiftPaisa: db.currentShift.cashEvents.filter((e) => e.type === 'SAFE_DROP' || e.reasonCode === 'SAFE_DROP').reduce((s, e) => s + e.amountPaisa, 0),
      openOrdersOverride: openOverrideOk && preCloseBlockers.some((b) => b.code === 'OPEN_ORDERS_EXIST') ? openOverrideReason : undefined,
      idempotencyKey,
      journalId: jrn.id,
      serviceChargePaisa: summary.serviceChargePaisa,
      refundsTotalPaisa: summary.refundsTotalPaisa,
      cashRefundsPaisa: summary.cashRefundsPaisa,
      grossSalesBeforeRefundPaisa: summary.grossSalesBeforeRefundPaisa,
      netSalesAfterRefundPaisa: summary.netSalesAfterRefundPaisa,
      businessDate: db.currentShift.businessDate || resolveBusinessDate(db.currentShift.openedAt, getTenantShiftExtState(getActiveTenantId()).businessDayConfig.timezone, getTenantShiftExtState(getActiveTenantId()).businessDayConfig.cutoffTime),
      reprintCount: 0,
      tendersBreakdown: {
        cashAppliedPaisa: summary.tenders.cashAppliedPaisa,
        cardPaisa: summary.tenders.cardPaisa,
        raastPaisa: summary.tenders.raastPaisa,
        foodpandaPaisa: summary.tenders.foodpandaPaisa,
        jazzcashPaisa: summary.tenders.jazzcashPaisa,
        easypaisaPaisa: summary.tenders.easypaisaPaisa,
        udhaarPaisa: summary.tenders.udhaarPaisa,
        otherDigitalPaisa: summary.tenders.otherDigitalPaisa,
      },
      tenderReconciliations: [...(getTenantShiftExtState(getActiveTenantId()).reconciliationsByShiftId[db.currentShift.id] || [])],
    };
    releaseDrawerLease(getTenantShiftExtState(getActiveTenantId()), { shiftId: db.currentShift.id, leaseId: db.currentShift.leaseId });

    db.zReports.unshift(zSnap);
    // Queue native Zero-Quota Visual Close-Z Sales Chart to Sendqon WhatsApp Outbox
    const itemMap = new Map<string, { name: string; qty: number; salesPaisa: number }>();
    for (const o of db.orders.filter((ord) => ord.status === 'PAID')) {
      for (const line of o.items) {
        const prev = itemMap.get(line.itemId) || { name: line.name, qty: 0, salesPaisa: 0 };
        prev.qty += line.qty;
        prev.salesPaisa += line.unitPricePaisa * line.qty;
        itemMap.set(line.itemId, prev);
      }
    }
    const topItems = Array.from(itemMap.values())
      .sort((a, b) => b.salesPaisa - a.salesPaisa)
      .slice(0, 4);
    if (db.enterpriseProfile?.phone?.trim()) pushSendqonMessage({
      recipientPhone: db.enterpriseProfile.phone.trim(),
      recipientName: 'Owner Nightly Pulse',
      category: 'RECEIPT',
      messageBody: `Close-Z Shift #${zSnap.shiftNumber} (${db.branchName}): Net Sales ${Math.round(zSnap.netSalesPaisa / 100)} ${db.currency} | Cash ${Math.round(zSnap.cashSalesPaisa / 100)} vs Digital ${Math.round(zSnap.digitalSalesPaisa / 100)} | Variance ${Math.round(variancePaisa / 100)}.`,
      status: 'QUEUED_LOCAL',
      visualChart: {
        title: `Shift #${zSnap.shiftNumber} Close-Z Visual Summary`,
        subtitle: `${db.branchName} · Cashier ${zSnap.cashierName}`,
        cashPaisa: zSnap.cashSalesPaisa,
        digitalPaisa: zSnap.digitalSalesPaisa,
        ordersCount: db.orders.filter((o) => o.status === 'PAID').length,
        topItems,
      },
    });

    addAudit(
      db.currentShift.cashierName,
      getCurrentUser()?.role ?? 'SYSTEM',
      'BLIND_CLOSE_Z_SEALED',
      `Shift #${db.currentShift.shiftNumber} sealed. Variance: Rs ${(variancePaisa / 100).toLocaleString()}`,
      variancePaisa !== 0 ? 'WARNING' : 'INFO'
    );
    db.currentShift = null;
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('BLIND_CLOSE_Z_SEALED'));
    res.json({ zReport: zSnap, zPrintPayload: buildMobileZPrintPayload({ zReport: zSnap, branchName: db.branchName }), context: getPublicContext() });
  });

  // Phase 01 — Complete Shift Reconciliation, X-Read, Business-Day Summary & Offline Sync APIs
  app.get('/api/v1/shifts/current', (req, res) => {
    const extState = getTenantShiftExtState(getActiveTenantId());
    const actor = getCurrentUser();
    const summary = db.currentShift ? computeShiftCashSummary() : null;
    const payload = buildBlindSafeCurrentShiftPayload({
      shift: db.currentShift,
      actorRole: actor?.role ?? 'CASHIER',
      actorName: actor?.name ?? 'Cashier',
      extState,
      summary,
    });
    res.json({ ok: true, branchId: (req as any).sessionUser?.branchId || db.branchName || 'main', ...payload });
  });

  app.get('/api/v1/shifts/:id/close-blockers', (req, res) => {
    if (!db.currentShift || db.currentShift.id !== req.params.id) {
      res.status(404).json({ error: 'SHIFT_NOT_FOUND', message: 'Active shift not found.' });
      return;
    }
    const blockers = runCloseZPreChecks({
      m06Active: isModuleActive('M-06'),
      riders: db.riders,
      orders: db.orders,
      shiftId: db.currentShift.id,
    });
    res.json({ ok: true, shiftId: db.currentShift.id, canSeal: blockers.length === 0, blockers });
  });

  app.get('/api/v1/shifts/:id/x-read', (req, res) => {
    if (!db.currentShift || db.currentShift.id !== req.params.id || db.currentShift.status !== 'OPEN') {
      res.status(409).json({ error: 'NO_OPEN_SHIFT', message: 'Open shift not found for X-Read.' });
      return;
    }
    const managerPin = String(req.headers['x-manager-pin'] || req.query.managerPin || '').trim() || undefined;
    const mgr = verifyManagerOrOwnerPin(managerPin);
    const activeActor = getCurrentUser();
    const hasPrivilegedSession = Boolean(activeActor && ['OWNER', 'MANAGER', 'ACCOUNTANT', 'PLATFORM_ADMIN'].includes(activeActor.role));
    if (!mgr && !hasPrivilegedSession) {
      res.status(401).json({ error: 'INVALID_MANAGER_PIN', message: 'Manager or Owner authorization required for mid-shift X-Read.' });
      return;
    }
    const extState = getTenantShiftExtState(getActiveTenantId());
    const approverName = mgr?.name ?? activeActor?.name ?? 'Owner';
    const approverRole = mgr?.role ?? activeActor?.role ?? 'OWNER';
    const snap = createXReadSnapshot(extState, {
      shift: db.currentShift,
      branchId: (req as any).sessionUser?.branchId || db.branchName || 'main',
      orders: db.orders,
      generatedBy: approverName,
      generatedRole: approverRole,
    });
    db.currentShift.xReportCount = snap.readNumber;
    addAudit(approverName, approverRole, 'X_READ_GENERATED', `Generated non-sealing X-Read #${snap.readNumber} for Shift #${db.currentShift.shiftNumber}.`);
    saveDb();
    res.json({ ok: true, xRead: snap, historyCount: snap.readNumber });
  });

  app.post('/api/v1/shifts/drawer-lease', (req, res) => {
    const extState = getTenantShiftExtState(getActiveTenantId());
    const actor = getCurrentUser();
    const { drawerName = 'Counter Drawer', terminalId = 'Counter-01' } = (req.body || {}) as { drawerName?: string; terminalId?: string };
    const result = acquireDrawerLease(extState, {
      tenantId: getActiveTenantId(),
      branchId: (req as any).sessionUser?.branchId || db.branchName || 'main',
      drawerName,
      cashierId: actor?.id ?? 'system',
      cashierName: actor?.name ?? 'System',
      terminalId,
      shiftId: db.currentShift?.id,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    res.status(201).json({ ok: true, lease: result.lease });
  });

  app.post('/api/v1/shifts/:id/movements', async (req, res) => {
    if (!db.currentShift || db.currentShift.id !== req.params.id || db.currentShift.status !== 'OPEN') {
      res.status(409).json({ error: 'NO_OPEN_SHIFT', message: 'Matching open shift not found.' });
      return;
    }
    const extState = getTenantShiftExtState(getActiveTenantId());
    const { type, amountPaisa = 0, reasonCode, reason, managerPin, idempotencyKey } = (req.body || {}) as {
      type: 'PAY_IN' | 'PAY_OUT' | 'NO_SALE' | 'SAFE_DROP';
      amountPaisa?: number;
      reasonCode?: string;
      reason?: string;
      managerPin?: string;
      idempotencyKey?: string;
    };
    if (idempotencyKey && extState.processedMovementIdempotencyKeys[idempotencyKey]) {
      const existingId = extState.processedMovementIdempotencyKeys[idempotencyKey];
      const existingEv = db.currentShift.cashEvents.find((e) => e.id === existingId);
      res.json({ ok: true, idempotentHit: true, movement: existingEv || null, shiftId: db.currentShift.id });
      return;
    }
    const mgr = verifyManagerOrOwnerPin(managerPin);
    const check = validateCashEventInput({
      type,
      amountPaisa: Math.round(Number(amountPaisa) || 0),
      reasonCode,
      reason,
      actorRole: getCurrentUser()?.role,
      managerPinVerified: Boolean(mgr),
    });
    if (!check.ok) {
      res.status(check.status).json({ error: check.error, message: check.message });
      return;
    }
    const cleanAmt = type === 'NO_SALE' ? 0 : Math.round(Number(amountPaisa) || 0);
    let journalId: string | undefined;
    if ((type === 'PAY_IN' || type === 'PAY_OUT' || type === 'SAFE_DROP') && cleanAmt > 0) {
      const cashLines = buildCashEventJournalLines(type === 'SAFE_DROP' ? 'PAY_OUT' : type, cleanAmt);
      if (cashLines.length > 0) {
        const jrn = addBalancedJournal(
          `SHIFT-${db.currentShift.shiftNumber}-${type}`,
          'Core Till Engine',
          `${type} [${check.reasonCode}]: ${check.reasonLabel}`,
          cashLines
        );
        journalId = jrn.id;
      }
    }
    const ev = {
      id: `ce-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      type,
      amountPaisa: cleanAmt,
      reason: check.reasonLabel,
      reasonCode: check.reasonCode,
      authorizedBy: mgr ? mgr.name : getCurrentUser()?.name ?? 'System',
      journalId,
      createdBy: getCurrentUser()?.name ?? 'System',
      createdAt: new Date().toISOString(),
    };
    db.currentShift.cashEvents.push(ev);
    db.currentShift.version = (db.currentShift.version || 1) + 1;
    if (idempotencyKey) extState.processedMovementIdempotencyKeys[idempotencyKey] = ev.id;
    addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', `SHIFT_MOVEMENT_${type}`, `${type} Rs ${Math.round(cleanAmt / 100)} [${check.reasonCode}]: ${check.reasonLabel}`);
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('SHIFT_MOVEMENT'));
    res.status(201).json({ ok: true, movement: ev, version: db.currentShift.version });
  });

  app.post('/api/v1/shifts/:id/no-sale', async (req, res) => {
    if (!db.currentShift || db.currentShift.id !== req.params.id || db.currentShift.status !== 'OPEN') {
      res.status(409).json({ error: 'NO_OPEN_SHIFT', message: 'Matching open shift not found.' });
      return;
    }
    const { reasonCode = 'MAKE_CHANGE', reason, managerPin } = (req.body || {}) as { reasonCode?: string; reason?: string; managerPin?: string };
    const mgr = verifyManagerOrOwnerPin(managerPin);
    const check = validateCashEventInput({
      type: 'NO_SALE',
      amountPaisa: 0,
      reasonCode,
      reason,
      actorRole: getCurrentUser()?.role,
      managerPinVerified: Boolean(mgr),
    });
    if (!check.ok) {
      res.status(check.status).json({ error: check.error, message: check.message });
      return;
    }
    const ev = {
      id: `ce-ns-${Date.now()}`,
      type: 'NO_SALE' as const,
      amountPaisa: 0,
      reason: check.reasonLabel,
      reasonCode: check.reasonCode,
      authorizedBy: mgr ? mgr.name : getCurrentUser()?.name ?? 'System',
      createdBy: getCurrentUser()?.name ?? 'System',
      createdAt: new Date().toISOString(),
    };
    db.currentShift.cashEvents.push(ev);
    addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'NO_SALE_DRAWER_OPEN', `No-Sale drawer kick [${check.reasonCode}]: ${check.reasonLabel}`, 'WARNING');
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('NO_SALE_DRAWER_OPEN'));
    res.status(201).json({ ok: true, event: ev, noSaleCount: db.currentShift.cashEvents.filter((e) => e.type === 'NO_SALE').length });
  });

  app.post('/api/v1/shifts/:id/declare-count', async (req, res) => {
    if (!db.currentShift || db.currentShift.id !== req.params.id || db.currentShift.status !== 'OPEN') {
      res.status(409).json({ error: 'NO_OPEN_SHIFT', message: 'Matching open shift not found.' });
      return;
    }
    const { denominations, countedCashPaisa, managerPin } = (req.body || {}) as {
      denominations?: Record<string, number>;
      countedCashPaisa?: number;
      managerPin?: string;
    };
    let normalizedDenoms: Record<string, number> = {};
    let counted = Math.max(0, Math.round(countedCashPaisa || 0));
    if (denominations && typeof denominations === 'object' && Object.keys(denominations).length > 0) {
      const denomRes = computeDenominationTotalPaisa(denominations);
      if (!denomRes.ok) {
        res.status(400).json({ error: denomRes.error, message: denomRes.message });
        return;
      }
      counted = denomRes.totalPaisa;
      normalizedDenoms = denomRes.normalized;
    }
    const actor = getCurrentUser();
    const mgr = verifyManagerOrOwnerPin(managerPin);
    const extState = getTenantShiftExtState(getActiveTenantId());
    const declRes = recordBlindCountDeclaration(extState, {
      shiftId: db.currentShift.id,
      denominations: normalizedDenoms,
      countedCashPaisa: counted,
      declaredBy: actor?.name ?? 'Cashier',
      declaredByRole: actor?.role ?? 'CASHIER',
      supervisorApprovedBy: mgr?.name ?? (actor && ['OWNER', 'MANAGER', 'PLATFORM_ADMIN'].includes(actor.role) && actor.name !== db.currentShift.cashierName ? actor.name : undefined),
    });
    if (!declRes.ok) {
      res.status(declRes.status).json({ error: declRes.error, message: declRes.message });
      return;
    }
    const summary = computeShiftCashSummary();
    const variancePaisa = counted - summary.expectedCashPaisa;
    addAudit(actor?.name ?? 'Cashier', actor?.role ?? 'CASHIER', 'BLIND_COUNT_DECLARED', `Declared blind count v${declRes.declaration.recountVersion} for Shift #${db.currentShift.shiftNumber}: Rs ${(counted / 100).toLocaleString()}.`);
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('BLIND_COUNT_DECLARED'));
    res.status(201).json({
      ok: true,
      declaration: declRes.declaration,
      expectedCashPaisa: summary.expectedCashPaisa,
      variancePaisa,
    });
  });

  app.post('/api/v1/shifts/:id/reconcile', async (req, res) => {
    if (!db.currentShift || db.currentShift.id !== req.params.id || db.currentShift.status !== 'OPEN') {
      res.status(409).json({ error: 'NO_OPEN_SHIFT', message: 'Matching open shift not found.' });
      return;
    }
    const { method, declaredPaisa, commissionPaisa, netSettlementPaisa, settlementRef, postSettlementJournal } = (req.body || {}) as {
      method: 'CARD' | 'RAAST' | 'FOODPANDA' | 'JAZZCASH' | 'EASYPAISA';
      declaredPaisa: number;
      commissionPaisa?: number;
      netSettlementPaisa?: number;
      settlementRef?: string;
      postSettlementJournal?: boolean;
    };
    if (!['CARD', 'RAAST', 'FOODPANDA', 'JAZZCASH', 'EASYPAISA'].includes(method)) {
      res.status(400).json({ error: 'INVALID_TENDER_METHOD', message: 'Supported reconciliation methods: CARD, RAAST, FOODPANDA, JAZZCASH, EASYPAISA.' });
      return;
    }
    const summary = computeShiftCashSummary();
    const expectedMap: Record<typeof method, number> = {
      CARD: summary.tenders.cardPaisa,
      RAAST: summary.tenders.raastPaisa,
      FOODPANDA: summary.tenders.foodpandaPaisa,
      JAZZCASH: summary.tenders.jazzcashPaisa,
      EASYPAISA: summary.tenders.easypaisaPaisa,
    };
    const expectedPaisa = expectedMap[method];
    let journalId: string | undefined;
    if (method === 'FOODPANDA' && postSettlementJournal && expectedPaisa > 0) {
      const comm = Math.max(0, Math.round(commissionPaisa ?? 0));
      const net = Math.max(0, Math.round(netSettlementPaisa ?? (expectedPaisa - comm)));
      const jLines = buildFoodpandaSettlementJournalLines({ grossPaisa: expectedPaisa, commissionPaisa: comm, netSettlementPaisa: net });
      if (!jLines.ok) {
        res.status(400).json({ error: jLines.error, message: jLines.message });
        return;
      }
      const jrn = addBalancedJournal(
        `FP-SETTLE-SHIFT-${db.currentShift.shiftNumber}`,
        'Shift Tender Reconciliation',
        `Foodpanda settlement clearing for Shift #${db.currentShift.shiftNumber}${settlementRef ? ` (${settlementRef})` : ''}`,
        jLines.lines
      );
      journalId = jrn.id;
    }
    const extState = getTenantShiftExtState(getActiveTenantId());
    const item = reconcileShiftTender(extState, {
      shiftId: db.currentShift.id,
      method,
      expectedPaisa,
      declaredPaisa,
      commissionPaisa,
      netSettlementPaisa,
      settlementRef,
      journalId,
      reconciledBy: getCurrentUser()?.name ?? 'System',
    });
    addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'TENDER_RECONCILED', `Reconciled ${method} for Shift #${db.currentShift.shiftNumber}: expected Rs ${(expectedPaisa / 100).toLocaleString()}, declared Rs ${(item.declaredPaisa / 100).toLocaleString()}, variance Rs ${(item.variancePaisa / 100).toLocaleString()}.`);
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('TENDER_RECONCILED'));
    res.status(201).json({ ok: true, reconciliation: item, allReconciliations: extState.reconciliationsByShiftId[db.currentShift.id] || [] });
  });

  app.post('/api/v1/shifts/:id/approve', (req, res) => {
    const extState = getTenantShiftExtState(getActiveTenantId());
    const actor = getCurrentUser();
    const { managerPin, requesterId, approvalType = 'SHIFT_CLOSE' } = (req.body || {}) as {
      managerPin?: string;
      requesterId?: string;
      approvalType?: string;
    };
    const mgr = verifyManagerOrOwnerPin(managerPin);
    const approverId = mgr?.id ?? actor?.id ?? '';
    const approverRole = mgr?.role ?? actor?.role ?? 'CASHIER';
    const approverName = mgr?.name ?? actor?.name ?? 'Unknown';
    const check = verifyMakerCheckerApproval({
      makerCheckerEnabled: extState.businessDayConfig.makerCheckerEnabled,
      requesterId: requesterId || actor?.id || '',
      approverId,
      approverRole,
    });
    if (!check.ok) {
      res.status(check.status).json({ error: check.error, message: check.message });
      return;
    }
    addAudit(approverName, approverRole, 'SHIFT_APPROVAL_GRANTED', `Approved ${approvalType} for shift ${req.params.id}.`);
    res.json({ ok: true, shiftId: req.params.id, approvalType, approvedBy: approverName, approvedRole: approverRole, approvedAt: new Date().toISOString() });
  });

  // Z_REPORT server template payload (APK): sealed Z ke tayyar ESC/POS
  // bytes + preview, wahi web builder. Body: {zReportId?|shiftId?|
  // shiftNumber?} — khali body par sab se latest sealed Z.
  app.post('/api/v1/shifts/z-print-payload', (req, res) => {
    const body = (req.body || {}) as { zReportId?: string; shiftId?: string; shiftNumber?: number };
    const wanted = String(body.zReportId || body.shiftId || '').trim();
    const target = wanted
      ? db.zReports.find(
          (z) =>
            z.id === wanted ||
            `shift-${z.shiftNumber}` === wanted ||
            `z-${z.shiftNumber}` === wanted ||
            String(z.shiftNumber) === wanted
        )
      : typeof body.shiftNumber === 'number'
        ? db.zReports.find((z) => z.shiftNumber === body.shiftNumber)
        : db.zReports[0];
    if (!target) {
      res.status(404).json({ error: 'Z_REPORT_NOT_FOUND', message: 'Sealed Z-Report not found.' });
      return;
    }
    try {
      const payload = buildMobileZPrintPayload({ zReport: target, branchName: db.branchName });
      res.json({ ok: true, zReport: target, ...payload });
    } catch (err) {
      res.status(500).json({
        error: 'PRINT_PAYLOAD_FAILED',
        message: err instanceof Error ? err.message : 'Server Z template render failed.',
      });
    }
  });

  app.post('/api/v1/shifts/:id/z-reprint', async (req, res) => {
    const target = db.zReports.find((z) => z.id === req.params.id || `shift-${z.shiftNumber}` === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Z_REPORT_NOT_FOUND', message: 'Sealed Z-Report not found.' });
      return;
    }
    const actor = getCurrentUser();
    const reason = String((req.body as any)?.reason || 'Audited Z-Report Copy Reprint').trim();
    const extState = getTenantShiftExtState(getActiveTenantId());
    const entry = recordZReportReprint(extState, {
      shiftId: `shift-${target.shiftNumber}`,
      reprintedBy: actor?.name ?? 'System',
      reprintedRole: actor?.role ?? 'CASHIER',
      reason,
    });
    target.reprintCount = entry.copyNumber;
    addAudit(actor?.name ?? 'System', actor?.role ?? 'SYSTEM', 'Z_REPORT_REPRINTED', `Audited Z-Report reprint copy #${entry.copyNumber} for Shift #${target.shiftNumber} (USB/COM only, no new seal). Reason: ${entry.reason}`);
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('Z_REPORT_REPRINTED'));
    res.json({ ok: true, copyNumber: entry.copyNumber, auditEntry: entry, zReport: target, zPrintPayload: buildMobileZPrintPayload({ zReport: target, branchName: db.branchName }), printerRoute: 'USB_COM_ONLY', newSealCreated: false });
  });

  app.get('/api/v1/business-days/:id/summary', (req, res) => {
    const extState = getTenantShiftExtState(getActiveTenantId());
    const branchId = (req as any).sessionUser?.branchId || db.branchName || 'main';
    const businessDate = req.params.id === 'current'
      ? resolveBusinessDate(new Date().toISOString(), extState.businessDayConfig.timezone, extState.businessDayConfig.cutoffTime)
      : req.params.id;
    const summary = buildBusinessDaySummary({
      businessDate,
      branchId,
      zReports: db.zReports,
      openShifts: db.currentShift ? [db.currentShift] : [],
      extState,
    });
    res.json({ ok: true, summary });
  });

  app.post('/api/v1/business-days/auto-close-check', (req, res) => {
    const extState = getTenantShiftExtState(getActiveTenantId());
    const branchId = (req as any).sessionUser?.branchId || db.branchName || 'main';
    const nowIso = String((req.body as any)?.nowIso || new Date().toISOString());
    const blockers = db.currentShift
      ? runCloseZPreChecks({ m06Active: isModuleActive('M-06'), riders: db.riders, orders: db.orders, shiftId: db.currentShift.id })
      : [];
    const result = evaluateBusinessDayAutoClose(extState, {
      branchId,
      currentShift: db.currentShift,
      nowIso,
      blockers,
      hasSupervisorApproval: Boolean((req.body as any)?.hasSupervisorApproval),
    });
    if (result.task) {
      addAudit('System', 'SYSTEM', 'AUTO_CLOSE_REVIEW_CREATED', `Business-day cut-off review task created for Shift #${result.task.shiftNumber}: ${result.task.reasons.join('; ')}`, 'WARNING');
    }
    res.json({ ok: true, ...result });
  });

  app.post('/api/v1/shift-events/sync', async (req, res) => {
    const extState = getTenantShiftExtState(getActiveTenantId());
    const authorizedBranchId = (req as any).sessionUser?.branchId || db.branchName || 'main';
    const events = Array.isArray((req.body as any)?.events) ? (req.body as any).events : [];
    const result = processOfflineShiftSyncBatch(extState, {
      authorizedBranchId,
      events,
    });
    if (result.conflicts.length > 0) {
      addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'OFFLINE_SHIFT_SYNC_CONFLICT', `${result.conflicts.length} offline shift sync conflict(s) flagged for manual review.`, 'WARNING');
    }
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('OFFLINE_SHIFT_SYNC'));
    res.json({ ok: true, ...result });
  });

  // 4. Catalog, Cached Open Food Facts Barcode Lookup & Multi-Surface 86 Control (CORE-04)
  app.get('/api/v1/catalog/barcode-lookup/:ean', async (req, res) => {
    const ean = String(req.params.ean || '').replace(/[^0-9]/g, '').slice(0, 18);
    if (ean.length < 4) {
      res.status(400).json({ error: 'INVALID_EAN', message: 'Enter a valid numeric barcode (4–18 digits).' });
      return;
    }
    const found = await lookupCatalogBarcodeCached(ean);
    if (!found) {
      res.status(404).json({
        error: 'BARCODE_NOT_FOUND',
        message: `No Open Food Facts product found for barcode ${ean}. Continue with manual entry.`,
      });
      return;
    }
    res.json(found);
  });

  app.post('/api/v1/catalog/toggle-86', (req, res) => {
    const { itemId } = req.body as { itemId: string };
    const item = db.catalog.find((c) => c.id === itemId);
    if (!item) {
      res.status(404).json({ error: 'ITEM_NOT_FOUND' });
      return;
    }
    item.soldOut86 = !item.soldOut86;

    // Async multi-surface fan-out to M-10 (Aggregator Hub), M-11 (Webstore), M-13 (Menu Board TV)
    const activeSurfaces: string[] = ['TILL', 'QR_MENU', 'KDS'];
    if (isModuleActive('M-10')) {
      activeSurfaces.push('M-10_AGGREGATORS');
      const touchedPlatforms = new Set<'FOODPANDA' | 'YANGO_FOOD' | 'KRAVE_MART'>();
      if (Array.isArray(db.aggregatorItemMappings)) {
        for (const mapping of db.aggregatorItemMappings) {
          if (mapping.internalItemId === item.id) {
            mapping.isAvailable = !item.soldOut86;
            mapping.updatedAt = new Date().toISOString();
            touchedPlatforms.add(mapping.platform);
          }
        }
      }
      const activeTidFor86 = getActiveTenantId();
      for (const plat of touchedPlatforms) {
        enqueueIntegrationOutboxJob({
          tenantId: activeTidFor86,
          providerId: plat,
          jobType: 'AGGREGATOR_86_SYNC',
          referenceId: `${plat}:86:${item.id}:${Date.now()}`,
          payload: {
            itemId: item.id,
            itemName: item.name,
            available: !item.soldOut86,
          },
        });
        recordAggregatorCatalogSync(activeTidFor86, {
          platform: plat,
          syncKind: 'AVAILABILITY_86',
          itemsCount: 1,
          status: 'QUEUED_OUTBOX',
          detail: `${item.name} -> ${item.soldOut86 ? '86 SOLD OUT' : 'AVAILABLE'}`,
        });
      }
    }
    if (isModuleActive('M-11')) activeSurfaces.push('M-11_WEBSTORE');
    if (isModuleActive('M-13')) activeSurfaces.push('M-13_MENU_TV');

    const activeTid = getActiveTenantId();
    queueMicrotask(() => {
      broadcastTenantEvent(activeTid, 'catalog:86_changed', {
        itemId: item.id,
        itemName: item.name,
        soldOut86: item.soldOut86,
        surfaces: activeSurfaces,
        emittedAt: new Date().toISOString(),
      });
    });

    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      item.soldOut86 ? 'ITEM_86_SOLD_OUT' : 'ITEM_86_RESTOCKED',
      `${item.name} marked ${item.soldOut86 ? 'SOLD OUT (86)' : 'AVAILABLE'} across ${activeSurfaces.join(', ')}.`
    );
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/catalog/happy-hour', requireModule('M-05'), (req, res) => {
    const { active } = req.body as { active: boolean };
    db.happyHourActive = Boolean(active);
    addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'HAPPY_HOUR_TOGGLED', `Happy Hour pricing ${db.happyHourActive ? 'ENABLED' : 'DISABLED'}.`);
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/system/currency', (req, res) => {
    const { currency } = req.body as { currency: CurrencyCode };
    const supported: CurrencyCode[] = ['PKR', 'SAR', 'AED', 'KWD', 'BHD', 'GBP'];
    if (!supported.includes(currency)) {
      res.status(400).json({ error: 'INVALID_CURRENCY', message: `Supported currencies: ${supported.join(', ')}.` });
      return;
    }
    db.currency = currency;
    addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'CURRENCY_UPDATED', `Switched tenant base ledger currency to ${currency}${currency === 'KWD' || currency === 'BHD' ? ' (3-decimal precision)' : ''}.`);
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/system/branch', (req, res) => {
    const { branchName } = req.body as { branchName: string };
    const allowed = ['Gulberg III Flagship', 'DHA Phase 5 Express', 'Johar Town Franchise'];
    if (!allowed.includes(branchName)) {
      res.status(400).json({ error: 'INVALID_BRANCH', message: 'Select a valid branch.' });
      return;
    }
    db.branchName = branchName;
    addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'BRANCH_SWITCHED', `Switched active POS terminal branch to ${branchName}.`);
    saveDb();
    res.json(getPublicContext());
  });


  // Menu Sections master: add / rename (propagates to items) / reorder / deactivate / delete (items -> Uncategorised)
  app.post('/api/v1/catalog/menu-sections', (req, res) => {
    const body = (req.body || {}) as { sections?: Array<{id?:string;name?:string;urduName?:string;sortOrder?:number;active?:boolean;station?:string}>; renames?: Array<{from?:string;to?:string}> };
    ensureMenuSections(db);
    for (const r of body.renames || []) {
      const from = normalizeSectionName(r.from); const to = normalizeSectionName(r.to);
      if (!from || !to || from.toLowerCase() === to.toLowerCase()) continue;
      if ((db.menuSections || []).some((s) => s.name.toLowerCase() === to.toLowerCase() && s.name.toLowerCase() !== from.toLowerCase())) {
        res.status(400).json({ error: 'SECTION_EXISTS', message: `Menu section "${to}" already exists.` }); return;
      }
      for (const item of db.catalog) if (item.category.toLowerCase() === from.toLowerCase()) item.category = to;
    }
    if (Array.isArray(body.sections)) {
      const cleaned: typeof db.menuSections = []; const seen = new Set<string>();
      body.sections.forEach((s, idx) => {
        const name = normalizeSectionName(s.name); if (!name || seen.has(name.toLowerCase())) return;
        seen.add(name.toLowerCase());
        cleaned!.push({ id: s.id || sectionId(name), name, urduName: s.urduName?.trim() || undefined, sortOrder: Number.isFinite(Number(s.sortOrder)) ? Number(s.sortOrder) : (idx+1)*10, active: s.active !== false, station: (['Grill','Tandoor','Fryer','Drinks','Karahi'].includes(String(s.station)) ? s.station : undefined) as never });
      });
      if (cleaned!.length === 0) { res.status(400).json({ error: 'NO_SECTIONS', message: 'At least one menu section is required.' }); return; }
      // Deleted sections: move their items to Uncategorised (never delete items)
      const kept = new Set(cleaned!.map((s) => s.name.toLowerCase()));
      let orphaned = false;
      for (const item of db.catalog) if (!kept.has(item.category.toLowerCase())) { item.category = 'Uncategorised'; orphaned = true; }
      if (orphaned && !kept.has('uncategorised')) cleaned!.push({ id: sectionId('Uncategorised'), name: 'Uncategorised', sortOrder: 9990, active: true });
      db.menuSections = cleaned;
      // A section's station routes every item in that section to that
      // kitchen station (Grill/Tandoor/Fryer/Drinks/Karahi).
      for (const sec of cleaned!) {
        if (!sec.station) continue;
        for (const item of db.catalog) {
          if (item.category.toLowerCase() === sec.name.toLowerCase()) item.station = sec.station;
        }
      }
    }
    ensureMenuSections(db);
    addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'MENU_SECTIONS_UPDATED', `Menu sections updated: ${(db.menuSections||[]).map((s)=>s.name).join(', ')}.`);
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/catalog/save-item', (req, res) => {
    const {
      id,
      name,
      urduName,
      category,
      pricePaisa,
      happyHourPricePaisa,
      foodpandaPricePaisa,
      branchPrices,
      modifierGroups,
      station,
      prepMinutes,
      isQuickKey,
      isCombo,
      comboSlots,
      allergens,
      brandName,
      barcode,
      imageUrl,
    } = req.body as {
      id?: string;
      name: string;
      urduName?: string;
      category: string;
      pricePaisa: number;
      happyHourPricePaisa?: number;
      foodpandaPricePaisa?: number;
      branchPrices?: Record<string, number>;
      modifierGroups?: {
        id: string;
        name: string;
        minSelect: number;
        maxSelect: number;
        options: {
          id: string;
          label: string;
          urduLabel?: string;
          badgeColor?: 'red' | 'amber' | 'purple' | 'emerald' | 'slate';
          pricePaisa: number;
        }[];
      }[];
      station: 'Grill' | 'Tandoor' | 'Fryer' | 'Drinks' | 'Karahi';
      prepMinutes: number;
      isQuickKey?: boolean;
      isCombo?: boolean;
      comboSlots?: { id: string; title: string; options: { itemId: string; name: string; upchargePaisa: number }[] }[];
      allergens?: string[];
      brandName?: string;
      barcode?: string;
      imageUrl?: string;
    };

    if (!name?.trim() || !pricePaisa || pricePaisa <= 0) {
      res.status(400).json({ error: 'INVALID_MENU_ITEM', message: 'Item name and positive price required.' });
      return;
    }

    const cleanAllergens = Array.isArray(allergens)
      ? allergens.map((a) => String(a).trim()).filter(Boolean).slice(0, 8)
      : undefined;
    const cleanBarcode = barcode ? barcode.replace(/[^0-9]/g, '').slice(0, 18) : undefined;
    const safeImageUrl =
      typeof imageUrl === 'string' &&
      (imageUrl.startsWith('https://images.openfoodfacts.org/') ||
        imageUrl.startsWith('https://www.themealdb.com/') ||
        imageUrl.startsWith('/assets/'))
        ? imageUrl
        : undefined;

    const existing = id ? db.catalog.find((c) => c.id === id) : undefined;
    if (existing) {
      existing.name = name.trim();
      existing.urduName = urduName?.trim() || existing.urduName;
      existing.category = addMenuSectionIfMissing(db, category || existing.category);
      existing.pricePaisa = Math.round(pricePaisa);
      existing.happyHourPricePaisa = happyHourPricePaisa && happyHourPricePaisa > 0 ? Math.round(happyHourPricePaisa) : undefined;
      existing.station = station;
      existing.prepMinutes = Math.max(1, Math.round(prepMinutes || 5));
      existing.isQuickKey = Boolean(isQuickKey);
      if (typeof isCombo === 'boolean') existing.isCombo = isCombo;
      if (Array.isArray(comboSlots)) existing.comboSlots = comboSlots;
      if (Array.isArray(modifierGroups)) existing.modifierGroups = modifierGroups;
      if (cleanAllergens !== undefined) existing.allergens = cleanAllergens;
      if (brandName?.trim()) existing.brandName = brandName.trim();
      if (cleanBarcode) existing.barcode = cleanBarcode;
      if (safeImageUrl) existing.imageUrl = safeImageUrl;
      if (branchPrices && typeof branchPrices === 'object') {
        existing.branchPrices = { ...(existing.branchPrices || {}), ...branchPrices };
      }
      existing.channelPrices = {
        ...existing.channelPrices,
        FOODPANDA: foodpandaPricePaisa && foodpandaPricePaisa > 0 ? Math.round(foodpandaPricePaisa) : Math.round(pricePaisa * 1.22),
        WEBSTORE: Math.round(pricePaisa),
      };
      addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'CATALOG_ITEM_UPDATED', `Updated ${existing.name} (${Math.round(existing.pricePaisa / 100)} ${db.currency}).`);
    } else {
      const seqCode = 8961009000 + db.catalog.length + 1;
      db.catalog.push({
        id: `item-${Date.now()}`,
        name: name.trim(),
        urduName: urduName?.trim() || undefined,
        category: addMenuSectionIfMissing(db, category || 'Burgers'),
        pricePaisa: Math.round(pricePaisa),
        happyHourPricePaisa: happyHourPricePaisa && happyHourPricePaisa > 0 ? Math.round(happyHourPricePaisa) : undefined,
        prepMinutes: Math.max(1, Math.round(prepMinutes || 8)),
        station: station || 'Grill',
        barcode: cleanBarcode || String(seqCode),
        imageUrl: safeImageUrl,
        allergens: cleanAllergens,
        brandName: brandName?.trim() || undefined,
        soldOut86: false,
        isQuickKey: Boolean(isQuickKey),
        isCombo: Boolean(isCombo),
        comboSlots: Array.isArray(comboSlots) ? comboSlots : undefined,
        modifierGroups: Array.isArray(modifierGroups) ? modifierGroups : [],
        recipe: [],
        branchPrices: branchPrices && typeof branchPrices === 'object' ? branchPrices : undefined,
        channelPrices: {
          FOODPANDA: foodpandaPricePaisa && foodpandaPricePaisa > 0 ? Math.round(foodpandaPricePaisa) : Math.round(pricePaisa * 1.22),
          YANGO: Math.round(pricePaisa * 1.18),
          WEBSTORE: Math.round(pricePaisa),
        },
        virtualBrand: 'REKTRS_MAIN',
      });
      addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'CATALOG_ITEM_CREATED', `Added new menu item: ${name.trim()} (${Math.round(pricePaisa / 100)} ${db.currency}).`);
    }
    saveDb();
    res.json(getPublicContext());
  });

  // 5. Orders, Dual-Tax Checkout & KDS/Inventory/Ledger Integration
  function depleteOrderInventory(orderItems: OrderItem[], channel: OrderChannel, orderNumber: string, isOfflineReplay = false): string[] {
    const conflicts: string[] = [];
    if (!isModuleActive('M-04')) return conflicts;

    const isDeliveryLike =
      channel === 'DELIVERY' ||
      channel === 'FOODPANDA' ||
      channel === 'YANGO_FOOD' ||
      channel === 'KRAVE_MART' ||
      channel === 'WEBSTORE';
    const isTakeawayOrDelivery = isDeliveryLike || channel === 'TAKEAWAY';
    const isDineIn = channel === 'DINE_IN' || channel === 'QR_GUEST';

    const matchesChannelScope = (scope?: string): boolean => {
      if (!scope || scope === 'ALL') return true;
      if (scope === 'DINE_IN_ONLY') return isDineIn;
      if (scope === 'TAKEAWAY_DELIVERY') return isTakeawayOrDelivery;
      if (scope === 'DELIVERY_ONLY') return isDeliveryLike;
      return true;
    };

    const deductRawIngredient = (ingredientId: string, deductQty: number) => {
      const ing = db.ingredients.find((i) => i.id === ingredientId);
      if (!ing || deductQty <= 0) return;
      const nextStock = Number((ing.stockQty - deductQty).toFixed(4));
      // Served dish always consumes recipe stock, even when kitchen stock
      // was zero: balance goes negative and replenishment settles it.
      if (nextStock < 0) {
        conflicts.push(`${ing.name} went negative (${nextStock} ${ing.unit}) on order ${orderNumber}`);
        addAudit(
          isOfflineReplay ? 'Offline Edge Sync' : 'Recipe Consumption',
          'SYSTEM',
          'NEGATIVE_STOCK',
          `Order ${orderNumber} (${channel}) drove ${ing.name} below zero (${nextStock} ${ing.unit}). Replenish kitchen warehouse to settle.`,
          'CRITICAL'
        );
      }
      ing.stockQty = Number(nextStock.toFixed(3));
      db.stockLogs.unshift({
        id: `sl-recipe-${Date.now()}-${Math.floor(Math.random() * 100000)}`,
        type: 'RECIPE_DEPLETION',
        ingredientId: ing.id,
        warehouseId: 'wh-kitchen',
        ingredientName: ing.name,
        qtyDelta: -Number(deductQty.toFixed(3)),
        unit: ing.unit,
        costPaisa: Math.round(deductQty * ing.avgCostPaisa),
        reason: `Recipe consumption ${channel} ${orderNumber}; balance after ${ing.stockQty} ${ing.unit}`,
        authorizedBy: 'Recipe Consumption',
        createdAt: new Date().toISOString(),
      });
      if (!Array.isArray(db.warehouseBalances)) db.warehouseBalances = [];
      applyKitchenWarehouseDelta({
        balances: db.warehouseBalances,
        ingredientId: ing.id,
        deltaQty: -deductQty,
        avgCostPaisa: ing.avgCostPaisa,
        reorderPoint: ing.reorderLevel,
      });
    };

    const depleteCatalogItem = (catalogId: string, qty: number) => {
      const cat = db.catalog.find((c) => c.id === catalogId);
      if (!cat) return;
      const yieldDivisor = normalizeRecipeYieldQty(cat.recipeYieldQty);
      for (const rc of cat.recipe) {
        if (!matchesChannelScope(rc.channelScope)) continue;
        const perServingQty = rc.qtyPerUnit / yieldDivisor;
        const totalNeeded = perServingQty * qty;
        if (rc.sourceType === 'SUB_RECIPE' || rc.subRecipeId) {
          const sub = (db.subRecipes || []).find((s) => s.id === (rc.subRecipeId || rc.ingredientId));
          if (sub && sub.batchOutputQty > 0) {
            const ratio = totalNeeded / sub.batchOutputQty;
            for (const comp of sub.components) {
              deductRawIngredient(comp.ingredientId, comp.qtyInBaseUnit * ratio);
            }
            continue;
          }
        }
        deductRawIngredient(rc.ingredientId, totalNeeded);
      }
    };

    for (const line of orderItems) {
      depleteCatalogItem(line.itemId, line.qty);
      if (line.comboItemIds && line.comboItemIds.length > 0) {
        for (const subItemId of line.comboItemIds) {
          depleteCatalogItem(subItemId, line.qty);
        }
      }
      // Modifier ingredient depletion (e.g. Extra Cheese Slice)
      for (const mod of line.modifiers) {
        if (mod.optionId.includes('cheese') || mod.label.toLowerCase().includes('cheese')) {
          const cheese = db.ingredients.find((i) => i.id === 'ing-cheese');
          if (cheese) {
            cheese.stockQty = Number((cheese.stockQty - 0.05 * line.qty).toFixed(2));
          }
        }
      }
    }

    if (
      (isModuleActive('M-06') || channel === 'FOODPANDA' || channel === 'YANGO_FOOD' || channel === 'KRAVE_MART') &&
      (channel === 'DELIVERY' ||
        channel === 'TAKEAWAY' ||
        channel === 'FOODPANDA' ||
        channel === 'YANGO_FOOD' ||
        channel === 'KRAVE_MART' ||
        channel === 'WEBSTORE')
    ) {
      const pkg = db.ingredients.find((i) => i.id === 'ing-pkg');
      const pkgQty = orderItems.reduce((s, l) => s + l.qty, 0);
      if (pkg && pkgQty > 0) {
        pkg.stockQty = Number((pkg.stockQty - pkgQty).toFixed(2));
        db.stockLogs.unshift({
          id: `sl-pkg-${Date.now()}-${Math.floor(Math.random() * 100)}`,
          type: 'RECIPE_DEPLETION',
          ingredientName: pkg.name,
          qtyDelta: -pkgQty,
          unit: pkg.unit,
          costPaisa: Math.round(pkgQty * pkg.avgCostPaisa),
          reason:
            channel === 'FOODPANDA' || channel === 'YANGO_FOOD' || channel === 'KRAVE_MART'
              ? `AGGREGATOR_PACKAGING (${channel} ${orderNumber})`
              : `Auto-Packaging (${channel} ${orderNumber})`,
          authorizedBy: 'Aggregator Packaging Engine',
          createdAt: new Date().toISOString(),
        });
      }
    }
    return conflicts;
  }

  function restoreOrderInventory(orderItems: OrderItem[], channel: OrderChannel, orderNumber: string): void {
    if (!isModuleActive('M-04')) return;
    for (const line of orderItems) {
      const cat = db.catalog.find((c) => c.id === line.itemId);
      if (!cat) continue;
      const yieldDivisor = normalizeRecipeYieldQty(cat.recipeYieldQty);
      for (const rc of cat.recipe) {
        const ing = db.ingredients.find((i) => i.id === rc.ingredientId);
        if (ing) {
          const restoreQty = Number(((rc.qtyPerUnit / yieldDivisor) * line.qty).toFixed(2));
          ing.stockQty = Number((ing.stockQty + restoreQty).toFixed(2));
          if (!Array.isArray(db.warehouseBalances)) db.warehouseBalances = [];
          applyKitchenWarehouseDelta({
            balances: db.warehouseBalances,
            ingredientId: ing.id,
            deltaQty: restoreQty,
            avgCostPaisa: ing.avgCostPaisa,
            reorderPoint: ing.reorderLevel,
          });
        }
      }
    }
    const pkg = db.ingredients.find((i) => i.id === 'ing-pkg');
    const pkgQty = orderItems.reduce((s, l) => s + l.qty, 0);
    if (pkg && pkgQty > 0) {
      pkg.stockQty = Number((pkg.stockQty + pkgQty).toFixed(2));
      db.stockLogs.unshift({
        id: `sl-restore-${Date.now()}-${Math.floor(Math.random() * 100)}`,
        type: 'MANDI_PURCHASE',
        ingredientName: pkg.name,
        qtyDelta: pkgQty,
        unit: pkg.unit,
        costPaisa: Math.round(pkgQty * pkg.avgCostPaisa),
        reason: `Pre-Cook Cancel Stock Restore (${channel} ${orderNumber})`,
        authorizedBy: 'Aggregator Hub Reversal',
        createdAt: new Date().toISOString(),
      });
    }
  }

  // Phase 5: Incremental O(delta) terminal sync endpoint (replaces full snapshot polling)
  // Phase 9: Admin-guarded structured runtime observability & durability telemetry
  app.get('/api/v1/observability/metrics', requireRoles('OWNER', 'PLATFORM_ADMIN'), (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const mem = process.memoryUsage();
    const durableStores = getDurableStoreMetrics();
    res.json({
      service: 'restu-pos-enterprise',
      mode: getAppOperatingMode(),
      uptimeSeconds: Math.floor(process.uptime()),
      nodeVersion: process.version,
      distributedBusInstanceId: distributedBus.instanceId,
      memory: {
        rssMb: Number((mem.rss / (1024 ** 2)).toFixed(2)),
        heapUsedMb: Number((mem.heapUsed / (1024 ** 2)).toFixed(2)),
        heapTotalMb: Number((mem.heapTotal / (1024 ** 2)).toFixed(2)),
      },
      durableStores: {
        registeredModuleCount: durableStores.length,
        totalCachedEntries: durableStores.reduce((sum, m) => sum + m.cacheSize, 0),
        modules: durableStores,
      },
      controlPlaneWrites: getControlPlaneWriteTelemetry(),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/v1/sync/delta', async (req, res) => {
    const tid = (req as unknown as { sessionUser?: { tenantId?: string } }).sessionUser?.tenantId || String(req.headers['x-tenant-id'] || 'rektrs');
    const sinceSeq = Number(req.query.sinceSeq ?? req.query.sinceVersion ?? 0);
    const limit = Number(req.query.limit ?? 100);
    const delta = await queryTenantDeltaEvents(tid, sinceSeq, limit);
    res.json(delta);
  });

  // Phase 6: Financial Integrity, Honest Provider Verification & Reconciliation
  app.get('/api/v1/finance/reconciliation', (req, res) => {
    const tid = (req as unknown as { sessionUser?: { tenantId?: string } }).sessionUser?.tenantId || String(req.headers['x-tenant-id'] || 'rektrs');
    const limit = Number(req.query.limit ?? 25);
    res.json({
      tenantId: tid,
      runs: listFinancialReconciliationRuns(tid, limit),
    });
  });

  app.post('/api/v1/finance/reconciliation/run', async (req, res) => {
    const sess = (req as unknown as { sessionUser?: { tenantId?: string; name?: string; role?: string } }).sessionUser;
    const tid = sess?.tenantId || String(req.headers['x-tenant-id'] || 'rektrs');
    const run = await runTenantFinancialReconciliation({
      tenantId: tid,
      createdBy: sess?.name || sess?.role || 'OWNER',
      periodStart: typeof req.body?.periodStart === 'string' ? req.body.periodStart : undefined,
      periodEnd: typeof req.body?.periodEnd === 'string' ? req.body.periodEnd : undefined,
      journalEntries: (db.journals || []).map((je) => ({
        id: je.id,
        lines: (je.lines || []).map((l) => ({
          accountCode: l.accountCode,
          debitPaisa: l.debitPaisa,
          creditPaisa: l.creditPaisa,
        })),
      })),
      paymentGatewayTxns: listPaymentGatewayTxns(tid),
      fiscalOutbox: db.fiscalOutbox || [],
      orders: (db.orders || []).map((o) => ({
        id: o.id,
        fiscalInvoiceNo: o.fiscalInvoiceNo,
        status: o.status,
      })),
    });
    res.json({ ok: true, run });
  });

  app.get('/api/v1/finance/providers/verification', (req, res) => {
    const tid = (req as unknown as { sessionUser?: { tenantId?: string } }).sessionUser?.tenantId || String(req.headers['x-tenant-id'] || 'rektrs');
    const integrations = tenantIntegrationsCache.get(tid) || [];
    const providers: PaymentGatewayProvider[] = ['JAZZCASH', 'EASYPAISA', 'PAYFAST', 'RAAST'];
    const paymentReadiness = providers.map((prov) => {
      const match = integrations.find((i) => String(i.providerId || '').toUpperCase().includes(prov));
      const rawSecret = match?.encryptedSecretJson ? decryptByocSecret(match.encryptedSecretJson) : '';
      const creds = rawSecret ? parseGatewaySecret(rawSecret) : {};
      const env = creds.environment === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX';
      return evaluatePaymentProviderReadiness({
        tenantId: tid,
        provider: prov,
        environment: env,
        credentials: creds,
      });
    });
    const fiscalReadiness = evaluateFiscalProviderReadiness({
      tenantId: tid,
      config: getTenantFiscalConfig(tid),
    });
    res.json({
      tenantId: tid,
      paymentProviders: paymentReadiness,
      fiscalProvider: fiscalReadiness,
      recordedEvidence: listProviderVerificationEvidence(tid),
    });
  });

  app.post('/api/v1/finance/fiscal/requeue-dead-letters', async (req, res) => {
    const tid = (req as unknown as { sessionUser?: { tenantId?: string } }).sessionUser?.tenantId || String(req.headers['x-tenant-id'] || 'rektrs');
    const result = requeueDeadLetterFiscalEntries(db.fiscalOutbox || []);
    if (result.requeuedCount > 0) {
      await saveDbAsync('fiscal:requeue-dead-letters');
    }
    res.json({ ok: true, tenantId: tid, ...result });
  });

  // Phase 3: Durable tenant-scoped Idempotency-Key enforcement on orders, payments & Close-Z
  // Stored snapshots no longer carry the volatile full-state `context`
  // (slow-fix lane B); on replay a fresh context is attached instead.
  const idempotencyGuard = createIdempotencyMiddleware(
    (req) => (req as unknown as { sessionUser?: { tenantId?: string } }).sessionUser?.tenantId || String(req.headers['x-tenant-id'] || 'rektrs'),
    { refreshContext: () => getPublicContext() }
  );
  app.use('/api/v1/orders', idempotencyGuard);
  app.use('/api/v1/payments', idempotencyGuard);
  app.use('/api/v1/cash/close-z', idempotencyGuard);
  // Offline khata collection replay: wahi idempotencyKey dobara collect
  // nahi karega (wahi jawab replay), mukhtalif payload par 409.
  app.use('/api/v1/customers/collect-due', idempotencyGuard);

  // RBAC 2026-12-20 — mobile discount approval. The app sends the bill
  // discount it wants plus an approver PIN; a Supervisor/Manager/GM/Owner
  // approves inside their limit (percent AND amount). The approval record
  // is persisted single-use and audit-logged with both actors; the order
  // write that follows must present its id (mobile header only — web
  // discounts never come through here and are unchanged).
  // Owner-set discount approval limits (2026-12-20): the owner changes the
  // Supervisor/Manager/GM percent + amount caps from the mobile app Admin
  // settings and they apply immediately to the approval workflow below.
  // Reading is allowed for any signed-in staff (the app shows the limits in
  // the Approval Center); changing is OWNER / PLATFORM_ADMIN only.
  app.get('/api/v1/approvals/limits', (req: AuthedRequest, res) => {
    if (!req.sessionUser) { res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Sign in required.' }); return; }
    res.json({ ok: true, limits: currentDiscountApprovalLimits(), ownerUnlimited: true });
  });

  app.put('/api/v1/approvals/limits', async (req: AuthedRequest, res) => {
    const session = req.sessionUser;
    if (!session) { res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Sign in required.' }); return; }
    if (session.role !== 'OWNER' && session.role !== 'PLATFORM_ADMIN') {
      res.status(403).json({ error: 'OWNER_ONLY', message: 'Only the owner can change discount approval limits.' });
      return;
    }
    const validated = validateDiscountApprovalLimitsInput(req.body || {});
    if (!validated.ok) {
      res.status(400).json({ error: validated.error, message: validated.message });
      return;
    }
    const previous = currentDiscountApprovalLimits();
    // Older app builds do not send the workflow caps; keep the saved ones.
    const body = (req.body || {}) as Record<string, unknown>;
    const merged = { ...validated.limits };
    for (const key of [
      'voidSupervisorPaisa',
      'voidManagerPaisa',
      'refundManagerPaisa',
      'paidOutManagerPaisa',
      'shiftVarianceThresholdPaisa',
      'voidGmPaisa',
      'refundGmPaisa',
      'khataOverrideManagerPaisa',
      'khataOverrideGmPaisa',
      'wastageManagerPaisa',
      'wastageGmPaisa',
      'stockCountManagerPaisa',
      'stockCountGmPaisa',
      'noSaleManagerPerShift',
      'noSaleGmPerShift',
      'xReportManagerPaisa',
      'xReportGmPaisa',
    ] as const) {
      if (body[key] === undefined) merged[key] = previous[key];
    }
    const next = {
      ...merged,
      updatedAt: new Date().toISOString(),
      updatedByName: session.name,
      updatedByRole: session.role,
    };
    db.discountApprovalLimits = next;
    const fmt = (l: { maxPercentBps: number; maxPaisa: number }) =>
      `${l.maxPercentBps / 100}% / Rs ${(l.maxPaisa / 100).toLocaleString('en-PK')}`;
    const cap = (paisa?: number) => (paisa && paisa > 0 ? `Rs ${(paisa / 100).toLocaleString('en-PK')}` : 'unlimited');
    addAudit(
      session.name,
      session.role,
      'DISCOUNT_LIMITS_UPDATED',
      `Approval limits changed by ${session.name} (${session.role}): ` +
        `discount Supervisor ${fmt(previous.SUPERVISOR)} -> ${fmt(next.SUPERVISOR)}, ` +
        `Manager ${fmt(previous.MANAGER)} -> ${fmt(next.MANAGER)}, ` +
        `GM ${fmt(previous.GM)} -> ${fmt(next.GM)}; ` +
        `void supervisor ${cap(previous.voidSupervisorPaisa)} -> ${cap(next.voidSupervisorPaisa)}, ` +
        `void manager ${cap(previous.voidManagerPaisa)} -> ${cap(next.voidManagerPaisa)}, ` +
        `refund manager ${cap(previous.refundManagerPaisa)} -> ${cap(next.refundManagerPaisa)}, ` +
        `paid-out manager ${cap(previous.paidOutManagerPaisa)} -> ${cap(next.paidOutManagerPaisa)}, ` +
        `shift variance PIN threshold ${cap(previous.shiftVarianceThresholdPaisa)} -> ${cap(next.shiftVarianceThresholdPaisa)}; ` +
        `void GM ${cap(previous.voidGmPaisa)} -> ${cap(next.voidGmPaisa)}, ` +
        `refund GM ${cap(previous.refundGmPaisa)} -> ${cap(next.refundGmPaisa)}, ` +
        `khata override manager ${cap(previous.khataOverrideManagerPaisa)} -> ${cap(next.khataOverrideManagerPaisa)}, ` +
        `khata override GM ${cap(previous.khataOverrideGmPaisa)} -> ${cap(next.khataOverrideGmPaisa)}, ` +
        `wastage manager ${cap(previous.wastageManagerPaisa)} -> ${cap(next.wastageManagerPaisa)}, ` +
        `wastage GM ${cap(previous.wastageGmPaisa)} -> ${cap(next.wastageGmPaisa)}, ` +
        `stock-count manager ${cap(previous.stockCountManagerPaisa)} -> ${cap(next.stockCountManagerPaisa)}, ` +
        `stock-count GM ${cap(previous.stockCountGmPaisa)} -> ${cap(next.stockCountGmPaisa)}, ` +
        `no-sale per shift manager ${previous.noSaleManagerPerShift || 'unlimited'} -> ${next.noSaleManagerPerShift || 'unlimited'}, ` +
        `no-sale per shift GM ${previous.noSaleGmPerShift || 'unlimited'} -> ${next.noSaleGmPerShift || 'unlimited'}, ` +
        `X-report manager ${cap(previous.xReportManagerPaisa)} -> ${cap(next.xReportManagerPaisa)}, ` +
        `X-report GM ${cap(previous.xReportGmPaisa)} -> ${cap(next.xReportGmPaisa)}. ` +
        `Owner remains unlimited.`,
      'WARNING'
    );
    await saveDbAsync('DISCOUNT_LIMITS_UPDATED');
    res.json({ ok: true, limits: currentDiscountApprovalLimits(), ownerUnlimited: true });
  });


  // Admin settings (2026-12-20 standing rule): every formerly-static
  // business value is owner-settable from the mobile app in its relevant
  // workflow. Reading needs a signed-in staff session; changing is
  // OWNER / PLATFORM_ADMIN only, audit-logged old -> new, applied at once.
  app.get('/api/v1/admin-settings', (req: AuthedRequest, res) => {
    if (!req.sessionUser) { res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Sign in required.' }); return; }
    applyAdminSettingsSideEffects();
    res.json({ ok: true, ...adminSettingsPayload(db.adminSettings || null) });
  });

  app.put('/api/v1/admin-settings', async (req: AuthedRequest, res) => {
    const session = req.sessionUser;
    if (!session) { res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Sign in required.' }); return; }
    if (session.role !== 'OWNER' && session.role !== 'PLATFORM_ADMIN') {
      res.status(403).json({ error: 'OWNER_ONLY', message: 'Only the owner can change admin settings.' });
      return;
    }
    const previous = currentAdminSettings();
    const validated = validateAdminSettingsInput(req.body || {}, previous);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error, message: validated.message });
      return;
    }
    db.adminSettings = {
      values: validated.values,
      updatedAt: new Date().toISOString(),
      updatedByName: session.name,
      updatedByRole: session.role,
    };
    applyAdminSettingsSideEffects();
    // Aggregator commission settings must move real money: saving the
    // Foodpanda rate applies it to the Foodpanda aggregator, saving the
    // default rate applies it to every other aggregator. Only on an actual
    // change here, so a per-aggregator rate set later is never clobbered
    // by a settings read. 0 = not set, leaves aggregator rates untouched.
    if (validated.changedKeys.includes('foodpandaCommissionPct')) {
      const pct = Number(validated.values.foodpandaCommissionPct) || 0;
      const fp = (db.aggregators || []).find((a) => a.id === 'FOODPANDA');
      if (fp && pct > 0) fp.commissionPct = pct;
    }
    if (validated.changedKeys.includes('aggregatorDefaultCommissionPct')) {
      const pct = Number(validated.values.aggregatorDefaultCommissionPct) || 0;
      if (pct > 0) {
        for (const agg of db.aggregators || []) {
          if (agg.id !== 'FOODPANDA') agg.commissionPct = pct;
        }
      }
    }
    const changes = validated.changedKeys
      .map((k) => `${k}: ${String(previous[k])} -> ${String(validated.values[k])}`)
      .join('; ');
    addAudit(
      session.name,
      session.role,
      'ADMIN_SETTINGS_UPDATED',
      `Admin settings changed by ${session.name} (${session.role}): ${changes || 'no value changed'}.`,
      'WARNING'
    );
    await saveDbAsync('ADMIN_SETTINGS_UPDATED');
    res.json({ ok: true, ...adminSettingsPayload(db.adminSettings), changedKeys: validated.changedKeys });
  });

  // Per-aggregator commission (owner-set from the mobile Aggregators screen).
  app.post('/api/v1/aggregators/:id/commission', async (req: AuthedRequest, res) => {
    const session = req.sessionUser;
    if (!session) { res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Sign in required.' }); return; }
    if (session.role !== 'OWNER' && session.role !== 'PLATFORM_ADMIN') {
      res.status(403).json({ error: 'OWNER_ONLY', message: 'Only the owner can change aggregator commission.' });
      return;
    }
    const pct = Number((req.body || {}).commissionPct);
    if (!Number.isFinite(pct) || pct < 0 || pct > 60) {
      res.status(400).json({ error: 'COMMISSION_INVALID', message: 'Commission must be between 0 and 60 percent.' });
      return;
    }
    const agg = (db.aggregators || []).find((a) => a.id === req.params.id);
    if (!agg) { res.status(404).json({ error: 'AGGREGATOR_NOT_FOUND', message: 'Aggregator not found.' }); return; }
    const previousPct = agg.commissionPct;
    agg.commissionPct = Math.round(pct * 100) / 100;
    addAudit(session.name, session.role, 'AGGREGATOR_COMMISSION_UPDATED',
      `Aggregator ${agg.name || agg.id} commission ${previousPct}% -> ${agg.commissionPct}% by ${session.name} (${session.role}).`, 'WARNING');
    await saveDbAsync('AGGREGATOR_COMMISSION_UPDATED');
    res.json({ ok: true, aggregator: agg });
  });

  app.post('/api/v1/approvals/discount', async (req, res) => {
    const body = (req.body || {}) as {
      orderId?: string;
      discountPercentBps?: number;
      discountPaisa?: number;
      billSubtotalPaisa?: number;
      reason?: string;
      approverPin?: string;
      fingerprint?: string;
    };
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (!reason) {
      res.status(400).json({ error: 'DISCOUNT_REASON_REQUIRED', message: 'Discount reason is required for approval.' });
      return;
    }
    const approver = verifyApprovalPin(typeof body.approverPin === 'string' ? body.approverPin : undefined);
    if (!approver) {
      res.status(403).json({ error: 'APPROVER_PIN_INVALID', message: 'Approver PIN is not a Supervisor, Manager, GM, or Owner PIN.' });
      return;
    }
    const requester = getCurrentUser();
    if (requester && requester.id === approver.id) {
      res.status(403).json({ error: 'SELF_APPROVAL_NOT_ALLOWED', message: 'You cannot approve your own discount. Ask another Supervisor, Manager, GM, or Owner.' });
      return;
    }
    const evaluated = evaluateDiscountApproval({
      approverRole: approver.role,
      discountPercentBps: body.discountPercentBps,
      discountPaisa: body.discountPaisa,
      billSubtotalPaisa: body.billSubtotalPaisa,
      limits: currentDiscountApprovalLimits(),
    });
    if (!evaluated.ok) {
      res.status(evaluated.status).json({ error: evaluated.error, message: evaluated.message });
      return;
    }
    const approval: DiscountApprovalRecord = {
      id: `dap-${Date.now()}-${Math.floor(Math.random() * 1000000)}`,
      orderId: typeof body.orderId === 'string' && body.orderId.trim() ? body.orderId.trim() : undefined,
      discountPercentBps: evaluated.discountPercentBps,
      discountPaisa: evaluated.discountPaisa,
      billSubtotalPaisa: Math.round(Number(body.billSubtotalPaisa) || 0),
      reason,
      fingerprint: typeof body.fingerprint === 'string' && body.fingerprint.trim() ? body.fingerprint.trim() : undefined,
      requestedById: requester?.id,
      requestedByName: requester?.name || 'Terminal',
      requestedByRole: requester?.role || 'CASHIER',
      approvedById: approver.id,
      approvedByName: approver.name,
      approvedByRole: approver.role,
      createdAt: new Date().toISOString(),
    };
    discountApprovals().push(approval);
    addAudit(
      approval.requestedByName,
      approval.requestedByRole,
      'DISCOUNT_APPROVED',
      `Discount ${approval.discountPercentBps / 100}% (Rs ${(approval.discountPaisa / 100).toFixed(2)}) approved by ${approver.name} (${approver.role}) for ${approval.requestedByName} (${approval.requestedByRole})${approval.orderId ? ` on order ${approval.orderId}` : ''}. Reason: ${reason}${approval.fingerprint ? ` Fingerprint: ${approval.fingerprint}.` : ''} Approval ${approval.id}.`,
      'WARNING',
      undefined,
      buildDualActorAuditMeta({ requester, approver, overrideType: 'DISCOUNT_APPROVAL' })
    );
    await saveDbAsync('DISCOUNT_APPROVED');
    res.json({
      ok: true,
      approvalId: approval.id,
      approverName: approver.name,
      approverRole: approver.role,
      discountPercentBps: approval.discountPercentBps,
      discountPaisa: approval.discountPaisa,
    });
  });

  app.post('/api/v1/orders', async (req, res) => {
    const {
      idempotencyKey,
      heldOrderId,
      appendItems = false,
      channel,
      tableId,
      customerId,
      corporateId,
      corporateEmployeeId,
      deliveryZone,
      deliveryFeePaisa = 0,
      riderId: requestedRiderId,
      autoAssignRider = true,
      items,
      discountPaisa = 0,
      discountPercentBps,
      serviceChargePaisa = 0,
      serviceChargeWaived = false,
      taxExempt = false,
      guestsCount,
      occupiedSeatNos,
      orderNote,
      tipPaisa = 0,
      loyaltyRedeemPaisa = 0,
      tenders = [],
      mode = 'PAY',
      virtualBrand,
      offlineSyncReplay = false,
      couponCode,
      customerPhone,
      priceLevel,
    } = req.body as {
      idempotencyKey?: string;
      heldOrderId?: string;
      appendItems?: boolean;
      channel: OrderChannel;
      tableId?: string;
      customerId?: string;
      corporateId?: string;
      corporateEmployeeId?: string;
      deliveryZone?: string;
      deliveryFeePaisa?: number;
      riderId?: string;
      autoAssignRider?: boolean;
      items: OrderItem[];
      discountPaisa?: number;
      discountPercentBps?: number;
      serviceChargePaisa?: number;
      serviceChargeWaived?: boolean;
      taxExempt?: boolean;
      guestsCount?: number;
      occupiedSeatNos?: number[];
      orderNote?: string;
      tipPaisa?: number;
      loyaltyRedeemPaisa?: number;
      tenders?: TenderLine[];
      mode?: 'PAY' | 'FIRE' | 'HOLD' | 'SAVE';
      virtualBrand?: string;
      offlineSyncReplay?: boolean;
      couponCode?: string;
      customerPhone?: string;
      priceLevel?: PriceLevel;
    };

    if (!db.currentShift || db.currentShift.status !== 'OPEN') {
      res.status(409).json({ error: 'NO_OPEN_SHIFT', message: 'Open a shift before creating orders.' });
      return;
    }

    const activeTid = getActiveTenantId();
    if (idempotencyKey) {
      const existing = db.orders.find((o) => o.idempotencyKey === idempotencyKey);
      if (existing) {
        res.json({ order: existing, context: getPublicContext(), idempotentHit: true, duplicate: true, kotItems: [], syncConflicts: [] });
        return;
      }
      const sqlHit = await getIdempotencyRecordFromSql(activeTid, idempotencyKey);
      if (sqlHit) {
        res.status(sqlHit.statusCode).json({
          ...(sqlHit.responseJson as Record<string, unknown>),
          context: getPublicContext(),
          idempotentHit: true,
        });
        return;
      }
    }

    const recentDuplicate = heldOrderId ? undefined : findRecentDuplicateOrder(db.orders, { channel, tableId, mode, items });
    if (recentDuplicate) {
      res.json({ order: recentDuplicate, context: getPublicContext(), idempotentHit: true, duplicate: true, kotItems: [], syncConflicts: [] });
      return;
    }
    const seatTable = tableId ? db.tables.find((t) => t.id === tableId) : undefined;
    let seatSelection: ReturnType<typeof validateSeatSelection> | undefined;
    if (seatTable && (guestsCount != null || occupiedSeatNos != null)) {
      seatSelection = validateSeatSelection({ capacity: seatTable.seats, guestsCount, occupiedSeatNos });
      if (!seatSelection.ok) {
        res.status(422).json({ error: seatSelection.error, message: seatSelection.message });
        return;
      }
    }

    // 1. Recompute item & modifier prices strictly from server-side catalog (never trust client prices)
    const pricing = recomputeOrderItemsServerSide({
      items,
      catalog: db.catalog,
      branchName: db.branchName,
      happyHourActive: db.happyHourActive && isModuleActive('M-05'),
      priceLevel,
      tenantId: activeTid,
      branchId: db.branchName,
      channel:
        channel === 'TAKEAWAY' || channel === 'DELIVERY' || channel === 'DINE_IN'
          ? channel
          : undefined,
    });
    if (!pricing.ok) {
      res.status(pricing.status).json({ error: pricing.error, message: pricing.message });
      return;
    }
    const { sanitizedItems, subtotalPaisa } = pricing;

    // 2. Enforce server-side authorization on discounts & tax-exempt overrides
    const cleanDiscountPaisa = Math.max(0, Math.round(Number(discountPaisa) || 0));
    const lineDiscountSumPaisa = sanitizedItems.reduce((s, it) => s + (it.discountPaisa || 0), 0);
    const managerPinFromReq = typeof (req.body as { managerPin?: string })?.managerPin === 'string'
      ? (req.body as { managerPin?: string }).managerPin
      : undefined;
    const zatcaEnabled = isModuleActive('P-09');
    const dualTaxEnabled = isModuleActive('P-01') || isModuleActive('P-02') || isModuleActive('P-03');
    const taxCfg = db.taxConfig || { cashTaxBps: 0, digitalTaxBps: 0, dualTaxEnabled: false, taxAuthority: 'NONE' };
    const activeProfile = db.enterpriseProfile || buildDefaultBusinessProfile(db.branchName);
    // No configured tax (No-Tax business / no fiscal rates): tax is exactly 0
    // and a taxExempt flag is ignored — never a Manager-authorization block.
    const orderTaxChargeable = isOrderTaxChargeable({
      taxConfig: taxCfg,
      profile: activeProfile,
      dualTaxEnabled,
      zatcaEnabled,
    });
    const authCheck = validateOrderAuthorizations({
      actorRole: getCurrentUser()?.role,
      hasValidManagerPin: Boolean(verifyManagerOrOwnerPin(managerPinFromReq)) || getCurrentUser()?.role === 'GM',
      taxExempt: Boolean(taxExempt),
      subtotalPaisa,
      discountPaisa: cleanDiscountPaisa,
      lineDiscountSumPaisa,
      taxConfigured: orderTaxChargeable,
    });
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ error: authCheck.error, message: authCheck.message });
      return;
    }

    // RBAC 2026-12-20: mobile bill discount needs a PIN approval record;
    // without the mobile header (web) this passes untouched. Resuming a held
    // bill with its already-approved discount unchanged is not a new
    // discount and needs no fresh approval.
    const heldForDiscount = heldOrderId ? db.orders.find((o) => o.id === heldOrderId) : undefined;
    const discountUnchangedFromHeld = Boolean(
      heldForDiscount &&
        cleanDiscountPaisa > 0 &&
        cleanDiscountPaisa === (heldForDiscount.discountPaisa || 0) &&
        (discountPercentBps == null || Math.round(Number(discountPercentBps) || 0) === (heldForDiscount.discountPercentBps || 0))
    );
    const mobileDiscount = discountUnchangedFromHeld
      ? { ok: true as const, approval: null }
      : checkMobileDiscountApproval(req, {
          discountPercentBps,
          discountPaisa: cleanDiscountPaisa,
        });
    if (!mobileDiscount.ok) {
      res.status(mobileDiscount.status).json({ error: mobileDiscount.error, message: mobileDiscount.message });
      return;
    }

    // Phase 5: Validate phone-locked single-use dynamic coupon (enforces No Double Discounting & maxDiscountPaisa cap)
    let appliedCouponDiscountPaisa = 0;
    const resolvedCouponCode = typeof couponCode === 'string' ? couponCode.trim().toUpperCase() : '';
    const resolvedCouponPhone =
      (typeof customerPhone === 'string' ? customerPhone.trim() : '') ||
      db.customers.find((c) => c.id === customerId)?.phone ||
      '';
    if (resolvedCouponCode) {
      const couponCheck = validateDynamicCoupon({
        tenantId: activeTid,
        code: resolvedCouponCode,
        customerPhone: resolvedCouponPhone,
        subtotalPaisa,
        existingDiscountPaisa: cleanDiscountPaisa + lineDiscountSumPaisa,
        happyHourActive: db.happyHourActive && isModuleActive('M-05'),
      });
      if (!couponCheck.valid) {
        res.status(400).json({ error: couponCheck.error, message: couponCheck.message });
        return;
      }
      appliedCouponDiscountPaisa = couponCheck.discountPaisa;
    }

    const appliedLoyalty = Math.max(0, Math.round(loyaltyRedeemPaisa || 0));
    // Phase 12: Auto-apply Corporate B2B Agreement perks (Special Discount %, Free Delivery, Waive Service Charge)
    const activeCorpForOrder =
      corporateId && isModuleActive('M-07') ? db.corporates.find((c) => c.id === corporateId) : undefined;
    const rawServiceChargePaisa = Math.max(0, Math.round(serviceChargePaisa || 0));
    const rawDeliveryFeePaisa = Math.max(0, Math.round(deliveryFeePaisa || 0));
    const corpPerks = activeCorpForOrder
      ? computeCorporateOrderPerks({
          corporate: activeCorpForOrder,
          subtotalPaisa,
          deliveryFeePaisa: rawDeliveryFeePaisa,
          serviceChargePaisa: rawServiceChargePaisa,
        })
      : null;
    const appliedCorpDiscountPaisa =
      corpPerks && corpPerks.eligible && cleanDiscountPaisa === 0 ? corpPerks.corporateDiscountPaisa : 0;
    const effectiveDiscount =
      cleanDiscountPaisa + appliedLoyalty + appliedCouponDiscountPaisa + appliedCorpDiscountPaisa;
    const netSubtotal = Math.max(0, subtotalPaisa - effectiveDiscount);
    const configuredSvcPaisa = configuredServiceChargePaisa(netSubtotal, channel);
    const cleanServiceChargePaisa = netSubtotal === 0 || serviceChargeWaived
      ? 0
      : corpPerks && corpPerks.eligible && corpPerks.serviceChargeWaivedPaisa > 0
        ? 0
        : configuredSvcPaisa !== null
          ? configuredSvcPaisa
          : corpPerks && corpPerks.eligible
            ? corpPerks.effectiveServiceChargePaisa
            : rawServiceChargePaisa;
    const cleanDeliveryFeePaisa = corpPerks && corpPerks.eligible
      ? corpPerks.effectiveDeliveryFeePaisa
      : rawDeliveryFeePaisa;
    const cleanTipPaisa = Math.max(0, Math.round(tipPaisa || 0));
    const effectiveTaxExempt = orderTaxChargeable && Boolean(taxExempt);
    const flatVatBps = activeProfile.taxMode === 'VAT_FLAT'
      ? Math.round(Math.max(0, Math.min(30, Number(activeProfile.flatTaxRatePct ?? 15))) * 100)
      : null;
    const dualTaxResult = computeDualTax(netSubtotal, tenders, dualTaxEnabled && orderTaxChargeable, zatcaEnabled && orderTaxChargeable, effectiveTaxExempt, {
      cashTaxBps: flatVatBps !== null ? flatVatBps : taxCfg.cashTaxBps,
      digitalTaxBps: flatVatBps !== null ? flatVatBps : taxCfg.digitalTaxBps,
    });
    const { taxPaisa, cashTaxPaisa, digitalTaxPaisa, allocations: tenderTaxAllocations } = dualTaxResult;
    const taxRateLabel = orderTaxChargeable ? dualTaxResult.taxRateLabel : '';
    const { totalPaisa, roundOffPaisa } = roundBillTotal(netSubtotal + taxPaisa + cleanServiceChargePaisa + cleanDeliveryFeePaisa + cleanTipPaisa);
    const syncConflicts: string[] = [];

    // Resume / edit an open (HELD/FIRED) order in place: Edit-in-Till,
    // waiter bill edit and POS Save must update the SAME order, never a
    // duplicate. SAVE keeps the current status (a FIRED order never drops
    // back to HELD), pay is never forced, and the KOT carries ONLY the
    // new/increased items plus a clear CANCEL line for removed/reduced
    // items (owner 2026-12-18: waiter bill edit nahi hota; POS edit ke
    // baad save ka option nahi aata, KOT sirf nayi cheez ka nikle).
    // Duplicate guard (owner 2026-12-18 19:27): editing/re-firing a table
    // bill must NEVER create a second order while the old one stands. If
    // the client lost the heldOrderId link but the table already has an
    // open bill, this submission lands on THAT bill — full-cart edits
    // replace, new-item carts append.
    let resolvedHeldOrderId = heldOrderId;
    let resolvedAppendItems = appendItems;
    if (!resolvedHeldOrderId && tableId && (mode === 'HOLD' || mode === 'FIRE' || mode === 'SAVE')) {
      const openForTable = db.orders.find(
        (o) => o.tableId === tableId && (o.status === 'HELD' || o.status === 'FIRED')
      );
      if (openForTable) {
        resolvedHeldOrderId = openForTable.id;
        const submittedByKey = new Map<string, number>();
        for (const it of sanitizedItems) {
          const k = `${it.itemId}|${it.courseNo || 1}|${it.note || ''}|${it.seatNo || 1}`;
          submittedByKey.set(k, (submittedByKey.get(k) || 0) + it.qty);
        }
        // Edit mein ek cheez remove ho to submitted purane ka superset
        // nahi rehta — pehle ye append samajh kar purane + naye dono
        // jod deta tha, items double (owner 2026-12-18). SAVE hamesha
        // full bill hai; FIRE mein overlap ho to bhi full edit hai.
        // Sirf bilkul nayi cheezain (koi overlap nahi) append hoti hain.
        const overlap = openForTable.items.some((it) => {
          const k = `${it.itemId}|${it.courseNo || 1}|${it.note || ''}|${it.seatNo || 1}`;
          return (submittedByKey.get(k) || 0) > 0;
        });
        const isFullEdit = mode === 'SAVE' || overlap;
        resolvedAppendItems = !isFullEdit;
      }
    }
    if (resolvedHeldOrderId && (mode === 'HOLD' || mode === 'FIRE' || mode === 'SAVE')) {
      const heldOrderId = resolvedHeldOrderId;
      const appendItems = resolvedAppendItems;
      const held = db.orders.find((o) => o.id === heldOrderId);
      if (!held || (held.status !== 'HELD' && held.status !== 'FIRED')) {
        // Offline sync conflict (owner 2026-12-18 21:42): a queued
        // FIRE/HOLD/SAVE for a bill that is already PAID/VOIDED on the
        // server must CLEAR the queue, not retry forever. The settled
        // bill is never edited and nothing is re-posted or re-printed.
        if (offlineSyncReplay && held) {
          res.json({
            order: held,
            context: getPublicContext(),
            idempotentHit: true,
            duplicate: true,
            kotItems: [],
            syncConflicts: [`Bill ${held.orderNumber} server par pehle se ${held.status} hai — offline entry clear kar di, dobara nahi lagi.`],
          });
          return;
        }
        res.status(404).json({ error: 'PARKED_ORDER_NOT_FOUND', message: 'Bill is no longer open — paid bills cannot be edited.' });
        return;
      }
      // P01 ek pehchan: ye operation UUID pehle hi is bill par lag chuka
      // hai (cloud add-on ke baad timeout -> Edge fallback, ya dobara
      // submit) to delta dobara nahi lagega, KOT dobara nahi niklega.
      if (idempotencyKey && ((held as { appliedOpUuids?: string[] }).appliedOpUuids || []).includes(idempotencyKey)) {
        res.json({ order: held, context: getPublicContext(), idempotentHit: true, duplicate: true, kotItems: [], syncConflicts: [] });
        return;
      }
      const actor = getCurrentUser();
      if (actor?.role === 'WAITER' && !waiterOwnsOrder(actor, held)) {
        res.status(403).json({ error: 'NOT_YOUR_ORDER', message: 'Ye order kisi aur waiter ka hai — aap sirf apne orders edit kar sakte hain.' });
        return;
      }
      if (!held.waiterId && actor?.role === 'WAITER') { held.waiterId = actor.id; held.waiterName = actor.name; }
      const wasFired = held.status === 'FIRED';
      const actorRole = getCurrentUser()?.role;
      const prevItems = held.items.map((it) => ({ ...it }));
      const keyOf = (it: OrderItem) => `${it.itemId}|${it.courseNo || 1}|${it.note || ''}|${it.seatNo || 1}`;
      const prevByKey = new Map<string, number>();
      for (const it of prevItems) prevByKey.set(keyOf(it), (prevByKey.get(keyOf(it)) || 0) + it.qty);

      let finalItems: OrderItem[];
      if (appendItems) {
        const merged = prevItems.map((it) => ({ ...it }));
        for (const it of sanitizedItems) {
          const ex = merged.find((m) => keyOf(m) === keyOf(it));
          if (ex) { ex.qty = Math.round((ex.qty + it.qty) * 100) / 100; }
          else merged.push({ ...it });
        }
        finalItems = merged;
      } else {
        finalItems = sanitizedItems;
      }
      if (finalItems.length === 0) {
        res.status(422).json({ error: 'EMPTY_BILL', message: 'Bill khali nahi ho sakta — kam az kam ek item rakhein, ya bill Void karein.' });
        return;
      }

      // Delta vs what the kitchen already has: increases go on a fresh
      // KOT, decreases/removals go as CANCEL lines. Nothing unchanged is
      // ever reprinted.
      const finalByKey = new Map<string, number>();
      for (const it of finalItems) finalByKey.set(keyOf(it), (finalByKey.get(keyOf(it)) || 0) + it.qty);
      const increaseItems: OrderItem[] = [];
      const seenInc = new Set<string>();
      for (const it of finalItems) {
        const k = keyOf(it);
        if (seenInc.has(k)) continue;
        seenInc.add(k);
        const delta = Math.round(((finalByKey.get(k) || 0) - (prevByKey.get(k) || 0)) * 100) / 100;
        if (delta > 0) increaseItems.push({ ...it, qty: delta });
      }
      const cancelItems: OrderItem[] = [];
      const seenCancel = new Set<string>();
      for (const it of prevItems) {
        const k = keyOf(it);
        if (seenCancel.has(k)) continue;
        seenCancel.add(k);
        const delta = Math.round(((prevByKey.get(k) || 0) - (finalByKey.get(k) || 0)) * 100) / 100;
        if (delta > 0) {
          cancelItems.push({
            ...it,
            qty: delta,
            name: `CANCEL: ${it.name}`,
            note: 'CANCEL — quantity kam / item hataya gaya, ye mat banayein',
          });
        }
      }
      const kotItems = wasFired ? [...increaseItems, ...cancelItems] : increaseItems;

      if (idempotencyKey) {
        const heldOps = held as { appliedOpUuids?: string[] };
        heldOps.appliedOpUuids = Array.from(new Set([...(heldOps.appliedOpUuids || []), idempotencyKey])).slice(-100);
      }
      held.items = finalItems;
      held.subtotalPaisa = finalItems.reduce(
        (sum, it) => sum + Math.round(it.unitPricePaisa * it.qty) - (it.discountPaisa || 0),
        0
      );
      held.channel = channel;
      // A waiter edits items/quantities only: discount and tax-exempt stay
      // exactly as they were (manager-owned). Till/manager edits may set
      // discount through the normal authorization check above.
      const preserveDiscount = appendItems || actorRole === 'WAITER';
      held.discountPaisa = preserveDiscount
        ? Math.min(held.discountPaisa || 0, held.subtotalPaisa)
        : effectiveDiscount;
      // Totals always recompute on the FULL edited bill (append used to
      // tax/service only the new items and overwrite the old charge).
      const fullNetSubtotal = Math.max(0, held.subtotalPaisa - held.discountPaisa);
      const fullConfiguredSvc = configuredServiceChargePaisa(fullNetSubtotal, channel);
      const fullServiceChargePaisa = fullNetSubtotal === 0 || serviceChargeWaived
        ? 0
        : fullConfiguredSvc !== null
          ? fullConfiguredSvc
          : appendItems || actorRole === 'WAITER'
            ? held.serviceChargePaisa || 0
            : cleanServiceChargePaisa;
      const fullTax = computeDualTax(
        fullNetSubtotal,
        tenders,
        dualTaxEnabled && orderTaxChargeable,
        zatcaEnabled && orderTaxChargeable,
        actorRole === 'WAITER' ? Boolean(held.taxExempt) && orderTaxChargeable : effectiveTaxExempt,
        {
          cashTaxBps: flatVatBps !== null ? flatVatBps : taxCfg.cashTaxBps,
          digitalTaxBps: flatVatBps !== null ? flatVatBps : taxCfg.digitalTaxBps,
        }
      );
      held.serviceChargePaisa = fullServiceChargePaisa || undefined;
      held.serviceChargeBps = serviceBpsFor(fullServiceChargePaisa, fullNetSubtotal);
      if (!preserveDiscount) {
        held.discountPercentBps = validatedDiscountPercentBps(discountPercentBps, held.discountPaisa, held.subtotalPaisa);
      }
      held.taxPaisa = fullTax.taxPaisa;
      held.cashTaxPaisa = fullTax.cashTaxPaisa;
      held.digitalTaxPaisa = fullTax.digitalTaxPaisa;
      held.taxRateLabel = orderTaxChargeable ? fullTax.taxRateLabel : '';
      const heldRounded = roundBillTotal(fullNetSubtotal + fullTax.taxPaisa + fullServiceChargePaisa + (held.deliveryFeePaisa || 0) + (held.tipPaisa || 0));
      held.totalPaisa = heldRounded.totalPaisa;
      held.roundOffPaisa = heldRounded.roundOffPaisa || undefined;
      held.orderNote = orderNote?.trim() || held.orderNote;
      // SAVE/HOLD on a fired order keeps it FIRED; only FIRE promotes a
      // held order. Saving never forces pay and never demotes the bill.
      held.status = mode === 'FIRE' ? 'FIRED' : held.status;
      const tbl2 = held.tableId ? db.tables.find((t) => t.id === held.tableId) : undefined;
      if (tbl2) { tbl2.status = 'OCCUPIED'; tbl2.activeOrderId = held.id; tbl2.billPaisa = held.totalPaisa; }

      const firingNow = mode === 'FIRE' && !wasFired;
      if (wasFired || firingNow) {
        db.kdsTickets = db.kdsTickets.filter((k) => k.orderId !== held.id);
        if (isModuleActive('M-01')) {
          pushKdsTicketsSplitByKitchen(
            { id: `kds-${held.id.replace('ord-', '')}-r${Date.now()}`, orderId: held.id, orderNumber: held.orderNumber, channel, tableName: held.tableName, waiterOrCashier: getCurrentUser()?.name ?? 'System', status: 'ACTIVE', courseNo: 1, createdAt: new Date().toISOString(), virtualBrand: held.virtualBrand },
            held.items.filter((it) => (it.courseNo || 1) <= 1)
          );
        }
        const printItems = firingNow
          ? finalItems.filter((it) => (it.courseNo || 1) <= 1)
          : kotItems.filter((it) => (it.courseNo || 1) <= 1);
        if (printItems.length > 0) {
          // force: a delta KOT is a NEW job — the per-order dedupe key must
          // not swallow it (that was why edited KOTs never printed).
          enqueueKotPrintJobs({ orderId: held.id, orderNumber: held.orderNumber, channel, tableName: held.tableName, waiterOrCashier: getCurrentUser()?.name ?? 'System', orderNote: held.orderNote }, printItems, true);
        }
        // Inventory follows the delta only: added qty depletes, removed
        // qty restores. First fire depletes the whole bill once.
        if (firingNow) {
          depleteOrderInventory(finalItems, channel, held.orderNumber, offlineSyncReplay);
        } else {
          if (increaseItems.length > 0) depleteOrderInventory(increaseItems, channel, held.orderNumber, offlineSyncReplay);
          if (cancelItems.length > 0) {
            restoreOrderInventory(
              cancelItems.map((it) => ({ ...it, name: it.name.replace(/^CANCEL: /, '') })),
              channel,
              held.orderNumber
            );
          }
        }
      }
      addAudit(
        getCurrentUser()?.name || 'Till',
        actorRole || 'CASHIER',
        'ORDER_EDIT_SAVED',
        `Bill ${held.orderNumber} edited & saved (${held.status}): +${increaseItems.reduce((s, i) => s + i.qty, 0)} qty new, -${cancelItems.reduce((s, i) => s + i.qty, 0)} qty cancelled, total ${held.totalPaisa} paisa. KOT only for changed items.`
      );
      markDiscountApprovalUsed(mobileDiscount.approval, held.id);
      await withTenantLock(activeTid, () => saveDbAsync('ORDER_EDIT_SAVED'));
      res.json({ order: held, context: getPublicContext(), kotItems, syncConflicts, resumed: true, saved: true });
      return;
    }

    // 3. Two-phase atomic tender validation: validate ALL balances & tender coverage BEFORE mutating any balance
    const udhaarOverridePin =
      typeof (req.body as { udhaarOverridePin?: string })?.udhaarOverridePin === 'string'
        ? (req.body as { udhaarOverridePin?: string }).udhaarOverridePin
        : managerPinFromReq;
    const udhaarOverrideMgr = verifyManagerOrOwnerPin(udhaarOverridePin);
    if (khataOverrideCapExceeded(req, udhaarOverrideMgr, tenders, customerId)) {
      res.status(403).json({
        error: 'KHATA_OVERRIDE_LIMIT',
        message: `${udhaarOverrideMgr?.role === 'GM' ? 'GM' : 'Manager'} khata override limit exceeded in the mobile app. This khata needs a higher approver PIN.`,
      });
      return;
    }

    let paidSum = 0;
    if (mode === 'PAY') {
      // FIN-001: Only honor offlineSyncReplay when backed by a valid server-signed tenant-bound token
      const rawReplayToken =
        (typeof req.headers['x-offline-replay-token'] === 'string' ? req.headers['x-offline-replay-token'].trim() : '') ||
        (typeof (req.body as { offlineReplayToken?: string })?.offlineReplayToken === 'string'
          ? (req.body as { offlineReplayToken?: string }).offlineReplayToken!.trim()
          : '');
      const verifiedReplayPayload = offlineSyncReplay
        ? verifyOfflineReplayToken(rawReplayToken, getActiveTenantId())
        : null;
      const verifiedOfflineReplay = Boolean(offlineSyncReplay && verifiedReplayPayload);
      if (offlineSyncReplay && !verifiedOfflineReplay) {
        const replayActor = getCurrentUser();
        addAudit(
          replayActor?.name || 'System',
          replayActor?.role || 'SYSTEM',
          'UNSIGNED_OFFLINE_REPLAY_BLOCKED',
          `Order #${db.nextOrderSeq}: client sent offlineSyncReplay=true without valid signed offlineReplayToken; strict balance checks enforced.`,
          'CRITICAL'
        );
      }

      const tenderPlan = validateAndPlanTenderMutations({
        tenders,
        totalPaisa,
        appliedLoyalty,
        customerId,
        corporateId,
        corporateEmployeeId,
        customers: db.customers,
        giftCards: db.giftCards,
        corporates: db.corporates,
        m07Active: isModuleActive('M-07'),
        offlineSyncReplay: verifiedOfflineReplay,
        udhaarManagerOverride: udhaarOverrideMgr
          ? { verified: true, managerName: udhaarOverrideMgr.name }
          : undefined,
      });
      if (!tenderPlan.ok) {
        res.status(tenderPlan.status).json({ error: tenderPlan.error, message: tenderPlan.message });
        return;
      }
      paidSum = tenderPlan.paidSum;
      syncConflicts.push(...tenderPlan.syncConflicts);
      if (tenderPlan.offlineCreditBreachAudit) {
        addAudit('Offline Edge Sync', 'SYSTEM', 'OFFLINE_CREDIT_BREACH', tenderPlan.offlineCreditBreachAudit, 'CRITICAL');
      }
      if (tenderPlan.udhaarOverrideAudit) {
        addAudit(
          udhaarOverrideMgr?.name ?? 'System',
          udhaarOverrideMgr?.role ?? 'MANAGER',
          'UDHAAR_LIMIT_OVERRIDE',
          tenderPlan.udhaarOverrideAudit,
          'WARNING'
        );
      }
      // All checks passed — commit wallet, gift card, Udhaar, and corporate balance updates atomically
      tenderPlan.commit();
    }

    const enrichedTenders: TenderLine[] = stampTenderBankAccounts(tenders).map((t, idx) => {
      const alloc = tenderTaxAllocations.find((a) => a.tenderLineId === t.id) || tenderTaxAllocations[idx];
      return alloc
        ? {
            ...t,
            taxRateBps: alloc.taxRateBps,
            taxableBasePaisa: alloc.taxableBasePaisa,
            taxPaisa: alloc.taxPaisa,
            taxLiabilityAccount: alloc.taxLiabilityAccount,
          }
        : t;
    });

    const changeDuePaisa = mode === 'PAY' ? Math.max(0, paidSum - totalPaisa) : 0;
    const seq = db.nextOrderSeq++;
    const orderNumber = `#${seq}`;
    const tbl = tableId ? db.tables.find((t) => t.id === tableId) : undefined;
    const cust = customerId ? db.customers.find((c) => c.id === customerId) : undefined;
    const fiscal = mode === 'PAY' ? resolveFiscalStamp(seq) : {};

    const order: Order = {
      id: `ord-${seq}`,
      orderNumber,
      idempotencyKey: idempotencyKey || `idk-${Date.now()}-${seq}`,
      shiftId: db.currentShift.id,
      channel,
      tableId: tbl?.id,
      tableName: tbl?.name,
      customerId: cust?.id,
      customerName: cust?.name,
      corporateId,
      corporateEmployeeId,
      deliveryZone,
      deliveryFeePaisa: cleanDeliveryFeePaisa,
      status: mode === 'HOLD' ? 'HELD' : mode === 'FIRE' ? 'FIRED' : 'PAID',
      items: sanitizedItems,
      subtotalPaisa,
      discountPaisa: effectiveDiscount,
      discountPercentBps:
        validatedDiscountPercentBps(discountPercentBps, cleanDiscountPaisa, subtotalPaisa) ??
        (appliedCorpDiscountPaisa > 0 && activeCorpForOrder?.specialDiscountPct
          ? Math.round(activeCorpForOrder.specialDiscountPct * 100)
          : undefined),
      serviceChargePaisa: cleanServiceChargePaisa || undefined,
      serviceChargeBps: serviceBpsFor(cleanServiceChargePaisa, netSubtotal),
      waiterId: tbl?.assignedWaiterId || (getCurrentUser()?.role === 'WAITER' ? getCurrentUser()?.id : undefined),
      waiterName: tbl?.assignedWaiterName || (getCurrentUser()?.role === 'WAITER' ? getCurrentUser()?.name : undefined),
      placedByName: getCurrentUser()?.name || tbl?.assignedWaiterName || undefined,
      placedByRole: getCurrentUser()?.role || undefined,
      terminalLabel: typeof (req.body as any)?.terminalLabel === 'string' && (req.body as any).terminalLabel.trim() ? String((req.body as any).terminalLabel).trim().slice(0, 40) : undefined,
      taxExempt: (orderTaxChargeable && Boolean(taxExempt)) || undefined,
      guestsCount: seatSelection?.guestsCount ?? (typeof guestsCount === 'number' && guestsCount > 0 ? Math.round(guestsCount) : undefined),
      occupiedSeatNos: seatSelection?.occupiedSeatNos,
      orderNote: orderNote?.trim() || undefined,
      taxPaisa,
      cashTaxPaisa,
      digitalTaxPaisa,
      tenderTaxAllocations,
      taxRateLabel,
      tipPaisa: cleanTipPaisa,
      totalPaisa,
      roundOffPaisa: roundOffPaisa || undefined,
      tenders: enrichedTenders,
      changeDuePaisa,
      fiscalInvoiceNo: fiscal.fiscalInvoiceNo,
      fiscalProvider: fiscal.fiscalProvider,
      createdAt: new Date().toISOString(),
      paidAt: mode === 'PAY' ? new Date().toISOString() : undefined,
      virtualBrand: virtualBrand || db.enterprise.activeDarkBrand,
      loyaltyRedeemedPaisa: appliedLoyalty > 0 ? appliedLoyalty : undefined,
    };

    db.orders.unshift(order);

    // Phase 11: Smart Delivery Rider Assignment (explicit POS selection or automatic best-rider dispatch)
    if (channel === 'DELIVERY' && mode !== 'HOLD' && isModuleActive('M-06') && Array.isArray(db.riders) && db.riders.length > 0) {
      let chosenRider = requestedRiderId ? db.riders.find((r) => r.id === requestedRiderId) : undefined;
      let wasAuto = false;
      if (!chosenRider && autoAssignRider !== false) {
        const picked = pickBestAvailableRider(db.riders, {
          preferredZone: deliveryZone,
          allowBusyFallback: true,
        });
        if (picked) {
          chosenRider = picked.rider;
          wasAuto = true;
        }
      }
      if (chosenRider) {
        assignRiderToOrder({
          order,
          rider: chosenRider,
          autoAssigned: wasAuto,
          actorName: getCurrentUser()?.name ?? 'System',
          actorRole: getCurrentUser()?.role ?? 'SYSTEM',
          customerPhone: cust?.phone,
          addAudit,
          queueSendqon: (payload) =>
            pushSendqonMessage({
              recipientPhone: payload.recipientPhone,
              recipientName: payload.recipientName,
              category: payload.eventType === 'WAREHOUSE_AUTO_PO' ? 'SUPPLIER_PO' : 'RIDER_PIN',
              messageBody: payload.messageBody,
              status: 'QUEUED',
            }),
        });
      }
    }

    // Phase 5: Atomically redeem dynamic single-use coupon on order creation
    if (resolvedCouponCode && appliedCouponDiscountPaisa > 0) {
      const redeemed = redeemDynamicCouponAtomic({
        tenantId: activeTid,
        code: resolvedCouponCode,
        customerPhone: resolvedCouponPhone,
        orderId: order.id,
        subtotalPaisa,
        existingDiscountPaisa: cleanDiscountPaisa + lineDiscountSumPaisa,
        happyHourActive: db.happyHourActive && isModuleActive('M-05'),
      });
      if (redeemed.valid) {
        addAudit(
          getCurrentUser()?.name ?? 'System',
          getCurrentUser()?.role ?? 'SYSTEM',
          'DYNAMIC_COUPON_REDEEMED',
          `Redeemed single-use coupon ${resolvedCouponCode} for Rs ${(redeemed.discountPaisa / 100).toFixed(2)} on order ${order.orderNumber}.`
        );
      }
    }

    // Update table state if Dine-In (M-02)
    if (tbl && isModuleActive('M-02')) {
      if (mode === 'PAY') {
        tbl.status = 'FREE';
        tbl.activeOrderId = undefined;
        tbl.billPaisa = undefined;
        tbl.guestsCount = undefined;
        tbl.occupiedSeatNos = undefined;
        tbl.seatedMinutes = undefined;
        tbl.qrApprovalPending = false;
      } else {
        tbl.status = 'OCCUPIED';
        tbl.activeOrderId = order.id;
        tbl.billPaisa = totalPaisa;
        tbl.guestsCount = seatSelection?.guestsCount ?? ((typeof guestsCount === 'number' && guestsCount > 0 ? Math.round(guestsCount) : tbl.guestsCount) || 2);
        tbl.occupiedSeatNos = seatSelection?.occupiedSeatNos ?? tbl.occupiedSeatNos;
        tbl.seatedMinutes = tbl.seatedMinutes || 1;
      }
    }

    // Route to KDS if M-01 active and not HELD (with Course 1 / 2 / 3 Hold & Fire separation)
    if (isModuleActive('M-01') && mode !== 'HOLD') {
      const courseGroups = new Map<number, OrderItem[]>();
      for (const it of sanitizedItems) {
        const cNo = it.courseNo || 1;
        const arr = courseGroups.get(cNo) || [];
        arr.push(it);
        courseGroups.set(cNo, arr);
      }
      const sortedCourses = Array.from(courseGroups.entries()).sort((a, b) => a[0] - b[0]);
      if (sortedCourses.length <= 1) {
        const [courseNo, groupItems] = sortedCourses[0] || [1, sanitizedItems];
        pushKdsTicketsSplitByKitchen(
          {
            id: `kds-${seq}`,
            orderId: order.id,
            orderNumber,
            channel,
            tableName: tbl?.name,
            waiterOrCashier: getCurrentUser()?.name ?? 'System',
            status: channel === 'DELIVERY' ? 'HOLD_FOR_RIDER' : courseNo > 1 && mode === 'FIRE' ? 'HELD_COURSE' : 'ACTIVE',
            courseNo: (courseNo as 1 | 2 | 3),
            createdAt: order.createdAt,
            virtualBrand: order.virtualBrand,
          },
          groupItems
        );
      } else {
        for (const [courseNo, groupItems] of sortedCourses) {
          pushKdsTicketsSplitByKitchen(
            {
              id: `kds-${seq}-c${courseNo}`,
              orderId: order.id,
              orderNumber: `${orderNumber} · C${courseNo}`,
              channel,
              tableName: tbl?.name,
              waiterOrCashier: getCurrentUser()?.name ?? 'System',
              status:
                channel === 'DELIVERY'
                  ? 'HOLD_FOR_RIDER'
                  : courseNo === 1
                    ? 'ACTIVE'
                    : 'HELD_COURSE',
              courseNo: (courseNo as 1 | 2 | 3),
              createdAt: order.createdAt,
              virtualBrand: order.virtualBrand,
            },
            groupItems
          );
        }
      }
    }

    // Cashier Print Station: queue KOT jobs server-side (course 1 on FIRE,
    // everything on direct PAY); cashier terminal auto-prints per kitchen.
    if (mode !== 'HOLD' && !offlineSyncReplay) {
      const printItems = mode === 'PAY' ? sanitizedItems : sanitizedItems.filter((it) => (it.courseNo || 1) <= 1);
      enqueueKotPrintJobs(
        {
          orderId: order.id,
          orderNumber,
          channel,
          tableName: tbl?.name,
          waiterOrCashier: getCurrentUser()?.name ?? 'System',
          orderNote: order.orderNote,
        },
        printItems
      );
    }

    // Deplete recipes (incl. combo sub-items & cheese modifiers) + M-06 Auto-Packaging if M-04 active & PAID/FIRED
    if (mode !== 'HOLD') {
      const invConflicts = depleteOrderInventory(sanitizedItems, channel, orderNumber, offlineSyncReplay);
      syncConflicts.push(...invConflicts);
    }

    // Post balanced double-entry journal on PAID
    if (mode === 'PAY') {
      const journalLines: JournalEntry['lines'] = [];
      let remainingApplied = totalPaisa;
      const fpAgg = channel === 'FOODPANDA' && isModuleActive('M-10') ? db.aggregators.find((a) => a.id === 'FOODPANDA') : undefined;
      if (fpAgg) {
        const commPaisa = Math.round((totalPaisa * fpAgg.commissionPct) / 100);
        const netRecPaisa = totalPaisa - commPaisa;
        journalLines.push({ accountCode: '1020', accountName: `${fpAgg.name} Net Receivable`, debitPaisa: netRecPaisa, creditPaisa: 0 });
        journalLines.push({ accountCode: '5301', accountName: `${fpAgg.name} Commission Expense (${fpAgg.commissionPct}%)`, debitPaisa: commPaisa, creditPaisa: 0 });
      } else {
        for (const t of enrichedTenders) {
          const applied = Math.min(t.amountPaisa, remainingApplied);
          if (applied <= 0) continue;
          remainingApplied -= applied;
          if (t.method === 'CASH') {
            journalLines.push({ accountCode: '1001', accountName: 'Cash in Till Drawer', debitPaisa: applied, creditPaisa: 0 });
          } else if (t.method === 'UDHAAR' || t.method === 'CORPORATE_KHATA') {
            journalLines.push({ accountCode: '1101', accountName: 'Accounts Receivable (Khata)', debitPaisa: applied, creditPaisa: 0 });
          } else if (t.method === 'GIFT_CARD') {
            journalLines.push({ accountCode: '2305', accountName: 'Gift Card Liability Redeemed', debitPaisa: applied, creditPaisa: 0 });
          } else {
            journalLines.push(tenderJournalLine(t, applied));
          }
        }
      }
      journalLines.push({
        accountCode: '4001',
        accountName: 'Food & Beverage Revenue',
        debitPaisa: 0,
        creditPaisa: netSubtotal + cleanServiceChargePaisa + cleanDeliveryFeePaisa + cleanTipPaisa,
      });
      if (zatcaEnabled && taxPaisa > 0) {
        journalLines.push({ accountCode: '2201', accountName: 'ZATCA Output Tax Payable', debitPaisa: 0, creditPaisa: taxPaisa });
      } else {
        if (cashTaxPaisa > 0) {
          journalLines.push({ accountCode: '2210-CASH', accountName: 'Output Tax Payable (Cash)', debitPaisa: 0, creditPaisa: cashTaxPaisa });
        }
        if (digitalTaxPaisa > 0) {
          journalLines.push({ accountCode: '2210-DIGITAL', accountName: 'Output Tax Payable (Digital)', debitPaisa: 0, creditPaisa: digitalTaxPaisa });
        }
      }
      if (totalPaisa > 0) {
        addBalancedJournal(`ORD-${orderNumber}`, 'Core POS + Fiscal', `${channel} Order ${orderNumber} (${taxRateLabel})`, journalLines);
      } else {
        addAudit(getCurrentUser()?.name || 'Till', getCurrentUser()?.role || 'CASHIER', 'COMPLIMENTARY_ORDER', `Order ${orderNumber} closed complimentary (100% discount, Rs 0 payable).`, 'WARNING');
      }
      postOrderRecipeCogsToGl(orderNumber, channel, sanitizedItems);

      if (cust && (isModuleActive('E-07') || channel === 'WEBSTORE' || channel === 'QR_GUEST')) {
        const earned = Math.round(netSubtotal * 0.05);
        if (earned > 0) cust.loyaltyCashbackPaisa += earned;
      }
      if (cleanTipPaisa > 0 && isModuleActive('E-07')) {
        const eligibleStaff = db.staff.filter((s) => s.baseSalaryPaisa > 0);
        if (eligibleStaff.length > 0) {
          const share = Math.floor(cleanTipPaisa / eligibleStaff.length);
          let remTip = cleanTipPaisa - share * eligibleStaff.length;
          for (const st of eligibleStaff) {
            const extra = remTip > 0 ? 1 : 0;
            if (remTip > 0) remTip--;
            st.tipPoolPaisa += share + extra;
          }
        }
      }
      enqueueFiscalSync(order, fiscal.fiscalModuleId);
    }

    markDiscountApprovalUsed(mobileDiscount.approval, order.id);
    await withTenantLock(activeTid, async () => {
      if (mode === 'PAY') voidDuplicateOpenOrders(order, getCurrentUser()?.name || 'Till', getCurrentUser()?.role || 'CASHIER');
      await saveDbAsync('ORDER_CREATED');
      await recordNormalizedPosTransaction({
        tenantId: activeTid,
        order: {
          id: order.id,
          tenantId: activeTid,
          branchId: activeTid || 'main',
          orderNumber: order.orderNumber,
          channel: order.channel,
          status: order.status,
          tableId: order.tableId ?? null,
          customerId: order.customerId ?? null,
          subtotalPaisa: order.subtotalPaisa,
          discountPaisa: order.discountPaisa,
          taxPaisa: order.taxPaisa,
          serviceChargePaisa: order.serviceChargePaisa || 0,
          tipPaisa: order.tipPaisa || 0,
          totalPaisa: order.totalPaisa,
          createdAt: order.createdAt,
        },
        items: order.items.map((it, idx) => ({
          id: `${order.id}_it_${idx + 1}`,
          orderId: order.id,
          menuItemId: it.itemId,
          name: it.name,
          qty: it.qty,
          unitPricePaisa: it.unitPricePaisa,
          lineTotalPaisa: it.unitPricePaisa * it.qty,
          modifiers: it.modifiers || [],
        })),
        payments: (order.tenders || []).map((t, idx) => ({
          id: `${order.id}_pay_${idx + 1}`,
          orderId: order.id,
          method: t.method,
          amountPaisa: t.amountPaisa,
          reference: t.reference || null,
          status: order.status === 'PAID' ? 'CAPTURED' : 'PENDING',
        })),
      });
      if (idempotencyKey) {
        await saveIdempotencyRecordToSql({
          tenantId: activeTid,
          key: idempotencyKey,
          endpoint: 'POST /api/v1/orders',
          statusCode: 200,
          responseJson: { order, syncConflicts },
        });
      }
    });
    void appendTenantDeltaEvent({
      tenantId: activeTid,
      entityType: 'ORDER',
      entityId: order.id,
      op: 'UPSERT',
      payload: { id: order.id, orderNumber: order.orderNumber, status: order.status, totalPaisa: order.totalPaisa, channel: order.channel },
    });
    void distributedBus.publish({
      tenantId: activeTid,
      channel: 'kds',
      event: 'order:created',
      payload: { orderId: order.id, orderNumber: order.orderNumber, status: order.status },
    });
    // Single-printer sach: desktop app + connected printer tayyar hai ya
    // nahi. Nahi hai to mobile app apne Bluetooth/USB printer par KOT
    // nikaal kar /kot-printed se confirm karegi — KOT queue mein atka
    // nahi rahega aur desktop baad mein duplicate nahi nikaalega.
    res.json({
      order,
      context: getPublicContext(),
      syncConflicts,
      kotPrint: { desktopReady: desktopPrintReady(getActiveTenantId()) },
    });
  });

  app.post('/api/v1/orders/:id/pay-held', tillRoles, async (req, res) => {
    const order = db.orders.find((o) => o.id === req.params.id);
    if (!order) {
      res.status(404).json({ error: 'ORDER_NOT_FOUND' });
      return;
    }
    if (order.status === 'PAID') {
      // Idempotent retry/replay of a settled bill: return it, never re-post.
      res.json({ order, context: getPublicContext(), duplicate: true, idempotentHit: true });
      return;
    }
    if (order.status === 'VOIDED' || order.status === 'REFUNDED') {
      res.status(409).json({ error: 'ORDER_NOT_PAYABLE', message: `Order ${order.orderNumber} is already ${order.status}.` });
      return;
    }
    const {
      tenders,
      discountPaisa: bodyDiscountPaisa,
      discountPercentBps: bodyDiscountPercentBps,
      tipPaisa = 0,
      loyaltyRedeemPaisa = 0,
      serviceChargePaisa,
      serviceChargeWaived,
      taxExempt,
      managerPin,
      customerId,
      corporateId,
      corporateEmployeeId,
    } = req.body as {
      tenders: TenderLine[];
      discountPaisa?: number;
      discountPercentBps?: number;
      tipPaisa?: number;
      loyaltyRedeemPaisa?: number;
      serviceChargePaisa?: number;
      serviceChargeWaived?: boolean;
      taxExempt?: boolean;
      managerPin?: string;
      customerId?: string;
      corporateId?: string;
      corporateEmployeeId?: string;
    };

    if ((order.splitShares || []).some((sh) => sh.status === 'PAID')) {
      res.status(409).json({ error: 'SPLIT_IN_PROGRESS', message: 'Split shares are partly paid. Pay the remaining shares to close this bill.' });
      return;
    }
    order.splitShares = undefined;
    order.splitPaidPaisa = undefined;
    const wasHeld = order.status === 'HELD';
    const appliedLoyalty = Math.max(0, Math.round(loyaltyRedeemPaisa || 0));
    // Checkout discount (incl. 100% complimentary) must settle the held bill —
    // previously pay-held ignored it, so a Rs 0 checkout still owed full total.
    const checkoutDiscount = typeof bodyDiscountPaisa === 'number'
      ? Math.max(0, Math.round(bodyDiscountPaisa))
      : order.discountPaisa;
    const discountAuth = validateOrderAuthorizations({
      actorRole: getCurrentUser()?.role,
      hasValidManagerPin: Boolean(verifyManagerOrOwnerPin(managerPin)) || getCurrentUser()?.role === 'GM',
      taxExempt: false,
      subtotalPaisa: order.subtotalPaisa,
      discountPaisa: Math.min(checkoutDiscount, order.subtotalPaisa),
      taxConfigured: false,
    });
    if (!discountAuth.ok) {
      res.status(discountAuth.status).json({ error: discountAuth.error, message: discountAuth.message });
      return;
    }
    // RBAC 2026-12-20: a mobile checkout discount needs a PIN approval
    // record, unless it is exactly the discount the bill already carries
    // (approved when it was applied). Web (no mobile header) is unchanged.
    const payHeldDiscountUnchanged =
      checkoutDiscount > 0 &&
      checkoutDiscount === (order.discountPaisa || 0) &&
      (bodyDiscountPercentBps == null ||
        Math.round(Number(bodyDiscountPercentBps) || 0) === (order.discountPercentBps || 0));
    const mobilePayDiscount = payHeldDiscountUnchanged
      ? { ok: true as const, approval: null }
      : checkMobileDiscountApproval(req, {
          discountPercentBps: bodyDiscountPercentBps,
          discountPaisa: typeof bodyDiscountPaisa === 'number' ? checkoutDiscount : 0,
        });
    if (!mobilePayDiscount.ok) {
      res.status(mobilePayDiscount.status).json({ error: mobilePayDiscount.error, message: mobilePayDiscount.message });
      return;
    }
    const effectiveDiscount = Math.min(order.subtotalPaisa, checkoutDiscount + appliedLoyalty);
    const netSubtotal = Math.max(0, order.subtotalPaisa - effectiveDiscount);
    const configuredHeldSvcPaisa = configuredServiceChargePaisa(netSubtotal, order.channel);
    const effServiceChargePaisa = netSubtotal === 0 || serviceChargeWaived
      ? 0
      : configuredHeldSvcPaisa !== null
        ? configuredHeldSvcPaisa
        : Math.max(
            0,
            Math.round(typeof serviceChargePaisa === 'number' ? serviceChargePaisa : order.serviceChargePaisa || 0)
          );
    const effTipPaisa = Math.max(0, Math.round(tipPaisa || 0));
    const zatcaActiveHeld = isModuleActive('P-09');
    const dualActiveHeld = isModuleActive('P-01') || isModuleActive('P-02') || isModuleActive('P-03');
    const taxCfgHeld = db.taxConfig || { cashTaxBps: 0, digitalTaxBps: 0, dualTaxEnabled: false, taxAuthority: 'NONE' };
    const heldProfile = db.enterpriseProfile || buildDefaultBusinessProfile(db.branchName);
    const heldTaxChargeable = isOrderTaxChargeable({
      taxConfig: taxCfgHeld,
      profile: heldProfile,
      dualTaxEnabled: dualActiveHeld,
      zatcaEnabled: zatcaActiveHeld,
    });
    // No configured tax: exempt flag ignored, settlement never blocked.
    const effTaxExempt = heldTaxChargeable &&
      (typeof taxExempt === 'boolean' ? taxExempt : Boolean(order.taxExempt));

    // Require Manager/Owner authorization when enabling tax-exempt on settlement
    if (effTaxExempt && !order.taxExempt) {
      const authCheck = validateOrderAuthorizations({
        actorRole: getCurrentUser()?.role,
        hasValidManagerPin: Boolean(verifyManagerOrOwnerPin(managerPin)),
        taxExempt: true,
        subtotalPaisa: order.subtotalPaisa,
        discountPaisa: order.discountPaisa,
        taxConfigured: heldTaxChargeable,
      });
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error, message: authCheck.message });
        return;
      }
    }
    const {
      taxPaisa,
      cashTaxPaisa: heldCashTaxPaisa,
      digitalTaxPaisa: heldDigitalTaxPaisa,
      taxRateLabel,
      allocations: heldTaxAllocs,
    } = computeDualTax(
      netSubtotal,
      tenders,
      dualActiveHeld && heldTaxChargeable,
      zatcaActiveHeld && heldTaxChargeable,
      effTaxExempt,
      { cashTaxBps: taxCfgHeld.cashTaxBps, digitalTaxBps: taxCfgHeld.digitalTaxBps }
    );
    const { totalPaisa, roundOffPaisa: heldRoundOffPaisa } = roundBillTotal(netSubtotal + taxPaisa + effServiceChargePaisa + order.deliveryFeePaisa + effTipPaisa);
    const effCustomerId = customerId || order.customerId;
    const effCorporateId = corporateId || order.corporateId;
    const heldOverrideMgr = verifyManagerOrOwnerPin(managerPin);
    if (khataOverrideCapExceeded(req, heldOverrideMgr, tenders, effCustomerId)) {
      res.status(403).json({
        error: 'KHATA_OVERRIDE_LIMIT',
        message: `${heldOverrideMgr?.role === 'GM' ? 'GM' : 'Manager'} khata override limit exceeded in the mobile app. This khata needs a higher approver PIN.`,
      });
      return;
    }

    // Two-phase atomic tender validation (ZERO balance mutation if any check fails)
    const tenderPlan = validateAndPlanTenderMutations({
      tenders,
      totalPaisa,
      appliedLoyalty,
      customerId: effCustomerId,
      corporateId: effCorporateId,
      corporateEmployeeId,
      customers: db.customers,
      giftCards: db.giftCards,
      corporates: db.corporates,
      m07Active: isModuleActive('M-07'),
      udhaarManagerOverride: heldOverrideMgr ? { verified: true, managerName: heldOverrideMgr.name } : undefined,
    });
    if (!tenderPlan.ok) {
      res.status(tenderPlan.status).json({ error: tenderPlan.error, message: tenderPlan.message });
      return;
    }
    const paidSum = tenderPlan.paidSum;
    if (tenderPlan.udhaarOverrideAudit) {
      addAudit(heldOverrideMgr?.name ?? 'System', heldOverrideMgr?.role ?? 'SYSTEM', 'UDHAAR_LIMIT_OVERRIDE', tenderPlan.udhaarOverrideAudit, 'WARNING');
    }
    tenderPlan.commit();

    order.discountPaisa = effectiveDiscount;
    order.discountPercentBps =
      validatedDiscountPercentBps(bodyDiscountPercentBps, checkoutDiscount, order.subtotalPaisa) ??
      (typeof bodyDiscountPaisa === 'number' ? undefined : order.discountPercentBps);
    order.serviceChargePaisa = effServiceChargePaisa || undefined;
    order.serviceChargeBps = serviceBpsFor(effServiceChargePaisa, netSubtotal);
    order.taxExempt = effTaxExempt || undefined;
    if (appliedLoyalty > 0) order.loyaltyRedeemedPaisa = (order.loyaltyRedeemedPaisa || 0) + appliedLoyalty;
    order.customerId = effCustomerId;
    order.corporateId = effCorporateId;
    order.corporateEmployeeId = corporateEmployeeId;
    order.taxPaisa = taxPaisa;
    order.cashTaxPaisa = heldCashTaxPaisa;
    order.digitalTaxPaisa = heldDigitalTaxPaisa;
    order.tenderTaxAllocations = heldTaxAllocs;
    order.taxRateLabel = taxRateLabel;
    order.tipPaisa = effTipPaisa;
    order.totalPaisa = totalPaisa;
    order.roundOffPaisa = heldRoundOffPaisa || undefined;
    order.tenders = stampTenderBankAccounts(tenders).map((t, idx) => {
      const alloc = heldTaxAllocs.find((a) => a.tenderLineId === t.id) || heldTaxAllocs[idx];
      return alloc
        ? {
            ...t,
            taxRateBps: alloc.taxRateBps,
            taxableBasePaisa: alloc.taxableBasePaisa,
            taxPaisa: alloc.taxPaisa,
            taxLiabilityAccount: alloc.taxLiabilityAccount,
          }
        : t;
    });
    order.changeDuePaisa = Math.max(0, paidSum - totalPaisa);
    order.status = 'PAID';
    order.paidAt = new Date().toISOString();
    const heldFiscal = resolveFiscalStamp(order.orderNumber.replace('#', ''));
    order.fiscalInvoiceNo = heldFiscal.fiscalInvoiceNo;
    order.fiscalProvider = heldFiscal.fiscalProvider;
    enqueueFiscalSync(order, heldFiscal.fiscalModuleId);

    if (wasHeld) {
      depleteOrderInventory(order.items, order.channel, order.orderNumber, false);
    }

    if (order.tableId) {
      const tbl = db.tables.find((t) => t.id === order.tableId);
      if (tbl) {
        tbl.status = 'FREE';
        tbl.activeOrderId = undefined;
        tbl.billPaisa = undefined;
        tbl.guestsCount = undefined;
        tbl.occupiedSeatNos = undefined;
        tbl.seatedMinutes = undefined;
        tbl.qrApprovalPending = false;
      }
    }

    const journalLines: JournalEntry['lines'] = [];
    let rem = totalPaisa;
    for (const t of order.tenders) {
      const applied = Math.min(t.amountPaisa, rem);
      if (applied <= 0) continue;
      rem -= applied;
      if (t.method === 'CASH') {
        journalLines.push({ accountCode: '1001', accountName: 'Cash in Till Drawer', debitPaisa: applied, creditPaisa: 0 });
      } else if (t.method === 'UDHAAR' || t.method === 'CORPORATE_KHATA') {
        journalLines.push({ accountCode: '1101', accountName: 'Accounts Receivable (Khata)', debitPaisa: applied, creditPaisa: 0 });
      } else if (t.method === 'GIFT_CARD') {
        journalLines.push({ accountCode: '2305', accountName: 'Gift Card Liability Redeemed', debitPaisa: applied, creditPaisa: 0 });
      } else {
        journalLines.push(tenderJournalLine(t, applied));
      }
    }
    journalLines.push({
      accountCode: '4001',
      accountName: 'Food & Beverage Revenue',
      debitPaisa: 0,
      creditPaisa: netSubtotal + effServiceChargePaisa + order.deliveryFeePaisa + effTipPaisa,
    });
    if (zatcaActiveHeld && taxPaisa > 0) {
      journalLines.push({ accountCode: '2201', accountName: 'ZATCA Output Tax Payable', debitPaisa: 0, creditPaisa: taxPaisa });
    } else {
      if (heldCashTaxPaisa > 0) {
        journalLines.push({ accountCode: '2210-CASH', accountName: 'Output Tax Payable (Cash)', debitPaisa: 0, creditPaisa: heldCashTaxPaisa });
      }
      if (heldDigitalTaxPaisa > 0) {
        journalLines.push({ accountCode: '2210-DIGITAL', accountName: 'Output Tax Payable (Digital)', debitPaisa: 0, creditPaisa: heldDigitalTaxPaisa });
      }
    }
    if (totalPaisa > 0) {
      addBalancedJournal(`ORD-${order.orderNumber}`, 'Core POS Settlement', `Settled ${order.orderNumber} (${taxRateLabel})`, journalLines);
    } else {
      addAudit(getCurrentUser()?.name || 'Till', getCurrentUser()?.role || 'CASHIER', 'COMPLIMENTARY_ORDER', `Order ${order.orderNumber} closed complimentary (100% discount, Rs 0 payable).`, 'WARNING');
    }
    postOrderRecipeCogsToGl(order.orderNumber, order.channel, order.items);

    const custForLoyalty = effCustomerId ? db.customers.find((c) => c.id === effCustomerId) : undefined;
    if (custForLoyalty && (isModuleActive('E-07') || order.channel === 'WEBSTORE' || order.channel === 'QR_GUEST')) {
      const earned = Math.round(netSubtotal * 0.05);
      if (earned > 0) custForLoyalty.loyaltyCashbackPaisa += earned;
    }
    if (effTipPaisa > 0 && isModuleActive('E-07')) {
      const eligibleStaff = db.staff.filter((s) => s.baseSalaryPaisa > 0);
      if (eligibleStaff.length > 0) {
        const share = Math.floor(effTipPaisa / eligibleStaff.length);
        let remTip = effTipPaisa - share * eligibleStaff.length;
        for (const st of eligibleStaff) {
          const extra = remTip > 0 ? 1 : 0;
          if (remTip > 0) remTip--;
          st.tipPoolPaisa += share + extra;
        }
      }
    }

    voidDuplicateOpenOrders(order, getCurrentUser()?.name || 'Till', getCurrentUser()?.role || 'CASHIER');
    markDiscountApprovalUsed(mobilePayDiscount.approval, order.id);
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('ORDER_PAID_HELD'));
    res.json({ order, context: getPublicContext() });
  });

  // Queue a paid bill's receipt on the cashier Print Station (POS receipt
  // printer). Deduped per order so a double tap never prints twice; a
  // FAILED job may be re-queued.
  app.post('/api/v1/orders/:id/queue-receipt-print', tillRoles, async (req, res) => {
    const order = db.orders.find((o) => o.id === req.params.id);
    if (!order) {
      res.status(404).json({ error: 'ORDER_NOT_FOUND' });
      return;
    }
    if (order.status !== 'PAID') {
      res.status(409).json({ error: 'ORDER_NOT_PAID', message: `Order ${order.orderNumber} is ${order.status}; receipt prints after payment.` });
      return;
    }
    if (!Array.isArray(db.kotPrintJobs)) db.kotPrintJobs = [];
    const dedupeKey = `${order.id}:receipt:${order.orderNumber}`;
    const existing = db.kotPrintJobs.find((j) => j.dedupeKey === dedupeKey && j.status !== 'FAILED' && j.status !== 'CANCELLED');
    if (existing) {
      res.json({ job: existing, duplicate: true });
      return;
    }
    const now = new Date().toISOString();
    const job: KotPrintJob = {
      id: `rpj-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      kind: 'RECEIPT',
      receiptOrder: JSON.parse(JSON.stringify(order)),
      dedupeKey,
      orderId: order.id,
      orderNumber: order.orderNumber,
      kitchenId: 'receipt',
      kitchenName: 'POS Receipt',
      printerId: db.enterpriseProfile?.printRouting?.receiptPrinterId,
      channel: order.channel,
      tableName: order.tableName,
      waiterOrCashier: getCurrentUser()?.name ?? 'System',
      items: order.items,
      branchName: db.branchName,
      status: 'QUEUED',
      attempts: 0,
      createdAt: now,
      updatedAt: now,
    };
    db.kotPrintJobs.push(job);
    if (db.kotPrintJobs.length > 300) db.kotPrintJobs = db.kotPrintJobs.slice(-300);
    // P02: receipt bhi desktop app ki durable queue mein (ek malik).
    try {
      const payload = buildReceiptEscPos(order, db.branchName, db.enterpriseProfile?.legalName || db.branchName);
      if (payload) {
        enqueueDesktopOwnerJob({
          tenantId: getActiveTenantId(),
          documentType: 'BILL',
          sourceId: dedupeKey,
          payload,
          totalPaisa: order.totalPaisa,
        });
      }
    } catch {
      // Mirror fail ho to asal queue job mehfooz hai.
    }
    addAudit(getCurrentUser()?.name || 'Till', getCurrentUser()?.role || 'CASHIER', 'RECEIPT_PRINT_QUEUED', `Receipt for ${order.orderNumber} queued on Print Station.`, 'INFO');
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('RECEIPT_PRINT_QUEUED'));
    res.json({ job });
  });

  // Duplicate-bill cleanup: one canonical bill survives (earliest PAID),
  // identical held/paid copies are voided with audit + GL reversal so the
  // same bill never counts or prints twice.
  app.post('/api/v1/orders/dedupe-cleanup', requireRoles('MANAGER', 'OWNER', 'PLATFORM_ADMIN'), async (req, res) => {
    const sig = (o: any) => [o.tableId || '', o.channel, o.totalPaisa,
      (o.items || []).map((i: any) => `${i.itemId}:${i.qty}:${i.unitPricePaisa}`).sort().join('|')].join('::');
    const groups = new Map<string, any[]>();
    for (const o of db.orders) {
      if (!['HELD', 'FIRED', 'PAID'].includes(o.status)) continue;
      const k = sig(o);
      groups.set(k, [...(groups.get(k) || []), o]);
    }
    const voided: string[] = [];
    const kept: string[] = [];
    for (const group of groups.values()) {
      if (group.length < 2 || !group.some((o) => o.status === 'PAID')) continue;
      const sorted = [...group].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
      const canonical = sorted.find((o) => o.status === 'PAID')!;
      kept.push(canonical.orderNumber);
      for (const dup of sorted) {
        if (dup.id === canonical.id) continue;
        const wasPaid = dup.status === 'PAID';
        dup.status = 'VOIDED';
        dup.voidReason = `Duplicate of ${canonical.orderNumber} (same bill) — dedupe cleanup`;
        dup.voidReasonCode = 'DUPLICATE';
        db.kdsTickets = db.kdsTickets.filter((k) => k.orderId !== dup.id);
        // Voided duplicate: cancel its pending fiscal sync entry.
        if (Array.isArray(db.fiscalOutbox)) {
          db.fiscalOutbox = db.fiscalOutbox.filter((f) => f.orderId !== dup.id || f.status === 'SYNCED');
        }
        if (dup.tableId) {
          const tbl = db.tables.find((t) => t.id === dup.tableId);
          if (tbl && tbl.activeOrderId === dup.id) {
            tbl.status = 'FREE'; tbl.activeOrderId = undefined; tbl.billPaisa = undefined;
            tbl.guestsCount = undefined; tbl.occupiedSeatNos = undefined; tbl.seatedMinutes = undefined;
          }
        }
        if (wasPaid) {
          try {
            const tid = getActiveTenantId();
            const glState = getGlAccountingState(tid);
            for (const orig of glState.entries.filter((e) => e.status === 'POSTED' && !e.reversedById &&
              (e.ref === `ORD-${dup.orderNumber}` || e.ref === `COGS-${dup.orderNumber}`))) {
              reverseGlJournal(tid, orig.id, getCurrentUser()?.name || 'Manager',
                `Duplicate ${dup.orderNumber} voided, canonical ${canonical.orderNumber}`);
            }
            db.journals = db.journals.filter((j) => j.ref !== `ORD-${dup.orderNumber}`);
          } catch (glErr) {
            recordGlPostingFailure(getActiveTenantId(), {
              ref: `VOID-${dup.orderNumber}`, sourceModule: 'DuplicateCleanup',
              sourceDocId: dup.id,
              errorMessage: glErr instanceof Error ? glErr.message : String(glErr),
            });
          }
        }
        voided.push(dup.orderNumber);
        addAudit(getCurrentUser()?.name || 'Manager', getCurrentUser()?.role || 'MANAGER',
          'DUPLICATE_ORDER_VOIDED',
          `${dup.orderNumber} voided as duplicate of canonical paid ${canonical.orderNumber} (Rs ${Math.round(dup.totalPaisa / 100)}).`,
          'WARNING');
      }
    }
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('DUPLICATE_CLEANUP'));
    res.json({ kept, voided, context: getPublicContext() });
  });

  // Clear a parked (HELD, not yet fired to kitchen) order in one tap.
  // FIRED orders already reached the kitchen, so they still go through
  // the Manager-PIN Void path — never a silent clear.
  app.post('/api/v1/orders/:id/clear-parked', tillRoles, async (req, res) => {
    const order = db.orders.find((o) => o.id === req.params.id);
    if (!order) { res.status(404).json({ error: 'ORDER_NOT_FOUND', message: 'Order not found.' }); return; }
    const confirmFiredClear = Boolean((req.body as { confirmFiredClear?: boolean })?.confirmFiredClear);
    if (order.status === 'FIRED' && !confirmFiredClear) {
      res.status(409).json({ error: 'ORDER_ALREADY_FIRED', needsConfirm: true, message: 'This order already went to the kitchen. Confirm to clear it.' });
      return;
    }
    if (order.status !== 'HELD' && order.status !== 'FIRED') {
      res.status(409).json({ error: 'ORDER_NOT_PARKED', message: `Order is ${order.status}, not parked.` });
      return;
    }
    const wasFiredClear = order.status === 'FIRED';
    order.status = 'VOIDED';
    order.voidReason = wasFiredClear ? 'Fired order cleared (confirmed)' : 'Parked order cleared';
    order.voidReasonCode = 'PARKED_CLEARED';
    db.kdsTickets = db.kdsTickets.filter((k) => k.orderId !== order.id);
    if (Array.isArray(db.fiscalOutbox)) {
      db.fiscalOutbox = db.fiscalOutbox.filter((f) => f.orderId !== order.id || f.status === 'SYNCED');
    }
    if (order.tableId) {
      const tbl = db.tables.find((t) => t.id === order.tableId);
      if (tbl && tbl.activeOrderId === order.id) {
        tbl.status = 'FREE'; tbl.activeOrderId = undefined; tbl.billPaisa = undefined;
        tbl.guestsCount = undefined; tbl.occupiedSeatNos = undefined;
      }
    }
    addAudit(getCurrentUser()?.name || 'Till', getCurrentUser()?.role || 'CASHIER', wasFiredClear ? 'FIRED_ORDER_CLEARED' : 'PARKED_ORDER_CLEARED', `${wasFiredClear ? 'Fired' : 'Parked'} order ${order.orderNumber} (Rs ${Math.round(order.totalPaisa / 100)}) cleared from Open/Parked.`, 'WARNING');
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('PARKED_ORDER_CLEARED'));
    res.json({ order, context: getPublicContext() });
  });

  app.post('/api/v1/orders/:id/void', tillRoles, async (req, res) => {
    const { managerPin, reasonCode, reason, ownerSessionConfirmed } = req.body as {
      managerPin?: string;
      reasonCode?: string;
      reason?: string;
      ownerSessionConfirmed?: boolean;
    };
    const mgr = verifyManagerOrOwnerPin(managerPin);
    const supervisorSigner = !mgr ? verifyApprovalPin(managerPin) : null;
    // GM signed in on the mobile app approves as GM (owner-set GM cap
    // below); web GM sessions keep the previous behaviour.
    const gmMobileSession =
      !mgr && isMobileRequest(req) && Boolean(ownerSessionConfirmed) && getCurrentUser()?.role === 'GM'
        ? (getCurrentUser() as StaffMember)
        : null;
    const voidSigner = mgr || gmMobileSession || (supervisorSigner?.role === 'SUPERVISOR' ? supervisorSigner : null);
    const authResult = verifyVoidAuthorization({
      actorRole: getCurrentUser()?.role,
      actorName: getCurrentUser()?.name,
      ownerSessionConfirmed: Boolean(ownerSessionConfirmed),
      managerPinSigner: voidSigner ? { name: voidSigner.name, role: voidSigner.role } : null,
      reasonCode,
      reason,
    });
    if (!authResult.ok) {
      res.status(authResult.status).json({ error: authResult.error, message: authResult.message });
      return;
    }
    const order = db.orders.find((o) => o.id === req.params.id);
    if (!order) {
      res.status(404).json({ error: 'ORDER_NOT_FOUND' });
      return;
    }
    // RBAC 2026-12-20: Supervisor approval covers open (sent-KOT) bills up
    // to the owner-set supervisor void limit (default Rs 500); anything
    // larger or already settled needs Manager/GM/Owner. The manager void
    // cap is owner-set too and enforced on mobile requests only, so the
    // web void flow is unchanged. Owner void approval is unlimited.
    const approvalLimits = currentDiscountApprovalLimits();
    if (
      voidSigner?.role === 'SUPERVISOR' &&
      (order.totalPaisa > (approvalLimits.voidSupervisorPaisa ?? SUPERVISOR_VOID_LIMIT_PAISA) ||
        order.status === 'PAID' ||
        order.status === 'REFUNDED')
    ) {
      res.status(403).json({
        error: 'VOID_APPROVAL_LIMIT',
        message: `Supervisor can approve voiding an open bill up to Rs ${Math.round((approvalLimits.voidSupervisorPaisa ?? SUPERVISOR_VOID_LIMIT_PAISA) / 100).toLocaleString('en-PK')}. This void needs a Manager, GM, or Owner PIN.`,
      });
      return;
    }
    if (
      mobileApprovalCapExceeded(req, voidSigner?.role, approvalLimits.voidManagerPaisa, approvalLimits.voidGmPaisa, order.totalPaisa)
    ) {
      const capPaisa = voidSigner?.role === 'GM' ? approvalLimits.voidGmPaisa : approvalLimits.voidManagerPaisa;
      res.status(403).json({
        error: 'VOID_APPROVAL_LIMIT',
        message: `${voidSigner?.role === 'GM' ? 'GM' : 'Manager'} can approve voiding a bill up to Rs ${Math.round((capPaisa as number) / 100).toLocaleString('en-PK')} in the mobile app. This void needs a higher approver PIN.`,
      });
      return;
    }
    order.status = 'VOIDED';
    order.voidReason = authResult.reasonLabel;
    // GL-2: Reverse any posted revenue & COGS journals for this voided order
    try {
      const tid = getActiveTenantId();
      const glState = getGlAccountingState(tid);
      const postedForOrder = glState.entries.filter(
        (e) =>
          e.status === 'POSTED' &&
          !e.reversedById &&
          (e.ref === `ORD-${order.orderNumber}` || e.ref === `COGS-${order.orderNumber}`)
      );
      for (const orig of postedForOrder) {
        reverseGlJournal(
          tid,
          orig.id,
          authResult.authorizedByName || 'Manager',
          `Order ${order.orderNumber} voided: ${authResult.reasonLabel}`
        );
      }
    } catch (glErr) {
      recordGlPostingFailure(getActiveTenantId(), {
        ref: `VOID-${order.orderNumber}`,
        sourceModule: 'OrderVoidReversal',
        sourceDocId: order.id,
        errorMessage: glErr instanceof Error ? glErr.message : String(glErr),
      });
    }
    order.voidReasonCode = authResult.reasonCode;
    order.voidAuthMode = authResult.authMode;
    db.kdsTickets = db.kdsTickets.filter((k) => k.orderId !== order.id);
    if (Array.isArray(db.fiscalOutbox)) {
      db.fiscalOutbox = db.fiscalOutbox.filter((f) => f.orderId !== order.id || f.status === 'SYNCED');
    }
    if (order.tableId) {
      const tbl = db.tables.find((t) => t.id === order.tableId);
      if (tbl) {
        tbl.status = 'FREE';
        tbl.activeOrderId = undefined;
        tbl.billPaisa = undefined;
      }
    }
    const dual = buildDualActorAuditMeta({
      requester: getCurrentUser(),
      approver: voidSigner || { name: authResult.authorizedByName, role: authResult.authorizedByRole },
      overrideType: 'ORDER_VOID',
    });
    addAudit(
      authResult.authorizedByName,
      authResult.authorizedByRole,
      'ORDER_VOIDED',
      `Order ${order.orderNumber} (Rs ${Math.round(order.totalPaisa / 100)}) voided via ${authResult.authMode} [${authResult.reasonCode}]: ${order.voidReason} (Requested by ${dual.requestedByName}, Approved by ${dual.approvedByName})`,
      order.totalPaisa >= 150000 ? 'CRITICAL' : 'WARNING',
      `CAM-01-${new Date().toTimeString().slice(0, 8)}`,
      dual
    );
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('ORDER_VOIDED'));
    res.json(getPublicContext());
  });

  app.post('/api/v1/orders/:id/amend', (req, res) => {
    const order = db.orders.find((o) => o.id === req.params.id);
    if (!order || order.status === 'VOIDED' || order.status === 'PAID') {
      res.status(404).json({ error: 'ORDER_NOT_AMENDABLE', message: 'Only HELD or FIRED kitchen orders can be amended.' });
      return;
    }
    const { lineId, newNote } = req.body as { lineId?: string; newNote?: string };
    // RBAC 2026-12-20: amend never applied a discount; a mobile request that
    // carries one must still present its PIN approval. Web is unchanged.
    const amendBody = (req.body || {}) as { discountPercentBps?: number; discountPaisa?: number };
    const mobileAmendDiscount = checkMobileDiscountApproval(req, {
      discountPercentBps: amendBody.discountPercentBps,
      discountPaisa: amendBody.discountPaisa,
    });
    if (!mobileAmendDiscount.ok) {
      res.status(mobileAmendDiscount.status).json({ error: mobileAmendDiscount.error, message: mobileAmendDiscount.message });
      return;
    }
    const line = (lineId ? order.items.find((i) => i.lineId === lineId) : order.items[0]) ?? order.items[0];
    if (!line) {
      res.status(400).json({ error: 'NO_ITEM_LINE' });
      return;
    }
    const prevLabel = line.modifiers.map((m) => m.label).join(' + ') || 'Regular Spec';
    const nextLabel = (newNote || 'TEZ MIRCH + EXTRA GARLIC').toUpperCase();
    line.modifiedDiff = {
      previousLabel: prevLabel,
      newLabel: nextLabel,
      acknowledged: false,
    };
    const kds = db.kdsTickets.find((k) => k.orderId === order.id);
    if (kds) {
      kds.status = 'ACTIVE';
      const kLine = kds.items.find((i) => i.lineId === line.lineId);
      if (kLine) {
        kLine.modifiedDiff = { ...line.modifiedDiff };
      }
    }
    addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'ORDER_AMENDED_KDS_DIFF', `Amended ${order.orderNumber} (${line.name}): ${prevLabel} -> ${nextLabel}.`);
    markDiscountApprovalUsed(mobileAmendDiscount.approval, order.id);
    saveDb();
    res.json({ order, context: getPublicContext() });
  });

  app.post('/api/v1/orders/:id/refund', tillRoles, async (req, res) => {
    const { managerPin, reason, ownerSessionConfirmed, lineItems } = req.body as {
      managerPin?: string;
      reason?: string;
      ownerSessionConfirmed?: boolean;
      lineItems?: Array<{ lineId: string; qty: number }>;
    };
    const currentActor = getCurrentUser();
    const isOwnerSession =
      Boolean(ownerSessionConfirmed) &&
      (currentActor?.role === 'OWNER' || currentActor?.role === 'MANAGER' || currentActor?.role === 'PLATFORM_ADMIN' ||
        (isMobileRequest(req) && currentActor?.role === 'GM'));
    const mgr = verifyManagerOrOwnerPin(managerPin);
    if (!mgr && !isOwnerSession) {
      res.status(401).json({ error: 'INVALID_MANAGER_PIN', message: 'Valid Manager/Owner session or staff PIN required to issue a refund.' });
      return;
    }
    const approverName = mgr?.name ?? currentActor?.name ?? 'System';
    const approverRole = mgr?.role ?? currentActor?.role ?? 'MANAGER';

    const order = db.orders.find((o) => o.id === req.params.id);
    if (!order) {
      res.status(404).json({ error: 'ORDER_NOT_FOUND', message: 'Order not found.' });
      return;
    }
    if (order.status !== 'PAID') {
      res.status(409).json({
        error: 'REFUND_NOT_ELIGIBLE',
        message: `Order ${order.orderNumber} is ${order.status} and cannot be refunded (idempotent guard).`,
      });
      return;
    }

    const origNetBase = Math.max(0, order.subtotalPaisa - order.discountPaisa);
    const origAllocs =
      order.tenderTaxAllocations && order.tenderTaxAllocations.length > 0
        ? order.tenderTaxAllocations
        : computeDualTax(
            origNetBase,
            order.tenders,
            isModuleActive('P-01') || isModuleActive('P-02') || isModuleActive('P-03'),
            isModuleActive('P-09'),
            Boolean(order.taxExempt),
            db.taxConfig
          ).allocations;

    const isPartialRequest = Array.isArray(lineItems) && lineItems.length > 0;
    const prevRefundedByLine = order.refundedLineQuantities || {};
    let refundBasePaisa = origNetBase;
    let refundNonTaxExtras = (order.serviceChargePaisa || 0) + order.deliveryFeePaisa + order.tipPaisa;
    const newlyRefundedQty: Record<string, number> = { ...prevRefundedByLine };

    if (isPartialRequest) {
      let partialLineGross = 0;
      for (const reqLine of lineItems!) {
        const line = order.items.find((i) => i.lineId === reqLine.lineId);
        if (!line) {
          res.status(400).json({ error: 'INVALID_REFUND_LINE', message: `Line ${reqLine.lineId} does not exist on order ${order.orderNumber}.` });
          return;
        }
        const already = prevRefundedByLine[line.lineId] || 0;
        const remainingQty = Math.max(0, line.qty - already);
        const qtyToRefund = Math.floor(Number(reqLine.qty) || 0);
        if (qtyToRefund <= 0 || qtyToRefund > remainingQty) {
          res.status(400).json({
            error: 'INVALID_REFUND_QTY',
            message: `Cannot refund ${qtyToRefund}x ${line.name} (only ${remainingQty} refundable remaining).`,
          });
          return;
        }
        const perUnitNet = Math.round((line.unitPricePaisa * line.qty - (line.discountPaisa || 0)) / line.qty);
        partialLineGross += perUnitNet * qtyToRefund;
        newlyRefundedQty[line.lineId] = already + qtyToRefund;
      }
      if (partialLineGross <= 0) {
        res.status(400).json({ error: 'EMPTY_PARTIAL_REFUND', message: 'Select at least one item quantity to refund.' });
        return;
      }
      const orderDiscountRatio = order.subtotalPaisa > 0 ? order.discountPaisa / order.subtotalPaisa : 0;
      refundBasePaisa = Math.min(origNetBase, Math.max(0, Math.round(partialLineGross * (1 - orderDiscountRatio))));
      refundNonTaxExtras = 0;
    }

    const { cashTaxReversalPaisa, digitalTaxReversalPaisa, totalTaxReversalPaisa } = computeRefundTaxReversal(
      origAllocs,
      refundBasePaisa
    );
    const refundTotalPaisa = refundBasePaisa + refundNonTaxExtras + totalTaxReversalPaisa;
    const alreadyRefundedTotal = order.refundedTotalPaisa || 0;
    const cappedRefundTotal = Math.min(Math.max(0, order.totalPaisa - alreadyRefundedTotal), refundTotalPaisa);
    if (cappedRefundTotal <= 0) {
      res.status(409).json({ error: 'ALREADY_FULLY_REFUNDED', message: `Order ${order.orderNumber} has no remaining refundable balance.` });
      return;
    }

    const allLinesExhausted =
      !isPartialRequest ||
      order.items.every((it) => (newlyRefundedQty[it.lineId] || 0) >= it.qty) ||
      alreadyRefundedTotal + cappedRefundTotal >= order.totalPaisa;

    // Owner-set manager/GM refund caps (mobile requests only; web
    // unchanged, owner approval unlimited, 0 = unlimited). The approver is
    // the PIN signer, or the signed-in approver on a session approval.
    const refundLimits = currentDiscountApprovalLimits();
    const refundApproverRole = mgr?.role ?? (isOwnerSession ? currentActor?.role : undefined);
    if (mobileApprovalCapExceeded(req, refundApproverRole, refundLimits.refundManagerPaisa, refundLimits.refundGmPaisa, cappedRefundTotal)) {
      const capPaisa = refundApproverRole === 'GM' ? refundLimits.refundGmPaisa : refundLimits.refundManagerPaisa;
      res.status(403).json({
        error: 'REFUND_APPROVAL_LIMIT',
        message: `${refundApproverRole === 'GM' ? 'GM' : 'Manager'} can approve a refund up to Rs ${Math.round((capPaisa as number) / 100).toLocaleString('en-PK')} in the mobile app. This refund needs a higher approver PIN.`,
      });
      return;
    }

    const refundReason = reason?.trim() || (allLinesExhausted ? 'Manager Approved Full Refund' : 'Manager Approved Partial Line Refund');
    order.refundedLineQuantities = newlyRefundedQty;
    order.refundedTotalPaisa = alreadyRefundedTotal + cappedRefundTotal;
    order.refundReason = refundReason;
    order.refundedAt = new Date().toISOString();
    if (allLinesExhausted) {
      order.status = 'REFUNDED';
    }

    // Proportionally reverse tenders up to cappedRefundTotal
    let remTenderRev = cappedRefundTotal;
    const revLines: JournalEntry['lines'] = [];
    const revTaxCash = Math.min(cashTaxReversalPaisa, cappedRefundTotal);
    const revTaxDigital = Math.min(digitalTaxReversalPaisa, Math.max(0, cappedRefundTotal - revTaxCash));
    const revNetSales = Math.max(0, cappedRefundTotal - revTaxCash - revTaxDigital);

    if (revNetSales > 0) {
      revLines.push({ accountCode: '4001', accountName: 'Sales Returns & Refunds (Reversal)', debitPaisa: revNetSales, creditPaisa: 0 });
    }
    if (revTaxCash > 0) {
      revLines.push({
        accountCode: isModuleActive('P-09') ? '2201' : '2210-CASH',
        accountName: isModuleActive('P-09') ? 'ZATCA Output Tax Reversed' : 'Output Tax Reversed (Cash)',
        debitPaisa: revTaxCash,
        creditPaisa: 0,
      });
    }
    if (revTaxDigital > 0) {
      revLines.push({
        accountCode: '2210-DIGITAL',
        accountName: 'Output Tax Reversed (Digital)',
        debitPaisa: revTaxDigital,
        creditPaisa: 0,
      });
    }

    for (const t of order.tenders) {
      const applied = Math.min(t.amountPaisa, remTenderRev);
      if (applied <= 0) continue;
      remTenderRev -= applied;
      if (t.method === 'CASH') {
        revLines.push({ accountCode: '1001', accountName: 'Cash Refunded from Drawer', debitPaisa: 0, creditPaisa: applied });
      } else if (t.method === 'UDHAAR') {
        if (order.customerId) {
          const cust = db.customers.find((c) => c.id === order.customerId);
          if (cust) cust.currentDuePaisa = Math.max(0, cust.currentDuePaisa - applied);
        }
        revLines.push({ accountCode: '1101', accountName: 'Accounts Receivable Reversed', debitPaisa: 0, creditPaisa: applied });
      } else if (t.method === 'CORPORATE_KHATA') {
        if (order.corporateId) {
          const corp = db.corporates.find((c) => c.id === order.corporateId);
          if (corp) corp.unbilledBalancePaisa = Math.max(0, corp.unbilledBalancePaisa - applied);
        }
        revLines.push({ accountCode: '1101', accountName: 'Corporate Receivable Reversed', debitPaisa: 0, creditPaisa: applied });
      } else if (t.method === 'GIFT_CARD') {
        const gc = db.giftCards.find((g) => g.code.toUpperCase() === parseGiftCardReference(t.reference).code);
        if (gc) gc.balancePaisa += applied;
        revLines.push({ accountCode: '2305', accountName: 'Gift Card Liability Restored', debitPaisa: 0, creditPaisa: applied });
      } else {
        revLines.push({ accountCode: '1020', accountName: `${t.method} Idempotent Refund Clearing`, debitPaisa: 0, creditPaisa: applied });
      }
    }
    if (remTenderRev > 0) {
      revLines.push({ accountCode: '1001', accountName: 'Cash Refunded from Drawer', debitPaisa: 0, creditPaisa: remTenderRev });
    }

    addBalancedJournal(
      `RFD-${order.orderNumber}${allLinesExhausted ? '' : '-P'}`,
      'Core Refunds + Dual-Tax Reversal',
      `${allLinesExhausted ? 'Full' : 'Partial'} Refund for ${order.orderNumber}: ${refundReason}`,
      revLines
    );

    addAudit(
      approverName,
      approverRole,
      allLinesExhausted ? 'ORDER_REFUNDED' : 'ORDER_PARTIAL_REFUND',
      `Refunded ${order.orderNumber} (Rs ${(cappedRefundTotal / 100).toFixed(2)} incl. Cash Tax Rs ${(revTaxCash / 100).toFixed(2)} / Digital Tax Rs ${(revTaxDigital / 100).toFixed(2)}): ${refundReason}`,
      'CRITICAL',
      `CAM-01-${new Date().toTimeString().slice(0, 8)}`
    );
    if (allLinesExhausted) voidDuplicateOpenOrders(order, approverName, approverRole);
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('ORDER_REFUNDED'));
    res.json({
      order,
      refundSummary: {
        partial: !allLinesExhausted,
        refundedTotalPaisa: cappedRefundTotal,
        cashTaxReversalPaisa: revTaxCash,
        digitalTaxReversalPaisa: revTaxDigital,
      },
      context: getPublicContext(),
    });
  });

  // 6. Split Check, Table Transfer & Check Merge (M-02 / M-03)
  app.post('/api/v1/orders/:id/reprint', async (req, res) => {
    const ord = db.orders.find((o) => o.id === req.params.id);
    if (!ord) {
      res.status(404).json({ error: 'ORDER_NOT_FOUND', message: 'Order not found.' });
      return;
    }
    const actorName = getCurrentUser()?.name ?? 'System';
    const reprintMeta = recordReceiptReprint(ord, actorName);
    addAudit(
      actorName,
      getCurrentUser()?.role ?? 'SYSTEM',
      'RECEIPT_REPRINTED',
      `Duplicate receipt #${reprintMeta.copyNumber} reprinted for order ${ord.orderNumber} (no financial reposting).`,
      'INFO'
    );
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('RECEIPT_REPRINTED'));
    res.json({ reprint: reprintMeta, order: ord, context: getPublicContext() });
  });

  app.post('/api/v1/orders/:id/split', requireModule('M-03'), (req, res) => {
    const order = db.orders.find((o) => o.id === req.params.id);
    if (!order) {
      res.status(404).json({ error: 'ORDER_NOT_FOUND' });
      return;
    }
    const { mode, guestCount = 2 } = req.body as { mode: 'by_item' | 'by_seat' | 'n_way'; guestCount?: number };
    if (mode === 'n_way') {
      const shares = splitNWayPaisa(order.subtotalPaisa, guestCount);
      res.json({ mode, shares });
      return;
    }
    res.json({ mode, items: order.items });
  });

  // C4 asal split: shares final payable (totalPaisa) par bante hain, har
  // hissa alag pay hota hai. Sab pay hon to order PAID + journal ek dafa.
  app.post('/api/v1/orders/:id/split-shares', requireModule('M-03'), async (req, res) => {
    const order = db.orders.find((o) => o.id === req.params.id);
    if (!order) { res.status(404).json({ error: 'ORDER_NOT_FOUND' }); return; }
    if (order.status === 'PAID' || order.status === 'VOIDED' || order.status === 'REFUNDED') {
      res.status(409).json({ error: 'ORDER_NOT_SPLITTABLE', message: `Order ${order.orderNumber} is already ${order.status}.` });
      return;
    }
    const guestCount = Math.max(2, Math.min(12, Math.floor(Number(req.body?.guestCount) || 2)));
    const existing = order.splitShares || [];
    const paidExisting = existing.filter((sh) => sh.status === 'PAID');
    if (paidExisting.length > 0) {
      if (existing.length === guestCount) {
        res.json({ splitShares: existing, order, context: getPublicContext() });
        return;
      }
      res.status(409).json({ error: 'SPLIT_IN_PROGRESS', message: 'Some split shares are already paid. Pay the remaining shares; the split cannot be changed now.' });
      return;
    }
    if (!(order.totalPaisa > 0)) {
      res.status(409).json({ error: 'ORDER_NOT_SPLITTABLE', message: 'A zero-value bill cannot be split.' });
      return;
    }
    const amounts = splitNWayPaisa(order.totalPaisa, guestCount);
    order.splitShares = amounts.map((amountPaisa, idx) => ({
      id: `share-${idx + 1}`,
      label: `Guest ${idx + 1}`,
      amountPaisa,
      status: 'UNPAID' as const,
    }));
    order.splitPaidPaisa = 0;
    addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'ORDER_SPLIT_CREATED',
      `Split ${order.orderNumber} into ${guestCount} shares of final payable.`);
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('ORDER_SPLIT_CREATED'));
    res.json({ splitShares: order.splitShares, order, context: getPublicContext() });
  });

  app.post('/api/v1/orders/:id/split-shares/cancel', requireModule('M-03'), async (req, res) => {
    const order = db.orders.find((o) => o.id === req.params.id);
    if (!order) { res.status(404).json({ error: 'ORDER_NOT_FOUND' }); return; }
    if ((order.splitShares || []).some((sh) => sh.status === 'PAID')) {
      res.status(409).json({ error: 'SPLIT_IN_PROGRESS', message: 'Paid split shares exist; the split cannot be cancelled.' });
      return;
    }
    order.splitShares = undefined;
    order.splitPaidPaisa = undefined;
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('ORDER_SPLIT_CANCELLED'));
    res.json({ order, context: getPublicContext() });
  });

  app.post('/api/v1/orders/:id/split-shares/:shareId/pay', requireModule('M-03'), async (req, res) => {
    const order = db.orders.find((o) => o.id === req.params.id);
    if (!order) { res.status(404).json({ error: 'ORDER_NOT_FOUND' }); return; }
    const share = (order.splitShares || []).find((sh) => sh.id === req.params.shareId);
    if (!share) { res.status(404).json({ error: 'SPLIT_SHARE_NOT_FOUND', message: 'Create the split shares first.' }); return; }
    if (share.status === 'PAID') {
      res.json({ order, splitShares: order.splitShares, duplicate: true, idempotentHit: true, context: getPublicContext() });
      return;
    }
    if (order.status === 'PAID' || order.status === 'VOIDED' || order.status === 'REFUNDED') {
      res.status(409).json({ error: 'ORDER_NOT_PAYABLE', message: `Order ${order.orderNumber} is already ${order.status}.` });
      return;
    }
    const tenders = (req.body?.tenders || []) as TenderLine[];
    const managerPin = req.body?.managerPin as string | undefined;
    const overrideMgr = verifyManagerOrOwnerPin(managerPin);
    if (khataOverrideCapExceeded(req, overrideMgr, tenders, order.customerId)) {
      res.status(403).json({
        error: 'KHATA_OVERRIDE_LIMIT',
        message: `${overrideMgr?.role === 'GM' ? 'GM' : 'Manager'} khata override limit exceeded in the mobile app. This khata needs a higher approver PIN.`,
      });
      return;
    }
    const tenderPlan = validateAndPlanTenderMutations({
      tenders,
      totalPaisa: share.amountPaisa,
      appliedLoyalty: 0,
      customerId: order.customerId,
      corporateId: order.corporateId,
      corporateEmployeeId: order.corporateEmployeeId,
      customers: db.customers,
      giftCards: db.giftCards,
      corporates: db.corporates,
      m07Active: isModuleActive('M-07'),
      udhaarManagerOverride: overrideMgr ? { verified: true, managerName: overrideMgr.name } : undefined,
    });
    if (!tenderPlan.ok) {
      res.status(tenderPlan.status).json({ error: tenderPlan.error, message: tenderPlan.message });
      return;
    }
    tenderPlan.commit();
    share.tenders = stampTenderBankAccounts(tenders);
    share.changeDuePaisa = Math.max(0, tenderPlan.paidSum - share.amountPaisa);
    share.status = 'PAID';
    share.paidAt = new Date().toISOString();
    share.paidByName = getCurrentUser()?.name ?? 'Till';
    const shares = order.splitShares || [];
    order.splitPaidPaisa = shares.filter((sh) => sh.status === 'PAID').reduce((sum, sh) => sum + sh.amountPaisa, 0);
    order.tenders = shares.flatMap((sh) => sh.tenders || []);
    order.changeDuePaisa = shares.reduce((sum, sh) => sum + (sh.changeDuePaisa || 0), 0);
    const allPaid = shares.every((sh) => sh.status === 'PAID');
    addAudit(share.paidByName, getCurrentUser()?.role ?? 'CASHIER', 'ORDER_SPLIT_SHARE_PAID',
      `${order.orderNumber} ${share.label} share paid; ${order.splitPaidPaisa}/${order.totalPaisa} paisa collected.`);
    if (allPaid) {
      const wasHeld = order.status === 'HELD';
      order.status = 'PAID';
      order.paidAt = new Date().toISOString();
      const fiscal = resolveFiscalStamp(order.orderNumber.replace('#', ''));
      order.fiscalInvoiceNo = fiscal.fiscalInvoiceNo;
      order.fiscalProvider = fiscal.fiscalProvider;
      enqueueFiscalSync(order, fiscal.fiscalModuleId);
      if (wasHeld) depleteOrderInventory(order.items, order.channel, order.orderNumber, false);
      if (order.tableId) {
        const tbl = db.tables.find((t) => t.id === order.tableId);
        if (tbl) {
          tbl.status = 'FREE'; tbl.activeOrderId = undefined; tbl.billPaisa = undefined;
          tbl.guestsCount = undefined; tbl.occupiedSeatNos = undefined; tbl.seatedMinutes = undefined;
          tbl.qrApprovalPending = false;
        }
      }
      const journalLines: JournalEntry['lines'] = [];
      let rem = order.totalPaisa;
      for (const t of order.tenders) {
        const applied = Math.min(t.amountPaisa, rem);
        if (applied <= 0) continue;
        rem -= applied;
        if (t.method === 'CASH') journalLines.push({ accountCode: '1001', accountName: 'Cash in Till Drawer', debitPaisa: applied, creditPaisa: 0 });
        else if (t.method === 'UDHAAR' || t.method === 'CORPORATE_KHATA') journalLines.push({ accountCode: '1101', accountName: 'Accounts Receivable (Khata)', debitPaisa: applied, creditPaisa: 0 });
        else if (t.method === 'GIFT_CARD') journalLines.push({ accountCode: '2305', accountName: 'Gift Card Liability Redeemed', debitPaisa: applied, creditPaisa: 0 });
        else journalLines.push(tenderJournalLine(t, applied));
      }
      const taxTotal = Math.max(0, order.taxPaisa || 0);
      journalLines.push({ accountCode: '4001', accountName: 'Food & Beverage Revenue', debitPaisa: 0, creditPaisa: Math.max(0, order.totalPaisa - taxTotal) });
      if (taxTotal > 0) {
        const cashTax = Math.min(taxTotal, Math.max(0, order.cashTaxPaisa || 0));
        const digitalTax = taxTotal - cashTax;
        if (cashTax > 0) journalLines.push({ accountCode: '2210-CASH', accountName: 'Output Tax Payable (Cash)', debitPaisa: 0, creditPaisa: cashTax });
        if (digitalTax > 0) journalLines.push({ accountCode: '2210-DIGITAL', accountName: 'Output Tax Payable (Digital)', debitPaisa: 0, creditPaisa: digitalTax });
      }
      addBalancedJournal(`ORD-${order.orderNumber}`, 'Core POS Settlement', `Settled ${order.orderNumber} via split shares`, journalLines);
      postOrderRecipeCogsToGl(order.orderNumber, order.channel, order.items);
      voidDuplicateOpenOrders(order, share.paidByName, getCurrentUser()?.role ?? 'CASHIER');
    }
    await withTenantLock(getActiveTenantId(), () => saveDbAsync(allPaid ? 'ORDER_PAID_SPLIT' : 'ORDER_SPLIT_SHARE_PAID'));
    res.json({ order, splitShares: shares, allPaid, remainingPaisa: Math.max(0, order.totalPaisa - (order.splitPaidPaisa || 0)), context: getPublicContext() });
  });

  app.post('/api/v1/orders/:id/transfer-table', requireModule('M-02'), (req, res) => {
    const order = db.orders.find((o) => o.id === req.params.id);
    if (!order || (order.status !== 'HELD' && order.status !== 'FIRED')) {
      res.status(404).json({ error: 'OPEN_ORDER_NOT_FOUND', message: 'Only active Dine-In checks can be transferred.' });
      return;
    }
    const { targetTableId } = req.body as { targetTableId?: string };
    const target = db.tables.find((t) => t.id === targetTableId);
    if (!target || target.status !== 'FREE') {
      res.status(409).json({ error: 'TARGET_TABLE_UNAVAILABLE', message: 'Select an open FREE table for transfer.' });
      return;
    }
    const source = order.tableId ? db.tables.find((t) => t.id === order.tableId) : undefined;
    const prevTableName = source?.name || order.tableName || 'Counter';
    target.status = source?.status === 'FOOD_READY' || source?.status === 'BILLED' ? source.status : 'OCCUPIED';
    target.activeOrderId = order.id;
    target.billPaisa = order.totalPaisa;
    target.guestsCount = order.guestsCount || source?.guestsCount || 2;
    target.seatedMinutes = source?.seatedMinutes || 1;
    if (source) {
      source.status = 'FREE';
      source.activeOrderId = undefined;
      source.billPaisa = undefined;
      source.guestsCount = undefined;
      source.seatedMinutes = undefined;
      source.qrApprovalPending = false;
    }
    order.tableId = target.id;
    order.tableName = target.name;
    db.kdsTickets.forEach((k) => {
      if (k.orderId === order.id) k.tableName = target.name;
    });
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'ORDER_TABLE_TRANSFERRED',
      `Transferred check ${order.orderNumber} from ${prevTableName} to ${target.name}.`
    );
    saveDb('ORDER_TABLE_TRANSFERRED');
    res.json({ order, context: getPublicContext() });
  });

  app.post('/api/v1/orders/merge', requireModule('M-02'), (req, res) => {
    const { sourceOrderId, targetOrderId } = req.body as { sourceOrderId?: string; targetOrderId?: string };
    if (!sourceOrderId || !targetOrderId || sourceOrderId === targetOrderId) {
      res.status(400).json({ error: 'INVALID_MERGE', message: 'Select two distinct open orders to merge.' });
      return;
    }
    const source = db.orders.find((o) => o.id === sourceOrderId && (o.status === 'HELD' || o.status === 'FIRED'));
    const target = db.orders.find((o) => o.id === targetOrderId && (o.status === 'HELD' || o.status === 'FIRED'));
    if (!source || !target) {
      res.status(404).json({ error: 'OPEN_ORDERS_NOT_FOUND', message: 'Both source and target checks must be open.' });
      return;
    }
    const mergedItems = [...target.items, ...source.items];
    const subtotalPaisa = mergedItems.reduce(
      (sum, line) => sum + Math.max(0, line.unitPricePaisa * line.qty - (line.discountPaisa || 0)),
      0
    );
    const discountPaisa = (target.discountPaisa || 0) + (source.discountPaisa || 0);
    const serviceChargePaisa = (target.serviceChargePaisa || 0) + (source.serviceChargePaisa || 0);
    const netSubtotal = Math.max(0, subtotalPaisa - discountPaisa);
    const zatcaEnabled = isModuleActive('P-09');
    const dualTaxEnabled = isModuleActive('P-01') || isModuleActive('P-02') || isModuleActive('P-03');
    const mergeTaxCfg = db.taxConfig || { cashTaxBps: 0, digitalTaxBps: 0, dualTaxEnabled: false, taxAuthority: 'NONE' };
    const mergeProfile = db.enterpriseProfile || buildDefaultBusinessProfile(db.branchName);
    const mergeTaxChargeable = isOrderTaxChargeable({ taxConfig: mergeTaxCfg, profile: mergeProfile, dualTaxEnabled, zatcaEnabled });
    const mergeTaxExempt = mergeTaxChargeable && Boolean(target.taxExempt);
    const mergeFlatVatBps = mergeProfile.taxMode === 'VAT_FLAT'
      ? Math.round(Math.max(0, Math.min(30, Number(mergeProfile.flatTaxRatePct ?? 15))) * 100)
      : null;
    const { taxPaisa, taxRateLabel } = computeDualTax(netSubtotal, target.tenders, dualTaxEnabled && mergeTaxChargeable, zatcaEnabled && mergeTaxChargeable, mergeTaxExempt, {
      cashTaxBps: mergeFlatVatBps !== null ? mergeFlatVatBps : mergeTaxCfg.cashTaxBps,
      digitalTaxBps: mergeFlatVatBps !== null ? mergeFlatVatBps : mergeTaxCfg.digitalTaxBps,
    });
    const totalPaisa = netSubtotal + taxPaisa + serviceChargePaisa + target.deliveryFeePaisa + target.tipPaisa;

    target.items = mergedItems;
    target.subtotalPaisa = subtotalPaisa;
    target.discountPaisa = discountPaisa;
    target.serviceChargePaisa = serviceChargePaisa || undefined;
    target.taxPaisa = taxPaisa;
    target.taxRateLabel = taxRateLabel;
    target.totalPaisa = totalPaisa;
    target.guestsCount = (target.guestsCount || 0) + (source.guestsCount || 0) || target.guestsCount;

    source.status = 'VOIDED';
    source.voidReason = `Merged into ${target.orderNumber}`;
    db.kdsTickets.forEach((k) => {
      if (k.orderId === source.id) {
        k.orderId = target.id;
        k.orderNumber = `${target.orderNumber} (Merged)`;
        k.tableName = target.tableName;
      }
    });

    if (source.tableId) {
      const srcTbl = db.tables.find((t) => t.id === source.tableId);
      if (srcTbl) {
        srcTbl.status = 'FREE';
        srcTbl.activeOrderId = undefined;
        srcTbl.billPaisa = undefined;
        srcTbl.guestsCount = undefined;
        srcTbl.seatedMinutes = undefined;
      }
    }
    if (target.tableId) {
      const tgtTbl = db.tables.find((t) => t.id === target.tableId);
      if (tgtTbl) {
        tgtTbl.billPaisa = totalPaisa;
        tgtTbl.guestsCount = target.guestsCount || tgtTbl.guestsCount;
      }
    }

    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'ORDERS_MERGED',
      `Merged check ${source.orderNumber} into ${target.orderNumber} (New total Rs ${Math.round(totalPaisa / 100)}).`
    );
    saveDb('ORDERS_MERGED');
    res.json({ order: target, context: getPublicContext() });
  });

  app.post('/api/v1/floor/tables/:id/guests', requireModule('M-02'), (req, res) => {
    const tbl = db.tables.find((t) => t.id === req.params.id);
    if (!tbl) {
      res.status(404).json({ error: 'TABLE_NOT_FOUND' });
      return;
    }
    const { guestsCount } = req.body as { guestsCount?: number };
    const seatCheck = validateSeatSelection({ capacity: tbl.seats, guestsCount: Number(guestsCount) || 2, occupiedSeatNos: (req.body as { occupiedSeatNos?: number[] }).occupiedSeatNos });
    if (!seatCheck.ok) { res.status(422).json({ error: seatCheck.error, message: seatCheck.message }); return; }
    const cleanGuests = seatCheck.guestsCount || 2;
    tbl.occupiedSeatNos = seatCheck.occupiedSeatNos;
    tbl.guestsCount = cleanGuests;
    if (tbl.activeOrderId) {
      const ord = db.orders.find((o) => o.id === tbl.activeOrderId);
      if (ord) { ord.guestsCount = cleanGuests; ord.occupiedSeatNos = seatCheck.occupiedSeatNos; }
    }
    saveDb('TABLE_GUESTS_UPDATED');
    res.json({ table: tbl, context: getPublicContext() });
  });

  // 7. KDS Actions (M-01) — atomic persistence + dedicated SSE delta sync + Aggregator orderPreparedUrl on bump
  app.post('/api/v1/kds/tickets/:id/bump', requireModule('M-01'), async (req, res) => {
    const ticket = db.kdsTickets.find((k) => k.id === req.params.id);
    if (!ticket) {
      res.status(404).json({ error: 'TICKET_NOT_FOUND' });
      return;
    }
    // Idempotent guard: double-tap or network retry on an already-bumped ticket is a clean no-op
    if (ticket.status === 'BUMPED') {
      res.json(getPublicContext());
      return;
    }
    const hasUnackedDiff = ticket.items.some((i) => i.modifiedDiff && !i.modifiedDiff.acknowledged);
    if (hasUnackedDiff) {
      res.status(409).json({ error: 'DIFF_ACK_REQUIRED', message: 'Tap ACK CHANGE! on modified items before bumping.' });
      return;
    }
    const tid = getActiveTenantId();
    const actorName = getCurrentUser()?.name ?? 'System';
    const actorRole = getCurrentUser()?.role ?? 'SYSTEM';
    const excludeClientId = getRequestScopeOrNull()?.clientId;

    // Phase 4 Server-Side Expo Bagging Checklist Gate for Aggregator Orders
    const ord = db.orders.find((o) => o.id === ticket.orderId);
    const isAggregatorTicket =
      Boolean(ord?.aggregatorMeta) ||
      Boolean(ticket.aggregatorMeta) ||
      ticket.channel === 'FOODPANDA' ||
      ticket.channel === 'YANGO_FOOD' ||
      ticket.channel === 'KRAVE_MART';
    if (isAggregatorTicket && req.body?.bagVerified !== true) {
      res.status(409).json({
        error: 'BAG_CHECKLIST_REQUIRED',
        message: 'Complete the Expo Bagging Checklist (drinks, dips, cutlery) before bumping aggregator orders.',
      });
      return;
    }

    ticket.status = 'BUMPED';
    ticket.bagChecklistVerified = Boolean(req.body?.bagVerified);
    // Mark dine-in table FOOD_READY
    let updatedTableId: string | undefined;
    let updatedTableStatus: 'FOOD_READY' | undefined;
    if (ord?.tableId) {
      const tbl = db.tables.find((t) => t.id === ord.tableId);
      if (tbl && tbl.status === 'OCCUPIED') {
        tbl.status = 'FOOD_READY';
        updatedTableId = tbl.id;
        updatedTableStatus = 'FOOD_READY';
      }
    }
    // Aggregator Two-Way Sync: Notify Foodpanda / Yango / Krave Mart rider immediately via orderPreparedUrl
    if (ord?.aggregatorMeta) {
      const nowIso = new Date().toISOString();
      ord.aggregatorMeta.state = 'READY_FOR_PICKUP';
      ord.aggregatorMeta.preparedAt = nowIso;
      if (!ord.aggregatorMeta.cookingStartedAt) {
        ord.aggregatorMeta.cookingStartedAt = nowIso;
      }
      const storedPlatformCfg = (tenantIntegrationsCache.get(tid) || []).find(
        (i) => i.providerId === ord.aggregatorMeta!.platform && i.enabled
      );
      const envFallbackKey = `${ord.aggregatorMeta.platform}_WEBHOOK_SECRET`;
      const prepBearer = resolveIntegrationSecret(storedPlatformCfg) || process.env[envFallbackKey]?.trim() || undefined;
      const prepAttempt = await dispatchAggregatorCallback({
        eventType: 'ORDER_PREPARED',
        targetUrl: ord.aggregatorMeta.callbackUrls.orderPreparedUrl,
        bearerToken: prepBearer,
        body: {
          status: 'READY_FOR_PICKUP',
          remoteOrderId: ord.id,
          aggregatorOrderId: ord.aggregatorMeta.aggregatorOrderId,
          shortPickupCode: ord.aggregatorMeta.shortPickupCode,
          preparedAt: nowIso,
          bagChecklistVerified: Boolean(req.body?.bagVerified),
        },
      });
      ord.aggregatorMeta.callbackLog.unshift(prepAttempt);
      ticket.aggregatorMeta = { ...ord.aggregatorMeta };
      addAudit(
        actorName,
        actorRole,
        'AGGREGATOR_ORDER_PREPARED',
        `Marked ${ord.aggregatorMeta.platform} ${ord.aggregatorMeta.shortPickupCode} READY_FOR_PICKUP -> triggered orderPreparedUrl (${prepAttempt.status}).`
      );
      await upsertAggregatorOrderToSql({
        tenantId: tid,
        posOrderId: ord.id,
        meta: ord.aggregatorMeta,
      });
    }
    await withTenantLock(tid, () => saveDbAsync('KDS_TICKET_BUMPED'));
    broadcastTenantEvent(
      tid,
      'kds:bump',
      {
        action: 'BUMP',
        ticketId: ticket.id,
        orderId: ticket.orderId,
        orderNumber: ticket.orderNumber,
        status: ticket.status,
        channel: ticket.channel,
        tableId: updatedTableId || ord?.tableId,
        tableName: ticket.tableName,
        tableStatus: updatedTableStatus,
        bagChecklistVerified: Boolean(ticket.bagChecklistVerified),
        actor: actorName,
      },
      excludeClientId
    );
    res.json(getPublicContext());
  });

  app.post('/api/v1/kds/tickets/:id/recall', requireModule('M-01'), async (req, res) => {
    const ticket = db.kdsTickets.find((k) => k.id === req.params.id);
    if (!ticket) {
      res.status(404).json({ error: 'TICKET_NOT_FOUND' });
      return;
    }
    if (ticket.status !== 'ACTIVE') {
      const tid = getActiveTenantId();
      const actorName = getCurrentUser()?.name ?? 'System';
      const excludeClientId = getRequestScopeOrNull()?.clientId;
      ticket.status = 'ACTIVE';
      const ord = db.orders.find((o) => o.id === ticket.orderId);
      let updatedTableId: string | undefined;
      let updatedTableStatus: 'OCCUPIED' | undefined;
      if (ord?.tableId) {
        const tbl = db.tables.find((t) => t.id === ord.tableId);
        if (tbl && tbl.status === 'FOOD_READY') {
          tbl.status = 'OCCUPIED';
          updatedTableId = tbl.id;
          updatedTableStatus = 'OCCUPIED';
        }
      }
      await withTenantLock(tid, () => saveDbAsync('KDS_TICKET_RECALLED'));
      broadcastTenantEvent(
        tid,
        'kds:recall',
        {
          action: 'RECALL',
          ticketId: ticket.id,
          orderId: ticket.orderId,
          orderNumber: ticket.orderNumber,
          status: ticket.status,
          channel: ticket.channel,
          tableId: updatedTableId || ord?.tableId,
          tableName: ticket.tableName,
          tableStatus: updatedTableStatus,
          actor: actorName,
        },
        excludeClientId
      );
    }
    res.json(getPublicContext());
  });

  app.post('/api/v1/kds/tickets/:id/ack-diff', requireModule('M-01'), async (req, res) => {
    const ticket = db.kdsTickets.find((k) => k.id === req.params.id);
    if (!ticket) {
      res.status(404).json({ error: 'TICKET_NOT_FOUND' });
      return;
    }
    const tid = getActiveTenantId();
    const actorName = getCurrentUser()?.name ?? 'System';
    const excludeClientId = getRequestScopeOrNull()?.clientId;
    ticket.items.forEach((i) => {
      if (i.modifiedDiff) i.modifiedDiff.acknowledged = true;
    });
    await withTenantLock(tid, () => saveDbAsync('KDS_DIFF_ACKED'));
    broadcastTenantEvent(
      tid,
      'kds:diff_ack',
      {
        action: 'DIFF_ACK',
        ticketId: ticket.id,
        orderId: ticket.orderId,
        orderNumber: ticket.orderNumber,
        status: ticket.status,
        actor: actorName,
      },
      excludeClientId
    );
    res.json(getPublicContext());
  });

  app.post('/api/v1/kds/tickets/:id/fire', requireModule('M-01'), async (req, res) => {
    const ticket = db.kdsTickets.find((k) => k.id === req.params.id);
    if (!ticket) {
      res.status(404).json({ error: 'TICKET_NOT_FOUND' });
      return;
    }
    if (ticket.status === 'HOLD_FOR_RIDER' || ticket.status === 'HELD_COURSE') {
      const tid = getActiveTenantId();
      const actorName = getCurrentUser()?.name ?? 'System';
      const excludeClientId = getRequestScopeOrNull()?.clientId;
      const prevStatus = ticket.status;
      ticket.status = 'ACTIVE';
      addAudit(
        actorName,
        getCurrentUser()?.role ?? 'SYSTEM',
        prevStatus === 'HELD_COURSE' ? 'KDS_COURSE_FIRED' : 'KDS_RIDER_HOLD_FIRED',
        prevStatus === 'HELD_COURSE'
          ? `Course ${ticket.courseNo || 2} ticket ${ticket.orderNumber} fired to active kitchen stations.`
          : `Rider arrived — fired held delivery ticket ${ticket.orderNumber} to active stations.`
      );
      await withTenantLock(tid, () => saveDbAsync('KDS_TICKET_FIRED'));
      broadcastTenantEvent(
        tid,
        'kds:fire',
        {
          action: 'FIRE',
          ticketId: ticket.id,
          orderId: ticket.orderId,
          orderNumber: ticket.orderNumber,
          status: ticket.status,
          courseNo: ticket.courseNo,
          tableName: ticket.tableName,
          actor: actorName,
        },
        excludeClientId
      );
    }
    res.json(getPublicContext());
  });

  app.post('/api/v1/kds/tickets/:id/priority', requireModule('M-01'), async (req, res) => {
    const ticket = db.kdsTickets.find((k) => k.id === req.params.id);
    if (!ticket) {
      res.status(404).json({ error: 'TICKET_NOT_FOUND' });
      return;
    }
    const { priority, reason } = req.body as { priority: 'NORMAL' | 'HIGH' | 'RUSH'; reason?: string };
    if (!['NORMAL', 'HIGH', 'RUSH'].includes(priority)) {
      res.status(400).json({ error: 'INVALID_PRIORITY', message: 'Priority must be NORMAL, HIGH, or RUSH.' });
      return;
    }
    ticket.priority = priority;
    ticket.priorityReason = reason?.trim() || undefined;
    const actorName = getCurrentUser()?.name ?? 'System';
    addAudit(
      actorName,
      getCurrentUser()?.role ?? 'SYSTEM',
      'KDS_PRIORITY_UPDATED',
      `Set KDS ticket ${ticket.orderNumber} priority to ${priority}${ticket.priorityReason ? ` (${ticket.priorityReason})` : ''}.`,
      priority === 'RUSH' ? 'WARNING' : 'INFO'
    );
    const tid = getActiveTenantId();
    await withTenantLock(tid, () => saveDbAsync('KDS_PRIORITY_UPDATED'));
    broadcastTenantEvent(tid, 'kds:priority', {
      ticketId: ticket.id,
      orderNumber: ticket.orderNumber,
      priority: ticket.priority,
      reason: ticket.priorityReason,
      actor: actorName,
    });
    res.json({ ticket, urgency: computeKdsTicketUrgency(ticket), context: getPublicContext() });
  });

  app.post('/api/v1/kds/tickets/:id/hold', requireModule('M-01'), async (req, res) => {
    const ticket = db.kdsTickets.find((k) => k.id === req.params.id);
    if (!ticket) {
      res.status(404).json({ error: 'TICKET_NOT_FOUND' });
      return;
    }
    const { reason } = req.body as { reason?: string };
    ticket.status = 'HELD_COURSE';
    ticket.heldReason = reason?.trim() || 'Held by Kitchen Expo';
    const actorName = getCurrentUser()?.name ?? 'System';
    addAudit(
      actorName,
      getCurrentUser()?.role ?? 'SYSTEM',
      'KDS_TICKET_HELD',
      `Held KDS ticket ${ticket.orderNumber}: ${ticket.heldReason}`,
      'INFO'
    );
    const tid = getActiveTenantId();
    await withTenantLock(tid, () => saveDbAsync('KDS_TICKET_HELD'));
    broadcastTenantEvent(tid, 'kds:hold', {
      ticketId: ticket.id,
      orderNumber: ticket.orderNumber,
      heldReason: ticket.heldReason,
      actor: actorName,
    });
    res.json({ ticket, context: getPublicContext() });
  });

  app.get('/api/v1/kds/summary', requireModule('M-01'), (req, res) => {
    const station = typeof req.query.station === 'string' ? req.query.station : 'ALL';
    const activeTickets = db.kdsTickets.filter((t) => t.status !== 'BUMPED');
    const urgencies = activeTickets.map((t) => computeKdsTicketUrgency(t));
    const delayedCount = urgencies.filter((u) => u.alertLevel === 'DELAYED').length;
    const warningCount = urgencies.filter((u) => u.alertLevel === 'WARNING').length;
    const rushCount = activeTickets.filter((t) => t.priority === 'RUSH').length;
    res.json({
      activeTicketsCount: activeTickets.length,
      delayedCount,
      warningCount,
      rushCount,
      urgencies,
      allDayPrepTotals: computeAllDayPrepTotals(db.kdsTickets, station),
    });
  });

  // Dedicated Waiter Handheld Endpoints (M-02 + M-01 Course Hold & Fire + Expo Served)
  app.post('/api/v1/waiter/fire-course', requireModule('M-02'), (req, res) => {
    const { tableId, courseNo } = req.body as { tableId: string; courseNo: 2 | 3 };
    const tbl = db.tables.find((t) => t.id === tableId);
    if (!tbl) {
      res.status(404).json({ error: 'TABLE_NOT_FOUND' });
      return;
    }
    let firedCount = 0;
    for (const kds of db.kdsTickets) {
      if (kds.tableName === tbl.name && kds.status === 'HELD_COURSE' && (!courseNo || kds.courseNo === courseNo)) {
        kds.status = 'ACTIVE';
        firedCount++;
        enqueueKotPrintJobs(
          { orderId: kds.orderId, orderNumber: kds.orderNumber, channel: kds.channel, tableName: kds.tableName, waiterOrCashier: kds.waiterOrCashier },
          kds.items
        );
      }
    }
    tbl.courseFired = Math.max(tbl.courseFired || 1, courseNo || 2);
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'WAITER_COURSE_FIRED',
      `Waiter fired Course ${tbl.courseFired} for ${tbl.name} (${firedCount} held KDS ticket(s) released).`
    );
    saveDb();
    res.json({ firedCount, context: getPublicContext() });
  });

  app.post('/api/v1/waiter/mark-served', requireModule('M-02'), (req, res) => {
    const { ticketId, tableId, orderId } = req.body as { ticketId?: string; tableId?: string; orderId?: string };
    const kds = ticketId ? db.kdsTickets.find((k) => k.id === ticketId) : undefined;
    if (kds) {
      kds.servedByWaiter = true;
    }
    // KDS-off paper mode: waiter marks the whole check delivered from the
    // order pad / checks tab (no Expo bump exists).
    const deliveredOrder = orderId ? db.orders.find((o) => o.id === orderId) : undefined;
    if (deliveredOrder) {
      deliveredOrder.deliveredAt = new Date().toISOString();
      deliveredOrder.deliveredBy = getCurrentUser()?.name ?? 'System';
      for (const t of db.kdsTickets.filter((k) => k.orderId === deliveredOrder.id)) {
        t.servedByWaiter = true;
        if (t.status === 'ACTIVE') t.status = 'BUMPED';
      }
    }
    const tbl = tableId
      ? db.tables.find((t) => t.id === tableId)
      : deliveredOrder?.tableId
        ? db.tables.find((t) => t.id === deliveredOrder.tableId)
        : kds?.tableName
          ? db.tables.find((t) => t.name === kds.tableName)
          : undefined;
    if (tbl && tbl.status === 'FOOD_READY') {
      tbl.status = 'OCCUPIED';
    }
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'WAITER_FOOD_SERVED',
      `Served ready food to ${tbl?.name || kds?.orderNumber || 'table'}.`
    );
    saveDb();
    res.json(getPublicContext());
  });

  // 8. Floor, Tables & Waitlist (M-02)
  app.post('/api/v1/floor/tables/:id/action', requireModule('M-02'), (req, res) => {
    const tbl = db.tables.find((t) => t.id === req.params.id);
    if (!tbl) {
      res.status(404).json({ error: 'TABLE_NOT_FOUND' });
      return;
    }
    const { action, targetTableId, waiterId, waiterName, guestsCount } = req.body as {
      action:
        | 'APPROVE_QR'
        | 'FIRE_NEXT_COURSE'
        | 'MOVE_TABLE'
        | 'MARK_BILLED'
        | 'CLEAR_FREE'
        | 'ASSIGN_WAITER'
        | 'REQUEST_BILL'
        | 'SEAT_WALKIN';
      targetTableId?: string;
      waiterId?: string;
      waiterName?: string;
      guestsCount?: number;
    };

    if (action === 'APPROVE_QR') {
      tbl.qrApprovalPending = false;
      tbl.status = 'OCCUPIED';
      addAudit(getCurrentUser()?.name ?? 'System', 'SYSTEM', 'QR_TABLE_APPROVED', `1-tap approved guest QR session for ${tbl.name}`);
    } else if (action === 'FIRE_NEXT_COURSE') {
      const nextCourse = (tbl.courseFired || 1) + 1;
      tbl.courseFired = nextCourse;
      const firedTickets = db.kdsTickets.filter(
        (k) => k.tableName === tbl.name && k.status === 'HELD_COURSE' && (k.courseNo || 2) <= nextCourse
      );
      firedTickets.forEach((k) => {
        k.status = 'ACTIVE';
        enqueueKotPrintJobs(
          {
            orderId: k.orderId,
            orderNumber: k.orderNumber,
            channel: k.channel,
            tableName: k.tableName,
            waiterOrCashier: k.waiterOrCashier,
          },
          k.items
        );
      });
      addAudit(getCurrentUser()?.name ?? 'System', 'SYSTEM', 'COURSE_FIRED', `Fired Course ${tbl.courseFired} for ${tbl.name} to KDS`);
    } else if (action === 'ASSIGN_WAITER') {
      tbl.assignedWaiterId = waiterId || undefined;
      tbl.assignedWaiterName = waiterName?.trim() || getCurrentUser()?.name || 'System';
      addAudit(
        getCurrentUser()?.name ?? 'System',
        getCurrentUser()?.role ?? 'SYSTEM',
        'FLOOR_WAITER_ASSIGNED',
        `Assigned ${tbl.assignedWaiterName} to ${tbl.name}.`
      );
    } else if (action === 'REQUEST_BILL') {
      tbl.status = 'BILLED';
      tbl.billRequestedAt = new Date().toISOString();
      addAudit(
        getCurrentUser()?.name ?? 'System',
        getCurrentUser()?.role ?? 'SYSTEM',
        'FLOOR_BILL_REQUESTED',
        `Guest requested bill for ${tbl.name}.`
      );
    } else if (action === 'SEAT_WALKIN') {
      tbl.status = 'OCCUPIED';
      tbl.guestsCount = Math.max(1, Math.min(20, Math.round(Number(guestsCount) || tbl.seats || 2)));
      tbl.seatedMinutes = 1;
      tbl.billRequestedAt = undefined;
      addAudit(
        getCurrentUser()?.name ?? 'System',
        getCurrentUser()?.role ?? 'SYSTEM',
        'FLOOR_WALKIN_SEATED',
        `Seated walk-in party of ${tbl.guestsCount} at ${tbl.name}.`
      );
    } else if (action === 'MARK_BILLED') {
      tbl.status = 'BILLED';
      tbl.billRequestedAt = tbl.billRequestedAt || new Date().toISOString();
    } else if (action === 'CLEAR_FREE') {
      tbl.status = 'FREE';
      tbl.activeOrderId = undefined;
      tbl.billPaisa = undefined;
      tbl.guestsCount = undefined;
        tbl.occupiedSeatNos = undefined;
      tbl.seatedMinutes = undefined;
      tbl.qrApprovalPending = false;
      tbl.billRequestedAt = undefined;
    } else if (action === 'MOVE_TABLE' && targetTableId) {
      const dest = db.tables.find((t) => t.id === targetTableId);
      if (dest && dest.status === 'FREE') {
        dest.status = tbl.status;
        dest.activeOrderId = tbl.activeOrderId;
        dest.billPaisa = tbl.billPaisa;
        dest.guestsCount = tbl.guestsCount;
        dest.seatedMinutes = tbl.seatedMinutes;
        const ord = db.orders.find((o) => o.id === tbl.activeOrderId);
        if (ord) {
          ord.tableId = dest.id;
          ord.tableName = dest.name;
        }
        const kds = db.kdsTickets.find((k) => k.orderId === tbl.activeOrderId);
        if (kds) kds.tableName = dest.name;
        tbl.status = 'FREE';
        tbl.activeOrderId = undefined;
        tbl.billPaisa = undefined;
        tbl.guestsCount = undefined;
        tbl.occupiedSeatNos = undefined;
        tbl.seatedMinutes = undefined;
      }
    }
    saveDb();
    broadcastTenantEvent(getActiveTenantId(), 'floor:table_updated', {
      tableId: tbl.id,
      tableName: tbl.name,
      action,
      status: tbl.status,
      assignedWaiterName: tbl.assignedWaiterName,
      guestsCount: tbl.guestsCount,
      billRequestedAt: tbl.billRequestedAt,
    });
    res.json(getPublicContext());
  });

  app.post('/api/v1/floor/tables/save', requireModule('M-02'), (req, res) => {
    const { id, name, zone, seats, shape } = req.body as {
      id?: string;
      name: string;
      zone: 'Ground Floor' | 'Rooftop' | 'Family Hall';
      seats: number;
      shape: 'square' | 'round' | 'rect';
    };
    if (!name?.trim()) {
      res.status(400).json({ error: 'INVALID_TABLE', message: 'Table name is required.' });
      return;
    }
    const existing = id ? db.tables.find((t) => t.id === id) : undefined;
    if (existing) {
      existing.name = name.trim();
      existing.zone = zone || existing.zone;
      existing.seats = Math.max(1, Math.min(20, Math.round(seats || 4)));
      existing.shape = shape || existing.shape;
      addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'FLOOR_TABLE_UPDATED', `Updated floor layout for ${existing.name} (${existing.zone}, ${existing.seats} seats).`);
    } else {
      const pin = String(Math.floor(1000 + Math.random() * 8999));
      db.tables.push({
        id: `tbl-${Date.now()}`,
        name: name.trim(),
        zone: zone || 'Ground Floor',
        seats: Math.max(1, Math.min(20, Math.round(seats || 4))),
        shape: shape || 'square',
        status: 'FREE',
        tablePin: pin,
        qrPinAttempts: 0,
      });
      addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'FLOOR_TABLE_CREATED', `Added table ${name.trim()} in ${zone || 'Ground Floor'} (${seats || 4} seats).`);
    }
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/floor/tables/positions', requireModule('M-02'), (req, res) => {
    const { positions, reset } = req.body as {
      positions?: Record<string, { posX: number; posY: number }>;
      reset?: boolean;
    };
    if (reset) {
      db.tables.forEach((t) => {
        t.posX = undefined;
        t.posY = undefined;
      });
      addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'FLOOR_LAYOUT_RESET', 'Reset floor plan table positions to default architectural grid.');
    } else if (positions && typeof positions === 'object') {
      for (const [id, coords] of Object.entries(positions)) {
        const tbl = db.tables.find((t) => t.id === id);
        if (tbl && typeof coords?.posX === 'number' && typeof coords?.posY === 'number') {
          tbl.posX = Math.max(0, Math.min(72, Math.round(coords.posX)));
          tbl.posY = Math.max(0, Math.min(74, Math.round(coords.posY)));
        }
      }
      addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'FLOOR_LAYOUT_SAVED', 'Saved custom drag-and-drop floor plan table coordinates.');
    }
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/floor/waitlist', requireModule('M-02'), (req, res) => {
    const { action, entryId, guestName, phone, partySize, tableId } = req.body as {
      action: 'ADD' | 'NOTIFY_WA' | 'SEAT';
      entryId?: string;
      guestName?: string;
      phone?: string;
      partySize?: number;
      tableId?: string;
    };
    if (action === 'ADD') {
      if (!guestName?.trim() || !phone?.trim()) {
        res.status(400).json({ error: 'INVALID_WAITLIST', message: 'Guest name and phone are required.' });
        return;
      }
      db.waitlist.push({
        id: `wl-${Date.now()}`,
        guestName: guestName.trim(),
        phone: phone.trim(),
        partySize: partySize || 4,
        waitingMinutes: 0,
        notifiedViaWhatsApp: false,
        status: 'WAITING',
      });
    } else if (action === 'NOTIFY_WA' && entryId) {
      const entry = db.waitlist.find((w) => w.id === entryId);
      if (entry) {
        entry.notifiedViaWhatsApp = true;
        pushSendqonMessage({
          recipientPhone: entry.phone,
          recipientName: entry.guestName,
          category: 'WAITLIST',
          messageBody: `Assalam-o-Alaikum ${entry.guestName}! Your table for ${entry.partySize} at ${db.branchName} is ready. Please check in at the host stand within 10 mins.`,
          status: 'QUEUED',
        });
      }
    } else if (action === 'SEAT' && entryId) {
      const entry = db.waitlist.find((w) => w.id === entryId);
      if (entry) {
        entry.status = 'SEATED';
        if (tableId) {
          const tbl = db.tables.find((t) => t.id === tableId);
          if (tbl) {
            tbl.status = 'OCCUPIED';
            tbl.guestsCount = entry.partySize;
            tbl.seatedMinutes = 1;
          }
        }
      }
    }
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/floor/reservations', requireModule('M-02'), (req, res) => {
    const { action, reservationId, tableId, guestName, phone, partySize, date, startTime, endTime } = req.body as {
      action: 'CREATE' | 'SEAT' | 'CANCEL' | 'NO_SHOW';
      reservationId?: string;
      tableId?: string;
      guestName?: string;
      phone?: string;
      partySize?: number;
      date?: string;
      startTime?: string;
      endTime?: string;
    };

    if (action === 'CREATE') {
      const tbl = db.tables.find((t) => t.id === tableId);
      if (!tbl || !guestName?.trim() || !phone?.trim() || !date || !startTime || !endTime) {
        res.status(400).json({ error: 'INVALID_RESERVATION', message: 'Table, guest name, phone, date, and start/end time required.' });
        return;
      }
      if (startTime >= endTime) {
        res.status(400).json({ error: 'INVALID_TIME_RANGE', message: 'End time must be after start time.' });
        return;
      }
      const conflict = db.reservations.find(
        (r) =>
          r.status === 'CONFIRMED' &&
          r.tableId === tbl.id &&
          r.date === date &&
          startTime < r.endTime &&
          endTime > r.startTime
      );
      if (conflict) {
        res.status(409).json({
          error: 'RESERVATION_OVERLAP',
          message: `Overlap on ${tbl.name}: already booked for ${conflict.guestName} (${conflict.startTime}–${conflict.endTime}).`,
        });
        return;
      }

      db.reservations.unshift({
        id: `res-${Date.now()}`,
        tableId: tbl.id,
        tableName: tbl.name,
        guestName: guestName.trim(),
        phone: phone!.trim(),
        partySize: partySize || tbl.seats,
        date,
        startTime,
        endTime,
        status: 'CONFIRMED',
      });
      addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'RESERVATION_BOOKED', `Reserved ${tbl.name} for ${guestName.trim()} on ${date} (${startTime}–${endTime}).`);
    } else if (action === 'SEAT' && reservationId) {
      const r = db.reservations.find((x) => x.id === reservationId);
      if (r) {
        r.status = 'SEATED';
        const tbl = db.tables.find((t) => t.id === r.tableId);
        if (tbl) {
          tbl.status = 'OCCUPIED';
          tbl.guestsCount = r.partySize;
          tbl.seatedMinutes = 1;
        }
      }
    } else if (action === 'CANCEL' && reservationId) {
      const r = db.reservations.find((x) => x.id === reservationId);
      if (r) r.status = 'CANCELLED';
    } else if (action === 'NO_SHOW' && reservationId) {
      const r = db.reservations.find((x) => x.id === reservationId);
      if (r) {
        r.status = 'NO_SHOW';
        r.noShowAt = new Date().toISOString();
        const tbl = db.tables.find((t) => t.id === r.tableId);
        if (tbl && !tbl.activeOrderId && tbl.status !== 'FREE') {
          tbl.status = 'FREE';
          tbl.guestsCount = undefined;
        tbl.occupiedSeatNos = undefined;
        }
        addAudit(
          getCurrentUser()?.name ?? 'System',
          getCurrentUser()?.role ?? 'SYSTEM',
          'RESERVATION_NO_SHOW',
          `Marked reservation for ${r.guestName} on ${r.tableName} (${r.startTime}) as NO_SHOW and released table.`,
          'WARNING'
        );
      }
    }

    saveDb();
    res.json(getPublicContext());
  });

  // 9. Inventory, Mandi Purchase, Live Mandi Rates & Wastage (M-04)
  // Add a raw item master record. Stock starts at exactly 0 and only
  // increases through a purchase/receipt (mandi-buy, GRN, supplier bill).
  app.post('/api/v1/inventory/ingredients', requireModule('M-04'), (req, res) => {
    const { name, unit, category, ratePkr, reorderLevel, urduName } = (req.body || {}) as {
      name?: string; unit?: string; category?: string;
      ratePkr?: number; reorderLevel?: number; urduName?: string;
    };
    const cleanName = String(name || '').trim();
    const cleanUnit = ['kg', 'ltr', 'pcs'].includes(String(unit)) ? (unit as 'kg' | 'ltr' | 'pcs') : null;
    if (!cleanName || !cleanUnit) {
      res.status(400).json({ error: 'INVALID_RAW_ITEM', message: 'Raw item name and unit (kg, ltr or pcs) are required.' });
      return;
    }
    if (db.ingredients.some((i) => i.name.trim().toLowerCase() === cleanName.toLowerCase())) {
      res.status(409).json({ error: 'RAW_ITEM_EXISTS', message: 'A raw item with this name already exists.' });
      return;
    }
    const ratePaisa = Math.max(0, Math.round(Number(ratePkr || 0) * 100));
    const nowIso = new Date().toISOString();
    db.ingredients.push({
      id: `ing-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: cleanName,
      unit: cleanUnit,
      category: String(category || '').trim() || undefined,
      urduName: String(urduName || '').trim() || undefined,
      stockQty: 0,
      reorderLevel: Math.max(0, Number(reorderLevel || 0)),
      avgCostPaisa: ratePaisa,
      lastMandiRatePaisa: ratePaisa || undefined,
      lastUpdatedAt: nowIso,
      priceHistory: ratePaisa > 0
        ? [{ ratePaisa, avgCostPaisa: ratePaisa, source: 'RATE_UPDATE' as const, recordedAt: nowIso, note: 'Opening rate (no stock)' }]
        : [],
    });
    saveDb('RAW_ITEM_ADDED');
    res.json(getPublicContext());
  });

  app.post('/api/v1/inventory/mandi-buy', requireModule('M-04'), (req, res) => {
    const { ingredientId, qty, totalCostPaisa, note, supplierName, warehouseId, paymentSource } = req.body as {
      ingredientId: string;
      qty: number;
      totalCostPaisa: number;
      note?: string;
      supplierName?: string;
      warehouseId?: string;
      paymentSource?: 'TILL' | 'SAFE' | 'BANK' | 'CREDIT';
    };
    const ing = db.ingredients.find((i) => i.id === ingredientId);
    if (!ing || qty <= 0 || totalCostPaisa <= 0) {
      res.status(400).json({ error: 'INVALID_MANDI_ENTRY', message: 'Valid ingredient, quantity, and cash paid required.' });
      return;
    }
    const oldAvgCostPaisa = ing.avgCostPaisa;
    const spotUnitRatePaisa = Math.round(totalCostPaisa / qty);
    const existingVal = ing.stockQty * ing.avgCostPaisa;
    const newQty = ing.stockQty + qty;
    const newAvgCostPaisa = Math.round((existingVal + totalCostPaisa) / newQty);

    const affectedDishes = computeMandiFluctuationImpact(
      { [ing.id]: newAvgCostPaisa },
      db.catalog,
      db.ingredients
    );

    const nowIso = new Date().toISOString();
    ing.previousAvgCostPaisa = oldAvgCostPaisa;
    ing.lastMandiRatePaisa = spotUnitRatePaisa;
    ing.avgCostPaisa = newAvgCostPaisa;
    ing.stockQty = Number(newQty.toFixed(2));
    ing.lastUpdatedAt = nowIso;
    ing.priceHistory = [
      ...(ing.priceHistory || []),
      {
        ratePaisa: spotUnitRatePaisa,
        avgCostPaisa: newAvgCostPaisa,
        source: 'MANDI_BUY' as const,
        recordedAt: nowIso,
        note: note?.trim() || `Mandi buy (${qty} ${ing.unit})`,
      },
    ].slice(-20);

    db.stockLogs.unshift({
      id: `sl-${Date.now()}`,
      type: 'MANDI_PURCHASE',
      ingredientName: ing.name,
      qtyDelta: qty,
      unit: ing.unit,
      costPaisa: totalCostPaisa,
      reason: `Mandi Buy${supplierName ? ` from ${String(supplierName).trim()}` : ''} @ Rs ${(spotUnitRatePaisa / 100).toFixed(0)}/${ing.unit} → Moving Avg Rs ${(newAvgCostPaisa / 100).toFixed(0)}/${ing.unit}${note ? ` · ${note}` : ''}`,
      authorizedBy: getCurrentUser()?.name ?? 'System',
      createdAt: nowIso,
    });

    if (paymentSource !== 'CREDIT' && paymentSource !== 'BANK' && paymentSource !== 'SAFE' && db.currentShift && db.currentShift.status === 'OPEN') {
      const mandiRef = `MANDI-${Date.now().toString().slice(-4)}`;
      db.currentShift.cashEvents.push({
        id: `ce-${Date.now()}`,
        type: 'MANDI_BUY',
        amountPaisa: totalCostPaisa,
        reason: `Mandi: ${qty}${ing.unit} ${ing.name}`,
        reasonCode: 'MANDI_QUICK_BUY',
        mandiPurchaseRef: mandiRef,
        authorizedBy: getCurrentUser()?.name ?? 'System',
        createdBy: getCurrentUser()?.name ?? 'System',
        createdAt: nowIso,
      });
    }

    // Warehouse ledger sync: mandi stock lands in the Main Warehouse
    // balance too, otherwise warehouse valuation / transfer issue
    // diverge from global ingredient stock. (If balances are not yet
    // initialised they seed from global stock, which includes this buy.)
    if (Array.isArray(db.warehouseBalances) && db.warehouseBalances.length > 0) {
      const mainWh = (db.warehouses || []).find((w) => w.id === warehouseId) || (db.warehouses || []).find((w) => w.isDefaultMain || w.type === 'MAIN_WAREHOUSE');
      const mainWhId = mainWh?.id || 'wh-main';
      let bal = db.warehouseBalances.find((b) => b.warehouseId === mainWhId && b.ingredientId === ing.id);
      if (!bal) {
        bal = {
          warehouseId: mainWhId,
          ingredientId: ing.id,
          qtyOnHand: 0,
          parLevel: Math.max(10, ing.reorderLevel * 2),
          reorderPoint: ing.reorderLevel,
          avgCostPaisa: spotUnitRatePaisa,
          updatedAt: nowIso,
        };
        db.warehouseBalances.push(bal);
      }
      const balVal = bal.qtyOnHand * bal.avgCostPaisa;
      bal.qtyOnHand = Number((bal.qtyOnHand + qty).toFixed(3));
      bal.avgCostPaisa = bal.qtyOnHand > 0 ? Math.round((balVal + totalCostPaisa) / bal.qtyOnHand) : spotUnitRatePaisa;
      bal.updatedAt = nowIso;
    }

    const payAccount = paymentSource === 'CREDIT'
      ? { accountCode: '2001', accountName: 'Supplier Payable' }
      : paymentSource === 'BANK'
        ? { accountCode: '1010', accountName: 'Bank Account' }
        : paymentSource === 'SAFE'
          ? { accountCode: '1002', accountName: 'Cash in Safe' }
          : { accountCode: '1001', accountName: 'Cash in Till Drawer' };
    addBalancedJournal(`MANDI-${Date.now().toString().slice(-4)}`, 'Mandi Purchase', `Mandi buy${supplierName ? ` from ${String(supplierName).trim()}` : ''}: ${qty}${ing.unit} ${ing.name}`, [
      { accountCode: '1301', accountName: 'Raw Kitchen Inventory', debitPaisa: totalCostPaisa, creditPaisa: 0 },
      { ...payAccount, debitPaisa: 0, creditPaisa: totalCostPaisa },
    ]);

    saveDb('MANDI_BUY');
    res.json({
      ...getPublicContext(),
      mandiImpact: {
        ingredientId: ing.id,
        ingredientName: ing.name,
        oldAvgCostPaisa,
        newAvgCostPaisa,
        spotUnitRatePaisa,
        affectedDishes,
      },
    });
  });

  app.post('/api/v1/inventory/mandi-rates', requireModule('M-04'), (req, res) => {
    const { updates, mode = 'SPOT_REVALUE', note } = (req.body || {}) as {
      updates?: Array<{ ingredientId: string; unitRatePaisa: number; defaultYieldPct?: number }>;
      mode?: 'SPOT_REVALUE' | 'PURCHASE_BLEND';
      note?: string;
    };
    if (!Array.isArray(updates) || updates.length === 0) {
      res.status(400).json({ error: 'INVALID_RATE_UPDATES', message: 'Provide at least one Mandi ingredient rate update.' });
      return;
    }

    const prospectiveRates: Record<string, number> = {};
    const validUpdates: Array<{
      ing: (typeof db.ingredients)[number];
      spotRatePaisa: number;
      nextAvgCostPaisa: number;
      defaultYieldPct?: number;
    }> = [];

    for (const u of updates) {
      const ing = db.ingredients.find((i) => i.id === u.ingredientId);
      const spotRatePaisa = Math.round(Number(u.unitRatePaisa));
      if (!ing || !Number.isFinite(spotRatePaisa) || spotRatePaisa <= 0) continue;
      const nextAvgCostPaisa =
        mode === 'PURCHASE_BLEND'
          ? Math.round(ing.avgCostPaisa * 0.6 + spotRatePaisa * 0.4)
          : spotRatePaisa;
      prospectiveRates[ing.id] = nextAvgCostPaisa;
      validUpdates.push({
        ing,
        spotRatePaisa,
        nextAvgCostPaisa,
        defaultYieldPct: typeof u.defaultYieldPct === 'number' ? clampYieldPct(u.defaultYieldPct) : undefined,
      });
    }

    if (validUpdates.length === 0) {
      res.status(400).json({ error: 'INVALID_RATE_VALUES', message: 'Valid positive Mandi rates are required.' });
      return;
    }

    const affectedDishes = computeMandiFluctuationImpact(prospectiveRates, db.catalog, db.ingredients);
    const nowIso = new Date().toISOString();

    for (const item of validUpdates) {
      const { ing, spotRatePaisa, nextAvgCostPaisa, defaultYieldPct } = item;
      const oldAvg = ing.avgCostPaisa;
      ing.previousAvgCostPaisa = oldAvg;
      ing.lastMandiRatePaisa = spotRatePaisa;
      ing.avgCostPaisa = nextAvgCostPaisa;
      if (defaultYieldPct !== undefined) {
        ing.defaultYieldPct = defaultYieldPct;
      }
      ing.lastUpdatedAt = nowIso;
      ing.priceHistory = [
        ...(ing.priceHistory || []),
        {
          ratePaisa: spotRatePaisa,
          avgCostPaisa: nextAvgCostPaisa,
          source: 'RATE_UPDATE' as const,
          recordedAt: nowIso,
          note: note?.trim() || (mode === 'PURCHASE_BLEND' ? 'Blended Mandi market adjustment' : 'Daily Mandi rate sheet sync'),
        },
      ].slice(-20);

      db.stockLogs.unshift({
        id: `sl-rate-${Date.now()}-${ing.id.slice(-3)}`,
        type: 'MANDI_RATE_UPDATE',
        ingredientName: ing.name,
        qtyDelta: 0,
        unit: ing.unit,
        costPaisa: nextAvgCostPaisa,
        reason: `Mandi rate ${oldAvg !== nextAvgCostPaisa ? `Rs ${(oldAvg / 100).toFixed(0)} → Rs ${(nextAvgCostPaisa / 100).toFixed(0)}/${ing.unit}` : `confirmed @ Rs ${(nextAvgCostPaisa / 100).toFixed(0)}/${ing.unit}`}${note?.trim() ? ` · ${note.trim()}` : ''}`,
        authorizedBy: getCurrentUser()?.name ?? 'System',
        createdAt: nowIso,
      });
    }

    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'MANDI_RATES_UPDATED',
      `Updated ${validUpdates.length} Mandi ingredient rate(s); automatically recalculated COGS for ${affectedDishes.length} menu dish(es).`
    );

    saveDb('MANDI_RATES_UPDATED');
    res.json({
      ...getPublicContext(),
      updatedCount: validUpdates.length,
      affectedDishes,
    });
  });

  app.post('/api/v1/inventory/wastage', requireModule('M-04'), (req, res) => {
    const { type, ingredientId, qty, reason, managerPin } = req.body as {
      type: 'WASTAGE' | 'STAFF_MEAL';
      ingredientId: string;
      qty: number;
      reason: string;
      managerPin: string;
    };
    const mgr = verifyManagerOrOwnerPin(managerPin);
    if (!mgr) {
      res.status(401).json({ error: 'INVALID_MANAGER_PIN', message: 'Valid Manager or Owner staff PIN required for Wastage / Staff Meal.' });
      return;
    }
    const ing = db.ingredients.find((i) => i.id === ingredientId);
    if (!ing || qty <= 0) {
      res.status(400).json({ error: 'INVALID_INPUT' });
      return;
    }
    const costPaisa = Math.round(qty * ing.avgCostPaisa);
    // Owner-set wastage cap (mobile only; 0 = unlimited).
    const wastageLimits = currentDiscountApprovalLimits();
    if (mobileApprovalCapExceeded(req, mgr.role, wastageLimits.wastageManagerPaisa, wastageLimits.wastageGmPaisa, costPaisa)) {
      res.status(403).json({
        error: 'WASTAGE_APPROVAL_LIMIT',
        message: `${mgr.role === 'GM' ? 'GM' : 'Manager'} wastage limit exceeded in the mobile app. This needs a higher approver PIN.`,
      });
      return;
    }
    ing.stockQty = Math.max(0, Number((ing.stockQty - qty).toFixed(2)));

    db.stockLogs.unshift({
      id: `sl-${Date.now()}`,
      type,
      ingredientName: ing.name,
      qtyDelta: -qty,
      unit: ing.unit,
      costPaisa,
      reason: reason || type,
      authorizedBy: `${mgr.name} (${mgr.role})`,
      createdAt: new Date().toISOString(),
    });

    addBalancedJournal(
      `${type}-${Date.now().toString().slice(-4)}`,
      'M-04 Wastage & Staff Meals',
      `${type}: ${qty}${ing.unit} ${ing.name} (${reason})`,
      [
        {
          accountCode: type === 'WASTAGE' ? '5201' : '5202',
          accountName: type === 'WASTAGE' ? 'Kitchen Wastage & Spoilage Expense' : 'Staff Meal Expense',
          debitPaisa: costPaisa,
          creditPaisa: 0,
        },
        { accountCode: '1301', accountName: 'Raw Kitchen Inventory', debitPaisa: 0, creditPaisa: costPaisa },
      ]
    );

    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/inventory/recipe', requireModule('M-04'), (req, res) => {
    const {
      itemId,
      recipe,
      recipeYieldQty,
      recipeYieldUnit,
      includeTrimWastage,
      wastageBufferPct,
      targetFoodCostPct,
      sellingPricePaisa,
    } = req.body as {
      itemId: string;
      recipe: { ingredientId: string; qtyPerUnit: number; yieldPct?: number; trimLossPct?: number; prepNote?: string }[];
      recipeYieldQty?: number;
      recipeYieldUnit?: 'portions' | 'servings' | 'plates' | 'trays' | 'kg' | 'ltr';
      includeTrimWastage?: boolean;
      wastageBufferPct?: number;
      targetFoodCostPct?: number;
      sellingPricePaisa?: number;
    };
    const item = db.catalog.find((c) => c.id === itemId);
    if (!item || !Array.isArray(recipe)) {
      res.status(400).json({ error: 'INVALID_RECIPE_PAYLOAD', message: 'Valid menu item and recipe lines required.' });
      return;
    }

    const sanitized = recipe
      .filter((r) => r.qtyPerUnit > 0 && db.ingredients.some((i) => i.id === r.ingredientId))
      .map((r) => {
        const hasTrim = typeof r.trimLossPct === 'number' && Number.isFinite(r.trimLossPct);
        const trimPct = hasTrim
          ? clampTrimLossPct(r.trimLossPct)
          : typeof r.yieldPct === 'number' && Number.isFinite(r.yieldPct)
          ? clampTrimLossPct(100 - clampYieldPct(r.yieldPct))
          : undefined;
        const resolvedYield =
          trimPct !== undefined
            ? Number((100 - trimPct).toFixed(1))
            : typeof r.yieldPct === 'number'
            ? clampYieldPct(r.yieldPct)
            : undefined;
        return {
          ingredientId: r.ingredientId,
          qtyPerUnit: Number(Number(r.qtyPerUnit).toFixed(4)),
          ...(resolvedYield !== undefined ? { yieldPct: resolvedYield } : {}),
          ...(trimPct !== undefined ? { trimLossPct: trimPct } : {}),
          ...(r.prepNote?.trim() ? { prepNote: r.prepNote.trim().slice(0, 60) } : {}),
        };
      });

    item.recipe = sanitized;

    if (typeof recipeYieldQty === 'number' && Number.isFinite(recipeYieldQty) && recipeYieldQty > 0) {
      item.recipeYieldQty = normalizeRecipeYieldQty(recipeYieldQty);
    }
    const allowedUnits = new Set(['portions', 'servings', 'plates', 'trays', 'kg', 'ltr']);
    if (recipeYieldUnit && allowedUnits.has(recipeYieldUnit)) {
      item.recipeYieldUnit = recipeYieldUnit;
    }
    if (typeof includeTrimWastage === 'boolean') {
      item.includeTrimWastage = includeTrimWastage;
    }
    if (typeof wastageBufferPct === 'number' && Number.isFinite(wastageBufferPct)) {
      item.wastageBufferPct = clampWastageBufferPct(wastageBufferPct);
    }

    if (typeof targetFoodCostPct === 'number' && Number.isFinite(targetFoodCostPct)) {
      item.targetFoodCostPct = Math.max(10, Math.min(75, Math.round(targetFoodCostPct)));
    }

    let priceChangedNote = '';
    if (typeof sellingPricePaisa === 'number' && Number.isFinite(sellingPricePaisa) && sellingPricePaisa > 0) {
      const nextPrice = Math.round(sellingPricePaisa);
      if (nextPrice !== item.pricePaisa) {
        priceChangedNote = ` · Price updated Rs ${(item.pricePaisa / 100).toFixed(0)} → Rs ${(nextPrice / 100).toFixed(0)}`;
        item.pricePaisa = nextPrice;
      }
    }

    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'RECIPE_UPDATED',
      `Updated recipe costing for ${item.name} (${sanitized.length} lines, batch yield ${item.recipeYieldQty ?? 1} ${item.recipeYieldUnit ?? 'portions'}, trim/wastage ${item.includeTrimWastage === false ? 'OFF' : `ON +${item.wastageBufferPct ?? 0}% buffer`}, target ${item.targetFoodCostPct ?? 32}%${priceChangedNote}).`
    );
    saveDb('RECIPE_UPDATED');
    res.json(getPublicContext());
  });

  app.post('/api/v1/inventory/stock-count', requireModule('M-04'), (req, res) => {
    const { counts, managerPin } = req.body as {
      counts: { ingredientId: string; countedQty: number }[];
      managerPin: string;
    };
    const mgr = verifyManagerOrOwnerPin(managerPin);
    if (!mgr) {
      res.status(401).json({ error: 'INVALID_MANAGER_PIN', message: 'Valid Manager or Owner staff PIN required to post physical stock variance.' });
      return;
    }
    if (!Array.isArray(counts) || counts.length === 0) {
      res.status(400).json({ error: 'INVALID_COUNTS', message: 'Provide counted quantities.' });
      return;
    }

    // Owner-set stock-count cap (mobile only; 0 = unlimited): absolute
    // variance value is checked before anything is mutated.
    const stockCountLimits = currentDiscountApprovalLimits();
    const preVariancePaisa = counts.reduce((sum, c) => {
      const ing = db.ingredients.find((i) => i.id === c.ingredientId);
      if (!ing || typeof c.countedQty !== 'number' || c.countedQty < 0) return sum;
      return sum + Math.abs(Math.round((c.countedQty - ing.stockQty) * ing.avgCostPaisa));
    }, 0);
    if (mobileApprovalCapExceeded(req, mgr.role, stockCountLimits.stockCountManagerPaisa, stockCountLimits.stockCountGmPaisa, preVariancePaisa)) {
      res.status(403).json({
        error: 'STOCK_COUNT_APPROVAL_LIMIT',
        message: `${mgr.role === 'GM' ? 'GM' : 'Manager'} stock-count limit exceeded in the mobile app. This needs a higher approver PIN.`,
      });
      return;
    }

    let netVarianceValuePaisa = 0;
    let adjustedCount = 0;

    for (const c of counts) {
      const ing = db.ingredients.find((i) => i.id === c.ingredientId);
      if (!ing || typeof c.countedQty !== 'number' || c.countedQty < 0) continue;
      const delta = Number((c.countedQty - ing.stockQty).toFixed(2));
      if (delta === 0) continue;
      adjustedCount++;
      const valuePaisa = Math.round(delta * ing.avgCostPaisa);
      netVarianceValuePaisa += valuePaisa;
      ing.stockQty = Number(c.countedQty.toFixed(2));
      db.stockLogs.unshift({
        id: `sl-cnt-${Date.now()}-${Math.floor(Math.random() * 100)}`,
        type: 'STOCK_COUNT_VARIANCE',
        ingredientName: ing.name,
        qtyDelta: delta,
        unit: ing.unit,
        costPaisa: Math.abs(valuePaisa),
        reason: `Physical Audit Count (${delta > 0 ? 'Surplus' : 'Shrinkage'})`,
        authorizedBy: `${mgr.name} (${mgr.role})`,
        createdAt: new Date().toISOString(),
      });
    }

    if (netVarianceValuePaisa !== 0) {
      const absVal = Math.abs(netVarianceValuePaisa);
      if (netVarianceValuePaisa < 0) {
        addBalancedJournal(`CNT-${Date.now().toString().slice(-4)}`, 'M-04 Stock Count Audit', `Physical count shrinkage across ${adjustedCount} items`, [
          { accountCode: '5203', accountName: 'Inventory Stock Count Variance', debitPaisa: absVal, creditPaisa: 0 },
          { accountCode: '1301', accountName: 'Raw Kitchen Inventory', debitPaisa: 0, creditPaisa: absVal },
        ]);
      } else {
        addBalancedJournal(`CNT-${Date.now().toString().slice(-4)}`, 'M-04 Stock Count Audit', `Physical count surplus across ${adjustedCount} items`, [
          { accountCode: '1301', accountName: 'Raw Kitchen Inventory', debitPaisa: absVal, creditPaisa: 0 },
          { accountCode: '4902', accountName: 'Inventory Audit Gain', debitPaisa: 0, creditPaisa: absVal },
        ]);
      }
    }

    addAudit(mgr.name, mgr.role, 'PHYSICAL_STOCK_COUNT_POSTED', `Reconciled ${adjustedCount} ingredient variance(s). Net value impact: Rs ${Math.round(netVarianceValuePaisa / 100)}.`);
    saveDb();
    res.json({ adjustedCount, netVarianceValuePaisa, context: getPublicContext() });
  });

  // 10. Delivery Dispatch & Rider Settlement (M-06)
  app.post('/api/v1/delivery/assign', requireModule('M-06'), (req, res) => {
    const { orderId, riderId } = req.body as { orderId: string; riderId: string };
    const order = db.orders.find((o) => o.id === orderId);
    const rider = db.riders.find((r) => r.id === riderId);
    if (!order || !rider) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    order.riderId = rider.id;
    rider.status = 'ON_DELIVERY';
    if (!rider.assignedOrderIds.includes(order.id)) {
      rider.assignedOrderIds.push(order.id);
      const isCod =
        order.tenders.length === 0 || order.tenders.some((t) => t.method === 'CASH');
      if (isCod) {
        rider.codCollectedPaisa += order.totalPaisa;
      }
    }
    // Release KDS HOLD_FOR_RIDER ticket
    const kds = db.kdsTickets.find((k) => k.orderId === order.id);
    if (kds && kds.status === 'HOLD_FOR_RIDER') {
      kds.status = 'ACTIVE';
    }
    addAudit(getCurrentUser()?.name ?? 'System', 'SYSTEM', 'RIDER_DISPATCHED', `Assigned ${order.orderNumber} to Rider ${rider.name} (WhatsApp Map Pin sent).`);
    pushSendqonMessage({
      recipientPhone: rider.phone,
      recipientName: rider.name,
      category: 'RIDER_PIN',
      messageBody: `Dispatch ${order.orderNumber}: Deliver to ${order.customerName || 'Guest'} (${order.deliveryZone || ''}). Collect ${order.tenders.some((t) => t.method === 'CASH') ? `COD Rs ${Math.round(order.totalPaisa / 100)}` : 'PREPAID'}.`,
      status: 'QUEUED',
    });
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/delivery/settle-rider', requireModule('M-06'), (req, res) => {
    const { riderId, countedCashPaisa, floatDisposition, varianceReason, forceSettle } = req.body as {
      riderId: string;
      countedCashPaisa?: number;
      floatDisposition?: 'RETURN' | 'CARRY';
      varianceReason?: string;
      forceSettle?: boolean;
    };
    const rider = db.riders.find((r) => r.id === riderId);
    if (!rider) {
      res.status(404).json({ error: 'RIDER_NOT_FOUND' });
      return;
    }
    const disposition = floatDisposition === 'CARRY' ? 'CARRY' : 'RETURN';
    const cod = Math.max(0, rider.codCollectedPaisa || 0);
    const floatPaisa = Math.max(0, rider.openingFloatPaisa || 0);
    const expectedPaisa = cod + (disposition === 'RETURN' ? floatPaisa : 0);
    const counted =
      typeof countedCashPaisa === 'number' && Number.isFinite(countedCashPaisa)
        ? Math.max(0, Math.round(countedCashPaisa))
        : expectedPaisa;
    const variancePaisa = counted - expectedPaisa;
    if (variancePaisa !== 0 && !varianceReason?.trim()) {
      res.status(400).json({
        error: 'VARIANCE_REASON_REQUIRED',
        message: `Counted cash differs from expected by Rs ${Math.round(Math.abs(variancePaisa) / 100)}. Enter a variance reason to settle.`,
        expectedPaisa,
        countedCashPaisa: counted,
      });
      return;
    }
    const pendingOrders = rider.assignedOrderIds
      .map((oid) => db.orders.find((o) => o.id === oid))
      .filter((o) => o && o.status === 'FIRED');
    if (pendingOrders.length > 0 && !forceSettle) {
      res.status(409).json({
        error: 'RIDER_ORDERS_PENDING',
        message: `${pendingOrders.length} assigned order(s) are not delivered yet. Deliver them first, or force-settle with a reason.`,
        pendingOrderNumbers: pendingOrders.map((o) => o!.orderNumber),
      });
      return;
    }
    if (pendingOrders.length > 0 && forceSettle && !varianceReason?.trim()) {
      res.status(400).json({
        error: 'FORCE_SETTLE_REASON_REQUIRED',
        message: 'Force-settling undelivered orders requires a reason.',
      });
      return;
    }
    // Only orders actually delivered (or explicitly force-settled) become PAID.
    for (const ord of pendingOrders) {
      if (ord) {
        ord.status = 'PAID';
        ord.paidAt = new Date().toISOString();
      }
    }
    const journalLines: Array<{ accountCode: string; accountName: string; debitPaisa: number; creditPaisa: number }> = [];
    if (counted > 0) {
      journalLines.push({ accountCode: '1001', accountName: 'Cash in Till Drawer', debitPaisa: counted, creditPaisa: 0 });
    }
    if (cod > 0) {
      journalLines.push({ accountCode: '1105', accountName: 'Rider COD Receivable', debitPaisa: 0, creditPaisa: cod });
    }
    if (disposition === 'RETURN' && floatPaisa > 0) {
      journalLines.push({ accountCode: '1005', accountName: 'Branch Safe Float Transfer', debitPaisa: 0, creditPaisa: floatPaisa });
    }
    if (variancePaisa < 0) {
      journalLines.push({ accountCode: '5401', accountName: 'Cash Till Shortage Expense', debitPaisa: -variancePaisa, creditPaisa: 0 });
    } else if (variancePaisa > 0) {
      journalLines.push({ accountCode: '4901', accountName: 'Cash Overage Income', debitPaisa: 0, creditPaisa: variancePaisa });
    }
    if (journalLines.length >= 2) {
      addBalancedJournal(
        `RID-SET-${Date.now().toString().slice(-4)}`,
        'M-06 Rider Settlement',
        `Rider ${rider.name} settlement: COD Rs ${Math.round(cod / 100)}, float ${disposition === 'RETURN' ? `returned Rs ${Math.round(floatPaisa / 100)}` : `carried Rs ${Math.round(floatPaisa / 100)}`}, counted Rs ${Math.round(counted / 100)}${variancePaisa !== 0 ? `, variance Rs ${Math.round(variancePaisa / 100)} (${varianceReason!.trim()})` : ''}`,
        journalLines
      );
    }
    rider.codCollectedPaisa = 0;
    if (disposition === 'RETURN') rider.openingFloatPaisa = 0;
    rider.assignedOrderIds = [];
    // CARRY keeps the standing float with the rider; SETTLED acknowledges it at
    // Close-Z so the float can never deadlock the shift close again.
    rider.status = disposition === 'CARRY' && floatPaisa > 0 ? 'SETTLED' : 'AVAILABLE';
    rider.deliveryStage = undefined;
    rider.settledAt = new Date().toISOString();
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'RIDER_CASH_SETTLED',
      `Settled Rider ${rider.name}: counted Rs ${Math.round(counted / 100)} (COD Rs ${Math.round(cod / 100)}, float ${disposition.toLowerCase()} Rs ${Math.round(floatPaisa / 100)}${variancePaisa !== 0 ? `, variance Rs ${Math.round(variancePaisa / 100)} — ${varianceReason!.trim()}` : ''}${pendingOrders.length > 0 ? `, force-settled ${pendingOrders.length} undelivered order(s)` : ''}).`,
      variancePaisa !== 0 || pendingOrders.length > 0 ? 'WARNING' : 'INFO'
    );
    saveDb();
    res.json(getPublicContext());
  });

  // Rider Mobile Handheld Progression & Live GPS Updates (M-06)
  app.post('/api/v1/delivery/rider-progress', requireModule('M-06'), (req, res) => {
    const { riderId, stage, lat, lng } = req.body as {
      riderId: string;
      stage?: 'ASSIGNED' | 'PICKED_UP' | 'ARRIVED' | 'DELIVERED';
      lat?: number;
      lng?: number;
    };
    const rider = db.riders.find((r) => r.id === riderId);
    if (!rider) {
      res.status(404).json({ error: 'RIDER_NOT_FOUND' });
      return;
    }
    // Phase A trust fix: only real, in-range coordinates and known stages
    // are stored; anything else is rejected instead of shown as live GPS.
    const validStages = ['ASSIGNED', 'PICKED_UP', 'ARRIVED', 'DELIVERED'];
    if (stage !== undefined && !validStages.includes(stage)) {
      res.status(400).json({ error: 'INVALID_STAGE', message: 'Unknown delivery stage.' });
      return;
    }
    const hasLat = lat !== undefined && lat !== null;
    const hasLng = lng !== undefined && lng !== null;
    if (hasLat !== hasLng) {
      res.status(400).json({ error: 'INVALID_LOCATION', message: 'Latitude and longitude must be sent together.' });
      return;
    }
    if (hasLat && hasLng) {
      const la = Number(lat);
      const ln = Number(lng);
      if (!Number.isFinite(la) || !Number.isFinite(ln) || la < -90 || la > 90 || ln < -180 || ln > 180 || (la === 0 && ln === 0)) {
        res.status(400).json({ error: 'INVALID_LOCATION', message: 'Location coordinates are not valid.' });
        return;
      }
      rider.lat = la;
      rider.lng = ln;
      rider.lastLocationAt = new Date().toISOString();
    }
    if (stage) {
      rider.deliveryStage = stage;
      if (stage === 'DELIVERED') {
        for (const oid of rider.assignedOrderIds) {
          const ord = db.orders.find((o) => o.id === oid);
          if (ord && ord.status === 'FIRED') {
            ord.status = 'PAID';
            ord.paidAt = new Date().toISOString();
          }
        }
        // Delivered orders leave the rider's bag; COD/float still settle
        // separately at the counter.
        rider.assignedOrderIds = [];
        if (rider.status === 'ON_DELIVERY') rider.status = 'AVAILABLE';
      }
      addAudit(
        rider.name,
        'RIDER',
        `RIDER_STAGE_${stage}`,
        `Rider ${rider.name} updated delivery status to ${stage}${typeof lat === 'number' ? ` (${lat.toFixed(4)}, ${lng?.toFixed(4)})` : ''}.`
      );
    }
    saveDb('RIDER_PROGRESS_UPDATED');
    res.json(getPublicContext());
  });

  app.post('/api/v1/delivery/call-intake', requireModule('M-06'), (req, res) => {
    if (!db.currentShift || db.currentShift.status !== 'OPEN') {
      res.status(409).json({ error: 'NO_OPEN_SHIFT', message: 'Open a shift first.' });
      return;
    }
    const { customerId, zoneLabel, feePaisa = 0, items } = req.body as {
      customerId: string;
      zoneLabel?: string;
      feePaisa?: number;
      items?: { itemId: string; qty: number }[];
    };
    const cust = db.customers.find((c) => c.id === customerId);
    if (!cust) {
      res.status(404).json({ error: 'CUSTOMER_NOT_FOUND', message: 'Select a real customer for call-centre intake.' });
      return;
    }
    const requestedLines = Array.isArray(items) ? items.filter((l) => l.qty > 0) : [];
    if (requestedLines.length === 0 || requestedLines.some((l) => !db.catalog.some((c) => c.id === l.itemId))) {
      res.status(400).json({ error: 'INVALID_ITEMS', message: 'Provide at least one valid menu item.' });
      return;
    }
    const seq = db.nextOrderSeq++;

    const orderItems: OrderItem[] = [];
    let subtotalPaisa = 0;
    requestedLines.forEach((reqLine, idx) => {
      const cat = db.catalog.find((c) => c.id === reqLine.itemId)!;
      const qty = Math.max(1, Math.round(reqLine.qty));
      subtotalPaisa += cat.pricePaisa * qty;
      orderItems.push({
        lineId: `l-${seq}-${idx + 1}`,
        itemId: cat.id,
        name: cat.name,
        urduName: cat.urduName,
        station: cat.station,
        prepMinutes: cat.prepMinutes,
        qty,
        unitPricePaisa: cat.pricePaisa,
        discountPaisa: 0,
        modifiers: [{ groupId: 'mg-spice', optionId: 'sp-reg', label: 'Regular', urduLabel: 'نارمل', badgeColor: 'slate', pricePaisa: 0 }],
      });
    });

    const ccDualTax = isModuleActive('P-01') || isModuleActive('P-02') || isModuleActive('P-03');
    const ccZatca = isModuleActive('P-09');
    const ccTaxCfg = db.taxConfig || { cashTaxBps: 0, digitalTaxBps: 0, dualTaxEnabled: false, taxAuthority: 'NONE' };
    const ccProfile = db.enterpriseProfile || buildDefaultBusinessProfile(db.branchName);
    const ccTaxChargeable = isOrderTaxChargeable({ taxConfig: ccTaxCfg, profile: ccProfile, dualTaxEnabled: ccDualTax, zatcaEnabled: ccZatca });
    const ccTaxExempt = false;
    const ccFlatVatBps = ccProfile.taxMode === 'VAT_FLAT'
      ? Math.round(Math.max(0, Math.min(30, Number(ccProfile.flatTaxRatePct ?? 15))) * 100)
      : null;
    const { taxPaisa, taxRateLabel } = computeDualTax(
      subtotalPaisa,
      [{ method: 'CASH', amountPaisa: subtotalPaisa }],
      ccDualTax && ccTaxChargeable,
      ccZatca && ccTaxChargeable,
      ccTaxExempt,
      {
        cashTaxBps: ccFlatVatBps !== null ? ccFlatVatBps : ccTaxCfg.cashTaxBps,
        digitalTaxBps: ccFlatVatBps !== null ? ccFlatVatBps : ccTaxCfg.digitalTaxBps,
      }
    );
    const totalPaisa = subtotalPaisa + taxPaisa + feePaisa;

    const order: Order = {
      id: `ord-${seq}`,
      orderNumber: `#${seq}`,
      idempotencyKey: `cc-${seq}`,
      shiftId: db.currentShift.id,
      channel: 'DELIVERY',
      customerId: cust.id,
      customerName: cust.name,
      deliveryZone: zoneLabel || cust.address,
      deliveryFeePaisa: feePaisa,
      status: 'FIRED',
      items: orderItems,
      subtotalPaisa,
      discountPaisa: 0,
      taxPaisa,
      taxRateLabel,
      tipPaisa: 0,
      totalPaisa,
      tenders: [{ id: `t-${seq}`, method: 'CASH', amountPaisa: totalPaisa, reference: 'COD Pending Rider' }],
      changeDuePaisa: 0,
      createdAt: new Date().toISOString(),
    };
    db.orders.unshift(order);

    depleteOrderInventory(orderItems, 'DELIVERY', order.orderNumber, false);
    // GL-2: Post Call-Centre COD delivery order & live recipe COGS to GL
    addBalancedJournal(`ORD-${order.orderNumber}`, 'Call Centre Delivery', `Call Center COD Order ${order.orderNumber} (${taxRateLabel})`, [
      { accountCode: '1105', accountName: 'Rider COD Receivable', debitPaisa: totalPaisa, creditPaisa: 0 },
      { accountCode: '4001', accountName: 'Food Sales', debitPaisa: 0, creditPaisa: subtotalPaisa },
      ...((order.deliveryFeePaisa || 0) > 0 ? [{ accountCode: '4003', accountName: 'Delivery Income', debitPaisa: 0, creditPaisa: order.deliveryFeePaisa || 0 }] : []),
      ...(taxPaisa > 0 ? [{ accountCode: '2201', accountName: 'Sales Tax Payable — PRA', debitPaisa: 0, creditPaisa: taxPaisa }] : []),
    ]);
    postOrderRecipeCogsToGl(order.orderNumber, 'CALL_CENTER', orderItems);

    if (isModuleActive('M-01')) {
      db.kdsTickets.push({
        id: `kds-${seq}`,
        orderId: order.id,
        orderNumber: order.orderNumber,
        channel: 'DELIVERY',
        waiterOrCashier: `Call Center · ${cust.phone}`,
        stationFilter: 'All',
        status: 'HOLD_FOR_RIDER',
        createdAt: order.createdAt,
        elapsedSecondsOffset: 0,
        items: order.items,
      });
    }
    enqueueKotPrintJobs(
      { orderId: order.id, orderNumber: order.orderNumber, channel: 'DELIVERY', waiterOrCashier: `Call Center · ${cust.phone}` },
      order.items
    );
    addAudit(getCurrentUser()?.name ?? 'System', 'SYSTEM', 'CALL_CENTER_INTAKE', `Created COD Delivery ${order.orderNumber} (${orderItems.length} lines) for ${cust.name} · ${zoneLabel || cust.address}.`);
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/inventory/auto-po', requireModule('E-07'), (req, res) => {
    const { ingredientId, supplierName, supplierPhone, qtyOverride } = req.body as {
      ingredientId: string;
      supplierName?: string;
      supplierPhone?: string;
      qtyOverride?: number;
    };
    // No default supplier or phone: a PO needs a real named supplier.
    if (!supplierName?.trim() || !supplierPhone?.trim()) {
      res.status(400).json({
        error: 'SUPPLIER_REQUIRED',
        message: 'Supplier name and supplier phone are required to generate a purchase order.',
      });
      return;
    }
    const ing = db.ingredients.find((i) => i.id === ingredientId);
    if (!ing) {
      res.status(404).json({ error: 'INGREDIENT_NOT_FOUND' });
      return;
    }
    const poQty = qtyOverride && qtyOverride > 0 ? qtyOverride : Math.max(10, ing.reorderLevel * 2);
    const costPaisa = Math.round(poQty * ing.avgCostPaisa);
    const poNum = `PO-B2B-${103 + db.enterprise.supplierPOs.length}`;
    db.enterprise.supplierPOs.unshift({
      id: `po-${Date.now()}`,
      poNumber: poNum,
      supplierName: supplierName.trim(),
      supplierPhone: supplierPhone.trim(),
      ingredientId: ing.id,
      ingredientName: ing.name,
      qty: poQty,
      unit: ing.unit,
      unitRatePaisa: ing.avgCostPaisa,
      totalPaisa: costPaisa,
      channel: 'WHATSAPP',
      // QUEUED until a real dispatch confirms delivery — never SENT_WA upfront.
      status: 'QUEUED' as unknown as 'SENT_WA',
      createdAt: new Date().toISOString(),
    });
    addAudit('System', 'SYSTEM', 'SUPPLIER_AUTO_PO_QUEUED', `Queued WhatsApp ${poNum} for +${poQty}${ing.unit} ${ing.name} to ${supplierName.trim()} awaiting dispatch and rate confirmation.`);
    saveDb();
    res.json(getPublicContext());
  });

  app.get('/api/v1/inventory/alerts', requireModule('M-04'), (_req, res) => {
    const alerts = computeLowStockAlerts(db.ingredients, db.catalog);
    res.json({
      totalAlerts: alerts.length,
      outOfStockCount: alerts.filter((a) => a.severity === 'OUT_OF_STOCK').length,
      criticalCount: alerts.filter((a) => a.severity === 'CRITICAL').length,
      alerts,
    });
  });

  const getTenantBatches = (_tid: string): InventoryBatch[] => {
    if (!Array.isArray(db.inventoryBatches)) {
      db.inventoryBatches = [];
    }
    return db.inventoryBatches;
  };

  app.post('/api/v1/inventory/batches', requireModule('M-04'), (req, res) => {
    const { ingredientId, lotNumber, qty, expiryDate, unitCostPaisa, grnNumber } = req.body as {
      ingredientId: string;
      lotNumber: string;
      qty: number;
      expiryDate: string;
      unitCostPaisa?: number;
      grnNumber?: string;
    };
    const ing = db.ingredients.find((i) => i.id === ingredientId);
    if (!ing || !lotNumber?.trim() || !(qty > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate || '')) {
      res.status(400).json({ error: 'INVALID_BATCH', message: 'Valid ingredientId, lotNumber, positive qty, and YYYY-MM-DD expiryDate are required.' });
      return;
    }
    const batch: InventoryBatch = {
      id: `lot-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      ingredientId: ing.id,
      lotNumber: lotNumber.trim().toUpperCase(),
      qtyRemaining: Number(qty.toFixed(3)),
      unit: ing.unit,
      expiryDate,
      receivedAt: new Date().toISOString(),
      unitCostPaisa: Math.max(0, Math.round(unitCostPaisa ?? ing.avgCostPaisa)),
      grnNumber: grnNumber?.trim(),
    };
    const batches = getTenantBatches(getActiveTenantId());
    batches.unshift(batch);
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'INVENTORY_BATCH_REGISTERED',
      `Registered FEFO lot ${batch.lotNumber} for ${ing.name}: ${batch.qtyRemaining}${ing.unit} exp ${batch.expiryDate}.`
    );
    res.json({ batch, totalBatches: batches.length });
  });

  app.get('/api/v1/inventory/batches/fefo-alerts', requireModule('M-04'), (req, res) => {
    const warningDays = req.query.warningDays !== undefined
      ? Math.max(1, Math.min(90, Number(req.query.warningDays) || 5))
      : Math.max(0, Math.min(90, adminSettingNumber('inventoryExpiryWarningDays')));
    const batches = getTenantBatches(getActiveTenantId());
    const alerts = computeExpiringBatches(batches, db.ingredients, warningDays);
    res.json({
      warningDays,
      expiredCount: alerts.filter((a) => a.status === 'EXPIRED').length,
      expiringSoonCount: alerts.filter((a) => a.status === 'EXPIRING_SOON').length,
      totalAtRiskPaisa: alerts.reduce((s, a) => s + a.atRiskValuePaisa, 0),
      alerts,
    });
  });

  app.post('/api/v1/inventory/batches/allocate', requireModule('M-04'), (req, res) => {
    const { ingredientId, qty, commit = false } = req.body as { ingredientId: string; qty: number; commit?: boolean };
    if (!ingredientId || !(qty > 0)) {
      res.status(400).json({ error: 'INVALID_ALLOCATION', message: 'Valid ingredientId and positive qty required.' });
      return;
    }
    const batches = getTenantBatches(getActiveTenantId()).filter((b) => b.ingredientId === ingredientId);
    const result = allocateFefoBatches(batches, qty);
    if (commit && result.allocatedQty > 0) {
      for (const alloc of result.allocations) {
        const b = batches.find((x) => x.id === alloc.batchId);
        if (b) b.qtyRemaining = Math.max(0, Number((b.qtyRemaining - alloc.qtyTaken).toFixed(3)));
      }
    }
    res.json({ committed: Boolean(commit), result });
  });

  app.post('/api/v1/inventory/po/:id/receive', requireModule('M-04'), async (req, res) => {
    const po = db.enterprise.supplierPOs.find((x) => x.id === req.params.id);
    if (!po) {
      res.status(404).json({ error: 'PO_NOT_FOUND', message: 'Purchase order not found.' });
      return;
    }
    if (po.status === 'RECEIVED_GRN') {
      res.status(409).json({ error: 'PO_ALREADY_RECEIVED', message: `${po.poNumber} has already been received via ${po.grnNumber || 'GRN'}.` });
      return;
    }
    const { receivedQty, unitRatePaisa, paymentMode = 'CREDIT_AP', managerPin } = req.body as {
      receivedQty?: number;
      unitRatePaisa?: number;
      paymentMode?: 'CREDIT_AP' | 'CASH_TILL';
      managerPin?: string;
    };
    const mgr = verifyManagerOrOwnerPin(managerPin);
    const actorRole = getCurrentUser()?.role;
    const isPrivileged = actorRole === 'MANAGER' || actorRole === 'OWNER' || actorRole === 'PLATFORM_ADMIN';
    if (!isPrivileged && !mgr) {
      res.status(403).json({ error: 'MANAGER_APPROVAL_REQUIRED', message: 'Manager or Owner authorization required to post GRN receipt.' });
      return;
    }
    const ing = db.ingredients.find((i) => i.id === po.ingredientId);
    if (!ing) {
      res.status(404).json({ error: 'INGREDIENT_NOT_FOUND', message: 'Linked ingredient not found.' });
      return;
    }
    const finalQty = Number(receivedQty && receivedQty > 0 ? receivedQty : po.qty);
    const finalRate = Math.max(0, Math.round(unitRatePaisa && unitRatePaisa > 0 ? unitRatePaisa : po.unitRatePaisa));
    const whStateForRate = ensureTenantWarehouseState(getActiveTenantId());
    const rateCheck = checkVendorContractRateSpike({
      contracts: whStateForRate.contracts,
      supplierName: po.supplierName,
      ingredientId: ing.id,
      proposedRatePaisa: finalRate,
    });
    if (!rateCheck.ok && !mgr) {
      res.status(409).json({
        error: 'VENDOR_RATE_SPIKE_BLOCKED',
        message: `GRN rate exceeds contracted rate by ${rateCheck.variancePct}% (max allowed ${rateCheck.maxVariancePct}%). Manager/Owner PIN override required.`,
      });
      return;
    }
    const costCalc = computeWeightedAvgCostPaisa({
      currentQty: ing.stockQty,
      currentAvgCostPaisa: ing.avgCostPaisa,
      receivedQty: finalQty,
      unitRatePaisa: finalRate,
    });

    ing.stockQty = costCalc.nextStockQty;
    ing.avgCostPaisa = costCalc.nextAvgCostPaisa;

    const grnNumber = `GRN-${Date.now().toString().slice(-6)}`;
    const jrnLines = buildGrnJournalLines(costCalc.receivedValuePaisa, paymentMode);
    const jrn = addBalancedJournal(
      grnNumber,
      'M-04 GRN Receiving',
      `GRN ${grnNumber} for ${po.poNumber}: +${finalQty}${ing.unit} ${ing.name} from ${po.supplierName}`,
      jrnLines
    );

    const approverName = mgr ? `${mgr.name} (${mgr.role})` : `${getCurrentUser()?.name ?? 'System'} (${actorRole ?? 'SYSTEM'})`;
    po.status = 'RECEIVED_GRN';
    po.receivedQty = finalQty;
    po.unitRatePaisa = finalRate;
    po.totalPaisa = costCalc.receivedValuePaisa;
    po.receivedAt = new Date().toISOString();
    po.receivedBy = approverName;
    po.grnNumber = grnNumber;
    po.journalId = jrn.id;

    db.stockLogs.unshift({
      id: `sl-grn-${Date.now()}`,
      type: 'GRN_RECEIPT',
      ingredientName: ing.name,
      qtyDelta: finalQty,
      unit: ing.unit,
      costPaisa: costCalc.receivedValuePaisa,
      reason: `GRN ${grnNumber} (${po.poNumber} · ${po.supplierName})`,
      authorizedBy: approverName,
      createdAt: new Date().toISOString(),
    });

    addAudit(
      mgr?.name ?? getCurrentUser()?.name ?? 'System',
      mgr?.role ?? actorRole ?? 'MANAGER',
      'INVENTORY_GRN_RECEIVED',
      `Received ${grnNumber} for ${po.poNumber}: +${finalQty}${ing.unit} ${ing.name} @ Rs ${Math.round(finalRate / 100)}/${ing.unit} (Journal ${jrn.id}).`
    );
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('INVENTORY_GRN_RECEIVED'));
    res.json({ grnNumber, journalId: jrn.id, po, ingredient: ing, context: getPublicContext() });
  });

  // 10B. Multi-Warehouse ERP (Main Warehouse <-> Kitchen Warehouse, Central Kitchen Production, Variance, Contracts, RTV & Fraud Radar)
  const ensureTenantWarehouseState = (_tid: string) => {
    if (!Array.isArray(db.warehouses) || db.warehouses.length === 0) {
      db.warehouses = buildDefaultWarehouses();
    }
    if (!Array.isArray(db.warehouseBalances) || db.warehouseBalances.length === 0) {
      const nowIso = new Date().toISOString();
      db.warehouseBalances = db.ingredients.map((ing) => ({
        warehouseId: 'wh-main',
        ingredientId: ing.id,
        qtyOnHand: ing.stockQty,
        parLevel: Math.max(10, ing.reorderLevel * 2),
        reorderPoint: ing.reorderLevel,
        avgCostPaisa: ing.avgCostPaisa,
        updatedAt: nowIso,
      }));
    }
    if (!Array.isArray(db.warehouseTransfers)) db.warehouseTransfers = [];
    if (!Array.isArray(db.productionBatches)) db.productionBatches = [];
    if (!Array.isArray(db.vendorContracts)) db.vendorContracts = [];
    if (!Array.isArray(db.rtvNotes)) db.rtvNotes = [];
    return {
      warehouses: db.warehouses,
      balances: db.warehouseBalances,
      transfers: db.warehouseTransfers,
      production: db.productionBatches,
      contracts: db.vendorContracts,
      rtvs: db.rtvNotes,
    };
  };

  app.get('/api/v1/warehouses', requireModule('M-04'), (_req, res) => {
    const st = ensureTenantWarehouseState(getActiveTenantId());
    res.json({
      warehouses: st.warehouses,
      balances: st.balances,
      transfers: st.transfers.slice(0, 50),
      productionBatches: st.production.slice(0, 50),
      vendorContracts: st.contracts,
      rtvNotes: st.rtvs.slice(0, 50),
      movements: buildStockMovements({
        transfers: st.transfers,
        warehouses: st.warehouses,
        rtvNotes: st.rtvs,
        productionBatches: st.production,
        supplierPOs: db.enterprise?.supplierPOs || [],
      }).slice(0, 200),
    });
  });

  app.post('/api/v1/warehouses', requireModule('M-04'), (req, res) => {
    const { code, name, type, temperatureZone = 'AMBIENT' } = req.body as {
      code: string;
      name: string;
      type: WarehouseLocation['type'];
      temperatureZone?: WarehouseLocation['temperatureZone'];
    };
    const st = ensureTenantWarehouseState(getActiveTenantId());
    const cleanCode = (code || '').trim().toUpperCase();
    if (!cleanCode || !name?.trim()) {
      res.status(400).json({ error: 'INVALID_WAREHOUSE', message: 'Warehouse code and name are required.' });
      return;
    }
    if (st.warehouses.some((w) => w.code === cleanCode)) {
      res.status(409).json({ error: 'WAREHOUSE_CODE_EXISTS', message: `Warehouse code ${cleanCode} already exists.` });
      return;
    }
    const wh: WarehouseLocation = {
      id: `wh-${Date.now()}`,
      code: cleanCode,
      name: name.trim(),
      type: type || 'KITCHEN_STORE',
      temperatureZone,
      active: true,
    };
    st.warehouses.push(wh);
    saveDb();
    addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'WAREHOUSE_CREATED', `Created warehouse ${wh.code} (${wh.name}).`);
    res.json({ warehouse: wh, warehouses: st.warehouses });
  });

  app.post('/api/v1/warehouses/transfers', requireModule('M-04'), (req, res) => {
    const { fromWarehouseId = 'wh-main', toWarehouseId = 'wh-kitchen', kind = 'KITCHEN_REQUISITION', lines } = req.body as {
      fromWarehouseId?: string;
      toWarehouseId?: string;
      kind?: WarehouseTransferOrder['kind'];
      lines: { ingredientId: string; requestedQty: number }[];
    };
    const st = ensureTenantWarehouseState(getActiveTenantId());
    if (fromWarehouseId === toWarehouseId || !Array.isArray(lines) || lines.length === 0) {
      res.status(400).json({ error: 'INVALID_TRANSFER', message: 'Distinct source/destination warehouses and at least one item line are required.' });
      return;
    }
    if (!st.warehouses.some((w) => w.id === fromWarehouseId) || !st.warehouses.some((w) => w.id === toWarehouseId)) {
      res.status(400).json({ error: 'WAREHOUSE_NOT_FOUND', message: 'Select a valid From warehouse and To warehouse.' });
      return;
    }
    if (!['KITCHEN_REQUISITION', 'INTER_BRANCH', 'RETURN_TO_MAIN'].includes(kind)) {
      res.status(400).json({ error: 'INVALID_TRANSFER_KIND', message: 'Movement type must be Stock Issue, Stock Transfer or Stock Return.' });
      return;
    }
    const mappedLines = lines
      .map((l) => {
        const ing = db.ingredients.find((i) => i.id === l.ingredientId);
        if (!ing || !(l.requestedQty > 0)) return null;
        return {
          ingredientId: ing.id,
          ingredientName: ing.name,
          unit: ing.unit,
          requestedQty: Number(l.requestedQty.toFixed(3)),
          issuedQty: 0,
          receivedQty: 0,
          unitCostPaisa: ing.avgCostPaisa,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
    if (mappedLines.length === 0) {
      res.status(400).json({ error: 'NO_VALID_TRANSFER_LINES', message: 'No valid ingredients found in transfer request.' });
      return;
    }
    const transfer: WarehouseTransferOrder = {
      id: `trf-${Date.now()}`,
      transferNo: `SIN-${1001 + st.transfers.length}`,
      fromWarehouseId,
      toWarehouseId,
      kind,
      status: 'REQUESTED',
      lines: mappedLines,
      totalValuePaisa: mappedLines.reduce((s, l) => s + Math.round(l.requestedQty * l.unitCostPaisa), 0),
      transitVariancePaisa: 0,
      requestedBy: getCurrentUser()?.name ?? 'System',
      createdAt: new Date().toISOString(),
    };
    st.transfers.unshift(transfer);
    saveDb();
    addAudit(transfer.requestedBy, getCurrentUser()?.role ?? 'SYSTEM', 'WAREHOUSE_REQUISITION_CREATED', `Created ${transfer.transferNo} (${fromWarehouseId} -> ${toWarehouseId}) for ${mappedLines.length} SKU(s).`);
    res.json({ transfer });
  });

  app.post('/api/v1/warehouses/transfers/:id/approve', requireModule('M-04'), (req, res) => {
    const st = ensureTenantWarehouseState(getActiveTenantId());
    const transfer = st.transfers.find((t) => t.id === req.params.id);
    if (!transfer) {
      res.status(404).json({ error: 'TRANSFER_NOT_FOUND' });
      return;
    }
    const result = approveWarehouseTransfer({
      transfer,
      approvedBy: getCurrentUser()?.name ?? 'System',
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    addAudit(transfer.approvedBy || 'System', getCurrentUser()?.role ?? 'SYSTEM', 'WAREHOUSE_SIN_APPROVED', `Approved ${transfer.transferNo} (${transfer.fromWarehouseId} -> ${transfer.toWarehouseId}).`);
    saveDb();
    res.json({ transfer });
  });

  app.post('/api/v1/warehouses/transfers/:id/issue', requireModule('M-04'), (req, res) => {
    const st = ensureTenantWarehouseState(getActiveTenantId());
    const transfer = st.transfers.find((t) => t.id === req.params.id);
    if (!transfer) {
      res.status(404).json({ error: 'TRANSFER_NOT_FOUND' });
      return;
    }
    const { issuedLines } = (req.body || {}) as { issuedLines?: { ingredientId: string; issuedQty: number; lotNumber?: string }[] };
    const result = issueWarehouseTransfer({
      transfer,
      balances: st.balances,
      issuedLines,
      issuedBy: getCurrentUser()?.name ?? 'System',
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    if (result.journalLines.length > 0) {
      const jrn = addBalancedJournal(
        transfer.transferNo,
        'Warehouse ERP Transfer Issue',
        `Issued ${transfer.transferNo} (${transfer.fromWarehouseId} -> ${transfer.toWarehouseId}) into transit`,
        result.journalLines
      );
      transfer.issueJournalId = jrn.id;
    }
    addAudit(transfer.issuedBy || 'System', getCurrentUser()?.role ?? 'SYSTEM', 'WAREHOUSE_SIN_ISSUED', `Issued ${transfer.transferNo} (Rs ${Math.round(result.totalIssuedValuePaisa / 100)}) into transit.`);
    saveDb();
    res.json({ transfer, totalIssuedValuePaisa: result.totalIssuedValuePaisa });
  });

  app.post('/api/v1/warehouses/transfers/:id/receive', requireModule('M-04'), async (req, res) => {
    const st = ensureTenantWarehouseState(getActiveTenantId());
    const transfer = st.transfers.find((t) => t.id === req.params.id);
    if (!transfer) {
      res.status(404).json({ error: 'TRANSFER_NOT_FOUND' });
      return;
    }
    const { receivedLines } = (req.body || {}) as { receivedLines?: { ingredientId: string; receivedQty: number }[] };
    const result = receiveWarehouseTransfer({
      transfer,
      balances: st.balances,
      receivedLines,
      receivedBy: getCurrentUser()?.name ?? 'System',
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    if (result.journalLines.length > 0) {
      const jrn = addBalancedJournal(
        transfer.transferNo,
        'Warehouse ERP Transfer',
        `Received ${transfer.transferNo} (${transfer.fromWarehouseId} -> ${transfer.toWarehouseId})`,
        result.journalLines
      );
      transfer.journalId = jrn.id;
    }
    addAudit(
      transfer.receivedBy || 'Kitchen Manager',
      getCurrentUser()?.role ?? 'SYSTEM',
      'WAREHOUSE_TRANSFER_RECEIVED',
      `Received ${transfer.transferNo} into ${transfer.toWarehouseId} (Transit variance: Rs ${Math.round(result.transitVariancePaisa / 100)}).`,
      result.transitVariancePaisa !== 0 ? 'WARNING' : 'INFO'
    );
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('WAREHOUSE_TRANSFER_RECEIVED'));
    res.json({ transfer, receivedValuePaisa: result.receivedValuePaisa, transitVariancePaisa: result.transitVariancePaisa });
  });

  app.post('/api/v1/warehouses/production', requireModule('M-04'), async (req, res) => {
    const st = ensureTenantWarehouseState(getActiveTenantId());
    const { outputName, outputIngredientId, sourceWarehouseId = 'wh-main', outputWarehouseId = 'wh-kitchen', inputs, outputQty, outputUnit = 'kg', expiryDate, lotNumber } = req.body as {
      outputName: string;
      outputIngredientId?: string;
      sourceWarehouseId?: string;
      outputWarehouseId?: string;
      inputs: { ingredientId: string; qtyUsed: number }[];
      outputQty: number;
      outputUnit?: string;
      expiryDate: string;
      lotNumber: string;
    };
    const resolvedInputs = (inputs || [])
      .map((i) => {
        const ing = db.ingredients.find((x) => x.id === i.ingredientId);
        if (!ing) return null;
        return { ingredientId: ing.id, ingredientName: ing.name, qtyUsed: i.qtyUsed, unit: ing.unit };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    const prod = executeCentralKitchenProduction({
      batchNo: `CK-PRD-${1001 + st.production.length}`,
      outputName: outputName || '',
      outputIngredientId,
      sourceWarehouseId,
      outputWarehouseId,
      inputs: resolvedInputs,
      outputQty,
      outputUnit,
      expiryDate: expiryDate || new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10),
      lotNumber: lotNumber || `PREP-${Date.now().toString().slice(-5)}`,
      createdBy: getCurrentUser()?.name ?? 'System',
      balances: st.balances,
    });
    if (!prod.ok) {
      res.status(prod.status).json({ error: prod.error, message: prod.message });
      return;
    }
    if (prod.journalLines.length > 0) {
      const jrn = addBalancedJournal(
        prod.batch.batchNo,
        'Central Kitchen Production',
        `Manufactured ${prod.batch.outputQty}${prod.batch.outputUnit} ${prod.batch.outputName} (Lot ${prod.batch.lotNumber})`,
        prod.journalLines
      );
      prod.batch.journalId = jrn.id;
    }
    st.production.unshift(prod.batch);
    addAudit(prod.batch.createdBy, getCurrentUser()?.role ?? 'SYSTEM', 'CENTRAL_KITCHEN_BATCH_COMPLETED', `Produced ${prod.batch.batchNo}: ${prod.batch.outputQty}${prod.batch.outputUnit} ${prod.batch.outputName}.`);
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('CENTRAL_KITCHEN_PRODUCTION'));
    res.json({ batch: prod.batch });
  });

  app.post('/api/v1/warehouses/kitchen-variance', requireModule('M-04'), (req, res) => {
    const { rows } = (req.body || {}) as {
      rows: {
        ingredientId: string;
        openingQty: number;
        issuedFromMainQty: number;
        closingCountQty: number;
        loggedWastageQty: number;
        theoreticalPosQty: number;
      }[];
    };
    if (!Array.isArray(rows) || rows.length === 0) {
      res.status(400).json({ error: 'INVALID_ROWS', message: 'Provide kitchen variance rows.' });
      return;
    }
    const enriched = rows
      .map((r) => {
        const ing = db.ingredients.find((i) => i.id === r.ingredientId);
        if (!ing) return null;
        return { ...r, ingredientName: ing.name, unit: ing.unit, avgCostPaisa: ing.avgCostPaisa };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
    const report = computeKitchenTheoreticalVsActualVariance(enriched);
    res.json(report);
  });

  app.post('/api/v1/warehouses/vendor-contracts', requireModule('M-04'), (req, res) => {
    const { supplierName, ingredientId, contractedRatePaisa, maxVariancePct = 5, validUntil } = req.body as {
      supplierName: string;
      ingredientId: string;
      contractedRatePaisa: number;
      maxVariancePct?: number;
      validUntil: string;
    };
    if (!supplierName?.trim() || !ingredientId || !(contractedRatePaisa > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(validUntil || '')) {
      res.status(400).json({ error: 'INVALID_CONTRACT', message: 'Supplier name, ingredientId, positive contractedRatePaisa, and YYYY-MM-DD validUntil required.' });
      return;
    }
    const st = ensureTenantWarehouseState(getActiveTenantId());
    const contract: VendorRateContract = {
      id: `vc-${Date.now()}`,
      supplierName: supplierName.trim(),
      ingredientId,
      contractedRatePaisa: Math.round(contractedRatePaisa),
      maxVariancePct: Math.max(0, Number(maxVariancePct) || 5),
      validUntil,
    };
    st.contracts.unshift(contract);
    saveDb();
    res.json({ contract });
  });

  app.post('/api/v1/warehouses/rtv', requireModule('M-04'), async (req, res) => {
    const { supplierName, warehouseId = 'wh-main', ingredientId, qty, unitRatePaisa, reason } = req.body as {
      supplierName: string;
      warehouseId?: string;
      ingredientId: string;
      qty: number;
      unitRatePaisa?: number;
      reason: string;
    };
    const st = ensureTenantWarehouseState(getActiveTenantId());
    const ing = db.ingredients.find((i) => i.id === ingredientId);
    const bal = st.balances.find((b) => b.warehouseId === warehouseId && b.ingredientId === ingredientId);
    if (!ing || !supplierName?.trim() || !(qty > 0) || !reason?.trim()) {
      res.status(400).json({ error: 'INVALID_RTV', message: 'Supplier, ingredient, positive qty, and reason are required.' });
      return;
    }
    if (!bal || bal.qtyOnHand < qty) {
      res.status(409).json({ error: 'INSUFFICIENT_WAREHOUSE_STOCK', message: 'Not enough stock in warehouse to return to vendor.' });
      return;
    }
    const rate = Math.max(0, Math.round(unitRatePaisa ?? bal.avgCostPaisa));
    const totalPaisa = Math.round(qty * rate);
    bal.qtyOnHand = Number((bal.qtyOnHand - qty).toFixed(3));
    bal.updatedAt = new Date().toISOString();

    const rtvNumber = `RTV-${1001 + st.rtvs.length}`;
    const jrn = addBalancedJournal(
      rtvNumber,
      'M-04 Return-to-Vendor',
      `RTV Debit Note ${rtvNumber} to ${supplierName.trim()}: -${qty}${ing.unit} ${ing.name} (${reason.trim()})`,
      buildRtvDebitNoteJournalLines(totalPaisa)
    );
    const note: ReturnToVendorNote = {
      id: `rtv-${Date.now()}`,
      rtvNumber,
      supplierName: supplierName.trim(),
      warehouseId,
      ingredientId: ing.id,
      ingredientName: ing.name,
      qty,
      unit: ing.unit,
      unitRatePaisa: rate,
      totalPaisa,
      reason: reason.trim(),
      journalId: jrn.id,
      authorizedBy: getCurrentUser()?.name ?? 'System',
      createdAt: new Date().toISOString(),
    };
    st.rtvs.unshift(note);
    addAudit(note.authorizedBy, getCurrentUser()?.role ?? 'SYSTEM', 'VENDOR_RTV_DEBIT_NOTE', `Posted ${rtvNumber} for Rs ${Math.round(totalPaisa / 100)} against ${note.supplierName}.`, 'WARNING');
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('VENDOR_RTV_DEBIT_NOTE'));
    res.json({ rtvNote: note, journalId: jrn.id });
  });

  app.get('/api/v1/analytics/fraud-radar', (_req, res) => {
    const radar = computeFraudAndShrinkageRadar({ orders: db.orders, auditLogs: db.auditLogs });
    res.json(radar);
  });

  // 11. Customers & Corporate Khata (Core + M-07)
  app.post('/api/v1/customers/create', (req, res) => {
    const { name, phone, address, creditLimitPaisa } = req.body as {
      name: string;
      phone: string;
      address?: string;
      creditLimitPaisa?: number;
    };
    if (!name?.trim() || !phone?.trim()) {
      res.status(400).json({ error: 'INVALID_CUSTOMER', message: 'Customer name and phone number are required.' });
      return;
    }
    const newCust = {
      id: `cust-${Date.now()}`,
      name: name.trim(),
      phone: phone.trim(),
      address: address?.trim() || '',
      creditLimitPaisa: Math.max(0, Math.round(creditLimitPaisa || 0)),
      currentDuePaisa: 0,
      loyaltyCashbackPaisa: 0,
    };
    db.customers.unshift(newCust);
    addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'CUSTOMER_CREATED', `Created Khata profile for ${newCust.name} (${newCust.phone}, Limit ${Math.round(newCust.creditLimitPaisa / 100)}).`);
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/customers/collect-due', async (req, res) => {
    const { customerId, amountPaisa, method, sendWhatsAppReceipt } = req.body as {
      customerId: string;
      amountPaisa: number;
      method: 'CASH' | 'JAZZCASH' | 'RAAST' | 'EASYPAISA';
      sendWhatsAppReceipt?: boolean;
    };
    const cust = db.customers.find((c) => c.id === customerId);
    if (!cust || !amountPaisa || amountPaisa <= 0) {
      res.status(400).json({ error: 'INVALID_COLLECTION', message: 'Select a customer and positive collection amount.' });
      return;
    }
    const collected = Math.min(cust.currentDuePaisa, Math.round(amountPaisa));
    if (collected <= 0) {
      res.status(409).json({ error: 'NO_DUE_BALANCE', message: `${cust.name} has zero outstanding Khata balance.` });
      return;
    }
    cust.currentDuePaisa -= collected;
    const refNo = `UDH-${Date.now().toString().slice(-4)}`;
    addBalancedJournal(refNo, 'Core Udhaar Collection', `Collected due from ${cust.name} via ${method}`, [
      { accountCode: method === 'CASH' ? '1001' : '1020', accountName: method === 'CASH' ? 'Cash in Till Drawer' : `${method} Clearing`, debitPaisa: collected, creditPaisa: 0 },
      { accountCode: '1101', accountName: 'Accounts Receivable (Khata)', debitPaisa: 0, creditPaisa: collected },
    ]);
    db.khataEvents = db.khataEvents || [];
    db.khataEvents.unshift({
      id: `kht-${Date.now()}`,
      customerId: cust.id,
      customerName: cust.name,
      eventKind: 'DUE_COLLECTION',
      amountPaisa: collected,
      method,
      referenceNo: refNo,
      authorizedBy: getCurrentUser()?.name ?? 'System',
      runningBalancePaisa: cust.currentDuePaisa,
      createdAt: new Date().toISOString(),
    });
    if (sendWhatsAppReceipt) {
      pushSendqonMessage({
        recipientPhone: cust.phone,
        recipientName: cust.name,
        category: 'UDHAAR',
        messageBody: `Khata Receipt (${refNo}) — Received Rs ${Math.round(collected / 100).toLocaleString()} via ${method} at ${db.branchName}. Remaining Khata balance: Rs ${Math.round(cust.currentDuePaisa / 100).toLocaleString()}.`,
        status: 'QUEUED_LOCAL',
      });
    }
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'KHATA_DUE_COLLECTED',
      `Collected Rs ${Math.round(collected / 100)} from ${cust.name} via ${method} (Ref ${refNo}, Remaining Rs ${Math.round(cust.currentDuePaisa / 100)}).`
    );
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('KHATA_DUE_COLLECTED'));
    res.json({
      ...getPublicContext(),
      collectionReceipt: {
        refNo,
        customerName: cust.name,
        collectedPaisa: collected,
        remainingDuePaisa: cust.currentDuePaisa,
        method,
      },
    });
  });

  // CORE-05: Chronological Customer Khata Statement & Sendqon WhatsApp Reminder
  app.get('/api/v1/customers/:id/khata-statement', (req, res) => {
    const cust = db.customers.find((c) => c.id === req.params.id);
    if (!cust) {
      res.status(404).json({ error: 'CUSTOMER_NOT_FOUND', message: 'Customer not found.' });
      return;
    }
    const statement = buildCustomerKhataStatement({
      customer: cust,
      orders: db.orders,
      khataEvents: db.khataEvents || [],
    });
    res.json(statement);
  });

  app.post('/api/v1/customers/:id/khata-reminder', async (req, res) => {
    const cust = db.customers.find((c) => c.id === req.params.id);
    if (!cust) {
      res.status(404).json({ error: 'CUSTOMER_NOT_FOUND', message: 'Customer not found.' });
      return;
    }
    const msg = pushSendqonMessage({
      recipientPhone: cust.phone,
      recipientName: cust.name,
      category: 'UDHAAR',
      messageBody: `Assalam-o-Alaikum ${cust.name}, your current Khata balance at ${db.branchName} is Rs ${Math.round(cust.currentDuePaisa / 100).toLocaleString()} (Limit Rs ${Math.round(cust.creditLimitPaisa / 100).toLocaleString()}). Settle via Cash, Raast, or JazzCash at counter.`,
      status: 'QUEUED_LOCAL',
    });
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'KHATA_REMINDER_DISPATCHED',
      `Queued Sendqon WhatsApp Khata reminder to ${cust.name} (${cust.phone}) for Rs ${Math.round(cust.currentDuePaisa / 100)}.`
    );
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('KHATA_REMINDER'));
    res.json({ message: msg, context: getPublicContext() });
  });

  // CORE-06: Chart of Accounts & Strict Balanced Manual Journal Entry Endpoint
  app.get('/api/v1/accounting/period-lock', (_req, res) => {
    res.json({ lockedThroughDate: db.accountingPeriodLockDate || null });
  });

  app.post('/api/v1/accounting/period-lock', (req, res) => {
    const { lockedThroughDate } = req.body as { lockedThroughDate: string };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(lockedThroughDate || '')) {
      res.status(400).json({ error: 'INVALID_LOCK_DATE', message: 'Provide lockedThroughDate in YYYY-MM-DD format.' });
      return;
    }
    db.accountingPeriodLockDate = lockedThroughDate;
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'ACCOUNTING_PERIOD_LOCKED',
      `Locked accounting ledger through ${lockedThroughDate}.`,
      'WARNING'
    );
    saveDb();
    res.json({ lockedThroughDate });
  });

  app.post('/api/v1/accounting/journals/:id/reverse', async (req, res) => {
    const original = db.journals.find((j) => j.id === req.params.id);
    if (!original) {
      res.status(404).json({ error: 'JOURNAL_NOT_FOUND', message: 'Journal entry not found.' });
      return;
    }
    if (original.reversedByJournalId) {
      res.status(409).json({
        error: 'JOURNAL_ALREADY_REVERSED',
        message: `Journal ${original.id} was already reversed by ${original.reversedByJournalId}.`,
      });
      return;
    }
    const lockDate = db.accountingPeriodLockDate;
    if (isDateInLockedPeriod(original.createdAt, lockDate)) {
      res.status(423).json({
        error: 'ACCOUNTING_PERIOD_LOCKED',
        message: `Journal ${original.id} falls inside locked period (<= ${lockDate}) and cannot be reversed.`,
      });
      return;
    }
    const { reason } = (req.body || {}) as { reason?: string };
    const revLines = buildReversingJournalLines(original);
    const revJrn = addBalancedJournal(
      `REV-${original.ref}`,
      'Core Accounting Reversal',
      `Reversal of ${original.id} (${original.ref}): ${reason?.trim() || 'Authorized accounting reversal'}`,
      revLines
    );
    revJrn.reversesJournalId = original.id;
    original.reversedByJournalId = revJrn.id;
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'JOURNAL_REVERSED',
      `Posted reversing journal ${revJrn.id} for immutable entry ${original.id}.`,
      'WARNING'
    );
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('JOURNAL_REVERSED'));
    res.json({ originalJournalId: original.id, reversingJournal: revJrn, context: getPublicContext() });
  });

  app.get('/api/v1/accounting/coa', (_req, res) => {
    res.json({
      currency: db.currency,
      minorUnitDecimals: db.currency === 'KWD' || db.currency === 'BHD' ? 3 : 2,
      accounts: V31_COA_SEED,
    });
  });

  app.post('/api/v1/accounting/manual-journal', async (req, res) => {
    const { ref, description, sourceModule = 'Manual Journal', lines } = req.body as {
      ref?: string;
      description?: string;
      sourceModule?: string;
      lines?: Array<{ accountCode: string; accountName?: string; debitPaisa: number; creditPaisa: number }>;
    };
    if (!description?.trim() || !Array.isArray(lines) || lines.length < 2) {
      res.status(400).json({
        error: 'INVALID_MANUAL_JOURNAL',
        message: 'Description and at least two journal lines are required.',
      });
      return;
    }
    const normalizedLines: JournalEntry['lines'] = [];
    for (const l of lines) {
      const code = String(l.accountCode || '').trim();
      const debit = Math.round(Number(l.debitPaisa) || 0);
      const credit = Math.round(Number(l.creditPaisa) || 0);
      if (!code || debit < 0 || credit < 0 || (debit === 0 && credit === 0)) {
        res.status(400).json({
          error: 'INVALID_JOURNAL_LINE',
          message: 'Every journal line must have an account code and a positive integer debit or credit.',
        });
        return;
      }
      const coaMatch = V31_COA_SEED.find((a) => a.accountCode === code);
      normalizedLines.push({
        accountCode: code,
        accountName: l.accountName?.trim() || coaMatch?.accountName || `Account ${code}`,
        debitPaisa: debit,
        creditPaisa: credit,
      });
    }
    const sumDebit = normalizedLines.reduce((s, l) => s + l.debitPaisa, 0);
    const sumCredit = normalizedLines.reduce((s, l) => s + l.creditPaisa, 0);
    if (sumDebit !== sumCredit || sumDebit <= 0) {
      res.status(400).json({
        error: 'UNBALANCED_JOURNAL',
        message: `Journal entry is unbalanced: Debit ${sumDebit} != Credit ${sumCredit} (integer paisa).`,
      });
      return;
    }
    const cleanRef = (ref?.trim() || `MAN-${Date.now().toString().slice(-5)}`).toUpperCase();
    const journal = addBalancedJournal(cleanRef, sourceModule, description.trim(), normalizedLines);
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'MANUAL_JOURNAL_POSTED',
      `Posted balanced manual journal ${cleanRef} (${Math.round(sumDebit / 100)} ${db.currency}): ${description.trim()}`
    );
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('MANUAL_JOURNAL_POSTED'));
    res.json({ journal, context: getPublicContext() });
  });

  app.post('/api/v1/customers/corporate-invoice', requireModule('M-07'), (req, res) => {
    const { corporateId } = req.body as { corporateId: string };
    const corp = db.corporates.find((c) => c.id === corporateId);
    if (!corp) {
      res.status(404).json({ error: 'CORP_NOT_FOUND' });
      return;
    }
    const amount = corp.unbilledBalancePaisa;
    corp.lastInvoiceMonth = 'December 2026 (Generated)';
    addAudit(getCurrentUser()?.name ?? 'System', 'SYSTEM', 'CORPORATE_INVOICE_GENERATED', `Generated Monthly Statement for ${corp.companyName} (${Math.round(amount / 100)} ${db.currency}) via WhatsApp.`);
    saveDb();
    res.json({ corporate: corp, context: getPublicContext() });
  });

  app.post('/api/v1/customers/corporate-settle', requireModule('M-07'), (req, res) => {
    const { corporateId } = req.body as { corporateId: string };
    const corp = db.corporates.find((c) => c.id === corporateId);
    if (!corp || corp.unbilledBalancePaisa <= 0) {
      res.status(400).json({ error: 'NO_UNBILLED_BALANCE', message: 'No unbilled corporate receivable balance to settle.' });
      return;
    }
    const gross = corp.unbilledBalancePaisa;
    const whtPaisa = Math.round((gross * corp.whtPercent) / 100);
    const netBankPaisa = gross - whtPaisa;

    addBalancedJournal(`CRP-${Date.now().toString().slice(-4)}`, 'M-07 Corporate Settlement', `Settled ${corp.companyName} invoice (Net + ${corp.whtPercent}% WHT)`, [
      { accountCode: '1020', accountName: 'Bank / Raast Corporate Clearing', debitPaisa: netBankPaisa, creditPaisa: 0 },
      { accountCode: '1108', accountName: `Income Tax WHT Recoverable (${corp.whtPercent}%)`, debitPaisa: whtPaisa, creditPaisa: 0 },
      { accountCode: '1101', accountName: 'Accounts Receivable (Corporate Khata)', debitPaisa: 0, creditPaisa: gross },
    ]);

    corp.unbilledBalancePaisa = 0;
    corp.lastInvoiceMonth = 'December 2026 (Paid & Cleared)';
    corp.employees.forEach((e) => {
      e.dailySpentPaisa = 0;
    });
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'CORPORATE_INVOICE_SETTLED',
      `Settled ${corp.companyName}: Net ${Math.round(netBankPaisa / 100)} + WHT ${Math.round(whtPaisa / 100)} = Gross ${Math.round(gross / 100)}.`
    );
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/customers/corporate-employee', requireModule('M-07'), (req, res) => {
    const { corporateId, name, department, dailyCapPaisa } = req.body as {
      corporateId: string;
      name: string;
      department?: string;
      dailyCapPaisa?: number;
    };
    const corp = db.corporates.find((c) => c.id === corporateId);
    if (!corp || !name?.trim()) {
      res.status(400).json({ error: 'INVALID_CORP_EMPLOYEE', message: 'Corporate account and employee name are required.' });
      return;
    }
    const cap = Math.max(50000, Math.round(dailyCapPaisa || 150000));
    corp.employees.push({
      id: `cemp-${Date.now()}`,
      name: name.trim(),
      department: department?.trim() || 'Operations',
      dailyCapPaisa: cap,
      dailySpentPaisa: 0,
    });
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'CORPORATE_EMPLOYEE_ADDED',
      `Added ${name.trim()} (${department?.trim() || 'Operations'}) to ${corp.companyName} with Rs ${Math.round(cap / 100)}/day cap.`
    );
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/gift-cards/issue', (req, res) => {
    const { issuedTo, amountPaisa, paymentMethod = 'CASH', brandTheme = 'EMERALD_CLASSIC', templateName = 'Zill Bill Signature Card', expiresAt } = req.body as {
      issuedTo: string;
      amountPaisa: number;
      paymentMethod?: 'CASH' | 'CARD' | 'RAAST';
      brandTheme?: 'GOLD_VIP' | 'EMERALD_CLASSIC' | 'EID_FESTIVE' | 'CORPORATE_BLACK';
      templateName?: string;
      expiresAt?: string;
    };
    if (!issuedTo?.trim() || !amountPaisa || amountPaisa < 50000) {
      res.status(400).json({ error: 'INVALID_GIFT_CARD_ISSUE', message: 'Recipient name and minimum Rs 500 value required.' });
      return;
    }
    const amt = Math.round(amountPaisa);
    const code = generateGiftCardCode(db.giftCards.map((c) => c.code));
    const pin = generateGiftCardPin();
    const card = {
      id: `gc-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
      code,
      pinHash: hashGiftCardPin(code, pin),
      balancePaisa: amt,
      initialValuePaisa: amt,
      redeemedPaisa: 0,
      issuedTo: issuedTo.trim(),
      brandTheme,
      templateName: templateName.trim(),
      status: 'ACTIVE' as const,
      expiresAt: expiresAt?.trim() || giftCardPolicyExpiryIso(),
      issuedAt: new Date().toISOString(),
      issuedBy: getCurrentUser()?.name ?? 'System',
    };
    db.giftCards.unshift(card);
    addBalancedJournal(`GC-${code.slice(-4)}`, 'Core Gift Card Liability', `Issued gift card ${maskGiftCardCode(code)} to ${card.issuedTo}`, [
      {
        accountCode: paymentMethod === 'CASH' ? '1001' : '1020',
        accountName: paymentMethod === 'CASH' ? 'Cash in Till Drawer' : `${paymentMethod} Clearing Account`,
        debitPaisa: amt,
        creditPaisa: 0,
      },
      { accountCode: '2305', accountName: 'Gift Card Liability Issued', debitPaisa: 0, creditPaisa: amt },
    ]);
    addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'GIFT_CARD_ISSUED', `Issued gift card ${maskGiftCardCode(code)} worth Rs ${Math.round(amt / 100)} to ${card.issuedTo}.`);
    saveDb();
    // Code + PIN are shown once, at issue, to the issuing staff member.
    res.json({ card: publicGiftCard(card), issuedCode: code, issuedPin: pin, context: getPublicContext() });
  });

  app.get('/api/v1/gift-cards/registry', (_req, res) => {
    res.json(computeGiftCardLiabilityRegistry(db.giftCards));
  });

  app.post('/api/v1/gift-cards/:code/status', (req, res) => {
    const lookup = String(req.params.code || '');
    const card = db.giftCards.find(
      (c) => c.id === lookup || c.code.toLowerCase() === lookup.toLowerCase()
    );
    if (!card) {
      res.status(404).json({ error: 'GIFT_CARD_NOT_FOUND' });
      return;
    }
    const { status } = req.body as { status: 'ACTIVE' | 'FROZEN' | 'VOIDED' };
    if (!['ACTIVE', 'FROZEN', 'VOIDED'].includes(status)) {
      res.status(400).json({ error: 'INVALID_STATUS' });
      return;
    }
    card.status = status;
    if (status === 'VOIDED') card.balancePaisa = 0;
    addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'GIFT_CARD_STATUS_UPDATED', `Updated gift card ${maskGiftCardCode(card.code)} status to ${status}.`, 'WARNING');
    saveDb();
    res.json({ card: publicGiftCard(card), registry: computeGiftCardLiabilityRegistry(db.giftCards) });
  });

  // Enterprise Suite: Franchise & Multi-Branch, Event Management, Business Profile / Without-Tax Mode / Receipt Templates, Offline LAN Sync
  const getTenantBranches = (): FranchiseBranchConfig[] => {
    if (!Array.isArray(db.franchiseBranches)) db.franchiseBranches = [];
    return db.franchiseBranches;
  };
  const getTenantEvents = (): EventBooking[] => {
    if (!Array.isArray(db.eventBookings)) db.eventBookings = [];
    return db.eventBookings;
  };
  const getTenantProfile = (_tid: string): BusinessProfileConfig => {
    if (!db.enterpriseProfile) {
      db.enterpriseProfile = buildDefaultBusinessProfile(db.branchName);
    }
    return db.enterpriseProfile;
  };
  const getTenantLanKeys = (): Set<string> => {
    if (!Array.isArray(db.offlineLanSyncedKeys)) db.offlineLanSyncedKeys = [];
    return new Set(db.offlineLanSyncedKeys);
  };

  const syncBranchUsage = (tid: string) => {
    const list = getTenantBranches().filter((b) => b.active !== false);
    const state = getTenantFeatureModulesState(tid);
    state.branchUsage = {
      activeBranches: 1 + list.filter((b) => !b.isFranchise).length,
      franchiseOutlets: list.filter((b) => b.isFranchise).length,
    };
    return computeBranchBilling(state);
  };

  app.get('/api/v1/enterprise/branches', (_req, res) => {
    const tid = getActiveTenantId();
    const list = getTenantBranches();
    res.json({ branches: list, totalCount: list.length, branchBilling: syncBranchUsage(tid) });
  });

  app.post('/api/v1/enterprise/branches', (req, res) => {
    const tid = getActiveTenantId();
    const { branchCode, branchName, city, isFranchise = false, franchiseeName, royaltyPct = 0, marketingFundPct = 0, taxMode = 'GST_DUAL' } = req.body as Partial<FranchiseBranchConfig>;
    const code = (branchCode || '').trim().toUpperCase();
    if (!code || !branchName?.trim() || !city?.trim()) {
      res.status(400).json({ error: 'INVALID_BRANCH', message: 'branchCode, branchName, and city are required.' });
      return;
    }
    const list = getTenantBranches();
    if (list.some((b) => b.branchCode === code)) {
      res.status(409).json({ error: 'BRANCH_CODE_EXISTS' });
      return;
    }
    const moduleState = getTenantFeatureModulesState(tid);
    // Plan gating (server-side): branch add only on an entitled plan /
    // add-on — Growth (Rs 12,000, single branch) is blocked here even if
    // a client still shows the option.
    if (!isFranchise && !canAddBranch(moduleState)) {
      res.status(403).json({ error: 'BRANCH_NOT_ENTITLED', message: 'Adding a branch is not included in your current plan. Upgrade to Pro or activate the Multi-Branch add-on to add branches.' });
      return;
    }
    if (isFranchise && !isFeatureEffectivelyEnabled(moduleState, 'FRANCHISE')) {
      res.status(403).json({ error: 'FEATURE_MODULE_DISABLED', message: 'Franchise HQ is turned OFF for this tenant. Enable it to add a franchise outlet.' });
      return;
    }
    const billing = syncBranchUsage(tid);
    const confirmCharge = Boolean((req.body as { confirmExtraCharge?: boolean })?.confirmExtraCharge);
    if (!isFranchise && billing.activeBranches + 1 > billing.includedBranches) {
      if (billing.hardBranchLimit) {
        res.status(403).json({ error: 'BRANCH_QUOTA_REACHED', message: `Branch limit reached (${billing.includedBranches} included).`, branchBilling: billing });
        return;
      }
      if (!confirmCharge) {
        res.status(409).json({ error: 'BRANCH_ADDON_CONFIRM_REQUIRED', message: `This is an extra branch. PKR ${billing.extraBranchPricePkr.toLocaleString('en-PK')}/month will be added to billing.`, extraChargePkr: billing.extraBranchPricePkr, branchBilling: billing });
        return;
      }
    }
    if (isFranchise && !confirmCharge) {
      res.status(409).json({ error: 'BRANCH_ADDON_CONFIRM_REQUIRED', message: `Franchise outlet fee PKR ${billing.franchiseOutletPricePkr.toLocaleString('en-PK')}/month will be added to billing.`, extraChargePkr: billing.franchiseOutletPricePkr, branchBilling: billing });
      return;
    }
    const branch: FranchiseBranchConfig = {
      id: `br-${Date.now()}`,
      branchCode: code,
      branchName: branchName.trim(),
      city: city.trim(),
      isFranchise: Boolean(isFranchise),
      franchiseeName: franchiseeName?.trim(),
      royaltyPct: Math.max(0, Math.min(35, Number(royaltyPct) || 0)),
      marketingFundPct: Math.max(0, Math.min(15, Number(marketingFundPct) || 0)),
      taxMode: taxMode || 'GST_DUAL',
      active: true,
      createdAt: new Date().toISOString(),
    };
    list.push(branch);
    db.franchiseBranches = list;
    saveDb();
    addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'FRANCHISE_BRANCH_CREATED', `Registered ${branch.isFranchise ? 'Franchise' : 'Company'} branch ${branch.branchCode} (${branch.branchName}, ${branch.city}).`);
    res.json({ branch, branches: list, branchBilling: syncBranchUsage(tid) });
  });

  app.post('/api/v1/enterprise/franchise/royalty-statement', async (req, res) => {
    const tid = getActiveTenantId();
    const { branchId, periodLabel, grossSalesPaisa, discountsPaisa = 0, postJournal = false } = req.body as {
      branchId: string;
      periodLabel: string;
      grossSalesPaisa: number;
      discountsPaisa?: number;
      postJournal?: boolean;
    };
    const branch = getTenantBranches().find((b) => b.id === branchId);
    if (!branch) {
      res.status(404).json({ error: 'BRANCH_NOT_FOUND' });
      return;
    }
    const statement = computeFranchiseRoyaltyStatement({
      branch,
      periodLabel: periodLabel || new Date().toISOString().slice(0, 7),
      grossSalesPaisa: Math.max(0, Math.round(grossSalesPaisa || 0)),
      discountsPaisa: Math.max(0, Math.round(discountsPaisa || 0)),
    });
    let journalId: string | undefined;
    if (postJournal && statement.journalLines.length > 0) {
      const jrn = addBalancedJournal(
        `ROY-${branch.branchCode}-${statement.periodLabel}`,
        'Enterprise Franchise Royalty',
        `Franchise Royalty & Marketing Fund for ${branch.branchName} (${statement.periodLabel})`,
        statement.journalLines
      );
      journalId = jrn.id;
      await withTenantLock(tid, () => saveDbAsync('FRANCHISE_ROYALTY_POSTED'));
    }
    res.json({ statement, journalId });
  });

  app.get('/api/v1/enterprise/events', (_req, res) => {
    const list = getTenantEvents();
    res.json({ events: list, totalCount: list.length });
  });

  app.post('/api/v1/enterprise/events', async (req, res) => {
    const tid = getActiveTenantId();
    const list = getTenantEvents();
    const created = createEventBookingRecord({
      ...(req.body as Omit<Parameters<typeof createEventBookingRecord>[0], 'existing'>),
      existing: list,
    });
    if (!created.ok) {
      res.status(created.status).json({ error: created.error, message: created.message });
      return;
    }
    if (created.advanceJournalLines.length > 0) {
      const jrn = addBalancedJournal(
        created.booking.eventNumber,
        'Enterprise Event & Banquet',
        `Event Advance Deposit for ${created.booking.clientName} (${created.booking.venueHall} · ${created.booking.eventDate})`,
        created.advanceJournalLines
      );
      created.booking.journalIds.push(jrn.id);
    }
    list.unshift(created.booking);
    db.eventBookings = list;
    addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'EVENT_BOOKING_CREATED', `Booked ${created.booking.eventNumber} for ${created.booking.clientName} (${created.booking.guestCount} guests at ${created.booking.venueHall}).`);
    await withTenantLock(tid, () => saveDbAsync('EVENT_BOOKING_CREATED'));
    res.json({ booking: created.booking });
  });

  app.post('/api/v1/enterprise/events/:id/payment', async (req, res) => {
    const tid = getActiveTenantId();
    const list = getTenantEvents();
    const booking = list.find((e) => e.id === req.params.id);
    if (!booking) {
      res.status(404).json({ error: 'EVENT_NOT_FOUND' });
      return;
    }
    const { amountPaisa, markCompleted = false } = req.body as { amountPaisa: number; markCompleted?: boolean };
    const cleanAmt = Math.min(booking.balanceDuePaisa, Math.max(0, Math.round(amountPaisa || 0)));
    if (cleanAmt <= 0 && !markCompleted) {
      res.status(400).json({ error: 'INVALID_PAYMENT' });
      return;
    }
    if (cleanAmt > 0) {
      booking.advancePaidPaisa += cleanAmt;
      booking.balanceDuePaisa = Math.max(0, booking.totalPackagePaisa - booking.advancePaidPaisa);
      booking.status = booking.balanceDuePaisa === 0 && markCompleted ? 'COMPLETED' : 'CONFIRMED';
      const jrn = addBalancedJournal(
        `${booking.eventNumber}-PAY`,
        'Enterprise Event & Banquet',
        `Event Payment received for ${booking.eventNumber} (${booking.clientName})`,
        [
          { accountCode: '1020', accountName: 'Bank / Digital Clearing', debitPaisa: cleanAmt, creditPaisa: 0 },
          {
            accountCode: markCompleted ? '4010' : '2310',
            accountName: markCompleted ? 'Banquet & Event Sales Revenue' : 'Customer Event Deposits Liability',
            debitPaisa: 0,
            creditPaisa: cleanAmt,
          },
        ]
      );
      booking.journalIds.push(jrn.id);
    }
    await withTenantLock(tid, () => saveDbAsync('EVENT_PAYMENT_RECORDED'));
    res.json({ booking });
  });

  // Public kitchen mode for the tenant hub: KDS off must hide the
  // Chef/Kitchen surface everywhere, before any login.
  app.get('/api/v1/kitchen-mode', (_req, res) => {
    res.json({
      kdsDisplayEnabled: db.enterpriseProfile?.kdsDisplayEnabled !== false,
      printStationEnabled: Boolean(db.enterpriseProfile?.printStationEnabled),
      printerFallbackEnabled: db.enterpriseProfile?.printRouting?.printerFallbackEnabled !== false,
    });
  });

  app.get('/api/v1/enterprise/business-profile', (_req, res) => {
    const profile = getTenantProfile(getActiveTenantId());
    res.json({
      profile,
      supportedTemplates: ['COMPACT_58MM', 'STANDARD_80MM', 'GST_FISCAL_80MM', 'NO_TAX_CLEAN_80MM', 'A4_CATERING_INVOICE'],
    });
  });

  app.put('/api/v1/enterprise/business-profile', (req, res) => {
    const tid = getActiveTenantId();
    const current = getTenantProfile(tid);
    const patch = (req.body || {}) as Partial<BusinessProfileConfig>;
    const updated: BusinessProfileConfig = {
      ...current,
      ...patch,
      taxRegistered: patch.taxMode === 'NONE' ? false : (patch.taxRegistered ?? current.taxRegistered),
    };
    if (!updated.taxRegistered) {
      updated.taxMode = 'NONE';
      updated.taxAuthority = 'NONE';
      updated.showTaxBreakdown = false;
    }
    // A4 document template (Print Centre): validate before storing so a
    // bad accent/margin/design can never break every A4 print.
    updated.a4TemplateDesign = (['CLASSIC','MODERN','MINIMAL'].includes(String(updated.a4TemplateDesign)) ? updated.a4TemplateDesign : 'MODERN') as typeof updated.a4TemplateDesign;
    updated.a4HeaderText = String(updated.a4HeaderText ?? '').slice(0, 300);
    updated.a4FooterText = String(updated.a4FooterText ?? '').slice(0, 300);
    updated.a4ShowLogo = updated.a4ShowLogo !== false;
    updated.a4ShowBusinessName = updated.a4ShowBusinessName !== false;
    updated.a4ShowAddressPhone = updated.a4ShowAddressPhone !== false;
    updated.a4ShowNtnStrn = updated.a4ShowNtnStrn === true;
    updated.a4Orientation = updated.a4Orientation === 'LANDSCAPE' ? 'LANDSCAPE' : 'PORTRAIT';
    updated.a4MarginMm = Math.max(6, Math.min(25, Math.round(Number(updated.a4MarginMm) || 12)));
    updated.a4AccentColor = /^#[0-9a-fA-F]{6}$/.test(String(updated.a4AccentColor || '')) ? String(updated.a4AccentColor) : '#047857';
    // Printer fallback owner setting (Hardware): server profile mein
    // save hoti hai, refresh/restart par wahi rehti hai. Default ON —
    // sirf explicit false OFF hai (purane tenants ke liye bhi ON).
    if (updated.printRouting) {
      updated.printRouting = {
        ...updated.printRouting,
        printerFallbackEnabled: updated.printRouting.printerFallbackEnabled !== false,
      };
    }
    db.enterpriseProfile = updated;
    const curBp = resolveBusinessProfile(db);
    (db as typeof db & { businessProfile?: import('./src/types/rektrs.ts').BusinessBrandingProfile }).businessProfile = {
      ...curBp,
      businessName: updated.brandName || updated.legalName || curBp.businessName,
      logoDataUrl: updated.logoUrl || curBp.logoDataUrl,
      receiptFooter: updated.receiptFooter || curBp.receiptFooter,
      ntn: updated.ntnNumber ?? curBp.ntn,
      strn: updated.strnNumber ?? curBp.strn,
      a4TemplateDesign: updated.a4TemplateDesign,
      a4HeaderText: updated.a4HeaderText,
      a4FooterText: updated.a4FooterText,
      a4ShowLogo: updated.a4ShowLogo,
      a4ShowBusinessName: updated.a4ShowBusinessName,
      a4ShowAddressPhone: updated.a4ShowAddressPhone,
      a4ShowNtnStrn: updated.a4ShowNtnStrn,
      a4Orientation: updated.a4Orientation,
      a4MarginMm: updated.a4MarginMm,
      a4AccentColor: updated.a4AccentColor,
    };
    saveDb();
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'BUSINESS_PROFILE_UPDATED',
      `Updated Business Profile (${updated.brandName} · Tax Mode: ${updated.taxMode} · Template: ${updated.receiptTemplate}).`
    );
    res.json({ profile: updated });
  });

  app.post('/api/v1/enterprise/receipt-preview', (req, res) => {
    const tid = getActiveTenantId();
    const profile = getTenantProfile(tid);
    const { orderId, templateId } = (req.body || {}) as { orderId?: string; templateId?: ReceiptTemplateId };
    const ord = orderId ? db.orders.find((o) => o.id === orderId) : db.orders[0];
    const sampleOrder = ord || {
      orderNumber: 'ORD-PREVIEW-101',
      channel: 'DINE_IN' as const,
      tableName: 'T-01',
      createdAt: new Date().toISOString(),
      items: [{ lineId: 'l1', itemId: 'i1', name: 'Signature Karahi', qty: 1, unitPricePaisa: 185_000, discountPaisa: 0, station: 'Karahi' as const, prepMinutes: 12, modifiers: [] }],
      subtotalPaisa: 185_000,
      discountPaisa: 0,
      taxPaisa: resolveOrderTaxByBusinessProfile({ profile, taxableSubtotalPaisa: 185_000 }).taxPaisa,
      totalPaisa: 185_000 + resolveOrderTaxByBusinessProfile({ profile, taxableSubtotalPaisa: 185_000 }).taxPaisa,
      reprintCount: 0,
    };
    const rendered = renderReceiptTemplate({
      templateId,
      profile,
      order: sampleOrder,
      waiterName: getCurrentUser()?.name,
      currency: db.currency,
    });
    res.json({ profile, rendered });
  });


  // Bulk Excel Template Generator, Live Exporter & 2-Step Safe Import Engine (All 15 PRD Sheets)
  app.use(
    '/api/v1/tax-engine',
    createTaxEngineRouter({
      getDb: () => db,
      saveDbAsync,
      getPublicContext,
      addBalancedJournal,
      addAudit,
    })
  );

  // Phase 18: Real Fiscal & Separate ZATCA Phase 1 / Phase 2 + Pakistan Non-Filer Engine
  app.use(
    '/api/v1/fiscal-compliance',
    createFiscalComplianceRouter({
      getPublicContext,
    })
  );

  // Phase 11: Smart Delivery & Auto-Rider Dispatch + Complete Warehouse ERP Operations
  app.use(
    '/api/v1/delivery',
    requireModule('M-06'),
    createSmartDeliveryRouter({
      getDb: () => db,
      getCurrentUser,
      saveDb,
      getPublicContext,
      addAudit,
      queueSendqon: (payload) =>
            pushSendqonMessage({
              recipientPhone: payload.recipientPhone,
              recipientName: payload.recipientName,
              category: payload.eventType === 'WAREHOUSE_AUTO_PO' ? 'SUPPLIER_PO' : 'RIDER_PIN',
              messageBody: payload.messageBody,
              status: 'QUEUED',
            }),
    })
  );

  // Phase 12: Complete Corporate B2B Clients, Agreements, Tax Invoices & WHT Challan Settlement
  // Phase 13: Tenant Dashboard Portal (Custom Domains, Live DNS Verification, Scoped API Keys & Service Catalog)
  app.use(
    '/api/v1/tenant-portal',
    createTenantPortalRouter({
      getDb: () => db,
      getActiveTenantSlug: () => getActiveTenantId(),
      getCurrentUser,
      saveDb,
      addAudit,
    })
  );

  // Phase 14: Super Admin Powerhouse (SMTP, HTML Email Templates, Platform Sendqon, Live Pricing Editor, Broadcasts & SaaS CRM + Facebook Lead Ads)
  app.use(
    '/api/v1/super-admin',
    createSuperAdminSuiteRouter({
      onBroadcastCreated: (bc) => {
        addAudit('SUPER_ADMIN_BROADCAST', 'Super Admin', 'PLATFORM_ADMIN', `${bc.type}: ${bc.title}`);
        emitPushNotification({
          audience: 'TENANT',
          severity: bc.severity,
          category: bc.type === 'PRICE_CHANGE' ? 'PRICE_CHANGE' : 'SYSTEM',
          title: bc.title,
          body: bc.body,
        });
      },
    })
  );

  // Phase 15: Cross-Dashboard Real-Time Push Notifications (SSE), Forgot Password OTP (SMTP + Sendqon) & TOTP 2FA
  app.use(
    '/api/v1/security-push',
    createSecurityAndPushRouter({
      onPasswordReset: resetNativeAuthPassword,
      onSendWhatsappOtp: (phone, messageBody) => {
        pushSendqonMessage({
          recipientPhone: phone,
          recipientName: 'Account Security',
          category: 'RECEIPT',
          messageBody,
          status: 'QUEUED',
        });
      },
    })
  );

  // Phase 16: Live SLA Telemetry, Auto-Error Detection & Automated Daily WhatsApp Reports (Sendqon)
  setSlaWhatsappDispatcher((phone, messageBody) => {
    pushSendqonMessage({
      recipientPhone: phone,
      recipientName: 'Executive Alerts',
      category: 'RECEIPT',
      messageBody,
      status: 'QUEUED',
    });
  });
  // Phase 20: Loyalty, Membership Tiers, Digital Wallet, Direct Online Ordering & NPS
  app.use(
    '/api/v1/loyalty-ordering',
    createLoyaltyAndOrderingRouter({ adminOnly, tillRoles })
  );

  // Phase 22: Table QR Self-Ordering, Expo Handover & Multi-Branch Franchise Rollup
  app.use(
    '/api/v1/table-qr-expo',
    createTableQrAndExpoRouter({ tillRoles, financeReadRoles, saveDb })
  );

  // Phase 23: Catering & Banquet Contracts, Event Kitchen Prep Sheets & Central Commissary Auto-Billing
  app.use(
    '/api/v1/catering-commissary',
    createCateringAndCommissaryRouter({ adminOnly, financeReadRoles })
  );

  // Phase 24: Enterprise HR, Shift Roster, Biometric/PIN Attendance & Automated Payroll
  app.use(
    '/api/v1/hr-payroll',
    createHrPayrollRouter({ adminOnly, financeReadRoles, tillRoles })
  );

  // Phase 25: Supplier POs, Auto-Reorder, 3-Way Match & Vendor AP Aging
  app.use(
    '/api/v1/procurement-ap',
    createProcurementApRouter({ adminOnly, financeReadRoles, saveDb })
  );

  // Phase 26: Reservations, Waitlist, Table-Ready SMS/WhatsApp Alerts & No-Show Deposit Policy
  app.use(
    '/api/v1/reservations-waitlist',
    createReservationsWaitlistRouter({
      tillRoles,
      ownerOnly: requireRoles('OWNER', 'PLATFORM_ADMIN'),
      recordAudit: (action, details) => {
        const u = getCurrentUser();
        addAudit(u?.name ?? 'System', u?.role ?? 'SYSTEM', action, details, 'WARNING');
        saveDb();
      },
      onSendTableReadyAlert: (phone, guestName, messageBody) => {
        pushSendqonMessage({
          recipientPhone: phone,
          recipientName: guestName,
          category: 'WAITLIST',
          messageBody,
          status: 'QUEUED',
        });
      },
    })
  );

  // Phase 27: HACCP Food Safety, Prep Batch Shelf-Life Timers, Hygiene & Allergen Matrix
  app.use(
    '/api/v1/haccp-safety',
    createHaccpFoodSafetyRouter({
      adminOnly,
      tillRoles,
    })
  );

  // Phase 28: Kitchen Equipment Maintenance, Preventive Service Alerts & Utility Energy Tracking
  app.use(
    '/api/v1/equipment-utility',
    createEquipmentUtilityRouter({
      adminOnly,
      tillRoles,
    })
  );

  // Phase 29: Guest Feedback, Service Recovery Vouchers, Mystery Shopper Audits & Staff Tip-Pool
  app.use(
    '/api/v1/guest-experience',
    createGuestExperienceTipsRouter({
      adminOnly,
      tillRoles,
      onSendRecoveryAlert: (phone, guestName, messageBody) => {
        pushSendqonMessage({
          recipientPhone: phone,
          recipientName: guestName,
          category: 'REVIEW',
          messageBody,
          status: 'QUEUED',
        });
      },
    })
  );

  // Phase 30: Multi-Branch Price-Books, Happy-Hour/Combo Scheduler & Seasonal Promos
  app.use(
    '/api/v1/pricebook-promo',
    createPriceBookPromoRouter({
      adminOnly,
      tillRoles,
    })
  );

  // Unified Franchise & Branch Pricing Engine (HQ master + guardrailed overrides)
  app.use(
    '/api/v1/unified-pricing',
    createUnifiedPricingRouter({
      adminOnly,
      tillRoles,
    })
  );

  // Phase 31: Franchise Royalty & Supply-Chain Billing, Inter-Branch Stock Balancing & Boardroom Pack
  app.use(
    '/api/v1/franchise-boardroom',
    createFranchiseBoardroomRouter({
      adminOnly,
      tillRoles,
    })
  );

  // Franchise Legal Hierarchy, Inheritance, Billing Allocation & Royalty Ledger
  app.use(
    '/api/v1/franchise-hierarchy',
    createFranchiseHierarchyRouter({
      adminOnly,
      tillRoles,
    })
  );

  app.use('/api/v1/branch-subscriptions', createBranchSubscriptionsRouter());
  app.use('/api/v1/billing-operations', createBillingOperationsRouter());
  app.use('/api/v1/platform-ops', createPlatformOperationsRouter());
  app.use('/api/v1/workspaces', createTenantWorkspacesRouter());
  app.use('/api/v1/ops-intel', createOperationalIntelligenceRouter());
  app.use('/api/v1/gated-features', createGatedDifferentiatorsRouter());

  // Phase 32: Automated Bank Statement Reconciliation, Cash-in-Transit / Vault Deposit Slips & Monthly P&L Variance Alerts
  app.use(
    '/api/v1/treasury-recon',
    createTreasuryReconciliationRouter({
      adminOnly,
      tillRoles,
    })
  );

  // Phase 33: Centralized Multi-Branch Shift Handover Audit, Cash Drawer Blind-Count Variance & WhatsApp Loss-Prevention Digest
  app.use(
    '/api/v1/shift-audit',
    createShiftHandoverAuditRouter({
      adminOnly,
      tillRoles,
    })
  );

  // Phase 34: Multi-Branch Staff Performance Scorecards, Upsell Incentive / Commission Tracker & Shift Labor Cost-to-Sales Monitor
  app.use(
    '/api/v1/staff-performance',
    createStaffPerformanceLaborRouter({
      adminOnly,
      tillRoles,
    })
  );

  // Phase 35: Vendor Price-Spike & Contract Rate Audit, Recipe Margin Erosion & Menu Re-Pricing
  app.use(
    '/api/v1/margin-audit',
    createMarginContractAuditRouter({
      adminOnly,
      tillRoles,
    })
  );

  // Phase 36: Customer Churn Prediction, VIP Win-Back Campaigns & Dynamic Loyalty Tier Rules
  app.use(
    '/api/v1/crm-churn',
    createCrmChurnLoyaltyRouter({
      adminOnly,
      tillRoles,
    })
  );

  // Phase 37: Kitchen Prep-Time SLA Forecasting, Bottleneck Alerts & Dynamic Delivery ETA Throttling
  app.use(
    '/api/v1/kitchen-sla',
    createKitchenSlaThrottleRouter({
      adminOnly,
      tillRoles,
    })
  );

  // Phase 38: Food Waste & Spoilage Audit, Donation Recovery & Sustainability Carbon Tracker
  app.use(
    '/api/v1/waste-sustainability',
    createWasteSustainabilityRouter({
      adminOnly,
      tillRoles,
    })
  );

  // Phase 39: Modular Feature Entitlements, Pricing-Plan Registry & Safe ON/OFF Kill-Switch Control Plane
  app.use(
    '/api/v1/feature-modules',
    createFeatureModulesRouter({
      adminOnly,
      tillRoles,
    })
  );

  // Unified SaaS Billing & Entitlement Foundation (canonical resolver, versioned plans, trials, add-ons)
  app.use(
    '/api/v1/billing-entitlements',
    createUnifiedBillingRouter({
      adminOnly,
      tillRoles,
    })
  );

  // Phase 40: Menu A/B Testing, Dynamic Upsell Cross-Sell & Basket-Size Lift Analytics
  app.use(
    '/api/v1/menu-ab-upsell',
    createMenuAbUpsellRouter({
      adminOnly,
      tillRoles,
    })
  );

  // Phase 41: Supplier Portal & Bid RFQ Comparison Engine
  app.use(
    '/api/v1/supplier-rfq',
    createSupplierRfqRouter({
      adminOnly,
      tillRoles,
    })
  );

  // Phase 42: Cash Flow Forecasting, Vendor Payment Queue & Cheque/IBFT Batch Approvals
  app.use(
    '/api/v1/cashflow-payments',
    createCashflowPaymentsRouter({
      adminOnly,
      tillRoles,
    })
  );

  // Phase 43: Automated Staff Training, Food-Safety Certification Expiry & SOP Checklist Compliance Tracker (HR_SHIFT_LOSS_PREV Module)
  app.use(
    '/api/v1/staff-training-sop',
    createStaffTrainingSopRouter({
      adminOnly,
      tillRoles,
    })
  );

  // Phase 44: Corporate & Banquet Digital Proposal, E-Signature Approval & Automated Milestone Invoice Engine (EVENTS_CATERING_SUITE Module)
  app.use(
    '/api/v1/banquet-proposals',
    createBanquetProposalsRouter({
      adminOnly,
      tillRoles,
    })
  );

  // Roadmap routers: admin-only except explicit public guest/webhook paths.
  const roadmapGuard = (publicPrefixes: string[]) => (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (publicPrefixes.some((pre) => req.path.startsWith(pre))) { next(); return; }
    // Delivery routes/zones readable at Till/waiter; writes Owner/Manager only.
    if (req.method === 'GET' && req.path === '/delivery/config') return floorRoles(req, res, next);
    return adminOnly(req, res, next);
  };
  app.use('/api/v1/accounting-gl', financeReadRoles, createAccountingGlRouter());
  app.use('/api/v1/pipeline', roadmapGuard(['/public/', '/inbox/webhooks/']), createPhaseBPipelineRouter());
  app.use('/api/v1/consolidation', adminOnly, createPhaseCConsolidationRouter());
  app.use('/api/v1/growth', adminOnly, createPhaseDGrowthRouter());
  app.use('/api/v1/intelligence', adminOnly, createPhaseEIntelligenceRouter());

  // Phase 45: Automated KDS Digital Recipe Cards, Station Prep Guides & Bilingual Allergen Alerts (KITCHEN_GUEST_FLOW Module)
  app.use(
    '/api/v1/kds-recipe-guides',
    createKdsRecipeGuidesRouter({
      adminOnly,
      tillRoles,
    })
  );

  // Production Phase B: Live Production DB/Security Audit & Traceable Bank/Dropdown Catalog (COMPLIANCE_AI_COPILOT Module)
  app.use(
    '/api/v1/production-readiness',
    createProductionReadinessRouter({
      adminOnly,
      tillRoles,
    })
  );

  // Production Phase C: Multi-Authority License & Compliance Renewal Vault (COMPLIANCE_AI_COPILOT Module)
  app.use(
    '/api/v1/license-compliance',
    createLicenseComplianceRouter({
      adminOnly,
      tillRoles,
    })
  );

  // Phase 21: Real-Data AI Business Intelligence & Profit Copilot
  app.use(
    '/api/v1/ai-bi',
    createAiBiRouter({ financeReadRoles })
  );

  app.use(
    '/api/v1/sla-ops',
    createSlaAndWhatsappRouter({
      buildLiveSnapshot: () => {
        const orders = db.orders || [];
        const activeOrders = orders.filter((o) => o.status !== 'VOIDED' && o.status !== 'REFUNDED');
        const grossSalesPaisa = activeOrders.reduce((s, o) => s + (o.totalPaisa || 0), 0);
        const cashSalesPaisa = activeOrders.reduce(
          (s, o) =>
            s +
            (o.tenders || [])
              .filter((t) => t.method === 'CASH')
              .reduce((ts, t) => ts + (t.amountPaisa || 0), 0),
          0
        );
        const digitalSalesPaisa = Math.max(0, grossSalesPaisa - cashSalesPaisa);
        const lowStockItems = (db.ingredients || [])
          .filter((ing) => ing.stockQty <= ing.reorderLevel)
          .map((ing) => ing.name);
        const metrics = computeSlaMetrics();
        return {
          restaurantName: db.enterpriseProfile?.legalName || 'Zill Bill Restaurant',
          dateLabel: new Date().toISOString().slice(0, 10),
          totalOrders: activeOrders.length,
          grossSalesPaisa,
          cashSalesPaisa,
          digitalSalesPaisa,
          lowStockItems,
          closeZVariancePaisa: 0,
          uptimePct: metrics.uptimePct,
          openIncidentsCount: listIncidents().filter((i) => i.status === 'OPEN').length,
        };
      },
    })
  );

  app.use(
    '/api/v1/corporate-b2b',
    requireModule('M-07'),
    createCorporateB2BRouter({
      getDb: () => db,
      getCurrentUser,
      saveDb,
      getPublicContext,
      addAudit,
      addBalancedJournal,
      queueSendqon: (payload) =>
        pushSendqonMessage({
          recipientPhone: payload.recipientPhone,
          recipientName: payload.recipientName,
          category: 'RECEIPT',
          messageBody: payload.messageBody,
          status: 'QUEUED',
        }),
    })
  );

  app.use(
    '/api/v1/warehouse-ops',
    requireModule('M-04'),
    createWarehouseOpsRouter({
      getDb: () => db,
      getCurrentUser,
      saveDb,
      getPublicContext,
      addAudit,
      addBalancedJournal,
      queueSendqon: (payload) =>
            pushSendqonMessage({
              recipientPhone: payload.recipientPhone,
              recipientName: payload.recipientName,
              category: payload.eventType === 'WAREHOUSE_AUTO_PO' ? 'SUPPLIER_PO' : 'RIDER_PIN',
              messageBody: payload.messageBody,
              status: 'QUEUED',
            }),
    })
  );

  app.use(
    '/api/v1/media',
    createMediaRouter({
      getDb: () => db,
      saveDbAsync,
      getPublicContext,
      addAudit,
    })
  );

  app.use(
    '/api/v1/import',
    requireRoles('OWNER', 'MANAGER', 'PLATFORM_ADMIN'),
    createBulkImportRouter({
      getDb: () => db,
      getTenantId: () => getActiveTenantId(),
      getActor: () => ({ name: getCurrentUser()?.name ?? 'System', role: getCurrentUser()?.role ?? 'SYSTEM' }),
      saveDbAsync: (reason) => saveDbAsync(reason),
      addBalancedJournal,
      addAudit,
    })
  );

  // In-App Sub-Recipe / Prep Batch CRUD & Fast Multi-Ingredient BOM Save
  app.post('/api/v1/recipes/sub-recipes', adminOnly, async (req, res) => {
    const body = req.body as {
      id?: string;
      code?: string;
      name?: string;
      urduName?: string;
      batchOutputQty?: number;
      batchUnit?: 'kg' | 'ltr' | 'pcs';
      components?: Array<{ ingredientId: string; usageUnit?: 'g' | 'kg' | 'ml' | 'ltr' | 'pcs'; displayQty?: number; qtyInBaseUnit?: number; trimLossPct?: number }>;
    };
    const name = String(body.name || '').trim();
    if (!name) {
      res.status(400).json({ error: 'NAME_REQUIRED', message: 'Sub-recipe batch name is required.' });
      return;
    }
    if (!Array.isArray(db.subRecipes)) db.subRecipes = [];
    const code = String(body.code || `SUB-${String(db.subRecipes.length + 1).padStart(3, '0')}`).trim().toUpperCase();
    const batchUnit = (body.batchUnit === 'ltr' || body.batchUnit === 'pcs' ? body.batchUnit : 'kg') as 'kg' | 'ltr' | 'pcs';
    const batchOutputQty = Math.max(0.01, Number(body.batchOutputQty || 1));
    const components = (body.components || [])
      .filter((c) => c.ingredientId && Number(c.displayQty ?? c.qtyInBaseUnit ?? 0) > 0)
      .map((c) => {
        const u = c.usageUnit || 'kg';
        const dQty = Number(c.displayQty ?? c.qtyInBaseUnit ?? 0);
        return {
          ingredientId: c.ingredientId,
          usageUnit: u,
          displayQty: dQty,
          qtyInBaseUnit: c.qtyInBaseUnit !== undefined ? Number(c.qtyInBaseUnit) : normalizeUsageUnitToBase(dQty, u),
          trimLossPct: Math.min(60, Math.max(0, Number(c.trimLossPct ?? 0))),
        };
      });

    const existing = db.subRecipes.find((s) => (body.id && s.id === body.id) || s.code.toUpperCase() === code);
    const nextBatch = {
      id: existing?.id || `sub-${code.toLowerCase()}-${Date.now().toString(36).slice(-3)}`,
      code,
      name,
      urduName: String(body.urduName || '').trim(),
      batchOutputQty,
      batchUnit,
      components,
      computedUnitCostPaisa: 0,
      updatedAt: new Date().toISOString(),
    };
    nextBatch.computedUnitCostPaisa = computeSubRecipeUnitCostPaisa(nextBatch, db.ingredients);
    if (existing) Object.assign(existing, nextBatch);
    else db.subRecipes.push(nextBatch);

    await saveDbAsync('SUB_RECIPE_SAVED');
    res.json({ subRecipe: nextBatch, context: getPublicContext() });
  });

  app.post('/api/v1/recipes/bom-save', adminOnly, async (req, res) => {
    const body = req.body as {
      itemId?: string;
      recipe?: Array<{
        ingredientId: string;
        sourceType?: 'RAW' | 'SUB_RECIPE';
        subRecipeId?: string;
        usageUnit?: 'g' | 'kg' | 'ml' | 'ltr' | 'pcs';
        displayQty?: number;
        qtyPerUnit?: number;
        trimLossPct?: number;
        channelScope?: 'ALL' | 'DINE_IN_ONLY' | 'TAKEAWAY_DELIVERY' | 'DELIVERY_ONLY';
        prepNote?: string;
      }>;
    };
    const item = db.catalog.find((m) => m.id === body.itemId);
    if (!item) {
      res.status(404).json({ error: 'ITEM_NOT_FOUND', message: 'Menu item not found.' });
      return;
    }
    item.recipe = (body.recipe || [])
      .filter((r) => (r.ingredientId || r.subRecipeId) && Number(r.displayQty ?? r.qtyPerUnit ?? 0) > 0)
      .map((r) => {
        const u = r.usageUnit || 'g';
        const dQty = Number(r.displayQty ?? r.qtyPerUnit ?? 0);
        const trim = Math.min(60, Math.max(0, Number(r.trimLossPct ?? 0)));
        return {
          ingredientId: r.sourceType === 'SUB_RECIPE' ? (r.subRecipeId || r.ingredientId) : r.ingredientId,
          subRecipeId: r.sourceType === 'SUB_RECIPE' ? (r.subRecipeId || r.ingredientId) : undefined,
          sourceType: r.sourceType === 'SUB_RECIPE' ? 'SUB_RECIPE' : 'RAW',
          usageUnit: u,
          displayQty: dQty,
          qtyPerUnit: r.qtyPerUnit !== undefined ? Number(r.qtyPerUnit) : normalizeUsageUnitToBase(dQty, u),
          trimLossPct: trim,
          yieldPct: Math.max(40, 100 - trim),
          channelScope: r.channelScope || 'ALL',
          prepNote: r.prepNote ? String(r.prepNote).trim() : undefined,
        };
      });
    await saveDbAsync('RECIPE_BOM_SAVED');
    res.json({ item, context: getPublicContext() });
  });

  app.get('/api/v1/enterprise/backup/export', (_req, res) => {
    const tid = getActiveTenantId();
    const envelope = buildTenantBackupEnvelope({
      tenantId: tid,
      branchName: db.branchName,
      snapshot: JSON.parse(JSON.stringify(db)) as Record<string, unknown>,
    });
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'TENANT_BACKUP_EXPORTED',
      `Exported verified SHA-256 backup (${envelope.checksumSha256.slice(0, 12)}…) with ${envelope.counts.orders} orders & ${envelope.counts.catalog} menu items.`
    );
    saveDb();
    res.json(envelope);
  });

  app.post('/api/v1/enterprise/backup/verify', (req, res) => {
    const check = verifyTenantBackupEnvelope(req.body);
    if (!check.ok) {
      res.status(400).json({ error: check.error, message: check.message });
      return;
    }
    res.json(check);
  });

  app.post('/api/v1/enterprise/backup/restore', requireRoles('OWNER', 'PLATFORM_ADMIN'), async (req, res) => {
    const activeTid = getActiveTenantId();
    const check = verifyTenantBackupEnvelope(req.body, activeTid);
    if (!check.ok) {
      const code = check.error === 'CROSS_TENANT_BACKUP_FORBIDDEN' ? 403 : 400;
      res.status(code).json({ error: check.error, message: check.message });
      return;
    }
    if ((req.body as { dryRun?: boolean })?.dryRun === true) {
      res.json({ ok: true, dryRun: true, tenantId: activeTid, counts: check.counts, checksumSha256: check.checksumSha256 });
      return;
    }
    const snap = (req.body as { snapshot: Record<string, unknown> }).snapshot;
    const restorableKeys = [
      'catalog',
      'tables',
      'ingredients',
      'customers',
      'warehouses',
      'warehouseBalances',
      'franchiseBranches',
      'eventBookings',
      'enterpriseProfile',
      'accountingPeriodLockDate',
    ] as const;
    for (const k of restorableKeys) {
      if (snap[k] !== undefined) {
        (db as unknown as Record<string, unknown>)[k] = snap[k];
      }
    }
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'TENANT_BACKUP_RESTORED',
      `Restored verified backup snapshot (SHA-256 ${check.checksumSha256.slice(0, 12)}…).`,
      'WARNING'
    );
    await withTenantLock(getActiveTenantId(), () => saveDbAsync('TENANT_BACKUP_RESTORED'));
    res.json({ ok: true, checksumSha256: check.checksumSha256, counts: check.counts, context: getPublicContext() });
  });

  app.get('/api/v1/sync/lan-status', (_req, res) => {
    const tid = getActiveTenantId();
    const keys = getTenantLanKeys();
    res.json({
      online: true,
      tenantId: tid,
      syncedTransactionsCount: keys ? keys.size : 0,
      serverTime: new Date().toISOString(),
    });
  });

  app.post('/api/v1/sync/lan-batch', (req, res) => {
    const tid = getActiveTenantId();
    const { items } = (req.body || {}) as { items?: OfflineLanSyncItem[] };
    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'EMPTY_SYNC_BATCH', message: 'Provide offline LAN sync items.' });
      return;
    }
    const processed = getTenantLanKeys();
    const outcome = reconcileOfflineLanBatch({ items, processedKeys: processed });
    db.offlineLanSyncedKeys = Array.from(processed);
    saveDb();
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'OFFLINE_LAN_BATCH_SYNCED',
      `LAN sync batch reconciled: ${outcome.accepted.length} accepted, ${outcome.duplicates.length} duplicate(s), ${outcome.rejected.length} rejected.`
    );
    res.json({ ...outcome, syncedTotal: processed.size });
  });

  // Edge Hub cloud sync (owner-approved 2026-12-18): the Cashier PC agent
  // records Held/Open/Paid orders locally while offline and pushes them
  // here on reconnect. Auth is the SAME enrolled-agent Bearer token as
  // /agents/heartbeat (authenticateAgentStation against the scoped
  // tenant's printer-core state); tenant/branch come from the station,
  // never from the request body. No tillRoles here: the agent has no
  // browser session, the token IS the role guard.
  const requireEdgeAgent = (req: Request, res: Response) => {
    const tenantId = getActiveTenantId();
    const auth = String(req.headers.authorization || '').trim();
    const token = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({
        error: 'AGENT_UNAUTHENTICATED',
        message: 'Missing Authorization Bearer token for the enrolled Edge Hub agent.',
      });
      return null;
    }
    const station = authenticateAgentStation(getTenantPrinterCoreState(tenantId), token);
    if (!station) {
      res.status(401).json({
        error: 'AGENT_TOKEN_INVALID',
        message: 'Edge Hub agent token is invalid, revoked, or belongs to another tenant.',
      });
      return null;
    }
    if (station.tenantId !== tenantId) {
      res.status(403).json({
        error: 'AGENT_TENANT_MISMATCH',
        message: 'Enrolled agent station does not belong to the scoped tenant.',
      });
      return null;
    }
    return { tenantId, station };
  };

  app.post('/api/v1/edge/sync/orders', async (req, res) => {
    const auth = requireEdgeAgent(req, res);
    if (!auth) return;
    const body = (req.body || {}) as { orders?: unknown[] };
    const inputs: unknown[] = Array.isArray(body.orders)
      ? body.orders
      : Array.isArray(req.body)
        ? (req.body as unknown[])
        : body && typeof body === 'object' && ('uuid' in body || 'localUuid' in body)
          ? [body]
          : [];
    if (inputs.length === 0) {
      res.status(400).json({ error: 'EMPTY_SYNC_BATCH', message: 'Provide orders: [ { uuid, status, items, payments? } ].' });
      return;
    }
    if (inputs.length > EDGE_MAX_ORDERS_PER_BATCH) {
      res.status(400).json({
        error: 'SYNC_BATCH_TOO_LARGE',
        message: `Send at most ${EDGE_MAX_ORDERS_PER_BATCH} local orders per sync batch.`,
      });
      return;
    }
    try {
      const outcome = await withTenantLock(auth.tenantId, async () => {
        const result = syncEdgeOrders(db, inputs, {
          tenantId: auth.tenantId,
          agent: {
            stationId: auth.station.id,
            stationName: auth.station.stationName,
            branchId: auth.station.branchId,
          },
          isModuleActive,
          configuredServiceChargePaisa,
          addBalancedJournal,
          addAudit: (actor, role, action, detail, severity) =>
            addAudit(actor, role, action, detail, severity || 'INFO'),
          depleteOrderInventory: (items, channel, orderNumber, isOfflineReplay) =>
            depleteOrderInventory(items, channel, orderNumber, isOfflineReplay),
          postOrderRecipeCogsToGl,
          resolveFiscalStamp,
          enqueueFiscalSync,
        });
        if (result.created.length > 0 || result.updated.length > 0) {
          await saveDbAsync('EDGE_ORDER_SYNC');
        }
        // P01 ack = poora saboot: order + payment + stock + GL +
        // normalized SQL. Normalized record har result ke liye dobara
        // try hota hai (duplicate/conflict par bhi, idempotent upsert),
        // taake pehle fail hua ack retry par mukammal ho sake. Koi hissa
        // fail ho to ack.complete=false aur error ACK_INCOMPLETE — agent
        // local copy mehfooz rakhega, khamoshi se synced nahi manega.
        for (const r of result.results) {
          if (!r.cloudOrderId || !r.ack) continue;
          const order = db.orders.find((o) => o.id === r.cloudOrderId);
          if (!order) {
            r.ack.complete = false;
            if (!r.error) r.error = 'ACK_INCOMPLETE';
            continue;
          }
          try {
            await recordNormalizedPosTransaction({
              tenantId: auth.tenantId,
              order: {
                id: order.id,
                tenantId: auth.tenantId,
                branchId: auth.station.branchId || auth.tenantId,
                orderNumber: order.orderNumber,
                channel: order.channel,
                status: order.status,
                tableId: order.tableId ?? null,
                customerId: order.customerId ?? null,
                subtotalPaisa: order.subtotalPaisa,
                discountPaisa: order.discountPaisa,
                taxPaisa: order.taxPaisa,
                serviceChargePaisa: order.serviceChargePaisa || 0,
                tipPaisa: order.tipPaisa || 0,
                totalPaisa: order.totalPaisa,
                createdAt: order.createdAt,
              },
              items: order.items.map((it, idx) => ({
                id: `${order.id}_it_${idx + 1}`,
                orderId: order.id,
                menuItemId: it.itemId,
                name: it.name,
                qty: it.qty,
                unitPricePaisa: it.unitPricePaisa,
                lineTotalPaisa: Math.round(it.unitPricePaisa * it.qty),
                modifiers: it.modifiers || [],
              })),
              payments: (order.tenders || []).map((t, idx) => ({
                id: `${order.id}_pay_${idx + 1}`,
                orderId: order.id,
                method: t.method,
                amountPaisa: t.amountPaisa,
                reference: t.reference || null,
                status: order.status === 'PAID' ? 'CAPTURED' : 'PENDING',
              })),
            });
            r.ack.normalized = true;
          } catch (normErr) {
            r.ack.normalized = false;
            logJson('ERROR', 'edge_sync_normalized_record_failed', {
              tenantId: auth.tenantId,
              orderId: order.id,
              error: normErr instanceof Error ? normErr.message : String(normErr),
            });
          }
          r.ack.complete =
            r.ack.order && r.ack.payment && r.ack.stock && r.ack.gl && r.ack.normalized && !r.error;
          if (!r.ack.complete && !r.error) {
            r.error = 'ACK_INCOMPLETE';
            r.message = 'Cloud ack incomplete (order/payment/stock/GL/normalized); local copy stays queued for retry.';
          }
          if (result.created.includes(order) || result.updated.includes(order)) {
            void appendTenantDeltaEvent({
              tenantId: auth.tenantId,
              entityType: 'ORDER',
              entityId: order.id,
              op: 'UPSERT',
              payload: { id: order.id, orderNumber: order.orderNumber, status: order.status, totalPaisa: order.totalPaisa, channel: order.channel },
            });
          }
        }
        return result;
      });
      res.json({
        ok: outcome.results.every((r) => !r.error && r.ack?.complete !== false),
        tenantId: auth.tenantId,
        branchId: auth.station.branchId,
        stationId: auth.station.id,
        results: outcome.results,
        created: outcome.created.length,
        updated: outcome.updated.length,
        duplicates: outcome.duplicates,
        rejected: outcome.rejected,
        serverTime: new Date().toISOString(),
      });
    } catch (err) {
      logJson('ERROR', 'edge_sync_orders_failed', {
        tenantId: auth.tenantId,
        stationId: auth.station.id,
        error: err instanceof Error ? err.message : String(err),
      });
      res.status(500).json({
        error: 'EDGE_SYNC_FAILED',
        message: 'Cloud sync could not be saved. Orders stay queued on the agent; retry.',
      });
    }
  });

  app.get('/api/v1/edge/menu-snapshot', (req, res) => {
    const auth = requireEdgeAgent(req, res);
    if (!auth) return;
    res.json(
      buildEdgeMenuSnapshot(db, {
        tenantId: auth.tenantId,
        agent: {
          stationId: auth.station.id,
          stationName: auth.station.stationName,
          branchId: auth.station.branchId,
        },
        isModuleActive,
        businessProfile: resolveBusinessProfile(db),
      })
    );
  });

  app.post('/api/v1/comms/sendqon', requireModule('P-07'), async (req, res) => {
    const { recipient, phone, template, summary } = req.body as {
      recipient: string;
      phone?: string;
      template: 'RECEIPT' | 'PAYSLIP' | 'PREP_SHEET' | 'BILL' | 'CORPORATE_INVOICE';
      summary: string;
    };
    if (!recipient?.trim() || !summary?.trim() || !phone?.trim()) {
      res.status(400).json({ error: 'INVALID_SENDQON', message: 'Recipient, recipient phone, and message summary required.' });
      return;
    }
    const categoryMap: Record<typeof template, SendqonMessage['category']> = {
      RECEIPT: 'RECEIPT',
      PAYSLIP: 'PAYSLIP',
      PREP_SHEET: 'SUPPLIER_PO',
      BILL: 'RECEIPT',
      CORPORATE_INVOICE: 'UDHAAR',
    };
    const tid = getActiveTenantId();
    const waIntegration = (tenantIntegrationsCache.get(tid) || []).find(
      (i) => i.providerId === 'WHATSAPP_CLOUD'
    );
    const delivery = await dispatchWhatsAppMessageAdapter({
      integration: waIntegration,
      recipientPhone: phone.trim(),
      recipientName: recipient.trim(),
      messageBody: summary.trim(),
      category: categoryMap[template] || 'RECEIPT',
    });
    const outboxStatus: SendqonMessage['status'] =
      delivery.status === 'SENT'
        ? 'SENT'
        : delivery.status === 'UNCONFIGURED'
          ? 'UNCONFIGURED'
          : 'FAILED';

    pushSendqonMessage(
      {
        recipientPhone: phone.trim(),
        recipientName: recipient.trim(),
        category: categoryMap[template] || 'RECEIPT',
        messageBody: summary.trim(),
        status: outboxStatus,
      },
      { verifiedLiveDelivery: delivery.status === 'SENT' }
    );
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      `SENDQON_${template}_${outboxStatus}`,
      `WhatsApp ${template} for ${recipient.trim()} (${outboxStatus}): ${delivery.message}`,
      outboxStatus === 'SENT' ? 'INFO' : 'WARNING'
    );
    await saveDbAsync('SENDQON_DISPATCH');
    res.json({
      sent: delivery.delivered,
      status: outboxStatus,
      message: delivery.message,
      context: getPublicContext(),
    });
  });

  app.get('/api/v1/sendqon/outbox', async (_req, res) => {
    const tid = getActiveTenantId();
    const outbox = await listSendqonOutboxFromSql(tid);
    tenantSendqonCache.set(tid, outbox);
    bumpContextGeneration(tid);
    res.json({ outbox });
  });

  app.post('/api/v1/sendqon/resend', requireRoles('OWNER', 'MANAGER', 'PLATFORM_ADMIN', 'CASHIER'), async (req, res) => {
    const { messageId } = req.body as { messageId: string };
    const tid = getActiveTenantId();
    const list = tenantSendqonCache.get(tid) || [];
    const orig = list.find((m) => m.id === messageId);
    if (!orig) {
      res.status(404).json({ error: 'MESSAGE_NOT_FOUND', message: 'Outbox message not found.' });
      return;
    }
    const waIntegration = (tenantIntegrationsCache.get(tid) || []).find(
      (i) => i.providerId === 'WHATSAPP_CLOUD'
    );
    const delivery = await dispatchWhatsAppMessageAdapter({
      integration: waIntegration,
      recipientPhone: orig.recipientPhone,
      recipientName: orig.recipientName,
      messageBody: `[Resent] ${orig.messageBody}`,
      category: orig.category,
    });
    const outboxStatus: SendqonMessage['status'] =
      delivery.status === 'SENT'
        ? 'SENT'
        : delivery.status === 'UNCONFIGURED'
          ? 'UNCONFIGURED'
          : 'FAILED';
    pushSendqonMessage(
      {
        recipientPhone: orig.recipientPhone,
        recipientName: orig.recipientName,
        category: orig.category,
        messageBody: `[Resent] ${orig.messageBody}`,
        status: outboxStatus,
      },
      { verifiedLiveDelivery: delivery.status === 'SENT' }
    );
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      `SENDQON_RESEND_${outboxStatus}`,
      `Resent ${orig.category} message to ${orig.recipientName} (${outboxStatus}): ${delivery.message}`,
      outboxStatus === 'SENT' ? 'INFO' : 'WARNING'
    );
    await saveDbAsync('SENDQON_RESEND');
    res.json(getPublicContext());
  });

  app.post('/api/v1/guest/unlock-table', requireModule('M-09'), (req, res) => {
    const { tableId, pin } = req.body as { tableId: string; pin: string };
    const tbl = db.tables.find((t) => t.id === tableId);
    if (!tbl) {
      res.status(404).json({ error: 'TABLE_NOT_FOUND' });
      return;
    }
    if (tbl.qrLockedUntil && new Date(tbl.qrLockedUntil).getTime() > Date.now()) {
      res.status(429).json({
        error: 'QR_TABLE_LOCKED',
        message: `Table ${tbl.name} QR PIN locked for 15m after 5 wrong guesses. Ask waiter for 1-Tap Approve.`,
      });
      return;
    }
    if (pin !== tbl.tablePin) {
      tbl.qrPinAttempts = (tbl.qrPinAttempts || 0) + 1;
      if (tbl.qrPinAttempts >= 5) {
        tbl.qrLockedUntil = new Date(Date.now() + 15 * 60000).toISOString();
        addAudit('QR Guest', 'GUEST', 'QR_PIN_RATE_LIMIT', `Table ${tbl.name} QR PIN locked 15m after 5 wrong attempts (R-35).`, 'WARNING');
        saveDb();
        res.status(429).json({
          error: 'QR_TABLE_LOCKED',
          message: `Too many wrong guesses. Table ${tbl.name} locked 15m (Ask waiter to Approve Table).`,
        });
        return;
      }
      saveDb();
      res.status(401).json({
        error: 'INVALID_TABLE_PIN',
        remainingAttempts: 5 - tbl.qrPinAttempts,
        message: `Incorrect Table PIN. ${5 - tbl.qrPinAttempts} of 5 attempts left before 15m lock.`,
      });
      return;
    }
    tbl.qrPinAttempts = 0;
    tbl.qrLockedUntil = null;
    tbl.qrApprovalPending = false;
    if (tbl.status === 'FREE') tbl.status = 'OCCUPIED';
    saveDb();
    res.json({ unlocked: true, context: getPublicContext() });
  });

  // 12. Operqon App Store & Guided Plugin Wizard
  app.post('/api/v1/operqon/apply-bundle', (req, res) => {
    const { bundle } = req.body as { bundle: 'STARTER' | 'GROWTH' | 'SCALE' | 'ENTERPRISE' };
    const sets: Record<typeof bundle, ModuleId[]> = {
      STARTER: ['P-01'],
      GROWTH: ['M-01', 'M-02', 'M-03', 'M-05', 'M-08', 'M-14', 'P-01', 'P-04', 'P-07'],
      SCALE: ['M-01', 'M-02', 'M-03', 'M-04', 'M-05', 'M-06', 'M-07', 'M-08', 'M-09', 'M-10', 'M-11', 'M-12', 'M-13', 'M-14', 'P-01', 'P-04', 'P-05', 'P-06', 'P-07', 'P-08'],
      ENTERPRISE: db.modules.map((m) => m.id),
    };
    const target = sets[bundle] || sets.STARTER;
    db.modules.forEach((m) => {
      m.active = target.includes(m.id);
    });
    addAudit(getCurrentUser()?.name ?? 'System', 'SYSTEM', 'OPERQON_BUNDLE_APPLIED', `Applied ${bundle} package (${target.length} active modules).`);
    saveDb();
    res.json(getPublicContext());
  });

  const resolveOperqonDependencies = (mod: ModuleManifest) => {
    const hardDeps = new Set<ModuleId>(mod.dependencies || []);
    if (mod.id === 'E-01' || mod.id === 'M-14') hardDeps.add('P-07');
    const missingHard = Array.from(hardDeps).filter((d) => !isModuleActive(d));

    const paymentPluginOptions: ModuleId[] = ['P-04', 'P-05', 'P-06'];
    const needsPaymentPlugin =
      (mod.id === 'M-09' || mod.id === 'M-11') && !paymentPluginOptions.some((pid) => isModuleActive(pid));

    return {
      missingHard,
      needsPaymentPlugin,
      paymentPluginOptions: needsPaymentPlugin ? paymentPluginOptions : [],
    };
  };

  app.post('/api/v1/operqon/toggle-module', adminOnly, async (req, res) => {
    const { moduleId, active, activateDependencies, selectedPaymentPluginId } = req.body as {
      moduleId: ModuleId;
      active: boolean;
      activateDependencies?: boolean;
      selectedPaymentPluginId?: ModuleId;
    };
    const mod = db.modules.find((m) => m.id === moduleId);
    if (!mod) {
      res.status(404).json({ error: 'MODULE_NOT_FOUND' });
      return;
    }

    if (active) {
      const { missingHard, needsPaymentPlugin, paymentPluginOptions } = resolveOperqonDependencies(mod);
      if (missingHard.length > 0 || needsPaymentPlugin) {
        if (!activateDependencies) {
          res.status(409).json({
            error: 'MISSING_DEPENDENCIES',
            missingDependencies: missingHard,
            missingPaymentPlugins: paymentPluginOptions,
            message:
              needsPaymentPlugin && missingHard.length === 0
                ? `${mod.name} requires at least one digital payment plugin (JazzCash P-04, EasyPaisa P-05, or Raast P-06).`
                : `${mod.name} requires ${missingHard.join(', ')}.`,
          });
          return;
        }
        for (const depId of missingHard) {
          const depMod = db.modules.find((m) => m.id === depId);
          if (depMod) depMod.active = true;
        }
        if (needsPaymentPlugin) {
          const chosenPayId =
            selectedPaymentPluginId && paymentPluginOptions.includes(selectedPaymentPluginId)
              ? selectedPaymentPluginId
              : 'P-06';
          const payMod = db.modules.find((m) => m.id === chosenPayId);
          if (payMod) payMod.active = true;
        }
      }
    }

    mod.active = active;
    if (!active) {
      mod.trialActive = false;
    }
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      active ? 'OPERQON_MODULE_ACTIVATED' : 'OPERQON_MODULE_DISABLED',
      `${mod.id} (${mod.shortName}) ${active ? 'ACTIVATED' : 'DISABLED'} in Operqon App Store.`
    );
    await saveDbAsync('OPERQON_MODULE_TOGGLED');
    res.json(getPublicContext());
  });

  app.post('/api/v1/operqon/plugin-wizard', (req, res) => {
    const { moduleId, merchantId, endpointMode, secretKey } = req.body as {
      moduleId: ModuleId;
      merchantId: string;
      endpointMode: 'CLOUD' | 'LOCAL_POS';
      secretKey?: string;
    };
    const mod = db.modules.find((m) => m.id === moduleId);
    if (!mod) {
      res.status(404).json({ error: 'PLUGIN_NOT_FOUND' });
      return;
    }
    const cleanSecret = (secretKey || `${moduleId}-KEY-${Date.now().toString().slice(-6)}`).trim();
    const encryptedSecret = encryptByocSecret(cleanSecret);
    mod.active = true;
    mod.wizardConfigured = true;
    mod.wizardMeta = {
      merchantId: merchantId || `${moduleId}-LIVE-901`,
      endpointMode: endpointMode || 'CLOUD',
      lastTestedAt: new Date().toISOString(),
      secretPreview: maskSecret(cleanSecret),
      encryptionAlg: 'AES-256-GCM',
      encryptedSecret,
    };
    addAudit(
      getCurrentUser()?.name ?? 'System',
      'SYSTEM',
      'BYOC_PLUGIN_CONFIGURED',
      `Configured & encrypted ${mod.id} (${mod.name}) secret via AES-256-GCM (${maskSecret(cleanSecret)}).`
    );
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/fiscal/retry-queue', async (_req, res) => {
    if (!Array.isArray(db.fiscalOutbox)) db.fiscalOutbox = [];
    const pending = db.fiscalOutbox.filter((f) => f.status !== 'SYNCED');
    const tid = getActiveTenantId();
    const fiscalIntegration = (tenantIntegrationsCache.get(tid) || []).find(
      (i) => i.providerId === 'FISCAL_TAX'
    );
    let syncedCount = 0;
    let unconfiguredCount = 0;
    let failedCount = 0;

    for (const entry of pending) {
      entry.retryCount += 1;
      entry.lastAttemptAt = new Date().toISOString();
      const result = await dispatchFiscalInvoiceAdapter({
        integration: fiscalIntegration,
        invoiceNo: entry.invoiceNo,
        orderNumber: entry.orderNumber,
        totalPaisa: entry.totalPaisa,
        taxPaisa: entry.taxPaisa,
        provider: entry.provider,
        branchName: db.branchName,
      });
      if (result.delivered) {
        entry.status = 'SYNCED';
        entry.lastError = undefined;
        syncedCount += 1;
      } else if (result.status === 'UNCONFIGURED') {
        entry.status = 'PENDING_LOCAL_IMS';
        entry.lastError = result.message;
        unconfiguredCount += 1;
      } else {
        entry.status = 'FAILED';
        entry.lastError = result.message;
        failedCount += 1;
      }
    }

    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'FISCAL_QUEUE_RETRY',
      `Fiscal sync batch checked ${pending.length} queued invoice(s): ${syncedCount} synced, ${unconfiguredCount} unconfigured, ${failedCount} failed.`,
      syncedCount === pending.length ? 'INFO' : 'WARNING'
    );
    await saveDbAsync('FISCAL_QUEUE_RETRY');
    res.json({
      retried: pending.length,
      synced: syncedCount,
      unconfigured: unconfiguredCount,
      failed: failedCount,
      pending: db.fiscalOutbox.filter((f) => f.status !== 'SYNCED').length,
      message:
        unconfiguredCount > 0
          ? 'Fiscal Tax Authority endpoint is not configured. Add live PRA/FBR/ZATCA credentials in Integrations.'
          : syncedCount > 0
            ? `Synced ${syncedCount} of ${pending.length} fiscal invoice(s) to live tax authority.`
            : pending.length === 0
              ? 'No pending fiscal invoices.'
              : `${failedCount} fiscal invoice(s) failed — inspect error details.`,
      context: getPublicContext(),
    });
  });

  const handlePaymentIpnVerify = async (req: Request, res: Response) => {
    const { moduleId, amountPaisa, orderRef } = (req.body || {}) as {
      moduleId?: ModuleId;
      amountPaisa?: number;
      orderRef?: string;
    };
    const modId: ModuleId = moduleId || 'P-06';
    const mod = db.modules.find((m) => m.id === modId);
    if (!mod) {
      res.status(404).json({ error: 'PLUGIN_NOT_FOUND' });
      return;
    }

    const providerMap: Partial<Record<ModuleId, string>> = {
      'P-04': 'JAZZCASH',
      'P-05': 'EASYPAISA',
      'P-06': 'RAAST',
      'P-08': 'STRIPE',
    };
    const providerId = providerMap[modId] || 'RAAST';
    const tid = getActiveTenantId();
    const tenantMeta = tenantsDirectory.find((t) => t.id === tid);
    const isSandbox = Boolean(tenantMeta?.isSandbox || tid === 'rektrs-sandbox');
    const integration = (tenantIntegrationsCache.get(tid) || []).find(
      (i) => i.providerId === providerId
    );
    const amt = Math.max(100, Math.round(amountPaisa || 145000));
    const ref = (orderRef || `${providerId}-${Date.now().toString().slice(-6)}`).trim();

    if (integration && integration.enabled && integration.endpointUrl.trim()) {
      const dispatch = await dispatchPaymentGatewayAdapter({
        integration,
        providerId,
        orderRef: ref,
        amountPaisa: amt,
        currency: db.currency,
      });
      addAudit(
        'Payment Gateway Adapter',
        'SYSTEM',
        dispatch.delivered ? 'PAYMENT_GATEWAY_ACCEPTED' : 'PAYMENT_GATEWAY_FAILED',
        `${providerId} (${ref}) · ${dispatch.message}`,
        dispatch.delivered ? 'INFO' : 'WARNING'
      );
      await saveDbAsync('PAYMENT_GATEWAY_VERIFY');
      res.json({
        verified: dispatch.delivered,
        status: dispatch.status,
        moduleId: modId,
        provider: mod.shortName,
        orderRef: ref,
        amountPaisa: amt,
        message: dispatch.message,
        context: getPublicContext(),
      });
      return;
    }

    if (isSandbox) {
      const sandboxSig = crypto
        .createHmac('sha256', `SANDBOX-${tid}`)
        .update(`${providerId}|${ref}|${amt}`)
        .digest('hex');
      addAudit(
        'Training Sandbox',
        'SYSTEM',
        'SANDBOX_PAYMENT_TEST',
        `Training Sandbox payment test for ${mod.shortName} (${ref}) · ${Math.round(amt / 100)} ${db.currency}.`
      );
      await saveDbAsync('SANDBOX_PAYMENT_TEST');
      res.json({
        verified: true,
        status: 'SANDBOX_TEST',
        moduleId: modId,
        provider: mod.shortName,
        orderRef: ref,
        amountPaisa: amt,
        signatureHex: sandboxSig,
        message: 'Training Sandbox test payment confirmed (sandbox branch only).',
        context: getPublicContext(),
      });
      return;
    }

    addAudit(
      'Payment Gateway Adapter',
      'SYSTEM',
      'PAYMENT_GATEWAY_UNCONFIGURED',
      `${providerId} live merchant credentials are not configured for ${db.branchName}. Configure in Integrations to enable live verification.`,
      'WARNING'
    );
    await saveDbAsync('PAYMENT_GATEWAY_UNCONFIGURED');
    res.json({
      verified: false,
      status: 'UNCONFIGURED',
      moduleId: modId,
      provider: mod.shortName,
      orderRef: ref,
      amountPaisa: amt,
      message: `${mod.shortName} live gateway is not configured. Add merchant endpoint & signing secret in Integrations, or confirm transfer manually.`,
      context: getPublicContext(),
    });
  };
  app.post('/api/v1/plugins/simulate-ipn', (req, res, next) => {
    if (process.env.NODE_ENV === 'production' && process.env.ALLOW_SANDBOX_SIMULATORS !== 'true') {
      res.status(403).json({
        error: 'SIMULATOR_DISABLED_IN_PRODUCTION',
        message: 'IPN simulation is disabled in production. Use signed provider webhooks (/api/v1/webhooks/payments/*).',
      });
      return;
    }
    next();
  }, handlePaymentIpnVerify);
  app.post('/api/v1/plugins/verify-ipn', handlePaymentIpnVerify);

  app.post('/api/v1/operqon/start-trial', adminOnly, async (req, res) => {
    const { moduleId, activateDependencies, selectedPaymentPluginId } = req.body as {
      moduleId: ModuleId;
      activateDependencies?: boolean;
      selectedPaymentPluginId?: ModuleId;
    };
    const mod = db.modules.find((m) => m.id === moduleId);
    if (!mod) {
      res.status(404).json({ error: 'MODULE_NOT_FOUND' });
      return;
    }
    const { missingHard, needsPaymentPlugin, paymentPluginOptions } = resolveOperqonDependencies(mod);
    if (missingHard.length > 0 || needsPaymentPlugin) {
      if (!activateDependencies) {
        res.status(409).json({
          error: 'MISSING_DEPENDENCIES',
          missingDependencies: missingHard,
          missingPaymentPlugins: paymentPluginOptions,
          message:
            needsPaymentPlugin && missingHard.length === 0
              ? `${mod.name} requires at least one digital payment plugin (JazzCash P-04, EasyPaisa P-05, or Raast P-06).`
              : `${mod.name} requires ${missingHard.join(', ')}.`,
        });
        return;
      }
      for (const depId of missingHard) {
        const depMod = db.modules.find((m) => m.id === depId);
        if (depMod) depMod.active = true;
      }
      if (needsPaymentPlugin) {
        const chosenPayId =
          selectedPaymentPluginId && paymentPluginOptions.includes(selectedPaymentPluginId)
            ? selectedPaymentPluginId
            : 'P-06';
        const payMod = db.modules.find((m) => m.id === chosenPayId);
        if (payMod) payMod.active = true;
      }
    }
    mod.active = true;
    mod.trialActive = true;
    mod.trialDaysRemaining = 14;
    mod.trialExpiresAt = new Date(Date.now() + 14 * 86400000).toISOString();
    addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'OPERQON_TRIAL_STARTED', `Started 14-day Free Trial of ${mod.id} (${mod.shortName}).`);
    await saveDbAsync('OPERQON_TRIAL_STARTED');
    res.json(getPublicContext());
  });

  // 13. Aggregator Hub (M-10)
  app.post('/api/v1/aggregators/toggle-pause', requireModule('M-10'), (req, res) => {
    const { channelId } = req.body as { channelId: string };
    const ch = db.aggregators.find((a) => a.id === channelId);
    if (ch) {
      ch.paused = !ch.paused;
      addAudit(getCurrentUser()?.name ?? 'System', 'SYSTEM', 'AGGREGATOR_PAUSE_TOGGLED', `${ch.name} store ${ch.paused ? 'PAUSED (30m)' : 'RESUMED'}.`);
      saveDb();
    }
    res.json(getPublicContext());
  });

  app.post('/api/v1/aggregators/simulate-order', requireModule('M-10'), (req, res) => {
    if (!db.currentShift) {
      res.status(409).json({ error: 'NO_OPEN_SHIFT', message: 'Open a shift first.' });
      return;
    }
    const requestedChannel = (req.body as { channelId?: 'FOODPANDA' | 'KRAVE_MART' | 'YANGO_FOOD' } | undefined)?.channelId || 'FOODPANDA';
    const agg = db.aggregators.find((a) => a.id === requestedChannel) ?? db.aggregators[0];
    if (agg.paused) {
      res.status(409).json({ error: 'CHANNEL_PAUSED', message: `${agg.name} store is currently paused (30m). Resume channel to receive orders.` });
      return;
    }
    const seq = db.nextOrderSeq++;
    const priceKey = agg.id === 'KRAVE_MART' ? 'KRAVE_MART' : agg.id === 'YANGO_FOOD' ? 'YANGO' : 'FOODPANDA';
    const primaryCat = db.catalog.find((c) => c.id === 'item-zinger' && !c.soldOut86) || db.catalog.find((c) => !c.soldOut86) || db.catalog[0];
    const unitPrice = primaryCat.channelPrices?.[priceKey] || Math.round(primaryCat.pricePaisa * 1.2);
    const qty = 2;
    const subtotalPaisa = unitPrice * qty;
    const aggDualTax = isModuleActive('P-01') || isModuleActive('P-02') || isModuleActive('P-03');
    const aggZatca = isModuleActive('P-09');
    const aggTaxCfg = db.taxConfig || { cashTaxBps: 0, digitalTaxBps: 0, dualTaxEnabled: false, taxAuthority: 'NONE' };
    const aggProfile = db.enterpriseProfile || buildDefaultBusinessProfile(db.branchName);
    const aggTaxChargeable = isOrderTaxChargeable({ taxConfig: aggTaxCfg, profile: aggProfile, dualTaxEnabled: aggDualTax, zatcaEnabled: aggZatca });
    const aggTaxExempt = false;
    const aggFlatVatBps = aggProfile.taxMode === 'VAT_FLAT'
      ? Math.round(Math.max(0, Math.min(30, Number(aggProfile.flatTaxRatePct ?? 15))) * 100)
      : null;
    const { taxPaisa, taxRateLabel } = computeDualTax(
      subtotalPaisa,
      [{ method: 'CARD', amountPaisa: subtotalPaisa }],
      aggDualTax && aggTaxChargeable,
      aggZatca && aggTaxChargeable,
      aggTaxExempt,
      {
        cashTaxBps: aggFlatVatBps !== null ? aggFlatVatBps : aggTaxCfg.cashTaxBps,
        digitalTaxBps: aggFlatVatBps !== null ? aggFlatVatBps : aggTaxCfg.digitalTaxBps,
      }
    );
    const totalPaisa = subtotalPaisa + taxPaisa;
    const commissionPaisa = Math.round((totalPaisa * agg.commissionPct) / 100);
    const netReceivablePaisa = totalPaisa - commissionPaisa;
    const fiscal = resolveFiscalStamp(seq);

    const fpOrder: Order = {
      id: `ord-${seq}`,
      orderNumber: `#${seq}`,
      idempotencyKey: `agg-${agg.id.toLowerCase()}-${seq}`,
      shiftId: db.currentShift.id,
      channel: 'FOODPANDA',
      customerName: `${agg.name} Dispatch`,
      deliveryFeePaisa: 0,
      status: 'PAID',
      items: [
        {
          lineId: `l-${seq}-1`,
          itemId: primaryCat.id,
          name: primaryCat.name,
          urduName: primaryCat.urduName,
          station: primaryCat.station,
          prepMinutes: primaryCat.prepMinutes,
          qty,
          unitPricePaisa: unitPrice,
          discountPaisa: 0,
          modifiers: [{ groupId: 'mg-spice', optionId: 'sp-tez', label: 'Tez Mirch', urduLabel: 'تیز مرچ', badgeColor: 'red', pricePaisa: 0 }],
        },
      ],
      subtotalPaisa,
      discountPaisa: 0,
      taxPaisa,
      taxRateLabel,
      tipPaisa: 0,
      totalPaisa,
      tenders: [{ id: `t-${seq}`, method: 'CARD', amountPaisa: totalPaisa, reference: `${agg.id}-${seq}` }],
      changeDuePaisa: 0,
      fiscalInvoiceNo: fiscal.fiscalInvoiceNo,
      fiscalProvider: fiscal.fiscalProvider,
      createdAt: new Date().toISOString(),
      paidAt: new Date().toISOString(),
    };
    db.orders.unshift(fpOrder);
    enqueueFiscalSync(fpOrder, fiscal.fiscalModuleId);
    depleteOrderInventory(fpOrder.items, 'FOODPANDA', fpOrder.orderNumber, false);

    addBalancedJournal(`AGG-${fpOrder.orderNumber}`, 'M-10 Aggregator Hub', `${agg.name} Order ${fpOrder.orderNumber} (${agg.commissionPct}% Commission)`, [
      { accountCode: '1020', accountName: `${agg.name} Net Receivable`, debitPaisa: netReceivablePaisa, creditPaisa: 0 },
      { accountCode: '5301', accountName: `${agg.name} Commission Expense (${agg.commissionPct}%)`, debitPaisa: commissionPaisa, creditPaisa: 0 },
      { accountCode: '4001', accountName: 'Food & Beverage Revenue', debitPaisa: 0, creditPaisa: subtotalPaisa },
      ...(taxPaisa > 0 ? [{ accountCode: '2201', accountName: 'PRA Output Tax Payable', debitPaisa: 0, creditPaisa: taxPaisa }] : []),
    ]);
    postOrderRecipeCogsToGl(fpOrder.orderNumber, agg.name, fpOrder.items);

    if (isModuleActive('M-01')) {
      db.kdsTickets.push({
        id: `kds-${seq}`,
        orderId: fpOrder.id,
        orderNumber: fpOrder.orderNumber,
        channel: 'FOODPANDA',
        waiterOrCashier: agg.name,
        stationFilter: 'All',
        status: 'ACTIVE',
        createdAt: fpOrder.createdAt,
        elapsedSecondsOffset: 0,
        items: fpOrder.items,
      });
    }
    enqueueKotPrintJobs(
      { orderId: fpOrder.id, orderNumber: fpOrder.orderNumber, channel: 'FOODPANDA', waiterOrCashier: agg.name },
      fpOrder.items
    );
    agg.ordersToday += 1;
    agg.salesPaisa += fpOrder.totalPaisa;
    addAudit(
      agg.name,
      'SYSTEM',
      'AGGREGATOR_ORDER_SYNCED',
      `Received ${agg.name} ${fpOrder.orderNumber} (Gross Rs ${Math.round(totalPaisa / 100)} / Comm -Rs ${Math.round(commissionPaisa / 100)} / Net Rs ${Math.round(netReceivablePaisa / 100)}).`
    );
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/aggregators/bulk-price', requireModule('M-10'), (req, res) => {
    const { target, pctDelta } = req.body as {
      target: 'FOODPANDA' | 'KRAVE_MART' | 'YANGO';
      pctDelta: number;
    };
    for (const item of db.catalog) {
      if (!item.channelPrices) item.channelPrices = {};
      if (pctDelta === 0) {
        const mult = target === 'FOODPANDA' ? 1.22 : target === 'KRAVE_MART' ? 1.15 : 1.18;
        item.channelPrices[target] = Math.round(item.pricePaisa * mult);
      } else {
        const base = item.channelPrices[target] || item.pricePaisa;
        item.channelPrices[target] = Math.max(1000, Math.round(base * (1 + pctDelta / 100)));
      }
    }
    addAudit(
      getCurrentUser()?.name ?? 'System',
      'SYSTEM',
      'AGGREGATOR_BULK_PRICE_SYNC',
      `Updated ${target} catalog pricing (${pctDelta === 0 ? 'reset to standard markup' : `${pctDelta > 0 ? '+' : ''}${pctDelta}%`}) across ${db.catalog.length} items.`
    );
    saveDb();
    res.json(getPublicContext());
  });

  // 14. Workforce Roster, Geo-Selfie & Peshgi (M-12)
  app.post('/api/v1/workforce/clock-in', requireModule('M-12'), (req, res) => {
    const { staffId, lat, lng, selfieDataUrl, terminalOverride, simulatedFallback, managerPin } = req.body as {
      staffId: string;
      lat?: number;
      lng?: number;
      selfieDataUrl?: string;
      terminalOverride?: boolean;
      simulatedFallback?: boolean;
      managerPin?: string;
    };
    const st = db.staff.find((s) => s.id === staffId);
    if (!st) {
      res.status(404).json({ error: 'STAFF_NOT_FOUND', message: 'Staff member not found.' });
      return;
    }

    if (selfieDataUrl) {
      if (
        (!selfieDataUrl.startsWith('data:image/jpeg;base64,') &&
          !selfieDataUrl.startsWith('data:image/png;base64,')) ||
        selfieDataUrl.length > 2_000_000
      ) {
        res.status(400).json({ error: 'INVALID_SELFIE', message: 'Selfie snapshot must be JPEG/PNG under 1.5MB.' });
        return;
      }
    }

    const BRANCH_LAT = 31.512;
    const BRANCH_LNG = 74.349;
    const hasHardwareGps = typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng);
    const isTerminalOverride = Boolean(terminalOverride || simulatedFallback) || !hasHardwareGps;

    if (isTerminalOverride) {
      const actor = getCurrentUser();
      const isManagerSession =
        actor?.role === 'OWNER' || actor?.role === 'MANAGER' || actor?.role === 'PLATFORM_ADMIN';
      const pinApprover = verifyManagerOrOwnerPin(managerPin);
      if (!isManagerSession && !pinApprover) {
        res.status(403).json({
          error: 'TERMINAL_OVERRIDE_REQUIRES_MANAGER',
          message: 'Branch Terminal Override requires an authenticated Manager/Owner session or Manager PIN.',
        });
        return;
      }
    }

    const effLat = hasHardwareGps ? Number(lat) : BRANCH_LAT;
    const effLng = hasHardwareGps ? Number(lng) : BRANCH_LNG;
    const distanceMeters = isTerminalOverride ? 0 : haversineDistanceMeters(BRANCH_LAT, BRANCH_LNG, effLat, effLng);

    if (!isTerminalOverride && distanceMeters > 250) {
      res.status(403).json({
        error: 'OUTSIDE_GEOFENCE',
        distanceMeters,
        message: `Detected location is ${distanceMeters}m from ${db.branchName} (must be within 250m geofence, or use Manager Terminal Override).`,
      });
      return;
    }

    st.clockedInAt = new Date().toISOString();
    st.geoVerified = true;
    st.lastClockInGeo = {
      lat: Number(effLat.toFixed(5)),
      lng: Number(effLng.toFixed(5)),
      distanceMeters,
      selfieCaptured: Boolean(selfieDataUrl),
      mode: isTerminalOverride ? 'TERMINAL_OVERRIDE' : 'HARDWARE_GPS',
      verifiedAt: st.clockedInAt,
    };
    addAudit(
      st.name,
      st.role,
      isTerminalOverride ? 'TERMINAL_OVERRIDE_CLOCK_IN' : 'GEO_SELFIE_CLOCK_IN',
      `${st.name} clocked in (${st.lastClockInGeo.mode}${isTerminalOverride ? ` approved by ${getCurrentUser()?.name || 'System'}` : `, ${distanceMeters}m from ${db.branchName}`}${selfieDataUrl ? ', camera selfie verified' : ''}).`
    );
    saveDb('WORKFORCE_CLOCK_IN');
    res.json(getPublicContext());
  });

  app.post('/api/v1/workforce/peshgi', requireModule('M-12'), (req, res) => {
    const { staffId, amountPaisa } = req.body as { staffId: string; amountPaisa: number };
    const st = db.staff.find((s) => s.id === staffId);
    if (st && amountPaisa > 0) {
      st.peshgiPaisa += Math.round(amountPaisa);
      addBalancedJournal(`PSH-${Date.now().toString().slice(-4)}`, 'M-12 Peshgi Payroll', `Salary advance (Peshgi) to ${st.name}`, [
        { accountCode: '1205', accountName: 'Staff Peshgi Advances Receivable', debitPaisa: Math.round(amountPaisa), creditPaisa: 0 },
        { accountCode: '1001', accountName: 'Cash in Till Drawer', debitPaisa: 0, creditPaisa: Math.round(amountPaisa) },
      ]);
      addAudit(getCurrentUser()?.name ?? 'System', 'SYSTEM', 'PESHGI_ISSUED', `Issued Rs ${Math.round(amountPaisa / 100)} Peshgi advance to ${st.name}.`);
      saveDb();
    }
    res.json(getPublicContext());
  });

  app.post('/api/v1/workforce/adjust', requireModule('M-12'), (req, res) => {
    const { staffId, kind, amountPaisa } = req.body as {
      staffId: string;
      kind: 'OVERTIME' | 'LATE_FINE';
      amountPaisa: number;
    };
    const st = db.staff.find((s) => s.id === staffId);
    if (!st || !amountPaisa || amountPaisa <= 0) {
      res.status(400).json({ error: 'INVALID_ADJUSTMENT' });
      return;
    }
    const amt = Math.round(amountPaisa);
    if (kind === 'OVERTIME') {
      st.overtimePaisa += amt;
    } else {
      st.lateFinesPaisa += amt;
    }
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      `PAYROLL_${kind}`,
      `Applied ${kind === 'OVERTIME' ? 'Overtime +' : 'Late Fine -'}Rs ${Math.round(amt / 100)} for ${st.name}.`
    );
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/workforce/run-payroll', requireModule('M-12'), (_req, res) => {
    const salaried = db.staff.filter((s) => s.baseSalaryPaisa > 0);
    let grossBaseOt = 0;
    let totalTips = 0;
    let totalPeshgi = 0;
    let totalFines = 0;
    let totalNet = 0;

    for (const s of salaried) {
      // Deductions are capped at this month's pay per staff member; any
      // excess peshgi/fine carries forward instead of making the journal
      // unbalanced (credits > debits) after staff fields were zeroed.
      const pay = s.baseSalaryPaisa + s.overtimePaisa + s.tipPoolPaisa;
      const peshgiApplied = Math.min(s.peshgiPaisa, pay);
      const finesApplied = Math.min(s.lateFinesPaisa, pay - peshgiApplied);
      const net = pay - peshgiApplied - finesApplied;
      grossBaseOt += s.baseSalaryPaisa + s.overtimePaisa;
      totalTips += s.tipPoolPaisa;
      totalPeshgi += peshgiApplied;
      totalFines += finesApplied;
      totalNet += net;
      s.overtimePaisa = 0;
      s.tipPoolPaisa = 0;
      s.peshgiPaisa -= peshgiApplied;
      s.lateFinesPaisa -= finesApplied;
    }

    const lines: JournalEntry['lines'] = [];
    if (grossBaseOt > 0) {
      lines.push({ accountCode: '5101', accountName: 'Staff Salaries & Overtime Expense', debitPaisa: grossBaseOt, creditPaisa: 0 });
    }
    if (totalTips > 0) {
      lines.push({ accountCode: '2310', accountName: 'Staff Tip Pool Clearing', debitPaisa: totalTips, creditPaisa: 0 });
    }
    if (totalPeshgi > 0) {
      lines.push({ accountCode: '1205', accountName: 'Staff Peshgi Advances Deducted', debitPaisa: 0, creditPaisa: totalPeshgi });
    }
    if (totalFines > 0) {
      lines.push({ accountCode: '4903', accountName: 'Late Attendance Fine Deductions', debitPaisa: 0, creditPaisa: totalFines });
    }
    if (totalNet > 0) {
      lines.push({ accountCode: '1020', accountName: 'Bank Payroll Settlement Clearing', debitPaisa: 0, creditPaisa: totalNet });
    }

    if (lines.length >= 2) {
      addBalancedJournal(`PAY-${Date.now().toString().slice(-4)}`, 'M-12 Monthly Payroll', `Settled monthly payroll across ${salaried.length} staff`, lines);
    }
    addAudit(getCurrentUser()?.name ?? 'System', 'SYSTEM', 'MONTHLY_PAYROLL_SETTLED', `Settled net payroll Rs ${Math.round(totalNet / 100)} (Peshgi deducted: Rs ${Math.round(totalPeshgi / 100)}).`);
    saveDb();
    res.json({ settledNetPaisa: totalNet, staffCount: salaried.length, context: getPublicContext() });
  });

  app.post('/api/v1/workforce/roster', requireModule('M-12'), (req, res) => {
    const { staffId, day, shift } = req.body as {
      staffId: string;
      day: 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun';
      shift: 'Morning 10-6' | 'Evening 6-2' | 'OFF';
    };
    const st = db.staff.find((s) => s.id === staffId);
    if (!st) {
      res.status(404).json({ error: 'STAFF_NOT_FOUND' });
      return;
    }
    if (!st.weeklyRoster) {
      st.weeklyRoster = { Mon: 'Evening 6-2', Tue: 'Evening 6-2', Wed: 'Evening 6-2', Thu: 'Evening 6-2', Fri: 'Evening 6-2', Sat: 'Evening 6-2', Sun: 'OFF' };
    }
    st.weeklyRoster[day] = shift;
    saveDb();
    res.json(getPublicContext());
  });

  // Core Staff, Roles & PINs CRUD (Standardized 4–6 digit numeric PINs + Lifecycle Endpoints)
  app.post('/api/v1/staff/save', requireRoles('OWNER', 'GM', 'MANAGER', 'PLATFORM_ADMIN'), (req: AuthedRequest, res) => {
    const { id, name, email, role, pin, baseSalaryPaisa, shiftBlock, status, assignedBranchIds, systemAccess } = req.body as {
      id?: string;
      name: string;
      email?: string;
      role: UserRole;
      pin?: string;
      baseSalaryPaisa?: number;
      shiftBlock?: string;
      status?: 'ACTIVE' | 'DISABLED';
      systemAccess?: boolean;
      assignedBranchIds?: string[];
    };
    const actorRole = req.sessionUser?.role;
    if (role === 'PLATFORM_ADMIN') {
      res.status(403).json({ error: 'FORBIDDEN_ROLE', message: 'PLATFORM_ADMIN cannot be assigned via branch staff management.' });
      return;
    }
    const assignableRoles: UserRole[] = ['OWNER', 'GM', 'MANAGER', 'SUPERVISOR', 'CASHIER', 'WAITER', 'KITCHEN', 'ACCOUNTANT', 'STAFF'];
    if (role !== undefined && !assignableRoles.includes(role)) {
      res.status(400).json({ error: 'INVALID_ROLE', message: 'Unknown staff role.' });
      return;
    }
    if (role === 'OWNER' && actorRole !== 'OWNER' && actorRole !== 'PLATFORM_ADMIN') {
      res.status(403).json({ error: 'PRIVILEGED_ROLE_ESCALATION_BLOCKED', message: 'Only OWNER or PLATFORM_ADMIN can create or promote an OWNER account.' });
      return;
    }
    if (role === 'GM' && actorRole !== 'OWNER' && actorRole !== 'PLATFORM_ADMIN') {
      res.status(403).json({ error: 'PRIVILEGED_ROLE_ESCALATION_BLOCKED', message: 'Only OWNER or PLATFORM_ADMIN can create or promote a GM account.' });
      return;
    }
    const cleanPin = pin ? pin.trim() : '';
    if (!name?.trim() || (cleanPin && !isValidStaffPin(cleanPin))) {
      res.status(400).json({ error: 'INVALID_STAFF', message: 'Staff name and optional 4 to 6 digit numeric PIN required.' });
      return;
    }
    if (cleanPin && db.staff.some((s) => matchesStaffPin(s, cleanPin) && s.id !== id)) {
      res.status(409).json({ error: 'DUPLICATE_PIN', message: 'Another staff member already uses this PIN.' });
      return;
    }
    const existing = id ? db.staff.find((s) => s.id === id) : undefined;
    const nowIso = new Date().toISOString();
    if (existing) {
      existing.name = name.trim();
      if (email !== undefined) existing.email = email.trim() || undefined;
      existing.role = role;
      if (status) existing.status = status;
      if (Array.isArray(assignedBranchIds) && assignedBranchIds.length > 0) {
        existing.assignedBranchIds = assignedBranchIds;
      }
      if (cleanPin) {
        existing.pinHash = hashStaffPin(cleanPin);
        existing.pinUpdatedAt = nowIso;
        existing.systemAccess = true;
        delete existing.pin;
        revokeSessionsForStaff(getActiveTenantId(), existing.id, getCurrentUser()?.name ?? 'System');
      }
      if (status === 'DISABLED') {
        revokeSessionsForStaff(getActiveTenantId(), existing.id, getCurrentUser()?.name ?? 'System');
      }
      if (baseSalaryPaisa !== undefined) existing.baseSalaryPaisa = Math.max(0, Math.round(baseSalaryPaisa || 0));
      if (shiftBlock) existing.shiftBlock = shiftBlock;
      addAudit(
        getCurrentUser()?.name ?? 'System',
        getCurrentUser()?.role ?? 'SYSTEM',
        'STAFF_UPDATED',
        `Updated staff profile for ${existing.name} (${existing.role})${cleanPin ? ' · PIN rotated (scrypt)' : ''}.`
      );
    } else {
      // HR-only staff (systemAccess=false / role STAFF) never get a seeded
      // PIN; only system users receive one.
      const hrOnly = systemAccess === false || role === 'STAFF';
      const assignedPin = cleanPin || (hrOnly ? '' : String(Math.floor(100000 + Math.random() * 899999)));
      db.staff.push({
        id: `staff-${Date.now()}`,
        name: name.trim(),
        email: email?.trim() || undefined,
        role: role || 'CASHIER',
        status: status || 'ACTIVE',
        systemAccess: !hrOnly,
        pinHash: assignedPin ? hashStaffPin(assignedPin) : undefined,
        pinUpdatedAt: assignedPin ? nowIso : undefined,
        pinAttempts: 0,
        lockedUntil: null,
        branch: db.branchName,
        assignedBranchIds: Array.isArray(assignedBranchIds) && assignedBranchIds.length > 0 ? assignedBranchIds : [db.branchName],
        baseSalaryPaisa: Math.max(0, Math.round(baseSalaryPaisa || 0)),
        overtimePaisa: 0,
        tipPoolPaisa: 0,
        lateFinesPaisa: 0,
        peshgiPaisa: 0,
        shiftBlock: shiftBlock || 'Evening 4PM–12AM',
        geoVerified: false,
        weeklyRoster: { Mon: 'Evening 6-2', Tue: 'Evening 6-2', Wed: 'Evening 6-2', Thu: 'Evening 6-2', Fri: 'Evening 6-2', Sat: 'Evening 6-2', Sun: 'OFF' },
      });
      addAudit(
        getCurrentUser()?.name ?? 'System',
        getCurrentUser()?.role ?? 'SYSTEM',
        'STAFF_CREATED',
        `Added new ${role} member: ${name.trim()} (scrypt PIN hash stored).`
      );
    }
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/staff/:id/status', (req, res) => {
    const member = db.staff.find((s) => s.id === req.params.id);
    if (!member) {
      res.status(404).json({ error: 'STAFF_NOT_FOUND', message: 'Staff member not found.' });
      return;
    }
    const nextStatus = (req.body as { status?: string })?.status === 'DISABLED' ? 'DISABLED' : 'ACTIVE';
    member.status = nextStatus;
    let revokedCount = 0;
    if (nextStatus === 'DISABLED') {
      revokedCount = revokeSessionsForStaff(getActiveTenantId(), member.id, getCurrentUser()?.name ?? 'System');
    }
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      nextStatus === 'DISABLED' ? 'STAFF_DISABLED' : 'STAFF_REACTIVATED',
      `${member.name} (${member.role}) marked ${nextStatus}${revokedCount > 0 ? ` · ${revokedCount} active session(s) revoked immediately` : ''}.`,
      nextStatus === 'DISABLED' ? 'WARNING' : 'INFO'
    );
    saveDb();
    res.json({ ok: true, staffId: member.id, status: member.status, revokedSessions: revokedCount, context: getPublicContext() });
  });

  app.post('/api/v1/staff/:id/unlock-pin', (req, res) => {
    const member = db.staff.find((s) => s.id === req.params.id);
    if (!member) {
      res.status(404).json({ error: 'STAFF_NOT_FOUND', message: 'Staff member not found.' });
      return;
    }
    member.pinAttempts = 0;
    member.lockedUntil = null;
    clearPinLockout({ tenantId: getActiveTenantId(), staffId: member.id });
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'STAFF_PIN_UNLOCKED',
      `Manually cleared R-35 PIN lockout for ${member.name} (${member.role}).`,
      'WARNING'
    );
    saveDb();
    res.json({ ok: true, staffId: member.id, context: getPublicContext() });
  });

  app.post('/api/v1/staff/:id/reset-pin', (req, res) => {
    const member = db.staff.find((s) => s.id === req.params.id);
    if (!member) {
      res.status(404).json({ error: 'STAFF_NOT_FOUND', message: 'Staff member not found.' });
      return;
    }
    const newPin = String((req.body as { newPin?: string })?.newPin || '').trim();
    if (!isValidStaffPin(newPin)) {
      res.status(400).json({ error: 'INVALID_PIN_FORMAT', message: 'New PIN must be 4 to 6 numeric digits.' });
      return;
    }
    if (db.staff.some((s) => s.id !== member.id && matchesStaffPin(s, newPin))) {
      res.status(409).json({ error: 'DUPLICATE_PIN', message: 'Another staff member already uses this PIN.' });
      return;
    }
    member.pinHash = hashStaffPin(newPin);
    member.pinUpdatedAt = new Date().toISOString();
    member.pinAttempts = 0;
    member.lockedUntil = null;
    delete member.pin;
    clearPinLockout({ tenantId: getActiveTenantId(), staffId: member.id });
    const revokedCount = revokeSessionsForStaff(getActiveTenantId(), member.id, getCurrentUser()?.name ?? 'System');
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'STAFF_PIN_RESET',
      `Rotated PIN for ${member.name} (${member.role}) · ${revokedCount} active session(s) revoked.`,
      'WARNING'
    );
    saveDb();
    res.json({ ok: true, staffId: member.id, revokedSessions: revokedCount, context: getPublicContext() });
  });

  // Edge Bridge heartbeat: any signed-in terminal (cashier PC = edge host)
  // registers itself so Fleet Health shows a real Online/Offline state.
  app.post('/api/v1/edge/heartbeat', (req: AuthedRequest, res) => {
    const session = req.sessionUser;
    if (!session) {
      res.status(401).json({ error: 'AUTH_REQUIRED' });
      return;
    }
    if (!db.enterprise) {
      res.status(409).json({ error: 'EDGE_NOT_AVAILABLE' });
      return;
    }
    if (!Array.isArray(db.enterprise.lanMeshNodes)) db.enterprise.lanMeshNodes = [];
    db.enterprise.lanMeshNodes = dedupeLanNodes(db.enterprise.lanMeshNodes);
    const nodes = db.enterprise.lanMeshNodes;
    const nodeId = stableNodeId(req.body?.terminalId, session.deviceSessionId || session.id);
    const nowIso = new Date().toISOString();
    let node = nodes.find((n) => n.id === nodeId);
    if (!node) {
      node = {
        id: nodeId,
        name: String(req.body?.name || `${session.name} Terminal`).slice(0, 80),
        ip: resolveTrustedClientIp(req),
        role: nodes.some((n) => n.role === 'PRIMARY') ? 'STANDBY' : 'PRIMARY',
        lastHeartbeatSec: 0,
        lastHeartbeatAt: nowIso,
      };
      nodes.push(node);
    } else {
      node.lastHeartbeatAt = nowIso;
      node.lastHeartbeatSec = 0;
      node.ip = resolveTrustedClientIp(req);
      if (req.body?.name) node.name = String(req.body.name).slice(0, 80);
      if (node.role === 'OFFLINE') node.role = 'STANDBY';
    }
    saveDb();
    res.json({ ok: true, edgeBridgeOnline: true, node: { id: node.id, role: node.role, lastHeartbeatAt: nowIso } });
  });

  // Router / LAN / WAN network settings: one saved place for every terminal.
  app.get('/api/v1/network/settings', (req: AuthedRequest, res) => {
    if (!req.sessionUser) { res.status(401).json({ error: 'AUTH_REQUIRED' }); return; }
    res.json({ ok: true, settings: db.enterprise?.networkSettings || EMPTY_NETWORK_SETTINGS, terminals: dedupeLanNodes((db.enterprise?.lanMeshNodes || []).map((n) => ({ ...n }))) });
  });
  app.put('/api/v1/network/settings', (req: AuthedRequest, res) => {
    const session = req.sessionUser;
    if (!session) { res.status(401).json({ error: 'AUTH_REQUIRED' }); return; }
    if (!['OWNER', 'MANAGER', 'PLATFORM_ADMIN'].includes(session.role)) { res.status(403).json({ error: 'OWNER_OR_MANAGER_ONLY' }); return; }
    const v = validateNetworkSettings(req.body || {}, db.enterprise?.networkSettings || null);
    if (!v.ok) { res.status(400).json({ error: v.error }); return; }
    if (!db.enterprise) { res.status(409).json({ error: 'ENTERPRISE_NOT_AVAILABLE' }); return; }
    db.enterprise.networkSettings = v.settings;
    addAudit(session.name, session.role, 'NETWORK_SETTINGS_UPDATED', `Router ${v.settings.routerIp || '-'} · LAN hub ${v.settings.hubLanUrl || '-'} · WAN ${v.settings.wanUrl || '-'} · DHCP reserved ${v.settings.dhcpReserved ? 'yes' : 'no'} · Edge token ${v.settings.edgeToken ? 'manual override set' : 'automatic'}`);
    saveDb();
    res.json({ ok: true, settings: v.settings });
  });

  // Active Device Sessions & Remote Force Logout
  app.get('/api/v1/devices/sessions', (req: AuthedRequest, res) => {
    const sessions = listTenantDeviceSessions(getActiveTenantId(), req.sessionUser?.deviceSessionId);
    res.json({ sessions });
  });

  app.post('/api/v1/devices/sessions/:id/revoke', (req: AuthedRequest, res) => {
    const revoked = revokeDeviceSession(
      getActiveTenantId(),
      req.params.id,
      getCurrentUser()?.name ?? 'System'
    );
    if (!revoked) {
      res.status(404).json({ error: 'SESSION_NOT_FOUND', message: 'Active device session not found.' });
      return;
    }
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'DEVICE_SESSION_REVOKED',
      `Force-logged-out ${revoked.deviceLabel} (${revoked.staffName} · ${revoked.surface}).`,
      'WARNING'
    );
    saveDb();
    res.json({ ok: true, revoked, sessions: listTenantDeviceSessions(getActiveTenantId(), req.sessionUser?.deviceSessionId) });
  });

  app.post('/api/v1/devices/sessions/revoke-all', (req: AuthedRequest, res) => {
    const count = revokeAllTenantSessions(
      getActiveTenantId(),
      getCurrentUser()?.name ?? 'System',
      req.sessionUser?.deviceSessionId
    );
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'ALL_DEVICE_SESSIONS_REVOKED',
      `Force-logged-out ${count} other terminal session(s) across ${db.branchName}.`,
      'CRITICAL'
    );
    saveDb();
    res.json({ ok: true, revokedCount: count, sessions: listTenantDeviceSessions(getActiveTenantId(), req.sessionUser?.deviceSessionId) });
  });

  // 15. Guest Feedback & Review Centre (M-14)
  // Every guest gets the same options regardless of rating (no review
  // gating): feedback is recorded for the manager, and the public review
  // link from Business Settings is offered to everyone equally.
  app.post('/api/v1/feedback/submit', requireModule('M-14'), (req, res) => {
    const { customerName, orderNumber, rating, comment } = req.body as {
      customerName?: string;
      orderNumber?: string;
      rating: 'HAPPY' | 'NEUTRAL' | 'SAD';
      comment?: string;
    };
    if (!['HAPPY', 'NEUTRAL', 'SAD'].includes(rating)) {
      res.status(400).json({ error: 'INVALID_RATING', message: 'Select a rating first.' });
      return;
    }
    const cleanOrder = (orderNumber || '').trim();
    const feedback = {
      id: `fb-${Date.now()}`,
      customerName: (customerName || '').trim() || 'Walk-In Guest',
      orderNumber: cleanOrder,
      rating,
      comment: (comment || '').trim() || undefined,
      routedTo: 'REVIEW_CENTRE' as const,
      createdAt: new Date().toISOString(),
    };
    db.feedbacks.unshift(feedback);
    if (rating !== 'HAPPY') {
      addAudit(
        'Review Centre',
        'SYSTEM',
        'GUEST_FEEDBACK_ATTENTION',
        `${rating} feedback from ${feedback.customerName}${cleanOrder ? ` (${cleanOrder})` : ''}: "${feedback.comment || 'No comment'}" — manager follow-up required.`,
        'WARNING'
      );
    }
    saveDb();
    res.json({
      ok: true,
      feedbackId: feedback.id,
      routedTo: 'REVIEW_CENTRE',
      publicReviewUrl:
        (db as typeof db & { businessProfile?: { googleReviewUrl?: string } }).businessProfile?.googleReviewUrl?.trim() ||
        db.enterpriseProfile?.googleReviewUrl?.trim() ||
        null,
      context: getPublicContext(),
    });
  });

  // 16. Enterprise Actions (E-01..E-08)
  app.post('/api/v1/enterprise/action', (req, res) => {
    const { type, payload } = req.body as { type: string; payload?: Record<string, unknown> };
    const reqMap: Record<string, ModuleId[]> = {
      SIMULATE_WA_AI_VOICE: ['E-01'],
      FIRE_WA_AI_ORDER: ['E-01'],
      CREATE_REQUISITION: ['E-02'],
      CONFIRM_GRN: ['E-02'],
      ISSUE_ROYALTY_INVOICE: ['E-03'],
      SWITCH_DARK_BRAND: ['E-04'],
      ADD_CATERING: ['E-05'],
      SETTLE_CATERING_EVENT: ['E-05'],
      TOGGLE_KDS_THROTTLE: ['E-06'],
      SETTLE_TIP_POOL: ['M-12', 'E-07'],
      CONFIRM_SUPPLIER_PO_RATE: ['E-07'],
      RECEIVE_SUPPLIER_PO: ['E-07'],
      FAILOVER_LAN_PRIMARY: ['E-08'],
      RESTORE_LAN_MESH: ['E-08'],
    };
    if (type === 'CREATE_REQUISITION' && (!String(payload?.toBranch || '').trim() || !String(payload?.itemsSummary || '').trim())) {
      res.status(400).json({
        error: 'REQUISITION_REQUIRED',
        message: 'Requisition destination branch and items summary are required.',
      });
      return;
    }
    const requiredAny = reqMap[type];
    if (requiredAny && !requiredAny.some((m) => isModuleActive(m))) {
      res.status(403).json({
        error: 'MODULE_NOT_ACTIVE',
        moduleId: requiredAny[0],
        message: 'This feature is currently switched off for your restaurant. Enable it from your tenant dashboard Modules tab.',
      });
      return;
    }
    if (type === 'SWITCH_DARK_BRAND' && payload?.brand) {
      db.enterprise.activeDarkBrand = payload.brand as typeof db.enterprise.activeDarkBrand;
    } else if (type === 'FIRE_WA_AI_ORDER' && payload?.id) {
      const botOrder = db.enterprise.whatsappAiOrders.find((w) => w.id === payload.id);
      if (botOrder && !botOrder.kdsFired) {
        botOrder.paymentStatus = 'PAID_RAAST';
        botOrder.kdsFired = true;
        if (isModuleActive('M-01')) {
          const seq = db.nextOrderSeq++;
          db.kdsTickets.push({
            id: `kds-${seq}`,
            orderId: `ord-${seq}`,
            orderNumber: `#${seq}`,
            channel: 'DELIVERY',
            waiterOrCashier: 'WhatsApp AI Bot',
            stationFilter: 'All',
            status: 'ACTIVE',
            createdAt: new Date().toISOString(),
            elapsedSecondsOffset: 0,
            items: [
              {
                lineId: `l-${seq}-1`,
                itemId: 'item-karahi',
                name: 'Lahori Chicken Karahi (Full)',
                urduName: 'چکن کڑاہی',
                station: 'Karahi',
                prepMinutes: 18,
                qty: 1,
                unitPricePaisa: 185000,
                discountPaisa: 0,
                modifiers: [{ groupId: 'mg-karahi-cut', optionId: 'kr-makhan', label: 'Desi Makhan Tarka', urduLabel: 'مکھن تڑکہ', badgeColor: 'emerald', pricePaisa: 22000 }],
              },
            ],
          });
        }
      }
    } else if (type === 'CONFIRM_GRN' && payload?.id) {
      const tr = db.enterprise.commissaryTransfers.find((t) => t.id === payload.id);
      if (tr && tr.status !== 'GRN_CONFIRMED') {
        tr.status = 'GRN_CONFIRMED';
        addBalancedJournal(`GRN-${tr.challanNo}`, 'E-02 Central Commissary', `GRN confirmed for ${tr.challanNo} (${tr.toBranch})`, [
          { accountCode: '1302', accountName: 'Branch Kitchen Inventory Received', debitPaisa: tr.transferValuePaisa, creditPaisa: 0 },
          { accountCode: '1301', accountName: 'Central Commissary Stock Clearing', debitPaisa: 0, creditPaisa: tr.transferValuePaisa },
        ]);
        addAudit(
          getCurrentUser()?.name ?? 'System',
          getCurrentUser()?.role ?? 'SYSTEM',
          'COMMISSARY_GRN_CONFIRMED',
          `Confirmed GRN for ${tr.challanNo} (${tr.toBranch}) · Rs ${Math.round(tr.transferValuePaisa / 100)} posted.`
        );
      }
    } else if (type === 'ADD_CATERING' && payload?.clientName) {
      db.enterprise.cateringEvents.unshift({
        id: `cat-${Date.now()}`,
        clientName: String(payload.clientName),
        eventDate: String(payload.eventDate || ''),
        headCount: Math.max(0, Math.round(Number(payload.headCount) || 0)),
        perHeadPaisa: Math.max(0, Math.round(Number(payload.perHeadPaisa) || 0)),
        advancePaidPaisa: Math.max(0, Math.round(Number(payload.advancePaidPaisa) || 0)),
        menuSummary: String(payload.menuSummary || ''),
      });
    } else if (type === 'CREATE_REQUISITION' && payload?.toBranch && payload?.itemsSummary) {
      db.enterprise.commissaryTransfers.unshift({
        id: `tr-${Date.now()}`,
        challanNo: `CK-CH-${403 + db.enterprise.commissaryTransfers.length}`,
        toBranch: String(payload.toBranch),
        itemsSummary: String(payload.itemsSummary),
        transferValuePaisa: Math.max(0, Math.round(Number(payload.transferValuePaisa) || 0)),
        status: 'DISPATCHED',
      });
      addAudit(getCurrentUser()?.name ?? 'System', 'SYSTEM', 'COMMISSARY_REQUISITION_DISPATCHED', `Dispatched central kitchen challan to ${String(payload.toBranch)}.`);
    } else if (type === 'TOGGLE_KDS_THROTTLE') {
      db.enterprise.kdsQueueThrottled = !db.enterprise.kdsQueueThrottled;
      addAudit(getCurrentUser()?.name ?? 'System', 'SYSTEM', 'KDS_QUEUE_THROTTLE', `Dynamic KDS queue throttling ${db.enterprise.kdsQueueThrottled ? 'ENABLED (App quotes +12m)' : 'NORMAL'}.`);
    } else if (type === 'FAILOVER_LAN_PRIMARY') {
      const nodes = db.enterprise.lanMeshNodes;
      const curIdx = nodes.findIndex((n) => n.role === 'PRIMARY');
      if (curIdx >= 0) {
        nodes[curIdx].role = 'OFFLINE';
        const nextIdx = (curIdx + 1) % nodes.length;
        nodes[nextIdx].role = 'PRIMARY';
        addAudit('LAN Mesh', 'SYSTEM', 'LAN_PRIMARY_ELECTED', `${nodes[curIdx].name} offline; ${nodes[nextIdx].name} elected PRIMARY Edge Host (<800ms).`, 'WARNING');
      } else if (nodes.length > 0) {
        nodes[0].role = 'PRIMARY';
      }
    } else if (type === 'RESTORE_LAN_MESH') {
      db.enterprise.lanMeshNodes.forEach((n, idx) => {
        n.role = idx === 0 ? 'PRIMARY' : 'STANDBY';
      });
    } else if (type === 'ISSUE_ROYALTY_INVOICE' && payload?.id) {
      const fr = db.enterprise.franchises.find((f) => f.id === payload.id);
      if (fr && fr.invoiceStatus === 'PENDING') {
        const royaltyAmt = Math.round((fr.grossSalesPaisa * (fr.royaltyPct + fr.marketingPct)) / 100);
        fr.invoiceStatus = 'INVOICED';
        addBalancedJournal(`ROY-${Date.now().toString().slice(-4)}`, 'E-03 Franchise Royalty', `Monthly Royalty & Marketing Invoice for ${fr.branchName}`, [
          { accountCode: '1105', accountName: 'Franchise Royalty Receivable', debitPaisa: royaltyAmt, creditPaisa: 0 },
          { accountCode: '2101', accountName: 'Franchise Royalty & Marketing Revenue', debitPaisa: 0, creditPaisa: royaltyAmt },
        ]);
        addAudit(getCurrentUser()?.name ?? 'System', 'SYSTEM', 'FRANCHISE_ROYALTY_INVOICED', `Issued royalty invoice of Rs ${Math.round(royaltyAmt / 100)} to ${fr.branchName}.`);
      }
    } else if (type === 'SETTLE_CATERING_EVENT' && payload?.id) {
      const ev = db.enterprise.cateringEvents.find((c) => c.id === payload.id);
      if (ev && !ev.settled) {
        const total = ev.headCount * ev.perHeadPaisa;
        const balance = Math.max(0, total - ev.advancePaidPaisa);
        ev.advancePaidPaisa = total;
        ev.settled = true;
        if (balance > 0) {
          addBalancedJournal(`CAT-${Date.now().toString().slice(-4)}`, 'E-05 Event Catering', `Final catering settlement for ${ev.clientName}`, [
            { accountCode: '1020', accountName: 'Bank / Raast Clearing Account', debitPaisa: balance, creditPaisa: 0 },
            { accountCode: '4050', accountName: 'Banquet & Catering Revenue', debitPaisa: 0, creditPaisa: balance },
          ]);
        }
        addAudit(getCurrentUser()?.name ?? 'System', 'SYSTEM', 'CATERING_SETTLED', `Settled final balance Rs ${Math.round(balance / 100)} for ${ev.clientName}.`);
      }
    } else if (type === 'SIMULATE_WA_AI_VOICE' && payload?.urduText) {
      const text = String(payload.urduText);
      const lower = text.toLowerCase();
      const parts: string[] = [];
      let sumPaisa = 0;
      if (lower.includes('karahi')) {
        parts.push('1x Lahori Chicken Karahi');
        sumPaisa += 185000;
      }
      if (lower.includes('zinger') || lower.includes('burger')) {
        const qty = lower.includes('2') || lower.includes('do') ? 2 : 1;
        parts.push(`${qty}x Crispy Zinger Burger`);
        sumPaisa += qty * 55000;
      }
      if (lower.includes('naan')) {
        const qty = lower.includes('4') || lower.includes('char') ? 4 : 2;
        parts.push(`${qty}x Garlic Roghni Naan`);
        sumPaisa += qty * 11000;
      }
      if (lower.includes('margarita') || lower.includes('mint')) {
        parts.push('2x Fresh Mint Margarita');
        sumPaisa += 52000;
      }
      if (parts.length === 0) {
        parts.push('1x Chicken Malai Boti Platter + 2x Garlic Naan');
        sumPaisa = 114000;
      }
      const tax = Math.round(sumPaisa * 0.08);
      db.enterprise.whatsappAiOrders.unshift({
        id: `wai-${Date.now()}`,
        customerPhone: String(payload.phone || ''),
        urduTranscript: `"${text}"`,
        parsedSummary: `${parts.join(' + ')} · Auto-Parsed Urdu Voice`,
        totalPaisa: sumPaisa + tax,
        paymentStatus: 'AWAITING_LINK',
        kdsFired: false,
        createdAt: new Date().toISOString(),
      });
      addAudit('WhatsApp AI Bot', 'SYSTEM', 'E01_VOICE_PARSED', `Parsed Urdu voice note (${parts.length} line groups) & sent Raast link.`);
    } else if (type === 'SETTLE_TIP_POOL' && typeof payload?.amountPaisa === 'number') {
      const poolAmt = Math.max(0, Math.round(payload.amountPaisa));
      const eligible = db.staff.filter((s) => s.baseSalaryPaisa > 0);
      if (eligible.length > 0 && poolAmt > 0) {
        const share = Math.floor(poolAmt / eligible.length);
        let rem = poolAmt - share * eligible.length;
        for (const st of eligible) {
          const extra = rem > 0 ? 1 : 0;
          if (rem > 0) rem--;
          st.tipPoolPaisa += share + extra;
        }
        addAudit(getCurrentUser()?.name ?? 'System', 'SYSTEM', 'TIP_POOL_DISTRIBUTED', `Distributed Rs ${Math.round(poolAmt / 100)} equally across ${eligible.length} staff.`);
      }
    } else if (type === 'CONFIRM_SUPPLIER_PO_RATE' && payload?.id) {
      const po = db.enterprise.supplierPOs.find((p) => p.id === payload.id);
      if (po && po.status === 'SENT_WA') {
        if (typeof payload.unitRatePaisa === 'number' && payload.unitRatePaisa > 0) {
          po.unitRatePaisa = Math.round(payload.unitRatePaisa);
          po.totalPaisa = Math.round(po.unitRatePaisa * po.qty);
        }
        po.status = 'RATE_CONFIRMED';
        addAudit(po.supplierName, 'SUPPLIER', 'E07_PO_RATE_CONFIRMED', `Supplier confirmed mobile rate for ${po.poNumber} (${po.qty}${po.unit} ${po.ingredientName}).`);
      }
    } else if (type === 'RECEIVE_SUPPLIER_PO' && payload?.id) {
      const po = db.enterprise.supplierPOs.find((p) => p.id === payload.id);
      if (po && po.status !== 'RECEIVED_GRN') {
        po.status = 'RECEIVED_GRN';
        const ing = db.ingredients.find((i) => i.id === po.ingredientId);
        if (ing) {
          const prevVal = ing.stockQty * ing.avgCostPaisa;
          const newVal = po.qty * po.unitRatePaisa;
          const nextQty = Number((ing.stockQty + po.qty).toFixed(2));
          const oldAvg = ing.avgCostPaisa;
          const nowIso = new Date().toISOString();
          ing.stockQty = nextQty;
          ing.previousAvgCostPaisa = oldAvg;
          ing.lastMandiRatePaisa = po.unitRatePaisa;
          if (nextQty > 0) {
            ing.avgCostPaisa = Math.round((prevVal + newVal) / nextQty);
          }
          ing.lastUpdatedAt = nowIso;
          ing.priceHistory = [
            ...(ing.priceHistory || []),
            {
              ratePaisa: po.unitRatePaisa,
              avgCostPaisa: ing.avgCostPaisa,
              source: 'SUPPLIER_PO' as const,
              recordedAt: nowIso,
              note: `${po.poNumber} (${po.supplierName})`,
            },
          ].slice(-20);
        }
        db.stockLogs.unshift({
          id: `sl-${Date.now()}`,
          type: 'MANDI_PURCHASE',
          ingredientName: po.ingredientName,
          qtyDelta: po.qty,
          unit: po.unit,
          costPaisa: po.totalPaisa,
          reason: `E-07 B2B GRN (${po.poNumber} · ${po.supplierName})`,
          authorizedBy: getCurrentUser()?.name ?? 'System',
          createdAt: new Date().toISOString(),
        });
        addBalancedJournal(po.poNumber, 'E-07 Supplier Auto-PO', `B2B Stock Receipt ${po.poNumber} from ${po.supplierName}`, [
          { accountCode: '1301', accountName: 'Raw Kitchen Inventory', debitPaisa: po.totalPaisa, creditPaisa: 0 },
          { accountCode: '2001', accountName: 'Accounts Payable — B2B Suppliers', debitPaisa: 0, creditPaisa: po.totalPaisa },
        ]);
        addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'E07_PO_GRN_RECEIVED', `Received ${po.poNumber} (+${po.qty}${po.unit} ${po.ingredientName}) & posted balanced AP journal.`);
      }
    } else if (type === 'ADD_CATERING' && payload) {
      const clientName = String(payload.clientName || '').trim();
      const eventDate = String(payload.eventDate || '');
      const headCount = Math.max(0, Math.round(Number(payload.headCount) || 0));
      const perHeadPaisa = Math.max(0, Math.round(Number(payload.perHeadPaisa) || 0));
      const advancePaidPaisa = Math.max(0, Math.round(Number(payload.advancePaidPaisa) || 0));
      const menuSummary = String(payload.menuSummary || '').trim();
      if (clientName) {
        const evId = `cat-${Date.now()}`;
        db.enterprise.cateringEvents.unshift({
          id: evId,
          clientName,
          eventDate,
          headCount,
          perHeadPaisa,
          advancePaidPaisa,
          menuSummary,
          settled: false,
        });
        if (advancePaidPaisa > 0) {
          addBalancedJournal(`CAT-ADV-${Date.now().toString().slice(-4)}`, 'E-05 Event Catering', `Catering advance token from ${clientName} (${headCount} guests)`, [
            { accountCode: '1002', accountName: 'Bank / Digital Advance Receipts', debitPaisa: advancePaidPaisa, creditPaisa: 0 },
            { accountCode: '2301', accountName: 'Unearned Catering Deposits', debitPaisa: 0, creditPaisa: advancePaidPaisa },
          ]);
        }
        addAudit(getCurrentUser()?.name ?? 'System', getCurrentUser()?.role ?? 'SYSTEM', 'E05_CATERING_BOOKED', `Booked ${clientName} (${headCount} guests on ${eventDate}) · Advance Rs ${Math.round(advancePaidPaisa / 100)}.`);
      }
    }
    saveDb();
    res.json(getPublicContext());
  });

  // 17. Live Gemini AI Routes (E-01 WhatsApp Urdu/Roman-Urdu Bot + E-06 Prep Forecast)
  app.post('/api/v1/enterprise/ai-whatsapp-parse', requireModule('E-01'), async (req, res) => {
    const { transcript, audioBase64, audioMimeType, phone } = req.body as {
      transcript?: string;
      audioBase64?: string;
      audioMimeType?: string;
      phone?: string;
    };
    const hasAudio = Boolean(audioBase64 && audioBase64.length > 0);
    if (!phone?.trim()) {
      res.status(400).json({ error: 'MISSING_PHONE', message: 'Customer phone is required.' });
      return;
    }
    if (!transcript?.trim() && !hasAudio) {
      res.status(400).json({ error: 'EMPTY_INPUT', message: 'Record a voice note or enter an Urdu/English customer message.' });
      return;
    }
    const ALLOWED_AUDIO_MIMES = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/x-m4a'];
    if (hasAudio) {
      const cleanMime = (audioMimeType || '').split(';')[0].trim().toLowerCase();
      if (!ALLOWED_AUDIO_MIMES.includes(cleanMime) || (audioBase64?.length || 0) > 4_000_000) {
        res.status(400).json({ error: 'INVALID_AUDIO', message: 'Voice note must be WebM/OGG/MP4/WAV under 3MB.' });
        return;
      }
    }
    try {
      const parsed = await parseWhatsAppOrderWithGemini(
        (transcript || '').trim(),
        db.catalog,
        db.branchName,
        db.currency,
        hasAudio && audioBase64
          ? { base64: audioBase64, mimeType: (audioMimeType || 'audio/webm').split(';')[0].trim() }
          : undefined,
        await resolveGeminiCreds(getRequestScopeOrNull()?.tenantId || DEFAULT_TENANT_ID)
      );
      let subtotalPaisa = 0;
      const summaryParts: string[] = [];
      for (const line of parsed.items) {
        const cat = db.catalog.find((c) => c.id === line.itemId) || db.catalog[0];
        const qty = Math.max(1, Math.round(line.qty || 1));
        subtotalPaisa += cat.pricePaisa * qty;
        summaryParts.push(`${qty}x ${cat.name}${line.modifierNote ? ` (${line.modifierNote})` : ''}`);
      }
      const taxPaisa = Math.round(subtotalPaisa * 0.08);
      const totalPaisa = subtotalPaisa + taxPaisa;
      const custPhone = phone.trim();
      const displayTranscript = (parsed.transcriptExtracted || transcript || '[Voice Note]').trim();

      db.enterprise.whatsappAiOrders.unshift({
        id: `wai-${Date.now()}`,
        customerPhone: custPhone,
        urduTranscript: `${hasAudio ? '[Voice Audio] ' : ''}"${displayTranscript}"`,
        parsedSummary: `${summaryParts.join(' + ')} · Gemini AI (${parsed.confidenceLabel}${parsed.deliveryArea ? ` · ${parsed.deliveryArea}` : ''})`,
        totalPaisa,
        paymentStatus: 'AWAITING_LINK',
        kdsFired: false,
        createdAt: new Date().toISOString(),
      });

      pushSendqonMessage({
        recipientPhone: custPhone,
        recipientName: 'WhatsApp AI Customer',
        category: 'AI_BOT',
        messageBody: `${parsed.replyUrduEnglish} | Total: ${db.currency} ${Math.round(totalPaisa / 100)} (Raast Pay Link Sent)`,
        status: 'QUEUED',
      });

      addAudit(
        'Gemini AI Bot',
        'SYSTEM',
        'E01_GEMINI_ORDER_PARSED',
        `Gemini parsed ${hasAudio ? 'multimodal voice' : 'text'} order (${summaryParts.join(', ')}) for ${custPhone} [${parsed.confidenceLabel}].`
      );
      saveDb();
      res.json({ parsed, context: getPublicContext() });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Gemini AI parsing failed.';
      res.status(502).json({ error: 'GEMINI_AI_ERROR', message: msg });
    }
  });

  app.post('/api/v1/enterprise/ai-forecast', requireModule('E-06'), async (_req, res) => {
    try {
      const result = await generatePrepForecastWithGemini(
        db.orders,
        db.catalog,
        db.ingredients,
        db.branchName,
        await resolveGeminiCreds(getRequestScopeOrNull()?.tenantId || DEFAULT_TENANT_ID)
      );

      db.enterprise.prepForecasts = result.prepItems.map((f, idx) => ({
        itemId: `pf-ai-${Date.now()}-${idx}`,
        itemName: `${f.dishName} (${f.unit})`,
        predictedTonightUnits: Math.max(1, Math.round(f.recommendedQty * 1.15)),
        recommendedPrepQty: Math.max(1, Math.round(f.recommendedQty)),
        confidencePct: f.riskLevel === 'HIGH' ? 94 : f.riskLevel === 'MEDIUM' ? 88 : 82,
        reason: f.rationale,
      }));

      addAudit(
        getCurrentUser()?.name ?? 'System',
        getCurrentUser()?.role ?? 'SYSTEM',
        'E06_GEMINI_FORECAST_GENERATED',
        `Gemini AI generated ${result.prepItems.length} live kitchen prep recommendations for ${db.branchName}.`
      );
      saveDb();
      res.json({
        executiveSummary: result.summary,
        peakWindowWarning: `${result.peakWindow}${result.throttleReason ? ` — ${result.throttleReason}` : ''}`,
        context: getPublicContext(),
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Gemini AI forecasting failed.';
      res.status(502).json({ error: 'GEMINI_AI_ERROR', message: msg });
    }
  });

  // 17B. Menu Engineering BCG Profitability Advisor (Live Gemini AI + 1-Click Price Apply)
  app.post('/api/v1/analytics/menu-engineering/advise', async (_req, res) => {
    try {
      const report = computeMenuEngineeringReport(db.catalog, db.ingredients, db.orders, db.branchName);
      const advice = await generateMenuEngineeringAdviceWithGemini(
        report,
        db.ingredients,
        db.branchName,
        db.currency,
        await resolveGeminiCreds(getRequestScopeOrNull()?.tenantId || DEFAULT_TENANT_ID)
      );
      addAudit(
        getCurrentUser()?.name ?? 'System',
        getCurrentUser()?.role ?? 'SYSTEM',
        'MENU_ENGINEERING_AI_ADVISED',
        `Gemini AI generated ${advice.pricingActions.length} pricing & ${advice.comboOpportunities.length} combo recommendations for ${db.branchName}.`
      );
      saveDb('MENU_ENGINEERING_AI_ADVISED');
      res.json({ report, advice, context: getPublicContext() });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Menu Engineering Gemini AI analysis failed.';
      res.status(502).json({ error: 'GEMINI_AI_ERROR', message: msg });
    }
  });

  app.post('/api/v1/analytics/menu-engineering/apply-price', (req, res) => {
    const { itemId, newPricePaisa, reason } = req.body as {
      itemId?: string;
      newPricePaisa?: number;
      reason?: string;
    };
    const item = db.catalog.find((c) => c.id === itemId);
    if (!item || !newPricePaisa || newPricePaisa <= 0) {
      res.status(400).json({ error: 'INVALID_PRICE_UPDATE', message: 'Valid menu item and positive price required.' });
      return;
    }
    const prevPaisa = item.branchPrices?.[db.branchName] ?? item.pricePaisa;
    const rounded = Math.round(newPricePaisa);
    item.pricePaisa = rounded;
    item.branchPrices = { ...(item.branchPrices || {}), [db.branchName]: rounded };
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'MENU_ENGINEERING_PRICE_APPLIED',
      `Updated ${item.name} from ${Math.round(prevPaisa / 100)} to ${Math.round(rounded / 100)} ${db.currency} (${reason || 'Menu Engineering Advisor'}).`
    );
    saveDb('MENU_PRICE_UPDATED');
    res.json({ item, context: getPublicContext() });
  });

  // 17C. Hardware Peripheral Hub — Real LAN TCP 9100 Thermal Print & Cash Drawer Kick
  const BLOCKED_LAN_HOSTS = new Set([
    '169.254.169.254',
    'metadata.google.internal',
    '100.100.100.200',
    '127.0.0.1',
    '::1',
    'localhost',
    '0.0.0.0',
  ]);

  const IS_CLOUD_HOSTED_SERVER = Boolean(
    process.env.K_SERVICE ||
      process.env.K_REVISION ||
      process.env.CLOUD_RUN_JOB ||
      (process.env.APP_URL && /^https:\/\/.+\.(run\.app|web\.app|firebaseapp\.com)/i.test(process.env.APP_URL))
  );

  function isPrivateLanPrinterHost(host: string): boolean {
    const h = host.trim().toLowerCase();
    if (h.endsWith('.local') || h.endsWith('.lan')) return true;
    if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
    const match172 = h.match(/^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
    if (match172) {
      const oct = Number(match172[1]);
      if (oct >= 16 && oct <= 31) return true;
    }
    return false;
  }

  function sendRawTcpEscPos(host: string, port: number, payload: Buffer): Promise<number> {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ host, port });
      let settled = false;
      // Connect ke baad write shuru ho jaye to fail par aadha print
      // mumkin hai: outcomeUnknown tag karo taake caller fallback par
      // poora job dobara na bheje (duplicate guard).
      let writeStarted = false;
      const tagUnknown = (err: Error): Error =>
        writeStarted ? Object.assign(err, { outcomeUnknown: true }) : err;
      socket.setTimeout(1800);
      socket.once('connect', () => {
        writeStarted = true;
        socket.write(payload, (writeErr) => {
          if (writeErr) {
            if (!settled) {
              settled = true;
              socket.destroy();
              reject(tagUnknown(writeErr));
            }
            return;
          }
          socket.end(() => {
            if (!settled) {
              settled = true;
              resolve(payload.length);
            }
          });
        });
      });
      socket.once('timeout', () => {
        if (!settled) {
          settled = true;
          socket.destroy();
          reject(tagUnknown(new Error(`TCP connection to ${host}:${port} timed out after 1800ms.`)));
        }
      });
      socket.once('error', (err) => {
        if (!settled) {
          settled = true;
          socket.destroy();
          reject(tagUnknown(err));
        }
      });
    });
  }

  // Cashier printer pairing from the POS side menu (owner 2026-12-19):
  // a till-role user may save ONLY the Bluetooth device name for an
  // existing printer slot, so re-pairing never needs Admin. Every
  // other business-profile field stays admin-only.
  app.post('/api/v1/hardware/printer-pair-save', (req, res) => {
    const { printerId, bluetoothPrinterName } = (req.body || {}) as {
      printerId?: string;
      bluetoothPrinterName?: string;
    };
    const cleanName = String(bluetoothPrinterName || '').trim().slice(0, 80);
    if (!printerId || !cleanName || /[\u0000-\u001f\u007f]/.test(cleanName)) {
      res.status(400).json({ ok: false, error: 'PRINTER_NAME_REQUIRED', message: 'Printer name is required.' });
      return;
    }
    const tid = getActiveTenantId();
    const current = getTenantProfile(tid);
    const printers = Array.isArray(current.printers) ? current.printers : [];
    const target = printers.find((p) => p.id === printerId);
    if (!target) {
      res.status(404).json({ ok: false, error: 'PRINTER_NOT_FOUND', message: 'Printer slot not found.' });
      return;
    }
    if (target.transport !== 'BLUETOOTH') {
      res.status(400).json({ ok: false, error: 'PRINTER_NOT_BLUETOOTH', message: 'Only a Bluetooth printer slot can save a paired device name.' });
      return;
    }
    const nextPrinters = printers.map((p) => (p.id === printerId ? { ...p, bluetoothPrinterName: cleanName } : p));
    const kitchens = (Array.isArray(current.kitchens) ? current.kitchens : []).map((k) =>
      k.printerId === printerId ? { ...k, bluetoothPrinterName: cleanName } : k
    );
    db.enterpriseProfile = { ...current, printers: nextPrinters, kitchens };
    saveDb();
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'PRINTER_PAIRED_FROM_POS',
      `Paired Bluetooth printer ${cleanName} for ${target.name} from the POS side menu.`
    );
    res.json({ ok: true, printerId, bluetoothPrinterName: cleanName, printers: nextPrinters });
  });

  app.post('/api/v1/hardware/network-print', async (req, res) => {
    const { host, port = 9100, bytesBase64, label } = (req.body || {}) as {
      host?: string;
      port?: number;
      bytesBase64?: string;
      label?: string;
    };
    const cleanHost = (host || '').trim();
    const cleanPort = Math.round(Number(port) || 9100);
    if (!cleanHost || cleanHost.length > 120 || BLOCKED_LAN_HOSTS.has(cleanHost.toLowerCase())) {
      res.status(400).json({ error: 'INVALID_PRINTER_HOST', message: 'Enter a valid LAN thermal printer IP or hostname.' });
      return;
    }
    if (cleanPort < 1 || cleanPort > 65535) {
      res.status(400).json({ error: 'INVALID_PRINTER_PORT', message: 'Printer TCP port must be between 1 and 65535 (default 9100).' });
      return;
    }
    if (!bytesBase64 || typeof bytesBase64 !== 'string') {
      res.status(400).json({ error: 'EMPTY_PRINT_PAYLOAD', message: 'ESC/POS binary payload is required.' });
      return;
    }
    const payload = Buffer.from(bytesBase64, 'base64');
    if (payload.length === 0 || payload.length > 262144) {
      res.status(400).json({ error: 'INVALID_PRINT_SIZE', message: 'Print buffer must be between 1 byte and 256 KB.' });
      return;
    }

    // Cloud-hosted servers cannot route directly into a branch's private RFC-1918 LAN subnet.
    // Return a clean 200 fallback response immediately so the POS opens the local OS Print Spooler without hanging or 502 errors.
    if (IS_CLOUD_HOSTED_SERVER && isPrivateLanPrinterHost(cleanHost)) {
      res.json({
        ok: false,
        reachable: false,
        fallbackToOsPrint: true,
        host: cleanHost,
        port: cleanPort,
        error: 'LAN_PRINTER_UNREACHABLE_FROM_CLOUD',
        message: `LAN ${cleanHost}:${cleanPort} is on a private local network — switched to OS Print Spooler.`,
      });
      return;
    }

    try {
      const bytesSent = await sendRawTcpEscPos(cleanHost, cleanPort, payload);
      addAudit(
        getCurrentUser()?.name ?? 'System',
        getCurrentUser()?.role ?? 'SYSTEM',
        'HARDWARE_LAN_PRINT',
        `Dispatched ${bytesSent} ESC/POS bytes to LAN printer ${cleanHost}:${cleanPort}${label ? ` (${label})` : ''}.`
      );
      saveDb('HARDWARE_LAN_PRINT');
      res.json({ ok: true, reachable: true, host: cleanHost, port: cleanPort, bytesSent });
    } catch (err) {
      const message = err instanceof Error ? err.message : `Could not reach thermal printer at ${cleanHost}:${cleanPort}`;
      // Return HTTP 200 with ok: false so the POS gracefully falls back to OS Print Spooler without logging a 502 server failure.
      res.json({
        ok: false,
        reachable: false,
        fallbackToOsPrint: true,
        outcomeUnknown: Boolean((err as { outcomeUnknown?: boolean })?.outcomeUnknown),
        host: cleanHost,
        port: cleanPort,
        error: 'LAN_PRINTER_UNREACHABLE',
        message: `Printer unreachable at ${cleanHost}:${cleanPort} (${message}) — switched to OS Print Spooler.`,
      });
    }
  });

  app.post('/api/v1/hardware/drawer-kick', async (req, res) => {
    const { reason, mode = 'OS_PRINT', orderNumber, host, port = 9100 } = req.body as {
      reason?: string;
      mode?: 'OS_PRINT' | 'NETWORK_IP' | 'USB' | 'SERIAL' | 'SIMULATOR';
      orderNumber?: string;
      host?: string;
      port?: number;
    };
    let lanPulsed = false;
    const cleanHost = (host || '').trim();
    const cleanPort = Math.round(Number(port) || 9100);
    const canAttemptLanTcp =
      mode === 'NETWORK_IP' &&
      cleanHost &&
      !BLOCKED_LAN_HOSTS.has(cleanHost.toLowerCase()) &&
      cleanPort >= 1 &&
      cleanPort <= 65535 &&
      !(IS_CLOUD_HOSTED_SERVER && isPrivateLanPrinterHost(cleanHost));
    if (canAttemptLanTcp) {
      try {
        await sendRawTcpEscPos(cleanHost, cleanPort, Buffer.from([0x1b, 0x70, 0x00, 0x19, 0xfa]));
        lanPulsed = true;
      } catch {
        // Still record hardware audit even if offline
      }
    }
    const detail = orderNumber
      ? `ESC/POS drawer pulse (\\x1B\\x70\\x00\\x19\\xFA) triggered via ${mode}${lanPulsed ? ` (${cleanHost}:${cleanPort})` : ''} for ${orderNumber}${reason ? ` · ${reason}` : ''}.`
      : `Manual cash drawer kick pulse via ${mode}${lanPulsed ? ` (${cleanHost}:${cleanPort})` : ''}${reason ? ` · ${reason}` : ''}.`;
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      orderNumber ? 'HARDWARE_DRAWER_KICK_SALE' : 'HARDWARE_DRAWER_KICK_MANUAL',
      detail,
      orderNumber ? 'INFO' : 'WARNING',
      `CAM-01-${new Date().toTimeString().slice(0, 8)}`
    );
    saveDb('HARDWARE_DRAWER_KICK');
    res.json({ ok: true, mode, lanPulsed, context: getPublicContext() });
  });

  // 17C-2. Resilient ESC/POS Print Spooler, Scale/Weight-Barcode Parser & Hardware Diagnostics
  const getTenantPrintQueue = (_tid: string): PrintSpoolJob[] => {
    if (!Array.isArray(db.printSpoolQueue)) {
      db.printSpoolQueue = [];
    }
    return db.printSpoolQueue;
  };

  app.get('/api/v1/hardware/print-queue', (_req, res) => {
    const queue = getTenantPrintQueue(getActiveTenantId());
    res.json({
      total: queue.length,
      failedCount: queue.filter((j) => j.status === 'FAILED' || j.status === 'DEAD_LETTER').length,
      jobs: queue.slice(0, 50),
    });
  });

  app.post('/api/v1/hardware/print-queue', async (req, res) => {
    const { host, port = 9100, bytesBase64, label = 'Thermal Receipt', maxAttempts = 3 } = (req.body || {}) as {
      host?: string;
      port?: number;
      bytesBase64?: string;
      label?: string;
      maxAttempts?: number;
    };
    const cleanHost = (host || '').trim();
    const cleanPort = Math.round(Number(port) || 9100);
    if (!cleanHost || cleanHost.length > 120 || BLOCKED_LAN_HOSTS.has(cleanHost.toLowerCase())) {
      res.status(400).json({ error: 'INVALID_PRINTER_HOST', message: 'Valid LAN printer IP or hostname required.' });
      return;
    }
    if (!bytesBase64 || typeof bytesBase64 !== 'string') {
      res.status(400).json({ error: 'EMPTY_PRINT_PAYLOAD', message: 'ESC/POS base64 payload required.' });
      return;
    }
    const payload = Buffer.from(bytesBase64, 'base64');
    if (payload.length === 0 || payload.length > 262144) {
      res.status(400).json({ error: 'INVALID_PRINT_SIZE', message: 'Print buffer must be between 1 byte and 256 KB.' });
      return;
    }

    const job = createPrintSpoolJob({
      label,
      host: cleanHost,
      port: cleanPort,
      bytesBase64,
      createdBy: getCurrentUser()?.name ?? 'System',
      maxAttempts,
    });
    const queue = getTenantPrintQueue(getActiveTenantId());
    queue.unshift(job);
    if (queue.length > 100) queue.length = 100;

    if (IS_CLOUD_HOSTED_SERVER && isPrivateLanPrinterHost(cleanHost)) {
      advancePrintSpoolJob(job, {
        ok: false,
        fallbackToOsPrint: true,
        error: 'LAN_PRINTER_UNREACHABLE_FROM_CLOUD',
      });
      res.json({ ok: false, fallbackToOsPrint: true, job });
      return;
    }

    try {
      await sendRawTcpEscPos(cleanHost, cleanPort, payload);
      advancePrintSpoolJob(job, { ok: true });
      res.json({ ok: true, job });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'LAN printer connection failed';
      advancePrintSpoolJob(job, { ok: false, error: message });
      res.json({ ok: false, fallbackToOsPrint: true, job });
    }
  });

  app.post('/api/v1/hardware/print-queue/:id/retry', async (req, res) => {
    const queue = getTenantPrintQueue(getActiveTenantId());
    const job = queue.find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'PRINT_JOB_NOT_FOUND', message: 'Spool job not found.' });
      return;
    }
    if (job.status === 'PRINTED') {
      res.json({ ok: true, alreadyPrinted: true, job });
      return;
    }
    if (job.attempts >= job.maxAttempts) {
      job.status = 'DEAD_LETTER';
      res.status(409).json({ error: 'PRINT_JOB_MAX_ATTEMPTS', message: 'Print job exceeded maximum retry attempts.', job });
      return;
    }
    const payload = Buffer.from(job.bytesBase64, 'base64');
    if (IS_CLOUD_HOSTED_SERVER && isPrivateLanPrinterHost(job.host)) {
      advancePrintSpoolJob(job, { ok: false, fallbackToOsPrint: true, error: 'LAN_PRINTER_UNREACHABLE_FROM_CLOUD' });
      res.json({ ok: false, fallbackToOsPrint: true, job });
      return;
    }
    try {
      await sendRawTcpEscPos(job.host, job.port, payload);
      advancePrintSpoolJob(job, { ok: true });
      res.json({ ok: true, job });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Retry dispatch failed';
      advancePrintSpoolJob(job, { ok: false, error: message });
      res.json({ ok: false, job });
    }
  });

  // Cashier Print Station queue: cashier terminal claims + ACKs KOT jobs.
  const getKotPrintJobs = (): KotPrintJob[] => {
    if (!Array.isArray(db.kotPrintJobs)) db.kotPrintJobs = [];
    // Backfill: a FIRED order with no KOT job at all (e.g. #1021 fired
    // during a deploy restart) must not lose its KOT — enqueue it now.
    if (db.enterpriseProfile?.printStationEnabled) {
      for (const o of db.orders || []) {
        const ord = o as { id: string; orderNumber: string; status: string; channel: string; tableName?: string; waiterName?: string; orderNote?: string; createdAt?: string; items: OrderItem[] };
        if (ord.status !== 'FIRED') continue;
        if (ord.createdAt && Date.parse(ord.createdAt) < Date.now() - 2 * 60 * 60_000) continue;
        if (db.kotPrintJobs.some((j) => j.orderId === ord.id)) continue;
        enqueueKotPrintJobs(
          { orderId: ord.id, orderNumber: ord.orderNumber, channel: ord.channel, tableName: ord.tableName, waiterOrCashier: ord.waiterName || 'System', orderNote: ord.orderNote },
          (ord.items || []).filter((it) => (it.courseNo || 1) <= 1)
        );
      }
    }
    // Stale claims (station closed mid-print) return to the queue.
    const staleBefore = Date.now() - 90_000;
    for (const j of db.kotPrintJobs) {
      // A long-settled order's stuck job (e.g. confirmed paid #1017) must
      // not loop QUEUED/FAILED forever showing a print-station error.
      // Fresh jobs for just-paid orders still print; only >30min old
      // jobs on PAID/VOIDED/REFUNDED orders are cancelled. Order itself
      // is never touched.
      if (j.kind !== 'RECEIPT' && (j.status === 'QUEUED' || j.status === 'FAILED') && Date.parse(j.createdAt) < Date.now() - 30 * 60_000) {
        const ord = (db.orders || []).find((o: { id?: string }) => o.id === j.orderId) as { status?: string } | undefined;
        if (ord && ['PAID', 'VOIDED', 'REFUNDED'].includes(String(ord.status))) {
          j.status = 'CANCELLED';
          j.lastError = undefined;
          j.claimedBy = undefined;
          j.claimedAt = undefined;
          j.updatedAt = new Date().toISOString();
          continue;
        }
      }
      if (j.status === 'CLAIMED' && j.claimedAt && Date.parse(j.claimedAt) < staleBefore) {
        j.status = 'QUEUED';
        j.claimedBy = undefined;
        j.claimedAt = undefined;
        j.updatedAt = new Date().toISOString();
      }
      // A FAILED job is never dead: the printer may reconnect later, so it
      // requeues after 60s with a fresh attempt budget (order #1019 KOT
      // died FAILED while its Bluetooth printer was disconnected).
      if (j.status === 'FAILED' && !j.outcomeUnknown && j.updatedAt && Date.parse(j.updatedAt) < Date.now() - 60_000) {
        j.status = 'QUEUED';
        j.attempts = 0;
        j.updatedAt = new Date().toISOString();
      }
    }
    return db.kotPrintJobs;
  };

  app.post('/api/v1/orders/:id/reprint-kot', (req, res) => {
    const ord = (db.orders || []).find((o: { id?: string }) => o.id === req.params.id) as any;
    if (!ord) { res.status(404).json({ error: 'ORDER_NOT_FOUND' }); return; }
    // Single Bluetooth printer mobile par connected hai aur desktop app
    // print ke liye tayyar nahi (band hai ya koi slot connected nahi):
    // KOT queue mein mat daalo — mobile wahi printer par nikaale, phir
    // /kot-printed confirm kare. Warna KOT QUEUED atka rehta tha aur
    // "KOT queued" ka jhoota toast aata tha (live 2026-12-19, 28 jobs).
    const mobilePrinterConnected = (req.body as { mobilePrinterConnected?: boolean })?.mobilePrinterConnected === true;
    if (mobilePrinterConnected && !desktopPrintReady(getActiveTenantId())) {
      res.json({ ok: true, printOnMobile: true, queued: 0, jobs: [], reason: 'DESKTOP_PRINT_NOT_READY' });
      return;
    }
    const jobs = enqueueKotPrintJobs({ orderId: ord.id, orderNumber: ord.orderNumber, channel: ord.channel, tableName: ord.tableName, waiterOrCashier: getCurrentUser()?.name ?? ord.waiterName ?? 'System', orderNote: ord.orderNote }, ord.items || [], true);
    saveDb('KOT_REPRINT_QUEUED');
    res.json({ ok: true, printOnMobile: false, queued: jobs.length, jobs: jobs.map((j) => j.id) });
  });

  // Mobile printer ne KOT nikaal diya: wahi order ke QUEUED KOT jobs
  // PRINTED/ACKED kar do taake desktop app baad mein duplicate na
  // nikaale. CLAIMED job ko haath nahi lagta.
  app.post('/api/v1/orders/:id/kot-printed', (req, res) => {
    const ord = (db.orders || []).find((o: { id?: string }) => o.id === req.params.id) as any;
    if (!ord) { res.status(404).json({ error: 'ORDER_NOT_FOUND' }); return; }
    if (!Array.isArray(db.kotPrintJobs)) db.kotPrintJobs = [];
    const now = new Date().toISOString();
    let marked = 0;
    for (const job of db.kotPrintJobs) {
      if (job.orderId !== ord.id || job.status !== 'QUEUED') continue;
      job.status = 'PRINTED';
      job.printedAt = now;
      job.printedOnPrinter = `Mobile printer (${getCurrentUser()?.name ?? 'Staff'})`;
      job.updatedAt = now;
      marked += 1;
    }
    const settled = settleMobilePrintedKotJobs(getActiveTenantId(), ord.id);
    if (marked > 0 || settled > 0) saveDb('KOT_PRINTED_MOBILE');
    res.json({ ok: true, marked, settled });
  });

  // Mobile APK print: template server wala hi hoga (Assad 2026-12-19).
  // APK apna layout nahi banati — server wahi builders chalata hai jo web
  // chalata hai, tenant ki saved branding + Print Designer template ke
  // sath, aur tayyar ESC/POS bytes + wahi preview bhej deta hai. APK sirf
  // wohi bytes Bluetooth/USB printer ko bhejti hai.
  app.post('/api/v1/orders/:id/print-payload', (req, res) => {
    const ord = (db.orders || []).find((o: { id?: string }) => o.id === req.params.id) as any;
    if (!ord) { res.status(404).json({ error: 'ORDER_NOT_FOUND' }); return; }
    const rawType = String((req.body as { documentType?: string })?.documentType || 'RECEIPT').toUpperCase();
    const documentType: MobilePrintDocumentType =
      rawType === 'KOT' ? 'KOT' : rawType === 'PRE_BILL' || rawType === 'PREBILL' ? 'PRE_BILL' : 'RECEIPT';
    const table = (db.tables || []).find(
      (t: { id?: string; name?: string }) => t.id === ord.tableId || (ord.tableName && t.name === ord.tableName)
    ) as { section?: string; zone?: string } | undefined;
    try {
      const payload = buildMobilePrintPayload({
        order: ord,
        branchName: db.branchName,
        businessProfile: resolveBusinessProfile(db),
        enterpriseProfile: db.enterpriseProfile,
        documentType,
        waiterOrCashier: getCurrentUser()?.name ?? ord.waiterName ?? 'Staff',
        tableLocation: table?.section || table?.zone,
      });
      res.json({ ok: true, orderId: ord.id, orderNumber: ord.orderNumber, ...payload });
    } catch (err) {
      res.status(500).json({
        error: 'PRINT_PAYLOAD_FAILED',
        message: err instanceof Error ? err.message : 'Server print template render failed.',
      });
    }
  });

  app.get('/api/v1/hardware/print-station/jobs', (_req, res) => {
    const jobs = getKotPrintJobs();
    res.json({
      enabled: Boolean(db.enterpriseProfile?.printStationEnabled),
      queued: jobs.filter((j) => j.status === 'QUEUED').length,
      failed: jobs.filter((j) => j.status === 'FAILED').length,
      jobs: jobs.slice(-50).reverse(),
    });
  });

  app.post('/api/v1/hardware/print-station/claim', (req, res) => {
    const stationId = String((req.body || {}).stationId || 'cashier').slice(0, 80);
    // P02 print ka ek malik: desktop app chal raha ho to browser station
    // claim band hai — wahi job desktop app print karega, duplicate band.
    // Agent band ho to legacy browser rasta KOT bachata hai.
    if (desktopAgentRunning(getActiveTenantId())) {
      res.json({
        job: null,
        printOwner: 'DESKTOP_APP',
        waitingReason: 'Printer desktop app se chal raha hai — browser print band hai.',
      });
      return;
    }
    const jobs = getKotPrintJobs();
    // A terminal only claims a Bluetooth KOT when that printer is connected
    // on it; otherwise the job waits QUEUED instead of burning attempts.
    const readyRaw = (req.body || {}).readyPrinterNames;
    const readyNames = Array.isArray(readyRaw)
      ? readyRaw.map((n: unknown) => String(n).slice(0, 80))
      : null;
    // Older bundles do not know RECEIPT jobs and would print them as a
    // kitchen ticket — only hand a receipt to a terminal that declares
    // support (hard-refreshed bundle).
    const supportsReceipt = (req.body || {}).supportsReceipt === true;
    // Receipt jobs print on the terminal's USB printer: do not claim one
    // while USB is disconnected (job waits instead of failing/retrying).
    // Absent field (older bundle) keeps the previous behaviour.
    const usbReady = (req.body || {}).usbReady;
    const profile = db.enterpriseProfile;
    // Printer fallback (default ON): primary band ho to terminal par
    // koi bhi connected printer (USB/Bluetooth/LAN) job le sakta hai —
    // bill Bluetooth par, KOT USB par. OFF ho to purana sakht claim.
    const printerFallbackOn = profile?.printRouting?.printerFallbackEnabled !== false;
    // Sirf naya bundle fallbackReady bhejta hai: purana bundle KOT
    // claim karke Bluetooth par fail/loop na kare, job queue mein
    // mehfooz rahe jab tak cashier tab refresh na ho.
    const fallbackReady = printerFallbackOn && (req.body || {}).fallbackReady === true;
    const jobPrinterName = (j: KotPrintJob): string | undefined => {
      const kitchen = (profile?.kitchens || []).find((k) => k.id === j.kitchenId);
      if (kitchen?.kotTransport && kitchen.kotTransport !== 'BLUETOOTH') return undefined;
      const printer = (profile?.printers || []).find((p) => p.id === j.printerId);
      if (printer?.transport && printer.transport !== 'BLUETOOTH') return undefined;
      return kitchen?.bluetoothPrinterName || printer?.bluetoothPrinterName || undefined;
    };
    let waiting: KotPrintJob | undefined;
    let waitingUsb: KotPrintJob | undefined;
    const job = jobs.find((j) => {
      if (j.status !== 'QUEUED') return false;
      if (j.kind === 'RECEIPT' && !supportsReceipt) return false;
      if (j.kind === 'RECEIPT' && usbReady === false && !fallbackReady) {
        waitingUsb = waitingUsb || j;
        return false;
      }
      if (!readyNames) return true;
      const name = jobPrinterName(j);
      if (!name || readyNames.includes(name)) return true;
      if (fallbackReady) return true;
      waiting = waiting || j;
      return false;
    });
    if (!job) {
      res.json(
        waitingUsb
          ? { job: null, waitingUsb: true, waitingOrderNumber: waitingUsb.orderNumber }
          : waiting
            ? { job: null, waitingPrinter: jobPrinterName(waiting), waitingOrderNumber: waiting.orderNumber }
            : { job: null }
      );
      return;
    }
    job.status = 'CLAIMED';
    job.claimedBy = stationId;
    job.claimedAt = new Date().toISOString();
    job.attempts += 1;
    job.updatedAt = job.claimedAt;
    saveDb('KOT_PRINT_CLAIMED');
    res.json({ job });
  });

  app.post('/api/v1/hardware/print-station/jobs/:id/ack', (req, res) => {
    const job = getKotPrintJobs().find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'PRINT_JOB_NOT_FOUND' });
      return;
    }
    const { ok, error, printedOnPrinter, statusMessage, outcomeUnknown } = (req.body || {}) as {
      ok?: boolean; error?: string; printedOnPrinter?: string; statusMessage?: string; outcomeUnknown?: boolean;
    };
    const now = new Date().toISOString();
    if (printedOnPrinter) job.printedOnPrinter = String(printedOnPrinter).slice(0, 120);
    if (statusMessage) job.printStatusMessage = String(statusMessage).slice(0, 400);
    if (ok) {
      job.status = 'PRINTED';
      job.printedAt = now;
      job.lastError = undefined;
      job.outcomeUnknown = false;
    } else if (outcomeUnknown) {
      // Aadha print ho sakta hai: auto retry/fallback duplicate karega.
      // Job FAILED + outcomeUnknown rehta hai jab tak operator paper
      // check karke khud retry na kare.
      job.outcomeUnknown = true;
      job.lastError = String(error || 'Print outcome unknown — paper check karein').slice(0, 300);
      job.status = 'FAILED';
    } else {
      job.lastError = String(error || 'Print failed').slice(0, 300);
      // Printer simply not connected is not a print failure: keep the job
      // queued without consuming its attempt budget.
      if (/not connected/i.test(job.lastError)) {
        job.attempts = Math.max(0, job.attempts - 1);
        job.status = 'QUEUED';
      } else {
        job.status = job.attempts >= 5 ? 'FAILED' : 'QUEUED';
      }
    }
    job.claimedBy = undefined;
    job.claimedAt = undefined;
    job.updatedAt = now;
    saveDb(ok ? 'KOT_PRINTED' : 'KOT_PRINT_FAILED');
    res.json({ job });
  });

  app.post('/api/v1/hardware/print-station/jobs/:id/retry', (req, res) => {
    const job = getKotPrintJobs().find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'PRINT_JOB_NOT_FOUND' });
      return;
    }
    if (job.status !== 'PRINTED') {
      job.status = 'QUEUED';
      job.outcomeUnknown = false;
      job.attempts = 0;
      job.updatedAt = new Date().toISOString();
      saveDb('KOT_PRINT_RETRY');
    }
    res.json({ job });
  });

  app.post('/api/v1/hardware/scale-parse', (req, res) => {
    const { rawFrame, barcode } = (req.body || {}) as { rawFrame?: string; barcode?: string };
    if (barcode) {
      const parsed = parseWeightEmbeddedBarcode(barcode);
      if (!parsed.ok) {
        res.status(400).json({ error: parsed.error, message: parsed.message });
        return;
      }
      res.json({ mode: 'WEIGHT_BARCODE', reading: parsed });
      return;
    }
    if (rawFrame) {
      const parsed = parseWeighingScaleFrame(rawFrame);
      if (!parsed.ok) {
        res.status(400).json({ error: parsed.error, message: parsed.message });
        return;
      }
      res.json({ mode: 'SERIAL_SCALE', reading: parsed });
      return;
    }
    res.status(400).json({ error: 'MISSING_INPUT', message: 'Provide either rawFrame or barcode.' });
  });

  app.get('/api/v1/hardware/diagnostics', (_req, res) => {
    const queue = getTenantPrintQueue(getActiveTenantId());
    const recentDrawerKicks = db.auditLogs.filter(
      (a) => a.action === 'HARDWARE_DRAWER_KICK_SALE' || a.action === 'HARDWARE_DRAWER_KICK_MANUAL'
    ).length;
    res.json({
      routingMode: IS_CLOUD_HOSTED_SERVER ? 'CLOUD_WITH_OS_SPOOLER_FALLBACK' : 'DIRECT_LAN_TCP_9100',
      printSpooler: {
        totalJobs: queue.length,
        printed: queue.filter((j) => j.status === 'PRINTED').length,
        failed: queue.filter((j) => j.status === 'FAILED').length,
        deadLetter: queue.filter((j) => j.status === 'DEAD_LETTER').length,
        fallbackOs: queue.filter((j) => j.status === 'FALLBACK_OS').length,
      },
      drawerKicksRecorded: recentDrawerKicks,
      timestamp: new Date().toISOString(),
    });
  });

  // Phase 02 Printer Core & Phase 03 Windows Print Agent Cloud Protocol
  app.use(
    '/api/v1',
    createPrinterCoreRouter({
      getTenantId: () => getActiveTenantId(),
      getBranchId: () => getCurrentUser()?.branchId || 'branch-main',
      getPrinterFallbackEnabled: () => db.enterpriseProfile?.printRouting?.printerFallbackEnabled !== false,
      getEnrollmentCodeMinutes: () => adminSettingNumber('enrollmentCodeMinutes') || 15,
      getActor: () => {
        const u = getCurrentUser();
        return u ? { id: u.id, name: u.name, role: u.role } : null;
      },
      recordAudit: (action, details) => {
        const u = getCurrentUser();
        if (typeof addAudit === 'function') {
          addAudit(action, 'HARDWARE', 'print-core', details, 'INFO', u?.name || 'System');
        }
      },
      // P02: desktop app ack/fail par wahi kotPrintJobs record update —
      // ek job, ek record, dono queue mein sach ek.
      onAgentJobSettled: (sourceId, outcome, errorMessage) => {
        if (!Array.isArray(db.kotPrintJobs)) return;
        const job = db.kotPrintJobs.find((j) => j.dedupeKey === sourceId);
        if (!job) return;
        const now = new Date().toISOString();
        if (outcome === 'ACKED') {
          job.status = 'PRINTED';
          job.printedAt = now;
          job.lastError = undefined;
          job.outcomeUnknown = false;
          job.printStatusMessage = 'Printed by desktop app';
        } else if (outcome === 'UNKNOWN') {
          job.status = 'FAILED';
          job.outcomeUnknown = true;
          job.lastError = String(errorMessage || 'Print outcome unknown — paper check karein').slice(0, 300);
        } else {
          job.lastError = String(errorMessage || 'Desktop app print failed').slice(0, 300);
          job.status = 'QUEUED';
        }
        job.claimedBy = undefined;
        job.claimedAt = undefined;
        job.updatedAt = now;
        saveDb(outcome === 'ACKED' ? 'KOT_PRINTED_DESKTOP' : 'KOT_PRINT_DESKTOP_SETTLED');
      },
    })
  );

  // Phase 04 Print Designer Studio (authenticated + role-guarded)
  app.use(
    '/api/v1',
    createPrintDesignerRouter({
      getTenantId: () => getActiveTenantId(),
      getBranchId: () => getCurrentUser()?.branchId || 'branch-main',
      getActor: () => {
        const u = getCurrentUser();
        return u ? { id: u.id, name: u.name, role: u.role } : null;
      },
      recordAudit: (action, details) => {
        const u = getCurrentUser();
        if (typeof addAudit === 'function') {
          addAudit(action, 'HARDWARE', 'print-designer', details, 'INFO', u?.name || 'System');
        }
      },
    })
  );

  // Phase 05 Universal Report Centre (authenticated + role-guarded, Owner/HR-only payroll)
  app.use(
    '/api/v1',
    createReportCentreRouter({
      getTenantId: () => getActiveTenantId(),
      getBranchId: () => getCurrentUser()?.branchId || 'branch-main',
      getDb: () => db,
      getActor: () => {
        const u = getCurrentUser();
        return u ? { id: u.id, name: u.name, role: u.role } : null;
      },
      recordAudit: (action, details) => {
        const u = getCurrentUser();
        if (typeof addAudit === 'function') {
          addAudit(action, 'FINANCE', 'report-centre', details, 'INFO', u?.name || 'System');
        }
      },
    })
  );

  // 17D. Real-Time KDS Station Intercom Pings (M-01)
  app.post('/api/v1/kds/intercom', requireModule('M-01'), (req, res) => {
    const { fromStation = 'Expo', toStation = 'All Stations', message, priority = 'NORMAL' } = req.body as {
      fromStation?: string;
      toStation?: string;
      message?: string;
      priority?: 'NORMAL' | 'URGENT';
    };
    if (!message?.trim()) {
      res.status(400).json({ error: 'EMPTY_INTERCOM', message: 'Enter a short kitchen intercom message.' });
      return;
    }
    const ping: IntercomPing = {
      id: `ic-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      fromStation: fromStation.trim(),
      toStation: toStation.trim(),
      message: message.trim().slice(0, 120),
      priority: priority === 'URGENT' ? 'URGENT' : 'NORMAL',
      senderName: getCurrentUser()?.name || 'System',
      acknowledged: false,
      createdAt: new Date().toISOString(),
    };
    if (!Array.isArray(db.intercomPings)) db.intercomPings = [];
    db.intercomPings.unshift(ping);
    if (db.intercomPings.length > 25) db.intercomPings.length = 25;
    broadcastTenantEvent(getActiveTenantId(), 'intercom:ping', { ping });
    saveDb('KDS_INTERCOM_PING');
    res.json({ ping, context: getPublicContext() });
  });

  app.post('/api/v1/kds/intercom/:id/ack', requireModule('M-01'), (req, res) => {
    const ping = (db.intercomPings || []).find((p) => p.id === req.params.id);
    if (!ping) {
      res.status(404).json({ error: 'PING_NOT_FOUND' });
      return;
    }
    ping.acknowledged = true;
    ping.acknowledgedBy = getCurrentUser()?.name || 'System';
    saveDb('KDS_INTERCOM_ACK');
    res.json({ ping, context: getPublicContext() });
  });

  // 17E. Owner Pulse CCTV / NVR Webhook Settings & Live Test (M-08)
  app.post('/api/v1/pulse/nvr-webhook', requireRoles('OWNER', 'MANAGER', 'PLATFORM_ADMIN'), (req, res) => {
    const { enabled, endpointUrl, cameraPrefix, sendTest } = req.body as {
      enabled?: boolean;
      endpointUrl?: string;
      cameraPrefix?: string;
      sendTest?: boolean;
    };
    if (!db.nvrWebhook) {
      db.nvrWebhook = { enabled: true, endpointUrl: '', cameraPrefix: 'CAM-01', deliveryLog: [] };
    }
    if (typeof enabled === 'boolean') db.nvrWebhook.enabled = enabled;
    if (typeof endpointUrl === 'string') db.nvrWebhook.endpointUrl = endpointUrl.trim();
    if (typeof cameraPrefix === 'string' && cameraPrefix.trim()) {
      db.nvrWebhook.cameraPrefix = cameraPrefix.trim().toUpperCase();
    }
    if (sendTest) {
      const bm = `${db.nvrWebhook.cameraPrefix || 'CAM-01'}-TEST-${new Date().toTimeString().slice(0, 8)}`;
      dispatchNvrWebhook('NVR_TEST_BOOKMARK', `Test CCTV bookmark triggered from ${db.branchName}`, bm);
    }
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'NVR_WEBHOOK_UPDATED',
      `Updated CCTV/NVR webhook (${db.nvrWebhook.enabled ? 'Enabled' : 'Disabled'}, prefix ${db.nvrWebhook.cameraPrefix}).`
    );
    saveDb('NVR_WEBHOOK_UPDATED');
    res.json({ nvrWebhook: db.nvrWebhook, context: getPublicContext() });
  });

  // 17F. Multi-Branch Consolidated P&L & Cross-Branch Rollup (E-03)
  app.get('/api/v1/analytics/consolidated-pnl', async (_req, res) => {
    try {
      tenantsDirectory = await listTenantsFromSql();
      const rows: ConsolidatedBranchPnlRow[] = [];

      for (const t of tenantsDirectory) {
        let snap = tenantCache.get(t.id);
        if (!snap) {
          const loaded = await loadTenantSnapshotFromSql(t.id);
          snap =
            loaded?.state ||
            createSeedForTenant({
              tenantId: t.id,
              tenantName: t.name,
              branchName: t.branchName,
              currency: t.currency,
              packageTier: t.packageTier,
              isSandbox: t.isSandbox,
            });
        }

        const paidOrders = snap.orders.filter((o) => o.status === 'PAID');
        let grossSalesPaisa = 0;
        let discountsPaisa = 0;
        let taxPaisa = 0;
        let cogsPaisa = 0;

        for (const ord of paidOrders) {
          grossSalesPaisa += ord.subtotalPaisa + ord.taxPaisa;
          discountsPaisa += ord.discountPaisa;
          taxPaisa += ord.taxPaisa;
          for (const line of ord.items) {
            const cat = snap.catalog.find((c) => c.id === line.itemId);
            if (cat && cat.recipe.length > 0) {
              const yieldDivisor = normalizeRecipeYieldQty(cat.recipeYieldQty);
              for (const rc of cat.recipe) {
                const ing = snap.ingredients.find((i) => i.id === rc.ingredientId);
                if (ing) {
                  cogsPaisa += computeLineCostPaisa(
                    (rc.qtyPerUnit / yieldDivisor) * line.qty,
                    ing.avgCostPaisa,
                    rc.yieldPct ?? ing.defaultYieldPct ?? 100
                  );
                }
              }
            } else {
              cogsPaisa += Math.round(line.unitPricePaisa * line.qty * 0.34);
            }
          }
        }

        // Also include closed Z-reports if current shift has few orders so multi-branch rollup is rich
        for (const z of snap.zReports) {
          grossSalesPaisa += z.grossSalesPaisa;
          discountsPaisa += z.discountsPaisa;
          taxPaisa += z.taxPaisa;
          cogsPaisa += z.cogsPaisa;
        }

        const netSalesPaisa = Math.max(0, grossSalesPaisa - discountsPaisa - taxPaisa);
        const grossProfitPaisa = netSalesPaisa - cogsPaisa;
        const grossMarginPct =
          netSalesPaisa > 0 ? Number(((grossProfitPaisa / netSalesPaisa) * 100).toFixed(1)) : 0;

        const wastagePaisa = snap.stockLogs
          .filter((l) => l.type === 'WASTAGE' || l.type === 'STAFF_MEAL')
          .reduce((s, l) => s + Math.abs(l.costPaisa), 0);

        const aggregatorCommissionPaisa = snap.aggregators.reduce(
          (s, agg) => s + Math.round((agg.salesPaisa * agg.commissionPct) / 100),
          0
        );

        // Pro-rated shift/daily payroll allocation from active staff salaries (1/30th monthly)
        const payrollEstPaisa = Math.round(
          snap.staff.reduce((s, st) => s + (st.baseSalaryPaisa || 0), 0) / 30
        );

        const royaltyPaisa = Math.round(netSalesPaisa * 0.05);
        const netOperatingProfitPaisa =
          grossProfitPaisa - wastagePaisa - aggregatorCommissionPaisa - payrollEstPaisa - royaltyPaisa;

        rows.push({
          tenantId: t.id,
          tenantName: t.name,
          branchName: snap.branchName || t.branchName,
          currency: snap.currency || t.currency,
          packageTier: t.packageTier,
          ordersCount: paidOrders.length + snap.zReports.length * 14,
          grossSalesPaisa,
          discountsPaisa,
          taxPaisa,
          netSalesPaisa,
          cogsPaisa,
          grossProfitPaisa,
          grossMarginPct,
          wastagePaisa,
          aggregatorCommissionPaisa,
          payrollEstPaisa,
          royaltyPaisa,
          netOperatingProfitPaisa,
        });
      }

      const totals = rows.reduce(
        (acc, r) => ({
          ordersCount: acc.ordersCount + r.ordersCount,
          grossSalesPaisa: acc.grossSalesPaisa + r.grossSalesPaisa,
          discountsPaisa: acc.discountsPaisa + r.discountsPaisa,
          taxPaisa: acc.taxPaisa + r.taxPaisa,
          netSalesPaisa: acc.netSalesPaisa + r.netSalesPaisa,
          cogsPaisa: acc.cogsPaisa + r.cogsPaisa,
          grossProfitPaisa: acc.grossProfitPaisa + r.grossProfitPaisa,
          wastagePaisa: acc.wastagePaisa + r.wastagePaisa,
          aggregatorCommissionPaisa: acc.aggregatorCommissionPaisa + r.aggregatorCommissionPaisa,
          payrollEstPaisa: acc.payrollEstPaisa + r.payrollEstPaisa,
          royaltyPaisa: acc.royaltyPaisa + r.royaltyPaisa,
          netOperatingProfitPaisa: acc.netOperatingProfitPaisa + r.netOperatingProfitPaisa,
        }),
        {
          ordersCount: 0,
          grossSalesPaisa: 0,
          discountsPaisa: 0,
          taxPaisa: 0,
          netSalesPaisa: 0,
          cogsPaisa: 0,
          grossProfitPaisa: 0,
          wastagePaisa: 0,
          aggregatorCommissionPaisa: 0,
          payrollEstPaisa: 0,
          royaltyPaisa: 0,
          netOperatingProfitPaisa: 0,
        }
      );

      res.json({
        generatedAt: new Date().toISOString(),
        branchCount: rows.length,
        totals: {
          ...totals,
          grossMarginPct:
            totals.netSalesPaisa > 0
              ? Number(((totals.grossProfitPaisa / totals.netSalesPaisa) * 100).toFixed(1))
              : 0,
          netMarginPct:
            totals.netSalesPaisa > 0
              ? Number(((totals.netOperatingProfitPaisa / totals.netSalesPaisa) * 100).toFixed(1))
              : 0,
        },
        branches: rows,
      });
    } catch (err) {
      res.status(500).json({
        error: 'CONSOLIDATED_PNL_FAILED',
        message: err instanceof Error ? err.message : 'Could not compute multi-branch P&L.',
      });
    }
  });

  // 17B. Free & Unlimited Public APIs Gateway (Fail-Closed PostgreSQL + Memory Cached)
  app.get('/api/v1/open-apis/fx', async (req, res) => {
    const base = String(req.query.base || db.currency || 'PKR').toUpperCase();
    const force = req.query.refresh === '1';
    const result = await getLiveFxRates(base, force);
    res.json(result);
  });

  app.get('/api/v1/open-apis/barcode/:code', async (req, res) => {
    try {
      const force = req.query.refresh === '1';
      const result = await lookupOpenFoodFactsBarcode(String(req.params.code || ''), force);
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: 'INVALID_BARCODE',
        message: err instanceof Error ? err.message : 'Enter a valid numeric barcode (4–18 digits).',
      });
    }
  });

  app.get('/api/v1/open-apis/geo', async (req, res) => {
    const reqIp = String(req.ip || req.socket.remoteAddress || '').trim();
    const expectedCc = db.currency === 'SAR' ? 'SA' : db.currency === 'AED' ? 'AE' : db.currency === 'GBP' ? 'GB' : db.currency === 'KWD' ? 'KW' : db.currency === 'BHD' ? 'BH' : 'PK';
    const result = await lookupGeoIp(reqIp, expectedCc);
    res.json(result);
  });

  app.get('/api/v1/open-apis/holidays', async (req, res) => {
    const defaultCc = db.currency === 'SAR' ? 'SA' : db.currency === 'AED' ? 'AE' : db.currency === 'GBP' ? 'GB' : db.currency === 'KWD' ? 'KW' : db.currency === 'BHD' ? 'BH' : 'PK';
    const country = String(req.query.country || defaultCc).toUpperCase();
    const year = Number(req.query.year || new Date().getFullYear());
    const force = req.query.refresh === '1';
    const result = await getUpcomingHolidays(country, year, force);
    res.json(result);
  });

  app.get('/api/v1/open-apis/weather', async (req, res) => {
    const city = String(req.query.city || 'Lahore');
    const force = req.query.refresh === '1';
    const result = await getBranchWeatherSurge(city, force);
    res.json(result);
  });

  app.get('/api/v1/open-apis/demo-menu', async (req, res) => {
    const q = String(req.query.q || 'chicken');
    const force = req.query.refresh === '1';
    const result = await fetchDemoMenuDishes(q, force);
    res.json(result);
  });

  app.get('/api/v1/open-apis/address-search', async (req, res) => {
    const q = String(req.query.q || '');
    const allowPhoton = req.query.photon !== '0';
    const result = await searchDeliveryAddress(q, allowPhoton);
    res.json(result);
  });

  app.get('/api/v1/open-apis/cache-stats', (_req, res) => {
    res.json({
      entries: getCacheStatsSummary(),
    });
  });

  app.post('/api/v1/open-apis/import-demo-menu', adminOnly, (req, res) => {
    const { dishes } = req.body as {
      dishes?: Array<{
        id: string;
        name: string;
        category: string;
        station: 'Grill' | 'Tandoor' | 'Fryer' | 'Drinks' | 'Karahi';
        pricePaisa: number;
        prepMinutes: number;
        allergens?: string[];
        imageUrl?: string;
      }>;
    };
    if (!Array.isArray(dishes) || dishes.length === 0) {
      res.status(400).json({ error: 'NO_DISHES', message: 'Select at least one dish to import.' });
      return;
    }

    let imported = 0;
    for (const d of dishes.slice(0, 10)) {
      if (!d.name?.trim()) continue;
      if (db.catalog.some((c) => c.name.toLowerCase() === d.name.trim().toLowerCase())) continue;
      const safeImg =
        typeof d.imageUrl === 'string' && d.imageUrl.startsWith('https://www.themealdb.com/')
          ? d.imageUrl
          : undefined;
      db.catalog.push({
        id: `demo-${Date.now()}-${imported}`,
        name: d.name.trim(),
        category: d.category || 'BBQ',
        pricePaisa: Math.max(10000, Math.round(d.pricePaisa || 75000)),
        prepMinutes: Math.max(3, Math.round(d.prepMinutes || 10)),
        station: d.station || 'Grill',
        barcode: String(8961009500 + db.catalog.length + imported),
        imageUrl: safeImg,
        allergens: Array.isArray(d.allergens) ? d.allergens : [],
        soldOut86: false,
        isQuickKey: false,
        modifierGroups: [],
        recipe: [],
        channelPrices: {
          FOODPANDA: Math.round((d.pricePaisa || 75000) * 1.22),
          WEBSTORE: Math.round(d.pricePaisa || 75000),
        },
        virtualBrand: 'REKTRS_MAIN',
      });
      imported++;
    }

    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'DEMO_MENU_IMPORTED',
      `Imported ${imported} starter menu dish(es) from TheMealDB / Foodish onboarding catalog.`
    );
    saveDb();
    res.json({ imported, context: getPublicContext() });
  });

  app.post('/api/v1/open-apis/send-visual-pulse', adminOnly, async (req, res) => {
    const { recipientPhone: requestedPhone, recipientName = 'Owner Mobile Pulse' } = req.body as {
      recipientPhone?: string;
      recipientName?: string;
    };
    const recipientPhone = requestedPhone?.trim() || db.enterpriseProfile?.phone?.trim() || '';
    if (!recipientPhone) {
      res.status(400).json({ error: 'MISSING_PHONE', message: 'Recipient phone is required (or set the business phone in settings).' });
      return;
    }
    const paidOrders = db.orders.filter((o) => o.status === 'PAID');
    let cashPaisa = 0;
    let digitalPaisa = 0;
    const itemMap = new Map<string, { name: string; qty: number; salesPaisa: number }>();

    for (const o of paidOrders) {
      for (const t of o.tenders) {
        if (t.method === 'CASH') cashPaisa += Math.max(0, t.amountPaisa - o.changeDuePaisa);
        else digitalPaisa += t.amountPaisa;
      }
      for (const line of o.items) {
        const prev = itemMap.get(line.itemId) || { name: line.name, qty: 0, salesPaisa: 0 };
        prev.qty += line.qty;
        prev.salesPaisa += line.unitPricePaisa * line.qty;
        itemMap.set(line.itemId, prev);
      }
    }

    const topItems = Array.from(itemMap.values())
      .sort((a, b) => b.salesPaisa - a.salesPaisa)
      .slice(0, 4);

    const visualChart: SendqonVisualChart = {
      title: `Live Pulse Visual Report · ${db.branchName}`,
      subtitle: `${paidOrders.length} settled orders · Shift #${db.currentShift?.shiftNumber ?? 'Closed'}`,
      cashPaisa,
      digitalPaisa,
      ordersCount: paidOrders.length,
      topItems,
    };

    const tid = getActiveTenantId();
    const waIntegration = (tenantIntegrationsCache.get(tid) || []).find(
      (i) => i.providerId === 'WHATSAPP_CLOUD'
    );
    const bodyText = `Visual Pulse Card (${db.branchName}): Cash ${Math.round(cashPaisa / 100)} vs Digital ${Math.round(digitalPaisa / 100)} ${db.currency} across ${paidOrders.length} orders.`;
    const delivery = await dispatchWhatsAppMessageAdapter({
      integration: waIntegration,
      recipientPhone: recipientPhone.trim(),
      recipientName: recipientName.trim(),
      messageBody: bodyText,
      category: 'RECEIPT',
    });
    const outboxStatus: SendqonMessage['status'] =
      delivery.status === 'SENT'
        ? 'SENT'
        : delivery.status === 'UNCONFIGURED'
          ? 'UNCONFIGURED'
          : 'FAILED';

    const msg = pushSendqonMessage(
      {
        recipientPhone: recipientPhone.trim(),
        recipientName: recipientName.trim(),
        category: 'RECEIPT',
        messageBody: bodyText,
        status: outboxStatus,
        visualChart,
      },
      { verifiedLiveDelivery: delivery.status === 'SENT' }
    );
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      `VISUAL_PULSE_WHATSAPP_${outboxStatus}`,
      `Visual pulse report for ${recipientName} (${outboxStatus}): ${delivery.message}`,
      outboxStatus === 'SENT' ? 'INFO' : 'WARNING'
    );
    await saveDbAsync('VISUAL_PULSE_WHATSAPP');
    res.json({ message: msg, deliveryStatus: outboxStatus, deliveryDetail: delivery.message, context: getPublicContext() });
  });

  // 18. Operqon Multi-Tenant Platform Admin Console (Cloud SQL PostgreSQL)
  app.get('/api/v1/platform/tenants', requireRoles('PLATFORM_ADMIN'), async (req: AuthedRequest, res) => {
    if (req.sessionUser?.isSandboxSession) {
      res.status(403).json({ error: 'SANDBOX_SESSION_ISOLATED', message: 'Sandbox sessions cannot enumerate production tenants.' });
      return;
    }
    tenantsDirectory = await listTenantsFromSql();
    res.json({ activeTenantId: getActiveTenantId(), tenants: tenantsDirectory });
  });

  app.post('/api/v1/platform/tenants', requireRoles('PLATFORM_ADMIN'), async (req: AuthedRequest, res) => {
    if (req.sessionUser?.isSandboxSession) {
      res.status(403).json({ error: 'SANDBOX_SESSION_ISOLATED', message: 'Sandbox sessions cannot provision production tenants.' });
      return;
    }
    const { name, branchName: rawBranchName, currency = 'PKR', packageTier = 'GROWTH' } = req.body as {
      name: string;
      branchName?: string;
      currency?: CurrencyCode;
      packageTier?: 'STARTER' | 'GROWTH' | 'SCALE' | 'ENTERPRISE';
    };
    if (!name?.trim()) {
      res.status(400).json({ error: 'INVALID_TENANT', message: 'Restaurant name is required.' });
      return;
    }
    // Branch, tables, menu and staff PINs are set up later from inside the
    // workspace; provisioning defaults the branch to Main Branch.
    const branchName = (rawBranchName || '').trim() || 'Main Branch';
    try {
      const seedState = createSeedForTenant({
        tenantId: 'pending',
        tenantName: name.trim(),
        branchName,
        currency,
        packageTier,
      });
      const created = await createTenantInSql({
        name: name.trim(),
        branchName,
        currency,
        packageTier,
        seedState,
      });
      tenantCache.set(created.id, seedState);
      tenantsDirectory = await listTenantsFromSql();
      addAudit(
        getCurrentUser()?.name ?? 'System',
        getCurrentUser()?.role ?? 'SYSTEM',
        'TENANT_PROVISIONED',
        `Provisioned isolated PostgreSQL tenant "${created.name}" (${created.currency}, ${created.packageTier}).`
      );
      await saveDbAsync('TENANT_PROVISIONED');
      res.json({ tenant: created, context: getPublicContext() });
    } catch (err) {
      res.status(500).json({ error: 'PROVISION_FAILED', message: err instanceof Error ? err.message : 'Could not provision tenant.' });
    }
  });

  app.post('/api/v1/platform/switch-tenant', requireRoles('OWNER', 'PLATFORM_ADMIN'), async (req: AuthedRequest, res) => {
    const { tenantId } = req.body as { tenantId: string };
    const sessionUser = req.sessionUser;
    if (sessionUser?.isSandboxSession || sessionUser?.tenantId === 'rektrs-sandbox') {
      res.status(403).json({
        error: 'SANDBOX_SESSION_ISOLATED',
        message: 'Sandbox sessions cannot switch into production branches. Lock the terminal and sign in with production credentials.',
      });
      return;
    }

    tenantsDirectory = await listTenantsFromSql();
    const target = tenantsDirectory.find((t) => t.id === tenantId);
    if (!target) {
      res.status(404).json({ error: 'TENANT_NOT_FOUND', message: 'Requested tenant workspace not found.' });
      return;
    }
    const actor = getCurrentUser();
    const isTargetSandbox = Boolean(target.isSandbox || target.id === 'rektrs-sandbox');
    if (
      actor &&
      actor.role !== 'PLATFORM_ADMIN' &&
      actor.tenantId &&
      actor.tenantId !== target.id &&
      !isTargetSandbox
    ) {
      res.status(403).json({
        error: 'CROSS_TENANT_SWITCH_FORBIDDEN',
        message: 'Only Platform Admins can switch between distinct production branches. Sign out first to log into another branch.',
      });
      return;
    }

    const loaded = await ensureTenantLoadedForRequest(target.id);
    const scope = getRequestScopeOrNull();
    if (scope) {
      scope.tenantId = loaded.tenantId;
      scope.db = loaded.db;
    }

    let sessionToken: string | undefined;
    if (actor) {
      const nextRole = isTargetSandbox && actor.role === 'PLATFORM_ADMIN' ? ('OWNER' as const) : actor.role;
      const updatedUser: ScopedSessionUser = {
        ...actor,
        role: nextRole,
        tenantId: target.id,
      };
      setCurrentUser(updatedUser);
      sessionToken = signSessionToken({
        id: updatedUser.id,
        name: updatedUser.name,
        role: nextRole,
        authMode: updatedUser.authMode || 'OIDC',
        tenantId: target.id,
        email: updatedUser.email,
        isSandboxSession: isTargetSandbox,
      });
      setSessionCookies(req, res, sessionToken, target.id);
    }
    res.json({ tenantId: target.id, sessionToken, context: getPublicContext() });
  });

  app.post('/api/v1/platform/tenants/:id/status', requireRoles('PLATFORM_ADMIN'), async (req, res) => {
    const { status } = req.body as { status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED' };
    if (status !== 'ACTIVE' && status !== 'SUSPENDED' && status !== 'ARCHIVED') {
      res.status(400).json({ error: 'INVALID_STATUS' });
      return;
    }
    if (req.params.id === DEFAULT_TENANT_ID && status === 'SUSPENDED') {
      res.status(409).json({ error: 'CANNOT_SUSPEND_PRIMARY', message: 'Cannot suspend the primary flagship tenant.' });
      return;
    }
    await setTenantStatusInSql(req.params.id, status);
    tenantsDirectory = await listTenantsFromSql();
    res.json({ tenants: tenantsDirectory, context: getPublicContext() });
  });

  // Reset sandbox data endpoint — strictly restricted to Sandbox / Training branches!
  app.post('/api/v1/system/reset-demo', requireRoles('OWNER', 'MANAGER', 'PLATFORM_ADMIN'), async (_req, res) => {
    const tid = getActiveTenantId();
    const meta = tenantsDirectory.find((t) => t.id === tid);
    // Production guard: exact demo tenant ids only. A real signup tenant
    // is refused even if an isSandbox flag was ever set on it.
    if (!isDemoResetAllowed(tid)) {
      res.status(403).json(productionResetRefusal(tid));
      return;
    }
    const fresh = createSeedForTenant({
      tenantId: tid,
      tenantName: meta?.name || 'Rektrs Training Sandbox',
      branchName: meta?.branchName || 'Sandbox Training Kitchen',
      currency: meta?.currency || 'PKR',
      packageTier: meta?.packageTier || 'SCALE',
      isSandbox: true,
    });
    replaceScopedDb(fresh);
    tenantCache.set(tid, fresh);
    await saveDbAsync('SANDBOX_RESET');
    res.json(getPublicContext());
  });

  // ===========================================================================
  // PHASE 5: SENDQON 50-WORKFLOW AUTOMATION & DYNAMIC SINGLE-USE COUPON APIs
  // ===========================================================================
  app.get('/api/v1/automations/workflows', adminOnly, (_req, res) => {
    const tid = getActiveTenantId();
    res.json({ ok: true, workflows: ensureTenantWorkflowsSeeded(tid) });
  });

  app.patch('/api/v1/automations/workflows/:id', adminOnly, (req, res) => {
    const tid = getActiveTenantId();
    const result = updateTenantWorkflow(tid, req.params.id, req.body || {});
    if (!result.ok) {
      res.status(result.error === 'WORKFLOW_NOT_FOUND' ? 404 : 400).json({
        error: result.error,
        message:
          result.error === 'MANDATORY_MAX_DISCOUNT_CAP_REQUIRED'
            ? 'Every discount workflow must define a strict positive maxDiscountPaisa cap.'
            : result.error,
      });
      return;
    }
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'AUTOMATION_WORKFLOW_UPDATED',
      `Updated Sendqon workflow ${result.workflow?.name} (enabled=${result.workflow?.enabled}).`
    );
    saveDb('AUTOMATION_WORKFLOW_UPDATED');
    res.json({ ok: true, workflow: result.workflow });
  });

  app.get('/api/v1/automations/analytics', financeReadRoles, (_req, res) => {
    const tid = getActiveTenantId();
    res.json({ ok: true, analytics: computeAutomationRoiAnalytics(tid) });
  });

  app.get('/api/v1/automations/runs', financeReadRoles, (_req, res) => {
    const tid = getActiveTenantId();
    res.json({
      ok: true,
      runs: listAutomationRuns(tid),
      optOuts: listTenantOptOuts(tid),
    });
  });

  app.post('/api/v1/automations/test-trigger', adminOnly, async (req, res) => {
    const tid = getActiveTenantId();
    const { workflowId, customerPhone, customerName, orderNumber, amountPaisa, liveDispatch } = req.body as {
      workflowId?: string;
      customerPhone?: string;
      customerName?: string;
      orderNumber?: string;
      amountPaisa?: number;
      liveDispatch?: boolean;
    };
    if (!workflowId || !customerPhone) {
      res.status(400).json({ error: 'MISSING_FIELDS', message: 'workflowId and customerPhone are required.' });
      return;
    }
    try {
      const run = executeAutomationWorkflow({
        tenantId: tid,
        workflowIdOrKey: workflowId,
        restaurantName: db.branchName || 'Zill Bill Kitchen',
        customerPhone,
        customerName,
        orderNumber,
        amountPaisa,
        bypassDisabledCheck: true,
      });

      let liveDelivery: { delivered: boolean; status: string; message: string; externalRef?: string } | null = null;
      const waIntegration = (tenantIntegrationsCache.get(tid) || []).find(
        (i) => i.providerId === 'WHATSAPP_CLOUD'
      );
      if (run.status === 'SENT' && run.renderedMessage && (liveDispatch || waIntegration?.enabled)) {
        const delivery = await dispatchWhatsAppMessageAdapter({
          integration: waIntegration,
          recipientPhone: customerPhone.trim(),
          recipientName: (customerName || 'Guest').trim(),
          messageBody: run.renderedMessage,
          category: 'RECEIPT',
        });
        liveDelivery = {
          delivered: delivery.delivered,
          status: delivery.status,
          message: delivery.message,
          externalRef: delivery.externalRef,
        };
        pushSendqonMessage(
          {
            recipientPhone: customerPhone.trim(),
            recipientName: (customerName || 'Guest').trim(),
            category: 'RECEIPT',
            messageBody: run.renderedMessage,
            status: delivery.status === 'SENT' ? 'SENT' : delivery.status === 'UNCONFIGURED' ? 'UNCONFIGURED' : 'FAILED',
          },
          { verifiedLiveDelivery: delivery.status === 'SENT' }
        );
      }

      res.json({ ok: true, run, liveDelivery, analytics: computeAutomationRoiAnalytics(tid) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'TRIGGER_FAILED' });
    }
  });

  app.get('/api/v1/coupons', financeReadRoles, (_req, res) => {
    const tid = getActiveTenantId();
    res.json({ ok: true, coupons: listDynamicCoupons(tid) });
  });

  app.post('/api/v1/coupons/validate', tillRoles, (req, res) => {
    const tid = getActiveTenantId();
    const { code, customerPhone, subtotalPaisa, existingDiscountPaisa } = req.body as {
      code?: string;
      customerPhone?: string;
      subtotalPaisa?: number;
      existingDiscountPaisa?: number;
    };
    const result = validateDynamicCoupon({
      tenantId: tid,
      code: String(code || ''),
      customerPhone: String(customerPhone || ''),
      subtotalPaisa: Number(subtotalPaisa || 0),
      existingDiscountPaisa: Number(existingDiscountPaisa || 0),
      happyHourActive: db.happyHourActive && isModuleActive('M-05'),
    });
    if (!result.valid) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  app.post('/api/v1/coupons/:id/revoke', adminOnly, (req, res) => {
    const tid = getActiveTenantId();
    const updated = revokeDynamicCoupon(tid, req.params.id);
    if (!updated) {
      res.status(404).json({ error: 'COUPON_NOT_FOUND' });
      return;
    }
    addAudit(
      getCurrentUser()?.name ?? 'System',
      getCurrentUser()?.role ?? 'SYSTEM',
      'DYNAMIC_COUPON_REVOKED',
      `Revoked single-use dynamic coupon ${updated.code}.`,
      'WARNING'
    );
    saveDb('DYNAMIC_COUPON_REVOKED');
    res.json({ ok: true, coupon: updated });
  });

  app.post('/api/v1/webhooks/sendqon/inbound', async (req, res) => {
    const rawBody = (req as Request & { rawBody?: string }).rawBody ?? JSON.stringify(req.body || {});
    const body = (req.body || {}) as Record<string, any>;
    const tid = String(req.header('x-tenant-id') || req.query.tenantId || body.tenantId || getActiveTenantId() || DEFAULT_TENANT_ID);

    const waRow = (tenantIntegrationsCache.get(tid) || []).find((i) => i.providerId === 'WHATSAPP_CLOUD');
    const sqSecret = parseSendqonSecret(resolveIntegrationSecret(waRow));
    if (sqSecret?.webhookSecret) {
      const check = verifySendqonWebhookSignature({
        rawBody,
        signatureHeader: req.header('x-webhook-signature') || req.header('x-gateway-signature') || '',
        timestampHeader: req.header('x-webhook-timestamp') || req.header('x-gateway-timestamp') || '',
        webhookSecret: sqSecret.webhookSecret,
      });
      if (!check.valid) {
        res.status(401).json({ error: 'INVALID_WEBHOOK_SIGNATURE', reason: check.reason });
        return;
      }
    }

    const parsed = parseSendqonWebhookEnvelope(body);
    const phone = parsed.fromPhone || parsed.toPhone;
    const text = parsed.text;
    const result = processInboundOptOutKeyword({ tenantId: tid, customerPhone: phone, messageText: text });
    res.json({ ok: true, event: parsed.event || 'inbound', ...result });
  });

  const httpServer = http.createServer(app);

  // Vite / Static Middleware
  // Global JSON API error handler (prevents HTML 500 pages or hanging sockets on /api/*)
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (err instanceof SnapshotConflictError || err instanceof ModuleStateConflictError) {
      res.status(409).json({
        error: err.code,
        message: err.message,
        retryable: true,
      });
      return;
    }
    if (err instanceof UnverifiedSettlementError) {
      res.status(422).json({
        error: err.message,
        code: err.code,
      });
      return;
    }
    if (err instanceof UnbalancedJournalError) {
      res.status(422).json({
        error: err.code,
        message: err.message,
      });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Unexpected server error';
    logJson('ERROR', 'unhandled_route_error', {
      method: req.method,
      path: req.path,
      error: msg,
    });
    if (req.path.startsWith('/api/')) {
      res.status(500).json({
        error: 'INTERNAL_SERVER_ERROR',
        message: msg && msg.length <= 160 && !/postgres|password|secret|sql/i.test(msg) ? msg : 'Server error while processing request. Check server logs.',
      });
      return;
    }
    res.status(500).send('Internal Server Error');
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server: httpServer },
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html') || filePath.endsWith('sw.js') || filePath.endsWith('registerSW.js') || filePath.endsWith('manifest.webmanifest')) {
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        } else if (filePath.includes('/assets/')) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    }));
    app.use('/assets', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.status(404).type('text/plain').send('Asset not found. Please refresh.');
    });
    app.use('/api', (_req, res) => {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Unknown API route.' });
    });
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  // Expired idempotency rows: sweep shortly after startup, then hourly
  // (IDEMPOTENCY_CLEANUP_INTERVAL_MS). Batched deletes only; see
  // cleanupExpiredIdempotencyKeys. Stopped on graceful shutdown below.
  const idempotencyCleanup = startIdempotencyCleanupScheduler({
    onResult: (result) => {
      if (result.deleted > 0) logJson('INFO', 'idempotency_expired_cleanup', { ...result });
    },
    onError: (error) => {
      logJson('WARN', 'idempotency_expired_cleanup_failed', {
        error: error instanceof Error ? error.message : String(error),
      });
    },
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    logJson('INFO', 'server_started', {
      port: PORT,
      env: process.env.NODE_ENV || 'development',
      mode: getAppOperatingMode(),
      sqlConfigured: isSqlConfigured(),
      vaultPersistentKeyConfigured: isVaultPersistentKeyConfigured(),
    });
  });

  // Graceful shutdown for container / Ubuntu VPS systemd SIGTERM & SIGINT
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    idempotencyCleanup.stop();
    logJson('INFO', 'server_shutdown_started', { signal });
    httpServer.close(() => {
      // Flush in-flight snapshot saves before closing the pool so a deploy
      // restart cannot drop the last seconds of acknowledged writes.
      void Promise.allSettled(Array.from(pendingSnapshotSaves))
        .then(() => closePool())
        .catch(() => {})
        .finally(() => {
          logJson('INFO', 'server_shutdown_complete', { signal });
          process.exit(0);
        });
    });
    setTimeout(() => process.exit(1), 8000).unref();
  };
  process.on('unhandledRejection', (reason) => {
    logJson('ERROR', 'unhandled_promise_rejection', {
      error: reason instanceof Error ? reason.message : String(reason),
    });
  });
    process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer();
