import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import {
  __resetFiscalZatcaEngineForTests,
  buildPakistanFiscalPayload,
  buildZatcaPhase1Qr,
  decodeZatcaTlvQr,
  dispatchPakistanFiscalInvoice,
  generateZatcaPhase2KeypairAndCsr,
  getTenantFiscalConfig,
  isPakistanNonFiler,
  sanitizeReceiptForFiscalRegime,
  signZatcaPhase2Invoice,
  updateTenantFiscalConfig,
  ZATCA_GENESIS_PIH,
} from '../server/services/fiscal-zatca-engine.ts';

test('Phase 18: Pakistan Non-Filer mode zeroes tax and suppresses STRN, NTN, PRA ID, FBR POSID, and Fiscal QR', async () => {
  __resetFiscalZatcaEngineForTests();
  const cfg = updateTenantFiscalConfig('t-nonfiler', { regime: 'PAKISTAN_NON_FILER' });
  assert.equal(isPakistanNonFiler(cfg), true);

  const sanitized = sanitizeReceiptForFiscalRegime(cfg, {
    orderNumber: 'ORD-501',
    subtotalPaisa: 120000,
    taxPaisa: 19200,
    strn: '32-77-1234',
    ntn: '7654321-8',
    praId: 'PRA-999',
    fbrPosId: '142819',
    fiscalUsin: 'PRA-501-ABC',
    fiscalQr: 'https://e.pra.punjab.gov.pk/verify',
    taxBreakdown: [{ label: 'GST 16%', amountPaisa: 19200 }],
  });

  assert.equal(sanitized.hideAllTaxFields, true);
  assert.equal(sanitized.taxPaisa, 0);
  assert.equal((sanitized as any).strn, undefined);
  assert.equal((sanitized as any).ntn, undefined);
  assert.equal((sanitized as any).praId, undefined);
  assert.equal((sanitized as any).fbrPosId, undefined);
  assert.equal((sanitized as any).fiscalUsin, undefined);
  assert.equal((sanitized as any).fiscalQr, undefined);
  assert.equal((sanitized as any).taxBreakdown, undefined);

  const dispatch = await dispatchPakistanFiscalInvoice({
    cfg,
    orderNumber: 'ORD-501',
    paymentMode: 'CASH',
    items: [{ code: 'B1', name: 'Karahi', quantity: 1, unitPriceMinor: 120000, taxRatePct: 16 }],
  });
  assert.equal(dispatch.skipped, true);
  assert.equal(dispatch.reason, 'NON_FILER_TAX_EXEMPT');
  assert.equal(dispatch.hideAllTaxFields, true);
  assert.equal(dispatch.qrPayload, null);
});

test('Phase 18: PRA/FBR/SRB/KPRA/BRA official IMS JSON payload includes POSID, USIN, PaymentMode, and PCTCode', () => {
  const payload = buildPakistanFiscalPayload({
    authority: 'PRA',
    posId: '142819',
    usin: 'PRA-1002-ABCDEF',
    paymentMode: 'CASH',
    defaultPctCode: '9801.2000',
    items: [
      { code: 'CH-01', name: 'Chicken Tikka', quantity: 2, unitPriceMinor: 50000, taxRatePct: 16 },
    ],
    now: new Date('2026-12-15T10:00:00Z'),
  });

  assert.equal(payload.Authority, 'PRA');
  assert.equal(payload.POSID, 142819);
  assert.equal(payload.USIN, 'PRA-1002-ABCDEF');
  assert.equal(payload.PaymentMode, 1);
  assert.equal(payload.TotalSaleValue, 1000);
  assert.equal(payload.TotalTaxCharged, 160);
  assert.equal(payload.TotalBillAmount, 1160);
  const items = payload.Items as Array<Record<string, any>>;
  assert.equal(items[0].PCTCode, '9801.2000');
  assert.equal(items[0].TaxRate, 16);
});

