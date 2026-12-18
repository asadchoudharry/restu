/**
 * Phase 00 — Authoritative Financial Field Source Contracts & Zero-Silent-Zero Validators
 *
 * Governing Contract (00-GOVERNING-CONTRACT.md):
 * - Never use `value || 0`, guessed aliases, blanket COALESCE, or default zero for an unknown required amount.
 * - A missing required value is a typed data-quality failure, not a zero report.
 * - Explicit `0` is valid and preserved.
 * - Optional fields may default only where explicitly documented by domain policy.
 * - Tax absent is an explicit authorized zero rule when tax plugin/config is absent, never a generic fallback.
 */

export type DataQualityErrorCode =
  | 'MISSING_REQUIRED_FINANCIAL_FIELD'
  | 'NULL_REQUIRED_FINANCIAL_FIELD'
  | 'INVALID_FINANCIAL_VALUE'
  | 'NEGATIVE_DISALLOWED_VALUE'
  | 'NON_INTEGER_MINOR_UNIT'
  | 'UNBALANCED_JOURNAL'
  | 'SCOPE_MISMATCH'
  | 'UNSUPPORTED_STATUS_FOR_SETTLED_TOTAL'
  | 'MISSING_COST_BASIS'
  | 'UNCONFIGURED_TAX_MISMATCH'
  | 'PRINT_ACK_UNKNOWN';

export interface DataQualityIssue {
  code: DataQualityErrorCode;
  field: string;
  entityType: string;
  entityId?: string;
  message: string;
  receivedType?: string;
}

export type ValidationResult<T> =
  | { ok: true; value: T; warnings?: string[] }
  | { ok: false; issues: DataQualityIssue[] };

export interface FieldSourceContract {
  family: string;
  logicalName: string;
  sourceFile: string;
  symbol: string;
  jsonPath: string;
  sqlTable: string;
  sqlColumn: string;
  valueType: 'integer_paisa' | 'integer_bps' | 'numeric_qty' | 'integer_count' | 'string_id' | 'iso_timestamp' | 'enum';
  units: string;
  nullable: boolean;
  lifecycleRule: string;
  silentZeroHazard: string;
  sampleSanitizedShape: Record<string, unknown>;
}

/**
 * Authoritative mapping of all 13 logical financial field families from
 * 00-GOVERNING-CONTRACT.md to actual deployed code and PostgreSQL schema.
 */
