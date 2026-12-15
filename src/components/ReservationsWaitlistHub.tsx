import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  RefreshCw,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';

interface TableReservationRecord {
  id: string;
  bookingCode: string;
  guestName: string;
  guestPhone: string;
  partySize: number;
  reservationDate: string;
  slotTime: string;
  durationMins: number;
  tableId: string;
  tableName: string;
  depositRequiredPaisa: number;
  depositPaidPaisa: number;
  depositStatus: 'NOT_REQUIRED' | 'PENDING' | 'PAID' | 'APPLIED_TO_BILL' | 'FORFEITED' | 'REFUNDED';
  status: 'CONFIRMED' | 'SEATED' | 'COMPLETED' | 'NO_SHOW' | 'CANCELLED';
  specialRequests?: string;
}

interface WaitlistEntryRecord {
  id: string;
  ticketNumber: string;
  guestName: string;
  guestPhone: string;
  partySize: number;
  quotedWaitMins: number;
  seatingPreference: 'ANY' | 'INDOOR' | 'OUTDOOR' | 'FAMILY_HALL';
  status: 'WAITING' | 'NOTIFIED' | 'SEATED' | 'CANCELLED';
  assignedTableId?: string;
  lastAlertMessage?: string;
}

interface ReservationsOverviewPayload {
  stats: {
    activeReservationsCount: number;
    activeWaitlistCount: number;
    depositsHeldPaisa: number;
    forfeitedNoShowPaisa: number;
  };
  policy: {
    minPartyForDeposit: number;
    depositPerGuestPaisa: number;
    holdWindowMinutes: number;
  };
  reservations: TableReservationRecord[];
  waitlist: WaitlistEntryRecord[];
  tables: Array<{ id: string; name: string; seats: number; status: string }>;
}

