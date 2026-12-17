import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';

export type BankLineDirection = 'CREDIT' | 'DEBIT';
export type BankLineStatus = 'UNMATCHED' | 'AUTO_MATCHED' | 'MANUAL_MATCHED';

export interface BankStatementLine {
  id: string;
  bankName: string;
  accountLast4: string;
  txnDate: string;
  reference: string;
  description: string;
  direction: BankLineDirection;
  amountPaisa: number;
  status: BankLineStatus;
  matchedJournalId?: string;
  matchedReason?: string;
  importedAt: string;
}

export type DepositSlipStatus = 'PREPARED' | 'IN_TRANSIT' | 'DEPOSITED';

export interface CashDepositSlipRecord {
  id: string;
  slipNumber: string;
  bankName: string;
  branchSafeLabel: string;
  cashAmountPaisa: number;
  sealNumber: string;
  courierName: string;
  status: DepositSlipStatus;
  journalId?: string;
  preparedBy: string;
  createdAt: string;
  inTransitAt?: string;
  depositedAt?: string;
}

export type BudgetCategory =
  | 'FOOD_COGS'
  | 'STAFF_PAYROLL'
  | 'UTILITIES_ENERGY'
  | 'RENT_OVERHEAD'
  | 'MARKETING_PROMO'
  | 'REPAIR_MAINTENANCE';

export interface PnlBudgetRow {
  id: string;
  periodLabel: string;
  category: BudgetCategory;
  budgetPaisa: number;
  actualPaisa: number;
  variancePaisa: number; // actual - budget (+ means over budget)
  variancePct: number;
  alertLevel: 'ON_TRACK' | 'WARNING' | 'CRITICAL';
  updatedAt: string;
}

export interface TenantTreasuryState {
  statementLines: BankStatementLine[];
  depositSlips: CashDepositSlipRecord[];
  budgets: PnlBudgetRow[];
}

const stores = new DurableTenantStore<TenantTreasuryState>('treasury_reconciliation');

export function getTenantTreasuryState(tenantId: string): TenantTreasuryState {
  let state = stores.get(tenantId);
  if (!state) {
    state = {
      statementLines: [],
      depositSlips: [],
      budgets: [],
    };
    stores.set(tenantId, state);
    state = stores.get(tenantId)!;
  }
  return state;
}

export function importBankStatementLine(
  state: TenantTreasuryState,
  db: RektrsDatabase,
  payload: {
    bankName: string;
    accountLast4?: string;
    txnDate?: string;
    reference?: string;
    description: string;
    direction: BankLineDirection;
    amountPaisa: number;
  }
): { ok: true; line: BankStatementLine } | { ok: false; error: string; message: string } {
  const bankName = String(payload.bankName || '').trim();
  const description = String(payload.description || '').trim();
  const amountPaisa = Math.round(Number(payload.amountPaisa) || 0);
  const direction: BankLineDirection = payload.direction === 'DEBIT' ? 'DEBIT' : 'CREDIT';

  if (!bankName || !description || amountPaisa <= 0) {
    return { ok: false, error: 'INVALID_STATEMENT_LINE', message: 'Bank name, description, and positive amountPaisa are required.' };
  }

  const ref = String(payload.reference || `BNK-${crypto.randomBytes(2).toString('hex').toUpperCase()}`).trim();

  // Attempt deterministic auto-match against db.journals (Cash/Bank 1000/1010/1020 lines)
  const alreadyMatchedIds = new Set(state.statementLines.map((l) => l.matchedJournalId).filter(Boolean));
  let matchedJournalId: string | undefined;
  let matchedReason: string | undefined;

  for (const j of db.journals) {
    if (alreadyMatchedIds.has(j.id)) continue;
    const bankLine = j.lines.find((ln) => {
      const isCashOrBank = ln.accountCode === '1000' || ln.accountCode === '1010' || ln.accountCode === '1020';
      if (!isCashOrBank) return false;
      return direction === 'CREDIT' ? ln.debitPaisa === amountPaisa : ln.creditPaisa === amountPaisa;
    });
    if (bankLine) {
      matchedJournalId = j.id;
      matchedReason = j.ref && ref.toUpperCase().includes(j.ref.toUpperCase())
        ? `Exact amount + Ref (${j.ref})`
        : `Exact integer-paisa match (${j.ref || j.id})`;
      break;
    }
  }

  const line: BankStatementLine = {
    id: `bsl-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    bankName,
    accountLast4: String(payload.accountLast4 || '4401').trim().slice(-4),
    txnDate: payload.txnDate && /^\d{4}-\d{2}-\d{2}/.test(payload.txnDate)
      ? payload.txnDate.slice(0, 10)
      : new Date().toISOString().slice(0, 10),
    reference: ref,
    description,
    direction,
    amountPaisa,
    status: matchedJournalId ? 'AUTO_MATCHED' : 'UNMATCHED',
    matchedJournalId,
    matchedReason,
    importedAt: new Date().toISOString(),
  };

  state.statementLines.unshift(line);
  return { ok: true, line };
}

export function manualMatchStatementLine(
  state: TenantTreasuryState,
  db: RektrsDatabase,
  lineId: string,
  payload: { journalId?: string; postBankFee?: boolean; note?: string }
): { ok: true; line: BankStatementLine; journalId: string } | { ok: false; error: string; message: string } {
  const line = state.statementLines.find((l) => l.id === lineId);
  if (!line) return { ok: false, error: 'LINE_NOT_FOUND', message: 'Bank statement line not found.' };
  if (line.status !== 'UNMATCHED') {
    return { ok: false, error: 'ALREADY_MATCHED', message: 'Bank statement line is already reconciled.' };
  }

  let resolvedJournalId = String(payload.journalId || '').trim();

  if (payload.postBankFee) {
    resolvedJournalId = `jrn-bnkfee-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
    const isDebit = line.direction === 'DEBIT';
    db.journals.unshift({
      id: resolvedJournalId,
      ref: line.reference,
      sourceModule: 'BANK_RECONCILIATION',
      createdAt: new Date().toISOString(),
      description: `Bank Recon Adjustment (${line.bankName}): ${line.description}`,
      balanced: true,
      lines: isDebit
        ? [
            {
              accountCode: '5410',
              accountName: 'Bank Charges & Merchant MDR',
              debitPaisa: line.amountPaisa,
              creditPaisa: 0,
            },
            {
              accountCode: '1010',
              accountName: 'Bank Operating Account',
              debitPaisa: 0,
              creditPaisa: line.amountPaisa,
            },
          ]
        : [
            {
              accountCode: '1010',
              accountName: 'Bank Operating Account',
              debitPaisa: line.amountPaisa,
              creditPaisa: 0,
            },
            {
              accountCode: '4900',
              accountName: 'Miscellaneous Bank Credit / Profit',
              debitPaisa: 0,
              creditPaisa: line.amountPaisa,
            },
          ],
    });
  } else if (!resolvedJournalId) {
    return { ok: false, error: 'JOURNAL_OR_FEE_REQUIRED', message: 'Provide journalId or enable postBankFee.' };
  }

  line.status = 'MANUAL_MATCHED';
  line.matchedJournalId = resolvedJournalId;
  line.matchedReason = payload.postBankFee
    ? `Bank fee/adjustment GL posted (${resolvedJournalId})`
    : payload.note || `Manually matched to ${resolvedJournalId}`;

  return { ok: true, line, journalId: resolvedJournalId };
}

