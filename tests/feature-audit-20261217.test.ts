import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFeatureAuditDetail,
  classifyFeatureAudit,
  summarizeAuditBody,
} from '../server/services/feature-audit.ts';

test('mutating calls in relevant modules are classified by feature', () => {
  assert.equal(classifyFeatureAudit('POST', '/orders')?.feature, 'POS Orders');
  assert.equal(classifyFeatureAudit('POST', '/catalog/save-item')?.feature, 'Menu & Pricing');
  assert.equal(classifyFeatureAudit('POST', '/warehouse/stock-adjust')?.feature, 'Warehouse & Inventory');
  assert.equal(classifyFeatureAudit('POST', '/buyer/suppliers')?.feature, 'Buyer Centre');
  assert.equal(classifyFeatureAudit('POST', '/hr/payroll/generate')?.feature, 'HR & Payroll');
  assert.equal(classifyFeatureAudit('POST', '/finance/payouts')?.feature, 'Finance & Treasury');
  assert.equal(classifyFeatureAudit('POST', '/feature-modules/toggle')?.feature, 'Modules & Platform');
  assert.equal(classifyFeatureAudit('POST', '/import/commit')?.feature, 'Import & Export');
});

test('reads and machine traffic are not audited', () => {
  assert.equal(classifyFeatureAudit('GET', '/orders'), null);
  assert.equal(classifyFeatureAudit('POST', '/health/ping'), null);
  assert.equal(classifyFeatureAudit('POST', '/print-station/jobs/claim'), null);
  assert.equal(classifyFeatureAudit('POST', '/webhooks/foodpanda'), null);
});

test('sensitive actions carry higher severity', () => {
  assert.equal(classifyFeatureAudit('POST', '/orders/123/void')?.severity, 'WARNING');
  assert.equal(classifyFeatureAudit('DELETE', '/catalog/items/9')?.severity, 'WARNING');
  assert.equal(classifyFeatureAudit('POST', '/platform/tenants/delete-tenant')?.severity, 'CRITICAL');
  assert.equal(classifyFeatureAudit('POST', '/orders')?.severity, 'INFO');
});

test('summary never contains passwords, PINs or tokens', () => {
  const summary = summarizeAuditBody({
    name: 'Ali',
    amountPaisa: 50000,
    pin: '9876',
    password: 'super-secret-value',
    apiToken: 'tok-123',
  });
  assert.ok(summary.includes('name=Ali'));
  assert.ok(summary.includes('amountPaisa=50000'));
  assert.ok(!summary.includes('9876'));
  assert.ok(!summary.includes('super-secret-value'));
  assert.ok(!summary.includes('tok-123'));
});

test('detail line names feature, route and status', () => {
  const c = classifyFeatureAudit('POST', '/orders/abc/void');
  assert.ok(c);
  const detail = buildFeatureAuditDetail(c, 'POST', '/orders/abc/void', 200, { reason: 'wrong item' });
  assert.ok(detail.startsWith('POS Orders — POST /orders/abc/void (200)'));
  assert.ok(detail.includes('reason=wrong item'));
});
