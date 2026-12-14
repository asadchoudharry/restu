import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  PlugZap,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  Webhook,
  XCircle,
} from 'lucide-react';

type SendqonChannel = 'whatsapp' | 'waba' | 'sms' | 'auto';

interface SendqonConfigPayload {
  baseUrl: string;
  channel: SendqonChannel;
  waAccountId: number | null;
  fromPhoneId: number | null;
  senderId: number | null;
  enabled: boolean;
  status: string;
  apiKeyConfigured: boolean;
  apiKeyPreview: string | null;
  webhookSecretConfigured: boolean;
  lastHttpStatus: number | null;
  lastError: string | null;
  lastTestedAt: string | null;
}

interface SendqonWebhooksInfo {
  statusUrlPath: string;
  inboundUrlPath: string;
  recommendedEvents: string[];
}

interface SendqonTestResult {
  ok: boolean;
  httpStatus: number | null;
  latencyMs: number;
  message: string;
  errorCode?: string;
  account?: {
    profileName?: string;
    profileEmail?: string;
    workspaceName?: string;
    workspaceHost?: string;
    planName?: string;
    creditsBalance?: number | null;
    tokenName?: string;
    tokenAbilities?: string[];
    tokenExpiresAt?: string | null;
  };
  availableChannels?: string[];
  whatsappAccounts?: Array<{
    id: number;
    phone?: string | null;
    name?: string | null;
    status?: string | null;
  }>;
}

interface Props {
  tenantId: string;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  onStatusChanged?: (connected: boolean, channel: string) => void;
}

