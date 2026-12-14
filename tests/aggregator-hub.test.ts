import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import {
  acquireFoodpandaOAuthToken,
  buildFoodpandaCatalogPushPayload,
  buildOpeningHoursSyncPayload,
  clearFoodpandaTokenCacheForTests,
  paisaToFixedDecimalString,
  parseFoodpandaMenuImportCallback,
} from '../server/services/foodpanda-auth.ts';
import {
  __resetFiscalOutboxForTests,
  buildFiscalQrPayload,
  computeNextBackoffMs,
  enqueueIntegrationOutboxJob,
  markOutboxJobAttempt,
  recordFiscalUsinNonBlocking,
  resolvePraEndpointWithLocalFallback,
} from '../server/services/fiscal-outbox.ts';
import {
  __resetPaymentGatewaysForTests,
  buildPaymentClearingJournalLines,
  initiatePaymentGatewayTxn,
  isSendqonCanceledEvent,
  renderBilingualSendqonTemplate,
  validateGatewayRefundAmount,
  verifyPaymentIpnSignature,
} from '../server/services/payment-gateways.ts';
import type { MenuItem } from '../src/types/rektrs.ts';

describe('Phase 4 — Foodpanda OAuth2, Catalog Push & Opening Hours Sync', () => {
  beforeEach(() => {
    clearFoodpandaTokenCacheForTests();
  });

  it('acquires Foodpanda OAuth2 /v2/login token and caches it per tenant+vendor', async () => {
    let fetchCalls = 0;
    const mockFetch = (async () => {
      fetchCalls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: 'fp-tok-live-9988', token_type: 'Bearer', expires_in: 3600 }),
      } as unknown as Response;
    }) as typeof fetch;

    const first = await acquireFoodpandaOAuthToken({
      tenantId: 't-fp-1',
      vendorCode: 'PK-LHR-01',
      baseUrl: 'https://integration-middleware.as.restaurant-partners.com',
      clientId: 'client-1',
      clientSecret: 'secret-1',
      fetchImpl: mockFetch,
    });
    assert.equal(first.ok, true);
    assert.equal(first.cached, false);
    assert.equal(first.accessToken, 'fp-tok-live-9988');

    const second = await acquireFoodpandaOAuthToken({
      tenantId: 't-fp-1',
      vendorCode: 'PK-LHR-01',
      baseUrl: 'https://integration-middleware.as.restaurant-partners.com',
      clientId: 'client-1',
      clientSecret: 'secret-1',
      fetchImpl: mockFetch,
    });
    assert.equal(second.ok, true);
    assert.equal(second.cached, true);
    assert.equal(fetchCalls, 1, 'Second token acquisition must hit in-memory cache');
  });

  it('converts integer paisa cleanly into fixed 2-decimal strings for catalog push', () => {
    assert.equal(paisaToFixedDecimalString(145000), '1450.00');
    assert.equal(paisaToFixedDecimalString(105), '1.05');
    assert.equal(paisaToFixedDecimalString(0), '0.00');

    const sampleCatalog: MenuItem[] = [
      {
        id: 'm-1',
        name: 'Chicken Karahi Full',
        category: 'Karahi',
        barcode: 'SKU-KRH-1',
        pricePaisa: 220000,
        channelPrices: { FOODPANDA: 265000 },
        station: 'Karahi',
        prepMinutes: 20,
        soldOut86: false,
        modifierGroups: [],
        recipe: [],
      },
      {
        id: 'm-2',
        name: 'Mint Margarita',
        category: 'Drinks',
        barcode: 'SKU-DRK-2',
        pricePaisa: 35000,
        station: 'Drinks',
        prepMinutes: 5,
        soldOut86: true,
        modifierGroups: [],
        recipe: [],
      },
    ];

    const payload = buildFoodpandaCatalogPushPayload({
      vendorCode: 'PK-LHR-01',
      platform: 'FOODPANDA',
      catalog: sampleCatalog,
      callbackUrl: 'https://app.zillbill.com/api/v1/webhooks/aggregators/foodpanda/menu-import-callback',
    });

    assert.equal(payload.itemsCount, 2);
    assert.equal(payload.catalog.items['m-1'].price, '2650.00');
    assert.equal(payload.catalog.items['m-1'].active, true);
    assert.equal(payload.catalog.items['m-2'].price, '350.00');
    assert.equal(payload.catalog.items['m-2'].active, false);
  });

  it('parses menu import callbacks and builds opening hours busy mode payloads', () => {
    const cb = parseFoodpandaMenuImportCallback({
      catalogImportId: 'imp-8821',
      status: 'DONE',
      message: 'All 42 items synced',
    });
    assert.equal(cb.importId, 'imp-8821');
    assert.equal(cb.status, 'DONE');

    const busy = buildOpeningHoursSyncPayload({
      vendorCode: 'PK-LHR-01',
      paused: false,
      busyModeMinutes: 25,
    });
    assert.equal(busy.availabilityState, 'BUSY_DELAYED');
    assert.equal(busy.busyDelayMinutes, 25);

    const closed = buildOpeningHoursSyncPayload({
      vendorCode: 'PK-LHR-01',
      paused: true,
      busyModeMinutes: 10,
    });
    assert.equal(closed.availabilityState, 'CLOSED_TEMPORARILY');
  });
});

