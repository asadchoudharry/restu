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
