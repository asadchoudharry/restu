import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isOrderTaxChargeable } from '../server/services/order-validation.ts';

const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');

test('non-tax tenant: grandfathered fiscal modules alone are not tax-configured', () => {
  assert.equal(isOrderTaxChargeable({
    taxConfig: { taxAuthority: 'NONE', cashTaxBps: 0, digitalTaxBps: 0 },
    profile: { taxMode: 'NONE', taxRegistered: false },
    dualTaxEnabled: true, zatcaEnabled: true,
  }), false);
  assert.equal(isOrderTaxChargeable({
    taxConfig: { taxAuthority: 'PRA', cashTaxBps: 1600, digitalTaxBps: 800 },
    profile: { taxMode: 'DUAL', taxRegistered: true },
    dualTaxEnabled: true, zatcaEnabled: false,
  }), true);
});

test('fiscal stamp and enqueue are tax-config gated', () => {
  assert.match(server, /function fiscalTaxConfigured\(\)/);
  assert.match(server, /if \(!fiscalTaxConfigured\(\)\) return \{\};/);
  assert.match(server, /if \(!fiscalTaxConfigured\(\) \|\| order\.status === 'VOIDED'\)/);
});

test('snapshot prune: non-tax/voided pending fiscal entries and paid/voided KDS tickets close', () => {
  assert.match(server, /Fiscal queue hygiene/);
  assert.match(server, /if \(!snapTaxChargeable\) return false;/);
  assert.match(server, /fst === 'VOIDED' \|\| fst === 'REFUNDED'/);
  assert.match(server, /st !== 'PAID' && st !== 'VOIDED' && st !== 'REFUNDED'/);
});

test('void and dedupe paths cancel pending fiscal entries', () => {
  const cancels = server.match(/db\.fiscalOutbox = db\.fiscalOutbox\.filter\(\(f\) => f\.orderId !== (?:order|dup)\.id \|\| f\.status === 'SYNCED'\)/g) || [];
  assert.ok(cancels.length >= 3, `expected >=3 fiscal cancel sites, got ${cancels.length}`);
});
