import React, { useEffect, useRef, useState } from 'react';
import {
  Building2,
  Image as ImageIcon,
  Printer,
  Trash2,
  Upload,
  Cpu,
  Download,
  FileSpreadsheet,
  Receipt,
  Save,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { BusinessBrandingProfile, SystemContextPayload } from '../types/rektrs.ts';
import { DEFAULT_PRINT_FIELDS, hardwareHub } from '../lib/hardware-hub.ts';
import { OdooTaxEnginePanel } from './OdooTaxEnginePanel.tsx';

interface OwnerBusinessAndExportsViewProps {
  mode: 'BUSINESS_PROFILE' | 'EXPORT_CENTER';
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
  notify: (msg: string) => void;
}

const EXPORT_DATASETS = [
  {
    id: 'orders',
    title: 'Orders & Sales Ledger',
    desc: 'Every dine-in, takeaway, delivery & aggregator order with exact integer paisa totals & USIN numbers.',
  },
  {
    id: 'tax-ledger',
    title: 'Dual-Tax PRA / FBR / SRB Ledger',
    desc: 'Paid orders with tax authority, Cash vs Digital rate applied, net taxable sales, and tax collected.',
  },
  {
    id: 'journals',
    title: 'Double-Entry Accounting Journals',
    desc: 'Balanced debit/credit COA lines (SUM(debit) == SUM(credit)) ready for external CA audit or Tally import.',
  },
  {
    id: 'inventory',
    title: 'Inventory Valuation & Stock',
    desc: 'Current ingredient stock quantities, reorder thresholds, unit costs, and total valuation in paisa.',
  },
  {
    id: 'payroll',
    title: 'Staff Payroll & Peshgi Settlement',
    desc: 'Base salaries, overtime, tip pool shares, late fines, Peshgi advances, and net payable.',
  },
  {
    id: 'khata-aging',
    title: 'Khata / Udhaar Credit Aging',
    desc: 'Customer credit limits, outstanding dues, available headroom, and loyalty cashback balances.',
  },
] as const;

export const OwnerBusinessAndExportsView: React.FC<OwnerBusinessAndExportsViewProps> = ({
  mode,
  ctx,
  onRefresh,
  notify,
}) => {
  const initial: BusinessBrandingProfile = ctx.businessProfile || {
    businessName: ctx.branchName,
    logoDataUrl: '',
    ntn: '',
    strn: '',
    posRegistrationId: '',
    receiptHeader: ctx.enterpriseProfile?.receiptHeader || '',
    receiptFooter: 'Thank you for dining with us! Powered by Zill Bill.',
    invoicePrefix: 'ZB',
    bilingualUrdu: true,
    cashTaxBps: ctx.taxConfig?.cashTaxBps ?? 1600,
    digitalTaxBps: ctx.taxConfig?.digitalTaxBps ?? 500,
    taxAuthority: ctx.taxConfig?.taxAuthority ?? 'PRA Punjab',
    serviceChargeEnabled: false,
    serviceChargeBps: 1000,
    serviceChargeApplyDineIn: true,
    serviceChargeApplyTakeaway: false,
    serviceChargeApplyDelivery: false,
    updatedAt: new Date().toISOString(),
  };

  const [profile, setProfile] = useState<BusinessBrandingProfile>(initial);
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const receiptPreviewRef = useRef<HTMLDivElement>(null);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [salesTaxRules, setSalesTaxRules] = useState<Array<{ id: string; code: string; name: string; rateBps: number; paymentModes?: string[]; active: boolean }>>([]);
  const [selectedTaxRule, setSelectedTaxRule] = useState<string>(ctx.taxConfig?.appliedRuleCode || '');

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/v1/tax-engine/rules');
        if (!res.ok || cancelled) return;
        const data = await res.json();
        const sales = (data.rules || []).filter((r: { scope: string; active: boolean }) => r.scope !== 'PURCHASE' && r.active);
        if (!cancelled) {
          setSalesTaxRules(sales);
          if (data.taxConfig?.appliedRuleCode) setSelectedTaxRule(data.taxConfig.appliedRuleCode);
        }
      } catch { /* tax rules optional in profile */ }
    })();
    return () => { cancelled = true; };
  }, []);

  const handleSelectTaxRule = async (code: string) => {
    setSelectedTaxRule(code);
    const rule = salesTaxRules.find((r) => r.code === code);
    if (!rule || isReadOnly) return;
    const modes = rule.paymentModes && rule.paymentModes.length > 0 ? rule.paymentModes : ['ALL'];
    const cash = modes.includes('ALL') || modes.includes('CASH') ? rule.rateBps : profile.cashTaxBps;
    const digital = modes.includes('ALL') || modes.includes('DIGITAL') ? rule.rateBps : profile.digitalTaxBps;
    setProfile({ ...profile, cashTaxBps: cash, digitalTaxBps: digital, taxAuthority: cash === 0 && digital === 0 ? 'NONE' : profile.taxAuthority === 'NONE' ? 'PRA Punjab' : profile.taxAuthority });
    const res = await fetch(`/api/v1/tax-engine/rules/${encodeURIComponent(rule.id)}/apply`, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      if (data.context) onRefresh(data.context);
      notify(`Applied tax rule ${rule.code} (${rule.name}) to Business Settings and POS.`);
    } else {
      notify(data.message || data.error || 'Could not apply tax rule.');
    }
  };

  const isReadOnly = ctx.user?.role === 'ACCOUNTANT' || Boolean(ctx.isSupportReadOnly);

  const handleLogoUpload = async (file: File | null) => {
    if (!file || isReadOnly) return;
    if (file.size > 2.5 * 1024 * 1024) {
      notify('Logo image must be under 2.5 MB (PNG/JPEG/WEBP).');
      return;
    }
    setUploadingLogo(true);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('targetType', 'BUSINESS_LOGO');
      const res = await fetch('/api/v1/media/upload', { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) {
        notify(data.message || data.error || 'Logo upload failed.');
        return;
      }
      setProfile((prev) => ({ ...prev, logoDataUrl: data.imageUrl }));
      if (data.context) onRefresh(data.context);
      notify('Receipt & A4 Report logo uploaded and saved.');
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnly) return notify('Read-only session cannot modify Business Profile.');
    setSaving(true);
    try {
      const res = await fetch('/api/v1/business/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(profile),
      });
      const data = await res.json();
      if (!res.ok) return notify(data.message || data.error || 'Could not save business profile.');
      if (data.context) onRefresh(data.context);
      notify('Business profile, service charges, tax IDs & receipt branding saved.');
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadExport = async (datasetId: string, format: 'csv' | 'json') => {
    setDownloadingId(`${datasetId}-${format}`);
    try {
      const qs = new URLSearchParams({ format });
      if (fromDate) qs.set('from', fromDate);
      if (toDate) qs.set('to', toDate);
      const res = await fetch(`/api/v1/exports/${encodeURIComponent(datasetId)}?${qs.toString()}`);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        return notify(err.message || err.error || 'Export failed.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `zillbill-${datasetId}-${new Date().toISOString().slice(0, 10)}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notify(`Downloaded ${datasetId} (${format.toUpperCase()}).`);
    } finally {
      setDownloadingId(null);
    }
  };

  if (mode === 'EXPORT_CENTER') {
    const onlineNodes = (ctx.enterprise?.lanMeshNodes || []).filter((n) => n.role !== 'OFFLINE');
    const pendingFiscal = (ctx.fiscalOutbox || []).filter(
      (f) => f.status === 'PENDING_LOCAL_IMS' || f.status === 'FAILED'
    ).length;

    return (
      <div className="h-full overflow-y-auto bg-[#F8FAFC] p-6">
        <div className="max-w-6xl mx-auto space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-emerald-700" />
                <span>Owner &amp; Accountant Data Export Center</span>
              </h2>
              <p className="text-sm text-slate-500">
                Formula-injection-safe CSV &amp; structured JSON exports for CA reconciliation, PRA/FBR filing, and offline backup.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input
                type="date"
                aria-label="Export From Date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="h-9 px-2.5 bg-white border border-slate-300 rounded-lg font-mono-tabular"
              />
              <span className="text-slate-400">to</span>
              <input
                type="date"
                aria-label="Export To Date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="h-9 px-2.5 bg-white border border-slate-300 rounded-lg font-mono-tabular"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {EXPORT_DATASETS.map((ds) => (
              <div
                key={ds.id}
                className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div>
                  <h3 className="text-sm font-bold text-slate-900">{ds.title}</h3>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">{ds.desc}</p>
                </div>
                <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    disabled={downloadingId !== null}
                    onClick={() => void handleDownloadExport(ds.id, 'csv')}
                    className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg disabled:opacity-50 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{downloadingId === `${ds.id}-csv` ? 'Exporting…' : 'CSV'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={downloadingId !== null}
                    onClick={() => void handleDownloadExport(ds.id, 'json')}
                    className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-lg disabled:opacity-50 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{downloadingId === `${ds.id}-json` ? 'Exporting…' : 'JSON'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Edge Bridge & Hardware Health Card */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-emerald-700" />
                <h3 className="text-sm font-bold text-slate-900">Branch Edge Bridge &amp; Fiscal Queue Health</h3>
              </div>
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold ${
                  onlineNodes.length > 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'
                }`}
              >
                {onlineNodes.length > 0 ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
                <span>{onlineNodes.length > 0 ? `${onlineNodes.length} LAN Node(s) Online` : 'Cloud-Direct Mode'}</span>
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-slate-500">Active Terminal Sessions</div>
                <div className="font-mono-tabular text-lg font-bold text-slate-900">
                  {ctx.activeDeviceSessionsCount ?? 1}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-slate-500">Fiscal Outbox Pending</div>
                <div className="font-mono-tabular text-lg font-bold text-slate-900">{pendingFiscal}</div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-slate-500">Configured BYOC Integrations</div>
                <div className="font-mono-tabular text-lg font-bold text-slate-900">
                  {(ctx.branchIntegrations || []).filter((b) => b.enabled).length}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-slate-500">Snapshot Version</div>
                <div className="font-mono-tabular text-lg font-bold text-slate-900">
                  v{ctx.snapshotVersion ?? 1}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto bg-[#F8FAFC] p-6">
      <div className="max-w-6xl mx-auto space-y-6">
        <div>
          <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Building2 className="w-5 h-5 text-emerald-700" />
            <span>Business Profile, Tax Registration &amp; 80mm Receipt Branding</span>
          </h2>
          <p className="text-sm text-slate-500">
            Configure legal tax IDs (NTN, STRN, PRA/FBR POS ID), bilingual English/Urdu headers, and dual-tax basis points.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form onSubmit={handleSaveProfile} className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2 p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  {profile.logoDataUrl ? (
                    <img
                      src={profile.logoDataUrl}
                      alt="Business Logo"
                      className="w-14 h-14 rounded-lg object-contain bg-white border border-slate-200 p-1"
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-lg bg-white border border-dashed border-slate-300 flex items-center justify-center text-slate-400">
                      <ImageIcon className="w-6 h-6" />
                    </div>
                  )}
                  <div>
                    <div className="text-xs font-bold text-slate-800">Restaurant Receipt &amp; A4 Report Logo</div>
                    <div className="text-[11px] text-slate-500">PNG / JPEG / WebP (max 2.5 MB). Prints cleanly on 80mm thermal receipts &amp; A4 PDFs.</div>
                  </div>
                </div>
                {!isReadOnly && (
                  <div className="flex items-center gap-2 shrink-0">
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{uploadingLogo ? 'Uploading...' : 'Upload Logo'}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        disabled={uploadingLogo}
                        onChange={(e) => {
                          void handleLogoUpload(e.target.files?.[0] || null);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    {profile.logoDataUrl && (
                      <button
                        type="button"
                        onClick={() => setProfile({ ...profile, logoDataUrl: '' })}
                        className="p-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
                        title="Remove Logo"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">Legal / Receipt Business Name</label>
                <input
                  type="text"
                  disabled={isReadOnly}
                  value={profile.businessName}
                  onChange={(e) => setProfile({ ...profile, businessName: e.target.value })}
                  className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">NTN Number</label>
                <input
                  type="text"
                  disabled={isReadOnly}
                  value={profile.ntn}
                  onChange={(e) => setProfile({ ...profile, ntn: e.target.value })}
                  placeholder="Enter NTN if registered"
                  className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">STRN / PRA Registration</label>
                <input
                  type="text"
                  disabled={isReadOnly}
                  value={profile.strn}
                  onChange={(e) => setProfile({ ...profile, strn: e.target.value })}
                  className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">POS Registration ID (FBR/PRA)</label>
                <input
                  type="text"
                  disabled={isReadOnly}
                  value={profile.posRegistrationId}
                  onChange={(e) => setProfile({ ...profile, posRegistrationId: e.target.value })}
                  className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Invoice Number Prefix</label>
                <input
                  type="text"
                  disabled={isReadOnly}
                  maxLength={8}
                  value={profile.invoicePrefix}
                  onChange={(e) => setProfile({ ...profile, invoicePrefix: e.target.value.toUpperCase() })}
                  className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">Public Review Link (Google)</label>
                <input
                  type="url"
                  disabled={isReadOnly}
                  value={profile.googleReviewUrl || ''}
                  onChange={(e) => setProfile({ ...profile, googleReviewUrl: e.target.value })}
                  placeholder="https://g.page/r/your-restaurant/review"
                  className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Shown to every guest after feedback, whatever their rating.
                </p>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Sales Tax Rule (Tax Engine)</label>
                <select
                  disabled={isReadOnly}
                  value={selectedTaxRule}
                  onChange={(e) => void handleSelectTaxRule(e.target.value)}
                  className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm bg-white"
                >
                  <option value="">Select tax rule…</option>
                  {salesTaxRules.map((r) => (
                    <option key={r.id} value={r.code}>{r.name} — {(r.rateBps / 100).toFixed(2)}% ({r.code})</option>
                  ))}
                </select>
                <p className="text-[11px] text-slate-500 mt-1">Selecting a rule applies it to Business Settings and POS. No Tax means 0%.</p>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Tax Authority</label>
                <select
                  disabled={isReadOnly}
                  value={profile.taxAuthority}
                  onChange={(e) => setProfile({ ...profile, taxAuthority: e.target.value })}
                  className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm bg-white"
                >
                  <option value="NONE">No Tax (0%)</option>
                  <option value="PRA Punjab">PRA Punjab (16% Cash / 5% Digital)</option>
                  <option value="SRB Sindh">SRB Sindh (13% Cash / 8% Digital)</option>
                  <option value="FBR Federal">FBR Federal (16% Cash / 5% Digital)</option>
                  <option value="KPRA">KPRA (15% Standard)</option>
                  <option value="ZATCA">ZATCA KSA (15% VAT)</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Cash Tax (bps)</label>
                  <input
                    type="number"
                    disabled={isReadOnly}
                    value={profile.cashTaxBps}
                    onChange={(e) => setProfile({ ...profile, cashTaxBps: Number(e.target.value) })}
                    className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Digital Tax (bps)</label>
                  <input
                    type="number"
                    disabled={isReadOnly}
                    value={profile.digitalTaxBps}
                    onChange={(e) => setProfile({ ...profile, digitalTaxBps: Number(e.target.value) })}
                    className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                  />
                </div>
              </div>

              {/* Service Charges */}
              <div className="sm:col-span-2 p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-bold text-slate-900">Service Charges</div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      When on, the service charge is added automatically on POS, waiter and QR orders for the selected order types. The cashier can waive it on a single bill.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={isReadOnly}
                      checked={profile.serviceChargeEnabled === true}
                      onChange={(e) => setProfile({ ...profile, serviceChargeEnabled: e.target.checked })}
                      className="w-4 h-4 accent-emerald-600"
                    />
                    <span>{profile.serviceChargeEnabled ? 'Service charge ON' : 'Service charge OFF'}</span>
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Service Charge (%)</label>
                    <input
                      type="number"
                      min={0}
                      max={30}
                      step={0.5}
                      disabled={isReadOnly || !profile.serviceChargeEnabled}
                      value={((profile.serviceChargeBps ?? 1000) / 100)}
                      onChange={(e) => setProfile({ ...profile, serviceChargeBps: Math.max(0, Math.min(3000, Math.round(Number(e.target.value || 0) * 100))) })}
                      className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular bg-white disabled:opacity-50"
                    />
                  </div>
                  {([
                    ['serviceChargeApplyDineIn', 'Dine-in'],
                    ['serviceChargeApplyTakeaway', 'Takeaway'],
                    ['serviceChargeApplyDelivery', 'Delivery'],
                  ] as const).map(([key, label]) => (
                    <label key={key} className="flex items-end gap-2 pb-2.5 text-xs font-semibold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={isReadOnly || !profile.serviceChargeEnabled}
                        checked={key === 'serviceChargeApplyDineIn' ? profile.serviceChargeApplyDineIn !== false : profile[key] === true}
                        onChange={(e) => setProfile({ ...profile, [key]: e.target.checked })}
                        className="w-4 h-4 accent-emerald-600"
                      />
                      <span>Apply on {label}</span>
                    </label>
                  ))}
                </div>
                {profile.serviceChargeEnabled && (
                  <p className="text-xs font-semibold text-emerald-700">
                    {((profile.serviceChargeBps ?? 0) / 100)}% service charge will appear as a separate line on the bill and receipt.
                  </p>
                )}
              </div>
              <label className="sm:col-span-2 flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={isReadOnly}
                  checked={profile.bilingualUrdu}
                  onChange={(e) => setProfile({ ...profile, bilingualUrdu: e.target.checked })}
                  className="w-4 h-4 accent-emerald-600"
                />
                <span>Print bilingual English + Urdu receipt headers &amp; thank-you note</span>
              </label>
            </div>

            {!isReadOnly && (
              <div className="pt-2 flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[42px] inline-flex items-center gap-1.5 px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg disabled:opacity-60 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>{saving ? 'Saving…' : 'Save Business Profile'}</span>
                </button>
              </div>
            )}
          </form>

          {/* Live 80mm Thermal Receipt Preview */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 h-fit">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-700 uppercase tracking-wider">
                <Receipt className="w-4 h-4 text-emerald-700" />
                <span>80mm Thermal Receipt Preview</span>
              </div>
              <button
                type="button"
                onClick={async () => { const job = await hardwareHub.printTestSlip(ctx.branchName, false); notify(job.statusMessage); }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold cursor-pointer"
              >
                <Printer className="w-3 h-3" />
                <span>Test Print 80mm</span>
              </button>
            </div>
            <div ref={receiptPreviewRef} className="bg-slate-50 border border-dashed border-slate-300 rounded-lg p-4 font-mono-tabular text-[11px] text-slate-800 space-y-2">
              <div className="text-center space-y-0.5">
                {(() => { const pf = { ...DEFAULT_PRINT_FIELDS, ...(profile.printFields || {}) }; return (<>
                {pf.logo && profile.logoDataUrl && (
                  <img
                    src={profile.logoDataUrl}
                    alt="Receipt Logo"
                    className="h-12 max-w-[140px] object-contain mx-auto mb-1"
                  />
                )}
                {({ ...DEFAULT_PRINT_FIELDS, ...(profile.printFields || {}) }).businessName && (
                  <div className="font-bold text-sm">{profile.businessName}</div>
                )}
                {profile.receiptHeader && <div className="whitespace-pre-line">{profile.receiptHeader}</div>}
                {profile.bilingualUrdu && <div className="text-xs">خوش آمدید — ذائقہ اور معیار</div>}
                {(profile.customHeaderFields || []).map((f) => (
                  <div key={f.id}>{f.showLabel && f.label ? `${f.label}: ${f.value}` : f.value}</div>
                ))}
                {pf.address && profile.address && <div>{profile.address}</div>}
                {pf.phone && profile.phone && <div>{profile.phone}</div>}
                {(pf.ntn || pf.strn) && <div>{[pf.ntn ? `NTN: ${profile.ntn || '—'}` : '', pf.strn ? `STRN: ${profile.strn || '—'}` : ''].filter(Boolean).join(' · ')}</div>}
                {pf.posId && <div>POS ID: {profile.posRegistrationId || '—'}</div>}
                </>); })()}
              </div>
              <div className="border-t border-dashed border-slate-300 pt-2 flex justify-between">
                <span>INV: {profile.invoicePrefix}-1042</span>
                <span>{profile.taxAuthority}</span>
              </div>
              <div className="border-t border-dashed border-slate-300 pt-2 space-y-1">
                <div className="flex justify-between">
                  <span>1x Chicken Karahi</span>
                  <span>Rs 2,450</span>
                </div>
                <div className="flex justify-between">
                  <span>2x Garlic Naan</span>
                  <span>Rs 280</span>
                </div>
              </div>
              <div className="border-t border-dashed border-slate-300 pt-2 space-y-0.5">
                {profile.serviceChargeEnabled && (profile.serviceChargeBps ?? 0) > 0 && (
                  <div className="flex justify-between">
                    <span>Service Charge ({((profile.serviceChargeBps ?? 0) / 100)}%)</span>
                    <span>Rs {Math.round((2730 * (profile.serviceChargeBps ?? 0)) / 10000)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>Cash GST ({(profile.cashTaxBps / 100).toFixed(1)}%)</span>
                  <span>Rs {Math.round((2730 * profile.cashTaxBps) / 10000)}</span>
                </div>
                <div className="flex justify-between text-emerald-700">
                  <span>Digital GST ({(profile.digitalTaxBps / 100).toFixed(1)}%)</span>
                  <span>Rs {Math.round((2730 * profile.digitalTaxBps) / 10000)}</span>
                </div>
              </div>
              <div className="border-t border-dashed border-slate-300 pt-2 text-center text-[10px] text-slate-600">
                {(profile.customFooterFields || []).map((f) => (
                  <div key={f.id}>{f.showLabel && f.label ? `${f.label}: ${f.value}` : f.value}</div>
                ))}
                {({ ...DEFAULT_PRINT_FIELDS, ...(profile.printFields || {}) }).footer && <div>{profile.receiptFooter}</div>}
                {profile.bilingualUrdu && <div className="mt-0.5">تشریف آوری کا شکریہ!</div>}
              </div>
            </div>
          </div>
        </div>

        {/* Odoo-Style Buy & Sell Tax Engine */}
        <OdooTaxEnginePanel
          tenantId={ctx.tenantId}
          isReadOnly={isReadOnly}
          onRefresh={onRefresh}
          notify={notify}
        />

      </div>
    </div>
  );
};
