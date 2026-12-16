import { decryptByocSecret, maskSecret } from '../../src/lib/crypto-vault.ts';
import type { StoredBranchIntegrationRow } from '../../src/db/repository.ts';
import { computeHmacSha256Hex, safeOutboundFetch, validateOutboundHttpUrl } from './security.ts';
import type { ProviderLifecycleStatus } from './foodpanda-auth.ts';
import {
  isSendqonEndpointUrl,
  parseSendqonMerchantMeta,
  parseSendqonSecret,
  SENDQON_DEFAULT_BASE_URL,
  sendSendqonMessage,
  testSendqonConnection,
} from './sendqon-client.ts';

export interface AdapterDeliveryResult {
  delivered: boolean;
  status: 'SENT' | 'SYNCED' | 'UNCONFIGURED' | 'PENDING_LOCAL_IMS' | 'FAILED';
  lifecycleStatus: ProviderLifecycleStatus;
  httpStatus?: number;
  message: string;
  externalRef?: string;
}

export const SUPPORTED_INTEGRATION_PROVIDERS: Array<{
  providerId: string;
  label: string;
  category: 'PAYMENT' | 'FISCAL' | 'WHATSAPP' | 'NVR' | 'AGGREGATOR' | 'AI';
  defaultEndpointHint: string;
  webhookPathSegment: string;
  merchantIdLabel?: string;
  merchantIdPlaceholder?: string;
  secretLabel?: string;
}> = [
  {
    providerId: 'FOODPANDA',
    label: 'Foodpanda (Delivery Hero POS Plugin)',
    category: 'AGGREGATOR',
    defaultEndpointHint: 'https://integration-middleware.as.restaurant-partners.com/v2/chains/YOUR_CHAIN/remoteVendors/YOUR_VENDOR',
    webhookPathSegment: 'foodpanda',
    merchantIdLabel: 'Remote Vendor Code / Chain ID',
    merchantIdPlaceholder: 'e.g. FP-PK-LHR-0412',
    secretLabel: 'Plugin API Key / HMAC Webhook Secret',
  },
  {
    providerId: 'YANGO_FOOD',
    label: 'Yango Food (Yango Eats POS Plugin)',
    category: 'AGGREGATOR',
    defaultEndpointHint: 'https://api.eats.yango.com/v1/restaurants/YOUR_PLACE_ID',
    webhookPathSegment: 'yango_food',
    merchantIdLabel: 'Restaurant Place ID',
    merchantIdPlaceholder: 'e.g. YF-LHR-9921',
    secretLabel: 'Partner Bearer Token / Webhook Secret',
  },
  {
    providerId: 'KRAVE_MART',
    label: 'Krave Mart Partner POS Plugin',
    category: 'AGGREGATOR',
    defaultEndpointHint: 'https://partners.kravemart.com/api/v1/vendors/YOUR_VENDOR_ID',
    webhookPathSegment: 'krave_mart',
    merchantIdLabel: 'Partner Store ID',
    merchantIdPlaceholder: 'e.g. KM-LHR-204',
    secretLabel: 'API Token / Webhook Secret',
  },
  {
    providerId: 'RAAST',
    label: 'Raast Instant Payments (SBP)',
    category: 'PAYMENT',
    defaultEndpointHint: 'https://api.your-payment-gateway.pk/v1/raast',
    webhookPathSegment: 'raast',
  },
  {
    providerId: 'JAZZCASH',
    label: 'JazzCash Merchant API',
    category: 'PAYMENT',
    defaultEndpointHint: 'https://payments.jazzcash.com.pk/ApplicationAPI/API/Payment/DoTransaction',
    webhookPathSegment: 'jazzcash',
  },
  {
    providerId: 'EASYPAISA',
    label: 'Easypaisa Merchant Gateway',
    category: 'PAYMENT',
    defaultEndpointHint: 'https://easypay.easypaisa.com.pk/easypay-service/rest/v4/initiate-ma-transaction',
    webhookPathSegment: 'easypaisa',
  },
  {
    providerId: 'PAYFAST',
    label: 'PayFast Pakistan (Card & Raast IPG)',
    category: 'PAYMENT',
    defaultEndpointHint: 'https://ipg1.apps.net.pk/Ecommerce/api/Transaction',
    webhookPathSegment: 'payfast',
    merchantIdLabel: 'PayFast Merchant ID',
    merchantIdPlaceholder: 'e.g. 102',
    secretLabel: 'PayFast Secured Key',
  },
  {
    providerId: 'STRIPE',
    label: 'Stripe / PayFast Card Gateway',
    category: 'PAYMENT',
    defaultEndpointHint: 'https://api.stripe.com/v1/payment_intents',
    webhookPathSegment: 'stripe',
  },
  {
    providerId: 'FISCAL_TAX',
    label: 'Fiscal Tax Authority (PRA / FBR IMS / ZATCA)',
    category: 'FISCAL',
    defaultEndpointHint: 'https://ims.fbr.gov.pk/ims/api/Live/PostData',
    webhookPathSegment: 'fiscal',
  },
  {
    providerId: 'WHATSAPP_CLOUD',
    label: 'Sendqon API v1 (WhatsApp / WABA / SMS) & Meta Cloud',
    category: 'WHATSAPP',
    defaultEndpointHint: SENDQON_DEFAULT_BASE_URL,
    webhookPathSegment: 'whatsapp',
    merchantIdLabel: 'Channel (whatsapp | waba | sms | auto)',
    merchantIdPlaceholder: 'whatsapp',
    secretLabel: 'Sendqon Bearer API Key (from sendqon.rektrs.com)',
  },
  {
    providerId: 'NVR_CCTV',
    label: 'NVR / CCTV Bookmark Webhook',
    category: 'NVR',
    defaultEndpointHint: 'https://nvr-gateway.yourdomain.com/api/bookmarks',
    webhookPathSegment: 'nvr',
  },
];

