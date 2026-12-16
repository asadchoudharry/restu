import { Router, type Response } from 'express';
import { requireRoles, type AuthedRequest } from '../../src/middleware/auth.ts';
import type { JournalEntry } from '../../src/types/rektrs.ts';
import type { RektrsDatabase } from '../seed.ts';
import {
  applySalesTaxRuleToConfig,
  computeOdooLineTax,
  computeOdooTaxReturnSummary,
  DEFAULT_ODOO_TAX_RULES,
  type OdooTaxComputation,
  type OdooTaxLedgerEntry,
  type OdooTaxRule,
  type OdooTaxScope,
} from '../services/odoo-tax-engine.ts';

type DbWithOdooTax = RektrsDatabase & {
  odooTaxRules?: OdooTaxRule[];
  odooTaxLedger?: OdooTaxLedgerEntry[];
};

export interface TaxEngineRouterDeps {
  getDb: () => RektrsDatabase;
  saveDbAsync: (reason: string) => Promise<unknown>;
  getPublicContext: () => unknown;
  addBalancedJournal: (
    ref: string,
    sourceModule: string,
    description: string,
    lines: JournalEntry['lines']
  ) => JournalEntry;
  addAudit: (actor: string, role: string, action: string, detail: string, severity?: 'INFO' | 'WARNING' | 'CRITICAL') => void;
}

function ensureTaxState(rawDb: RektrsDatabase): { rules: OdooTaxRule[]; ledger: OdooTaxLedgerEntry[] } {
  const db = rawDb as DbWithOdooTax;
  if (!Array.isArray(db.odooTaxRules) || db.odooTaxRules.length === 0) {
    db.odooTaxRules = DEFAULT_ODOO_TAX_RULES.map((r) => ({ ...r }));
  }
  if (!Array.isArray(db.odooTaxLedger)) {
    db.odooTaxLedger = [];
  }
  return { rules: db.odooTaxRules, ledger: db.odooTaxLedger };
}

/** Push a Sales rule into taxConfig + business/enterprise profile so Business Settings and POS use it. */
function syncSalesRuleToSystem(db: RektrsDatabase, rule: OdooTaxRule): void {
  if (rule.scope === 'PURCHASE' || !rule.active) return;
  const config = applySalesTaxRuleToConfig(rule, db.taxConfig);
  db.taxConfig = config;
  const noTax = config.cashTaxBps === 0 && config.digitalTaxBps === 0;
  const withProfile = db as RektrsDatabase & { businessProfile?: Record<string, unknown> };
  if (withProfile.businessProfile) {
    withProfile.businessProfile = {
      ...withProfile.businessProfile,
      cashTaxBps: config.cashTaxBps,
      digitalTaxBps: config.digitalTaxBps,
      taxAuthority: config.taxAuthority,
      updatedAt: new Date().toISOString(),
    };
  }
  if (db.enterpriseProfile) {
    db.enterpriseProfile = {
      ...db.enterpriseProfile,
      taxMode: noTax ? 'NONE' : 'GST_DUAL',
      taxRegistered: !noTax,
      taxAuthority: noTax ? 'NONE' : db.enterpriseProfile.taxAuthority === 'NONE' ? 'PRA' : db.enterpriseProfile.taxAuthority,
      flatTaxRatePct: config.cashTaxBps / 100,
    };
  }
}

