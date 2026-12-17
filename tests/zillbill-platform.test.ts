import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { formatMonthlyPaisa, formatPaisa, pkrInputToPaisa } from '../src/zb-site/lib/money.ts';
import {
  buildProvisionedPosDatabase,
  getModuleIdsForZillBillPlan,
  upsertTenantWithExactSlugInSql,
} from '../server/services/zillbill-control-plane.ts';
import { createZillBillGateway, type ZillBillPosBridge } from '../server/routes/zillbill-gateway.ts';
import { verifyStaffPin } from '../src/middleware/auth.ts';
import { isSqlConfigured } from '../src/db/index.ts';
import {
  checkDatabaseHealth,
  ensureTenantsSeeded,
  listTenantsFromSql,
  loadTenantSnapshotFromSql,
  saveTenantSnapshotToSql,
  setTenantStatusInSql,
} from '../src/db/repository.ts';
import { createInitialDatabase } from '../server/seed.ts';

test('Zill Bill integer-paisa money rule formats PKR accurately', () => {
  assert.equal(formatPaisa(499900), 'Rs 4,999');
  assert.equal(formatMonthlyPaisa(499900), 'Rs 4,999/month');
  assert.equal(formatMonthlyPaisa(1099900), 'Rs 10,999/month');
  assert.equal(formatMonthlyPaisa(2099900), 'Rs 20,999/month');
  assert.equal(pkrInputToPaisa('1450'), 145000);
});

test('Plan-tier module gating unlocks exact POS and ERP modules per plan', () => {
  const starter = getModuleIdsForZillBillPlan('starter');
  const growth = getModuleIdsForZillBillPlan('growth');
  const pro = getModuleIdsForZillBillPlan('pro');

  assert.deepEqual(starter, ['P-01']);
  assert.equal(growth.includes('M-01'), true);
  assert.equal(growth.includes('M-02'), true);
  assert.equal(growth.includes('M-08'), true);
  assert.equal(growth.includes('M-10'), false);
  assert.equal(pro.includes('M-10'), true);
  assert.equal(pro.includes('M-12'), true);
  assert.equal(pro.includes('E-01'), true);
});

test('Provisioned POS database builds custom tables, menu items in integer paisa, and scrypt PINs', () => {
  const db = buildProvisionedPosDatabase({
    slug: 'lahore-tikka',
    restaurantName: 'Lahore Tikka House',
    branchName: 'MM Alam Road Flagship',
    ownerName: 'Usman Tariq',
    ownerEmail: 'usman@lahoretikka.pk',
    plan: 'growth',
    tablesCount: 9,
    menuItems: [
      { name: 'Mutton Karahi', price_paisa: 285000 },
      { name: 'Mint Margarita', price_paisa: 45000 },
    ],
    staffPin: '5678',
    isDemo: false,
  });

  assert.equal(db.branchName, 'MM Alam Road Flagship');
  assert.equal(db.tables.length, 9);
  assert.equal(db.tables[0].name, 'T1');
  assert.equal(db.tables[8].name, 'T9');
  assert.equal(db.catalog.length, 2);
  assert.equal(db.catalog[0].pricePaisa, 285000);
  assert.equal(db.catalog[1].station, 'Drinks');

  // Clean provisioning: owner only (no invented staff), scrypt PIN hashing,
  // zero plaintext PIN storage, supplied PIN belongs to the owner.
  assert.equal(db.staff.length, 1);
  for (const s of db.staff) {
    assert.equal(s.pin, undefined);
    assert.ok(s.pinHash);
    assert.equal(s.role, 'OWNER');
    assert.equal(verifyStaffPin('5678', s.pinHash), true);
    assert.equal(verifyStaffPin('9999', s.pinHash), false, 'no invented override PIN');
    assert.equal(verifyStaffPin('0000', s.pinHash), false);
  }

  // Growth unlocks KDS (M-01) and Floor Tables (M-02) but not Pro-only Aggregators (M-10)
  const kdsMod = db.modules.find((m) => m.id === 'M-01');
  const aggMod = db.modules.find((m) => m.id === 'M-10');
  assert.equal(kdsMod?.active, true);
  assert.equal(aggMod?.active, false);
});