export function sanitizeIntegrationForClient(row: StoredBranchIntegrationRow) {
  let secretPreview: string | undefined;
  if (row.encryptedSecretJson) {
    try {
      const decrypted = decryptByocSecret(row.encryptedSecretJson);
      const parsedSq = row.providerId === 'WHATSAPP_CLOUD' ? parseSendqonSecret(decrypted) : null;
      secretPreview = maskSecret(parsedSq ? parsedSq.apiKey : decrypted);
    } catch {
      secretPreview = '••••(re-enter key)';
    }
  }
  return {
    id: row.id,
    providerId: row.providerId,
    category: row.category,
    endpointUrl: row.endpointUrl,
    merchantId: row.merchantId,
    secretPreview,
    enabled: row.enabled,
    status: row.status,
    lastHttpStatus: row.lastHttpStatus ?? null,
    lastError: row.lastError ?? null,
    lastTestedAt: row.lastTestedAt ?? null,
  };
}

export function resolveIntegrationSecret(row?: StoredBranchIntegrationRow): string | null {
  if (!row?.encryptedSecretJson) return null;
  try {
    return decryptByocSecret(row.encryptedSecretJson);
  } catch {
    return null;
  }
}

/**
 * Real HTTP WhatsApp / Sendqon adapter using pinned-IP SSRF-safe HTTP client.
 * Never fabricates a "SENT" status when credentials are missing.
 */
