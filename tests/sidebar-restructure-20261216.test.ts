import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const hub = readFileSync(new URL('../src/components/EnterpriseSuiteHubView.tsx', import.meta.url), 'utf8');
const waste = readFileSync(new URL('../src/components/WasteSustainabilityHub.tsx', import.meta.url), 'utf8');
const rfq = readFileSync(new URL('../src/components/SupplierRfqHub.tsx', import.meta.url), 'utf8');

test('Franchise, Events & ERP menu is gone; Franchise & Branches is its own menu', () => {
  assert.ok(!app.includes('Franchise, Events & ERP'));
  assert.ok(app.includes("label=\"Franchise & Branches\""));
  assert.ok(app.includes("section={adminRoute}"));
});

test('each department has its own sidebar menu', () => {
  for (const label of ['Finance & Treasury', 'Events & Catering', 'Brand, Loyalty & Guest',
    'Safety & Compliance', 'Import, Export & LAN', 'Branch & Floor Ops', 'Human Resources', 'Menu Intelligence']) {
    assert.ok(app.includes(`label="${label}"`), label);
  }
});

test('module off hides the whole department menu', () => {
  assert.ok(app.includes("sectionVisible(['FRANCHISE', 'FRANCHISE_BOARDROOM', 'PRICEBOOK_PROMOS'])"));
  assert.ok(app.includes('{franchiseVisible && ('));
  assert.ok(app.includes("show: franchiseVisible"));
});

test('warehouse stock tabs live inside Warehouse ERP page', () => {
  assert.ok(app.includes('section="WAREHOUSE_STOCK"'));
  assert.ok(hub.includes("id: 'WAREHOUSE', category: 'WAREHOUSE_INV_DEPT'"));
});

test('loyalty churn sits with gift cards, not menu intelligence', () => {
  assert.ok(hub.includes("id: 'CRM_CHURN', category: 'BRAND_GUEST_DEPT'"));
});

test('waste and supplier dashboards use light brand colours', () => {
  for (const src of [waste, rfq]) {
    assert.ok(!src.includes('bg-slate-900'));
    assert.ok(!src.includes('bg-rose-950'));
    assert.ok(!src.includes('text-teal-'));
    assert.ok(!src.includes('text-cyan-'));
  }
});

test('print centre: no black ready pill, own page, no sideways cut', () => {
  const runner = readFileSync(new URL('../src/components/PrintStationRunner.tsx', import.meta.url), 'utf8');
  const hw = readFileSync(new URL('../src/components/HardwareHubView.tsx', import.meta.url), 'utf8');
  assert.ok(runner.includes("status !== 'error'"));
  assert.ok(!runner.includes("' · ready'"));
  assert.ok(app.includes('label="Print Centre"'));
  assert.ok(hw.includes("'Print Centre'"));
  assert.ok(hw.includes('overflow-x-hidden'));
});

test('print centre templates menu, settings moved, Operqon name gone', () => {
  const hw = readFileSync(new URL('../src/components/HardwareHubView.tsx', import.meta.url), 'utf8');
  const biz = readFileSync(new URL('../src/components/OwnerBusinessAndExportsView.tsx', import.meta.url), 'utf8');
  assert.ok(hw.includes("label: 'Templates'"));
  assert.ok(hw.includes('PrintTemplatesPanel'));
  assert.ok(!biz.includes('Header / Footer Design Template'));
  assert.ok(app.includes('Platform &amp; Settings'));
  assert.ok(!app.includes('Operqon Store'));
});
