import test from 'node:test';
import assert from 'node:assert/strict';
import { upsertSupplier, createDirectPurchase, createPurchaseReturn, paySupplierFifo, buildSupplierLedger, buildContacts, type TenantProcurementApState } from '../server/services/procurement-ap-engine.ts';

const state = (): TenantProcurementApState => ({ purchaseOrders: [], threeWayMatches: [], apBills: [], suppliers: [], purchaseReturns: [] });
const db = () => ({ ingredients: [{ id: 'coke', name: 'Coke 1.5L', unit: 'pcs', stockQty: 10, reorderLevel: 5, avgCostPaisa: 10000 }], customers: [{ id: 'c1', name: 'Ali Customer', phone: '0300', address: 'BWP', currentDuePaisa: 50000 }], taxConfig: { cashTaxBps: 0 } }) as never;

test('buyer centre: supplier -> purchase -> return -> payment -> ledger + contacts', () => {
  const s = state(); const d = db();
  const sup = upsertSupplier(s, { name: 'Coke Distributor', company: 'CCBPL', phone: '0301', openingBalancePaisa: 0 });
  assert.equal(sup.ok, true); if (!sup.ok) return;
  const buy = createDirectPurchase(s, d, { supplierId: sup.supplier.id, vendorInvoiceNumber: 'INV-1', lines: [{ ingredientId: 'coke', qty: 24, unitPricePaisa: 12000 }], paidPaisa: 100000, actor: 'Buyer' });
  assert.equal(buy.ok, true); if (!buy.ok) return;
  assert.equal(buy.bill.totalPaisa, 288000); assert.equal(buy.bill.balanceDuePaisa, 188000);
  assert.equal((d as { ingredients: Array<{ stockQty: number }> }).ingredients[0].stockQty, 34);
  const ret = createPurchaseReturn(s, d, { supplierId: sup.supplier.id, reason: 'expired', lines: [{ ingredientId: 'coke', qty: 4, unitPricePaisa: 12000 }], actor: 'Store' });
  assert.equal(ret.ok, true);
  assert.equal((d as { ingredients: Array<{ stockQty: number }> }).ingredients[0].stockQty, 30);
  const pay = paySupplierFifo(s, { supplierId: sup.supplier.id, amountPaisa: 88000, method: 'CASH', actor: 'Acct' });
  assert.equal(pay.ok, true);
  const ledger = buildSupplierLedger(s, sup.supplier.id)!;
  assert.equal(ledger.totals.purchasedPaisa, 288000);
  assert.equal(ledger.totals.returnedPaisa, 48000);
  assert.equal(ledger.totals.paidPaisa, 188000);
  assert.equal(ledger.totals.balanceDuePaisa, 52000); // 288000-48000-188000
  assert.equal(ledger.entries.at(-1)!.runningBalancePaisa, 52000);
  const contacts = buildContacts(s, d);
  assert.deepEqual(contacts.map((c) => c.kind).sort(), ['CUSTOMER', 'SUPPLIER']);
  // overpayment + return exceeding stock blocked
  assert.equal(paySupplierFifo(s, { supplierId: sup.supplier.id, amountPaisa: 99999999, method: 'CASH', actor: 'A' }).ok, false);
  assert.equal(createPurchaseReturn(s, d, { supplierId: sup.supplier.id, lines: [{ ingredientId: 'coke', qty: 999, unitPricePaisa: 1 }], actor: 'A' }).ok, false);
});

import { createPurchaseOrder, buildPoWhatsApp } from '../server/services/procurement-ap-engine.ts';
test('PO WhatsApp one-click link + SENT status', () => {
  const s = state(); const d = db();
  upsertSupplier(s, { name: 'Coke Distributor', whatsapp: '03011234567' });
  const po = createPurchaseOrder(s, d, { supplierName: 'Coke Distributor', expectedDate: '2026-12-20', lines: [{ ingredientId: 'coke', orderedQty: 24, unitPricePaisa: 12000 }], actor: 'Buyer' });
  assert.equal(po.ok, true); if (!po.ok) return;
  const w = buildPoWhatsApp(s, po.po.id, 'Demo Restaurant');
  assert.equal(w.ok, true); if (!w.ok) return;
  assert.ok(w.whatsappUrl.startsWith('https://wa.me/923011234567?text='));
  assert.ok(decodeURIComponent(w.whatsappUrl).includes(po.po.poNumber));
  assert.equal(po.po.status, 'SENT');
});
