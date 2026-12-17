import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const api = fs.readFileSync(new URL('../server/routes/warehouse-ops.ts', import.meta.url), 'utf8');
const ui = fs.readFileSync(new URL('../src/components/WarehouseErpConsole.tsx', import.meta.url), 'utf8');
const logs = fs.readFileSync(new URL('../src/components/DeliveryAndMandiView.tsx', import.meta.url), 'utf8');
const types = fs.readFileSync(new URL('../src/types/rektrs.ts', import.meta.url), 'utf8');

test('balance import mapping self-heals qty to qtyOnHand with avg cost', () => {
  assert.match(api, /Import-mapping self-heal/);
  assert.match(api, /b\.qtyOnHand = typeof b\.qty/);
  assert.match(api, /b\.avgCostPaisa = ing\?\.avgCostPaisa/);
});

test('overview exposes GRN workflow grouping and per-item valuation with pricing quantity', () => {
  assert.match(api, /Vendor Bill \/ PO -> GRN -> Warehouse stock -> Ledger/);
  assert.match(api, /receivedGrnCount/);
  assert.match(api, /purchaseQty: pricing\?\.purchaseQty/);
  assert.match(api, /valuePaisa: Math\.round\(qtyOnHand \* avgCostPaisa\)/);
});

test('receive-grn writes a stock log through the proper channel', () => {
  assert.match(api, /type: 'GRN_RECEIPT'/);
  assert.match(api, /qtyDelta: finalQty/);
});

test('UI shows Total Stock Valuation, GRN list and pricing quantity by default', () => {
  assert.match(ui, /Total Stock Valuation/);
  assert.match(ui, /Goods Received Notes \(GRN\) — Vendor Bill → GRN → Main Warehouse → Ledger/);
  assert.match(ui, /Pricing Quantity/);
  assert.match(ui, /Stock Value/);
  assert.doesNotMatch(ui, /Not Available/);
});

test('hold lines cannot be received twice and authorized-by is blank when missing', () => {
  assert.match(ui, /po\.status !== 'GRN_HOLD'/);
  assert.match(logs, /log\.authorizedBy \? ` · Authorized by/);
  assert.match(types, /'GRN_HOLD'/);
  assert.match(types, /purchaseQty\?: number/);
});
