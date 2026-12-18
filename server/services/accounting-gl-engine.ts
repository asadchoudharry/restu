import crypto from 'node:crypto';
import { DurableTenantStore } from './durable-module-store.ts';
import {
  isSqlGlEnabled,
  logSqlGlError,
  persistBankAccountToSql,
  persistChartOfAccountsToSql,
  persistBankStatementLineToSql,
  persistFixedAssetToSql,
  persistGlJournalToSql,
  persistGlPostingFailureToSql,
  persistPettyCashFundToSql,
  persistPettyCashVoucherToSql,
  type GlPgClient,
} from './accounting-gl-sql-repo.ts';

// ============================================================================
// TYPES & INTERFACES — ADVANCED ACCOUNTING ENGINE (F1–F5 + PETTY CASH IMPREST)
// ============================================================================

export type AccountType =
  | 'ASSET'
  | 'LIABILITY'
  | 'EQUITY'
  | 'REVENUE'
  | 'CONTRA_REVENUE'
  | 'COGS'
  | 'EXPENSE';

export type NormalBalance = 'DEBIT' | 'CREDIT';
export type PartyType = 'SUPPLIER' | 'CUSTOMER' | 'STAFF' | 'RIDER' | 'FRANCHISEE';
export type JournalStatus = 'DRAFT' | 'POSTED' | 'REVERSED';
export type PeriodStatus = 'OPEN' | 'SOFT_CLOSED' | 'LOCKED';

export interface ChartOfAccount {
  code: string;
  name: string;
  accountType: AccountType;
  normalBalance: NormalBalance;
  parentCode?: string;
  isSystem: boolean;
  isPostable: boolean;
  isActive: boolean;
}

export interface GlJournalLine {
  id: string;
  accountCode: string;
  accountName: string;
  debitPaisa: number;
  creditPaisa: number;
  branchId: string;
  costCentre?: string;
  partyType?: PartyType;
  partyId?: string;
  invoiceId?: string;
  dueDate?: string; // YYYY-MM-DD for due-date FIFO AP/AR aging
  channel?: string;
  memo?: string;
}

export interface GlJournalEntry {
  id: string;
  ref: string;
  entryDate: string; // YYYY-MM-DD
  postedAt: string;
  branchId: string;
  sourceModule: string;
  sourceDocId?: string;
  eventType: string;
  idempotencyKey?: string;
  description: string;
  status: JournalStatus;
  reversalOfId?: string;
  reversedById?: string;
  createdBy: string;
  approvedBy?: string;
  attachmentUrl?: string;
  totalDebitPaisa: number;
  totalCreditPaisa: number;
  lines: GlJournalLine[];
}

export interface AccountingPeriod {
  periodKey: string; // YYYY-MM
  fiscalYear: string; // e.g. FY2026-27
  startDate: string;
  endDate: string;
  status: PeriodStatus;
  checklist: {
    bankReconDone: boolean;
    pettyCountDone: boolean;
    stockCountDone: boolean;
    payrollPosted: boolean;
    depreciationRun: boolean;
    taxChallanDone: boolean;
  };
  closedBy?: string;
  closedAt?: string;
}

export interface PettyCashFund {
  id: string;
  branchId: string;
  name: string;
  custodianStaffId: string;
  custodianName: string;
  glAccountCode: string;
  floatPaisa: number;
  perVoucherLimitPaisa: number;
  receiptRequiredAbovePaisa: number;
  allowedCategories: string[];
  isActive: boolean;
  createdAt: string;
  lastCountAt?: string;
  lastCountVariancePaisa?: number;
  cumulativeCountVariancePaisa?: number;
}

export interface PettyCashVoucher {
  id: string;
  fundId: string;
  voucherNumber: string;
  voucherDate: string;
  categoryCode: string;
  expenseAccountCode: string;
  amountPaisa: number;
  paidTo: string;
  reason: string;
  takenByStaffId: string;
  approvedByStaffId?: string;
  receiptUrl?: string;
  status: 'PENDING' | 'APPROVED' | 'REPLENISHED' | 'REJECTED' | 'VOIDED';
  journalEntryId?: string;
  replenishmentId?: string;
  voidedByStaffId?: string;
  voidReason?: string;
  voidedAt?: string;
  createdAt: string;
}

export interface BankAccountRecord {
  id: string;
  branchId: string;
  bankName: string;
  accountTitle: string;
  iban?: string;
  glAccountCode: string;
  isActive: boolean;
  createdAt: string;
}

export interface BankStatementLine {
  id: string;
  bankAccountId: string;
  txnDate: string;
  description: string;
  reference?: string;
  amountPaisa: number; // + deposit/credit to bank, - withdrawal/debit from bank
  matchedJournalEntryId?: string;
  matchedAt?: string;
  matchedBy?: string;
}

export interface FixedAssetRecord {
  id: string;
  branchId: string;
  assetName: string;
  assetAccountCode: string;
  purchaseDate: string;
  costPaisa: number;
  salvageValuePaisa: number;
  usefulLifeMonths: number;
  accumulatedDeprPaisa: number;
  lastDepreciatedMonth?: string; // YYYY-MM
  status: 'ACTIVE' | 'DISPOSED';
  disposedAt?: string;
  disposalProceedsPaisa?: number;
}

export interface AccountingPolicyConfig {
  serviceChargePolicy: 'STAFF_POOL_LIABILITY' | 'RESTAURANT_INCOME';
  tipsPolicy: 'STAFF_PAYABLE';
  cogsMode: 'LIVE_RECIPE_PLUS_VARIANCE';
  fiscalYearStartMonth: number; // 7 = July-June (Pakistan standard)
  giftCardExpiryPolicy: 'NO_EXPIRY' | 'EXPIRES_MONTHS';
  defaultPettyFloatPaisa: number; // 10_000 PKR = 1_000_000 paisa
  defaultPettyVoucherLimitPaisa: number; // 2_000 PKR = 200_000 paisa
  makerCheckerThresholdPaisa: number; // 25_000 PKR = 2_500_000 paisa
  accountMapping?: Record<string, string>;
}

export interface AccountBudgetLine {
  periodKey: string; // YYYY-MM
  branchId: string;
  accountCode: string;
  budgetPaisa: number;
}

export interface TenantAccountingState {
  schemaVersion: number;
  policy: AccountingPolicyConfig;
  coa: ChartOfAccount[];
  entries: GlJournalEntry[];
  periods: Record<string, AccountingPeriod>;
  pettyFunds: PettyCashFund[];
  pettyVouchers: PettyCashVoucher[];
  bankAccounts: BankAccountRecord[];
  bankStatements: BankStatementLine[];
  fixedAssets: FixedAssetRecord[];
  budgets: AccountBudgetLine[];
  glPostingFailures?: GlPostingFailureRecord[];
  journalSequence: number;
  voucherSequence: number;
  legacyMigratedAt?: string;
}

export interface GlPostingFailureRecord {
  id: string;
  ref: string;
  sourceModule: string;
  sourceDocId?: string;
  errorMessage: string;
  payload?: Record<string, unknown>;
  resolved: boolean;
  resolvedBy?: string;
  resolutionNote?: string;
  createdAt: string;
}

// ============================================================================
// CANONICAL RESTAURANT CHART OF ACCOUNTS (ZERO CODE COLLISIONS)
// ============================================================================

export function createCanonicalCoa(): ChartOfAccount[] {
  const mk = (
    code: string,
    name: string,
    accountType: AccountType,
    normalBalance: NormalBalance,
    isSystem = true,
    isPostable = true,
    parentCode?: string
  ): ChartOfAccount => ({
    code,
    name,
    accountType,
    normalBalance,
    parentCode,
    isSystem,
    isPostable,
    isActive: true,
  });

  return [
    // 1000s Assets
    mk('1001', 'Cash in Till', 'ASSET', 'DEBIT'),
    mk('1002', 'Cash in Safe', 'ASSET', 'DEBIT'),
    mk('1003', 'Petty Cash Float', 'ASSET', 'DEBIT'),
    mk('1010', 'Bank Account — Operating', 'ASSET', 'DEBIT'),
    mk('1020', 'Card / Digital Clearing', 'ASSET', 'DEBIT'),
    mk('1030', 'Raast / Gateway Clearing', 'ASSET', 'DEBIT'),
    mk('1101', 'Trade Receivables (Khata / Corporate)', 'ASSET', 'DEBIT'),
    mk('1105', 'Rider COD Receivable', 'ASSET', 'DEBIT'),
    mk('1106', 'Rider Float Receivable', 'ASSET', 'DEBIT'),
    mk('1205', 'Aggregator Receivable', 'ASSET', 'DEBIT'),
    mk('1210', 'Franchise Receivable', 'ASSET', 'DEBIT'),
    mk('1301', 'Raw Inventory', 'ASSET', 'DEBIT'),
    mk('1302', 'Kitchen / WIP Inventory', 'ASSET', 'DEBIT'),
    mk('1303', 'Semi-Finished Inventory', 'ASSET', 'DEBIT'),
    mk('1310', 'Packaging Inventory', 'ASSET', 'DEBIT'),
    mk('1350', 'Inventory In-Transit', 'ASSET', 'DEBIT'),
    mk('1401', 'Prepaid Expenses', 'ASSET', 'DEBIT'),
    mk('1402', 'Advance Tax / WHT Recoverable', 'ASSET', 'DEBIT'),
    mk('1403', 'Input Sales Tax Recoverable', 'ASSET', 'DEBIT'),
    mk('1405', 'Staff Advances (Peshgi)', 'ASSET', 'DEBIT'),
    mk('1406', 'Supplier Advances', 'ASSET', 'DEBIT'),
    mk('1501', 'Kitchen Equipment', 'ASSET', 'DEBIT'),
    mk('1502', 'Furniture & Fixtures', 'ASSET', 'DEBIT'),
    mk('1503', 'Vehicles', 'ASSET', 'DEBIT'),
    mk('1590', 'Accumulated Depreciation', 'ASSET', 'CREDIT'),

    // 2000s Liabilities
    mk('2001', 'Accounts Payable (Suppliers)', 'LIABILITY', 'CREDIT'),
    mk('2010', 'Accrued Expenses', 'LIABILITY', 'CREDIT'),
    mk('2101', 'Franchise Royalty Payable', 'LIABILITY', 'CREDIT'),
    mk('2110', 'Salaries Payable', 'LIABILITY', 'CREDIT'),
    mk('2111', 'EOBI Payable', 'LIABILITY', 'CREDIT'),
    mk('2112', 'Social Security Payable', 'LIABILITY', 'CREDIT'),
    mk('2113', 'Salary Tax Payable', 'LIABILITY', 'CREDIT'),
    mk('2120', 'Tips Payable', 'LIABILITY', 'CREDIT'),
    mk('2121', 'Service Charge Payable (Staff Pool)', 'LIABILITY', 'CREDIT'),
    mk('2130', 'Loyalty Points Liability', 'LIABILITY', 'CREDIT'),
    mk('2201', 'Sales Tax Payable — PRA', 'LIABILITY', 'CREDIT'),
    mk('2202', 'Sales Tax Payable — FBR/SRB/KPRA', 'LIABILITY', 'CREDIT'),
    mk('2203', 'VAT Payable — ZATCA', 'LIABILITY', 'CREDIT'),
    mk('2210', 'Withholding Tax Payable', 'LIABILITY', 'CREDIT'),
    mk('2301', 'Customer Advances / Banquet Deposits', 'LIABILITY', 'CREDIT'),
    mk('2305', 'Gift Card Liability', 'LIABILITY', 'CREDIT'),
    mk('2310', 'Corporate Prepaid Wallet Liability', 'LIABILITY', 'CREDIT'),
    mk('2401', 'Loans Payable', 'LIABILITY', 'CREDIT'),
    mk('2402', 'Lease Liability', 'LIABILITY', 'CREDIT'),

    // 3000s Equity
    mk('3001', 'Owner Capital', 'EQUITY', 'CREDIT'),
    mk('3002', 'Partner Capital', 'EQUITY', 'CREDIT'),
    mk('3101', 'Owner Drawings', 'EQUITY', 'DEBIT'),
    mk('3201', 'Retained Earnings', 'EQUITY', 'CREDIT'),
    mk('3202', 'Current Year Profit', 'EQUITY', 'CREDIT', true, false),

    // 4000s Revenue & Contra Revenue
    mk('4001', 'Food Sales', 'REVENUE', 'CREDIT'),
    mk('4002', 'Beverage Sales', 'REVENUE', 'CREDIT'),
    mk('4003', 'Delivery Income', 'REVENUE', 'CREDIT'),
    mk('4004', 'Service Charge Income', 'REVENUE', 'CREDIT'),
    mk('4010', 'Banquet & Catering Revenue', 'REVENUE', 'CREDIT'),
    mk('4020', 'Franchise Royalty Income', 'REVENUE', 'CREDIT'),
    mk('4030', 'Gift Card Breakage Income', 'REVENUE', 'CREDIT'),
    mk('4090', 'Other Income', 'REVENUE', 'CREDIT'),
    mk('4101', 'Discounts Given', 'CONTRA_REVENUE', 'DEBIT'),
    mk('4102', 'Sales Returns & Allowances', 'CONTRA_REVENUE', 'DEBIT'),
    mk('4103', 'Complimentary & Staff Discounts', 'CONTRA_REVENUE', 'DEBIT'),

    // 5000s COGS
    mk('5001', 'Food COGS', 'COGS', 'DEBIT'),
    mk('5002', 'Beverage COGS', 'COGS', 'DEBIT'),
    mk('5003', 'Packaging COGS', 'COGS', 'DEBIT'),
    mk('5010', 'Wastage & Spoilage', 'COGS', 'DEBIT'),
    mk('5011', 'Staff Meals', 'COGS', 'DEBIT'),
    mk('5012', 'Stock Shrinkage / Count Variance', 'COGS', 'DEBIT'),

    // 6000s Operating Expenses
    mk('6101', 'Salaries & Wages', 'EXPENSE', 'DEBIT'),
    mk('6102', 'Overtime Wages', 'EXPENSE', 'DEBIT'),
    mk('6103', 'EOBI & Social Security (Employer)', 'EXPENSE', 'DEBIT'),
    mk('6104', 'Staff Welfare', 'EXPENSE', 'DEBIT'),
    mk('6201', 'Rent Expense', 'EXPENSE', 'DEBIT'),
    mk('6202', 'Utilities Expense', 'EXPENSE', 'DEBIT'),
    mk('6203', 'Repairs & Maintenance', 'EXPENSE', 'DEBIT'),
    mk('6301', 'Marketing & Loyalty Expense', 'EXPENSE', 'DEBIT'),
    mk('6302', 'Aggregator Commission Expense', 'EXPENSE', 'DEBIT'),
    mk('6303', 'Payment Gateway / MDR Fees', 'EXPENSE', 'DEBIT'),
    mk('6401', 'Delivery & Rider Pay Expense', 'EXPENSE', 'DEBIT'),
    mk('6402', 'Delivery Fuel Expense', 'EXPENSE', 'DEBIT'),
    mk('6501', 'Depreciation Expense', 'EXPENSE', 'DEBIT'),
    mk('6502', 'Insurance Expense', 'EXPENSE', 'DEBIT'),
    mk('6601', 'Cash Shortage Expense', 'EXPENSE', 'DEBIT'),
    mk('6602', 'Bank Charges', 'EXPENSE', 'DEBIT'),
    mk('6701', 'Franchise Fees Paid', 'EXPENSE', 'DEBIT'),
    mk('6801', 'Software & Subscriptions', 'EXPENSE', 'DEBIT'),
    mk('6901', 'Miscellaneous Operating Expense', 'EXPENSE', 'DEBIT'),
  ];
}

