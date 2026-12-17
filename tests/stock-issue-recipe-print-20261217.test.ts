import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  approveWarehouseTransfer,
  buildDefaultWarehouses,
  buildStockMovements,
  issueWarehouseTransfer,
  receiveWarehouseTransfer,
} from '../server/services/warehouse-erp.ts';
import {
  buildEscPosRecipeCard,
  buildEscPosStockTransferChallan,
  buildPrintTemplatePreviews,
  resolveReceiptPrinter,
} from '../src/lib/hardware-hub.ts';
import { computeRecipeCosting } from '../src/lib/recipe-costing.ts';
import type {
  Ingredient,
  MenuItem,
  WarehouseStockBalance,
  WarehouseTransferOrder,
} from '../src/types/rektrs.ts';
import {
  buildRecipeCardA4Document,
  buildRecipeCardParams,
} from '../src/utils/recipePrint.ts';
import {
  buildStockMovementA4Document,
  buildStockMovementReceiptParams,
  buildStockTransferA4Document,
  stockTransferDirection,
} from '../src/utils/transferPrint.ts';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

function makeTransfer(overrides: Partial<WarehouseTransferOrder> = {}): WarehouseTransferOrder {
  return {
    id: 'trf-1',
    transferNo: 'SIN-3001',
    fromWarehouseId: 'wh-main',
    toWarehouseId: 'wh-barbecue',
    kind: 'KITCHEN_REQUISITION',
    status: 'REQUESTED',
    lines: [
      {
        ingredientId: 'ing-1',
        ingredientName: 'Chicken',
        unit: 'kg',
        requestedQty: 4,
        issuedQty: 0,
        receivedQty: 0,
        unitCostPaisa: 78000,
      },
      {
        ingredientId: 'ing-2',
        ingredientName: 'Oil',
        unit: 'ltr',
        requestedQty: 2,
        issuedQty: 0,
        receivedQty: 0,
        unitCostPaisa: 45000,
      },
    ],
    totalValuePaisa: 4 * 78000 + 2 * 45000,
    transitVariancePaisa: 0,
    requestedBy: 'Barbecue Chef',
    createdAt: '2026-12-17T10:00:00.000Z',
    ...overrides,
  };
}

function makeBalances(): WarehouseStockBalance[] {
  const now = new Date().toISOString();
  return [
    { warehouseId: 'wh-main', ingredientId: 'ing-1', qtyOnHand: 10, parLevel: 5, reorderPoint: 2, avgCostPaisa: 78000, updatedAt: now },
    { warehouseId: 'wh-main', ingredientId: 'ing-2', qtyOnHand: 6, parLevel: 5, reorderPoint: 2, avgCostPaisa: 45000, updatedAt: now },
    { warehouseId: 'wh-barbecue', ingredientId: 'ing-1', qtyOnHand: 1, parLevel: 5, reorderPoint: 2, avgCostPaisa: 78000, updatedAt: now },
  ];
}

test('stock issue flow REQUESTED -> APPROVED -> DISPATCHED -> RECEIVED moves both balances with journals', () => {
  const transfer = makeTransfer();
  const balances = makeBalances();

  const approved = approveWarehouseTransfer({ transfer, approvedBy: 'Manager' });
  assert.equal(approved.ok, true);
  assert.equal(transfer.status, 'APPROVED');
  assert.equal(transfer.approvedBy, 'Manager');
  assert.ok(transfer.approvedAt);
  // Approval moves no stock.
  assert.equal(balances[0].qtyOnHand, 10);
  // Double approve is rejected.
  assert.equal(approveWarehouseTransfer({ transfer, approvedBy: 'Manager' }).ok, false);

  const issued = issueWarehouseTransfer({ transfer, balances, issuedBy: 'Storekeeper' });
  assert.equal(issued.ok, true);
  if (!issued.ok) return;
  assert.equal(transfer.status, 'ISSUED_IN_TRANSIT');
  assert.equal(balances.find((b) => b.warehouseId === 'wh-main' && b.ingredientId === 'ing-1')?.qtyOnHand, 6);
  assert.equal(balances.find((b) => b.warehouseId === 'wh-main' && b.ingredientId === 'ing-2')?.qtyOnHand, 4);
  const issueDebit = issued.journalLines.reduce((s, l) => s + l.debitPaisa, 0);
  const issueCredit = issued.journalLines.reduce((s, l) => s + l.creditPaisa, 0);
  assert.equal(issueDebit, issueCredit);
  assert.ok(issued.journalLines.some((l) => l.accountCode === '1350'));
  transfer.issueJournalId = 'jrn-issue';

  const received = receiveWarehouseTransfer({ transfer, balances, receivedBy: 'Barbecue Chef' });
  assert.equal(received.ok, true);
  if (!received.ok) return;
  assert.equal(transfer.status, 'RECEIVED');
  assert.equal(balances.find((b) => b.warehouseId === 'wh-barbecue' && b.ingredientId === 'ing-1')?.qtyOnHand, 5);
  assert.equal(balances.find((b) => b.warehouseId === 'wh-barbecue' && b.ingredientId === 'ing-2')?.qtyOnHand, 2);
  const recDebit = received.journalLines.reduce((s, l) => s + l.debitPaisa, 0);
  const recCredit = received.journalLines.reduce((s, l) => s + l.creditPaisa, 0);
  assert.equal(recDebit, recCredit);
});

