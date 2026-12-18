import type { TenderLine, TenderMethod, TenderTaxAllocation } from '../types/rektrs.ts';

export const DIGITAL_TENDERS: TenderMethod[] = ['CARD', 'JAZZCASH', 'EASYPAISA', 'RAAST', 'BANK_TRANSFER'];

export type SupportedCurrency = 'PKR' | 'SAR' | 'AED' | 'KWD' | 'BHD' | 'GBP';
let activeCurrency: SupportedCurrency = 'PKR';

export function setActiveCurrency(curr: string): void {
  if (
    curr === 'SAR' ||
    curr === 'AED' ||
    curr === 'PKR' ||
    curr === 'KWD' ||
    curr === 'BHD' ||
    curr === 'GBP'
  ) {
    activeCurrency = curr;
  }
}

export function getActiveCurrency(): SupportedCurrency {
  return activeCurrency;
}

export function getCurrencyPrefix(curr: SupportedCurrency = activeCurrency): string {
  if (curr === 'SAR') return 'SAR';
  if (curr === 'AED') return 'AED';
  if (curr === 'KWD') return 'KD';
  if (curr === 'BHD') return 'BD';
  if (curr === 'GBP') return '£';
  return 'Rs';
}

export function isDigitalTender(method: TenderMethod): boolean {
  return DIGITAL_TENDERS.includes(method);
}

/**
 * Formats integer minor units (paisa/halalas/fils) into active tenant currency string.
 * Supports 2-decimal currencies (PKR/SAR/AED/GBP) and 3-decimal GCC currencies (KWD/BHD = 1,000 fils).
 */
export function formatPKR(paisa: number): string {
  const sign = paisa < 0 ? '-' : '';
  const abs = Math.abs(Math.round(paisa));
  const isThreeDecimal = activeCurrency === 'KWD' || activeCurrency === 'BHD';
  const factor = isThreeDecimal ? 1000 : 100;
  const major = Math.floor(abs / factor);
  const minor = abs % factor;
  const formattedMajor = major.toLocaleString(activeCurrency === 'PKR' ? 'en-PK' : 'en-US');
  const prefix = getCurrencyPrefix();
  if (minor === 0) {
    return `${sign}${prefix} ${formattedMajor}`;
  }
  return `${sign}${prefix} ${formattedMajor}.${String(minor).padStart(isThreeDecimal ? 3 : 2, '0')}`;
}

export const formatMoney = formatPKR;

/**
 * Generates an authentic ZATCA Phase-2 Base64 TLV QR payload (Tags 1..5).
 */
export function generateZatcaTlvBase64(
  sellerName: string,
  vatNumber: string,
  timestampIso: string,
  totalPaisa: number,
  vatPaisa: number
): string {
  const fields: [number, string][] = [
    [1, sellerName],
    [2, vatNumber],
    [3, timestampIso],
    [4, (totalPaisa / 100).toFixed(2)],
    [5, (vatPaisa / 100).toFixed(2)],
  ];
  const bytes: number[] = [];
  const encoder = new TextEncoder();
  for (const [tag, val] of fields) {
    const encoded = encoder.encode(val);
    bytes.push(tag, encoded.length, ...Array.from(encoded));
  }
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
}

export interface DualTaxComputationResult {
  taxPaisa: number;
  cashTaxPaisa: number;
  digitalTaxPaisa: number;
  savingsVsCashPaisa: number;
  taxRateLabel: string;
  digitalSharePct: number;
  allocations: TenderTaxAllocation[];
}

export interface DualTaxRatesBps {
  cashTaxBps?: number;
  digitalTaxBps?: number;
  zatcaTaxBps?: number;
}

/**
 * PRA Dual-Tax Engine (CORE-03 / P-01):
 * - Reads configurable tenant/branch tax bps (default 1600 = 16% Cash, 800 = 8% Digital; never hardcoded).
 * - Mixed split payments proportionally allocate net taxable base across tender lines in integer paisa,
 *   assigning any 1-paisa remainder deterministically to the first tender line.
 * - Produces exact per-tender allocations separating 2210-CASH vs 2210-DIGITAL tax liabilities.
 */
export function isTaxConfigured(cfg?: {taxAuthority?:string;cashTaxBps?:number;digitalTaxBps?:number;zatcaTaxBps?:number}|null): boolean {
  if (!cfg) return false;
  const a=String(cfg.taxAuthority||'').toUpperCase();
  return a!=='' && a!=='NONE' && ((cfg.cashTaxBps||0)>0 || (cfg.digitalTaxBps||0)>0 || (cfg.zatcaTaxBps||0)>0);
}

/** Tenant-level tax gate: a No-Tax / unregistered business never charges or
 *  labels tax, even if stale rates remain in taxConfig. Percentages on pay
 *  surfaces must come only from the configured rates when this is true. */
export function isTenantTaxConfigured(
  cfg?: {taxAuthority?:string;cashTaxBps?:number;digitalTaxBps?:number;zatcaTaxBps?:number}|null,
  profile?: {taxMode?:string;taxRegistered?:boolean}|null
): boolean {
  if (profile && (profile.taxMode==='NONE' || profile.taxRegistered===false)) return false;
  return isTaxConfigured(cfg);
}

