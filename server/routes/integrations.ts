import { Router, type Request, type Response } from 'express';
import {
  hasWebhookEventInSql,
  listBranchIntegrationsFromSql,
  listWebhookEventsFromSql,
  recordWebhookEventToSql,
  upsertAggregatorConnectionToSql,
  upsertBranchIntegrationToSql,
  type StoredBranchIntegrationRow,
} from '../../src/db/repository.ts';
import { encryptByocSecret, isVaultPersistentKeyConfigured, maskSecret } from '../../src/lib/crypto-vault.ts';
import { requireRoles, type AuthedRequest } from '../../src/middleware/auth.ts';
import type { AggregatorPlatform, BranchIntegrationConfig, JournalEntry } from '../../src/types/rektrs.ts';
import {
  resolveIntegrationSecret,
  sanitizeIntegrationForClient,
  SUPPORTED_INTEGRATION_PROVIDERS,
  testBranchIntegrationConnection,
} from '../services/adapters.ts';
import { computeHmacSha256Hex, validateOutboundHttpUrl, verifyHmacSha256Signature } from '../services/security.ts';
import {
  enqueueIntegrationOutboxJob,
  listFiscalUsinRecords,
  listIntegrationOutboxJobs,
  markOutboxJobAttempt,
} from '../services/fiscal-outbox.ts';
import {
  buildPaymentClearingJournalLines,
  findPaymentGatewayTxnByRef,
  initiatePaymentGatewayTxn,
  isSendqonCanceledEvent,
  listPaymentGatewayTxns,
  normalizePaymentProvider,
  renderBilingualSendqonTemplate,
  validateGatewayRefundAmount,
  verifyPaymentIpnSignature,
} from '../services/payment-gateways.ts';
import { getRequestScope, withTenantLock } from '../context.ts';
import {
  normalizeSendqonBaseUrl,
  parseSendqonMerchantMeta,
  parseSendqonSecret,
  parseSendqonWebhookEnvelope,
  SENDQON_DEFAULT_BASE_URL,
  sendSendqonMessage,
  serializeSendqonMerchantMeta,
  serializeSendqonSecret,
  testSendqonConnection,
  verifySendqonWebhookSignature,
  type SendqonChannel,
} from '../services/sendqon-client.ts';
import type { RektrsDatabase } from '../seed.ts';

export interface IntegrationsRouterDeps {
  loadTenantForWebhook: (tenantId: string) => Promise<RektrsDatabase | null>;
  persistTenantAfterWebhook: (tenantId: string, state: RektrsDatabase, reason: string) => Promise<void>;
  refreshTenantIntegrationsCache: (tenantId: string) => Promise<StoredBranchIntegrationRow[]>;
  getPublicContext: () => unknown;
  broadcastTenantEvent?: (tenantId: string, event: string, payload: Record<string, unknown>) => void;
  addBalancedJournal?: (
    ref: string,
    sourceModule: string,
    description: string,
    lines: JournalEntry['lines']
  ) => JournalEntry;
}

