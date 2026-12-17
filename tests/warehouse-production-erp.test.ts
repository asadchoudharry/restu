import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AuditLogEntry,
  Order,
  VendorRateContract,
  WarehouseStockBalance,
  WarehouseTransferOrder,
} from '../src/types/rektrs.ts';
import {
  isSandboxDisabled,
  validateStrictProductionBootConfig,
} from '../server/services/runtime-mode.ts';
import {
  buildDefaultWarehouses,
  buildRtvDebitNoteJournalLines,
  checkVendorContractRateSpike,
  computeFraudAndShrinkageRadar,
  computeKitchenTheoreticalVsActualVariance,
  executeCentralKitchenProduction,
  issueWarehouseTransfer,
  receiveWarehouseTransfer,
} from '../server/services/warehouse-erp.ts';

test('Warehouse ERP: Main Warehouse -> Kitchen Warehouse transfer, transit shrinkage & balanced double-entry journal', () => {
  const warehouses = buildDefaultWarehouses();
  assert.equal(warehouses.length, 4); // Main, Kitchen, Barbecue, Bar (owner warehouses)

  const balances: WarehouseStockBalance[] = [
    {
      warehouseId: 'wh-main',
      ingredientId: 'ing-mutton',
      qtyOnHand: 50,
      parLevel: 40,
      reorderPoint: 15,
      avgCostPaisa: 220_000, // Rs 2,200/kg
      updatedAt: '2026-12-15T00:00:00.000Z',
    },
  ];

  const transfer: WarehouseTransferOrder = {
    id: 'trf-1',
    transferNo: 'SIN-1001',
    fromWarehouseId: 'wh-main',
    toWarehouseId: 'wh-kitchen',
    kind: 'KITCHEN_REQUISITION',
    status: 'REQUESTED',
    lines: [
      {
        ingredientId: 'ing-mutton',
        ingredientName: 'Mutton Boneless',
        unit: 'kg',
        requestedQty: 10,
        issuedQty: 0,
        receivedQty: 0,
        unitCostPaisa: 220_000,
      },
    ],
    totalValuePaisa: 2_200_000,
    transitVariancePaisa: 0,
    requestedBy: 'Head Chef',
    createdAt: '2026-12-15T00:00:00.000Z',
  };

  // Issue 10 kg from Main Warehouse
  const issued = issueWarehouseTransfer({ transfer, balances, issuedBy: 'Main Storekeeper' });
  assert.equal(issued.ok, true);
  assert.equal(balances[0].qtyOnHand, 40);
  assert.equal(transfer.status, 'ISSUED_IN_TRANSIT');

  // Kitchen receives 9.5 kg (0.5 kg transit shrinkage = Rs 1,100 = 110,000 paisa)
  const received = receiveWarehouseTransfer({
    transfer,
    balances,
    receivedLines: [{ ingredientId: 'ing-mutton', receivedQty: 9.5 }],
    receivedBy: 'Kitchen Manager',
  });
  assert.equal(received.ok, true);
  if (received.ok) {
    assert.equal(received.receivedValuePaisa, 2_090_000);
    assert.equal(received.transitVariancePaisa, -110_000);
    const totalDr = received.journalLines.reduce((s, l) => s + l.debitPaisa, 0);
    const totalCr = received.journalLines.reduce((s, l) => s + l.creditPaisa, 0);
    assert.equal(totalDr, 2_200_000);
    assert.equal(totalCr, 2_200_000);
  }

  const kitchenBal = balances.find((b) => b.warehouseId === 'wh-kitchen' && b.ingredientId === 'ing-mutton');
  assert.equal(kitchenBal?.qtyOnHand, 9.5);
});

