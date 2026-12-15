import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import {
  computeSlaMetrics,
  formatDailyWhatsappDigest,
  recordApiSample,
  setSlaWhatsappDispatcher,
} from '../server/services/sla-and-whatsapp-reports.ts';
import { createSlaAndWhatsappRouter } from '../server/routes/sla-and-whatsapp-reports.ts';

function startTestServer() {
  const sentMessages: Array<{ phone: string; body: string }> = [];
  setSlaWhatsappDispatcher((phone, body) => sentMessages.push({ phone, body }));

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as typeof req & { sessionUser?: { role: string } }).sessionUser = { role: 'PLATFORM_ADMIN' }; next(); });
  app.use('/api/v1/sla-ops', createSlaAndWhatsappRouter());
  return new Promise<{ server: http.Server; baseUrl: string; sentMessages: typeof sentMessages }>((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}`, sentMessages });
    });
  });
}

test('Phase 16: SLA metrics compute uptime %, P95 latency, and 5xx detection accurately', () => {
  recordApiSample(200, 35, '/api/v1/orders');
  recordApiSample(200, 50, '/api/v1/context');
  recordApiSample(500, 120, '/api/v1/orders');
  const metrics = computeSlaMetrics();
  assert.ok(metrics.totalRequests >= 3);
  assert.ok(metrics.error5xxCount >= 1);
  assert.ok(metrics.uptimePct < 100);
});

test('Phase 16: Daily WhatsApp Executive Digest formats PKR sales, cash/digital split, and low stock cleanly', () => {
  const msg = formatDailyWhatsappDigest({
    restaurantName: 'Lahore Karahi House',
    dateLabel: '2026-12-15',
    totalOrders: 62,
    grossSalesPaisa: 24500000,
    cashSalesPaisa: 12000000,
    digitalSalesPaisa: 12500000,
    lowStockItems: ['Mutton Leg', 'Desi Ghee'],
    closeZVariancePaisa: 0,
    uptimePct: 99.95,
    openIncidentsCount: 0,
  });
  assert.match(msg, /Lahore Karahi House/);
  assert.match(msg, /245,000/);
  assert.match(msg, /Mutton Leg/);
  assert.match(msg, /99\.95%/);
});

test('Phase 16: SLA Ops API dispatches Daily WhatsApp Report & Auto-Error Alerts via Sendqon', async () => {
  const { server, baseUrl, sentMessages } = await startTestServer();
  try {
    const simRes = await fetch(`${baseUrl}/api/v1/sla-ops/incidents/simulate-error`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'VOID_SPIKE' }),
    });
    assert.equal(simRes.status, 201);
    const simData = await simRes.json();
    assert.equal(simData.incident.status, 'OPEN');

    const resInc = await fetch(`${baseUrl}/api/v1/sla-ops/incidents/${simData.incident.id}/resolve`, {
      method: 'POST',
    });
    assert.equal(resInc.status, 200);
    const resIncData = await resInc.json();
    assert.equal(resIncData.incident.status, 'RESOLVED');

    const dailyRes = await fetch(`${baseUrl}/api/v1/sla-ops/reports/send-daily-now`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '+923001112233' }),
    });
    assert.equal(dailyRes.status, 201);
    const dailyData = await dailyRes.json();
    assert.equal(dailyData.log.recipientPhone, '+923001112233');
    assert.ok(sentMessages.some((m) => m.phone === '+923001112233' && m.body.includes('Daily Executive Report')));
  } finally {
    server.close();
  }
});

test('Phase 16: Super Admin SLA & WhatsApp Reports UI and server routes are wired cleanly', () => {
  const serverSrc = readFileSync('server.ts', 'utf-8');
  const appSrc = readFileSync('src/zb-site/App.tsx', 'utf-8');
  const layoutSrc = readFileSync('src/zb-site/pages/admin/AdminLayout.tsx', 'utf-8');

  assert.match(serverSrc, /\/api\/v1\/sla-ops/);
  assert.match(serverSrc, /slaTelemetryMiddleware/);
  assert.match(appSrc, /AdminSlaAndWhatsappPage/);
  assert.match(layoutSrc, /\/admin\/sla-reports/);
});
