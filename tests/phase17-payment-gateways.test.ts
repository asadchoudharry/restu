import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import {
  buildDynamicPaymentQrPayload,
  buildEasypaisaCredentialsHeader,
  buildJazzCashMWalletPayload,
  computeEmvCoCrc16,
  computeJazzCashSecureHash,
  computePayFastValidationHash,
  formatPktTimestamp,
  OFFICIAL_GATEWAY_ENDPOINTS,
  resolveGatewayBaseUrl,
  verifyEmvCoQrCrc,
  verifyJazzCashSecureHash,
  verifyPayFastValidationHash,
  verifyProviderIpn,
} from '../server/services/payment-gateways.ts';

test('Phase 17: SBP Raast Dynamic QR includes valid EMVCo CRC-16/CCITT-FALSE checksum', () => {
  const qr = buildDynamicPaymentQrPayload({
    provider: 'RAAST',
    merchantId: 'PK36MEZN0002810104928172',
    merchantTxnRef: 'ZBRA12345678AB',
    amountPaisa: 255000,
    merchantName: 'REKTRS GRILL',
    merchantCity: 'LAHORE',
  });

  assert.ok(qr.startsWith('000201010212'), 'QR must start with EMVCo payload indicator + dynamic tag 12');
  assert.ok(qr.includes('pk.org.raast'), 'QR must include pk.org.raast AID');
  assert.ok(qr.includes('5303586'), 'QR must include PKR ISO 4217 currency code 586');
  assert.ok(qr.includes('54072550.00'), 'QR must include formatted PKR amount');
  assert.ok(/6304[0-9A-F]{4}$/.test(qr), 'QR must end with Tag 63 + 4-hex uppercase CRC');
  assert.equal(verifyEmvCoQrCrc(qr), true, 'EMVCo CRC-16 must verify cleanly');

  // Tampering a single digit must fail CRC verification
  const tampered = qr.replace('2550.00', '2551.00');
  assert.equal(verifyEmvCoQrCrc(tampered), false, 'Tampered Raast QR must fail CRC-16 check');

  // Known EMVCo standard vector check: "123456789" -> 0x29B1 for CRC-16/CCITT-FALSE
  assert.equal(computeEmvCoCrc16('123456789'), '29B1');
});

test('Phase 17: JazzCash pp_SecureHash uses alphabetical ASCII sort + Integrity Salt HMAC-SHA256', () => {
  const salt = 'test-integrity-salt-99';
  const payload = buildJazzCashMWalletPayload({
    merchantId: 'MC12345',
    password: 'secret-password',
    integritySalt: salt,
    merchantTxnRef: 'T202612150001',
    amountPaisa: 150000,
    billReference: 'ORD-1001',
    description: 'Biryani Order',
    mobileNumber: '+923123456789',
    cnicLast6: '345678',
    now: new Date('2026-12-15T10:00:00Z'),
  });

  assert.equal(payload.pp_MobileNumber, '03123456789');
  assert.equal(payload.pp_CNIC, '345678');
  assert.equal(payload.pp_Amount, '150000');
  assert.equal(payload.pp_TxnDateTime, '20261215150000'); // UTC+5 PKT
  assert.equal(verifyJazzCashSecureHash(payload, salt), true);

  // Empty fields must be ignored by computeJazzCashSecureHash
  const hashWithEmpty = computeJazzCashSecureHash({ ...payload, pp_SubMerchantID: '' }, salt);
  assert.equal(hashWithEmpty, payload.pp_SecureHash);

  // Tampering amount must fail verification
  assert.equal(verifyJazzCashSecureHash({ ...payload, pp_Amount: '999900' }, salt), false);
});

