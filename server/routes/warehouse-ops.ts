import express, { type Request, type Response } from 'express';
import type { RektrsDatabase } from '../seed.ts';
import type {
  InventoryBatch,
  JournalEntry,
  WarehouseLocation,
  WarehouseStockBalance,
  WarehouseTransferOrder,
} from '../../src/types/rektrs.ts';
import { buildDefaultWarehouses, buildStockMovements } from '../services/warehouse-erp.ts';
import { computeWeightedAvgCostPaisa } from '../services/inventory-hardware-ops.ts';

export interface WarehouseOpsRouterDeps {
  getDb: () => RektrsDatabase;
  getCurrentUser: () => { name: string; role: string } | null | undefined;
  saveDb: () => void;
  getPublicContext: () => unknown;
  addAudit: (actor: string, role: string, action: string, details: string) => void;
  addBalancedJournal: (
    refNo: string,
    sourceModule: string,
    narration: string,
    lines: JournalEntry['lines']
  ) => JournalEntry;
  queueSendqon: (payload: {
    recipientPhone: string;
    recipientName: string;
    eventType: string;
    messageBody: string;
  }) => void;
}

function ensureWarehouseStructures(db: RektrsDatabase): {
  warehouses: WarehouseLocation[];
  balances: WarehouseStockBalance[];
  transfers: WarehouseTransferOrder[];
  batches: InventoryBatch[];
} {
  if (!Array.isArray(db.warehouses) || db.warehouses.length === 0) {
    db.warehouses = buildDefaultWarehouses();
  }
  if (!Array.isArray(db.warehouseBalances) || db.warehouseBalances.length === 0) {
    const nowIso = new Date().toISOString();
    db.warehouseBalances = db.ingredients.map((ing) => ({
      warehouseId: 'wh-main',
      ingredientId: ing.id,
      qtyOnHand: ing.stockQty,
      parLevel: Math.max(5, ing.reorderLevel * 2),
      reorderPoint: ing.reorderLevel,
      avgCostPaisa: ing.avgCostPaisa,
      updatedAt: nowIso,
    }));
  }
  // Import-mapping self-heal: vendor-bill imports may land balances as
  // { qty } without qtyOnHand/avgCostPaisa, which made stock invisible and
  // valuation zero. Normalise from the ingredient master, never invent qty.
  const ingById = new Map(db.ingredients.map((i) => [i.id, i]));
  for (const b of db.warehouseBalances as unknown as Array<Record<string, unknown>>) {
    const ing = ingById.get(String(b.ingredientId));
    if (typeof b.qtyOnHand !== 'number' || !Number.isFinite(b.qtyOnHand)) {
      b.qtyOnHand = typeof b.qty === 'number' && Number.isFinite(b.qty) ? b.qty : 0;
    }
    if (typeof b.avgCostPaisa !== 'number' || !(b.avgCostPaisa > 0)) {
      b.avgCostPaisa = ing?.avgCostPaisa ?? 0;
    }
    if (typeof b.parLevel !== 'number') b.parLevel = Math.max(5, (ing?.reorderLevel ?? 0) * 2);
    if (typeof b.reorderPoint !== 'number') b.reorderPoint = ing?.reorderLevel ?? 0;
    if (typeof b.updatedAt !== 'string') b.updatedAt = new Date().toISOString();
  }
  if (!Array.isArray(db.warehouseTransfers)) db.warehouseTransfers = [];
  if (!Array.isArray(db.inventoryBatches)) db.inventoryBatches = [];
  return {
    warehouses: db.warehouses,
    balances: db.warehouseBalances,
    transfers: db.warehouseTransfers,
    batches: db.inventoryBatches,
  };
}

