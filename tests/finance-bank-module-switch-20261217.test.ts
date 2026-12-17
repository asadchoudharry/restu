import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..'); const read=(r:string)=>fs.readFileSync(path.join(root,r),'utf8');
const hub=read('src/components/EnterpriseSuiteHubView.tsx'), cash=read('src/components/CashflowPaymentsHub.tsx'), tenant=read('src/zb-site/pages/app/CustomerDashboardPage.tsx');
test('bank first in finance, no production security in tenant dashboard',()=>{assert.ok(hub.indexOf("label: 'Bank Accounts'")<hub.indexOf("label: 'Cash Flow & IBFT Batches'"));assert.doesNotMatch(hub,/Production Security/);assert.doesNotMatch(hub,/Production Security & Bank Registry/);});
test('no module switch/tax in POS dashboard, tenant keeps modules',()=>{assert.doesNotMatch(hub,/Module Switches|MODULES_CONTROL/);assert.doesNotMatch(hub,/label: 'Tax \/ Without-Tax & Receipts'/);assert.match(tenant,/<FeatureModulesHub mode="TENANT" \/>/);});
test('cashflow light no phase',()=>{assert.doesNotMatch(cash,/Phase\s*\d+/);assert.doesNotMatch(cash,/bg-slate-900/);});