test('movement history: every stage, direction OUT/IN/RETURN, from/to, people, reference', () => {
  const warehouses = buildDefaultWarehouses();
  assert.deepEqual(
    warehouses.map((w) => w.name),
    ['Main Warehouse', 'Kitchen Warehouse', 'Barbecue Warehouse', 'Bar Warehouse']
  );
  const issue = makeTransfer({
    status: 'RECEIVED',
    approvedBy: 'Manager',
    approvedAt: '2026-12-17T10:05:00.000Z',
    issuedBy: 'Storekeeper',
    issuedAt: '2026-12-17T10:10:00.000Z',
    receivedBy: 'Barbecue Chef',
    receivedAt: '2026-12-17T10:20:00.000Z',
    issueJournalId: 'jrn-1',
    journalId: 'jrn-2',
  });
  const ret = makeTransfer({
    id: 'trf-2',
    transferNo: 'SIN-3002',
    kind: 'RETURN_TO_MAIN',
    fromWarehouseId: 'wh-kitchen',
    toWarehouseId: 'wh-main',
    status: 'ISSUED_IN_TRANSIT',
    issuedBy: 'Kitchen Chef',
    issuedAt: '2026-12-17T11:00:00.000Z',
  });
  const movements = buildStockMovements({
    transfers: [issue, ret],
    warehouses,
    supplierPOs: [
      {
        poNumber: 'PO-1', supplierName: 'Mandi Supplier', ingredientName: 'Chicken',
        qty: 10, receivedQty: 10, unit: 'kg', unitRatePaisa: 78000,
        status: 'RECEIVED_GRN', grnNumber: 'GRN-111', grnWarehouseId: 'wh-main',
        receivedAt: '2026-12-17T09:00:00.000Z', receivedBy: 'Storekeeper',
      },
      {
        poNumber: 'PO-2', supplierName: 'Mandi Supplier', ingredientName: 'Oil',
        qty: 5, unit: 'ltr', unitRatePaisa: 45000, status: 'SENT_WA',
      },
    ],
    rtvNotes: [
      {
        id: 'rtv-1', rtvNumber: 'RTV-1001', supplierName: 'Mandi Supplier',
        warehouseId: 'wh-main', ingredientId: 'ing-1', ingredientName: 'Chicken',
        qty: 1, unit: 'kg', unitRatePaisa: 78000, totalPaisa: 78000,
        reason: 'Spoiled', authorizedBy: 'Manager', createdAt: '2026-12-17T12:00:00.000Z',
      },
    ],
  });

  const byId = new Map(movements.map((m) => [m.id, m]));
  assert.equal(byId.get('trf-1-requested')?.direction, 'OUT');
  assert.equal(byId.get('trf-1-approved')?.status, 'APPROVED');
  assert.equal(byId.get('trf-1-dispatched')?.direction, 'OUT');
  assert.equal(byId.get('trf-1-dispatched')?.journalId, 'jrn-1');
  assert.equal(byId.get('trf-1-received')?.direction, 'IN');
  assert.equal(byId.get('trf-1-received')?.fromLabel, 'Main Warehouse (WH-MAIN)');
  assert.equal(byId.get('trf-1-received')?.toLabel, 'Barbecue Warehouse (WH-BARBECUE)');
  assert.equal(byId.get('trf-1-received')?.issuedBy, 'Storekeeper');
  assert.equal(byId.get('trf-1-received')?.receivedBy, 'Barbecue Chef');
  assert.equal(byId.get('trf-2-dispatched')?.direction, 'RETURN');
  assert.equal(byId.get('trf-2-dispatched')?.movementType, 'STOCK_RETURN');
  assert.equal(byId.get('grn-GRN-111')?.direction, 'IN');
  assert.equal(byId.get('grn-GRN-111')?.fromLabel, 'Mandi Supplier');
  assert.equal(byId.get('rtv-1')?.direction, 'RETURN');
  assert.ok(!movements.some((m) => m.reference === 'PO-2'), 'unreceived PO is not a movement');
  // Newest first.
  assert.equal(movements[0].reference, 'RTV-1001');
  // Empty tenant: honest empty history, no invented rows.
  assert.deepEqual(buildStockMovements({ transfers: [], warehouses }), []);
  assert.equal(stockTransferDirection(ret), 'RETURN');
  assert.equal(stockTransferDirection(issue), 'IN');
});

