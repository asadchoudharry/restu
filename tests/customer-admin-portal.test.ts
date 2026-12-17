import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'http';
import { createZillBillGateway } from '../server/routes/zillbill-gateway.ts';
import {
  buildWhatsAppDeepLink,
  computeAgingReceivables,
  computeProratedUpgradeDeltaPaisa,
  computeTenantHealthScore,
  hasAdminPermission,
  PLAN_BRANCH_QUOTAS,
} from '../server/services/saas-control-extensions.ts';
import { rowsToCsv } from '../server/services/owner-exports.ts';
import { signSessionToken, verifySignedSessionToken } from '../src/middleware/auth.ts';
import { isSupportReadOnlyBlocked } from '../server/services/rbac-policy.ts';

function startTestApp(app: express.Express): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function extractCookie(res: Response): string {
  const raw = res.headers.get('set-cookie') || '';
  return raw.split(';')[0] || '';
}

test('Phase 2 & 3 pure logic: CSV formula neutralization, aging receivables, health score, proration, and RBAC matrix', () => {
  // Formula injection protection on Owner CSV exports
  const csv = rowsToCsv(
    ['name', 'memo', 'note', 'tag', 'safe'],
    [{ name: '=CMD("calc")', memo: '+1234', note: '-SUM(A1)', tag: '@IMPORT', safe: 'Karahi, Full' }]
  );
  assert.ok(csv.includes("'=CMD"), 'Leading = must be neutralized');
  assert.ok(csv.includes("'+1234"), 'Leading + must be neutralized');
  assert.ok(csv.includes("'-SUM"), 'Leading - must be neutralized');
  assert.ok(csv.includes("'@IMPORT"), 'Leading @ must be neutralized');
  assert.ok(csv.includes('"Karahi, Full"'), 'Commas must be quoted');

  // Aging receivables 0-7 / 8-14 / 15+ buckets (integer paisa only)
  const nowMs = new Date('2026-12-20T12:00:00Z').getTime();
  const aging = computeAgingReceivables(
    [
      { status: 'unpaid', amount_paisa: 600000, due_date: '2026-12-17T00:00:00Z' },
      { status: 'unpaid', amount_paisa: 1200000, due_date: '2026-12-10T00:00:00Z' },
      { status: 'unpaid', amount_paisa: 2400000, due_date: '2026-12-01T00:00:00Z' },
      { status: 'paid', amount_paisa: 999900, due_date: '2026-12-01T00:00:00Z' },
    ],
    nowMs
  );
  assert.equal(aging.d0_7_paisa, 600000);
  assert.equal(aging.d8_14_paisa, 1200000);
  assert.equal(aging.d15_plus_paisa, 2400000);
  assert.equal(aging.total_unpaid_paisa, 4200000);
  assert.equal(aging.overdue_count, 3);

  // Health score tiers
  const healthy = computeTenantHealthScore({
    tenantStatus: 'provisioned',
    subscriptionStatus: 'active',
    staffPinSet: true,
    menuItemsCount: 15,
    unpaidInvoicesCount: 0,
    overdueInvoicesCount: 0,
    sendqonEnabled: true,
  });
  assert.equal(healthy.tier, 'HEALTHY');
  assert.ok(healthy.score >= 80);

  const atRisk = computeTenantHealthScore({
    tenantStatus: 'suspended',
    subscriptionStatus: 'suspended',
    staffPinSet: false,
    menuItemsCount: 0,
    unpaidInvoicesCount: 2,
    overdueInvoicesCount: 2,
    sendqonEnabled: false,
  });
  assert.equal(atRisk.tier, 'AT_RISK');
  assert.ok(atRisk.score < 50);

  // Prorated upgrade delta (integer paisa, zero floats)
  const delta = computeProratedUpgradeDeltaPaisa({
    currentMonthlyPaisa: 600000,
    targetMonthlyPaisa: 1200000,
    daysRemainingInCycle: 15,
  });
  assert.equal(Number.isInteger(delta), true);
  assert.equal(delta, 300000);

  // Plan branch quotas (owner ruling: Growth Rs 12,000 = single branch,
  // branch add only on entitled plan/add-on)
  assert.equal(PLAN_BRANCH_QUOTAS.starter, 1);
  assert.equal(PLAN_BRANCH_QUOTAS.growth, 1);
  assert.equal(PLAN_BRANCH_QUOTAS.pro, 5);

  // Scoped Admin RBAC matrix
  assert.equal(hasAdminPermission('MASTER_ADMIN', 'TEAM_RBAC'), true);
  assert.equal(hasAdminPermission('BILLING_OPS', 'BILLING_OPS'), true);
  assert.equal(hasAdminPermission('BILLING_OPS', 'TEAM_RBAC'), false);
  assert.equal(hasAdminPermission('SALES_REP', 'DEMO_CRM'), true);
  assert.equal(hasAdminPermission('SALES_REP', 'BILLING_OPS'), false);
  assert.equal(hasAdminPermission('SUPPORT_ENGINEER', 'SUPPORT_VIEW'), true);
  assert.equal(hasAdminPermission('SUPPORT_ENGINEER', 'BILLING_OPS'), false);

  // WhatsApp deep-link sanitizer
  const wa = buildWhatsAppDeepLink('+92 300-1234567', 'Hello Zill Bill');
  assert.ok(wa.startsWith('https://wa.me/923001234567?text='));
});

