import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  KeyRound,
  QrCode,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Store,
  Upload,
  Webhook,
  Wifi,
  XCircle,
} from 'lucide-react';
import type { BranchIntegrationConfig, SystemContextPayload, WebhookEventSummary } from '../types/rektrs';
import { PaymentGatewaysStudio } from './PaymentGatewaysStudio';
import { FiscalAndZatcaStudio } from './FiscalAndZatcaStudio';
import { FoodpandaMiddlewareConsole } from './FoodpandaMiddlewareConsole';
import { GeminiApiSetupPanel } from './GeminiApiSetupPanel';

interface OutboxJobItem {
  id: string;
  providerId: string;
  jobType: string;
  referenceId: string;
  status: 'PENDING' | 'RETRYING' | 'SUCCEEDED' | 'DEAD_LETTER';
  attempts: number;
  maxAttempts: number;
  lastError?: string | null;
  updatedAt: string;
}

interface FiscalUsinItem {
  id: string;
  orderNumber: string;
  authority: string;
  usin: string;
  endpointMode: string;
  status: string;
  totalPaisa: number;
  qrPayload: string;
}

interface PaymentTxnPreview {
  id: string;
  provider: string;
  mode: string;
  merchantTxnRef: string;
  amountPaisa: number;
  status: string;
  qrPayload: string;
}

interface ProviderSpec {
  providerId: string;
  label: string;
  category: 'PAYMENT' | 'FISCAL' | 'WHATSAPP' | 'NVR' | 'AGGREGATOR' | 'AI';
  defaultEndpointHint: string;
  webhookPathSegment: string;
  merchantIdLabel?: string;
  merchantIdPlaceholder?: string;
  secretLabel?: string;
}

type CategoryFilter = 'ALL' | 'AGGREGATOR' | 'PAYMENT' | 'OPS' | 'AI';

