import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import {
  renderHtmlTemplate,
  sendEmailViaSmtp,
  buildDefaultSuperAdminState,
} from '../server/services/super-admin-suite.ts';
import { createSuperAdminSuiteRouter, getSuperAdminSuiteState } from '../server/routes/super-admin-suite.ts';

function startTestServer() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as typeof req & { sessionUser?: { role: string } }).sessionUser = { role: 'PLATFORM_ADMIN' }; next(); });
  app.use('/api/v1/super-admin', createSuperAdminSuiteRouter());
  return new Promise<{ server: http.Server; baseUrl: string }>((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test('Phase 14: HTML email template renderer interpolates variables cleanly', () => {
  const rendered = renderHtmlTemplate(
    '<h1>Hello {{owner_name}}</h1><p>New rate: Rs {{new_price_pkr}}</p>',
    { owner_name: 'Bilal', new_price_pkr: '22,000' }
  );
  assert.equal(rendered, '<h1>Hello Bilal</h1><p>New rate: Rs 22,000</p>');
});

test('Phase 14: SMTP sender performs safe dry-run when SMTP is disabled', async () => {
  const state = buildDefaultSuperAdminState();
  state.smtp.enabled = false;
  const result = await sendEmailViaSmtp(state.smtp, {
    to: 'owner@restaurant.pk',
    subject: 'Test Subject',
    html: '<p>Hello</p>',
  });
  assert.equal(result.status, 'DRY_RUN_LOGGED');
});

test('Phase 14: Live Pricing Editor updates public /plans and auto-generates PRICE_CHANGE broadcast', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const putRes = await fetch(`${baseUrl}/api/v1/super-admin/plans/growth`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        monthlyPkr: 21500,
        notifyTenantsOnPriceChange: true,
        effectiveDate: '2027-01-15',
      }),
    });
    assert.equal(putRes.status, 200);
    const putData = await putRes.json();
    assert.equal(putData.plan.monthlyPaisa, 2150000);
    assert.ok(putData.priceChangeBroadcast);
    assert.equal(putData.priceChangeBroadcast.type, 'PRICE_CHANGE');
    assert.match(putData.priceChangeBroadcast.title, /21,500/);

    const pubRes = await fetch(`${baseUrl}/api/v1/super-admin/plans/public`);
    assert.equal(pubRes.status, 200);
    const pubData = await pubRes.json();
    const growth = pubData.plans.find((p: { id: string }) => p.id === 'growth');
    assert.equal(growth.monthlyPaisa, 2150000);

    const bcRes = await fetch(`${baseUrl}/api/v1/super-admin/broadcasts/public`);
    const bcData = await bcRes.json();
    assert.ok(bcData.broadcasts.some((b: { type: string }) => b.type === 'PRICE_CHANGE'));
  } finally {
    server.close();
  }
});

test('Phase 14: Facebook Lead Ads webhook verification, lead ingestion & CRM pipeline CRUD', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    // 1. Facebook webhook verification (GET)
    const state = getSuperAdminSuiteState();
    const fbToken = state.crmConnectors.find((c) => c.id === 'FACEBOOK_META')?.verifyToken || '';
    const verifyRes = await fetch(
      `${baseUrl}/api/v1/super-admin/crm/webhooks/facebook?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(fbToken)}&hub.challenge=CHALLENGE_99`
    );
    assert.equal(verifyRes.status, 200);
    assert.equal(await verifyRes.text(), 'CHALLENGE_99');

    // 2. Facebook lead ingestion (POST)
    const fbPost = await fetch(`${baseUrl}/api/v1/super-admin/crm/webhooks/facebook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        restaurantName: 'Multan Grill House',
        contactName: 'Kamran Shah',
        phone: '+92-300-1122334',
        city: 'Multan',
      }),
    });
    assert.equal(fbPost.status, 201);
    const fbJson = await fbPost.json();
    assert.equal(fbJson.lead.source, 'FACEBOOK_LEAD_AD');

    // 3. Stage progression (PATCH)
    const patchRes = await fetch(`${baseUrl}/api/v1/super-admin/crm/leads/${fbJson.lead.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stage: 'WON' }),
    });
    assert.equal(patchRes.status, 200);
    const patchJson = await patchRes.json();
    assert.equal(patchJson.lead.stage, 'WON');

    // 4. Delete lead (DELETE)
    const delRes = await fetch(`${baseUrl}/api/v1/super-admin/crm/leads/${fbJson.lead.id}`, {
      method: 'DELETE',
    });
    assert.equal(delRes.status, 200);
  } finally {
    server.close();
  }
});

test('Phase 14: Super Admin UI pages & routes are wired cleanly', () => {
  const appSrc = readFileSync('src/zb-site/App.tsx', 'utf-8');
  const layoutSrc = readFileSync('src/zb-site/pages/admin/AdminLayout.tsx', 'utf-8');
  const serverSrc = readFileSync('server.ts', 'utf-8');

  assert.match(appSrc, /AdminCommsAndEmailPage/);
  assert.match(appSrc, /AdminCrmPipelinePage/);
  assert.match(layoutSrc, /\/admin\/comms/);
  assert.match(layoutSrc, /\/admin\/crm/);
  assert.match(serverSrc, /\/api\/v1\/super-admin/);
});

test('Super Admin plans: add new plan and activate/deactivate controls public pricing', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const createRes = await fetch(`${baseUrl}/api/v1/super-admin/plans`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Pro Chain Test', monthlyPkr: 30000, maxBranches: 10, features: ['Everything'], active: false }) });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.plan.id, 'pro-chain-test');
    assert.equal(created.plan.active, false);
    let pub = await (await fetch(`${baseUrl}/api/v1/super-admin/plans/public`)).json();
    assert.equal(pub.plans.some((p: { id: string }) => p.id === 'pro-chain-test'), false);
    const actRes = await fetch(`${baseUrl}/api/v1/super-admin/plans/pro-chain-test`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ active: true }) });
    assert.equal(actRes.status, 200);
    pub = await (await fetch(`${baseUrl}/api/v1/super-admin/plans/public`)).json();
    assert.equal(pub.plans.some((p: { id: string }) => p.id === 'pro-chain-test'), true);
    const dupRes = await fetch(`${baseUrl}/api/v1/super-admin/plans`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Pro Chain Test' }) });
    assert.equal(dupRes.status, 409);
  } finally { server.close(); }
});
