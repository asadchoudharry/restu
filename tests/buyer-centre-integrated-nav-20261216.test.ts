import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
test('supplier portal, RFQ, 3-way AP and rate audit live in Buyer Centre, not Enterprise', () => {
  const buyer = read('src/components/BuyerCentreView.tsx');
  for (const label of ['Suppliers & Ledger', 'Supplier Portal & RFQ Bids', 'POs, 3-Way Match & AP', 'Vendor Rate Audit']) assert.ok(buyer.includes(label), label);
  const ent = read('src/components/EnterpriseSuiteHubView.tsx');
  for (const gone of ['Supplier Portal & RFQ Bids', 'POs, 3-Way Match & AP', 'Vendor Rate Audit & Re-Pricing', 'Warehouse ERP & Fraud', 'Multi-Warehouse ERP']) assert.ok(!ent.includes(gone), gone);
});
test('AI Business Intelligence lives under Live Command, not Enterprise', () => {
  const app = read('src/App.tsx');
  assert.ok(app.includes("label=\"AI Business Intelligence\""));
  assert.ok(app.indexOf('Live Command') < app.indexOf('AI Business Intelligence'));
  assert.ok(!read('src/components/EnterpriseSuiteHubView.tsx').includes('AiBusinessIntelligenceHub'));
});
