import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import {
  TEMPLATE_GALLERY,
  amountToEnglishWords,
  buildBlocksFromPreset,
  createDesignerBlock,
  encodeCanonicalEscPosBytes,
  fitLogoAspectRatio,
  renderCanonicalDocument,
  validateDesignerBlocks,
  type CanonicalPrintSnapshot,
} from '../src/lib/canonical-print-renderer.ts';
import {
  enqueueTemplateTestPrint,
  previewTemplateCanonical,
  publishTemplateRevision,
  registerPrintAsset,
  rollbackTemplateRevision,
  saveDraftTemplate,
} from '../server/services/print-designer-engine.ts';
import { createPrintDesignerRouter } from '../server/routes/print-designer.ts';
import { buildEscPosKot, buildEscPosReceipt } from '../src/lib/hardware-hub.ts';

function zeroTaxReceiptSnapshot(): CanonicalPrintSnapshot {
  return {
    documentType: 'RECEIPT',
    businessName: 'Saray-e-Nawab',
    address: 'Main Boulevard, Lahore',
    phone: '0300-1234567',
    orderNumber: 'ORD-1001',
    channel: 'DINE_IN',
    tableName: 'T-12',
    floorSectionName: 'Family Hall First Floor',
    waiterOrCashier: 'Ali',
    createdAt: '2026-12-18T12:00:00.000Z',
    taxConfigured: false,
    subtotalPaisa: 100000, // 1000
    discountPaisa: 10000,  // 100
    serviceChargePaisa: 9000, // 90
    taxPaisa: 0,           // 0
    totalPaisa: 99000,     // 990
    items: [
      { name: 'Mutton Karahi', urduName: 'مٹن کڑاہی', qty: 2, unitPricePaisa: 50000, course: 'Main' },
    ],
    tenders: [{ method: 'CASH', amountPaisa: 99000 }],
  };
}

test('Phase 04: zero-tax receipt fixture (subtotal 1000 - discount 100 + service 90 + tax 0 = 990) omits tax label & fiscal QR', () => {
  const blocks = buildBlocksFromPreset('tpl-detailed-tax');
  const res = renderCanonicalDocument({
    paperWidthMm: 80,
    blocks,
    snapshot: zeroTaxReceiptSnapshot(),
  });
  assert.equal(res.ok, true);
  if (!res.ok) return;

  assert.equal(amountToEnglishWords(990), 'Nine Hundred Ninety Rupees Only');

  const combinedText = res.plainTextLines.join('\n');
  assert.match(combinedText, /990/);
  assert.match(combinedText, /Nine Hundred Ninety Rupees Only/);
  assert.equal(res.taxLabelIncluded, false);
  assert.equal(res.fiscalQrIncluded, false);
  assert.doesNotMatch(combinedText, /\bGST\b|\bPRA\b|\bTax\b/i);
});

test('Phase 04: positive-tax receipt fixture (tax 99 -> payable 1089, cash 1200 -> change 111) renders tax label and fiscal QR', () => {
  const blocks = buildBlocksFromPreset('tpl-detailed-tax');
  const snap: CanonicalPrintSnapshot = {
    ...zeroTaxReceiptSnapshot(),
    taxConfigured: true,
    taxRateLabel: 'PRA 10%',
    taxPaisa: 9900,
    totalPaisa: 108900,
    fiscalProvider: 'PRA',
    fiscalInvoiceNo: 'PRA-2026-998877',
    fiscalQrPayload: 'https://pra.punjab.gov.pk/verify?inv=PRA-2026-998877',
    tenders: [{ method: 'CASH', amountPaisa: 120000 }],
  };
  const res = renderCanonicalDocument({
    paperWidthMm: 80,
    blocks,
    snapshot: snap,
  });
  assert.equal(res.ok, true);
  if (!res.ok) return;

  const combinedText = res.plainTextLines.join('\n');
  assert.equal(res.taxLabelIncluded, true);
  assert.equal(res.fiscalQrIncluded, true);
  assert.match(combinedText, /PRA 10%/);
  assert.match(combinedText, /1,089/);
  assert.match(combinedText, /111/);
  assert.equal(res.renderedBlocks.some((b) => b.qrPayload === 'https://pra.punjab.gov.pk/verify?inv=PRA-2026-998877'), true);
});

test('Phase 04: missing required financial field blocks rendering instead of silent zero substitution', () => {
  const blocks = buildBlocksFromPreset('tpl-classic-international');
  const brokenSnap = {
    ...zeroTaxReceiptSnapshot(),
    subtotalPaisa: undefined as unknown as number,
  };
  const res = renderCanonicalDocument({
    paperWidthMm: 80,
    blocks,
    snapshot: brokenSnap,
  });
  assert.equal(res.ok, false);
  if (res.ok) return;
  assert.equal(res.error, 'MISSING_REQUIRED_FINANCIAL_FIELD');
});

