import express from 'express';
import {
  buildDefaultAggregatorMappings,
  detectExternalRiderDelivery,
  dispatchAggregatorCallback,
  normalizeAggregatorPlatform,
  parseAggregatorPayoutCsv,
  reconcileAggregatorPayout,
  type DeliveryHeroDispatchPayload,
  type RawPayoutRow,
} from '../services/aggregator-hub.ts';
import {
  recordWebhookEventToSql,
  saveAggregatorPayoutBatchToSql,
  upsertAggregatorItemMappingToSql,
  upsertAggregatorOrderToSql,
} from '../../src/db/repository.ts';
import crypto from 'crypto';
import { verifyHmacSha256Signature } from '../services/security.ts';
import {
  acquireFoodpandaOAuthToken,
  buildFoodpandaCatalogPushPayload,
  buildOpeningHoursSyncPayload,
  listAggregatorCatalogSyncLogs,
  parseFoodpandaMenuImportCallback,
  recordAggregatorCatalogSync,
} from '../services/foodpanda-auth.ts';
import { enqueueIntegrationOutboxJob } from '../services/fiscal-outbox.ts';
import { decryptByocSecret } from '../../src/lib/crypto-vault.ts';
import { requireRoles, type AuthedRequest } from '../../src/middleware/auth.ts';
import { resolveAdminSettings } from '../services/admin-settings.ts';
import type { RektrsDatabase } from '../seed.ts';
import type {
  AggregatorItemMapping,
  AggregatorOrderMeta,
  AggregatorPayoutBatch,
  AggregatorPlatform,
  JournalEntry,
  ModuleId,
  Order,
  OrderChannel,
  OrderItem,
  TenderLine,
} from '../../src/types/rektrs.ts';
import type { StoredBranchIntegrationRow } from '../../src/db/repository.ts';

export interface AggregatorHubRouterDeps {
  getDb: () => RektrsDatabase;
  getActiveTenantId: () => string;
  getCurrentUser: () => { id: string; name: string; role: string } | null;
  getPublicContext: () => unknown;
  isModuleActive: (id: ModuleId) => boolean;
  saveDb: (reason?: string) => void;
  addAudit: (actor: string, role: string, action: string, detail: string, severity?: 'INFO' | 'WARNING' | 'CRITICAL') => void;
  addBalancedJournal: (ref: string, sourceModule: string, description: string, lines: JournalEntry['lines']) => JournalEntry;
  computeDualTax: (
    taxablePaisa: number,
    tenders: Array<Pick<TenderLine, 'method' | 'amountPaisa'>>,
    praActive: boolean,
    zatcaActive: boolean
  ) => { taxPaisa: number; taxRateLabel: string };
  resolveFiscalStamp: (seqLabel: string | number) => {
    fiscalInvoiceNo?: string;
    fiscalProvider?: string;
    fiscalModuleId?: ModuleId;
  };
  enqueueFiscalSync: (order: Order, moduleId?: ModuleId) => void;
  depleteOrderInventory: (items: OrderItem[], channel: OrderChannel, orderNumber: string, isOfflineReplay?: boolean) => string[];
  restoreOrderInventory: (items: OrderItem[], channel: OrderChannel, orderNumber: string) => void;
  broadcastTenantEvent: (tenantId: string, event: string, payload: Record<string, unknown>) => void;
  getTenantIntegrations: (tenantId: string) => StoredBranchIntegrationRow[];
  loadTenantForWebhook: (tenantId: string) => Promise<RektrsDatabase | null>;
  persistTenantAfterWebhook: (tenantId: string, state: RektrsDatabase, reason: string) => Promise<void>;
}

function getPlatformBrandName(platform: AggregatorPlatform): string {
  if (platform === 'FOODPANDA') return 'Foodpanda';
  if (platform === 'YANGO_FOOD') return 'Yango Food';
  return 'Krave Mart';
}

/**
 * Commission fallback when an aggregator channel record is missing: the
 * owner-set admin-settings rate (Foodpanda rate for Foodpanda, default rate
 * otherwise) when set (> 0), else the previous static platform defaults.
 */
function fallbackCommissionPct(db: RektrsDatabase, platform: AggregatorPlatform): number {
  const v = resolveAdminSettings(db.adminSettings || null);
  const ownerPct = Number(platform === 'FOODPANDA' ? v.foodpandaCommissionPct : v.aggregatorDefaultCommissionPct) || 0;
  if (ownerPct > 0) return ownerPct;
  return platform === 'FOODPANDA' ? 22 : platform === 'YANGO_FOOD' ? 20 : 18;
}

function getPlatformChannelKey(platform: AggregatorPlatform): 'FOODPANDA' | 'YANGO' | 'KRAVE_MART' {
  if (platform === 'YANGO_FOOD') return 'YANGO';
  if (platform === 'KRAVE_MART') return 'KRAVE_MART';
  return 'FOODPANDA';
}

function ensureMappingsInitialized(db: RektrsDatabase): AggregatorItemMapping[] {
  if (!db.aggregatorItemMappings || db.aggregatorItemMappings.length === 0) {
    db.aggregatorItemMappings = buildDefaultAggregatorMappings(db.catalog);
  }
  return db.aggregatorItemMappings;
}

function resolveAggregatorCredentialSecret(
  platform: AggregatorPlatform,
  integrations: StoredBranchIntegrationRow[]
): string | null {
  const stored = integrations.find((r) => r.providerId.toUpperCase() === platform);
  if (stored?.encryptedSecretJson) {
    try {
      const decrypted = decryptByocSecret(stored.encryptedSecretJson);
      if (decrypted) return decrypted;
    } catch {
      // fall through to env fallback
    }
  }
  const envFallback =
    platform === 'FOODPANDA'
      ? process.env.FOODPANDA_WEBHOOK_SECRET
      : platform === 'YANGO_FOOD'
      ? process.env.YANGO_FOOD_WEBHOOK_SECRET
      : process.env.KRAVE_MART_WEBHOOK_SECRET;
  return envFallback?.trim() || null;
}

function constantTimeTokenMatch(expected: string, provided: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Verifies Foodpanda / Delivery Hero HS512 JWT signed with the tenant's webhook secret.
 * Validates header.alg === 'HS512', constant-time HMAC-SHA512 signature, and optional `exp` claim.
 */
export function verifyHs512Jwt(token: string, secret: string): { valid: boolean; payload?: Record<string, unknown> } {
  const parts = token.split('.');
  if (parts.length !== 3) return { valid: false };
  const [headerB64, payloadB64, sigB64] = parts;
  try {
    const pad = (s: string) => s + (s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4)));
    const headerJson = Buffer.from(pad(headerB64).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    const header = JSON.parse(headerJson) as { alg?: string };
    if (header.alg !== 'HS512') return { valid: false };

    const expectedSig = crypto
      .createHmac('sha512', secret)
      .update(`${headerB64}.${payloadB64}`)
      .digest('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');

    const a = Buffer.from(sigB64);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { valid: false };
    }

    const payloadJson = Buffer.from(pad(payloadB64).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    const payload = JSON.parse(payloadJson) as Record<string, unknown>;
    if (typeof payload.exp === 'number' && payload.exp < Math.floor(Date.now() / 1000)) {
      return { valid: false };
    }
    return { valid: true, payload };
  } catch {
    return { valid: false };
  }
}

