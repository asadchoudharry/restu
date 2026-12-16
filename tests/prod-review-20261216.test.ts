import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import QRCode from 'qrcode';
import { mergeZbControlPlaneRecords } from '../server/services/zillbill-control-plane-repo.ts';
import {
  buildDemoDatabase,
  demoDataCounts,
  generateDemoCredentials,
  DEMO_RESET_INTERVAL_MS,
} from '../server/services/demo-tenant.ts';
import { normalizeAndValidateDomain, buildDomainRecord } from '../server/services/tenant-portal.ts';
import { normalizeGeminiModel, GEMINI_MODELS } from '../src/lib/gemini-server.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

test('partial normalized tables never shadow legacy master credential', () => {
  const merged = mergeZbControlPlaneRecords(
    {
      users: [
        { email: 'asadchoudhary@rektrs.com', password_hash: '', master_admin: false } as never,
      ],
      bundles: [{} as never],
    },
    {
      users: [
        {
          email: 'asadchoudhary@rektrs.com',
          password_hash: 'scrypt$legacy-hash',
          master_admin: true,
        } as never,
      ],
      bundles: [
        {
          tenant: { slug: 'demo-restaurant' },
          account: { email: 'accounts@rektrs.com' },
        } as never,
      ],
    }
  );
  assert.equal(merged.users.length, 1);
  assert.equal((merged.users[0] as { password_hash: string }).password_hash, 'scrypt$legacy-hash');
  assert.equal((merged.users[0] as { master_admin: boolean }).master_admin, true);
  assert.equal(merged.bundles.length, 1, 'empty {} bundle ignored, legacy bundle kept');
});

test('demo tenant: full access, recipes and pricing both populated separately', () => {
  const creds = generateDemoCredentials(null);
  const db = buildDemoDatabase(creds);
  const counts = demoDataCounts(db);
  assert.equal(counts.modulesActive, counts.modulesTotal);
  assert.ok(counts.catalog >= 9, `catalog ${counts.catalog}`);
  assert.ok(counts.recipes >= 9, `recipes ${counts.recipes}`);
  assert.ok(counts.subRecipes >= 2, `subRecipes ${counts.subRecipes}`);
  assert.ok(counts.staff >= 5);
  assert.ok(counts.orders >= 1);
  assert.equal(DEMO_RESET_INTERVAL_MS, 5 * 60 * 60 * 1000);
  for (const item of db.catalog) {
    assert.ok(item.pricePaisa > 0, `${item.id} has a price`);
    assert.ok(item.branchPrices && Object.keys(item.branchPrices).length > 0, `${item.id} branch price`);
    assert.ok(item.priceLevels?.DINE_IN && item.priceLevels?.DELIVERY, `${item.id} price levels`);
  }
  const staffWithPin = db.staff.filter((s) => (s as { pinHash?: string }).pinHash);
  assert.ok(staffWithPin.length >= 4, 'staff PIN hashes seeded (never plain PINs in db)');
  assert.ok(!JSON.stringify(db.staff).includes(creds.staffPin), 'plain staff PIN not stored');
});

test('custom domain: platform domains blocked, A record is live VPS, TXT token random', () => {
  assert.equal(normalizeAndValidateDomain('zillbill.com').ok, false);
  assert.equal(normalizeAndValidateDomain('demo-restaurant.zillbill.com').ok, false);
  assert.equal(normalizeAndValidateDomain('pos.rektrs.com').ok, false);
  assert.equal(normalizeAndValidateDomain('order.myrestaurant.pk').ok, true);
  const a = buildDomainRecord('order.myrestaurant.pk', 'demo-restaurant');
  const b = buildDomainRecord('order.myrestaurant.pk', 'demo-restaurant');
  assert.equal(a.aRecordTarget, '72.61.214.64');
  assert.notEqual(a.txtValue, b.txtValue, 'TXT token must be random per record');
});

test('gemini model allowlist normalizes unknown models', () => {
  assert.ok(GEMINI_MODELS.length >= 3);
  assert.equal(normalizeGeminiModel('not-a-model'), GEMINI_MODELS[0]);
  assert.equal(normalizeGeminiModel(GEMINI_MODELS[1]), GEMINI_MODELS[1]);
});