export function createWarehouseOpsRouter(deps: WarehouseOpsRouterDeps) {
  const router = express.Router();

  // Complete Warehouse ERP Overview (valuations, low-stock, kitchen par alerts, POs, transfers)
  router.get('/overview', (_req: Request, res: Response) => {
    const db = deps.getDb();
    const { warehouses, balances, transfers, batches } = ensureWarehouseStructures(db);

    const warehouseSummaries = warehouses.map((wh) => {
      const whBalances = balances.filter((b) => b.warehouseId === wh.id);
      const totalValuationPaisa = whBalances.reduce(
        (sum, b) => sum + Math.round(b.qtyOnHand * b.avgCostPaisa),
        0
      );
      const lowStockCount = whBalances.filter(
        (b) => b.reorderPoint > 0 && b.qtyOnHand <= b.reorderPoint
      ).length;
      return {
        ...wh,
        skuCount: whBalances.filter((b) => b.qtyOnHand > 0).length,
        balanceCount: whBalances.length,
        totalIngredientCount: db.ingredients.length,
        totalValuationPaisa,
        lowStockCount,
      };
    });

    // Low-stock ingredients needing Supplier Auto-PO
    const lowStockForPo = db.ingredients
      .filter((ing) => ing.stockQty <= ing.reorderLevel)
      .map((ing) => {
        const suggestedOrderQty = Number(Math.max(10, ing.reorderLevel * 2 - ing.stockQty).toFixed(2));
        return {
          ingredientId: ing.id,
          ingredientName: ing.name,
          unit: ing.unit,
          currentStockQty: ing.stockQty,
          reorderLevel: ing.reorderLevel,
          suggestedOrderQty,
          estimatedCostPaisa: Math.round(suggestedOrderQty * ing.avgCostPaisa),
        };
      });

    // Kitchen Par-Level replenishment suggestions (Main/Cold -> Kitchen)
    const kitchenWh = warehouses.find((w) => w.isDefaultKitchen || w.type === 'KITCHEN_STORE');
    const mainWh = warehouses.find((w) => w.isDefaultMain || w.type === 'MAIN_WAREHOUSE');
    const kitchenReplenishmentSuggestions: Array<{
      ingredientId: string;
      ingredientName: string;
      unit: string;
      kitchenQty: number;
      kitchenParLevel: number;
      mainAvailableQty: number;
      suggestedTransferQty: number;
    }> = [];

    if (kitchenWh && mainWh) {
      for (const ing of db.ingredients) {
        const kBal = balances.find((b) => b.warehouseId === kitchenWh.id && b.ingredientId === ing.id);
        const mBal = balances.find((b) => b.warehouseId === mainWh.id && b.ingredientId === ing.id);
        const kitchenQty = kBal?.qtyOnHand ?? 0;
        const kitchenPar = kBal?.parLevel || Math.max(5, Math.round(ing.reorderLevel));
        const mainAvail = mBal?.qtyOnHand ?? 0;
        if (kitchenQty < kitchenPar * 0.6 && mainAvail > 0) {
          const needed = Number(Math.min(mainAvail, Math.max(1, kitchenPar - kitchenQty)).toFixed(2));
          if (needed > 0) {
            kitchenReplenishmentSuggestions.push({
              ingredientId: ing.id,
              ingredientName: ing.name,
              unit: ing.unit,
              kitchenQty,
              kitchenParLevel: kitchenPar,
              mainAvailableQty: mainAvail,
              suggestedTransferQty: needed,
            });
          }
        }
      }
    }

    const totalStockValuationPaisa = warehouseSummaries.reduce((s, w) => s + w.totalValuationPaisa, 0);
    const pendingPos = (db.enterprise?.supplierPOs || []).filter(
      (p) => p.status !== 'RECEIVED_GRN' && p.status !== 'GRN_HOLD'
    );

    // Proper channel workflow: Vendor Bill / PO -> GRN -> Warehouse stock -> Ledger.
    // Lines sharing a grnNumber form one GRN receipt record per vendor bill.
    const grnMap = new Map<string, {
      grnNumber: string; supplierName: string; vendorInvoiceNumber: string;
      warehouseId: string; warehouseName: string; status: string;
      lineCount: number; receivedLineCount: number; holdLineCount: number;
      totalPaisa: number; receivedValuePaisa: number; journalRef: string;
      receivedAt: string; receivedBy: string;
    }>();
    for (const po of db.enterprise?.supplierPOs || []) {
      if (!po.grnNumber) continue;
      const wh = warehouses.find((w) => w.id === po.grnWarehouseId);
      const g = grnMap.get(po.grnNumber) || {
        grnNumber: po.grnNumber,
        supplierName: po.supplierName,
        vendorInvoiceNumber: po.vendorInvoiceNumber || po.poNumber,
        warehouseId: po.grnWarehouseId || 'wh-main',
        warehouseName: wh?.name || 'Main Warehouse',
        status: 'RECEIVED',
        lineCount: 0, receivedLineCount: 0, holdLineCount: 0,
        totalPaisa: 0, receivedValuePaisa: 0,
        journalRef: po.journalRef || '',
        receivedAt: po.receivedAt || '',
        receivedBy: po.receivedBy || '',
      };
      g.lineCount += 1;
      g.totalPaisa += po.totalPaisa || 0;
      if (po.status === 'RECEIVED_GRN') {
        g.receivedLineCount += 1;
        g.receivedValuePaisa += po.totalPaisa || 0;
      }
      if (po.status === 'GRN_HOLD') g.holdLineCount += 1;
      if (!g.journalRef && po.journalRef) g.journalRef = po.journalRef;
      grnMap.set(po.grnNumber, g);
    }
    const grns = [...grnMap.values()].map((g) => ({
      ...g,
      status: g.holdLineCount > 0 && g.receivedLineCount > 0
        ? 'RECEIVED_WITH_HOLD'
        : g.holdLineCount > 0
          ? 'HOLD'
          : 'RECEIVED',
    })).sort((a, b) => a.grnNumber.localeCompare(b.grnNumber));

    // Per-item stock + valuation + original pricing quantity (source file).
    const latestPricing = new Map<string, (typeof db.enterprise.supplierPOs)[number]>();
    for (const po of db.enterprise?.supplierPOs || []) {
      if (po.purchaseQty !== undefined) latestPricing.set(po.ingredientId, po);
    }
    const inventoryItems = db.ingredients.map((ing) => {
      const mainBal = balances.find((b) => b.warehouseId === (mainWh?.id || 'wh-main') && b.ingredientId === ing.id);
      const pricing = latestPricing.get(ing.id);
      const qtyOnHand = mainBal?.qtyOnHand ?? ing.stockQty;
      const avgCostPaisa = mainBal?.avgCostPaisa || ing.avgCostPaisa;
      return {
        ingredientId: ing.id,
        name: ing.name,
        unit: ing.unit,
        stockQty: ing.stockQty,
        mainWarehouseQty: qtyOnHand,
        avgCostPaisa,
        valuePaisa: Math.round(qtyOnHand * avgCostPaisa),
        purchaseQty: pricing?.purchaseQty ?? null,
        purchaseUnit: pricing?.purchaseUnit ?? null,
        purchaseRatePaisa: pricing && pricing.purchaseQty
          ? Math.round(pricing.totalPaisa / pricing.purchaseQty)
          : null,
        vendorInvoiceNumber: pricing?.vendorInvoiceNumber ?? null,
        grnNumber: pricing?.grnNumber ?? null,
        grnStatus: pricing?.status ?? null,
      };
    });
    const inTransitTransfers = transfers.filter((t) => t.status === 'ISSUED_IN_TRANSIT');

    res.json({
      totalStockValuationPaisa,
      warehouseCount: warehouses.length,
      totalIngredientCount: db.ingredients.length,
      stockedIngredientCount: db.ingredients.filter((i) => i.stockQty > 0).length,
      zeroStockIngredientCount: db.ingredients.filter((i) => !(i.stockQty > 0)).length,
      pendingPoCount: pendingPos.length,
      inTransitTransferCount: inTransitTransfers.length,
      lowStockForPoCount: lowStockForPo.length,
      kitchenReplenishmentCount: kitchenReplenishmentSuggestions.length,
      warehouses: warehouseSummaries,
      balances,
      lowStockForPo,
      kitchenReplenishmentSuggestions,
      supplierPOs: db.enterprise?.supplierPOs || [],
      grns,
      receivedGrnCount: grns.filter((g) => g.receivedLineCount > 0).length,
      grnHoldLineCount: grns.reduce((sum, g) => sum + g.holdLineCount, 0),
      inventoryItems,
      transfers,
      movements: buildStockMovements({
        transfers,
        warehouses,
        rtvNotes: db.rtvNotes || [],
        productionBatches: db.productionBatches || [],
        supplierPOs: db.enterprise?.supplierPOs || [],
      }).slice(0, 200),
      batches: batches.slice(0, 50),
    });
  });

  // 1-Click Kitchen Par-Level Auto-Replenishment (creates SIN Transfer from Main -> Kitchen)
  router.post('/auto-replenish-kitchen', (req: Request, res: Response) => {
    const db = deps.getDb();
    const { warehouses, balances, transfers } = ensureWarehouseStructures(db);

    const kitchenWh = warehouses.find((w) => w.isDefaultKitchen || w.type === 'KITCHEN_STORE');
    const mainWh = warehouses.find((w) => w.isDefaultMain || w.type === 'MAIN_WAREHOUSE');
    if (!kitchenWh || !mainWh) {
      res.status(409).json({
        error: 'WAREHOUSES_MISSING',
        message: 'Both Main Warehouse and Kitchen Warehouse must exist for auto-replenishment.',
      });
      return;
    }

    const lines: WarehouseTransferOrder['lines'] = [];
    for (const ing of db.ingredients) {
      const kBal = balances.find((b) => b.warehouseId === kitchenWh.id && b.ingredientId === ing.id);
      const mBal = balances.find((b) => b.warehouseId === mainWh.id && b.ingredientId === ing.id);
      const kitchenQty = kBal?.qtyOnHand ?? 0;
      const kitchenPar = kBal?.parLevel || Math.max(5, Math.round(ing.reorderLevel));
      const mainAvail = mBal?.qtyOnHand ?? 0;
      if (kitchenQty < kitchenPar * 0.6 && mainAvail > 0) {
        const needed = Number(Math.min(mainAvail, Math.max(1, kitchenPar - kitchenQty)).toFixed(2));
        if (needed > 0) {
          lines.push({
            ingredientId: ing.id,
            ingredientName: ing.name,
            unit: ing.unit,
            requestedQty: needed,
            issuedQty: 0,
            receivedQty: 0,
            unitCostPaisa: mBal?.avgCostPaisa || ing.avgCostPaisa,
          });
        }
      }
    }

    if (lines.length === 0) {
      res.status(409).json({
        error: 'NO_REPLENISHMENT_NEEDED',
        message: 'Kitchen warehouse is already stocked above par threshold (or Main Warehouse has no spare stock).',
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const actor = deps.getCurrentUser();
    const transfer: WarehouseTransferOrder = {
      id: `trf-${Date.now().toString(36)}`,
      transferNo: `SIN-AUTO-${(transfers.length + 101).toString()}`,
      fromWarehouseId: mainWh.id,
      toWarehouseId: kitchenWh.id,
      kind: 'KITCHEN_REQUISITION',
      status: 'REQUESTED',
      lines,
      totalValuePaisa: lines.reduce((s, l) => s + Math.round(l.requestedQty * l.unitCostPaisa), 0),
      transitVariancePaisa: 0,
      requestedBy: actor?.name ?? 'System',
      createdAt: nowIso,
    };

    transfers.unshift(transfer);
    deps.addAudit(
      actor?.name ?? 'System',
      actor?.role ?? 'SYSTEM',
      'KITCHEN_AUTO_REPLENISH_CREATED',
      `Created ${transfer.transferNo} (${mainWh.code} -> ${kitchenWh.code}) for ${lines.length} low kitchen items.`
    );
    deps.saveDb();
    res.status(201).json({ transfer, context: deps.getPublicContext() });
  });

  // Batch Auto-Reorder PO Generator + Optional WhatsApp PO Dispatch via Sendqon
  router.post('/po/generate-auto', (req: Request, res: Response) => {
    const db = deps.getDb();
    const {
      supplierName,
      supplierPhone,
      sendWhatsApp = false,
      ingredientIds,
    } = (req.body || {}) as {
      supplierName?: string;
      supplierPhone?: string;
      sendWhatsApp?: boolean;
      ingredientIds?: string[];
    };

    // No default supplier or phone: an auto-PO is only created for a real,
    // explicitly named supplier the restaurant actually buys from.
    if (!supplierName?.trim() || !supplierPhone?.trim()) {
      res.status(400).json({
        error: 'SUPPLIER_REQUIRED',
        message: 'Supplier name and supplier phone are required to generate a purchase order.',
      });
      return;
    }
    const cleanSupplierName = supplierName.trim();
    const cleanSupplierPhone = supplierPhone.trim();

    const targets = Array.isArray(ingredientIds) && ingredientIds.length > 0
      ? db.ingredients.filter((i) => ingredientIds.includes(i.id))
      : db.ingredients.filter((i) => i.stockQty <= i.reorderLevel);

    if (targets.length === 0) {
      res.status(409).json({
        error: 'NO_LOW_STOCK_ITEMS',
        message: 'All ingredients are currently above their reorder levels.',
      });
      return;
    }

    const createdPOs = [];
    const nowIso = new Date().toISOString();
    const actor = deps.getCurrentUser();

    for (const ing of targets) {
      const poQty = Number(Math.max(10, ing.reorderLevel * 2 - ing.stockQty).toFixed(2));
      const totalPaisa = Math.round(poQty * ing.avgCostPaisa);
      const poNumber = `PO-ERP-${104 + db.enterprise.supplierPOs.length}`;
      const po = {
        id: `po-${Date.now().toString(36)}-${Math.floor(Math.random() * 900 + 100)}`,
        poNumber,
        supplierName: cleanSupplierName,
        supplierPhone: cleanSupplierPhone,
        ingredientId: ing.id,
        ingredientName: ing.name,
        qty: poQty,
        unit: ing.unit,
        unitRatePaisa: ing.avgCostPaisa,
        totalPaisa,
        channel: 'WHATSAPP' as const,
        status: 'QUEUED' as unknown as 'SENT_WA',
        createdAt: nowIso,
      };
      db.enterprise.supplierPOs.unshift(po);
      createdPOs.push(po);
    }

    if (sendWhatsApp) {
      const summaryLines = createdPOs
        .map((p) => `• ${p.poNumber}: ${p.ingredientName} — ${p.qty} ${p.unit} @ Rs ${Math.round(p.unitRatePaisa / 100)}`)
        .join('\n');
      deps.queueSendqon({
        recipientPhone: cleanSupplierPhone,
        recipientName: cleanSupplierName,
        eventType: 'WAREHOUSE_AUTO_PO',
        messageBody: `📦 Auto-Reorder Purchase Orders (${createdPOs.length} items):\n${summaryLines}\nPlease confirm delivery & rate.`,
      });
    }

    deps.addAudit(
      actor?.name ?? 'System',
      actor?.role ?? 'SYSTEM',
      'AUTO_PO_BATCH_GENERATED',
      `Generated ${createdPOs.length} Auto-Reorder POs for ${cleanSupplierName}${sendWhatsApp ? ' (WhatsApp PO queued)' : ''}.`
    );
    deps.saveDb();
    res.status(201).json({
      createdCount: createdPOs.length,
      purchaseOrders: createdPOs,
      whatsAppQueued: Boolean(sendWhatsApp),
      context: deps.getPublicContext(),
    });
  });

  // Enhanced PO -> GRN Receiving with Target Warehouse, Batch/Expiry & Odoo Purchase Input Tax GL (1150)
  router.post('/po/:id/receive-grn', (req: Request, res: Response) => {
    const db = deps.getDb();
    const po = db.enterprise.supplierPOs.find((x) => x.id === req.params.id);
    if (!po) {
      res.status(404).json({ error: 'PO_NOT_FOUND', message: 'Purchase order not found.' });
      return;
    }
    if (po.status === 'RECEIVED_GRN') {
      res.status(409).json({
        error: 'PO_ALREADY_RECEIVED',
        message: `${po.poNumber} has already been received via ${po.grnNumber || 'GRN'}.`,
      });
      return;
    }

    const ing = db.ingredients.find((i) => i.id === po.ingredientId);
    if (!ing) {
      res.status(404).json({ error: 'INGREDIENT_NOT_FOUND', message: 'Linked ingredient not found.' });
      return;
    }

    const {
      warehouseId = 'wh-main',
      receivedQty,
      unitRatePkr,
      purchaseTaxRatePct = 0,
      paymentMode = 'CREDIT_AP',
      lotNumber,
      expiryDate,
    } = (req.body || {}) as {
      warehouseId?: string;
      receivedQty?: number;
      unitRatePkr?: number;
      purchaseTaxRatePct?: number;
      paymentMode?: 'CREDIT_AP' | 'CASH_TILL';
      lotNumber?: string;
      expiryDate?: string;
    };

    const { warehouses, balances, batches } = ensureWarehouseStructures(db);
    const targetWh = warehouses.find((w) => w.id === warehouseId) || warehouses[0];

    const finalQty = Number(receivedQty && receivedQty > 0 ? receivedQty : po.qty);
    const finalRatePaisa =
      typeof unitRatePkr === 'number' && unitRatePkr > 0
        ? Math.round(unitRatePkr * 100)
        : po.unitRatePaisa;

    const costCalc = computeWeightedAvgCostPaisa({
      currentQty: ing.stockQty,
      currentAvgCostPaisa: ing.avgCostPaisa,
      receivedQty: finalQty,
      unitRatePaisa: finalRatePaisa,
    });

    // Update global ingredient stock & weighted average cost
    ing.stockQty = costCalc.nextStockQty;
    ing.avgCostPaisa = costCalc.nextAvgCostPaisa;

    // Update target warehouse balance
    const nowIso = new Date().toISOString();
    let whBal = balances.find((b) => b.warehouseId === targetWh.id && b.ingredientId === ing.id);
    if (!whBal) {
      whBal = {
        warehouseId: targetWh.id,
        ingredientId: ing.id,
        qtyOnHand: 0,
        parLevel: Math.max(5, ing.reorderLevel * 2),
        reorderPoint: ing.reorderLevel,
        avgCostPaisa: finalRatePaisa,
        updatedAt: nowIso,
      };
      balances.push(whBal);
    }
    const whCost = computeWeightedAvgCostPaisa({
      currentQty: whBal.qtyOnHand,
      currentAvgCostPaisa: whBal.avgCostPaisa,
      receivedQty: finalQty,
      unitRatePaisa: finalRatePaisa,
    });
    whBal.qtyOnHand = whCost.nextStockQty;
    whBal.avgCostPaisa = whCost.nextAvgCostPaisa;
    whBal.updatedAt = nowIso;

    // Compute Purchase Input Tax (Odoo GL 1150) in exact integer paisa
    const cleanTaxPct = Math.max(0, Math.min(35, Number(purchaseTaxRatePct) || 0));
    const goodsSubtotalPaisa = costCalc.receivedValuePaisa;
    const inputTaxPaisa = Math.round((goodsSubtotalPaisa * cleanTaxPct) / 100);
    const totalPayablePaisa = goodsSubtotalPaisa + inputTaxPaisa;

    const grnNumber = `GRN-${Date.now().toString().slice(-6)}`;
    const journalLines: JournalEntry['lines'] = [
      {
        accountCode: '1301',
        accountName: `${targetWh.name} Inventory`,
        debitPaisa: goodsSubtotalPaisa,
        creditPaisa: 0,
      },
    ];
    if (inputTaxPaisa > 0) {
      journalLines.push({
        accountCode: '1150',
        accountName: `Purchase Sales Tax Input (${cleanTaxPct}%)`,
        debitPaisa: inputTaxPaisa,
        creditPaisa: 0,
      });
    }
    journalLines.push({
      accountCode: paymentMode === 'CASH_TILL' ? '1001' : '2000',
      accountName: paymentMode === 'CASH_TILL' ? 'Cash on Hand — Till' : 'Accounts Payable — Suppliers',
      debitPaisa: 0,
      creditPaisa: totalPayablePaisa,
    });

    const journal = deps.addBalancedJournal(
      grnNumber,
      'M-04 Warehouse GRN',
      `GRN ${grnNumber} (${po.poNumber}) into ${targetWh.code}: +${finalQty}${ing.unit} ${ing.name} (Input Tax ${cleanTaxPct}%)`,
      journalLines
    );

    // Optional FEFO Batch/Expiry registration
    let createdBatch: InventoryBatch | null = null;
    if (lotNumber?.trim() || expiryDate?.trim()) {
      const safeExpiry = /^\d{4}-\d{2}-\d{2}$/.test(expiryDate || '')
        ? expiryDate!
        : new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10);
      createdBatch = {
        id: `lot-${Date.now().toString(36)}`,
        ingredientId: ing.id,
        lotNumber: (lotNumber?.trim() || `LOT-${grnNumber}`).toUpperCase(),
        qtyRemaining: Number(finalQty.toFixed(3)),
        unit: ing.unit,
        expiryDate: safeExpiry,
        receivedAt: nowIso,
        unitCostPaisa: finalRatePaisa,
        grnNumber,
      };
      batches.unshift(createdBatch);
    }

    const actor = deps.getCurrentUser();
    if (!Array.isArray(db.stockLogs)) db.stockLogs = [];
    db.stockLogs.unshift({
      id: `stk-grn-${Date.now().toString(36)}`,
      type: 'GRN_RECEIPT',
      ingredientId: ing.id,
      ingredientName: ing.name,
      qtyDelta: finalQty,
      unit: ing.unit,
      costPaisa: goodsSubtotalPaisa,
      reason: `GRN ${grnNumber} received into ${targetWh.name} (${po.poNumber})`,
      authorizedBy: actor?.name ?? '',
      warehouseId: targetWh.id,
      grnNumber,
      createdAt: nowIso,
    } as (typeof db.stockLogs)[number]);
    po.status = 'RECEIVED_GRN';
    po.receivedQty = finalQty;
    po.unitRatePaisa = finalRatePaisa;
    po.totalPaisa = totalPayablePaisa;
    po.receivedAt = nowIso;
    po.grnNumber = grnNumber;
    po.grnWarehouseId = targetWh.id;
    po.receivedBy = actor?.name ?? 'System';

    deps.addAudit(
      actor?.name ?? 'System',
      actor?.role ?? 'SYSTEM',
      'WAREHOUSE_GRN_POSTED',
      `Received ${grnNumber} into ${targetWh.code}: +${finalQty}${ing.unit} ${ing.name}, Subtotal Rs ${(goodsSubtotalPaisa / 100).toFixed(2)}, Input Tax Rs ${(inputTaxPaisa / 100).toFixed(2)}.`
    );
    deps.saveDb();

    res.json({
      grnNumber,
      warehouseCode: targetWh.code,
      goodsSubtotalPaisa,
      inputTaxPaisa,
      totalPayablePaisa,
      batch: createdBatch,
      journal,
      context: deps.getPublicContext(),
    });
  });

  // Blind Physical Stock Count per Warehouse + Balanced Variance GL (5101 Shrinkage / 4902 Audit Gain)
  router.post('/stock-count', (req: Request, res: Response) => {
    const db = deps.getDb();
    const { warehouseId, counts, notes } = req.body as {
      warehouseId?: string;
      counts?: Array<{ ingredientId: string; physicalQty: number }>;
      notes?: string;
    };

    const { warehouses, balances } = ensureWarehouseStructures(db);
    const wh = warehouses.find((w) => w.id === warehouseId);
    if (!wh) {
      res.status(404).json({ error: 'WAREHOUSE_NOT_FOUND', message: 'Selected warehouse not found.' });
      return;
    }
    if (!Array.isArray(counts) || counts.length === 0) {
      res.status(400).json({ error: 'EMPTY_COUNTS', message: 'Provide at least one physical stock count line.' });
      return;
    }

    const nowIso = new Date().toISOString();
    let totalShortagePaisa = 0;
    let totalSurplusPaisa = 0;
    const varianceLines: Array<{
      ingredientId: string;
      ingredientName: string;
      unit: string;
      systemQty: number;
      physicalQty: number;
      deltaQty: number;
      variancePaisa: number;
    }> = [];

    for (const c of counts) {
      const ing = db.ingredients.find((i) => i.id === c.ingredientId);
      if (!ing) continue;
      const physicalQty = Math.max(0, Number(Number(c.physicalQty).toFixed(3)));
      let bal = balances.find((b) => b.warehouseId === wh.id && b.ingredientId === ing.id);
      if (!bal) {
        bal = {
          warehouseId: wh.id,
          ingredientId: ing.id,
          qtyOnHand: 0,
          parLevel: Math.max(5, ing.reorderLevel * 2),
          reorderPoint: ing.reorderLevel,
          avgCostPaisa: ing.avgCostPaisa,
          updatedAt: nowIso,
        };
        balances.push(bal);
      }

      const systemQty = bal.qtyOnHand;
      const deltaQty = Number((physicalQty - systemQty).toFixed(3));
      const unitCost = bal.avgCostPaisa || ing.avgCostPaisa;
      const variancePaisa = Math.round(deltaQty * unitCost);

      bal.qtyOnHand = physicalQty;
      bal.updatedAt = nowIso;
      // Sync global ingredient stock by applying the same delta
      ing.stockQty = Math.max(0, Number((ing.stockQty + deltaQty).toFixed(3)));

      if (variancePaisa < 0) totalShortagePaisa += Math.abs(variancePaisa);
      if (variancePaisa > 0) totalSurplusPaisa += variancePaisa;

      varianceLines.push({
        ingredientId: ing.id,
        ingredientName: ing.name,
        unit: ing.unit,
        systemQty,
        physicalQty,
        deltaQty,
        variancePaisa,
      });
    }

    let journal: JournalEntry | null = null;
    const countRef = `CNT-${wh.code}-${Date.now().toString().slice(-4)}`;
    const journalLines: JournalEntry['lines'] = [];

    if (totalShortagePaisa > 0) {
      journalLines.push(
        {
          accountCode: '5101',
          accountName: 'Inventory Shrinkage & Wastage',
          debitPaisa: totalShortagePaisa,
          creditPaisa: 0,
        },
        {
          accountCode: '1301',
          accountName: `${wh.name} Inventory`,
          debitPaisa: 0,
          creditPaisa: totalShortagePaisa,
        }
      );
    }
    if (totalSurplusPaisa > 0) {
      journalLines.push(
        {
          accountCode: '1301',
          accountName: `${wh.name} Inventory`,
          debitPaisa: totalSurplusPaisa,
          creditPaisa: 0,
        },
        {
          accountCode: '4902',
          accountName: 'Inventory Audit & Count Gain',
          debitPaisa: 0,
          creditPaisa: totalSurplusPaisa,
        }
      );
    }

    if (journalLines.length > 0) {
      journal = deps.addBalancedJournal(
        countRef,
        'M-04 Blind Stock Count',
        `Blind stock count ${countRef} in ${wh.code} (${varianceLines.length} SKUs)${notes ? ` · ${notes}` : ''}`,
        journalLines
      );
    }

    const actor = deps.getCurrentUser();
    deps.addAudit(
      actor?.name ?? 'System',
      actor?.role ?? 'SYSTEM',
      'WAREHOUSE_BLIND_COUNT_POSTED',
      `Posted blind count ${countRef} in ${wh.code}: Shortage Rs ${(totalShortagePaisa / 100).toFixed(2)}, Surplus Rs ${(totalSurplusPaisa / 100).toFixed(2)}.`
    );
    deps.saveDb();

    res.json({
      countRef,
      warehouseCode: wh.code,
      totalShortagePaisa,
      totalSurplusPaisa,
      netVariancePaisa: totalSurplusPaisa - totalShortagePaisa,
      varianceLines,
      journal,
      context: deps.getPublicContext(),
    });
  });

  return router;
}
