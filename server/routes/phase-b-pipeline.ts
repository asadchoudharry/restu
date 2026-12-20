import express, { type Request, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import { resolveAdminSettings } from '../services/admin-settings.ts';
import {
  checkGiftCardBalance,
  completeCustomerOtpProposalSign,
  computeDeliveryQuote,
  createProposalV2,
  deleteDeliveryZone,
  getPhaseBState,
  getRiderCashBalance,
  ingestSendqonInboundWebhook,
  issueOrRotateQrTableSession,
  issueSecureGiftCard,
  markProposalDispatchResult,
  placeUnifiedPublicOrder,
  recordCashEventV2,
  recordRiderCashEvent,
  redeemSecureGiftCard,
  renderProposalA4Html,
  requestPhoneOtp,
  sendInboxReply,
  setGiftCardStatus,
  updateSendqonMessageStatus,
  upsertBranchDeliverySettings,
  upsertDeliveryZone,
  verifyPhoneOtp,
  verifyQrTableToken,
} from '../services/phase-b-pipeline.ts';

function getTenantId(): string {
  return getRequestScope()?.tenantId || 'default-tenant';
}

function getActor(req: Request): string {
  const u = (req as Request & { user?: { name?: string; email?: string; id?: string } }).user;
  return u?.name || u?.email || u?.id || 'staff';
}

export function createPhaseBPipelineRouter() {
  const router = express.Router();

  // ---- B1: Delivery Settings, Zones CRUD, Server Quote Engine, Rider Cash Ledger, CashEvent v2 ----
  router.get('/delivery/config', (req: Request, res: Response) => {
    const state = getPhaseBState(getTenantId());
    const branchId = typeof req.query.branchId === 'string' ? req.query.branchId : undefined;
    const zones = branchId ? state.deliveryZones.filter((z) => z.branchId === branchId) : state.deliveryZones;
    res.json({ settings: state.deliverySettings, zones });
  });

  router.put('/delivery/settings/:branchId', (req: Request, res: Response) => {
    res.json({ settings: upsertBranchDeliverySettings(getTenantId(), req.params.branchId, req.body || {}) });
  });

  router.post('/delivery/zones', (req: Request, res: Response) => {
    try {
      res.status(201).json({ zone: upsertDeliveryZone(getTenantId(), req.body) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Zone save failed' });
    }
  });

  router.delete('/delivery/zones/:id', (req: Request, res: Response) => {
    res.json({ deleted: deleteDeliveryZone(getTenantId(), req.params.id) });
  });

  router.post('/delivery/quote', (req: Request, res: Response) => {
    res.json(computeDeliveryQuote(getTenantId(), req.body || {}));
  });

  router.post('/riders/cash-event', (req: Request, res: Response) => {
    try {
      const entry = recordRiderCashEvent(getTenantId(), req.body);
      res.status(201).json({ entry, balance: getRiderCashBalance(getTenantId(), entry.riderId) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Rider cash event failed' });
    }
  });

  router.get('/riders/:riderId/balance', (req: Request, res: Response) => {
    res.json(getRiderCashBalance(getTenantId(), req.params.riderId));
  });

  router.post('/cash-events-v2', (req: Request, res: Response) => {
    try {
      res.status(201).json({ event: recordCashEventV2(getTenantId(), req.body) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Cash event failed' });
    }
  });

  router.get('/cash-events-v2', (req: Request, res: Response) => {
    const state = getPhaseBState(getTenantId());
    const shiftId = typeof req.query.shiftId === 'string' ? req.query.shiftId : undefined;
    const events = shiftId ? state.cashEventsV2.filter((e) => e.shiftId === shiftId) : state.cashEventsV2;
    res.json({ events });
  });

  // ---- B2: Public Storefront, Phone OTP, QR Table Sessions, Unified Order Pipeline ----
  router.get('/storefront/settings', (_req: Request, res: Response) => {
    const state = getPhaseBState(getTenantId());
    const hostUrl = state.storefront.customDomain
      ? `https://${state.storefront.customDomain}/order`
      : `https://${state.storefront.slug}.zillbill.com/order`;
    res.json({ storefront: state.storefront, liveOrderUrl: hostUrl });
  });

  router.patch('/storefront/settings', (req: Request, res: Response) => {
    const state = getPhaseBState(getTenantId());
    Object.assign(state.storefront, req.body || {});
    res.json({ storefront: state.storefront });
  });

  router.post('/public/otp/request', (req: Request, res: Response) => {
    const purpose = req.body?.purpose === 'PROPOSAL_ESIGN' ? 'PROPOSAL_ESIGN' : 'STORE_LOGIN';
    res.json(requestPhoneOtp(getTenantId(), String(req.body?.phone || ''), purpose, req.body?.refId));
  });

  router.post('/public/otp/verify', (req: Request, res: Response) => {
    const purpose = req.body?.purpose === 'PROPOSAL_ESIGN' ? 'PROPOSAL_ESIGN' : 'STORE_LOGIN';
    const result = verifyPhoneOtp(
      getTenantId(),
      String(req.body?.phone || ''),
      String(req.body?.code || ''),
      purpose,
      req.body?.customerName
    );
    if (!result.verified) {
      res.status(401).json({ verified: false, error: 'Invalid or expired OTP' });
      return;
    }
    res.json(result);
  });

  router.post('/public/orders', (req: Request, res: Response) => {
    try {
      res.status(201).json({ order: placeUnifiedPublicOrder(getTenantId(), req.body) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Order failed' });
    }
  });

  router.get('/public/orders/track/:code', (req: Request, res: Response) => {
    const state = getPhaseBState(getTenantId());
    const ord = state.unifiedOrders.find((o) => o.trackingCode === req.params.code.toUpperCase());
    if (!ord) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    res.json({ order: ord });
  });

  router.post('/qr/tables/:tableId/rotate', (req: Request, res: Response) => {
    const session = issueOrRotateQrTableSession(
      getTenantId(),
      String(req.body?.branchId || 'HQ'),
      req.params.tableId,
      String(req.body?.tableNo || req.params.tableId)
    );
    res.json({ session });
  });

  router.get('/public/qr/:token', (req: Request, res: Response) => {
    const verified = verifyQrTableToken(req.params.token);
    if (!verified.valid || !verified.tenantId || !verified.tableId) {
      res.status(403).json({ error: 'Invalid or rotated QR table token' });
      return;
    }
    const state = getPhaseBState(verified.tenantId);
    res.json({ session: state.qrSessions[verified.tableId], storefront: state.storefront });
  });

  // ---- B3: Proposals v2 (1-3 Options, WhatsApp 1/2/3, Customer OTP E-Sign, A4/BEO) ----
  router.get('/proposals-v2', (_req: Request, res: Response) => {
    const state = getPhaseBState(getTenantId());
    res.json({ proposals: state.proposalsV2, staffInboxTasks: state.staffInboxTasks });
  });

  router.post('/proposals-v2', (req: Request, res: Response) => {
    try {
      res.status(201).json({ proposal: createProposalV2(getTenantId(), req.body) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Proposal create failed' });
    }
  });

  router.post('/proposals-v2/:id/dispatch-status', (req: Request, res: Response) => {
    try {
      res.json({
        proposal: markProposalDispatchResult(
          getTenantId(),
          req.params.id,
          Boolean(req.body?.sendqonSucceeded),
          req.body?.failureReason
        ),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Dispatch update failed' });
    }
  });

  router.post('/public/proposals/:token/sign', (req: Request, res: Response) => {
    try {
      const prop = completeCustomerOtpProposalSign(getTenantId(), req.params.token, {
        signerName: String(req.body?.signerName || ''),
        otpCode: String(req.body?.otpCode || ''),
        ipAddress: req.ip || 'unknown',
        optionNo: req.body?.optionNo,
      });
      res.json({ proposal: prop });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'E-sign failed' });
    }
  });

  router.get('/proposals-v2/:id/print/:mode', (req: Request, res: Response) => {
    const state = getPhaseBState(getTenantId());
    const prop = state.proposalsV2.find((p) => p.id === req.params.id);
    if (!prop) {
      res.status(404).json({ error: 'Proposal not found' });
      return;
    }
    const mode = req.params.mode.toUpperCase() === 'BEO' ? 'BEO' : 'PROPOSAL';
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(renderProposalA4Html(prop, mode));
  });

  // ---- B4: Sendqon Webhook-Fed Messages Inbox ----
  router.get('/inbox/conversations', (_req: Request, res: Response) => {
    const state = getPhaseBState(getTenantId());
    res.json({ conversations: state.conversations });
  });

  router.get('/inbox/conversations/:id/messages', (req: Request, res: Response) => {
    const state = getPhaseBState(getTenantId());
    const messages = state.messages.filter((m) => m.conversationId === req.params.id);
    res.json({ messages });
  });

  router.post('/inbox/webhooks/inbound', (req: Request, res: Response) => {
    res.json(ingestSendqonInboundWebhook(getTenantId(), req.body));
  });

  router.post('/inbox/webhooks/status', (req: Request, res: Response) => {
    const updated = updateSendqonMessageStatus(
      getTenantId(),
      String(req.body?.providerMessageId || ''),
      req.body?.status || 'DELIVERED',
      req.body?.failureReason
    );
    res.json({ updated });
  });

  router.post('/inbox/conversations/:id/reply', (req: Request, res: Response) => {
    try {
      res.status(201).json({
        message: sendInboxReply(getTenantId(), req.params.id, {
          body: String(req.body?.body || ''),
          staffId: getActor(req),
          isMarketing: Boolean(req.body?.isMarketing),
          mediaUrl: req.body?.mediaUrl,
        }),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Reply failed' });
    }
  });

  // ---- A4 / D4: Secure Gift Cards ----
  router.post('/gift-cards-v2/issue', (req: Request, res: Response) => {
    try {
      const body = { ...(req.body || {}) };
      if (!body.expiresAt) {
        const v = resolveAdminSettings(getRequestScope()?.db?.adminSettings || null);
        if (v.giftCardExpiryPolicy === 'EXPIRES_MONTHS') {
          const d = new Date();
          d.setMonth(d.getMonth() + Math.max(1, Math.min(60, Math.round(Number(v.giftCardExpiryMonths) || 12))));
          body.expiresAt = d.toISOString();
        }
      }
      res.status(201).json(issueSecureGiftCard(getTenantId(), { ...body, actor: getActor(req) }));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gift card issue failed' });
    }
  });

  router.post('/public/gift-cards/balance', (req: Request, res: Response) => {
    try {
      res.json(checkGiftCardBalance(getTenantId(), String(req.body?.code || ''), String(req.body?.pin || '')));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Balance check failed' });
    }
  });

  router.post('/gift-cards-v2/redeem', (req: Request, res: Response) => {
    try {
      res.json(redeemSecureGiftCard(getTenantId(), { ...req.body, actor: getActor(req) }));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gift card redeem failed' });
    }
  });

  router.patch('/gift-cards-v2/:code/status', (req: Request, res: Response) => {
    try {
      res.json(setGiftCardStatus(getTenantId(), req.params.code, req.body?.status || 'FROZEN'));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Gift card not found' });
    }
  });

  return router;
}
