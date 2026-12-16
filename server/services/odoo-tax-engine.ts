export type OdooTaxScope = 'SALES' | 'PURCHASE' | 'BOTH';
export type OdooTaxComputation = 'PERCENTAGE' | 'FIXED_PAISA';

export interface OdooTaxRule {
  id: string;
  code: string;
  name: string;
  scope: OdooTaxScope;
  computation: OdooTaxComputation;
  /** Basis points (e.g. 1600 = 16.00%, 1800 = 18.00%, 450 = 4.50%) */
  rateBps: number;
  fixedAmountPaisa?: number;
  /** True = tax is already included in item price (Odoo "Included in Price"); False = added on top */
  priceIncluded: boolean;
  channels: Array<'ALL' | 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY'>;
  paymentModes: Array<'ALL' | 'CASH' | 'DIGITAL'>;
  glAccountCode: string;
  active: boolean;
  description?: string;
}

export interface OdooTaxLedgerEntry {
  id: string;
  date: string;
  direction: 'SALES_OUTPUT' | 'PURCHASE_INPUT';
  taxRuleId: string;
  taxRuleCode: string;
  taxRuleName: string;
  refId: string;
  partyName: string;
  taxableBasePaisa: number;
  taxAmountPaisa: number;
  grossTotalPaisa: number;
  glAccountCode: string;
}

export const DEFAULT_ODOO_TAX_RULES: OdooTaxRule[] = [
  {
    id: 'tax-sell-pra-cash-16',
    code: 'PRA-SELL-16',
    name: 'Sales GST 16% (Cash / Standard)',
    scope: 'SALES',
    computation: 'PERCENTAGE',
    rateBps: 1600,
    priceIncluded: false,
    channels: ['ALL'],
    paymentModes: ['CASH'],
    glAccountCode: '2100',
    active: true,
    description: 'Standard PRA/FBR Output Sales Tax on Cash restaurant bills.',
  },
  {
    id: 'tax-sell-pra-dig-8',
    code: 'PRA-SELL-08',
    name: 'Sales GST 8% (Card / Raast Digital)',
    scope: 'SALES',
    computation: 'PERCENTAGE',
    rateBps: 800,
    priceIncluded: false,
    channels: ['ALL'],
    paymentModes: ['DIGITAL'],
    glAccountCode: '2100',
    active: true,
    description: 'Reduced digital payment Output Sales Tax for Card/Raast tenders.',
  },
  {
    id: 'tax-sell-exempt-0',
    code: 'SELL-EXEMPT-0',
    name: 'Zero-Rated / Tax-Exempt Sale (0%)',
    scope: 'SALES',
    computation: 'PERCENTAGE',
    rateBps: 0,
    priceIncluded: false,
    channels: ['ALL'],
    paymentModes: ['ALL'],
    glAccountCode: '2100',
    active: true,
    description: 'Used for diplomatic/tax-exempt items or Without-Tax branches.',
  },
  {
    id: 'tax-buy-fbr-18',
    code: 'FBR-BUY-18',
    name: 'Purchase Input GST 18% (Packaged Goods / Beverages)',
    scope: 'PURCHASE',
    computation: 'PERCENTAGE',
    rateBps: 1800,
    priceIncluded: false,
    channels: ['ALL'],
    paymentModes: ['ALL'],
    glAccountCode: '1150',
    active: true,
    description: 'Claimable Input Sales Tax on taxable supplier invoices & warehouse GRNs.',
  },
  {
    id: 'tax-buy-mandi-0',
    code: 'MANDI-BUY-0',
    name: 'Purchase Exempt 0% (Fresh Mandi / Raw Agri)',
    scope: 'PURCHASE',
    computation: 'PERCENTAGE',
    rateBps: 0,
    priceIncluded: false,
    channels: ['ALL'],
    paymentModes: ['ALL'],
    glAccountCode: '1150',
    active: true,
    description: 'Fresh vegetables, meat, and exempt agricultural mandi purchases.',
  },
  {
    id: 'tax-buy-wht-45',
    code: 'WHT-BUY-4.5',
    name: 'Supplier Withholding Tax (4.5% WHT)',
    scope: 'PURCHASE',
    computation: 'PERCENTAGE',
    rateBps: 450,
    priceIncluded: false,
    channels: ['ALL'],
    paymentModes: ['ALL'],
    glAccountCode: '2110',
    active: true,
    description: 'Withholding tax deducted on registered corporate vendor supplies.',
  },
];

/**
 * Exact integer-paisa Odoo-style tax calculation supporting both:
 * - Tax-Exclusive (added on top of price)
 * - Tax-Inclusive (extracted cleanly from gross price without floating-point drift)
 * - Fixed amount per unit/line
 */
