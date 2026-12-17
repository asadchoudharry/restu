import { Router, type Request, type Response } from 'express';
import { getRequestScopeOrNull } from '../context.ts';
import {
  allocatePaymentToInvoice,
  configurePaymentProvider,
  configureSendqonDunning,
  createBillingInvoice,
  createProviderPaymentIntent,
  decideBankSlipReview,
  evaluateBillingOpsPosContinuity,
  getTenantBillingOperationsState,
  migrateTenantBillingCurrency,
  PROVIDER_CAPABILITY_REGISTRY,
  publishRegionalPricebookVersion,
  recordPaymentRefundOrChargeback,
  releaseUsageReservation,
  reserveMeteredUsage,
  commitUsageReservation,
  runAutomatedDunningForInvoice,
  setWalletCreditLimit,
  submitBankSlipReview,
  topupUsageWallet,
  verifyAndProcessProviderWebhook,
  verifyRegionalPricebookEligibility,
  verifyWalletLedgerConservation,
  type ExternalPaymentProvider,
  type SupportedBillingCurrency,
  type UsageMeterKey,
} from '../services/billing-operations-engine.ts';

function resolveSessionContext(req: Request): {
  tenantId: string;
  actorId: string;
  isSuperAdmin: boolean;
  isAdmin: boolean;
} {
  const scope = getRequestScopeOrNull();
  const sessionUser = (req as unknown as { sessionUser?: { id?: string; email?: string; role?: string; tenantId?: string } }).sessionUser;
  const user = scope?.user || sessionUser;
  const tenantId = user ? scope?.tenantId || sessionUser?.tenantId || '' : '';
  const role = String(user?.role || '').toUpperCase();
  const isSuperAdmin = role === 'PLATFORM_ADMIN' || role === 'SUPER_ADMIN' || role === 'MASTER_ADMIN';
  const isAdmin = isSuperAdmin || role === 'OWNER' || role === 'MANAGER';
  const actorId = user?.email || user?.id || 'session_user';
  return { tenantId, actorId, isSuperAdmin, isAdmin };
}

function sendTypedError(res: Response, err: unknown) {
  const e = err as Error & { statusCode?: number; code?: string; details?: unknown };
  return res.status(e.statusCode || 400).json({
    ok: false,
    code: e.code || 'BILLING_OPS_ERROR',
    error: e.message || 'Request failed.',
    details: e.details,
  });
}