test('movement receipt thermal + A4 carry direction, from/to, qty/unit, people, status, date/time, reference', () => {
  const warehouses = buildDefaultWarehouses();
  const [movement] = buildStockMovements({
    transfers: [
      makeTransfer({
        status: 'ISSUED_IN_TRANSIT',
        issuedBy: 'Storekeeper',
        issuedAt: '2026-12-17T10:10:00.000Z',
        lines: [
          { ingredientId: 'ing-1', ingredientName: 'Chicken', unit: 'kg', requestedQty: 4, issuedQty: 4, receivedQty: 0, unitCostPaisa: 78000 },
        ],
      }),
    ],
    warehouses,
  }).filter((m) => m.status === 'DISPATCHED');

  const params = buildStockMovementReceiptParams(movement, 'Main Branch');
  const { bytes, textPreview } = buildEscPosStockTransferChallan(params, '80mm', { businessName: 'Zill Bill' });
  assert.equal(bytes[0], 0x1b);
  for (const fragment of [
    'STOCK MOVEMENT RECEIPT', 'STOCK OUT (Issued)', 'SIN-3001', 'Dispatched (In Transit)',
    'From: Main Warehouse (WH-MAIN)', 'To:   Barbecue Warehouse (WH-BARBECUE)',
    '4 kg x Chicken', 'Issued By', 'Storekeeper', 'Requested By',
  ]) {
    assert.ok(textPreview.includes(fragment), `receipt missing "${fragment}"`);
  }
  const narrow = buildEscPosStockTransferChallan(params, '58mm', { businessName: 'Zill Bill' });
  for (const line of narrow.textPreview.split('\n')) {
    assert.ok(line.length <= 32, `58mm line too wide: "${line}"`);
  }

  const doc = buildStockMovementA4Document(movement, 'Main Branch');
  assert.equal(doc.title, 'Stock Movement Receipt');
  assert.ok(doc.meta?.some(([k, v]) => k === 'Direction' && v.includes('STOCK OUT')));
  assert.ok(doc.meta?.some(([k, v]) => k === 'From' && v === 'Main Warehouse (WH-MAIN)'));
  assert.ok(doc.meta?.some(([k, v]) => k === 'To' && v === 'Barbecue Warehouse (WH-BARBECUE)'));
  assert.ok(doc.meta?.some(([k]) => k === 'Date / Time'));
  assert.equal(doc.rows[0][1], 'Chicken');

  const issueDoc = buildStockTransferA4Document(makeTransfer(), warehouses, 'Main Branch');
  assert.equal(issueDoc.title, 'Stock Issue Note');
});