export function computeOdooLineTax(params: {
  amountPaisa: number;
  rule: OdooTaxRule;
}): {
  taxableBasePaisa: number;
  taxAmountPaisa: number;
  grossTotalPaisa: number;
} {
  const amt = Math.max(0, Math.round(params.amountPaisa));
  const { rule } = params;

  if (!rule.active) {
    return { taxableBasePaisa: amt, taxAmountPaisa: 0, grossTotalPaisa: amt };
  }

  if (rule.computation === 'FIXED_PAISA') {
    const fixed = Math.max(0, Math.round(rule.fixedAmountPaisa || 0));
    if (rule.priceIncluded) {
      const tax = Math.min(amt, fixed);
      return { taxableBasePaisa: amt - tax, taxAmountPaisa: tax, grossTotalPaisa: amt };
    }
    return { taxableBasePaisa: amt, taxAmountPaisa: fixed, grossTotalPaisa: amt + fixed };
  }

  const bps = Math.max(0, Math.round(rule.rateBps));
  if (bps === 0) {
    return { taxableBasePaisa: amt, taxAmountPaisa: 0, grossTotalPaisa: amt };
  }

  if (rule.priceIncluded) {
    const taxableBasePaisa = Math.round((amt * 10000) / (10000 + bps));
    const taxAmountPaisa = amt - taxableBasePaisa;
    return { taxableBasePaisa, taxAmountPaisa, grossTotalPaisa: amt };
  }

  const taxAmountPaisa = Math.round((amt * bps) / 10000);
  return {
    taxableBasePaisa: amt,
    taxAmountPaisa,
    grossTotalPaisa: amt + taxAmountPaisa,
  };
}

export interface OdooTaxReturnSummary {
  outputSalesBasePaisa: number;
  outputSalesTaxPaisa: number;
  inputPurchaseBasePaisa: number;
  inputPurchaseTaxPaisa: number;
  /** Positive = payable to tax authority; Negative = carry-forward input tax credit */
  netTaxPayablePaisa: number;
  byRule: Array<{
    taxRuleId: string;
    taxRuleCode: string;
    taxRuleName: string;
    direction: 'SALES_OUTPUT' | 'PURCHASE_INPUT';
    count: number;
    taxableBasePaisa: number;
    taxAmountPaisa: number;
  }>;
}

export function computeOdooTaxReturnSummary(entries: OdooTaxLedgerEntry[]): OdooTaxReturnSummary {
  let outputSalesBasePaisa = 0;
  let outputSalesTaxPaisa = 0;
  let inputPurchaseBasePaisa = 0;
  let inputPurchaseTaxPaisa = 0;

  const map = new Map<
    string,
    {
      taxRuleId: string;
      taxRuleCode: string;
      taxRuleName: string;
      direction: 'SALES_OUTPUT' | 'PURCHASE_INPUT';
      count: number;
      taxableBasePaisa: number;
      taxAmountPaisa: number;
    }
  >();

  for (const e of entries) {
    if (e.direction === 'SALES_OUTPUT') {
      outputSalesBasePaisa += e.taxableBasePaisa;
      outputSalesTaxPaisa += e.taxAmountPaisa;
    } else {
      inputPurchaseBasePaisa += e.taxableBasePaisa;
      inputPurchaseTaxPaisa += e.taxAmountPaisa;
    }
    const key = `${e.direction}:${e.taxRuleId}`;
    const cur = map.get(key) || {
      taxRuleId: e.taxRuleId,
      taxRuleCode: e.taxRuleCode,
      taxRuleName: e.taxRuleName,
      direction: e.direction,
      count: 0,
      taxableBasePaisa: 0,
      taxAmountPaisa: 0,
    };
    cur.count += 1;
    cur.taxableBasePaisa += e.taxableBasePaisa;
    cur.taxAmountPaisa += e.taxAmountPaisa;
    map.set(key, cur);
  }

  return {
    outputSalesBasePaisa,
    outputSalesTaxPaisa,
    inputPurchaseBasePaisa,
    inputPurchaseTaxPaisa,
    netTaxPayablePaisa: outputSalesTaxPaisa - inputPurchaseTaxPaisa,
    byRule: Array.from(map.values()),
  };
}

export interface AppliedSalesTaxConfig {
  cashTaxBps: number;
  digitalTaxBps: number;
  dualTaxEnabled: boolean;
  taxAuthority: string;
  appliedRuleCode: string;
  appliedRuleName: string;
}

/**
 * Map a Sales tax rule onto the tenant tax config that Business Settings
 * and the POS actually read. Payment modes decide which tender rate the
 * rule drives: CASH -> cash rate, DIGITAL -> digital rate, ALL -> both.
 * A 0% rule (No Tax) zeroes both rates and marks authority NONE so the
 * POS runs without tax.
 */
export function applySalesTaxRuleToConfig(
  rule: OdooTaxRule,
  current?: Partial<AppliedSalesTaxConfig> | null
): AppliedSalesTaxConfig {
  const rateBps = rule.computation === 'PERCENTAGE' ? Math.max(0, Math.round(rule.rateBps)) : 0;
  const modes = rule.paymentModes && rule.paymentModes.length > 0 ? rule.paymentModes : ['ALL'];
  const drivesCash = modes.includes('ALL') || modes.includes('CASH');
  const drivesDigital = modes.includes('ALL') || modes.includes('DIGITAL');
  const cashTaxBps = drivesCash ? rateBps : Math.max(0, Math.round(current?.cashTaxBps ?? 1600));
  const digitalTaxBps = drivesDigital ? rateBps : Math.max(0, Math.round(current?.digitalTaxBps ?? 800));
  const noTax = cashTaxBps === 0 && digitalTaxBps === 0;
  return {
    cashTaxBps,
    digitalTaxBps,
    dualTaxEnabled: !noTax && cashTaxBps !== digitalTaxBps,
    taxAuthority: noTax ? 'NONE' : current?.taxAuthority && current.taxAuthority !== 'NONE' ? current.taxAuthority : 'PRA Punjab',
    appliedRuleCode: rule.code,
    appliedRuleName: rule.name,
  };
}