describe('Phase 4 — Fiscal Non-Blocking USIN Outbox & PRA localhost:8524 Fallback', () => {
  beforeEach(() => {
    __resetFiscalOutboxForTests();
  });

  it('resolves PRA local IMS localhost:8524 fallback and builds thermal QR payloads', () => {
    const localPra = resolvePraEndpointWithLocalFallback('');
    assert.equal(localPra.endpointMode, 'LOCAL_IMS_8524');
    assert.equal(localPra.fallbackLocalImsUrl, 'http://localhost:8524/api/IMSFiscal/GetInvoiceNumberByModel');

    const { record, outboxJob } = recordFiscalUsinNonBlocking({
      tenantId: 't-fisc-1',
      orderId: 'ord-99',
      orderNumber: 'ORD-0099',
      authority: 'PRA',
      moduleId: 'P-02',
      posId: 'POS-LHR-9',
      taxablePaisa: 100000,
      cashTaxPaisa: 16000,
      digitalTaxPaisa: 0,
      totalPaisa: 116000,
    });

    assert.equal(record.endpointMode, 'LOCAL_IMS_8524');
    assert.ok(record.usin.startsWith('PRA-'));
    assert.ok(record.qrPayload.includes('e.pra.punjab.gov.pk'));
    assert.equal(outboxJob.jobType, 'FISCAL_USIN_SYNC');
    assert.equal(outboxJob.status, 'PENDING');

    const fbrQr = buildFiscalQrPayload({
      authority: 'FBR',
      usin: 'FBR-0099-ABCDEF',
      posId: 'POS-ISB-1',
      totalPaisa: 250000,
      taxPaisa: 40000,
      issuedAtIso: '2026-01-01T12:00:00Z',
    });
    assert.ok(fbrQr.includes('iris.fbr.gov.pk'));
  });

  it('applies exponential backoff 30s..4h and transitions exhausted jobs to DEAD_LETTER', () => {
    assert.equal(computeNextBackoffMs(1), 30_000);
    assert.equal(computeNextBackoffMs(2), 120_000);
    assert.equal(computeNextBackoffMs(6), 14_400_000);

    const job = enqueueIntegrationOutboxJob({
      tenantId: 't-fisc-1',
      providerId: 'FBR',
      jobType: 'FISCAL_USIN_SYNC',
      referenceId: 'FBR-100',
      payload: {},
      maxAttempts: 2,
    });

    const a1 = markOutboxJobAttempt('t-fisc-1', job.id, { ok: false, httpStatus: 503, error: 'Timeout' });
    assert.equal(a1?.status, 'RETRYING');
    assert.equal(a1?.attempts, 1);

    const a2 = markOutboxJobAttempt('t-fisc-1', job.id, { ok: false, httpStatus: 503, error: 'Timeout 2' });
    assert.equal(a2?.status, 'DEAD_LETTER');
    assert.equal(a2?.attempts, 2);
  });
});

