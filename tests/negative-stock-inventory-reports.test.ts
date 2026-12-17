import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { applyKitchenWarehouseDelta, receiveWarehouseTransfer } from '../server/services/warehouse-erp.ts';
import type { WarehouseStockBalance, WarehouseTransferOrder } from '../src/types/rektrs.ts';

describe('negative kitchen stock + inventory reports', () => {
  it('served dish goes negative and replenishment settles', () => {
    const balances: WarehouseStockBalance[] = [{ warehouseId:'wh-kitchen', ingredientId:'ing-1', qtyOnHand:0, parLevel:10, reorderPoint:2, avgCostPaisa:10000, updatedAt:'' }];
    assert.equal(applyKitchenWarehouseDelta({balances, ingredientId:'ing-1', deltaQty:-2.5, avgCostPaisa:10000}).qtyOnHand, -2.5);
    const transfer = { transferNo:'TRF-1', status:'ISSUED_IN_TRANSIT', toWarehouseId:'wh-kitchen', fromWarehouseId:'wh-main', lines:[{ingredientId:'ing-1', ingredientName:'Chicken', unit:'kg', requestedQty:5, issuedQty:5, unitCostPaisa:10000}] } as unknown as WarehouseTransferOrder;
    const r = receiveWarehouseTransfer({transfer, balances, receivedBy:'Owner'});
    assert.equal(r.ok, true);
    assert.equal(balances[0].qtyOnHand, 2.5);
  });
  it('server does not clamp recipe stock and reports tab exists', () => {
    const server = fs.readFileSync('server.ts','utf8');
    assert.ok(!server.includes('ing.stockQty = Math.max(0, Number(nextStock'));
    assert.ok(server.includes("'NEGATIVE_STOCK'"));
    assert.ok(server.includes("type: 'RECIPE_DEPLETION'"));
    const ui = fs.readFileSync('src/components/WarehouseErpConsole.tsx','utf8');
    assert.ok(ui.includes('Inventory Reports'));
    assert.ok(ui.includes('Negative stock only'));
    assert.ok(ui.includes('All Warehouses'));
  });
});
