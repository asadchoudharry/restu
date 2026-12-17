import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildEscPosPreBill,
  buildEscPosReceipt,
  buildPrintTemplatePreviews,
  packLogoRaster,
  type ReceiptBranding,
} from '../src/lib/hardware-hub.ts';

const branding: ReceiptBranding = {
  businessName: 'Demo Restaurant',
  header: 'Main Boulevard',
  footer: 'Thank you!',
  logoUrl: 'data:image/png;base64,iVBORw0KGgo=',
  phone: '0300-1234567',
  address: 'Gulberg, Lahore',
  template: 'CENTERED',
  printFields: { logo: true },
};

const item = {
  lineId: 'l1', menuItemId: 'm1', name: 'Chicken Karahi', qty: 1,
  unitPricePaisa: 145000, discountPaisa: 0, station: 'Karahi', modifiers: [],
} as never;

const order = {
  id: 'o1', orderNumber: 'A-1', idempotencyKey: 'k', shiftId: 's',
  channel: 'DINE_IN', tableName: 'Table 7', deliveryFeePaisa: 0,
  status: 'PAID', items: [item], subtotalPaisa: 145000, discountPaisa: 0,
  taxPaisa: 0, taxRateLabel: 'Tax', tipPaisa: 0, totalPaisa: 145000,
  tenders: [{ method: 'CASH', amountPaisa: 145000 }], changeDuePaisa: 0,
  createdAt: new Date().toISOString(),
} as never;

const px = new Uint8ClampedArray(8 * 2 * 4); for (let i = 3; i < px.length; i += 4) px[i] = 255;
const logoBytes = packLogoRaster(px, 8, 2);

test('logo raster is GS v 0 with packed dark pixels', () => {
  assert.deepEqual([...logoBytes.slice(0, 4)], [0x1d, 0x76, 0x30, 0x00]);
  assert.equal(logoBytes[8], 0xff);
});

test('receipt and pre-bill share one header/footer design and both carry logo bytes', () => {
  const receipt = buildEscPosReceipt(order, 'Main Branch', '80mm', false, branding, logoBytes);
  const prebill = buildEscPosPreBill({
    branchName: 'Main Branch', tableName: 'Table 7', guestsCount: 2,
    items: [item], subtotalPaisa: 145000, discountPaisa: 0,
    serviceChargePaisa: 0, cashTaxPaisa: 0, digitalTaxPaisa: 0,
    cashTotalPaisa: 145000, digitalTotalPaisa: 145000,
  }, '80mm', branding, logoBytes);
  for (const doc of [receipt, prebill]) {
    assert.match(doc.textPreview, /Demo Restaurant/);
    assert.match(doc.textPreview, /Main Boulevard/);
    assert.match(doc.textPreview, /0300-1234567/);
    assert.match(doc.textPreview, /Thank you!/);
    // GS v 0 raster present in paper bytes
    assert.ok(doc.bytes.some((b, i) => b === 0x1d && doc.bytes[i + 1] === 0x76 && doc.bytes[i + 2] === 0x30));
  }
  assert.match(prebill.textPreview, /GUEST CHECK \(PRE-BILL\)/);
  assert.match(prebill.textPreview, /NOT A TAX RECEIPT/);
});

test('logo field off = no raster on paper', () => {
  const off = { ...branding, printFields: { logo: false } };
  const prebill = buildEscPosPreBill({
    branchName: 'Main Branch', tableName: 'Table 7', items: [item],
    subtotalPaisa: 145000, discountPaisa: 0, serviceChargePaisa: 0,
    cashTaxPaisa: 0, digitalTaxPaisa: 0, cashTotalPaisa: 145000, digitalTotalPaisa: 145000,
  }, '80mm', off, logoBytes);
  assert.ok(!prebill.bytes.some((b, i) => b === 0x1d && prebill.bytes[i + 1] === 0x76));
});

test('Print Centre gallery renders every design from the paper builders', () => {
  const previews = buildPrintTemplatePreviews(branding, 'Main Branch', '72mm');
  assert.deepEqual(previews.map((p) => p.id), ['RECEIPT', 'PRE_BILL', 'KOT', 'TRANSFER_CHALLAN', 'RECIPE_CARD', 'TEST']);
  assert.equal(previews[0].hasLogo, true);
  assert.equal(previews[1].hasLogo, true);
  assert.match(previews[1].textPreview, /Demo Restaurant/);
  assert.match(previews[2].textPreview, /KITCHEN ORDER TICKET/);
});

test('offline: order timeout + gateway queue + watchdog auto-replay wiring', () => {
  const till = readFileSync(new URL('../src/components/TillWorkspace.tsx', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(till, /AbortController/);
  assert.match(till, /res\.status === 502/);
  assert.match(till, /queueOfflineAndPrintKot/);
  assert.match(app, /api\/v1\/health/);
  assert.match(app, /replayRef\.current\(\)/);
  assert.match(app, /zillbill:server-unreachable/);
});