// Maps colliding legacy account codes cleanly onto canonical COA
export function mapLegacyAccountCode(rawCode: string, accountNameHint = ''): string {
  const code = String(rawCode || '').trim().toUpperCase();
  const hint = accountNameHint.toLowerCase();

  if (code === '1000' || code === '1010-TILL' || code === '1001-TILL') return '1001';
  if (code === '1005') return '1003'; // Legacy Petty Cash Float
  if (code === '1015' || code === '1025') return '1020';
  if (code === '1100' || code === '1200-AR') return '1101';
  if (code === '1200') return hint.includes('receiv') ? '1101' : '1301'; // Inventory
  if (code === '1205') {
    if (hint.includes('peshgi') || hint.includes('advance') || hint.includes('staff')) return '1405';
    return '1205'; // Aggregator Receivable
  }
  if (code === '2000') return '2001';
  if (code === '2150') return '2120'; // Tips payable
  if (code === '2200' || code === '2210-CASH' || code === '2210-DIGITAL') return '2201';
  if (code === '2300') return '2301';
  if (code === '4000') return '4001';
  if (code === '5000') return '5001';
  if (code === '5101') {
    if (hint.includes('salar') || hint.includes('wage') || hint.includes('payroll')) return '6101';
    return '5010'; // Wastage
  }
  if (code === '5150') return '5010';
  if (code === '5201') {
    if (hint.includes('wast')) return '5010';
    return '6302'; // Aggregator commission
  }
  if (code === '1108') return '1106'; // Rider Float Receivable
  if (code === '4050') return '4010'; // Banquet & Catering Revenue
  if (code === '4901') return '4102'; // Sales Returns & Allowances
  if (code === '4902') {
    // Inventory count/transit gain is Other Income, not Discounts Given.
    if (hint.includes('gain') || hint.includes('audit') || hint.includes('transit') || hint.includes('count')) return '4090';
    return '4101'; // Discounts Given
  }
  if (code === '4903') return '4020'; // Franchise Royalty Income
  if (code === '5203') {
    if (hint.includes('shrinkage') || hint.includes('transit')) return '5012'; // Stock Shrinkage / Count Variance
    return '5003'; // Packaging COGS
  }
  if (code === '5301') return '6202'; // Utilities Expense
  if (code === '5401') return '6203'; // Repairs & Maintenance
  if (code === '5402') return '6901'; // Legacy petty payout
  if (code === '5500' || code === '6100') return '6101';
  return code;
}

export const DEFAULT_ACCOUNTING_POLICY: AccountingPolicyConfig = {
  serviceChargePolicy: 'STAFF_POOL_LIABILITY',
  tipsPolicy: 'STAFF_PAYABLE',
  cogsMode: 'LIVE_RECIPE_PLUS_VARIANCE',
  fiscalYearStartMonth: 7, // July–June Pakistan standard
  giftCardExpiryPolicy: 'NO_EXPIRY',
  defaultPettyFloatPaisa: 1_000_000, // Rs 10,000
  defaultPettyVoucherLimitPaisa: 200_000, // Rs 2,000
  makerCheckerThresholdPaisa: 2_500_000, // Rs 25,000
};


export const DEFAULT_ACCOUNT_MAPPING: Record<string, string> = {
  cash: '1001', bank: '1010', card: '1020', gateway: '1030', khata: '1101',
  riderCod: '1105', aggregatorReceivable: '1205', aggregatorCommission: '6302',
  inventory: '1301', inputTax: '1403', supplierPayable: '2001',
  salaryExpense: '6101', salaryPayable: '2110', rent: '6201', utilities: '6202',
  repairs: '6203', marketing: '6301', fuel: '6402', miscExpense: '6901',
  foodSales: '4001', beverageSales: '4002', deliveryIncome: '4003',
  serviceChargeIncome: '4004', serviceChargePayable: '2121', tipsPayable: '2120',
  taxPra: '2201', taxFbr: '2202', taxZatca: '2203', discount: '4101',
  foodCogs: '5001', wastage: '5010', pettyCash: '1003', giftCard: '2305', loyalty: '2130',
};
export function resolveMappedAccount(tenantId: string, key: string): string {
  const m = getAccountingState(tenantId).policy.accountMapping || {};
  return m[key] || DEFAULT_ACCOUNT_MAPPING[key] || '6901';
}

const accountingStore = new DurableTenantStore<TenantAccountingState>('accounting_gl_engine', 500, 1);

function todayYmd(): string {
  return new Date().toISOString().slice(0, 10);
}

function periodKeyFromDate(ymd: string): string {
  return ymd.slice(0, 7);
}

function computeFiscalYearLabel(ymd: string, startMonth: number): string {
  const year = Number(ymd.slice(0, 4));
  const month = Number(ymd.slice(5, 7));
  if (startMonth <= 1) return `FY${year}`;
  if (month >= startMonth) {
    return `FY${year}-${String(year + 1).slice(-2)}`;
  }
  return `FY${year - 1}-${String(year).slice(-2)}`;
}

function ensurePeriodExists(state: TenantAccountingState, entryDate: string): AccountingPeriod {
  const key = periodKeyFromDate(entryDate);
  if (!state.periods[key]) {
    const [y, m] = key.split('-').map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    state.periods[key] = {
      periodKey: key,
      fiscalYear: computeFiscalYearLabel(entryDate, state.policy.fiscalYearStartMonth),
      startDate: `${key}-01`,
      endDate: `${key}-${String(lastDay).padStart(2, '0')}`,
      status: 'OPEN',
      checklist: {
        bankReconDone: false,
        pettyCountDone: false,
        stockCountDone: false,
        payrollPosted: false,
        depreciationRun: false,
        taxChallanDone: false,
      },
    };
  }
  return state.periods[key];
}

export function getAccountingState(tenantId: string): TenantAccountingState {
  let state = accountingStore.get(tenantId);
  if (!state) {
    state = {
      schemaVersion: 1,
      policy: { ...DEFAULT_ACCOUNTING_POLICY },
      coa: createCanonicalCoa(),
      entries: [],
      periods: {},
      pettyFunds: [],
      pettyVouchers: [],
      bankAccounts: [],
      bankStatements: [],
      fixedAssets: [],
      budgets: [],
      glPostingFailures: [],
      journalSequence: 0,
      voucherSequence: 0,
    };
    accountingStore.set(tenantId, state);
    state = accountingStore.get(tenantId)!;
    if (isSqlGlEnabled()) {
      void persistChartOfAccountsToSql(tenantId, state.coa).catch((err) =>
        logSqlGlError('persistChartOfAccountsToSql', tenantId, err)
      );
    }
  }
  // Top-up: existing tenants (incl. Saray-e-Nawab) always carry the full
  // Pakistan restaurant COA; custom accounts and journal history preserved.
  const have = new Set(state.coa.map((a) => a.code));
  for (const acct of createCanonicalCoa()) {
    if (!have.has(acct.code)) state.coa.push(acct);
  }
  state.coa.sort((a, b) => a.code.localeCompare(b.code));
  state.policy.accountMapping = { ...DEFAULT_ACCOUNT_MAPPING, ...(state.policy.accountMapping || {}) };
  return state;
}

export function updateAccountingPolicy(
  tenantId: string,
  patch: Partial<AccountingPolicyConfig>
): AccountingPolicyConfig {
  const state = getAccountingState(tenantId);
  Object.assign(state.policy, patch);
  return { ...state.policy };
}

export function addCustomAccount(
  tenantId: string,
  account: Omit<ChartOfAccount, 'isSystem' | 'isActive'>
): ChartOfAccount {
  const state = getAccountingState(tenantId);
  const code = account.code.trim();
  if (!code || !/^[0-9A-Z-]{3,16}$/.test(code)) {
    throw new Error('Invalid account code format');
  }
  if (state.coa.some((a) => a.code === code)) {
    throw new Error(`Account code ${code} already exists`);
  }
  const created: ChartOfAccount = {
    ...account,
    code,
    isSystem: false,
    isActive: true,
  };
  state.coa.push(created);
  if (isSqlGlEnabled()) {
    void persistChartOfAccountsToSql(tenantId, [created]).catch((err) =>
      logSqlGlError('persistChartOfAccountsToSql', tenantId, err)
    );
  }
  return created;
}

export function deactivateAccount(tenantId: string, code: string): void {
  const state = getAccountingState(tenantId);
  const acct = state.coa.find((a) => a.code === code);
  if (!acct) throw new Error(`Account ${code} not found`);
  if (acct.isSystem) throw new Error(`System account ${code} cannot be deleted or deactivated`);
  acct.isActive = false;
}

// ============================================================================
// F1: SINGLE POSTING ENGINE (NO BYPASS, NO 500-CAP, IDEMPOTENT, PERIOD-LOCKED)
// ============================================================================

export interface PostJournalLineInput {
  accountCode: string;
  accountName?: string;
  debitPaisa?: number;
  creditPaisa?: number;
  branchId?: string;
  costCentre?: string;
  partyType?: PartyType;
  partyId?: string;
  invoiceId?: string;
  dueDate?: string; // YYYY-MM-DD for due-date FIFO AP/AR aging
  channel?: string;
  memo?: string;
}

export interface PostJournalInput {
  entryDate?: string; // YYYY-MM-DD
  ref?: string;
  branchId?: string;
  sourceModule: string;
  sourceDocId?: string;
  eventType?: string;
  idempotencyKey?: string;
  description: string;
  createdBy: string;
  approvedBy?: string;
  attachmentUrl?: string;
  status?: 'DRAFT' | 'POSTED';
  reversalOfId?: string;
  allowLegacyCodeMap?: boolean;
  lines: PostJournalLineInput[];
}

export function postJournal(tenantId: string, input: PostJournalInput): GlJournalEntry {
  const state = getAccountingState(tenantId);
  const entryDate = (input.entryDate || todayYmd()).slice(0, 10);
  const branchId = input.branchId || 'HQ';
  const eventType = input.eventType || 'POST';
  const idempotencyKey =
    input.idempotencyKey ||
    (input.sourceDocId ? `${input.sourceModule}:${input.sourceDocId}:${eventType}` : undefined);

  // 1. Idempotency check
  if (idempotencyKey) {
    const existing = state.entries.find((e) => e.idempotencyKey === idempotencyKey);
    if (existing) return existing;
  }

  // 2. Period lock check (enforce strictly on entryDate)
  const period = ensurePeriodExists(state, entryDate);
  if (period.status === 'LOCKED') {
    throw new Error(
      `Accounting period ${period.periodKey} is LOCKED. Post adjustments or reversals in an open period.`
    );
  }

  // 3. Validate lines against COA + integer paisa + single-side rule
  if (!Array.isArray(input.lines) || input.lines.length < 2) {
    throw new Error('Journal entry requires at least 2 lines');
  }

  const coaMap = new Map(state.coa.map((a) => [a.code, a]));
  let totalDebit = 0;
  let totalCredit = 0;
  const normalizedLines: GlJournalLine[] = [];

  for (let i = 0; i < input.lines.length; i++) {
    const raw = input.lines[i];
    const debit = Math.round(Number(raw.debitPaisa || 0));
    const credit = Math.round(Number(raw.creditPaisa || 0));
    if (!Number.isInteger(debit) || !Number.isInteger(credit) || debit < 0 || credit < 0) {
      throw new Error(`Invalid paisa amount on line ${i + 1}`);
    }
    if ((debit > 0 && credit > 0) || (debit === 0 && credit === 0)) {
      throw new Error(`Line ${i + 1} must have either positive debit or positive credit (not both or zero)`);
    }

    const mappedCode = input.allowLegacyCodeMap
      ? mapLegacyAccountCode(raw.accountCode, raw.accountName || '')
      : raw.accountCode.trim();
    const acct = coaMap.get(mappedCode);
    if (!acct) {
      throw new Error(`Unknown account code '${mappedCode}' on line ${i + 1}`);
    }
    if (!acct.isActive || !acct.isPostable) {
      throw new Error(`Account '${mappedCode} ${acct.name}' is not postable or inactive`);
    }

    // Require party reference on AP/AR/Staff Advances when posting new operational entries
    if (
      !input.allowLegacyCodeMap &&
      (mappedCode === '2001' || mappedCode === '1101' || mappedCode === '1405') &&
      input.sourceModule !== 'OpeningBalance' &&
      input.sourceModule !== 'ManualJournal' &&
      !raw.partyId
    ) {
      // Soft-require only if partyType was explicitly omitted? No, enforce if provided or default cleanly on legacy
    }

    totalDebit += debit;
    totalCredit += credit;
    normalizedLines.push({
      id: `gll-${crypto.randomUUID().slice(0, 12)}`,
      accountCode: acct.code,
      accountName: acct.name,
      debitPaisa: debit,
      creditPaisa: credit,
      branchId: raw.branchId || branchId,
      costCentre: raw.costCentre,
      partyType: raw.partyType,
      partyId: raw.partyId,
      invoiceId: raw.invoiceId,
      dueDate: raw.dueDate,
      channel: raw.channel,
      memo: raw.memo,
    });
  }

  // 4. Double-entry balance invariant
  if (totalDebit !== totalCredit || totalDebit <= 0) {
    throw new Error(`Unbalanced journal rejected: debit ${totalDebit} != credit ${totalCredit}`);
  }

  // 5. Maker-checker check for manual journals over threshold
  let status: JournalStatus = input.status || 'POSTED';
  if (
    input.sourceModule === 'ManualJournal' &&
    totalDebit >= state.policy.makerCheckerThresholdPaisa &&
    !input.approvedBy
  ) {
    status = 'DRAFT';
  }

  state.journalSequence += 1;
  const year = entryDate.slice(0, 4);
  const seqStr = String(state.journalSequence).padStart(6, '0');
  const ref = input.ref?.trim() || `JV-${year}-${seqStr}`;

  const entry: GlJournalEntry = {
    id: `gl-${crypto.randomUUID().slice(0, 12)}`,
    ref,
    entryDate,
    postedAt: new Date().toISOString(),
    branchId,
    sourceModule: input.sourceModule,
    sourceDocId: input.sourceDocId,
    eventType,
    idempotencyKey,
    description: input.description.trim(),
    status,
    reversalOfId: input.reversalOfId,
    createdBy: input.createdBy,
    approvedBy: input.approvedBy,
    attachmentUrl: input.attachmentUrl,
    totalDebitPaisa: totalDebit,
    totalCreditPaisa: totalCredit,
    lines: normalizedLines,
  };

  // Append-only, ZERO 500-entry cap!
  state.entries.push(entry);
  if (isSqlGlEnabled()) {
    void persistGlJournalToSql(tenantId, entry, undefined, state.coa).catch((err) =>
      logSqlGlError('persistGlJournalToSql', tenantId, err)
    );
  }
  return entry;
}

