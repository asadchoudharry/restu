import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { isOrderTaxChargeable, validateOrderAuthorizations } from '../server/services/order-validation.ts';
import { isTenantTaxConfigured, taxRatePctLabel } from '../src/utils/money.ts';

const read = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('No-Tax tenant: taxExempt flag never blocks a cashier checkout', () => {
  const res = validateOrderAuthorizations({
    actorRole: 'CASHIER',
    hasValidManagerPin: false,
    taxExempt: true,
    subtotalPaisa: 100000,
    discountPaisa: 0,
    taxConfigured: false,
  });
  assert.equal(res.ok, true);
});

test('Configured tax: exempt override still requires Manager/Owner', () => {
  const blocked = validateOrderAuthorizations({
    actorRole: 'CASHIER',
    hasValidManagerPin: false,
    taxExempt: true,
    subtotalPaisa: 100000,
    discountPaisa: 0,
    taxConfigured: true,
  });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.error, 'MANAGER_AUTH_REQUIRED');
  const manager = validateOrderAuthorizations({
    actorRole: 'MANAGER',
    hasValidManagerPin: false,
    taxExempt: true,
    subtotalPaisa: 100000,
    discountPaisa: 0,
    taxConfigured: true,
  });
  assert.equal(manager.ok, true);
});

test('isOrderTaxChargeable: No-Tax profile and unconfigured rates charge nothing', () => {
  // Saray-e-Nawab shape: taxMode NONE even if stale rates remain saved.
  assert.equal(isOrderTaxChargeable({
    taxConfig: { taxAuthority: 'PRA', cashTaxBps: 1600, digitalTaxBps: 800 },
    profile: { taxMode: 'NONE', taxRegistered: false },
    dualTaxEnabled: true, zatcaEnabled: false,
  }), false);
  assert.equal(isOrderTaxChargeable({
    taxConfig: { taxAuthority: 'NONE', cashTaxBps: 0, digitalTaxBps: 0 },
    profile: { taxMode: 'GST_DUAL', taxRegistered: true },
    dualTaxEnabled: true, zatcaEnabled: false,
  }), false);
  assert.equal(isOrderTaxChargeable({
    taxConfig: { taxAuthority: 'PRA', cashTaxBps: 1600, digitalTaxBps: 800 },
    profile: { taxMode: 'GST_DUAL', taxRegistered: true },
    dualTaxEnabled: true, zatcaEnabled: false,
  }), true);
  assert.equal(isOrderTaxChargeable({
    taxConfig: { taxAuthority: 'PRA', cashTaxBps: 1600, digitalTaxBps: 800 },
    profile: { taxMode: 'GST_DUAL', taxRegistered: true },
    dualTaxEnabled: false, zatcaEnabled: false,
  }), false);
  assert.equal(isOrderTaxChargeable({
    taxConfig: { taxAuthority: 'ZATCA', cashTaxBps: 1500, digitalTaxBps: 1500 },
    profile: { taxMode: 'VAT_FLAT', taxRegistered: true, flatTaxRatePct: 15 },
    dualTaxEnabled: false, zatcaEnabled: true,
  }), true);
});

test('tenant tax gate + rate labels come only from configured rates', () => {
  assert.equal(isTenantTaxConfigured(
    { taxAuthority: 'PRA', cashTaxBps: 1600, digitalTaxBps: 800 },
    { taxMode: 'NONE', taxRegistered: false },
  ), false);
  assert.equal(isTenantTaxConfigured(
    { taxAuthority: 'NONE', cashTaxBps: 0, digitalTaxBps: 0 },
    { taxMode: 'GST_DUAL', taxRegistered: true },
  ), false);
  assert.equal(isTenantTaxConfigured(
    { taxAuthority: 'SRB', cashTaxBps: 1300, digitalTaxBps: 800 },
    { taxMode: 'GST_DUAL', taxRegistered: true },
  ), true);
  assert.equal(taxRatePctLabel(1600), '16%');
  assert.equal(taxRatePctLabel(850), '8.5%');
  assert.equal(taxRatePctLabel(0), '');
  assert.equal(taxRatePctLabel(undefined), '');
});

test('pay surfaces carry no hardcoded tax percentages', () => {
  const surfaces = [
    'src/components/TillWorkspace.tsx',
    'src/components/CustomerPoleDisplayView.tsx',
    'src/components/GuestAndDisplayViews.tsx',
    'src/components/DailyZReportModal.tsx',
    'src/components/VoidAndPartialRefundDrawers.tsx',
    'src/components/SelfServiceKioskView.tsx',
    'src/lib/hardware-hub.ts',
  ];
  const banned = [
    'Cash 16%', 'Card 8%', 'Raast 8%', 'Cash (16%)', 'Card POS (8%)',
    'Raast QR (8%)', 'JazzCash (8%)', 'Easypaisa (8%)',
    'Pay Digital (8% Tax vs 16% Cash)', 'Save 8% Tax',
    'Cash Total (16% Tax)', 'Digital / Raast (8%)', 'reduced 8% digital tax',
    'Instant Raast QR Pay (8% Tax)', 'Digital Tax (8%)', 'Instant 8% Digital Tax',
    '16% Cash / 8% Digital', 'Standard Fiscal Tax (16%)',
    'Tax Reversal (16%)', 'Tax Reversal (8%)',
    'Cash 16% Standard Tax', 'Lower 8% Digital Tax',
    'Total Amount (8% Digital Tax Applied)', 'vs Cash 16% rate',
    'CARD / RAAST (8% TAX)',
  ];
  for (const rel of surfaces) {
    const src = read(rel);
    for (const label of banned) {
      assert.ok(!src.includes(label), `${rel} still contains hardcoded "${label}"`);
    }
  }
});

test('Till sends taxExempt only when tax is configured; button hidden otherwise', () => {
  const till = read('src/components/TillWorkspace.tsx');
  assert.ok(till.includes('const effectiveTaxExempt = taxConfigured &&'));
  assert.ok(!till.includes('const effectiveTaxExempt = isWithoutTaxBusiness ||'));
  assert.ok(till.includes('{taxConfigured && ('));
  assert.ok(till.includes('cashTaxRateLabel'));
  assert.ok(till.includes('digitalTaxRateLabel'));
});

test('server order + pay-held settlement both bypass exempt block on no-tax', () => {
  const srv = read('server.ts');
  assert.ok(srv.includes('taxConfigured: orderTaxChargeable'));
  assert.ok(srv.includes('taxConfigured: heldTaxChargeable'));
  assert.ok(srv.includes('const effTaxExempt = heldTaxChargeable &&'));
  assert.ok(srv.includes('const effectiveTaxExempt = orderTaxChargeable && Boolean(taxExempt);'));
});
