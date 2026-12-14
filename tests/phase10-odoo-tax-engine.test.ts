import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeOdooLineTax,
  computeOdooTaxReturnSummary,
  DEFAULT_ODOO_TAX_RULES,
  type OdooTaxRule,
} from '../server/services/odoo-tax-engine.ts';

describe('Phase 10 — Odoo-Style Buy/Sell Tax Engine & Automated Net Tax Ledger', () => {
  it('computes exact integer-paisa exclusive, inclusive, and fixed taxes', () => {
    const sales16 = DEFAULT_ODOO_TAX_RULES.find((r) => r.code === 'PRA-SELL-16')!;
    const excl = computeOdooLineTax({ amountPaisa: 100000, rule: sales16 });
    assert.equal(excl.taxableBasePaisa, 100000);
    assert.equal(excl.taxAmountPaisa, 16000);
    assert.equal(excl.grossTotalPaisa, 116000);

    const inclRule: OdooTaxRule = { ...sales16, priceIncluded: true };
    const incl = computeOdooLineTax({ amountPaisa: 116000, rule: inclRule });
    assert.equal(incl.taxableBasePaisa, 100000);
    assert.equal(incl.taxAmountPaisa, 16000);
    assert.equal(incl.grossTotalPaisa, 116000);

    const fixedRule: OdooTaxRule = {
      ...sales16,
      computation: 'FIXED_PAISA',
      fixedAmountPaisa: 5000,
      priceIncluded: false,
    };
    const fixed = computeOdooLineTax({ amountPaisa: 50000, rule: fixedRule });
    assert.equal(fixed.taxAmountPaisa, 5000);
    assert.equal(fixed.grossTotalPaisa, 55000);
  });

  it('computes Output Sales Tax minus Purchase Input Tax = Net Tax Payable', () => {
    const summary = computeOdooTaxReturnSummary([
      {
        id: '1',
        date: '2026-12-15T10:00:00Z',
        direction: 'SALES_OUTPUT',
        taxRuleId: 'tax-sell-pra-cash-16',
        taxRuleCode: 'PRA-SELL-16',
        taxRuleName: 'Sales GST 16%',
        refId: 'ORD-1',
        partyName: 'Guest',
        taxableBasePaisa: 100000,
        taxAmountPaisa: 16000,
        grossTotalPaisa: 116000,
        glAccountCode: '2100',
      },
      {
        id: '2',
        date: '2026-12-15T11:00:00Z',
        direction: 'PURCHASE_INPUT',
        taxRuleId: 'tax-buy-fbr-18',
        taxRuleCode: 'FBR-BUY-18',
        taxRuleName: 'Purchase Input GST 18%',
        refId: 'PINV-1',
        partyName: 'Metro Cash & Carry',
        taxableBasePaisa: 50000,
        taxAmountPaisa: 9000,
        grossTotalPaisa: 59000,
        glAccountCode: '1150',
      },
    ]);
    assert.equal(summary.outputSalesTaxPaisa, 16000);
    assert.equal(summary.inputPurchaseTaxPaisa, 9000);
    assert.equal(summary.netTaxPayablePaisa, 7000);
    assert.equal(summary.byRule.length, 2);
  });

  it('mounts /api/v1/tax-engine in server.ts and OdooTaxEnginePanel in OwnerBusinessAndExportsView.tsx', () => {
    const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
    assert.ok(serverSrc.includes("'/api/v1/tax-engine'"));

    const viewSrc = fs.readFileSync(path.resolve('src/components/OwnerBusinessAndExportsView.tsx'), 'utf8');
    assert.ok(viewSrc.includes('OdooTaxEnginePanel'));
  });
});
