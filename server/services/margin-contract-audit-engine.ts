import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';

export type RateAuditStatus = 'WITHIN_CONTRACT' | 'SPIKE_WARNING' | 'OVERCHARGE_HOLD' | 'DEBIT_NOTE_POSTED';

export interface VendorRateContract {
  id: string;
  vendorName: string;
  ingredientId: string;
  ingredientName: string;
  unit: string;
  contractRatePaisa: number;
  tolerancePct: number;
  validUntil: string;
  updatedAt: string;
}

export interface InvoiceRateAuditRecord {
  id: string;
  auditNumber: string;
  contractId: string;
  vendorName: string;
  ingredientName: string;
  unit: string;
  invoiceRef: string;
  contractRatePaisa: number;
  invoicedRatePaisa: number;
  invoicedQty: number;
  variancePct: number;
  totalOverchargePaisa: number;
  status: RateAuditStatus;
  journalId?: string;
  createdAt: string;
}

export interface MenuMarginRadarRow {
  menuItemId: string;
  menuItemName: string;
  category: string;
  pricePaisa: number;
  estimatedCostPaisa: number;
  foodCostPct: number;
  grossMarginPct: number;
  status: 'HEALTHY' | 'MARGIN_WARNING' | 'EROSION_CRITICAL';
}

export interface RepricingSimulationResult {
  menuItemId: string;
  menuItemName: string;
  currentPricePaisa: number;
  projectedCostPaisa: number;
  targetFoodCostPct: number;
  currentFoodCostPct: number;
  projectedFoodCostPct: number;
  recommendedPricePaisa: number;
  priceDeltaPaisa: number;
  postRepriceMarginPct: number;
}

export interface RepricingAuditLog {
  id: string;
  menuItemId: string;
  menuItemName: string;
  oldPricePaisa: number;
  newPricePaisa: number;
  reason: string;
  appliedBy: string;
  appliedAt: string;
}

export interface TenantMarginAuditState {
  contracts: VendorRateContract[];
  rateAudits: InvoiceRateAuditRecord[];
  repricingLogs: RepricingAuditLog[];
}

const stores = new DurableTenantStore<TenantMarginAuditState>('margin_contract_audit');

export function getTenantMarginAuditState(tenantId: string): TenantMarginAuditState {
  let state = stores.get(tenantId);
  if (!state) {
    state = {
      contracts: [],
      rateAudits: [],
      repricingLogs: [],
    };
    stores.set(tenantId, state);
    state = stores.get(tenantId)!;
  }
  return state;
}