export function createTaxEngineRouter(deps: TaxEngineRouterDeps): Router {
  const router = Router();
  const adminOnly = requireRoles('OWNER', 'MANAGER', 'PLATFORM_ADMIN');
  const readRoles = requireRoles('OWNER', 'MANAGER', 'PLATFORM_ADMIN', 'ACCOUNTANT', 'CASHIER');

  router.get('/rules', readRoles, (_req: AuthedRequest, res: Response) => {
    const db = deps.getDb();
    const { rules, ledger } = ensureTaxState(db);

    // Derive live Sales Output Tax entries from paid POS orders so Tax Return Summary is always 100% live
    const derivedSalesEntries: OdooTaxLedgerEntry[] = (db.orders || [])
      .filter((o) => o.status === 'PAID' && o.taxPaisa > 0)
      .map((o) => {
        const isDigital = (o.tenders || []).every((t) => t.method !== 'CASH');
        return {
          id: `pos-tax-${o.id}`,
          date: o.createdAt,
          direction: 'SALES_OUTPUT',
          taxRuleId: isDigital ? 'tax-sell-pra-dig-8' : 'tax-sell-pra-cash-16',
          taxRuleCode: isDigital ? 'PRA-SELL-08' : 'PRA-SELL-16',
          taxRuleName: isDigital ? 'Sales GST (Digital / Card / Raast)' : 'Sales GST (Cash / Standard)',
          refId: o.orderNumber,
          partyName: o.customerName || 'Walk-in Guest',
          taxableBasePaisa: Math.max(0, o.subtotalPaisa - (o.discountPaisa || 0)),
          taxAmountPaisa: o.taxPaisa,
          grossTotalPaisa: o.totalPaisa,
          glAccountCode: '2100',
        };
      });

    const combinedLedger = [...ledger, ...derivedSalesEntries].sort((a, b) => b.date.localeCompare(a.date));
    const summary = computeOdooTaxReturnSummary(combinedLedger);

    res.json({
      ok: true,
      rules,
      summary,
      recentLedger: combinedLedger.slice(0, 60),
      taxConfig: db.taxConfig || null,
    });
  });

  router.post('/rules', adminOnly, async (req: AuthedRequest, res: Response) => {
    const db = deps.getDb();
    const { rules } = ensureTaxState(db);
    const body = (req.body || {}) as Partial<OdooTaxRule> & { ratePct?: number; fixedAmountPkr?: number };

    const name = String(body.name || '').trim();
    const code = String(body.code || '').trim().toUpperCase();
    if (!name || !code) {
      res.status(400).json({ error: 'TAX_FIELDS_REQUIRED', message: 'Tax code and name are required.' });
      return;
    }

    const scope: OdooTaxScope =
      body.scope === 'SALES' || body.scope === 'PURCHASE' || body.scope === 'BOTH' ? body.scope : 'SALES';
    const computation: OdooTaxComputation = body.computation === 'FIXED_PAISA' ? 'FIXED_PAISA' : 'PERCENTAGE';
    const rateBps =
      body.ratePct !== undefined
        ? Math.max(0, Math.min(5000, Math.round(Number(body.ratePct) * 100)))
        : Math.max(0, Math.min(5000, Math.round(Number(body.rateBps ?? 0))));
    const fixedAmountPaisa =
      body.fixedAmountPkr !== undefined
        ? Math.max(0, Math.round(Number(body.fixedAmountPkr) * 100))
        : Math.max(0, Math.round(Number(body.fixedAmountPaisa ?? 0)));

    const rule: OdooTaxRule = {
      id: body.id || `tax-${scope.toLowerCase()}-${Date.now()}`,
      code,
      name,
      scope,
      computation,
      rateBps,
      fixedAmountPaisa: computation === 'FIXED_PAISA' ? fixedAmountPaisa : undefined,
      priceIncluded: Boolean(body.priceIncluded),
      channels: Array.isArray(body.channels) && body.channels.length > 0 ? body.channels : ['ALL'],
      paymentModes: Array.isArray(body.paymentModes) && body.paymentModes.length > 0 ? body.paymentModes : ['ALL'],
      glAccountCode: String(body.glAccountCode || (scope === 'PURCHASE' ? '1150' : '2100')).trim(),
      active: body.active !== undefined ? Boolean(body.active) : true,
      description: body.description ? String(body.description).trim() : undefined,
    };

    const idx = rules.findIndex((r) => r.id === rule.id || r.code === rule.code);
    if (idx >= 0) {
      rules[idx] = rule;
    } else {
      rules.push(rule);
    }

    syncSalesRuleToSystem(db, rule);
    deps.addAudit(
      req.sessionUser?.name || 'Owner',
      req.sessionUser?.role || 'OWNER',
      'ODOO_TAX_RULE_SAVED',
      `Saved ${rule.scope} tax rule ${rule.code} (${rule.name}, ${(rule.rateBps / 100).toFixed(2)}%, ${rule.priceIncluded ? 'Inclusive' : 'Exclusive'}).`,
      'INFO'
    );
    await deps.saveDbAsync('ODOO_TAX_RULE_SAVED');

    res.json({ ok: true, rule, rules, taxConfig: db.taxConfig || null, context: deps.getPublicContext() });
  });

  router.post('/rules/:id/apply', adminOnly, async (req: AuthedRequest, res: Response) => {
    const db = deps.getDb();
    const { rules } = ensureTaxState(db);
    const id = String(req.params.id || '');
    const rule = rules.find((r) => r.id === id || r.code === id);
    if (!rule || rule.scope === 'PURCHASE') {
      res.status(404).json({ error: 'SALES_TAX_RULE_NOT_FOUND', message: 'Select a Sales tax rule to apply.' });
      return;
    }
    rule.active = true;
    syncSalesRuleToSystem(db, rule);
    deps.addAudit(
      req.sessionUser?.name || 'Owner',
      req.sessionUser?.role || 'OWNER',
      'ODOO_TAX_RULE_APPLIED',
      `Applied sales tax rule ${rule.code} (${rule.name}) to Business Settings and POS.`,
      'INFO'
    );
    await deps.saveDbAsync('ODOO_TAX_RULE_APPLIED');
    res.json({ ok: true, rule, rules, taxConfig: db.taxConfig || null, context: deps.getPublicContext() });
  });

  router.delete('/rules/:id', adminOnly, async (req: AuthedRequest, res: Response) => {
    const db = deps.getDb();
    const { rules } = ensureTaxState(db);
    const id = String(req.params.id || '');
    const idx = rules.findIndex((r) => r.id === id);
    if (idx < 0) {
      res.status(404).json({ error: 'TAX_RULE_NOT_FOUND', message: 'Tax rule not found.' });
      return;
    }
    const [removed] = rules.splice(idx, 1);
    deps.addAudit(
      req.sessionUser?.name || 'Owner',
      req.sessionUser?.role || 'OWNER',
      'ODOO_TAX_RULE_DELETED',
      `Removed tax rule ${removed.code} (${removed.name}).`,
      'WARNING'
    );
    await deps.saveDbAsync('ODOO_TAX_RULE_DELETED');
    res.json({ ok: true, rules });
  });

  router.post('/simulate', readRoles, (req: AuthedRequest, res: Response) => {
    const db = deps.getDb();
    const { rules } = ensureTaxState(db);
    const body = (req.body || {}) as { ruleId?: string; amountPkr?: number };
    const rule = rules.find((r) => r.id === body.ruleId || r.code === body.ruleId);
    if (!rule) {
      res.status(404).json({ error: 'TAX_RULE_NOT_FOUND', message: 'Select a valid tax rule to simulate.' });
      return;
    }
    const amountPaisa = Math.max(0, Math.round(Number(body.amountPkr || 0) * 100));
    const calc = computeOdooLineTax({ amountPaisa, rule });
    res.json({ ok: true, rule, ...calc });
  });

  router.post('/record-purchase-tax', adminOnly, async (req: AuthedRequest, res: Response) => {
    const db = deps.getDb();
    const { rules, ledger } = ensureTaxState(db);
    const body = (req.body || {}) as {
      ruleId?: string;
      supplierName?: string;
      invoiceRef?: string;
      amountPkr?: number;
      paidByCash?: boolean;
    };

    const rule = rules.find((r) => (r.id === body.ruleId || r.code === body.ruleId) && (r.scope === 'PURCHASE' || r.scope === 'BOTH'));
    if (!rule) {
      res.status(400).json({ error: 'PURCHASE_TAX_RULE_REQUIRED', message: 'Select a valid Purchase Tax rule.' });
      return;
    }
    const amountPaisa = Math.round(Number(body.amountPkr || 0) * 100);
    if (amountPaisa <= 0) {
      res.status(400).json({ error: 'INVALID_AMOUNT', message: 'Enter a positive invoice amount in PKR.' });
      return;
    }

    const calc = computeOdooLineTax({ amountPaisa, rule });
    const refId = String(body.invoiceRef || `PINV-${Date.now().toString().slice(-6)}`).trim();
    const partyName = String(body.supplierName || 'Vendor / Supplier').trim();

    const entry: OdooTaxLedgerEntry = {
      id: `ptax-${Date.now()}`,
      date: new Date().toISOString(),
      direction: 'PURCHASE_INPUT',
      taxRuleId: rule.id,
      taxRuleCode: rule.code,
      taxRuleName: rule.name,
      refId,
      partyName,
      taxableBasePaisa: calc.taxableBasePaisa,
      taxAmountPaisa: calc.taxAmountPaisa,
      grossTotalPaisa: calc.grossTotalPaisa,
      glAccountCode: rule.glAccountCode || '1150',
    };
    ledger.unshift(entry);

    // Post balanced double-entry journal for Purchase + Claimable Input Tax
    const creditAccount = body.paidByCash ? '1001' : '2000';
    const creditLabel = body.paidByCash ? 'Cash in Hand / Till' : 'Accounts Payable (Suppliers)';
    const lines: JournalEntry['lines'] = [
      {
        accountCode: '1300',
        accountName: 'Inventory / Purchases',
        debitPaisa: calc.taxableBasePaisa,
        creditPaisa: 0,
      },
    ];
    if (calc.taxAmountPaisa > 0) {
      lines.push({
        accountCode: rule.glAccountCode || '1150',
        accountName: `Input Tax Receivable (${rule.code})`,
        debitPaisa: calc.taxAmountPaisa,
        creditPaisa: 0,
      });
    }
    lines.push({
      accountCode: creditAccount,
      accountName: creditLabel,
      debitPaisa: 0,
      creditPaisa: calc.grossTotalPaisa,
    });

    deps.addBalancedJournal(
      refId,
      'ODOO_PURCHASE_TAX',
      `Purchase Bill ${refId} (${partyName}) with ${rule.name}`,
      lines
    );
    deps.addAudit(
      req.sessionUser?.name || 'Owner',
      req.sessionUser?.role || 'OWNER',
      'PURCHASE_INPUT_TAX_RECORDED',
      `Recorded purchase input tax ${rule.code} on ${refId} (${partyName}): Base Rs ${(calc.taxableBasePaisa / 100).toFixed(2)}, Tax Rs ${(calc.taxAmountPaisa / 100).toFixed(2)}.`,
      'INFO'
    );
    await deps.saveDbAsync('PURCHASE_INPUT_TAX_RECORDED');

    res.json({ ok: true, entry, context: deps.getPublicContext() });
  });

  return router;
}