export function verifyAggregatorInboundAuth(
  req: AuthedRequest,
  rawBody: string,
  secret: string | null
): { ok: boolean; verified: boolean; reason?: string } {
  // Authenticated internal POS Owner/Manager triggering simulation or test dispatch
  if (req.sessionUser) {
    if (
      req.sessionUser.role === 'OWNER' ||
      req.sessionUser.role === 'MANAGER' ||
      req.sessionUser.role === 'PLATFORM_ADMIN'
    ) {
      return { ok: true, verified: true };
    }
    return { ok: false, verified: false, reason: 'FORBIDDEN_ROLE' };
  }

  // Fail closed when no webhook secret is configured for this tenant/platform
  if (!secret) {
    if (process.env.NODE_ENV !== 'production' && process.env.ALLOW_UNSIGNED_DEV_WEBHOOKS === 'true') {
      return { ok: true, verified: false };
    }
    return { ok: false, verified: false, reason: 'WEBHOOK_SECRET_NOT_CONFIGURED' };
  }

  const sigHeader = String(
    req.header('x-signature-256') ||
      req.header('x-foodpanda-signature') ||
      req.header('x-yango-signature') ||
      req.header('x-aggregator-signature') ||
      ''
  ).trim();
  if (sigHeader && verifyHmacSha256Signature(secret, rawBody, sigHeader)) {
    return { ok: true, verified: true };
  }

  const authHeader = String(req.header('authorization') || '').trim();
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    // 1. Foodpanda / Delivery Hero HS512 JWT verification
    if (token.split('.').length === 3 && verifyHs512Jwt(token, secret).valid) {
      return { ok: true, verified: true };
    }
    // 2. Direct shared bearer secret fallback (Yango / Krave Mart)
    if (constantTimeTokenMatch(secret, token)) {
      return { ok: true, verified: true };
    }
  }

  return { ok: false, verified: false, reason: 'INVALID_WEBHOOK_SIGNATURE' };
}

