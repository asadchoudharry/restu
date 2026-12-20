import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  addWaitlistGuest,
  createTableReservation,
  getTenantReservationsState,
  notifyWaitlistGuest,
  recordReservationDeposit,
  seatWaitlistGuest,
  updateReservationPolicy,
  updateReservationStatus,
  type ReservationStatus,
} from '../services/reservations-waitlist-engine.ts';

export function createReservationsWaitlistRouter(deps: {
  tillRoles: RequestHandler;
  /** Owner-only guard for policy writes; falls back to tillRoles if unset. */
  ownerOnly?: RequestHandler;
  recordAudit?: (action: string, details: string) => void;
  onSendTableReadyAlert?: (phone: string, guestName: string, messageBody: string) => void;
}) {
  const router = express.Router();

  router.get('/overview', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantReservationsState(scope.tenantId);
    const activeReservationsCount = state.reservations.filter((r) => r.status === 'CONFIRMED' || r.status === 'SEATED').length;
    const activeWaitlistCount = state.waitlist.filter((w) => w.status === 'WAITING' || w.status === 'NOTIFIED').length;
    const depositsHeldPaisa = state.reservations
      .filter((r) => r.depositStatus === 'PAID')
      .reduce((s, r) => s + r.depositPaidPaisa, 0);
    const forfeitedNoShowPaisa = state.reservations
      .filter((r) => r.depositStatus === 'FORFEITED')
      .reduce((s, r) => s + r.depositPaidPaisa, 0);

    res.json({
      ok: true,
      stats: {
        activeReservationsCount,
        activeWaitlistCount,
        depositsHeldPaisa,
        forfeitedNoShowPaisa,
      },
      policy: state.policy,
      reservations: state.reservations.slice(0, 80),
      waitlist: state.waitlist.slice(0, 80),
      tables: (scope.db.tables || []).map((t) => ({ id: t.id, name: t.name, seats: t.seats, status: t.status })),
    });
  });

  // Owner-set deposit policy (party size / deposit per guest / hold window).
  // Read stays in /overview for till roles; writing is owner-only + audited.
  router.put('/policy', deps.ownerOnly || deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantReservationsState(scope.tenantId);
    const result = updateReservationPolicy(state, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    const fmt = (p: typeof result.policy) =>
      `party ${p.minPartyForDeposit}+, deposit Rs ${Math.round(p.depositPerGuestPaisa / 100)}/guest, hold ${p.holdWindowMinutes} min`;
    deps.recordAudit?.(
      'RESERVATION_POLICY_UPDATED',
      `Reservation policy changed by ${scope.user?.name || 'Owner'} (${scope.user?.role || 'OWNER'}): ${fmt(result.previous)} -> ${fmt(result.policy)}.`
    );
    res.json({ ok: true, policy: result.policy, previous: result.previous });
  });

  router.post('/reservations', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantReservationsState(scope.tenantId);
    const b = req.body || {};
    const result = createTableReservation(state, scope.db, {
      guestName: b.guestName,
      guestPhone: b.guestPhone,
      partySize: Number(b.partySize || 0),
      reservationDate: b.reservationDate,
      slotTime: b.slotTime,
      durationMins: b.durationMins,
      tableId: b.tableId,
      specialRequests: b.specialRequests,
      actor: scope.user?.name || 'Hostess',
    });
    if (!result.ok) {
      res.status(result.error === 'TABLE_TIME_CONFLICT' ? 409 : 400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.post('/reservations/:id/deposit', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantReservationsState(scope.tenantId);
    const result = recordReservationDeposit(state, String(req.params.id || ''), Number(req.body?.amountPaisa || 0));
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  router.patch('/reservations/:id/status', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantReservationsState(scope.tenantId);
    const allowed: ReservationStatus[] = ['CONFIRMED', 'SEATED', 'COMPLETED', 'NO_SHOW', 'CANCELLED'];
    const status = String(req.body?.status || '').toUpperCase() as ReservationStatus;
    if (!allowed.includes(status)) {
      res.status(400).json({ error: 'INVALID_STATUS', message: 'Invalid reservation status.' });
      return;
    }
    const result = updateReservationStatus(state, scope.db, String(req.params.id || ''), status);
    if (!result.ok) {
      res.status(404).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/waitlist', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantReservationsState(scope.tenantId);
    const b = req.body || {};
    const result = addWaitlistGuest(state, {
      guestName: b.guestName,
      guestPhone: b.guestPhone,
      partySize: Number(b.partySize || 0),
      quotedWaitMins: b.quotedWaitMins,
      seatingPreference: b.seatingPreference,
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.post('/waitlist/:id/notify', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantReservationsState(scope.tenantId);
    const brandName =
      scope.db.enterpriseProfile?.brandName ||
      scope.db.enterpriseProfile?.legalName ||
      'Rektrs Dining';
    const result = notifyWaitlistGuest(state, String(req.params.id || ''), brandName);
    if (!result.ok) {
      res.status(404).json(result);
      return;
    }
    if (deps.onSendTableReadyAlert) {
      deps.onSendTableReadyAlert(result.entry.guestPhone, result.entry.guestName, result.alertMessage);
    }
    res.json(result);
  });

  router.patch('/waitlist/:id/seat', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantReservationsState(scope.tenantId);
    const result = seatWaitlistGuest(state, scope.db, String(req.params.id || ''), String(req.body?.tableId || ''));
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  router.patch('/waitlist/:id/cancel', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantReservationsState(scope.tenantId);
    const entry = state.waitlist.find((w) => w.id === req.params.id);
    if (!entry) {
      res.status(404).json({ error: 'WAITLIST_NOT_FOUND', message: 'Waitlist entry not found.' });
      return;
    }
    entry.status = 'CANCELLED';
    res.json({ ok: true, entry });
  });

  return router;
}
