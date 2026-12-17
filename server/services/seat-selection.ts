export interface SeatSelectionResult {
  ok: boolean;
  guestsCount?: number;
  occupiedSeatNos?: number[];
  error?: string;
  message?: string;
}

/** Validate persons + occupied seats against table capacity. */
export function validateSeatSelection(input: {
  capacity?: number;
  guestsCount?: number;
  occupiedSeatNos?: number[];
}): SeatSelectionResult {
  const capacity = Math.max(1, Math.round(Number(input.capacity) || 0));
  if (!input.capacity || capacity < 1) {
    return { ok: false, error: 'TABLE_CAPACITY_UNKNOWN', message: 'Table seat capacity is not set.' };
  }
  const seats = Array.isArray(input.occupiedSeatNos)
    ? [...new Set(input.occupiedSeatNos.map((n) => Math.round(Number(n))))].sort((a, b) => a - b)
    : undefined;
  if (seats && seats.some((n) => !Number.isFinite(n) || n < 1 || n > capacity)) {
    return { ok: false, error: 'SEAT_OUT_OF_RANGE', message: `Seats must be between 1 and ${capacity} for this table.` };
  }
  const guests = input.guestsCount != null ? Math.round(Number(input.guestsCount)) : seats?.length;
  if (guests != null && (!Number.isFinite(guests) || guests < 1)) {
    return { ok: false, error: 'GUESTS_INVALID', message: 'Persons must be at least 1.' };
  }
  if (guests != null && guests > capacity) {
    return { ok: false, error: 'TABLE_CAPACITY_EXCEEDED', message: `This table seats ${capacity}; ${guests} persons cannot be seated here.` };
  }
  if (seats && guests != null && seats.length !== guests) {
    return { ok: false, error: 'SEAT_COUNT_MISMATCH', message: `Select exactly ${guests} seat(s) for ${guests} person(s).` };
  }
  return {
    ok: true,
    guestsCount: guests,
    occupiedSeatNos: seats ?? (guests ? Array.from({ length: guests }, (_, i) => i + 1) : undefined),
  };
}

export function perHeadPaisa(totalPaisa: number, guestsCount?: number): number | undefined {
  if (!guestsCount || guestsCount < 1) return undefined;
  return Math.round(totalPaisa / guestsCount);
}
