import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  CreditCard,
  QrCode,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
  Smartphone,
  Wallet,
  XCircle,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs';

type ProviderId = 'JAZZCASH' | 'EASYPAISA' | 'PAYFAST' | 'RAAST';
type EnvMode = 'SANDBOX' | 'PRODUCTION';
type InitMode = 'DYNAMIC_QR' | 'MWALLET' | 'OTC' | 'HOSTED_CHECKOUT' | 'RAAST_RTP';

interface GatewayConfigRow {
  provider: ProviderId;
  enabled: boolean;
  status: string;
  environment: EnvMode;
  baseUrl: string;
  officialEndpoints: { sandbox: string; production: string };
  merchantId: string;
  storeId: string;
  username: string;
  raastAlias: string;
  merchantName: string;
  merchantCity: string;
  passwordConfigured: boolean;
  integritySaltConfigured: boolean;
  securedKeyConfigured: boolean;
  apiKeyConfigured: boolean;
  ipnSecretConfigured: boolean;
  ipnWebhookPath: string;
  lastHttpStatus: number | null;
  lastError: string | null;
}

interface GatewayTxnRow {
  id: string;
  provider: ProviderId;
  mode: string;
  environment: EnvMode;
  merchantTxnRef: string;
  amountPaisa: number;
  refundedPaisa: number;
  status: string;
  qrPayload: string;
  qrCrcValid?: boolean;
  customerPhone?: string;
  ipnVerified: boolean;
  journalEntryId?: string;
  liveExecuted?: boolean;
  gatewayHttpStatus?: number | null;
  gatewayResponseCode?: string | null;
  gatewayResponseMessage?: string | null;
  gatewayRetrievalRef?: string | null;
  checkoutUrl?: string | null;
  createdAt: string;
}