test('recipe card thermal + A4: dish, per-portion qty/unit/cost, method only when saved', () => {
  const ingredients: Ingredient[] = [
    {
      id: 'ing-1', name: 'Chicken', unit: 'kg', stockQty: 20, reorderLevel: 2,
      avgCostPaisa: 78000, previousAvgCostPaisa: 78000, spotRatePaisa: 78000,
    } as Ingredient,
    {
      id: 'ing-2', name: 'Tomato', unit: 'kg', stockQty: 20, reorderLevel: 2,
      avgCostPaisa: 14000, previousAvgCostPaisa: 14000, spotRatePaisa: 14000,
    } as Ingredient,
  ];
  const item = {
    id: 'dish-1',
    name: 'Chicken Karahi',
    category: 'Karahi',
    pricePaisa: 145000,
    prepMinutes: 20,
    station: 'Karahi',
    barcode: '',
    soldOut86: false,
    modifierGroups: [],
    recipe: [
      { ingredientId: 'ing-1', qtyPerUnit: 1.4, prepNote: 'Cut into 12 pieces' },
      { ingredientId: 'ing-2', qtyPerUnit: 0.6 },
    ],
    recipeYieldQty: 4,
    recipeYieldUnit: 'portions',
    portionSpec: 'Half karahi, serves 2',
    prepSopSteps: ['Heat oil and fry chicken.', 'Add tomato and cook on high flame.'],
  } as unknown as MenuItem;

  const breakdown = computeRecipeCosting(item, [item], ingredients);
  const params = buildRecipeCardParams(item, breakdown, 'Main Branch');
  assert.equal(params.lines[0].qtyPerPortion, 0.35);
  assert.equal(params.lines[0].unit, 'kg');
  assert.ok((params.costPerPortionPaisa || 0) > 0);

  const { bytes, textPreview } = buildEscPosRecipeCard(params, '80mm', { businessName: 'Zill Bill' });
  assert.equal(bytes[0], 0x1b);
  assert.deepEqual(Array.from(bytes.slice(-4)), [0x1d, 0x56, 0x42, 0x00]);
  for (const fragment of [
    'RECIPE CARD', 'CHICKEN KARAHI', 'INGREDIENTS (PER PORTION)',
    '0.35 kg x Chicken', 'Cut into 12 pieces', 'RECIPE COST / PORTION',
    'METHOD', 'Heat oil and fry chicken.',
  ]) {
    assert.ok(textPreview.includes(fragment), `recipe card missing "${fragment}"`);
  }
  const narrow = buildEscPosRecipeCard(params, '58mm', { businessName: 'Zill Bill' });
  for (const line of narrow.textPreview.split('\n')) {
    assert.ok(line.length <= 32, `58mm line too wide: "${line}"`);
  }

  const doc = buildRecipeCardA4Document(item, breakdown, 'Main Branch');
  assert.equal(doc.title, 'Recipe Card');
  assert.equal(doc.rows[0][2], '0.35');
  assert.ok(doc.notes?.includes('Method:'));

  // No saved method: nothing invented.
  const plain = { ...item, prepSopSteps: undefined, portionSpec: undefined } as MenuItem;
  const plainParams = buildRecipeCardParams(plain, computeRecipeCosting(plain, [plain], ingredients));
  assert.deepEqual(plainParams.methodSteps, []);
  assert.ok(!buildEscPosRecipeCard(plainParams, '80mm', {}).textPreview.includes('METHOD'));

  const previews = buildPrintTemplatePreviews({ businessName: 'Zill Bill' }, 'Main Branch', '80mm');
  assert.ok(previews.some((p) => p.id === 'RECIPE_CARD' && p.textPreview.includes('RECIPE CARD')));
});

test('POS receipt printer routing dropdown resolves the selected printer', () => {
  const printers = [
    { id: 'p-os', name: 'Counter OS Printer', kind: 'RECEIPT' as const, transport: 'OS_PRINT' as const, enabled: true },
    { id: 'p-lan', name: 'POS LAN Printer', kind: 'RECEIPT' as const, transport: 'LAN' as const, ip: '192.168.1.60', port: 9100, paperWidth: '80mm' as const, enabled: true },
    { id: 'p-kot', name: 'Kitchen Printer', kind: 'KOT' as const, transport: 'BLUETOOTH' as const, enabled: true },
  ];
  const selected = resolveReceiptPrinter(printers, { receiptPrinterId: 'p-lan' });
  assert.equal(selected?.id, 'p-lan');
  assert.equal(selected?.ip, '192.168.1.60');
});

test('UI wiring: print receipt per movement, print recipe per recipe, no dialog in thermal paths', () => {
  const console_ = read('src/components/WarehouseErpConsole.tsx');
  for (const fragment of [
    'Stock Movement History', 'Print Receipt', 'handlePrintMovementReceipt',
    'Stock Return (wapas)', 'From Warehouse', 'To Warehouse', 'Approve', 'Dispatch Stock',
    'receiptPrinterFor(ctx)',
  ]) {
    assert.ok(console_.includes(fragment), `console missing "${fragment}"`);
  }
  const recipe = read('src/components/RecipeCostingCalculator.tsx');
  assert.ok(recipe.includes('Print Recipe'));
  assert.ok(recipe.includes('handlePrintRecipeThermal(item, breakdown)'), 'per-recipe row button');
  assert.ok(recipe.includes('handlePrintRecipeA4(selectedItem, workbenchBreakdown)'));
  const hardware = read('src/lib/hardware-hub.ts');
  const recipeMethod = hardware.slice(hardware.indexOf('public async printRecipeCard'));
  assert.ok(recipeMethod.includes('transmitRawEscPos'));
  assert.ok(recipeMethod.includes('QUEUED_RETRY'));
  assert.ok(!recipeMethod.slice(0, 2000).includes('printHtmlViaIframe'));
  assert.ok(hardware.includes('job queued for retry'), 'honest queue when no direct printer');
  const server = read('server.ts');
  assert.ok(server.includes("'/api/v1/warehouses/transfers/:id/approve'"));
  assert.ok(server.includes('buildStockMovements'));
});
