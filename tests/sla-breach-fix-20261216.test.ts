import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import {
  computeSlaMetrics,
  dispatchDailyWhatsappDigest,
  getSlaConfig,
  isUsableWhatsappPhone,
  recordApiSample,
  setSlaWhatsappDispatcher,
  updateSlaConfig,
} from '../server/services/sla-and-whatsapp-reports.ts';
import { createSlaAndWhatsappRouter } from '../server/routes/sla-and-whatsapp-reports.ts';

test('SLA fix: 15 samples with one slow cold-start call is COLLECTING, not BREACH', () => {
  for (let i = 0; i < 14; i++) recordApiSample(200, 100, '/api/v1/orders');
  recordApiSample(200, 2138, '/api/v1/sla-ops/summary');
  const m = computeSlaMetrics();
  assert.equal(m.totalRequests, 15);
  assert.equal(m.error5xxCount, 0);
  assert.equal(m.uptimePct, 100);
  assert.equal(m.p95LatencyMs, 2138);
  assert.equal(m.slaBreached, false);
  assert.equal(m.status, 'COLLECTING');
  assert.deepEqual(m.breachReasons, []);
});

test('SLA fix: sustained slow P95 over 100+ samples does breach, with a reason', () => {
  for (let i = 0; i < 120; i++) recordApiSample(200, 3000, '/api/v1/orders');
  const m = computeSlaMetrics();
  assert.ok(m.totalRequests >= 100);
  assert.equal(m.slaBreached, true);
  assert.equal(m.status, 'DEGRADED');
  assert.ok(m.breachReasons.some((r) => r.includes('P95')));
});

test('SLA fix: no fake default WhatsApp numbers, placeholders are rejected', () => {
  const cfg = getSlaConfig();
  assert.equal(cfg.ownerWhatsappPhone, '');
  assert.equal(cfg.superAdminWhatsappPhone, '');
  assert.equal(isUsableWhatsappPhone('+923001234567'), false);
  assert.equal(isUsableWhatsappPhone('+923009876543'), false);
  assert.equal(isUsableWhatsappPhone(''), false);
  assert.equal(isUsableWhatsappPhone('+923001112233'), true);
  const updated = updateSlaConfig({ ownerWhatsappPhone: '+923001234567' });
  assert.equal(updated.ownerWhatsappPhone, '');
});

test('SLA fix: daily digest without a real number is NOT_CONFIGURED, never SENT', () => {
  const sent: string[] = [];
  setSlaWhatsappDispatcher((phone) => sent.push(phone));
  const log = dispatchDailyWhatsappDigest({
    restaurantName: 'Zill Bill Restaurant',
    dateLabel: '2026-12-16',
    totalOrders: 1,
    grossSalesPaisa: 100,
    cashSalesPaisa: 100,
    digitalSalesPaisa: 0,
    lowStockItems: [],
    closeZVariancePaisa: 0,
    uptimePct: 100,
    openIncidentsCount: 0,
  });
  assert.equal(log.status, 'NOT_CONFIGURED');
  assert.equal(sent.length, 0);
});

test('SLA fix: simulate-error is dry-run and send-daily-now refuses without a number', async () => {
  const sent: string[] = [];
  setSlaWhatsappDispatcher((phone) => sent.push(phone));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as typeof req & { sessionUser?: { role: string } }).sessionUser = { role: 'PLATFORM_ADMIN' };
    next();
  });
  app.use('/api/v1/sla-ops', createSlaAndWhatsappRouter());
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const sim = await fetch(`${base}/api/v1/sla-ops/incidents/simulate-error`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'HTTP_5XX' }),
    });
    assert.equal(sim.status, 200);
    const simData = await sim.json();
    assert.equal(simData.dryRun, true);
    assert.equal(simData.incident, null);
    assert.equal(simData.incidents.length, 0);
    assert.equal(simData.preview.wouldAlertWhatsapp, false);
    assert.equal(sent.length, 0);

    const daily = await fetch(`${base}/api/v1/sla-ops/reports/send-daily-now`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(daily.status, 400);
    const dailyData = await daily.json();
    assert.equal(dailyData.error, 'WHATSAPP_NOT_CONFIGURED');
    assert.equal(sent.length, 0);
  } finally {
    server.close();
  }
});
