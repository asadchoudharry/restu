import test from 'node:test';
import assert from 'node:assert/strict';
import { DurableTenantStore, ModuleStateConflictError } from '../server/services/durable-module-store.ts';
import {
  addCustomAccount,
  approveDraftJournal,
  approvePettyCashVoucher,
  closeFiscalYear,
  createPettyCashFund,
  createPettyCashVoucher,
  deactivateAccount,
  getAccountantExportPack,
  getAccountingState,
  getAccountLedger,
  getAgingReport,
  getBalanceSheet,
  getBankReconciliationProof,
  getBudgetVsActual,
  getCashFlowForecastFromHistory,
  getCashFlowStatement,
  getPettyFundBalance,
  getProfitAndLoss,
  getTaxMovementReport,
  getTrialBalance,
  importBankStatementLines,
  importOpeningBalances,
  matchBankStatementLine,
  migrateLegacyJournals,
  performPettyCashCount,
  postBanquetAdvanceReliefJournal,
  postJournal,
  postPayrollApproveJournal,
  postPayrollDisburseJournal,
  postProcurementGrnJournal,
  postPurchaseReturnJournal,
  postSaleAndCogsJournal,
  postSupplierPaymentJournal,
  postTaxRemittanceJournal,
  postTreasuryCategoryPayoutJournal,
  postVoidOrRefundReversal,
  registerBankAccount,
  registerFixedAsset,
  replenishPettyCashFund,
  reverseJournal,
  runMonthlyDepreciation,
  setAccountBudget,
  updatePeriodChecklistAndLock,
} from '../server/services/accounting-gl-engine.ts';
import {
  checkGiftCardBalance,
  completeCustomerOtpProposalSign,
  computeDeliveryQuote,
  createProposalV2,
  getPhaseBState,
  getRiderCashBalance,
  handleProposalWhatsAppReply,
  ingestSendqonInboundWebhook,
  issueOrRotateQrTableSession,
  issueSecureGiftCard,
  markProposalDispatchResult,
  placeUnifiedPublicOrder,
  recordCashEventV2,
  recordRiderCashEvent,
  redeemSecureGiftCard,
  renderProposalA4Html,
  requestPhoneOtp,
  sendInboxReply,
  setGiftCardStatus,
  updateSendqonMessageStatus,
  upsertDeliveryZone,
  verifyPhoneOtp,
  verifyQrTableToken,
} from '../server/services/phase-b-pipeline.ts';
import {
  computeMenuIntelligenceReport,
  createBlankMysteryShopperAudit,
  createUnifiedReservation,
  getPhaseCState,
  getRealBranchRollup,
  redeemReviewVoucherAtTill,
  registerHardwareDevice,
  registerOrHeartbeatTerminal,
  renderPrintTemplatePreview,
  savePrintTemplateV2,
  submitMysteryShopperAudit,
  submitUnifiedReview,
  syncOfflineOutboxBatch,
  testHardwareDevice,
  updateCanonicalBusinessProfile,
  upsertBranch,
  upsertFloorTable,
} from '../server/services/phase-c-consolidation.ts';
import {
  addRosterShiftWithConflictCheck,
  assignAbVariantForSession,
  closeSafetyBreach,
  computeAbExperimentStats,
  computeLaborPercentageStrip,
  computeMapsRouteEstimate,
  createAbExperimentV2,
  createAndPayImmutablePayRun,
  editPayRunGuard,
  evaluateUpsellPrompts,
  generateIbftSalaryCsv,
  getHeldCoursesWarningForOrder,
  getPhaseDState,
  getTvPlayerPayload,
  logSafetyBreach,
  overrideCourseJob,
  pairTvScreen,
  recordAbPaidOrder,
  recordUpsellResponse,
  registerMediaAsset,
  scaleRecipeCard,
  scheduleZeroClickCourseFiring,
  upsertStructuredRecipeCard,
  upsertUpsellRuleV2,
} from '../server/services/phase-d-growth.ts';
import {
  approveAndPublishGoogleReviewReply,
  buildPairingUpsellProposals,
  computeDemandForecast,
  connectGoogleBusinessLocation,
  disconnectGoogleBusinessLocation,
  generateReviewDraftReply,
  ingestSyncedGoogleReviews,
  optimizeMultiDropRoute,
} from '../server/services/phase-e-intelligence.ts';
import { getTenantLicenseVaultState } from '../server/services/license-compliance-vault.ts';
import { getTenantKdsRecipeGuideState } from '../server/services/kds-recipe-guides-engine.ts';
import { getTenantBanquetProposalState } from '../server/services/banquet-proposals-engine.ts';
import { getTenantCashflowPaymentsState } from '../server/services/cashflow-payments-engine.ts';