test('Ported zillbill-engine + native auth lifecycle: register, idempotent onboarding, PIN, suspend, mark-paid', async () => {
  const provisioned: string[] = [];
  const statusHistory: Array<{ slug: string; status: string }> = [];

  const mockBridge: ZillBillPosBridge = {
    async provisionLiveTenant(input) {
      provisioned.push(input.slug);
    },
    async syncTenantStatus(slug, status) {
      statusHistory.push({ slug, status });
    },
    async issuePosSessionForTenant(_req, _res, params) {
      return { sessionToken: `tok-${params.slug}-${params.role}` };
    },
  };

  const app = express();
  app.use(express.json());
  app.use(createZillBillGateway(mockBridge));

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const extractCookie = (res: Response): string => {
    const setCookie = res.headers.get('set-cookie') || '';
    return setCookie.split(';')[0] || '';
  };

  try {
    // 1. Packages endpoint returns 3 official tiers in integer paisa
    const pkgRes = await fetch(`${baseUrl}/api/v1/packages`);
    assert.equal(pkgRes.status, 200);
    const pkgData = (await pkgRes.json()) as { plans: Array<{ id: string; monthly_paisa: number }> };
    assert.equal(pkgData.plans.length, 3);

    // 2. Register a brand-new native user
    const uniqueSuffix = Date.now().toString(36).slice(-5);
    const ownerEmail = `owner-${uniqueSuffix}@karahihouse.pk`;
    const slug = `karahi-${uniqueSuffix}`;

    const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Ayesha Malik',
        email: ownerEmail,
        password: 'Password@1234',
      }),
    });
    assert.equal(regRes.status, 201);
    const ownerCookie = extractCookie(regRes);
    assert.ok(ownerCookie.startsWith('zillbill_session='));

    // 3. First onboarding creates tenant, subscription, invoice, and provisions live POS
    const onb1 = await fetch(`${baseUrl}/api/v1/onboarding`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({
        restaurant_name: `Karahi House ${uniqueSuffix}`,
        plan: 'growth',
        onboarding: {
          owner_name: 'Ayesha Malik',
          branch_name: 'Gulberg Branch',
          tables_count: 14,
          staff_pin: '2468',
          menu_items: [{ name: 'Chicken Karahi', price_paisa: 185000 }],
        },
      }),
    });
    assert.equal(onb1.status, 201);
    const onb1Json = (await onb1.json()) as { tenant: { slug: string }; invoice: { id: string } };
    const createdSlug = onb1Json.tenant.slug;
    assert.ok(createdSlug.startsWith('karahi-house-'));
    assert.ok(provisioned.includes(createdSlug));

    // 4. Idempotent second onboarding returns same tenant & invoice without duplicating
    const onb2 = await fetch(`${baseUrl}/api/v1/onboarding`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({
        restaurant_name: 'Karahi House Duplicate',
        plan: 'pro',
        onboarding: {
          owner_name: 'Ayesha Malik',
          branch_name: 'Duplicate Branch',
          tables_count: 20,
          staff_pin: '9999',
          menu_items: [],
        },
      }),
    });
    assert.equal(onb2.status, 200);
    const onb2Json = (await onb2.json()) as { idempotent?: boolean; invoice: { id: string } };
    assert.equal(onb2Json.invoice.id, onb1Json.invoice.id);

    // 5. Owner auto-unlock succeeds for own tenant
    const enterRes = await fetch(`${baseUrl}/api/v1/tenant/${createdSlug}/enter-owner`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ surface: 'pos' }),
    });
    assert.equal(enterRes.status, 200);
    const enterJson = (await enterRes.json()) as { sessionToken: string };
    assert.ok(enterJson.sessionToken.startsWith(`tok-${createdSlug}-`));

    // 6. Staff PIN check: wrong PIN fails (401), correct PIN succeeds (200)
    const badPin = await fetch(`${baseUrl}/api/v1/tenant/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: createdSlug, pin: '0000', surface: 'pos' }),
    });
    assert.equal(badPin.status, 401);

    const goodPin = await fetch(`${baseUrl}/api/v1/tenant/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: createdSlug, pin: '2468', surface: 'pos' }),
    });
    assert.equal(goodPin.status, 200);

    // 7. Non-admin cannot access Super Admin routes (403)
    const forbiddenAdmin = await fetch(`${baseUrl}/api/v1/admin/stats`, {
      headers: { Cookie: ownerCookie },
    });
    assert.equal(forbiddenAdmin.status, 403);

    // 8. Super Admin login, reserved slug protection, suspend -> verify 403 lockout -> mark-paid -> reactivated
    const adminLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@zillbill.com', password: 'Admin@1234' }),
    });
    assert.equal(adminLogin.status, 200);
    const adminCookie = extractCookie(adminLogin);

    const reservedRes = await fetch(`${baseUrl}/api/v1/admin/tenants/provision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({
        restaurant_name: 'Reserved Test',
        slug: 'admin',
        owner_email: `reserved-${uniqueSuffix}@example.com`,
        plan_id: 'starter',
        branch_name: 'Main',
        tables_count: 8,
        staff_pin: '1234',
      }),
    });
    assert.equal(reservedRes.status, 409);

    const suspRes = await fetch(`${baseUrl}/api/v1/admin/tenants/${createdSlug}/suspend`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
    });
    assert.equal(suspRes.status, 200);
    assert.ok(statusHistory.some((h) => h.slug === createdSlug && h.status === 'SUSPENDED'));

    const blockedPin = await fetch(`${baseUrl}/api/v1/tenant/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: createdSlug, pin: '2468', surface: 'pos' }),
    });
    assert.equal(blockedPin.status, 403);

    // Mark invoice paid twice (idempotent — second call preserves exact paid_at & period_end!)
    const pay1 = await fetch(`${baseUrl}/api/v1/admin/invoices/${onb1Json.invoice.id}/mark-paid`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
    });
    assert.equal(pay1.status, 200);
    const pay1Json = (await pay1.json()) as { invoice: { status: string; paid_at?: string; period_end: string } };
    assert.equal(pay1Json.invoice.status, 'paid');

    const pay2 = await fetch(`${baseUrl}/api/v1/admin/invoices/${onb1Json.invoice.id}/mark-paid`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
    });
    assert.equal(pay2.status, 200);
    const pay2Json = (await pay2.json()) as { invoice: { status: string; paid_at?: string; period_end: string } };
    assert.equal(pay2Json.invoice.status, 'paid');
    assert.equal(pay2Json.invoice.paid_at, pay1Json.invoice.paid_at);
    assert.equal(pay2Json.invoice.period_end, pay1Json.invoice.period_end);

    // Access restored immediately after payment!
    const restoredPin = await fetch(`${baseUrl}/api/v1/tenant/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: createdSlug, pin: '2468', surface: 'pos' }),
    });
    assert.equal(restoredPin.status, 200);

    // Run billing cycle endpoint works cleanly
    const billingRes = await fetch(`${baseUrl}/api/v1/admin/billing/run`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
    });
    assert.equal(billingRes.status, 200);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Repository & control-plane gracefully use local durable store when Cloud SQL env vars are unset (no ECONNREFUSED 127.0.0.1:5432)', async () => {
  const prevHost = process.env['SQL_HOST'];
  const prevDb = process.env['SQL_DB_NAME'];
  const prevUrl = process.env['DATABASE_URL'];
  delete process.env['SQL_HOST'];
  delete process.env['SQL_DB_NAME'];
  delete process.env['DATABASE_URL'];
  try {
    assert.equal(isSqlConfigured(), false);
    const health = await checkDatabaseHealth();
    assert.equal(health.ok, true);
    assert.equal(health.mode, 'local-file-store');

    await ensureTenantsSeeded(({ branchName, currency }) => ({
      ...createInitialDatabase(),
      branchName,
      currency,
    }));
    const list = await listTenantsFromSql();
    assert.ok(list.some((t) => t.id === 'rektrs-flagship'));
    assert.ok(list.some((t) => t.id === 'rektrs-sandbox'));

    await setTenantStatusInSql('rektrs-flagship', 'SUSPENDED');
    const afterSuspend = await listTenantsFromSql();
    assert.equal(afterSuspend.find((t) => t.id === 'rektrs-flagship')?.status, 'SUSPENDED');
    await setTenantStatusInSql('rektrs-flagship', 'ACTIVE');

    const exact = await upsertTenantWithExactSlugInSql({
      slug: 'local-fallback-grill',
      name: 'Local Fallback Grill',
      branchName: 'Main Branch',
      packageTier: 'GROWTH',
      monthlyMrrPkr: 12000,
      seedState: createInitialDatabase(),
    });
    assert.equal(exact.slug, 'local-fallback-grill');

    const nextVer = await saveTenantSnapshotToSql('local-fallback-grill', {
      ...createInitialDatabase(),
      branchName: 'Updated Local Branch',
    });
    assert.ok(nextVer >= 2);
    const loaded = await loadTenantSnapshotFromSql('local-fallback-grill');
    assert.equal(loaded?.state.branchName, 'Updated Local Branch');
  } finally {
    if (prevHost !== undefined) process.env['SQL_HOST'] = prevHost;
    if (prevDb !== undefined) process.env['SQL_DB_NAME'] = prevDb;
    if (prevUrl !== undefined) process.env['DATABASE_URL'] = prevUrl;
  }
});

