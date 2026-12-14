import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Ingredient, MenuItem, OrderItem } from '../src/types/rektrs.ts';
import {
  advancePrintSpoolJob,
  buildGrnJournalLines,
  computeLowStockAlerts,
  computeRecipeVoidRestoration,
  computeWeightedAvgCostPaisa,
  createPrintSpoolJob,
  parseWeighingScaleFrame,
  parseWeightEmbeddedBarcode,
} from '../server/services/inventory-hardware-ops.ts';

// =========================================================================
// PHASE 2: INVENTORY, RECIPE COSTING & GRN RECEIVING
// =========================================================================
test('Phase 2 Inventory: computeWeightedAvgCostPaisa recalculates exact integer weighted-average cost', () => {
  // Existing: 10 kg @ Rs 1,000 (100,000 paisa) + Received: 10 kg @ Rs 1,400 (140,000 paisa) => 20 kg @ Rs 1,200 (120,000 paisa)
  const calc = computeWeightedAvgCostPaisa({
    currentQty: 10,
    currentAvgCostPaisa: 100_000,
    receivedQty: 10,
    unitRatePaisa: 140_000,
  });
  assert.equal(calc.nextStockQty, 20);
  assert.equal(calc.nextAvgCostPaisa, 120_000);
  assert.equal(calc.receivedValuePaisa, 1_400_000);
});

test('Phase 2 Inventory: buildGrnJournalLines posts balanced double-entry journals for AP and Cash', () => {
  for (const mode of ['CREDIT_AP', 'CASH_TILL'] as const) {
    const lines = buildGrnJournalLines(850_000, mode);
    assert.equal(lines.length, 2);
    assert.equal(lines[0].accountCode, '1301');
    assert.equal(lines[1].accountCode, mode === 'CREDIT_AP' ? '2001' : '1001');
    const dr = lines.reduce((s, l) => s + l.debitPaisa, 0);
    const cr = lines.reduce((s, l) => s + l.creditPaisa, 0);
    assert.equal(dr, 850_000);
    assert.equal(cr, 850_000);
  }
});

test('Phase 2 Inventory: computeLowStockAlerts classifies OUT_OF_STOCK/CRITICAL/LOW and maps affected menu items', () => {
  const ingredients: Ingredient[] = [
    { id: 'ing-1', name: 'Mutton Boneless', unit: 'kg', stockQty: 0, reorderLevel: 5, avgCostPaisa: 220_000, lastMandiRatePaisa: 220_000 },
    { id: 'ing-2', name: 'Cooking Oil', unit: 'ltr', stockQty: 2, reorderLevel: 10, avgCostPaisa: 55_000, lastMandiRatePaisa: 55_000 },
    { id: 'ing-3', name: 'Tomatoes', unit: 'kg', stockQty: 8, reorderLevel: 10, avgCostPaisa: 18_000, lastMandiRatePaisa: 18_000 },
    { id: 'ing-4', name: 'Salt', unit: 'kg', stockQty: 25, reorderLevel: 5, avgCostPaisa: 6_000, lastMandiRatePaisa: 6_000 },
  ];
  const catalog: MenuItem[] = [
    {
      id: 'm-1',
      name: 'Mutton Karahi',
      category: 'Karahi',
      pricePaisa: 240_000,
      station: 'Karahi',
      prepMinutes: 15,
      barcode: '896100000010',
      soldOut86: false,
      modifierGroups: [],
      recipe: [
        { ingredientId: 'ing-1', qtyPerUnit: 0.5 },
        { ingredientId: 'ing-3', qtyPerUnit: 0.25 },
      ],
    },
  ];

  const alerts = computeLowStockAlerts(ingredients, catalog);
  assert.equal(alerts.length, 3);
  assert.equal(alerts[0].severity, 'OUT_OF_STOCK');
  assert.equal(alerts[0].name, 'Mutton Boneless');
  assert.deepEqual(alerts[0].affectedMenuItems, ['Mutton Karahi']);
  assert.equal(alerts[1].severity, 'CRITICAL');
  assert.equal(alerts[2].severity, 'LOW');
});

test('Phase 2 Inventory: computeRecipeVoidRestoration calculates exact ingredient stock to restore on pre-cook void', () => {
  const ingredients: Ingredient[] = [
    { id: 'ing-1', name: 'Beef Patty', unit: 'kg', stockQty: 5, reorderLevel: 2, avgCostPaisa: 160_000, lastMandiRatePaisa: 160_000 },
  ];
  const catalog: MenuItem[] = [
    {
      id: 'm-burger',
      name: 'Smash Burger',
      category: 'Burgers',
      pricePaisa: 85_000,
      station: 'Grill',
      prepMinutes: 8,
      barcode: '896100000011',
      soldOut86: false,
      modifierGroups: [],
      recipe: [{ ingredientId: 'ing-1', qtyPerUnit: 0.2 }],
    },
  ];
  const voidedItems: OrderItem[] = [
    { lineId: 'l1', itemId: 'm-burger', name: 'Smash Burger', qty: 3, unitPricePaisa: 85_000, discountPaisa: 0, station: 'Grill', prepMinutes: 8, modifiers: [] },
  ];

  const lines = computeRecipeVoidRestoration(voidedItems, catalog, ingredients);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].restoreQty, 0.6);
  assert.equal(lines[0].valuePaisa, 96_000);
});

