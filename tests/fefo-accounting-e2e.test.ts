import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Ingredient, InventoryBatch, JournalEntry } from '../src/types/rektrs.ts';
import {
  allocateFefoBatches,
  buildReversingJournalLines,
  computeExpiringBatches,
  isDateInLockedPeriod,
} from '../server/services/inventory-hardware-ops.ts';

test('FEFO (F045): skips expired lots and consumes earliest-expiring usable lots first', () => {
  const nowIso = '2026-12-14T10:00:00.000Z';
  const batches: InventoryBatch[] = [
    {
      id: 'b-expired',
      ingredientId: 'ing-chicken',
      lotNumber: 'LOT-OLD',
      qtyRemaining: 10,
      unit: 'kg',
      expiryDate: '2026-12-12', // expired
      receivedAt: '2026-12-08T08:00:00.000Z',
      unitCostPaisa: 65_000,
    },
    {
      id: 'b-later',
      ingredientId: 'ing-chicken',
      lotNumber: 'LOT-LATER',
      qtyRemaining: 8,
      unit: 'kg',
      expiryDate: '2026-12-20',
      receivedAt: '2026-12-13T08:00:00.000Z',
      unitCostPaisa: 68_000,
    },
    {
      id: 'b-soon',
      ingredientId: 'ing-chicken',
      lotNumber: 'LOT-SOON',
      qtyRemaining: 4,
      unit: 'kg',
      expiryDate: '2026-12-16',
      receivedAt: '2026-12-11T08:00:00.000Z',
      unitCostPaisa: 66_000,
    },
  ];

  const alloc = allocateFefoBatches(batches, 6, nowIso);
  assert.deepEqual(alloc.skippedExpiredBatches, ['LOT-OLD']);
  assert.equal(alloc.allocatedQty, 6);
  assert.equal(alloc.shortfallQty, 0);
  assert.equal(alloc.allocations.length, 2);
  assert.equal(alloc.allocations[0].lotNumber, 'LOT-SOON');
  assert.equal(alloc.allocations[0].qtyTaken, 4);
  assert.equal(alloc.allocations[1].lotNumber, 'LOT-LATER');
  assert.equal(alloc.allocations[1].qtyTaken, 2);

  const ingredients: Ingredient[] = [
    { id: 'ing-chicken', name: 'Chicken Breast', unit: 'kg', stockQty: 22, reorderLevel: 5, avgCostPaisa: 66_000, lastMandiRatePaisa: 66_000 },
  ];
  const alerts = computeExpiringBatches(batches, ingredients, 5, nowIso);
  assert.equal(alerts.length, 2);
  assert.equal(alerts[0].status, 'EXPIRED');
  assert.equal(alerts[0].lotNumber, 'LOT-OLD');
  assert.equal(alerts[0].atRiskValuePaisa, 650_000);
  assert.equal(alerts[1].status, 'EXPIRING_SOON');
  assert.equal(alerts[1].lotNumber, 'LOT-SOON');
});

test('Accounting (F064): period lock blocks <= lock date and reversal swaps Dr/Cr cleanly', () => {
  assert.equal(isDateInLockedPeriod('2026-11-30T23:59:59.000Z', '2026-11-30'), true);
  assert.equal(isDateInLockedPeriod('2026-12-01T00:00:01.000Z', '2026-11-30'), false);

  const original: JournalEntry = {
    id: 'jrn-1',
    ref: 'MAN-101',
    sourceModule: 'Manual Journal',
    description: 'Utility accrual',
    createdAt: '2026-12-10T10:00:00.000Z',
    balanced: true,
    lines: [
      { accountCode: '5301', accountName: 'Utilities Expense', debitPaisa: 450_000, creditPaisa: 0 },
      { accountCode: '2001', accountName: 'Accounts Payable', debitPaisa: 0, creditPaisa: 450_000 },
    ],
  };

  const rev = buildReversingJournalLines(original);
  assert.equal(rev.length, 2);
  assert.equal(rev[0].debitPaisa, 0);
  assert.equal(rev[0].creditPaisa, 450_000);
  assert.equal(rev[1].debitPaisa, 450_000);
  assert.equal(rev[1].creditPaisa, 0);

  const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf-8');
  assert.ok(serverSrc.includes("app.post('/api/v1/inventory/batches'"));
  assert.ok(serverSrc.includes("app.get('/api/v1/inventory/batches/fefo-alerts'"));
  assert.ok(serverSrc.includes("app.post('/api/v1/inventory/batches/allocate'"));
  assert.ok(serverSrc.includes("app.post('/api/v1/accounting/period-lock'"));
  assert.ok(serverSrc.includes("app.post('/api/v1/accounting/journals/:id/reverse'"));
});

test('Live HTTP E2E: Express server boots cleanly, serves /api/health, and fails closed on unauthenticated protected routes', async () => {
  const port = 3590 + Math.floor(Math.random() * 200);
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    let healthy = false;
    let healthJson: Record<string, unknown> = {};
    for (let i = 0; i < 160; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/health`);
        if (res.ok) {
          healthJson = (await res.json()) as Record<string, unknown>;
          healthy = true;
          break;
        }
      } catch {
        // waiting for server bind
      }
      await new Promise((r) => setTimeout(r, 250));
    }

    assert.equal(healthy, true, 'Express server must respond 200 OK on /api/health');
    assert.equal(healthJson.status, 'ok');

    // Protected accounting period-lock must fail closed without an authenticated admin session
    const lockRes = await fetch(`http://127.0.0.1:${port}/api/v1/accounting/period-lock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` },
      body: JSON.stringify({ lockedThroughDate: '2026-11-30' }),
    });
    assert.ok(
      lockRes.status === 401 || lockRes.status === 403,
      `Expected 401/403 on unauthenticated period-lock, got ${lockRes.status}`
    );

    // Protected hardware scale-parse must fail closed without a till session
    const scaleRes = await fetch(`http://127.0.0.1:${port}/api/v1/hardware/scale-parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` },
      body: JSON.stringify({ rawFrame: 'ST,GS,+001.250kg' }),
    });
    assert.ok(
      scaleRes.status === 401 || scaleRes.status === 403,
      `Expected 401/403 on unauthenticated scale-parse, got ${scaleRes.status}`
    );
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
  }
});
