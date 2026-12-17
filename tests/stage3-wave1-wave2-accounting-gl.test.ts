import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  addCustomAccount,
  approvePettyCashVoucher,
  closeFiscalYear,
  createCanonicalCoa,
  createPettyCashFund,
  createPettyCashVoucher,
  getAgingReport,
  getBalanceSheet,
  getCashFlowStatement,
  getPettyFundBalance,
  getProfitAndLoss,
  getTrialBalance,
  listGlPostingFailures,
  mapLegacyAccountCode,
  performPettyCashCount,
  postJournal,
  postJournalInTransaction,
  postPayrollApproveJournal,
  postPayrollDisburseJournal,
  postProcurementGrnJournal,
  postSaleAndCogsJournal,
  postSupplierPaymentJournal,
  postVoidOrRefundReversal,
  recordGlPostingFailure,
  replenishPettyCashFund,
  resolveGlPostingFailure,
  voidPettyCashVoucher,
} from '../server/services/accounting-gl-engine.ts';
import {
  verifySqlPostedLineImmutability,
  type GlPgClient,
} from '../server/services/accounting-gl-sql-repo.ts';
import {
  postCorporateInvoiceGl,
  postCorporateSettlementGl,
} from '../server/services/corporate-b2b.ts';

test('GL-1: Every accountCode emitted by server.ts maps to an active postable canonical COA account & DLQ captures failures', () => {
  const coa = createCanonicalCoa();
  const postableCodes = new Set(coa.filter((a) => a.isActive && a.isPostable).map((a) => a.code));

  const serverSrc = fs.readFileSync('server.ts', 'utf-8');
  const matches = Array.from(serverSrc.matchAll(/accountCode:\s*'([A-Z0-9-]+)'/g)).map((m) => m[1]);
  const uniqueCodes = Array.from(new Set(matches));
  assert.ok(uniqueCodes.length >= 20, `Expected >=20 account codes in server.ts, found ${uniqueCodes.length}`);

  for (const rawCode of uniqueCodes) {
    const mapped = mapLegacyAccountCode(rawCode);
    assert.ok(
      postableCodes.has(mapped),
      `Unmapped server.ts accountCode '${rawCode}' -> '${mapped}' not in active postable canonical COA`
    );
  }

  // GL-1 Dead-Letter Queue verification
  const tid = `gl1-dlq-${Date.now()}`;
  const rec = recordGlPostingFailure(tid, {
    ref: 'ORD-FAIL-1',
    sourceModule: 'CorePOS',
    sourceDocId: 'ord-fail-1',
    errorMessage: 'Period 2026-01 is LOCKED',
  });
  assert.equal(listGlPostingFailures(tid, true).length, 1);
  resolveGlPostingFailure(tid, rec.id, 'accountant-1', 'Reposted to open period');
  assert.equal(listGlPostingFailures(tid, true).length, 0);
  assert.equal(listGlPostingFailures(tid, false).length, 1);
});

test('GL-3: FIFO Due-Date AP/AR Aging clears 95-day-old bill cleanly without +X/-X bucket distortion', () => {
  const tid = `gl3-aging-${Date.now()}`;

  // Supplier bill of Rs 50,000 due 2026-08-01 (>90 days old as of 2026-12-15)
  postJournal(tid, {
    entryDate: '2026-07-15',
    ref: 'BILL-OLD-1',
    sourceModule: 'ProcurementAP',
    sourceDocId: 'bill-old-1',
    description: 'Old supplier bill',
    createdBy: 'Storekeeper',
    lines: [
      { accountCode: '1301', debitPaisa: 5_000_000, creditPaisa: 0 },
      {
        accountCode: '2001',
        debitPaisa: 0,
        creditPaisa: 5_000_000,
        partyType: 'SUPPLIER',
        partyId: 'sup-metro',
        invoiceId: 'INV-OLD-1',
        dueDate: '2026-08-01',
      },
    ],
  });

  // Verify before payment it sits in over90
  const beforePay = getAgingReport(tid, 'AP', '2026-12-15');
  assert.equal(beforePay.allocationMethod, 'FIFO_DUE_DATE');
  assert.equal(beforePay.parties.length, 1);
  assert.equal(beforePay.parties[0].over90, 5_000_000);
  assert.equal(beforePay.reconciled, true);

  // Pay Rs 50,000 on 2026-12-15 (without specifying invoiceId — FIFO must clear oldest!)
  postJournal(tid, {
    entryDate: '2026-12-15',
    ref: 'PAY-OLD-1',
    sourceModule: 'ProcurementAP',
    sourceDocId: 'pay-old-1',
    description: 'Settle old supplier bill',
    createdBy: 'Accountant',
    lines: [
      { accountCode: '2001', debitPaisa: 5_000_000, creditPaisa: 0, partyType: 'SUPPLIER', partyId: 'sup-metro' },
      { accountCode: '1010', debitPaisa: 0, creditPaisa: 5_000_000 },
    ],
  });

  const afterPay = getAgingReport(tid, 'AP', '2026-12-15');
  assert.equal(afterPay.parties.length, 0);
  assert.equal(afterPay.agingTotalPaisa, 0);
  assert.equal(afterPay.glControlBalancePaisa, 0);
  assert.equal(afterPay.reconciled, true);
});