interface Props {
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onContextUpdated: (next: SystemContextPayload) => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const PROVIDER_META: Record<
  ProviderId,
  { title: string; subtitle: string; badge: string; modes: Array<{ value: InitMode; label: string }> }
> = {
  JAZZCASH: {
    title: 'JazzCash (P-04)',
    subtitle: 'MWallet REST v2.0 · Sorted HMAC-SHA256 pp_SecureHash · Inquire & Refund',
    badge: 'bg-rose-600 text-white',
    modes: [
      { value: 'MWALLET', label: 'MWallet Push (Mobile + CNIC last 6)' },
      { value: 'DYNAMIC_QR', label: 'Dynamic QR Display' },
    ],
  },
  EASYPAISA: {
    title: 'Easypaisa EasyPay (P-05)',
    subtitle: 'REST v4 MA / OTC · Base64 Credentials Header · Status Inquiry',
    badge: 'bg-emerald-600 text-white',
    modes: [
      { value: 'MWALLET', label: 'MA Mobile Account Push' },
      { value: 'OTC', label: 'OTC Counter Token' },
      { value: 'DYNAMIC_QR', label: 'Dynamic QR Display' },
    ],
  },
  PAYFAST: {
    title: 'PayFast Pakistan (P-06a)',
    subtitle: '2-Step GetAccessToken + Hosted Card/Raast Checkout + SHA-256 IPN',
    badge: 'bg-blue-600 text-white',
    modes: [{ value: 'HOSTED_CHECKOUT', label: 'GetAccessToken + Hosted Checkout' }],
  },
  RAAST: {
    title: 'SBP Raast (P-06b)',
    subtitle: 'EMVCo CRC-16/CCITT-FALSE Dynamic QR + Regulated PSP Request-to-Pay',
    badge: 'bg-teal-700 text-white',
    modes: [
      { value: 'DYNAMIC_QR', label: 'EMVCo CRC-16 Dynamic QR' },
      { value: 'RAAST_RTP', label: 'PSP Request-to-Pay (RTP)' },
    ],
  },
};

export const PaymentGatewaysStudio: React.FC<Props> = ({ apiFetch, onContextUpdated, onNotify }) => {
  const [configs, setConfigs] = useState<GatewayConfigRow[]>([]);
  const [txns, setTxns] = useState<GatewayTxnRow[]>([]);
  const [selectedProvider, setSelectedProvider] = useState<ProviderId>('JAZZCASH');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Config form state for selected provider
  const [environment, setEnvironment] = useState<EnvMode>('SANDBOX');
  const [enabled, setEnabled] = useState(true);
  const [customBaseUrl, setCustomBaseUrl] = useState('');
  const [merchantId, setMerchantId] = useState('');
  const [storeId, setStoreId] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [integritySalt, setIntegritySalt] = useState('');
  const [securedKey, setSecuredKey] = useState('');
  const [raastAlias, setRaastAlias] = useState('');
  const [merchantName, setMerchantName] = useState('');
  const [merchantCity, setMerchantCity] = useState('LAHORE');
  const [apiKey, setApiKey] = useState('');
  const [ipnSecret, setIpnSecret] = useState('');

  // Live Tester state
  const [testMode, setTestMode] = useState<InitMode>('MWALLET');
  const [testAmountPkr, setTestAmountPkr] = useState('1500');
  const [testPhone, setTestPhone] = useState('03123456789');
  const [testCnicLast6, setTestCnicLast6] = useState('345678');
  const [testEmail, setTestEmail] = useState('guest@zillbill.com');
  const [executeLive, setExecuteLive] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [lastTxn, setLastTxn] = useState<GatewayTxnRow | null>(null);

  const hydrateForm = (row: GatewayConfigRow) => {
    setEnvironment(row.environment);
    setEnabled(row.enabled);
    setCustomBaseUrl(
      row.baseUrl !== row.officialEndpoints.sandbox && row.baseUrl !== row.officialEndpoints.production
        ? row.baseUrl
        : ''
    );
    setMerchantId(row.merchantId || '');
    setStoreId(row.storeId || '');
    setUsername(row.username || '');
    setRaastAlias(row.raastAlias || '');
    setMerchantName(row.merchantName || '');
    setMerchantCity(row.merchantCity || 'LAHORE');
    setPassword('');
    setIntegritySalt('');
    setSecuredKey('');
    setApiKey('');
    setIpnSecret('');
    setTestMode(PROVIDER_META[row.provider].modes[0].value);
  };

  const loadData = async (keepSelected?: ProviderId) => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/v1/payments/config');
      if (res.ok) {
        const data = await res.json();
        const rows: GatewayConfigRow[] = data.configs || [];
        setConfigs(rows);
        setTxns(data.txns || []);
        const target = keepSelected || selectedProvider;
        const found = rows.find((r) => r.provider === target) || rows[0];
        if (found) hydrateForm(found);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const currentCfg = configs.find((c) => c.provider === selectedProvider);

  const handleSelectProvider = (p: ProviderId) => {
    setSelectedProvider(p);
    const found = configs.find((c) => c.provider === p);
    if (found) hydrateForm(found);
  };

  const handleSaveConfig = async () => {
    setSaving(true);
    try {
      const res = await apiFetch(`/api/v1/payments/config/${selectedProvider}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          environment,
          enabled,
          customBaseUrl: customBaseUrl.trim() || undefined,
          merchantId: merchantId.trim() || undefined,
          storeId: storeId.trim() || undefined,
          username: username.trim() || undefined,
          password: password.trim() || undefined,
          integritySalt: integritySalt.trim() || undefined,
          securedKey: securedKey.trim() || undefined,
          raastAlias: raastAlias.trim() || undefined,
          merchantName: merchantName.trim() || undefined,
          merchantCity: merchantCity.trim() || undefined,
          apiKey: apiKey.trim() || undefined,
          ipnSecret: ipnSecret.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.message || data.error || 'Failed to save payment gateway config.', 'error');
        return;
      }
      if (data.context) onContextUpdated(data.context);
      await loadData(selectedProvider);
      onNotify(`${selectedProvider} (${environment}) credentials saved in encrypted vault.`, 'success');
    } catch {
      onNotify('Network error saving gateway credentials.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleInitiateTest = async () => {
    const pkr = Number(testAmountPkr);
    if (!Number.isFinite(pkr) || pkr < 1) {
      onNotify('Enter a valid amount >= Rs 1.', 'error');
      return;
    }
    setBusyAction('initiate');
    try {
      const res = await apiFetch('/api/v1/payments/initiate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: selectedProvider,
          mode: testMode,
          amountPaisa: Math.round(pkr * 100),
          customerPhone: testPhone.trim() || undefined,
          customerCnicLast6: testCnicLast6.trim() || undefined,
          customerEmail: testEmail.trim() || undefined,
          executeLive,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.message || data.error || 'Failed to initiate transaction.', 'error');
        return;
      }
      setLastTxn(data.txn);
      await loadData(selectedProvider);
      onNotify(
        `${selectedProvider} ${testMode} created (${data.txn.merchantTxnRef}) · Status: ${data.txn.status}`,
        data.txn.status === 'FAILED' ? 'error' : 'success'
      );
    } catch {
      onNotify('Network error initiating gateway transaction.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleInquire = async (txnId: string) => {
    setBusyAction(`inquire-${txnId}`);
    try {
      const res = await apiFetch(`/api/v1/payments/${txnId}/inquire`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      await loadData(selectedProvider);
      onNotify(
        `Inquiry: ${data.inquiry?.responseCode || 'DONE'} — ${data.inquiry?.responseMessage || 'Checked'}`,
        data.inquiry?.settled ? 'success' : 'info'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleRefund = async (txn: GatewayTxnRow) => {
    const remaining = Math.max(0, txn.amountPaisa - txn.refundedPaisa);
    if (remaining <= 0) return;
    setBusyAction(`refund-${txn.id}`);
    try {
      const res = await apiFetch(`/api/v1/payments/${txn.id}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amountPaisa: remaining,
          reason: 'Operator refund from Payment Gateways Studio',
          executeLive: txn.provider === 'JAZZCASH',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Refund failed.', 'error');
        return;
      }
      await loadData(selectedProvider);
      onNotify(`Refund queued for ${txn.merchantTxnRef} (${data.txn?.status}).`, 'success');
    } finally {
      setBusyAction(null);
    }
  };

  const copyText = (text: string, label: string) => {
    navigator.clipboard?.writeText(text);
    onNotify(`${label} copied to clipboard.`, 'info');
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-900 px-5 py-4 text-white">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-300">
            <Wallet className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-bold">
              Pakistan Payment Gateways Studio (P-04 · P-05 · P-06)
            </h3>
            <p className="text-xs text-slate-300">
              Official JazzCash MWallet v2.0, Easypaisa EasyPay REST v4, PayFast Token IPG &amp; SBP Raast EMVCo CRC-16
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadData(selectedProvider)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Provider Tabs */}
      <div className="grid grid-cols-2 gap-2 border-b border-slate-200 bg-slate-50 p-3 md:grid-cols-4">
        {(['JAZZCASH', 'EASYPAISA', 'PAYFAST', 'RAAST'] as ProviderId[]).map((p) => {
          const row = configs.find((c) => c.provider === p);
          const active = selectedProvider === p;
          return (
            <button
              key={p}
              type="button"
              onClick={() => handleSelectProvider(p)}
              className={`rounded-xl border p-3 text-left transition ${
                active
                  ? 'border-slate-900 bg-white shadow-sm ring-2 ring-slate-900/10'
                  : 'border-slate-200 bg-white/70 hover:bg-white'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${PROVIDER_META[p].badge}`}>
                  {p}
                </span>
                {row?.status === 'CONFIGURED' ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                ) : (
                  <XCircle className="h-4 w-4 text-slate-300" />
                )}
              </div>
              <div className="mt-1.5 text-xs font-bold text-slate-900">{PROVIDER_META[p].title}</div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                {row?.environment || 'SANDBOX'} · {row?.enabled ? 'Active' : 'Setup needed'}
              </div>
            </button>
          );
        })}
      </div>

      <div className="grid gap-5 p-5 lg:grid-cols-2">
        {/* Left: Official Credentials Vault */}
        <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-slate-900">{PROVIDER_META[selectedProvider].title} Credentials</h4>
              <p className="text-xs text-slate-500">{PROVIDER_META[selectedProvider].subtitle}</p>
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-semibold">
              {(['SANDBOX', 'PRODUCTION'] as EnvMode[]).map((env) => (
                <button
                  key={env}
                  type="button"
                  onClick={() => setEnvironment(env)}
                  className={`rounded-md px-2.5 py-1 ${
                    environment === env
                      ? env === 'PRODUCTION'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-amber-500 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {env}
                </button>
              ))}
            </div>
          </div>

          {/* Provider-Specific Official Fields */}
          <div className="grid gap-3 sm:grid-cols-2">
            {(selectedProvider === 'JAZZCASH' || selectedProvider === 'PAYFAST') && (
              <label className="block text-xs font-semibold text-slate-700">
                Merchant ID
                <input
                  value={merchantId}
                  onChange={(e) => setMerchantId(e.target.value)}
                  placeholder={selectedProvider === 'JAZZCASH' ? 'MC12345' : '102'}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                />
              </label>
            )}

            {selectedProvider === 'JAZZCASH' && (
              <>
                <label className="block text-xs font-semibold text-slate-700">
                  API Password {currentCfg?.passwordConfigured && <span className="text-emerald-600">(Saved)</span>}
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={currentCfg?.passwordConfigured ? 'Leave blank to keep saved' : 'JazzCash API Password'}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-700 sm:col-span-2">
                  Integrity Salt (HMAC-SHA256 pp_SecureHash){' '}
                  {currentCfg?.integritySaltConfigured && <span className="text-emerald-600">(Saved)</span>}
                  <input
                    type="password"
                    value={integritySalt}
                    onChange={(e) => setIntegritySalt(e.target.value)}
                    placeholder={currentCfg?.integritySaltConfigured ? 'Leave blank to keep saved' : 'JazzCash Integrity Salt'}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </label>
              </>
            )}

            {selectedProvider === 'EASYPAISA' && (
              <>
                <label className="block text-xs font-semibold text-slate-700">
                  Store ID
                  <input
                    value={storeId}
                    onChange={(e) => setStoreId(e.target.value)}
                    placeholder="e.g. 94120"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-700">
                  EasyPay Username
                  <input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="merchant.user"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-700 sm:col-span-2">
                  EasyPay Password {currentCfg?.passwordConfigured && <span className="text-emerald-600">(Saved)</span>}
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={currentCfg?.passwordConfigured ? 'Leave blank to keep saved' : 'Base64 Credentials Password'}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </label>
              </>
            )}

            {selectedProvider === 'PAYFAST' && (
              <label className="block text-xs font-semibold text-slate-700">
                Secured Key {currentCfg?.securedKeyConfigured && <span className="text-emerald-600">(Saved)</span>}
                <input
                  type="password"
                  value={securedKey}
                  onChange={(e) => setSecuredKey(e.target.value)}
                  placeholder={currentCfg?.securedKeyConfigured ? 'Leave blank to keep saved' : 'PayFast Secured Key'}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                />
              </label>
            )}

            {selectedProvider === 'RAAST' && (
              <>
                <label className="block text-xs font-semibold text-slate-700 sm:col-span-2">
                  Raast Merchant IBAN / Alias
                  <input
                    value={raastAlias}
                    onChange={(e) => setRaastAlias(e.target.value)}
                    placeholder="PK36MEZN0002810104928172"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs"
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-700">
                  Merchant Display Name (EMVCo Tag 59)
                  <input
                    value={merchantName}
                    onChange={(e) => setMerchantName(e.target.value)}
                    placeholder="ZILL BILL KITCHEN"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-700">
                  Merchant City (EMVCo Tag 60)
                  <input
                    value={merchantCity}
                    onChange={(e) => setMerchantCity(e.target.value)}
                    placeholder="LAHORE"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-700 sm:col-span-2">
                  PSP Bearer API Key (Optional for RTP){' '}
                  {currentCfg?.apiKeyConfigured && <span className="text-emerald-600">(Saved)</span>}
                  <input
                    type="password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="SBP-regulated PSP API Key"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </label>
              </>
            )}

            <label className="block text-xs font-semibold text-slate-700 sm:col-span-2">
              IPN Webhook Secret (Optional Override){' '}
              {currentCfg?.ipnSecretConfigured && <span className="text-emerald-600">(Saved)</span>}
              <input
                type="password"
                value={ipnSecret}
                onChange={(e) => setIpnSecret(e.target.value)}
                placeholder="HMAC-SHA256 IPN verification secret"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
              />
            </label>

            <label className="block text-xs font-semibold text-slate-700 sm:col-span-2">
              Custom Base URL Override (Leave empty for official {environment} URL)
              <input
                value={customBaseUrl}
                onChange={(e) => setCustomBaseUrl(e.target.value)}
                placeholder={
                  currentCfg
                    ? environment === 'PRODUCTION'
                      ? currentCfg.officialEndpoints.production
                      : currentCfg.officialEndpoints.sandbox
                    : ''
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-[11px]"
              />
            </label>
          </div>

          {currentCfg && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px]">
              <div className="truncate font-mono text-slate-600">
                IPN URL: <span className="font-semibold text-slate-900">{currentCfg.ipnWebhookPath}</span>
              </div>
              <button
                type="button"
                onClick={() => copyText(`${window.location.origin}${currentCfg.ipnWebhookPath}`, 'IPN Webhook URL')}
                className="inline-flex shrink-0 items-center gap-1 rounded bg-slate-100 px-2 py-1 font-semibold text-slate-700 hover:bg-slate-200"
              >
                <Copy className="h-3 w-3" /> Copy
              </button>
            </div>
          )}

          <div className="flex items-center justify-between pt-1">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300"
              />
              Enable on POS Checkout &amp; Kiosk
            </label>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveConfig()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Encrypting...' : 'Save to Vault'}
            </button>
          </div>
        </div>

        {/* Right: Live Transaction Initiator & EMVCo CRC-16 Verifier */}
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between">
            <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Smartphone className="h-4 w-4 text-emerald-600" />
              Live Transaction &amp; EMVCo QR Tester
            </h4>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
              {selectedProvider} · {environment}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-slate-700 sm:col-span-2">
              Initiation Mode
              <select
                value={testMode}
                onChange={(e) => setTestMode(e.target.value as InitMode)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                {PROVIDER_META[selectedProvider].modes.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-semibold text-slate-700">
              Amount (PKR)
              <input
                type="number"
                min="1"
                value={testAmountPkr}
                onChange={(e) => setTestAmountPkr(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </label>

            <label className="block text-xs font-semibold text-slate-700">
              Customer Mobile / Raast Alias
              <input
                value={testPhone}
                onChange={(e) => setTestPhone(e.target.value)}
                placeholder="03XXXXXXXXX"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </label>

            {selectedProvider === 'JAZZCASH' && testMode === 'MWALLET' && (
              <label className="block text-xs font-semibold text-slate-700">
                CNIC Last 6 Digits (Mandatory for MWallet v2.0)
                <input
                  value={testCnicLast6}
                  onChange={(e) => setTestCnicLast6(e.target.value)}
                  maxLength={6}
                  placeholder="345678"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
                />
              </label>
            )}

            {(selectedProvider === 'EASYPAISA' || selectedProvider === 'PAYFAST') && (
              <label className="block text-xs font-semibold text-slate-700">
                Customer Email
                <input
                  value={testEmail}
                  onChange={(e) => setTestEmail(e.target.value)}
                  placeholder="guest@zillbill.com"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </label>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={executeLive}
                onChange={(e) => setExecuteLive(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300"
              />
              Execute Live Outbound Gateway HTTP Call
            </label>
            <button
              type="button"
              disabled={busyAction === 'initiate'}
              onClick={() => void handleInitiateTest()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              {busyAction === 'initiate' ? 'Processing...' : 'Initiate Payment'}
            </button>
          </div>

          {lastTxn && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900">
                  {lastTxn.merchantTxnRef} · Rs {(lastTxn.amountPaisa / 100).toFixed(2)}
                </span>
                <span className="rounded-full bg-slate-900 px-2 py-0.5 text-[10px] font-bold text-white">
                  {lastTxn.status}
                </span>
              </div>
              {lastTxn.gatewayResponseCode && (
                <div className="text-[11px] text-slate-700">
                  Gateway Code: <span className="font-mono font-bold">{lastTxn.gatewayResponseCode}</span> —{' '}
                  {lastTxn.gatewayResponseMessage}
                </div>
              )}
              {lastTxn.qrPayload && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700">
                    <span className="inline-flex items-center gap-1">
                      <QrCode className="h-3.5 w-3.5" /> Payload
                    </span>
                    {lastTxn.qrCrcValid !== undefined && (
                      <span className="inline-flex items-center gap-1 text-emerald-700">
                        <ShieldCheck className="h-3.5 w-3.5" /> EMVCo CRC-16: {lastTxn.qrCrcValid ? 'VALID' : 'INVALID'}
                      </span>
                    )}
                  </div>
                  <div className="break-all rounded bg-white p-2 font-mono text-[10px] text-slate-700 border border-emerald-200">
                    {lastTxn.qrPayload}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Live Transactions & Status Inquiry / Refund Ledger */}
      <div className="border-t border-slate-200 p-4">
        <div className="mb-2 flex items-center justify-between">
          <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-600">
            <CreditCard className="h-3.5 w-3.5" /> Recent Gateway Transactions ({txns.length})
          </h4>
        </div>
        {txns.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
            No gateway transactions initiated yet. Use the tester above or collect a digital payment on POS.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] text-slate-500">
                  <th className="py-2 pr-3">Ref</th>
                  <th className="py-2 pr-3">Provider / Mode</th>
                  <th className="py-2 pr-3">Amount</th>
                  <th className="py-2 pr-3">Status &amp; Code</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {txns.slice(0, 10).map((t) => (
                  <tr key={t.id}>
                    <td className="py-2 pr-3 font-mono font-semibold text-slate-900">{t.merchantTxnRef}</td>
                    <td className="py-2 pr-3">
                      <span className="font-semibold">{t.provider}</span> · {t.mode} ({t.environment})
                    </td>
                    <td className="py-2 pr-3 font-semibold">Rs {(t.amountPaisa / 100).toFixed(2)}</td>
                    <td className="py-2 pr-3">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-bold text-slate-800">{t.status}</span>
                      {t.gatewayResponseCode && (
                        <span className="ml-1.5 font-mono text-[10px] text-slate-500">[{t.gatewayResponseCode}]</span>
                      )}
                      {t.ipnVerified && (
                        <span className="ml-1.5 text-[10px] font-semibold text-emerald-600">IPN✓</span>
                      )}
                    </td>
                    <td className="py-2 text-right space-x-1.5">
                      {(t.provider === 'JAZZCASH' || t.provider === 'EASYPAISA') && t.status !== 'SETTLED' && (
                        <button
                          type="button"
                          disabled={busyAction === `inquire-${t.id}`}
                          onClick={() => void handleInquire(t.id)}
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Inquire
                        </button>
                      )}
                      {(t.status === 'SETTLED' || t.status === 'PARTIALLY_REFUNDED') && (
                        <button
                          type="button"
                          disabled={busyAction === `refund-${t.id}`}
                          onClick={() => void handleRefund(t)}
                          className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                        >
                          <RotateCcw className="h-3 w-3" /> Refund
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
