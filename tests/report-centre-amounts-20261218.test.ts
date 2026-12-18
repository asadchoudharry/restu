import { test } from 'node:test';
import assert from 'node:assert';
import { REPORTS } from '../src/components/UniversalReportCentre.tsx';

// Regression: owner reported amounts missing/zero in Report Centre. Cause was
// report definitions reading field names that do not exist on the real ctx
// (zReports.totalPaisa, customers.khataBalancePaisa, journals.totalPaisa,
// coaAccounts.code/balancePaisa, auditLogs.createdAt, feedbacks.guestName,
// enterprise.suppliers, catalog.recipeCostPaisa). These tests feed a ctx
// shaped like the real SystemContextPayload and assert real amounts come out.
const now = new Date().toISOString();
const ctx: any = {
  orders: [{ orderNumber: '#1', status: 'PAID', channel: 'DINE_IN', tableName: 'MH-01', customerName: 'Ali', subtotalPaisa: 100000, discountPaisa: 10000, serviceChargePaisa: 9000, taxPaisa: 0, totalPaisa: 99000, createdAt: now, paidAt: now, tenders: [{ method: 'CASH', amountPaisa: 99000 }], items: [{ itemId: 'm1', name: 'Malai Boti', qty: 2, unitPricePaisa: 50000 }] }],
  catalog: [{ id: 'm1', name: 'Malai Boti', category: 'BBQ', pricePaisa: 50000, station: 'BBQ', recipe: [{ ingredientId: 'i1', qtyPerUnit: 0.12 }] }],
  ingredients: [{ id: 'i1', name: 'Chicken Boneless', unit: 'kg', stockQty: 10, reorderLevel: 1, avgCostPaisa: 100000 }],
  stockLogs: [
    { id: 's1', type: 'RECIPE_DEPLETION', ingredientName: 'Chicken Boneless', qtyDelta: -0.24, unit: 'kg', costPaisa: 24000, createdAt: now },
    { id: 's2', type: 'GRN_RECEIPT', ingredientName: 'Chicken Boneless', qtyDelta: 10, unit: 'kg', costPaisa: 1000000, createdAt: now, grnNumber: 'GRN-1' },
  ],
  zReports: [{ id: 'z1', shiftNumber: 1, cashierName: 'Ahsan', grossSalesPaisa: 109000, discountsPaisa: 10000, netSalesPaisa: 99000, cashSalesPaisa: 99000, digitalSalesPaisa: 0, variancePaisa: 0, orderCount: 1, closedAt: now }],
  customers: [{ id: 'c1', name: 'Ali', phone: '0300', currentDuePaisa: 50000, creditLimitPaisa: 100000 }],
  journals: [{ id: 'j1', ref: 'ORD-#1', sourceModule: 'POS', description: 'Sale', createdAt: now, lines: [{ accountCode: '1001', accountName: 'Cash', debitPaisa: 99000, creditPaisa: 0 }, { accountCode: '4001', accountName: 'Food Sales', debitPaisa: 0, creditPaisa: 99000 }] }],
  coaAccounts: [{ accountCode: '1001', accountName: 'Cash', accountClass: 'ASSET' }, { accountCode: '4001', accountName: 'Food Sales', accountClass: 'REVENUE' }],
  auditLogs: [{ id: 'a1', timestamp: now, actor: 'Owner', role: 'OWNER', action: 'ORDER_PAID', detail: '#1' }],
  feedbacks: [{ id: 'f1', customerName: 'Ali', orderNumber: '#1', rating: 'HAPPY', comment: 'Good', createdAt: now }],
  tables: [{ id: 't1', name: 'MH-01', zone: 'Ground Floor', seats: 4, status: 'OCCUPIED', billPaisa: 99000 }],
  reservations: [{ id: 'r1', guestName: 'Ali', phone: '0300', tableName: 'MH-01', date: now.slice(0, 10), startTime: '20:00', partySize: 4, status: 'CONFIRMED' }],
  kdsTickets: [{ id: 'k1', stationFilter: 'BBQ', status: 'ACTIVE' }],
  staff: [{ id: 'st1', role: 'OWNER', status: 'ACTIVE' }],
  fiscalOutbox: [],
};
const suppliers: any = [{ id: 'sup1', name: 'Madina', totals: { purchasedPaisa: 38090100, returnedPaisa: 0, paidPaisa: 19599100, openBills: 3, balanceDuePaisa: 18491000 } }];
const run = (id: string) => REPORTS.find((r) => r.id === id)!.run(ctx, 0, Date.now() + 86400000, suppliers);

test('report centre amounts come from real ctx fields', () => {
  assert.equal(run('sales-summary').find((r) => r.Metric === 'Total collected (Rs)')!.Value, 990);
  assert.equal(run('pmix')[0].Count, 2); // quantity, not line count
  assert.equal(run('zreports')[0]['Net Collected (Rs)'], 990);
  assert.equal(run('khata')[0]['Balance (Rs)'], 500);
  assert.equal(run('journals')[0]['Amount (Rs)'], 990);
  assert.equal(run('coa').find((r) => r.Code === '1001')!['Balance (Rs)'], 990);
  assert.equal(run('coa').find((r) => r.Code === '4001')!['Balance (Rs)'], -990);
  assert.equal(run('audit').length, 1);
  assert.equal(run('feedback')[0].Guest, 'Ali');
  assert.equal(run('tables')[0].Floor, 'Ground Floor');
  assert.equal(run('tables')[0]['Running Bill (Rs)'], 990);
  assert.equal(run('suppliers')[0]['Payable (Rs)'], 184910);
  assert.equal(run('purchases')[0]['Value (Rs)'], 10000);
  assert.equal(run('consumption')[0]['Cost (Rs)'], 240);
  // Food cost counts depletion only, never the GRN purchase value.
  assert.equal(run('food-cost').find((r) => r.Metric === 'Recipe cost (Rs)')!.Value, 240);
  const margin = run('menu-margin')[0];
  assert.notEqual(margin['Cost (Rs)'], 'Not costed');
  assert.ok(Number(margin['Cost (Rs)']) > 0);
  assert.equal(run('stock-valuation')[0]['Value (Rs)'], 10000);
});