test('Phase 17: Easypaisa Base64 Credentials header & PayFast validation_hash', () => {
  const header = buildEasypaisaCredentialsHeader('merchant.user', 'pass@123');
  assert.equal(Buffer.from(header, 'base64').toString('utf8'), 'merchant.user:pass@123');

  const pfHash = computePayFastValidationHash({
    basketId: 'ZBPF0001',
    securedKey: 'pf-sec-key',
    merchantId: '102',
    errCode: '000',
  });
  assert.equal(
    verifyPayFastValidationHash({
      basketId: 'ZBPF0001',
      securedKey: 'pf-sec-key',
      merchantId: '102',
      errCode: '000',
      providedHash: pfHash,
    }),
    true
  );
  assert.equal(
    verifyPayFastValidationHash({
      basketId: 'ZBPF0001',
      securedKey: 'pf-sec-key',
      merchantId: '102',
      errCode: '999',
      providedHash: pfHash,
    }),
    false
  );
});

test('Phase 17: verifyProviderIpn supports native JazzCash, native PayFast, and HMAC header', () => {
  // 1. Native JazzCash IPN
  const salt = 'jc-salt-live';
  const jcBody: Record<string, string> = {
    pp_Amount: '50000',
    pp_ResponseCode: '000',
    pp_TxnRefNo: 'ZBJA12345',
  };
  jcBody.pp_SecureHash = computeJazzCashSecureHash(jcBody, salt);
  const jcCheck = verifyProviderIpn({
    provider: 'JAZZCASH',
    creds: { integritySalt: salt },
    rawBody: JSON.stringify(jcBody),
    body: jcBody,
    headerSignature: '',
  });
  assert.equal(jcCheck.valid, true);
  assert.equal(jcCheck.method, 'JAZZCASH_PP_SECURE_HASH');

  // 2. Native PayFast IPN
  const pfBody = {
    basket_id: 'ZBPF7788',
    err_code: '000',
    validation_hash: computePayFastValidationHash({
      basketId: 'ZBPF7788',
      securedKey: 'sec-1',
      merchantId: '102',
      errCode: '000',
    }),
  };
  const pfCheck = verifyProviderIpn({
    provider: 'PAYFAST',
    creds: { merchantId: '102', securedKey: 'sec-1' },
    rawBody: JSON.stringify(pfBody),
    body: pfBody,
    headerSignature: '',
  });
  assert.equal(pfCheck.valid, true);
  assert.equal(pfCheck.method, 'PAYFAST_VALIDATION_HASH');

  // 3. Standard HMAC header for Easypaisa / Raast
  const epRaw = JSON.stringify({ orderId: 'ZBEA1122', status: 'PAID' });
  const epSecret = 'ep-ipn-secret';
  const sig = crypto.createHmac('sha256', epSecret).update(epRaw, 'utf8').digest('hex');
  const epCheck = verifyProviderIpn({
    provider: 'EASYPAISA',
    creds: { ipnSecret: epSecret },
    rawBody: epRaw,
    body: JSON.parse(epRaw),
    headerSignature: sig,
  });
  assert.equal(epCheck.valid, true);
  assert.equal(epCheck.method, 'HMAC_SHA256_HEADER');
});

test('Phase 17: Official Sandbox vs Production endpoint resolution & PKT timestamp', () => {
  assert.equal(resolveGatewayBaseUrl('JAZZCASH', 'SANDBOX'), OFFICIAL_GATEWAY_ENDPOINTS.JAZZCASH.sandbox);
  assert.equal(resolveGatewayBaseUrl('JAZZCASH', 'PRODUCTION'), OFFICIAL_GATEWAY_ENDPOINTS.JAZZCASH.production);
  assert.equal(resolveGatewayBaseUrl('EASYPAISA', 'PRODUCTION'), OFFICIAL_GATEWAY_ENDPOINTS.EASYPAISA.production);
  assert.equal(resolveGatewayBaseUrl('PAYFAST', 'SANDBOX'), OFFICIAL_GATEWAY_ENDPOINTS.PAYFAST.sandbox);
  assert.equal(
    resolveGatewayBaseUrl('RAAST', 'PRODUCTION', 'https://custom-psp.example.pk/v1/'),
    'https://custom-psp.example.pk/v1'
  );
  assert.equal(formatPktTimestamp(new Date('2026-01-01T20:30:05Z')), '20260102013005');
});