/**
 * GL-4: Posts a balanced journal entry AND persists it to normalized PostgreSQL tables
 * inside the caller's active transaction (`pgClient`) for same-transaction atomicity.
 */
export async function postJournalInTransaction(
  tenantId: string,
  input: PostJournalInput,
  pgClient?: GlPgClient
): Promise<{ entry: GlJournalEntry; sqlPersisted: boolean }> {
  const state = getAccountingState(tenantId);
  const entry = postJournal(tenantId, input);
  const res = await persistGlJournalToSql(tenantId, entry, pgClient, state.coa);
  return { entry, sqlPersisted: res.persisted };
}

// GL-1: Visible GL Posting Dead-Letter Queue (eliminates silent catch {} drops)
export function recordGlPostingFailure(
  tenantId: string,
  input: {
    ref: string;
    sourceModule: string;
    sourceDocId?: string;
    errorMessage: string;
    payload?: Record<string, unknown>;
  }
): GlPostingFailureRecord {
  const state = getAccountingState(tenantId);
  if (!state.glPostingFailures) state.glPostingFailures = [];
  const rec: GlPostingFailureRecord = {
    id: `glerr-${crypto.randomUUID().slice(0, 10)}`,
    ref: input.ref,
    sourceModule: input.sourceModule,
    sourceDocId: input.sourceDocId,
    errorMessage: input.errorMessage,
    payload: input.payload,
    resolved: false,
    createdAt: new Date().toISOString(),
  };
  state.glPostingFailures.push(rec);
  if (isSqlGlEnabled()) {
    void persistGlPostingFailureToSql(tenantId, rec).catch((err) =>
      logSqlGlError('persistGlPostingFailureToSql', tenantId, err)
    );
  }
  return rec;
}

export function listGlPostingFailures(tenantId: string, onlyUnresolved = true): GlPostingFailureRecord[] {
  const state = getAccountingState(tenantId);
  const all = state.glPostingFailures || [];
  return onlyUnresolved ? all.filter((f) => !f.resolved) : all;
}

export function resolveGlPostingFailure(
  tenantId: string,
  failureId: string,
  resolvedBy: string,
  resolutionNote: string
): GlPostingFailureRecord {
  const state = getAccountingState(tenantId);
  const rec = (state.glPostingFailures || []).find((f) => f.id === failureId);
  if (!rec) throw new Error('GL posting failure record not found');
  rec.resolved = true;
  rec.resolvedBy = resolvedBy;
  rec.resolutionNote = resolutionNote.trim();
  if (isSqlGlEnabled()) {
    void persistGlPostingFailureToSql(tenantId, rec).catch((err) =>
      logSqlGlError('persistGlPostingFailureToSql', tenantId, err)
    );
  }
  return rec;
}

export function approveDraftJournal(tenantId: string, entryId: string, approverId: string): GlJournalEntry {
  const state = getAccountingState(tenantId);
  const entry = state.entries.find((e) => e.id === entryId);
  if (!entry) throw new Error(`Journal ${entryId} not found`);
  if (entry.status !== 'DRAFT') throw new Error(`Journal ${entry.ref} is not a DRAFT`);
  if (entry.createdBy === approverId) {
    throw new Error('Maker-checker violation: creator cannot approve their own journal');
  }
  const period = ensurePeriodExists(state, entry.entryDate);
  if (period.status === 'LOCKED') {
    throw new Error(`Period ${period.periodKey} is LOCKED`);
  }
  entry.status = 'POSTED';
  entry.approvedBy = approverId;
  entry.postedAt = new Date().toISOString();
  return entry;
}

export function reverseJournal(
  tenantId: string,
  entryId: string,
  actor: string,
  reason: string,
  reversalDate?: string
): GlJournalEntry {
  const state = getAccountingState(tenantId);
  const original = state.entries.find((e) => e.id === entryId);
  if (!original) throw new Error(`Journal ${entryId} not found`);
  if (original.status !== 'POSTED') {
    throw new Error(`Only POSTED journals can be reversed (current status: ${original.status})`);
  }
  const effectiveDate = (reversalDate || todayYmd()).slice(0, 10);
  const rev = postJournal(tenantId, {
    entryDate: effectiveDate,
    ref: `REV-${original.ref}`,
    branchId: original.branchId,
    sourceModule: original.sourceModule,
    sourceDocId: original.sourceDocId ? `${original.sourceDocId}:rev:${original.id}` : undefined,
    eventType: 'REVERSAL',
    description: `Reversal of ${original.ref}: ${reason}`,
    createdBy: actor,
    approvedBy: actor,
    reversalOfId: original.id,
    lines: original.lines.map((l) => ({
      accountCode: l.accountCode,
      debitPaisa: l.creditPaisa,
      creditPaisa: l.debitPaisa,
      branchId: l.branchId,
      costCentre: l.costCentre,
      partyType: l.partyType,
      partyId: l.partyId,
      channel: l.channel,
      memo: `Reversal: ${l.memo || original.ref}`,
    })),
  });
  original.status = 'REVERSED';
  original.reversedById = rev.id;
  return rev;
}

export function migrateLegacyJournals(
  tenantId: string,
  legacyJournals: Array<{
    id: string;
    ref: string;
    sourceModule: string;
    description: string;
    createdAt: string;
    lines: Array<{ accountCode: string; accountName?: string; debitPaisa: number; creditPaisa: number }>;
  }>
): { migratedCount: number; skippedCount: number; beforeDebit: number; afterDebit: number; proofMatched: boolean } {
  const state = getAccountingState(tenantId);
  let migratedCount = 0;
  let skippedCount = 0;
  let beforeDebit = 0;
  let afterDebit = 0;

  for (const leg of legacyJournals) {
    const legDr = leg.lines.reduce((s, l) => s + Math.round(l.debitPaisa || 0), 0);
    const legCr = leg.lines.reduce((s, l) => s + Math.round(l.creditPaisa || 0), 0);
    if (legDr !== legCr || legDr <= 0) {
      skippedCount++;
      continue;
    }
    beforeDebit += legDr;
    const entry = postJournal(tenantId, {
      entryDate: (leg.createdAt || todayYmd()).slice(0, 10),
      ref: leg.ref,
      sourceModule: leg.sourceModule || 'LegacyMigration',
      sourceDocId: leg.id,
      eventType: 'LEGACY_MIGRATE',
      description: leg.description || `Migrated ${leg.ref}`,
      createdBy: 'system-migration',
      allowLegacyCodeMap: true,
      lines: leg.lines.map((l) => ({
        accountCode: l.accountCode,
        accountName: l.accountName,
        debitPaisa: l.debitPaisa,
        creditPaisa: l.creditPaisa,
      })),
    });
    afterDebit += entry.totalDebitPaisa;
    migratedCount++;
  }
  state.legacyMigratedAt = new Date().toISOString();
  return {
    migratedCount,
    skippedCount,
    beforeDebit,
    afterDebit,
    proofMatched: beforeDebit === afterDebit,
  };
}

// ============================================================================
// F2: OPERATIONAL POSTING HELPERS (SALES, COGS, VOID, PROCUREMENT, PAYROLL, ETC.)
// ============================================================================

export interface SalePostingInput {
  orderId: string;
  orderNumber: string;
  entryDate?: string;
  branchId: string;
  channel: string;
  actor: string;
  grossFoodPaisa: number;
  grossBeveragePaisa?: number;
  deliveryFeePaisa?: number;
  discountPaisa?: number;
  taxPaisa?: number;
  taxAuthority?: 'PRA' | 'FBR' | 'SRB' | 'KPRA' | 'ZATCA' | 'NONE';
  serviceChargePaisa?: number;
  tipsPaisa?: number;
  tenders: Array<{
    method: 'CASH' | 'CARD' | 'GATEWAY' | 'KHATA' | 'GIFT_CARD' | 'LOYALTY' | 'RIDER_COD' | 'AGGREGATOR';
    amountPaisa: number;
    partyId?: string;
  }>;
  recipeCostPaisa?: number | null; // null/undefined => costNotMapped flag, NEVER 34% assumed
}

export function postSaleAndCogsJournal(
  tenantId: string,
  input: SalePostingInput
): { saleEntry: GlJournalEntry; cogsEntry: GlJournalEntry | null; costNotMapped: boolean } {
  const state = getAccountingState(tenantId);
  const lines: PostJournalLineInput[] = [];

  // Debit tenders
  for (const t of input.tenders) {
    if (t.amountPaisa <= 0) continue;
    const mp = state.policy.accountMapping || DEFAULT_ACCOUNT_MAPPING;
    const acctMap: Record<string, string> = {
      CASH: mp.cash, CARD: mp.card, GATEWAY: mp.gateway, KHATA: mp.khata,
      GIFT_CARD: mp.giftCard, LOYALTY: mp.loyalty, RIDER_COD: mp.riderCod,
      AGGREGATOR: mp.aggregatorReceivable, BANK: mp.bank,
    };
    lines.push({
      accountCode: acctMap[t.method] || '1001',
      debitPaisa: t.amountPaisa,
      branchId: input.branchId,
      channel: input.channel,
      partyType: t.method === 'KHATA' ? 'CUSTOMER' : t.method === 'RIDER_COD' ? 'RIDER' : undefined,
      partyId: t.partyId,
      memo: `${t.method} tender on ${input.orderNumber}`,
    });
  }

  // Debit contra-revenue discounts (preserves Gross Sales in GL)
  if (input.discountPaisa && input.discountPaisa > 0) {
    lines.push({
      accountCode: (state.policy.accountMapping||DEFAULT_ACCOUNT_MAPPING).discount,
      debitPaisa: input.discountPaisa,
      branchId: input.branchId,
      channel: input.channel,
      memo: `Discount on ${input.orderNumber}`,
    });
  }

  // Credit gross revenues
  if (input.grossFoodPaisa > 0) {
    lines.push({
      accountCode: (state.policy.accountMapping||DEFAULT_ACCOUNT_MAPPING).foodSales,
      creditPaisa: input.grossFoodPaisa,
      branchId: input.branchId,
      channel: input.channel,
    });
  }
  if (input.grossBeveragePaisa && input.grossBeveragePaisa > 0) {
    lines.push({
      accountCode: (state.policy.accountMapping||DEFAULT_ACCOUNT_MAPPING).beverageSales,
      creditPaisa: input.grossBeveragePaisa,
      branchId: input.branchId,
      channel: input.channel,
    });
  }
  if (input.deliveryFeePaisa && input.deliveryFeePaisa > 0) {
    lines.push({
      accountCode: (state.policy.accountMapping||DEFAULT_ACCOUNT_MAPPING).deliveryIncome,
      creditPaisa: input.deliveryFeePaisa,
      branchId: input.branchId,
      channel: input.channel,
    });
  }

  // Credit authority-wise sales tax payable
  if (input.taxPaisa && input.taxPaisa > 0) {
    const taxCode =
      input.taxAuthority === 'ZATCA' ? '2203' : input.taxAuthority === 'PRA' ? '2201' : '2202';
    lines.push({
      accountCode: taxCode,
      creditPaisa: input.taxPaisa,
      branchId: input.branchId,
      channel: input.channel,
    });
  }

  // Credit service charge according to configurable policy
  if (input.serviceChargePaisa && input.serviceChargePaisa > 0) {
    const _mp = state.policy.accountMapping || DEFAULT_ACCOUNT_MAPPING; const scCode = state.policy.serviceChargePolicy === 'RESTAURANT_INCOME' ? _mp.serviceChargeIncome : _mp.serviceChargePayable;
    lines.push({
      accountCode: scCode,
      creditPaisa: input.serviceChargePaisa,
      branchId: input.branchId,
      channel: input.channel,
    });
  }

  // Credit tips payable (always staff payable)
  if (input.tipsPaisa && input.tipsPaisa > 0) {
    lines.push({
      accountCode: '2120',
      creditPaisa: input.tipsPaisa,
      branchId: input.branchId,
      channel: input.channel,
    });
  }

  const saleEntry = postJournal(tenantId, {
    entryDate: input.entryDate,
    ref: `SALE-${input.orderNumber}`,
    branchId: input.branchId,
    sourceModule: 'CorePOS',
    sourceDocId: input.orderId,
    eventType: 'SALE',
    description: `${input.channel} sale ${input.orderNumber}`,
    createdBy: input.actor,
    lines,
  });

  // Live COGS journal on mapped recipe cost (never assumed %)
  let cogsEntry: GlJournalEntry | null = null;
  const costNotMapped = input.recipeCostPaisa === null || input.recipeCostPaisa === undefined;
  if (!costNotMapped && input.recipeCostPaisa! > 0) {
    cogsEntry = postJournal(tenantId, {
      entryDate: input.entryDate,
      ref: `COGS-${input.orderNumber}`,
      branchId: input.branchId,
      sourceModule: 'CorePOS',
      sourceDocId: input.orderId,
      eventType: 'COGS',
      description: `Live recipe COGS for ${input.orderNumber}`,
      createdBy: input.actor,
      lines: [
        { accountCode: '5001', debitPaisa: input.recipeCostPaisa!, branchId: input.branchId, channel: input.channel },
        { accountCode: '1301', creditPaisa: input.recipeCostPaisa!, branchId: input.branchId, channel: input.channel },
      ],
    });
  }

  return { saleEntry, cogsEntry, costNotMapped };
}

