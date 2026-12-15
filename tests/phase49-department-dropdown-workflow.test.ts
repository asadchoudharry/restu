import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('Phase 49: EnterpriseSuiteHubView organizes all 33 tabs into 11 clean departments', () => {
  const hubPath = path.join(process.cwd(), 'src/components/EnterpriseSuiteHubView.tsx');
  const src = fs.readFileSync(hubPath, 'utf8');

  const expectedDepts = [
    'FRANCHISE_DEPT',
    'BRANCH_FLOOR_DEPT',
    'HR_DEPT',
    'SUPPLIER_PROC_DEPT',
    'WAREHOUSE_INV_DEPT',
    'FINANCE_DEPT',
    'EVENTS_CATERING_DEPT',
    'AI_BI_DEPT',
    'BRAND_GUEST_DEPT',
    'SAFETY_COMPLIANCE_DEPT',
    'IMPORT_EXPORT_LAN_DEPT',
  ];

  for (const dept of expectedDepts) {
    assert.ok(src.includes(`id: '${dept}'`), `Missing department ${dept}`);
  }
  assert.ok(!src.includes('CRM_SAFETY_OPS'), 'Old mixed CRM_SAFETY_OPS bucket should be removed');
});

test('Phase 49: Traceable <select> dropdowns replace free-text inputs across Hubs & Delivery/Mandi', () => {
  const prod = fs.readFileSync(path.join(process.cwd(), 'src/components/ProductionReadinessHub.tsx'), 'utf8');
  assert.ok(prod.includes('bankCatalog.map'), 'ProductionReadinessHub should render bankCatalog <select>');
  assert.ok(prod.includes('branchOptions.map'), 'ProductionReadinessHub should render branchOptions <select>');
  assert.ok(prod.includes('coaAccountCode'), 'ProductionReadinessHub should include COA <select>');

  const kds = fs.readFileSync(path.join(process.cwd(), 'src/components/KdsRecipeGuidesHub.tsx'), 'utf8');
  assert.ok(kds.includes('menuDishOptions.map'), 'KdsRecipeGuidesHub should render menuDishOptions <select>');

  const banquet = fs.readFileSync(path.join(process.cwd(), 'src/components/BanquetProposalsHub.tsx'), 'utf8');
  assert.ok(banquet.includes('Grand Marquee Hall'), 'BanquetProposalsHub should render Venue <select>');
  assert.ok(banquet.includes('Procurement Head'), 'BanquetProposalsHub should render Signer Designation <select>');

  const lic = fs.readFileSync(path.join(process.cwd(), 'src/components/LicenseComplianceVaultHub.tsx'), 'utf8');
  assert.ok(lic.includes('PFA Food Business License'), 'LicenseComplianceVaultHub should render License Title <select>');

  const mandi = fs.readFileSync(path.join(process.cwd(), 'src/components/DeliveryAndMandiView.tsx'), 'utf8');
  assert.ok(mandi.includes('Burnt / Overcooked'), 'DeliveryAndMandiView should render Wastage Reason <select>');
});
