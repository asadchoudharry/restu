import type {
  Ingredient,
  InventoryBatch,
  JournalEntry,
  MenuItem,
  OrderItem,
  PrintSpoolJob,
} from '../../src/types/rektrs.ts';

/**
 * Exact integer weighted-average cost recalculation in minor currency units (paisa)
 * when receiving stock via GRN or Mandi purchase.
 */
export function computeWeightedAvgCostPaisa(params: {
  currentQty: number;
  currentAvgCostPaisa: number;
  receivedQty: number;
  unitRatePaisa: number;
}): { nextStockQty: number; nextAvgCostPaisa: number; receivedValuePaisa: number } {
  const curQty = Math.max(0, Number(params.currentQty) || 0);
  const curAvg = Math.max(0, Math.round(Number(params.currentAvgCostPaisa) || 0));
  const recQty = Math.max(0, Number(params.receivedQty) || 0);
  const rate = Math.max(0, Math.round(Number(params.unitRatePaisa) || 0));

  const receivedValuePaisa = Math.round(recQty * rate);
  const nextStockQty = Number((curQty + recQty).toFixed(2));
  if (nextStockQty <= 0) {
    return { nextStockQty: 0, nextAvgCostPaisa: rate || curAvg, receivedValuePaisa };
  }
  const totalValue = curQty * curAvg + recQty * rate;
  const nextAvgCostPaisa = Math.round(totalValue / nextStockQty);
  return { nextStockQty, nextAvgCostPaisa, receivedValuePaisa };
}

/**
 * Builds balanced double-entry journal lines for Goods Received Note (GRN).
 */
export function buildGrnJournalLines(
  totalCostPaisa: number,
  paymentMode: 'CREDIT_AP' | 'CASH_TILL' = 'CREDIT_AP'
): JournalEntry['lines'] {
  const cleanAmt = Math.max(0, Math.round(totalCostPaisa));
  if (cleanAmt <= 0) return [];
  return [
    {
      accountCode: '1301',
      accountName: 'Raw Kitchen Inventory',
      debitPaisa: cleanAmt,
      creditPaisa: 0,
    },
    paymentMode === 'CASH_TILL'
      ? {
          accountCode: '1001',
          accountName: 'Cash in Till Drawer',
          debitPaisa: 0,
          creditPaisa: cleanAmt,
        }
      : {
          accountCode: '2001',
          accountName: 'Accounts Payable - Suppliers',
          debitPaisa: 0,
          creditPaisa: cleanAmt,
        },
  ];
}

export interface LowStockAlert {
  ingredientId: string;
  name: string;
  unit: string;
  stockQty: number;
  reorderLevel: number;
  severity: 'OUT_OF_STOCK' | 'CRITICAL' | 'LOW';
  recommendedOrderQty: number;
  estimatedCostPaisa: number;
  affectedMenuItems: string[];
}

/**
 * Computes live low-stock and out-of-stock replenishment alerts mapped to affected menu items.
 */
export function computeLowStockAlerts(
  ingredients: Ingredient[],
  catalog: MenuItem[]
): LowStockAlert[] {
  const alerts: LowStockAlert[] = [];

  for (const ing of ingredients) {
    if (ing.stockQty > ing.reorderLevel) continue;
    const severity: LowStockAlert['severity'] =
      ing.stockQty <= 0
        ? 'OUT_OF_STOCK'
        : ing.stockQty <= ing.reorderLevel * 0.5
        ? 'CRITICAL'
        : 'LOW';

    const targetStock = Math.max(10, ing.reorderLevel * 2);
    const recommendedOrderQty = Number(Math.max(1, targetStock - ing.stockQty).toFixed(2));
    const estimatedCostPaisa = Math.round(recommendedOrderQty * ing.avgCostPaisa);

    const affectedMenuItems = catalog
      .filter((item) =>
        Array.isArray(item.recipe) && item.recipe.some((r) => r.ingredientId === ing.id)
      )
      .map((item) => item.name);

    alerts.push({
      ingredientId: ing.id,
      name: ing.name,
      unit: ing.unit,
      stockQty: ing.stockQty,
      reorderLevel: ing.reorderLevel,
      severity,
      recommendedOrderQty,
      estimatedCostPaisa,
      affectedMenuItems,
    });
  }

  const rank = { OUT_OF_STOCK: 0, CRITICAL: 1, LOW: 2 } as const;
  return alerts.sort((a, b) => rank[a.severity] - rank[b.severity] || a.name.localeCompare(b.name));
}