export const FINANCIAL_FIELD_SOURCE_CONTRACTS: FieldSourceContract[] = [
  {
    family: '1_order_identity_scope',
    logicalName: 'order ID, tenant, branchId, shiftId, business date, status, channel',
    sourceFile: 'src/types/rektrs.ts',
    symbol: 'Order',
    jsonPath: 'db.orders[].{id,shiftId,status,channel,createdAt,paidAt}',
    sqlTable: 'pos_orders',
    sqlColumn: 'id, tenant_id, branch_id, order_number, channel, status, created_at',
    valueType: 'string_id',
    units: 'identifier / enum / ISO-8601',
    nullable: false,
    lifecycleRule: 'Settled sales include PAID, SETTLED_EXTERNAL, HANDED_TO_PARTNER; exclude HELD, FIRED, VOIDED. Session branchId + branchSessionVersion validated server-side.',
    silentZeroHazard: 'Wrong join or missing tenant/branch scope silently excludes all rows.',
    sampleSanitizedShape: { id: 'ord-1001', tenantId: 'tenant-sample', branchId: 'main', shiftId: 'shift-1', status: 'PAID', channel: 'DINE_IN', createdAt: '2026-12-18T10:00:00.000Z' },
  },
  {
    family: '2_order_line_amounts',
    logicalName: 'line quantity, unit price, modifier amount, line discount, order discount',
    sourceFile: 'src/types/rektrs.ts',
    symbol: 'OrderItem / CartLineModifier / Order',
    jsonPath: 'db.orders[].items[].{qty,unitPricePaisa,discountPaisa,modifiers[].pricePaisa}; db.orders[].discountPaisa',
    sqlTable: 'pos_order_items',
    sqlColumn: 'qty (NUMERIC(12,3) via mig 032), unit_price_paisa, line_total_paisa, modifiers_json',
    valueType: 'integer_paisa',
    units: 'paisa (1 PKR = 100 paisa) & decimal qty',
    nullable: false,
    lifecycleRule: 'Extended line gross = round(qty * (unitPricePaisa + sum(modifiers.pricePaisa))) - line.discountPaisa. Order-level discountPaisa is distinct from line discount; never double count.',
    silentZeroHazard: 'Conflating unitPricePaisa with extended total or double-counting line + order discount.',
    sampleSanitizedShape: { lineId: 'ln-1', qty: 2, unitPricePaisa: 50000, discountPaisa: 0, modifiers: [{ optionId: 'mod-1', pricePaisa: 0 }] },
  },
  {
    family: '3_order_totals_service_tax',
    logicalName: 'subtotal, net sales, service charge, tax amount, gross payable, rounding',
    sourceFile: 'server.ts & src/utils/service-charge.ts & src/utils/money.ts',
    symbol: 'Order.{subtotalPaisa,discountPaisa,serviceChargePaisa,taxPaisa,totalPaisa}',
    jsonPath: 'db.orders[].{subtotalPaisa,discountPaisa,serviceChargePaisa,taxPaisa,totalPaisa}',
    sqlTable: 'pos_orders',
    sqlColumn: 'subtotal_paisa, discount_paisa, service_charge_paisa, tax_paisa, total_paisa',
    valueType: 'integer_paisa',
    units: 'paisa',
    nullable: false,
    lifecycleRule: 'Service charge (10% dine-in default) is applied server-side on (subtotal - discount). Persisted order snapshot is authoritative. Tax is 0 only when tax plugin is absent or explicitly configured 0.',
    silentZeroHazard: 'Browser-side recalculation or silently defaulting missing subtotalPaisa/totalPaisa to 0.',
    sampleSanitizedShape: { subtotalPaisa: 100000, discountPaisa: 10000, serviceChargePaisa: 9000, taxPaisa: 0, totalPaisa: 99000 },
  },
  {
    family: '4_tenders_and_change',
    logicalName: 'tender amount, applied amount, received cash, change, tender method/status',
    sourceFile: 'src/types/rektrs.ts & server.ts',
    symbol: 'TenderLine / Order.changeDuePaisa',
    jsonPath: 'db.orders[].tenders[].{id,method,amountPaisa,status}; db.orders[].changeDuePaisa',
    sqlTable: 'pos_payments',
    sqlColumn: 'id, order_id, method, amount_paisa, status',
    valueType: 'integer_paisa',
    units: 'paisa',
    nullable: false,
    lifecycleRule: 'Cash applied = max(0, cashReceived - changeDuePaisa). Exclude FAILED/PENDING/VOIDED tenders from settled totals.',
    silentZeroHazard: 'Counting gross cash received (1000) instead of applied cash (500) after change (500).',
    sampleSanitizedShape: { id: 't-1', method: 'CASH', amountPaisa: 100000, changeDuePaisa: 50000, appliedPaisa: 50000, status: 'CAPTURED' },
  },
  {
    family: '5_refunds_and_voids',
    logicalName: 'refund amount, void amount, refund tender, reversal status',
    sourceFile: 'server.ts (/api/v1/orders/:id/refund, /void)',
    symbol: 'Order.{status,refundedTotalPaisa,refundedLineQuantities,voidReasonCode}',
    jsonPath: 'db.orders[].{status,refundedTotalPaisa,refundReason,refundedAt,voidReasonCode}',
    sqlTable: 'pos_orders',
    sqlColumn: 'status (REFUNDED/VOIDED), metadata JSONB',
    valueType: 'integer_paisa',
    units: 'paisa',
    nullable: true,
    lifecycleRule: 'Void is pre-settlement or full cancellation, not automatically a cash refund. Partial refunds keep order status PAID with refundedTotalPaisa > 0; full refunds set status REFUNDED.',
    silentZeroHazard: 'Ignoring refundedTotalPaisa on PAID orders or conflating VOIDED with cash outflow.',
    sampleSanitizedShape: { status: 'PAID', totalPaisa: 99000, refundedTotalPaisa: 5000, refundMethod: 'CASH' },
  },
  {
    family: '6_shift_cash_movements',
    logicalName: 'float, denomination value/count, paid-in/out, safe drop, handover',
    sourceFile: 'src/types/rektrs.ts & server.ts',
    symbol: 'ShiftState / CashEvent / ZReportSnapshot',
    jsonPath: 'db.currentShift.{openingFloatPaisa,openingDenominations,cashEvents[]}; db.zReports[].{cashDropPaisa,retainedFloatPaisa,cashHandover}',
    sqlTable: 'shift_reconciliation_records / tenant_state_snapshots',
    sqlColumn: 'opening_float_paisa, amount_paisa (JSONB + mig 033)',
    valueType: 'integer_paisa',
    units: 'paisa',
    nullable: false,
    lifecycleRule: 'Opening float defaults to 0. Expected drawer = opening + cashApplied - cashRefunds + payIn - payOut - safeDrops. Handover is post-count disposition, never revenue.',
    silentZeroHazard: 'Counting handover twice or conflating cash movements with sales revenue.',
    sampleSanitizedShape: { openingFloatPaisa: 0, payInPaisa: 10000, payOutPaisa: 2000, safeDropPaisa: 20000, expectedCashPaisa: 33000 },
  },
  {
    family: '7_aggregator_settlement',
    logicalName: 'provider gross, commission, withholding, settlement net, settlement date',
    sourceFile: 'src/types/rektrs.ts & server/services/aggregator-hub.ts',
    symbol: 'AggregatorPayoutLine / AggregatorPayoutBatch / AggregatorOrderMeta',
    jsonPath: 'db.aggregatorPayoutBatches[].lines[].{grossPaisa,commissionPaisa,taxWithheldPaisa,netPayoutPaisa}',
    sqlTable: 'aggregator_payout_batches / shift_reconciliation_records',
    sqlColumn: 'gross_paisa, commission_paisa, net_settlement_paisa',
    valueType: 'integer_paisa',
    units: 'paisa',
    nullable: false,
    lifecycleRule: 'Distinguish Foodpanda sale (gross 100), receivable (100), commission (15), and bank settlement (85). Settlement clears receivable 1205, never records new sales.',
    silentZeroHazard: 'Counting aggregator bank payout as new revenue or including Foodpanda in drawer cash.',
    sampleSanitizedShape: { provider: 'FOODPANDA', grossPaisa: 10000, commissionPaisa: 1500, withholdingPaisa: 0, netSettlementPaisa: 8500 },
  },
  {
    family: '8_inventory_recipe_valuation',
    logicalName: 'recipe quantity, yield, UOM conversion, stock movement quantity, unit cost',
    sourceFile: 'src/lib/recipe-costing.ts & src/types/rektrs.ts',
    symbol: 'Ingredient / RecipeComponent / StockLog',
    jsonPath: 'db.ingredients[].{stockQty,unit,avgCostPaisa,defaultYieldPct}; db.stockLogs[].{qtyDelta,costPaisa}',
    sqlTable: 'inventory_batches / stock_movements',
    sqlColumn: 'qty_delta, unit_cost_paisa, avg_cost_paisa',
    valueType: 'integer_paisa',
    units: 'paisa per base UOM & numeric qty',
    nullable: false,
    lifecycleRule: 'Missing unit cost is unknown (MISSING_COST_BASIS), not 0. Use governing historical weighted-average / FEFO valuation.',
    silentZeroHazard: 'Defaulting missing avgCostPaisa to 0, understating COGS and inflating margin.',
    sampleSanitizedShape: { ingredientId: 'ing-1', stockQty: 10, unit: 'kg', avgCostPaisa: 40000, yieldPct: 100 },
  },
  {
    family: '9_procurement_ap',
    logicalName: 'PO quantity, received quantity, invoice amount, AP balance',
    sourceFile: 'server/services/procurement-ap-engine.ts',
    symbol: 'PurchaseOrder / GoodsReceipt / SupplierInvoice',
    jsonPath: 'procurementState.{purchaseOrders[],grns[],invoices[],payments[]}',
    sqlTable: 'durable_module_state (procurement-ap)',
    sqlColumn: 'state_json',
    valueType: 'integer_paisa',
    units: 'paisa & numeric qty',
    nullable: false,
    lifecycleRule: 'PO ordered qty is commitment only, not stock receipt or posted AP liability. AP balance = posted invoices - posted supplier payments.',
    silentZeroHazard: 'Treating open PO value as posted accounts payable or inventory on hand.',
    sampleSanitizedShape: { orderedQty: 10, receivedQty: 6, unitPricePaisa: 10000, postedInvoicePaisa: 60000, paidPaisa: 20000, apBalancePaisa: 40000 },
  },
  {
    family: '10_hr_payroll',
    logicalName: 'salary, hours, overtime, payroll posted amount',
    sourceFile: 'src/types/rektrs.ts & server/services/hr-payroll-engine.ts',
    symbol: 'StaffMember / PayrollRun',
    jsonPath: 'db.staff[].{baseSalaryPaisa,overtimePaisa,dailyRatePaisa}; hrPayrollState.runs[]',
    sqlTable: 'durable_module_state (hr-payroll)',
    sqlColumn: 'state_json',
    valueType: 'integer_paisa',
    units: 'paisa & numeric hours',
    nullable: false,
    lifecycleRule: 'Restricted strictly to OWNER/HR/ACCOUNTANT/PLATFORM_ADMIN (stripped from cashier/operational payloads). Distinguish accrued vs disbursed payroll.',
    silentZeroHazard: 'Leaking salary fields to cashiers or mixing unpaid accrual with cash disbursement.',
    sampleSanitizedShape: { staffId: 'stf-1', regularHours: 8, hourlyRatePaisa: 10000, overtimeHours: 2, overtimeRatePaisa: 15000, accruedPaisa: 110000, paidPaisa: 0 },
  },
  {
    family: '11_general_ledger_journals',
    logicalName: 'journal debit/credit, account ID, currency, posting status',
    sourceFile: 'src/types/rektrs.ts & server/services/accounting-gl-engine.ts',
    symbol: 'JournalEntry / JournalLine / GlEntry',
    jsonPath: 'db.journals[].{id,balanced,lines[].{accountCode,debitPaisa,creditPaisa}}; glState.entries[].{status,totalDebitPaisa,totalCreditPaisa}',
    sqlTable: 'accounting_journals / accounting_journal_lines',
    sqlColumn: 'account_code, debit_paisa, credit_paisa, status',
    valueType: 'integer_paisa',
    units: 'paisa (single currency per entry)',
    nullable: false,
    lifecycleRule: 'Only POSTED entries count in ledger totals. Sum(debitPaisa) must equal Sum(creditPaisa) per currency.',
    silentZeroHazard: 'Including DRAFT/FAILED entries in trial balance or allowing unbalanced journals.',
    sampleSanitizedShape: { id: 'jrn-1', status: 'POSTED', currency: 'PKR', lines: [{ accountCode: '1001', debitPaisa: 99000, creditPaisa: 0 }, { accountCode: '4001', debitPaisa: 0, creditPaisa: 90000 }, { accountCode: '2150', debitPaisa: 0, creditPaisa: 9000 }] },
  },
  {
    family: '12_customer_loyalty_coupons',
    logicalName: 'customer ID, points, redemption, coupon discount',
    sourceFile: 'src/types/rektrs.ts & server/services/loyalty-and-ordering.ts & server/services/coupon-service.ts',
    symbol: 'Customer / LoyaltyLedger / Coupon',
    jsonPath: 'db.customers[].{id,loyaltyPoints,currentDuePaisa}; db.orders[].loyaltyRedeemedPaisa',
    sqlTable: 'durable_module_state (loyalty-ordering)',
    sqlColumn: 'state_json',
    valueType: 'integer_count',
    units: 'points (NOT currency) & paisa for redemption value',
    nullable: false,
    lifecycleRule: 'Loyalty points are non-monetary units; track earned - redeemed separately from PKR. Enforce single redemption per coupon/idempotency key.',
    silentZeroHazard: 'Summing loyalty points directly with PKR amounts or allowing duplicate redemption.',
    sampleSanitizedShape: { customerId: 'cust-1', pointsEarned: 100, pointsRedeemed: 30, netPoints: 70, couponDiscountPaisa: 10000 },
  },
  {
    family: '13_printer_jobs_and_acks',
    logicalName: 'printer job ID, receipt revision, copies, device ID, acknowledgement',
    sourceFile: 'src/types/rektrs.ts & src/lib/hardware-hub.ts',
    symbol: 'PrintSpoolJob / KotPrintJob',
    jsonPath: 'spoolerJobs[].{id,orderId,copyNumber,deviceId,status,acknowledgedAt}',
    sqlTable: 'print_spool_jobs',
    sqlColumn: 'id, device_id, status, copies, acknowledged_at',
    valueType: 'string_id',
    units: 'job metadata & explicit acknowledgement state',
    nullable: false,
    lifecycleRule: 'Distinguish job ACCEPTED/QUEUED from physical ACKED output. Missing ack status is UNKNOWN, never inferred success. USB/COM for bill/Z; Bluetooth JP80M_A6CF only for KOT.',
    silentZeroHazard: 'Inferring physical print success when acknowledgement is missing or cross-falling back printers.',
    sampleSanitizedShape: { jobId: 'pj-1', documentType: 'Z_REPORT', revision: 1, copies: 1, deviceId: 'USB-POS-01', status: 'ACKED' },
  },
];

