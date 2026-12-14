import React, { useEffect, useState } from 'react';
import {
  Activity,
  Ban,
  Building2,
  CheckCircle2,
  Code2,
  FileCheck2,
  KeyRound,
  QrCode,
  RefreshCw,
  Save,
  Send,
  ShieldCheck,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs';

type FiscalRegime =
  | 'PAKISTAN_NON_FILER'
  | 'PRA'
  | 'FBR'
  | 'SRB'
  | 'KPRA'
  | 'BRA'
  | 'ZATCA_PHASE1'
  | 'ZATCA_PHASE2';

type ZatcaEnv = 'DEVELOPER_PORTAL' | 'SIMULATION' | 'PRODUCTION';

interface FiscalConfigState {
  regime: FiscalRegime;
  posId: string;
  strn: string;
  ntn: string;
  praRegistrationId: string;
  defaultPctCode: string;
  endpointMode: 'LOCAL_IMS_8524' | 'CLOUD';
  localImsUrl: string;
  cloudEndpointUrl: string;
  cloudBearerTokenConfigured?: boolean;
  zatcaSellerName: string;
  zatcaVatNumber: string;
  zatcaCrn: string;
  zatcaCity: string;
  zatcaEnvironment: ZatcaEnv;
  zatcaPrivateKeyConfigured?: boolean;
  zatcaCsrBase64?: string;
  zatcaCsidStage: 'UNONBOARDED' | 'COMPLIANCE_CSID' | 'PRODUCTION_CSID';
  zatcaIcvCounter: number;
  zatcaLastPih: string;
}

interface DecodedTlvTag {
  tag: number;
  label: string;
  value: string;
  byteLength: number;
}

interface Zatca2InvoiceRow {
  id: string;
  invoiceNumber: string;
  uuid: string;
  icv: number;
  pih: string;
  invoiceHashBase64: string;
  invoiceType: 'SIMPLIFIED_B2C' | 'STANDARD_B2B';
  ublXml: string;
  qrBase64: string;
  qrTagCount: number;
  submissionStatus: string;
  createdAt: string;
}

interface Props {
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onContextUpdated: (next: SystemContextPayload) => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const REGIME_CARDS: Array<{ id: FiscalRegime; title: string; subtitle: string; badge: string }> = [
  {
    id: 'PAKISTAN_NON_FILER',
    title: 'Pakistan Non-Filer (Tax-Free)',
    subtitle: '0% tax · No STRN, NTN, PRA ID or fiscal QR on POS & receipts',
    badge: 'bg-slate-800 text-white',
  },
  {
    id: 'PRA',
    title: 'PRA e-IMS (Punjab)',
    subtitle: 'Local IMS localhost:8524 or Cloud Bearer · PCT 9801.2000',
    badge: 'bg-emerald-700 text-white',
  },
  {
    id: 'FBR',
    title: 'FBR / PRAL (Federal)',
    subtitle: 'Tier-1 POS IMS · USIN + POSID + Real-Time Verification QR',
    badge: 'bg-green-700 text-white',
  },
  {
    id: 'SRB',
    title: 'SRB (Sindh)',
    subtitle: 'Sindh Revenue Board POS Sync',
    badge: 'bg-teal-700 text-white',
  },
  {
    id: 'KPRA',
    title: 'KPRA (KPK)',
    subtitle: 'KP Revenue Authority POS Sync',
    badge: 'bg-cyan-700 text-white',
  },
  {
    id: 'BRA',
    title: 'BRA (Balochistan)',
    subtitle: 'Balochistan Revenue Authority POS Sync',
    badge: 'bg-sky-700 text-white',
  },
  {
    id: 'ZATCA_PHASE1',
    title: 'ZATCA Phase 1 (KSA)',
    subtitle: 'Separate Generation Phase · Strictly 5-Tag Base64 TLV QR only',
    badge: 'bg-indigo-600 text-white',
  },
  {
    id: 'ZATCA_PHASE2',
    title: 'ZATCA Phase 2 (KSA Fatoora)',
    subtitle: 'Separate Integration Phase · UBL 2.1 XML + ECDSA + ICV/PIH + 9-Tag QR',
    badge: 'bg-violet-700 text-white',
  },
];

export const FiscalAndZatcaStudio: React.FC<Props> = ({ apiFetch, onContextUpdated, onNotify }) => {
  const [cfg, setCfg] = useState<FiscalConfigState>({
    regime: 'PAKISTAN_NON_FILER',
    posId: '',
    strn: '',
    ntn: '',
    praRegistrationId: '',
    defaultPctCode: '9801.2000',
    endpointMode: 'LOCAL_IMS_8524',
    localImsUrl: 'http://localhost:8524/api/IMSFiscal',
    cloudEndpointUrl: '',
    zatcaSellerName: 'Zill Bill Restaurant',
    zatcaVatNumber: '',
    zatcaCrn: '',
    zatcaCity: 'Riyadh',
    zatcaEnvironment: 'SIMULATION',
    zatcaCsidStage: 'UNONBOARDED',
    zatcaIcvCounter: 0,
    zatcaLastPih: '',
  });
  const [cloudBearerToken, setCloudBearerToken] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  // Pakistan IMS test state
  const [imsHealth, setImsHealth] = useState<{ ok: boolean; message: string; endpoint: string } | null>(null);
  const [lastPkDispatch, setLastPkDispatch] = useState<any>(null);

  // ZATCA Phase 1 state
  const [p1TotalSar, setP1TotalSar] = useState('115.00');
  const [p1VatSar, setP1VatSar] = useState('15.00');
  const [p1Result, setP1Result] = useState<{ qrBase64: string; decodedTags: DecodedTlvTag[] } | null>(null);

  // ZATCA Phase 2 state
  const [zatca2Invoices, setZatca2Invoices] = useState<Zatca2InvoiceRow[]>([]);
  const [fatooraOtp, setFatooraOtp] = useState('');
  const [p2InvoiceType, setP2InvoiceType] = useState<'SIMPLIFIED_B2C' | 'STANDARD_B2B'>('SIMPLIFIED_B2C');
  const [p2SubmitLive, setP2SubmitLive] = useState(false);
  const [selectedXml, setSelectedXml] = useState<string | null>(null);
  const [selectedTags, setSelectedTags] = useState<DecodedTlvTag[]>([]);

  const loadConfig = async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/v1/fiscal-compliance/config');
      if (res.ok) {
        const data = await res.json();
        if (data.config) setCfg(data.config);
        setZatca2Invoices(data.zatcaPhase2Invoices || []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadConfig();
  }, []);

  const handleSave = async (overrideRegime?: FiscalRegime) => {
    setSaving(true);
    try {
      const payload = {
        ...cfg,
        regime: overrideRegime || cfg.regime,
        cloudBearerToken: cloudBearerToken.trim() || undefined,
      };
      const res = await apiFetch('/api/v1/fiscal-compliance/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.message || 'Failed to save fiscal configuration.', 'error');
        return;
      }
      if (data.config) setCfg(data.config);
      if (data.context) onContextUpdated(data.context);
      setCloudBearerToken('');
      onNotify(
        data.nonFilerMode
          ? 'Pakistan Non-Filer Mode active: 0% tax, STRN/NTN/PRA ID hidden on POS & receipts.'
          : `Fiscal regime saved: ${data.config?.regime}`,
        'success'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleCheckLocalIms = async () => {
    setBusy('ims-health');
    try {
      const res = await apiFetch('/api/v1/fiscal-compliance/pakistan/health', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ localImsUrl: cfg.localImsUrl }),
      });
      const data = await res.json();
      setImsHealth(data);
      onNotify(data.message || 'Checked Local IMS bridge.', data.ok ? 'success' : 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleDispatchPkTest = async () => {
    setBusy('pk-dispatch');
    try {
      const res = await apiFetch('/api/v1/fiscal-compliance/pakistan/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderNumber: `TST-${Date.now().toString().slice(-5)}`,
          paymentMode: 'CASH',
          items: [{ code: 'BIR-01', name: 'Chicken Biryani Full', quantity: 1, unitPriceMinor: 120000, taxRatePct: 16 }],
        }),
      });
      const data = await res.json();
      setLastPkDispatch(data.result);
      onNotify(data.result?.message || 'Fiscal test completed.', data.ok ? 'success' : 'info');
    } finally {
      setBusy(null);
    }
  };

  const handleGenerateZatcaPhase1 = async () => {
    setBusy('zatca1');
    try {
      const res = await apiFetch('/api/v1/fiscal-compliance/zatca-phase1/qr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sellerName: cfg.zatcaSellerName,
          vatNumber: cfg.zatcaVatNumber || '300000000000003',
          totalWithVatSar: p1TotalSar,
          vatTotalSar: p1VatSar,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setP1Result({ qrBase64: data.qrBase64, decodedTags: data.decodedTags || [] });
        onNotify('ZATCA Phase 1 (5-Tag TLV) QR generated cleanly.', 'success');
      }
    } finally {
      setBusy(null);
    }
  };

  const handleGenerateCsr = async () => {
    setBusy('csr');
    try {
      const res = await apiFetch('/api/v1/fiscal-compliance/zatca-phase2/generate-csr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sellerName: cfg.zatcaSellerName,
          vatNumber: cfg.zatcaVatNumber || '300000000000003',
        }),
      });
      if (res.ok) {
        await loadConfig();
        onNotify('ECDSA secp256k1 Keypair & ZATCA CSR generated.', 'success');
      }
    } finally {
      setBusy(null);
    }
  };

  const handleOnboardCsid = async (stage: 'COMPLIANCE' | 'PRODUCTION') => {
    setBusy(`csid-${stage}`);
    try {
      const res = await apiFetch('/api/v1/fiscal-compliance/zatca-phase2/onboard-csid', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ otp: fatooraOtp, stage }),
      });
      const data = await res.json();
      await loadConfig();
      onNotify(data.message || 'CSID onboarding call finished.', data.ok ? 'success' : 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleSignZatca2 = async () => {
    setBusy('sign-z2');
    try {
      const res = await apiFetch('/api/v1/fiscal-compliance/zatca-phase2/sign-and-submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          invoiceType: p2InvoiceType,
          submitToFatoora: p2SubmitLive,
          items: [{ code: 'MND-01', name: 'Chicken Mandi Platter', quantity: 1, unitPriceMinor: 10000, taxRatePct: 15 }],
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setSelectedXml(data.invoice?.ublXml || null);
        setSelectedTags(data.decodedTags || []);
        await loadConfig();
        onNotify(
          `ZATCA Phase 2 UBL 2.1 XML signed (ICV #${data.invoice?.icv}, 9-Tag TLV QR).`,
          'success'
        );
      }
    } finally {
      setBusy(null);
    }
  };

  const isPkFiler = ['PRA', 'FBR', 'SRB', 'KPRA', 'BRA'].includes(cfg.regime);

  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-indigo-950 px-5 py-4 text-white">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/25 text-indigo-200">
            <Building2 className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-bold">
              Fiscal &amp; Tax Compliance Studio (Non-Filer · PRA/FBR/SRB/KPRA/BRA · Separate ZATCA Phase 1 &amp; Phase 2)
            </h3>
            <p className="text-xs text-indigo-200">
              Choose Pakistan Non-Filer for clean 0% tax receipts, or activate real PRA/FBR IMS or KSA ZATCA Phase 1 / Phase 2
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadConfig()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-900 px-3 py-1.5 text-xs font-semibold text-indigo-100 hover:bg-indigo-800"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Regime Selector Grid */}
      <div className="grid grid-cols-2 gap-2 border-b border-slate-200 bg-slate-50 p-3 md:grid-cols-4">
        {REGIME_CARDS.map((card) => {
          const active = cfg.regime === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => setCfg((prev) => ({ ...prev, regime: card.id }))}
              className={`rounded-xl border p-3 text-left transition ${
                active
                  ? 'border-indigo-700 bg-white shadow-sm ring-2 ring-indigo-600/15'
                  : 'border-slate-200 bg-white/70 hover:bg-white'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`rounded px-2 py-0.5 text-[10px] font-bold ${card.badge}`}>{card.id}</span>
                {active && <CheckCircle2 className="h-4 w-4 text-indigo-600" />}
              </div>
              <div className="mt-1.5 text-xs font-bold text-slate-900">{card.title}</div>
              <div className="mt-0.5 text-[11px] leading-snug text-slate-500">{card.subtitle}</div>
            </button>
          );
        })}
      </div>

      <div className="p-5 space-y-5">
        {/* 1. PAKISTAN NON-FILER (TAX-FREE) PANEL */}
        {cfg.regime === 'PAKISTAN_NON_FILER' && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-3">
            <div className="flex items-start gap-3">
              <div className="rounded-lg bg-emerald-600 p-2 text-white">
                <Ban className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-slate-900">
                  Pakistan Non-Filer / Tax-Exempt Restaurant Mode
                </h4>
                <p className="text-xs text-slate-700">
                  Jab yeh mode active ho to POS aur receipts par <strong>0% tax</strong> lagta hai. Koi bhi tax-related detail —{' '}
                  <strong>STRN, NTN, PRA ID, FBR POSID, Fiscal USIN, Fiscal QR, ya Tax Breakdown</strong> — bill ya receipt par show nahi hoti.
                </p>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave('PAKISTAN_NON_FILER')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? 'Applying...' : 'Activate Non-Filer Tax-Free Mode'}
              </button>
            </div>
          </div>
        )}

        {/* 2. PAKISTAN FILER AUTHORITIES (PRA / FBR / SRB / KPRA / BRA) */}
        {isPkFiler && (
          <div className="grid gap-5 lg:grid-cols-2">
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
              <h4 className="text-sm font-bold text-slate-900">{cfg.regime} Registration &amp; Endpoint Settings</h4>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-xs font-semibold text-slate-700">
                  POS Registration ID (POSID)
                  <input
                    value={cfg.posId}
                    onChange={(e) => setCfg((p) => ({ ...p, posId: e.target.value }))}
                    placeholder="e.g. 142819"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-700">
                  Default PCT Code
                  <input
                    value={cfg.defaultPctCode}
                    onChange={(e) => setCfg((p) => ({ ...p, defaultPctCode: e.target.value }))}
                    placeholder="9801.2000"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs"
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-700">
                  STRN / PNTN
                  <input
                    value={cfg.strn}
                    onChange={(e) => setCfg((p) => ({ ...p, strn: e.target.value }))}
                    placeholder="32-77-8761-234-12"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-700">
                  NTN
                  <input
                    value={cfg.ntn}
                    onChange={(e) => setCfg((p) => ({ ...p, ntn: e.target.value }))}
                    placeholder="7654321-8"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-700 sm:col-span-2">
                  Connection Mode
                  <select
                    value={cfg.endpointMode}
                    onChange={(e) =>
                      setCfg((p) => ({ ...p, endpointMode: e.target.value as 'LOCAL_IMS_8524' | 'CLOUD' }))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  >
                    <option value="LOCAL_IMS_8524">Local IMS Software Component (http://localhost:8524/api/IMSFiscal)</option>
                    <option value="CLOUD">Cloud Direct API (Bearer Token)</option>
                  </select>
                </label>

                {cfg.endpointMode === 'LOCAL_IMS_8524' ? (
                  <label className="block text-xs font-semibold text-slate-700 sm:col-span-2">
                    Local IMS Base URL
                    <input
                      value={cfg.localImsUrl}
                      onChange={(e) => setCfg((p) => ({ ...p, localImsUrl: e.target.value }))}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs"
                    />
                  </label>
                ) : (
                  <>
                    <label className="block text-xs font-semibold text-slate-700 sm:col-span-2">
                      Cloud Endpoint URL
                      <input
                        value={cfg.cloudEndpointUrl}
                        onChange={(e) => setCfg((p) => ({ ...p, cloudEndpointUrl: e.target.value }))}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs"
                      />
                    </label>
                    <label className="block text-xs font-semibold text-slate-700 sm:col-span-2">
                      Cloud Bearer Token {cfg.cloudBearerTokenConfigured && <span className="text-emerald-600">(Saved)</span>}
                      <input
                        type="password"
                        value={cloudBearerToken}
                        onChange={(e) => setCloudBearerToken(e.target.value)}
                        placeholder="Authority issued Bearer Token"
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                      />
                    </label>
                  </>
                )}
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {saving ? 'Saving...' : `Save ${cfg.regime} Settings`}
                </button>
              </div>
            </div>

            <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
              <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Activity className="h-4 w-4 text-emerald-600" />
                Live Local IMS Health &amp; Test Invoice Dispatch
              </h4>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy === 'ims-health'}
                  onClick={() => void handleCheckLocalIms()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50"
                >
                  <Activity className="h-3.5 w-3.5" />
                  Ping localhost:8524/Get
                </button>
                <button
                  type="button"
                  disabled={busy === 'pk-dispatch'}
                  onClick={() => void handleDispatchPkTest()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                >
                  <Send className="h-3.5 w-3.5" />
                  Dispatch Sample {cfg.regime} Invoice
                </button>
              </div>

              {imsHealth && (
                <div
                  className={`rounded-lg border p-3 text-xs ${
                    imsHealth.ok
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-amber-200 bg-amber-50 text-amber-900'
                  }`}
                >
                  <div className="font-bold">{imsHealth.endpoint}</div>
                  <div>{imsHealth.message}</div>
                </div>
              )}

              {lastPkDispatch && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
                  <div className="font-bold text-slate-900">
                    USIN: <span className="font-mono">{lastPkDispatch.usin}</span> ·{' '}
                    {lastPkDispatch.synced ? 'SYNCED' : 'QUEUED IN OUTBOX'}
                  </div>
                  <div className="text-slate-600">{lastPkDispatch.message}</div>
                  {lastPkDispatch.qrPayload && (
                    <div className="break-all rounded bg-white p-2 font-mono text-[10px] border border-slate-200">
                      {lastPkDispatch.qrPayload}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 3. SEPARATE ZATCA PHASE 1 PANEL (5-TAG TLV QR ONLY) */}
        {cfg.regime === 'ZATCA_PHASE1' && (
          <div className="grid gap-5 lg:grid-cols-2">
            <div className="space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/40 p-4">
              <h4 className="flex items-center gap-2 text-sm font-bold text-indigo-950">
                <QrCode className="h-4 w-4 text-indigo-600" />
                ZATCA Phase 1 (Generation Phase — Strictly 5-Tag TLV QR)
              </h4>
              <p className="text-xs text-slate-600">
                Independent from Phase 2: generates compliant 5-tag Base64 TLV QR (Seller Name, VAT Number, Timestamp, Total incl. VAT, VAT Total) with zero XML or CSID overhead.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-xs font-semibold text-slate-700 sm:col-span-2">
                  Seller Name (Tag 1)
                  <input
                    value={cfg.zatcaSellerName}
                    onChange={(e) => setCfg((p) => ({ ...p, zatcaSellerName: e.target.value }))}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-700 sm:col-span-2">
                  15-Digit KSA VAT Number (Tag 2)
                  <input
                    value={cfg.zatcaVatNumber}
                    onChange={(e) => setCfg((p) => ({ ...p, zatcaVatNumber: e.target.value }))}
                    placeholder="300000000000003"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs"
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-700">
                  Test Total incl. VAT (SAR)
                  <input
                    value={p1TotalSar}
                    onChange={(e) => setP1TotalSar(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-700">
                  Test VAT Amount (SAR)
                  <input
                    value={p1VatSar}
                    onChange={(e) => setP1VatSar(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </label>
              </div>
              <div className="flex flex-wrap justify-between gap-2 pt-1">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave('ZATCA_PHASE1')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white"
                >
                  <Save className="h-3.5 w-3.5" /> Save Phase 1
                </button>
                <button
                  type="button"
                  disabled={busy === 'zatca1'}
                  onClick={() => void handleGenerateZatcaPhase1()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-bold text-white hover:bg-indigo-700"
                >
                  <QrCode className="h-3.5 w-3.5" /> Generate 5-Tag TLV QR
                </button>
              </div>
            </div>

            <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
              <h4 className="text-sm font-bold text-slate-900">Phase 1 TLV Inspector (5 Tags)</h4>
              {p1Result ? (
                <>
                  <div className="break-all rounded-lg border border-indigo-200 bg-indigo-50/50 p-2.5 font-mono text-[11px] text-slate-800">
                    {p1Result.qrBase64}
                  </div>
                  <div className="divide-y divide-slate-100 text-xs">
                    {p1Result.decodedTags.map((t) => (
                      <div key={t.tag} className="flex justify-between py-1.5">
                        <span className="font-semibold text-slate-600">
                          Tag {t.tag}: {t.label}
                        </span>
                        <span className="font-mono text-slate-900">{t.value}</span>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
                  Click &ldquo;Generate 5-Tag TLV QR&rdquo; to inspect the Phase 1 Base64 payload and decoded tags.
                </div>
              )}
            </div>
          </div>
        )}

        {/* 4. SEPARATE ZATCA PHASE 2 PANEL (UBL 2.1 XML + ECDSA + ICV/PIH + CSR/CSID + 9-TAG TLV) */}
        {cfg.regime === 'ZATCA_PHASE2' && (
          <div className="space-y-4">
            <div className="grid gap-5 lg:grid-cols-2">
              {/* Step 1 & 2: Seller + ECDSA Keypair/CSR + Fatoora CSID */}
              <div className="space-y-3 rounded-xl border border-violet-200 bg-violet-50/40 p-4">
                <div className="flex items-center justify-between">
                  <h4 className="flex items-center gap-2 text-sm font-bold text-violet-950">
                    <KeyRound className="h-4 w-4 text-violet-700" />
                    ZATCA Phase 2: ECDSA secp256k1 &amp; Fatoora CSID
                  </h4>
                  <span className="rounded-full bg-violet-700 px-2.5 py-0.5 text-[10px] font-bold text-white">
                    {cfg.zatcaCsidStage}
                  </span>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Seller Name
                    <input
                      value={cfg.zatcaSellerName}
                      onChange={(e) => setCfg((p) => ({ ...p, zatcaSellerName: e.target.value }))}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">
                    15-Digit VAT Number
                    <input
                      value={cfg.zatcaVatNumber}
                      onChange={(e) => setCfg((p) => ({ ...p, zatcaVatNumber: e.target.value }))}
                      placeholder="300000000000003"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">
                    CRN
                    <input
                      value={cfg.zatcaCrn}
                      onChange={(e) => setCfg((p) => ({ ...p, zatcaCrn: e.target.value }))}
                      placeholder="1010010000"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">
                    Fatoora Environment
                    <select
                      value={cfg.zatcaEnvironment}
                      onChange={(e) => setCfg((p) => ({ ...p, zatcaEnvironment: e.target.value as ZatcaEnv }))}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    >
                      <option value="DEVELOPER_PORTAL">Developer Portal</option>
                      <option value="SIMULATION">Simulation (Sandbox)</option>
                      <option value="PRODUCTION">Production (Core)</option>
                    </select>
                  </label>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSave('ZATCA_PHASE2')}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-bold text-white"
                  >
                    <Save className="h-3.5 w-3.5" /> Save Config
                  </button>
                  <button
                    type="button"
                    disabled={busy === 'csr'}
                    onClick={() => void handleGenerateCsr()}
                    className="inline-flex items-center gap-1 rounded-lg bg-violet-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-violet-800"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    {cfg.zatcaPrivateKeyConfigured ? 'Regenerate ECDSA Key & CSR' : '1. Generate ECDSA Key & CSR'}
                  </button>
                </div>

                <div className="flex items-center gap-2 pt-2 border-t border-violet-200">
                  <input
                    value={fatooraOtp}
                    onChange={(e) => setFatooraOtp(e.target.value)}
                    placeholder="6-digit Fatoora Portal OTP"
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs"
                  />
                  <button
                    type="button"
                    disabled={busy === 'csid-COMPLIANCE'}
                    onClick={() => void handleOnboardCsid('COMPLIANCE')}
                    className="rounded-lg border border-violet-700 bg-white px-3 py-1.5 text-xs font-bold text-violet-800 hover:bg-violet-50"
                  >
                    2. Get Compliance CSID
                  </button>
                </div>

                <div className="rounded-lg bg-white p-2.5 text-[11px] border border-violet-200 space-y-1">
                  <div>
                    <strong>ICV Chain Counter:</strong> #{cfg.zatcaIcvCounter}
                  </div>
                  <div className="truncate font-mono text-slate-600">
                    <strong>Last PIH:</strong> {cfg.zatcaLastPih}
                  </div>
                </div>
              </div>

              {/* Step 3: UBL 2.1 XML Sign & Clearance/Reporting */}
              <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <FileCheck2 className="h-4 w-4 text-violet-700" />
                  Phase 2 UBL 2.1 XML Signing &amp; Clearance / Reporting
                </h4>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-semibold text-slate-700 sm:col-span-2">
                    Invoice Channel
                    <select
                      value={p2InvoiceType}
                      onChange={(e) => setP2InvoiceType(e.target.value as 'SIMPLIFIED_B2C' | 'STANDARD_B2B')}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    >
                      <option value="SIMPLIFIED_B2C">Simplified B2C (0200000 · Reporting API within 24h)</option>
                      <option value="STANDARD_B2B">Standard B2B (0100000 · Real-Time Clearance API)</option>
                    </select>
                  </label>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={p2SubmitLive}
                      onChange={(e) => setP2SubmitLive(e.target.checked)}
                      className="h-4 w-4 rounded"
                    />
                    Submit Live to Fatoora API
                  </label>
                  <button
                    type="button"
                    disabled={busy === 'sign-z2'}
                    onClick={() => void handleSignZatca2()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-violet-700 px-4 py-2 text-xs font-bold text-white hover:bg-violet-800"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Sign UBL 2.1 + 9-Tag TLV
                  </button>
                </div>

                {selectedTags.length > 0 && (
                  <div className="rounded-lg border border-violet-200 bg-violet-50/50 p-2.5 text-[11px] space-y-1 max-h-48 overflow-y-auto">
                    <div className="font-bold text-violet-900">Decoded 9-Tag Phase 2 TLV ({selectedTags.length} tags)</div>
                    {selectedTags.map((t) => (
                      <div key={t.tag} className="flex justify-between gap-2 border-t border-violet-100 pt-1">
                        <span className="shrink-0 font-semibold text-slate-700">
                          T{t.tag} {t.label}:
                        </span>
                        <span className="truncate font-mono text-slate-900">{t.value}</span>
                      </div>
                    ))}
                  </div>
                )}

                {selectedXml && (
                  <details className="rounded-lg border border-slate-200 bg-slate-950 p-2.5 text-slate-100">
                    <summary className="cursor-pointer flex items-center gap-1.5 text-xs font-semibold">
                      <Code2 className="h-3.5 w-3.5 text-emerald-400" /> View Signed UBL 2.1 XML
                    </summary>
                    <pre className="mt-2 max-h-56 overflow-auto text-[10px] leading-relaxed text-emerald-200">
                      {selectedXml}
                    </pre>
                  </details>
                )}
              </div>
            </div>

            {zatca2Invoices.length > 0 && (
              <div className="overflow-x-auto rounded-xl border border-slate-200 p-3">
                <div className="mb-2 text-xs font-bold text-slate-700">
                  Phase 2 ICV / PIH Chain Ledger ({zatca2Invoices.length})
                </div>
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] text-slate-500">
                      <th className="py-1.5 pr-3">ICV</th>
                      <th className="py-1.5 pr-3">Invoice / UUID</th>
                      <th className="py-1.5 pr-3">Type</th>
                      <th className="py-1.5 pr-3">TLV</th>
                      <th className="py-1.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {zatca2Invoices.slice(0, 6).map((inv) => (
                      <tr key={inv.id}>
                        <td className="py-1.5 pr-3 font-mono font-bold">#{inv.icv}</td>
                        <td className="py-1.5 pr-3">
                          <div className="font-semibold">{inv.invoiceNumber}</div>
                          <div className="font-mono text-[10px] text-slate-500">{inv.uuid}</div>
                        </td>
                        <td className="py-1.5 pr-3">{inv.invoiceType}</td>
                        <td className="py-1.5 pr-3 font-mono">{inv.qrTagCount} tags</td>
                        <td className="py-1.5 font-bold text-violet-700">{inv.submissionStatus}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
