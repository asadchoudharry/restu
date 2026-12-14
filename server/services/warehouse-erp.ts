import type {
  AuditLogEntry,
  JournalEntry,
  Order,
  ProductionBatchOrder,
  VendorRateContract,
  WarehouseLocation,
  WarehouseStockBalance,
  WarehouseTransferLine,
  WarehouseTransferOrder,
} from '../../src/types/rektrs.ts';

export function buildDefaultWarehouses(): WarehouseLocation[] {
  return [
    {
      id: 'wh-main',
      code: 'WH-MAIN',
      name: 'Main Warehouse (Dry & Bulk Store)',
      type: 'MAIN_WAREHOUSE',
      temperatureZone: 'AMBIENT',
      isDefaultMain: true,
      active: true,
    },
    {
      id: 'wh-cold',
      code: 'WH-COLD',
      name: 'Cold Storage (Chiller & Freezer)',
      type: 'COLD_STORAGE',
      temperatureZone: 'CHILLER_0_4C',
      active: true,
    },
    {
      id: 'wh-kitchen',
      code: 'WH-KITCHEN',
      name: 'Kitchen Warehouse (Line & Prep Sub-Store)',
      type: 'KITCHEN_STORE',
      temperatureZone: 'AMBIENT',
      isDefaultKitchen: true,
      active: true,
    },
  ];
}

/**
 * Validates and deducts stock from source warehouse during Store Issue Note (SIN) dispatch.
 * Prevents negative warehouse balances with 409 INSUFFICIENT_WAREHOUSE_STOCK.
 */
export function issueWarehouseTransfer(params: {
  transfer: WarehouseTransferOrder;
  balances: WarehouseStockBalance[];
  issuedLines?: { ingredientId: string; issuedQty: number; lotNumber?: string }[];
  issuedBy: string;
}):
  | { ok: true; totalIssuedValuePaisa: number }
  | { ok: false; status: number; error: string; message: string } {
  const { transfer, balances, issuedLines, issuedBy } = params;
  if (transfer.status !== 'REQUESTED') {
    return {
      ok: false,
      status: 409,
      error: 'INVALID_TRANSFER_STATE',
      message: `Transfer ${transfer.transferNo} is already ${transfer.status}.`,
    };
  }

  // Two-phase check: verify all lines have sufficient stock before mutating any balance
  const planned: { line: WarehouseTransferLine; balance: WarehouseStockBalance; qty: number; lotNumber?: string }[] = [];
  for (const line of transfer.lines) {
    const override = issuedLines?.find((x) => x.ingredientId === line.ingredientId);
    const qty = Number((override ? override.issuedQty : line.requestedQty).toFixed(3));
    if (qty <= 0) continue;

    const bal = balances.find(
      (b) => b.warehouseId === transfer.fromWarehouseId && b.ingredientId === line.ingredientId
    );
    if (!bal || bal.qtyOnHand < qty) {
      return {
        ok: false,
        status: 409,
        error: 'INSUFFICIENT_WAREHOUSE_STOCK',
        message: `Insufficient stock for ${line.ingredientName} in source warehouse (requested ${qty}${line.unit}, on hand ${bal?.qtyOnHand ?? 0}${line.unit}).`,
      };
    }
    planned.push({ line, balance: bal, qty, lotNumber: override?.lotNumber });
  }

  if (planned.length === 0) {
    return { ok: false, status: 400, error: 'EMPTY_ISSUE', message: 'No positive issue quantities provided.' };
  }

  const nowIso = new Date().toISOString();
  let totalIssuedValuePaisa = 0;
  for (const p of planned) {
    p.balance.qtyOnHand = Number((p.balance.qtyOnHand - p.qty).toFixed(3));
    p.balance.updatedAt = nowIso;
    p.line.issuedQty = p.qty;
    if (p.lotNumber) p.line.lotNumber = p.lotNumber;
    p.line.unitCostPaisa = p.balance.avgCostPaisa || p.line.unitCostPaisa;
    totalIssuedValuePaisa += Math.round(p.qty * p.line.unitCostPaisa);
  }

  transfer.status = 'ISSUED_IN_TRANSIT';
  transfer.totalValuePaisa = totalIssuedValuePaisa;
  transfer.issuedBy = issuedBy;
  transfer.issuedAt = nowIso;
  return { ok: true, totalIssuedValuePaisa };
}

/**
 * Receives an IN_TRANSIT transfer into destination warehouse (e.g., Kitchen Warehouse),
 * updates destination weighted-average cost, computes transit shrinkage/surplus variance,
 * and returns balanced double-entry journal lines.
 */