/**
 * Strictly extracts a required integer minor-unit (paisa) amount.
 * NEVER substitutes 0 for undefined, null, NaN, empty string, or malformed values.
 * Explicit 0 returns { ok: true, value: 0 }.
 */
export function extractRequiredMoneyPaisa(
  raw: unknown,
  field: string,
  entityType: string,
  options?: { allowNegative?: boolean; allowNumericString?: boolean; entityId?: string }
): ValidationResult<number> {
  const allowNegative = options?.allowNegative ?? false;
  const allowNumericString = options?.allowNumericString ?? false;
  const entityId = options?.entityId;

  if (raw === undefined) {
    return {
      ok: false,
      issues: [{
        code: 'MISSING_REQUIRED_FINANCIAL_FIELD',
        field,
        entityType,
        entityId,
        message: `Required financial field "${field}" is missing on ${entityType}.`,
        receivedType: 'undefined',
      }],
    };
  }
  if (raw === null) {
    return {
      ok: false,
      issues: [{
        code: 'NULL_REQUIRED_FINANCIAL_FIELD',
        field,
        entityType,
        entityId,
        message: `Required financial field "${field}" is null on ${entityType}.`,
        receivedType: 'null',
      }],
    };
  }

  let parsed: number;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      return {
        ok: false,
        issues: [{
          code: 'INVALID_FINANCIAL_VALUE',
          field,
          entityType,
          entityId,
          message: `Financial field "${field}" is non-finite (${String(raw)}).`,
          receivedType: 'number',
        }],
      };
    }
    parsed = raw;
  } else if (typeof raw === 'string' && allowNumericString) {
    const trimmed = raw.trim();
    if (!/^-?\d+$/.test(trimmed)) {
      return {
        ok: false,
        issues: [{
          code: 'INVALID_FINANCIAL_VALUE',
          field,
          entityType,
          entityId,
          message: `Financial numeric string "${field}" is malformed ("${raw}").`,
          receivedType: 'string',
        }],
      };
    }
    parsed = Number(trimmed);
  } else {
    return {
      ok: false,
      issues: [{
        code: 'INVALID_FINANCIAL_VALUE',
        field,
        entityType,
        entityId,
        message: `Financial field "${field}" has unsupported type ${typeof raw}.`,
        receivedType: typeof raw,
      }],
    };
  }

  if (!Number.isInteger(parsed)) {
    return {
      ok: false,
      issues: [{
        code: 'NON_INTEGER_MINOR_UNIT',
        field,
        entityType,
        entityId,
        message: `Financial field "${field}" must be an integer minor unit (paisa), received ${parsed}.`,
        receivedType: typeof raw,
      }],
    };
  }

  if (!allowNegative && parsed < 0) {
    return {
      ok: false,
      issues: [{
        code: 'NEGATIVE_DISALLOWED_VALUE',
        field,
        entityType,
        entityId,
        message: `Financial field "${field}" cannot be negative (${parsed}).`,
        receivedType: typeof raw,
      }],
    };
  }

  return { ok: true, value: parsed };
}