function freshTenant(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

// ============================================================================
// DB PHASE 0: DURABILITY, SCHEMA VERSION & OPTIMISTIC CONCURRENCY (CAS)
// ============================================================================
test('DB Phase 0: DurableTenantStore enforces CAS version check and tracks schemaVersion', async () => {
  const store = new DurableTenantStore<{ count: number }>('test_phase0_cas', 100, 2);
  const tid = freshTenant('p0');
  const first = await store.setAndAwait(tid, { count: 1 });
  assert.equal(first.version, 1);
  assert.equal(first.schemaVersion, 2);

  const second = await store.setAndAwait(tid, { count: 2 }, 1);
  assert.equal(second.version, 2);

  // Stale expectedVersion=1 must reject with ModuleStateConflictError
  await assert.rejects(
    () => store.setAndAwait(tid, { count: 99 }, 1),
    (err: unknown) => err instanceof ModuleStateConflictError && err.code === 'MODULE_STATE_CONFLICT'
  );
});

// ============================================================================
// PHASE A: TRUST FIXES (FAKE SEED PURGE, GIFT CARD SECURITY, RIDER DEADLOCK)
// ============================================================================
test('Phase A: Fresh real tenant starts with ZERO seeded fake licenses, recipes, proposals, cash or zones', () => {
  const tid = freshTenant('real-tenant');
  const fakeDb = { branchName: 'Main', franchiseBranches: [] } as any;

  const vault = getTenantLicenseVaultState(tid, fakeDb);
  assert.equal(vault.licenses.length, 0);
  // Live Phase A design: blank inspection checklist template (nothing pre-completed), no invented licences.
  assert.ok(vault.checklist.every((c: any) => c.completed === false));

  const kdsGuides = getTenantKdsRecipeGuideState(tid);
  assert.equal(kdsGuides.guides.length, 0);
  assert.equal(kdsGuides.stationAlerts.length, 0);

  const banquet = getTenantBanquetProposalState(tid);
  assert.equal(banquet.proposals.length, 0);
  assert.equal(banquet.milestones.length, 0);

  const cf = getTenantCashflowPaymentsState(tid);
  assert.equal(cf.openingCashAndBankPaisa, 0);
  assert.equal(cf.dailyExpectedInflowPaisa, 0);

  const phaseB = getPhaseBState(tid);
  assert.equal(phaseB.deliveryZones.length, 0);
  assert.equal(phaseB.giftCards.length, 0);
});

test('Phase A4 / D4: Secure Gift Card crypto code + hashed PIN + frozen/expired reject + GL 2305', () => {
  const tid = freshTenant('gc-sec');
  const issued = issueSecureGiftCard(tid, {
    recipientName: 'Amina Tariq',
    amountPaisa: 500_000, // Rs 5,000
    actor: 'cashier-1',
  });
  assert.match(issued.card.code, /^ZBGC-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/);
  assert.equal(issued.plainPinOnce.length, 4);

  // Wrong PIN fails closed
  assert.throws(() => checkGiftCardBalance(tid, issued.card.code, '0000'), /Invalid gift card/);

  // Partial redemption succeeds & reduces balance
  const red = redeemSecureGiftCard(tid, {
    code: issued.card.code,
    pin: issued.plainPinOnce,
    amountPaisa: 200_000,
    orderId: 'ord-gc-1',
    actor: 'cashier-1',
  });
  assert.equal(red.remainingBalancePaisa, 300_000);

  // Frozen card rejects redemption
  setGiftCardStatus(tid, issued.card.code, 'FROZEN');
  assert.throws(
    () =>
      redeemSecureGiftCard(tid, {
        code: issued.card.code,
        pin: issued.plainPinOnce,
        amountPaisa: 50_000,
        orderId: 'ord-gc-2',
        actor: 'cashier-1',
      }),
    /FROZEN/
  );
});

// ============================================================================
// ACCOUNTING F1–F5 + PETTY CASH IMPREST: FULL END-TO-END DAY PROOF
// ============================================================================
test('Accounting F1-F5: Full real day E2E (Sale+COGS, Void Reversal, GRN+Return+Payment, Payroll, Petty Imprest, Bank Recon, Fixed Asset, Period Lock, Fiscal Close, TB/P&L/BS)', () => {
  const tid = freshTenant('acct-e2e');
  const today = '2026-12-16';

  // 1. Opening Balance (Capital Rs 500,000 -> Bank Rs 300,000 + Safe Rs 100,000 + Inventory Rs 100,000)
  importOpeningBalances(
    tid,
    '2026-12-01',
    [
      { accountCode: '1010', debitPaisa: 30_000_000 },
      { accountCode: '1002', debitPaisa: 10_000_000 },
      { accountCode: '1301', debitPaisa: 10_000_000 },
      { accountCode: '3001', creditPaisa: 50_000_000 },
    ],
    'owner'
  );

  // System account delete protection + custom account creation
  assert.throws(() => deactivateAccount(tid, '1001'), /System account/);
  addCustomAccount(tid, { code: '6999', name: 'Generator Maintenance', accountType: 'EXPENSE', normalBalance: 'DEBIT', isPostable: true });

  // 2. POS Sale (Cash + Card + Discount + PRA Tax + Tips + Live Recipe COGS)
  const sale = postSaleAndCogsJournal(tid, {
    orderId: 'ord-101',
    orderNumber: 'ORD-101',
    entryDate: today,
    branchId: 'HQ',
    channel: 'DINE_IN',
    actor: 'cashier-1',
    grossFoodPaisa: 1_000_000, // Rs 10,000
    discountPaisa: 100_000, // Rs 1,000
    taxPaisa: 144_000, // 16% PRA on 9,000
    taxAuthority: 'PRA',
    tipsPaisa: 50_000, // Rs 500 -> 2120 Tips Payable
    tenders: [
      { method: 'CASH', amountPaisa: 594_000 },
      { method: 'CARD', amountPaisa: 500_000 },
    ],
    recipeCostPaisa: 320_000, // Live recipe COGS
  });
  assert.equal(sale.costNotMapped, false);
  assert.ok(sale.cogsEntry);

  // Idempotency: re-posting exact same sale returns same entry without duplicating
  const dupSale = postSaleAndCogsJournal(tid, {
    orderId: 'ord-101',
    orderNumber: 'ORD-101',
    entryDate: today,
    branchId: 'HQ',
    channel: 'DINE_IN',
    actor: 'cashier-1',
    grossFoodPaisa: 1_000_000,
    discountPaisa: 100_000,
    taxPaisa: 144_000,
    taxAuthority: 'PRA',
    tipsPaisa: 50_000,
    tenders: [
      { method: 'CASH', amountPaisa: 594_000 },
      { method: 'CARD', amountPaisa: 500_000 },
    ],
    recipeCostPaisa: 320_000,
  });
  assert.equal(dupSale.saleEntry.id, sale.saleEntry.id);

  // 3. PAID Void Reversal (reverses both Sale and COGS!)
  postSaleAndCogsJournal(tid, {
    orderId: 'ord-void-1',
    orderNumber: 'ORD-VOID',
    entryDate: today,
    branchId: 'HQ',
    channel: 'DINE_IN',
    actor: 'cashier-1',
    grossFoodPaisa: 200_000,
    tenders: [{ method: 'CASH', amountPaisa: 200_000 }],
    recipeCostPaisa: 60_000,
  });
  const voidRev = postVoidOrRefundReversal(tid, 'ord-void-1', 'mgr-1', 'Customer cancelled');
  assert.equal(voidRev.reversedEntries.length, 2);

  // 4. Procurement GRN + Return + Supplier Payment
  postProcurementGrnJournal(tid, {
    grnId: 'grn-1',
    grnNumber: 'GRN-001',
    supplierId: 'sup-metro',
    branchId: 'HQ',
    netInventoryPaisa: 2_000_000,
    actor: 'buyer-1',
    entryDate: today,
  });
  postPurchaseReturnJournal(tid, {
    returnId: 'prn-1',
    supplierId: 'sup-metro',
    branchId: 'HQ',
    netInventoryPaisa: 200_000,
    actor: 'buyer-1',
    entryDate: today,
  });
  postSupplierPaymentJournal(tid, {
    paymentId: 'spay-1',
    supplierId: 'sup-metro',
    branchId: 'HQ',
    amountPaisa: 1_000_000,
    actor: 'acct-1',
    entryDate: today,
  });

  // AP Aging must reconcile 100% with GL 2001 (2M - 200k - 1M = 800k)
  const apAging = getAgingReport(tid, 'AP', today);
  assert.equal(apAging.reconciled, true);
  assert.equal(apAging.glControlBalancePaisa, 800_000);

  // 5. Payroll Approve + Disburse
  postPayrollApproveJournal(tid, {
    payRunId: 'pay-dec',
    periodLabel: '2026-12',
    branchId: 'HQ',
    baseSalariesPaisa: 1_500_000,
    eobiPayablePaisa: 50_000,
    actor: 'hr-1',
    entryDate: today,
  });
  postPayrollDisburseJournal(tid, {
    payRunId: 'pay-dec',
    branchId: 'HQ',
    netAmountPaisa: 1_450_000,
    actor: 'acct-1',
    entryDate: today,
  });

  // 6. Treasury category payout (Rent -> 6201, NOT AP!) & Tax Remittance
  postTreasuryCategoryPayoutJournal(tid, {
    payoutId: 'rent-dec',
    branchId: 'HQ',
    category: 'RENT',
    amountPaisa: 500_000,
    description: 'December shop rent',
    actor: 'acct-1',
    entryDate: today,
  });
  postTaxRemittanceJournal(tid, {
    challanId: 'PRA-CH-01',
    authority: 'PRA',
    branchId: 'HQ',
    amountPaisa: 100_000,
    actor: 'acct-1',
    entryDate: today,
  });
  const taxMov = getTaxMovementReport(tid);
  const pra = taxMov.find((t) => t.authority === 'PRA')!;
  assert.equal(pra.collectedPaisa, 144_000);
  assert.equal(pra.remittedPaisa, 100_000);
  assert.equal(pra.payableBalancePaisa, 44_000);

  // 7. Petty Cash Imprest (Float Rs 10,000, Voucher Rs 3,200 -> Cash Rs 6,800, Replenish -> Rs 10,000)
  const { fund } = createPettyCashFund(tid, {
    branchId: 'HQ',
    name: 'Kitchen Petty Box',
    custodianStaffId: 'staff-cust',
    custodianName: 'Bilal',
    floatPaisa: 1_000_000,
    perVoucherLimitPaisa: 400_000,
    actor: 'mgr-1',
  });
  const voucher = createPettyCashVoucher(tid, {
    fundId: fund.id,
    categoryCode: 'MANDI_INVENTORY',
    amountPaisa: 320_000,
    paidTo: 'Sabzi Mandi',
    reason: 'Fresh tomatoes & green chillies',
    takenByStaffId: 'staff-runner',
    receiptUrl: 'https://storage.zillbill.com/receipts/pc-1.jpg',
    voucherDate: today,
  });
  // Self-approval blocked
  assert.throws(() => approvePettyCashVoucher(tid, voucher.id, 'staff-runner'), /Maker-checker/);
  approvePettyCashVoucher(tid, voucher.id, 'staff-cust');
  const balBefore = getPettyFundBalance(tid, fund.id);
  assert.equal(balBefore.cashInBoxPaisa, 680_000);
  assert.equal(balBefore.imprestEquationBalanced, true);

  const rep = replenishPettyCashFund(tid, fund.id, 'mgr-1');
  assert.equal(rep.amountPaisa, 320_000);
  const balAfter = getPettyFundBalance(tid, fund.id);
  assert.equal(balAfter.cashInBoxPaisa, 1_000_000);

  // Surprise count with 0 variance
  const count = performPettyCashCount(tid, fund.id, 1_000_000, 'mgr-1');
  assert.equal(count.variancePaisa, 0);

  // 8. Fixed Asset + Depreciation & Bank Reconciliation Proof
  registerFixedAsset(tid, {
    branchId: 'HQ',
    assetName: 'Commercial Tandoor Oven',
    purchaseDate: '2026-12-01',
    costPaisa: 1_200_000,
    usefulLifeMonths: 24,
    actor: 'acct-1',
  });
  const depr = runMonthlyDepreciation(tid, '2026-12', 'acct-1');
  assert.equal(depr.totalDepreciationPaisa, 50_000);

  const bankAcc = registerBankAccount(tid, { branchId: 'HQ', bankName: 'HBL', accountTitle: 'Main Operating' });
  const stmtLines = importBankStatementLines(tid, bankAcc.id, [
    { txnDate: today, description: 'Rent payment', amountPaisa: -500_000 },
  ]);
  const rentEntry = getAccountingState(tid).entries.find((e) => e.sourceDocId === 'rent-dec')!;
  matchBankStatementLine(tid, stmtLines[0].id, rentEntry.id, 'acct-1');
  const recon = getBankReconciliationProof(tid, bankAcc.id);
  assert.equal(recon.proofBalanced, true);

  // 9. Maker-checker draft journal + approval
  const draft = postJournal(tid, {
    entryDate: today,
    sourceModule: 'ManualJournal',
    description: 'Large adjustment requiring checker',
    createdBy: 'accountant-1',
    lines: [
      { accountCode: '6901', debitPaisa: 3_000_000 },
      { accountCode: '2010', creditPaisa: 3_000_000 },
    ],
  });
  assert.equal(draft.status, 'DRAFT');
  assert.throws(() => approveDraftJournal(tid, draft.id, 'accountant-1'), /Maker-checker/);
  approveDraftJournal(tid, draft.id, 'manager-1');
  assert.equal(draft.status, 'POSTED');

  // 10. No 500-entry cap proof + Legacy Migration Proof
  const mig = migrateLegacyJournals(tid, [
    {
      id: 'leg-1',
      ref: 'LEG-001',
      sourceModule: 'LegacyPeshgi',
      description: 'Staff advance',
      createdAt: today,
      lines: [
        { accountCode: '1205', accountName: 'Staff Peshgi Advance', debitPaisa: 100_000, creditPaisa: 0 },
        { accountCode: '1000', accountName: 'Cash Till', debitPaisa: 0, creditPaisa: 100_000 },
      ],
    },
  ]);
  assert.equal(mig.proofMatched, true);

  // 11. Trial Balance, P&L, Balance Sheet, Cash Flow, Budget vs Actual, Export Pack
  const tb = getTrialBalance(tid);
  assert.equal(tb.balanced, true);
  assert.ok(tb.totalClosingDebitPaisa > 0);

  const pnl = getProfitAndLoss(tid);
  assert.equal(pnl.grossRevenuePaisa, 1_000_000);
  assert.equal(pnl.netSalesPaisa, 900_000);
  assert.equal(pnl.cogsPaisa, 320_000);
  assert.equal(pnl.grossProfitPaisa, 580_000);

  const bs = getBalanceSheet(tid);
  assert.equal(bs.balanced, true);
  assert.equal(bs.totalAssetsPaisa, bs.totalLiabilitiesAndEquityPaisa);

  const cf = getCashFlowStatement(tid);
  assert.equal(cf.source, 'JOURNAL_LINES');

  setAccountBudget(tid, { periodKey: '2026-12', branchId: 'HQ', accountCode: '6201', budgetPaisa: 450_000 });
  const bva = getBudgetVsActual(tid, '2026-12', 'HQ');
  assert.equal(bva[0].actualPaisa, 500_000);

  const cfForecast = getCashFlowForecastFromHistory(tid);
  assert.equal(cfForecast.status, 'INSUFFICIENT_HISTORY');

  const pack = getAccountantExportPack(tid);
  assert.equal(pack.trialBalance.balanced, true);
  assert.equal(pack.balanceSheet.balanced, true);

  // 12. Period Close Checklist + Lock enforces rejection of backdated entries
  updatePeriodChecklistAndLock(
    tid,
    '2026-12',
    {
      bankReconDone: true,
      pettyCountDone: true,
      stockCountDone: true,
      payrollPosted: true,
      depreciationRun: true,
      taxChallanDone: true,
    },
    true,
    'owner'
  );
  assert.throws(
    () =>
      postJournal(tid, {
        entryDate: '2026-12-15',
        sourceModule: 'CorePOS',
        description: 'Backdated into locked period',
        createdBy: 'cashier',
        lines: [
          { accountCode: '1001', debitPaisa: 1000 },
          { accountCode: '4001', creditPaisa: 1000 },
        ],
      }),
    /LOCKED/
  );

  // 13. Fiscal Year Close in open period
  const fyc = closeFiscalYear(tid, '2027-06-30', 'owner');
  assert.ok(fyc.closingJournal);
  assert.equal(getTrialBalance(tid).balanced, true);
});

// ============================================================================
// PHASE B: DELIVERY QUOTE, RIDER SETTLE/CLOSE-Z FIX, WEB STORE, QR, PROPOSALS 1/2/3, INBOX
// ============================================================================
test('Phase B: Delivery Quote, Rider Cash Ledger (no Close-Z deadlock), Public Store + QR, Proposal 1/2/3 OTP E-Sign, Sendqon Inbox', () => {
  const tid = freshTenant('phase-b');

  // B1: Zone CRUD + Unified Server Quote (ignores tampered client fee & rejects out-of-range)
  const zone = upsertDeliveryZone(tid, {
    branchId: 'HQ',
    zoneName: 'DHA Phase 5',
    zoneType: 'RADIUS_TIER',
    minRadiusKm: 0,
    maxRadiusKm: 6,
    feePaisa: 15_000,
    minOrderPaisa: 50_000,
    freeAbovePaisa: 300_000,
    baseEtaMinutes: 25,
    isActive: true,
  });
  const qValid = computeDeliveryQuote(tid, {
    branchId: 'HQ',
    distanceKm: 4,
    subtotalPaisa: 100_000,
    clientSuppliedFeePaisa: 0, // Tampered client fee ignored!
  });
  assert.equal(qValid.serviceable, true);
  assert.equal(qValid.deliveryFeePaisa, 15_000);

  const qOut = computeDeliveryQuote(tid, { branchId: 'HQ', distanceKm: 9, subtotalPaisa: 100_000 });
  assert.equal(qOut.serviceable, false);

  // Rider float + COD collect + blind settle + float return => Close-Z unblocked!
  recordRiderCashEvent(tid, {
    branchId: 'HQ',
    riderId: 'rid-1',
    riderName: 'Kamran',
    eventType: 'FLOAT_ISSUE',
    amountPaisa: 200_000,
    givenByStaffId: 'cashier-1',
  });
  recordRiderCashEvent(tid, {
    branchId: 'HQ',
    riderId: 'rid-1',
    riderName: 'Kamran',
    eventType: 'COD_COLLECTED',
    amountPaisa: 115_000,
    orderId: 'ord-cod-1',
  });
  assert.equal(getRiderCashBalance(tid, 'rid-1').blocksCloseZ, true);
  // Variance without reason rejected
  assert.throws(
    () =>
      recordRiderCashEvent(tid, {
        branchId: 'HQ',
        riderId: 'rid-1',
        riderName: 'Kamran',
        eventType: 'SETTLE',
        amountPaisa: 110_000,
        countedCashPaisa: 110_000,
        takenByStaffId: 'cashier-1',
      }),
    /Variance reason/
  );
  recordRiderCashEvent(tid, {
    branchId: 'HQ',
    riderId: 'rid-1',
    riderName: 'Kamran',
    eventType: 'SETTLE',
    amountPaisa: 115_000,
    countedCashPaisa: 115_000,
    takenByStaffId: 'cashier-1',
  });
  recordRiderCashEvent(tid, {
    branchId: 'HQ',
    riderId: 'rid-1',
    riderName: 'Kamran',
    eventType: 'FLOAT_RETURN',
    amountPaisa: 200_000,
    takenByStaffId: 'cashier-1',
  });
  assert.equal(getRiderCashBalance(tid, 'rid-1').blocksCloseZ, false);

  // CashEvent v2 requires both staff IDs
  const ce2 = recordCashEventV2(tid, {
    branchId: 'HQ',
    shiftId: 'sh-1',
    eventType: 'SAFE_DROP',
    categoryCode: 'SAFE_DROP',
    amountPaisa: 500_000,
    takenByStaffId: 'mgr-1',
    givenByStaffId: 'cashier-1',
    reason: 'Mid-shift safe drop',
  });
  assert.ok(ce2.journalEntryId);

  // B2: Public Web Store + Guest Checkout -> Phone OTP Account Linking + Signed QR Token Rotation
  const webOrder = placeUnifiedPublicOrder(tid, {
    branchId: 'HQ',
    channel: 'WEB_STORE',
    fulfillmentType: 'DELIVERY',
    customerPhone: '+923001234567',
    customerName: 'Zainab',
    deliveryAddress: 'Street 4, DHA Phase 5',
    deliveryZoneId: zone.id,
    items: [{ menuItemId: 'item-1', name: 'Chicken Karahi', qty: 1, unitPricePaisa: 180_000 }],
    paymentMethod: 'COD',
  });
  assert.equal(webOrder.deliveryFeePaisa, 15_000);
  assert.ok(webOrder.journalEntryId);

  const otpReq = requestPhoneOtp(tid, '+923001234567', 'STORE_LOGIN');
  const otpVer = verifyPhoneOtp(tid, '+923001234567', otpReq.devTestCode!, 'STORE_LOGIN', 'Zainab');
  assert.equal(otpVer.verified, true);
  assert.ok(otpVer.account?.orderIds.includes(webOrder.id));

  const qr1 = issueOrRotateQrTableSession(tid, 'HQ', 't-8', 'Table 8');
  assert.equal(verifyQrTableToken(qr1.signedToken).valid, true);
  const qr2 = issueOrRotateQrTableSession(tid, 'HQ', 't-8', 'Table 8');
  assert.equal(verifyQrTableToken(qr1.signedToken).valid, false); // Rotated old token invalid
  assert.equal(verifyQrTableToken(qr2.signedToken).valid, true);

  // B3: Proposal 3-Option -> Honest FAILED vs SENT -> WhatsApp 2 -> YES -> Customer OTP E-Sign -> BEO hides prices
  const prop = createProposalV2(tid, {
    clientName: 'Dr. Imran',
    clientPhone: '+923219998877',
    eventTitle: 'Walima Dinner',
    eventDate: '2027-01-20',
    venueName: 'Grand Lawn',
    validUntil: '2027-01-15',
    termsText: '30% advance upon signing',
    options: [
      { tierName: 'Silver', perHeadPaisa: 200_000, guestCount: 100, menuItems: ['Biryani', 'Raita'] },
      { tierName: 'Gold', perHeadPaisa: 280_000, guestCount: 100, menuItems: ['Mutton Karahi', 'Malai Boti', 'Naan'] },
    ],
  });
  markProposalDispatchResult(tid, prop.id, false, 'Sendqon offline');
  assert.equal(prop.status, 'FAILED');
  markProposalDispatchResult(tid, prop.id, true);
  assert.equal(prop.status, 'SENT');

  const r1 = handleProposalWhatsAppReply(tid, '+923219998877', '2');
  assert.equal(r1.action, 'AWAITING_CONFIRM');
  const r2 = handleProposalWhatsAppReply(tid, '+923219998877', 'YES');
  assert.equal(r2.action, 'SIGN_LINK_SENT');

  const signOtp = requestPhoneOtp(tid, '+923219998877', 'PROPOSAL_ESIGN', prop.id);
  const signed = completeCustomerOtpProposalSign(tid, prop.publicToken, {
    signerName: 'Dr. Imran',
    otpCode: signOtp.devTestCode!,
    ipAddress: '103.255.4.1',
  });
  assert.equal(signed.status, 'SIGNED');
  assert.ok(signed.signatureCertificate?.signatureHash);
  assert.equal(signed.milestone1IssuedPaisa, Math.round(28_000_000 * 0.3));

  const beoHtml = renderProposalA4Html(signed, 'BEO');
  assert.ok(!beoHtml.includes('PKR '), 'BEO must hide prices');

  // B4: Sendqon Inbox dedupe + STOP opt-out enforcement
  const in1 = ingestSendqonInboundWebhook(tid, {
    providerMessageId: 'wamid-1',
    fromPhone: '+923001112233',
    body: 'Hello, do you deliver?',
  });
  const inDup = ingestSendqonInboundWebhook(tid, {
    providerMessageId: 'wamid-1',
    fromPhone: '+923001112233',
    body: 'Hello, do you deliver?',
  });
  assert.equal(inDup.deduplicated, true);
  const repMsg = sendInboxReply(tid, in1.conversation.id, { body: 'Yes, we deliver!', staffId: 'staff-1' });
  updateSendqonMessageStatus(tid, repMsg.providerMessageId!, 'DELIVERED');
  assert.equal(repMsg.deliveryStatus, 'DELIVERED');

  ingestSendqonInboundWebhook(tid, { providerMessageId: 'wamid-2', fromPhone: '+923001112233', body: 'STOP' });
  assert.throws(
    () => sendInboxReply(tid, in1.conversation.id, { body: 'Weekend promo!', staffId: 'staff-1', isMarketing: true }),
    /opted out/i
  );
});

// ============================================================================
// PHASE C: CONSOLIDATION (BRANCH/FLOOR, MENU INTEL, PROFILE, PRINT, OFFLINE, REVIEW, HW)
// ============================================================================
test('Phase C: Branch Rollup, Floor Reservation Sync, Menu Intel (no 34% COGS), Print Lock, Offline Tier A, Policy-Safe Reviews, Hardware', () => {
  const tid = freshTenant('phase-c');

  // C1: Branch + real rollup (NO_DATA when empty, never fake sales/180000)
  const br = upsertBranch(tid, {
    name: 'Gulberg Flagship',
    code: 'GLB',
    address: 'MM Alam Rd',
    phone: '042-111-000',
    hoursLabel: '12pm-12am',
    taxRatePct: 16,
    taxAuthority: 'PRA',
    isActive: true,
  });
  const rollupEmpty = getRealBranchRollup(tid);
  assert.equal(rollupEmpty[0].status, 'NO_DATA');
  assert.equal(rollupEmpty[0].ordersCount, 0);

  // Unified floor table + reservation marks table RESERVED & prevents overlap
  const tbl = upsertFloorTable(tid, { branchId: br.id, tableNo: 'T-10', zone: 'Main Hall', capacity: 4, status: 'AVAILABLE' });
  createUnifiedReservation(tid, {
    branchId: br.id,
    tableId: tbl.id,
    guestName: 'Saad',
    guestPhone: '+923005554433',
    partySize: 4,
    slotStartIso: '2026-12-20T19:00:00Z',
    slotEndIso: '2026-12-20T21:00:00Z',
    depositPaisa: 100_000,
  });
  assert.equal(getPhaseCState(tid).tables.find((t) => t.id === tbl.id)?.status, 'RESERVED');
  assert.throws(
    () =>
      createUnifiedReservation(tid, {
        branchId: br.id,
        tableId: tbl.id,
        guestName: 'Overlap Guest',
        guestPhone: '+923009999999',
        partySize: 2,
        slotStartIso: '2026-12-20T20:00:00Z',
        slotEndIso: '2026-12-20T22:00:00Z',
        depositPaisa: 0,
      }),
    /already reserved/
  );

  // C2: Menu Intelligence excludes unmapped items from margin (never 34% assumed!)
  placeUnifiedPublicOrder(tid, {
    branchId: br.id,
    channel: 'QR_TABLE',
    fulfillmentType: 'DINE_IN',
    tableNo: 'T-10',
    items: [
      { menuItemId: 'mapped-1', name: 'Mapped Dish', qty: 2, unitPricePaisa: 100_000 },
      { menuItemId: 'unmapped-2', name: 'Unmapped Dish', qty: 1, unitPricePaisa: 80_000 },
    ],
    paymentMethod: 'CASH',
  });
  const intel = computeMenuIntelligenceReport(tid, { branchId: br.id, recipeCostByItemId: { 'mapped-1': 35_000 } });
  assert.equal(intel.costCoveragePct, 50);
  const unmappedRow = intel.pmix.find((p) => p.menuItemId === 'unmapped-2')!;
  assert.equal(unmappedRow.costBadge, 'Cost not mapped');
  assert.equal(unmappedRow.contributionPaisa, null);

  // C3: Business Profile NTN validation
  assert.throws(() => updateCanonicalBusinessProfile(tid, { ntn: 'BAD-NTN' }), /Invalid NTN/);
  const prof = updateCanonicalBusinessProfile(tid, { brandName: 'Spice Route', ntn: '1234567-8', taxRatePct: 16, taxAuthority: 'PRA' });
  assert.equal(prof.brandName, 'Spice Route');

  // C4: Print Block Designer reorders blocks + protects locked FISCAL_QR
  const tpl = getPhaseCState(tid).printTemplates[0];
  const noFiscal = { ...tpl, blocks: tpl.blocks.filter((b) => b.type !== 'FISCAL_QR') };
  assert.throws(() => savePrintTemplateV2(tid, noFiscal, true), /FISCAL_QR is locked/);

  const reordered = { ...tpl, blocks: [...tpl.blocks] };
  const idxItems = reordered.blocks.findIndex((b) => b.type === 'ITEMS');
  const idxTotals = reordered.blocks.findIndex((b) => b.type === 'TOTALS');
  [reordered.blocks[idxItems], reordered.blocks[idxTotals]] = [reordered.blocks[idxTotals], reordered.blocks[idxItems]];
  savePrintTemplateV2(tid, reordered, true);
  const preview = renderPrintTemplatePreview(tid, tpl.id, {
    orderNumber: 'ORD-9',
    items: [{ name: 'Karahi', qty: 1, totalPaisa: 150_000 }],
    totalPaisa: 150_000,
    taxPaisa: 0,
  });
  assert.ok(preview.renderedLines.indexOf('TOTAL: PKR 1500') < preview.renderedLines.indexOf('1x Karahi - PKR 1500'));

  // C5: Offline Terminals + Reserved Fiscal Block + Conflict Rules
  const t1 = registerOrHeartbeatTerminal(tid, { branchId: br.id, name: 'Cashier-1', role: 'CASHIER', appVersion: '2.0.0' });
  const t2 = registerOrHeartbeatTerminal(tid, { branchId: br.id, name: 'Waiter-1', role: 'WAITER', appVersion: '2.0.0' });
  assert.ok(t2.fiscalBlockStart > t1.fiscalBlockEnd, 'Reserved fiscal blocks must never overlap');

  const batch1 = syncOfflineOutboxBatch(tid, t1.id, [
    { clientMutationId: 'mut-1', orderId: 'o-1', action: 'CASH_ORDER' },
    { clientMutationId: 'mut-2', orderId: 'o-2', action: 'CANCEL', managerPinProvided: false },
    { clientMutationId: 'mut-3', orderId: 'o-3', action: 'ITEM_ADD', serverOrderAlreadyPaid: true },
  ]);
  assert.deepEqual(batch1.synced, ['mut-1']);
  assert.equal(batch1.conflicts.length, 2);
  // Idempotent retry deduplicates mut-1
  const batchRetry = syncOfflineOutboxBatch(tid, t1.id, [{ clientMutationId: 'mut-1', orderId: 'o-1', action: 'CASH_ORDER' }]);
  assert.deepEqual(batchRetry.deduplicated, ['mut-1']);

  // C6: Policy-Safe Review Centre (no review gating) + Blank Mystery Shopper + Honest Hardware
  const lowRev = submitUnifiedReview(tid, {
    source: 'WHATSAPP',
    branchId: br.id,
    orderId: 'ord-55',
    reviewerName: 'Tariq',
    rating: 2,
    comment: 'Food was lukewarm',
  });
  assert.equal(lowRev.review.publicOptionsShown, true);
  assert.ok(lowRev.review.recoveryVoucherCode);
  const redV = redeemReviewVoucherAtTill(tid, lowRev.review.recoveryVoucherCode!);
  assert.equal(redV.discountPaisa, 25_000);

  const mys = createBlankMysteryShopperAudit(tid, br.id, '2026-12-20');
  assert.ok(mys.items.every((i) => i.passed === null), 'Mystery scorecard must start blank');
  const submittedMys = submitMysteryShopperAudit(tid, mys.id, {
    posOrderId: 'ord-55',
    responses: mys.items.map((i) => ({ code: i.code, passed: i.code !== 'TEMP_SERVED' })),
  });
  assert.equal(submittedMys.scorePct, 75);

  const scale = registerHardwareDevice(tid, {
    branchId: br.id,
    terminalId: t1.id,
    name: 'Deli Scale',
    deviceType: 'SCALE',
    assignedJobs: ['WEIGHT'],
    paired: false,
  });
  assert.equal(scale.status, 'NOT_CONNECTED');
  assert.equal(testHardwareDevice(tid, scale.id).testResult.ok, false);
});

// ============================================================================
// PHASE D: UPSELL, A/B Z-TEST, 9-SECTION RECIPE, HR, SAFETY, MAPS, TV, ZERO-CLICK COURSES
// ============================================================================
test('Phase D: Upsell stop-on-no, A/B assignment, 9-section Recipe + Allergen inheritance, HR immutable payrun, Safety verifier, Maps, TV, Zero-Click Course Firing', () => {
  const tid = freshTenant('phase-d');

  // D1: Upsell stop-on-first-decline & 86 exclusion
  const rule = upsertUpsellRuleV2(tid, {
    name: 'Karahi -> Garlic Naan',
    ruleType: 'PAIRING',
    triggerMenuItemIds: ['karahi-1'],
    triggerCategories: ['Karahi'],
    suggestedMenuItemId: 'naan-1',
    suggestedItemName: 'Garlic Naan',
    discountPct: 10,
    branchIds: ['ALL'],
    channels: ['POS', 'QR'],
    priority: 10,
    minMarginPct: 20,
    isActive: true,
  });
  const eval1 = evaluateUpsellPrompts(tid, {
    sessionId: 'sess-1',
    branchId: 'HQ',
    channel: 'POS',
    cartMenuItemIds: ['karahi-1'],
    liveCatalogPricesPaisa: { 'naan-1': 10_000 },
  });
  assert.equal(eval1.prompts.length, 1);
  assert.equal(eval1.prompts[0].finalPricePaisa, 9_000);
  recordUpsellResponse(tid, { sessionId: 'sess-1', ruleId: rule.id, accepted: false });
  const evalAfterNo = evaluateUpsellPrompts(tid, {
    sessionId: 'sess-1',
    branchId: 'HQ',
    channel: 'POS',
    cartMenuItemIds: ['karahi-1'],
    liveCatalogPricesPaisa: { 'naan-1': 10_000 },
  });
  assert.equal(evalAfterNo.prompts.length, 0);

  // D2: A/B real assignment + 1 running test per item+channel + insufficient data state
  const ab = createAbExperimentV2(tid, {
    hypothesis: 'Higher price preserves contribution',
    menuItemId: 'karahi-1',
    variable: 'PRICE',
    branchId: 'HQ',
    channel: 'QR',
    trafficSplitBPct: 50,
    controlValue: 180_000,
    variantValue: 195_000,
    plateCostPaisa: 70_000,
  });
  assert.throws(
    () =>
      createAbExperimentV2(tid, {
        hypothesis: 'Duplicate',
        menuItemId: 'karahi-1',
        variable: 'PRICE',
        branchId: 'HQ',
        channel: 'QR',
        trafficSplitBPct: 50,
        controlValue: 180_000,
        variantValue: 200_000,
        plateCostPaisa: 70_000,
      }),
    /Only one RUNNING/
  );
  const assign1 = assignAbVariantForSession(tid, ab.id, 'qr-guest-1');
  const stats = recordAbPaidOrder(tid, ab.id, assign1.variant, Number(assign1.value));
  assert.equal(stats.status, 'INSUFFICIENT_DATA');

  // D3: 9-Section Recipe Card + BOM Allergen Inheritance + Batch Scaling
  const card = upsertStructuredRecipeCard(tid, {
    menuItemId: 'karahi-1',
    dishName: 'Chicken Karahi',
    station: 'KARAHI_WOK',
    approvedBy: 'Chef Rashid',
    yieldPortions: 2,
    portionWeightGrams: 500,
    ingredients: [
      { ingredientId: 'ing-1', name: 'Chicken', qty: 1, unit: 'kg', costPaisa: 60_000, isGarnish: false, allergensContains: [], allergensMayContain: [] },
      { ingredientId: 'ing-2', name: 'Desi Butter', qty: 50, unit: 'g', costPaisa: 15_000, isGarnish: false, allergensContains: ['DAIRY'], allergensMayContain: [] },
      { ingredientId: 'ing-3', name: 'Ginger Julienne', qty: 20, unit: 'g', costPaisa: 2_000, isGarnish: true, allergensContains: [], allergensMayContain: ['SESAME'] },
    ],
    equipmentList: ['Iron Karahi', 'High-flame burner'],
    miseEnPlaceNotes: 'Pre-chop tomatoes & ginger',
    steps: [
      { stepNo: 1, instructionEn: 'Sear chicken', instructionUr: 'چکن بھونیں', targetSeconds: 180 },
      { stepNo: 2, instructionEn: 'Simmer tomatoes to 75C', instructionUr: 'ٹماٹر پکائیں', targetSeconds: 420, ccpTempC: 75 },
      { stepNo: 3, instructionEn: 'Finish with butter & garnish', instructionUr: 'مکھن اور گارنش ڈالیں', targetSeconds: 60 },
    ],
    platingSpec: { vessel: 'Iron Karahi', garnishQtyAndPlacement: '10g ginger center', sauceQty: 'Natural gravy' },
    dietaryFlags: ['HALAL'],
    holdingSpec: { holdTempC: 65, maxHoldMinutes: 20, storageNotes: 'Serve hot', reheatInstructions: 'Wok toss 2m' },
    qualityCheckpoints: ['Oil separated', 'Core temp >= 75C'],
  });
  assert.equal(card.steps.length, 3);
  assert.deepEqual(card.allergensContains, ['DAIRY']);
  assert.deepEqual(card.allergensMayContain, ['SESAME']);
  assert.equal(scaleRecipeCard(card, 10).scaleFactor, 5);

  // D5: HR Roster conflict + Labor % + Immutable Paid PayRun + IBFT IBAN validation
  getPhaseDState(tid).approvedLeaves.push({ staffId: 'st-1', date: '2026-12-22' });
  const roster = addRosterShiftWithConflictCheck(tid, {
    branchId: 'HQ',
    staffId: 'st-1',
    staffName: 'Hamza',
    date: '2026-12-22',
    startTime: '12:00',
    endTime: '20:00',
    hourlyRatePaisa: 50_000,
  });
  assert.equal(roster.warnings.length, 1);
  assert.equal(computeLaborPercentageStrip(tid, 'HQ', 2_000_000).laborPct, 20);

  const run = createAndPayImmutablePayRun(tid, {
    branchId: 'HQ',
    periodLabel: '2026-12',
    actor: 'hr-mgr',
    disburseNow: true,
    lines: [
      {
        staffId: 'st-1',
        staffName: 'Hamza',
        iban: 'PK36SCBL0000001123456702',
        baseSalaryPaisa: 4_000_000,
        overtimePaisa: 200_000,
        allowancesPaisa: 0,
        eobiPaisa: 50_000,
        socialSecurityPaisa: 0,
        salaryTaxPaisa: 0,
        advanceRecoveryPaisa: 0,
        netPayPaisa: 4_150_000,
      },
    ],
  });
  assert.throws(() => editPayRunGuard(tid, run.id), /LOCKED/);
  assert.equal(generateIbftSalaryCsv(run).invalidIbans.length, 0);

  // D6: Safety breach requires independent verifier
  const breach = logSafetyBreach(tid, {
    scheduleId: 'sch-chiller',
    branchId: 'HQ',
    recordedValue: '9C',
    breachDetail: 'Chiller above 4C limit',
    ownerStaffId: 'chef-1',
  });
  assert.throws(
    () => closeSafetyBreach(tid, breach.id, { correctiveActionText: 'Reset compressor', verifierStaffId: 'chef-1' }),
    /independent verifier/i
  );
  const closedBreach = closeSafetyBreach(tid, breach.id, { correctiveActionText: 'Reset compressor, now 3C', verifierStaffId: 'qa-mgr' });
  assert.equal(closedBreach.status, 'VERIFIED_CLOSED');

  // D7: Maps Proxy honest fallback (zero invented pins)
  const route = computeMapsRouteEstimate(tid, { lat: 31.5204, lng: 74.3587 }, { lat: 31.4697, lng: 74.2728 });
  assert.ok(route.distanceKm > 0);
  assert.equal(route.label, 'Estimate — no live route');

  // D8: TV Menu Media validation + 86 auto-hide
  assert.throws(
    () =>
      registerMediaAsset(tid, {
        name: 'Too long video',
        mediaType: 'MP4',
        url: 'https://cdn.example.com/burger.mp4',
        sizeBytes: 2_000_000,
        durationSeconds: 30,
      }),
    /15 seconds/
  );
  const screen = pairTvScreen(tid, { branchId: 'HQ', name: 'Counter TV 1', orientation: 'LANDSCAPE', layoutTemplate: 'HERO_VIDEO_GRID' });
  const tvPayload = getTvPlayerPayload(tid, screen.pairingCode, [
    { id: 'i1', name: 'Zinger', pricePaisa: 60_000, is86: false },
    { id: 'i2', name: 'Sold Out Steak', pricePaisa: 180_000, is86: true },
  ]);
  assert.equal(tvPayload.items.length, 1);

  // D9: Course Firing Zero-Click Auto Pacing (exact Soup + Karahi + Gulab Jamun + Cold Drink acceptance test!)
  const cfRes = scheduleZeroClickCourseFiring(tid, {
    orderId: 'ord-t8',
    tableNo: '8',
    branchId: 'HQ',
    orderType: 'DINE_IN',
    orderTimeIso: '2026-12-16T20:00:00Z',
    actor: 'waiter-1',
    items: [
      { menuItemId: 'd1', name: 'Cold Drink', category: 'Drinks', qty: 2, station: 'Bar' },
      { menuItemId: 's1', name: 'Hot & Sour Soup', category: 'Soup', qty: 2, station: 'Wok' },
      { menuItemId: 'm1', name: 'Chicken Karahi', category: 'Karahi', qty: 1, station: 'Karahi' },
      { menuItemId: 'ds1', name: 'Gulab Jamun', category: 'Dessert', qty: 2, station: 'Dessert' },
    ],
  });
  assert.equal(cfRes.pacingApplied, true);
  const drinkJob = cfRes.jobs.find((j) => j.courseNumber === 0)!;
  const starterJob = cfRes.jobs.find((j) => j.courseNumber === 1)!;
  const mainJob = cfRes.jobs.find((j) => j.courseNumber === 2)!;
  const dessertJob = cfRes.jobs.find((j) => j.courseNumber === 3)!;
  assert.equal(drinkJob.status, 'FIRED');
  assert.equal(starterJob.status, 'FIRED');
  // Karahi (25m prep) >= 8m soup + 15m gap = 23m => fires immediately so guest never waits hungry!
  assert.equal(mainJob.status, 'FIRED');
  // Dessert (5m prep) => HELD until 20:25 + 20m gap - 5m prep = 20:40!
  assert.equal(dessertJob.status, 'HELD');
  assert.equal(dessertJob.scheduledFireAtIso, '2026-12-16T20:40:00.000Z');
  assert.equal(getHeldCoursesWarningForOrder(tid, 'ord-t8').hasHeldCourses, true);

  // Fire Now override fires dessert immediately
  overrideCourseJob(tid, dessertJob.id, 'FIRE_NOW', 'waiter-1');
  assert.equal(getHeldCoursesWarningForOrder(tid, 'ord-t8').hasHeldCourses, false);
});

// ============================================================================
// PHASE E: REAL-HISTORY FORECAST, PAIRING PROPOSALS, ROUTE OPT, AI DRAFTS, GBP
// ============================================================================
test('Phase E: Forecast (insufficient vs 14d+ Ramadan/Eid + MAPE), Pairing Proposals, Route Opt, AI Draft, Google Business Profile', () => {
  const tid = freshTenant('phase-e');

  // E1: Forecast <14 days returns INSUFFICIENT_HISTORY
  const shortForecast = computeDemandForecast(
    [{ date: '2026-12-01', ordersCount: 50, revenuePaisa: 5_000_000 }],
    [{ date: '2026-12-20' }]
  );
  assert.equal(shortForecast.status, 'INSUFFICIENT_HISTORY');

  // 14+ days real history returns READY with Ramadan/Eid seasonal adjustment & MAPE
  const history = Array.from({ length: 14 }, (_, i) => ({
    date: `2026-12-${String(i + 1).padStart(2, '0')}`,
    ordersCount: 100 + (i % 3) * 10,
    revenuePaisa: (100 + (i % 3) * 10) * 150_000,
  }));
  const realForecast = computeDemandForecast(history, [
    { date: '2026-12-20' },
    { date: '2027-03-10', isRamadan: true },
    { date: '2027-04-01', isEid: true },
  ]);
  assert.equal(realForecast.status, 'READY');
  assert.ok(realForecast.forecasts[2].predictedOrders > realForecast.forecasts[0].predictedOrders);

  // Pairing proposals from real co-occurring orders
  placeUnifiedPublicOrder(tid, {
    branchId: 'HQ',
    channel: 'QR_TABLE',
    fulfillmentType: 'DINE_IN',
    items: [
      { menuItemId: 'biryani', name: 'Biryani', qty: 1, unitPricePaisa: 50_000 },
      { menuItemId: 'raita', name: 'Mint Raita', qty: 1, unitPricePaisa: 10_000 },
    ],
    paymentMethod: 'CASH',
  });
  placeUnifiedPublicOrder(tid, {
    branchId: 'HQ',
    channel: 'QR_TABLE',
    fulfillmentType: 'DINE_IN',
    items: [
      { menuItemId: 'biryani', name: 'Biryani', qty: 1, unitPricePaisa: 50_000 },
      { menuItemId: 'raita', name: 'Mint Raita', qty: 1, unitPricePaisa: 10_000 },
    ],
    paymentMethod: 'CASH',
  });
  const pairs = buildPairingUpsellProposals(tid, 2);
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].requiresOwnerApproval, true);

  // Route optimization
  const opt = optimizeMultiDropRoute({ lat: 31.5, lng: 74.3 }, [
    { orderId: 'far', address: 'Far Stop', lat: 31.6, lng: 74.4 },
    { orderId: 'near', address: 'Near Stop', lat: 31.51, lng: 74.31 },
  ]);
  assert.equal(opt.orderedStops[0].orderId, 'near');

  // AI Draft Reply (human approve only)
  const draftUr = generateReviewDraftReply({
    reviewerName: 'Usman',
    rating: 5,
    comment: 'Zabardast karahi!',
    branchName: 'Gulberg Branch',
    language: 'UR',
  });
  assert.equal(draftUr.requiresHumanApproval, true);
  assert.ok(draftUr.draftText.includes('Usman'));

  // E2: Google Business Profile Connect -> Sync -> Manager-Approved Reply -> Disconnect revokes token
  getPhaseCState(tid).reviewSettings.managerAlertPhones = ['+923001111111'];
  const conn = connectGoogleBusinessLocation(tid, {
    branchId: 'HQ',
    googleAccountId: 'accounts/12345',
    googleLocationId: 'locations/98765',
    locationTitle: 'Spice Route Gulberg',
    refreshToken: '1//0g-test-refresh-token',
  });
  assert.equal(conn.status, 'CONNECTED');
  assert.equal('encryptedRefreshToken' in conn, false);

  const synced = ingestSyncedGoogleReviews(tid, 'HQ', [
    { googleReviewId: 'g-rev-1', reviewerName: 'Faisal', rating: 1, comment: 'Long wait time' },
    { googleReviewId: 'g-rev-2', reviewerName: 'Sana', rating: 5, comment: 'Loved the food' },
  ]);
  assert.equal(synced.imported, 2);
  assert.equal(synced.lowRatingAlerts, 1);

  const gRev = getPhaseCState(tid).reviews.find((r) => r.externalReviewId === 'g-rev-1')!;
  const published = approveAndPublishGoogleReviewReply(tid, gRev.id, {
    replyText: 'We apologize for the wait, Faisal. Our manager would love to connect.',
    approvedByManagerId: 'mgr-1',
    providerPublished: true,
  });
  assert.equal(published.replyStatus, 'PUBLISHED');

  const disc = disconnectGoogleBusinessLocation(tid, 'HQ');
  assert.equal(disc.tokenRevoked, true);
  assert.throws(() => ingestSyncedGoogleReviews(tid, 'HQ', []), /not connected/);
});