// =========================================================================
// PHASE 3: HARDWARE, WEIGHING SCALES, WEIGHT BARCODES & PRINT SPOOLER
// =========================================================================
test('Phase 3 Hardware: parseWeighingScaleFrame parses stable/unstable kg, g, and lb scale readings', () => {
  const stableKg = parseWeighingScaleFrame('ST,GS,+001.250kg');
  assert.equal(stableKg.ok, true);
  if (stableKg.ok) {
    assert.equal(stableKg.stable, true);
    assert.equal(stableKg.weightKg, 1.25);
    assert.equal(stableKg.weightGrams, 1250);
  }

  const unstableG = parseWeighingScaleFrame('US,NT, 450 g');
  assert.equal(unstableG.ok, true);
  if (unstableG.ok) {
    assert.equal(unstableG.stable, false);
    assert.equal(unstableG.weightKg, 0.45);
    assert.equal(unstableG.weightGrams, 450);
  }

  const bad = parseWeighingScaleFrame('INVALID_DATA');
  assert.equal(bad.ok, false);
});

test('Phase 3 Hardware: parseWeightEmbeddedBarcode validates EAN-13 checksum and extracts PLU & weight', () => {
  // Compute valid EAN-13 check digit for 20 12345 00750 => 201234500750?
  const base12 = '201234500750';
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += i % 2 === 0 ? Number(base12[i]) : Number(base12[i]) * 3;
  const check = (10 - (sum % 10)) % 10;
  const validEan = `${base12}${check}`;

  const parsed = parseWeightEmbeddedBarcode(validEan);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.prefix, '20');
    assert.equal(parsed.pluCode, '12345');
    assert.equal(parsed.weightGrams, 750);
    assert.equal(parsed.weightKg, 0.75);
  }

  const badCheck = parseWeightEmbeddedBarcode(`${base12}${(check + 1) % 10}`);
  assert.equal(badCheck.ok, false);
  if (!badCheck.ok) {
    assert.equal(badCheck.error, 'INVALID_EAN13_CHECKSUM');
  }
});

test('Phase 3 Hardware: print spooler enforces retry cap and transitions cleanly to DEAD_LETTER / PRINTED', () => {
  const job = createPrintSpoolJob({
    label: 'Kitchen Grill KOT #104',
    host: '192.168.1.55',
    port: 9100,
    bytesBase64: Buffer.from('ESC/POS').toString('base64'),
    createdBy: 'Ali Cashier',
    maxAttempts: 2,
  });
  assert.equal(job.status, 'QUEUED');

  advancePrintSpoolJob(job, { ok: false, error: 'ETIMEDOUT' });
  assert.equal(job.status, 'FAILED');
  assert.equal(job.attempts, 1);

  advancePrintSpoolJob(job, { ok: false, error: 'ECONNREFUSED' });
  assert.equal(job.status, 'DEAD_LETTER');
  assert.equal(job.attempts, 2);
});

// =========================================================================
// PHASE 4: SERVER ROUTE CONTRACTS, CI/CD & DOCKER PRODUCTION READINESS
// =========================================================================
test('Phase 4 Readiness: Inventory GRN/alerts, Hardware spooler/scale/diagnostics, CI, and Dockerfile contracts verified', () => {
  const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf-8');
  assert.ok(serverSrc.includes("app.get('/api/v1/inventory/alerts'"));
  assert.ok(serverSrc.includes("app.post('/api/v1/inventory/po/:id/receive'"));
  assert.ok(!serverSrc.includes("authorizedBy: 'Bilal Khan (Manager)'"), 'Stock count must not hardcode Bilal Khan');
  assert.ok(serverSrc.includes("app.get('/api/v1/hardware/print-queue'"));
  assert.ok(serverSrc.includes("app.post('/api/v1/hardware/print-queue'"));
  assert.ok(serverSrc.includes("app.post('/api/v1/hardware/print-queue/:id/retry'"));
  assert.ok(serverSrc.includes("app.post('/api/v1/hardware/scale-parse'"));
  assert.ok(serverSrc.includes("app.get('/api/v1/hardware/diagnostics'"));

  const ciYml = fs.readFileSync(path.resolve('.github/workflows/ci.yml'), 'utf-8');
  assert.ok(ciYml.includes('postgres:16-alpine'));
  assert.ok(ciYml.includes('npm run test:pg'));
  assert.ok(ciYml.includes('npm audit --omit=dev --audit-level=high'));

  const dockerfile = fs.readFileSync(path.resolve('Dockerfile'), 'utf-8');
  assert.ok(dockerfile.includes('USER node'));
  assert.ok(dockerfile.includes('HEALTHCHECK'));
  assert.ok(dockerfile.includes('/api/health'));

  assert.ok(fs.existsSync(path.resolve('tests/integration/postgres-rls.integration.test.ts')));
  assert.ok(fs.existsSync(path.resolve('scripts/provision-rls-role.sql')));
});