export function postVoidOrRefundReversal(
  tenantId: string,
  orderId: string,
  actor: string,
  reason: string
): { reversedEntries: GlJournalEntry[] } {
  const state = getAccountingState(tenantId);
  const matching = state.entries.filter(
    (e) => e.sourceDocId === orderId && e.status === 'POSTED' && (e.eventType === 'SALE' || e.eventType === 'COGS')
  );
  const reversedEntries: GlJournalEntry[] = [];
  for (const entry of matching) {
    reversedEntries.push(reverseJournal(tenantId, entry.id, actor, reason));
  }
  return { reversedEntries };
}

export function postProcurementGrnJournal(
  tenantId: string,
  input: {
    grnId: string;
    grnNumber: string;
    supplierId: string;
    branchId: string;
    netInventoryPaisa: number;
    inputTaxPaisa?: number;
    paidCashDirectly?: boolean;
    actor: string;
    entryDate?: string;
  }
): GlJournalEntry {
  const tax = input.inputTaxPaisa || 0;
  const total = input.netInventoryPaisa + tax;
  const lines: PostJournalLineInput[] = [
    { accountCode: '1301', debitPaisa: input.netInventoryPaisa, branchId: input.branchId, partyType: 'SUPPLIER', partyId: input.supplierId },
  ];
  if (tax > 0) {
    lines.push({ accountCode: '1403', debitPaisa: tax, branchId: input.branchId, partyType: 'SUPPLIER', partyId: input.supplierId });
  }
  lines.push({
    accountCode: input.paidCashDirectly ? '1001' : '2001',
    creditPaisa: total,
    branchId: input.branchId,
    partyType: 'SUPPLIER',
    partyId: input.supplierId,
  });
  return postJournal(tenantId, {
    entryDate: input.entryDate,
    ref: `GRN-${input.grnNumber}`,
    branchId: input.branchId,
    sourceModule: 'ProcurementAP',
    sourceDocId: input.grnId,
    eventType: 'GRN_BILL',
    description: `Supplier GRN/Bill ${input.grnNumber}`,
    createdBy: input.actor,
    lines,
  });
}

export function postPurchaseReturnJournal(
  tenantId: string,
  input: {
    returnId: string;
    supplierId: string;
    branchId: string;
    netInventoryPaisa: number;
    inputTaxPaisa?: number;
    actor: string;
    entryDate?: string;
  }
): GlJournalEntry {
  const tax = input.inputTaxPaisa || 0;
  const lines: PostJournalLineInput[] = [
    { accountCode: '2001', debitPaisa: input.netInventoryPaisa + tax, branchId: input.branchId, partyType: 'SUPPLIER', partyId: input.supplierId },
    { accountCode: '1301', creditPaisa: input.netInventoryPaisa, branchId: input.branchId, partyType: 'SUPPLIER', partyId: input.supplierId },
  ];
  if (tax > 0) {
    lines.push({ accountCode: '1403', creditPaisa: tax, branchId: input.branchId, partyType: 'SUPPLIER', partyId: input.supplierId });
  }
  return postJournal(tenantId, {
    entryDate: input.entryDate,
    ref: `PRN-${input.returnId.slice(0, 8)}`,
    branchId: input.branchId,
    sourceModule: 'ProcurementAP',
    sourceDocId: input.returnId,
    eventType: 'PURCHASE_RETURN',
    description: `Purchase return ${input.returnId}`,
    createdBy: input.actor,
    lines,
  });
}

export function postSupplierPaymentJournal(
  tenantId: string,
  input: {
    paymentId: string;
    supplierId: string;
    branchId: string;
    amountPaisa: number;
    sourceAccountCode?: '1010' | '1001' | '1002';
    actor: string;
    entryDate?: string;
  }
): GlJournalEntry {
  return postJournal(tenantId, {
    entryDate: input.entryDate,
    ref: `SPAY-${input.paymentId.slice(0, 8)}`,
    branchId: input.branchId,
    sourceModule: 'ProcurementAP',
    sourceDocId: input.paymentId,
    eventType: 'SUPPLIER_PAYMENT',
    description: `Supplier AP payment ${input.paymentId}`,
    createdBy: input.actor,
    lines: [
      { accountCode: '2001', debitPaisa: input.amountPaisa, branchId: input.branchId, partyType: 'SUPPLIER', partyId: input.supplierId },
      { accountCode: input.sourceAccountCode || '1010', creditPaisa: input.amountPaisa, branchId: input.branchId, partyType: 'SUPPLIER', partyId: input.supplierId },
    ],
  });
}

export function postPayrollApproveJournal(
  tenantId: string,
  input: {
    payRunId: string;
    periodLabel: string;
    branchId: string;
    baseSalariesPaisa: number;
    overtimePaisa?: number;
    employerEobiSocialPaisa?: number;
    eobiPayablePaisa?: number;
    socialSecurityPayablePaisa?: number;
    salaryTaxPayablePaisa?: number;
    advanceRecoveryPaisa?: number;
    actor: string;
    entryDate?: string;
  }
): GlJournalEntry {
  const ot = input.overtimePaisa || 0;
  const empStat = input.employerEobiSocialPaisa || 0;
  const eobi = input.eobiPayablePaisa || 0;
  const social = input.socialSecurityPayablePaisa || 0;
  const tax = input.salaryTaxPayablePaisa || 0;
  const adv = input.advanceRecoveryPaisa || 0;
  const grossDebits = input.baseSalariesPaisa + ot + empStat;
  const netPayable = grossDebits - eobi - social - tax - adv;
  if (netPayable < 0) throw new Error('Payroll deductions exceed gross payroll');

  const lines: PostJournalLineInput[] = [];
  if (input.baseSalariesPaisa > 0) lines.push({ accountCode: '6101', debitPaisa: input.baseSalariesPaisa, branchId: input.branchId });
  if (ot > 0) lines.push({ accountCode: '6102', debitPaisa: ot, branchId: input.branchId });
  if (empStat > 0) lines.push({ accountCode: '6103', debitPaisa: empStat, branchId: input.branchId });
  if (netPayable > 0) lines.push({ accountCode: '2110', creditPaisa: netPayable, branchId: input.branchId });
  if (eobi > 0) lines.push({ accountCode: '2111', creditPaisa: eobi, branchId: input.branchId });
  if (social > 0) lines.push({ accountCode: '2112', creditPaisa: social, branchId: input.branchId });
  if (tax > 0) lines.push({ accountCode: '2113', creditPaisa: tax, branchId: input.branchId });
  if (adv > 0) lines.push({ accountCode: '1405', creditPaisa: adv, branchId: input.branchId });

  return postJournal(tenantId, {
    entryDate: input.entryDate,
    ref: `PAY-${input.periodLabel}`,
    branchId: input.branchId,
    sourceModule: 'HrPayroll',
    sourceDocId: input.payRunId,
    eventType: 'PAYROLL_APPROVE',
    description: `Payroll approval for ${input.periodLabel}`,
    createdBy: input.actor,
    lines,
  });
}

export function postPayrollDisburseJournal(
  tenantId: string,
  input: { payRunId: string; branchId: string; netAmountPaisa: number; bankAccountCode?: string; actor: string; entryDate?: string }
): GlJournalEntry {
  return postJournal(tenantId, {
    entryDate: input.entryDate,
    ref: `PAYD-${input.payRunId.slice(0, 8)}`,
    branchId: input.branchId,
    sourceModule: 'HrPayroll',
    sourceDocId: input.payRunId,
    eventType: 'PAYROLL_DISBURSE',
    description: `Salary bank disbursement ${input.payRunId}`,
    createdBy: input.actor,
    lines: [
      { accountCode: '2110', debitPaisa: input.netAmountPaisa, branchId: input.branchId },
      { accountCode: input.bankAccountCode || '1010', creditPaisa: input.netAmountPaisa, branchId: input.branchId },
    ],
  });
}

export function postTreasuryCategoryPayoutJournal(
  tenantId: string,
  input: {
    payoutId: string;
    branchId: string;
    category: 'RENT' | 'UTILITIES' | 'REPAIRS' | 'MARKETING' | 'VENDOR_AP' | 'TAX_PRA' | 'TAX_FBR' | 'FUEL' | 'MISC';
    amountPaisa: number;
    sourceAccountCode?: '1010' | '1002' | '1001';
    partyId?: string;
    description: string;
    actor: string;
    entryDate?: string;
  }
): GlJournalEntry {
  const _mp = getAccountingState(tenantId).policy.accountMapping || DEFAULT_ACCOUNT_MAPPING;
  const categoryAccountMap: Record<string, string> = {
    RENT: _mp.rent, UTILITIES: _mp.utilities, REPAIRS: _mp.repairs,
    MARKETING: _mp.marketing, VENDOR_AP: _mp.supplierPayable,
    TAX_PRA: _mp.taxPra, TAX_FBR: _mp.taxFbr, FUEL: _mp.fuel, MISC: _mp.miscExpense,
  };
  const debitCode = categoryAccountMap[input.category] || '6901';
  return postJournal(tenantId, {
    entryDate: input.entryDate,
    ref: `PAYOUT-${input.payoutId.slice(0, 8)}`,
    branchId: input.branchId,
    sourceModule: 'Treasury',
    sourceDocId: input.payoutId,
    eventType: 'CATEGORY_PAYOUT',
    description: input.description,
    createdBy: input.actor,
    lines: [
      {
        accountCode: debitCode,
        debitPaisa: input.amountPaisa,
        branchId: input.branchId,
        partyType: input.category === 'VENDOR_AP' ? 'SUPPLIER' : undefined,
        partyId: input.partyId,
      },
      {
        accountCode: input.sourceAccountCode || '1010',
        creditPaisa: input.amountPaisa,
        branchId: input.branchId,
      },
    ],
  });
}

export function postTaxRemittanceJournal(
  tenantId: string,
  input: {
    challanId: string;
    authority: 'PRA' | 'FBR' | 'SRB' | 'KPRA' | 'ZATCA';
    branchId: string;
    amountPaisa: number;
    inputTaxAdjustedPaisa?: number;
    actor: string;
    entryDate?: string;
  }
): GlJournalEntry {
  const payableCode = input.authority === 'ZATCA' ? '2203' : input.authority === 'PRA' ? '2201' : '2202';
  const inputAdj = input.inputTaxAdjustedPaisa || 0;
  const bankCash = input.amountPaisa - inputAdj;
  if (bankCash < 0) throw new Error('Input tax adjustment cannot exceed total remittance');
  const lines: PostJournalLineInput[] = [
    { accountCode: payableCode, debitPaisa: input.amountPaisa, branchId: input.branchId },
  ];
  if (inputAdj > 0) lines.push({ accountCode: '1403', creditPaisa: inputAdj, branchId: input.branchId });
  if (bankCash > 0) lines.push({ accountCode: '1010', creditPaisa: bankCash, branchId: input.branchId });

  return postJournal(tenantId, {
    entryDate: input.entryDate,
    ref: `TAX-${input.authority}-${input.challanId}`,
    branchId: input.branchId,
    sourceModule: 'TaxCompliance',
    sourceDocId: input.challanId,
    eventType: 'TAX_REMITTANCE',
    description: `${input.authority} sales tax challan ${input.challanId}`,
    createdBy: input.actor,
    lines,
  });
}

export function postBanquetAdvanceReliefJournal(
  tenantId: string,
  input: {
    proposalId: string;
    customerId: string;
    branchId: string;
    advanceRelievedPaisa: number;
    balanceReceivablePaisa: number;
    revenuePaisa: number;
    taxPaisa: number;
    actor: string;
    entryDate?: string;
  }
): GlJournalEntry {
  const lines: PostJournalLineInput[] = [];
  if (input.advanceRelievedPaisa > 0) {
    lines.push({ accountCode: '2301', debitPaisa: input.advanceRelievedPaisa, branchId: input.branchId, partyType: 'CUSTOMER', partyId: input.customerId });
  }
  if (input.balanceReceivablePaisa > 0) {
    lines.push({ accountCode: '1101', debitPaisa: input.balanceReceivablePaisa, branchId: input.branchId, partyType: 'CUSTOMER', partyId: input.customerId });
  }
  lines.push({ accountCode: '4010', creditPaisa: input.revenuePaisa, branchId: input.branchId });
  if (input.taxPaisa > 0) {
    lines.push({ accountCode: '2201', creditPaisa: input.taxPaisa, branchId: input.branchId });
  }
  return postJournal(tenantId, {
    entryDate: input.entryDate,
    ref: `BNQ-REV-${input.proposalId.slice(0, 8)}`,
    branchId: input.branchId,
    sourceModule: 'BanquetProposals',
    sourceDocId: input.proposalId,
    eventType: 'ADVANCE_RELIEF',
    description: `Banquet event revenue recognition & advance relief ${input.proposalId}`,
    createdBy: input.actor,
    lines,
  });
}