export function receiveWarehouseTransfer(params: {
  transfer: WarehouseTransferOrder;
  balances: WarehouseStockBalance[];
  receivedLines?: { ingredientId: string; receivedQty: number }[];
  receivedBy: string;
}):
  | {
      ok: true;
      receivedValuePaisa: number;
      transitVariancePaisa: number;
      journalLines: JournalEntry['lines'];
    }
  | { ok: false; status: number; error: string; message: string } {
  const { transfer, balances, receivedLines, receivedBy } = params;
  if (transfer.status !== 'ISSUED_IN_TRANSIT') {
    return {
      ok: false,
      status: 409,
      error: 'TRANSFER_NOT_IN_TRANSIT',
      message: `Transfer ${transfer.transferNo} must be ISSUED_IN_TRANSIT before receiving (current: ${transfer.status}).`,
    };
  }

  const nowIso = new Date().toISOString();
  let issuedValuePaisa = 0;
  let receivedValuePaisa = 0;

  for (const line of transfer.lines) {
    const issued = Math.max(0, Number(line.issuedQty) || 0);
    if (issued <= 0) continue;
    const override = receivedLines?.find((x) => x.ingredientId === line.ingredientId);
    const rec = Math.max(0, Number((override ? override.receivedQty : issued).toFixed(3)));
    line.receivedQty = rec;

    issuedValuePaisa += Math.round(issued * line.unitCostPaisa);
    receivedValuePaisa += Math.round(rec * line.unitCostPaisa);

    let destBal = balances.find(
      (b) => b.warehouseId === transfer.toWarehouseId && b.ingredientId === line.ingredientId
    );
    if (!destBal) {
      destBal = {
        warehouseId: transfer.toWarehouseId,
        ingredientId: line.ingredientId,
        qtyOnHand: 0,
        parLevel: 0,
        reorderPoint: 0,
        avgCostPaisa: line.unitCostPaisa,
        updatedAt: nowIso,
      };
      balances.push(destBal);
    }

    const totalQty = Number((destBal.qtyOnHand + rec).toFixed(3));
    if (totalQty > 0) {
      destBal.avgCostPaisa = Math.round(
        (destBal.qtyOnHand * destBal.avgCostPaisa + rec * line.unitCostPaisa) / totalQty
      );
    }
    destBal.qtyOnHand = totalQty;
    destBal.updatedAt = nowIso;
  }

  const transitVariancePaisa = receivedValuePaisa - issuedValuePaisa;
  const journalLines: JournalEntry['lines'] = [];

  if (receivedValuePaisa > 0) {
    journalLines.push({
      accountCode: '1302',
      accountName: 'Kitchen Sub-Store Inventory',
      debitPaisa: receivedValuePaisa,
      creditPaisa: 0,
    });
  }
  if (transitVariancePaisa < 0) {
    journalLines.push({
      accountCode: '5203',
      accountName: 'Warehouse Transit Shrinkage Expense',
      debitPaisa: Math.abs(transitVariancePaisa),
      creditPaisa: 0,
    });
  }
  if (issuedValuePaisa > 0) {
    journalLines.push({
      accountCode: '1301',
      accountName: 'Main Warehouse Inventory',
      debitPaisa: 0,
      creditPaisa: issuedValuePaisa,
    });
  }
  if (transitVariancePaisa > 0) {
    journalLines.push({
      accountCode: '4902',
      accountName: 'Inventory Audit & Transit Gain',
      debitPaisa: 0,
      creditPaisa: transitVariancePaisa,
    });
  }

  transfer.status = 'RECEIVED';
  transfer.transitVariancePaisa = transitVariancePaisa;
  transfer.receivedBy = receivedBy;
  transfer.receivedAt = nowIso;

  return { ok: true, receivedValuePaisa, transitVariancePaisa, journalLines };
}

/**
 * Executes Central Kitchen semi-finished batch production (e.g., Base Gravy, Marinated Tikka):
 * validates and deducts raw materials from sourceWarehouseId, computes exact batch unit cost,
 * credits outputWarehouseId, and returns balanced manufacturing journal lines.
 */
