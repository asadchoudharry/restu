// Bill percentage labels (owner 2026-12-18): pre-bill / confirm bill par
// service charges ke sath asal lagi hui percentage likhi ho, aur discount
// percentage mein laga ho to percentage bhi likhi ho. Amount discount par
// sirf amount. Koi hardcode nahi — stored bps pehle, warna asal amount se
// derive (service charge hamesha percentage hota hai).

export function formatPct(bps: number): string {
  const pct = bps / 100;
  const rounded = Math.round(pct * 100) / 100;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(2).replace(/0$/, '')}%`;
}

/** Service charge label: "Service Charge (10%)" — bps stored ya amount/base se. */
export function serviceChargeLabel(
  serviceChargePaisa: number,
  basePaisa: number,
  storedBps?: number
): string {
  if (serviceChargePaisa <= 0) return 'Service Charge';
  const bps =
    storedBps && storedBps > 0
      ? storedBps
      : basePaisa > 0
        ? Math.round((serviceChargePaisa / basePaisa) * 10000)
        : 0;
  return bps > 0 ? `Service Charge (${formatPct(bps)})` : 'Service Charge';
}

/** Discount label: percentage discount par "Discount (10%)", amount par "Discount". */
export function discountLabel(discountPaisa: number, storedBps?: number): string {
  if (discountPaisa > 0 && storedBps && storedBps > 0) {
    return `Discount (${formatPct(storedBps)})`;
  }
  return 'Discount';
}

/** Round Off amount label: +Rs 0.50 / -Rs 0.10 (formatPKR bahar se). */
export function roundOffSigned(roundOffPaisa: number, fmt: (p: number) => string): string {
  return `${roundOffPaisa > 0 ? '+' : '-'}${fmt(Math.abs(roundOffPaisa))}`;
}
export function roundBillTotalPaisa(totalPaisa: number): { totalPaisa: number; roundOffPaisa: number } {
  const rounded = Math.round(totalPaisa / 100) * 100;
  return { totalPaisa: rounded, roundOffPaisa: rounded - totalPaisa };
}