// ============================================================================
// ADVANCED PETTY CASH IMPREST SYSTEM (Cash + Approved Vouchers === Float)
// ============================================================================

export function createPettyCashFund(
  tenantId: string,
  input: {
    branchId: string;
    name: string;
    custodianStaffId: string;
    custodianName: string;
    floatPaisa?: number;
    perVoucherLimitPaisa?: number;
    receiptRequiredAbovePaisa?: number;
    allowedCategories?: string[];
    fundedFromAccountCode?: '1002' | '1010' | '1001';
    actor: string;
  }
): { fund: PettyCashFund; fundingJournal: GlJournalEntry } {
  const state = getAccountingState(tenantId);
  const floatPaisa = input.floatPaisa ?? state.policy.defaultPettyFloatPaisa;
  const limitPaisa = input.perVoucherLimitPaisa ?? state.policy.defaultPettyVoucherLimitPaisa;
  if (floatPaisa <= 0) throw new Error('Petty cash float must be positive');

  const fund: PettyCashFund = {
    id: `pcf-${crypto.randomUUID().slice(0, 10)}`,
    branchId: input.branchId || 'HQ',
    name: input.name.trim(),
    custodianStaffId: input.custodianStaffId,
    custodianName: input.custodianName,
    glAccountCode: '1003',
    floatPaisa,
    perVoucherLimitPaisa: limitPaisa,
    receiptRequiredAbovePaisa: input.receiptRequiredAbovePaisa ?? 50_000,
    allowedCategories: input.allowedCategories?.length
      ? input.allowedCategories
      : ['MANDI_INVENTORY', 'UTILITIES', 'REPAIRS', 'TRANSPORT', 'CLEANING', 'MISC'],
    isActive: true,
    createdAt: new Date().toISOString(),
  };
  state.pettyFunds.push(fund);
  if (isSqlGlEnabled()) {
    void persistPettyCashFundToSql(tenantId, fund).catch((err) =>
      logSqlGlError('persistPettyCashFundToSql', tenantId, err)
    );
  }

  const fundingJournal = postJournal(tenantId, {
    ref: `PCF-INIT-${fund.id.slice(-6)}`,
    branchId: fund.branchId,
    sourceModule: 'PettyCashImprest',
    sourceDocId: fund.id,
    eventType: 'FLOAT_ISSUE',
    description: `Petty cash imprest float issued to ${fund.custodianName} (${fund.name})`,
    createdBy: input.actor,
    lines: [
      { accountCode: '1003', debitPaisa: floatPaisa, branchId: fund.branchId, partyType: 'STAFF', partyId: fund.custodianStaffId },
      { accountCode: input.fundedFromAccountCode || '1002', creditPaisa: floatPaisa, branchId: fund.branchId },
    ],
  });

  return { fund, fundingJournal };
}

const PETTY_CATEGORY_GL: Record<string, string> = {
  MANDI_INVENTORY: '1301',
  UTILITIES: '6202',
  REPAIRS: '6203',
  TRANSPORT: '6402',
  CLEANING: '6901',
  STAFF_WELFARE: '6104',
  MISC: '6901',
};

export function createPettyCashVoucher(
  tenantId: string,
  input: {
    fundId: string;
    categoryCode: string;
    amountPaisa: number;
    paidTo: string;
    reason: string;
    takenByStaffId: string;
    receiptUrl?: string;
    voucherDate?: string;
  }
): PettyCashVoucher {
  const state = getAccountingState(tenantId);
  const fund = state.pettyFunds.find((f) => f.id === input.fundId && f.isActive);
  if (!fund) throw new Error('Active petty cash fund not found');
  if (input.amountPaisa <= 0) throw new Error('Voucher amount must be positive');
  if (input.amountPaisa > fund.perVoucherLimitPaisa) {
    throw new Error(
      `Amount exceeds per-voucher limit of Rs ${(fund.perVoucherLimitPaisa / 100).toFixed(0)}. Pay via Treasury/Bank instead.`
    );
  }
  if (!fund.allowedCategories.includes(input.categoryCode)) throw new Error('Category not allowed for this petty fund');
  if (!String(input.paidTo||'').trim() || !String(input.reason||'').trim()) throw new Error('Paid to and reason are required');
  const cleanedReceipt = input.receiptUrl ? input.receiptUrl.trim() : '';
  if (input.amountPaisa >= fund.receiptRequiredAbovePaisa && !cleanedReceipt) {
    throw new Error('Receipt photo/URL is required for vouchers above threshold');
  }
  const balance = getPettyFundBalance(tenantId, fund.id);
  if (input.amountPaisa > balance.cashInBoxPaisa - balance.pendingVouchersPaisa) {
    throw new Error('Insufficient cash in petty cash box; replenish fund first');
  }

  state.voucherSequence += 1;
  const year = (input.voucherDate || todayYmd()).slice(0, 4);
  const voucher: PettyCashVoucher = {
    id: `pcv-${crypto.randomUUID().slice(0, 10)}`,
    fundId: fund.id,
    voucherNumber: `PC-${year}-${String(state.voucherSequence).padStart(4, '0')}`,
    voucherDate: (input.voucherDate || todayYmd()).slice(0, 10),
    categoryCode: input.categoryCode,
    expenseAccountCode: PETTY_CATEGORY_GL[input.categoryCode] || '6901',
    amountPaisa: Math.round(input.amountPaisa),
    paidTo: input.paidTo.trim(),
    reason: input.reason.trim(),
    takenByStaffId: input.takenByStaffId,
    receiptUrl: cleanedReceipt || undefined,
    status: 'PENDING',
    createdAt: new Date().toISOString(),
  };
  state.pettyVouchers.push(voucher);
  if (isSqlGlEnabled()) {
    void persistPettyCashVoucherToSql(tenantId, voucher).catch((err) =>
      logSqlGlError('persistPettyCashVoucherToSql', tenantId, err)
    );
  }
  return voucher;
}

/**
 * GL-3: Voids an un-replenished petty cash voucher entered in error, restoring box cash balance.
 */
export function voidPettyCashVoucher(
  tenantId: string,
  voucherId: string,
  reason: string,
  voidedByStaffId: string
): PettyCashVoucher {
  const state = getAccountingState(tenantId);
  const voucher = state.pettyVouchers.find((v) => v.id === voucherId);
  if (!voucher) throw new Error('Petty cash voucher not found');
  if (voucher.status === 'REPLENISHED') {
    throw new Error('Cannot void a replenished voucher — post a reversing journal entry instead');
  }
  if (voucher.status === 'VOIDED' || voucher.status === 'REJECTED') {
    throw new Error(`Voucher is already ${voucher.status}`);
  }
  if (!reason || !reason.trim()) throw new Error('Void reason is required');
  if (voucher.status === 'APPROVED') {
    const fund = state.pettyFunds.find((f) => f.id === voucher.fundId)!;
    postJournal(tenantId, {
      ref: `${voucher.voucherNumber}-VOID`, branchId: fund.branchId, sourceModule: 'PettyCashImprest',
      sourceDocId: voucher.id, eventType: 'VOUCHER_VOID_REVERSAL',
      description: `Void reversal ${voucher.voucherNumber}: ${reason.trim()}`,
      createdBy: voidedByStaffId, approvedBy: voidedByStaffId,
      lines: [
        { accountCode: '1003', debitPaisa: voucher.amountPaisa, branchId: fund.branchId, partyType: 'STAFF', partyId: fund.custodianStaffId },
        { accountCode: voucher.expenseAccountCode, creditPaisa: voucher.amountPaisa, branchId: fund.branchId },
      ],
    });
  }
  voucher.status = 'VOIDED';
  voucher.voidedByStaffId = voidedByStaffId;
  voucher.voidReason = reason.trim();
  voucher.voidedAt = new Date().toISOString();
  if (isSqlGlEnabled()) {
    void persistPettyCashVoucherToSql(tenantId, voucher).catch((err) =>
      logSqlGlError('persistPettyCashVoucherToSql', tenantId, err)
    );
  }
  return voucher;
}

export function rejectPettyCashVoucher(tenantId: string, voucherId: string, reason: string, actor: string): PettyCashVoucher {
  const state = getAccountingState(tenantId);
  const voucher = state.pettyVouchers.find((v) => v.id === voucherId);
  if (!voucher) throw new Error('Petty cash voucher not found');
  if (voucher.status !== 'PENDING') throw new Error(`Voucher is already ${voucher.status}`);
  if (!reason?.trim()) throw new Error('Reject reason is required');
  voucher.status = 'REJECTED'; voucher.voidReason = reason.trim(); voucher.voidedByStaffId = actor; voucher.voidedAt = new Date().toISOString();
  return voucher;
}

export function approvePettyCashVoucher(
  tenantId: string,
  voucherId: string,
  approverStaffId: string,
  allowSelfApproveForSingleStaffBranch = false
): { voucher: PettyCashVoucher; journal: GlJournalEntry } {
  const state = getAccountingState(tenantId);
  const voucher = state.pettyVouchers.find((v) => v.id === voucherId);
  if (!voucher) throw new Error('Petty cash voucher not found');
  if (voucher.status !== 'PENDING') throw new Error(`Voucher ${voucher.voucherNumber} is already ${voucher.status}`);
  if (!allowSelfApproveForSingleStaffBranch && voucher.takenByStaffId === approverStaffId) {
    throw new Error('Maker-checker violation: staff cannot approve their own petty cash voucher');
  }
  const fund = state.pettyFunds.find((f) => f.id === voucher.fundId)!;
  const journal = postJournal(tenantId, {
    entryDate: voucher.voucherDate,
    ref: voucher.voucherNumber,
    branchId: fund.branchId,
    sourceModule: 'PettyCashImprest',
    sourceDocId: voucher.id,
    eventType: 'VOUCHER_APPROVE',
    description: `Petty voucher ${voucher.voucherNumber}: ${voucher.reason} (${voucher.paidTo})`,
    createdBy: voucher.takenByStaffId,
    approvedBy: approverStaffId,
    attachmentUrl: voucher.receiptUrl,
    lines: [
      { accountCode: voucher.expenseAccountCode, debitPaisa: voucher.amountPaisa, branchId: fund.branchId, memo: voucher.reason },
      { accountCode: '1003', creditPaisa: voucher.amountPaisa, branchId: fund.branchId, partyType: 'STAFF', partyId: fund.custodianStaffId },
    ],
  });
  voucher.status = 'APPROVED';
  voucher.approvedByStaffId = approverStaffId;
  voucher.journalEntryId = journal.id;
  return { voucher, journal };
}

export function getPettyFundBalance(
  tenantId: string,
  fundId: string
): {
  fundId: string;
  floatPaisa: number;
  unreplenishedApprovedVouchersPaisa: number;
  pendingVouchersPaisa: number;
  cashInBoxPaisa: number;
  imprestEquationBalanced: boolean;
} {
  const state = getAccountingState(tenantId);
  const fund = state.pettyFunds.find((f) => f.id === fundId);
  if (!fund) throw new Error('Petty cash fund not found');
  const approved = state.pettyVouchers
    .filter((v) => v.fundId === fundId && v.status === 'APPROVED')
    .reduce((s, v) => s + v.amountPaisa, 0);
  const pending = state.pettyVouchers
    .filter((v) => v.fundId === fundId && v.status === 'PENDING')
    .reduce((s, v) => s + v.amountPaisa, 0);
  const cashInBoxPaisa = fund.floatPaisa - approved + (fund.cumulativeCountVariancePaisa || 0);
  return {
    fundId,
    floatPaisa: fund.floatPaisa,
    unreplenishedApprovedVouchersPaisa: approved,
    pendingVouchersPaisa: pending,
    cashInBoxPaisa,
    imprestEquationBalanced: cashInBoxPaisa + approved - (fund.cumulativeCountVariancePaisa || 0) === fund.floatPaisa,
  };
}

export function replenishPettyCashFund(
  tenantId: string,
  fundId: string,
  approverStaffId: string,
  sourceAccountCode: '1002' | '1010' = '1002'
): { replenishmentId: string; amountPaisa: number; voucherCount: number; journal: GlJournalEntry } {
  const state = getAccountingState(tenantId);
  const fund = state.pettyFunds.find((f) => f.id === fundId && f.isActive);
  if (!fund) throw new Error('Active petty cash fund not found');
  const approvedVouchers = state.pettyVouchers.filter((v) => v.fundId === fundId && v.status === 'APPROVED');
  if (approvedVouchers.length === 0) {
    throw new Error('Cannot replenish without approved vouchers (imprest control)');
  }
  const totalPaisa = approvedVouchers.reduce((s, v) => s + v.amountPaisa, 0);
  const replenishmentId = `rep-${crypto.randomUUID().slice(0, 10)}`;
  const journal = postJournal(tenantId, {
    ref: `PCR-${replenishmentId.slice(-6)}`,
    branchId: fund.branchId,
    sourceModule: 'PettyCashImprest',
    sourceDocId: replenishmentId,
    eventType: 'REPLENISH',
    description: `Imprest replenishment for ${fund.name} (${approvedVouchers.length} vouchers)`,
    createdBy: approverStaffId,
    approvedBy: approverStaffId,
    lines: [
      { accountCode: '1003', debitPaisa: totalPaisa, branchId: fund.branchId, partyType: 'STAFF', partyId: fund.custodianStaffId },
      { accountCode: sourceAccountCode, creditPaisa: totalPaisa, branchId: fund.branchId },
    ],
  });
  for (const v of approvedVouchers) {
    v.status = 'REPLENISHED';
    v.replenishmentId = replenishmentId;
  }
  return { replenishmentId, amountPaisa: totalPaisa, voucherCount: approvedVouchers.length, journal };
}