export interface RecipeRestorationLine {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  restoreQty: number;
  valuePaisa: number;
}

/**
 * Calculates exact ingredient stock to restore when an order is voided pre-cook.
 */
export function computeRecipeVoidRestoration(
  items: OrderItem[],
  catalog: MenuItem[],
  ingredients: Ingredient[]
): RecipeRestorationLine[] {
  const qtyByIng = new Map<string, number>();

  for (const line of items) {
    const cat = catalog.find((c) => c.id === line.itemId);
    if (!cat || !Array.isArray(cat.recipe)) continue;
    for (const r of cat.recipe) {
      const addQty = Math.max(0, Number(r.qtyPerUnit) || 0) * Math.max(0, Number(line.qty) || 0);
      if (addQty > 0) {
        qtyByIng.set(r.ingredientId, (qtyByIng.get(r.ingredientId) || 0) + addQty);
      }
    }
  }

  const result: RecipeRestorationLine[] = [];
  for (const [ingredientId, rawQty] of qtyByIng.entries()) {
    const ing = ingredients.find((i) => i.id === ingredientId);
    if (!ing) continue;
    const restoreQty = Number(rawQty.toFixed(3));
    result.push({
      ingredientId: ing.id,
      ingredientName: ing.name,
      unit: ing.unit,
      restoreQty,
      valuePaisa: Math.round(restoreQty * ing.avgCostPaisa),
    });
  }
  return result;
}

export interface ParsedScaleReading {
  ok: true;
  stable: boolean;
  weightKg: number;
  weightGrams: number;
  unit: 'kg' | 'g' | 'lb';
  raw: string;
}

/**
 * Parses standard RS-232 / USB-Serial weighing scale frames (CAS / Mettler Toledo / Ohaus).
 * Examples: "ST,GS,+001.250kg", "US,NT, 0.450 kg", "ST, 250 g"
 */
export function parseWeighingScaleFrame(
  rawFrame: string
): ParsedScaleReading | { ok: false; error: string; message: string } {
  const raw = String(rawFrame || '').trim();
  if (!raw || raw.length > 120) {
    return { ok: false, error: 'INVALID_SCALE_FRAME', message: 'Empty or oversized scale frame.' };
  }

  const upper = raw.toUpperCase();
  const unstable = upper.startsWith('US') || upper.includes(',US,') || upper.includes('UNSTABLE');
  const match = upper.match(/([+-]?\d+(?:\.\d+)?)\s*(KG|G|LB)/);
  if (!match) {
    return {
      ok: false,
      error: 'UNPARSEABLE_SCALE_FRAME',
      message: 'Could not extract weight and unit (kg/g/lb) from scale frame.',
    };
  }

  const numeric = Number(match[1]);
  const unitRaw = match[2].toLowerCase() as 'kg' | 'g' | 'lb';
  if (!Number.isFinite(numeric) || numeric < 0 || numeric > 500) {
    return { ok: false, error: 'OUT_OF_RANGE_WEIGHT', message: 'Scale weight reading out of valid range.' };
  }

  let weightKg = numeric;
  if (unitRaw === 'g') weightKg = numeric / 1000;
  else if (unitRaw === 'lb') weightKg = numeric * 0.45359237;

  return {
    ok: true,
    stable: !unstable,
    weightKg: Number(weightKg.toFixed(3)),
    weightGrams: Math.round(weightKg * 1000),
    unit: unitRaw,
    raw,
  };
}

