import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createInitialDatabase } from '../server/seed.ts';
import {
  createPublicTableQrOrder,
  getTenantTableQrExpoState,
} from '../server/services/table-qr-and-expo.ts';
import {
  applyPricingPlanPreset,
  canAddBranch,
  getTenantFeatureModulesState,
  isLegacyModuleCanonicallyEnabled,
} from '../server/services/feature-modules-engine.ts';
import { PLAN_BRANCH_QUOTAS } from '../server/services/saas-control-extensions.ts';
import {
  issueWarehouseTransfer,
  receiveWarehouseTransfer,
} from '../server/services/warehouse-erp.ts';
import {
  getAccountingState,
  mapLegacyAccountCode,
  postPayrollApproveJournal,
  postPayrollDisburseJournal,
  postTreasuryCategoryPayoutJournal,
} from '../server/services/accounting-gl-engine.ts';
import type { WarehouseStockBalance, WarehouseTransferOrder } from '../src/types/rektrs.ts';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('QR dine-in: order lands in real db.orders + KDS, table occupied, fake table rejected', () => {
  const db = createInitialDatabase();
  const state = getTenantTableQrExpoState(`test-qr-db-${Date.now()}`);
  const table = db.tables[0];
  const item = db.catalog.find((m) => !m.soldOut86)!;
  const ordersBefore = db.orders.length;
  const kdsBefore = db.kdsTickets.length;

  const res = createPublicTableQrOrder(state, db, {
    tableId: table.id,
    guestName: 'QR Guest',
    items: [{ menuItemId: item.id, qty: 2 }],
  });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.order.status, 'PENDING_KITCHEN');
  assert.equal(db.orders.length, ordersBefore + 1, 'POS order created in tenant DB');
  assert.equal(db.kdsTickets.length, kdsBefore + 1, 'KDS ticket created');
  const posOrder = db.orders.find((o) => o.id === res.order.posOrderId)!;
  assert.equal(posOrder.channel, 'QR_GUEST');
  assert.equal(posOrder.status, 'FIRED');
  assert.equal(posOrder.tableId, table.id);
  assert.equal(posOrder.totalPaisa, res.order.totalPaisa);
  assert.equal(posOrder.items[0].itemId, item.id);
  const ticket = db.kdsTickets.find((k) => k.id === res.order.kdsTicketId)!;
  assert.equal(ticket.status, 'ACTIVE');
  assert.equal(ticket.orderId, posOrder.id);
  assert.equal(table.status, 'OCCUPIED');
  assert.equal(table.activeOrderId, posOrder.id);

  const fake = createPublicTableQrOrder(state, db, {
    tableId: 'no-such-table',
    items: [{ menuItemId: item.id, qty: 1 }],
  });
  assert.equal(fake.ok, false);
  if (!fake.ok) assert.equal(fake.error, 'TABLE_NOT_FOUND');
  assert.equal(db.orders.length, ordersBefore + 1, 'fake table creates no order');
});