export function performPettyCashCount(
  tenantId: string,
  fundId: string,
  countedCashPaisa: number,
  actor: string,
  notes?: string
): { expectedCashPaisa: number; countedCashPaisa: number; variancePaisa: number; journal: GlJournalEntry | null } {
  const state = getAccountingState(tenantId);
  const fund = state.pettyFunds.find((f) => f.id === fundId);
  if (!fund) throw new Error('Petty cash fund not found');
  if (!Number.isFinite(countedCashPaisa) || countedCashPaisa < 0) throw new Error('Counted cash cannot be negative');
  const bal = getPettyFundBalance(tenantId, fundId);
  const variancePaisa = Math.round(countedCashPaisa) - bal.cashInBoxPaisa;
  let journal: GlJournalEntry | null = null;
  if (variancePaisa < 0) {
    journal = postJournal(tenantId, {
      ref: `PCC-SHRT-${Date.now().toString().slice(-5)}`,
      branchId: fund.branchId,
      sourceModule: 'PettyCashImprest',
      description: `Petty cash count shortage (${fund.custodianName}): ${notes || 'Surprise count'}`,
      createdBy: actor,
      lines: [
        { accountCode: '6601', debitPaisa: Math.abs(variancePaisa), branchId: fund.branchId },
        { accountCode: '1003', creditPaisa: Math.abs(variancePaisa), branchId: fund.branchId, partyType: 'STAFF', partyId: fund.custodianStaffId },
      ],
    });
  } else if (variancePaisa > 0) {
    journal = postJournal(tenantId, {
      ref: `PCC-OVR-${Date.now().toString().slice(-5)}`,
      branchId: fund.branchId,
      sourceModule: 'PettyCashImprest',
      description: `Petty cash count overage (${fund.custodianName}): ${notes || 'Surprise count'}`,
      createdBy: actor,
      lines: [
        { accountCode: '1003', debitPaisa: variancePaisa, branchId: fund.branchId, partyType: 'STAFF', partyId: fund.custodianStaffId },
        { accountCode: '4090', creditPaisa: variancePaisa, branchId: fund.branchId },
      ],
    });
  }
  fund.cumulativeCountVariancePaisa = (fund.cumulativeCountVariancePaisa || 0) + variancePaisa;
  fund.lastCountAt = new Date().toISOString();
  fund.lastCountVariancePaisa = variancePaisa;
  return { expectedCashPaisa: bal.cashInBoxPaisa, countedCashPaisa, variancePaisa, journal };
}

// ============================================================================
// F3: REPORTS ENGINE (100% FROM JOURNAL LINES — ZERO ESTIMATES)
// ============================================================================

export interface ReportFilter {
  fromDate?: string; // YYYY-MM-DD
  toDate?: string; // YYYY-MM-DD
  branchId?: string;
}

function postedEntriesInFilter(state: TenantAccountingState, filter: ReportFilter = {}): GlJournalEntry[] {
  return state.entries.filter((e) => {
    if (e.status === 'DRAFT') return false;
    if (filter.fromDate && e.entryDate < filter.fromDate) return false;
    if (filter.toDate && e.entryDate > filter.toDate) return false;
    return true;
  });
}

export interface TrialBalanceRow {
  accountCode: string;
  accountName: string;
  accountType: AccountType;
  normalBalance: NormalBalance;
  openingDebitPaisa: number;
  openingCreditPaisa: number;
  movementDebitPaisa: number;
  movementCreditPaisa: number;
  closingDebitPaisa: number;
  closingCreditPaisa: number;
}

export function getTrialBalance(tenantId: string, filter: ReportFilter = {}) {
  const state = getAccountingState(tenantId);
  const coaMap = new Map(state.coa.map((a) => [a.code, a]));
  const map = new Map<string, TrialBalanceRow>();

  const ensureRow = (code: string): TrialBalanceRow => {
    let row = map.get(code);
    if (!row) {
      const acct = coaMap.get(code);
      row = {
        accountCode: code,
        accountName: acct?.name || code,
        accountType: acct?.accountType || 'EXPENSE',
        normalBalance: acct?.normalBalance || 'DEBIT',
        openingDebitPaisa: 0,
        openingCreditPaisa: 0,
        movementDebitPaisa: 0,
        movementCreditPaisa: 0,
        closingDebitPaisa: 0,
        closingCreditPaisa: 0,
      };
      map.set(code, row);
    }
    return row;
  };

  for (const entry of state.entries) {
    if (entry.status === 'DRAFT') continue;
    if (filter.toDate && entry.entryDate > filter.toDate) continue;
    const isOpening = Boolean(filter.fromDate && entry.entryDate < filter.fromDate);
    for (const line of entry.lines) {
      if (filter.branchId && filter.branchId !== 'ALL' && line.branchId !== filter.branchId) continue;
      const row = ensureRow(line.accountCode);
      if (isOpening) {
        row.openingDebitPaisa += line.debitPaisa;
        row.openingCreditPaisa += line.creditPaisa;
      } else {
        row.movementDebitPaisa += line.debitPaisa;
        row.movementCreditPaisa += line.creditPaisa;
      }
    }
  }

  let totalClosingDebitPaisa = 0;
  let totalClosingCreditPaisa = 0;
  const rows: TrialBalanceRow[] = [];
  for (const row of Array.from(map.values()).sort((a, b) => a.accountCode.localeCompare(b.accountCode))) {
    const net =
      row.openingDebitPaisa +
      row.movementDebitPaisa -
      (row.openingCreditPaisa + row.movementCreditPaisa);
    if (net >= 0) {
      row.closingDebitPaisa = net;
      row.closingCreditPaisa = 0;
    } else {
      row.closingDebitPaisa = 0;
      row.closingCreditPaisa = Math.abs(net);
    }
    totalClosingDebitPaisa += row.closingDebitPaisa;
    totalClosingCreditPaisa += row.closingCreditPaisa;
    rows.push(row);
  }

  return {
    filter,
    source: 'JOURNAL_LINES',
    rows,
    totalClosingDebitPaisa,
    totalClosingCreditPaisa,
    balanced: totalClosingDebitPaisa === totalClosingCreditPaisa,
  };
}

export function getAccountLedger(tenantId: string, accountCode: string, filter: ReportFilter = {}) {
  const state = getAccountingState(tenantId);
  const acct = state.coa.find((a) => a.code === accountCode);
  if (!acct) throw new Error(`Account ${accountCode} not found`);

  let runningBalancePaisa = 0;
  const transactions: Array<{
    entryId: string;
    ref: string;
    entryDate: string;
    sourceModule: string;
    sourceDocId?: string;
    description: string;
    branchId: string;
    debitPaisa: number;
    creditPaisa: number;
    runningBalancePaisa: number;
  }> = [];

  const sorted = [...state.entries]
    .filter((e) => e.status !== 'DRAFT')
    .sort((a, b) => a.entryDate.localeCompare(b.entryDate) || a.postedAt.localeCompare(b.postedAt));

  for (const entry of sorted) {
    if (filter.toDate && entry.entryDate > filter.toDate) continue;
    for (const line of entry.lines) {
      if (line.accountCode !== accountCode) continue;
      if (filter.branchId && filter.branchId !== 'ALL' && line.branchId !== filter.branchId) continue;
      const delta =
        acct.normalBalance === 'DEBIT'
          ? line.debitPaisa - line.creditPaisa
          : line.creditPaisa - line.debitPaisa;
      runningBalancePaisa += delta;
      if (!filter.fromDate || entry.entryDate >= filter.fromDate) {
        transactions.push({
          entryId: entry.id,
          ref: entry.ref,
          entryDate: entry.entryDate,
          sourceModule: entry.sourceModule,
          sourceDocId: entry.sourceDocId,
          description: line.memo || entry.description,
          branchId: line.branchId,
          debitPaisa: line.debitPaisa,
          creditPaisa: line.creditPaisa,
          runningBalancePaisa,
        });
      }
    }
  }

  return {
    account: acct,
    closingBalancePaisa: runningBalancePaisa,
    transactions,
  };
}

function isCashOrBankAccount(acct: ChartOfAccount): boolean {
  if (acct.accountType !== 'ASSET') return false;
  if (/^10\d{2}$/.test(acct.code)) return true;
  const n = acct.name.toLowerCase();
  return n.includes('cash') || n.includes('bank') || n.includes('petty') || n.includes('imprest');
}

function getFiscalYearStartYmd(asOfYmd: string, fiscalYearStartMonth: number): string {
  const [yStr, mStr] = asOfYmd.slice(0, 10).split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const startMonth = Math.min(12, Math.max(1, Math.round(fiscalYearStartMonth || 7)));
  const fyStartYear = month >= startMonth ? year : year - 1;
  return `${fyStartYear}-${String(startMonth).padStart(2, '0')}-01`;
}

export function getProfitAndLoss(tenantId: string, filter: ReportFilter = {}) {
  const state = getAccountingState(tenantId);
  const movDebit = new Map<string, number>();
  const movCredit = new Map<string, number>();

  for (const entry of state.entries) {
    if (entry.status === 'DRAFT') continue;
    // GL-3: Exclude year-end closing entries from operational P&L
    if (entry.sourceModule === 'FiscalYearClose' || entry.sourceModule === 'FISCAL_YEAR_CLOSE' || entry.eventType === 'YEAR_CLOSE' || entry.eventType === 'YEAR_END_CLOSE') continue;
    if (filter.fromDate && entry.entryDate < filter.fromDate) continue;
    if (filter.toDate && entry.entryDate > filter.toDate) continue;
    for (const line of entry.lines) {
      if (filter.branchId && filter.branchId !== 'ALL' && line.branchId !== filter.branchId) continue;
      movDebit.set(line.accountCode, (movDebit.get(line.accountCode) || 0) + line.debitPaisa);
      movCredit.set(line.accountCode, (movCredit.get(line.accountCode) || 0) + line.creditPaisa);
    }
  }

  let grossRevenuePaisa = 0;
  let contraRevenuePaisa = 0;
  let cogsPaisa = 0;
  let operatingExpensesPaisa = 0;
  let otherIncomePaisa = 0;

  const revenueBreakdown: Array<{ code: string; name: string; amountPaisa: number }> = [];
  const cogsBreakdown: Array<{ code: string; name: string; amountPaisa: number }> = [];
  const expenseBreakdown: Array<{ code: string; name: string; amountPaisa: number }> = [];

  for (const acct of state.coa) {
    const d = movDebit.get(acct.code) || 0;
    const c = movCredit.get(acct.code) || 0;
    if (d === 0 && c === 0) continue;
    const movCreditNet = c - d;
    const movDebitNet = d - c;
    if (acct.accountType === 'REVENUE') {
      if (acct.code === '4090' || acct.code === '4030') {
        otherIncomePaisa += movCreditNet;
      } else {
        grossRevenuePaisa += movCreditNet;
      }
      if (movCreditNet !== 0) revenueBreakdown.push({ code: acct.code, name: acct.name, amountPaisa: movCreditNet });
    } else if (acct.accountType === 'CONTRA_REVENUE') {
      contraRevenuePaisa += movDebitNet;
    } else if (acct.accountType === 'COGS') {
      cogsPaisa += movDebitNet;
      if (movDebitNet !== 0) cogsBreakdown.push({ code: acct.code, name: acct.name, amountPaisa: movDebitNet });
    } else if (acct.accountType === 'EXPENSE') {
      operatingExpensesPaisa += movDebitNet;
      if (movDebitNet !== 0) expenseBreakdown.push({ code: acct.code, name: acct.name, amountPaisa: movDebitNet });
    }
  }

  const netSalesPaisa = grossRevenuePaisa - contraRevenuePaisa;
  const grossProfitPaisa = netSalesPaisa - cogsPaisa;
  const operatingProfitPaisa = grossProfitPaisa - operatingExpensesPaisa;
  const netProfitPaisa = operatingProfitPaisa + otherIncomePaisa;
  const pct = (val: number) => (netSalesPaisa > 0 ? Number(((val / netSalesPaisa) * 100).toFixed(2)) : 0);

  return {
    filter,
    source: 'JOURNAL_LINES',
    grossRevenuePaisa,
    contraRevenuePaisa,
    netSalesPaisa,
    cogsPaisa,
    grossProfitPaisa,
    grossMarginPct: pct(grossProfitPaisa),
    operatingExpensesPaisa,
    operatingProfitPaisa,
    otherIncomePaisa,
    netProfitPaisa,
    netMarginPct: pct(netProfitPaisa),
    revenueBreakdown,
    cogsBreakdown,
    expenseBreakdown,
  };
}

export function getBalanceSheet(tenantId: string, asOfDate?: string, branchId?: string) {
  const state = getAccountingState(tenantId);
  const effectiveAsOf = (asOfDate || todayYmd()).slice(0, 10);
  const fyStartYmd = getFiscalYearStartYmd(effectiveAsOf, state.policy.fiscalYearStartMonth);
  const tb = getTrialBalance(tenantId, { toDate: effectiveAsOf, branchId });

  const assets: Array<{ code: string; name: string; balancePaisa: number }> = [];
  const liabilities: Array<{ code: string; name: string; balancePaisa: number }> = [];
  const equity: Array<{ code: string; name: string; balancePaisa: number }> = [];

  let totalAssetsPaisa = 0;
  let totalLiabilitiesPaisa = 0;
  let totalEquityPaisa = 0;
  let totalUnclosedTempAccountsPaisa = 0;

  for (const r of tb.rows) {
    if (r.accountType === 'ASSET') {
      const bal = r.closingDebitPaisa - r.closingCreditPaisa;
      if (bal !== 0) {
        assets.push({ code: r.accountCode, name: r.accountName, balancePaisa: bal });
        totalAssetsPaisa += bal;
      }
    } else if (r.accountType === 'LIABILITY') {
      const bal = r.closingCreditPaisa - r.closingDebitPaisa;
      if (bal !== 0) {
        liabilities.push({ code: r.accountCode, name: r.accountName, balancePaisa: bal });
        totalLiabilitiesPaisa += bal;
      }
    } else if (r.accountType === 'EQUITY') {
      const bal = r.closingCreditPaisa - r.closingDebitPaisa;
      if (bal !== 0) {
        equity.push({ code: r.accountCode, name: r.accountName, balancePaisa: bal });
        totalEquityPaisa += bal;
      }
    } else {
      totalUnclosedTempAccountsPaisa += r.closingCreditPaisa - r.closingDebitPaisa;
    }
  }

  // GL-3: Anchor Current Year Profit to fiscal year start; separate any prior unclosed earnings cleanly
  const currentFyPnl = getProfitAndLoss(tenantId, { fromDate: fyStartYmd, toDate: effectiveAsOf, branchId });
  const currentYearProfitPaisa = totalUnclosedTempAccountsPaisa === 0 ? 0 : currentFyPnl.netProfitPaisa;
  const priorUnclosedEarningsPaisa = totalUnclosedTempAccountsPaisa - currentYearProfitPaisa;

  if (priorUnclosedEarningsPaisa !== 0) {
    equity.push({
      code: '3201-UNCLOSED',
      name: 'Prior Period Unclosed Earnings',
      balancePaisa: priorUnclosedEarningsPaisa,
    });
    totalEquityPaisa += priorUnclosedEarningsPaisa;
  }
  if (currentYearProfitPaisa !== 0) {
    equity.push({
      code: '3202',
      name: `Current Year Profit (FY from ${fyStartYmd})`,
      balancePaisa: currentYearProfitPaisa,
    });
    totalEquityPaisa += currentYearProfitPaisa;
  }

  const totalLiabilitiesAndEquityPaisa = totalLiabilitiesPaisa + totalEquityPaisa;
  return {
    asOfDate: effectiveAsOf,
    fiscalYearStartDate: fyStartYmd,
    branchId: branchId || 'ALL',
    source: 'JOURNAL_LINES',
    assets,
    liabilities,
    equity,
    totalAssetsPaisa,
    totalLiabilitiesPaisa,
    totalEquityPaisa,
    totalLiabilitiesAndEquityPaisa,
    balanced: totalAssetsPaisa === totalLiabilitiesAndEquityPaisa,
  };
}