export async function dispatchWhatsAppMessageAdapter(params: {
  integration?: StoredBranchIntegrationRow;
  recipientPhone: string;
  recipientName: string;
  messageBody: string;
  category: string;
}): Promise<AdapterDeliveryResult> {
  const { integration } = params;
  if (!integration || !integration.enabled || !integration.endpointUrl.trim()) {
    return {
      delivered: false,
      status: 'UNCONFIGURED',
      lifecycleStatus: 'NOT_CONFIGURED',
      message: 'WhatsApp Cloud API is not configured. Add live credentials in Integrations to deliver messages.',
    };
  }

  const urlCheck = await validateOutboundHttpUrl(integration.endpointUrl, { requireHttpsInProd: true });
  if (!urlCheck.ok) {
    return {
      delivered: false,
      status: 'FAILED',
      lifecycleStatus: 'FAILED',
      message: `Blocked destination URL: ${urlCheck.reason}`,
    };
  }

  const token = resolveIntegrationSecret(integration);
  if (!token) {
    return {
      delivered: false,
      status: 'UNCONFIGURED',
      lifecycleStatus: 'NOT_CONFIGURED',
      message: 'WhatsApp API access token is missing or needs re-entry.',
    };
  }

  const isMetaGraph = urlCheck.url.hostname.includes('graph.facebook.com');
  if (!isMetaGraph && isSendqonEndpointUrl(integration.endpointUrl)) {
    const sqSecret = parseSendqonSecret(token);
    const meta = parseSendqonMerchantMeta(integration.merchantId);
    const sqRes = await sendSendqonMessage({
      baseUrl: integration.endpointUrl,
      apiKey: sqSecret?.apiKey || token,
      channel: meta.channel,
      recipientPhone: params.recipientPhone,
      messageBody: params.messageBody,
      reference: `${params.category}-${Date.now()}`,
      waAccountId: meta.waAccountId,
      fromPhoneId: meta.fromPhoneId,
      senderId: meta.senderId,
    });
    return {
      delivered: sqRes.delivered,
      status: sqRes.status,
      lifecycleStatus: sqRes.delivered ? 'PROVIDER_ACCEPTED' : sqRes.status === 'UNCONFIGURED' ? 'NOT_CONFIGURED' : 'FAILED',
      httpStatus: sqRes.httpStatus,
      externalRef: sqRes.externalRef,
      message: sqRes.message,
    };
  }

  try {
    const cleanPhone = params.recipientPhone.replace(/[^0-9]/g, '');
    const payload = isMetaGraph
      ? {
          messaging_product: 'whatsapp',
          to: cleanPhone,
          type: 'text',
          text: { body: params.messageBody },
        }
      : {
          merchantId: integration.merchantId,
          to: params.recipientPhone,
          recipientName: params.recipientName,
          category: params.category,
          message: params.messageBody,
        };

    const resp = await safeOutboundFetch(urlCheck.url.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'Rektrs-POS-Adapter/4.0',
      },
      body: JSON.stringify(payload),
      timeoutMs: 6000,
      requireHttpsInProd: true,
    });

    if (resp.ok) {
      return {
        delivered: true,
        status: 'SENT',
        lifecycleStatus: 'PROVIDER_ACCEPTED',
        httpStatus: resp.status,
        message: `Delivered via WhatsApp HTTP gateway (HTTP ${resp.status}).`,
      };
    }
    return {
      delivered: false,
      status: 'FAILED',
      lifecycleStatus: 'FAILED',
      httpStatus: resp.status,
      message: `WhatsApp gateway returned HTTP ${resp.status}.`,
    };
  } catch (err) {
    return {
      delivered: false,
      status: 'FAILED',
      lifecycleStatus: 'FAILED',
      message: err instanceof Error ? `Network error: ${err.message}` : 'WhatsApp HTTP request failed.',
    };
  }
}

/**
 * Real HTTP Fiscal Authority adapter (PRA / FBR IMS / ZATCA).
 * Only marks SYNCED on a confirmed HTTP 2xx from the configured tax authority endpoint.
 */