test('GL-3: Cash Flow v2 includes custom bank account (1012 HBL Main), reconciles Opening + Net === Closing === BS Cash, and Petty Cash void + blank receipt checks work', () => {
  const tid = `gl3-cf-petty-${Date.now()}`;

  // Add custom bank account 1012 HBL Main
  addCustomAccount(tid, {
    code: '1012',
    name: 'HBL Main Operating Bank',
    accountType: 'ASSET',
    normalBalance: 'DEBIT',
    isPostable: true,
  });

  // Opening capital deposit before filter window
  postJournal(tid, {
    entryDate: '2026-11-30',
    ref: 'CAP-1',
    sourceModule: 'Equity',
    sourceDocId: 'cap-1',
    description: 'Owner capital into HBL Main',
    createdBy: 'Owner',
    lines: [
      { accountCode: '1012', debitPaisa: 20_000_000, creditPaisa: 0 },
      { accountCode: '3001', debitPaisa: 0, creditPaisa: 20_000_000 },
    ],
  });

  // Sale inside December window into 1012
  postJournal(tid, {
    entryDate: '2026-12-10',
    ref: 'SALE-HBL-1',
    sourceModule: 'POS',
    sourceDocId: 'sale-hbl-1',
    description: 'POS card settled into HBL Main',
    createdBy: 'Cashier',
    lines: [
      { accountCode: '1012', debitPaisa: 3_000_000, creditPaisa: 0 },
      { accountCode: '4001', debitPaisa: 0, creditPaisa: 3_000_000 },
    ],
  });

  const cf = getCashFlowStatement(tid, { fromDate: '2026-12-01', toDate: '2026-12-31' });
  assert.ok(cf.cashAccountCodes.includes('1012'), 'Custom bank 1012 must be included in Cash Flow');
  assert.equal(cf.openingCashPaisa, 20_000_000);
  assert.equal(cf.operatingCashFlowPaisa, 3_000_000);
  assert.equal(cf.netCashChangePaisa, 3_000_000);
  assert.equal(cf.closingCashPaisa, 23_000_000);
  assert.equal(cf.balanceSheetCashPaisa, 23_000_000);
  assert.equal(cf.reconciled, true);

  // Petty Cash: whitespace-only receipt must be rejected above Rs 500; void restores box cash
  const { fund } = createPettyCashFund(tid, {
    branchId: 'HQ',
    name: 'Front Desk Float',
    custodianStaffId: 'staff-1',
    custodianName: 'Bilal',
    floatPaisa: 1_000_000,
    fundedFromAccountCode: '1010',
    actor: 'Owner',
  });
  assert.throws(
    () =>
      createPettyCashVoucher(tid, {
        fundId: fund.id,
        categoryCode: 'KITCHEN_SUPPLIES',
        amountPaisa: 80_000,
        paidTo: 'Ice Vendor',
        reason: 'Ice bags',
        takenByStaffId: 'staff-1',
        receiptUrl: '   ',
      }),
    /Receipt photo\/URL is required/
  );

  const v = createPettyCashVoucher(tid, {
    fundId: fund.id,
    categoryCode: 'KITCHEN_SUPPLIES',
    amountPaisa: 80_000,
    paidTo: 'Ice Vendor',
    reason: 'Entered wrong amount',
    takenByStaffId: 'staff-1',
    receiptUrl: 'https://storage.local/rcpt-1.jpg',
  });
  approvePettyCashVoucher(tid, v.id, 'mgr-1');
  assert.equal(getPettyFundBalance(tid, fund.id).cashInBoxPaisa, 920_000);

  const voided = voidPettyCashVoucher(tid, v.id, 'Duplicate entry', 'mgr-1');
  assert.equal(voided.status, 'VOIDED');
  assert.equal(getPettyFundBalance(tid, fund.id).cashInBoxPaisa, 1_000_000);
});