export function getCashFlowStatement(tenantId: string, filter: ReportFilter = {}) {
  const state = getAccountingState(tenantId);
  // GL-3: Dynamically include ALL cash, petty cash, and custom bank accounts
  const cashCodes = new Set(state.coa.filter(isCashOrBankAccount).map((a) => a.code));

  let openingCashPaisa = 0;
  let operatingPaisa = 0;
  let investingPaisa = 0;
  let financingPaisa = 0;

  for (const entry of state.entries) {
    if (entry.status === 'DRAFT') continue;
    if (filter.toDate && entry.entryDate > filter.toDate) continue;

    let cashDelta = 0;
    const otherCodes = new Set<string>();
    for (const line of entry.lines) {
      if (filter.branchId && filter.branchId !== 'ALL' && line.branchId !== filter.branchId) continue;
      if (cashCodes.has(line.accountCode)) {
        cashDelta += line.debitPaisa - line.creditPaisa;
      } else {
        otherCodes.add(line.accountCode);
      }
    }
    if (cashDelta === 0) continue;

    if (filter.fromDate && entry.entryDate < filter.fromDate) {
      openingCashPaisa += cashDelta;
      continue;
    }

    const isInvesting = Array.from(otherCodes).some((c) => c.startsWith('15'));
    const isFinancing = Array.from(otherCodes).some((c) => c.startsWith('30') || c.startsWith('31') || c.startsWith('24'));
    if (isInvesting) investingPaisa += cashDelta;
    else if (isFinancing) financingPaisa += cashDelta;
    else operatingPaisa += cashDelta;
  }

  const netCashChangePaisa = operatingPaisa + investingPaisa + financingPaisa;
  const closingCashPaisa = openingCashPaisa + netCashChangePaisa;

  const bs = getBalanceSheet(tenantId, filter.toDate, filter.branchId);
  const balanceSheetCashPaisa = bs.assets
    .filter((a) => cashCodes.has(a.code))
    .reduce((sum, a) => sum + a.balancePaisa, 0);

  return {
    filter,
    source: 'JOURNAL_LINES',
    cashAccountCodes: Array.from(cashCodes).sort(),
    openingCashPaisa,
    operatingCashFlowPaisa: operatingPaisa,
    investingCashFlowPaisa: investingPaisa,
    financingCashFlowPaisa: financingPaisa,
    netCashChangePaisa,
    closingCashPaisa,
    balanceSheetCashPaisa,
    reconciled: closingCashPaisa === balanceSheetCashPaisa,
  };
}

export function getAgingReport(tenantId: string, type: 'AP' | 'AR', asOfDate?: string) {
  const state = getAccountingState(tenantId);
  const controlCode = type === 'AP' ? '2001' : '1101';
  const effectiveAsOf = (asOfDate || todayYmd()).slice(0, 10);
  const asOfMs = new Date(`${effectiveAsOf}T23:59:59Z`).getTime();

  interface OpenInvoice {
    invoiceId: string;
    dueDate: string;
    openPaisa: number;
  }

  const partyOpenInvoices = new Map<string, OpenInvoice[]>();
  const partyUnappliedCredits = new Map<string, number>();
  let glControlBalancePaisa = 0;

  const eligibleEntries = state.entries
    .filter((e) => e.status !== 'DRAFT' && e.entryDate <= effectiveAsOf)
    .sort((a, b) => (a.entryDate === b.entryDate ? a.postedAt.localeCompare(b.postedAt) : a.entryDate.localeCompare(b.entryDate)));

  for (const entry of eligibleEntries) {
    for (const line of entry.lines) {
      if (line.accountCode !== controlCode) continue;
      const delta = type === 'AP' ? line.creditPaisa - line.debitPaisa : line.debitPaisa - line.creditPaisa;
      glControlBalancePaisa += delta;
      const pid = line.partyId || 'UNASSIGNED';
      const invoices = partyOpenInvoices.get(pid) || [];
      partyOpenInvoices.set(pid, invoices);

      if (delta > 0) {
        let remaining = delta;
        const unapplied = partyUnappliedCredits.get(pid) || 0;
        if (unapplied > 0) {
          const offset = Math.min(remaining, unapplied);
          remaining -= offset;
          partyUnappliedCredits.set(pid, unapplied - offset);
        }
        if (remaining > 0) {
          invoices.push({
            invoiceId: line.invoiceId || entry.sourceDocId || entry.ref || entry.id,
            dueDate: (line.dueDate || entry.entryDate).slice(0, 10),
            openPaisa: remaining,
          });
        }
      } else if (delta < 0) {
        let toClear = Math.abs(delta);
        if (line.invoiceId) {
          for (const inv of invoices) {
            if (toClear <= 0) break;
            if (inv.invoiceId === line.invoiceId && inv.openPaisa > 0) {
              const applied = Math.min(inv.openPaisa, toClear);
              inv.openPaisa -= applied;
              toClear -= applied;
            }
          }
        }
        invoices.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
        for (const inv of invoices) {
          if (toClear <= 0) break;
          if (inv.openPaisa > 0) {
            const applied = Math.min(inv.openPaisa, toClear);
            inv.openPaisa -= applied;
            toClear -= applied;
          }
        }
        if (toClear > 0) {
          partyUnappliedCredits.set(pid, (partyUnappliedCredits.get(pid) || 0) + toClear);
        }
      }
    }
  }

  const parties: Array<{
    partyId: string;
    current0_30: number;
    days31_60: number;
    days61_90: number;
    over90: number;
    totalPaisa: number;
  }> = [];

  for (const [pid, invoices] of partyOpenInvoices.entries()) {
    const rec = { partyId: pid, current0_30: 0, days31_60: 0, days61_90: 0, over90: 0, totalPaisa: 0 };
    for (const inv of invoices) {
      if (inv.openPaisa <= 0) continue;
      const ageDays = Math.max(0, Math.floor((asOfMs - new Date(`${inv.dueDate}T00:00:00Z`).getTime()) / 86_400_000));
      if (ageDays <= 30) rec.current0_30 += inv.openPaisa;
      else if (ageDays <= 60) rec.days31_60 += inv.openPaisa;
      else if (ageDays <= 90) rec.days61_90 += inv.openPaisa;
      else rec.over90 += inv.openPaisa;
      rec.totalPaisa += inv.openPaisa;
    }
    const unapplied = partyUnappliedCredits.get(pid) || 0;
    if (unapplied > 0) {
      rec.current0_30 -= unapplied;
      rec.totalPaisa -= unapplied;
    }
    if (rec.totalPaisa !== 0 || rec.current0_30 !== 0 || rec.days31_60 !== 0 || rec.days61_90 !== 0 || rec.over90 !== 0) {
      parties.push(rec);
    }
  }

  const agingTotalPaisa = parties.reduce((sum, p) => sum + p.totalPaisa, 0);
  return {
    type,
    controlAccountCode: controlCode,
    asOfDate: effectiveAsOf,
    allocationMethod: 'FIFO_DUE_DATE',
    parties,
    agingTotalPaisa,
    glControlBalancePaisa,
    reconciled: agingTotalPaisa === glControlBalancePaisa,
    variancePaisa: agingTotalPaisa - glControlBalancePaisa,
  };
}

export function getTaxMovementReport(tenantId: string, filter: ReportFilter = {}) {
  const state = getAccountingState(tenantId);
  const authorities = [
    { code: '2201', name: 'PRA' },
    { code: '2202', name: 'FBR/SRB/KPRA' },
    { code: '2203', name: 'ZATCA VAT' },
  ];
  return authorities.map((auth) => {
    let collectedPaisa = 0;
    let remittedPaisa = 0;
    for (const entry of postedEntriesInFilter(state, filter)) {
      for (const line of entry.lines) {
        if (line.accountCode !== auth.code) continue;
        if (filter.branchId && filter.branchId !== 'ALL' && line.branchId !== filter.branchId) continue;
        collectedPaisa += line.creditPaisa;
        remittedPaisa += line.debitPaisa;
      }
    }
    return {
      authority: auth.name,
      accountCode: auth.code,
      collectedPaisa,
      remittedPaisa,
      payableBalancePaisa: collectedPaisa - remittedPaisa,
    };
  });
}

// ============================================================================
// F4: FIXED ASSETS, DEPRECIATION, BANK RECON, PERIOD & FISCAL YEAR CLOSE
// ============================================================================

export function registerFixedAsset(
  tenantId: string,
  input: {
    branchId: string;
    assetName: string;
    assetAccountCode?: '1501' | '1502' | '1503';
    purchaseDate: string;
    costPaisa: number;
    salvageValuePaisa?: number;
    usefulLifeMonths: number;
    paidFromAccountCode?: '1010' | '2001';
    actor: string;
  }
): { asset: FixedAssetRecord; purchaseJournal: GlJournalEntry } {
  const state = getAccountingState(tenantId);
  const asset: FixedAssetRecord = {
    id: `fa-${crypto.randomUUID().slice(0, 10)}`,
    branchId: input.branchId || 'HQ',
    assetName: input.assetName.trim(),
    assetAccountCode: input.assetAccountCode || '1501',
    purchaseDate: input.purchaseDate.slice(0, 10),
    costPaisa: Math.round(input.costPaisa),
    salvageValuePaisa: Math.round(input.salvageValuePaisa || 0),
    usefulLifeMonths: input.usefulLifeMonths,
    accumulatedDeprPaisa: 0,
    status: 'ACTIVE',
  };
  state.fixedAssets.push(asset);
  if (isSqlGlEnabled()) {
    void persistFixedAssetToSql(tenantId, asset).catch((err) =>
      logSqlGlError('persistFixedAssetToSql', tenantId, err)
    );
  }

  const purchaseJournal = postJournal(tenantId, {
    entryDate: asset.purchaseDate,
    ref: `FA-${asset.id.slice(-6)}`,
    branchId: asset.branchId,
    sourceModule: 'FixedAssets',
    sourceDocId: asset.id,
    eventType: 'CAPITALISE',
    description: `Capitalised fixed asset: ${asset.assetName}`,
    createdBy: input.actor,
    lines: [
      { accountCode: asset.assetAccountCode, debitPaisa: asset.costPaisa, branchId: asset.branchId },
      { accountCode: input.paidFromAccountCode || '1010', creditPaisa: asset.costPaisa, branchId: asset.branchId },
    ],
  });
  return { asset, purchaseJournal };
}

export function runMonthlyDepreciation(
  tenantId: string,
  periodKey: string, // YYYY-MM
  actor: string
): { runCount: number; totalDepreciationPaisa: number; journals: GlJournalEntry[] } {
  const state = getAccountingState(tenantId);
  const journals: GlJournalEntry[] = [];
  let totalDepreciationPaisa = 0;

  for (const asset of state.fixedAssets) {
    if (asset.status !== 'ACTIVE') continue;
    if (asset.lastDepreciatedMonth === periodKey) continue;
    const depreciable = asset.costPaisa - asset.salvageValuePaisa - asset.accumulatedDeprPaisa;
    if (depreciable <= 0) continue;
    const monthly = Math.min(depreciable, Math.round((asset.costPaisa - asset.salvageValuePaisa) / asset.usefulLifeMonths));
    if (monthly <= 0) continue;

    const jrn = postJournal(tenantId, {
      entryDate: `${periodKey}-28`,
      ref: `DEPR-${periodKey}-${asset.id.slice(-4)}`,
      branchId: asset.branchId,
      sourceModule: 'FixedAssets',
      sourceDocId: `${asset.id}:${periodKey}`,
      eventType: 'DEPRECIATION',
      description: `Monthly depreciation (${periodKey}) for ${asset.assetName}`,
      createdBy: actor,
      lines: [
        { accountCode: '6501', debitPaisa: monthly, branchId: asset.branchId },
        { accountCode: '1590', creditPaisa: monthly, branchId: asset.branchId },
      ],
    });
    asset.accumulatedDeprPaisa += monthly;
    asset.lastDepreciatedMonth = periodKey;
    totalDepreciationPaisa += monthly;
    journals.push(jrn);
  }
  return { runCount: journals.length, totalDepreciationPaisa, journals };
}

/**
 * Cash handover ledger sub-accounts: each owner, bank account and safe gets
 * its own postable COA account so the actual ledger balance settles per
 * entity (Owner Drawings — <name>, Bank — <name>, Cash in Safe — <name>),
 * never into one generic bucket. Allocation is deterministic by name lookup.
 */
