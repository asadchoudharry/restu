import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('dashboard cash vs digital carries no tax authority or rates', () => {
  const dashboard = read('src/components/AdminOperqonAndEnterprise.tsx');
  assert.ok(dashboard.includes('Cash vs Digital Split'));
  assert.ok(!dashboard.includes('Cash vs Digital Split (PRA'));
  assert.ok(!dashboard.includes('Avg prep window 11m 20s'));
  assert.ok(!dashboard.includes('Bilal Khan'));
  assert.ok(!/Require M-08|Activate M-08|Enable M-05|P-04 JazzCash/.test(dashboard));
});

test('channel chart is built from recorded orders, not static totals', () => {
  const chart = read('src/components/ChannelRevenueTrendChart.tsx');
  assert.ok(!/4850000|5200000|deterministic|jitter|hashSeed/.test(chart));
  assert.ok(chart.includes('ctx.orders.filter'));
  assert.ok(chart.includes('Today by Hour'));
});

test('new panels use professional English, not Roman Urdu or dev terms', () => {
  for (const path of [
    'src/components/PrintFieldSelectionPanel.tsx',
    'src/components/BuyerCentreView.tsx',
    'src/components/HardwareHubView.tsx',
    'src/components/OwnerBusinessAndExportsView.tsx',
    'src/components/FiscalAndZatcaStudio.tsx',
    'src/zb-site/pages/admin/AdminPlansPage.tsx',
  ]) {
    assert.ok(!/karein|hogi|ayegi|waghera|maslan|bakaya|maal|adaigi|spooler|Binary Byte/.test(read(path)), path);
  }
});

test('buyer centre and contacts tabs stay visible', () => {
  const view = read('src/components/DeliveryAndMandiView.tsx');
  assert.ok(view.includes("label: 'Buyer Centre'"));
  assert.ok(view.includes("label: 'Contacts'"));
  assert.ok(view.includes('flex flex-wrap items-center gap-1'));
});
