import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMobilePrintPayload } from '../server/services/mobile-print-payload.ts';
import { buildBlocksFromPreset, createDesignerBlock } from '../src/lib/canonical-print-renderer.ts';

// Assad 2026-12-19: APK print view ke apne template nahi — template wahi
// jo server par hain, wahi print de. Ye test sabit karta hai ke mobile
// payload server ki saved branding + Print Designer template se banta hai.

const order = {
  id: 'ord-1',
  orderNumber: '#1061',
  channel: 'DINE_IN',
  tableName: 'Table 5',
  waiterName: 'Ali',
  status: 'FIRED',
  createdAt: '2026-12-19T14:00:00.000Z',
  items: [
    {
      itemId: 'm1', lineId: 'l1', name: 'Malai Boti (12 Pcs)', urduName: 'ملائی بوٹی 12 پیس',
      qty: 1, unitPricePaisa: 125000, station: 'BBQ', modifiers: [],
    },
  ],
  subtotalPaisa: 125000,
  discountPaisa: 0,
  serviceChargePaisa: 12500,
  serviceChargeBps: 1000,
  taxPaisa: 0,
  deliveryFeePaisa: 0,
  tipPaisa: 0,
  totalPaisa: 137500,
  tenders: [],
  changeDuePaisa: 0,
} as never;

function designerBundle() {
  const receiptBlocks = buildBlocksFromPreset('tpl-classic-itemized');
  receiptBlocks.push({ ...createDesignerBlock('text'), customText: 'SERVER TEMPLATE MARKER RECEIPT' });
  const kotBlocks = buildBlocksFromPreset('tpl-kot-standard');
  kotBlocks.push({ ...createDesignerBlock('text'), customText: 'SERVER TEMPLATE MARKER KOT' });
  return JSON.stringify({
    RECEIPT: { blocks: receiptBlocks, paperWidthMm: 80 },
    KOT: { blocks: kotBlocks, paperWidthMm: 80 },
  });
}

const businessProfile = {
  businessName: 'Saray-e-Nawab',
  receiptFooter: 'Shukriya, phir tashreef layein',
  printDesigner: designerBundle(),
  cashTaxBps: 0,
  digitalTaxBps: 0,
  taxAuthority: 'NONE',
} as never;

test('mobile receipt payload server Print Designer template se banta hai, APK ka apna layout nahi', () => {
  const p = buildMobilePrintPayload({
    order, branchName: 'Saray-e-Nawab', businessProfile, documentType: 'RECEIPT',
  });
  assert.equal(p.templateSource, 'PRINT_DESIGNER');
  const bytes = Buffer.from(p.payloadBase64, 'base64');
  assert.equal(bytes.length, p.byteLength);
  assert.ok(bytes.includes(Buffer.from('SERVER TEMPLATE MARKER RECEIPT')), 'saved designer block bytes mein hai');
  assert.ok(p.previewText.includes('SERVER TEMPLATE MARKER RECEIPT'), 'preview bhi wahi template hai');
  assert.ok(p.previewText.includes('Saray-e-Nawab'));
  assert.ok(!p.previewText.startsWith('ZILL BILL'), 'APK wala ZILL BILL header nahi');
  assert.ok(p.previewText.includes('Malai Boti (12 Pcs)'));
  assert.ok(p.previewText.includes('1,375'), 'total server hisaab se');
  assert.ok(!/Tax/.test(p.previewText), 'no-tax par tax line nahi');
});

test('mobile KOT payload server KOT template se banta hai', () => {
  const p = buildMobilePrintPayload({
    order, branchName: 'Saray-e-Nawab', businessProfile, documentType: 'KOT',
    waiterOrCashier: 'Ali', tableLocation: 'Main Hall',
  });
  assert.equal(p.templateSource, 'PRINT_DESIGNER');
  const bytes = Buffer.from(p.payloadBase64, 'base64');
  assert.ok(bytes.includes(Buffer.from('SERVER TEMPLATE MARKER KOT')));
  assert.ok(p.previewText.includes('KITCHEN ORDER (KOT)'));
  assert.ok(p.previewText.includes('Table: Table 5'));
  assert.ok(p.previewText.includes('Main Hall'));
  assert.ok(p.previewText.includes('[ 1 x ]'));
  assert.ok(!p.previewText.includes('TOTAL'), 'KOT par paisa nahi');
});

test('mobile pre-bill server branding wali guest check design hai', () => {
  const p = buildMobilePrintPayload({
    order, branchName: 'Saray-e-Nawab', businessProfile, documentType: 'PRE_BILL',
  });
  assert.ok(p.previewText.includes('GUEST CHECK (PRE-BILL)'));
  assert.ok(p.previewText.includes('Saray-e-Nawab'));
  assert.ok(p.previewText.includes('Service Charge (10%)'));
  assert.ok(p.previewText.includes('Shukriya, phir tashreef layein'), 'server footer');
  assert.ok(!p.previewText.startsWith('ZILL BILL'));
});

test('designer template saved na ho to bhi server branding layout, APK layout kabhi nahi', () => {
  const plain = { businessName: 'Saray-e-Nawab', cashTaxBps: 0, digitalTaxBps: 0, taxAuthority: 'NONE' } as never;
  const p = buildMobilePrintPayload({
    order, branchName: 'Main Branch', businessProfile: plain, documentType: 'RECEIPT',
  });
  assert.equal(p.templateSource, 'SERVER_BRANDING');
  assert.ok(p.previewText.includes('Saray-e-Nawab'));
  assert.ok(p.previewText.includes('TOTAL DUE'));
  assert.ok(!p.previewText.startsWith('ZILL BILL'));
});
