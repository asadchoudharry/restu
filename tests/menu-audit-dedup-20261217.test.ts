import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Menu audit (owner, 2026-12-17): one option, one place, in its relevant
// category. Hardware setup must not duplicate inside Print Centre, the
// KDS on/off switch lives only in Hardware & Peripherals, and merged
// tools (HR+Roster, Import+Export+LAN) have a single sidebar entry.
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('Print Centre holds templates/fields/jobs only; devices stay in Hardware', () => {
  const hw = read('../src/components/HardwareHubView.tsx');
  assert.ok(hw.includes('{!isPrintCentre && ('), 'device grid gated to Hardware mode');
  assert.ok(hw.includes('{isPrintCentre && ('), 'print sections gated to Print Centre');
  assert.ok(!hw.includes("label: 'Printer & Kitchens'"), 'no printer setup tab in Print Centre');
  assert.ok(!hw.includes('(also in Business Settings)'), 'no duplicate-setting note');
});

test('KDS on/off exists only in Hardware, not Business Settings', () => {
  const biz = read('../src/components/OwnerBusinessAndExportsView.tsx');
  assert.ok(!biz.includes('Kitchen Mode — KDS'), 'duplicate Kitchen Mode card removed');
  assert.ok(!biz.includes('FinancialReconciliationPanel'), 'finance recon not in Business Profile');
  const hw = read('../src/components/HardwareHubView.tsx');
  assert.ok(hw.includes('Kitchen display screen (KDS)'), 'single KDS switch in Hardware');
});

test('sidebar has one entry per job; merged tools are tabs inside the page', () => {
  const app = read('../src/App.tsx');
  const sidebar = app.slice(app.indexOf('Live Command'), app.indexOf('Mobile Admin Strip'));
  for (const gone of ['Excel Import & Export', 'Data Export Center', 'Roster & Peshgi']) {
    assert.ok(!sidebar.includes(`label="${gone}"`), `${gone} merged, not a sidebar entry`);
  }
  assert.ok(sidebar.includes('label="Data Import, Export & LAN"'));
  assert.ok(app.includes('TabbedAdminPage'), 'tabbed page wrapper present');
  // Business & Receipt Profile sits in Platform & Settings, New Branch
  // Setup sits with Franchise & Branches.
  const platform = sidebar.indexOf('Platform &amp; Settings');
  assert.ok(sidebar.indexOf('Business & Receipt Profile') > platform, 'business profile in Platform & Settings');
  assert.ok(sidebar.indexOf('New Branch Setup') < platform, 'new branch setup with Franchise');
  assert.ok(sidebar.indexOf('New Branch Setup') > sidebar.indexOf('Franchise & Branches'));
});

test('stock page tabs are scoped: warehouse tabs only in Warehouse, buyer only in Buyer Centre', () => {
  const view = read('../src/components/DeliveryAndMandiView.tsx');
  assert.ok(view.includes("invScope === 'WAREHOUSE'"), 'warehouse-scoped tabs');
  assert.ok(!view.includes("label: 'Recipe Costing Calculator' }"), 'no Recipe tab duplicate');
});

test('Enterprise Suite menu gone; panels live in their departments, no visible codes', () => {
  const app = read('../src/App.tsx');
  assert.ok(!app.includes('label="Enterprise Suite"'), 'no Enterprise Suite sidebar entry');
  for (const sec of ['WHATSAPP_BOT', 'CENTRAL_KITCHEN', 'FRANCHISE', 'CATERING', 'AI_FORECAST', 'MULTI_TERMINAL', 'SUPPLIER_PO']) {
    assert.ok(app.includes(`enterpriseSection="${sec}"`) || app.includes(`'${sec}'`), `${sec} panel placed`);
  }
  const ent = read('../src/components/AdminOperqonAndEnterprise.tsx');
  assert.ok(!ent.includes('AI Suite (E-01'), 'no E-code range in heading');
  assert.ok(!ent.includes('Combo Meal Bundle (M-05)'), 'no M-code on combo deals');
  assert.ok(!app.includes('(M-09)') && !app.includes('(M-11)') && !app.includes('(M-13)'), 'no M-codes on guest surfaces');
});

test('price books, happy hour, combos and printable sheet live in Menu & Pricing, not Franchise', () => {
  const app = read('../src/App.tsx');
  assert.ok(app.includes('Branch Price Books, Happy Hour & Combos'), 'price-book tab in Menu & Pricing');
  assert.ok(!app.includes("'PRICEBOOK_PROMOS'"), 'franchise visibility independent of price books');
  const hub = read('../src/components/EnterpriseSuiteHubView.tsx');
  assert.ok(!hub.includes("category: 'FRANCHISE_DEPT', label: 'Price-Books"), 'no price-book tab in Franchise');
  const pb = read('../src/components/PriceBookPromoHub.tsx');
  for (const label of ['Branch Price Books', 'Happy Hour & Promos', 'Combo Deals', 'Printable Price Sheet']) {
    assert.ok(pb.includes(label), `${label} tab present`);
  }
});
