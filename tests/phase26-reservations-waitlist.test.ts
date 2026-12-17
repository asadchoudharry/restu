import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  addWaitlistGuest,
  createTableReservation,
  getTenantReservationsState,
  notifyWaitlistGuest,
  recordReservationDeposit,
  seatWaitlistGuest,
  updateReservationStatus,
} from '../server/services/reservations-waitlist-engine.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 26 Unit: Table Overlap Protection, Deposit Policy, No-Show Forfeiture & Waitlist Table-Ready Flow', () => {
  const db = createInitialDatabase();
  const state = getTenantReservationsState(`test-phase26-${Date.now()}`);
  const table = db.tables[0]!;
  // Deposit starts at 0; tenant explicitly configures its deposit policy.
  assert.equal(state.policy.depositPerGuestPaisa, 0);
  state.policy.depositPerGuestPaisa = 50_000;

  // 1. Party of 8 triggers automatic deposit policy (8 * 50,000 = 400,000 paisa)
  const r1 = createTableReservation(state, db, {
    guestName: 'Usman Family',
    guestPhone: '03001112233',
    partySize: 8,
    reservationDate: '2026-12-16',
    slotTime: '20:00',
    durationMins: 90,
    tableId: table.id,
    actor: 'Hostess',
  });
  assert.equal(r1.ok, true);
  if (!r1.ok) return;
  assert.equal(r1.reservation.depositRequiredPaisa, 400_000);
  assert.equal(r1.reservation.depositStatus, 'PENDING');

  // 2. Overlapping booking on same table must be rejected
  const overlap = createTableReservation(state, db, {
    guestName: 'Conflict Guest',
    guestPhone: '03009998877',
    partySize: 4,
    reservationDate: '2026-12-16',
    slotTime: '20:45',
    tableId: table.id,
    actor: 'Hostess',
  });
  assert.equal(overlap.ok, false);
  if (!overlap.ok) assert.equal(overlap.error, 'TABLE_TIME_CONFLICT');

  // 3. Collect deposit + mark NO_SHOW -> deposit automatically forfeited
  const dep = recordReservationDeposit(state, r1.reservation.id, 400_000);
  assert.equal(dep.ok, true);
  if (dep.ok) assert.equal(dep.reservation.depositStatus, 'PAID');

  const ns = updateReservationStatus(state, db, r1.reservation.id, 'NO_SHOW');
  assert.equal(ns.ok, true);
  if (ns.ok) {
    assert.equal(ns.reservation.status, 'NO_SHOW');
    assert.equal(ns.reservation.depositStatus, 'FORFEITED');
  }

  // 4. Waitlist WAITING -> NOTIFIED -> SEATED
  const wl = addWaitlistGuest(state, {
    guestName: 'Zainab Walk-in',
    guestPhone: '03214445566',
    partySize: 4,
    quotedWaitMins: 15,
    seatingPreference: 'FAMILY_HALL',
  });
  assert.equal(wl.ok, true);
  if (!wl.ok) return;

  const notif = notifyWaitlistGuest(state, wl.entry.id, 'Spice Haven');
  assert.equal(notif.ok, true);
  if (notif.ok) {
    assert.equal(notif.entry.status, 'NOTIFIED');
    assert.ok(notif.alertMessage.includes('Spice Haven'));
  }

  const seated = seatWaitlistGuest(state, db, wl.entry.id, table.id);
  assert.equal(seated.ok, true);
  if (seated.ok) {
    assert.equal(seated.entry.status, 'SEATED');
    assert.equal(table.status, 'OCCUPIED');
  }
});

test('Phase 26 Live HTTP E2E: Fail-Closed Auth, Reservation Overlap 409, Deposit Forfeiture & Waitlist Notify/Seat', async () => {
  const port = 5400 + Math.floor(Math.random() * 400);
  const secret = 'phase26-live-e2e-signing-secret-32chars!!';
  const base = `http://127.0.0.1:${port}`;

  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'test',
      SESSION_SIGNING_SECRET: secret,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    let ready = false;
    for (let i = 0; i < 160; i++) {
      try {
        const r = await fetch(`${base}/api/health`);
        if (r.ok) {
          ready = true;
          break;
        }
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.ok(ready, 'Express server must boot cleanly for Phase 26 E2E');

    const unauth = await fetch(`${base}/api/v1/reservations-waitlist/overview`);
    assert.equal(unauth.status, 401, 'Unauthenticated /reservations-waitlist/overview must return 401');

    const ownerCookie = signZillBillCookie(
      {
        uid: 'owner-e2e-26',
        email: 'owner@restaurant.pk',
        name: 'Hostess Manager',
        master_admin: false,
        exp: Date.now() + 3600_000,
      },
      secret
    );

    const ov0 = await fetch(`${base}/api/v1/reservations-waitlist/overview`, { headers: { Cookie: ownerCookie } });
    assert.equal(ov0.status, 200);
    const ov0Json = (await ov0.json()) as { tables: Array<{ id: string }> };
    const tableId = ov0Json.tables[0]?.id;
    assert.ok(tableId, 'Tables must exist');

    // 1. Create reservation (deposit policy starts at 0 until configured)
    const rRes = await fetch(`${base}/api/v1/reservations-waitlist/reservations`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({
        guestName: 'Hamza Dinner',
        guestPhone: '03005556677',
        partySize: 6,
        reservationDate: '2026-12-22',
        slotTime: '19:30',
        tableId,
      }),
    });
    assert.equal(rRes.status, 201);
    const rJson = (await rRes.json()) as { reservation: { id: string; depositRequiredPaisa: number } };
    assert.equal(rJson.reservation.depositRequiredPaisa, 0);

    // 2. Overlap returns 409
    const dupRes = await fetch(`${base}/api/v1/reservations-waitlist/reservations`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({
        guestName: 'Overlap Guest',
        guestPhone: '03001231234',
        partySize: 2,
        reservationDate: '2026-12-22',
        slotTime: '20:00',
        tableId,
      }),
    });
    assert.equal(dupRes.status, 409, 'Overlapping booking must return 409');

    // 3. Collect deposit & mark NO_SHOW
    const depRes = await fetch(`${base}/api/v1/reservations-waitlist/reservations/${rJson.reservation.id}/deposit`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ amountPaisa: 300_000 }),
    });
    assert.equal(depRes.status, 200);

    const nsRes = await fetch(`${base}/api/v1/reservations-waitlist/reservations/${rJson.reservation.id}/status`, {
      method: 'PATCH',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ status: 'NO_SHOW' }),
    });
    assert.equal(nsRes.status, 200);
    const nsJson = (await nsRes.json()) as { reservation: { depositStatus: string } };
    assert.equal(nsJson.reservation.depositStatus, 'FORFEITED');

    // 4. Waitlist add -> notify -> seat
    const wlRes = await fetch(`${base}/api/v1/reservations-waitlist/waitlist`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ guestName: 'Aisha Walk-in', guestPhone: '03331112233', partySize: 3 }),
    });
    assert.equal(wlRes.status, 201);
    const wlJson = (await wlRes.json()) as { entry: { id: string } };

    const notRes = await fetch(`${base}/api/v1/reservations-waitlist/waitlist/${wlJson.entry.id}/notify`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, Origin: base },
    });
    assert.equal(notRes.status, 200);

    const seatRes = await fetch(`${base}/api/v1/reservations-waitlist/waitlist/${wlJson.entry.id}/seat`, {
      method: 'PATCH',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ tableId }),
    });
    assert.equal(seatRes.status, 200);
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
  }
});
