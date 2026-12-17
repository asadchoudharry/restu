import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCleanProductionDatabase } from '../server/services/onboarding.ts';

test('provisioning with business details only: no branch, tables or PIN asked or seeded', () => {
  const db = createCleanProductionDatabase({
    restaurantName: 'Test Restaurant',
    currency: 'PKR',
    taxRegime: 'NONE',
    packageTier: 'GROWTH',
    ownerName: 'Test Owner',
  });
  assert.equal(db.branchName, 'Main Branch');
  assert.equal(db.tables.length, 0);
  assert.equal(db.catalog.length, 0);
  assert.equal(db.staff.length, 1);
  assert.equal(db.staff[0].role, 'OWNER');
  assert.equal(db.staff[0].pinHash, undefined);
});

test('explicit owner PIN still seeds a hashed PIN', () => {
  const db = createCleanProductionDatabase({
    restaurantName: 'Test Restaurant',
    branchName: 'DHA',
    currency: 'PKR',
    taxRegime: 'NONE',
    packageTier: 'GROWTH',
    ownerName: 'Test Owner',
    ownerPin: '4321',
  });
  assert.equal(db.branchName, 'DHA');
  assert.ok(db.staff[0].pinHash);
  assert.notEqual(db.staff[0].pinHash, '4321');
});

test('wizard and route no longer ask for branch, tables or staff PINs', () => {
  const wizard = readFileSync(new URL('../src/components/BranchOnboardingWizard.tsx', import.meta.url), 'utf8');
  for (const banned of ['Staff PIN', 'Owner PIN', 'Branch Name', 'Dining Tables', 'Menu Import', 'Printer & Launch']) {
    assert.ok(!wizard.includes(banned), `wizard must not contain: ${banned}`);
  }
  assert.ok(wizard.includes('Business Details'));
  const route = readFileSync(new URL('../server/routes/onboarding.ts', import.meta.url), 'utf8');
  assert.ok(!route.includes('Restaurant name and branch name are required'));
  assert.ok(!route.includes('override PIN are required'));
  const page = readFileSync(new URL('../src/zb-site/pages/app/OnboardingPage.tsx', import.meta.url), 'utf8');
  assert.ok(!page.includes('Please enter your branch name'));
});

test('super admin tenant provisioning asks no branch, tables or staff PIN', () => {
  const page = readFileSync(new URL('../src/zb-site/pages/admin/AdminTenantsPage.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /Branch Staff PIN|pTables|pPin|pBranch|tables_count|staff_pin|branch_name:/);
  const gateway = readFileSync(new URL('../server/routes/zillbill-gateway.ts', import.meta.url), 'utf8');
  assert.match(gateway, /const tablesCount = Number\(b\.tables_count \?\? 0\)/);
  assert.doesNotMatch(gateway, /Branch name is required/);
  assert.doesNotMatch(gateway, /staff_pin \|\| '1234'/);
  assert.doesNotMatch(gateway, /tables_count: 12/);
});

test('platform console and public onboarding ask no branch; backend defaults Main Branch', () => {
  const console_ = readFileSync(new URL('../src/components/PlatformAdminConsole.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(console_, /Flagship Branch|setBranchName/);
  const page = readFileSync(new URL('../src/zb-site/pages/app/OnboardingPage.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /ob-branch|Branch Name \(optional\)|setBranchName/);
  const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  assert.match(server, /const branchName = \(rawBranchName \|\| ''\)\.trim\(\) \|\| 'Main Branch'/);
  assert.doesNotMatch(server, /flagship branch name are required/);
  // New non-sandbox seed is clean: 0 tables, empty menu, owner only, no PIN.
  assert.match(server, /fresh\.tables = \[\];\s*\n\s*fresh\.catalog = \[\];/);
});