interface Props {
  ctx: SystemContextPayload;
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onContextUpdated: (next: SystemContextPayload) => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

function getAggregatorBadgeStyle(providerId: string): { bg: string; text: string; short: string } | null {
  if (providerId === 'FOODPANDA') {
    return { bg: 'bg-[#D70F64] text-white', text: 'text-[#D70F64]', short: 'FOODPANDA' };
  }
  if (providerId === 'YANGO_FOOD') {
    return { bg: 'bg-[#FACC15] text-slate-950', text: 'text-amber-700', short: 'YANGO FOOD' };
  }
  if (providerId === 'KRAVE_MART') {
    return { bg: 'bg-[#7C3AED] text-white', text: 'text-violet-700', short: 'KRAVE MART' };
  }
  return null;
}

function generateStrongHexSecret(bytes = 32): string {
  const arr = new Uint8Array(bytes);
  window.crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

export const IntegrationsHubView: React.FC<Props> = ({
  ctx,
  apiFetch,
  onContextUpdated,
  onNotify,
}) => {
  const [providers, setProviders] = useState<ProviderSpec[]>([]);
  const [integrations, setIntegrations] = useState<BranchIntegrationConfig[]>(
    ctx.branchIntegrations || []
  );
  const [webhookEvents, setWebhookEvents] = useState<WebhookEventSummary[]>(
    ctx.webhookEvents || []
  );
  const [loading, setLoading] = useState(true);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('ALL');
  const [editingProvider, setEditingProvider] = useState<string | null>(null);
  const [endpointUrl, setEndpointUrl] = useState('');
  const [merchantId, setMerchantId] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [generatedSecretVisible, setGeneratedSecretVisible] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [verifyingHmacId, setVerifyingHmacId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [outboxJobs, setOutboxJobs] = useState<OutboxJobItem[]>([]);
  const [fiscalRecords, setFiscalRecords] = useState<FiscalUsinItem[]>([]);
  const [paymentTxns, setPaymentTxns] = useState<PaymentTxnPreview[]>([]);
  const [opsBusy, setOpsBusy] = useState<string | null>(null);
  const [qrProvider, setQrProvider] = useState<'RAAST' | 'JAZZCASH' | 'EASYPAISA'>('RAAST');
  const [qrAmountPkr, setQrAmountPkr] = useState('1500');
  const [lastQrTxn, setLastQrTxn] = useState<PaymentTxnPreview | null>(null);

  const loadIntegrations = async () => {
    setLoading(true);
    try {
      const [res, outboxRes] = await Promise.all([
        apiFetch('/api/v1/integrations'),
        apiFetch('/api/v1/integrations/outbox'),
      ]);
      if (res.ok) {
        const data = await res.json();
        setProviders(data.providers || []);
        setIntegrations(data.integrations || []);
        setWebhookEvents(data.webhookEvents || []);
      }
      if (outboxRes.ok) {
        const ob = await outboxRes.json();
        setOutboxJobs(ob.outboxJobs || []);
        setFiscalRecords(ob.fiscalRecords || []);
        setPaymentTxns(ob.paymentTxns || []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadIntegrations();
  }, [ctx.tenantId]);

  const handleCatalogPush = async (platform: 'FOODPANDA' | 'YANGO_FOOD' | 'KRAVE_MART') => {
    setOpsBusy(`push-${platform}`);
    try {
      const res = await apiFetch('/api/v1/aggregators/catalog/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.message || 'Catalog push failed.', 'error');
        return;
      }
      if (data.context) onContextUpdated(data.context);
      await loadIntegrations();
      onNotify(`${platform} catalog pushed (${data.itemsCount} items · ${data.oauthStatus}).`, 'success');
    } catch {
      onNotify('Network error pushing aggregator catalog.', 'error');
    } finally {
      setOpsBusy(null);
    }
  };

  const handleBusyModeSync = async (platform: 'FOODPANDA' | 'YANGO_FOOD', busyModeMinutes: number, paused = false) => {
    setOpsBusy(`busy-${platform}`);
    try {
      const res = await apiFetch('/api/v1/aggregators/hours/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform, paused, busyModeMinutes }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.message || 'Opening hours sync failed.', 'error');
        return;
      }
      if (data.context) onContextUpdated(data.context);
      await loadIntegrations();
      onNotify(
        `${platform} synced: ${data.hoursPayload?.availabilityState || 'UPDATED'} (${busyModeMinutes}m delay).`,
        'success'
      );
    } catch {
      onNotify('Network error syncing busy mode.', 'error');
    } finally {
      setOpsBusy(null);
    }
  };

  const handleGeneratePaymentQr = async () => {
    const pkr = Number(qrAmountPkr);
    if (!Number.isFinite(pkr) || pkr < 1) {
      onNotify('Enter a valid amount in PKR (>= Rs 1).', 'error');
      return;
    }
    setOpsBusy('payment-qr');
    try {
      const res = await apiFetch('/api/v1/payments/initiate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: qrProvider,
          mode: 'DYNAMIC_QR',
          amountPaisa: Math.round(pkr * 100),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.message || 'Failed to generate dynamic QR.', 'error');
        return;
      }
      setLastQrTxn(data.txn);
      await loadIntegrations();
      onNotify(`${qrProvider} Dynamic QR broadcast to Customer Pole Display (${data.txn.merchantTxnRef}).`, 'success');
    } catch {
      onNotify('Network error initiating dynamic payment QR.', 'error');
    } finally {
      setOpsBusy(null);
    }
  };

  const handleRetryOutboxJob = async (jobId: string) => {
    setOpsBusy(`retry-${jobId}`);
    try {
      const res = await apiFetch(`/api/v1/integrations/outbox/${jobId}/retry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (res.ok) {
        if (data.context) onContextUpdated(data.context);
        await loadIntegrations();
        onNotify(`Outbox job ${jobId} retried -> ${data.job?.status || 'UPDATED'}.`, 'success');
      } else {
        onNotify(data.error || 'Failed to retry outbox job.', 'error');
      }
    } finally {
      setOpsBusy(null);
    }
  };

  const openEditor = (spec: ProviderSpec) => {
    const existing = integrations.find((i) => i.providerId === spec.providerId);
    setEditingProvider(spec.providerId);
    setEndpointUrl(existing?.endpointUrl || '');
    setMerchantId(existing?.merchantId || '');
    setSecretKey('');
    setGeneratedSecretVisible(false);
    setEnabled(existing ? existing.enabled : true);
  };

  const handleGenerateSecret = () => {
    const generated = generateStrongHexSecret(32);
    setSecretKey(generated);
    setGeneratedSecretVisible(true);
    onNotify('Generated 256-bit signing secret. Copy it into your partner portal before saving.', 'info');
  };

  const handleSave = async (spec: ProviderSpec) => {
    setSaving(true);
    try {
      const res = await apiFetch('/api/v1/integrations/configure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          providerId: spec.providerId,
          endpointUrl: endpointUrl.trim(),
          merchantId: merchantId.trim(),
          secretKey: secretKey.trim() || undefined,
          enabled,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data?.message || 'Failed to save integration configuration.', 'error');
        return;
      }
      if (data.context) onContextUpdated(data.context);
      await loadIntegrations();
      setEditingProvider(null);
      setSecretKey('');
      setGeneratedSecretVisible(false);
      onNotify(`${spec.label} credentials saved and encrypted in Cloud SQL.`, 'success');
    } catch {
      onNotify('Network error saving integration configuration.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (providerId: string) => {
    setTestingId(providerId);
    try {
      const res = await apiFetch('/api/v1/integrations/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ providerId }),
      });
      const data = await res.json();
      if (data.context) onContextUpdated(data.context);
      await loadIntegrations();
      onNotify(
        data.message || (data.ok ? 'Connection verified.' : 'Endpoint test failed.'),
        data.ok ? 'success' : 'error'
      );
    } catch {
      onNotify('Network error running live connectivity test.', 'error');
    } finally {
      setTestingId(null);
    }
  };

  const handleVerifyWebhookSecret = async (providerId: string) => {
    setVerifyingHmacId(providerId);
    try {
      const res = await apiFetch('/api/v1/integrations/verify-webhook-secret', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ providerId }),
      });
      const data = await res.json();
      await loadIntegrations();
      onNotify(
        data.message || (data.ok ? 'HMAC signing secret verified.' : 'Secret verification failed.'),
        data.ok ? 'success' : 'error'
      );
    } catch {
      onNotify('Network error verifying signing secret.', 'error');
    } finally {
      setVerifyingHmacId(null);
    }
  };

  const copyText = (value: string, key: string, label: string) => {
    void navigator.clipboard?.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
    onNotify(`${label} copied to clipboard.`, 'info');
  };

  const tenantId = ctx.tenantId || 'rektrs-flagship';
  const configuredCount = integrations.filter((i) => i.status === 'CONFIGURED' && i.enabled).length;
  const errorCount = integrations.filter((i) => i.status === 'ERROR').length;

  const aggregatorProviders = providers.filter((p) => p.category === 'AGGREGATOR');
  const paymentProviders = providers.filter((p) => p.category === 'PAYMENT');
  const opsProviders = providers.filter((p) => p.category !== 'AGGREGATOR' && p.category !== 'PAYMENT' && p.providerId !== 'WHATSAPP_CLOUD');

  const aggregatorLiveCount = aggregatorProviders.filter((p) => {
    const cfg = integrations.find((i) => i.providerId === p.providerId);
    return cfg?.status === 'CONFIGURED' && cfg.enabled;
  }).length;

  const visibleProviders = providers.filter((p) => p.providerId !== 'WHATSAPP_CLOUD').filter((p) => {
    if (categoryFilter === 'AGGREGATOR') return p.category === 'AGGREGATOR';
    if (categoryFilter === 'PAYMENT') return p.category === 'PAYMENT';
    if (categoryFilter === 'OPS') return p.category !== 'AGGREGATOR' && p.category !== 'PAYMENT' && p.providerId !== 'WHATSAPP_CLOUD';
    if (categoryFilter === 'AI') return false;
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Header & Refresh */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-lg font-bold text-slate-950 tracking-tight">
            Live Integrations & Delivery Aggregator Plugins
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure encrypted live credentials for Gemini AI, Foodpanda, Yango Food, Krave Mart, payment rails, fiscal APIs and CCTV webhooks. Sendqon WhatsApp/SMS is configured in Sendqon Automations, API Setup tab.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadIntegrations()}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 cursor-pointer self-start"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Status
        </button>
      </div>

      {/* Vault & KPI Summary */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Delivery Plugins Live
          </div>
          <div className="text-2xl font-bold text-slate-950 mt-1 tabular-nums">
            {aggregatorLiveCount} / {aggregatorProviders.length || 3}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Foodpanda · Yango Food · Krave Mart
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            All Active Adapters
          </div>
          <div className="text-2xl font-bold text-slate-950 mt-1 tabular-nums">
            {configuredCount} / {providers.length || 10}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {errorCount > 0
              ? `${errorCount} adapter(s) reported errors`
              : 'Real HTTP adapters · zero mock fallbacks'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Secret Vault Encryption
          </div>
          <div className="flex items-center gap-2 mt-1">
            {ctx.vaultPersistentKeyConfigured ? (
              <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0" />
            ) : (
              <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0" />
            )}
            <span className="text-sm font-bold text-slate-900 leading-tight">
              {ctx.vaultPersistentKeyConfigured ? 'AES-256-GCM Locked' : 'Ephemeral Dev Key'}
            </span>
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {ctx.vaultPersistentKeyConfigured
              ? 'Persistent server encryption key active.'
              : 'Configure persistent vault key for production.'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Signed Webhook Events
          </div>
          <div className="text-2xl font-bold text-slate-950 mt-1 tabular-nums">
            {webhookEvents.length}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Constant-time HMAC-SHA256 &amp; Bearer auth
          </div>
        </div>
      </div>

      {/* Category Filter Bar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        {[
          { id: 'ALL' as const, label: 'All Integrations', count: providers.length },
          { id: 'AGGREGATOR' as const, label: 'Delivery Aggregators', count: aggregatorProviders.length },
          { id: 'PAYMENT' as const, label: 'Payment Gateways', count: paymentProviders.length },
          { id: 'OPS' as const, label: 'Fiscal & NVR', count: opsProviders.length },
          { id: 'AI' as const, label: 'Gemini AI', count: 1 },
        ].map((tab) => {
          const active = categoryFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCategoryFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer tabular-nums ${
                active
                  ? 'bg-slate-950 text-white border-slate-950'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {tab.label} ({tab.count})
            </button>
          );
        })}
      </div>

      {(categoryFilter === 'ALL' || categoryFilter === 'AI') && (
        <GeminiApiSetupPanel apiFetch={apiFetch} onNotify={(msg) => onNotify(msg, 'success')} />
      )}

      {(categoryFilter === 'ALL' || categoryFilter === 'PAYMENT') && (
        <PaymentGatewaysStudio
          apiFetch={apiFetch}
          onContextUpdated={onContextUpdated}
          onNotify={onNotify}
        />
      )}

      {(categoryFilter === 'ALL' || categoryFilter === 'OPS') && (
        <FiscalAndZatcaStudio
          apiFetch={apiFetch}
          onContextUpdated={onContextUpdated}
          onNotify={onNotify}
        />
      )}

      {(categoryFilter === 'ALL' || categoryFilter === 'AGGREGATOR') && (
        <FoodpandaMiddlewareConsole
          apiFetch={apiFetch}
          onContextUpdated={onContextUpdated}
          onNotify={onNotify}
        />
      )}

      {/* Provider Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {visibleProviders.map((spec) => {
          const cfg = integrations.find((i) => i.providerId === spec.providerId);
          const status = cfg?.status || 'UNCONFIGURED';
          const isEditing = editingProvider === spec.providerId;
          const isAggregator = spec.category === 'AGGREGATOR';
          const brandBadge = getAggregatorBadgeStyle(spec.providerId);

          const paymentWebhookUrl = `${window.location.origin}/api/v1/webhooks/${spec.webhookPathSegment}/${tenantId}`;
          const dispatchWebhookUrl = `${window.location.origin}/api/v1/webhooks/aggregators/${spec.webhookPathSegment}/dispatch`;
          const statusWebhookUrl = `${window.location.origin}/api/v1/webhooks/aggregators/${spec.webhookPathSegment}/status`;

          const statusStyles =
            status === 'CONFIGURED' && cfg?.enabled
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : status === 'ERROR'
                ? 'bg-rose-50 text-rose-800 border-rose-200'
                : 'bg-amber-50 text-amber-800 border-amber-200';

          const statusLabel =
            status === 'CONFIGURED' && cfg?.enabled
              ? 'CONFIGURED'
              : status === 'ERROR'
                ? 'CONNECTION ERROR'
                : 'UNCONFIGURED';

          return (
            <div
              key={spec.providerId}
              className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      {brandBadge ? (
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded ${brandBadge.bg}`}
                        >
                          <Store className="w-3 h-3" />
                          {brandBadge.short}
                        </span>
                      ) : (
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          {spec.category}
                        </span>
                      )}
                      {isAggregator && (
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          POS Plugin API
                        </span>
                      )}
                    </div>
                    <h3 className="text-sm font-bold text-slate-950">{spec.label}</h3>
                  </div>
                  <span
                    className={`px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded-md border shrink-0 ${statusStyles}`}
                  >
                    {statusLabel}
                  </span>
                </div>

                {!isEditing ? (
                  <div className="space-y-1.5 text-xs text-slate-600">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">API Base Endpoint:</span>
                      <span className="font-mono text-[11px] truncate max-w-[260px] text-slate-800">
                        {cfg?.endpointUrl || 'Not set'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">{spec.merchantIdLabel || 'Merchant / ID'}:</span>
                      <span className="font-mono text-[11px] text-slate-800">
                        {cfg?.merchantId || 'Not set'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">{spec.secretLabel || 'API / HMAC Secret'}:</span>
                      <span className="font-mono text-[11px] text-slate-800">
                        {cfg?.secretPreview || 'None stored'}
                      </span>
                    </div>

                    {cfg?.lastError && (
                      <div className="p-2 rounded-md bg-rose-50 border border-rose-200 text-[11px] text-rose-700 mt-1">
                        {cfg.lastError}
                      </div>
                    )}
                    {cfg?.lastTestedAt && !cfg.lastError && (
                      <div className="text-[11px] text-emerald-700 flex items-center gap-1 pt-0.5 tabular-nums">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Verified HTTP {cfg.lastHttpStatus ?? 200} ·{' '}
                        {new Date(cfg.lastTestedAt).toLocaleTimeString()}
                      </div>
                    )}

                    {/* Delivery Aggregator Two-Way Webhook Endpoints */}
                    {isAggregator && (
                      <div className="mt-2 pt-2.5 border-t border-slate-100 space-y-2">
                        <div>
                          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                            <span className="inline-flex items-center gap-1">
                              <Webhook className="w-3 h-3" /> Order Dispatch Webhook (POST)
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                copyText(dispatchWebhookUrl, `${spec.providerId}-dispatch`, 'Dispatch webhook URL')
                              }
                              className="inline-flex items-center gap-1 text-slate-700 hover:text-emerald-700 cursor-pointer"
                            >
                              <Copy className="w-3 h-3" />
                              {copiedKey === `${spec.providerId}-dispatch` ? 'Copied' : 'Copy'}
                            </button>
                          </div>
                          <div className="px-2 py-1 rounded-md bg-slate-50 border border-slate-200 font-mono text-[10px] text-slate-700 truncate">
                            {dispatchWebhookUrl}
                          </div>
                        </div>

                        <div>
                          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                            <span className="inline-flex items-center gap-1">
                              <Webhook className="w-3 h-3" /> Rider &amp; Cancel Status Webhook (PUT)
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                copyText(statusWebhookUrl, `${spec.providerId}-status`, 'Status webhook URL')
                              }
                              className="inline-flex items-center gap-1 text-slate-700 hover:text-emerald-700 cursor-pointer"
                            >
                              <Copy className="w-3 h-3" />
                              {copiedKey === `${spec.providerId}-status` ? 'Copied' : 'Copy'}
                            </button>
                          </div>
                          <div className="px-2 py-1 rounded-md bg-slate-50 border border-slate-200 font-mono text-[10px] text-slate-700 truncate">
                            {statusWebhookUrl}
                          </div>
                        </div>

                        <div className="flex items-center justify-between px-2 py-1 rounded-md bg-slate-50 border border-slate-200 text-[10px]">
                          <span className="text-slate-500 font-medium">
                            Required Header:{' '}
                            <span className="font-mono text-slate-800">X-Tenant-ID: {tenantId}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => copyText(tenantId, `${spec.providerId}-tenant`, 'Tenant ID')}
                            className="inline-flex items-center gap-1 font-semibold text-slate-700 hover:text-emerald-700 cursor-pointer"
                          >
                            <Copy className="w-3 h-3" />
                            {copiedKey === `${spec.providerId}-tenant` ? 'Copied' : 'Copy ID'}
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Payment Gateway Inbound Webhook */}
                    {spec.category === 'PAYMENT' && (
                      <div className="mt-2 pt-2 border-t border-slate-100">
                        <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                          <span className="inline-flex items-center gap-1">
                            <Webhook className="w-3 h-3" /> Inbound HMAC Webhook URL
                          </span>
                          <button
                            type="button"
                            onClick={() => copyText(paymentWebhookUrl, spec.providerId, 'Webhook callback URL')}
                            className="inline-flex items-center gap-1 text-slate-700 hover:text-emerald-700 cursor-pointer"
                          >
                            <Copy className="w-3 h-3" />
                            {copiedKey === spec.providerId ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                        <div className="px-2 py-1 rounded-md bg-slate-50 border border-slate-200 font-mono text-[10px] text-slate-600 truncate">
                          {paymentWebhookUrl}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2.5 pt-1">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        {isAggregator ? 'Partner Plugin API Base URL (HTTPS)' : 'Live HTTPS Endpoint URL'}
                      </label>
                      <input
                        type="url"
                        value={endpointUrl}
                        onChange={(e) => setEndpointUrl(e.target.value)}
                        placeholder={spec.defaultEndpointHint}
                        className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:border-slate-900"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          {spec.merchantIdLabel || 'Merchant / POS ID'}
                        </label>
                        <input
                          type="text"
                          value={merchantId}
                          onChange={(e) => setMerchantId(e.target.value)}
                          placeholder={spec.merchantIdPlaceholder || 'e.g. MERCH-9941'}
                          className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:border-slate-900"
                        />
                      </div>
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="block text-[11px] font-semibold text-slate-700">
                            {spec.secretLabel || 'API Key / HMAC Secret'}
                          </label>
                          <button
                            type="button"
                            onClick={handleGenerateSecret}
                            className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer"
                          >
                            <Sparkles className="w-3 h-3" />
                            Generate Secret
                          </button>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <input
                            type={generatedSecretVisible ? 'text' : 'password'}
                            value={secretKey}
                            onChange={(e) => {
                              setSecretKey(e.target.value);
                              if (generatedSecretVisible) setGeneratedSecretVisible(false);
                            }}
                            placeholder={cfg?.secretPreview ? 'Leave blank to keep existing' : 'Paste or generate secret'}
                            className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:border-slate-900"
                          />
                          {generatedSecretVisible && secretKey && (
                            <button
                              type="button"
                              onClick={() => copyText(secretKey, `gen-${spec.providerId}`, 'Generated secret')}
                              className="px-2 py-1.5 text-[11px] font-semibold border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50 shrink-0 cursor-pointer"
                              title="Copy generated secret"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                    {isAggregator && (
                      <p className="text-[11px] text-slate-500">
                        Inbound webhooks verify <span className="font-mono text-slate-700">X-Signature-256</span> (HMAC-SHA256) or <span className="font-mono text-slate-700">Authorization: Bearer</span> against this encrypted secret, and outbound status callbacks attach it automatically.
                      </p>
                    )}
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={(e) => setEnabled(e.target.checked)}
                      />
                      Enable live outbound callbacks &amp; signed webhook processing
                    </label>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
                {isEditing ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingProvider(null);
                        setGeneratedSecretVisible(false);
                      }}
                      className="px-3 py-1.5 text-xs font-semibold rounded-md border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSave(spec)}
                      className="px-3 py-1.5 text-xs font-semibold rounded-md bg-slate-950 text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                    >
                      {saving ? 'Encrypting...' : 'Save Credentials'}
                    </button>
                  </>
                ) : (
                  <>
                    {cfg?.secretPreview && (
                      <button
                        type="button"
                        disabled={verifyingHmacId === spec.providerId}
                        onClick={() => void handleVerifyWebhookSecret(spec.providerId)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        {verifyingHmacId === spec.providerId ? 'Verifying...' : 'Verify HMAC Secret'}
                      </button>
                    )}
                    {cfg?.endpointUrl && (
                      <button
                        type="button"
                        disabled={testingId === spec.providerId}
                        onClick={() => void handleTest(spec.providerId)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                      >
                        <Wifi className="w-3.5 h-3.5" />
                        {testingId === spec.providerId ? 'Testing...' : 'Test Live Endpoint'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openEditor(spec)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-slate-950 text-white hover:bg-slate-800 cursor-pointer"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      {cfg?.endpointUrl || cfg?.secretPreview ? 'Edit Credentials' : 'Configure'}
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Inbound Webhook Audit Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2">
            <ExternalLink className="w-4 h-4 text-slate-600" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
              Recent Signed Inbound Webhook Deliveries
            </h3>
          </div>
          <span className="text-[11px] font-mono text-slate-500 tabular-nums">
            {webhookEvents.length} logged
          </span>
        </div>

        {webhookEvents.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No inbound payment or delivery aggregator webhooks received yet for this branch. Configure Foodpanda or Yango Food credentials above and point the partner portal to your dispatch and status webhook URLs.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5">Provider</th>
                  <th className="px-4 py-2.5">External Event ID</th>
                  <th className="px-4 py-2.5">Signature</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Received At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {webhookEvents.map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-semibold text-slate-900">{ev.provider}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-700">{ev.externalEventId}</td>
                    <td className="px-4 py-2.5">
                      {ev.signatureVerified ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Verified
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-rose-700 font-semibold">
                          <XCircle className="w-3.5 h-3.5" /> Rejected
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-700">{ev.status}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-500 tabular-nums">
                      {new Date(ev.receivedAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Phase 4: Aggregator Catalog Push, Payment Dynamic QR & Non-Blocking Outbox Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Aggregator Operations */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
              <Upload className="w-4 h-4 text-emerald-600" />
              Aggregator Catalog Push &amp; Busy Mode Sync
            </h3>
            <span className="text-[10px] font-mono text-slate-500">OAuth2 /v2/login</span>
          </div>
          <p className="text-xs text-slate-500">
            Push current POS menu pricing (integer paisa formatted) or broadcast +20m kitchen rush busy mode to Foodpanda &amp; Yango Food.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={opsBusy === 'push-FOODPANDA'}
              onClick={() => void handleCatalogPush('FOODPANDA')}
              className="px-3 py-2 text-xs font-semibold rounded-lg bg-[#D70F64] text-white hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              {opsBusy === 'push-FOODPANDA' ? 'Pushing...' : 'Push Foodpanda Menu'}
            </button>
            <button
              type="button"
              disabled={opsBusy === 'push-YANGO_FOOD'}
              onClick={() => void handleCatalogPush('YANGO_FOOD')}
              className="px-3 py-2 text-xs font-semibold rounded-lg bg-[#FACC15] text-slate-950 hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              {opsBusy === 'push-YANGO_FOOD' ? 'Pushing...' : 'Push Yango Menu'}
            </button>
            <button
              type="button"
              disabled={opsBusy === 'busy-FOODPANDA'}
              onClick={() => void handleBusyModeSync('FOODPANDA', 20, false)}
              className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 text-slate-800 hover:bg-slate-50 cursor-pointer"
            >
              <Clock className="w-3.5 h-3.5" />
              Foodpanda Busy (+20m)
            </button>
          </div>
        </div>

        {/* Dynamic Payment QR Test */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
              <QrCode className="w-4 h-4 text-slate-700" />
              Dynamic Payment QR &amp; Pole Display Test (P-04..P-06)
            </h3>
            <span className="text-[10px] font-mono text-slate-500">Acct 1020 Clearing</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Payment Gateway Provider"
              value={qrProvider}
              onChange={(e) => setQrProvider(e.target.value as 'RAAST' | 'JAZZCASH' | 'EASYPAISA')}
              className="px-2.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white text-slate-900"
            >
              <option value="RAAST">Raast Dynamic QR (P-06)</option>
              <option value="JAZZCASH">JazzCash QR (P-04)</option>
              <option value="EASYPAISA">Easypaisa QR (P-05)</option>
            </select>
            <input
              type="number"
              min={1}
              value={qrAmountPkr}
              onChange={(e) => setQrAmountPkr(e.target.value)}
              placeholder="Amount PKR"
              className="w-28 px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg tabular-nums"
            />
            <button
              type="button"
              disabled={opsBusy === 'payment-qr'}
              onClick={() => void handleGeneratePaymentQr()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-950 text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              {opsBusy === 'payment-qr' ? 'Sending...' : 'Generate & Broadcast QR'}
            </button>
          </div>
          {lastQrTxn && (
            <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-bold text-slate-900">
                  {lastQrTxn.provider} · {lastQrTxn.merchantTxnRef}
                </span>
                <span className="font-mono text-emerald-700 font-semibold tabular-nums">
                  Rs {(lastQrTxn.amountPaisa / 100).toFixed(2)} · {lastQrTxn.status}
                </span>
              </div>
              <div className="font-mono text-[10px] text-slate-600 break-all">{lastQrTxn.qrPayload}</div>
            </div>
          )}
        </div>
      </div>

      {/* Non-Blocking Integration Outbox & Fiscal USIN Queue */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
            Non-Blocking Integration Outbox &amp; Fiscal USIN Queue ({outboxJobs.length} jobs · {fiscalRecords.length} USIN · {paymentTxns.length} Payment Txns)
          </h3>
        </div>
        {outboxJobs.length === 0 ? (
          <div className="p-5 text-center text-xs text-slate-500">
            Outbox queue is empty. Fiscal receipts (FBR/PRA localhost:8524), Aggregator 86/Catalog syncs, and Gateway refunds appear here with exponential backoff retry controls.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2">Provider</th>
                  <th className="px-4 py-2">Job Type</th>
                  <th className="px-4 py-2">Reference</th>
                  <th className="px-4 py-2">Status</th>
                  <th className="px-4 py-2">Attempts</th>
                  <th className="px-4 py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {outboxJobs.slice(0, 15).map((job) => (
                  <tr key={job.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2 font-semibold text-slate-900">{job.providerId}</td>
                    <td className="px-4 py-2 font-mono text-[11px] text-slate-700">{job.jobType}</td>
                    <td className="px-4 py-2 font-mono text-[11px] text-slate-600">{job.referenceId}</td>
                    <td className="px-4 py-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          job.status === 'SUCCEEDED'
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : job.status === 'DEAD_LETTER'
                              ? 'bg-rose-50 text-rose-800 border border-rose-200'
                              : 'bg-amber-50 text-amber-800 border border-amber-200'
                        }`}
                      >
                        {job.status}
                      </span>
                    </td>
                    <td className="px-4 py-2 font-mono tabular-nums text-slate-600">
                      {job.attempts} / {job.maxAttempts}
                    </td>
                    <td className="px-4 py-2 text-right">
                      {job.status !== 'SUCCEEDED' && (
                        <button
                          type="button"
                          disabled={opsBusy === `retry-${job.id}`}
                          onClick={() => void handleRetryOutboxJob(job.id)}
                          className="px-2.5 py-1 text-[11px] font-semibold rounded bg-slate-900 text-white hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
                        >
                          {opsBusy === `retry-${job.id}` ? 'Retrying...' : 'Retry Now'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