/**
 * Extracts an explicitly documented optional minor-unit field (e.g. legacy JSONB
 * orders created before `serviceChargePaisa` or `refundedTotalPaisa` existed).
 * If present (not undefined), it MUST still be valid (null/malformed still fails!).
 */
export function extractOptionalMoneyPaisa(
  raw: unknown,
  field: string,
  entityType: string,
  documentedDefault: number,
  options?: { allowNegative?: boolean; allowNumericString?: boolean; entityId?: string }
): ValidationResult<number> {
  if (raw === undefined) {
    return { ok: true, value: documentedDefault };
  }
  return extractRequiredMoneyPaisa(raw, field, entityType, options);
}

/**
 * Tax-specific extraction obeying the Tax-Absent Authorized Zero Rule:
 * - When taxPluginConfigured is false: tax MUST be 0 (missing or 0 -> 0; nonzero fails UNCONFIGURED_TAX_MISMATCH).
 * - When taxPluginConfigured is true: taxPaisa is REQUIRED (missing/null fails, explicit 0 is valid configured-zero).
 */
export function extractTaxAmountPaisa(
  raw: unknown,
  taxPluginConfigured: boolean,
  entityId?: string
): ValidationResult<{ taxPaisa: number; taxAbsentAuthorized: boolean }> {
  if (!taxPluginConfigured) {
    if (raw === undefined || raw === 0) {
      return { ok: true, value: { taxPaisa: 0, taxAbsentAuthorized: true } };
    }
    const parsed = extractRequiredMoneyPaisa(raw, 'taxPaisa', 'Order', { entityId });
    if (!parsed.ok) return parsed;
    if (parsed.value !== 0) {
      return {
        ok: false,
        issues: [{
          code: 'UNCONFIGURED_TAX_MISMATCH',
          field: 'taxPaisa',
          entityType: 'Order',
          entityId,
          message: `Tax amount (${parsed.value}) present on order while fiscal tax plugin is unconfigured.`,
        }],
      };
    }
    return { ok: true, value: { taxPaisa: 0, taxAbsentAuthorized: true } };
  }

  const req = extractRequiredMoneyPaisa(raw, 'taxPaisa', 'Order', { entityId });
  if (!req.ok) return req;
  return { ok: true, value: { taxPaisa: req.value, taxAbsentAuthorized: false } };
}