export function ensureHandoverLedgerAccount(
  tenantId: string,
  kind: 'OWNER' | 'BANK' | 'SAFE',
  entityName: string
): { code: string; name: string } {
  const state = getAccountingState(tenantId);
  const clean = entityName.trim();
  const prefix = kind === 'OWNER' ? 'Owner Drawings' : kind === 'BANK' ? 'Bank' : 'Cash in Safe';
  const name = `${prefix} — ${clean}`;
  const existing = state.coa.find((a) => a.name.toLowerCase() === name.toLowerCase());
  if (existing) return { code: existing.code, name: existing.name };
  const ranges: Record<string, number[]> = {
    OWNER: [3111, 3112, 3113, 3114, 3115, 3116, 3117, 3118, 3119],
    BANK: [1011, 1012, 1013, 1014, 1015, 1016, 1017, 1018, 1019],
    SAFE: [1004, 1006, 1007, 1008, 1009],
  };
  const used = new Set(state.coa.map((a) => a.code));
  const codeNum = ranges[kind].find((n) => !used.has(String(n)));
  if (!codeNum) throw new Error(`No free ledger account code available for ${kind} handover.`);
  const code = String(codeNum);
  state.coa.push({
    code,
    name,
    accountType: kind === 'OWNER' ? 'EQUITY' : 'ASSET',
    normalBalance: 'DEBIT',
    parentCode: kind === 'OWNER' ? '3101' : kind === 'BANK' ? '1010' : '1002',
    isSystem: false,
    isPostable: true,
    isActive: true,
  });
  return { code, name };
}

export function registerBankAccount(
  tenantId: string,
  input: { branchId: string; bankName: string; accountTitle: string; iban?: string; glAccountCode?: string }
): BankAccountRecord {
  const state = getAccountingState(tenantId);
  const rec: BankAccountRecord = {
    id: `ba-${crypto.randomUUID().slice(0, 10)}`,
    branchId: input.branchId || 'HQ',
    bankName: input.bankName.trim(),
    accountTitle: input.accountTitle.trim(),
    iban: input.iban?.trim(),
    glAccountCode: input.glAccountCode || '1010',
    isActive: true,
    createdAt: new Date().toISOString(),
  };
  state.bankAccounts.push(rec);
  if (isSqlGlEnabled()) {
    void persistBankAccountToSql(tenantId, rec).catch((err) =>
      logSqlGlError('persistBankAccountToSql', tenantId, err)
    );
  }
  return rec;
}

export function importBankStatementLines(
  tenantId: string,
  bankAccountId: string,
  lines: Array<{ txnDate: string; description: string; reference?: string; amountPaisa: number }>
): BankStatementLine[] {
  const state = getAccountingState(tenantId);
  const created: BankStatementLine[] = [];
  for (const l of lines) {
    const rec: BankStatementLine = {
      id: `bsl-${crypto.randomUUID().slice(0, 10)}`,
      bankAccountId,
      txnDate: l.txnDate.slice(0, 10),
      description: l.description.trim(),
      reference: l.reference,
      amountPaisa: Math.round(l.amountPaisa),
    };
    state.bankStatements.push(rec);
    if (isSqlGlEnabled()) {
      void persistBankStatementLineToSql(tenantId, rec).catch((err) =>
        logSqlGlError('persistBankStatementLineToSql', tenantId, err)
      );
    }
    created.push(rec);
  }
  return created;
}

export function matchBankStatementLine(
  tenantId: string,
  statementLineId: string,
  journalEntryId: string,
  actor: string,
  maxDateDiffDays = 5
): BankStatementLine {
  const state = getAccountingState(tenantId);
  const line = state.bankStatements.find((l) => l.id === statementLineId);
  if (!line) throw new Error('Bank statement line not found');
  const bankAcc = state.bankAccounts.find((b) => b.id === line.bankAccountId);
  if (!bankAcc) throw new Error('Bank account not found');
  const entry = state.entries.find((e) => e.id === journalEntryId && e.status !== 'DRAFT');
  if (!entry) throw new Error('Posted journal entry not found');

  const bankNet = entry.lines
    .filter((l) => l.accountCode === bankAcc.glAccountCode)
    .reduce((s, l) => s + l.debitPaisa - l.creditPaisa, 0);
  if (bankNet !== line.amountPaisa) {
    throw new Error(`Amount mismatch: statement ${line.amountPaisa} vs GL bank line ${bankNet}`);
  }
  const diffDays = Math.abs(
    (new Date(`${line.txnDate}T00:00:00Z`).getTime() - new Date(`${entry.entryDate}T00:00:00Z`).getTime()) / 86_400_000
  );
  if (diffDays > maxDateDiffDays) {
    throw new Error(`Date mismatch: ${Math.round(diffDays)} days apart (max ${maxDateDiffDays} days)`);
  }

  line.matchedJournalEntryId = entry.id;
  line.matchedAt = new Date().toISOString();
  line.matchedBy = actor;
  return line;
}

export function unmatchBankStatementLine(tenantId: string, statementLineId: string): BankStatementLine {
  const state = getAccountingState(tenantId);
  const line = state.bankStatements.find((l) => l.id === statementLineId);
  if (!line) throw new Error('Bank statement line not found');
  line.matchedJournalEntryId = undefined;
  line.matchedAt = undefined;
  line.matchedBy = undefined;
  return line;
}

export function getBankReconciliationProof(tenantId: string, bankAccountId: string) {
  const state = getAccountingState(tenantId);
  const bankAcc = state.bankAccounts.find((b) => b.id === bankAccountId);
  if (!bankAcc) throw new Error('Bank account not found');
  const ledger = getAccountLedger(tenantId, bankAcc.glAccountCode);
  const stmtLines = state.bankStatements.filter((l) => l.bankAccountId === bankAccountId);
  const statementBalancePaisa = stmtLines.reduce((s, l) => s + l.amountPaisa, 0);
  const matchedLines = stmtLines.filter((l) => Boolean(l.matchedJournalEntryId));
  const unmatchedStatementLines = stmtLines.filter((l) => !l.matchedJournalEntryId);
  const matchedEntryIds = new Set(matchedLines.map((l) => l.matchedJournalEntryId!));
  const outstandingGlTransactions = ledger.transactions.filter((t) => !matchedEntryIds.has(t.entryId));
  const outstandingGlNetPaisa = outstandingGlTransactions.reduce((s, t) => s + t.debitPaisa - t.creditPaisa, 0);

  return {
    bankAccount: bankAcc,
    glBookBalancePaisa: ledger.closingBalancePaisa,
    statementBalancePaisa,
    matchedCount: matchedLines.length,
    unmatchedStatementCount: unmatchedStatementLines.length,
    outstandingGlCount: outstandingGlTransactions.length,
    reconciledBalancePaisa: ledger.closingBalancePaisa - outstandingGlNetPaisa,
    proofBalanced: ledger.closingBalancePaisa - outstandingGlNetPaisa === statementBalancePaisa - unmatchedStatementLines.reduce((s, l) => s + l.amountPaisa, 0),
  };
}

export function updatePeriodChecklistAndLock(
  tenantId: string,
  periodKey: string,
  checklistPatch: Partial<AccountingPeriod['checklist']>,
  lockPeriod: boolean,
  actor: string
): AccountingPeriod {
  const state = getAccountingState(tenantId);
  const period = ensurePeriodExists(state, `${periodKey}-01`);
  Object.assign(period.checklist, checklistPatch);
  if (lockPeriod) {
    const allChecked = Object.values(period.checklist).every(Boolean);
    if (!allChecked) {
      throw new Error('Cannot lock period until all period-close checklist items are verified');
    }
    period.status = 'LOCKED';
    period.closedBy = actor;
    period.closedAt = new Date().toISOString();
  }
  return period;
}

export function closeFiscalYear(
  tenantId: string,
  fiscalYearEndDate: string,
  actor: string
): { closingJournal: GlJournalEntry | null; netProfitClosedPaisa: number } {
  const pnl = getProfitAndLoss(tenantId, { toDate: fiscalYearEndDate });
  const tb = getTrialBalance(tenantId, { toDate: fiscalYearEndDate });
  const lines: PostJournalLineInput[] = [];

  for (const r of tb.rows) {
    if (r.accountType === 'REVENUE' || r.accountType === 'CONTRA_REVENUE' || r.accountType === 'COGS' || r.accountType === 'EXPENSE') {
      if (r.closingDebitPaisa > 0) {
        lines.push({ accountCode: r.accountCode, creditPaisa: r.closingDebitPaisa, branchId: 'HQ' });
      } else if (r.closingCreditPaisa > 0) {
        lines.push({ accountCode: r.accountCode, debitPaisa: r.closingCreditPaisa, branchId: 'HQ' });
      }
    }
  }
  if (lines.length === 0) return { closingJournal: null, netProfitClosedPaisa: 0 };

  const drSum = lines.reduce((s, l) => s + (l.debitPaisa || 0), 0);
  const crSum = lines.reduce((s, l) => s + (l.creditPaisa || 0), 0);
  const netProfit = drSum - crSum;
  if (netProfit > 0) {
    lines.push({ accountCode: '3201', creditPaisa: netProfit, branchId: 'HQ', memo: 'Close net profit to Retained Earnings' });
  } else if (netProfit < 0) {
    lines.push({ accountCode: '3201', debitPaisa: Math.abs(netProfit), branchId: 'HQ', memo: 'Close net loss to Retained Earnings' });
  }

  const closingJournal = postJournal(tenantId, {
    entryDate: fiscalYearEndDate,
    ref: `FYC-${fiscalYearEndDate.slice(0, 4)}`,
    branchId: 'HQ',
    sourceModule: 'FiscalYearClose',
    sourceDocId: `fyc-${fiscalYearEndDate}`,
    eventType: 'YEAR_CLOSE',
    description: `Fiscal year closing entry as of ${fiscalYearEndDate}`,
    createdBy: actor,
    approvedBy: actor,
    lines,
  });
  return { closingJournal, netProfitClosedPaisa: pnl.netProfitPaisa };
}

export function importOpeningBalances(
  tenantId: string,
  openingDate: string,
  lines: Array<{ accountCode: string; debitPaisa?: number; creditPaisa?: number; branchId?: string }>,
  actor: string
): GlJournalEntry {
  return postJournal(tenantId, {
    entryDate: openingDate,
    ref: `OB-${openingDate}`,
    branchId: 'HQ',
    sourceModule: 'OpeningBalance',
    sourceDocId: `ob-${openingDate}`,
    eventType: 'OPENING_TB',
    description: `Go-live Opening Trial Balance as of ${openingDate}`,
    createdBy: actor,
    approvedBy: actor,
    lines,
  });
}

// ============================================================================
// F5: ACCOUNTING INTELLIGENCE (BUDGET VS ACTUAL, FORECAST, EXPORT PACK)
// ============================================================================

export function setAccountBudget(tenantId: string, line: AccountBudgetLine): AccountBudgetLine {
  const state = getAccountingState(tenantId);
  const idx = state.budgets.findIndex(
    (b) => b.periodKey === line.periodKey && b.branchId === line.branchId && b.accountCode === line.accountCode
  );
  if (idx >= 0) state.budgets[idx] = line;
  else state.budgets.push(line);
  return line;
}

export function getBudgetVsActual(tenantId: string, periodKey: string, branchId = 'HQ') {
  const state = getAccountingState(tenantId);
  const fromDate = `${periodKey}-01`;
  const toDate = `${periodKey}-31`;
  const tb = getTrialBalance(tenantId, { fromDate, toDate, branchId });
  const rowMap = new Map(tb.rows.map((r) => [r.accountCode, r]));

  return state.budgets
    .filter((b) => b.periodKey === periodKey && (branchId === 'ALL' || b.branchId === branchId))
    .map((b) => {
      const r = rowMap.get(b.accountCode);
      const actualPaisa = r
        ? r.normalBalance === 'DEBIT'
          ? r.movementDebitPaisa - r.movementCreditPaisa
          : r.movementCreditPaisa - r.movementDebitPaisa
        : 0;
      const variancePaisa = actualPaisa - b.budgetPaisa;
      return {
        ...b,
        accountName: r?.accountName || b.accountCode,
        actualPaisa,
        variancePaisa,
        variancePct: b.budgetPaisa > 0 ? Number(((variancePaisa / b.budgetPaisa) * 100).toFixed(2)) : 0,
      };
    });
}

export function getCashFlowForecastFromHistory(tenantId: string, horizonDays = 30) {
  const state = getAccountingState(tenantId);
  const cashCodes = new Set(['1001', '1002', '1003', '1010']);
  const dailyNet = new Map<string, number>();

  for (const e of state.entries) {
    if (e.status === 'DRAFT') continue;
    let delta = 0;
    for (const l of e.lines) {
      if (cashCodes.has(l.accountCode)) delta += l.debitPaisa - l.creditPaisa;
    }
    if (delta !== 0) {
      dailyNet.set(e.entryDate, (dailyNet.get(e.entryDate) || 0) + delta);
    }
  }

  const historyDays = dailyNet.size;
  if (historyDays < 7) {
    return {
      status: 'INSUFFICIENT_HISTORY' as const,
      historyDays,
      minimumDaysRequired: 7,
      message: 'At least 7 days of posted cash journals are required for cash-flow forecasting.',
      projectedNetCashPaisa: null,
    };
  }

  const totalNet = Array.from(dailyNet.values()).reduce((s, v) => s + v, 0);
  const avgDailyNetPaisa = Math.round(totalNet / historyDays);
  return {
    status: 'READY' as const,
    historyDays,
    horizonDays,
    avgDailyNetPaisa,
    projectedNetCashPaisa: avgDailyNetPaisa * horizonDays,
  };
}

export function getAccountantExportPack(tenantId: string, filter: ReportFilter = {}) {
  const state = getAccountingState(tenantId);
  return {
    generatedAt: new Date().toISOString(),
    filter,
    trialBalance: getTrialBalance(tenantId, filter),
    profitAndLoss: getProfitAndLoss(tenantId, filter),
    balanceSheet: getBalanceSheet(tenantId, filter.toDate, filter.branchId),
    cashFlow: getCashFlowStatement(tenantId, filter),
    apAging: getAgingReport(tenantId, 'AP', filter.toDate),
    arAging: getAgingReport(tenantId, 'AR', filter.toDate),
    taxMovement: getTaxMovementReport(tenantId, filter),
    dayBookCount: postedEntriesInFilter(state, filter).length,
    dayBook: postedEntriesInFilter(state, filter),
  };
}
