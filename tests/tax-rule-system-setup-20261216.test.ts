import test from 'node:test';
import assert from 'node:assert/strict';
import { applySalesTaxRuleToConfig, type OdooTaxRule } from '../server/services/odoo-tax-engine.ts';

const rule = (over: Partial<OdooTaxRule>): OdooTaxRule => ({
  id: 'r1', code: 'NO-TAX', name: 'No Tax', scope: 'SALES', computation: 'PERCENTAGE',
  rateBps: 0, priceIncluded: false, channels: ['ALL'], paymentModes: ['ALL'],
  glAccountCode: '2100', active: true, ...over,
});

test('No Tax rule zeroes POS tax config', () => {
  const c = applySalesTaxRuleToConfig(rule({}), { cashTaxBps: 1600, digitalTaxBps: 800, taxAuthority: 'PRA Punjab' });
  assert.equal(c.cashTaxBps, 0); assert.equal(c.digitalTaxBps, 0);
  assert.equal(c.taxAuthority, 'NONE'); assert.equal(c.appliedRuleCode, 'NO-TAX');
});
test('ALL-modes rule drives both tender rates', () => {
  const c = applySalesTaxRuleToConfig(rule({ code: 'GST-5', rateBps: 500 }), null);
  assert.equal(c.cashTaxBps, 500); assert.equal(c.digitalTaxBps, 500);
});
test('CASH-only rule keeps digital rate', () => {
  const c = applySalesTaxRuleToConfig(rule({ code: 'C16', rateBps: 1600, paymentModes: ['CASH'] }), { cashTaxBps: 0, digitalTaxBps: 800, taxAuthority: 'NONE' });
  assert.equal(c.cashTaxBps, 1600); assert.equal(c.digitalTaxBps, 800); assert.equal(c.dualTaxEnabled, true);
});
