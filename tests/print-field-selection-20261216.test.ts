import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildEscPosReceipt, DEFAULT_PRINT_FIELDS } from '../src/lib/hardware-hub.ts';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const order = {
  orderNumber: '#42', channel: 'DINE_IN', createdAt: new Date().toISOString(),
  tableName: 'Table 5', customerName: 'Ali',
  fiscalProvider: 'PRA e-IMS Fiscal POS', fiscalInvoiceNo: 'INV-99',
  items: [{ qty: 1, name: 'Karahi', unitPricePaisa: 10000, modifiers: [{ label: 'Spicy' }], note: 'less oil' }],
  subtotalPaisa: 10000, discountPaisa: 500, serviceChargePaisa: 300,
  taxPaisa: 1600, taxRateLabel: 'GST 16%', deliveryFeePaisa: 0, tipPaisa: 200,
  totalPaisa: 11600, tenders: [{ method: 'CASH', amountPaisa: 12000 }], changeDuePaisa: 400,
} as never;

test('field selection: untick ki hui system fields bill par nahi aati (POS ID, NTN, guest, tax)', () => {
  const { textPreview } = buildEscPosReceipt(order, 'Main Branch', '72mm', false, {
    businessName: 'Saray-e-Nawab',
    phone: '0300-1234567',
    address: 'Main Road, Bahawalpur',
    ntn: '42101-1', strn: '3277', posId: 'PRA-POS-88412',
    printFields: { posId: false, ntn: false, strn: false, guest: false, tax: false, fiscalInvoice: false },
  });
  assert.ok(textPreview.includes('Saray-e-Nawab'));
  assert.ok(textPreview.includes('0300-1234567'), 'phone header par aye');
  assert.ok(textPreview.includes('Main Road, Bahawalpur'), 'address header par aye');
  assert.ok(!textPreview.includes('PRA-POS-88412'), 'POS ID off = bill par nahi');
  assert.ok(!textPreview.includes('NTN:'), 'NTN off = bill par nahi');
  assert.ok(!textPreview.includes('Ali'), 'guest off = bill par nahi');
  assert.ok(!textPreview.includes('GST 16%'), 'tax off = bill par nahi');
  assert.ok(!textPreview.includes('INV-99'), 'fiscal invoice off = bill par nahi');
});

test('field selection: tick karne par POS ID / NTN bill par aata hai', () => {
  const { textPreview } = buildEscPosReceipt(order, 'Main Branch', '80mm', false, {
    businessName: 'Saray-e-Nawab', ntn: '42101-1', posId: 'PRA-POS-88412',
    printFields: { posId: true, ntn: true },
  });
  assert.ok(textPreview.includes('POS ID: PRA-POS-88412'));
  assert.ok(textPreview.includes('NTN: 42101-1'));
});

test('custom header/footer fields add/remove: label ke sath aur baghair', () => {
  const { textPreview } = buildEscPosReceipt(order, 'Main Branch', '80mm', false, {
    businessName: 'Saray-e-Nawab',
    customHeaderFields: [
      { id: 'a', label: 'WhatsApp', value: '0300-9999999', showLabel: true },
      { id: 'b', label: 'Timing', value: 'Open 12pm-2am', showLabel: false },
    ],
    customFooterFields: [
      { id: 'c', label: 'Wi-Fi', value: 'guest123', showLabel: true },
    ],
    footer: 'Shukriya!',
  });
  assert.ok(textPreview.includes('WhatsApp: 0300-9999999'));
  assert.ok(textPreview.includes('Open 12pm-2am'));
  assert.ok(!textPreview.includes('Timing:'), 'showLabel off = sirf value');
  assert.ok(textPreview.includes('Wi-Fi: guest123'));
  assert.ok(textPreview.indexOf('Wi-Fi') < textPreview.indexOf('Shukriya!'), 'custom footer footer message se pehle');
});

test('defaults: POS ID/NTN/STRN default off, baqi on — purana bill nahi badalta', () => {
  assert.equal(DEFAULT_PRINT_FIELDS.posId, false);
  assert.equal(DEFAULT_PRINT_FIELDS.ntn, false);
  assert.equal(DEFAULT_PRINT_FIELDS.businessName, true);
  assert.equal(DEFAULT_PRINT_FIELDS.footer, true);
});

test('Print Station panel Hardware mein hai, server sanitize + save route wired', () => {
  const hw = read('src/components/HardwareHubView.tsx');
  assert.ok(hw.includes('PrintFieldSelectionPanel'));
  const panel = read('src/components/PrintFieldSelectionPanel.tsx');
  assert.ok(panel.includes('Print Station — Field Selection'));
  assert.ok(panel.includes('Custom header fields'));
  assert.ok(panel.includes('Custom footer fields'));
  assert.ok(panel.includes("'/api/v1/business/profile'"));
  const server = read('server.ts');
  assert.ok(server.includes('sanitizePrintFields'));
  assert.ok(server.includes('sanitizeCustomFields'));
  assert.ok(read('src/App.tsx').includes('customHeaderFields: ctx.businessProfile?.customHeaderFields'));
});
