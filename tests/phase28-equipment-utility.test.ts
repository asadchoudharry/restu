import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createInitialDatabase } from '../server/seed.ts';
import {
  completeMaintenanceTicket,
  computePreventiveAlerts,
  createMaintenanceTicket,
  getTenantEquipmentUtilityState,
  logUtilityMeterReading,
  registerKitchenAsset,
} from '../server/services/equipment-utility-engine.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 28 Unit: Kitchen Asset Preventive Alerts, Breakdown GL Expense Posting & Utility Meter Guard', () => {
  const db = createInitialDatabase();
  const state = getTenantEquipmentUtilityState(`test-phase28-${Date.now()}`);

  // 1. Register asset with past lastServicedAt so preventive service is OVERDUE
  const pastDate = new Date(Date.now() - 120 * 86_400_000).toISOString().slice(0, 10);
  const a1 = registerKitchenAsset(state, {
    name: 'Walk-in Deep Freezer #1',
    category: 'REFRIGERATION',
    location: 'Cold Store',
    purchaseCostPaisa: 45000000,
    serviceIntervalDays: 90,
    lastServicedAt: pastDate,
  });
  assert.equal(a1.ok, true);
  if (!a1.ok) return;

  const alertsBefore = computePreventiveAlerts(state);
  assert.ok(alertsBefore.some((al) => al.assetId === a1.asset.id && al.alertType === 'SERVICE_OVERDUE'));

  // 2. Open CRITICAL breakdown ticket -> marks asset OUT_OF_ORDER
  const t1 = createMaintenanceTicket(state, {
    assetId: a1.asset.id,
    type: 'BREAKDOWN',
    priority: 'CRITICAL',
    description: 'Compressor relay failed',
    createdBy: 'Head Chef',
  });
  assert.equal(t1.ok, true);
  if (!t1.ok) return;
  assert.equal(a1.asset.status, 'OUT_OF_ORDER');

  // 3. Complete ticket with cost -> restores OPERATIONAL, updates nextServiceDueAt, posts balanced GL journal
  const journalsBefore = db.journals.length;
  const done = completeMaintenanceTicket(state, db, t1.ticket.id, {
    costPaisa: 850000, // PKR 8,500
    downtimeMinutes: 60,
    resolutionNotes: 'Replaced starter relay and recharged R404A gas',
    paymentSource: 'CASH',
    completedBy: 'Manager',
  });
  assert.equal(done.ok, true);
  if (!done.ok) return;
  assert.equal(a1.asset.status, 'OPERATIONAL');
  assert.ok(done.journalId);
  assert.equal(db.journals.length, journalsBefore + 1);
  const posted = db.journals[0]!;
  const dr = posted.lines.reduce((s, l) => s + l.debitPaisa, 0);
  const cr = posted.lines.reduce((s, l) => s + l.creditPaisa, 0);
  assert.equal(dr, 850000);
  assert.equal(cr, 850000);

  // 4. Utility meter reading blocks rollback unless meterReset=true
  const badMeter = logUtilityMeterReading(state, {
    utilityType: 'ELECTRICITY_KWH',
    meterName: 'WAPDA Main',
    previousReading: 5000,
    currentReading: 4900,
    unitRatePaisa: 6200,
    loggedBy: 'Supervisor',
  });
  assert.equal(badMeter.ok, false);

  const okMeter = logUtilityMeterReading(state, {
    utilityType: 'ELECTRICITY_KWH',
    meterName: 'WAPDA Main',
    previousReading: 5000,
    currentReading: 5150,
    unitRatePaisa: 6200, // PKR 62/kWh
    loggedBy: 'Supervisor',
  });
  assert.equal(okMeter.ok, true);
  if (okMeter.ok) {
    assert.equal(okMeter.reading.consumedUnits, 150);
    assert.equal(okMeter.reading.totalCostPaisa, 930000); // PKR 9,300
  }
});

test('Phase 28 Live HTTP E2E: Fail-Closed Auth, Asset Register, Ticket GL Completion & Utility Readings', async () => {
  const port = 6200 + Math.floor(Math.random() * 400);
  const secret = 'phase28-live-e2e-signing-secret-32chars!!';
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
    for (let i = 0; i < 40; i++) {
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
    assert.ok(ready, 'Express server must boot cleanly for Phase 28 E2E');

    // 1. Fail-closed unauthenticated check
    const unauth = await fetch(`${base}/api/v1/equipment-utility/overview`);
    assert.equal(unauth.status, 401, 'Unauthenticated /equipment-utility/overview must return 401');

    const cookie = signZillBillCookie(
      {
        uid: 'owner-phase28',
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

    // 2. Register kitchen asset
    const assetRes = await fetch(`${base}/api/v1/equipment-utility/assets`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Commercial Convection Oven #2',
        category: 'COOKING_LINE',
        location: 'Bakery & Grill',
        purchaseCostPaisa: 32000000,
        serviceIntervalDays: 60,
      }),
    });
    assert.equal(assetRes.status, 201);
    const assetJson = (await assetRes.json()) as { asset: { id: string } };

    // 3. Open maintenance ticket & complete it with cost
    const ticketRes = await fetch(`${base}/api/v1/equipment-utility/tickets`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        assetId: assetJson.asset.id,
        type: 'PREVENTIVE',
        priority: 'MEDIUM',
        description: 'Burner jet cleaning & thermostat check',
      }),
    });
    assert.equal(ticketRes.status, 201);
    const ticketJson = (await ticketRes.json()) as { ticket: { id: string } };

    const completeRes = await fetch(`${base}/api/v1/equipment-utility/tickets/${ticketJson.ticket.id}/complete`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        costPaisa: 450000,
        downtimeMinutes: 30,
        paymentSource: 'AP',
        resolutionNotes: 'Jets cleaned and calibrated to 220°C',
      }),
    });
    assert.equal(completeRes.status, 200);
    const completeJson = (await completeRes.json()) as { journalId?: string };
    assert.ok(completeJson.journalId, 'Completing paid maintenance ticket must post GL journal');

    // 4. Log generator diesel reading
    const utilRes = await fetch(`${base}/api/v1/equipment-utility/utility-readings`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        utilityType: 'DIESEL_LITERS',
        meterName: '50kVA Backup Generator',
        previousReading: 100,
        currentReading: 140,
        unitRatePaisa: 27000, // PKR 270/L
      }),
    });
    assert.equal(utilRes.status, 201);

    // 5. Verify overview KPIs
    const ovRes = await fetch(`${base}/api/v1/equipment-utility/overview`, { headers });
    assert.equal(ovRes.status, 200);
    const ovJson = (await ovRes.json()) as {
      kpis: { totalAssets: number; totalMaintenanceSpendPaisa: number; totalUtilitySpendPaisa: number };
    };
    assert.equal(ovJson.kpis.totalAssets, 1);
    assert.equal(ovJson.kpis.totalMaintenanceSpendPaisa, 450000);
    assert.equal(ovJson.kpis.totalUtilitySpendPaisa, 1080000);
  } finally {
    child.kill('SIGTERM');
  }
});