test('Phase 2 & 3 integration: IBFT slip approval, branch quotas, plan upgrade, dry-run billing, scoped RBAC, and Support View', async () => {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use(
    createZillBillGateway({
      async provisionLiveTenant() {},
      async syncTenantStatus() {},
      async issuePosSessionForTenant(_req, _res, opts) {
        const token = signSessionToken({
          id: `sup_${opts.slug}`,
          name: opts.name,
          role: opts.role as 'OWNER',
          email: opts.email,
          authMode: (opts.authMode as 'SUPPORT_VIEW') || 'OWNER_SESSION',
          tenantId: opts.slug,
          isSupportReadOnly: opts.isSupportReadOnly,
          supportReason: opts.supportReason,
          supportAdminEmail: opts.supportAdminEmail,
        });
        return { sessionToken: token };
      },
    })
  );
  const { server, baseUrl } = await startTestApp(app);

  try {
    // 1. Register new restaurant owner & complete onboarding on Starter plan
    const ownerEmail = `portal-owner-${Date.now()}@example.com`;
    const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Tariq Owner', email: ownerEmail, password: 'Password123!' }),
    });
    assert.equal(regRes.status, 201);
    const ownerCookie = extractCookie(regRes);
    assert.ok(ownerCookie.includes('zillbill_session='));

    const obRes = await fetch(`${baseUrl}/api/v1/onboarding`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({
        restaurant_name: `Lahore Tikka Co ${Date.now().toString().slice(-5)}`,
        plan: 'starter',
        onboarding: {
          owner_name: 'Tariq Owner',
          branch_name: 'MM Alam Road',
          tables_count: 10,
          staff_pin: '2580',
          menu_items: [{ name: 'Chicken Tikka', price_paisa: 85000 }],
        },
      }),
    });
    assert.equal(obRes.status, 201);
    const obData = (await obRes.json()) as {
      tenant: { slug: string };
      invoice: { id: string; amount_paisa: number; status: string };
    };
    const slug = obData.tenant.slug;
    const initialInvoice = obData.invoice;
    assert.ok(initialInvoice?.id);

    // 2. Starter plan has branch quota = 1 -> creating a 2nd branch must fail with 403
    const blockedBranchRes = await fetch(`${baseUrl}/api/v1/account/branches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({
        name: 'DHA Phase 6',
        city: 'Lahore',
        tax_authority: 'PRA',
      }),
    });
    assert.equal(blockedBranchRes.status, 403);

    // 3. Submit IBFT Payment Slip for initial invoice
    const slipRes = await fetch(`${baseUrl}/api/v1/account/invoices/${initialInvoice.id}/submit-slip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({
        bank_name: 'Meezan Bank',
        transfer_ref: 'IBFT-99887766',
        amount_paisa: initialInvoice.amount_paisa,
      }),
    });
    assert.equal(slipRes.status, 201);
    const slipData = (await slipRes.json()) as { slip: { id: string; status: string } };
    assert.equal(slipData.slip.status, 'PENDING_VERIFICATION');

    // 4. Master Admin logs in and approves slip -> invoice marked PAID & tenant activated
    const adminLoginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@zillbill.com', password: 'Admin@1234' }),
    });
    assert.equal(adminLoginRes.status, 200);
    const adminCookie = extractCookie(adminLoginRes);

    const approveRes = await fetch(`${baseUrl}/api/v1/admin/slips/${slipData.slip.id}/approve`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
    });
    assert.equal(approveRes.status, 200);
    const approveData = (await approveRes.json()) as { slip: { status: string }; invoice: { status: string } };
    assert.equal(approveData.slip.status, 'APPROVED');
    assert.equal(approveData.invoice.status, 'paid');

    // 5. Growth (Rs 12,000) is single-branch: upgrade to Growth still
    // blocks branch add; only Pro (entitled plan) raises the quota.
    const growthUpgradeRes = await fetch(`${baseUrl}/api/v1/account/subscription/upgrade`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ target_plan_id: 'growth' }),
    });
    assert.equal(growthUpgradeRes.status, 200);
    const growthBlockedBranchRes = await fetch(`${baseUrl}/api/v1/account/branches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ name: 'DHA Phase 6', city: 'Lahore', tax_authority: 'PRA' }),
    });
    assert.equal(growthBlockedBranchRes.status, 403, 'Growth plan must not allow adding a branch');

    const upgradeRes = await fetch(`${baseUrl}/api/v1/account/subscription/upgrade`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ target_plan_id: 'pro' }),
    });
    assert.equal(upgradeRes.status, 200);
    const upgradeData = (await upgradeRes.json()) as { upgraded: boolean; plan: { id: string }; invoice: { kind: string } | null };
    assert.equal(upgradeData.upgraded, true);
    assert.equal(upgradeData.plan.id, 'pro');

    const allowedBranchRes = await fetch(`${baseUrl}/api/v1/account/branches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({
        name: 'DHA Phase 6',
        city: 'Lahore',
        tax_authority: 'PRA',
      }),
    });
    assert.equal(allowedBranchRes.status, 201);

    // 6. Admin Billing Dry-Run does NOT mutate invoice count
    const invBefore = ((await (await fetch(`${baseUrl}/api/v1/admin/invoices`, { headers: { Cookie: adminCookie } })).json()) as { count: number }).count;
    const dryRes = await fetch(`${baseUrl}/api/v1/admin/billing/dry-run`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
    });
    assert.equal(dryRes.status, 200);
    const dryData = (await dryRes.json()) as { dry_run: boolean };
    assert.equal(dryData.dry_run, true);
    const invAfter = ((await (await fetch(`${baseUrl}/api/v1/admin/invoices`, { headers: { Cookie: adminCookie } })).json()) as { count: number }).count;
    assert.equal(invAfter, invBefore);

    // 7. Scoped Admin RBAC: Add SALES_REP and confirm blocked on billing/invoices but allowed on demo requests
    const salesEmail = `sales-${Date.now()}@zillbill.com`;
    const addTeamRes = await fetch(`${baseUrl}/api/v1/admin/team`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({
        name: 'Amina Sales',
        email: salesEmail,
        admin_role: 'SALES_REP',
        password: 'SalesPassword123!',
      }),
    });
    assert.equal(addTeamRes.status, 201);

    const salesLoginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: salesEmail, password: 'SalesPassword123!' }),
    });
    assert.equal(salesLoginRes.status, 200);
    const salesCookie = extractCookie(salesLoginRes);

    const salesDemoRes = await fetch(`${baseUrl}/api/v1/admin/demo-requests`, {
      headers: { Cookie: salesCookie },
    });
    assert.equal(salesDemoRes.status, 200);

    const salesBillingRes = await fetch(`${baseUrl}/api/v1/admin/billing/run`, {
      method: 'POST',
      headers: { Cookie: salesCookie },
    });
    assert.equal(salesBillingRes.status, 403);

    // 8. 15-min Read-Only Support View issues strictly read-only token & records audit trail
    const supportRes = await fetch(`${baseUrl}/api/v1/admin/tenants/${slug}/support-view`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ reason: 'Ticket #ZB-901 — verify tax receipt' }),
    });
    assert.equal(supportRes.status, 200);
    const supportData = (await supportRes.json()) as { sessionToken: string; read_only: boolean };
    assert.equal(supportData.read_only, true);
    const decoded = verifySignedSessionToken(supportData.sessionToken);
    assert.equal(decoded?.isSupportReadOnly, true);
    assert.equal(isSupportReadOnlyBlocked(decoded?.isSupportReadOnly, 'POST', '/api/v1/orders'), true);
    assert.equal(isSupportReadOnlyBlocked(decoded?.isSupportReadOnly, 'GET', '/api/v1/context'), false);

    // Audit log captured our actions
    const auditRes = await fetch(`${baseUrl}/api/v1/admin/audit-log`, { headers: { Cookie: adminCookie } });
    assert.equal(auditRes.status, 200);
    const auditData = (await auditRes.json()) as { logs: Array<{ action: string }> };
    assert.ok(auditData.logs.some((l) => l.action === 'SLIP_APPROVED'));
    assert.ok(auditData.logs.some((l) => l.action === 'SUPPORT_IMPERSONATION_STARTED'));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
