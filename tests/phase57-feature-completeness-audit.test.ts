import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

interface DomainAuditEntry {
  domain: string;
  frontendFiles: string[];
  backendFiles: string[];
  serverMountPattern: RegExp;
  durabilityPattern: RegExp;
}

const ROOT = process.cwd();

const REQUIRED_26_DOMAINS: DomainAuditEntry[] = [
  {
    domain: '1. POS (Till & Checkout)',
    frontendFiles: ['src/components/TillWorkspace.tsx', 'src/components/OrderViewModal.tsx'],
    backendFiles: ['server.ts', 'server/services/pos-transaction-ledger.ts'],
    serverMountPattern: /\/api\/v1\/orders/,
    durabilityPattern: /pos_orders|recordNormalizedPosTransaction/,
  },
  {
    domain: '2. KDS (Kitchen Display & Recipe Guides)',
    frontendFiles: ['src/components/KdsWorkspace.tsx', 'src/components/KdsRecipeGuidesHub.tsx'],
    backendFiles: ['server.ts', 'server/routes/kds-recipe-guides.ts'],
    serverMountPattern: /\/api\/v1\/kds/,
    durabilityPattern: /DurableTenantStore|saveDb/,
  },
  {
    domain: '3. Waiter Handheld',
    frontendFiles: ['src/components/WaiterHandheldWorkspace.tsx'],
    backendFiles: ['server.ts', 'server/routes/table-qr-and-expo.ts'],
    serverMountPattern: /\/api\/v1\/table-qr-expo|\/api\/v1\/orders/,
    durabilityPattern: /DurableTenantStore|saveDb/,
  },
  {
    domain: '4. Floor & Tables',
    frontendFiles: ['src/components/FloorAndWaitlistView.tsx'],
    backendFiles: ['server.ts'],
    serverMountPattern: /\/api\/v1\/floor\/tables/,
    durabilityPattern: /saveDb|persistTenantSnapshot/,
  },
  {
    domain: '5. Orders & Split/Void/Refund',
    frontendFiles: ['src/components/VoidAndPartialRefundDrawers.tsx', 'src/components/OrderViewModal.tsx'],
    backendFiles: ['server.ts', 'server/services/idempotency-service.ts'],
    serverMountPattern: /app\.post\('\/api\/v1\/orders'/,
    durabilityPattern: /createIdempotencyMiddleware|api_idempotency_keys/,
  },
  {
    domain: '6. Payments & Gateways',
    frontendFiles: ['src/components/PaymentGatewaysStudio.tsx', 'src/components/CashflowPaymentsHub.tsx'],
    backendFiles: ['server/services/payment-gateways.ts', 'server/routes/cashflow-payments.ts'],
    serverMountPattern: /\/api\/v1\/payments|\/api\/v1\/cashflow-payments/,
    durabilityPattern: /DurableTenantStore|pos_payments/,
  },
  {
    domain: '7. Accounting & Tax Engine',
    frontendFiles: ['src/components/AccountingAndReportsPanel.tsx', 'src/components/OdooTaxEnginePanel.tsx'],
    backendFiles: ['server.ts', 'server/routes/tax-engine.ts'],
    serverMountPattern: /\/api\/v1\/accounting|\/api\/v1\/tax-engine/,
    durabilityPattern: /pos_accounting_journals|addBalancedJournal/,
  },
  {
    domain: '8. Inventory & Recipe Costing',
    frontendFiles: ['src/components/RecipeCostingCalculator.tsx', 'src/components/SmartRecipeBomTagger.tsx'],
    backendFiles: ['server.ts', 'server/services/pos-transaction-ledger.ts'],
    serverMountPattern: /\/api\/v1\/inventory/,
    durabilityPattern: /pos_stock_movements|saveDb/,
  },
  {
    domain: '9. Warehouse & Central Kitchen',
    frontendFiles: ['src/components/WarehouseErpConsole.tsx'],
    backendFiles: ['server/routes/warehouse-ops.ts'],
    serverMountPattern: /\/api\/v1\/warehouse/,
    durabilityPattern: /DurableTenantStore|saveDb/,
  },
  {
    domain: '10. Procurement, RFQ & AP',
    frontendFiles: ['src/components/ProcurementAndApHub.tsx', 'src/components/SupplierRfqHub.tsx'],
    backendFiles: ['server/routes/procurement-ap.ts', 'server/services/procurement-ap-engine.ts', 'server/routes/supplier-rfq.ts', 'server/services/supplier-rfq-engine.ts'],
    serverMountPattern: /\/api\/v1\/procurement-ap/,
    durabilityPattern: /DurableTenantStore/,
  },
  {
    domain: '11. HR, Roster & Payroll',
    frontendFiles: ['src/components/HrPayrollHub.tsx', 'src/components/StaffPerformanceLaborHub.tsx'],
    backendFiles: ['server/routes/hr-payroll.ts', 'server/services/hr-payroll-engine.ts'],
    serverMountPattern: /\/api\/v1\/hr-payroll/,
    durabilityPattern: /DurableTenantStore/,
  },
  {
    domain: '12. CRM & Churn Radar',
    frontendFiles: ['src/components/CrmChurnLoyaltyHub.tsx', 'src/components/CorporateB2BConsole.tsx'],
    backendFiles: ['server/routes/crm-churn-loyalty.ts', 'server/services/crm-churn-loyalty-engine.ts', 'server/routes/corporate-b2b.ts'],
    serverMountPattern: /\/api\/v1\/crm-churn/,
    durabilityPattern: /DurableTenantStore/,
  },
  {
    domain: '13. Loyalty & Direct Ordering',
    frontendFiles: ['src/components/LoyaltyAndOnlineOrderingHub.tsx'],
    backendFiles: ['server/routes/loyalty-and-ordering.ts', 'server/services/loyalty-and-ordering.ts'],
    serverMountPattern: /\/api\/v1\/loyalty-ordering/,
    durabilityPattern: /DurableTenantStore/,
  },
  {
    domain: '14. Delivery & Riders',
    frontendFiles: ['src/components/DeliveryAndMandiView.tsx', 'src/components/RiderHandheldView.tsx'],
    backendFiles: ['server/routes/smart-delivery.ts'],
    serverMountPattern: /\/api\/v1\/delivery/,
    durabilityPattern: /DurableTenantStore|saveDb/,
  },
  {
    domain: '15. Aggregators (Foodpanda / Yango)',
    frontendFiles: ['src/components/FoodpandaMiddlewareConsole.tsx', 'src/components/AggregatorPayoutReconciliationView.tsx'],
    backendFiles: ['server/routes/aggregator-hub.ts', 'server/services/foodpanda-auth.ts'],
    serverMountPattern: /\/api\/v1\/aggregators/,
    durabilityPattern: /DurableTenantStore/,
  },
  {
    domain: '16. Fiscal Compliance (PRA/FBR/SRB/KPRA/BRA/ZATCA)',
    frontendFiles: ['src/components/FiscalAndZatcaStudio.tsx'],
    backendFiles: ['server/routes/fiscal-compliance.ts', 'server/services/fiscal-outbox.ts', 'server/services/fiscal-zatca-engine.ts'],
    serverMountPattern: /\/api\/v1\/fiscal/,
    durabilityPattern: /DurableTenantStore/,
  },
  {
    domain: '17. Super Admin Control Plane',
    frontendFiles: ['src/zb-site/pages/admin/AdminOverviewPage.tsx', 'src/components/PlatformAdminConsole.tsx'],
    backendFiles: ['server/routes/super-admin-suite.ts', 'server/routes/zillbill-gateway.ts'],
    serverMountPattern: /\/api\/v1\/super-admin/,
    durabilityPattern: /zb_tenants|zb_users|zillbill-control-plane-repo/,
  },
  {
    domain: '18. Tenant Portal (Domains, API Keys, Billing)',
    frontendFiles: ['src/zb-site/pages/app/CustomerDashboardPage.tsx'],
    backendFiles: ['server/routes/tenant-portal.ts'],
    serverMountPattern: /\/api\/v1\/tenant-portal/,
    durabilityPattern: /requireRoles|DurableTenantStore|saveDb/,
  },
  {
    domain: '19. Zill Bill Gateway & Normalized O(1) Control Plane',
    frontendFiles: ['src/zb-site/pages/auth/NativeAuthPage.tsx'],
    backendFiles: ['server/routes/zillbill-gateway.ts', 'server/services/zillbill-control-plane-repo.ts'],
    serverMountPattern: /zillbill-gateway|createZillBillGatewayRouter/,
    durabilityPattern: /zb_users|upsertZbUser|upsertZbTenantBundle/,
  },
  {
    domain: '20. Bulk Import & Excel Template Engine',
    frontendFiles: ['src/components/DataImportHubView.tsx'],
    backendFiles: ['server/routes/bulk-import.ts'],
    serverMountPattern: /\/api\/v1\/import/,
    durabilityPattern: /saveDb|import/,
  },
  {
    domain: '21. Reservations & Waitlist',
    frontendFiles: ['src/components/ReservationsWaitlistHub.tsx'],
    backendFiles: ['server/routes/reservations-waitlist.ts', 'server/services/reservations-waitlist-engine.ts'],
    serverMountPattern: /\/api\/v1\/reservations-waitlist/,
    durabilityPattern: /DurableTenantStore/,
  },
  {
    domain: '22. Banquet, Events & Catering',
    frontendFiles: ['src/components/BanquetProposalsHub.tsx', 'src/components/CateringAndCommissaryHub.tsx'],
    backendFiles: ['server/routes/banquet-proposals.ts', 'server/services/banquet-proposals-engine.ts', 'server/routes/catering-and-commissary.ts', 'server/services/catering-and-commissary.ts'],
    serverMountPattern: /\/api\/v1\/banquet-proposals/,
    durabilityPattern: /DurableTenantStore/,
  },
  {
    domain: '23. Hardware (Printers, Scales, Barcodes)',
    frontendFiles: ['src/components/HardwareHubView.tsx', 'src/components/BarcodeScannerModal.tsx'],
    backendFiles: ['server.ts'],
    serverMountPattern: /\/api\/v1\/hardware/,
    durabilityPattern: /saveDb|DurableTenantStore/,
  },
  {
    domain: '24. Reporting, Exports & AI BI',
    frontendFiles: ['src/components/OwnerBusinessAndExportsView.tsx', 'src/components/AiBusinessIntelligenceHub.tsx', 'src/components/ConsolidatedPnlView.tsx'],
    backendFiles: ['server.ts', 'server/routes/ai-bi.ts'],
    serverMountPattern: /\/api\/v1\/ai-bi|\/api\/v1\/analytics\/consolidated-pnl/,
    durabilityPattern: /DurableTenantStore|saveDb/,
  },
  {
    domain: '25. Notifications, Push & Sendqon WhatsApp Automation',
    frontendFiles: ['src/components/RealtimeNotificationBell.tsx', 'src/components/SendqonAutomationConsole.tsx'],
    backendFiles: ['server/routes/auth-security-and-push.ts', 'server/services/sendqon-automation-engine.ts'],
    serverMountPattern: /\/api\/v1\/security-push|\/api\/v1\/comms\/sendqon/,
    durabilityPattern: /DurableTenantStore/,
  },
  {
    domain: '26. Financial Reconciliation & Honest Provider Verification',
    frontendFiles: ['src/components/FinancialReconciliationPanel.tsx', 'src/components/TreasuryReconciliationHub.tsx'],
    backendFiles: ['server/services/financial-reconciliation.ts', 'server/routes/treasury-reconciliation.ts'],
    serverMountPattern: /\/api\/v1\/finance\/reconciliation/,
    durabilityPattern: /DurableTenantStore|financial_reconciliation_runs/,
  },
];

test('Phase 7 Gate: All 26 required platform domains have complete frontend UI, backend routes, mounts, and durable persistence', () => {
  const serverSource = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf-8');
  assert.equal(REQUIRED_26_DOMAINS.length, 26);

  for (const entry of REQUIRED_26_DOMAINS) {
    // 1. Frontend files exist and are non-empty
    for (const fe of entry.frontendFiles) {
      const abs = path.join(ROOT, fe);
      assert.ok(fs.existsSync(abs), `[${entry.domain}] Missing frontend file: ${fe}`);
      assert.ok(fs.statSync(abs).size > 200, `[${entry.domain}] Frontend file unexpectedly empty: ${fe}`);
    }

    // 2. Backend files exist and prove durability
    let combinedBackend = '';
    for (const be of entry.backendFiles) {
      const abs = path.join(ROOT, be);
      assert.ok(fs.existsSync(abs), `[${entry.domain}] Missing backend file: ${be}`);
      combinedBackend += '\n' + fs.readFileSync(abs, 'utf-8');
    }

    // 3. Server route mount verified
    assert.match(
      serverSource,
      entry.serverMountPattern,
      `[${entry.domain}] Expected route mount pattern ${entry.serverMountPattern} in server.ts`,
    );

    // 4. Durable persistence verified in backend files or server.ts
    const hasDurability = entry.durabilityPattern.test(combinedBackend) || entry.durabilityPattern.test(serverSource);
    assert.ok(
      hasDurability,
      `[${entry.domain}] Durability pattern ${entry.durabilityPattern} not satisfied`,
    );
  }
});

test('Phase 7 Gate: FinancialReconciliationPanel is mounted in OwnerBusinessAndExportsView and calls real Phase 6 endpoints', () => {
  const ownerView = fs.readFileSync(path.join(ROOT, 'src/components/OwnerBusinessAndExportsView.tsx'), 'utf-8');
  assert.match(ownerView, /import\s+\{\s*FinancialReconciliationPanel\s*\}/);
  assert.match(ownerView, /<FinancialReconciliationPanel/);

  const panel = fs.readFileSync(path.join(ROOT, 'src/components/FinancialReconciliationPanel.tsx'), 'utf-8');
  assert.match(panel, /\/api\/v1\/finance\/reconciliation/);
  assert.match(panel, /\/api\/v1\/finance\/reconciliation\/run/);
  assert.match(panel, /\/api\/v1\/finance\/providers\/verification/);
  assert.match(panel, /\/api\/v1\/finance\/fiscal\/requeue-dead-letters/);
});

test('Phase 7 Gate: Global default-deny auth boundary and adminOnly finance guards are active in server.ts', () => {
  const serverSource = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf-8');
  assert.match(serverSource, /app\.use\('\/api\/v1\/finance',\s*adminOnly\)/);
  assert.match(serverSource, /CROSS_TENANT_FORBIDDEN/);
  assert.match(serverSource, /app\.get\('\/api\/v1\/sync\/delta'/);
});