export const ReservationsWaitlistHub: React.FC<{ ctx: SystemContextPayload }> = ({ ctx }) => {
  const [subTab, setSubTab] = useState<'RESERVATIONS' | 'WAITLIST'>('RESERVATIONS');
  const [overview, setOverview] = useState<ReservationsOverviewPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const tables = overview?.tables || ctx.tables || [];
  const defaultTableId = tables[0]?.id || '';

  // Reservation Form
  const [rsvGuestName, setRsvGuestName] = useState('');
  const [rsvGuestPhone, setRsvGuestPhone] = useState('');
  const [rsvPartySize, setRsvPartySize] = useState('6');
  const [rsvDate, setRsvDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [rsvTime, setRsvTime] = useState('20:00');
  const [rsvTableId, setRsvTableId] = useState(defaultTableId);
  const [rsvNotes, setRsvNotes] = useState('');

  // Waitlist Form
  const [wlGuestName, setWlGuestName] = useState('');
  const [wlGuestPhone, setWlGuestPhone] = useState('');
  const [wlPartySize, setWlPartySize] = useState('4');
  const [wlWaitMins, setWlWaitMins] = useState('20');
  const [wlZone, setWlZone] = useState<WaitlistEntryRecord['seatingPreference']>('FAMILY_HALL');
  const [seatTableByEntry, setSeatTableByEntry] = useState<Record<string, string>>({});

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/reservations-waitlist/overview', { credentials: 'include' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Failed to load reservations & waitlist.');
      setOverview(data as ReservationsOverviewPayload);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load Hostess Desk.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleCreateReservation = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch('/api/v1/reservations-waitlist/reservations', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          guestName: rsvGuestName,
          guestPhone: rsvGuestPhone,
          partySize: Number(rsvPartySize),
          reservationDate: rsvDate,
          slotTime: rsvTime,
          tableId: rsvTableId || defaultTableId,
          specialRequests: rsvNotes,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Reservation failed.');
      const depMsg =
        data.reservation.depositRequiredPaisa > 0
          ? ` · Deposit required: ${formatPKR(data.reservation.depositRequiredPaisa)}`
          : '';
      setToast(`Booked ${data.reservation.bookingCode} (${data.reservation.tableName})${depMsg}.`);
      setRsvGuestName('');
      setRsvGuestPhone('');
      setRsvNotes('');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Booking failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCollectDeposit = async (rsv: TableReservationRecord) => {
    const remaining = Math.max(0, rsv.depositRequiredPaisa - rsv.depositPaidPaisa);
    if (remaining <= 0) return;
    setBusy(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch(`/api/v1/reservations-waitlist/reservations/${encodeURIComponent(rsv.id)}/deposit`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amountPaisa: remaining }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Deposit capture failed.');
      setToast(`Deposit ${formatPKR(remaining)} collected for ${data.reservation.bookingCode}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Deposit failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleReservationStatus = async (rsvId: string, status: TableReservationRecord['status']) => {
    setBusy(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch(`/api/v1/reservations-waitlist/reservations/${encodeURIComponent(rsvId)}/status`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Status update failed.');
      setToast(
        `${data.reservation.bookingCode} → ${data.reservation.status} (Deposit: ${data.reservation.depositStatus}).`
      );
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddWaitlist = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch('/api/v1/reservations-waitlist/waitlist', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          guestName: wlGuestName,
          guestPhone: wlGuestPhone,
          partySize: Number(wlPartySize),
          quotedWaitMins: Number(wlWaitMins),
          seatingPreference: wlZone,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Failed to add to waitlist.');
      setToast(`Added ${data.entry.guestName} to waitlist (${data.entry.ticketNumber}).`);
      setWlGuestName('');
      setWlGuestPhone('');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Waitlist error.');
    } finally {
      setBusy(false);
    }
  };

  const handleNotifyWaitlist = async (id: string) => {
    setBusy(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch(`/api/v1/reservations-waitlist/waitlist/${encodeURIComponent(id)}/notify`, {
        method: 'POST',
        credentials: 'include',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Failed to notify guest.');
      setToast(`Table-Ready SMS/WhatsApp queued for ${data.entry.guestName} (${data.entry.ticketNumber}).`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Notification failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSeatWaitlist = async (entry: WaitlistEntryRecord) => {
    const targetTable = seatTableByEntry[entry.id] || defaultTableId;
    if (!targetTable) return;
    setBusy(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch(`/api/v1/reservations-waitlist/waitlist/${encodeURIComponent(entry.id)}/seat`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tableId: targetTable }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Failed to seat guest.');
      setToast(`${data.entry.guestName} seated at table ${targetTable}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Seat action failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelWaitlist = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/reservations-waitlist/waitlist/${encodeURIComponent(id)}/cancel`, {
        method: 'PATCH',
        credentials: 'include',
      });
      if (!res.ok) throw new Error('Cancel failed.');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cancel failed.');
    } finally {
      setBusy(false);
    }
  };

  const stats = overview?.stats;
  const policy = overview?.policy;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
            <Calendar className="w-5 h-5 text-emerald-600" />
            Hostess Desk: Reservations, Waitlist &amp; No-Show Deposit Policy
          </h2>
          <p className="text-xs text-slate-500">
            Overlap-safe table bookings, automatic deposit policy
            {policy ? ` (${formatPKR(policy.depositPerGuestPaisa)}/guest for ${policy.minPartyForDeposit}+ guests)` : ''},
            live waitlist queue, and SMS/WhatsApp Table-Ready alerts.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {stats && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] font-bold uppercase text-slate-500">Active Reservations</div>
            <div className="text-xl font-black text-slate-900 mt-1">{stats.activeReservationsCount}</div>
            <div className="text-xs text-slate-500 mt-0.5">Confirmed &amp; seated</div>
          </div>
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5">
            <div className="text-[11px] font-bold uppercase text-indigo-700">Live Waitlist Queue</div>
            <div className="text-xl font-black text-indigo-900 mt-1">{stats.activeWaitlistCount}</div>
            <div className="text-xs text-indigo-700 mt-0.5">Waiting / notified walk-ins</div>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5">
            <div className="text-[11px] font-bold uppercase text-emerald-700">Deposits Held</div>
            <div className="text-xl font-black text-emerald-900 mt-1">{formatPKR(stats.depositsHeldPaisa)}</div>
            <div className="text-xs text-emerald-700 mt-0.5">Applied to bill on seating</div>
          </div>
          <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-3.5">
            <div className="text-[11px] font-bold uppercase text-rose-700">Forfeited No-Show Fees</div>
            <div className="text-xl font-black text-rose-900 mt-1">{formatPKR(stats.forfeitedNoShowPaisa)}</div>
            <div className="text-xs text-rose-700 mt-0.5">No-show revenue protection</div>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}
      {toast && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {toast}
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        <button
          type="button"
          onClick={() => setSubTab('RESERVATIONS')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer ${
            subTab === 'RESERVATIONS' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
          }`}
        >
          <Calendar className="w-3.5 h-3.5" /> 1. Table Reservations &amp; Deposits
        </button>
        <button
          type="button"
          onClick={() => setSubTab('WAITLIST')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer ${
            subTab === 'WAITLIST' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
          }`}
        >
          <Users className="w-3.5 h-3.5" /> 2. Live Waitlist &amp; SMS/WhatsApp Alerts
        </button>
      </div>

      {/* SUB-TAB 1: RESERVATIONS */}
      {subTab === 'RESERVATIONS' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <form onSubmit={handleCreateReservation} className="xl:col-span-4 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">New Table Reservation</h3>
            <input
              required
              value={rsvGuestName}
              onChange={(e) => setRsvGuestName(e.target.value)}
              placeholder="Guest Name (e.g. Bilal Ahmed)"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            <input
              required
              value={rsvGuestPhone}
              onChange={(e) => setRsvGuestPhone(e.target.value)}
              placeholder="Mobile (0300-XXXXXXX)"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            <div className="grid grid-cols-3 gap-2">
              <input
                type="number"
                min={1}
                max={50}
                required
                value={rsvPartySize}
                onChange={(e) => setRsvPartySize(e.target.value)}
                placeholder="Guests"
                className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
              />
              <input
                type="date"
                required
                value={rsvDate}
                onChange={(e) => setRsvDate(e.target.value)}
                className="rounded-lg border border-slate-300 px-2 py-2 text-xs"
              />
              <input
                type="time"
                required
                value={rsvTime}
                onChange={(e) => setRsvTime(e.target.value)}
                className="rounded-lg border border-slate-300 px-2 py-2 text-xs"
              />
            </div>
            <select
              value={rsvTableId}
              onChange={(e) => setRsvTableId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
            >
              {tables.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.seats} seats · {t.status})
                </option>
              ))}
            </select>
            <input
              value={rsvNotes}
              onChange={(e) => setRsvNotes(e.target.value)}
              placeholder="Special requests (high chair, birthday cake...)"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            <button
              disabled={busy}
              type="submit"
              className="w-full py-2.5 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            >
              Confirm Table Booking
            </button>
          </form>

          <div className="xl:col-span-8 space-y-3">
            {(overview?.reservations || []).length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-xs text-slate-500">
                No table reservations yet. Create your first booking on the left.
              </div>
            ) : (
              (overview?.reservations || []).map((r) => (
                <div key={r.id} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-black text-slate-900">{r.bookingCode}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            r.status === 'SEATED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : r.status === 'NO_SHOW'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-indigo-100 text-indigo-800'
                          }`}
                        >
                          {r.status}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold">
                          {r.tableName}
                        </span>
                      </div>
                      <div className="text-sm font-bold text-slate-900 mt-0.5">
                        {r.guestName} · {r.guestPhone} ({r.partySize} guests)
                      </div>
                      <div className="text-xs text-slate-500">
                        {r.reservationDate} at <strong>{r.slotTime}</strong> ({r.durationMins} mins)
                        {r.specialRequests ? ` · ${r.specialRequests}` : ''}
                      </div>
                    </div>
                    <div className="text-right">
                      {r.depositRequiredPaisa > 0 ? (
                        <>
                          <div className="text-xs font-bold text-slate-900">
                            Deposit: {formatPKR(r.depositPaidPaisa)} / {formatPKR(r.depositRequiredPaisa)}
                          </div>
                          <span
                            className={`inline-block mt-0.5 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              r.depositStatus === 'FORFEITED'
                                ? 'bg-rose-100 text-rose-800'
                                : r.depositStatus === 'PAID' || r.depositStatus === 'APPLIED_TO_BILL'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {r.depositStatus}
                          </span>
                        </>
                      ) : (
                        <span className="text-[11px] text-slate-500">No deposit required</span>
                      )}
                    </div>
                  </div>

                  {r.status === 'CONFIRMED' && (
                    <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100">
                      {r.depositStatus === 'PENDING' && (
                        <button
                          disabled={busy}
                          type="button"
                          onClick={() => void handleCollectDeposit(r)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-bold cursor-pointer"
                        >
                          <CreditCard className="w-3.5 h-3.5" /> Collect Deposit
                        </button>
                      )}
                      <button
                        disabled={busy}
                        type="button"
                        onClick={() => void handleReservationStatus(r.id, 'SEATED')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                      >
                        <UserCheck className="w-3.5 h-3.5" /> Seat Guest
                      </button>
                      <button
                        disabled={busy}
                        type="button"
                        onClick={() => void handleReservationStatus(r.id, 'NO_SHOW')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" /> Mark No-Show
                      </button>
                      <button
                        disabled={busy}
                        type="button"
                        onClick={() => void handleReservationStatus(r.id, 'CANCELLED')}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-bold cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 2: WAITLIST */}
      {subTab === 'WAITLIST' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <form onSubmit={handleAddWaitlist} className="xl:col-span-4 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Add Walk-In to Waitlist</h3>
            <input
              required
              value={wlGuestName}
              onChange={(e) => setWlGuestName(e.target.value)}
              placeholder="Guest Name"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            <input
              required
              value={wlGuestPhone}
              onChange={(e) => setWlGuestPhone(e.target.value)}
              placeholder="WhatsApp / Mobile"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                min={1}
                max={30}
                required
                value={wlPartySize}
                onChange={(e) => setWlPartySize(e.target.value)}
                placeholder="Party Size"
                className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
              />
              <input
                type="number"
                min={5}
                max={180}
                value={wlWaitMins}
                onChange={(e) => setWlWaitMins(e.target.value)}
                placeholder="Wait (mins)"
                className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
              />
            </div>
            <select
              value={wlZone}
              onChange={(e) => setWlZone(e.target.value as WaitlistEntryRecord['seatingPreference'])}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
            >
              <option value="ANY">Any Seating</option>
              <option value="FAMILY_HALL">Family Hall</option>
              <option value="INDOOR">Indoor AC Hall</option>
              <option value="OUTDOOR">Outdoor / Rooftop</option>
            </select>
            <button
              disabled={busy}
              type="submit"
              className="w-full py-2.5 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            >
              Join Waitlist Queue
            </button>
          </form>

          <div className="xl:col-span-8 space-y-3">
            {(overview?.waitlist || []).length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-xs text-slate-500">
                Waitlist queue is empty.
              </div>
            ) : (
              (overview?.waitlist || []).map((w) => (
                <div key={w.id} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-black text-slate-900">{w.ticketNumber}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            w.status === 'SEATED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : w.status === 'NOTIFIED'
                              ? 'bg-indigo-100 text-indigo-800'
                              : w.status === 'CANCELLED'
                              ? 'bg-slate-100 text-slate-500'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {w.status}
                        </span>
                        <span className="text-[11px] font-semibold text-slate-600">{w.seatingPreference}</span>
                      </div>
                      <div className="text-sm font-bold text-slate-900 mt-0.5">
                        {w.guestName} · {w.guestPhone} ({w.partySize} guests)
                      </div>
                      <div className="text-xs text-slate-500 flex items-center gap-1">
                        <Clock className="w-3 h-3" /> Quoted wait: ~{w.quotedWaitMins} mins
                      </div>
                    </div>
                  </div>

                  {w.lastAlertMessage && (
                    <div className="rounded-lg bg-indigo-50 border border-indigo-200 px-3 py-2 text-[11px] text-indigo-900">
                      <strong>Sent Alert:</strong> {w.lastAlertMessage}
                    </div>
                  )}

                  {(w.status === 'WAITING' || w.status === 'NOTIFIED') && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                      <button
                        disabled={busy}
                        type="button"
                        onClick={() => void handleNotifyWaitlist(w.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold cursor-pointer"
                      >
                        <Bell className="w-3.5 h-3.5" /> Send Table-Ready SMS/WhatsApp
                      </button>
                      <select
                        value={seatTableByEntry[w.id] || defaultTableId}
                        onChange={(e) => setSeatTableByEntry((prev) => ({ ...prev, [w.id]: e.target.value }))}
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                      >
                        {tables.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name} ({t.seats}p)
                          </option>
                        ))}
                      </select>
                      <button
                        disabled={busy}
                        type="button"
                        onClick={() => void handleSeatWaitlist(w)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                      >
                        Seat Now
                      </button>
                      <button
                        disabled={busy}
                        type="button"
                        onClick={() => void handleCancelWaitlist(w.id)}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-600 text-xs font-bold cursor-pointer"
                      >
                        Guest Left
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
