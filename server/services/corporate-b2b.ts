import { postJournal as postNormalizedGlJournal } from './accounting-gl-engine.ts';
import type { CorporateAccount } from '../../src/types/rektrs.ts';

export interface CorporatePerkCalculation {
  corporateDiscountPaisa: number;
  deliveryFeeWaivedPaisa: number;
  serviceChargeWaivedPaisa: number;
  effectiveDeliveryFeePaisa: number;
  effectiveServiceChargePaisa: number;
  appliedPerks: string[];
  eligible: boolean;
  ineligibleReason?: string;
}

/**
 * Evaluates a Corporate B2B client's active agreement and calculates
 * exact integer-paisa special discount, free delivery, and service charge waiver.
 */
export function computeCorporateOrderPerks(params: {
  corporate: CorporateAccount;
  subtotalPaisa: number;
  deliveryFeePaisa: number;
  serviceChargePaisa?: number;
  nowIso?: string;
}): CorporatePerkCalculation {
  const { corporate, subtotalPaisa, deliveryFeePaisa, serviceChargePaisa = 0, nowIso } = params;
  const today = (nowIso || new Date().toISOString()).slice(0, 10);

  if (corporate.status === 'ON_HOLD' || corporate.status === 'EXPIRED') {
    return {
      corporateDiscountPaisa: 0,
      deliveryFeeWaivedPaisa: 0,
      serviceChargeWaivedPaisa: 0,
      effectiveDeliveryFeePaisa: deliveryFeePaisa,
      effectiveServiceChargePaisa: serviceChargePaisa,
      appliedPerks: [],
      eligible: false,
      ineligibleReason: `Corporate account ${corporate.companyName} is ${corporate.status}.`,
    };
  }

  if (corporate.contractEndDate && corporate.contractEndDate < today) {
    return {
      corporateDiscountPaisa: 0,
      deliveryFeeWaivedPaisa: 0,
      serviceChargeWaivedPaisa: 0,
      effectiveDeliveryFeePaisa: deliveryFeePaisa,
      effectiveServiceChargePaisa: serviceChargePaisa,
      appliedPerks: [],
      eligible: false,
      ineligibleReason: `Corporate agreement for ${corporate.companyName} expired on ${corporate.contractEndDate}.`,
    };
  }

  const appliedPerks: string[] = [];
  const pct = Math.max(0, Math.min(50, Number(corporate.specialDiscountPct) || 0));
  const corporateDiscountPaisa = pct > 0 ? Math.round((Math.max(0, subtotalPaisa) * pct) / 100) : 0;
  if (corporateDiscountPaisa > 0) {
    appliedPerks.push(`${pct}% Corporate Discount`);
  }

  const deliveryFeeWaivedPaisa = corporate.freeDelivery && deliveryFeePaisa > 0 ? deliveryFeePaisa : 0;
  const effectiveDeliveryFeePaisa = Math.max(0, deliveryFeePaisa - deliveryFeeWaivedPaisa);
  if (deliveryFeeWaivedPaisa > 0) {
    appliedPerks.push('Free Corporate Delivery');
  }

  const serviceChargeWaivedPaisa =
    corporate.waiveServiceCharge && serviceChargePaisa > 0 ? serviceChargePaisa : 0;
  const effectiveServiceChargePaisa = Math.max(0, serviceChargePaisa - serviceChargeWaivedPaisa);
  if (serviceChargeWaivedPaisa > 0) {
    appliedPerks.push('Service Charge Waived');
  }

  return {
    corporateDiscountPaisa,
    deliveryFeeWaivedPaisa,
    serviceChargeWaivedPaisa,
    effectiveDeliveryFeePaisa,
    effectiveServiceChargePaisa,
    appliedPerks,
    eligible: true,
  };
}

export interface CorporateInvoiceBreakdown {
  grossPaisa: number;
  whtPercent: number;
  whtPaisa: number;
  netReceivablePaisa: number;
}

/**
 * Exact integer-paisa WHT breakdown for Pakistani corporate tax invoices.
 */
export function computeCorporateInvoiceBreakdown(
  grossPaisa: number,
  whtPercent: number
): CorporateInvoiceBreakdown {
  const safeGross = Math.max(0, Math.round(grossPaisa));
  const safeWhtPct = Math.max(0, Math.min(25, Number(whtPercent) || 0));
  const whtPaisa = Math.round((safeGross * safeWhtPct) / 100);
  const netReceivablePaisa = safeGross - whtPaisa;
  return {
    grossPaisa: safeGross,
    whtPercent: safeWhtPct,
    whtPaisa,
    netReceivablePaisa,
  };
}


// GL-2: Post Corporate B2B Invoice (Dr 1101 AR / Cr 4001 Revenue + Cr 2201 Tax)
export function postCorporateInvoiceGl(
  tenantId: string,
  input: {
    invoiceId: string;
    corporateId: string;
    netAmountPaisa: number;
    taxPaisa?: number;
    dueDate?: string;
    branchId?: string;
    createdBy?: string;
  }
) {
  const taxPaisa = Math.max(0, Math.round(input.taxPaisa || 0));
  const netPaisa = Math.round(input.netAmountPaisa);
  const grossPaisa = netPaisa + taxPaisa;
  const lines: Array<{
    accountCode: string;
    debitPaisa: number;
    creditPaisa: number;
    partyType?: 'CUSTOMER';
    partyId?: string;
    invoiceId?: string;
    dueDate?: string;
  }> = [
    {
      accountCode: '1101',
      debitPaisa: grossPaisa,
      creditPaisa: 0,
      partyType: 'CUSTOMER',
      partyId: input.corporateId,
      invoiceId: input.invoiceId,
      dueDate: input.dueDate,
    },
    { accountCode: '4001', debitPaisa: 0, creditPaisa: netPaisa },
  ];
  if (taxPaisa > 0) {
    lines.push({ accountCode: '2201', debitPaisa: 0, creditPaisa: taxPaisa });
  }
  return postNormalizedGlJournal(tenantId, {
    ref: `CORP-INV-${input.invoiceId}`,
    branchId: input.branchId || 'HQ',
    sourceModule: 'CorporateB2B',
    sourceDocId: input.invoiceId,
    eventType: 'INVOICE',
    description: `Corporate B2B invoice ${input.invoiceId} for ${input.corporateId}`,
    createdBy: input.createdBy || 'Accountant',
    lines,
  });
}

// GL-2: Post Corporate B2B Settlement (Dr 1010 Bank / Cr 1101 AR)
export function postCorporateSettlementGl(
  tenantId: string,
  input: {
    settlementId: string;
    corporateId: string;
    invoiceId?: string;
    amountPaisa: number;
    via?: 'BANK' | 'CASH';
    branchId?: string;
    createdBy?: string;
  }
) {
  const amt = Math.round(input.amountPaisa);
  return postNormalizedGlJournal(tenantId, {
    ref: `CORP-PAY-${input.settlementId}`,
    branchId: input.branchId || 'HQ',
    sourceModule: 'CorporateB2B',
    sourceDocId: input.settlementId,
    eventType: 'SETTLE',
    description: `Corporate B2B settlement ${input.settlementId} from ${input.corporateId}`,
    createdBy: input.createdBy || 'Accountant',
    lines: [
      { accountCode: input.via === 'CASH' ? '1001' : '1010', debitPaisa: amt, creditPaisa: 0 },
      {
        accountCode: '1101',
        debitPaisa: 0,
        creditPaisa: amt,
        partyType: 'CUSTOMER',
        partyId: input.corporateId,
        invoiceId: input.invoiceId,
      },
    ],
  });
}