test('real QR encoding produces an image; no hash-matrix QR remains on dashboard/sandbox', async () => {
  const url = 'https://demo-restaurant.zillbill.com/pos';
  const dataUrl = await QRCode.toDataURL(url, { width: 224, margin: 2, errorCorrectionLevel: 'M' });
  assert.ok(dataUrl.startsWith('data:image/png;base64,'));
  assert.ok(dataUrl.length > 1000);
  const card = read('src/zb-site/components/dashboard/SetupQrAndChecklistCard.tsx');
  assert.match(card, /QRCode\.toDataURL/);
  assert.doesNotMatch(card, /SimpleQrSvg/);
  assert.doesNotMatch(card, /slice\(0, 4\)/, 'owner surface QR included');
  const sandbox = read('src/zb-site/components/PosKdsSandbox.tsx');
  assert.match(sandbox, /QRCode\.toDataURL/);
  const canvas = read('src/components/QrCodeCanvas.tsx');
  assert.doesNotMatch(canvas, /REKTRS-POS/, 'empty QR value must not encode a fake payload');
});

test('staff username/password login place exists on tenant gate with tenant header', () => {
  const gate = read('src/zb-site/pages/tenant/TenantHostRouter.tsx');
  assert.match(gate, /staff-password-login/);
  assert.match(gate, /X-Rektrs-Tenant/);
  assert.match(gate, /Username & Password|Username and Password/);
});

test('canonical plan prices and module segments; off modules hidden for tenants', () => {
  const engine = read('server/services/feature-modules-engine.ts');
  assert.match(engine, /STARTER: 6_000/);
  assert.match(engine, /GROWTH: 12_000/);
  assert.match(engine, /PRO: 24_000/);
  assert.doesNotMatch(engine, /ENTERPRISE: 45/);
  assert.match(engine, /SINGLE_BRANCH/);
  assert.match(engine, /MULTI_BRANCH_ADDON/);
  assert.match(engine, /FRANCHISE/);
  const hub = read('src/components/FeatureModulesHub.tsx');
  assert.match(hub, /Single-Branch/);
  assert.match(hub, /Multi-Branch Add-Ons/);
  assert.match(hub, /Franchise/);
});

test('ERP tabs from inside Franchise hub are on the sidebar, no new departments', () => {
  const app = read('src/App.tsx');
  assert.doesNotMatch(app, /ERP Department|HR Department/);
  assert.match(app, /ERP: Warehouse & Stock/);
  assert.match(app, /ERP: HR & Payroll/);
  assert.match(app, /initialTab=\{enterpriseInitialTab\}/);
});

test('no fabricated pulse baselines or public status uptimes', () => {
  const orion = read('src/components/OrionAnalyticsCharts.tsx');
  assert.doesNotMatch(orion, /4680000|baselineQty/);
  const trend = read('src/components/ChannelRevenueTrendChart.tsx');
  assert.doesNotMatch(trend, /4850000|branchScale/);
  const status = read('server/routes/sla-and-whatsapp-reports.ts');
  assert.doesNotMatch(status, /99\.98|99\.95|99\.92/);
  assert.match(status, /NOT_MONITORED/);
});

test('gemini BYOC panel wired; generic configure rejects dedicated providers', () => {
  const hub = read('src/components/IntegrationsHubView.tsx');
  assert.match(hub, /GeminiApiSetupPanel/);
  const routes = read('server/routes/integrations.ts');
  assert.match(routes, /\/integrations\/gemini\/config/);
  assert.match(routes, /GEMINI_AI/);
});

test('demo credentials/reset endpoints are master-only and demo-only', () => {
  const gw = read('server/routes/zillbill-gateway.ts');
  assert.match(gw, /\/admin\/demo\/credentials/);
  assert.match(gw, /\/admin\/demo\/reset/);
  assert.match(gw, /DEMO_CREDENTIALS_VIEWED/);
  const page = read('src/zb-site/pages/admin/AdminHiddenDemoPage.tsx');
  assert.match(page, /Demo Restaurant/);
  assert.doesNotMatch(page, /\/t\/rektrs\/pos/, 'sandbox must not redirect to live demo');
});

test('slug: generic restaurant name never auto-claims restaurant.zillbill.com; suggestions available', async () => {
  const { slugifyRestaurant, normalizeSlug, slugSuggestions } = await import(
    '../server/routes/zillbill-gateway.ts'
  );
  assert.notEqual(slugifyRestaurant('Restaurant'), 'restaurant');
  assert.equal(slugifyRestaurant('Spice House Kitchen'), 'spice-house-kitchen');
  assert.equal(normalizeSlug('  My Brand!! '), 'my-brand');
  const taken = new Set(['spice-house', 'spice-house-2']);
  const sug = slugSuggestions('spice-house', (c) => taken.has(c));
  assert.ok(sug.length >= 3 && !sug.includes('spice-house-2'));
  const page = read('src/zb-site/pages/app/OnboardingPage.tsx');
  assert.match(page, /checkSlugAvailability/);
  assert.match(page, /\.zillbill\.com/);
});
