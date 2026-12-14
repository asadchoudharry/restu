import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseDeliveryHeroOrderDispatch,
  sendFoodpandaOrderCallback,
  updateFoodpandaVendorReachability,
} from '../server/services/foodpanda-auth.ts';

test('Phase 19: parseDeliveryHeroOrderDispatch separates PLATFORM vs VENDOR vs THIRD_PARTY sponsorships', () => {
  const parsed = parseDeliveryHeroOrderDispatch({
    token: 'tok-abc-123',
    code: 'FP-9921',
    expeditionType: 'pickup',
    price: { grandTotal: '2000.00' },
    discounts: [
      {
        name: 'PROMO20',
        sponsorships: [
          { sponsor: 'PLATFORM', amount: '300.00' },
          { sponsor: 'VENDOR', amount: '200.00' },
          { sponsor: 'THIRD_PARTY', amount: '100.00' },
        ],
      },
    ],
    callbackUrls: {
      orderAcceptedUrl: 'https://integration-middleware.as.restaurant-partners.com/v2/accept/1',
      orderRejectedUrl: 'https://integration-middleware.as.restaurant-partners.com/v2/reject/1',
      orderPreparedUrl: 'https://integration-middleware.as.restaurant-partners.com/v2/prepared/1',
    },
  });

  assert.equal(parsed.expeditionType, 'pickup');
  assert.equal(parsed.grossTotalPaisa, 200000);
  assert.equal(parsed.platformSponsoredDiscountPaisa, 30000);
  assert.equal(parsed.vendorSponsoredDiscountPaisa, 20000);
  assert.equal(parsed.thirdPartySponsoredDiscountPaisa, 10000);
  // Only VENDOR discount reduces restaurant net revenue
  assert.equal(parsed.netRestaurantSubtotalPaisa, 180000);
  assert.ok(parsed.callbackUrls.orderAcceptedUrl?.includes('/v2/accept/1'));
});

test('Phase 19: sendFoodpandaOrderCallback & updateFoodpandaVendorReachability enforce SSRF guard and send official v2 payloads', async () => {
  // SSRF guard must block private/metadata URLs
  const blocked = await sendFoodpandaOrderCallback({
    action: 'order_accepted',
    callbackUrl: 'http://169.254.169.254/latest/meta-data',
    accessToken: 'tok',
    remoteOrderId: 'ORD-1',
  });
  assert.equal(blocked.ok, false);
  assert.ok(blocked.message.includes('Blocked'));

  // Valid external callback with stubbed fetch
  let capturedUrl = '';
  let capturedMethod = '';
  let capturedBody: Record<string, any> = {};
  const mockFetch = (async (url: any, init: any) => {
    capturedUrl = String(url);
    capturedMethod = String(init?.method || 'GET');
    capturedBody = JSON.parse(String(init?.body || '{}'));
    return new Response(JSON.stringify({ ok: true }), { status: 202 });
  }) as unknown as typeof fetch;

  const cbRes = await sendFoodpandaOrderCallback({
    action: 'order_prepared',
    callbackUrl: 'https://integration-middleware.as.restaurant-partners.com/v2/order/prepared/99',
    accessToken: 'jwt-token',
    remoteOrderId: 'POS-99',
    fetchImpl: mockFetch,
  });
  assert.equal(cbRes.ok, true);
  assert.equal(capturedMethod, 'POST');
  assert.equal(capturedBody.status, 'order_prepared');

  const availRes = await updateFoodpandaVendorReachability({
    baseUrl: 'https://integration-middleware.as.restaurant-partners.com',
    chainCode: 'REKTRS_PK',
    remoteVendorId: 'FP-LHR-01',
    accessToken: 'jwt-token',
    availabilityState: 'CLOSED_UNTIL',
    closedUntilIso: '2026-12-15T18:00:00Z',
    fetchImpl: mockFetch,
  });
  assert.equal(availRes.ok, true);
  assert.equal(capturedMethod, 'PUT');
  assert.ok(capturedUrl.includes('/v2/chains/REKTRS_PK/remoteVendors/FP-LHR-01/availability'));
  assert.equal(capturedBody.availabilityState, 'CLOSED_UNTIL');
});
