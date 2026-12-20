import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';

export type ReservationStatus = 'CONFIRMED' | 'SEATED' | 'COMPLETED' | 'NO_SHOW' | 'CANCELLED';
export type DepositStatus = 'NOT_REQUIRED' | 'PENDING' | 'PAID' | 'APPLIED_TO_BILL' | 'FORFEITED' | 'REFUNDED';
export type WaitlistStatus = 'WAITING' | 'NOTIFIED' | 'SEATED' | 'CANCELLED';

export interface DepositPolicyConfig {
  minPartyForDeposit: number;
  depositPerGuestPaisa: number;
  holdWindowMinutes: number;
}

export interface TableReservationRecord {
  id: string;
  bookingCode: string;
  guestName: string;
  guestPhone: string;
  partySize: number;
  reservationDate: string; // YYYY-MM-DD
  slotTime: string; // HH:mm
  durationMins: number;
  tableId: string;
  tableName: string;
  depositRequiredPaisa: number;
  depositPaidPaisa: number;
  depositStatus: DepositStatus;
  status: ReservationStatus;
  specialRequests?: string;
  createdBy: string;
  createdAt: string;
}

export interface WaitlistEntryRecord {
  id: string;
  ticketNumber: string;
  guestName: string;
  guestPhone: string;
  partySize: number;
  quotedWaitMins: number;
  seatingPreference: 'ANY' | 'INDOOR' | 'OUTDOOR' | 'FAMILY_HALL';
  status: WaitlistStatus;
  assignedTableId?: string;
  lastAlertMessage?: string;
  notifiedAt?: string;
  seatedAt?: string;
  createdAt: string;
}

export interface TenantReservationsWaitlistState {
  policy: DepositPolicyConfig;
  reservations: TableReservationRecord[];
  waitlist: WaitlistEntryRecord[];
}

const stores = new DurableTenantStore<TenantReservationsWaitlistState>('reservations_waitlist');

export function getTenantReservationsState(tenantId: string): TenantReservationsWaitlistState {
  let state = stores.get(tenantId);
  if (!state) {
    state = {
      policy: {
        minPartyForDeposit: 6,
        depositPerGuestPaisa: 0,
        holdWindowMinutes: 15,
      },
      reservations: [],
      waitlist: [],
    };
    stores.set(tenantId, state);
    state = stores.get(tenantId)!;
  }
  return state;
}

function slotToMinutes(hhmm: string): number {
  const [h, m] = String(hhmm || '19:00').split(':').map((n) => Number(n));
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 19 * 60;
  return h * 60 + m;
}

export type ReservationPolicyUpdate =
  | { ok: true; policy: DepositPolicyConfig; previous: DepositPolicyConfig }
  | { ok: false; error: string; message: string };

/** Owner-set reservation deposit policy; defaults 6 guests / Rs 0 / 15 min. */
export function updateReservationPolicy(
  state: TenantReservationsWaitlistState,
  input: { minPartyForDeposit?: unknown; depositPerGuestPaisa?: unknown; holdWindowMinutes?: unknown }
): ReservationPolicyUpdate {
  const previous = { ...state.policy };
  const next = { ...state.policy };
  if (input.minPartyForDeposit !== undefined) {
    const v = Math.round(Number(input.minPartyForDeposit));
    if (!Number.isFinite(v) || v < 1 || v > 50) {
      return { ok: false, error: 'INVALID_POLICY', message: 'Minimum party size for deposit must be between 1 and 50 guests.' };
    }
    next.minPartyForDeposit = v;
  }
  if (input.depositPerGuestPaisa !== undefined) {
    const v = Math.round(Number(input.depositPerGuestPaisa));
    if (!Number.isFinite(v) || v < 0 || v > 10_000_000) {
      return { ok: false, error: 'INVALID_POLICY', message: 'Deposit per guest must be between Rs 0 and Rs 100,000.' };
    }
    next.depositPerGuestPaisa = v;
  }
  if (input.holdWindowMinutes !== undefined) {
    const v = Math.round(Number(input.holdWindowMinutes));
    if (!Number.isFinite(v) || v < 0 || v > 1440) {
      return { ok: false, error: 'INVALID_POLICY', message: 'Hold window must be between 0 and 1440 minutes.' };
    }
    next.holdWindowMinutes = v;
  }
  state.policy = next;
  return { ok: true, policy: next, previous };
}

