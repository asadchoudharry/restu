import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildEscPosPreBill, buildEscPosReceipt } from '../src/lib/hardware-hub.ts';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const nonTaxOrder = {
  orderNumber: '#7', channel: 'DINE_IN', createdAt: new Date().toISOString(),
  tableName: 'Table 2', customerName: 'Guest',
  fiscalProvider: 'PRA e-IMS', fiscalInvoiceNo: 'PRA-123',
  items: [{ qty: 1, name: 'Daal', unitPricePaisa: 50000, modifiers: [], note: '' }],
  subtotalPaisa: 50000, discountPaisa: 0, serviceChargePaisa: 0,
  taxPaisa: 0, taxRateLabel: '', deliveryFeePaisa: 0, tipPaisa: 0,
  totalPaisa: 50000, tenders: [{ method: 'CASH', amountPaisa: 50000 }], changeDuePaisa: 0,
} as never;

test('non-tax thermal receipt: no tax row, no PRA/fiscal lines', () => {
  const { textPreview } = buildEscPosReceipt(nonTaxOrder, 'Main Branch', '80mm', false, {
    businessName: 'Saray-e-Nawab', footer: 'Shukriya!',
  });
  assert.ok(!/Tax/.test(textPreview), 'no Tax Rs 0 row');
  assert.ok(!textPreview.includes('PRA'), 'no PRA provider');
  assert.ok(!textPreview.includes('Fiscal Inv'), 'no fiscal invoice');
  assert.ok(textPreview.includes('Shukriya!'), 'saved footer prints');
});

test('non-tax pre-bill: plain PRE-BILL, no tax wording', () => {
  const { textPreview } = buildEscPosPreBill({
    branchName: 'Main', tableName: 'Table 2',
    items: [{ qty: 1, name: 'Daal', unitPricePaisa: 50000, modifiers: [] }] as never,
    subtotalPaisa: 50000, discountPaisa: 0, serviceChargePaisa: 0,
    cashTaxPaisa: 0, digitalTaxPaisa: 0, cashTotalPaisa: 50000, digitalTotalPaisa: 50000,
  }, '80mm', { businessName: 'Saray-e-Nawab' });
  assert.ok(!textPreview.includes('NOT A TAX RECEIPT'));
  assert.ok(textPreview.includes('PRE-BILL'));
});

test('receipt preview: saved template/fields, fiscal QR tax-gated', () => {
  const till = read('src/components/TillWorkspace.tsx');
  assert.ok(till.includes('resolvePrintFields({ printFields: ctx.businessProfile?.printFields'));
  assert.ok(till.includes('receiptTemplateDesign'), 'saved design used in preview');
  assert.ok(till.includes('showFiscalQr'), 'QR gated');
  assert.ok(/taxConfigured && receiptOrder && receiptOrder\.taxPaisa > 0/.test(till));
  assert.ok(!till.includes("receiptOrder.fiscalProvider || 'PRA e-IMS'"), 'no default PRA');
  assert.ok(!till.includes('POS-INV-'), 'no fabricated fiscal invoice');
});

test('whatsapp bill: full bill text, phone required, honest status', () => {
  const till = read('src/components/TillWorkspace.tsx');
  assert.ok(till.includes('Customer phone number required for WhatsApp bill'));
  assert.ok(till.includes("d.status === 'SENT'"), 'toast only on real SENT');
  assert.ok(!till.includes('sent via Sendqon WhatsApp'), 'no fake sent toast');
  assert.ok(till.includes('pf.tax && taxConfigured && receiptOrder.taxPaisa > 0'), 'tax gate in WhatsApp bill');
});