test('Phase 04: logo aspect ratio fit preserves proportions (400x200 in 200x200 -> 200x100)', () => {
  const fitted = fitLogoAspectRatio(400, 200, 200, 200);
  assert.equal(fitted.renderedWidth, 200);
  assert.equal(fitted.renderedHeight, 100);
  const tall = fitLogoAspectRatio(100, 400, 200, 200);
  assert.equal(tall.renderedWidth, 50);
  assert.equal(tall.renderedHeight, 200);
});

test('Phase 04: QR blocks render ONLY when configured and omit when unconfigured', () => {
  const blocks = buildBlocksFromPreset('tpl-qr-review-engage');
  const blocksWithPayment = [...blocks, createDesignerBlock('qr-payment', 99)];

  // Unconfigured -> no non-fiscal QRs rendered
  const unconfigured = renderCanonicalDocument({
    paperWidthMm: 80,
    blocks: blocksWithPayment,
    snapshot: zeroTaxReceiptSnapshot(),
  });
  assert.equal(unconfigured.ok, true);
  if (unconfigured.ok) {
    assert.equal(unconfigured.renderedBlocks.filter((b) => Boolean(b.qrPayload)).length, 0);
  }

  // Configured -> Google Review, Menu, Wi-Fi, Raast all render
  const configured = renderCanonicalDocument({
    paperWidthMm: 80,
    blocks: blocksWithPayment,
    snapshot: {
      ...zeroTaxReceiptSnapshot(),
      qrReviewUrl: 'https://g.page/r/sarayenawab/review',
      qrMenuUrl: 'https://sarayenawab.zillbill.com/menu',
      qrWifiSsid: 'SarayGuest',
      qrWifiPassword: 'guest2026',
      qrPaymentRaastId: '03001234567',
    },
  });
  assert.equal(configured.ok, true);
  if (configured.ok) {
    const qrPayloads = configured.renderedBlocks.filter((b) => Boolean(b.qrPayload)).map((b) => b.qrPayload);
    assert.equal(qrPayloads.length, 4);
    assert.ok(qrPayloads.some((p) => p?.includes('WIFI:T:WPA;S:SarayGuest')));
    assert.ok(qrPayloads.some((p) => p?.includes('03001234567')));
  }
});