test('GL-4: Normalized PostgreSQL Repository executes RLS set_config, parameterized INSERTs inside transaction, and verifies immutability trigger', async () => {
  const tid = `gl4-sql-${Date.now()}`;
  const executedSql: string[] = [];

  const mockClient: GlPgClient = {
    async query(text: string) {
      executedSql.push(text.trim());
      if (text.includes('UPDATE gl_journal_lines')) {
        throw new Error('Posted GL journal lines are immutable; create a reversal entry instead.');
      }
      return { rows: [{ id: 'mock-row' }], rowCount: 1 };
    },
  };

  const { entry, sqlPersisted } = await postJournalInTransaction(
    tid,
    {
      entryDate: '2026-12-16',
      ref: 'SQL-TX-1',
      sourceModule: 'CorporateB2B',
      sourceDocId: 'sql-tx-1',
      description: 'Same-transaction SQL GL post',
      createdBy: 'Accountant',
      lines: [
        { accountCode: '1010', debitPaisa: 1_500_000, creditPaisa: 0 },
        { accountCode: '4001', debitPaisa: 0, creditPaisa: 1_500_000 },
      ],
    },
    mockClient
  );

  assert.equal(sqlPersisted, true);
  assert.ok(executedSql.some((q) => q.includes(`set_config('app.current_tenant_id'`)), 'Canonical RLS set_config must run');
  assert.ok(executedSql.some((q) => q.includes(`set_config('app.bypass_tenant_rls', '', true)`)), 'RLS bypass reset must run');
  assert.ok(executedSql.some((q) => q.includes('INSERT INTO chart_of_accounts')), 'COA FK seeding must run before lines');
  assert.ok(executedSql.some((q) => q.includes('INSERT INTO gl_journal_entries')), 'Entry header INSERT must run');
  assert.equal(
    executedSql.filter((q) => q.includes('INSERT INTO gl_journal_lines')).length,
    2,
    'Both journal lines must be inserted'
  );

  const imm = await verifySqlPostedLineImmutability(mockClient, tid, entry.lines[0].id);
  assert.equal(imm.immutableEnforced, true);
  assert.match(imm.dbError || '', /immutable/i);

  // Also verify Corporate B2B helpers post balanced AR & settlement
  const invJrn = postCorporateInvoiceGl(tid, {
    invoiceId: 'CORP-001',
    corporateId: 'corp-acme',
    netAmountPaisa: 4_000_000,
    taxPaisa: 640_000,
    dueDate: '2027-01-15',
  });
  assert.equal(invJrn.totalDebitPaisa, 4_640_000);
  const setJrn = postCorporateSettlementGl(tid, {
    settlementId: 'SET-001',
    corporateId: 'corp-acme',
    invoiceId: 'CORP-001',
    amountPaisa: 4_640_000,
  });
  assert.equal(setJrn.totalDebitPaisa, 4_640_000);
  assert.equal(getAgingReport(tid, 'AR', '2026-12-31').agingTotalPaisa, 0);
});