export function createTableReservation(
  state: TenantReservationsWaitlistState,
  db: RektrsDatabase,
  payload: {
    guestName: string;
    guestPhone: string;
    partySize: number;
    reservationDate: string;
    slotTime: string;
    durationMins?: number;
    tableId: string;
    specialRequests?: string;
    actor: string;
  }
): { ok: true; reservation: TableReservationRecord } | { ok: false; error: string; message: string } {
  const guestName = String(payload.guestName || '').trim();
  const guestPhone = String(payload.guestPhone || '').trim();
  const reservationDate = String(payload.reservationDate || '').trim();
  const slotTime = String(payload.slotTime || '').trim();
  const partySize = Math.floor(Number(payload.partySize || 0));
  const durationMins = Math.max(30, Math.min(300, Math.floor(Number(payload.durationMins || 90))));

  if (!guestName || !guestPhone || !/^\d{4}-\d{2}-\d{2}$/.test(reservationDate) || !/^\d{2}:\d{2}$/.test(slotTime)) {
    return {
      ok: false,
      error: 'INVALID_FIELDS',
      message: 'Guest name, phone, reservationDate (YYYY-MM-DD), and slotTime (HH:mm) are required.',
    };
  }
  if (partySize < 1 || partySize > 50) {
    return { ok: false, error: 'INVALID_PARTY_SIZE', message: 'Party size must be between 1 and 50 guests.' };
  }

  const table = (db.tables || []).find((t) => t.id === payload.tableId);
  if (!table) {
    return { ok: false, error: 'TABLE_NOT_FOUND', message: `Table ${payload.tableId} not found.` };
  }

  // Overlap detection on same table + date
  const reqStart = slotToMinutes(slotTime);
  const reqEnd = reqStart + durationMins;
  const conflict = state.reservations.find((r) => {
    if (r.tableId !== table.id || r.reservationDate !== reservationDate) return false;
    if (r.status === 'CANCELLED' || r.status === 'NO_SHOW' || r.status === 'COMPLETED') return false;
    const exStart = slotToMinutes(r.slotTime);
    const exEnd = exStart + r.durationMins;
    return reqStart < exEnd && reqEnd > exStart;
  });
  if (conflict) {
    return {
      ok: false,
      error: 'TABLE_TIME_CONFLICT',
      message: `${table.name} is already booked (${conflict.bookingCode}) at ${conflict.slotTime} on ${reservationDate}.`,
    };
  }

  const requiresDeposit = state.policy.depositPerGuestPaisa > 0 && partySize >= state.policy.minPartyForDeposit;
  const depositRequiredPaisa = requiresDeposit ? partySize * state.policy.depositPerGuestPaisa : 0;

  const reservation: TableReservationRecord = {
    id: `rsv-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    bookingCode: `RSV-${new Date().getFullYear()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    guestName,
    guestPhone,
    partySize,
    reservationDate,
    slotTime,
    durationMins,
    tableId: table.id,
    tableName: table.name,
    depositRequiredPaisa,
    depositPaidPaisa: 0,
    depositStatus: requiresDeposit ? 'PENDING' : 'NOT_REQUIRED',
    status: 'CONFIRMED',
    specialRequests: payload.specialRequests ? String(payload.specialRequests).trim().slice(0, 200) : undefined,
    createdBy: payload.actor,
    createdAt: new Date().toISOString(),
  };

  state.reservations.unshift(reservation);
  return { ok: true, reservation };
}

export function recordReservationDeposit(
  state: TenantReservationsWaitlistState,
  reservationId: string,
  amountPaisa: number
): { ok: true; reservation: TableReservationRecord } | { ok: false; error: string; message: string } {
  const rsv = state.reservations.find((r) => r.id === reservationId);
  if (!rsv) {
    return { ok: false, error: 'RESERVATION_NOT_FOUND', message: 'Reservation not found.' };
  }
  const amt = Math.round(Number(amountPaisa || 0));
  if (!Number.isSafeInteger(amt) || amt <= 0) {
    return { ok: false, error: 'INVALID_AMOUNT', message: 'Deposit amount must be a positive integer.' };
  }
  rsv.depositPaidPaisa += amt;
  rsv.depositStatus = rsv.depositPaidPaisa >= rsv.depositRequiredPaisa ? 'PAID' : 'PENDING';
  return { ok: true, reservation: rsv };
}

export function updateReservationStatus(
  state: TenantReservationsWaitlistState,
  db: RektrsDatabase,
  reservationId: string,
  nextStatus: ReservationStatus
): { ok: true; reservation: TableReservationRecord } | { ok: false; error: string; message: string } {
  const rsv = state.reservations.find((r) => r.id === reservationId);
  if (!rsv) {
    return { ok: false, error: 'RESERVATION_NOT_FOUND', message: 'Reservation not found.' };
  }

  rsv.status = nextStatus;
  const table = (db.tables || []).find((t) => t.id === rsv.tableId);

  if (nextStatus === 'SEATED') {
    if (table) table.status = 'OCCUPIED';
    if (rsv.depositPaidPaisa > 0 && rsv.depositStatus === 'PAID') {
      rsv.depositStatus = 'APPLIED_TO_BILL';
    }
  } else if (nextStatus === 'NO_SHOW') {
    if (rsv.depositPaidPaisa > 0) {
      rsv.depositStatus = 'FORFEITED';
    }
    if (table && table.status === 'OCCUPIED') table.status = 'FREE';
  } else if (nextStatus === 'CANCELLED') {
    if (rsv.depositPaidPaisa > 0 && rsv.depositStatus === 'PAID') {
      rsv.depositStatus = 'REFUNDED';
    }
  } else if (nextStatus === 'COMPLETED') {
    if (table && table.status === 'OCCUPIED') table.status = 'FREE';
  }

  return { ok: true, reservation: rsv };
}

export function addWaitlistGuest(
  state: TenantReservationsWaitlistState,
  payload: {
    guestName: string;
    guestPhone: string;
    partySize: number;
    quotedWaitMins?: number;
    seatingPreference?: WaitlistEntryRecord['seatingPreference'];
  }
): { ok: true; entry: WaitlistEntryRecord } | { ok: false; error: string; message: string } {
  const guestName = String(payload.guestName || '').trim();
  const guestPhone = String(payload.guestPhone || '').trim();
  const partySize = Math.floor(Number(payload.partySize || 0));
  if (!guestName || !guestPhone || partySize < 1 || partySize > 30) {
    return { ok: false, error: 'INVALID_WAITLIST', message: 'Guest name, phone, and party size (1–30) are required.' };
  }

  const entry: WaitlistEntryRecord = {
    id: `wl-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    ticketNumber: `WL-${String(state.waitlist.length + 101)}`,
    guestName,
    guestPhone,
    partySize,
    quotedWaitMins: Math.max(5, Math.min(180, Math.floor(Number(payload.quotedWaitMins || 20)))),
    seatingPreference: payload.seatingPreference || 'ANY',
    status: 'WAITING',
    createdAt: new Date().toISOString(),
  };

  state.waitlist.unshift(entry);
  return { ok: true, entry };
}

export function notifyWaitlistGuest(
  state: TenantReservationsWaitlistState,
  waitlistId: string,
  restaurantName = 'Our Restaurant'
): { ok: true; entry: WaitlistEntryRecord; alertMessage: string } | { ok: false; error: string; message: string } {
  const entry = state.waitlist.find((w) => w.id === waitlistId);
  if (!entry) {
    return { ok: false, error: 'WAITLIST_NOT_FOUND', message: 'Waitlist entry not found.' };
  }
  const alertMessage = `Assalam-o-Alaikum ${entry.guestName}! Your table for ${entry.partySize} at ${restaurantName} is ready now (Ticket ${entry.ticketNumber}). Please check in at the hostess desk within ${state.policy.holdWindowMinutes} mins.`;
  entry.status = 'NOTIFIED';
  entry.notifiedAt = new Date().toISOString();
  entry.lastAlertMessage = alertMessage;
  return { ok: true, entry, alertMessage };
}

export function seatWaitlistGuest(
  state: TenantReservationsWaitlistState,
  db: RektrsDatabase,
  waitlistId: string,
  tableId: string
): { ok: true; entry: WaitlistEntryRecord } | { ok: false; error: string; message: string } {
  const entry = state.waitlist.find((w) => w.id === waitlistId);
  if (!entry) {
    return { ok: false, error: 'WAITLIST_NOT_FOUND', message: 'Waitlist entry not found.' };
  }
  const table = (db.tables || []).find((t) => t.id === tableId);
  if (!table) {
    return { ok: false, error: 'TABLE_NOT_FOUND', message: `Table ${tableId} not found.` };
  }
  entry.status = 'SEATED';
  entry.assignedTableId = table.id;
  entry.seatedAt = new Date().toISOString();
  table.status = 'OCCUPIED';
  return { ok: true, entry };
}