/** 1600 -> "16%", 850 -> "8.5%", 0/invalid -> "" (no percentage shown). */
export function taxRatePctLabel(bps?: number|null): string {
  const v=Math.round(Number(bps)||0);
  if (v<=0) return '';
  const pct=(v/100).toFixed(2).replace(/\.?0+$/,'');
  return `${pct}%`;
}
export function computeDualTax(
  netSubtotalPaisa: number,
  tenders: Array<Pick<TenderLine, 'method' | 'amountPaisa'> & { id?: string }>,
  dualTaxEnabled: boolean = true,
  zatcaEnabled: boolean = false,
  taxExempt: boolean = false,
  ratesBps?: DualTaxRatesBps
): DualTaxComputationResult {
  const cashBps = Math.max(0, Math.round(ratesBps?.cashTaxBps ?? (dualTaxEnabled?1600:0)));
  const digitalBps = Math.max(0, Math.round(ratesBps?.digitalTaxBps ?? (dualTaxEnabled?800:0)));
  const zatcaBps = Math.max(0, Math.round(ratesBps?.zatcaTaxBps ?? (zatcaEnabled?1500:0)));
  if (!dualTaxEnabled && !zatcaEnabled) return {taxPaisa:0,cashTaxPaisa:0,digitalTaxPaisa:0,savingsVsCashPaisa:0,taxRateLabel:'',digitalSharePct:0,allocations:[]};
  if (ratesBps && cashBps===0 && digitalBps===0 && zatcaBps===0) return {taxPaisa:0,cashTaxPaisa:0,digitalTaxPaisa:0,savingsVsCashPaisa:0,taxRateLabel:'',digitalSharePct:0,allocations:[]};

  if (taxExempt) {
    return {
      taxPaisa: 0,
      cashTaxPaisa: 0,
      digitalTaxPaisa: 0,
      savingsVsCashPaisa: 0,
      taxRateLabel: '',
      digitalSharePct: 0,
      allocations: [],
    };
  }

  if (netSubtotalPaisa <= 0) {
    return {
      taxPaisa: 0,
      cashTaxPaisa: 0,
      digitalTaxPaisa: 0,
      savingsVsCashPaisa: 0,
      taxRateLabel: '0% Exempt',
      digitalSharePct: 0,
      allocations: [],
    };
  }

  const netBase = Math.round(netSubtotalPaisa);

  if (zatcaEnabled) {
    const taxPaisa = Math.round((netBase * zatcaBps) / 10000);
    return {
      taxPaisa,
      cashTaxPaisa: taxPaisa,
      digitalTaxPaisa: 0,
      savingsVsCashPaisa: 0,
      taxRateLabel: `${(zatcaBps / 100).toFixed(0)}% ZATCA VAT`,
      digitalSharePct: 0,
      allocations: [
        {
          tenderLineId: tenders[0]?.id || 'zatca-base',
          method: tenders[0]?.method || 'CASH',
          tenderAmountPaisa: tenders[0]?.amountPaisa || netBase + taxPaisa,
          taxableBasePaisa: netBase,
          taxRateBps: zatcaBps,
          taxPaisa,
          taxLiabilityAccount: '2201',
        },
      ],
    };
  }

  const allCashTax = Math.round((netBase * cashBps) / 10000);

  if (!dualTaxEnabled) {
    return {
      taxPaisa: allCashTax,
      cashTaxPaisa: allCashTax,
      digitalTaxPaisa: 0,
      savingsVsCashPaisa: 0,
      taxRateLabel: `${(cashBps / 100).toFixed(0)}% Standard Tax`,
      digitalSharePct: 0,
      allocations: [
        {
          tenderLineId: tenders[0]?.id || 'std-base',
          method: tenders[0]?.method || 'CASH',
          tenderAmountPaisa: tenders[0]?.amountPaisa || netBase + allCashTax,
          taxableBasePaisa: netBase,
          taxRateBps: cashBps,
          taxPaisa: allCashTax,
          taxLiabilityAccount: '2210-CASH',
        },
      ],
    };
  }

  const activeTenders = tenders.filter((t) => Math.round(t.amountPaisa) > 0);
  if (activeTenders.length === 0) {
    return {
      taxPaisa: allCashTax,
      cashTaxPaisa: allCashTax,
      digitalTaxPaisa: 0,
      savingsVsCashPaisa: 0,
      taxRateLabel: `${(cashBps / 100).toFixed(0)}% Est. (Cash Rate)`,
      digitalSharePct: 0,
      allocations: [],
    };
  }

  const tenderSum = activeTenders.reduce((sum, t) => sum + Math.round(t.amountPaisa), 0);
  let digitalTenderSum = 0;
  let allocatedBase = 0;

  const allocations: TenderTaxAllocation[] = activeTenders.map((t, idx) => {
    const amt = Math.round(t.amountPaisa);
    const isDig = isDigitalTender(t.method);
    if (isDig) digitalTenderSum += amt;
    const baseShare = Math.floor((netBase * amt) / tenderSum);
    allocatedBase += baseShare;
    return {
      tenderLineId: t.id || `tl-${idx + 1}`,
      method: t.method,
      tenderAmountPaisa: amt,
      taxableBasePaisa: baseShare,
      taxRateBps: isDig ? digitalBps : cashBps,
      taxPaisa: 0,
      taxLiabilityAccount: isDig ? '2210-DIGITAL' : '2210-CASH',
    };
  });

  // Deterministic 1-paisa (or remainder) allocation to the first tender line
  const remainder = netBase - allocatedBase;
  if (remainder !== 0 && allocations.length > 0) {
    allocations[0].taxableBasePaisa += remainder;
  }

  let cashTaxPaisa = 0;
  let digitalTaxPaisa = 0;
  for (const a of allocations) {
    a.taxPaisa = Math.round((a.taxableBasePaisa * a.taxRateBps) / 10000);
    if (a.taxLiabilityAccount === '2210-DIGITAL') {
      digitalTaxPaisa += a.taxPaisa;
    } else {
      cashTaxPaisa += a.taxPaisa;
    }
  }

  const taxPaisa = cashTaxPaisa + digitalTaxPaisa;
  const savingsVsCashPaisa = Math.max(0, allCashTax - taxPaisa);
  const digitalSharePct = Math.round((digitalTenderSum / tenderSum) * 100);

  const cashPctLabel = `${(cashBps / 100).toFixed(0)}%`;
  const digPctLabel = `${(digitalBps / 100).toFixed(0)}%`;
  let taxRateLabel = `${cashPctLabel} PRA Cash`;
  if (digitalSharePct === 100) {
    taxRateLabel = `${digPctLabel} PRA Digital`;
  } else if (digitalSharePct > 0) {
    taxRateLabel = `Mixed (${100 - digitalSharePct}% @ ${cashPctLabel} / ${digitalSharePct}% @ ${digPctLabel})`;
  }

  return {
    taxPaisa,
    cashTaxPaisa,
    digitalTaxPaisa,
    savingsVsCashPaisa,
    taxRateLabel,
    digitalSharePct,
    allocations,
  };
}

