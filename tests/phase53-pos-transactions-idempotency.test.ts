import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';

import { clearAllDurableStoreMemoryCaches } from '../server/services/durable-module-store.ts';
import { createIdempotencyMiddleware } from '../server/services/idempotency-service.ts';
import {
  recordNormalizedPosTransaction,
  listNormalizedPosOrders,
  getNormalizedPosLedgerCounts,
  UnbalancedJournalError,
} from '../server/services/pos-transaction-ledger.ts';

test('Phase 3 Gate: Migration 014 enforces FORCE ROW LEVEL SECURITY and Dr === Cr CHECK constraint on normalized POS tables', () => {
  const sqlText = fs.readFileSync(
    path.resolve(process.cwd(), 'migrations/014_normalized_pos_transactions.sql'),
    'utf8'
  );
  for (const tbl of ['pos_orders', 'pos_order_items', 'pos_payments', 'pos_accounting_journals', 'pos_stock_movements']) {
    assert.ok(sqlText.includes(`CREATE TABLE IF NOT EXISTS ${tbl}`), `Missing normalized table ${tbl}`);
  }
  assert.ok(sqlText.includes('FORCE ROW LEVEL SECURITY'), 'Migration 014 must enforce FORCE ROW LEVEL SECURITY');
  assert.ok(
    sqlText.includes('CHECK (total_debit_paisa = total_credit_paisa)'),
    'Migration 014 must enforce balanced Dr === Cr at DB level'
  );
});

test('Phase 3 Gate: Normalized POS transaction ledger enforces Dr === Cr invariant and survives simulated restart', async () => {
  const tenantId = `phase3-ledger-${Date.now()}`;

  // 1. Unbalanced journal MUST fail closed without writing any rows
  await assert.rejects(
    async () => {
      await recordNormalizedPosTransaction({
        tenantId,
        order: {
          id: 'ord-bad-1',
          tenantId,
          branchId: 'main',
          orderNumber: 'ORD-BAD-1',
          channel: 'DINE_IN',
          status: 'PAID',
          subtotalPaisa: 100000,
          discountPaisa: 0,
          taxPaisa: 0,
          serviceChargePaisa: 0,
          tipPaisa: 0,
          totalPaisa: 100000,
          createdAt: new Date().toISOString(),
        },
        items: [],
        payments: [],
        journals: [
          {
            id: 'j-bad-1',
            entryDate: '2026-12-15',
            reference: 'ORD-BAD-1',
            description: 'Unbalanced test entry',
            lines: [
              { accountCode: '1010', debitPaisa: 100000, creditPaisa: 0 },
              { accountCode: '4000', debitPaisa: 0, creditPaisa: 90000 },
            ],
            totalDebitPaisa: 100000,
            totalCreditPaisa: 90000,
          },
        ],
      });
    },
    (err: unknown) => err instanceof UnbalancedJournalError && err.code === 'UNBALANCED_JOURNAL_REJECTED'
  );
  assert.equal(listNormalizedPosOrders(tenantId).length, 0, 'Unbalanced transaction must not write order');

  // 2. Balanced atomic transaction succeeds and survives RAM wipe
  const res = await recordNormalizedPosTransaction({
    tenantId,
    order: {
      id: 'ord-good-1',
      tenantId,
      branchId: 'main',
      orderNumber: 'ORD-GOOD-1',
      channel: 'TAKEAWAY',
      status: 'PAID',
      subtotalPaisa: 120000,
      discountPaisa: 0,
      taxPaisa: 0,
      serviceChargePaisa: 0,
      tipPaisa: 0,
      totalPaisa: 120000,
      createdAt: new Date().toISOString(),
    },
    items: [
      {
        id: 'oi-1',
        orderId: 'ord-good-1',
        menuItemId: 'm-1',
        name: 'Chicken Karahi',
        qty: 1,
        unitPricePaisa: 120000,
        lineTotalPaisa: 120000,
      },
    ],
    payments: [
      {
        id: 'pay-1',
        orderId: 'ord-good-1',
        method: 'CASH',
        amountPaisa: 120000,
        status: 'CAPTURED',
      },
    ],
    journals: [
      {
        id: 'j-good-1',
        entryDate: '2026-12-15',
        reference: 'ORD-GOOD-1',
        description: 'POS Cash Sale',
        lines: [
          { accountCode: '1010', debitPaisa: 120000, creditPaisa: 0 },
          { accountCode: '4000', debitPaisa: 0, creditPaisa: 120000 },
        ],
        totalDebitPaisa: 120000,
        totalCreditPaisa: 120000,
      },
    ],
    stockMovements: [
      {
        id: 'sm-1',
        ingredientId: 'ing-chicken',
        warehouseId: 'wh-kitchen',
        deltaQty: -0.5,
        reason: 'POS_SALE',
        referenceId: 'ord-good-1',
      },
    ],
  });
  assert.equal(res.ok, true);
  assert.equal(res.journalsPosted, 1);
  assert.equal(res.stockMovementsRecorded, 1);

  // Simulate process restart
  clearAllDurableStoreMemoryCaches();

  const counts = getNormalizedPosLedgerCounts(tenantId);
  assert.equal(counts.orders, 1);
  assert.equal(counts.items, 1);
  assert.equal(counts.payments, 1);
  assert.equal(counts.journals, 1);
  assert.equal(counts.stockMovements, 1);
});

test('Phase 3 Gate: Idempotency-Key middleware replays exact response, blocks payload tampering (409), and survives restart', async () => {
  const tenantId = `phase3-idem-${Date.now()}`;
  const app = express();
  app.use(express.json());
  app.use('/api/v1/orders', createIdempotencyMiddleware(() => tenantId));

  let executions = 0;
  app.post('/api/v1/orders', (req, res) => {
    executions++;
    res.status(201).json({
      orderId: `ord-${executions}`,
      totalPaisa: req.body.totalPaisa,
    });
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. First request creates order
    const r1 = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'key-abc-1' },
      body: JSON.stringify({ totalPaisa: 250000 }),
    });
    assert.equal(r1.status, 201);
    const b1 = (await r1.json()) as { orderId: string; totalPaisa: number };
    assert.equal(b1.orderId, 'ord-1');
    assert.equal(executions, 1);

    // 2. Duplicate retry with SAME payload replays exact cached response (0 extra executions)
    const r2 = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'key-abc-1' },
      body: JSON.stringify({ totalPaisa: 250000 }),
    });
    assert.equal(r2.status, 201);
    assert.equal(r2.headers.get('x-idempotency-replayed'), 'true');
    const b2 = (await r2.json()) as { orderId: string; totalPaisa: number };
    assert.equal(b2.orderId, 'ord-1');
    assert.equal(executions, 1);

    // 3. Same key with DIFFERENT payload fails closed with 409 IDEMPOTENCY_KEY_PAYLOAD_MISMATCH
    const r3 = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'key-abc-1' },
      body: JSON.stringify({ totalPaisa: 999999 }),
    });
    assert.equal(r3.status, 409);
    const b3 = (await r3.json()) as { error: string };
    assert.equal(b3.error, 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH');
    assert.equal(executions, 1);

    // 4. Simulate full process restart — idempotency record MUST still replay!
    clearAllDurableStoreMemoryCaches();
    const r4 = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'key-abc-1' },
      body: JSON.stringify({ totalPaisa: 250000 }),
    });
    assert.equal(r4.status, 201);
    assert.equal(r4.headers.get('x-idempotency-replayed'), 'true');
    assert.equal(executions, 1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