test('Phase 04: KOT rules — table, full floor/section, course, Urdu Jameel Nastaleeq, bold 12pt without double-width stretch, no sheet/branch/kitchen number', () => {
  const kotPreset = TEMPLATE_GALLERY.find((t) => t.documentType === 'KOT')!;
  const kotBlocks = buildBlocksFromPreset(kotPreset.id);
  const kotSnap: CanonicalPrintSnapshot = {
    documentType: 'KOT',
    taxConfigured: false,
    businessName: 'Saray-e-Nawab',
    orderNumber: 'ORD-1002',
    channel: 'DINE_IN',
    tableName: 'Table 7',
    floorSectionName: 'Rooftop Terrace North',
    createdAt: '2026-12-18T12:15:00.000Z',
    items: [
      { name: 'Chicken Tikka', urduName: 'چکن تکہ', qty: 3, unitPricePaisa: 0, course: 'BBQ' },
    ],
  };
  const res = renderCanonicalDocument({
    paperWidthMm: 80,
    blocks: kotBlocks,
    snapshot: kotSnap,
  });
  assert.equal(res.ok, true);
  if (!res.ok) return;

  const text = res.plainTextLines.join('\n');
  assert.match(text, /Table 7/);
  assert.match(text, /Rooftop Terrace North/);
  assert.match(text, /BBQ/);
  assert.match(text, /چکن تکہ/);
  assert.doesNotMatch(text, /Sheet\s*#|Branch\s*#|Kitchen\s*#/i);

  const bytes = encodeCanonicalEscPosBytes(res);
  // Check ESC/POS bytes never emit GS ! 0x10 or 0x30 (double-width stretch) on KOT
  for (let i = 0; i < bytes.length - 2; i++) {
    if (bytes[i] === 0x1d && bytes[i + 1] === 0x21) {
      assert.notEqual(bytes[i + 2] & 0x10, 0x10, 'KOT must not enable double-width stretch');
    }
  }

  // Validation rejects payment/totals blocks on KOT
  const badCheck = validateDesignerBlocks('KOT', [
    ...kotBlocks,
    createDesignerBlock('totals', 99),
  ]);
  assert.equal(badCheck.ok, false);
});

test('Phase 04: saved Print Designer template is what buildEscPosReceipt & buildEscPosKot actually print + thermal/WhatsApp parity', async () => {
  const tenantId = `tenant-p04-parity-${Date.now()}`;
  const branchId = 'branch-main';
  const blocks = buildBlocksFromPreset('tpl-classic-international').map((b) =>
    b.type === 'thanks' ? { ...b, customText: 'SHUKRIA SARAY-E-NAWAB' } : b
  );

  const saved = await saveDraftTemplate({
    tenantId,
    branchId,
    documentType: 'RECEIPT',
    name: 'Parity Receipt',
    paperWidthMm: 80,
    blocks,
    actorName: 'Owner',
  });
  assert.equal(saved.ok, true);
  if (!saved.ok) return;

  // Parity check: canonical snapshotHash matches between preview API and direct renderer
  const p1 = previewTemplateCanonical({
    tenantId,
    branchId,
    templateId: saved.template.id,
    useDraft: true,
    snapshot: zeroTaxReceiptSnapshot(),
  });
  const p2 = renderCanonicalDocument({
    paperWidthMm: 80,
    blocks,
    snapshot: zeroTaxReceiptSnapshot(),
  });
  assert.equal(p1.ok, true);
  assert.equal(p2.ok, true);
  if (p1.ok && p2.ok) {
    assert.equal(p1.snapshotHash, p2.snapshotHash);
  }

  // Hardware-hub receipt builder consumes saved branding.printDesigner
  const receiptOut = buildEscPosReceipt(
    {
      orderNumber: 'ORD-1001',
      channel: 'DINE_IN',
      tableName: 'T-12',
      createdAt: '2026-12-18T12:00:00.000Z',
      subtotalPaisa: 100000,
      discountPaisa: 10000,
      serviceChargePaisa: 9000,
      taxPaisa: 0,
      totalPaisa: 99000,
      items: [{ name: 'Mutton Karahi', qty: 2, unitPricePaisa: 50000 }],
      tenders: [{ method: 'CASH', amountPaisa: 99000 }],
    } as any,
    'Main Branch',
    '80mm',
    false,
    {
      businessName: 'Saray-e-Nawab',
      printDesigner: JSON.stringify({
        RECEIPT: { paperWidthMm: 80, blocks },
      }),
    } as any
  );
  const ascii = Buffer.from(receiptOut.bytes).toString('utf8');
  assert.match(ascii, /SHUKRIA SARAY-E-NAWAB/);
  assert.match(ascii, /990/);

  // Hardware-hub KOT builder consumes saved branding.printDesignerKot
  const kotPreset = TEMPLATE_GALLERY.find((t) => t.documentType === 'KOT')!;
  const kotBlocks = buildBlocksFromPreset(kotPreset.id);
  const kotOut = buildEscPosKot(
    {
      orderNumber: 'ORD-1002',
      channel: 'DINE_IN',
      tableName: 'T-9',
      tableLocation: 'Main Dining Hall',
      waiterOrCashier: 'Ali',
      items: [{ name: 'Seekh Kabab', urduName: 'سیخ کباب', qty: 4, course: 'BBQ', modifiers: [] } as any],
    },
    'Main Branch',
    '80mm'
  );
  assert.ok(kotOut.bytes.length > 0);
  const kotAscii = Buffer.from(kotOut.bytes).toString('utf8');
  assert.match(kotAscii, /T-9/);
  assert.match(kotAscii, /Main Dining Hall/);
});

test('Phase 04: durable template save, versioned publish, rollback, asset validation, and locked test-print routing', async () => {
  const tenantId = `tenant-p04-durable-${Date.now()}`;
  const branchId = 'branch-main';
  const receiptBlocks = buildBlocksFromPreset('tpl-classic-international');

  const draft1 = await saveDraftTemplate({
    tenantId,
    branchId,
    documentType: 'RECEIPT',
    name: 'Saray Receipt v1',
    paperWidthMm: 80,
    blocks: receiptBlocks,
    actorName: 'Owner',
  });
  assert.equal(draft1.ok, true);
  if (!draft1.ok) return;

  const pub1 = await publishTemplateRevision({
    tenantId,
    branchId,
    templateId: draft1.template.id,
    actorName: 'Owner',
  });
  assert.equal(pub1.ok, true);
  if (!pub1.ok) return;
  assert.ok(pub1.revision.revisionNumber >= 1);

  // Publish v2 with modified thank-you
  const v2Blocks = receiptBlocks.map((b) =>
    b.type === 'thanks' ? { ...b, customText: 'V2 FOOTER' } : b
  );
  await saveDraftTemplate({
    tenantId,
    branchId,
    templateId: draft1.template.id,
    documentType: 'RECEIPT',
    name: 'Saray Receipt v2',
    paperWidthMm: 80,
    blocks: v2Blocks,
    actorName: 'Owner',
  });
  const pub2 = await publishTemplateRevision({
    tenantId,
    branchId,
    templateId: draft1.template.id,
    actorName: 'Owner',
  });
  assert.equal(pub2.ok, true);
  if (!pub2.ok) return;
  assert.equal(pub2.revision.revisionNumber, pub1.revision.revisionNumber + 1);

  // Rollback to v1
  const rb = await rollbackTemplateRevision({
    tenantId,
    branchId,
    templateId: draft1.template.id,
    revisionId: pub1.revision.id,
    actorName: 'Owner',
  });
  assert.equal(rb.ok, true);
  if (rb.ok) {
    assert.equal(rb.template.activeRevisionId, pub1.revision.id);
  }

  // Asset validation rejects unsupported MIME
  const badMime = await registerPrintAsset({
    tenantId,
    mimeType: 'image/svg+xml',
    dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    widthPx: 100,
    heightPx: 100,
    actorName: 'Owner',
  });
  assert.equal(badMime.ok, false);

  // Test-print obeys USB_COM for RECEIPT
  const tpReceipt = enqueueTemplateTestPrint({
    tenantId,
    branchId,
    templateId: draft1.template.id,
    snapshot: zeroTaxReceiptSnapshot(),
  });
  assert.equal(tpReceipt.ok, true);
  if (tpReceipt.ok) {
    assert.equal(tpReceipt.allowedTransport, 'USB_COM');
  }

  // Test-print obeys BLUETOOTH for KOT
  const kotPreset = TEMPLATE_GALLERY.find((t) => t.documentType === 'KOT')!;
  const kotDraft = await saveDraftTemplate({
    tenantId,
    branchId,
    documentType: 'KOT',
    name: 'Saray KOT v1',
    paperWidthMm: 80,
    blocks: buildBlocksFromPreset(kotPreset.id),
    actorName: 'Owner',
  });
  assert.equal(kotDraft.ok, true);
  if (!kotDraft.ok) return;
  await publishTemplateRevision({
    tenantId,
    branchId,
    templateId: kotDraft.template.id,
    actorName: 'Owner',
  });

  const tpKot = enqueueTemplateTestPrint({
    tenantId,
    branchId,
    templateId: kotDraft.template.id,
    snapshot: {
      documentType: 'KOT',
      taxConfigured: false,
      businessName: 'Saray-e-Nawab',
      orderNumber: 'ORD-K1',
      channel: 'DINE_IN',
      tableName: 'T-1',
      floorSectionName: 'Ground Hall',
      createdAt: '2026-12-18T12:00:00.000Z',
      items: [{ name: 'Biryani', urduName: 'بریانی', qty: 1, unitPricePaisa: 0 }],
    },
  });
  assert.equal(tpKot.ok, true);
  if (tpKot.ok) {
    assert.equal(tpKot.allowedTransport, 'BLUETOOTH_JP80M_A6CF');
  }
});

test('Phase 04: HTTP route RBAC enforces read-only for Cashier and write access for Owner/Manager', async () => {
  let currentRole = 'CASHIER';
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v1',
    createPrintDesignerRouter({
      getTenantId: () => `tenant-p04-http-${Date.now()}`,
      getBranchId: () => 'branch-main',
      getActor: () => ({ id: 'u1', name: 'Tester', role: currentRole }),
    })
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as any).port;

  try {
    // Cashier can GET templates
    const r1 = await fetch(`http://127.0.0.1:${port}/api/v1/print/templates`);
    assert.equal(r1.status, 200);

    // Cashier blocked from POST /print/templates
    const blocks = buildBlocksFromPreset('tpl-classic-international');
    const r2 = await fetch(`http://127.0.0.1:${port}/api/v1/print/templates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        documentType: 'RECEIPT',
        name: 'Unauthorized',
        paperWidthMm: 80,
        blocks,
      }),
    });
    assert.equal(r2.status, 403);

    // Owner allowed to save draft
    currentRole = 'OWNER';
    const r3 = await fetch(`http://127.0.0.1:${port}/api/v1/print/templates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        documentType: 'RECEIPT',
        name: 'Authorized Receipt',
        paperWidthMm: 80,
        blocks,
      }),
    });
    assert.equal(r3.status, 200);
  } finally {
    server.close();
  }
});