export interface ValidatedOrderFinancials {
  orderId: string;
  shiftId: string;
  subtotalPaisa: number;
  discountPaisa: number;
  serviceChargePaisa: number;
  taxPaisa: number;
  totalPaisa: number;
  changeDuePaisa: number;
  refundedTotalPaisa: number;
  appliedCashPaisa: number;
  nonCashAppliedPaisa: number;
}

/**
 * Validates a real-shape Order snapshot across families 1–5 without silent zeros.
 */
export function validateOrderFinancialSnapshot(
  rawOrder: Record<string, unknown>,
  options?: { taxPluginConfigured?: boolean; allowNumericString?: boolean; legacySchemaVersion?: number }
): ValidationResult<ValidatedOrderFinancials> {
  const issues: DataQualityIssue[] = [];
  const entityId = typeof rawOrder.id === 'string' ? rawOrder.id : undefined;
  const allowNumericString = options?.allowNumericString ?? false;
  const taxConfigured = options?.taxPluginConfigured ?? false;

  if (!entityId || !entityId.trim()) {
    issues.push({ code: 'SCOPE_MISMATCH', field: 'id', entityType: 'Order', message: 'Order id is required.' });
  }
  const shiftId = typeof rawOrder.shiftId === 'string' ? rawOrder.shiftId.trim() : '';
  if (!shiftId) {
    issues.push({ code: 'SCOPE_MISMATCH', field: 'shiftId', entityType: 'Order', entityId, message: 'Order shiftId is required.' });
  }

  const sub = extractRequiredMoneyPaisa(rawOrder.subtotalPaisa, 'subtotalPaisa', 'Order', { entityId, allowNumericString });
  const disc = extractRequiredMoneyPaisa(rawOrder.discountPaisa, 'discountPaisa', 'Order', { entityId, allowNumericString });
  const svc = extractOptionalMoneyPaisa(rawOrder.serviceChargePaisa, 'serviceChargePaisa', 'Order', 0, { entityId, allowNumericString });
  const tax = extractTaxAmountPaisa(rawOrder.taxPaisa, taxConfigured, entityId);
  const tot = extractRequiredMoneyPaisa(rawOrder.totalPaisa, 'totalPaisa', 'Order', { entityId, allowNumericString });
  const chg = extractOptionalMoneyPaisa(rawOrder.changeDuePaisa, 'changeDuePaisa', 'Order', 0, { entityId, allowNumericString });
  const rfd = extractOptionalMoneyPaisa(rawOrder.refundedTotalPaisa, 'refundedTotalPaisa', 'Order', 0, { entityId, allowNumericString });

  for (const r of [sub, disc, svc, tax, tot, chg, rfd]) {
    if (!r.ok) issues.push(...r.issues);
  }

  // Validate nested items & modifiers
  if (Array.isArray(rawOrder.items)) {
    rawOrder.items.forEach((item: any, idx: number) => {
      if (!item || typeof item !== 'object') {
        issues.push({ code: 'INVALID_FINANCIAL_VALUE', field: `items[${idx}]`, entityType: 'OrderItem', entityId, message: 'Order item must be an object.' });
        return;
      }
      if (typeof item.qty !== 'number' || !Number.isFinite(item.qty) || item.qty <= 0) {
        issues.push({ code: 'INVALID_FINANCIAL_VALUE', field: `items[${idx}].qty`, entityType: 'OrderItem', entityId, message: 'OrderItem qty must be a positive number.' });
      }
      const up = extractRequiredMoneyPaisa(item.unitPricePaisa, `items[${idx}].unitPricePaisa`, 'OrderItem', { entityId, allowNumericString });
      if (!up.ok) issues.push(...up.issues);
      const ld = extractOptionalMoneyPaisa(item.discountPaisa, `items[${idx}].discountPaisa`, 'OrderItem', 0, { entityId, allowNumericString });
      if (!ld.ok) issues.push(...ld.issues);
      if (Array.isArray(item.modifiers)) {
        item.modifiers.forEach((mod: any, mIdx: number) => {
          const mp = extractRequiredMoneyPaisa(mod?.pricePaisa, `items[${idx}].modifiers[${mIdx}].pricePaisa`, 'CartLineModifier', { entityId, allowNumericString });
          if (!mp.ok) issues.push(...mp.issues);
        });
      }
    });
  }

  // Validate nested tenders (family 4: exclude FAILED/PENDING, compute applied cash = received - change)
  let rawCashReceived = 0;
  let nonCashApplied = 0;
  if (Array.isArray(rawOrder.tenders)) {
    rawOrder.tenders.forEach((t: any, idx: number) => {
      if (!t || typeof t !== 'object') {
        issues.push({ code: 'INVALID_FINANCIAL_VALUE', field: `tenders[${idx}]`, entityType: 'TenderLine', entityId, message: 'Tender must be an object.' });
        return;
      }
      const status = typeof t.status === 'string' ? t.status.toUpperCase() : 'CAPTURED';
      if (status === 'FAILED' || status === 'PENDING' || status === 'VOIDED') {
        return; // Excluded from settled totals per Family 4 rule
      }
      const amt = extractRequiredMoneyPaisa(t.amountPaisa, `tenders[${idx}].amountPaisa`, 'TenderLine', { entityId, allowNumericString });
      if (!amt.ok) {
        issues.push(...amt.issues);
        return;
      }
      if (t.method === 'CASH') {
        rawCashReceived += amt.value;
      } else {
        nonCashApplied += amt.value;
      }
    });
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  const changeVal = (chg as { ok: true; value: number }).value;
  const appliedCashPaisa = Math.max(0, rawCashReceived - changeVal);

  return {
    ok: true,
    value: {
      orderId: entityId!,
      shiftId,
      subtotalPaisa: (sub as { ok: true; value: number }).value,
      discountPaisa: (disc as { ok: true; value: number }).value,
      serviceChargePaisa: (svc as { ok: true; value: number }).value,
      taxPaisa: (tax as { ok: true; value: { taxPaisa: number } }).value.taxPaisa,
      totalPaisa: (tot as { ok: true; value: number }).value,
      changeDuePaisa: changeVal,
      refundedTotalPaisa: (rfd as { ok: true; value: number }).value,
      appliedCashPaisa,
      nonCashAppliedPaisa: nonCashApplied,
    },
  };
}

/** Family 7: Aggregator settlement validation (gross, commission, withholding, net). */
export function validateAggregatorSettlement(raw: Record<string, unknown>): ValidationResult<{
  grossPaisa: number;
  commissionPaisa: number;
  withholdingPaisa: number;
  netSettlementPaisa: number;
}> {
  const issues: DataQualityIssue[] = [];
  const gross = extractRequiredMoneyPaisa(raw.grossPaisa, 'grossPaisa', 'AggregatorSettlement');
  const comm = extractRequiredMoneyPaisa(raw.commissionPaisa, 'commissionPaisa', 'AggregatorSettlement');
  const wh = extractOptionalMoneyPaisa(raw.withholdingPaisa, 'withholdingPaisa', 'AggregatorSettlement', 0);
  const net = extractRequiredMoneyPaisa(raw.netSettlementPaisa, 'netSettlementPaisa', 'AggregatorSettlement');
  for (const r of [gross, comm, wh, net]) if (!r.ok) issues.push(...r.issues);
  if (issues.length > 0) return { ok: false, issues };
  const g = (gross as { ok: true; value: number }).value;
  const c = (comm as { ok: true; value: number }).value;
  const w = (wh as { ok: true; value: number }).value;
  const n = (net as { ok: true; value: number }).value;
  if (g - c - w !== n) {
    return {
      ok: false,
      issues: [{
        code: 'INVALID_FINANCIAL_VALUE',
        field: 'netSettlementPaisa',
        entityType: 'AggregatorSettlement',
        message: `Settlement mismatch: gross (${g}) - commission (${c}) - withholding (${w}) !== net (${n}).`,
      }],
    };
  }
  return { ok: true, value: { grossPaisa: g, commissionPaisa: c, withholdingPaisa: w, netSettlementPaisa: n } };
}

/** Family 8: Inventory/recipe valuation — missing unit cost is MISSING_COST_BASIS, never 0. */
export function validateInventoryValuation(raw: Record<string, unknown>): ValidationResult<{
  stockQty: number;
  avgCostPaisa: number;
  valuationPaisa: number;
}> {
  const issues: DataQualityIssue[] = [];
  if (typeof raw.stockQty !== 'number' || !Number.isFinite(raw.stockQty)) {
    issues.push({ code: 'INVALID_FINANCIAL_VALUE', field: 'stockQty', entityType: 'Ingredient', message: 'stockQty must be a finite number.' });
  }
  if (raw.avgCostPaisa === undefined || raw.avgCostPaisa === null) {
    issues.push({ code: 'MISSING_COST_BASIS', field: 'avgCostPaisa', entityType: 'Ingredient', message: 'Missing unit cost (avgCostPaisa) is unknown, not zero.' });
  } else {
    const c = extractRequiredMoneyPaisa(raw.avgCostPaisa, 'avgCostPaisa', 'Ingredient');
    if (!c.ok) issues.push(...c.issues);
  }
  if (issues.length > 0) return { ok: false, issues };
  const stockQty = raw.stockQty as number;
  const avgCostPaisa = raw.avgCostPaisa as number;
  return { ok: true, value: { stockQty, avgCostPaisa, valuationPaisa: Math.round(stockQty * avgCostPaisa) } };
}

/** Family 9: Procurement & AP — distinguish PO commitment vs received vs posted AP balance. */
export function validateProcurementAp(raw: Record<string, unknown>): ValidationResult<{
  openQty: number;
  openPoValuePaisa: number;
  apBalancePaisa: number;
}> {
  const issues: DataQualityIssue[] = [];
  if (typeof raw.orderedQty !== 'number' || !Number.isFinite(raw.orderedQty) || raw.orderedQty < 0) {
    issues.push({ code: 'INVALID_FINANCIAL_VALUE', field: 'orderedQty', entityType: 'PurchaseOrder', message: 'orderedQty must be a non-negative number.' });
  }
  if (typeof raw.receivedQty !== 'number' || !Number.isFinite(raw.receivedQty) || raw.receivedQty < 0) {
    issues.push({ code: 'INVALID_FINANCIAL_VALUE', field: 'receivedQty', entityType: 'PurchaseOrder', message: 'receivedQty must be a non-negative number.' });
  }
  const unitPrice = extractRequiredMoneyPaisa(raw.unitPricePaisa, 'unitPricePaisa', 'PurchaseOrder');
  const inv = extractRequiredMoneyPaisa(raw.postedInvoicePaisa, 'postedInvoicePaisa', 'SupplierInvoice');
  const paid = extractRequiredMoneyPaisa(raw.paidPaisa, 'paidPaisa', 'SupplierPayment');
  for (const r of [unitPrice, inv, paid]) if (!r.ok) issues.push(...r.issues);
  if (issues.length > 0) return { ok: false, issues };
  const openQty = Math.max(0, (raw.orderedQty as number) - (raw.receivedQty as number));
  const openPoValuePaisa = Math.round(openQty * (unitPrice as { ok: true; value: number }).value);
  const apBalancePaisa = (inv as { ok: true; value: number }).value - (paid as { ok: true; value: number }).value;
  return { ok: true, value: { openQty, openPoValuePaisa, apBalancePaisa } };
}

/** Family 10: HR/Payroll — strict validation and restricted access check. */
export function validatePayrollRecord(raw: Record<string, unknown>, actorRole: string): ValidationResult<{
  accruedPaisa: number;
  paidPaisa: number;
}> {
  const allowed = ['OWNER', 'ACCOUNTANT', 'PLATFORM_ADMIN', 'HR'].includes(actorRole.toUpperCase());
  if (!allowed) {
    return {
      ok: false,
      issues: [{
        code: 'SCOPE_MISMATCH',
        field: 'actorRole',
        entityType: 'PayrollRecord',
        message: `Role "${actorRole}" is not authorized to access payroll/salary data.`,
      }],
    };
  }
  const issues: DataQualityIssue[] = [];
  const accrued = extractRequiredMoneyPaisa(raw.accruedPaisa, 'accruedPaisa', 'PayrollRecord');
  const paid = extractRequiredMoneyPaisa(raw.paidPaisa, 'paidPaisa', 'PayrollRecord');
  for (const r of [accrued, paid]) if (!r.ok) issues.push(...r.issues);
  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    value: {
      accruedPaisa: (accrued as { ok: true; value: number }).value,
      paidPaisa: (paid as { ok: true; value: number }).value,
    },
  };
}