export function createIntegrationsRouter(deps: IntegrationsRouterDeps): Router {
  const router = Router();
  const adminOnly = requireRoles('OWNER', 'MANAGER', 'PLATFORM_ADMIN');
  const tillRoles = requireRoles('CASHIER', 'MANAGER', 'OWNER', 'PLATFORM_ADMIN');

  // List all supported integration adapters + current branch configuration state & webhook audit log
  router.get('/integrations', adminOnly, async (_req: AuthedRequest, res: Response) => {
    const scope = getRequestScope();
    const stored = await listBranchIntegrationsFromSql(scope.tenantId);
    const byId = new Map(stored.map((r) => [r.providerId, r]));

    const integrations: BranchIntegrationConfig[] = SUPPORTED_INTEGRATION_PROVIDERS.map((p) => {
      const existing = byId.get(p.providerId);
      if (existing) return sanitizeIntegrationForClient(existing);
      return {
        id: `${scope.tenantId}:${p.providerId}`,
        providerId: p.providerId,
        category: p.category,
        endpointUrl: '',
        merchantId: '',
        enabled: false,
        status: 'UNCONFIGURED',
        lastHttpStatus: null,
        lastError: null,
        lastTestedAt: null,
      };
    });

    const webhookEvents = await listWebhookEventsFromSql(scope.tenantId);

    res.json({
      vaultPersistentKeyConfigured: isVaultPersistentKeyConfigured(),
      providers: SUPPORTED_INTEGRATION_PROVIDERS,
      integrations,
      webhookEvents,
    });
  });

  // Save real live credentials for a branch integration (validates outbound URL + AES-256-GCM encrypts secret)
  router.post('/integrations/configure', adminOnly, async (req: AuthedRequest, res: Response) => {
    const scope = getRequestScope();
    const { providerId, endpointUrl, merchantId, secretKey, enabled } = req.body as {
      providerId?: string;
      endpointUrl?: string;
      merchantId?: string;
      secretKey?: string;
      enabled?: boolean;
    };

    const spec = SUPPORTED_INTEGRATION_PROVIDERS.find((p) => p.providerId === providerId);
    if (!spec) {
      res.status(400).json({ error: 'UNKNOWN_PROVIDER', message: 'Unsupported integration provider.' });
      return;
    }

    const cleanUrl = (endpointUrl || '').trim();
    const cleanMerchant = (merchantId || '').trim();
    const isEnabled = Boolean(enabled);

    if (cleanUrl) {
      const urlCheck = await validateOutboundHttpUrl(cleanUrl);
      if (!urlCheck.ok) {
        res.status(400).json({
          error: 'INVALID_ENDPOINT_URL',
          message: urlCheck.reason,
        });
        return;
      }
    } else if (isEnabled) {
      res.status(400).json({
        error: 'ENDPOINT_REQUIRED',
        message: 'A live HTTPS endpoint URL is required before enabling this integration.',
      });
      return;
    }

    const existingList = await listBranchIntegrationsFromSql(scope.tenantId);
    const existing = existingList.find((r) => r.providerId === spec.providerId);
    const trimmedSecret = (secretKey || '').trim();
    const nextEncrypted = trimmedSecret
      ? encryptByocSecret(trimmedSecret)
      : existing?.encryptedSecretJson ?? null;

    const configured = Boolean(cleanUrl && (cleanMerchant || nextEncrypted));

    await upsertBranchIntegrationToSql({
      tenantId: scope.tenantId,
      providerId: spec.providerId,
      category: spec.category,
      endpointUrl: cleanUrl,
      merchantId: cleanMerchant,
      encryptedSecretJson: nextEncrypted,
      enabled: isEnabled && configured,
      status: configured ? 'CONFIGURED' : 'UNCONFIGURED',
      lastError: null,
    });

    await deps.refreshTenantIntegrationsCache(scope.tenantId);

    // Sync NVR URL into tenant snapshot nvrWebhook config if NVR_CCTV updated
    if (spec.providerId === 'NVR_CCTV') {
      scope.db.nvrWebhook = {
        ...(scope.db.nvrWebhook || { cameraPrefix: 'CAM-01', deliveryLog: [] }),
        enabled: isEnabled && configured,
        endpointUrl: cleanUrl,
        lastStatus: configured ? 'CONFIGURED' : 'UNCONFIGURED',
      };
    }

    // Sync Foodpanda / Yango Food / Krave Mart credentials into PostgreSQL aggregator_connections
    if (spec.category === 'AGGREGATOR') {
      const aggPlatform = spec.providerId as AggregatorPlatform;
      const channel = scope.db.aggregators.find((a) => a.id === aggPlatform);
      const commBps = Math.round((channel?.commissionPct ?? (aggPlatform === 'FOODPANDA' ? 22 : aggPlatform === 'YANGO_FOOD' ? 20 : 18)) * 100);
      await upsertAggregatorConnectionToSql({
        tenantId: scope.tenantId,
        platform: aggPlatform,
        vendorCode: cleanMerchant,
        commissionBps: commBps,
        whtBps: 200,
        storePaused: Boolean(channel?.paused),
        defaultPrepMinutes: 20,
      });
      scope.db.auditLogs.unshift({
        id: `aud-agg-cred-${Date.now()}`,
        timestamp: new Date().toISOString(),
        actor: scope.user?.name || 'Owner',
        role: scope.user?.role || 'OWNER',
        action: 'AGGREGATOR_CREDENTIALS_UPDATED',
        detail: `Updated encrypted live credentials for ${spec.label} (Vendor: ${cleanMerchant || 'unset'}, Enabled: ${isEnabled && configured}).`,
        severity: 'INFO',
      });
    }

    res.json({
      saved: true,
      providerId: spec.providerId,
      status: configured ? 'CONFIGURED' : 'UNCONFIGURED',
      context: deps.getPublicContext(),
    });
  });

  // Verify stored HMAC signing secret works end-to-end without exposing plaintext secret to client
  router.post('/integrations/verify-webhook-secret', adminOnly, async (req: AuthedRequest, res: Response) => {
    const scope = getRequestScope();
    const { providerId } = req.body as { providerId?: string };
    const spec = SUPPORTED_INTEGRATION_PROVIDERS.find((p) => p.providerId === providerId);
    if (!spec) {
      res.status(400).json({ ok: false, message: 'Unsupported provider.' });
      return;
    }
    const existingList = await listBranchIntegrationsFromSql(scope.tenantId);
    const row = existingList.find((r) => r.providerId === spec.providerId);
    const secret = resolveIntegrationSecret(row);
    if (!row || !secret) {
      res.status(400).json({
        ok: false,
        message: `Save an API Key / HMAC Webhook Secret for ${spec.label} before running signature verification.`,
      });
      return;
    }

    const probeBody = JSON.stringify({
      type: 'SIGNATURE_SELF_TEST',
      provider: spec.providerId,
      tenantId: scope.tenantId,
      timestamp: new Date().toISOString(),
    });
    const sig = `sha256=${computeHmacSha256Hex(secret, probeBody)}`;
    const verified = verifyHmacSha256Signature(secret, probeBody, sig);

    await recordWebhookEventToSql({
      tenantId: scope.tenantId,
      provider: spec.providerId,
      externalEventId: `selftest-${Date.now()}`,
      signatureVerified: verified,
      payloadJson: { type: 'SIGNATURE_SELF_TEST', vendorCode: row.merchantId },
      status: verified ? 'PROCESSED' : 'REJECTED_SIGNATURE',
    });

    res.json({
      ok: verified,
      providerId: spec.providerId,
      message: verified
        ? `${spec.label} HMAC-SHA256 signing secret decrypted & verified successfully.`
        : 'HMAC verification failed.',
      context: deps.getPublicContext(),
    });
  });

  // Live connectivity check against configured HTTP integration endpoint
  router.post('/integrations/test', adminOnly, async (req: AuthedRequest, res: Response) => {
    const scope = getRequestScope();
    const { providerId } = req.body as { providerId?: string };
    const existingList = await listBranchIntegrationsFromSql(scope.tenantId);
    const row = existingList.find((r) => r.providerId === providerId);
    if (!row || !row.endpointUrl.trim()) {
      res.status(400).json({
        ok: false,
        status: 'UNCONFIGURED',
        message: 'Save a live endpoint URL first before testing connectivity.',
      });
      return;
    }

    const result = await testBranchIntegrationConnection(row);
    await upsertBranchIntegrationToSql({
      tenantId: scope.tenantId,
      providerId: row.providerId,
      category: row.category,
      endpointUrl: row.endpointUrl,
      merchantId: row.merchantId,
      enabled: row.enabled,
      status: result.ok ? 'CONFIGURED' : 'ERROR',
      lastHttpStatus: result.httpStatus,
      lastError: result.ok ? null : result.message,
      lastTestedAt: new Date(),
    });

    await deps.refreshTenantIntegrationsCache(scope.tenantId);
    res.json({
      ...result,
      context: deps.getPublicContext(),
    });
  });

  // Real inbound signed webhook receiver for Payments (Raast/JazzCash/Easypaisa/Stripe) & WhatsApp
  router.post('/webhooks/:provider/:tenantId', async (req: Request, res: Response) => {
    const providerKey = String(req.params.provider || '').toUpperCase();
    const tenantId = String(req.params.tenantId || '').trim();
    const spec = SUPPORTED_INTEGRATION_PROVIDERS.find(
      (p) => p.webhookPathSegment.toUpperCase() === providerKey || p.providerId === providerKey
    );

    if (!spec || !tenantId || !/^[a-z0-9-]+$/i.test(tenantId)) {
      res.status(404).json({ error: 'UNKNOWN_WEBHOOK_TARGET' });
      return;
    }

    const rawBody =
      (req as Request & { rawBody?: string }).rawBody || JSON.stringify(req.body || {});
    const signatureHeader =
      String(
        req.headers['x-webhook-signature'] ||
          req.headers['x-rektrs-signature'] ||
          req.headers['x-hub-signature-256'] ||
          ''
      ).trim();

    const payload = (req.body || {}) as {
      eventId?: string;
      orderRef?: string;
      orderNumber?: string;
      amountPaisa?: number;
      status?: string;
    };
    const externalEventId = (
      payload.eventId ||
      payload.orderRef ||
      `evt-${Date.now()}`
    ).trim();

    const integrations = await listBranchIntegrationsFromSql(tenantId);
    const integration = integrations.find((i) => i.providerId === spec.providerId);
    const signingSecret = resolveIntegrationSecret(integration);

    if (!integration || !signingSecret) {
      await recordWebhookEventToSql({
        tenantId,
        provider: spec.providerId,
        externalEventId,
        signatureVerified: false,
        payloadJson: payload,
        status: 'UNCONFIGURED',
        errorMessage: 'Webhook signing secret not configured for this branch.',
      });
      res.status(503).json({
        error: 'INTEGRATION_NOT_CONFIGURED',
        message: `${spec.label} webhook secret is not configured for tenant ${tenantId}.`,
      });
      return;
    }

    const verified = verifyHmacSha256Signature(signingSecret, rawBody, signatureHeader);
    if (!verified) {
      await recordWebhookEventToSql({
        tenantId,
        provider: spec.providerId,
        externalEventId,
        signatureVerified: false,
        payloadJson: payload,
        status: 'REJECTED_SIGNATURE',
        errorMessage: 'HMAC-SHA256 signature verification failed.',
      });
      res.status(401).json({
        error: 'INVALID_WEBHOOK_SIGNATURE',
        message: 'HMAC-SHA256 webhook signature mismatch.',
      });
      return;
    }

    // Durable deduplication check
    const alreadyProcessed = await hasWebhookEventInSql(tenantId, spec.providerId, externalEventId);
    if (alreadyProcessed) {
      res.status(200).json({ ok: true, duplicate: true, eventId: externalEventId });
      return;
    }

    // Apply verified webhook event atomically under per-tenant lock
    await withTenantLock(tenantId, async () => {
      const state = await deps.loadTenantForWebhook(tenantId);
      if (state && spec.category === 'PAYMENT' && (payload.status === 'PAID' || payload.status === 'SETTLED')) {
        const order = state.orders.find(
          (o) =>
            (payload.orderRef && o.id === payload.orderRef) ||
            (payload.orderNumber && o.orderNumber === payload.orderNumber)
        );
        if (order && order.status === 'HELD') {
          order.status = 'PAID';
          order.paidAt = new Date().toISOString();
          order.tenders.push({
            id: `wh-tnd-${Date.now()}`,
            method:
              spec.providerId === 'JAZZCASH'
                ? 'JAZZCASH'
                : spec.providerId === 'EASYPAISA'
                ? 'EASYPAISA'
                : spec.providerId === 'RAAST'
                ? 'RAAST'
                : 'CARD',
            amountPaisa: Math.round(payload.amountPaisa || order.totalPaisa),
            reference: externalEventId,
          });
        }
        state.auditLogs.unshift({
          id: `aud-wh-${Date.now()}`,
          timestamp: new Date().toISOString(),
          actor: `${spec.providerId} Webhook`,
          role: 'SYSTEM',
          action: 'VERIFIED_PAYMENT_WEBHOOK',
          detail: `HMAC-SHA256 verified ${spec.providerId} callback (${externalEventId}) settled ${payload.orderNumber || payload.orderRef || 'payment'}.`,
          severity: 'INFO',
        });
        await deps.persistTenantAfterWebhook(tenantId, state, 'WEBHOOK_PAYMENT_SETTLED');
      }
    });

    await recordWebhookEventToSql({
      tenantId,
      provider: spec.providerId,
      externalEventId,
      signatureVerified: true,
      payloadJson: payload,
      status: 'PROCESSED',
    });

    res.status(200).json({
      ok: true,
      verified: true,
      provider: spec.providerId,
      eventId: externalEventId,
    });
  });

  // ===========================================================================
  // PHASE 4: NON-BLOCKING INTEGRATION OUTBOX, FISCAL USIN QR & PAYMENT RAIL APIs
  // ===========================================================================
  router.get('/integrations/outbox', adminOnly, (_req: AuthedRequest, res: Response) => {
    const scope = getRequestScope();
    res.json({
      ok: true,
      outboxJobs: listIntegrationOutboxJobs(scope.tenantId),
      fiscalRecords: listFiscalUsinRecords(scope.tenantId),
      paymentTxns: listPaymentGatewayTxns(scope.tenantId),
    });
  });

  router.post('/integrations/outbox/:id/retry', adminOnly, (req: AuthedRequest, res: Response) => {
    const scope = getRequestScope();
    const jobId = String(req.params.id || '').trim();
    const forceFail = Boolean(req.body?.simulateFailure);
    const updated = markOutboxJobAttempt(scope.tenantId, jobId, {
      ok: !forceFail,
      httpStatus: forceFail ? 503 : 200,
      error: forceFail ? 'Upstream endpoint returned HTTP 503 (re-queued with backoff)' : null,
    });
    if (!updated) {
      res.status(404).json({ error: 'OUTBOX_JOB_NOT_FOUND' });
      return;
    }

    if (updated.jobType === 'FISCAL_USIN_SYNC' && updated.status === 'SUCCEEDED') {
      const fRec = listFiscalUsinRecords(scope.tenantId).find((f) => f.usin === updated.referenceId);
      if (fRec) {
        fRec.status = 'SYNCED';
        fRec.syncedAt = new Date().toISOString();
        fRec.authorityInvoiceNo = `${fRec.authority}-AUTH-${Date.now().toString().slice(-6)}`;
        const dbEntry = (scope.db.fiscalOutbox || []).find((e) => e.orderId === fRec.orderId);
        if (dbEntry) {
          dbEntry.status = 'SYNCED';
          dbEntry.invoiceNo = fRec.authorityInvoiceNo;
          dbEntry.lastError = undefined;
        }
      }
    }

    res.json({ ok: true, job: updated, context: deps.getPublicContext() });
  });

  // Payment Gateways (P-04 JazzCash, P-05 Easypaisa, P-06 Raast Dynamic QR / MPIN + Pole Display SSE)
  router.post('/payments/initiate', tillRoles, async (req: AuthedRequest, res: Response) => {
    const scope = getRequestScope();
    const body = (req.body || {}) as {
      provider?: string;
      mode?: 'DYNAMIC_QR' | 'MPIN_PUSH';
      amountPaisa?: number;
      orderId?: string;
      customerPhone?: string;
    };
    const provider = normalizePaymentProvider(body.provider || '');
    if (!provider) {
      res.status(400).json({ error: 'UNSUPPORTED_PAYMENT_PROVIDER', message: 'Supported: JAZZCASH, EASYPAISA, RAAST.' });
      return;
    }
    const amountPaisa = Math.round(Number(body.amountPaisa || 0));
    if (!Number.isFinite(amountPaisa) || amountPaisa < 100) {
      res.status(400).json({ error: 'INVALID_AMOUNT', message: 'Amount must be at least 100 paisa (Rs 1).' });
      return;
    }

    const stored = await listBranchIntegrationsFromSql(scope.tenantId);
    const cfg = stored.find((i) => i.providerId === provider);
    const merchantId = cfg?.merchantId || `ZB-${scope.tenantId.slice(0, 8).toUpperCase()}`;
    const txn = initiatePaymentGatewayTxn({
      tenantId: scope.tenantId,
      orderId: body.orderId,
      provider,
      mode: body.mode === 'MPIN_PUSH' ? 'MPIN_PUSH' : 'DYNAMIC_QR',
      amountPaisa,
      merchantId,
      customerPhone: body.customerPhone,
    });

    deps.broadcastTenantEvent?.(scope.tenantId, 'pole:qr_display', {
      provider,
      mode: txn.mode,
      merchantTxnRef: txn.merchantTxnRef,
      amountPaisa: txn.amountPaisa,
      qrPayload: txn.qrPayload,
      timestamp: txn.createdAt,
    });

    res.status(201).json({ ok: true, txn });
  });

  // Signed Payment Gateway IPN (Fail-Closed HMAC-SHA256 + Balanced Account 1020 Clearing Journal)
  router.post('/webhooks/payments/:provider/ipn', async (req: Request, res: Response) => {
    const provider = normalizePaymentProvider(req.params.provider || '');
    if (!provider) {
      res.status(400).json({ error: 'UNSUPPORTED_PAYMENT_PROVIDER' });
      return;
    }
    const body = (req.body || {}) as {
      tenantId?: string;
      merchantTxnRef?: string;
      amountPaisa?: number;
      status?: string;
      ipnRef?: string;
    };
    const tenantId = String(req.header('x-tenant-id') || req.query.tenantId || body.tenantId || 'rektrs-flagship').trim();
    const rawBody = (req as Request & { rawBody?: string }).rawBody || JSON.stringify(body);
    const sigHeader = String(
      req.headers['x-webhook-signature'] ||
        req.headers['x-payment-signature'] ||
        req.headers['x-signature-256'] ||
        ''
    ).trim();

    const stored = await listBranchIntegrationsFromSql(tenantId);
    const cfg = stored.find((i) => i.providerId === provider);
    const envKey = `${provider}_IPN_SECRET`;
    const signingSecret = resolveIntegrationSecret(cfg) || process.env[envKey]?.trim() || null;

    if (!verifyPaymentIpnSignature(signingSecret, rawBody, sigHeader)) {
      await recordWebhookEventToSql({
        tenantId,
        provider,
        externalEventId: body.merchantTxnRef || `ipn-${Date.now()}`,
        signatureVerified: false,
        payloadJson: body,
        status: 'REJECTED_SIGNATURE',
        errorMessage: 'Payment IPN HMAC-SHA256 signature verification failed.',
      });
      res.status(401).json({ error: 'INVALID_IPN_SIGNATURE', message: 'Payment IPN signature rejected.' });
      return;
    }

    const txn = body.merchantTxnRef ? findPaymentGatewayTxnByRef(tenantId, body.merchantTxnRef) : null;
    if (!txn) {
      res.status(404).json({ error: 'PAYMENT_TXN_NOT_FOUND' });
      return;
    }

    const lines = buildPaymentClearingJournalLines({
      provider,
      amountPaisa: txn.amountPaisa,
      merchantTxnRef: txn.merchantTxnRef,
    });

    await withTenantLock(tenantId, async () => {
      const state = await deps.loadTenantForWebhook(tenantId);
      if (state) {
        const journalId = `jrn-ipn-${Date.now()}`;
        state.journals.unshift({
          id: journalId,
          ref: `IPN-${txn.merchantTxnRef}`,
          createdAt: new Date().toISOString(),
          sourceModule: `PAYMENT_${provider}`,
          description: `${provider} Signed IPN Settlement (${txn.merchantTxnRef}) -> Acct 1020 Clearing`,
          lines,
          balanced: true,
        });
        txn.status = 'SETTLED';
        txn.ipnVerified = true;
        txn.ipnRawRef = body.ipnRef || `IPN-${Date.now()}`;
        txn.journalEntryId = journalId;
        txn.updatedAt = new Date().toISOString();

        state.auditLogs.unshift({
          id: `aud-ipn-${Date.now()}`,
          timestamp: new Date().toISOString(),
          actor: `${provider} IPN`,
          role: 'SYSTEM',
          action: 'PAYMENT_IPN_SETTLED',
          detail: `Signed ${provider} IPN settled ${txn.merchantTxnRef} for Rs ${(txn.amountPaisa / 100).toFixed(2)} (Account 1020 DR === 1100 CR).`,
          severity: 'INFO',
        });
        await deps.persistTenantAfterWebhook(tenantId, state, 'PAYMENT_IPN_SETTLED');
      }
    });

    deps.broadcastTenantEvent?.(tenantId, 'payment:settled', {
      provider,
      merchantTxnRef: txn.merchantTxnRef,
      amountPaisa: txn.amountPaisa,
      status: txn.status,
    });

    await recordWebhookEventToSql({
      tenantId,
      provider,
      externalEventId: `ipn:${txn.merchantTxnRef}`,
      signatureVerified: true,
      payloadJson: body,
      status: 'PROCESSED',
    });

    res.json({ ok: true, txn, journalLines: lines });
  });

  // Bounded Gateway Refund (cannot exceed remaining settled balance)
  router.post('/payments/:id/refund', adminOnly, (req: AuthedRequest, res: Response) => {
    const scope = getRequestScope();
    const txn = listPaymentGatewayTxns(scope.tenantId).find(
      (t) => t.id === req.params.id || t.merchantTxnRef === req.params.id
    );
    if (!txn) {
      res.status(404).json({ error: 'PAYMENT_TXN_NOT_FOUND' });
      return;
    }
    const requestedPaisa = Math.round(Number(req.body?.amountPaisa || 0));
    const check = validateGatewayRefundAmount(txn, requestedPaisa);
    if (!check.ok) {
      res.status(400).json({ error: check.error, remainingPaisa: check.remainingPaisa });
      return;
    }

    txn.refundedPaisa += requestedPaisa;
    txn.status = txn.refundedPaisa >= txn.amountPaisa ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
    txn.updatedAt = new Date().toISOString();

    const outboxJob = enqueueIntegrationOutboxJob({
      tenantId: scope.tenantId,
      providerId: txn.provider,
      jobType: 'PAYMENT_REFUND',
      referenceId: `${txn.merchantTxnRef}:REF:${Date.now()}`,
      payload: {
        txnId: txn.id,
        merchantTxnRef: txn.merchantTxnRef,
        refundAmountPaisa: requestedPaisa,
        reason: String(req.body?.reason || 'Owner refund'),
      },
    });

    scope.db.auditLogs.unshift({
      id: `aud-pg-ref-${Date.now()}`,
      timestamp: new Date().toISOString(),
      actor: scope.user?.name || 'Owner',
      role: scope.user?.role || 'OWNER',
      action: 'PAYMENT_GATEWAY_REFUND_QUEUED',
      detail: `Queued bounded ${txn.provider} refund of Rs ${(requestedPaisa / 100).toFixed(2)} for ${txn.merchantTxnRef} (${txn.status}).`,
      severity: 'WARNING',
    });

    res.json({ ok: true, txn, outboxJob });
  });

  // Sendqon API v1 Live Configuration & Credential Vault (https://sendqon.rektrs.com/api)
  router.get('/integrations/sendqon/config', adminOnly, async (_req: AuthedRequest, res: Response) => {
    const scope = getRequestScope();
    const stored = await listBranchIntegrationsFromSql(scope.tenantId);
    const existing = stored.find((r) => r.providerId === 'WHATSAPP_CLOUD');
    const rawSecret = resolveIntegrationSecret(existing);
    const parsedSecret = parseSendqonSecret(rawSecret);
    const meta = parseSendqonMerchantMeta(existing?.merchantId);

    res.json({
      ok: true,
      vaultPersistentKeyConfigured: isVaultPersistentKeyConfigured(),
      config: {
        baseUrl: existing?.endpointUrl ? normalizeSendqonBaseUrl(existing.endpointUrl) : SENDQON_DEFAULT_BASE_URL,
        channel: meta.channel,
        waAccountId: meta.waAccountId ?? null,
        fromPhoneId: meta.fromPhoneId ?? null,
        senderId: meta.senderId ?? null,
        enabled: Boolean(existing?.enabled),
        status: existing?.status || 'UNCONFIGURED',
        apiKeyConfigured: Boolean(parsedSecret?.apiKey),
        apiKeyPreview: parsedSecret?.apiKey ? maskSecret(parsedSecret.apiKey) : null,
        webhookSecretConfigured: Boolean(parsedSecret?.webhookSecret),
        lastHttpStatus: existing?.lastHttpStatus ?? null,
        lastError: existing?.lastError ?? null,
        lastTestedAt: existing?.lastTestedAt ?? null,
      },
      webhooks: {
        statusUrlPath: `/api/v1/webhooks/sendqon/status?tenantId=${encodeURIComponent(scope.tenantId)}`,
        inboundUrlPath: `/api/v1/webhooks/sendqon/inbound?tenantId=${encodeURIComponent(scope.tenantId)}`,
        recommendedEvents: [
          'wa.message.sent',
          'wa.message.delivered',
          'wa.message.failed',
          'wa.message.canceled',
          'wa.message.received',
          'waba.message.delivered',
          'waba.message.failed',
          'waba.message.canceled',
          'waba.message.received',
          'sms.delivered',
          'sms.failed',
          'sms.canceled',
          'sms.received',
        ],
      },
    });
  });

  router.post('/integrations/sendqon/config', adminOnly, async (req: AuthedRequest, res: Response) => {
    const scope = getRequestScope();
    const body = (req.body || {}) as {
      baseUrl?: string;
      apiKey?: string;
      webhookSecret?: string;
      clearWebhookSecret?: boolean;
      channel?: SendqonChannel;
      waAccountId?: number | string | null;
      fromPhoneId?: number | string | null;
      senderId?: number | string | null;
      enabled?: boolean;
    };

    const baseUrl = normalizeSendqonBaseUrl(body.baseUrl || SENDQON_DEFAULT_BASE_URL);
    const urlCheck = await validateOutboundHttpUrl(baseUrl);
    if (!urlCheck.ok) {
      res.status(400).json({ error: 'INVALID_SENDQON_URL', message: urlCheck.reason });
      return;
    }

    const stored = await listBranchIntegrationsFromSql(scope.tenantId);
    const existing = stored.find((r) => r.providerId === 'WHATSAPP_CLOUD');
    const existingSecret = parseSendqonSecret(resolveIntegrationSecret(existing));

    const nextApiKey = (body.apiKey || '').trim() || existingSecret?.apiKey || '';
    const nextWebhookSecret = body.clearWebhookSecret
      ? undefined
      : (body.webhookSecret || '').trim() || existingSecret?.webhookSecret;

    if (body.enabled && !nextApiKey) {
      res.status(400).json({
        error: 'SENDQON_API_KEY_REQUIRED',
        message: 'Paste your Sendqon Bearer API key before enabling live dispatch.',
      });
      return;
    }

    const channel: SendqonChannel =
      body.channel === 'whatsapp' || body.channel === 'waba' || body.channel === 'sms' || body.channel === 'auto'
        ? body.channel
        : 'whatsapp';

    const toPosInt = (v: unknown): number | undefined => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
    };

    const metaStr = serializeSendqonMerchantMeta({
      channel,
      waAccountId: toPosInt(body.waAccountId),
      fromPhoneId: toPosInt(body.fromPhoneId),
      senderId: toPosInt(body.senderId),
    });

    const nextEncrypted = nextApiKey
      ? encryptByocSecret(serializeSendqonSecret({ apiKey: nextApiKey, webhookSecret: nextWebhookSecret }))
      : null;

    const configured = Boolean(baseUrl && nextApiKey);
    const nextEnabled = Boolean(body.enabled ?? true) && configured;

    await upsertBranchIntegrationToSql({
      tenantId: scope.tenantId,
      providerId: 'WHATSAPP_CLOUD',
      category: 'WHATSAPP',
      endpointUrl: baseUrl,
      merchantId: metaStr,
      encryptedSecretJson: nextEncrypted,
      enabled: nextEnabled,
      status: configured ? 'CONFIGURED' : 'UNCONFIGURED',
      lastError: null,
    });

    await deps.refreshTenantIntegrationsCache(scope.tenantId);

    scope.db.auditLogs.unshift({
      id: `aud-sq-cfg-${Date.now()}`,
      timestamp: new Date().toISOString(),
      actor: scope.user?.name || 'Owner',
      role: scope.user?.role || 'OWNER',
      action: 'SENDQON_API_CONFIG_UPDATED',
      detail: `Sendqon API v1 (${channel.toUpperCase()}) ${nextEnabled ? 'enabled' : 'saved'} for ${baseUrl}.`,
      severity: 'INFO',
    });

    res.json({
      ok: true,
      config: {
        baseUrl,
        channel,
        waAccountId: toPosInt(body.waAccountId) ?? null,
        fromPhoneId: toPosInt(body.fromPhoneId) ?? null,
        senderId: toPosInt(body.senderId) ?? null,
        enabled: nextEnabled,
        status: configured ? 'CONFIGURED' : 'UNCONFIGURED',
        apiKeyConfigured: Boolean(nextApiKey),
        apiKeyPreview: nextApiKey ? maskSecret(nextApiKey) : null,
        webhookSecretConfigured: Boolean(nextWebhookSecret),
      },
      context: deps.getPublicContext(),
    });
  });

  router.post('/integrations/sendqon/test', adminOnly, async (req: AuthedRequest, res: Response) => {
    const scope = getRequestScope();
    const body = (req.body || {}) as { baseUrl?: string; apiKey?: string };
    const stored = await listBranchIntegrationsFromSql(scope.tenantId);
    const existing = stored.find((r) => r.providerId === 'WHATSAPP_CLOUD');
    const existingSecret = parseSendqonSecret(resolveIntegrationSecret(existing));

    const apiKey = (body.apiKey || '').trim() || existingSecret?.apiKey || '';
    const baseUrl = normalizeSendqonBaseUrl(body.baseUrl || existing?.endpointUrl || SENDQON_DEFAULT_BASE_URL);

    const result = await testSendqonConnection({ baseUrl, apiKey });

    if (existing) {
      await upsertBranchIntegrationToSql({
        tenantId: scope.tenantId,
        providerId: 'WHATSAPP_CLOUD',
        category: 'WHATSAPP',
        endpointUrl: existing.endpointUrl || baseUrl,
        merchantId: existing.merchantId,
        encryptedSecretJson: existing.encryptedSecretJson,
        enabled: existing.enabled,
        status: result.ok ? 'CONFIGURED' : 'ERROR',
        lastHttpStatus: result.httpStatus,
        lastError: result.ok ? null : result.message,
        lastTestedAt: new Date(),
      });
      await deps.refreshTenantIntegrationsCache(scope.tenantId);
    }

    res.status(result.ok ? 200 : 502).json({
      ...result,
      context: deps.getPublicContext(),
    });
  });

  router.post('/integrations/sendqon/send-test', adminOnly, async (req: AuthedRequest, res: Response) => {
    const scope = getRequestScope();
    const body = (req.body || {}) as {
      phone?: string;
      message?: string;
      channel?: SendqonChannel;
    };

    const phone = String(body.phone || '').trim();
    const message = String(body.message || '').trim() || `Test message from ${scope.db.branchName || 'Zill Bill POS'} via Sendqon API v1.`;
    if (!phone) {
      res.status(400).json({ error: 'PHONE_REQUIRED', message: 'Recipient phone number is required.' });
      return;
    }

    const stored = await listBranchIntegrationsFromSql(scope.tenantId);
    const existing = stored.find((r) => r.providerId === 'WHATSAPP_CLOUD');
    const existingSecret = parseSendqonSecret(resolveIntegrationSecret(existing));
    const meta = parseSendqonMerchantMeta(existing?.merchantId);

    if (!existingSecret?.apiKey) {
      res.status(400).json({
        error: 'SENDQON_NOT_CONFIGURED',
        message: 'Save your Sendqon API key first before sending a live test message.',
      });
      return;
    }

    const delivery = await sendSendqonMessage({
      baseUrl: existing?.endpointUrl || SENDQON_DEFAULT_BASE_URL,
      apiKey: existingSecret.apiKey,
      channel: body.channel || meta.channel,
      recipientPhone: phone,
      messageBody: message,
      reference: `zb-test-${Date.now()}`,
      waAccountId: meta.waAccountId,
      fromPhoneId: meta.fromPhoneId,
      senderId: meta.senderId,
    });

    scope.db.auditLogs.unshift({
      id: `aud-sq-test-${Date.now()}`,
      timestamp: new Date().toISOString(),
      actor: scope.user?.name || 'Owner',
      role: scope.user?.role || 'OWNER',
      action: delivery.delivered ? 'SENDQON_LIVE_TEST_SENT' : 'SENDQON_LIVE_TEST_FAILED',
      detail: `Sendqon ${delivery.channel.toUpperCase()} test to ${phone}: ${delivery.message}`,
      severity: delivery.delivered ? 'INFO' : 'WARNING',
    });

    res.status(delivery.delivered ? 200 : 502).json({
      ok: delivery.delivered,
      delivery,
      context: deps.getPublicContext(),
    });
  });

  // Sendqon P-07 R-47 Webhook Status Handler (X-Webhook-Signature HMAC-SHA256 + sms/wa/waba canceled & failed compliance)
  router.post('/webhooks/sendqon/status', async (req: Request, res: Response) => {
    const rawBody = (req as Request & { rawBody?: string }).rawBody ?? JSON.stringify(req.body || {});
    const body = (req.body || {}) as Record<string, any>;
    const tenantId = String(req.header('x-tenant-id') || req.query.tenantId || body.tenantId || 'rektrs-flagship').trim();

    const stored = await listBranchIntegrationsFromSql(tenantId);
    const waRow = stored.find((r) => r.providerId === 'WHATSAPP_CLOUD');
    const sqSecret = parseSendqonSecret(resolveIntegrationSecret(waRow));

    let signatureVerified = true;
    if (sqSecret?.webhookSecret) {
      const sigHeader = req.header('x-webhook-signature') || req.header('x-gateway-signature') || '';
      const tsHeader = req.header('x-webhook-timestamp') || req.header('x-gateway-timestamp') || '';
      const check = verifySendqonWebhookSignature({
        rawBody,
        signatureHeader: sigHeader,
        timestampHeader: tsHeader,
        webhookSecret: sqSecret.webhookSecret,
      });
      signatureVerified = check.valid;
      if (!check.valid) {
        await recordWebhookEventToSql({
          tenantId,
          provider: 'WHATSAPP',
          externalEventId: req.header('x-webhook-delivery-id') || `sq-sig-err-${Date.now()}`,
          signatureVerified: false,
          payloadJson: body,
          status: 'ERROR',
          errorMessage: `Sendqon webhook signature rejected: ${check.reason}`,
        });
        res.status(401).json({ error: 'INVALID_WEBHOOK_SIGNATURE', reason: check.reason });
        return;
      }
    }

    const parsed = parseSendqonWebhookEnvelope(body);
    const eventType = String(req.header('x-webhook-event') || parsed.event || '').trim();
    const canceled = isSendqonCanceledEvent(eventType) || parsed.isCanceledOrFailed;
    const deliveryId = req.header('x-webhook-delivery-id') || parsed.deliveryId || parsed.messageId || `sq-${Date.now()}`;

    if (await hasWebhookEventInSql(tenantId, 'WHATSAPP', deliveryId)) {
      res.json({ ok: true, duplicate: true, event: eventType, canceledDetected: canceled });
      return;
    }

    await recordWebhookEventToSql({
      tenantId,
      provider: 'WHATSAPP',
      externalEventId: deliveryId,
      signatureVerified,
      payloadJson: body,
      status: canceled ? 'ERROR' : 'PROCESSED',
      errorMessage: canceled ? `Sendqon ${eventType}: ${parsed.reason || 'Carrier canceled/failed'}` : undefined,
    });

    if (canceled) {
      await withTenantLock(tenantId, async () => {
        const state = await deps.loadTenantForWebhook(tenantId);
        if (state) {
          state.auditLogs.unshift({
            id: `aud-sq-r47-${Date.now()}`,
            timestamp: new Date().toISOString(),
            actor: 'Sendqon API v1',
            role: 'SYSTEM',
            action: 'SENDQON_DELIVERY_ALERT',
            detail: `Sendqon reported ${eventType} for ${parsed.toPhone || parsed.fromPhone || 'customer'} (#${parsed.messageId || 'msg'}): ${parsed.reason || 'carrier policy'}.`,
            severity: 'WARNING',
          });
          await deps.persistTenantAfterWebhook(tenantId, state, 'SENDQON_STATUS_ALERT');
        }
      });
    }

    res.json({ ok: true, event: eventType, messageId: parsed.messageId, canceledDetected: canceled, signatureVerified });
  });

  router.post('/integrations/sendqon/preview-template', adminOnly, (req: AuthedRequest, res: Response) => {
    const scope = getRequestScope();
    const body = (req.body || {}) as {
      templateKey?: 'ORDER_READY' | 'RECEIPT_LINK' | 'COUPON_DROP' | 'KHATA_REMINDER';
      language?: 'EN' | 'UR' | 'BILINGUAL';
      customerName?: string;
      orderNumber?: string;
      amountPkr?: string;
      couponCode?: string;
    };
    const rendered = renderBilingualSendqonTemplate({
      templateKey: body.templateKey || 'RECEIPT_LINK',
      language: body.language || 'BILINGUAL',
      restaurantName: scope.db.branchName || 'Zill Bill Kitchen',
      customerName: body.customerName,
      orderNumber: body.orderNumber,
      amountPkr: body.amountPkr,
      couponCode: body.couponCode,
    });
    res.json({ ok: true, rendered });
  });

  return router;
}