export function executeCentralKitchenProduction(params: {
  batchNo: string;
  outputName: string;
  outputIngredientId?: string;
  sourceWarehouseId: string;
  outputWarehouseId: string;
  inputs: { ingredientId: string; ingredientName: string; qtyUsed: number; unit: string }[];
  outputQty: number;
  outputUnit: string;
  expiryDate: string;
  lotNumber: string;
  createdBy: string;
  balances: WarehouseStockBalance[];
}):
  | { ok: true; batch: ProductionBatchOrder; journalLines: JournalEntry['lines'] }
  | { ok: false; status: number; error: string; message: string } {
  const {
    batchNo,
    outputName,
    outputIngredientId,
    sourceWarehouseId,
    outputWarehouseId,
    inputs,
    outputQty,
    outputUnit,
    expiryDate,
    lotNumber,
    createdBy,
    balances,
  } = params;

  if (!outputName.trim() || !(outputQty > 0) || !Array.isArray(inputs) || inputs.length === 0) {
    return { ok: false, status: 400, error: 'INVALID_PRODUCTION_ORDER', message: 'Output name, positive outputQty, and raw inputs are required.' };
  }

  // Phase 1: validate raw input availability
  const matched: { input: (typeof inputs)[number]; bal: WarehouseStockBalance }[] = [];
  for (const inp of inputs) {
    if (!(inp.qtyUsed > 0)) continue;
    const bal = balances.find((b) => b.warehouseId === sourceWarehouseId && b.ingredientId === inp.ingredientId);
    if (!bal || bal.qtyOnHand < inp.qtyUsed) {
      return {
        ok: false,
        status: 409,
        error: 'INSUFFICIENT_RAW_MATERIAL',
        message: `Insufficient raw material ${inp.ingredientName} in source warehouse (need ${inp.qtyUsed}${inp.unit}, available ${bal?.qtyOnHand ?? 0}${inp.unit}).`,
      };
    }
    matched.push({ input: inp, bal });
  }

  if (matched.length === 0) {
    return { ok: false, status: 400, error: 'NO_VALID_INPUTS', message: 'At least one positive raw input is required.' };
  }

  // Phase 2: deduct raw inputs and sum exact cost
  const nowIso = new Date().toISOString();
  let totalCostPaisa = 0;
  const recordedInputs: ProductionBatchOrder['inputs'] = [];

  for (const m of matched) {
    m.bal.qtyOnHand = Number((m.bal.qtyOnHand - m.input.qtyUsed).toFixed(3));
    m.bal.updatedAt = nowIso;
    const lineCost = Math.round(m.input.qtyUsed * m.bal.avgCostPaisa);
    totalCostPaisa += lineCost;
    recordedInputs.push({
      ingredientId: m.input.ingredientId,
      ingredientName: m.input.ingredientName,
      qtyUsed: m.input.qtyUsed,
      unit: m.input.unit,
      unitCostPaisa: m.bal.avgCostPaisa,
    });
  }

  const unitCostPaisa = Math.round(totalCostPaisa / outputQty);
  const targetIngId = outputIngredientId || `prep-${batchNo.toLowerCase()}`;
  let outBal = balances.find((b) => b.warehouseId === outputWarehouseId && b.ingredientId === targetIngId);
  if (!outBal) {
    outBal = {
      warehouseId: outputWarehouseId,
      ingredientId: targetIngId,
      qtyOnHand: 0,
      parLevel: 0,
      reorderPoint: 0,
      avgCostPaisa: unitCostPaisa,
      updatedAt: nowIso,
    };
    balances.push(outBal);
  }
  const nextOutQty = Number((outBal.qtyOnHand + outputQty).toFixed(3));
  outBal.avgCostPaisa = Math.round((outBal.qtyOnHand * outBal.avgCostPaisa + totalCostPaisa) / nextOutQty);
  outBal.qtyOnHand = nextOutQty;
  outBal.updatedAt = nowIso;

  const batch: ProductionBatchOrder = {
    id: `prod-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    batchNo,
    outputName: outputName.trim(),
    outputIngredientId: targetIngId,
    sourceWarehouseId,
    outputWarehouseId,
    inputs: recordedInputs,
    outputQty,
    outputUnit,
    unitCostPaisa,
    totalCostPaisa,
    expiryDate,
    lotNumber: lotNumber.trim().toUpperCase(),
    status: 'COMPLETED',
    createdBy,
    createdAt: nowIso,
  };

  const journalLines: JournalEntry['lines'] =
    totalCostPaisa > 0
      ? [
          {
            accountCode: '1303',
            accountName: 'Semi-Finished Prep Inventory',
            debitPaisa: totalCostPaisa,
            creditPaisa: 0,
          },
          {
            accountCode: '1301',
            accountName: 'Main Warehouse Inventory',
            debitPaisa: 0,
            creditPaisa: totalCostPaisa,
          },
        ]
      : [];

  return { ok: true, batch, journalLines };
}

export interface KitchenVarianceRow {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  openingQty: number;
  issuedFromMainQty: number;
  closingCountQty: number;
  loggedWastageQty: number;
  actualConsumedQty: number;
  theoreticalPosQty: number;
  varianceQty: number; // positive = unexplained shrinkage / over-portioning
  variancePct: number;
  varianceValuePaisa: number;
  severity: 'OK' | 'WARNING' | 'HIGH_SHRINKAGE';
}

/**
 * Reconciles Kitchen Warehouse actual consumption against POS theoretical recipe usage.
 * Formula: Actual Consumed = Opening + IssuedFromMain - ClosingCount - LoggedWastage
 * Unexplained Shrinkage = Actual Consumed - Theoretical POS Usage
 */
export function computeKitchenTheoreticalVsActualVariance(
  rows: {
    ingredientId: string;
    ingredientName: string;
    unit: string;
    openingQty: number;
    issuedFromMainQty: number;
    closingCountQty: number;
    loggedWastageQty: number;
    theoreticalPosQty: number;
    avgCostPaisa: number;
  }[]
): { rows: KitchenVarianceRow[]; totalShrinkageValuePaisa: number; highRiskCount: number } {
  const result: KitchenVarianceRow[] = [];
  let totalShrinkageValuePaisa = 0;

  for (const r of rows) {
    const actualConsumedQty = Number(
      Math.max(0, r.openingQty + r.issuedFromMainQty - r.closingCountQty - r.loggedWastageQty).toFixed(3)
    );
    const varianceQty = Number((actualConsumedQty - r.theoreticalPosQty).toFixed(3));
    const denom = Math.max(0.001, r.theoreticalPosQty);
    const variancePct = Number(((varianceQty / denom) * 100).toFixed(2));
    const varianceValuePaisa = Math.round(varianceQty * r.avgCostPaisa);
    if (varianceValuePaisa > 0) totalShrinkageValuePaisa += varianceValuePaisa;

    const severity: KitchenVarianceRow['severity'] =
      variancePct >= 8 || varianceValuePaisa >= 200_000
        ? 'HIGH_SHRINKAGE'
        : variancePct >= 3
        ? 'WARNING'
        : 'OK';

    result.push({
      ingredientId: r.ingredientId,
      ingredientName: r.ingredientName,
      unit: r.unit,
      openingQty: r.openingQty,
      issuedFromMainQty: r.issuedFromMainQty,
      closingCountQty: r.closingCountQty,
      loggedWastageQty: r.loggedWastageQty,
      actualConsumedQty,
      theoreticalPosQty: r.theoreticalPosQty,
      varianceQty,
      variancePct,
      varianceValuePaisa,
      severity,
    });
  }

  return {
    rows: result.sort((a, b) => b.varianceValuePaisa - a.varianceValuePaisa),
    totalShrinkageValuePaisa,
    highRiskCount: result.filter((x) => x.severity === 'HIGH_SHRINKAGE').length,
  };
}

/**
 * Checks a GRN unit rate against active Vendor Rate Contracts to prevent unauthorized rate spikes.
 */
export function checkVendorContractRateSpike(params: {
  contracts: VendorRateContract[];
  supplierName: string;
  ingredientId: string;
  proposedRatePaisa: number;
  todayYmd?: string;
}): { ok: true } | { ok: false; contractedRatePaisa: number; variancePct: number; maxVariancePct: number } {
  const today = params.todayYmd || new Date().toISOString().slice(0, 10);
  const contract = params.contracts.find(
    (c) =>
      c.ingredientId === params.ingredientId &&
      c.supplierName.trim().toLowerCase() === params.supplierName.trim().toLowerCase() &&
      c.validUntil >= today
  );
  if (!contract || contract.contractedRatePaisa <= 0) return { ok: true };

  const variancePct = Number(
    (((params.proposedRatePaisa - contract.contractedRatePaisa) / contract.contractedRatePaisa) * 100).toFixed(2)
  );
  if (variancePct > contract.maxVariancePct) {
    return {
      ok: false,
      contractedRatePaisa: contract.contractedRatePaisa,
      variancePct,
      maxVariancePct: contract.maxVariancePct,
    };
  }
  return { ok: true };
}

/**
 * Builds balanced double-entry journal lines for Return-to-Vendor (RTV) Debit Note.
 */
export function buildRtvDebitNoteJournalLines(totalPaisa: number): JournalEntry['lines'] {
  const clean = Math.max(0, Math.round(totalPaisa));
  if (clean <= 0) return [];
  return [
    {
      accountCode: '2001',
      accountName: 'Accounts Payable - Suppliers (RTV Debit Note)',
      debitPaisa: clean,
      creditPaisa: 0,
    },
    {
      accountCode: '1301',
      accountName: 'Main Warehouse Inventory',
      debitPaisa: 0,
      creditPaisa: clean,
    },
  ];
}

export interface FraudRadarReport {
  riskScore: number; // 0..100
  riskLevel: 'LOW' | 'ELEVATED' | 'CRITICAL';
  signals: { code: string; severity: 'INFO' | 'WARNING' | 'CRITICAL'; count: number; detail: string }[];
}

/**
 * Computes real-time operational Fraud & Shrinkage Radar strictly from live orders and audit logs
 * (zero synthetic or mock figures).
 */
export function computeFraudAndShrinkageRadar(params: {
  orders: Order[];
  auditLogs: AuditLogEntry[];
}): FraudRadarReport {
  const signals: FraudRadarReport['signals'] = [];
  let score = 0;

  const voidedCount = params.orders.filter((o) => o.status === 'VOIDED').length;
  const totalOrders = Math.max(1, params.orders.length);
  const voidRatePct = Number(((voidedCount / totalOrders) * 100).toFixed(1));
  if (voidedCount >= 3 || voidRatePct >= 10) {
    score += 30;
    signals.push({
      code: 'HIGH_VOID_RATE',
      severity: voidRatePct >= 15 ? 'CRITICAL' : 'WARNING',
      count: voidedCount,
      detail: `${voidedCount} voided orders (${voidRatePct}% of total orders).`,
    });
  }

  const noSaleCount = params.auditLogs.filter(
    (a) => a.action === 'NO_SALE_DRAWER_OPEN' || a.action === 'HARDWARE_DRAWER_KICK_MANUAL'
  ).length;
  if (noSaleCount >= 3) {
    score += 25;
    signals.push({
      code: 'EXCESSIVE_NO_SALE_DRAWER_OPENS',
      severity: noSaleCount >= 6 ? 'CRITICAL' : 'WARNING',
      count: noSaleCount,
      detail: `${noSaleCount} manual/no-sale cash drawer openings recorded.`,
    });
  }

  const reprintCount = params.auditLogs.filter((a) => a.action === 'RECEIPT_REPRINTED').length;
  if (reprintCount >= 4) {
    score += 15;
    signals.push({
      code: 'FREQUENT_RECEIPT_REPRINTS',
      severity: 'WARNING',
      count: reprintCount,
      detail: `${reprintCount} duplicate receipt reprints recorded.`,
    });
  }

  const journalReversals = params.auditLogs.filter((a) => a.action === 'JOURNAL_REVERSED').length;
  if (journalReversals >= 2) {
    score += 20;
    signals.push({
      code: 'MULTIPLE_JOURNAL_REVERSALS',
      severity: 'WARNING',
      count: journalReversals,
      detail: `${journalReversals} accounting journal reversals posted.`,
    });
  }

  const clamped = Math.min(100, score);
  const riskLevel: FraudRadarReport['riskLevel'] =
    clamped >= 60 ? 'CRITICAL' : clamped >= 25 ? 'ELEVATED' : 'LOW';

  return { riskScore: clamped, riskLevel, signals };
}

/**
 * Closed-loop Kitchen Warehouse (wh-kitchen) stock delta helper for POS recipe depletion & pre-cook void restoration.
 */
export function applyKitchenWarehouseDelta(params: {
  balances: WarehouseStockBalance[];
  ingredientId: string;
  deltaQty: number; // negative on POS sale, positive on void restoration
  avgCostPaisa: number;
  reorderPoint?: number;
}): WarehouseStockBalance {
  const { balances, ingredientId, deltaQty, avgCostPaisa, reorderPoint = 5 } = params;
  const nowIso = new Date().toISOString();
  let kitchenBal = balances.find((b) => b.warehouseId === 'wh-kitchen' && b.ingredientId === ingredientId);
  if (!kitchenBal) {
    kitchenBal = {
      warehouseId: 'wh-kitchen',
      ingredientId,
      qtyOnHand: 0,
      parLevel: Math.max(5, reorderPoint * 2),
      reorderPoint,
      avgCostPaisa,
      updatedAt: nowIso,
    };
    balances.push(kitchenBal);
  }
  kitchenBal.qtyOnHand = Math.max(0, Number((kitchenBal.qtyOnHand + deltaQty).toFixed(3)));
  kitchenBal.avgCostPaisa = avgCostPaisa;
  kitchenBal.updatedAt = nowIso;
  return kitchenBal;
}