/** Family 11: Journal balance — only POSTED entries count; Dr must equal Cr per currency. */
export function validateJournalEntryBalance(raw: Record<string, unknown>): ValidationResult<{
  totalDebitPaisa: number;
  totalCreditPaisa: number;
  currency: string;
}> {
  const issues: DataQualityIssue[] = [];
  const status = typeof raw.status === 'string' ? raw.status.toUpperCase() : 'POSTED';
  if (status !== 'POSTED') {
    return {
      ok: false,
      issues: [{
        code: 'UNSUPPORTED_STATUS_FOR_SETTLED_TOTAL',
        field: 'status',
        entityType: 'JournalEntry',
        message: `Only POSTED journal entries may be included in ledger totals (received "${status}").`,
      }],
    };
  }
  const currency = typeof raw.currency === 'string' && raw.currency.trim() ? raw.currency.trim() : 'PKR';
  if (!Array.isArray(raw.lines) || raw.lines.length === 0) {
    return {
      ok: false,
      issues: [{ code: 'MISSING_REQUIRED_FINANCIAL_FIELD', field: 'lines', entityType: 'JournalEntry', message: 'Journal entry must contain lines.' }],
    };
  }
  let dr = 0;
  let cr = 0;
  raw.lines.forEach((line: any, idx: number) => {
    const d = extractRequiredMoneyPaisa(line?.debitPaisa, `lines[${idx}].debitPaisa`, 'JournalLine');
    const c = extractRequiredMoneyPaisa(line?.creditPaisa, `lines[${idx}].creditPaisa`, 'JournalLine');
    if (!d.ok) issues.push(...d.issues); else dr += d.value;
    if (!c.ok) issues.push(...c.issues); else cr += c.value;
  });
  if (issues.length > 0) return { ok: false, issues };
  if (dr !== cr) {
    return {
      ok: false,
      issues: [{
        code: 'UNBALANCED_JOURNAL',
        field: 'lines',
        entityType: 'JournalEntry',
        message: `Unbalanced journal in ${currency}: debit (${dr}) !== credit (${cr}).`,
      }],
    };
  }
  return { ok: true, value: { totalDebitPaisa: dr, totalCreditPaisa: cr, currency } };
}