describe('Phase 4 — Payment Gateways (Dynamic QR, Signed IPN, Acct 1020 Clearing, Bounded Refunds) & Sendqon R-47', () => {
  beforeEach(() => {
    __resetPaymentGatewaysForTests();
  });

  it('initiates Raast dynamic QR, verifies signed IPN fail-closed, and posts balanced Account 1020 journal', () => {
    const txn = initiatePaymentGatewayTxn({
      tenantId: 't-pay-1',
      orderId: 'ord-501',
      provider: 'RAAST',
      mode: 'DYNAMIC_QR',
      amountPaisa: 185000,
      merchantId: 'PKRAAST001',
    });
    assert.ok(txn.qrPayload.includes('pk.org.raast'));
    assert.equal(txn.status, 'INITIATED');

    const secret = 'test-raast-ipn-secret-256';
    const rawBody = JSON.stringify({ merchantTxnRef: txn.merchantTxnRef, status: 'SETTLED' });
    const validSig = `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;

    assert.equal(verifyPaymentIpnSignature(secret, rawBody, validSig), true);
    assert.equal(verifyPaymentIpnSignature(secret, rawBody, 'sha256=deadbeef'), false);
    assert.equal(verifyPaymentIpnSignature(null, rawBody, validSig), false);

    const lines = buildPaymentClearingJournalLines({
      provider: 'RAAST',
      amountPaisa: txn.amountPaisa,
      merchantTxnRef: txn.merchantTxnRef,
    });
    const totalDr = lines.reduce((s, l) => s + l.debitPaisa, 0);
    const totalCr = lines.reduce((s, l) => s + l.creditPaisa, 0);
    assert.equal(totalDr, 185000);
    assert.equal(totalCr, 185000);
    assert.equal(lines[0].accountCode, '1020');
    assert.equal(lines[1].accountCode, '1100');
  });

  it('blocks over-refunds and refunds on unsettled transactions', () => {
    const unsettled = validateGatewayRefundAmount(
      { status: 'INITIATED', amountPaisa: 100000, refundedPaisa: 0 },
      50000
    );
    assert.equal(unsettled.ok, false);
    assert.equal(unsettled.error, 'TXN_NOT_SETTLED');

    const overRefund = validateGatewayRefundAmount(
      { status: 'PARTIALLY_REFUNDED', amountPaisa: 100000, refundedPaisa: 60000 },
      50000
    );
    assert.equal(overRefund.ok, false);
    assert.equal(overRefund.remainingPaisa, 40000);

    const validPartial = validateGatewayRefundAmount(
      { status: 'PARTIALLY_REFUNDED', amountPaisa: 100000, refundedPaisa: 60000 },
      40000
    );
    assert.equal(validPartial.ok, true);
  });

  it('detects Sendqon R-47 sms.canceled events and renders bilingual EN/UR templates', () => {
    assert.equal(isSendqonCanceledEvent('sms.canceled'), true);
    assert.equal(isSendqonCanceledEvent('sms.delivered'), false);

    const msg = renderBilingualSendqonTemplate({
      templateKey: 'COUPON_DROP',
      language: 'BILINGUAL',
      restaurantName: 'Spice Route',
      customerName: 'Bilal',
      couponCode: 'REK-4421-ABCD',
    });
    assert.ok(msg.includes('REK-4421-ABCD'));
    assert.ok(msg.includes('STOP'));
    assert.ok(msg.includes('بند کرنے کیلئے'));
  });
});