/**
 * Computes exact tax reversal for full or partial refunds using the original
 * per-tender taxRateBps recorded when the order was settled.
 */
export function computeRefundTaxReversal(
  originalAllocations: TenderTaxAllocation[],
  refundBasePaisa: number
): { cashTaxReversalPaisa: number; digitalTaxReversalPaisa: number; totalTaxReversalPaisa: number } {
  const cleanRefundBase = Math.max(0, Math.round(refundBasePaisa));
  if (cleanRefundBase === 0 || originalAllocations.length === 0) {
    return { cashTaxReversalPaisa: 0, digitalTaxReversalPaisa: 0, totalTaxReversalPaisa: 0 };
  }

  const origBaseTotal = originalAllocations.reduce((s, a) => s + a.taxableBasePaisa, 0);
  if (origBaseTotal <= 0) {
    return { cashTaxReversalPaisa: 0, digitalTaxReversalPaisa: 0, totalTaxReversalPaisa: 0 };
  }

  if (cleanRefundBase >= origBaseTotal) {
    let cashTaxReversalPaisa = 0;
    let digitalTaxReversalPaisa = 0;
    for (const a of originalAllocations) {
      if (a.taxLiabilityAccount === '2210-DIGITAL') digitalTaxReversalPaisa += a.taxPaisa;
      else cashTaxReversalPaisa += a.taxPaisa;
    }
    return {
      cashTaxReversalPaisa,
      digitalTaxReversalPaisa,
      totalTaxReversalPaisa: cashTaxReversalPaisa + digitalTaxReversalPaisa,
    };
  }

  let assigned = 0;
  const shares = originalAllocations.map((a) => {
    const s = Math.floor((cleanRefundBase * a.taxableBasePaisa) / origBaseTotal);
    assigned += s;
    return s;
  });
  const rem = cleanRefundBase - assigned;
  if (rem !== 0 && shares.length > 0) {
    shares[0] += rem;
  }

  let cashTaxReversalPaisa = 0;
  let digitalTaxReversalPaisa = 0;
  originalAllocations.forEach((a, idx) => {
    const rev = Math.round((shares[idx] * a.taxRateBps) / 10000);
    if (a.taxLiabilityAccount === '2210-DIGITAL') digitalTaxReversalPaisa += rev;
    else cashTaxReversalPaisa += rev;
  });

  return {
    cashTaxReversalPaisa,
    digitalTaxReversalPaisa,
    totalTaxReversalPaisa: cashTaxReversalPaisa + digitalTaxReversalPaisa,
  };
}

/**
 * Deterministic N-Way equal split with remainder paisa allocated to initial guests.
 */
export function splitNWayPaisa(totalPaisa: number, guests: number): number[] {
  const n = Math.max(2, Math.min(12, Math.floor(guests)));
  const base = Math.floor(totalPaisa / n);
  const remainder = totalPaisa - base * n;
  return Array.from({ length: n }, (_, idx) => (idx < remainder ? base + 1 : base));
}