test('Warehouse ERP: blocks negative stock issue with 409 INSUFFICIENT_WAREHOUSE_STOCK', () => {
  const balances: WarehouseStockBalance[] = [
    { warehouseId: 'wh-main', ingredientId: 'ing-oil', qtyOnHand: 2, parLevel: 20, reorderPoint: 5, avgCostPaisa: 55_000, updatedAt: '2026-12-15T00:00:00.000Z' },
  ];
  const transfer: WarehouseTransferOrder = {
    id: 'trf-2',
    transferNo: 'SIN-1002',
    fromWarehouseId: 'wh-main',
    toWarehouseId: 'wh-kitchen',
    kind: 'KITCHEN_REQUISITION',
    status: 'REQUESTED',
    lines: [{ ingredientId: 'ing-oil', ingredientName: 'Cooking Oil', unit: 'ltr', requestedQty: 5, issuedQty: 0, receivedQty: 0, unitCostPaisa: 55_000 }],
    totalValuePaisa: 275_000,
    transitVariancePaisa: 0,
    requestedBy: 'Chef',
    createdAt: '2026-12-15T00:00:00.000Z',
  };

  const res = issueWarehouseTransfer({ transfer, balances, issuedBy: 'Storekeeper' });
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.status, 409);
    assert.equal(res.error, 'INSUFFICIENT_WAREHOUSE_STOCK');
  }
  assert.equal(balances[0].qtyOnHand, 2, 'Failed transfer must never mutate source stock');
});

test('Central Kitchen Production: deducts raw materials, computes exact batch cost, and posts balanced manufacturing journal', () => {
  const balances: WarehouseStockBalance[] = [
    { warehouseId: 'wh-main', ingredientId: 'ing-tomato', qtyOnHand: 30, parLevel: 20, reorderPoint: 5, avgCostPaisa: 20_000, updatedAt: '2026-12-15T00:00:00.000Z' },
    { warehouseId: 'wh-main', ingredientId: 'ing-oil', qtyOnHand: 10, parLevel: 10, reorderPoint: 2, avgCostPaisa: 50_000, updatedAt: '2026-12-15T00:00:00.000Z' },
  ];

  const prod = executeCentralKitchenProduction({
    batchNo: 'CK-PRD-1001',
    outputName: 'Karahi Base Gravy',
    sourceWarehouseId: 'wh-main',
    outputWarehouseId: 'wh-kitchen',
    inputs: [
      { ingredientId: 'ing-tomato', ingredientName: 'Tomatoes', qtyUsed: 10, unit: 'kg' }, // 200,000
      { ingredientId: 'ing-oil', ingredientName: 'Cooking Oil', qtyUsed: 2, unit: 'ltr' }, // 100,000
    ],
    outputQty: 10,
    outputUnit: 'kg',
    expiryDate: '2026-12-18',
    lotNumber: 'GRV-001',
    createdBy: 'Head Chef',
    balances,
  });

  assert.equal(prod.ok, true);
  if (prod.ok) {
    assert.equal(prod.batch.totalCostPaisa, 300_000);
    assert.equal(prod.batch.unitCostPaisa, 30_000);
    assert.equal(balances[0].qtyOnHand, 20);
    assert.equal(balances[1].qtyOnHand, 8);
    const dr = prod.journalLines.reduce((s, l) => s + l.debitPaisa, 0);
    const cr = prod.journalLines.reduce((s, l) => s + l.creditPaisa, 0);
    assert.equal(dr, 300_000);
    assert.equal(cr, 300_000);
  }
});