export interface ParsedWeightBarcode {
  ok: true;
  prefix: string;
  pluCode: string;
  weightGrams: number;
  weightKg: number;
  ean13: string;
}

/**
 * Validates and parses GS1/EAN-13 variable-weight barcodes (prefixes 20-29).
 * Layout: [PP][LLLLL][WWWWW][C] where PP=20..29, LLLLL=5-digit PLU, WWWWW=weight in grams, C=EAN-13 check digit.
 */
export function parseWeightEmbeddedBarcode(
  rawBarcode: string
): ParsedWeightBarcode | { ok: false; error: string; message: string } {
  const digits = String(rawBarcode || '').replace(/\D/g, '');
  if (digits.length !== 13) {
    return { ok: false, error: 'INVALID_EAN13_LENGTH', message: 'Weight-embedded barcode must be 13 digits.' };
  }
  const prefix = digits.slice(0, 2);
  const prefixNum = Number(prefix);
  if (prefixNum < 20 || prefixNum > 29) {
    return {
      ok: false,
      error: 'NOT_VARIABLE_WEIGHT_PREFIX',
      message: 'Variable-weight EAN-13 barcodes must start with prefix 20-29.',
    };
  }

  // Standard EAN-13 modulo-10 check digit validation
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const d = Number(digits[i]);
    sum += i % 2 === 0 ? d : d * 3;
  }
  const expectedCheck = (10 - (sum % 10)) % 10;
  const actualCheck = Number(digits[12]);
  if (expectedCheck !== actualCheck) {
    return {
      ok: false,
      error: 'INVALID_EAN13_CHECKSUM',
      message: `EAN-13 checksum mismatch (expected ${expectedCheck}, got ${actualCheck}).`,
    };
  }

  const pluCode = digits.slice(2, 7);
  const weightGrams = Number(digits.slice(7, 12));
  return {
    ok: true,
    prefix,
    pluCode,
    weightGrams,
    weightKg: Number((weightGrams / 1000).toFixed(3)),
    ean13: digits,
  };
}

/**
 * Creates a new hardware print spooler job for resilient ESC/POS printing & retries.
 */
