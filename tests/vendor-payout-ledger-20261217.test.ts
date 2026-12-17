import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {
  buildCashflowPaymentsOverview,
  decideQueuedPayment,
  disburseApprovedPaymentBatch,
  queueVendorPayment,
  updateLiquidityConfig,
  type TenantCashflowPaymentsState,
} from '../server/services/cashflow-payments-engine.ts';
import { importBankStatementCsv, type TenantTreasuryState } from '../server/services/treasury-reconciliation-engine.ts';
import {
  buildContacts,
  buildSupplierLedger,
  paySupplierFifo,
  upsertSupplier,
  type TenantProcurementApState,
} from '../server/services/procurement-ap-engine.ts';

const freshState = (): TenantCashflowPaymentsState => ({
  openingCashAndBankPaisa: 0, cashInHandPaisa: 1_000_000, cashInBankPaisa: 5_000_000,
  minSafetyBufferPaisa: 0, dailyExpectedInflowPaisa: 0, queue: [], batches: [],
});
const db = () => ({ journals: [], orders: [] }) as never;

test('payout records contact, source bank and destination account; bank balance and journal split', () => {
  const state = freshState();
  const r = queueVendorPayment(state, {
    payeeName: 'Coke Distributor', contactId: 'sup-1', contactKind: 'SUPPLIER',
    category: 'VENDOR_AP', paymentMethod: 'IBFT',
    sourceType: 'BANK', sourceAccountId: 'bank-1', sourceAccountLabel: 'Meezan Bank ****4401 — Main Operating',
    destinationBankName: 'HBL', destinationAccountTitle: 'Coke Distributor (Pvt) Ltd',
    destinationIban: 'PK00HABB0000000000000001', amountPaisa: 2_000_000,
  });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.item.sourceAccountLabel.includes('Meezan'), true);
  assert.equal(r.item.destinationIban, 'PK00HABB0000000000000001');
  decideQueuedPayment(state, r.item.id, 'APPROVED');
  const d = db() as { journals: Array<{ lines: Array<{ accountCode: string; accountName: string; creditPaisa: number }> }> };
  const out = disburseApprovedPaymentBatch(state, d as never);
  assert.equal(out.ok, true);
  assert.equal(state.cashInBankPaisa, 3_000_000);
  assert.equal(state.cashInHandPaisa, 1_000_000);
  const credit = d.journals[0]!.lines.find((l) => l.creditPaisa > 0)!;
  assert.equal(credit.accountCode, '1010');
  assert.match(credit.accountName, /Cash in Bank — Meezan/);
  const ov = buildCashflowPaymentsOverview(state, d as never);
  assert.equal(ov.kpis.cashInHandPaisa, 1_000_000);
  assert.equal(ov.kpis.cashInBankPaisa, 3_000_000);
  assert.equal(ov.accountLedger[0]!.destinationBankName, 'HBL');
});

test('IBFT without source bank or destination IBAN is blocked; cash payout uses Cash in Hand', () => {
  const state = freshState();
  assert.equal(queueVendorPayment(state, { payeeName: 'X', paymentMethod: 'IBFT', amountPaisa: 100 }).ok, false);
  const cash = queueVendorPayment(state, {
    payeeName: 'LESCO', category: 'RENT_UTILITY', paymentMethod: 'CASH_VAULT', amountPaisa: 500_000,
  });
  assert.equal(cash.ok, true);
  if (cash.ok) assert.equal(cash.item.sourceAccountLabel, 'Cash in Hand');
});

test('supplier bank details save, appear in contacts, payout allocates to supplier ledger FIFO', () => {
  const proc: TenantProcurementApState = { purchaseOrders: [], threeWayMatches: [], apBills: [], suppliers: [], purchaseReturns: [] };
  const s = upsertSupplier(proc, { name: 'Coke Distributor', bankName: 'HBL', accountTitle: 'Coke (Pvt) Ltd', iban: 'pk00 habb 0001' });
  assert.equal(s.ok, true);
  if (!s.ok) return;
  assert.equal(s.supplier.iban, 'PK00HABB0001');
  proc.apBills.push({
    id: 'b1', billNumber: 'AP-1', vendorInvoiceNumber: 'INV-1', poNumber: '', grnNumber: '',
    supplierId: s.supplier.id, supplierName: s.supplier.name, issueDate: '2026-12-01', dueDate: '2026-12-16',
    totalPaisa: 1_500_000, paidPaisa: 0, balanceDuePaisa: 1_500_000, status: 'OPEN', payments: [],
  } as never);
  const contacts = buildContacts(proc, { customers: [] } as never);
  assert.equal(contacts[0]!.iban, 'PK00HABB0001');
  const alloc = paySupplierFifo(proc, { supplierId: s.supplier.id, amountPaisa: 1_500_000, method: 'IBFT', reference: 'PAY-1', actor: 'Acct' });
  assert.equal(alloc.ok, true);
  if (alloc.ok) assert.equal(alloc.allocations[0]!.amountPaisa, 1_500_000);
  const ledger = buildSupplierLedger(proc, s.supplier.id)!;
  assert.equal(ledger.totals.paidPaisa, 1_500_000);
  assert.equal(ledger.totals.balanceDuePaisa, 0);
});

test('liquidity split and CSV statement import with duplicate skip', () => {
  const state = freshState();
  updateLiquidityConfig(state, { cashInHandPaisa: 200_000, cashInBankPaisa: 800_000 });
  assert.equal(state.openingCashAndBankPaisa, 1_000_000);
  const treasury: TenantTreasuryState = { statementLines: [], depositSlips: [], budgets: [] };
  const csv = 'date,description,debit,credit,reference\n2026-12-01,Electricity bill,45000,,LESCO-1\n2026-12-02,Card settlement,,125000,POS-1';
  const first = importBankStatementCsv(treasury, db(), { bankName: 'Meezan Bank', accountLast4: '4401', csv });
  assert.deepEqual([first.ok && first.imported, first.ok && first.duplicates], [2, 0]);
  const second = importBankStatementCsv(treasury, db(), { bankName: 'Meezan Bank', accountLast4: '4401', csv });
  assert.deepEqual([second.ok && second.imported, second.ok && second.duplicates], [0, 2]);
});

test('header PRA badge only with fiscal module + configured tax; payout form has contact/source/destination', () => {
  const app = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /taxConfigured/);
  assert.match(app, /praActive && taxAuthority\.includes\('PRA'\)/);
  assert.doesNotMatch(app, /Core Fiscal: Standard/);
  assert.match(app, /Current Shift #/);
  const hub = fs.readFileSync(new URL('../src/components/CashflowPaymentsHub.tsx', import.meta.url), 'utf8');
  for (const label of ['Vendor / Contact', 'Pay From (our account)', 'Destination Bank', 'Cash in Hand', 'Cash in Bank', 'Account Ledger']) {
    assert.match(hub, new RegExp(label.replace(/[()]/g, '\\$&')));
  }
  assert.doesNotMatch(hub, /Al-Madina Poultry/);
});
