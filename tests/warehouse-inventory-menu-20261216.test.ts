import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const inv = readFileSync(new URL('../src/components/DeliveryAndMandiView.tsx', import.meta.url), 'utf8');
const hub = readFileSync(new URL('../src/components/EnterpriseSuiteHubView.tsx', import.meta.url), 'utf8');

test('menu is Warehouse & Inventory; Stock, Mandi & Waste menu is gone', () => {
  assert.ok(app.includes('label="Warehouse & Inventory"'));
  assert.ok(app.includes("label: 'Warehouse & Inventory'"));
  assert.ok(!app.includes('Stock, Mandi & Waste'));
  assert.ok(!app.includes('Warehouse ERP & Stock'));
});

test('stock, wastage, count and movement log live in Warehouse & Inventory', () => {
  assert.ok(app.includes('invScope="WAREHOUSE"'));
  assert.ok(inv.includes("{ id: 'STOCK' as const, label: 'Stock & Wastage' }"));
  assert.ok(inv.includes("{ id: 'AUDIT' as const, label: 'Stock Count & Variance' }"));
  assert.ok(inv.includes("{ id: 'LOGS' as const, label: 'Movement Audit Log' }"));
  assert.ok(inv.includes('Wastage & Staff Meal Log'));
  assert.ok(inv.includes('Live Kitchen Inventory'));
});

test('Mandi purchase lives in Buyer Centre (Suppliers), not warehouse', () => {
  assert.ok(app.includes('invScope="BUYER" initialInvTab="BUYER"'));
  assert.ok(inv.includes("{ id: 'MANDI' as const, label: 'Mandi Purchase' }"));
  assert.ok(inv.includes("invTab === 'MANDI'"));
  assert.ok(inv.includes('Quick Mandi Petty-Cash Purchase'));
  // warehouse tab list must not offer Mandi
  const warehouseTabs = inv.slice(inv.indexOf("invScope === 'WAREHOUSE'"), inv.indexOf("invScope === 'BUYER'"));
  assert.ok(!warehouseTabs.includes("'MANDI'"));
});

test('warehouse tabs are not duplicated in Enterprise Suite', () => {
  assert.ok(hub.includes("title: 'Warehouse & Inventory'"));
  assert.ok(hub.includes("c.id !== 'WAREHOUSE_INV_DEPT'"));
  assert.ok(hub.includes("t.category !== 'WAREHOUSE_INV_DEPT'"));
});