export async function dispatchFiscalInvoiceAdapter(params: {
  integration?: StoredBranchIntegrationRow;
  invoiceNo: string;
  orderNumber: string;
  totalPaisa: number;
  taxPaisa: number;
  provider: string;
  branchName: string;
}): Promise<AdapterDeliveryResult> {
  const { integration } = params;
  if (!integration || !integration.enabled || !integration.endpointUrl.trim()) {
    return {
      delivered: false,
      status: 'UNCONFIGURED',
      lifecycleStatus: 'NOT_CONFIGURED',
      message: 'Fiscal Tax API endpoint is not configured. Invoices remain queued until live PRA/FBR/ZATCA credentials are added.',
    };
  }

  const urlCheck = await validateOutboundHttpUrl(integration.endpointUrl, { requireHttpsInProd: true });
  if (!urlCheck.ok) {
    return {
      delivered: false,
      status: 'FAILED',
      lifecycleStatus: 'FAILED',
      message: `Blocked fiscal endpoint URL: ${urlCheck.reason}`,
    };
  }

  const secret = resolveIntegrationSecret(integration);
  const bodyJson = JSON.stringify({
    InvoiceNumber: params.invoiceNo,
    POSID: integration.merchantId,
    OrderNumber: params.orderNumber,
    BranchName: params.branchName,
    Provider: params.provider,
    TotalAmount: Number((params.totalPaisa / 100).toFixed(2)),
    TaxAmount: Number((params.taxPaisa / 100).toFixed(2)),
    Timestamp: new Date().toISOString(),
  });

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'Rektrs-Fiscal-Adapter/4.0',
  };
  if (secret) {
    headers['Authorization'] = `Bearer ${secret}`;
    headers['X-Rektrs-Signature'] = `sha256=${computeHmacSha256Hex(secret, bodyJson)}`;
  }

  try {
    const resp = await safeOutboundFetch(urlCheck.url.toString(), {
      method: 'POST',
      headers,
      body: bodyJson,
      timeoutMs: 6000,
      requireHttpsInProd: true,
    });
    if (resp.ok) {
      let authorityRef: string | undefined;
      try {
        const parsed = JSON.parse(resp.bodyText) as {
          InvoiceNumber?: string;
          fiscalInvoiceNo?: string;
          invoiceNumber?: string;
          irn?: string;
        };
        const candidate = parsed.InvoiceNumber || parsed.fiscalInvoiceNo || parsed.invoiceNumber || parsed.irn;
        if (typeof candidate === 'string' && candidate.trim()) {
          authorityRef = candidate.trim();
        }
      } catch {
        // Non-JSON 2xx response
      }
      return {
        delivered: true,
        status: 'SYNCED',
        lifecycleStatus: authorityRef ? 'PROVIDER_COMPLETED' : 'PROVIDER_ACCEPTED',
        httpStatus: resp.status,
        externalRef: authorityRef,
        message: authorityRef
          ? `Authority confirmed fiscal invoice ${authorityRef} (HTTP ${resp.status}).`
          : `Fiscal invoice ${params.invoiceNo} accepted (HTTP ${resp.status}).`,
      };
    }
    return {
      delivered: false,
      status: 'FAILED',
      lifecycleStatus: 'FAILED',
      httpStatus: resp.status,
      message: `Fiscal endpoint rejected invoice with HTTP ${resp.status}.`,
    };
  } catch (err) {
    return {
      delivered: false,
      status: 'FAILED',
      lifecycleStatus: 'FAILED',
      message: err instanceof Error ? `Fiscal endpoint unreachable: ${err.message}` : 'Fiscal endpoint unreachable.',
    };
  }
}

/**
 * Real HTTP Payment Gateway inquiry/initiation adapter.
 * Surfaces honest UNCONFIGURED status when live merchant credentials are absent.
 */