export function createPrintSpoolJob(params: {
  label: string;
  host: string;
  port: number;
  bytesBase64: string;
  createdBy: string;
  maxAttempts?: number;
}): PrintSpoolJob {
  const now = new Date().toISOString();
  return {
    id: `pj-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    label: params.label.trim() || 'Thermal Receipt',
    host: params.host.trim(),
    port: params.port,
    bytesBase64: params.bytesBase64,
    status: 'QUEUED',
    attempts: 0,
    maxAttempts: Math.max(1, Math.min(10, params.maxAttempts ?? 3)),
    createdAt: now,
    updatedAt: now,
    createdBy: params.createdBy,
  };
}

/**
 * Advances a print spooler job after a dispatch attempt, enforcing retry caps.
 */
export function advancePrintSpoolJob(
  job: PrintSpoolJob,
  outcome: { ok: true } | { ok: false; fallbackToOsPrint?: boolean; error: string }
): PrintSpoolJob {
  job.attempts += 1;
  job.updatedAt = new Date().toISOString();
  if (outcome.ok) {
    job.status = 'PRINTED';
    job.lastError = undefined;
  } else if (outcome.fallbackToOsPrint) {
    job.status = 'FALLBACK_OS';
    job.lastError = outcome.error;
  } else if (job.attempts >= job.maxAttempts) {
    job.status = 'DEAD_LETTER';
    job.lastError = outcome.error;
  } else {
    job.status = 'FAILED';
    job.lastError = outcome.error;
  }
  return job;
}

export interface FefoAllocationResult {
  requestedQty: number;
  allocatedQty: number;
  shortfallQty: number;
  allocations: { batchId: string; lotNumber: string; expiryDate: string; qtyTaken: number }[];
  skippedExpiredBatches: string[];
}

export function allocateFefoBatches(
  batches: InventoryBatch[],
  requiredQty: number,
  nowIso = new Date().toISOString()
): FefoAllocationResult {
  const todayYmd = nowIso.slice(0, 10);
  const req = Math.max(0, Number(requiredQty) || 0);
  const skippedExpiredBatches: string[] = [];

  const usable = batches
    .filter((b) => {
      if (b.qtyRemaining <= 0) return false;
      if (b.expiryDate < todayYmd) {
        skippedExpiredBatches.push(b.lotNumber);
        return false;
      }
      return true;
    })
    .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate) || a.receivedAt.localeCompare(b.receivedAt));

  let remaining = req;
  const allocations: FefoAllocationResult['allocations'] = [];
  for (const b of usable) {
    if (remaining <= 0) break;
    const take = Number(Math.min(b.qtyRemaining, remaining).toFixed(3));
    if (take > 0) {
      allocations.push({
        batchId: b.id,
        lotNumber: b.lotNumber,
        expiryDate: b.expiryDate,
        qtyTaken: take,
      });
      remaining = Number((remaining - take).toFixed(3));
    }
  }

  const allocatedQty = Number((req - remaining).toFixed(3));
  return {
    requestedQty: req,
    allocatedQty,
    shortfallQty: Math.max(0, remaining),
    allocations,
    skippedExpiredBatches,
  };
}

export interface ExpiringBatchAlert {
  batchId: string;
  ingredientId: string;
  ingredientName: string;
  lotNumber: string;
  expiryDate: string;
  daysUntilExpiry: number;
  qtyRemaining: number;
  unit: string;
  atRiskValuePaisa: number;
  status: 'EXPIRED' | 'EXPIRING_SOON';
}

export function computeExpiringBatches(
  batches: InventoryBatch[],
  ingredients: Ingredient[],
  warningDays = 5,
  nowIso = new Date().toISOString()
): ExpiringBatchAlert[] {
  const todayMs = Date.parse(`${nowIso.slice(0, 10)}T00:00:00.000Z`);
  const alerts: ExpiringBatchAlert[] = [];

  for (const b of batches) {
    if (b.qtyRemaining <= 0) continue;
    const expMs = Date.parse(`${b.expiryDate.slice(0, 10)}T00:00:00.000Z`);
    if (!Number.isFinite(expMs)) continue;
    const daysUntilExpiry = Math.floor((expMs - todayMs) / 86_400_000);
    if (daysUntilExpiry > warningDays) continue;

    const ing = ingredients.find((i) => i.id === b.ingredientId);
    alerts.push({
      batchId: b.id,
      ingredientId: b.ingredientId,
      ingredientName: ing?.name || b.ingredientId,
      lotNumber: b.lotNumber,
      expiryDate: b.expiryDate,
      daysUntilExpiry,
      qtyRemaining: b.qtyRemaining,
      unit: b.unit,
      atRiskValuePaisa: Math.round(b.qtyRemaining * b.unitCostPaisa),
      status: daysUntilExpiry < 0 ? 'EXPIRED' : 'EXPIRING_SOON',
    });
  }

  return alerts.sort((a, b) => a.daysUntilExpiry - b.daysUntilExpiry);
}

export function isDateInLockedPeriod(dateIso: string, lockedThroughDate?: string): boolean {
  if (!lockedThroughDate || !/^\d{4}-\d{2}-\d{2}$/.test(lockedThroughDate)) return false;
  const txYmd = String(dateIso || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(txYmd)) return false;
  return txYmd <= lockedThroughDate;
}

export function buildReversingJournalLines(original: JournalEntry): JournalEntry['lines'] {
  return original.lines.map((line) => ({
    accountCode: line.accountCode,
    accountName: line.accountName,
    debitPaisa: line.creditPaisa,
    creditPaisa: line.debitPaisa,
  }));
}