export function upsertVendorRateContract(
  state: TenantMarginAuditState,
  db: RektrsDatabase,
  payload: {
    vendorName: string;
    ingredientId: string;
    contractRatePaisa: number;
    tolerancePct?: number;
    validUntil?: string;
  }
): { ok: true; contract: VendorRateContract } | { ok: false; error: string; message: string } {
  const vendorName = String(payload.vendorName || '').trim();
  const ingredient = db.ingredients.find((i) => i.id === payload.ingredientId);
  const contractRatePaisa = Math.round(Number(payload.contractRatePaisa) || 0);
  const tolerancePct = Math.min(25, Math.max(0, Number(payload.tolerancePct ?? 3) || 3));

  if (!vendorName || !ingredient || contractRatePaisa <= 0) {
    return {
      ok: false,
      error: 'INVALID_CONTRACT',
      message: 'vendorName, valid ingredientId, and positive contractRatePaisa are required.',
    };
  }

  const validUntil =
    payload.validUntil && /^\d{4}-\d{2}-\d{2}/.test(payload.validUntil)
      ? payload.validUntil.slice(0, 10)
      : new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);

  const existing = state.contracts.find(
    (c) => c.vendorName.toLowerCase() === vendorName.toLowerCase() && c.ingredientId === ingredient.id
  );
  if (existing) {
    existing.contractRatePaisa = contractRatePaisa;
    existing.tolerancePct = tolerancePct;
    existing.validUntil = validUntil;
    existing.updatedAt = new Date().toISOString();
    return { ok: true, contract: existing };
  }

  const contract: VendorRateContract = {
    id: `vrc-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    vendorName,
    ingredientId: ingredient.id,
    ingredientName: ingredient.name,
    unit: ingredient.unit,
    contractRatePaisa,
    tolerancePct,
    validUntil,
    updatedAt: new Date().toISOString(),
  };

  state.contracts.unshift(contract);
  return { ok: true, contract };
}

export function auditVendorInvoiceRate(
  state: TenantMarginAuditState,
  payload: {
    contractId: string;
    invoiceRef: string;
    invoicedRatePaisa: number;
    invoicedQty: number;
  }
): { ok: true; audit: InvoiceRateAuditRecord } | { ok: false; error: string; message: string } {
  const contract = state.contracts.find((c) => c.id === payload.contractId);
  const invoiceRef = String(payload.invoiceRef || '').trim();
  const invoicedRatePaisa = Math.round(Number(payload.invoicedRatePaisa) || 0);
  const invoicedQty = Number(payload.invoicedQty) || 0;

  if (!contract || !invoiceRef || invoicedRatePaisa <= 0 || invoicedQty <= 0) {
    return {
      ok: false,
      error: 'INVALID_AUDIT',
      message: 'Valid contractId, invoiceRef, positive invoicedRatePaisa, and positive invoicedQty are required.',
    };
  }

  const diffPerUnit = invoicedRatePaisa - contract.contractRatePaisa;
  const variancePct = Number(((diffPerUnit / contract.contractRatePaisa) * 100).toFixed(1));
  const totalOverchargePaisa = Math.max(0, Math.round(diffPerUnit * invoicedQty));

  const status: RateAuditStatus =
    variancePct <= contract.tolerancePct
      ? 'WITHIN_CONTRACT'
      : variancePct <= contract.tolerancePct + 7
        ? 'SPIKE_WARNING'
        : 'OVERCHARGE_HOLD';

  const audit: InvoiceRateAuditRecord = {
    id: `aud-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    auditNumber: `VRA-${String(state.rateAudits.length + 101)}`,
    contractId: contract.id,
    vendorName: contract.vendorName,
    ingredientName: contract.ingredientName,
    unit: contract.unit,
    invoiceRef,
    contractRatePaisa: contract.contractRatePaisa,
    invoicedRatePaisa,
    invoicedQty,
    variancePct,
    totalOverchargePaisa,
    status,
    createdAt: new Date().toISOString(),
  };

  state.rateAudits.unshift(audit);
  return { ok: true, audit };
}

