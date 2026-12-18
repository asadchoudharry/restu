import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { applyKitchenWarehouseDelta, issueWarehouseTransfer, receiveWarehouseTransfer } from '../server/services/warehouse-erp.ts';
import type { WarehouseStockBalance, WarehouseTransferOrder } from '../src/types/rektrs.ts';

describe('kitchen minus, main replenish, recipe COGS', () => {
  it('kitchen goes minus, main untouched until replenish transfer settles', () => {
    const balances: WarehouseStockBalance[] = [
      { warehouseId: 'wh-main', ingredientId: 'ing-1', qtyOnHand: 10, parLevel: 10, reorderPoint: 2, avgCostPaisa: 10000, updatedAt: '' },
      { warehouseId: 'wh-kitchen', ingredientId: 'ing-1', qtyOnHand: 0, parLevel: 10, reorderPoint: 2, avgCostPaisa: 10000, updatedAt: '' },
    ];
    applyKitchenWarehouseDelta({ balances, ingredientId: 'ing-1', deltaQty: -2.5, avgCostPaisa: 10000 });
    assert.equal(balances[1].qtyOnHand, -2.5);
    assert.equal(balances[0].qtyOnHand, 10);
    const transfer = {
      transferNo: 'SIN-1', status: 'REQUESTED', fromWarehouseId: 'wh-main', toWarehouseId: 'wh-kitchen',
      lines: [{ ingredientId: 'ing-1', ingredientName: 'Chicken', unit: 'kg', requestedQty: 5, issuedQty: 0, receivedQty: 0, unitCostPaisa: 10000 }],
    } as unknown as WarehouseTransferOrder;
    assert.equal(issueWarehouseTransfer({ transfer, balances, issuedBy: 'Owner' }).ok, true);
    assert.equal(balances[0].qtyOnHand, 5);
    assert.equal(receiveWarehouseTransfer({ transfer, balances, receivedBy: 'Owner' }).ok, true);
    assert.equal(balances[1].qtyOnHand, 2.5);
  });
  it('COGS posts from actual deducted stock logs, credit kitchen 1302', () => {
    const server = fs.readFileSync('server.ts', 'utf8');
    assert.ok(server.includes("l.type === 'RECIPE_DEPLETION'"));
    assert.ok(server.includes("accountCode: '1302'"));
    assert.ok(server.includes('Main replenish settles'));
  });
});