export function createCashDepositSlip(
  state: TenantTreasuryState,
  payload: {
    bankName: string;
    branchSafeLabel?: string;
    cashAmountPaisa: number;
    sealNumber?: string;
    courierName?: string;
    preparedBy: string;
  }
): { ok: true; slip: CashDepositSlipRecord } | { ok: false; error: string; message: string } {
  const bankName = String(payload.bankName || '').trim();
  const cashAmountPaisa = Math.round(Number(payload.cashAmountPaisa) || 0);
  if (!bankName || cashAmountPaisa <= 0) {
    return { ok: false, error: 'INVALID_DEPOSIT_SLIP', message: 'Bank name and positive cashAmountPaisa are required.' };
  }

  const slip: CashDepositSlipRecord = {
    id: `cit-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    slipNumber: `DEP-${String(state.depositSlips.length + 101)}`,
    bankName,
    branchSafeLabel: String(payload.branchSafeLabel || 'Main POS Drop Safe').trim(),
    cashAmountPaisa,
    sealNumber: String(payload.sealNumber || `SEAL-${crypto.randomBytes(2).toString('hex').toUpperCase()}`).trim(),
    courierName: String(payload.courierName || 'Branch Manager / CIT Van').trim(),
    status: 'PREPARED',
    preparedBy: payload.preparedBy || 'Manager',
    createdAt: new Date().toISOString(),
  };

  state.depositSlips.unshift(slip);
  return { ok: true, slip };
}

export function advanceDepositSlipStatus(
  state: TenantTreasuryState,
  db: RektrsDatabase,
  slipId: string
): { ok: true; slip: CashDepositSlipRecord; journalId?: string } | { ok: false; error: string; message: string } {
  const slip = state.depositSlips.find((s) => s.id === slipId);
  if (!slip) return { ok: false, error: 'SLIP_NOT_FOUND', message: 'Deposit slip not found.' };
  if (slip.status === 'DEPOSITED') {
    return { ok: false, error: 'ALREADY_DEPOSITED', message: 'Deposit slip is already confirmed deposited.' };
  }

  if (slip.status === 'PREPARED') {
    slip.status = 'IN_TRANSIT';
    slip.inTransitAt = new Date().toISOString();
    return { ok: true, slip };
  }

  // IN_TRANSIT -> DEPOSITED (post balanced Safe-to-Bank GL journal)
  const journalId = `jrn-cit-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  db.journals.unshift({
    id: journalId,
    ref: slip.slipNumber,
    sourceModule: 'CASH_DEPOSIT_CIT',
    createdAt: new Date().toISOString(),
    description: `Bank Cash Deposit ${slip.slipNumber} (${slip.bankName}, Seal ${slip.sealNumber})`,
    balanced: true,
    lines: [
      {
        accountCode: '1010',
        accountName: `Bank Operating Account (${slip.bankName})`,
        debitPaisa: slip.cashAmountPaisa,
        creditPaisa: 0,
      },
      {
        accountCode: '1000',
        accountName: 'Cash in Hand / Branch Safe',
        debitPaisa: 0,
        creditPaisa: slip.cashAmountPaisa,
      },
    ],
  });

  slip.status = 'DEPOSITED';
  slip.depositedAt = new Date().toISOString();
  slip.journalId = journalId;
  return { ok: true, slip, journalId };
}

export function upsertPnlBudgetRow(
  state: TenantTreasuryState,
  payload: {
    periodLabel: string;
    category: BudgetCategory;
    budgetPaisa: number;
    actualPaisa: number;
  }
): { ok: true; row: PnlBudgetRow } | { ok: false; error: string; message: string } {
  const validCategories: BudgetCategory[] = [
    'FOOD_COGS',
    'STAFF_PAYROLL',
    'UTILITIES_ENERGY',
    'RENT_OVERHEAD',
    'MARKETING_PROMO',
    'REPAIR_MAINTENANCE',
  ];
  const periodLabel = String(payload.periodLabel || '').trim();
  const budgetPaisa = Math.round(Number(payload.budgetPaisa) || 0);
  const actualPaisa = Math.max(0, Math.round(Number(payload.actualPaisa) || 0));

  if (!periodLabel || !validCategories.includes(payload.category) || budgetPaisa <= 0) {
    return { ok: false, error: 'INVALID_BUDGET', message: 'Valid periodLabel, category, and positive budgetPaisa are required.' };
  }

  const variancePaisa = actualPaisa - budgetPaisa;
  const variancePct = Number(((variancePaisa / budgetPaisa) * 100).toFixed(1));
  const alertLevel: PnlBudgetRow['alertLevel'] =
    variancePct > 10 ? 'CRITICAL' : variancePct > 0 ? 'WARNING' : 'ON_TRACK';

  const existing = state.budgets.find((b) => b.periodLabel === periodLabel && b.category === payload.category);
  if (existing) {
    existing.budgetPaisa = budgetPaisa;
    existing.actualPaisa = actualPaisa;
    existing.variancePaisa = variancePaisa;
    existing.variancePct = variancePct;
    existing.alertLevel = alertLevel;
    existing.updatedAt = new Date().toISOString();
    return { ok: true, row: existing };
  }

  const row: PnlBudgetRow = {
    id: `bdg-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    periodLabel,
    category: payload.category,
    budgetPaisa,
    actualPaisa,
    variancePaisa,
    variancePct,
    alertLevel,
    updatedAt: new Date().toISOString(),
  };

  state.budgets.unshift(row);
  return { ok: true, row };
}

/** Bulk CSV statement import. Columns: date,description,debit,credit,reference (header optional). Duplicates are skipped. */
export function importBankStatementCsv(
  state: TenantTreasuryState,
  db: RektrsDatabase,
  payload: { bankName: string; accountLast4?: string; csv: string }
) {
  const bankName = String(payload.bankName || '').trim();
  const csv = String(payload.csv || '').trim();
  if (!bankName || !csv) return { ok: false as const, error: 'INVALID_CSV', message: 'Select a bank account and paste statement CSV rows.' };
  const rows = csv.split(/\r?\n/).map((r) => r.trim()).filter(Boolean);
  let imported = 0, matched = 0, duplicates = 0, invalid = 0;
  for (const row of rows) {
    const cells = row.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
    if (/^date$/i.test(cells[0] || '')) continue;
    const [txnDate, description, debitRaw, creditRaw, reference] = cells;
    const debit = Math.round((Number(String(debitRaw || '').replace(/[^0-9.]/g, '')) || 0) * 100);
    const credit = Math.round((Number(String(creditRaw || '').replace(/[^0-9.]/g, '')) || 0) * 100);
    const amountPaisa = debit || credit;
    if (!description || amountPaisa <= 0) { invalid++; continue; }
    const direction: BankLineDirection = debit > 0 ? 'DEBIT' : 'CREDIT';
    const dupe = state.statementLines.some((l) =>
      l.bankName === bankName && l.txnDate === (txnDate || '').slice(0, 10) &&
      l.description === description && l.amountPaisa === amountPaisa && l.direction === direction &&
      (!reference || l.reference === reference));
    if (dupe) { duplicates++; continue; }
    const r = importBankStatementLine(state, db, {
      bankName, accountLast4: payload.accountLast4, txnDate, reference: reference || undefined,
      description, direction, amountPaisa,
    });
    if (r.ok) { imported++; if (r.line.status === 'AUTO_MATCHED') matched++; } else invalid++;
  }
  return { ok: true as const, imported, matched, duplicates, invalid };
}