test('MASTER REAL END-TO-END RESTAURANT DAY PROOF: TB balances, P&L matches hand calculation, BS balances, CF reconciles, Petty Cash + Vouchers = Float, AP Control matches', () => {
  const tid = `master-real-day-${Date.now()}`;
  const day = new Date().toISOString().slice(0, 10);

  // 1. Opening: Rs 500,000 capital into Bank; Rs 10,000 Petty Cash float; Rs 100,000 Supplier GRN on credit
  postJournal(tid, {
    entryDate: day,
    ref: 'OPEN-CAP',
    sourceModule: 'Equity',
    sourceDocId: 'open-cap',
    description: 'Owner capital injection',
    createdBy: 'Owner',
    lines: [
      { accountCode: '1010', debitPaisa: 50_000_000, creditPaisa: 0 },
      { accountCode: '3001', debitPaisa: 0, creditPaisa: 50_000_000 },
    ],
  });

  const { fund } = createPettyCashFund(tid, {
    branchId: 'HQ',
    name: 'Branch Imprest',
    custodianStaffId: 'cashier-1',
    custodianName: 'Usman',
    floatPaisa: 1_000_000, // Rs 10,000
    fundedFromAccountCode: '1010',
    actor: 'Owner',
  });

  postProcurementGrnJournal(tid, {
    grnId: 'grn-day-1',
    grnNumber: 'GRN-001',
    supplierId: 'sup-chicken-co',
    branchId: 'HQ',
    netInventoryPaisa: 10_000_000, // Rs 100,000
    actor: 'Storekeeper',
    entryDate: day,
  });

  // 2. Sales Across Channels:
  // (a) POS Cash Dine-In: Rs 10,000 net + Rs 1,600 tax = Rs 11,600 cash; COGS Rs 3,500
  postSaleAndCogsJournal(tid, {
    orderId: 'ord-pos-1',
    orderNumber: 'ORD-1001',
    branchId: 'HQ',
    channel: 'POS',
    entryDate: day,
    grossFoodPaisa: 1_000_000,
    taxPaisa: 160_000,
    tenders: [{ method: 'CASH', amountPaisa: 1_160_000 }],
    recipeCostPaisa: 350_000,
    actor: 'Cashier',
  });

  // (b) Waiter Card Dine-In: Rs 20,000 net + Rs 1,600 tax + Rs 1,000 tip = Rs 22,600 card; COGS Rs 7,000
  postSaleAndCogsJournal(tid, {
    orderId: 'ord-wtr-1',
    orderNumber: 'ORD-1002',
    branchId: 'HQ',
    channel: 'WAITER',
    entryDate: day,
    grossFoodPaisa: 2_000_000,
    taxPaisa: 160_000,
    tipsPaisa: 100_000,
    tenders: [{ method: 'CARD', amountPaisa: 2_260_000 }],
    recipeCostPaisa: 700_000,
    actor: 'Waiter',
  });

  // (c) Web Store Online: Rs 5,000 net + Rs 200 delivery = Rs 5,200; COGS Rs 1,800
  postSaleAndCogsJournal(tid, {
    orderId: 'ord-web-1',
    orderNumber: 'ORD-1003',
    branchId: 'HQ',
    channel: 'WEBSTORE',
    entryDate: day,
    grossFoodPaisa: 500_000,
    deliveryFeePaisa: 20_000,
    tenders: [{ method: 'GATEWAY', amountPaisa: 520_000 }],
    recipeCostPaisa: 180_000,
    actor: 'WebStore',
  });

  // (d) Refund of Rs 2,000 net + Rs 320 tax cash order (COGS non-resalable, so only revenue/tax/cash reversed)
  const refundedSale = postSaleAndCogsJournal(tid, {
    orderId: 'ord-ref-orig',
    orderNumber: 'ORD-1004',
    branchId: 'HQ',
    channel: 'POS',
    entryDate: day,
    grossFoodPaisa: 200_000,
    taxPaisa: 32_000,
    tenders: [{ method: 'CASH', amountPaisa: 232_000 }],
    actor: 'Cashier',
  });
  // Reverse it AND post a separate Rs 2,000 refund credit note so Net Sales = 10k + 20k + 5.2k - 2k = 33.2k
  const revRes = postVoidOrRefundReversal(tid, 'ord-ref-orig', 'Manager', 'Customer complaint refund');
  assert.equal(revRes.reversedEntries.length, 1);
  postJournal(tid, {
    entryDate: day,
    ref: 'REF-1005',
    sourceModule: 'POS_REFUND',
    sourceDocId: 'ref-1005',
    description: 'Refund of Rs 2,000 net + Rs 320 tax',
    createdBy: 'Manager',
    lines: [
      { accountCode: '4102', debitPaisa: 200_000, creditPaisa: 0 },
      { accountCode: '2201', debitPaisa: 32_000, creditPaisa: 0 },
      { accountCode: '1001', debitPaisa: 0, creditPaisa: 232_000 },
    ],
  });

  // 3. Petty Cash & Expenses: Rs 1,200 + Rs 600 vouchers -> Count -> Replenish Rs 1,800 from Bank
  const v1 = createPettyCashVoucher(tid, {
    fundId: fund.id,
    categoryCode: 'KITCHEN_SUPPLIES',
    amountPaisa: 120_000, // Rs 1,200
    paidTo: 'Sabzi Mandi',
    reason: 'Ice & coriander',
    takenByStaffId: 'cashier-1',
    receiptUrl: 'https://storage.local/rcpt-ice.jpg',
    voucherDate: day,
  });
  approvePettyCashVoucher(tid, v1.id, 'mgr-1');

  const v2 = createPettyCashVoucher(tid, {
    fundId: fund.id,
    categoryCode: 'DELIVERY_FUEL',
    amountPaisa: 60_000, // Rs 600
    paidTo: 'PSO Pump',
    reason: 'Generator fuel',
    takenByStaffId: 'cashier-1',
    receiptUrl: 'https://storage.local/rcpt-fuel.jpg',
    voucherDate: day,
  });
  approvePettyCashVoucher(tid, v2.id, 'mgr-1');

  const balBeforeRepl = getPettyFundBalance(tid, fund.id);
  assert.equal(balBeforeRepl.cashInBoxPaisa, 820_000); // Rs 8,200
  assert.equal(balBeforeRepl.unreplenishedApprovedVouchersPaisa, 180_000); // Rs 1,800
  assert.equal(balBeforeRepl.cashInBoxPaisa + balBeforeRepl.unreplenishedApprovedVouchersPaisa, 1_000_000); // Rs 10,000

  const count = performPettyCashCount(tid, fund.id, 820_000, 'Manager');
  assert.equal(count.variancePaisa, 0);

  replenishPettyCashFund(tid, fund.id, 'Accountant', '1010');
  const balAfterRepl = getPettyFundBalance(tid, fund.id);
  assert.equal(balAfterRepl.cashInBoxPaisa, 1_000_000); // Restored to Rs 10,000

  // 4. Supplier Payment (Rs 40,000) & Payroll (Rs 25,000)
  postSupplierPaymentJournal(tid, {
    paymentId: 'sup-pay-day-1',
    supplierId: 'sup-chicken-co',
    branchId: 'HQ',
    amountPaisa: 4_000_000, // Rs 40,000
    sourceAccountCode: '1010',
    actor: 'Accountant',
    entryDate: day,
  });

  postPayrollApproveJournal(tid, {
    payRunId: 'pr-day-1',
    periodLabel: '2026-12',
    branchId: 'HQ',
    baseSalariesPaisa: 2_500_000, // Rs 25,000
    actor: 'Owner',
    entryDate: day,
  });
  postPayrollDisburseJournal(tid, {
    payRunId: 'pr-day-1',
    branchId: 'HQ',
    netAmountPaisa: 2_500_000,
    bankAccountCode: '1010',
    actor: 'Owner',
    entryDate: day,
  });

  // 5. ALL REQUIRED MATHEMATICAL PROOFS (EXACT PAISA):
  const tb = getTrialBalance(tid, { toDate: day });
  assert.equal(tb.balanced, true, 'Trial Balance must balance Dr === Cr');
  assert.equal(tb.totalClosingDebitPaisa, tb.totalClosingCreditPaisa);

  const pnl = getProfitAndLoss(tid, { fromDate: day, toDate: day });
  assert.equal(pnl.netSalesPaisa, 3_320_000, 'Net Sales = Rs 33,200');
  assert.equal(pnl.cogsPaisa, 1_230_000, 'COGS = Rs 12,300');
  assert.equal(pnl.grossProfitPaisa, 2_090_000, 'Gross Profit = Rs 20,900');
  assert.equal(pnl.operatingExpensesPaisa, 2_680_000, 'Operating Expenses = Rs 26,800 (1,800 petty + 25,000 payroll)');
  assert.equal(pnl.netProfitPaisa, -590_000, 'Net Profit = -Rs 5,900');

  const bs = getBalanceSheet(tid, day);
  assert.equal(bs.balanced, true, 'Balance Sheet Assets === Liabilities + Equity');
  assert.equal(bs.totalAssetsPaisa, bs.totalLiabilitiesAndEquityPaisa);

  const cf = getCashFlowStatement(tid, { fromDate: day, toDate: day });
  assert.equal(cf.reconciled, true, 'Cash Flow Closing Cash === Balance Sheet Cash & Bank');
  assert.equal(cf.openingCashPaisa + cf.netCashChangePaisa, cf.closingCashPaisa);

  const apAging = getAgingReport(tid, 'AP', day);
  assert.equal(apAging.agingTotalPaisa, 6_000_000, 'Remaining AP = Rs 100,000 - Rs 40,000 = Rs 60,000');
  assert.equal(apAging.glControlBalancePaisa, 6_000_000);
  assert.equal(apAging.reconciled, true);

  // Also verify Fiscal Year Close keeps Balance Sheet balanced and operational P&L intact
  closeFiscalYear(tid, '2027-06-30', 'Owner');
  const bsAfterClose = getBalanceSheet(tid, '2027-06-30');
  assert.equal(bsAfterClose.balanced, true, 'Balance Sheet remains balanced after Fiscal Year Close');
  const pnlAfterClose = getProfitAndLoss(tid, { fromDate: day, toDate: '2027-06-30' });
  assert.equal(pnlAfterClose.netProfitPaisa, -590_000, 'Operational P&L excludes FISCAL_YEAR_CLOSE entry');
});