test('Phase 18: Separate ZATCA Phase 1 generates strictly 5-Tag TLV Base64 QR', () => {
  const res = buildZatcaPhase1Qr({
    sellerName: 'Al-Baik Kitchen KSA',
    vatNumber: '300000000000003',
    timestampIso: '2026-12-15T14:30:00Z',
    totalWithVatSar: '115.00',
    vatTotalSar: '15.00',
  });

  assert.equal(res.phase, 'ZATCA_PHASE1');
  assert.equal(res.tagCount, 5);
  const decoded = decodeZatcaTlvQr(res.qrBase64);
  assert.equal(decoded.length, 5);
  assert.equal(decoded[0].value, 'Al-Baik Kitchen KSA');
  assert.equal(decoded[1].value, '300000000000003');
  assert.equal(decoded[3].value, '115.00');
  assert.equal(decoded[4].value, '15.00');
});

test('Phase 18: Separate ZATCA Phase 2 generates ECDSA secp256k1 CSR, UBL 2.1 XML, ICV/PIH chain, and 9-Tag TLV QR', () => {
  __resetFiscalZatcaEngineForTests();
  updateTenantFiscalConfig('t-ksa', {
    regime: 'ZATCA_PHASE2',
    zatcaSellerName: 'Riyadh Mandi House',
    zatcaVatNumber: '310122393500003',
    zatcaCrn: '1010555444',
  });

  const keys = generateZatcaPhase2KeypairAndCsr({
    tenantId: 't-ksa',
    sellerName: 'Riyadh Mandi House',
    vatNumber: '310122393500003',
    branchName: 'Olaya Branch',
  });
  assert.ok(keys.privateKeyPem.includes('BEGIN PRIVATE KEY'));
  assert.ok(keys.csrBase64.length > 40);

  const inv1 = signZatcaPhase2Invoice({
    tenantId: 't-ksa',
    invoiceNumber: 'KSA-0001',
    invoiceType: 'SIMPLIFIED_B2C',
    items: [{ code: 'MND-1', name: 'Lamb Mandi', quantity: 1, unitPriceMinor: 10000, taxRatePct: 15 }],
  });

  assert.equal(inv1.icv, 1);
  assert.equal(inv1.pih, ZATCA_GENESIS_PIH);
  assert.equal(inv1.qrTagCount, 9);
  assert.ok(inv1.ublXml.includes('urn:oasis:names:specification:ubl:schema:xsd:Invoice-2'));
  assert.ok(inv1.ublXml.includes('<cbc:InvoiceTypeCode name="0200000">388</cbc:InvoiceTypeCode>'));

  const decoded9 = decodeZatcaTlvQr(inv1.qrBase64);
  assert.equal(decoded9.length, 9);
  assert.equal(decoded9[5].tag, 6); // XML SHA-256 hash
  assert.equal(decoded9[5].value, inv1.invoiceHashBase64);
  assert.equal(decoded9[8].tag, 9); // CSID stamp

  // Verify ECDSA secp256k1 signature against pre-QR XML hash
  const cfg = getTenantFiscalConfig('t-ksa');
  const xmlBeforeQr = inv1.ublXml.replace(inv1.qrBase64, '__QR_PLACEHOLDER__');
  const verifier = crypto.createVerify('SHA256');
  verifier.update(xmlBeforeQr, 'utf8');
  verifier.end();
  assert.equal(verifier.verify(cfg.zatcaPublicKeyPem!, Buffer.from(inv1.ecdsaSignatureBase64, 'base64')), true);

  // Invoice 2 must increment ICV -> 2 and chain PIH === inv1.invoiceHashBase64
  const inv2 = signZatcaPhase2Invoice({
    tenantId: 't-ksa',
    invoiceNumber: 'KSA-0002',
    invoiceType: 'STANDARD_B2B',
    buyerName: 'Aramco Catering LLC',
    buyerVatNumber: '300000000000003',
    items: [{ code: 'MND-2', name: 'Corporate Buffet', quantity: 5, unitPriceMinor: 20000, taxRatePct: 15 }],
  });
  assert.equal(inv2.icv, 2);
  assert.equal(inv2.pih, inv1.invoiceHashBase64);
  assert.ok(inv2.ublXml.includes('<cbc:InvoiceTypeCode name="0100000">388</cbc:InvoiceTypeCode>'));
});
