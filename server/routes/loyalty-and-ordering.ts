import express, { type Request, type Response } from 'express';
import crypto from 'crypto';
import type { RequestHandler } from 'express';
import { getRequestScope } from '../context.ts';
import {
  computeNpsSummary,
  creditCustomerWallet,
  debitCustomerWallet,
  earnLoyaltyPoints,
  getTenantLoyaltyState,
  isTenantTaxFree,
  placePublicDirectOrder,
  redeemLoyaltyPoints,
  type FeedbackTag,
} from '../services/loyalty-and-ordering.ts';

export function createLoyaltyAndOrderingRouter(deps: {
  adminOnly: RequestHandler;
  tillRoles: RequestHandler;
}) {
  const router = express.Router();

  // ── Public Direct Storefront & Checkout (no auth required) ──
  router.get('/public/storefront', (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantLoyaltyState(scope.tenantId, scope.db);
    const isTaxFree = isTenantTaxFree(scope.db);
    res.json({
      storefront: state.storefront,
      isTaxFree,
      currency: scope.db.currency || 'PKR',
      menu: scope.db.catalog
        .filter((m) => !m.soldOut86)
        .map((m) => ({
          id: m.id,
          name: m.name,
          category: m.category,
          pricePaisa: m.pricePaisa,
                    imageUrl: m.imageUrl,
        })),
    });
  });

  router.post('/public/checkout', (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantLoyaltyState(scope.tenantId, scope.db);
    const result = placePublicDirectOrder(state, scope.db, req.body || {});
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json({ ok: true, order: result.order });
  });

  // ── Authenticated Admin / Till Overview ──
  router.get('/overview', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantLoyaltyState(scope.tenantId, scope.db);
    const accounts = Object.values(state.accounts).sort((a, b) => b.lifetimePoints - a.lifetimePoints);
    const totalWalletLiabilityPaisa = accounts.reduce((s, a) => s + a.walletBalancePaisa, 0);
    const totalPointsOutstanding = accounts.reduce((s, a) => s + a.pointsBalance, 0);
    res.json({
      loyaltyConfig: state.loyaltyConfig,
      accounts,
      stats: {
        memberCount: accounts.length,
        totalPointsOutstanding,
        totalWalletLiabilityPaisa,
        directOrdersCount: state.directOrders.length,
      },
      storefront: state.storefront,
      directOrders: state.directOrders.slice(0, 50),
      feedback: state.feedback.slice(0, 50),
      npsSummary: computeNpsSummary(state.feedback),
    });
  });

  // ── Loyalty Config ──
  router.put('/loyalty/config', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantLoyaltyState(scope.tenantId, scope.db);
    const b = req.body || {};
    state.loyaltyConfig = {
      ...state.loyaltyConfig,
      enabled: typeof b.enabled === 'boolean' ? b.enabled : state.loyaltyConfig.enabled,
      programName: typeof b.programName === 'string' && b.programName.trim() ? b.programName.trim() : state.loyaltyConfig.programName,
      earnUnitPaisa: Number.isFinite(Number(b.earnUnitPaisa)) && Number(b.earnUnitPaisa) >= 100 ? Math.round(Number(b.earnUnitPaisa)) : state.loyaltyConfig.earnUnitPaisa,
      pointValuePaisa: Number.isFinite(Number(b.pointValuePaisa)) && Number(b.pointValuePaisa) >= 1 ? Math.round(Number(b.pointValuePaisa)) : state.loyaltyConfig.pointValuePaisa,
      minRedeemPoints: Number.isFinite(Number(b.minRedeemPoints)) && Number(b.minRedeemPoints) >= 1 ? Math.round(Number(b.minRedeemPoints)) : state.loyaltyConfig.minRedeemPoints,
      maxRedeemPctOfBill: Number.isFinite(Number(b.maxRedeemPctOfBill)) ? Math.max(5, Math.min(100, Math.round(Number(b.maxRedeemPctOfBill)))) : state.loyaltyConfig.maxRedeemPctOfBill,
      expiryDays: Number.isFinite(Number(b.expiryDays)) && Number(b.expiryDays) >= 30 ? Math.round(Number(b.expiryDays)) : state.loyaltyConfig.expiryDays,
      updatedAt: new Date().toISOString(),
    };
    res.json({ ok: true, loyaltyConfig: state.loyaltyConfig });
  });

  // ── Loyalty Earn & Redeem ──
  router.post('/loyalty/earn', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantLoyaltyState(scope.tenantId, scope.db);
    const b = req.body || {};
    if (!b.customerId || !Number.isFinite(Number(b.orderTotalPaisa))) {
      res.status(400).json({ error: 'INVALID_PAYLOAD', message: 'customerId and orderTotalPaisa are required.' });
      return;
    }
    const result = earnLoyaltyPoints(state, {
      customerId: String(b.customerId),
      customerName: String(b.customerName || 'Guest Customer'),
      phone: String(b.phone || '+923000000000'),
      orderTotalPaisa: Math.round(Number(b.orderTotalPaisa)),
      referenceId: b.referenceId ? String(b.referenceId) : undefined,
      actor: scope.user?.name || 'System',
    });
    res.json({ ok: true, ...result });
  });

  router.post('/loyalty/redeem', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantLoyaltyState(scope.tenantId, scope.db);
    const b = req.body || {};
    const result = redeemLoyaltyPoints(state, {
      customerId: String(b.customerId || ''),
      pointsToRedeem: Number(b.pointsToRedeem || 0),
      billTotalPaisa: Math.round(Number(b.billTotalPaisa || 0)),
      referenceId: b.referenceId ? String(b.referenceId) : undefined,
      actor: scope.user?.name || 'System',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  // ── Customer Digital Wallet ──
  router.post('/wallet/topup', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantLoyaltyState(scope.tenantId, scope.db);
    const b = req.body || {};
    try {
      const account = creditCustomerWallet(state, {
        customerId: String(b.customerId || ''),
        customerName: String(b.customerName || 'Guest Customer'),
        phone: String(b.phone || '+923000000000'),
        amountPaisa: Math.round(Number(b.amountPaisa || 0)),
        type: b.type === 'WALLET_REFUND' ? 'WALLET_REFUND' : 'WALLET_TOPUP',
        note: String(b.note || 'Prepaid wallet top-up'),
        referenceId: b.referenceId ? String(b.referenceId) : undefined,
        actor: scope.user?.name || 'System',
      });
      res.json({ ok: true, account });
    } catch (err) {
      res.status(400).json({ error: 'INVALID_TOPUP', message: err instanceof Error ? err.message : 'Invalid amount' });
    }
  });

  router.post('/wallet/debit', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantLoyaltyState(scope.tenantId, scope.db);
    const b = req.body || {};
    const result = debitCustomerWallet(state, {
      customerId: String(b.customerId || ''),
      amountPaisa: Math.round(Number(b.amountPaisa || 0)),
      note: String(b.note || 'Order payment via wallet'),
      referenceId: b.referenceId ? String(b.referenceId) : undefined,
      actor: scope.user?.name || 'System',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  // ── Online Direct Storefront Config & Order Status ──
  router.put('/storefront/config', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantLoyaltyState(scope.tenantId, scope.db);
    const b = req.body || {};
    state.storefront = {
      ...state.storefront,
      enabled: typeof b.enabled === 'boolean' ? b.enabled : state.storefront.enabled,
      storefrontName: typeof b.storefrontName === 'string' && b.storefrontName.trim() ? b.storefrontName.trim() : state.storefront.storefrontName,
      headline: typeof b.headline === 'string' ? b.headline.trim() : state.storefront.headline,
      bannerText: typeof b.bannerText === 'string' ? b.bannerText.trim() : state.storefront.bannerText,
      acceptsDelivery: typeof b.acceptsDelivery === 'boolean' ? b.acceptsDelivery : state.storefront.acceptsDelivery,
      acceptsPickup: typeof b.acceptsPickup === 'boolean' ? b.acceptsPickup : state.storefront.acceptsPickup,
      acceptsDineInQr: typeof b.acceptsDineInQr === 'boolean' ? b.acceptsDineInQr : state.storefront.acceptsDineInQr,
      minOrderPaisa: Number.isFinite(Number(b.minOrderPaisa)) ? Math.max(0, Math.round(Number(b.minOrderPaisa))) : state.storefront.minOrderPaisa,
      freeDeliveryThresholdPaisa: Number.isFinite(Number(b.freeDeliveryThresholdPaisa)) ? Math.max(0, Math.round(Number(b.freeDeliveryThresholdPaisa))) : state.storefront.freeDeliveryThresholdPaisa,
      pickupEtaMinutes: Number.isFinite(Number(b.pickupEtaMinutes)) ? Math.max(5, Math.round(Number(b.pickupEtaMinutes))) : state.storefront.pickupEtaMinutes,
      deliveryEtaMinutes: Number.isFinite(Number(b.deliveryEtaMinutes)) ? Math.max(10, Math.round(Number(b.deliveryEtaMinutes))) : state.storefront.deliveryEtaMinutes,
      deliveryZones: Array.isArray(b.deliveryZones) ? b.deliveryZones : state.storefront.deliveryZones,
      updatedAt: new Date().toISOString(),
    };
    res.json({ ok: true, storefront: state.storefront });
  });

  router.patch('/storefront/orders/:orderId/status', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantLoyaltyState(scope.tenantId, scope.db);
    const order = state.directOrders.find((o) => o.id === req.params.orderId);
    if (!order) {
      res.status(404).json({ error: 'ORDER_NOT_FOUND', message: 'Direct online order not found.' });
      return;
    }
    const allowed = ['RECEIVED', 'ACCEPTED', 'PREPARING', 'DISPATCHED', 'COMPLETED', 'CANCELLED'] as const;
    const nextStatus = String(req.body?.status || '').toUpperCase() as (typeof allowed)[number];
    if (!allowed.includes(nextStatus)) {
      res.status(400).json({ error: 'INVALID_STATUS', message: 'Invalid direct order status.' });
      return;
    }
    order.status = nextStatus;
    res.json({ ok: true, order });
  });

  // ── Customer Feedback & NPS ──
  router.post('/feedback', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantLoyaltyState(scope.tenantId, scope.db);
    const b = req.body || {};
    const nps = Math.max(0, Math.min(10, Math.round(Number(b.npsScore ?? 9))));
    const stars = Math.max(1, Math.min(5, Math.round(Number(b.starRating ?? 5))));
    const entry = {
      id: `fb-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
      customerName: String(b.customerName || 'Guest').trim(),
      phone: String(b.phone || '').trim(),
      orderId: b.orderId ? String(b.orderId) : undefined,
      npsScore: nps,
      starRating: stars,
      tags: (Array.isArray(b.tags) ? b.tags : ['FOOD_QUALITY']) as FeedbackTag[],
      comment: String(b.comment || '').trim(),
      createdAt: new Date().toISOString(),
    };
    state.feedback.unshift(entry);
    res.status(201).json({ ok: true, entry, npsSummary: computeNpsSummary(state.feedback) });
  });

  router.post('/feedback/:id/reply', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantLoyaltyState(scope.tenantId, scope.db);
    const fb = state.feedback.find((f) => f.id === req.params.id);
    if (!fb) {
      res.status(404).json({ error: 'FEEDBACK_NOT_FOUND', message: 'Feedback entry not found.' });
      return;
    }
    const reply = String(req.body?.reply || '').trim();
    if (!reply) {
      res.status(400).json({ error: 'EMPTY_REPLY', message: 'Reply message is required.' });
      return;
    }
    fb.ownerReply = reply;
    fb.repliedBy = scope.user?.name || 'Owner';
    fb.repliedAt = new Date().toISOString();
    res.json({ ok: true, entry: fb, npsSummary: computeNpsSummary(state.feedback) });
  });

  return router;
}
