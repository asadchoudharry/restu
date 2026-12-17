import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { applyKitchenWarehouseDelta } from '../server/services/warehouse-erp.ts';
import type { WarehouseStockBalance } from '../src/types/rektrs.ts';
import {
  buildTenantBackupEnvelope,
  verifyTenantBackupEnvelope,
} from '../server/services/enterprise-suite.ts';

describe('Phase 8 — Closed-Loop Kitchen Warehouse, SHA-256 Backup/Restore & POS UI Upgrades', () => {
  it('auto-deducts from wh-kitchen on POS sale and restores on pre-cook void allowing negative stock', () => {
    const balances: WarehouseStockBalance[] = [
      {
        warehouseId: 'wh-main',
        ingredientId: 'ing-chicken',
        qtyOnHand: 50,
        parLevel: 40,
        reorderPoint: 10,
        avgCostPaisa: 75000,
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        warehouseId: 'wh-kitchen',
        ingredientId: 'ing-chicken',
        qtyOnHand: 12,
        parLevel: 20,
        reorderPoint: 5,
        avgCostPaisa: 75000,
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];

    // POS order sells 1.5 kg chicken
    const afterSale = applyKitchenWarehouseDelta({
      balances,
      ingredientId: 'ing-chicken',
      deltaQty: -1.5,
      avgCostPaisa: 75000,
      reorderPoint: 5,
    });
    assert.equal(afterSale.qtyOnHand, 10.5);
    assert.equal(balances.find((b) => b.warehouseId === 'wh-main')?.qtyOnHand, 50);

    // Pre-cook void restores 1.5 kg chicken
    const afterVoid = applyKitchenWarehouseDelta({
      balances,
      ingredientId: 'ing-chicken',
      deltaQty: 1.5,
      avgCostPaisa: 75000,
      reorderPoint: 5,
    });
    assert.equal(afterVoid.qtyOnHand, 12);

    // Served without stock goes negative; replenishment settles it
    const clamped = applyKitchenWarehouseDelta({
      balances,
      ingredientId: 'ing-chicken',
      deltaQty: -99,
      avgCostPaisa: 75000,
      reorderPoint: 5,
    });
    assert.equal(clamped.qtyOnHand, -87);
  });

  it('exports SHA-256 signed backup envelope, strips staff PINs, and rejects tampered snapshots', () => {
    const rawSnapshot = {
      catalog: [{ id: 'item-1', name: 'Chicken Karahi' }],
      orders: [{ id: 'ord-1', totalPaisa: 185000 }],
      ingredients: [{ id: 'ing-1', name: 'Chicken' }],
      warehouses: [{ id: 'wh-main' }, { id: 'wh-kitchen' }],
      staff: [{ id: 'st-1', name: 'Owner', pin: '1234', pinHash: 'sha256:secret' }],
    };

    const envelope = buildTenantBackupEnvelope({
      tenantId: 'rektrs',
      branchName: 'Gulberg Flagship Branch',
      snapshot: rawSnapshot,
    });

    assert.equal(envelope.schemaVersion, 'zillbill-backup-v1');
    assert.equal(envelope.counts.catalog, 1);
    assert.equal(envelope.counts.orders, 1);
    assert.equal(envelope.checksumSha256.length, 64);

    // Verify PIN / pinHash were stripped from snapshot
    const serializedStaff = JSON.stringify((envelope.snapshot as { staff: unknown[] }).staff);
    assert.ok(!serializedStaff.includes('1234'), 'Raw PIN must never appear in backup');
    assert.ok(!serializedStaff.includes('sha256:secret'), 'PIN hash must never appear in backup');

    // Valid envelope passes verification
    const validCheck = verifyTenantBackupEnvelope(envelope);
    assert.equal(validCheck.ok, true);

    // Tampered envelope is rejected with BACKUP_CHECKSUM_MISMATCH
    const tampered = JSON.parse(JSON.stringify(envelope)) as typeof envelope;
    (tampered.snapshot as { orders: { id: string; totalPaisa: number }[] }).orders[0].totalPaisa = 1;
    const tamperedCheck = verifyTenantBackupEnvelope(tampered);
    assert.equal(tamperedCheck.ok, false);
    if (!tamperedCheck.ok) {
      assert.equal(tamperedCheck.error, 'BACKUP_CHECKSUM_MISMATCH');
    }
  });

  it('wires Phase 8 closed-loop kitchen warehouse, backup/restore routes, and frontend UI components', () => {
    const root = process.cwd();
    const serverSrc = fs.readFileSync(path.join(root, 'server.ts'), 'utf-8');
    const hubSrc = fs.readFileSync(path.join(root, 'src/components/EnterpriseSuiteHubView.tsx'), 'utf-8');
    const ovmSrc = fs.readFileSync(path.join(root, 'src/components/OrderViewModal.tsx'), 'utf-8');
    const tillSrc = fs.readFileSync(path.join(root, 'src/components/TillWorkspace.tsx'), 'utf-8');
    const opsSrc = fs.readFileSync(path.join(root, 'src/components/OperationsControlDeck.tsx'), 'utf-8');

    // Backend routes & closed-loop hooks
    assert.ok(serverSrc.includes('applyKitchenWarehouseDelta'), 'server.ts must call applyKitchenWarehouseDelta');
    assert.ok(serverSrc.includes("'/api/v1/enterprise/backup/export'"), 'backup export route missing');
    assert.ok(serverSrc.includes("'/api/v1/enterprise/backup/verify'"), 'backup verify route missing');
    assert.ok(serverSrc.includes("'/api/v1/enterprise/backup/restore'"), 'backup restore route missing');

    // Frontend UI wiring
    assert.ok(hubSrc.includes('Main Store (wh-main) vs. Kitchen Store (wh-kitchen)'), 'Warehouse Main vs Kitchen stock table missing');
    assert.ok(ovmSrc.includes('Split by Seat:'), 'OrderViewModal per-seat subtotal breakdown missing');
    assert.ok(tillSrc.includes('WITHOUT-TAX · 0%') && tillSrc.includes('PRA DUAL-TAX'), 'TillWorkspace live tax regime badge missing');
    assert.ok(opsSrc.includes('/api/v1/enterprise/backup/export') && opsSrc.includes('/api/v1/enterprise/backup/restore'), 'OperationsControlDeck backup/restore UI missing');
  });
});