export async function dispatchPaymentGatewayAdapter(params: {
  integration?: StoredBranchIntegrationRow;
  providerId: string;
  orderRef: string;
  amountPaisa: number;
  currency: string;
}): Promise<AdapterDeliveryResult> {
  const { integration } = params;
  if (!integration || !integration.enabled || !integration.endpointUrl.trim() || !integration.merchantId.trim()) {
    return {
      delivered: false,
      status: 'UNCONFIGURED',
      lifecycleStatus: 'NOT_CONFIGURED',
      message: `${params.providerId} live merchant credentials are not configured. Configure endpoint & signing secret in Integrations, or record payment manually.`,
    };
  }

  const urlCheck = await validateOutboundHttpUrl(integration.endpointUrl, { requireHttpsInProd: true });
  if (!urlCheck.ok) {
    return {
      delivered: false,
      status: 'FAILED',
      lifecycleStatus: 'FAILED',
      message: `Blocked payment gateway URL: ${urlCheck.reason}`,
    };
  }

  const secret = resolveIntegrationSecret(integration);
  if (!secret) {
    return {
      delivered: false,
      status: 'UNCONFIGURED',
      lifecycleStatus: 'NOT_CONFIGURED',
      message: `${params.providerId} signing secret is missing or needs re-entry.`,
    };
  }

  const payload = JSON.stringify({
    provider: params.providerId,
    merchantId: integration.merchantId,
    orderRef: params.orderRef,
    amountMinorUnits: params.amountPaisa,
    currency: params.currency,
    timestamp: new Date().toISOString(),
  });
  const sig = computeHmacSha256Hex(secret, payload);

  try {
    const resp = await safeOutboundFetch(urlCheck.url.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${secret}`,
        'X-Webhook-Signature': `sha256=${sig}`,
        'User-Agent': 'Rektrs-Payment-Adapter/4.0',
      },
      body: payload,
      timeoutMs: 6000,
      requireHttpsInProd: true,
    });
    if (resp.ok) {
      return {
        delivered: true,
        status: 'SENT',
        lifecycleStatus: 'PROVIDER_ACCEPTED',
        httpStatus: resp.status,
        externalRef: params.orderRef,
        message: `${params.providerId} gateway accepted request (HTTP ${resp.status}).`,
      };
    }
    return {
      delivered: false,
      status: 'FAILED',
      lifecycleStatus: 'FAILED',
      httpStatus: resp.status,
      message: `${params.providerId} gateway returned HTTP ${resp.status}.`,
    };
  } catch (err) {
    return {
      delivered: false,
      status: 'FAILED',
      lifecycleStatus: 'FAILED',
      message: err instanceof Error ? `Payment gateway unreachable: ${err.message}` : 'Payment gateway unreachable.',
    };
  }
}

/**
 * Live connectivity test for a configured branch integration endpoint.
 * Accurately distinguishes reachability (CONNECTION_TESTED) from authenticated 2xx (PROVIDER_ACCEPTED).
 */
export async function testBranchIntegrationConnection(
  integration: StoredBranchIntegrationRow
): Promise<{
  ok: boolean;
  httpStatus: number | null;
  latencyMs: number;
  lifecycleStatus: ProviderLifecycleStatus;
  message: string;
}> {
  if (!integration.endpointUrl.trim()) {
    return {
      ok: false,
      httpStatus: null,
      latencyMs: 0,
      lifecycleStatus: 'NOT_CONFIGURED',
      message: 'No live endpoint URL configured yet.',
    };
  }

  const urlCheck = await validateOutboundHttpUrl(integration.endpointUrl, { requireHttpsInProd: true });
  if (!urlCheck.ok) {
    return {
      ok: false,
      httpStatus: null,
      latencyMs: 0,
      lifecycleStatus: 'FAILED',
      message: urlCheck.reason,
    };
  }

  if (integration.providerId === 'WHATSAPP_CLOUD' && isSendqonEndpointUrl(integration.endpointUrl)) {
    const rawSecret = resolveIntegrationSecret(integration);
    const sqSecret = parseSendqonSecret(rawSecret);
    const sqTest = await testSendqonConnection({
      baseUrl: integration.endpointUrl,
      apiKey: sqSecret?.apiKey || '',
    });
    return {
      ok: sqTest.ok,
      httpStatus: sqTest.httpStatus,
      latencyMs: sqTest.latencyMs,
      lifecycleStatus: sqTest.ok ? 'PROVIDER_ACCEPTED' : sqTest.httpStatus ? 'FAILED' : 'NOT_CONFIGURED',
      message: sqTest.message,
    };
  }

  const startedAt = Date.now();
  try {
    const secret = resolveIntegrationSecret(integration);
    const headers: Record<string, string> = { 'User-Agent': 'Rektrs-POS-HealthCheck/4.0' };
    if (secret) {
      headers['Authorization'] = `Bearer ${secret}`;
    }
    const resp = await safeOutboundFetch(urlCheck.url.toString(), {
      method: 'HEAD',
      headers,
      timeoutMs: 5000,
      requireHttpsInProd: true,
    });
    const latencyMs = Date.now() - startedAt;
    const authenticatedOk = resp.ok;
    const reachableOnly = resp.status === 405 || resp.status === 401 || resp.status === 403;
    const ok = authenticatedOk || reachableOnly;
    const lifecycleStatus: ProviderLifecycleStatus = authenticatedOk
      ? 'PROVIDER_ACCEPTED'
      : reachableOnly
        ? 'CONNECTION_TESTED'
        : 'FAILED';
    return {
      ok,
      httpStatus: resp.status,
      latencyMs,
      lifecycleStatus,
      message: authenticatedOk
        ? `Endpoint verified and accepted credentials (HTTP ${resp.status} in ${latencyMs}ms).`
        : reachableOnly
          ? `Endpoint reachable (HTTP ${resp.status} in ${latencyMs}ms); provider auth/method check required before live sync.`
          : `Endpoint returned HTTP ${resp.status} in ${latencyMs}ms.`,
    };
  } catch (err) {
    return {
      ok: false,
      httpStatus: null,
      latencyMs: Date.now() - startedAt,
      lifecycleStatus: 'FAILED',
      message: err instanceof Error ? `Connection failed: ${err.message}` : 'Connection failed.',
    };
  }
}
