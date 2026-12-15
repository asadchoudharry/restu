import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  buildFranchiseMultiBranchRollup,
  createGuestWaiterCall,
  createPublicTableQrOrder,
  getTenantTableQrExpoState,
  verifyExpoHandover,
} from '../server/services/table-qr-and-expo.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 22 Unit: Table QR Self-Ordering (Non-Filer 0% tax), Waiter Calls, Expo Handover & Franchise Rollup', () => {
  const db = createInitialDatabase();
  (db as typeof db & { businessProfile?: { taxMode: string } }).businessProfile = { taxMode: 'NONE' };
  const state = getTenantTableQrExpoState(`test-phase22-${Date.now()}`);

  const item = db.catalog.find((m) => !m.soldOut86)!;
  const tableId = db.tables[0]?.id || 'T-01';

  const qrRes = createPublicTableQrOrder(state, db, {
    tableId,
    guestName: 'Hamza',
    items: [{ menuItemId: item.id, qty: 2 }],
  });
  assert.equal(qrRes.ok, true);
  if (qrRes.ok) {
    assert.equal(qrRes.order.taxPaisa, 0, 'Non-Filer taxMode=NONE must enforce 0% tax on Table QR orders');
    assert.equal(qrRes.order.subtotalPaisa, item.pricePaisa * 2);

    // Expo handover blocks when itemsVerified is false
    const blocked = verifyExpoHandover(state, {
      orderId: qrRes.order.id,
      itemsVerified: false,
      condimentsPacked: true,
      tamperSealApplied: false,
      handoverTarget: 'WAITER',
      actor: 'Expo Ali',
    });
    assert.equal(blocked.ok, false);

    // Expo handover succeeds when itemsVerified is true
    const ok = verifyExpoHandover(state, {
      orderId: qrRes.order.id,
      itemsVerified: true,
      condimentsPacked: true,
      tamperSealApplied: false,
      handoverTarget: 'WAITER',
      actor: 'Expo Ali',
    });
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.order.status, 'HANDED_OVER');
      assert.equal(ok.order.expoChecklist.handoverBy, 'Expo Ali');
    }
  }

  const call = createGuestWaiterCall(state, db, { tableId, kind: 'REQUEST_BILL', note: 'Need card machine' });
  assert.equal(call.status, 'OPEN');

  const rollup = buildFranchiseMultiBranchRollup(db, state);
  assert.ok(rollup.branchCount >= 1);
  assert.equal(rollup.openWaiterCalls, 1);
});

test('Phase 22 Live HTTP E2E: Public Table QR Order & Waiter Call, Fail-Closed Expo, and Authenticated Handover & Rollup', async () => {
  const port = 3800 + Math.floor(Math.random() * 400);
  const secret = 'phase22-live-e2e-signing-secret-32chars!!';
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
    assert.ok(ready, 'Express server must boot cleanly for Phase 22 E2E');

    // 1. Public Table QR Menu (unauthenticated)
    const tblRes = await fetch(`${base}/api/v1/table-qr-expo/public/table/T-01`);
    assert.equal(tblRes.status, 200, 'GET /public/table/T-01 must return 200 without auth');
    const tblJson = (await tblRes.json()) as { menu: Array<{ id: string }> };
    assert.ok(tblJson.menu.length > 0);

    // 2. Public Table QR Order (unauthenticated)
    const ordRes = await fetch(`${base}/api/v1/table-qr-expo/public/table/T-01/order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ guestName: 'Walk-in QR Guest', items: [{ menuItemId: tblJson.menu[0].id, qty: 1 }] }),
    });
    assert.equal(ordRes.status, 201, `Public QR order must return 201 (got ${ordRes.status})`);
    const ordJson = (await ordRes.json()) as { order: { id: string } };

    // 3. Public Guest Waiter Call (unauthenticated)
    const callRes = await fetch(`${base}/api/v1/table-qr-expo/public/table/T-01/call-waiter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ kind: 'CALL_WAITER', note: 'Extra napkins please' }),
    });
    assert.equal(callRes.status, 201, 'Public waiter call must return 201');
    const callJson = (await callRes.json()) as { call: { id: string } };

    // 4. Protected Expo & Franchise endpoints fail closed (401)
    for (const ep of ['/api/v1/table-qr-expo/expo/board', '/api/v1/table-qr-expo/franchise/summary']) {
      const r = await fetch(`${base}${ep}`);
      assert.equal(r.status, 401, `Unauthenticated ${ep} must fail closed with 401`);
    }

    // 5. Authenticated Owner/Staff verifies handover, resolves call, and fetches franchise rollup
    const ownerCookie = signZillBillCookie(
      {
        uid: 'owner-e2e-22',
        email: 'owner@restaurant.pk',
        name: 'Branch Manager',
        master_admin: false,
        exp: Date.now() + 3600_000,
      },
      secret
    );

    const boardRes = await fetch(`${base}/api/v1/table-qr-expo/expo/board`, { headers: { Cookie: ownerCookie } });
    assert.equal(boardRes.status, 200, 'Authenticated Expo board must return 200');

    const hvRes = await fetch(`${base}/api/v1/table-qr-expo/expo/orders/${ordJson.order.id}/verify-handover`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ itemsVerified: true, condimentsPacked: true, tamperSealApplied: false, handoverTarget: 'WAITER' }),
    });
    assert.equal(hvRes.status, 200, 'Expo handover verification must return 200');

    const resCall = await fetch(`${base}/api/v1/table-qr-expo/expo/waiter-calls/${callJson.call.id}/resolve`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, Origin: base },
    });
    assert.equal(resCall.status, 200, 'Waiter call resolve must return 200');

    const frRes = await fetch(`${base}/api/v1/table-qr-expo/franchise/summary`, { headers: { Cookie: ownerCookie } });
    assert.equal(frRes.status, 200, 'Franchise multi-branch summary must return 200');
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
  }
});
