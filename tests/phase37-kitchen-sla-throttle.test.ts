import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  acknowledgeBottleneckAlert,
  applyDynamicDeliveryThrottle,
  autoApplyPeakThrottling,
  buildKitchenSlaForecast,
  getTenantKitchenSlaState,
  scanAndLogBottleneckAlerts,
  upsertStationSlaProfile,
} from '../server/services/kitchen-sla-throttle-engine.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 37 Unit: Kitchen SLA Forecast, Bottleneck Mitigation Guard, Aggregator Pause Sync & Auto-Peak Throttle', () => {
  const db = createInitialDatabase();
  const state = getTenantKitchenSlaState(`test-phase37-${Date.now()}`);
  // Stations start with an empty queue; simulate a real peak explicitly.
  assert.ok(state.stations.every((s) => s.baseQueueTickets === 0));
  state.stations[0].baseQueueTickets = 10;

  // 1. Forecast & bottleneck scan
  const fc = buildKitchenSlaForecast(state, db);
  assert.equal(fc.stationForecasts.length, 5);
  assert.ok(fc.bottleneckStationsCount >= 1);

  const scan = scanAndLogBottleneckAlerts(state, db);
  assert.ok(scan.newAlerts.length >= 1);
  const firstAlert = scan.newAlerts[0]!;

  // 2. Mitigate alert + duplicate ALREADY_MITIGATED guard
  const mit1 = acknowledgeBottleneckAlert(state, firstAlert.id, 'Added 2nd grill chef');
  assert.equal(mit1.ok, true);
  const mit2 = acknowledgeBottleneckAlert(state, firstAlert.id, 'Retry');
  assert.equal(mit2.ok, false);
  if (!mit2.ok) assert.equal(mit2.code, 'ALREADY_MITIGATED');

  // 3. Manual PAUSED_BUSY throttle syncs db.aggregators[].paused = true
  const fp = db.aggregators.find((a) => a.id === 'FOODPANDA')!;
  const thr = applyDynamicDeliveryThrottle(state, db, {
    channelCode: 'FOODPANDA',
    throttleStatus: 'PAUSED_BUSY',
    extraThrottleMinutes: 30,
    reason: 'Peak grill saturation',
  });
  assert.equal(thr.ok, true);
  assert.equal(fp.paused, true);

  // 4. Auto-apply peak throttling updates channels cleanly
  const auto = autoApplyPeakThrottling(state, db);
  assert.ok(['CRITICAL_THROTTLE', 'WARNING_BUFFER', 'NORMAL_RESTORED'].includes(auto.modeApplied));
  assert.ok(auto.updatedChannels.length >= 1);

  // 5. Update station capacity profile
  const up = upsertStationSlaProfile(state, {
    stationCode: 'GRILL_BBQ',
    maxConcurrentTickets: 14,
    targetPrepMinutes: 16,
    warningLoadPct: 75,
    criticalLoadPct: 95,
  });
  assert.equal(up.ok, true);
  if (up.ok) assert.equal(up.station.maxConcurrentTickets, 14);
});

test('Phase 37 Live HTTP E2E: Fail-Closed Auth, SLA Overview, Bottleneck Scan/Mitigate 409 Guard & Auto-Balance Throttle', async () => {
  const port = 9400 + Math.floor(Math.random() * 400);
  const secret = 'phase37-live-e2e-signing-secret-32chars!!';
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
        const res = await fetch(`${base}/api/health`);
        if (res.ok) {
          ready = true;
          break;
        }
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(ready, true, 'Server must boot cleanly for Phase 37 E2E');

    // 0. Fail-closed auth check
    const unauth = await fetch(`${base}/api/v1/kitchen-sla/overview`);
    assert.equal(unauth.status, 401);

    const cookie = signZillBillCookie(
      {
        uid: 'owner-phase37',
        email: 'owner@zillbill.pk',
        name: 'Branch Owner',
        role: 'OWNER',
        tenantId: 'rektrs-flagship',
        iat: Date.now(),
        exp: Date.now() + 3600_000,
      },
      secret
    );
    const headers = {
      'Content-Type': 'application/json',
      Cookie: cookie,
      Origin: base,
    };

    // 1. GET /overview
    const ov = await fetch(`${base}/api/v1/kitchen-sla/overview`, { headers });
    assert.equal(ov.status, 200);
    const ovJson = (await ov.json()) as { ok: boolean; stationForecasts: unknown[] };
    assert.equal(ovJson.ok, true);
    assert.equal(ovJson.stationForecasts.length, 5);

    // 2. PUT /stations
    const stRes = await fetch(`${base}/api/v1/kitchen-sla/stations`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        stationCode: 'TANDOOR',
        maxConcurrentTickets: 20,
        targetPrepMinutes: 9,
        warningLoadPct: 80,
        criticalLoadPct: 95,
        baseQueueTickets: 25,
      }),
    });
    assert.equal(stRes.status, 200);

    // 3. POST /alerts/scan & PATCH /alerts/:id/mitigate (+ 409 duplicate guard)
    const scanRes = await fetch(`${base}/api/v1/kitchen-sla/alerts/scan`, {
      method: 'POST',
      headers,
    });
    assert.equal(scanRes.status, 200);
    const scanJson = (await scanRes.json()) as {
      ok: boolean;
      activeAlerts: Array<{ id: string }>;
    };
    assert.ok(scanJson.activeAlerts.length >= 1);
    const alertId = scanJson.activeAlerts[0]!.id;

    const mit1 = await fetch(`${base}/api/v1/kitchen-sla/alerts/${alertId}/mitigate`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ actionTaken: 'E2E crew shift' }),
    });
    assert.equal(mit1.status, 200);

    const mit2 = await fetch(`${base}/api/v1/kitchen-sla/alerts/${alertId}/mitigate`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ actionTaken: 'Duplicate' }),
    });
    assert.equal(mit2.status, 409);

    // 4. POST /throttle/apply & POST /throttle/auto-balance
    const thrRes = await fetch(`${base}/api/v1/kitchen-sla/throttle/apply`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        channelCode: 'FOODPANDA',
        throttleStatus: 'EXTENDED_ETA',
        extraThrottleMinutes: 15,
        reason: 'E2E peak test',
      }),
    });
    assert.equal(thrRes.status, 200);

    const autoRes = await fetch(`${base}/api/v1/kitchen-sla/throttle/auto-balance`, {
      method: 'POST',
      headers,
    });
    assert.equal(autoRes.status, 200);
  } finally {
    child.kill('SIGTERM');
  }
});
