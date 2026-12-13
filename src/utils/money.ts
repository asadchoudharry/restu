import type { TenderLine, TenderMethod } from '../types/rektrs.ts';

export const DIGITAL_TENDERS: TenderMethod[] = ['CARD', 'JAZZCASH', 'EASYPAISA', 'RAAST'];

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

/**
 * PRA Dual-Tax Engine (P-01):
 * - Cash / Udhaar / Corporate / Gift Card portion -> 16% tax
 * - Digital (Card / JazzCash / Easypaisa / Raast) portion -> 8% tax
 * - Mixed split payments allocate tax proportionally across cash & digital portions.
 */
export function computeDualTax(
  netSubtotalPaisa: number,
  tenders: Pick<TenderLine, 'method' | 'amountPaisa'>[],
  dualTaxEnabled: boolean = true,
  zatcaEnabled: boolean = false,
  taxExempt: boolean = false
): { taxPaisa: number; taxRateLabel: string; digitalSharePct: number } {
  if (taxExempt) {
    return { taxPaisa: 0, taxRateLabel: 'Tax Exempt (0%)', digitalSharePct: 0 };
  }

  if (netSubtotalPaisa <= 0) {
    return { taxPaisa: 0, taxRateLabel: '0% Exempt', digitalSharePct: 0 };
  }

  if (zatcaEnabled) {
    const taxPaisa = Math.round(netSubtotalPaisa * 0.15);
    return { taxPaisa, taxRateLabel: '15% ZATCA VAT', digitalSharePct: 0 };
  }

  if (!dualTaxEnabled) {
    const taxPaisa = Math.round(netSubtotalPaisa * 0.16);
    return { taxPaisa, taxRateLabel: '16% Standard Tax', digitalSharePct: 0 };
  }

  if (tenders.length === 0) {
    const taxPaisa = Math.round(netSubtotalPaisa * 0.16);
    return { taxPaisa, taxRateLabel: '16% Est. (Cash Rate)', digitalSharePct: 0 };
  }

  let digitalTotal = 0;
  let cashTotal = 0;
  for (const t of tenders) {
    if (t.amountPaisa <= 0) continue;
    if (isDigitalTender(t.method)) {
      digitalTotal += t.amountPaisa;
    } else {
      cashTotal += t.amountPaisa;
    }
  }

  const tenderSum = digitalTotal + cashTotal;
  if (tenderSum === 0) {
    return { taxPaisa: Math.round(netSubtotalPaisa * 0.16), taxRateLabel: '16% PRA Cash', digitalSharePct: 0 };
  }

  const digitalRatio = digitalTotal / tenderSum;
  const digitalSubtotal = Math.round(netSubtotalPaisa * digitalRatio);
  const cashSubtotal = netSubtotalPaisa - digitalSubtotal;

  const digitalTax = Math.round(digitalSubtotal * 0.08);
  const cashTax = Math.round(cashSubtotal * 0.16);
  const taxPaisa = digitalTax + cashTax;

  const digitalSharePct = Math.round(digitalRatio * 100);
  let taxRateLabel = '16% PRA Cash';
  if (digitalSharePct === 100) {
    taxRateLabel = '8% PRA Digital';
  } else if (digitalSharePct > 0) {
    taxRateLabel = `Mixed (${100 - digitalSharePct}% @ 16% / ${digitalSharePct}% @ 8%)`;
  }

  return { taxPaisa, taxRateLabel, digitalSharePct };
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