export function postOverchargeDebitNote(
  state: TenantMarginAuditState,
  db: RektrsDatabase,
  auditId: string
): { ok: true; audit: InvoiceRateAuditRecord; journalId: string } | { ok: false; error: string; message: string } {
  const audit = state.rateAudits.find((a) => a.id === auditId);
  if (!audit) return { ok: false, error: 'AUDIT_NOT_FOUND', message: 'Rate audit record not found.' };
  if (audit.status === 'DEBIT_NOTE_POSTED') {
    return { ok: false, error: 'ALREADY_POSTED', message: 'Debit note is already posted for this audit.' };
  }
  if (audit.totalOverchargePaisa <= 0) {
    return { ok: false, error: 'NO_OVERCHARGE', message: 'No overcharge amount to claim on this invoice.' };
  }

  const journalId = `jrn-vdn-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  db.journals.unshift({
    id: journalId,
    ref: audit.auditNumber,
    sourceModule: 'VENDOR_RATE_AUDIT',
    createdAt: new Date().toISOString(),
    description: `Vendor Price-Spike Debit Note ${audit.auditNumber} (${audit.vendorName}, Inv ${audit.invoiceRef})`,
    balanced: true,
    lines: [
      {
        accountCode: '2000',
        accountName: `Accounts Payable — ${audit.vendorName}`,
        debitPaisa: audit.totalOverchargePaisa,
        creditPaisa: 0,
      },
      {
        accountCode: '1200',
        accountName: 'Inventory / Purchase Price Variance Credit',
        debitPaisa: 0,
        creditPaisa: audit.totalOverchargePaisa,
      },
    ],
  });

  audit.status = 'DEBIT_NOTE_POSTED';
  audit.journalId = journalId;
  return { ok: true, audit, journalId };
}

export function computeMenuItemCostPaisa(db: RektrsDatabase, menuItemId: string): number {
  const item = db.catalog.find((m) => m.id === menuItemId);
  if (!item) return 0;
  if (item.recipe && item.recipe.length > 0) {
    const sum = item.recipe.reduce((acc, line) => {
      const ing = db.ingredients.find((i) => i.id === line.ingredientId);
      if (!ing) return acc;
      return acc + Math.round(ing.avgCostPaisa * line.qtyPerUnit);
    }, 0);
    if (sum > 0) return sum;
  }
  // Fallback heuristic when a seeded item has no explicit recipe BOM
  return Math.round(item.pricePaisa * 0.32);
}

export function buildMarginErosionRadar(db: RektrsDatabase): MenuMarginRadarRow[] {
  return db.catalog.map((item) => {
    const estimatedCostPaisa = computeMenuItemCostPaisa(db, item.id);
    const foodCostPct = item.pricePaisa > 0 ? Number(((estimatedCostPaisa / item.pricePaisa) * 100).toFixed(1)) : 100;
    const grossMarginPct = Number((100 - foodCostPct).toFixed(1));
    const status: MenuMarginRadarRow['status'] =
      foodCostPct > 40 ? 'EROSION_CRITICAL' : foodCostPct > 33 ? 'MARGIN_WARNING' : 'HEALTHY';

    return {
      menuItemId: item.id,
      menuItemName: item.name,
      category: item.category,
      pricePaisa: item.pricePaisa,
      estimatedCostPaisa,
      foodCostPct,
      grossMarginPct,
      status,
    };
  });
}

export function simulateMenuRepricing(
  db: RektrsDatabase,
  payload: { menuItemId: string; projectedCostPaisa: number; targetFoodCostPct?: number }
): { ok: true; simulation: RepricingSimulationResult } | { ok: false; error: string; message: string } {
  const item = db.catalog.find((m) => m.id === payload.menuItemId);
  const projectedCostPaisa = Math.round(Number(payload.projectedCostPaisa) || 0);
  const targetFoodCostPct = Math.min(70, Math.max(10, Number(payload.targetFoodCostPct ?? 30) || 30));

  if (!item || projectedCostPaisa <= 0) {
    return {
      ok: false,
      error: 'INVALID_SIMULATION',
      message: 'Valid menuItemId and positive projectedCostPaisa are required.',
    };
  }

  const currentCostPaisa = computeMenuItemCostPaisa(db, item.id);
  const currentFoodCostPct = item.pricePaisa > 0 ? Number(((currentCostPaisa / item.pricePaisa) * 100).toFixed(1)) : 100;
  const projectedFoodCostPct = item.pricePaisa > 0 ? Number(((projectedCostPaisa / item.pricePaisa) * 100).toFixed(1)) : 100;

  // Compute raw target price and round up to nearest Rs 10 (1,000 paisa)
  const rawTargetPaisa = (projectedCostPaisa / targetFoodCostPct) * 100;
  const recommendedPricePaisa = Math.ceil(rawTargetPaisa / 1000) * 1000;
  const priceDeltaPaisa = recommendedPricePaisa - item.pricePaisa;
  const postRepriceMarginPct = Number((100 - (projectedCostPaisa / recommendedPricePaisa) * 100).toFixed(1));

  return {
    ok: true,
    simulation: {
      menuItemId: item.id,
      menuItemName: item.name,
      currentPricePaisa: item.pricePaisa,
      projectedCostPaisa,
      targetFoodCostPct,
      currentFoodCostPct,
      projectedFoodCostPct,
      recommendedPricePaisa,
      priceDeltaPaisa,
      postRepriceMarginPct,
    },
  };
}

export function applyMenuRepricing(
  state: TenantMarginAuditState,
  db: RektrsDatabase,
  payload: { menuItemId: string; newPricePaisa: number; reason?: string; appliedBy: string }
): { ok: true; log: RepricingAuditLog } | { ok: false; error: string; message: string } {
  const item = db.catalog.find((m) => m.id === payload.menuItemId);
  const newPricePaisa = Math.round(Number(payload.newPricePaisa) || 0);
  if (!item || newPricePaisa <= 0) {
    return { ok: false, error: 'INVALID_REPRICE', message: 'Valid menuItemId and positive newPricePaisa are required.' };
  }

  const oldPricePaisa = item.pricePaisa;
  item.pricePaisa = newPricePaisa;

  const log: RepricingAuditLog = {
    id: `rpr-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    menuItemId: item.id,
    menuItemName: item.name,
    oldPricePaisa,
    newPricePaisa,
    reason: String(payload.reason || 'Margin protection re-pricing').trim(),
    appliedBy: payload.appliedBy || 'Owner',
    appliedAt: new Date().toISOString(),
  };

  state.repricingLogs.unshift(log);
  return { ok: true, log };
}