export function createBillingOperationsRouter(): Router {
  const router = Router();

  router.get('/overview', (req, res) => {
    const { tenantId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_ROLE_REQUIRED' });
    const state = getTenantBillingOperationsState(tenantId);
    const continuity = evaluateBillingOpsPosContinuity(tenantId);
    const conservation = verifyWalletLedgerConservation(tenantId, state.currencyProfile.activeCurrency);
    return res.json({
      ok: true,
      state,
      continuity,
      conservation,
      providerCapabilities: PROVIDER_CAPABILITY_REGISTRY,
    });
  });

  router.put('/pricebooks', (req, res) => {
    const { tenantId, actorId, isSuperAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const pricebook = publishRegionalPricebookVersion(tenantId, {
        currency: String(req.body?.currency || '') as SupportedBillingCurrency,
        eligibleCountries: Array.isArray(req.body?.eligibleCountries) ? req.body.eligibleCountries : undefined,
        starterMonthlyMinor: Number(req.body?.starterMonthlyMinor),
        growthMonthlyMinor: Number(req.body?.growthMonthlyMinor),
        proMonthlyMinor: Number(req.body?.proMonthlyMinor),
        extraBranchMinor: Number(req.body?.extraBranchMinor),
        franchiseOutletMinor: Number(req.body?.franchiseOutletMinor),
        franchiseHqMinor: Number(req.body?.franchiseHqMinor),
        meterRatesMinor: req.body?.meterRatesMinor,
        actorId,
        isSuperAdmin,
      });
      return res.json({ ok: true, pricebook });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/currency/eligibility', (req, res) => {
    const { tenantId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_ROLE_REQUIRED' });
    const result = verifyRegionalPricebookEligibility(tenantId, {
      billingCountry: String(req.body?.billingCountry || ''),
      legalEntityId: String(req.body?.legalEntityId || ''),
      requestedCurrency: String(req.body?.requestedCurrency || '') as SupportedBillingCurrency,
    });
    return res.json({ ok: true, ...result });
  });

  router.post('/currency/migrate', (req, res) => {
    const { tenantId, actorId, isSuperAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const profile = migrateTenantBillingCurrency(tenantId, {
        targetCurrency: String(req.body?.targetCurrency || '') as SupportedBillingCurrency,
        billingCountry: String(req.body?.billingCountry || ''),
        legalEntityId: String(req.body?.legalEntityId || ''),
        evidenceRef: String(req.body?.evidenceRef || ''),
        actorId,
        isSuperAdmin,
      });
      return res.json({ ok: true, profile });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/wallet/topup', (req, res) => {
    const { tenantId, actorId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_REQUIRED' });
    try {
      const result = topupUsageWallet(tenantId, {
        currency: (req.body?.currency || 'PKR') as SupportedBillingCurrency,
        amountMinor: Number(req.body?.amountMinor),
        idempotencyKey: String(req.body?.idempotencyKey || `topup_${Date.now()}`),
        referenceType: String(req.body?.referenceType || 'MANUAL_TOPUP'),
        referenceId: String(req.body?.referenceId || `ref_${Date.now()}`),
        actorId,
        note: req.body?.note ? String(req.body.note) : undefined,
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.put('/wallet/credit-limit', (req, res) => {
    const { tenantId, isSuperAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const wallet = setWalletCreditLimit(tenantId, {
        currency: (req.body?.currency || 'PKR') as SupportedBillingCurrency,
        creditLimitMinor: Number(req.body?.creditLimitMinor),
        isSuperAdmin,
      });
      return res.json({ ok: true, wallet });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/usage/reserve', (req, res) => {
    const { tenantId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_ROLE_REQUIRED' });
    try {
      const result = reserveMeteredUsage(tenantId, {
        meterKey: String(req.body?.meterKey || '') as UsageMeterKey,
        quantity: Number(req.body?.quantity),
        idempotencyKey: String(req.body?.idempotencyKey || ''),
        currency: req.body?.currency as SupportedBillingCurrency | undefined,
        ttlSeconds: req.body?.ttlSeconds ? Number(req.body.ttlSeconds) : undefined,
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/usage/:reservationId/commit', (req, res) => {
    const { tenantId, isAdmin, actorId } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_ROLE_REQUIRED' });
    try {
      const result = commitUsageReservation(tenantId, {
        reservationId: req.params.reservationId,
        actualQuantity: req.body?.actualQuantity !== undefined ? Number(req.body.actualQuantity) : undefined,
        branchId: req.body?.branchId ? String(req.body.branchId) : null,
        providerChannel: req.body?.providerChannel ? String(req.body.providerChannel) : null,
        actorId,
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/usage/:reservationId/release', (req, res) => {
    const { tenantId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_ROLE_REQUIRED' });
    try {
      const result = releaseUsageReservation(tenantId, req.params.reservationId);
      return res.json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/invoices', (req, res) => {
    const { tenantId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_REQUIRED' });
    try {
      const invoice = createBillingInvoice(tenantId, {
        lines: Array.isArray(req.body?.lines) ? req.body.lines : [],
        currency: req.body?.currency as SupportedBillingCurrency | undefined,
        dueDays: req.body?.dueDays ? Number(req.body.dueDays) : undefined,
        fiscalPluginCode: req.body?.fiscalPluginCode ? String(req.body.fiscalPluginCode) : null,
        taxRateBps: req.body?.taxRateBps ? Number(req.body.taxRateBps) : undefined,
      });
      return res.json({ ok: true, invoice });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/payments/intent', (req, res) => {
    const { tenantId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_REQUIRED' });
    try {
      const result = createProviderPaymentIntent(tenantId, {
        provider: String(req.body?.provider || '') as ExternalPaymentProvider,
        amountMinor: Number(req.body?.amountMinor),
        currency: (req.body?.currency || 'PKR') as SupportedBillingCurrency,
        idempotencyKey: String(req.body?.idempotencyKey || `pi_${Date.now()}`),
        invoiceId: req.body?.invoiceId ? String(req.body.invoiceId) : null,
        topupWallet: Boolean(req.body?.topupWallet),
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/payments/allocate', (req, res) => {
    const { tenantId, actorId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_REQUIRED' });
    try {
      const result = allocatePaymentToInvoice(tenantId, {
        paymentId: String(req.body?.paymentId || ''),
        invoiceId: String(req.body?.invoiceId || ''),
        amountMinor: Number(req.body?.amountMinor),
        actorId,
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/payments/:paymentId/reverse', (req, res) => {
    const { tenantId, actorId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_REQUIRED' });
    try {
      const result = recordPaymentRefundOrChargeback(tenantId, {
        paymentId: req.params.paymentId,
        kind: req.body?.kind === 'CHARGEBACK' ? 'CHARGEBACK' : 'REFUND',
        amountMinor: Number(req.body?.amountMinor),
        idempotencyKey: String(req.body?.idempotencyKey || `rev_${Date.now()}`),
        actorId,
        reason: req.body?.reason ? String(req.body.reason) : undefined,
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/bank-slips', (req, res) => {
    const { tenantId, isAdmin, actorId } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_ROLE_REQUIRED' });
    try {
      const result = submitBankSlipReview(tenantId, {
        invoiceId: String(req.body?.invoiceId || ''),
        claimedAmountMinor: Number(req.body?.claimedAmountMinor),
        bankReference: String(req.body?.bankReference || ''),
        privateStorageKey: String(req.body?.privateStorageKey || ''),
        receiptSha256: String(req.body?.receiptSha256 || ''),
        idempotencyKey: String(req.body?.idempotencyKey || `slip_${Date.now()}`),
        submittedBy: actorId,
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/bank-slips/:slipId/decision', (req, res) => {
    const { tenantId, actorId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const result = decideBankSlipReview(tenantId, {
        slipId: req.params.slipId,
        decision: req.body?.decision === 'APPROVE' ? 'APPROVE' : 'REJECT',
        expectedVersion: Number(req.body?.expectedVersion),
        actorId,
        isAdmin,
        note: req.body?.note ? String(req.body.note) : undefined,
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.put('/providers/:provider', (req, res) => {
    const { tenantId, actorId, isSuperAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const config = configurePaymentProvider(tenantId, {
        provider: String(req.params.provider || '').toUpperCase() as ExternalPaymentProvider,
        enabled: Boolean(req.body?.enabled),
        environment: req.body?.environment === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX',
        merchantId: req.body?.merchantId ?? undefined,
        apiKey: req.body?.apiKey ?? undefined,
        webhookSecret: req.body?.webhookSecret ?? undefined,
        endpointUrl: req.body?.endpointUrl ?? undefined,
        actorId,
        isSuperAdmin,
      });
      return res.json({ ok: true, config });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/webhooks/:provider', (req, res) => {
    const { tenantId } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const rawPayload = JSON.stringify(req.body || {});
      const signatureHex = String(
        req.headers['x-billing-signature'] ||
          req.headers['stripe-signature'] ||
          req.headers['x-payfast-signature'] ||
          req.headers['x-paytabs-signature'] ||
          ''
      );
      const result = verifyAndProcessProviderWebhook(tenantId, {
        provider: String(req.params.provider || '').toUpperCase() as ExternalPaymentProvider,
        providerEventId: String(req.body?.providerEventId || ''),
        eventType: req.body?.eventType,
        paymentId: String(req.body?.paymentId || ''),
        providerPaymentRef: req.body?.providerPaymentRef ? String(req.body.providerPaymentRef) : undefined,
        amountMinor: req.body?.amountMinor !== undefined ? Number(req.body.amountMinor) : undefined,
        rawPayload,
        signatureHex,
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.put('/dunning/sendqon', (req, res) => {
    const { tenantId, actorId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    try {
      const config = configureSendqonDunning(tenantId, {
        enabled: Boolean(req.body?.enabled),
        baseUrl: req.body?.baseUrl ? String(req.body.baseUrl) : undefined,
        channel: req.body?.channel === 'sms' ? 'sms' : 'whatsapp',
        apiKeyConfigured: req.body?.apiKeyConfigured !== undefined ? Boolean(req.body.apiKeyConfigured) : undefined,
        recipientPhone: req.body?.recipientPhone ? String(req.body.recipientPhone) : null,
        actorId,
        isAdmin,
      });
      return res.json({ ok: true, config });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  router.post('/dunning/run', (req, res) => {
    const { tenantId, isAdmin } = resolveSessionContext(req);
    if (!tenantId) return res.status(401).json({ ok: false, error: 'AUTHENTICATION_REQUIRED' });
    if (!isAdmin) return res.status(403).json({ ok: false, error: 'ADMIN_REQUIRED' });
    try {
      const result = runAutomatedDunningForInvoice(tenantId, {
        invoiceId: String(req.body?.invoiceId || ''),
        daysOverdue: Number(req.body?.daysOverdue ?? 1),
        idempotencyKey: String(req.body?.idempotencyKey || `dun_${Date.now()}`),
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return sendTypedError(res, err);
    }
  });

  return router;
}