test('Contacts: Add Contact form + unified API save (customer & supplier)', () => {
  const view = read('src/components/BuyerCentreView.tsx');
  assert.match(view, /Add Contact/);
  assert.match(view, /api\('\/contacts', \{ method: 'POST'/);
  assert.match(view, /value="CUSTOMER"/);
  assert.match(view, /value="SUPPLIER"/);
  const route = read('server/routes/procurement-ap.ts');
  assert.match(route, /router\.post\('\/contacts', deps\.adminOnly/);
  assert.match(route, /upsertSupplier\(state, b\)/);
  assert.match(route, /scope\.db\.customers\.unshift\(customer\)/);
  assert.match(route, /CONTACT_EXISTS/);
});

test('Plan gating: Growth Rs 12,000 single branch, canonical module sync', () => {
  assert.equal(PLAN_BRANCH_QUOTAS.growth, 1);
  const growth = getTenantFeatureModulesState(`test-growth-${Date.now()}`);
  applyPricingPlanPreset(growth, 'GROWTH');
  assert.equal(canAddBranch(growth), false, 'Growth must not add branches');
  assert.equal(isLegacyModuleCanonicallyEnabled(growth, 'E-02'), false);
  const pro = getTenantFeatureModulesState(`test-pro-${Date.now()}`);
  applyPricingPlanPreset(pro, 'PRO');
  assert.equal(canAddBranch(pro), true, 'Pro is entitled to branches');
  assert.equal(isLegacyModuleCanonicallyEnabled(pro, 'E-02'), true);

  // UI: no Add Branch option when quota used up; sidebar fails closed.
  const card = read('src/zb-site/components/dashboard/SetupQrAndChecklistCard.tsx');
  assert.match(card, /branches\.length < branchQuota && \(/);
  const app = read('src/App.tsx');
  assert.match(app, /enabledFeatureIds !== null &&\s*\n?\s*\['BRANCH_REGISTRY', 'BRANCH_ROLLUP'\]/);
  // Server blocks on every branch-add path.
  assert.match(read('server.ts'), /BRANCH_NOT_ENTITLED/);
  assert.match(read('server/routes/onboarding.ts'), /BRANCH_NOT_ENTITLED/);
  assert.match(read('server/routes/branch-subscriptions.ts'), /BRANCH_NOT_ENTITLED/);
  // Tenant module status syncs from feature_modules canonical.
  assert.match(read('server.ts'), /isLegacyModuleCanonicallyEnabled\(/);
});

test('Ledgers: stock transfer issue/receive journals via Inventory In-Transit', () => {
  const balances: WarehouseStockBalance[] = [
    { warehouseId: 'wh-main', ingredientId: 'ing-1', qtyOnHand: 50, parLevel: 10, reorderPoint: 5, avgCostPaisa: 100_000, updatedAt: new Date().toISOString() },
  ];
  const transfer: WarehouseTransferOrder = {
    id: 'trf-test', transferNo: 'SIN-TEST', fromWarehouseId: 'wh-main', toWarehouseId: 'wh-kitchen',
    kind: 'KITCHEN_REQUISITION', status: 'REQUESTED',
    lines: [{ ingredientId: 'ing-1', ingredientName: 'Chicken', unit: 'kg', requestedQty: 10, issuedQty: 0, receivedQty: 0, unitCostPaisa: 100_000 }],
    totalValuePaisa: 1_000_000, transitVariancePaisa: 0, requestedBy: 'Chef', createdAt: new Date().toISOString(),
  };
  const issued = issueWarehouseTransfer({ transfer, balances, issuedBy: 'Storekeeper' });
  assert.equal(issued.ok, true);
  if (!issued.ok) return;
  assert.equal(issued.journalLines[0].accountCode, '1350');
  assert.equal(issued.journalLines[0].debitPaisa, 1_000_000);
  assert.equal(issued.journalLines[1].accountCode, '1301');
  transfer.issueJournalId = 'jrn-issue-test';

  const received = receiveWarehouseTransfer({ transfer, balances, receivedBy: 'Kitchen' });
  assert.equal(received.ok, true);
  if (!received.ok) return;
  const credit = received.journalLines.find((l) => l.creditPaisa > 0)!;
  assert.equal(credit.accountCode, '1350', 'receive clears in-transit, not source again');
  const dr = received.journalLines.reduce((s, l) => s + l.debitPaisa, 0);
  const cr = received.journalLines.reduce((s, l) => s + l.creditPaisa, 0);
  assert.equal(dr, cr);

  // Legacy account mapping: shrinkage/gain land on the right GL accounts.
  assert.equal(mapLegacyAccountCode('5203', 'Warehouse Transit Shrinkage Expense'), '5012');
  assert.equal(mapLegacyAccountCode('4902', 'Inventory Audit & Transit Gain'), '4090');
});

test('Ledgers: payroll approve/disburse + rent payout post to GL; journals merged in context', () => {
  const tid = `test-ledger-${Date.now()}`;
  // journalSummary semantics: expense = gross - non-advance deductions.
  const approve = postPayrollApproveJournal(tid, {
    payRunId: 'pr-test-1', periodLabel: '2026-12', branchId: 'HQ',
    baseSalariesPaisa: 900_000, advanceRecoveryPaisa: 100_000, actor: 'Owner',
  });
  const payable = approve.lines.find((l) => l.accountCode === '2110')!;
  assert.equal(payable.creditPaisa, 800_000, 'net payable = expense - advance recovery');
  const disburse = postPayrollDisburseJournal(tid, {
    payRunId: 'pr-test-1', branchId: 'HQ', netAmountPaisa: 800_000, actor: 'Owner',
  });
  assert.equal(disburse.totalDebitPaisa, 800_000);
  const rent = postTreasuryCategoryPayoutJournal(tid, {
    payoutId: 'rent-test-1', branchId: 'HQ', category: 'RENT',
    amountPaisa: 500_000, description: 'Monthly rent', actor: 'Owner',
  });
  assert.equal(rent.lines[0].accountCode, '6201');
  assert.equal(getAccountingState(tid).entries.length, 3);

  // Route uses real run fields (regression: totalNetPaisa never existed).
  const route = read('server/routes/hr-payroll.ts');
  assert.match(route, /totalNetPayablePaisa/);
  assert.match(route, /creditAdvancesRecoveredPaisa/);
  assert.doesNotMatch(route, /run\.totalNetPaisa/);
  // Journals screen merges GL-only postings; mandi syncs warehouse balance.
  assert.match(read('server.ts'), /mergedTenantJournals\(tid\)/);
  assert.match(read('server.ts'), /Warehouse ledger sync: mandi stock/);
});
