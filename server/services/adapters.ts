import { decryptByocSecret, maskSecret } from '../../src/lib/crypto-vault.ts';
import type { StoredBranchIntegrationRow } from '../../src/db/repository.ts';
import { computeHmacSha256Hex, validateOutboundHttpUrl } from './security.ts';

export interface AdapterDeliveryResult {
  delivered: boolean;
  status: 'SENT' | 'SYNCED' | 'UNCONFIGURED' | 'PENDING_LOCAL_IMS' | 'FAILED';
  httpStatus?: number;
  message: string;
  externalRef?: string;
}

export const SUPPORTED_INTEGRATION_PROVIDERS: Array<{
  providerId: string;
  label: string;
  category: 'PAYMENT' | 'FISCAL' | 'WHATSAPP' | 'NVR' | 'AGGREGATOR';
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
    label: 'WhatsApp Cloud API / Sendqon Gateway',
    category: 'WHATSAPP',
    defaultEndpointHint: 'https://graph.facebook.com/v20.0/{PHONE_NUMBER_ID}/messages',
    webhookPathSegment: 'whatsapp',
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
      secretPreview = maskSecret(decryptByocSecret(row.encryptedSecretJson));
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
 * Real HTTP WhatsApp / Sendqon adapter.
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
      message: 'WhatsApp Cloud API is not configured. Add live credentials in Integrations to deliver messages.',
    };
  }

  const urlCheck = await validateOutboundHttpUrl(integration.endpointUrl);
  if (!urlCheck.ok) {
    return {
      delivered: false,
      status: 'FAILED',
      message: `Blocked destination URL: ${urlCheck.reason}`,
    };
  }

  const token = resolveIntegrationSecret(integration);
  if (!token) {
    return {
      delivered: false,
      status: 'UNCONFIGURED',
      message: 'WhatsApp API access token is missing or needs re-entry.',
    };
  }

  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 5000);
  try {
    const isMetaGraph = urlCheck.url.hostname.includes('graph.facebook.com');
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

    const resp = await fetch(urlCheck.url.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'Rektrs-POS-Adapter/4.0',
      },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    clearTimeout(timeout);

    if (resp.ok) {
      return {
        delivered: true,
        status: 'SENT',
        httpStatus: resp.status,
        message: `Delivered via WhatsApp HTTP gateway (HTTP ${resp.status}).`,
      };
    }
    return {
      delivered: false,
      status: 'FAILED',
      httpStatus: resp.status,
      message: `WhatsApp gateway returned HTTP ${resp.status}.`,
    };
  } catch (err) {
    clearTimeout(timeout);
    return {
      delivered: false,
      status: 'FAILED',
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
      message: 'Fiscal Tax API endpoint is not configured. Invoices remain queued until live PRA/FBR/ZATCA credentials are added.',
    };
  }

  const urlCheck = await validateOutboundHttpUrl(integration.endpointUrl);
  if (!urlCheck.ok) {
    return {
      delivered: false,
      status: 'FAILED',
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

  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 5000);
  try {
    const resp = await fetch(urlCheck.url.toString(), {
      method: 'POST',
      headers,
      body: bodyJson,
      signal: ctrl.signal,
    });
    clearTimeout(timeout);
    if (resp.ok) {
      let authorityRef: string | undefined;
      try {
        const parsed = (await resp.json()) as {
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
      httpStatus: resp.status,
      message: `Fiscal endpoint rejected invoice with HTTP ${resp.status}.`,
    };
  } catch (err) {
    clearTimeout(timeout);
    return {
      delivered: false,
      status: 'FAILED',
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
      message: `${params.providerId} live merchant credentials are not configured. Configure endpoint & signing secret in Integrations, or record payment manually.`,
    };
  }

  const urlCheck = await validateOutboundHttpUrl(integration.endpointUrl);
  if (!urlCheck.ok) {
    return {
      delivered: false,
      status: 'FAILED',
      message: `Blocked payment gateway URL: ${urlCheck.reason}`,
    };
  }

  const secret = resolveIntegrationSecret(integration);
  if (!secret) {
    return {
      delivered: false,
      status: 'UNCONFIGURED',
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

  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 5000);
  try {
    const resp = await fetch(urlCheck.url.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${secret}`,
        'X-Webhook-Signature': `sha256=${sig}`,
        'User-Agent': 'Rektrs-Payment-Adapter/4.0',
      },
      body: payload,
      signal: ctrl.signal,
    });
    clearTimeout(timeout);
    if (resp.ok) {
      return {
        delivered: true,
        status: 'SENT',
        httpStatus: resp.status,
        externalRef: params.orderRef,
        message: `${params.providerId} gateway accepted request (HTTP ${resp.status}).`,
      };
    }
    return {
      delivered: false,
      status: 'FAILED',
      httpStatus: resp.status,
      message: `${params.providerId} gateway returned HTTP ${resp.status}.`,
    };
  } catch (err) {
    clearTimeout(timeout);
    return {
      delivered: false,
      status: 'FAILED',
      message: err instanceof Error ? `Payment gateway unreachable: ${err.message}` : 'Payment gateway unreachable.',
    };
  }
}

/**
 * Live connectivity test for a configured branch integration endpoint.
 */
export async function testBranchIntegrationConnection(
  integration: StoredBranchIntegrationRow
): Promise<{ ok: boolean; httpStatus: number | null; latencyMs: number; message: string }> {
  if (!integration.endpointUrl.trim()) {
    return {
      ok: false,
      httpStatus: null,
      latencyMs: 0,
      message: 'No live endpoint URL configured yet.',
    };
  }

  const urlCheck = await validateOutboundHttpUrl(integration.endpointUrl);
  if (!urlCheck.ok) {
    return {
      ok: false,
      httpStatus: null,
      latencyMs: 0,
      message: urlCheck.reason,
    };
  }

  const startedAt = Date.now();
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 4500);
  try {
    const secret = resolveIntegrationSecret(integration);
    const headers: Record<string, string> = { 'User-Agent': 'Rektrs-POS-HealthCheck/4.0' };
    if (secret) {
      headers['Authorization'] = `Bearer ${secret}`;
    }
    const resp = await fetch(urlCheck.url.toString(), {
      method: 'HEAD',
      headers,
      signal: ctrl.signal,
    });
    clearTimeout(timeout);
    const latencyMs = Date.now() - startedAt;
    // Some APIs reject HEAD with 405 Method Not Allowed while still proving live reachability
    const reachable = resp.ok || resp.status === 405 || resp.status === 401 || resp.status === 403;
    return {
      ok: reachable,
      httpStatus: resp.status,
      latencyMs,
      message: reachable
        ? `Endpoint reachable (HTTP ${resp.status} in ${latencyMs}ms).`
        : `Endpoint returned HTTP ${resp.status} in ${latencyMs}ms.`,
    };
  } catch (err) {
    clearTimeout(timeout);
    return {
      ok: false,
      httpStatus: null,
      latencyMs: Date.now() - startedAt,
      message: err instanceof Error ? `Connection failed: ${err.message}` : 'Connection failed.',
    };
  }
}