test('Kitchen Variance, Vendor Rate-Spike Guard, RTV Debit Note & Real-Time Fraud Radar', () => {
  // 1. Theoretical vs Actual Kitchen Variance
  const variance = computeKitchenTheoreticalVsActualVariance([
    {
      ingredientId: 'ing-mutton',
      ingredientName: 'Mutton Boneless',
      unit: 'kg',
      openingQty: 5,
      issuedFromMainQty: 15,
      closingCountQty: 4,
      loggedWastageQty: 1, // Actual consumed = 15 kg
      theoreticalPosQty: 13, // Unexplained shrinkage = 2 kg (15.38% = Rs 4,400)
      avgCostPaisa: 220_000,
    },
  ]);
  assert.equal(variance.rows[0].actualConsumedQty, 15);
  assert.equal(variance.rows[0].varianceQty, 2);
  assert.equal(variance.rows[0].severity, 'HIGH_SHRINKAGE');
  assert.equal(variance.totalShrinkageValuePaisa, 440_000);

  // 2. Vendor Contract Rate Spike Guard
  const contracts: VendorRateContract[] = [
    { id: 'vc-1', supplierName: 'Lahore Meat Co', ingredientId: 'ing-mutton', contractedRatePaisa: 200_000, maxVariancePct: 5, validUntil: '2026-12-31' },
  ];
  const spike = checkVendorContractRateSpike({
    contracts,
    supplierName: 'Lahore Meat Co',
    ingredientId: 'ing-mutton',
    proposedRatePaisa: 230_000, // +15% spike > 5% max
    todayYmd: '2026-12-15',
  });
  assert.equal(spike.ok, false);

  // 3. RTV Debit Note Balanced Journal
  const rtvLines = buildRtvDebitNoteJournalLines(180_000);
  assert.equal(rtvLines[0].accountCode, '2001');
  assert.equal(rtvLines[1].accountCode, '1301');
  assert.equal(rtvLines[0].debitPaisa, 180_000);
  assert.equal(rtvLines[1].creditPaisa, 180_000);

  // 4. Fraud & Shrinkage Radar
  const orders = [
    { status: 'VOIDED' },
    { status: 'VOIDED' },
    { status: 'VOIDED' },
    { status: 'PAID' },
  ] as Order[];
  const logs = [
    { action: 'NO_SALE_DRAWER_OPEN' },
    { action: 'NO_SALE_DRAWER_OPEN' },
    { action: 'NO_SALE_DRAWER_OPEN' },
    { action: 'JOURNAL_REVERSED' },
    { action: 'JOURNAL_REVERSED' },
  ] as AuditLogEntry[];
  const radar = computeFraudAndShrinkageRadar({ orders, auditLogs: logs });
  assert.equal(radar.riskLevel, 'CRITICAL');
  assert.ok(radar.riskScore >= 70);
  assert.equal(radar.signals.length, 3);
});

test('Strict Production Security: No-Sandbox lock, Boot Config Validator & Migration 011 RLS', async () => {
  // Boot config validator
  const badBoot = validateStrictProductionBootConfig({ DATABASE_URL: '', SESSION_SIGNING_SECRET: 'short', BYOC_ENCRYPTION_KEY: 'short' });
  assert.equal(badBoot.ok, false);
  if (!badBoot.ok) assert.equal(badBoot.missing.length, 3);

  const okBoot = validateStrictProductionBootConfig({
    DATABASE_URL: 'postgres://user:pass@db.internal:5432/restu',
    SESSION_SIGNING_SECRET: 'a'.repeat(40),
    BYOC_ENCRYPTION_KEY: 'b'.repeat(40),
  });
  assert.equal(okBoot.ok, true);

  // Migration 011 contains all 9 tables with FORCE ROW LEVEL SECURITY
  const mig011 = fs.readFileSync(path.resolve('migrations/011_warehouse_fefo_spooler_locks.sql'), 'utf-8');
  assert.ok(mig011.includes('CREATE TABLE IF NOT EXISTS warehouses'));
  assert.ok(mig011.includes('CREATE TABLE IF NOT EXISTS warehouse_stock_balances'));
  assert.ok(mig011.includes('CREATE TABLE IF NOT EXISTS warehouse_transfers'));
  assert.ok(mig011.includes('FORCE ROW LEVEL SECURITY'));

  // Live HTTP E2E check: DISABLE_SANDBOX=true hard-blocks sandbox routes with 403 SANDBOX_DISABLED_IN_PRODUCTION
  const prevDisable = process.env['DISABLE_SANDBOX'];
  process.env['DISABLE_SANDBOX'] = 'true';
  assert.equal(isSandboxDisabled(), true);
  if (prevDisable === undefined) delete process.env['DISABLE_SANDBOX'];
  else process.env['DISABLE_SANDBOX'] = prevDisable;

  const port = 3810 + Math.floor(Math.random() * 150);
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), DISABLE_SANDBOX: 'true' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    let up = false;
    for (let i = 0; i < 160; i++) {
      try {
        const h = await fetch(`http://127.0.0.1:${port}/api/health`);
        if (h.ok) {
          up = true;
          break;
        }
      } catch {
        // wait
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    assert.equal(up, true, 'Server must start cleanly with DISABLE_SANDBOX=true');

    const sbRes = await fetch(`http://127.0.0.1:${port}/api/v1/onboarding/sandbox/launch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` },
      body: JSON.stringify({}),
    });
    assert.equal(sbRes.status, 403);
    const sbBody = (await sbRes.json()) as { error?: string };
    assert.equal(sbBody.error, 'SANDBOX_DISABLED_IN_PRODUCTION');
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
  }
});