export function createAggregatorHubRouter(deps: AggregatorHubRouterDeps) {
  const router = express.Router();

  // ===========================================================================
  // 1. INBOUND DISPATCH WEBHOOK (Delivery Hero / Foodpanda / Yango / Krave Mart)
  //    POST /api/v1/webhooks/aggregators/:platform/dispatch
  // ===========================================================================
  router.post('/webhooks/aggregators/:platform/dispatch', async (req: AuthedRequest, res) => {
    const platform = normalizeAggregatorPlatform(req.params.platform);
    if (!platform) {
      res.status(400).json({ error: 'UNSUPPORTED_PLATFORM', message: 'Supported platforms: foodpanda, yango_food, krave_mart.' });
      return;
    }

    const body = (req.body || {}) as DeliveryHeroDispatchPayload & { tenantId?: string };
    const tenantId =
      req.sessionUser?.tenantId ||
      String(req.header('x-tenant-id') || req.query.tenantId || body.tenantId || deps.getActiveTenantId() || 'rektrs-flagship');

    const db = req.sessionUser ? deps.getDb() : await deps.loadTenantForWebhook(tenantId);
    if (!db) {
      res.status(404).json({ error: 'TENANT_NOT_FOUND' });
      return;
    }

    // Verify HMAC-SHA256 / Bearer token if webhook secret is configured for external requests
    const branchSecret = resolveAggregatorCredentialSecret(platform, deps.getTenantIntegrations(tenantId));
    const rawPayload = (req as AuthedRequest & { rawBody?: string | Buffer }).rawBody;
    const rawBodyStr = typeof rawPayload === 'string' ? rawPayload : rawPayload ? rawPayload.toString('utf8') : JSON.stringify(body);
    const authCheck = verifyAggregatorInboundAuth(req, rawBodyStr, branchSecret);
    const signatureVerified = authCheck.verified;
    if (!authCheck.ok) {
      await recordWebhookEventToSql({
        tenantId,
        provider: platform,
        externalEventId: String(body.code || body.token || `dispatch-${Date.now()}`),
        signatureVerified: false,
        payloadJson: body,
        status: 'REJECTED_SIGNATURE',
        errorMessage: 'Webhook HMAC-SHA256 signature or Bearer credential mismatch.',
      });
      res.status(401).json({ error: 'INVALID_WEBHOOK_SIGNATURE', message: 'Webhook signature verification failed.' });
      return;
    }

    const aggregatorOrderId = String(
      body.code || body.token || `${platform.slice(0, 2)}-${Date.now().toString().slice(-6)}`
    ).trim();
    const shortPickupCode = String(
      body.shortCode || `#${aggregatorOrderId.replace(/[^0-9A-Za-z]/g, '').slice(-4).toUpperCase() || Math.floor(1000 + Math.random() * 9000)}`
    );

    // Idempotency check on (tenant_id, platform, aggregator_order_id)
    const existingOrder = db.orders.find(
      (o) =>
        o.aggregatorMeta?.platform === platform &&
        o.aggregatorMeta.aggregatorOrderId === aggregatorOrderId
    );
    if (existingOrder) {
      await recordWebhookEventToSql({
        tenantId,
        provider: platform,
        externalEventId: `${platform}:${aggregatorOrderId}`,
        signatureVerified,
        payloadJson: body,
        status: 'DUPLICATE',
      });
      res.status(200).json({
        ok: true,
        duplicate: true,
        orderId: existingOrder.id,
        aggregatorOrderId,
        shortPickupCode: existingOrder.aggregatorMeta?.shortPickupCode,
        context: req.sessionUser ? deps.getPublicContext() : undefined,
      });
      return;
    }

    const aggChannel = db.aggregators.find((a) => a.id === platform) || {
      id: platform,
      name: getPlatformBrandName(platform),
      commissionPct: fallbackCommissionPct(db, platform),
      paused: false,
      ordersToday: 0,
      salesPaisa: 0,
    };

    const callbackUrls = body.callbackUrls || {};

    // Check store paused -> auto-call orderRejectedUrl
    if (aggChannel.paused) {
      const rejectAttempt = await dispatchAggregatorCallback({
        eventType: 'ORDER_REJECTED',
        targetUrl: callbackUrls.orderRejectedUrl,
        bearerToken: branchSecret || undefined,
        body: {
          status: 'order_rejected',
          reason: 'VENDOR_CLOSED',
          message: `${aggChannel.name} store is temporarily paused on Rektrs POS.`,
          rejectedAt: new Date().toISOString(),
        },
      });
      deps.addAudit(
        aggChannel.name,
        'SYSTEM',
        'AGGREGATOR_ORDER_REJECTED',
        `Auto-rejected ${platform} ${aggregatorOrderId} (VENDOR_CLOSED — store paused).`,
        'WARNING'
      );
      await recordWebhookEventToSql({
        tenantId,
        provider: platform,
        externalEventId: `${platform}:${aggregatorOrderId}`,
        signatureVerified,
        payloadJson: body,
        status: 'PROCESSED',
        errorMessage: 'REJECTED: VENDOR_CLOSED',
      });
      if (req.sessionUser) deps.saveDb('AGGREGATOR_ORDER_REJECTED');
      else await deps.persistTenantAfterWebhook(tenantId, db, 'AGGREGATOR_ORDER_REJECTED');

      res.status(200).json({
        ok: true,
        accepted: false,
        rejectReason: 'VENDOR_CLOSED',
        aggregatorOrderId,
        callbackAttempt: rejectAttempt,
        context: req.sessionUser ? deps.getPublicContext() : undefined,
      });
      return;
    }

    const mappings = ensureMappingsInitialized(db);
    const channelPriceKey = getPlatformChannelKey(platform);
    const incomingProducts =
      Array.isArray(body.products) && body.products.length > 0
        ? body.products
        : [
            {
              remoteCode: mappings.find((m) => m.platform === platform)?.externalSku || db.catalog[0]?.id,
              name: db.catalog[0]?.name || 'Zinger Burger',
              quantity: 2,
            },
          ];

    const mappedItems: OrderItem[] = [];
    let aggregatorSubtotalPaisa = 0;
    let posBaseSubtotalPaisa = 0;
    const unavailableNames: string[] = [];

    const seq = db.nextOrderSeq++;
    const nowIso = new Date().toISOString();

    for (let idx = 0; idx < incomingProducts.length; idx++) {
      const prod = incomingProducts[idx];
      const sku = String(prod.remoteCode || prod.sku || '').trim();
      const mapping = mappings.find(
        (m) =>
          m.platform === platform &&
          (m.externalSku.toLowerCase() === sku.toLowerCase() || m.internalItemId === sku)
      );
      const cat =
        (mapping ? db.catalog.find((c) => c.id === mapping.internalItemId) : undefined) ||
        db.catalog.find((c) => c.id === sku || c.barcode === sku) ||
        db.catalog.find((c) => prod.name && c.name.toLowerCase().includes(prod.name.toLowerCase())) ||
        db.catalog.find((c) => !c.soldOut86) ||
        db.catalog[0];

      if (!cat) continue;
      if (cat.soldOut86 || (mapping && !mapping.isAvailable)) {
        unavailableNames.push(cat.name);
        continue;
      }

      const qty = Math.max(1, Number(prod.quantity || 1));
      const explicitUnitPaisa =
        typeof prod.unitPricePaisa === 'number'
          ? Math.round(prod.unitPricePaisa)
          : prod.unitPrice !== undefined
          ? Math.round(Number(prod.unitPrice) * 100)
          : null;

      // Separate Aggregator Gross Price from POS Dine-In Base Menu Price
      const aggregatorUnitPricePaisa =
        explicitUnitPaisa && explicitUnitPaisa > 0
          ? explicitUnitPaisa
          : mapping?.aggregatorGrossPricePaisa ||
            cat.channelPrices?.[channelPriceKey] ||
            Math.round((cat.pricePaisa * 1.2) / 500) * 500;

      const modifiers = (prod.selectedToppings || []).map((top, tIdx) => {
        const modPrice =
          typeof top.pricePaisa === 'number'
            ? Math.round(top.pricePaisa)
            : top.price !== undefined
            ? Math.round(Number(top.price) * 100)
            : 0;
        return {
          groupId: 'mg-agg-topping',
          optionId: top.remoteCode || `top-${tIdx}`,
          label: top.name || 'Add-on',
          badgeColor: 'amber' as const,
          pricePaisa: modPrice,
        };
      });

      const modTotalPerUnit = modifiers.reduce((s, m) => s + m.pricePaisa, 0);
      aggregatorSubtotalPaisa += (aggregatorUnitPricePaisa + modTotalPerUnit) * qty;
      posBaseSubtotalPaisa += (cat.pricePaisa + modTotalPerUnit) * qty;

      mappedItems.push({
        lineId: `agg-l-${seq}-${idx + 1}`,
        itemId: cat.id,
        name: cat.name,
        urduName: cat.urduName,
        station: cat.station,
        prepMinutes: cat.prepMinutes,
        qty,
        unitPricePaisa: aggregatorUnitPricePaisa,
        discountPaisa: 0,
        note: prod.comment || undefined,
        modifiers,
      });
    }

    // Reject if any requested item is 86'd -> auto-call orderRejectedUrl
    if (unavailableNames.length > 0 || mappedItems.length === 0) {
      const rejectAttempt = await dispatchAggregatorCallback({
        eventType: 'ORDER_REJECTED',
        targetUrl: callbackUrls.orderRejectedUrl,
        bearerToken: branchSecret || undefined,
        body: {
          status: 'order_rejected',
          reason: 'ITEMS_UNAVAILABLE',
          unavailableItems: unavailableNames,
          rejectedAt: nowIso,
        },
      });
      deps.addAudit(
        aggChannel.name,
        'SYSTEM',
        'AGGREGATOR_ORDER_REJECTED',
        `Auto-rejected ${platform} ${aggregatorOrderId} (ITEMS_UNAVAILABLE: ${unavailableNames.join(', ') || 'No mapped items'}).`,
        'WARNING'
      );
      if (req.sessionUser) deps.saveDb('AGGREGATOR_ORDER_REJECTED');
      else await deps.persistTenantAfterWebhook(tenantId, db, 'AGGREGATOR_ORDER_REJECTED');

      res.status(200).json({
        ok: true,
        accepted: false,
        rejectReason: 'ITEMS_UNAVAILABLE',
        unavailableItems: unavailableNames,
        aggregatorOrderId,
        callbackAttempt: rejectAttempt,
        context: req.sessionUser ? deps.getPublicContext() : undefined,
      });
      return;
    }

    // Rule 1: External Rider Only detection (bypasses in-house Rider Dispatch & Float completely)
    const riderDetection = detectExternalRiderDelivery(body);
    const { taxPaisa, taxRateLabel } = deps.computeDualTax(
      aggregatorSubtotalPaisa,
      [{ method: 'AGGREGATOR_RECEIVABLE', amountPaisa: aggregatorSubtotalPaisa }],
      deps.isModuleActive('P-01') || deps.isModuleActive('P-02') || deps.isModuleActive('P-03'),
      deps.isModuleActive('P-09')
    );

    // Honor explicit grandTotal from aggregator if provided, otherwise subtotal + tax
    const explicitGrandTotalPaisa =
      typeof body.price?.grandTotalPaisa === 'number' && body.price.grandTotalPaisa > 0
        ? Math.round(body.price.grandTotalPaisa)
        : body.price?.grandTotal !== undefined && Number(body.price.grandTotal) > 0
        ? Math.round(Number(body.price.grandTotal) * 100)
        : null;

    const totalPaisa = explicitGrandTotalPaisa ?? aggregatorSubtotalPaisa + taxPaisa;
    const revenueCreditPaisa = Math.max(0, totalPaisa - taxPaisa);
    const expectedCommissionPaisa = Math.round((totalPaisa * aggChannel.commissionPct) / 100);
    const prepMinutes = Number(body.prepMinutes) || Math.max(15, ...mappedItems.map((i) => i.prepMinutes || 15));
    const fiscal = deps.resolveFiscalStamp(seq);

    // Outbound Status Worker: Auto-call orderAcceptedUrl with ISO-8601 acceptanceTime
    const acceptedAttempt = await dispatchAggregatorCallback({
      eventType: 'ORDER_ACCEPTED',
      targetUrl: callbackUrls.orderAcceptedUrl,
      bearerToken: branchSecret || undefined,
      body: {
        status: 'order_accepted',
        remoteOrderId: `ord-${seq}`,
        acceptanceTime: nowIso,
        estimatedPrepMinutes: prepMinutes,
      },
    });

    const meta: AggregatorOrderMeta = {
      platform,
      aggregatorOrderId,
      shortPickupCode,
      expeditionType: riderDetection.expeditionType,
      externalRiderOnly: riderDetection.externalRiderOnly,
      riderPickupTime: riderDetection.riderPickupTime,
      state: 'ACCEPTED',
      riderState: riderDetection.riderPickupTime ? 'RIDER_ARRIVING' : 'WAITING_ASSIGNMENT',
      settlementStatus: 'SETTLED_EXTERNAL',
      ledgerAccountCode: '1205',
      aggregatorGrossPaisa: totalPaisa,
      posBaseGrossPaisa: posBaseSubtotalPaisa,
      expectedCommissionPaisa,
      compensationClaimPaisa: 0,
      prepMinutes,
      cookingStartedAt: null,
      preparedAt: null,
      pickedUpAt: null,
      cancelledAt: null,
      cancelReason: null,
      callbackUrls,
      callbackLog: [acceptedAttempt],
    };

    const customerName = body.customer
      ? `${body.customer.firstName || ''} ${body.customer.lastName || ''}`.trim() || `${aggChannel.name} Guest`
      : `${aggChannel.name} ${shortPickupCode}`;

    // Rule 2: Auto-post system settlement tender line (AGGREGATOR_RECEIVABLE -> Account 1205, SETTLED_EXTERNAL)
    // Rs 0 cash enters till drawer; never blocks Blind Close-Z; riderId intentionally undefined (bypass in-house dispatch).
    const order: Order = {
      id: `ord-${seq}`,
      orderNumber: `${platform === 'FOODPANDA' ? 'FP' : platform === 'YANGO_FOOD' ? 'YF' : 'KM'}-${seq}`,
      idempotencyKey: `agg-wh-${platform.toLowerCase()}-${aggregatorOrderId}`,
      shiftId: db.currentShift?.id || 'shift-external',
      channel: platform,
      customerName,
      deliveryZone: body.delivery?.address?.street || body.delivery?.address?.city || 'External Partner Delivery',
      deliveryFeePaisa: 0,
      riderId: undefined, // CRITICAL: Bypass in-house Rider Dispatch & Cash Float
      status: 'SETTLED_EXTERNAL',
      items: mappedItems,
      subtotalPaisa: revenueCreditPaisa,
      discountPaisa: 0,
      taxPaisa,
      taxRateLabel,
      tipPaisa: 0,
      totalPaisa,
      tenders: [
        {
          id: `t-agg-${seq}`,
          method: 'AGGREGATOR_RECEIVABLE',
          amountPaisa: totalPaisa,
          reference: `${platform}:${aggregatorOrderId} (Acct 1205 SETTLED_EXTERNAL)`,
        },
      ],
      changeDuePaisa: 0,
      fiscalInvoiceNo: fiscal.fiscalInvoiceNo,
      fiscalProvider: fiscal.fiscalProvider,
      createdAt: nowIso,
      paidAt: nowIso,
      aggregatorMeta: meta,
    };

    db.orders.unshift(order);

    // Non-blocking PRA/FBR fiscal queue + Recipe & AGGREGATOR_PACKAGING depletion
    deps.enqueueFiscalSync(order, fiscal.fiscalModuleId);
    deps.depleteOrderInventory(order.items, platform, order.orderNumber, false);

    // Double-entry journal: Debit 1205 Aggregator Receivable Clearing (Zero Till Cash Impact)
    deps.addBalancedJournal(
      `AGG-${aggregatorOrderId}`,
      'M-10 Aggregator Hub',
      `${aggChannel.name} ${shortPickupCode} (${aggregatorOrderId}) — Auto-Settled External (Rs 0 Till Cash)`,
      [
        {
          accountCode: '1205',
          accountName: 'Aggregator Receivable Clearing',
          debitPaisa: totalPaisa,
          creditPaisa: 0,
        },
        {
          accountCode: '4001',
          accountName: 'Food & Beverage Revenue',
          debitPaisa: 0,
          creditPaisa: revenueCreditPaisa,
        },
        ...(taxPaisa > 0
          ? [
              {
                accountCode: '2201',
                accountName: 'PRA / FBR Output Tax Payable',
                debitPaisa: 0,
                creditPaisa: taxPaisa,
              },
            ]
          : []),
      ]
    );

    // Fire Ticket to KDS with Aggregator Header metadata
    if (deps.isModuleActive('M-01')) {
      db.kdsTickets.unshift({
        id: `kds-${seq}`,
        orderId: order.id,
        orderNumber: order.orderNumber,
        channel: platform,
        waiterOrCashier: `${aggChannel.name} ${shortPickupCode}`,
        stationFilter: 'All',
        status: 'ACTIVE',
        createdAt: nowIso,
        elapsedSecondsOffset: 0,
        items: order.items,
        aggregatorMeta: meta,
      });
    }

    const liveChannel = db.aggregators.find((a) => a.id === platform);
    if (liveChannel) {
      liveChannel.ordersToday += 1;
      liveChannel.salesPaisa += totalPaisa;
    }

    deps.addAudit(
      aggChannel.name,
      'SYSTEM',
      'AGGREGATOR_WEBHOOK_DISPATCH',
      `Ingested ${aggChannel.name} ${aggregatorOrderId} (${shortPickupCode}) · External Rider Bypass=${meta.externalRiderOnly} · Gross Rs ${Math.round(totalPaisa / 100)} posted to Acct 1205 (Rs 0 Till Cash).`
    );

    await Promise.all([
      upsertAggregatorOrderToSql({ tenantId, posOrderId: order.id, meta }),
      recordWebhookEventToSql({
        tenantId,
        provider: platform,
        externalEventId: `${platform}:${aggregatorOrderId}`,
        signatureVerified,
        payloadJson: body,
        status: 'PROCESSED',
      }),
    ]);

    if (req.sessionUser) {
      deps.saveDb('AGGREGATOR_DISPATCH_INGESTED');
    } else {
      await deps.persistTenantAfterWebhook(tenantId, db, 'AGGREGATOR_DISPATCH_INGESTED');
    }

    res.status(201).json({
      ok: true,
      accepted: true,
      orderId: order.id,
      orderNumber: order.orderNumber,
      aggregatorOrderId,
      shortPickupCode,
      externalRiderOnly: meta.externalRiderOnly,
      ledgerAccountCode: '1205',
      settlementStatus: 'SETTLED_EXTERNAL',
      callbackAttempt: acceptedAttempt,
      context: req.sessionUser ? deps.getPublicContext() : undefined,
    });
  });

  // ===========================================================================
  // 2. INBOUND RIDER & CANCELLATION STATUS WEBHOOK
  //    PUT /api/v1/webhooks/aggregators/:platform/status
  // ===========================================================================
  router.put('/webhooks/aggregators/:platform/status', async (req: AuthedRequest, res) => {
    const platform = normalizeAggregatorPlatform(req.params.platform);
    if (!platform) {
      res.status(400).json({ error: 'UNSUPPORTED_PLATFORM' });
      return;
    }

    const body = (req.body || {}) as {
      tenantId?: string;
      aggregatorOrderId?: string;
      orderCode?: string;
      code?: string;
      status?: string;
      event?: string;
      reason?: string;
      forceAfterCook?: boolean;
    };

    const tenantId =
      req.sessionUser?.tenantId ||
      String(req.header('x-tenant-id') || req.query.tenantId || body.tenantId || deps.getActiveTenantId() || 'rektrs-flagship');

    const db = req.sessionUser ? deps.getDb() : await deps.loadTenantForWebhook(tenantId);
    if (!db) {
      res.status(404).json({ error: 'TENANT_NOT_FOUND' });
      return;
    }

    // Verify HMAC-SHA256 / Bearer token if webhook secret is configured for external requests
    const branchSecret = resolveAggregatorCredentialSecret(platform, deps.getTenantIntegrations(tenantId));
    const rawPayload = (req as AuthedRequest & { rawBody?: string | Buffer }).rawBody;
    const rawBodyStr = typeof rawPayload === 'string' ? rawPayload : rawPayload ? rawPayload.toString('utf8') : JSON.stringify(body);
    const authCheck = verifyAggregatorInboundAuth(req, rawBodyStr, branchSecret);
    const signatureVerified = authCheck.verified;
    if (!authCheck.ok) {
      await recordWebhookEventToSql({
        tenantId,
        provider: platform,
        externalEventId: String(body.aggregatorOrderId || body.orderCode || body.code || `status-${Date.now()}`),
        signatureVerified: false,
        payloadJson: body,
        status: 'REJECTED_SIGNATURE',
        errorMessage: 'Status webhook HMAC-SHA256 signature or Bearer credential mismatch.',
      });
      res.status(401).json({ error: 'INVALID_WEBHOOK_SIGNATURE', message: 'Webhook signature verification failed.' });
      return;
    }

    const aggOrderId = String(body.aggregatorOrderId || body.orderCode || body.code || '').trim();
    const eventName = String(body.status || body.event || '')
      .trim()
      .toUpperCase();

    const order = db.orders.find(
      (o) =>
        o.aggregatorMeta?.platform === platform &&
        (o.aggregatorMeta.aggregatorOrderId === aggOrderId || o.id === aggOrderId)
    );
    if (!order || !order.aggregatorMeta) {
      res.status(404).json({ error: 'AGGREGATOR_ORDER_NOT_FOUND', message: `Order ${aggOrderId} not found for ${platform}.` });
      return;
    }

    const meta = order.aggregatorMeta;
    const ticket = db.kdsTickets.find((k) => k.orderId === order.id);
    const nowIso = new Date().toISOString();

    if (eventName === 'COURIER_ARRIVED_AT_VENDOR' || eventName === 'SHOW_RIDER_WAITING_WARNING') {
      meta.riderState = eventName === 'SHOW_RIDER_WAITING_WARNING' ? 'RIDER_WAITING_WARNING' : 'COURIER_ARRIVED_AT_VENDOR';
      if (ticket) ticket.aggregatorMeta = { ...meta };

      // Broadcast urgent real-time alert to KDS & Expo to flash "Rider At Door" + play chime
      deps.broadcastTenantEvent(tenantId, 'aggregator:rider_alert', {
        platform,
        aggregatorOrderId: meta.aggregatorOrderId,
        shortPickupCode: meta.shortPickupCode,
        orderNumber: order.orderNumber,
        event: eventName,
        urgent: eventName === 'SHOW_RIDER_WAITING_WARNING',
        timestamp: nowIso,
      });

      deps.addAudit(
        getPlatformBrandName(platform),
        'SYSTEM',
        eventName,
        `${getPlatformBrandName(platform)} Rider alert (${eventName}) for ${meta.shortPickupCode} (${order.orderNumber}).`,
        eventName === 'SHOW_RIDER_WAITING_WARNING' ? 'WARNING' : 'INFO'
      );
    } else if (eventName === 'RIDER_ARRIVING') {
      meta.riderState = 'RIDER_ARRIVING';
      if (ticket) ticket.aggregatorMeta = { ...meta };
    } else if (eventName === 'ORDER_PICKED_UP') {
      meta.riderState = 'ORDER_PICKED_UP';
      meta.state = 'HANDED_TO_PARTNER';
      meta.pickedUpAt = nowIso;
      order.status = 'HANDED_TO_PARTNER';
      if (ticket) {
        ticket.status = 'BUMPED';
        ticket.aggregatorMeta = { ...meta };
      }
      deps.addAudit(
        getPlatformBrandName(platform),
        'SYSTEM',
        'AGGREGATOR_ORDER_PICKED_UP',
        `${getPlatformBrandName(platform)} ${meta.shortPickupCode} (${order.orderNumber}) handed to external rider (HANDED_TO_PARTNER).`
      );
    } else if (eventName === 'ORDER_CANCELLED' || eventName === 'CANCELED_AFTER_COOK' || eventName === 'CANCELLED_AFTER_COOK') {
      const cookingAlreadyStarted =
        Boolean(body.forceAfterCook) ||
        eventName === 'CANCELED_AFTER_COOK' ||
        eventName === 'CANCELLED_AFTER_COOK' ||
        Boolean(meta.cookingStartedAt) ||
        meta.state === 'PREPARING' ||
        meta.state === 'READY_FOR_PICKUP';

      meta.cancelledAt = nowIso;
      meta.cancelReason = body.reason || (cookingAlreadyStarted ? 'CANCELED_AFTER_COOK' : 'CUSTOMER_CANCELLED_PRE_COOK');

      if (!cookingAlreadyStarted) {
        // Pre-cook cancellation: void order, restore stock, reverse Account 1205, issue fiscal credit note
        meta.state = 'CANCELLED_PRE_COOK';
        meta.settlementStatus = 'REVERSED';
        meta.compensationClaimPaisa = 0;
        order.status = 'VOIDED';
        order.voidReason = `Aggregator Pre-Cook Cancel: ${meta.cancelReason}`;
        if (ticket) {
          ticket.status = 'BUMPED';
          ticket.aggregatorMeta = { ...meta };
        }

        deps.restoreOrderInventory(order.items, platform, order.orderNumber);

        // Reverse Account 1205
        deps.addBalancedJournal(
          `REV-${meta.aggregatorOrderId}`,
          'M-10 Aggregator Hub',
          `Pre-Cook Cancel Reversal ${order.orderNumber} (${meta.aggregatorOrderId}) — Reverse Acct 1205`,
          [
            {
              accountCode: '4001',
              accountName: 'Food & Beverage Revenue',
              debitPaisa: order.subtotalPaisa,
              creditPaisa: 0,
            },
            ...(order.taxPaisa > 0
              ? [
                  {
                    accountCode: '2201',
                    accountName: 'PRA / FBR Output Tax Payable',
                    debitPaisa: order.taxPaisa,
                    creditPaisa: 0,
                  },
                ]
              : []),
            {
              accountCode: '1205',
              accountName: 'Aggregator Receivable Clearing',
              debitPaisa: 0,
              creditPaisa: order.totalPaisa,
            },
          ]
        );

        // Issue Fiscal Credit Note in fiscalOutbox
        if (!db.fiscalOutbox) db.fiscalOutbox = [];
        db.fiscalOutbox.unshift({
          id: `fisc-cn-${Date.now()}`,
          orderId: order.id,
          orderNumber: `${order.orderNumber} (CREDIT NOTE)`,
          moduleId: 'P-01',
          provider: order.fiscalProvider || 'PRA / FBR Credit Note',
          invoiceNo: `CN-${order.fiscalInvoiceNo || meta.aggregatorOrderId}`,
          endpointMode: 'CLOUD',
          status: 'SYNCED',
          retryCount: 0,
          lastAttemptAt: nowIso,
          totalPaisa: -order.totalPaisa,
          taxPaisa: -order.taxPaisa,
        });

        deps.addAudit(
          getPlatformBrandName(platform),
          'SYSTEM',
          'AGGREGATOR_CANCEL_PRE_COOK',
          `Pre-cook cancel ${order.orderNumber}: Voided order, restored stock, reversed Account 1205, issued Fiscal Credit Note.`,
          'WARNING'
        );
      } else {
        // Post-cook cancellation (CANCELED_AFTER_COOK): keep stock depleted, track PARTNER_COMPENSATION_CLAIM
        meta.state = 'PARTNER_COMPENSATION_CLAIM';
        meta.settlementStatus = 'CLAIM_PENDING';
        meta.compensationClaimPaisa = meta.aggregatorGrossPaisa;
        order.status = 'PARTNER_COMPENSATION_CLAIM';
        if (ticket) {
          ticket.status = 'BUMPED';
          ticket.aggregatorMeta = { ...meta };
        }

        deps.addAudit(
          getPlatformBrandName(platform),
          'SYSTEM',
          'AGGREGATOR_COMPENSATION_CLAIM',
          `Post-cook cancel ${order.orderNumber}: Stock kept depleted. Logged Rs ${Math.round(meta.compensationClaimPaisa / 100)} PARTNER_COMPENSATION_CLAIM in Acct 1205 for weekly payout audit.`,
          'CRITICAL'
        );
      }
    } else {
      res.status(400).json({ error: 'UNSUPPORTED_STATUS_EVENT', message: `Unknown status event: ${eventName}` });
      return;
    }

    await Promise.all([
      upsertAggregatorOrderToSql({ tenantId, posOrderId: order.id, meta }),
      recordWebhookEventToSql({
        tenantId,
        provider: platform,
        externalEventId: `${platform}:${meta.aggregatorOrderId}:${eventName}:${Date.now()}`,
        signatureVerified,
        payloadJson: body,
        status: 'PROCESSED',
      }),
    ]);

    if (req.sessionUser) {
      deps.saveDb(`AGGREGATOR_STATUS_${eventName}`);
    } else {
      await deps.persistTenantAfterWebhook(tenantId, db, `AGGREGATOR_STATUS_${eventName}`);
    }

    res.json({
      ok: true,
      orderId: order.id,
      aggregatorOrderId: meta.aggregatorOrderId,
      state: meta.state,
      riderState: meta.riderState,
      compensationClaimPaisa: meta.compensationClaimPaisa,
      context: req.sessionUser ? deps.getPublicContext() : undefined,
    });
  });

  const kdsOrAdminRoles = requireRoles('KITCHEN', 'CASHIER', 'MANAGER', 'OWNER', 'PLATFORM_ADMIN');
  const managerOrOwnerRoles = requireRoles('OWNER', 'MANAGER', 'PLATFORM_ADMIN');
  const financeReadRoles = requireRoles('OWNER', 'MANAGER', 'ACCOUNTANT', 'PLATFORM_ADMIN');

  // ===========================================================================
  // 3. KDS COOKING STARTED & PREP-TIME DELAY ADJUSTMENT
  // ===========================================================================
  router.post('/aggregators/orders/:orderId/start-cooking', kdsOrAdminRoles, async (req: AuthedRequest, res) => {
    const db = deps.getDb();
    const order = db.orders.find((o) => o.id === req.params.orderId);
    if (!order || !order.aggregatorMeta) {
      res.status(404).json({ error: 'AGGREGATOR_ORDER_NOT_FOUND' });
      return;
    }
    const nowIso = new Date().toISOString();
    order.aggregatorMeta.cookingStartedAt = order.aggregatorMeta.cookingStartedAt || nowIso;
    if (order.aggregatorMeta.state === 'ACCEPTED' || order.aggregatorMeta.state === 'RECEIVED') {
      order.aggregatorMeta.state = 'PREPARING';
    }
    const ticket = db.kdsTickets.find((k) => k.orderId === order.id);
    if (ticket) ticket.aggregatorMeta = { ...order.aggregatorMeta };

    deps.addAudit(
      deps.getCurrentUser()?.name || 'Kitchen Chef',
      deps.getCurrentUser()?.role || 'KITCHEN',
      'AGGREGATOR_COOKING_STARTED',
      `Kitchen started cooking ${order.orderNumber} (${order.aggregatorMeta.shortPickupCode}). Post-cook cancellations now protected under PARTNER_COMPENSATION_CLAIM.`
    );
    await upsertAggregatorOrderToSql({
      tenantId: deps.getActiveTenantId(),
      posOrderId: order.id,
      meta: order.aggregatorMeta,
    });
    deps.saveDb('AGGREGATOR_COOKING_STARTED');
    res.json({ ok: true, meta: order.aggregatorMeta, context: deps.getPublicContext() });
  });

  router.post('/aggregators/orders/:orderId/prep-delay', kdsOrAdminRoles, async (req: AuthedRequest, res) => {
    const db = deps.getDb();
    const order = db.orders.find((o) => o.id === req.params.orderId);
    if (!order || !order.aggregatorMeta) {
      res.status(404).json({ error: 'AGGREGATOR_ORDER_NOT_FOUND' });
      return;
    }
    const extraMinutes = Math.max(5, Math.min(60, Number(req.body?.extraMinutes || 10)));
    order.aggregatorMeta.prepMinutes += extraMinutes;

    const prepSecret = resolveAggregatorCredentialSecret(
      order.aggregatorMeta.platform,
      deps.getTenantIntegrations(deps.getActiveTenantId())
    );
    const attempt = await dispatchAggregatorCallback({
      eventType: 'PREP_TIME_ADJUSTED',
      targetUrl: order.aggregatorMeta.callbackUrls.orderPreparationTimeAdjustmentUrl,
      bearerToken: prepSecret || undefined,
      body: {
        status: 'preparation_time_adjusted',
        additionalMinutes: extraMinutes,
        newPrepMinutes: order.aggregatorMeta.prepMinutes,
        adjustedAt: new Date().toISOString(),
      },
    });
    order.aggregatorMeta.callbackLog.unshift(attempt);
    const ticket = db.kdsTickets.find((k) => k.orderId === order.id);
    if (ticket) ticket.aggregatorMeta = { ...order.aggregatorMeta };

    deps.addAudit(
      deps.getCurrentUser()?.name || 'Kitchen Expo',
      deps.getCurrentUser()?.role || 'KITCHEN',
      'AGGREGATOR_PREP_DELAY_SENT',
      `Added +${extraMinutes}m prep delay to ${order.orderNumber} (${order.aggregatorMeta.shortPickupCode}).`
    );
    await upsertAggregatorOrderToSql({
      tenantId: deps.getActiveTenantId(),
      posOrderId: order.id,
      meta: order.aggregatorMeta,
    });
    deps.saveDb('AGGREGATOR_PREP_DELAY');
    res.json({ ok: true, callbackAttempt: attempt, context: deps.getPublicContext() });
  });

  // ===========================================================================
  // 4. SKU MARKUP MAPPINGS (Decoupled from Dine-In POS Menu Pricing)
  // ===========================================================================
  router.post('/aggregators/mappings', managerOrOwnerRoles, async (req: AuthedRequest, res) => {
    const db = deps.getDb();
    const mappings = ensureMappingsInitialized(db);
    const body = req.body as Partial<AggregatorItemMapping>;
    const platform = normalizeAggregatorPlatform(body.platform);
    if (!platform || !body.externalSku || !body.internalItemId) {
      res.status(400).json({ error: 'INVALID_MAPPING', message: 'platform, externalSku, and internalItemId are required.' });
      return;
    }
    const cat = db.catalog.find((c) => c.id === body.internalItemId);
    if (!cat) {
      res.status(404).json({ error: 'MENU_ITEM_NOT_FOUND' });
      return;
    }

    const updated: AggregatorItemMapping = {
      id: body.id || `map-${platform.toLowerCase()}-${body.externalSku.toLowerCase()}`,
      platform,
      externalSku: body.externalSku.trim(),
      externalName: (body.externalName || cat.name).trim(),
      internalItemId: cat.id,
      aggregatorGrossPricePaisa: Math.max(0, Math.round(Number(body.aggregatorGrossPricePaisa ?? cat.pricePaisa))),
      posBasePricePaisa: cat.pricePaisa,
      isAvailable: body.isAvailable !== false,
      updatedAt: new Date().toISOString(),
    };

    const existingIdx = mappings.findIndex(
      (m) => m.platform === platform && m.externalSku.toLowerCase() === updated.externalSku.toLowerCase()
    );
    if (existingIdx >= 0) mappings[existingIdx] = updated;
    else mappings.unshift(updated);

    await upsertAggregatorItemMappingToSql(deps.getActiveTenantId(), updated);
    deps.addAudit(
      deps.getCurrentUser()?.name || 'Owner',
      deps.getCurrentUser()?.role || 'OWNER',
      'AGGREGATOR_SKU_MAPPED',
      `Mapped ${platform} SKU ${updated.externalSku} -> ${cat.name} @ Rs ${Math.round(updated.aggregatorGrossPricePaisa / 100)} (POS Base Rs ${Math.round(cat.pricePaisa / 100)}).`
    );
    deps.saveDb('AGGREGATOR_SKU_MAPPED');
    res.json({ ok: true, mapping: updated, context: deps.getPublicContext() });
  });

  // ===========================================================================
  // 5. WEEKLY / BI-WEEKLY PAYOUT CSV RECONCILIATION & BALANCED JOURNAL POSTER
  // ===========================================================================
  router.post('/aggregators/payouts/preview', financeReadRoles, (req: AuthedRequest, res) => {
    const db = deps.getDb();
    const body = req.body as {
      platform?: string;
      statementReference?: string;
      periodStart?: string;
      periodEnd?: string;
      csvText?: string;
      rows?: RawPayoutRow[];
    };
    const platform = normalizeAggregatorPlatform(body.platform || 'FOODPANDA');
    if (!platform) {
      res.status(400).json({ error: 'UNSUPPORTED_PLATFORM' });
      return;
    }

    const csvRows =
      Array.isArray(body.rows) && body.rows.length > 0
        ? body.rows
        : parseAggregatorPayoutCsv(String(body.csvText || ''));

    if (csvRows.length === 0) {
      res.status(400).json({
        error: 'EMPTY_STATEMENT',
        message: 'Provide a valid payout CSV with aggregator_order_id, gross_pkr, commission_pkr, promo_discount_pkr, wht_pkr, net_payout_pkr columns.',
      });
      return;
    }

    const aggChannel = db.aggregators.find((a) => a.id === platform);
    const preview = reconcileAggregatorPayout({
      platform,
      statementReference: body.statementReference || `${platform}-STMT-${new Date().toISOString().slice(0, 10)}`,
      periodStart: body.periodStart,
      periodEnd: body.periodEnd,
      commissionPct: aggChannel?.commissionPct ?? fallbackCommissionPct(db, platform),
      csvRows,
      posOrders: db.orders,
      uploadedBy: deps.getCurrentUser()?.name || 'Accountant',
    });

    res.json({ ok: true, preview });
  });

  router.post('/aggregators/payouts/post-journal', managerOrOwnerRoles, async (req: AuthedRequest, res) => {
    const db = deps.getDb();
    const body = req.body as {
      platform?: string;
      statementReference?: string;
      periodStart?: string;
      periodEnd?: string;
      csvText?: string;
      rows?: RawPayoutRow[];
    };
    const platform = normalizeAggregatorPlatform(body.platform || 'FOODPANDA');
    if (!platform) {
      res.status(400).json({ error: 'UNSUPPORTED_PLATFORM' });
      return;
    }

    const csvRows =
      Array.isArray(body.rows) && body.rows.length > 0
        ? body.rows
        : parseAggregatorPayoutCsv(String(body.csvText || ''));
    if (csvRows.length === 0) {
      res.status(400).json({ error: 'EMPTY_STATEMENT', message: 'No payout rows found to post.' });
      return;
    }

    if (!db.aggregatorPayoutBatches) db.aggregatorPayoutBatches = [];
    const stmtRef = (body.statementReference || `${platform}-STMT-${new Date().toISOString().slice(0, 10)}`).trim();
    if (db.aggregatorPayoutBatches.some((b) => b.platform === platform && b.statementReference === stmtRef)) {
      res.status(409).json({
        error: 'DUPLICATE_STATEMENT_REF',
        message: `Payout statement ${stmtRef} was already posted to Ledger Account 1205.`,
      });
      return;
    }

    const aggChannel = db.aggregators.find((a) => a.id === platform);
    const batch: AggregatorPayoutBatch = reconcileAggregatorPayout({
      platform,
      statementReference: stmtRef,
      periodStart: body.periodStart,
      periodEnd: body.periodEnd,
      commissionPct: aggChannel?.commissionPct ?? fallbackCommissionPct(db, platform),
      csvRows,
      posOrders: db.orders,
      uploadedBy: deps.getCurrentUser()?.name || 'Owner',
    });

    if (batch.journalPreview.length === 0) {
      res.status(400).json({ error: 'ZERO_VALUE_BATCH', message: 'Total payout statement value is Rs 0.' });
      return;
    }

    // Post single balanced double-entry journal:
    // Dr 1010 Bank Account | Dr 5201 Commission | Dr 5205 Promo | Dr 1402 WHT | Cr 1205 Aggregator Receivable Clearing
    const journal = deps.addBalancedJournal(
      `PAYOUT-${stmtRef}`,
      'M-10 Aggregator Payout',
      `${getPlatformBrandName(platform)} Payout Reconciliation (${stmtRef}) · ${batch.lines.length} orders · ${batch.discrepancyCount} discrepancies`,
      batch.journalPreview
    );

    batch.status = 'POSTED';
    batch.journalEntryId = journal.id;
    db.aggregatorPayoutBatches.unshift(batch);
    if (db.aggregatorPayoutBatches.length > 30) db.aggregatorPayoutBatches.length = 30;

    await saveAggregatorPayoutBatchToSql(deps.getActiveTenantId(), batch);
    deps.addAudit(
      deps.getCurrentUser()?.name || 'Owner',
      deps.getCurrentUser()?.role || 'OWNER',
      'AGGREGATOR_PAYOUT_POSTED',
      `Posted balanced payout journal ${journal.ref}: Bank Dr Rs ${Math.round(batch.netBankPayoutPaisa / 100)}, Comm Dr Rs ${Math.round(batch.commissionPaisa / 100)}, Promo Dr Rs ${Math.round(batch.promoDiscountPaisa / 100)}, WHT Dr Rs ${Math.round(batch.whtPaisa / 100)} vs Acct 1205 Cr Rs ${Math.round(batch.grossSalesPaisa / 100)}.`
    );
    deps.saveDb('AGGREGATOR_PAYOUT_POSTED');

    res.status(201).json({
      ok: true,
      batch,
      journal,
      context: deps.getPublicContext(),
    });
  });

  // ===========================================================================
  // 6. PHASE 4: FOODPANDA OAUTH2 CATALOG PUSH, MENU IMPORT CALLBACK & BUSY HOURS
  // ===========================================================================
  router.post('/aggregators/catalog/push', managerOrOwnerRoles, async (req: AuthedRequest, res) => {
    const db = deps.getDb();
    const tenantId = deps.getActiveTenantId();
    const body = (req.body || {}) as { platform?: string; vendorCode?: string; callbackUrl?: string };
    const platform = normalizeAggregatorPlatform(body.platform || 'FOODPANDA');
    if (!platform) {
      res.status(400).json({ error: 'UNSUPPORTED_PLATFORM' });
      return;
    }

    const integrations = deps.getTenantIntegrations(tenantId);
    const cfg = integrations.find((i) => i.providerId.toUpperCase() === platform);
    const vendorCode = (body.vendorCode || cfg?.merchantId || `${tenantId}-${platform}`).trim();
    const callbackUrl =
      (body.callbackUrl || '').trim() ||
      `${req.protocol}://${req.get('host') || 'localhost:3000'}/api/v1/webhooks/aggregators/${platform.toLowerCase()}/menu-import-callback`;

    const payload = buildFoodpandaCatalogPushPayload({
      vendorCode,
      platform,
      catalog: db.catalog,
      callbackUrl,
    });

    let oauthStatus: 'AUTHENTICATED' | 'QUEUED_OUTBOX' = 'QUEUED_OUTBOX';
    let oauthNote = 'Queued in non-blocking outbox (configure partner API base URL & OAuth credentials to transmit live).';

    if (platform === 'FOODPANDA' && cfg?.enabled && cfg.endpointUrl) {
      const secret = resolveAggregatorCredentialSecret(platform, integrations);
      if (secret) {
        const tokenRes = await acquireFoodpandaOAuthToken({
          tenantId,
          vendorCode,
          baseUrl: cfg.endpointUrl,
          clientId: vendorCode,
          clientSecret: secret,
        });
        if (tokenRes.ok) {
          oauthStatus = 'AUTHENTICATED';
          oauthNote = `OAuth2 /v2/login token acquired (${tokenRes.cached ? 'cached' : 'fresh'}). Catalog payload staged (${payload.itemsCount} items).`;
        } else {
          oauthNote = `OAuth /v2/login deferred to outbox: ${tokenRes.error || 'upstream unavailable'}`;
        }
      }
    }

    const outboxJob = enqueueIntegrationOutboxJob({
      tenantId,
      providerId: platform,
      jobType: 'AGGREGATOR_CATALOG_PUSH',
      referenceId: `${platform}:CAT:${Date.now()}`,
      payload: {
        vendorCode,
        itemsCount: payload.itemsCount,
        callbackUrl,
        oauthStatus,
      },
    });

    const syncLog = recordAggregatorCatalogSync(tenantId, {
      platform,
      syncKind: 'CATALOG_PUSH',
      itemsCount: payload.itemsCount,
      status: oauthStatus === 'AUTHENTICATED' ? 'DELIVERED' : 'QUEUED_OUTBOX',
      detail: oauthNote,
    });

    deps.addAudit(
      deps.getCurrentUser()?.name || 'Owner',
      deps.getCurrentUser()?.role || 'OWNER',
      'AGGREGATOR_CATALOG_PUSHED',
      `Triggered ${getPlatformBrandName(platform)} catalog push (${payload.itemsCount} items, vendor ${vendorCode}) -> ${syncLog.status}.`
    );
    deps.saveDb('AGGREGATOR_CATALOG_PUSHED');

    res.json({
      ok: true,
      platform,
      vendorCode,
      itemsCount: payload.itemsCount,
      oauthStatus,
      syncLog,
      outboxJob,
      previewPayload: payload,
      context: deps.getPublicContext(),
    });
  });

  router.post('/webhooks/aggregators/:platform/menu-import-callback', async (req: AuthedRequest, res) => {
    const platform = normalizeAggregatorPlatform(req.params.platform);
    if (!platform) {
      res.status(400).json({ error: 'UNSUPPORTED_PLATFORM' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const tenantId =
      req.sessionUser?.tenantId ||
      String(req.header('x-tenant-id') || req.query.tenantId || body.tenantId || deps.getActiveTenantId() || 'rektrs-flagship');

    const db = req.sessionUser ? deps.getDb() : await deps.loadTenantForWebhook(tenantId);
    if (!db) {
      res.status(404).json({ error: 'TENANT_NOT_FOUND' });
      return;
    }

    const branchSecret = resolveAggregatorCredentialSecret(platform, deps.getTenantIntegrations(tenantId));
    const rawPayload = (req as AuthedRequest & { rawBody?: string | Buffer }).rawBody;
    const rawBodyStr = typeof rawPayload === 'string' ? rawPayload : rawPayload ? rawPayload.toString('utf8') : JSON.stringify(body);
    const authCheck = verifyAggregatorInboundAuth(req, rawBodyStr, branchSecret);
    if (!authCheck.ok) {
      res.status(401).json({ error: 'INVALID_WEBHOOK_SIGNATURE', message: 'Menu import callback authentication failed.' });
      return;
    }

    const parsed = parseFoodpandaMenuImportCallback(body);
    const syncLog = recordAggregatorCatalogSync(tenantId, {
      platform,
      syncKind: 'MENU_IMPORT_CALLBACK',
      itemsCount: db.catalog.length,
      status: parsed.status === 'FAILED' ? 'FAILED' : 'CALLBACK_RECEIVED',
      externalImportId: parsed.importId,
      detail: parsed.details,
    });

    await recordWebhookEventToSql({
      tenantId,
      provider: platform,
      externalEventId: `menu-import:${parsed.importId}`,
      signatureVerified: authCheck.verified,
      payloadJson: body,
      status: parsed.status === 'FAILED' ? 'ERROR' : 'PROCESSED',
    });

    deps.addAudit(
      getPlatformBrandName(platform),
      'SYSTEM',
      'AGGREGATOR_MENU_IMPORT_CALLBACK',
      `${getPlatformBrandName(platform)} menu import callback (${parsed.importId}): ${parsed.status} — ${parsed.details}.`,
      parsed.status === 'FAILED' ? 'WARNING' : 'INFO'
    );
    if (req.sessionUser) deps.saveDb('AGGREGATOR_MENU_IMPORT_CALLBACK');
    else await deps.persistTenantAfterWebhook(tenantId, db, 'AGGREGATOR_MENU_IMPORT_CALLBACK');

    res.json({ ok: true, importResult: parsed, syncLog });
  });

  router.post('/aggregators/hours/sync', managerOrOwnerRoles, (req: AuthedRequest, res) => {
    const db = deps.getDb();
    const tenantId = deps.getActiveTenantId();
    const body = (req.body || {}) as {
      platform?: string;
      paused?: boolean;
      busyModeMinutes?: number;
      schedule?: Array<{ day: string; open: string; close: string }>;
    };
    const platform = normalizeAggregatorPlatform(body.platform || 'FOODPANDA');
    if (!platform) {
      res.status(400).json({ error: 'UNSUPPORTED_PLATFORM' });
      return;
    }

    const integrations = deps.getTenantIntegrations(tenantId);
    const cfg = integrations.find((i) => i.providerId.toUpperCase() === platform);
    const vendorCode = cfg?.merchantId || `${tenantId}-${platform}`;
    const paused = Boolean(body.paused);
    const payload = buildOpeningHoursSyncPayload({
      vendorCode,
      paused,
      busyModeMinutes: body.busyModeMinutes,
      schedule: body.schedule,
    });

    const channel = db.aggregators.find((a) => a.id === platform);
    if (channel) {
      channel.paused = paused;
    }

    const outboxJob = enqueueIntegrationOutboxJob({
      tenantId,
      providerId: platform,
      jobType: 'AGGREGATOR_HOURS_SYNC',
      referenceId: `${platform}:HOURS:${Date.now()}`,
      payload: payload as unknown as Record<string, unknown>,
    });

    const syncLog = recordAggregatorCatalogSync(tenantId, {
      platform,
      syncKind: 'OPENING_HOURS_BUSY',
      itemsCount: payload.schedule.length,
      status: 'QUEUED_OUTBOX',
      detail: `Availability=${payload.availabilityState}, BusyDelay=${payload.busyDelayMinutes}m`,
    });

    deps.addAudit(
      deps.getCurrentUser()?.name || 'Owner',
      deps.getCurrentUser()?.role || 'OWNER',
      'AGGREGATOR_HOURS_SYNCED',
      `Updated ${getPlatformBrandName(platform)} availability to ${payload.availabilityState} (busy delay ${payload.busyDelayMinutes}m).`
    );
    deps.saveDb('AGGREGATOR_HOURS_SYNCED');

    res.json({
      ok: true,
      platform,
      hoursPayload: payload,
      syncLog,
      outboxJob,
      context: deps.getPublicContext(),
    });
  });

  router.get('/aggregators/sync-logs', financeReadRoles, (_req: AuthedRequest, res) => {
    res.json({
      ok: true,
      logs: listAggregatorCatalogSyncLogs(deps.getActiveTenantId()),
    });
  });

  return router;
}