/** Family 12: Loyalty points (non-monetary integer units) & coupon discount. */
export function validateLoyaltyRecord(raw: Record<string, unknown>): ValidationResult<{
  netPoints: number;
  couponDiscountPaisa: number;
}> {
  const issues: DataQualityIssue[] = [];
  const earned = extractRequiredMoneyPaisa(raw.pointsEarned, 'pointsEarned', 'LoyaltyAccount');
  const redeemed = extractRequiredMoneyPaisa(raw.pointsRedeemed, 'pointsRedeemed', 'LoyaltyAccount');
  const coupon = extractOptionalMoneyPaisa(raw.couponDiscountPaisa, 'couponDiscountPaisa', 'LoyaltyAccount', 0);
  for (const r of [earned, redeemed, coupon]) if (!r.ok) issues.push(...r.issues);
  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    value: {
      netPoints: (earned as { ok: true; value: number }).value - (redeemed as { ok: true; value: number }).value,
      couponDiscountPaisa: (coupon as { ok: true; value: number }).value,
    },
  };
}

/** Family 13: Printer job acknowledgement — missing status is UNKNOWN, never inferred success. */
export function validatePrinterJobAck(raw: Record<string, unknown>): ValidationResult<{
  jobId: string;
  physicalConfirmed: boolean;
  state: 'ACKED' | 'QUEUED' | 'FAILED' | 'UNKNOWN';
}> {
  const jobId = typeof raw.jobId === 'string' && raw.jobId.trim() ? raw.jobId.trim() : '';
  if (!jobId) {
    return {
      ok: false,
      issues: [{ code: 'MISSING_REQUIRED_FINANCIAL_FIELD', field: 'jobId', entityType: 'PrintJob', message: 'jobId is required.' }],
    };
  }
  const status = typeof raw.status === 'string' ? raw.status.toUpperCase() : '';
  if (!status || status === 'UNKNOWN') {
    return {
      ok: false,
      issues: [{ code: 'PRINT_ACK_UNKNOWN', field: 'status', entityType: 'PrintJob', entityId: jobId, message: 'Missing or UNKNOWN printer acknowledgement must never be inferred as success.' }],
    };
  }
  if (status === 'ACKED') return { ok: true, value: { jobId, physicalConfirmed: true, state: 'ACKED' } };
  if (status === 'QUEUED' || status === 'ACCEPTED') return { ok: true, value: { jobId, physicalConfirmed: false, state: 'QUEUED' } };
  if (status === 'FAILED') return { ok: true, value: { jobId, physicalConfirmed: false, state: 'FAILED' } };
  return {
    ok: false,
    issues: [{ code: 'PRINT_ACK_UNKNOWN', field: 'status', entityType: 'PrintJob', entityId: jobId, message: `Unrecognized print status "${status}" treated as UNKNOWN.` }],
  };
}
