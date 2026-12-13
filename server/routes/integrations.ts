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
import { encryptByocSecret, isVaultPersistentKeyConfigured } from '../../src/lib/crypto-vault.ts';
import { requireRoles, type AuthedRequest } from '../../src/middleware/auth.ts';
import type { AggregatorPlatform, BranchIntegrationConfig } from '../../src/types/rektrs.ts';
import {
  resolveIntegrationSecret,
  sanitizeIntegrationForClient,
  SUPPORTED_INTEGRATION_PROVIDERS,
  testBranchIntegrationConnection,
} from '../services/adapters.ts';
import { computeHmacSha256Hex, validateOutboundHttpUrl, verifyHmacSha256Signature } from '../services/security.ts';
import { getRequestScope, withTenantLock } from '../context.ts';
import type { RektrsDatabase } from '../seed.ts';

export interface IntegrationsRouterDeps {
  loadTenantForWebhook: (tenantId: string) => Promise<RektrsDatabase | null>;
  persistTenantAfterWebhook: (tenantId: string, state: RektrsDatabase, reason: string) => Promise<void>;
  refreshTenantIntegrationsCache: (tenantId: string) => Promise<StoredBranchIntegrationRow[]>;
  getPublicContext: () => unknown;
}

export function createIntegrationsRouter(deps: IntegrationsRouterDeps): Router {
  const router = Router();
  const adminOnly = requireRoles('OWNER', 'MANAGER', 'PLATFORM_ADMIN');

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

  return router;
}
