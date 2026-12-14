/**
 * Integer-paisa money utilities matching the Zill Bill Engine contract.
 * All backend amounts are integer paisa (Rs 6,000 = 600000, Rs 12,000 = 1200000, Rs 24,000 = 2400000).
 * Divide by 100 strictly at display time.
 */

const PKR_INT_FORMATTER = new Intl.NumberFormat('en-PK', {
  maximumFractionDigits: 0,
});

const PKR_DEC_FORMATTER = new Intl.NumberFormat('en-PK', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatPaisa(paisa: number | null | undefined): string {
  const safe = typeof paisa === 'number' && Number.isFinite(paisa) ? Math.round(paisa) : 0;
  const rupees = safe / 100;
  const hasRemainder = Math.abs(safe % 100) !== 0;
  const formatted = hasRemainder ? PKR_DEC_FORMATTER.format(rupees) : PKR_INT_FORMATTER.format(rupees);
  return `Rs ${formatted}`;
}

export function formatMonthlyPaisa(paisa: number | null | undefined): string {
  return `${formatPaisa(paisa)}/month`;
}

export function pkrInputToPaisa(raw: string): number | undefined {
  const cleaned = raw.replace(/,/g, '').trim();
  if (!cleaned) return undefined;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed < 0) return undefined;
  return Math.round(parsed * 100);
}

export function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTimeShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