export const SendqonApiSetupPanel: React.FC<Props> = ({ tenantId, onNotify, onStatusChanged }) => {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [config, setConfig] = useState<SendqonConfigPayload | null>(null);
  const [webhooks, setWebhooks] = useState<SendqonWebhooksInfo | null>(null);
  const [vaultPersistent, setVaultPersistent] = useState(true);

  const [baseUrl, setBaseUrl] = useState('https://sendqon.rektrs.com/api/v1');
  const [apiKey, setApiKey] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [channel, setChannel] = useState<SendqonChannel>('whatsapp');
  const [waAccountId, setWaAccountId] = useState('');
  const [fromPhoneId, setFromPhoneId] = useState('');
  const [senderId, setSenderId] = useState('');
  const [enabled, setEnabled] = useState(true);

  const [testResult, setTestResult] = useState<SendqonTestResult | null>(null);

  const [livePhone, setLivePhone] = useState('03001234567');
  const [liveChannel, setLiveChannel] = useState<SendqonChannel>('whatsapp');
  const [liveMessage, setLiveMessage] = useState('Assalam-o-Alaikum! Live test message from Zill Bill POS via Sendqon API v1.');
  const [lastDispatchResult, setLastDispatchResult] = useState<{
    delivered: boolean;
    status: string;
    httpStatus?: number;
    externalRef?: string;
    providerStatus?: string;
    message: string;
  } | null>(null);

  const loadConfig = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/v1/integrations/sendqon/config');
      if (res.ok) {
        const data = await res.json();
        const cfg: SendqonConfigPayload = data.config;
        setConfig(cfg);
        setWebhooks(data.webhooks || null);
        setVaultPersistent(Boolean(data.vaultPersistentKeyConfigured));
        setBaseUrl(cfg.baseUrl || 'https://sendqon.rektrs.com/api/v1');
        setChannel(cfg.channel || 'whatsapp');
        setLiveChannel(cfg.channel || 'whatsapp');
        setWaAccountId(cfg.waAccountId ? String(cfg.waAccountId) : '');
        setFromPhoneId(cfg.fromPhoneId ? String(cfg.fromPhoneId) : '');
        setSenderId(cfg.senderId ? String(cfg.senderId) : '');
        setEnabled(cfg.enabled);
        onStatusChanged?.(Boolean(cfg.enabled && cfg.apiKeyConfigured), cfg.channel || 'whatsapp');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadConfig();
  }, [tenantId]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch('/api/v1/integrations/sendqon/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl,
          apiKey: apiKey.trim() || undefined,
          webhookSecret: webhookSecret.trim() || undefined,
          channel,
          waAccountId: waAccountId.trim() ? Number(waAccountId.trim()) : null,
          fromPhoneId: fromPhoneId.trim() ? Number(fromPhoneId.trim()) : null,
          senderId: senderId.trim() ? Number(senderId.trim()) : null,
          enabled,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.message || data.error || 'Failed to save Sendqon API settings.', 'error');
        return;
      }
      setApiKey('');
      setWebhookSecret('');
      onNotify('Sendqon API v1 credentials encrypted & saved.', 'success');
      await loadConfig();
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch('/api/v1/integrations/sendqon/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl,
          apiKey: apiKey.trim() || undefined,
        }),
      });
      const data: SendqonTestResult = await res.json();
      setTestResult(data);
      if (data.ok) {
        onNotify(data.message || 'Sendqon API v1 connected!', 'success');
        await loadConfig();
      } else {
        onNotify(data.message || 'Sendqon connection test failed.', 'error');
      }
    } finally {
      setTesting(false);
    }
  };

  const handleSendLiveTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendingTest(true);
    setLastDispatchResult(null);
    try {
      const res = await fetch('/api/v1/integrations/sendqon/send-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: livePhone,
          channel: liveChannel,
          message: liveMessage,
        }),
      });
      const data = await res.json();
      if (data.delivery) {
        setLastDispatchResult(data.delivery);
      }
      if (res.ok && data.ok) {
        onNotify(data.delivery?.message || 'Live test message accepted by Sendqon!', 'success');
      } else {
        onNotify(data.delivery?.message || data.message || 'Live test send failed.', 'error');
      }
    } finally {
      setSendingTest(false);
    }
  };

  const copyText = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    onNotify('Copied to clipboard.', 'info');
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
        Loading Sendqon API v1 configuration...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Top Status & Quick Links Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
            config?.enabled && config?.apiKeyConfigured
              ? 'bg-emerald-100 text-emerald-700'
              : 'bg-amber-100 text-amber-700'
          }`}>
            <KeyRound className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-bold text-slate-950">Sendqon API v1 Live Gateway</h3>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                config?.status === 'CONNECTED'
                  ? 'bg-emerald-100 text-emerald-800'
                  : config?.enabled && config?.apiKeyConfigured
                    ? 'bg-sky-100 text-sky-800'
                    : 'bg-slate-100 text-slate-600'
              }`}>
                {config?.status || 'UNCONFIGURED'}
              </span>
              {config?.apiKeyPreview && (
                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10px]">
                  Key: {config.apiKeyPreview}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Official Bearer token integration with <code className="font-mono text-slate-700">https://sendqon.rektrs.com/api/v1</code> (WhatsApp Linked Device, WABA, SMS &amp; HMAC-SHA256 signed webhooks).
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <a
            href="https://sendqon.rektrs.com/api"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Sendqon API Docs
          </a>
          <button
            type="button"
            onClick={() => void handleTestConnection()}
            disabled={testing}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
          >
            {testing ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <PlugZap className="w-3.5 h-3.5" />}
            {testing ? 'Testing /me...' : 'Test Live Connection'}
          </button>
        </div>
      </div>

      {!vaultPersistent && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-900">
          <strong>Vault Note:</strong> Set <code className="font-mono">REKTRS_VAULT_MASTER_KEY</code> on your VPS environment so encrypted Sendqon API keys persist cleanly across server restarts.
        </div>
      )}

      {/* Main 2-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* LEFT: API Key & Channel Configuration Form */}
        <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h4 className="text-sm font-bold text-slate-950 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              1. API Key &amp; Channel Settings (AES-256-GCM Vault)
            </h4>
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              Enable Live Dispatch
            </label>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                Sendqon API Base URL
              </label>
              <input
                type="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://sendqon.rektrs.com/api/v1"
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
                required
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                Sendqon Bearer API Key {config?.apiKeyConfigured && <span className="text-emerald-700 normal-case font-semibold">(Saved: {config.apiKeyPreview})</span>}
              </label>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={config?.apiKeyConfigured ? 'Leave blank to keep existing encrypted API key' : 'Paste Authorization Bearer API key from sendqon.rektrs.com'}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Sent as <code className="font-mono">Authorization: Bearer YOUR_API_KEY</code>. Required abilities: <code className="font-mono">account.view</code>, <code className="font-mono">wa.send</code> / <code className="font-mono">waba.send</code> / <code className="font-mono">sms.send</code>.
              </p>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                Default Dispatch Channel
              </label>
              <select
                value={channel}
                onChange={(e) => {
                  const next = e.target.value as SendqonChannel;
                  setChannel(next);
                  setLiveChannel(next);
                }}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-slate-900"
              >
                <option value="whatsapp">WhatsApp Linked Device — POST /api/v1/messages/whatsapp</option>
                <option value="waba">WhatsApp Business API (WABA) — POST /api/v1/messages/waba</option>
                <option value="sms">SMS Gateway — POST /api/v1/messages/sms</option>
                <option value="auto">Connected-Site Auto Routing — POST /api/v1/messages</option>
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                  WA Account ID
                </label>
                <input
                  type="number"
                  min={1}
                  value={waAccountId}
                  onChange={(e) => setWaAccountId(e.target.value)}
                  placeholder="Optional (auto)"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                  WABA Phone ID
                </label>
                <input
                  type="number"
                  min={1}
                  value={fromPhoneId}
                  onChange={(e) => setFromPhoneId(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                  SMS Sender ID
                </label>
                <input
                  type="number"
                  min={1}
                  value={senderId}
                  onChange={(e) => setSenderId(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                Webhook Signing Secret (Optional) {config?.webhookSecretConfigured && <span className="text-emerald-700 normal-case font-semibold">(Configured)</span>}
              </label>
              <input
                type="password"
                value={webhookSecret}
                onChange={(e) => setWebhookSecret(e.target.value)}
                placeholder={config?.webhookSecretConfigured ? 'Leave blank to keep existing webhook secret' : 'Paste Sendqon webhook secret for X-Webhook-Signature HMAC-SHA256'}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-bold rounded-lg bg-slate-950 text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Encrypting & Saving...' : 'Save Sendqon API Settings'}
            </button>
          </div>
        </form>

        {/* RIGHT: Live Connection Diagnostics + Live Test Message */}
        <div className="space-y-4">
          {/* Live Connection Diagnostics */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h4 className="text-sm font-bold text-slate-950 flex items-center gap-1.5">
              <Smartphone className="w-4 h-4 text-emerald-600" />
              2. Live Account &amp; Channel Discovery (<code className="font-mono text-xs">GET /me</code>)
            </h4>

            {testResult ? (
              <div className={`rounded-lg p-3.5 text-xs border ${
                testResult.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                  : 'bg-rose-50 border-rose-200 text-rose-950'
              }`}>
                <div className="flex items-center gap-2 font-bold">
                  {testResult.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  )}
                  <span>{testResult.message}</span>
                </div>

                {testResult.account && (
                  <div className="mt-3 grid grid-cols-2 gap-2 text-[11px]">
                    <div className="bg-white/80 rounded p-2 border border-emerald-100">
                      <div className="text-slate-500">Workspace</div>
                      <div className="font-bold text-slate-900">{testResult.account.workspaceName || '—'}</div>
                    </div>
                    <div className="bg-white/80 rounded p-2 border border-emerald-100">
                      <div className="text-slate-500">Plan &amp; Credits</div>
                      <div className="font-bold text-slate-900">
                        {testResult.account.planName || '—'}
                        {testResult.account.creditsBalance !== null && testResult.account.creditsBalance !== undefined
                          ? ` · ${testResult.account.creditsBalance} credits`
                          : ''}
                      </div>
                    </div>
                    {testResult.availableChannels && testResult.availableChannels.length > 0 && (
                      <div className="col-span-2 bg-white/80 rounded p-2 border border-emerald-100">
                        <div className="text-slate-500 mb-1">Available Channels</div>
                        <div className="flex flex-wrap gap-1">
                          {testResult.availableChannels.map((ch) => (
                            <span key={ch} className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-mono text-[10px] font-bold">
                              {ch}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                    {testResult.whatsappAccounts && testResult.whatsappAccounts.length > 0 && (
                      <div className="col-span-2 bg-white/80 rounded p-2 border border-emerald-100">
                        <div className="text-slate-500 mb-1">Linked WhatsApp Accounts (Click to select WA Account ID)</div>
                        <div className="flex flex-wrap gap-1.5">
                          {testResult.whatsappAccounts.map((acc) => (
                            <button
                              key={acc.id}
                              type="button"
                              onClick={() => {
                                setWaAccountId(String(acc.id));
                                setChannel('whatsapp');
                                onNotify(`Selected WA Account #${acc.id}. Click Save to persist.`, 'info');
                              }}
                              className="px-2 py-1 rounded border border-emerald-300 bg-white hover:bg-emerald-50 text-[11px] font-semibold text-slate-800 cursor-pointer"
                            >
                              #{acc.id} {acc.phone || acc.name || 'WhatsApp'} ({acc.status || 'active'})
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Paste your Sendqon API key and click <strong>Test Live Connection</strong> to verify your Bearer token, check credit balance, and auto-discover linked WhatsApp accounts.
                {config?.lastTestedAt && (
                  <span className="block mt-1 text-[11px] text-slate-400">
                    Last tested: {new Date(config.lastTestedAt).toLocaleString()} (HTTP {config.lastHttpStatus ?? '—'})
                    {config.lastError ? ` · ${config.lastError}` : ''}
                  </span>
                )}
              </p>
            )}
          </div>

          {/* Send Live Test Message */}
          <form onSubmit={handleSendLiveTest} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h4 className="text-sm font-bold text-slate-950 flex items-center gap-1.5">
              <Send className="w-4 h-4 text-emerald-600" />
              3. Send Live Test Message
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                  Recipient Phone (PK or E.164)
                </label>
                <input
                  type="text"
                  value={livePhone}
                  onChange={(e) => setLivePhone(e.target.value)}
                  placeholder="03001234567 or +923001234567"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                  Channel
                </label>
                <select
                  value={liveChannel}
                  onChange={(e) => setLiveChannel(e.target.value as SendqonChannel)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="whatsapp">WhatsApp (/messages/whatsapp)</option>
                  <option value="waba">WABA (/messages/waba)</option>
                  <option value="sms">SMS (/messages/sms)</option>
                  <option value="auto">Auto (/messages)</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                Message Body
              </label>
              <textarea
                rows={2}
                value={liveMessage}
                onChange={(e) => setLiveMessage(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                required
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500">
                Auto-formats Pakistani numbers to E.164 (<code className="font-mono">+92...</code>) with <code className="font-mono">Idempotency-Key</code>.
              </span>
              <button
                type="submit"
                disabled={sendingTest || !config?.apiKeyConfigured}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                {sendingTest ? 'Dispatching...' : 'Send Live Test'}
              </button>
            </div>
            {lastDispatchResult && (
              <div className={`rounded-lg p-3 text-xs border ${
                lastDispatchResult.delivered
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}>
                <strong>{lastDispatchResult.delivered ? 'Accepted by Sendqon:' : 'Dispatch Failed:'}</strong>{' '}
                {lastDispatchResult.message}
              </div>
            )}
          </form>
        </div>
      </div>

      {/* Signed Webhook Endpoints Card */}
      {webhooks && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h4 className="text-sm font-bold text-slate-950 flex items-center gap-1.5">
              <Webhook className="w-4 h-4 text-emerald-600" />
              4. Signed Webhook Endpoints (Paste in Sendqon Dashboard → Webhooks)
            </h4>
            <span className="text-[11px] text-slate-500">
              Verifies <code className="font-mono">X-Webhook-Signature: t=...,v1=...</code> (HMAC-SHA256)
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
              <div className="text-[11px] font-bold text-slate-700 mb-1">Delivery Status &amp; R-47 Canceled Webhook</div>
              <div className="flex items-center gap-2">
                <code className="text-[11px] font-mono text-slate-800 break-all flex-1">
                  {origin}{webhooks.statusUrlPath}
                </code>
                <button
                  type="button"
                  onClick={() => copyText('status', `${origin}${webhooks.statusUrlPath}`)}
                  className="p-1.5 rounded border border-slate-300 bg-white hover:bg-slate-100 cursor-pointer"
                  title="Copy Status Webhook URL"
                >
                  <Copy className="w-3.5 h-3.5 text-slate-700" />
                </button>
              </div>
              {copiedKey === 'status' && <div className="text-[10px] text-emerald-700 mt-1 font-semibold">Copied!</div>}
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
              <div className="text-[11px] font-bold text-slate-700 mb-1">Inbound Reply &amp; STOP Opt-Out Webhook</div>
              <div className="flex items-center gap-2">
                <code className="text-[11px] font-mono text-slate-800 break-all flex-1">
                  {origin}{webhooks.inboundUrlPath}
                </code>
                <button
                  type="button"
                  onClick={() => copyText('inbound', `${origin}${webhooks.inboundUrlPath}`)}
                  className="p-1.5 rounded border border-slate-300 bg-white hover:bg-slate-100 cursor-pointer"
                  title="Copy Inbound Webhook URL"
                >
                  <Copy className="w-3.5 h-3.5 text-slate-700" />
                </button>
              </div>
              {copiedKey === 'inbound' && <div className="text-[10px] text-emerald-700 mt-1 font-semibold">Copied!</div>}
            </div>
          </div>
          <div className="text-[11px] text-slate-500">
            <strong>Subscribe to Sendqon events:</strong>{' '}
            <span className="font-mono text-slate-700">{webhooks.recommendedEvents.join(', ')}</span>
          </div>
        </div>
      )}
    </div>
  );
};
